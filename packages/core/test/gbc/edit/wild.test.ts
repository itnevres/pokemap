import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stageWildRate, stageWildSlot, WildEditError, type WildTableRef } from "../../../src/gbc/edit/wild.js";
import type { GbcEditSession } from "../../../src/gbc/write/save.js";
import * as encounters from "../../../src/gbc/load/encounters.js";

const water = `\tdef_water_wildmons ROUTE_3
\tdb 2 percent ; rate
\tdb 15, WOOPER
\tdb 20, QUAGSIRE
\tdb 15, QUAGSIRE
\tend_water_wildmons

\tdb -1 ; end
`;
const grass = `\tdef_grass_wildmons ROUTE_3
\tdb 2 percent, 2 percent, 2 percent
\t; morn
\tdb 3, RATTATA
\tdb 3, RATTATA
\tdb 3, RATTATA
\tdb 3, RATTATA
\tdb 3, RATTATA
\tdb 3, RATTATA
\tdb 3, RATTATA
\t; day
\tdb 3, RATTATA
\tdb 3, RATTATA
\tdb 3, RATTATA
\tdb 3, RATTATA
\tdb 3, RATTATA
\tdb 3, RATTATA
\tdb 3, RATTATA
\t; nite
\tdb 3, RATTATA
\tdb 3, RATTATA
\tdb 3, RATTATA
\tdb 3, RATTATA
\tdb 3, RATTATA
\tdb 3, RATTATA
\tdb 3, RATTATA
\tend_grass_wildmons
\tdb -1 ; end
`;
const species = ["WOOPER", "QUAGSIRE", "RATTATA", "ZUBAT"];
const waterRef: WildTableRef = { file: "water.asm", mapId: "ROUTE_3", kind: "water" };
const grassRef: WildTableRef = { file: "grass.asm", mapId: "ROUTE_3", kind: "grass" };
type Session = Pick<GbcEditSession, "constEdits" | "isDirty">;
let root: string;
let session: Session;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pokemap-wild-edit-"));
  writeFileSync(join(root, "water.asm"), water);
  writeFileSync(join(root, "grass.asm"), grass);
  session = { constEdits: undefined, isDirty: false };
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

function refuses(code: string, action: () => void): WildEditError {
  const before = structuredClone(session);
  let caught: unknown;
  try { action(); } catch (error) { caught = error; }
  expect(caught).toBeInstanceOf(WildEditError);
  expect((caught as WildEditError).code).toBe(code);
  expect(session).toEqual(before);
  return caught as WildEditError;
}

describe("wild edit staging", () => {
  it("creates one replacement and composes subsequent edits over its held text", () => {
    stageWildSlot(root, session, waterRef, { slot: 1, level: 24, species: "WOOPER" }, species);
    const after = water.replace("db 20, QUAGSIRE", "db 24, WOOPER");
    expect(session.constEdits).toEqual([{ path: "water.asm", before: water, after }]);
    expect(session.isDirty).toBe(true);
    stageWildRate(root, session, waterRef, { percent: 9 });
    expect(session.constEdits).toEqual([{ path: "water.asm", before: water, after: after.replace("2 percent", "9 percent") }]);
    expect(readFileSync(join(root, "water.asm"), "utf8")).toBe(water);
  });

  it("removes a fully reversed edit while preserving dirty ownership", () => {
    stageWildSlot(root, session, waterRef, { slot: 0, level: 16 }, species);
    stageWildSlot(root, session, waterRef, { slot: 0, level: 15 }, species);
    expect(session.constEdits ?? []).toEqual([]);
    expect(session.isDirty).toBe(true);
  });

  it("keeps two independent file replacements", () => {
    stageWildRate(root, session, waterRef, { percent: 9 });
    stageWildRate(root, session, grassRef, { time: "day", percent: 12 });
    expect(session.constEdits).toHaveLength(2);
    expect(session.constEdits?.find((entry) => entry.path === "grass.asm")).toEqual({ path: "grass.asm", before: grass, after: grass.replace("2 percent, 2 percent, 2 percent", "2 percent, 12 percent, 2 percent") });
  });

  it("does not reread a file changed on disk after staging", () => {
    stageWildRate(root, session, waterRef, { percent: 9 });
    writeFileSync(join(root, "water.asm"), "changed externally");
    stageWildSlot(root, session, waterRef, { slot: 0, level: 16 }, species);
    expect(session.constEdits).toEqual([{ path: "water.asm", before: water, after: water.replace("2 percent", "9 percent").replace("db 15, WOOPER", "db 16, WOOPER") }]);
    expect(readFileSync(join(root, "water.asm"), "utf8")).toBe("changed externally");
  });

  it("leaves clean sessions clean after a no-op and preserves CRLF", () => {
    const crlf = water.replaceAll("\n", "\r\n");
    writeFileSync(join(root, "water.asm"), crlf);
    stageWildRate(root, session, waterRef, { percent: 2 });
    expect(session.constEdits ?? []).toEqual([]);
    expect(session.isDirty).toBe(false);
    stageWildRate(root, session, waterRef, { percent: 9 });
    expect(session.constEdits?.[0]).toEqual({ path: "water.asm", before: crlf, after: crlf.replace("2 percent", "9 percent") });
  });

  it("only validates species explicitly supplied and provides closest matches", () => {
    stageWildSlot(root, session, waterRef, { slot: 0, level: 16 }, []);
    stageWildSlot(root, session, waterRef, { slot: 0, species: "WOOPER" }, []);
    const error = refuses("UNKNOWN_SPECIES", () => stageWildSlot(root, session, waterRef, { slot: 0, species: "WOOPR" }, species));
    expect(error.closest.length).toBeGreaterThan(0);
    expect(error.closest).toContain("WOOPER");
  });

  it.each([0, 101, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])("rejects bad level %s atomically", (level) => {
    refuses("BAD_LEVEL_RANGE", () => stageWildSlot(root, session, waterRef, { slot: 0, level }, species));
  });

  it.each([-1, 101, 1.5, Number.NaN, Number.POSITIVE_INFINITY])("rejects bad rate %s atomically", (percent) => {
    refuses("BAD_RATE", () => stageWildRate(root, session, waterRef, { percent }));
  });

  it("rejects missing grass times, invalid indices, and unknown blocks atomically", () => {
    refuses("WILD_UNSUPPORTED", () => stageWildSlot(root, session, grassRef, { slot: 0, level: 4 }, species));
    refuses("WILD_UNSUPPORTED", () => stageWildRate(root, session, grassRef, { percent: 4 }));
    refuses("WILD_UNSUPPORTED", () => stageWildSlot(root, session, waterRef, { slot: 3, level: 4 }, species));
    refuses("BLOCK_NOT_FOUND", () => stageWildRate(root, session, { ...waterRef, mapId: "MISSING" }, { percent: 4 }));
  });

  it("refuses unsupported source without disturbing an existing staged edit", () => {
    stageWildRate(root, session, waterRef, { percent: 9 });
    writeFileSync(join(root, "grass.asm"), grass.replace("db 3, RATTATA", "db 3, RATTATA + 1"));
    refuses("WILD_UNSUPPORTED", () => stageWildRate(root, session, grassRef, { time: "day", percent: 4 }));
  });

  it("refuses generated parser mismatches before mutating the session", () => {
    const parse = encounters.parseWaterFile;
    vi.spyOn(encounters, "parseWaterFile").mockImplementation((text, file, options) => {
      const parsed = parse(text, file, options);
      if (text.includes("9 percent")) parsed.entries[0]!.slots[2]!.species = "UNREQUESTED_CHANGE";
      return parsed;
    });
    refuses("GENERATED_UNREADABLE", () => stageWildRate(root, session, waterRef, { percent: 9 }));
  });

  it("stages grass and swarm changes against independent expected parser structures", () => {
    stageWildSlot(root, session, grassRef, { time: "nite", slot: 6, level: 100, species: "ZUBAT" }, species);
    const parsed = encounters.parseGrassFile(session.constEdits![0]!.after, "grass.asm");
    expect(parsed.entries[0]!.slots.nite[6]).toEqual({ level: 100, species: "ZUBAT" });
    const swarm = grass.replace("def_grass_wildmons", "map_id").replace("\tend_grass_wildmons\n", "").replace("\tdb -1 ; end\n", "");
    writeFileSync(join(root, "swarm.asm"), swarm);
    stageWildRate(root, session, { ...grassRef, file: "swarm.asm", swarm: true }, { time: "morn", percent: 100 });
    const after = session.constEdits!.find((entry) => entry.path === "swarm.asm")!.after;
    expect(after).toBe(swarm.replace("2 percent, 2 percent, 2 percent", "100 percent, 2 percent, 2 percent"));
    expect(encounters.parseGrassFile(after, "swarm.asm", { swarm: true }).defects).toEqual(encounters.parseGrassFile(swarm, "swarm.asm", { swarm: true }).defects);
  });
});

it("stages a level edit on a normal three-row water block", () => {
  stageWildSlot(root, session, waterRef, { slot: 1, level: 12 }, species);
  expect(session.constEdits).toEqual([{ path: "water.asm", before: water, after: water.replace("db 20, QUAGSIRE", "db 12, QUAGSIRE") }]);
});

it("stages a level edit on map_id swarm water", () => {
  const text = `map_id ROUTE_3
 db 5 percent
 db 10, SPECIES_X
 db 10, SPECIES_X
 db 10, SPECIES_X
 db -1
`;
  const expected = `map_id ROUTE_3
 db 5 percent
 db 10, SPECIES_X
 db 12, SPECIES_X
 db 10, SPECIES_X
 db -1
`;
  writeFileSync(join(root, "swarm_water.asm"), text);
  stageWildSlot(root, session, { ...waterRef, file: "swarm_water.asm", swarm: true }, { slot: 1, level: 12 }, []);
  expect(session.constEdits).toEqual([{ path: "swarm_water.asm", before: text, after: expected }]);
  expect(encounters.parseWaterFile(expected, "swarm_water.asm", { swarm: true }).entries[0]!.swarm).toBe(true);
});

it.each(["level", "rate"])("removes a reversed %s edit despite leading-zero spelling", (kind) => {
  const text = `def_water_wildmons ROUTE_3
 db 02 percent
 db 015, WOOPER
 db 20, QUAGSIRE
 db 15, QUAGSIRE
 end_water_wildmons
 db -1
`;
  writeFileSync(join(root, "water.asm"), text);
  if (kind === "level") {
    stageWildSlot(root, session, waterRef, { slot: 0, level: 16 }, species);
    expect(session.constEdits).toHaveLength(1);
    stageWildSlot(root, session, waterRef, { slot: 0, level: 15 }, species);
  } else {
    stageWildRate(root, session, waterRef, { percent: 3 });
    expect(session.constEdits).toHaveLength(1);
    stageWildRate(root, session, waterRef, { percent: 2 });
  }
  expect(session.constEdits).toEqual([]);
  expect(session.isDirty).toBe(true);
  expect(readFileSync(join(root, "water.asm"), "utf8")).toBe(text);
});

it.each(["level", "rate"])("removes a reversed grass %s edit despite leading-zero spelling", (kind) => {
  const text = grass.replace("db 3, RATTATA", "db 003, RATTATA").replace("2 percent, 2 percent, 2 percent", "02 percent, 2 percent, 2 percent");
  writeFileSync(join(root, "grass.asm"), text);
  if (kind === "level") {
    stageWildSlot(root, session, grassRef, { time: "morn", slot: 0, level: 4 }, species);
    expect(session.constEdits).toHaveLength(1);
    stageWildSlot(root, session, grassRef, { time: "morn", slot: 0, level: 3 }, species);
  } else {
    stageWildRate(root, session, grassRef, { time: "morn", percent: 3 });
    expect(session.constEdits).toHaveLength(1);
    stageWildRate(root, session, grassRef, { time: "morn", percent: 2 });
  }
  expect(session.constEdits).toEqual([]);
  expect(session.isDirty).toBe(true);
});

it("preserves another pending edit when a leading-zero level is reversed", () => {
  const text = water.replace("db 15, WOOPER", "db 015, WOOPER");
  writeFileSync(join(root, "water.asm"), text);
  stageWildRate(root, session, waterRef, { percent: 3 });
  stageWildSlot(root, session, waterRef, { slot: 0, level: 16 }, species);
  stageWildSlot(root, session, waterRef, { slot: 0, level: 15 }, species);
  expect(session.constEdits).toEqual([{ path: "water.asm", before: text, after: water.replace("2 percent", "3 percent") }]);
  stageWildRate(root, session, waterRef, { percent: 2 });
  expect(session.constEdits).toEqual([]);
});
