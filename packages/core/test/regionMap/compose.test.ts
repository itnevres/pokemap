import { describe, it, expect } from "vitest";
import { deflateSync } from "node:zlib";
import { composeTilemapArt, tilemapLayoutFor, derivePalBase } from "../../src/regionMap/compose.js";

type P = { r: number; g: number; b: number };

// ---- minimal indexed-PNG builder (colour type 3) ----
const crcTable = ((): Uint32Array => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc = (b: Buffer): number => {
  let c = 0xffffffff;
  for (const byte of b) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer): Buffer => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, c]);
};
const writePng = (width: number, height: number, depth: number, plte: Buffer, indices: Buffer): Buffer => {
  const bpp = depth === 4 ? 0.5 : 1;
  const stride = Math.ceil(width * bpp);
  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + stride)] = 0; // filter byte 0
    if (depth === 8) { for (let x = 0; x < width; x++) raw[y * (1 + stride) + 1 + x] = indices[y * width + x]!; }
    else {
      for (let x = 0; x < width; x++) {
        const at = y * (1 + stride) + 1 + Math.floor(x / 2);
        const shift = (x & 1) === 0 ? 4 : 0;
        raw[at] = (raw[at]! & ~(0xf << shift)) | ((indices[y * width + x]! & 0xf) << shift);
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = depth; ihdr[9] = 3; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("PLTE", plte), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]);
};

const pal8 = (): P[] => Array.from({ length: 8 }, (_, i) => ({ r: i * 30, g: 5, b: 250 - i * 30 }));
const pal32 = (): P[] => Array.from({ length: 32 }, (_, k) => ({ r: k * 10, g: 1, b: 2 }));
const palBuf = (pal: P[]): Buffer => Buffer.from(pal.flatMap(c => [c.r, c.g, c.b]));
const rgba = (c: P | undefined): [number, number, number, number] => c === undefined ? [0, 0, 0, 0] : [c.r, c.g, c.b, 255];
const at = (raster: { width: number; data: Uint8ClampedArray }, x: number, y: number): [number, number, number, number] => {
  const i = (y * raster.width + x) * 4;
  return [raster.data[i]!, raster.data[i + 1]!, raster.data[i + 2]!, raster.data[i + 3]!];
};

describe("compose: tilemapLayoutFor", () => {
  it("B1 layouts", () => {
    expect(tilemapLayoutFor(2048)).toEqual({ kind: "text16", tilesWide: 32, tilesHigh: 32 });
    expect(tilemapLayoutFor(4096)).toEqual({ kind: "affine8", tilesWide: 64, tilesHigh: 64 });
    expect(tilemapLayoutFor(1200)).toEqual({ kind: "text16", tilesWide: 30, tilesHigh: 20 });
    for (const n of [0, 100, 1280, 4097]) expect(tilemapLayoutFor(n)).toBeNull();
  });
});

describe("compose: text16 with flip bits", () => {
  it("B2 h-flip, v-flip, both flips", () => {
    // PNG 24x8, three 8x8 tiles side by side.
    const indices = new Uint8Array(24 * 8);
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 24; c++) indices[r * 24 + c] = c < 8 ? 0 : c < 16 ? c - 8 : r; // tile 0 all 0; tile 1 = column; tile 2 = row
    }
    const png = writePng(24, 8, 8, palBuf(pal8()), Buffer.from(indices));
    const pal = pal8();
    const bin = Buffer.alloc(2048, 0);
    // tile positions (col,row) in the 32x32 map, little-endian u16.
    const put = (tc: number, tr: number, v: number) => { bin.writeUInt16LE(v, (tr * 32 + tc) * 2); };
    put(0, 0, 0x0401); // tile 1, h-flip
    put(1, 0, 0x0801); // tile 1, v-flip
    put(0, 1, 0x0c02); // tile 2, both flips
    const res = composeTilemapArt({ png, pal, bin });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    const { raster } = res;
    expect(raster.width).toBe(256); expect(raster.height).toBe(256);
    expect(at(raster, 0, 0)).toEqual(rgba(pal[7]));
    expect(at(raster, 7, 0)).toEqual(rgba(pal[0]));
    expect(at(raster, 3, 5)).toEqual(rgba(pal[4]));
    expect(at(raster, 8, 0)).toEqual(rgba(pal[0]));
    expect(at(raster, 15, 3)).toEqual(rgba(pal[7]));
    expect(at(raster, 11, 6)).toEqual(rgba(pal[3]));
    expect(at(raster, 0, 8)).toEqual(rgba(pal[7]));
    expect(at(raster, 5, 15)).toEqual(rgba(pal[0]));
    expect(at(raster, 2, 11)).toEqual(rgba(pal[4]));
    expect(at(raster, 40, 40)).toEqual(rgba(pal[0]));
  });
});

describe("compose: affine8", () => {
  it("B3 one byte per position", () => {
    const indices = new Uint8Array(24 * 8);
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) indices[r * 24 + 8 + c] = c; // tile 1 (columns 8..15): index = column
      for (let c = 0; c < 8; c++) indices[r * 24 + 16 + c] = r; // tile 2 (columns 16..23): index = row
      // tile 0 stays 0
    }
    const png = writePng(24, 8, 8, palBuf(pal8()), Buffer.from(indices));
    const pal = pal8();
    const bin = Buffer.alloc(4096, 0);
    bin[0] = 1; bin[1] = 2; bin[64] = 1;
    const res = composeTilemapArt({ png, pal, bin });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    const { raster } = res;
    expect(raster.width).toBe(512); expect(raster.height).toBe(512);
    expect(at(raster, 0, 0)).toEqual(rgba(pal[0]));
    expect(at(raster, 7, 0)).toEqual(rgba(pal[7]));
    expect(at(raster, 5, 9)).toEqual(rgba(pal[5]));
    expect(at(raster, 8, 0)).toEqual(rgba(pal[0]));
    expect(at(raster, 8, 3)).toEqual(rgba(pal[3]));
    expect(at(raster, 9, 0)).toEqual(rgba(pal[0]));
    expect(at(raster, 9, 3)).toEqual(rgba(pal[3]));
  });
});

describe("compose: colour and index (PLTE trap)", () => {
  it("B4 colour comes from pal argument, not the PNG PLTE", () => {
    const indices = new Uint8Array(24 * 8);
    for (let i = 0; i < indices.length; i++) indices[i] = 0;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) indices[r * 24 + 8 + c] = 2; // tile 1 (columns 8..15) index 2
    const plte = Buffer.alloc(8 * 3);
    for (let i = 0; i < 8; i++) { plte[i * 3] = i; plte[i * 3 + 1] = i; plte[i * 3 + 2] = i; }
    const png = writePng(24, 8, 8, plte, Buffer.from(indices));
    // pal2[i] = {r:200+i, g:10*i, b:9}
    const pal2 = Array.from({ length: 8 }, (_, i) => ({ r: 200 + i, g: 10 * i, b: 9 }));
    const bin = Buffer.alloc(2048, 0);
    bin.writeUInt16LE(0x0001, 0); // tile 1 at map position (0,0)
    const res = composeTilemapArt({ png, pal: pal2, bin });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect(at(res.raster, 4, 4)).toEqual([202, 20, 9, 255]);
  });
});

describe("compose: derivePalBase and palette base", () => {
  it("B5 derivePalBase cases", () => {
    const u8 = (xs: number[]): Uint8Array => Uint8Array.from(xs);
    expect(derivePalBase(u8([112, 113, 114, 115, 116, 117, 118, 119]), 16)).toEqual({ palBase: 112 });
    expect(derivePalBase(u8([0, 5, 9]), 16)).toEqual({ palBase: 0 });
    expect(derivePalBase(u8([...Array.from({ length: 28 }, (_, i) => 113 + i)]), 32)).toEqual({ palBase: 112 });
    expect(derivePalBase(u8([0, 113, 140]), 32)).toEqual({ palBase: 112 });
    expect(derivePalBase(u8([0, 0]), 16)).toEqual({ palBase: 0 });
    const err = derivePalBase(u8([0, 200, 250]), 16);
    expect("error" in err).toBe(true);
    expect(derivePalBase(u8([130, 131]), 4)).toEqual({ palBase: 128 });
  });

  it("B5 compose with palBase 112; index 0 -> pal[0]", () => {
    // 24x8 PNG: tile 0 all index 0; tile 1 pixel = 112 + column.
    const indices = new Uint8Array(24 * 8);
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) indices[r * 24 + 8 + c] = 112 + c;
    const png = writePng(24, 8, 8, palBuf(pal32()), Buffer.from(indices));
    const pal = pal32();
    const bin = Buffer.alloc(2048, 0);
    bin.writeUInt16LE(0x0001, 0); // map (0,0) = tile 1; every other position = tile 0 (index 0)
    const withBase = composeTilemapArt({ png, pal, bin, palBase: 112 });
    expect(withBase.ok).toBe(true);
    if (!withBase.ok) throw new Error("unreachable");
    expect(at(withBase.raster, 0, 0)).toEqual(rgba(pal[0]));
    expect(at(withBase.raster, 5, 3)).toEqual(rgba(pal[5]));
    expect(at(withBase.raster, 7, 7)).toEqual(rgba(pal[7]));
    expect(at(withBase.raster, 100, 100)).toEqual(rgba(pal[0])); // index 0 -> pal[0]
    const without = composeTilemapArt({ png, pal, bin });
    expect(without.ok).toBe(false);
    if (without.ok) throw new Error("unreachable");
    expect(without.code).toBe("ART_PAL_RANGE");
  });
});

describe("compose: 4-bit bank", () => {
  it("B6 bank added for 4-bit PNG text16", () => {
    const indices = new Uint8Array(16 * 8);
    for (let r = 0; r < 8; r++) for (let c = 8; c < 16; c++) indices[r * 16 + c] = 3; // tile 1 index 3
    const png4 = writePng(16, 8, 4, palBuf(pal32()), Buffer.from(indices));
    const png8 = writePng(16, 8, 8, palBuf(pal32()), Buffer.from(indices));
    const pal = pal32();
    const bin = Buffer.alloc(2048, 0);
    bin.writeUInt16LE(0x1001, 0); // tile 1, bank 1
    const r4 = composeTilemapArt({ png: png4, pal, bin });
    expect(r4.ok).toBe(true);
    if (!r4.ok) throw new Error("unreachable");
    expect(at(r4.raster, 0, 0)).toEqual(rgba(pal[19])); // bank1*16 + 3
    const r8 = composeTilemapArt({ png: png8, pal, bin });
    expect(r8.ok).toBe(true);
    if (!r8.ok) throw new Error("unreachable");
    expect(at(r8.raster, 0, 0)).toEqual(rgba(pal[3])); // 8-bit ignores bank
  });
});

describe("compose: refusals", () => {
  const baseIndices = new Uint8Array(24 * 8);
  const basePng = writePng(24, 8, 8, palBuf(pal8()), Buffer.from(baseIndices));
  const basePal = pal8();

  it("B7 bin length with no layout -> ART_SHAPE", () => {
    const res = composeTilemapArt({ png: basePng, pal: basePal, bin: Buffer.alloc(100, 0) });
    expect(res.ok).toBe(false);
    expect(res.ok ? null : res.code).toBe("ART_SHAPE");
  });

  it("B7 tile index beyond the PNG -> ART_SHAPE", () => {
    const png = writePng(24, 8, 8, palBuf(pal8()), Buffer.from(baseIndices)); // 3 tiles
    const bin = Buffer.alloc(2048, 0);
    bin.writeUInt16LE(0x0005, 0); // tile 5, only 3 tiles exist
    const res = composeTilemapArt({ png, pal: basePal, bin });
    expect(res.ok).toBe(false);
    expect(res.ok ? null : res.code).toBe("ART_SHAPE");
  });

  it("B7 garbage PNG -> ART_PNG_UNREADABLE", () => {
    const res = composeTilemapArt({ png: Buffer.from("not a png"), pal: basePal, bin: Buffer.alloc(2048, 0) });
    expect(res.ok).toBe(false);
    expect(res.ok ? null : res.code).toBe("ART_PNG_UNREADABLE");
  });
});

describe("compose: mutation survivors (15-1b)", () => {
  const columns = (): Buffer => { // 24x8, tile 1 = its column, tiles 0 and 2 = index 0
    const idx = Buffer.alloc(24 * 8);
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) idx[r * 24 + 8 + c] = c;
    return idx;
  };

  it("B8 the first tile past the PNG and a tile above 255 are both ART_SHAPE", () => {
    const png = writePng(24, 8, 8, palBuf(pal8()), columns());
    for (const tile of [3, 0x100]) {
      const bin = Buffer.alloc(2048, 0);
      bin.writeUInt16LE(tile, 0);
      const res = composeTilemapArt({ png, pal: pal8(), bin });
      expect(res.ok ? null : res.code, `tile ${tile}`).toBe("ART_SHAPE");
    }
  });

  it("B9 a 30x20 tilemap advances 30 entries per row", () => {
    const bin = Buffer.alloc(1200, 0);
    bin.writeUInt16LE(1, 30 * 2); // entry 30 = column 0, row 1
    const res = composeTilemapArt({ png: writePng(24, 8, 8, palBuf(pal8()), columns()), pal: pal8(), bin });
    if (!res.ok) throw new Error(res.message);
    expect([res.raster.width, res.raster.height]).toEqual([240, 160]);
    expect(at(res.raster, 3, 8)).toEqual(rgba(pal8()[3]));
    expect(at(res.raster, 3, 0)).toEqual(rgba(pal8()[0]));
  });

  it("B10 index 0 of a 4-bit tile in bank 1 is colour 16 when palBase is 0", () => {
    const png = writePng(16, 8, 4, palBuf(pal32().slice(0, 16)), Buffer.alloc(16 * 8));
    const bin = Buffer.alloc(2048, 0);
    bin.writeUInt16LE(0x1000, 0); // tile 0, bank 1
    const res = composeTilemapArt({ png, pal: pal32(), bin });
    if (!res.ok) throw new Error(res.message);
    expect(at(res.raster, 0, 0)).toEqual(rgba(pal32()[16]));
    expect(at(res.raster, 8, 0)).toEqual(rgba(pal32()[0]));
  });

  it("B11 derivePalBase at the exact palette length", () => {
    expect(derivePalBase(Uint8Array.from([0, 16]), 16)).toEqual({ palBase: 16 }); // index 16 is one past a 16-colour palette
    expect("error" in derivePalBase(Uint8Array.from([17, 32]), 16)).toBe(true); // base 16, index 32 is one past it
  });
});
