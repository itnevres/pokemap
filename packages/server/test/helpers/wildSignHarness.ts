// Shared setup for the 3d tests: a hub on a temporary subject copy per family, its session store (captured through
// the spy so a test can run the pure sign refresh on the live session), and helpers that stage a species swap through
// the real encounter routes. Everything is computed from the temp-copy files at run time, never hard-coded.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { vi } from "vitest";
import { createProjectHandler, type ProjectHandler } from "../../src/index.js";
import { createGbcProjectHandler } from "../../src/gbcRoutes.js";
import * as gbaSessions from "../../src/editSessions.js";
import * as gbcSessions from "../../src/gbcEditSessions.js";
import { SUBJECT_ROOT } from "@pokemap/core/test/helpers/corpus.js";
import { copyGbcSubjectToTemp, removeTemp } from "@pokemap/core/test/gbc/helpers/corpus.js";
import { gbaSpeciesNames, gbcSpeciesNames } from "@pokemap/core/signs/linked";

export interface Env<S> {
  family: "gba" | "gbc";
  root: string;
  store: S;
  get: (path: string) => Promise<{ status: number; body: any }>;
  post: (path: string, body?: unknown) => Promise<{ status: number; body: any }>;
  stop: () => Promise<void>;
}

async function serve<S>(family: "gba" | "gbc", root: string, h: ProjectHandler, getStore: () => S, cleanup: () => void): Promise<Env<S>> {
  const srv: Server = createServer(h.handle);
  await new Promise<void>(res => srv.listen(0, "127.0.0.1", res));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  return {
    family, root,
    get store() { return getStore(); },
    get: async (path) => { const r = await fetch(`${base}${path}`); return { status: r.status, body: await r.json() as any }; },
    post: async (path, body = {}) => {
      const r = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, body: await r.json() as any };
    },
    stop: async () => {
      srv.closeAllConnections();
      await new Promise<void>(res => srv.close(() => res()));
      h.dispose();
      vi.restoreAllMocks();
      cleanup();
    },
  };
}

export async function startGba(): Promise<Env<ReturnType<typeof gbaSessions.createEditSessionStore>>> {
  const root = mkdtempSync(join(tmpdir(), "pokemap-gba-3d-")).replace(/\\/g, "/");
  for (const part of ["data/layouts", "data/maps", "data/tilesets", "graphics/tilesets", "include", "src/data", "src/graphics.c", "charmap.txt", "porymap.project.cfg"]) {
    if (!existsSync(`${SUBJECT_ROOT}/${part}`)) continue;
    mkdirSync(dirname(`${root}/${part}`), { recursive: true });
    cpSync(`${SUBJECT_ROOT}/${part}`, `${root}/${part}`, { recursive: true });
  }
  // The species list is the directory listing of graphics/pokemon: empty directories are enough.
  mkdirSync(`${root}/graphics/pokemon`, { recursive: true });
  for (const d of readdirSync(`${SUBJECT_ROOT}/graphics/pokemon`, { withFileTypes: true })) {
    if (d.isDirectory()) mkdirSync(`${root}/graphics/pokemon/${d.name}`);
  }
  let store!: ReturnType<typeof gbaSessions.createEditSessionStore>;
  const factory = gbaSessions.createEditSessionStore;
  vi.spyOn(gbaSessions, "createEditSessionStore").mockImplementation(proj => { store = factory(proj); return store; });
  return serve("gba", root, createProjectHandler(root), () => store, () => {
    const target = resolve(root);
    if (!target.startsWith(resolve(tmpdir()) + sep) || !target.includes("pokemap-gba-3d-")) throw new Error("unsafe temporary path");
    rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
}

export async function startGbc(): Promise<Env<ReturnType<typeof gbcSessions.createGbcEditSessionStore>>> {
  const root = copyGbcSubjectToTemp().replace(/\\/g, "/");
  let store!: ReturnType<typeof gbcSessions.createGbcEditSessionStore>;
  const factory = gbcSessions.createGbcEditSessionStore;
  vi.spyOn(gbcSessions, "createGbcEditSessionStore").mockImplementation(proj => { store = factory(proj); return store; });
  return serve("gbc", root, createGbcProjectHandler(root), () => store, () => removeTemp(root));
}

export const bare = (species: string) => species.replace(/^SPECIES_/, "");
export const diskText = (root: string, file: string) => readFileSync(`${root}/${file}`, "utf8");

/** Display name (as a sign prints it) of a species constant. */
export function displayName(env: Env<unknown>, species: string): string {
  const names = env.family === "gba"
    ? gbaSpeciesNames({ paths: { root: env.root } } as never)
    : gbcSpeciesNames(env.root);
  const name = names.get(species) ?? names.get(bare(species)) ?? names.get(`SPECIES_${species}`);
  if (!name) throw new Error(`no display name for ${species}`);
  return name;
}

/** One swap op per slot of the payload that holds `from`; `keepOne` leaves the last holder untouched. */
function swapOps(env: Env<unknown>, payload: any, from: string, to: string, keepOne: boolean): Record<string, unknown>[] {
  const ops: Record<string, unknown>[] = [];
  if (env.family === "gba") {
    for (const variant of payload.variants) for (const [method, table] of Object.entries<any>(variant.methods)) {
      table.slots.forEach((s: any, slot: number) => {
        if (s.species === from) ops.push({ op: "slot", method, baseLabel: variant.baseLabel, slot, field: "species", value: to });
      });
    }
  } else {
    for (const t of payload.tables) {
      if (t.swarm) continue;
      if (t.kind === "grass") {
        for (const [time, rows] of Object.entries<any[]>(t.rows)) rows.forEach((r, slot) => {
          if (bare(r.species) === bare(from)) ops.push({ op: "slot", file: t.file, mapId: t.mapId, kind: "grass", time, slot, species: to });
        });
      } else if (t.kind === "water") {
        (t.rows as any[]).forEach((r, slot) => {
          if (bare(r.species) === bare(from)) ops.push({ op: "slot", file: t.file, mapId: t.mapId, kind: "water", slot, species: to });
        });
      }
    }
  }
  return keepOne ? ops.slice(0, -1) : ops;
}

export interface Swap { from: string; to: string; fromName: string; toName: string; holders: number }

/**
 * Pick a species X of the map's table that only the swappable land/grass/water slots hold, and a species Y the map's
 * payload does not mention at all; both from the current temp-copy files.
 */
export async function pickSwap(env: Env<unknown>, map: string, minHolders = 1): Promise<Swap> {
  const payload = (await env.get(`/api/edit/${map}/encounters`)).body;
  const candidates: string[] = env.family === "gba"
    ? payload.variants[0].methods.land_mons.slots.map((s: any) => s.species)
    : payload.tables.filter((t: any) => t.kind === "grass" && !t.swarm).flatMap((t: any) => Object.values<any[]>(t.rows).flat().map(r => r.species));
  const rest = env.family === "gba" ? "" : JSON.stringify({ ...payload, tables: undefined, speciesList: undefined, sources: undefined, session: undefined });
  const from = candidates.find(x => !rest.includes(`"${bare(x)}"`) && !rest.includes(`"SPECIES_${bare(x)}"`)
    && swapOps(env, payload, x, "SPECIES_UNUSED", false).length >= minHolders);
  if (!from) throw new Error(`${map}: no species that only the table slots hold`);
  const all = JSON.stringify({ ...payload, speciesList: undefined, session: undefined });
  const named = (x: string) => { try { displayName(env, x); return true; } catch { return false; } };
  const to: string | undefined = payload.speciesList.find((x: string) => !all.includes(`"${bare(x)}"`) && !all.includes(`"SPECIES_${bare(x)}"`)
    && /^[A-Z]+$/.test(bare(x)) && bare(x) !== bare(from) && !bare(x).includes(bare(from)) && !bare(from).includes(bare(x)) && named(x));
  if (!to) throw new Error(`${map}: no unused species`);
  const holders = swapOps(env, payload, from, to, false).length;
  return { from, to, fromName: displayName(env, from), toName: displayName(env, to), holders };
}

/** Stage X -> Y in every slot holding X (or all but the last when `keepOne`). */
export async function stageSwap(env: Env<unknown>, map: string, swap: Swap, keepOne = false): Promise<void> {
  const payload = (await env.get(`/api/edit/${map}/encounters`)).body;
  const ops = swapOps(env, payload, swap.from, swap.to, keepOne);
  if (ops.length === 0) throw new Error(`${map}: nothing to swap`);
  for (const op of ops) {
    const r = await env.post(`/api/edit/${map}/encounters`, op);
    if (r.status !== 200) throw new Error(`swap op refused: ${JSON.stringify(r.body)}`);
  }
}

/** Every bg/object/warp/coord tile of the session's map: GBC signs go on a tile none of them occupies. */
export function freeGbcTiles(events: any, n: number): [number, number][] {
  const used = new Set<string>();
  for (const list of [events.bgs, events.warps, events.coords, events.objects]) for (const e of list) used.add(`${e.x},${e.y}`);
  const out: [number, number][] = [];
  for (let y = 0; out.length < n && y < 4; y++) for (let x = 0; out.length < n && x < 4; x++) if (!used.has(`${x},${y}`)) out.push([x, y]);
  return out;
}
