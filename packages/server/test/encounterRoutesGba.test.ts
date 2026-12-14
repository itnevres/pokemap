// Plan 3 row 3c (step B): GET|POST /api/edit/:map/encounters on the GBA hub, against a temporary copy of the subject.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { createProjectHandler, type ProjectHandler } from "../src/index.js";
import { SUBJECT_ROOT, hasProject } from "@pokemap/core/test/helpers/corpus.js";

const MAP = "MeteorFalls_1F_1R", LABEL = "gMeteorFalls_1F_1R"; // a one-variant map with land and fishing tables
const OTHER = "MeteorFalls_B1F_2R", OTHER_LABEL = "gMeteorFalls_B1F_2R";
const LAND_PERCENTS = [20, 20, 10, 10, 10, 10, 5, 5, 4, 4, 1, 1];
const WILD = "src/data/wild_encounters.json";

describe.skipIf(!hasProject(SUBJECT_ROOT))("GBA encounter routes (temporary subject copy)", () => {
  let root: string, h: ProjectHandler, srv: Server, base: string;

  const get = async (path: string) => {
    const r = await fetch(`${base}${path}`);
    return { status: r.status, body: await r.json() as any };
  };
  const post = async (path: string, body: unknown = {}) => {
    const r = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  };
  const slot = (map: string, body: Record<string, unknown>) => post(`/api/edit/${map}/encounters`, { op: "slot", method: "land_mons", ...body });
  const discard = (map: string) => post(`/api/edit/${map}/discard`);
  /** The map's session as the server holds it; `paint/end` is a no-op that answers the session body (and opens one). */
  const session = async (map: string) => (await post(`/api/edit/${map}/paint/end`)).body;
  const disk = () => readFileSync(`${root}/${WILD}`, "utf8");
  /** Plan then commit, the real save flow (fingerprint from the plan). */
  const save = async (map: string) => {
    const plan = (await get(`/api/edit/${map}/plan`)).body;
    expect(plan.refusals, JSON.stringify(plan.refusals)).toEqual([]);
    const commit = await post(`/api/edit/${map}/commit`, { fingerprint: plan.fingerprint });
    expect(commit.status, JSON.stringify(commit.body)).toBe(200);
  };

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "pokemap-gba-encounters-")).replace(/\\/g, "/");
    for (const part of ["data/layouts", "data/maps", "data/tilesets", "graphics/tilesets", "include", "src/data",
      "src/graphics.c", "charmap.txt", "porymap.project.cfg"]) {
      if (!existsSync(`${SUBJECT_ROOT}/${part}`)) continue;
      mkdirSync(dirname(`${root}/${part}`), { recursive: true });
      cpSync(`${SUBJECT_ROOT}/${part}`, `${root}/${part}`, { recursive: true });
    }
    // The species list is the directory listing of graphics/pokemon: empty directories are enough.
    mkdirSync(`${root}/graphics/pokemon`, { recursive: true });
    for (const d of readdirSync(`${SUBJECT_ROOT}/graphics/pokemon`, { withFileTypes: true })) {
      if (d.isDirectory()) mkdirSync(`${root}/graphics/pokemon/${d.name}`);
    }
    h = createProjectHandler(root);
    srv = createServer(h.handle);
    await new Promise<void>(res => srv.listen(0, "127.0.0.1", res));
    base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  }, 120_000);

  afterAll(async () => {
    srv?.closeAllConnections();
    await new Promise<void>(res => srv ? srv.close(() => res()) : res());
    h?.dispose();
    if (root) {
      const target = resolve(root);
      if (!target.startsWith(resolve(tmpdir()) + sep) || !target.includes("pokemap-gba-encounters-")) throw new Error("unsafe temporary path");
      rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

  // Every test leaves no session behind, even when one of its assertions throws before its own cleanup.
  afterEach(async () => {
    await discard(MAP);
    await discard(OTHER);
  });

  it("GET answers the staged payload with the spec percentages, and never opens a session", async () => {
    const { status, body } = await get(`/api/edit/${MAP}/encounters`);
    expect(status).toBe(200);
    expect(body.pending).toBe(false);
    expect(body.defects).toEqual([]);
    expect(body.mapName).toBe(MAP);
    expect(body.speciesList).toContain("SPECIES_GOLBAT");
    expect(body.variants).toHaveLength(1);
    const variant = body.variants[0];
    expect(variant).toMatchObject({ baseLabel: LABEL, group: "gWildMonHeaders" });
    const land = variant.methods.land_mons;
    expect(land.slots.map((s: any) => s.percent)).toEqual(LAND_PERCENTS);
    expect(land.slots[0].percent).toBe(20);
    expect(land.slots[10].percent).toBe(1);
    expect(land.slots[11].percent).toBe(1);
    expect(land.slots.every((s: any) => s.unreachable === false)).toBe(true);
    expect(land.weights).toEqual(LAND_PERCENTS);
    const fishing = variant.methods.fishing_mons;
    expect(fishing.slots).toHaveLength(10);
    expect(fishing.rods.map((r: any) => r.rod)).toEqual(["old", "good", "super"]);
    expect(fishing.slots.slice(0, 2).map((s: any) => [s.rod, s.percent])).toEqual([["old", 70], ["old", 30]]);
    expect(fishing.slots.slice(2, 5).map((s: any) => s.percent)).toEqual([60, 20, 20]);
    expect(fishing.slots.slice(5).map((s: any) => s.percent)).toEqual([40, 40, 15, 4, 1]);
    // Merged per-species chances inside a rod sum to 100.
    expect(fishing.rods[0].chances.reduce((sum: number, c: any) => sum + c.percent, 0)).toBe(100);
    expect(variant.addable).toEqual(expect.not.arrayContaining(["land_mons", "fishing_mons"]));
    // No session: undo has nothing open to act on.
    expect((await post(`/api/edit/${MAP}/undo`)).body.map).toBeNull();
  });

  it("a slot edit stages into the payload, marks the session dirty, and undo restores it", async () => {
    const before = (await get(`/api/edit/${MAP}/encounters`)).body.variants[0].methods.land_mons.slots[0];
    const diskBefore = disk();
    const next = before.maxLevel === 40 ? 41 : 40; // always a real change, whatever the file already holds
    const edited = await slot(MAP, { baseLabel: LABEL, slot: 0, field: "max_level", value: next });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.pending).toBe(true);
    expect(edited.body.variants[0].methods.land_mons.slots[0]).toMatchObject({ species: before.species, minLevel: before.minLevel, maxLevel: next });
    expect(edited.body.session).toMatchObject({ isDirty: true, canUndo: true, canRedo: false });
    expect(disk()).toBe(diskBefore); // staged only: the bytes on disk are unchanged
    const reread = (await get(`/api/edit/${MAP}/encounters`)).body;
    expect(reread.pending).toBe(true);
    expect(reread.variants[0].methods.land_mons.slots[0].maxLevel).toBe(next);

    const undone = await post(`/api/edit/${MAP}/undo`);
    expect(undone.body).toMatchObject({ isDirty: false, canUndo: false, canRedo: true });
    const restored = (await get(`/api/edit/${MAP}/encounters`)).body;
    expect(restored.pending).toBe(false);
    expect(restored.variants[0].methods.land_mons.slots[0]).toEqual(before);
    const redone = await post(`/api/edit/${MAP}/redo`);
    expect(redone.body.isDirty).toBe(true);
    expect((await get(`/api/edit/${MAP}/encounters`)).body.variants[0].methods.land_mons.slots[0].maxLevel).toBe(next);
    await discard(MAP);
  });

  it("an addMethod op adds a method the group declares, with the group's weights", async () => {
    const variant = (await get(`/api/edit/${MAP}/encounters`)).body.variants[0];
    expect(variant.addable.length).toBeGreaterThan(0);
    const method: string = variant.addable[0];
    const added = await post(`/api/edit/${MAP}/encounters`, { op: "addMethod", baseLabel: LABEL, method, rate: 10, species: "SPECIES_GOLBAT", level: 20 });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    const table = added.body.variants[0].methods[method];
    expect(table.encounterRate).toBe(10);
    expect(table.slots.map((s: any) => s.percent)).toEqual(table.weights);
    expect(table.slots.every((s: any) => s.species === "SPECIES_GOLBAT" && s.minLevel === 20 && s.maxLevel === 20)).toBe(true);
    expect(added.body.variants[0].addable).not.toContain(method);
    const again = await post(`/api/edit/${MAP}/encounters`, { op: "addMethod", baseLabel: LABEL, method, rate: 10, species: "SPECIES_GOLBAT", level: 20 });
    expect(again.status).toBe(400);
    expect(again.body.code).toBe("METHOD_EXISTS");
    expect((await post(`/api/edit/${MAP}/undo`)).body).toMatchObject({ isDirty: false, canUndo: false });
    expect((await get(`/api/edit/${MAP}/encounters`)).body.variants[0].methods[method]).toBeUndefined();
    await discard(MAP);
  });

  it("a rate op stages; every op is one undo step", async () => {
    const rate = await post(`/api/edit/${MAP}/encounters`, { op: "rate", baseLabel: LABEL, method: "land_mons", value: 7 });
    expect(rate.status, JSON.stringify(rate.body)).toBe(200);
    expect(rate.body.variants[0].methods.land_mons.encounterRate).toBe(7);
    // The same value again is a no-op: no new undo step.
    expect((await post(`/api/edit/${MAP}/encounters`, { op: "rate", baseLabel: LABEL, method: "land_mons", value: 7 })).body.session.isDirty).toBe(true);
    const undone = await post(`/api/edit/${MAP}/undo`);
    expect(undone.body).toMatchObject({ isDirty: false, canUndo: false });
    await discard(MAP);
  });

  it("setting a value to itself pushes no undo step and leaves a fresh session clean", async () => {
    const current = (await get(`/api/edit/${MAP}/encounters`)).body.variants[0].methods.land_mons.slots[0];
    const same = await slot(MAP, { baseLabel: LABEL, slot: 0, field: "min_level", value: current.minLevel });
    expect(same.status).toBe(200);
    expect(same.body.session).toMatchObject({ isDirty: false, canUndo: false });
    expect(same.body.pending).toBe(false);
    // The no-op opened the session and must not leave it behind (same rule as a refusal).
    expect((await post(`/api/edit/${MAP}/undo`)).body.map).toBeNull();
    await discard(MAP);
  });

  it("re-setting an already staged slot pushes no extra undo step", async () => {
    const before = (await get(`/api/edit/${MAP}/encounters`)).body.variants[0].methods.land_mons.slots;
    const next = (i: number) => (before[i].maxLevel === 40 ? 41 : 40);
    expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "max_level", value: next(0) })).status).toBe(200);
    expect((await slot(MAP, { baseLabel: LABEL, slot: 1, field: "max_level", value: next(1) })).status).toBe(200);
    // The same value again changes nothing and must not reorder the staged edit list into a new undo step.
    expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "max_level", value: next(0) })).status).toBe(200);
    const undone = await post(`/api/edit/${MAP}/undo`);
    // Two real steps only: the first undo reverts the slot-1 edit, not a third (spurious) step.
    expect(undone.body).toMatchObject({ isDirty: true, canUndo: true });
    const afterUndo = (await get(`/api/edit/${MAP}/encounters`)).body.variants[0].methods.land_mons.slots;
    expect(afterUndo[0].maxLevel).toBe(next(0)); // slot 0's edit is still the first step
    expect(afterUndo[1].maxLevel).toBe(before[1].maxLevel); // the second step (slot 1) was undone, not a spurious one
    expect((await post(`/api/edit/${MAP}/undo`)).body).toMatchObject({ isDirty: false, canUndo: false });
    await discard(MAP);
  });

  it("a baseLabel of another map's table is refused and stages nothing", async () => {
    const refused = await slot(MAP, { baseLabel: OTHER_LABEL, slot: 0, field: "max_level", value: 41 });
    expect(refused.status, JSON.stringify(refused.body)).toBe(400);
    expect(refused.body.code).toBe("VARIANT_NOT_FOUND");
    expect(refused.body.error).toContain(MAP);
    const rate = await post(`/api/edit/${MAP}/encounters`, { op: "rate", baseLabel: OTHER_LABEL, method: "land_mons", value: 7 });
    expect(rate.body.code).toBe("VARIANT_NOT_FOUND");
    expect((await get(`/api/edit/${MAP}/encounters`)).body.pending).toBe(false);
    expect((await post(`/api/edit/${MAP}/undo`)).body.map).toBeNull(); // nothing opened
    expect(h.dirtyMaps()).toEqual([]);
  });

  it("an emptied staging (edit, then back to the disk value) drops its baseline: a later edit stages on the NEW disk text", async () => {
    const original = disk();
    const current = (await get(`/api/edit/${MAP}/encounters`)).body.variants[0].methods.land_mons.slots[0];
    const changed = current.maxLevel === 40 ? 41 : 40;
    expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "max_level", value: changed })).status).toBe(200);
    const reverted = await slot(MAP, { baseLabel: LABEL, slot: 0, field: "max_level", value: current.maxLevel });
    expect(reverted.status).toBe(200);
    try {
      // Another map's table changes on disk behind this session (here: a direct write).
      const at = original.indexOf(`"base_label": "${OTHER_LABEL}"`);
      expect(at).toBeGreaterThan(0);
      const edited = original.slice(0, at) + original.slice(at).replace(/"min_level": (\d+)/, (_m, n) => `"min_level": ${Number(n) === 3 ? 4 : 3}`);
      expect(edited).not.toBe(original);
      writeFileSync(`${root}/${WILD}`, edited);
      expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "max_level", value: changed })).status).toBe(200);
      // Staged on the new text: the save plan does not see a changed-on-disk baseline.
      const plan = (await get(`/api/edit/${MAP}/plan`)).body;
      expect(plan.refusals).toEqual([]);
    } finally {
      writeFileSync(`${root}/${WILD}`, original);
      await discard(MAP);
    }
  });

  it("an undo that would bring back staged wild edits is refused while another map holds the file, and changes nothing", async () => {
    const current = (await get(`/api/edit/${MAP}/encounters`)).body.variants[0].methods.land_mons.slots[0];
    const changed = current.maxLevel === 40 ? 41 : 40;
    expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "max_level", value: changed })).status).toBe(200);
    expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "max_level", value: current.maxLevel })).status).toBe(200); // staging is empty again
    expect((await slot(OTHER, { baseLabel: OTHER_LABEL, slot: 0, field: "max_level", value: 46 })).status).toBe(200);
    const before = await session(MAP);
    expect(before).toMatchObject({ canUndo: true });
    const undo = await post(`/api/edit/${MAP}/undo`);
    expect(undo.status).toBe(409);
    expect(undo.body.code).toBe("NOT_OWNER");
    expect(undo.body.error).toContain(OTHER);
    expect(await session(MAP)).toEqual(before); // same stack, same flags
    expect((await get(`/api/edit/${MAP}/encounters`)).body.pending).toBe(false);
    await discard(MAP);
    await discard(OTHER);
  });

  it("refusals answer 400 with the code and leave the session exactly as it was", async () => {
    expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "max_level", value: 41 })).status).toBe(200);
    const before = await session(MAP);
    expect(before).toMatchObject({ isDirty: true, canUndo: true });
    const refused: [Record<string, unknown>, string][] = [
      [{ baseLabel: LABEL, slot: 0, field: "species", value: "SPECIES_GOLBATT" }, "UNKNOWN_SPECIES"],
      [{ baseLabel: LABEL, slot: 0, field: "min_level", value: 0 }, "BAD_LEVEL_RANGE"],
      [{ baseLabel: LABEL, slot: 0, field: "min_level", value: 99 }, "BAD_LEVEL_RANGE"],
      [{ baseLabel: "gNoSuchVariant", slot: 0, field: "min_level", value: 5 }, "VARIANT_NOT_FOUND"],
    ];
    for (const [fields, code] of refused) {
      const r = await slot(MAP, fields);
      expect(r.status, JSON.stringify(r.body)).toBe(400);
      expect(r.body.code).toBe(code);
      expect(r.body.error).toContain(`${MAP}: `);
      expect(Array.isArray(r.body.closest)).toBe(true);
    }
    const species = await slot(MAP, { baseLabel: LABEL, slot: 0, field: "species", value: "SPECIES_GOLBATT" });
    expect(species.body.closest).toContain("SPECIES_GOLBAT");
    const rate = await post(`/api/edit/${MAP}/encounters`, { op: "rate", baseLabel: LABEL, method: "land_mons", value: 256 });
    expect(rate.status).toBe(400);
    expect(rate.body.code).toBe("BAD_RATE");
    // Still exactly the one staged step: the 41 survives, and one undo returns to clean.
    expect(await session(MAP)).toEqual(before);
    expect((await get(`/api/edit/${MAP}/encounters`)).body.variants[0].methods.land_mons.slots[0].maxLevel).toBe(41);
    expect((await post(`/api/edit/${MAP}/undo`)).body).toMatchObject({ isDirty: false, canUndo: false });
    await discard(MAP);
  });

  it("a refusal on a map with no session opens none", async () => {
    expect((await slot(MAP, { baseLabel: "gNoSuchVariant", slot: 0, field: "min_level", value: 5 })).status).toBe(400);
    expect((await post(`/api/edit/${MAP}/undo`)).body.map).toBeNull(); // nothing open
  });

  it("bad requests: malformed path, unknown map, bad JSON, unknown op, wrong field types", async () => {
    expect((await get("/api/edit/%E0%A4%A/encounters")).status).toBe(400);
    expect((await get("/api/edit/NoSuchMap/encounters")).body).toEqual({ error: "no map NoSuchMap" });
    expect((await post("/api/edit/NoSuchMap/encounters", { op: "rate" })).status).toBe(404);
    expect((await post(`/api/edit/${MAP}/encounters`, "{nope")).status).toBe(400);
    expect((await post(`/api/edit/${MAP}/encounters`, "[1]")).status).toBe(400);
    expect((await post(`/api/edit/${MAP}/encounters`, { op: "explode" })).status).toBe(400);
    const typed = await slot(MAP, { baseLabel: LABEL, slot: "0", field: "min_level", value: 5 });
    expect(typed.status).toBe(400);
    expect(typed.body.error).toContain("slot");
    expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "species", value: 5 })).status).toBe(400);
    expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "min_level", value: "5" })).status).toBe(400);
    expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "colour", value: 5 })).status).toBe(400);
    expect((await post(`/api/edit/${MAP}/encounters`, { op: "rate", baseLabel: LABEL, method: "lava_mons", value: 5 })).status).toBe(400);
    expect((await post(`/api/edit/${MAP}/undo`)).body.map).toBeNull(); // none of that opened a session
  });

  it("a second map cannot stage while the first holds wild_encounters.json, and nothing is written or staged", async () => {
    expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "max_level", value: 42 })).status).toBe(200);
    const text = disk();
    const refused = await slot(OTHER, { baseLabel: OTHER_LABEL, slot: 0, field: "max_level", value: 43 });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("NOT_OWNER");
    expect(refused.body.error).toContain(MAP);
    expect(refused.body.error).toContain(WILD);
    expect(disk()).toBe(text);
    expect((await get(`/api/edit/${OTHER}/encounters`)).body.pending).toBe(false);
    expect((await post(`/api/edit/${OTHER}/undo`)).body.map).toBeNull(); // the refused op opened no session
    expect(h.dirtyMaps()).toEqual([MAP]);
    // The owner itself may keep editing; once it discards, the other map may stage.
    expect((await slot(MAP, { baseLabel: LABEL, slot: 1, field: "max_level", value: 44 })).status).toBe(200);
    await discard(MAP);
    const allowed = await slot(OTHER, { baseLabel: OTHER_LABEL, slot: 0, field: "max_level", value: 43 });
    expect(allowed.status, JSON.stringify(allowed.body)).toBe(200);
    // ...and now the first is the refused one.
    expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "max_level", value: 42 })).body).toMatchObject({ code: "NOT_OWNER" });
    await discard(OTHER);
  });

  it("a redo that would bring back staged wild edits is refused while another map holds the file", async () => {
    expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "max_level", value: 45 })).status).toBe(200);
    expect((await post(`/api/edit/${MAP}/undo`)).status).toBe(200); // MAP no longer holds the file
    expect((await slot(OTHER, { baseLabel: OTHER_LABEL, slot: 0, field: "max_level", value: 46 })).status).toBe(200);
    const redo = await post(`/api/edit/${MAP}/redo`);
    expect(redo.status).toBe(409);
    expect(redo.body.code).toBe("NOT_OWNER");
    expect(redo.body.error).toContain(OTHER);
    await discard(MAP);
    await discard(OTHER);
  });

  it("a redo whose restored wild baseline another map has saved past is refused FILE_CHANGED, and the stack is untouched", async () => {
    const original = disk();
    try {
      const mapCurrent = (await get(`/api/edit/${MAP}/encounters`)).body.variants[0].methods.land_mons.slots[0].maxLevel;
      const mapNext = mapCurrent === 47 ? 48 : 47;
      const otherCurrent = (await get(`/api/edit/${OTHER}/encounters`)).body.variants[0].methods.land_mons.slots[0].maxLevel;
      const otherNext = otherCurrent === 48 ? 49 : 48;
      expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "max_level", value: mapNext })).status).toBe(200);
      expect((await post(`/api/edit/${MAP}/undo`)).status).toBe(200); // MAP holds nothing
      expect((await slot(OTHER, { baseLabel: OTHER_LABEL, slot: 0, field: "max_level", value: otherNext })).status).toBe(200);
      await save(OTHER); // disk moves past MAP's held baseline; OTHER's session closes
      const before = await session(MAP);
      expect(before).toMatchObject({ canRedo: true });
      const redo = await post(`/api/edit/${MAP}/redo`);
      expect(redo.status, JSON.stringify(redo.body)).toBe(409);
      expect(redo.body.code).toBe("FILE_CHANGED");
      expect(await session(MAP)).toEqual(before); // same stack, same flags
    } finally {
      writeFileSync(`${root}/${WILD}`, original);
    }
  });

  it("an undo whose restored wild baseline another map has saved past is refused FILE_CHANGED, and the stack is untouched", async () => {
    const original = disk();
    try {
      const current = (await get(`/api/edit/${MAP}/encounters`)).body.variants[0].methods.land_mons.slots[0];
      const changed = current.maxLevel === 40 ? 41 : 40;
      const otherCurrent = (await get(`/api/edit/${OTHER}/encounters`)).body.variants[0].methods.land_mons.slots[0].maxLevel;
      const otherNext = otherCurrent === 48 ? 49 : 48;
      expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "max_level", value: changed })).status).toBe(200);
      expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "max_level", value: current.maxLevel })).status).toBe(200); // MAP holds nothing now
      expect((await slot(OTHER, { baseLabel: OTHER_LABEL, slot: 0, field: "max_level", value: otherNext })).status).toBe(200);
      await save(OTHER); // disk moves past MAP's held baseline; OTHER's session closes
      const before = await session(MAP);
      expect(before).toMatchObject({ canUndo: true });
      const undo = await post(`/api/edit/${MAP}/undo`);
      expect(undo.status, JSON.stringify(undo.body)).toBe(409);
      expect(undo.body.code).toBe("FILE_CHANGED");
      expect(await session(MAP)).toEqual(before); // same stack, same flags
    } finally {
      writeFileSync(`${root}/${WILD}`, original);
    }
  });

  it("the commit hook list names every cache a wild commit can stale", () => {
    const names = h.family === "gba" ? h.commitHookNames?.() : undefined;
    expect(names).toEqual(expect.arrayContaining(["encountersCache", "coverageCache", "speciesCache", "project.forgetEncounters"]));
  });

  it("after a commit the encounters, coverage and species endpoints answer the NEW data without a restart (E10)", async () => {
    // Prime every cache with the pre-commit state.
    const coverageBefore = (await get("/api/coverage")).body;
    const speciesBefore = (await get("/api/species")).body as string[];
    const hubBefore = (await get(`/api/encounters/${MAP}`)).body;
    const editorBefore = (await get(`/api/edit/${MAP}/encounters`)).body;
    expect(coverageBefore.unusedSpecies.length).toBeGreaterThan(0);
    const fresh: string = coverageBefore.unusedSpecies[0];
    const averageBefore = coverageBefore.levelByMap.find((m: any) => m.mapName === MAP).averageLevel;
    expect(speciesBefore).not.toContain("SPECIES_ZZFRESHMON");
    expect(editorBefore.variants[0].methods.land_mons.slots[0].species).not.toBe(fresh);

    // Stage: slot 0 becomes a species the project never uses, at level 99.
    expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "species", value: fresh })).status).toBe(200);
    expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "min_level", value: 99 })).status).toBe(400); // min above max 16
    expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "max_level", value: 99 })).status).toBe(200);
    expect((await slot(MAP, { baseLabel: LABEL, slot: 0, field: "min_level", value: 99 })).status).toBe(200);
    // The species list changes on disk before the commit; only a cleared cache will show it afterwards.
    mkdirSync(`${root}/graphics/pokemon/zzfreshmon`);
    const plan = (await get(`/api/edit/${MAP}/plan`)).body;
    expect(plan.refusals).toEqual([]);
    expect(JSON.stringify(plan.changes)).toContain("wild_encounters.json");
    const commit = await post(`/api/edit/${MAP}/commit`, { fingerprint: plan.fingerprint });
    expect(commit.status, JSON.stringify(commit.body)).toBe(200);

    expect(JSON.parse(disk()).wild_encounter_groups[0].encounters.find((e: any) => e.base_label === LABEL).land_mons.mons[0])
      .toEqual({ min_level: 99, max_level: 99, species: fresh });

    const editorAfter = (await get(`/api/edit/${MAP}/encounters`)).body;
    expect(editorAfter.pending).toBe(false);
    expect(editorAfter.variants[0].methods.land_mons.slots[0]).toMatchObject({ species: fresh, minLevel: 99, maxLevel: 99 });
    const hubAfter = (await get(`/api/encounters/${MAP}`)).body;
    expect(hubAfter).not.toEqual(hubBefore);
    expect(JSON.stringify(hubAfter)).toContain(fresh);
    const coverageAfter = (await get("/api/coverage")).body;
    expect(coverageAfter.levelByMap.find((m: any) => m.mapName === MAP).averageLevel).toBeGreaterThan(averageBefore);
    expect(coverageAfter.unusedSpecies).not.toContain(fresh);
    expect((await get("/api/species")).body).toContain("SPECIES_ZZFRESHMON");
    // The project's own cache (what core readers and a reopened session see) is fresh as well.
    expect(h.family === "gba" && h.project.encounters().forMap(h.project.map(MAP).id)[0]!.methods.land_mons!.mons[0]!.species).toBe(fresh);
  }, 120_000);
});
