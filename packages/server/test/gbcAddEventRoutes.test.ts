import { constCounter } from "@pokemap/core/gbc/load/constCounter";
import { copyGbcScriptBody } from "@pokemap/core/addEvent/gbcCopy";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, writeFileSync, rmSync, statSync, utimesSync, cpSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openGbcProject } from "@pokemap/core/gbc/project";
import { createGbcAddEventRoutes } from "../src/addEventRoutes.js";
import * as eventOptions from "@pokemap/core/addEvent/gbcOptions";
import * as symbolBuilders from "@pokemap/core/defects/symbols";
import * as entryPointBuilders from "@pokemap/core/addEvent/entryPoints";
import * as entryPointSources from "@pokemap/core/addEvent/sources";
import { beforeAll, afterAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { createGbcProjectHandler } from "../src/gbcRoutes.js";
import * as sessions from "../src/gbcEditSessions.js";
import { copyGbcSubjectToTemp, removeTemp, hasGbcProject, GBC_SUBJECT_ROOT } from "@pokemap/core/test/gbc/helpers/corpus.js";

describe.skipIf(!hasGbcProject(GBC_SUBJECT_ROOT))("GBC add-event routes over a temporary project", () => {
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
  ]);
  let store: ReturnType<typeof sessions.createGbcEditSessionStore>;
  const factory = sessions.createGbcEditSessionStore;
  const map = "Route29", other = "Route30";
  const header = () => `${root}/constants/event_flags.asm`;
  const source = () => `${root}/maps/Route29.asm`;
  const mapFile = () => `${root}/maps/Route29.asm`;
  const state = () => structuredClone(sessions.gbcSnapshotOf(store.open(map).session));
  const req = async (path: string, body?: unknown) => {
    const r = await fetch(base + path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  };
  const edit = (route: string, body?: unknown, name = map) => req(`/api/edit/${name}/${route}`, body);
  const npc = (label = "Route29PokemapObject1") => ({ kind: "object", objectType: "npc", x: 1, y: 1, fields: { sprite: "SPRITE_YOUNGSTER" },
    script: { mode: "new", label, text: "HELLO" } });
  const ball = (name: string) => ({ kind: "object", objectType: "itemball", x: 1, y: 1,
    fields: { item: "POTION" }, flag: { mode: "new", name } });
  const create = async (form: unknown = npc()) => {
    const r = await edit("event/create", form); expect(r.status, JSON.stringify(r.body)).toBe(200); return r;
  };
  const start = async (hooks = {}) => {
    server = createServer(createGbcProjectHandler(root, hooks).handle);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  beforeAll(async () => {
    sharedRoot = copyGbcSubjectToTemp().replace(/\\/g, "/"); root = sharedRoot;
    // This data label is a read-only preview fixture for every test; create it
    // once before the shared server starts, never in a test body.
    writeFileSync(source(), readFileSync(source(), "utf8") + "\nItemBallData:\n\titemball POTION\n");
    for (const ending of ["done", "prompt"]) writeFileSync(source(), readFileSync(source(), "utf8") + `
PreviewMulti${ending}Text:
    text "FIRST"
    line "SECOND"
    cont "THIRD"
    para "FOURTH"
    line "FIFTH"
    ${ending}
`);
    vi.spyOn(sessions, "createGbcEditSessionStore").mockImplementation(proj => { store = factory(proj); return store; });
    await start({ verifyCandidate: (candidate: any) => verifyCandidate?.(candidate) });
    sharedServer = server; sharedBase = base; sharedStore = store;
  }, 60_000);
  beforeEach(async ({ task }) => {
    verifyCandidate = undefined;
    if (diskTests.has(task.name)) {
      root = mkdtempSync(join(tmpdir(), "pokemap-gbc-add-write-")).replace(/\\/g, "/");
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
      removeTemp(root);
    }
    sharedStore?.closeAll();
    verifyCandidate = undefined;
  });
  afterAll(async () => {
    if (sharedServer) await new Promise<void>(resolve => sharedServer.close(() => resolve()));
    vi.restoreAllMocks(); if (sharedRoot) removeTemp(sharedRoot);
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
      expect(builds).toHaveBeenLastCalledWith("gbc", root);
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
    const definition = `${root}/home/pokemap_index.asm`;
    writeFileSync(definition, `${label}::\n\tend\n`);
    const builds = vi.spyOn(entryPointBuilders, "buildEntryPointIndex");
    try {
      const before = await req(`/api/event-options/${other}`);
      expect(before.status).toBe(200); expect(before.body.entryPoints).not.toContain(label);
      const added = await edit("event/add", { kind: "bg", args: ["1", "1", "BGEVENT_READ", label] });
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
    const definition = `${root}/home/pokemap_index.asm`;
    writeFileSync(definition, `${label}::\n\tend\n`);
    const builds = vi.spyOn(entryPointBuilders, "buildEntryPointIndex");
    try {
      const before = await req(`/api/event-options/${map}`);
      expect(before.status).toBe(200); expect(before.body.entryPoints).not.toContain(label);
      const path = `${root}/maps/${other}.asm`;
      const timestamp = new Date(statSync(path).mtimeMs + 2000);
      writeFileSync(path, readFileSync(path, "utf8") + `\n\tbg_event 1, 1, BGEVENT_READ, ${label}\n`);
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
    const refsPath = `${root}/maps/${other}.asm`;
    const refsTimestamp = new Date(statSync(refsPath).mtimeMs + 2000);
    writeFileSync(refsPath, readFileSync(refsPath, "utf8") + labels.map(label => `\n\tbg_event 1, 1, BGEVENT_READ, ${label}\n`).join(""));
    utimesSync(refsPath, refsTimestamp, refsTimestamp);
    const dir = `${root}/home`, extension = ".asm";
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
    const index = vi.spyOn(symbolBuilders, "buildGbcSymbolIndex");
    const options = vi.spyOn(eventOptions, "loadGbcEventOptions");
    try {
      const project = openGbcProject(root), isolatedStore = factory(project);
      const routes = createGbcAddEventRoutes(project, isolatedStore);
      routes.check(map); routes.freshCheck(map);
      expect(index).not.toHaveBeenCalled();
      routes.create(map, ball("EVENT_POKEMAP_CACHE_FIRST"));
      isolatedStore.open(map).stack.undo(isolatedStore.open(map).session);
      routes.create(other, ball("EVENT_POKEMAP_CACHE_SECOND"));
      expect(index).toHaveBeenCalledTimes(1); expect(options).toHaveBeenCalledTimes(1);
      routes.invalidate();
      isolatedStore.open(other).stack.undo(isolatedStore.open(other).session);
      routes.create(map, ball("EVENT_POKEMAP_CACHE_THIRD"));
      expect(index).toHaveBeenCalledTimes(2); expect(options).toHaveBeenCalledTimes(2);
    } finally { index.mockRestore(); options.mockRestore(); }
  });
  it("NPC create undo redo restores all metadata and undo-create reuses default 1", async () => {
    await create(); const first = state();
    expect(first.newNames).toContain("Route29PokemapObject1");
    await edit("undo", {}); expect(state().newNames).toEqual([]);
    expect((await edit("plan")).body.changes).toEqual([]);
    await edit("redo", {}); expect(state()).toEqual(first);
    await edit("undo", {}); await create(); expect(state()).toEqual(first);
  });
  it("two new flags accumulate exact header replacements and undo frees only the second slot", async () => {
    await create(ball("EVENT_POKEMAP_FIRST")); const first = state();
    await create(ball("EVENT_POKEMAP_SECOND")); const second = state();
    expect(second.constEdits).toHaveLength(1);
    expect(second.constEdits[0]!.after).toContain("EVENT_POKEMAP_FIRST");
    expect(second.constEdits[0]!.after).toContain("EVENT_POKEMAP_SECOND");
    await edit("undo", {}); expect(state()).toEqual(first);
    await edit("redo", {}); expect(state()).toEqual(second);
    await edit("undo", {}); await edit("undo", {}); expect(state().constEdits).toEqual([]);
  });
  it("two flags commit the exact accumulated bytes while preserving all other header lines", async () => {
    const before = readFileSync(header(), "utf8");
    await create(ball("EVENT_POKEMAP_FIRST")); await create(ball("EVENT_POKEMAP_SECOND"));
    const expected = state().constEdits[0]!;
    expect(expected.before).toBe(before);
    expect(expected.after.replace(/^[ \t]*const EVENT_POKEMAP_(?:FIRST|SECOND)[^\r\n]*\r?\n/gm, "")).toBe(before);
    const plan = (await edit("plan")).body; expect(plan.refusals).toEqual([]);
    expect((await edit("commit", { fingerprint: plan.fingerprint })).status).toBe(200);
    expect(readFileSync(header(), "utf8")).toBe(expected.after);
  }, 8_000);
  it("post-staging verifier sees complete candidate and failure preserves bytes and history", async () => {
    let seen = false;
    verifyCandidate = (candidate: any) => {
      seen = true; expect(candidate.newNames).toContain("Route29PokemapObject1");
      expect(candidate.events.objects.at(-1).script).toBe("Route29PokemapObject1");
      expect(candidate.eventsText).toContain("HELLO");
      throw new Error("injected verifier failure");
    };
    const before = state(), entry = store.open(map);
    const history = [entry.stack.canUndo(), entry.stack.canRedo(), entry.session.isDirty];
    const result = await edit("event/create", npc());
    expect(result.status).toBe(400); expect(result.body.error).toContain(map);
    expect(result.body.error).toContain("maps/Route29.asm"); expect(seen).toBe(true);
    expect(state()).toEqual(before);
    expect([entry.stack.canUndo(), entry.stack.canRedo(), entry.session.isDirty]).toEqual(history);
  });
  it("commit rebuilds symbols after plan and refuses an unrelated-file collision without writes", async () => {
    const original = [source(), mapFile(), header()].map(p => readFileSync(p, "utf8"));
    await create(); const plan = (await edit("plan")).body;
    expect(plan.refusals).toEqual([]);
    writeFileSync(`${root}/maps/Unrelated.asm`, "Route29PokemapObject1:\n");
    const result = await edit("commit", { fingerprint: plan.fingerprint });
    expect(result.status).toBe(400);
    expect(result.body.refusals.some((r: any) => r.code === "LABEL_TAKEN")).toBe(true);
    expect([source(), mapFile(), header()].map(p => readFileSync(p, "utf8"))).toEqual(original);
  }, 8_000);
  it("unsaved flag options belong only to the owning map and disappear after undo", async () => {
    await create(ball("EVENT_POKEMAP_FIRST"));
    expect((await req("/api/event-options")).body.flags).not.toContain("EVENT_POKEMAP_FIRST");
    expect((await req(`/api/event-options/${map}`)).body.stagedFlags).toContain("EVENT_POKEMAP_FIRST");
    await edit("undo", {});
    expect((await req("/api/event-options")).body.flags).not.toContain("EVENT_POKEMAP_FIRST");
    expect((await req(`/api/event-options/${map}`)).body.stagedFlags).not.toContain("EVENT_POKEMAP_FIRST");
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
    await create(ball("EVENT_POKEMAP_FIRST")); store.open(map).session.newNames = [];
    const result = await edit("event/create", npc("EVENT_POKEMAP_FIRST"), other);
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
    await create(ball("EVENT_POKEMAP_FIRST"));
    const entry = store.open(other), before = structuredClone(sessions.gbcSnapshotOf(entry.session));
    const history = [entry.stack.canUndo(), entry.stack.canRedo(), entry.session.isDirty];
    const result = await edit("event/create", ball("EVENT_POKEMAP_SECOND"), other);
    expect(result.status).toBe(400); expect(result.body.code).toBe("NO_FLAG_SLOT");
    expect(result.body.error).toBe(`${other}: constants/event_flags.asm: ${map} has an unsaved new constant in this file; save or undo it there first`);
    expect(sessions.gbcSnapshotOf(entry.session)).toEqual(before);
    expect([entry.stack.canUndo(), entry.stack.canRedo(), entry.session.isDirty]).toEqual(history);
    const flags = (await req("/api/event-options")).body.flags as string[];
    const existing = flags.find(name => name !== "EVENT_POKEMAP_FIRST" && !name.includes("UNUSED"))!;
    expect(existing).toBeDefined();
    const existingBall = { ...ball(existing), flag: { mode: "existing", name: existing } };
    const allowed = await edit("event/create", existingBall, other);
    expect(allowed.status, JSON.stringify(allowed.body)).toBe(200);
    await edit("undo", {});
    const released = await edit("event/create", ball("EVENT_POKEMAP_SECOND"), other);
    expect(released.status, JSON.stringify(released.body)).toBe(200);
  });
  it("saving the header owner lets another map allocate a new flag", async () => {
    await create(ball("EVENT_POKEMAP_FIRST"));
    const refused = await edit("event/create", ball("EVENT_POKEMAP_SECOND"), other);
    expect(refused.status).toBe(400); expect(refused.body.code).toBe("NO_FLAG_SLOT");
    const plan = (await edit("plan")).body; expect(plan.refusals).toEqual([]);
    expect((await edit("commit", { fingerprint: plan.fingerprint })).status).toBe(200);
    const released = await edit("event/create", ball("EVENT_POKEMAP_SECOND"), other);
    expect(released.status, JSON.stringify(released.body)).toBe(200);
    const a = constCounter(readFileSync(header(), "utf8")).find(c => c.name === "EVENT_POKEMAP_FIRST")!;
    const b = constCounter(store.open(other).session.constEdits![0]!.after).find(c => c.name === "EVENT_POKEMAP_SECOND")!;
    expect(a).toBeDefined(); expect(b).toBeDefined(); expect(b.value).not.toBe(a.value);
  }, 8_000);
  it("map options and text previews read staged labels and one-way destination reports no return", async () => {
    await create();
    const options = await req(`/api/event-options/${map}?x=1&y=1&dest=Route31`);
    expect(options.status).toBe(200); expect(options.body.localScripts).toContain("Route29PokemapObject1");
    expect(options.body.entryPoints).toContain("Route29PokemapObject1");
    expect(options.body.returnsTo).toBe(false);
    expect(options.body.tileInfo).toMatchObject({ x: 1, y: 1, warpCapable: expect.any(Boolean) });
    const label = options.body.localTexts.find((s: string) => s.includes("Pokemap"));
    const text = await req(`/api/event-options/${map}/text?label=${label}`);
    expect(text.status).toBe(200); expect(text.body.text).toBe("HELLO");
    expect((await req(`/api/event-options/${map}/copy?label=Route29PokemapObject1`)).status).toBe(200);
    expect((await req(`/api/event-options/${map}/text?label=Route29PokemapObject1`)).body.code).toBe("COPY_NOT_SCRIPT");
  });
  it("copy preview refuses an itemball data label", async () => {
    const result = await req(`/api/event-options/${map}/copy?label=ItemBallData`);
    expect(result.status).toBe(400); expect(result.body.code).toBe("COPY_NOT_SCRIPT");
    expect(result.body.error).toContain(map); expect(result.body.error).toContain("maps/Route29.asm");
  });
  it("plan rebuilds symbols and refuses a definition added after create", async () => {
    const before = [source(), mapFile(), header()].map(path => readFileSync(path, "utf8"));
    await create();
    writeFileSync(`${root}/maps/UnrelatedPlan.asm`, "Route29PokemapObject1:\n");
    const plan = await edit("plan"); expect(plan.status).toBe(200);
    expect(plan.body.refusals.some((r: any) => r.code === "LABEL_TAKEN")).toBe(true);
    expect(plan.body.fingerprint).toBeNull();
    expect([source(), mapFile(), header()].map(path => readFileSync(path, "utf8"))).toEqual(before);
  }, 8_000);
  it("discard refreshes project options free slots and symbols after a disk header edit", async () => {
    state();
    expect((await req("/api/event-options")).body.flags).not.toContain("EVENT_POKEMAP_EXTERNAL");
    // Prime free slots as well as the create-time symbol and options caches.
    await create(ball("EVENT_POKEMAP_PRIME")); await edit("undo", {});
    const before = readFileSync(header(), "utf8"), last = constCounter(before).filter(c => c.name.startsWith("EVENT_")).at(-1)!;
    const lines = before.split(/\r?\n/); lines.splice(last.line + 1, 0, "\tconst EVENT_POKEMAP_EXTERNAL");
    writeFileSync(header(), lines.join(before.includes("\r\n") ? "\r\n" : "\n"));
    await create(); await edit("discard", {});
    expect((await req("/api/event-options")).body.flags).toContain("EVENT_POKEMAP_EXTERNAL");
    const collision = await edit("event/create", npc("EVENT_POKEMAP_EXTERNAL"));
    expect(collision.status).toBe(400); expect(collision.body.code).toBe("LABEL_TAKEN");

  }, 8_000);
  it.each(["done", "prompt"])("text preview round-trips GBC line cont and para structure ending in %s", async ending => {
    const label = `PreviewMulti${ending}Text`;
    const preview = await req(`/api/event-options/${map}/text?label=${label}`);
    expect(preview.status).toBe(200); expect(preview.body.text).toBe("FIRST\nSECOND\nTHIRD\n\nFOURTH\nFIFTH");
    const form = npc("PreviewRoundTrip"); form.script.text = preview.body.text;
    await create(form);
    const emitted = copyGbcScriptBody(store.open(map).session.eventsText, "PreviewRoundTrip").texts.PreviewRoundTripText!;
    const rawSource = readFileSync(source(), "utf8").split(`${label}:`)[1]!.split(/\r?\n\s*(?:done|prompt)\s*(?:\r?\n|$)/)[0]!;
    const structure = (raw: string) => raw.split(/\r?\n/).filter(line => /^\s*(?:text|line|cont|para)\s/.test(line)).map(line => line.trim());
    expect(structure(emitted)).toEqual(structure(rawSource));
    expect(structure(emitted)).toEqual(['text "FIRST"', 'line "SECOND"', 'cont "THIRD"', 'para "FOURTH"', 'line "FIFTH"']);
  });
  it("discard after create leaves all files byte-identical", async () => {
    const before = [source(), mapFile(), header()].map(p => readFileSync(p, "utf8"));
    await create(ball("EVENT_POKEMAP_FIRST")); await edit("discard", {});
    expect([source(), mapFile(), header()].map(p => readFileSync(p, "utf8"))).toEqual(before);
    expect((await req("/api/event-options")).body.flags).not.toContain("EVENT_POKEMAP_FIRST");
  });

  it("unsaved Existing flags belong only to their own session", async () => {
    const name = "EVENT_POKEMAP_LOCAL_OPTIONS";
    await create(ball(name));
    expect((await req("/api/event-options")).body.flags).not.toContain(name);
    expect((await req(`/api/event-options/${map}`)).body.stagedFlags).toContain(name);
    expect((await req(`/api/event-options/${other}`)).body.stagedFlags).not.toContain(name);
    const existing = { ...npc(), flag: { mode: "existing", name }, script: { mode: "existing", label: "ObjectEvent" } };
    const before = structuredClone(sessions.gbcSnapshotOf(store.open(other).session));
    const refused = await edit("event/create", existing, other);
    expect(refused.status).toBe(400); expect(refused.body.code).toBe("BAD_OPTION");
    expect(sessions.gbcSnapshotOf(store.open(other).session)).toEqual(before);
    const own = await edit("event/create", existing);
    expect(own.status, JSON.stringify(own.body)).toBe(200);
  });
  it("redo checks header ownership without consuming history", async () => {
    await create(ball("EVENT_POKEMAP_REDO_A")); const applied = state();
    expect((await edit("undo", {})).status).toBe(200); const before = state();
    const b = await edit("event/create", ball("EVENT_POKEMAP_REDO_B"), other);
    expect(b.status, JSON.stringify(b.body)).toBe(200);
    const createRefusal = await edit("event/create", ball("EVENT_POKEMAP_REDO_C"));
    const redoRefusal = await edit("redo", {});
    expect(redoRefusal.status).toBe(400); expect(redoRefusal.body).toEqual(createRefusal.body);
    expect(redoRefusal.body.code).toBe("NO_FLAG_SLOT"); expect(state()).toEqual(before);
    expect(store.open(map).stack.canRedo()).toBe(true); expect(store.open(map).stack.canUndo()).toBe(false);
    expect((await edit("undo", {}, other)).status).toBe(200);
    expect((await edit("redo", {})).status).toBe(200); expect(state()).toEqual(applied);
  });
  it("warp create refuses an index beyond the staged destination warp count", async () => {
    const target = store.open(other).session;
    const originalCount = target.events.warps.length;
    const staged = await edit("event/add", { kind: "warp", args: ["1", "1", target.map.constName, "-1"] }, other);
    expect(staged.status, JSON.stringify(staged.body)).toBe(200);
    const count = target.events.warps.length;
    expect(count).toBe(originalCount + 1);
    const allowed = await edit("event/create", { kind: "warp", x: 1, y: 1, fields: { destMap: target.map.constName, destWarp: String(count) } });
    expect(allowed.status, JSON.stringify(allowed.body)).toBe(200);
    expect((await edit("undo", {})).status).toBe(200);
    const before = state();
    const result = await edit("event/create", { kind: "warp", x: 1, y: 1, fields: { destMap: target.map.constName, destWarp: String(count + 1) } });
    expect(result.status).toBe(400); expect(result.body.code).toBe("BAD_OPTION");
    expect(result.body.error).toContain(target.map.constName); expect(state()).toEqual(before);
  });

  // B4: a pending add owns the script blocks, names and constants its creation staged; delete drops them together.
  const owned = () => { const s = state(); return { text: s.eventsText, consts: s.constEdits, names: s.newNames }; };
  const withFlag = (label: string, flag: string) => ({ ...npc(label), flag: { mode: "new", name: flag } });
  const deleteObject = async (script: string) => {
    const index = store.open(map).session.events.objects.findIndex(o => o.script === script);
    expect(index, script).toBeGreaterThanOrEqual(0);
    const r = await edit("event/delete", { kind: "object", index }); expect(r.status, JSON.stringify(r.body)).toBe(200);
  };
  it("B4: deleting a pending NPC with a new script and a new flag restores text, constants and names", async () => {
    const baseline = owned();
    await create(withFlag("Route29B4Owned", "EVENT_POKEMAP_B4_OWNED"));
    expect(owned()).not.toEqual(baseline);
    await deleteObject("Route29B4Owned");
    expect(owned()).toEqual(baseline);
    expect((await edit("plan")).body.changes).toEqual([]);
  });
  it("B4: with two pending adds, deleting the first leaves only the second's script, flag and names", async () => {
    await create(withFlag("Route29B4First", "EVENT_POKEMAP_B4_FIRST"));
    const afterFirst = owned();
    await create(withFlag("Route29B4Second", "EVENT_POKEMAP_B4_SECOND"));
    await deleteObject("Route29B4First");
    const s = owned();
    expect(s.text).toContain("Route29B4Second"); expect(s.text).not.toContain("Route29B4First");
    expect(s.names).toContain("Route29B4Second");
    expect(JSON.stringify(s.names)).not.toContain("B4First"); expect(JSON.stringify(s.names)).not.toContain("B4_FIRST");
    expect(s.consts).toHaveLength(1);
    expect(s.consts[0]!.after).toContain("EVENT_POKEMAP_B4_SECOND"); expect(s.consts[0]!.after).not.toContain("EVENT_POKEMAP_B4_FIRST");
    expect(s.consts[0]!.after).not.toBe(s.consts[0]!.before);
    expect(s.text).not.toBe(afterFirst.text);
    expect(store.open(map).session.events.objects.some(o => o.script === "Route29B4First")).toBe(false);
    const plan = (await edit("plan")).body; expect(plan.refusals).toEqual([]);
  });
  it("B4: two pending NPCs sharing an existing script label are told apart by their event flag", async () => {
    const options = await req(`/api/event-options/${map}`);
    expect(options.status, JSON.stringify(options.body)).toBe(200);
    const label = (options.body.entryPoints as string[])[0]!;
    expect(label).toBeTruthy();
    const [flag1, flag2] = ["EVENT_POKEMAP_B4_SHARED_ONE", "EVENT_POKEMAP_B4_SHARED_TWO"];
    const shared = (flag: string) => ({ ...npc(), script: { mode: "existing", label }, flag: { mode: "new", name: flag } });
    await create(shared(flag1!)); await create(shared(flag2!));
    const before = owned();
    expect(JSON.stringify(before.consts)).toContain(flag1); expect(JSON.stringify(before.consts)).toContain(flag2);
    expect(before.names).toContain(flag1); expect(before.names).toContain(flag2);
    // Delete the SECOND add: a lookup that ignored the flag would pick the first record.
    const index = store.open(map).session.events.objects.findIndex(o => o.eventFlag === flag2);
    expect(index).toBeGreaterThanOrEqual(0);
    const r = await edit("event/delete", { kind: "object", index }); expect(r.status, JSON.stringify(r.body)).toBe(200);
    const objects = store.open(map).session.events.objects;
    expect(objects.some(o => o.eventFlag === flag2)).toBe(false);
    expect(objects.some(o => o.eventFlag === flag1 && o.script === label)).toBe(true);
    const s = owned();
    expect(JSON.stringify(s.consts)).toContain(`const ${flag1}`); expect(JSON.stringify(s.consts)).not.toContain(flag2);
    expect(s.names).toContain(flag1); expect(s.names).not.toContain(flag2);
  });
  it("B4: a second pending event on the same new script never takes that script's blocks with it", async () => {
    await create(npc("Route29B4Dup"));
    const before = owned();
    expect(before.text).toContain("Route29B4Dup:");
    await create({ ...npc(), script: { mode: "existing", label: "Route29B4Dup" } });
    const added = owned();
    const index = store.open(map).session.events.objects.length - 1;
    expect((await edit("event/delete", { kind: "object", index })).status).toBe(200);
    expect(owned().text).toContain("Route29B4Dup:");
    expect(owned().names).toEqual(expect.arrayContaining(before.names));
    expect(store.open(map).session.events.objects.some(o => o.script === "Route29B4Dup")).toBe(true);
    expect(added.names.length).toBeGreaterThan(before.names.length);
  });
  it("B4: undo of the delete restores the event with its script edits and redo drops them again", async () => {
    const baseline = owned();
    await create(withFlag("Route29B4Owned", "EVENT_POKEMAP_B4_OWNED"));
    const added = owned();
    await deleteObject("Route29B4Owned");
    expect(owned()).toEqual(baseline);
    expect((await edit("undo", {})).status).toBe(200);
    expect(owned()).toEqual(added);
    expect(store.open(map).session.events.objects.some(o => o.script === "Route29B4Owned")).toBe(true);
    expect((await edit("redo", {})).status).toBe(200);
    expect(owned()).toEqual(baseline); expect((await edit("plan")).body.changes).toEqual([]);
    expect((await edit("undo", {})).status).toBe(200);
    expect(owned()).toEqual(added);
  });
  it("B4: deleting an original on-disk event leaves the pending add's script state untouched", async () => {
    await create(withFlag("Route29B4Owned", "EVENT_POKEMAP_B4_OWNED"));
    const added = owned();
    expect(store.open(map).session.events.warps.length).toBeGreaterThan(0);
    expect((await edit("event/delete", { kind: "warp", index: 0 })).status).toBe(200);
    expect(store.open(map).session.events.objects.some(o => o.script === "Route29B4Owned")).toBe(true);
    expect(owned().consts).toEqual(added.consts); expect(owned().names).toEqual(added.names);
    expect(owned().text).toContain("Route29B4Owned");
    expect(owned().text).not.toMatch(/^\s*warp_event/m);
    expect((await edit("plan")).body.changes.some((c: { path: string }) => c.path.endsWith("Route29.asm"))).toBe(true);
  });
  it("B4: deleting an original coord with no owner records still removes its line from the staged text", async () => {
    expect(store.open(map).session.events.coords.length).toBeGreaterThan(0);
    expect((await edit("event/delete", { kind: "coord", index: 0 })).status).toBe(200);
    expect(owned().text).not.toMatch(/^\s*coord_event\s+53,\s*8,/m);
    expect(store.open(map).session.events.coords.some(c => c.script === "Route29Tutorial1")).toBe(false);
    expect((await edit("plan")).body.changes.some((c: { path: string }) => c.path.endsWith("Route29.asm"))).toBe(true);
  });

});

// ---------------------------------------------------------------------------------------------------------------------
// Plan 19-6: new trainers through Add Event (preview, one atomic commit, ownership, undo/discard, options overlay).
// ---------------------------------------------------------------------------------------------------------------------
import { existsSync, renameSync } from "node:fs";
import * as trainerSaves from "@pokemap/core/gbc/write/save";
import { addGbcTrainer, type AddGbcTrainerRequest } from "@pokemap/core/trainers/addGbcTrainer";
import { GBC_TRAINER_RELS, gbcFiles, gbcRequest } from "@pokemap/core/test/helpers/trainerBuildFixtures.js";

describe.skipIf(!hasGbcProject(GBC_SUBJECT_ROOT))("GBC new-trainer add-event routes over a temporary project", () => {
  let root: string, server: Server, base: string;
  let sharedRoot: string, sharedServer: Server, sharedBase: string;
  let sharedStore: typeof store;
  let store: ReturnType<typeof sessions.createGbcEditSessionStore>;
  let request: AddGbcTrainerRequest;
  const factory = sessions.createGbcEditSessionStore;
  const map = "Route29", other = "Route30";
  /** Titles whose test writes to disk: they get their own copy and server. */
  const diskTitles = new Set<string>();
  const diskIt = (title: string, fn: () => Promise<void>) => { diskTitles.add(title); it(title, fn, 60_000); };
  const abs = (rel: string) => `${root}/${rel}`;
  const mapFile = () => `${root}/maps/Route29.asm`;
  const allFiles = () => [mapFile(), ...GBC_TRAINER_RELS.map(abs)];
  const bytes = () => allFiles().map(p => readFileSync(p, "utf8"));
  const state = () => structuredClone(sessions.gbcSnapshotOf(store.open(map).session));
  const req = async (path: string, body?: unknown) => {
    const r = await fetch(base + path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  };
  const edit = (route: string, body?: unknown, name = map) => req(`/api/edit/${name}/${route}`, body);
  const second = (): AddGbcTrainerRequest => ({ ...request, constant: "POKEMAP_TEST_TRAINER_TWO", name: "NEWBIE2" });
  const form = (newTrainer: unknown = request, over: Record<string, unknown> = {}) => ({ kind: "object", objectType: "trainer", x: 1, y: 1,
    fields: { sprite: "SPRITE_YOUNGSTER", trainer: "YOUNGSTER,JOEY1" }, flag: { mode: "existing", name: "EVENT_BEAT_YOUNGSTER_JOEY" },
    texts: { seen: { mode: "new", text: "Seen!" }, beaten: { mode: "new", text: "Beaten!" }, after: { mode: "new", text: "After!" } },
    ...(newTrainer === undefined ? {} : { newTrainer }), ...over });
  const create = async (body: unknown = form(), name = map) => {
    const r = await edit("event/create", body, name); expect(r.status, JSON.stringify(r.body)).toBe(200); return r;
  };
  /** The patcher on the pristine disk text: the oracle for what each trainer file must become. */
  const oracle = (r: AddGbcTrainerRequest = request) => {
    const result = addGbcTrainer(gbcFiles(root), r);
    if (!result.ok) throw new Error(`oracle refused: ${result.code}`);
    return result;
  };
  const planPaths = async () => ((await edit("plan")).body.changes as { path: string }[]).map(c => c.path.replace(/\\/g, "/")).sort();
  const isSubsequence = (small: string[], big: string[]) => { let i = 0; for (const line of big) if (i < small.length && small[i] === line) i++; return i === small.length; };
  const start = async () => {
    server = createServer(createGbcProjectHandler(root, {}).handle);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  /** Real fs under writeFilesAtomically, logging each call and optionally failing the Nth rename, routed through commitGbcSave's io hook. */
  const commitIo = (failOnRename?: number) => {
    const log: string[] = []; let renames = 0;
    const io = {
      existsSync, readFileSync: (p: string) => readFileSync(p),
      writeFileSync: (p: string, data: Buffer, options?: { flag?: string }) => { log.push(options?.flag === "wx" ? "temp" : "restore"); writeFileSync(p, data, options); },
      renameSync: (a: string, b: string) => { renames++; log.push("rename"); if (renames === failOnRename) throw new Error(`injected rename failure ${renames}`); renameSync(a, b); },
      unlinkSync: (p: string) => { log.push("unlink"); rmSync(p); },
    };
    const real = trainerSaves.commitGbcSave;
    const spy = vi.spyOn(trainerSaves, "commitGbcSave").mockImplementation((p, plan, prepared, _io, opts) => real(p, plan, prepared, io, opts));
    return { spy, log, renames: () => renames };
  };
  beforeAll(async () => {
    sharedRoot = copyGbcSubjectToTemp().replace(/\\/g, "/"); root = sharedRoot;
    request = gbcRequest(gbcFiles(root));
    vi.spyOn(sessions, "createGbcEditSessionStore").mockImplementation(proj => { store = factory(proj); return store; });
    await start();
    sharedServer = server; sharedBase = base; sharedStore = store;
  }, 60_000);
  beforeEach(async ({ task }) => {
    if (diskTitles.has(task.name)) {
      root = mkdtempSync(join(tmpdir(), "pokemap-gbc-trainer-write-")).replace(/\\/g, "/");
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
      removeTemp(root);
    }
    sharedStore?.closeAll();
    vi.restoreAllMocks();
    vi.spyOn(sessions, "createGbcEditSessionStore").mockImplementation(proj => { store = factory(proj); return store; });
  });
  afterAll(async () => {
    if (sharedServer) await new Promise<void>(resolve => sharedServer.close(() => resolve()));
    vi.restoreAllMocks(); if (sharedRoot) removeTemp(sharedRoot);
  });

  it("S1 preview: the plan lists the map file and both trainer files, and refuses nothing", async () => {
    await create();
    const plan = (await edit("plan")).body;
    expect(plan.refusals).toEqual([]); expect(plan.fingerprint).toEqual(expect.any(String));
    expect(await planPaths()).toEqual(allFiles().sort());
  });
  diskIt("S2 commit writes the trainer files exactly as the patcher computes them and keeps every other byte", async () => {
    const before = bytes(), expected = oracle();
    await create();
    const plan = (await edit("plan")).body; expect(plan.refusals).toEqual([]);
    const result = await edit("commit", { fingerprint: plan.fingerprint });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    for (const e of expected.edits) {
      const after = readFileSync(abs(e.path), "utf8");
      expect(after, e.path).toBe(e.after);
      expect(isSubsequence(e.before.split(/\r?\n/), after.split(/\r?\n/)), e.path).toBe(true);
    }
    expect(readFileSync(mapFile(), "utf8")).not.toBe(before[0]);
    const [cls, name] = expected.newId.split(",");
    expect(readFileSync(mapFile(), "utf8")).toContain(`trainer ${cls}, ${name}, `);
    expect(store.has(map)).toBe(false);
  });
  diskIt("S3 commit reaches commitGbcSave once and stages all three files before the first rename", async () => {
    await create();
    const plan = (await edit("plan")).body;
    const { spy, log, renames } = commitIo();
    const result = await edit("commit", { fingerprint: plan.fingerprint });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(renames()).toBe(3);
    expect(log.filter(l => l === "temp")).toHaveLength(3);
    expect(log.lastIndexOf("temp")).toBeLessThan(log.indexOf("rename"));
  });
  for (const failAt of [2, 3]) {
    diskIt(`S3 an injected rename failure on entry ${failAt} leaves all three files unchanged and the session still staged`, async () => {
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
  for (const rel of GBC_TRAINER_RELS) {
    it(`S4 newTrainer on another map is refused NOT_OWNER while map A has a staged edit on ${rel}`, async () => {
      const text = readFileSync(abs(rel), "utf8");
      (store.open(map).session.constEdits ??= []).push({ path: rel, before: text, after: text + "\n; map A staged edit\n" });
      const entry = store.open(other), before = structuredClone(sessions.gbcSnapshotOf(entry.session));
      const history = [entry.stack.canUndo(), entry.stack.canRedo(), entry.session.isDirty];
      const result = await edit("event/create", form(), other);
      expect(result.status, JSON.stringify(result.body)).toBe(400); expect(result.body.code).toBe("NOT_OWNER");
      expect(result.body.error).toContain(map); expect(result.body.error).toContain(rel);
      expect(sessions.gbcSnapshotOf(entry.session)).toEqual(before);
      expect([entry.stack.canUndo(), entry.stack.canRedo(), entry.session.isDirty]).toEqual(history);
    });
  }
  it("S4 reading stays allowed while map A owns a trainer file: options load and map B can still stage a plain NPC", async () => {
    const text = readFileSync(abs(GBC_TRAINER_RELS[0]), "utf8");
    (store.open(map).session.constEdits ??= []).push({ path: GBC_TRAINER_RELS[0], before: text, after: text + "\n; map A staged edit\n" });
    expect((await req(`/api/event-options/${other}`)).status).toBe(200);
    expect((await req("/api/event-options")).status).toBe(200);
    const npc = { kind: "object", objectType: "npc", x: 1, y: 1, fields: { sprite: "SPRITE_YOUNGSTER" }, script: { mode: "new", label: "Route30PokemapNpc", text: "HI" } };
    expect((await edit("event/create", npc, other)).status).toBe(200);
  });
  it("S5 ownership releases when map A undoes its new trainer, so map B can stage its own", async () => {
    await create();
    const refused = await edit("event/create", form(second()), other);
    expect(refused.status).toBe(400); expect(refused.body.code).toBe("NOT_OWNER");
    expect(refused.body.error).toContain(map);
    expect((await edit("undo", {})).status).toBe(200);
    await create(form(second()), other);
    expect(store.open(other).session.constEdits!.map(e => e.path).sort()).toEqual([...GBC_TRAINER_RELS].sort());
  });
  it("S5 redo of a trainer add is refused NOT_OWNER when map B staged a trainer meanwhile, without consuming history", async () => {
    await create(); const applied = state();
    expect((await edit("undo", {})).status).toBe(200); const before = state();
    await create(form(second()), other);
    const redoRefusal = await edit("redo", {});
    expect(redoRefusal.status, JSON.stringify(redoRefusal.body)).toBe(400); expect(redoRefusal.body.code).toBe("NOT_OWNER");
    expect(redoRefusal.body.error).toContain(other);
    expect(GBC_TRAINER_RELS.some(rel => redoRefusal.body.error.includes(rel))).toBe(true);
    expect(state()).toEqual(before);
    expect(store.open(map).stack.canRedo()).toBe(true); expect(store.open(map).stack.canUndo()).toBe(false);
    expect((await edit("undo", {}, other)).status).toBe(200);
    expect((await edit("redo", {})).status).toBe(200); expect(state()).toEqual(applied);
  });
  diskIt("S6 a trainer file changed on disk after the preview makes the commit fail without writing anything", async () => {
    await create();
    const plan = (await edit("plan")).body;
    const partiesPath = abs(GBC_TRAINER_RELS[1]);
    writeFileSync(partiesPath, readFileSync(partiesPath, "utf8") + "\n; changed behind the preview\n");
    const before = bytes();
    const result = await edit("commit", { fingerprint: plan.fingerprint });
    expect(result.status).toBeGreaterThanOrEqual(400);
    expect(bytes()).toEqual(before);
    expect(store.has(map)).toBe(true);
  });
  it("S7 undo restores the exact pre-create session, touches no file, and redo brings the trainer edits back", async () => {
    const files = bytes(), pre = state();
    await create(); const applied = state();
    expect(applied.constEdits).toHaveLength(2);
    expect((await edit("undo", {})).status).toBe(200);
    expect(state()).toEqual(pre); expect(state().constEdits ?? []).toEqual([]);
    expect((await edit("plan")).body.changes).toEqual([]);
    expect(bytes()).toEqual(files);
    expect((await edit("redo", {})).status).toBe(200); expect(state()).toEqual(applied);
    expect(bytes()).toEqual(files);
  });
  it("S8 discard leaves every file byte-identical and removes the staged trainer from the options", async () => {
    const files = bytes(), id = oracle().newId;
    await create();
    expect(((await req("/api/event-options")).body.trainers as { id: string }[]).some(t => t.id === id)).toBe(true);
    expect((await edit("discard", {})).status).toBe(200);
    expect(bytes()).toEqual(files);
    expect(store.has(map)).toBe(false);
    expect(((await req("/api/event-options")).body.trainers as { id: string }[]).some(t => t.id === id)).toBe(false);
  });
  it("S9 a trainer staged in map A is listed exactly once in the project options and map B can place it as an existing trainer", async () => {
    const id = oracle().newId, [cls, name] = id.split(",");
    const listed = async () => ((await req("/api/event-options")).body.trainers as { id: string; label: string }[]).filter(t => t.id === id);
    expect(await listed()).toEqual([]);
    await create();
    expect(await listed()).toEqual([{ id, label: id, copyable: { reason: expect.stringContaining("unsaved") } }]);
    expect((await req(`/api/event-options/${other}`)).status).toBe(200);
    const placed = { kind: "object", objectType: "trainer", x: 1, y: 1, fields: { sprite: "SPRITE_YOUNGSTER", trainer: id },
      flag: { mode: "existing", name: "EVENT_BEAT_YOUNGSTER_JOEY" }, texts: form().texts };
    await create(placed, other);
    expect(store.open(other).session.eventsText).toContain(`trainer ${cls}, ${name}, `);
    expect((await edit("undo", {}, other)).status).toBe(200);
    expect((await edit("undo", {})).status).toBe(200);
    expect(await listed()).toEqual([]);
  });
  it("S9 the options trainers array keeps one reference until the staged set changes, and the base list loads once", async () => {
    const spy = vi.spyOn(eventOptions, "loadGbcEventOptions");
    try {
      const project = openGbcProject(root), isolated = factory(project), routes = createGbcAddEventRoutes(project, isolated);
      const trainers = () => { let got: any; routes.handleOptions(new URL("http://127.0.0.1/api/event-options"), (_code, body) => { got = body; }); return got.trainers as { id: string }[]; };
      const count = (list: { id: string }[], id: string) => list.filter(t => t.id === id).length;
      const one = oracle().newId, two = oracle(second()).newId;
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
    const id = oracle().newId;
    await create();
    const plan = (await edit("plan")).body;
    expect((await edit("commit", { fingerprint: plan.fingerprint })).status).toBe(200);
    expect(store.has(map)).toBe(false);
    const trainers = (await req("/api/event-options")).body.trainers as { id: string }[];
    expect(trainers.filter(t => t.id === id)).toHaveLength(1);
  });
  diskIt("S10 commit refuses a new trainer constant that an unrelated file defines after the preview, writing nothing", async () => {
    const before = bytes();
    await create();
    const plan = (await edit("plan")).body; expect(plan.refusals).toEqual([]);
    writeFileSync(`${root}/maps/Unrelated.asm`, `${request.constant}:\n`);
    const result = await edit("commit", { fingerprint: plan.fingerprint });
    expect(result.status).toBe(400);
    expect(result.body.refusals.some((r: any) => r.code === "NAME_TAKEN" && r.name === request.constant)).toBe(true);
    expect(bytes()).toEqual(before);
    expect(store.has(map)).toBe(true);
  });
  // F08 (N8): the request boundary checks every party value against the project's own lists, not only identifier syntax.
  const goodMember = { level: 5, species: "RATTATA" };
  const badValues: [string, Record<string, unknown>, string][] = [
    ["an unknown species", { ...goodMember, species: "DOES_NOT_EXIST" }, "DOES_NOT_EXIST"],
    ["an unknown item", { ...goodMember, item: "NOT_AN_ITEM" }, "NOT_AN_ITEM"],
    ["an unknown move", { ...goodMember, moves: ["TACKLE", "NOT_A_MOVE", "NO_MOVE", "NO_MOVE"] }, "NOT_A_MOVE"],
  ];
  it.each(badValues)("F08 a party with %s is refused BAD_PARTY naming the value, with no state change", async (_title, bad, value) => {
    const before = state(), entry = store.open(map);
    const result = await edit("event/create", form({ ...request, party: [bad] }));
    expect(result.status).toBe(400); expect(result.body.code).toBe("BAD_PARTY");
    expect(result.body.error).toContain(value);
    expect(state()).toEqual(before); expect(entry.stack.canUndo()).toBe(false); expect(entry.session.isDirty).toBe(false);
  });
  it("F13 a client-supplied partyName is ignored by the GBC route too, whatever its type", async () => {
    for (const partyName of ["sParty_ClientChoice", 5]) {
      const result = await edit("event/create", form({ ...request, partyName }));
      expect(result.status, JSON.stringify(result.body)).toBe(200);
      expect(JSON.stringify(state())).not.toContain("sParty_ClientChoice");
      await edit("undo", {});
    }
  });
  const member = { level: 5, species: "RATTATA" };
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
    ["newTrainer is on an npc", () => form(request, { objectType: "npc", script: { mode: "new", label: "Route29PokemapObject1", text: "HI" }, texts: undefined, flag: undefined })],
    ["newTrainer is on an item ball", () => form(request, { objectType: "itemball", fields: { item: "POTION" }, flag: { mode: "new", name: "EVENT_POKEMAP_BAD" }, texts: undefined })],
    ["newTrainer is on a warp", () => ({ kind: "warp", x: 1, y: 1, fields: { destMap: "ROUTE_30", destWarp: "-1" }, newTrainer: request })],
  ];
  it.each(malformed)("S11 a malformed newTrainer body is refused with 400 and no state change: %s", async (_title, make) => {
    const before = state(), entry = store.open(map);
    const result = await edit("event/create", make());
    expect(result.status).toBe(400); expect(result.body.error).toContain(map);
    expect(state()).toEqual(before); expect(entry.stack.canUndo()).toBe(false); expect(entry.session.isDirty).toBe(false);
  });
});
