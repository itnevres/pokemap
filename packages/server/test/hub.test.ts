import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { execSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, symlinkSync } from "node:fs";
import { createServer as createHttp, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createHub, parentOf, safeNorm, type Hub } from "../src/hub.js";
import { postChunked } from "./helpers/oversizeBody.js";
import { norm } from "@pokemap/core/config/paths";
import { SUBJECT_ROOT, hasProject } from "@pokemap/core/test/helpers/corpus.js";
import { GBC_SUBJECT_ROOT, hasGbcProject } from "@pokemap/core/test/gbc/helpers/corpus.js";

const tsxCli = fileURLToPath(new URL("../../../node_modules/tsx/dist/cli.mjs", import.meta.url));
const serveTs = fileURLToPath(new URL("../src/serve.ts", import.meta.url));
const homes: string[] = [];
function makeHome(): string {
  const h = mkdtempSync(join(tmpdir(), "pokemap-home-"));
  homes.push(h);
  return h;
}
const roots: string[] = [];
function makeRoot(): string {
  const r = mkdtempSync(join(tmpdir(), "pokemap-hubtree-"));
  roots.push(r);
  return r;
}
function touch(root: string, relPath: string): void {
  const full = join(root, relPath);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, "");
}

afterAll(() => {
  for (const h of homes) rmSync(h, { recursive: true, force: true });
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

const getJson = async (port: number, path: string) => (await fetch(`http://127.0.0.1:${port}${path}`)).json();
const postJson = async (port: number, path: string, body: unknown) =>
  fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

// `fetch` refuses to let a caller set its own `Host` header (a forbidden
// header per the Fetch spec) -- SR-F9's tests need exactly that, so they go
// through `node:http`'s own `request` instead, which does not forbid it.
function rawRequest(
  port: number, path: string, opts: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<{ status: number; body: string }> {
  return new Promise((resolvePromise, reject) => {
    // `agent: false` sends `connection: close`, so a request that declares a body it never sends (the E1b oversize
    // cases) does not leave a keep-alive socket that makes `hub.close()` wait for it.
    const req = httpRequest({ host: "127.0.0.1", port, path, method: opts.method ?? "GET", headers: opts.headers, agent: false }, (res) => {
      let data = "";
      res.on("data", (c: Buffer) => (data += c));
      res.on("end", () => resolvePromise({ status: res.statusCode ?? 0, body: data }));
    });
    // A server that never answers (e.g. `refuseOversize` removed) fails in 2 s, not at the suite timeout.
    req.setTimeout(2000, () => req.destroy(new Error("no response within 2 s")));
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

describe("hub (non-corpus)", () => {
  it("test 1: GET /api/hub before any open reports current: null, recent: []", async () => {
    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      expect(await getJson(hub.port, "/api/hub")).toEqual({ current: null, recent: [] });
    } finally {
      await hub.close();
    }
  });

  it("test 2: GET /api/project and /api/groups before any open both 503 \"no project open\"", async () => {
    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      for (const path of ["/api/project", "/api/groups"]) {
        const r = await fetch(`http://127.0.0.1:${hub.port}${path}`);
        expect(r.status).toBe(503);
        expect(await r.json()).toEqual({ error: "no project open" });
      }
    } finally {
      await hub.close();
    }
  });

  it("test 3: GET /api/hub/nope -> 404", async () => {
    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      expect((await fetch(`http://127.0.0.1:${hub.port}/api/hub/nope`)).status).toBe(404);
    } finally {
      await hub.close();
    }
  });

  it("test 4: browse a temp tree -- directories only, family-probed, sorted case-insensitively", async () => {
    const tmp = makeRoot();
    // SR-F8: created in a deliberately scrambled order, and including names
    // ("_under", "Zed", "alpha", "Beta") whose correct order (localeCompare,
    // sensitivity: "base") disagrees with BOTH a plain default `.sort()`
    // (ASCII: uppercase before "_" before lowercase) AND raw NTFS readdir
    // order (~creation order for a small directory) -- so a sort dropped
    // entirely, or swapped for a naive comparator, can't pass by accident.
    mkdirSync(join(tmp, "yellow/data/maps/headers"), { recursive: true });
    touch(tmp, "yellow/constants/map_constants.asm");
    touch(tmp, "both/include/fieldmap.h");
    touch(tmp, "both/data/maps/attributes.asm");
    touch(tmp, "both/constants/map_constants.asm");
    mkdirSync(join(tmp, "Beta"), { recursive: true });
    touch(tmp, "gbcProj/data/maps/attributes.asm");
    touch(tmp, "gbcProj/constants/map_constants.asm");
    mkdirSync(join(tmp, "alpha"), { recursive: true });
    mkdirSync(join(tmp, "plain"), { recursive: true });
    mkdirSync(join(tmp, "Zed"), { recursive: true });
    touch(tmp, "gbaProj/include/fieldmap.h");
    mkdirSync(join(tmp, "_under"), { recursive: true });
    mkdirSync(join(tmp, ".hidden"), { recursive: true });
    mkdirSync(join(tmp, "$sys"), { recursive: true });
    writeFileSync(join(tmp, "notes.txt"), "hi");

    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      const body = await getJson(hub.port, `/api/hub/browse?dir=${encodeURIComponent(tmp)}`) as {
        dir: string; parent: string | null; entries: { name: string; path: string; family: string | null }[];
      };
      const expectedDir = norm(tmp);
      expect(body.dir).toBe(expectedDir);
      expect(body.parent).toBe(norm(dirname(tmp)));
      expect(body.entries).toEqual([
        { name: "_under", path: `${expectedDir}/_under`, family: null },
        { name: "alpha", path: `${expectedDir}/alpha`, family: null },
        { name: "Beta", path: `${expectedDir}/Beta`, family: null },
        { name: "both", path: `${expectedDir}/both`, family: "unsupported" },
        { name: "gbaProj", path: `${expectedDir}/gbaProj`, family: "gba" },
        { name: "gbcProj", path: `${expectedDir}/gbcProj`, family: "gbc" },
        { name: "plain", path: `${expectedDir}/plain`, family: null },
        { name: "yellow", path: `${expectedDir}/yellow`, family: "unsupported" },
        { name: "Zed", path: `${expectedDir}/Zed`, family: null },
      ]);
    } finally {
      await hub.close();
    }
  });

  // SR-F4/QR-F1: pure-function pinning, independent of which OS runs the
  // test -- parentOf/safeNorm are plain string functions (no node:path
  // platform-default parsing inside them), so these values must hold
  // identically everywhere. "/home" -> "/" is the bug QR-F1 found: norm("/")
  // strips the WHOLE string to "", and the old parentOf only special-cased a
  // win32 drive root, never the POSIX root itself.
  it("SR-F4/QR-F1: parentOf/safeNorm pin the POSIX-root and drive-root edge cases on every platform", () => {
    expect(parentOf("/home")).toBe("/");
    expect(parentOf("/")).toBeNull();
    expect(parentOf("C:/")).toBeNull();
    expect(parentOf("C:/x")).toBe("C:/");
    expect(safeNorm("/")).toBe("/");
    expect(safeNorm("C:/")).toBe("C:/");
  });

  it("SR-F4: browse resolves a relative dir (e.g. \".\") to an absolute path", async () => {
    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      const body = await getJson(hub.port, "/api/hub/browse?dir=.") as { dir: string };
      expect(body.dir).toBe(norm(process.cwd()));
    } finally {
      await hub.close();
    }
  });

  it("test 5: browse a missing directory -> 404; a file -> 400", async () => {
    const tmp = makeRoot();
    writeFileSync(join(tmp, "afile.txt"), "hi");
    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      const missing = await fetch(`http://127.0.0.1:${hub.port}/api/hub/browse?dir=${encodeURIComponent(join(tmp, "nope"))}`);
      expect(missing.status).toBe(404);
      const file = await fetch(`http://127.0.0.1:${hub.port}/api/hub/browse?dir=${encodeURIComponent(join(tmp, "afile.txt"))}`);
      expect(file.status).toBe(400);
    } finally {
      await hub.close();
    }
  });

  it.skipIf(process.platform !== "win32")("test 6 (win32): no dir lists drives; dir=C:/ avoids the norm(\"C:/\") cwd trap", async () => {
    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      const noDir = await getJson(hub.port, "/api/hub/browse") as { dir: null; parent: null; entries: { name: string; path: string }[] };
      expect(noDir.dir).toBeNull();
      expect(noDir.parent).toBeNull();
      expect(noDir.entries.some((e) => e.name === "C:" && e.path === "C:/")).toBe(true);

      const driveRoot = await getJson(hub.port, "/api/hub/browse?dir=C:/") as { dir: string; parent: null; entries: unknown[] };
      expect(driveRoot.dir).toBe("C:/");
      expect(driveRoot.parent).toBeNull();

      // The norm("C:/") trap: readdirSync("C:") (missing the trailing slash)
      // would silently list the CURRENT directory on drive C instead of the
      // real drive root -- proven by asserting the two listings differ.
      const cwdListing = await getJson(hub.port, `/api/hub/browse?dir=${encodeURIComponent(process.cwd())}`) as { entries: unknown[] };
      expect(driveRoot.entries).not.toEqual(cwdListing.entries);
    } finally {
      await hub.close();
    }
  });

  it("test 7: POST /api/hub/open validates the body and 422s an ambiguous or unsupported root", async () => {
    const tmp = makeRoot();
    touch(tmp, "both/include/fieldmap.h");
    touch(tmp, "both/data/maps/attributes.asm");
    touch(tmp, "both/constants/map_constants.asm");
    mkdirSync(join(tmp, "yellow/data/maps/headers"), { recursive: true });
    touch(tmp, "yellow/constants/map_constants.asm");

    const hub = await createHub({ port: 0, home: makeHome() });
    const postRaw = (body: string) => fetch(`http://127.0.0.1:${hub.port}/api/hub/open`, { method: "POST", headers: { "content-type": "application/json" }, body });
    try {
      expect((await postRaw("{not json")).status).toBe(400);
      // SR-F2: valid JSON that isn't an object at all (null, or a bare
      // array/number/string) must 400 like any other shape mismatch, not
      // 500 from a TypeError reading `.path` off it.
      expect((await postRaw("null")).status).toBe(400);
      expect((await postRaw("[1,2,3]")).status).toBe(400);
      expect((await postJson(hub.port, "/api/hub/open", {})).status).toBe(400);
      expect((await postJson(hub.port, "/api/hub/open", { path: "x", force: "yes" })).status).toBe(400);
      expect((await postJson(hub.port, "/api/hub/open", { path: join(tmp, "nope") })).status).toBe(404);

      const bothRes = await postJson(hub.port, "/api/hub/open", { path: join(tmp, "both") });
      expect(bothRes.status).toBe(422);
      expect((await bothRes.json() as { error: string }).error).toMatch(/matches both engine families/);

      const yellowRes = await postJson(hub.port, "/api/hub/open", { path: join(tmp, "yellow") });
      expect(yellowRes.status).toBe(422);
      expect((await yellowRes.json() as { error: string }).error).toMatch(/pokeyellow/i);

      // SR-F8d (M25): a FILE must 404 like any other non-directory path --
      // dropping the isDirectory() check would let it fall through to
      // detectEngineFamily and answer 422 instead.
      writeFileSync(join(tmp, "afile.txt"), "hi");
      const fileRes = await postJson(hub.port, "/api/hub/open", { path: join(tmp, "afile.txt") });
      expect(fileRes.status).toBe(404);
    } finally {
      await hub.close();
    }
  });

  it("test 8: a failed open leaves current: null -- no half-swap", async () => {
    const tmp = makeRoot();
    touch(tmp, "both/include/fieldmap.h");
    touch(tmp, "both/data/maps/attributes.asm");
    touch(tmp, "both/constants/map_constants.asm");
    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      await postJson(hub.port, "/api/hub/open", { path: join(tmp, "both") });
      expect(hub.current()).toBeNull();
      expect(await getJson(hub.port, "/api/hub")).toMatchObject({ current: null });
    } finally {
      await hub.close();
    }
  });

  it("SR-F9: a forged Origin on POST /api/hub/open is refused with 403 and no swap", async () => {
    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      const r = await rawRequest(hub.port, "/api/hub/open", {
        method: "POST",
        headers: { Origin: "http://evil.example", Host: `127.0.0.1:${hub.port}`, "content-type": "application/json" },
        body: JSON.stringify({ path: "C:/" }),
      });
      expect(r.status).toBe(403);
      expect(JSON.parse(r.body)).toEqual({ error: "cross-origin request refused" });
      expect(hub.current()).toBeNull();
    } finally {
      await hub.close();
    }
  });

  it("J3: a text/plain or unlabelled body on POST /api/hub/open answers 415 and opens nothing; a bodyless POST is not a 415", async () => {
    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      const url = `http://127.0.0.1:${hub.port}/api/hub/open`;
      const body = JSON.stringify({ path: "C:/" });
      const plain = await fetch(url, { method: "POST", headers: { "content-type": "text/plain" }, body });
      expect(plain.status).toBe(415);
      expect(await plain.json()).toEqual({ error: "request body must be application/json" });
      expect((await fetch(url, { method: "POST", body })).status).toBe(415); // Node's fetch labels a string body text/plain
      expect(hub.current()).toBeNull();
      expect((await fetch(url, { method: "POST" })).status).toBe(400); // no body: reaches the route, which wants JSON
    } finally {
      await hub.close();
    }
  });

  it("J3: a forged Origin is refused with 403 before the content type is looked at", async () => {
    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      const body = JSON.stringify({ path: "C:/" });
      const r = await rawRequest(hub.port, "/api/hub/open", {
        method: "POST",
        headers: { Origin: "http://evil.example", Host: `127.0.0.1:${hub.port}`, "content-type": "text/plain", "content-length": String(Buffer.byteLength(body)) },
        body,
      });
      expect(r.status).toBe(403);
    } finally {
      await hub.close();
    }
  });

  it("SR-F9: a forged Host on GET /api/hub/browse is refused with 403", async () => {
    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      const r = await rawRequest(hub.port, "/api/hub/browse", { headers: { Host: "evil.example" } });
      expect(r.status).toBe(403);
      expect(JSON.parse(r.body)).toEqual({ error: "cross-origin request refused" });
    } finally {
      await hub.close();
    }
  });

  it("SR-F9: an allowed Origin (matching the vite dev proxy) is not refused", async () => {
    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      const r = await rawRequest(hub.port, "/api/hub", { headers: { Origin: "http://localhost:5173", Host: `localhost:${hub.port}` } });
      expect(r.status).toBe(200);
      expect(JSON.parse(r.body)).toEqual({ current: null, recent: [] });
    } finally {
      await hub.close();
    }
  });

  it("E1b: an oversize content-length POST /api/hub/open is refused 413 without changing the current project", async () => {
    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      const before = await getJson(hub.port, "/api/hub");
      const r = await rawRequest(hub.port, "/api/hub/open", {
        method: "POST",
        headers: { "content-length": String(16777217), "content-type": "application/json" },
      });
      expect(r.status).toBe(413);
      expect(JSON.parse(r.body)).toEqual({ error: "request body too large" });
      expect(await getJson(hub.port, "/api/hub")).toEqual(before);
    } finally {
      await hub.close();
    }
  });

  it("E1b: GET /api/hub JSON carries x-content-type-options: nosniff", async () => {
    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      const r = await fetch(`http://127.0.0.1:${hub.port}/api/hub`);
      expect(r.status).toBe(200);
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    } finally {
      await hub.close();
    }
  });

  it("E1b: a cross-origin request answers 403 (not 413) even with the oversize content-length header", async () => {
    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      const r = await rawRequest(hub.port, "/api/hub/open", {
        method: "POST",
        headers: { Origin: "http://evil.example", Host: `127.0.0.1:${hub.port}`, "content-length": String(16777217) },
      });
      expect(r.status).toBe(403);
      expect(JSON.parse(r.body)).toEqual({ error: "cross-origin request refused" });
    } finally {
      await hub.close();
    }
  });

  // SR-F10: an unlistable directory (EPERM/EACCES) must be a named 403, not
  // an opaque 500 -- verified on this machine (see fix-round report) that
  // "C:/System Volume Information" really does raise EPERM; the skip guards
  // any machine where that isn't true (or isn't win32 at all) rather than
  // failing there.
  it.skipIf(process.platform !== "win32" || !existsSync("C:/System Volume Information"))(
    "SR-F10: an EPERM/EACCES directory listing failure is reported as 403, not 500",
    async () => {
      const hub = await createHub({ port: 0, home: makeHome() });
      try {
        const res = await fetch(`http://127.0.0.1:${hub.port}/api/hub/browse?dir=${encodeURIComponent("C:/System Volume Information")}`);
        expect(res.status).toBe(403);
        expect((await res.json() as { error: string }).error).toMatch(/operation not permitted|EPERM|EACCES/i);
      } finally {
        await hub.close();
      }
    },
  );
});

// Hooks live INSIDE the describe (api.test.ts's own established pattern for
// this repo): createHub -> createProjectHandler -> openProject opens the
// real project the moment a beforeAll runs, so a file-level (hoisted)
// beforeAll would run even when the corpus isn't checked out on this
// machine -- putting the hooks inside is what actually makes the skip work.
describe.skipIf(!hasProject(SUBJECT_ROOT) || !hasGbcProject(GBC_SUBJECT_ROOT))("hub against the real corpus", () => {
  let hub: Hub;
  let gbaLookingButIncompleteRoot: string;

  beforeAll(async () => {
    hub = await createHub({ port: 0, home: makeHome() });
    gbaLookingButIncompleteRoot = makeRoot();
    touch(gbaLookingButIncompleteRoot, "include/fieldmap.h"); // passes detectEngineFamily, fails openProject
  });
  afterAll(async () => {
    await hub?.close();
  });

  it("test 9: open GBA, then GBC, then GBA again -- /api/project follows, recent is deduped and most-recent-first", async () => {
    const r1 = await postJson(hub.port, "/api/hub/open", { path: SUBJECT_ROOT });
    expect(r1.status).toBe(200);
    expect(await r1.json()).toEqual({ family: "gba", root: norm(SUBJECT_ROOT) });
    expect(await getJson(hub.port, "/api/project")).toEqual({ family: "gba", root: norm(SUBJECT_ROOT) });

    const r2 = await postJson(hub.port, "/api/hub/open", { path: GBC_SUBJECT_ROOT });
    expect(r2.status).toBe(200);
    expect(await getJson(hub.port, "/api/project")).toMatchObject({ family: "gbc" });

    const r3 = await postJson(hub.port, "/api/hub/open", { path: SUBJECT_ROOT });
    expect(r3.status).toBe(200);
    expect(await getJson(hub.port, "/api/project")).toMatchObject({ family: "gba" });

    const hubState = await getJson(hub.port, "/api/hub") as { recent: { path: string; family: string }[] };
    expect(hubState.recent).toHaveLength(2);
    expect(hubState.recent[0]).toMatchObject({ family: "gba", path: norm(SUBJECT_ROOT) });
    expect(hubState.recent[1]).toMatchObject({ family: "gbc", path: norm(GBC_SUBJECT_ROOT) });
  }, 60_000);

  // Corpus variant of "no half-swap" (test 8 only proves it starting from
  // current: null, which can't distinguish a correct implementation from one
  // that disposes the OLD handler before even trying to create the new one
  // -- there's nothing to dispose yet in that case). This needs a REAL prior
  // successful open (a synthetic temp tree's bare marker file isn't a real
  // enough project for openProject to succeed on), so it lives here rather
  // than in the non-corpus block. The second path must pass BOTH the
  // exists/isDirectory check and detectEngineFamily (so the request reaches
  // the create-new-handler step at all) and only THEN fail, inside
  // createProjectHandler's own openProject -- a directory with only the gba
  // marker file, missing every other real project file, does exactly that.
  // Review round 1 (quality I2 and M1): the non-corpus E1b test above can only compare `current: null` with
  // itself. This one has a real project open, so a refusal that disturbed it would show, and it covers both
  // the declared-length 413 and the route-level chunked `BodyTooLarge` -> 413 branch with a body really uploaded.
  it("E1b: oversize POST /api/hub/open (declared and chunked) answers 413 and leaves the open project running", async () => {
    const own = await createHub({ port: 0, home: makeHome() });
    try {
      expect((await postJson(own.port, "/api/hub/open", { path: SUBJECT_ROOT })).status).toBe(200);
      const before = await getJson(own.port, "/api/hub") as { current: { root: string } | null };
      expect(before.current).not.toBeNull();

      const declared = await rawRequest(own.port, "/api/hub/open", {
        method: "POST", headers: { "content-length": String(16777217), "content-type": "application/json" },
      });
      expect(declared.status).toBe(413);
      expect(JSON.parse(declared.body)).toEqual({ error: "request body too large" });

      const chunked = await postChunked(own.port, "/api/hub/open");
      expect(chunked.status).toBe(413);
      expect(JSON.parse(chunked.body)).toEqual({ error: "request body too large" });

      expect(await getJson(own.port, "/api/hub")).toEqual(before);
      expect(await getJson(own.port, "/api/project")).toEqual({ family: "gba", root: norm(SUBJECT_ROOT) });
    } finally {
      await own.close();
    }
  }, 60_000);

  it("a failed second open (past family detection) after a successful one leaves the existing project running, not disposed", async () => {
    const opened = await postJson(hub.port, "/api/hub/open", { path: SUBJECT_ROOT });
    expect(opened.status).toBe(200);

    const bad = await postJson(hub.port, "/api/hub/open", { path: gbaLookingButIncompleteRoot });
    expect(bad.status).toBe(500);

    // The pre-existing GBA project must still answer normally -- a swap-
    // before-open bug would have disposed it already, making this 503.
    expect(await getJson(hub.port, "/api/project")).toEqual({ family: "gba", root: norm(SUBJECT_ROOT) });
  }, 60_000);

  // SR-F1 (spec review): `dirty()` must filter by `session.isDirty`, not just
  // list every OPEN session -- a mutant that lists every open session passed
  // every other test here, because every other test's "open but not dirty"
  // state never gets probed by an open-elsewhere attempt. Route124: isolated
  // from Route123 (test 10, below) and from every other test file (same
  // grep-proof reasoning as Route123's own comment).
  it("SR-F1: an open-but-clean session (begin+end, no apply) does not block a swap", async () => {
    await postJson(hub.port, "/api/hub/open", { path: SUBJECT_ROOT });

    const map = "Route124";
    await postJson(hub.port, `/api/edit/${map}/paint/begin`, {});
    const ended = await (await postJson(hub.port, `/api/edit/${map}/paint/end`, {})).json() as { isDirty: boolean };
    expect(ended.isDirty).toBe(false); // nothing was ever painted

    const r = await postJson(hub.port, "/api/hub/open", { path: GBC_SUBJECT_ROOT });
    expect(r.status).toBe(200); // no unsaved edits -- no force needed
  }, 60_000);

  // Map choice: "Route123" appears nowhere else under packages/*/test (grep
  // proof in the implementer report) -- not that it would matter anyway,
  // since editSessions.ts's own store (`createEditSessionStore`) is a plain
  // `Map` private to ONE `createProjectHandler` call; this test's hub is its
  // own such call, so no other test file's session could ever alias this
  // one's regardless of map name. The paint itself never touches disk
  // (editSessions.ts's whole design -- see index.ts's commit route comment),
  // so there is nothing here for a concurrent test file to race against
  // either.
  it("test 10: a real dirty session blocks a swap with 409 until force: true; dispose() then closes the old handler", async () => {
    // Re-open GBA explicitly rather than relying on test 9's ordering.
    await postJson(hub.port, "/api/hub/open", { path: SUBJECT_ROOT });

    const map = "Route123";
    await postJson(hub.port, `/api/edit/${map}/paint/begin`, {});
    await postJson(hub.port, `/api/edit/${map}/paint/apply`, {
      tool: "pencil", targets: [{ x: 0, y: 0 }], stamp: { width: 1, height: 1, cells: [{ metatileId: 42 }] }, origin: { x: 0, y: 0 },
    });
    const ended = await (await postJson(hub.port, `/api/edit/${map}/paint/end`, {})).json() as { isDirty: boolean };
    expect(ended.isDirty).toBe(true);

    const blockedRes = await postJson(hub.port, "/api/hub/open", { path: GBC_SUBJECT_ROOT });
    expect(blockedRes.status).toBe(409);
    const blocked = await blockedRes.json() as { error: string; dirtyMaps: string[] };
    expect(blocked.dirtyMaps).toEqual([map]);
    expect(await getJson(hub.port, "/api/project")).toMatchObject({ family: "gba" });

    // Cancel keeps the edit: a second /paint/end (no intervening /begin,
    // exactly paintRoutes.test.ts's own "stray double /paint/end" pattern)
    // still reports isDirty: true -- the blocked open above touched nothing.
    const stillDirty = await (await postJson(hub.port, `/api/edit/${map}/paint/end`, {})).json() as { isDirty: boolean };
    expect(stillDirty.isDirty).toBe(true);

    const old = hub.current();
    const forcedRes = await postJson(hub.port, "/api/hub/open", { path: GBC_SUBJECT_ROOT, force: true });
    expect(forcedRes.status).toBe(200);
    expect((await forcedRes.json() as { family: string }).family).toBe("gbc");

    expect(old?.dirtyMaps()).toEqual([]); // dispose() ran, closing every session

    // old.handle, driven through its own tiny in-test http.Server, answers
    // 503 -- proof a request holding this exact (now-disposed) handler
    // cannot read or write through it any more.
    const oldHttp = createHttp((req, res) => old!.handle(req, res));
    await new Promise<void>((r) => oldHttp.listen(0, "127.0.0.1", r));
    const addr = oldHttp.address();
    const oldPort = typeof addr === "object" && addr ? addr.port : 0;
    try {
      const res = await fetch(`http://127.0.0.1:${oldPort}/api/project`);
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "project closed" });
    } finally {
      await new Promise<void>((r) => oldHttp.close(() => r()));
    }
  }, 60_000);

  // SR-F8c: test 10 only proves the disposed-503 guard for a GBA old
  // handler (gbcRoutes.ts's own copy of that guard was untested -- M19/M34
  // survived). Current is GBC after test 10; swap back to GBA and dispose
  // the GBC handler instead.
  it("SR-F8c: GBC as the disposed old handler also 503s \"project closed\" after a swap away from it", async () => {
    const toGbc = await postJson(hub.port, "/api/hub/open", { path: GBC_SUBJECT_ROOT, force: true });
    expect(toGbc.status).toBe(200);
    expect((await toGbc.json() as { family: string }).family).toBe("gbc");

    const oldGbc = hub.current();
    const forced = await postJson(hub.port, "/api/hub/open", { path: SUBJECT_ROOT, force: true });
    expect(forced.status).toBe(200);
    expect((await forced.json() as { family: string }).family).toBe("gba");

    const oldHttp = createHttp((req, res) => oldGbc!.handle(req, res));
    await new Promise<void>((r) => oldHttp.listen(0, "127.0.0.1", r));
    const addr = oldHttp.address();
    const oldPort = typeof addr === "object" && addr ? addr.port : 0;
    try {
      const res = await fetch(`http://127.0.0.1:${oldPort}/api/project`);
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "project closed" });
    } finally {
      await new Promise<void>((r) => oldHttp.close(() => r()));
    }
  }, 60_000);

  // SR-F5: a swap that succeeded must not be reported as a failure to the
  // client just because the follow-up recent.json write couldn't happen --
  // `home` here is a FILE, so `pushRecent`'s own `mkdirSync(home, {
  // recursive: true })` throws EEXIST. Needs a real successful open (same
  // reason as the M7-coverage test above), so its own fresh hub/home rather
  // than the shared corpus one.
  it("SR-F5: a pushRecent failure after a committed swap logs to stderr but still 200s", async () => {
    const homeFile = join(makeRoot(), "not-a-directory");
    writeFileSync(homeFile, "");
    const hub2 = await createHub({ port: 0, home: homeFile });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = await postJson(hub2.port, "/api/hub/open", { path: SUBJECT_ROOT });
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ family: "gba", root: norm(SUBJECT_ROOT) });
      expect(hub2.current()?.family).toBe("gba"); // the swap really did commit
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
      await hub2.close();
    }
  }, 60_000);

  it("test 11: createHub({ open: SUBJECT_ROOT }) opens at startup and records it in recent", async () => {
    const hub2 = await createHub({ port: 0, home: makeHome(), open: SUBJECT_ROOT });
    try {
      expect(hub2.current()?.family).toBe("gba");
      const recent = await getJson(hub2.port, "/api/hub") as { recent: { path: string }[] };
      expect(recent.recent.some((e) => e.path === norm(SUBJECT_ROOT))).toBe(true);
    } finally {
      await hub2.close();
    }
  });
});

describe.skipIf(!hasProject(SUBJECT_ROOT))("hub prewarm", () => {
  it("prewarm: true warms the opened project and logs the result; prewarm unset does not", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const warmed = () => log.mock.calls.filter((c) => /^pokemap hub: warmed \d+ world tiles in \d+ ms/.test(String(c[0])));
    try {
      const off = await createHub({ port: 0, home: makeHome(), open: SUBJECT_ROOT });
      try {
        await new Promise((r) => setTimeout(r, 300));
        expect(warmed()).toHaveLength(0);
      } finally {
        await off.close();
      }
      const on = await createHub({ port: 0, home: makeHome(), open: SUBJECT_ROOT, prewarm: true });
      try {
        await vi.waitFor(() => expect(warmed()).toHaveLength(1), { timeout: 60000, interval: 100 });
        expect(String(warmed()[0]![0])).toMatch(/warmed [1-9]\d* world tiles/);
      } finally {
        on.current()?.dispose();
        await on.close();
      }
    } finally {
      log.mockRestore();
    }
  }, 90000);
});

// Plan 4 row 1a: the hub serves the built UI (`uiDir`), so one process and one port host the whole app.
describe("hub serves the built UI (uiDir)", () => {
  const makeUi = (): string => {
    // The secret lives next to `dist` inside a root this test owns (cleaned with the other roots), never in the shared temp folder.
    const base = makeRoot();
    const ui = join(base, "dist");
    mkdirSync(ui);
    writeFileSync(join(ui, "index.html"), "<!doctype html><title>PokeMap UI</title>");
    mkdirSync(join(ui, "assets"), { recursive: true });
    writeFileSync(join(ui, "assets", "app-abc123.js"), "console.log('app')");
    writeFileSync(join(ui, "assets", "app-abc123.css"), "body{margin:0}");
    writeFileSync(join(ui, "assets", "weird.bin"), "bin");
    // A secret NEXT TO the UI folder: a traversal that works would read this.
    writeFileSync(join(base, "pokemap-ui-secret.txt"), "SECRET");
    return ui;
  };
  const withHub = async (fn: (port: number, ui: string) => Promise<void>, uiDir?: string): Promise<void> => {
    const ui = uiDir ?? makeUi();
    const hub = await createHub({ port: 0, home: makeHome(), uiDir: ui });
    try { await fn(hub.port, ui); } finally { await hub.close(); }
  };
  it("port 0 binds an ephemeral port and reports the real one", async () => {
    await withHub(async (port) => { expect(port).toBeGreaterThan(0); });
  });

  it("GET / and /index.html serve index.html as text/html with nosniff", async () => {
    await withHub(async (port) => {
      for (const p of ["/", "/index.html"]) {
        const r = await fetch(`http://127.0.0.1:${port}${p}`);
        expect(r.status).toBe(200);
        expect(r.headers.get("content-type")).toMatch(/^text\/html/);
        expect(r.headers.get("x-content-type-options")).toBe("nosniff");
        expect(await r.text()).toContain("PokeMap UI");
      }
    });
  });

  it("serves assets with their content types; unknown extensions are octet-stream", async () => {
    await withHub(async (port) => {
      const js = await fetch(`http://127.0.0.1:${port}/assets/app-abc123.js`);
      expect(js.status).toBe(200);
      expect(js.headers.get("content-type")).toMatch(/^(text|application)\/javascript/);
      expect(await js.text()).toBe("console.log('app')");
      const css = await fetch(`http://127.0.0.1:${port}/assets/app-abc123.css`);
      expect(css.headers.get("content-type")).toMatch(/^text\/css/);
      const bin = await fetch(`http://127.0.0.1:${port}/assets/weird.bin`);
      expect(bin.headers.get("content-type")).toBe("application/octet-stream");
    });
  });

  it("HEAD returns headers and no body; POST/PUT/DELETE on a UI path are 405", async () => {
    await withHub(async (port) => {
      const head = await rawRequest(port, "/", { method: "HEAD" });
      expect(head.status).toBe(200);
      expect(head.body).toBe("");
      // HEAD declares the same length a GET would send.
      const get = await fetch(`http://127.0.0.1:${port}/`);
      const headLen = (await fetch(`http://127.0.0.1:${port}/`, { method: "HEAD" })).headers.get("content-length");
      expect(headLen).toBe(String((await get.text()).length));
      for (const method of ["POST", "PUT", "DELETE"]) {
        expect((await rawRequest(port, "/", { method })).status).toBe(405);
      }
    });
  });

  it("a missing file, a directory, and a dotfile are 404 (no SPA fallback, no listing)", async () => {
    await withHub(async (port, ui) => {
      writeFileSync(join(ui, ".env"), "TOKEN=1");
      for (const p of ["/nope.js", "/assets", "/assets/", "/.env", "/assets/missing.css"]) {
        expect((await rawRequest(port, p, {})).status, p).toBe(404);
      }
    });
  });

  it("path traversal never reaches a file outside uiDir (raw, encoded, doubly-encoded, backslash, drive, NUL)", async () => {
    await withHub(async (port) => {
      const attempts = [
        "/../pokemap-ui-secret.txt",
        "/assets/../../pokemap-ui-secret.txt",
        "/%2e%2e/pokemap-ui-secret.txt",
        "/%2E%2E%2Fpokemap-ui-secret.txt",
        "/assets/%2e%2e/%2e%2e/pokemap-ui-secret.txt",
        "/..%2Fpokemap-ui-secret.txt",
        "/%252e%252e/pokemap-ui-secret.txt",
        String.raw`/..\pokemap-ui-secret.txt`,
        "/%5c..%5cpokemap-ui-secret.txt",
        String.raw`/assets\..\..\pokemap-ui-secret.txt`,
        "/C:/Windows/win.ini",
        "/C%3A/Windows/win.ini",
        "/%00/../pokemap-ui-secret.txt",
        "/index.html%00.png",
        "//pokemap-ui-secret.txt",
        "/index.html::$DATA",
      ];
      for (const p of attempts) {
        const r = await rawRequest(port, p, {});
        expect(r.body, p).not.toContain("SECRET");
        expect(r.body, p).not.toContain("for 16-bit app support");
        expect([400, 403, 404], p).toContain(r.status);
      }
    });
  });

  it("a malformed percent escape is a 400, not a 500", async () => {
    await withHub(async (port) => {
      expect((await rawRequest(port, "/%E0%A4%A", {})).status).toBe(400);
      expect((await rawRequest(port, "/%", {})).status).toBe(400);
    });
  });

  it("a link inside uiDir that points outside it is not followed", async (ctx) => {
    const outside = makeRoot();
    writeFileSync(join(outside, "leak.txt"), "SECRET");
    await withHub(async (port, ui) => {
      try {
        symlinkSync(outside, join(ui, "link"), process.platform === "win32" ? "junction" : "dir");
      } catch { ctx.skip(); } // cannot create links on this machine: shown as skipped, not green
      const r = await rawRequest(port, "/link/leak.txt", {});
      expect(r.body).not.toContain("SECRET");
      expect(r.status).toBe(404);
    });
  });

  it("/api routes still win over the UI, even for a name that exists as a file", async () => {
    const ui = makeUi();
    mkdirSync(join(ui, "api"), { recursive: true });
    writeFileSync(join(ui, "api", "hub"), "FILE");
    await withHub(async (port) => {
      expect(await getJson(port, "/api/hub")).toEqual({ current: null, recent: [] });
      const r = await fetch(`http://127.0.0.1:${port}/api/project`);
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ error: "no project open" });
      expect((await fetch(`http://127.0.0.1:${port}/api/hub/nope`)).status).toBe(404);
    }, ui);
  });

  it("the cross-origin refusal still applies to UI paths", async () => {
    await withHub(async (port) => {
      const evil = await rawRequest(port, "/", { headers: { host: "evil.example" } });
      expect(evil.status).toBe(403);
      const evilOrigin = await rawRequest(port, "/", { headers: { origin: "http://evil.example", host: `127.0.0.1:${port}` } });
      expect(evilOrigin.status).toBe(403);
    });
  });

  it("without uiDir a non-API path is not served from disk (503 with no project, as before)", async () => {
    const hub = await createHub({ port: 0, home: makeHome() });
    try {
      expect((await fetch(`http://127.0.0.1:${hub.port}/`)).status).toBe(503);
    } finally {
      await hub.close();
    }
  });

  it("a request target `new URL` cannot parse is a 400 and the hub keeps serving", async () => {
    await withHub(async (port) => {
      for (const p of ["//[", "//a:b@[x", "//"]) {
        const r = await rawRequest(port, p, {});
        expect([400, 404], p).toContain(r.status);
      }
      expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(200);
    });
  });

  it("a Windows 8.3 short name cannot reach a dotfile", async () => {
    if (process.platform !== "win32") return;
    await withHub(async (port, ui) => {
      writeFileSync(join(ui, ".env-long-name"), "TOKEN=1");
      const shortPath = execSync(`for %I in ("${join(ui, ".env-long-name")}") do @echo %~sI`, { encoding: "utf8" }).trim();
      const short = shortPath.split("\\").pop() ?? "";
      if (!short || short.toLowerCase() === ".env-long-name") return; // this volume does not generate short names
      const r = await rawRequest(port, `/${encodeURIComponent(short)}`, {});
      expect(r.status).toBe(404);
      expect(r.body).not.toContain("TOKEN");
    });
  });

  it("an unreadable --port value is refused by serve.ts", () => {
    for (const args of [["--port"], ["--port", "x"], ["--port", "70000"], ["--port=5"]]) {
      const r = spawnSync(process.execPath, [tsxCli, serveTs, ...args], { encoding: "utf8", timeout: 60000 });
      expect(r.status, args.join(" ")).toBe(1);
      expect(r.stderr, args.join(" ")).toMatch(/--port/);
      expect(r.stderr).not.toMatch(/at .*\(/); // no stack trace
    }
  }, 120000);

  it("a port that is already taken rejects createHub with EADDRINUSE instead of crashing the process", async () => {
    const first = await createHub({ port: 0, home: makeHome() });
    try {
      await expect(createHub({ port: first.port, home: makeHome() })).rejects.toThrow(/EADDRINUSE|in use/i);
    } finally {
      await first.close();
    }
  });

  it("a uiDir that does not exist is refused at startup, naming the folder", async () => {
    await expect(createHub({ port: 0, home: makeHome(), uiDir: join(tmpdir(), "pokemap-no-such-ui-dir") }))
      .rejects.toThrow(/pokemap-no-such-ui-dir/);
  });
});
