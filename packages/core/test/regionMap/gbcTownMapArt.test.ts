import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadGbcRegionMap, renderGbcRegionMapPage } from "../../src/gbc/load/regionMap.js";
import { composeGbcTownMap, type Raster } from "../../src/regionMap/compose.js";
import { PAL, TOWN_MAP_FILES, tilemap, tilesPng, writeTownMap } from "../helpers/gbcTownMap.js";

const JOHTO = "gfx/pokegear/johto.bin";
const KANTO = "gfx/pokegear/kanto.bin";
const PNG = "gfx/pokegear/town_map.png";
const PALMAP = "gfx/pokegear/town_map_palette_map.asm";
const PALFILE = "gfx/pokegear/pokegear.pal";

const roots: string[] = [];
afterAll(() => roots.forEach(r => rmSync(r, { recursive: true, force: true })));

function project(edit: Record<string, string | Buffer | null> = {}) {
  const root = mkdtempSync(join(tmpdir(), "pokemap-gbcart-"));
  roots.push(root);
  writeTownMap(root, edit);
  const model = loadGbcRegionMap(root);
  const art = model.findings.filter(f => f.path.startsWith("gfx/")).map(f => `${f.severity}:${f.code}:${f.path}`);
  return { root, model, art };
}

const rgb = (r: Raster, x: number, y: number): number[] => Array.from(r.data.slice((y * r.width + x) * 4, (y * r.width + x) * 4 + 4));

function draw(root: string, page: number): Raster {
  const res = renderGbcRegionMapPage(root, loadGbcRegionMap(root).pages[page]!);
  if (!res?.ok) throw new Error(res?.message ?? "no art");
  return res.raster;
}

/** The first four pixels of the 8 x 8 map cell (tx, ty), one for each shade of its tile. */
const cell = (r: Raster, tx: number, ty: number): number[][] => [0, 1, 2, 3].map(i => rgb(r, tx * 8 + i, ty * 8 + 7));

describe("Crystal town map art", () => {
  it("draws 160 x 144 with each tile's own pixels and palette, shade 0 first", () => {
    const r = draw(project().root, 0);
    expect([r.width, r.height, r.data.length]).toEqual([160, 144, 160 * 144 * 4]);
    // 5-bit to 8-bit: 0 0, 5 41, 8 66, 15 123, 16 132, 24 198, 25 206, 31 255.
    // Tile 0, palette 0, shades 0 1 2 3.
    expect(cell(r, 0, 0)).toEqual([[0, 0, 255, 255], [0, 66, 255, 255], [0, 132, 255, 255], [0, 198, 255, 255]]);
    // Tile 1 at (1, 0), palette 1, shades 1 2 3 0.
    expect(cell(r, 1, 0)).toEqual([[41, 66, 255, 255], [41, 132, 255, 255], [41, 198, 255, 255], [41, 0, 255, 255]]);
    // Tile 2 (second PNG row) at (0, 1), palette 3, shades 2 3 0 1.
    expect(cell(r, 0, 1)).toEqual([[123, 132, 255, 255], [123, 198, 255, 255], [123, 0, 255, 255], [123, 66, 255, 255]]);
    // Tile 3 at (1, 1), palette 5, shades 3 0 1 2.
    expect(cell(r, 1, 1)).toEqual([[206, 198, 255, 255], [206, 0, 255, 255], [206, 66, 255, 255], [206, 132, 255, 255]]);
  });

  it("keeps each tile's rows apart", () => {
    // Tile 0, column 0: shade 1 in the top row, shade 0 below it.
    const r = draw(project().root, 0);
    expect([rgb(r, 0, 0), rgb(r, 0, 1)]).toEqual([[0, 66, 255, 255], [0, 0, 255, 255]]);
  });

  it("drops an unpaired last palette name, as the game's macro does", () => {
    const map = String(TOWN_MAP_FILES[PALMAP]).replace("MOUNTAIN, MOUNTAIN, MOUNTAIN, MOUNTAIN", "MOUNTAIN, MOUNTAIN, MOUNTAIN, MOUNTAIN, POI");
    const { root, art } = project({ [PALMAP]: map, [PNG]: tilesPng(16, 1), [JOHTO]: tilemap({ 0: 8 }) });
    expect(art).toEqual([]);
    // Tile 8 is the first of the second line: MOUNTAIN (palette 2, R 82), not the dropped POI.
    expect(rgb(draw(root, 0), 0, 7)[0]).toBe(82);
  });

  it("gives tile ids from $60 up palette 0", () => {
    // 97 tiles in one row: tile $5f takes palette 2 (R 82), tile $60 palette 0 (R 0). (95 % 4 = 3, 96 % 4 = 0.)
    const r = draw(project({ [PNG]: tilesPng(97, 1), [JOHTO]: tilemap({ 0: 0x5f, 1: 0x60 }) }).root, 0);
    expect(rgb(r, 0, 7)).toEqual([82, 198, 255, 255]);
    expect(rgb(r, 8, 7)).toEqual([0, 0, 255, 255]);
  });

  it("gives both pages their art reference and lists every file with its liveness and hash", () => {
    const { model, art } = project();
    expect(art).toEqual([]);
    expect(model.pages.map(p => p.art)).toEqual(["johto", "kanto"].map(stem => ({
      stem, png: PNG, pal: PALFILE, palMap: PALMAP, bin: `gfx/pokegear/${stem}.bin`, widthPx: 160, heightPx: 144, palBase: 0,
    })));
    expect(model.sources.filter(s => s.kind === "art").map(s => [s.path, s.liveness, s.rawSha256])).toEqual(
      [JOHTO, KANTO, PNG, PALMAP, PALFILE].map(path => [path, "unknown", createHash("sha256").update(TOWN_MAP_FILES[path]!).digest("hex")]),
    );
  });

  it("counts an INCBIN of the built tiles and tilemaps as included", () => {
    const { root } = project();
    mkdirSync(join(root, "gfx"), { recursive: true });
    writeFileSync(join(root, "gfx/font.asm"), `INCBIN "gfx/pokegear/town_map.2bpp.lz"\nINCBIN "${JOHTO}"\n`);
    const live = loadGbcRegionMap(root).sources.filter(s => s.kind === "art").map(s => s.liveness);
    expect(live).toEqual(["included", "unreferenced", "included", "unreferenced", "unreferenced"]);
  });

  it("counts an INCBIN on its label's own line as included, but not a commented-out one", () => {
    const { root } = project();
    mkdirSync(join(root, "gfx"), { recursive: true });
    writeFileSync(join(root, "gfx/font.asm"), `TownMapGFX: INCBIN "gfx/pokegear/town_map.2bpp.lz"\nJohtoMap::INCBIN "${JOHTO}"\n; KantoMap: INCBIN "${KANTO}"\n`);
    const live = loadGbcRegionMap(root).sources.filter(s => s.kind === "art").map(s => s.liveness);
    expect(live).toEqual(["included", "unreferenced", "included", "unreferenced", "unreferenced"]);
  });

  it.each([
    [{ [PALFILE]: null, [PALMAP]: null }, [`finding:ART_PAL_MISSING:${PALFILE}`, `finding:ART_PAL_MISSING:${PALMAP}`]],
    [{ [PALFILE]: "; nothing\n", [PALMAP]: "\ttownmappals NOPE, NOPE\n" }, [`finding:ART_PAL_UNREADABLE:${PALFILE}`, `finding:ART_PAL_UNREADABLE:${PALMAP}`]],
    [{ [PALFILE]: "; nothing\n", [PALMAP]: null }, [`finding:ART_PAL_UNREADABLE:${PALFILE}`, `finding:ART_PAL_MISSING:${PALMAP}`]],
  ])("reports each of two bad colour files (%#)", (edit, expected) => {
    const { root, art } = project(edit);
    expect(art).toEqual(expected);
    expect(cell(draw(root, 0), 0, 0).map(c => c[0])).toEqual([255, 170, 85, 0]);
  });

  const fivePalettes = PAL.split("\n").slice(0, 20).join("\n");

  it("reports a short .pal and a later error in the palette map in one load", () => {
    const map = `${String(TOWN_MAP_FILES[PALMAP])}\ttownmappals NOPE, NOPE\n`;
    const { art } = project({ [PALFILE]: fivePalettes, [PALMAP]: map });
    expect(art).toEqual([`finding:ART_PAL_UNREADABLE:${PALFILE}`, `finding:ART_PAL_UNREADABLE:${PALMAP}`]);
  });

  it("accepts five palettes when the palette map names no sixth", () => {
    const map = String(TOWN_MAP_FILES[PALMAP]).replaceAll(/(?<=townmappals.*)POI_MTN/g, "POI");
    const { root, art } = project({ [PALFILE]: fivePalettes, [PALMAP]: map });
    expect(art).toEqual([]);
    expect(rgb(draw(root, 0), 8, 7)).toEqual([41, 66, 255, 255]);
  });

  it.each([
    ["360 bytes", tilemap().subarray(0, 360)],
    ["362 bytes", Buffer.concat([tilemap(), Buffer.from([0xff])])],
    ["a wrong last byte", Buffer.concat([tilemap().subarray(0, 360), Buffer.from([0])])],
    ["an id beyond the PNG", tilemap({ 359: 4 })],
  ])("refuses a tilemap with %s as ART_SHAPE, for that page only", (_, bin) => {
    const { model, art } = project({ [JOHTO]: bin });
    expect(art).toEqual([`defect:ART_SHAPE:${JOHTO}`]);
    expect(model.pages.map(p => p.art?.stem ?? null)).toEqual([null, "kanto"]);
    expect(composeGbcTownMap({ png: tilesPng(2, 2), bin, colours: null })).toMatchObject({ ok: false, code: "ART_SHAPE" });
  });

  it("refuses a PNG it cannot read", () => {
    const { model, art } = project({ [PNG]: Buffer.from("not a png at all, much too short to be one") });
    expect(art).toEqual([`defect:ART_PNG_UNREADABLE:${PNG}`, `defect:ART_PNG_UNREADABLE:${PNG}`]);
    expect(model.pages.map(p => p.art)).toEqual([null, null]);
  });

  it.each([
    [JOHTO, [`defect:ART_SHAPE:${JOHTO}`], [null, "kanto"]],
    [KANTO, [`defect:ART_SHAPE:${KANTO}`], ["johto", null]],
    [PNG, [`defect:ART_PNG_UNREADABLE:${PNG}`, `defect:ART_PNG_UNREADABLE:${PNG}`], [null, null]],
    [PALFILE, [`finding:ART_PAL_MISSING:${PALFILE}`], ["johto", "kanto"]],
    [PALMAP, [`finding:ART_PAL_MISSING:${PALMAP}`], ["johto", "kanto"]],
  ])("reports a missing %s and hashes it as empty", (path, expected, stems) => {
    const { model, art } = project({ [path]: null });
    expect(art).toEqual(expected);
    expect(model.pages.map(p => p.art?.stem ?? null)).toEqual(stems);
    expect(model.sources.find(s => s.path === path)).toMatchObject({ rawSha256: "" });
  });

  it.each([
    [PALFILE, "; nothing\n"],
    [PALFILE, "\tRGB 1, 2\n"],
    [PALFILE, fivePalettes], // the map names six
    [PALFILE, PAL.replace("RGB 0, 0, 31", "RGB 32, 0, 31")],
    [PALMAP, "\tconst_def -1\n\tconst PAL_TOWNMAP_BORDER\n\ttownmappals BORDER, BORDER\n"],
    [PALMAP, "\ttownmappals NOPE, NOPE\n"],
    [PALMAP, "\tconst_def\n\tconst PAL_TOWNMAP_BORDER\n\ttownmappals BORDER, BORDER\n"],
  ])("draws grey and says so when %s is unusable (%#)", (path, text) => {
    const { root, art } = project({ [path]: text });
    expect(art).toEqual([`finding:ART_PAL_UNREADABLE:${path}`]);
    const r = draw(root, 0);
    // Tile 0 then tile 2, shades 0 1 2 3 and 2 3 0 1.
    expect(cell(r, 0, 0).map(c => c[0])).toEqual([255, 170, 85, 0]);
    expect(cell(r, 0, 1)).toEqual([[85, 85, 85, 255], [0, 0, 0, 255], [255, 255, 255, 255], [170, 170, 170, 255]]);
  });
});
