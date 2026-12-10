import type { IncomingMessage } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { BlockEditRefusal } from "@pokemap/core/blockEdit/types";
import { EncounterEditError } from "@pokemap/core/edit/encounters";
import { WildEditError } from "@pokemap/core/gbc/edit/wild";
import { WildPatchError } from "@pokemap/core/gbc/write/wildPatch";
import type { EditCommandStack } from "@pokemap/core/edit/commands";
import { errorMessage } from "@pokemap/core/errorMessage";
import { BodyTooLarge, decodeSegment, jsonBody } from "./http.js";
import { brokenPathBody } from "./brokenComponents.js";
import { snapshotCommand } from "./editSessions.js";
import type { SessionStore } from "./sessionStore.js";
import { requireSharedFileOwnership, type SharedFileEntry } from "./sharedFileOwnership.js";

type Send = (code: number, body: unknown) => void;
type Body = Record<string, unknown>;

/** A request body the ops cannot read (unknown `op`, a field of the wrong type): answered 400 `{ error }`. */
export class EncounterBadRequest extends Error {
  constructor(message: string) { super(message); this.name = "EncounterBadRequest"; }
}

/** What an open session entry must carry for the encounter routes (both families' entries do). */
export interface EncounterEntryShape extends SharedFileEntry {
  // `any` so one type covers both families' stacks, as `OwnershipEntry` does.
  stack: EditCommandStack<any>;
}

/**
 * Everything family specific. The route module below knows nothing about GBA JSON or GBC asm: it
 * owns URL matching, body parsing, ownership, the undo sequence and error mapping.
 */
export interface EncounterFamilyOps<E extends EncounterEntryShape = EncounterEntryShape> {
  /** The family's undo snapshot (`snapshotOf` / `gbcSnapshotOf`). */
  snapshot(session: E["session"]): object;
  /** The project-relative file `body`'s op will stage into. Throws `EncounterBadRequest` for an unknown op. */
  targetFile(body: Body): string;
  /** The staged tables of map `name`; `entry` is its open session, absent when none is open. JSON-able object. */
  read(name: string, entry?: E): object;
  /** Applies ONE change to `entry.session`. Validates before mutating, so a throw leaves the session as it was. */
  apply(name: string, entry: E, body: Body): void;
}

export interface EncounterRouteContext<E extends EncounterEntryShape> {
  store: SessionStore<E>;
  mapExists(name: string): boolean;
  ops: EncounterFamilyOps<E>;
  /** The family's session reply (what its paint/undo routes answer), merged into a POST reply as `session`. */
  sessionBody(name: string, entry: E): unknown;
  /** Called before every request, like the block-edit routes; the GBA hub passes its tileset overlay sync. */
  syncOverlay?(): unknown;
}

/**
 * `GET|POST /api/edit/:map/encounters`, the same URL in both hubs (Plan 3 row 3c).
 *  - GET reads the STAGED tables and never opens a session.
 *  - POST applies one op as one undo step. Refusals change nothing: no dirty flag, no undo step.
 * Returns true when it answered (or will answer) the request.
 */
export function createEncounterRoutes<E extends EncounterEntryShape>(ctx: EncounterRouteContext<E>): { handle(req: IncomingMessage, url: URL, send: Send): boolean } {
  const { store, ops } = ctx;
  const openEntry = (name: string): E | undefined => (store.has(name) ? store.open(name) : undefined);

  function fail(name: string, error: unknown, send: Send): void {
    if (error instanceof BodyTooLarge) return send(413, { error: "request body too large" });
    const broken = brokenPathBody(error);
    if (broken) return send(409, broken);
    if (error instanceof EncounterEditError || error instanceof WildEditError || error instanceof WildPatchError) {
      return send(400, { error: `${name}: ${error.message}`, code: error.code, closest: "closest" in error ? error.closest : [] });
    }
    if (error instanceof BlockEditRefusal) return send(409, { error: `${name}: ${error.message}`, code: error.code });
    if (error instanceof EncounterBadRequest) return send(400, { error: error.message });
    console.error(error);
    send(500, { error: errorMessage(error) });
  }

  function post(name: string, body: Body, send: Send): void {
    if (typeof body.op !== "string") return send(400, { error: "op: expected a string" });
    ctx.syncOverlay?.();
    // Ownership first: a refused op must not even open (or dirty) a session.
    requireSharedFileOwnership(store.entries(), store.root, name, ops.targetFile(body));
    const existed = store.has(name);
    const entry = store.open(name);
    const wasDirty = entry.session.isDirty;
    const prev = ops.snapshot(entry.session);
    try { ops.apply(name, entry, body); }
    catch (error) {
      // The staging functions validate before mutating, so a refusal left the session untouched.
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
      entry.stack.push(entry.session, snapshotCommand(`encounters ${body.op}`, prev, next));
    }
    const reply = { ...ops.read(name, entry), session: ctx.sessionBody(name, entry) };
    // A no-op that opened the session leaves nothing behind: same rule as a refusal.
    if (noop && !existed && !entry.session.isDirty && !entry.stack.canUndo() && !entry.stack.canRedo()) store.close(name);
    send(200, reply);
  }

  return { handle(req, url, send) {
    const match = /^\/api\/edit\/([^/]+)\/encounters$/.exec(url.pathname);
    if (!match || (req.method !== "GET" && req.method !== "POST")) return false;
    const name = decodeSegment(match[1]!);
    if (name === undefined) { send(400, { error: "malformed percent-escape in path" }); return true; }
    if (!ctx.mapExists(name)) { send(404, { error: `no map ${name}` }); return true; }
    if (req.method === "GET") {
      try { ctx.syncOverlay?.(); send(200, ops.read(name, openEntry(name))); }
      catch (error) { fail(name, error, send); }
      return true;
    }
    // `jsonBody` (D23b) owns reading, size cap and JSON parsing; the handler's own throws map through `fail` (400/409/413), not its blanket 500.
    void jsonBody(req, send, (parsed): parsed is Body => parsed !== null && typeof parsed === "object" && !Array.isArray(parsed), "a JSON object body",
      body => { try { post(name, body, send); } catch (error) { fail(name, error, send); } });
    return true;
  } };
}
