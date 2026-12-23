import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent, screen, waitFor, act } from "@testing-library/react";
import { WorldCanvas } from "../src/components/WorldCanvas.js";
import { computeFit, levelColorMap } from "../src/components/WorldCanvas.js";
import { UnplacedRail } from "../src/world/UnplacedRail.js";
import { conflictKey } from "@pokemap/core/world/conflictAcceptance";

/**
 * jsdom/testing-library's `fireEvent.drop(el, {clientX, clientY, ...})` does
 * not actually apply `clientX`/`clientY` to the resulting event in this
 * combination (confirmed by tracing WorldCanvas's own onDrop handler: they
 * came back `undefined`, producing NaN world coordinates) even though
 * `dataTransfer` comes through correctly via the same mechanism. MouseEvent's
 * own constructor DOES honour clientX/clientY reliably, so this builds a
 * plain MouseEvent for "drop" and grafts `dataTransfer` on as an own
 * property, then dispatches it through fireEvent's lower-level
 * `fireEvent(element, event)` form.
 */
function makeDropEvent(clientX: number, clientY: number, dataTransfer: unknown): Event {
  const ev = new MouseEvent("drop", { bubbles: true, cancelable: true, clientX, clientY });
  Object.defineProperty(ev, "dataTransfer", { value: dataTransfer });
  return ev;
}

// ---------------------------------------------------------------------------
// Fixture builder. Each test supplies just the placements/conflicts/links it
// needs; `components` defaults to one singleton component per placement
// (sufficient for most tests) and is overridden explicitly by the tests that
// care about the unplaced-vs-placed distinction (dungeon toggle, side rail,
// the component:-1 orphan cases).
// ---------------------------------------------------------------------------
interface RawPlacement {
  map: string;
  x: number;
  y: number;
  width: number;
  height: number;
  component: number;
  // Feature A's two wire fields (Task 1 / Task 3), optional here for the
  // same reason WorldCanvas's own WirePlacement has them optional -- most
  // fixtures in this file predate Feature A and never set them, and
  // `makeWorld`/the fetch mock must keep accepting those unchanged.
  mapType?: string;
  manual?: boolean;
}
interface RawComponent { index: number; maps: string[]; bounds: { x: number; y: number; width: number; height: number } }

function makeWorld(opts: {
  placements: Record<string, RawPlacement>;
  components?: RawComponent[];
  conflicts?: Array<{ map: string; viaA: { from: string; x: number; y: number }; viaB: { from: string; x: number; y: number } }>;
  verticalLinks?: Array<{ from: string; to: string; direction: "dive" | "emerge" }>;
  dungeonAutoLayout?: boolean;
}) {
  return {
    placements: opts.placements,
    components:
      opts.components ??
      Object.values(opts.placements).map((p, i) => ({
        index: i,
        maps: [p.map],
        bounds: { x: p.x, y: p.y, width: p.width, height: p.height },
      })),
    conflicts: (opts.conflicts ?? []).map((conflict) => ({ ...conflict, key: conflictKey(conflict), accepted: false })),
    verticalLinks: opts.verticalLinks ?? [],
    sidecar: { version: 1, dungeonAutoLayout: opts.dungeonAutoLayout ?? true, manualPlacements: {}, view: { x: 0, y: 0, zoom: 1 } },
  };
}

type WorldFixture = ReturnType<typeof makeWorld>;

/** Routes GET /api/world (and ?dungeons=) to the current fixture, and makes
 *  POST /api/world/placement actually mutate it -- so a test can prove a
 *  drag "survives a reload" by unmounting and re-rendering against the same
 *  mock, exactly as a real page reload would re-fetch from the real server
 *  after a real POST. */
function makeFetchMock(initial: WorldFixture) {
  let world: WorldFixture = JSON.parse(JSON.stringify(initial));
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const impl = vi.fn((url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url.startsWith("/api/world/placement")) {
      const body = JSON.parse(String(init?.body)) as { map: string; x: number; y: number };
      const existing = world.placements[body.map];
      world = { ...world, placements: { ...world.placements, [body.map]: {
        map: body.map, x: body.x, y: body.y,
        width: existing?.width ?? 0, height: existing?.height ?? 0, component: existing?.component ?? -1,
      } } };
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true }) } as Response);
    }
    if (url === "/api/world/conflicts/accept") {
      const body = JSON.parse(String(init?.body)) as { key: string; accepted: boolean };
      world = { ...world, conflicts: world.conflicts.map((conflict) =>
        conflict.key === body.key ? { ...conflict, accepted: body.accepted } : conflict) };
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ acceptedConflicts: world.conflicts.filter((conflict) => conflict.accepted).map((conflict) => conflict.key) }) } as Response);
    }
    if (url.startsWith("/api/world/dungeons")) {
      const body = JSON.parse(String(init?.body)) as { enabled: boolean };
      world = { ...world, sidecar: { ...world.sidecar, dungeonAutoLayout: body.enabled } };
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true }) } as Response);
    }
    if (url.startsWith("/api/world")) {
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(world) } as Response);
    }
    // Task 29: WorldCanvas now fetches /api/coverage unconditionally on
    // every mount (useCoverage). Left unhandled, the catch-all reject
    // below fired it on EVERY test in this file -- not just ones that
    // care about coverage -- populating coverageError and rendering a
    // second role="alert" element that collided with saveError's own
    // toast. Confirmed live: broke two unrelated dungeon/placement-POST
    // tests with "Found multiple elements with the role alert". A
    // minimal, well-shaped empty response is enough here -- no test in
    // this file exercises the lens panel's own numbers.
    if (url.startsWith("/api/coverage")) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({
          mapsWithEncounters: 0, encounterTables: 0, mapsWithoutEncounters: [],
          levelByMap: [], unusedSpecies: [],
          byMethod: { land_mons: 0, water_mons: 0, rock_smash_mons: 0, fishing_mons: 0 },
        }),
      } as Response);
    }
    // SpeciesSpotlight (mounted inside the toolbar) now fetches this
    // unconditionally on mount for its own type-ahead dropdown. Left
    // unhandled, this would fall through to the catch-all reject below on
    // every single test in this file -- harmless in practice (the
    // component swallows a failed /api/species fetch, see its own
    // `.catch(() => {})`), but it relies on that silent-catch behaviour
    // rather than this fixture actually answering the route, and no test
    // here exercises the dropdown itself so a tiny fixture is enough.
    if (url === "/api/species") {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(["SPECIES_MAGIKARP", "SPECIES_PIKACHU"]),
      } as Response);
    }
    // Plan 6c B3: the encounter fetch is now guarded and COUNTED -- an
    // unanswered route would render an "Encounter data unavailable" alert
    // (role="alert") in every test here, colliding with the saveError/coverage
    // alerts the tests below look up by role. Same precedent as the
    // /api/coverage route above; no test in this file reads its content
    // except the "encounter border" describe, which layers its own.
    if (url.startsWith("/api/encounters/")) {
      const name = decodeURIComponent(url.slice("/api/encounters/".length));
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ mapName: name, mapId: 1, methods: [] }) } as Response);
    }
    if (url.startsWith("/api/warps/")) {
      const name = decodeURIComponent(url.slice("/api/warps/".length));
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ mapName: name, warps: [] }),
      } as Response);
    }
    return Promise.reject(new Error(`unexpected fetch ${url}`));
  });
  return { impl, calls, currentWorld: () => world };
}

/** Task 7 Step 5 review fix: exactly the shape /api/warps/:map's `warps`
 *  array carries (WarpEvent plus the server-resolved destMapName), typed
 *  instead of `unknown[]`.
 *
 *  Review fix (Task 13 review, finding #5): hoisted to module scope,
 *  alongside makeWorld/makeFetchMock above -- this interface and its
 *  matching `withWarps` helper used to be defined twice, once inside
 *  "warp toggle and markers (Feature B)" below and again inside "dungeon
 *  connection lines (Feature C)", and the Feature C copy had regressed
 *  back to an untyped `Record<string, unknown[]>` rather than reusing this
 *  interface. A single shared, properly-typed version for both describe
 *  blocks. */
interface RawWarpEvent {
  x: number;
  y: number;
  elevation: number;
  destMap: string;
  destWarpId: string;
  destMapName?: string;
}

/** Routes GET /api/warps/:map to a per-test fixture, layered on top of an
 *  existing mock (`base`, typically a makeFetchMock's own `impl`) for every
 *  other route. */
function withWarps(base: ReturnType<typeof makeFetchMock>["impl"], warpsByMap: Record<string, RawWarpEvent[]>) {
  return vi.fn((url: string, init?: RequestInit) => {
    const m = /^\/api\/warps\/(.+)$/.exec(url);
    if (m) {
      const name = decodeURIComponent(m[1]!);
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ mapName: name, warps: warpsByMap[name] ?? [] }),
      } as Response);
    }
    return base(url, init);
  });
}

// ---------------------------------------------------------------------------
// Canvas context + Image mocking. Same technique as MapCanvas.test.tsx: a
// fake 2D context recording the calls WorldCanvas makes, keyed per-canvas so
// the offscreen LOD buffers (packages/ui/src/components/WorldCanvas.tsx's
// `small` cache) can be told apart from the visible stage canvas. Image is
// stubbed separately because these are created imperatively (`new Image()`),
// never inserted into the DOM, so `fireEvent.load` (which needs a DOM node)
// cannot reach them -- the culling requirement is specifically about how
// many of these get constructed at all.
// ---------------------------------------------------------------------------
interface FakeCtx {
  imageSmoothingEnabled: boolean;
  fillStyle: string;
  fillLog: string[];
  drawImage: ReturnType<typeof vi.fn>;
  clearRect: ReturnType<typeof vi.fn>;
  beginPath: ReturnType<typeof vi.fn>;
  moveTo: ReturnType<typeof vi.fn>;
  lineTo: ReturnType<typeof vi.fn>;
  closePath: ReturnType<typeof vi.fn>;
  fill: ReturnType<typeof vi.fn>;
  fillText: ReturnType<typeof vi.fn>;
}

const ctxByCanvas = new Map<HTMLCanvasElement, FakeCtx>();

function makeFakeCtx(): FakeCtx {
  const ctx = {
    imageSmoothingEnabled: true,
    fillStyle: "",
    fillLog: [] as string[],
    drawImage: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    fillText: vi.fn(),
  };
  ctx.fill = vi.fn(() => ctx.fillLog.push(ctx.fillStyle));
  return ctx;
}

class FakeImage {
  static instances: FakeImage[] = [];
  src = "";
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    FakeImage.instances.push(this);
  }
}

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    FakeResizeObserver.instances.push(this);
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

const VIEWPORT_SIZE = 100;
let originalGetContext: typeof HTMLCanvasElement.prototype.getContext;

beforeEach(() => {
  FakeImage.instances = [];
  FakeResizeObserver.instances = [];
  vi.stubGlobal("Image", FakeImage);
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);

  originalGetContext = HTMLCanvasElement.prototype.getContext;
  // @ts-expect-error -- test stub, narrower than the real overload set
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string) {
    if (kind !== "2d") return null;
    let ctx = ctxByCanvas.get(this);
    if (!ctx) {
      ctx = makeFakeCtx();
      ctxByCanvas.set(this, ctx);
    }
    return ctx;
  };

  // jsdom reports 0 for every element's clientWidth/clientHeight; fix the
  // viewport so pixel math in every test is exact and hand-computable, the
  // same reasoning as MapCanvas.test.tsx's PIXEL_SIZE.
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { value: VIEWPORT_SIZE, configurable: true });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { value: VIEWPORT_SIZE, configurable: true });
});

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  ctxByCanvas.clear();
  vi.unstubAllGlobals();
});

/**
 * Lets the world load inside act, so the effects it triggers (first fit included) have landed. The unfitted paint
 * calls clearRect too, so waiting for that alone can return at zoom 1, before the first fit moves the view.
 */
async function settle() {
  await act(() => new Promise<void>((resolve) => { setTimeout(resolve, 0); }));
}

/**
 * Mounts and waits for the initial /api/world fetch to actually land.
 *
 * Waiting on "clearRect has been called" alone is NOT sufficient: the draw
 * effect calls clearRect unconditionally at its top, even on the very first
 * render where `world` is still null and `visible` is `[]` -- so that check
 * can pass before the fetch has resolved at all. Waiting for the "Loading
 * world…" placeholder to disappear is tied directly to `world !== null`,
 * which only happens after the fetch's `.then` has actually run.
 */
async function mountReady(fetchMock: ReturnType<typeof vi.fn>, onOpenWarpDestination?: (map: string) => void) {
  vi.stubGlobal("fetch", fetchMock);
  const utils = render(<WorldCanvas onOpenWarpDestination={onOpenWarpDestination} />);
  await settle();
  await waitFor(() => expect(screen.queryByText(/Loading world/)).toBeNull());
  const canvas = utils.container.querySelector("canvas.world-canvas__stage") as HTMLCanvasElement;
  canvas.getBoundingClientRect = () => ({
    left: 0, top: 0, right: VIEWPORT_SIZE, bottom: VIEWPORT_SIZE, width: VIEWPORT_SIZE, height: VIEWPORT_SIZE, x: 0, y: 0, toJSON() {},
  });
  const stageCtx = ctxByCanvas.get(canvas)!;
  await waitFor(() => expect(stageCtx.clearRect).toHaveBeenCalled());
  return { ...utils, canvas, stageCtx };
}

// Fix round (spec review F5): levelColorMap had no unit test at all --
// the only assertion anywhere was that GBC's 2 tints differ from each
// other, which the divisor mutation (R18: n-1 -> n) and a low/high swap
// (R7) both survived. Pinned here with exact rgb() strings and named
// low/high endpoints.
describe("levelColorMap (pure)", () => {
  it("colours by percentile rank: the lowest entry gets the low endpoint exactly, the highest gets the high endpoint exactly, the middle is the exact midpoint", () => {
    const entries = [
      { mapName: "A", averageLevel: 1 },
      { mapName: "B", averageLevel: 5 },
      { mapName: "C", averageLevel: 10 },
    ];
    const result = levelColorMap(entries, "#0000ff", "#ff0000");
    expect(result.get("A")).toBe("rgb(0, 0, 255)"); // the low map -- exact low endpoint
    expect(result.get("B")).toBe("rgb(128, 0, 128)");
    expect(result.get("C")).toBe("rgb(255, 0, 0)"); // exact high endpoint
  });

  it("a single entry gets the midpoint (n<=1 fallback, t=0.5)", () => {
    const result = levelColorMap([{ mapName: "Solo", averageLevel: 42 }], "#0000ff", "#ff0000");
    expect(result.get("Solo")).toBe("rgb(128, 0, 128)");
  });

  it("an empty entries array returns an empty map", () => {
    expect(levelColorMap([], "#0000ff", "#ff0000").size).toBe(0);
  });
});

describe("WorldCanvas", () => {
  // -------------------------------------------------------------------
  // Culling
  // -------------------------------------------------------------------
  it("culls: fetches images only for placements intersecting the viewport, not every placement", async () => {
    // P12-4e: the A/B/C cluster spans [0,100)^2, so the initial fit is z1/pan0.
    // All three intersect the viewport; nine singleton maps remain far outside (x>=250), so a broken
    // implementation that fetches unconditionally would create 12 images,
    // not 3 -- and one that fetches nothing would create 0. Either wrong
    // answer is distinguishable from the pinned one.
    const inView: Record<string, RawPlacement> = {
      InViewA: { map: "InViewA", x: 0, y: 0, width: 10, height: 10, component: 0 },
      InViewB: { map: "InViewB", x: 20, y: 0, width: 80, height: 10, component: 0 },
      InViewC: { map: "InViewC", x: 0, y: 20, width: 10, height: 80, component: 0 },
    };
    const farAway: Record<string, RawPlacement> = {};
    for (let i = 0; i < 9; i++) {
      farAway[`Far${i}`] = { map: `Far${i}`, x: 250 + i * 40, y: 250, width: 10, height: 10, component: 1 + i };
    }
    const components = [{ index: 0, maps: ["InViewA", "InViewB", "InViewC"], bounds: { x: 0, y: 0, width: 100, height: 100 } }];
    for (let i = 0; i < 9; i++) {
      components.push({ index: 1 + i, maps: [`Far${i}`], bounds: { x: 250 + i * 40, y: 250, width: 10, height: 10 } });
    }
    const { impl } = makeFetchMock(makeWorld({ placements: { ...inView, ...farAway }, components }));
    await mountReady(impl);

    await waitFor(() => expect(FakeImage.instances.length).toBe(3));
    expect(FakeImage.instances.map((i) => i.src).sort()).toEqual(
      ["/api/render/InViewA.png", "/api/render/InViewB.png", "/api/render/InViewC.png"].sort(),
    );
  });

  it("never re-fetches a placement already cached, even across a redraw", async () => {
    const { impl } = makeFetchMock(
      makeWorld({ placements: { Solo: { map: "Solo", x: 0, y: 0, width: 10, height: 10, component: 0 } } }),
    );
    const { canvas } = await mountReady(impl);
    await waitFor(() => expect(FakeImage.instances.length).toBe(1));

    // A pan that keeps Solo in view still triggers the draw effect (pan is
    // a dependency) but must not create a second Image for the same map.
    fireEvent.mouseDown(canvas, { clientX: 90, clientY: 90, button: 0 }); // empty space -> pans, not a map drag
    fireEvent.mouseMove(canvas, { clientX: 95, clientY: 95 });
    fireEvent.mouseUp(canvas);

    expect(FakeImage.instances.length).toBe(1);
  });

  // -------------------------------------------------------------------
  // LOD
  // -------------------------------------------------------------------
  it("below the LOD zoom threshold, draws the cached downscaled buffer, not the full-resolution image", async () => {
    const { impl } = makeFetchMock(
      // P12-4e: Solo's 100x100 bounds fit the 100x100 stage at z1, below the z4 LOD threshold.
      makeWorld({ placements: { Solo: { map: "Solo", x: 0, y: 0, width: 100, height: 100, component: 0 } } }),
    );
    const { canvas, stageCtx } = await mountReady(impl);
    await waitFor(() => expect(FakeImage.instances.length).toBe(1));

    act(() => {
      FakeImage.instances[0]!.onload?.();
    });
    await waitFor(() => expect(stageCtx.drawImage).toHaveBeenCalled());

    // Fitted zoom is 1, below LOD_ZOOM_THRESHOLD (4) -- the extra canvas
    // besides the stage is Solo's small LOD buffer, created synchronously
    // inside the same onload handler.
    const smallCanvas = [...ctxByCanvas.keys()].find((c) => c !== canvas)!;
    expect(smallCanvas).toBeTruthy();
    const lastDraw = stageCtx.drawImage.mock.calls.at(-1)!;
    expect(lastDraw[0]).toBe(smallCanvas);
    expect(lastDraw[0]).not.toBeInstanceOf(FakeImage);
  });

  it("at or above the LOD zoom threshold, draws the full-resolution image instead of the small buffer", async () => {
    const { impl } = makeFetchMock(
      makeWorld({ placements: { Solo: { map: "Solo", x: 0, y: 0, width: 10, height: 10, component: 0 } } }),
    );
    const { canvas, stageCtx } = await mountReady(impl);
    await waitFor(() => expect(FakeImage.instances.length).toBe(1));
    const img = FakeImage.instances[0]!;
    act(() => {
      img.onload?.();
    });
    await waitFor(() => expect(stageCtx.drawImage).toHaveBeenCalled());

    // 1.2^8 ~= 4.30, comfortably past the 4x threshold -- not a
    // floating-point boundary case. Anchored at (5,5), inside Solo's own
    // 10x10 rect: cursor-centred zoom keeps that world point fixed under
    // the cursor as zoom increases, which is exactly what pushes content
    // FAR from the anchor off-screen -- anchoring anywhere outside Solo's
    // own rect would cull Solo itself out partway through the sequence.
    for (let i = 0; i < 8; i++) {
      fireEvent.wheel(canvas, { clientX: 5, clientY: 5, deltaY: -100 });
    }

    await waitFor(() => expect(stageCtx.drawImage.mock.calls.at(-1)![0]).toBe(img));
    const lastDraw = stageCtx.drawImage.mock.calls.at(-1)!;
    expect(lastDraw[0]).toBe(img);
    expect(lastDraw[0]).not.toBeInstanceOf(HTMLCanvasElement);
  });

  // -------------------------------------------------------------------
  // Pan / zoom / fit
  // -------------------------------------------------------------------
  it("computeFit centres the world's bounds in the viewport at the largest zoom that shows all of it", () => {
    // Hand-computed: bounds 50x20 in a 100x100 viewport -- zoom is
    // min(100/50, 100/20) = min(2, 5) = 2; pan centres the remaining space.
    const fit = computeFit({ x: 0, y: 0, width: 50, height: 20 }, { w: 100, h: 100 });
    expect(fit.zoom).toBe(2);
    expect(fit.pan).toEqual({ x: 0, y: 30 });
  });

  // Plan 6b Task 5: computeFit's own zoomBounds parameter, additive. This
  // file's existing computeFit test just above is UNCHANGED (still calls
  // computeFit with no third argument) -- that is itself part of what this
  // test proves: the default stays exactly MIN_ZOOM/MAX_ZOOM.
  it("computeFit's zoomBounds parameter overrides the default MIN_ZOOM/MAX_ZOOM clamp, and is left out by every existing call", () => {
    // Bounds so small the unclamped zoom would be huge (100/1 = 100): the
    // default MAX_ZOOM (16) caps it...
    expect(computeFit({ x: 0, y: 0, width: 1, height: 1 }, { w: 100, h: 100 }).zoom).toBe(16);
    // ...but GBC's own { min: 1/64, max: 32 } caps it at 32 instead, since
    // 32 is GBC's native px/block (this file's own MAX_ZOOM=16 is a
    // px/TILE cap, the wrong unit for a block-space fit).
    expect(computeFit({ x: 0, y: 0, width: 1, height: 1 }, { w: 100, h: 100 }, { min: 1 / 64, max: 32 }).zoom).toBe(32);

    // Bounds so large the unclamped zoom would be tiny (10/10000 = 0.001):
    // P12-4j: the default scale floor is 1/2048 of a 16px tile = 1/128, above raw 0.001.
    expect(computeFit({ x: 0, y: 0, width: 10000, height: 10000 }, { w: 10, h: 10 }).zoom).toBeCloseTo(1 / 128, 10);
    // ...but a lower custom min lets the true unclamped zoom (0.001) through
    // instead of flooring it up to 1/64.
    expect(computeFit({ x: 0, y: 0, width: 10000, height: 10000 }, { w: 10, h: 10 }, { min: 1 / 2000, max: 32 }).zoom).toBeCloseTo(0.001, 10);

    // Pan still centres correctly at the overridden zoom.
    const fit = computeFit({ x: 0, y: 0, width: 1, height: 1 }, { w: 100, h: 100 }, { min: 1 / 64, max: 32 });
    expect(fit.pan).toEqual({ x: (100 - 32) / 2, y: (100 - 32) / 2 });
  });

  it("drag pans the world by the mouse delta", async () => {
    const { impl } = makeFetchMock(
      makeWorld({ placements: { Solo: { map: "Solo", x: 0, y: 0, width: 10, height: 10, component: 0 } } }),
    );
    const { canvas, stageCtx } = await mountReady(impl);
    act(() => {
      FakeImage.instances[0]!.onload?.();
    });
    await waitFor(() => expect(stageCtx.drawImage).toHaveBeenCalled());
    // P12-4e: Solo alone fits at zoom 100/10 = 10, pan {0,0}, so it draws at destination (0,0) and fills the view.
    expect(stageCtx.drawImage.mock.calls.at(-1)!.slice(1, 3)).toEqual([0, 0]);

    // A plain (un-Shifted) drag pans even over a map body; only Shift+drag moves a map. The pan delta is in
    // screen px, so (15,20) holds at any zoom.
    fireEvent.mouseDown(canvas, { clientX: 50, clientY: 50, button: 0 });
    fireEvent.mouseMove(canvas, { clientX: 65, clientY: 70 });
    await waitFor(() => expect(stageCtx.drawImage.mock.calls.at(-1)!.slice(1, 3)).toEqual([15, 20]));
    fireEvent.mouseUp(canvas);

    // Movement after mouseup must not keep panning.
    fireEvent.mouseMove(canvas, { clientX: 0, clientY: 0 });
    expect(stageCtx.drawImage.mock.calls.at(-1)!.slice(1, 3)).toEqual([15, 20]);
  });

  it("wheel zooms about the cursor, keeping the world point under it fixed", async () => {
    const { impl } = makeFetchMock(
      makeWorld({ placements: { Solo: { map: "Solo", x: 0, y: 0, width: 10, height: 10, component: 0 } } }),
    );
    const { canvas, stageCtx } = await mountReady(impl);
    act(() => {
      FakeImage.instances[0]!.onload?.();
    });
    await waitFor(() => expect(stageCtx.drawImage).toHaveBeenCalled());

    // Hand-computed (P12-4e fit: zoom 10, pan {0,0}): cursor at (50,50), zoom 10 -> 12. The world point under the
    // cursor is (5,5); keeping it under (50,50) gives newPan = 50 - 5*12 = -10.
    fireEvent.wheel(canvas, { clientX: 50, clientY: 50, deltaY: -100 });
    await waitFor(() => expect(stageCtx.drawImage.mock.calls.at(-1)!.slice(1, 3)).toEqual([-10, -10]));

    // A crude "always zoom about the origin" implementation would instead
    // leave pan at {0,0} -- distinct from {-10,-10}, so this tells the two
    // apart.
    expect(stageCtx.drawImage.mock.calls.at(-1)!.slice(1, 3)).not.toEqual([0, 0]);
  });

  it("Fit world sets zoom/pan to the computed fit for the connected landmasses, not singleton rooms", async () => {
    // Two placements whose combined bounds are exactly the 50x20 box
    // computeFit's own unit test above already hand-verifies: zoom 2,
    // pan {0,30}. Both belong to the SAME 2-map component (a landmass),
    // and Ghost is a singleton at an extreme coordinate that would blow
    // the fit out to near-zero zoom if it were included -- proving Fit
    // World fits the landmasses, not literally every placement.
    const { impl } = makeFetchMock(
      makeWorld({
        placements: {
          A: { map: "A", x: 0, y: 0, width: 30, height: 20, component: 0 },
          B: { map: "B", x: 30, y: 0, width: 20, height: 10, component: 0 },
          Ghost: { map: "Ghost", x: 10_000, y: 10_000, width: 5, height: 5, component: 1 },
        },
        components: [
          { index: 0, maps: ["A", "B"], bounds: { x: 0, y: 0, width: 50, height: 20 } },
          { index: 1, maps: ["Ghost"], bounds: { x: 10_000, y: 10_000, width: 5, height: 5 } },
        ],
      }),
    );
    const { canvas, stageCtx } = await mountReady(impl);
    for (const img of FakeImage.instances) act(() => img.onload?.());
    await waitFor(() => expect(stageCtx.drawImage).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "Fit" }));

    // A (0,0) at zoom 2, pan {0,30} draws at destination (0,30).
    await waitFor(() => {
      const call = stageCtx.drawImage.mock.calls.find((c) => c[3] === 30 * 2 && c[4] === 20 * 2);
      expect(call?.slice(1, 3)).toEqual([0, 30]);
    });
    expect(screen.getByText("13%")).toBeTruthy(); // round(2/16*100) = 13
  });

  // -------------------------------------------------------------------
  // Drag to place
  // -------------------------------------------------------------------
  it("dragging a placed map posts its new position, and it survives a reload", async () => {
    const fixture = makeWorld({ placements: {
      // P12-4e: Frame fixes 100x100 fit at z1/pan0 before and after Solo moves; Solo is last drawn and hit first.
      Frame: { map: "Frame", x: 0, y: 0, width: 100, height: 100, component: 0 },
      Solo: { map: "Solo", x: 0, y: 0, width: 10, height: 10, component: 1 },
    } });
    const { impl, calls } = makeFetchMock(fixture);
    const { canvas, unmount } = await mountReady(impl);

    // Grab a point inside Solo (its rect is [0,10)x[0,10)) and drop it at
    // world (20,20) -- grabbed 5 tiles in from its origin, so it should
    // land at (15,15), not snap its origin to the cursor. shiftKey is
    // required (review fix): a plain drag over a placement pans instead --
    // see the "plain drag over a placed map pans" test below.
    fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5, button: 0, shiftKey: true });
    fireEvent.mouseMove(canvas, { clientX: 20, clientY: 20, shiftKey: true });
    fireEvent.mouseUp(canvas);

    await waitFor(() => expect(calls.some((c) => c.url === "/api/world/placement")).toBe(true));
    const post = calls.find((c) => c.url === "/api/world/placement")!;
    expect(JSON.parse(String(post.init?.body))).toEqual({ map: "Solo", x: 15, y: 15 });

    // Reload: unmount and remount against the SAME stateful mock, which now
    // answers /api/world with Solo at its new position -- exactly what a
    // real page reload does against the real server after a real POST.
    unmount();
    const after = await mountReady(impl);
    for (const img of FakeImage.instances) act(() => img.onload?.());
    await waitFor(() => expect(after.stageCtx.drawImage).toHaveBeenCalled());

    // Frame still fixes z1/pan0 after reload; Solo at (15,15) draws there.
    expect(after.stageCtx.drawImage.mock.calls.at(-1)!.slice(1, 3)).toEqual([15, 15]);
  });

  // Review fix: a plain mousedown+drag used to start a map-drag whenever
  // the cursor happened to land over a placement -- and placements cover
  // most of the viewport (measured live: ~35% at the default zoom, ~100%
  // once panned inside a landmass), so panning was effectively broken
  // exactly where it matters, and every accidental pan-that-became-a-drag
  // permanently POSTed a manual placement with no undo.
  it("a plain drag (no Shift) starting over a placed map pans the view instead of moving it, and never posts", async () => {
    // Two placements: Solo (under the drag's start point) and Other (well
    // away from it). A genuine pan moves BOTH by the same screen delta,
    // since panning shifts the whole view -- the old bug moved only Solo
    // (reassigning its own x/y) and left Other's drawn position untouched,
    // which is what actually tells the two apart. Checking only Solo's own
    // drawn position cannot distinguish them: dragging either the view or
    // Solo alone by the same mouse delta moves Solo on screen by the exact
    // same amount.
    const fixture = makeWorld({
      placements: {
        Solo: { map: "Solo", x: 0, y: 0, width: 10, height: 10, component: 0 },
        Other: { map: "Other", x: 50, y: 0, width: 10, height: 10, component: 1 },
        // P12-4e: corner Anchor extends bounds to 100x100; Solo/Other keep their 10px draw sizes and hit points.
        Anchor: { map: "Anchor", x: 90, y: 90, width: 10, height: 10, component: 2 },
      },
    });
    const { impl, calls } = makeFetchMock(fixture);
    const { canvas, stageCtx } = await mountReady(impl);
    for (const img of FakeImage.instances) act(() => img.onload?.());
    await waitFor(() => expect(stageCtx.drawImage).toHaveBeenCalled());

    // Sanity check before dragging: Solo (dx=0) and Other (dx=50) both
    // drawn at their unpanned positions.
    expect(stageCtx.drawImage.mock.calls.some((c) => c[1] === 0 && c[2] === 0 && c[3] === 10)).toBe(true);
    expect(stageCtx.drawImage.mock.calls.some((c) => c[1] === 50 && c[2] === 0 && c[3] === 10)).toBe(true);

    // Grab a point inside Solo -- no shiftKey -- and drag by (20,20).
    fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5, button: 0 });
    fireEvent.mouseMove(canvas, { clientX: 25, clientY: 25 });
    // Other's dx: 50 unpanned -> 70 once the WHOLE VIEW has panned by +20.
    await waitFor(() => {
      const call = stageCtx.drawImage.mock.calls.find((c) => c[1] === 70 && c[2] === 20);
      expect(call).toBeTruthy();
    });
    // And Solo panned by the identical delta, confirming this is one
    // consistent view pan, not a coincidence of Other's own math.
    expect(stageCtx.drawImage.mock.calls.find((c) => c[1] === 20 && c[2] === 20 && c[3] === 10)).toBeTruthy();
    fireEvent.mouseUp(canvas);

    // The whole point: this never touched Solo's own placement, so nothing
    // was ever posted.
    expect(calls.some((c) => c.url === "/api/world/placement")).toBe(false);
  });

  it("Shift+mousedown on a placement with no real movement does not post (a click, not a drag)", async () => {
    // Defense in depth alongside the Shift requirement above: even an
    // intentional Shift+grab must not write an unchanged position, so a
    // Shift+click is never mistaken for "the user confirmed a move".
    const fixture = makeWorld({ placements: { Solo: { map: "Solo", x: 0, y: 0, width: 10, height: 10, component: 0 } } });
    const { impl, calls } = makeFetchMock(fixture);
    const { canvas } = await mountReady(impl);

    fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5, button: 0, shiftKey: true });
    fireEvent.mouseUp(canvas);

    expect(calls.some((c) => c.url === "/api/world/placement")).toBe(false);
  });

  // Review fix: onMouseLeaveCanvas used to clear the drag state without
  // running onMouseUp's commit logic -- the map had already been moved
  // visually (onMouseMove writes straight into `world`), so it looked
  // placed, but nothing was ever POSTed, and it silently reverted on the
  // next reload. Dragging toward the side rail or the status bar (both
  // just outside the canvas) is a completely normal gesture that ends
  // exactly this way, with mouseleave firing instead of mouseup.
  it("releasing a Shift+drag by leaving the canvas (not mouseup) still posts the new position", async () => {
    // P12-4e: Solo's 100x100 bounds fit the 100x100 stage at z1/pan0; the 15px drag is still 15 world tiles.
    const fixture = makeWorld({ placements: { Solo: { map: "Solo", x: 0, y: 0, width: 100, height: 100, component: 0 } } });
    const { impl, calls } = makeFetchMock(fixture);
    const { canvas } = await mountReady(impl);

    // Same drag as "dragging a placed map posts its new position" above
    // (grabbed 5 tiles in from Solo's origin, so it should land at
    // (15,15)), but ended with mouseLeave instead of mouseUp.
    fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5, button: 0, shiftKey: true });
    fireEvent.mouseMove(canvas, { clientX: 20, clientY: 20, shiftKey: true });
    fireEvent.mouseLeave(canvas);

    await waitFor(() => expect(calls.some((c) => c.url === "/api/world/placement")).toBe(true));
    const post = calls.find((c) => c.url === "/api/world/placement")!;
    expect(JSON.parse(String(post.init?.body))).toEqual({ map: "Solo", x: 15, y: 15 });
  });

  // Review fix: postPlacement used to only .catch() a network-level
  // rejection -- fetch does not reject on a 4xx/5xx response, so a real
  // server refusal (e.g. readSidecar's I7 refusal on a corrupted
  // world.json) landed in .then and was silently discarded: no banner, no
  // console output, and the drag just quietly failed to persist.
  it("a failed placement POST surfaces a dismissible save error instead of failing silently", async () => {
    const fixture = makeWorld({ placements: { Solo: { map: "Solo", x: 0, y: 0, width: 10, height: 10, component: 0 } } });
    const { impl } = makeFetchMock(fixture);
    const failing = vi.fn((url: string, init?: RequestInit) =>
      url.startsWith("/api/world/placement")
        ? Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ error: "boom" }) } as Response)
        : impl(url, init),
    );
    const { canvas } = await mountReady(failing);

    fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5, button: 0, shiftKey: true });
    fireEvent.mouseMove(canvas, { clientX: 20, clientY: 20, shiftKey: true });
    fireEvent.mouseUp(canvas);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/api\/world\/placement/);
    // Must not have landed in the SAME state loadError uses -- the canvas
    // (already rendering Solo) is working fine, so nothing should claim
    // the whole world failed to load.
    expect(screen.queryByText(/Could not load the world/)).toBeNull();
  });

  // -------------------------------------------------------------------
  // Coverage lenses (Task 29)
  // -------------------------------------------------------------------
  // Review fix: useCoverage()'s `error` used to be destructured away
  // entirely, and the toolbar's own `coverageData?.mapsWithoutEncounters
  // .length ?? 0` fallback rendered "0 maps have no encounters" as if that
  // were real, checked data on a failed fetch -- in precisely the copy
  // this whole task is about, and the exact class of bug this file already
  // has two postmortems on for saveError/loadError above (don't silently
  // misroute or drop a fetch failure). This was the one Task 29 failure
  // path with no test coverage at all before this fix -- the mock
  // infrastructure already existed (the placement/dungeon POST tests just
  // above use the identical `impl` + `failing` override shape), so nothing
  // new was needed to close it.
  it("a failed /api/coverage fetch surfaces a visible error and hides the lens toggles, instead of silently defaulting to 0", async () => {
    const { impl } = makeFetchMock(makeWorld({ placements: {} }));
    const failing = vi.fn((url: string, init?: RequestInit) =>
      url.startsWith("/api/coverage")
        ? Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ error: "boom" }) } as Response)
        : impl(url, init),
    );
    await mountReady(failing);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Coverage lenses unavailable/i);
    expect(alert.textContent).toMatch(/api\/coverage/);

    // The lens toggles themselves must not render at all -- rendering them
    // anyway (with the `?? 0` fallback) is exactly the silent-lie failure
    // mode this test pins closed, not just an incomplete-looking panel.
    expect(screen.queryByRole("group", { name: /coverage lenses/i })).toBeNull();
    expect(screen.queryByLabelText(/level-curve/i)).toBeNull();
    expect(screen.queryByLabelText(/empty-maps/i)).toBeNull();
  });

  // -------------------------------------------------------------------
  // Dungeon toggle + side rail
  // -------------------------------------------------------------------
  it("lists singleton maps absent from placements in the side rail, and lets one be dragged onto the canvas", async () => {
    // Simulates the dungeons-off server response: Hidden is a singleton
    // component but is NOT a key in `placements` -- Placed is both.
    const fixture = makeWorld({
      // P12-4e: the only placed 100x100 map fits this stage at z1/pan0; Hidden stays absent from placements.
      placements: { Placed: { map: "Placed", x: 0, y: 0, width: 100, height: 100, component: 0 } },
      components: [
        { index: 0, maps: ["Placed"], bounds: { x: 0, y: 0, width: 100, height: 100 } },
        { index: 1, maps: ["Hidden"], bounds: { x: 999, y: 999, width: 8, height: 6 } },
      ],
      dungeonAutoLayout: false,
    });
    const { impl, calls } = makeFetchMock(fixture);
    const { canvas } = await mountReady(impl);

    const row = screen.getByRole("button", { name: "Hidden" });
    expect(row).toBeTruthy(); // side rail lists it
    expect(screen.queryByRole("button", { name: "Placed" })).toBeNull(); // already-placed maps are not in the rail

    const dataTransfer = { store: new Map<string, string>(), setData(k: string, v: string) { this.store.set(k, v); }, getData(k: string) { return this.store.get(k) ?? ""; } };
    fireEvent.dragStart(row, { dataTransfer });
    fireEvent(canvas, makeDropEvent(55, 55, dataTransfer));

    // Dropped at world (55,55) with Hidden's own 8x6 size (from its
    // singleton component's bounds) centred under the cursor:
    // round(55 - 8/2)=51, round(55 - 6/2)=52.
    await waitFor(() => expect(calls.some((c) => c.url === "/api/world/placement")).toBe(true));
    const post = calls.find((c) => c.url === "/api/world/placement")!;
    expect(JSON.parse(String(post.init?.body))).toEqual({ map: "Hidden", x: 51, y: 52 });

    // Optimistic local update: Hidden is now "placed", so it drops out of
    // the rail immediately, without waiting on the POST's response.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Hidden" })).toBeNull());
  });

  // Review fix: this used to only assert that a click flipped the switch's
  // own local state and that a second fetch fired -- neither of which
  // would have caught the actual bug (nothing ever POSTed to persist
  // sidecar.dungeonAutoLayout, so a reload silently discarded it). This
  // version pins the actual persistence call's body, then proves survival
  // across a REAL reload the same way the drag-to-place test does:
  // unmount and remount against the same stateful mock, which only
  // reflects the new value because the mock's own /api/world/dungeons
  // handler wrote it back into the sidecar it serves on the next GET --
  // exactly mirroring what the real server does.
  it("the dungeon-layout switch persists to the sidecar and survives a reload", async () => {
    const { impl, calls } = makeFetchMock(makeWorld({ placements: {}, dungeonAutoLayout: false }));
    const { unmount } = await mountReady(impl);

    const toggle = await screen.findByRole("switch", { name: /dungeon auto-layout/i });
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
    expect(screen.getByText(/dungeon auto-layout off/i)).toBeTruthy();

    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    expect(screen.getByText(/dungeon auto-layout on/i)).toBeTruthy();

    // The actual persistence call, not just the switch's own local echo of
    // it -- dropping this POST entirely would still flip the switch
    // visually (dungeonsPending) and would previously have passed this
    // test right up to here.
    await waitFor(() => expect(calls.some((c) => c.url === "/api/world/dungeons")).toBe(true));
    const post = calls.find((c) => c.url === "/api/world/dungeons")!;
    expect(JSON.parse(String(post.init?.body))).toEqual({ enabled: true });

    // Reload: a fresh mount reads the switch's state from the server's own
    // sidecar, not from anything client-side left over from the click.
    unmount();
    await mountReady(impl);
    const reloadedToggle = await screen.findByRole("switch", { name: /dungeon auto-layout/i });
    expect(reloadedToggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(/dungeon auto-layout on/i)).toBeTruthy();
  });

  it("a failed dungeon-layout POST reverts the switch instead of showing an unsaved state as saved, and surfaces a dismissible save error instead of a permanent load-error banner", async () => {
    const { impl } = makeFetchMock(makeWorld({ placements: {}, dungeonAutoLayout: false }));
    // Force every /api/world/dungeons call to fail, leaving /api/world
    // itself untouched.
    const failing = vi.fn((url: string, init?: RequestInit) =>
      url.startsWith("/api/world/dungeons")
        ? Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ error: "boom" }) } as Response)
        : impl(url, init),
    );
    await mountReady(failing);

    const toggle = await screen.findByRole("switch", { name: /dungeon auto-layout/i });
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));

    fireEvent.click(toggle);
    // Instant optimistic feedback...
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    // ...reverted once the POST is known to have failed, rather than left
    // showing "on" for a value that was never actually saved.
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));

    // Review fix: this failure used to write into the SAME state slot as
    // "the whole world failed to load" -- which only resets at the top of
    // a SUCCESSFUL /api/world fetch, so a failed toggle used to show
    // "Could not load the world: POST /api/world/dungeons -> 500" forever,
    // over a fully working canvas. It must now surface as a separate,
    // dismissible error instead.
    expect(screen.queryByText(/Could not load the world/)).toBeNull();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/api\/world\/dungeons/);

    fireEvent.click(screen.getByRole("button", { name: /dismiss/i }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // Review fix: dungeonsPending (the optimistic echo of an in-flight POST)
  // used to only ever be cleared on FAILURE -- a successful toggle left it
  // set forever, permanently shadowing world.sidecarDungeonAutoLayout
  // (dungeonsOn reads dungeonsPending first). Two rapid clicks resolving
  // out of order is the realistic way this bites in the live app; isolated
  // here without needing to engineer a real race: a POST that reports
  // success but whose OWN refetch reports the server's real, disagreeing
  // value -- exactly what the losing side of such a race looks like from
  // the client's point of view. Pins the one mechanism the fix is about:
  // does a successful refetch actually clear dungeonsPending?
  it("clears the optimistic pending value once a successful toggle's refetch lands, instead of shadowing the server value forever", async () => {
    const fixture = makeWorld({ placements: {}, dungeonAutoLayout: false });
    const impl = vi.fn((url: string) => {
      if (url.startsWith("/api/world/dungeons")) {
        // Succeeds, but deliberately does NOT flip the fixture's own
        // dungeonAutoLayout -- the next GET below still reports it false,
        // standing in for the server's real, disagreeing truth.
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true }) } as Response);
      }
      if (url.startsWith("/api/world")) {
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(fixture) } as Response);
      }
      // Same reason as makeFetchMock's own /api/coverage handler above --
      // this test builds its own standalone mock rather than using
      // makeFetchMock, so it needs the same stub independently.
      if (url.startsWith("/api/coverage")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({
            mapsWithEncounters: 0, encounterTables: 0, mapsWithoutEncounters: [],
            levelByMap: [], unusedSpecies: [],
            byMethod: { land_mons: 0, water_mons: 0, rock_smash_mons: 0, fishing_mons: 0 },
          }),
        } as Response);
      }
      // Same reason as makeFetchMock's own /api/species handler above.
      if (url === "/api/species") {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve(["SPECIES_MAGIKARP", "SPECIES_PIKACHU"]),
        } as Response);
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    await mountReady(impl);

    const toggle = await screen.findByRole("switch", { name: /dungeon auto-layout/i });
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));

    fireEvent.click(toggle);
    // Instant optimistic feedback.
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    // The POST "succeeded" (no revert-on-failure path involved at all),
    // but the refetch it triggers reports the server's real value is still
    // false. Without the fix, dungeonsPending stays "true" forever and
    // permanently shadows that real value; with the fix, it is cleared
    // once the refetch lands, so the switch reflects the server's actual
    // (disagreeing) state.
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
  });

  // -------------------------------------------------------------------
  // Accessibility
  // -------------------------------------------------------------------
  // Review fix: the switch's only child was a decorative, textless thumb
  // element, and the visible "Dungeon auto-layout on/off" text lives in a
  // separate, unassociated sibling -- so the switch's computed accessible
  // name was empty. packages/ui/DESIGN.md's accessibility baseline calls
  // for state to be expressed in the DOM for assistive tech, not just
  // visually next to it (aria-checked already covers the on/off part;
  // this is the "what am I" part).
  it("the dungeon toggle has an accessible name", async () => {
    const { impl } = makeFetchMock(makeWorld({ placements: {} }));
    await mountReady(impl);
    expect(screen.getByRole("switch", { name: "Dungeon auto-layout" })).toBeTruthy();
  });

  // -------------------------------------------------------------------
  // UnplacedRail extraction + memoization (side rail performance)
  // -------------------------------------------------------------------
  describe("UnplacedRail", () => {
    // Review fix: this used to be built inline inside WorldCanvas's own
    // render, so canvas-state churn that has nothing to do with the rail --
    // panning and hovering, both firing at pointer frequency -- re-rendered
    // and re-reconciled all 1,028 <li> rows on every frame. That defeated
    // Task 25's own "panning stays smooth" acceptance criterion in exactly
    // the one mode (dungeons off) the rail exists to serve.
    //
    // Whether React.memo's bail-out actually SKIPS calling the wrapped
    // render function has no externally observable effect in jsdom that
    // isn't ALSO produced by ordinary reconciliation quietly leaving
    // unchanged DOM nodes alone -- so this pins the structural fact (memo()
    // was actually applied, catching a regression where it is dropped) and
    // relies on React's own documented memo() contract for the
    // render-skipping behaviour itself: a memoized component's render
    // function is not called again while its props are shallow-equal to
    // the previous render, full stop, independent of what that function
    // does internally.
    it("is wrapped in React.memo", () => {
      expect((UnplacedRail as unknown as { $$typeof?: symbol }).$$typeof).toBe(Symbol.for("react.memo"));
    });

    it("renders the unfiltered count, filters by substring, and reports filter changes via the callback", () => {
      const onFilterChange = vi.fn();
      const { rerender } = render(
        <UnplacedRail unplacedNames={["Alpha", "Beta", "Gamma"]} filter="" onFilterChange={onFilterChange} />,
      );
      expect(screen.getByText("3")).toBeTruthy(); // the unfiltered count
      expect(screen.getByRole("button", { name: "Alpha" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Beta" })).toBeTruthy();

      fireEvent.change(screen.getByPlaceholderText("Filter…"), { target: { value: "al" } });
      expect(onFilterChange).toHaveBeenCalledWith("al");

      // Controlled component -- re-render with the new filter value, the
      // same way WorldCanvas itself would once the callback updates its
      // own railFilter state.
      rerender(<UnplacedRail unplacedNames={["Alpha", "Beta", "Gamma"]} filter="al" onFilterChange={onFilterChange} />);
      expect(screen.getByRole("button", { name: "Alpha" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Beta" })).toBeNull();
      // The header count stays the UNFILTERED total, distinct from how
      // many matched the filter.
      expect(screen.getByText("3")).toBeTruthy();
    });

    it("shows a distinct empty state for zero unplaced maps vs zero filter matches", () => {
      const { rerender } = render(<UnplacedRail unplacedNames={[]} filter="" onFilterChange={() => {}} />);
      expect(screen.getByText("Every map is placed.")).toBeTruthy();

      rerender(<UnplacedRail unplacedNames={["Alpha"]} filter="zzz" onFilterChange={() => {}} />);
      expect(screen.getByText(/No matches for/)).toBeTruthy();
    });
  });

  // -------------------------------------------------------------------
  // Conflict badges
  // -------------------------------------------------------------------
  it("draws a marker for every conflict and shows a tooltip naming both disagreeing paths", async () => {
    const { impl } = makeFetchMock(
      makeWorld({
        placements: { Solo: { map: "Solo", x: 0, y: 0, width: 10, height: 10, component: 0 } },
        conflicts: [{ map: "Solo", viaA: { from: "RouteA", x: 1, y: 1 }, viaB: { from: "RouteB", x: 2, y: 2 } }],
      }),
    );
    const { canvas, stageCtx } = await mountReady(impl);

    // Badge colour is the fallback hex (jsdom's getComputedStyle resolves
    // no stylesheet in this test environment, so WorldCanvas's own `||
    // "#ef4444"` fallback is what actually runs -- pinned here, not just
    // "some colour changed").
    await waitFor(() => expect(stageCtx.fillLog).toContain("#ef4444"));

    // P12-4e: Solo10x10 fits 100x100 at z10/pan0. Badge x=10*10-10=90, y=10.
    fireEvent.mouseMove(canvas, { clientX: 90, clientY: 10 });
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toContain("RouteA");
    expect(tooltip.textContent).toContain("RouteB");

    fireEvent.mouseMove(canvas, { clientX: 90, clientY: 90 });
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("independently acknowledges two same-map badges by right-click, keeps placement, and survives remount", async () => {
    const initial = makeWorld({
      placements: {
        Route111: { map: "Route111", x: 0, y: 0, width: 50, height: 30, component: 0 },
        // P12-4e: Anchor fills x[50,100), y[0,100), making fit z1/pan0; Route111's badges keep (40,10)/(18,10).
        Anchor: { map: "Anchor", x: 50, y: 0, width: 50, height: 100, component: 1 },
      },
      conflicts: ["Route112", "Route113"].map((from) => ({ map: "Route111", viaA: { from, x: 160, y: -230 }, viaB: { from: "MauvilleCity", x: 160, y: -232 } })),
    });
    const { impl, calls, currentWorld } = makeFetchMock(initial);
    const mounted = await mountReady(impl);
    const { canvas, stageCtx } = mounted;
    fireEvent.contextMenu(canvas, { clientX: 5, clientY: 70 });
    expect(screen.queryByRole("menuitem", { name: "Accept conflict" })).toBeNull();
    // 50-wide fixture at zoom=1: existing badge at 40,10; next key at 18,10.
    fireEvent.mouseDown(canvas, { button: 2, clientX: 40, clientY: 10 });
    fireEvent.mouseMove(canvas, { clientX: 55, clientY: 25, button: 2 });
    fireEvent.mouseUp(canvas, { button: 2, clientX: 55, clientY: 25 });
    expect(canvas.parentElement!.querySelectorAll(".world-canvas__selection-outline")).toHaveLength(0);
    fireEvent.contextMenu(canvas, { clientX: 40, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Accept conflict" }));
    await waitFor(() => expect(mounted.container.querySelector(".world-canvas__status")?.textContent).toContain("2 conflicts · 1 accepted"));
    expect(stageCtx.fillLog).toContain("#6b7280");
    expect(stageCtx.fillText).toHaveBeenCalledWith("✓", 40, 10);
    fireEvent.mouseMove(canvas, { clientX: 40, clientY: 10 });
    expect(screen.getByRole("tooltip").textContent).toContain("Accepted (right-click to un-accept)");
    fireEvent.contextMenu(canvas, { clientX: 18, clientY: 10 });
    expect(screen.getByRole("menuitem", { name: "Accept conflict" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Accept conflict" }));
    await waitFor(() => expect(mounted.container.querySelector(".world-canvas__status")?.textContent).toContain("2 conflicts · 2 accepted"));
    fireEvent.contextMenu(canvas, { clientX: 40, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Un-accept conflict" }));
    await waitFor(() => expect(mounted.container.querySelector(".world-canvas__status")?.textContent).toContain("2 conflicts · 1 accepted"));
    mounted.unmount();
    const reloaded = await mountReady(impl);
    expect(reloaded.container.querySelector(".world-canvas__status")?.textContent).toContain("2 conflicts · 1 accepted");
    expect(currentWorld().placements.Route111).toMatchObject({ x: 0, y: 0 });
    expect(calls.filter((call) => call.url === "/api/world/placement")).toHaveLength(0);
  });

  it("shows a malformed accept response without acknowledging the GBA badge", async () => {
    const world = makeWorld({
      placements: {
        Solo: { map: "Solo", x: 0, y: 0, width: 50, height: 30, component: 0 },
        // P12-4e: x[50,100), y[0,100) Anchor makes the union 100x100; Solo's badge remains at (40,10).
        Anchor: { map: "Anchor", x: 50, y: 0, width: 50, height: 100, component: 1 },
      },
      conflicts: [{ map: "Solo", viaA: { from: "A", x: 1, y: 2 }, viaB: { from: "B", x: 3, y: 4 } }],
    });
    const { impl } = makeFetchMock(world);
    const broken = vi.fn((url: string, init?: RequestInit) => url === "/api/world/conflicts/accept"
      ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ acceptedConflicts: [7] }) } as Response)
      : impl(url, init));
    const mounted = await mountReady(broken);
    fireEvent.contextMenu(mounted.canvas, { clientX: 40, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Accept conflict" }));
    await waitFor(() => expect(screen.getByText(/Could not update conflict:/).textContent).toContain("unexpected shape"));
    expect(mounted.container.querySelector(".world-canvas__status")?.textContent).toContain("1 conflicts · 0 accepted");
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => url === "/api/world/conflicts/accept"
      ? Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve({ error: "unavailable" }) } as Response)
      : impl(url, init)));
    fireEvent.click(screen.getByRole("menuitem", { name: "Accept conflict" }));
    await waitFor(() => expect(screen.getByText(/Could not update conflict:/).textContent).toContain("503"));
    expect(mounted.container.querySelector(".world-canvas__status")?.textContent).toContain("1 conflicts · 0 accepted");
  });

  it("redraws and updates hit actions when the accepted key changes but the count stays one", async () => {
    const fixture = makeWorld({
      placements: {
        Route111: { map: "Route111", x: 0, y: 0, width: 50, height: 30, component: 0 },
        // P12-4e: x[50,100), y[0,100) Anchor makes fit z1/pan0; both Route111 badge positions remain fixed.
        Anchor: { map: "Anchor", x: 50, y: 0, width: 50, height: 100, component: 1 },
      },
      conflicts: ["Route112", "Route113"].map((from) => ({ map: "Route111", viaA: { from, x: 160, y: -230 }, viaB: { from: "MauvilleCity", x: 160, y: -232 } })),
    });
    fixture.conflicts[1]!.accepted = true;
    const { impl } = makeFetchMock(fixture);
    const fetchWithConcurrentAccept = vi.fn((url: string, init?: RequestInit) => url === "/api/world/conflicts/accept"
      ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ acceptedConflicts: [fixture.conflicts[0]!.key] }) } as Response)
      : impl(url, init));
    const mounted = await mountReady(fetchWithConcurrentAccept);
    mounted.stageCtx.fillText.mockClear();
    fireEvent.contextMenu(mounted.canvas, { clientX: 18, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Un-accept conflict" }));
    await waitFor(() => expect(mounted.stageCtx.fillText).toHaveBeenCalledWith("✓", 40, 10));
    expect(mounted.container.querySelector(".world-canvas__status")?.textContent).toContain("2 conflicts · 1 accepted");
    fireEvent.contextMenu(mounted.canvas, { clientX: 18, clientY: 10 });
    expect(screen.getByRole("menuitem", { name: "Accept conflict" })).toBeTruthy();
    fireEvent.contextMenu(mounted.canvas, { clientX: 40, clientY: 10 });
    expect(screen.getByRole("menuitem", { name: "Un-accept conflict" })).toBeTruthy();
  });

  it("keeps a near-edge badge action inside the viewport", async () => {
    const { impl } = makeFetchMock(makeWorld({
      placements: {
        Edge: { map: "Edge", x: 0, y: 70, width: 95, height: 20, component: 0 },
        // P12-4e: Anchor gives the fixture [0,95)x[0,100) bounds; fit z=100/100=1, pan x=2.5, y=0.
        Anchor: { map: "Anchor", x: 0, y: 0, width: 10, height: 100, component: 1 },
      },
      conflicts: [{ map: "Edge", viaA: { from: "A", x: 1, y: 2 }, viaB: { from: "B", x: 3, y: 4 } }],
    }));
    const mounted = await mountReady(impl);
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("world-context-menu")) return { width: 80, height: 30 } as DOMRect;
      return originalRect.call(this);
    });
    try {
      fireEvent.contextMenu(mounted.canvas, { clientX: 85, clientY: 80 });
      const action = mounted.container.querySelector(".world-context-menu") as HTMLElement;
      expect(action.style.left).toBe("12px");
      expect(action.style.top).toBe("62px");
      expect(Number.parseFloat(action.style.left) + 80).toBeLessThanOrEqual(100 - 8);
      expect(Number.parseFloat(action.style.top) + 30).toBeLessThanOrEqual(100 - 8);
    } finally { spy.mockRestore(); }
  });

  // -------------------------------------------------------------------
  // Dive / emerge badges
  // -------------------------------------------------------------------
  it("draws dive and emerge vertical links as distinctly-coloured badges, not as adjacency", async () => {
    const { impl } = makeFetchMock(
      makeWorld({
        placements: {
          DiveMap: { map: "DiveMap", x: 0, y: 0, width: 10, height: 10, component: 0 },
          EmergeMap: { map: "EmergeMap", x: 50, y: 0, width: 10, height: 10, component: 1 },
        },
        verticalLinks: [
          { from: "DiveMap", to: "SomeCave", direction: "dive" },
          { from: "EmergeMap", to: "SomeOtherCave", direction: "emerge" },
        ],
      }),
    );
    const { stageCtx } = await mountReady(impl);

    await waitFor(() => expect(stageCtx.fillLog.length).toBeGreaterThanOrEqual(2));
    // Fallback hexes (no stylesheet in the test environment): dive mirrors
    // --overlay-elevation-low, emerge mirrors --overlay-elevation-high --
    // two DIFFERENT colours, proving the two kinds are told apart rather
    // than sharing one generic "there's a link here" mark.
    expect(stageCtx.fillLog).toContain("#3b82f6");
    expect(stageCtx.fillLog).toContain("#f97316");
    expect(new Set(stageCtx.fillLog).size).toBeGreaterThan(1);
  });

  // -------------------------------------------------------------------
  // component: -1 orphan handling (audit note)
  // -------------------------------------------------------------------
  it("recovers a component:-1 placement's real size from its singleton component instead of treating it as 0x0", async () => {
    // Mirrors applySidecar's documented placeholder shape exactly
    // (packages/core/test/world/sidecar.test.ts): a manual placement for a
    // map absent from the base/auto set carries width:0, height:0,
    // component:-1. Ghost's true size (8x6) is only knowable via its
    // singleton component's bounds.
    const { impl } = makeFetchMock(
      makeWorld({
        placements: { Ghost: { map: "Ghost", x: 5, y: 5, width: 0, height: 0, component: -1 } },
        components: [{ index: 0, maps: ["Ghost"], bounds: { x: 5, y: 5, width: 8, height: 6 } }],
      }),
    );
    const { canvas } = await mountReady(impl);

    // If sizeOfPlacement did NOT recover the real size, Ghost's rect would
    // be zero-area and this hover would hit nothing.
    // Recovered 8x6 Ghost at (5,5): fit z=12.5, pan(-62.5,-50), rect [0,100)x[12.5,87.5).
    fireEvent.mouseMove(canvas, { clientX: 50, clientY: 50 });
    const status = await screen.findByText(/Ghost/);
    // componentOfPlacement must not index components[-1] directly (that
    // would silently be undefined, and undefined.maps.length would throw,
    // not render this text at all) -- -1 is reported as unknown, not
    // crashed past.
    expect(status.textContent).toMatch(/manual placement/i);
  });

  it("does not crash on a component:-1 placement whose map is entirely unknown", async () => {
    // Genuinely reachable case per the audit note: a manually-placed map
    // renamed or removed from the project. No component anywhere names it,
    // so its size is truly unrecoverable -- this must render without
    // throwing, not fetch or draw it, and not corrupt anything else.
    const { impl } = makeFetchMock(
      makeWorld({
        placements: {
          Removed: { map: "Removed", x: 5, y: 5, width: 0, height: 0, component: -1 },
          Solo: { map: "Solo", x: 0, y: 0, width: 10, height: 10, component: 0 },
        },
        components: [{ index: 0, maps: ["Solo"], bounds: { x: 0, y: 0, width: 10, height: 10 } }],
      }),
    );
    const { container } = await mountReady(impl);
    // Still counts as "placed" (the sidecar has a stored position for it)
    // even though it is unrenderable -- distinct from being silently
    // dropped from the count entirely. Reads the status strip's full
    // textContent directly rather than screen.getByText: the count sits
    // inside a nested <strong>, and RTL's default text matcher only
    // concatenates an element's OWN direct text-node children, not a
    // descendant element's -- "placed " and "2" are on opposite sides of
    // that boundary.
    const status = container.querySelector(".world-canvas__status")!;
    expect(status.textContent).toMatch(/placed 2/);
    // And Solo -- an unrelated, well-formed placement -- still renders
    // normally alongside it.
    await waitFor(() => expect(FakeImage.instances.some((i) => i.src.includes("Solo"))).toBe(true));
  });

  // -------------------------------------------------------------------
  // Multi-select move
  // -------------------------------------------------------------------
  describe("multi-select", () => {
    function threeMapsWorld() {
      return makeWorld({
        placements: {
          A: { map: "A", x: 0, y: 0, width: 10, height: 10, component: 0 },
          // P12-4e: B reaches x100 and C reaches y100, so the 100x100 union fits at z1/pan0.
          // Their original hit points remain inside; the (60,60) and (90,90) empty probes stay empty.
          B: { map: "B", x: 20, y: 0, width: 80, height: 10, component: 1 },
          C: { map: "C", x: 0, y: 20, width: 10, height: 80, component: 2 },
        },
      });
    }

    it("plain click on a map selects only that map", async () => {
      const { impl } = makeFetchMock(threeMapsWorld());
      const { canvas } = await mountReady(impl);

      fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5, button: 0 }); // inside A
      fireEvent.mouseUp(canvas, { clientX: 5, clientY: 5 });
      fireEvent.click(canvas, { clientX: 5, clientY: 5 });

      const outlines = canvas.parentElement!.querySelectorAll(".world-canvas__selection-outline");
      expect(outlines.length).toBe(1);
      expect(outlines[0]!.getAttribute("data-map")).toBe("A");
    });

    it("plain click on empty canvas clears the selection", async () => {
      const { impl } = makeFetchMock(threeMapsWorld());
      const { canvas } = await mountReady(impl);

      fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5, button: 0 });
      fireEvent.mouseUp(canvas, { clientX: 5, clientY: 5 });
      fireEvent.click(canvas, { clientX: 5, clientY: 5 });
      expect(canvas.parentElement!.querySelectorAll(".world-canvas__selection-outline").length).toBe(1);

      fireEvent.mouseDown(canvas, { clientX: 90, clientY: 90, button: 0 }); // empty space
      fireEvent.mouseUp(canvas, { clientX: 90, clientY: 90 });
      fireEvent.click(canvas, { clientX: 90, clientY: 90 });
      expect(canvas.parentElement!.querySelectorAll(".world-canvas__selection-outline").length).toBe(0);
    });

    it("Ctrl+click toggles a map in and out of the selection without starting a drag", async () => {
      const { impl } = makeFetchMock(threeMapsWorld());
      const { canvas } = await mountReady(impl);

      fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5, button: 0, ctrlKey: true }); // A
      fireEvent.mouseDown(canvas, { clientX: 25, clientY: 5, button: 0, ctrlKey: true }); // B
      expect(canvas.parentElement!.querySelectorAll(".world-canvas__selection-outline").length).toBe(2);

      fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5, button: 0, ctrlKey: true }); // toggle A off
      const outlines = canvas.parentElement!.querySelectorAll(".world-canvas__selection-outline");
      expect(outlines.length).toBe(1);
      expect(outlines[0]!.getAttribute("data-map")).toBe("B");
    });

    it("a plain drag over a map still pans and does not change the selection", async () => {
      const { impl } = makeFetchMock(threeMapsWorld());
      const { canvas } = await mountReady(impl);

      fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5, button: 0, ctrlKey: true }); // select A
      fireEvent.mouseDown(canvas, { clientX: 25, clientY: 5, button: 0 }); // plain drag starting on B
      fireEvent.mouseMove(canvas, { clientX: 40, clientY: 20 });
      fireEvent.mouseUp(canvas, { clientX: 40, clientY: 20 });
      // A real browser fires `click` after mouseup whenever mousedown and
      // mouseup shared the same target element -- true here even though the
      // pointer moved a real distance in between (no movement-distance
      // suppression). Firing it here is what actually exercises the review
      // fix: without it, this test could pass even if onCanvasClick still
      // unconditionally rewrote the selection, because nothing would ever
      // call it.
      fireEvent.click(canvas, { clientX: 40, clientY: 20 });

      const outlines = canvas.parentElement!.querySelectorAll(".world-canvas__selection-outline");
      // Asserts identity, not just count: a regression that let the
      // trailing click through would still often leave exactly one outline
      // (whatever the drag's end point landed on, if anything), so a bare
      // length check could pass while the actual selection silently
      // changed out from under it.
      expect(outlines.length).toBe(1);
      expect(outlines[0]!.getAttribute("data-map")).toBe("A");
    });

    it("Ctrl+drag right selects only maps fully enclosed by the marquee", async () => {
      const { impl } = makeFetchMock(threeMapsWorld());
      const { canvas } = await mountReady(impl);

      // A is [0,10)x[0,10), B is [20,100)x[0,10), C is [0,10)x[20,100).
      // Starting the drag AT (0,0) would land directly inside A's own
      // hit-box and take the plain Ctrl+click toggle path instead of ever
      // starting a marquee -- (-5,-5) is genuinely empty space, so this
      // actually exercises the marquee's containment test. A marquee from
      // (-5,-5) to (25,15) fully encloses A (C's top edge is at 20, out of
      // the y-span) but only PARTIALLY overlaps B (B's rect is
      // [20,100)x[0,10) -- the marquee's x-span [-5,25] covers B's left
      // portion, 20 to 25, but not its right portion, 25 to 100). B
      // therefore intersects the marquee without being contained by it --
      // this is deliberate, not incidental: if a right-drag ever used the
      // crossing test (`intersects`) instead of the enclosure test
      // (`contains`), B would wrongly join the selection here too, and
      // this test would catch it (confirmed live: a deliberate swap of
      // contains/intersects in the implementation turns this test red).
      fireEvent.mouseDown(canvas, { clientX: -5, clientY: -5, button: 0, ctrlKey: true });
      fireEvent.mouseMove(canvas, { clientX: 25, clientY: 15, ctrlKey: true });
      fireEvent.mouseUp(canvas, { clientX: 25, clientY: 15 });

      const outlines = canvas.parentElement!.querySelectorAll(".world-canvas__selection-outline");
      expect(outlines.length).toBe(1);
      expect(outlines[0]!.getAttribute("data-map")).toBe("A");
    });

    it("Ctrl+drag left selects every map the marquee touches at all", async () => {
      const { impl } = makeFetchMock(threeMapsWorld());
      const { canvas } = await mountReady(impl);

      // A marquee from (25,-5) back to (5,15) (end.x < start.x: a
      // left-drag). Its world x-span is [5,25] (y-span [-5,15], covering
      // both A and B's own y-band). A's rect [0,10)x[0,10) sticks out
      // past the marquee's left edge (0 < 5); B's rect [20,100)x[0,10)
      // sticks out past its right edge (100 > 25) -- both merely crossed,
      // neither fully enclosed, and C ([0,10)x[20,100)) sits entirely
      // below the marquee's y-span and is untouched.
      fireEvent.mouseDown(canvas, { clientX: 25, clientY: -5, button: 0, ctrlKey: true });
      fireEvent.mouseMove(canvas, { clientX: 5, clientY: 15, ctrlKey: true });
      fireEvent.mouseUp(canvas, { clientX: 5, clientY: 15 });

      const outlines = canvas.parentElement!.querySelectorAll(".world-canvas__selection-outline");
      expect(outlines.length).toBe(2);
      expect(new Set([...outlines].map((o) => o.getAttribute("data-map")))).toEqual(new Set(["A", "B"]));
    });

    it("a Ctrl+drag over empty space selects nothing and clears any prior selection", async () => {
      const { impl } = makeFetchMock(threeMapsWorld());
      const { canvas } = await mountReady(impl);

      fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5, button: 0, ctrlKey: true }); // select A
      expect(canvas.parentElement!.querySelectorAll(".world-canvas__selection-outline").length).toBe(1);

      fireEvent.mouseDown(canvas, { clientX: 60, clientY: 60, button: 0, ctrlKey: true });
      fireEvent.mouseMove(canvas, { clientX: 70, clientY: 70, ctrlKey: true });
      fireEvent.mouseUp(canvas, { clientX: 70, clientY: 70 });

      expect(canvas.parentElement!.querySelectorAll(".world-canvas__selection-outline").length).toBe(0);
    });

    it("Shift+drag on a selected map moves every selected map together, preserving offsets", async () => {
      const { impl, calls } = makeFetchMock(threeMapsWorld());
      const { canvas } = await mountReady(impl);

      fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5, button: 0, ctrlKey: true }); // select A
      fireEvent.mouseDown(canvas, { clientX: 25, clientY: 5, button: 0, ctrlKey: true }); // select B

      // Shift+drag starting on A (grabbed at its own origin), moved by
      // world-delta (5,5).
      fireEvent.mouseDown(canvas, { clientX: 0, clientY: 0, button: 0, shiftKey: true });
      fireEvent.mouseMove(canvas, { clientX: 5, clientY: 5, shiftKey: true });
      fireEvent.mouseUp(canvas);

      const placementCalls = calls.filter((c) => c.url.startsWith("/api/world/placement"));
      const bodies = placementCalls.map((c) => JSON.parse(String(c.init?.body)) as { map: string; x: number; y: number });
      expect(bodies).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ map: "A", x: 5, y: 5 }),
          expect.objectContaining({ map: "B", x: 25, y: 5 }),
        ]),
      );
      // C was never selected and must not have moved or been posted.
      expect(bodies.some((b) => b.map === "C")).toBe(false);
    });

    it("Shift+drag on an unselected map moves only that one map, even with a selection active", async () => {
      const { impl, calls } = makeFetchMock(threeMapsWorld());
      const { canvas } = await mountReady(impl);

      fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5, button: 0, ctrlKey: true }); // select A only

      fireEvent.mouseDown(canvas, { clientX: 25, clientY: 5, button: 0, shiftKey: true }); // Shift+drag B, not selected
      fireEvent.mouseMove(canvas, { clientX: 30, clientY: 10, shiftKey: true });
      fireEvent.mouseUp(canvas);

      const placementCalls = calls.filter((c) => c.url.startsWith("/api/world/placement"));
      const bodies = placementCalls.map((c) => JSON.parse(String(c.init?.body)) as { map: string });
      expect(bodies).toEqual([expect.objectContaining({ map: "B" })]);
    });

    it("Escape clears the selection", async () => {
      const { impl } = makeFetchMock(threeMapsWorld());
      const { canvas } = await mountReady(impl);

      fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5, button: 0, ctrlKey: true }); // select A
      expect(canvas.parentElement!.querySelectorAll(".world-canvas__selection-outline").length).toBe(1);

      fireEvent.keyDown(canvas, { key: "Escape" });
      expect(canvas.parentElement!.querySelectorAll(".world-canvas__selection-outline").length).toBe(0);
    });
  });

  // -------------------------------------------------------------------
  // Map-list jump (App.tsx passes jumpToMap/jumpToken)
  // -------------------------------------------------------------------
  describe("jump to map", () => {
    // The highlight's 2 s fade is a real setTimeout (WorldCanvas.tsx, grep
    // `setJumpHighlight(null), 2000`). Under full-suite load, mount-to-assert
    // can take longer than 2 s, so the fade fired before these tests looked
    // and they flaked (the long-unidentified Windows flake, 2026-09-30).
    // Every 2000 ms timer is held here instead and fires only on
    // `fade.flush()`; clearTimeout on a held id drops it, so a cancelled fade
    // stays cancelled exactly as a real one would.
    const FADE_MS = 2000;
    let fade: { pending: Map<number, () => void>; flush: () => void };
    let timerSpies: Array<{ mockRestore: () => void }> = [];
    beforeEach(() => {
      const realSet = globalThis.setTimeout;
      const realClear = globalThis.clearTimeout;
      const pending = new Map<number, () => void>();
      let nextId = 1_000_000;
      timerSpies = [
        vi.spyOn(globalThis, "setTimeout").mockImplementation(((cb: () => void, ms?: number, ...args: unknown[]) => {
          if (ms !== FADE_MS) return realSet(cb, ms, ...args);
          const id = nextId++;
          pending.set(id, cb);
          return id;
        }) as typeof setTimeout),
        vi.spyOn(globalThis, "clearTimeout").mockImplementation(((id?: Parameters<typeof clearTimeout>[0]) => {
          if (typeof id === "number" && pending.delete(id)) return;
          realClear(id);
        }) as typeof clearTimeout),
      ];
      fade = {
        pending,
        flush: () =>
          act(() => {
            const cbs = [...pending.values()];
            pending.clear();
            for (const cb of cbs) cb();
          }),
      };
    });
    afterEach(() => {
      for (const s of timerSpies) s.mockRestore();
    });

    it("pans/zooms to the given map's real placement when jumpToken changes", async () => {
      const { impl } = makeFetchMock(
        makeWorld({
          placements: {
            Target: { map: "Target", x: 40, y: 40, width: 10, height: 10, component: 0 },
            Other: { map: "Other", x: 0, y: 0, width: 10, height: 10, component: 1 },
          },
        }),
      );
      vi.stubGlobal("fetch", impl);
      const utils = render(<WorldCanvas jumpToMap="Target" jumpToken={1} />);
      await waitFor(() => expect(screen.queryByText(/Loading world/)).toBeNull());
      const canvas = utils.container.querySelector("canvas.world-canvas__stage") as HTMLCanvasElement;
      canvas.getBoundingClientRect = () => ({
        left: 0, top: 0, right: VIEWPORT_SIZE, bottom: VIEWPORT_SIZE, width: VIEWPORT_SIZE, height: VIEWPORT_SIZE, x: 0, y: 0, toJSON() {},
      });
      // The highlight needs the jump effect AND the re-render it triggers, so wait for it itself: the earlier
      // `waitFor(clearRect)` gate was already satisfied at mount (the draw effect runs with `world` still null)
      // and raced that second commit under full-suite load.
      await waitFor(() => expect(utils.container.querySelector(".world-canvas__jump-highlight")).toBeTruthy());

      // computeFit on Target's own 10x10 bounds in a 100x100 viewport:
      // zoom = min(100/10, 100/10) = 10 (clamped to MAX_ZOOM=16, so 10
      // stands), pan centres it -- Target's rect after this must be
      // exactly [0,100)x[0,100), the full viewport, hand-computed the
      // same way computeFit's own test above does.
      const jumpOutline = utils.container.querySelector(".world-canvas__jump-highlight") as HTMLElement;
      expect([jumpOutline.style.left, jumpOutline.style.top, jumpOutline.style.width, jumpOutline.style.height]).toEqual(["0px", "0px", "100px", "100px"]);
    });

    it("re-jumps even when clicking the same map name again (jumpToken changes, jumpToMap does not)", async () => {
      const { impl } = makeFetchMock(
        makeWorld({ placements: { Target: { map: "Target", x: 40, y: 40, width: 10, height: 10, component: 0 } } }),
      );
      vi.stubGlobal("fetch", impl);
      const { rerender, container } = render(<WorldCanvas jumpToMap="Target" jumpToken={1} />);
      await waitFor(() => expect(screen.queryByText(/Loading world/)).toBeNull());
      const canvas = container.querySelector("canvas.world-canvas__stage") as HTMLCanvasElement;
      canvas.getBoundingClientRect = () => ({
        left: 0, top: 0, right: VIEWPORT_SIZE, bottom: VIEWPORT_SIZE, width: VIEWPORT_SIZE, height: VIEWPORT_SIZE, x: 0, y: 0, toJSON() {},
      });
      await waitFor(() => expect(container.querySelector(".world-canvas__jump-highlight")).toBeTruthy());
      const highlightBefore = container.querySelector(".world-canvas__jump-highlight");

      // Pan away, then re-request the SAME map -- jumpToMap is unchanged
      // but jumpToken bumps, which must still re-trigger the jump.
      fireEvent.mouseDown(canvas, { clientX: 50, clientY: 50, button: 0 });
      fireEvent.mouseMove(canvas, { clientX: 90, clientY: 90 });
      fireEvent.mouseUp(canvas);

      rerender(<WorldCanvas jumpToMap="Target" jumpToken={2} />);
      await waitFor(() => expect(container.querySelector(".world-canvas__jump-highlight")).toBeTruthy());
      const highlightAfter = container.querySelector(".world-canvas__jump-highlight");

      // Discriminating check (review fix): re-jumping to the SAME map name
      // must mount a genuinely NEW DOM node, not reuse the old one -- the
      // CSS fade animation is `forwards`, and once it has completed on a
      // node it does not replay just because that node's class/style are
      // unchanged. jumpHighlight itself also bails out silently here
      // (state set to the same string "Target" twice), so without
      // `key={jumpToken}` on the highlight <div>, React would keep this
      // exact node across the rerender and the second jump's animation
      // would never play at all -- the div would be truthy, as this test
      // already checked above, while the fade visibly never restarted.
      expect(highlightAfter).not.toBe(highlightBefore);
    });

    it("keeps the fade timer alive across a map drag within the fade window (review fix: a drag used to kill the pending fade timer without rescheduling it, leaving the outline stuck forever)", async () => {
      const { impl } = makeFetchMock(
        makeWorld({ placements: { Target: { map: "Target", x: 40, y: 40, width: 10, height: 10, component: 0 } } }),
      );
      vi.stubGlobal("fetch", impl);
      const { container } = render(<WorldCanvas jumpToMap="Target" jumpToken={1} />);
      await waitFor(() => expect(screen.queryByText(/Loading world/)).toBeNull());
      const canvas = container.querySelector("canvas.world-canvas__stage") as HTMLCanvasElement;
      canvas.getBoundingClientRect = () => ({
        left: 0, top: 0, right: VIEWPORT_SIZE, bottom: VIEWPORT_SIZE, width: VIEWPORT_SIZE, height: VIEWPORT_SIZE, x: 0, y: 0, toJSON() {},
      });
      await waitFor(() => expect(container.querySelector(".world-canvas__jump-highlight")).toBeTruthy());

      // The jump effect fit Target's 10x10 bounds to fill the whole 100x100
      // viewport (zoom=10, pan={-400,-400}), so Target's centre in world
      // space (45,45) lands at screen (50,50). Shift+mousedown over a
      // placement starts a real "map" drag (see onMouseDown), whose
      // onMouseMove branch calls setWorld() every frame -- the same
      // `world`-churning event a real drag produces on every mousemove,
      // which is exactly the kind of re-render the jump effect's
      // [jumpToken, jumpToMap, world] deps must survive without losing the
      // fade timer.
      fireEvent.mouseDown(canvas, { clientX: 50, clientY: 50, button: 0, shiftKey: true });
      fireEvent.mouseMove(canvas, { clientX: 55, clientY: 55, shiftKey: true });
      fireEvent.mouseUp(canvas);

      // Still inside the 2s fade window: the drag itself must not have
      // cleared the highlight early.
      expect(container.querySelector(".world-canvas__jump-highlight")).toBeTruthy();

      // Fire the held fade (see `fade` above). A broken implementation that
      // puts the fade timeout inside the jump-triggering effect leaves this
      // stuck forever: the drag's `world` update re-ran that effect, its
      // cleanup cleared the pending timer, and the appliedJumpTokenRef guard
      // made the effect body return early -- before a replacement timer was
      // ever scheduled. Nothing is left pending, so the flush clears nothing.
      fade.flush();
      expect(container.querySelector(".world-canvas__jump-highlight")).toBeNull();
    });
  });

  // -------------------------------------------------------------------
  // Default population filter (Task 3 / Feature A)
  // -------------------------------------------------------------------
  describe("default population filter (Feature A)", () => {
    it("does not fetch art for a MAP_TYPE_INDOOR map that was never manually placed", async () => {
      const { impl } = makeFetchMock(
        makeWorld({
          placements: {
            Town: { map: "Town", x: 0, y: 0, width: 10, height: 10, component: 0, mapType: "MAP_TYPE_TOWN", manual: false },
            House: { map: "House", x: 20, y: 0, width: 10, height: 10, component: 1, mapType: "MAP_TYPE_INDOOR", manual: false },
            ManualHouse: { map: "ManualHouse", x: 40, y: 0, width: 10, height: 10, component: 2, mapType: "MAP_TYPE_INDOOR", manual: true },
          },
        }),
      );
      await mountReady(impl);

      // Exact-match idiom, mirroring the culling test's own assertion
      // above: pins the WHOLE fetched set, not just "House is absent" --
      // House is MAP_TYPE_INDOOR and never manually placed, so it must be
      // excluded entirely, while Town (a shown-by-default type) and
      // ManualHouse (INDOOR, but manually placed) both still draw. A loose
      // substring check here is a trap: "ManualHouse" contains "House" as
      // a bare substring, so `.includes("House")` cannot actually tell a
      // correct implementation apart from one that wrongly draws House too.
      await waitFor(() => expect(FakeImage.instances.length).toBe(2));
      expect(FakeImage.instances.map((i) => i.src).sort()).toEqual(
        ["/api/render/ManualHouse.png", "/api/render/Town.png"].sort(),
      );
    });

    it("shows the count of placed-but-hidden maps in the status strip", async () => {
      const { impl } = makeFetchMock(
        makeWorld({
          placements: {
            Town: { map: "Town", x: 0, y: 0, width: 10, height: 10, component: 0, mapType: "MAP_TYPE_TOWN", manual: false },
            House: { map: "House", x: 20, y: 0, width: 10, height: 10, component: 1, mapType: "MAP_TYPE_INDOOR", manual: false },
            ManualHouse: { map: "ManualHouse", x: 40, y: 0, width: 10, height: 10, component: 2, mapType: "MAP_TYPE_INDOOR", manual: true },
          },
        }),
      );
      const { container } = await mountReady(impl);

      // Town (shown-by-default type) and ManualHouse (INDOOR, but manually
      // placed) both draw normally; only House (INDOOR, never manually
      // placed) is placed yet hidden -- so the count is exactly 1, not 2
      // (which counting every INDOOR/NONE placement regardless of `manual`
      // would wrongly give) and not 0 (which ignoring the filter entirely
      // would give).
      const status = container.querySelector(".world-canvas__status")!;
      expect(status.textContent).toMatch(/hidden 1/);
    });

    it("jumping to a hidden-by-type map reveals it for this view, without writing anything (no POST fired -- spec §6: a look, not a commit)", async () => {
      const { impl } = makeFetchMock(
        makeWorld({
          placements: {
            Town: { map: "Town", x: 0, y: 0, width: 10, height: 10, component: 0, mapType: "MAP_TYPE_TOWN", manual: false },
            House: { map: "House", x: 20, y: 0, width: 10, height: 10, component: 1, mapType: "MAP_TYPE_INDOOR", manual: false },
            ManualHouse: { map: "ManualHouse", x: 40, y: 0, width: 10, height: 10, component: 2, mapType: "MAP_TYPE_INDOOR", manual: true },
          },
        }),
      );
      vi.stubGlobal("fetch", impl);
      render(<WorldCanvas jumpToMap="House" jumpToken={1} />);
      await waitFor(() => expect(screen.queryByText(/Loading world/)).toBeNull());
      // Bug fix during implementation: a bare `.includes(encodeURIComponent
      // ("House"))` is also satisfied by "/api/render/ManualHouse.png" --
      // ManualHouse is manual:true, so it draws unconditionally regardless
      // of whether House itself was ever revealed. Confirmed live: this
      // assertion still (wrongly) passed with the reveal-on-jump logic
      // completely disabled, a genuine tautology, not just a theoretical
      // one. Anchored to the whole trailing path segment instead -- this
      // can only be satisfied by House's OWN image actually having been
      // fetched.
      await waitFor(() => expect(FakeImage.instances.some((i) => i.src.endsWith(`/${encodeURIComponent("House")}.png`))).toBe(true));
      // Deviation from the plan's literal snippet: `([url]: [string]) =>`
      // fails to typecheck against `impl.mock.calls`' real inferred tuple
      // type (`[url: string, init?: RequestInit]`, from makeFetchMock's own
      // `vi.fn((url: string, init?: RequestInit) => ...)`) -- a 1-tuple
      // annotation isn't assignable to a wider tuple that may carry a
      // second element (TS2769). Dropping the explicit annotation lets it
      // infer correctly from `impl`'s own type instead.
      const posts = impl.mock.calls.filter(([url]) => url.startsWith("/api/world/placement"));
      expect(posts.length).toBe(0);
    });
  });

  describe("warp toggle and markers (Feature B)", () => {
    function warpWorld() {
      return makeWorld({
        placements: {
          A: { map: "A", x: 0, y: 0, width: 10, height: 10, component: 0 },
          // P12-4e: A+B cluster spans 100x100, giving z1/pan0; Far remains an off-screen singleton.
          B: { map: "B", x: 20, y: 0, width: 80, height: 100, component: 0 },
          Far: { map: "Far", x: 500, y: 500, width: 10, height: 10, component: 1 },
        },
        components: [
          { index: 0, maps: ["A", "B"], bounds: { x: 0, y: 0, width: 100, height: 100 } },
          { index: 1, maps: ["Far"], bounds: { x: 500, y: 500, width: 10, height: 10 } },
        ],
      });
    }

    it("draws a marker only for a warp on a currently-visible map, not the whole corpus, at the position the screen-space formula predicts", async () => {
      const { impl } = makeFetchMock(warpWorld());
      const wrapped = withWarps(impl, {
        A: [{ x: 2, y: 3, elevation: 0, destMap: "MAP_B", destWarpId: "0", destMapName: "B" }],
        Far: [{ x: 1, y: 1, elevation: 0, destMap: "MAP_A", destWarpId: "0", destMapName: "A" }],
      });
      const { canvas } = await mountReady(wrapped);

      // Markers now gate on LOD_ZOOM_THRESHOLD (4, see WorldCanvas's own
      // warpMarkerEntries comment) the same way the LOD tests above zoom in
      // to clear it -- mountReady's default zoom=1 is below it, so markers
      // would stay empty regardless of the toggle without this. 8 wheel
      // ticks anchored at screen (0,0) clears it (1.2^8 ~= 4.30, same
      // reasoning as the "at or above the LOD zoom threshold" test above)
      // while keeping pan exactly {0,0} throughout: screenToWorld(0,0) at
      // pan={0,0} is always (0,0) regardless of zoom, so the wheel handler's
      // own `sx - before.x*next` collapses to `0 - 0*next = 0` on every one
      // of the 8 ticks -- no floating-point drift in pan, unlike the LOD
      // test's off-origin anchor (chosen there to keep Solo itself in view
      // instead).
      for (let i = 0; i < 8; i++) fireEvent.wheel(canvas, { clientX: 0, clientY: 0, deltaY: -100 });
      let expectedZoom = 1;
      for (let i = 0; i < 8; i++) expectedZoom *= 1.2; // same sequential multiplication the component's own state performs, so this is bit-identical, not just approximately equal

      const warpsToggle = screen.getByRole("switch", { name: /warps/i });
      fireEvent.click(warpsToggle);
      await waitFor(() => expect(canvas.parentElement!.querySelectorAll(".world-canvas__warp-marker").length).toBe(1));

      // Position, not just count: screen-space formula is
      // (placement.x + warp.x) * zoom + pan.x (and same for y). A is at
      // (0,0), its warp at (2,3), pan is exactly {0,0} (see above).
      const marker = canvas.parentElement!.querySelector(".world-canvas__warp-marker") as HTMLElement;
      expect(marker.style.left).toBe(`${2 * expectedZoom}px`);
      expect(marker.style.top).toBe(`${3 * expectedZoom}px`);
    });

    it("markers are hidden until the toggle is switched on, and hidden again once it's switched back off", async () => {
      const { impl } = makeFetchMock(warpWorld());
      const wrapped = withWarps(impl, { A: [{ x: 2, y: 3, elevation: 0, destMap: "MAP_B", destWarpId: "0", destMapName: "B" }] });
      const { canvas } = await mountReady(wrapped);
      // Same LOD zoom-in as the position test above -- otherwise the LOD
      // gate alone hides the marker regardless of the toggle, and neither
      // half of this test would prove anything about the toggle itself.
      for (let i = 0; i < 8; i++) fireEvent.wheel(canvas, { clientX: 0, clientY: 0, deltaY: -100 });

      expect(canvas.parentElement!.querySelectorAll(".world-canvas__warp-marker").length).toBe(0);

      const warpsToggle = screen.getByRole("switch", { name: /warps/i });
      fireEvent.click(warpsToggle);
      await waitFor(() => expect(canvas.parentElement!.querySelectorAll(".world-canvas__warp-marker").length).toBe(1));

      // Toggling back off must hide it again -- proving genuine hide-on-
      // toggle, not just "never appeared yet" (which the old, single-
      // assertion version of this test could not distinguish from).
      fireEvent.click(warpsToggle);
      await waitFor(() => expect(canvas.parentElement!.querySelectorAll(".world-canvas__warp-marker").length).toBe(0));
    });

    // Task 7 Step 5 review fix: full coverage of the drag-guard's actual
    // effect is deferred to whichever later task renders warpPopup (nothing
    // observable to assert on it from outside the component yet -- see its
    // own comment in WorldCanvas.tsx) -- this just pins that a double-click
    // with warps off (mountReady's default) is inert: no throw, no marker
    // or popup DOM appears.
    it("double-clicking does nothing observable while warps are off", async () => {
      const { impl } = makeFetchMock(warpWorld());
      const wrapped = withWarps(impl, { A: [{ x: 2, y: 3, elevation: 0, destMap: "MAP_B", destWarpId: "0", destMapName: "B" }] });
      const { canvas } = await mountReady(wrapped);

      expect(() => fireEvent.doubleClick(canvas, { clientX: 2, clientY: 3 })).not.toThrow();
      expect(canvas.parentElement!.querySelectorAll(".world-canvas__warp-marker").length).toBe(0);
    });

    it("double-clicking a warp marker requests the destination popup without disturbing the canvas", async () => {
      const { impl } = makeFetchMock(warpWorld());
      const wrapped = withWarps(impl, { A: [{ x: 2, y: 3, elevation: 0, destMap: "MAP_B", destWarpId: "0", destMapName: "B" }] });
      const fullMock = vi.fn((url: string, init?: RequestInit) => {
        if (url === "/api/map/B") {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () =>
              Promise.resolve({
                map: { id: "MAP_B", name: "B", layout: "LAYOUT_B" },
                layout: { id: "LAYOUT_B", name: "B_Layout", width: 1, height: 1, borderWidth: 0, borderHeight: 0, primaryTileset: "t1", secondaryTileset: "t2" },
                split: { version: "hns", metatiles: 512, tiles: 512, pals: 12 },
                blocks: [{ metatileId: 0, collision: 0, elevation: 0, behavior: 0 }],
              }),
          } as Response);
        }
        return wrapped(url, init);
      });
      const onOpenWarpDestination = vi.fn();
      const { canvas } = await mountReady(fullMock, onOpenWarpDestination);
      fireEvent.click(screen.getByRole("switch", { name: /warps/i }));
      // Zoom in past LOD_ZOOM_THRESHOLD (4) the same way the other tests in
      // this describe block do: 8 wheel ticks anchored at screen (0,0),
      // which also keeps pan exactly {0,0} throughout (screenToWorld(0,0)
      // at pan={0,0} is always (0,0) regardless of zoom -- see the "draws a
      // marker" test's own comment above for the full explanation).
      for (let i = 0; i < 8; i++) fireEvent.wheel(canvas, { clientX: 0, clientY: 0, deltaY: -100 });
      await waitFor(() => expect(canvas.parentElement!.querySelectorAll(".world-canvas__warp-marker").length).toBe(1));

      // Marker A's warp is at world (0+2, 0+3). Read its actual rendered
      // screen position back off the DOM rather than assuming zoom=1, so
      // this test does not silently depend on the exact zoom the 8 ticks
      // above land on.
      const marker = canvas.parentElement!.querySelector(".world-canvas__warp-marker") as HTMLElement;
      const mx = parseFloat(marker.style.left), my = parseFloat(marker.style.top);

      // Review fix (M1): a double-click only ever at the EXACT marker
      // position (distance 0) cannot tell a real, bounded WARP_HIT_RADIUS
      // apart from one that is 0, 100000, or altogether missing (e.g. the
      // hit-test replaced with `warpMarkerEntries[0]` unconditionally) --
      // every one of those would still pass a distance-0-only test. First
      // prove a near-miss WELL outside the hit radius (WARP_HIT_RADIUS is
      // 6px; +20px is comfortably past it) opens nothing -- the fixture has
      // exactly one marker, so mx+20 cannot accidentally land on a
      // different one.
      fireEvent.doubleClick(canvas, { clientX: mx + 20, clientY: my });
      expect(screen.queryByRole("dialog")).toBeNull();

      expect(onOpenWarpDestination).not.toHaveBeenCalled();

      // Then a hit within the radius but off-centre (+3px, not the exact
      // marker position) confirms the radius check is a real, bounded
      // circle, not merely re-testing distance 0.
      const zoomBefore = screen.getByText(/%/).textContent;
      fireEvent.doubleClick(canvas, { clientX: mx + 3, clientY: my });
      expect(onOpenWarpDestination).toHaveBeenCalledTimes(1);
      expect(onOpenWarpDestination).toHaveBeenCalledWith("B");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByText(/%/).textContent).toBe(zoomBefore); // pan/zoom untouched
    });
  });

  // -------------------------------------------------------------------
  // mapFilter (Feature C, dungeon mode -- Task 12)
  // -------------------------------------------------------------------
  describe("mapFilter (Feature C, dungeon mode)", () => {
    function fourMapsWorld(outside = { x: 0, y: 20 }) {
      return makeWorld({
        placements: {
          InDungeon1: { map: "InDungeon1", x: 0, y: 0, width: 10, height: 10, component: 0 },
          InDungeon2: { map: "InDungeon2", x: 20, y: 0, width: 10, height: 10, component: 1 },
          OutsideDungeon: { map: "OutsideDungeon", ...outside, width: 10, height: 10, component: 2 },
          Far: { map: "Far", x: 500, y: 500, width: 10, height: 10, component: 3 },
        },
      });
    }

    it("draws and fetches art only for maps in mapFilter, ignoring viewport-only culling for the rest of the corpus", async () => {
      const { impl } = makeFetchMock(fourMapsWorld({ x: 10, y: 0 }));
      vi.stubGlobal("fetch", impl);
      render(<WorldCanvas mapFilter={new Set(["InDungeon1", "InDungeon2"])} />);
      await waitFor(() => expect(screen.queryByText(/Loading world/)).toBeNull());
      await waitFor(() => expect(FakeImage.instances.length).toBeGreaterThan(0));
      const srcs = FakeImage.instances.map((i) => i.src);
      expect(srcs.some((s) => s.includes("InDungeon1"))).toBe(true);
      expect(srcs.some((s) => s.includes("InDungeon2"))).toBe(true);
      // P12-4e: the filter fit is InDungeon1+2's 30x10 at zoom 10/3, pan {0,100/3}, so the view shows world
      // [0,30)x[-10,20). OutsideDungeon is moved into the gap at (10,0)-(20,10), inside that view, so only the
      // mapFilter source restriction keeps it unfetched (at the shared (0,20) it would be culled by the viewport).
      expect(srcs.some((s) => s.includes("OutsideDungeon"))).toBe(false);
      expect(srcs.some((s) => s.includes("Far"))).toBe(false);
    });

    it("auto-fits to the filtered maps on open, without requiring a manual 'Fit world' click", async () => {
      const { impl } = makeFetchMock(fourMapsWorld());
      vi.stubGlobal("fetch", impl);
      const utils = render(<WorldCanvas mapFilter={new Set(["InDungeon1", "InDungeon2"])} />);
      await waitFor(() => expect(screen.queryByText(/Loading world/)).toBeNull());
      // InDungeon1+InDungeon2 together span x:[0,30) y:[0,10) -- a 30x10
      // bounds fit into the 100x100 viewport at zoom=min(100/30,100/10)=
      // 3.33..., clamped nowhere (MIN_ZOOM/MAX_ZOOM are 1/64 and 16) --
      // readout is Math.round((zoom/16)*100) = round((10/3)/16*100) = 21.
      // Deviation from the plan's literal snippet: pinned to this exact
      // "21%" value instead of merely `not.toBe("100%")" -- the un-fit
      // default (zoom=1) already reads "6%", so a `not.toBe("100%")` check
      // passes unconditionally regardless of whether any fit ever ran, a
      // tautology caught during the Step 3's own tautology audit.
      await waitFor(() => {
        const readout = utils.getByText(/%/).textContent;
        expect(readout).toBe("21%");
      });
    });

    // Live-bug regression test (found after Task 16's own live verification
    // had already passed -- reported by the user against a real 20-map
    // Safari Zone dungeon mixing 5 outdoor members with 15 auto-shelved
    // indoor floors). fitWorld's mapFilter branch originally fit ALL of a
    // dungeon's members unconditionally, including any auto-shelved
    // singleton whose `component` is a synthetic index autoLayoutUnplaced
    // assigns beyond world.components' real length (see that function's own
    // comment) -- a position tens of thousands of tiles from real world
    // geography, not a meaningful one. `Shelved` below reproduces that
    // shape directly: `component: 99` with no matching entry in
    // `components` (deliberately overridden, unlike makeWorld's own
    // one-singleton-component-per-placement default), positioned far away.
    // Without the fix, bounds would span Real+Shelved (~1000 tiles),
    // zooming out until Real -- the dungeon's only member with real
    // geography -- reads as a handful of sub-pixel dots.
    it("auto-fits to the dungeon's real-world-positioned members only, ignoring an auto-shelved singleton's own essentially arbitrary far-away position", async () => {
      const world = makeWorld({
        placements: {
          Real: { map: "Real", x: 0, y: 0, width: 10, height: 10, component: 0 },
          Shelved: { map: "Shelved", x: 1000, y: 1000, width: 10, height: 10, component: 99 },
        },
        components: [{ index: 0, maps: ["Real"], bounds: { x: 0, y: 0, width: 10, height: 10 } }],
      });
      const { impl } = makeFetchMock(world);
      vi.stubGlobal("fetch", impl);
      const utils = render(<WorldCanvas mapFilter={new Set(["Real", "Shelved"])} />);
      await waitFor(() => expect(utils.queryByText(/Loading world/)).toBeNull());
      // Real alone is 10x10 -- fit into the 100x100 viewport at
      // zoom=min(100/10,100/10)=10 (clamped nowhere), readout
      // round((10/16)*100) = 63. Fitting BOTH (the pre-fix bug) would span
      // roughly 1000x1000, reading a two-digit-lower zoom entirely.
      await waitFor(() => {
        const readout = utils.getByText(/%/).textContent;
        expect(readout).toBe("63%");
      });
    });

    // Review fix regression test: the auto-fit effect above used to depend
    // on [mapFilter, world] alone, which re-fires on EVERY drag frame (see
    // that effect's own updated comment for why `world` churns per
    // mousemove) -- reproduces the reviewer's empirical proof live: after
    // auto-fit settles, shift-dragging a filtered map across several
    // mousemove frames must not move the zoom readout at all, not even
    // transiently between frames.
    it("does not re-fire the dungeon auto-fit on a mid-drag mousemove frame, keeping the zoom readout unchanged throughout a Shift+drag", async () => {
      const { impl } = makeFetchMock(fourMapsWorld());
      vi.stubGlobal("fetch", impl);
      // A stable Set instance across the whole test, matching how App.tsx
      // hands WorldCanvas a stable per-dungeon Set (mapFilter's own doc
      // comment) -- a literal `new Set([...])` re-created on every render
      // would not exercise the identity-based guard this test is about.
      const filter = new Set(["InDungeon1", "InDungeon2"]);
      const { container } = render(<WorldCanvas mapFilter={filter} />);
      await waitFor(() => expect(screen.queryByText(/Loading world/)).toBeNull());
      const canvas = container.querySelector("canvas.world-canvas__stage") as HTMLCanvasElement;
      canvas.getBoundingClientRect = () => ({
        left: 0, top: 0, right: VIEWPORT_SIZE, bottom: VIEWPORT_SIZE, width: VIEWPORT_SIZE, height: VIEWPORT_SIZE, x: 0, y: 0, toJSON() {},
      });

      // Same fit math as "auto-fits to the filtered maps on open" above:
      // InDungeon1+InDungeon2 span 30x10, fit into the 100x100 viewport at
      // zoom=100/30=3.33.. -> round(3.33/16*100)=21.
      await waitFor(() => expect(screen.getByText(/%/).textContent).toBe("21%"));

      // At that fit, zoom=10/3 and pan={x:0,y:100/3} (bounds {0,0,30,10}
      // centred in the 100x100 viewport) -- InDungeon1 (world (0,0)-(10,10))
      // draws on screen at roughly [0,33.3)x[33.3,66.7). Shift+mousedown at
      // screen (10,40) lands on world (3,2), inside it.
      fireEvent.mouseDown(canvas, { clientX: 10, clientY: 40, button: 0, shiftKey: true });
      await waitFor(() => expect(screen.getByText(/%/).textContent).toBe("21%"));

      // Frame 1: drag to screen (40,40) -- world (12,2), landing InDungeon1
      // at tile (9,0). This actually changes InDungeon1's placement (a new
      // `world` object, via onMouseMove's "map" branch setWorld call) AND
      // grows the scoped bounding box (InDungeon1 now overlaps toward
      // InDungeon2), which is exactly what made the old [mapFilter, world]
      // effect re-fit to a different, larger zoom mid-drag. The readout
      // must stay exactly "21%" here, not merely by the time the drag ends.
      fireEvent.mouseMove(canvas, { clientX: 40, clientY: 40, shiftKey: true });
      await waitFor(() => expect(screen.getByText(/%/).textContent).toBe("21%"));

      // Frame 2: drag further, to screen (70,40) -- world (21,2), landing
      // InDungeon1 at tile (18,0), overlapping InDungeon2 outright. Another
      // fresh `world` object, another opportunity for the bug to re-fit
      // (and, per the reviewer's report, a THIRD different escalating
      // readout under the old code) -- still must read "21%".
      fireEvent.mouseMove(canvas, { clientX: 70, clientY: 40, shiftKey: true });
      await waitFor(() => expect(screen.getByText(/%/).textContent).toBe("21%"));

      fireEvent.mouseUp(canvas);
      await waitFor(() => expect(screen.getByText(/%/).textContent).toBe("21%"));
    });

    // Review fix regression test (Task 12 review, finding #2): fittedFilterRef
    // used to only ever be SET, never reset -- so if mapFilter ever
    // transitioned to null (dungeon closed) and then back to the exact SAME
    // Set instance (a later re-open), `fittedFilterRef.current === mapFilter`
    // would already be true from the very first open, and the guard would
    // skip the re-fit entirely on reopen. Proven by: fit once, zoom away from
    // the fitted view, rerender with mapFilter=null, then rerender with the
    // SAME Set instance again -- the camera must re-fit, not silently stay
    // wherever the intervening null view left it.
    it("re-fits when mapFilter round-trips through null back to the same Set instance", async () => {
      const { impl } = makeFetchMock(fourMapsWorld());
      vi.stubGlobal("fetch", impl);
      const filter = new Set(["InDungeon1", "InDungeon2"]);
      const { container, rerender } = render(<WorldCanvas mapFilter={filter} />);
      await waitFor(() => expect(screen.queryByText(/Loading world/)).toBeNull());
      await waitFor(() => expect(screen.getByText(/%/).textContent).toBe("21%"));

      // Move the view away from the fitted state via an ordinary wheel zoom
      // (anchored at screen (0,0), same pattern used elsewhere in this
      // file): zoom 10/3 * 1.2 = 4 -> round((4/16)*100) = 25%.
      const canvas = container.querySelector("canvas.world-canvas__stage") as HTMLCanvasElement;
      fireEvent.wheel(canvas, { clientX: 0, clientY: 0, deltaY: -100 });
      await waitFor(() => expect(screen.getByText(/%/).textContent).toBe("25%"));

      // "Close" the dungeon (mapFilter -> null) -- must not itself re-fit.
      rerender(<WorldCanvas mapFilter={null} />);
      await waitFor(() => expect(screen.getByText(/%/).textContent).toBe("25%"));

      // "Reopen" the SAME dungeon -- the identical Set instance, exactly as
      // a caller that memoises its Set per dungeon id would hand back. Must
      // re-fit to 21%, not stay at 25% (which is what the pre-fix ref guard
      // would have done, since fittedFilterRef.current already equalled
      // this exact instance from the very first render).
      rerender(<WorldCanvas mapFilter={filter} />);
      await waitFor(() => expect(screen.getByText(/%/).textContent).toBe("21%"));
    });
  });

  // -------------------------------------------------------------------
  // Dungeon connection lines (Feature C -- Task 13)
  // -------------------------------------------------------------------
  describe("dungeon connection lines (Feature C)", () => {
    function dungeonWorld() {
      return makeWorld({
        placements: {
          Room1: { map: "Room1", x: 0, y: 0, width: 10, height: 10, component: 0 },
          Room2: { map: "Room2", x: 30, y: 0, width: 10, height: 10, component: 1 },
          Outside: { map: "Outside", x: 60, y: 0, width: 10, height: 10, component: 2 },
        },
      });
    }

    it("draws a line only between two maps that are BOTH members of the open dungeon", async () => {
      const { impl } = makeFetchMock(dungeonWorld());
      const wrapped = withWarps(impl, {
        Room1: [
          { x: 1, y: 1, elevation: 0, destMap: "MAP_ROOM2", destWarpId: "0", destMapName: "Room2" },
          { x: 2, y: 2, elevation: 0, destMap: "MAP_OUTSIDE", destWarpId: "0", destMapName: "Outside" },
        ],
        Room2: [{ x: 3, y: 3, elevation: 0, destMap: "MAP_ROOM1", destWarpId: "0", destMapName: "Room1" }],
        Outside: [{ x: 4, y: 4, elevation: 0, destMap: "MAP_ROOM1", destWarpId: "1", destMapName: "Room1" }],
      });
      vi.stubGlobal("fetch", wrapped);
      const utils = render(<WorldCanvas mapFilter={new Set(["Room1", "Room2"])} />);
      await waitFor(() => expect(utils.queryByText(/Loading world/)).toBeNull());

      const linesToggle = utils.getByRole("switch", { name: /connection lines/i });
      fireEvent.click(linesToggle);

      await waitFor(() => {
        const lines = utils.container.querySelectorAll(".world-canvas__connections line");
        // Room1 has two warps; only the one to Room2 (a dungeon member)
        // draws. Room2's own warp back to Room1 is a SEPARATE warp entry
        // (destWarpId "0" on Room2, distinct from Room1's own entries), so
        // exactly two lines total.
        expect(lines.length).toBe(2);
      });

      // Coordinate assertion (review fix -- mutation-proven gap): proves
      // the line runs to the destination warp's own EXACT tile, not
      // merely that the right COUNT of lines drew (a reviewer proved a
      // reverted corner-fallback, drawing every line at the destination
      // PLACEMENT's corner regardless of destWarp, still passed every
      // test in this describe block before this assertion existed).
      // mapFilter={Room1,Room2} auto-fits Room1(0,0,10,10)+Room2(30,0,10,10)
      // (bounds 40x10) into the 100x100 test viewport at zoom =
      // min(100/40,100/10) = 2.5, pan = {x: 0, y: (100-10*2.5)/2} =
      // {x: 0, y: 37.5} -- computeFit's own formula, hand-verified the
      // same way its own unit test above does. Room1's warp (world 1,1)
      // is the Room1->Room2 line's own source, at screen (1*2.5+0,
      // 1*2.5+37.5) = (2.5, 40); Room2's warp (world 3,3) -- the ACTUAL
      // destination tile destWarpId "0" resolves to -- is at screen
      // ((30+3)*2.5+0, (0+3)*2.5+37.5) = (82.5, 45). Identified by x1/y1
      // (Room1's own warp position) rather than DOM/array order, since
      // the two resolved lines are not returned in a guaranteed order.
      const lines = [...utils.container.querySelectorAll(".world-canvas__connections line")];
      const room1ToRoom2 = lines.find((l) => l.getAttribute("x1") === "2.5" && l.getAttribute("y1") === "40");
      expect(room1ToRoom2).toBeTruthy();
      expect(room1ToRoom2!.getAttribute("x2")).toBe("82.5");
      expect(room1ToRoom2!.getAttribute("y2")).toBe("45");
    });

    // Coverage gap fix (Task 13 review, finding #2): the test above only
    // ever exercises the `mapFilter.has` / `destCache?.loaded` guards --
    // it never proves the STRICT destWarp lookup itself (the exact
    // behavior the previous review fix restored, reverting a corner-
    // fallback that drew every line at the destination placement's corner
    // regardless of whether destWarpId actually resolved). This test
    // targets that lookup directly.
    it("does not draw a line when the destination warp's own destWarpId does not match any real entry in the destination map's warp array", async () => {
      const { impl } = makeFetchMock(dungeonWorld());
      const wrapped = withWarps(impl, {
        Room1: [
          // Resolvable: Room2's own warp array below has a real entry at
          // index 0 -- a sibling connection alongside the unresolvable
          // one below, so this test is not just "zero lines total" (which
          // could pass for the wrong reason, e.g. a totally broken fetch).
          { x: 1, y: 1, elevation: 0, destMap: "MAP_ROOM2", destWarpId: "0", destMapName: "Room2" },
          // Unresolvable: Room2's own warp array (below) has only ONE
          // entry, at index 0 -- destWarpId "5" names an index that does
          // not exist, the exact malformed/one-off-asymmetric case
          // connectionLines' own comment documents skipping entirely
          // rather than guessing at any other position.
          { x: 2, y: 2, elevation: 0, destMap: "MAP_ROOM2", destWarpId: "5", destMapName: "Room2" },
        ],
        // A single real entry, at index 0 only -- deliberately pointing
        // OUTSIDE the dungeon (mapFilter below only ever contains Room1
        // and Room2), so Room2 contributes no connection line of its own
        // as a SOURCE and the only line this test can observe is one of
        // Room1's own two warps.
        Room2: [{ x: 3, y: 3, elevation: 0, destMap: "MAP_OUTSIDE", destWarpId: "0", destMapName: "Outside" }],
      });
      vi.stubGlobal("fetch", wrapped);
      const utils = render(<WorldCanvas mapFilter={new Set(["Room1", "Room2"])} />);
      await waitFor(() => expect(utils.queryByText(/Loading world/)).toBeNull());
      fireEvent.click(utils.getByRole("switch", { name: /connection lines/i }));

      // Exactly 1 -- Room1's resolvable warp (destWarpId "0") draws; its
      // unresolvable sibling (destWarpId "5") does not. Not "zero lines
      // total" (a totally broken fetch/cache could also produce that for
      // an unrelated reason) and not 2 (which reverting to a corner-
      // fallback for a lookup MISS -- rather than skipping the connection
      // entirely -- would wrongly draw a second line to Room2's own
      // placement corner).
      await waitFor(() => {
        const lines = utils.container.querySelectorAll(".world-canvas__connections line");
        expect(lines.length).toBe(1);
      });
    });

    it("assigns the same colour to the same connection regardless of mapFilter's own construction order", async () => {
      const { impl } = makeFetchMock(dungeonWorld());
      const wrapped = withWarps(impl, {
        Room1: [{ x: 1, y: 1, elevation: 0, destMap: "MAP_ROOM2", destWarpId: "0", destMapName: "Room2" }],
        // Review fix (Task 13 review, twice over now): this used to point
        // OUTSIDE the dungeon (Room2 -> Outside), which resolves no
        // second connection at all -- so exactly ONE connection line ever
        // existed, its palette index was always 0 regardless of order,
        // and this test's own final assertion passed even against a
        // mutated, non-deterministic sort (confirmed by mutation testing:
        // dropping the stable `.sort()` for raw, construction-order-
        // dependent Set iteration still left every test in this file
        // green). Room2 now warps back to Room1 too, a real second entry
        // at Room1's own warp index 0 -- so there are genuinely TWO
        // resolvable connections whose relative order in the sorted-by-
        // source-map list determines which palette index each one gets,
        // giving this test something for sort order to actually matter to.
        Room2: [{ x: 3, y: 3, elevation: 0, destMap: "MAP_ROOM1", destWarpId: "0", destMapName: "Room1" }],
      });
      vi.stubGlobal("fetch", wrapped);

      // Both connections auto-fit to the SAME bounds (Room1+Room2)
      // regardless of mapFilter's own construction order (worldBoundsOf
      // does not care about Set iteration order), so Room1's own warp
      // (world 1,1) always lands at the same screen position across both
      // runs below -- zoom 2.5, pan {0, 37.5}, hand-verified the same way
      // the coordinate-assertion test above does. That makes x1/y1 a
      // stable, run-independent way to pick out the Room1->Room2
      // connection specifically, regardless of where the OTHER connection
      // (or a scrambled sort) might place it in the DOM.
      const runOnce = async (filter: Set<string>) => {
        const utils = render(<WorldCanvas mapFilter={filter} />);
        await waitFor(() => expect(utils.queryByText(/Loading world/)).toBeNull());
        fireEvent.click(utils.getByRole("switch", { name: /connection lines/i }));
        await waitFor(() => expect(utils.container.querySelectorAll(".world-canvas__connections line").length).toBe(2));
        const lines = [...utils.container.querySelectorAll(".world-canvas__connections line")];
        // Identified by x1/y1 (Room1's own warp screen position), NOT
        // "the first line in the DOM" -- this test's own review-fix
        // comment above explains why that could not actually distinguish
        // a genuinely stable sort from an order that is merely arbitrary-
        // but-stable-within-one-run (e.g. raw, unsorted Set iteration:
        // deterministic for any ONE Set instance, but not across two
        // differently-constructed ones -- exactly what this test
        // compares).
        const room1ToRoom2 = lines.find((l) => l.getAttribute("x1") === "2.5" && l.getAttribute("y1") === "40");
        expect(room1ToRoom2).toBeTruthy();
        const stroke = room1ToRoom2!.getAttribute("stroke");
        utils.unmount();
        return stroke;
      };

      const colorA = await runOnce(new Set(["Room1", "Room2"]));
      const colorB = await runOnce(new Set(["Room2", "Room1"])); // same members, different construction order
      expect(colorA).toBe(colorB);
    });

    // Coverage gap fix (Task 13 review): the "draws a line only between two
    // maps that are BOTH members" test above only ever proves the OTHER
    // guard (`destCache?.loaded`) blocks a non-member destination -- a
    // non-member map is never in `visible`, so its warp data is never
    // fetched in the first place, meaning `mapFilter.has` is never the
    // guard that actually fires there. This test genuinely exercises it:
    // Annex starts IN mapFilter (so its warp data really gets fetched and
    // cached), then a rerender narrows mapFilter to exclude it -- at that
    // point Annex's cache entry is already sitting in warpCacheRef (a ref,
    // never evicted), so `destCache?.loaded` is still true and the ONLY
    // thing that can still block Base's connection to it is
    // `mapFilter.has`.
    it("mapFilter.has still blocks a connection to a member whose warp data is already cached, once that map is narrowed out", async () => {
      const { impl } = makeFetchMock(
        makeWorld({
          placements: {
            Core: { map: "Core", x: 0, y: 0, width: 10, height: 10, component: 0 },
            Base: { map: "Base", x: 30, y: 0, width: 10, height: 10, component: 1 },
            Annex: { map: "Annex", x: 60, y: 0, width: 10, height: 10, component: 2 },
          },
        }),
      );
      const wrapped = withWarps(impl, {
        // Core<->Base: a connection that survives the narrowing below, so
        // the assertion isn't just "all lines vanished" for some unrelated
        // reason.
        Core: [{ x: 1, y: 1, elevation: 0, destMap: "MAP_BASE", destWarpId: "0", destMapName: "Base" }],
        Base: [
          { x: 2, y: 2, elevation: 0, destMap: "MAP_CORE", destWarpId: "0", destMapName: "Core" },
          // Base->Annex: the connection under test -- present while Annex
          // is a member, must disappear once it is narrowed out.
          { x: 3, y: 3, elevation: 0, destMap: "MAP_ANNEX", destWarpId: "0", destMapName: "Annex" },
        ],
        // Annex's own warp points OUTSIDE the dungeon (never a mapFilter
        // member), so Annex itself contributes no connection line as a
        // SOURCE -- this entry exists purely so Annex.warps[0] is a real
        // array entry, satisfying the strict destWarp lookup Base's own
        // warp above needs while Annex is still a member and its data has
        // been fetched.
        Annex: [{ x: 4, y: 4, elevation: 0, destMap: "MAP_ELSEWHERE", destWarpId: "0", destMapName: "Elsewhere" }],
      });
      vi.stubGlobal("fetch", wrapped);

      const utils = render(<WorldCanvas mapFilter={new Set(["Core", "Base", "Annex"])} />);
      await waitFor(() => expect(utils.queryByText(/Loading world/)).toBeNull());
      fireEvent.click(utils.getByRole("switch", { name: /connection lines/i }));

      // Three lines while Annex is a member: Core->Base, Base->Core,
      // Base->Annex. Reaching 3 (not fewer) is what proves Annex's own warp
      // data has actually arrived and been cached -- it is what supplies
      // the strict destWarp[0] lookup Base->Annex needs to draw at all.
      await waitFor(() => {
        expect(utils.container.querySelectorAll(".world-canvas__connections line").length).toBe(3);
      });

      // Narrow mapFilter to exclude Annex. Its warp cache entry is
      // untouched by this rerender (nothing in WorldCanvas ever evicts a
      // warpCacheRef entry), so this proves the drop is `mapFilter.has`,
      // not a reset cache.
      utils.rerender(<WorldCanvas mapFilter={new Set(["Core", "Base"])} />);

      await waitFor(() => {
        expect(utils.container.querySelectorAll(".world-canvas__connections line").length).toBe(2);
      });
    });
  });
});

// ---------------------------------------------------------------------------
// Plan 6c B3: the encounter border replaces the per-family gutter.
// ---------------------------------------------------------------------------
describe("WorldCanvas: encounter border (Plan 6c B3)", () => {
  /** Layers per-map /api/encounters responses (and a call log) over makeFetchMock. */
  function withEncounters(base: ReturnType<typeof makeFetchMock>["impl"], respond: (name: string) => unknown) {
    const calls: string[] = [];
    const impl = vi.fn((url: string, init?: RequestInit) => {
      const m = /^\/api\/encounters\/(.+)$/.exec(url);
      if (!m) return base(url, init);
      const name = decodeURIComponent(m[1]!);
      calls.push(name);
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(respond(name)) } as Response);
    });
    return { impl, calls };
  }

  const readout = () => document.querySelector(".world-canvas__zoom-readout")!.textContent;
  /** One wheel-in about (cx, cy), then positive evidence it landed (the readout moved, so the
   *  [visible] effects have had every chance to refetch) and a flush, before the caller counts calls. */
  async function zoomIn(canvas: HTMLElement, cx = 50, cy = 50) {
    const before = readout();
    fireEvent.wheel(canvas, { clientX: cx, clientY: cy, deltaY: -100 });
    await waitFor(() => expect(readout()).not.toBe(before));
    await act(async () => {});
  }

  const espeon = { species: "SPECIES_ESPEON", percent: 37.5, minLevel: 2, maxLevel: 4, slots: [0, 1] };
  const rattata = { species: "SPECIES_RATTATA", percent: 12.5, minLevel: 3, maxLevel: 3, slots: [2] };

  // P12-4e: Target, Free and a hidden Anchor form a 100x100 fit cluster, giving z1/pan0.
  // Viewport is [0,100)^2. Target sits at x=0, so its left band is
  // [-4,0) -- and Blocker (flush at x -10..0) is entirely OFF-screen, culled
  // from `visible`. It must still block the left side: the side is chosen
  // over the drawn set, not the viewport-culled one.
  const SIDE_WORLD = makeWorld({
    placements: {
      Target: { map: "Target", x: 0, y: 20, width: 10, height: 10, component: 0 },
      Blocker: { map: "Blocker", x: -10, y: 20, width: 10, height: 10, component: 1 },
      Free: { map: "Free", x: 60, y: 60, width: 10, height: 10, component: 0 },
      // Hidden indoors still contributes to cluster fit, but draws no tile, border, or encounter.
      Anchor: { map: "Anchor", x: 90, y: 0, width: 10, height: 100, component: 0, mapType: "MAP_TYPE_INDOOR" },
    },
    components: [
      { index: 0, maps: ["Target", "Free", "Anchor"], bounds: { x: 0, y: 0, width: 100, height: 100 } },
      { index: 1, maps: ["Blocker"], bounds: { x: -10, y: 20, width: 10, height: 10 } },
    ],
  });

  it("puts the border on the side pickBorderSide gives: Target's left is blocked by an off-screen neighbour -> top; Free stays left", async () => {
    const { impl } = withEncounters(makeFetchMock(SIDE_WORLD).impl, () => ({ mapName: "x", mapId: 1, methods: [{ method: "land_mons", chances: [espeon, rattata] }] }));
    const { container } = await mountReady(impl);
    fireEvent.click(await screen.findByRole("button", { name: "Encounters" }));
    // zoom 1 < the LOD threshold, so each map shows its count badge, in its band rect.
    await waitFor(() => expect(container.querySelectorAll(".encounter-border__badge").length).toBe(2));
    const badgeFor = (map: string) => [...container.querySelectorAll<HTMLElement>(".encounter-border__badge")].find((b) => b.textContent!.startsWith(map))!;
    const target = badgeFor("Target");
    expect(target.className).toContain("encounter-border__badge--top");
    expect(target.textContent).toBe("Target · 2 species");
    // top band of {0,20,10,10} at zoom 1, band 4: {0,16,10,4}
    expect([target.style.left, target.style.top, target.style.width, target.style.height]).toEqual(["0px", "16px", "10px", "4px"]);
    expect(badgeFor("Free").className).toContain("encounter-border__badge--left");
  });

  // LOD is below 4 screen px per tile: 7 wheel-ins (1.2^7 = 3.58) is still a badge, the 8th (1.2^8 = 4.30) is
  // sprites. 4.30 is also below the GBC threshold (8): wiring GBC's value in here would keep the badge.
  // Pivot (0, 25) keeps Target (world 0..10 x 20..30) on screen while zooming.
  it("wheeling in from zoom 1: a badge below the LOD threshold (4), sprites from 4 (not only from 8)", async () => {
    const { impl } = withEncounters(makeFetchMock(SIDE_WORLD).impl, () => ({ mapName: "x", mapId: 1, methods: [{ method: "land_mons", chances: [espeon, rattata] }] }));
    const { container, canvas } = await mountReady(impl);
    fireEvent.click(await screen.findByRole("button", { name: "Encounters" }));
    await waitFor(() => expect(container.querySelectorAll(".encounter-border__badge").length).toBe(2));
    for (let i = 0; i < 7; i++) await zoomIn(canvas, 0, 25);
    expect(readout()).toBe("22%"); // round(3.58 / 16 * 100)
    expect(container.querySelectorAll(".encounter-border__badge").length).toBeGreaterThan(0);
    expect(container.querySelector(".encounter-border__strip")).toBeNull();
    await zoomIn(canvas, 0, 25);
    expect(readout()).toBe("27%"); // round(4.30 / 16 * 100)
    expect(container.querySelector(".encounter-border__badge")).toBeNull();
    const strip = container.querySelector<HTMLElement>(".encounter-border__strip--top")!; // Target: left blocked by the off-screen Blocker
    expect(strip).toBeTruthy();
    expect(strip.querySelectorAll(".encounter-border__sprite").length).toBe(2);
    // band = BORDER_BAND.gba (4) tiles at 4.30 px/tile
    expect(parseFloat(strip.style.height)).toBeCloseTo(4 * Math.pow(1.2, 8), 3);
  });

  it("fetches /api/encounters/:map once per visible map and does not refetch on zoom", async () => {
    const { impl, calls } = withEncounters(makeFetchMock(SIDE_WORLD).impl, () => ({ mapName: "x", mapId: 1, methods: [] }));
    const { canvas } = await mountReady(impl);
    await waitFor(() => expect(calls.length).toBe(2));
    expect([...calls].sort()).toEqual(["Free", "Target"]); // Blocker is off-screen
    await zoomIn(canvas); // the wheel really changed the view (readout 6% -> 8%), re-running every [visible] effect
    expect(calls.length).toBe(2);
  });

  it("a GBC-shaped payload shows 'Encounter data unavailable for 1 map' and is not retried", async () => {
    const world = makeWorld({ placements: { Solo: { map: "Solo", x: 0, y: 0, width: 10, height: 10, component: 0 } } });
    const { impl, calls } = withEncounters(makeFetchMock(world).impl, (name) => ({ family: "gbc", mapName: name, sources: [], defects: [] }));
    const { canvas } = await mountReady(impl);
    await waitFor(() => expect(screen.getByText("Encounter data unavailable for 1 map")).toBeTruthy());
    await zoomIn(canvas);
    expect(calls).toEqual(["Solo"]);
    expect(screen.getByText("Encounter data unavailable for 1 map")).toBeTruthy(); // still 1: no second failure counted
  });

  it("a non-OK encounters response is counted too", async () => {
    const world = makeWorld({ placements: { Solo: { map: "Solo", x: 0, y: 0, width: 10, height: 10, component: 0 } } });
    const base = makeFetchMock(world).impl;
    const impl = vi.fn((url: string, init?: RequestInit) =>
      url.startsWith("/api/encounters/") ? Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) } as Response) : base(url, init),
    );
    await mountReady(impl);
    await waitFor(() => expect(screen.getByText("Encounter data unavailable for 1 map")).toBeTruthy());
  });
});

describe("WorldCanvas: lens legend row (Plan 6c C1)", () => {
  const WORLD2 = makeWorld({
    placements: {
      Alpha: { map: "Alpha", x: 0, y: 0, width: 10, height: 10, component: 0 },
      Beta: { map: "Beta", x: 20, y: 0, width: 10, height: 10, component: 1 },
    },
  });
  /** makeFetchMock's /api/coverage answers an empty fixture; this per-test override answers real names. */
  function withCoverage(mapsWithoutEncounters: string[], unusedSpecies: string[]) {
    const base = makeFetchMock(WORLD2).impl;
    return vi.fn((url: string, init?: RequestInit) =>
      url.startsWith("/api/coverage")
        ? Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({
              mapsWithEncounters: 0, encounterTables: 0, mapsWithoutEncounters,
              levelByMap: [], unusedSpecies,
              byMethod: { land_mons: 0, water_mons: 0, rock_smash_mons: 0, fishing_mons: 0 },
            }),
          } as Response)
        : base(url, init),
    );
  }
  async function mountLens(impl: ReturnType<typeof vi.fn>, props: { onJumpToMap?: (n: string) => void } = {}) {
    vi.stubGlobal("fetch", impl);
    render(<WorldCanvas {...props} />);
    await waitFor(() => expect(screen.queryByText(/Loading world/)).toBeNull());
  }

  it("Empty maps: 'List them' lists coverage's own names in order and a click calls onJumpToMap", async () => {
    const onJumpToMap = vi.fn();
    await mountLens(withCoverage(["Beta", "Alpha"], ["SPECIES_MR_MIME"]), { onJumpToMap });
    fireEvent.click(await screen.findByLabelText(/empty maps lens/i));
    fireEvent.click(screen.getByRole("button", { name: "List them" }));
    const ul = screen.getByRole("list", { name: "Maps with no encounters" });
    expect(Array.from(ul.querySelectorAll("button")).map((b) => b.textContent)).toEqual(["Beta", "Alpha"]);
    fireEvent.click(screen.getByRole("button", { name: "Alpha" }));
    expect(onJumpToMap).toHaveBeenCalledTimes(1);
    expect(onJumpToMap).toHaveBeenCalledWith("Alpha");
  });

  it("Unused species: 'Show list' lists display names from coverage's own unusedSpecies", async () => {
    await mountLens(withCoverage(["Alpha"], ["SPECIES_MR_MIME"]));
    fireEvent.click(await screen.findByLabelText(/unused species lens/i));
    fireEvent.click(screen.getByRole("button", { name: "Show list" }));
    const ul = screen.getByRole("list", { name: "Unused species" });
    expect(Array.from(ul.querySelectorAll("li")).map((li) => li.textContent)).toEqual(["Mr. Mime"]);
  });

  it("the legend is a row directly after the toolbar, outside the toolbar and the viewport", async () => {
    await mountLens(withCoverage(["Alpha"], []));
    fireEvent.click(await screen.findByLabelText(/empty maps lens/i));
    const row = document.querySelector(".world-canvas__toolbar")!.nextElementSibling as HTMLElement;
    expect(row.classList.contains("world-canvas__legend-row")).toBe(true);
    expect(row.textContent).toMatch(/1 map has no encounters/);
    expect(row.closest(".world-canvas__toolbar")).toBeNull();
    expect(row.closest(".world-canvas__viewport")).toBeNull();
  });

  /** Coverage answered by `answer()` (called on the /api/coverage request), everything else by makeFetchMock. */
  async function mountWithCoverageAnswer(answer: () => Promise<Response>) {
    const base = makeFetchMock(WORLD2).impl;
    await mountLens(vi.fn((url: string, init?: RequestInit) => (url.startsWith("/api/coverage") ? answer() : base(url, init))));
  }
  const legendRow = () => document.querySelector(".world-canvas__legend-row");

  it("while coverage is still loading, a lens shows 'Loading coverage…' and never a count or list button", async () => {
    await mountWithCoverageAnswer(() => new Promise<Response>(() => {}));
    fireEvent.click(await screen.findByLabelText(/empty maps lens/i));
    expect(legendRow()!.textContent).toContain("Loading coverage…");
    expect(legendRow()!.textContent).not.toMatch(/0 maps|have no encounters/);
    expect(screen.queryByRole("button", { name: "List them" })).toBeNull();
  });

  it("a coverage failure after a lens was clicked removes the legend row and shows the error", async () => {
    let fail!: () => void;
    await mountWithCoverageAnswer(() => new Promise<Response>((res) => { fail = () => res({ ok: false, status: 500, json: () => Promise.resolve({}) } as Response); }));
    fireEvent.click(await screen.findByLabelText(/empty maps lens/i));
    expect(legendRow()).not.toBeNull();
    await act(async () => { fail(); });
    await waitFor(() => expect(screen.getByText(/Coverage lenses unavailable/)).toBeTruthy());
    expect(legendRow()).toBeNull();
  });

  it("no legend row until a lens is on, and none again once it is turned off", async () => {
    await mountLens(withCoverage(["Alpha"], []));
    const toggle = await screen.findByLabelText(/empty maps lens/i);
    expect(legendRow()).toBeNull();
    fireEvent.click(toggle);
    expect(legendRow()).not.toBeNull();
    fireEvent.click(toggle);
    expect(legendRow()).toBeNull();
  });
});

describe("WorldCanvas: onSelectMap (Plan 6c C2)", () => {
  // P12-4e: A reaches y100 and B reaches x100, so their union fits 100x100 at z1/pan0.
  // (5,5) and (25,5) remain hits; (90,90) stays empty.
  const TWO = makeWorld({
    placements: {
      A: { map: "A", x: 0, y: 0, width: 10, height: 100, component: 0 },
      B: { map: "B", x: 20, y: 0, width: 80, height: 10, component: 1 },
    },
  });
  async function mountSelect(onSelectMap: (n: string) => void) {
    vi.stubGlobal("fetch", makeFetchMock(TWO).impl);
    const utils = render(<WorldCanvas onSelectMap={onSelectMap} />);
    await settle();
    await waitFor(() => expect(screen.queryByText(/Loading world/)).toBeNull());
    const canvas = utils.container.querySelector("canvas.world-canvas__stage") as HTMLCanvasElement;
    canvas.getBoundingClientRect = () => ({
      left: 0, top: 0, right: VIEWPORT_SIZE, bottom: VIEWPORT_SIZE, width: VIEWPORT_SIZE, height: VIEWPORT_SIZE, x: 0, y: 0, toJSON() {},
    });
    await waitFor(() => expect(ctxByCanvas.get(canvas)!.clearRect).toHaveBeenCalled());
    return canvas;
  }
  /** A real browser click: mousedown, mouseup, then click at the same point. */
  function click(canvas: HTMLCanvasElement, x: number, y: number, mods: { shiftKey?: boolean; ctrlKey?: boolean } = {}) {
    fireEvent.mouseDown(canvas, { clientX: x, clientY: y, button: 0, ...mods });
    fireEvent.mouseUp(canvas, { clientX: x, clientY: y, ...mods });
    fireEvent.click(canvas, { clientX: x, clientY: y, ...mods });
  }

  it("a plain click on a map calls onSelectMap once with its name", async () => {
    const onSelectMap = vi.fn();
    const canvas = await mountSelect(onSelectMap);
    click(canvas, 5, 5);
    expect(onSelectMap).toHaveBeenCalledTimes(1);
    expect(onSelectMap).toHaveBeenCalledWith("A");
    click(canvas, 25, 5);
    expect(onSelectMap).toHaveBeenCalledTimes(2);
    expect(onSelectMap).toHaveBeenLastCalledWith("B");
  });

  it("shift-click and ctrl-click do not call it", async () => {
    const onSelectMap = vi.fn();
    const canvas = await mountSelect(onSelectMap);
    click(canvas, 5, 5, { shiftKey: true });
    click(canvas, 5, 5, { ctrlKey: true });
    expect(onSelectMap).not.toHaveBeenCalled();
  });

  it("a click on empty space does not call it", async () => {
    const onSelectMap = vi.fn();
    const canvas = await mountSelect(onSelectMap);
    click(canvas, 90, 90);
    expect(onSelectMap).not.toHaveBeenCalled();
  });

  it("the trailing click of a drag does not call it, even when the drag ends over a map", async () => {
    const onSelectMap = vi.fn();
    const canvas = await mountSelect(onSelectMap);
    fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5, button: 0 });
    fireEvent.mouseMove(canvas, { clientX: 8, clientY: 8 }); // pans by (3,3): A is now [3,13)^2, so (8,8) is over A
    fireEvent.mouseUp(canvas, { clientX: 8, clientY: 8 });
    fireEvent.click(canvas, { clientX: 8, clientY: 8 });
    expect(onSelectMap).not.toHaveBeenCalled();
  });
});

describe("WorldCanvas: context menu (Plan 6c E3)", () => {
  // P12-4e: A [0,50)x[0,30), B [60,100)x[40,100): union 100x100 fits the 100x100 stage at z1, pan0.
  // The A badge, B hit target, and empty-space probes retain their prior screen roles.
  const MENU_WORLD = makeWorld({
    placements: {
      A: { map: "A", x: 0, y: 0, width: 50, height: 30, component: 0 },
      B: { map: "B", x: 60, y: 40, width: 40, height: 60, component: 1 },
    },
    conflicts: [{ map: "A", viaA: { from: "X", x: 1, y: 2 }, viaB: { from: "Y", x: 3, y: 4 } }],
  });
  async function mountMenu(props: Parameters<typeof WorldCanvas>[0] = {}, impl: ReturnType<typeof vi.fn> = makeFetchMock(MENU_WORLD).impl) {
    vi.stubGlobal("fetch", impl);
    const utils = render(<WorldCanvas {...props} />);
    await settle();
    await waitFor(() => expect(screen.queryByText(/Loading world/)).toBeNull());
    const canvas = utils.container.querySelector("canvas.world-canvas__stage") as HTMLCanvasElement;
    canvas.getBoundingClientRect = () => ({
      left: 0, top: 0, right: VIEWPORT_SIZE, bottom: VIEWPORT_SIZE, width: VIEWPORT_SIZE, height: VIEWPORT_SIZE, x: 0, y: 0, toJSON() {},
    });
    await waitFor(() => expect(ctxByCanvas.get(canvas)!.clearRect).toHaveBeenCalled());
    return { ...utils, canvas };
  }
  const selectA = (canvas: HTMLCanvasElement) => fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5, button: 0, ctrlKey: true });
  const selectB = (canvas: HTMLCanvasElement) => fireEvent.mouseDown(canvas, { clientX: 70, clientY: 50, button: 0, ctrlKey: true });

  it("right-click on a map body offers Open in Map view, which opens that map", async () => {
    const onOpenMap = vi.fn();
    const { canvas } = await mountMenu({ onOpenMap });
    fireEvent.contextMenu(canvas, { clientX: 70, clientY: 50 });
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Open in Map view"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Open in Map view" }));
    expect(onOpenMap).toHaveBeenCalledWith("B");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("Edit here is enabled and calls onEditHere when the prop is supplied, and is absent without it", async () => {
    const onEditHere = vi.fn();
    const first = await mountMenu({ onOpenMap: vi.fn(), onEditHere });
    fireEvent.contextMenu(first.canvas, { clientX: 70, clientY: 50 });
    const edit = screen.getByRole("menuitem", { name: "Edit here" }) as HTMLButtonElement;
    expect(edit.disabled).toBe(false);
    fireEvent.click(edit);
    expect(onEditHere).toHaveBeenCalledWith("B");
    first.unmount();
    const second = await mountMenu({ onOpenMap: vi.fn() });
    fireEvent.contextMenu(second.canvas, { clientX: 70, clientY: 50 });
    expect(screen.queryByRole("menuitem", { name: "Edit here" })).toBeNull();
  });

  it("right-click on a badge shows the map items plus the conflict item, in order", async () => {
    const { canvas } = await mountMenu({ onOpenMap: vi.fn(), onEditHere: vi.fn() });
    fireEvent.contextMenu(canvas, { clientX: 40, clientY: 10 });
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Open in Map view", "Edit here", "Accept conflict"]);
  });

  it("right-click on a badge whose map body is not under the pointer still targets the badge's map", async () => {
    const onOpenMap = vi.fn();
    // Tiny map: the badge centre sits on the map's edge, outside its body. P12-4e: the singleton Frame makes the
    // all-placement fit [0,100)x[0,100), zoom 1, pan {0,0}, so the badge stays at (10-10, 0+10) = (0,10), off both bodies.
    const world = makeWorld({
      placements: {
        Tiny: { map: "Tiny", x: 0, y: 0, width: 10, height: 10, component: 0 },
        Frame: { map: "Frame", x: 90, y: 90, width: 10, height: 10, component: 1 },
      },
      conflicts: [{ map: "Tiny", viaA: { from: "X", x: 1, y: 2 }, viaB: { from: "Y", x: 3, y: 4 } }],
    });
    const { canvas } = await mountMenu({ onOpenMap }, makeFetchMock(world).impl);
    fireEvent.contextMenu(canvas, { clientX: 0, clientY: 10 }); // badge centre (0,10)
    fireEvent.click(screen.getByRole("menuitem", { name: "Open in Map view" }));
    expect(onOpenMap).toHaveBeenCalledWith("Tiny");
  });

  it("right-click on empty space shows no menu and closes an open one", async () => {
    const { canvas } = await mountMenu({ onOpenMap: vi.fn() });
    fireEvent.contextMenu(canvas, { clientX: 95, clientY: 5 });
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.contextMenu(canvas, { clientX: 70, clientY: 50 });
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.contextMenu(canvas, { clientX: 95, clientY: 5 });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("right-click never selects, pans or POSTs a placement", async () => {
    const { impl, calls } = makeFetchMock(MENU_WORLD);
    const { canvas } = await mountMenu({ onOpenMap: vi.fn() }, impl);
    fireEvent.mouseDown(canvas, { button: 2, clientX: 70, clientY: 50, shiftKey: true });
    fireEvent.mouseMove(canvas, { clientX: 80, clientY: 60 });
    fireEvent.mouseUp(canvas, { button: 2, clientX: 80, clientY: 60 });
    fireEvent.contextMenu(canvas, { clientX: 80, clientY: 60 });
    expect(canvas.parentElement!.querySelectorAll(".world-canvas__selection-outline")).toHaveLength(0);
    expect(calls.filter((call) => call.url === "/api/world/placement")).toHaveLength(0);
  });

  it.each([
    ["the ContextMenu key", { key: "ContextMenu" }],
    ["Shift+F10", { key: "F10", shiftKey: true }],
  ])("%s opens the menu at the centre of the one selected map, with the map items only", async (_name, key) => {
    const { canvas } = await mountMenu({ onOpenMap: vi.fn(), onEditHere: vi.fn() });
    selectB(canvas);
    expect(fireEvent.keyDown(canvas, key)).toBe(false); // preventDefault
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Open in Map view", "Edit here"]);
    const menu = screen.getByRole("menu");
    // B's new centre is (60+40/2,40+60/2)=(80,70), inside the unchanged viewport.
    expect([menu.style.left, menu.style.top]).toEqual(["80px", "70px"]);
  });

  it("the keyboard opens nothing with zero or two selected maps", async () => {
    const { canvas } = await mountMenu({ onOpenMap: vi.fn() });
    fireEvent.keyDown(canvas, { key: "ContextMenu" });
    expect(screen.queryByRole("menu")).toBeNull();
    selectA(canvas);
    selectB(canvas);
    fireEvent.keyDown(canvas, { key: "ContextMenu" });
    fireEvent.keyDown(canvas, { key: "F10", shiftKey: true });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("Shift+double-click on a map opens it in Map view without ever POSTing a placement", async () => {
    const onOpenMap = vi.fn();
    const { impl, calls } = makeFetchMock(MENU_WORLD);
    const { canvas } = await mountMenu({ onOpenMap }, impl);
    const shift = { shiftKey: true, clientX: 70, clientY: 50 };
    fireEvent.mouseDown(canvas, { button: 0, ...shift });
    fireEvent.mouseUp(canvas, shift);
    fireEvent.click(canvas, shift);
    fireEvent.mouseDown(canvas, { button: 0, ...shift });
    fireEvent.mouseUp(canvas, shift);
    fireEvent.click(canvas, shift);
    fireEvent.doubleClick(canvas, shift);
    expect(onOpenMap).toHaveBeenCalledTimes(1);
    expect(onOpenMap).toHaveBeenCalledWith("B");
    expect(calls.filter((call) => call.url === "/api/world/placement")).toHaveLength(0);
  });

  it("Ctrl+double-click is suppressed and plain double-click opens Map view without Edit here", async () => {
    const onOpenMap = vi.fn();
    const { canvas } = await mountMenu({ onOpenMap });
    // P12-4c: Ctrl+double-click is suppressed and a plain one opens Map view (no Edit here without onEditHere).
    // P12-4e fixture fits at z1/pan0; B spans x[60,100), y[40,100), so (70,50) targets it.
    fireEvent.doubleClick(canvas, { ctrlKey: true, clientX: 70, clientY: 50 });
    expect(onOpenMap).not.toHaveBeenCalled();
    fireEvent.doubleClick(canvas, { clientX: 70, clientY: 50 });
    expect(onOpenMap).toHaveBeenCalledTimes(1);
    expect(onOpenMap).toHaveBeenCalledWith("B");
  });

  it("a canvas mousedown (pan start) closes an open menu", async () => {
    const { canvas } = await mountMenu({ onOpenMap: vi.fn() });
    fireEvent.contextMenu(canvas, { clientX: 70, clientY: 50 });
    expect(screen.getByRole("menu")).toBeTruthy();
    // A real press: pointerdown, then the compatibility mousedown that starts the pan.
    fireEvent.pointerDown(canvas, { clientX: 20, clientY: 90 });
    fireEvent.mouseDown(canvas, { clientX: 20, clientY: 90, button: 0 });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("Escape closes the menu and returns focus to the canvas", async () => {
    const { canvas } = await mountMenu({ onOpenMap: vi.fn() });
    fireEvent.contextMenu(canvas, { clientX: 70, clientY: 50 });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Open in Map view" }));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(canvas);
  });

  it("Ctrl+Shift and Meta+Shift double-click on a map do not open it", async () => {
    const onOpenMap = vi.fn();
    const { canvas } = await mountMenu({ onOpenMap });
    fireEvent.doubleClick(canvas, { ctrlKey: true, shiftKey: true, clientX: 70, clientY: 50 });
    fireEvent.doubleClick(canvas, { metaKey: true, shiftKey: true, clientX: 70, clientY: 50 });
    expect(onOpenMap).not.toHaveBeenCalled();
  });

  it("a plain F10 opens nothing", async () => {
    const { canvas } = await mountMenu({ onOpenMap: vi.fn() });
    selectB(canvas);
    fireEvent.keyDown(canvas, { key: "F10" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("the keyboard opens nothing for a selected map outside the current mapFilter", async () => {
    const mounted = await mountMenu({ onOpenMap: vi.fn() });
    selectB(mounted.canvas);
    mounted.rerender(<WorldCanvas onOpenMap={vi.fn()} mapFilter={new Set(["A"])} />);
    fireEvent.keyDown(mounted.canvas, { key: "ContextMenu" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  // Chromium fires a native `contextmenu` (keyboard-origin, at the canvas centre, `button: -1`) after the
  // ContextMenu key even when its keydown was prevented; it must not replace or close the menu the key opened.
  it.each([
    ["at empty space", { clientX: 95, clientY: 5 }],
    ["over another map", { clientX: 5, clientY: 5 }],
    ["with button -1 (keyboard origin)", { clientX: 50, clientY: 50, button: -1 }],
  ])("the native contextmenu that follows a keyboard open, %s, leaves the menu as it was", async (_name, native) => {
    const { canvas } = await mountMenu({ onOpenMap: vi.fn(), onEditHere: vi.fn() });
    selectB(canvas);
    fireEvent.keyDown(canvas, { key: "ContextMenu" });
    const menu = screen.getByRole("menu");
    const shape = () => [menu.style.left, menu.style.top, screen.getAllByRole("menuitem").map((item) => item.textContent)];
    const before = shape();
    expect(fireEvent.contextMenu(canvas, native)).toBe(false); // still preventDefaulted
    expect(screen.getByRole("menu")).toBe(menu);
    expect(shape()).toEqual(before);
    expect(screen.getAllByRole("menuitem")).toContain(document.activeElement);
  });

  it("a real right-click after a keyboard open is not swallowed: any canvas pointerdown re-arms it", async () => {
    const { canvas } = await mountMenu({ onOpenMap: vi.fn() });
    selectB(canvas);
    fireEvent.keyDown(canvas, { key: "ContextMenu" });
    fireEvent.pointerDown(canvas, { clientX: 5, clientY: 5, button: 2 });
    fireEvent.contextMenu(canvas, { clientX: 5, clientY: 5, button: 2 });
    const menu = screen.getByRole("menu");
    expect([menu.style.left, menu.style.top]).toEqual(["8px", "8px"]); // (5,5) clamps to the 8px inset, not B's (80,70) centre.
  });

  it("a keyboard open is one-shot: a second contextmenu is handled normally", async () => {
    const { canvas } = await mountMenu({ onOpenMap: vi.fn() });
    selectB(canvas);
    fireEvent.keyDown(canvas, { key: "ContextMenu" });
    fireEvent.contextMenu(canvas, { clientX: 95, clientY: 5 }); // swallowed
    fireEvent.contextMenu(canvas, { clientX: 95, clientY: 5 }); // empty space: closes
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("a contextmenu long after a keyboard open is not an echo and is handled normally", async () => {
    const { canvas } = await mountMenu({ onOpenMap: vi.fn() });
    selectB(canvas);
    fireEvent.keyDown(canvas, { key: "ContextMenu" });
    const late = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 95, clientY: 5 });
    Object.defineProperty(late, "timeStamp", { value: late.timeStamp + 5000 });
    fireEvent(canvas, late); // empty space, 5s later: a real right-click that closes the menu
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("a late successful save closes only the menu that issued it", async () => {
    const { impl } = makeFetchMock(MENU_WORLD);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const slow = vi.fn((url: string, init?: RequestInit) => url === "/api/world/conflicts/accept"
      ? gate.then(() => impl(url, init)) : impl(url, init));
    const { canvas, container } = await mountMenu({ onOpenMap: vi.fn() }, slow);
    fireEvent.contextMenu(canvas, { clientX: 40, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Accept conflict" })); // POST pending, menu stays open
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.pointerDown(canvas, { clientX: 95, clientY: 95 }); // user moves on...
    fireEvent.contextMenu(canvas, { clientX: 70, clientY: 50 }); // ...and opens another menu
    const other = screen.getByRole("menu");
    await act(async () => { release(); await gate; });
    await waitFor(() => expect(container.querySelector(".world-canvas__status")?.textContent).toContain("1 accepted"));
    expect(screen.getByRole("menu")).toBe(other);
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Open in Map view" }));
  });

  it("the conflict error toast can be dismissed", async () => {
    const { impl } = makeFetchMock(MENU_WORLD);
    const failing = vi.fn((url: string, init?: RequestInit) => url === "/api/world/conflicts/accept"
      ? Promise.reject(new Error("offline")) : impl(url, init));
    const { canvas } = await mountMenu({}, failing);
    fireEvent.contextMenu(canvas, { clientX: 40, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Accept conflict" }));
    await waitFor(() => expect(screen.getByText(/Could not update conflict:/).textContent).toContain("offline"));
    expect(screen.getByRole("menuitem", { name: "Accept conflict" })).toBeTruthy(); // a failed save keeps the menu open
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/Could not update conflict:/)).toBeNull();
  });

  it("F does what the Fit button does (Plan 9 R5)", async () => {
    const { impl } = makeFetchMock(
      makeWorld({
        placements: {
          A: { map: "A", x: 0, y: 0, width: 30, height: 20, component: 0 },
          B: { map: "B", x: 30, y: 0, width: 20, height: 10, component: 0 },
          Ghost: { map: "Ghost", x: 10_000, y: 10_000, width: 5, height: 5, component: 1 },
        },
        components: [
          { index: 0, maps: ["A", "B"], bounds: { x: 0, y: 0, width: 50, height: 20 } },
          { index: 1, maps: ["Ghost"], bounds: { x: 10_000, y: 10_000, width: 5, height: 5 } },
        ],
      }),
    );
    const { canvas, stageCtx } = await mountReady(impl);
    for (const img of FakeImage.instances) act(() => img.onload?.());
    await waitFor(() => expect(stageCtx.drawImage).toHaveBeenCalled());

    const fit = screen.getByRole("button", { name: "Fit" });
    fireEvent.keyDown(window, { key: "f" });

    await waitFor(() => {
      const call = stageCtx.drawImage.mock.calls.find((c) => c[3] === 30 * 2 && c[4] === 20 * 2);
      expect(call?.slice(1, 3)).toEqual([0, 30]);
    });
    expect(screen.getByText("13%")).toBeTruthy();
    expect(fit.getAttribute("title")).toBe("Fit to screen (F)");
  });
});
