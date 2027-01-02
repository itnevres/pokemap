import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { errorMessage } from "@pokemap/core/errorMessage";
import type { EdgeSide } from "../canvas/EdgeGhost.js";
import { fetchGuarded, postJson } from "../hooks/useGuardedFetch.js";
import type { FieldSpec } from "../shell/adapter.js";
import { trapDialogFocus, useRestoreFocus } from "./dialogFocus.js";
import { isRecord } from "./format.js";

/** `/api/map-create/options`, both families: only the family's field specs read the family-only keys. */
export interface CreateMapOptions {
  groups: string[];
  group: string;
  maps: string[];
  size: { width: number; height: number };
  header: Record<string, unknown>;
  headerOptions: Record<string, string[] | undefined>;
  layoutVersions?: string[];
  primaryTilesets?: string[];
  secondaryTilesets?: string[];
  primary?: string;
  secondary?: string;
  tilesets?: string[];
  tileset?: string;
}

export interface CreateMapConnection { neighbour: string; side: EdgeSide; offset: number }

/** What one family adds to the shared dialog. Values are keyed by `FieldSpec.key`; `header.<key>` is a header field. */
export interface CreateMapSpec {
  sides(map: string): Promise<EdgeSide[]>;
  /** The constants derived from a name, keyed as the form sends them. */
  constants(name: string): Record<string, string>;
  /** The family's tileset choice for a blank map. */
  tilesetFields(options: CreateMapOptions): FieldSpec[];
  headerFields(options: CreateMapOptions): FieldSpec[];
  defaults(options: CreateMapOptions): Record<string, string>;
  /** The body `/api/map-create/plan` takes. */
  form(values: Record<string, string>, options: CreateMapOptions, connection: CreateMapConnection): object;
}

export interface CreatedMap { files: string[]; warning?: string; reopenRequired?: boolean }
export interface MapSize { width: number; height: number }
/** The request in flight. Only "create" writes files. */
export type CreateMapRequest = false | "review" | "create";

const SIDE_LABELS: Record<string, string> = { up: "North", down: "South", left: "West", right: "East" };

/** The dialog's fields, in order. `sides` are the sides this family still offers. */
export function createMapFields(spec: CreateMapSpec, options: CreateMapOptions, values: Record<string, string>, sides: readonly EdgeSide[]): FieldSpec[] {
  const copy = values.contents === "copy";
  return [
    { key: "side", label: "Side", kind: "select", options: [...sides] },
    { key: "offset", label: "Offset", kind: "number" },
    { key: "name", label: "Name", kind: "text" },
    ...Object.keys(spec.constants("")).map((key): FieldSpec => ({ key, label: key === "layoutId" ? "Layout constant" : "Map constant", kind: "text" })),
    { key: "group", label: "Group", kind: "select", options: options.groups },
    { key: "contents", label: "Contents", kind: "select", options: ["blank", "copy"] },
    ...(copy ? [{ key: "fromMap", label: "Copy from", kind: "select" as const, options: options.maps }] : []),
    { key: "width", label: "Width", kind: "number", locked: copy },
    { key: "height", label: "Height", kind: "number", locked: copy },
    ...(copy ? [] : spec.tilesetFields(options)),
    // Never defaulted: the person chooses one.
    ...(options.layoutVersions?.length ? [{ key: "layoutVersion", label: "layout_version", kind: "select" as const, options: options.layoutVersions }] : []),
    ...spec.headerFields(options),
  ];
}

/** Only the header values the person changed; the planner copies the rest from the neighbour. */
export function changedHeader(values: Record<string, string>, options: CreateMapOptions, read: (key: string, value: string) => unknown = (_k, v) => v) {
  const changed = Object.entries(values).flatMap(([key, value]) => {
    if (!key.startsWith("header.") || value === "") return [];
    const name = key.slice("header.".length);
    return value === String(options.header[name] ?? "") ? [] : [[name, read(name, value)] as const];
  });
  return changed.length ? { header: Object.fromEntries(changed) } : {};
}

interface PlanFile { path: string; status: string; diff?: string }
interface Review { key: string; form: object; files: PlanFile[]; warnings: string[]; refusals: { code: string; message: string }[]; fingerprint: string }

const isPlan = (x: unknown): x is Omit<Review, "key" | "form"> =>
  isRecord(x) && Array.isArray(x.files) && Array.isArray(x.warnings) && Array.isArray(x.refusals) && typeof x.fingerprint === "string";
const isOptions = (x: unknown): x is CreateMapOptions =>
  isRecord(x) && Array.isArray(x.groups) && Array.isArray(x.maps) && isRecord(x.size) && isRecord(x.header) && isRecord(x.headerOptions);
const optionsFor = (map: string) => fetchGuarded(`/api/map-create/options?map=${encodeURIComponent(map)}`, isOptions);

const INTEGER = /^-?\d+$/;
const complete = (field: FieldSpec, value: string) =>
  field.locked || field.key.startsWith("header.")
  || (field.key === "offset" ? INTEGER.test(value) : field.kind === "number" ? /^[1-9]\d*$/.test(value) : value.trim() !== "");

export interface CreateMapDialogProps {
  spec: CreateMapSpec;
  map: string;
  /** Side and offset are the host's: the canvas ghost writes them too. "" picks the first offered side. */
  side: EdgeSide | "";
  offset: string;
  onSide(side: EdgeSide): void;
  onOffset(offset: string): void;
  /** The new map's size for the ghost; null while it is not known. */
  onSize(size: MapSize | null): void;
  onClose(): void;
  onCreated(result: CreatedMap): void;
  /** Set while a request runs, so the host does not close or re-pick the dialog under its answer. */
  busyRef?: { current: CreateMapRequest };
}

/** A non-modal panel, so the ghost on the canvas stays draggable while it is open. */
export function CreateMapDialog({ spec, map, side, offset, onSide, onOffset, onSize, onClose, onCreated, busyRef: hostBusy }: CreateMapDialogProps) {
  useRestoreFocus();
  const [loaded, setLoaded] = useState<{ options: CreateMapOptions; sides: EdgeSide[] } | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [copySize, setCopySize] = useState<{ map: string; size: MapSize; border: unknown } | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const sequence = useRef(0);
  const panel = useRef<HTMLFormElement>(null);

  useEffect(() => {
    let live = true;
    Promise.all([optionsFor(map), spec.sides(map)]).then(([options, sides]) => {
      if (!live) return;
      setValues({ contents: "blank", group: options.group, width: String(options.size.width), height: String(options.size.height), ...spec.defaults(options) });
      setLoaded({ options, sides });
    }, (e: unknown) => { if (live) setError(errorMessage(e)); });
    return () => { live = false; };
  }, [spec, map]);

  const sides = loaded?.sides;
  useEffect(() => {
    if (sides?.length && !sides.includes(side as EdgeSide)) onSide(sides[0]!);
  }, [sides, side, onSide]);

  useEffect(() => { panel.current?.focus(); }, []);
  const ready = loaded !== null;
  useEffect(() => { if (ready) panel.current?.querySelector<HTMLElement>("select, input")?.focus(); }, [ready]);

  const copy = values.contents === "copy";
  const fromMap = copy ? values.fromMap ?? "" : "";
  useEffect(() => {
    if (!fromMap) return;
    let live = true;
    optionsFor(fromMap).then(
      (o) => { if (live) setCopySize({ map: fromMap, size: o.size, border: o.header.border }); },
      (e: unknown) => { if (live) setError(errorMessage(e)); });
    return () => { live = false; };
  }, [fromMap]);

  const positive = (v: string | undefined) => (/^[1-9]\d*$/.test(v ?? "") ? Number(v) : null);
  const width = copy ? (copySize?.map === fromMap ? copySize.size.width : null) : positive(values.width);
  const height = copy ? (copySize?.map === fromMap ? copySize.size.height : null) : positive(values.height);
  // A copy keeps its source's border unless the person types one, so that is the default to show and compare with.
  const shown = loaded && copy && copySize?.map === fromMap
    ? { ...loaded.options, header: { ...loaded.options.header, border: copySize.border } } : loaded?.options;
  useEffect(() => { onSize(width === null || height === null ? null : { width, height }); }, [width, height, onSize]);

  // The constants follow the name until the person writes their own.
  const all: Record<string, string> = { ...spec.constants(values.name ?? ""), ...values, side, offset };
  const fields = loaded ? createMapFields(spec, shown!, all, loaded.sides) : [];
  // A cleared header field looks empty, but the planner would write the neighbour's or copy source's value.
  const cleared = fields.filter((f) => f.key.startsWith("header.") && all[f.key] === "" && String(shown!.header[f.key.slice("header.".length)] ?? "") !== "");
  const valid = cleared.length === 0 && loaded !== null && width !== null && height !== null && loaded.sides.includes(side as EdgeSide) && fields.every((f) => complete(f, all[f.key] ?? ""));
  const form = valid ? spec.form(all, shown!, { neighbour: map, side: side as EdgeSide, offset: Number(offset) }) : null;
  const key = JSON.stringify(form);

  // Any change to what would be sent, from a field or from the ghost, retires the review.
  // In the commit, not after it: a later bump would drop the answer of a review clicked straight away.
  useLayoutEffect(() => { sequence.current++; setReview(null); }, [key]);
  const reviewed = review !== null && review.key === key ? review : null;

  const set = (field: string, value: string) => {
    setError(null);
    sequence.current++;
    setReview(null);
    if (field === "side") onSide(value as EdgeSide);
    else if (field === "offset") onOffset(value);
    else setValues((v) => ({ ...v, [field]: value }));
  };

  // Whether the host lock is this panel's. The next panel's request takes the same lock.
  const holdsHost = useRef(false);
  // A panel closed during a review releases its lock: nothing waits for that answer. A create keeps it.
  useEffect(() => () => {
    if (holdsHost.current && hostBusy?.current === "review") { holdsHost.current = false; hostBusy.current = false; }
  }, [hostBusy]);

  const run = async (request: "review" | "create", work: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(null);
    if (hostBusy) { hostBusy.current = request; holdsHost.current = true; }
    // The pressed button is about to be disabled, which drops focus to the page. The panel keeps Escape working.
    panel.current?.focus();
    try { await work(); } finally {
      busyRef.current = false; setBusy(false);
      if (hostBusy && holdsHost.current) { holdsHost.current = false; hostBusy.current = false; }
    }
  };

  const reviewFiles = () => run("review", async () => {
    if (!form) return;
    setReview(null);
    const ticket = ++sequence.current;
    try {
      const plan = await postJson("/api/map-create/plan", form, isPlan);
      if (sequence.current === ticket) setReview({ ...plan, key, form });
    } catch (e) { if (sequence.current === ticket) setError(errorMessage(e)); }
  });

  const create = () => run("create", async () => {
    if (!reviewed || reviewed.refusals.length > 0) return;
    let response: Response;
    let body: unknown;
    try {
      response = await postJson("/api/map-create/commit", { form: reviewed.form, fingerprint: reviewed.fingerprint });
      body = await response.json();
    } catch (e) {
      // The request may have reached the server, so this cannot say the create failed.
      setReview(null);
      setError(`No answer from the server (${errorMessage(e)}). The map may have been written: reopen the project and check.`);
      return;
    }
    const answer = isRecord(body) ? body : {};
    if (response.ok) {
      onCreated({
        files: Array.isArray(answer.files) ? answer.files.map(String) : reviewed.files.map((f) => f.path),
        ...(typeof answer.warning === "string" && { warning: answer.warning }),
        ...(answer.reopenRequired === true && { reopenRequired: true }),
      });
      return;
    }
    const message = typeof answer.error === "string" ? answer.error : `the server answered ${response.status}`;
    if (answer.code === "DIRTY_MAPS" && Array.isArray(answer.dirtyMaps)) {
      setError(`Nothing was written. Save or discard the unsaved edits in ${answer.dirtyMaps.join(", ")}, then create again.`);
    } else if (answer.code === "PLAN_CHANGED") {
      setReview(null);
      setError("Nothing was written. The project changed since this review: review the files again.");
    } else if (answer.code === "REFUSED" && Array.isArray(answer.refusals)) {
      setReview({ ...reviewed, refusals: answer.refusals as Review["refusals"] });
    } else if (answer.code === "REOPEN_REQUIRED") {
      setError("Nothing was written. Reopen the project before creating another map.");
    } else {
      setError(message);
    }
  });

  const close = () => { if (!busyRef.current) onClose(); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };

  const control = (field: FieldSpec) => {
    const header = field.key.startsWith("header.") ? String(shown!.header[field.key.slice("header.".length)] ?? "") : "";
    let value = all[field.key] ?? header;
    if (field.locked) value = String((field.key === "width" ? width : height) ?? "");
    if (field.kind !== "select") {
      return <input aria-label={field.label} type={field.kind === "number" ? "number" : "text"} value={value} disabled={busy || field.locked}
        onChange={(e) => set(field.key, e.target.value)} />;
    }
    const options = field.options ?? [];
    const label = (option: string) => field.key === "side" ? SIDE_LABELS[option] ?? option
      : field.key === "contents" ? (option === "copy" ? "Copy from a map" : "Blank") : option;
    return <select aria-label={field.label} value={value} disabled={busy} onChange={(e) => set(field.key, e.target.value)}>
      {!value && <option value="">Choose...</option>}
      {value && !options.includes(value) && <option value={value}>{value}</option>}
      {options.map((o) => <option key={o} value={o}>{label(o)}</option>)}
    </select>;
  };

  return (
    <form ref={panel} className="save-dialog create-map-dialog" role="dialog" aria-label={`Add a map next to ${map}`}
      tabIndex={-1} data-escape-local="true" onKeyDown={onKeyDown} onSubmit={(e) => { e.preventDefault(); void reviewFiles(); }}>
      <h2 className="save-dialog__title">Add a map next to {map}</h2>
      {!loaded && !error && <p className="save-dialog__loading">Loading...</p>}
      {loaded && loaded.sides.length === 0 && <p role="status">Every side of {map} already has a connection.</p>}
      {fields.map((f) => <label key={f.key} className="create-map-dialog__field">{f.label}{control(f)}</label>)}
      {cleared.map((f) => <p key={f.key} className="save-dialog__refusal" role="alert">Fill in {f.label}: it cannot be left empty.</p>)}
      {reviewed && <section aria-label="Planned files">
        {reviewed.refusals.length > 0 && <ul className="save-dialog__refusal" role="alert">
          {reviewed.refusals.map((r) => <li key={r.code + r.message}>{r.message}</li>)}
        </ul>}
        {reviewed.warnings.length > 0 && <ul className="create-map-dialog__warnings" role="status">
          {reviewed.warnings.map((w) => <li key={w}>Warning: {w}</li>)}
        </ul>}
        <ul className="create-map-dialog__files">
          {reviewed.files.map((f) => <li key={f.path}>
            <span>{f.status}: {f.path}</span>
            {f.diff && <details><summary>Diff of {f.path}</summary><pre>{f.diff}</pre></details>}
          </li>)}
        </ul>
      </section>}
      {error && <p className="save-dialog__refusal" role="alert">{error}</p>}
      <div className="save-dialog__actions">
        <button type="button" className="map-canvas__btn" disabled={busy} onClick={close}>Cancel</button>
        <button type="submit" className="map-canvas__btn" disabled={busy || !valid}>Review files</button>
        <button type="button" className="map-canvas__btn save-dialog__btn--primary"
          disabled={busy || !reviewed || reviewed.refusals.length > 0} onClick={() => { void create(); }}>Create map</button>
      </div>
    </form>
  );
}

/** Stays until closed; the host renders it outside the shell, which the reload remounts. */
export function CreatedMapDialog({ result, onClose }: { result: CreatedMap; onClose(): void }) {
  useRestoreFocus();
  return (
    <div className="warp-modal__backdrop">
      <div className="save-dialog warp-modal__panel" role="dialog" aria-modal="true" aria-label="Map created"
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } else trapDialogFocus(e); }}>
        <h2 className="save-dialog__title">Map created</h2>
        {result.reopenRequired && <p className="save-dialog__refusal" role="alert">Reopen the project to see the new map.</p>}
        {result.warning && <p role="status">{result.warning}</p>}
        <p>Files written:</p>
        <ul className="create-map-dialog__files">{result.files.map((f) => <li key={f}>{f}</li>)}</ul>
        <div className="save-dialog__actions">
          <button type="button" className="map-canvas__btn save-dialog__btn--primary" autoFocus onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
