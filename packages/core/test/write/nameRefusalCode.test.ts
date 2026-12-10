import { describe, it, expect } from "vitest";
import { nameRefusalCode } from "../../src/write/save.js";
import { GBA_TRAINER_FILES } from "../../src/addEvent/trainerFiles.js";

// F11 (N7): a name that a staged trainer-file edit introduced is NAME_TAKEN; any other staged name stays LABEL_TAKEN.
describe("nameRefusalCode", () => {
  const trainer = { path: "C:/proj/include/constants/opponents.h", before: "#define TRAINER_OLD 1\n", after: "#define TRAINER_OLD 1\n#define TRAINER_NEW 2\n" };
  const other = { path: "C:/proj/data/maps/A/scripts.inc", before: "", after: "A_Label::\n\tend\n" };
  it("is NAME_TAKEN for a constant added to a trainer file", () => {
    expect(nameRefusalCode("TRAINER_NEW", [other, trainer], GBA_TRAINER_FILES)).toBe("NAME_TAKEN");
  });
  it("stays LABEL_TAKEN for a script label, for a name the trainer file already had, and without edits", () => {
    expect(nameRefusalCode("A_Label", [other, trainer], GBA_TRAINER_FILES)).toBe("LABEL_TAKEN");
    expect(nameRefusalCode("TRAINER_OLD", [trainer], GBA_TRAINER_FILES)).toBe("LABEL_TAKEN");
    expect(nameRefusalCode("TRAINER_NEW", [], GBA_TRAINER_FILES)).toBe("LABEL_TAKEN");
  });
});
