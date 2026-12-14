// Brief 3d review S2: the raw text of a NON-editable sign keeps GBA text escapes as backslash + letter. They are line or
// page breaks, so they must not glue their letter to the next word and hide a species name from the whole-word matcher.
import { describe, expect, it } from "vitest";
import { offTableSigns } from "@pokemap/core/signs/offTable";
import { rawSignText } from "../src/signRefresh.js";

const script = (text: string) => String.raw`Route_EventScript_Sign::
	msgbox Route_Text_Sign, MSGBOX_SIGN
	end

Route_Text_Sign:
	.string "${text}$"

Route_EventScript_Other::
	end
`;

describe("rawSignText (non-editable sign text for the off-table check)", () => {
  it("turns \\n, \\l, \\p and \\r into a space, so the next word keeps its edge", () => {
    for (const escape of ["n", "l", "p", "r"]) {
      const text = rawSignText(script("BEWARE OF\\" + escape + "PIDGEY{PLAYER}"), "Route_Text_Sign");
      expect(text, escape).toBe("BEWARE OF PIDGEY{PLAYER}$");
      expect(offTableSigns([{ scriptLabel: "S", text }], new Set(["PIDGEY"]), new Set()), escape).toEqual([{ scriptLabel: "S", species: ["PIDGEY"] }]);
    }
  });

  it("the escape glued to the name hid it before the fix (control: the matcher alone cannot see through it)", () => {
    const glued = String.raw`BEWARE OF\nPIDGEY{PLAYER}$`;
    expect(offTableSigns([{ scriptLabel: "S", text: glued }], new Set(["PIDGEY"]), new Set())).toEqual([]);
  });

  it("leaves other text alone, joins several strings, and answers '' for a missing label", () => {
    const two = String.raw`Route_Text_Sign:
	.string "ROUTE 1\n"
	.string "TRAINER TIPS{PLAYER}$"
`;
    expect(rawSignText(two, "Route_Text_Sign")).toBe("ROUTE 1  TRAINER TIPS{PLAYER}$");
    expect(rawSignText(two, "Missing")).toBe("");
    expect(rawSignText(two, null)).toBe("");
  });
});
