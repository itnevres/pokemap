import { expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadGbaHeaderOptions } from "../../src/header/gbaOptions.js";
import { subjectSnapshot } from "../helpers/subjectSnapshot.js";

const { gba } = subjectSnapshot();
const corpus = it.skipIf(!gba);
corpus("loads header constants from the GBA subject", () => {
  const options = loadGbaHeaderOptions(gba!);
  const read = (file: string) => readFileSync(join(gba!, "include/constants", file), "utf8");
  expect(options.music.length).toBe([...read("songs.h").matchAll(/^#define MUS_/gm)].length);
  expect(options.music.every(n => !n.startsWith("SE_"))).toBe(true);
  // The independent count excludes optionName's sentinel suffixes.
  const sections = [...read("region_map_sections.h").matchAll(/^#define (MAPSEC_\w+)[ 	]/gm)]
    .map(m => m[1]!).filter(n => !/_COUNT$|_START$|_END$/.test(n) && !n.startsWith("NUM_"));
  expect(options.regionMapSection.length).toBe(sections.length);
  const defines = (file: string, prefix: string) => [...read(file).matchAll(new RegExp(String.raw`^#define (${prefix}\w+)[ \t]`, "gm"))]
    .map(m => m[1]!).filter(n => !/_COUNT$|_START$|_END$/.test(n));
  expect(options.weather.length).toBe(defines("weather.h", "WEATHER_").length);
  expect(options.mapType.length).toBe(defines("map_types.h", "MAP_TYPE_").length);
  expect(options.battleScene.length).toBe(defines("map_types.h", "MAP_BATTLE_SCENE_").length);
  expect(options.weather).toEqual(expect.arrayContaining(["WEATHER_NONE", "WEATHER_SUNNY"]));
  expect(options.mapType).toContain("MAP_TYPE_TOWN");
  expect(options.battleScene).toContain("MAP_BATTLE_SCENE_NORMAL");
  expect(options.weather.some(n => n.startsWith("MAP_"))).toBe(false);
  expect(options.mapType.some(n => n.startsWith("MAP_BATTLE_SCENE_"))).toBe(false);
  expect(options.battleScene.some(n => n.startsWith("MAP_TYPE_"))).toBe(false);
});
it("filters and deduplicates constants and tolerates absent files", () => {
  const root = mkdtempSync(join(tmpdir(), "pokemap-header-gba-"));
  try {
    const dir = join(root, "include/constants"); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "songs.h"), "#define MUS_DUMMY 0\n#define SE_BEEP 1\n#define MUS_DUMMY 0\n#define MUS_COUNT 2\n");
    writeFileSync(join(dir, "weather.h"), "#define WEATHER_NONE 0\n#define MAP_TYPE_TOWN 1\n");
    writeFileSync(join(dir, "map_types.h"), "#define MAP_TYPE_TOWN 0\n#define MAP_BATTLE_SCENE_NORMAL 1\n");
    writeFileSync(join(dir, "region_map_sections.h"), "#define MAPSEC_NONE 0\n");
    expect(loadGbaHeaderOptions(root)).toEqual({ weather: ["WEATHER_NONE"], mapType: ["MAP_TYPE_TOWN"],
      battleScene: ["MAP_BATTLE_SCENE_NORMAL"], music: ["MUS_DUMMY", "MUS_COUNT"], regionMapSection: ["MAPSEC_NONE"] });
    rmSync(join(dir, "map_types.h"));
    expect(loadGbaHeaderOptions(root)).toMatchObject({ mapType: [], battleScene: [] });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
