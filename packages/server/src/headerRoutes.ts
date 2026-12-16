import type { IncomingMessage } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { BlockEditRefusal } from "@pokemap/core/blockEdit/types";
import { HeaderEditError } from "@pokemap/core/edit/header";
import { MapsPatchError } from "@pokemap/core/gbc/write/mapsPatch";
import type { EditCommandStack } from "@pokemap/core/edit/commands";
import { errorMessage } from "@pokemap/core/errorMessage";
import { BodyTooLarge, decodeSegment, jsonBody } from "./http.js";
import { brokenPathBody } from "./brokenComponents.js";
import { snapshotCommand } from "./editSessions.js";
import type { SessionStore } from "./sessionStore.js";
import { requireSharedFileOwnership, type SharedFileEntry } from "./sharedFileOwnership.js";

type Send = (code: number, body: unknown) => void;
type Body = Record<string, unknown>;

/** A request body the route cannot read (no string `key`, no `value`): answered 400 `{ error }`. */
export class HeaderBadRequest extends Error {
  constructor(message: string) { super(message); this.name = "HeaderBadRequest"; }
}

/** What an open session entry must carry for the header routes (both families' entries do). */
export interface HeaderEntryShape extends SharedFileEntry {
  // `any` so one type covers every family's stack, as the encounter routes do.
  stack: EditCommandStack<any>;
}

/** Everything family specific; the route module below owns URL matching, body parsing, the undo sequence and error mapping. */
export interface HeaderFamilyOps<E extends HeaderEntryShape = HeaderEntryShape> {
  /** The family's undo snapshot (`snapshotOf`). */
  snapshot(session: E["session"]): object;
  /** The STAGED header of map `name`; `entry` is its open session, absent when none is open. JSON-able object. */
  read(name: string, entry?: E): object;
  /** Applies ONE change to `entry.session`. Validates before mutating, so a throw leaves the session as it was. */
  apply(name: string, entry: E, key: string, value: unknown): void;
  /**
   * Optional (Plan 3 row 2c): the project-relative SHARED file a change of `key` stages into, or undefined
   * when there is none (an unknown key, or a family whose header file belongs to the one map). When it
   * names a file the route runs the one-owner-per-file check before opening a session. GBA passes none.
   */
  targetFile?(key: string): string | undefined;
}

export interface HeaderRouteContext<E extends HeaderEntryShape> {
  store: SessionStore<E>;
  mapExists(name: string): boolean;
  ops: HeaderFamilyOps<E>;
  /** The family's session reply (what its paint/undo routes answer), merged into a POST reply as `session`. */
  sessionBody(name: string, entry: E): unknown;
  /** Called before every request, like the block-edit routes; the GBA hub passes its tileset overlay sync. */
  syncOverlay?(): unknown;
}

/**
 * `GET|POST /api/edit/:map/header` (Plan 3 row 2b).
 *  - GET reads the STAGED header and never opens a session.
 *  - POST `{ key, value }` stages ONE scalar as one undo step. Refusals change nothing: no session, no dirty flag, no undo step.
 * Ownership: GBA has no check (a map's `map.json` belongs to that one map). GBC headers share `data/maps/maps.asm`,
 * so its ops name that file through `targetFile` and a second map's edit is refused 409 `NOT_OWNER` before any
 * session opens, exactly like the encounter routes.
 * Returns true when it answered (or will answer) the request.
 */
export function createHeaderRoutes<E extends HeaderEntryShape>(ctx: HeaderRouteContext<E>): { handle(req: IncomingMessage, url: URL, send: Send): boolean } {
  const { store, ops } = ctx;
  const openEntry = (name: string): E | undefined => (store.has(name) ? store.open(name) : undefined);

  function fail(name: string, error: unknown, send: Send): void {
    if (error instanceof BodyTooLarge) return send(413, { error: "request body too large" });
    const broken = brokenPathBody(error);
    if (broken) return send(409, broken);
    if (error instanceof HeaderEditError) return send(400, { error: `${name}: ${error.message}`, code: error.code, closest: error.closest });
    if (error instanceof MapsPatchError) return send(400, { error: `${name}: ${error.message}`, code: error.code, closest: [] });
    if (error instanceof BlockEditRefusal) return send(409, { error: `${name}: ${error.message}`, code: error.code });
    if (error instanceof HeaderBadRequest) return send(400, { error: error.message });
    console.error(error);
    send(500, { error: errorMessage(error) });
  }

  function post(name: string, body: Body, send: Send): void {
    if (typeof body.key !== "string") throw new HeaderBadRequest("key: expected a string");
    if (!("value" in body)) throw new HeaderBadRequest("value: required");
    const { key, value } = body;
    ctx.syncOverlay?.();
    // Ownership first: a refused edit must not even open (or dirty) a session.
    const target = ops.targetFile?.(key);
    if (target !== undefined) requireSharedFileOwnership(store.entries(), store.root, name, target);
    const existed = store.has(name);
    const entry = store.open(name);
    const wasDirty = entry.session.isDirty;
    const prev = ops.snapshot(entry.session);
    try { ops.apply(name, entry, key, value); }
    catch (error) {
      // The op validates before mutating, so a refusal left the session untouched.
      if (!existed) store.close(name);
      throw error;
    }
    const next = ops.snapshot(entry.session);
    const noop = isDeepStrictEqual(prev, next);
    if (noop) {
      // Setting a value to itself: no undo step, and the dirty flag goes back to what it was.
      Object.assign(entry.session, prev);
      entry.session.isDirty = wasDirty;
    } else {
      entry.stack.push(entry.session, snapshotCommand(`header ${key}`, prev, next));
    }
    const reply = { ...ops.read(name, entry), session: ctx.sessionBody(name, entry) };
    // A no-op that opened the session leaves nothing behind: same rule as a refusal.
    if (noop && !existed && !entry.session.isDirty && !entry.stack.canUndo() && !entry.stack.canRedo()) store.close(name);
    send(200, reply);
  }

  return { handle(req, url, send) {
    const match = /^\/api\/edit\/([^/]+)\/header$/.exec(url.pathname);
    if (!match || (req.method !== "GET" && req.method !== "POST")) return false;
    const name = decodeSegment(match[1]!);
    if (name === undefined) { send(400, { error: "malformed percent-escape in path" }); return true; }
    if (!ctx.mapExists(name)) { send(404, { error: `no map ${name}` }); return true; }
    if (req.method === "GET") {
      try { ctx.syncOverlay?.(); send(200, ops.read(name, openEntry(name))); }
      catch (error) { fail(name, error, send); }
      return true;
    }
    // `jsonBody` (D23b) owns reading, size cap and JSON parsing; the handler's own throws map through `fail`, not its blanket 500.
    void jsonBody(req, send, (parsed): parsed is Body => parsed !== null && typeof parsed === "object" && !Array.isArray(parsed), "a JSON object body",
      body => { try { post(name, body, send); } catch (error) { fail(name, error, send); } });
    return true;
  } };
}
