import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseConstDefs } from "../../../src/gbc/load/asm.js";
import { parseTreemonMaps, parseTreemonSets } from "../../../src/gbc/load/encounters.js";
import type { GbcTreemonSet } from "../../../src/gbc/model/types.js";
import {
  patchTreemonList,
  patchTreemonMap,
  treemonSetLabels,
  treemonSharedSets,
  WildPatchError,
  type TreemonList,
} from "../../../src/gbc/write/treemonPatch.js";
import { GBC_SUBJECT_ROOT, itWithGbcCorpus } from "../helpers/corpus.js";

const SET_NAMES = ["TREEMON_SET_CITY", "TREEMON_SET_CANYON", "TREEMON_SET_TOWN"];
const TREE_LABELS = ["TreeMonSet_City", "TreeMonSet_Canyon", "TreeMonSet_Town"];

// City and Canyon stack their labels over ONE shared list; Town has its own.
// The pointer table's trailing `dw TreeMonSet_City ; unused` sits after
// `assert_table_length`, exactly as the real file does.
const treemons = [
  "TreeMons:",
  "; entries correspond to TREEMON_SET_* constants",
  "\ttable_width 2, TreeMons",
  "\tdw TreeMonSet_City",
  "\tdw TreeMonSet_Canyon",
  "\tdw TreeMonSet_Town",
  "\tassert_table_length NUM_TREEMON_SETS",
  "\tdw TreeMonSet_City ; unused",
  "",
  "; Two tables each (common, rare).",
  "; Structure:",
  ";\tdb  %, species, level",
  "",
  "TreeMonSet_City:",
  "TreeMonSet_Canyon:",
  "; common",
  "\tdb 50, SPEAROW,    10",
  "\tdb 15, SPEAROW,    10",
  "\tdb 15, SPEAROW,    10",
  "\tdb 10, AIPOM,      10",
  "\tdb  5, AIPOM,      10",
  "\tdb  5, AIPOM,      10",
  "\tdb -1",
  "; rare",
  "\tdb 30, SPEAROW,    10",
  "\tdb 25, HERACROSS,  10",
  "\tdb 25, HERACROSS,  10",
  "\tdb 10, AIPOM,      10",
  "\tdb  5, AIPOM,      10",
  "\tdb  5, AIPOM,      10",
  "\tdb -1",
  "",
  "TreeMonSet_Town:",
  "; common",
  "\tdb 50, SPEAROW,    10",
  "\tdb 15, EKANS,      10",
  "\tdb 15, SPEAROW,    10",
  "\tdb 10, AIPOM,      10",
  "\tdb  5, AIPOM,      10",
  "\tdb  5, AIPOM,      10",
  "\tdb -1",
  "; rare",
  "\tdb 30, SPEAROW,    10",
  "\tdb 25, HERACROSS,  10",
  "\tdb 25, HERACROSS,  10",
  "\tdb 10, AIPOM,      10",
  "\tdb  5, AIPOM,      10",
  "\tdb  5, AIPOM,      10",
  "\tdb -1",
].join("\n") + "\n";

// 0-based line indexes in `treemons`, for hand-written expectations.
const CITY_COMMON = 16;
const CITY_RARE = 24;
const TOWN_COMMON = 34;
const TOWN_RARE = 42;

const oneList = [
  "TreeMons:",
  "\ttable_width 2, TreeMons",
  "\tdw TreeMonSet_Rock",
  "\tassert_table_length NUM_TREEMON_SETS",
  "",
  "TreeMonSet_Rock:",
  "\tdb 90, KRABBY,     15",
  "\tdb 10, SHUCKLE,    15",
  "\tdb -1",
].join("\n") + "\n";

// ROUTE_26 appears in BOTH tables on purpose: editing one must never touch the
// other. Lines: 6 = tree ROUTE_26, 7 = tree ROUTE_28, 8 = tree ROUTE_29,
// 12 = rock ROUTE_32, 13 = rock ROUTE_26.
const maps = [
  "MACRO treemon_map",
  "\tmap_id \\1",
  "\tdb \\2 ; treemon set",
  "ENDM",
  "",
  "TreeMonMaps:",
  "\ttreemon_map ROUTE_26,                  TREEMON_SET_KANTO",
  "\ttreemon_map ROUTE_28,                  TREEMON_SET_CITY",
  "\ttreemon_map ROUTE_29,                  TREEMON_SET_ROUTE",
  "\tdb -1",
  "",
  "RockMonMaps:",
  "\ttreemon_map ROUTE_32,                  TREEMON_SET_ROCK",
  "\ttreemon_map ROUTE_26,                  TREEMON_SET_ROCK",
  "\tdb -1",
].join("\n") + "\n";

function replaceLine(text: string, index: number, line: string): string {
  const lines = text.split("\n");
  lines[index] = line;
  return lines.join("\n");
}

function changedLines(before: string, after: string): number[] {
  const a = before.split("\n");
  const b = after.split("\n");
  expect(b).toHaveLength(a.length);
  return a.flatMap((line, index) => line === b[index] ? [] : [index]);
}

function refusal(run: () => unknown, code: string): void {
  try {
    run();
    expect.fail("Expected a refusal");
  } catch (error) {
    expect(error).toBeInstanceOf(WildPatchError);
    expect((error as WildPatchError).code).toBe(code);
  }
}

describe("lossless treemon list patches", () => {
  it("replaces only the targeted token of one common-list row", () => {
    const species = patchTreemonList(treemons, 2, "common", [{ index: 1, species: "RATTATA" }]);
    expect(species).toBe(replaceLine(treemons, TOWN_COMMON + 1, "\tdb 15, RATTATA,      10"));
    expect(changedLines(treemons, species)).toEqual([TOWN_COMMON + 1]);

    const percent = patchTreemonList(treemons, 2, "common", [{ index: 3, percent: 12 }]);
    expect(percent).toBe(replaceLine(treemons, TOWN_COMMON + 3, "\tdb 12, AIPOM,      10"));

    // Padded rows keep their exact padding: only the digits of the number move.
    expect(patchTreemonList(treemons, 2, "common", [{ index: 4, percent: 6 }]))
      .toBe(replaceLine(treemons, TOWN_COMMON + 4, "\tdb  6, AIPOM,      10"));
    expect(patchTreemonList(treemons, 2, "common", [{ index: 4, percent: 12 }]))
      .toBe(replaceLine(treemons, TOWN_COMMON + 4, "\tdb  12, AIPOM,      10"));

    const level = patchTreemonList(treemons, 2, "common", [{ index: 5, level: 25 }]);
    expect(level).toBe(replaceLine(treemons, TOWN_COMMON + 5, "\tdb  5, AIPOM,      25"));
  });

  it("reports stacked labels and edits the one shared list once", () => {
    expect(treemonSetLabels(treemons)).toEqual(TREE_LABELS);
    expect(treemonSharedSets(treemons, 0)).toEqual([1]);
    expect(treemonSharedSets(treemons, 1)).toEqual([0]);
    expect(treemonSharedSets(treemons, 2)).toEqual([]);

    const after = patchTreemonList(treemons, 0, "common", [{ index: 0, species: "RATTATA" }]);
    expect(after).toBe(replaceLine(treemons, CITY_COMMON, "\tdb 50, RATTATA,    10"));
    expect(changedLines(treemons, after)).toEqual([CITY_COMMON]);
    const sets = parseTreemonSets(after, SET_NAMES);
    expect(sets[0]!.common[0]!.species).toBe("RATTATA");
    expect(sets[1]!.common[0]!.species).toBe("RATTATA");
    expect(sets[2]!.common[0]!.species).toBe("SPEAROW");
  });

  it("keeps common and rare lists separate", () => {
    const rare = patchTreemonList(treemons, 2, "rare", [{ index: 1, species: "SCYTHER" }]);
    expect(rare).toBe(replaceLine(treemons, TOWN_RARE + 1, "\tdb 25, SCYTHER,  10"));
    expect(changedLines(treemons, rare)).toEqual([TOWN_RARE + 1]);

    const common = patchTreemonList(treemons, 2, "common", [{ index: 1, species: "RATTATA" }]);
    expect(changedLines(treemons, common)).toEqual([TOWN_COMMON + 1]);
    // The identical-looking rare row must be untouched by a common edit.
    expect(common.split("\n")[TOWN_RARE + 1]).toBe("\tdb 25, HERACROSS,  10");
  });

  it("refuses a rare edit on a set with no rare list", () => {
    refusal(() => patchTreemonList(oneList, 0, "rare", []), "WILD_UNSUPPORTED");
    expect(patchTreemonList(oneList, 0, "common", [{ index: 0, level: 16 }]))
      .toBe(replaceLine(oneList, 6, "\tdb 90, KRABBY,     16"));
  });

  it("refuses malformed lists, indexes and replacement values", () => {
    refusal(() => patchTreemonList(treemons, 3, "common", []), "WILD_UNSUPPORTED");
    refusal(() => patchTreemonList(treemons, -1, "common", []), "WILD_UNSUPPORTED");
    refusal(() => patchTreemonList(treemons, 2, "common", [{ index: 6, species: "RATTATA" }]), "WILD_UNSUPPORTED");
    refusal(() => patchTreemonList(treemons, 2, "common", [{ index: 0.5, species: "RATTATA" }]), "WILD_UNSUPPORTED");
    refusal(() => patchTreemonList(treemons, 2, "common", [{ index: 0, percent: -1 }]), "WILD_UNSUPPORTED");
    refusal(() => patchTreemonList(treemons, 2, "common", [{ index: 0, percent: 1.5 }]), "WILD_UNSUPPORTED");
    refusal(() => patchTreemonList(treemons, 2, "common", [{ index: 0, level: -1 }]), "WILD_UNSUPPORTED");
    refusal(() => patchTreemonList(treemons, 2, "common", [{ index: 0, species: "NOT A SPECIES" }]), "WILD_UNSUPPORTED");

    const twoArg = replaceLine(treemons, TOWN_COMMON + 1, "\tdb 15, EKANS");
    refusal(() => patchTreemonList(twoArg, 2, "common", []), "WILD_UNSUPPORTED");

    const noTerminator = treemons.split("\n").filter((_, index) => index !== 48).join("\n");
    refusal(() => patchTreemonList(noTerminator, 2, "common", []), "WILD_UNSUPPORTED");

    refusal(() => patchTreemonList(treemons + "\tdb 99, MAGIKARP,   5\n", 2, "common", []), "WILD_UNSUPPORTED");

    const notDb = replaceLine(treemons, TOWN_COMMON, "\tassert_table_length NUM_TREEMON_SETS");
    refusal(() => patchTreemonList(notDb, 2, "common", []), "WILD_UNSUPPORTED");
  });

  it("preserves CRLF and returns the input itself for a no-op", () => {
    const crlf = treemons.replaceAll("\n", "\r\n");
    const expected = replaceLine(treemons, TOWN_COMMON + 1, "\tdb 15, RATTATA,      10").replaceAll("\n", "\r\n");
    expect(patchTreemonList(crlf, 2, "common", [{ index: 1, species: "RATTATA" }])).toBe(expected);
    expect(patchTreemonList(treemons, 0, "common", [])).toBe(treemons);
    expect(patchTreemonList(treemons, 2, "common", [{ index: 0, percent: 50, species: "SPEAROW", level: 10 }])).toBe(treemons);
    expect(patchTreemonList(crlf, 0, "common", [])).toBe(crlf);
  });
});

describe("treemon set label resolution", () => {
  function refusalOf(run: () => unknown): WildPatchError {
    try {
      run();
    } catch (error) {
      expect(error).toBeInstanceOf(WildPatchError);
      return error as WildPatchError;
    }
    return expect.fail("Expected a refusal");
  }

  it("reports a label with no definition as BLOCK_NOT_FOUND", () => {
    const missing = treemons.replace("TreeMonSet_Town:", "TreeMonSet_Town_Renamed:");
    const error = refusalOf(() => patchTreemonList(missing, 2, "common", []));
    expect(error.code).toBe("BLOCK_NOT_FOUND");
    expect(error.message).toContain("set label not found");
  });

  it("refuses a label defined more than once as WILD_UNSUPPORTED naming the second definition", () => {
    // `treemons` has 49 lines, so the appended second definition is on line 50.
    const duplicate = treemons + "TreeMonSet_Town:\n\tdb 100, SPEAROW,    10\n\tdb -1\n";
    const error = refusalOf(() => patchTreemonList(duplicate, 2, "common", [{ index: 0, level: 11 }]));
    expect(error.code).toBe("WILD_UNSUPPORTED");
    expect(error.message).toContain("set label defined more than once");
    expect(error.message).toContain("TreeMonSet_Town");
    expect(error.message).toContain("line 50");
  });
});

describe("leading-zero spelling", () => {
  // Town common row 4 spelled with a leading zero instead of padding.
  const leadingZero = replaceLine(treemons, TOWN_COMMON + 4, "\tdb 05, AIPOM,      10");

  it("keeps the original spelling when the value is unchanged", () => {
    expect(patchTreemonList(leadingZero, 2, "common", [{ index: 4, percent: 5 }])).toBe(leadingZero);
  });

  it("writes the plain rendering when the value differs", () => {
    expect(patchTreemonList(leadingZero, 2, "common", [{ index: 4, percent: 6 }]))
      .toBe(replaceLine(leadingZero, TOWN_COMMON + 4, "\tdb 6, AIPOM,      10"));
  });
});

describe("lossless treemon_map patches", () => {
  it("replaces only the second argument of the selected row", () => {
    const tree = patchTreemonMap(maps, "tree", "ROUTE_28", "TREEMON_SET_TOWN");
    expect(tree).toBe(replaceLine(maps, 7, "\ttreemon_map ROUTE_28,                  TREEMON_SET_TOWN"));
    expect(changedLines(maps, tree)).toEqual([7]);
  });

  it("never crosses between TreeMonMaps and RockMonMaps", () => {
    const rock = patchTreemonMap(maps, "rock", "ROUTE_26", "TREEMON_SET_KANTO");
    expect(rock).toBe(replaceLine(maps, 13, "\ttreemon_map ROUTE_26,                  TREEMON_SET_KANTO"));
    expect(changedLines(maps, rock)).toEqual([13]);
    expect(rock.split("\n")[6]).toBe("\ttreemon_map ROUTE_26,                  TREEMON_SET_KANTO");

    const tree = patchTreemonMap(maps, "tree", "ROUTE_26", "TREEMON_SET_TOWN");
    expect(changedLines(maps, tree)).toEqual([6]);
    expect(tree.split("\n")[13]).toBe("\ttreemon_map ROUTE_26,                  TREEMON_SET_ROCK");
  });

  it("matches map ids by equality, not prefix", () => {
    refusal(() => patchTreemonMap(maps, "tree", "ROUTE_2", "TREEMON_SET_TOWN"), "BLOCK_NOT_FOUND");
    refusal(() => patchTreemonMap(maps, "tree", "MISSING", "TREEMON_SET_TOWN"), "BLOCK_NOT_FOUND");
    refusal(() => patchTreemonMap(maps, "rock", "ROUTE_28", "TREEMON_SET_TOWN"), "BLOCK_NOT_FOUND");
  });

  it("refuses duplicates, missing tables and malformed rows", () => {
    const duplicate = maps.replace(
      "\ttreemon_map ROUTE_29,                  TREEMON_SET_ROUTE",
      "\ttreemon_map ROUTE_26,                  TREEMON_SET_ROUTE",
    );
    refusal(() => patchTreemonMap(duplicate, "tree", "ROUTE_26", "TREEMON_SET_TOWN"), "WILD_UNSUPPORTED");

    const treeOnly = maps.split("\n").slice(0, 10).join("\n");
    refusal(() => patchTreemonMap(treeOnly, "rock", "ROUTE_26", "TREEMON_SET_ROCK"), "BLOCK_NOT_FOUND");
    expect(patchTreemonMap(treeOnly, "tree", "ROUTE_28", "TREEMON_SET_TOWN")).toContain("ROUTE_28,                  TREEMON_SET_TOWN");

    const threeArgs = replaceLine(maps, 7, "\ttreemon_map ROUTE_28,                  TREEMON_SET_CITY, EXTRA");
    refusal(() => patchTreemonMap(threeArgs, "tree", "ROUTE_28", "TREEMON_SET_TOWN"), "WILD_UNSUPPORTED");
    refusal(() => patchTreemonMap(maps, "tree", "ROUTE_28", "NOT AN IDENT"), "WILD_UNSUPPORTED");
  });

  it("preserves CRLF and returns the input itself for a no-op", () => {
    const crlf = maps.replaceAll("\n", "\r\n");
    const expected = replaceLine(maps, 7, "\ttreemon_map ROUTE_28,                  TREEMON_SET_TOWN").replaceAll("\n", "\r\n");
    expect(patchTreemonMap(crlf, "tree", "ROUTE_28", "TREEMON_SET_TOWN")).toBe(expected);
    expect(patchTreemonMap(maps, "tree", "ROUTE_28", "TREEMON_SET_CITY")).toBe(maps);
    expect(patchTreemonMap(crlf, "rock", "ROUTE_32", "TREEMON_SET_ROCK")).toBe(crlf);
  });
});

describe("seeded property checks", () => {
  it("200 random edits touch exactly the targeted line and parse back as requested", () => {
    let seed = 0x7ee3b0;
    const random = (limit: number): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed >>> 8) % limit;
    };
    const speciesChoices = ["RATTATA", "ZUBAT", "PIDGEY", "SCYTHER"];
    const mapsList = [
      { table: "tree" as const, mapId: "ROUTE_26", line: 6 },
      { table: "tree" as const, mapId: "ROUTE_28", line: 7 },
      { table: "tree" as const, mapId: "ROUTE_29", line: 8 },
      { table: "rock" as const, mapId: "ROUTE_32", line: 12 },
      { table: "rock" as const, mapId: "ROUTE_26", line: 13 },
    ];
    const coverage = { list: 0, map: 0, species: 0, percent: 0, level: 0 };

    for (let iteration = 0; iteration < 200; iteration++) {
      if (random(2) === 0) {
        coverage.list++;
        const setIndex = random(3);
        const list: TreemonList = random(2) === 0 ? "common" : "rare";
        const parsed = parseTreemonSets(treemons, SET_NAMES);
        const records = list === "common" ? parsed[setIndex]!.common : parsed[setIndex]!.rare!;
        const rowIndex = random(records.length);
        const record = records[rowIndex]!;
        const base = (setIndex === 2 ? TOWN_COMMON : CITY_COMMON) + (list === "rare" ? 8 : 0) + rowIndex;
        const expected = parseTreemonSets(treemons, SET_NAMES);
        const shared = [setIndex, ...treemonSharedSets(treemons, setIndex)];
        const kind = random(3);
        let after: string;
        if (kind === 0) {
          coverage.species++;
          let species = speciesChoices[random(speciesChoices.length)]!;
          if (species === record.species) species = species === "RATTATA" ? "ZUBAT" : "RATTATA";
          after = patchTreemonList(treemons, setIndex, list, [{ index: rowIndex, species }]);
          for (const index of shared) {
            const target = list === "common" ? expected[index]!.common : expected[index]!.rare!;
            target[rowIndex]!.species = species;
          }
          expect(after.split("\n")[base]).toBe(treemons.split("\n")[base]!.replace(record.species, species));
        } else if (kind === 1) {
          coverage.percent++;
          const percent = (record.percent + 1) % 100;
          after = patchTreemonList(treemons, setIndex, list, [{ index: rowIndex, percent }]);
          for (const index of shared) {
            const target = list === "common" ? expected[index]!.common : expected[index]!.rare!;
            target[rowIndex]!.percent = percent;
          }
        } else {
          coverage.level++;
          const level = record.level === 100 ? 99 : record.level + 1;
          after = patchTreemonList(treemons, setIndex, list, [{ index: rowIndex, level }]);
          for (const index of shared) {
            const target = list === "common" ? expected[index]!.common : expected[index]!.rare!;
            target[rowIndex]!.level = level;
          }
        }
        expect(changedLines(treemons, after)).toEqual([base]);
        expect(parseTreemonSets(after, SET_NAMES)).toEqual(expected);
        expect(after.match(/db -1/g)?.length).toBe(treemons.match(/db -1/g)?.length);
      } else {
        coverage.map++;
        const target = mapsList[random(mapsList.length)]!;
        const parsed = parseTreemonMaps(maps);
        const tableEntries = target.table === "tree" ? parsed.treemonMaps : parsed.rockMonMaps;
        const entry = tableEntries.find((candidate) => candidate.mapConst === target.mapId)!;
        const setConst = SET_NAMES.find((name) => name !== entry.setConst)!;
        const after = patchTreemonMap(maps, target.table, target.mapId, setConst);
        expect(changedLines(maps, after)).toEqual([target.line]);
        const expected = parseTreemonMaps(maps);
        const expectedEntries = target.table === "tree" ? expected.treemonMaps : expected.rockMonMaps;
        expectedEntries.find((candidate) => candidate.mapConst === target.mapId)!.setConst = setConst;
        expect(parseTreemonMaps(after)).toEqual(expected);
        expect(after.split("\n").filter((line) => line.includes("treemon_map "))).toHaveLength(
          maps.split("\n").filter((line) => line.includes("treemon_map ")).length,
        );
      }
    }
    for (const count of Object.values(coverage)) expect(count).toBeGreaterThan(0);
  });
});

function setNamesOf(root: string): string[] {
  const consts = parseConstDefs(readFileSync(join(root, "constants/pokemon_data_constants.asm"), "utf8"));
  return [...consts]
    .filter(([name]) => name.startsWith("TREEMON_SET_"))
    .sort((a, b) => a[1] - b[1])
    .map(([name]) => name);
}

itWithGbcCorpus("real subject: every set/list/row and map row patches losslessly", () => {
  const root = GBC_SUBJECT_ROOT;
  const text = readFileSync(join(root, "data/wild/treemons.asm"), "utf8");
  const mapsText = readFileSync(join(root, "data/wild/treemon_maps.asm"), "utf8");
  const setNames = setNamesOf(root);

  expect(treemonSetLabels(text)).toHaveLength(setNames.length);
  const sets = parseTreemonSets(text, setNames);
  expect(sets).toHaveLength(11);

  for (const set of sets) {
    const lists: { list: TreemonList; records: { percent: number; species: string; level: number }[] }[] = [{ list: "common", records: set.common }];
    if (set.rare) lists.push({ list: "rare", records: set.rare });
    for (const { list, records } of lists) {
      const listOf = (target: GbcTreemonSet) => list === "common" ? target.common : target.rare!;
      const sharedIndexes = [set.index, ...treemonSharedSets(text, set.index)];
      for (const [index, record] of records.entries()) {
        // A full identity request must be a byte-for-byte no-op.
        expect(patchTreemonList(text, set.index, list, [{ index, percent: record.percent, species: record.species, level: record.level }])).toBe(text);

        const percent = record.percent === 0 ? 1 : record.percent - 1;
        const percentChanged = patchTreemonList(text, set.index, list, [{ index, percent }]);
        expect(percentChanged).not.toBe(text);
        expect(percentChanged.split("\n")).toHaveLength(text.split("\n").length);
        const expectedPercent = structuredClone(sets);
        for (const sharedIndex of sharedIndexes) listOf(expectedPercent[sharedIndex]!)[index]!.percent = percent;
        expect(parseTreemonSets(percentChanged, setNames)).toEqual(expectedPercent);
        // Restoring the old value parses back to the original data, whatever its spelling.
        const percentRestored = patchTreemonList(percentChanged, set.index, list, [{ index, percent: record.percent }]);
        expect(parseTreemonSets(percentRestored, setNames)).toEqual(sets);
        expect(percentRestored).toBe(text);

        const level = record.level === 1 ? 2 : record.level - 1;
        const levelChanged = patchTreemonList(text, set.index, list, [{ index, level }]);
        expect(levelChanged).not.toBe(text);
        const expectedLevel = structuredClone(sets);
        for (const sharedIndex of sharedIndexes) listOf(expectedLevel[sharedIndex]!)[index]!.level = level;
        expect(parseTreemonSets(levelChanged, setNames)).toEqual(expectedLevel);
        const levelRestored = patchTreemonList(levelChanged, set.index, list, [{ index, level: record.level }]);
        expect(parseTreemonSets(levelRestored, setNames)).toEqual(sets);
        expect(levelRestored).toBe(text);
      }
    }
  }

  const parsed = parseTreemonMaps(mapsText);
  for (const entry of [...parsed.treemonMaps, ...parsed.rockMonMaps]) {
    const table = parsed.treemonMaps.includes(entry) ? "tree" : "rock";
    expect(patchTreemonMap(mapsText, table, entry.mapConst, entry.setConst)).toBe(mapsText);
    const setConst = setNames.find((name) => name !== entry.setConst)!;
    const changed = patchTreemonMap(mapsText, table, entry.mapConst, setConst);
    expect(changed).not.toBe(mapsText);
    expect(patchTreemonMap(changed, table, entry.mapConst, entry.setConst)).toBe(mapsText);
  }
});
