import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HeaderEditError, setHeaderField, type HeaderErrorCode } from "../../src/edit/header.js";
import { HEADER_KEYS, parseMap, type MapData } from "../../src/load/maps.js";
import type { GbaHeaderOptions } from "../../src/header/gbaOptions.js";
import { commitSave, planSave, prepareSave, type EditSession } from "../../src/write/save.js";
import { projectPaths } from "../../src/config/paths.js";
import { encodeBlocks } from "../../src/load/blocks.js";
import type { Layout } from "../../src/model/types.js";
import type { Project } from "../../src/project.js";
import { stubProject, stubTileset } from "../helpers/stubProject.js";

const MAP_JSON = `{
  "id": "MAP_TEST",
  "name": "Test",
  "layout": "LAYOUT_TEST",
  "music": "MUS_TEST",
  "weather": "WEATHER_SUNNY",
  "map_type": "MAP_TYPE_TOWN",
  "region_map_section": "MAPSEC_TEST",
  "battle_scene": "MAP_BATTLE_SCENE_NORMAL",
  "requires_flash": false,
  "allow_cycling": true,
  "allow_escaping": false,
  "allow_running": true,
  "show_map_name": true,
  "floor_number": 0,
  "connections": null,
  "object_events": [],
  "warp_events": [],
  "coord_events": [],
  "bg_events": []
}
`;
// MUS_TEST (the file's own value) is deliberately NOT in the music list: a hack constant.
const OPTIONS: GbaHeaderOptions = {
  weather: ["WEATHER_NONE", "WEATHER_SUNNY", "WEATHER_RAIN"],
  mapType: ["MAP_TYPE_TOWN", "MAP_TYPE_ROUTE"],
  battleScene: ["MAP_BATTLE_SCENE_NORMAL", "MAP_BATTLE_SCENE_GYM"],
  music: ["MUS_NEW", "MUS_OTHER"],
  regionMapSection: ["MAPSEC_TEST", "MAPSEC_NEW"],
};
const LAYOUT: Layout = {
  id: "LAYOUT_TEST", name: "Test", width: 1, height: 1, borderWidth: 1, borderHeight: 1,
  primaryTileset: "x", secondaryTileset: "y", blockdataFilepath: "map.bin", borderFilepath: "border.bin",
};

function sessionFor(text: string, cached: MapData = parseMap(text)): EditSession {
  const blocks = [{ metatileId: 1, collision: 0, elevation: 0 }];
  return {
    mapName: "Test", layout: LAYOUT, blocks, border: [{ metatileId: 0, collision: 0, elevation: 0 }],
    map: cached, originalBlocks: structuredClone(blocks), originalMap: structuredClone(cached),
    originalMapJson: text, jsonEdits: [], insertOps: [], removeOps: [], isDirty: false,
  };
}

function refusal(session: EditSession, key: string, value: unknown): HeaderEditError {
  try { setHeaderField(session, key, value, OPTIONS); } catch (error) {
    expect(error).toBeInstanceOf(HeaderEditError);
    return error as HeaderEditError;
  }
  throw new Error("expected a refusal");
}

describe("parseMap header", () => {
  it("reads the ten scalars with their types", () => {
    expect(parseMap(MAP_JSON).header).toEqual({
      music: "MUS_TEST", weather: "WEATHER_SUNNY", map_type: "MAP_TYPE_TOWN", region_map_section: "MAPSEC_TEST",
      battle_scene: "MAP_BATTLE_SCENE_NORMAL", requires_flash: false, allow_cycling: true, allow_escaping: false,
      allow_running: true, show_map_name: true,
    });
  });
  it("leaves an absent key undefined and a wrong-typed key undefined (never coerced)", () => {
    const text = MAP_JSON.replace('  "show_map_name": true,\n', "").replace('"allow_running": true', '"allow_running": "yes"').replace('"music": "MUS_TEST"', '"music": 5');
    const header = parseMap(text).header;
    expect(header.show_map_name).toBeUndefined();
    expect("show_map_name" in header).toBe(false);
    expect(header.allow_running).toBeUndefined();
    expect(header.music).toBeUndefined();
    expect(header.requires_flash).toBe(false);
    expect(header.weather).toBe("WEATHER_SUNNY");
  });
  it("is empty for a file with none of the keys", () => {
    expect(parseMap('{"id":"M","name":"N","layout":"L"}').header).toEqual({});
  });
});

describe("setHeaderField", () => {
  it("stages a string key and mirrors it into header and the legacy field", () => {
    const session = sessionFor(MAP_JSON);
    setHeaderField(session, "weather", "WEATHER_RAIN", OPTIONS);
    expect(session.jsonEdits).toEqual([{ path: ["weather"], value: "WEATHER_RAIN" }]);
    expect(session.map.header.weather).toBe("WEATHER_RAIN");
    expect(session.map.weather).toBe("WEATHER_RAIN");
  });
  it("stages a boolean key", () => {
    const session = sessionFor(MAP_JSON);
    setHeaderField(session, "allow_running", false, OPTIONS);
    expect(session.jsonEdits).toEqual([{ path: ["allow_running"], value: false }]);
    expect(session.map.header.allow_running).toBe(false);
  });

  const TABLE: [string, unknown, string | undefined][] = [
    ["music", "MUS_NEW", "music"], ["weather", "WEATHER_RAIN", "weather"], ["map_type", "MAP_TYPE_ROUTE", "mapType"],
    ["region_map_section", "MAPSEC_NEW", "regionMapSection"], ["battle_scene", "MAP_BATTLE_SCENE_GYM", undefined],
    ["requires_flash", true, undefined], ["allow_cycling", false, undefined], ["allow_escaping", true, undefined],
    ["allow_running", false, undefined], ["show_map_name", false, undefined],
  ];
  it("covers all ten keys in the table", () => {
    expect(TABLE.map(row => row[0]).sort()).toEqual([...HEADER_KEYS].sort());
  });
  it.each(TABLE)("sets %s to %j", (key, value, legacy) => {
    const session = sessionFor(MAP_JSON);
    setHeaderField(session, key, value, OPTIONS);
    expect(session.jsonEdits).toEqual([{ path: [key], value }]);
    expect((session.map.header as Record<string, unknown>)[key]).toBe(value);
    if (legacy) expect((session.map as unknown as Record<string, unknown>)[legacy]).toBe(value);
  });

  it("replaces an earlier edit on the same path: one edit, the latest value", () => {
    const session = sessionFor(MAP_JSON);
    setHeaderField(session, "weather", "WEATHER_RAIN", OPTIONS);
    setHeaderField(session, "weather", "WEATHER_NONE", OPTIONS);
    expect(session.jsonEdits).toEqual([{ path: ["weather"], value: "WEATHER_NONE" }]);
  });
  it("keeps other keys' edits when one key is replaced", () => {
    const session = sessionFor(MAP_JSON);
    setHeaderField(session, "weather", "WEATHER_RAIN", OPTIONS);
    setHeaderField(session, "allow_cycling", false, OPTIONS);
    setHeaderField(session, "weather", "WEATHER_NONE", OPTIONS);
    expect(session.jsonEdits).toEqual([{ path: ["weather"], value: "WEATHER_NONE" }, { path: ["allow_cycling"], value: false }]);
  });
  it("setting back to the original removes the edit", () => {
    const session = sessionFor(MAP_JSON);
    setHeaderField(session, "weather", "WEATHER_RAIN", OPTIONS);
    setHeaderField(session, "allow_cycling", false, OPTIONS);
    setHeaderField(session, "weather", "WEATHER_SUNNY", OPTIONS);
    expect(session.jsonEdits).toEqual([{ path: ["allow_cycling"], value: false }]);
    setHeaderField(session, "allow_cycling", true, OPTIONS);
    expect(session.jsonEdits).toEqual([]);
    expect(session.map.header).toEqual(parseMap(MAP_JSON).header);
    expect(session.map.weather).toBe("WEATHER_SUNNY");
  });
  it("accepts the file's own value even when it is not in the option list", () => {
    const session = sessionFor(MAP_JSON);
    setHeaderField(session, "music", "MUS_NEW", OPTIONS);
    setHeaderField(session, "music", "MUS_TEST", OPTIONS);
    expect(session.jsonEdits).toEqual([]);
    expect(session.map.header.music).toBe("MUS_TEST");
    // ...but a different constant outside the list is still refused.
    expect(refusal(session, "music", "MUS_TEST2").code).toBe("UNKNOWN_CONSTANT");
  });

  describe("refusals leave the session byte-identical", () => {
    const cases: [string, string, unknown, HeaderErrorCode][] = [
      ["a key outside the ten", "floor_number", 1, "UNKNOWN_KEY"],
      ["an unrelated key", "layout", "LAYOUT_X", "UNKNOWN_KEY"],
      ["a mistyped constant", "weather", "WEATHER_RIAN", "UNKNOWN_CONSTANT"],
      ["a string on a boolean", "allow_running", "yes", "BAD_VALUE"],
      ["a number on a boolean", "requires_flash", 1, "BAD_VALUE"],
      ["a boolean on a string", "weather", true, "BAD_VALUE"],
      ["an empty string", "weather", "", "BAD_VALUE"],
      ["null", "map_type", null, "BAD_VALUE"],
    ];
    it.each(cases)("%s", (_label, key, value, code) => {
      const session = sessionFor(MAP_JSON);
      setHeaderField(session, "allow_cycling", false, OPTIONS);
      const before = structuredClone(session);
      const mapRef = session.map, editsRef = session.jsonEdits;
      expect(refusal(session, key, value).code).toBe(code);
      expect(session).toEqual(before);
      expect(session.map).toBe(mapRef);
      expect(session.jsonEdits).toBe(editsRef);
    });
    it("UNKNOWN_CONSTANT names the closest matches and the message from validateConstant", () => {
      const error = refusal(sessionFor(MAP_JSON), "weather", "WEATHER_RAIN_X");
      expect(error.closest.length).toBeGreaterThan(0);
      expect(error.closest[0]).toBe("WEATHER_RAIN");
      expect(error.message).toBe("Unknown constant WEATHER_RAIN_X. Closest matches: " + error.closest.join(", "));
    });
    it("KEY_ABSENT when the file lacks the key, and the key is never added", () => {
      const text = MAP_JSON.replace('  "show_map_name": true,\n', "");
      expect(text).not.toContain("show_map_name");
      const session = sessionFor(text);
      const before = structuredClone(session);
      expect(refusal(session, "show_map_name", false).code).toBe("KEY_ABSENT");
      expect(session.jsonEdits).toEqual([]);
      expect(session).toEqual(before);
    });
    it("KEY_ABSENT looks at the file's own keys, not inherited names", () => {
      const text = MAP_JSON.replace('  "weather": "WEATHER_SUNNY",\n', "");
      expect(text).not.toContain('"weather"');
      const session = sessionFor(text);
      // A polluted Object.prototype makes `"weather" in parsed` true; only an own-key test still refuses.
      (Object.prototype as Record<string, unknown>).weather = "WEATHER_SUNNY";
      try {
        expect("weather" in JSON.parse(text)).toBe(true);
        expect(refusal(session, "weather", "WEATHER_RAIN").code).toBe("KEY_ABSENT");
      } finally {
        delete (Object.prototype as Record<string, unknown>).weather;
      }
    });
  });

  it("never mutates the cached map the session started from", () => {
    const cached = parseMap(MAP_JSON);
    const snapshot = structuredClone(cached);
    const oldHeader = cached.header;
    const session = sessionFor(MAP_JSON, cached);
    setHeaderField(session, "map_type", "MAP_TYPE_ROUTE", OPTIONS);
    setHeaderField(session, "show_map_name", false, OPTIONS);
    expect(session.map).not.toBe(cached);
    expect(session.map.header).not.toBe(oldHeader);
    expect(cached).toEqual(snapshot);
    expect(cached.header).toBe(oldHeader);
    expect(session.originalMap).toEqual(snapshot);
  });
});

describe("header edit through planSave / commitSave", () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
  function fixture() {
    const root = mkdtempSync(join(tmpdir(), "pokemap-header-save-"));
    roots.push(root);
    const paths = projectPaths(root);
    mkdirSync(paths.mapDir("Test"), { recursive: true });
    writeFileSync(paths.mapJson("Test"), MAP_JSON);
    const proj = stubProject({
      paths,
      constants: { metatilesTotal: 1024 } as Project["constants"],
      splitFor: () => ({ version: "emerald", tiles: 512, metatiles: 512, pals: 6 }),
      tileset: () => stubTileset("stub", 512),
    });
    const session = sessionFor(MAP_JSON);
    writeFileSync(join(root, "map.bin"), encodeBlocks(session.blocks, proj.profile));
    writeFileSync(join(root, "border.bin"), encodeBlocks(session.border, proj.profile));
    return { proj, session, paths };
  }

  it("writes ONLY the header scalar's bytes", () => {
    const { proj, session, paths } = fixture();
    setHeaderField(session, "map_type", "MAP_TYPE_ROUTE", OPTIONS);
    const plan = planSave(proj, session);
    expect(plan.refusals).toEqual([]);
    expect(plan.changes).toEqual([{ path: paths.mapJson("Test"), kind: "json", summary: "Test.json -- 1 field edit" }]);
    const entries = prepareSave(proj, session);
    expect(entries).toHaveLength(1);
    const expected = MAP_JSON.replace('"map_type": "MAP_TYPE_TOWN"', '"map_type": "MAP_TYPE_ROUTE"');
    expect(expected).not.toBe(MAP_JSON);
    expect(entries[0]!.after.toString("utf8")).toBe(expected);
    commitSave(proj, plan);
    expect(readFileSync(paths.mapJson("Test"), "utf8")).toBe(expected);
  });

  it("a boolean edit changes one literal", () => {
    const { proj, session, paths } = fixture();
    setHeaderField(session, "allow_escaping", true, OPTIONS);
    commitSave(proj, planSave(proj, session));
    expect(readFileSync(paths.mapJson("Test"), "utf8")).toBe(MAP_JSON.replace('"allow_escaping": false', '"allow_escaping": true'));
  });

  it("setting a value back to the original plans no change at all", () => {
    const { proj, session } = fixture();
    setHeaderField(session, "weather", "WEATHER_RAIN", OPTIONS);
    setHeaderField(session, "weather", "WEATHER_SUNNY", OPTIONS);
    expect(planSave(proj, session).changes).toEqual([]);
  });
});
