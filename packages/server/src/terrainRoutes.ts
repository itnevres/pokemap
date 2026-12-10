import type { IncomingMessage } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { TERRAIN_LIBRARY_PATH } from "@pokemap/core/config/paths";
import {
  isTerrainLibraryFile,
  validateBrush,
  isBrushCompatible,
  type TerrainLibraryFile,
} from "@pokemap/core/terrain/library";
import type { TerrainBrush } from "@pokemap/core/terrain/model";
import { writeFilesAtomically } from "@pokemap/core/write/atomic";
import { errorMessage } from "@pokemap/core/errorMessage";
import { decodeSegment, jsonBody } from "./http.js";

/**
 * The terrain brush LIBRARY routes (Plan 14B task 14B-3): list, create,
 * replace, rename and delete the user's saved terrain brushes in
 * `pokemap/terrain-brushes.json`. Like `patternRoutes.ts`, this is a factory
 * returning a handler that answers only the paths it owns -- returning `true`
 * after answering, `false` and sending nothing otherwise -- so both server
 * families mount it ONCE next to `patternRoute`. The module imports nothing
 * from `Project`/`GbcProject`, so a test can mount it against a bare temp root
 * with just `{ root, family }` (`terrainRoutes.test.ts` pins that).
 *
 * URL shapes (14B-5a consumes these):
 *   GET    /api/terrain-brushes        -> 200 TerrainBrush[]   (`[]` when no file)
 *   POST   /api/terrain-brushes        -> 200 TerrainBrush     (server assigns id/createdAt)
 *   PUT    /api/terrain-brushes/<id>   -> 200 TerrainBrush     body { roles, extraMembers, erase }
 *   PATCH  /api/terrain-brushes/<id>   -> 200 TerrainBrush     body { name }
 *   DELETE /api/terrain-brushes/<id>   -> 200 { ok: true }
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
export interface TerrainRouteDeps {
  /** Project root; the library lives at `root/pokemap/terrain-brushes.json`. */
  root: string;
  /** The family this mount serves; a POST body of the other family is a 400. */
  family: "gba" | "gbc";
}

/** The library file is present but is not a valid `TerrainLibraryFile`. */
class CorruptLibrary extends Error {}

function isObjectBody(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Validates a brush name: a string, trimmed, 1..64 characters. Returns the trimmed name on success. */
function checkedName(value: unknown): { ok: true; name: string } | { ok: false; error: string } {
  if (typeof value !== "string") {
    return { ok: false, error: "brush name must be a string" };
  }
  const name = value.trim();
  if (name.length < 1 || name.length > 64) {
    return { ok: false, error: "brush name must be between 1 and 64 characters" };
  }
  return { ok: true, name };
}

function readLibrary(root: string): { brushes: TerrainBrush[]; before: Buffer | null } {
  const file = join(root, TERRAIN_LIBRARY_PATH);
  let raw: Buffer;
  try {
    raw = readFileSync(file);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") return { brushes: [], before: null };
    throw e;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    throw new CorruptLibrary(
      `${TERRAIN_LIBRARY_PATH} is not valid UTF-8 JSON; fix or remove it`,
    );
  }
  if (!isTerrainLibraryFile(parsed)) {
    throw new CorruptLibrary(
      `${TERRAIN_LIBRARY_PATH} is not a valid terrain brush library (wrong version or bad shape); fix or remove it`,
    );
  }
  return { brushes: parsed.brushes, before: raw };
}

function writeLibrary(root: string, brushes: TerrainBrush[], before: Buffer | null): void {
  const file = join(root, TERRAIN_LIBRARY_PATH);
  mkdirSync(dirname(file), { recursive: true });
  const after = Buffer.from(`${JSON.stringify({ version: 1, brushes }, null, 2)}\n`);
  writeFilesAtomically([{ path: file, before, after }], root);
}

export type TerrainLoad =
  | { ok: true; brush: TerrainBrush }
  | { ok: false; kind: "missing" | "corrupt" | "invalid" | "incompatible"; error: string };

export function loadBrushForMap(
  root: string,
  id: string,
  ctx: { family: "gba" | "gbc"; openTilesetFiles: string[]; split: unknown; blockCount?: number },
): TerrainLoad {
  // A corrupt library is reported as a result; a plain I/O failure (unreadable file) throws, so the apply routes catch it.
  let brushes: TerrainBrush[];
  try {
    ({ brushes } = readLibrary(root));
  } catch (e) {
    if (e instanceof CorruptLibrary) return { ok: false, kind: "corrupt", error: e.message };
    throw e;
  }
  const brush = brushes.find((b) => b.id === id);
  if (!brush) return { ok: false, kind: "missing", error: `no brush ${id}` };
  if (brush.family !== ctx.family) {
    return {
      ok: false,
      kind: "incompatible",
      error: `this brush is for ${brush.family}, not ${ctx.family}`,
    };
  }
  const compatible = isBrushCompatible(brush, ctx.openTilesetFiles, ctx.split);
  if (!compatible.compatible) return { ok: false, kind: "incompatible", error: compatible.reason! };
  const reasons = validateBrush(brush, { blockCount: ctx.blockCount });
  if (reasons.length > 0) return { ok: false, kind: "invalid", error: reasons.join("; ") };
  return { ok: true, brush };
}

export function terrainRoutes(
  deps: TerrainRouteDeps,
): (req: IncomingMessage, url: URL, send: (code: number, body: unknown) => unknown) => boolean {
  const { root, family } = deps;

  return (req, url, send): boolean => {
    const pathname = url.pathname;

    if (pathname === "/api/terrain-brushes" && req.method === "GET") {
      try {
        const { brushes } = readLibrary(root);
        send(200, brushes);
      } catch (e) {
        if (e instanceof CorruptLibrary) { send(409, { error: e.message }); return true; }
        send(500, { error: errorMessage(e) });
      }
      return true;
    }

    if (pathname === "/api/terrain-brushes" && req.method === "POST") {
      jsonBody(req, send, isObjectBody, "a brush object", (body) => {
        try {
          const { brushes, before } = readLibrary(root);

          if (body.family !== family) {
            return send(400, { error: `brush family must be ${family}` });
          }

          const nameCheck = checkedName(body.name);
          if (!nameCheck.ok) return send(400, { error: nameCheck.error });

          if (brushes.some((b) => b.name === nameCheck.name)) {
            return send(409, { error: `a brush named ${nameCheck.name} already exists` });
          }

          // Build the object from the named fields only, in this order; any
          // client `id`/`createdAt`/unknown fields are ignored.
          const brush: TerrainBrush = {
            id: randomUUID(),
            name: nameCheck.name,
            family: body.family as "gba" | "gbc",
            tilesetFiles: body.tilesetFiles as string[],
            ...(body.split !== undefined ? { split: body.split } : {}),
            roles: body.roles as Record<string, { metatileId: number; collision?: number; elevation?: number }>,
            extraMembers: body.extraMembers as number[],
            erase: body.erase as { metatileId: number; collision?: number; elevation?: number },
            createdAt: Date.now(),
          };

          const candidate: TerrainLibraryFile = { version: 1, brushes: [...brushes, brush] };
          if (!isTerrainLibraryFile(candidate)) {
            return send(400, { error: `not a valid brush: ${nameCheck.name}` });
          }

          const reasons = validateBrush(brush);
          if (reasons.length > 0) {
            return send(400, { error: reasons.join("; ") });
          }

          writeLibrary(root, candidate.brushes, before);
          return send(200, brush);
        } catch (e) {
          if (e instanceof CorruptLibrary) return send(409, { error: e.message });
          throw e;
        }
      });
      return true;
    }

    const idMatch = /^\/api\/terrain-brushes\/(.+)$/.exec(pathname);
    if (idMatch && (req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE")) {
      const rawId = idMatch[1]!;
      const id = decodeSegment(rawId);
      if (id === undefined) { send(400, { error: `malformed brush id ${rawId}` }); return true; }

      if (req.method === "DELETE") {
        try {
          const { brushes, before } = readLibrary(root);
          const index = brushes.findIndex((b) => b.id === id);
          if (index < 0) { send(404, { error: `no brush ${id}` }); return true; }
          brushes.splice(index, 1);
          writeLibrary(root, brushes, before);
          send(200, { ok: true });
        } catch (e) {
          if (e instanceof CorruptLibrary) { send(409, { error: e.message }); return true; }
          send(500, { error: errorMessage(e) });
        }
        return true;
      }

      if (req.method === "PUT") {
        jsonBody(req, send, isObjectBody, "a brush object", (body) => {
          try {
            const { brushes, before } = readLibrary(root);
            const brush = brushes.find((b) => b.id === id);
            if (!brush) { send(404, { error: `no brush ${id}` }); return; }

            const replacement: TerrainBrush = {
              ...brush,
              roles: body.roles as Record<string, { metatileId: number; collision?: number; elevation?: number }>,
              extraMembers: body.extraMembers as number[],
              erase: body.erase as { metatileId: number; collision?: number; elevation?: number },
            };

            const candidate: TerrainLibraryFile = {
              version: 1,
              brushes: brushes.map((b) => (b.id === id ? replacement : b)),
            };
            if (!isTerrainLibraryFile(candidate)) {
              return send(400, { error: `not a valid brush: ${brush.name}` });
            }

            const reasons = validateBrush(replacement);
            if (reasons.length > 0) {
              return send(400, { error: reasons.join("; ") });
            }

            writeLibrary(root, candidate.brushes, before);
            send(200, replacement);
          } catch (e) {
            if (e instanceof CorruptLibrary) { send(409, { error: e.message }); return; }
            throw e;
          }
        });
        return true;
      }

      // PATCH
      jsonBody(req, send, isObjectBody, "a brush object", (body) => {
        try {
          const { brushes, before } = readLibrary(root);
          const brush = brushes.find((b) => b.id === id);
          if (!brush) { send(404, { error: `no brush ${id}` }); return; }

          const nameCheck = checkedName(body.name);
          if (!nameCheck.ok) { send(400, { error: nameCheck.error }); return; }

          if (brushes.some((b) => b.id !== id && b.name === nameCheck.name)) {
            send(409, { error: `a brush named ${nameCheck.name} already exists` });
            return;
          }

          const renamed: TerrainBrush = { ...brush, name: nameCheck.name };

          const candidate: TerrainLibraryFile = {
            version: 1,
            brushes: brushes.map((b) => (b.id === id ? renamed : b)),
          };
          if (!isTerrainLibraryFile(candidate)) {
            return send(400, { error: `not a valid brush: ${nameCheck.name}` });
          }

          // A rename changes the name only: a brush that is already listed disabled (T18) can still be renamed.
          writeLibrary(root, candidate.brushes, before);
          send(200, renamed);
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
