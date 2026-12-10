import { afterAll, afterEach, beforeAll, expect } from "vitest";
import { existsSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { itWithGbcCorpus as it, copyGbcSubjectToTemp, removeTemp } from "../gbc/helpers/corpus.js";
import { GBC_POINTERS_REL, GBC_TRAINER_RELS, gbcFiles, gbcRequest } from "../helpers/trainerBuildFixtures.js";
import { loadGbcEventOptions } from "../../src/addEvent/gbcOptions.js";
import { buildGbcAddEvent, type GbcAddCtx } from "../../src/addEvent/gbcBuild.js";
import { AddEventRefusal, type AddEventForm } from "../../src/addEvent/types.js";
import { openGbcProject } from "../../src/gbc/project.js";
import { buildGbcSymbolIndex } from "../../src/defects/symbols.js";
import { commitGbcSave, openGbcEditSession, planGbcSave, prepareGbcSave, type GbcEditSession } from "../../src/gbc/write/save.js";
import { parseGbcCharmap } from "../../src/signs/charmap.js";
import { addGbcTrainer, type AddGbcTrainerRequest } from "../../src/trainers/addGbcTrainer.js";
import { readGbcClassBlocks, readGbcGroups } from "../../src/trainers/gbcTrainers.js";
import type { AtomicEntry, AtomicIo } from "../../src/write/atomic.js";

let root: string, text: string, ctx: GbcAddCtx, files: Record<string, string>, request: AddGbcTrainerRequest;
const originals = new Map<string, Buffer>();
beforeAll(() => {
  root = copyGbcSubjectToTemp();
  text = readFileSync(join(root, "maps/Route29.asm"), "utf8");
  files = gbcFiles(root);
  request = gbcRequest(files);
  for (const rel of ["maps/Route29.asm", ...GBC_TRAINER_RELS]) originals.set(rel, readFileSync(join(root, rel)));
  const options = loadGbcEventOptions(root);
  ctx = { options, mapOptions: { entryPoints: ["ObjectEvent", "Route29YoungsterScript"],
    localScripts: ["Route29YoungsterScript"], localTexts: ["Route29YoungsterText"],
    scenes: ["SCENE_ROUTE29_NOOP", "SCENE_ROUTE29_CATCH_TUTORIAL"], warps: [] },
    mapConsts: new Set(options.maps), eventFlagsDisk: readFileSync(join(root, "constants/event_flags.asm"), "utf8"),
    constEdits: [], check: () => ({ taken: false }), trainerDisk: gbcFiles(root),
    charmap: parseGbcCharmap(readFileSync(join(root, "constants/charmap.asm"), "utf8")) };
});
afterEach(() => { for (const [rel, bytes] of originals) if (root) writeFileSync(join(root, rel), bytes); });
afterAll(() => { if (root) removeTemp(root); });

const texts = { seen: { mode: "new", text: "Seen!" }, beaten: { mode: "new", text: "Beaten!" }, after: { mode: "new", text: "After!" } } as const;
/** A trainer form; `trainer` is deliberately a DIFFERENT existing trainer so a builder that ignored newTrainer would show it. */
const trainerForm = (newTrainer?: AddGbcTrainerRequest, trainer = "YOUNGSTER,JOEY1"): AddEventForm => ({
  kind: "object", x: 3, y: 4, objectType: "trainer", fields: { sprite: "SPRITE_YOUNGSTER", movement: "SPRITEMOVEDATA_STANDING_DOWN", trainer },
  flag: { mode: "existing", name: "EVENT_BEAT_YOUNGSTER_JOEY" }, texts: { ...texts }, ...(newTrainer ? { newTrainer } : {}) });
const build = (form: AddEventForm, source = text, context: GbcAddCtx = ctx) => buildGbcAddEvent(source, "Route29", form, context);
/** The patcher called directly on the disk text: the independent oracle for every `after`. */
const oracle = (input: Record<string, string> = files, req: AddGbcTrainerRequest = request) => {
  const result = addGbcTrainer(input, req);
  if (!result.ok) throw new Error(`oracle refused: ${result.code} ${result.message}`);
  return result;
};
const secondRequest = (): AddGbcTrainerRequest => ({ ...request, constant: "POKEMAP_TEST_TRAINER_TWO", name: "NEWBIE2" });
function refuses(code: string, fn: () => unknown, message?: string) {
  let thrown: unknown;
  try { fn(); } catch (e) { thrown = e; }
  expect(thrown, `expected a ${code} refusal`).toBeInstanceOf(AddEventRefusal);
  expect(thrown).toMatchObject({ code });
  if (message) expect((thrown as Error).message).toContain(message);
}

it("newTrainer stages exactly trainer_constants.asm and parties.asm as relative constEdits: before is the disk text, after is the patcher output", () => {
  const expected = oracle();
  const r = build(trainerForm(request));
  expect(r.constEdits.map((e) => e.path).sort()).toEqual([...GBC_TRAINER_RELS].sort());
  expect(r.constEdits.some((e) => e.path === GBC_POINTERS_REL)).toBe(false);
  for (const edit of expected.edits) {
    const got = r.constEdits.find((e) => e.path === edit.path)!;
    expect(got, edit.path).toBeDefined();
    expect(got.before).toBe(edit.before);
    expect(got.before).toBe(readFileSync(join(root, edit.path), "utf8"));
    expect(got.after).toBe(edit.after);
    expect(got.after).not.toBe(got.before);
  }
});
it("newTrainer emits the trainer line from newId and ignores fields.trainer, even an invalid one", () => {
  const expected = oracle();
  const [cls, name] = expected.newId.split(",");
  for (const trainer of ["YOUNGSTER,JOEY1", "NOT_A_CLASS,NOT_A_TRAINER", "garbage"]) {
    const r = build(trainerForm(request, trainer));
    expect(r.text).toContain(`trainer ${cls}, ${name}, EVENT_BEAT_YOUNGSTER_JOEY, Route29PokemapObject1SeenText, Route29PokemapObject1BeatenText, 0, Route29PokemapObject1After`);
    expect(r.text).toContain("OBJECTTYPE_TRAINER");
    const ignored = `trainer ${trainer.replace(",", ", ")},`;
    expect(r.text.split(ignored).length).toBe(text.split(ignored).length);
  }
});
it("newTrainer adds the new constant to newNames next to the labels and keeps the new id out of options.trainers", () => {
  const expected = oracle();
  const r = build(trainerForm(request));
  expect(r.newNames).toContain(request.constant);
  expect(r.newNames).toContain("Route29PokemapObject1");
  expect(new Set(r.newNames).size).toBe(r.newNames.length);
  expect(ctx.options.trainers.map((t) => t.id)).not.toContain(expected.newId);
});
it("without newTrainer the old option check still refuses an unknown trainer and stages no trainer file", () => {
  refuses("BAD_OPTION", () => build(trainerForm(undefined, "NOT_A_CLASS,NOT_A_TRAINER")), "invalid trainer");
  expect(build(trainerForm(undefined, "YOUNGSTER,JOEY1")).constEdits).toEqual([]);
});
it("newTrainer without ctx.trainerDisk refuses BAD_OPTION and stages nothing", () => {
  const { trainerDisk: _unused, ...withoutDisk } = ctx;
  refuses("BAD_OPTION", () => build(trainerForm(request), text, withoutDisk));
});
it("two newTrainer builds in a row keep one entry per path, the original before, consecutive consts and every party in place", () => {
  const first = build(trainerForm(request));
  const req2 = secondRequest();
  const next = build(trainerForm(req2), first.text, { ...ctx, constEdits: first.constEdits });
  const afterFirst = Object.fromEntries(first.constEdits.map((e) => [e.path, e.after]));
  const chained = oracle({ ...files, ...afterFirst }, req2);
  expect(next.constEdits).toHaveLength(2);
  expect(new Set(next.constEdits.map((e) => e.path)).size).toBe(2);
  for (const edit of next.constEdits) {
    expect(edit.before, edit.path).toBe(files[edit.path]);
    expect(edit.after).toBe(chained.edits.find((c) => c.path === edit.path)!.after);
  }
  const className = request.from.split(",")[0]!;
  const consts = readGbcClassBlocks(next.constEdits.find((e) => e.path === GBC_TRAINER_RELS[0])!.after).find((b) => b.className === className)!.consts.map((c) => c.name);
  expect(consts.slice(-2)).toEqual([request.constant, req2.constant]);
  const groupsBefore = readGbcGroups(files[GBC_TRAINER_RELS[1]]!), groupsAfter = readGbcGroups(next.constEdits.find((e) => e.path === GBC_TRAINER_RELS[1])!.after);
  const index = readGbcClassBlocks(files[GBC_TRAINER_RELS[0]]!).filter((b) => b.className !== "TRAINER_NONE").findIndex((b) => b.className === className);
  expect(groupsAfter[index]!.trainers.length).toBe(groupsBefore[index]!.trainers.length + 2);
  expect(next.newNames).toContain(req2.constant);
  expect(next.text).toContain(`trainer ${className}, ${req2.constant}, `);
});
it("a staged trainer_constants.asm entry in ctx.constEdits wins over trainerDisk and keeps its original before", () => {
  const path = GBC_TRAINER_RELS[0];
  const marked = files[path]! + "\n; staged-by-an-earlier-add\n";
  const r = build(trainerForm(request), text, { ...ctx, constEdits: [{ path, before: files[path]!, after: marked }] });
  expect(r.constEdits.filter((e) => e.path === path)).toHaveLength(1);
  const edit = r.constEdits.find((e) => e.path === path)!;
  expect(edit.before).toBe(files[path]);
  expect(edit.after).toContain("; staged-by-an-earlier-add");
  expect(edit.after).toBe(oracle({ ...files, [path]: marked }).edits.find((e) => e.path === path)!.after);
});
it("newTrainer keeps a staged event_flags.asm entry untouched next to the two trainer entries", () => {
  const flagsPath = "constants/event_flags.asm";
  const staged = [{ path: flagsPath, before: ctx.eventFlagsDisk, after: ctx.eventFlagsDisk + "\n; staged\n" }];
  const r = build(trainerForm(request), text, { ...ctx, constEdits: staged });
  expect(r.constEdits).toHaveLength(3);
  expect(r.constEdits.find((e) => e.path === flagsPath)).toEqual(staged[0]);
});
it("refuses SOURCE_UNSUPPORTED when a trainer file is missing from trainerDisk, with the patcher's message", () => {
  for (const missing of [GBC_POINTERS_REL, ...GBC_TRAINER_RELS]) {
    const disk = { ...ctx.trainerDisk! }; delete disk[missing];
    const expected = addGbcTrainer(disk, request);
    expect(expected, missing).toMatchObject({ ok: false, code: "SOURCE_UNSUPPORTED" });
    refuses("SOURCE_UNSUPPORTED", () => build(trainerForm(request), text, { ...ctx, trainerDisk: disk }), (expected as { message: string }).message);
  }
});
it("refuses SOURCE_UNSUPPORTED for a source that is not a trainer constant of a class, returning nothing partial", () => {
  const bad = { ...request, from: "NOT_A_CLASS,NOT_A_TRAINER" };
  const expected = addGbcTrainer(files, bad);
  expect(expected).toMatchObject({ ok: false, code: "SOURCE_UNSUPPORTED" });
  const before = structuredClone(ctx.constEdits);
  refuses("SOURCE_UNSUPPORTED", () => build(trainerForm(bad)), (expected as { message: string }).message);
  expect(ctx.constEdits).toEqual(before);
});
it("refuses NAME_TAKEN for an existing trainer constant and BAD_PARTY for an empty party, as the patcher does", () => {
  const taken = { ...request, constant: request.from.split(",")[1]! };
  expect(addGbcTrainer(files, taken)).toMatchObject({ ok: false, code: "NAME_TAKEN" });
  refuses("NAME_TAKEN", () => build(trainerForm(taken)));
  const noParty = { ...request, party: [] };
  expect(addGbcTrainer(files, noParty)).toMatchObject({ ok: false, code: "BAD_PARTY" });
  refuses("BAD_PARTY", () => build(trainerForm(noParty)));
});
it("refuses INCONSISTENT_CLASS when party_pointers.asm no longer matches the party groups", () => {
  const disk = { ...ctx.trainerDisk!, [GBC_POINTERS_REL]: ctx.trainerDisk![GBC_POINTERS_REL] + "\tdba ExtraGroup\n" };
  const expected = addGbcTrainer(disk, request);
  expect(expected).toMatchObject({ ok: false, code: "INCONSISTENT_CLASS" });
  refuses("INCONSISTENT_CLASS", () => build(trainerForm(request), text, { ...ctx, trainerDisk: disk }), (expected as { message: string }).message);
});
const otherForms: [string, () => AddEventForm][] = [
  ["an npc", () => ({ kind: "object", objectType: "npc", x: 3, y: 4, fields: { sprite: "SPRITE_YOUNGSTER", movement: "SPRITEMOVEDATA_STANDING_DOWN" },
    script: { mode: "new", label: "Route29PokemapObject1", text: "Hello there!" } })],
  ["an object with no objectType", () => ({ kind: "object", x: 3, y: 4, fields: { sprite: "SPRITE_YOUNGSTER", movement: "SPRITEMOVEDATA_STANDING_DOWN" },
    script: { mode: "new", label: "Route29PokemapObject1", text: "Hello there!" } })],
  ["an item ball", () => ({ kind: "object", objectType: "itemball", x: 3, y: 4, fields: { item: "POTION" }, flag: { mode: "new", name: "POKEMAP_POTION" } })],
  ["a warp", () => ({ kind: "warp", x: 1, y: 2, fields: { destMap: [...ctx.mapConsts][0]!, destWarp: "-1" } })],
  ["a coord event", () => ({ kind: "coord", x: 1, y: 2, fields: { scene: "-1" }, script: { mode: "existing", label: "Route29YoungsterScript" } })],
  ["a bg read", () => ({ kind: "bg", x: 1, y: 2, fields: { bgType: "BGEVENT_READ" }, script: { mode: "existing", label: "Route29YoungsterScript" } })],
];
it.each(otherForms)("refuses newTrainer on %s with BAD_OPTION while the same form builds without it", (_name, make) => {
  expect(() => build(make())).not.toThrow();
  const form = { ...make(), newTrainer: request } as AddEventForm;
  refuses("BAD_OPTION", () => build(form));
});
it("newTrainer does not mutate the text, the form, the ctx lists, the options or the files on disk", () => {
  const form = trainerForm(request);
  const staged = [{ path: GBC_TRAINER_RELS[0], before: files[GBC_TRAINER_RELS[0]]!, after: files[GBC_TRAINER_RELS[0]]! + "; x\n" }];
  const view = () => JSON.stringify({ text, form, constEdits: ctx.constEdits, trainers: ctx.options.trainers, disk: ctx.trainerDisk, entry: ctx.mapOptions, staged });
  const snapshot = view();
  build(form); build(form, text, { ...ctx, constEdits: staged });
  expect(view()).toBe(snapshot);
  expect(gbcFiles(root)).toEqual(files);
});

// ---- Atomic save of object + trainer files (spec N12): commitGbcSave is the one write path ----

/** A session like the server's after one `create` with newTrainer, over the temp copy. */
function saveFixture() {
  const proj = openGbcProject(root);
  const session: GbcEditSession = openGbcEditSession(proj, "Route29");
  const built = build(trainerForm(request), session.eventsText);
  Object.assign(session, { eventsText: built.text, events: built.events, constEdits: built.constEdits, newNames: built.newNames, isDirty: true });
  return { proj, session, entries: prepareGbcSave(proj, session) };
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

it("a newTrainer session plans the map and both trainer files, and one commit writes all three entries", () => {
  const { proj, session, entries } = saveFixture();
  expect(entries).toHaveLength(3);
  const plan = planGbcSave(proj, session);
  expect(plan.refusals).toEqual([]);
  expect(plan.changes.map((c) => c.path.replace(/\\/g, "/")).sort()).toEqual(entries.map((e) => e.path.replace(/\\/g, "/")).sort());
  for (const rel of ["maps/Route29.asm", ...GBC_TRAINER_RELS]) expect(entries.some((e) => e.path.replace(/\\/g, "/").endsWith(`/${rel}`)), rel).toBe(true);
  const { io, log, renames } = loggingIo();
  commitGbcSave(proj, plan, entries, io);
  expect(renames()).toBe(3);
  // One writeFilesAtomically call stages every temp file before the first rename; separate calls would interleave.
  expect(log.filter((l) => l === "temp")).toHaveLength(3);
  expect(log.lastIndexOf("temp")).toBeLessThan(log.indexOf("rename"));
  for (const e of entries) expect(readFileSync(e.path).equals(e.after), e.path).toBe(true);
});
it.each([2, 3])("a rename failure on entry %i leaves the map and both trainer files byte-identical to before", (failAt) => {
  const { proj, session, entries } = saveFixture();
  const before = diskOf(entries);
  const plan = planGbcSave(proj, session);
  const { io, renames } = loggingIo(failAt);
  expect(() => commitGbcSave(proj, plan, entries, io)).toThrow("injected rename failure");
  expect(renames()).toBe(failAt);
  const after = diskOf(entries);
  entries.forEach((e, i) => expect(after[i]!.equals(before[i]!), e.path).toBe(true));
  for (const dir of new Set(entries.map((e) => dirname(e.path)))) {
    expect(readdirSync(dir).filter((n) => n.includes(".pokemap-tmp-")), dir).toEqual([]);
  }
});

it("newTrainer constant equal to this add's own script label is refused NAME_TAKEN and stages nothing", () => {
  const base = trainerForm(request);
  const form = { ...base, fields: { ...base.fields, label: request.constant } } as AddEventForm;
  refuses("NAME_TAKEN", () => build(form));
});

/** F02 (N7): an earlier staged NPC add defines `label`; a new trainer carrying that constant in the same map must be refused at create time. */
it("F02 a new trainer constant defined by an earlier staged add in the same map is refused NAME_TAKEN", () => {
  const first = build({ kind: "object", objectType: "npc", x: 5, y: 6, fields: { sprite: "SPRITE_YOUNGSTER", movement: "SPRITEMOVEDATA_STANDING_DOWN" },
    script: { mode: "new", label: "POKEMAP_DUP_NAME", text: "Hello there!" } });
  expect(first.text).toContain("POKEMAP_DUP_NAME:");
  refuses("NAME_TAKEN", () => build(trainerForm({ ...request, constant: "POKEMAP_DUP_NAME" }), first.text, { ...ctx, constEdits: first.constEdits }), "POKEMAP_DUP_NAME");
});
/** F09 (N7): the constant must not collide with any const/DEF name in constants/. */
it("F09 a new trainer constant equal to a species constant is refused NAME_TAKEN by the project symbol table", () => {
  const index = buildGbcSymbolIndex(root);
  expect(index.constants.has("RATTATA")).toBe(true);
  const check = (name: string) => ({ taken: index.constants.has(name) || index.labels.has(name) });
  refuses("NAME_TAKEN", () => build(trainerForm({ ...request, constant: "RATTATA" }), text, { ...ctx, check }), "RATTATA");
  expect(() => build(trainerForm(request), text, { ...ctx, check })).not.toThrow();
});
