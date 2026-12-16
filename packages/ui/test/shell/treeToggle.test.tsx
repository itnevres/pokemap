import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { FamilyApp } from "../../src/shell/FamilyApp.js";
import { gbaAdapter } from "../../src/gba/adapter.js";

// L1: below 1,032 px the map tree leaves the flex row and becomes a drawer opened from the header toggle.
// These tests cover the state contract only (aria-expanded, the --open class, Escape, choosing a map); the
// breakpoint itself is covered in styles.test.ts.

const LAYOUT = {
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
  blocks: [
    { metatileId: 0x10, collision: 0, elevation: 3, behavior: 0 },
    { metatileId: 0x11, collision: 0, elevation: 3, behavior: 0 },
    { metatileId: 0x12, collision: 0, elevation: 3, behavior: 0 },
    { metatileId: 0x13, collision: 0, elevation: 3, behavior: 0 },
  ],
  primaryCount: 4,
  secondaryCount: 2,
};
const EMPTY_EVENTS = { warps: [], coords: [], bgs: [], objects: [], sceneScripts: [], callbacks: [], objectConsts: [] };
const NAMES = ["PalletTown", "Route1"];

const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => body } as Response);

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function setup() {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/groups") return ok({ groupOrder: ["Maps"], groups: { Maps: NAMES } });
    if (url.startsWith("/api/map/")) return ok({ ...LAYOUT, map: { ...LAYOUT.map, name: url.split("/").pop() } });
    if (url.endsWith("/session")) return ok({ blocks: [], border: [], map: null, events: null, isDirty: false, canUndo: false, canRedo: false });
    if (url.startsWith("/api/edit/")) return ok({ blocks: LAYOUT.blocks, map: LAYOUT.map, events: EMPTY_EVENTS, isDirty: false, canUndo: false, canRedo: false });
    if (url.startsWith("/api/defects/")) return ok({ defects: [], incomplete: [] });
    throw new Error(`unexpected fetch ${url}`);
  }));
  render(<FamilyApp adapter={gbaAdapter} />);
  await screen.findByRole("button", { name: NAMES[0]! });
}

const toggle = () => screen.getByRole("button", { name: "Toggle map tree" });
const aside = () => document.getElementById("app-sidebar")!;

describe("tree toggle (L1)", () => {
  it("starts closed: aria-expanded=false and no --open class", async () => {
    await setup();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(toggle().getAttribute("aria-controls")).toBe("app-sidebar");
    expect(aside().className).toBe("app__sidebar");
  });

  it("click opens the drawer; a second click closes it", async () => {
    await setup();
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(aside().className).toBe("app__sidebar app__sidebar--open");
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(aside().className).toBe("app__sidebar");
  });

  it("Escape closes an open drawer", async () => {
    await setup();
    fireEvent.click(toggle());
    expect(aside().className).toContain("app__sidebar--open");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(aside().className).toBe("app__sidebar");
  });

  it("choosing a map in the tree closes the drawer", async () => {
    await setup();
    fireEvent.click(toggle());
    expect(aside().className).toContain("app__sidebar--open");
    fireEvent.click(screen.getByRole("button", { name: NAMES[0]! }));
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(aside().className).toBe("app__sidebar");
  });

  it("Escape while closed does nothing and is not claimed", async () => {
    await setup();
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => { document.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(false);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(aside().className).toBe("app__sidebar");
  });

  it("an Escape another handler already claimed leaves the drawer open", async () => {
    await setup();
    fireEvent.click(toggle());
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    event.preventDefault();
    act(() => { document.dispatchEvent(event); });
    expect(aside().className).toContain("app__sidebar--open");
  });
});
