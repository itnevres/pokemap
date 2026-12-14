import { contentManifest } from "@pokemap/core/test/helpers/testRoots.js";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import * as editRoutes from "../src/gbcEditRoutes.js";
import { createGbcProjectHandler } from "../src/gbcRoutes.js";
import type { ProjectHandler } from "../src/index.js";
import { openGbcProject } from "@pokemap/core/gbc/project";
import { loadGbcMapEvents } from "@pokemap/core/gbc/load/events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { canonicalTilesetPath } from "@pokemap/core/blockEdit/canonicalTilesetPath";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodePng } from "@pokemap/cli/src/png.js";
import { renderGbcMap } from "@pokemap/core/gbc/render/map";
import { moveGbcEvent } from "@pokemap/core/gbc/edit/events";
import { buildGbcWorld } from "@pokemap/core/gbc/world/connections";
import { gbcWarpLinks } from "@pokemap/core/world/nearWarpAdapters";
import { readSidecar } from "@pokemap/core/world/sidecar";
import { buildGbcWorldPayload } from "../src/gbcRoutes.js";
import { createHub } from "../src/hub.js";
import { postChunked } from "./helpers/oversizeBody.js";
import { gbcCoverage } from "@pokemap/core/gbc/analyse/atlas";
import { paintCells, floodFill, shiftGrid } from "@pokemap/core/gbc/edit/paint";
import type { Block } from "@pokemap/core/gbc/model/types";
import { GBC_SUBJECT_ROOT, copyGbcSubjectToTemp, hasGbcProject, removeTemp } from "@pokemap/core/test/gbc/helpers/corpus.js";

// atomic.ts captures named fs imports at module initialization, so inject before it loads.
const renameFailure = vi.hoisted(() => ({ target: "", swaps: [] as string[], failed: false }));
vi.mock("node:fs", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return { ...fs, renameSync: ((from, to) => {
    if (renameFailure.target && String(to).replace(/\\/g, "/") === renameFailure.target.replace(/\\/g, "/")) {
      renameFailure.target = ""; // fail once, allowing rollback/cleanup to proceed
      renameFailure.failed = true;
      throw new Error("injected ElmsHouse asm rename failure");
    }
    fs.renameSync(from, to);
    if (renameFailure.target) renameFailure.swaps.push(String(to).replace(/\\/g, "/"));
  }) as typeof fs.renameSync };
});

// Plan 7 Task 4. Every test WRITES, so everything runs against a hermetic temp
// copy of PerfPlus; the real PerfPlus is asserted untouched in afterAll. Hooks
// live inside the describe for the same reason as gbcRoutes.test.ts (a hoisted
// beforeAll would run, and copy 18 MB, even under a skipped describe).

const W = 10, H = 9; // NewBarkTown
const NBT = "/api/edit/NewBarkTown";
const stamp1 = (metatileId: number) => ({ width: 1, height: 1, cells: [{ metatileId }] });

interface SessionBody { blocks: Block[]; events: unknown; isDirty: boolean; canUndo: boolean; canRedo: boolean }
interface PlanBody { fingerprint: string | null; changes: { path: string; kind: string; summary: string }[]; refusals: { code: string }[] }

describe.skipIf(!hasGbcProject(GBC_SUBJECT_ROOT))("gbc edit routes (hermetic temp copy)", () => {
  const editRoutesFactory = editRoutes.createGbcEditRoutes;
  let commitHookCalls = 0;
  let tmp: string;
  let h: ProjectHandler;
  let srv: Server;
  let base: string;
  // The real checkout may have unrelated dirty files; assert it is unchanged by this run, not that it is clean.
  const porcelain = () => contentManifest(GBC_SUBJECT_ROOT);
  let porcelainBefore: string;

  beforeAll(async () => {
    porcelainBefore = porcelain();
    tmp = copyGbcSubjectToTemp();
    vi.spyOn(editRoutes, "createGbcEditRoutes").mockImplementation((proj, hooks) =>
      editRoutesFactory(proj, { onCommit: () => { commitHookCalls++; hooks.onCommit(); } }));
    h = createGbcProjectHandler(tmp);
    srv = createServer(h.handle);
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => (srv ? srv.close(() => resolve()) : resolve()));
    vi.restoreAllMocks();
    if (tmp) removeTemp(tmp);
    expect(porcelain()).toBe(porcelainBefore);
  });

  // One failing test must not cascade through leftover sessions in the later ones.
  beforeEach(async () => {
    for (const m of ["NewBarkTown", "ElmsLab", "VioletCity", "CeruleanCave2F", "Route29"]) await post(`/api/edit/${m}/discard`);
  });

  const get = (path: string) => fetch(base + path);
  const post = (path: string, body: unknown = {}) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const session = async (r: Response) => (await r.json()) as SessionBody;
  const png = async (name: string) => Buffer.from(await (await get(`/api/render/${name}.png`)).arrayBuffer());
  const plan = async (name = "NewBarkTown") => (await (await get(`/api/edit/${name}/plan`)).json()) as PlanBody;
  const pencil = (x: number, y: number, metatileId: number, name = "NewBarkTown") =>
    post(`/api/edit/${name}/paint/apply`, { tool: "pencil", targets: [{ x, y }], stamp: stamp1(metatileId), origin: { x, y } });

  it("1. plan on an untouched map is empty", async () => {
    const r = await get(`${NBT}/plan`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ changes: [], refusals: [], signNotices: [], offTableSigns: [], tilesetEffects: [], fingerprint: expect.any(String) });
    await post(`${NBT}/discard`);
  });

  // Review round 1 (quality I2): the route-level `BodyTooLarge` -> 413 branch of this file's `run()`.
  it("1b. a chunked MAX_BODY_BYTES + 1 body on paint/apply answers 413 and opens no session", async () => {
    const r = await postChunked(Number(new URL(base).port), `${NBT}/paint/apply`);
    expect(r.status).toBe(413);
    expect(JSON.parse(r.body)).toEqual({ error: "request body too large" });
    expect(h.dirtyMaps()).toEqual([]);
    expect((await plan()).changes).toEqual([]);
    await post(`${NBT}/discard`);
  }, 60_000);

  it("2. paint begin/apply/end: session shape, plan, dirtyMaps, render override, discard restores", async () => {
    const before = await png("NewBarkTown"); // populates renderCache
    await post(`${NBT}/paint/begin`);
    const applied = await session(await pencil(0, 0, 24));
    expect(applied.blocks[0]).toEqual({ metatileId: 24 });
    const ended = await session(await post(`${NBT}/paint/end`));
    expect(ended.blocks[0]!.metatileId).toBe(24);
    expect(ended.isDirty).toBe(true);
    expect(ended.canUndo).toBe(true);
    expect(ended.canRedo).toBe(false);
    expect(ended.events).toMatchObject({ warps: expect.any(Array), objects: expect.any(Array) });

    const p = await plan();
    expect(p.changes).toHaveLength(1);
    expect(p.changes[0]!.kind).toBe("binary");
    expect(h.dirtyMaps()).toEqual(["NewBarkTown"]);

    const during = await png("NewBarkTown");
    expect(during.equals(before)).toBe(false);

    const gone = await post(`${NBT}/discard`);
    expect(await gone.json()).toEqual({ blocks: [], events: null, isDirty: false, canUndo: false, canRedo: false, tilesetVersion: expect.any(Number), tilesetInstance: expect.any(String) });
    expect(h.dirtyMaps()).toEqual([]);
    expect((await png("NewBarkTown")).equals(before)).toBe(true);
  });

  it("3. rect, bucket, shift match the Task 2 paint functions run on the same input", async () => {
    await post(`${NBT}/discard`);
    const b0 = (await session(await post(`${NBT}/paint/begin`))).blocks;
    expect(b0).toHaveLength(W * H);

    const s2 = { width: 2, height: 1, cells: [{ metatileId: 30 }, { metatileId: 31 }] };
    const rect = await session(await post(`${NBT}/paint/apply`, { tool: "rect", x0: 3, y0: 2, x1: 1, y1: 1, stamp: s2, origin: { x: 1, y: 1 } }));
    const targets = [];
    for (let y = 1; y <= 2; y++) for (let x = 1; x <= 3; x++) targets.push({ x, y });
    const e1 = paintCells(b0, W, H, targets, s2, 1, 1);
    expect(rect.blocks).toEqual(e1);
    expect(rect.blocks).not.toEqual(b0);

    const bucket = await session(await post(`${NBT}/paint/apply`, { tool: "bucket", x: 9, y: 8, replacement: { metatileId: 77 } }));
    const e2 = floodFill(e1, W, H, 9, 8, 77);
    expect(bucket.blocks).toEqual(e2);
    expect(bucket.blocks).not.toEqual(e1);

    const shifted = await session(await post(`${NBT}/paint/apply`, { tool: "shift", dx: 1, dy: -1 }));
    const e3 = shiftGrid(e2, W, H, 1, -1);
    expect(shifted.blocks).toEqual(e3);
    expect(shifted.blocks).not.toEqual(e2);
    await post(`${NBT}/discard`);
  });

  // Q3: a missing metatiles file is a refusal naming the file (409 BAD_VALUE), not a statSync ENOENT (500).
  it("3b. pencil, rect and bucket on a map whose metatiles file is missing answer 409 BAD_VALUE; shift still answers 200", async () => {
    await post(`${NBT}/discard`);
    const proj = openGbcProject(tmp);
    const map = proj.maps.find(m => m.name === "NewBarkTown")!;
    const rel = canonicalTilesetPath(proj.tileset(map.tileset).metatilesPath);
    const file = join(tmp, rel);
    const bytes = readFileSync(file);
    const refused: [string, unknown][] = [
      ["pencil", { tool: "pencil", targets: [{ x: 0, y: 0 }], stamp: stamp1(24), origin: { x: 0, y: 0 } }],
      ["rect", { tool: "rect", x0: 0, y0: 0, x1: 1, y1: 1, stamp: stamp1(24), origin: { x: 0, y: 0 } }],
      ["bucket", { tool: "bucket", x: 0, y: 0, replacement: { metatileId: 24 } }],
    ];
    try {
      const before = (await session(await post(`${NBT}/paint/begin`))).blocks;
      rmSync(file);
      for (const [tool, body] of refused) {
        const r = await post(`${NBT}/paint/apply`, body);
        const answer = (await r.json()) as { error: string; code?: string };
        expect(r.status, `${tool}: ${JSON.stringify(answer)}`).toBe(409);
        expect(answer.code, tool).toBe("BAD_VALUE");
        expect(answer.error, tool).toContain(rel);
      }
      // shift names no ids, so it never reads the file; end reports the session's blocks.
      expect((await post(`${NBT}/paint/apply`, { tool: "shift", dx: 0, dy: 0 })).status).toBe(200);
      expect((await session(await post(`${NBT}/paint/end`))).blocks, "refused applies left the blocks unchanged").toEqual(before);
    } finally {
      writeFileSync(file, bytes);
      await post(`${NBT}/discard`);
    }
  });

  describe("4. malformed input is a 400/404, never a 500", () => {
    const apply = (body: unknown) => post(`${NBT}/paint/apply`, body);
    const okStamp = stamp1(5);
    const bad: { label: string; body: unknown; field: string }[] = [
      { label: "unknown tool", body: { tool: "laser" }, field: "tool" },
      { label: "stamp cells length mismatch", body: { tool: "pencil", targets: [], stamp: { width: 2, height: 2, cells: [{ metatileId: 1 }] }, origin: { x: 0, y: 0 } }, field: "stamp" },
      { label: "stamp zero width", body: { tool: "pencil", targets: [], stamp: { width: 0, height: 1, cells: [] }, origin: { x: 0, y: 0 } }, field: "stamp" },
      { label: "non-integer metatileId", body: { tool: "pencil", targets: [], stamp: { width: 1, height: 1, cells: [{ metatileId: 1.5 }] }, origin: { x: 0, y: 0 } }, field: "stamp" },
      { label: "non-integer target", body: { tool: "pencil", targets: [{ x: 0.5, y: 0 }], stamp: okStamp, origin: { x: 0, y: 0 } }, field: "targets" },
      { label: "targets not an array", body: { tool: "pencil", targets: "x", stamp: okStamp, origin: { x: 0, y: 0 } }, field: "targets" },
      { label: "non-integer origin", body: { tool: "pencil", targets: [], stamp: okStamp, origin: { x: 0, y: 1.5 } }, field: "origin" },
      { label: "rect non-integer corner", body: { tool: "rect", x0: 0, y0: 0, x1: 1.2, y1: 1, stamp: okStamp, origin: { x: 0, y: 0 } }, field: "x1" },
      { label: "bucket non-integer replacement", body: { tool: "bucket", x: 0, y: 0, replacement: { metatileId: 2.5 } }, field: "replacement" },
      { label: "bucket non-integer x", body: { tool: "bucket", x: "0", y: 0, replacement: { metatileId: 2 } }, field: "x" },
      { label: "shift non-integer dx", body: { tool: "shift", dx: 0.5, dy: 0 }, field: "dx" },
    ];
    for (const { label, body, field } of bad) {
      it(`${label} -> 400 naming ${field}`, async () => {
        const r = await apply(body);
        expect(r.status).toBe(400);
        expect(((await r.json()) as { error: string }).error).toContain(`"${field}"`);
      });
    }

    it("malformed JSON -> 400", async () => {
      const r = await fetch(`${base}${NBT}/paint/apply`, { method: "POST", headers: { "content-type": "application/json" }, body: "{nope" });
      expect(r.status).toBe(400);
      expect(((await r.json()) as { error: string }).error).toMatch(/JSON/);
    });

    it("unknown map -> 404, malformed name -> 400, unknown sub-route -> 404", async () => {
      expect((await post("/api/edit/NoSuchMap/paint/begin")).status).toBe(404);
      expect((await get("/api/edit/NoSuchMap/plan")).status).toBe(404);
      expect((await post("/api/edit/%E0%A4%A/paint/begin")).status).toBe(400);
      expect((await post(`${NBT}/frobnicate`)).status).toBe(404);
      expect((await get("/api/edit/NewBarkTown")).status).toBe(404);
    });

    it("a rejected apply leaves the session unchanged", async () => {
      await post(`${NBT}/discard`);
      const s0 = await session(await post(`${NBT}/paint/begin`));
      await apply({ tool: "shift", dx: 0.5, dy: 0 });
      const s1 = await session(await post(`${NBT}/paint/end`));
      expect(s1.blocks).toEqual(s0.blocks);
      expect(s1.isDirty).toBe(false);
      await post(`${NBT}/discard`);
    });
  });

  it("5a. paint/end with no change pushes no undo step", async () => {
    await post(`${NBT}/discard`);
    await post(`${NBT}/paint/begin`);
    const same = (await session(await post(`${NBT}/paint/apply`, { tool: "shift", dx: 0, dy: 0 })));
    expect(same.isDirty).toBe(false);
    const ended = await session(await post(`${NBT}/paint/end`));
    expect(ended.canUndo).toBe(false);
    expect(ended.isDirty).toBe(false);
    await post(`${NBT}/discard`);
  });

  it("5b. a second begin keeps the first snapshot: undo restores the pre-first-paint blocks", async () => {
    await post(`${NBT}/discard`);
    const b0 = (await session(await post(`${NBT}/paint/begin`))).blocks;
    await pencil(0, 0, 24);
    await post(`${NBT}/paint/begin`); // redundant re-begin mid-stroke
    await pencil(1, 0, 25);
    const ended = await session(await post(`${NBT}/paint/end`));
    expect(ended.blocks[0]!.metatileId).toBe(24);
    expect(ended.blocks[1]!.metatileId).toBe(25);
    const undone = await session(await post(`${NBT}/undo`));
    expect(undone.blocks).toEqual(b0);
    expect(undone.isDirty).toBe(false);
    await post(`${NBT}/discard`);
  });

  it("6. undo/redo round-trip blocks; undo/redo on a never-opened map is the nothing-open shape", async () => {
    const nothing = {
      blocks: [], events: null, isDirty: false, canUndo: false, canRedo: false, tilesetVersion: expect.any(Number), tilesetInstance: expect.any(String),
    };
    expect(await (await post("/api/edit/ElmsLab/undo")).json()).toEqual(nothing);
    expect(await (await post("/api/edit/ElmsLab/redo")).json()).toEqual(nothing);
    expect(h.dirtyMaps()).toEqual([]); // undo must not have opened a session

    await post(`${NBT}/discard`);
    const b0 = (await session(await post(`${NBT}/paint/begin`))).blocks;
    await pencil(2, 2, 40);
    const painted = await session(await post(`${NBT}/paint/end`));
    const undone = await session(await post(`${NBT}/undo`));
    expect(undone.blocks).toEqual(b0);
    expect(undone.canUndo).toBe(false);
    expect(undone.canRedo).toBe(true);
    expect(undone.isDirty).toBe(false);
    const redone = await session(await post(`${NBT}/redo`));
    expect(redone.blocks).toEqual(painted.blocks);
    expect(redone.isDirty).toBe(true);
    await post(`${NBT}/discard`);
  });

  it("Q1: never-opened map returns nothing-open without opening a session", async () => {
    const nothing = {
      blocks: [], events: null, isDirty: false, canUndo: false, canRedo: false, tilesetVersion: expect.any(Number), tilesetInstance: expect.any(String),
    };
    const response = await get("/api/edit/ElmsLab/session");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(nothing);
    expect(h.dirtyMaps()).toEqual([]);
    // A clean but open session would return populated blocks/events from undo.
    expect(await (await post("/api/edit/ElmsLab/undo")).json()).toEqual(nothing);
  });

  it("Q1: painted map returns staged blocks, events and undo state without changing them", async () => {
    const before = await session(await post(`${NBT}/paint/begin`));
    const metatileId = before.blocks[0]!.metatileId === 40 ? 41 : 40;
    expect((await pencil(0, 0, metatileId)).status).toBe(200);
    const ended = await session(await post(`${NBT}/paint/end`));
    const response = await get(`${NBT}/session`);
    expect(response.status).toBe(200);
    const body = await session(response);
    expect(body).toEqual(ended);
    expect(body).toMatchObject({ isDirty: true, canUndo: true, canRedo: false });
    expect(body.blocks[0]!.metatileId).toBe(metatileId);
    expect(body.events).toMatchObject({ warps: expect.any(Array), objects: expect.any(Array) });
    expect(await session(await get(`${NBT}/session`))).toEqual(body);
    await post(`${NBT}/discard`);
  });

  it("Q6: map payload and session replies carry the same stable tilesetInstance", async () => {
    const map = await (await get("/api/map/NewBarkTown")).json() as { tilesetVersion: number; tilesetInstance?: string };
    expect(map.tilesetInstance).toEqual(expect.any(String));
    const nothingOpen = await (await get(`${NBT}/session`)).json() as { tilesetInstance?: string };
    expect(nothingOpen.tilesetInstance).toBe(map.tilesetInstance);
    await post(`${NBT}/paint/begin`);
    const open = await (await get(`${NBT}/session`)).json() as { tilesetInstance?: string };
    expect(open.tilesetInstance).toBe(map.tilesetInstance);
    await post(`${NBT}/discard`);
  });

  it("Q1: discarded map returns nothing-open again", async () => {
    const before = await session(await post(`${NBT}/paint/begin`));
    const metatileId = before.blocks[0]!.metatileId === 40 ? 41 : 40;
    expect((await pencil(0, 0, metatileId)).status).toBe(200);
    expect((await post(`${NBT}/paint/end`)).status).toBe(200);
    expect((await post(`${NBT}/discard`)).status).toBe(200);
    const nothing = {
      blocks: [], events: null, isDirty: false, canUndo: false, canRedo: false, tilesetVersion: expect.any(Number), tilesetInstance: expect.any(String),
    };
    const response = await get(`${NBT}/session`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(nothing);
    expect(h.dirtyMaps()).toEqual([]);
    expect(await (await post(`${NBT}/undo`)).json()).toEqual(nothing);
  });

  it("Q1: unknown map returns 404", async () => {
    const response = await get("/api/edit/NoSuchMap/session");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "no map NoSuchMap" });
  });

  // --- events (spec tests 7, 8) -------------------------------------------
  interface EventsBody extends SessionBody {
    events: { warps: { x: number; y: number; mapConst: string; destWarp: number }[]; coords: unknown[]; bgs: unknown[]; objects: unknown[]; objectConsts: string[] };
    warpRenumberWarnings?: { fromMap: string; warpIndex: number; destWarp: number }[];
  }
  const ev = (path: string, body: unknown, name = "NewBarkTown") => post(`/api/edit/${name}/event/${path}`, body);
  const evSession = async (r: Response) => (await r.json()) as EventsBody;
  // paint/end with no stroke open changes nothing and returns the session shape: a read-only probe.
  const snapshot = async (name = "NewBarkTown") => ({ session: await evSession(await post(`/api/edit/${name}/paint/end`)), plan: await plan(name) });
  const OBJ_ARGS = ["5", "5", "SPRITE_YOUNGSTER", "SPRITEMOVEDATA_STANDING_DOWN", "0", "0", "-1", "-1", "0", "OBJECTTYPE_COMMAND", "0", "NewBarkTownTestScript", "-1"];

  it("7a. event move/add/delete update events; plan shows 1 text change; undo reverts each step", async () => {
    await post(`${NBT}/discard`);
    const s0 = await evSession(await post(`${NBT}/paint/begin`));
    const w0 = s0.events.warps[0]!;
    expect([w0.x, w0.y]).toEqual([6, 3]);

    const moved = await evSession(await ev("move", { kind: "warp", index: 0, x: 7, y: 3 }));
    expect([moved.events.warps[0]!.x, moved.events.warps[0]!.y]).toEqual([7, 3]);
    expect(moved.isDirty).toBe(true);
    expect(moved.canUndo).toBe(true);

    const added = await evSession(await ev("add", { kind: "object", args: OBJ_ARGS, objectConst: "NEWBARKTOWN_TESTER" }));
    expect(added.events.objects).toHaveLength(s0.events.objects.length + 1);
    expect(added.events.objectConsts).toEqual([...s0.events.objectConsts, "NEWBARKTOWN_TESTER"]);

    const deleted = await evSession(await ev("delete", { kind: "coord", index: 0 }));
    expect(deleted.events.coords).toHaveLength(s0.events.coords.length - 1);
    expect(deleted.warpRenumberWarnings).toEqual([]); // present for every delete, empty for non-warp kinds

    const p = await plan();
    expect(p.changes).toHaveLength(1);
    expect(p.changes[0]!.kind).toBe("text");
    expect(p.refusals).toEqual([]);

    for (let i = 0; i < 2; i++) await post(`${NBT}/undo`);
    const back = await evSession(await post(`${NBT}/undo`)); // third undo: all three ops reverted
    expect(back.events).toEqual(s0.events);
    expect(back.isDirty).toBe(false);
    expect(back.canUndo).toBe(false);
    expect(back.canRedo).toBe(true);
    expect(await plan()).toEqual({ changes: [], refusals: [], signNotices: [], offTableSigns: [], tilesetEffects: [], fingerprint: expect.any(String) });
    await post(`${NBT}/discard`);
  });

  it("7b. a move to the event's current position is a no-op: no undo step, not dirty", async () => {
    await post(`${NBT}/discard`);
    await post(`${NBT}/paint/begin`);
    const r = await evSession(await ev("move", { kind: "warp", index: 0, x: 6, y: 3 }));
    expect(r.isDirty).toBe(false);
    expect(r.canUndo).toBe(false);
    await post(`${NBT}/discard`);
  });

  it("7c. core refusals are 400 with the core's message and leave the session untouched", async () => {
    await post(`${NBT}/discard`);
    await post(`${NBT}/paint/begin`);
    await ev("move", { kind: "bg", index: 0, x: 3, y: 3 }); // some real unsaved state to compare against
    const before = await snapshot();

    const tooFar = await ev("move", { kind: "warp", index: 0, x: 999, y: 3 });
    expect(tooFar.status).toBe(400);
    expect(((await tooFar.json()) as { error: string }).error).toMatch(/x must be an integer 0\.\.255/);
    const referenced = await ev("delete", { kind: "object", index: 0 });
    expect(referenced.status).toBe(400);
    expect(((await referenced.json()) as { error: string }).error).toMatch(/NEWBARKTOWN_TEACHER is still referenced/);
    expect((await ev("add", { kind: "warp", args: ["1", "1", "NOT_A_MAP", "1"] })).status).toBe(400);
    expect((await ev("move", { kind: "coord", index: 9, x: 1, y: 1 })).status).toBe(400);

    expect(await snapshot()).toEqual(before);
    await post(`${NBT}/discard`);
  });

  it("7e. a refusal on a clean session leaves it clean: not dirty, no undo step, empty plan", async () => {
    await post(`${NBT}/discard`);
    await post(`${NBT}/paint/begin`);
    expect((await ev("move", { kind: "warp", index: 0, x: 999, y: 3 })).status).toBe(400);
    expect((await ev("delete", { kind: "object", index: 0 })).status).toBe(400);
    const after = await snapshot();
    expect(after.session.isDirty).toBe(false);
    expect(after.session.canUndo).toBe(false);
    expect(after.plan).toEqual({ changes: [], refusals: [], signNotices: [], offTableSigns: [], tilesetEffects: [], fingerprint: expect.any(String) });
    expect(h.dirtyMaps()).toEqual([]);
    await post(`${NBT}/discard`);
  });

  it("7d. event bodies are validated: bad kind/index/x/args/objectConst/JSON are 400s naming the field", async () => {
    const cases: [string, unknown, string][] = [
      ["move", { kind: "door", index: 0, x: 1, y: 1 }, "kind"],
      ["move", { kind: "warp", index: 0.5, x: 1, y: 1 }, "index"],
      ["move", { kind: "warp", index: 0, x: "1", y: 1 }, "x"],
      ["move", { kind: "warp", index: 0, x: 1 }, "y"],
      ["add", { kind: "warp", args: "1,1,ELMS_LAB,1" }, "args"],
      ["add", { kind: "warp", args: ["1", "1", "ELMS_LAB", 1] }, "args"],
      ["add", { kind: "object", args: OBJ_ARGS, objectConst: 7 }, "objectConst"],
      ["delete", { kind: "warp" }, "index"],
      ["delete", { index: 0 }, "kind"],
    ];
    for (const [path, body, field] of cases) {
      const r = await ev(path, body);
      expect(r.status, `${path} ${JSON.stringify(body)}`).toBe(400);
      expect(((await r.json()) as { error: string }).error).toContain(`"${field}"`);
    }
    const r = await fetch(`${base}${NBT}/event/move`, { method: "POST", headers: { "content-type": "application/json" }, body: "{nope" });
    expect(r.status).toBe(400);
    expect(h.dirtyMaps()).toEqual([]);
    await post(`${NBT}/discard`);
  });

  // The renumber list is a hand-derivable fact about this corpus, pinned
  // literally AND cross-checked against an independent scan over the files.
  const WARP0_RENUMBER = [
    { fromMap: "ElmsLab", warpIndex: 0, destWarp: 1 },
    { fromMap: "ElmsLab", warpIndex: 1, destWarp: 1 },
    { fromMap: "PlayersHouse1F", warpIndex: 0, destWarp: 2 },
    { fromMap: "PlayersHouse1F", warpIndex: 1, destWarp: 2 },
    { fromMap: "PlayersNeighborsHouse", warpIndex: 0, destWarp: 3 },
    { fromMap: "PlayersNeighborsHouse", warpIndex: 1, destWarp: 3 },
    { fromMap: "ElmsHouse", warpIndex: 0, destWarp: 4 },
    { fromMap: "ElmsHouse", warpIndex: 1, destWarp: 4 },
  ];

  it("8a. deleting NewBarkTown warp 0 reports every warp targeting NEW_BARK_TOWN with destWarp >= 1", async () => {
    await post(`${NBT}/discard`);
    const proj = openGbcProject(tmp);
    const independent: typeof WARP0_RENUMBER = [];
    for (const m of proj.maps) {
      loadGbcMapEvents(tmp, m).events.warps.forEach((w, i) => {
        if (w.mapConst === "NEW_BARK_TOWN" && w.destWarp >= 1) independent.push({ fromMap: m.name, warpIndex: i, destWarp: w.destWarp });
      });
    }
    expect(independent).toEqual(WARP0_RENUMBER);

    const r = await evSession(await ev("delete", { kind: "warp", index: 0 }));
    expect(r.warpRenumberWarnings).toEqual(WARP0_RENUMBER);
    expect(r.events.warps).toHaveLength(3);

    // Deleting warp 1 (id 2) reports only ids >= 2: the id-1 warps do not shift.
    await post(`${NBT}/discard`);
    const r1 = await evSession(await ev("delete", { kind: "warp", index: 1 }));
    expect(r1.warpRenumberWarnings).toEqual(WARP0_RENUMBER.filter((w) => w.destWarp >= 2));
    await post(`${NBT}/discard`);
  });

  it("8b. the scan uses the deleting map's session warps (pre-delete), including an earlier unsaved warp edit", async () => {
    await post(`${NBT}/discard`);
    await post(`${NBT}/paint/begin`);
    // Unsaved: a new NewBarkTown warp that targets NewBarkTown itself, destWarp 2. On disk it does not exist.
    const added = await evSession(await ev("add", { kind: "warp", args: ["2", "2", "NEW_BARK_TOWN", "2"] }));
    expect(added.events.warps).toHaveLength(5);
    const r = await evSession(await ev("delete", { kind: "warp", index: 0 }));
    // Pre-delete index 4 (the delete has not renumbered it).
    expect(r.warpRenumberWarnings).toContainEqual({ fromMap: "NewBarkTown", warpIndex: 4, destWarp: 2 });
    expect(r.warpRenumberWarnings).toHaveLength(WARP0_RENUMBER.length + 1);
    await post(`${NBT}/discard`);
  });

  it("8c. the scan uses another map's open-session warps over its disk warps", async () => {
    await post(`${NBT}/discard`);
    await post("/api/edit/ElmsLab/discard");
    await post("/api/edit/ElmsLab/paint/begin");
    await ev("add", { kind: "warp", args: ["1", "1", "NEW_BARK_TOWN", "3"] }, "ElmsLab"); // unsaved on ElmsLab
    const r = await evSession(await ev("delete", { kind: "warp", index: 0 }));
    expect(r.warpRenumberWarnings).toContainEqual({ fromMap: "ElmsLab", warpIndex: 2, destWarp: 3 });
    await post(`${NBT}/discard`);
    await post("/api/edit/ElmsLab/discard");
    expect(h.dirtyMaps()).toEqual([]);
  });

  // --- commit (spec tests 9-13). These WRITE the temp copy, so they run after every read-only test. ---
  const read = (rel: string) => readFileSync(`${tmp}/${rel}`);
  const commit = async (name: string) => post(`/api/edit/${name}/commit`, { fingerprint: (await plan(name)).fingerprint ?? "refused-plan" });
  const diffBytes = (a: Buffer, b: Buffer) => { let n = 0; for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) n++; return n; };

  it("9a. commit writes exactly 1 .blk byte and the spliced .asm, closes the session, and invalidates the render cache", async () => {
    await post(`${NBT}/discard`);
    const pngBefore = await png("NewBarkTown"); // populates renderCache
    const blkBefore = read("maps/NewBarkTown.blk");
    const asmBefore = read("maps/NewBarkTown.asm").toString("utf8");

    await post(`${NBT}/paint/begin`);
    await pencil(0, 0, 24);
    await post(`${NBT}/paint/end`);
    await ev("move", { kind: "warp", index: 0, x: 7, y: 3 });
    expect(h.dirtyMaps()).toEqual(["NewBarkTown"]);

    const r = await commit("NewBarkTown");
    expect(r.status).toBe(200);
    const body = (await r.json()) as PlanBody;
    expect(body.changes.map((c) => c.kind).sort()).toEqual(["binary", "text"]);
    expect(body.refusals).toEqual([]);

    const blkAfter = read("maps/NewBarkTown.blk");
    expect(blkAfter).toHaveLength(blkBefore.length);
    expect(diffBytes(blkBefore, blkAfter)).toBe(1);
    expect(blkAfter[0]).toBe(24);
    expect(read("maps/NewBarkTown.asm").toString("utf8")).toBe(moveGbcEvent(asmBefore, "NewBarkTown", "warp", 0, 7, 3).text);

    expect(h.dirtyMaps()).toEqual([]);
    expect(await plan()).toEqual({ changes: [], refusals: [], signNotices: [], offTableSigns: [], tilesetEffects: [], fingerprint: expect.any(String) }); // a fresh session opened on the committed files
    await post(`${NBT}/discard`);

    const pngAfter = await png("NewBarkTown");
    expect(pngAfter.equals(pngBefore)).toBe(false);
    expect(pngAfter.equals(encodePng(renderGbcMap(openGbcProject(tmp), "NewBarkTown")))).toBe(true);
  });

  it("9b. commit invalidates the warp cache: /api/world reflects a moved warp", async () => {
    const world = async () => ((await (await get("/api/world")).json()) as { placements: Record<string, unknown> }).placements;
    const before = await world(); // populates warpCache
    // SproutTower1F is a lone map placed beside VioletCity's warp 6 (its arrival point), so moving that warp moves it.
    await post("/api/edit/VioletCity/discard");
    await post("/api/edit/VioletCity/paint/begin");
    const w6 = (await evSession(await ev("move", { kind: "warp", index: 6, x: 3, y: 5 }, "VioletCity"))).events.warps[6]!;
    expect([w6.x, w6.y]).toEqual([3, 5]);
    expect((await commit("VioletCity")).status).toBe(200);

    const after = await world();
    expect(after["SproutTower1F"]).not.toEqual(before["SproutTower1F"]);
    const fresh = openGbcProject(tmp);
    const expected = buildGbcWorldPayload(fresh, buildGbcWorld(fresh), readSidecar(tmp), gbcWarpLinks(fresh)).placements;
    expect(after).toEqual(JSON.parse(JSON.stringify(expected)));
  });

  it("10. a refused commit (metatile id out of range) is 400 and writes nothing", async () => {
    await post("/api/edit/ElmsLab/discard");
    const files = ["maps/ElmsLab.blk", "maps/ElmsLab.asm"];
    const before = files.map(read);
    await post("/api/edit/ElmsLab/paint/begin");
    await pencil(0, 0, 200, "ElmsLab");
    await post("/api/edit/ElmsLab/paint/end");
    const r = await commit("ElmsLab");
    expect(r.status).toBe(400);
    expect(((await r.json()) as PlanBody).refusals.map((x) => x.code)).toContain("metatile-out-of-range");
    files.forEach((f, i) => expect(read(f).equals(before[i]!)).toBe(true));
    expect(h.dirtyMaps()).toEqual(["ElmsLab"]); // still open and dirty so the client can fix it
    await post("/api/edit/ElmsLab/discard");
  });

  it("11. CeruleanCave2F (oversize .blk): plan allows paint, commit is 200, all tail bytes survive", async () => {
    const C = "/api/edit/CeruleanCave2F";
    const before = read("maps/CeruleanCave2F.blk");
    expect(before).toHaveLength(400);
    await post(`${C}/paint/begin`);
    await pencil(0, 0, 3, "CeruleanCave2F");
    await post(`${C}/paint/end`);
    expect((await plan("CeruleanCave2F")).refusals).toEqual([]);
    expect((await commit("CeruleanCave2F")).status).toBe(200);
    const expected = Buffer.from(before);
    expected[0] = 3;
    expect(read("maps/CeruleanCave2F.blk")).toEqual(expected);
    await post(`${C}/discard`);
  });

  it("12. a shared layout's plan summary ends with (shared by N maps)", async () => {
    const maps = openGbcProject(tmp).maps.filter((m) => m.blkPath === "maps/House1.blk");
    expect(maps.length).toBeGreaterThan(1);
    const user = maps[0]!.name;
    await post(`/api/edit/${user}/paint/begin`);
    const orig = (await session(await post(`/api/edit/${user}/paint/end`))).blocks[0]!.metatileId;
    await post(`/api/edit/${user}/paint/begin`);
    await pencil(0, 0, orig === 1 ? 2 : 1, user);
    await post(`/api/edit/${user}/paint/end`);
    const p = await plan(user);
    expect(p.changes).toHaveLength(1);
    expect(p.changes[0]!.summary.endsWith(` (shared by ${maps.length} maps)`)).toBe(true);
    await post(`/api/edit/${user}/discard`);
  });

  it("5c. two strokes then undo: back to the state after the first stroke (paint/end clears the stroke start)", async () => {
    await post(`${NBT}/paint/begin`);
    await pencil(0, 0, 41); // not 24: by now 9a has committed 24 there
    const first = await session(await post(`${NBT}/paint/end`));
    await post(`${NBT}/paint/begin`);
    await pencil(1, 0, 42);
    await post(`${NBT}/paint/end`);
    const undone = await session(await post(`${NBT}/undo`));
    expect(undone.blocks).toEqual(first.blocks);
    expect(undone.canUndo).toBe(true);
    expect(undone.isDirty).toBe(true);
  });

  it("9c. commit invalidates the coverage cache (a map gaining a water tile leaves fishGroupWithoutWater)", async () => {
    const coverage = async () => (await (await get("/api/coverage")).json()) as { fishGroupWithoutWater: string[] };
    const before = await coverage(); // populates coverageCache
    // Route29 has a FISHGROUP but no water tile; TILESET_JOHTO metatile 7 has water collision.
    expect(before.fishGroupWithoutWater).toContain("Route29");
    await post("/api/edit/Route29/paint/begin");
    await pencil(0, 0, 7, "Route29");
    await post("/api/edit/Route29/paint/end");
    expect((await commit("Route29")).status).toBe(200);

    const after = await coverage();
    expect(after.fishGroupWithoutWater).not.toContain("Route29");
    expect(after).toEqual(JSON.parse(JSON.stringify(gbcCoverage(openGbcProject(tmp)))));
  });

  it("9d. a commit that throws mid-write is a 500 { error }, restores every file, still clears the caches, and keeps the session", async () => {
    const asm = `${tmp}/maps/ElmsHouse.asm`;
    const blk = `${tmp}/maps/ElmsHouse.blk`;
    const asmBefore = readFileSync(asm);
    const blkBefore = readFileSync(blk);
    const pngBefore = await png("ElmsHouse"); // populates renderCache
    await post("/api/edit/ElmsHouse/paint/begin");
    await pencil(0, 0, 9, "ElmsHouse");
    await post("/api/edit/ElmsHouse/paint/end");
    await ev("move", { kind: "warp", index: 0, x: 1, y: 1 }, "ElmsHouse");
    const hooksBefore = commitHookCalls;
    renameFailure.target = asm;
    renameFailure.swaps = [];
    renameFailure.failed = false;
    try {
      const r = await commit("ElmsHouse");
      expect(r.status).toBe(500);
      expect(typeof ((await r.json()) as { error: string }).error).toBe("string");
    } finally {
      renameFailure.target = "";
    }
    expect(commitHookCalls).toBe(hooksBefore + 1); // failed commits must invalidate caches
    expect(renameFailure.failed).toBe(true);
    expect(renameFailure.swaps).toContain(blk.replace(/\\/g, "/")); // prove an earlier target really swapped
    expect(readFileSync(asm).equals(asmBefore)).toBe(true);
    expect(h.dirtyMaps()).toEqual(["ElmsHouse"]);
    await post("/api/edit/ElmsHouse/discard");
    expect(readFileSync(blk).equals(blkBefore)).toBe(true);
    // All-or-nothing (Plan 10a3): the .blk was restored, so the next render shows the unchanged disk state.
    const pngAfter = await png("ElmsHouse");
    expect(pngAfter.equals(pngBefore)).toBe(true);
    expect(pngAfter.equals(encodePng(renderGbcMap(openGbcProject(tmp), "ElmsHouse")))).toBe(true);
  });

  it("13. dispose drops every session, then requests are 503", async () => {
    await post(`${NBT}/paint/begin`);
    await pencil(0, 0, 40);
    await post(`${NBT}/paint/end`);
    expect(h.dirtyMaps()).toEqual(["NewBarkTown"]);
    h.dispose();
    expect(h.dirtyMaps()).toEqual([]);
    expect((await get("/api/project")).status).toBe(503);
    expect((await post(`${NBT}/paint/begin`)).status).toBe(503);
  });

  it("14. hub: a dirty GBC session blocks /api/hub/open with 409 until force: true, then the old handler is disposed", async () => {
    const home = mkdtempSync(join(tmpdir(), "pokemap-home-"));
    const hub = await createHub({ port: 0, home, open: tmp });
    const hubPost = (path: string, body: unknown) => fetch(`http://127.0.0.1:${hub.port}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    try {
      await hubPost(`${NBT}/paint/begin`, {});
      await hubPost(`${NBT}/paint/apply`, { tool: "pencil", targets: [{ x: 0, y: 0 }], stamp: stamp1(40), origin: { x: 0, y: 0 } });
      expect(((await (await hubPost(`${NBT}/paint/end`, {})).json()) as SessionBody).isDirty).toBe(true);

      const blocked = await hubPost("/api/hub/open", { path: tmp });
      expect(blocked.status).toBe(409);
      expect(((await blocked.json()) as { dirtyMaps: string[] }).dirtyMaps).toEqual(["NewBarkTown"]);

      const old = hub.current()!;
      expect((await hubPost("/api/hub/open", { path: tmp, force: true })).status).toBe(200);
      expect(old.dirtyMaps()).toEqual([]);
    } finally {
      await hub.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

});
