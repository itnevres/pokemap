import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FISH_FILE,
  fishSharing,
  probabilitiesToThresholds,
  stageFishGroupChance,
  stageFishRod,
  stageFishTimeGroup,
  thresholdsToProbabilities,
  WildEditError,
  type FishContext,
} from "../../../src/gbc/edit/fish.js";
import type { GbcEditSession } from "../../../src/gbc/write/save.js";
import * as encounters from "../../../src/gbc/load/encounters.js";

const fish = `DEF time_group EQUS "0," ; use the nth TimeFishGroups entry

MACRO fishgroup
; chance, old rod, good rod, super rod
\tdb \\1
\tdw \\2, \\3, \\4
ENDM

FishGroups:
; entries correspond to FISHGROUP_* constants
\ttable_width FISHGROUP_DATA_LENGTH, FishGroups
\tfishgroup 50 percent + 1, .Shore_Old,            .Shore_Good,            .Shore_Super
\tfishgroup 50 percent + 1, .Ocean_Old,            .Ocean_Good,            .Ocean_Super
\tassert_table_length NUM_FISHGROUPS

.Shore_Old:
\tdb  70 percent + 1, MAGIKARP,   10
\tdb  85 percent + 1, MAGIKARP,   10
\tdb 100 percent,     KRABBY,     10
.Shore_Good:
\tdb  35 percent,     MAGIKARP,   20
\tdb  70 percent,     KRABBY,     20
\tdb  90 percent + 1, KRABBY,     20
\tdb 100 percent,     time_group 0
.Shore_Super:
\tdb  40 percent,     KRABBY,     40
\tdb  70 percent,     time_group 1
\tdb  90 percent + 1, KRABBY,     40
\tdb 100 percent,     KINGLER,    40

.Ocean_Old:
\tdb  70 percent + 1, MAGIKARP,   10
\tdb  85 percent + 1, MAGIKARP,   10
\tdb 100 percent,     TENTACOOL,  10
.Ocean_Good:
\tdb  35 percent,     MAGIKARP,   20
\tdb  70 percent,     TENTACOOL,  20
\tdb  90 percent + 1, CHINCHOU,   20
\tdb 100 percent,     time_group 2
.Ocean_Super:
\tdb  40 percent,     CHINCHOU,   40
\tdb  70 percent,     time_group 3
\tdb  90 percent + 1, TENTACRUEL, 40
\tdb 100 percent,     LANTURN,    40

TimeFishGroups:
\t;  day              nite
\tdb CORSOLA,    20,  STARYU,     20 ; 0
\tdb CORSOLA,    40,  STARYU,     40 ; 1
\tdb SHELLDER,   20,  SHELLDER,   20 ; 2
\tdb SHELLDER,   40,  SHELLDER,   40 ; 3
`;

const species = ["MAGIKARP", "KRABBY", "KINGLER", "TENTACOOL", "CHINCHOU", "TENTACRUEL", "LANTURN", "CORSOLA", "STARYU", "SHELLDER"];
const ctx: FishContext = { speciesList: species, groupNames: ["FISHGROUP_SHORE", "FISHGROUP_OCEAN"] };
const oldShore = { groupIndex: 0, rod: "old" as const };
type Session = Pick<GbcEditSession, "constEdits" | "isDirty">;

let root: string;
let session: Session;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pokemap-fish-edit-"));
  mkdirSync(join(root, "data", "wild"), { recursive: true });
  writeFileSync(join(root, FISH_FILE), fish);
  session = { constEdits: undefined, isDirty: false };
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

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

describe("fish threshold helpers", () => {
  it("converts probabilities to cumulative thresholds and back", () => {
    expect(probabilitiesToThresholds([70, 15, 15])).toEqual([70, 85, 100]);
    expect(probabilitiesToThresholds([60, 25, 15])).toEqual([60, 85, 100]);
    expect(thresholdsToProbabilities([70, 85, 100])).toEqual([70, 15, 15]);
    expect(thresholdsToProbabilities([60, 85, 100])).toEqual([60, 25, 15]);
  });
});

describe("stageFishRod probabilities", () => {
  it("writes cumulative thresholds and keeps each row's + 1 suffix", () => {
    stageFishRod(root, session, oldShore, { probabilities: [60, 25, 15] }, ctx);
    const after = fish.replace("db  70 percent + 1, MAGIKARP,   10", "db  60 percent + 1, MAGIKARP,   10");
    expect(session.constEdits).toEqual([{ path: FISH_FILE, before: fish, after }]);
    expect(session.isDirty).toBe(true);
    expect(readFileSync(join(root, FISH_FILE), "utf8")).toBe(fish);
  });

  it("never sends the last row, which stays 100 percent", () => {
    stageFishRod(root, session, oldShore, { probabilities: [50, 30, 20] }, ctx);
    const after = session.constEdits?.[0]?.after ?? "";
    expect(after).toContain("db 100 percent,     KRABBY,     10");
    expect(after).toContain("db  50 percent + 1, MAGIKARP,   10");
    expect(after).toContain("db  80 percent + 1, MAGIKARP,   10");
    expect(encounters.parseFishGroups(after, [...ctx.groupNames], FISH_FILE).fishGroups[0]!.oldRod.map((record) => record.chance.resolved)).toEqual([128, 205, 255]);
  });

  it("leaves thresholds alone when only slots are requested", () => {
    stageFishRod(root, session, oldShore, { slots: [{ index: 2, level: 12 }] }, ctx);
    expect(session.constEdits).toEqual([{
      path: FISH_FILE,
      before: fish,
      after: fish.replace("db 100 percent,     KRABBY,     10", "db 100 percent,     KRABBY,     12"),
    }]);
  });

  it("keeps one entry with the original before across two stages", () => {
    stageFishRod(root, session, oldShore, { probabilities: [60, 25, 15] }, ctx);
    stageFishRod(root, session, oldShore, { slots: [{ index: 2, level: 12 }] }, ctx);
    const after = fish
      .replace("db  70 percent + 1, MAGIKARP,   10", "db  60 percent + 1, MAGIKARP,   10")
      .replace("db 100 percent,     KRABBY,     10", "db 100 percent,     KRABBY,     12");
    expect(session.constEdits).toEqual([{ path: FISH_FILE, before: fish, after }]);
  });

  it("removes the entry when a later stage restores the original bytes", () => {
    stageFishRod(root, session, oldShore, { probabilities: [60, 25, 15] }, ctx);
    stageFishRod(root, session, oldShore, { probabilities: [70, 15, 15] }, ctx);
    expect(session.constEdits ?? []).toEqual([]);
  });

  it("refuses bad probabilities with BAD_RATE and no session change", () => {
    const bad: number[][] = [[50, 25, 24], [50, 25, 26], [-1, 50, 51], [60, 40], [60, 25, 15.5]];
    for (const probabilities of bad) {
      refuses("BAD_RATE", () => stageFishRod(root, session, oldShore, { probabilities }, ctx));
    }
  });

  it.each([0, 101, -1])("refuses level %s with BAD_LEVEL_RANGE", (level) => {
    refuses("BAD_LEVEL_RANGE", () => stageFishRod(root, session, oldShore, { slots: [{ index: 0, level }] }, ctx));
  });

  it("refuses an unknown species with closest matches", () => {
    const error = refuses("UNKNOWN_SPECIES", () => stageFishRod(root, session, oldShore, { slots: [{ index: 0, species: "MAGIKARPP" }] }, ctx));
    expect(error.closest.length).toBeGreaterThan(0);
    expect(error.closest).toContain("MAGIKARP");
  });

  it("does not re-validate a species that already sits on the row", () => {
    stageFishRod(root, session, oldShore, { slots: [{ index: 0, species: "MAGIKARP" }] }, { speciesList: [], groupNames: ctx.groupNames });
    expect(session.constEdits ?? []).toEqual([]);
  });

  it("refuses a species or level on a time_group row", () => {
    refuses("WILD_UNSUPPORTED", () => stageFishRod(root, session, { groupIndex: 0, rod: "good" }, { slots: [{ index: 3, species: "LANTURN" }] }, ctx));
    refuses("WILD_UNSUPPORTED", () => stageFishRod(root, session, { groupIndex: 0, rod: "good" }, { slots: [{ index: 3, level: 20 }] }, ctx));
  });
});

describe("stageFishRod edge cases", () => {
  it("stages a 0 probability on a `+ 1` row (0 percent + 1 = 1, within the byte)", () => {
    stageFishRod(root, session, oldShore, { probabilities: [0, 85, 15] }, ctx);
    const after = fish.replace("db  70 percent + 1, MAGIKARP,   10", "db  0 percent + 1, MAGIKARP,   10");
    expect(session.constEdits).toEqual([{ path: FISH_FILE, before: fish, after }]);
    expect(encounters.parseFishGroups(after, [...ctx.groupNames], FISH_FILE).fishGroups[0]!.oldRod.map((record) => record.chance.resolved)).toEqual([1, 217, 255]);
  });

  it("keeps CRLF line endings", () => {
    const crlf = fish.replaceAll("\n", "\r\n");
    writeFileSync(join(root, FISH_FILE), crlf);
    stageFishRod(root, session, oldShore, { probabilities: [60, 25, 15] }, ctx);
    stageFishGroupChance(root, session, 1, 60, ctx);
    const after = crlf
      .replace("db  70 percent + 1, MAGIKARP,   10", "db  60 percent + 1, MAGIKARP,   10")
      .replace("fishgroup 50 percent + 1, .Ocean_Old", "fishgroup 60 percent + 1, .Ocean_Old");
    expect(session.constEdits).toEqual([{ path: FISH_FILE, before: crlf, after }]);
    expect(/[^\r]\n/.test(after)).toBe(false);
  });

  it("refuses probabilities when the last row is not exactly `100 percent`", () => {
    // Without the check the stager would write thresholds 40 and 70 and leave `90 percent` as the last row (10% of casts fall off the list).
    writeFileSync(join(root, FISH_FILE), fish.replace("db 100 percent,     KRABBY,     10", "db  90 percent,     KRABBY,     10"));
    refuses("WILD_UNSUPPORTED", () => stageFishRod(root, session, oldShore, { probabilities: [40, 30, 30] }, ctx));
    // The same list still takes a slot-only edit: the shape check applies to probability vectors.
    stageFishRod(root, session, oldShore, { slots: [{ index: 2, level: 12 }] }, ctx);
    expect(session.constEdits).toHaveLength(1);
  });

  // `100 percent + 1` is byte 256, which RGBDS truncates to 0: the opposite of the request.
  it("refuses a cumulative threshold of 100 on a `+ 1` row with BAD_RATE", () => {
    refuses("BAD_RATE", () => stageFishRod(root, session, oldShore, { probabilities: [100, 0, 0] }, ctx));
    refuses("BAD_RATE", () => stageFishRod(root, session, oldShore, { probabilities: [70, 30, 0] }, ctx));
    refuses("BAD_RATE", () => stageFishRod(root, session, { groupIndex: 0, rod: "good" }, { probabilities: [100, 0, 0, 0] }, ctx));
  });
});

describe("stageFishRod on stacked (shared) rod lists", () => {
  const header = fish.slice(0, fish.indexOf("FishGroups:"));
  const stacked = `${header}FishGroups:
	table_width FISHGROUP_DATA_LENGTH, FishGroups
	fishgroup 50 percent + 1, .Qwilfish_NoSwarm_Old, .Qwilfish_NoSwarm_Good, .Qwilfish_NoSwarm_Super
	fishgroup 50 percent + 1, .Qwilfish_Old,         .Qwilfish_Good,         .Qwilfish_Super
	assert_table_length NUM_FISHGROUPS

.Qwilfish_NoSwarm_Old:
.Qwilfish_Old:
	db  70 percent + 1, MAGIKARP,   10
	db  85 percent + 1, MAGIKARP,   10
	db 100 percent,     QWILFISH,   10
.Qwilfish_NoSwarm_Good:
.Qwilfish_Good:
	db  35 percent,     MAGIKARP,   20
	db 100 percent,     QWILFISH,   20
.Qwilfish_NoSwarm_Super:
.Qwilfish_Super:
	db  40 percent,     MAGIKARP,   40
	db 100 percent,     QWILFISH,   40

TimeFishGroups:
	db CORSOLA,    20,  STARYU,     20 ; 0
`;
  const stackedCtx: FishContext = { speciesList: [...species, "QWILFISH", "LAPRAS"], groupNames: ["FISHGROUP_QWILFISH_SWARM", "FISHGROUP_QWILFISH"] };

  beforeEach(() => {
    writeFileSync(join(root, FISH_FILE), stacked);
  });

  it("reports which other group reads the same list", () => {
    expect(fishSharing(root, session, { groupIndex: 1, rod: "old" })).toEqual([{ groupIndex: 0, rod: "old" }]);
    expect(fishSharing(root, session, { groupIndex: 0, rod: "super" })).toEqual([{ groupIndex: 1, rod: "super" }]);
    writeFileSync(join(root, FISH_FILE), fish);
    expect(fishSharing(root, session, oldShore)).toEqual([]);
  });

  it("stages a probability edit through either group of a shared list", () => {
    const after = stacked.replace("db  70 percent + 1, MAGIKARP,   10", "db  60 percent + 1, MAGIKARP,   10");
    for (const groupIndex of [0, 1]) {
      session = { constEdits: undefined, isDirty: false };
      stageFishRod(root, session, { groupIndex, rod: "old" }, { probabilities: [60, 25, 15] }, stackedCtx);
      expect(session.constEdits).toEqual([{ path: FISH_FILE, before: stacked, after }]);
    }
  });

  it("stages species and level edits through either group of a shared list", () => {
    for (const groupIndex of [0, 1]) {
      session = { constEdits: undefined, isDirty: false };
      stageFishRod(root, session, { groupIndex, rod: "good" }, { slots: [{ index: 1, species: "LAPRAS", level: 25 }] }, stackedCtx);
      const staged = session.constEdits?.[0]?.after ?? "";
      expect(staged).toBe(stacked.replace("db 100 percent,     QWILFISH,   20", "db 100 percent,     LAPRAS,   25"));
      const parsed = encounters.parseFishGroups(staged, [...stackedCtx.groupNames], FISH_FILE);
      expect(parsed.fishGroups[0]!.goodRod[1]).toEqual(parsed.fishGroups[1]!.goodRod[1]);
      expect(parsed.fishGroups[0]!.goodRod[1]).toMatchObject({ species: "LAPRAS", level: 25 });
    }
  });
});

describe("stageFishTimeGroup and stageFishGroupChance", () => {
  it("stages a time-group species and level at the given index", () => {
    stageFishTimeGroup(root, session, 2, { day: { species: "KRABBY" }, nite: { level: 25 } }, ctx);
    expect(session.constEdits).toEqual([{
      path: FISH_FILE,
      before: fish,
      after: fish.replace("db SHELLDER,   20,  SHELLDER,   20 ; 2", "db KRABBY,   20,  SHELLDER,   25 ; 2"),
    }]);
  });

  it("refuses bad time-group levels and unknown species", () => {
    refuses("BAD_LEVEL_RANGE", () => stageFishTimeGroup(root, session, 0, { day: { level: 0 } }, ctx));
    refuses("BAD_LEVEL_RANGE", () => stageFishTimeGroup(root, session, 0, { nite: { level: 101 } }, ctx));
    refuses("UNKNOWN_SPECIES", () => stageFishTimeGroup(root, session, 0, { day: { species: "NOTAMON" } }, ctx));
  });

  it("stages a fishgroup chance", () => {
    stageFishGroupChance(root, session, 1, 60, ctx);
    expect(session.constEdits).toEqual([{
      path: FISH_FILE,
      before: fish,
      after: fish.replace("fishgroup 50 percent + 1, .Ocean_Old", "fishgroup 60 percent + 1, .Ocean_Old"),
    }]);
  });

  it.each([-1, 101, 1.5])("refuses chance %s with BAD_RATE", (percent) => {
    refuses("BAD_RATE", () => stageFishGroupChance(root, session, 0, percent, ctx));
  });

  // `fishgroup 100 percent + 1` is byte 256, which RGBDS truncates to 0 (the group never bites).
  it("refuses a chance of 100 on a `+ 1` row with BAD_RATE", () => {
    refuses("BAD_RATE", () => stageFishGroupChance(root, session, 0, 100, ctx));
    stageFishGroupChance(root, session, 0, 99, ctx);
    expect(session.constEdits?.[0]?.after).toBe(fish.replace("fishgroup 50 percent + 1, .Shore_Old", "fishgroup 99 percent + 1, .Shore_Old"));
  });
});

describe("staging ownership and freshness", () => {
  it("does not reread a file changed on disk after staging", () => {
    stageFishRod(root, session, oldShore, { probabilities: [60, 25, 15] }, ctx);
    writeFileSync(join(root, FISH_FILE), "changed externally");
    stageFishRod(root, session, oldShore, { slots: [{ index: 2, level: 12 }] }, ctx);
    const after = fish
      .replace("db  70 percent + 1, MAGIKARP,   10", "db  60 percent + 1, MAGIKARP,   10")
      .replace("db 100 percent,     KRABBY,     10", "db 100 percent,     KRABBY,     12");
    expect(session.constEdits).toEqual([{ path: FISH_FILE, before: fish, after }]);
    expect(readFileSync(join(root, FISH_FILE), "utf8")).toBe("changed externally");
  });

  it("keeps an existing replacement for another path untouched", () => {
    session.constEdits = [{ path: "other.asm", before: "a", after: "b" }];
    stageFishGroupChance(root, session, 0, 60, ctx);
    expect(session.constEdits).toHaveLength(2);
    expect(session.constEdits?.find((entry) => entry.path === "other.asm")).toEqual({ path: "other.asm", before: "a", after: "b" });
    expect(session.constEdits?.find((entry) => entry.path === FISH_FILE)?.after).toBe(
      fish.replace("fishgroup 50 percent + 1, .Shore_Old", "fishgroup 60 percent + 1, .Shore_Old"),
    );
  });
});
