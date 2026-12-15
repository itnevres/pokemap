/**
 * Plan 14B Task 14B-4 — oracle tests for `tool: "terrain"` in both hubs' paint/apply.
 * Temp copies only; every test cleans up after itself.
 * Red by construction: the feature does not exist yet; tests must fail for the
 * right reason (400 "unknown tool"/"must be one of pencil..." today).
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeAll, afterAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { openProject, type Project } from "@pokemap/core/project";
import { openGbcProject, type GbcProject } from "@pokemap/core/gbc/project";
import { createProjectHandler } from "../src/index.js";
import { createGbcProjectHandler } from "../src/gbcRoutes.js";
import * as editSessions from "../src/editSessions.js";
import * as gbcEditSessions from "../src/gbcEditSessions.js";
import { SUBJECT_ROOT, hasProject } from "@pokemap/core/test/helpers/corpus.js";
import { copyGbaTilesetProject, removeGbaTemp } from "@pokemap/core/test/helpers/gbaTilesetProject.js";
import { copyGbcSubjectToTemp, removeTemp, hasGbcProject, GBC_SUBJECT_ROOT } from "@pokemap/core/test/gbc/helpers/corpus.js";
import { TERRAIN_LIBRARY_PATH } from "@pokemap/core/config/paths";
import { isTerrainLibraryFile } from "@pokemap/core/terrain/library";
import type { TerrainBrush } from "@pokemap/core/terrain/model";
import { applyTerrain } from "@pokemap/core/terrain/apply";
import { canonicalTilesetPath } from "@pokemap/core/blockEdit/canonicalTilesetPath";

const NEW_METATILE = Buffer.alloc(16, 0x5a);

/** Snapshot files before a risky flow; hand back an undo function for `finally`. */
const restoreBytes = (paths: string[]) => {
  const snapshot = paths.map((path) => [path, readFileSync(path)] as const);
  return () => {
    for (const [path, bytes] of snapshot) writeFileSync(path, bytes);
  };
};

/** GBA: decode the 10-bit id, 2-bit collision, 4-bit elevation directly from disk. */
const diskGbaBlocks = (root: string, layout: { blockdataFilepath: string }) => {
  const bytes = readFileSync(resolve(root, layout.blockdataFilepath));
  return Array.from({ length: bytes.length / 2 }, (_, index) => {
    const word = bytes.readUInt16LE(index * 2);
    return { metatileId: word & 0x3ff, collision: (word >>> 10) & 3, elevation: (word >>> 12) & 15 };
  });
};

/** GBC: blocks are just metatileId bytes. */
const diskGbcBlocks = (root: string, blkPath: string) =>
  [...readFileSync(resolve(root, blkPath))].map((metatileId) => ({ metatileId }));

/** Build a tiny 13-role water brush for the given family, tied to the given tileset files. */
function buildBrush(family: "gba" | "gbc", tilesetFiles: string[], split: unknown, blockCount: number): TerrainBrush {
  const roleIds = {
    255: 10,   // centre
    124: 11,   // edge-N
    241: 12,   // edge-E
    199: 13,   // edge-S
    31: 14,    // edge-W
    112: 15,   // outer-NE
    193: 16,   // outer-SE
    7: 17,     // outer-SW
    28: 18,    // outer-NW
    253: 19,   // inner-NE
    247: 20,   // inner-SE
    223: 21,   // inner-SW
    127: 22,   // inner-NW
  };
  const roles: Record<string, { metatileId: number; collision?: number; elevation?: number }> = {};
  for (const [mask, id] of Object.entries(roleIds)) {
    if (family === "gba") {
      roles[mask] = { metatileId: id, collision: id % 4, elevation: (id * 3) % 16 };
    } else {
      roles[mask] = { metatileId: id };
    }
  }
  const erase = family === "gba"
    ? { metatileId: 1, collision: 0, elevation: 0 }
    : { metatileId: 1 };
  const brush: TerrainBrush = {
    id: "test-brush-" + Date.now(),
    name: "Test Pond",
    family,
    tilesetFiles,
    ...(family === "gba" ? { split } : {}),
    roles,
    extraMembers: [60],
    erase,
    createdAt: Date.now(),
  };
  for (const cell of Object.values(roles)) {
    if (cell.metatileId >= blockCount) throw new Error(`role id ${cell.metatileId} >= blockCount ${blockCount}`);
  }
  if (erase.metatileId >= blockCount) throw new Error(`erase id ${erase.metatileId} >= blockCount ${blockCount}`);
  return brush;
}

/** Write the terrain library file under the temp root. */
function writeTerrainLibrary(root: string, brushes: TerrainBrush[]): void {
  mkdirSync(join(root, "pokemap"), { recursive: true });
  writeFileSync(join(root, TERRAIN_LIBRARY_PATH), `${JSON.stringify({ version: 1, brushes }, null, 2)}\n`);
}

/** Read the terrain library file. */
function readTerrainLibrary(root: string): TerrainBrush[] {
  const file = join(root, TERRAIN_LIBRARY_PATH);
  try {
    const raw = readFileSync(file, "utf8");
    const parsed = JSON.parse(raw);
    if (!isTerrainLibraryFile(parsed)) return [];
    return parsed.brushes;
  } catch {
    return [];
  }
}

/** POST helper. */
const postJson = async (base: string, path: string, body: unknown) =>
  fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** GET helper. */
const getJson = async (base: string, path: string) => fetch(`${base}${path}`).then(r => r.json());

// ============================================================
// GBA TESTS
// ============================================================

describe.skipIf(!hasProject(SUBJECT_ROOT))("GBA terrain paint/apply (Plan 14B-4)", () => {
  let root: string;
  let handler: ReturnType<typeof createProjectHandler>;
  let server: Server;
  let base: string;
  let project: Project;
  let store: ReturnType<typeof editSessions.createEditSessionStore>;
  let mapName: string;
  let layout: { width: number; height: number; primaryTileset: string; secondaryTileset: string; blockdataFilepath: string; borderFilepath: string };
  let tilesetFiles: string[];
  let split: number;
  let blockCount: number;
  let brushId: string;

  beforeAll(async () => {
    root = copyGbaTilesetProject().replace(/\\/g, "/");
    project = openProject(root);
    mapName = project.mapNames()[0]!;
    layout = project.layoutForMap(mapName);
    const primaryPath = canonicalTilesetPath(project.tilesetPaths(layout.primaryTileset).metatilesBin);
    const secondaryPath = canonicalTilesetPath(project.tilesetPaths(layout.secondaryTileset).metatilesBin);
    tilesetFiles = [primaryPath, secondaryPath];
    split = project.splitFor(layout).metatiles;
    blockCount = split + project.tileset(layout.secondaryTileset).metatileCount;
    const brush = buildBrush("gba", tilesetFiles, split, blockCount);
    writeTerrainLibrary(root, [brush]);
    brushId = brush.id;

    const factory = editSessions.createEditSessionStore;
    vi.spyOn(editSessions, "createEditSessionStore").mockImplementation((p) => {
      store = factory(p);
      return store;
    });
    handler = createProjectHandler(root);
    server = createServer(handler.handle);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 60_000);

  beforeEach(() => { store.closeAll(); });
  afterEach(() => { store.closeAll(); });
  afterAll(async () => {
    vi.restoreAllMocks();
    await new Promise<void>((r) => server.close(() => r()));
    removeGbaTemp(root);
  });

  const edit = (route: string, body?: unknown) => postJson(base, `/api/edit/${mapName}/${route}`, body);
  const session = async () => (await getJson(base, `/api/edit/${mapName}/session`)) as {
    blocks: Array<{ metatileId: number; collision: number; elevation: number }>;
    canUndo: boolean;
    canRedo: boolean;
    isDirty: boolean;
    map: unknown;
  };

  // Pre-clear a small 3x3 area at (1,1) with pencil so expectations are hand-drawn grids.
  async function clearArea() {
    await edit("paint/begin", {});
    const groundId = (await session()).blocks[1 * layout.width + 1]!.metatileId;
    await edit("paint/apply", {
      tool: "pencil",
      targets: [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 },
                { x: 1, y: 2 }, { x: 2, y: 2 }, { x: 3, y: 2 },
                { x: 1, y: 3 }, { x: 2, y: 3 }, { x: 3, y: 3 }],
      stamp: { width: 1, height: 1, cells: [{ metatileId: groundId, collision: 0, elevation: 0 }] },
      origin: { x: 1, y: 1 },
    });
    await edit("paint/end", {});
  }

  // Expected 3x3 pond grid (metatileIds only). GBA also checks collision/elevation per role.
  // Land = 1. Brush roles: centre=10, edge-N=11, edge-E=12, edge-S=13, edge-W=14,
  // outer-NE=15, outer-SE=16, outer-SW=17, outer-NW=18, inner-NE=19, inner-SE=20, inner-SW=21, inner-NW=22.
  // A 3x3 pond on land produces:
  // 18 11 15
  // 14 10 12
  // 17 13 16
  const pond3x3 = [18, 11, 15, 14, 10, 12, 17, 13, 16];

  function expectPond3x3(blocks: Array<{ metatileId: number; collision: number; elevation: number }>, w: number) {
    const start = 1 * w + 1;
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) {
        const idx = start + y * w + x;
        expect(blocks[idx]!.metatileId).toBe(pond3x3[y * 3 + x]);
        const roleId = pond3x3[y * 3 + x];
        expect(blocks[idx]!.collision).toBe(roleId % 4);
        expect(blocks[idx]!.elevation).toBe((roleId * 3) % 16);
      }
    }
  }

  // --- Test 1: three-apply stroke is ONE undo step ---
  it("1. a three-apply stroke (begin, 3 applies painting 3x3 pond cell by cell, end) is ONE undo step", async () => {
    await clearArea();
    const before = await session();
    const beforeBlocks = structuredClone(before.blocks);

    await edit("paint/begin", {});
    await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets: [{ x: 1, y: 1 }] });
    await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets: [{ x: 2, y: 1 }] });
    await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets: [{ x: 1, y: 2 }] });
    await edit("paint/end", {});

    const after = await session();
    expect(after.canUndo).toBe(true);
    expectPond3x3(after.blocks, layout.width);

    // One undo returns pre-stroke blocks byte-exactly
    await edit("undo", {});
    const afterUndo1 = await session();
    expect(afterUndo1.blocks).toEqual(beforeBlocks);
    expect(afterUndo1.canUndo).toBe(false);

    // Second undo is a no-op
    await edit("undo", {});
    expect((await session()).blocks).toEqual(beforeBlocks);

    // Redo restores the pond
    await edit("redo", {});
    expectPond3x3((await session()).blocks, layout.width);
    // mutation pinned: write repair before begin snapshot
  }, 300_000);

  // --- Test 2: erase in middle of pond repairs neighbours, one undo step ---
  it("2. an erase in the middle of a 3x3+ pond that repairs neighbours is one undo step", async () => {
    await clearArea();
    const beforePond = await session();
    const beforePondBlocks = structuredClone(beforePond.blocks);

    // First stroke: paint a 4x4 pond
    await edit("paint/begin", {});
    const targets4x4 = [];
    for (let y = 1; y <= 4; y++) for (let x = 1; x <= 4; x++) targets4x4.push({ x, y });
    await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets: targets4x4 });
    await edit("paint/end", {});
    const afterPond = await session();
    expect(afterPond.canUndo).toBe(true);

    // Second stroke: erase the centre cell (2,2) -- this repairs its 8 neighbours
    await edit("paint/begin", {});
    await edit("paint/apply", { tool: "terrain", brushId, mode: "erase", targets: [{ x: 2, y: 2 }] });
    await edit("paint/end", {});
    const afterErase = await session();
    expect(afterErase.canUndo).toBe(true);

    // Undo restores the full pond
    await edit("undo", {});
    const afterUndo1 = await session();
    expect(afterUndo1.blocks[2 * layout.width + 2]!.metatileId).toBe(10); // centre
    expect(afterUndo1.canUndo).toBe(true);

    // One more undo restores pre-pond (cleared area)
    await edit("undo", {});
    const afterUndo2 = await session();
    expect(afterUndo2.blocks).toEqual(beforePondBlocks);
    expect(afterUndo2.canUndo).toBe(false);
    // mutation pinned: push one undo command per apply
  }, 300_000);

  // --- Test 3: guard over repaired cells (UNSAVED_BLOCK on neighbour repair) ---
  it("3. guard over repaired cells: map A stages appended block; brush whose REPAIRED shape holds unsaved id used on map B -> 409 UNSAVED_BLOCK", async () => {
    // Find a second map sharing the same secondary metatiles file
    let mapB: string | undefined;
    for (const name of project.mapNames()) {
      if (name !== mapName) {
        const otherLayout = project.layoutForMap(name);
        if (canonicalTilesetPath(project.tilesetPaths(otherLayout.secondaryTileset).metatilesBin) === tilesetFiles[1]) {
          mapB = name; break;
        }
      }
    }
    if (!mapB) throw new Error("no second map sharing secondary metatiles file");
    const mapBLayout = project.layoutForMap(mapB);

    // Stage an appended block on map A (the shared secondary file)
    const sharedPath = tilesetFiles[1];
    const sharedAbs = resolve(root, sharedPath);
    const disk = readFileSync(sharedAbs);
    const appended = Buffer.concat([disk, NEW_METATILE]);
    writeFileSync(sharedAbs, appended);
    const newVisibleId = split + (appended.length / 16) - 1; // secondary visible id = split + localIndex

    // Create a brush where a REPAIR role (outer-SW, mask 7) uses the unsaved id
    const repairBrush = buildBrush("gba", tilesetFiles, split, blockCount);
    repairBrush.roles["7"] = { metatileId: newVisibleId, collision: newVisibleId % 4, elevation: (newVisibleId * 3) % 16 };
    writeTerrainLibrary(root, [buildBrush("gba", tilesetFiles, split, blockCount), repairBrush]);
    const repairBrushId = repairBrush.id;

    try {
      // Paint a 2x2 pond on map B with a GOOD brush (so map B has terrain to repair)
      const goodBrush = readTerrainLibrary(root)[0]!;
      await postJson(base, `/api/edit/${mapB}/paint/begin`, {});
      await postJson(base, `/api/edit/${mapB}/paint/apply`, {
        tool: "terrain", brushId: goodBrush.id, mode: "paint", targets: [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }],
      });
      await postJson(base, `/api/edit/${mapB}/paint/end`, {});
      const beforeBlocks = (await getJson(base, `/api/edit/${mapB}/session`)).blocks;

      // Now use repairBrush to paint at (0,0) adjacent to the pond.
      // The existing pond cells are terrain; they will be repaired.
      // The repair of cell (1,1) (which was centre) gains E, SE, S neighbours -> mask includes outer-SW (7).
      await postJson(base, `/api/edit/${mapB}/paint/begin`, {});
      const res = await postJson(base, `/api/edit/${mapB}/paint/apply`, {
        tool: "terrain", brushId: repairBrushId, mode: "paint", targets: [{ x: 0, y: 0 }],
      });
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body.code).toBe("UNSAVED_BLOCK");
      expect(body.error).toContain(mapName); // names map A as owner

      // session.blocks of B unchanged
      const after = await getJson(base, `/api/edit/${mapB}/session`);
      expect(after.blocks).toEqual(beforeBlocks);

      // Same stroke on map A itself succeeds
      await edit("paint/begin", {});
      const resA = await edit("paint/apply", { tool: "terrain", brushId: repairBrushId, mode: "paint", targets: [{ x: 0, y: 0 }] });
      expect(resA.status).toBe(200);
      await edit("paint/end", {});
      // mutation pinned: skip guard over repaired cells
    } finally {
      writeFileSync(sharedAbs, disk);
    }
  }, 300_000);

  // --- Test 4: events byte-identical before and after ---
  it("4. events are byte-identical before and after a terrain stroke", async () => {
    await clearArea();
    const beforeSession = await session();
    const beforeMapJson = JSON.stringify(beforeSession.map);

    await edit("paint/begin", {});
    await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets: [{ x: 1, y: 1 }] });
    await edit("paint/end", {});

    const afterSession = await session();
    const afterMapJson = JSON.stringify(afterSession.map);
    expect(afterMapJson).toBe(beforeMapJson);
  }, 300_000);

  // --- Test 5: incompatible/missing/corrupt/invalid brush errors ---
  it("5a. incompatible brush (other tileset files) -> 409 kind:incompatible", async () => {
    await clearArea();
    const otherBrush = buildBrush("gba", ["data/tilesets/primary/other"], split, blockCount);
    writeTerrainLibrary(root, [brushId ? { ...buildBrush("gba", tilesetFiles, split, blockCount), id: brushId } : buildBrush("gba", tilesetFiles, split, blockCount), otherBrush]);
    const otherId = otherBrush.id;

    await edit("paint/begin", {});
    const res = await edit("paint/apply", { tool: "terrain", brushId: otherId, mode: "paint", targets: [{ x: 1, y: 1 }] });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.kind).toBe("incompatible");
    expect(body.error).toContain(otherId);
  }, 300_000);

  it("5b. unknown brush id -> 409 kind:missing", async () => {
    await clearArea();
    await edit("paint/begin", {});
    const res = await edit("paint/apply", { tool: "terrain", brushId: "no-such-brush", mode: "paint", targets: [{ x: 1, y: 1 }] });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.kind).toBe("missing");
    expect(body.error).toContain("no-such-brush");
  }, 300_000);

  it("5c. corrupt library file -> 409 kind:corrupt, file bytes unchanged", async () => {
    await clearArea();
    const libPath = join(root, TERRAIN_LIBRARY_PATH);
    const original = readFileSync(libPath);
    writeFileSync(libPath, "{ not valid json }");

    await edit("paint/begin", {});
    const res = await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets: [{ x: 1, y: 1 }] });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.kind).toBe("corrupt");

    // file bytes unchanged
    expect(readFileSync(libPath)).toEqual(original);
    writeFileSync(libPath, original);
  }, 300_000);

  it("5d. invalid brush (erase block is a member) -> 409 kind:invalid", async () => {
    await clearArea();
    const badBrush = buildBrush("gba", tilesetFiles, split, blockCount);
    badBrush.erase = { metatileId: 10, collision: 0, elevation: 0 };
    writeTerrainLibrary(root, [badBrush]);
    const badId = badBrush.id;

    await edit("paint/begin", {});
    const res = await edit("paint/apply", { tool: "terrain", brushId: badId, mode: "paint", targets: [{ x: 1, y: 1 }] });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.kind).toBe("invalid");
    expect(body.error).toContain("erase block is also a terrain block");
  }, 300_000);

  it("5e. invalid brush (block id past effective count) -> 409 kind:invalid", async () => {
    await clearArea();
    const badBrush = buildBrush("gba", tilesetFiles, split, blockCount);
    badBrush.roles["255"] = { metatileId: blockCount + 5, collision: 0, elevation: 0 };
    writeTerrainLibrary(root, [badBrush]);
    const badId = badBrush.id;

    await edit("paint/begin", {});
    const res = await edit("paint/apply", { tool: "terrain", brushId: badId, mode: "paint", targets: [{ x: 1, y: 1 }] });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.kind).toBe("invalid");
    expect(body.error).toContain("past the tileset's");
  }, 300_000);

  // --- Test 6: brush edited between applies ---
  it("6. brush edited between two applies of one stroke: second apply uses NEW block", async () => {
    await clearArea();
    const brush1 = buildBrush("gba", tilesetFiles, split, blockCount);
    writeTerrainLibrary(root, [brush1]);
    const bid = brush1.id;

    await edit("paint/begin", {});
    await edit("paint/apply", { tool: "terrain", brushId: bid, mode: "paint", targets: [{ x: 1, y: 1 }] });
    const afterFirst = await session();
    expect(afterFirst.blocks[1 * layout.width + 1]!.metatileId).toBe(10);

    // Edit the brush: change centre to 99
    const brush2 = { ...brush1, roles: { ...brush1.roles, "255": { metatileId: 99, collision: 3, elevation: 5 } } };
    writeTerrainLibrary(root, [brush2]);

    await edit("paint/apply", { tool: "terrain", brushId: bid, mode: "paint", targets: [{ x: 2, y: 1 }] });
    const afterSecond = await session();
    expect(afterSecond.blocks[1 * layout.width + 2]!.metatileId).toBe(99);
    expect(afterSecond.blocks[1 * layout.width + 1]!.metatileId).toBe(10);

    await edit("paint/end", {});
    // mutation pinned: apply with previous request's brush
  }, 300_000);

  // --- Test 7: GBA written cells carry role's collision and elevation ---
  it("7. GBA: written cells carry the role's collision and elevation exactly", async () => {
    await clearArea();
    await edit("paint/begin", {});
    await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets: [{ x: 1, y: 1 }] });
    await edit("paint/end", {});

    const after = await session();
    const cell = after.blocks[1 * layout.width + 1]!;
    expect(cell.metatileId).toBe(10); // centre
    expect(cell.collision).toBe(10 % 4); // 2
    expect(cell.elevation).toBe((10 * 3) % 16); // 14
  }, 300_000);

  // --- Test 8: body validation ---
  it("8a. bad mode -> 400 naming the field", async () => {
    await clearArea();
    await edit("paint/begin", {});
    const res = await edit("paint/apply", { tool: "terrain", brushId, mode: "badmode", targets: [{ x: 1, y: 1 }] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("mode");
  }, 300_000);

  it("8b. missing brushId -> 400 naming the field", async () => {
    await clearArea();
    await edit("paint/begin", {});
    const res = await edit("paint/apply", { tool: "terrain", mode: "paint", targets: [{ x: 1, y: 1 }] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("brushId");
  }, 300_000);

  it("8c. non-integer target -> 400 naming the field", async () => {
    await clearArea();
    await edit("paint/begin", {});
    const res = await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets: [{ x: 1.5, y: 1 }] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("targets");
  }, 300_000);

  // --- Test 9: cross-check with core applyTerrain ---
  it("9. server result blocks equals applyTerrain(blocksBefore, w, h, brush, mode, targets).blocks for one stroke", async () => {
    await clearArea();
    const before = await session();
    const blocksBefore = before.blocks.map(b => ({ ...b }));

    const lib = readTerrainLibrary(root);
    const brush = lib.find(b => b.id === brushId)!;

    const targets = [];
    for (let y = 1; y <= 3; y++) for (let x = 1; x <= 3; x++) targets.push({ x, y });

    await edit("paint/begin", {});
    await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets });
    await edit("paint/end", {});

    const after = await session();
    const coreResult = applyTerrain(blocksBefore, layout.width, layout.height, brush, "paint", targets);
    expect(after.blocks).toEqual(coreResult.blocks);
    // This is the ONLY place we call core applyTerrain in tests
  }, 300_000);
});

// ============================================================
// GBC TESTS
// ============================================================

describe.skipIf(!hasGbcProject(GBC_SUBJECT_ROOT))("GBC terrain paint/apply (Plan 14B-4)", () => {
  let root: string;
  let handler: ReturnType<typeof createGbcProjectHandler>;
  let server: Server;
  let base: string;
  let project: GbcProject;
  let store: ReturnType<typeof gbcEditSessions.createGbcEditSessionStore>;
  let mapName: string;
  let map: { name: string; width: number; height: number; tileset: string; blkPath: string };
  let tilesetFiles: string[];
  let blockCount: number;
  let brushId: string;

  beforeAll(async () => {
    root = copyGbcSubjectToTemp().replace(/\\/g, "/");
    project = openGbcProject(root);
    mapName = project.maps[0]!.name;
    map = project.map(mapName);
    const tileset = project.tileset(map.tileset);
    tilesetFiles = [canonicalTilesetPath(tileset.metatilesPath)];
    blockCount = tileset.metatiles.length;
    const brush = buildBrush("gbc", tilesetFiles, undefined, blockCount);
    writeTerrainLibrary(root, [brush]);
    brushId = brush.id;

    const factory = gbcEditSessions.createGbcEditSessionStore;
    vi.spyOn(gbcEditSessions, "createGbcEditSessionStore").mockImplementation((p) => {
      store = factory(p);
      return store;
    });
    handler = createGbcProjectHandler(root);
    server = createServer(handler.handle);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 60_000);

  beforeEach(async () => {
    store.closeAll();
    for (const m of project.maps.map(m => m.name)) {
      await postJson(base, `/api/edit/${m}/discard`, {});
    }
  });
  afterEach(() => { store.closeAll(); });
  afterAll(async () => {
    vi.restoreAllMocks();
    await new Promise<void>((r) => server.close(() => r()));
    removeTemp(root);
  });

  const edit = (route: string, body?: unknown, name = mapName) => postJson(base, `/api/edit/${name}/${route}`, body);
  const session = async (name = mapName) => (await getJson(base, `/api/edit/${name}/session`)) as {
    blocks: Array<{ metatileId: number }>;
    events: unknown;
    canUndo: boolean;
    canRedo: boolean;
    isDirty: boolean;
  };

  async function clearArea(name = mapName) {
    await edit("paint/begin", {}, name);
    const groundId = (await session(name)).blocks[1 * map.width + 1]!.metatileId;
    await edit("paint/apply", {
      tool: "pencil",
      targets: [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 },
                { x: 1, y: 2 }, { x: 2, y: 2 }, { x: 3, y: 2 },
                { x: 1, y: 3 }, { x: 2, y: 3 }, { x: 3, y: 3 }],
      stamp: { width: 1, height: 1, cells: [{ metatileId: groundId }] },
      origin: { x: 1, y: 1 },
    }, name);
    await edit("paint/end", {}, name);
  }

  // GBC 3x3 pond expected (same roles, blocks are just { metatileId })
  const pond3x3 = [18, 11, 15, 14, 10, 12, 17, 13, 16];

  function expectPond3x3(blocks: Array<{ metatileId: number }>, w: number) {
    const start = 1 * w + 1;
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) {
        const idx = start + y * w + x;
        expect(blocks[idx]!.metatileId).toBe(pond3x3[y * 3 + x]);
      }
    }
  }

  // --- Test 1: three-apply stroke is ONE undo step ---
  it("1. a three-apply stroke (begin, 3 applies painting 3x3 pond cell by cell, end) is ONE undo step", async () => {
    await clearArea();
    const before = await session();
    const beforeBlocks = structuredClone(before.blocks);

    await edit("paint/begin", {});
    await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets: [{ x: 1, y: 1 }] });
    await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets: [{ x: 2, y: 1 }] });
    await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets: [{ x: 1, y: 2 }] });
    await edit("paint/end", {});

    const after = await session();
    expect(after.canUndo).toBe(true);
    expectPond3x3(after.blocks, map.width);

    await edit("undo", {});
    const afterUndo1 = await session();
    expect(afterUndo1.blocks).toEqual(beforeBlocks);
    expect(afterUndo1.canUndo).toBe(false);

    await edit("undo", {});
    expect((await session()).blocks).toEqual(beforeBlocks);

    await edit("redo", {});
    expectPond3x3((await session()).blocks, map.width);
  }, 300_000);

  // --- Test 2: erase in middle of pond ---
  it("2. an erase in the middle of a 3x3+ pond that repairs neighbours is one undo step", async () => {
    await clearArea();
    const beforePond = await session();
    const beforePondBlocks = structuredClone(beforePond.blocks);

    await edit("paint/begin", {});
    const targets4x4 = [];
    for (let y = 1; y <= 4; y++) for (let x = 1; x <= 4; x++) targets4x4.push({ x, y });
    await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets: targets4x4 });
    await edit("paint/end", {});

    await edit("paint/begin", {});
    await edit("paint/apply", { tool: "terrain", brushId, mode: "erase", targets: [{ x: 2, y: 2 }] });
    await edit("paint/end", {});

    await edit("undo", {});
    const afterUndo1 = await session();
    expect(afterUndo1.blocks[2 * map.width + 2]!.metatileId).toBe(10);
    expect(afterUndo1.canUndo).toBe(true);

    await edit("undo", {});
    const afterUndo2 = await session();
    expect(afterUndo2.blocks).toEqual(beforePondBlocks);
    expect(afterUndo2.canUndo).toBe(false);
  }, 300_000);

  // --- Test 3: guard over repaired cells ---
  it("3. guard over repaired cells: map A stages appended block; brush with REPAIRED shape holding unsaved id used on map B -> 409 UNSAVED_BLOCK", async () => {
    let mapB: string | undefined;
    for (const m of project.maps) {
      if (m.name !== mapName && canonicalTilesetPath(project.tileset(m.tileset).metatilesPath) === tilesetFiles[0]) {
        mapB = m.name; break;
      }
    }
    if (!mapB) throw new Error("no second map sharing metatiles file");

    const sharedPath = tilesetFiles[0];
    const sharedAbs = resolve(root, sharedPath);
    const disk = readFileSync(sharedAbs);
    const appended = Buffer.concat([disk, NEW_METATILE]);
    writeFileSync(sharedAbs, appended);
    const newVisibleId = appended.length / 16 - 1; // GBC: file-local ids

    const repairBrush = buildBrush("gbc", tilesetFiles, undefined, blockCount);
    repairBrush.roles["7"] = { metatileId: newVisibleId };
    writeTerrainLibrary(root, [buildBrush("gbc", tilesetFiles, undefined, blockCount), repairBrush]);
    const repairBrushId = repairBrush.id;

    try {
      const goodBrush = readTerrainLibrary(root)[0]!;
      await postJson(base, `/api/edit/${mapB}/paint/begin`, {});
      await postJson(base, `/api/edit/${mapB}/paint/apply`, {
        tool: "terrain", brushId: goodBrush.id, mode: "paint", targets: [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }],
      });
      await postJson(base, `/api/edit/${mapB}/paint/end`, {});
      const beforeBlocks = (await session(mapB)).blocks;

      await postJson(base, `/api/edit/${mapB}/paint/begin`, {});
      const res = await postJson(base, `/api/edit/${mapB}/paint/apply`, {
        tool: "terrain", brushId: repairBrushId, mode: "paint", targets: [{ x: 0, y: 0 }],
      });
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body.code).toBe("UNSAVED_BLOCK");
      expect(body.error).toContain(mapName);

      const after = await session(mapB);
      expect(after.blocks).toEqual(beforeBlocks);

      await edit("paint/begin", {});
      const resA = await edit("paint/apply", { tool: "terrain", brushId: repairBrushId, mode: "paint", targets: [{ x: 0, y: 0 }] });
      expect(resA.status).toBe(200);
      await edit("paint/end", {});
    } finally {
      writeFileSync(sharedAbs, disk);
    }
  }, 300_000);

  // --- Test 4: events byte-identical ---
  it("4. events are byte-identical before and after a terrain stroke", async () => {
    await clearArea();
    const before = await session();
    const beforeEventsJson = JSON.stringify(before.events);

    await edit("paint/begin", {});
    await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets: [{ x: 1, y: 1 }] });
    await edit("paint/end", {});

    const after = await session();
    expect(JSON.stringify(after.events)).toBe(beforeEventsJson);
  }, 300_000);

  // --- Test 5: brush errors ---
  it("5a. incompatible brush (other tileset files) -> 409 kind:incompatible", async () => {
    await clearArea();
    const otherBrush = buildBrush("gbc", ["gfx/tilesets/other.png"], undefined, blockCount);
    writeTerrainLibrary(root, [readTerrainLibrary(root)[0]!, otherBrush]);
    const otherId = otherBrush.id;

    await edit("paint/begin", {});
    const res = await edit("paint/apply", { tool: "terrain", brushId: otherId, mode: "paint", targets: [{ x: 1, y: 1 }] });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.kind).toBe("incompatible");
    expect(body.error).toContain(otherId);
  }, 300_000);

  it("5b. unknown brush id -> 409 kind:missing", async () => {
    await clearArea();
    await edit("paint/begin", {});
    const res = await edit("paint/apply", { tool: "terrain", brushId: "no-such-brush", mode: "paint", targets: [{ x: 1, y: 1 }] });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.kind).toBe("missing");
    expect(body.error).toContain("no-such-brush");
  }, 300_000);

  it("5c. corrupt library file -> 409 kind:corrupt, file bytes unchanged", async () => {
    await clearArea();
    const libPath = join(root, TERRAIN_LIBRARY_PATH);
    const original = readFileSync(libPath);
    writeFileSync(libPath, "{ not valid json }");

    await edit("paint/begin", {});
    const res = await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets: [{ x: 1, y: 1 }] });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.kind).toBe("corrupt");
    expect(readFileSync(libPath)).toEqual(original);
    writeFileSync(libPath, original);
  }, 300_000);

  it("5d. invalid brush (erase block is a member) -> 409 kind:invalid", async () => {
    await clearArea();
    const badBrush = buildBrush("gbc", tilesetFiles, undefined, blockCount);
    badBrush.erase = { metatileId: 10 };
    writeTerrainLibrary(root, [badBrush]);
    const badId = badBrush.id;

    await edit("paint/begin", {});
    const res = await edit("paint/apply", { tool: "terrain", brushId: badId, mode: "paint", targets: [{ x: 1, y: 1 }] });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.kind).toBe("invalid");
    expect(body.error).toContain("erase block is also a terrain block");
  }, 300_000);

  it("5e. invalid brush (block id past effective count) -> 409 kind:invalid", async () => {
    await clearArea();
    const badBrush = buildBrush("gbc", tilesetFiles, undefined, blockCount);
    badBrush.roles["255"] = { metatileId: blockCount + 5 };
    writeTerrainLibrary(root, [badBrush]);
    const badId = badBrush.id;

    await edit("paint/begin", {});
    const res = await edit("paint/apply", { tool: "terrain", brushId: badId, mode: "paint", targets: [{ x: 1, y: 1 }] });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.kind).toBe("invalid");
    expect(body.error).toContain("past the tileset's");
  }, 300_000);

  // --- Test 6: brush edited between applies ---
  it("6. brush edited between two applies of one stroke: second apply uses NEW block", async () => {
    await clearArea();
    const brush1 = buildBrush("gbc", tilesetFiles, undefined, blockCount);
    writeTerrainLibrary(root, [brush1]);
    const bid = brush1.id;

    await edit("paint/begin", {});
    await edit("paint/apply", { tool: "terrain", brushId: bid, mode: "paint", targets: [{ x: 1, y: 1 }] });
    const afterFirst = await session();
    expect(afterFirst.blocks[1 * map.width + 1]!.metatileId).toBe(10);

    const brush2 = { ...brush1, roles: { ...brush1.roles, "255": { metatileId: 99 } } };
    writeTerrainLibrary(root, [brush2]);

    await edit("paint/apply", { tool: "terrain", brushId: bid, mode: "paint", targets: [{ x: 2, y: 1 }] });
    const afterSecond = await session();
    expect(afterSecond.blocks[1 * map.width + 2]!.metatileId).toBe(99);
    expect(afterSecond.blocks[1 * map.width + 1]!.metatileId).toBe(10);

    await edit("paint/end", {});
  }, 300_000);

  // --- Test 7: GBC writes block ids only (no extra keys) ---
  it("7. GBC: apply writes block ids only (every written block equals {metatileId} shape)", async () => {
    await clearArea();
    await edit("paint/begin", {});
    await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets: [{ x: 1, y: 1 }] });
    await edit("paint/end", {});

    const after = await session();
    const cell = after.blocks[1 * map.width + 1]!;
    expect(Object.keys(cell).sort()).toEqual(["metatileId"]);
    expect(cell.metatileId).toBe(10);
  }, 300_000);

  // --- Test 8: body validation ---
  it("8a. bad mode -> 400 naming the field", async () => {
    await clearArea();
    await edit("paint/begin", {});
    const res = await edit("paint/apply", { tool: "terrain", brushId, mode: "badmode", targets: [{ x: 1, y: 1 }] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("mode");
  }, 300_000);

  it("8b. missing brushId -> 400 naming the field", async () => {
    await clearArea();
    await edit("paint/begin", {});
    const res = await edit("paint/apply", { tool: "terrain", mode: "paint", targets: [{ x: 1, y: 1 }] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("brushId");
  }, 300_000);

  it("8c. non-integer target -> 400 naming the field", async () => {
    await clearArea();
    await edit("paint/begin", {});
    const res = await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets: [{ x: 1.5, y: 1 }] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("targets");
  }, 300_000);

  // --- Test 9: cross-check with core applyTerrain ---
  it("9. server result blocks equals applyTerrain(blocksBefore, w, h, brush, mode, targets).blocks for one stroke", async () => {
    await clearArea();
    const before = await session();
    const blocksBefore = before.blocks.map(b => ({ ...b }));

    const lib = readTerrainLibrary(root);
    const brush = lib.find(b => b.id === brushId)!;

    const targets = [];
    for (let y = 1; y <= 3; y++) for (let x = 1; x <= 3; x++) targets.push({ x, y });

    await edit("paint/begin", {});
    await edit("paint/apply", { tool: "terrain", brushId, mode: "paint", targets });
    await edit("paint/end", {});

    const after = await session();
    const coreResult = applyTerrain(blocksBefore, map.width, map.height, brush, "paint", targets);
    expect(after.blocks).toEqual(coreResult.blocks);
  }, 300_000);
});