import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { errorMessage } from "@pokemap/core/errorMessage";
import { postJson } from "../hooks/useGuardedFetch.js";
import { trapDialogFocus, useRestoreFocus } from "./dialogFocus.js";
import { isRecord, readSessionFlags, type EncounterSessionLink } from "./encounterModel.js";
import type { WildBody, WildTablesFields, WildTablesModel } from "./wildTablesModel.js";
import { ContestTab } from "./wild/ContestTab.js";
import { FishingTab } from "./wild/FishingTab.js";
import { RoamTab } from "./wild/RoamTab.js";
import { TreemonTab } from "./wild/TreemonTab.js";

export interface WildTablesDialogProps {
  mapName: string;
  fields: WildTablesFields;
  session: EncounterSessionLink;
  onClose(): void;
}

/** A refused or lost edit: the server's text, and (for a species or map constant) its nearest matches as one-click retries. */
interface Failure { message: string; closest: string[]; retry?: (value: string) => WildBody }

/** The GBC-only wild tables the EncounterEditor does not show (Plan 3 row 3i): fishing, headbutt, roamers, contest. */
export function WildTablesDialog({ mapName, fields, session, onClose }: WildTablesDialogProps) {
  useRestoreFocus();
  const url = `/api/edit/${encodeURIComponent(mapName)}/encounters`;
  const speciesListId = useId();
  const mapListId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [model, setModel] = useState<WildTablesModel | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null); // a draft the editor itself refuses (an empty percent, say)
  const [busy, setBusy] = useState(false);
  const [epoch, setEpoch] = useState(0); // bumped on a refusal or a lost request: remounts the inputs so they show the staged values again
  const [tabId, setTabId] = useState<string | null>(null);
  const alive = useRef(true);
  const latest = useRef(0); // a reply older than the newest request never lands
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const busyRef = useRef(false); // the Escape listener never re-registers, so it reads the flag through a ref (S1)
  busyRef.current = busy;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const r = await fetch(url);
      const body: unknown = await r.json().catch(() => null);
      if (!alive.current || mine !== latest.current) return;
      if (!r.ok) { setLoadError(isRecord(body) && typeof body.error === "string" ? body.error : `GET ${url} -> ${r.status}`); return; }
      const flags = readSessionFlags(body);
      if (flags) sessionRef.current.applyFlags(flags);
      setModel(fields.parse(body)); setLoadError(null);
    } catch (e) { if (alive.current && mine === latest.current) setLoadError(errorMessage(e)); }
  }, [url, fields]);
  useEffect(() => { void load(); }, [load]);

  /** POSTs one op. A refusal shows the server's text and leaves the shown values at the last staged payload.
   *  A lost request (network or a reply of the wrong shape, S4) also remounts the inputs and re-reads the
   *  staged payload, because the server may have applied the edit before the connection dropped. */
  const send = useCallback(async (body: WildBody, retry?: Failure["retry"]) => {
    const mine = ++latest.current;
    setBusy(true);
    setDraftError(null);
    try {
      const r = await postJson(url, body);
      const reply: unknown = await r.json().catch(() => null);
      // An accepted edit reaches the toolbar even if the dialog went away mid-request (S1).
      if (r.ok) { const flags = readSessionFlags(reply); if (flags) sessionRef.current.applyFlags(flags); }
      if (!alive.current) return;
      if (!r.ok) {
        const text = isRecord(reply) && typeof reply.error === "string" ? reply.error : `POST ${url} -> ${r.status}`;
        const closest = isRecord(reply) && Array.isArray(reply.closest) ? reply.closest.filter((c): c is string => typeof c === "string") : [];
        setFailure({ message: text, closest, ...(retry ? { retry } : {}) });
        setEpoch(n => n + 1);
        await load(); // a refused edit staged nothing, but the inputs are remounted from a fresh read of the staged payload
        return;
      }
      if (mine !== latest.current) return;
      setModel(fields.parse(reply)); setFailure(null); setLoadError(null);
    } catch (e) {
      if (!alive.current) return;
      setFailure({ message: errorMessage(e), closest: [] });
      setEpoch(n => n + 1);
      await load(); // the same refresh path Undo/Redo use; a GET reply carries no flags of its own
    }
    finally { if (alive.current) setBusy(false); }
  }, [url, fields, load]);

  const history = async (kind: "undo" | "redo") => {
    setBusy(true);
    try { await (kind === "undo" ? sessionRef.current.undo() : sessionRef.current.redo()); setFailure(null); await load(); }
    catch (e) { if (alive.current) setFailure({ message: errorMessage(e), closest: [] }); }
    finally { if (alive.current) setBusy(false); }
  };

  // An empty or non-numeric number draft is refused with a message, never sent: Number("") is 0, not a staged percent (S2).
  const commitNumber = (field: { body(value: number): WildBody }, name: string, text: string) => {
    const value = text.trim() !== "" && Number.isFinite(Number(text)) ? Number(text) : null;
    if (value === null) { setDraftError(`${name} must be a number`); return; }
    void send(field.body(value));
  };
  // An empty species or constant is refused the same way; `field.body` is also the closest-match retry.
  const commitText = (field: { body(value: string): WildBody }, name: string, text: string) => {
    const value = text.trim();
    if (value === "") { setDraftError(`${name} must not be empty`); return; }
    void send(field.body(value), field.body);
  };

  useLayoutEffect(() => { (panel.current?.querySelector<HTMLElement>(":is(select, button, input):not(:disabled)") ?? panel.current)?.focus(); }, [Boolean(model)]);
  useLayoutEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => {
      // A request in flight holds the dialog open so its reply can reach applyFlags (S1).
      if (event.key !== "Escape" || event.defaultPrevented || busyRef.current || [...document.querySelectorAll('[aria-modal="true"]')].at(-1) !== panel.current) return;
      event.preventDefault(); event.stopPropagation(); closeRef.current();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, []);
  // The shell's shortcut guard blocks Undo/Redo while a modal is open, so the dialog owns them (S5).
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!event.defaultPrevented && (event.ctrlKey || event.metaKey) && !event.altKey && !busy) {
      const key = event.key.toLowerCase();
      const redo = key === "y" || (key === "z" && event.shiftKey);
      const undo = key === "z" && !event.shiftKey;
      const target = event.target;
      // A text or number input keeps the browser's own undo.
      const typing = target instanceof HTMLInputElement && (target.type === "text" || target.type === "number");
      if ((undo || redo) && !typing && (undo ? sessionRef.current.canUndo : sessionRef.current.canRedo)) {
        event.preventDefault();
        void history(redo ? "redo" : "undo");
        return;
      }
    }
    if (!event.defaultPrevented) trapDialogFocus(event);
  };

  const tabs = model?.tabs ?? [];
  const tab = tabs.find(t => t.id === tabId) ?? tabs[0];
  const locked = busy || !model || model.unavailable;
  const tabProps = {
    disabled: locked,
    speciesListId,
    mapListId,
    send: (body: WildBody, retry?: (value: string) => WildBody) => { void send(body, retry); },
    refuse: setDraftError,
    commitNumber,
    commitText,
  };

  return <div className="warp-modal__backdrop add-event-dialog__backdrop" onMouseDown={e => { if (busy || e.target !== e.currentTarget) return; onClose(); }}>
    <div ref={panel} className="warp-modal__panel add-event-dialog encounter-editor" role="dialog" aria-modal="true" aria-label={`Wild tables: ${mapName}`} tabIndex={-1} onKeyDown={keyDown}>
      <h2>Wild tables: {mapName}</h2>
      <div className="encounter-editor__bar">
        {model?.pending && <span role="status" className="encounter-editor__pending">unsaved encounter edits</span>}
        <button type="button" className="map-canvas__btn" aria-label="Undo" disabled={busy || !session.canUndo} onClick={() => void history("undo")}>Undo</button>
        <button type="button" className="map-canvas__btn" aria-label="Redo" disabled={busy || !session.canRedo} onClick={() => void history("redo")}>Redo</button>
      </div>
      {loadError && <p className="save-dialog__refusal" role="alert">{loadError}</p>}
      {!model && !loadError && <p role="status">Loading wild tables...</p>}
      {model?.unavailable && <div role="alert" className="save-dialog__refusal"><p>The wild-encounter files do not parse, so editing is off.</p>
        {model.defects.map(d => <p key={d}>{d}</p>)}</div>}
      {model && tabs.length === 0 && !model.unavailable && <p role="status">This map has no fishing, headbutt, roamer or contest tables.</p>}
      {tabs.length > 0 && <>
        <datalist id={speciesListId}>{(model?.speciesList ?? []).map(s => <option key={s} value={s} />)}</datalist>
        <datalist id={mapListId}>{(model?.mapOptions ?? []).map(m => <option key={m} value={m} />)}</datalist>
        <div role="group" aria-label="Wild tables" className="encounter-editor__tabs">
          {tabs.map(t => <button key={t.id} type="button" className="map-canvas__btn" aria-pressed={t.id === tab?.id} disabled={busy}
            onClick={() => setTabId(t.id)}>{t.label}</button>)}
        </div>
        {tab?.id === "fishing" && <FishingTab key={`fishing:${epoch}`} groups={tab.groups} tab={tabProps} />}
        {tab?.id === "treemon" && <TreemonTab key={`treemon:${epoch}`} tables={tab.tables} tab={tabProps} />}
        {tab?.id === "roam" && <RoamTab key={`roam:${epoch}`} rows={tab.rows} tab={tabProps} />}
        {tab?.id === "contest" && <ContestTab key={`contest:${epoch}`} rows={tab.rows} tab={tabProps} />}
      </>}
      {failure && <div className="save-dialog__refusal" role="alert">
        <p>{failure.message}</p>
        {failure.closest.length > 0 && failure.retry && <div className="encounter-editor__closest">
          <span>Closest matches:</span>
          {failure.closest.map(c => <button key={c} type="button" className="map-canvas__btn" disabled={busy}
            onClick={() => void send(failure.retry!(c), failure.retry)}>{c}</button>)}
        </div>}
      </div>}
      {draftError && <p className="save-dialog__refusal" role="alert">{draftError}</p>}
      <div className="save-dialog__actions"><button type="button" className="map-canvas__btn" disabled={busy} onClick={onClose}>Close</button></div>
    </div>
  </div>;
}
