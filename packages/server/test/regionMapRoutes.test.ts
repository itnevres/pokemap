import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadGbaRegionMap, renderGbaRegionMapPage } from "@pokemap/core/load/regionMap";
import { loadGbcRegionMap, renderGbcRegionMapPage } from "@pokemap/core/gbc/load/regionMap";
import type { RegionMapModel } from "@pokemap/core/regionMap/types";
import { sendJson } from "../src/http.js";
import {
  GBA_REGION_MAP_INPUTS, GBC_REGION_MAP_INPUTS, regionMapRoutes, type RegionMapRouteDeps,
} from "../src/regionMapRoutes.js";
import { writeTownMap } from "../../core/test/helpers/gbcTownMap.js";

let root: string;
let server: Server | undefined;
let base: string;

afterEach(async () => {
  await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
  server = undefined;
  rmSync(root, { recursive: true, force: true });
});

const put = (path: string, content: string | Buffer): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};

/** An 8 x 8, 8-bit indexed PNG whose pixel (x, y) is palette index x (CRCs are zero: the reader does not check them). */
const indexedPng = (): Buffer => {
  const chunk = (type: string, data: Buffer): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length);
    head.write(type, 4);
    return Buffer.concat([head, data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(8, 0);
  ihdr.writeUInt32BE(8, 4);
  ihdr[8] = 8;
  ihdr[9] = 3;
  const raw = Buffer.from(Array.from({ length: 8 }, () => [0, 0, 1, 2, 3, 4, 5, 6, 7]).flat());
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("PLTE", Buffer.alloc(24)), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]);
};

const ART = "graphics/pokenav/region_map";
const cFile = (yMin: number): string =>
  `#include "data/region_map/region_map_layout.h"\n#define MAP_WIDTH 2\n#define MAP_HEIGHT 1\n#define MAPCURSOR_Y_MIN ${yMin}\n`;

/** Page Main has art (colour i of the palette is i*30, 5, 7); page Alt has none. */
function writeGba(): void {
  put("src/region_map.c", cFile(2));
  put("src/data/region_map/region_map_layout.h",
    "static const u16 sRegionMap_MapSectionLayout[MAP_HEIGHT][MAP_WIDTH] = {\n    {MAPSEC_A, MAPSEC_NONE},\n};\n" +
    "static const u16 sRegionMap_MapSectionLayout_Alt[MAP_HEIGHT][MAP_WIDTH] = {\n    {MAPSEC_NONE, MAPSEC_B},\n};\n");
  put(`${ART}/map.png`, indexedPng());
  put(`${ART}/map.pal`, `JASC-PAL\n0100\n8\n${Array.from({ length: 8 }, (_, i) => `${i * 30} 5 7`).join("\n")}\n`);
  put(`${ART}/map.bin`, Buffer.alloc(1200));
}

async function mount(deps: Omit<RegionMapRouteDeps, "root">): Promise<void> {
  const route = regionMapRoutes({ root, ...deps });
  server = createHttpServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const send = (code: number, body: unknown) => sendJson(res, code, body);
    if (route(req, res, url, send)) return;
    sendJson(res, 404, { error: "not found" });
  });
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const newRoot = (): void => { root = mkdtempSync(join(tmpdir(), "pokemap-regionmap-")); };

const json = async (path: string): Promise<{ status: number; body: any }> => {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json() };
};
const model = async (): Promise<RegionMapModel> => (await json("/api/region-map")).body;

/** Reads back `encodePng`'s own output: one IDAT, RGBA, filter 0. */
async function picture(id: string) {
  const res = await fetch(`${base}/api/region-map/page/${id}.png`);
  expect([res.status, res.headers.get("content-type"), res.headers.get("cache-control")]).toEqual([200, "image/png", "no-cache"]);
  const b = Buffer.from(await res.arrayBuffer());
  const width = b.readUInt32BE(16);
  const height = b.readUInt32BE(20);
  const raw = inflateSync(b.subarray(41, 41 + b.readUInt32BE(33)));
  expect(raw.length).toBe((width * 4 + 1) * height);
  const pixel = (x: number, y: number) => [...raw.subarray(y * (width * 4 + 1) + 1 + x * 4).subarray(0, 4)];
  return { width, height, pixel };
}

const families = [
  {
    name: "gba", write: writeGba, inputs: GBA_REGION_MAP_INPUTS, load: loadGbaRegionMap, render: renderGbaRegionMapPage,
    pages: ["sRegionMap_MapSectionLayout", "sRegionMap_MapSectionLayout_Alt"], size: [240, 160],
    // Map position 0 is tile 0, whose column 3 is palette index 3.
    at: [3, 0], colour: [90, 5, 7, 255], bin: `${ART}/map.bin`,
  },
  {
    name: "gbc", write: () => writeTownMap(root), inputs: GBC_REGION_MAP_INPUTS, load: loadGbcRegionMap, render: renderGbcRegionMapPage,
    pages: ["Johto", "Kanto"], size: [160, 144],
    // Tile 0, shade 1, palette 0 = RGB 0, 8, 31.
    at: [1, 7], colour: [0, 66, 255, 255], bin: "gfx/pokegear/johto.bin",
  },
];

describe.each(families)("town map routes ($name)", (f) => {
  const start = async (load = f.load) => {
    newRoot();
    f.write();
    await mount({ inputs: f.inputs, load, render: f.render });
  };

  it("answers the model and draws a page", async () => {
    await start();
    const m = await model();
    expect([m.family, m.pages.map((p) => p.id)]).toEqual([f.name, f.pages]);
    expect(m.sources.length).toBeGreaterThan(0);
    const png = await picture(f.pages[0]!);
    expect([png.width, png.height]).toEqual(f.size);
    expect(png.pixel(f.at[0]!, f.at[1]!)).toEqual(f.colour);
  });

  it("refuses a bad escape, an unknown page and art that cannot be drawn", async () => {
    await start();
    expect((await json("/api/region-map/page/%E0%A4%A.png")).status).toBe(400);
    expect((await json("/api/region-map/page/nope.png")).status).toBe(404);
    await mountBroken();
    const res = await json(`/api/region-map/page/${f.pages[0]!}.png`);
    expect(res).toEqual({ status: 422, body: { code: "ART_SHAPE", error: "cannot draw" } });

    async function mountBroken() {
      await new Promise<void>((done) => server!.close(() => done()));
      await mount({ inputs: f.inputs, load: f.load, render: () => ({ ok: false, code: "ART_SHAPE", message: "cannot draw" }) });
    }
  });

  it("loads once until a file changes, by size or by modification time", async () => {
    const load = vi.fn(f.load);
    await start(load);
    await model();
    await model();
    await picture(f.pages[0]!);
    expect(load).toHaveBeenCalledTimes(1);

    // Same size, new modification time.
    const file = join(root, f.bin);
    const later = new Date(statSync(file).mtimeMs + 5000);
    utimesSync(file, later, later);
    await model();
    expect(load).toHaveBeenCalledTimes(2);

    rmSync(file);
    expect((await model()).pages[0]!.art).toBeNull();
    expect((await json(`/api/region-map/page/${f.pages[0]!}.png`)).body.error).toContain("has no art");
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("answers no pages for a project without town map files", async () => {
    newRoot();
    await mount({ inputs: f.inputs, load: f.load, render: f.render });
    const res = await json("/api/region-map");
    expect([res.status, res.body.pages]).toEqual([200, []]);
  });
});

describe("town map routes notice files the model's sources do not name", () => {
  it("shows a changed C file and an added sections file", async () => {
    newRoot();
    writeGba();
    await mount({ inputs: GBA_REGION_MAP_INPUTS, load: loadGbaRegionMap, render: renderGbaRegionMapPage });
    expect((await model()).pages[0]!.items[0]!.rect!.y).toBe(16);

    put("src/region_map.c", cFile(10));
    expect((await model()).pages[0]!.items[0]!.rect!.y).toBe(80);

    put("src/data/region_map/region_map_sections.json", `{"map_sections":[{"id":"MAPSEC_A"}]}`);
    expect((await model()).sources.map((s) => s.path)).toContain("src/data/region_map/region_map_sections.json");
  });
});
