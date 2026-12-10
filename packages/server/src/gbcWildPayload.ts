import type { GbcEncounterSource } from "@pokemap/core/gbc/analyse/atlas";
import type { DataDefect } from "@pokemap/core/gbc/model/types";

/**
 * The wire shape of `GET|POST /api/edit/:map/encounters` for a GBC (pokecrystal-family) project
 * (Plan 3 row 3c). Exported so the editor UI reads the same types the server writes. Every table is
 * read from the STAGED `data/wild/*.asm` text (E8), so percentages and sources follow unsaved edits.
 * JSON-safe: no Maps or Sets.
 */

export type GbcWildTime = "morn" | "day" | "nite";

/** A `N percent` rate or threshold: the source spelling, the byte the game compares, and N when the spelling is a plain `N percent`. */
export interface GbcRatePayload {
  raw: string;
  resolved: number;
  percent: number | null;
}

/** One grass/water slot: its level and species, and its chance within the table's slot distribution (probabilities.asm). */
export interface GbcWildRowPayload {
  slot: number;
  level: number;
  species: string;
  percent: number;
}

export interface GbcGrassTablePayload {
  kind: "grass";
  file: string;
  mapId: string;
  swarm: boolean;
  rates: Record<GbcWildTime, GbcRatePayload>;
  rows: Record<GbcWildTime, GbcWildRowPayload[]>;
}

export interface GbcWaterTablePayload {
  kind: "water";
  file: string;
  mapId: string;
  swarm: boolean;
  rate: GbcRatePayload;
  rows: GbcWildRowPayload[];
}

export type GbcWildTablePayload = GbcGrassTablePayload | GbcWaterTablePayload;

/** One rod record. `percent` is the per-row probability (the cumulative threshold minus the previous one), null when a threshold is not a plain `N percent`. */
export interface GbcFishRowPayload {
  index: number;
  percent: number | null;
  threshold: GbcRatePayload;
  species?: string;
  level?: number;
  /** Set when the row reads `TimeFishGroups[timeGroup]` instead of naming a species. */
  timeGroup?: number;
}

export interface GbcFishTimeGroupPayload {
  index: number;
  day: { species: string; level: number };
  nite: { species: string; level: number };
}

export interface GbcFishingPayload {
  groupName: string;
  groupIndex: number;
  chance: GbcRatePayload;
  rods: { rod: "old" | "good" | "super"; rows: GbcFishRowPayload[] }[];
  /** The time-group rows this group's rods read. */
  timeGroups: GbcFishTimeGroupPayload[];
}

export interface GbcTreemonRowPayload {
  index: number;
  percent: number;
  species: string;
  level: number;
}

export interface GbcTreemonSetPayload {
  setConst: string;
  index: number;
  yieldsNothing: boolean;
  common: GbcTreemonRowPayload[];
  /** Null for a set with a single list. */
  rare: GbcTreemonRowPayload[] | null;
}

export interface GbcRoamRowPayload { index: number; startMap: string; jumps: string[] }
export interface GbcContestRowPayload { index: number; percent: number; species: string; minLevel: number; maxLevel: number }

/** E9: how many other places a shared edit reaches. Used-by counts include the map itself. */
export interface GbcWildSharingPayload {
  fishGroup: { name: string; usedBy: string[] } | null;
  /** The map's swarm fishing group (the one a fishing swarm swaps in), shown like `fishGroup`. */
  swarmFishGroup: { name: string; usedBy: string[] } | null;
  treemonSets: { setConst: string; tree: string[]; rock: string[]; sharesDataWith: string[] }[];
  timeGroups: { index: number; rodRows: number }[];
  roam: { startMap: string; targetOf: number }[];
}

export interface GbcEncounterEditorPayload {
  mapName: string;
  mapConst: string;
  /** Wild files (project-relative) with staged edits in this map's session. */
  pending: string[];
  /** True when the staged wild files do not parse: the tables are empty, `defects` says why, and edits are refused. */
  unavailable: boolean;
  tables: GbcWildTablePayload[];
  /** Per-slot percent sources from the staged tables (the same shape `/api/encounters/:name` serves). */
  sources: GbcEncounterSource[];
  fishing: GbcFishingPayload | null;
  /** The map's swarm fishing group, shown exactly as `fishing` is; null when the map has none. Its rods are edited with `fishRod` by `groupIndex`. */
  swarmFishing: GbcFishingPayload | null;
  treemon: { tree: GbcTreemonSetPayload | null; rock: GbcTreemonSetPayload | null };
  roam: { rows: GbcRoamRowPayload[] };
  contest: { rows: GbcContestRowPayload[] };
  sharing: GbcWildSharingPayload;
  speciesList: readonly string[];
  defects: DataDefect[];
}
