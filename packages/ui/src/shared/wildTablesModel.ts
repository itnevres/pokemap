/**
 * The shape the WildTablesDialog renders (Plan 3 row 3i): the GBC-only wild tables the EncounterEditor
 * does not show -- fishing, headbutt (treemon), roamers and contest. `gbc/wildTablesFields.ts` turns the
 * server payload into this model and builds the POST bodies, so the dialog never touches the wire shape.
 * Every number shown (percent included) is copied from the payload: the UI never recomputes (E8).
 */

/** A POST body for `/api/edit/:map/encounters` (the wild-table ops). */
export type WildBody = Record<string, unknown>;

/** A percent the user can edit. */
export interface WildPercent {
  value: number;
  min: number;
  max: number;
  body(value: number): WildBody;
}

/** A fishing group's bite chance: when `value` is null the source spells it another way and `rawText` is shown read-only. */
export interface WildChance {
  value: number | null;
  rawText?: string;
  min: number;
  max: number;
  body(value: number): WildBody;
}

/** A text field committed as a whole: a species or a map/set constant. */
export interface WildText { value: string; body(value: string): WildBody }

/** A whole-number field (a level). */
export interface WildLevel { value: number; body(value: number): WildBody }

/** One TimeFishGroups row (E14): a fishRod row that names it has no species or level of its own. */
export interface WildTimeGroup {
  index: number;
  /** "used by N rod rows" (E9); null shows no line. */
  usedBy: string | null;
  day: { species: WildText; level: WildLevel };
  nite: { species: WildText; level: WildLevel };
}

/** One row of a rod list. */
export interface WildFishRow {
  index: number;
  /** Set when the row reads `TimeFishGroups[timeGroup]` instead of naming a species. */
  timeGroup: number | null;
  /** Editable probability; null shows `percentText` instead of an input. */
  percent: WildPercent | null;
  percentText: string;
  /** Null on a timeGroup row: its day/nite species are edited through the time group (E14). */
  species: WildText | null;
  level: WildLevel | null;
}

export interface WildFishRod {
  label: string;
  rows: WildFishRow[];
  /** The percents' sum; null when a row's percent is missing, so no sum line is shown. */
  percentSum: number | null;
}

export interface WildFishingGroup {
  heading: string;
  chance: WildChance;
  /** "used by N maps: A, B" (E9); null shows no line. */
  usedBy: string | null;
  rods: WildFishRod[];
  timeGroups: WildTimeGroup[];
}

export interface WildTreemonList {
  list: "common" | "rare";
  /** `percent` is null on the last row: it takes the remainder so the list keeps summing to 100 (the server refuses any other sum). */
  rows: { index: number; percent: WildPercent | null; percentText: string; species: WildText; level: WildLevel }[];
}

export interface WildTreemonTable {
  kind: "tree" | "rock";
  heading: string;
  /** The set constant this map's row names now. */
  setConst: string;
  /** The set constants the payload offers; picking another one sends `treemonMap`. */
  setOptions: readonly string[];
  setBody(setConst: string): WildBody;
  /** "used by N maps" (E9); null shows no line. */
  usedBy: string | null;
  /** "shares data with set X" (E9); null shows no line. */
  sharesWith: string | null;
  /** True shows "this set yields no Pokemon" and no row editors. */
  yieldsNothing: boolean;
  lists: WildTreemonList[];
}

export interface WildRoamRow {
  index: number;
  /** The row's first argument: where the roamer is today. Shown read-only. */
  startMap: string;
  /** "also a jump target of N rows" (E9); null shows no line. */
  usedBy: string | null;
  jumps: { jumpIndex: number; target: WildText }[];
}

export interface WildContestRow {
  index: number;
  /** Editable percent; null on the catch-all row, which shows `percentText` instead. */
  percent: WildPercent | null;
  percentText: string;
  species: WildText;
  minLevel: WildLevel;
  maxLevel: WildLevel;
}

export type WildTab =
  | { id: "fishing"; label: string; groups: WildFishingGroup[] }
  | { id: "treemon"; label: string; tables: WildTreemonTable[] }
  | { id: "roam"; label: string; rows: WildRoamRow[] }
  | { id: "contest"; label: string; rows: WildContestRow[] };

export interface WildTablesModel {
  /** A tab exists only when the payload has something to show for it. */
  tabs: WildTab[];
  speciesList: readonly string[];
  /** Map constants the roam jump datalist offers, taken from the payload's roam rows. */
  mapOptions: readonly string[];
  /** The map's session holds unsaved wild edits. */
  pending: boolean;
  /** The staged wild files do not parse: editing is off and `defects` says why. */
  unavailable: boolean;
  defects: string[];
}

/** What each family file exports: its payload reader. Throws a plain Error on a payload of the wrong shape. */
export interface WildTablesFields {
  parse(raw: unknown): WildTablesModel;
}

/** The handlers every wild tab gets from the dialog. */
export interface WildTabProps {
  disabled: boolean;
  /** Datalist ids: the payload's species list and the roam rows' map constants. */
  speciesListId: string;
  mapListId: string;
  /** POSTs one op; `retry` rebuilds the body with a picked closest match. */
  send(body: WildBody, retry?: (value: string) => WildBody): void;
  /** Refuses a draft the editor will not send (an empty number, say). */
  refuse(message: string): void;
  /** Validates and sends a text field (species, map or set constant): an empty draft is refused; `field.body` is also the closest-match retry. */
  commitText(field: { body(value: string): WildBody }, name: string, text: string): void;
  /** Validates and sends a number field: an empty or non-numeric draft is refused, never sent (S2). */
  commitNumber(field: { body(value: number): WildBody }, name: string, text: string): void;
}
