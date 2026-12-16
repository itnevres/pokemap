import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, it, expect } from "vitest";
import { loadGbaRegionMap, renderGbaRegionMapPage } from "../../src/load/regionMap.js";
import { parseDefines, parseGridDecls, resolveGrid, gridFootprints } from "../../src/regionMap/gridParse.js";
import { composeTilemapArt, derivePalBase } from "../../src/regionMap/compose.js";
import { readIndexedPng } from "../../src/load/png.js";
import { parseJascPal } from "../../src/load/pal.js";

const FIX = new URL("../fixtures/regionMap/subject-1b/", import.meta.url);
const made: string[] = [];
afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function tree(files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), "pokemap-real1b-"));
  made.push(root);
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, ...path.split("/"));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root.replace(/\\/g, "/");
}

const bin = readFileSync(new URL("graphics/pokenav/region_map/map.bin", FIX));
const png = readFileSync(new URL("graphics/pokenav/region_map/map.png", FIX));
const pal = parseJascPal(readFileSync(new URL("graphics/pokenav/region_map/map.pal", FIX), "utf8"));
const img = readIndexedPng(png);

describe("real1b: measured fixture facts", () => {
  it("map.bin is 4096 bytes, max byte 244", () => {
    expect(bin).toHaveLength(4096);
    expect(Math.max(...Array.from(bin))).toBe(244);
  });
  it("map.png is 128x128 8-bit, indices in 113..140", () => {
    expect(img.width).toBe(128); expect(img.height).toBe(128);
    const nz = img.indices.filter(v => v !== 0);
    expect(Math.min(...Array.from(nz))).toBe(113);
    expect(Math.max(...Array.from(nz))).toBe(140);
  });
  it("map.pal has 32 colours, first 0 0 0, second 156 213 255", () => {
    expect(pal).toHaveLength(32);
    expect(pal[0]).toEqual({ r: 0, g: 0, b: 0 });
    expect(pal[1]).toEqual({ r: 156, g: 213, b: 255 });
  });
});

describe("real1b: Johto header parse", () => {
  it("ok: 15 rows x 28 cols, u16, 56 footprints in box", () => {
    const layout = readFileSync(new URL("src/data/region_map/region_map_layout_johto.h", FIX), "utf8");
    const defines = parseDefines(`#define MAP_WIDTH 28\n#define MAP_HEIGHT 15\n`);
    const decl = parseGridDecls(layout)[0]!;
    expect(decl.error).toBeNull();
    expect(decl.elementType).toBe("u16");
    expect(decl.name).toBe("sRegionMap_MapSectionLayout_Johto");
    const res = resolveGrid(decl, defines);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    const grid = res.grid;
    expect(grid.rows).toBe(15); expect(grid.cols).toBe(28);
    expect(grid.layers).toHaveLength(1);
    const total = grid.layers.reduce((t, l) => t + l.cells.reduce((r, row) => r + row.length, 0), 0);
    expect(total).toBe(420);
    const footprints = gridFootprints(grid);
    expect(footprints).toHaveLength(56);
    for (const f of footprints) {
      expect(f.x + f.w).toBeLessThanOrEqual(28);
      expect(f.y + f.h).toBeLessThanOrEqual(15);
    }
    // distinct sections
    expect(new Set(footprints.map(f => f.section)).size).toBe(56);
  });
});

describe("real1b: derivePalBase and compose on the real PNG", () => {
  it("derivePalBase -> 112; compose ok 512x512 with base 112, ART_PAL_RANGE with base 0", () => {
    const base = derivePalBase(img.indices, 32);
    expect(base).toEqual({ palBase: 112 });
    const withBase = composeTilemapArt({ png, pal, bin, palBase: 112 });
    expect(withBase.ok).toBe(true);
    if (!withBase.ok) throw new Error("unreachable");
    expect(withBase.raster.width).toBe(512); expect(withBase.raster.height).toBe(512);
    // top-left pixel: tile 0 = byte 0 of bin = index 0; tile 0 pixel (0,0) = index of PNG tile0(0,0)
    const topLeftIndex = img.indices[0]!;
    const expected = pal[topLeftIndex === 0 ? 0 : topLeftIndex - 112];
    const at = (x: number, y: number) => { const i = (y * 512 + x) * 4; return [withBase.raster.data[i]!, withBase.raster.data[i+1]!, withBase.raster.data[i+2]!, withBase.raster.data[i+3]!]; };
    expect(at(0, 0)).toEqual([expected!.r, expected!.g, expected!.b, 255]);
    const noBase = composeTilemapArt({ png, pal, bin });
    expect(noBase.ok).toBe(false);
    expect(noBase.ok ? null : noBase.code).toBe("ART_PAL_RANGE");
  });
});

describe("real1b: loadGbaRegionMap on an assembled subject project", () => {
  const c = `#define MAP_WIDTH 28\n` +
    `#define MAP_HEIGHT 15\n` +
    `#define MAPCURSOR_X_MIN 1\n` +
    `#define MAPCURSOR_Y_MIN 2\n` +
    `#include "data/region_map/region_map_layout_johto.h"\n` +
    `static const u16 sRegionMapBg_Pal[] = INCBIN_U16("graphics/pokenav/region_map/map.gbapal");\n` +
    `static const u32 sRegionMapBg_GfxLZ[] = INCBIN_U32("graphics/pokenav/region_map/map.8bpp.lz");\n` +
    `static const u32 sRegionMapBg_TilemapLZ[] = INCBIN_U32("graphics/pokenav/region_map/map.bin.lz");\n`;

  it("one Johto page, label Johto, art null (no art stem matches Johto)", () => {
    const root = tree({
      "src/region_map.c": c,
      "src/data/region_map/region_map_layout_johto.h": readFileSync(new URL("src/data/region_map/region_map_layout_johto.h", FIX), "utf8"),
      "graphics/pokenav/region_map/map.png": png,
      "graphics/pokenav/region_map/map.pal": readFileSync(new URL("graphics/pokenav/region_map/map.pal", FIX)),
      "graphics/pokenav/region_map/map.bin": bin,
    });
    const r = loadGbaRegionMap(root);
    expect(r.pages.map(p => [p.id, p.label])).toEqual([["sRegionMap_MapSectionLayout_Johto", "Johto"]]);
    const page = r.pages[0]!;
    expect(page.art).toBeNull();
    expect(r.findings.filter(f => f.code === "ART_PAL_MISSING")).toHaveLength(0);
  });

  it("renamed Main page: art stem map, palBase 112, one ART_PAL_OFFSET, render ok 512x512", () => {
    const layout = readFileSync(new URL("src/data/region_map/region_map_layout_johto.h", FIX), "utf8")
      .replace("sRegionMap_MapSectionLayout_Johto", "sRegionMap_MapSectionLayout");
    const root = tree({
      "src/region_map.c": c.replace("region_map_layout_johto.h", "region_map_layout.h"),
      "src/data/region_map/region_map_layout.h": layout,
      "graphics/pokenav/region_map/map.png": png,
      "graphics/pokenav/region_map/map.pal": readFileSync(new URL("graphics/pokenav/region_map/map.pal", FIX)),
      "graphics/pokenav/region_map/map.bin": bin,
    });
    const r = loadGbaRegionMap(root);
    expect(r.pages.map(p => [p.id, p.label])).toEqual([["sRegionMap_MapSectionLayout", "Main"]]);
    const page = r.pages[0]!;
    expect(page.art!.stem).toBe("graphics/pokenav/region_map/map");
    expect(page.art!.palBase).toBe(112);
    const off = r.findings.filter(f => f.code === "ART_PAL_OFFSET");
    expect(off).toHaveLength(1);
    expect(off[0]!.severity).toBe("finding");
    expect(off[0]!.message).toContain("112");
    const rendered = renderGbaRegionMapPage(root, page);
    if (rendered === null || !rendered.ok) throw new Error("render failed");
    expect(rendered.raster.width).toBe(512); expect(rendered.raster.height).toBe(512);
  });
});
