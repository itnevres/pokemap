import type { Method, Rod, SpeciesChance } from "@pokemap/core/load/encounters";

/**
 * The wire shape of `GET|POST /api/edit/:map/encounters` for a GBA project (Plan 3 row 3c). Exported so
 * the editor UI reads the same types the server writes. Percentages come from the STAGED parse (E8).
 */

/** One slot of a method table. */
export interface EncounterSlotPayload {
  species: string;
  minLevel: number;
  maxLevel: number;
  /** Chance of this slot within its distribution (fishing: within its rod); null with no weight for it. */
  percent: number | null;
  /** True when the slot has no weight at all (group without `fields`, or a slot beyond the weight list). */
  unreachable: boolean;
  /** Fishing only: the rod this slot belongs to. */
  rod?: Rod;
}

/** One rod of a fishing table: its slot range and the merged per-species chances inside it. */
export interface EncounterRodPayload {
  rod: Rod;
  from: number;
  count: number;
  chances: SpeciesChance[];
}

export interface EncounterMethodPayload {
  encounterRate: number;
  /** The group's weights for this method (empty when the group declares no `fields`). */
  weights: number[];
  slots: EncounterSlotPayload[];
  /** Species merged across the whole table (not fishing, which uses `rods`). */
  chances: SpeciesChance[];
  /** Fishing only. */
  rods?: EncounterRodPayload[];
}

export interface EncounterVariantPayload {
  baseLabel: string;
  group: string;
  methods: Partial<Record<Method, EncounterMethodPayload>>;
  /** Methods the group declares but this variant lacks: the ones `addMethod` can add. */
  addable: Method[];
}

export interface EncountersPayload {
  mapName: string;
  mapId: string;
  variants: EncounterVariantPayload[];
  speciesList: readonly string[];
  /** The map's session holds staged wild_encounters.json edits. */
  pending: boolean;
  /** Reserved for source defects. */
  defects: never[];
}

export type * from "./gbcWildPayload.js";
