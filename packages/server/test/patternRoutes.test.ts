import { describe, it, expect, beforeEach, afterEach, afterAll, beforeAll } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { patternRoutes } from "../src/patternRoutes.js";
import { sendJson } from "../src/http.js";
import { createProjectHandler, type ProjectHandler } from "../src/index.js";
import { createGbcProjectHandler } from "../src/gbcRoutes.js";
import { PATTERN_LIBRARY_PATH } from "@pokemap/core/config/paths";
import { isPatternLibraryFile } from "@pokemap/core/world/patterns";
import { hasProject, SUBJECT_ROOT } from "@pokemap/core/test/helpers/corpus.js";
import { copyGbaTilesetProject, removeGbaTemp } from "@pokemap/core/test/helpers/gbaTilesetProject.js";
import { copyGbcSubjectToTemp, hasGbcProject, removeTemp, GBC_SUBJECT_ROOT } from "@pokemap/core/test/gbc/helpers/corpus.js";

// Plan 14A task 14A-3 (spec S6, S11, S15, B4, B7, B10): the pattern LIBRARY routes (list, create, rename,
// delete) for `pokemap/patterns.json`. Like sidecarRoutes.test.ts, the module is mounted bare: a temp root
// and a family flag, no project. Placement never uses these routes (S11, B10), so none is tested here.
//
// URL shapes pinned here (14A-6 consumes them):
//   GET    /api/patterns        -> 200 SavedPattern[]
//   POST   /api/patterns        -> 200 SavedPattern     (server assigns id and createdAt)
//   PATCH  /api/patterns/<id>   -> 200 SavedPattern     body { name }
//   DELETE /api/patterns/<id>   -> 200 { ok: true }
// Status codes: 400 bad body / name / id, 404 unknown id, 409 duplicate name or a library file that is
// corrupt or the wrong version (every route refuses it and never rewrites it), 500 on an I/O failure.

type Family = "gba" | "gbc";

let root: string;
let server: Server;
let base: string;

const GBA_FILES = ["data/tilesets/primary/general", "data/tilesets/secondary/petalburg"];
const GBC_FILES = ["gfx/tilesets/johto.png"];

const gbaCell = (metatileId: number, collision = 0, elevation = 3) => ({ metatileId, collision, elevation });

const gbaBody = (name = "House", extra: Record<string, unknown> = {}) => ({
  name, width: 2, height: 1, family: "gba", tilesetFiles: GBA_FILES, split: { primary: 512, secondary: 512 },
  cells: [[gbaCell(1), gbaCell(2, 1, 4)]], ...extra,
});
const gbcBody = (name = "Pond", extra: Record<string, unknown> = {}) => ({
  name, width: 1, height: 2, family: "gbc", tilesetFiles: GBC_FILES,
  cells: [[{ metatileId: 7 }], [{ metatileId: 8 }]], ...extra,
});

const mount = async (family: Family): Promise<void> => {
  // Built once, like the real mounts: a closure-state regression is visible.
  const route = patternRoutes({ root, family });
  server = createHttpServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const send = (code: number, body: unknown) => sendJson(res, code, body);
    if (route(req, url, send)) return;
    sendJson(res, 404, { error: "not found" });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
const stop = (): Promise<void> => new Promise((done) => server.close(() => done()));

const get = (path: string) => fetch(`${base}${path}`);
const send = (method: string, path: string, body?: unknown) =>
  fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const post = (body: unknown) => send("POST", "/api/patterns", body);
const patch = (id: string, body: unknown) => send("PATCH", `/api/patterns/${encodeURIComponent(id)}`, body);
const del = (id: string) => send("DELETE", `/api/patterns/${encodeURIComponent(id)}`);

const libPath = () => join(root, PATTERN_LIBRARY_PATH);
const fileBytes = () => readFileSync(libPath());
const fileJson = () => JSON.parse(readFileSync(libPath(), "utf8")) as { version: number; patterns: { id: string; name: string }[] };
const created = async (body: unknown) => {
  const r = await post(body);
  expect(r.status).toBe(200);
  return await r.json() as { id: string; name: string; createdAt: number };
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pokemap-pattern-routes-"));
});

afterEach(async () => {
  if (server) await stop();
  // Same guard as sidecarRoutes.test.ts: refuse to delete anything outside a `pokemap-pattern-routes-` temp dir.
  if (!resolve(root).startsWith(join(resolve(tmpdir()), "pokemap-pattern-routes-"))) {
    throw new Error("scratch cleanup escaped temp root");
  }
  rmSync(root, { recursive: true, force: true });
});

describe("patternRoutes list and create (mounted bare)", () => {
  it("lists an empty library when the project has no file, and does not create one", async () => {
    await mount("gba");
    const r = await get("/api/patterns");
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual([]);
    expect(existsSync(join(root, "pokemap"))).toBe(false);
  });

  it.each([
    ["gba", gbaBody()],
    ["gbc", gbcBody()],
  ] as const)("create (%s) writes pokemap/patterns.json that passes isPatternLibraryFile, and list returns it", async (family, body) => {
    await mount(family);
    const made = await created(body);
    expect(typeof made.id).toBe("string");
    expect(made.id.length).toBeGreaterThan(0);
    expect(typeof made.createdAt).toBe("number");
    expect(made.name).toBe(body.name);

    const onDisk = JSON.parse(readFileSync(libPath(), "utf8")) as unknown;
    expect(isPatternLibraryFile(onDisk)).toBe(true);
    expect((onDisk as { version: number }).version).toBe(1);
    expect(readFileSync(libPath(), "utf8").endsWith("\n")).toBe(true);

    const listed = await (await get("/api/patterns")).json() as unknown[];
    expect(listed).toEqual([made]);
    expect(made).toMatchObject({ width: body.width, height: body.height, family, tilesetFiles: body.tilesetFiles, cells: body.cells });
    // Only the library file exists: no leftover temp file, no `.pokemap/` (S6).
    expect(readdirSync(join(root, "pokemap"))).toEqual(["patterns.json"]);
    expect(existsSync(join(root, ".pokemap"))).toBe(false);
  });

  it("assigns its own id and createdAt: client-supplied values and unknown fields are ignored", async () => {
    await mount("gba");
    const made = await created(gbaBody("House", { id: "client-id", createdAt: 1, junk: "x" }));
    expect(made.id).not.toBe("client-id");
    expect(made.createdAt).not.toBe(1);
    expect(Object.keys(made).sort()).toEqual(["cells", "createdAt", "family", "height", "id", "name", "split", "tilesetFiles", "width"]);
    expect(isPatternLibraryFile(JSON.parse(readFileSync(libPath(), "utf8")))).toBe(true);
  });

  it("two creates keep both patterns in order with distinct ids", async () => {
    await mount("gba");
    const a = await created(gbaBody("A"));
    const b = await created(gbaBody("B"));
    expect(a.id).not.toBe(b.id);
    expect(fileJson().patterns.map((p) => p.name)).toEqual(["A", "B"]);
  });

  it("stores the trimmed name; a 64-character name is accepted", async () => {
    await mount("gba");
    expect((await created(gbaBody("  House  "))).name).toBe("House");
    expect((await created(gbaBody("x".repeat(64)))).name).toBe("x".repeat(64));
  });

  it.each([
    ["empty", ""],
    ["whitespace only", "   "],
    ["65 characters", "x".repeat(65)],
    ["65 characters after trimming", ` ${"x".repeat(65)} `],
  ])("create refuses a %s name with 400 and writes nothing", async (_label, name) => {
    await mount("gba");
    const r = await post(gbaBody(name));
    expect(r.status).toBe(400);
    expect(typeof (await r.json() as { error: string }).error).toBe("string");
    expect(existsSync(libPath())).toBe(false);
  });

  it("create refuses a non-string name with 400", async () => {
    await mount("gba");
    expect((await post(gbaBody("House", { name: 7 }))).status).toBe(400);
    expect(existsSync(libPath())).toBe(false);
  });

  it("create with a duplicate name (also after trimming) is 409 and leaves the file bytes unchanged", async () => {
    await mount("gba");
    await created(gbaBody("House"));
    const before = fileBytes();
    expect((await post(gbaBody("House"))).status).toBe(409);
    expect((await post(gbaBody("  House "))).status).toBe(409);
    expect(fileBytes().equals(before)).toBe(true);
  });

  it("create refuses a body whose family is not the mounted family (400)", async () => {
    await mount("gba");
    expect((await post(gbcBody())).status).toBe(400);
    await stop();
    await mount("gbc");
    expect((await post(gbaBody())).status).toBe(400);
    expect(existsSync(libPath())).toBe(false);
  });

  it.each([
    ["cell rows that do not match width", gbaBody("House", { width: 3 })],
    ["rows that do not match height", gbaBody("House", { height: 2 })],
    ["a GBA cell with an out-of-range elevation", gbaBody("House", { cells: [[gbaCell(1, 0, 99), gbaCell(2)]] })],
    ["a GBA cell missing collision", gbaBody("House", { cells: [[{ metatileId: 1, elevation: 0 }, gbaCell(2)]] })],
    ["a GBA pattern with no split", (() => { const b = gbaBody() as Record<string, unknown>; delete b.split; return b; })()],
    ["a non-array tilesetFiles", gbaBody("House", { tilesetFiles: "data/tilesets/primary/general" })],
  ])("create refuses %s (400) and writes nothing", async (_label, body) => {
    await mount("gba");
    expect((await post(body)).status).toBe(400);
    expect(existsSync(libPath())).toBe(false);
  });

  it("create refuses a GBC cell that carries collision (400)", async () => {
    await mount("gbc");
    const r = await post(gbcBody("Pond", { cells: [[{ metatileId: 7, collision: 0 }], [{ metatileId: 8 }]] }));
    expect(r.status).toBe(400);
    expect(existsSync(libPath())).toBe(false);
  });

  it.each([
    ["null", "null"],
    ["an array", "[]"],
    ["a string", "\"x\""],
  ])("create refuses %s as the body (400)", async (_label, raw) => {
    await mount("gba");
    const r = await fetch(`${base}/api/patterns`, { method: "POST", headers: { "content-type": "application/json" }, body: raw });
    expect(r.status).toBe(400);
    expect(existsSync(libPath())).toBe(false);
  });

  it("create refuses invalid JSON (400)", async () => {
    await mount("gba");
    const r = await fetch(`${base}/api/patterns`, { method: "POST", headers: { "content-type": "application/json" }, body: "{not json" });
    expect(r.status).toBe(400);
  });

  it("answers 500 and keeps serving when pokemap/ cannot be created", async () => {
    await mount("gba");
    writeFileSync(join(root, "pokemap"), "a file where the folder should be");
    const r = await post(gbaBody());
    expect(r.status).toBe(500);
    expect(typeof (await r.json() as { error: string }).error).toBe("string");
    expect(readFileSync(join(root, "pokemap"), "utf8")).toBe("a file where the folder should be");
    expect((await get("/api/patterns")).status).toBe(200);
  });
});

describe("patternRoutes rename and delete (mounted bare)", () => {
  it("rename changes only the name, in the file and in the list", async () => {
    await mount("gba");
    const a = await created(gbaBody("A"));
    await created(gbaBody("B"));
    const r = await patch(a.id, { name: "  Renamed " });
    expect(r.status).toBe(200);
    const body = await r.json() as Record<string, unknown>;
    expect(body).toMatchObject({ id: a.id, name: "Renamed", createdAt: a.createdAt });
    expect(fileJson().patterns.map((p) => p.name)).toEqual(["Renamed", "B"]);
    // Everything but the name is exactly what create stored.
    expect({ ...body, name: a.name }).toEqual(a);
  });

  it("renaming a pattern to its own name is allowed", async () => {
    await mount("gba");
    const a = await created(gbaBody("A"));
    expect((await patch(a.id, { name: "A" })).status).toBe(200);
  });

  it("rename to another pattern's name is 409 and leaves the file bytes unchanged", async () => {
    await mount("gba");
    const a = await created(gbaBody("A"));
    await created(gbaBody("B"));
    const before = fileBytes();
    expect((await patch(a.id, { name: "B" })).status).toBe(409);
    expect((await patch(a.id, { name: " B " })).status).toBe(409);
    expect(fileBytes().equals(before)).toBe(true);
  });

  it.each([
    ["empty", { name: "" }],
    ["65 characters", { name: "x".repeat(65) }],
    ["a number", { name: 3 }],
    ["missing", {}],
  ])("rename refuses a %s name (400) and leaves the file bytes unchanged", async (_label, body) => {
    await mount("gba");
    const a = await created(gbaBody("A"));
    const before = fileBytes();
    expect((await patch(a.id, body)).status).toBe(400);
    expect(fileBytes().equals(before)).toBe(true);
  });

  it("rename refuses a non-object body (400)", async () => {
    await mount("gba");
    const a = await created(gbaBody("A"));
    const r = await fetch(`${base}/api/patterns/${a.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: "[]" });
    expect(r.status).toBe(400);
  });

  it("rename and delete of an unknown id are 404", async () => {
    await mount("gba");
    await created(gbaBody("A"));
    const before = fileBytes();
    expect((await patch("nope", { name: "Z" })).status).toBe(404);
    expect((await del("nope")).status).toBe(404);
    expect(fileBytes().equals(before)).toBe(true);
  });

  it("a malformed percent-escape in the id is 400, not a 500", async () => {
    await mount("gba");
    expect((await fetch(`${base}/api/patterns/%E0%A4%A`, { method: "DELETE" })).status).toBe(400);
    expect((await fetch(`${base}/api/patterns/%E0%A4%A`, { method: "PATCH", headers: { "content-type": "application/json" }, body: "{\"name\":\"x\"}" })).status).toBe(400);
  });

  it("delete removes only that pattern; deleting the last leaves a valid empty library", async () => {
    await mount("gba");
    const a = await created(gbaBody("A"));
    const b = await created(gbaBody("B"));
    const r = await del(a.id);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(fileJson().patterns.map((p) => p.id)).toEqual([b.id]);
    expect((await del(b.id)).status).toBe(200);
    expect(fileJson()).toEqual({ version: 1, patterns: [] });
    expect(await (await get("/api/patterns")).json()).toEqual([]);
    expect(readdirSync(join(root, "pokemap"))).toEqual(["patterns.json"]);
  });
});

describe("patternRoutes refuse a bad library file on every route (Review Focus 3)", () => {
  const goodGba = { id: "p1", name: "House", width: 1, height: 1, family: "gba", tilesetFiles: GBA_FILES, split: 1, cells: [[gbaCell(1)]], createdAt: 1 };
  // 0xE9 is a lone Latin-1 byte: invalid UTF-8 that a lossy decode turns into U+FFFD and then rewrites.
  const latin1Library = (): Buffer => {
    const bytes = Buffer.from(JSON.stringify({ version: 1, patterns: [{ ...goodGba, name: "Cafe" }] }));
    bytes[bytes.indexOf("Cafe") + 3] = 0xe9;
    return bytes;
  };
  const BAD: [string, string | Buffer][] = [
    ["invalid JSON", "{not json"],
    ["truncated JSON", JSON.stringify({ version: 1, patterns: [goodGba] }).slice(0, 40)],
    ["an empty file", ""],
    ["wrong version", JSON.stringify({ version: 2, patterns: [] })],
    ["no version", JSON.stringify({ patterns: [] })],
    ["a byte that is not valid UTF-8 inside an otherwise valid library", latin1Library()],
    ["a top-level array", "[]"],
    ["patterns not an array", JSON.stringify({ version: 1, patterns: {} })],
    ["a pattern with ragged rows", JSON.stringify({ version: 1, patterns: [{ ...goodGba, width: 2 }] })],
    ["two patterns with the same id", JSON.stringify({ version: 1, patterns: [goodGba, { ...goodGba, name: "Other" }] })],
    ["two patterns with the same name", JSON.stringify({ version: 1, patterns: [goodGba, { ...goodGba, id: "p2" }] })],
    ["a name that is not trimmed", JSON.stringify({ version: 1, patterns: [{ ...goodGba, name: " House" }] })],
    ["a name longer than 64 characters", JSON.stringify({ version: 1, patterns: [{ ...goodGba, name: "x".repeat(65) }] })],
    ["an empty name", JSON.stringify({ version: 1, patterns: [{ ...goodGba, name: "" }] })],
    ["a GBC pattern whose cell has collision", JSON.stringify({ version: 1, patterns: [{ ...goodGba, family: "gbc", split: undefined, cells: [[{ metatileId: 1, collision: 0 }]] }] })],
  ];

  it.each(BAD)("%s: GET, POST, PATCH and DELETE all answer 409 and never rewrite the file", async (_label, text) => {
    await mount("gba");
    mkdirSync(join(root, "pokemap"), { recursive: true });
    writeFileSync(libPath(), text);
    const before = fileBytes();
    for (const r of [
      await get("/api/patterns"),
      await post(gbaBody("New")),
      await patch("p1", { name: "Renamed" }),
      await del("p1"),
    ]) {
      expect(r.status).toBe(409);
      expect(typeof (await r.json() as { error: string }).error).toBe("string");
    }
    expect(fileBytes().equals(before)).toBe(true);
    expect(readdirSync(join(root, "pokemap"))).toEqual(["patterns.json"]);
  });
});

describe("patternRoutes path ownership", () => {
  it.each([
    ["GET", "/api/patternsx"],
    ["GET", "/api/pattern"],
    ["GET", "/api/patterns/"],
    ["PUT", "/api/patterns"],
    ["DELETE", "/api/patterns"],
    ["GET", "/api/patterns/abc"],
    ["POST", "/api/patterns/abc"],
    ["PUT", "/api/patterns/abc"],
    ["GET", "/api/world"],
  ])("%s %s is not handled and sends nothing", (method, path) => {
    const calls: unknown[] = [];
    const route = patternRoutes({ root, family: "gba" });
    const handled = route({ method } as never, new URL(`http://localhost${path}`), (code, body) => calls.push([code, body]));
    expect(handled).toBe(false);
    expect(calls).toEqual([]);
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

  it("answers list, create, rename and delete through the real handler", async () => {
    expect(await (await fetch(`${gbaBase}/api/patterns`)).json()).toEqual([]);
    const made = await (await fetch(`${gbaBase}/api/patterns`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(gbaBody()) })).json() as { id: string };
    expect(isPatternLibraryFile(JSON.parse(readFileSync(join(gbaRoot, PATTERN_LIBRARY_PATH), "utf8")))).toBe(true);
    const renamed = await fetch(`${gbaBase}/api/patterns/${made.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Renamed" }) });
    expect(renamed.status).toBe(200);
    expect((await fetch(`${gbaBase}/api/patterns/${made.id}`, { method: "DELETE" })).status).toBe(200);
    expect(await (await fetch(`${gbaBase}/api/patterns`)).json()).toEqual([]);
    // Mounted ahead of the 404 fallthrough, and a body that is not JSON is still refused by the shared preamble.
    expect((await fetch(`${gbaBase}/api/patterns`, { method: "POST", headers: { "content-type": "text/plain" }, body: "x" })).status).toBe(415);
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

  it("answers list, create, rename and delete through the real handler", async () => {
    expect(await (await fetch(`${gbcBase}/api/patterns`)).json()).toEqual([]);
    const made = await (await fetch(`${gbcBase}/api/patterns`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(gbcBody()) })).json() as { id: string };
    expect(isPatternLibraryFile(JSON.parse(readFileSync(join(gbcRoot, PATTERN_LIBRARY_PATH), "utf8")))).toBe(true);
    const renamed = await fetch(`${gbcBase}/api/patterns/${made.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Renamed" }) });
    expect(renamed.status).toBe(200);
    expect((await fetch(`${gbcBase}/api/patterns/${made.id}`, { method: "DELETE" })).status).toBe(200);
    expect(await (await fetch(`${gbcBase}/api/patterns`)).json()).toEqual([]);
    // A GBA-shaped pattern is refused by the GBC mount.
    expect((await fetch(`${gbcBase}/api/patterns`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(gbaBody()) })).status).toBe(400);
  });
});
