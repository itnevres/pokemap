import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { errorMessage } from "@pokemap/core/errorMessage";
import { postJson } from "../hooks/useGuardedFetch.js";
import { trapDialogFocus, useRestoreFocus } from "./dialogFocus.js";
import { EncounterTableView } from "./EncounterTableView.js";
import {
  isRecord, readSessionFlags,
  type EncounterBody, type EncounterEditModel, type EncounterFields, type EncounterSessionLink, type EncounterTable, type SlotField,
} from "./encounterModel.js";

export interface EncounterEditorProps {
  mapName: string;
  fields: EncounterFields;
  session: EncounterSessionLink;
  onClose(): void;
}

/** A refused edit: the server's text, and (for a species) its nearest matches as one-click retries. */
interface Failure { message: string; closest: string[]; retry?: (value: string) => EncounterBody }

const numeric = (text: string): string | number => (text.trim() !== "" && Number.isFinite(Number(text)) ? Number(text) : text);

/** Both families' wild-encounter editor, over the neutral `EncounterEditModel`; every control is a native input or select. */
export function EncounterEditor({ mapName, fields, session, onClose }: EncounterEditorProps) {
  useRestoreFocus();
  const url = `/api/edit/${encodeURIComponent(mapName)}/encounters`;
  const listId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [model, setModel] = useState<EncounterEditModel | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [epoch, setEpoch] = useState(0); // bumped on a refusal: remounts the inputs so they show the staged values again
  const [variantId, setVariantId] = useState<string | null>(null);
  const [tabId, setTabId] = useState<string | null>(null);
  const [addId, setAddId] = useState("");
  const [addForm, setAddForm] = useState({ rate: "", species: "", level: "" });
  const alive = useRef(true);
  const latest = useRef(0); // a reply older than the newest request never lands
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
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
      setModel(fields.parse(body)); setLoadError(null);
    } catch (e) { if (alive.current && mine === latest.current) setLoadError(errorMessage(e)); }
  }, [url, fields]);
  useEffect(() => { void load(); }, [load]);

  /** POSTs one op. A refusal shows the server's text and leaves the shown values at the last staged payload. */
  const send = useCallback(async (body: EncounterBody, retry?: Failure["retry"]) => {
    const mine = ++latest.current;
    setBusy(true);
    try {
      const r = await postJson(url, body);
      const reply: unknown = await r.json().catch(() => null);
      if (!alive.current) return;
      if (!r.ok) {
        const text = isRecord(reply) && typeof reply.error === "string" ? reply.error : `POST ${url} -> ${r.status}`;
        const closest = isRecord(reply) && Array.isArray(reply.closest) ? reply.closest.filter((c): c is string => typeof c === "string") : [];
        setFailure({ message: text, closest, ...(retry ? { retry } : {}) });
        setEpoch(n => n + 1);
        return;
      }
      if (mine !== latest.current) return;
      const flags = readSessionFlags(reply);
      if (flags) sessionRef.current.applyFlags(flags);
      setModel(fields.parse(reply)); setFailure(null); setLoadError(null);
    } catch (e) { if (alive.current) setFailure({ message: errorMessage(e), closest: [] }); }
    finally { if (alive.current) setBusy(false); }
  }, [url, fields]);

  const history = async (kind: "undo" | "redo") => {
    setBusy(true);
    try { await (kind === "undo" ? sessionRef.current.undo() : sessionRef.current.redo()); setFailure(null); await load(); }
    catch (e) { if (alive.current) setFailure({ message: errorMessage(e), closest: [] }); }
    finally { if (alive.current) setBusy(false); }
  };

  const onSlot = (table: EncounterTable, slot: number, field: SlotField, text: string) => {
    const value = field === "species" ? text : numeric(text);
    void send(table.slotBody(slot, field, value), field === "species" ? v => table.slotBody(slot, field, v) : undefined);
  };
  const onRate = (table: EncounterTable, text: string) => { if (table.rate) void send(table.rate.body(Number(numeric(text)))); };

  useLayoutEffect(() => { (panel.current?.querySelector<HTMLElement>("select, button, input") ?? panel.current)?.focus(); }, [Boolean(model)]);
  useLayoutEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || [...document.querySelectorAll('[aria-modal="true"]')].at(-1) !== panel.current) return;
      event.preventDefault(); event.stopPropagation(); closeRef.current();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, []);
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => { if (!event.defaultPrevented) trapDialogFocus(event); };

  // E6: with more than one variant none is selected until the user picks one; a single variant is preselected.
  const variants = model?.variants ?? [];
  const variant = variants.find(v => v.id === variantId) ?? (variants.length === 1 ? variants[0] : undefined);
  const tabs = variant ? [...new Map(variant.tables.flatMap(t => (t.tab ? [[t.tab.id, t.tab.label] as const] : []))).entries()] : [];
  const activeTab = tabs.find(([id]) => id === tabId)?.[0] ?? tabs[0]?.[0];
  const shown = variant?.tables.filter(t => !t.tab || t.tab.id === activeTab) ?? [];
  const locked = busy || !model || model.unavailable;
  const addable = variant?.addable.find(a => a.id === addId);
  const addValid = addable !== undefined && addForm.rate.trim() !== "" && addForm.species.trim() !== "" && addForm.level.trim() !== "";

  return <div className="warp-modal__backdrop add-event-dialog__backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div ref={panel} className="warp-modal__panel add-event-dialog encounter-editor" role="dialog" aria-modal="true" aria-label={`Encounters: ${mapName}`} tabIndex={-1} onKeyDown={keyDown}>
      <h2>Encounters: {mapName}</h2>
      <div className="encounter-editor__bar">
        {model?.pending && <span role="status" className="encounter-editor__pending">unsaved encounter edits</span>}
        <button type="button" className="map-canvas__btn" aria-label="Undo" disabled={busy || !session.canUndo} onClick={() => void history("undo")}>Undo</button>
        <button type="button" className="map-canvas__btn" aria-label="Redo" disabled={busy || !session.canRedo} onClick={() => void history("redo")}>Redo</button>
      </div>
      {loadError && <p className="save-dialog__refusal" role="alert">{loadError}</p>}
      {!model && !loadError && <p role="status">Loading encounters...</p>}
      {model?.unavailable && <div role="alert" className="save-dialog__refusal"><p>The wild-encounter files do not parse, so editing is off.</p>
        {model.defects.map(d => <p key={d}>{d}</p>)}</div>}
      {model && variants.length === 0 && !model.unavailable && <p role="status">This map has no encounter tables.</p>}
      {model && variants.length > 0 && <>
        <datalist id={listId}>{model.speciesList.map(s => <option key={s} value={s} />)}</datalist>
        <label>Variant
          <select aria-label="Encounter variant" value={variant?.id ?? ""} disabled={locked} onChange={e => { setVariantId(e.target.value || null); setTabId(null); setAddId(""); }}>
            {!variant && <option value="">Choose a variant...</option>}
            {variants.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        </label>
        {tabs.length > 0 && <div role="group" aria-label="Time of day" className="encounter-editor__tabs">
          {tabs.map(([id, label]) => <button key={id} type="button" className="map-canvas__btn" aria-pressed={id === activeTab} onClick={() => setTabId(id)}>{label}</button>)}
        </div>}
        {shown.map(t => <EncounterTableView key={`${t.id}:${epoch}`} table={t} speciesListId={listId} disabled={locked} onSlot={onSlot} onRate={onRate} />)}
        {variant && variant.addable.length > 0 && <form className="encounter-editor__add" aria-label="Add method"
          onSubmit={e => { e.preventDefault(); if (addable && addValid) void send(addable.body(Number(addForm.rate), addForm.species.trim(), Number(addForm.level))); }}>
          <label>Add method
            <select aria-label="Method to add" value={addId} disabled={locked} onChange={e => setAddId(e.target.value)}>
              <option value="">Choose a method...</option>
              {variant.addable.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </label>
          {addable && <>
            <label>Rate (0 to 255)<input aria-label="New method rate" type="number" min={0} max={255} value={addForm.rate} disabled={locked} onChange={e => setAddForm({ ...addForm, rate: e.target.value })} /></label>
            <label>Species<input aria-label="New method species" list={listId} value={addForm.species} disabled={locked} onChange={e => setAddForm({ ...addForm, species: e.target.value })} /></label>
            <label>Level<input aria-label="New method level" type="number" min={1} max={100} value={addForm.level} disabled={locked} onChange={e => setAddForm({ ...addForm, level: e.target.value })} /></label>
            <button type="submit" className="map-canvas__btn" disabled={locked || !addValid}>Add method</button>
          </>}
        </form>}
      </>}
      {failure && <div className="save-dialog__refusal" role="alert">
        <p>{failure.message}</p>
        {failure.closest.length > 0 && failure.retry && <div className="encounter-editor__closest">
          <span>Closest matches:</span>
          {failure.closest.map(c => <button key={c} type="button" className="map-canvas__btn" disabled={busy} onClick={() => void send(failure.retry!(c), failure.retry)}>{c}</button>)}
        </div>}
      </div>}
      <div className="save-dialog__actions"><button type="button" className="map-canvas__btn" onClick={onClose}>Close</button></div>
    </div>
  </div>;
}
