import { copyGbaScriptBody } from "@pokemap/core/addEvent/gbaCopy";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, writeFileSync, rmSync, statSync, utimesSync, cpSync, mkdirSync, existsSync, mkdtempSync } from "node:fs";
import { dirname, join } from "node:path";
import { beforeAll, afterAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { tmpdir } from "node:os";
import { openProject } from "@pokemap/core/project";
import { parseTilesetPaths } from "@pokemap/core/load/tilesets";
import { createGbaAddEventRoutes } from "../src/addEventRoutes.js";
import * as eventOptions from "@pokemap/core/addEvent/gbaOptions";
import * as symbolBuilders from "@pokemap/core/defects/symbols";
import * as entryPointBuilders from "@pokemap/core/addEvent/entryPoints";
import * as entryPointSources from "@pokemap/core/addEvent/sources";
import { createProjectHandler } from "../src/index.js";
import * as sessions from "../src/editSessions.js";
import { SUBJECT_ROOT, hasProject } from "@pokemap/core/test/helpers/corpus.js";
import { copyGbaAddEventProject, removeGbaTemp } from "@pokemap/core/test/helpers/gbaTempProject.js";

describe.skipIf(!hasProject(SUBJECT_ROOT))("GBA add-event routes over a temporary project", () => {
  let root: string, server: Server, base: string;
  let sharedRoot: string, sharedServer: Server, sharedBase: string;
  let sharedStore: typeof store;
  let verifyCandidate: ((candidate: any) => void) | undefined;
  const diskTests = new Set([
    "external definition removal rename and addition refresh options and create without invalidation",
    "map options and create share one lazy entry-point index until discard",
    "save rebuilds the entry-point index and exposes a newly saved reference",
    "external map references refresh immediately and discard still invalidates the index",
    "two flags commit the exact accumulated bytes while preserving all other header lines",
    "commit rebuilds symbols after plan and refuses an unrelated-file collision without writes",
    "saving the header owner lets another map allocate a new flag",
    "plan rebuilds symbols and refuses a definition added after create",
    "discard refreshes project options free slots and symbols after a disk header edit",
    "event/create after a pending delete saves the new event last and a later move lands on the right original",
    "sign put after a pending background-event delete saves the sign last and a later bg move lands on the right original",
  ]);
  let store: ReturnType<typeof sessions.createEditSessionStore>;
  const factory = sessions.createEditSessionStore;
  const map = "Route101", other = "LittlerootTown";
  const header = () => `${root}/include/constants/flags.h`;
  const source = () => `${root}/data/maps/Route101/scripts.inc`;
  const mapFile = () => `${root}/data/maps/Route101/map.json`;
  const state = () => structuredClone(sessions.snapshotOf(store.open(map).session));
  const req = async (path: string, body?: unknown) => {
    const r = await fetch(base + path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  };
  const edit = (route: string, body?: unknown, name = map) => req(`/api/edit/${name}/${route}`, body);
  const npc = (label = "Route101_EventScript_PokemapObject1") => ({ kind: "object", objectType: "npc", x: 1, y: 1, fields: { sprite: "OBJ_EVENT_GFX_YOUNGSTER" },
    script: { mode: "new", label, text: "HELLO" } });
  const ball = (name: string) => ({ kind: "object", objectType: "itemball", x: 1, y: 1,
    fields: { item: "ITEM_POTION" }, flag: { mode: "new", name } });
  const create = async (form: unknown = npc()) => {
    const r = await edit("event/create", form); expect(r.status, JSON.stringify(r.body)).toBe(200); return r;
  };
  const start = async (hooks = {}) => {
    server = createServer(createProjectHandler(root, hooks).handle);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  beforeAll(async () => {
    sharedRoot = copyGbaAddEventProject().replace(/\\/g, "/"); root = sharedRoot;
    const copy = (part: string) => {
      mkdirSync(dirname(`${root}/${part}`), { recursive: true });
      cpSync(`${SUBJECT_ROOT}/${part}`, `${root}/${part}`, { recursive: true });
    };
    // Keep only the two maps, their block/border data, option headers, and the
    // tileset files the real tileInfo route loads. No unrelated layouts/art/src data.
    for (const part of ["data/layouts/layouts.json", "data/maps/map_groups.json", "data/maps/LittlerootTown",
      "include/fieldmap.h", "include/constants", "src/data/tilesets/headers.h", "src/data/tilesets/metatiles.h",
      "src/data/tilesets/graphics.h", "src/graphics.c"]) copy(part);
    if (existsSync(`${SUBJECT_ROOT}/porymap.project.cfg`)) copy("porymap.project.cfg");
    const project = openProject(root);
    const tilesets = parseTilesetPaths(readFileSync(project.paths.tilesetHeadersH, "utf8"),
      readFileSync(project.paths.tilesetMetatilesH, "utf8"),
      [readFileSync(project.paths.tilesetGraphicsH, "utf8"), readFileSync(project.paths.tilesetGraphicsC, "utf8")]);
    const copied = new Set<string>();
    for (const name of [map, other]) {
      const layout = project.layoutForMap(name);
      for (const part of [layout.blockdataFilepath, layout.borderFilepath]) if (!copied.has(part)) { copy(part); copied.add(part); }
      for (const symbol of [layout.primaryTileset, layout.secondaryTileset]) {
        const ts = tilesets.get(symbol)!;
        for (const part of [ts.metatilesBin, ts.attributesBin, ts.tilesPng, ...ts.palettes.map(p => p.replace(/\.gbapal$/, ".pal"))]) {
          if (!copied.has(part)) { copy(part); copied.add(part); }
        }
      }
    }
    // This data label is a read-only preview fixture for every test; create it
    // once before the shared server starts, never in a test body.
    writeFileSync(source(), readFileSync(source(), "utf8") + "\nItemBallData::\n\t.byte 1\n");
    writeFileSync(source(), readFileSync(source(), "utf8") + String.raw`
PreviewMultiText:
    .string "FI"
    .string "RST\n"
    .string "SECOND\l"
    .string "THIRD\p"
    .string "FOURTH\n"
    .string "FIFTH$"
`);
    vi.spyOn(sessions, "createEditSessionStore").mockImplementation(proj => { store = factory(proj); return store; });
    await start({ verifyCandidate: (candidate: any) => verifyCandidate?.(candidate) });
    sharedServer = server; sharedBase = base; sharedStore = store;
  }, 60_000);
  beforeEach(async ({ task }) => {
    verifyCandidate = undefined;
    if (diskTests.has(task.name)) {
      root = mkdtempSync(join(tmpdir(), "pokemap-gba-add-write-")).replace(/\\/g, "/");
      cpSync(sharedRoot, root, { recursive: true });
      await start();
    } else {
      root = sharedRoot; server = sharedServer; base = sharedBase; store = sharedStore;
      store.closeAll();
    }
  }, 15_000);
  afterEach(async () => {
    if (server !== sharedServer) {
      await new Promise<void>(resolve => server.close(() => resolve()));
      removeGbaTemp(root);
    }
    sharedStore?.closeAll();
    verifyCandidate = undefined;
  });
  afterAll(async () => {
    if (sharedServer) await new Promise<void>(resolve => sharedServer.close(() => resolve()));
    vi.restoreAllMocks(); if (sharedRoot) removeGbaTemp(sharedRoot);
  });
  it("map options and create share one lazy entry-point index until discard", async () => {
    const builds = vi.spyOn(entryPointBuilders, "buildEntryPointIndex");
    const reads = vi.spyOn(entryPointSources, "read");
    try {
      // Every cache test gets its own handler, so earlier tests cannot prime it.
      expect((await req("/api/event-options")).status).toBe(200);
      expect(builds).not.toHaveBeenCalled();
      expect((await req(`/api/event-options/${map}`)).status).toBe(200);
      reads.mockClear();
      expect((await req(`/api/event-options/${other}`)).status).toBe(200);
      expect(reads).not.toHaveBeenCalled();
      expect(builds).toHaveBeenCalledTimes(1);
      expect(builds).toHaveBeenLastCalledWith("gba", root);
      await create();
      expect(builds).toHaveBeenCalledTimes(1);
      expect((await edit("discard", {})).status).toBe(200);
      expect(builds).toHaveBeenCalledTimes(1);
      expect((await req(`/api/event-options/${map}`)).status).toBe(200);
      expect(builds).toHaveBeenCalledTimes(2);
    } finally { builds.mockRestore(); reads.mockRestore(); }
  }, 30_000);
  it("save rebuilds the entry-point index and exposes a newly saved reference", async () => {
    const label = "PokemapIndexSavedOnly";
    const definition = `${root}/data/maps/${other}/scripts.inc`;
    writeFileSync(definition, readFileSync(definition, "utf8") + `\n${label}::\n\tend\n`);
    const builds = vi.spyOn(entryPointBuilders, "buildEntryPointIndex");
    try {
      const before = await req(`/api/event-options/${other}`);
      expect(before.status).toBe(200); expect(before.body.entryPoints).not.toContain(label);
      const added = await edit("event/add", { kind: "bg", value: {
        type: "sign", x: 1, y: 1, elevation: 0, player_facing_dir: "BG_EVENT_PLAYER_FACING_ANY", script: label,
      } });
      expect(added.status, JSON.stringify(added.body)).toBe(200);
      // Query another map to exclude the edited map's local staged overlay.
      expect((await req(`/api/event-options/${other}`)).body.entryPoints).not.toContain(label);
      expect(builds).toHaveBeenCalledTimes(1);
      const plan = (await edit("plan")).body;
      expect(plan.refusals).toEqual([]);
      expect((await edit("commit", { fingerprint: plan.fingerprint })).status).toBe(200);
      expect(builds).toHaveBeenCalledTimes(1);
      const after = await req(`/api/event-options/${other}`);
      expect(after.status).toBe(200); expect(after.body.entryPoints).toContain(label);
      expect(builds).toHaveBeenCalledTimes(2);
      expect((await req(`/api/event-options/${map}`)).status).toBe(200);
      expect(builds).toHaveBeenCalledTimes(2);
    } finally { builds.mockRestore(); }
  }, 30_000);
  it("external map references refresh immediately and discard still invalidates the index", async () => {
    const label = "PokemapIndexDiscardOnly";
    const definition = `${root}/data/maps/${other}/scripts.inc`;
    writeFileSync(definition, readFileSync(definition, "utf8") + `\n${label}::\n\tend\n`);
    const builds = vi.spyOn(entryPointBuilders, "buildEntryPointIndex");
    try {
      const before = await req(`/api/event-options/${map}`);
      expect(before.status).toBe(200); expect(before.body.entryPoints).not.toContain(label);
      const path = `${root}/data/maps/${other}/map.json`;
      const timestamp = new Date(statSync(path).mtimeMs + 2000);
      const json = JSON.parse(readFileSync(path, "utf8"));
      json.bg_events ??= [];
      json.bg_events.push({ type: "sign", x: 1, y: 1, elevation: 0, player_facing_dir: "BG_EVENT_PLAYER_FACING_ANY", script: label });
      writeFileSync(path, JSON.stringify(json));
      utimesSync(path, timestamp, timestamp);
      expect((await req(`/api/event-options/${map}`)).body.entryPoints).toContain(label);
      expect(builds).toHaveBeenCalledTimes(1);
      expect((await edit("discard", {})).status).toBe(200);
      const after = await req(`/api/event-options/${map}`);
      expect(after.status).toBe(200); expect(after.body.entryPoints).toContain(label);
      expect(builds).toHaveBeenCalledTimes(2);
    } finally { builds.mockRestore(); }
  }, 30_000);
  it("external definition removal rename and addition refresh options and create without invalidation", async () => {
    const labels = ["PokemapIndexRemoved", "PokemapIndexOld", "PokemapIndexNew", "PokemapIndexAdded"];
    const refsPath = `${root}/data/maps/${other}/map.json`;
    const json = JSON.parse(readFileSync(refsPath, "utf8"));
    json.bg_events ??= [];
    for (const script of labels) json.bg_events.push({ type: "sign", x: 1, y: 1, elevation: 0, player_facing_dir: "BG_EVENT_PLAYER_FACING_ANY", script });
    const refsTimestamp = new Date(statSync(refsPath).mtimeMs + 2000);
    writeFileSync(refsPath, JSON.stringify(json)); utimesSync(refsPath, refsTimestamp, refsTimestamp);
    const dir = `${root}/data/maps/${other}`, extension = ".inc";
    const removed = `${dir}/pokemap_remove${extension}`, renamed = `${dir}/pokemap_rename${extension}`, added = `${dir}/pokemap_added${extension}`;
    let timestamp = Date.now() + 2000;
    const writeDefinition = (path: string, label: string) => {
      timestamp += 2000;
      writeFileSync(path, `${label}::\n\tend\n`);
      utimesSync(path, new Date(timestamp), new Date(timestamp));
    };
    const existing = (label: string) => ({ ...npc(), script: { mode: "existing", label } });
    const entries = async () => {
      const result = await req(`/api/event-options/${map}`);
      expect(result.status, JSON.stringify(result.body)).toBe(200);
      return result.body.entryPoints as string[];
    };
    writeDefinition(removed, labels[0]!); writeDefinition(renamed, labels[1]!);
    const before = await entries();
    expect(before).toContain(labels[0]); expect(before).toContain(labels[1]);
    expect(before).not.toContain(labels[2]); expect(before).not.toContain(labels[3]);
    rmSync(removed);
    // Create is the first use after the external edit, so it must refresh too.
    const removedCreate = await edit("event/create", existing(labels[0]!));
    expect(removedCreate.status).toBe(400); expect(removedCreate.body.code).toBe("BAD_OPTION");
    expect(await entries()).not.toContain(labels[0]);
    writeDefinition(renamed, labels[2]!);
    const renamedCreate = await edit("event/create", existing(labels[1]!));
    expect(renamedCreate.status).toBe(400); expect(renamedCreate.body.code).toBe("BAD_OPTION");
    const afterRename = await entries();
    expect(afterRename).not.toContain(labels[1]); expect(afterRename).toContain(labels[2]);
    writeDefinition(added, labels[3]!);
    const addedCreate = await edit("event/create", existing(labels[3]!));
    expect(addedCreate.status, JSON.stringify(addedCreate.body)).toBe(200);
    expect((await edit("undo", {})).status).toBe(200);
    const afterAdd = await entries();
    expect(afterAdd).toContain(labels[3]); expect(afterAdd).not.toContain(labels[0]);
  }, 30_000);
  it("create caches project scans and invalidation reloads them", () => {
    const index = vi.spyOn(symbolBuilders, "buildGbaSymbolIndex");
    const options = vi.spyOn(eventOptions, "loadGbaEventOptions");
    const slots = vi.spyOn(eventOptions, "freeGbaSlots");
    try {
      const project = openProject(root), isolatedStore = factory(project);
      const routes = createGbaAddEventRoutes(project, isolatedStore);
      routes.check(map); routes.freshCheck(map);
      expect(index).not.toHaveBeenCalled();
      routes.create(map, ball("FLAG_POKEMAP_CACHE_FIRST"));
      isolatedStore.open(map).stack.undo(isolatedStore.open(map).session);
      routes.create(other, ball("FLAG_POKEMAP_CACHE_SECOND"));
      expect(index).toHaveBeenCalledTimes(1); expect(options).toHaveBeenCalledTimes(1);
      expect(slots).toHaveBeenCalledTimes(1);
      routes.invalidate();
      isolatedStore.open(other).stack.undo(isolatedStore.open(other).session);
      routes.create(map, ball("FLAG_POKEMAP_CACHE_THIRD"));
      expect(index).toHaveBeenCalledTimes(2); expect(options).toHaveBeenCalledTimes(2);
      expect(slots).toHaveBeenCalledTimes(2);
    } finally { index.mockRestore(); options.mockRestore(); slots.mockRestore(); }
  });
  it("NPC create undo redo restores all metadata and undo-create reuses default 1", async () => {
    await create(); const first = state();
    expect(first.newNames).toContain("Route101_EventScript_PokemapObject1");
    await edit("undo", {}); expect(state().newNames).toEqual([]);
    expect((await edit("plan")).body.changes).toEqual([]);
    await edit("redo", {}); expect(state()).toEqual(first);
    await edit("undo", {}); await create(); expect(state()).toEqual(first);
  });
  it("two new flags accumulate exact header replacements and undo frees only the second slot", async () => {
    await create(ball("FLAG_POKEMAP_FIRST")); const first = state();
    await create(ball("FLAG_POKEMAP_SECOND")); const second = state();
    expect(second.scriptReplaces).toHaveLength(1);
    expect(second.scriptReplaces[0]!.after).toContain("FLAG_POKEMAP_FIRST");
    expect(second.scriptReplaces[0]!.after).toContain("FLAG_POKEMAP_SECOND");
    await edit("undo", {}); expect(state()).toEqual(first);
    await edit("redo", {}); expect(state()).toEqual(second);
    await edit("undo", {}); await edit("undo", {}); expect(state().scriptReplaces).toEqual([]);
  });
  it("two flags commit the exact accumulated bytes while preserving all other header lines", async () => {
    const before = readFileSync(header(), "utf8");
    await create(ball("FLAG_POKEMAP_FIRST")); await create(ball("FLAG_POKEMAP_SECOND"));
    const expected = state().scriptReplaces[0]!;
    expect(expected.before).toBe(before);
    const oldLines = before.split(/\r?\n/), newLines = expected.after.split(/\r?\n/);
    expect(newLines).toHaveLength(oldLines.length);
    const changed = oldLines.flatMap((line, i) => line === newLines[i] ? [] : [i]);
    expect(changed).toHaveLength(2);
    for (const i of changed) expect(newLines[i]!.replace(/FLAG_POKEMAP_(?:FIRST|SECOND)/, "SLOT")).toBe(oldLines[i]!.replace(/FLAG_UNUSED_\w+/, "SLOT"));
    const plan = (await edit("plan")).body; expect(plan.refusals).toEqual([]);
    expect((await edit("commit", { fingerprint: plan.fingerprint })).status).toBe(200);
    expect(readFileSync(header(), "utf8")).toBe(expected.after);
  }, 8_000);
  it("post-staging verifier sees complete candidate and failure preserves bytes and history", async () => {
    let seen = false;
    verifyCandidate = (candidate: any) => {
      seen = true; expect(candidate.newNames).toContain("Route101_EventScript_PokemapObject1");
      expect(candidate.map.objectEvents.at(-1).script).toBe("Route101_EventScript_PokemapObject1");
      expect(candidate.scriptAppends.at(-1).text).toContain("HELLO");
      throw new Error("injected verifier failure");
    };
    const before = state(), entry = store.open(map);
    const history = [entry.stack.canUndo(), entry.stack.canRedo(), entry.session.isDirty];
    const result = await edit("event/create", npc());
    expect(result.status).toBe(400); expect(result.body.error).toContain(map);
    expect(result.body.error).toContain("data/maps/Route101/scripts.inc"); expect(seen).toBe(true);
    expect(state()).toEqual(before);
    expect([entry.stack.canUndo(), entry.stack.canRedo(), entry.session.isDirty]).toEqual(history);
  });
  it("commit rebuilds symbols after plan and refuses an unrelated-file collision without writes", async () => {
    const original = [source(), mapFile(), header()].map(p => readFileSync(p, "utf8"));
    await create(); const plan = (await edit("plan")).body;
    expect(plan.refusals).toEqual([]);
    writeFileSync(`${root}/data/unrelated.inc`, "Route101_EventScript_PokemapObject1:\n");
    const result = await edit("commit", { fingerprint: plan.fingerprint });
    expect(result.status).toBe(400);
    expect(result.body.refusals.some((r: any) => r.code === "LABEL_TAKEN")).toBe(true);
    expect([source(), mapFile(), header()].map(p => readFileSync(p, "utf8"))).toEqual(original);
  }, 8_000);
  it("unsaved flag options belong only to the owning map and disappear after undo", async () => {
    await create(ball("FLAG_POKEMAP_FIRST"));
    expect((await req("/api/event-options")).body.flags).not.toContain("FLAG_POKEMAP_FIRST");
    expect((await req(`/api/event-options/${map}`)).body.stagedFlags).toContain("FLAG_POKEMAP_FIRST");
    await edit("undo", {});
    expect((await req("/api/event-options")).body.flags).not.toContain("FLAG_POKEMAP_FIRST");
    expect((await req(`/api/event-options/${map}`)).body.stagedFlags).not.toContain("FLAG_POKEMAP_FIRST");
  });
  it("other dirty sessions reserve names including staged text without newNames metadata", async () => {
    await create(npc("SharedPokemapScript"));
    const result = await edit("event/create", npc("SharedPokemapScript"), other);
    expect(result.status).toBe(400); expect(result.body.code).toBe("LABEL_TAKEN");
    store.open(map).session.newNames = [];
    const again = await edit("event/create", npc("SharedPokemapScript"), other);
    expect(again.status).toBe(400); expect(again.body.code).toBe("LABEL_TAKEN");
  });
  it("other sessions reserve new constants from staged replacement text without name metadata", async () => {
    await create(ball("FLAG_POKEMAP_FIRST")); store.open(map).session.newNames = [];
    const result = await edit("event/create", npc("FLAG_POKEMAP_FIRST"), other);
    expect(result.status).toBe(400); expect(result.body.code).toBe("LABEL_TAKEN");
    expect(result.body.error).toContain(other);
  });
  it.each([
    null, [], {}, { ...npc(), x: -1 }, { ...npc(), x: 0.5 }, { ...npc(), fields: { sprite: 42 } },
    { ...npc(), script: { mode: "copy", label: "Bad", from: "Missing", body: 42, texts: {} } },
  ])("malformed form is refused without publishing: %j", async form => {
    const before = state(), entry = store.open(map);
    const result = await edit("event/create", form);
    expect(result.status).toBe(400); expect(result.body.error).toContain(map);
    expect(state()).toEqual(before); expect(entry.stack.canUndo()).toBe(false);
  });
  it("a new flag header has one owner until undo while existing flags remain usable", async () => {
    await create(ball("FLAG_POKEMAP_FIRST"));
    const entry = store.open(other), before = structuredClone(sessions.snapshotOf(entry.session));
    const history = [entry.stack.canUndo(), entry.stack.canRedo(), entry.session.isDirty];
    const result = await edit("event/create", ball("FLAG_POKEMAP_SECOND"), other);
    expect(result.status).toBe(400); expect(result.body.code).toBe("NO_FLAG_SLOT");
    expect(result.body.error).toBe(`${other}: include/constants/flags.h: ${map} has an unsaved new constant in this file; save or undo it there first`);
    expect(sessions.snapshotOf(entry.session)).toEqual(before);
    expect([entry.stack.canUndo(), entry.stack.canRedo(), entry.session.isDirty]).toEqual(history);
    const flags = (await req("/api/event-options")).body.flags as string[];
    const existing = flags.find(name => name !== "FLAG_POKEMAP_FIRST" && !name.includes("UNUSED"))!;
    expect(existing).toBeDefined();
    const existingBall = { ...ball(existing), flag: { mode: "existing", name: existing } };
    const allowed = await edit("event/create", existingBall, other);
    expect(allowed.status, JSON.stringify(allowed.body)).toBe(200);
    await edit("undo", {});
    const released = await edit("event/create", ball("FLAG_POKEMAP_SECOND"), other);
    expect(released.status, JSON.stringify(released.body)).toBe(200);
  });
  it("new vars obey independent header ownership and release on undo", async () => {
    const coord = (name: string) => ({ kind: "coord", x: 1, y: 1, fields: {}, varName: { mode: "new", name },
      script: { mode: "existing", label: "Route101_EventScript_Youngster" } });
    expect((await edit("event/create", coord("VAR_POKEMAP_FIRST"))).status).toBe(200);
    const entry = store.open(other), before = structuredClone(sessions.snapshotOf(entry.session));
    const result = await edit("event/create", coord("VAR_POKEMAP_SECOND"), other);
    expect(result.status).toBe(400); expect(result.body.code).toBe("NO_VAR_SLOT");
    expect(result.body.error).toBe(`${other}: include/constants/vars.h: ${map} has an unsaved new constant in this file; save or undo it there first`);
    expect(sessions.snapshotOf(entry.session)).toEqual(before); expect(entry.stack.canUndo()).toBe(false);
    // vars.h ownership does not prevent another map owning flags.h.
    const independent = await edit("event/create", ball("FLAG_POKEMAP_INDEPENDENT"), other);
    expect(independent.status, JSON.stringify(independent.body)).toBe(200);
    await edit("undo", {});
    expect((await edit("event/create", coord("VAR_POKEMAP_SECOND"), other)).status).toBe(200);
  });
  it("saving the header owner lets another map allocate a new flag", async () => {
    await create(ball("FLAG_POKEMAP_FIRST"));
    const refused = await edit("event/create", ball("FLAG_POKEMAP_SECOND"), other);
    expect(refused.status).toBe(400); expect(refused.body.code).toBe("NO_FLAG_SLOT");
    const plan = (await edit("plan")).body; expect(plan.refusals).toEqual([]);
    expect((await edit("commit", { fingerprint: plan.fingerprint })).status).toBe(200);
    const released = await edit("event/create", ball("FLAG_POKEMAP_SECOND"), other);
    expect(released.status, JSON.stringify(released.body)).toBe(200);
    expect(store.open(other).session.scriptReplaces![0]!.before).toContain("FLAG_POKEMAP_FIRST");
  }, 8_000);
  it("map options and text previews read staged labels and one-way destination reports no return", async () => {
    await create();
    const options = await req(`/api/event-options/${map}?x=1&y=1&dest=${other}`);
    expect(options.status).toBe(200); expect(options.body.localScripts).toContain("Route101_EventScript_PokemapObject1");
    expect(options.body.entryPoints).toContain("Route101_EventScript_PokemapObject1");
    expect(options.body.returnsTo).toBe(false);
    expect(options.body.tileInfo).toMatchObject({ x: 1, y: 1, warpCapable: expect.any(Boolean) });
    const label = options.body.localTexts.find((s: string) => s.includes("Pokemap"));
    const text = await req(`/api/event-options/${map}/text?label=${label}`);
    expect(text.status).toBe(200); expect(text.body.text).toBe("HELLO");
    expect((await req(`/api/event-options/${map}/copy?label=Route101_EventScript_PokemapObject1`)).status).toBe(200);
    expect((await req(`/api/event-options/${map}/text?label=Route101_EventScript_PokemapObject1`)).body.code).toBe("COPY_NOT_SCRIPT");
  });
  it("copy preview refuses an itemball data label", async () => {
    const result = await req(`/api/event-options/${map}/copy?label=ItemBallData`);
    expect(result.status).toBe(400); expect(result.body.code).toBe("COPY_NOT_SCRIPT");
    expect(result.body.error).toContain(map); expect(result.body.error).toContain("data/maps/Route101/scripts.inc");
  });
  it("plan rebuilds symbols and refuses a definition added after create", async () => {
    const before = [source(), mapFile(), header()].map(path => readFileSync(path, "utf8"));
    await create();
    writeFileSync(`${root}/data/unrelated-plan.inc`, "Route101_EventScript_PokemapObject1:\n");
    const plan = await edit("plan"); expect(plan.status).toBe(200);
    expect(plan.body.refusals.some((r: any) => r.code === "LABEL_TAKEN")).toBe(true);
    expect(plan.body.fingerprint).toBeNull();
    expect([source(), mapFile(), header()].map(path => readFileSync(path, "utf8"))).toEqual(before);
  }, 8_000);
  it("discard refreshes project options free slots and symbols after a disk header edit", async () => {
    state();
    expect((await req("/api/event-options")).body.flags).not.toContain("FLAG_POKEMAP_EXTERNAL");
    // Prime free slots as well as the create-time symbol and options caches.
    await create(ball("FLAG_POKEMAP_PRIME")); await edit("undo", {});
    const original = readFileSync(header(), "utf8"), used = eventOptions.freeGbaSlots(root, "FLAG");
    const replacementSlot = "FLAG_UNUSED_POKEMAP_DISCARD"; expect(used.length).toBeGreaterThan(1);
    let changed = original;
    for (const [i, slot] of used.entries()) changed = changed.replace(new RegExp(`\\b${slot}\\b`, "g"), i === 0 ? replacementSlot : `FLAG_POKEMAP_EXTERNAL_${i}`);
    writeFileSync(header(), changed + "\n#define FLAG_POKEMAP_EXTERNAL 0x7FFF\n");
    await create(); await edit("discard", {});
    expect((await req("/api/event-options")).body.flags).toContain("FLAG_POKEMAP_EXTERNAL");
    const collision = await edit("event/create", npc("FLAG_POKEMAP_EXTERNAL"));
    expect(collision.status).toBe(400); expect(collision.body.code).toBe("LABEL_TAKEN");
    const next = await edit("event/create", ball("FLAG_POKEMAP_AFTER_DISCARD"));
    expect(next.status, JSON.stringify(next.body)).toBe(200);
    const replacement = store.open(map).session.scriptReplaces![0]!;
    expect(replacement.after).not.toMatch(new RegExp(`^#define[ \t]+${replacementSlot}\\b`, "m"));
    expect(replacement.after).toContain("FLAG_POKEMAP_AFTER_DISCARD");
  }, 8_000);
  it("text preview round-trips GBA fragments with line and paragraph controls", async () => {
    const preview = await req(`/api/event-options/${map}/text?label=PreviewMultiText`);
    expect(preview.status).toBe(200); expect(preview.body.text).toBe("FIRST\nSECOND\nTHIRD\n\nFOURTH\nFIFTH");
    const form = npc("PreviewRoundTrip"); form.script.text = preview.body.text;
    await create(form);
    const emitted = copyGbaScriptBody(store.open(map).session.scriptAppends!.at(-1)!.text, "PreviewRoundTrip").texts.PreviewRoundTrip_Text!;
    const structure = (raw: string) => [...raw.matchAll(/\.string\s+"([^"\r\n]*)"/g)].map(m => m[1]!).join("").replace(/\$$/, "").split("\\p").map(p => p.split(/\\[nl]/));
    const rawSource = readFileSync(source(), "utf8").split("PreviewMultiText:")[1]!;
    expect(structure(emitted)).toEqual(structure(rawSource));
    expect(structure(emitted)).toEqual([["FIRST", "SECOND", "THIRD"], ["FOURTH", "FIFTH"]]);
  });
  it("discard after create leaves all files byte-identical", async () => {
    const before = [source(), mapFile(), header()].map(p => readFileSync(p, "utf8"));
    await create(ball("FLAG_POKEMAP_FIRST")); await edit("discard", {});
    expect([source(), mapFile(), header()].map(p => readFileSync(p, "utf8"))).toEqual(before);
    expect((await req("/api/event-options")).body.flags).not.toContain("FLAG_POKEMAP_FIRST");
  });

  it("event/create after a pending delete saves the new event last and a later move lands on the right original", async () => {
    // Revert guarded: `appendIndex(candidate, form.kind)` at the insertOp in addEventRoutes.ts create() (~line 295).
    // With the raw current-space index the new event would be inserted before original 6 and the move would hit it.
    const original = JSON.parse(readFileSync(mapFile(), "utf8")).object_events as Array<Record<string, unknown>>;
    expect(original).toHaveLength(7);
    expect((await edit("event/delete", { kind: "object", index: 0 })).status).toBe(200);
    await create();
    // Current list: original 1..6, then the new event. Current 5 is original 6, the last ORIGINAL object.
    const moved = await edit("event/move", { kind: "object", index: 5, x: 3, y: 4 });
    expect(moved.status).toBe(200);
    expect(moved.body.map.objectEvents[5]).toMatchObject({ script: original[6]!.script, x: 3, y: 4 });
    expect(moved.body.map.objectEvents[6]).toMatchObject({ script: "Route101_EventScript_PokemapObject1", x: 1, y: 1 });
    const plan = (await edit("plan")).body; expect(plan.refusals).toEqual([]);
    expect((await edit("commit", { fingerprint: plan.fingerprint })).status).toBe(200);
    const written = JSON.parse(readFileSync(mapFile(), "utf8")).object_events as Array<Record<string, unknown>>;
    expect(written).toHaveLength(7);
    expect(written.slice(0, 5)).toEqual(original.slice(1, 6));
    expect(written[5]).toEqual({ ...original[6], x: 3, y: 4 });
    expect(written[6]).toMatchObject({ script: "Route101_EventScript_PokemapObject1", x: 1, y: 1 });
    expect(written.some(e => e.script === original[0]!.script && e.x === original[0]!.x && e.y === original[0]!.y)).toBe(false);
  }, 30_000);
  it("sign put after a pending background-event delete saves the sign last and a later bg move lands on the right original", async () => {
    // Revert guarded: `appendIndex(session, "bg")` at the sign add insertOp (index.ts, sign/put handler ~line 1430).
    // LittlerootTown has four bg events, so it can show a delete, an add and a move of a later original.
    const file = `${root}/data/maps/${other}/map.json`;
    const original = JSON.parse(readFileSync(file, "utf8")).bg_events as Array<Record<string, unknown>>;
    expect(original).toHaveLength(4);
    expect((await edit("event/delete", { kind: "bg", index: 0 }, other)).status).toBe(200);
    const put = await edit("sign/put", { x: 0, y: 0, mode: "free", text: "HELLO" }, other);
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    // Current list: original 1..3, then the new sign. Current 2 is original 3, the last ORIGINAL bg event.
    const moved = await edit("event/move", { kind: "bg", index: 2, x: 13, y: 9 }, other);
    expect(moved.status).toBe(200);
    expect(moved.body.map.bgEvents[2]).toMatchObject({ script: original[3]!.script, x: 13, y: 9 });
    expect(moved.body.map.bgEvents[3]).toMatchObject({ x: 0, y: 0 });
    const plan = (await edit("plan", undefined, other)).body; expect(plan.refusals).toEqual([]);
    expect((await edit("commit", { fingerprint: plan.fingerprint }, other)).status).toBe(200);
    const written = JSON.parse(readFileSync(file, "utf8")).bg_events as Array<Record<string, unknown>>;
    expect(written).toHaveLength(4);
    expect(written.slice(0, 2)).toEqual(original.slice(1, 3));
    expect(written[2]).toEqual({ ...original[3], x: 13, y: 9 });
    expect(written[3]).toMatchObject({ type: "sign", x: 0, y: 0, script: expect.stringMatching(/_EventScript_PokemapSign\d+$/) });
    expect(written.some(e => e.script === original[0]!.script)).toBe(false);
  }, 30_000);
  it.each(["FLAG", "VAR"] as const)("%s unused Existing names are refused before and after allocation", async kind => {
    const slots = eventOptions.freeGbaSlots(root, kind);
    expect(slots.length).toBeGreaterThan(0);
    const existing = kind === "FLAG"
      ? { ...npc(), flag: { mode: "existing", name: slots[0] }, script: { mode: "existing", label: "0x0" } }
      : { kind: "coord", x: 1, y: 1, fields: {}, varName: { mode: "existing", name: slots[0] }, script: { mode: "existing", label: "Route101_EventScript_Youngster" } };
    const refused = await edit("event/create", existing);
    expect(refused.status).toBe(400); expect(refused.body.code).toBe("BAD_OPTION");
    const allocated = kind === "FLAG" ? ball("FLAG_POKEMAP_UNUSED_REFUSAL")
      : { ...existing, varName: { mode: "new", name: "VAR_POKEMAP_UNUSED_REFUSAL" } };
    await create(allocated);
    const again = await edit("event/create", existing);
    expect(again.status).toBe(400); expect(again.body.code).toBe("BAD_OPTION");
  });
  for (const kind of ["FLAG", "VAR"] as const) {
    it.each(["events", "append", "replace"] as const)(`${kind} allocation skips another session's staged %s reference`, async sourceKind => {
      const slots = eventOptions.freeGbaSlots(root, kind);
      expect(slots.length).toBeGreaterThan(1);
      const s = store.open(other).session;
      if (sourceKind === "events") {
        s.map = structuredClone(s.map);
        if (kind === "FLAG") s.map.bgEvents = [...s.map.bgEvents, { type: "hidden_item", x: 1, y: 1, elevation: 0,
          item: "ITEM_POTION", flag: slots[0]! }];
        else s.map.coordEvents = [...s.map.coordEvents, { type: "trigger", x: 1, y: 1, elevation: 0,
          var: slots[0]!, var_value: "1", script: "Route101_EventScript_Youngster" }];
      } else {
        const path = `${root}/data/maps/${other}/scripts.inc`;
        const text = `\n\t${kind === "FLAG" ? "setflag" : "setvar"} ${slots[0]}${kind === "VAR" ? ", 1" : ""}\n`;
        if (sourceKind === "append") s.scriptAppends = [{ path, text }];
        else { const before = readFileSync(path, "utf8"); s.scriptReplaces = [{ path, before, after: before + text }]; }
      }
      const name = `${kind}_POKEMAP_CROSS_REFERENCE`;
      await create(kind === "FLAG" ? ball(name) : { kind: "coord", x: 1, y: 1, fields: {},
        varName: { mode: "new", name }, script: { mode: "existing", label: "Route101_EventScript_Youngster" } });
      const replacement = state().scriptReplaces.find(edit => edit.path.endsWith(kind === "FLAG" ? "/flags.h" : "/vars.h"))!;
      expect(replacement.after).toMatch(new RegExp(`^#define[ \\t]+${slots[0]}\\b`, "m"));
      expect(replacement.after).not.toMatch(new RegExp(`^#define[ \\t]+${slots[1]}\\b`, "m"));
      expect(replacement.after).toContain(name);
    });
    it(`${kind} unsaved Existing options belong only to their own session`, async () => {
      const name = `${kind}_POKEMAP_LOCAL_OPTIONS`;
      const form = kind === "FLAG" ? ball(name) : { kind: "coord", x: 1, y: 1, fields: {},
        varName: { mode: "new", name }, script: { mode: "existing", label: "Route101_EventScript_Youngster" } };
      await create(form);
      const key = kind === "FLAG" ? "flags" : "vars", stagedKey = kind === "FLAG" ? "stagedFlags" : "stagedVars";
      expect((await req("/api/event-options")).body[key]).not.toContain(name);
      expect((await req(`/api/event-options/${map}`)).body[stagedKey]).toContain(name);
      expect((await req(`/api/event-options/${other}`)).body[stagedKey]).not.toContain(name);
      const existing = kind === "FLAG" ? { ...npc(), flag: { mode: "existing", name }, script: { mode: "existing", label: "0x0" } }
        : { ...form, varName: { mode: "existing", name } };
      const before = structuredClone(sessions.snapshotOf(store.open(other).session));
      const refused = await edit("event/create", existing, other);
      expect(refused.status).toBe(400); expect(refused.body.code).toBe("BAD_OPTION");
      expect(sessions.snapshotOf(store.open(other).session)).toEqual(before);
      const own = await edit("event/create", existing);
      expect(own.status, JSON.stringify(own.body)).toBe(200);
    });
    it(`${kind} redo checks header ownership without consuming history`, async () => {
      const form = (name: string) => kind === "FLAG" ? ball(name) : { kind: "coord", x: 1, y: 1, fields: {},
        varName: { mode: "new", name }, script: { mode: "existing", label: "Route101_EventScript_Youngster" } };
      await create(form(`${kind}_POKEMAP_REDO_A`)); const applied = state();
      expect((await edit("undo", {})).status).toBe(200);
      const before = state();
      const b = await edit("event/create", form(`${kind}_POKEMAP_REDO_B`), other);
      expect(b.status, JSON.stringify(b.body)).toBe(200);
      const createRefusal = await edit("event/create", form(`${kind}_POKEMAP_REDO_C`));
      const redoRefusal = await edit("redo", {});
      expect(redoRefusal.status).toBe(400);
      expect(redoRefusal.body).toEqual(createRefusal.body);
      expect(redoRefusal.body.code).toBe(kind === "FLAG" ? "NO_FLAG_SLOT" : "NO_VAR_SLOT");
      expect(state()).toEqual(before);
      expect(store.open(map).stack.canRedo()).toBe(true); expect(store.open(map).stack.canUndo()).toBe(false);
      expect((await edit("undo", {}, other)).status).toBe(200);
      expect((await edit("redo", {})).status).toBe(200); expect(state()).toEqual(applied);
    });
  }

  // B4: a pending add owns the script edits its creation staged; deleting it drops them together.
  const scriptState = () => { const s = state(); return { appends: s.scriptAppends ?? [], replaces: s.scriptReplaces ?? [], names: s.newNames ?? [] }; };
  const lastObject = () => store.open(map).session.map.objectEvents.length - 1;
  const planPaths = async () => ((await edit("plan")).body.changes as { path: string }[]).map(c => c.path.replace(/\\/g, "/")).sort();
  const withFlag = (label: string, flag: string) => ({ ...npc(label), flag: { mode: "new", name: flag } });
  const changedLines = (before: string, after: string) => {
    const a = before.split(/\r?\n/), b = after.split(/\r?\n/);
    return b.flatMap((line, i) => line === a[i] ? [] : [line]);
  };
  const deleteLast = async () => {
    const r = await edit("event/delete", { kind: "object", index: lastObject() }); expect(r.status, JSON.stringify(r.body)).toBe(200);
  };
  it.each([
    ["an NPC with a new script and a new flag", () => withFlag("Route101_EventScript_B4Owned", "FLAG_POKEMAP_B4_OWNED"), () => [header(), mapFile(), source()]],
    ["an item ball with a new flag", () => ball("FLAG_POKEMAP_B4_OWNED"), () => [header(), mapFile(), source()]],
  ])("B4: deleting a pending %s removes its script and flag edits with it", async (_name, form, paths) => {
    const baseline = scriptState();
    await create(form());
    expect(scriptState()).not.toEqual(baseline);
    expect(await planPaths()).toEqual(paths().sort());
    await deleteLast();
    const plan = (await edit("plan")).body;
    expect(plan.refusals).toEqual([]); expect(plan.changes).toEqual([]);
    expect(scriptState()).toEqual(baseline);
    expect(state().insertOps).toEqual([]);
  });
  it("B4: with two pending adds, deleting the first leaves only the second's script and flag", async () => {
    const before = readFileSync(header(), "utf8");
    const first = withFlag("Route101_EventScript_B4First", "FLAG_POKEMAP_B4_FIRST");
    const second = withFlag("Route101_EventScript_B4Second", "FLAG_POKEMAP_B4_SECOND");
    const firstIndex = store.open(map).session.map.objectEvents.length;
    await create(first); await create(second);
    const r = await edit("event/delete", { kind: "object", index: firstIndex }); expect(r.status, JSON.stringify(r.body)).toBe(200);
    const s = scriptState();
    expect(s.appends).toHaveLength(1);
    expect(JSON.stringify(s.appends)).toContain("B4Second"); expect(JSON.stringify(s.appends)).not.toContain("B4First");
    expect(s.names).toContain("Route101_EventScript_B4Second");
    expect(JSON.stringify(s.names)).not.toContain("B4First"); expect(JSON.stringify(s.names)).not.toContain("B4_FIRST");
    expect(s.replaces).toHaveLength(1);
    expect(s.replaces[0]!.before).toBe(before);
    expect(changedLines(before, s.replaces[0]!.after).map(l => l.match(/FLAG_\w+/)![0])).toEqual(["FLAG_POKEMAP_B4_SECOND"]);
    const events = store.open(map).session.map.objectEvents;
    expect(events.at(-1)).toMatchObject({ script: "Route101_EventScript_B4Second" });
    expect(events.some(e => e.script === "Route101_EventScript_B4First")).toBe(false);
    const plan = (await edit("plan")).body; expect(plan.refusals).toEqual([]);
    expect(await planPaths()).toEqual([header(), mapFile(), source()].sort());
  });
  it("B4: undo of the delete restores the event with its script edits and redo drops them again", async () => {
    const baseline = scriptState();
    await create(withFlag("Route101_EventScript_B4Owned", "FLAG_POKEMAP_B4_OWNED"));
    const added = scriptState(), addedPlan = await planPaths();
    await deleteLast();
    expect(scriptState()).toEqual(baseline);
    expect((await edit("undo", {})).status).toBe(200);
    expect(scriptState()).toEqual(added); expect(await planPaths()).toEqual(addedPlan);
    expect(store.open(map).session.map.objectEvents.at(-1)).toMatchObject({ script: "Route101_EventScript_B4Owned" });
    expect((await edit("redo", {})).status).toBe(200);
    expect(scriptState()).toEqual(baseline); expect((await edit("plan")).body.changes).toEqual([]);
    expect((await edit("undo", {})).status).toBe(200);
    expect(scriptState()).toEqual(added);
  });
  it("B4: deleting an original on-disk event leaves the pending add's script state untouched", async () => {
    expect((await edit("event/delete", { kind: "object", index: 0 })).status).toBe(200);
    expect(scriptState()).toEqual({ appends: [], replaces: [], names: [] });
    await create(withFlag("Route101_EventScript_B4Owned", "FLAG_POKEMAP_B4_OWNED"));
    const added = scriptState();
    expect((await edit("event/delete", { kind: "object", index: 1 })).status).toBe(200);
    expect(scriptState()).toEqual(added);
    expect(store.open(map).session.map.objectEvents.at(-1)).toMatchObject({ script: "Route101_EventScript_B4Owned" });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Plan 19-6: new trainers through Add Event (preview, one atomic commit, ownership, undo/discard, options overlay).
// Own scaffolding: the shared project above does not copy src/data/trainers.h and trainer_parties.h.
// ---------------------------------------------------------------------------------------------------------------------
import { renameSync } from "node:fs";
import * as trainerSaves from "@pokemap/core/write/save";
import { addGbaTrainer, type AddGbaTrainerRequest } from "@pokemap/core/trainers/addGbaTrainer";
import { GBA_EXTRA_COPY, GBA_TRAINER_RELS, gbaAbs, gbaFiles, gbaRequest } from "@pokemap/core/test/helpers/trainerBuildFixtures.js";

describe.skipIf(!hasProject(SUBJECT_ROOT))("GBA new-trainer add-event routes over a temporary project", () => {
  let root: string, server: Server, base: string;
  let sharedRoot: string, sharedServer: Server, sharedBase: string;
  let sharedStore: typeof store;
  let store: ReturnType<typeof sessions.createEditSessionStore>;
  let request: AddGbaTrainerRequest;
  const factory = sessions.createEditSessionStore;
  const map = "Route101", other = "LittlerootTown";
  /** Titles whose test writes to disk: they get their own copy and server. */
  const diskTitles = new Set<string>();
  const diskIt = (title: string, fn: () => Promise<void>) => { diskTitles.add(title); it(title, fn, 60_000); };
  const abs = (rel: string) => gbaAbs(root, rel);
  const mapFile = () => `${root}/data/maps/Route101/map.json`;
  const source = () => `${root}/data/maps/Route101/scripts.inc`;
  const allFiles = () => [mapFile(), source(), ...GBA_TRAINER_RELS.map(abs)];
  const bytes = () => allFiles().map(p => readFileSync(p, "utf8"));
  const state = () => structuredClone(sessions.snapshotOf(store.open(map).session));
  const req = async (path: string, body?: unknown) => {
    const r = await fetch(base + path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  };
  const edit = (route: string, body?: unknown, name = map) => req(`/api/edit/${name}/${route}`, body);
  const second = (): AddGbaTrainerRequest => ({ ...request, constant: "TRAINER_POKEMAP_TEST_TWO", name: "NEWBIE2" });
  const form = (newTrainer: unknown = request, over: Record<string, unknown> = {}) => ({ kind: "object", objectType: "trainer", x: 1, y: 1,
    fields: { sprite: "OBJ_EVENT_GFX_YOUNGSTER", trainer: "TRAINER_RICK" },
    texts: { seen: { mode: "new", text: "Seen!" }, beaten: { mode: "new", text: "Beaten!" }, after: { mode: "new", text: "After!" } },
    ...(newTrainer === undefined ? {} : { newTrainer }), ...over });
  const create = async (body: unknown = form(), name = map) => {
    const r = await edit("event/create", body, name); expect(r.status, JSON.stringify(r.body)).toBe(200); return r;
  };
  /** The patcher on the pristine disk text: the oracle for what each trainer file must become. */
  const oracle = (r: AddGbaTrainerRequest = request) => {
    const result = addGbaTrainer(gbaFiles(root), r);
    if (!result.ok) throw new Error(`oracle refused: ${result.code}`);
    return result;
  };
  const planPaths = async () => ((await edit("plan")).body.changes as { path: string }[]).map(c => c.path.replace(/\\/g, "/")).sort();
  const isSubsequence = (small: string[], big: string[]) => { let i = 0; for (const line of big) if (i < small.length && small[i] === line) i++; return i === small.length; };
  const start = async () => {
    server = createServer(createProjectHandler(root, {}).handle);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  /** Real fs under writeFilesAtomically, logging each call and optionally failing the Nth rename, routed through commitSave's io hook. */
  const commitIo = (failOnRename?: number) => {
    const log: string[] = []; let renames = 0;
    const io = {
      existsSync, readFileSync: (p: string) => readFileSync(p),
      writeFileSync: (p: string, data: Buffer, options?: { flag?: string }) => { log.push(options?.flag === "wx" ? "temp" : "restore"); writeFileSync(p, data, options); },
      renameSync: (a: string, b: string) => { renames++; log.push("rename"); if (renames === failOnRename) throw new Error(`injected rename failure ${renames}`); renameSync(a, b); },
      unlinkSync: (p: string) => { log.push("unlink"); rmSync(p); },
    };
    const real = trainerSaves.commitSave;
    const spy = vi.spyOn(trainerSaves, "commitSave").mockImplementation((p, plan, prepared, _io, opts) => real(p, plan, prepared, io, opts));
    return { spy, log, renames: () => renames };
  };
  beforeAll(async () => {
    sharedRoot = copyGbaAddEventProject(GBA_EXTRA_COPY).replace(/\\/g, "/"); root = sharedRoot;
    const copy = (part: string) => {
      mkdirSync(dirname(`${root}/${part}`), { recursive: true });
      cpSync(`${SUBJECT_ROOT}/${part}`, `${root}/${part}`, { recursive: true });
    };
    for (const part of ["data/layouts/layouts.json", "data/maps/map_groups.json", "data/maps/LittlerootTown",
      "include/fieldmap.h", "include/constants", "src/data/tilesets/headers.h", "src/data/tilesets/metatiles.h",
      "src/data/tilesets/graphics.h", "src/graphics.c"]) copy(part);
    if (existsSync(`${SUBJECT_ROOT}/porymap.project.cfg`)) copy("porymap.project.cfg");
    const project = openProject(root);
    const tilesets = parseTilesetPaths(readFileSync(project.paths.tilesetHeadersH, "utf8"),
      readFileSync(project.paths.tilesetMetatilesH, "utf8"),
      [readFileSync(project.paths.tilesetGraphicsH, "utf8"), readFileSync(project.paths.tilesetGraphicsC, "utf8")]);
    const copied = new Set<string>();
    for (const name of [map, other]) {
      const layout = project.layoutForMap(name);
      for (const part of [layout.blockdataFilepath, layout.borderFilepath]) if (!copied.has(part)) { copy(part); copied.add(part); }
      for (const symbol of [layout.primaryTileset, layout.secondaryTileset]) {
        const ts = tilesets.get(symbol)!;
        for (const part of [ts.metatilesBin, ts.attributesBin, ts.tilesPng, ...ts.palettes.map(p => p.replace(/\.gbapal$/, ".pal"))]) {
          if (!copied.has(part)) { copy(part); copied.add(part); }
        }
      }
    }
    request = gbaRequest(gbaFiles(root));
    vi.spyOn(sessions, "createEditSessionStore").mockImplementation(proj => { store = factory(proj); return store; });
    await start();
    sharedServer = server; sharedBase = base; sharedStore = store;
  }, 60_000);
  beforeEach(async ({ task }) => {
    if (diskTitles.has(task.name)) {
      root = mkdtempSync(join(tmpdir(), "pokemap-gba-trainer-write-")).replace(/\\/g, "/");
      cpSync(sharedRoot, root, { recursive: true });
      await start();
    } else {
      root = sharedRoot; server = sharedServer; base = sharedBase; store = sharedStore;
      store.closeAll();
    }
  }, 30_000);
  afterEach(async () => {
    if (server !== sharedServer) {
      await new Promise<void>(resolve => server.close(() => resolve()));
      removeGbaTemp(root);
    }
    sharedStore?.closeAll();
    vi.restoreAllMocks();
    vi.spyOn(sessions, "createEditSessionStore").mockImplementation(proj => { store = factory(proj); return store; });
  });
  afterAll(async () => {
    if (sharedServer) await new Promise<void>(resolve => sharedServer.close(() => resolve()));
    vi.restoreAllMocks(); if (sharedRoot) removeGbaTemp(sharedRoot);
  });

  it("S1 preview: the plan lists the map file, scripts.inc and each of the three trainer files, and refuses nothing", async () => {
    await create();
    const plan = (await edit("plan")).body;
    expect(plan.refusals).toEqual([]); expect(plan.fingerprint).toEqual(expect.any(String));
    expect(await planPaths()).toEqual([mapFile(), source(), ...GBA_TRAINER_RELS.map(abs)].sort());
  });
  diskIt("S2 commit writes the trainer files exactly as the patcher computes them and keeps every other byte", async () => {
    const before = bytes(), expected = oracle();
    await create();
    const plan = (await edit("plan")).body; expect(plan.refusals).toEqual([]);
    const result = await edit("commit", { fingerprint: plan.fingerprint });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    for (const e of expected.edits) {
      const after = readFileSync(e.path, "utf8");
      expect(after, e.path).toBe(e.after);
      // Only the one TRAINERS_COUNT value may change in an existing line (N2).
      const norm = (t: string) => t.split(/\r?\n/).map(l => l.replace(/^(\s*#\s*define\s+TRAINERS_COUNT\s+)\d+/, "$1N"));
      expect(isSubsequence(norm(e.before), norm(after)), e.path).toBe(true);
    }
    expect(readFileSync(mapFile(), "utf8")).not.toBe(before[0]);
    expect(readFileSync(mapFile(), "utf8")).toContain("Route101_EventScript_PokemapObject1");
    expect(readFileSync(source(), "utf8")).toContain(`trainerbattle_single ${expected.define}, `);
    expect(store.has(map)).toBe(false);
  });
  diskIt("S3 commit reaches commitSave once and stages all five files before the first rename", async () => {
    await create();
    const plan = (await edit("plan")).body;
    const { spy, log, renames } = commitIo();
    const result = await edit("commit", { fingerprint: plan.fingerprint });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(renames()).toBe(5);
    expect(log.filter(l => l === "temp")).toHaveLength(5);
    expect(log.lastIndexOf("temp")).toBeLessThan(log.indexOf("rename"));
  });
  for (const failAt of [2, 5]) {
    diskIt(`S3 an injected rename failure on entry ${failAt} leaves all five files unchanged and the session still staged`, async () => {
      const before = bytes();
      await create(); const staged = state();
      const plan = (await edit("plan")).body;
      const { renames } = commitIo(failAt);
      const result = await edit("commit", { fingerprint: plan.fingerprint });
      expect(result.status).toBeGreaterThanOrEqual(400);
      expect(renames()).toBe(failAt);
      expect(bytes()).toEqual(before);
      expect(store.has(map)).toBe(true); expect(state()).toEqual(staged);
    });
  }
  for (const rel of GBA_TRAINER_RELS) {
    it(`S4 newTrainer on another map is refused NOT_OWNER while map A has a staged edit on ${rel}`, async () => {
      const path = abs(rel), text = readFileSync(path, "utf8");
      (store.open(map).session.scriptReplaces ??= []).push({ path, before: text, after: text + "\n// map A staged edit\n" });
      const entry = store.open(other), before = structuredClone(sessions.snapshotOf(entry.session));
      const history = [entry.stack.canUndo(), entry.stack.canRedo(), entry.session.isDirty];
      const result = await edit("event/create", form(), other);
      expect(result.status, JSON.stringify(result.body)).toBe(400); expect(result.body.code).toBe("NOT_OWNER");
      expect(result.body.error).toContain(map); expect(result.body.error).toContain(rel);
      expect(sessions.snapshotOf(entry.session)).toEqual(before);
      expect([entry.stack.canUndo(), entry.stack.canRedo(), entry.session.isDirty]).toEqual(history);
    });
  }
  it("S4 reading stays allowed while map A owns a trainer file: options load and map B can still stage a plain NPC", async () => {
    const path = abs(GBA_TRAINER_RELS[0]), text = readFileSync(path, "utf8");
    (store.open(map).session.scriptReplaces ??= []).push({ path, before: text, after: text + "\n// map A staged edit\n" });
    expect((await req(`/api/event-options/${other}`)).status).toBe(200);
    expect((await req("/api/event-options")).status).toBe(200);
    const npc = { kind: "object", objectType: "npc", x: 1, y: 1, fields: { sprite: "OBJ_EVENT_GFX_YOUNGSTER" }, script: { mode: "new", label: "LittlerootTown_EventScript_PokemapNpc", text: "HI" } };
    expect((await edit("event/create", npc, other)).status).toBe(200);
  });
  it("S5 ownership releases when map A undoes its new trainer, so map B can stage its own", async () => {
    await create();
    const refused = await edit("event/create", form(second()), other);
    expect(refused.status).toBe(400); expect(refused.body.code).toBe("NOT_OWNER");
    expect(refused.body.error).toContain(map);
    expect((await edit("undo", {})).status).toBe(200);
    await create(form(second()), other);
    expect(store.open(other).session.scriptReplaces!.map(e => e.path.replace(/\\/g, "/")).sort()).toEqual(GBA_TRAINER_RELS.map(abs).sort());
  });
  it("S5 redo of a trainer add is refused NOT_OWNER when map B staged a trainer meanwhile, without consuming history", async () => {
    await create(); const applied = state();
    expect((await edit("undo", {})).status).toBe(200); const before = state();
    await create(form(second()), other);
    const redoRefusal = await edit("redo", {});
    expect(redoRefusal.status, JSON.stringify(redoRefusal.body)).toBe(400); expect(redoRefusal.body.code).toBe("NOT_OWNER");
    expect(redoRefusal.body.error).toContain(other);
    expect(GBA_TRAINER_RELS.some(rel => redoRefusal.body.error.includes(rel))).toBe(true);
    expect(state()).toEqual(before);
    expect(store.open(map).stack.canRedo()).toBe(true); expect(store.open(map).stack.canUndo()).toBe(false);
    expect((await edit("undo", {}, other)).status).toBe(200);
    expect((await edit("redo", {})).status).toBe(200); expect(state()).toEqual(applied);
  });
  diskIt("S6 a trainer file changed on disk after the preview makes the commit fail without writing anything", async () => {
    await create();
    const plan = (await edit("plan")).body;
    const trainersPath = abs(GBA_TRAINER_RELS[1]);
    writeFileSync(trainersPath, readFileSync(trainersPath, "utf8") + "\n// changed behind the preview\n");
    const before = bytes();
    const result = await edit("commit", { fingerprint: plan.fingerprint });
    expect(result.status).toBeGreaterThanOrEqual(400);
    expect(bytes()).toEqual(before);
    expect(store.has(map)).toBe(true);
  });
  it("S7 undo restores the exact pre-create session, touches no file, and redo brings the trainer edits back", async () => {
    const files = bytes(), pre = state();
    await create(); const applied = state();
    expect(applied.scriptReplaces).toHaveLength(3);
    expect((await edit("undo", {})).status).toBe(200);
    expect(state()).toEqual(pre); expect(state().scriptReplaces ?? []).toEqual([]);
    expect((await edit("plan")).body.changes).toEqual([]);
    expect(bytes()).toEqual(files);
    expect((await edit("redo", {})).status).toBe(200); expect(state()).toEqual(applied);
    expect(bytes()).toEqual(files);
  });
  it("S8 discard leaves every file byte-identical and removes the staged trainer from the options", async () => {
    const files = bytes(), define = oracle().define;
    await create();
    expect(((await req("/api/event-options")).body.trainers as { id: string }[]).some(t => t.id === define)).toBe(true);
    expect((await edit("discard", {})).status).toBe(200);
    expect(bytes()).toEqual(files);
    expect(store.has(map)).toBe(false);
    expect(((await req("/api/event-options")).body.trainers as { id: string }[]).some(t => t.id === define)).toBe(false);
  });
  it("S9 a trainer staged in map A is listed exactly once in the project options and map B can place it as an existing trainer", async () => {
    const define = oracle().define;
    const listed = async () => ((await req("/api/event-options")).body.trainers as { id: string; label: string }[]).filter(t => t.id === define);
    const room = async () => (await req("/api/event-options")).body.trainerHeadroom as number;
    expect(await listed()).toEqual([]);
    const spare = await room(); expect(spare).toBeGreaterThan(0);
    await create();
    expect(await room()).toBe(spare - 1);
    expect(await listed()).toEqual([{ id: define, label: define, copyable: { reason: expect.stringContaining("unsaved") } }]);
    expect((await req(`/api/event-options/${other}`)).status).toBe(200);
    const placed = { kind: "object", objectType: "trainer", x: 1, y: 1, fields: { sprite: "OBJ_EVENT_GFX_YOUNGSTER", trainer: define },
      texts: form().texts };
    await create(placed, other);
    expect(store.open(other).session.scriptAppends!.map(a => a.text).join("\n")).toContain(`trainerbattle_single ${define}, `);
    expect((await edit("undo", {}, other)).status).toBe(200);
    expect((await edit("undo", {})).status).toBe(200);
    expect(await listed()).toEqual([]); expect(await room()).toBe(spare);
  });
  it("S9 the options trainers array keeps one reference until the staged set changes, and the base list loads once", async () => {
    const spy = vi.spyOn(eventOptions, "loadGbaEventOptions");
    try {
      const project = openProject(root), isolated = factory(project), routes = createGbaAddEventRoutes(project, isolated);
      const trainers = () => { let got: any; routes.handleOptions(new URL("http://127.0.0.1/api/event-options"), (_code, body) => { got = body; }); return got.trainers as { id: string }[]; };
      const count = (list: { id: string }[], id: string) => list.filter(t => t.id === id).length;
      const one = request.constant, two = second().constant;
      const base0 = trainers();
      expect(trainers()).toBe(base0);
      routes.create(map, form());
      const staged1 = trainers();
      expect(staged1).not.toBe(base0); expect(count(staged1, one)).toBe(1); expect(staged1).toHaveLength(base0.length + 1);
      expect(trainers()).toBe(staged1); expect(trainers()).toBe(staged1);
      routes.create(map, form(second()));
      const staged2 = trainers();
      expect(staged2).not.toBe(staged1); expect(count(staged2, one)).toBe(1); expect(count(staged2, two)).toBe(1);
      expect(trainers()).toBe(staged2);
      expect(spy).toHaveBeenCalledTimes(1);
      isolated.open(map).stack.undo(isolated.open(map).session); isolated.open(map).stack.undo(isolated.open(map).session);
      expect(trainers().map(t => t.id)).toEqual(base0.map(t => t.id));
      expect(spy).toHaveBeenCalledTimes(1);
    } finally { spy.mockRestore(); }
  });
  diskIt("S9 after the commit and the options invalidation the new trainer comes from the base list, still exactly once", async () => {
    const define = oracle().define;
    await create();
    const plan = (await edit("plan")).body;
    expect((await edit("commit", { fingerprint: plan.fingerprint })).status).toBe(200);
    expect(store.has(map)).toBe(false);
    const trainers = (await req("/api/event-options")).body.trainers as { id: string }[];
    expect(trainers.filter(t => t.id === define)).toHaveLength(1);
  });
  diskIt("S10 commit refuses a new trainer constant that an unrelated file defines after the preview, writing nothing", async () => {
    const define = oracle().define, before = bytes();
    await create();
    const plan = (await edit("plan")).body; expect(plan.refusals).toEqual([]);
    writeFileSync(`${root}/data/unrelated.inc`, `${define}:\n`);
    const result = await edit("commit", { fingerprint: plan.fingerprint });
    expect(result.status).toBe(400);
    expect(result.body.refusals.some((r: any) => r.code === "NAME_TAKEN" && r.name === define)).toBe(true);
    expect(bytes()).toEqual(before);
    expect(store.has(map)).toBe(true);
  });
  // F08 (N8): the request boundary checks every party value against the project's own lists, not only identifier syntax.
  const goodMember = { species: "SPECIES_RATTATA", lvl: 5, iv: 0 };
  const badValues: [string, Record<string, unknown>, string][] = [
    ["an unknown species", { ...goodMember, species: "SPECIES_DOES_NOT_EXIST" }, "SPECIES_DOES_NOT_EXIST"],
    ["SPECIES_NONE", { ...goodMember, species: "SPECIES_NONE" }, "SPECIES_NONE"],
    ["an unknown held item", { ...goodMember, heldItem: "ITEM_DOES_NOT_EXIST" }, "ITEM_DOES_NOT_EXIST"],
    ["an unknown move", { ...goodMember, moves: ["MOVE_TACKLE", "MOVE_DOES_NOT_EXIST", "MOVE_NONE", "MOVE_NONE"] }, "MOVE_DOES_NOT_EXIST"],
  ];
  it.each(badValues)("F08 a party with %s is refused BAD_PARTY naming the value, with no state change", async (_title, bad, value) => {
    const before = state(), entry = store.open(map);
    const result = await edit("event/create", form({ ...request, party: [bad] }));
    expect(result.status).toBe(400); expect(result.body.code).toBe("BAD_PARTY");
    expect(result.body.error).toContain(value);
    expect(state()).toEqual(before); expect(entry.stack.canUndo()).toBe(false); expect(entry.session.isDirty).toBe(false);
  });
  it("F13 a client-supplied partyName is ignored: the derived party array name is staged", async () => {
    const derived = oracle().partyName;
    await create(form({ ...request, partyName: "sParty_ClientChoice" }));
    const staged = (store.open(map).session.scriptReplaces ?? []).map(e => e.after).join("\n");
    expect(staged).toContain(derived);
    expect(staged).not.toContain("sParty_ClientChoice");
    await edit("undo", {});
    const second = await edit("event/create", form({ ...request, partyName: 5 }));
    expect(second.status, JSON.stringify(second.body)).toBe(200);
  });
  const member = { species: "SPECIES_RATTATA", lvl: 5, iv: 0 };
  const malformed: [string, () => unknown][] = [
    ["party is not an array", () => form({ ...request, party: "RATTATA" })],
    ["party member is not an object", () => form({ ...request, party: [7] })],
    ["party member value is an object", () => form({ ...request, party: [{ ...member, species: {} }] })],
    ["party moves hold a number", () => form({ ...request, party: [{ ...member, moves: [1, 2, 3, 4] }] })],
    ["from is a number", () => form({ ...request, from: 12 })],
    ["constant is missing", () => form({ from: request.from, name: request.name, party: request.party })],
    ["name is a number", () => form({ ...request, name: 5 })],
    ["newTrainer is null", () => form(null)],
    ["newTrainer is an array", () => form([])],
    ["newTrainer is on an npc", () => form(request, { objectType: "npc", script: { mode: "new", label: "Route101_EventScript_PokemapObject1", text: "HI" }, texts: undefined })],
    ["newTrainer is on an item ball", () => form(request, { objectType: "itemball", fields: { item: "ITEM_POTION" }, flag: { mode: "new", name: "FLAG_POKEMAP_BAD" }, texts: undefined })],
    ["newTrainer is on a warp", () => ({ kind: "warp", x: 1, y: 1, fields: { destMap: other, destWarp: "0" }, newTrainer: request })],
  ];
  it.each(malformed)("S11 a malformed newTrainer body is refused with 400 and no state change: %s", async (_title, make) => {
    const before = state(), entry = store.open(map);
    const result = await edit("event/create", make());
    expect(result.status).toBe(400); expect(result.body.error).toContain(map);
    expect(state()).toEqual(before); expect(entry.stack.canUndo()).toBe(false); expect(entry.session.isDirty).toBe(false);
  });
});
