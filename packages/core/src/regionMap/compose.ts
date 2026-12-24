// Composes a region-map picture from a tileset PNG + .pal + tilemap .bin (plan 15a, task 1b).
import type { RGB } from "../model/types.js";
import { readIndexedPng, type IndexedImage } from "../load/png.js";
import { readShadesPng, type ShadeImage } from "../gbc/load/png.js";

export interface Raster {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface TilemapLayout {
  kind: "text16" | "affine8";
  tilesWide: number;
  tilesHigh: number;
}

export function tilemapLayoutFor(byteLength: number): TilemapLayout | null {
  if (byteLength === 2048) return { kind: "text16", tilesWide: 32, tilesHigh: 32 };
  if (byteLength === 4096) return { kind: "affine8", tilesWide: 64, tilesHigh: 64 };
  if (byteLength === 1200) return { kind: "text16", tilesWide: 30, tilesHigh: 20 };
  return null;
}

export function derivePalBase(indices: Uint8Array, palLength: number): { palBase: number } | { error: string } {
  let min = Infinity;
  let max = -Infinity;
  for (const v of indices) {
    if (v === 0) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (max === -Infinity || max < palLength) return { palBase: 0 };
  const base = Math.floor(min / 16) * 16;
  if (max - base < palLength) return { palBase: base };
  return { error: `PNG indices ${min}..${max} do not fit a ${palLength}-colour palette at any 16-aligned base` };
}

export type ComposeResult =
  | { ok: true; raster: Raster }
  | { ok: false; code: "ART_SHAPE" | "ART_PNG_UNREADABLE" | "ART_PAL_RANGE"; message: string };

interface TileRef {
  tile: number;
  hFlip: boolean;
  vFlip: boolean;
  bank: number;
}

function tileRefAt(bin: Buffer, layout: TilemapLayout, pos: number): TileRef {
  if (layout.kind === "affine8") return { tile: bin[pos] ?? 0, hFlip: false, vFlip: false, bank: 0 };
  const v = bin.readUInt16LE(pos * 2);
  return { tile: v & 0x3ff, hFlip: (v & 0x400) !== 0, vFlip: (v & 0x800) !== 0, bank: v >> 12 };
}

export function composeTilemapArt(input: { png: Buffer; pal: RGB[]; bin: Buffer; palBase?: number }): ComposeResult {
  let img: IndexedImage;
  try {
    img = readIndexedPng(input.png);
  } catch (e) {
    return { ok: false, code: "ART_PNG_UNREADABLE", message: `PNG unreadable: ${e instanceof Error ? e.message : String(e)}` };
  }
  const layout = tilemapLayoutFor(input.bin.length);
  if (!layout) return { ok: false, code: "ART_SHAPE", message: `tilemap of ${input.bin.length} bytes has no known layout` };

  const palBase = input.palBase ?? 0;
  const fourBit = input.png[24] === 4;
  const tilesAcross = Math.floor(img.width / 8);
  const tileCount = tilesAcross * Math.floor(img.height / 8);
  const width = layout.tilesWide * 8;
  const height = layout.tilesHigh * 8;
  const data = new Uint8ClampedArray(width * height * 4);

  for (let ty = 0; ty < layout.tilesHigh; ty++) {
    for (let tx = 0; tx < layout.tilesWide; tx++) {
      const ref = tileRefAt(input.bin, layout, ty * layout.tilesWide + tx);
      if (ref.tile >= tileCount) {
        return { ok: false, code: "ART_SHAPE", message: `tile index ${ref.tile} at map position ${tx},${ty} is beyond the PNG's ${tileCount} tiles` };
      }
      const srcX = (ref.tile % tilesAcross) * 8;
      const srcY = Math.floor(ref.tile / tilesAcross) * 8;
      for (let py = 0; py < 8; py++) {
        for (let px = 0; px < 8; px++) {
          const sx = srcX + (ref.hFlip ? 7 - px : px);
          const sy = srcY + (ref.vFlip ? 7 - py : py);
          const idx = img.indices[sy * img.width + sx] ?? 0;
          let palIdx: number;
          if (idx === 0 && palBase > 0) palIdx = 0;
          else palIdx = (fourBit && layout.kind === "text16" ? ref.bank * 16 : 0) + idx - palBase;
          const colour = input.pal[palIdx];
          if (!colour) {
            return { ok: false, code: "ART_PAL_RANGE", message: `palette index ${palIdx} (PNG index ${idx}, palBase ${palBase}) is outside the ${input.pal.length}-colour palette` };
          }
          const o = ((ty * 8 + py) * width + tx * 8 + px) * 4;
          data[o] = colour.r;
          data[o + 1] = colour.g;
          data[o + 2] = colour.b;
          data[o + 3] = 255;
        }
      }
    }
  }
  return { ok: true, raster: { width, height, data } };
}

/** Crystal's colours for the town map: the palettes of 4, and the palette number of each tile id below $60. */
export interface TownMapColours {
  palettes: RGB[][];
  tilePalettes: number[];
}

/** The PNG's own four levels, shade 0 (white) to shade 3 (black). */
const GREYS: RGB[] = [255, 170, 85, 0].map(v => ({ r: v, g: v, b: v }));

/** Draws a 20 x 18 Crystal town map (360 tile ids, then 0xFF); grey when `colours` is null. */
export function composeGbcTownMap(input: { png: Buffer; bin: Buffer; colours: TownMapColours | null }): ComposeResult {
  let img: ShadeImage;
  try {
    img = readShadesPng(input.png);
  } catch (e) {
    return { ok: false, code: "ART_PNG_UNREADABLE", message: `PNG unreadable: ${e instanceof Error ? e.message : String(e)}` };
  }
  const { bin, colours } = input;
  if (bin.length !== 361 || bin[360] !== 0xff) {
    return { ok: false, code: "ART_SHAPE", message: `tilemap is not 360 tile ids and then 0xFF (${bin.length} bytes)` };
  }
  const tilesAcross = Math.floor(img.width / 8);
  const tileCount = tilesAcross * Math.floor(img.height / 8);
  const data = new Uint8ClampedArray(160 * 144 * 4);
  for (let pos = 0; pos < 360; pos++) {
    const tile = bin[pos]!;
    const tx = pos % 20;
    const ty = Math.floor(pos / 20);
    if (tile >= tileCount) {
      return { ok: false, code: "ART_SHAPE", message: `tile id ${tile} at map position ${tx},${ty} is beyond the PNG's ${tileCount} tiles` };
    }
    // The game's palette map stops at $60; ids from there up use palette 0.
    const palette = colours === null ? GREYS : colours.palettes[tile < 0x60 ? colours.tilePalettes[tile]! : 0]!;
    const srcX = (tile % tilesAcross) * 8;
    const srcY = Math.floor(tile / tilesAcross) * 8;
    for (let py = 0; py < 8; py++) {
      for (let px = 0; px < 8; px++) {
        const colour = palette[img.shades[(srcY + py) * img.width + srcX + px]!]!;
        const o = ((ty * 8 + py) * 160 + tx * 8 + px) * 4;
        data[o] = colour.r;
        data[o + 1] = colour.g;
        data[o + 2] = colour.b;
        data[o + 3] = 255;
      }
    }
  }
  return { ok: true, raster: { width: 160, height: 144, data } };
}
