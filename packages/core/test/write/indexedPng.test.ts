import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { BlockEditRefusal } from "../../src/blockEdit/types.js";
import { readIndexedPng } from "../../src/load/png.js";
import { parseJascPal } from "../../src/load/pal.js";
import { chunk, encodeIndexedPng, PNG_SIGNATURE, pngChunks } from "../../src/write/indexedPng.js";
import { encodeJascPal } from "../../src/write/pal.js";
import { hasProject, REFERENCE_ROOTS, SUBJECT_ROOT } from "../helpers/corpus.js";
import type { RGB } from "../../src/model/types.js";

const colours = (n: number): RGB[] => Array.from({ length: n }, (_, i) => ({ r: i * 3, g: 255 - i, b: i }));

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** A PNG with ancillary chunks around a split IDAT, every row using `filter`. */
function sheet(depth: 4 | 8, width: number, height: number, filter = 0) {
  const palette = colours(16);
  const indices = Uint8Array.from({ length: width * height }, (_, i) => (i * 7 + Math.floor(i / width)) % 16);
  const stride = Math.ceil((width * depth) / 8);
  const plain = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = indices[y * width + x]!;
    if (depth === 8) plain[y * stride + x] = v;
    else plain[y * stride + (x >> 1)] = plain[y * stride + (x >> 1)]! | (v << (x % 2 === 0 ? 4 : 0));
  }
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = filter;
    for (let x = 0; x < stride; x++) {
      const a = x > 0 ? plain[y * stride + x - 1]! : 0;
      const b = y > 0 ? plain[(y - 1) * stride + x]! : 0;
      const c = x > 0 && y > 0 ? plain[(y - 1) * stride + x - 1]! : 0;
      const predicted = [0, a, b, (a + b) >> 1, paeth(a, b, c)][filter]!;
      raw[y * (stride + 1) + 1 + x] = (plain[y * stride + x]! - predicted) & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = depth;
  ihdr[9] = 3;
  const data = deflateSync(raw);
  const png = Buffer.concat([
    PNG_SIGNATURE, chunk("IHDR", ihdr), chunk("gAMA", Buffer.from([0, 0, 177, 143])),
    chunk("PLTE", Buffer.from(palette.flatMap((p) => [p.r, p.g, p.b]))), chunk("tRNS", Buffer.from([0])),
    chunk("IDAT", data.subarray(0, 5)), chunk("IDAT", data.subarray(5)),
    chunk("tEXt", Buffer.from("Comment\0kept")), chunk("IEND", Buffer.alloc(0)),
  ]);
  return { png, indices, palette };
}

const others = (png: Buffer, drop: string[]) => pngChunks(png).filter((c) => !drop.includes(c.type)).map((c) => c.bytes);
const types = (png: Buffer) => pngChunks(png).map((c) => c.type);

describe("encodeIndexedPng", () => {
  for (const depth of [4, 8] as const) for (const filter of [0, 1, 2, 3, 4]) {
    it(`depth ${depth}, filter ${filter}, odd width: changes only the edited pixel`, () => {
      const { png, indices, palette } = sheet(depth, 7, 5, filter);
      expect(encodeIndexedPng(png, { indices: indices.slice(), palette: colours(16) })).toBe(png);
      const wanted = indices.slice();
      wanted[8] = (wanted[8]! + 1) % 16;
      const out = encodeIndexedPng(png, { indices: wanted, palette });
      expect(readIndexedPng(out)).toEqual({ width: 7, height: 5, indices: wanted, palette });
      expect(out[24]).toBe(depth);
      // pngChunks also checks every chunk's CRC.
      expect(types(out)).toEqual(["IHDR", "gAMA", "PLTE", "tRNS", "IDAT", "tEXt", "IEND"]);
      expect(others(out, ["IDAT"])).toEqual(others(png, ["IDAT"]));
    });
  }

  it("replaces the palette chunk only when a colour changed", () => {
    const { png, indices, palette } = sheet(4, 8, 2);
    const wanted = colours(16);
    wanted[3] = { r: 1, g: 2, b: 3 };
    const out = encodeIndexedPng(png, { indices, palette: wanted });
    expect(readIndexedPng(out)).toEqual({ width: 8, height: 2, indices, palette: wanted });
    expect(others(out, ["IDAT", "PLTE"])).toEqual(others(png, ["IDAT", "PLTE"]));
    expect(palette).not.toEqual(wanted);

    // A PLTE with a stray trailing byte survives a pixel-only edit byte for byte.
    const odd = Buffer.concat([PNG_SIGNATURE, ...pngChunks(png).map((c) =>
      c.type === "PLTE" ? chunk("PLTE", Buffer.concat([c.bytes.subarray(8, -4), Buffer.from([9])])) : c.bytes)]);
    const pixels = indices.slice();
    pixels[0] = 5;
    expect(others(encodeIndexedPng(odd, { indices: pixels, palette }), ["IDAT"])).toEqual(others(odd, ["IDAT"]));
  });

  it("refuses with BAD_VALUE", () => {
    const { png, indices, palette } = sheet(4, 7, 5);
    const bad = (source: Buffer, next: { indices: Uint8Array; palette: RGB[] }, message: RegExp) => {
      expect(() => encodeIndexedPng(source, next)).toThrow(BlockEditRefusal);
      expect(() => encodeIndexedPng(source, next)).toThrow(message);
      expect(() => encodeIndexedPng(source, next)).toThrow(expect.objectContaining({ code: "BAD_VALUE" }));
    };
    const with0 = (v: number) => indices.map((old, i) => (i === 0 ? v : old));
    bad(Buffer.from("not a png"), { indices, palette }, /PNG/);
    bad(png.subarray(0, 40), { indices, palette }, /PNG/);
    bad(png, { indices: indices.subarray(1), palette }, /expected 35 pixels/);
    bad(png, { indices, palette: colours(15) }, /expected 16 colours/);
    bad(png, { indices: with0(16), palette }, /index 16/);
    for (const key of ["r", "g", "b"]) for (const n of [-1, 256, 1.5, NaN]) {
      bad(png, { indices, palette: [{ ...palette[0]!, [key]: n }, ...palette.slice(1)] }, /0 to 255/);
    }
    const withPalette = (bytes: (c: Buffer) => Buffer[]) => Buffer.concat([PNG_SIGNATURE, ...pngChunks(png).flatMap((c) =>
      c.type === "PLTE" ? bytes(c.bytes) : [c.bytes])]);
    // 17 entries at depth 4: index 16 has an entry but does not fit the depth.
    const long = withPalette(() => [chunk("PLTE", Buffer.from(colours(17).flatMap((p) => [p.r, p.g, p.b])))]);
    bad(long, { indices: with0(16), palette: colours(17) }, /index 16/);
    const twice = withPalette((c) => [c, c]);
    bad(twice, { indices: with0(5), palette: [...palette, ...palette] }, /more than one PLTE/);

    // Depth 8 with a short palette: the index fits the depth but has no entry.
    const short = sheet(8, 4, 1);
    const trimmed = Buffer.concat([PNG_SIGNATURE, ...pngChunks(short.png).map((c) =>
      c.type === "PLTE" ? chunk("PLTE", c.bytes.subarray(8, 8 + 30)) : c.bytes)]);
    bad(trimmed, { indices: Uint8Array.from([10, 0, 0, 0]), palette: colours(10) }, /index 10/);
    // Nothing edited, but the source itself holds that index.
    bad(trimmed, readIndexedPng(trimmed), /index /);

    const corrupt = Buffer.from(png);
    corrupt[corrupt.length - 1]! ^= 1;
    bad(corrupt, { indices: with0(5), palette }, /CRC/);
  });
});

describe("corpus: re-encoding every GBA tileset", () => {
  for (const root of [SUBJECT_ROOT, ...REFERENCE_ROOTS]) {
    it.skipIf(!hasProject(root))(`${root.split("/").pop()}: identity, then exactly one change`, () => {
      // Walk the files rather than the parsed tileset list: pokeclassic has no C tileset headers.
      const dir = `${root}/data/tilesets`;
      let sheets = 0, otherSheets = 0, palettes = 0;
      for (const name of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
        // Every indexed sheet (colour type 3), whatever its name: animation frames are art too.
        const png = name.endsWith(".png") ? readFileSync(`${dir}/${name}`) : undefined;
        if (png?.[25] === 3) {
          const image = readIndexedPng(png);
          expect(encodeIndexedPng(png, image), name).toBe(png);
          const indices = image.indices.slice();
          const last = indices.length - 1;
          indices[last] = indices[last] === 0 ? 1 : 0;
          const palette = image.palette.map((c, i) => (i === 0 ? { ...c, r: c.r ^ 1 } : c));
          const out = encodeIndexedPng(png, { indices, palette });
          expect(Buffer.concat(others(out, ["IDAT", "PLTE"])).equals(Buffer.concat(others(png, ["IDAT", "PLTE"]))), name).toBe(true);
          const decoded = readIndexedPng(out);
          expect(out[24], name).toBe(png[24]);
          expect(Buffer.from(decoded.indices).equals(indices), name).toBe(true);
          expect(decoded.palette, name).toEqual(palette);
          sheets++;
          if (basename(name) !== "tiles.png") otherSheets++;
        } else if (name.endsWith(".pal")) {
          const text = readFileSync(`${dir}/${name}`, "utf8");
          const pal = parseJascPal(text);
          expect(encodeJascPal(text, pal), name).toBe(text);
          const wanted = pal.map((c, i) => (i === pal.length - 1 ? { ...c, r: c.r ^ 1 } : c));
          expect(parseJascPal(encodeJascPal(text, wanted)), name).toEqual(wanted);
          palettes++;
        }
      }
      expect(sheets).toBeGreaterThan(0);
      expect(otherSheets).toBeGreaterThan(0);
      expect(palettes).toBeGreaterThan(0);
      console.log(`${root.split("/").pop()}: ${sheets} sheets (${otherSheets} not tiles.png), ${palettes} palettes`);
    }, 120_000);
  }
});
