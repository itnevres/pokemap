/**
 * Plan 14B Task 14B-4 — oracle tests for `tool: "terrain"` in both hubs' paint/apply.
 *
 * Temp project copies only. Every grid below is derived by hand from the rules
 * (mask bits N=1 NE=2 E=4 SE=8 S=16 SW=32 W=64 NW=128; a diagonal counts only
 * when both adjacent orthogonals are terrain; an isolated cell resolves to the
 * nearest mapped mask, ties to the lowest, which is 7), never from the code
 * under test. Test brush roles (mask -> block id):
 *   255 -> 10 centre   124 -> 11 edge N   241 -> 12 edge E   199 -> 13 edge S   31 -> 14 edge W
 *   112 -> 15 outer NE 193 -> 16 outer SE   7 -> 17 outer SW   28 -> 18 outer NW
 *   253 -> 19 inner NE 247 -> 20 inner SE 223 -> 21 inner SW  127 -> 22 inner NW
 * Land ("ground") is block 1, which is also the brush's erase block. GBA role cells
 * carry collision id % 4 and elevation (id * 3) % 16; the GBA erase cell is {1, 2, 5}.
 *
 * Every test starts from a fresh session store and a freshly written library; nothing
 * is saved to disk, so block grids always start from the copied project's files.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { beforeAll, afterAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { openProject, type Project } from "@pokemap/core/project";
import { openGbcProject, type GbcProject } from "@pokemap/core/gbc/project";
import { canonicalTilesetPath } from "@pokemap/core/blockEdit/canonicalTilesetPath";
import { TERRAIN_LIBRARY_PATH } from "@pokemap/core/config/paths";
import { patchGbcCollision, readGbcCollisionRecords } from "@pokemap/core/blockEdit/gbcPatch";
import { applyTerrain } from "@pokemap/core/terrain/apply";
import type { TerrainBrush } from "@pokemap/core/terrain/model";
import { SUBJECT_ROOT, hasProject } from "@pokemap/core/test/helpers/corpus.js";
import { copyGbaTilesetProject, removeGbaTemp } from "@pokemap/core/test/helpers/gbaTilesetProject.js";
import { copyGbcSubjectToTemp, removeTemp, hasGbcProject, GBC_SUBJECT_ROOT } from "@pokemap/core/test/gbc/helpers/corpus.js";
import { stageTilesetPlan, type BlockEditPlan } from "../src/blockEditOwnership.js";
import { createProjectHandler } from "../src/index.js";
import { createGbcProjectHandler } from "../src/gbcRoutes.js";
import * as editSessions from "../src/editSessions.js";
import * as gbcEditSessions from "../src/gbcEditSessions.js";

type Family = "gba" | "gbc";
interface Cell { metatileId: number; collision?: number; elevation?: number }
interface Body {
  blocks: Cell[];
  canUndo: boolean;
  canRedo: boolean;
  map?: unknown;
  events?: unknown;
}

const NEW_METATILE = Buffer.alloc(16, 0x5a);
const GROUND = 1;
const ROLE_IDS: Record<string, number> = {
  255: 10, 124: 11, 241: 12, 199: 13, 31: 14, 112: 15, 193: 16, 7: 17, 28: 18, 253: 19, 247: 20, 223: 21, 127: 22,
};
/** The 3x3 pond painted at (1..3, 1..3) on land, row by row. */
const POND = [[18, 11, 15], [14, 10, 12], [17, 13, 16]];
/** The same pond after erasing its SE corner (3,3): (2,2) gains a missing-SE mask 247, (3,2) and (2,3) lose a side (mask 193). */
const POND_ERASED = [[18, 11, 15], [14, 20, 16], [17, 16, GROUND]];

let counter = 0;
const postJson = (base: string, path: string, body: unknown) =>
  fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const jsonOf = (res: Response) => res.json() as Promise<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
const getJson = (base: string, path: string) => fetch(`${base}${path}`).then((r) => r.json());

function suite(family: Family): void {
  const gba = family === "gba";
  const cellOf = (id: number): Cell => (gba ? { metatileId: id, collision: id % 4, elevation: (id * 3) % 16 } : { metatileId: id });
  const eraseCell: Cell = gba ? { metatileId: GROUND, collision: 2, elevation: 5 } : { metatileId: GROUND };
  const groundCell: Cell = gba ? { metatileId: GROUND, collision: 0, elevation: 0 } : { metatileId: GROUND };

  let root: string;
  let server: Server;
  let base: string;
  let store: { closeAll(): void; open(name: string): unknown };
  let pondMap: string; // the map the strokes paint on
  let ownerMap: string; // a second map sharing the same metatiles file (stages the unsaved block)
  let width: number;
  let height: number;
  let tilesetFiles: string[];
  let split: unknown;
  let blockCount: number;
  let sharedPath: string; // canonical metatiles file both maps share
  let newBlockId: number; // the id an appended block would get
  let good: TerrainBrush;

  function buildBrush(tweak?: (b: TerrainBrush) => void): TerrainBrush {
    const n = ++counter;
    const roles: TerrainBrush["roles"] = {};
    for (const [mask, id] of Object.entries(ROLE_IDS)) roles[mask] = cellOf(id);
    const brush: TerrainBrush = {
      id: `t14b4-${family}-${n}`, name: `Pond ${family} ${n}`, family, tilesetFiles,
      ...(gba ? { split } : {}), roles, extraMembers: [60], erase: { ...eraseCell }, createdAt: 1_700_000_000_000 + n,
    };
    tweak?.(brush);
    return brush;
  }
  const libFile = () => join(root, TERRAIN_LIBRARY_PATH);
  const writeLibrary = (brushes: TerrainBrush[]) => {
    mkdirSync(join(root, "pokemap"), { recursive: true });
    writeFileSync(libFile(), `${JSON.stringify({ version: 1, brushes }, null, 2)}\n`);
  };

  const edit = (route: string, body?: unknown, map = pondMap) => postJson(base, `/api/edit/${map}/${route}`, body ?? {});
  const session = (map = pondMap) => getJson(base, `/api/edit/${map}/session`) as Promise<Body>;
  const terrain = (brushId: string, mode: "paint" | "erase", targets: { x: number; y: number }[]) =>
    edit("paint/apply", { tool: "terrain", brushId, mode, targets });
  const gridTargets = (x0: number, y0: number, w: number, h: number) => {
    const out: { x: number; y: number }[] = [];
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) out.push({ x, y });
    return out;
  };
  /** Pencil land over the 6x6 corner so every grid starts from known non-terrain cells. */
  async function clearArea() {
    await edit("paint/begin");
    const res = await edit("paint/apply", {
      tool: "pencil", targets: gridTargets(0, 0, 6, 6), origin: { x: 0, y: 0 },
      stamp: { width: 1, height: 1, cells: [{ ...groundCell }] },
    });
    expect(res.status).toBe(200);
    await edit("paint/end");
  }
  /** A whole stroke of one terrain apply. */
  async function stroke(brushId: string, mode: "paint" | "erase", targets: { x: number; y: number }[]) {
    await edit("paint/begin");
    const res = await terrain(brushId, mode, targets);
    expect(res.status).toBe(200);
    await edit("paint/end");
  }
  /** Assert the 3x3 region at (1,1) matches `ids`, then everything else equals `rest`. */
  function expectRegion(blocks: Cell[], ids: number[][], rest: Cell[]) {
    expect(blocks).toHaveLength(width * height);
    const inRegion = (x: number, y: number) => x >= 1 && x <= 3 && y >= 1 && y <= 3;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        if (inRegion(x, y)) {
          const id = ids[y - 1]![x - 1]!;
          const expected = id === GROUND ? eraseCell : cellOf(id);
          expect(blocks[index], `cell (${x},${y})`).toMatchObject(expected);
          if (!gba) expect(Object.keys(blocks[index]!), `cell (${x},${y}) keys`).toEqual(["metatileId"]);
        } else {
          expect(blocks[index], `cell (${x},${y}) outside the region`).toEqual(rest[index]);
        }
      }
    }
  }

  beforeAll(async () => {
    if (gba) {
      root = copyGbaTilesetProject().replace(/\\/g, "/");
      const project: Project = openProject(root);
      // Two maps sharing one secondary metatiles file under the same split; the first is the pond map.
      const groups = new Map<string, string[]>();
      for (const name of project.mapNames()) {
        const layout = project.layoutForMap(name);
        const key = `${canonicalTilesetPath(project.tilesetPaths(layout.secondaryTileset).metatilesBin)}|${JSON.stringify(project.splitFor(layout))}`;
        groups.set(key, [...(groups.get(key) ?? []), name]);
      }
      const pair = [...groups.values()].map((names) => [...names].sort()).filter((names) => names.length >= 2)
        .sort((a, b) => (a[0]! < b[0]! ? -1 : 1))[0];
      expect(pair, "two maps sharing a secondary metatiles file").toBeDefined();
      [pondMap, ownerMap] = [pair![0]!, pair![1]!];
      const layout = project.layoutForMap(pondMap);
      width = layout.width; height = layout.height;
      split = project.splitFor(layout);
      const metatileSplit = project.splitFor(layout).metatiles;
      tilesetFiles = [canonicalTilesetPath(project.tilesetPaths(layout.primaryTileset).metatilesBin),
        canonicalTilesetPath(project.tilesetPaths(layout.secondaryTileset).metatilesBin)];
      sharedPath = tilesetFiles[1]!;
      blockCount = metatileSplit + project.tileset(layout.secondaryTileset).metatileCount;
      newBlockId = metatileSplit + readFileSync(resolve(root, sharedPath)).length / 16;
      const factory = editSessions.createEditSessionStore;
      vi.spyOn(editSessions, "createEditSessionStore").mockImplementation((p) => {
        const created = factory(p);
        store = created;
        return created;
      });
      server = createServer(createProjectHandler(root).handle);
    } else {
      root = copyGbcSubjectToTemp().replace(/\\/g, "/");
      const project: GbcProject = openGbcProject(root);
      const byFile = new Map<string, string[]>();
      for (const map of project.maps) {
        if (map.width < 6 || map.height < 6) continue; // the strokes need a 6x6 corner
        const file = canonicalTilesetPath(project.tileset(map.tileset).metatilesPath);
        byFile.set(file, [...(byFile.get(file) ?? []), map.name]);
      }
      const found = [...byFile.entries()].filter(([, names]) => names.length >= 2)
        .map(([file, names]) => [file, [...names].sort()] as const).sort((a, b) => (a[0] < b[0] ? -1 : 1))[0];
      expect(found, "two maps sharing a metatiles file").toBeDefined();
      sharedPath = found![0];
      [pondMap, ownerMap] = [found![1][0]!, found![1][1]!];
      const map = project.map(pondMap);
      width = map.width; height = map.height;
      const tileset = project.tileset(map.tileset);
      tilesetFiles = [sharedPath];
      blockCount = tileset.metatiles.length;
      newBlockId = readFileSync(resolve(root, sharedPath)).length / 16;
      const factory = gbcEditSessions.createGbcEditSessionStore;
      vi.spyOn(gbcEditSessions, "createGbcEditSessionStore").mockImplementation((p) => {
        const created = factory(p);
        store = created;
        return created;
      });
      server = createServer(createGbcProjectHandler(root).handle);
    }
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect(width, "pond map width").toBeGreaterThanOrEqual(6);
    expect(height, "pond map height").toBeGreaterThanOrEqual(6);
    // Fixture ids must exist in the tileset, else every brush is refused for the wrong reason.
    expect(blockCount, "tileset block count").toBeGreaterThan(61);
    expect(store, "the edit store was created by the handler").toBeDefined();
    good = buildBrush();
  }, 120_000);

  beforeEach(() => {
    store.closeAll();
    writeLibrary([good]);
  });
  afterEach(() => { store.closeAll(); });
  afterAll(async () => {
    vi.restoreAllMocks();
    await new Promise<void>((r) => server.close(() => r()));
    if (gba) removeGbaTemp(root); else removeTemp(root);
  });

  it("1. a three-apply stroke painting a 3x3 pond is ONE undo and ONE redo step", async () => {
    await clearArea();
    const before = (await session()).blocks;
    await edit("paint/begin");
    for (const row of [1, 2, 3]) expect((await terrain(good.id, "paint", gridTargets(1, row, 3, 1))).status).toBe(200);
    await edit("paint/end");

    const after = await session();
    expectRegion(after.blocks, POND, before);
    expect(after.canUndo).toBe(true);

    await edit("undo");
    const undone = await session();
    expect(undone.blocks).toEqual(before); // the whole stroke is gone in one step
    expect(undone.canUndo).toBe(true); // the clearing stroke is still on the stack
    expect(undone.canRedo).toBe(true);

    await edit("redo");
    const redone = await session();
    expect(redone.blocks).toEqual(after.blocks);
    expect(redone.canRedo).toBe(false);
  }, 300_000);

  it("2. an erase that repairs neighbours is one undo step and writes the repaired shapes", async () => {
    await clearArea();
    const land = (await session()).blocks;
    await stroke(good.id, "paint", gridTargets(1, 1, 3, 3));
    const pond = (await session()).blocks;
    expectRegion(pond, POND, land);

    await stroke(good.id, "erase", [{ x: 3, y: 3 }]);
    const erased = await session();
    expectRegion(erased.blocks, POND_ERASED, land);

    await edit("undo");
    expect((await session()).blocks).toEqual(pond); // target and repairs revert together
    await edit("undo");
    expect((await session()).blocks).toEqual(land);
  }, 300_000);

  it("3. the unsaved-block guard runs over REPAIRED cells: a repair that needs an unsaved id is refused and writes nothing", async () => {
    await clearArea();
    await stroke(good.id, "paint", gridTargets(1, 1, 3, 3));
    const pond = (await session()).blocks;

    // The owner map stages an appended block in the shared metatiles file (unsaved).
    const disk = readFileSync(resolve(root, sharedPath));
    const edits = [{ path: sharedPath, before: disk, after: Buffer.concat([disk, NEW_METATILE]) }];
    if (!gba) {
      // A GBC tileset needs one collision record per metatile, so a real append edits both files.
      const collisionPath = sharedPath.replace(/_metatiles\.bin$/, "_collision.asm");
      expect(collisionPath, "collision file next to the metatiles file").not.toBe(sharedPath);
      const text = readFileSync(resolve(root, collisionPath), "utf8");
      const records = readGbcCollisionRecords(text);
      const names = records[records.length - 1]! as unknown as [string, string, string, string];
      edits.push({ path: collisionPath, before: Buffer.from(text), after: Buffer.from(patchGbcCollision(text, records.length, names, collisionPath)) });
    }
    const plan: BlockEditPlan = {
      edits,
      warnings: [], usage: { files: [], tilesets: [], maps: [], sharedGrids: [] }, confirm: false, revision: "",
    };
    stageTilesetPlan(store as unknown as Parameters<typeof stageTilesetPlan>[0], ownerMap, plan, "block edit");

    // Only the inner-SE role (mask 247) uses the unsaved id. Erasing (3,3) puts the erase block (saved) at
    // the target and repairs (2,2) to mask 247, so only the repaired cell holds the unsaved id.
    const repair = buildBrush((b) => { b.roles["247"] = cellOf(newBlockId); });
    writeLibrary([good, repair]);

    await edit("paint/begin");
    const refused = await terrain(repair.id, "erase", [{ x: 3, y: 3 }]);
    const refusal = await jsonOf(refused);
    expect(refused.status).toBe(409);
    expect(refusal.code).toBe("UNSAVED_BLOCK");
    expect(refusal.error).toContain(ownerMap);
    expect((await session()).blocks).toEqual(pond); // nothing written

    // The same stroke with the saved-only brush goes through.
    const ok = await terrain(good.id, "erase", [{ x: 3, y: 3 }]);
    expect(ok.status).toBe(200);
    await edit("paint/end");
    expectRegion((await session()).blocks, POND_ERASED, pond);
  }, 300_000);

  it("4. events are untouched by a terrain stroke", async () => {
    await clearArea();
    const before = await session();
    const eventsBefore = JSON.stringify(gba ? before.map : before.events);
    await stroke(good.id, "paint", gridTargets(1, 1, 3, 3));
    const after = await session();
    expectRegion(after.blocks, POND, before.blocks);
    expect(JSON.stringify(gba ? after.map : after.events)).toBe(eventsBefore);
  }, 300_000);

  describe("a refused brush is 409 with its kind and changes nothing", () => {
    async function refusedWith(brushId: string) {
      await clearArea();
      const before = (await session()).blocks;
      await edit("paint/begin");
      const res = await terrain(brushId, "paint", [{ x: 1, y: 1 }]);
      const body = await jsonOf(res);
      expect((await session()).blocks).toEqual(before);
      return { status: res.status, body };
    }

    it("5a. a brush tied to other tileset files -> incompatible", async () => {
      const other = buildBrush((b) => { b.tilesetFiles = ["data/tilesets/nowhere/metatiles.bin"]; });
      writeLibrary([good, other]);
      const { status, body } = await refusedWith(other.id);
      expect(status).toBe(409);
      expect(body.kind).toBe("incompatible");
      expect(body.error).toContain(other.id);
    }, 300_000);

    it("5b. an unknown brush id -> missing", async () => {
      const { status, body } = await refusedWith("no-such-brush");
      expect(status).toBe(409);
      expect(body.kind).toBe("missing");
      expect(body.error).toContain("no-such-brush");
    }, 300_000);

    it("5c. a corrupt library file -> corrupt, and the file bytes are not touched", async () => {
      writeFileSync(libFile(), "{ not valid json }");
      const bytes = readFileSync(libFile());
      const { status, body } = await refusedWith(good.id);
      expect(status).toBe(409);
      expect(body.kind).toBe("corrupt");
      expect(readFileSync(libFile())).toEqual(bytes);
    }, 300_000);

    it("5d. an erase block that is a member -> invalid", async () => {
      const bad = buildBrush((b) => { b.erase = cellOf(10); });
      writeLibrary([good, bad]);
      const { status, body } = await refusedWith(bad.id);
      expect(status).toBe(409);
      expect(body.kind).toBe("invalid");
      expect(body.error).toContain("erase block");
    }, 300_000);

    it("5e. a block id at the effective block count -> invalid", async () => {
      expect(blockCount).toBeLessThanOrEqual(gba ? 1023 : 255); // else no representable id is out of range
      const bad = buildBrush((b) => { b.roles["255"] = cellOf(blockCount); });
      writeLibrary([good, bad]);
      const { status, body } = await refusedWith(bad.id);
      expect(status).toBe(409);
      expect(body.kind).toBe("invalid");
      expect(body.error).toContain(`block ${blockCount}`);
    }, 300_000);

    if (gba) it("5g. GBA: a block id between a short primary's count and the split -> invalid", async () => {
      const project = openProject(root);
      const map = project.mapNames().find((name) => {
        const layout = project.layoutForMap(name);
        return project.tileset(layout.primaryTileset).metatileCount < project.splitFor(layout).metatiles;
      })!;
      expect(map, "a map whose primary tileset is not full").toBeDefined();
      const layout = project.layoutForMap(map);
      const missing = project.tileset(layout.primaryTileset).metatileCount;
      const bad = buildBrush((b) => {
        b.roles = { 255: cellOf(missing) };
        b.split = project.splitFor(layout);
        b.tilesetFiles = [layout.primaryTileset, layout.secondaryTileset].map((t) => canonicalTilesetPath(project.tilesetPaths(t).metatilesBin));
      });
      writeLibrary([good, bad]);
      await edit("paint/begin", {}, map);
      const res = await edit("paint/apply", { tool: "terrain", brushId: bad.id, mode: "paint", targets: [{ x: 0, y: 0 }] }, map);
      expect(res.status).toBe(409);
      expect((await jsonOf(res)).kind).toBe("invalid");
    }, 300_000);

    it("5f. a block id just inside the effective block count is accepted", async () => {
      const edge = buildBrush((b) => { b.extraMembers = [blockCount - 1]; });
      writeLibrary([good, edge]);
      await clearArea();
      await edit("paint/begin");
      expect((await terrain(edge.id, "paint", [{ x: 1, y: 1 }])).status).toBe(200);
    }, 300_000);
  });

  it("6. a plain I/O failure reading the library is a 500, not a 400 or a hang", async () => {
    rmSync(libFile(), { force: true });
    mkdirSync(libFile()); // a directory where the file should be: readFileSync throws EISDIR
    try {
      await clearArea();
      await edit("paint/begin");
      const res = await terrain(good.id, "paint", [{ x: 1, y: 1 }]);
      expect(res.status).toBe(500);
    } finally {
      rmSync(libFile(), { recursive: true, force: true });
    }
  }, 300_000);

  it("7. a brush edited between two applies of one stroke: the second apply uses the NEW brush", async () => {
    await clearArea();
    const land = (await session()).blocks;
    const edited = { ...good, roles: { ...good.roles, "7": cellOf(30) } }; // isolated cells resolve to mask 7
    await edit("paint/begin");
    expect((await terrain(good.id, "paint", [{ x: 1, y: 1 }])).status).toBe(200);
    writeLibrary([edited]);
    expect((await terrain(good.id, "paint", [{ x: 4, y: 4 }])).status).toBe(200);
    await edit("paint/end");
    const after = (await session()).blocks;
    expect(after[1 * width + 1]).toMatchObject(cellOf(17)); // the first apply used the old brush
    expect(after[4 * width + 4]).toMatchObject(cellOf(30)); // the second used the edited one
    expect(land[4 * width + 4]).toEqual(groundCell);
  }, 300_000);

  it(gba ? "8. GBA: written cells carry the role's collision and elevation, the erase cell its own" : "8. GBC: only block ids are written", async () => {
    await clearArea();
    await stroke(good.id, "paint", [{ x: 1, y: 1 }]); // isolated -> mask 7 -> id 17
    const cell = (await session()).blocks[1 * width + 1]!;
    expect(cell).toMatchObject(cellOf(17));
    if (gba) expect([cell.collision, cell.elevation]).toEqual([1, 3]);
    else expect(Object.keys(cell)).toEqual(["metatileId"]);
    await stroke(good.id, "erase", [{ x: 1, y: 1 }]);
    const erased = (await session()).blocks[1 * width + 1]!;
    expect(erased).toMatchObject(eraseCell);
    if (gba) expect([erased.collision, erased.elevation]).toEqual([2, 5]);
  }, 300_000);

  it("11. map edges, a centre-only and a partial brush, over events: the preview's replay equals the hub, one undo, same redo", async () => {
    const sparse = buildBrush((b) => { b.roles = { 255: cellOf(10) }; });
    const partial = buildBrush((b) => { b.roles = { 255: cellOf(10), 124: cellOf(11), 7: cellOf(17), 68: cellOf(12) }; });
    writeLibrary([sparse, partial]);
    await clearArea();
    const before = (await session()) as Body & { map?: Record<string, { x: number; y: number }[]>; events?: Record<string, { x: number; y: number }[]> };
    const lists = (gba ? ["objectEvents", "warpEvents", "coordEvents", "bgEvents"].map((k) => before.map![k]) : ["objects", "warps", "coords", "bgs"].map((k) => before.events![k]));
    const held = lists.flatMap((l) => l ?? []).map((e) => (gba ? { x: e.x, y: e.y } : { x: e.x >> 1, y: e.y >> 1 }));
    expect(held.length, "the map has events to cover").toBeGreaterThan(0);
    const edge = gridTargets(0, 0, width, height).filter(({ x, y }) => x === 0 || y === 0 || x === width - 1 || y === height - 1);
    for (const brush of [sparse, partial]) {
      const start = (await session()).blocks;
      let preview = start;
      await edit("paint/begin");
      for (const [mode, cells] of [["paint", [...edge, ...held]], ["erase", [edge[0]!, edge[edge.length - 1]!]]] as const) {
        for (const cell of mode === "paint" ? cells.filter((_, i) => i % 3 !== 1) : cells) {
          preview = applyTerrain(preview, width, height, brush, mode, [cell]).blocks;
          const res = await terrain(brush.id, mode, [cell]);
          expect(res.status).toBe(200);
          expect((await res.json() as Body).blocks).toEqual(preview);
        }
      }
      await edit("paint/end");
      expect(preview).not.toEqual(start);
      await edit("undo");
      expect((await session()).blocks).toEqual(start);
      await edit("redo");
      const after = await session();
      expect(after.blocks).toEqual(preview);
      expect(gba ? after.map : after.events).toEqual(gba ? before.map : before.events);
    }
  }, 300_000);

  describe("a malformed body is 400 naming the field", () => {
    const bad = async (body: Record<string, unknown>) => {
      await clearArea();
      const before = (await session()).blocks;
      await edit("paint/begin");
      const res = await edit("paint/apply", { tool: "terrain", ...body });
      const json = await jsonOf(res);
      expect((await session()).blocks).toEqual(before);
      return { status: res.status, error: String(json.error) };
    };
    it("9a. bad mode", async () => {
      const r = await bad({ brushId: good.id, mode: "badmode", targets: [{ x: 1, y: 1 }] });
      expect(r.status).toBe(400);
      expect(r.error).toContain("mode");
    }, 300_000);
    it("9b. missing brushId", async () => {
      const r = await bad({ mode: "paint", targets: [{ x: 1, y: 1 }] });
      expect(r.status).toBe(400);
      expect(r.error).toContain("brushId");
    }, 300_000);
    it("9c. non-integer target", async () => {
      const r = await bad({ brushId: good.id, mode: "paint", targets: [{ x: 1.5, y: 1 }] });
      expect(r.status).toBe(400);
      expect(r.error).toContain("targets");
    }, 300_000);
    it("9d. targets not an array", async () => {
      const r = await bad({ brushId: good.id, mode: "paint", targets: "all" });
      expect(r.status).toBe(400);
      expect(r.error).toContain("targets");
    }, 300_000);
  });

  it("10. one stroke equals applyTerrain over the same blocks, brush and targets", async () => {
    await clearArea();
    const blocksBefore = (await session()).blocks.map((b) => ({ ...b }));
    const targets = [...gridTargets(1, 1, 3, 3), ...gridTargets(2, 4, 3, 1)];
    await stroke(good.id, "paint", targets);
    const expected = applyTerrain(blocksBefore as never, width, height, good, "paint", targets);
    expect((await session()).blocks).toEqual(expected.blocks);
    expect(expected.changed.length).toBeGreaterThan(9);
  }, 300_000);
}

describe.skipIf(!hasProject(SUBJECT_ROOT))("GBA terrain paint/apply (Plan 14B-4)", () => suite("gba"));
describe.skipIf(!hasGbcProject(GBC_SUBJECT_ROOT))("GBC terrain paint/apply (Plan 14B-4)", () => suite("gbc"));
