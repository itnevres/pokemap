import { readdirSync, readFileSync } from "node:fs";
import { buildGbcSymbolIndex } from "../../defects/symbols.js";
import type { Warning } from "../../edit/connections.js";
import { errorMessage } from "../../errorMessage.js";
import type { AtomicEntry } from "../../write/atomic.js";
import { codeLines, parseNum, stripComment } from "../load/asm.js";
import { parseMapEvents } from "../load/events.js";
import { parseIncbins, parseIncludes, type IncbinEntry } from "../load/incbin.js";
import { parseMapAttributes, parseMapConstants, parseMapHeaders, type MapHeaderEntry } from "../load/map.js";
import type { Connection, GbcMap } from "../model/types.js";
import type { GbcProject } from "../project.js";
import { addGbcConnection, addMapAttributes, AttributesPatchError, type NewConnection } from "../write/attributesPatch.js";
import { addMapBlocks, addMapConstant, addMapHeader, addMapScript, MapListPatchError, pickAnchorMap } from "../write/mapListPatch.js";
import { checkNewGbcConnection, GBC_DIRECTIONS, gbcReciprocal, type GbcDirection } from "./connections.js";

/**
 * Plan 14C's Crystal new-map planner, the twin of `../../edit/newMap.ts`. It
 * reads the project's files and returns the entries a caller hands to
 * `writeFilesAtomically`, never writing itself. Shared files only gain lines.
 */

export type NewGbcMapSource =
  | { kind: "blank"; width: number; height: number; fill?: number; tileset?: string }
  | { kind: "copy"; fromMap: string };

/** `maps.asm` header fields plus the `map_attributes` border block. */
export interface NewGbcMapHeader {
  environment?: string;
  landmark?: string;
  music?: string;
  phoneFlag?: string;
  palette?: string;
  fishGroup?: string;
  border?: number;
}

export interface NewGbcMapForm {
  name: string;
  mapConst?: string;
  /** A `newgroup` name from `constants/map_constants.asm`. */
  group: string;
  source: NewGbcMapSource;
  /** Overrides on top of the values copied from the neighbour (else the copy source). */
  header?: NewGbcMapHeader;
  connection?: { neighbour: string; direction: GbcDirection; offset: number };
}

export type NewGbcMapRefusalCode =
  | "NAME_TAKEN" | "INVALID_NAME" | "GROUP_NOT_FOUND" | "SOURCE_NOT_FOUND" | "INVALID_FORM" | "SIZE_LIMIT"
  | "NEIGHBOUR_UNSUPPORTED" | "EDGE_TAKEN" | "NO_EDGE_OVERLAP" | "GENERATED_UNREADABLE";

export interface NewGbcMapRefusal { code: NewGbcMapRefusalCode; message: string }

/** The project's own readers, overridable so a test can prove the dry parse is live. */
export interface NewGbcMapReaders {
  parseMapConstants: typeof parseMapConstants;
  parseMapHeaders: typeof parseMapHeaders;
  parseMapAttributes: typeof parseMapAttributes;
  parseIncbins: typeof parseIncbins;
  parseIncludes: typeof parseIncludes;
  parseMapEvents: typeof parseMapEvents;
}

/** `SIDE_UNDER_PADDING`: a connected map is thinner than the connection strip, which then runs past its `.blk`. */
export type NewGbcMapWarning = Warning | "SIDE_UNDER_PADDING";

export interface NewGbcMapPlan { files: AtomicEntry[]; warnings: NewGbcMapWarning[]; refusals: NewGbcMapRefusal[] }

const NAME_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
const CONST_RE = /^[A-Z][A-Z0-9_]*$/;
const HEADER_FIELDS = ["environment", "landmark", "music", "phoneFlag", "palette", "fishGroup"] as const;
/** A map number is one byte. */
const MAX_GROUP_MAPS = 255;
/** `map_const` sizes are one byte each. */
const MAX_SIDE = 255;
/** The connection strip is this deep (`MAP_CONNECTION_PADDING_WIDTH`). */
const MIN_CONNECTED_SIDE = 3;

/** `FuchsiaPokecenter2FBeta` -> `FUCHSIA_POKECENTER_2F_BETA`, `Route48` -> `ROUTE_48`. */
function upperSnake(name: string): string {
  return name
    .replace(/([a-z])([A-Z0-9])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .toUpperCase()
    .replace(/__+/g, "_");
}

/** The canonical empty map: scripts and events with nothing in them. */
function emptyMapAsm(name: string, eol: string): string {
  return [
    `${name}_MapScripts:`, "\tdef_scene_scripts", "", "\tdef_callbacks", "",
    `${name}_MapEvents:`, "\tdb 0, 0 ; filler", "", "\tdef_warp_events", "", "\tdef_coord_events", "",
    "\tdef_bg_events", "", "\tdef_object_events", "",
  ].join(eol);
}

/** `ds N` of `wOverworldMapBlocks`, or null when it cannot be read (the build check then catches an oversize map). */
function overworldLimit(root: string): number | null {
  try {
    for (const line of readFileSync(`${root}/ram/wram.asm`, "utf8").split(/\r?\n/)) {
      const m = /^\s*wOverworldMapBlocks::?\s*ds\s+(\S+)\s*$/.exec(stripComment(line));
      if (m) return parseNum(m[1]!);
    }
  } catch {
    return null;
  }
  return null;
}

/** Every symbol a `map_const NAME` line defines, plus the bare name. */
const constSymbols = (c: string): string[] => [c, `${c}_WIDTH`, `${c}_HEIGHT`, `MAP_${c}`, `GROUP_${c}`];

/**
 * The constants `constants/` macros build from their argument (`trainerclass`,
 * `add_tm`, `endgroup`...) and the `DEF`s and `const`s of its `.inc` files (`hardware.inc`),
 * neither of which the symbol index can see.
 */
function macroConstants(root: string): Set<string> {
  const out = new Set<string>();
  const slots = { add_tm: 0, add_hm: 0, add_mt: 0 };
  let group = "";
  const dir = `${root}/constants`;
  for (const file of readdirSync(dir).filter((f) => /\.(asm|inc)$/.test(f)).sort()) {
    const text = readFileSync(`${dir}/${file}`, "utf8");
    // Every line, macro bodies too (`add_hm` defines `HM_VALUE`). A name built from `\1` or `{...}` is not one.
    for (const line of text.split(/\r?\n/)) {
      const def = /^\s*(?:def|const)\s+([A-Za-z_]\w*)(?![\w\\{])/i.exec(stripComment(line));
      if (def) out.add(def[1]!);
    }
    for (const line of codeLines(text)) {
      const m = /^\s*(trainerclass|shift_const|add_tmnum|add_tm|add_hm|add_mt|newgroup|endgroup)\b[ \t]*(\w*)/.exec(stripComment(line.text));
      if (!m) continue;
      const [, macro, arg] = m as unknown as [string, string, string];
      if (macro === "endgroup") out.add(`NUM_${group}_MAPS`);
      // No argument: the `\1` use inside a macro's own body.
      if (arg === "") continue;
      // Current pret's `shift_const` also makes the bit number, `X_F`.
      if (macro === "shift_const") out.add(`${arg}_F`);
      if (macro === "trainerclass" || macro === "shift_const") out.add(arg);
      else if (macro === "newgroup") {
        group = arg;
        out.add(`MAPGROUP_${arg}`);
      } else out.add(`${arg}_TMNUM`);
      if (macro === "add_tm" || macro === "add_hm" || macro === "add_mt") {
        const kind = macro.slice(4).toUpperCase();
        if (kind !== "MT") out.add(`${kind}_${arg}`);
        out.add(`${kind}${String(++slots[macro]).padStart(2, "0")}_MOVE`);
      }
    }
  }
  return out;
}

/** Where each header field's values are defined, and how they are named. */
const FIELD_CONSTANTS = {
  tileset: ["tileset_constants.asm", "TILESET_"],
  landmark: ["landmark_constants.asm", "LANDMARK_"],
  music: ["music_constants.asm", "MUSIC_"],
  palette: ["map_data_constants.asm", "PALETTE_"],
  fishGroup: ["map_data_constants.asm", "FISHGROUP_"],
} as const;

/** The `const` names of one field. `DEF`s such as `TILESET_LENGTH` are sizes, not values. */
export function constNames(root: string, field: keyof typeof FIELD_CONSTANTS): Set<string> {
  const [file, prefix] = FIELD_CONSTANTS[field];
  const lines = codeLines(readFileSync(`${root}/constants/${file}`, "utf8"));
  const names = lines.flatMap((l) => /^\s*const\s+(\w+)/.exec(stripComment(l.text))?.[1] ?? []);
  return new Set(names.filter((n) => n.startsWith(prefix)));
}

function headerValueFits(root: string, key: (typeof HEADER_FIELDS)[number], value: string, maps: readonly GbcMap[]): boolean {
  if (key === "phoneFlag") return value === "TRUE" || value === "FALSE";
  // A value a map already uses builds; some (`MUSIC_MAHOGANY_MART`) are `DEF`s, not `const`s.
  if (maps.some((m) => m[key] === value)) return true;
  // Environments have no common prefix, so only a used one is taken.
  if (key === "environment") return false;
  const names = constNames(root, key);
  if (key !== "music") return names.has(value);
  // One song, optionally with the radio tower flag or'd on (the only flag the engine reads).
  const terms = value.split("|").map((t) => t.trim());
  return terms.filter((t) => names.has(t)).length === 1 && terms.every((t) => names.has(t) || t === "RADIO_TOWER_MUSIC");
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** `after` must be `before` plus exactly one entry matching `isNew`; returns that entry. */
function oneAdded<T>(file: string, before: T[], after: T[], isNew: (e: T) => boolean, unchanged: (e: T) => unknown = (e) => e): T {
  const added = after.filter(isNew);
  if (added.length !== 1) throw new Error(`${file} reads back with ${added.length} new entries instead of 1`);
  if (!same(after.filter((e) => !isNew(e)).map(unchanged), before.map(unchanged))) {
    throw new Error(`${file} reads back with its existing entries changed`);
  }
  return added[0]!;
}

function expectFields(file: string, got: object, want: Record<string, unknown>): void {
  const wrong = Object.entries(want)
    .filter(([k, v]) => !same((got as Record<string, unknown>)[k], v))
    .map(([k, v]) => `${k} ${String((got as Record<string, unknown>)[k])} instead of ${String(v)}`);
  if (wrong.length > 0) throw new Error(`${file} reads back with ${wrong.join(", ")}`);
}

const connKey = (c: Connection): string => `${c.direction} ${c.targetName} ${c.targetConst} ${c.offset}`;
const connKeys = (cs: readonly Connection[]): string[] => cs.map(connKey).sort();

/** The direction words of a flags argument, sorted; `0` is none. */
const flagWords = (flags: string): string[] => flags.split("|").map((w) => w.trim().toLowerCase()).filter((w) => w !== "0").sort();

export function planNewGbcMap(
  proj: GbcProject,
  form: NewGbcMapForm,
  options: { readers?: Partial<NewGbcMapReaders> } = {},
): NewGbcMapPlan {
  let warnings: NewGbcMapWarning[] = [];
  const refuse = (code: NewGbcMapRefusalCode, message: string): NewGbcMapPlan =>
    ({ files: [], warnings, refusals: [{ code, message }] });
  const root = proj.root;

  // ---------------------------------------------------------------- names and group
  if (!NAME_RE.test(form.name)) {
    return refuse("INVALID_NAME", `"${form.name}" is not a valid map name: use letters, digits and underscores, starting with a letter.`);
  }
  const constName = form.mapConst ?? upperSnake(form.name);
  if (!CONST_RE.test(constName)) {
    return refuse("INVALID_NAME", `map constant "${constName}" must be upper case letters, digits and underscores, starting with a letter.`);
  }
  const groupNames = proj.groupNames();
  const group = groupNames.indexOf(form.group) + 1;
  if (group === 0) {
    return refuse("GROUP_NOT_FOUND", `"${form.group}" is not a map group; the groups are ${groupNames.join(", ")}.`);
  }

  // ---------------------------------------------------------------- sources
  const byName = new Map(proj.maps.map((m) => [m.name, m]));
  const source = form.source;
  const connection = form.connection;
  let copyMap: GbcMap | undefined;
  if (source.kind === "copy") {
    copyMap = byName.get(source.fromMap);
    if (!copyMap) return refuse("SOURCE_NOT_FOUND", `cannot copy ${source.fromMap}: no map of that name is in this project.`);
  }
  let neighbour: GbcMap | undefined;
  if (connection !== undefined) {
    neighbour = byName.get(connection.neighbour);
    if (!neighbour) return refuse("SOURCE_NOT_FOUND", `cannot connect to ${connection.neighbour}: no map of that name is in this project.`);
    if (!GBC_DIRECTIONS.includes(connection.direction)) {
      return refuse("INVALID_FORM", `"${String(connection.direction)}" is not a side of a map: use north, south, west or east.`);
    }
    if (!Number.isSafeInteger(connection.offset)) {
      return refuse("INVALID_FORM", `connection offset ${connection.offset} is not a whole number of blocks.`);
    }
  }

  // ---------------------------------------------------------------- collisions
  const symbols = buildGbcSymbolIndex(root);
  const made = macroConstants(root);
  // Labels and constants share one assembler namespace, so each new symbol is checked against both.
  const labels = ["MapScripts", "MapEvents", "MapAttributes", "Blocks"].map((s) => `${form.name}_${s}`);
  for (const symbol of [...constSymbols(constName), form.name, ...labels]) {
    if (symbols.constants.has(symbol) || symbols.labels.has(symbol) || made.has(symbol)) return refuse("NAME_TAKEN", `the symbol ${symbol} is already defined.`);
  }
  for (const m of proj.maps) {
    // `_MapAttributes` is made by a macro, so the label scan cannot see it.
    if (m.name === form.name) return refuse("NAME_TAKEN", `a map named ${form.name} already exists.`);
    // The `map_const` macro derives more names, which the label scan cannot see either.
    const taken = new Set(constSymbols(m.constName));
    const hit = [...constSymbols(constName), form.name].find((s) => taken.has(s));
    if (hit !== undefined) return refuse("NAME_TAKEN", `the constant ${hit} is already made by the map ${m.name} (${m.constName}).`);
  }
  const wanted = [`${form.name}.asm`, `${form.name}.blk`].map((f) => f.toLowerCase());
  const clash = readdirSync(`${root}/maps`).find((f) => wanted.includes(f.toLowerCase()));
  if (clash !== undefined) return refuse("NAME_TAKEN", `maps/${clash} already exists; choose another name or move that file.`);

  // ---------------------------------------------------------------- size
  const width = source.kind === "blank" ? source.width : copyMap!.width;
  const height = source.kind === "blank" ? source.height : copyMap!.height;
  if (![width, height].every((n) => Number.isInteger(n) && n >= 1 && n <= MAX_SIDE)) {
    return refuse("SIZE_LIMIT", `${width}x${height}: each side of a map must be 1 to ${MAX_SIDE} blocks.`);
  }
  const limit = overworldLimit(root);
  let pad: number | null = null;
  try {
    pad = proj.paddingWidth();
  } catch {
    // unreadable: the build check catches it
  }
  if (limit !== null && pad !== null && (width + 2 * pad) * (height + 2 * pad) > limit) {
    return refuse("SIZE_LIMIT",
      `${width}x${height} with ${pad} blocks of padding on each side is ${(width + 2 * pad) * (height + 2 * pad)} blocks; wOverworldMapBlocks holds ${limit}.`);
  }
  const groupMaps = proj.maps.filter((m) => m.group === group).sort((a, b) => a.number - b.number);
  if (groupMaps.length >= MAX_GROUP_MAPS) {
    return refuse("SIZE_LIMIT", `the group ${form.group} has ${groupMaps.length} maps; a group holds at most ${MAX_GROUP_MAPS}.`);
  }

  // ---------------------------------------------------------------- header, tileset, border, fill
  const template = neighbour ?? copyMap;
  const header = {} as Record<(typeof HEADER_FIELDS)[number], string>;
  for (const key of HEADER_FIELDS) {
    const value = form.header?.[key] ?? template?.[key];
    if (value === undefined) return refuse("INVALID_FORM", `header field ${key} has no value: there is no neighbour to copy it from, so give it.`);
    // A number or a stray constant still assembles, into the wrong nibble or table entry.
    const override = form.header?.[key];
    if (override !== undefined) {
      try {
        if (!headerValueFits(root, key, override, proj.maps)) {
          return refuse("INVALID_FORM", `header field ${key}: "${override}" is not a ${key} value of this project.`);
        }
      } catch (error) {
        return refuse("INVALID_FORM", `cannot check header field ${key}: ${errorMessage(error)}`);
      }
    }
    header[key] = value;
  }
  const tileset = copyMap ? copyMap.tileset : (source.kind === "blank" ? source.tileset : undefined) ?? neighbour?.tileset;
  if (tileset === undefined) return refuse("INVALID_FORM", "there is no neighbour to copy the tileset from, so give one.");
  let tilesets: Set<string>;
  try {
    tilesets = constNames(root, "tileset");
  } catch (error) {
    return refuse("INVALID_FORM", `cannot check the tileset: ${errorMessage(error)}`);
  }
  if (!tilesets.has(tileset)) {
    return refuse("INVALID_FORM", `"${tileset}" is not a TILESET_* constant of this project.`);
  }
  const border = form.header?.border ?? (copyMap ?? neighbour)?.border;
  const fill = source.kind === "blank" ? source.fill ?? neighbour?.border ?? border : undefined;
  if (border === undefined) return refuse("INVALID_FORM", "there is no neighbour to copy the border block from, so give one.");
  for (const [what, n] of [["border block", border], ["fill block", fill]] as const) {
    if (n !== undefined && !(Number.isInteger(n) && n >= 0 && n <= 0xff)) {
      return refuse("INVALID_FORM", `${what} ${n} is not a block id from 0 to 255.`);
    }
  }

  // ---------------------------------------------------------------- connection
  let link: { forward: NewConnection; back: NewConnection } | undefined;
  if (connection !== undefined) {
    let checked: ReturnType<typeof checkNewGbcConnection>;
    try {
      checked = checkNewGbcConnection(proj, neighbour!.name, connection.direction, connection.offset, { width, height });
    } catch (error) {
      return refuse("NEIGHBOUR_UNSUPPORTED", `cannot place a map beside ${neighbour!.name}: ${errorMessage(error)}`);
    }
    warnings = checked.warnings;
    const code = checked.refusals[0];
    if (code === "EDGE_TAKEN") {
      return refuse(code, `${neighbour!.name} already has a ${connection.direction} connection; choose another side.`);
    }
    if (code !== undefined) {
      return refuse("NO_EDGE_OVERLAP",
        `offset ${connection.offset} leaves the new ${width}x${height} map off ${neighbour!.name}'s ${connection.direction} edge ` +
        `(${neighbour!.width}x${neighbour!.height}); the two maps must share at least one block.`);
    }
    if (Math.min(width, height, neighbour!.width, neighbour!.height) < MIN_CONNECTED_SIDE) warnings = [...warnings, "SIDE_UNDER_PADDING"];
    const back = gbcReciprocal(connection.direction, connection.offset);
    link = {
      forward: { direction: connection.direction, targetName: form.name, targetConst: constName, offset: connection.offset },
      back: { direction: back.direction, targetName: neighbour!.name, targetConst: neighbour!.constName, offset: back.offset },
    };
  }

  // ---------------------------------------------------------------- new files
  let blk: Buffer;
  if (copyMap) {
    try {
      proj.layout(copyMap); // refuses a broken path or a short file
      blk = readFileSync(`${root}/${copyMap.blkPath}`).subarray(0, width * height);
    } catch (error) {
      return refuse("SOURCE_NOT_FOUND", `cannot read ${copyMap.name}'s blocks: ${errorMessage(error)}`);
    }
  } else {
    blk = Buffer.alloc(width * height, fill);
  }

  // ---------------------------------------------------------------- shared files
  const read = (rel: string): { rel: string; before: Buffer; text: string } => {
    const before = readFileSync(`${root}/${rel}`);
    return { rel, before, text: before.toString("utf8") };
  };
  const constantsFile = read("constants/map_constants.asm");
  const mapsFile = read("data/maps/maps.asm");
  const attributesFile = read("data/maps/attributes.asm");
  const blocksFile = read("data/maps/blocks.asm");
  const scriptsFile = read("data/maps/scripts.asm");

  // Splicing text would rewrite every byte that is not UTF-8.
  const lossy = [constantsFile, mapsFile, attributesFile, blocksFile, scriptsFile].find((f) => !Buffer.from(f.text, "utf8").equals(f.before));
  if (lossy) return refuse("GENERATED_UNREADABLE", `${lossy.rel} is not valid UTF-8, so it cannot be patched without changing other bytes.`);

  const mapHeader = { name: form.name, tileset, ...header };
  const lastInGroup = groupMaps[groupMaps.length - 1]?.name;
  const anchor = (text: string, file: "blocks" | "scripts" | "attributes"): string | null =>
    lastInGroup === undefined ? null : pickAnchorMap(text, file, lastInGroup);
  let after: { constants: string; maps: string; attributes: string; blocks: string; scripts: string };
  try {
    const linked = link ? addGbcConnection(attributesFile.text, neighbour!.name, link.forward) : attributesFile.text;
    after = {
      constants: addMapConstant(constantsFile.text, group, { constName, width, height }),
      maps: addMapHeader(mapsFile.text, group, mapHeader),
      attributes: addMapAttributes(linked, anchor(linked, "attributes"), {
        name: form.name, constName, border, connections: link ? [link.back] : [],
      }),
      blocks: addMapBlocks(blocksFile.text, anchor(blocksFile.text, "blocks"), form.name),
      scripts: addMapScript(scriptsFile.text, anchor(scriptsFile.text, "scripts"), form.name),
    };
  } catch (error) {
    if (error instanceof AttributesPatchError) {
      const codes = { NEIGHBOUR_UNSUPPORTED: "NEIGHBOUR_UNSUPPORTED", EDGE_TAKEN: "EDGE_TAKEN", MAP_NOT_FOUND: "SOURCE_NOT_FOUND", MAP_EXISTS: "NAME_TAKEN" } as const;
      return refuse(codes[error.code], error.message);
    }
    if (error instanceof MapListPatchError) {
      // An unrecognised shape means no readable text can be generated for this project.
      const codes = { UNKNOWN_GROUP: "GROUP_NOT_FOUND", MAP_EXISTS: "NAME_TAKEN", MAP_NOT_FOUND: "SOURCE_NOT_FOUND", UNRECOGNISED_SHAPE: "GENERATED_UNREADABLE" } as const;
      return refuse(codes[error.code], error.message);
    }
    if (error instanceof RangeError) return refuse("INVALID_FORM", error.message);
    throw error;
  }
  const mapAsm = emptyMapAsm(form.name, /\r\n/.test(scriptsFile.text) ? "\r\n" : "\n");

  // ---------------------------------------------------------------- dry parse (C12)
  const readers: NewGbcMapReaders = {
    parseMapConstants, parseMapHeaders, parseMapAttributes, parseIncbins, parseIncludes, parseMapEvents, ...options.readers,
  };
  try {
    const number = groupMaps.length + 1;
    const constant = oneAdded("map_constants.asm",
      readers.parseMapConstants(constantsFile.text), readers.parseMapConstants(after.constants), (e) => e.constName === constName);
    expectFields("map_constants.asm", constant, { group, number, width, height });

    const headers = (text: string): MapHeaderEntry[] => readers.parseMapHeaders(text);
    const added = oneAdded("maps.asm", headers(mapsFile.text), headers(after.maps), (e) => e.name === form.name);
    expectFields("maps.asm", added, { ...mapHeader, group, number });

    const attrsBefore = readers.parseMapAttributes(attributesFile.text);
    const attrsAfter = readers.parseMapAttributes(after.attributes);
    const patched = link ? neighbour!.name : undefined;
    const attrs = oneAdded("attributes.asm", attrsBefore, attrsAfter, (e) => e.name === form.name,
      (e) => (e.name === patched ? e.name : e));
    expectFields("attributes.asm", attrs, { constName, border });
    if (!same(connKeys(attrs.connections), connKeys(link ? [link.back] : []))) {
      throw new Error(`attributes.asm reads back with the wrong connections for ${form.name}`);
    }
    // Vanilla pret has no flags argument, so there is nothing to compare there.
    const flagsOk = (flags: string | undefined, cs: readonly Connection[]): boolean =>
      flags === undefined || same(flagWords(flags), cs.map((c) => c.direction).sort());
    if (!flagsOk(attrs.connectionFlags, attrs.connections)) throw new Error(`attributes.asm reads back with the wrong flags for ${form.name}`);
    if (link) {
      const old = attrsBefore.find((e) => e.name === patched)!;
      const now = attrsAfter.find((e) => e.name === patched);
      if (!now) throw new Error(`attributes.asm lost ${patched}`);
      expectFields("attributes.asm", now, { constName: old.constName, border: old.border });
      if (!same(connKeys(now.connections), connKeys([...old.connections, link.forward]))) {
        throw new Error(`attributes.asm does not read back with ${patched}'s old connections plus the new ${link.forward.direction} one`);
      }
      if (!flagsOk(now.connectionFlags, now.connections)) throw new Error(`attributes.asm reads back with the wrong flags for ${patched}`);
    }

    const label = `${form.name}_Blocks`;
    const bare = (e: IncbinEntry) => ({ labels: e.labels, path: e.path });
    const incbin = oneAdded("blocks.asm", readers.parseIncbins(blocksFile.text), readers.parseIncbins(after.blocks),
      (e) => e.labels.includes(label), bare);
    expectFields("blocks.asm", incbin, { labels: [label], path: `maps/${form.name}.blk` });

    oneAdded("scripts.asm", readers.parseIncludes(scriptsFile.text), readers.parseIncludes(after.scripts),
      (e) => e.path === `maps/${form.name}.asm`, (e) => e.path);

    const events = readers.parseMapEvents(mapAsm, form.name);
    const count = Object.values(events).reduce((n: number, list) => n + (list as unknown[]).length, 0);
    if (count !== 0) throw new Error(`maps/${form.name}.asm reads back with ${count} events instead of none`);

    if (blk.length !== width * height) {
      throw new Error(`maps/${form.name}.blk is ${blk.length} bytes; ${width}x${height} blocks need ${width * height}`);
    }
  } catch (error) {
    return refuse("GENERATED_UNREADABLE", `the generated files do not read back: ${errorMessage(error)}`);
  }

  // ---------------------------------------------------------------- entries
  const created = (rel: string, bytes: Buffer): AtomicEntry => ({ path: `${root}/${rel}`, before: null, after: bytes });
  const patchedEntry = (file: { rel: string; before: Buffer }, text: string): AtomicEntry =>
    ({ path: `${root}/${file.rel}`, before: file.before, after: Buffer.from(text, "utf8") });
  return {
    files: [
      created(`maps/${form.name}.asm`, Buffer.from(mapAsm, "utf8")),
      created(`maps/${form.name}.blk`, blk),
      patchedEntry(constantsFile, after.constants),
      patchedEntry(mapsFile, after.maps),
      patchedEntry(attributesFile, after.attributes),
      patchedEntry(blocksFile, after.blocks),
      patchedEntry(scriptsFile, after.scripts),
    ],
    warnings,
    refusals: [],
  };
}
