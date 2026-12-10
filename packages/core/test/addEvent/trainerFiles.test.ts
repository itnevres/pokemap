import { describe, expect, it } from "vitest";
import { GBA_TRAINER_FILES, GBC_TRAINER_FILES, stagedTrainerRefs } from "../../src/addEvent/trainerFiles.js";

// Hand-written text, written from the file formats (not from the code under test).
const OPP_PATH = "C:/work/game/include/constants/opponents.h";
const OTHER_PATH = "C:/work/game/include/constants/flags.h";
const L = (...lines: string[]): string => lines.join("\n") + "\n";

const OPP_BEFORE = L(
  "#define TRAINER_NONE            0",
  "#define TRAINER_BROCK_1         1",
  "#define TRAINER_MISTY_1         2",
  "",
  "#define TRAINERS_COUNT          3",
  "#define MAX_TRAINERS_COUNT      8",
);
const OPP_ONE = L(
  "#define TRAINER_NONE            0",
  "#define TRAINER_BROCK_1         1",
  "#define TRAINER_MISTY_1         2",
  "",
  "#define TRAINER_TEST_ONE        3",
  "#define TRAINERS_COUNT          4",
  "#define MAX_TRAINERS_COUNT      8",
);
const OPP_TWO = L(
  "#define TRAINER_NONE            0",
  "#define TRAINER_BROCK_1         1",
  "#define TRAINER_MISTY_1         2",
  "",
  "#define TRAINER_TEST_ONE        3",
  "#define TRAINER_TEST_TWO        4",
  "#define TRAINERS_COUNT          5",
  "#define MAX_TRAINERS_COUNT      8",
);

const GBC_BEFORE = L(
  "DEF __trainer_class__ = 0",
  "",
  "\ttrainerclass TRAINER_NONE ; 0",
  "\tconst PHONECONTACT_MOM",
  "",
  "\ttrainerclass FALKNER ; 1",
  "\tconst FALKNER1",
  "",
  "\ttrainerclass YOUNGSTER ; 2",
  "\tconst JOEY1",
  "\tconst MIKEY",
  "",
  "\ttrainerclass MYSTICALMAN ; 3",
  "\tconst EUSINE",
  "",
  "DEF NUM_TRAINER_CLASSES EQU __trainer_class__ - 1",
);
const GBC_ONE = GBC_BEFORE.replace("\tconst MIKEY\n", "\tconst MIKEY\n\tconst NEWBIE_ONE\n");
const GBC_TWO_SAME_CLASS = GBC_ONE.replace("\tconst NEWBIE_ONE\n", "\tconst NEWBIE_ONE\n\tconst NEWBIE_TWO\n");
const GBC_TWO_CLASSES = GBC_ONE.replace("\tconst FALKNER1\n", "\tconst FALKNER1\n\tconst NEWBIE_FIRST_CLASS\n");

describe("trainer file lists", () => {
  it("GBA_TRAINER_FILES is exactly opponents.h, trainers.h and trainer_parties.h", () => {
    expect([...GBA_TRAINER_FILES]).toEqual(["include/constants/opponents.h", "src/data/trainers.h", "src/data/trainer_parties.h"]);
  });
  it("GBC_TRAINER_FILES is exactly trainer_constants.asm and parties.asm, and never the read-only party_pointers.asm", () => {
    expect([...GBC_TRAINER_FILES]).toEqual(["constants/trainer_constants.asm", "data/trainers/parties.asm"]);
    expect([...GBC_TRAINER_FILES].join()).not.toContain("party_pointers");
  });
});

describe("stagedTrainerRefs gba", () => {
  it("lists a trainer define added to opponents.h, id and label both the define name", () => {
    expect(stagedTrainerRefs("gba", [{ path: OPP_PATH, before: OPP_BEFORE, after: OPP_ONE }]))
      .toEqual([{ id: "TRAINER_TEST_ONE", label: "TRAINER_TEST_ONE", copyable: { reason: expect.stringContaining("unsaved") } }]);
  });
  it("lists two staged trainers in the order their defines appear in the file", () => {
    expect(stagedTrainerRefs("gba", [{ path: OPP_PATH, before: OPP_BEFORE, after: OPP_TWO }]))
      .toEqual([{ id: "TRAINER_TEST_ONE", label: "TRAINER_TEST_ONE", copyable: { reason: expect.stringContaining("unsaved") } }, { id: "TRAINER_TEST_TWO", label: "TRAINER_TEST_TWO", copyable: { reason: expect.stringContaining("unsaved") } }]);
  });
  it("lists nothing for no edits, an unchanged opponents.h entry, or a TRAINERS_COUNT line that is not a trainer", () => {
    expect(stagedTrainerRefs("gba", [])).toEqual([]);
    expect(stagedTrainerRefs("gba", [{ path: OPP_PATH, before: OPP_BEFORE, after: OPP_BEFORE }])).toEqual([]);
    expect(stagedTrainerRefs("gba", [{ path: OPP_PATH, before: OPP_BEFORE, after: OPP_BEFORE.replace("TRAINERS_COUNT          3", "TRAINERS_COUNT          4") }])).toEqual([]);
  });
  it("does not report a define that already existed before, even when its value changed", () => {
    expect(stagedTrainerRefs("gba", [{ path: OPP_PATH, before: OPP_BEFORE, after: OPP_BEFORE.replace("TRAINER_MISTY_1         2", "TRAINER_MISTY_1         7") }])).toEqual([]);
  });
  it("only reads the opponents.h entry: a TRAINER_ define in another staged file is ignored", () => {
    const flags = { path: OTHER_PATH, before: "#define FLAG_A 1\n", after: "#define FLAG_A 1\n#define TRAINER_NOT_REAL 9\n" };
    expect(stagedTrainerRefs("gba", [flags])).toEqual([]);
    expect(stagedTrainerRefs("gba", [flags, { path: OPP_PATH, before: OPP_BEFORE, after: OPP_ONE }]))
      .toEqual([{ id: "TRAINER_TEST_ONE", label: "TRAINER_TEST_ONE", copyable: { reason: expect.stringContaining("unsaved") } }]);
  });
  it("ignores a define that is not a TRAINER_ constant (MAX_TRAINERS_COUNT, TRAINERS_COUNT)", () => {
    const after = OPP_BEFORE + "#define MAX_TRAINERS_COUNT_X 9\n";
    expect(stagedTrainerRefs("gba", [{ path: OPP_PATH, before: OPP_BEFORE, after }])).toEqual([]);
  });
});

describe("stagedTrainerRefs gbc", () => {
  const PATH = "constants/trainer_constants.asm";
  it("lists a const appended to a class as CLASS,NAME for both id and label", () => {
    expect(stagedTrainerRefs("gbc", [{ path: PATH, before: GBC_BEFORE, after: GBC_ONE }]))
      .toEqual([{ id: "YOUNGSTER,NEWBIE_ONE", label: "YOUNGSTER,NEWBIE_ONE", copyable: { reason: expect.stringContaining("unsaved") } }]);
  });
  it("lists two trainers staged in one class in file order", () => {
    expect(stagedTrainerRefs("gbc", [{ path: PATH, before: GBC_BEFORE, after: GBC_TWO_SAME_CLASS }]))
      .toEqual([{ id: "YOUNGSTER,NEWBIE_ONE", label: "YOUNGSTER,NEWBIE_ONE", copyable: { reason: expect.stringContaining("unsaved") } }, { id: "YOUNGSTER,NEWBIE_TWO", label: "YOUNGSTER,NEWBIE_TWO", copyable: { reason: expect.stringContaining("unsaved") } }]);
  });
  it("lists trainers staged in two classes, each under its own class, in class order", () => {
    expect(stagedTrainerRefs("gbc", [{ path: PATH, before: GBC_BEFORE, after: GBC_TWO_CLASSES }]))
      .toEqual([{ id: "FALKNER,NEWBIE_FIRST_CLASS", label: "FALKNER,NEWBIE_FIRST_CLASS", copyable: { reason: expect.stringContaining("unsaved") } },
        { id: "YOUNGSTER,NEWBIE_ONE", label: "YOUNGSTER,NEWBIE_ONE", copyable: { reason: expect.stringContaining("unsaved") } }]);
  });
  it("lists nothing for no edits, an unchanged entry, or only a parties.asm edit", () => {
    expect(stagedTrainerRefs("gbc", [])).toEqual([]);
    expect(stagedTrainerRefs("gbc", [{ path: PATH, before: GBC_BEFORE, after: GBC_BEFORE }])).toEqual([]);
    expect(stagedTrainerRefs("gbc", [{ path: "data/trainers/parties.asm", before: "a\n", after: "a\n\tconst NOT_A_CLASS_CONST\n" }])).toEqual([]);
  });
  it("does not list existing consts of the class, nor a new const in the TRAINER_NONE class (the options loader skips it too)", () => {
    const none = GBC_BEFORE.replace("\tconst PHONECONTACT_MOM\n", "\tconst PHONECONTACT_MOM\n\tconst PHONECONTACT_NEW\n");
    expect(stagedTrainerRefs("gbc", [{ path: PATH, before: GBC_BEFORE, after: none }])).toEqual([]);
  });
  it("matches the entry by path whether it is relative or absolute, and ignores a same-named file elsewhere", () => {
    const abs = "C:/work/game/constants/trainer_constants.asm";
    expect(stagedTrainerRefs("gbc", [{ path: abs, before: GBC_BEFORE, after: GBC_ONE }]))
      .toEqual([{ id: "YOUNGSTER,NEWBIE_ONE", label: "YOUNGSTER,NEWBIE_ONE", copyable: { reason: expect.stringContaining("unsaved") } }]);
    expect(stagedTrainerRefs("gbc", [{ path: "other/trainer_constants.asm", before: GBC_BEFORE, after: GBC_ONE }])).toEqual([]);
  });
});
