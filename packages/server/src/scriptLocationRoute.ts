import type { IncomingMessage } from "node:http";
import { resolve } from "node:path";
import type { LabelLocation } from "@pokemap/core/defects/symbols";
import { errorMessage } from "@pokemap/core/errorMessage";
import { decodeSegment } from "./http.js";

/**
 * `GET /api/script-location/<label>` -> `{ file, line, path }`: where the symbol index says a script label is defined.
 * Mounted by both handlers. The label is only a lookup key, never part of a path. Read only: the UI builds the
 * editor link itself; the hub never starts an editor.
 */
export function scriptLocationRoute(
  root: string,
  symbols: { locate: (label: string) => LabelLocation | undefined },
): (req: IncomingMessage, url: URL, send: (code: number, body: unknown) => unknown) => boolean {
  return (req, url, send): boolean => {
    const match = /^\/api\/script-location\/(.+)$/.exec(url.pathname);
    if (!match || req.method !== "GET") return false;
    const label = decodeSegment(match[1]!);
    if (label === undefined) { send(400, { error: "malformed percent-escape in path" }); return true; }
    try {
      const found = symbols.locate(label);
      if (!found) send(404, { error: `no script label ${label}` });
      else send(200, { ...found, path: resolve(root, found.file).replace(/\\/g, "/") });
    } catch (e) {
      send(500, { error: errorMessage(e) });
    }
    return true;
  };
}
