// Plan 3 row 2b: GET|POST /api/edit/:map/header on the GBA hub, against a temporary copy of the subject.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { createProjectHandler, type ProjectHandler } from "../src/index.js";
import { SUBJECT_ROOT, hasProject } from "@pokemap/core/test/helpers/corpus.js";

// Three maps with the same file shape (all ten header keys); the file-writing tests each use their own.
const MAP = "MeteorFalls_1F_1R", ABSENT_MAP = "MeteorFalls_B1F_2R", SAVE_MAP = "MeteorFalls_1F_2R";
const dir = (map: string) => `data/maps/${map}/map.json`;

describe.skipIf(!hasProject(SUBJECT_ROOT))("GBA header routes (temporary subject copy)", () => {
  let root: string, h: ProjectHandler, srv: Server, base: string;
  const pristine = new Map<string, string>();

  const get = async (path: string) => {
    const r = await fetch(`${base}${path}`);
    return { status: r.status, body: await r.json() as any };
  };
  const post = async (path: string, body: unknown = {}) => {
    const r = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  };
  const setField = (map: string, key: unknown, value: unknown) => post(`/api/edit/${map}/header`, { key, value });
  const discard = (map: string) => post(`/api/edit/${map}/discard`);
  const sessionOf = async (map: string) => (await get(`/api/edit/${map}/session`)).body;
  const disk = (map: string) => readFileSync(`${root}/${dir(map)}`, "utf8");

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "pokemap-gba-header-")).replace(/\\/g, "/");
    for (const part of ["data/layouts", "data/maps", "data/tilesets", "graphics/tilesets", "include", "src/data",
      "src/graphics.c", "charmap.txt", "porymap.project.cfg"]) {
      if (!existsSync(`${SUBJECT_ROOT}/${part}`)) continue;
      mkdirSync(dirname(`${root}/${part}`), { recursive: true });
      cpSync(`${SUBJECT_ROOT}/${part}`, `${root}/${part}`, { recursive: true });
    }
    for (const map of [MAP, ABSENT_MAP, SAVE_MAP]) pristine.set(map, disk(map));
    h = createProjectHandler(root);
    srv = createServer(h.handle);
    await new Promise<void>(res => srv.listen(0, "127.0.0.1", res));
    base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  }, 120_000);

  afterAll(async () => {
    srv?.closeAllConnections();
    await new Promise<void>(res => srv ? srv.close(() => res()) : res());
    h?.dispose();
    if (root) {
      const target = resolve(root);
      if (!target.startsWith(resolve(tmpdir()) + sep) || !target.includes("pokemap-gba-header-")) throw new Error("unsafe temporary path");
      rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

  // Every test leaves no session behind and no edited file, even when an assertion throws first.
  afterEach(async () => {
    for (const [map, text] of pristine) {
      await discard(map);
      if (disk(map) !== text) writeFileSync(`${root}/${dir(map)}`, text);
    }
  });

  it("the fixture values this file's expectations come from", () => {
    const text = pristine.get(MAP)!;
    for (const line of ['"weather": "WEATHER_NONE"', '"map_type": "MAP_TYPE_UNDERGROUND"', '"allow_cycling": true', '"show_map_name": true']) {
      expect(text).toContain(line);
    }
  });

  it("GET answers the staged header and never opens a session", async () => {
    const { status, body } = await get(`/api/edit/${MAP}/header`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ mapName: MAP, pending: [] });
    expect(body.header).toEqual({
      music: "MUS_CAVE_OF_ORIGIN", weather: "WEATHER_NONE", map_type: "MAP_TYPE_UNDERGROUND", region_map_section: "MAPSEC_METEOR_FALLS",
      battle_scene: "MAP_BATTLE_SCENE_NORMAL", requires_flash: false, allow_cycling: true, allow_escaping: true, allow_running: true, show_map_name: true,
    });
    expect(body.original).toEqual(body.header);
    expect(body.options.weather).toContain("WEATHER_RAIN");
    expect(body.options.mapType).toContain("MAP_TYPE_TOWN");
    expect(Object.keys(body.options).sort()).toEqual(["battleScene", "mapType", "music", "regionMapSection", "weather"]);
    expect((await sessionOf(MAP)).map).toBeNull();
  });

  it("a POST stages one key: pending, staged value, dirty session, one undo step", async () => {
    const { status, body } = await setField(MAP, "weather", "WEATHER_RAIN");
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.pending).toEqual(["weather"]);
    expect(body.header.weather).toBe("WEATHER_RAIN");
    expect(body.original.weather).toBe("WEATHER_NONE");
    expect(body.session).toMatchObject({ isDirty: true, canUndo: true, canRedo: false });
    expect(body.session.map.weather).toBe("WEATHER_RAIN");
    const read = (await get(`/api/edit/${MAP}/header`)).body;
    expect(read.pending).toEqual(["weather"]);
    expect(read.header.weather).toBe("WEATHER_RAIN");
    expect(disk(MAP)).toBe(pristine.get(MAP));
  });

  it("a boolean key stages too", async () => {
    const { body } = await setField(MAP, "allow_cycling", false);
    expect(body.pending).toEqual(["allow_cycling"]);
    expect(body.header.allow_cycling).toBe(false);
  });

  describe("refusals leave no session, no dirty flag", () => {
    const cases: [string, unknown, unknown, string][] = [
      ["an unknown constant", "weather", "WEATHER_RIAN", "UNKNOWN_CONSTANT"],
      ["a wrong-typed boolean", "allow_running", "yes", "BAD_VALUE"],
      ["a non-editable key", "floor_number", 1, "UNKNOWN_KEY"],
    ];
    it.each(cases)("%s", async (_label, key, value, code) => {
      const { status, body } = await setField(MAP, key, value);
      expect(status).toBe(400);
      expect(body.code).toBe(code);
      expect(body.error).toContain(`${MAP}: `);
      expect(Array.isArray(body.closest)).toBe(true);
      expect((await sessionOf(MAP)).map).toBeNull();
    });
    it("UNKNOWN_CONSTANT carries the closest matches", async () => {
      const { body } = await setField(MAP, "weather", "WEATHER_RAIN_X");
      expect(body.closest[0]).toBe("WEATHER_RAIN");
    });
    it("KEY_ABSENT: the key is not in this map's file and is never added", async () => {
      writeFileSync(`${root}/${dir(ABSENT_MAP)}`, pristine.get(ABSENT_MAP)!.replace(/^ *"show_map_name": true,\r?\n/m, ""));
      expect(disk(ABSENT_MAP)).not.toContain("show_map_name");
      const { status, body } = await setField(ABSENT_MAP, "show_map_name", false);
      expect(status).toBe(400);
      expect(body.code).toBe("KEY_ABSENT");
      expect((await sessionOf(ABSENT_MAP)).map).toBeNull();
    });
    // The route's own body checks answer without a `code` (an op refusal such as BAD_VALUE or UNKNOWN_KEY carries one).
    it.each([
      ["no key", { value: "x" }, /key: expected a string/], ["a non-string key", { key: 3, value: "x" }, /key: expected a string/],
      ["no value", { key: "weather" }, /value: required/],
      ["an array body", [1], /JSON object/], ["invalid JSON", "{nope", /JSON/],
    ])("a malformed body (%s) is a 400", async (_label, body, message) => {
      const { status, body: reply } = await post(`/api/edit/${MAP}/header`, body);
      expect(status).toBe(400);
      expect(reply.error).toMatch(message);
      expect(reply.code).toBeUndefined();
      expect((await sessionOf(MAP)).map).toBeNull();
    });
    it("a refusal on an already-edited map changes nothing: still dirty, still one undo step", async () => {
      await setField(MAP, "weather", "WEATHER_RAIN");
      expect((await setField(MAP, "weather", "WEATHER_RIAN")).status).toBe(400);
      const session = await sessionOf(MAP);
      expect(session).toMatchObject({ isDirty: true, canUndo: true, canRedo: false });
      expect(session.map.header.weather).toBe("WEATHER_RAIN");
      expect((await post(`/api/edit/${MAP}/undo`)).body).toMatchObject({ isDirty: false, canUndo: false });
    });
  });

  it("an unknown map is a 404 on both verbs", async () => {
    expect((await get("/api/edit/NoSuchMap/header")).status).toBe(404);
    expect((await setField("NoSuchMap", "weather", "WEATHER_RAIN")).status).toBe(404);
  });

  it("setting the file's own value on a fresh map is a no-op that leaves no session behind", async () => {
    const { status, body } = await setField(MAP, "weather", "WEATHER_NONE");
    expect(status).toBe(200);
    expect(body.pending).toEqual([]);
    expect(body.session).toMatchObject({ isDirty: false, canUndo: false });
    expect((await sessionOf(MAP)).map).toBeNull();
  });

  it("a second set on the same key keeps one staged edit; each POST is its own undo step", async () => {
    await setField(MAP, "weather", "WEATHER_RAIN");
    const second = await setField(MAP, "weather", "WEATHER_SUNNY");
    expect(second.body.pending).toEqual(["weather"]);
    expect(second.body.header.weather).toBe("WEATHER_SUNNY");
    // Setting the staged value again is a no-op: no third step.
    await setField(MAP, "weather", "WEATHER_SUNNY");
    const first = await post(`/api/edit/${MAP}/undo`);
    expect(first.body).toMatchObject({ isDirty: true, canUndo: true, canRedo: true });
    expect(first.body.map.header.weather).toBe("WEATHER_RAIN");
    const last = await post(`/api/edit/${MAP}/undo`);
    expect(last.body).toMatchObject({ isDirty: false, canUndo: false, canRedo: true });
    expect(last.body.map.header.weather).toBe("WEATHER_NONE");
  });

  it("setting a key back to the file's value drops it from pending", async () => {
    await setField(MAP, "map_type", "MAP_TYPE_TOWN");
    const back = await setField(MAP, "map_type", "MAP_TYPE_UNDERGROUND");
    expect(back.body.pending).toEqual([]);
    expect(back.body.header.map_type).toBe("MAP_TYPE_UNDERGROUND");
  });

  it("undo restores the header and the staged edit; redo re-applies both", async () => {
    await setField(MAP, "map_type", "MAP_TYPE_TOWN");
    const undone = await post(`/api/edit/${MAP}/undo`);
    expect(undone.body).toMatchObject({ isDirty: false, canUndo: false, canRedo: true });
    expect(undone.body.map.header.map_type).toBe("MAP_TYPE_UNDERGROUND");
    expect(undone.body.map.mapType).toBe("MAP_TYPE_UNDERGROUND");
    const afterUndo = (await get(`/api/edit/${MAP}/header`)).body;
    expect(afterUndo.pending).toEqual([]);
    expect(afterUndo.header.map_type).toBe("MAP_TYPE_UNDERGROUND");
    // jsonEdits restored too: the save plan has nothing to write for this map.
    expect((await get(`/api/edit/${MAP}/plan`)).body.changes).toEqual([]);

    const redone = await post(`/api/edit/${MAP}/redo`);
    expect(redone.body).toMatchObject({ isDirty: true, canUndo: true, canRedo: false });
    expect(redone.body.map.header.map_type).toBe("MAP_TYPE_TOWN");
    const afterRedo = (await get(`/api/edit/${MAP}/header`)).body;
    expect(afterRedo.pending).toEqual(["map_type"]);
    const plan = (await get(`/api/edit/${MAP}/plan`)).body;
    expect(plan.changes.map((c: any) => c.path.replace(/\\/g, "/").split("/").slice(-2).join("/"))).toEqual([`${MAP}/map.json`]);
  });

  it("save writes only that scalar, and a later GET (header and map) reflects it without a restart", async () => {
    const before = pristine.get(SAVE_MAP)!;
    expect((await get(`/api/map/${SAVE_MAP}`)).body.map.mapType).toBe("MAP_TYPE_UNDERGROUND"); // fills the process-wide map cache
    await setField(SAVE_MAP, "map_type", "MAP_TYPE_TOWN");
    const plan = (await get(`/api/edit/${SAVE_MAP}/plan`)).body;
    expect(plan.refusals, JSON.stringify(plan.refusals)).toEqual([]);
    const commit = await post(`/api/edit/${SAVE_MAP}/commit`, { fingerprint: plan.fingerprint });
    expect(commit.status, JSON.stringify(commit.body)).toBe(200);

    const expected = before.replace('"map_type": "MAP_TYPE_UNDERGROUND"', '"map_type": "MAP_TYPE_TOWN"');
    expect(expected).not.toBe(before);
    expect(disk(SAVE_MAP)).toBe(expected);
    expect((await sessionOf(SAVE_MAP)).map).toBeNull();

    const header = (await get(`/api/edit/${SAVE_MAP}/header`)).body;
    expect(header.header.map_type).toBe("MAP_TYPE_TOWN");
    expect(header.original.map_type).toBe("MAP_TYPE_TOWN");
    expect(header.pending).toEqual([]);
    const map = (await get(`/api/map/${SAVE_MAP}`)).body.map;
    expect(map.mapType).toBe("MAP_TYPE_TOWN");
    expect(map.header.map_type).toBe("MAP_TYPE_TOWN");
  });
});
