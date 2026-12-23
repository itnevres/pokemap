import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { scriptLocationRoute } from "../src/scriptLocationRoute.js";
import { createSymbolIndexCache } from "../src/projectSymbols.js";
import { sendJson } from "../src/http.js";

const CASES = [
  // `Town_Script` is on line 3 of each file, counted by hand.
  { family: "gba" as const, file: "data/scripts.inc", text: "@ header\n\nTown_Script::\n\tend\n" },
  { family: "gbc" as const, file: "maps/Town.asm", text: "; header\n\nTown_Script:\n\tend\n" },
];

describe.each(CASES)("GET /api/script-location/<label> ($family)", ({ family, file, text }) => {
  let root: string;
  let server: Server;
  let base: string;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "pokemap-loc-"));
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), text);
    const route = scriptLocationRoute(root, createSymbolIndexCache(root, family));
    server = createServer((req, res) => {
      const send = (code: number, body: unknown) => sendJson(res, code, body);
      if (!route(req, new URL(req.url ?? "/", "http://localhost"), send)) send(418, {});
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/script-location/`;
  });
  afterAll(async () => {
    await new Promise((done) => server.close(done));
    rmSync(root, { recursive: true, force: true });
  });

  it("returns the file, line and absolute path of a known label", async () => {
    const res = await fetch(`${base}Town_Script`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ file, line: 3, path: resolve(root, file).replace(/\\/g, "/") });
  });

  it.each([["Nope", 404], ["..%2F..%2Fsecret", 404], ["%E0%A4%A", 400]])("answers %s with %i", async (label, status) => {
    const res = await fetch(`${base}${label}`);
    expect(res.status).toBe(status);
    expect(await res.json()).toHaveProperty("error");
  });
});
