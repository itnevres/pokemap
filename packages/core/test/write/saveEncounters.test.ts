import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setEncounterSlot, applyEncounterEdits, addEncounterMethod, setEncounterRate } from "../../src/edit/encounters.js";
import { commitSave, planSave, prepareSave, type EditSession } from "../../src/write/save.js";
import { projectPaths } from "../../src/config/paths.js";
import { encodeBlocks } from "../../src/load/blocks.js";
import { parseMap } from "../../src/load/maps.js";
import type { Layout } from "../../src/model/types.js";
import type { Project } from "../../src/project.js";
import { stubProject, stubTileset } from "../helpers/stubProject.js";

const wild = `{
  "wild_encounter_groups": [
    {
      "label": "gWildMonHeaders",
      "fields": [
        {
          "type": "fishing_mons",
          "encounter_rates": [
            70,
            30
          ]
        }
      ],
      "encounters": [
        {
          "map": "MAP_TEST",
          "base_label": "gTest",
          "land_mons": {
            "encounter_rate": 20,
            "mons": [
              {
                "min_level": 5,
                "max_level": 5,
                "species": "SPECIES_X"
              }
            ]
          }
        }
      ]
    }
  ]
}
`;
const mapJson = `{
  "id": "MAP_TEST",
  "name": "Test",
  "layout": "LAYOUT_TEST",
  "music": "MUS_TEST",
  "object_events": [],
  "warp_events": [],
  "coord_events": [],
  "bg_events": []
}
`;
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "pokemap-save-encounters-"));
  roots.push(root);
  const paths = projectPaths(root);
  mkdirSync(join(root, "src/data"), { recursive: true });
  mkdirSync(paths.mapDir("Test"), { recursive: true });
  writeFileSync(paths.wildEncountersJson, wild);
  writeFileSync(paths.mapJson("Test"), mapJson);
  const layout: Layout = {
    id: "LAYOUT_TEST", name: "Test", width: 1, height: 1, borderWidth: 1, borderHeight: 1,
    primaryTileset: "x", secondaryTileset: "y", blockdataFilepath: "map.bin", borderFilepath: "border.bin",
  };
  const proj = stubProject({
    paths,
    constants: { metatilesTotal: 1024 } as Project["constants"],
    splitFor: () => ({ version: "emerald", tiles: 512, metatiles: 512, pals: 6 }),
    tileset: () => stubTileset("stub", 512),
  });
  const blocks = [{ metatileId: 1, collision: 0, elevation: 0 }];
  const border = [{ metatileId: 0, collision: 0, elevation: 0 }];
  writeFileSync(join(root, "map.bin"), encodeBlocks(blocks, proj.profile));
  writeFileSync(join(root, "border.bin"), encodeBlocks(border, proj.profile));
  const map = parseMap(mapJson);
  const session: EditSession = {
    mapName: "Test", layout, blocks, border, map, originalBlocks: structuredClone(blocks), originalMap: structuredClone(map),
    originalMapJson: mapJson, jsonEdits: [], insertOps: [], removeOps: [], isDirty: false,
  };
  setEncounterSlot(proj, session, { baseLabel: "gTest", method: "land_mons", slot: 0, field: "species", value: "SPECIES_Y" }, ["SPECIES_X", "SPECIES_Y"]);
  return { root, proj, session, paths };
}

describe("encounter save integration", () => {
  it("plans exactly the encounter change and prepares the exact splice bytes", () => {
    const { proj, session, paths } = fixture();
    const plan = planSave(proj, session);
    expect(plan.refusals).toEqual([]);
    expect(plan.changes).toEqual([{ path: paths.wildEncountersJson, kind: "json", summary: "wild_encounters.json -- 1 encounter edit" }]);
    const entries = prepareSave(proj, session);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.path).toBe(paths.wildEncountersJson);
    expect(entries[0]!.before).toEqual(Buffer.from(wild));
    expect(entries[0]!.after.toString("utf8")).toBe(applyEncounterEdits(session.encounterEdits!));
    expect(entries[0]!.after.toString("utf8")).toBe(wild.replace('"species": "SPECIES_X"', '"species": "SPECIES_Y"'));
    expect(readFileSync(paths.wildEncountersJson, "utf8")).toBe(wild);
  });

  it("orders encounter writes after map JSON and before scripts, and counts inserts", () => {
    const { proj, session, paths, root } = fixture();
    addEncounterMethod(proj, session, { baseLabel: "gTest", method: "fishing_mons", rate: 35, species: "SPECIES_Y", level: 7 }, ["SPECIES_Y"]);
    session.jsonEdits.push({ path: ["music"], value: "MUS_NEW" });
    const script = join(root, "scripts.inc");
    writeFileSync(script, "old\n");
    session.scriptAppends = [{ path: script, text: "New:\n  end\n" }];
    expect(planSave(proj, session).changes).toContainEqual({ path: paths.wildEncountersJson, kind: "json", summary: "wild_encounters.json -- 2 encounter edits" });
    expect(prepareSave(proj, session).map((entry) => entry.path)).toEqual([paths.mapJson("Test"), paths.wildEncountersJson, script]);
  });

  it.each(["changed", "missing"])("rechecks %s encounter bytes at commit and writes nothing", (mode) => {
    const { proj, session, paths, root } = fixture();
    session.jsonEdits.push({ path: ["music"], value: "MUS_NEW" });
    session.blocks[0]!.metatileId = 2;
    const script = join(root, "scripts.inc");
    writeFileSync(script, "old\n");
    session.scriptAppends = [{ path: script, text: "New:\n  end\n" }];
    const mapBefore = readFileSync(paths.mapJson("Test"));
    const blocksBefore = readFileSync(join(root, "map.bin"));
    const borderBefore = readFileSync(join(root, "border.bin"));
    const plan = planSave(proj, session);
    const prepared = prepareSave(proj, session);
    expect(plan.refusals).toEqual([]);
    if (mode === "missing") rmSync(paths.wildEncountersJson);
    else writeFileSync(paths.wildEncountersJson, wild + " ");
    expect(planSave(proj, session).refusals).toContainEqual({
      code: "encounters-changed-on-disk", subject: paths.wildEncountersJson, path: paths.wildEncountersJson,
      message: `${paths.wildEncountersJson} changed on disk or cannot be read.`, fix: "Reopen the map before saving.",
    });
    expect(() => commitSave(proj, plan, prepared)).toThrow("encounters-changed-on-disk");
    expect(readFileSync(paths.mapJson("Test"))).toEqual(mapBefore);
    expect(readFileSync(join(root, "map.bin"))).toEqual(blocksBefore);
    expect(readFileSync(join(root, "border.bin"))).toEqual(borderBefore);
    expect(readFileSync(script, "utf8")).toBe("old\n");
    if (mode === "changed") expect(readFileSync(paths.wildEncountersJson, "utf8")).toBe(wild + " ");
  });

  it("commits encounter bytes only into the temporary project", () => {
    const { proj, session, paths } = fixture();
    commitSave(proj, planSave(proj, session));
    expect(readFileSync(paths.wildEncountersJson, "utf8")).toBe(wild.replace('"species": "SPECIES_X"', '"species": "SPECIES_Y"'));
    expect(readFileSync(paths.mapJson("Test"), "utf8")).toBe(mapJson);
  });

  it("does not plan, prepare or guard encounter writes after a complete reversion", () => {
    const { proj, session, paths } = fixture();
    setEncounterSlot(proj, session, { baseLabel: "gTest", method: "land_mons", slot: 0, field: "species", value: "SPECIES_X" }, ["SPECIES_X"]);
    writeFileSync(paths.wildEncountersJson, wild + " ");
    expect(planSave(proj, session).changes).toEqual([]);
    expect(planSave(proj, session).refusals).toEqual([]);
    expect(prepareSave(proj, session)).toEqual([]);
  });

  it("guards insert-only changes against on-disk drift", () => {
    const { proj, session, paths } = fixture();
    setEncounterSlot(proj, session, { baseLabel: "gTest", method: "land_mons", slot: 0, field: "species", value: "SPECIES_X" }, ["SPECIES_X"]);
    addEncounterMethod(proj, session, { baseLabel: "gTest", method: "fishing_mons", rate: 35, species: "SPECIES_Y", level: 7 }, ["SPECIES_Y"]);
    setEncounterRate(proj, session, { baseLabel: "gTest", method: "fishing_mons", value: 40 });
    const plan = planSave(proj, session);
    writeFileSync(paths.wildEncountersJson, wild + "\n");
    expect(() => commitSave(proj, plan)).toThrow("encounters-changed-on-disk");
    expect(readFileSync(paths.wildEncountersJson, "utf8")).toBe(wild + "\n");
  });
});
