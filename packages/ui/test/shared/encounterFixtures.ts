import type { EncounterMethodPayload, EncounterSlotPayload, EncountersPayload, GbcEncounterEditorPayload, GbcRatePayload, GbcWildRowPayload, GbcWildTime } from "@pokemap/server/src/encounterPayload.js";

const slot = (species: string, minLevel: number, maxLevel: number, percent: number | null, rod?: "old" | "good" | "super"): EncounterSlotPayload =>
  ({ species, minLevel, maxLevel, percent, unreachable: percent === null, ...(rod ? { rod } : {}) });

/** The real fishing layout: 10 slots, three rods of 2, 3 and 5 slots, each summing to 100. */
const FISH_WEIGHTS = [70, 30, 60, 20, 20, 40, 40, 15, 4, 1];
const fishing: EncounterMethodPayload = {
  encounterRate: 30, weights: FISH_WEIGHTS, chances: [],
  slots: FISH_WEIGHTS.map((w, i) => slot(i < 2 ? "SPECIES_MAGIKARP" : i < 5 ? "SPECIES_BARBOACH" : "SPECIES_CORPHISH", 5, 10, w, i < 2 ? "old" : i < 5 ? "good" : "super")),
  rods: [{ rod: "old", from: 0, count: 2, chances: [] }, { rod: "good", from: 2, count: 3, chances: [] }, { rod: "super", from: 5, count: 5, chances: [] }],
};

/** Two variants: `gRoute101` (weighted land with one surplus slot, plus fishing) and `gRoute101_Night` (a group without weights, water addable). */
export function gbaPayload(over: { zigzagoonPercent?: number; species0?: string; pending?: boolean } = {}): EncountersPayload {
  return {
    mapName: "Route101", mapId: "MAP_ROUTE101", pending: over.pending ?? false, defects: [],
    speciesList: ["SPECIES_ZIGZAGOON", "SPECIES_WURMPLE", "SPECIES_POOCHYENA", "SPECIES_MAGIKARP", "SPECIES_BARBOACH", "SPECIES_CORPHISH"],
    variants: [
      { baseLabel: "gRoute101", group: "gWildMonHeaders", addable: [], methods: {
        land_mons: { encounterRate: 20, weights: [60, 40], chances: [], slots: [
          slot(over.species0 ?? "SPECIES_ZIGZAGOON", 2, 3, over.zigzagoonPercent ?? 60), slot("SPECIES_WURMPLE", 2, 3, 40), slot("SPECIES_POOCHYENA", 2, 2, null),
        ] },
        fishing_mons: fishing,
      } },
      { baseLabel: "gRoute101_Night", group: "gWildMonHeaders2", addable: ["water_mons"], methods: {
        land_mons: { encounterRate: 10, weights: [], chances: [], slots: [slot("SPECIES_POOCHYENA", 3, 4, null), slot("SPECIES_ZIGZAGOON", 3, 4, null)] },
      } },
    ],
  };
}

export const gbaSingleVariant = (): EncountersPayload => { const p = gbaPayload(); return { ...p, variants: [p.variants[0]!] }; };

/** gRoute101_Night after its water method was added: it is an editable table now, no longer addable. */
export function gbaNightWithWater(): EncountersPayload {
  const p = gbaPayload();
  const night = p.variants[1]!;
  night.addable = [];
  night.methods = { ...night.methods, water_mons: { encounterRate: 4, weights: [100], chances: [], slots: [{ species: "SPECIES_WURMPLE", minLevel: 12, maxLevel: 12, percent: 100, unreachable: false }] } };
  return p;
}

const rate = (percent: number | null): GbcRatePayload => ({ raw: percent === null ? "DEFAULT_RATE" : `${percent} percent`, resolved: 25, percent });
const rows = (time: GbcWildTime): GbcWildRowPayload[] => [
  { slot: 0, level: time === "morn" ? 2 : time === "day" ? 3 : 4, species: time === "nite" ? "HOOTHOOT" : "PIDGEY", percent: 30 },
  { slot: 1, level: 5, species: "RATTATA", percent: 20 },
];

/** Grass with three time tabs, a swarm grass table, a water table, and a fishing block that row 3e must not show. */
export function gbcPayload(over: { unavailable?: boolean; nullRate?: boolean } = {}): GbcEncounterEditorPayload {
  return {
    mapName: "Route29", mapConst: "ROUTE_29", pending: [], unavailable: over.unavailable ?? false,
    tables: [
      { kind: "grass", file: "data/wild/johto_grass.asm", mapId: "ROUTE_29", swarm: false,
        rates: { morn: rate(over.nullRate ? null : 10), day: rate(10), nite: rate(5) }, rows: { morn: rows("morn"), day: rows("day"), nite: rows("nite") } },
      { kind: "grass", file: "data/wild/swarm_grass.asm", mapId: "ROUTE_29", swarm: true,
        rates: { morn: rate(8), day: rate(8), nite: rate(8) }, rows: { morn: rows("morn"), day: rows("day"), nite: rows("nite") } },
      { kind: "water", file: "data/wild/johto_water.asm", mapId: "ROUTE_29", swarm: false, rate: rate(2), rows: [{ slot: 0, level: 15, species: "TENTACOOL", percent: 90 }] },
    ],
    sources: [],
    fishing: { groupName: "FISHGROUP_SHORE", groupIndex: 1, chance: rate(50), rods: [], timeGroups: [] }, swarmFishing: null,
    treemon: { tree: null, rock: null }, roam: { rows: [] }, contest: { rows: [] },
    sharing: { fishGroup: null, swarmFishGroup: null, treemonSets: [], timeGroups: [], roam: [] },
    speciesList: ["PIDGEY", "RATTATA", "HOOTHOOT", "TENTACOOL"],
    defects: over.unavailable ? [{ file: "data/wild/johto_grass.asm", message: "row count is 20, expected 21", kind: "build", fix: "restore the file" }] : [],
  };
}
