import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTEST_FILE, ROAM_FILE, stageContest, stageRoamMap } from "../../../src/gbc/edit/misc.js";
import { WildEditError } from "../../../src/gbc/edit/wild.js";
import * as encounters from "../../../src/gbc/load/encounters.js";
import type { GbcEditSession } from "../../../src/gbc/write/save.js";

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

const mapConsts = ["ROUTE_29", "ROUTE_30", "ROUTE_31", "ROUTE_32", "ROUTE_36", "ROUTE_37", "ROUTE_38", "ROUTE_42", "ROUTE_43", "ROUTE_44", "ROUTE_46"];
const speciesList = ["CATERPIE", "WEEDLE", "METAPOD", "KAKUNA", "BUTTERFREE", "BEEDRILL", "VENONAT", "PARAS", "SCYTHER", "PINSIR", "VENOMOTH"];
const originalPercents = [20, 20, 10, 10, 5, 5, 10, 10, 5, 5];
// Moves one point from BEEDRILL to BUTTERFREE: still sums to 100, and both rows keep a one-digit percent so alignment is unchanged.
const shiftedPercents = [20, 20, 10, 10, 6, 4, 10, 10, 5, 5];

type Session = Pick<GbcEditSession, "constEdits" | "isDirty">;
let root: string;
let session: Session;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pokemap-misc-edit-"));
  for (const [file, text] of [[ROAM_FILE, roamText], [CONTEST_FILE, contestText]] as const) {
    const full = join(root, file);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
  session = { constEdits: undefined, isDirty: false };
});
afterEach(() => {
  vi.restoreAllMocks();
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

describe("roam staging", () => {
  it("stages one jump replacement", () => {
    stageRoamMap(root, session, { startMap: "ROUTE_31", jumpIndex: 2 }, "ROUTE_37", { mapConsts });
    expect(session.constEdits).toEqual([{ path: ROAM_FILE, before: roamText, after: roamText.replace("roam_map ROUTE_31, ROUTE_30, ROUTE_32, ROUTE_36", "roam_map ROUTE_31, ROUTE_30, ROUTE_32, ROUTE_37") }]);
    expect(session.isDirty).toBe(true);
  });

  it("refuses a target equal to the row's own start map", () => {
    refuses("BAD_ROAM_TARGET", () => stageRoamMap(root, session, { startMap: "ROUTE_31", jumpIndex: 0 }, "ROUTE_31", { mapConsts }));
  });

  it("refuses an unknown map and offers closest matches", () => {
    const error = refuses("UNKNOWN_MAP", () => stageRoamMap(root, session, { startMap: "ROUTE_31", jumpIndex: 0 }, "ROUTE_99", { mapConsts }));
    expect(error.closest.length).toBeGreaterThan(0);
  });

  it("removes a reversed jump edit", () => {
    stageRoamMap(root, session, { startMap: "ROUTE_31", jumpIndex: 2 }, "ROUTE_37", { mapConsts });
    expect(session.constEdits).toHaveLength(1);
    stageRoamMap(root, session, { startMap: "ROUTE_31", jumpIndex: 2 }, "ROUTE_36", { mapConsts });
    expect(session.constEdits).toEqual([]);
    expect(session.isDirty).toBe(true);
  });

  it("does not reread a file changed on disk after staging", () => {
    stageRoamMap(root, session, { startMap: "ROUTE_31", jumpIndex: 2 }, "ROUTE_37", { mapConsts });
    writeFileSync(join(root, ROAM_FILE), "changed externally");
    stageRoamMap(root, session, { startMap: "ROUTE_29", jumpIndex: 0 }, "ROUTE_31", { mapConsts });
    expect(session.constEdits).toEqual([{
      path: ROAM_FILE,
      before: roamText,
      after: roamText
        .replace("roam_map ROUTE_31, ROUTE_30, ROUTE_32, ROUTE_36", "roam_map ROUTE_31, ROUTE_30, ROUTE_32, ROUTE_37")
        .replace("roam_map ROUTE_29, ROUTE_30, ROUTE_46", "roam_map ROUTE_29, ROUTE_31, ROUTE_46"),
    }]);
    expect(readFileSync(join(root, ROAM_FILE), "utf8")).toBe("changed externally");
  });
});

describe("roam staging refusals", () => {
  it("refuses a blank-argument roam row as WILD_UNSUPPORTED naming the table and line", () => {
    writeFileSync(join(root, ROAM_FILE), roamText.replace("roam_map ROUTE_29, ROUTE_30, ROUTE_46", "roam_map ROUTE_29, , ROUTE_46"));
    const error = refuses("WILD_UNSUPPORTED", () => stageRoamMap(root, session, { startMap: "ROUTE_31", jumpIndex: 2 }, "ROUTE_37", { mapConsts }));
    expect(error.message).toMatch(/RoamMaps: line 18: /);
  });

  it("refuses GENERATED_UNREADABLE when the patched parse differs from the requested change", () => {
    const parse = encounters.parseRoamMaps;
    vi.spyOn(encounters, "parseRoamMaps").mockImplementation((text, file) => {
      const parsed = parse(text, file);
      if (text !== roamText) parsed[0]!.startMap = "UNREQUESTED_CHANGE";
      return parsed;
    });
    refuses("GENERATED_UNREADABLE", () => stageRoamMap(root, session, { startMap: "ROUTE_31", jumpIndex: 2 }, "ROUTE_37", { mapConsts }));
  });
});

describe("contest staging", () => {
  it("stages percent, species, min and max edits", () => {
    stageContest(root, session, { percents: shiftedPercents }, { speciesList });
    const percentAfter = contestText
      .replace("\tdb  5, BUTTERFREE, 12, 15", "\tdb  6, BUTTERFREE, 12, 15")
      .replace("\tdb  5, BEEDRILL,   12, 15", "\tdb  4, BEEDRILL,   12, 15");
    expect(session.constEdits).toEqual([{ path: CONTEST_FILE, before: contestText, after: percentAfter }]);

    stageContest(root, session, { rows: [{ index: 1, species: "KAKUNA", minLevel: 8, maxLevel: 19 }] }, { speciesList });
    expect(session.constEdits).toHaveLength(1);
    expect(session.constEdits![0]!.before).toBe(contestText);
    expect(session.constEdits![0]!.after).toBe(percentAfter.replace("\tdb 20, WEEDLE,      7, 18", "\tdb 20, KAKUNA,      8, 19"));
  });

  it("accepts the original percentages as a no-op and removes a prior percent edit", () => {
    stageContest(root, session, { percents: originalPercents }, { speciesList });
    expect(session.constEdits ?? []).toEqual([]);
    expect(session.isDirty).toBe(false);

    stageContest(root, session, { percents: shiftedPercents }, { speciesList });
    expect(session.constEdits).toHaveLength(1);
    stageContest(root, session, { percents: originalPercents }, { speciesList });
    expect(session.constEdits).toEqual([]);
  });

  it("refuses percentages that do not describe the ten non-catch-all rows", () => {
    const bad: [string, number[]][] = [
      ["sum 99", [...originalPercents.slice(0, 9), 4]],
      ["sum 101", [...originalPercents.slice(0, 9), 6]],
      ["negative entry", [...originalPercents.slice(0, 9), -1]],
      ["too few entries", originalPercents.slice(0, 9)],
      ["too many entries", [...originalPercents, 0, 0]],
      ["non-integer entry", [...originalPercents.slice(0, 9), 4.5]],
    ];
    for (const [, percents] of bad) refuses("BAD_RATE", () => stageContest(root, session, { percents }, { speciesList }));
  });

  it("refuses a min above max after merging with the current row", () => {
    refuses("BAD_LEVEL_RANGE", () => stageContest(root, session, { rows: [{ index: 0, minLevel: 20 }] }, { speciesList }));
  });

  it("checks min <= max against the merged row when one index is edited twice", () => {
    refuses("BAD_LEVEL_RANGE", () => stageContest(root, session, { rows: [{ index: 0, minLevel: 15 }, { index: 0, maxLevel: 10 }] }, { speciesList }));
    refuses("BAD_LEVEL_RANGE", () => stageContest(root, session, { rows: [{ index: 0, minLevel: 15, maxLevel: 20 }, { index: 0, maxLevel: 10 }] }, { speciesList }));
  });

  it("stages two edits to one index that stay in range against each other", () => {
    stageContest(root, session, { rows: [{ index: 0, minLevel: 15 }, { index: 0, maxLevel: 20 }] }, { speciesList });
    expect(encounters.parseContestMons(session.constEdits![0]!.after, "contest.asm")[0]).toMatchObject({ minLevel: 15, maxLevel: 20 });
  });

  it("validates a repeated index's species against the merged row, not the disk row", () => {
    // Edit 1 changes WEEDLE to KAKUNA. Edit 2 names WEEDLE: unchanged against the disk row, but it differs from the merged KAKUNA, so it must be a real species.
    refuses("UNKNOWN_SPECIES", () => stageContest(root, session, { rows: [{ index: 1, species: "KAKUNA" }, { index: 1, species: "WEEDLE" }] }, { speciesList: ["KAKUNA"] }));
    stageContest(root, session, { rows: [{ index: 1, species: "KAKUNA" }, { index: 1, species: "WEEDLE" }] }, { speciesList });
    expect(session.constEdits ?? []).toEqual([]);
  });

  it("refuses an unreadable contest file as GENERATED_UNREADABLE and stages nothing", () => {
    writeFileSync(join(root, CONTEST_FILE), contestText + "\tassert 1\n");
    refuses("GENERATED_UNREADABLE", () => stageContest(root, session, { rows: [{ index: 0, minLevel: 8 }] }, { speciesList }));
  });

  it("refuses GENERATED_UNREADABLE when the patched parse differs from the requested change", () => {
    const parse = encounters.parseContestMons;
    vi.spyOn(encounters, "parseContestMons").mockImplementation((text, file) => {
      const parsed = parse(text, file);
      if (text !== contestText) parsed[0]!.species = "UNREQUESTED_CHANGE";
      return parsed;
    });
    refuses("GENERATED_UNREADABLE", () => stageContest(root, session, { rows: [{ index: 0, minLevel: 8 }] }, { speciesList }));
  });

  it("drops the staged entry when a zero-padded level is changed and restored", () => {
    writeFileSync(join(root, CONTEST_FILE), contestText.replace("CATERPIE,    7, 18", "CATERPIE,   07, 18"));
    stageContest(root, session, { rows: [{ index: 0, minLevel: 8 }] }, { speciesList });
    expect(session.constEdits).toHaveLength(1);
    stageContest(root, session, { rows: [{ index: 0, minLevel: 7 }] }, { speciesList });
    expect(session.constEdits).toEqual([]);
  });

  it.each([0, 101, -1, 1.5])("refuses an out-of-range level %s", (level) => {
    refuses("BAD_LEVEL_RANGE", () => stageContest(root, session, { rows: [{ index: 0, maxLevel: level }] }, { speciesList }));
  });

  it("refuses an unknown species and offers closest matches", () => {
    const error = refuses("UNKNOWN_SPECIES", () => stageContest(root, session, { rows: [{ index: 1, species: "WOOPR" }] }, { speciesList }));
    expect(error.closest.length).toBeGreaterThan(0);
  });

  it("does not re-validate an unchanged species", () => {
    stageContest(root, session, { rows: [{ index: 1, species: "WEEDLE" }] }, { speciesList: [] });
    expect(session.constEdits ?? []).toEqual([]);
    expect(session.isDirty).toBe(false);
  });

  it("keeps two independent file replacements", () => {
    stageRoamMap(root, session, { startMap: "ROUTE_31", jumpIndex: 2 }, "ROUTE_37", { mapConsts });
    stageContest(root, session, { rows: [{ index: 0, species: "WEEDLE" }] }, { speciesList });
    expect(session.constEdits).toHaveLength(2);
    expect(session.constEdits?.map((entry) => entry.path).sort()).toEqual([CONTEST_FILE, ROAM_FILE].sort());
  });

  it("refuses without disturbing an existing staged edit", () => {
    stageContest(root, session, { rows: [{ index: 0, species: "WEEDLE" }] }, { speciesList });
    const staged = structuredClone(session);
    let caught: unknown;
    try {
      stageContest(root, session, { percents: [...originalPercents.slice(0, 9), 6] }, { speciesList });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(WildEditError);
    expect((caught as WildEditError).code).toBe("BAD_RATE");
    expect(session).toEqual(staged);
  });
});
