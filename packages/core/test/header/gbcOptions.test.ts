import { expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadGbcHeaderOptions } from "../../src/header/gbcOptions.js";
import { subjectSnapshot } from "../helpers/subjectSnapshot.js";

const { gbc } = subjectSnapshot();
const corpus = it.skipIf(!gbc);
corpus("loads header constants from the GBC subject", () => {
  const options = loadGbcHeaderOptions(gbc!);
  const read = (file: string) => readFileSync(join(gbc!, "constants", file), "utf8");
  expect(options.environment).toEqual(["TOWN", "ROUTE", "INDOOR", "CAVE", "ENVIRONMENT_5", "GATE", "DUNGEON"]);
  expect(options.palette).toEqual(["PALETTE_AUTO", "PALETTE_DAY", "PALETTE_NITE", "PALETTE_MORN", "PALETTE_DARK"]);
  expect(options.fishingGroup).toEqual(expect.arrayContaining(["FISHGROUP_SHORE", "FISHGROUP_OCEAN"]));
  expect(options.fishingGroup.every(n => n.startsWith("FISHGROUP_"))).toBe(true);
  expect(options.landmark).toContain("LANDMARK_NEW_BARK_TOWN");
  expect(options.music).toEqual(expect.arrayContaining(["MUSIC_NEW_BARK_TOWN", "MUSIC_NONE"]));
  expect(options.landmark.length).toBe([...read("landmark_constants.asm").matchAll(/^\s*const\s+LANDMARK_/gm)].length);
  expect(options.music.length).toBe([...read("music_constants.asm").matchAll(/^\s*const\s+MUSIC_/gm)].length);
});
it("stops blocks and handles missing files", () => {
  const root = mkdtempSync(join(tmpdir(), "pokemap-header-gbc-"));
  try {
    const dir = join(root, "constants"); mkdirSync(dir);
    writeFileSync(join(dir, "map_data_constants.asm"), ["const BEFORE", "const_def 1", "const TOWN ; comment", "const ROUTE", "DEF NUM_ENVIRONMENTS EQU 2", "const AFTER", "const PALETTE_AUTO", "const PALETTE_DAY", "const PAL_OTHER", "const PALETTE_LATE", "const FISHGROUP_SHORE", "const FISHGROUP_SHORE"].join("\n"));
    writeFileSync(join(dir, "landmark_constants.asm"), "const LANDMARK_HOME\nconst LANDMARK_HOME\nconst LANDMARK_COUNT\n");
    expect(loadGbcHeaderOptions(root)).toEqual({ environment: ["TOWN", "ROUTE"], palette: ["PALETTE_AUTO", "PALETTE_DAY"],
      fishingGroup: ["FISHGROUP_SHORE"], landmark: ["LANDMARK_HOME"], music: [], phoneFlag: ["FALSE", "TRUE"] });
    rmSync(join(dir, "map_data_constants.asm"));
    expect(loadGbcHeaderOptions(root)).toMatchObject({ environment: [], palette: [], fishingGroup: [] });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
