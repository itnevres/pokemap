import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fishGroupUseCounts, fishGroupUsers, roamJumpTargetCount, swarmGroupUsers, timeGroupRodRows, treemonSetUsers } from "../../../src/gbc/edit/wildSharing.js";
import type { GbcFishGroup, GbcFishRodRecord } from "../../../src/gbc/model/types.js";
import { openGbcProject } from "../../../src/gbc/project.js";
import { GBC_SUBJECT_ROOT, gbcCorpusRoots, gbcWildLoadableRoots, itWithGbcCorpus } from "../helpers/corpus.js";

const pct = { raw: "100 percent", resolved: 255 };
const species = (name: string): GbcFishRodRecord => ({ chance: pct, kind: "species", species: name, level: 10 });
const timeGroup = (timeGroupIndex: number): GbcFishRodRecord => ({ chance: pct, kind: "timeGroup", timeGroupIndex });
const group = (constName: string, index: number, rods: [GbcFishRodRecord[], GbcFishRodRecord[], GbcFishRodRecord[]]): GbcFishGroup => ({
  constName,
  index,
  biteChance: pct,
  oldRod: rods[0],
  goodRod: rods[1],
  superRod: rods[2],
});

describe("fishGroupUsers / fishGroupUseCounts (hand fixture)", () => {
  const maps = [
    { name: "A", fishGroup: "FISHGROUP_SHORE" },
    { name: "B", fishGroup: "FISHGROUP_NONE" },
    { name: "C", fishGroup: "FISHGROUP_SHORE" },
    { name: "D", fishGroup: "FISHGROUP_LAKE" },
  ];

  it("lists users in maps order; a group used by exactly one map has one, an unused group none", () => {
    expect(fishGroupUsers(maps, "FISHGROUP_SHORE")).toEqual(["A", "C"]);
    expect(fishGroupUsers(maps, "FISHGROUP_LAKE")).toEqual(["D"]);
    expect(fishGroupUsers(maps, "FISHGROUP_OCEAN")).toEqual([]);
  });

  it("counts per group and leaves an unused group out", () => {
    const counts = fishGroupUseCounts(maps);
    expect(counts.get("FISHGROUP_SHORE")).toBe(2);
    expect(counts.get("FISHGROUP_LAKE")).toBe(1);
    expect(counts.get("FISHGROUP_NONE")).toBe(1);
    expect(counts.has("FISHGROUP_OCEAN")).toBe(false);
  });
});

describe("swarmGroupUsers (hand fixture)", () => {
  const maps = [
    { name: "A", fishGroup: "FISHGROUP_QWILFISH" },
    { name: "B", fishGroup: "FISHGROUP_SHORE" },
    { name: "C", fishGroup: "FISHGROUP_REMORAID" },
    { name: "D", fishGroup: "FISHGROUP_NONE" },
    { name: "E", fishGroup: "FISHGROUP_QWILFISH" },
  ];

  it("lists the maps of the main groups that swap to the swarm group, in maps order", () => {
    expect(swarmGroupUsers(maps, "FISHGROUP_QWILFISH_SWARM")).toEqual(["A", "E"]);
    expect(swarmGroupUsers(maps, "FISHGROUP_REMORAID_SWARM")).toEqual(["C"]);
  });

  it("has no users for a group no main group swaps to", () => {
    expect(swarmGroupUsers(maps, "FISHGROUP_SHORE")).toEqual([]);
    expect(swarmGroupUsers(maps, "FISHGROUP_OCEAN_SWARM")).toEqual([]);
  });
});

describe("treemonSetUsers (hand fixture)", () => {
  const wild = {
    treemonMaps: [
      { mapConst: "ROUTE_1", setConst: "TREEMON_SET_ROUTE", lineIndex: 0 },
      { mapConst: "ROUTE_2", setConst: "TREEMON_SET_TOWN", lineIndex: 1 },
      { mapConst: "ROUTE_3", setConst: "TREEMON_SET_ROUTE", lineIndex: 2 },
    ],
    rockMonMaps: [
      { mapConst: "CAVE", setConst: "TREEMON_SET_ROCK", lineIndex: 0 },
      { mapConst: "ROUTE_3", setConst: "TREEMON_SET_ROUTE", lineIndex: 1 },
    ],
  };

  it("separates tree and rock rows and keeps source order", () => {
    expect(treemonSetUsers(wild, "TREEMON_SET_ROUTE")).toEqual({ tree: ["ROUTE_1", "ROUTE_3"], rock: ["ROUTE_3"] });
    expect(treemonSetUsers(wild, "TREEMON_SET_TOWN")).toEqual({ tree: ["ROUTE_2"], rock: [] });
    expect(treemonSetUsers(wild, "TREEMON_SET_ROCK")).toEqual({ tree: [], rock: ["CAVE"] });
    expect(treemonSetUsers(wild, "TREEMON_SET_NONE")).toEqual({ tree: [], rock: [] });
  });
});

describe("timeGroupRodRows (hand fixture)", () => {
  const wild = {
    fishGroups: [
      group("FISHGROUP_SHORE", 0, [[species("MAGIKARP")], [timeGroup(0)], [timeGroup(1), species("KINGLER")]]),
      group("FISHGROUP_OCEAN", 1, [[species("MAGIKARP")], [timeGroup(0)], [timeGroup(0), timeGroup(2)]]),
    ],
  };

  it("counts every rod record naming the row, across rods and groups", () => {
    expect(timeGroupRodRows(wild, 0)).toBe(3);
    expect(timeGroupRodRows(wild, 1)).toBe(1);
    expect(timeGroupRodRows(wild, 2)).toBe(1);
    expect(timeGroupRodRows(wild, 3)).toBe(0);
  });

  it("counts a record list shared by stacked labels once, not once per reading group", () => {
    const shared = [timeGroup(5), species("MAGIKARP")];
    const stacked = { fishGroups: [group("A", 0, [shared, [], []]), group("B", 1, [shared, [], []]), group("C", 2, [[timeGroup(5)], [], []])] };
    expect(timeGroupRodRows(stacked, 5)).toBe(2); // the shared list's one row, plus C's own separate row
  });
});

describe("roamJumpTargetCount (hand fixture)", () => {
  const wild = {
    roamMaps: [
      { startMap: "ROUTE_29", jumps: ["ROUTE_30", "ROUTE_46"], lineIndex: 0 },
      { startMap: "ROUTE_30", jumps: ["ROUTE_29", "ROUTE_31"], lineIndex: 1 },
      { startMap: "ROUTE_31", jumps: ["ROUTE_30"], lineIndex: 2 },
    ],
  };

  it("counts rows that list the map as a jump target, not rows that start there", () => {
    expect(roamJumpTargetCount(wild, "ROUTE_30")).toBe(2);
    expect(roamJumpTargetCount(wild, "ROUTE_46")).toBe(1);
    expect(roamJumpTargetCount(wild, "ROUTE_31")).toBe(1);
    expect(roamJumpTargetCount(wild, "ROUTE_99")).toBe(0);
  });

  it("does not count a start map as its own target even if a malformed row lists it", () => {
    expect(roamJumpTargetCount({ roamMaps: [{ startMap: "A", jumps: ["A", "B"], lineIndex: 0 }] }, "A")).toBe(0);
  });
});

// ---- real corpus, counted independently from the source text ----

const lines = (root: string, rel: string): string[] => readFileSync(`${root}/${rel}`, "utf8").split(/\r?\n/);

/** `data/maps/maps.asm` `map` rows: the last argument is the FISHGROUP_* const. */
function sourceFishGroupCounts(root: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of lines(root, "data/maps/maps.asm")) {
    const m = /^\s*map\s+\w+\s*,.*,\s*(FISHGROUP_\w+)\s*(?:;.*)?$/.exec(line);
    if (m) counts.set(m[1]!, (counts.get(m[1]!) ?? 0) + 1);
  }
  return counts;
}

/** `treemon_map` rows per set, split at the `RockMonMaps:` label. */
function sourceTreemonRows(root: string): { tree: Map<string, string[]>; rock: Map<string, string[]> } {
  const tree = new Map<string, string[]>();
  const rock = new Map<string, string[]>();
  let into = tree;
  for (const line of lines(root, "data/wild/treemon_maps.asm")) {
    if (/^RockMonMaps:/.test(line)) into = rock;
    const m = /^\s*treemon_map\s+(\w+)\s*,\s*(TREEMON_SET_\w+)/.exec(line);
    if (m) into.set(m[2]!, [...(into.get(m[2]!) ?? []), m[1]!]);
  }
  return { tree, rock };
}

/** time_group N rows reachable from the `fishgroup` lines, each physical list once; a label with no rows of its own takes the next label's (stacked labels). */
function sourceTimeGroupRows(root: string): Map<number, number> {
  const rowsOf = new Map<string, number[]>();
  const order: { label: string; rows: number[] }[] = [];
  const groupLines: string[][] = [];
  let current: { label: string; rows: number[] } | undefined;
  for (const line of lines(root, "data/wild/fish.asm")) {
    const label = /^(\.\w+):/.exec(line);
    if (label) { current = { label: label[1]!, rows: [] }; order.push(current); continue; }
    if (/^\w+:/.test(line)) { current = undefined; continue; } // a top-level label (FishGroups:, TimeFishGroups:) ends the rod lists
    const fg = /^\s*fishgroup\s+[^,]+,\s*(\.\w+)\s*,\s*(\.\w+)\s*,\s*(\.\w+)/.exec(line);
    if (fg) { groupLines.push([fg[1]!, fg[2]!, fg[3]!]); continue; }
    const tg = /^\s*db\s+[^,]+,\s*time_group\s+(\d+)/.exec(line);
    if (tg && current) current.rows.push(Number(tg[1]));
    else if (/^\s*db\s/.test(line) && current) current.rows.push(-1);
  }
  // stacked labels: an empty label shares the next label's rows
  for (let i = order.length - 1; i >= 0; i--) {
    const entry = order[i]!;
    if (entry.rows.length === 0 && i + 1 < order.length) entry.rows = order[i + 1]!.rows;
    rowsOf.set(entry.label, entry.rows);
  }
  // Each physical list counts once, however many fishgroup lines name it (stacked labels share one `rows` array).
  const lists = new Set<number[]>();
  for (const labels of groupLines) for (const label of labels) { const rows = rowsOf.get(label); if (rows) lists.add(rows); }
  const counts = new Map<number, number>();
  for (const rows of lists) for (const n of rows) if (n >= 0) counts.set(n, (counts.get(n) ?? 0) + 1);
  return counts;
}

describe("wildSharing against the GBC corpus", () => {
  itWithGbcCorpus("fishGroupUseCounts equals a per-line regex count of data/maps/maps.asm on every root", () => {
    for (const root of gbcCorpusRoots()) {
      const proj = openGbcProject(root);
      const expected = sourceFishGroupCounts(root);
      expect(expected.size).toBeGreaterThan(3);
      expect(fishGroupUseCounts(proj.maps)).toEqual(expected);
      for (const [name, count] of expected) expect(fishGroupUsers(proj.maps, name)).toHaveLength(count);
      expect(fishGroupUsers(proj.maps, "FISHGROUP_NOT_A_GROUP")).toEqual([]);
    }
  });

  itWithGbcCorpus("treemonSetUsers equals a per-row regex count of treemon_maps.asm on every root", () => {
    const roots = gbcWildLoadableRoots();
    expect(roots).toContain(GBC_SUBJECT_ROOT); // roots the loader refuses are skipped, the subject never is
    for (const root of roots) {
      const wild = openGbcProject(root).wild();
      const { tree, rock } = sourceTreemonRows(root);
      expect(tree.size).toBeGreaterThan(2);
      for (const set of wild.treemonSets) {
        expect(treemonSetUsers(wild, set.constName)).toEqual({ tree: tree.get(set.constName) ?? [], rock: rock.get(set.constName) ?? [] });
      }
      // every source row is accounted for by some set
      const total = [...tree.values(), ...rock.values()].reduce((sum, rows) => sum + rows.length, 0);
      const counted = wild.treemonSets.reduce((sum, set) => { const u = treemonSetUsers(wild, set.constName); return sum + u.tree.length + u.rock.length; }, 0);
      expect(counted).toBe(total);
    }
  });

  itWithGbcCorpus("timeGroupRodRows equals a regex walk of fish.asm (each source row counted once, stacked labels included)", () => {
    const roots = gbcWildLoadableRoots();
    expect(roots).toContain(GBC_SUBJECT_ROOT); // roots the loader refuses are skipped, the subject never is
    for (const root of roots) {
      const wild = openGbcProject(root).wild();
      const expected = sourceTimeGroupRows(root);
      expect(expected.size).toBeGreaterThan(0);
      for (const entry of wild.timeFishGroups) expect(timeGroupRodRows(wild, entry.index)).toBe(expected.get(entry.index) ?? 0);
    }
  });

  itWithGbcCorpus("roamJumpTargetCount equals a regex count of roam_map jump arguments on every root", () => {
    const roots = gbcWildLoadableRoots();
    expect(roots).toContain(GBC_SUBJECT_ROOT); // roots the loader refuses are skipped, the subject never is
    for (const root of roots) {
      const wild = openGbcProject(root).wild();
      const jumpCounts = new Map<string, number>();
      for (const line of lines(root, "data/wild/roammon_maps.asm")) {
        const m = /^\s*roam_map\s+(\w+)\s*,(.*)$/.exec(line);
        if (!m) continue;
        for (const target of m[2]!.replace(/;.*/, "").split(",").map((s) => s.trim()).filter(Boolean)) {
          if (target !== m[1]) jumpCounts.set(target, (jumpCounts.get(target) ?? 0) + 1);
        }
      }
      if (wild.roamMaps.length === 0) continue;
      expect(jumpCounts.size).toBeGreaterThan(3);
      for (const [target, count] of jumpCounts) expect(roamJumpTargetCount(wild, target)).toBe(count);
      expect(roamJumpTargetCount(wild, "NOT_A_MAP")).toBe(0);
    }
  });
});
