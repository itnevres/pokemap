import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync, readFileSync, writeFileSync, rmSync, mkdtempSync, mkdirSync, symlinkSync, copyFileSync, unlinkSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer, type PokemapServer } from "../src/index.js";
import { MAX_BODY_BYTES } from "../src/http.js";
import { postChunked } from "./helpers/oversizeBody.js";
import { SUBJECT_ROOT, hasProject } from "@pokemap/core/test/helpers/corpus.js";
import { projectPaths } from "@pokemap/core/config/paths";
import { writeSidecar } from "@pokemap/core/world/sidecar";

let s: PokemapServer;
let fixtureRoot: string;

// The hooks live INSIDE the describe, not beside it -- same reasoning as
// packages/server/test/api.test.ts: `createServer` opens the real project,
// so a file-level `beforeAll` above a `describe.skipIf` is not covered by
// the skip and would crash `openProject` on a machine without the decomp
// checked out, instead of skipping gracefully. The plan's own reference
// code for this file put the hooks outside the describe; this is fixed
// independently of the dungeon-toggle defect.
describe.skipIf(!hasProject(SUBJECT_ROOT))("world api", () => {
  beforeAll(async () => {
    fixtureRoot = mkdtempSync(join(tmpdir(), "pokemap-world-gba-"));
    for (const dir of ["data", "src", "include", "graphics"]) symlinkSync(join(SUBJECT_ROOT, dir), join(fixtureRoot, dir), "junction");
    copyFileSync(join(SUBJECT_ROOT, "porymap.project.cfg"), join(fixtureRoot, "porymap.project.cfg"));
    // Saved user state must not decide whether the dungeon-on branch is tested.
    writeSidecar(fixtureRoot, {
      version: 1,
      dungeonAutoLayout: true,
      manualPlacements: { Route119: { x: 0, y: 0 } },
      view: { x: 0, y: 0, zoom: 1 },
    });
    s = await createServer({ projectPath: fixtureRoot, port: 0 });
  });
  afterAll(async () => {
    try {
      await s?.close();
    } finally {
      if (fixtureRoot) {
        if (!resolve(fixtureRoot).startsWith(join(resolve(tmpdir()), "pokemap-world-gba-"))) throw new Error("scratch cleanup escaped temp root");
        for (const dir of ["data", "src", "include", "graphics"]) {
          const link = join(fixtureRoot, dir);
          if (existsSync(link)) unlinkSync(link);
        }
        rmSync(fixtureRoot, { recursive: true, force: true });
      }
    }
  });

  it("returns placements, components, conflicts and vertical links", async () => {
    const w = await (await fetch(`http://127.0.0.1:${s.port}/api/world`)).json() as any;
    expect(Object.keys(w.placements).length).toBe(1209);
    expect(w.verticalLinks.length).toBe(14);
    expect(Array.isArray(w.conflicts)).toBe(true);
  }, 300_000);

  it("acknowledges a GBA conflict through a scratch-root sidecar without moving maps", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "pokemap-d4-gba-"));
    let mirror: PokemapServer | undefined;
    try {
      for (const dir of ["data", "src", "include", "graphics"]) symlinkSync(join(SUBJECT_ROOT, dir), join(scratch, dir), "junction");
      copyFileSync(join(SUBJECT_ROOT, "porymap.project.cfg"), join(scratch, "porymap.project.cfg"));
      const originalSidecar = projectPaths(fixtureRoot).sidecar;
      if (existsSync(originalSidecar)) {
        mkdirSync(join(scratch, ".pokemap"));
        copyFileSync(originalSidecar, projectPaths(scratch).sidecar);
      }
      mirror = await createServer({ projectPath: scratch, port: 0 });
      const base = `http://127.0.0.1:${mirror.port}`;
      const getWorld = async () => (await (await fetch(`${base}/api/world`)).json()) as { conflicts: { key: string; accepted: boolean; map: string }[]; placements: unknown };
      const start = await getWorld();
      const key = start.conflicts.find((c) => c.map === "Route111")!.key;
      const postAccept = (accepted: boolean) => fetch(`${base}/api/world/conflicts/accept`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, accepted }),
      });
      expect((await fetch(`${base}/api/world/conflicts/accept`, { method: "POST", headers: { "content-type": "application/json" }, body: "null" })).status).toBe(400);
      expect((await fetch(`${base}/api/world/conflicts/accept`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: "unknown", accepted: true }) })).status).toBe(404);
      expect((await postAccept(true)).status).toBe(200);
      expect((await getWorld()).conflicts.find((c) => c.key === key)?.accepted).toBe(true);
      expect((await getWorld()).placements).toEqual(start.placements);
      expect((await postAccept(false)).status).toBe(200);
      expect((await getWorld()).conflicts.find((c) => c.key === key)?.accepted).toBe(false);
      expect((await getWorld()).placements).toEqual(start.placements);
    } finally {
      await mirror?.close();
      for (const dir of ["data", "src", "include", "graphics"]) {
        const link = join(scratch, dir);
        if (existsSync(link)) unlinkSync(link);
      }
      if (!resolve(scratch).startsWith(`${resolve(tmpdir())}\\pokemap-d4-gba-`)) throw new Error("scratch cleanup escaped temp root");
      rmSync(scratch, { recursive: true, force: true });
    }
  }, 300_000);

  // Confirmed against the live decomp before writing this fix: buildWorld
  // places every one of the 1,209 maps unconditionally (an isolated map
  // still becomes its own 1-map component), so a naive
  // `new Map([...world.placements, ...auto])` merge -- the plan's own
  // reference Step 3 -- has the SAME 1,209 keys whether or not `auto` was
  // computed with dungeons on or off, and this test could not have passed
  // against it. "Off" has to remove the ~1,028 unplaced names from the base
  // set, not just skip repositioning them.
  it("respects the dungeonAutoLayout flag", async () => {
    const on = await (await fetch(`http://127.0.0.1:${s.port}/api/world?dungeons=1`)).json() as any;
    const off = await (await fetch(`http://127.0.0.1:${s.port}/api/world?dungeons=0`)).json() as any;
    expect(on.sidecar.dungeonAutoLayout).toBe(true);
    expect(off.sidecar.dungeonAutoLayout).toBe(true);
    expect(Object.keys(on.placements).length).toBeGreaterThan(Object.keys(off.placements).length);
  }, 300_000);

  it("includes indoor maps for scope=dungeon without changing the saved layout flag", async () => {
    const sidecarPath = projectPaths(fixtureRoot).sidecar;
    const before = readFileSync(sidecarPath);
    const base = `http://127.0.0.1:${s.port}`;
    type World = {
      placements: Record<string, { mapType: string }>;
      components: { maps: string[] }[];
      sidecar: { dungeonAutoLayout: boolean };
    };
    try {
      const post = await fetch(`${base}/api/world/dungeons`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: false }),
      });
      expect(post.status).toBe(200);
      const saved = readFileSync(sidecarPath);
      const normalResponse = await fetch(`${base}/api/world`);
      const scopedResponse = await fetch(`${base}/api/world?scope=dungeon`);
      expect(normalResponse.status).toBe(200);
      expect(scopedResponse.status).toBe(200);
      const normal = await normalResponse.json() as World;
      const scoped = await scopedResponse.json() as World;
      const indoor = "PetalburgCity_PokemonCenter_1F";
      expect(normal.sidecar.dungeonAutoLayout).toBe(false);
      expect(scoped.sidecar.dungeonAutoLayout).toBe(false);
      expect(normal.components.some((c) => c.maps.length === 1 && c.maps[0] === indoor)).toBe(true);
      expect(normal.placements[indoor]).toBeUndefined();
      expect(Object.keys(scoped.placements).length).toBeGreaterThan(Object.keys(normal.placements).length);
      expect(scoped.placements[indoor]?.mapType).toBe("MAP_TYPE_INDOOR");
      expect(readFileSync(sidecarPath)).toEqual(saved);
    } finally {
      writeFileSync(sidecarPath, before);
    }
  }, 300_000);

  it("400s a malformed placement body instead of hanging the request", async () => {
    // readBody(req).then(...) runs after this route's try/catch has already
    // returned, so a throw inside it (bad JSON here) becomes an unhandled
    // promise rejection -- and an unanswered request -- unless the route's
    // own .catch() turns it into a response. This proves the request
    // actually completes, not just that it eventually would.
    const r = await fetch(`http://127.0.0.1:${s.port}/api/world/placement`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "not json",
    });
    expect(r.status).toBe(400);
  }, 300_000);

  it("persists a manual placement, reflected in the next GET /api/world", async () => {
    // Restore the scratch sidecar so later tests see the same fixture.
    const sidecarPath = projectPaths(fixtureRoot).sidecar;
    const before = existsSync(sidecarPath) ? readFileSync(sidecarPath, "utf8") : null;

    try {
      // E2 (Plan H Task E) added a known-map guard to POST /api/world/placement:
      // an unknown map is refused with 400 (acceptance 4), because writing one
      // as a `manualPlacements` key is what let `__proto__` through. This test
      // used to post a synthetic name precisely to reach applySidecar's
      // unknown-map placeholder branch; that branch is now unreachable through
      // the route, so the persistence check uses a real map instead. Route101
      // is a real MAP_TYPE_ROUTE map -- the manual x/y override must win over
      // its auto placement while its real geometry (width/height/component)
      // and mapType are preserved.
      const name = "Route101";
      // Capture the auto placement first so the assertion below can stay an
      // exact `toEqual` (the discipline this test already had) instead of a
      // loosened `toMatchObject`: the manual override must change x/y/manual
      // and nothing else -- width, height, component and mapType all come
      // from the map's real placement and must survive untouched.
      const auto = (await (await fetch(`http://127.0.0.1:${s.port}/api/world`)).json() as any).placements[name] as Record<string, unknown>;
      expect(auto).toBeDefined();
      const post = await fetch(`http://127.0.0.1:${s.port}/api/world/placement`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ map: name, x: 12345, y: 67890 }),
      });
      expect(post.status).toBe(200);
      expect(await post.json()).toEqual({ ok: true });

      const after = await (await fetch(`http://127.0.0.1:${s.port}/api/world`)).json() as any;
      // Exact, not a subset: only the manual x/y override and the manual flag
      // may differ from the auto placement the same server computed above.
      expect(after.placements[name]).toEqual({ ...auto, x: 12345, y: 67890, manual: true });
    } finally {
      if (before === null) rmSync(sidecarPath, { force: true });
      else writeFileSync(sidecarPath, before);
    }
  }, 300_000);

  // Review fix: the world-canvas dungeon-layout switch previously only
  // changed a local query string used for its own next fetch -- nothing
  // ever persisted sidecar.dungeonAutoLayout, so a reload silently
  // discarded it. Same restore-afterward discipline as the placement
  // persistence test above.
  it("persists the dungeon-layout flag, reflected in the next GET /api/world's sidecar", async () => {
    const sidecarPath = projectPaths(fixtureRoot).sidecar;
    const before = existsSync(sidecarPath) ? readFileSync(sidecarPath, "utf8") : null;

    try {
      const flipped = await (await fetch(`http://127.0.0.1:${s.port}/api/world`)).json() as any;
      expect(flipped.sidecar.dungeonAutoLayout).toBe(true); // fixture precondition: the flip below turns dungeons off
      const target = !flipped.sidecar.dungeonAutoLayout;

      const post = await fetch(`http://127.0.0.1:${s.port}/api/world/dungeons`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: target }),
      });
      expect(post.status).toBe(200);
      expect(await post.json()).toEqual({ ok: true });

      const after = await (await fetch(`http://127.0.0.1:${s.port}/api/world`)).json() as any;
      expect(after.sidecar.dungeonAutoLayout).toBe(target);
      expect(Object.keys(after.placements).length).toBeLessThan(Object.keys(flipped.placements).length);
      const requestedOn = await (await fetch(`http://127.0.0.1:${s.port}/api/world?dungeons=1`)).json() as any;
      expect(requestedOn.placements).toEqual(after.placements);
    } finally {
      if (before === null) rmSync(sidecarPath, { force: true });
      else writeFileSync(sidecarPath, before);
    }
  }, 300_000);

  it("400s a malformed dungeon-layout body instead of hanging the request", async () => {
    const r = await fetch(`http://127.0.0.1:${s.port}/api/world/dungeons`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: "yes" }), // string, not boolean
    });
    expect(r.status).toBe(400);
  }, 300_000);

  it("tags each placement with its map kind and whether it was manually placed (Feature A)", async () => {
    const body = await (await fetch(`http://127.0.0.1:${s.port}/api/world`)).json() as any;
    // NewBarkTown_Lab is MAP_TYPE_NONE and Route101 is MAP_TYPE_ROUTE --
    // measured directly against the subject decomp's own map.json files
    // (the dungeon-mode design spec's own §2 table), not assumed.
    expect(body.placements.NewBarkTown_Lab.mapType).toBe("MAP_TYPE_NONE");
    expect(body.placements.Route101.mapType).toBe("MAP_TYPE_ROUTE");
    expect(body.placements.Route101.manual).toBe(false);
  }, 300_000);

  // Review fix: the two hand-picked names above (Route101 is not manual)
  // don't actually pin `manual`'s definition -- a mutant that computed it
  // as `!knownMaps.has(name)` instead of `name in sidecar.manualPlacements`
  // still passed every test in this file, because the only names outside
  // project.mapNames() are placeholder entries from applySidecar's unknown-
  // map branch (see index.ts's own comment on this route), where the two
  // expressions happen to agree. The real divergence only shows up on a
  // map that's BOTH a known project map AND manually placed -- which the
  // fixture includes explicitly (Route119) but no earlier test in this
  // file asserts on. Checking every placement, not just one or two, is
  // what actually kills that mutant regardless of which real maps happen
  // to be manually placed at test time.
  it("manual is true iff the map name is a key in sidecar.manualPlacements, for every placement (Feature A)", async () => {
    const body = await (await fetch(`http://127.0.0.1:${s.port}/api/world`)).json() as any;
    for (const [name, p] of Object.entries<any>(body.placements)) {
      expect(p.manual).toBe(name in body.sidecar.manualPlacements);
    }
    // Not a vacuous check -- confirm at least one entry is genuinely manual
    // (the fixture includes Route119), so this test
    // cannot pass merely because manualPlacements happened to be empty.
    expect(Object.keys(body.sidecar.manualPlacements).length).toBeGreaterThan(0);
  }, 300_000);

  // E2 acceptance 3 (S3): a request that DECLARES an oversize body is refused
  // before any route runs. `fetch` forbids setting its own `content-length`,
  // so this goes through `node:http`'s own `request` -- same reason
  // gbcRoutes.test.ts's E1b case does. Nothing is written: the declared
  // length alone must trigger the 413.
  const oversizePost = (path: string): Promise<number> =>
    new Promise((resolve, reject) => {
      const req = httpRequest(
        { host: "127.0.0.1", port: s.port, path, method: "POST", headers: { "content-length": String(16777217) } },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode ?? 0));
          res.on("error", reject);
        },
      );
      // Without `refuseOversize` the route would wait for the declared body forever: fail in 2 s, not at the suite timeout.
      req.setTimeout(2000, () => req.destroy(new Error("no response within 2 s")));
      req.on("error", reject);
      req.end(); // nothing written: the declared length alone must trigger the 413
    });

  const sidecarBytes = () => {
    const sidecarPath = projectPaths(fixtureRoot).sidecar;
    return existsSync(sidecarPath) ? readFileSync(sidecarPath) : null;
  };

  it("413s a body declaring MAX_BODY_BYTES + 1 without creating or changing world.json", async () => {
    const before = sidecarBytes();
    expect(await oversizePost("/api/world/placement")).toBe(413);
    expect(sidecarBytes()).toEqual(before);
  }, 60_000);

  // Review round 1 (quality I1/I2): the route-level `BodyTooLarge` -> 413
  // branches and a body that really is uploaded, not just declared.
  it("413s a chunked MAX_BODY_BYTES + 1 body on /api/world/placement and leaves world.json unchanged", async () => {
    const before = sidecarBytes();
    const r = await postChunked(s.port, "/api/world/placement");
    expect(r.status).toBe(413);
    expect(JSON.parse(r.body)).toEqual({ error: "request body too large" });
    expect(sidecarBytes()).toEqual(before);
  }, 60_000);

  it("413s a chunked MAX_BODY_BYTES + 1 body on POST /api/edit/<map>/commit and leaves the map untouched", async () => {
    const mapJson = join(SUBJECT_ROOT, "data/maps/Route101/map.json");
    const before = readFileSync(mapJson);
    const r = await postChunked(s.port, "/api/edit/Route101/commit");
    expect(r.status).toBe(413);
    expect(JSON.parse(r.body)).toEqual({ error: "request body too large" });
    expect(readFileSync(mapJson)).toEqual(before);
  }, 60_000);

  it("413s a really uploaded MAX_BODY_BYTES + 1 body (content-length, via fetch) instead of resetting the connection", async () => {
    const before = sidecarBytes();
    const r = await fetch(`http://127.0.0.1:${s.port}/api/world/placement`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: new Uint8Array(MAX_BODY_BYTES + 1),
    });
    expect(r.status).toBe(413);
    expect(await r.json()).toEqual({ error: "request body too large" });
    expect(sidecarBytes()).toEqual(before);
  }, 60_000);

  // E2 acceptance 4: the placement guard the GBC twin already has, plus GBA's
  // known-map check. Each body is refused with 400 and the sidecar's bytes are
  // untouched -- a guard that answered 400 but still wrote would pass a
  // status-only assertion.
  it("400s null, array, __proto__, an unknown map and non-finite coordinates, writing nothing", async () => {
    const sidecarPath = projectPaths(fixtureRoot).sidecar;
    const before = existsSync(sidecarPath) ? readFileSync(sidecarPath) : null;
    const postRaw = (body: string) => fetch(`http://127.0.0.1:${s.port}/api/world/placement`, { method: "POST", headers: { "content-type": "application/json" }, body });
    try {
      for (const body of [
        "null",
        "[]",
        '{"map":"__proto__","x":0,"y":0}',
        '{"map":"__pokemap_no_such_map__","x":0,"y":0}',
        // The raw text matters: JSON.parse turns 1e999 into Infinity, which
        // `Number.isFinite` is the only guard that rejects.
        '{"map":"Route101","x":1e999,"y":0}',
      ]) {
        const r = await postRaw(body);
        expect(r.status, `${body} answered ${r.status}`).toBe(400);
      }
      const after = existsSync(sidecarPath) ? readFileSync(sidecarPath) : null;
      if (before) expect(after).toEqual(before);
      else expect(after).toBeNull();
    } finally {
      if (before === null && existsSync(sidecarPath)) rmSync(sidecarPath, { force: true });
      else if (before) writeFileSync(sidecarPath, before);
    }
  }, 300_000);

  // E2 acceptance 5: every JSON reply disables content sniffing, on a 200 and
  // on a 400 -- a guard added later could answer through a path that skips it.
  it("sends x-content-type-options: nosniff on a JSON 200 and a JSON 400", async () => {
    const ok = await fetch(`http://127.0.0.1:${s.port}/api/world`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("x-content-type-options")).toBe("nosniff");

    const bad = await fetch(`http://127.0.0.1:${s.port}/api/world/placement`, { method: "POST", headers: { "content-type": "application/json" }, body: "null" });
    expect(bad.status).toBe(400);
    expect(bad.headers.get("x-content-type-options")).toBe("nosniff");
  }, 300_000);
});
