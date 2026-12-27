import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { canonicalTilesetPath } from "../blockEdit/canonicalTilesetPath.js";
import { brokenPathOfLayout } from "../brokenComponents.js";
import { errorMessage } from "../errorMessage.js";
import type { Block, Layout } from "../model/types.js";
import { encodeBlocks, parseBlocks } from "../load/blocks.js";
import { parseLayouts } from "../load/layouts.js";
import { parseMap, parseMapGroups, type Connection, type MapData } from "../load/maps.js";
import type { Project } from "../project.js";
import type { AtomicEntry } from "../write/atomic.js";
import { guardLayoutSave, type Refusal } from "../write/guards.js";
import { editJson, type JsonEdit } from "../write/jsonEdit.js";
import { edgeSpan, isPlanar, placeFromConnection, type Size } from "./connectionMaths.js";
import type { ImpactItem, LayoutChange, LayoutChangePlan } from "./layoutChange.js";
import { MAX_MAP_DATA_SIZE } from "./newMap.js";
import { borderCellAt, isAnchor, isInside, resizeCells, resizeShift, shiftOffset, type Shift } from "./resizeGrid.js";

/**
 * Plan 3's GBA layout planners. Pure: they read the project's files from disk
 * and return the entries a caller hands to `writeFilesAtomically`.
 */

type Json = Record<string, unknown>;

/** `MAP_OFFSET_W` and `MAP_OFFSET_H` in include/fieldmap.h: the border the engine keeps around a loaded map. */
const MAP_OFFSET_W = 15;
const MAP_OFFSET_H = 14;

const EVENT_LISTS = [
  ["object_events", "object"], ["warp_events", "warp"], ["coord_events", "trigger"], ["bg_events", "sign"],
] as const;

const NO_SHIFT: Shift = { dx: 0, dy: 0 };

interface DiskMap { name: string; bytes: Buffer; raw: Json; data: MapData }
interface MapEvent { list: string; kind: string; index: number; x: number; y: number }

function readMap(proj: Project, name: string): DiskMap {
  const bytes = readFileSync(proj.paths.mapJson(name));
  const text = bytes.toString("utf8");
  return { name, bytes, raw: JSON.parse(text) as Json, data: parseMap(text) };
}

function eventsOf(map: DiskMap): MapEvent[] {
  return EVENT_LISTS.flatMap(([list, kind]) =>
    ((map.raw[list] ?? []) as Json[]).map((e, index) => ({ list, kind, index, x: Number(e.x), y: Number(e.y) })));
}

/** Splices through latin1, which maps every byte to one character, so no untouched byte can change. */
function splice(bytes: Buffer, edits: JsonEdit[]): Buffer {
  return Buffer.from(editJson(bytes.toString("latin1"), edits), "latin1");
}

/** `raw` with `edits` applied: what the spliced file has to parse as. */
function withEdits(raw: Json, edits: JsonEdit[]): Json {
  const out = structuredClone(raw);
  for (const { path, value } of edits) {
    let at = out as Record<string | number, unknown>;
    for (const step of path.slice(0, -1)) at = at[step] as Record<string | number, unknown>;
    at[path.at(-1)!] = value;
  }
  return out;
}

/** The range `target` covers on the edge of a map of size `here`, measured from that map's own corner. */
function spanOnEdge(here: Size, target: Size, c: Connection, offset: number): { start: number; end: number } {
  const at = placeFromConnection({ x: 0, y: 0, ...here }, target, c.direction, offset);
  return edgeSpan({ ...at, ...target }, c.direction);
}

const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }): boolean =>
  a.start < b.end && b.start < a.end;

const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? "" : "s"}`;
const shiftText = ({ dx, dy }: Shift): string => `${dx} across and ${dy} down`;

/**
 * Plans a new size for the layout `change.map` uses, moving the blocks, the
 * events and the connection offsets as one set. A refused plan carries every
 * refusal found, no files and no report items.
 */
export function planGbaResize(proj: Project, change: Extract<LayoutChange, { kind: "resize" }>): LayoutChangePlan {
  try {
    return planResize(proj, change);
  } catch (error) {
    return refused([{
      code: "GENERATED_UNREADABLE",
      message: `The resize of ${change.map} could not be planned: ${errorMessage(error)}`,
      fix: "Correct the file named in the message, then try again. Nothing was written.",
      subject: change.map,
    }]);
  }
}

function refused(refusals: Refusal[]): LayoutChangePlan {
  return { files: [], refusals, impact: [] };
}

function planResize(proj: Project, change: Extract<LayoutChange, { kind: "resize" }>): LayoutChangePlan {
  const root = proj.paths.root;
  const mapFile = (name: string): string => `data/maps/${name}/map.json`;

  // ---------------------------------------------------------------- what the change names
  if (!isAnchor(change.anchor)) {
    return refused([{
      code: "UNKNOWN_VALUE", message: `The anchor ${JSON.stringify(change.anchor)} is not one of the nine places a resize can keep the content.`,
      fix: "Choose left, centre or right for the column, and top, middle or bottom for the row.", subject: change.map,
    }]);
  }
  // Every map is read: any of them may use the layout, connect to it or borrow its events.
  const names = [...new Set(parseMapGroups(readFileSync(proj.paths.mapGroupsJson, "utf8")).allMapNames())];
  if (!names.includes(change.map)) {
    return refused([{
      code: "UNKNOWN_VALUE", message: `No map named ${change.map} is in this project.`,
      fix: "Choose a map listed in data/maps/map_groups.json.", subject: change.map,
    }]);
  }
  const maps = names.map((name) => {
    try { return readMap(proj, name); } catch (error) { throw new Error(`${mapFile(name)}: ${errorMessage(error)}`, { cause: error }); }
  });
  const byName = new Map(maps.map((m) => [m.name, m]));
  const byId = new Map(maps.map((m) => [m.data.id, m]));

  const layoutsBytes = readFileSync(proj.paths.layoutsJson);
  const layoutsText = layoutsBytes.toString("utf8");
  const { layouts } = parseLayouts(layoutsText);
  const layoutId = byName.get(change.map)!.data.layout;
  const layoutIndex = layouts.findIndex((l) => l.id === layoutId);
  const layout = layouts[layoutIndex];
  if (layout === undefined) {
    return refused([{
      code: "UNKNOWN_VALUE", message: `${change.map} uses the layout ${layoutId}, which data/layouts/layouts.json does not define.`,
      fix: `Set the layout of ${change.map} to one the project defines.`, subject: change.map,
    }]);
  }

  const from: Size = { width: layout.width, height: layout.height };
  const to: Size = { width: change.width, height: change.height };
  if (from.width === to.width && from.height === to.height) return { files: [], refusals: [], impact: [] };

  const broken = brokenPathOfLayout(proj, layout);
  if (broken !== undefined) {
    return refused([{ code: "BROKEN_PATH", message: broken.message, fix: broken.fix, subject: layout.name, path: broken.path }]);
  }
  for (const symbol of [layout.primaryTileset, layout.secondaryTileset]) {
    if (proj.tilesetSymbols().includes(symbol)) continue;
    return refused([{
      code: "UNKNOWN_VALUE", message: `${layout.name} uses the tileset ${symbol}, which this project does not define.`,
      fix: `Set the tilesets of ${layout.name} to ones the project defines.`, subject: layout.name,
    }]);
  }
  if (!Number.isInteger(to.width) || !Number.isInteger(to.height) || to.width < 1 || to.height < 1
    || (to.width + MAP_OFFSET_W) * (to.height + MAP_OFFSET_H) > MAX_MAP_DATA_SIZE) {
    return refused([{
      code: "SIZE_LIMIT",
      message: `${to.width}x${to.height} is not a size the game can load: a map needs at least 1x1 whole blocks, and `
        + `(width + ${MAP_OFFSET_W}) x (height + ${MAP_OFFSET_H}) may be at most ${MAX_MAP_DATA_SIZE}.`,
      fix: "Choose a smaller width or height, or at least 1x1.", subject: layout.name,
    }]);
  }

  const shift = resizeShift(from, to, change.anchor);
  const moves = shift.dx !== 0 || shift.dy !== 0;
  const refusals: Refusal[] = [];
  const impact: ImpactItem[] = [];

  // ---------------------------------------------------------------- blocks
  const gridFile = canonicalTilesetPath(layout.blockdataFilepath);
  const sharing = layouts.filter((l, i) => i !== layoutIndex && canonicalTilesetPath(l.blockdataFilepath) === gridFile).map((l) => l.name);
  if (sharing.length > 0) {
    return refused([{
      code: "SHARED_GRID", subject: layout.name,
      message: `${layout.name} shares its block file ${layout.blockdataFilepath} with ${sharing.length === 1 ? "another layout" : "other layouts"}: `
        + `${sharing.join(", ")}. A resize would change those blocks too.`,
      fix: `Give ${layout.name} its own copy of the block file in data/layouts/layouts.json first.`,
    }]);
  }
  const binPath = `${root}/${layout.blockdataFilepath}`;
  const binBytes = readFileSync(binPath);
  const oldBlocks = parseBlocks(binBytes, proj.profile);
  const oldCount = from.width * from.height;
  if (oldBlocks.length < oldCount) {
    throw new Error(`${layout.blockdataFilepath} holds ${oldBlocks.length} blocks, but ${from.width}x${from.height} needs ${oldCount}`);
  }

  const borderSize: Size = { width: layout.borderWidth, height: layout.borderHeight };
  const hasBorder = borderSize.width > 0 && borderSize.height > 0;
  const border = hasBorder ? parseBlocks(readFileSync(`${root}/${layout.borderFilepath}`), proj.profile) : [];
  // Border files store collision 0 and the engine makes them solid when it draws them, so a filled cell has to say so itself.
  const fill = (x: number, y: number): Block =>
    ({ metatileId: borderCellAt(border, borderSize, x, y).metatileId, collision: 1, elevation: 0 });

  const kept = Math.max(0, Math.min(to.width, shift.dx + from.width) - Math.max(0, shift.dx))
    * Math.max(0, Math.min(to.height, shift.dy + from.height) - Math.max(0, shift.dy));
  const added = to.width * to.height - kept;
  let newBlocks: Block[] | undefined;
  if (added > 0 && !hasBorder) {
    refusals.push({
      code: "NO_BORDER", message: `${layout.name} has a ${borderSize.width}x${borderSize.height} border, so there is no block to fill ${plural(added, "new cell")} with.`,
      fix: "Give the layout a border first, or choose a size that adds no cells.", subject: layout.name,
    });
  } else {
    const badBorder = border.length !== borderSize.width * borderSize.height;
    const planned: Layout = { ...layout, ...to };
    if (added > 0 && badBorder) refusals.push(...guardLayoutSave(proj, planned, [], border));
    else {
      newBlocks = resizeCells(oldBlocks, from, to, shift, fill);
      refusals.push(...guardLayoutSave(proj, planned, newBlocks));
    }
  }

  // ---------------------------------------------------------------- events
  const onLayout = maps.filter((m) => m.data.layout === layoutId);
  const affected = new Set(onLayout);
  const editsByMap = new Map<DiskMap, JsonEdit[]>(maps.map((m) => [m, []]));
  const setNumber = (map: DiskMap, path: JsonEdit["path"], before: number, after: number): void => {
    if (!Number.isInteger(before)) throw new Error(`${mapFile(map.name)}: ${path.join(".")} is not a whole number`);
    if (after !== before) editsByMap.get(map)!.push({ path, value: after });
  };
  const strands = (e: MapEvent): boolean => isInside(from, e.x, e.y) && !isInside(to, e.x + shift.dx, e.y + shift.dy);
  const stranded: string[] = [];
  const eventItems: ImpactItem[] = [];
  const outsideItems: ImpactItem[] = [];
  for (const map of onLayout) {
    const events = eventsOf(map);
    for (const e of events) {
      const x = e.x + shift.dx;
      const y = e.y + shift.dy;
      if (moves) {
        setNumber(map, [e.list, e.index, "x"], e.x, x);
        setNumber(map, [e.list, e.index, "y"], e.y, y);
      }
      if (strands(e)) stranded.push(`${map.name}: ${e.kind} ${e.index} at (${e.x}, ${e.y}) would be at (${x}, ${y})`);
      if (!isInside(from, e.x, e.y)) {
        outsideItems.push({
          code: "EVENT_ALREADY_OUTSIDE", subject: map.name, files: [],
          message: `${map.name}: ${e.kind} ${e.index} at (${e.x}, ${e.y}) was already outside the map`
            + (moves ? `, and moves to (${x}, ${y}).` : "."),
        });
      }
    }
    if (moves && events.length > 0) {
      eventItems.push({
        code: "EVENT_MOVED", subject: map.name, files: [mapFile(map.name)],
        message: `${map.name}: ${plural(events.length, "event")} ${events.length === 1 ? "moves" : "move"} by ${shiftText(shift)}.`,
      });
    }
  }
  if (stranded.length > 0) {
    refusals.push({
      code: "EVENTS_OUTSIDE", message: [`${plural(stranded.length, "event")} would be outside the ${to.width}x${to.height} map:`, ...stranded].join("\n"),
      fix: "Move or delete these events first, or choose another size or anchor.", subject: layout.name,
    });
  }

  // A map borrowing events from another map on the same layout is fine: both move together.
  for (const map of maps) {
    const lender = map.raw.shared_events_map;
    if (typeof lender !== "string" || lender === "") continue;
    const source = byName.get(lender);
    const borrows = affected.has(map);
    if (borrows === (source !== undefined && affected.has(source))) continue;
    const lost = borrows && source !== undefined ? eventsOf(source).filter(strands).length : 0;
    if (borrows && source === undefined) {
      refusals.push({
        code: "UNKNOWN_VALUE", message: `${map.name} takes its events from ${lender}, which is not a map in this project.`,
        fix: `Correct shared_events_map in ${mapFile(map.name)}.`, subject: map.name,
      });
    } else if (moves || lost > 0) {
      refusals.push({
        code: "SHARED_EVENTS", subject: map.name,
        message: `${map.name} takes its events from ${lender}, which is on another layout, so `
          + (moves ? "the events cannot follow the content of both maps." : `${plural(lost, "event")} would be outside the ${to.width}x${to.height} map.`),
        fix: moves ? "Use the anchor that keeps the content in place (top left)." : "Choose a size that keeps every shared event inside the map.",
      });
    }
  }

  // ---------------------------------------------------------------- connections
  const layoutById = new Map(layouts.map((l) => [l.id, l]));
  const shiftOf = (m: DiskMap | undefined): Shift => (m !== undefined && affected.has(m) ? shift : NO_SHIFT);
  const oldSizeOf = (m: DiskMap): Size | undefined => {
    const l = layoutById.get(m.data.layout);
    return l && { width: l.width, height: l.height };
  };
  const newSizeOf = (m: DiskMap): Size | undefined => (affected.has(m) ? to : oldSizeOf(m));
  const offsetItems: ImpactItem[] = [];
  for (const map of maps) {
    const oldHere = oldSizeOf(map);
    const newHere = newSizeOf(map);
    const edges: { c: Connection; target: string; touched: boolean; before: ReturnType<typeof edgeSpan>; after: ReturnType<typeof edgeSpan> }[] = [];
    map.data.connections.forEach((c, index) => {
      const target = byId.get(c.map);
      const touched = affected.has(map) || (target !== undefined && affected.has(target));
      if (!isPlanar(c.direction)) return;
      const offset = touched ? shiftOffset(c.direction, c.offset, shiftOf(map), shiftOf(target)) : c.offset;
      if (!Object.is(offset, c.offset)) {
        setNumber(map, ["connections", index, "offset"], c.offset, offset);
        offsetItems.push({
          code: "OFFSET_CHANGED", subject: map.name, files: [mapFile(map.name)],
          message: `${map.name}: the ${c.direction} connection to ${target?.name ?? c.map} changes its offset from ${c.offset} to ${offset}.`,
        });
      }
      const oldTarget = target && oldSizeOf(target);
      const newTarget = target && newSizeOf(target);
      if (!target || !oldHere || !newHere || !oldTarget || !newTarget) return; // a missing map or layout has no place on the edge
      const before = spanOnEdge(oldHere, oldTarget, c, c.offset);
      const after = spanOnEdge(newHere, newTarget, c, offset);
      if (touched
        && overlaps(before, edgeSpan({ x: 0, y: 0, ...oldHere }, c.direction))
        && !overlaps(after, edgeSpan({ x: 0, y: 0, ...newHere }, c.direction))) {
        refusals.push({
          code: "NO_EDGE_OVERLAP", message: `${map.name} and ${target.name} would no longer share any block of ${map.name}'s ${c.direction} edge.`,
          fix: "Choose another size or anchor, or remove the connection first.", subject: map.name,
        });
      }
      for (const other of edges) {
        if (other.c.direction !== c.direction || !(touched || other.touched)) continue;
        if (overlaps(before, other.before) || !overlaps(after, other.after)) continue;
        refusals.push({
          code: "EDGE_OVERLAP", message: `${other.target} and ${target.name} would overlap on ${map.name}'s ${c.direction} edge.`,
          fix: "Choose another size or anchor, or move one of the connections first.", subject: map.name,
        });
      }
      edges.push({ c, target: target.name, touched, before, after });
    });
  }

  if (refusals.length > 0 || newBlocks === undefined) return refused(refusals);

  // ---------------------------------------------------------------- files
  const layoutEdits: JsonEdit[] = [];
  if (to.width !== from.width) layoutEdits.push({ path: ["layouts", layoutIndex, "width"], value: to.width });
  if (to.height !== from.height) layoutEdits.push({ path: ["layouts", layoutIndex, "height"], value: to.height });
  const layoutsAfter = splice(layoutsBytes, layoutEdits);
  const binAfter = encodeBlocks(newBlocks, proj.profile);

  if (!isDeepStrictEqual(JSON.parse(layoutsAfter.toString("utf8")), withEdits(JSON.parse(layoutsText) as Json, layoutEdits))
    || !isDeepStrictEqual(parseLayouts(layoutsAfter.toString("utf8")).layouts, layouts.map((l, i) => (i === layoutIndex ? { ...l, ...to } : l)))) {
    throw new Error("data/layouts/layouts.json does not read back as the requested change");
  }
  if (binAfter.length !== to.width * to.height * 2 || !isDeepStrictEqual(parseBlocks(binAfter, proj.profile), newBlocks)) {
    throw new Error(`${layout.blockdataFilepath} does not read back as the requested change`);
  }

  const files: AtomicEntry[] = [
    { path: proj.paths.layoutsJson, before: layoutsBytes, after: layoutsAfter },
    { path: binPath, before: binBytes, after: binAfter },
  ];
  for (const [map, edits] of editsByMap) {
    if (edits.length === 0) continue;
    const after = splice(map.bytes, edits);
    const text = after.toString("utf8");
    const expected = withEdits(map.raw, edits);
    if (!isDeepStrictEqual(JSON.parse(text), expected) || !isDeepStrictEqual(parseMap(text), parseMap(JSON.stringify(expected)))) {
      throw new Error(`${mapFile(map.name)} does not read back as the requested change`);
    }
    files.push({ path: proj.paths.mapJson(map.name), before: map.bytes, after });
  }

  // ---------------------------------------------------------------- report
  const changed = files.filter((f) => !f.before!.equals(f.after));
  const binFiles = binAfter.equals(binBytes) ? [] : [layout.blockdataFilepath];
  impact.push({
    code: "SIZE_CHANGE", subject: layout.name, files: ["data/layouts/layouts.json", ...binFiles],
    message: `${layout.name} changes from ${from.width}x${from.height} to ${to.width}x${to.height} blocks.`,
  });
  const others = onLayout.filter((m) => m.name !== change.map).map((m) => m.name);
  if (others.length > 0) {
    impact.push({
      code: "SHARED_WITH", subject: layout.name, files: [],
      message: `${plural(others.length, "other map")} on this layout ${others.length === 1 ? "changes" : "change"} too: ${others.join(", ")}.`,
    });
  }
  const cut = oldBlocks.slice(0, oldCount).map((block, i) => ({ block, x: i % from.width, y: Math.floor(i / from.width) }))
    .filter(({ x, y }) => !isInside(to, x + shift.dx, y + shift.dy));
  if (cut.length > 0) {
    // A layout without a usable border has no fill to compare with, so every cut cell counts as content.
    const differing = cut.filter(({ block, x, y }) =>
      border.length !== borderSize.width * borderSize.height || !hasBorder || !isDeepStrictEqual(block, fill(x, y))).length;
    impact.push({
      code: "CELLS_CUT", subject: layout.name, files: binFiles,
      message: `${plural(cut.length, "cell")} ${cut.length === 1 ? "is" : "are"} cut; ${differing} of them ${differing === 1 ? "differs" : "differ"} from the border fill.`,
    });
  }
  if (added > 0) {
    const sides = [
      shift.dy > 0 && "top", shift.dy + from.height < to.height && "bottom",
      shift.dx > 0 && "left", shift.dx + from.width < to.width && "right",
    ].filter((s) => s !== false);
    impact.push({
      code: "CELLS_ADDED", subject: layout.name, files: binFiles,
      message: `${plural(added, "cell")} ${added === 1 ? "is" : "are"} filled from the border, on these sides: ${sides.join(", ")}.`,
    });
  }
  const tail = Math.ceil(binBytes.length / 2) - oldCount;
  if (tail > 0) {
    impact.push({
      code: "TAIL_DROPPED", subject: layout.blockdataFilepath, files: binFiles,
      message: `${plural(tail, "block")} past the declared size ${tail === 1 ? "is" : "are"} dropped from ${layout.blockdataFilepath}.`,
    });
  }
  impact.push(...eventItems, ...outsideItems, ...offsetItems);
  if (hasBorder && (shift.dx % borderSize.width !== 0 || shift.dy % borderSize.height !== 0)) {
    impact.push({
      code: "BORDER_PHASE", subject: layout.name, files: [],
      message: `The ${borderSize.width}x${borderSize.height} border pattern shifts against the content on every side, because the game counts it from the new top-left corner.`,
    });
  }
  return { files: changed, refusals: [], impact };
}
