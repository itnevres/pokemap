import type {
  GbcEncounterEditorPayload, GbcFishRowPayload, GbcFishingPayload, GbcRatePayload, GbcTreemonRowPayload,
} from "@pokemap/server/src/encounterPayload.js";
import { gbcPayload } from "./encounterFixtures.js";

const percentRate = (percent: number): GbcRatePayload => ({ raw: `${percent} percent`, resolved: Math.round(percent * 2.55), percent });

/** A species rod row: `percent` is the probability, `threshold` the cumulative `N percent` the source stores. */
const fishRow = (index: number, percent: number, threshold: number, species: string, level: number): GbcFishRowPayload =>
  ({ index, percent, threshold: percentRate(threshold), species, level });

/** A rod row that reads `TimeFishGroups[timeGroup]` instead of naming a species. */
const timeRow = (index: number, percent: number, threshold: number, timeGroup: number): GbcFishRowPayload =>
  ({ index, percent, threshold: percentRate(threshold), timeGroup });

const treemonRows = (rows: [number, string, number][]): GbcTreemonRowPayload[] =>
  rows.map(([percent, species, level], index) => ({ index, percent, species, level }));

export const fishingGroup = (groupName: string, groupIndex: number): GbcFishingPayload => ({
  groupName, groupIndex, chance: percentRate(50),
  rods: [
    { rod: "old", rows: [fishRow(0, 70, 70, "MAGIKARP", 5), fishRow(1, 30, 100, "GOLDEEN", 5)] },
    { rod: "good", rows: [fishRow(0, 40, 40, "POLIWAG", 10), timeRow(1, 40, 80, 2), fishRow(2, 20, 100, "GOLDEEN", 10)] },
    { rod: "super", rows: [fishRow(0, 50, 50, "SHELLDER", 20), fishRow(1, 50, 100, "STARYU", 20)] },
  ],
  timeGroups: [{ index: 2, day: { species: "KRABBY", level: 20 }, nite: { species: "CHINCHOU", level: 22 } }],
});

/**
 * The editor payload for the tables row 3i shows: the map's fishing group (an Old, a Good with one time-group row, and a Super Rod),
 * a Headbutt set and a Rock Smash set, two roam rows and the bug-contest table. Built from the real payload types; a test
 * that needs another shape edits the returned object.
 */
export function gbcWildTablesPayload(): GbcEncounterEditorPayload {
  return {
    ...gbcPayload(),
    fishing: fishingGroup("FISHGROUP_SHORE", 1),
    swarmFishing: null,
    treemon: {
      tree: { setConst: "TREEMON_SET_CANYON", index: 2, yieldsNothing: false,
        common: treemonRows([[50, "SPEAROW", 10], [30, "AIPOM", 11], [20, "HERACROSS", 12]]), rare: treemonRows([[70, "PINECO", 13], [30, "SNUBBULL", 14]]) },
      rock: { setConst: "TREEMON_SET_ROCK", index: 5, yieldsNothing: false, common: treemonRows([[60, "KRABBY", 15], [40, "SHUCKLE", 16]]), rare: null },
    },
    roam: { rows: [{ index: 0, startMap: "ROUTE_29", jumps: ["ROUTE_30", "ROUTE_31"] }, { index: 1, startMap: "ROUTE_30", jumps: ["ROUTE_29"] }] },
    contest: { rows: [
      { index: 0, percent: 40, species: "CATERPIE", minLevel: 7, maxLevel: 12 },
      { index: 1, percent: 35, species: "WEEDLE", minLevel: 8, maxLevel: 13 },
      { index: 2, percent: 25, species: "PARAS", minLevel: 9, maxLevel: 14 },
      { index: 3, percent: -1, species: "SCYTHER", minLevel: 10, maxLevel: 15 },
    ] },
    sharing: {
      fishGroup: { name: "FISHGROUP_SHORE", usedBy: ["Route29", "Route30"] },
      swarmFishGroup: null,
      treemonSets: [
        { setConst: "TREEMON_SET_CANYON", tree: ["Route29", "Route30"], rock: [], sharesDataWith: ["TREEMON_SET_CITY"] },
        { setConst: "TREEMON_SET_ROCK", tree: [], rock: ["Route29"], sharesDataWith: [] },
      ],
      timeGroups: [{ index: 2, rodRows: 3 }],
      roam: [{ startMap: "ROUTE_29", targetOf: 1 }, { startMap: "ROUTE_30", targetOf: 0 }],
    },
    speciesList: ["MAGIKARP", "GOLDEEN", "POLIWAG", "KRABBY", "CHINCHOU", "SHELLDER", "STARYU", "SPEAROW", "AIPOM", "CATERPIE", "WEEDLE", "BUTTERFREE"],
  };
}
