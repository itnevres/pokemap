import { existsSync } from "node:fs";
import { join, normalize } from "node:path";
import { parseMapGroups } from "../load/maps.js";
import { projectPaths } from "../config/paths.js";
import { errorMessage } from "../errorMessage.js";
import { cDefines, copyableOf, guardedSources, optionName, read, textFiles } from "./sources.js";
import { readGbaOpponents, readGbaParties, readGbaTrainerRows, type GbaParty } from "../trainers/gbaTrainers.js";
import { TrainerSources, type EventOptions, type GbaBehaviors, type TrainerParty } from "./types.js";

/** Integer `+ - * %` with parentheses and unary signs; undefined for anything else. */
function arithmetic(expr: string): number | undefined {
  const tokens = expr.match(/\d+|[()+\-*%]/g) ?? [];
  if (tokens.join("") !== expr.replace(/\s+/g, "")) return undefined;
  let i = 0;
  const atom = (): number => {
    const t = tokens[i++];
    if (t === "(") { const v = sum(); if (tokens[i++] !== ")") throw new Error("unbalanced"); return v; }
    if (t === "-") return -atom();
    if (t === "+") return atom();
    if (t !== undefined && /^\d+$/.test(t)) return Number(t);
    throw new Error("unexpected token");
  };
  const product = (): number => {
    let v = atom();
    while (tokens[i] === "*" || tokens[i] === "%") { const op = tokens[i++]; const r = atom(); v = op === "*" ? v * r : v % r; }
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (tokens[i] === "+" || tokens[i] === "-") { const op = tokens[i++]; const r = product(); v = op === "+" ? v + r : v - r; }
    return v;
  };
  try { const v = sum(); return i === tokens.length ? v : undefined; } catch { return undefined; }
}

/** Integer value of every define in `header` and in the `constants/` headers it includes (one level, from `root`);
 * undefined unless the value is decimal/hex literals, other evaluable defines and `+ - * %` (exact in JS as in C). */
export function gbaDefineValues(root: string, header: string): Map<string, number | undefined> {
  const raw = new Map<string, string>();
  const included = [...header.matchAll(/^\s*#\s*include\s+"(constants\/[\w./]+)"/gm)].map(m => join(root, "include", m[1]!));
  for (const text of [...included.filter(p => existsSync(p)).map(read), header]) for (const d of cDefines(text)) raw.set(d.name, d.value);
  const values = new Map<string, number | undefined>();
  const evaluating = new Set<string>();
  const value = (name: string): number | undefined => {
    if (values.has(name)) return values.get(name);
    const text = raw.get(name);
    if (text === undefined || evaluating.has(name)) return undefined;
    evaluating.add(name);
    let ok = true;
    const expr = text.replace(/\b0x[\da-f]+\b|\b\d+\b|[A-Za-z_]\w*/gi, token => {
      // A leading-zero literal is octal in C; refuse it rather than misread it.
      const v = /^\d/.test(token) ? (/^0\d/.test(token) ? undefined : Number(token)) : value(token);
      if (v === undefined) ok = false;
      return `(${v})`;
    });
    const result = ok ? arithmetic(expr) : undefined;
    evaluating.delete(name);
    values.set(name, Number.isSafeInteger(result) ? result : undefined);
    return values.get(name);
  };
  for (const name of raw.keys()) value(name);
  return values;
}

/** Engine ranges a new persistent flag or var must avoid: temp, daily (cleared each day) and special (unsaved). */
const RESERVED = { FLAG: ["TEMP_FLAGS", "DAILY_FLAGS", "SPECIAL_FLAGS"], VAR: ["TEMP_VARS", "SPECIAL_VARS"] } as const;

function unusedSlots(root: string): Record<"FLAG" | "VAR", string[]> {
  const headers = {
    FLAG: normalize(join(root, "include/constants/flags.h")),
    VAR: normalize(join(root, "include/constants/vars.h")),
  };
  // Every occurrence anywhere, the header included; a free slot's only occurrence is its own #define.
  const uses = { FLAG: new Map<string, number>(), VAR: new Map<string, number>() };
  // One read and one combined token scan per text file, for both slot kinds.
  for (const dir of ["src", "include", "data"]) for (const file of textFiles(join(root, dir), [".c", ".h", ".inc", ".s", ".json"])) {
    for (const match of read(file).matchAll(/\b(FLAG|VAR)_UNUSED_\w+\b/g)) {
      const count = uses[match[1] as "FLAG" | "VAR"];
      count.set(match[0], (count.get(match[0]) ?? 0) + 1);
    }
  }
  const candidates = (kind: "FLAG" | "VAR") => {
    const text = read(headers[kind]);
    const defs = cDefines(text);
    const values = gbaDefineValues(root, text);
    const owners = new Map<number, number>();
    for (const d of defs) { const v = values.get(d.name); if (v !== undefined) owners.set(v, (owners.get(v) ?? 0) + 1); }
    const ranges = RESERVED[kind].filter(r => values.has(`${r}_START`)).map(r => [values.get(`${r}_START`), values.get(`${r}_END`)]);
    return defs.map(d => d.name).filter(n => {
      const v = values.get(n);
      return n.startsWith(`${kind}_UNUSED_`) && uses[kind].get(n) === 1 && v !== undefined && owners.get(v) === 1 &&
        ranges.every(([start, end]) => start !== undefined && end !== undefined && (v < start || v > end));
    });
  };
  return { FLAG: candidates("FLAG"), VAR: candidates("VAR") };
}

export function freeGbaSlots(root: string, kind: "FLAG" | "VAR"): string[] {
  return unusedSlots(root)[kind];
}

/** Party member pickers (N10), from the project's own headers. A missing or unreadable list file does not throw (the
 * options payload must still load for NPC and warp dialogs): both lists are then empty and `newTrainerBlocked` names the file.
 * Species stop at NUM_SPECIES and moves at MOVES_COUNT: what follows (the graphics-only Unown block, the shiny tag,
 * spelling aliases, MOVE_UNAVAILABLE) is not a species or a move a party can hold. */
export function gbaPartyLists(root: string): { species: string[]; moves: string[]; newTrainerBlocked?: string } {
  const names = (file: string, prefix: string, skip: readonly string[], marker: string) => {
    const path = join(root, "include/constants", file);
    if (!existsSync(path)) throw new Error(`include/constants/${file}: missing (party editor lists)`);
    let text = read(path);
    const end = text.search(new RegExp(String.raw`^\s*#define[ \t]+${marker}\b`, "m"));
    if (end < 0) throw new Error(`include/constants/${file}: missing ${marker}`);
    text = text.slice(0, end);
    return [...new Set(cDefines(text).map(d => d.name).filter(n => n.startsWith(prefix) && optionName(n) && !skip.includes(n)))];
  };
  try {
    return {
      species: names("species.h", "SPECIES_", ["SPECIES_NONE", "SPECIES_EGG"], "NUM_SPECIES")
        .filter(n => !n.startsWith("SPECIES_OLD_UNOWN_")),
      moves: names("moves.h", "MOVE_", [], "MOVES_COUNT"),
    };
  } catch (error) {
    return { species: [], moves: [], newTrainerBlocked: `Species and move lists cannot be read: ${errorMessage(error)}` };
  }
}

/** N3: why "New trainer" cannot work in this project, or undefined when the layout is supported. Mirrors the layout
 * refusals of `addGbaTrainer` so the dialog says so up front instead of the save refusing by name. */
export function gbaNewTrainerBlocked(root: string): string | undefined {
  if (existsSync(join(root, "src/data/trainers.party"))) return "src/data/trainers.party layouts are unsupported";
  for (const file of ["src/data/trainers.h", "src/data/trainer_parties.h"]) {
    if (!existsSync(join(root, file))) return `Missing ${file}: this project does not keep trainers in the supported layout`;
  }
  const opponents = join(root, "include/constants/opponents.h");
  if (!existsSync(opponents)) return "Missing include/constants/opponents.h: this project does not keep trainers in the supported layout";
  const parsed = readGbaOpponents(read(opponents));
  for (const [name, found] of [["TRAINERS_COUNT", parsed.trainersCount], ["MAX_TRAINERS_COUNT", parsed.maxTrainersCount]] as const) {
    if (found) continue;
    const opaque = parsed.opaque.find(o => o.name === name);
    return `include/constants/opponents.h: ${name} ${opaque ? `is not usable (${opaque.reason})` : "is missing"}`;
  }
  return undefined;
}

const GBA_TOKEN = /^[A-Z][A-Z0-9_]*$/;
/** Why an unedited copy of this party would be refused by `addGbaTrainer`, or undefined (mirrors its member checks). */
function gbaPartyProblem(kind: string, members: Extract<TrainerParty, { family: "gba" }>["members"]): string | undefined {
  if (members.length < 1 || members.length > 6) return `Party has ${members.length} members, expected 1 to 6`;
  const hasItem = kind === "ITEM_DEFAULT_MOVES" || kind === "ITEM_CUSTOM_MOVES";
  const hasMoves = kind === "NO_ITEM_CUSTOM_MOVES" || kind === "ITEM_CUSTOM_MOVES";
  for (const [i, m] of members.entries()) {
    const where = `Member ${i + 1}`;
    if (!Number.isInteger(m.lvl) || m.lvl < 1 || m.lvl > 100) return `${where}: level ${m.lvl} is outside 1 to 100`;
    if (!Number.isInteger(m.iv) || m.iv < 0 || m.iv > 255) return `${where}: IV ${m.iv} is outside 0 to 255`;
    if (!GBA_TOKEN.test(m.species)) return `${where}: species ${m.species} is not a constant name`;
    if (hasItem ? m.heldItem === undefined || !GBA_TOKEN.test(m.heldItem) : m.heldItem !== undefined) return `${where}: held item does not match the ${kind} party kind`;
    if (hasMoves ? m.moves === undefined || m.moves.length !== 4 || !m.moves.every(x => GBA_TOKEN.test(x)) : m.moves !== undefined) {
      return `${where}: moves do not match the ${kind} party kind`;
    }
  }
  return undefined;
}

/** What each trainer's party is, or why it cannot be a copy source (N4), read from the three trainer files.
 * Unreadable layouts set `layout` and leave the map empty; callers that must not fail wrap this in `guardedSources`.
 * Reads the disk on every call. Global preconditions of adding (TRAINERS_COUNT headroom, the array's closing) are
 * add-time refusals, not part of a source's `copyable`. */
export function gbaTrainerSources(root: string): TrainerSources {
  const out = new TrainerSources();
  const paths = { trainers: join(root, "src/data/trainers.h"), parties: join(root, "src/data/trainer_parties.h") };
  if (existsSync(join(root, "src/data/trainers.party"))) { out.layout = "src/data/trainers.party layouts are unsupported"; return out; }
  for (const [label, path] of [["src/data/trainers.h", paths.trainers], ["src/data/trainer_parties.h", paths.parties]] as const) {
    if (!existsSync(path)) { out.layout = `Missing ${label}: this project does not keep trainers in the supported layout`; return out; }
  }
  const parties = new Map<string, GbaParty>();
  for (const p of readGbaParties(read(paths.parties)).parties) if (!parties.has(p.name)) parties.set(p.name, p);
  const trainerText = read(paths.trainers);
  for (const row of readGbaTrainerRows(trainerText).rows) {
    if (out.has(row.constant)) continue;
    if (row.fields === null) { out.set(row.constant, { reason: row.opaque ?? "Unrecognised trainer row" }); continue; }
    const lineStart = trainerText.lastIndexOf("\n", row.span.start - 1) + 1;
    if (!/^[ \t]*$/.test(trainerText.slice(lineStart, row.span.start))) { out.set(row.constant, { reason: "Another declaration shares the row's line" }); continue; }
    const party = parties.get(row.fields.partyArg);
    if (!party) { out.set(row.constant, { reason: `Party array ${row.fields.partyArg} was not found in trainer_parties.h` }); continue; }
    if (party.opaque !== null || party.kind === null) { out.set(row.constant, { reason: `Party ${party.name} is not readable: ${party.opaque ?? "unknown struct"}` }); continue; }
    // The row's macro and the array's struct must agree, or the copied row and party would no longer match each other.
    if (row.fields.partyMacro !== party.kind) {
      out.set(row.constant, { reason: `Row uses ${row.fields.partyMacro} but party ${party.name} is a ${party.structName}` });
      continue;
    }
    // Normalise what C zero-initialises or what a short initialiser leaves out, so the copy is complete (N4).
    const hasItem = party.kind === "ITEM_DEFAULT_MOVES" || party.kind === "ITEM_CUSTOM_MOVES";
    const members = party.members.map(m => ({
      species: m.species, lvl: m.lvl, iv: m.iv,
      ...(m.heldItem !== null ? { heldItem: m.heldItem } : hasItem ? { heldItem: "ITEM_NONE" } : {}),
      ...(m.moves !== null ? { moves: m.moves.length < 4 ? [...m.moves, ...Array<string>(4 - m.moves.length).fill("MOVE_NONE")] : m.moves } : {}),
    }));
    const problem = gbaPartyProblem(party.kind, members);
    out.set(row.constant, problem ? { reason: problem } : { family: "gba", id: row.constant, kind: party.kind, members });
  }
  return out;
}

/** N6: spare trainer ids on disk. Omitted (not 0) when the pair is unreadable, so the dialog never claims a headroom it cannot know. */
export function trainerHeadroomOf(root: string): { trainerHeadroom?: number } {
  try {
    const { trainersCount, maxTrainersCount } = readGbaOpponents(read(join(root, "include/constants/opponents.h")));
    return trainersCount && maxTrainersCount ? { trainerHeadroom: Math.max(0, maxTrainersCount.value - trainersCount.value) } : {};
  } catch { return {}; }
}

export function loadGbaEventOptions(root: string): EventOptions {
  const defs = textFiles(join(root, "include/constants"), [".h"]).flatMap(p => cDefines(read(p)));
  const names = (prefix: string) => [...new Set(defs.map(d => d.name).filter(n => n.startsWith(prefix) && optionName(n)))];
  const maps = parseMapGroups(read(projectPaths(root).mapGroupsJson)).allMapNames();
  const slots = unusedSlots(root);
  const sources = guardedSources(() => gbaTrainerSources(root));
  const lists = gbaPartyLists(root);
  let blocked: string | undefined;
  try { blocked = gbaNewTrainerBlocked(root) ?? lists.newTrainerBlocked; } catch (error) { blocked = `Trainer files could not be read: ${errorMessage(error)}`; }
  const cap = defs.find(d => d.name === "OBJECT_EVENT_TEMPLATES_COUNT");
  if (!cap || !/^\d+$/.test(cap.value)) throw new Error(`${root}: include/constants/global.h: missing numeric OBJECT_EVENT_TEMPLATES_COUNT`);
  // Reuse the configured event-object header path rather than a second path convention.
  const sprites = cDefines(read(projectPaths(root).eventObjectsH)).map(d => d.name)
    .filter(n => n.startsWith("OBJ_EVENT_GFX_") && optionName(n));
  // Item IDs precede ITEMS_COUNT; later defines describe use categories.
  const itemText = read(join(root, "include/constants/items.h"));
  const itemEnd = itemText.search(/^\s*#define[ \t]+ITEMS_COUNT\b/m);
  if (itemEnd < 0) throw new Error(`${root}: include/constants/items.h: missing ITEMS_COUNT`);
  const items = cDefines(itemText.slice(0, itemEnd)).map(d => d.name)
    .filter(n => n.startsWith("ITEM_") && optionName(n));
  // Base types and SECRET_BASE_GROUP(...) entries are not entrance IDs.
  const baseDefs = cDefines(read(join(root, "include/constants/secret_bases.h")))
    .filter(d => /^SECRET_BASE_\w+_\d+$/.test(d.name));
  const baseIds = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const d of baseDefs) if (!baseIds.has(d.name) && (/^(?:0x[\da-f]+|\d+)$/i.test(d.value) || baseIds.has(d.value))) {
      baseIds.add(d.name); changed = true;
    }
  }
  return {
    family: "gba", sprites, movements: names("MOVEMENT_TYPE_"), flags: names("FLAG_").filter(n => !n.includes("_UNUSED_")), vars: names("VAR_").filter(n => !n.includes("_UNUSED_")),
    items, trainers: cDefines(read(join(root, "include/constants/opponents.h")))
      .map(d => d.name).filter(n => n.startsWith("TRAINER_") && optionName(n)).map(id => ({ id, label: id, copyable: copyableOf(sources, id) })),
    bgTypes: ["sign", "hidden_item", "secret_base"], facings: names("BG_EVENT_PLAYER_FACING_"),
    secretBases: baseDefs.filter(d => baseIds.has(d.name)).map(d => d.name), palettes: [], maps, objectCap: Number(cap.value),
    freeFlagSlots: slots.FLAG.length, freeVarSlots: slots.VAR.length, species: lists.species, moves: lists.moves, ...trainerHeadroomOf(root),
    ...(blocked !== undefined ? { newTrainerBlocked: blocked } : {}),
  };
}

/** field_control_avatar.c:846-946 (IsWarpMetatileBehavior and arrow direction cases).
 * metatile_behavior.c:247-320, 1191-1232, 1251-1258 resolve these predicates,
 * including custom Kanto stairs/regular warp and Union Room's reused bridge.
 * This is capability only: direction/elevation/actual warp event are checked by the engine.
 */
export function gbaWarpBehavior(behavior: number, b: GbaBehaviors): boolean {
  return ["MB_ANIMATED_DOOR", "MB_LADDER", "MB_UP_ESCALATOR", "MB_DOWN_ESCALATOR",
    "MB_NON_ANIMATED_DOOR", "MB_WATER_DOOR", "MB_DEEP_SOUTH_WARP", "MB_LAVARIDGE_GYM_B1F_WARP",
    "MB_LAVARIDGE_GYM_1F_WARP", "MB_AQUA_HIDEOUT_WARP", "MB_MT_PYRE_HOLE", "MB_MOSSDEEP_GYM_WARP",
    "MB_BRIDGE_OVER_OCEAN", "MB_UP_LEFT_STAIR_WARP", "MB_UP_RIGHT_STAIR_WARP", "MB_DOWN_LEFT_STAIR_WARP",
    "MB_DOWN_RIGHT_STAIR_WARP", "MB_REGULAR_WARP", "MB_NORTH_ARROW_WARP", "MB_SOUTH_ARROW_WARP",
    "MB_EAST_ARROW_WARP", "MB_WEST_ARROW_WARP"].some(n => b[n] !== undefined && b[n] === behavior);
}
