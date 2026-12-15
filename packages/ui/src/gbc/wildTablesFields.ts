import type {
  GbcEncounterEditorPayload, GbcFishingPayload, GbcTreemonSetPayload, GbcWildSharingPayload,
} from "@pokemap/server/src/encounterPayload.js";
import type {
  WildBody, WildContestRow, WildFishRod, WildFishRow, WildFishingGroup, WildRoamRow, WildTab,
  WildTablesFields, WildTablesModel, WildTimeGroup, WildTreemonList, WildTreemonTable,
} from "../shared/wildTablesModel.js";
import { isRecord } from "../shared/encounterModel.js";

const ROD_LABEL: Record<"old" | "good" | "super", string> = { old: "Old Rod", good: "Good Rod", super: "Super Rod" };

/**
 * A list of probabilities with row `at` set to `value`. The server refuses any list that does not sum to
 * exactly 100, so one edited row alone could never be accepted: the LAST row takes the remainder (for a
 * rod this is the threshold the source keeps at `100 percent`). The shown percents stay the payload's (E8);
 * only the body that is sent carries the remainder. A remainder below 0 is sent as is and the server says why.
 */
function rebalanced(percents: readonly number[], at: number, value: number): number[] {
  const next = percents.map((p, i) => (i === at ? value : p));
  const last = next.length - 1;
  next[last] = 100 - next.slice(0, last).reduce((sum, p) => sum + p, 0);
  return next;
}

/**
 * One rod list (E14). The editor shows PROBABILITIES (the payload's `percent` per row) and the server
 * writes the cumulative thresholds, so a probability edit sends the whole array in row order. The last
 * row is the remainder, so it is shown, never edited; and when any row's threshold is not spelled
 * `N percent` the whole list's probabilities become read-only, because the array could not be built.
 */
function rodOf(group: GbcFishingPayload, list: GbcFishingPayload["rods"][number]): WildFishRod {
  const percents = list.rows.map(r => r.percent);
  const numbers: number[] | null = percents.every((p): p is number => p !== null) ? percents : null;
  const rows: WildFishRow[] = list.rows.map((row, at) => {
    const last = at === list.rows.length - 1;
    const percent = numbers !== null && !last
      ? {
          value: numbers[at]!,
          min: 0,
          max: 100,
          body: (value: number): WildBody =>
            ({ op: "fishRod", groupIndex: group.groupIndex, rod: list.rod, probabilities: rebalanced(numbers, at, value) }),
        }
      : null;
    const timeRow = row.timeGroup !== undefined;
    return {
      index: row.index,
      timeGroup: row.timeGroup ?? null,
      percent,
      percentText: row.percent === null ? row.threshold.raw : `${row.percent}%`,
      species: !timeRow && row.species !== undefined
        ? {
            value: row.species,
            body: (value: string): WildBody =>
              ({ op: "fishRod", groupIndex: group.groupIndex, rod: list.rod, slots: [{ index: row.index, species: value }] }),
          }
        : null,
      level: !timeRow && row.level !== undefined
        ? {
            value: row.level,
            body: (value: number): WildBody =>
              ({ op: "fishRod", groupIndex: group.groupIndex, rod: list.rod, slots: [{ index: row.index, level: value }] }),
          }
        : null,
    };
  });
  return { label: ROD_LABEL[list.rod], rows, percentSum: numbers !== null ? numbers.reduce((sum, p) => sum + p, 0) : null };
}

function fishingGroup(group: GbcFishingPayload, swarm: boolean, sharing: GbcWildSharingPayload): WildFishingGroup {
  const usedBy = swarm ? sharing.swarmFishGroup?.usedBy : sharing.fishGroup?.usedBy;
  const timeGroups: WildTimeGroup[] = group.timeGroups.map(t => {
    const rodRows = sharing.timeGroups.find(s => s.index === t.index)?.rodRows ?? null;
    return {
      index: t.index,
      usedBy: rodRows !== null ? `used by ${rodRows} rod rows` : null,
      day: {
        species: { value: t.day.species, body: value => ({ op: "fishTime", index: t.index, day: { species: value } }) },
        level: { value: t.day.level, body: value => ({ op: "fishTime", index: t.index, day: { level: value } }) },
      },
      nite: {
        species: { value: t.nite.species, body: value => ({ op: "fishTime", index: t.index, nite: { species: value } }) },
        level: { value: t.nite.level, body: value => ({ op: "fishTime", index: t.index, nite: { level: value } }) },
      },
    };
  });
  return {
    heading: swarm ? `Swarm fishing group ${group.groupName}` : `Fishing group ${group.groupName}`,
    chance: {
      value: group.chance.percent,
      min: 0,
      max: 100,
      // A spelling other than `N percent` is shown as read-only source text: the server refuses to write it.
      ...(group.chance.percent === null ? { rawText: group.chance.raw } : {}),
      body: value => ({ op: "fishChance", groupIndex: group.groupIndex, percent: value }),
    },
    usedBy: usedBy && usedBy.length > 0 ? `used by ${usedBy.length} maps: ${usedBy.join(", ")}` : null,
    rods: group.rods.map(list => rodOf(group, list)),
    timeGroups,
  };
}

function treemonTable(kind: "tree" | "rock", set: GbcTreemonSetPayload | null, payload: GbcEncounterEditorPayload): WildTreemonTable | null {
  if (!set) return null;
  const sharing = payload.sharing.treemonSets.find(s => s.setConst === set.setConst);
  const usedMaps = sharing ? [...new Set([...sharing.tree, ...sharing.rock])] : [];
  const listOf = (list: "common" | "rare", rows: GbcTreemonSetPayload["common"]): WildTreemonList => {
    const percents = rows.map(r => r.percent);
    return {
      list,
      rows: rows.map((row, at) => ({
        index: row.index,
        // A percent edit sends the whole list in row order, the last row taking the remainder (it sums to 100).
        percent: at === rows.length - 1
          ? null
          : {
              value: row.percent,
              min: 0,
              max: 100,
              body: (value: number): WildBody =>
                ({ op: "treemonList", setIndex: set.index, list, percents: rebalanced(percents, at, value) }),
            },
        percentText: `${row.percent}%`,
        species: {
          value: row.species,
          body: (value: string): WildBody => ({ op: "treemonList", setIndex: set.index, list, rows: [{ index: row.index, species: value }] }),
        },
        level: {
          value: row.level,
          body: (value: number): WildBody => ({ op: "treemonList", setIndex: set.index, list, rows: [{ index: row.index, level: value }] }),
        },
      })),
    };
  };
  const lists: WildTreemonList[] = set.yieldsNothing
    ? []
    : [listOf("common", set.common), ...(set.rare ? [listOf("rare", set.rare)] : [])];
  return {
    kind,
    heading: kind === "tree" ? `Headbutt set ${set.setConst}` : `Rock Smash set ${set.setConst}`,
    setConst: set.setConst,
    setOptions: [...new Set([set.setConst, ...payload.sharing.treemonSets.map(s => s.setConst)])],
    setBody: setConst => ({ op: "treemonMap", table: kind, setConst }),
    usedBy: usedMaps.length > 0 ? `used by ${usedMaps.length} maps` : null,
    sharesWith: sharing && sharing.sharesDataWith.length > 0 ? `shares data with set ${sharing.sharesDataWith.join(", ")}` : null,
    yieldsNothing: set.yieldsNothing,
    lists,
  };
}

function roamRows(payload: GbcEncounterEditorPayload): WildRoamRow[] {
  return payload.roam.rows.map(row => {
    const hit = payload.sharing.roam.find(r => r.startMap === row.startMap);
    return {
      index: row.index,
      startMap: row.startMap,
      usedBy: hit && hit.targetOf > 0 ? `also a jump target of ${hit.targetOf} rows` : null,
      // The payload offers no map list: the jump datalist is built from the roam rows themselves, and a
      // constant the server does not know comes back as 400 with `closest` matches.
      jumps: row.jumps.map((mapId, jumpIndex) => ({
        jumpIndex,
        target: { value: mapId, body: value => ({ op: "roam", startMap: row.startMap, jumpIndex, mapId: value }) },
      })),
    };
  });
}

function contestRows(payload: GbcEncounterEditorPayload): WildContestRow[] {
  const rated = payload.contest.rows.filter(r => r.percent >= 0); // every row except the `-1` catch-all, in row order
  const percents = rated.map(r => r.percent);
  return payload.contest.rows.map(row => {
    const at = rated.findIndex(r => r.index === row.index);
    return {
      index: row.index,
      // The catch-all has no percent and the last rated row takes the remainder (the list sums to 100).
      percent: at < 0 || at === rated.length - 1
        ? null
        : {
            value: row.percent,
            min: 0,
            max: 100,
            body: (value: number): WildBody => ({ op: "contest", percents: rebalanced(percents, at, value) }),
          },
      percentText: row.percent < 0 ? "catch-all" : `${row.percent}%`,
      species: {
        value: row.species,
        body: (value: string): WildBody => ({ op: "contest", rows: [{ index: row.index, species: value }] }),
      },
      minLevel: {
        value: row.minLevel,
        body: (value: number): WildBody => ({ op: "contest", rows: [{ index: row.index, minLevel: value }] }),
      },
      maxLevel: {
        value: row.maxLevel,
        body: (value: number): WildBody => ({ op: "contest", rows: [{ index: row.index, maxLevel: value }] }),
      },
    };
  });
}

export const gbcWildTablesFields: WildTablesFields = {
  parse(raw: unknown): WildTablesModel {
    if (!isRecord(raw) || !Array.isArray(raw.speciesList) || !Array.isArray(raw.pending) || !Array.isArray(raw.defects)
      || !isRecord(raw.sharing) || !isRecord(raw.treemon) || !isRecord(raw.roam) || !Array.isArray(raw.roam.rows)
      || !isRecord(raw.contest) || !Array.isArray(raw.contest.rows)) {
      throw new Error("The encounters reply has an unexpected shape.");
    }
    const payload = raw as unknown as GbcEncounterEditorPayload;
    const tabs: WildTab[] = [];
    const groups = [
      payload.fishing ? fishingGroup(payload.fishing, false, payload.sharing) : null,
      payload.swarmFishing ? fishingGroup(payload.swarmFishing, true, payload.sharing) : null,
    ].filter((g): g is WildFishingGroup => g !== null);
    if (groups.length > 0) tabs.push({ id: "fishing", label: "Fishing", groups });
    const treemon = [
      treemonTable("tree", payload.treemon.tree, payload),
      treemonTable("rock", payload.treemon.rock, payload),
    ].filter((t): t is WildTreemonTable => t !== null);
    if (treemon.length > 0) tabs.push({ id: "treemon", label: "Headbutt", tables: treemon });
    if (payload.roam.rows.length > 0) tabs.push({ id: "roam", label: "Roamers", rows: roamRows(payload) });
    if (payload.contest.rows.length > 0) tabs.push({ id: "contest", label: "Contest", rows: contestRows(payload) });
    return {
      tabs,
      speciesList: payload.speciesList,
      mapOptions: [...new Set(payload.roam.rows.flatMap(r => [r.startMap, ...r.jumps]))],
      pending: payload.pending.length > 0,
      unavailable: payload.unavailable,
      defects: payload.defects.map(d => `${d.file}: ${d.message}`),
    };
  },
};
