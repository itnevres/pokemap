import { loadReturnWarpNotes, subscribeReturnWarpSources } from "../shared/AddEventDialog.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useVisit } from "../shared/useVisit.js";
import { sessionMutationBarrier } from "../shared/useEditSessionCore.js";
import { trapDialogFocus, useRestoreFocus } from "../shared/dialogFocus.js";
import { postJson } from "../hooks/useGuardedFetch.js";
import "../styles/index.js";

interface PendingChange { path: string; kind: "json" | "binary" | "text"; summary: string }
interface Refusal { code: string; message: string; fix: string; subject: string }
interface SignNotice { scriptLabel: string; message: string }
/** A sign whose linked table would end off-table (Plan 3 E11): listed in the preview, never rewritten. */
interface OffTableSign { scriptLabel: string; species: string[] }
interface DiffPlan { changes: PendingChange[]; refusals: Refusal[]; signNotices?: SignNotice[]; offTableSigns?: OffTableSign[]; tilesetEffects?: { path: string; maps: string[] }[]; fingerprint?: string | null; notice?: { code: string; subject: string; message: string; fix: string } }

export interface SaveDialogProps {
  mapName: string;
  onCommitted: () => void;
  onCancel: () => void;
}

/** Both `GET /api/edit/:map/plan` and `POST /api/edit/:map/commit` normally
 *  return core's own `formatDiffJson(plan)` shape -- but NOT always: a
 *  thrown error inside either route (e.g. commitMatch's own try/catch
 *  around `commitSave`) sends `{ error: string }` instead, with no
 *  `changes`/`refusals` at all. Code-review fix: this component used to
 *  cast every response `as DiffPlan` unconditionally, so a 500 crashed the
 *  dialog with a bare TypeError (`body.refusals.length` on `undefined`) --
 *  exactly the failure path a "no autosave" flow most needs to surface
 *  reliably, not hide behind a crash. This guard is checked before ANY
 *  field of a response body is read. */
function isDiffPlan(body: unknown): body is DiffPlan {
  return (
    !!body && typeof body === "object" &&
    Array.isArray((body as { changes?: unknown }).changes) &&
    Array.isArray((body as { refusals?: unknown }).refusals)
  );
}

/** Pulls a human message out of the `{ error: string }` shape a thrown
 *  server route sends, when present. */
function errorMessageFrom(body: unknown): string | null {
  if (body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string") {
    return (body as { error: string }).error;
  }
  return null;
}

/**
 * The ONLY UI path that turns an in-memory edit session (Task 8/9's
 * server-side EditSession) into a real disk write -- invariant I6, "no
 * autosave, ever." Nothing else in this app writes without the player
 * explicitly landing here and clicking Save Changes.
 *
 * Owns its own modal shell (backdrop + Escape-to-cancel + autofocus),
 * with a document Escape listener owned only by the topmost modal. Escape
 * remains available if browser focus falls back to body while a plan loads;
 * focus and Tab trapping still keep ordinary keyboard navigation in the panel.
 * The caller conditionally renders `<SaveDialog>` without another backdrop.
 */
export function SaveDialog({ mapName, onCommitted, onCancel }: SaveDialogProps) {
  useRestoreFocus();
  const visit = useVisit(mapName);
  const [returnNotes, setReturnNotes] = useState<string[]>([]);
  const [returnNoteError, setReturnNoteError] = useState<string | null>(null);
  const [plan, setPlan] = useState<DiffPlan | null>(null);
  const [refusals, setRefusals] = useState<Refusal[]>([]);
  const [saving, setSaving] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const escapeState = useRef({ onCancel, saving });
  escapeState.current = { onCancel, saving };
  useLayoutEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || [...document.querySelectorAll('[aria-modal="true"]')].at(-1) !== panel.current) return;
      event.preventDefault(); event.stopPropagation();
      if (!escapeState.current.saving) escapeState.current.onCancel();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, []);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ code: string; subject: string; message: string; fix: string } | null>(null);

  const loadPlan = () => {
    let cancelled = false;
    sessionMutationBarrier(mapName).then(() => cancelled ? null : fetch(`/api/edit/${encodeURIComponent(mapName)}/plan`))
      .then(async (r) => {
        if (!r) return;
        const body: unknown = await r.json().catch(() => null);
        if (cancelled) return;
        if (!r.ok || !isDiffPlan(body)) {
          setLoadError(errorMessageFrom(body) ?? `Failed to load pending changes (status ${r.status}).`);
          return;
        }
        setPlan(body);
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : "Failed to load pending changes.");
      });
    return () => { cancelled = true; };
  };

  useEffect(loadPlan, [mapName]);
  useEffect(() => {
    if (!plan) return;
    let active = true;
    let sequence = 0;
    const refresh = () => {
      const ticket = ++sequence;
      void loadReturnWarpNotes(mapName).then(notes => {
        if (active && ticket === sequence) { setReturnNotes(notes); setReturnNoteError(null); }
      }).catch((e: unknown) => {
        if (active && ticket === sequence) { setReturnNotes([]); setReturnNoteError(e instanceof Error ? e.message : "Could not check return warps."); }
      });
    };
    const unsubscribe = subscribeReturnWarpSources(refresh);
    refresh();
    return () => { active = false; unsubscribe(); };
  }, [mapName, plan]);

  const resolveNotice = async (scriptLabel: string, action: "refresh" | "unlink") => {
    setSaving(true);
    try {
      await sessionMutationBarrier(mapName);
      if (!visit.isCurrent()) return;
      const r = await postJson(`/api/edit/${encodeURIComponent(mapName)}/sign/resolve`, { scriptLabel, action });
      if (!r.ok) { setSaveError("Could not update linked sign."); return; }
      const planResponse = await fetch(`/api/edit/${encodeURIComponent(mapName)}/plan`);
      const body: unknown = await planResponse.json().catch(() => null);
      if (!planResponse.ok || !isDiffPlan(body)) { setSaveError(errorMessageFrom(body) ?? "Could not reload pending changes."); return; }
      setPlan(body);
    } catch (e) { setSaveError(e instanceof Error ? e.message : "Could not update linked sign."); }
    finally { setSaving(false); }
  };

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    setRefusals([]);
    setNotice(null);
    try {
      await sessionMutationBarrier(mapName);
      if (!visit.isCurrent()) return;
      const r = await postJson(`/api/edit/${encodeURIComponent(mapName)}/commit`, { fingerprint: plan?.fingerprint });
      const body: unknown = await r.json().catch(() => null);
      setSaving(false);
      if (r.status === 409 && isDiffPlan(body)) {
        setPlan(body);
        setRefusals(body.refusals);
        setNotice(body.notice ?? null);
        return;
      }
      if (!isDiffPlan(body)) {
        // e.g. commitSave threw -- the route's own catch sends { error }.
        setSaveError(errorMessageFrom(body) ?? `Failed to save (status ${r.status}).`);
        return;
      }
      if (r.ok && body.refusals.length === 0) {
        onCommitted();
        return;
      }
      // A refused commit (400) still carries the server's own up-to-date
      // plan shape (see commitMatch's own `formatDiffJson(plan)` on that
      // path) -- re-render the changes list from it too, not just the
      // refusals, so the dialog never goes stale relative to what the
      // server just saw.
      setPlan(body);
      setRefusals(body.refusals);
    } catch (e) {
      setSaving(false);
      setSaveError(e instanceof Error ? e.message : "Failed to save.");
    }
  };

  const displayedRefusals = plan?.refusals ?? refusals;
  const nothingToSave = plan !== null && plan.changes.length === 0 && displayedRefusals.length === 0;

  return (
    <div
      className="warp-modal__backdrop"
    >
      {/* `warp-modal__panel` alongside `save-dialog`: reuses
          WarpDestinationModal's own panel chrome (bg-panel-raised/
          border-strong/radius, Task 8 Feature B) for the dialog surface
          itself, rather than a second, independently-styled panel shape. */}
      <div ref={panel} className="save-dialog warp-modal__panel" role="dialog" aria-modal="true" aria-label="Save changes" onKeyDown={trapDialogFocus}>
        <h2 className="save-dialog__title">Save Changes</h2>
        {notice && (
          <div className="save-dialog__refusal" role="status">
            <p className="save-dialog__refusal-message">{notice.message}</p>
            <p className="save-dialog__refusal-fix">{notice.fix}</p>
          </div>
        )}
        {loadError ? (
          <p className="save-dialog__load-error" role="alert">Could not load pending changes: {loadError}</p>
        ) : plan === null ? (
          <p className="save-dialog__loading">Loading changes…</p>
        ) : nothingToSave ? (
          <p className="save-dialog__empty">No changes to save.</p>
        ) : (
          <ul className="save-dialog__files">
            {plan.changes.map((c) => (
              <li key={c.path} className="save-dialog__file">
                <span className="save-dialog__file-summary">{c.summary}</span>
              </li>
            ))}
          </ul>
        )}
        {plan?.tilesetEffects?.map((effect) => (
          <div key={effect.path} className="save-dialog__file">
            <span className="save-dialog__file-summary">{effect.path}</span>
            <br />
            <span className="save-dialog__file-summary">affects: {effect.maps.slice(0, 8).join(", ")}{effect.maps.length > 8 ? ` and ${effect.maps.length - 8} more` : ""}</span>
          </div>
        ))}
        {returnNotes.map(note => <p key={note} className="save-dialog__notice" role="status">{note}</p>)}
        {returnNoteError && <p role="status">{returnNoteError}</p>}
        {plan?.signNotices && plan.signNotices.length > 0 && (
          <section aria-label="Linked signs">
            <h3>Linked signs</h3>
            {plan.signNotices.map((notice) => <div key={notice.scriptLabel} className="save-dialog__refusal">
              <p>{notice.message}</p>
              <button type="button" className="map-canvas__btn" disabled={saving} aria-label={`Refresh ${notice.scriptLabel}`} onClick={() => void resolveNotice(notice.scriptLabel, "refresh")}>Refresh</button>
              <button type="button" className="map-canvas__btn" disabled={saving} aria-label={`Unlink ${notice.scriptLabel}`} onClick={() => void resolveNotice(notice.scriptLabel, "unlink")}>Unlink</button>
            </div>)}
          </section>
        )}
        {plan?.offTableSigns && plan.offTableSigns.length > 0 && (
          <section aria-label="Signs ending off-table">
            <h3>Signs ending off-table</h3>
            {plan.offTableSigns.map((sign) => <p key={sign.scriptLabel} className="save-dialog__notice" role="status">{`sign ${sign.scriptLabel} would end off-table: ${sign.species.join(", ")}`}</p>)}
          </section>
        )}
        {saveError && (
          <div className="save-dialog__refusal" role="alert">
            <p className="save-dialog__refusal-message">Could not save: {saveError}</p>
          </div>
        )}
        {displayedRefusals.map((r) => (
          <div key={r.code + r.subject} className="save-dialog__refusal" role="alert">
            <p className="save-dialog__refusal-message">{r.message}</p>
            <p className="save-dialog__refusal-fix">{r.fix}</p>
          </div>
        ))}
        <div className="save-dialog__actions">
          {/* autoFocus starts keyboard navigation at the safe action; document Escape
              ownership also works when browser focus has fallen to body. Labelled "Cancel", not
              "Discard": this only closes the dialog client-side, keeping
              the edit session and any unsaved work fully intact -- ordinary,
              safe "not right now" semantics, the same as any app's Cancel
              button on a save prompt. A real discard/close-session mechanism
              now exists (POST /api/edit/:map/discard, editSessions.ts's own
              close()) -- but deliberately as its OWN, separately confirmed
              Toolbar action ("Discard Changes", App.tsx's own handleDiscard),
              not this button: repurposing Cancel to also discard would be a
              surprising regression (closing this dialog would silently throw
              away the player's work), not a fix. This button intentionally
              stays non-destructive. */}
          <button type="button" className="map-canvas__btn" onClick={onCancel} autoFocus>
            Cancel
          </button>
          <button
            type="button"
            className="map-canvas__btn save-dialog__btn--primary"
            onClick={() => void save()}
            disabled={saving || plan === null || nothingToSave || displayedRefusals.length > 0 || loadError !== null || plan?.fingerprint === null}
          >
            {saving ? "Saving…" : "Save Changes"}
          </button>
        </div>
      </div>
    </div>
  );
}
