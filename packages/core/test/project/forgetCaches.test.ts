import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gbcWildNames, loadGbcWildData } from "../../src/gbc/load/encounters.js";
import { openGbcProject } from "../../src/gbc/project.js";
import { openProject } from "../../src/project.js";
import { makeGbaFixture } from "../blockEdit/gbaFixture.js";
import { GBC_SUBJECT_ROOT, copyGbcSubjectToTemp, hasGbcProject, gbcCorpusRoots, gbcWildLoadableRoots, itWithGbcCorpus, removeTemp } from "../gbc/helpers/corpus.js";

const encountersJson = (minLevel: number): string => JSON.stringify({
  wild_encounter_groups: [{
    label: "gWildMonHeaders",
    for_maps: true,
    fields: [{ type: "land_mons", encounter_rates: [100] }],
    encounters: [{ map: "MAP_X", base_label: "gX", land_mons: { encounter_rate: 20, mons: [{ min_level: minLevel, max_level: 9, species: "SPECIES_A" }] } }],
  }],
}, null, 2);

/** Replaces the first `db <rate>` (whitespace-insensitive) with `db <next>`; String.raw keeps every backslash. */
function replaceFirstRate(text: string, rate: string, next: string): string {
  const escaped = rate.trim().split(/\s+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)).join(String.raw`\s+`);
  return text.replace(new RegExp(String.raw`(db\s+)${escaped}`), (_m, head: string) => head + next);
}

describe("Project.forgetEncounters", () => {
  let root = "";
  beforeAll(() => {
    root = makeGbaFixture();
    mkdirSync(join(root, "src/data"), { recursive: true });
    writeFileSync(join(root, "src/data/wild_encounters.json"), encountersJson(5));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it("serves the cached parse until forgotten, then re-reads the changed file", () => {
    const proj = openProject(root);
    const level = (): number | undefined => proj.encounters().forMap("MAP_X")[0]?.methods.land_mons?.mons[0]?.minLevel;
    expect(level()).toBe(5);
    expect(proj.encounters()).toBe(proj.encounters());

    writeFileSync(join(root, "src/data/wild_encounters.json"), encountersJson(7));
    expect(level()).toBe(5); // still the cached parse: without forgetEncounters nothing re-reads

    proj.forgetEncounters();
    expect(level()).toBe(7);
    expect(proj.encounters()).toBe(proj.encounters()); // and the new parse is cached again
  });
});

describe("GbcProject.forgetWild", () => {
  let tmp = "";
  const grassFile = "data/wild/johto_grass.asm";
  beforeAll(() => { if (hasGbcProject(GBC_SUBJECT_ROOT)) tmp = copyGbcSubjectToTemp(); });
  afterAll(() => { if (tmp) removeTemp(tmp); });

  itWithGbcCorpus("wild() stays cached after a file edit until forgetWild(), which leaves proj.maps alone", () => {
    const proj = openGbcProject(tmp);
    const before = proj.wild();
    const maps = proj.maps;
    expect(proj.wild()).toBe(before);

    const path = join(tmp, grassFile);
    const text = readFileSync(path, "utf8");
    const firstRate = before.grass[0]!.rates.morn.raw;
    const edited = replaceFirstRate(text, firstRate, firstRate === "1 percent" ? "2 percent" : "1 percent");
    expect(edited).not.toBe(text);
    writeFileSync(path, edited);

    expect(proj.wild()).toBe(before);
    expect(proj.wild().grass[0]!.rates.morn.raw).toBe(firstRate);

    proj.forgetWild();
    expect(proj.wild()).not.toBe(before);
    expect(proj.wild().grass[0]!.rates.morn.raw).not.toBe(firstRate);
    expect(proj.maps).toBe(maps);
    expect(proj.wild()).toBe(proj.wild());
  });
});

describe("loadGbcWildData overrides and gbcWildNames", () => {
  itWithGbcCorpus("an override replaces the disk text for that path and leaves the disk file untouched", () => {
    const path = `${GBC_SUBJECT_ROOT}/data/wild/johto_grass.asm`;
    const disk = readFileSync(path, "utf8");
    const base = loadGbcWildData(GBC_SUBJECT_ROOT);
    const firstRate = base.grass[0]!.rates.morn.raw;
    const newRate = firstRate === "1 percent" ? "2 percent" : "1 percent";
    const edited = replaceFirstRate(disk, firstRate, newRate);
    expect(edited).not.toBe(disk);

    const staged = loadGbcWildData(GBC_SUBJECT_ROOT, new Map([["data/wild/johto_grass.asm", edited]]));
    expect(staged.grass[0]!.rates.morn.raw).toBe(newRate);
    expect(base.grass[0]!.rates.morn.raw).toBe(firstRate);
    expect(staged.grass.slice(1)).toEqual(base.grass.slice(1));
    expect(staged.fishGroups).toEqual(base.fishGroups);
    expect(readFileSync(path, "utf8")).toBe(disk);
    expect(loadGbcWildData(GBC_SUBJECT_ROOT, new Map()).grass[0]!.rates.morn.raw).toBe(firstRate);
  });

  itWithGbcCorpus("an override counts as present for the optional roam file even when the file is absent on disk", () => {
    const roamText = readFileSync(`${GBC_SUBJECT_ROOT}/data/wild/roammon_maps.asm`, "utf8");
    const dir = copyGbcSubjectToTemp();
    try {
      rmSync(join(dir, "data/wild/roammon_maps.asm"));
      expect(loadGbcWildData(dir).roamMaps).toEqual([]);
      const staged = loadGbcWildData(dir, new Map([["data/wild/roammon_maps.asm", roamText]]));
      expect(staged.roamMaps.length).toBeGreaterThan(0);
      expect(staged.roamMaps).toEqual(loadGbcWildData(GBC_SUBJECT_ROOT).roamMaps);
    } finally {
      removeTemp(dir);
    }
  });

  itWithGbcCorpus("gbcWildNames equals the names the loader parsed against", () => {
    const loadable = gbcWildLoadableRoots();
    expect(loadable).toContain(GBC_SUBJECT_ROOT); // the loop below cannot pass vacuously
    for (const root of loadable) {
      const { fishGroupNames, treemonSetNames } = gbcWildNames(root);
      const wild = loadGbcWildData(root);
      expect(fishGroupNames.length).toBeGreaterThan(3);
      expect(fishGroupNames).toEqual(wild.fishGroups.map((g) => g.constName));
      expect(treemonSetNames.length).toBeGreaterThan(3);
      expect(treemonSetNames).toEqual(wild.treemonSets.map((s) => s.constName));
      expect(fishGroupNames).not.toContain("FISHGROUP_NONE");
    }
  });

  itWithGbcCorpus("gbcWildNames still answers on a root the loader refuses (it reads only the constants files, never treemons.asm)", () => {
    const loadable = new Set(gbcWildLoadableRoots());
    for (const root of gbcCorpusRoots().filter((r) => !loadable.has(r))) {
      expect(() => loadGbcWildData(root), root).toThrow(/treemons\.asm/);
      const { fishGroupNames, treemonSetNames } = gbcWildNames(root);
      expect(fishGroupNames.length, root).toBeGreaterThan(3);
      expect(treemonSetNames.length, root).toBeGreaterThan(3);
      expect(fishGroupNames, root).not.toContain("FISHGROUP_NONE");
    }
  });

  itWithGbcCorpus("gbcWildNames honours an override of the constants file", () => {
    const text = readFileSync(`${GBC_SUBJECT_ROOT}/constants/map_data_constants.asm`, "utf8");
    const { fishGroupNames } = gbcWildNames(GBC_SUBJECT_ROOT);
    const dropped = fishGroupNames[fishGroupNames.length - 1]!;
    const trimmed = text.split(/\r?\n/).filter((line) => !new RegExp(String.raw`\b${dropped}\b`).test(line)).join("\n");
    expect(gbcWildNames(GBC_SUBJECT_ROOT, new Map([["constants/map_data_constants.asm", trimmed]])).fishGroupNames).not.toContain(dropped);
  });
});
