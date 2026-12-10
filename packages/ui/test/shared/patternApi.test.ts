import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createPatternLibrary } from "../../src/shared/patternApi.js";

const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

let fetcher: ReturnType<typeof vi.fn>;
beforeEach(() => { fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher); });
afterEach(() => vi.unstubAllGlobals());

const pattern = { name: "House", family: "gba" as const, width: 1, height: 1, tilesetFiles: ["a", "b"], split: { metatiles: 512 }, cells: [[{ metatileId: 1, collision: 0, elevation: 3 }]] };

describe("createPatternLibrary (Plan 14A 14A-6, B9; routes from 14A-3)", () => {
  it("list GETs /api/patterns and returns the array", async () => {
    fetcher.mockReturnValue(reply(200, [{ id: "a" }]));
    expect(await createPatternLibrary().list()).toEqual([{ id: "a" }]);
    expect(fetcher.mock.calls[0]![0]).toBe("/api/patterns");
    expect(fetcher.mock.calls[0]![1]?.method ?? "GET").toBe("GET");
  });

  it("create POSTs the pattern as JSON and returns the stored one (with id)", async () => {
    fetcher.mockReturnValue(reply(200, { ...pattern, id: "x", createdAt: 5 }));
    const stored = await createPatternLibrary().create(pattern);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("/api/patterns");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual(pattern);
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
    expect(stored.id).toBe("x");
  });

  it("rename PATCHes /api/patterns/<encoded id> with { name }", async () => {
    fetcher.mockReturnValue(reply(200, { id: "a/b", name: "New" }));
    await createPatternLibrary().rename("a/b", "New");
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("/api/patterns/a%2Fb");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ name: "New" });
  });

  it("remove DELETEs /api/patterns/<id>", async () => {
    fetcher.mockReturnValue(reply(200, { ok: true }));
    await createPatternLibrary().remove("a");
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("/api/patterns/a");
    expect(init.method).toBe("DELETE");
  });

  it("a non-2xx reply rejects with the server's error text (409 duplicate, 409 corrupt file)", async () => {
    fetcher.mockReturnValue(reply(409, { error: "a pattern named House already exists" }));
    await expect(createPatternLibrary().create(pattern)).rejects.toThrow("a pattern named House already exists");
    fetcher.mockReturnValue(reply(409, { error: "pokemap/patterns.json is not a valid pattern library" }));
    await expect(createPatternLibrary().list()).rejects.toThrow("not a valid pattern library");
  });

  it("a non-JSON failure body still rejects with a status message", async () => {
    fetcher.mockReturnValue(Promise.resolve(new Response("oops", { status: 502 })));
    await expect(createPatternLibrary().list()).rejects.toThrow(/502/);
  });

  it("a list reply that is not an array rejects", async () => {
    fetcher.mockReturnValue(reply(200, { nope: true }));
    await expect(createPatternLibrary().list()).rejects.toThrow();
  });
});
