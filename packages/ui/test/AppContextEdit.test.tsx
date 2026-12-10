import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act, within } from "@testing-library/react";
import { FamilyApp } from "../src/shell/FamilyApp.js";
import { gbaAdapter } from "../src/gba/adapter.js";
import { fitWithBand } from "../src/encounters/fit.js";
import { restoreViewport, stubViewport } from "./viewport.js";

// Plan 6c E4: GBA in-context editing at the App level -- the World view's double-click enters it, the editing chrome
// appears around the SAME world canvas, exits go through the dirty guard, and a save refreshes only that map's tile.
// Fixture/mocks follow AppWorldContextMenu.test.tsx (each App test file keeps its own).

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
const ROUTE1 = { ...LAYOUT, map: { ...LAYOUT.map, id: "MAP_ROUTE1", name: "Route1" } };
const GROUPS = { groupOrder: ["Kanto"], groups: { Kanto: ["PalletTown", "Route1"] } };
// P12-4e: 21x10 bounds in 400x100 fit at z10, pan(95,0); Route1 projects to [205,305)x[0,100).
const WORLD = {
  placements: {
    PalletTown: { map: "PalletTown", x: 0, y: 0, width: 10, height: 10, component: 0 },
    Route1: { map: "Route1", x: 11, y: 0, width: 10, height: 10, component: 1 },
  },
  components: [
    { index: 0, maps: ["PalletTown"], bounds: { x: 0, y: 0, width: 10, height: 10 } },
    { index: 1, maps: ["Route1"], bounds: { x: 11, y: 0, width: 10, height: 10 } },
  ],
  conflicts: [], verticalLinks: [], sidecar: { dungeonAutoLayout: true },
};

const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) } as Response);

function makeFetchMock() {
  return vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (url === "/api/groups") return ok(GROUPS);
    if (url === "/api/map/PalletTown") return ok(LAYOUT);
    if (url === "/api/map/Route1") return ok(ROUTE1);
    if (url === "/api/world") return ok(WORLD);
    if (url.startsWith("/api/edit/PalletTown/paint/") && method === "POST") return ok({ blocks: LAYOUT.blocks, border: [], isDirty: true, canUndo: true, canRedo: false });
    if (url === "/api/edit/PalletTown/plan") return ok({ changes: [{ path: "data/maps/PalletTown/map.json", kind: "json", summary: "map.bin: 1 block changed" }], refusals: [] });
    if (url === "/api/edit/PalletTown/commit" && method === "POST") return ok({ changes: [], refusals: [] });
    if (url === "/api/coverage") {
      return ok({ mapsWithEncounters: 0, encounterTables: 0, mapsWithoutEncounters: [], levelByMap: [], unusedSpecies: [],
        byMethod: { land_mons: 0, water_mons: 0, rock_smash_mons: 0, fishing_mons: 0 } });
    }
    if (url === "/api/species") return ok([]);
    if (url.startsWith("/api/warps/")) return ok({ warps: [] });
    if (url.startsWith("/api/encounters/")) return ok({ methods: [] });
    if (url.startsWith("/api/defects/")) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ defects: [], incomplete: [] }) } as Response);
    return Promise.reject(new Error(`unexpected fetch ${url}`));
  });
}

class FakeImage {
  static instances: FakeImage[] = [];
  src = "";
  onload: (() => void) | null = null;
  constructor() { FakeImage.instances.push(this); }
}

beforeEach(() => {
  FakeImage.instances = [];
  vi.stubGlobal("Image", FakeImage);
  stubViewport(400, 100);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  restoreViewport();
});

const RECT = { left: 0, top: 0, right: 400, bottom: 100, width: 400, height: 100, x: 0, y: 0, toJSON() {} };
const worldCanvas = () => document.querySelector("canvas.world-canvas__stage") as HTMLCanvasElement | null;

async function enterWorld() {
  fireEvent.click(screen.getByRole("button", { name: "World" }));
  await waitFor(() => expect(worldCanvas()).toBeTruthy());
  const canvas = worldCanvas()!;
  canvas.getBoundingClientRect = () => RECT;
  await waitFor(() => expect(document.querySelector(".world-canvas__zoom-readout")).toBeTruthy());
  await waitFor(() => expect(screen.queryByText(/Loading world/)).toBeNull());
  return canvas;
}

async function startApp(fetchMock = makeFetchMock()) {
  vi.stubGlobal("fetch", fetchMock);
  render(<FamilyApp adapter={gbaAdapter} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Route1" })).toBeTruthy());
  return fetchMock;
}

/** Route1 centre after fit: (95+16*10,5*10)=(255,50). */
const dblClickRoute1 = (canvas: HTMLCanvasElement) => fireEvent.doubleClick(canvas, { clientX: 255, clientY: 50 });
const contextOverlay = () => document.querySelector(".world-canvas__context");
const chrome = () => document.querySelector(".toolbar");

describe("App -- in-context editing (Plan 6c E4)", () => {
  it("double-clicking a map in World shows the editing chrome around the SAME world canvas, with no /api/world refetch", async () => {
    const fetchMock = await startApp();
    const canvas = await enterWorld();
    const worldFetches = () => fetchMock.mock.calls.filter(([url]) => url === "/api/world").length;
    const baseline = worldFetches(); // the canvas and the visibility hook each load it once
    expect(baseline).toBeGreaterThan(0);
    expect(chrome()).toBeNull();
    expect(document.querySelector(".event-inspector")).toBeNull();
    const body = document.querySelector(".app__map-editing-body");

    dblClickRoute1(canvas);

    await waitFor(() => expect(chrome()).not.toBeNull());
    expect(document.querySelector(".event-inspector")).not.toBeNull();
    expect(worldCanvas()).toBe(canvas); // same DOM node: the world canvas was not remounted
    expect(document.querySelector(".app__map-editing-body")).toBe(body);
    expect(worldFetches()).toBe(baseline);
    expect(contextOverlay()).not.toBeNull();
    expect(document.querySelector(".world-canvas__context-bar")!.textContent).toContain("Route1");
    expect(document.querySelector('.map-tree__map[aria-current="true"]')?.textContent).toContain("Route1");
    expect(screen.getByRole("button", { name: "World" }).getAttribute("aria-pressed")).toBe("true");
    // The map's layout loads, then the overlay hosts a chromeless MapCanvas: no map toolbar, no status strip.
    await waitFor(() => expect(contextOverlay()!.querySelector("section.map-canvas.map-canvas--chromeless canvas.map-canvas__stage")).not.toBeNull());
    expect(contextOverlay()!.querySelector(".map-canvas__toolbar")).toBeNull();
    expect(contextOverlay()!.querySelector(".map-canvas__status")).toBeNull();
  });

  it("in context, GBA editing gets the rail (palette + inspector) around the SAME world canvas, with no /api/world refetch (Plan 9 D4)", async () => {
    const fetchMock = await startApp();
    const canvas = await enterWorld();
    const worldFetches = () => fetchMock.mock.calls.filter(([url]) => url === "/api/world").length;
    const baseline = worldFetches(); // the canvas and the visibility hook each load it once
    expect(baseline).toBeGreaterThan(0);
    expect(chrome()).toBeNull();
    expect(document.querySelector(".event-inspector")).toBeNull();
    const body = document.querySelector(".app__map-editing-body");

    dblClickRoute1(canvas);

    await waitFor(() => expect(chrome()).not.toBeNull());
    const rail = document.querySelector(".edit-rail")!;
    expect(rail).toBeTruthy();
    expect(rail.querySelector(".metatile-palette")).toBeTruthy();
    expect(rail.querySelector(".event-inspector")).toBeTruthy();
    expect(document.querySelector(".app__metatile-strip")).toBeNull();
    expect(document.querySelector(".event-inspector")).not.toBeNull();
    expect(worldCanvas()).toBe(canvas); // same DOM node: the world canvas was not remounted
    expect(document.querySelector(".app__map-editing-body")).toBe(body);
    expect(worldFetches()).toBe(baseline);
    expect(contextOverlay()).not.toBeNull();
    expect(document.querySelector(".world-canvas__context-bar")!.textContent).toContain("Route1");
    expect(document.querySelector('.map-tree__map[aria-current="true"]')?.textContent).toContain("Route1");
    expect(screen.getByRole("button", { name: "World" }).getAttribute("aria-pressed")).toBe("true");
    // The map's layout loads, then the overlay hosts a chromeless MapCanvas: no map toolbar, no status strip.
    await waitFor(() => expect(contextOverlay()!.querySelector("section.map-canvas.map-canvas--chromeless canvas.map-canvas__stage")).not.toBeNull());
    expect(contextOverlay()!.querySelector(".map-canvas__toolbar")).toBeNull();
    expect(contextOverlay()!.querySelector(".map-canvas__status")).toBeNull();
  });

  it("Done on a clean session removes the chrome and the overlay; World stays", async () => {
    await startApp();
    const canvas = await enterWorld();
    dblClickRoute1(canvas);
    await waitFor(() => expect(chrome()).not.toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Done editing Route1" }));

    await waitFor(() => expect(chrome()).toBeNull());
    expect(document.querySelector(".event-inspector")).toBeNull();
    expect(contextOverlay()).toBeNull();
    expect(worldCanvas()).toBe(canvas);
    expect(screen.getByRole("button", { name: "World" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("Escape on a clean session leaves context too", async () => {
    await startApp();
    const canvas = await enterWorld();
    dblClickRoute1(canvas);
    await waitFor(() => expect(chrome()).not.toBeNull());
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(contextOverlay()).toBeNull());
    expect(chrome()).toBeNull();
  });

  describe("with a dirty session", () => {
    /** Enters context on Route1 and paints through the Collision tool, which dirties the (mocked) session. */
    async function dirtyRoute1() {
      const fetchMock = makeFetchMock();
      // Route1's paint routes, like PalletTown's.
      const base = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation((url: string, init?: RequestInit) =>
        url.startsWith("/api/edit/Route1/paint/") ? ok({ blocks: ROUTE1.blocks, border: [], isDirty: true, canUndo: true, canRedo: false })
          : url === "/api/edit/Route1/plan" ? ok({ changes: [{ path: "data/maps/Route1/map.json", kind: "json", summary: "map.bin: 1 block changed" }], refusals: [] })
          : url === "/api/edit/Route1/commit" && init?.method === "POST" ? ok({ changes: [], refusals: [] })
          : base(url, init));
      await startApp(fetchMock);
      const canvas = await enterWorld();
      dblClickRoute1(canvas);
      await screen.findByRole("button", { name: "Collision tool" });
      fireEvent.click(screen.getByRole("button", { name: "Collision tool" }));
      await waitFor(() => expect(document.querySelector("canvas.map-canvas__stage")).not.toBeNull());
      const paintCanvas = document.querySelector("canvas.map-canvas__stage")!;
      // World fixture is 10x10; the 2x2 map's first cell projects from pointer (255,50) at native zoom.
      const point = { clientX: 255 - 5 * 16 + 8, clientY: 50 - 5 * 16 + 8, button: 0 };
      await act(async () => {
        fireEvent.mouseDown(paintCanvas, point);
        fireEvent.mouseUp(paintCanvas, point);
      });
      await waitFor(() => expect(screen.getByTestId("dirty-indicator")).toBeTruthy());
      return { canvas, fetchMock };
    }

    it("Escape opens the SaveDialog and stays in context; Escape inside the dialog cancels only the dialog", async () => {
      await dirtyRoute1();
      fireEvent.keyDown(document.body, { key: "Escape" });
      const dialog = await screen.findByRole("dialog", { name: "Save changes" });
      expect(contextOverlay()).not.toBeNull();
      expect(chrome()).not.toBeNull();

      fireEvent.keyDown(within(dialog).getByRole("button", { name: "Cancel" }), { key: "Escape" });
      expect(screen.queryByRole("dialog", { name: "Save changes" })).toBeNull();
      expect(contextOverlay()).not.toBeNull(); // not reopened by the same Escape reaching the window listener
    });

    it("Done opens the SaveDialog and stays in context", async () => {
      await dirtyRoute1();
      fireEvent.click(screen.getByRole("button", { name: "Done editing Route1" }));
      expect(await screen.findByRole("dialog", { name: "Save changes" })).toBeTruthy();
      expect(contextOverlay()).not.toBeNull();
    });

    it("a committed save refreshes exactly that map's world tile, as ?v=1", async () => {
      await dirtyRoute1();
      await waitFor(() => expect(FakeImage.instances.map((i) => i.src).sort()).toEqual(["/api/render/PalletTown.png", "/api/render/Route1.png"]));
      const before = FakeImage.instances.length;

      fireEvent.click(screen.getByRole("button", { name: "Done editing Route1" }));
      const dialog = await screen.findByRole("dialog", { name: "Save changes" });
      await waitFor(() => expect((within(dialog).getByRole("button", { name: "Save Changes" }) as HTMLButtonElement).disabled).toBe(false));
      await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Save Changes" })); });

      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Save changes" })).toBeNull());
      await waitFor(() => expect(FakeImage.instances.length).toBe(before + 1));
      expect(FakeImage.instances.at(-1)!.src).toBe("/api/render/Route1.png?v=1");
      expect(screen.queryByTestId("dirty-indicator")).toBeNull(); // markClean ran (existing flow)
      expect(contextOverlay()).not.toBeNull(); // saved, still in context until Done
    });
  });

  it("a mode switch leaves context without a prompt; coming back to World starts without it", async () => {
    await startApp();
    const canvas = await enterWorld();
    dblClickRoute1(canvas);
    await waitFor(() => expect(chrome()).not.toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Map" }));
    expect(contextOverlay()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "World" }));
    await waitFor(() => expect(worldCanvas()).toBeTruthy());
    expect(contextOverlay()).toBeNull();
    expect(document.querySelector(".world-canvas__context-bar")).toBeNull();
    expect(chrome()).toBeNull();
  });

  it("a tree click on the map being edited also leaves context (the jump it requests would move the world under the overlay)", async () => {
    await startApp();
    const canvas = await enterWorld();
    dblClickRoute1(canvas);
    await waitFor(() => expect(chrome()).not.toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Route1" }));

    await waitFor(() => expect(contextOverlay()).toBeNull());
    expect(chrome()).toBeNull();
  });

  it("a tree click on another map leaves context (no remount of the chrome, no overlay) and selects that map", async () => {
    await startApp();
    const canvas = await enterWorld();
    dblClickRoute1(canvas);
    await waitFor(() => expect(chrome()).not.toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "PalletTown" }));

    await waitFor(() => expect(contextOverlay()).toBeNull());
    expect(chrome()).toBeNull();
    expect(document.querySelector('.map-tree__map[aria-current="true"]')?.textContent).toContain("PalletTown");
    expect(worldCanvas()).toBe(canvas);
  });

  it("a double-click on another map with a dirty session and a cancelled switch prompt does not enter context", async () => {
    await startApp();
    fireEvent.click(screen.getByRole("button", { name: "PalletTown" }));
    await screen.findByRole("button", { name: "Collision tool" });
    fireEvent.click(screen.getByRole("button", { name: "Collision tool" }));
    const paintCanvas = document.querySelector("canvas.map-canvas__stage")!;
    const px = paintCanvas.closest(".map-canvas--chromeless") ? 200 : 24;
    const py = paintCanvas.closest(".map-canvas--chromeless") ? 50 : 24;
    await act(async () => {
      fireEvent.mouseDown(paintCanvas, { clientX: px, clientY: py, button: 0 });
      fireEvent.mouseUp(paintCanvas, { clientX: px, clientY: py, button: 0 });
    });
    await waitFor(() => expect(screen.getByTestId("dirty-indicator")).toBeTruthy());
    // The overlay must never mount, not even for a frame that a later effect then cleans up.
    let overlaysMounted = 0;
    const observer = new MutationObserver((records) => {
      for (const r of records) r.addedNodes.forEach((n) => { if (n instanceof Element && (n.matches(".world-canvas__context") || n.querySelector(".world-canvas__context"))) overlaysMounted++; });
    });
    observer.observe(document.body, { childList: true, subtree: true });

    const canvas = await enterWorld(); // entering World with PalletTown selected jumps to it
    await waitFor(() => expect(document.querySelector(".world-canvas__jump-highlight")).toBeTruthy());
    const highlight = document.querySelector(".world-canvas__jump-highlight") as HTMLElement;
    const tile = parseFloat(highlight.style.width) / 10; // PalletTown is 10 tiles wide
    // Route1 starts 11 tiles right of PalletTown's left edge: its centre is 16 tiles right, 5 below the top.
    fireEvent.doubleClick(canvas, { clientX: parseFloat(highlight.style.left) + 16 * tile, clientY: parseFloat(highlight.style.top) + 5 * tile });

    await act(async () => { await Promise.resolve(); }); // let the observer deliver
    observer.disconnect();
    expect(screen.getByRole("dialog", { name: "Unsaved changes" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(overlaysMounted).toBe(0);
    expect(contextOverlay()).toBeNull();
    expect(chrome()).toBeNull();
    expect(document.querySelector('.map-tree__map[aria-current="true"]')?.textContent).toContain("PalletTown");
    expect(screen.getByRole("button", { name: "World" }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("App -- in-context editing, fix round (Plan 6c E4)", () => {
  it("a pencil click on a cell of the overlay canvas goes through the edit session: paint/begin, paint/apply (pencil), paint/end, in order", async () => {
    const session = { blocks: ROUTE1.blocks, border: [], map: ROUTE1.map, isDirty: true, canUndo: true, canRedo: false };
    const fetchMock = makeFetchMock();
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url: string, init?: RequestInit) =>
      url.startsWith("/api/edit/Route1/paint/") && init?.method === "POST" ? ok(session) : base(url, init));
    await startApp(fetchMock);
    const canvas = await enterWorld();
    dblClickRoute1(canvas); // Fresh fit z10/pan95: Route1 centre is (255,50).
    await waitFor(() => expect(contextOverlay()!.querySelector("canvas.map-canvas__stage")).not.toBeNull());
    const stage = contextOverlay()!.querySelector("canvas.map-canvas__stage") as HTMLCanvasElement;

    fireEvent.click(screen.getByRole("button", { name: "Pencil" }));
    await waitFor(() => expect(screen.getByPlaceholderText(/search/i)).toBeTruthy());
    const picked = screen.getByRole("button", { name: /metatile 0x1\b/i }) as HTMLButtonElement;
    fireEvent.click(picked);
    await waitFor(() => expect(picked.getAttribute("aria-pressed")).toBe("true"));

    // Snap: Route1 centre(16,5)*16=(256,80), pointer(255,50) gives world pan(-1,-30).
    // Overlay pan=(11*16-1-16,-30-16)=(159,-46); with stage box(100,100), block(0,0) is x[275,291), y[70,86).
    stage.getBoundingClientRect = () => ({ left: 100, top: 100, right: 500, bottom: 200, width: 400, height: 100, x: 100, y: 100, toJSON() {} });
    fireEvent.mouseDown(stage, { clientX: 283, clientY: 78, button: 0 });
    fireEvent.mouseUp(stage, { clientX: 283, clientY: 78, button: 0 });

    const paintCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/edit/Route1/paint/"));
    await waitFor(() => expect(paintCalls().map(([url]) => url)).toEqual([
      "/api/edit/Route1/paint/begin", "/api/edit/Route1/paint/apply", "/api/edit/Route1/paint/end",
    ]));
    const apply = JSON.parse(String(paintCalls()[1]![1]!.body));
    expect(apply.tool).toBe("pencil");
    expect(apply.targets).toEqual([{ x: 0, y: 0 }]);
  });

  it("a selection change that nothing else clears leaves context (defence in depth: the overlay normally covers the canvas)", async () => {
    await startApp();
    const canvas = await enterWorld();
    // Wheel about (95,0), the fitted world origin: at z16 pan stays(95,0); PalletTown [95,255), Route1 [271,431).
    for (let i = 0; i < 20; i++) fireEvent.wheel(canvas, { clientX: 95, clientY: 0, deltaY: -100 });
    await waitFor(() => expect(document.querySelector(".world-canvas__zoom-readout")!.textContent).toBe("100%"));
    fireEvent.doubleClick(canvas, { clientX: 351, clientY: 80 }); // Route1 centre: 95+16*16=351; snap keeps pan95.
    await waitFor(() => expect(chrome()).not.toBeNull());
    expect(contextOverlay()).not.toBeNull();

    // A click that reaches the world canvas itself (not possible with a real pointer: the overlay covers it) on PalletTown.
    fireEvent.click(canvas, { clientX: 175, clientY: 80 }); // PalletTown centre: 95+5*16=175.

    await waitFor(() => expect(contextOverlay()).toBeNull());
    expect(chrome()).toBeNull();
    expect(document.querySelector('.map-tree__map[aria-current="true"]')?.textContent).toContain("PalletTown");
  });

  it("Fit is disabled while the context map loads (Plan 9 R5; mirrors GbcAppContext's pending-context test)", async () => {
    const fetchMock = makeFetchMock();
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => (url === "/api/map/Route1" ? new Promise<Response>(() => {}) : original(url, init)));
    await startApp(fetchMock);
    const canvas = await enterWorld();
    dblClickRoute1(canvas);
    await waitFor(() => expect(screen.getByRole("button", { name: "Done editing Route1" })).toBeTruthy());
    const readout = document.querySelector(".world-canvas__zoom-readout")!.textContent;
    expect((screen.getByRole("button", { name: "Fit" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document.body, { key: "f" });
    expect(document.querySelector(".world-canvas__zoom-readout")!.textContent).toBe(readout);
  });

  it("in-context Fit and F fit the map being edited, as Map view's Fit does (Plan 9 R5)", async () => {
    const draws = new Map<HTMLCanvasElement, unknown[][]>();
    const original = HTMLCanvasElement.prototype.getContext;
    // @ts-expect-error -- drawing-command stub, narrower than the real overloads
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string) {
      if (kind !== "2d") return null;
      const log = draws.get(this) ?? [];
      draws.set(this, log);
      return new Proxy({ imageSmoothingEnabled: true, drawImage: (...args: unknown[]) => { log.push(args); }, clearRect: vi.fn() } as Record<string, unknown>, {
        get: (t, k) => (k in t ? t[k as string] : (t[k as string] = vi.fn())),
      });
    };
    try {
      await startApp();
      const canvas = await enterWorld();
      dblClickRoute1(canvas);
      await waitFor(() => expect(contextOverlay()?.querySelector("canvas.map-canvas__stage")).toBeTruthy());
      const stage = contextOverlay()!.querySelector("canvas.map-canvas__stage") as HTMLCanvasElement;
      // Resize after entry so the existing world's hit-test helper still uses its original viewport.
      const viewport = 160;
      stubViewport(viewport);
      fireEvent(window, new Event("resize"));
      stage.getBoundingClientRect = () => ({ ...RECT, right: viewport, bottom: viewport, width: viewport, height: viewport });
      // ROUTE1's payload is 2x2 metatiles with one 16px border tile on each side (64x64).
      // Use the map payload, not WORLD's deliberately different 10x10 placement size.
      const { layout } = ROUTE1;
      const pw = (layout.width + 2 * layout.borderWidth) * 16;
      const ph = (layout.height + 2 * layout.borderHeight) * 16;
      const img = contextOverlay()!.querySelector("img.map-canvas__source-image") as HTMLImageElement;
      Object.defineProperties(img, {
        complete: { configurable: true, value: true },
        naturalWidth: { configurable: true, value: pw },
        naturalHeight: { configurable: true, value: ph },
      });
      fireEvent.load(img);
      const expected = fitWithBand({ pw, ph, vw: viewport, vh: viewport, levels: [1, 2, 4], bandNative: 0, side: "left" });
      expect(expected.zoom).toBeGreaterThan(1);
      const fittedReadout = `${expected.zoom * 100}%`;
      const readout = () => document.querySelector(".world-canvas__zoom-readout")!.textContent;
      const assertFit = async () => {
        await waitFor(() => {
          expect(readout()).toBe(fittedReadout);
          const draw = draws.get(stage)?.at(-1);
          expect(draw).toBeTruthy();
          expect(Math.abs(Number(draw![5]) - expected.pan.x)).toBeLessThanOrEqual(1);
          expect(Math.abs(Number(draw![6]) - expected.pan.y)).toBeLessThanOrEqual(1);
          expect(draw![7]).toBe(pw * expected.zoom);
          expect(draw![8]).toBe(ph * expected.zoom);
        });
      };

      // Entry snaps to 1x; two wheel ticks reach 4x, beyond the expected 2x fit.
      fireEvent.wheel(stage, { deltaY: -100, clientX: 50, clientY: 50 });
      fireEvent.wheel(stage, { deltaY: -100, clientX: 50, clientY: 50 });
      await waitFor(() => expect(readout()).toBe("400%"));
      fireEvent.keyDown(window, { key: "f" });
      await assertFit();

      fireEvent.wheel(stage, { deltaY: -100, clientX: 50, clientY: 50 });
      await waitFor(() => expect(readout()).not.toBe(fittedReadout));
      fireEvent.click(screen.getByRole("button", { name: "Fit" }));
      await assertFit();
    } finally {
      HTMLCanvasElement.prototype.getContext = original;
    }
  });
});
