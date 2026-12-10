import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseContestMons, parseRoamMaps } from "../../../src/gbc/load/encounters.js";
import { patchContestRow, patchRoamMap } from "../../../src/gbc/write/miscWildPatch.js";
import { WildPatchError } from "../../../src/gbc/write/wildPatch.js";
import { GBC_SUBJECT_ROOT, itWithGbcCorpus } from "../helpers/corpus.js";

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

const roamAfter = `; Maps that roaming monsters can be on, and possible maps they can jump to.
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
	roam_map ROUTE_31, ROUTE_30, ROUTE_32, ROUTE_37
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

const contestPercentAfter = `ContestMons:
	;   %, species,   min, max
	db 20, CATERPIE,    7, 18
	db 20, WEEDLE,      7, 18
	db 10, METAPOD,     9, 18
	db 10, KAKUNA,      9, 18
	db  6, BUTTERFREE, 12, 15
	db  5, BEEDRILL,   12, 15
	db 10, VENONAT,    10, 16
	db 10, PARAS,      10, 17
	db  5, SCYTHER,    13, 14
	db  5, PINSIR,     13, 14
	db -1, VENOMOTH,   30, 40
`;

const contestSpeciesAfter = `ContestMons:
	;   %, species,   min, max
	db 20, CATERPIE,    7, 18
	db 20, KAKUNA,      7, 18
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

const contestMinAfter = `ContestMons:
	;   %, species,   min, max
	db 20, CATERPIE,    8, 18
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

const contestLastAfter = `ContestMons:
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
	db -1, BEEDRILL,   31, 41
`;

function refusal(run: () => unknown, code: string): void {
  try {
    run();
    expect.fail("Expected a refusal");
  } catch (error) {
    expect(error).toBeInstanceOf(WildPatchError);
    expect((error as WildPatchError).code).toBe(code);
  }
}

function changedLines(before: string, after: string): number[] {
  const a = before.split("\n");
  const b = after.split("\n");
  expect(b).toHaveLength(a.length);
  return a.flatMap((line, index) => line === b[index] ? [] : [index]);
}

describe("patchRoamMap", () => {
  it("replaces only the selected jump on the matching row", () => {
    const after = patchRoamMap(roamText, "ROUTE_31", 2, "ROUTE_37");
    expect(after).toBe(roamAfter);
    expect(changedLines(roamText, after)).toEqual([19]);
    // The header comment, macro definition and list_start are untouchable.
    expect(after.split("\n").slice(0, 17)).toEqual(roamText.split("\n").slice(0, 17));
    // Start map and jump count do not change.
    const beforeRow = roamText.split("\n")[19]!;
    const afterRow = after.split("\n")[19]!;
    expect(afterRow.split(",")).toHaveLength(beforeRow.split(",").length);
    expect(afterRow.split(",")[0]).toBe(beforeRow.split(",")[0]);
  });

  it("matches the start map by equality, not as a prefix", () => {
    refusal(() => patchRoamMap(roamText, "ROUTE_3", 0, "ROUTE_44"), "BLOCK_NOT_FOUND");
    refusal(() => patchRoamMap(roamText, "ROUTE_29_EXTRA", 0, "ROUTE_44"), "BLOCK_NOT_FOUND");
    expect(patchRoamMap(roamText, "ROUTE_30", 0, "ROUTE_44")).toBe(
      roamText.replace("roam_map ROUTE_30, ROUTE_29, ROUTE_31", "roam_map ROUTE_30, ROUTE_44, ROUTE_31"),
    );
  });

  it("refuses a start map that is not found, duplicates, and bad jump indices", () => {
    refusal(() => patchRoamMap(roamText, "MISSING", 0, "ROUTE_44"), "BLOCK_NOT_FOUND");
    refusal(() => patchRoamMap(roamText + "\troam_map ROUTE_29, ROUTE_30\n", "ROUTE_29", 0, "ROUTE_31"), "WILD_UNSUPPORTED");
    refusal(() => patchRoamMap(roamText, "ROUTE_39", 1, "ROUTE_31"), "WILD_UNSUPPORTED");
    refusal(() => patchRoamMap(roamText, "ROUTE_31", -1, "ROUTE_31"), "WILD_UNSUPPORTED");
    refusal(() => patchRoamMap(roamText + "\troam_map ROUTE_50\n", "ROUTE_50", 0, "ROUTE_31"), "WILD_UNSUPPORTED");
  });

  it("returns the input itself for a no-op jump", () => {
    expect(patchRoamMap(roamText, "ROUTE_31", 2, "ROUTE_36")).toBe(roamText);
  });

  it("refuses a blank argument anywhere in the file as WILD_UNSUPPORTED naming the table and line", () => {
    const blank = roamText.replace("roam_map ROUTE_29, ROUTE_30, ROUTE_46", "roam_map ROUTE_29, , ROUTE_46");
    refusal(() => patchRoamMap(blank, "ROUTE_31", 2, "ROUTE_37"), "WILD_UNSUPPORTED");
    expect(() => patchRoamMap(blank, "ROUTE_31", 2, "ROUTE_37")).toThrow(/RoamMaps: line 18: /);
  });

  it("refuses a non-identifier row argument and a non-identifier replacement map", () => {
    const expression = roamText.replace("roam_map ROUTE_29, ROUTE_30, ROUTE_46", "roam_map ROUTE_29, ROUTE_30 + 1, ROUTE_46");
    refusal(() => patchRoamMap(expression, "ROUTE_29", 1, "ROUTE_37"), "WILD_UNSUPPORTED");
    refusal(() => patchRoamMap(roamText, "ROUTE_31", 2, "9BAD"), "WILD_UNSUPPORTED");
    refusal(() => patchRoamMap(roamText, "ROUTE_31", 2, "ROUTE 37"), "WILD_UNSUPPORTED");
  });

  it("preserves CRLF line endings", () => {
    const crlf = roamText.replaceAll("\n", "\r\n");
    const after = patchRoamMap(crlf, "ROUTE_31", 2, "ROUTE_37");
    expect(after).toBe(roamAfter.replaceAll("\n", "\r\n"));
    expect(after.replaceAll("\r\n", "")).not.toContain("\n");
    expect(patchRoamMap(crlf, "ROUTE_31", 2, "ROUTE_36")).toBe(crlf);
  });
});

describe("patchContestRow", () => {
  it("edits only the named token and keeps alignment padding", () => {
    expect(patchContestRow(contestText, 4, { percent: 6 })).toBe(contestPercentAfter);
    expect(patchContestRow(contestText, 1, { species: "KAKUNA" })).toBe(contestSpeciesAfter);
    expect(patchContestRow(contestText, 0, { minLevel: 8 })).toBe(contestMinAfter);
    expect(patchContestRow(contestText, 10, { species: "BEEDRILL", minLevel: 31, maxLevel: 41 })).toBe(contestLastAfter);
  });

  it("never overwrites the catch-all -1 percent", () => {
    refusal(() => patchContestRow(contestText, 10, { percent: 5 }), "WILD_UNSUPPORTED");
  });

  it("refuses out-of-range, malformed, and non -1 last rows", () => {
    refusal(() => patchContestRow(contestText, 11, { species: "PINSIR" }), "WILD_UNSUPPORTED");
    refusal(() => patchContestRow(contestText.replace("\tdb 20, WEEDLE,      7, 18", "\tdb 20, WEEDLE,      7"), 0, { percent: 21 }), "WILD_UNSUPPORTED");
    refusal(() => patchContestRow(contestText.replace("\tdb -1, VENOMOTH,   30, 40", "\tdb  5, VENOMOTH,   30, 40"), 0, { percent: 21 }), "WILD_UNSUPPORTED");
    refusal(() => patchContestRow("NotContestMons:\n\tdb 20, CATERPIE, 7, 18\n", 0, { percent: 21 }), "BLOCK_NOT_FOUND");
  });

  it("refuses a non-db code line inside the table, naming the table and absolute line", () => {
    for (const extra of ["\tassert 1", "\tdw 0", "\tlist_start ContestMons", "\ttable_width 4"]) {
      const text = contestText.replace("\tdb 20, CATERPIE,    7, 18\n", `\tdb 20, CATERPIE,    7, 18\n${extra}\n`);
      refusal(() => patchContestRow(text, 0, { minLevel: 8 }), "WILD_UNSUPPORTED");
      expect(() => patchContestRow(text, 0, { minLevel: 8 })).toThrow(/ContestMons: line 4: expected a "db" row/);
    }
    // Blank and comment-only lines between rows stay fine.
    const fine = contestText.replace("\tdb 20, CATERPIE,    7, 18\n", "\tdb 20, CATERPIE,    7, 18\n\n\t; note\n");
    expect(patchContestRow(fine, 0, { minLevel: 8 })).toBe(fine.replace("CATERPIE,    7,", "CATERPIE,    8,"));
  });

  it("refuses a blank db argument as WILD_UNSUPPORTED", () => {
    const text = contestText.replace("\tdb 20, WEEDLE,      7, 18", "\tdb 20, , 7, 18");
    refusal(() => patchContestRow(text, 0, { minLevel: 8 }), "WILD_UNSUPPORTED");
    expect(() => patchContestRow(text, 0, { minLevel: 8 })).toThrow(/ContestMons: line 4: /);
  });

  it("bounds the section like the reader, so a stacked alias label still finds the rows", () => {
    const stacked = "ContestMons:\nContestMonsAlias:\n\tdb 20, CATERPIE,    7, 18\n\tdb -1, WEEDLE,      7, 18\n";
    expect(patchContestRow(stacked, 0, { minLevel: 8 })).toBe(stacked.replace("CATERPIE,    7,", "CATERPIE,    8,"));
    expect(patchContestRow(stacked, 1, { maxLevel: 19 })).toBe(stacked.replace("WEEDLE,      7, 18", "WEEDLE,      7, 19"));
    expect(parseContestMons(stacked, "contest.asm")).toHaveLength(2);
  });

  it("refuses a negative percent on a row that is not the last", () => {
    const text = contestText.replace("\tdb 20, WEEDLE,      7, 18", "\tdb -1, WEEDLE,      7, 18");
    refusal(() => patchContestRow(text, 0, { minLevel: 8 }), "WILD_UNSUPPORTED");
    expect(() => patchContestRow(text, 0, { minLevel: 8 })).toThrow(/ContestMons: line 4: only the last row/);
  });

  it("preserves CRLF and the final-newline state", () => {
    const crlf = contestText.replaceAll("\n", "\r\n");
    const crlfAfter = patchContestRow(crlf, 4, { percent: 6 });
    expect(crlfAfter).toBe(contestPercentAfter.replaceAll("\n", "\r\n"));
    expect(crlfAfter.replaceAll("\r\n", "")).not.toContain("\n");

    const noNewline = contestText.slice(0, -1);
    const noNewlineAfter = patchContestRow(noNewline, 4, { percent: 6 });
    expect(noNewlineAfter.endsWith("\n")).toBe(false);
    expect(noNewlineAfter).toBe(contestPercentAfter.slice(0, -1));
  });

  it("returns the input itself for no-op requests", () => {
    expect(patchContestRow(contestText, 4, { percent: 5 })).toBe(contestText);
    expect(patchContestRow(contestText, 0, { species: "CATERPIE", minLevel: 7, maxLevel: 18 })).toBe(contestText);
    expect(patchContestRow(contestText, 10, { species: "VENOMOTH", minLevel: 30, maxLevel: 40 })).toBe(contestText);
  });
});

describe("seeded property edits", () => {
  it("200 random edits change only the targeted token and parse back as requested", () => {
    let seed = 0x3b2026;
    const random = (limit: number): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed >>> 8) % limit;
    };
    const maps = ["ROUTE_29", "ROUTE_30", "ROUTE_31", "ROUTE_36", "ROUTE_37", "ROUTE_38", "ROUTE_39", "ROUTE_42", "ROUTE_43", "ROUTE_44", "ROUTE_46"];
    const species = ["CATERPIE", "WEEDLE", "METAPOD", "KAKUNA", "BUTTERFREE", "BEEDRILL", "VENONAT", "PARAS", "SCYTHER", "PINSIR", "VENOMOTH"];
    const roam = parseRoamMaps(roamText, "roam.asm");
    const contest = parseContestMons(contestText, "contest.asm");

    for (let iteration = 0; iteration < 200; iteration++) {
      if (iteration % 2 === 0) {
        const rowIndex = random(roam.length);
        const row = roam[rowIndex]!;
        const jumpIndex = random(row.jumps.length);
        const choices = maps.filter((map) => map !== row.jumps[jumpIndex]);
        const mapId = choices[random(choices.length)]!;
        const after = patchRoamMap(roamText, row.startMap, jumpIndex, mapId);
        expect(changedLines(roamText, after)).toEqual([row.lineIndex]);
        const expected = parseRoamMaps(roamText, "roam.asm");
        expected[rowIndex]!.jumps[jumpIndex] = mapId;
        expect(expected).toHaveLength(roam.length);
        expect(parseRoamMaps(after, "roam.asm")).toEqual(expected);
      } else {
        const rowIndex = random(contest.length);
        const row = contest[rowIndex]!;
        const isLast = rowIndex === contest.length - 1;
        const fields = isLast ? ["species", "minLevel", "maxLevel"] : ["percent", "species", "minLevel", "maxLevel"];
        const field = fields[random(fields.length)]!;
        const request: { percent?: number; species?: string; minLevel?: number; maxLevel?: number } = {};
        if (field === "species") {
          const choices = species.filter((name) => name !== row.species);
          request.species = choices[random(choices.length)]!;
        } else if (field === "percent") {
          request.percent = (row.percent + 1) % 101;
        } else if (field === "minLevel") {
          request.minLevel = row.minLevel === 100 ? 1 : row.minLevel + 1;
        } else {
          request.maxLevel = row.maxLevel === 100 ? 1 : row.maxLevel + 1;
        }
        const after = patchContestRow(contestText, rowIndex, request);
        expect(changedLines(contestText, after)).toEqual([row.lineIndex]);
        const expected = parseContestMons(contestText, "contest.asm");
        expect(expected).toHaveLength(contest.length);
        if (request.percent !== undefined) expected[rowIndex]!.percent = request.percent;
        if (request.species !== undefined) expected[rowIndex]!.species = request.species;
        if (request.minLevel !== undefined) expected[rowIndex]!.minLevel = request.minLevel;
        if (request.maxLevel !== undefined) expected[rowIndex]!.maxLevel = request.maxLevel;
        expect(parseContestMons(after, "contest.asm")).toEqual(expected);
      }
    }
  });
});

// `subjectSnapshot().gbc` carries only constants/ maps/ home/, never data/, so the real files are read from the corpus subject root.
itWithGbcCorpus("every subject roam jump and contest field no-ops and restores byte-for-byte", () => {
  const roamPath = join(GBC_SUBJECT_ROOT, "data/wild/roammon_maps.asm");
  const contestPath = join(GBC_SUBJECT_ROOT, "data/wild/bug_contest_mons.asm");
  const roamTextReal = readFileSync(roamPath, "utf8");
  const contestTextReal = readFileSync(contestPath, "utf8");

  for (const row of parseRoamMaps(roamTextReal)) {
    for (let jumpIndex = 0; jumpIndex < row.jumps.length; jumpIndex++) {
      const current = row.jumps[jumpIndex]!;
      expect(patchRoamMap(roamTextReal, row.startMap, jumpIndex, current)).toBe(roamTextReal);
      const temporary = current === "ROUTE_1" ? "ROUTE_2" : "ROUTE_1";
      const changed = patchRoamMap(roamTextReal, row.startMap, jumpIndex, temporary);
      expect(patchRoamMap(changed, row.startMap, jumpIndex, current)).toBe(roamTextReal);
    }
  }

  for (const row of parseContestMons(contestTextReal)) {
    expect(patchContestRow(contestTextReal, row.index, { species: row.species, minLevel: row.minLevel, maxLevel: row.maxLevel })).toBe(contestTextReal);
    const otherSpecies = row.species === "CATERPIE" ? "WEEDLE" : "CATERPIE";
    const changed = patchContestRow(contestTextReal, row.index, { species: otherSpecies });
    expect(patchContestRow(changed, row.index, { species: row.species })).toBe(contestTextReal);
    if (row.percent !== -1) {
      expect(patchContestRow(contestTextReal, row.index, { percent: row.percent })).toBe(contestTextReal);
      const otherPercent = row.percent === 100 ? 0 : row.percent + 1;
      const percentChanged = patchContestRow(contestTextReal, row.index, { percent: otherPercent });
      expect(patchContestRow(percentChanged, row.index, { percent: row.percent })).toBe(contestTextReal);
    }
    const otherLevel = row.minLevel === 100 ? 99 : row.minLevel + 1;
    const levelChanged = patchContestRow(contestTextReal, row.index, { minLevel: otherLevel });
    expect(patchContestRow(levelChanged, row.index, { minLevel: row.minLevel })).toBe(contestTextReal);
    const otherMax = row.maxLevel === 100 ? 99 : row.maxLevel + 1;
    const maxChanged = patchContestRow(contestTextReal, row.index, { maxLevel: otherMax });
    expect(patchContestRow(maxChanged, row.index, { maxLevel: row.maxLevel })).toBe(contestTextReal);
  }
});
