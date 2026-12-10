import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as encounters from "../../../src/gbc/load/encounters.js";
import {
  stageTreemonList,
  stageTreemonMap,
  treemonSharing,
  TREEMON_FILE,
  TREEMON_MAPS_FILE,
  type TreemonContext,
} from "../../../src/gbc/edit/treemon.js";
import { WildEditError } from "../../../src/gbc/edit/wild.js";
import type { GbcTreemonSet } from "../../../src/gbc/model/types.js";
import type { GbcEditSession } from "../../../src/gbc/write/save.js";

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

// City and Canyon are separate (not stacked) here, so they share nothing.
const nonStacked = [
  "TreeMons:",
  "\tdw TreeMonSet_City",
  "\tdw TreeMonSet_Canyon",
  "\tdw TreeMonSet_Town",
  "\tassert_table_length NUM_TREEMON_SETS",
  "",
  "TreeMonSet_City:",
  "; common",
  "\tdb 50, SPEAROW,    10",
  "\tdb -1",
  "; rare",
  "\tdb 30, SPEAROW,    10",
  "\tdb -1",
  "",
  "TreeMonSet_Canyon:",
  "; common",
  "\tdb 50, SPEAROW,    10",
  "\tdb -1",
  "; rare",
  "\tdb 30, SPEAROW,    10",
  "\tdb -1",
  "",
  "TreeMonSet_Town:",
  "; common",
  "\tdb 50, SPEAROW,    10",
  "\tdb -1",
  "; rare",
  "\tdb 30, SPEAROW,    10",
  "\tdb -1",
].join("\n") + "\n";

const ctx: TreemonContext = {
  speciesList: ["SPEAROW", "EKANS", "AIPOM", "RATTATA", "HERACROSS", "SCYTHER", "KRABBY", "SHUCKLE"],
  setNames: ["TREEMON_SET_CITY", "TREEMON_SET_CANYON", "TREEMON_SET_TOWN"],
};

type Session = Pick<GbcEditSession, "constEdits" | "isDirty">;
let root: string;
let session: Session;

function replaceLine(text: string, index: number, line: string): string {
  const lines = text.split("\n");
  lines[index] = line;
  return lines.join("\n");
}

function refuses(code: string, action: () => void): WildEditError {
  const before = structuredClone(session);
  let caught: unknown;
  try {
    action();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(WildEditError);
  expect((caught as WildEditError).code).toBe(code);
  expect(session).toEqual(before);
  return caught as WildEditError;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pokemap-treemon-edit-"));
  mkdirSync(join(root, "data/wild"), { recursive: true });
  writeFileSync(join(root, TREEMON_FILE), treemons);
  writeFileSync(join(root, TREEMON_MAPS_FILE), maps);
  session = { constEdits: undefined, isDirty: false };
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe("treemon list staging", () => {
  it("rejects percentages that do not sum to 100 or are malformed", () => {
    for (const percents of [
      [40, 20, 15, 10, 10, 4],
      [40, 20, 15, 10, 10, 6],
      [-1, 21, 15, 10, 10, 45],
      [40, 20, 15, 10, 10],
      [40, 20, 15, 10, 10, 5, 0],
      [40.5, 19.5, 15, 10, 10, 5],
    ]) {
      refuses("BAD_RATE", () => stageTreemonList(root, session, { setIndex: 2, list: "common" }, { percents }, ctx));
    }
  });

  it("writes a full percentage list digit-for-digit", () => {
    stageTreemonList(root, session, { setIndex: 2, list: "common" }, { percents: [40, 20, 15, 10, 10, 5] }, ctx);
    let after = treemons;
    after = replaceLine(after, 34, "\tdb 40, SPEAROW,    10");
    after = replaceLine(after, 35, "\tdb 20, EKANS,      10");
    after = replaceLine(after, 38, "\tdb  10, AIPOM,      10");
    expect(session.constEdits).toEqual([{ path: TREEMON_FILE, before: treemons, after }]);
    expect(session.isDirty).toBe(true);
  });

  it("validates species and levels atomically", () => {
    const unknown = refuses("UNKNOWN_SPECIES", () => stageTreemonList(root, session, { setIndex: 2, list: "common" }, { rows: [{ index: 0, species: "SPAROW" }] }, ctx));
    expect(unknown.closest.length).toBeGreaterThan(0);
    expect(unknown.closest).toContain("SPEAROW");
    for (const level of [0, 101, -1, 1.5]) {
      refuses("BAD_LEVEL_RANGE", () => stageTreemonList(root, session, { setIndex: 2, list: "common" }, { rows: [{ index: 0, level }] }, ctx));
    }
    // An unchanged existing species is accepted even when absent from the list.
    stageTreemonList(root, session, { setIndex: 2, list: "common" }, { rows: [{ index: 1, species: "EKANS" }] }, { ...ctx, speciesList: [] });
    expect(session.constEdits ?? []).toEqual([]);
  });

  it("keeps one replacement per file and preserves the original before", () => {
    stageTreemonList(root, session, { setIndex: 2, list: "common" }, { rows: [{ index: 1, species: "RATTATA" }] }, ctx);
    stageTreemonList(root, session, { setIndex: 2, list: "common" }, { rows: [{ index: 3, level: 25 }] }, ctx);
    let after = treemons;
    after = replaceLine(after, 35, "\tdb 15, RATTATA,      10");
    after = replaceLine(after, 37, "\tdb 10, AIPOM,      25");
    expect(session.constEdits).toEqual([{ path: TREEMON_FILE, before: treemons, after }]);
  });

  it("removes a fully reversed edit", () => {
    stageTreemonList(root, session, { setIndex: 2, list: "common" }, { rows: [{ index: 1, species: "RATTATA" }] }, ctx);
    expect(session.constEdits).toHaveLength(1);
    stageTreemonList(root, session, { setIndex: 2, list: "common" }, { rows: [{ index: 1, species: "EKANS" }] }, ctx);
    expect(session.constEdits ?? []).toEqual([]);
    expect(session.isDirty).toBe(true);
  });

  it("does not re-read a file changed on disk after staging", () => {
    stageTreemonList(root, session, { setIndex: 2, list: "common" }, { rows: [{ index: 1, species: "RATTATA" }] }, ctx);
    writeFileSync(join(root, TREEMON_FILE), "changed externally");
    stageTreemonList(root, session, { setIndex: 2, list: "common" }, { rows: [{ index: 3, level: 25 }] }, ctx);
    const after = session.constEdits?.[0]?.after;
    expect(session.constEdits).toHaveLength(1);
    expect(session.constEdits?.[0]?.before).toBe(treemons);
    expect(after).toContain("db 15, RATTATA,      10");
    expect(after).toContain("db 10, AIPOM,      25");
    expect(readFileSync(join(root, TREEMON_FILE), "utf8")).toBe("changed externally");
  });

  it("tracks sharing through the staged text, not the disk", () => {
    expect(treemonSharing(root, session, 0)).toEqual([1]);
    stageTreemonList(root, session, { setIndex: 2, list: "common" }, { rows: [{ index: 0, species: "RATTATA" }] }, ctx);
    writeFileSync(join(root, TREEMON_FILE), nonStacked);
    expect(treemonSharing(root, session, 0)).toEqual([1]);
    expect(treemonSharing(root, session, 2)).toEqual([]);
  });
});

describe("shared (stacked-label) list staging", () => {
  // Sets 0 (City) and 1 (Canyon) share ONE list at lines 16-21 (common) and 24-29 (rare).
  const edits = {
    percent: {
      ref: { list: "common" as const },
      edit: { percents: [40, 20, 15, 10, 10, 5] },
      lines: [
        [16, "\tdb 40, SPEAROW,    10"],
        [17, "\tdb 20, SPEAROW,    10"],
        [20, "\tdb  10, AIPOM,      10"],
      ] as [number, string][],
      mutate: (set: GbcTreemonSet) => {
        [40, 20, 15, 10, 10, 5].forEach((percent, index) => { set.common[index]!.percent = percent; });
      },
    },
    species: {
      ref: { list: "common" as const },
      edit: { rows: [{ index: 3, species: "RATTATA" }] },
      lines: [[19, "\tdb 10, RATTATA,      10"]] as [number, string][],
      mutate: (set: GbcTreemonSet) => { set.common[3]!.species = "RATTATA"; },
    },
    level: {
      ref: { list: "rare" as const },
      edit: { rows: [{ index: 1, level: 25 }] },
      lines: [[25, "\tdb 25, HERACROSS,  25"]] as [number, string][],
      mutate: (set: GbcTreemonSet) => { set.rare![1]!.level = 25; },
    },
  };

  describe.each([0, 1])("editing through set %i", (setIndex) => {
    it.each(["percent", "species", "level"] as const)("changes the one shared list once: %s", (kind) => {
      const { ref, edit, lines, mutate } = edits[kind];
      stageTreemonList(root, session, { setIndex, ...ref }, edit, ctx);

      let after = treemons;
      for (const [index, line] of lines) after = replaceLine(after, index, line);
      expect(session.constEdits).toEqual([{ path: TREEMON_FILE, before: treemons, after }]);
      expect(session.isDirty).toBe(true);

      const original = encounters.parseTreemonSets(treemons, [...ctx.setNames]);
      const sets = encounters.parseTreemonSets(after, [...ctx.setNames]);
      const expected = structuredClone(original);
      mutate(expected[0]!);
      mutate(expected[1]!);
      expect(sets).toEqual(expected);
      expect(sets[0]).not.toEqual(original[0]);
      expect(sets[1]).not.toEqual(original[1]);
      expect(sets[2]).toEqual(original[2]);

      expect(treemonSharing(root, session, 0)).toEqual([1]);
      expect(treemonSharing(root, session, 1)).toEqual([0]);
      expect(treemonSharing(root, session, 2)).toEqual([]);
    });
  });

  it("accumulates edits made through set 0 and set 1 into one replacement", () => {
    stageTreemonList(root, session, { setIndex: 0, list: "common" }, { rows: [{ index: 3, species: "RATTATA" }] }, ctx);
    stageTreemonList(root, session, { setIndex: 1, list: "rare" }, { rows: [{ index: 1, level: 25 }] }, ctx);
    let after = treemons;
    after = replaceLine(after, 19, "\tdb 10, RATTATA,      10");
    after = replaceLine(after, 25, "\tdb 25, HERACROSS,  25");
    expect(session.constEdits).toEqual([{ path: TREEMON_FILE, before: treemons, after }]);
    const sets = encounters.parseTreemonSets(after, [...ctx.setNames]);
    for (const index of [0, 1]) {
      expect(sets[index]!.common[3]!.species).toBe("RATTATA");
      expect(sets[index]!.rare![1]!.level).toBe(25);
    }
  });
});

describe("percent vector normalisation", () => {
  it("stages a -0 entry as 0", () => {
    stageTreemonList(root, session, { setIndex: 2, list: "common" }, { percents: [-0, 50, 50, 0, 0, 0] }, ctx);
    let after = treemons;
    after = replaceLine(after, 34, "\tdb 0, SPEAROW,    10");
    after = replaceLine(after, 35, "\tdb 50, EKANS,      10");
    after = replaceLine(after, 36, "\tdb 50, SPEAROW,    10");
    after = replaceLine(after, 37, "\tdb 0, AIPOM,      10");
    after = replaceLine(after, 38, "\tdb  0, AIPOM,      10");
    after = replaceLine(after, 39, "\tdb  0, AIPOM,      10");
    expect(session.constEdits).toEqual([{ path: TREEMON_FILE, before: treemons, after }]);
    const parsed = encounters.parseTreemonSets(after, [...ctx.setNames])[2]!.common.map((record) => record.percent);
    expect(parsed).toEqual([0, 50, 50, 0, 0, 0]);
    expect(Object.is(parsed[0], -0)).toBe(false);
  });
});

describe("leading-zero spelling through staging", () => {
  const leadingZero = replaceLine(treemons, 38, "\tdb 05, AIPOM,      10");
  const current = [50, 15, 15, 10, 5, 5];

  beforeEach(() => {
    writeFileSync(join(root, TREEMON_FILE), leadingZero);
  });

  it("treats percentages equal to the current values as a no-op", () => {
    stageTreemonList(root, session, { setIndex: 2, list: "common" }, { percents: current }, ctx);
    expect(session.constEdits ?? []).toEqual([]);
    expect(session.isDirty).toBe(false);
  });

  it("removes the entry when percentages are put back to the original values", () => {
    stageTreemonList(root, session, { setIndex: 2, list: "common" }, { percents: [50, 15, 15, 10, 6, 4] }, ctx);
    expect(session.constEdits).toEqual([{
      path: TREEMON_FILE,
      before: leadingZero,
      after: replaceLine(replaceLine(leadingZero, 38, "\tdb 6, AIPOM,      10"), 39, "\tdb  4, AIPOM,      10"),
    }]);
    // The restored text spells row 4 "5", not "05": different bytes, same data, so the entry is dropped as reverted.
    stageTreemonList(root, session, { setIndex: 2, list: "common" }, { percents: current }, ctx);
    expect(session.constEdits ?? []).toEqual([]);
    expect(session.isDirty).toBe(true);
  });
});

describe("generated parse refusal", () => {
  it("refuses a list edit whose dry parse differs, leaving nothing staged", () => {
    const parse = encounters.parseTreemonSets;
    let corrupted = false;
    vi.spyOn(encounters, "parseTreemonSets").mockImplementation((text, setNames, file) => {
      const parsed = parse(text, setNames, file);
      if (text.includes("RATTATA")) {
        parsed[0]!.rare![0]!.species = "UNREQUESTED_CHANGE";
        corrupted = true;
      }
      return parsed;
    });
    refuses("GENERATED_UNREADABLE", () => stageTreemonList(root, session, { setIndex: 2, list: "common" }, { rows: [{ index: 1, species: "RATTATA" }] }, ctx));
    expect(corrupted).toBe(true);
    expect(session.constEdits).toBeUndefined();
    expect(session.isDirty).toBe(false);
  });

  it("refuses a map edit whose dry parse differs, leaving nothing staged", () => {
    const parse = encounters.parseTreemonMaps;
    let corrupted = false;
    vi.spyOn(encounters, "parseTreemonMaps").mockImplementation((text, file) => {
      const parsed = parse(text, file);
      if (text.includes("TREEMON_SET_TOWN")) {
        parsed.rockMonMaps[0]!.setConst = "UNREQUESTED_CHANGE";
        corrupted = true;
      }
      return parsed;
    });
    refuses("GENERATED_UNREADABLE", () => stageTreemonMap(root, session, { table: "tree", mapId: "ROUTE_28" }, "TREEMON_SET_TOWN", ctx));
    expect(corrupted).toBe(true);
    expect(session.constEdits).toBeUndefined();
    expect(session.isDirty).toBe(false);
  });
});

describe("treemon_map staging", () => {
  it("stages the second argument of one row", () => {
    stageTreemonMap(root, session, { table: "tree", mapId: "ROUTE_28" }, "TREEMON_SET_TOWN", ctx);
    const after = replaceLine(maps, 7, "\ttreemon_map ROUTE_28,                  TREEMON_SET_TOWN");
    expect(session.constEdits).toEqual([{ path: TREEMON_MAPS_FILE, before: maps, after }]);
  });

  it("keeps treemons.asm and treemon_maps.asm as independent entries", () => {
    stageTreemonList(root, session, { setIndex: 2, list: "common" }, { rows: [{ index: 1, species: "RATTATA" }] }, ctx);
    stageTreemonMap(root, session, { table: "rock", mapId: "ROUTE_26" }, "TREEMON_SET_TOWN", ctx);
    expect(session.constEdits).toHaveLength(2);
    expect(session.constEdits?.map((entry) => entry.path)).toEqual([TREEMON_FILE, TREEMON_MAPS_FILE]);
    expect(session.constEdits?.[1]?.after).toContain("\ttreemon_map ROUTE_26,                  TREEMON_SET_TOWN");
    expect(session.constEdits?.[1]?.after?.split("\n")[6]).toBe("\ttreemon_map ROUTE_26,                  TREEMON_SET_KANTO");
  });

  it("refuses unknown sets with closest matches, leaving the session untouched", () => {
    const unknown = refuses("UNKNOWN_SET", () => stageTreemonMap(root, session, { table: "tree", mapId: "ROUTE_28" }, "TREEMON_SET_NOPE", ctx));
    expect(unknown.closest.length).toBeGreaterThan(0);
    expect(unknown.closest).toContain("TREEMON_SET_TOWN");
  });

  it("reverses a map edit to a clean session", () => {
    stageTreemonMap(root, session, { table: "tree", mapId: "ROUTE_28" }, "TREEMON_SET_TOWN", ctx);
    expect(session.constEdits).toHaveLength(1);
    stageTreemonMap(root, session, { table: "tree", mapId: "ROUTE_28" }, "TREEMON_SET_CITY", ctx);
    expect(session.constEdits ?? []).toEqual([]);
    expect(session.isDirty).toBe(true);
  });

  it("refuses a missing row and an out-of-range list index without staging", () => {
    refuses("BLOCK_NOT_FOUND", () => stageTreemonMap(root, session, { table: "tree", mapId: "MISSING" }, "TREEMON_SET_TOWN", ctx));
    refuses("WILD_UNSUPPORTED", () => stageTreemonList(root, session, { setIndex: 9, list: "common" }, {}, ctx));
    refuses("WILD_UNSUPPORTED", () => stageTreemonList(root, session, { setIndex: 0, list: "rare" }, { rows: [{ index: 99, species: "RATTATA" }] }, ctx));
  });
});
