import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent, screen, waitFor, act } from "@testing-library/react";
import { WorldCanvas, type WorldCanvasProps } from "../src/components/WorldCanvas.js";
import type { MapView } from "../src/components/mapView.js";

// Plan 6c E4: the GBA world canvas's in-context edit mode -- the "edit here" entry points, the overlay, the snap, the
// zoom clamp, the exits and the per-map tile refresh. Fixtures are this file's own (WorldCanvas.test.tsx keeps its own
// private). P12-4e: 23x10 bounds in 100x100 fit at z=100/23, pan(0,650/23).
// A projects to x[0,1000/23), y[650/23,1650/23); B to x[2000/23,100), y[650/23,950/23).

const VIEWPORT_SIZE = 100;
const WORLD = {
  placements: {
    A: { map: "A", x: 0, y: 0, width: 10, height: 10, component: 0 },
    B: { map: "B", x: 20, y: 0, width: 3, height: 3, component: 1 },
  },
  components: [
    { index: 0, maps: ["A"], bounds: { x: 0, y: 0, width: 10, height: 10 } },
    { index: 1, maps: ["B"], bounds: { x: 20, y: 0, width: 3, height: 3 } },
  ],
  conflicts: [], verticalLinks: [], sidecar: { version: 1, dungeonAutoLayout: true, manualPlacements: {}, view: { x: 0, y: 0, zoom: 1 } },
};
const B_LAYOUT = {
  map: { id: "MAP_B", name: "B", layout: "LAYOUT_B" },
  layout: { id: "LAYOUT_B", name: "B_Layout", width: 1, height: 1, borderWidth: 0, borderHeight: 0, primaryTileset: "t1", secondaryTileset: "t2" },
  split: { version: "hns", metatiles: 512, tiles: 512, pals: 12 },
  blocks: [{ metatileId: 0, collision: 0, elevation: 0, behavior: 0 }],
};

const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) } as Response);
function makeFetch(warps: Record<string, unknown[]> = {}) {
  return vi.fn((url: string) => {
    if (url.startsWith("/api/world")) return ok(WORLD);
    if (url === "/api/coverage") {
      return ok({ mapsWithEncounters: 0, encounterTables: 0, mapsWithoutEncounters: [], levelByMap: [], unusedSpecies: [],
        byMethod: { land_mons: 0, water_mons: 0, rock_smash_mons: 0, fishing_mons: 0 } });
    }
    if (url === "/api/species") return ok([]);
    if (url === "/api/map/B") return ok(B_LAYOUT);
    if (url.startsWith("/api/encounters/")) return ok({ mapName: url.slice(16), mapId: 1, methods: [] });
    const w = /^\/api\/warps\/(.+)$/.exec(url);
    if (w) return ok({ mapName: w[1], warps: warps[decodeURIComponent(w[1]!)] ?? [] });
    return Promise.reject(new Error(`unexpected fetch ${url}`));
  });
}

interface FakeCtx { imageSmoothingEnabled: boolean; drawImage: ReturnType<typeof vi.fn>; clearRect: ReturnType<typeof vi.fn>; [k: string]: unknown }
const ctxByCanvas = new Map<HTMLCanvasElement, FakeCtx>();
class FakeImage {
  static instances: FakeImage[] = [];
  src = "";
  onload: (() => void) | null = null;
  constructor() { FakeImage.instances.push(this); }
}
class FakeResizeObserver { observe() {} unobserve() {} disconnect() {} }
let originalGetContext: typeof HTMLCanvasElement.prototype.getContext;

beforeEach(() => {
  FakeImage.instances = [];
  vi.stubGlobal("Image", FakeImage);
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  originalGetContext = HTMLCanvasElement.prototype.getContext;
  // @ts-expect-error -- test stub, narrower than the real overload set
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string) {
    if (kind !== "2d") return null;
    let ctx = ctxByCanvas.get(this);
    if (!ctx) {
      ctx = new Proxy({ imageSmoothingEnabled: true, drawImage: vi.fn(), clearRect: vi.fn() } as FakeCtx, {
        get: (t, k) => (k in t ? t[k as string] : (t[k as string] = vi.fn())),
      });
      ctxByCanvas.set(this, ctx);
    }
    return ctx;
  };
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { value: VIEWPORT_SIZE, configurable: true });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { value: VIEWPORT_SIZE, configurable: true });
});
afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  ctxByCanvas.clear();
  vi.unstubAllGlobals();
});

const RECT = { left: 0, top: 0, right: VIEWPORT_SIZE, bottom: VIEWPORT_SIZE, width: VIEWPORT_SIZE, height: VIEWPORT_SIZE, x: 0, y: 0, toJSON() {} };

async function mount(props: WorldCanvasProps = {}, impl = makeFetch()) {
  vi.stubGlobal("fetch", impl);
  const utils = render(<WorldCanvas {...props} />);
  // Settle the load inside act, so the first fit and the in-context snap (both effects) have landed. The unfitted
  // paint calls clearRect too, so the wait below can return at zoom 1, where a press at a fitted point misses its map.
  await act(() => new Promise<void>((resolve) => { setTimeout(resolve, 0); }));
  await waitFor(() => expect(screen.queryByText(/Loading world/)).toBeNull());
  const canvas = utils.container.querySelector("canvas.world-canvas__stage") as HTMLCanvasElement;
  canvas.getBoundingClientRect = () => RECT;
  await waitFor(() => expect(ctxByCanvas.get(canvas)!.clearRect).toHaveBeenCalled());
  const rerenderWith = (next: WorldCanvasProps) => utils.rerender(<WorldCanvas {...next} />);
  return { ...utils, canvas, rerenderWith };
}

/** What the overlay hands the host's renderCanvas: the controlled MapCanvas view. */
function probe() {
  const views: MapView[] = [];
  const onViewChanges: Array<(v: MapView) => void> = [];
  const renderCanvas = (view: MapView, onViewChange: (v: MapView) => void) => {
    views.push(view);
    onViewChanges.push(onViewChange);
    return <div data-testid="ov-canvas" data-view={JSON.stringify(view)} />;
  };
  const current = () => JSON.parse(screen.getByTestId("ov-canvas").getAttribute("data-view")!) as MapView;
  return { renderCanvas, views, current, change: (v: MapView) => act(() => onViewChanges.at(-1)!(v)) };
}
const readout = (container: HTMLElement) => container.querySelector(".world-canvas__zoom-readout")!.textContent;
const lastDraw = (canvas: HTMLCanvasElement) => ctxByCanvas.get(canvas)!.drawImage.mock.calls.at(-1)!;

describe("WorldCanvas: onEditHere double-click (Plan 6c E4)", () => {
  it("a plain double-click on a map body calls onEditHere with that map; empty space does not", async () => {
    const onEditHere = vi.fn();
    const { canvas } = await mount({ onEditHere });
    fireEvent.doubleClick(canvas, { clientX: 95, clientY: 95 });
    expect(onEditHere).not.toHaveBeenCalled();
    // B's fitted screen rect is x[2000/23,100), y[650/23,950/23); (95,35) hits it.
    fireEvent.doubleClick(canvas, { clientX: 95, clientY: 35 });
    expect(onEditHere).toHaveBeenCalledTimes(1);
    expect(onEditHere).toHaveBeenCalledWith("B");
  });

  it("Ctrl, Meta and Shift double-clicks do not call it (Shift opens the map instead)", async () => {
    const onEditHere = vi.fn();
    const onOpenMap = vi.fn();
    const { canvas } = await mount({ onEditHere, onOpenMap });
    // B projects to x[86.96,100), y[28.26,41.30), so all three gestures target B at (95,35).
    fireEvent.doubleClick(canvas, { clientX: 95, clientY: 35, ctrlKey: true });
    fireEvent.doubleClick(canvas, { clientX: 95, clientY: 35, metaKey: true });
    fireEvent.doubleClick(canvas, { clientX: 95, clientY: 35, shiftKey: true });
    expect(onEditHere).not.toHaveBeenCalled();
    expect(onOpenMap).toHaveBeenCalledTimes(1);
    expect(onOpenMap).toHaveBeenCalledWith("B");
  });

  it("a double-click at the end of a drag does not call it", async () => {
    const onEditHere = vi.fn();
    const { canvas } = await mount({ onEditHere });
    fireEvent.mouseDown(canvas, { clientX: 90, clientY: 90, button: 0 });
    fireEvent.mouseMove(canvas, { clientX: 91, clientY: 91 });
    fireEvent.mouseUp(canvas);
    fireEvent.doubleClick(canvas, { clientX: 22, clientY: 2 });
    expect(onEditHere).not.toHaveBeenCalled();
  });

  it("without onEditHere a plain double-click does nothing", async () => {
    const { canvas } = await mount({ onOpenMap: vi.fn() });
    expect(() => fireEvent.doubleClick(canvas, { clientX: 21, clientY: 1 })).not.toThrow();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("warp marker double-click requests the shell popup without Edit here; elsewhere on the map body it edits", async () => {
    const onEditHere = vi.fn(), onOpenWarpDestination = vi.fn();
    const impl = makeFetch({ A: [{ x: 2, y: 3, elevation: 0, destMap: "MAP_B", destWarpId: "0", destMapName: "B" }] });
    const { canvas } = await mount({ onEditHere, onOpenWarpDestination }, impl);
    fireEvent.click(screen.getByRole("switch", { name: /warps/i }));
    // Pivot(0,50) fixes world(0,5); eight ticks reach z16, pan(0,-30), leaving A's warp at (32,18) visible.
    for (let i = 0; i < 8; i++) fireEvent.wheel(canvas, { clientX: 0, clientY: 50, deltaY: -100 });
    await waitFor(() => expect(canvas.parentElement!.querySelectorAll(".world-canvas__warp-marker").length).toBe(1));
    const marker = canvas.parentElement!.querySelector(".world-canvas__warp-marker") as HTMLElement;
    const mx = parseFloat(marker.style.left), my = parseFloat(marker.style.top);

    fireEvent.doubleClick(canvas, { clientX: mx + 3, clientY: my }); // inside A's body AND within the marker radius
    expect(onOpenWarpDestination).toHaveBeenCalledTimes(1);
    expect(onOpenWarpDestination).toHaveBeenCalledWith("B");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onEditHere).not.toHaveBeenCalled();

    fireEvent.doubleClick(canvas, { clientX: mx + 20, clientY: my }); // inside A's body, past the marker radius
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onEditHere).toHaveBeenCalledTimes(1);
    expect(onEditHere).toHaveBeenCalledWith("A");
  });

  it("the context menu's Edit here (right-click) calls onEditHere and snaps at the menu's open position", async () => {
    const onEditHere = vi.fn();
    const p = probe();
    const { canvas, rerenderWith } = await mount({ onOpenMap: vi.fn(), onEditHere });
    // B at fit x[86.96,100), y[28.26,41.30); (95,35) records the menu point.
    fireEvent.contextMenu(canvas, { clientX: 95, clientY: 35 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit here" }));
    expect(onEditHere).toHaveBeenCalledWith("B");
    rerenderWith({ onEditHere, context: { map: "B", origin: { x: 16, y: 16 }, renderCanvas: p.renderCanvas, onExitRequest: vi.fn() } });
    // B centre(21.5,1.5)*16=(344,24); pointer(95,35) gives world pan(-249,11).
    // MapCanvas pan=(20*16-249-16,11-16)=(55,-5).
    await waitFor(() => expect(p.current()).toEqual({ zoom: 1, pan: { x: 55, y: -5 } }));
  });

  it("the ContextMenu key's Edit here snaps at the selected map's screen centre", async () => {
    const onEditHere = vi.fn();
    const p = probe();
    const { canvas, rerenderWith } = await mount({ onOpenMap: vi.fn(), onEditHere });
    // B's fitted rect contains (95,35), so Ctrl+press selects it.
    fireEvent.mouseDown(canvas, { clientX: 95, clientY: 35, button: 0, ctrlKey: true });
    fireEvent.keyDown(canvas, { key: "ContextMenu" });
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit here" }));
    rerenderWith({ onEditHere, context: { map: "B", origin: { x: 16, y: 16 }, renderCanvas: p.renderCanvas, onExitRequest: vi.fn() } });
    // B's fitted centre is (21.5*100/23, 650/23+1.5*100/23)=(93.478,34.783).
    // Snap pan=round(93.478-344,34.783-24)=(-251,11); MapCanvas pan=(53,-5).
    await waitFor(() => expect(p.current()).toEqual({ zoom: 1, pan: { x: 53, y: -5 } }));
  });
});

describe("WorldCanvas: in-context overlay (Plan 6c E4)", () => {
  const ctx = (renderCanvas: ReturnType<typeof probe>["renderCanvas"], onExitRequest = vi.fn(), origin: { x: number; y: number } | null = { x: 16, y: 16 }) =>
    ({ map: "B", origin, renderCanvas, onExitRequest });

  it("renders no overlay without the context prop", async () => {
    const { container } = await mount({});
    expect(container.querySelector(".world-canvas__context")).toBeNull();
  });

  it("renders the overlay with the dim layer and the bar (map name, 1x/2x/4x, Done) inside the viewport box", async () => {
    const p = probe();
    const { container } = await mount({ context: ctx(p.renderCanvas) });
    const overlay = container.querySelector(".world-canvas__viewport > .world-canvas__context")!;
    expect(overlay).not.toBeNull();
    expect(overlay.querySelector(".world-canvas__context-dim")).not.toBeNull();
    const bar = overlay.querySelector(".world-canvas__context-bar")!;
    expect(bar.textContent).toContain("B");
    expect([...bar.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["1×", "2×", "4×", "Done"]);
    await waitFor(() => expect(screen.getByTestId("ov-canvas")).toBeTruthy());
  });

  it("with no layout yet (origin null) shows only the dim layer and the bar", async () => {
    const p = probe();
    const { container } = await mount({ context: ctx(p.renderCanvas, vi.fn(), null) });
    expect(container.querySelector(".world-canvas__context-dim")).not.toBeNull();
    expect(container.querySelector(".world-canvas__context-bar")).not.toBeNull();
    expect(screen.queryByTestId("ov-canvas")).toBeNull();
    expect(p.views).toHaveLength(0);
  });

  it("snaps the world view once, to the viewport centre when no pointer was recorded, and draws the map there", async () => {
    const p = probe();
    const { canvas } = await mount({ context: ctx(p.renderCanvas) });
    await waitFor(() => expect(screen.getByTestId("ov-canvas")).toBeTruthy());
    // zoom 1 -> snap 1x (16 px/tile). B centre (21.5, 1.5)*16 = (344, 24); pan = (50-344, 50-24) = (-294, 26).
    // MapCanvas view: pan = (20*16 - 294 - 16*1, 0 + 26 - 16*1) = (10, 10), zoom 1.
    expect(p.current()).toEqual({ zoom: 1, pan: { x: 10, y: 10 } });
    expect(p.views[0]).toEqual({ zoom: 1, pan: { x: 10, y: 10 } }); // the overlay canvas never rendered at the pre-snap (non-1/2/4) zoom
    // The world's own stage draws B at (320-294, 26) = (26, 26), 48x48 (3 tiles at 16 px).
    await waitFor(() => expect(FakeImage.instances.length).toBeGreaterThanOrEqual(1));
    act(() => { for (const img of FakeImage.instances) img.onload?.(); });
    await waitFor(() => expect(lastDraw(canvas).slice(1)).toEqual([26, 26, 48, 48]));
    expect(readout(document.body)).toBe("100%");
  });

  it("snaps at the recorded double-click pointer", async () => {
    const onEditHere = vi.fn();
    const p = probe();
    const { canvas, rerenderWith } = await mount({ onEditHere });
    // B at fit x[86.96,100), y[28.26,41.30); pointer(95,35) is inside.
    fireEvent.doubleClick(canvas, { clientX: 95, clientY: 35 });
    rerenderWith({ onEditHere, context: ctx(p.renderCanvas) });
    // Pointer(95,35)-B centre at native(344,24) gives pan(-249,11); MapCanvas pan=(320-249-16,11-16)=(55,-5).
    await waitFor(() => expect(p.current()).toEqual({ zoom: 1, pan: { x: 55, y: -5 } }));
  });

  it("an overlay view change moves the world in lock-step: zoom 16*z, pan from worldViewFromMapView", async () => {
    const p = probe();
    const { canvas, container } = await mount({ context: ctx(p.renderCanvas) });
    await waitFor(() => expect(screen.getByTestId("ov-canvas")).toBeTruthy());
    p.change({ zoom: 2, pan: { x: -100, y: 40 } });
    // zoom 32; pan = (-100 + 16*2 - 20*32, 40 + 16*2 - 0) = (-100 + 32 - 640, 72) = (-708, 72).
    // The controlled view comes back through mapViewFromWorld: (20*32 + -708 - 32, 0 + 72 - 32) = (-100, 40).
    await waitFor(() => expect(p.current()).toEqual({ zoom: 2, pan: { x: -100, y: 40 } }));
    expect(readout(container)).toBe("200%");
    await waitFor(() => expect(FakeImage.instances.length).toBeGreaterThanOrEqual(1));
    act(() => { for (const img of FakeImage.instances) img.onload?.(); });
    await waitFor(() => expect(lastDraw(canvas).slice(1)).toEqual([-68, 72, 96, 96])); // B at 20*32 - 708 = -68, 3 tiles of 32
  });

  it("the 1x/2x/4x buttons zoom about the overlay centre and report the zoom the overlay shows", async () => {
    const p = probe();
    await mount({ context: ctx(p.renderCanvas) });
    await waitFor(() => expect(screen.getByTestId("ov-canvas")).toBeTruthy());
    expect(screen.getByRole("button", { name: "1×" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "4×" }));
    // zoomAboutPivot({1,(10,10)}, 4, 50, 50): cx = (50-10)/1 = 40 -> 50 - 160 = -110, same for y.
    await waitFor(() => expect(p.current()).toEqual({ zoom: 4, pan: { x: -110, y: -110 } }));
    expect(screen.getByRole("button", { name: "4×" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "1×" }).getAttribute("aria-pressed")).toBe("false");
  });

  describe("zoom clamp", () => {
    it("a wheel-in at 64 px/tile (a 4x editing session's zoom) stays at 64; a wheel-out gives 64 / 1.2", async () => {
      const p = probe();
      const { canvas, container } = await mount({ context: ctx(p.renderCanvas) });
      await waitFor(() => expect(screen.getByTestId("ov-canvas")).toBeTruthy());
      p.change({ zoom: 4, pan: { x: 0, y: 0 } });
      await waitFor(() => expect(readout(container)).toBe("400%"));
      fireEvent.wheel(canvas, { clientX: 50, clientY: 50, deltaY: -100 });
      expect(readout(container)).toBe("400%"); // an upper bound of 16 would give 16 (100%), 64 * 1.2 uncapped 480%
      fireEvent.wheel(canvas, { clientX: 50, clientY: 50, deltaY: 100 });
      await waitFor(() => expect(readout(container)).toBe("333%")); // 64 / 1.2 = 53.33 -> 333%
    });

    it("the same holds after leaving context: the leftover 64 is not clamped down by a wheel-in", async () => {
      const p = probe();
      const { canvas, container, rerenderWith } = await mount({ context: ctx(p.renderCanvas) });
      await waitFor(() => expect(screen.getByTestId("ov-canvas")).toBeTruthy());
      p.change({ zoom: 4, pan: { x: 0, y: 0 } });
      await waitFor(() => expect(readout(container)).toBe("400%"));
      rerenderWith({});
      fireEvent.wheel(canvas, { clientX: 50, clientY: 50, deltaY: -100 });
      expect(readout(container)).toBe("400%");
    });

    it("and at 16 px/tile (100%) outside it", async () => {
      const { canvas, container } = await mount({});
      for (let i = 0; i < 40; i++) fireEvent.wheel(canvas, { clientX: 50, clientY: 50, deltaY: -100 });
      await waitFor(() => expect(readout(container)).toBe("100%"));
    });
  });

  describe("exit requests", () => {
    it("Done calls onExitRequest once", async () => {
      const onExitRequest = vi.fn();
      const p = probe();
      await mount({ context: ctx(p.renderCanvas, onExitRequest) });
      fireEvent.click(screen.getByRole("button", { name: "Done editing B" }));
      expect(onExitRequest).toHaveBeenCalledTimes(1);
    });

    it("Escape calls it once; an Escape another handler already prevented does not", async () => {
      const onExitRequest = vi.fn();
      const p = probe();
      // Registered before the mount, so (both are window capture listeners) it runs before the context listener.
      let preventing = false;
      const prevent = (e: KeyboardEvent) => { if (preventing) e.preventDefault(); };
      window.addEventListener("keydown", prevent, true);
      try {
        await mount({ context: ctx(p.renderCanvas, onExitRequest) });
        fireEvent.keyDown(window, { key: "Escape" });
        expect(onExitRequest).toHaveBeenCalledTimes(1);
        fireEvent.keyDown(window, { key: "Enter" });
        expect(onExitRequest).toHaveBeenCalledTimes(1);
        preventing = true;
        fireEvent.keyDown(window, { key: "Escape" });
        expect(onExitRequest).toHaveBeenCalledTimes(1);
      } finally {
        window.removeEventListener("keydown", prevent, true);
      }
    });

    it("Escape does nothing while a modal dialog is open (the GBA modals do not stop propagation)", async () => {
      const onExitRequest = vi.fn();
      const p = probe();
      await mount({ context: ctx(p.renderCanvas, onExitRequest) });
      const modal = document.createElement("div");
      modal.setAttribute("aria-modal", "true");
      document.body.appendChild(modal);
      fireEvent.keyDown(modal, { key: "Escape" });
      modal.remove();
      expect(onExitRequest).not.toHaveBeenCalled();
    });

    it("Escape that closes an open context menu does not also request an exit, whichever listener runs first", async () => {
      const onExitRequest = vi.fn();
      const p = probe();
      const { canvas } = await mount({ onOpenMap: vi.fn(), context: ctx(p.renderCanvas, onExitRequest) });
      fireEvent.contextMenu(canvas, { clientX: 50, clientY: 50 }); // B is snapped to [26,74)^2
      expect(screen.getByRole("menu")).toBeTruthy();
      expect(fireEvent.keyDown(document.activeElement!, { key: "Escape" })).toBe(false); // the menu prevents the default so other Escape handlers skip it
      expect(screen.queryByRole("menu")).toBeNull();
      expect(onExitRequest).not.toHaveBeenCalled();
      fireEvent.keyDown(window, { key: "Escape" }); // the menu is gone: now it counts
      expect(onExitRequest).toHaveBeenCalledTimes(1);
    });

    it("Escape on an open map context menu on the overlay does not also request an exit (F1)", async () => {
      const onExitRequest = vi.fn();
      // The harness's overlay canvas is a probe, so the map menu is this double: no Escape listener of its own,
      // so only the world's capture-phase exit listener sees the key.
      const renderCanvas = () => <div className="world-context-menu" role="menu"><button role="menuitem">Edit block</button></div>;
      const { container } = await mount({ context: ctx(renderCanvas, onExitRequest) });
      await waitFor(() => expect(container.querySelector(".world-context-menu")).not.toBeNull());
      fireEvent.keyDown(screen.getByRole("menuitem", { name: "Edit block" }), { key: "Escape" });
      expect(onExitRequest).not.toHaveBeenCalled();
    });

    it("the Escape listener lives only while in context", async () => {
      const onExitRequest = vi.fn();
      const p = probe();
      const { rerenderWith } = await mount({ context: ctx(p.renderCanvas, onExitRequest) });
      rerenderWith({});
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onExitRequest).not.toHaveBeenCalled();
    });

    it("a double-click on the overlay outside the map rect calls it; inside the rect or on the bar does not", async () => {
      const onExitRequest = vi.fn();
      const p = probe();
      const { container } = await mount({ context: ctx(p.renderCanvas, onExitRequest) });
      await waitFor(() => expect(screen.getByTestId("ov-canvas")).toBeTruthy());
      const overlay = container.querySelector(".world-canvas__context") as HTMLElement;
      overlay.getBoundingClientRect = () => RECT;
      // Snapped at the viewport centre: B's rect is [26, 74)^2 (see the snap test above).
      fireEvent.doubleClick(screen.getByTestId("ov-canvas"), { clientX: 50, clientY: 50 });
      fireEvent.doubleClick(screen.getByTestId("ov-canvas"), { clientX: 26, clientY: 26 }); // top-left edge: inside
      fireEvent.doubleClick(screen.getByRole("button", { name: "2×" }), { clientX: 5, clientY: 5 }); // on the bar
      expect(onExitRequest).not.toHaveBeenCalled();
      fireEvent.doubleClick(screen.getByTestId("ov-canvas"), { clientX: 25, clientY: 50 });
      fireEvent.doubleClick(screen.getByTestId("ov-canvas"), { clientX: 50, clientY: 74 }); // bottom edge is exclusive
      expect(onExitRequest).toHaveBeenCalledTimes(2);
    });
  });
});

describe("WorldCanvas: tileVersions (Plan 6c E4)", () => {
  const srcs = () => FakeImage.instances.map((i) => i.src).sort();

  it("a bumped version re-requests exactly that map, as ?v=<n>, and nothing else", async () => {
    const { rerenderWith } = await mount({});
    await waitFor(() => expect(FakeImage.instances).toHaveLength(2));
    expect(srcs()).toEqual(["/api/render/A.png", "/api/render/B.png"]);

    rerenderWith({ tileVersions: { B: 1 } });
    await waitFor(() => expect(FakeImage.instances).toHaveLength(3));
    expect(FakeImage.instances[2]!.src).toBe("/api/render/B.png?v=1");

    rerenderWith({ tileVersions: { B: 1 } }); // equal content, new object: no request
    rerenderWith({ tileVersions: { B: 2 } });
    await waitFor(() => expect(FakeImage.instances).toHaveLength(4));
    expect(FakeImage.instances[3]!.src).toBe("/api/render/B.png?v=2");
    expect(FakeImage.instances.map((i) => i.src).filter((s) => s.includes("A.png"))).toEqual(["/api/render/A.png"]);
  });

  it("every load of a versioned map keeps its ?v, including the first one after mount", async () => {
    await mount({ tileVersions: { B: 3 } });
    await waitFor(() => expect(FakeImage.instances).toHaveLength(2));
    expect(srcs()).toEqual(["/api/render/A.png", "/api/render/B.png?v=3"]);
  });
});

describe("WorldCanvas: in-context fix round (Plan 6c E4)", () => {
  const ctx = (renderCanvas: ReturnType<typeof probe>["renderCanvas"], onExitRequest = vi.fn(), origin: { x: number; y: number } | null = { x: 16, y: 16 }) =>
    ({ map: "B", origin, renderCanvas, onExitRequest });
  const boxAt = (top: number) => ({ ...RECT, top, y: top, bottom: top + VIEWPORT_SIZE });

  describe("Escape", () => {
    it("is judged before any bubble handler: a document listener that removes the modal on Escape (React's flush) does not let it through", async () => {
      const onExitRequest = vi.fn();
      const p = probe();
      await mount({ context: ctx(p.renderCanvas, onExitRequest) });
      const modal = document.createElement("div");
      modal.setAttribute("aria-modal", "true");
      document.body.appendChild(modal);
      const flush = (e: KeyboardEvent) => { if (e.key === "Escape") modal.remove(); };
      document.addEventListener("keydown", flush); // bubble: runs after capture, before a window bubble listener
      fireEvent.keyDown(modal, { key: "Escape" });
      document.removeEventListener("keydown", flush);
      expect(modal.isConnected).toBe(false);
      expect(onExitRequest).not.toHaveBeenCalled();
    });

    it.each(["input", "textarea", "select"])("from a <%s> does not request an exit", async (tag) => {
      const onExitRequest = vi.fn();
      const p = probe();
      await mount({ context: ctx(p.renderCanvas, onExitRequest) });
      const field = document.body.appendChild(document.createElement(tag));
      fireEvent.keyDown(field, { key: "Escape" });
      field.remove();
      expect(onExitRequest).not.toHaveBeenCalled();
    });

    it("from a contenteditable element does not request an exit; from a plain element it does", async () => {
      const onExitRequest = vi.fn();
      const p = probe();
      await mount({ context: ctx(p.renderCanvas, onExitRequest) });
      const editable = document.body.appendChild(document.createElement("div"));
      editable.setAttribute("contenteditable", "true");
      fireEvent.keyDown(editable, { key: "Escape" });
      editable.remove();
      expect(onExitRequest).not.toHaveBeenCalled();
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(onExitRequest).toHaveBeenCalledTimes(1);
    });
  });

  describe("snap uses the canvas box as it is when the layout (and so the chrome) arrives", () => {
    it("waits for context.origin, then converts the recorded client pointer with the shifted box", async () => {
      const onEditHere = vi.fn();
      const p = probe();
      const { canvas, container, rerenderWith } = await mount({ onEditHere });
      canvas.getBoundingClientRect = () => boxAt(58); // already shifted when the user double-clicks
      // B's fitted screen point (95,35) is client (95,93) after the box moves down 58px.
      fireEvent.doubleClick(canvas, { clientX: 95, clientY: 93 });
      expect(onEditHere).toHaveBeenCalledWith("B");

      rerenderWith({ onEditHere, context: ctx(p.renderCanvas, vi.fn(), null) }); // layout not loaded: no snap yet
      await act(async () => { await Promise.resolve(); });
      expect(p.views).toHaveLength(0);
      expect(readout(container)).toBe("27%"); // Initial z=100/23; round(z/16*100)=27% before snap.

      canvas.getBoundingClientRect = () => boxAt(116); // the chrome mounted and moved the canvas down again
      rerenderWith({ onEditHere, context: ctx(p.renderCanvas) });
      // Recorded client(95,93), shifted box top116 => pointer(95,-23); B native centre(344,24).
      // World pan(-249,-47) yields MapCanvas pan=(320-249-16,-47-16)=(55,-63).
      await waitFor(() => expect(p.current()).toEqual({ zoom: 1, pan: { x: 55, y: -63 } }));
    });

    it("the right-click menu's open point is recorded in client px too", async () => {
      const onEditHere = vi.fn();
      const p = probe();
      const { canvas, rerenderWith } = await mount({ onOpenMap: vi.fn(), onEditHere });
      canvas.getBoundingClientRect = () => boxAt(58);
      // Fitted B contains canvas(95,35), client(95,93) with box top58.
      fireEvent.contextMenu(canvas, { clientX: 95, clientY: 93 });
      fireEvent.click(screen.getByRole("menuitem", { name: "Edit here" }));
      canvas.getBoundingClientRect = () => boxAt(116);
      rerenderWith({ onEditHere, context: ctx(p.renderCanvas) });
      // At box top116, pointer(95,-23); pan=(95-344,-23-24)=(-249,-47); view=(55,-63).
      await waitFor(() => expect(p.current()).toEqual({ zoom: 1, pan: { x: 55, y: -63 } }));
    });

    it("the ContextMenu key's open point (the selected map's centre) is recorded in client px too", async () => {
      const onEditHere = vi.fn();
      const p = probe();
      const { canvas, rerenderWith } = await mount({ onOpenMap: vi.fn(), onEditHere });
      canvas.getBoundingClientRect = () => boxAt(58);
      // Ctrl+press at fitted B screen(95,35), client(95,93) with box top58, selects B.
      fireEvent.mouseDown(canvas, { clientX: 95, clientY: 93, button: 0, ctrlKey: true });
      fireEvent.keyDown(canvas, { key: "ContextMenu" }); // B centre: canvas(93.478,34.783), client y92.783.
      fireEvent.click(screen.getByRole("menuitem", { name: "Edit here" }));
      canvas.getBoundingClientRect = () => boxAt(116);
      rerenderWith({ onEditHere, context: ctx(p.renderCanvas) });
      // New box top116: pointer(93.478,-23.217); native centre(344,24) => rounded pan(-251,-47), view(53,-63).
      await waitFor(() => expect(p.current()).toEqual({ zoom: 1, pan: { x: 53, y: -63 } }));
    });

    it("a later entry does not reuse an earlier pointer: with none recorded the canvas centre is used", async () => {
      const onEditHere = vi.fn();
      const p = probe();
      const { canvas, rerenderWith } = await mount({ onEditHere });
      // B's fitted screen rect contains (95,35).
      fireEvent.doubleClick(canvas, { clientX: 95, clientY: 35 });
      rerenderWith({ onEditHere, context: ctx(p.renderCanvas) });
      // Pointer(95,35) gives snap pan(-249,11) and overlay pan(55,-5).
      await waitFor(() => expect(p.current()).toEqual({ zoom: 1, pan: { x: 55, y: -5 } }));
      rerenderWith({ onEditHere });
      rerenderWith({ onEditHere, context: ctx(p.renderCanvas) }); // entered some other way: nothing recorded
      // The world kept zoom 16 (snaps to 1x again); centre fallback (50, 50): pan (-294, 26); view (10, 10).
      await waitFor(() => expect(p.current()).toEqual({ zoom: 1, pan: { x: 10, y: 10 } }));
    });
  });

  it("re-entering at the leftover 4x zoom snaps to 4x (the zoom is not forced back to 1x)", async () => {
    const p = probe();
    const { rerenderWith } = await mount({ context: ctx(p.renderCanvas) });
    await waitFor(() => expect(screen.getByTestId("ov-canvas")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "4×" }));
    await waitFor(() => expect(p.current().zoom).toBe(4));
    rerenderWith({});
    expect(screen.queryByTestId("ov-canvas")).toBeNull();
    rerenderWith({ context: ctx(p.renderCanvas) });
    // snapContextZoom(64) = 4; centre fallback (50, 50): B centre (21.5, 1.5)*64 = (1376, 96) -> pan (-1326, -46);
    // view = (20*64 - 1326 - 16*4, -46 - 16*4) = (-110, -110).
    await waitFor(() => expect(screen.getByTestId("ov-canvas")).toBeTruthy());
    expect(p.current()).toEqual({ zoom: 4, pan: { x: -110, y: -110 } });
  });

  it("labels the bar and the Done button, and hides the dim layer from assistive tech", async () => {
    const p = probe();
    const { container } = await mount({ context: ctx(p.renderCanvas) });
    expect(screen.getByRole("group", { name: "Editing B in place" })).toBe(container.querySelector(".world-canvas__context-bar"));
    expect(screen.getByRole("button", { name: "Done editing B" })).toBeTruthy();
    expect(container.querySelector(".world-canvas__context-dim")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("leaving context returns focus to the world canvas; a canvas that never had a context does not take focus", async () => {
    const p = probe();
    const { canvas, rerenderWith } = await mount({ context: ctx(p.renderCanvas) });
    screen.getByRole("button", { name: "Done editing B" }).focus();
    rerenderWith({});
    expect(document.activeElement).toBe(canvas);
    const other = await mount({});
    expect(document.activeElement).not.toBe(other.canvas);
  });
});
