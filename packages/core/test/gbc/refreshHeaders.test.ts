// Plan 3 row 2c (spec H5): GbcProject.refreshHeaders() updates the six header fields in place, against a TEMPORARY copy of the subject.
import { afterAll, beforeAll, describe, expect } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { openGbcProject } from "../../src/gbc/project.js";
import { GBC_SUBJECT_ROOT, copyGbcSubjectToTemp, hasGbcProject, itWithGbcCorpus, removeTemp } from "./helpers/corpus.js";

const GYM = "\tmap OlivineGym, TILESET_CHAMPIONS_ROOM, INDOOR, LANDMARK_OLIVINE_CITY, MUSIC_GYM, TRUE, PALETTE_DAY, FISHGROUP_SHORE";
const GYM_NEW = "\tmap OlivineGym, TILESET_CHAMPIONS_ROOM, GATE, LANDMARK_AZALEA_TOWN, MUSIC_VIOLET_CITY, FALSE, PALETTE_NITE, FISHGROUP_OCEAN";

describe("GbcProject.refreshHeaders", () => {
  let tmp = "";
  beforeAll(() => { if (hasGbcProject(GBC_SUBJECT_ROOT)) tmp = copyGbcSubjectToTemp(); }, 120_000);
  afterAll(() => { if (tmp) removeTemp(tmp); });

  itWithGbcCorpus("re-reads maps.asm and updates the six fields on the SAME GbcMap objects", () => {
    const proj = openGbcProject(tmp);
    const maps = proj.maps;
    const before = [...proj.maps];
    const gym = proj.map("OlivineGym");
    const others = before.filter(m => m.name !== "OlivineGym").map(m => ({ ...m }));
    const path = `${tmp}/data/maps/maps.asm`;
    const text = readFileSync(path, "utf8");
    expect(text).toContain(GYM);
    writeFileSync(path, text.replace(GYM, GYM_NEW));

    // Not refreshed yet: the project still holds what it opened with.
    expect(gym.music).toBe("MUSIC_GYM");
    proj.refreshHeaders();

    expect(proj.maps).toBe(maps);
    expect(proj.maps).toHaveLength(before.length);
    for (let i = 0; i < before.length; i++) expect(proj.maps[i]).toBe(before[i]);
    expect(proj.map("OlivineGym")).toBe(gym);
    expect(gym).toMatchObject({
      tileset: "TILESET_CHAMPIONS_ROOM", environment: "GATE", landmark: "LANDMARK_AZALEA_TOWN", music: "MUSIC_VIOLET_CITY",
      phoneFlag: "FALSE", palette: "PALETTE_NITE", fishGroup: "FISHGROUP_OCEAN",
    });
    // Every other map reads exactly as before.
    expect(before.filter(m => m.name !== "OlivineGym").map(m => ({ ...m }))).toEqual(others);
  });
});
