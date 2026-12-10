// Task 14C-2 (tests only): hub reload seam. Oracles for `Hub.reloadCurrent()`
// and `createProjectHandler`'s optional `dirtyMaps`/`reload` hooks.
//
// Every test works on a fresh scratch copy of a subject project (never the
// real SUBJECT_ROOT / GBC_SUBJECT_ROOT). Both families run through the same
// helpers via `describe.skipIf` per family, exactly like hub.test.ts.
import { afterAll, describe, expect, it, vi, type Mock } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttp, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { createHub, HubReloadError, type Hub } from "../src/hub.js";
import { createProjectHandler, type ProjectHandler } from "../src/index.js";
import { norm } from "@pokemap/core/config/paths";
import { SUBJECT_ROOT, hasProject } from "@pokemap/core/test/helpers/corpus.js";
import { GBC_SUBJECT_ROOT, hasGbcProject } from "@pokemap/core/test/gbc/helpers/corpus.js";
import { COPY_ALLOW_LISTS, createScratchDir, removeScratchDir, type Family } from "@pokemap/core/test/helpers/testRoots.js";

// Passthrough spy: lets test 9 read the `hooks` argument the hub hands to every handler it builds.
vi.mock("../src/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/index.js")>();
  return { ...actual, createProjectHandler: vi.fn(actual.createProjectHandler) };
});

const homes: string[] = [];
function makeHome(): string {
  const h = mkdtempSync(join(tmpdir(), "pokemap-reload-home-"));
  homes.push(h);
  return h;
}
afterAll(() => {
  for (const h of homes) rmSync(h, { recursive: true, force: true });
});

const getJson = async (port: number, path: string) => (await fetch(`http://127.0.0.1:${port}${path}`)).json();
const postJson = async (port: number, path: string, body: unknown) =>
  fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Copies the family's source-input allow-list (testRoots.ts) from a subject root into a fresh owned scratch dir. */
function copySubject(family: Family, src: string): string {
  const scratch = createScratchDir();
  for (const entry of COPY_ALLOW_LISTS[family]) {
    const from = join(src, entry);
    if (!existsSync(from)) continue;
    const to = join(scratch, entry);
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to, {
      recursive: true,
      dereference: true,
      filter: (p) => !/(^|[\\/])(?:\.git|build)(?:[\\/]|$)/i.test(relative(src, p))
        && !/\.(?:o|a|elf|gba|gbc|gb|map|sym|sav|srm|1bpp|2bpp|4bpp|8bpp|lz|gbapal)$/i.test(p),
    });
  }
  return scratch;
}

/** Opens a hub on a fresh scratch copy; always closes the hub and removes the copy. */
async function withOpenHub(family: Family, src: string, fn: (hub: Hub, scratch: string) => Promise<void>): Promise<void> {
  const scratch = copySubject(family, src);
  const hub = await createHub({ port: 0, home: makeHome(), open: scratch });
  try {
    await fn(hub, scratch);
  } finally {
    await hub.close();
    removeScratchDir(scratch);
  }
}

/** Drives a handler through its own tiny http server (hub.test.ts's disposed-503 pattern). Returns the status of GET /api/project. */
async function probeStatus(handler: ProjectHandler): Promise<number> {
  const srv: Server = createHttp((req, res) => handler.handle(req, res));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  try {
    return (await fetch(`http://127.0.0.1:${port}/api/project`)).status;
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
  }
}

/** Only the GBA group list is read at open time from `map_groups.json`; the GBC list is built from `maps.asm`. */
interface FamilyCase {
  family: Family;
  src: string;
  has: boolean;
  /** Map used for the real dirty paint session (test 4). */
  dirtyMap: string;
}
const CASES: FamilyCase[] = [
  { family: "gba", src: SUBJECT_ROOT, has: hasProject(SUBJECT_ROOT), dirtyMap: "Route123" },
  { family: "gbc", src: GBC_SUBJECT_ROOT, has: hasGbcProject(GBC_SUBJECT_ROOT), dirtyMap: "NewBarkTown" },
];

const PAINT = { tool: "pencil", targets: [{ x: 0, y: 0 }], stamp: { width: 1, height: 1, cells: [{ metatileId: 42 }] }, origin: { x: 0, y: 0 } };

for (const c of CASES) {
  describe.skipIf(!c.has)(`hub reload seam (${c.family})`, () => {
    // Mutation oracle: reuse the old project instead of reopening it -- the
    // disk edit below would then never be visible after reloadCurrent().
    it("test 1: a disk change is visible only after reloadCurrent()", { timeout: 60_000 }, async () => {
      await withOpenHub(c.family, c.src, async (hub, scratch) => {
        const port = hub.port;
        if (c.family === "gba") {
          // Add a map to the first group in map_groups.json and copy a small existing map under the new name.
          const groupsPath = join(scratch, "data/maps/map_groups.json");
          const groups = JSON.parse(readFileSync(groupsPath, "utf8")) as Record<string, unknown>;
          const first = (groups.group_order as string[])[0]!;
          (groups[first] as string[]).push("ZzReloadProbe");
          writeFileSync(groupsPath, JSON.stringify(groups, null, 2));
          const probeDir = join(scratch, "data/maps/ZzReloadProbe");
          cpSync(join(scratch, "data/maps/Route101"), probeDir, { recursive: true });
          const mapJsonPath = join(probeDir, "map.json");
          const mapJson = JSON.parse(readFileSync(mapJsonPath, "utf8")) as Record<string, unknown>;
          if ("name" in mapJson) mapJson.name = "ZzReloadProbe";
          if ("id" in mapJson) mapJson.id = "MAP_ZZ_RELOAD_PROBE";
          writeFileSync(mapJsonPath, JSON.stringify(mapJson, null, 2));

          const names = async () => {
            const g = await getJson(port, "/api/groups") as { groups: Record<string, string[]> };
            return Object.values(g.groups).flat();
          };
          expect(await names()).not.toContain("ZzReloadProbe");
          hub.reloadCurrent();
          expect(await names()).toContain("ZzReloadProbe");
        } else {
          // GBC map payloads read `maps/<name>.asm` per request (gbcRoutes.ts ->
          // loadGbcMapEvents), so this proves the reload picks up a disk change
          // but does not discriminate reuse-old on its own; test 2 does that.
          const asmPath = join(scratch, "maps/NewBarkTown.asm");
          const text = readFileSync(asmPath, "utf8");
          const line = /^\tobject_event[^\n]*\n/m.exec(text);
          if (!line) throw new Error("maps/NewBarkTown.asm has no object_event line to duplicate");
          const objectCount = async () => {
            const m = await getJson(port, "/api/map/NewBarkTown") as { events: { objects: unknown[] } };
            return m.events.objects.length;
          };
          const before = await objectCount(); // measured before the disk edit
          writeFileSync(asmPath, text.replace(line[0], line[0] + line[0]));
          hub.reloadCurrent();
          expect(await objectCount()).toBe(before + 1);

          // Map-list/attributes data is read once at open (core/gbc/load/map.ts):
          // a changed connection offset must show in /api/world only after a reload.
          const attrPath = join(scratch, "data/maps/attributes.asm");
          const attr = readFileSync(attrPath, "utf8");
          const edge = "connection west, Route29, ROUTE_29, 0";
          if (!attr.includes(edge)) throw new Error("attributes.asm lost the NewBarkTown west connection line");
          const world = async () => JSON.stringify(await getJson(port, "/api/world"));
          const worldBefore = await world();
          writeFileSync(attrPath, attr.replace(edge, "connection west, Route29, ROUTE_29, 2"));
          expect(await world()).toBe(worldBefore); // stale until reload
          hub.reloadCurrent();
          expect(await world()).not.toBe(worldBefore); // attributes re-read, not the old GbcProject
        }
      });
    });

    // Mutation oracle: dispose the old handler BEFORE the swap. The wrapper
    // records what hub.current() is at the instant dispose runs.
    it("test 2: old.dispose() runs once, AFTER current has been swapped to the new handler", { timeout: 60_000 }, async () => {
      await withOpenHub(c.family, c.src, async (hub) => {
        const old = hub.current()!;
        const original = old.dispose;
        let calls = 0;
        let seenAtDispose: ProjectHandler | null | undefined;
        (old as { dispose: () => void }).dispose = () => {
          calls++;
          seenAtDispose = hub.current();
          original.call(old);
        };
        hub.reloadCurrent();
        expect(calls).toBe(1);
        expect(seenAtDispose).not.toBe(old);
        expect(seenAtDispose).toBe(hub.current());
      });
    });

    it("test 3: after reload current is a new object with the same root and family; old reports no dirty maps", { timeout: 60_000 }, async () => {
      await withOpenHub(c.family, c.src, async (hub) => {
        const old = hub.current()!;
        hub.reloadCurrent();
        const next = hub.current()!;
        expect(next).not.toBe(old);
        expect(next.info.root).toBe(old.info.root);
        expect(next.family).toBe(old.family);
        expect(old.dirtyMaps()).toEqual([]);
      });
    });

    // Mutation oracle: skip the dirty check -- reloadCurrent would then swap
    // and dispose, losing the unsaved paint session.
    it("test 4: a dirty map blocks reload with HubReloadError DIRTY_MAPS and swaps nothing", { timeout: 60_000 }, async () => {
      await withOpenHub(c.family, c.src, async (hub) => {
        const port = hub.port;
        const map = c.dirtyMap;
        const old = hub.current()!;
        await postJson(port, `/api/edit/${map}/paint/begin`, {});
        await postJson(port, `/api/edit/${map}/paint/apply`, PAINT);
        const ended = await (await postJson(port, `/api/edit/${map}/paint/end`, {})).json() as { isDirty: boolean };
        expect(ended.isDirty).toBe(true);

        let thrown: unknown;
        try {
          hub.reloadCurrent();
        } catch (e) {
          thrown = e;
        }
        expect(thrown).toBeInstanceOf(HubReloadError);
        const err = thrown as HubReloadError;
        expect(err.code).toBe("DIRTY_MAPS");
        expect(err.dirtyMaps).toEqual([map]);
        expect(err.message.startsWith("DIRTY_MAPS")).toBe(true);

        expect(hub.current()).toBe(old);
        expect(old.dirtyMaps()).toEqual([map]); // not disposed: its sessions survive
        expect(await getJson(port, "/api/project")).toMatchObject({ family: c.family });
      });
    });

    // Failed build: the handler build parses the project synchronously, so a
    // broken file on disk makes createProjectHandler throw before any swap.
    it("test 5: a failed rebuild throws and leaves the old handler live", { timeout: 60_000 }, async () => {
      await withOpenHub(c.family, c.src, async (hub, scratch) => {
        const old = hub.current()!;
        if (c.family === "gba") {
          writeFileSync(join(scratch, "data/maps/map_groups.json"), "{");
        } else {
          // An empty attributes.asm keeps detectEngineFamily's marker present but
          // leaves every maps.asm header orphaned, which the GBC loader rejects.
          writeFileSync(join(scratch, "data/maps/attributes.asm"), "");
        }
        let thrown: unknown;
        try {
          hub.reloadCurrent();
        } catch (e) {
          thrown = e;
        }
        expect(thrown).toBeInstanceOf(Error);
        expect(thrown).not.toBeInstanceOf(HubReloadError); // a build failure, not the dirty guard
        expect(hub.current()).toBe(old);
        expect(old.dirtyMaps()).toEqual([]);
        expect(await probeStatus(old)).toBe(200);
        expect(await getJson(hub.port, "/api/project")).toMatchObject({ family: c.family });
      });
    });

    it("test 7: createProjectHandler accepts the optional dirtyMaps/reload hooks", { timeout: 60_000 }, async () => {
      const scratch = copySubject(c.family, c.src);
      try {
        const handler = createProjectHandler(scratch, { dirtyMaps: () => ["x"], reload: () => {} });
        expect(handler.info.root).toBe(norm(scratch));
        handler.dispose();
      } finally {
        removeScratchDir(scratch);
      }
    });

    // Same-root open through the existing swap path: unchanged observable behaviour.
    // Mutation oracles: hub hands the handler a `dirtyMaps` hook that always
    // returns [] (M7), or no `reload` hook (M8). Nothing in the handlers reads
    // these hooks until 14C-7, so the hub's own wiring is pinned here.
    it("test 9: the hooks the hub gives every handler report dirty maps and reload the hub's current project", { timeout: 60_000 }, async () => {
      await withOpenHub(c.family, c.src, async (hub) => {
        const calls = (createProjectHandler as unknown as Mock).mock.calls;
        const hooks = calls[calls.length - 1]![1] as { dirtyMaps(): string[]; reload(): void };
        expect(hooks.dirtyMaps()).toEqual([]);

        const first = hub.current()!;
        hooks.reload();
        expect(hub.current()).not.toBe(first); // reload() rebuilt and swapped
        expect(hub.current()!.info.root).toBe(first.info.root);
        expect(await probeStatus(first)).toBe(503); // old handler disposed
        // The handler built by swapTo must carry the same hooks (a dropped `hooks` argument would strand 14C-7).
        expect(calls[calls.length - 1]![1]).toBe(hooks);

        const map = c.dirtyMap;
        const port = hub.port;
        await postJson(port, `/api/edit/${map}/paint/begin`, {});
        await postJson(port, `/api/edit/${map}/paint/apply`, PAINT);
        await postJson(port, `/api/edit/${map}/paint/end`, {});
        expect(hooks.dirtyMaps()).toEqual([map]); // reads the hub's CURRENT handler
        expect(() => hooks.reload()).toThrow(HubReloadError);
      });
    });

    it("test 8: POST /api/hub/open on the same root swaps to a new handler and disposes the old one", { timeout: 60_000 }, async () => {
      await withOpenHub(c.family, c.src, async (hub, scratch) => {
        const old = hub.current()!;
        const r = await postJson(hub.port, "/api/hub/open", { path: scratch });
        expect(r.status).toBe(200);
        const next = hub.current()!;
        expect(next).not.toBe(old);
        expect(await probeStatus(old)).toBe(503); // disposed guard
        expect(await getJson(hub.port, "/api/project")).toMatchObject({ family: c.family });
      });
    });
  });
}

describe("hub reload seam (no family)", () => {
  // Mutation oracle for the guard: without it, reloadCurrent on a bare hub would
  // reach createProjectHandler with no root and fail with an unnamed error.
  it("test 6: reloadCurrent with no project open throws 'no project open'", async () => {
    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      expect(() => hub.reloadCurrent()).toThrow(/no project open/);
    } finally {
      await hub.close();
    }
  });
});
