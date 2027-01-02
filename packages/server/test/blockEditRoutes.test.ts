/** Task 11 block-editor routes, GBA (cases in ./helpers/blockEditRoutesSuite.ts). */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeGbaFixture } from "@pokemap/core/test/blockEdit/gbaFixture.js";
import { createProjectHandler } from "../src/index.js";
import { suite } from "./helpers/blockEditRoutesSuite.js";

suite("gba");

// Made-up project, so this runs without the private subject.
describe("GBA block GET: unsaved paint on a shared block file", () => {
  /** Paints cell 0,0 of Emerald (disk id 1) with id 2, unsaved, then opens that cell on `map`. */
  async function idAfterPaint(map: string, respell: Record<string, string>): Promise<number> {
    const root = makeGbaFixture();
    const layoutsJson = join(root, "data/layouts/layouts.json");
    const json = JSON.parse(readFileSync(layoutsJson, "utf8"));
    for (const layout of json.layouts) layout.blockdata_filepath = respell[layout.id] ?? layout.blockdata_filepath;
    writeFileSync(layoutsJson, JSON.stringify(json));
    const handler = createProjectHandler(root);
    const server = createServer(handler.handle);
    try {
      await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const call = async (path: string, body?: unknown) => {
        const response = await fetch(base + path, body === undefined ? {} : {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
        });
        const reply = await response.json() as any;
        expect(response.status, JSON.stringify(reply)).toBe(200);
        return reply;
      };
      await call("/api/edit/Emerald/paint/begin", {});
      await call("/api/edit/Emerald/paint/apply", {
        tool: "pencil", targets: [{ x: 0, y: 0 }],
        stamp: { width: 1, height: 1, cells: [{ metatileId: 2 }] }, origin: { x: 0, y: 0 },
      });
      await call("/api/edit/Emerald/paint/end", {});
      return (await call(`/api/edit/${map}/block?x=0&y=0`)).blockId;
    } finally {
      server.closeAllConnections();
      await new Promise<void>(done => server.close(() => done()));
      handler.dispose();
      rmSync(root, { recursive: true, force: true });
    }
  }

  it.each([
    ["a ./ segment", "data/layouts/./E/map.bin"],
    ["backslashes", "data\\layouts\\E\\map.bin"],
  ])("finds the paint when the other layout spells the file with %s", async (_, spelled) => {
    expect(await idAfterPaint("Other", { O: spelled })).toBe(2);
  });

  it("keeps layouts with different block files separate", async () => {
    expect(await idAfterPaint("Other", {})).toBe(1);
  });
});
