/**
 * The family-neutral shape the EncounterEditor dialog renders (Plan 3 row 3e, spec "Design / Core").
 * `gba/encounterFields.ts` and `gbc/encounterFields.ts` each turn their server payload into an
 * `EncounterEditModel` and build the POST bodies, so the dialog never branches on family.
 * Every number shown (percent included) is copied from the payload: the UI never recomputes (E8).
 */

/** A POST body for `/api/edit/:map/encounters`. */
export type EncounterBody = Record<string, unknown>;

/** `level` is the GBC single level; `min`/`max` are GBA's. */
export type SlotField = "species" | "min" | "max" | "level";

export interface EncounterRow {
  slot: number;
  species: string;
  /** GBA minimum level, or the GBC single level. */
  min: number;
  /** GBA maximum level; null for a table with a single level. */
  max: number | null;
  /** Server percent for this slot; null shows a blank cell. */
  percent: number | null;
  /** "of Old Rod" style tail, shown after the percent. */
  percentOf?: string;
  /** Beyond the weight list: shown "unreachable (no weight)" and still editable (E3). */
  unreachable: boolean;
}

/** A run of consecutive rows with a boundary drawn before it (the fishing rods, E7). */
export interface EncounterRowGroup { label: string; from: number; count: number }

export interface EncounterRate {
  label: string;
  value: number | null;
  min: number;
  max: number;
  /** Source spelling shown when `value` is null (a rate the editor cannot edit). */
  rawText?: string;
  body(value: number): EncounterBody;
}

export interface EncounterTable {
  id: string;
  label: string;
  /** Sub-tab inside the variant (GBC time of day); tables without one are always shown. Never merged. */
  tab?: { id: string; label: string };
  rate: EncounterRate | null;
  rows: EncounterRow[];
  groups: EncounterRowGroup[];
  /** The group has no weights: the percent column stays blank. */
  weightless: boolean;
  slotBody(slot: number, field: SlotField, value: string | number): EncounterBody;
}

export interface AddableMethod { id: string; label: string; body(rate: number, species: string, level: number): EncounterBody }

export interface EncounterVariant {
  id: string;
  label: string;
  tables: EncounterTable[];
  addable: AddableMethod[];
}

export interface EncounterEditModel {
  mapName: string;
  variants: EncounterVariant[];
  speciesList: readonly string[];
  /** The map's session holds unsaved encounter edits. */
  pending: boolean;
  /** GBC: the staged wild files do not parse. Editing is off and `defects` says why. */
  unavailable: boolean;
  defects: string[];
}

/** What each family file exports: its payload reader. Throws a plain Error on a payload of the wrong shape. */
export interface EncounterFields {
  parse(raw: unknown): EncounterEditModel;
}

/** The edit session's Undo/Redo and flag sink, as the dialog needs them. */
export interface EncounterSessionLink {
  canUndo: boolean;
  canRedo: boolean;
  undo(): Promise<void>;
  redo(): Promise<void>;
  /** Takes the POST reply's `session` object (isDirty/canUndo/canRedo) so Undo, Redo and Save follow. */
  applyFlags(flags: { isDirty: boolean; canUndo: boolean; canRedo: boolean }): void;
}

export const isRecord = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);

/** Reads `{isDirty, canUndo, canRedo}` off a reply's `session`; null when the reply does not carry them. */
export function readSessionFlags(raw: unknown): { isDirty: boolean; canUndo: boolean; canRedo: boolean } | null {
  if (!isRecord(raw) || !isRecord(raw.session)) return null;
  const { isDirty, canUndo, canRedo } = raw.session;
  if (typeof isDirty !== "boolean" || typeof canUndo !== "boolean" || typeof canRedo !== "boolean") return null;
  return { isDirty, canUndo, canRedo };
}
