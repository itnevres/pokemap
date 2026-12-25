import type { IncomingMessage, ServerResponse } from "node:http";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ComposeResult } from "@pokemap/core/regionMap/compose";
import type { RegionMapModel, RegionMapPage } from "@pokemap/core/regionMap/types";
import { encodePng } from "@pokemap/cli/src/png.js";
import { decodeSegment } from "./http.js";

/**
 * The town map read routes (Plan 15a row 15-3), mounted once by each server family:
 *   GET /api/region-map                 -> 200 RegionMapModel (no pixels)
 *   GET /api/region-map/page/<id>.png   -> 200 PNG; 400 bad escape, 404 unknown page or no art, 422 { code, error }
 *
 * The family's loader and renderer are passed in, so this module imports neither family.
 */

/** Files a loader reads: those under `dir` whose path relative to it matches `name`. */
export type RegionMapInput = [dir: string, name: RegExp, recursive?: boolean];

// These must cover every file the loader looks at, which is more than the model's `sources` names.
export const GBA_REGION_MAP_INPUTS: RegionMapInput[] = [
  ["", /^Makefile$|\.mk$/],
  ["src", /\.c$/],
  ["src/data/region_map", /./],
  ["graphics/pokenav/region_map", /./],
  ["graphics/region_map", /./],
  ["graphics/pokedex", /./],
  ["data/maps", /(^|[\\/])map\.json$/, true],
];

export const GBC_REGION_MAP_INPUTS: RegionMapInput[] = [
  ["", /\.asm$/],
  ["gfx", /\.asm$/],
  ["engine", /\.asm$/, true],
  ["gfx/pokegear", /./],
  ["data/maps", /^(landmarks|flypoints)\.asm$/],
  ["constants", /^(landmark|map_data)_constants\.asm$/],
];

/** Path, size and modification time of every input; a changed, added or removed file changes it. */
function fingerprint(root: string, inputs: RegionMapInput[]): string {
  const out: string[] = [];
  for (const [dir, pattern, recursive = false] of inputs) {
    let names: string[];
    try { names = readdirSync(join(root, dir), { recursive, encoding: "utf8" }); } catch { continue; }
    for (const name of names.filter((n) => pattern.test(n)).sort()) {
      try {
        const s = statSync(join(root, dir, name));
        out.push(`${dir}/${name}:${s.size}:${s.mtimeMs}`);
      } catch {
        out.push(`${dir}/${name}:?`);
      }
    }
  }
  return out.join("\n");
}

export interface RegionMapRouteDeps {
  root: string;
  inputs: RegionMapInput[];
  load: (root: string) => RegionMapModel;
  render: (root: string, page: RegionMapPage) => ComposeResult | null;
}

/** Answers only the two paths it owns, returning `true` then. */
export function regionMapRoutes({ root, inputs, load, render }: RegionMapRouteDeps): (
  req: IncomingMessage, res: ServerResponse, url: URL, send: (code: number, body: unknown) => unknown,
) => boolean {
  let cache: { key: string; model: RegionMapModel; pngs: Map<string, Buffer> } | undefined;

  const current = () => {
    // Taken before the load: a file changed during the load shows in the next answer.
    const key = fingerprint(root, inputs);
    if (cache?.key !== key) {
      const loaded = load(root);
      // Crystal's loader names its two pages even when the project has no town map files.
      const empty = loaded.pages.every((p) => p.art === null && p.items.length === 0);
      cache = { key, model: empty ? { ...loaded, pages: [] } : loaded, pngs: new Map() };
    }
    return cache;
  };

  return (req, res, url, send) => {
    if (req.method !== "GET") return false;
    if (url.pathname === "/api/region-map") {
      send(200, current().model);
      return true;
    }

    const match = /^\/api\/region-map\/page\/(.+)\.png$/.exec(url.pathname);
    if (!match) return false;
    const id = decodeSegment(match[1]!);
    if (id === undefined) { send(400, { error: `malformed page id ${match[1]!}` }); return true; }

    const { model, pngs } = current();
    const page = model.pages.find((p) => p.id === id);
    if (!page) { send(404, { error: `no town map page ${id}` }); return true; }

    let png = pngs.get(id);
    if (!png) {
      const drawn = render(root, page);
      if (!drawn) { send(404, { error: `town map page ${id} has no art` }); return true; }
      if (!drawn.ok) { send(422, { code: drawn.code, error: drawn.message }); return true; }
      png = encodePng(drawn.raster);
      pngs.set(id, png);
    }
    res.writeHead(200, { "content-type": "image/png", "cache-control": "no-cache" });
    res.end(png);
    return true;
  };
}
