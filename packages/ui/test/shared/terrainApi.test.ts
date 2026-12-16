import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { TerrainBrush } from "@pokemap/core/terrain/model";
import { createTerrainLibrary } from "../../src/shared/terrainApi.js";
import { validateBrush } from "@pokemap/core/terrain/library";

const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

let fetcher: ReturnType<typeof vi.fn>;
beforeEach(() => { fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher); });
afterEach(() => vi.unstubAllGlobals());

const gba = (id: string, name: string): TerrainBrush => ({
  id, name, family: "gba",
  tilesetFiles: ["data/tilesets/primary/general/metatiles.bin", "data/tilesets/secondary/petalburg/metatiles.bin"],
  split: { metatiles: 512, palettes: 6, version: "emerald" },
  roles: { "255": { metatileId: 1, collision: 0, elevation: 3 } },
  extraMembers: [],
  erase: { metatileId: 2, collision: 0, elevation: 3 },
  createdAt: 1,
});

const gbc = (id: string, name: string): TerrainBrush => ({
  id, name, family: "gbc",
  tilesetFiles: ["data/tilesets/johto_metatiles.bin"],
  roles: { "255": { metatileId: 5 } }, extraMembers: [],
  erase: { metatileId: 6 },
  createdAt: 1,
});

describe("createTerrainLibrary (Plan 14B-5a; routes from 14B-3)", () => {
  it("list GETs /api/terrain-brushes and returns the array", async () => {
    fetcher.mockReturnValue(reply(200, [gba("a", "Grass")]));
    expect(await createTerrainLibrary().list()).toEqual([gba("a", "Grass")]);
    expect(fetcher.mock.calls[0]![0]).toBe("/api/terrain-brushes");
    expect(fetcher.mock.calls[0]![1]?.method ?? "GET").toBe("GET");
  });

  it("create POSTs the brush as JSON (without id/createdAt) and returns the stored one", async () => {
    const neu = { name: "Grass", family: "gba" as const, tilesetFiles: ["a.bin"], roles: { "255": { metatileId: 1, collision: 0, elevation: 3 } }, extraMembers: [], erase: { metatileId: 2, collision: 0, elevation: 3 } };
    fetcher.mockReturnValue(reply(200, { ...gba("x", "Grass") }));
    const stored = await createTerrainLibrary().create(neu);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("/api/terrain-brushes");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual(neu);
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
    expect(stored.id).toBe("x");
  });

  it("replace PUTs /api/terrain-brushes/<encoded id> with { roles, extraMembers, erase }", async () => {
    fetcher.mockReturnValue(reply(200, gba("a/b", "Grass")));
    await createTerrainLibrary().replace("a/b", { roles: { "255": { metatileId: 1, collision: 0, elevation: 3 } }, extraMembers: [], erase: { metatileId: 2, collision: 0, elevation: 3 } });
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("/api/terrain-brushes/a%2Fb");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ roles: { "255": { metatileId: 1, collision: 0, elevation: 3 } }, extraMembers: [], erase: { metatileId: 2, collision: 0, elevation: 3 } });
  });

  it("rename PATCHes /api/terrain-brushes/<id> with { name }", async () => {
    fetcher.mockReturnValue(reply(200, { ...gba("a", "Grass"), name: "New" }));
    await createTerrainLibrary().rename("a", "New");
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("/api/terrain-brushes/a");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ name: "New" });
  });

  it("remove DELETEs /api/terrain-brushes/<id>", async () => {
    fetcher.mockReturnValue(reply(200, { ok: true }));
    await createTerrainLibrary().remove("a");
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("/api/terrain-brushes/a");
    expect(init.method).toBe("DELETE");
  });

  it("a non-2xx reply rejects with the server's error text (409 duplicate, 409 corrupt library)", async () => {
    fetcher.mockReturnValue(reply(409, { error: "a brush named Grass already exists" }));
    await expect(createTerrainLibrary().create({ name: "Grass", family: "gba", tilesetFiles: ["a.bin"], roles: { "255": { metatileId: 1 } }, extraMembers: [], erase: { metatileId: 2 } } as any)).rejects.toThrow("a brush named Grass already exists");
    fetcher.mockReturnValue(reply(409, { error: "pokemap/terrain-brushes.json is not a valid terrain brush library" }));
    await expect(createTerrainLibrary().list()).rejects.toThrow("not a valid terrain brush library");
  });

  it("a non-JSON failure body still rejects with a status message", async () => {
    fetcher.mockReturnValue(Promise.resolve(new Response("oops", { status: 502 })));
    await expect(createTerrainLibrary().list()).rejects.toThrow("GET /api/terrain-brushes -> 502");
  });

  it("a list reply that is not an array rejects", async () => {
    fetcher.mockReturnValue(reply(200, { nope: true }));
    await expect(createTerrainLibrary().list()).rejects.toThrow("GET /api/terrain-brushes did not return a brush list");
  });

  it("ids are encodeURIComponent-ed", async () => {
    fetcher.mockReturnValue(reply(200, { ok: true }));
    await createTerrainLibrary().remove("a/b");
    expect(fetcher.mock.calls[0]![0]).toBe("/api/terrain-brushes/a%2Fb");
  });

  it("GBC fixture is accepted by validateBrush", () => {
    expect(validateBrush(gbc("a", "Grass"))).toEqual([]);
  });
});
