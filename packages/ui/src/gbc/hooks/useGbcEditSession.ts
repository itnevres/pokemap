import { useCallback, useEffect, useMemo, useRef } from "react";
import type { AddEventForm, EventKind as CreatedEventKind } from "@pokemap/core/addEvent/types";
import { useEditSessionCore, type BlockCheckReply, type BlockEditSession, type EditTicket, type EventCreateSession } from "../../shared/useEditSessionCore.js";
import { useTilesetVersion } from "../../shared/tilesetVersion.js";
import type { Block, GbcMapEvents } from "@pokemap/core/gbc/model/types";
import type { GbcStamp } from "@pokemap/core/gbc/edit/paint";
import type { GbcEventKind, GbcWarpRenumberWarning } from "@pokemap/core/gbc/edit/events";
import { isRecord } from "../../shared/format.js";

export type { GbcEventKind, GbcWarpRenumberWarning };

/** The `paint/apply` request bodies (`gbcEditRoutes.ts`'s `paintApply`). Coordinates are BLOCKS (32 px). */
export type GbcPaintBody =
  | { tool: "pencil"; targets: { x: number; y: number }[]; stamp: GbcStamp; origin: { x: number; y: number } }
  | { tool: "rect"; x0: number; y0: number; x1: number; y1: number; stamp: GbcStamp; origin: { x: number; y: number } }
  | { tool: "bucket"; x: number; y: number; replacement: { metatileId: number } }
  | { tool: "terrain"; brushId: string; mode: "paint" | "erase"; targets: { x: number; y: number }[] }
  | { tool: "shift"; dx: number; dy: number };

export interface UseGbcEditSessionResult {
  blocks: Block[];
  events: GbcMapEvents;
  /** Plan 14.2 fix hop A: the map's EFFECTIVE metatile count as of the latest session reply (the
   *  server's `sessionBody`, `gbcEditRoutes.ts`) -- the same `ts.metatiles.length` the map payload
   *  reports, but recomputed after the tileset overlay is applied, so a block appended by the
   *  block editor's "Save as new" shows up here immediately and disappears again on the undo of
   *  that append. `undefined` until a reply arrives (and after a discard, which closes the
   *  session), so callers fall back to the map payload's own `data.metatileCount`. */
  metatileCount?: number;
  isDirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  beginStroke(): Promise<void>;
  applyPaint(body: GbcPaintBody): Promise<void>;
  endStroke(): Promise<void>;
  undo(): Promise<void>;
  redo(): Promise<void>;
  /** Closes the server session and restores the seed (what the map looked like on disk), NOT an empty grid --
   *  the same blank-canvas regression `useEditSession.ts`'s `discard` doc comment (lines 97-128) postmortems.
   *  Throws on a non-ok response so a failed discard is never shown as a success. */
  discard(): Promise<void>;
  /** `SaveDialog` commits with a plain fetch, and a commit closes the server session; this tells the client.
   *  Blocks/events stay as they are -- they ARE what is on disk now (`useEditSession.ts` `markClean`, lines 41-54). */
  markClean(): void;
  /** See `EditSessionCore.revision`. */
  revision?(): number;
  /** Coordinates are STEPS (16 px), the `.asm` event grid. */
  moveEvent(kind: GbcEventKind, index: number, x: number, y: number): Promise<void>;
  /** `args` are the macro's arguments as source text, in macro order. */
  addEvent(kind: GbcEventKind, args: string[], objectConst?: string): Promise<void>;
  deleteEvent(kind: GbcEventKind, index: number): Promise<{ warpRenumberWarnings: GbcWarpRenumberWarning[] }>;
  /** Applies the full session body returned by SignEditor without a second request. */
  applyExternalSession?(body: unknown): void;
  /** Plan 3 row 3e: mirrors the EncounterEditor reply's session flags (it carries no blocks or events). */
  applyFlags?(flags: { isDirty: boolean; canUndo: boolean; canRedo: boolean }): void;
}

interface SessionBody {
  blocks: Block[];
  /** `null` only on undo/redo's "nothing open" no-op (`NOTHING_OPEN` in `gbcEditRoutes.ts`). */
  events: GbcMapEvents | null;
  isDirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** Plan 14.2 fix hop A: present on every real session body. */
  metatileCount?: number;
  warpRenumberWarnings?: GbcWarpRenumberWarning[];
}

const EVENT_LISTS = ["warps", "coords", "bgs", "objects", "sceneScripts", "callbacks", "objectConsts"] as const;

export function isSessionBody(x: unknown): x is SessionBody {
  if (!isRecord(x)) return false;
  if (!Array.isArray(x.blocks) || !x.blocks.every((b) => isRecord(b) && Number.isInteger(b.metatileId))) return false;
  if (x.events !== null) {
    if (!isRecord(x.events) || !EVENT_LISTS.every((k) => Array.isArray((x.events as Record<string, unknown>)[k]))) return false;
    const eventList = (value: unknown, strings: string[], numbers: string[] = []) => Array.isArray(value)
      && value.every(event => isRecord(event) && Number.isFinite(event.x) && Number.isFinite(event.y)
        && strings.every(key => typeof event[key] === "string") && numbers.every(key => Number.isFinite(event[key])));
    if (!eventList(x.events.objects, ["sprite", "moveData", "hour1", "hour2", "palette", "objectType", "script", "eventFlag"], ["radiusX", "radiusY", "sightRange", "lineIndex"])
      || !eventList(x.events.warps, ["mapConst"], ["destWarp", "lineIndex"])
      || !eventList(x.events.coords, ["sceneConst", "script"], ["lineIndex"])
      || !eventList(x.events.bgs, ["bgEventType", "script"], ["lineIndex"])) return false;
  }
  if (typeof x.isDirty !== "boolean" || typeof x.canUndo !== "boolean" || typeof x.canRedo !== "boolean") return false;
  // Plan 14.2 fix hop A: the effective metatile count, when the server sends one, is a count.
  if (x.metatileCount !== undefined && !Number.isInteger(x.metatileCount)) return false;
  if (x.warpRenumberWarnings !== undefined) {
    const w = x.warpRenumberWarnings;
    if (!Array.isArray(w) || !w.every((e) => isRecord(e) && typeof e.fromMap === "string" && Number.isInteger(e.warpIndex) && Number.isInteger(e.destWarp))) return false;
  }
  return true;
}

const NO_EVENTS: GbcMapEvents = { warps: [], coords: [], bgs: [], objects: [], sceneScripts: [], callbacks: [], objectConsts: [] };

/** Plan 14.2 fix hop A: the session state's own shape. The effective metatile count rides along with
 *  blocks/events so the shared core's reset rules cover it for free -- a map or seed change re-seeds
 *  from `seed` (count undefined) and `discard` drops the stored state. */
interface GbcSessionState {
  blocks: Block[];
  events: GbcMapEvents;
  metatileCount?: number;
}

/** The state a real session body implies; a body without a count keeps the one already reported. */
const stateFrom = (d: SessionBody, events: GbcMapEvents, prev: GbcSessionState): GbcSessionState => ({
  blocks: d.blocks, events, metatileCount: d.metatileCount ?? prev.metatileCount,
});

/**
 * The client face of `gbcEditRoutes.ts` (`/api/edit/:map/*`), mirroring `useEditSession.ts` for GBA with the
 * same discipline: a thin mirror of whatever the server's session holds, never computing anything itself.
 *
 * Both families use the shared core for map/seed-derived state and ordered response tickets.
 * Differences from the GBA hook, all deliberate:
 * - Every response is shape-checked (RESUME) before it touches state; a malformed one throws with the state unchanged.
 * - The server's `{ error }` body is surfaced as the thrown message: event refusals (a referenced object const,
 *   the 15-object cap) are 400s whose text is the whole explanation.
 * - All event ops return the full session (`blocks` + `events` + flags), so there is none of GBA's
 *   `callEvent` canUndo-guessing.
 *
 * Lives in `GbcApp`, always mounted, so a World/Dungeon round trip never loses the client's view of a session
 * the server still holds dirty (the reasoning at `App.tsx:50-62`).
 */
export function useGbcEditSession(mapName: string | null, initialBlocks?: Block[], initialEvents?: GbcMapEvents): UseGbcEditSessionResult & EventCreateSession & BlockEditSession {
  const seed = useMemo<GbcSessionState>(() => ({ blocks: initialBlocks ?? [], events: initialEvents ?? NO_EVENTS }), [initialBlocks, initialEvents]);
  const { state, isDirty, canUndo, canRedo, post: corePost, load, apply, barrier, discard, markClean, revision } = useEditSessionCore("/api/edit", mapName, seed, { readServerError: true });
  const { blocks, events, metatileCount } = state;

  // Shared hydration tail for both reads below (mount/seed change and a tileset-version change).
  const hydrate = useCallback((reply: { data: unknown; ticket: EditTicket } | null) => {
    if (!reply || !isSessionBody(reply.data)) return;
    const d = reply.data;
    if (d.events === null) return;
    const nextEvents = d.events;
    apply({ state: (prev) => stateFrom(d, nextEvents, prev), isDirty: d.isDirty, canUndo: d.canUndo, canRedo: d.canRedo }, reply.ticket);
  }, [apply]);

  useEffect(() => {
    if (mapName === null) return;
    void load<unknown>().then(hydrate).catch(() => {});
  }, [load, hydrate, mapName, seed]);

  // Q7 (b): another map's append or undo on a SHARED tileset moves the hub's tileset version, and this
  // map's effective metatile count changes with it even though nothing was edited here. The hub announces
  // that only through `tilesetVersion`, so re-read the session when it moves -- the reply carries the
  // fresh count through the same hydration path above. The first value this hook sees is its mount value,
  // not a change, so it triggers no read; errors are swallowed (passive refresh, not a player action).
  const tilesetVersion = useTilesetVersion();
  const seenTilesetVersion = useRef(tilesetVersion);
  useEffect(() => {
    if (seenTilesetVersion.current === tilesetVersion) return;
    seenTilesetVersion.current = tilesetVersion;
    if (mapName === null) return;
    void load<unknown>().then(hydrate).catch(() => {});
  }, [tilesetVersion, load, hydrate, mapName]);

  const postSession = useCallback(async (path: string, body?: unknown): Promise<{ data: SessionBody; applied: boolean } | null> => {
    const reply = await corePost<unknown>(path, body);
    if (!reply) return null;
    const d = reply.data;
    if (!isSessionBody(d)) throw new Error(`POST /api/edit/${mapName}${path} returned an unexpected shape`);
    if (d.events === null) return null; // nothing open server-side (undo/redo no-op): leave the client as it is
    const nextEvents = d.events;
    const applied = apply({ state: (prev) => stateFrom(d, nextEvents, prev), isDirty: d.isDirty, canUndo: d.canUndo, canRedo: d.canRedo }, reply.ticket);
    return { data: d, applied };
  }, [corePost, apply, mapName]);

  const post = useCallback((path: string, body?: unknown) => postSession(path, body).then((reply) => reply?.data ?? null), [postSession]);
  const blockCheck = useCallback((request: unknown, revision: string) =>
    corePost<BlockCheckReply>("/block/check", { ...(request as object), revision }).then((reply) => reply?.data ?? null), [corePost]);
  const blockPreview = useCallback((request: unknown) =>
    corePost<{ png: string }>("/block/preview", request).then((reply) => reply?.data ?? null), [corePost]);
  const blockApply = useCallback((request: unknown, revision: string) =>
    postSession("/block/apply", { ...(request as object), revision }).then((reply) => reply?.applied ?? false), [postSession]);

  const createEvent = useCallback(async (form: AddEventForm) => {
    const reply = await corePost<SessionBody & { created: { kind: CreatedEventKind; index: number } }>("/event/create", form);
    if (!reply || reply.ticket.isCurrent?.() === false) return null;
    const d = reply.data;
    if (!isSessionBody(d) || d.events === null) throw new Error(`POST /api/edit/${mapName}/event/create returned an unexpected shape`);
    const nextEvents = d.events;
    return apply({ state: (prev) => stateFrom(d, nextEvents, prev), isDirty: d.isDirty, canUndo: d.canUndo, canRedo: d.canRedo }, reply.ticket) ? d.created : null;
  }, [corePost, apply, mapName]);

  const beginStroke = useCallback(() => post("/paint/begin").then(() => {}), [post]);
  const applyPaint = useCallback((body: GbcPaintBody) => post("/paint/apply", body).then(() => {}), [post]);
  const endStroke = useCallback(() => post("/paint/end").then(() => {}), [post]);
  const undo = useCallback(() => post("/undo").then(() => {}), [post]);
  const redo = useCallback(() => post("/redo").then(() => {}), [post]);
  const moveEvent = useCallback((kind: GbcEventKind, index: number, x: number, y: number) => post("/event/move", { kind, index, x, y }).then(() => {}), [post]);
  const addEvent = useCallback(
    (kind: GbcEventKind, args: string[], objectConst?: string) => post("/event/add", objectConst === undefined ? { kind, args } : { kind, args, objectConst }).then(() => {}),
    [post],
  );
  const deleteEvent = useCallback(
    (kind: GbcEventKind, index: number) => post("/event/delete", { kind, index }).then((d) => ({ warpRenumberWarnings: d?.warpRenumberWarnings ?? [] })),
    [post],
  );
  const applyExternalSession = useCallback((body: unknown) => {
    if (!isSessionBody(body) || body.events === null) return;
    const nextEvents = body.events;
    apply({ state: (prev) => stateFrom(body, nextEvents, prev), isDirty: body.isDirty, canUndo: body.canUndo, canRedo: body.canRedo });
  }, [apply]);

  const applyFlags = useCallback((flags: { isDirty: boolean; canUndo: boolean; canRedo: boolean }) => { apply(flags); }, [apply]);

  return {
    blocks, events, metatileCount, isDirty, canUndo, canRedo,
    beginStroke, applyPaint, endStroke, undo, redo, discard, markClean, revision, createEvent, barrier, blockCheck, blockPreview, blockApply, moveEvent, addEvent, deleteEvent, applyExternalSession, applyFlags,
  };
}
