// Plan 3 row 3c (step C): GET|POST /api/edit/:map/encounters on the GBC hub, against a temporary copy of the subject.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createGbcProjectHandler } from "../src/gbcRoutes.js";
import type { ProjectHandler } from "../src/index.js";
import { GBC_SUBJECT_ROOT, copyGbcSubjectToTemp, hasGbcProject, removeTemp } from "@pokemap/core/test/gbc/helpers/corpus.js";

// Route30 and Route31 both have grass and water tables in the Johto files, fishing group POND, and a TREEMON_SET_ROUTE row,
// so every shared-file case has two maps that edit the same file.
const A = "Route30", B = "Route31";
// The swarm grass file holds only these two maps' tables; Route32 is the subject's one map with a swarm fishing variant (FISHGROUP_QWILFISH).
const SWARM_A = "DarkCaveVioletEntrance", SWARM_B = "Route35", SWARM_FISH_MAP = "Route32";
const SWARM_GRASS = "data/wild/swarm_grass.asm";
const J_GRASS = "data/wild/johto_grass.asm", J_WATER = "data/wild/johto_water.asm", FISH = "data/wild/fish.asm";
const TREEMONS = "data/wild/treemons.asm", TREEMON_MAPS = "data/wild/treemon_maps.asm", ROAM = "data/wild/roammon_maps.asm", CONTEST = "data/wild/bug_contest_mons.asm";
const bare = (species: string) => species.replace(/^SPECIES_/, "");

interface Server3 { root: string; h: ProjectHandler; srv: Server; base: string }

async function start(root: string): Promise<Server3> {
  const h = createGbcProjectHandler(root);
  const srv = createServer(h.handle);
  await new Promise<void>(resolve => srv.listen(0, "127.0.0.1", resolve));
  return { root, h, srv, base: `http://127.0.0.1:${(srv.address() as AddressInfo).port}` };
}
async function stop(s: Server3 | undefined): Promise<void> {
  if (!s) return;
  s.srv.closeAllConnections();
  await new Promise<void>(resolve => s.srv.close(() => resolve()));
  s.h.dispose();
}
const api = (s: Server3) => ({
  get: async (path: string) => { const r = await fetch(`${s.base}${path}`); return { status: r.status, body: await r.json() as any }; },
  post: async (path: string, body: unknown = {}) => {
    const r = await fetch(`${s.base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  },
});

/** The (before, after) pairs of every line that differs; the line count must not change. */
function changedLines(before: string, after: string): [string, string][] {
  const x = before.split("\n"), y = after.split("\n");
  expect(y.length).toBe(x.length);
  return x.flatMap((line, i) => (line === y[i] ? [] : [[line, y[i]!] as [string, string]]));
}

describe.skipIf(!hasGbcProject(GBC_SUBJECT_ROOT))("GBC encounter routes (temporary subject copy)", () => {
  let s: Server3, tmp: string, extraTmp: string | undefined, extra: Server3 | undefined;
  let get: ReturnType<typeof api>["get"], post: ReturnType<typeof api>["post"];
  const url = (map: string) => `/api/edit/${map}/encounters`;
  const disk = (file: string) => readFileSync(`${tmp}/${file}`, "utf8");
  const enc = async (map: string) => (await get(url(map))).body;
  const sessionOf = async (map: string) => (await get(`/api/edit/${map}/session`)).body;
  const op = (map: string, body: Record<string, unknown>) => post(url(map), body);
  const discardAll = async () => { for (const map of [A, B, SWARM_A, SWARM_B]) await post(`/api/edit/${map}/discard`); };
  /** Plan then commit, the real save flow (fingerprint from the plan). */
  async function save(map: string) {
    const plan = (await get(`/api/edit/${map}/plan`)).body;
    expect(plan.refusals, JSON.stringify(plan.refusals)).toEqual([]);
    const commit = await post(`/api/edit/${map}/commit`, { fingerprint: plan.fingerprint });
    expect(commit.status, JSON.stringify(commit.body)).toBe(200);
    return plan;
  }
  /** A species the project knows, by bare name. */
  const species = async (name: string) => { const list: string[] = (await enc(A)).speciesList; const hit = list.find(x => bare(x) === name); expect(hit, name).toBeDefined(); return hit!; };

  beforeAll(async () => {
    tmp = copyGbcSubjectToTemp().replace(/\\/g, "/");
    s = await start(tmp);
    ({ get, post } = api(s));
  }, 120_000);
  afterEach(discardAll);
  afterAll(async () => {
    await stop(s); await stop(extra);
    if (tmp) removeTemp(tmp);
    if (extraTmp) removeTemp(extraTmp);
  });

  it("GET answers the staged payload (hand-read percent oracle) and never opens a session", async () => {
    const { status, body } = await get(url(A));
    expect(status).toBe(200);
    expect(body).toMatchObject({ mapName: A, mapConst: "ROUTE_30", pending: [], unavailable: false });
    // The subject's kanto_grass.asm has no final `db -1`; the loader reports exactly that known defect (Decision 4) and nothing else.
    // The oracle is the file itself, so a repaired subject (terminator present) expects no defects at all.
    const kantoTerminated = /^\s*db\s+-1\b/m.test(readFileSync(`${GBC_SUBJECT_ROOT}/data/wild/kanto_grass.asm`, "utf8"));
    expect(body.defects.map((d: any) => d.file)).toEqual(kantoTerminated ? [] : ["data/wild/kanto_grass.asm"]);
    if (!kantoTerminated) expect(body.defects[0]).toMatchObject({ kind: "gameplay", message: expect.stringContaining("db -1") });
    const grass = body.tables.find((t: any) => t.kind === "grass" && !t.swarm);
    expect(grass).toMatchObject({ file: J_GRASS, mapId: "ROUTE_30" });
    expect(grass.rates.morn).toMatchObject({ raw: "10 percent", percent: 10 });
    expect(grass.rows.morn.map((r: any) => r.percent)).toEqual([25, 25, 20, 10, 10, 5, 5]); // probabilities.asm, cumulative 25/50/70/80/90/95/100
    expect(grass.rows.morn[0]).toMatchObject({ slot: 0, level: 3 });
    expect(bare(grass.rows.morn[0].species)).toBe("LEDYBA");
    const water = body.tables.find((t: any) => t.kind === "water" && !t.swarm);
    expect(water).toMatchObject({ file: J_WATER, mapId: "ROUTE_30" });
    expect(water.rate.percent).toBe(2);
    expect(water.rows.map((r: any) => r.percent)).toEqual([45, 30, 25]);
    // Fishing: FISHGROUP_POND is the 4th group; the old rod is 70/85/100 thresholds = 70/15/15.
    expect(body.fishing).toMatchObject({ groupName: "FISHGROUP_POND", groupIndex: 3 });
    expect(body.fishing.chance.percent).toBe(50);
    expect(body.fishing.rods.map((r: any) => r.rod)).toEqual(["old", "good", "super"]);
    expect(body.fishing.rods[0].rows.map((r: any) => r.percent)).toEqual([70, 15, 15]);
    expect(body.fishing.timeGroups.map((t: any) => t.index)).toEqual(expect.arrayContaining([6, 7]));
    // The group's user count equals a regex count over maps.asm.
    const mapsAsm = readFileSync(`${GBC_SUBJECT_ROOT}/data/maps/maps.asm`, "utf8");
    const users = mapsAsm.match(/^\s*map\s+\w+,.*\bFISHGROUP_POND\b/gm)!.length;
    expect(body.sharing.fishGroup).toMatchObject({ name: "FISHGROUP_POND" });
    expect(body.sharing.fishGroup.usedBy).toHaveLength(users);
    expect(body.sharing.fishGroup.usedBy).toContain(A);
    expect(body.sharing.timeGroups.find((t: any) => t.index === 6).rodRows).toBeGreaterThanOrEqual(1);
    expect(body.treemon.tree).toMatchObject({ setConst: "TREEMON_SET_ROUTE", index: 3 });
    expect(body.treemon.tree.common[0]).toMatchObject({ index: 0, percent: 50 });
    expect(body.sharing.treemonSets[0].tree).toEqual(expect.arrayContaining(["ROUTE_30", "ROUTE_31"]));
    expect(body.roam.rows.find((r: any) => r.startMap === "ROUTE_29").jumps).toEqual(["ROUTE_30", "ROUTE_46"]);
    expect(body.sharing.roam.find((r: any) => r.startMap === "ROUTE_29").targetOf).toBeGreaterThanOrEqual(1);
    expect(body.sharing.roam.find((r: any) => r.startMap === "ROUTE_30").targetOf).toBe(2); // ROUTE_29 and ROUTE_31 list it
    expect(body.contest.rows).toHaveLength(11);
    expect(body.contest.rows[10].percent).toBe(-1);
    expect(JSON.stringify(body.sources)).toContain("LEDYBA");
    expect(body.speciesList.length).toBeGreaterThan(100);
    // GET opened nothing: a closed session answers `events: null`, a clean open one carries the map's events.
    expect((await sessionOf(A)).events).toBeNull();
    expect((await post(`/api/edit/${A}/undo`)).body.events).toBeNull();
  });

  // Each op: staged payload changes, the disk file does not until the commit, then ONLY the target line(s) change on disk.
  const cases: { name: string; map?: string; file: string; body: (sp: string) => Record<string, unknown>; after: RegExp[] }[] = [
    { name: "slot", file: J_GRASS, body: sp => ({ op: "slot", file: J_GRASS, mapId: "ROUTE_30", kind: "grass", time: "morn", slot: 0, level: 7, species: sp }), after: [/^\s*db 7, ALAKAZAM\b/] },
    { name: "rate (grass, day)", file: J_GRASS, body: () => ({ op: "rate", file: J_GRASS, mapId: "ROUTE_30", kind: "grass", time: "day", percent: 12 }), after: [/10 percent,\s*12 percent,\s*10 percent/] },
    { name: "rate (water)", file: J_WATER, body: () => ({ op: "rate", file: J_WATER, mapId: "ROUTE_30", kind: "water", percent: 5 }), after: [/^\s*db 5 percent/] },
    { name: "fishRod probabilities [60,25,15]", file: FISH, body: () => ({ op: "fishRod", groupIndex: 3, rod: "old", probabilities: [60, 25, 15] }), after: [/^\s*db\s+60 percent \+ 1,\s*MAGIKARP/] },
    { name: "fishTime", file: FISH, body: sp => ({ op: "fishTime", index: 6, day: { species: sp, level: 25 } }), after: [/^\s*db ALAKAZAM,\s*25,/] },
    { name: "fishChance", file: FISH, body: () => ({ op: "fishChance", groupIndex: 3, percent: 60 }), after: [/fishgroup\s+60 percent \+ 1,\s*\.Pond_Old/] },
    { name: "treemonList", file: TREEMONS, body: () => ({ op: "treemonList", setIndex: 3, list: "common", percents: [45, 20, 15, 10, 5, 5], rows: [{ index: 0, level: 12 }] }), after: [/^\s*db 45, HOOTHOOT,\s*12/, /^\s*db 20, SPINARAK/] },
    { name: "treemonMap", file: TREEMON_MAPS, body: () => ({ op: "treemonMap", table: "tree", setConst: "TREEMON_SET_TOWN", mapId: "ROUTE_31" }), after: [/treemon_map ROUTE_30,\s*TREEMON_SET_TOWN/] },
    { name: "roam", file: ROAM, body: () => ({ op: "roam", startMap: "ROUTE_29", jumpIndex: 1, mapId: "ROUTE_45" }), after: [/roam_map ROUTE_29, ROUTE_30, ROUTE_45/] },
    { name: "contest", file: CONTEST, body: () => ({ op: "contest", percents: [25, 15, 10, 10, 5, 5, 10, 10, 5, 5], rows: [{ index: 0, minLevel: 8 }] }), after: [/^\s*db 25, CATERPIE,\s*8,\s*18/, /^\s*db 15, WEEDLE,\s*7,\s*18/] },
  ];
  for (const c of cases) {
    it(`op ${c.name}: stages into the payload, the file is untouched until commit, then only the target line changes`, async () => {
      const sp = await species("ALAKAZAM");
      const before = disk(c.file);
      const strip = (b: any) => JSON.stringify({ ...b, speciesList: 0, session: undefined, pending: undefined });
      const payloadBefore = strip(await enc(A));
      const r = await op(A, c.body(sp));
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.pending).toContain(c.file);
      expect(r.body.session).toMatchObject({ isDirty: true, canUndo: true });
      expect(strip(r.body)).not.toBe(payloadBefore);
      expect(disk(c.file)).toBe(before); // staged only
      expect((await enc(A)).pending).toContain(c.file);
      const plan = await save(A);
      expect(JSON.stringify(plan.changes)).toContain(c.file.split("/").pop()!);
      const after = disk(c.file);
      const diff = changedLines(before, after);
      expect(diff).toHaveLength(c.after.length);
      diff.forEach(([, line], i) => expect(line).toMatch(c.after[i]!));
      expect((await sessionOf(A)).isDirty).toBe(false); // commit closed the session
      expect((await enc(A)).pending).toEqual([]);
    }, 60_000);
  }

  it("a staged slot edit shows in sources and percentages (E8), and undo restores constEdits", async () => {
    const before = await enc(A);
    // A species this map's sources do not mention yet (ALAKAZAM is already in Route30's tables, so it cannot prove the edit shows).
    const taken = JSON.stringify(before.sources);
    const sp: string = before.speciesList.find((x: string) => !taken.includes(`"${bare(x)}"`));
    expect(sp).toBeDefined();
    const edited = await op(A, { op: "slot", file: J_GRASS, mapId: "ROUTE_30", kind: "grass", time: "nite", slot: 2, species: sp });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(bare(edited.body.tables.find((t: any) => t.kind === "grass").rows.nite[2].species)).toBe(bare(sp));
    expect(JSON.stringify(edited.body.sources)).toContain(`"${bare(sp)}"`);
    expect(taken).not.toContain(`"${bare(sp)}"`);
    const undone = await post(`/api/edit/${A}/undo`);
    expect(undone.body).toMatchObject({ isDirty: false, canUndo: false, canRedo: true });
    expect(await enc(A)).toEqual(before);
    expect((await post(`/api/edit/${A}/redo`)).body.isDirty).toBe(true);
    expect(bare((await enc(A)).tables.find((t: any) => t.kind === "grass").rows.nite[2].species)).toBe(bare(sp));
  });

  it("setting a value to itself pushes no undo command and leaves a fresh session clean", async () => {
    const same = await op(A, { op: "rate", file: J_GRASS, mapId: "ROUTE_30", kind: "grass", time: "morn", percent: 10 });
    expect(same.status, JSON.stringify(same.body)).toBe(200);
    expect(same.body.session).toMatchObject({ isDirty: false, canUndo: false });
    expect(same.body.pending).toEqual([]);
    // The no-op opened the session and must not leave it behind (same rule as a refusal).
    expect((await sessionOf(A)).events).toBeNull();
    expect(s.h.dirtyMaps()).toEqual([]);
  });

  it("refusals answer 400 with the core code and leave the session and the files exactly as they were", async () => {
    expect((await op(A, { op: "slot", file: J_GRASS, mapId: "ROUTE_30", kind: "grass", time: "morn", slot: 1, level: 9 })).status).toBe(200);
    const sp = await species("ALAKAZAM");
    const sessionBefore = await sessionOf(A), diskBefore = disk(J_GRASS), dirty = s.h.dirtyMaps();
    const refused: [Record<string, unknown>, string][] = [
      [{ op: "slot", file: J_GRASS, mapId: "ROUTE_30", kind: "grass", time: "morn", slot: 0, species: `${sp}X` }, "UNKNOWN_SPECIES"],
      [{ op: "slot", file: J_GRASS, mapId: "ROUTE_30", kind: "grass", time: "morn", slot: 0, level: 0 }, "BAD_LEVEL_RANGE"],
      [{ op: "rate", file: J_GRASS, mapId: "ROUTE_30", kind: "grass", time: "morn", percent: 101 }, "BAD_RATE"],
      [{ op: "treemonMap", table: "tree", setConst: "TREEMON_SET_NOPE" }, "UNKNOWN_SET"],
      [{ op: "roam", startMap: "ROUTE_29", jumpIndex: 0, mapId: "NOT_A_MAP" }, "UNKNOWN_MAP"],
      [{ op: "roam", startMap: "ROUTE_29", jumpIndex: 0, mapId: "ROUTE_29" }, "BAD_ROAM_TARGET"],
    ];
    for (const [body, code] of refused) {
      const r = await op(A, body);
      expect(r.status, JSON.stringify(r.body)).toBe(400);
      expect(r.body.code).toBe(code);
      expect(r.body.error).toContain(`${A}: `);
      expect(Array.isArray(r.body.closest)).toBe(true);
    }
    expect((await op(A, refused[0]![0])).body.closest).toContain(sp);
    expect(await sessionOf(A)).toEqual(sessionBefore);
    expect(disk(J_GRASS)).toBe(diskBefore);
    expect(s.h.dirtyMaps()).toEqual(dirty);
    expect((await post(`/api/edit/${A}/undo`)).body).toMatchObject({ isDirty: false, canUndo: false }); // exactly the one staged step
  });

  it("a refusal on a map with no session opens none", async () => {
    expect((await op(B, { op: "slot", file: J_GRASS, mapId: "ROUTE_31", kind: "grass", time: "morn", slot: 0, level: 0 })).status).toBe(400);
    expect(s.h.dirtyMaps()).toEqual([]);
    expect((await sessionOf(B)).events).toBeNull(); // never opened (a clean open session would carry its events)
  });

  it("client-trust refusals: another map's mapId, a file outside the six, a mismatched kind; treemonMap ignores a body mapId", async () => {
    const bodies: Record<string, unknown>[] = [
      { op: "slot", file: J_GRASS, mapId: "ROUTE_31", kind: "grass", time: "morn", slot: 0, level: 5 }, // Route31's table, edited from Route30
      { op: "slot", file: "data/wild/fish.asm", mapId: "ROUTE_30", kind: "grass", time: "morn", slot: 0, level: 5 },
      { op: "slot", file: "../outside.asm", mapId: "ROUTE_30", kind: "grass", time: "morn", slot: 0, level: 5 },
      { op: "rate", file: J_GRASS, mapId: "ROUTE_30", kind: "water", percent: 5 },
      { op: "rate", file: "data/wild/kanto_grass.asm", mapId: "ROUTE_30", kind: "grass", time: "day", percent: 5 }, // a wild file, but no ROUTE_30 table in it
    ];
    const diskBefore = [J_GRASS, "data/wild/kanto_grass.asm", FISH].map(disk);
    for (const body of bodies) {
      const r = await op(A, body);
      expect(r.status, JSON.stringify(r.body)).toBe(400);
      expect(r.body.code).toBe("WILD_UNSUPPORTED");
    }
    expect(s.h.dirtyMaps()).toEqual([]);
    expect([J_GRASS, "data/wild/kanto_grass.asm", FISH].map(disk)).toEqual(diskBefore);
    // treemonMap: the body's mapId is ignored; this map's row is the one that moves.
    const r = await op(A, { op: "treemonMap", table: "tree", setConst: "TREEMON_SET_CANYON", mapId: "ROUTE_31" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.treemon.tree.setConst).toBe("TREEMON_SET_CANYON");
    expect((await enc(B)).treemon.tree.setConst).toBe("TREEMON_SET_ROUTE");
  });

  it("bad requests: malformed path, unknown map, bad JSON, unknown op, missing or wrongly typed fields", async () => {
    expect((await get("/api/edit/%E0%A4%A/encounters")).status).toBe(400);
    expect((await get("/api/edit/NoSuchMap/encounters")).body).toEqual({ error: "no map NoSuchMap" });
    expect((await post("/api/edit/NoSuchMap/encounters", { op: "rate" })).status).toBe(404);
    expect((await post(url(A), "{nope")).status).toBe(400);
    expect((await post(url(A), "[1]")).status).toBe(400);
    expect((await op(A, {})).status).toBe(400);
    expect((await op(A, { op: "explode" })).status).toBe(400);
    const bads: Record<string, unknown>[] = [
      { op: "slot", file: J_GRASS, mapId: "ROUTE_30", kind: "grass", time: "morn", slot: "0", level: 5 },
      { op: "slot", file: J_GRASS, mapId: "ROUTE_30", kind: "grass", time: "noon", slot: 0, level: 5 },
      { op: "slot", file: J_GRASS, mapId: "ROUTE_30", kind: "lava", time: "morn", slot: 0, level: 5 },
      { op: "slot", file: J_GRASS, kind: "grass", time: "morn", slot: 0, level: 5 },
      { op: "slot", file: 5, mapId: "ROUTE_30", kind: "grass", slot: 0 },
      { op: "fishRod", groupIndex: 3, rod: "mega" },
      { op: "fishRod", groupIndex: 3, rod: "old", probabilities: "60" },
      { op: "fishRod", groupIndex: 3, rod: "old", probabilities: [60, "25", 15] },
      { op: "fishTime", index: "6" },
      { op: "fishChance", groupIndex: 3 },
      { op: "treemonList", setIndex: 3, list: "rarest" },
      { op: "treemonMap", table: "bush", setConst: "TREEMON_SET_TOWN" },
      { op: "roam", startMap: "ROUTE_29", jumpIndex: 0 },
      { op: "contest", rows: [5] },
      { op: "contest", percents: {} },
    ];
    for (const body of bads) {
      const r = await op(A, body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.body.error).toEqual(expect.any(String));
    }
    expect(s.h.dirtyMaps()).toEqual([]); // none of that staged or opened anything
  });

  describe("shared-file ownership (B is refused while A holds the file; A may keep editing; after A saves B may edit)", () => {
    const J_GRASS_CASE = { file: J_GRASS, a: { op: "slot", file: J_GRASS, mapId: "ROUTE_30", kind: "grass", time: "morn", slot: 0, level: 6 }, b: { op: "slot", file: J_GRASS, mapId: "ROUTE_31", kind: "grass", time: "morn", slot: 0, level: 9 }, more: { op: "slot", file: J_GRASS, mapId: "ROUTE_30", kind: "grass", time: "morn", slot: 1, level: 8 } };
    const ownership: { name: string; file: string; mapA?: string; mapB?: string; a: Record<string, unknown>; b: Record<string, unknown>; more: Record<string, unknown> }[] = [
      { name: "fish.asm", file: FISH, a: { op: "fishChance", groupIndex: 3, percent: 55 }, b: { op: "fishChance", groupIndex: 3, percent: 56 }, more: { op: "fishChance", groupIndex: 3, percent: 57 } },
      { name: "a grass file shared by two maps", ...J_GRASS_CASE },
      { name: "swarm_grass.asm", file: SWARM_GRASS, mapA: SWARM_A, mapB: SWARM_B,
        a: { op: "slot", file: SWARM_GRASS, mapId: "DARK_CAVE_VIOLET_ENTRANCE", kind: "grass", time: "morn", slot: 0, level: 6 },
        b: { op: "slot", file: SWARM_GRASS, mapId: "ROUTE_35", kind: "grass", time: "morn", slot: 0, level: 9 },
        more: { op: "slot", file: SWARM_GRASS, mapId: "DARK_CAVE_VIOLET_ENTRANCE", kind: "grass", time: "morn", slot: 1, level: 8 } },
      { name: "a water file (johto_water.asm)", file: J_WATER,
        a: { op: "rate", file: J_WATER, mapId: "ROUTE_30", kind: "water", percent: 9 },
        b: { op: "rate", file: J_WATER, mapId: "ROUTE_31", kind: "water", percent: 11 },
        more: { op: "rate", file: J_WATER, mapId: "ROUTE_30", kind: "water", percent: 10 } },
      { name: "treemons.asm", file: TREEMONS, a: { op: "treemonList", setIndex: 3, list: "common", rows: [{ index: 2, level: 11 }] }, b: { op: "treemonList", setIndex: 3, list: "common", rows: [{ index: 3, level: 12 }] }, more: { op: "treemonList", setIndex: 3, list: "common", rows: [{ index: 4, level: 13 }] } },
      { name: "treemon_maps.asm", file: TREEMON_MAPS, a: { op: "treemonMap", table: "tree", setConst: "TREEMON_SET_CANYON" }, b: { op: "treemonMap", table: "tree", setConst: "TREEMON_SET_CANYON" }, more: { op: "treemonMap", table: "tree", setConst: "TREEMON_SET_LAKE" } },
      { name: "roammon_maps.asm", file: ROAM, a: { op: "roam", startMap: "ROUTE_29", jumpIndex: 1, mapId: "ROUTE_44" }, b: { op: "roam", startMap: "ROUTE_30", jumpIndex: 0, mapId: "ROUTE_32" }, more: { op: "roam", startMap: "ROUTE_29", jumpIndex: 1, mapId: "ROUTE_43" } },
      { name: "bug_contest_mons.asm", file: CONTEST, a: { op: "contest", rows: [{ index: 0, minLevel: 9 }] }, b: { op: "contest", rows: [{ index: 1, minLevel: 9 }] }, more: { op: "contest", rows: [{ index: 2, minLevel: 10 }] } },
    ];
    for (const c of ownership) {
      it(c.name, async () => {
        const ma = c.mapA ?? A, mb = c.mapB ?? B;
        expect((await op(ma, c.a)).status).toBe(200);
        const text = disk(c.file);
        const refused = await op(mb, c.b);
        expect(refused.status, JSON.stringify(refused.body)).toBe(409);
        expect(refused.body.code).toBe("NOT_OWNER");
        expect(refused.body.error).toContain(ma);
        expect(refused.body.error).toContain(c.file);
        expect(disk(c.file)).toBe(text);
        expect((await sessionOf(mb)).isDirty).toBe(false);
        expect((await enc(mb)).pending).toEqual([]);
        expect(s.h.dirtyMaps()).toEqual([ma]); // the refused op opened no session
        expect((await op(ma, c.more)).status).toBe(200); // the owner keeps editing
        await save(ma);
        const allowed = await op(mb, c.b); // the stale-baseline concern is gone: B stages against the saved file
        expect(allowed.status, JSON.stringify(allowed.body)).toBe(200);
        expect(allowed.body.pending).toContain(c.file);
        await post(`/api/edit/${mb}/discard`);
      }, 60_000);
    }
  });

  /** A grass level change on A's johto table (morn slot 1) that is a real change, with the level it started at. */
  async function grassLevels(map: string, mapId: string, slot: number) {
    const current: number = (await enc(map)).tables.find((t: any) => t.kind === "grass" && !t.swarm).rows.morn[slot].level;
    const body = (level: number) => ({ op: "slot", file: J_GRASS, mapId, kind: "grass", time: "morn", slot, level });
    return { original: current, body, changed: current === 9 ? 8 : 9 };
  }

  it("a redo whose restored wild baseline another map has saved past is refused FILE_CHANGED, and the stack is untouched", async () => {
    const original = disk(J_GRASS);
    try {
      const a = await grassLevels(A, "ROUTE_30", 1);
      expect((await op(A, a.body(a.changed))).status).toBe(200);
      expect((await post(`/api/edit/${A}/undo`)).status).toBe(200); // A holds nothing
      const b = await grassLevels(B, "ROUTE_31", 0);
      expect((await op(B, b.body(b.changed))).status).toBe(200);
      await save(B); // disk moves past A's held baseline; B's session closes
      const before = await sessionOf(A);
      expect(before).toMatchObject({ canRedo: true });
      const redo = await post(`/api/edit/${A}/redo`);
      expect(redo.status, JSON.stringify(redo.body)).toBe(409);
      expect(redo.body.code).toBe("FILE_CHANGED");
      expect(await sessionOf(A)).toEqual(before); // same stack, same flags
    } finally {
      writeFileSync(`${tmp}/${J_GRASS}`, original);
    }
  });

  it("an undo whose restored wild baseline another map has saved past is refused FILE_CHANGED, and the stack is untouched", async () => {
    const original = disk(J_GRASS);
    try {
      const a = await grassLevels(A, "ROUTE_30", 1);
      expect((await op(A, a.body(a.changed))).status).toBe(200);
      expect((await op(A, a.body(a.original))).status).toBe(200); // back to the disk value: A holds nothing now
      const b = await grassLevels(B, "ROUTE_31", 0);
      expect((await op(B, b.body(b.changed))).status).toBe(200);
      await save(B); // disk moves past A's held baseline; B's session closes
      const before = await sessionOf(A);
      expect(before).toMatchObject({ canUndo: true });
      const undo = await post(`/api/edit/${A}/undo`);
      expect(undo.status, JSON.stringify(undo.body)).toBe(409);
      expect(undo.body.code).toBe("FILE_CHANGED");
      expect(await sessionOf(A)).toEqual(before); // same stack, same flags
    } finally {
      writeFileSync(`${tmp}/${J_GRASS}`, original);
    }
  });

  it("a redo that would bring back a staged wild file is refused while another map holds it, and changes nothing", async () => {
    expect((await op(A, { op: "fishChance", groupIndex: 3, percent: 55 })).status).toBe(200); // A stages fish.asm
    expect((await post(`/api/edit/${A}/undo`)).status).toBe(200); // A no longer holds it
    expect((await op(B, { op: "fishChance", groupIndex: 3, percent: 56 })).status).toBe(200); // B stages it
    const before = await sessionOf(A);
    expect(before).toMatchObject({ canRedo: true });
    const redo = await post(`/api/edit/${A}/redo`);
    expect(redo.status, JSON.stringify(redo.body)).toBe(409);
    expect(redo.body.code).toBe("NOT_OWNER");
    expect(redo.body.error).toContain(B);
    expect(redo.body.error).toContain(FISH);
    expect(await sessionOf(A)).toEqual(before); // same stack, same flags
    expect((await enc(A)).pending).toEqual([]);
    expect(s.h.dirtyMaps()).toEqual([B]);
  });

  it("an undo that would bring back a staged wild file is refused while another map holds it, and changes nothing", async () => {
    const a = await grassLevels(A, "ROUTE_30", 1);
    expect((await op(A, a.body(a.changed))).status).toBe(200);
    expect((await op(A, a.body(a.original))).status).toBe(200); // back to the disk value: A holds nothing now
    expect((await enc(A)).pending).toEqual([]);
    const b = await grassLevels(B, "ROUTE_31", 0);
    expect((await op(B, b.body(b.changed))).status).toBe(200); // B stages the same file
    const before = await sessionOf(A);
    expect(before).toMatchObject({ canUndo: true });
    const undo = await post(`/api/edit/${A}/undo`);
    expect(undo.status, JSON.stringify(undo.body)).toBe(409);
    expect(undo.body.code).toBe("NOT_OWNER");
    expect(undo.body.error).toContain(B);
    expect(await sessionOf(A)).toEqual(before);
    expect((await enc(A)).pending).toEqual([]);
    expect(s.h.dirtyMaps().sort()).toEqual([A, B]);
  });

  it("the payload shows a map's swarm fishing group like the main one, with its sharing counts", async () => {
    const body = await enc(SWARM_FISH_MAP);
    expect(body.fishing).toMatchObject({ groupName: "FISHGROUP_QWILFISH" });
    expect(body.swarmFishing).toMatchObject({ groupName: "FISHGROUP_QWILFISH_SWARM", groupIndex: 5 });
    expect(body.swarmFishing.chance.percent).toBe(50);
    expect(body.swarmFishing.rods.map((r: any) => r.rod)).toEqual(["old", "good", "super"]);
    expect(body.swarmFishing.rods[0].rows.map((r: any) => r.percent)).toEqual([70, 15, 15]);
    expect(body.swarmFishing.timeGroups.map((t: any) => t.index)).toEqual([10, 11]); // .Qwilfish_Swarm_Good / _Super
    // A swarm group has no maps.asm row of its own: its users are the maps of the main group that
    // swaps to it (FISH_SWARM_OF), so the oracle walks maps.asm for FISHGROUP_QWILFISH's rows.
    const mapsAsm = readFileSync(`${GBC_SUBJECT_ROOT}/data/maps/maps.asm`, "utf8");
    const users = (group: string) => [...mapsAsm.matchAll(new RegExp(String.raw`^\s*map\s+(\w+),.*\b${group}\b`, "gm"))].map(m => m[1]!);
    const mainUsers = users("FISHGROUP_QWILFISH");
    expect(mainUsers.length).toBeGreaterThan(0);
    expect(body.sharing.swarmFishGroup).toEqual({ name: "FISHGROUP_QWILFISH_SWARM", usedBy: mainUsers });
    expect(body.sharing.swarmFishGroup.usedBy).toContain(SWARM_FISH_MAP);
    expect(body.sharing.fishGroup.usedBy).toEqual([SWARM_FISH_MAP]);
    expect(body.sharing.fishGroup.usedBy).toHaveLength(users("FISHGROUP_QWILFISH").length);
    expect(body.sharing.timeGroups.map((t: any) => t.index)).toEqual(expect.arrayContaining([10, 11]));
    // A map without a swarm variant shows none.
    const plain = await enc(A);
    expect(plain.swarmFishing).toBeNull();
    expect(plain.sharing.swarmFishGroup).toBeNull();
  });

  it("after a commit a fishing edit shows in every payload that reads it (E10, fish.asm)", async () => {
    const before = await enc(B); // primes the wild cache; B shares fishing group POND with A
    expect(before.fishing.rods[0].rows.map((r: any) => r.percent)).not.toEqual([50, 30, 20]);
    expect((await op(A, { op: "fishRod", groupIndex: 3, rod: "old", probabilities: [50, 30, 20] })).status).toBe(200);
    expect((await enc(B)).fishing.rods[0].rows.map((r: any) => r.percent)).toEqual(before.fishing.rods[0].rows.map((r: any) => r.percent)); // staged in A only
    await save(A);
    expect((await enc(B)).fishing.rods[0].rows.map((r: any) => r.percent)).toEqual([50, 30, 20]);
    expect((await enc(A)).fishing.rods[0].rows.map((r: any) => r.percent)).toEqual([50, 30, 20]);
  }, 60_000);

  it("the commit hook list names every cache a wild commit can stale", () => {
    const names = s.h.family === "gbc" ? s.h.commitHookNames?.() : undefined;
    expect(names).toEqual(expect.arrayContaining(["symbols", "options", "render", "warp", "coverage", "wild"]));
  });

  it("after a commit /api/encounters and /api/coverage answer the NEW data without a restart (E10)", async () => {
    const coverageBefore = (await get("/api/coverage")).body;
    const hubBefore = (await get(`/api/encounters/${A}`)).body;
    const editorList: string[] = (await enc(A)).speciesList;
    const fresh = editorList.find(x => coverageBefore.unusedSpecies.includes(x));
    expect(fresh, "an unused species").toBeDefined();
    expect(JSON.stringify(hubBefore)).not.toContain(fresh!);
    const r = await op(A, { op: "slot", file: J_GRASS, mapId: "ROUTE_30", kind: "grass", time: "day", slot: 0, species: fresh });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await get("/api/coverage")).body.unusedSpecies).toContain(fresh); // staged only: the hub still reads disk
    await save(A);
    const hubAfter = (await get(`/api/encounters/${A}`)).body;
    expect(hubAfter).not.toEqual(hubBefore);
    expect(JSON.stringify(hubAfter)).toContain(fresh!);
    expect((await get("/api/coverage")).body.unusedSpecies).not.toContain(fresh);
    expect(JSON.stringify((await enc(A)).sources)).toContain(fresh!);
    expect((await enc(A)).pending).toEqual([]);
  }, 120_000);

  it("a project whose treemons.asm does not parse (data-less set label) answers 200 unavailable, and edits are refused 400", async () => {
    extraTmp = copyGbcSubjectToTemp().replace(/\\/g, "/");
    const file = `${extraTmp}/${TREEMONS}`;
    const text = readFileSync(file, "utf8");
    expect(text).toMatch(/dw TreeMonSet_City\b/);
    // The reference pokecrystal's shape: table entry 0 names a label whose body holds no data.
    writeFileSync(file, text.replace(/dw TreeMonSet_City\b/, "dw TreeMonSet_None").replace(/^TreeMonSet_City:/m, "TreeMonSet_None:\n; no encounter data\n\nTreeMonSet_City:"));
    extra = await start(extraTmp);
    const x = api(extra);
    const got = await x.get(url(A));
    expect(got.status, JSON.stringify(got.body)).toBe(200);
    expect(got.body).toMatchObject({ unavailable: true, tables: [], sources: [], fishing: null });
    expect(got.body.defects.length).toBeGreaterThan(0);
    expect(got.body.defects[0]).toMatchObject({ kind: "build" });
    expect(got.body.defects[0].message).toContain("do not parse");
    const refused = await x.post(url(A), { op: "slot", file: J_GRASS, mapId: "ROUTE_30", kind: "grass", time: "morn", slot: 0, level: 5 });
    expect(refused.status, JSON.stringify(refused.body)).toBe(400);
    expect(extra.h.dirtyMaps()).toEqual([]);
    expect(readFileSync(`${extraTmp}/${J_GRASS}`, "utf8")).toBe(readFileSync(`${GBC_SUBJECT_ROOT}/${J_GRASS}`, "utf8"));
  }, 120_000);
});
