import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadGbaRegionMap, renderGbaRegionMapPage } from "../../src/load/regionMap.js";
import type { RGB } from "../../src/model/types.js";
import { composeTilemapArt } from "../../src/regionMap/compose.js";
import type { FileSource, RegionMapPage, RegionMapSource } from "../../src/regionMap/types.js";
const isFile = (s: RegionMapSource | FileSource): s is FileSource => "items" in s;

const made: string[] = [];
afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function tree(files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), "pokemap-15a-1b-"));
  made.push(root);
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, ...path.split("/"));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root.replace(/\\/g, "/");
}

const sha256 = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");

// ---- art for Project A (24x8 PNG, tile 1 = index c; matches compose.test B2 tile layout) ----
const pal8 = (): RGB[] => Array.from({ length: 8 }, (_, i) => ({ r: i * 30, g: 5, b: 250 - i * 30 }));
const crcTable = ((): Uint32Array => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
const crc = (b: Buffer): number => { let c = 0xffffffff; for (const byte of b) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type: string, data: Buffer): Buffer => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type, "ascii"), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(body)); return Buffer.concat([len, body, c]); };
const writePng = (width: number, height: number, depth: number, plte: Buffer, indices: Buffer): Buffer => {
  const bpp = depth === 4 ? 0.5 : 1;
  const stride = Math.ceil(width * bpp);
  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + stride)] = 0;
    for (let x = 0; x < width; x++) raw[y * (1 + stride) + 1 + x] = indices[y * width + x]!;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = depth; ihdr[9] = 3; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("PLTE", plte), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
};

const artPng = () => {
  const indices = new Uint8Array(24 * 8);
  for (let r = 0; r < 8; r++) for (let c = 0; c < 24; c++) indices[r * 24 + c] = c < 8 ? 0 : c < 16 ? c - 8 : c - 16;
  return writePng(24, 8, 8, palBuf(pal8()), Buffer.from(indices));
};
const palBuf = (pal: RGB[]): Buffer => Buffer.from(pal.flatMap(c => [c.r, c.g, c.b]));
const palText = (pal: RGB[]): string => `JASC-PAL\r\n0100\r\n${pal.length}\r\n` + pal.map(c => `${c.r} ${c.g} ${c.b}`).join("\r\n") + "\r\n";

const png4bit = (width: number, height: number, byte: number): Buffer => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 4; ihdr[9] = 3;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width / 2, byte)]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("PLTE", palBuf(pal8())), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
};

// 32x32 text map, all tile 0 except map position (0,0) = tile 1 (little-endian u16 0x0001).
const mainBin = (): Buffer => { const b = Buffer.alloc(2048, 0); b.writeUInt16LE(1, 0); return b; };

const projA = () => tree({
  "src/region_map.c":
    `#define MAP_WIDTH 4\n` +
    `#define MAP_HEIGHT 3\n` +
    `#define MAPCURSOR_X_MIN 1\n` +
    `#define MAPCURSOR_Y_MIN 2\n` +
    `#include "data/region_map/region_map_layout.h"\n` +
    `#include "data/region_map/region_map_layout_alt.h"\n` +
    `static const u16 sRegionMapBg_Pal[] = INCBIN_U16("graphics/pokenav/region_map/map.gbapal");\n` +
    `static const u32 sRegionMapBg_GfxLZ[] = INCBIN_U32("graphics/pokenav/region_map/map.8bpp.lz");\n` +
    `static const u32 sRegionMapBg_TilemapLZ[] = INCBIN_U32("graphics/pokenav/region_map/map.bin.lz");\n` +
    `const struct RegionMapLocation gRegionMapEntries[] = {\n` +
    `    [MAPSEC_A] = { 1, 0, 2, 2, sMapName_A},\n` +
    `    [MAPSEC_B] = { 0, 1, 4, 1, sMapName_B},\n` +
    `    [MAPSEC_C] = { 3, 2, 1, 1, sMapName_C},\n` +
    `};\n` +
    `const struct RegionMapLocation gRegionMapEntries_Alt[] = {\n` +
    `    [MAPSEC_D] = { 0, 0, 1, 1, sMapName_D},\n` +
    `};\n`,
  "src/data/region_map/region_map_layout.h":
    `#define MAP_HEIGHT 3\n#define MAP_WIDTH 4\n` +
    `static const u16 sRegionMap_MapSectionLayout[MAP_HEIGHT][MAP_WIDTH] = {\n` +
    `    {MAPSEC_NONE, MAPSEC_A, MAPSEC_A, MAPSEC_NONE},\n` +
    `    {MAPSEC_B, MAPSEC_A, MAPSEC_NONE, MAPSEC_B},\n` +
    `    {MAPSEC_NONE, MAPSEC_NONE, MAPSEC_C, MAPSEC_NONE},\n` +
    `};\n`,
  "src/data/region_map/region_map_layout_alt.h":
    `static const u16 sRegionMap_MapSectionLayout_Alt[MAP_HEIGHT][MAP_WIDTH] = {\n` +
    `    {MAPSEC_D, MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE},\n` +
    `    {MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE},\n` +
    `    {MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE},\n` +
    `};\n`,
  "src/data/region_map/region_map_layout_ghost.h":
    `static const u8 sRegionMap_MapSectionLayout_Ghost[MAP_HEIGHT][MAP_WIDTH] = {\n` +
    `    {MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE},\n` +
    `    {MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE},\n` +
    `    {MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE, MAPSEC_G},\n` +
    `};\n`,
  "src/data/region_map/region_map_entries.h":
    `// DO NOT MODIFY THIS FILE! generated\n` +
    `const struct RegionMapLocation gRegionMapEntries_Gen[] = {\n` +
    `    [MAPSEC_A] = { 1, 1, 1, 1, sMapName_A},\n` +
    `};\n`,
  "graphics/pokenav/region_map/map.png": artPng(),
  "graphics/pokenav/region_map/map.pal": palText(pal8()),
  "graphics/pokenav/region_map/map.bin": mainBin(),
});

describe("gbaRegionMap: Project A (synthetic)", () => {
  it("C loader: family, pages, labels, art, items, entries, sources", () => {
    const root = projA();
    const r = loadGbaRegionMap(root);
    expect(r.family).toBe("gba");
    expect(r.pages.map(p => [p.id, p.label])).toEqual([
      ["sRegionMap_MapSectionLayout", "Main"],
      ["sRegionMap_MapSectionLayout_Alt", "Alt"],
    ]);
    const main = r.pages[0]!;
    expect(main.art).toMatchObject({
      stem: "graphics/pokenav/region_map/map",
      png: "graphics/pokenav/region_map/map.png",
      pal: "graphics/pokenav/region_map/map.pal",
      bin: "graphics/pokenav/region_map/map.bin",
      widthPx: 256, heightPx: 256, palBase: 0,
    });
    expect([main.widthPx, main.heightPx]).toEqual([256, 256]);
    expect(main.items.map(i => i.id)).toEqual(["MAPSEC_A", "MAPSEC_B", "MAPSEC_C"]);
    const a = main.items.find(i => i.id === "MAPSEC_A")!;
    expect(a.rect).toEqual({ x: 16, y: 16, w: 16, h: 16 });
    const b = main.items.find(i => i.id === "MAPSEC_B")!;
    expect(b.rect).toEqual({ x: 8, y: 24, w: 32, h: 8 });
    const c = main.items.find(i => i.id === "MAPSEC_C")!;
    expect(c.rect).toEqual({ x: 24, y: 32, w: 8, h: 8 });
    expect(c.detail.entryCells).toEqual({ x: 3, y: 2, w: 1, h: 1 });
    expect(c.detail.entryRectPx).toEqual({ x: 32, y: 32, w: 8, h: 8 });
    expect(c.detail.nameRef).toBe("sMapName_C");
    expect(c.detail.layers).toEqual([0]);
    expect(c.detail.cells).toBe(1);
    expect(c.detail.grid).toBe("sRegionMap_MapSectionLayout");
    const mismatch = r.findings.filter(f => f.code === "FOOTPRINT_MISMATCH");
    expect(mismatch).toHaveLength(1);
    expect(mismatch[0]!.path).toBe("src/region_map.c");
    expect(mismatch[0]!.message).toContain("MAPSEC_C");
    const alt = r.pages[1]!;
    expect(alt.art).toBeNull();
    expect([alt.widthPx, alt.heightPx]).toEqual([40, 40]);
    const d = alt.items[0]!;
    expect(d.id).toBe("MAPSEC_D");
    expect(d.rect).toEqual({ x: 8, y: 16, w: 8, h: 8 });
    expect(d.detail.entryRectPx).toBeNull();

    const gridSrc = r.sources.filter(isFile).find(s => s.kind === "grid-header" && s.path.endsWith("region_map_layout.h"))!;
    expect(gridSrc.liveness).toBe("included");
    expect(gridSrc.items[0]).toMatchObject({ name: "sRegionMap_MapSectionLayout", detail: { elementType: "u16", layers: 1, rows: 3, cols: 4 } });
    const altSrc = r.sources.filter(isFile).find(s => s.kind === "grid-header" && s.path.endsWith("region_map_layout_alt.h"))!;
    expect(altSrc.items[0]).toMatchObject({ name: "sRegionMap_MapSectionLayout_Alt", detail: { elementType: "u16", layers: 1, rows: 3, cols: 4 } });
    const ghostSrc = r.sources.filter(isFile).find(s => s.kind === "grid-header" && s.path.endsWith("region_map_layout_ghost.h"))!;
    expect(ghostSrc.liveness).toBe("unreferenced");
    expect(ghostSrc.items[0]).toMatchObject({ name: "sRegionMap_MapSectionLayout_Ghost", detail: { elementType: "u8", layers: 1, rows: 3, cols: 4 } });
    const entSrc = r.sources.filter(isFile).find(s => s.kind === "entry-table" && s.path.endsWith("region_map.c"))!;
    expect(entSrc.liveness).toBe("built");
    expect(entSrc.items.map(i => [i.name, i.detail.rows, i.detail.badRows])).toEqual([
      ["gRegionMapEntries", 3, 0], ["gRegionMapEntries_Alt", 1, 0],
    ]);
    const artSrc = r.sources.filter(isFile).find(s => s.kind === "art")!;
    expect(artSrc.liveness).toBe("included");
    expect(artSrc.items[0]!.name).toBe("graphics/pokenav/region_map/map");
    expect(artSrc.items[0]!.detail.bin).toBe("graphics/pokenav/region_map/map.bin");
    expect(artSrc.rawSha256).toBe(sha256(readFileSync(join(root, "graphics/pokenav/region_map/map.bin"))));
    expect(r.sources.some(s => s.path.includes("region_map_entries.h"))).toBe(false);
  });

  it("renderGbaRegionMapPage: main ok, alt null", () => {
    const root = projA();
    const r = loadGbaRegionMap(root);
    const main = r.pages[0]!;
    const rendered = renderGbaRegionMapPage(root, main);
    if (rendered === null || !rendered.ok) throw new Error("render failed");
    expect(rendered.raster.width).toBe(256); expect(rendered.raster.height).toBe(256);
    const pal = pal8();
    for (const [x, y, i] of [[0, 0, 0], [3, 2, 3], [7, 7, 7], [100, 100, 0]] as const) {
      expect(at(rendered.raster, x, y)).toEqual([pal[i]!.r, pal[i]!.g, pal[i]!.b, 255]);
    }
    const alt = r.pages[1]!;
    expect(renderGbaRegionMapPage(root, alt)).toBeNull();
  });
});

const RULE = `x: $(DATA_SRC_SUBDIR)/region_map/region_map_sections.json $(DATA_SRC_SUBDIR)/region_map/region_map_sections.json.txt\n\t$(JSONPROC) $^ $@\n`;
const TEMPLATE = ["{{ doNotModifyHeader }}", "", "## for map_section in map_sections", "    [{{ map_section.map_section }}] = {},", "## endfor", ""].join("\n");
const entry = (id: string): string => `{"map_section":"${id}","name":"${id}","x":1,"y":0,"width":1,"height":1}`;
const projB = (sectionsRule: string, ids: string[] = ["MAPSEC_A", "MAPSEC_B", "MAPSEC_X"]): string => {
  const files: Record<string, string | Buffer> = {
    "Makefile": "include json_data_rules.mk\n",
    "json_data_rules.mk": sectionsRule,
    "src/data/region_map/region_map_sections.json": `{"map_sections":[${ids.map(entry).join(",")}]}`,
    "src/data/region_map/region_map_sections.json.txt": TEMPLATE,
    "data/maps/m1/map.json": `{"region_map_section":"MAPSEC_A"}`,
    "data/maps/m2/map.json": `{"region_map_section":"MAPSEC_Z"}`,
    "data/maps/m3/map.json": `{"region_map_section":"MAPSEC_A"}`,
    "data/maps/m4/map.json": `{`,
    "data/maps/m5/map.json": `{"id":"m5"}`,
  };
  const base = projA();
  for (const f of ["src/region_map.c", "src/data/region_map/region_map_layout.h", "src/data/region_map/region_map_layout_alt.h", "src/data/region_map/region_map_layout_ghost.h"]) {
    files[f] = readFileSync(join(base, f));
  }
  return tree(files);
};

describe("gbaRegionMap: cross-file findings (project B)", () => {
  it("built JSON: ids missing from the grids, grids missing from the JSON, maps missing from the JSON", () => {
    const r = loadGbaRegionMap(projB(RULE));
    const by = (code: string) => r.findings.filter(f => f.code === code);
    expect(by("SECTION_NO_GRID").map(f => [f.severity, f.path])).toEqual([["finding", "src/data/region_map/region_map_sections.json"]]);
    expect(by("SECTION_NO_GRID")[0]!.message).toContain("MAPSEC_X");
    // MAPSEC_G sits in the unreferenced ghost header and is not reported.
    expect(by("GRID_ID_NOT_IN_JSON").map(f => f.path)).toEqual([
      "src/data/region_map/region_map_layout.h", "src/data/region_map/region_map_layout_alt.h",
    ]);
    expect(by("GRID_ID_NOT_IN_JSON").map(f => /MAPSEC_[A-Z]/.exec(f.message)![0])).toEqual(["MAPSEC_C", "MAPSEC_D"]);
    expect(by("MAP_SECTION_NOT_IN_JSON")).toHaveLength(1);
    expect(by("MAP_SECTION_NOT_IN_JSON")[0]!.message).toContain("MAPSEC_Z");
  });

  it("no JSON, or a JSON no makefile names: none of the three codes", () => {
    const codes = ["SECTION_NO_GRID", "GRID_ID_NOT_IN_JSON", "MAP_SECTION_NOT_IN_JSON"];
    const unreferenced = loadGbaRegionMap(projB("# nothing builds the sections\n"));
    expect(unreferenced.findings.filter(f => codes.includes(f.code))).toEqual([]);
    const none = loadGbaRegionMap(projA());
    expect(none.findings.filter(f => codes.includes(f.code))).toEqual([]);
  });
});

describe("gbaRegionMap: refusal cases", () => {
  it("C1 unresolved MAP_WIDTH: only Alt page; GRID_SIZE_UNRESOLVED defect", () => {
    const root = tree({
      "src/region_map.c":
        `#define MAP_HEIGHT 3\n#define MAPCURSOR_X_MIN 1\n#define MAPCURSOR_Y_MIN 2\n` +
        `#include "data/region_map/region_map_layout.h"\n` +
        `#include "data/region_map/region_map_layout_alt.h"\n`,
      "src/data/region_map/region_map_layout.h":
        `static const u16 sRegionMap_MapSectionLayout[MAP_HEIGHT][MAP_WIDTH] = {\n{MAPSEC_A},\n};\n`,
      "src/data/region_map/region_map_layout_alt.h":
        `static const u16 sRegionMap_MapSectionLayout_Alt[3][4] = {\n{MAPSEC_D, MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE},\n{MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE},\n{MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE},\n};\n`,
    });
    const r = loadGbaRegionMap(root);
    expect(r.pages.map(p => p.id)).toEqual(["sRegionMap_MapSectionLayout_Alt"]);
    const f = r.findings.filter(f => f.code === "GRID_SIZE_UNRESOLVED");
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe("defect");
    expect(f[0]!.path).toContain("region_map_layout.h");
    expect(f[0]!.message).toContain("MAP_WIDTH");
  });

  it("C2 map.bin of 100 bytes: Main page present, art null, ART_SHAPE defect; Alt unaffected", () => {
    const root = projA();
    writeFileSync(join(root, "graphics/pokenav/region_map/map.bin"), Buffer.alloc(100, 0));
    const r = loadGbaRegionMap(root);
    const main = r.pages[0]!;
    expect(main.art).toBeNull();
    const f = r.findings.filter(f => f.code === "ART_SHAPE");
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe("defect");
    expect(f[0]!.path).toContain("map.bin");
    expect(r.pages[1]!.art).toBeNull(); // Alt already null
  });

  it("C3 no map.pal: ART_PAL_MISSING defect, Main page present, art null", () => {
    const root = projA();
    rmSync(join(root, "graphics/pokenav/region_map/map.pal"), { recursive: true, force: true });
    const r = loadGbaRegionMap(root);
    const main = r.pages[0]!;
    expect(main.art).toBeNull();
    const f = r.findings.filter(f => f.code === "ART_PAL_MISSING");
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe("defect");
  });

  it("C4 PNG PLTE differs from the .pal: colours come from the .pal (R8)", () => {
    const root = projA();
    const indices = new Uint8Array(24 * 8);
    for (let r = 0; r < 8; r++) for (let c = 0; c < 24; c++) indices[r * 24 + c] = c < 8 ? 0 : c < 16 ? c - 8 : c - 16;
    writeFileSync(join(root, "graphics/pokenav/region_map/map.png"), writePng(24, 8, 8, Buffer.alloc(24, 7), Buffer.from(indices)));
    const r = loadGbaRegionMap(root);
    const rendered = renderGbaRegionMapPage(root, r.pages[0]!);
    if (rendered === null || !rendered.ok) throw new Error("render failed");
    const pal = pal8();
    expect(at(rendered.raster, 3, 0)).toEqual([pal[3]!.r, pal[3]!.g, pal[3]!.b, 255]);
    expect(at(rendered.raster, 3, 0)).not.toEqual([7, 7, 7, 255]);
  });

  it("C5 grid body 2 rows but declares 3: GRID_SHAPE defect for it, other page present", () => {
    const root = tree({
      "src/region_map.c":
        `#define MAP_WIDTH 4\n#define MAP_HEIGHT 3\n` +
        `#include "data/region_map/region_map_layout.h"\n` +
        `#include "data/region_map/region_map_layout_alt.h"\n`,
      "src/data/region_map/region_map_layout.h":
        `static const u16 sRegionMap_MapSectionLayout[MAP_HEIGHT][MAP_WIDTH] = {\n{MAPSEC_A, MAPSEC_A, MAPSEC_A, MAPSEC_A},\n{MAPSEC_A, MAPSEC_A, MAPSEC_A, MAPSEC_A}\n};\n`,
      "src/data/region_map/region_map_layout_alt.h":
        `static const u16 sRegionMap_MapSectionLayout_Alt[3][4] = {\n{MAPSEC_D, MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE},\n{MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE},\n{MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE, MAPSEC_NONE},\n};\n`,
    });
    const r = loadGbaRegionMap(root);
    const f = r.findings.filter(f => f.code === "GRID_SHAPE");
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe("defect");
    expect(f[0]!.path).toContain("region_map_layout.h");
    expect(r.pages.map(p => p.id)).toEqual(["sRegionMap_MapSectionLayout_Alt"]);
  });

  it("C6 table row with non-integer: ENTRY_TABLE_SHAPE defect naming the line; other rows still used", () => {
    const root = projA();
    writeFileSync(join(root, "src/region_map.c"),
      `#define MAP_WIDTH 4\n#define MAP_HEIGHT 3\n#define MAPCURSOR_X_MIN 1\n#define MAPCURSOR_Y_MIN 2\n` +
      `#include "data/region_map/region_map_layout.h"\n` +
      `const struct RegionMapLocation gRegionMapEntries[] = {\n` +
      `    [MAPSEC_A] = { 1, 0, 2, 2, sMapName_A},\n` +
      `    [MAPSEC_Q] = { 1, 2, x, 4, sMapName_Q},\n` +
      `    [MAPSEC_C] = { 3, 2, 1, 1, sMapName_C},\n` +
      `};\n`);
    const r = loadGbaRegionMap(root);
    const f = r.findings.filter(f => f.code === "ENTRY_TABLE_SHAPE");
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe("defect");
    expect(f[0]!.message).toMatch(/line/);
    const main = r.pages[0]!;
    const cItem = main.items.find(i => i.id === "MAPSEC_C")!;
    expect(cItem.detail.entryCells).toEqual({ x: 3, y: 2, w: 1, h: 1 });
  });

  it("C7 one-dimensional list: unsupported-shape source, UNSUPPORTED_SHAPE finding, no page", () => {
    const root = tree({
      "src/region_map.c": `#include "data/region_map/region_map_layout_flat.h"\n`,
      "src/data/region_map/region_map_layout_flat.h":
        `static const u8 sRegionMapSections_Flat[] = {1, 2, 3};\n`,
    });
    const r = loadGbaRegionMap(root);
    const src = r.sources.filter(isFile).find(s => s.kind === "unsupported-shape")!;
    expect(src.items[0]).toMatchObject({ name: "sRegionMapSections_Flat" });
    const f = r.findings.filter(f => f.code === "UNSUPPORTED_SHAPE");
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe("finding");
    expect(f[0]!.message).toContain("sRegionMapSections_Flat");
    expect(r.pages).toEqual([]);
  });

  it("C8 palette offset: art.palBase 112, ART_PAL_OFFSET finding, render colours pal[c]", () => {
    const root = projA();
    // PNG pixels = 112 + c (tile 1 index c), 16-colour pal
    const pal16 = Array.from({ length: 16 }, (_, k) => ({ r: k * 10, g: 1, b: 2 }));
    const indices = new Uint8Array(24 * 8);
    for (let r = 0; r < 8; r++) for (let c = 0; c < 24; c++) indices[r * 24 + c] = 112 + (c < 8 ? c : c < 16 ? c - 8 : c - 16);
    writeFileSync(join(root, "graphics/pokenav/region_map/map.png"), writePng(24, 8, 8, palBuf(pal16), Buffer.from(indices)));
    writeFileSync(join(root, "graphics/pokenav/region_map/map.pal"), palText(pal16));
    const r = loadGbaRegionMap(root);
    const main = r.pages[0]!;
    expect(main.art!.palBase).toBe(112);
    const f = r.findings.filter(f => f.code === "ART_PAL_OFFSET");
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe("finding");
    expect(f[0]!.message).toContain("112");
    const rendered = renderGbaRegionMapPage(root, main);
    if (rendered === null || !rendered.ok) throw new Error("render failed");
    expect(at(rendered.raster, 4, 4)).toEqual([pal16[4]!.r, pal16[4]!.g, pal16[4]!.b, 255]);
  });

  it("C9 root with no src directory, and empty root: empty, no throw", () => {
    const r1 = loadGbaRegionMap(tree({ "other.txt": "x" }));
    expect(r1.pages).toEqual([]); expect(r1.sources).toEqual([]); expect(r1.findings).toEqual([]);
    const r2 = loadGbaRegionMap(tree({}));
    expect(r2.pages).toEqual([]); expect(r2.sources).toEqual([]); expect(r2.findings).toEqual([]);
  });

  it("C10 3-layer grid as included header: page items, detail layers/rows/cols", () => {
    const root = tree({
      "src/region_map.c":
        `#define MAP_HEIGHT 2\n#define MAP_WIDTH 2\n` +
        `#include "data/region_map/region_map_layout_layered.h"\n`,
      "src/data/region_map/region_map_layout_layered.h":
        `static const u8 sRegionMap_Layered[LAYER_COUNT][MAP_HEIGHT][MAP_WIDTH] = {\n` +
        `    [LAYER_MAP] = {{MAPSEC_NONE, MAPSEC_P},{MAPSEC_NONE, MAPSEC_NONE}},\n` +
        `    [LAYER_DUNGEON] = {{MAPSEC_Q, MAPSEC_NONE},{MAPSEC_NONE, MAPSEC_P}},\n` +
        `    [LAYER_SPECIAL] = {{0, 0},{MAPSEC_Q, 0}},\n` +
        `};\n`,
    });
    const r = loadGbaRegionMap(root);
    const page = r.pages[0]!;
    expect(page.items.map(i => [i.id, i.detail.layers, i.detail.cells])).toEqual([
      ["MAPSEC_P", [0, 1], 2], ["MAPSEC_Q", [1, 2], 2],
    ]);
    const src = r.sources.filter(isFile).find(s => s.kind === "grid-header")!;
    expect(src.items[0]!.detail).toMatchObject({ elementType: "u8", layers: 3, rows: 2, cols: 2 });
  });

  it("S6 layer names are checked against the .c's enum", () => {
    const load = (order: string[], enumText: string) => loadGbaRegionMap(tree({
      "src/region_map.c": `#define MAP_HEIGHT 1\n#define MAP_WIDTH 1\n${enumText}#include "data/region_map/region_map_layout_l.h"\n`,
      "src/data/region_map/region_map_layout_l.h":
        `static const u8 sRegionMap_L[LAYER_COUNT][MAP_HEIGHT][MAP_WIDTH] = {\n${order.map(n => `    [${n}] = {{MAPSEC_A}},\n`).join("")}};\n`,
    }));
    const names = ["LAYER_MAP", "LAYER_DUNGEON"];
    const enumText = "enum {\n    LAYER_MAP,\n    LAYER_DUNGEON,\n    LAYER_COUNT\n};\n";
    const codes = (r: ReturnType<typeof load>) => r.findings.map(f => f.code);

    const swapped = load([...names].reverse(), enumText);
    expect(swapped.pages).toEqual([]);
    expect(codes(swapped)).toEqual(["GRID_SHAPE"]);

    const good = load(names, enumText);
    expect(good.pages).toHaveLength(1);
    expect(codes(good)).toEqual([]);

    const unknown = load(names, "");
    expect(unknown.pages).toHaveLength(1);
    expect(codes(unknown)).toEqual(["LAYER_NAME_UNRESOLVED"]);
    expect(unknown.findings[0]!.message).toContain("LAYER_MAP, LAYER_DUNGEON");
  });

  it("S7 #if/#else enums in different orders leave the layer names unresolved; the same order resolves them", () => {
    const load = (second: string) => loadGbaRegionMap(tree({
      "src/region_map.c": `#define MAP_HEIGHT 1\n#define MAP_WIDTH 1\n`
        + `#ifdef X\nenum { LAYER_MAP, LAYER_DUNGEON, LAYER_COUNT };\n#else\nenum { ${second}, LAYER_COUNT };\n#endif\n`
        + `#include "data/region_map/region_map_layout_l.h"\n`,
      "src/data/region_map/region_map_layout_l.h":
        `static const u8 sRegionMap_L[LAYER_COUNT][MAP_HEIGHT][MAP_WIDTH] = {\n    [LAYER_MAP] = {{MAPSEC_A}},\n    [LAYER_DUNGEON] = {{MAPSEC_A}},\n};\n`,
    }));
    expect(load("LAYER_DUNGEON, LAYER_MAP").findings.map(f => f.code)).toEqual(["LAYER_NAME_UNRESOLVED"]);
    expect(load("LAYER_MAP, LAYER_DUNGEON").findings.map(f => f.code)).toEqual([]);
  });

  it("S8 an #else enum that is only partly readable leaves the layer names unresolved", () => {
    const load = (second: string) => loadGbaRegionMap(tree({
      "src/region_map.c": `#define MAP_HEIGHT 1\n#define MAP_WIDTH 1\n`
        + `#ifdef X\nenum { LAYER_MAP, LAYER_DUNGEON, LAYER_COUNT };\n#else\n${second}\n#endif\n`
        + `#include "data/region_map/region_map_layout_l.h"\n`,
      "src/data/region_map/region_map_layout_l.h":
        `static const u8 sRegionMap_L[2][MAP_HEIGHT][MAP_WIDTH] = {\n    [LAYER_MAP] = {{MAPSEC_A}},\n    [LAYER_DUNGEON] = {{MAPSEC_A}},\n};\n`,
    })).findings.map(f => f.code);
    expect(load("enum {\n#ifdef Y\n    OTHER,\n#endif\n    LAYER_DUNGEON, LAYER_MAP };")).toEqual(["LAYER_NAME_UNRESOLVED"]);
    expect(load("enum { OTHER = ELSEWHERE, LAYER_DUNGEON, LAYER_MAP };")).toEqual(["LAYER_NAME_UNRESOLVED"]);
    // A partly readable enum that does not name the layers changes nothing.
    expect(load("enum {\n#ifdef Y\n    OTHER,\n#endif\n    MORE };")).toEqual([]);
  });

  it("never throws on bad input", () => {
    expect(() => loadGbaRegionMap("/nonexistent/path/15a-1b")).not.toThrow();
    expect(() => renderGbaRegionMapPage("/nonexistent", { id: "x", label: "x", widthPx: 8, heightPx: 8, art: null, items: [] } as RegionMapPage)).not.toThrow();
  });
});

function at(raster: { width: number; data: Uint8ClampedArray }, x: number, y: number): [number, number, number, number] {
  const i = (y * raster.width + x) * 4;
  return [raster.data[i]!, raster.data[i + 1]!, raster.data[i + 2]!, raster.data[i + 3]!];
}

// ---- review fixes (15-1b): branches no earlier test could fail ----
const miniC = `#define MAP_WIDTH 1\n#define MAP_HEIGHT 1\n#include "data/region_map/region_map_layout.h"\n`;
const miniH = (name = "sRegionMap_MapSectionLayout", cell = "MAPSEC_A"): string =>
  `static const u16 ${name}[MAP_HEIGHT][MAP_WIDTH] = {\n    {${cell}},\n};\n`;
const ART = "graphics/pokenav/region_map";
const artFiles = (stem = "map", dir = ART): Record<string, string | Buffer> => ({
  [`${dir}/${stem}.png`]: artPng(), [`${dir}/${stem}.pal`]: palText(pal8()), [`${dir}/${stem}.bin`]: mainBin(),
});
const kindOf = (r: ReturnType<typeof loadGbaRegionMap>, kind: string) => r.sources.filter(isFile).filter(s => s.kind === kind);

describe("gbaRegionMap: review fixes", () => {
  it("R1 compose addresses the PNG tile row as well as the column (2x2-tile PNG)", () => {
    const idx = new Uint8Array(16 * 16);
    const value = [1, 2, 3, 5];
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) idx[y * 16 + x] = value[Math.floor(y / 8) * 2 + Math.floor(x / 8)]!;
    const bin = Buffer.alloc(2048, 0);
    [3, 1, 2].forEach((tile, pos) => bin.writeUInt16LE(tile, pos * 2));
    const png = writePng(16, 16, 8, palBuf(pal8()), Buffer.from(idx));
    const res = composeTilemapArt({ png, pal: pal8(), bin });
    if (!res.ok) throw new Error(res.message);
    const pal = pal8();
    const px = (i: number): number[] => [pal[i]!.r, pal[i]!.g, pal[i]!.b, 255];
    expect(at(res.raster, 0, 0)).toEqual(px(5));
    expect(at(res.raster, 8, 0)).toEqual(px(2));
    expect(at(res.raster, 16, 0)).toEqual(px(3));
    expect(at(res.raster, 24, 0)).toEqual(px(1));
  });

  it("R2 no readable .c: headers and art are liveness unknown, and no page is built", () => {
    const root = tree({ "src/data/region_map/region_map_layout.h": miniH(), ...artFiles() });
    const r = loadGbaRegionMap(root);
    expect(kindOf(r, "grid-header").map(s => s.liveness)).toEqual(["unknown"]);
    expect(kindOf(r, "art").map(s => s.liveness)).toEqual(["unknown"]);
    expect(r.pages).toEqual([]);
  });

  it("R3 art liveness needs a literal that continues the stem with known suffixes only", () => {
    const root = tree({
      "src/region_map.c": miniC + `static const u32 sHoenn[] = INCBIN_U32("${ART}/map_hoenn.8bpp.lz");\n`,
      "src/data/region_map/region_map_layout.h": miniH(),
      ...artFiles("map"), ...artFiles("map_hoenn"),
    });
    const r = loadGbaRegionMap(root);
    expect(kindOf(r, "art").map(s => [s.path, s.liveness])).toEqual([
      [`${ART}/map.bin`, "unreferenced"], [`${ART}/map_hoenn.bin`, "included"],
    ]);
  });

  it("R4 source groups are ordered grid-header, entry-table, art", () => {
    const r = loadGbaRegionMap(projA());
    const kinds: string[] = [];
    for (const s of r.sources) if (isFile(s) && kinds[kinds.length - 1] !== s.kind) kinds.push(s.kind);
    expect(kinds.filter(k => ["grid-header", "entry-table", "art"].includes(k))).toEqual(["grid-header", "entry-table", "art"]);
    expect(kinds.filter(k => ["grid-header", "entry-table", "art"].includes(k))).toHaveLength(3);
  });

  it("R5 entry table names match their page case-insensitively", () => {
    const root = tree({
      "src/region_map.c": `#define MAP_WIDTH 1\n#define MAP_HEIGHT 1\n#include "data/region_map/region_map_layout_alt.h"\n` +
        `const struct RegionMapLocation gRegionMapEntries_ALT[] = {\n    [MAPSEC_D] = { 0, 0, 1, 1, sMapName_D},\n};\n`,
      "src/data/region_map/region_map_layout_alt.h": miniH("sRegionMap_MapSectionLayout_Alt", "MAPSEC_D"),
    });
    const item = loadGbaRegionMap(root).pages[0]!.items[0]!;
    expect(item.detail.entryCells).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it("R6 pokedex art: only region_map stems are listed, and never attached to a page", () => {
    const root = tree({
      "src/region_map.c": miniC,
      "src/data/region_map/region_map_layout.h": miniH(),
      ...artFiles(),
      "graphics/pokedex/region_map.png": artPng(), "graphics/pokedex/region_map.bin": mainBin(),
      "graphics/pokedex/other.png": artPng(), "graphics/pokedex/other.bin": mainBin(),
    });
    const r = loadGbaRegionMap(root);
    expect(kindOf(r, "art").map(s => s.items[0]!.name)).toEqual(["graphics/pokedex/region_map", `${ART}/map`]);
    expect(r.pages[0]!.art!.stem).toBe(`${ART}/map`);
  });

  it("R7 an unreadable .pal, an unreadable .png or indices beyond the palette refuse that page's art with a defect", () => {
    const wide = writePng(16, 8, 8, Buffer.alloc(216 * 3), Buffer.from(Array.from({ length: 128 }, (_, i) => 200 + (i % 16))));
    const pal16 = Array.from({ length: 16 }, (_, i) => ({ r: i, g: i, b: i }));
    const cases: [string, Record<string, string | Buffer>, string, string][] = [
      ["ART_PAL_UNREADABLE", { ...artFiles(), [`${ART}/map.pal`]: "garbage" }, "defect", `${ART}/map.pal`],
      ["ART_PNG_UNREADABLE", { ...artFiles(), [`${ART}/map.png`]: Buffer.from("this is not a png file") }, "defect", `${ART}/map.png`],
      ["ART_PAL_RANGE", { ...artFiles(), [`${ART}/map.png`]: wide, [`${ART}/map.pal`]: palText(pal16) }, "defect", `${ART}/map.pal`],
      ["ART_PAL_MISSING", { ...artFiles(), [`${ART}/map.pal`]: "" }, "defect", `${ART}/map.pal`],
    ];
    for (const [code, art, severity, path] of cases) {
      const files: Record<string, string | Buffer> = { "src/region_map.c": miniC, "src/data/region_map/region_map_layout.h": miniH(), ...art };
      if (code === "ART_PAL_MISSING") delete files[`${ART}/map.pal`];
      const r = loadGbaRegionMap(tree(files));
      const f = r.findings.filter(x => x.code === code);
      expect(f.map(x => [x.severity, x.path]), code).toEqual([[severity, path]]);
      expect(r.pages[0]!.art, code).toBeNull();
    }
  });

  it("R8 render of a page whose art file vanished returns ok:false, never throws", () => {
    const root = projA();
    const page = loadGbaRegionMap(root).pages[0]!;
    rmSync(join(root, page.art!.png));
    const res = renderGbaRegionMapPage(root, page);
    expect(res).not.toBeNull();
    expect(res!.ok).toBe(false);
  });

  it("R9 ENTRY_TABLE_SHAPE names the first malformed line and counts them", () => {
    const root = tree({
      "src/region_map.c": miniC +
        `const struct RegionMapLocation gRegionMapEntries[] = {\n` +
        `    [MAPSEC_A] = { 0, 0, 1, 1, sA},\n` +
        `    [MAPSEC_B] = { 0, x, 1, 1, sB},\n` +
        `    [MAPSEC_C] = { 0, 0, y, 1, sC},\n};\n`,
      "src/data/region_map/region_map_layout.h": miniH(),
    });
    const f = loadGbaRegionMap(root).findings.filter(x => x.code === "ENTRY_TABLE_SHAPE");
    expect(f).toHaveLength(1);
    expect(f[0]!.message).toContain("2 malformed");
    expect(f[0]!.message).toContain("line 6");
  });

  it("R10 SECTION_NO_GRID counts a section that sits only in an unreferenced header as having a grid", () => {
    const r = loadGbaRegionMap(projB(RULE, ["MAPSEC_A", "MAPSEC_B", "MAPSEC_X", "MAPSEC_G"]));
    const msgs = r.findings.filter(f => f.code === "SECTION_NO_GRID").map(f => f.message);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain("MAPSEC_X");
  });

  it("R11 an unreadable header or .c file is reported, not dropped", () => {
    const root = tree({ "src/region_map.c": miniC, "src/data/region_map/region_map_layout.h": miniH() });
    // "junction" needs no privilege on Windows and is an ordinary symlink elsewhere, so this runs everywhere.
    symlinkSync(join(root, "no-such-target"), join(root, "src/data/region_map/dangling.h"), "junction");
    symlinkSync(join(root, "no-such-target"), join(root, "src/dangling.c"), "junction");
    const f = loadGbaRegionMap(root).findings.filter(x => x.code === "SOURCE_UNREADABLE");
    expect(f.map(x => x.path).sort()).toEqual(["src/dangling.c", "src/data/region_map/dangling.h"]);
    expect(f.every(x => x.severity === "defect")).toBe(true);
  });

  it("R12 an #include inside a comment does not make a header included", () => {
    const root = tree({
      "src/region_map.c": `#define MAP_WIDTH 1\n#define MAP_HEIGHT 1\n/*\n#include "data/region_map/region_map_layout_alt.h"\n*/\n// #include "data/region_map/region_map_layout_alt.h"\n#include "data/region_map/region_map_layout.h"\n`,
      "src/data/region_map/region_map_layout.h": miniH(),
      "src/data/region_map/region_map_layout_alt.h": miniH("sRegionMap_MapSectionLayout_Alt", "MAPSEC_D"),
    });
    const r = loadGbaRegionMap(root);
    expect(r.pages.map(p => p.label)).toEqual(["Main"]);
    expect(kindOf(r, "grid-header").map(s => [s.path, s.liveness])).toEqual([
      ["src/data/region_map/region_map_layout.h", "included"], ["src/data/region_map/region_map_layout_alt.h", "unreferenced"],
    ]);
  });
});

describe("gbaRegionMap: mutation survivors (15-1b)", () => {
  const H = "src/data/region_map/region_map_layout.h";

  it("R13 Main takes only a stem named map: other art gives a page without art and no art finding", () => {
    const r = loadGbaRegionMap(tree({ "src/region_map.c": miniC, [H]: miniH(), ...artFiles("map_hoenn") }));
    expect(r.pages.map(p => [p.label, p.art])).toEqual([["Main", null]]);
    expect(r.findings.filter(f => f.code.startsWith("ART_"))).toEqual([]);
  });

  it("R14 pokedex art whose name matches the page label is listed but not attached", () => {
    const r = loadGbaRegionMap(tree({
      "src/region_map.c": miniC, [H]: miniH("sRegionMap_MapSectionLayout_Alt"), ...artFiles("region_map_alt", "graphics/pokedex"),
    }));
    expect(kindOf(r, "art").map(s => s.path)).toEqual(["graphics/pokedex/region_map_alt.bin"]);
    expect(r.pages.map(p => [p.label, p.art])).toEqual([["Alt", null]]);
  });

  it("R15 art proof: a commented INCBIN is none, an INCGFX literal is one, at the line of the literal", () => {
    const r = loadGbaRegionMap(tree({
      "src/region_map.c": miniC + `/* INCBIN_U32("${ART}/map.bin.lz") */\nstatic const u32 sGfx[] = INCGFX_U32(\n    "${ART}/map_hoenn.png", ".4bpp.lz");\n`,
      [H]: miniH(), ...artFiles("map"), ...artFiles("map_hoenn"),
    }));
    expect(kindOf(r, "art").map(s => [s.items[0]!.name, s.liveness, s.items[0]!.detail.proof])).toEqual([
      [`${ART}/map`, "unreferenced", null], [`${ART}/map_hoenn`, "included", "src/region_map.c:6"],
    ]);
  });

  it("R16 a .bin without a .png is not an art set", () => {
    const r = loadGbaRegionMap(tree({ "src/region_map.c": miniC, [H]: miniH(), ...artFiles(), [`${ART}/alone.bin`]: mainBin() }));
    expect(kindOf(r, "art").map(s => s.path)).toEqual([`${ART}/map.bin`]);
  });

  it("R17 labels: RegionMapSections prefix removed, other names kept; art matches with underscores ignored", () => {
    const r = loadGbaRegionMap(tree({
      "src/region_map.c": miniC, [H]: miniH("sRegionMapSections_Sevii123") + miniH("sTown_Grid"), ...artFiles("sevii_123"),
    }));
    expect(r.pages.map(p => [p.label, p.art?.stem ?? null])).toEqual([["Sevii123", `${ART}/sevii_123`], ["Town_Grid", null]]);
  });

  it("R18 two tables of one name: the built .c supplies the row; table sources are sorted by path", () => {
    const table = (x: number): string => `const struct RegionMapLocation gRegionMapEntries[] = {\n    [MAPSEC_A] = { ${x}, 0, 1, 1, sA},\n};\n`;
    const r = loadGbaRegionMap(tree({
      "src/a.c": miniC + table(3), [H]: miniH(), "src/data/region_map/region_map_entries.h": table(7),
    }));
    expect(r.pages[0]!.items[0]!.detail.entryCells).toEqual({ x: 3, y: 0, w: 1, h: 1 });
    expect(kindOf(r, "entry-table").map(s => s.path)).toEqual(["src/a.c", "src/data/region_map/region_map_entries.h"]);
  });

  it("R19 cross findings: one per id, however often the JSON or the grid repeats it", () => {
    const r = loadGbaRegionMap(projB(RULE, ["MAPSEC_A", "MAPSEC_X", "MAPSEC_X"]));
    const ids = (code: string): string[] => r.findings.filter(f => f.code === code).map(f => /MAPSEC_[A-Z]/.exec(f.message)![0]);
    expect(ids("SECTION_NO_GRID")).toEqual(["MAPSEC_X"]);
    expect(ids("GRID_ID_NOT_IN_JSON")).toEqual(["MAPSEC_B", "MAPSEC_C", "MAPSEC_D"]);
  });
});

describe("gbaRegionMap: what the loader cannot use is reported (15-1c)", () => {
  const H = "src/data/region_map/region_map_layout.h";
  const H2 = "src/data/region_map/region_map_layout_two.h";
  const base = (art: Record<string, string | Buffer> = artFiles()): Record<string, string | Buffer> =>
    ({ "src/region_map.c": miniC, [H]: miniH(), ...art });
  const two = (name: string): string => tree({
    "src/region_map.c": miniC + `#include "data/region_map/region_map_layout_two.h"\n`,
    [H]: miniH(), [H2]: miniH(name, "MAPSEC_B"),
  });
  const binNaming = (tile: number): Buffer => { const b = Buffer.alloc(2048, 0); b.writeUInt16LE(tile, 0); return b; };
  // artPng() is 3 tiles of 8 colours (indices 0..7).
  const codes = (r: ReturnType<typeof loadGbaRegionMap>) => r.findings.map(f => [f.severity, f.code, f.path]);

  it("S8 one grid name twice in one header: the finding gives both lines", () => {
    const second = miniH("sRegionMap_MapSectionLayout", "MAPSEC_B");
    const r = loadGbaRegionMap(tree({ ...base(), [H]: miniH() + second }));
    const lines = (miniH() + second).split("\n").flatMap((l, i) => (l.includes("sRegionMap_MapSectionLayout[") ? [i + 1] : []));
    expect(lines).toHaveLength(2);
    expect(codes(r)).toEqual([["finding", "PAGE_ID_DUPLICATE", H]]);
    for (const line of lines) expect(r.findings[0]!.message).toContain(`${H}:${line}`);
  });

  it("S1 a tile the PNG lacks refuses the art with a defect naming the tilemap; the last tile is accepted", () => {
    const bad = loadGbaRegionMap(tree(base({ ...artFiles(), [`${ART}/map.bin`]: binNaming(3) })));
    expect(bad.pages[0]!.art).toBeNull();
    expect(codes(bad)).toEqual([["defect", "ART_SHAPE", `${ART}/map.bin`]]);
    const good = loadGbaRegionMap(tree(base({ ...artFiles(), [`${ART}/map.bin`]: binNaming(2) })));
    expect(good.pages[0]!.art).not.toBeNull();
    expect(codes(good)).toEqual([]);
  });

  it("S2 a colour outside the palette refuses the art with a defect naming the palette; the last colour is accepted", () => {
    // 4-bit tile bank 1 reads palette index 16 + 7 = 23 at most.
    const bank1 = binNaming(0x1001);
    const png = png4bit(24, 8, 0x77);
    const pal = (n: number): string => palText(Array.from({ length: n }, () => ({ r: 1, g: 2, b: 3 })));
    const load = (n: number) => loadGbaRegionMap(tree(base({
      ...artFiles(), [`${ART}/map.png`]: png, [`${ART}/map.bin`]: bank1, [`${ART}/map.pal`]: pal(n),
    })));
    const bad = load(23);
    expect(bad.pages[0]!.art).toBeNull();
    expect(codes(bad)).toEqual([["defect", "ART_PAL_RANGE", `${ART}/map.pal`]]);
    const good = load(24);
    expect(good.pages[0]!.art).not.toBeNull();
    expect(codes(good)).toEqual([]);
  });

  it("S3 one grid name in two headers: both pages, unique ids that repeat, a finding naming both", () => {
    const root = two("sRegionMap_MapSectionLayout");
    const r = loadGbaRegionMap(root);
    const ids = ["sRegionMap_MapSectionLayout", "sRegionMap_MapSectionLayout~2"];
    expect(r.pages.map(p => p.id)).toEqual(ids);
    expect(loadGbaRegionMap(root).pages.map(p => p.id)).toEqual(ids);
    expect(codes(r)).toEqual([["finding", "PAGE_ID_DUPLICATE", H2]]);
    expect(r.findings[0]!.message).toContain(H);
    expect(r.findings[0]!.message).toContain(H2);
    const distinct = loadGbaRegionMap(two("sRegionMap_MapSectionLayout_Two"));
    expect(distinct.pages.map(p => p.id)).toEqual(["sRegionMap_MapSectionLayout", "sRegionMap_MapSectionLayout_Two"]);
    expect(codes(distinct)).toEqual([]);
  });

  it("S4 entry tables: a sized table is read; positional rows are reported with file and first line", () => {
    const load = (table: string) => loadGbaRegionMap(tree({ "src/region_map.c": miniC + table, [H]: miniH() }));
    const sized = load(`const struct RegionMapLocation gRegionMapEntries[MAPSEC_COUNT] = {\n#ifdef X\n    [MAPSEC_A] = { 0, 0, 1, 1, sA},\n#endif\n};\n`);
    expect(sized.pages[0]!.items[0]!.detail.nameRef).toBe("sA");
    expect(codes(sized)).toEqual([]);
    const ordinary = load(`const struct RegionMapLocation gRegionMapEntries[] = {\n    [MAPSEC_A] = { 0, 0, 1, 1, COMPOUND_STRING("A B")},\n};\n`);
    expect(codes(ordinary)).toEqual([]);
    expect(ordinary.pages[0]!.items[0]!.detail.nameRef).toBe(`COMPOUND_STRING("A B")`);
    // miniC is 3 lines, so the first positional row is on line 6.
    const positional = load(`const struct RegionMapLocation gRegionMapEntries[] = {\n    [MAPSEC_A] = { 0, 0, 1, 1, sA},\n    { 0, 0, 1, 1, sB},\n    ENTRY(MAPSEC_C),\n};\n`);
    expect(codes(positional)).toEqual([["defect", "ENTRY_TABLE_SHAPE", "src/region_map.c"]]);
    expect(positional.findings[0]!.message).toContain("2 malformed");
    expect(positional.findings[0]!.message).toContain("line 6");
    expect(positional.pages[0]!.items[0]!.detail.nameRef).toBe("sA");
  });

  it("S5 an unreadable .bin has no hash and a finding; a readable one keeps its hash", () => {
    const root = tree(base({ [`${ART}/map.png`]: artPng(), [`${ART}/map.pal`]: palText(pal8()), [`${ART}/ok.png`]: artPng(), [`${ART}/ok.bin`]: mainBin() }));
    symlinkSync(join(root, "no-such-target"), join(root, `${ART}/map.bin`), "junction");
    const r = loadGbaRegionMap(root);
    expect(kindOf(r, "art").map(s => [s.path, s.rawSha256])).toEqual([[`${ART}/map.bin`, ""], [`${ART}/ok.bin`, sha256(mainBin())]]);
    expect(r.findings.filter(f => f.code === "SOURCE_UNREADABLE").map(f => [f.severity, f.path])).toEqual([["finding", `${ART}/map.bin`]]);
  });
});
