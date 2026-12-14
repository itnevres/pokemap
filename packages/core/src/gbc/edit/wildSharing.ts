import type { GbcFishRodRecord, GbcMap, GbcWildData } from "../model/types.js";
import { fishSwarmGroup } from "../load/encounters.js";

/**
 * "Used by" counts for the shared GBC wild tables (spec E9). A fishing group,
 * a headbutt/rock set, a time-group row and a roam target are each referenced
 * from several places; the editor tells the user how many before a shared
 * edit is staged. Pure functions over the already-parsed data: nothing here
 * reads disk or stages anything.
 */

/** Names of the maps whose fishing group is `groupName`, in `maps` order. */
export function fishGroupUsers(maps: readonly Pick<GbcMap, "name" | "fishGroup">[], groupName: string): string[] {
  return maps.filter((map) => map.fishGroup === groupName).map((map) => map.name);
}

/**
 * Names of the maps whose MAIN fishing group swaps to `swarmConst` at runtime,
 * in `maps` order. `maps.asm` names only the main group, so a swarm group has
 * no direct rows of its own (`fishSwarmGroup` holds the mapping).
 */
export function swarmGroupUsers(maps: readonly Pick<GbcMap, "name" | "fishGroup">[], swarmConst: string): string[] {
  return maps.filter((map) => fishSwarmGroup(map.fishGroup) === swarmConst).map((map) => map.name);
}

/** How many maps use each fishing group const (`FISHGROUP_NONE` included when a map has no group). Groups no map uses are absent: read them as 0. */
export function fishGroupUseCounts(maps: readonly Pick<GbcMap, "fishGroup">[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const map of maps) counts.set(map.fishGroup, (counts.get(map.fishGroup) ?? 0) + 1);
  return counts;
}

/** Map consts whose headbutt (`tree`) or rock-smash (`rock`) row names `setConst`, each in source order. */
export function treemonSetUsers(wild: Pick<GbcWildData, "treemonMaps" | "rockMonMaps">, setConst: string): { tree: string[]; rock: string[] } {
  const pick = (rows: readonly { mapConst: string; setConst: string }[]) => rows.filter((row) => row.setConst === setConst).map((row) => row.mapConst);
  return { tree: pick(wild.treemonMaps), rock: pick(wild.rockMonMaps) };
}

/**
 * How many source rows (`db N percent, time_group <index>`) read `TimeFishGroups[index]`. A record list that
 * several groups name through stacked labels is ONE set of source rows, so it is counted once, not once per
 * reading group (the loader gives stacked labels the same array; two separate but equal lists count separately).
 */
export function timeGroupRodRows(wild: Pick<GbcWildData, "fishGroups">, index: number): number {
  const lists = new Set<readonly GbcFishRodRecord[]>();
  for (const group of wild.fishGroups) for (const rod of [group.oldRod, group.goodRod, group.superRod]) lists.add(rod);
  let count = 0;
  for (const list of lists) for (const record of list) if (record.kind === "timeGroup" && record.timeGroupIndex === index) count++;
  return count;
}

/** How many `roam_map` rows list `mapConst` as a jump target. A row's own start map is not a target of that row. */
export function roamJumpTargetCount(wild: Pick<GbcWildData, "roamMaps">, mapConst: string): number {
  return wild.roamMaps.filter((row) => row.startMap !== mapConst && row.jumps.includes(mapConst)).length;
}
