import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { FamilyApp } from "../../src/shell/FamilyApp.js";
import { gbaAdapter } from "../../src/gba/adapter.js";
import { gbcAdapter } from "../../src/gbc/adapter.js";
import type { EngineAdapter } from "../../src/shell/adapter.js";

// Plan 15a row 15-4a: the "Town map" mode shows the family's empty view, no map tree, and Map restores the selection.

const EMPTY_EVENTS = { warps: [], coords: [], bgs: [], objects: [], sceneScripts: [], callbacks: [], objectConsts: [] };
const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => body } as Response);

const GBA_MAP = {
  map: {
    id: "MAP_PALLET_TOWN", name: "PalletTown", layout: "LAYOUT_PALLET_TOWN",
    music: "MUS_DUMMY", regionMapSection: "MAPSEC_NONE", mapType: "MAP_TYPE_TOWN", weather: "WEATHER_NONE",
    connections: [], objectEvents: [], warpEvents: [], coordEvents: [], bgEvents: [],
  },
  layout: {
    id: "LAYOUT_PALLET_TOWN", name: "PalletTown_Layout", width: 2, height: 2, borderWidth: 1, borderHeight: 1,
    primaryTileset: "gTileset_General", secondaryTileset: "gTileset_Petalburg",
    borderFilepath: "data/layouts/PalletTown/border.bin", blockdataFilepath: "data/layouts/PalletTown/map.bin",
  },
  split: { version: "emerald", tiles: 512, metatiles: 512, pals: 6 },
  blocks: [0x10, 0x11, 0x12, 0x13].map((metatileId) => ({ metatileId, collision: 0, elevation: 3, behavior: 0 })),
  primaryCount: 4,
  secondaryCount: 2,
};
const GBC_MAP = {
  family: "gbc",
  map: {
    name: "OlivineCity", constName: "OLIVINECITY", group: 1, number: 1, width: 2, height: 1, blkPath: "maps/OlivineCity.blk",
    tileset: "TILESET_OLIVINE", environment: "E", landmark: "L", music: "M", phoneFlag: "0", palette: "P",
    fishGroup: "0", border: 3, connectionFlags: "0", connections: [],
  },
  layout: { blkPath: "maps/OlivineCity.blk", width: 2, height: 1 },
  blocks: [{ metatileId: 0 }, { metatileId: 1 }],
  metatileCount: 2,
  tileset: { constName: "TILESET_OLIVINE", name: "TilesetOlivine" },
  collision: [{ tl: 0, tr: 0, bl: 0, br: 0 }, { tl: 7, tr: 7, bl: 7, br: 7 }],
  collisionInfo: { "0": { name: "COLL_FLOOR", category: "land", talk: false } },
  events: EMPTY_EVENTS, defects: [], incomplete: [], paddingWidth: 3,
};

const FAMILIES: { name: string; adapter: EngineAdapter; map: string }[] = [
  { name: "GBA", adapter: gbaAdapter, map: "PalletTown" },
  { name: "GBC", adapter: gbcAdapter, map: "OlivineCity" },
];

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function stubFetch(map: string) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/groups") return ok({ groupOrder: ["Maps"], groups: { Maps: [map] } });
    if (url === "/api/world") return ok({ family: "gbc", blockPx: 32, placements: {}, components: [], conflicts: [], sidecar: { dungeonAutoLayout: true } });
    if (url.startsWith("/api/map/")) return ok(map === "PalletTown" ? { ...GBA_MAP, map: { ...GBA_MAP.map, name: url.split("/").pop() } } : GBC_MAP);
    if (url.endsWith("/session")) return ok({ blocks: [], border: [], map: null, events: null, isDirty: false, canUndo: false, canRedo: false });
    if (url.startsWith("/api/edit/")) return ok({ blocks: GBA_MAP.blocks, map: GBA_MAP.map, events: EMPTY_EVENTS, isDirty: false, canUndo: false, canRedo: false });
    if (url.startsWith("/api/defects/")) return ok({ defects: [], incomplete: [] });
    throw new Error(`unexpected fetch ${url}`);
  }));
}

describe.each(FAMILIES)("Town map mode ($name)", ({ adapter, map }) => {
  it("shows the empty view, hides the tree and returns to the selected map", async () => {
    stubFetch(map);
    render(<FamilyApp adapter={adapter} />);
    fireEvent.click(await screen.findByRole("button", { name: map }));
    await waitFor(() => expect(document.querySelector(".app__status")?.textContent).toBe(map));

    const tab = screen.getByRole("button", { name: "Town map" });
    expect(tab.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(tab);

    expect(tab.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Town map: nothing to show yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: map })).toBeNull();
    expect(screen.queryByText("Select or create a dungeon")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Map" }));
    expect(screen.getByRole("button", { name: map })).toBeTruthy();
    expect(document.querySelector(".app__status")?.textContent).toBe(map);
    expect(screen.queryByText("Town map: nothing to show yet.")).toBeNull();
  });
});
