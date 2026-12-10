import { afterAll, beforeAll, expect } from "vitest";
import { itWithCorpus as it, SUBJECT_ROOT } from "../helpers/corpus.js";
import { copyFileSync, existsSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { copyGbaAddEventProject, removeGbaTemp } from "../helpers/gbaTempProject.js";
import { subjectSnapshot } from "../helpers/subjectSnapshot.js";
import { GBA_EXTRA_COPY, GBA_TRAINER_RELS, gbaAbs, gbaFiles, gbaRequest } from "../helpers/trainerBuildFixtures.js";
import { freeGbaSlots, loadGbaEventOptions } from "../../src/addEvent/gbaOptions.js";
import { buildGbaAddEvent, type GbaAddCtx } from "../../src/addEvent/gbaBuild.js";
import { AddEventRefusal, type AddEventForm } from "../../src/addEvent/types.js";
import { openProject } from "../../src/project.js";
import { parseBlocks } from "../../src/load/blocks.js";
import { parseMap, type MapData } from "../../src/load/maps.js";
import { addEvent } from "../../src/edit/events.js";
import { parseGbaCharmap } from "../../src/signs/charmap.js";
import { addGbaTrainer, type AddGbaTrainerFiles, type AddGbaTrainerRequest } from "../../src/trainers/addGbaTrainer.js";
import { readGbaOpponents } from "../../src/trainers/gbaTrainers.js";
import { applyScriptAppend, commitSave, planSave, prepareSave, type EditSession, type ScriptReplace } from "../../src/write/save.js";
import type { AtomicEntry, AtomicIo } from "../../src/write/atomic.js";

const INC = "data/maps/Route101/scripts.inc";
let root: string, inc: string, map: MapData, ctx: GbaAddCtx, files: AddGbaTrainerFiles, request: AddGbaTrainerRequest;
const cleanup: string[] = [];
beforeAll(() => {
  const snap = subjectSnapshot().gba!;
  root = copyGbaAddEventProject(GBA_EXTRA_COPY);
  inc = readFileSync(join(root, INC), "utf8");
  map = parseMap(readFileSync(join(root, "data/maps/Route101/map.json"), "utf8"));
  files = gbaFiles(root);
  request = gbaRequest(files);
  ctx = { options: loadGbaEventOptions(snap),
    mapOptions: { entryPoints: ["Route101_EventScript_Youngster", "0x0"], localScripts: ["Route101_EventScript_Youngster"],
      localTexts: ["Route101_Text_TakeTiredPokemonToPokeCenter"], scenes: [], warps: [] },
    root, mapName: "Route101", tileElevation: 5, freeFlags: freeGbaSlots(snap, "FLAG"), freeVars: freeGbaSlots(snap, "VAR"),
    scriptReplaces: [], check: () => ({ taken: false }),
    charmap: parseGbaCharmap(readFileSync(join(root, "charmap.txt"), "utf8")) };
});
afterAll(() => { if (root) removeGbaTemp(root); for (const dir of cleanup.splice(0)) removeGbaTemp(dir); });

const texts = { seen: { mode: "new", text: "Seen!" }, beaten: { mode: "new", text: "Beaten!" }, after: { mode: "new", text: "After!" } } as const;
/** A trainer form; `trainer` is deliberately a DIFFERENT trainer so a builder that ignored newTrainer would show it. */
const trainerForm = (newTrainer?: AddGbaTrainerRequest, trainer = "TRAINER_RICK"): AddEventForm => ({
  kind: "object", x: 3, y: 4, objectType: "trainer",
  fields: { sprite: "OBJ_EVENT_GFX_YOUNGSTER", movement: "MOVEMENT_TYPE_FACE_DOWN", trainer, sightRange: "4" },
  texts: { ...texts }, ...(newTrainer ? { newTrainer } : {}) });
const build = (form: AddEventForm, context: GbaAddCtx = ctx, source: string | null = inc, m: MapData = map) => buildGbaAddEvent(m, source, form, context);
/** The patcher called directly on the disk text: the independent oracle for every `after`. */
const oracle = (over: Partial<Record<string, string>> = {}, req: AddGbaTrainerRequest = request) => {
  const result = addGbaTrainer(gbaFiles(root, over), req);
  if (!result.ok) throw new Error(`oracle refused: ${result.code} ${result.message}`);
  return result;
};
const textOf = (r: { scriptAppends: { text: string }[] }) => r.scriptAppends.map((a) => a.text).join("\n").replace(/\r\n/g, "\n");
const secondRequest = (): AddGbaTrainerRequest => ({ ...request, constant: "TRAINER_POKEMAP_TEST_TWO", name: "NEWBIE2" });
const relOf = (path: string) => GBA_TRAINER_RELS.find((rel) => gbaAbs(root, rel) === path)!;
function refuses(code: string, fn: () => unknown, message?: string) {
  let thrown: unknown;
  try { fn(); } catch (e) { thrown = e; }
  expect(thrown, `expected a ${code} refusal`).toBeInstanceOf(AddEventRefusal);
  expect(thrown).toMatchObject({ code });
  if (message) expect((thrown as Error).message).toContain(message);
}

it("newTrainer stages exactly the three trainer files as absolute scriptReplaces: before is the disk text, after is the patcher output", () => {
  const expected = oracle();
  const r = build(trainerForm(request));
  expect(r.scriptReplaces.map((e) => e.path).sort()).toEqual(GBA_TRAINER_RELS.map((rel) => gbaAbs(root, rel)).sort());
  for (const edit of expected.edits) {
    const got = r.scriptReplaces.find((e) => e.path === edit.path)!;
    expect(got, edit.path).toBeDefined();
    expect(got.before).toBe(edit.before);
    expect(got.before).toBe(readFileSync(edit.path, "utf8"));
    expect(got.after).toBe(edit.after);
    expect(got.after).not.toBe(got.before);
  }
});
it("newTrainer points trainerbattle_single at the new define and ignores fields.trainer, even an invalid one", () => {
  const expected = oracle();
  for (const trainer of ["TRAINER_RICK", "TRAINER_NOT_IN_ANY_LIST"]) {
    const r = build(trainerForm(request, trainer));
    const text = textOf(r);
    expect(text).toContain(`trainerbattle_single ${expected.define}, Route101_Text_PokemapObject1Intro, Route101_Text_PokemapObject1Defeated`);
    expect(text).not.toContain(trainer);
    expect(r.value).toMatchObject({ trainer_type: "TRAINER_TYPE_NORMAL", trainer_sight_or_berry_tree_id: "4", flag: "0" });
  }
});
it("newTrainer adds the define and the party array name to newNames next to the script and text labels", () => {
  const expected = oracle();
  const r = build(trainerForm(request));
  expect(r.newNames).toContain(expected.define);
  expect(r.newNames).toContain(expected.partyName);
  expect(r.newNames).toContain("Route101_EventScript_PokemapObject1");
  expect(new Set(r.newNames).size).toBe(r.newNames.length);
});
it("a new trainer is not in options.trainers, and without newTrainer the old option check still refuses an unknown trainer and stages no file", () => {
  const expected = oracle();
  build(trainerForm(request));
  expect(ctx.options.trainers.map((t) => t.id)).not.toContain(expected.define);
  refuses("BAD_OPTION", () => build(trainerForm(undefined, "TRAINER_NOT_IN_ANY_LIST")), "invalid trainer");
  const plain = build(trainerForm(undefined, "TRAINER_RICK"));
  expect(textOf(plain)).toContain("trainerbattle_single TRAINER_RICK,");
  expect(plain.scriptReplaces).toEqual([]);
});
it("two newTrainer builds in a row keep one entry per path, the original before, consecutive ids and a count bumped twice", () => {
  const first = build(trainerForm(request));
  const req2 = secondRequest();
  const next = build(trainerForm(req2), { ...ctx, scriptReplaces: first.scriptReplaces }, applyScriptAppend(inc, first.scriptAppends[0]!));
  const chained = addGbaTrainer(gbaFiles(root, Object.fromEntries(first.scriptReplaces.map((e) => [relOf(e.path), e.after]))), req2);
  expect(chained.ok).toBe(true);
  if (!chained.ok) return;
  expect(next.scriptReplaces).toHaveLength(3);
  expect(new Set(next.scriptReplaces.map((e) => e.path)).size).toBe(3);
  for (const edit of next.scriptReplaces) {
    expect(edit.before, edit.path).toBe(readFileSync(edit.path, "utf8"));
    expect(edit.after).toBe(chained.edits.find((c) => c.path === edit.path)!.after);
  }
  const opponents = next.scriptReplaces.find((e) => e.path === gbaAbs(root, GBA_TRAINER_RELS[0]))!;
  const before = readGbaOpponents(opponents.before), after = readGbaOpponents(opponents.after);
  const added = after.trainers.filter((d) => !before.trainers.some((b) => b.name === d.name));
  expect(added.map((d) => d.name)).toEqual([request.constant, req2.constant]);
  expect(added.map((d) => d.id)).toEqual([before.trainersCount!.value, before.trainersCount!.value + 1]);
  expect(after.trainersCount!.value).toBe(before.trainersCount!.value + 2);
  expect(after.maxTrainersCount!.value).toBe(before.maxTrainersCount!.value);
  expect(next.newNames).toContain(req2.constant);
  expect(next.newNames).toContain("Route101_EventScript_PokemapObject2");
});
it("a staged opponents.h entry in ctx.scriptReplaces wins over the disk text and keeps its original before", () => {
  const path = gbaAbs(root, GBA_TRAINER_RELS[0]);
  const diskText = readFileSync(path, "utf8");
  const marked = diskText + "\n// staged-by-an-earlier-add\n";
  const r = build(trainerForm(request), { ...ctx, scriptReplaces: [{ path, before: diskText, after: marked }] });
  expect(r.scriptReplaces.filter((e) => e.path === path)).toHaveLength(1);
  const edit = r.scriptReplaces.find((e) => e.path === path)!;
  expect(edit.before).toBe(diskText);
  expect(edit.after).toContain("// staged-by-an-earlier-add");
  expect(edit.after).toBe(oracle({ [GBA_TRAINER_RELS[0]]: marked }).edits[0]!.after);
});
it("newTrainer keeps a staged flags.h entry untouched next to the three trainer entries", () => {
  const flagsPath = gbaAbs(root, "include/constants/flags.h");
  const flags = readFileSync(flagsPath, "utf8");
  const staged: ScriptReplace[] = [{ path: flagsPath, before: flags, after: flags + "\n// staged\n" }];
  const r = build(trainerForm(request), { ...ctx, scriptReplaces: staged });
  expect(r.scriptReplaces).toHaveLength(4);
  expect(r.scriptReplaces.find((e) => e.path === flagsPath)).toEqual(staged[0]);
});
it("refuses NO_TRAINER_SLOT with the patcher's code and message, returning nothing partial", () => {
  const dir = copyGbaAddEventProject(GBA_EXTRA_COPY); cleanup.push(dir);
  const path = join(dir, GBA_TRAINER_RELS[0]);
  const text = readFileSync(path, "utf8");
  const max = /#define[ \t]+MAX_TRAINERS_COUNT[ \t]+(\d+)/.exec(text)![1]!;
  writeFileSync(path, text.replace(/(#define[ \t]+TRAINERS_COUNT[ \t]+)\d+/, `$1${max}`));
  const expected = addGbaTrainer(gbaFiles(dir), request);
  expect(expected).toMatchObject({ ok: false, code: "NO_TRAINER_SLOT" });
  const before = structuredClone(ctx.scriptReplaces);
  refuses("NO_TRAINER_SLOT", () => build(trainerForm(request), { ...ctx, root: dir }), (expected as { message: string }).message);
  expect(ctx.scriptReplaces).toEqual(before);
});
it("refuses NAME_TAKEN for an existing trainer constant with the patcher's message", () => {
  const taken = { ...request, constant: "TRAINER_RICK" };
  const expected = addGbaTrainer(files, taken);
  expect(expected).toMatchObject({ ok: false, code: "NAME_TAKEN" });
  refuses("NAME_TAKEN", () => build(trainerForm(taken)), (expected as { message: string }).message);
});
it("refuses an empty party with BAD_PARTY, as the patcher does", () => {
  const noParty = { ...request, party: [] };
  expect(addGbaTrainer(files, noParty)).toMatchObject({ ok: false, code: "BAD_PARTY" });
  refuses("BAD_PARTY", () => build(trainerForm(noParty)));
});
const otherForms: [string, () => AddEventForm][] = [
  ["an npc", () => ({ kind: "object", objectType: "npc", x: 3, y: 4, fields: { sprite: "OBJ_EVENT_GFX_YOUNGSTER", movement: "MOVEMENT_TYPE_FACE_DOWN" },
    script: { mode: "new", label: "Route101_EventScript_PokemapObject1", text: "Hello there!" } })],
  ["an object with no objectType", () => ({ kind: "object", x: 3, y: 4, fields: { sprite: "OBJ_EVENT_GFX_YOUNGSTER", movement: "MOVEMENT_TYPE_FACE_DOWN" },
    script: { mode: "new", label: "Route101_EventScript_PokemapObject1", text: "Hello there!" } })],
  ["an item ball", () => ({ kind: "object", objectType: "itemball", x: 3, y: 4, fields: { item: "ITEM_POTION" }, flag: { mode: "new", name: "FLAG_POKEMAP_POTION" } })],
  ["a warp", () => ({ kind: "warp", x: 3, y: 4, fields: { destMap: "LittlerootTown", destWarp: "0" } })],
  ["a coord event", () => ({ kind: "coord", x: 3, y: 4, fields: {}, varName: { mode: "existing", name: ctx.options.vars[0]! },
    script: { mode: "existing", label: "Route101_EventScript_Youngster" } })],
  ["a bg sign", () => ({ kind: "bg", x: 3, y: 4, fields: { bgType: "sign" }, script: { mode: "existing", label: "Route101_EventScript_Youngster" } })],
];
it.each(otherForms)("refuses newTrainer on %s with BAD_OPTION while the same form builds without it", (_name, make) => {
  expect(() => build(make())).not.toThrow();
  const form = { ...make(), newTrainer: request } as AddEventForm;
  refuses("BAD_OPTION", () => build(form));
});
it("newTrainer does not mutate the map, the form, the script text, the ctx lists, the options or the files on disk", () => {
  const form = trainerForm(request);
  const staged: ScriptReplace[] = [{ path: gbaAbs(root, GBA_TRAINER_RELS[0]), before: files.opponents.text, after: files.opponents.text + "// x\n" }];
  const view = () => JSON.stringify({ map, form, inc, replaces: ctx.scriptReplaces, trainers: ctx.options.trainers, flags: ctx.freeFlags, entry: ctx.mapOptions, staged });
  const snapshot = view();
  build(form); build(form, { ...ctx, scriptReplaces: staged });
  expect(view()).toBe(snapshot);
  expect(gbaFiles(root)).toEqual(files);
});

// ---- Atomic save of object + trainer files (spec N12): commitSave is the one write path ----

interface SaveFixture { proj: ReturnType<typeof openProject>; session: EditSession; entries: AtomicEntry[] }
/** A session like the server's after one `create` with newTrainer, over a temp root; the subject itself is only read. */
function saveFixture(): SaveFixture {
  const source = openProject(SUBJECT_ROOT);
  const saveRoot = copyGbaAddEventProject(GBA_EXTRA_COPY); cleanup.push(saveRoot);
  const layout = source.layoutForMap("Route101");
  for (const [name, from] of [["map.bin", layout.blockdataFilepath], ["border.bin", layout.borderFilepath]] as const) {
    copyFileSync(join(SUBJECT_ROOT, from), join(saveRoot, name));
  }
  const tempLayout = { ...layout, blockdataFilepath: "map.bin", borderFilepath: "border.bin" };
  const mapPath = join(saveRoot, "data/maps/Route101/map.json");
  const originalMapJson = readFileSync(mapPath, "utf8");
  const saveMap = parseMap(originalMapJson);
  const built = build(trainerForm(request), { ...ctx, root: saveRoot }, readFileSync(join(saveRoot, INC), "utf8"), saveMap);
  const added = addEvent(saveMap, "object", built.value);
  const proj = Object.assign(Object.create(source), { paths: { ...source.paths, root: saveRoot, mapJson: () => mapPath } });
  const blocks = parseBlocks(readFileSync(join(saveRoot, "map.bin")), source.profile);
  const border = parseBlocks(readFileSync(join(saveRoot, "border.bin")), source.profile);
  const session: EditSession = {
    mapName: "Route101", layout: tempLayout, blocks, border, map: added.map, originalBlocks: structuredClone(blocks),
    originalMap: structuredClone(saveMap), originalMapJson, jsonEdits: [], insertOps: [{ ...added.insertOp }], removeOps: [],
    scriptAppends: built.scriptAppends, scriptReplaces: built.scriptReplaces, newNames: built.newNames, isDirty: true,
  };
  return { proj, session, entries: prepareSave(proj, session) };
}
const diskOf = (entries: AtomicEntry[]) => entries.map((e) => (existsSync(e.path) ? readFileSync(e.path) : null));
/** Real fs, logging every call, optionally failing the Nth rename. A temp-file write is the one with flag "wx". */
function loggingIo(failOnRename?: number) {
  const log: string[] = []; let renames = 0;
  const io: AtomicIo = {
    existsSync: (p) => existsSync(p),
    readFileSync: (p) => readFileSync(p),
    writeFileSync: (p, data, options) => { log.push(options?.flag === "wx" ? "temp" : "restore"); writeFileSync(p, data, options); },
    renameSync: (a, b) => { renames++; log.push("rename"); if (renames === failOnRename) throw new Error(`injected rename failure ${renames}`); renameSync(a, b); },
    unlinkSync: (p) => { log.push("unlink"); unlinkSync(p); },
  };
  return { io, log, renames: () => renames };
}

it("a newTrainer session plans the map, scripts and all three trainer files, and one commit writes all five entries", () => {
  const { proj, session, entries } = saveFixture();
  expect(entries).toHaveLength(5);
  const plan = planSave(proj, session);
  expect(plan.refusals).toEqual([]);
  expect(plan.changes.map((c) => c.path.replace(/\\/g, "/")).sort()).toEqual(entries.map((e) => e.path.replace(/\\/g, "/")).sort());
  for (const rel of GBA_TRAINER_RELS) expect(entries.some((e) => e.path.replace(/\\/g, "/").endsWith(`/${rel}`)), rel).toBe(true);
  const { io, log, renames } = loggingIo();
  commitSave(proj, plan, entries, io);
  expect(renames()).toBe(5);
  // One writeFilesAtomically call stages every temp file before the first rename; separate calls would interleave.
  expect(log.filter((l) => l === "temp")).toHaveLength(5);
  expect(log.lastIndexOf("temp")).toBeLessThan(log.indexOf("rename"));
  for (const e of entries) expect(readFileSync(e.path).equals(e.after), e.path).toBe(true);
});
it.each([2, 5])("a rename failure on entry %i leaves every map and trainer file byte-identical to before", (failAt) => {
  const { proj, session, entries } = saveFixture();
  const before = diskOf(entries);
  const plan = planSave(proj, session);
  const { io, renames } = loggingIo(failAt);
  expect(() => commitSave(proj, plan, entries, io)).toThrow("injected rename failure");
  expect(renames()).toBe(failAt);
  const after = diskOf(entries);
  entries.forEach((e, i) => expect(after[i]!.equals(before[i]!), e.path).toBe(true));
  for (const dir of new Set(entries.map((e) => dirname(e.path)))) {
    expect(readdirSync(dir).filter((n) => n.includes(".pokemap-tmp-")), dir).toEqual([]);
  }
});

it("newTrainer constant equal to this add's own script label is refused NAME_TAKEN", () => {
  const base = trainerForm(request);
  const form = { ...base, fields: { ...base.fields, label: request.constant } } as AddEventForm;
  refuses("NAME_TAKEN", () => build(form));
});

/** F02 (N7): an earlier staged NPC add defines `label`; a new trainer carrying that name in the same map must be refused at create time. */
const npcDefining = (label: string): AddEventForm => ({ kind: "object", objectType: "npc", x: 5, y: 6,
  fields: { sprite: "OBJ_EVENT_GFX_YOUNGSTER", movement: "MOVEMENT_TYPE_FACE_DOWN" }, script: { mode: "new", label, text: "Hello there!" } });
const afterNpc = (label: string) => {
  const first = build(npcDefining(label));
  return { source: applyScriptAppend(inc, first.scriptAppends[0]!), context: { ...ctx, scriptReplaces: first.scriptReplaces } };
};
it("F02 a new trainer constant defined by an earlier staged add in the same map is refused NAME_TAKEN", () => {
  const { source, context } = afterNpc("TRAINER_POKEMAP_DUP");
  refuses("NAME_TAKEN", () => build(trainerForm({ ...request, constant: "TRAINER_POKEMAP_DUP" }), context, source), "TRAINER_POKEMAP_DUP");
});
it("F02 the derived party array name defined by an earlier staged add in the same map is refused NAME_TAKEN", () => {
  const party = oracle().partyName;
  const { source, context } = afterNpc(party);
  refuses("NAME_TAKEN", () => build(trainerForm(request), context, source), party);
});
it("F02 a new trainer constant already known to the project name check is refused NAME_TAKEN", () => {
  const define = oracle().define;
  refuses("NAME_TAKEN", () => build(trainerForm(request), { ...ctx, check: (name) => ({ taken: name === define }) }), define);
});
