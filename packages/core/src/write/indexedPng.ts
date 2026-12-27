/**
 * Writes indexed tile sheets and town-map art by changing only what was edited,
 * and holds the PNG chunk reader and writer the GBC sheet code shares.
 * Pure: bytes in, bytes out.
 */
import { crc32, deflateSync } from "node:zlib";
import { BlockEditRefusal } from "../blockEdit/types.js";
import { readIndexedPng } from "../load/png.js";
import type { RGB } from "../model/types.js";

export const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
  return out;
}

export interface PngChunk { type: string; bytes: Buffer }

/** Validate framing before the shared decoder, which assumes IHDR's fixed offset. */
export function pngChunks(png: Buffer): PngChunk[] {
  if (!png.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error("invalid PNG signature");
  const chunks: PngChunk[] = [];
  let ended = false;
  for (let off = 8; off < png.length;) {
    if (ended || off + 12 > png.length) throw new Error("invalid PNG chunk framing");
    const length = png.readUInt32BE(off);
    const end = off + 12 + length;
    if (end > png.length) throw new Error("truncated PNG chunk");
    const type = png.toString("ascii", off + 4, off + 8);
    if (chunks.length === 0 ? type !== "IHDR" || length !== 13 : type === "IHDR") {
      throw new Error("first chunk must be the only IHDR (13 bytes)");
    }
    if (crc32(png.subarray(off + 4, end - 4)) !== png.readUInt32BE(end - 4)) throw new Error(`${type}: invalid CRC`);
    chunks.push({ type, bytes: png.subarray(off, end) });
    if (type === "IEND") {
      if (length !== 0) throw new Error("invalid IEND length");
      ended = true;
    }
    off = end;
  }
  if (!ended || !chunks.some((c) => c.type === "IDAT")) throw new Error("missing IDAT or IEND");
  return chunks;
}

const refuse = (message: string, cause?: unknown): never => {
  throw new BlockEditRefusal("BAD_VALUE", `PNG: ${message}`, { cause });
};

const sameColour = (a: RGB, b: RGB): boolean => a.r === b.r && a.g === b.g && a.b === b.b;

/**
 * `source` with these pixels and colours. Returns `source` itself when neither
 * differs. Keeps width, height and depth; every chunk other than IDAT (and PLTE
 * when a colour changed) stays byte for byte and in place.
 */
export function encodeIndexedPng(source: Buffer, next: { indices: Uint8Array; palette: RGB[] }): Buffer {
  let image: ReturnType<typeof readIndexedPng>;
  try {
    image = readIndexedPng(source);
  } catch (e) {
    return refuse((e as Error).message, e);
  }
  const { width, height } = image;
  const { indices, palette } = next;
  if (indices.length !== width * height) refuse(`expected ${width * height} pixels, got ${indices.length}`);
  if (palette.length !== image.palette.length) refuse(`expected ${image.palette.length} colours, got ${palette.length}`);
  // Before the identity return: the reader accepts indices with no palette entry.
  const depth = source[24]!;
  const limit = Math.min(palette.length, 1 << depth);
  const bad = indices.findIndex((v) => v >= limit);
  if (bad >= 0) refuse(`pixel ${bad} has index ${indices[bad]}; depth ${depth} with ${palette.length} colours allows 0-${limit - 1}`);
  const samePalette = palette.every((c, i) => sameColour(c, image.palette[i]!));
  if (samePalette && indices.every((v, i) => v === image.indices[i])) return source;

  if (palette.some((c) => [c.r, c.g, c.b].some((n) => !Number.isInteger(n) || n < 0 || n > 255))) {
    refuse("colour components must be whole numbers from 0 to 255");
  }

  let chunks: PngChunk[];
  try {
    chunks = pngChunks(source);
  } catch (e) {
    return refuse((e as Error).message, e);
  }
  // The reader joins every PLTE into one list, so a second one would be written twice.
  if (chunks.filter((c) => c.type === "PLTE").length > 1) refuse("more than one PLTE chunk");

  // Filter 0 on every row; at depth 4 the left pixel is the high half of the byte.
  const stride = Math.ceil((width * depth) / 8);
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const row = y * (stride + 1) + 1;
    const value = indices[y * width + x]!;
    if (depth === 8) raw[row + x] = value;
    else raw[row + (x >> 1)] = raw[row + (x >> 1)]! | (value << (x % 2 === 0 ? 4 : 0));
  }

  const idat = chunk("IDAT", deflateSync(raw));
  let replaced = false;
  const output: Buffer[] = [PNG_SIGNATURE];
  for (const c of chunks) {
    if (c.type === "IDAT") {
      if (!replaced) output.push(idat);
      replaced = true;
    } else if (c.type === "PLTE" && !samePalette) {
      output.push(chunk("PLTE", Buffer.from(palette.flatMap((p) => [p.r, p.g, p.b]))));
    } else output.push(c.bytes);
  }
  return Buffer.concat(output);
}
