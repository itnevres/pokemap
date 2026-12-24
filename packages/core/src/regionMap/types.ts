export type Liveness = "built" | "included" | "unreferenced" | "unknown";
export type IdKey = "map_section" | "id";
export type JsonValue = null | boolean | number | string | JsonValue[] | { [k: string]: JsonValue };

export interface SectionEntry {
  /** 0-based position in its JSON array (skipped non-object elements still count). */
  index: number;
  /** The one id key this entry carries as a string; null when it has neither or both. */
  idKey: IdKey | null;
  id: string | null;
  name: string | null;
  x: number | null;
  y: number | null;
  width: number | null;
  height: number | null;
  /** Every key not lifted above, in file order, values untouched. */
  extra: Array<[string, JsonValue]>;
}

export interface SectionList {
  /** Top-level JSON property, e.g. "map_sections", "hns_map_sections". */
  jsonKey: string;
  /** The single id key all entries use; null when none or mixed. */
  idKey: IdKey | null;
  /** What the paired templates read for this list; null = unchecked. */
  templateKey: IdKey | null;
  entries: SectionEntry[];
}

export interface TemplateLoop { variable: string; listKey: string; line: number; reads: { property: string; line: number }[] }

export interface RegionMapSource {
  /** Project-relative, forward slashes. */
  path: string;
  kind: "sections-json" | "sections-template";
  liveness: Liveness;
  /** Lower-case hex sha256 of the file's bytes. */
  rawSha256: string;
  /** sections-json only, else []. */
  lists: SectionList[];
  /** sections-json only: top-level properties that are not lists, file order. */
  meta: Array<[string, JsonValue]>;
  /** sections-template only, else []. */
  loops: TemplateLoop[];
}

export type FindingCode =
  | "JSON_UNREADABLE" | "JSON_SHAPE" | "KEY_MIXED" | "KEY_TEMPLATE_MISMATCH" | "TEMPLATE_KEY_UNKNOWN" | "ENTRY_NO_ID"
  | "LAYER_NAME_UNRESOLVED"
  | "PAGE_ID_DUPLICATE"
  | "GRID_SIZE_UNRESOLVED" | "GRID_SHAPE" | "ENTRY_TABLE_SHAPE" | "SOURCE_UNREADABLE"
  | "ART_SHAPE" | "ART_PAL_MISSING" | "ART_PNG_UNREADABLE" | "ART_PAL_UNREADABLE" | "ART_PAL_RANGE" | "ART_PAL_OFFSET"
  | "FOOTPRINT_MISMATCH" | "SECTION_NO_GRID" | "GRID_ID_NOT_IN_JSON" | "MAP_SECTION_NOT_IN_JSON" | "UNSUPPORTED_SHAPE"
  | "LANDMARK_NO_ROW"
  | "LANDMARK_NO_CONSTANT"
  | "LANDMARK_NAME_MISSING"
  | "FLYPOINT_UNKNOWN_LANDMARK"
  | "REGION_SPLIT_COMMENTS"
  | "REGION_SPLIT_UNRESOLVED";

export interface Rect { x: number; y: number; w: number; h: number }

export interface ArtRef {
  stem: string;
  png: string;
  pal: string;
  bin: string;
  widthPx: number;
  heightPx: number;
  palBase: number;
  /** GBC only: the asm file that gives each tile id its palette. */
  palMap?: string;
}

export interface RegionMapItem {
  id: string;
  label: string;
  kind: "section" | "landmark" | "flypoint";
  rect: Rect | null;
  point: { x: number; y: number } | null;
  detail: Record<string, unknown>;
}

export interface RegionMapPage {
  id: string;
  label: string;
  widthPx: number;
  heightPx: number;
  art: ArtRef | null;
  items: RegionMapItem[];
}

export interface FileSource {
  path: string;
  kind: "grid-header" | "entry-table" | "art" | "unsupported-shape"
    | "landmarks" | "landmark-constants" | "flypoints" | "flypoint-constants";
  liveness: Liveness;
  rawSha256: string;
  items: { name: string; detail: Record<string, string | number | null> }[];
}

export interface RegionMapModel {
  family: "gba" | "gbc";
  pages: RegionMapPage[];
  sources: Array<RegionMapSource | FileSource>;
  findings: RegionMapFinding[];
}

/** A defect names the component and what to change (D25) without stopping the load; a finding is information. */
export interface RegionMapFinding {
  severity: "defect" | "finding";
  code: FindingCode;
  path: string;
  message: string;
  fix: string | null;
}

export interface RegionMapSources {
  sources: RegionMapSource[];
  findings: RegionMapFinding[];
}
