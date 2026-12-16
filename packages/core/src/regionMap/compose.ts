import type { RGB } from "../model/types.js";
import { inflateSync } from "node:zlib";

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
  const nonZero = Array.from(indices).filter(v => v !== 0);
  if (nonZero.length === 0) return { palBase: 0 };

  const min = Math.min(...nonZero);
  const max = Math.max(...nonZero);

  if (max < palLength) return { palBase: 0 };

  const base = Math.floor(min / 16) * 16;
  if (max - base < palLength) return { palBase: base };

  return { error: "palette base derivation failed" };
}

export type ComposeResult = { ok: true; raster: Raster } | { ok: false; code: "ART_SHAPE" | "ART_PNG_UNREADABLE" | "ART_PAL_RANGE"; message: string };

interface ParsedPng {
  width: number;
  height: number;
  indices: Uint8Array;
  depth: number;
}

function readIndexedPngInternal(buf: Buffer): ParsedPng {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");

  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const depth = buf[24]!;
  const colourType = buf[25]!;
  const interlace = buf[28]!;

  if (colourType !== 3) throw new Error(`unsupported PNG colour type ${colourType}`);
  if (interlace !== 0) throw new Error("interlaced PNGs are not supported");
  if (depth !== 4 && depth !== 8) throw new Error(`unsupported PNG bit depth ${depth}`);

  const idat: Buffer[] = [];
  for (let off = 8; off + 8 <= buf.length; ) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    off += 12 + len;
  }

  const raw = inflateSync(Buffer.concat(idat));
  const bytesPerRow = Math.ceil((width * depth) / 8);

  if (raw.length !== (bytesPerRow + 1) * height) {
    throw new Error("truncated IDAT");
  }

  const unfiltered = Buffer.alloc(bytesPerRow * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (bytesPerRow + 1)]!;
    const src = raw.subarray(y * (bytesPerRow + 1) + 1, (y + 1) * (bytesPerRow + 1));
    const dst = unfiltered.subarray(y * bytesPerRow, (y + 1) * bytesPerRow);
    const prev = y === 0 ? null : unfiltered.subarray((y - 1) * bytesPerRow, y * bytesPerRow);
    for (let x = 0; x < bytesPerRow; x++) {
      const a = x >= 1 ? dst[x - 1]! : 0;
      const b = prev ? prev[x]! : 0;
      const c = prev && x >= 1 ? prev[x - 1]! : 0;
      const v = src[x]!;
      dst[x] =
        filter === 0 ? v :
        filter === 1 ? (v + a) & 0xff :
        filter === 2 ? (v + b) & 0xff :
        filter === 3 ? (v + ((a + b) >> 1)) & 0xff :
        filter === 4 ? (v + paeth(a, b, c)) & 0xff :
        (() => { throw new Error(`unknown PNG filter ${filter} on row ${y}`); })();
    }
  }

  const indices = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (depth === 8) indices[y * width + x] = unfiltered[y * bytesPerRow + x]!;
      else {
        const byte = unfiltered[y * bytesPerRow + (x >> 1)]!;
        indices[y * width + x] = (x & 1) === 0 ? byte >> 4 : byte & 0x0f;
      }
    }
  }

  return { width, height, indices, depth };
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function getTileFromPng(png: ParsedPng, tileIndex: number): Uint8Array | null {
  const tilesPerRow = Math.floor(png.width / 8);
  const tileCol = tileIndex % tilesPerRow;
  const tileRow = Math.floor(tileIndex / tilesPerRow);
  const totalTiles = tilesPerRow * Math.floor(png.height / 8);
  if (tileIndex >= totalTiles) return null;

  const tile = new Uint8Array(64);
  for (let ty = 0; ty < 8; ty++) {
    for (let tx = 0; tx < 8; tx++) {
      const px = tileCol * 8 + tx;
      const py = tileRow * 8 + ty;
      if (px < png.width && py < png.height) {
        tile[ty * 8 + tx] = png.indices[py * png.width + px]!;
      }
    }
  }
  return tile;
}

function flipTile(tile: Uint8Array, hFlip: boolean, vFlip: boolean): Uint8Array {
  const result = new Uint8Array(64);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const srcX = hFlip ? 7 - x : x;
      const srcY = vFlip ? 7 - y : y;
      result[y * 8 + x] = tile[srcY * 8 + srcX]!;
    }
  }
  return result;
}

export function composeTilemapArt(input: { png: Buffer; pal: RGB[]; bin: Buffer; palBase?: number }): ComposeResult {
  let png: ParsedPng;
  try {
    png = readIndexedPngInternal(input.png);
  } catch {
    return { ok: false, code: "ART_PNG_UNREADABLE", message: "PNG unreadable" };
  }

  const layout = tilemapLayoutFor(input.bin.length);
  if (!layout) {
    return { ok: false, code: "ART_SHAPE", message: `bin length ${input.bin.length} has no layout` };
  }

  const { tilesWide, tilesHigh } = layout;
  const rasterWidth = tilesWide * 8;
  const rasterHeight = tilesHigh * 8;
  const raster = new Uint8ClampedArray(rasterWidth * rasterHeight * 4);

  const palBase = input.palBase ?? 0;

  for (let ty = 0; ty < tilesHigh; ty++) {
    for (let tx = 0; tx < tilesWide; tx++) {
      const mapIndex = ty * tilesWide + tx;
      const binOffset = layout.kind === "text16" ? mapIndex * 2 : mapIndex;
      let tileIndex: number;
      let hFlip = false;
      let vFlip = false;
      let paletteBank = 0;

      if (layout.kind === "text16") {
        if (binOffset + 1 >= input.bin.length) continue;
        const val = input.bin.readUInt16LE(binOffset);
        tileIndex = val & 0x3ff;
        hFlip = (val & 0x400) !== 0;
        vFlip = (val & 0x800) !== 0;
        paletteBank = (val >> 12) & 0xf;
      } else {
        if (binOffset >= input.bin.length) continue;
        tileIndex = input.bin[binOffset]!;
      }

      const tile = getTileFromPng(png, tileIndex);
      if (!tile) {
        return { ok: false, code: "ART_SHAPE", message: `tile index ${tileIndex} beyond PNG tile count` };
      }

      const finalTile = flipTile(tile, hFlip, vFlip);

      for (let py = 0; py < 8; py++) {
        for (let px = 0; px < 8; px++) {
          const index = finalTile[py * 8 + px]!;
          let palIndex: number;

          if (index === 0 && palBase > 0) {
            palIndex = 0;
          } else {
            if (png.depth === 4 && layout.kind === "text16") {
              palIndex = paletteBank * 16 + index - palBase;
            } else {
              palIndex = index - palBase;
            }
          }

          if (palIndex < 0 || palIndex >= input.pal.length) {
            return { ok: false, code: "ART_PAL_RANGE", message: `palette index ${palIndex} out of range (palBase=${palBase}, palLength=${input.pal.length})` };
          }

          const color = input.pal[palIndex]!;
          const rasterX = tx * 8 + px;
          const rasterY = ty * 8 + py;
          const rasterOffset = (rasterY * rasterWidth + rasterX) * 4;
          raster[rasterOffset] = color.r;
          raster[rasterOffset + 1] = color.g;
          raster[rasterOffset + 2] = color.b;
          raster[rasterOffset + 3] = 255;
        }
      }
    }
  }

  return { ok: true, raster: { width: rasterWidth, height: rasterHeight, data: raster } };
}