import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { createServer as createHttpServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { GBA_TRAINER_SUFFIX_MAX, GBC_CLASS_MAX, GBC_TRAINER_NAME_MAX } from "@pokemap/core/trainers/trainerIds";
import { trainerPartyRoutes } from "../src/trainerPartyRoutes.js";
import { sendJson } from "../src/http.js";
import { createProjectHandler, type ProjectHandler } from "../src/index.js";
import { createGbcProjectHandler } from "../src/gbcRoutes.js";
import { gbaFiles, gbcFiles, makeRoot, removeRoots } from "@pokemap/core/test/helpers/trainerFixtures.js";
import { hasProject, SUBJECT_ROOT } from "@pokemap/core/test/helpers/corpus.js";
import { copyGbaTilesetProject, removeGbaTemp } from "@pokemap/core/test/helpers/gbaTilesetProject.js";
import { copyGbcSubjectToTemp, hasGbcProject, removeTemp, GBC_SUBJECT_ROOT } from "@pokemap/core/test/gbc/helpers/corpus.js";

// Plan 19-5 (spec N4, N10, D23a, D23b): GET /api/trainer-party/<id> returns a copy source's party and kind.
//   200 { family, id, kind, members }      members in the shape addGbaTrainer / addGbcTrainer take
//   400 malformed id (bad percent-escape, wrong shape for the family)
//   404 unknown id
//   409 { error, reason }  the trainer cannot be a copy source (opaque row, variable party, unsupported layout)
//   405 any other method
// The party is read on demand and is not part of the cached options payload.

const servers: Server[] = [];
async function serve(handle: (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => void): Promise<string> {
  const server = createHttpServer(handle);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
async function mountBare(root: string, family: "gba" | "gbc"): Promise<string> {
  const route = trainerPartyRoutes({ root, family });
  return serve((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (route(req, url, (code, body) => sendJson(res, code, body))) return;
    sendJson(res, 404, { error: "not found" });
  });
}
afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise<void>((done) => s.close(() => done()));
  removeRoots();
});

const get = async (base: string, id: string) => {
  const res = await fetch(`${base}/api/trainer-party/${id}`);
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};

describe("GET /api/trainer-party (GBA)", () => {
  it("returns kind and members of a copyable source", async () => {
    const base = await mountBare(makeRoot(gbaFiles()), "gba");
    expect(await get(base, "TRAINER_ROCKET_1")).toEqual({ status: 200, body: {
      family: "gba", id: "TRAINER_ROCKET_1", kind: "ITEM_CUSTOM_MOVES",
      members: [{ species: "SPECIES_RATTATA", lvl: 10, iv: 0, heldItem: "ITEM_ORAN_BERRY",
        moves: ["MOVE_TACKLE", "MOVE_TAIL_WHIP", "MOVE_QUICK_ATTACK", "MOVE_NONE"] }],
    } });
  });

  it("refuses an opaque row, an opaque party and an id with no row, with a reason", async () => {
    const base = await mountBare(makeRoot(gbaFiles()), "gba");
    for (const id of ["TRAINER_NONE", "TRAINER_BAD_PARTY"]) {
      const r = await get(base, id);
      expect(r.status, id).toBe(409);
      expect(typeof r.body.reason, id).toBe("string");
    }
    expect((await get(base, "TRAINER_NO_ROW")).status).toBe(404);
    expect((await get(base, "TRAINER_NOT_THERE")).status).toBe(404);
  });

  it("refuses a malformed id with a 400 before reading any file", async () => {
    const base = await mountBare(makeRoot({}), "gba");
    for (const id of ["%E0%A4%A", "..%2F..%2Fetc", "trainer_lower", "TRAINER_X%3BY", "YOUNGSTER%2CJOEY1", "", "A".repeat(300)]) {
      const r = await get(base, id);
      expect(r.status, id).toBe(id === "" ? 404 : 400);
    }
  });

  it("answers 409 with the layout reason when the trainer files are missing, and 405 for other methods", async () => {
    const base = await mountBare(makeRoot({}), "gba");
    const r = await get(base, "TRAINER_SAWYER_1");
    expect(r.status).toBe(409);
    expect(String(r.body.reason)).toMatch(/trainers\.h/);
    expect((await fetch(`${base}/api/trainer-party/TRAINER_SAWYER_1`, { method: "POST" })).status).toBe(405);
  });

  it("reads the files on every request (the party is not part of the cached options)", async () => {
    const root = makeRoot(gbaFiles());
    const base = await mountBare(root, "gba");
    expect((await get(base, "TRAINER_SAWYER_1")).status).toBe(200);
    rmSync(join(root, "src/data/trainer_parties.h"));
    expect((await get(base, "TRAINER_SAWYER_1")).status).toBe(409);
  });
});

describe("GET /api/trainer-party id length contract (Q9: one limit shared with trainer creation)", () => {
  const swap = (files: Record<string, string>, from: string, to: string) =>
    Object.fromEntries(Object.entries(files).map(([path, text]) => [path, text.split(from).join(to)]));
  it("GBA: a constant at exactly the maximum suffix length is served, one character longer is a 400", async () => {
    const id = `TRAINER_${"S".repeat(GBA_TRAINER_SUFFIX_MAX)}`;
    const base = await mountBare(makeRoot(swap(gbaFiles(), "TRAINER_SAWYER_1", id)), "gba");
    const ok = await get(base, id);
    expect(ok.status).toBe(200);
    expect(ok.body.id).toBe(id);
    expect((await get(base, id + "S")).status).toBe(400);
  });
  it("GBC: a class and a trainer name at exactly the maximum length are served, one character longer is a 400", async () => {
    const cls = "Y".repeat(GBC_CLASS_MAX), name = "J".repeat(GBC_TRAINER_NAME_MAX);
    const files = gbcFiles();
    const base = await mountBare(makeRoot({ ...files, "constants/trainer_constants.asm":
      files["constants/trainer_constants.asm"]!.split("YOUNGSTER").join(cls).split("JOEY1").join(name) }), "gbc");
    const ok = await get(base, `${cls},${name}`);
    expect(ok.status).toBe(200);
    expect(ok.body.id).toBe(`${cls},${name}`);
    expect((await get(base, `${cls}Y,${name}`)).status).toBe(400);
    expect((await get(base, `${cls},${name}J`)).status).toBe(400);
  });
});

describe("GET /api/trainer-party (GBC)", () => {
  it("returns kind and members for a CLASS,NAME id, plain or with an escaped comma", async () => {
    const base = await mountBare(makeRoot(gbcFiles()), "gbc");
    const expected = { status: 200, body: {
      family: "gbc", id: "YOUNGSTER,JOEY1", kind: "ITEM_MOVES",
      members: [{ level: 4, species: "RATTATA", item: "BERRY", moves: ["TACKLE", "TAIL_WHIP", "NO_MOVE", "NO_MOVE"] }],
    } };
    expect(await get(base, "YOUNGSTER,JOEY1")).toEqual(expected);
    expect(await get(base, "YOUNGSTER%2CJOEY1")).toEqual(expected);
  });

  it("refuses a variable trainer and a DVS trainer with a reason, and an unknown one with 404", async () => {
    const base = await mountBare(makeRoot(gbcFiles()), "gbc");
    const variable = await get(base, "FALKNER,FALKNER1");
    expect(variable.status).toBe(409);
    expect(String(variable.body.reason)).toMatch(/variable/i);
    expect((await get(base, "YOUNGSTER,CAL_DVS")).status).toBe(409);
    expect((await get(base, "YOUNGSTER,NOPE")).status).toBe(404);
  });

  it("refuses a malformed id with a 400", async () => {
    const base = await mountBare(makeRoot(gbcFiles()), "gbc");
    for (const id of ["%E0%A4%A", "TRAINER_SAWYER_1", "A,B,C", ",B", "A%2C", "a,b", "..%2Fx%2Cy"]) {
      expect((await get(base, id)).status, id).toBe(400);
    }
  });
});

// The same module is mounted by both real handlers (D23a), and the options payload carries the lists and flags (N4, N10).
// Hermetic temp copies, never the subject repos.
async function checkMounted(base: string, speciesFile: string, root: string, none: string): Promise<void> {
  const options = await (await fetch(`${base}/api/event-options`)).json() as {
    species: string[]; moves: string[]; trainers: { id: string; copyable?: true | { reason: string } }[];
  };
  expect(options.species.length).toBeGreaterThan(100);
  expect(options.moves.length).toBeGreaterThan(100);
  expect(options.trainers.every((t) => t.copyable === true || typeof t.copyable?.reason === "string")).toBe(true);
  const copyable = options.trainers.find((t) => t.copyable === true)!;
  const party = await get(base, encodeURIComponent(copyable.id));
  expect(party.status).toBe(200);
  expect((party.body.members as unknown[]).length).toBeGreaterThan(0);
  expect((await get(base, encodeURIComponent(none))).status).toBe(409);
  // The options payload is cached: deleting a source file does not make the second load fail or change.
  rmSync(join(root, speciesFile));
  expect(await (await fetch(`${base}/api/event-options`)).json()).toEqual(options);
}

describe.skipIf(!hasProject(SUBJECT_ROOT))("mounted in the GBA handler", () => {
  let root: string; let handler: ProjectHandler; let base: string;
  beforeAll(async () => {
    root = copyGbaTilesetProject();
    // The tileset copy omits the trainer files; read-only copies from the subject into the temp root.
    mkdirSync(join(root, "src/data"), { recursive: true });
    for (const file of ["trainers.h", "trainer_parties.h"]) cpSync(join(SUBJECT_ROOT, "src/data", file), join(root, "src/data", file));
    handler = createProjectHandler(root);
    base = await serve(handler.handle);
  }, 60_000);
  afterAll(() => { handler?.dispose(); if (root) removeGbaTemp(root); });
  it("serves the lists, copyable flags and a party, and keeps the options cached", async () => {
    await checkMounted(base, "include/constants/species.h", root, "TRAINER_NONE");
  });
});

describe.skipIf(!hasGbcProject(GBC_SUBJECT_ROOT))("mounted in the GBC handler", () => {
  let root: string; let handler: ProjectHandler | undefined; let base: string;
  beforeAll(async () => {
    root = copyGbcSubjectToTemp();
    handler = createGbcProjectHandler(root);
    base = await serve(handler.handle);
  }, 60_000);
  afterAll(() => { handler?.dispose(); if (root) removeTemp(root); });
  it("serves the lists, copyable flags and a party, and keeps the options cached", async () => {
    await checkMounted(base, "constants/pokemon_constants.asm", root, "FALKNER,FALKNER1");
  });
});
