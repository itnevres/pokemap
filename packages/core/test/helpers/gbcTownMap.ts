// A made-up Crystal town map: a 16 x 16 PNG of 4 tiles, two palette files and two tilemaps.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { deflateSync } from "node:zlib";

/** A 2-bit grey PNG (CRCs are zero: the reader does not check them). `shade` 0 is white. */
export function greyPng(width: number, height: number, shade: (x: number, y: number) => number): Buffer {
  const stride = Math.ceil(width / 4);
  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * (1 + stride) + 1 + (x >> 2);
      raw[at] = raw[at]! | ((3 - shade(x, y)) << (6 - (x % 4) * 2));
    }
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length);
    head.write(type, 4);
    return Buffer.concat([head, data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Tile N (counted left to right, then down) has shade (N + column) % 4, and one more than that in its top row. */
export const tilesPng = (across: number, down: number): Buffer =>
  greyPng(across * 8, down * 8, (x, y) => (Math.floor(y / 8) * across + Math.floor(x / 8) + (x % 8) + (y % 8 === 0 ? 1 : 0)) % 4);

/** 360 ids and 0xFF; `at` sets ids by map position, the rest are 0. */
export function tilemap(at: Record<number, number> = {}): Buffer {
  const bin = Buffer.alloc(361);
  bin[360] = 0xff;
  for (const [pos, id] of Object.entries(at)) bin[Number(pos)] = id;
  return bin;
}

/** Six palettes; colour s of palette p is RGB p*5, s*8, 31. */
export const PAL = Array.from({ length: 6 }, (_, p) => [0, 1, 2, 3].map(s => `\tRGB ${p * 5}, ${s * 8}, 31\n`).join("")).join("");

const NAMES = ["BORDER", "EARTH", "MOUNTAIN", "CITY", "POI", "POI_MTN"];
/** Tile 0 takes palette 0, tile 1 palette 1, tile 2 palette 3, tile 3 palette 5, every later tile palette 2. */
export const PAL_MAP = [
  "\tconst_def",
  ...NAMES.map(n => `\tconst PAL_TOWNMAP_${n}`),
  "MACRO townmappals",
  "ENDM",
  "\ttownmappals BORDER, EARTH, CITY, POI_MTN, MOUNTAIN, MOUNTAIN, MOUNTAIN, MOUNTAIN",
  ...Array.from({ length: 11 }, () => `\ttownmappals ${Array(8).fill("MOUNTAIN").join(", ")}`),
  "",
].join("\n");

export const TOWN_MAP_FILES: Record<string, string | Buffer> = {
  "gfx/pokegear/johto.bin": tilemap({ 1: 1, 20: 2, 21: 3 }),
  "gfx/pokegear/kanto.bin": tilemap({ 0: 1 }),
  "gfx/pokegear/town_map.png": tilesPng(2, 2),
  "gfx/pokegear/town_map_palette_map.asm": PAL_MAP,
  "gfx/pokegear/pokegear.pal": PAL,
};

/** Writes the town-map files under `root` with `edit` applied; a null edit leaves the file out. */
export function writeTownMap(root: string, edit: Record<string, string | Buffer | null> = {}): void {
  for (const [path, content] of Object.entries({ ...TOWN_MAP_FILES, ...edit })) {
    if (content === null) continue;
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}
