import { describe, expect, it } from "vitest";
import { BlockEditRefusal } from "../../src/blockEdit/types.js";
import { encodeJascPal } from "../../src/write/pal.js";
import { parseJascPal } from "../../src/load/pal.js";

const file = (eol: string, count: number, end = eol): string =>
  ["JASC-PAL", "0100", String(count), ...Array.from({ length: count }, (_, i) => `${i} ${i * 2} ${i * 3}`)].join(eol) + end;

describe("encodeJascPal", () => {
  const cases = [
    ["CRLF", file("\r\n", 16)],
    ["LF", file("\n", 16)],
    ["no final newline", file("\r\n", 16, "")],
    ["10 colours", file("\r\n", 10)],
  ] as const;

  for (const [name, source] of cases) {
    it(`${name}: only the changed lines differ`, () => {
      const colours = parseJascPal(source);
      expect(encodeJascPal(source, colours)).toBe(source);
      const wanted = colours.slice();
      wanted[1] = { r: 255, g: 1, b: 7 };
      wanted[wanted.length - 1] = { r: 3, g: 4, b: 5 };
      const last = colours.length - 1;
      expect(encodeJascPal(source, wanted)).toBe(
        source.replace("1 2 3", "255 1 7").replace(`${last} ${last * 2} ${last * 3}`, "3 4 5"),
      );
    });
  }

  it("refuses with BAD_VALUE", () => {
    const source = file("\r\n", 10);
    const colours = parseJascPal(source);
    const bad = (text: string, next: typeof colours) => {
      expect(() => encodeJascPal(text, next)).toThrow(BlockEditRefusal);
      expect(() => encodeJascPal(text, next)).toThrow(expect.objectContaining({ code: "BAD_VALUE" }));
    };
    bad(source, colours.slice(1));
    bad(source, [...colours, colours[0]!]);
    for (const r of [-1, 256, 1.5, NaN]) bad(source, [{ r, g: 0, b: 0 }, ...colours.slice(1)]);
    bad("not a palette", colours);
  });
});
