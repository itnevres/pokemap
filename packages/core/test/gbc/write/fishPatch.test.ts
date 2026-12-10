import { describe, expect, it } from "vitest";
import { evalPercent, parseFishGroups } from "../../../src/gbc/load/encounters.js";
import {
  fishSharedLists,
  patchFishGroupChance,
  patchFishList,
  patchTimeGroup,
  WildPatchError,
  type FishRowPatch,
  type RodKind,
} from "../../../src/gbc/write/fishPatch.js";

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

const groups = ["FISHGROUP_SHORE", "FISHGROUP_OCEAN"];
const RODS: readonly RodKind[] = ["old", "good", "super"];

/** The fixture with exactly one hand-specified substring replaced -- the whole-string expected value. */
function changed(from: string, to: string): string {
  const expected = fish.replace(from, to);
  expect(expected).not.toBe(fish);
  return expected;
}

/** Runs `fn`, asserting it refuses with `WildPatchError`, and returns its code. */
function refusal(fn: () => unknown): string {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(WildPatchError);
  return (caught as WildPatchError).code;
}

describe("patchFishList", () => {
  it("writes cumulative thresholds by replacing only their leading digits", () => {
    const after = patchFishList(fish, 0, "old", [{ index: 0, threshold: 60 }, { index: 1, threshold: 85 }]);
    expect(after).toBe(changed("db  70 percent + 1, MAGIKARP,   10", "db  60 percent + 1, MAGIKARP,   10"));
    const parsed = parseFishGroups(after, groups);
    expect(parsed.fishGroups[0]!.oldRod.map((record) => record.chance)).toEqual([
      { raw: "60 percent + 1", resolved: 154 },
      { raw: "85 percent + 1", resolved: 217 },
      { raw: "100 percent", resolved: 255 },
    ]);
  });

  it("keeps the surrounding spaces for shorter and longer thresholds", () => {
    expect(patchFishList(fish, 0, "old", [{ index: 0, threshold: 5 }])).toBe(
      changed("db  70 percent + 1, MAGIKARP,   10", "db  5 percent + 1, MAGIKARP,   10"),
    );
    // A plain `percent` row may hold 100 (= 255, the byte's top).
    expect(patchFishList(fish, 0, "good", [{ index: 0, threshold: 100 }])).toBe(
      changed("db  35 percent,     MAGIKARP,   20", "db  100 percent,     MAGIKARP,   20"),
    );
  });

  // The old test asserted `db  100 percent + 1` here. That is wrong: floor(100*255/100) + 1 = 256,
  // which RGBDS truncates to 0 -- the opposite of "100 percent". The patcher now refuses it.
  it("refuses a value that pushes a `+ 1` row past the byte, naming the table and line", () => {
    for (const threshold of [100, 101]) {
      const error = (() => {
        try {
          patchFishList(fish, 0, "old", [{ index: 0, threshold }]);
        } catch (caught) {
          return caught as WildPatchError;
        }
        throw new Error("expected a refusal");
      })();
      expect(error).toBeInstanceOf(WildPatchError);
      expect(error.code).toBe("WILD_UNSUPPORTED");
      expect(error.message).toContain(".Shore_Old");
      expect(error.message).toContain("line 17");
    }
    // 99 percent + 1 = 253 still fits.
    expect(patchFishList(fish, 0, "old", [{ index: 0, threshold: 99 }])).toBe(
      changed("db  70 percent + 1, MAGIKARP,   10", "db  99 percent + 1, MAGIKARP,   10"),
    );
    const chance = (() => {
      try {
        patchFishGroupChance(fish, 0, 100);
      } catch (caught) {
        return caught as WildPatchError;
      }
      throw new Error("expected a refusal");
    })();
    expect(chance.code).toBe("WILD_UNSUPPORTED");
    expect(chance.message).toContain("FishGroups");
    expect(chance.message).toContain("line 12");
  });

  it("edits species and level rows, refuses them on a time_group row, and allows its threshold", () => {
    expect(patchFishList(fish, 0, "good", [{ index: 1, species: "STARYU" }])).toBe(
      changed("70 percent,     KRABBY,     20", "70 percent,     STARYU,     20"),
    );
    expect(patchFishList(fish, 0, "good", [{ index: 1, level: 24 }])).toBe(
      changed("70 percent,     KRABBY,     20", "70 percent,     KRABBY,     24"),
    );
    expect(patchFishList(fish, 0, "good", [{ index: 2, threshold: 80 }])).toBe(
      changed("db  90 percent + 1, KRABBY,     20", "db  80 percent + 1, KRABBY,     20"),
    );
    expect(refusal(() => patchFishList(fish, 0, "good", [{ index: 3, species: "LANTURN" }]))).toBe("WILD_UNSUPPORTED");
    expect(refusal(() => patchFishList(fish, 0, "good", [{ index: 3, level: 20 }]))).toBe("WILD_UNSUPPORTED");
    // brief 3f section 1: a threshold edit IS allowed on a time_group row (only species/level are refused).
    expect(patchFishList(fish, 0, "good", [{ index: 3, threshold: 80 }])).toBe(
      changed("db 100 percent,     time_group 0", "db 80 percent,     time_group 0"),
    );
  });

  const stackedFish = `FishGroups:
\ttable_width FISHGROUP_DATA_LENGTH, FishGroups
\tfishgroup 50 percent + 1, .Qwilfish_NoSwarm_Old, .Qwilfish_NoSwarm_Good, .Qwilfish_NoSwarm_Super
\tfishgroup 50 percent + 1, .Qwilfish_Old, .Qwilfish_Good, .Qwilfish_Super
\tassert_table_length NUM_FISHGROUPS

.Qwilfish_NoSwarm_Old:
.Qwilfish_Old:
\tdb  70 percent + 1, MAGIKARP,   10
\tdb 100 percent,     QWILFISH,   10
.Qwilfish_NoSwarm_Good:

.Qwilfish_Good:
\tdb  40 percent,     MAGIKARP,   20
\tdb 100 percent,     QWILFISH,   20
.Qwilfish_NoSwarm_Super:
.Qwilfish_Super:
\tdb  50 percent,     MAGIKARP,   40
\tdb 100 percent,     QWILFISH,   40

TimeFishGroups:
	db CORSOLA,    20,  STARYU,     20 ; 0
`;

  it("resolves labels stacked over whitespace to one shared list, edited once through either label", () => {
    const expectedOld = stackedFish.replace("db  70 percent + 1, MAGIKARP,   10", "db  60 percent + 1, MAGIKARP,   10");
    expect(expectedOld).not.toBe(stackedFish);
    for (const group of [0, 1]) {
      expect(patchFishList(stackedFish, group, "old", [{ index: 0, threshold: 60 }])).toBe(expectedOld);
    }
    // A blank line between two labels still stacks them (the reader's rule).
    const expectedGood = stackedFish.replace("db 100 percent,     QWILFISH,   20", "db 100 percent,     QWILFISH,   25");
    expect(expectedGood).not.toBe(stackedFish);
    for (const group of [0, 1]) {
      expect(patchFishList(stackedFish, group, "good", [{ index: 1, level: 25 }])).toBe(expectedGood);
    }
    expect(patchFishList(stackedFish, 1, "super", [{ index: 0, species: "LAPRAS" }])).toBe(
      stackedFish.replace("MAGIKARP,   40", "LAPRAS,   40"),
    );
    // Each list has two rows: index 2 is out of range through either label.
    expect(refusal(() => patchFishList(stackedFish, 0, "old", [{ index: 2, threshold: 10 }]))).toBe("WILD_UNSUPPORTED");
  });

  it("does not stack labels that a comment line separates (the reader gives the earlier one an empty body)", () => {
    const commented = stackedFish.replace(".Qwilfish_NoSwarm_Good:\n\n.Qwilfish_Good:", ".Qwilfish_NoSwarm_Good:\n; shared with the swarm list\n.Qwilfish_Good:");
    expect(commented).not.toBe(stackedFish);
    // The reader says group 0's good list is empty; the patcher must refuse it too instead of editing group 1's rows.
    expect(parseFishGroups(commented, groups).fishGroups[0]!.goodRod).toEqual([]);
    expect(refusal(() => patchFishList(commented, 0, "good", [{ index: 1, level: 25 }]))).toBe("WILD_UNSUPPORTED");
    expect(patchFishList(commented, 1, "good", [{ index: 1, level: 25 }])).toBe(
      commented.replace("db 100 percent,     QWILFISH,   20", "db 100 percent,     QWILFISH,   25"),
    );
    expect(fishSharedLists(commented, 1, "good")).toEqual([]);
  });

  it("reports the other (group, rod) lists that share one list", () => {
    expect(fishSharedLists(stackedFish, 0, "old")).toEqual([{ groupIndex: 1, rod: "old" }]);
    expect(fishSharedLists(stackedFish, 1, "old")).toEqual([{ groupIndex: 0, rod: "old" }]);
    expect(fishSharedLists(stackedFish, 1, "good")).toEqual([{ groupIndex: 0, rod: "good" }]);
    expect(fishSharedLists(fish, 0, "old")).toEqual([]);
    // Byte-identical but separate lists are not shared.
    expect(fishSharedLists(fish, 1, "old")).toEqual([]);
  });

  it("edits a level in the Ocean super list only", () => {
    expect(patchFishList(fish, 1, "super", [{ index: 3, level: 45 }])).toBe(
      changed("db 100 percent,     LANTURN,    40", "db 100 percent,     LANTURN,    45"),
    );
  });

  it("treats duplicate row edits as last-wins", () => {
    const rows: FishRowPatch[] = [{ index: 0, threshold: 60 }, { index: 0, threshold: 55 }];
    expect(patchFishList(fish, 0, "old", rows)).toBe(
      changed("db  70 percent + 1, MAGIKARP,   10", "db  55 percent + 1, MAGIKARP,   10"),
    );
  });
});

describe("patchTimeGroup", () => {
  it("edits only the requested nite level at the requested index", () => {
    const after = patchTimeGroup(fish, 2, { nite: { level: 25 } });
    expect(after).toBe(changed("SHELLDER,   20,  SHELLDER,   20 ; 2", "SHELLDER,   20,  SHELLDER,   25 ; 2"));
    expect(after).toContain("SHELLDER,   40,  SHELLDER,   40 ; 3");
  });

  it("distinguishes index 2 from index 3 (a wrong-index write must fail)", () => {
    const atTwo = patchTimeGroup(fish, 2, { nite: { level: 30 } });
    const atThree = patchTimeGroup(fish, 3, { nite: { level: 30 } });
    expect(atThree).toBe(changed("SHELLDER,   40,  SHELLDER,   40 ; 3", "SHELLDER,   40,  SHELLDER,   30 ; 3"));
    expect(atThree).not.toBe(atTwo);
    expect(atTwo).toContain("SHELLDER,   40,  SHELLDER,   40 ; 3");
  });

  it("edits a day species while keeping the alignment padding", () => {
    expect(patchTimeGroup(fish, 0, { day: { species: "KRABBY" } })).toBe(
      changed("db CORSOLA,    20,  STARYU,     20 ; 0", "db KRABBY,    20,  STARYU,     20 ; 0"),
    );
  });
});

describe("patchTimeGroup table validation", () => {
  it("refuses a malformed sibling row, as the reader refuses the whole table", () => {
    const bad = fish.replace("db SHELLDER,   40,  SHELLDER,   40 ; 3", "db SHELLDER,   40 ; 3");
    expect(bad).not.toBe(fish);
    expect(refusal(() => patchTimeGroup(bad, 0, { day: { level: 21 } }))).toBe("WILD_UNSUPPORTED");
  });
});

describe("patchFishGroupChance", () => {
  it("changes only the targeted fishgroup line's leading chance digits", () => {
    expect(patchFishGroupChance(fish, 1, 60)).toBe(
      changed("fishgroup 50 percent + 1, .Ocean_Old", "fishgroup 60 percent + 1, .Ocean_Old"),
    );
  });
});

describe("E18 contract", () => {
  it("treats empty and equal-value requests as no-ops", () => {
    expect(patchFishList(fish, 0, "old", [])).toBe(fish);
    expect(patchFishList(fish, 0, "old", [{ index: 0, threshold: 70 }])).toBe(fish);
    expect(patchFishList(fish, 0, "good", [{ index: 3, threshold: 100 }])).toBe(fish);
    expect(patchTimeGroup(fish, 0, {})).toBe(fish);
    expect(patchTimeGroup(fish, 0, { day: { species: "CORSOLA", level: 20 } })).toBe(fish);
    expect(patchFishGroupChance(fish, 0, 50)).toBe(fish);
  });

  it("keeps CRLF line endings", () => {
    const crlf = fish.replaceAll("\n", "\r\n");
    const after = patchFishList(crlf, 0, "old", [{ index: 0, threshold: 60 }]);
    expect(after).toBe(crlf.replace("db  70 percent + 1, MAGIKARP,   10", "db  60 percent + 1, MAGIKARP,   10"));
    expect(/[^\r]\n/.test(after)).toBe(false);
  });

  it("refuses every unsupported shape with the right code and leaves its input alone", () => {
    expect(refusal(() => patchFishList(fish, 0, "old", [{ index: 3, threshold: 50 }]))).toBe("WILD_UNSUPPORTED");
    expect(refusal(() => patchFishList(fish, 5, "old", []))).toBe("WILD_UNSUPPORTED");
    expect(refusal(() => patchFishList(fish.replace(".Shore_Old:", ".Other_Old:"), 0, "old", []))).toBe("BLOCK_NOT_FOUND");
    expect(refusal(() => patchFishList(fish.replace("FishGroups:", "GroupsFish:"), 0, "old", []))).toBe("BLOCK_NOT_FOUND");
    expect(refusal(() => patchTimeGroup(fish.replace("TimeFishGroups:", "TimeGroupsFish:"), 0, {}))).toBe("BLOCK_NOT_FOUND");
    expect(refusal(() => patchTimeGroup(fish, 9, {}))).toBe("WILD_UNSUPPORTED");
    expect(refusal(() => patchFishList(fish.replace("db  70 percent + 1, MAGIKARP,   10", "db 50 percent, MAGIKARP"), 0, "old", []))).toBe("WILD_UNSUPPORTED");
    expect(refusal(() => patchFishList(fish.replace("db 100 percent,     time_group 0", "db 100 percent, time_group 0, 5"), 0, "good", []))).toBe("WILD_UNSUPPORTED");
    expect(refusal(() => patchFishList(fish.replace("db  85 percent + 1, MAGIKARP,   10", "foo bar"), 0, "old", []))).toBe("WILD_UNSUPPORTED");
    expect(refusal(() => patchTimeGroup(fish.replace("db CORSOLA,    20,  STARYU,     20 ; 0", "db CORSOLA, 20, STARYU"), 0, {}))).toBe("WILD_UNSUPPORTED");
    expect(refusal(() => patchFishList(fish, 0, "old", [{ index: 0, threshold: -1 }]))).toBe("WILD_UNSUPPORTED");
    expect(refusal(() => patchFishList(fish, 0, "old", [{ index: 0, threshold: 1.5 }]))).toBe("WILD_UNSUPPORTED");
    expect(refusal(() => patchFishGroupChance(fish, 0, -1))).toBe("WILD_UNSUPPORTED");
    expect(refusal(() => patchFishGroupChance(fish, 0, 1.5))).toBe("WILD_UNSUPPORTED");
    expect(fish).toContain("db  70 percent + 1, MAGIKARP,   10");
  });
});

// ---------------------------------------------------------------------------
// Property test: a tiny seeded LCG drives 200 random edits. Each result must
// change at most one line, and that line only in the targeted token.
// ---------------------------------------------------------------------------

function replaceThreshold(line: string, value: number): string {
  return line.replace(/^(\s*db\s+)(\d+)/, (_match, prefix: string, digits: string) =>
    prefix + (Number(digits) === value ? digits : String(value)));
}

function replaceChance(line: string, value: number): string {
  return line.replace(/^(\s*fishgroup\s+)(\d+)/, (_match, prefix: string, digits: string) =>
    prefix + (Number(digits) === value ? digits : String(value)));
}

/** Replaces the whole trimmed token of one comma-separated argument, preserving every byte around it. */
function replaceArg(line: string, argIndex: number, value: string): string {
  const semi = line.indexOf(";");
  const code = semi === -1 ? line : line.slice(0, semi);
  const comment = semi === -1 ? "" : line.slice(semi);
  const match = /^(\s*db\s+)(.*)$/.exec(code);
  if (!match) throw new Error(`not a db line: ${line}`);
  const parts = match[2]!.split(",");
  const part = parts[argIndex]!;
  const lead = /^\s*/.exec(part)![0];
  const trail = /\s*$/.exec(part)![0];
  parts[argIndex] = lead + value + trail;
  return match[1]! + parts.join(",") + comment;
}

function argToken(line: string, argIndex: number): string {
  const semi = line.indexOf(";");
  const code = semi === -1 ? line : line.slice(0, semi);
  const match = /^(\s*db\s+)(.*)$/.exec(code);
  if (!match) throw new Error(`not a db line: ${line}`);
  return match[2]!.split(",")[argIndex]!.trim();
}

function numberSpelling(token: string, value: number): string {
  return Number(token) === value ? token : String(value);
}

function thresholdSpelling(raw: string, value: number): string {
  return raw.replace(/^\d+/, (digits) => (Number(digits) === value ? digits : String(value)));
}

it("random edits change only their targeted line and token, and read back exactly", () => {
  const parsed = parseFishGroups(fish, groups);
  const beforeLines = fish.split("\n");
  const speciesPool = ["KRABBY", "STARYU", "CORSOLA", "LAPRAS", "TENTACOOL"];
  let seed = 0x2f6e2b1;
  const random = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!;
  const int = (min: number, max: number): number => min + Math.floor(random() * (max - min + 1));

  for (let iteration = 0; iteration < 200; iteration++) {
    const expected = structuredClone(parsed);
    const groupIndex = int(0, groups.length - 1);
    const rod = pick(RODS);
    const key = rod === "old" ? "oldRod" : rod === "good" ? "goodRod" : "superRod";
    const list = expected.fishGroups[groupIndex]![key];
    let kind = int(0, 4); // 0 threshold, 1 species, 2 level, 3 time group, 4 chance
    let result: string;
    let desired: (line: string) => string;

    if (kind <= 2) {
      const rowIndex = int(0, list.length - 1);
      const record = list[rowIndex]!;
      if ((kind === 1 || kind === 2) && record.kind !== "species") kind = 0;
      if (kind === 1 && record.kind === "species") {
        const value = pick(speciesPool);
        record.species = value;
        result = patchFishList(fish, groupIndex, rod, [{ index: rowIndex, species: value }]);
        desired = (line) => replaceArg(line, 1, value);
      } else if (kind === 2 && record.kind === "species") {
        const value = int(1, 100);
        record.level = value;
        result = patchFishList(fish, groupIndex, rod, [{ index: rowIndex, level: value }]);
        desired = (line) => replaceArg(line, 2, numberSpelling(argToken(line, 2), value));
      } else {
        let value = int(0, 100);
        if (record.chance.raw.includes("+") && value === 100) value = 99; // 100 percent + 1 is refused (past the byte)
        record.chance = evalPercent(thresholdSpelling(record.chance.raw, value));
        result = patchFishList(fish, groupIndex, rod, [{ index: rowIndex, threshold: value }]);
        desired = (line) => replaceThreshold(line, value);
      }
    } else if (kind === 3) {
      const rowIndex = int(0, expected.timeFishGroups.length - 1);
      const row = expected.timeFishGroups[rowIndex]!;
      const side = int(0, 1) === 0 ? "day" : "nite";
      const argBase = side === "day" ? 0 : 2;
      if (int(0, 1) === 0) {
        const value = pick(speciesPool);
        row[side].species = value;
        result = side === "day"
          ? patchTimeGroup(fish, rowIndex, { day: { species: value } })
          : patchTimeGroup(fish, rowIndex, { nite: { species: value } });
        desired = (line) => replaceArg(line, argBase, value);
      } else {
        const value = int(1, 100);
        row[side].level = value;
        result = side === "day"
          ? patchTimeGroup(fish, rowIndex, { day: { level: value } })
          : patchTimeGroup(fish, rowIndex, { nite: { level: value } });
        desired = (line) => replaceArg(line, argBase + 1, numberSpelling(argToken(line, argBase + 1), value));
      }
    } else {
      let value = int(0, 100);
      if (expected.fishGroups[groupIndex]!.biteChance.raw.includes("+") && value === 100) value = 99;
      expected.fishGroups[groupIndex]!.biteChance = evalPercent(thresholdSpelling(expected.fishGroups[groupIndex]!.biteChance.raw, value));
      result = patchFishGroupChance(fish, groupIndex, value);
      desired = (line) => replaceChance(line, value);
    }

    const actual = parseFishGroups(result, groups);
    expect(actual).toEqual(expected);
    expect(actual.fishGroups.map((group) => [group.oldRod.length, group.goodRod.length, group.superRod.length])).toEqual(
      parsed.fishGroups.map((group) => [group.oldRod.length, group.goodRod.length, group.superRod.length]),
    );
    const afterLines = result.split("\n");
    expect(afterLines.length).toBe(beforeLines.length);
    const changedIndexes = beforeLines.flatMap((line, index) => (line === afterLines[index] ? [] : [index]));
    expect(changedIndexes.length).toBeLessThanOrEqual(1);
    if (changedIndexes.length === 1) {
      const index = changedIndexes[0]!;
      expect(afterLines[index]).toBe(desired(beforeLines[index]!));
    }
  }
});
