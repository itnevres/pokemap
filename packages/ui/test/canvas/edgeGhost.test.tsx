import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WireConflict } from "@pokemap/core/world/conflictAcceptance";
import type { EdgeGhostSlot, EdgeGhostState, EdgeSide } from "../../src/canvas/EdgeGhost.js";
import { WorldSurface } from "../../src/canvas/WorldSurface.js";
import type { SurfacePlacement, SurfaceWorld, WorldSurfaceAdapter } from "../../src/canvas/worldSurfaceAdapter.js";
import { createGbaWorldSurface } from "../../src/gba/worldSurface.js";
import { createGbcWorldSurface } from "../../src/gbc/worldSurface.js";

vi.mock("../../src/shared/EncounterBorder.js", () => ({ EncounterBorder: () => null }));

// Viewport 200x100. Cluster bounds (10,20)-(50,30): fit zoom 5, pan (-50,-75). M is on screen at x 0..50, y 25..75.
const M: SurfacePlacement = { map: "M", x: 10, y: 20, width: 10, height: 10, component: 0 };
const N: SurfacePlacement = { map: "N", x: 40, y: 20, width: 10, height: 10, component: 0 };
const world: SurfaceWorld<SurfacePlacement, WireConflict> = {
  placements: new Map([["M", M], ["N", N]]),
  components: [{ index: 0, maps: ["M", "N"], bounds: { x: 10, y: 20, width: 40, height: 10 } }],
  conflicts: [],
  dungeonAutoLayout: true,
};
const move = vi.fn();
const postPlacement = vi.fn(async () => {});
const ALL: readonly EdgeSide[] = ["up", "down", "left", "right"];
const allSides = () => ALL;
const base: WorldSurfaceAdapter<SurfacePlacement, WireConflict> = {
  nativePx: 16,
  useWorld: () => ({ world, error: null, reload: () => 1, loadedGen: 1, dismissError: () => {}, move }),
  postPlacement,
  useImageUrl: () => (p) => `/t/${p.map}`,
  cacheKey: 0,
  drawnByDefault: () => true,
  conflictTooltip: () => "",
  fetchEncounters: async () => ({ summaries: [], methodTint: null }),
  border: { band: 1 },
  useCoverage: () => ({ coverage: null, error: null, levelByMap: [], emptyMapNames: new Set() }),
  lensLegend: {},
  canvasLabel: "World map",
  statusItems: () => null,
};

const picked = vi.fn();
const offsets = vi.fn();
const cancelled = vi.fn();
/** Plays the create dialog: it owns the pick and feeds it back. */
function Host({ initial = null, sides = allSides }: { initial?: EdgeGhostState | null; sides?: () => readonly EdgeSide[] }) {
  const [state, setState] = useState(initial);
  const ghost: EdgeGhostSlot = {
    state,
    onPick: (map, side) => { picked(map, side); setState({ map, side, offset: 0, width: 4, height: 6 }); },
    onOffset: (offset) => { offsets(offset); setState((s) => s && { ...s, offset }); },
    onCancel: () => { cancelled(); setState(null); },
  };
  return <WorldSurface adapter={{ ...base, edgeHandles: sides, ghost }} />;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("Image", class { src = ""; });
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve([]) })));
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(200);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const canvas = () => screen.getByLabelText("World map");
const clickMap = async (x: number, ctrlKey = false) => {
  await act(async () => {
    fireEvent.mouseDown(canvas(), { button: 0, clientX: x, clientY: 50, ctrlKey });
    fireEvent.mouseUp(canvas());
    fireEvent.click(canvas(), { clientX: x, clientY: 50, ctrlKey });
  });
};
const handleNames = () => screen.queryAllByRole("button", { name: /^Add a map/ }).map((b) => b.getAttribute("aria-label"));
const ghostEl = () => screen.getByRole("slider");
const box = (el: HTMLElement) => [el.style.left, el.style.top, el.style.width, el.style.height].map(parseFloat);
/** jsdom has no PointerEvent, so a MouseEvent carries the coordinates. */
const pointer = (el: Element, type: string, x: number, y: number) =>
  fireEvent(el, new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }));
function drag(dx: number, dy: number) {
  const el = ghostEl();
  pointer(el, "pointerdown", 100, 100);
  pointer(el, "pointermove", 100 + dx, 100 + dy);
  pointer(el, "pointerup", 100 + dx, 100 + dy);
}
const at = (side: EdgeSide, offset = 0): EdgeGhostState => ({ map: "M", side, offset, width: 4, height: 6 });

it("shows handles for exactly one selected map, each named", async () => {
  render(<Host />);
  expect(handleNames()).toEqual([]);
  await clickMap(25);
  expect(handleNames()).toEqual(["north", "south", "west", "east"].map((s) => `Add a map to the ${s} of M`));
  await clickMap(175, true);
  expect(handleNames()).toEqual([]);
});

it("picks a side by pointer and by keyboard and reports it", async () => {
  render(<Host />);
  await clickMap(25);
  fireEvent.click(screen.getByRole("button", { name: "Add a map to the east of M" }));
  expect(picked).toHaveBeenLastCalledWith("M", "right");
  // A native button turns Enter into a detail-0 click; jsdom does not, so the live check presses the real key.
  const north = screen.getByRole("button", { name: "Add a map to the north of M" });
  north.focus();
  expect(document.activeElement).toBe(north);
  expect(north.tagName).toBe("BUTTON");
  fireEvent.click(north, { detail: 0 });
  expect(picked).toHaveBeenLastCalledWith("M", "up");
});

it.each<[EdgeSide, number[]]>([
  // Flush against M's screen rect (0,25)-(50,75); the ghost is 4x6 blocks = 20x30 px.
  ["up", [0, -5, 20, 30]],
  ["down", [0, 75, 20, 30]],
  ["left", [-20, 25, 20, 30]],
  ["right", [50, 25, 20, 30]],
])("draws the outline flush on the %s edge", (side, expected) => {
  render(<Host initial={at(side)} />);
  expect(box(ghostEl())).toEqual(expected);
});

// 5 px per block: +16 px is +3.2 blocks and -11 px is -2.2. The other axis moves too and must be ignored.
it.each<[EdgeSide, number, number, number]>([
  ["up", 16, 40, 3], ["up", -11, -40, -2],
  ["down", 16, -40, 3], ["down", -11, 40, -2],
  ["left", 40, 16, 3], ["left", -40, -11, -2],
  ["right", -40, 16, 3], ["right", 40, -11, -2],
])("reports the %s edge offset for a drag of (%i, %i) as %i, staying flush", (side, dx, dy, offset) => {
  render(<Host initial={at(side)} />);
  const before = box(ghostEl());
  drag(dx, dy);
  expect(offsets.mock.calls).toEqual([[offset]]);
  const after = box(ghostEl());
  const along = side === "up" || side === "down" ? 0 : 1;
  expect(after[along]).toBe(before[along]! + offset * 5);
  expect(after[1 - along]).toBe(before[1 - along]);
});

it("moves only in whole blocks, from the offset the drag started at", () => {
  render(<Host initial={at("up", 2)} />);
  drag(2, 0);
  expect(offsets).not.toHaveBeenCalled();
  drag(9, 0);
  expect(offsets.mock.calls).toEqual([[4]]);
});

it("moves one block per arrow key along the edge only", () => {
  render(<Host initial={at("left")} />);
  fireEvent.keyDown(ghostEl(), { key: "ArrowDown" });
  fireEvent.keyDown(ghostEl(), { key: "ArrowDown" });
  fireEvent.keyDown(ghostEl(), { key: "ArrowRight" });
  fireEvent.keyDown(ghostEl(), { key: "ArrowUp" });
  expect(offsets.mock.calls).toEqual([[1], [2], [1]]);
});

it.each<[number, boolean]>([[9, true], [10, false], [-3, true], [-4, false]])(
  "offset %i on a 10-wide edge with a 4-wide outline is valid: %s (a corner touch is not)", (offset, valid) => {
    render(<Host initial={at("up", offset)} />);
    expect(ghostEl().classList.contains("world-canvas__ghost--invalid")).toBe(!valid);
    expect(screen.getByRole("status").textContent).toBe(valid ? "" : "New map outline invalid: shares no edge");
    expect(ghostEl().getAttribute("aria-valuetext")).toBe(`Offset ${offset}${valid ? "" : ", invalid: shares no edge"}`);
  });

it("never moves the selected map, starts a marquee or pans while the outline is dragged", async () => {
  const host = render(<Host />);
  await clickMap(25);
  fireEvent.click(screen.getByRole("button", { name: "Add a map to the north of M" }));
  const selection = () => box(host.container.querySelector<HTMLElement>(".world-canvas__selection-outline")!);
  const before = selection();
  const el = ghostEl();
  for (const modifiers of [{ shiftKey: true }, { ctrlKey: true }, {}]) {
    fireEvent.mouseDown(el, { button: 0, ...modifiers });
    drag(15, 0);
    fireEvent.mouseMove(el, { clientX: 60, clientY: 60 });
    expect(host.container.querySelector(".world-canvas__marquee")).toBeNull();
    fireEvent.mouseUp(el);
  }
  expect(offsets).toHaveBeenCalled();
  expect(move).not.toHaveBeenCalled();
  expect(postPlacement).not.toHaveBeenCalled();
  expect(selection()).toEqual(before);
});

it.each(["handle", "outline"])("cancels on Escape from the %s and leaves the map selected", async (from) => {
  const host = render(<Host />);
  await clickMap(25);
  const handle = screen.getByRole("button", { name: "Add a map to the north of M" });
  fireEvent.click(handle);
  fireEvent.keyDown(from === "handle" ? handle : ghostEl(), { key: "Escape" });
  expect(cancelled).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("slider")).toBeNull();
  expect(host.container.querySelector(".world-canvas__selection-outline")?.getAttribute("data-map")).toBe("M");
  expect(document.activeElement).toBe(canvas());
});

it("keeps handles and outline on their edge while the view pans and zooms", async () => {
  render(<Host initial={at("right")} />);
  await clickMap(25);
  const handle = () => screen.getByRole("button", { name: "Add a map to the east of M" });
  expect([handle().style.left, handle().style.top]).toEqual(["50px", "50px"]);
  fireEvent.keyDown(canvas(), { key: "ArrowRight", ctrlKey: true });
  expect(box(ghostEl())[0]).toBe(parseFloat(handle().style.left));
  expect(box(ghostEl())[0]).not.toBe(50);
  fireEvent.wheel(ghostEl(), { deltaY: -1 });
  expect(box(ghostEl())[2]).toBeGreaterThan(20);
  expect(box(ghostEl())[0]).toBeCloseTo(parseFloat(handle().style.left));
});

it("adds nothing for an adapter without the slots", async () => {
  const host = render(<WorldSurface adapter={base} />);
  await clickMap(25);
  expect(host.container.querySelector(".world-canvas__edges")).toBeNull();
  expect(handleNames()).toEqual([]);
  expect(screen.queryByRole("status")).toBeNull();
});

it("offers all four sides on GBA and only unconnected sides on GBC", async () => {
  const slot: EdgeGhostSlot = { state: null, onPick: picked, onOffset: offsets, onCancel: cancelled };
  expect(createGbaWorldSurface().edgeHandles).toBeUndefined();
  expect(createGbcWorldSurface("day").edgeHandles).toBeUndefined();
  expect(await createGbaWorldSurface(slot).edgeHandles!("M")).toEqual(ALL);
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true,
    json: async () => ({ map: { connections: [{ direction: "north" }, { direction: "east" }] } }) })));
  expect(await createGbcWorldSurface("day", slot).edgeHandles!("New Bark")).toEqual(["down", "left"]);
  expect(fetch).toHaveBeenCalledWith("/api/map/New%20Bark");
});

it("shows only the offered sides, and says why when they cannot be read", async () => {
  const host = render(<Host sides={() => ["down"]} />);
  await clickMap(25);
  expect(handleNames()).toEqual(["Add a map to the south of M"]);
  host.unmount();
  const fail = (): never => { throw new Error("boom"); };
  render(<WorldSurface adapter={{ ...base, edgeHandles: fail, ghost: { state: null,
    onPick: picked, onOffset: offsets, onCancel: cancelled } }} />);
  await clickMap(25);
  expect(screen.getByRole("alert").textContent).toContain("boom");
});

/** jsdom has no `pointerId` on a MouseEvent. */
const finger = (el: Element, type: string, pointerId: number, x: number) => {
  const e = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: 100 });
  fireEvent(el, Object.defineProperty(e, "pointerId", { value: pointerId }));
};

it("ignores a second pointer while one is dragging", () => {
  render(<Host initial={at("up")} />);
  finger(ghostEl(), "pointerdown", 1, 100);
  finger(ghostEl(), "pointerdown", 2, 300);
  finger(ghostEl(), "pointerup", 2, 300);
  finger(ghostEl(), "pointermove", 1, 110);
  expect(offsets.mock.calls).toEqual([[2]]);
});

it("drops a drag when the host picks another side mid-gesture", async () => {
  render(<Host />);
  await clickMap(25);
  fireEvent.click(screen.getByRole("button", { name: "Add a map to the north of M" }));
  ghostEl().focus();
  finger(ghostEl(), "pointerdown", 1, 100);
  fireEvent.click(screen.getByRole("button", { name: "Add a map to the east of M" }));
  finger(ghostEl(), "pointermove", 1, 130);
  fireEvent.click(screen.getByRole("button", { name: "Add a map to the north of M" }));
  finger(ghostEl(), "pointermove", 1, 130);
  expect(offsets).not.toHaveBeenCalled();
  // A re-pick keeps the same element, so focus (and with it Escape) stays on the outline.
  expect(document.activeElement).toBe(ghostEl());
});

it("keeps a wheel over the overlay from also scrolling the page", () => {
  render(<Host initial={at("up")} />);
  expect(fireEvent.wheel(ghostEl(), { deltaY: -1 })).toBe(false);
});

it("builds the next pointer step on an arrow press made mid-drag", () => {
  render(<Host initial={at("up")} />);
  const el = ghostEl();
  pointer(el, "pointerdown", 100, 100);
  pointer(el, "pointermove", 110, 100);
  fireEvent.keyDown(el, { key: "ArrowRight" });
  pointer(el, "pointermove", 115, 100);
  expect(offsets.mock.calls).toEqual([[2], [3], [4]]);
});

it("keeps the grabbed block under the pointer when the keyboard pans mid-drag", () => {
  render(<Host initial={at("up")} />);
  const el = ghostEl();
  const grabbed = (x: number) => (x - box(el)[0]!) / (box(el)[2]! / 4);
  pointer(el, "pointerdown", 10, 100);
  pointer(el, "pointermove", 50, 100);
  const before = grabbed(50);
  const left = box(el)[0];
  fireEvent.keyDown(canvas(), { key: "ArrowRight", ctrlKey: true });
  // Whole blocks only, so the grab point can be off by up to half a block.
  expect(Math.abs(grabbed(50) - before)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(box(el)[0]! - left!)).toBeLessThanOrEqual(2.5);
  const calls = offsets.mock.calls.length;
  expect(calls).toBeGreaterThan(1);
  pointer(el, "pointermove", 50, 100);
  expect(offsets).toHaveBeenCalledTimes(calls);
});

it("keeps the grabbed block under the pointer when the wheel zooms mid-drag", () => {
  render(<Host initial={at("up")} />);
  const el = ghostEl();
  const grabbed = (x: number) => (x - box(el)[0]!) / (box(el)[2]! / 4);
  pointer(el, "pointerdown", 10, 100);
  pointer(el, "pointermove", 50, 100);
  const before = grabbed(50);
  for (let i = 0; i < 3; i++) fireEvent.wheel(el, { deltaY: -1, clientX: 50, clientY: 100 });
  const zoom = box(el)[2]! / 4;
  expect(zoom).toBeGreaterThan(6);
  // The pointer has not travelled since, so the offset must not change.
  pointer(el, "pointermove", 50, 100);
  pointer(el, "pointermove", 50 + 2 * zoom, 100);
  expect(offsets.mock.calls).toEqual([[8], [10]]);
  expect(grabbed(50 + 2 * zoom)).toBeCloseTo(before);
});
