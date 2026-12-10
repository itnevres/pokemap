import type { IncomingMessage } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PATTERN_LIBRARY_PATH } from "@pokemap/core/config/paths";
import {
  isPatternLibraryFile,
  type PatternCell,
  type PatternLibraryFile,
  type SavedPattern,
} from "@pokemap/core/world/patterns";
import { writeFilesAtomically } from "@pokemap/core/write/atomic";
import { errorMessage } from "@pokemap/core/errorMessage";
import { decodeSegment, jsonBody } from "./http.js";

/**
 * The pattern LIBRARY routes (Plan 14A task 14A-3): list, create, rename and
 * delete the user's saved stamp patterns in `pokemap/patterns.json`. Like
 * `sidecarRoutes.ts`, this is a factory returning a handler that answers only
 * the paths it owns -- returning `true` after answering, `false` and sending
 * nothing otherwise -- so both server families mount it ONCE next to
 * `sidecarRoute`. The module has no family dependency: it imports neither
 * `Project` nor `GbcProject`, so a test can mount it against a bare temp root
 * with just `{ root, family }` (`patternRoutes.test.ts` pins that).
 *
 * URL shapes (14A-6 consumes these):
 *   GET    /api/patterns        -> 200 SavedPattern[]   (`[]` when no file)
 *   POST   /api/patterns        -> 200 SavedPattern     (server assigns id/createdAt)
 *   PATCH  /api/patterns/<id>   -> 200 SavedPattern     body { name }
 *   DELETE /api/patterns/<id>   -> 200 { ok: true }
 *
 * Status codes:
 *   400  bad body / name / id (a malformed percent-escape in the id included)
 *   404  unknown id
 *   409  duplicate name, or a library file that is corrupt / the wrong version
 *        (every route refuses it and never rewrites it -- the bytes stay put)
 *   500  an I/O failure (the server keeps serving)
 *
 * The library is read on EVERY route (including GET), before any mutation.
 */
export interface PatternRouteDeps {
  /** Project root; the library lives at `root/pokemap/patterns.json`. */
  root: string;
  /** The family this mount serves; a POST body of the other family is a 400. */
  family: "gba" | "gbc";
}

/** The library file is present but is not a valid `PatternLibraryFile`. */
class CorruptLibrary extends Error {}

/** A non-null, non-array object (the body guard `jsonBody` needs). */
function isObjectBody(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Validates a pattern name: a string, trimmed, 1..64 characters. Returns the
 * trimmed name on success. The message names the rule in plain words.
 */
function checkedName(value: unknown): { ok: true; name: string } | { ok: false; error: string } {
  if (typeof value !== "string") {
    return { ok: false, error: "pattern name must be a string" };
  }
  const name = value.trim();
  if (name.length < 1 || name.length > 64) {
    return { ok: false, error: "pattern name must be between 1 and 64 characters" };
  }
  return { ok: true, name };
}

/**
 * Reads the library. A missing file (ENOENT, or ENOTDIR when a parent is not a
 * directory) is the empty library with `before: null`; a present-but-invalid
 * file throws `CorruptLibrary`. Any other read error propagates (a 500).
 */
function readLibrary(root: string): { patterns: SavedPattern[]; before: Buffer | null } {
  const file = join(root, PATTERN_LIBRARY_PATH);
  let raw: Buffer;
  try {
    raw = readFileSync(file);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") return { patterns: [], before: null };
    throw e;
  }
  let parsed: unknown;
  try {
    // Strict decode: `toString("utf8")` turns an invalid byte into U+FFFD, which would let a
    // byte-corrupt file parse and then be rewritten with the damage baked in.
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    throw new CorruptLibrary(
      `${PATTERN_LIBRARY_PATH} is not valid UTF-8 JSON; fix or remove it`,
    );
  }
  if (!isPatternLibraryFile(parsed)) {
    throw new CorruptLibrary(
      `${PATTERN_LIBRARY_PATH} is not a valid pattern library (wrong version or bad shape); fix or remove it`,
    );
  }
  return { patterns: parsed.patterns, before: raw };
}

/** Writes the library atomically, creating `pokemap/` first (it is not `.pokemap/`). */
function writeLibrary(root: string, patterns: SavedPattern[], before: Buffer | null): void {
  const file = join(root, PATTERN_LIBRARY_PATH);
  mkdirSync(dirname(file), { recursive: true });
  const after = Buffer.from(`${JSON.stringify({ version: 1, patterns }, null, 2)}\n`);
  writeFilesAtomically([{ path: file, before, after }], root);
}

/**
 * The four routes. Returns a handler that answers a request only when it owns
 * the path, returning `true` then -- the same contract as `sidecarRoutes`.
 * A request for a path it does not own returns `false` and sends nothing.
 *
 * Body-reading routes (POST, PATCH) go through http.ts's `jsonBody`, which
 * owns read/parse/400/413/500; `jsonBody` turns a throw in its handler into a
 * 500, so only `CorruptLibrary` (a 409) is caught inside the handler and
 * re-raised otherwise. The synchronous GET/DELETE bodies are wrapped in
 * try/catch here.
 */
export function patternRoutes(
  deps: PatternRouteDeps,
): (req: IncomingMessage, url: URL, send: (code: number, body: unknown) => unknown) => boolean {
  const { root, family } = deps;

  return (req, url, send): boolean => {
    const pathname = url.pathname;

    if (pathname === "/api/patterns" && req.method === "GET") {
      try {
        const { patterns } = readLibrary(root);
        send(200, patterns);
      } catch (e) {
        if (e instanceof CorruptLibrary) { send(409, { error: e.message }); return true; }
        send(500, { error: errorMessage(e) });
      }
      return true;
    }

    if (pathname === "/api/patterns" && req.method === "POST") {
      // `jsonBody`'s chain settles after this function has already returned
      // `true`, so a throw in here is turned into the 500 by `jsonBody`'s own
      // `.catch`; only `CorruptLibrary` is caught here to answer 409.
      jsonBody(req, send, isObjectBody, "a pattern object", (body) => {
        try {
          const { patterns, before } = readLibrary(root);

          if (body.family !== family) {
            return send(400, { error: `pattern family must be ${family}` });
          }

          const nameCheck = checkedName(body.name);
          if (!nameCheck.ok) return send(400, { error: nameCheck.error });

          if (patterns.some((p) => p.name === nameCheck.name)) {
            return send(409, { error: `a pattern named ${nameCheck.name} already exists` });
          }

          // Build the object from the named fields only, in this order; any
          // client `id`/`createdAt`/unknown fields are ignored.
          const pattern: SavedPattern = {
            id: randomUUID(),
            name: nameCheck.name,
            width: body.width as number,
            height: body.height as number,
            family: body.family as "gba" | "gbc",
            tilesetFiles: body.tilesetFiles as string[],
            ...(body.split !== undefined ? { split: body.split } : {}),
            cells: body.cells as PatternCell[][],
            createdAt: Date.now(),
          };

          const candidate: PatternLibraryFile = { version: 1, patterns: [...patterns, pattern] };
          if (!isPatternLibraryFile(candidate)) {
            return send(400, { error: `not a valid pattern: ${nameCheck.name}` });
          }

          writeLibrary(root, candidate.patterns, before);
          return send(200, pattern);
        } catch (e) {
          if (e instanceof CorruptLibrary) return send(409, { error: e.message });
          throw e;
        }
      });
      return true;
    }

    const idMatch = /^\/api\/patterns\/(.+)$/.exec(pathname);
    if (idMatch && (req.method === "PATCH" || req.method === "DELETE")) {
      const rawId = idMatch[1]!;
      const id = decodeSegment(rawId);
      // Return TRUE, not `send(...)`'s value: the contract is "did I handle this?".
      if (id === undefined) { send(400, { error: `malformed pattern id ${rawId}` }); return true; }

      if (req.method === "DELETE") {
        try {
          const { patterns, before } = readLibrary(root);
          const index = patterns.findIndex((p) => p.id === id);
          if (index < 0) { send(404, { error: `no pattern ${id}` }); return true; }
          patterns.splice(index, 1);
          writeLibrary(root, patterns, before);
          send(200, { ok: true });
        } catch (e) {
          if (e instanceof CorruptLibrary) { send(409, { error: e.message }); return true; }
          send(500, { error: errorMessage(e) });
        }
        return true;
      }

      jsonBody(req, send, isObjectBody, "a pattern object", (body) => {
        try {
          const { patterns, before } = readLibrary(root);
          const pattern = patterns.find((p) => p.id === id);
          if (!pattern) { send(404, { error: `no pattern ${id}` }); return; }

          const nameCheck = checkedName(body.name);
          if (!nameCheck.ok) { send(400, { error: nameCheck.error }); return; }

          if (patterns.some((p) => p.id !== id && p.name === nameCheck.name)) {
            send(409, { error: `a pattern named ${nameCheck.name} already exists` });
            return;
          }

          pattern.name = nameCheck.name;
          writeLibrary(root, patterns, before);
          send(200, pattern);
        } catch (e) {
          if (e instanceof CorruptLibrary) { send(409, { error: e.message }); return; }
          throw e;
        }
      });
      return true;
    }

    return false;
  };
}
