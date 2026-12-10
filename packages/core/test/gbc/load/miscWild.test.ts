import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadGbcWildData, parseContestMons, parseRoamMaps } from "../../../src/gbc/load/encounters.js";
import { GBC_SUBJECT_ROOT, gbcCorpusRoots, itWithGbcCorpus } from "../helpers/corpus.js";

const roamText = `; Maps that roaming monsters can be on, and possible maps they can jump to.
; Notably missing are Route 40 and Route 41, which are water routes.

MACRO roam_map
	map_id \\1
	db _NARG - 1
	rept _NARG - 1
		map_id \\2
		shift
	endr
	db 0
	DEF list_index += 1
ENDM

RoamMaps:
	list_start RoamMaps
	; start map, ...other maps
	roam_map ROUTE_29, ROUTE_30, ROUTE_46
	roam_map ROUTE_30, ROUTE_29, ROUTE_31
	roam_map ROUTE_31, ROUTE_30, ROUTE_32, ROUTE_36
	roam_map ROUTE_39, ROUTE_38
	roam_map ROUTE_42, ROUTE_43, ROUTE_44, ROUTE_37, ROUTE_38
`;

const contestText = `ContestMons:
	;   %, species,   min, max
	db 20, CATERPIE,    7, 18
	db 20, WEEDLE,      7, 18
	db 10, METAPOD,     9, 18
	db 10, KAKUNA,      9, 18
	db  5, BUTTERFREE, 12, 15
	db  5, BEEDRILL,   12, 15
	db 10, VENONAT,    10, 16
	db 10, PARAS,      10, 17
	db  5, SCYTHER,    13, 14
	db  5, PINSIR,     13, 14
	db -1, VENOMOTH,   30, 40
`;

describe("parseRoamMaps", () => {
  it("reads every roam_map row and skips the macro definition", () => {
    expect(parseRoamMaps(roamText)).toEqual([
      { startMap: "ROUTE_29", jumps: ["ROUTE_30", "ROUTE_46"], lineIndex: 17 },
      { startMap: "ROUTE_30", jumps: ["ROUTE_29", "ROUTE_31"], lineIndex: 18 },
      { startMap: "ROUTE_31", jumps: ["ROUTE_30", "ROUTE_32", "ROUTE_36"], lineIndex: 19 },
      { startMap: "ROUTE_39", jumps: ["ROUTE_38"], lineIndex: 20 },
      { startMap: "ROUTE_42", jumps: ["ROUTE_43", "ROUTE_44", "ROUTE_37", "ROUTE_38"], lineIndex: 21 },
    ]);
  });

  it("refuses a roam_map row with no jump, naming its line", () => {
    const text = `RoamMaps:\n\troam_map ROUTE_29\n`;
    expect(() => parseRoamMaps(text)).toThrow(/:2: .*roam_map.*at least 2/);
  });
});

describe("parseContestMons", () => {
  it("reads every contest row by position, with the -1 catch-all last", () => {
    expect(parseContestMons(contestText)).toEqual([
      { index: 0, percent: 20, species: "CATERPIE", minLevel: 7, maxLevel: 18, lineIndex: 2 },
      { index: 1, percent: 20, species: "WEEDLE", minLevel: 7, maxLevel: 18, lineIndex: 3 },
      { index: 2, percent: 10, species: "METAPOD", minLevel: 9, maxLevel: 18, lineIndex: 4 },
      { index: 3, percent: 10, species: "KAKUNA", minLevel: 9, maxLevel: 18, lineIndex: 5 },
      { index: 4, percent: 5, species: "BUTTERFREE", minLevel: 12, maxLevel: 15, lineIndex: 6 },
      { index: 5, percent: 5, species: "BEEDRILL", minLevel: 12, maxLevel: 15, lineIndex: 7 },
      { index: 6, percent: 10, species: "VENONAT", minLevel: 10, maxLevel: 16, lineIndex: 8 },
      { index: 7, percent: 10, species: "PARAS", minLevel: 10, maxLevel: 17, lineIndex: 9 },
      { index: 8, percent: 5, species: "SCYTHER", minLevel: 13, maxLevel: 14, lineIndex: 10 },
      { index: 9, percent: 5, species: "PINSIR", minLevel: 13, maxLevel: 14, lineIndex: 11 },
      { index: 10, percent: -1, species: "VENOMOTH", minLevel: 30, maxLevel: 40, lineIndex: 12 },
    ]);
  });

  it("refuses a row that is not exactly percent, species, min, max", () => {
    const text = contestText.replace("\tdb 20, WEEDLE,      7, 18", "\tdb 20, WEEDLE,      7");
    expect(() => parseContestMons(text)).toThrow(/:4: .*expected 4/);
  });

  it("refuses a file without the ContestMons label", () => {
    expect(() => parseContestMons("NotContestMons:\n\tdb 20, CATERPIE, 7, 18\n")).toThrow(/no "ContestMons:" label found/);
  });
});

// `subjectSnapshot().gbc` carries only constants/ maps/ home/, never data/, so the real files are read from the corpus roots.
itWithGbcCorpus("the subject has 16 roam rows and 11 contest rows, first ten percents summing to 100", () => {
  const roam = parseRoamMaps(readFileSync(join(GBC_SUBJECT_ROOT, "data/wild/roammon_maps.asm"), "utf8"));
  expect(roam).toHaveLength(16);
  const contest = parseContestMons(readFileSync(join(GBC_SUBJECT_ROOT, "data/wild/bug_contest_mons.asm"), "utf8"));
  expect(contest).toHaveLength(11);
  expect(contest.slice(0, 10).reduce((sum, row) => sum + row.percent, 0)).toBe(100);
  expect(contest[contest.length - 1]!.percent).toBe(-1);
});

it.skipIf(gbcCorpusRoots().length === 0)("every corpus root's roam rows have 1+ jumps and contest rows sum to 100 with a -1 catch-all", () => {
  for (const root of gbcCorpusRoots()) {
    const roamPath = join(root, "data/wild/roammon_maps.asm");
    if (existsSync(roamPath)) {
      const roam = parseRoamMaps(readFileSync(roamPath, "utf8"));
      expect(roam.length, root).toBeGreaterThan(0);
      for (const row of roam) expect(row.jumps.length, `${root}: ${row.startMap}`).toBeGreaterThanOrEqual(1);
    }
    const contestPath = join(root, "data/wild/bug_contest_mons.asm");
    if (existsSync(contestPath)) {
      const contest = parseContestMons(readFileSync(contestPath, "utf8"));
      expect(contest[contest.length - 1]!.percent, root).toBe(-1);
      expect(contest.slice(0, -1).reduce((sum, row) => sum + row.percent, 0), root).toBe(100);
    }
  }
});

/** Minimal `data/wild/*.asm` + `constants/*.asm` fixture set `loadGbcWildData` loads cleanly, deliberately omitting both new optional tables. */
function makeRoot(): string {
  const emptyGrass = (label: string) => [`${label}:`, "", "\tdb -1 ; end"].join("\n");
  const probabilities = [
    "MACRO mon_prob",
    "\tdb \\1, \\2 * 2",
    "ENDM",
    "",
    "GrassMonProbTable:",
    ...[10, 20, 30, 40, 50, 60, 100].map((cum, index) => `\tmon_prob ${cum}, ${index}`),
    "",
    "WaterMonProbTable:",
    ...[30, 60, 100].map((cum, index) => `\tmon_prob ${cum}, ${index}`),
  ].join("\n");
  const fish = [
    "MACRO fishgroup",
    "\tdb \\1",
    "\tdw \\2, \\3, \\4",
    "ENDM",
    "",
    "FishGroups:",
    "\tfishgroup 50 percent + 1, .Shore_Old, .Shore_Good, .Shore_Super",
    "",
    ".Shore_Old:",
    "\tdb 100 percent, MAGIKARP, 10",
    ".Shore_Good:",
    "\tdb 100 percent, MAGIKARP, 10",
    ".Shore_Super:",
    "\tdb 100 percent, MAGIKARP, 10",
    "",
    "TimeFishGroups:",
    "\tdb CORSOLA, 20, STARYU, 20",
  ].join("\n");
  const treemons = ["TreeMons:", "\tdw TreeMonSet_City", "\tassert_table_length NUM_TREEMON_SETS", "", "TreeMonSet_City:", "\tdb 50, SPEAROW, 10", "\tdb -1"].join("\n");
  const files: Record<string, string> = {
    "data/wild/johto_grass.asm": emptyGrass("JohtoGrassWildMons"),
    "data/wild/kanto_grass.asm": emptyGrass("KantoGrassWildMons"),
    "data/wild/swarm_grass.asm": emptyGrass("SwarmGrassWildMons"),
    "data/wild/johto_water.asm": emptyGrass("JohtoWaterWildMons"),
    "data/wild/kanto_water.asm": emptyGrass("KantoWaterWildMons"),
    "data/wild/swarm_water.asm": emptyGrass("SwarmWaterWildMons"),
    "data/wild/probabilities.asm": probabilities,
    "data/wild/fish.asm": fish,
    "data/wild/treemons.asm": treemons,
    "data/wild/treemon_maps.asm": ["TreeMonMaps:", "\tdb -1", "", "RockMonMaps:", "\tdb -1"].join("\n"),
    "constants/map_data_constants.asm": ["const_def", "\tconst FISHGROUP_NONE", "\tconst FISHGROUP_SHORE"].join("\n"),
    "constants/pokemon_data_constants.asm": ["const_def", "\tconst TREEMON_SET_CITY"].join("\n"),
    "constants/map_constants.asm": ["\tnewgroup", "\tmap_const REAL_MAP, 10, 10", "\tendgroup"].join("\n"),
  };
  const dir = mkdtempSync(join(tmpdir(), "gbc-misc-wild-fixture-"));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

it("loadGbcWildData returns empty roam/contest lists when those files are absent", () => {
  const dir = makeRoot();
  try {
    const data = loadGbcWildData(dir);
    expect(data.roamMaps).toEqual([]);
    expect(data.contestMons).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const ROAM = "data/wild/roammon_maps.asm";
const CONTEST = "data/wild/bug_contest_mons.asm";

function withFiles(files: Record<string, string>, run: (dir: string) => void): void {
  const dir = makeRoot();
  try {
    for (const [rel, content] of Object.entries(files)) writeFileSync(join(dir, rel), content);
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it("loadGbcWildData reads both roam and contest tables when both files are present", () => {
  withFiles({ [ROAM]: roamText, [CONTEST]: contestText }, (dir) => {
    const data = loadGbcWildData(dir);
    expect(data.roamMaps).toEqual(parseRoamMaps(roamText));
    expect(data.contestMons).toEqual(parseContestMons(contestText));
    expect(data.roamMaps).toHaveLength(5);
    expect(data.contestMons).toHaveLength(11);
    expect(data.defects).toEqual([]);
  });
});

it("a contest file that does not parse leaves only the contest list empty and records a defect", () => {
  withFiles({ [ROAM]: roamText, [CONTEST]: contestText + "\tassert 1\n" }, (dir) => {
    const data = loadGbcWildData(dir);
    expect(data.contestMons).toEqual([]);
    expect(data.roamMaps).toEqual(parseRoamMaps(roamText));
    expect(data.treemonSets.length).toBeGreaterThan(0);
    expect(data.fishGroups.length).toBeGreaterThan(0);
    expect(data.defects).toHaveLength(1);
    expect(data.defects[0]!.file).toBe(CONTEST);
    expect(data.defects[0]!.message).toMatch(/expected a "db" line/);
  });
});

it("a roam file that does not parse leaves only the roam list empty and records a defect", () => {
  withFiles({ [ROAM]: roamText + "\troam_map ROUTE_50\n", [CONTEST]: contestText }, (dir) => {
    const data = loadGbcWildData(dir);
    expect(data.roamMaps).toEqual([]);
    expect(data.contestMons).toEqual(parseContestMons(contestText));
    expect(data.treemonSets.length).toBeGreaterThan(0);
    expect(data.defects).toHaveLength(1);
    expect(data.defects[0]!.file).toBe(ROAM);
    expect(data.defects[0]!.message).toMatch(/at least 2/);
  });
});
