// Plan 3 row 2c: GET|POST /api/edit/:map/header on the GBC hub, against a TEMPORARY copy of the subject (never the subject itself).
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createGbcProjectHandler } from "../src/gbcRoutes.js";
import type { ProjectHandler } from "../src/index.js";
import { GBC_SUBJECT_ROOT, copyGbcSubjectToTemp, hasGbcProject, removeTemp } from "@pokemap/core/test/gbc/helpers/corpus.js";

// Two maps whose headers sit in the one shared data/maps/maps.asm (hand-read from the subject).
const A = "Route30", B = "Route31";
const MAPS = "data/maps/maps.asm";
const A_LINE = "\tmap Route30, TILESET_JOHTO, ROUTE, LANDMARK_ROUTE_30, MUSIC_ROUTE_30, FALSE, PALETTE_AUTO, FISHGROUP_POND";
const A_HEADER = {
  environment: "ROUTE", landmark: "LANDMARK_ROUTE_30", music: "MUSIC_ROUTE_30",
  phoneFlag: "FALSE", palette: "PALETTE_AUTO", fishingGroup: "FISHGROUP_POND",
};

interface Server3 { root: string; h: ProjectHandler; srv: Server; base: string }

async function start(root: string): Promise<Server3> {
  const h = createGbcProjectHandler(root);
  const srv = createServer(h.handle);
  await new Promise<void>(resolve => srv.listen(0, "127.0.0.1", resolve));
  return { root, h, srv, base: `http://127.0.0.1:${(srv.address() as AddressInfo).port}` };
}
async function stop(s: Server3 | undefined): Promise<void> {
  if (!s) return;
  s.srv.closeAllConnections();
  await new Promise<void>(resolve => s.srv.close(() => resolve()));
  s.h.dispose();
}

describe.skipIf(!hasGbcProject(GBC_SUBJECT_ROOT))("GBC header routes (temporary subject copy)", () => {
  let s: Server3, tmp: string, original: string;
  const url = (map: string) => `/api/edit/${map}/header`;
  const get = async (path: string) => { const r = await fetch(`${s.base}${path}`); return { status: r.status, body: await r.json() as any }; };
  const post = async (path: string, body: unknown = {}) => {
    const r = await fetch(`${s.base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  };
  const disk = (file: string) => readFileSync(`${tmp}/${file}`, "utf8");
  const header = async (map: string) => (await get(url(map))).body;
  const sessionOf = async (map: string) => (await get(`/api/edit/${map}/session`)).body;
  const set = (map: string, key: string, value: unknown) => post(url(map), { key, value });
  async function save(map: string) {
    const plan = (await get(`/api/edit/${map}/plan`)).body;
    expect(plan.refusals, JSON.stringify(plan.refusals)).toEqual([]);
    const commit = await post(`/api/edit/${map}/commit`, { fingerprint: plan.fingerprint });
    expect(commit.status, JSON.stringify(commit.body)).toBe(200);
    return plan;
  }

  beforeAll(async () => {
    tmp = copyGbcSubjectToTemp().replace(/\\/g, "/");
    original = disk(MAPS);
    s = await start(tmp);
  }, 120_000);
  afterEach(async () => {
    for (const map of [A, B]) await post(`/api/edit/${map}/discard`);
    writeFileSync(`${tmp}/${MAPS}`, original);
  });
  afterAll(async () => {
    await stop(s);
    if (tmp) removeTemp(tmp);
  });

  it("GET answers the six fields from maps.asm, the option lists, nothing pending, and opens no session", async () => {
    expect(original).toContain(A_LINE);
    const { status, body } = await get(url(A));
    expect(status).toBe(200);
    expect(body).toMatchObject({ mapName: A, header: A_HEADER, original: A_HEADER, pending: [] });
    expect(body.options.music).toContain("MUSIC_VIOLET_CITY");
    expect(body.options.phoneFlag).toEqual(["FALSE", "TRUE"]);
    expect(body.options.fishingGroup).toContain("FISHGROUP_OCEAN");
    expect(s.h.dirtyMaps()).toEqual([]);
  });

  it("POST stages one field: GET reads the staged value, the file is untouched, undo and redo swap the constEdits", async () => {
    const r = await set(A, "music", "MUSIC_VIOLET_CITY");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.header).toEqual({ ...A_HEADER, music: "MUSIC_VIOLET_CITY" });
    expect(r.body.session).toMatchObject({ isDirty: true, canUndo: true });
    const staged = await header(A);
    expect(staged.header).toEqual({ ...A_HEADER, music: "MUSIC_VIOLET_CITY" });
    expect(staged.original).toEqual(A_HEADER);
    expect(staged.pending).toEqual(["music"]);
    expect(disk(MAPS)).toBe(original);
    expect((await header(B)).pending).toEqual([]); // staged in A only

    const undo = await post(`/api/edit/${A}/undo`);
    expect(undo.status).toBe(200);
    expect(undo.body).toMatchObject({ isDirty: false, canUndo: false, canRedo: true });
    expect((await header(A)).header).toEqual(A_HEADER);
    expect((await post(`/api/edit/${A}/redo`)).status).toBe(200);
    expect((await header(A)).header.music).toBe("MUSIC_VIOLET_CITY");
  });

  it("setting a field to its current value pushes no undo step and leaves no session behind", async () => {
    const r = await set(A, "music", "MUSIC_ROUTE_30");
    expect(r.status).toBe(200);
    expect(r.body.pending).toEqual([]);
    expect(s.h.dirtyMaps()).toEqual([]);
    expect(await sessionOf(A)).toMatchObject({ isDirty: false, canUndo: false });
  });

  it("refusals answer 400 with the core code and leave no session, no dirty flag and no undo step", async () => {
    const cases: [string, unknown, string][] = [
      ["tileset", "TILESET_HOUSE", "UNKNOWN_KEY"], ["phoneFlag", "MAYBE", "BAD_VALUE"], ["music", "MUSIC_ROUTE_300", "UNKNOWN_CONSTANT"],
    ];
    for (const [key, value, code] of cases) {
      const r = await set(A, key, value);
      expect(r.status, JSON.stringify(r.body)).toBe(400);
      expect(r.body.code).toBe(code);
      expect(s.h.dirtyMaps()).toEqual([]);
    }
    expect((await set(A, "music", "MUSIC_ROUTE_300")).body.closest).toContain("MUSIC_ROUTE_30");
    // With a session open, a refusal adds no undo step: one undo empties the stack.
    expect((await set(A, "palette", "PALETTE_NITE")).status).toBe(200);
    expect((await set(A, "tileset", "TILESET_HOUSE")).status).toBe(400);
    expect((await post(`/api/edit/${A}/undo`)).body).toMatchObject({ isDirty: false, canUndo: false });
    expect(disk(MAPS)).toBe(original);
  });

  it("a map line the patcher cannot address is refused 400 HEADER_UNSUPPORTED naming the map, and opens no session", async () => {
    writeFileSync(`${tmp}/${MAPS}`, original.replace(A_LINE, `${A_LINE}\n${A_LINE}`));
    const r = await set(A, "music", "MUSIC_VIOLET_CITY");
    expect(r.status, JSON.stringify(r.body)).toBe(400);
    expect(r.body.code).toBe("HEADER_UNSUPPORTED");
    expect(r.body.error).toContain(A);
    expect(s.h.dirtyMaps()).toEqual([]);
  });

  it("ownership: B is refused 409 NOT_OWNER naming A while A holds maps.asm, opens no session; after A discards B may edit", async () => {
    expect((await set(A, "music", "MUSIC_VIOLET_CITY")).status).toBe(200);
    const refused = await set(B, "palette", "PALETTE_NITE");
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(refused.body.code).toBe("NOT_OWNER");
    expect(refused.body.error).toContain(A);
    expect(refused.body.error).toContain(MAPS);
    expect(s.h.dirtyMaps()).toEqual([A]);
    expect((await header(B)).pending).toEqual([]);
    expect(await sessionOf(B)).toMatchObject({ isDirty: false, canUndo: false });
    expect((await set(A, "phoneFlag", "TRUE")).status).toBe(200); // the owner keeps editing
    await post(`/api/edit/${A}/discard`);
    const allowed = await set(B, "palette", "PALETTE_NITE");
    expect(allowed.status, JSON.stringify(allowed.body)).toBe(200);
    expect(allowed.body.pending).toEqual(["palette"]);
  });

  it("a redo that would bring back a staged maps.asm is refused while another map holds it", async () => {
    expect((await set(A, "music", "MUSIC_VIOLET_CITY")).status).toBe(200);
    expect((await post(`/api/edit/${A}/undo`)).status).toBe(200);
    expect((await set(B, "palette", "PALETTE_NITE")).status).toBe(200);
    const before = await sessionOf(A);
    const redo = await post(`/api/edit/${A}/redo`);
    expect(redo.status, JSON.stringify(redo.body)).toBe(409);
    expect(redo.body.code).toBe("NOT_OWNER");
    expect(redo.body.error).toContain(B);
    expect(await sessionOf(A)).toEqual(before);
  });

  it("save then commit writes only data/maps/maps.asm, exactly the patched line; GET then reads the refreshed project", async () => {
    const untouched = ["data/maps/attributes.asm", `maps/${A}.asm`, "constants/map_constants.asm", "data/wild/fish.asm"];
    const others = untouched.map(disk);
    expect((await set(A, "music", "MUSIC_VIOLET_CITY")).status).toBe(200);
    expect((await set(A, "fishingGroup", "FISHGROUP_OCEAN")).status).toBe(200);
    const plan = await save(A);
    expect(plan.changes.map((c: any) => c.summary)).toEqual([`${MAPS} -- constants edited`]);
    expect(disk(MAPS)).toBe(original.replace(A_LINE, "\tmap Route30, TILESET_JOHTO, ROUTE, LANDMARK_ROUTE_30, MUSIC_VIOLET_CITY, FALSE, PALETTE_AUTO, FISHGROUP_OCEAN"));
    expect(untouched.map(disk)).toEqual(others);
    expect(s.h.dirtyMaps()).toEqual([]);
    // No session is open: GET reads the project, so this proves the commit hook refreshed the headers.
    const after = await header(A);
    expect(after.header).toEqual({ ...A_HEADER, music: "MUSIC_VIOLET_CITY", fishingGroup: "FISHGROUP_OCEAN" });
    expect(after.pending).toEqual([]);
    // Put it back through the same path, so the hub's project and the file agree again for later tests.
    expect((await set(A, "music", "MUSIC_ROUTE_30")).status).toBe(200);
    expect((await set(A, "fishingGroup", "FISHGROUP_POND")).status).toBe(200);
    await save(A);
    expect(disk(MAPS)).toBe(original);
    expect((await header(A)).header).toEqual(A_HEADER);
  }, 60_000);

  it("the commit hook list names the header refresh next to the caches it stales", () => {
    const names = s.h.family === "gbc" ? s.h.commitHookNames?.() : undefined;
    expect(names).toEqual(expect.arrayContaining(["headers", "metatile", "symbols", "render", "warp", "coverage"]));
  });

  it("a commit clears the metatile thumbnail cache: the same thumbnail is re-rendered from the refreshed header", async () => {
    // The thumbnail's colours come from the map's own header (environment x time x group x tileset), so a cached PNG is stale after a header commit.
    const thumbs = async () => {
      const out: string[] = [];
      for (let id = 0; id < 24; id++) {
        const r = await fetch(`${s.base}/api/metatile/${A}/${id}.png`);
        expect(r.status).toBe(200);
        out.push(Buffer.from(await r.arrayBuffer()).toString("base64"));
      }
      return out;
    };
    const before = await thumbs();
    expect(await thumbs()).toEqual(before); // served from the cache, same bytes
    expect((await set(A, "environment", "CAVE")).status).toBe(200);
    await save(A);
    expect((await header(A)).header.environment).toBe("CAVE");
    expect(await thumbs()).not.toEqual(before);
    // Put the header back through the same path.
    expect((await set(A, "environment", "ROUTE")).status).toBe(200);
    await save(A);
    expect(disk(MAPS)).toBe(original);
    expect(await thumbs()).toEqual(before);
  }, 60_000);

  it("file-changed-on-disk: a save after an outside edit of maps.asm is refused and writes nothing", async () => {
    expect((await set(A, "music", "MUSIC_VIOLET_CITY")).status).toBe(200);
    const outside = original + "; outside edit\n";
    writeFileSync(`${tmp}/${MAPS}`, outside);
    const plan = (await get(`/api/edit/${A}/plan`)).body;
    expect(plan.refusals.map((r: any) => [r.code, r.subject])).toContainEqual(["file-changed-on-disk", MAPS]);
    const commit = await post(`/api/edit/${A}/commit`, { fingerprint: "x" });
    expect(commit.status).toBe(400);
    expect(disk(MAPS)).toBe(outside);
  });

  it("an undo whose restored maps.asm baseline changed on disk is refused FILE_CHANGED, and the stack is untouched", async () => {
    expect((await set(A, "music", "MUSIC_VIOLET_CITY")).status).toBe(200);
    expect((await set(A, "phoneFlag", "TRUE")).status).toBe(200);
    writeFileSync(`${tmp}/${MAPS}`, original + "; outside edit\n");
    const before = await sessionOf(A);
    const undo = await post(`/api/edit/${A}/undo`);
    expect(undo.status, JSON.stringify(undo.body)).toBe(409);
    expect(undo.body.code).toBe("FILE_CHANGED");
    expect(await sessionOf(A)).toEqual(before);
    expect((await header(A)).header).toMatchObject({ music: "MUSIC_VIOLET_CITY", phoneFlag: "TRUE" });
  });

  it("a redo whose restored maps.asm baseline changed on disk is refused FILE_CHANGED, and the stack is untouched", async () => {
    expect((await set(A, "music", "MUSIC_VIOLET_CITY")).status).toBe(200);
    expect((await post(`/api/edit/${A}/undo`)).status).toBe(200);
    writeFileSync(`${tmp}/${MAPS}`, original + "; outside edit\n");
    const before = await sessionOf(A);
    expect(before).toMatchObject({ canRedo: true });
    const redo = await post(`/api/edit/${A}/redo`);
    expect(redo.status, JSON.stringify(redo.body)).toBe(409);
    expect(redo.body.code).toBe("FILE_CHANGED");
    expect(await sessionOf(A)).toEqual(before);
    expect((await header(A)).pending).toEqual([]);
  });
});
