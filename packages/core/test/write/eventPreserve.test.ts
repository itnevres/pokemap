import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planSave, commitSave, type EditSession } from "../../src/write/save.js";
import { encodeBlocks } from "../../src/load/blocks.js";
import { defaultProfile } from "../../src/config/engine.js";
import type { Block, Layout } from "../../src/model/types.js";
import { parseMap } from "../../src/load/maps.js";
import type { Project } from "../../src/project.js";
import { moveEvent } from "../../src/edit/events.js";

const profile = defaultProfile("pokeemerald");
const LAYOUT: Layout = {
  id: "LAYOUT_TEST", name: "Test_Layout", width: 2, height: 2,
  borderWidth: 2, borderHeight: 2, primaryTileset: "x", secondaryTileset: "y",
  borderFilepath: "border.bin", blockdataFilepath: "map.bin",
};

// Mixed one-line and multi-line objects, odd spacing: a re-serialise changes it.
const MAP_JSON_LF = `{
  "id": "MAP_TEST",
  "name": "Test",
  "layout": "LAYOUT_TEST",
  "music": "MUS_ROUTE101",
  "region_map_section": "MAPSEC_TEST",
  "map_type": "MAP_TYPE_ROUTE",
  "weather": "WEATHER_NONE",
  "connections": 0,
  "object_events": [
    { "graphics_id": "OBJ_A",   "x": 7, "y": 3, "elevation": 3 }
  ],
  "warp_events": [],
  "coord_events": [
    {
      "type": "weather",
      "x": 1,
      "y": 1,
      "elevation": 0,
      "weather": "COORD_EVENT_WEATHER_SUNNY",
      "var": "0",
      "var_value": "0"
    }
  ],
  "bg_events": [
    { "type": "secret_base", "x": 0, "y": 1, "elevation": 0, "secret_base_id": "SECRET_BASE_RED_CAVE1_1" }
  ]
}
`;

const roots: string[] = [];
afterEach(() => { for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true }); });

function stubProject(root: string): Project {
  const unused = (fn: string) => (): never => { throw new Error(`stub: ${fn} should not be called`); };
  return {
    paths: { root, mapJson: (n: string) => `${root}/${n}.json` } as unknown as Project["paths"],
    profile,
    constants: {
      tilesInPrimary: 512, tilesInPrimaryEmerald: 512,
      metatilesInPrimary: 512, metatilesInPrimaryEmerald: 512,
      palsInPrimary: 6, palsInPrimaryEmerald: 6,
      metatilesTotal: 1024,
    } as Project["constants"],
    layouts: [LAYOUT],
    groups: unused("groups") as unknown as Project["groups"],
    layoutByName: (n) => (n === LAYOUT.name ? LAYOUT : undefined),
    layoutById: (id) => (id === LAYOUT.id ? LAYOUT : undefined),
    layoutForMap: () => LAYOUT,
    splitFor: () => ({ version: "emerald", tiles: 512, metatiles: 512, pals: 6 }),
    tileset: (symbol: string) => ({
      symbol, isSecondary: symbol === LAYOUT.secondaryTileset,
      metatileCount: 100,
      tiles: {} as any, palettes: [], attributes: [], metatile: () => [], layerType: () => 0, behavior: () => 0,
    }),
    tilesetPaths: unused("tilesetPaths"),
    tilesetPathsUnchecked: unused("tilesetPathsUnchecked"),
    setTilesetOverlay: unused("setTilesetOverlay"),
    tilesetGeneration: 0,
    tilesetSymbols: () => [],
    map: unused("map"),
    forgetMap: unused("forgetMap"),
    mapNames: () => ["Test"],
    encounters: unused("encounters"),
    forgetEncounters: unused("forgetEncounters"),
  };
}

describe("unrelated save keeps weather triggers and secret bases byte-identical", () => {
  for (const [label, eol] of [["LF", "\n"], ["CRLF", "\r\n"]] as const) {
    it(`moving an object event changes only its x (${label})`, () => {
      const original = MAP_JSON_LF.replace(/\n/g, eol);
      const root = mkdtempSync(join(tmpdir(), "pokemap-pin-"));
      roots.push(root);
      const blocks: Block[] = Array.from({ length: 4 }, () => ({ metatileId: 1, collision: 0, elevation: 3 }));
      const border: Block[] = Array.from({ length: 4 }, () => ({ metatileId: 0, collision: 0, elevation: 0 }));
      writeFileSync(join(root, "map.bin"), encodeBlocks(blocks, profile));
      writeFileSync(join(root, "border.bin"), encodeBlocks(border, profile));
      writeFileSync(join(root, "Test.json"), original);
      const proj = stubProject(root);

      const map = parseMap(original);
      const moved = moveEvent(map, "object", 0, 9, 3); // y unchanged: only x differs
      const session: EditSession = {
        mapName: "Test", layout: LAYOUT, blocks, border, map: moved.map,
        originalBlocks: blocks, originalMap: map,
        originalMapJson: original, jsonEdits: moved.jsonEdits, insertOps: [], removeOps: [], isDirty: true,
      };
      commitSave(proj, planSave(proj, session));

      const expected = original.replace(`"x": 7`, `"x": 9`);
      expect(expected).not.toBe(original);
      expect(readFileSync(join(root, "Test.json"), "utf8")).toBe(expected);
    });
  }
});
