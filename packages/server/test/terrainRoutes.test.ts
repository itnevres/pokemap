import { describe, it, expect, beforeEach, afterEach, afterAll, beforeAll } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { terrainRoutes, loadBrushForMap } from "../src/terrainRoutes.js";
import { sendJson } from "../src/http.js";
import { createProjectHandler, type ProjectHandler } from "../src/index.js";
import { createGbcProjectHandler } from "../src/gbcRoutes.js";
import { TERRAIN_LIBRARY_PATH } from "@pokemap/core/config/paths";
import { isTerrainLibraryFile } from "@pokemap/core/terrain/library";
import { hasProject, SUBJECT_ROOT } from "@pokemap/core/test/helpers/corpus.js";
import { copyGbaTilesetProject, removeGbaTemp } from "@pokemap/core/test/helpers/gbaTilesetProject.js";
import { copyGbcSubjectToTemp, hasGbcProject, removeTemp, GBC_SUBJECT_ROOT } from "@pokemap/core/test/gbc/helpers/corpus.js";

// Plan 14B-3 (spec T10-T12, T18, Verification 6): the terrain brush LIBRARY routes for `pokemap/terrain-brushes.json`
// and the one loader the paint routes call (14B-4). Mounted bare like patternRoutes.test.ts: a temp root and a family flag.
//
// URL shapes pinned here (14B-5a consumes them):
//   GET    /api/terrain-brushes        -> 200 TerrainBrush[]
//   POST   /api/terrain-brushes        -> 200 TerrainBrush   (server assigns id and createdAt)
//   PUT    /api/terrain-brushes/<id>   -> 200 TerrainBrush   body { roles, extraMembers, erase } (replaces the role table only)
//   PATCH  /api/terrain-brushes/<id>   -> 200 TerrainBrush   body { name }
//   DELETE /api/terrain-brushes/<id>   -> 200 { ok: true }
// Status codes: 400 bad body / name / id / an invalid brush, 404 unknown id, 409 duplicate name or a library file that
// is corrupt or the wrong version (every route refuses it and never rewrites it), 500 on an I/O failure.

type Family = "gba" | "gbc";

let root: string;
let server: Server | undefined;
let base: string;

const GBA_FILES = ["data/tilesets/primary/general", "data/tilesets/secondary/petalburg"];
const GBC_FILES = ["gfx/tilesets/johto.png"];
const SPLIT = { primary: 512, secondary: 512 };

const gbaRoles = () => ({
  "255": { metatileId: 10, collision: 1, elevation: 1 },
  "124": { metatileId: 11, collision: 0, elevation: 3 },
});
const gbaBody = (name = "Sea", extra: Record<string, unknown> = {}) => ({
  name, family: "gba", tilesetFiles: GBA_FILES, split: SPLIT,
  roles: gbaRoles(), extraMembers: [60], erase: { metatileId: 1, collision: 0, elevation: 0 }, ...extra,
});
const gbcBody = (name = "Pond", extra: Record<string, unknown> = {}) => ({
  name, family: "gbc", tilesetFiles: GBC_FILES,
  roles: { "255": { metatileId: 53 }, "124": { metatileId: 49 } }, extraMembers: [], erase: { metatileId: 1 }, ...extra,
});

const mount = async (family: Family): Promise<void> => {
  // Built once, like the real mounts: a closure-state regression is visible.
  const route = terrainRoutes({ root, family });
  server = createHttpServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const send = (code: number, body: unknown) => sendJson(res, code, body);
    if (route(req, url, send)) return;
    sendJson(res, 404, { error: "not found" });
  });
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
const stop = (): Promise<void> => new Promise((done) => server!.close(() => done()));

const get = (path: string) => fetch(`${base}${path}`);
const send = (method: string, path: string, body?: unknown) =>
  fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const post = (body: unknown) => send("POST", "/api/terrain-brushes", body);
const put = (id: string, body: unknown) => send("PUT", `/api/terrain-brushes/${encodeURIComponent(id)}`, body);
const patch = (id: string, body: unknown) => send("PATCH", `/api/terrain-brushes/${encodeURIComponent(id)}`, body);
const del = (id: string) => send("DELETE", `/api/terrain-brushes/${encodeURIComponent(id)}`);

const libPath = () => join(root, TERRAIN_LIBRARY_PATH);
const fileBytes = () => readFileSync(libPath());
type OnDisk = { version: number; brushes: Array<{ id: string; name: string; createdAt: number; roles: Record<string, unknown>; tilesetFiles: string[] }> };
const fileJson = () => JSON.parse(readFileSync(libPath(), "utf8")) as OnDisk;
const writeLib = (brushes: unknown[]) => {
  mkdirSync(join(root, "pokemap"), { recursive: true });
  writeFileSync(libPath(), `${JSON.stringify({ version: 1, brushes }, null, 2)}\n`);
};
const created = async (body: unknown) => {
  const r = await post(body);
  expect(r.status).toBe(200);
  return await r.json() as { id: string; name: string; createdAt: number; roles: Record<string, unknown> };
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pokemap-terrain-routes-"));
});

afterEach(async () => {
  if (server) await stop();
  server = undefined;
  // Same guard as patternRoutes.test.ts: refuse to delete anything outside a `pokemap-terrain-routes-` temp dir.
  if (!resolve(root).startsWith(join(resolve(tmpdir()), "pokemap-terrain-routes-"))) {
    throw new Error("scratch cleanup escaped temp root");
  }
  rmSync(root, { recursive: true, force: true });
});

describe("terrainRoutes list and create (mounted bare)", () => {
  it("lists an empty library when the project has no file, and does not create one", async () => {
    await mount("gba");
    const r = await get("/api/terrain-brushes");
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual([]);
    expect(existsSync(join(root, "pokemap"))).toBe(false);
  });

  it.each<[Family, () => Record<string, unknown>]>([["gba", () => gbaBody()], ["gbc", () => gbcBody()]])(
    "creates a %s brush: the server assigns id and createdAt, the file is atomic JSON next to nothing else",
    async (family, body) => {
      await mount(family);
      const made = await created({ ...body(), id: "client-id", createdAt: 5 });
      expect(made.id).not.toBe("client-id");
      expect(made.id.length).toBeGreaterThan(0);
      expect(made.createdAt).not.toBe(5);
      const onDisk = JSON.parse(readFileSync(libPath(), "utf8"));
      expect(isTerrainLibraryFile(onDisk)).toBe(true);
      expect(onDisk.version).toBe(1);
      expect(readFileSync(libPath(), "utf8").endsWith("\n")).toBe(true);
      expect(readdirSync(join(root, "pokemap"))).toEqual(["terrain-brushes.json"]); // no temp file left behind
      expect(existsSync(join(root, ".pokemap"))).toBe(false);
      const listed = await (await get("/api/terrain-brushes")).json() as Array<{ id: string }>;
      expect(listed.map((b) => b.id)).toEqual([made.id]);
    },
  );

  it("trims the name on save; a duplicate name (also after trimming) is 409 and leaves the file bytes unchanged", async () => {
    await mount("gba");
    const made = await created(gbaBody("  Sea "));
    expect(made.name).toBe("Sea");
    const before = fileBytes();
    expect((await post(gbaBody("Sea"))).status).toBe(409);
    expect((await post(gbaBody("  Sea  "))).status).toBe(409);
    expect(fileBytes().equals(before)).toBe(true);
    expect((await post(gbaBody("sea"))).status).toBe(200); // names are case-sensitive
  });

  it.each([
    ["a non-string name", gbaBody("x", { name: 7 })],
    ["an empty name", gbaBody("   ")],
    ["a name over 64 characters", gbaBody("x".repeat(65))],
    ["a family that is not this mount's", gbcBody()],
    ["a missing centre role", gbaBody("A", { roles: { "124": { metatileId: 11, collision: 0, elevation: 0 } } })],
    ["a role key that is not canonical", gbaBody("B", { roles: { ...gbaRoles(), "3": { metatileId: 12, collision: 0, elevation: 0 } } })],
    ["an erase block that is also a role block", gbaBody("C", { erase: { metatileId: 11, collision: 0, elevation: 0 } })],
    ["a collision of 4", gbaBody("D", { roles: { "255": { metatileId: 10, collision: 4, elevation: 0 } } })],
    ["a GBA brush with no split", gbaBody("E", { split: undefined })],
    ["extraMembers that is not an array", gbaBody("F", { extraMembers: "60" })],
  ])("create refuses %s with 400 and writes nothing", async (_label, body) => {
    await mount("gba");
    expect((await post(body)).status).toBe(400);
    expect(existsSync(libPath())).toBe(false);
  });

  it("create refuses a body that is not an object (null, array, string) with 400", async () => {
    await mount("gba");
    for (const body of [null, [], "x", 7]) expect((await post(body)).status).toBe(400);
    expect(existsSync(libPath())).toBe(false);
  });

  it("a GBC mount refuses a GBA-shaped brush with 400", async () => {
    await mount("gbc");
    expect((await post(gbaBody())).status).toBe(400);
  });

  it("the invalid-brush answer carries the reasons", async () => {
    await mount("gba");
    const r = await post(gbaBody("C", { erase: { metatileId: 11, collision: 0, elevation: 0 } }));
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toContain("the erase block is also a terrain block, so erase would never erase");
  });

  it("answers 500 when pokemap is a file, so the directory cannot be created", async () => {
    writeFileSync(join(root, "pokemap"), "not a directory");
    await mount("gba");
    expect((await post(gbaBody())).status).toBe(500);
    expect((await get("/api/terrain-brushes")).status).toBe(200); // ENOTDIR on read is an empty library
  });
});

describe("terrainRoutes replace, rename and delete", () => {
  it("PUT replaces roles, extraMembers and erase and keeps id, name, family, tie and createdAt", async () => {
    await mount("gba");
    const made = await created(gbaBody());
    const replacement = {
      roles: { "255": { metatileId: 20, collision: 2, elevation: 4 }, "7": { metatileId: 21, collision: 3, elevation: 5 } },
      extraMembers: [70, 71],
      erase: { metatileId: 2, collision: 0, elevation: 0 },
    };
    const r = await put(made.id, replacement);
    expect(r.status).toBe(200);
    const back = await r.json() as Record<string, unknown>;
    expect(back).toMatchObject({ id: made.id, name: "Sea", family: "gba", tilesetFiles: GBA_FILES, split: SPLIT, createdAt: made.createdAt, ...replacement });
    const disk = fileJson().brushes;
    expect(disk).toHaveLength(1);
    expect(disk[0]).toMatchObject({ id: made.id, ...replacement });
  });

  it("PUT ignores a name, family or tie in the body (only the role table is replaceable)", async () => {
    await mount("gbc");
    const made = await created(gbcBody());
    const r = await put(made.id, { ...gbcBody(), name: "Renamed", family: "gba", tilesetFiles: ["x"], roles: { "255": { metatileId: 54 } } });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ name: "Pond", family: "gbc", tilesetFiles: GBC_FILES, roles: { "255": { metatileId: 54 } } });
  });

  it.each([
    ["no centre", { roles: { "124": { metatileId: 11, collision: 0, elevation: 0 } }, extraMembers: [], erase: { metatileId: 1, collision: 0, elevation: 0 } }],
    ["an erase block that is a role block", { roles: gbaRoles(), extraMembers: [], erase: { metatileId: 10, collision: 0, elevation: 0 } }],
    ["roles missing", { extraMembers: [], erase: { metatileId: 1, collision: 0, elevation: 0 } }],
    ["a bad elevation", { roles: { "255": { metatileId: 10, collision: 0, elevation: 99 } }, extraMembers: [], erase: { metatileId: 1, collision: 0, elevation: 0 } }],
  ])("PUT with %s is 400 and the file bytes are unchanged", async (_label, body) => {
    await mount("gba");
    const made = await created(gbaBody());
    const before = fileBytes();
    expect((await put(made.id, body)).status).toBe(400);
    expect(fileBytes().equals(before)).toBe(true);
  });

  it("rename changes only the name; a duplicate name is 409", async () => {
    await mount("gba");
    const a = await created(gbaBody("Sea"));
    await created(gbaBody("Lake"));
    const r = await patch(a.id, { name: " Ocean " });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ id: a.id, name: "Ocean", createdAt: a.createdAt });
    const before = fileBytes();
    expect((await patch(a.id, { name: "Lake" })).status).toBe(409);
    expect((await patch(a.id, { name: "" })).status).toBe(400);
    expect((await patch(a.id, {})).status).toBe(400);
    expect(fileBytes().equals(before)).toBe(true);
  });

  it("a brush that is listed disabled (erase block is also a role block) can still be renamed", async () => {
    await mount("gba");
    const made = await created(gbaBody("Sea"));
    const on = fileJson().brushes[0] as unknown as Record<string, unknown>;
    writeLib([{ ...on, erase: { metatileId: 10, collision: 0, elevation: 0 } }]);
    const r = await patch(made.id, { name: "Ocean" });
    expect(r.status).toBe(200);
    expect(fileJson().brushes[0]).toMatchObject({ id: made.id, name: "Ocean", erase: { metatileId: 10 } });
  });

  it("delete removes the brush; deleting it again is 404", async () => {
    await mount("gba");
    const a = await created(gbaBody("Sea"));
    const b = await created(gbaBody("Lake"));
    expect(await (await del(a.id)).json()).toEqual({ ok: true });
    expect(fileJson().brushes.map((x) => x.id)).toEqual([b.id]);
    expect((await del(a.id)).status).toBe(404);
  });

  it("an unknown id is 404 for PUT, PATCH and DELETE; a malformed id escape is 400", async () => {
    await mount("gba");
    await created(gbaBody());
    const roleTable = { roles: gbaRoles(), extraMembers: [], erase: { metatileId: 1, collision: 0, elevation: 0 } };
    expect((await put("nope", roleTable)).status).toBe(404);
    expect((await patch("nope", { name: "X" })).status).toBe(404);
    expect((await del("nope")).status).toBe(404);
    for (const method of ["PUT", "PATCH", "DELETE"]) expect((await send(method, "/api/terrain-brushes/%E0%A4%A", {})).status).toBe(400);
  });
});

describe("terrainRoutes refuses a corrupt library and never rewrites it (D25 at file level, spec T11)", () => {
  const goodBrush = { id: "b", name: "Sea", family: "gba", tilesetFiles: GBA_FILES, split: SPLIT, roles: gbaRoles(), extraMembers: [], erase: { metatileId: 1, collision: 0, elevation: 0 }, createdAt: 1 };
  const BAD: Array<[string, Buffer]> = [
    ["not JSON", Buffer.from("{ nope")],
    ["invalid UTF-8", Buffer.from([0x7b, 0xff, 0xfe, 0x7d])],
    ["an array at the top", Buffer.from("[]")],
    ["the wrong version", Buffer.from(JSON.stringify({ version: 2, brushes: [] }))],
    ["a brush with a non-canonical role key", Buffer.from(JSON.stringify({ version: 1, brushes: [{ ...goodBrush, roles: { ...gbaRoles(), "3": { metatileId: 1, collision: 0, elevation: 0 } } }] }))],
    ["duplicate brush names", Buffer.from(JSON.stringify({ version: 1, brushes: [goodBrush, { ...goodBrush, id: "c" }] }))],
  ];
  it.each(BAD)("%s: GET, POST, PUT, PATCH and DELETE answer 409 and the bytes never change", async (_label, bytes) => {
    mkdirSync(join(root, "pokemap"), { recursive: true });
    writeFileSync(libPath(), bytes);
    await mount("gba");
    expect((await get("/api/terrain-brushes")).status).toBe(409);
    expect((await post(gbaBody())).status).toBe(409);
    expect((await put("b", { roles: gbaRoles(), extraMembers: [], erase: { metatileId: 1, collision: 0, elevation: 0 } })).status).toBe(409);
    expect((await patch("b", { name: "X" })).status).toBe(409);
    expect((await del("b")).status).toBe(409);
    expect(fileBytes().equals(bytes)).toBe(true);
  });

  it("the file is read on every request: an edit between two requests is seen by the second", async () => {
    await mount("gba");
    expect(await (await get("/api/terrain-brushes")).json()).toEqual([]);
    writeLib([goodBrush]);
    expect(((await (await get("/api/terrain-brushes")).json()) as Array<{ id: string }>).map((b) => b.id)).toEqual(["b"]);
    writeLib([{ ...goodBrush, id: "z", name: "Other" }]);
    expect(((await (await get("/api/terrain-brushes")).json()) as Array<{ id: string }>).map((b) => b.id)).toEqual(["z"]);
  });
});

describe("terrainRoutes path ownership", () => {
  it("answers only /api/terrain-brushes[/id]; anything else is not handled (returns false, sends nothing)", () => {
    const route = terrainRoutes({ root, family: "gba" });
    const calls: unknown[] = [];
    const send = (code: number, body: unknown) => calls.push([code, body]);
    const req = (method: string) => ({ method }) as never;
    for (const [method, path] of [["GET", "/api/patterns"], ["GET", "/api/terrain-brushesX"], ["GET", "/api/terrain"], ["POST", "/api/sidecar"], ["PUT", "/api/terrain-brushes"], ["GET", "/api/terrain-brushes/x"], ["POST", "/api/terrain-brushes/x"]] as const) {
      expect(route(req(method), new URL(`http://localhost${path}`), send), `${method} ${path}`).toBe(false);
    }
    expect(calls).toEqual([]);
  });
});

describe("loadBrushForMap: the one loader both paint routes call (T12, 14B-4)", () => {
  const ctx = { family: "gba" as Family, openTilesetFiles: GBA_FILES, split: SPLIT };
  const brush = (over: Record<string, unknown> = {}) => ({ id: "b", name: "Sea", family: "gba", tilesetFiles: GBA_FILES, split: SPLIT, roles: gbaRoles(), extraMembers: [60], erase: { metatileId: 1, collision: 0, elevation: 0 }, createdAt: 1, ...over });

  it("returns the brush when it exists, is valid and fits the open map", () => {
    writeLib([brush()]);
    const r = loadBrushForMap(root, "b", ctx);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.brush).toMatchObject({ id: "b", name: "Sea" });
  });

  it("an id that is not in the library, or no library file at all, is `missing`", () => {
    expect(loadBrushForMap(root, "b", ctx)).toEqual({ ok: false, kind: "missing", error: "no brush b" });
    writeLib([brush()]);
    expect(loadBrushForMap(root, "other", ctx)).toEqual({ ok: false, kind: "missing", error: "no brush other" });
  });

  it("a corrupt library is `corrupt` and the file is untouched", () => {
    mkdirSync(join(root, "pokemap"), { recursive: true });
    writeFileSync(libPath(), "{ nope");
    const r = loadBrushForMap(root, "b", ctx);
    expect(r).toMatchObject({ ok: false, kind: "corrupt" });
    expect(readFileSync(libPath(), "utf8")).toBe("{ nope");
  });

  it("a brush that fails validation is `invalid`, with its reasons", () => {
    writeLib([brush({ erase: { metatileId: 11, collision: 0, elevation: 0 } })]);
    expect(loadBrushForMap(root, "b", ctx)).toEqual({ ok: false, kind: "invalid", error: "the erase block is also a terrain block, so erase would never erase" });
  });

  it("a block id past the saved block count the caller passes is `invalid`", () => {
    writeLib([brush()]);
    const r = loadBrushForMap(root, "b", { ...ctx, blockCount: 11 });
    expect(r).toEqual({ ok: false, kind: "invalid", error: "block 11 is past the tileset's 11 saved blocks; block 60 is past the tileset's 11 saved blocks" });
    expect(loadBrushForMap(root, "b", { ...ctx, blockCount: 61 }).ok).toBe(true);
  });

  it("a brush tied to other tileset files, another split or the other family is `incompatible`, with the reason", () => {
    writeLib([brush()]);
    const files = loadBrushForMap(root, "b", { ...ctx, openTilesetFiles: ["data/tilesets/primary/general", "data/tilesets/secondary/rustboro"] });
    expect(files).toMatchObject({ ok: false, kind: "incompatible" });
    if (!files.ok) expect(files.error).toMatch(/secondary tileset/);
    expect(loadBrushForMap(root, "b", { ...ctx, split: { primary: 640, secondary: 384 } })).toMatchObject({ ok: false, kind: "incompatible" });
    expect(loadBrushForMap(root, "b", { ...ctx, family: "gbc", openTilesetFiles: GBC_FILES, split: undefined })).toMatchObject({ ok: false, kind: "incompatible" });
  });

  it("a brush edited between two loads is seen by the second (the file is read every time)", () => {
    writeLib([brush()]);
    const first = loadBrushForMap(root, "b", ctx);
    writeLib([brush({ roles: { "255": { metatileId: 30, collision: 0, elevation: 0 } } })]);
    const second = loadBrushForMap(root, "b", ctx);
    expect(first.ok && first.brush.roles["255"]).toMatchObject({ metatileId: 10 });
    expect(second.ok && second.brush.roles["255"]).toMatchObject({ metatileId: 30 });
  });
});

// The same module is mounted by both real handlers (D23a). Hermetic temp copies, never the subject repos.
describe.skipIf(!hasProject(SUBJECT_ROOT))("mounted in the GBA handler", () => {
  let gbaRoot: string;
  let handler: ProjectHandler;
  let gbaServer: Server;
  let gbaBase: string;
  beforeAll(async () => {
    gbaRoot = copyGbaTilesetProject();
    handler = createProjectHandler(gbaRoot);
    gbaServer = createHttpServer(handler.handle);
    await new Promise<void>((done) => gbaServer.listen(0, "127.0.0.1", done));
    gbaBase = `http://127.0.0.1:${(gbaServer.address() as AddressInfo).port}`;
  }, 60_000);
  afterAll(async () => {
    if (gbaServer) await new Promise<void>((done) => gbaServer.close(() => done()));
    handler?.dispose();
    if (gbaRoot) removeGbaTemp(gbaRoot);
  });

  it("answers list, create, replace, rename and delete through the real handler", async () => {
    const json = { "content-type": "application/json" };
    expect(await (await fetch(`${gbaBase}/api/terrain-brushes`)).json()).toEqual([]);
    const made = await (await fetch(`${gbaBase}/api/terrain-brushes`, { method: "POST", headers: json, body: JSON.stringify(gbaBody()) })).json() as { id: string };
    expect(isTerrainLibraryFile(JSON.parse(readFileSync(join(gbaRoot, TERRAIN_LIBRARY_PATH), "utf8")))).toBe(true);
    const replaced = await fetch(`${gbaBase}/api/terrain-brushes/${made.id}`, { method: "PUT", headers: json, body: JSON.stringify({ roles: gbaRoles(), extraMembers: [], erase: { metatileId: 1, collision: 0, elevation: 0 } }) });
    expect(replaced.status).toBe(200);
    const renamed = await fetch(`${gbaBase}/api/terrain-brushes/${made.id}`, { method: "PATCH", headers: json, body: JSON.stringify({ name: "Renamed" }) });
    expect(renamed.status).toBe(200);
    expect((await fetch(`${gbaBase}/api/terrain-brushes/${made.id}`, { method: "DELETE" })).status).toBe(200);
    expect(await (await fetch(`${gbaBase}/api/terrain-brushes`)).json()).toEqual([]);
    // Mounted ahead of the 404 fallthrough, and a body that is not JSON is still refused by the shared preamble.
    expect((await fetch(`${gbaBase}/api/terrain-brushes`, { method: "POST", headers: { "content-type": "text/plain" }, body: "x" })).status).toBe(415);
  });
});

describe.skipIf(!hasGbcProject(GBC_SUBJECT_ROOT))("mounted in the GBC handler", () => {
  let gbcRoot: string;
  let gbcServer: Server;
  let gbcBase: string;
  let handler: ProjectHandler | undefined;
  beforeAll(async () => {
    gbcRoot = copyGbcSubjectToTemp();
    handler = createGbcProjectHandler(gbcRoot);
    gbcServer = createHttpServer(handler.handle);
    await new Promise<void>((done) => gbcServer.listen(0, "127.0.0.1", done));
    gbcBase = `http://127.0.0.1:${(gbcServer.address() as AddressInfo).port}`;
  }, 60_000);
  afterAll(async () => {
    if (gbcServer) await new Promise<void>((done) => gbcServer.close(() => done()));
    handler?.dispose();
    if (gbcRoot) removeTemp(gbcRoot);
  });

  it("answers list, create, replace, rename and delete through the real handler", async () => {
    const json = { "content-type": "application/json" };
    expect(await (await fetch(`${gbcBase}/api/terrain-brushes`)).json()).toEqual([]);
    const made = await (await fetch(`${gbcBase}/api/terrain-brushes`, { method: "POST", headers: json, body: JSON.stringify(gbcBody()) })).json() as { id: string };
    expect(isTerrainLibraryFile(JSON.parse(readFileSync(join(gbcRoot, TERRAIN_LIBRARY_PATH), "utf8")))).toBe(true);
    const replaced = await fetch(`${gbcBase}/api/terrain-brushes/${made.id}`, { method: "PUT", headers: json, body: JSON.stringify({ roles: { "255": { metatileId: 54 } }, extraMembers: [], erase: { metatileId: 1 } }) });
    expect(replaced.status).toBe(200);
    const renamed = await fetch(`${gbcBase}/api/terrain-brushes/${made.id}`, { method: "PATCH", headers: json, body: JSON.stringify({ name: "Renamed" }) });
    expect(renamed.status).toBe(200);
    expect((await fetch(`${gbcBase}/api/terrain-brushes/${made.id}`, { method: "DELETE" })).status).toBe(200);
    expect(await (await fetch(`${gbcBase}/api/terrain-brushes`)).json()).toEqual([]);
    // A GBA-shaped brush is refused by the GBC mount.
    expect((await fetch(`${gbcBase}/api/terrain-brushes`, { method: "POST", headers: json, body: JSON.stringify(gbaBody()) })).status).toBe(400);
  });
});
