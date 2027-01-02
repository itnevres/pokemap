import { existsSync, readFileSync } from "node:fs";
import { errorMessage } from "../errorMessage.js";
import type { Project } from "../project.js";
import type { AtomicEntry } from "../write/atomic.js";
import type { Block, Layout, LayoutVersion } from "../model/types.js";
import type { Connection, MapHeader } from "../load/maps.js";
import { parseMap, parseMapGroups } from "../load/maps.js";
import { parseLayouts } from "../load/layouts.js";
import { encodeBlocks, parseBlocks } from "../load/blocks.js";
import type { JsonPath } from "../write/jsonEdit.js";
import { insertArrayElement, insertObjectKey, locate } from "../write/jsonEdit.js";
import type { PlanarDirection, Warning } from "./connections.js";
import { checkNewConnection, reciprocal } from "./connections.js";

/**
 * Plan 14C's GBA new-map planner. Pure: it reads the project's files and
 * returns the entries a caller hands to `writeFilesAtomically`, never writing
 * itself. Every expected text is produced by splicing new bytes into the file
 * that is on disk, so every byte the change does not touch survives.
 */

/** `MAX_MAP_DATA_SIZE` in include/fieldmap.h: the block count one loaded map may hold, its padding included. */
export const MAX_MAP_DATA_SIZE = 10240;

/** `MAP_OFFSET_W` and `MAP_OFFSET_H` in include/fieldmap.h: the border the engine keeps around a loaded map. */
const MAP_OFFSET_W = 15;
const MAP_OFFSET_H = 14;

/** Why the engine cannot load a map of this size, or undefined when it can. */
export function gbaSizeProblem(width: number, height: number): string | undefined {
  if (Number.isInteger(width) && Number.isInteger(height) && width >= 1 && height >= 1
    && (width + MAP_OFFSET_W) * (height + MAP_OFFSET_H) <= MAX_MAP_DATA_SIZE) return undefined;
  return `${width}x${height} is not a size the game can load: a map needs at least 1x1 whole blocks, and `
    + `(width + ${MAP_OFFSET_W}) x (height + ${MAP_OFFSET_H}) may be at most ${MAX_MAP_DATA_SIZE}.`;
}

export type NewMapSource =
  | { kind: "blank"; width: number; height: number; fill?: Block; primary: string; secondary: string }
  | { kind: "copy"; fromMap: string };

export interface NewMapForm {
  name: string;
  mapId?: string;
  layoutId?: string;
  group: string;
  source: NewMapSource;
  layoutVersion?: LayoutVersion;
  /** Overrides on top of the values copied from the neighbour. */
  header?: MapHeader;
  connection?: { neighbour: string; direction: PlanarDirection; offset: number };
}

export type NewMapRefusalCode =
  | "NAME_TAKEN" | "INVALID_NAME" | "GROUP_NOT_FOUND" | "SOURCE_NOT_FOUND" | "SIZE_LIMIT"
  | "LAYOUT_VERSION_REQUIRED" | "INVALID_FORM" | "EDGE_OVERLAP" | "NO_EDGE_OVERLAP" | "GENERATED_UNREADABLE";

export interface NewMapRefusal { code: NewMapRefusalCode; message: string }

/** The project's own readers, overridable so a test can prove the dry parse is live. */
export interface NewMapReaders {
  parseMapGroups: typeof import("../load/maps.js").parseMapGroups;
  parseLayouts: typeof import("../load/layouts.js").parseLayouts;
  parseMap: typeof import("../load/maps.js").parseMap;
}

export interface NewMapPlan { files: AtomicEntry[]; warnings: Warning[]; refusals: NewMapRefusal[] }

type Json = Record<string, unknown>;

const NAME_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
const ID_RE = /^[A-Z][A-Z0-9_]*$/;
const LAYOUT_VERSIONS: readonly LayoutVersion[] = ["emerald", "frlg", "hns"];
const PLANAR: readonly string[] = ["up", "down", "left", "right"];
const EVENT_KEYS = new Set(["object_events", "warp_events", "coord_events", "bg_events"]);
/** Only used for a project whose layouts.json is empty: there is no sibling to copy. */
const LAYOUT_FALLBACK_KEYS = [
  "id", "name", "width", "height", "border_width", "border_height",
  "primary_tileset", "secondary_tileset", "border_filepath", "blockdata_filepath", "layout_version",
];

/** C6: `NewBarkTown` -> `NEW_BARK_TOWN`, `Route48` -> `ROUTE48`, `Abandoned_Ship` unchanged. */
function upperSnake(name: string): string {
  return name
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .toUpperCase()
    .replace(/__+/g, "_");
}

function eolOf(src: string): string {
  const first = /\r?\n/.exec(src);
  return first === null ? "\n" : first[0];
}

/** Leading whitespace of the line holding `pos`. */
function lineIndentAt(src: string, pos: number): string {
  const lineStart = src.lastIndexOf("\n", pos - 1) + 1;
  return /^[ \t]*/.exec(src.slice(lineStart, pos))![0];
}

/** The file's indentation step, read from its shallowest quoted key. */
function indentUnit(src: string): string {
  let unit = "";
  for (const line of src.split(/\r?\n/)) {
    const body = line.trimStart();
    if (!body.startsWith('"')) continue;
    const indent = line.slice(0, line.length - body.length);
    if (indent.length > 0 && (unit === "" || indent.length < unit.length)) unit = indent;
  }
  return unit === "" ? "  " : unit;
}

/**
 * `value` as a pretty JSON literal whose every line after the first carries
 * `indent`, matching the sibling elements already in the file.
 */
function renderPretty(value: unknown, indent: string, unit: string, eol: string): string {
  if (value !== null && typeof value === "object") {
    const array = Array.isArray(value);
    const entries: [string | undefined, unknown][] = array
      ? value.map((v) => [undefined, v] as [undefined, unknown])
      : Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return array ? "[]" : "{}";
    const lines = entries.map(([key, v]) =>
      indent + unit + (array ? "" : JSON.stringify(key) + ": ") + renderPretty(v, indent + unit, unit, eol));
    return (array ? "[" : "{") + eol + lines.join("," + eol) + eol + indent + (array ? "]" : "}");
  }
  const literal = JSON.stringify(value);
  if (literal === undefined) throw new Error("value is not JSON serialisable");
  return literal;
}

/** Appends `value` as the last element of a pretty-printed array, like its siblings. */
export function appendPretty(src: string, path: JsonPath, value: unknown): string {
  const array = locate(src, path);
  if (src[array.start] !== "[") throw new Error(`expected an array at ${JSON.stringify(path)}`);
  const eol = eolOf(src);
  const unit = indentUnit(src);
  let end = array.end - 1;
  while (end > array.start && /\s/.test(src[end - 1]!)) end--;
  if (end === array.start + 1) {
    const outer = lineIndentAt(src, array.start);
    const inner = outer + unit;
    return src.slice(0, array.start + 1) + eol + inner + renderPretty(value, inner, unit, eol) + eol + outer + src.slice(array.start + 1);
  }
  const indent = lineIndentAt(src, end);
  return src.slice(0, end) + "," + eol + indent + renderPretty(value, indent, unit, eol) + src.slice(end);
}

/** Replaces the value at `path` with a pretty literal at the key's own indentation. */
export function replacePretty(src: string, path: JsonPath, value: unknown): string {
  const span = locate(src, path);
  const indent = lineIndentAt(src, span.start);
  return src.slice(0, span.start) + renderPretty(value, indent, indentUnit(src), eolOf(src)) + src.slice(span.end);
}

interface KeySetChoice { order: string[]; exemplar: Json }

/**
 * The most common raw key set among `raws`, ignoring the shared-event/script
 * variants; ties go to the first seen, and the order comes from the first map
 * carrying the winning set.
 */
function chooseKeySet(raws: Json[]): KeySetChoice | undefined {
  const choices = new Map<string, { order: string[]; count: number; exemplar: Json }>();
  for (const raw of raws) {
    const keys = Object.keys(raw);
    if (keys.some((k) => k === "shared_events_map" || k === "shared_scripts_map")) continue;
    const signature = [...keys].sort().join("\u0000");
    const found = choices.get(signature);
    if (found) found.count++;
    else choices.set(signature, { order: keys, count: 1, exemplar: raw });
  }
  let best: { order: string[]; count: number; exemplar: Json } | undefined;
  for (const choice of choices.values()) if (best === undefined || choice.count > best.count) best = choice;
  return best === undefined ? undefined : { order: best.order, exemplar: best.exemplar };
}

/**
 * Adds `.include "data/maps/<name>/scripts.inc"` after the neighbour's own
 * include line (else after the last map include, else at the end), copying
 * that line's leading whitespace and the file's line ending.
 */
function insertIncludeLine(src: string, neighbour: string | undefined, name: string): string {
  // One entry per physical line, keeping its own terminator so mixed `\n` / `\r\n` files stay intact.
  const lines = [...src.matchAll(/([^\r\n]*)(\r\n|\n|$)/g)]
    .filter((m) => m[0] !== "" || m.index < src.length)
    .map((m) => ({ start: m.index, text: m[1]!, term: m[2]!, end: m.index + m[0].length }));
  let target = -1;
  if (neighbour !== undefined) {
    const wanted = `data/maps/${neighbour}/scripts.inc`;
    target = lines.findIndex((line) => line.text.includes(".include") && line.text.includes(wanted));
  }
  if (target < 0) {
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i]!.text.includes('.include "data/maps/')) { target = i; break; }
    }
  }
  const include = `.include "data/maps/${name}/scripts.inc"`;
  const fileEol = eolOf(src);
  if (target < 0) {
    const lead = src.length > 0 && !/\n$/.test(src) ? fileEol : "";
    return `${src}${lead}${include}${fileEol}`;
  }
  const line = lines[target]!;
  const whitespace = /^[ \t]*/.exec(line.text)![0];
  const eol = line.term === "" ? fileEol : line.term;
  const lead = line.term === "" ? eol : "";
  return `${src.slice(0, line.end)}${lead}${whitespace}${include}${eol}${src.slice(line.end)}`;
}

function sameConnections(actual: readonly Connection[], expected: readonly { map: string; offset: number; direction: string }[]): boolean {
  return actual.length === expected.length
    && actual.every((c, i) => c.map === expected[i]!.map && c.offset === expected[i]!.offset && c.direction === expected[i]!.direction);
}

export function planNewMap(
  proj: Project,
  form: NewMapForm,
  options: { readers?: Partial<NewMapReaders> } = {},
): NewMapPlan {
  const refuse = (code: NewMapRefusalCode, message: string, warnings: Warning[] = []): NewMapPlan =>
    ({ files: [], warnings, refusals: [{ code, message }] });

  // ---------------------------------------------------------------- names
  if (!NAME_RE.test(form.name)) {
    return refuse("INVALID_NAME", `"${form.name}" is not a valid map name: use letters, digits and underscores, starting with a letter.`);
  }
  const snake = upperSnake(form.name);
  const mapId = form.mapId ?? `MAP_${snake}`;
  const layoutId = form.layoutId ?? `LAYOUT_${snake}`;
  const layoutName = `${form.name}_Layout`;
  if (!ID_RE.test(mapId)) {
    return refuse("INVALID_NAME", `map id "${mapId}" must be upper case letters, digits and underscores, starting with a letter.`);
  }
  if (!ID_RE.test(layoutId)) {
    return refuse("INVALID_NAME", `layout id "${layoutId}" must be upper case letters, digits and underscores, starting with a letter.`);
  }

  if (!proj.groups.groupOrder.includes(form.group)) {
    return refuse("GROUP_NOT_FOUND", `"${form.group}" is not a group in map_groups.json; the groups are ${proj.groups.groupOrder.join(", ")}.`);
  }

  // ---------------------------------------------------------------- sources
  const names = proj.mapNames();
  const copyFrom = form.source.kind === "copy" ? form.source.fromMap : undefined;
  if (copyFrom !== undefined && !names.includes(copyFrom)) {
    return refuse("SOURCE_NOT_FOUND", `cannot copy ${copyFrom}: no map of that name is in this project.`);
  }
  const connection = form.connection;
  const neighbour = connection?.neighbour;
  if (neighbour !== undefined && !names.includes(neighbour)) {
    return refuse("SOURCE_NOT_FOUND", `cannot connect to ${neighbour}: no map of that name is in this project.`);
  }
  const sourceLayout: Layout | undefined = copyFrom === undefined ? undefined : proj.layoutForMap(copyFrom);
  const neighbourLayout: Layout | undefined = neighbour === undefined ? undefined : proj.layoutForMap(neighbour);

  // ---------------------------------------------------------------- size
  const blankSource = form.source.kind === "blank" ? form.source : undefined;
  let width: number;
  let height: number;
  if (blankSource !== undefined) {
    const w = blankSource.width;
    const h = blankSource.height;
    const problem = gbaSizeProblem(w, h);
    if (problem !== undefined) return refuse("SIZE_LIMIT", problem);
    width = w;
    height = h;
  } else {
    width = sourceLayout!.width;
    height = sourceLayout!.height;
  }

  // ---------------------------------------------------------------- collisions
  for (const mapName of names) {
    if (mapName === form.name) return refuse("NAME_TAKEN", `a map named ${form.name} already exists.`);
    if (proj.map(mapName).id === mapId) return refuse("NAME_TAKEN", `map id ${mapId} is already used by the map ${mapName}.`);
  }
  for (const layout of proj.layouts) {
    if (layout.id === layoutId) return refuse("NAME_TAKEN", `layout id ${layoutId} is already used by the layout ${layout.name}.`);
    if (layout.name === layoutName) return refuse("NAME_TAKEN", `the layout ${layoutName} already exists.`);
  }
  if (existsSync(proj.paths.mapDir(form.name))) {
    return refuse("NAME_TAKEN", `${proj.paths.mapDir(form.name)} already exists; choose another name or move that folder.`);
  }
  if (existsSync(proj.paths.layoutDir(form.name))) {
    return refuse("NAME_TAKEN", `${proj.paths.layoutDir(form.name)} already exists; choose another name or move that folder.`);
  }
  const eventScriptsPath = `${proj.paths.root}/data/event_scripts.s`;
  const eventScriptsBefore = readFileSync(eventScriptsPath);
  const eventScriptsText = eventScriptsBefore.toString("utf8");
  for (const line of eventScriptsText.split(/\r?\n/)) {
    if (line.startsWith(`${form.name}_MapScripts`)) {
      return refuse("NAME_TAKEN", `data/event_scripts.s already declares the label ${form.name}_MapScripts.`);
    }
    if (line.includes(`data/maps/${form.name}/scripts.inc`)) {
      return refuse("NAME_TAKEN", `data/event_scripts.s already includes data/maps/${form.name}/scripts.inc.`);
    }
  }

  // ---------------------------------------------------------------- layout keys and version
  const layoutsBefore = readFileSync(proj.paths.layoutsJson);
  const layoutsRaw = JSON.parse(layoutsBefore.toString("utf8")) as { layouts?: Json[] };
  const layoutChoice = chooseKeySet(layoutsRaw.layouts ?? []);
  const layoutOrder = layoutChoice === undefined ? LAYOUT_FALLBACK_KEYS : layoutChoice.order;
  let version: LayoutVersion | undefined;
  if (layoutOrder.includes("layout_version")) {
    if (form.layoutVersion !== undefined && !LAYOUT_VERSIONS.includes(form.layoutVersion)) {
      return refuse("LAYOUT_VERSION_REQUIRED", `layout_version "${form.layoutVersion}" is not one of ${LAYOUT_VERSIONS.join(", ")}.`);
    }
    version = form.layoutVersion ?? (blankSource === undefined ? sourceLayout!.layoutVersion : undefined);
    if (version === undefined) {
      return refuse("LAYOUT_VERSION_REQUIRED", `choose a layout_version for the new layout: one of ${LAYOUT_VERSIONS.join(", ")}.`);
    }
  }

  // ---------------------------------------------------------------- connection
  let warnings: Warning[] = [];
  interface ConnectionEdit {
    neighbour: string;
    forward: { map: string; offset: number; direction: PlanarDirection };
    reciprocal: { map: string; offset: number; direction: PlanarDirection };
  }
  let connectionEdit: ConnectionEdit | undefined;
  if (connection !== undefined) {
    const other = connection.neighbour;
    if (!PLANAR.includes(connection.direction)) {
      return refuse("INVALID_FORM", `"${String(connection.direction)}" is not a side of a map: use up, down, left or right.`);
    }
    if (!Number.isInteger(connection.offset)) {
      return refuse("INVALID_FORM", `connection offset ${connection.offset} is not a whole number of blocks.`);
    }
    const checked = checkNewConnection(proj, other, connection.direction, connection.offset, { width, height });
    warnings = checked.warnings;
    if (checked.refusals.length > 0) {
      const code = checked.refusals[0]!;
      const message = code === "EDGE_OVERLAP"
        ? `the ${connection.direction} edge of ${other} is already shared with another map at that offset; choose another side or offset.`
        : `offset ${connection.offset} leaves the new map off ${other}'s ${connection.direction} edge; the two maps must share at least one block.`;
      return refuse(code, message, warnings);
    }
    const back = reciprocal(connection.direction, connection.offset);
    connectionEdit = {
      neighbour: other,
      forward: { map: mapId, offset: connection.offset, direction: connection.direction },
      reciprocal: { map: proj.map(other).id, offset: back.offset, direction: back.direction },
    };
  }

  // ---------------------------------------------------------------- layout bytes
  const primary = blankSource === undefined ? sourceLayout!.primaryTileset : blankSource.primary;
  const secondary = blankSource === undefined ? sourceLayout!.secondaryTileset : blankSource.secondary;
  const borderWidth = blankSource === undefined ? sourceLayout!.borderWidth : (neighbourLayout?.borderWidth ?? 2);
  const borderHeight = blankSource === undefined ? sourceLayout!.borderHeight : (neighbourLayout?.borderHeight ?? 2);
  const neighbourFill = (): Block => {
    if (neighbourLayout === undefined) return { metatileId: 0, collision: 0, elevation: 3 };
    const border = parseBlocks(readFileSync(`${proj.paths.root}/${neighbourLayout.borderFilepath}`), proj.profile);
    return { metatileId: border[0]?.metatileId ?? 0, collision: 0, elevation: 3 };
  };
  let mapBin: Buffer;
  let borderBin: Buffer;
  if (blankSource === undefined) {
    mapBin = readFileSync(`${proj.paths.root}/${sourceLayout!.blockdataFilepath}`);
    borderBin = readFileSync(`${proj.paths.root}/${sourceLayout!.borderFilepath}`);
  } else {
    const fill = blankSource.fill ?? neighbourFill();
    try {
      encodeBlocks([fill], proj.profile);
    } catch (error) {
      return refuse("INVALID_FORM", `the fill block is not valid for this project: ${errorMessage(error)}`, warnings);
    }
    mapBin = encodeBlocks(Array.from({ length: width * height }, () => fill), proj.profile);
    const sameTilesets = neighbourLayout !== undefined
      && neighbourLayout.primaryTileset === primary
      && neighbourLayout.secondaryTileset === secondary;
    borderBin = sameTilesets
      ? readFileSync(`${proj.paths.root}/${neighbourLayout.borderFilepath}`)
      : encodeBlocks(Array.from({ length: borderWidth * borderHeight }, () => fill), proj.profile);
  }

  const layoutValues: Json = {
    id: layoutId,
    name: layoutName,
    width,
    height,
    border_width: borderWidth,
    border_height: borderHeight,
    primary_tileset: primary,
    secondary_tileset: secondary,
    border_filepath: `data/layouts/${form.name}/border.bin`,
    blockdata_filepath: `data/layouts/${form.name}/map.bin`,
    layout_version: version,
  };
  const layoutObject = Object.fromEntries(layoutOrder.map((key): [string, unknown] => [key, layoutValues[key]]));

  // ---------------------------------------------------------------- new map.json
  const rawCache = new Map<string, Json>();
  const rawOf = (mapName: string): Json => {
    let raw = rawCache.get(mapName);
    if (raw === undefined) {
      raw = JSON.parse(readFileSync(proj.paths.mapJson(mapName), "utf8")) as Json;
      rawCache.set(mapName, raw);
    }
    return raw;
  };
  const groupMaps = proj.groups.groups[form.group] ?? [];
  const choice = chooseKeySet(groupMaps.map(rawOf)) ?? chooseKeySet(names.map(rawOf));
  if (choice === undefined) return refuse("GENERATED_UNREADABLE", "no map in this project has a key set the new map could copy.");
  const neighbourRaw = neighbour === undefined ? undefined : rawOf(neighbour);
  const header = (form.header ?? {}) as Record<string, unknown>;
  const connectionsValue = connectionEdit === undefined ? 0 : [connectionEdit.reciprocal];
  const mapObject: Json = {};
  // A key set without `connections` cannot carry the reciprocal link; add the key rather than lose the link.
  const keyOrder = connectionEdit === undefined || choice.order.includes("connections") ? choice.order : [...choice.order, "connections"];
  for (const key of keyOrder) {
    if (key === "id") mapObject[key] = mapId;
    else if (key === "name") mapObject[key] = form.name;
    else if (key === "layout") mapObject[key] = layoutId;
    else if (key === "connections") mapObject[key] = connectionsValue;
    else if (EVENT_KEYS.has(key)) mapObject[key] = [];
    else mapObject[key] = header[key] ?? neighbourRaw?.[key] ?? choice.exemplar[key];
  }
  const mapJsonText = JSON.stringify(mapObject, null, 2) + "\n";
  const scriptsInc = `${form.name}_MapScripts::\n\t.byte 0\n`;

  // ---------------------------------------------------------------- shared files
  const layoutsAfter = appendPretty(layoutsBefore.toString("utf8"), ["layouts"], layoutObject);
  const groupsBefore = readFileSync(proj.paths.mapGroupsJson);
  const groupsOnDisk = (JSON.parse(groupsBefore.toString("utf8")) as Record<string, unknown>)[form.group];
  const groupsAfter = insertArrayElement(
    groupsBefore.toString("utf8"), [form.group], Array.isArray(groupsOnDisk) ? groupsOnDisk.length : groupMaps.length, form.name);
  const eventScriptsAfter = insertIncludeLine(eventScriptsText, neighbour, form.name);

  let neighbourEdit: { before: Buffer; after: string } | undefined;
  if (connectionEdit !== undefined) {
    const before = readFileSync(proj.paths.mapJson(connectionEdit.neighbour));
    const text = before.toString("utf8");
    const raw = rawOf(connectionEdit.neighbour);
    const after = Array.isArray(raw.connections)
      ? appendPretty(text, ["connections"], connectionEdit.forward)
      : Object.hasOwn(raw, "connections")
        ? replacePretty(text, ["connections"], [connectionEdit.forward])
        : insertObjectKey(text, [], "connections", [connectionEdit.forward]);
    neighbourEdit = { before, after };
  }

  // ---------------------------------------------------------------- dry parse (C12)
  const readers: NewMapReaders = { parseMapGroups, parseLayouts, parseMap, ...options.readers };
  try {
    const reparsedGroups = readers.parseMapGroups(groupsAfter);
    if (!reparsedGroups.groupOrder.includes(form.group)) throw new Error(`map_groups.json lost the group ${form.group}`);
    if (!(reparsedGroups.groups[form.group] ?? []).includes(form.name)) {
      throw new Error(`map_groups.json does not list ${form.name} in ${form.group}`);
    }

    const reparsedLayouts = readers.parseLayouts(layoutsAfter).layouts;
    const newLayout = reparsedLayouts.find((l) => l.id === layoutId);
    if (newLayout === undefined) throw new Error(`layouts.json has no layout ${layoutId}`);
    const wrong: string[] = [];
    if (newLayout.name !== layoutName) wrong.push(`name ${newLayout.name} instead of ${layoutName}`);
    if (newLayout.width !== width) wrong.push(`width ${newLayout.width} instead of ${width}`);
    if (newLayout.height !== height) wrong.push(`height ${newLayout.height} instead of ${height}`);
    if (newLayout.primaryTileset !== primary) wrong.push(`primary tileset ${newLayout.primaryTileset} instead of ${primary}`);
    if (newLayout.secondaryTileset !== secondary) wrong.push(`secondary tileset ${newLayout.secondaryTileset} instead of ${secondary}`);
    if (newLayout.blockdataFilepath !== `data/layouts/${form.name}/map.bin`) wrong.push(`blockdata ${newLayout.blockdataFilepath}`);
    if (newLayout.borderFilepath !== `data/layouts/${form.name}/border.bin`) wrong.push(`border ${newLayout.borderFilepath}`);
    if (newLayout.layoutVersion !== version) wrong.push(`layout_version ${String(newLayout.layoutVersion)} instead of ${String(version)}`);
    if (wrong.length > 0) throw new Error(`layout ${layoutId} reads back with ${wrong.join(", ")}`);

    const reparsedMap = readers.parseMap(mapJsonText);
    if (reparsedMap.id !== mapId) throw new Error(`the new map.json parses as id ${reparsedMap.id}, not ${mapId}`);
    if (reparsedMap.name !== form.name) throw new Error(`the new map.json parses as name ${reparsedMap.name}, not ${form.name}`);
    if (reparsedMap.layout !== layoutId) throw new Error(`the new map.json parses as layout ${reparsedMap.layout}, not ${layoutId}`);
    if (connectionEdit !== undefined && neighbourEdit !== undefined) {
      if (!sameConnections(reparsedMap.connections, [connectionEdit.reciprocal])) {
        throw new Error(`the new map.json does not parse back with the ${connectionEdit.reciprocal.direction} link to ${connectionEdit.reciprocal.map}`);
      }
      const expected = [...proj.map(connectionEdit.neighbour).connections, connectionEdit.forward];
      const reparsedNeighbour = readers.parseMap(neighbourEdit.after);
      if (!sameConnections(reparsedNeighbour.connections, expected)) {
        throw new Error(`${connectionEdit.neighbour}'s map.json does not parse back as its old connections plus the new ${connectionEdit.forward.direction} one`);
      }
    }

    if (mapBin.length !== width * height * 2) {
      throw new Error(`map.bin is ${mapBin.length} bytes; ${width}x${height} blocks need ${width * height * 2}`);
    }
    if (borderBin.length !== borderWidth * borderHeight * 2) {
      throw new Error(`border.bin is ${borderBin.length} bytes; ${borderWidth}x${borderHeight} needs ${borderWidth * borderHeight * 2}`);
    }
  } catch (error) {
    return {
      files: [],
      warnings,
      refusals: [{ code: "GENERATED_UNREADABLE", message: `the generated files do not read back: ${errorMessage(error)}` }],
    };
  }

  // ---------------------------------------------------------------- entries (C7 order)
  const files: AtomicEntry[] = [
    { path: `${proj.paths.layoutDir(form.name)}/map.bin`, before: null, after: mapBin },
    { path: `${proj.paths.layoutDir(form.name)}/border.bin`, before: null, after: borderBin },
    { path: proj.paths.mapJson(form.name), before: null, after: Buffer.from(mapJsonText, "utf8") },
    { path: proj.paths.mapScriptsInc(form.name), before: null, after: Buffer.from(scriptsInc, "utf8") },
    { path: proj.paths.layoutsJson, before: layoutsBefore, after: Buffer.from(layoutsAfter, "utf8") },
    { path: proj.paths.mapGroupsJson, before: groupsBefore, after: Buffer.from(groupsAfter, "utf8") },
    { path: eventScriptsPath, before: eventScriptsBefore, after: Buffer.from(eventScriptsAfter, "utf8") },
  ];
  if (connectionEdit !== undefined && neighbourEdit !== undefined) {
    files.push({
      path: proj.paths.mapJson(connectionEdit.neighbour),
      before: neighbourEdit.before,
      after: Buffer.from(neighbourEdit.after, "utf8"),
    });
  }
  return { files, warnings, refusals: [] };
}
