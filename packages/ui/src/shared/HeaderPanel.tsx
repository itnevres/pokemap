import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { errorMessage } from "@pokemap/core/errorMessage";
import { postJson } from "../hooks/useGuardedFetch.js";
import { isRecord, readSessionFlags, type EncounterSessionLink } from "./encounterModel.js";
import type { HeaderFields, HeaderFieldSpec, HeaderModel } from "./headerModel.js";

export interface HeaderPanelProps {
  mapName: string;
  fields: HeaderFields;
  /** Only the flag sink: a header edit is one undo step, and its reply carries the session flags (isDirty/canUndo/canRedo). */
  session: Pick<EncounterSessionLink, "applyFlags">;
  /** Moves whenever the session changed behind the panel's back (Undo, Redo, save, discard): the panel then reads the staged header again. */
  reloadKey?: string | number;
  /** The section starts open (tests and a caller that wants it). Default: collapsed, so the rail keeps its height for the palette. */
  defaultOpen?: boolean;
}

/** A refused or lost edit: the server's text, and (for a constant) its nearest matches as one-click retries of the same field. */
interface Failure { key: string; message: string; closest: string[] }

/**
 * A counter that moves each time any of `deps` changes identity. The edit-session hooks have no revision number, so an
 * adapter feeds this the session pieces an Undo, Redo, save or discard replaces and hands the result to `reloadKey`.
 */
export function useChangeCount(deps: readonly unknown[]): number {
  const count = useRef(0);
  const seen = useRef(deps);
  if (seen.current.length !== deps.length || deps.some((d, i) => !Object.is(d, seen.current[i]))) { count.current += 1; seen.current = deps; }
  return count.current;
}

/** The current value stays selectable when the option list does not hold it (a compound GBC music expression, a hack constant). */
function optionsOf(field: HeaderFieldSpec): { value: string; label: string }[] {
  const listed = field.options.map(o => ({ value: o, label: o }));
  return field.options.includes(field.value) ? listed : [{ value: field.value, label: `${field.value} (current)` }, ...listed];
}

/** Both families' map header section for the right rail (Plan 3 row 2d): native selects and inputs over `HeaderFields`. */
export function HeaderPanel({ mapName, fields, session, reloadKey, defaultOpen = false }: HeaderPanelProps) {
  const url = `/api/edit/${encodeURIComponent(mapName)}/header`;
  const bodyId = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [model, setModel] = useState<HeaderModel | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [draftError, setDraftError] = useState<{ key: string; message: string } | null>(null); // a draft the panel itself refuses (an empty text)
  const [busy, setBusy] = useState(false);
  const [epoch, setEpoch] = useState(0); // bumped on a refusal or a lost request: remounts the controls so they show the staged values again
  const alive = useRef(true);
  const getSeq = useRef(0); // a GET older than the newest GET never lands
  const writes = useRef(0); // a GET that started before an accepted edit never lands over it
  const busyRef = useRef(false);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const load = useCallback(async () => {
    const mine = ++getSeq.current;
    const wrote = writes.current;
    try {
      const r = await fetch(url);
      const body: unknown = await r.json().catch(() => null);
      if (!alive.current || mine !== getSeq.current || wrote !== writes.current) return;
      if (!r.ok) { setLoadError(isRecord(body) && typeof body.error === "string" ? body.error : `GET ${url} -> ${r.status}`); return; }
      setModel(fields.parse(body)); setLoadError(null);
    } catch (e) { if (alive.current && mine === getSeq.current) setLoadError(errorMessage(e)); }
  }, [url, fields]);
  // The first read runs on mount (the collapsed bar shows the changed count). After that a read follows each move of
  // reloadKey (Undo, Redo, save, discard happened elsewhere, and a paint reply moves it too) only while the section is open.
  const loadedOnce = useRef(false);
  useEffect(() => {
    if (!open && loadedOnce.current) return;
    loadedOnce.current = true;
    void load();
  }, [load, reloadKey, open]);

  /** POSTs one edit. A refusal shows the server's text and re-reads the staged header, because the controls must show
   *  what is staged, not the refused draft. A lost request does the same (the server may have applied it). */
  const send = useCallback(async (key: string, text: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setDraftError(null);
    try {
      const r = await postJson(url, fields.body(key, text));
      const reply: unknown = await r.json().catch(() => null);
      // An accepted edit reaches the toolbar even if the panel went away mid-request.
      if (r.ok) { const flags = readSessionFlags(reply); if (flags) sessionRef.current.applyFlags(flags); }
      if (!alive.current) return;
      if (!r.ok) {
        const message = isRecord(reply) && typeof reply.error === "string" ? reply.error : `POST ${url} -> ${r.status}`;
        const closest = isRecord(reply) && Array.isArray(reply.closest) ? reply.closest.filter((c): c is string => typeof c === "string") : [];
        setFailure({ key, message, closest });
        setEpoch(n => n + 1);
        await load();
        return;
      }
      writes.current += 1;
      setModel(fields.parse(reply)); setFailure(null); setLoadError(null);
    } catch (e) {
      if (!alive.current) return;
      setFailure({ key, message: errorMessage(e), closest: [] });
      setEpoch(n => n + 1);
      await load();
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  }, [url, fields, load]);

  const commitText = (field: HeaderFieldSpec, draft: string) => {
    if (busyRef.current) return;
    const text = draft.trim();
    if (text === "") { setDraftError({ key: field.key, message: `${field.key} must not be empty` }); setEpoch(n => n + 1); return; }
    if (text !== field.value) void send(field.key, text);
  };

  const shown = model?.fields ?? [];
  const changedCount = shown.filter(f => f.changed).length;
  const locked = busy || !model;

  return <section className="header-panel" aria-label="Map header">
    <button type="button" className="header-panel__toggle" aria-expanded={open} aria-controls={bodyId} disabled={busy} onClick={() => setOpen(o => !o)}>
      <span>Map header</span>
      {changedCount > 0 && <span className="header-panel__count">{changedCount} changed</span>}
    </button>
    {open && <div id={bodyId} className="header-panel__body">
      {loadError && <p className="save-dialog__refusal" role="alert">{loadError}</p>}
      {!model && !loadError && <p role="status">Loading header...</p>}
      {shown.map(field => {
        const id = `${bodyId}-${field.key}`;
        const own = failure?.key === field.key ? failure : null;
        const draft = draftError?.key === field.key ? draftError : null;
        return <div key={field.key} className="header-panel__field">
          <label htmlFor={id}>{field.label}</label>
          {field.options.length > 0
            ? <select key={`${epoch}:${field.value}`} id={id} value={field.value} disabled={locked}
                onChange={e => { if (e.target.value !== field.value) void send(field.key, e.target.value); }}>
                {optionsOf(field).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            : <input key={`${epoch}:${field.value}`} id={id} type="text" defaultValue={field.value} disabled={locked}
                onBlur={e => commitText(field, e.target.value)}
                onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => { if (e.key === "Enter") commitText(field, e.currentTarget.value); }} />}
          {field.changed && <div className="header-panel__changed">
            <span role="status">changed (was {field.original})</span>
            <button type="button" className="map-canvas__btn" aria-label={`Discard ${field.key}`} disabled={locked} onClick={() => void send(field.key, field.original)}>Discard</button>
          </div>}
          {own && <div className="save-dialog__refusal" role="alert">
            <p>{own.message}</p>
            {own.closest.length > 0 && <div className="header-panel__closest">
              <span>Closest matches:</span>
              {own.closest.map(c => <button key={c} type="button" className="map-canvas__btn" disabled={busy} onClick={() => void send(own.key, c)}>{c}</button>)}
            </div>}
          </div>}
          {draft && <p className="save-dialog__refusal" role="alert">{draft.message}</p>}
        </div>;
      })}
    </div>}
  </section>;
}
