import { describe, expect, it } from "vitest";
import { gbaHeaderFields } from "../../src/gba/headerFields.js";
import { gbaHeaderPayload } from "../shared/headerFixtures.js";

describe("gbaHeaderFields", () => {
  it("lists the ten scalars in the server's order, labelled by key", () => {
    const { mapName, fields } = gbaHeaderFields.parse(gbaHeaderPayload());
    expect(mapName).toBe("LittlerootTown");
    expect(fields.map(f => f.key)).toEqual(["music", "weather", "map_type", "region_map_section", "battle_scene",
      "requires_flash", "allow_cycling", "allow_escaping", "allow_running", "show_map_name"]);
    expect(fields.every(f => f.label === f.key)).toBe(true);
  });

  it("maps each key to its option list (camelCase lists behind snake_case keys) and booleans to true/false", () => {
    const byKey = Object.fromEntries(gbaHeaderFields.parse(gbaHeaderPayload()).fields.map(f => [f.key, f]));
    expect(byKey.map_type!.options).toEqual(["MAP_TYPE_TOWN", "MAP_TYPE_ROUTE"]);
    expect(byKey.battle_scene!.options).toEqual(["MAP_BATTLE_SCENE_NORMAL", "MAP_BATTLE_SCENE_GYM"]);
    expect(byKey.region_map_section!.options).toEqual(["MAPSEC_LITTLEROOT_TOWN", "MAPSEC_ROUTE_101"]);
    expect(byKey.allow_cycling!.options).toEqual(["true", "false"]);
    expect([byKey.requires_flash!.value, byKey.allow_cycling!.value]).toEqual(["false", "true"]);
  });

  it("marks a field changed when its value differs from the file's or the server lists it pending", () => {
    const fields = gbaHeaderFields.parse(gbaHeaderPayload({ music: "MUS_ROUTE101" }, ["music", "weather"])).fields;
    expect(fields.filter(f => f.changed).map(f => f.key)).toEqual(["music", "weather"]);
    expect(fields.find(f => f.key === "music")!.original).toBe("MUS_LITTLEROOT");
  });

  it("shows no field for a key the map's file does not carry", () => {
    const payload = gbaHeaderPayload();
    delete payload.header.battle_scene; delete payload.original.battle_scene;
    expect(gbaHeaderFields.parse(payload).fields.map(f => f.key)).not.toContain("battle_scene");
  });

  it("builds { key, value }: booleans as booleans, constants as typed", () => {
    expect(gbaHeaderFields.body("allow_running", "false")).toEqual({ key: "allow_running", value: false });
    expect(gbaHeaderFields.body("allow_running", "true")).toEqual({ key: "allow_running", value: true });
    expect(gbaHeaderFields.body("weather", "WEATHER_RAIN")).toEqual({ key: "weather", value: "WEATHER_RAIN" });
  });

  it("throws on a payload of the wrong shape", () => {
    expect(() => gbaHeaderFields.parse({ mapName: "X" })).toThrow();
    expect(() => gbaHeaderFields.parse(null)).toThrow();
  });
});
