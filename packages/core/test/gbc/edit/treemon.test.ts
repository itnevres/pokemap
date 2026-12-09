import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  stageTreemonList,
  stageTreemonMap,
  treemonSharing,
  TREEMON_FILE,
  TREEMON_MAPS_FILE,
  type TreemonContext,
} from "../../../src/gbc/edit/treemon.js";
import { WildEditError } from "../../../src/gbc/edit/wild.js";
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
