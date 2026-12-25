// Task 14C-7: POST /api/map-create/plan and /commit.
//
// The first block mounts the routes on a made-up folder with a fake planner, so
// CI runs every refusal. The second runs both families through the hub on fresh
// scratch copies of the subjects (never the real roots).
import { afterEach, describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync, appendFileSync } from "node:fs";
import { createServer as createHttp, request, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import type { AtomicIo } from "@pokemap/core/write/atomic";
import { SUBJECT_ROOT, hasProject } from "@pokemap/core/test/helpers/corpus.js";
import { GBC_SUBJECT_ROOT, hasGbcProject } from "@pokemap/core/test/gbc/helpers/corpus.js";
import { COPY_ALLOW_LISTS, createScratchDir, removeScratchDir, type Family } from "@pokemap/core/test/helpers/testRoots.js";
import { createHub } from "../src/hub.js";
import { mapCreateRoutes, textDiff, type MapCreateDeps, type MapCreatePlan } from "../src/mapCreateRoutes.js";
import { sendJson } from "../src/http.js";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const post = async (port: number, path: string, body: unknown): Promise<{ status: number; body: Json }> => {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() as Json };
};
const getJson = async (port: number, path: string) => (await fetch(`http://127.0.0.1:${port}${path}`)).json() as Promise<Json>;

/** Every file and folder under root (folders end in `/`), files with their bytes. */
function tree(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .map((e) => {
      const p = join(e.parentPath, e.name);
      const rel = relative(root, p).split(sep).join("/");
      return e.isFile() ? `${rel}:${readFileSync(p).toString("base64")}` : `${rel}/`;
    })
    .sort();
}

// ---------------------------------------------------------------- fake planner

const FORM = { name: "Delta", group: "TOWNS", source: { kind: "copy", fromMap: "Alpha" } };

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function bare(over: Partial<MapCreateDeps<typeof FORM>> = {}) {
  const root = mkdtempSync(join(tmpdir(), "pokemap-mapcreate-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "shared.txt"), "a\nb\n");
  writeFileSync(join(root, "neighbour.json"), "{}\n");
  const log: string[] = [];
  const read = (rel: string) => readFileSync(join(root, rel));
  const plan = (form: typeof FORM): MapCreatePlan => {
    if (form.name.includes("/")) return { files: [], warnings: [], refusals: [{ code: "INVALID_NAME", message: "bad name" }] };
    return {
      files: [
        { path: join(root, "maps", "New", "map.bin"), before: null, after: Buffer.from([0, 1]) },
        { path: join(root, "shared.txt"), before: read("shared.txt"), after: Buffer.from(`a\nb\n${form.name}\n`) },
        { path: join(root, "neighbour.json"), before: read("neighbour.json"), after: Buffer.from(`{"to":"${form.name}"}\n`) },
      ],
      warnings: ["W"],
      refusals: [],
    };
  };
  const route = mapCreateRoutes<typeof FORM>({
    root, family: "gbc", plan, options: (map) => {
      if (map === "Broken") throw new Error("cannot read maps/Broken.blk: short");
      return map === "Alpha" ? { group: "TOWNS" } : undefined;
    }, dirtyMaps: () => [], disposed: () => false, reload: () => log.push("reload"), ...over,
  });
  const server: Server = createHttp((req, res) => {
    const send = (code: number, body: unknown) => { log.push("send"); sendJson(res, code, body); };
    if (!route(req, new URL(req.url ?? "/", "http://localhost"), send)) send(404, { error: "not found" });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanups.push(() => new Promise<void>((r) => server.close(() => r())));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const fingerprint = async () => (await post(port, "/api/map-create/plan", FORM)).body.fingerprint as string;
  const commit = (body: unknown) => post(port, "/api/map-create/commit", body);
  return { root, port, server, log, fingerprint, commit };
}

describe("mapCreateRoutes (made-up project)", () => {
  it("plan lists new and modified files with relative paths and diffs, and writes nothing", async () => {
    const t = await bare();
    const before = tree(t.root);
    const { status, body } = await post(t.port, "/api/map-create/plan", FORM);
    expect(status).toBe(200);
    expect(body.files).toEqual([
      { path: "maps/New/map.bin", status: "new", bytes: 2 },
      { path: "shared.txt", status: "modified", bytes: 10, diff: "@@ -1,2 +1,3 @@\n a\n b\n+Delta" },
      { path: "neighbour.json", status: "modified", bytes: 15, diff: "@@ -1,1 +1,1 @@\n-{}\n+{\"to\":\"Delta\"}" },
    ]);
    expect(body).toMatchObject({ warnings: ["W"], refusals: [] });
    expect(body.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(tree(t.root)).toEqual(before);
  });

  it.each([
    ["?map=Alpha", 200, { group: "TOWNS" }],
    ["?map=Nope", 404, { error: "no map named Nope" }],
    ["", 400, { error: "the map query is required" }],
    ["?map=", 400, { error: "the map query is required" }],
    ["?map=Broken", 500, { error: "cannot read maps/Broken.blk: short" }],
  ])("GET options%s answers %i and writes nothing", async (query, status, body) => {
    const t = await bare();
    const before = tree(t.root);
    const r = await fetch(`http://127.0.0.1:${t.port}/api/map-create/options${query}`);
    expect([r.status, await r.json()]).toEqual([status, body]);
    expect(tree(t.root)).toEqual(before);
  });

  it("commit writes every file and reloads before it answers", async () => {
    const t = await bare();
    const fingerprint = await t.fingerprint();
    t.log.length = 0;
    const r = await t.commit({ form: FORM, fingerprint });
    expect(r).toEqual({ status: 200, body: { ok: true, files: ["maps/New/map.bin", "shared.txt", "neighbour.json"] } });
    expect(t.log).toEqual(["reload", "send"]);
    expect(readFileSync(join(t.root, "neighbour.json"), "utf8")).toBe("{\"to\":\"Delta\"}\n");
    expect([...readFileSync(join(t.root, "maps/New/map.bin"))]).toEqual([0, 1]);
  });

  it.each([
    ["throws", () => { throw new Error("boom"); }, /boom/],
    ["is absent", undefined, /cannot reload/],
  ])("a reload that %s still reports the create, and asks for a reopen", async (_name, reload, reason) => {
    const t = await bare({ reload });
    const r = await t.commit({ form: FORM, fingerprint: await t.fingerprint() });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, reopenRequired: true });
    expect(r.body.warning).toMatch(/files were written.*Reopen the project/);
    expect(r.body.warning).toMatch(reason);
    expect(existsSync(join(t.root, "maps/New/map.bin"))).toBe(true);
    // The handler still holds the old project, so it creates nothing more.
    const written = tree(t.root);
    const again = await t.commit({ form: FORM, fingerprint: await t.fingerprint() });
    expect([again.status, again.body.code]).toEqual([409, "REOPEN_REQUIRED"]);
    expect(tree(t.root)).toEqual(written);
  });

  it("DIRTY_MAPS names every dirty map and writes nothing", async () => {
    let dirty: string[] = [];
    const t = await bare({ dirtyMaps: () => dirty });
    const fingerprint = await t.fingerprint();
    const before = tree(t.root);
    dirty = ["Far", "Away"];
    const r = await t.commit({ form: FORM, fingerprint });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: "DIRTY_MAPS", dirtyMaps: ["Far", "Away"] });
    expect(r.body.error).toContain("Far, Away");
    expect(tree(t.root)).toEqual(before);
  });

  it("PLAN_CHANGED when a shared file changed after the plan, and writes nothing", async () => {
    const t = await bare();
    const fingerprint = await t.fingerprint();
    appendFileSync(join(t.root, "shared.txt"), "external\n");
    const before = tree(t.root);
    const r = await t.commit({ form: FORM, fingerprint });
    expect([r.status, r.body.code]).toEqual([409, "PLAN_CHANGED"]);
    expect(tree(t.root)).toEqual(before);
  });

  it("a well-formed impossible form is a plan refusal, and commit answers 409 with it", async () => {
    const t = await bare();
    const before = tree(t.root);
    const form = { ...FORM, name: "../x" };
    const planned = await post(t.port, "/api/map-create/plan", form);
    expect([planned.status, planned.body.refusals[0].code]).toEqual([200, "INVALID_NAME"]);
    const r = await t.commit({ form, fingerprint: planned.body.fingerprint });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: "REFUSED", refusals: [{ code: "INVALID_NAME", message: "bad name" }] });
    expect(tree(t.root)).toEqual(before);
  });

  it("a malformed body or a missing fingerprint is a 400 naming the field, and writes nothing", async () => {
    const t = await bare();
    const before = tree(t.root);
    const bad: [unknown, string][] = [
      [{}, "form.name"],
      [{ ...FORM, group: 3 }, "form.group"],
      [{ ...FORM, source: null }, "form.source"],
      [{ ...FORM, source: { kind: "x" } }, "form.source.kind"],
      [{ ...FORM, source: { kind: "blank", width: "3", height: 2 } }, "form.source.width"],
      [{ ...FORM, source: { kind: "copy" } }, "form.source.fromMap"],
      [{ ...FORM, header: { border: "1" } }, "form.header.border"],
      [{ ...FORM, header: { floor_number: { x: 1 } } }, "form.header.floor_number"],
      [{ ...FORM, mapId: "MAP_X" }, "form.mapId"],
      [{ ...FORM, source: { ...FORM.source, width: 2 } }, "form.source.width"],
      [{ ...FORM, connection: { neighbour: "Alpha", direction: "north" } }, "form.connection.offset"],
    ];
    for (const [form, field] of bad) {
      for (const r of [await post(t.port, "/api/map-create/plan", form), await t.commit({ form, fingerprint: "x" })]) {
        expect(r.status).toBe(400);
        expect(r.body.error).toContain(`${field} `);
      }
    }
    for (const [body, field] of [[{}, "form"], [{ form: FORM }, "fingerprint"]] as const) {
      const r = await t.commit(body);
      expect(r.status).toBe(400);
      expect(r.body.error).toContain(`${field} `);
    }
    expect((await t.commit("{")).status).toBe(400);
    expect(tree(t.root)).toEqual(before);
  });

  it("a replaced handler answers 503 and writes nothing", async () => {
    let disposed = false;
    const t = await bare({ disposed: () => disposed });
    const fingerprint = await t.fingerprint();
    const before = tree(t.root);
    disposed = true;
    expect((await t.commit({ form: FORM, fingerprint })).status).toBe(503);
    expect(tree(t.root)).toEqual(before);
  });

  it("a handler replaced while the body is still arriving answers 503 and writes nothing", async () => {
    let disposed = false;
    const t = await bare({ disposed: () => disposed });
    const body = JSON.stringify({ form: FORM, fingerprint: await t.fingerprint() });
    const before = tree(t.root);
    // Replace the handler only once the server holds the first chunk, so the route has been entered.
    let release = () => {};
    t.server.once("request", (r) => r.once("data", () => { disposed = true; release(); }));
    const status = await new Promise<number>((done, fail) => {
      const req = request({
        host: "127.0.0.1", port: t.port, method: "POST", path: "/api/map-create/commit",
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
      }, (res) => { res.resume(); done(res.statusCode!); });
      req.on("error", fail);
      release = () => req.end(body.slice(10));
      req.write(body.slice(0, 10));
    });
    expect(status).toBe(503);
    expect(tree(t.root)).toEqual(before);
  });

  it.each(["map.bin", "neighbour.json"])("a failed write of %s leaves no new file or folder and an unchanged neighbour", async (name) => {
    const io: AtomicIo = {
      existsSync, readFileSync: (p) => readFileSync(p), writeFileSync, unlinkSync,
      renameSync: (from, to) => {
        if (to.endsWith(name)) throw new Error("injected");
        renameSync(from, to);
      },
    };
    const t = await bare({ io });
    const before = tree(t.root);
    const r = await t.commit({ form: FORM, fingerprint: await t.fingerprint() });
    expect(r.status).toBe(500);
    expect(r.body.error).toContain("injected");
    expect(t.log).not.toContain("reload");
    expect(tree(t.root)).toEqual(before);
  });

  it("textDiff treats an empty file as no lines", () => {
    expect(textDiff("", "a\n")).toBe("@@ -0,0 +1,1 @@\n+a");
  });

  it("textDiff keeps two distant insertions as two hunks", () => {
    const before = Array.from({ length: 20 }, (_, i) => `l${i + 1}`);
    const after = [...before];
    after.splice(18, 0, "Y");
    after.splice(2, 0, "X");
    expect(textDiff(before.join("\n"), after.join("\n"))).toBe(
      "@@ -1,5 +1,6 @@\n l1\n l2\n+X\n l3\n l4\n l5\n@@ -16,5 +17,6 @@\n l16\n l17\n l18\n+Y\n l19\n l20");
  });
});

// ---------------------------------------------------------------- real projects

interface FamilyCase {
  family: Family;
  src: string;
  has: boolean;
  copyFrom: string;
  neighbours: string[];
  directions: string[];
  /** Not one of `neighbours`: the dirty rule covers every map. */
  dirtyMap: string;
  sharedFile: string;
}
const CASES: FamilyCase[] = [
  {
    family: "gba", src: SUBJECT_ROOT, has: hasProject(SUBJECT_ROOT), copyFrom: "Route101",
    neighbours: ["Route101", "Route102", "Route103", "Route104"], directions: ["up", "down", "left", "right"],
    dirtyMap: "Route123", sharedFile: "data/event_scripts.s",
  },
  {
    family: "gbc", src: GBC_SUBJECT_ROOT, has: hasGbcProject(GBC_SUBJECT_ROOT), copyFrom: "Route29",
    neighbours: ["Route29", "NewBarkTown", "Route30", "Route31", "Route46"], directions: ["north", "south", "west", "east"],
    dirtyMap: "CherrygroveCity", sharedFile: "data/maps/scripts.asm",
  },
];

const PAINT = { tool: "pencil", targets: [{ x: 0, y: 0 }], stamp: { width: 1, height: 1, cells: [{ metatileId: 42 }] }, origin: { x: 0, y: 0 } };

function copySubject(family: Family, src: string): string {
  const scratch = createScratchDir();
  for (const entry of COPY_ALLOW_LISTS[family]) {
    const from = join(src, entry);
    if (!existsSync(from)) continue;
    const to = join(scratch, entry);
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to, {
      recursive: true,
      dereference: true,
      filter: (p) => !/(^|[\\/])(?:\.git|build)(?:[\\/]|$)/i.test(relative(src, p))
        && !/\.(?:o|a|elf|gba|gbc|gb|map|sym|sav|srm|1bpp|2bpp|4bpp|8bpp|lz|gbapal)$/i.test(p),
    });
  }
  return scratch;
}

for (const c of CASES) {
  describe.skipIf(!c.has)(`mapCreateRoutes (${c.family})`, () => {
    async function open() {
      const scratch = copySubject(c.family, c.src);
      const home = mkdtempSync(join(tmpdir(), "pokemap-mapcreate-home-"));
      cleanups.push(() => { removeScratchDir(scratch); rmSync(home, { recursive: true, force: true }); });
      const hub = await createHub({ port: 0, home, open: scratch });
      cleanups.push(() => hub.close());
      const groups = async () => (await getJson(hub.port, "/api/groups")).groups as Record<string, string[]>;
      const group = Object.entries(await groups()).find(([, maps]) => maps.includes(c.copyFrom))![0];
      const base = { name: "ZzCreated", group, source: { kind: "copy", fromMap: c.copyFrom } };
      // The first free edge among the candidates, so the plan also edits a neighbour.
      for (const neighbour of c.neighbours) {
        for (const direction of c.directions) {
          const form = { ...base, connection: { neighbour, direction, offset: 0 } };
          const planned = await post(hub.port, "/api/map-create/plan", form);
          expect(planned.status).toBe(200);
          if (planned.body.refusals.length === 0) return { hub, scratch, form, planned: planned.body, groups };
        }
      }
      throw new Error("no free edge among the candidate neighbours");
    }

    it("plans without writing, then commits and lists the new map", { timeout: 120_000 }, async () => {
      const { hub, scratch, form, planned } = await open();
      const options = await getJson(hub.port, `/api/map-create/options?map=${c.copyFrom}`);
      expect(options.group).toBe(form.group);
      expect(options.maps).toContain(c.copyFrom);
      const files = planned.files as { path: string; status: string; diff?: string }[];
      const fresh = files.filter((f) => f.status === "new");
      const modified = files.filter((f) => f.status === "modified");
      expect(fresh.length).toBeGreaterThan(0);
      expect(modified.map((f) => f.path)).toContain(c.sharedFile);
      for (const f of files) expect(f.path).not.toContain("\\");
      for (const f of fresh) expect(existsSync(join(scratch, f.path))).toBe(false);
      for (const f of modified) expect(f.diff).toMatch(/^@@ .*\n[\s\S]*\n\+/);
      expect(readFileSync(join(scratch, c.sharedFile), "utf8")).not.toContain("ZzCreated");

      const old = hub.current();
      const originals = modified.map((f) => readFileSync(join(scratch, f.path)));
      const r = await post(hub.port, "/api/map-create/commit", { form, fingerprint: planned.fingerprint });
      expect(r).toEqual({ status: 200, body: { ok: true, files: files.map((f) => f.path) } });
      expect(hub.current()).not.toBe(old);
      for (const f of files) expect(existsSync(join(scratch, f.path))).toBe(true);
      modified.forEach((f, i) => expect(readFileSync(join(scratch, f.path)).equals(originals[i]!), f.path).toBe(false));
      const names = Object.values((await getJson(hub.port, "/api/groups")).groups as Record<string, string[]>).flat();
      expect(names).toContain("ZzCreated");
    });

    it("refuses with DIRTY_MAPS for a map that is not the neighbour", { timeout: 120_000 }, async () => {
      const { hub, scratch, form, planned } = await open();
      await post(hub.port, `/api/edit/${c.dirtyMap}/paint/begin`, {});
      await post(hub.port, `/api/edit/${c.dirtyMap}/paint/apply`, PAINT);
      const refused = async () => {
        const r = await post(hub.port, "/api/map-create/commit", { form, fingerprint: planned.fingerprint });
        expect(r.status).toBe(409);
        expect(r.body).toMatchObject({ code: "DIRTY_MAPS", dirtyMaps: [c.dirtyMap] });
      };
      await refused(); // an open stroke
      expect((await post(hub.port, `/api/edit/${c.dirtyMap}/paint/end`, {})).body.isDirty).toBe(true);
      await refused();
      for (const f of planned.files.filter((x: Json) => x.status === "new")) expect(existsSync(join(scratch, f.path))).toBe(false);
    });

    it("refuses with PLAN_CHANGED after an outside edit, and refuses a path as a name", { timeout: 120_000 }, async () => {
      const { hub, scratch, form, planned } = await open();
      appendFileSync(join(scratch, c.sharedFile), "\n");
      const shared = readFileSync(join(scratch, c.sharedFile));
      const r = await post(hub.port, "/api/map-create/commit", { form, fingerprint: planned.fingerprint });
      expect([r.status, r.body.code]).toEqual([409, "PLAN_CHANGED"]);
      const bad = await post(hub.port, "/api/map-create/commit", { form: { ...form, name: "../x" }, fingerprint: planned.fingerprint });
      expect([bad.status, bad.body.refusals[0].code]).toEqual([409, "INVALID_NAME"]);
      expect(readFileSync(join(scratch, c.sharedFile)).equals(shared)).toBe(true);
      for (const f of planned.files.filter((x: Json) => x.status === "new")) expect(existsSync(join(scratch, f.path))).toBe(false);
    });
  });
}
