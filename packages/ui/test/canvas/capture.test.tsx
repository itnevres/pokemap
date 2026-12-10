import { useRef, type ReactNode } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MapSurface, type MapSurfaceProps } from "../../src/canvas/MapSurface.js";
import type { MapSurfaceAdapter } from "../../src/canvas/mapSurfaceAdapter.js";
import type { SettledChain } from "../../src/shared/useStrokeChain.js";

// Plan 14A-4: a Dropper drag draws a marquee held in MapSurface and, on release, hands the shell the captured
// rectangle as the brush; a pencil brush draws a ghost of its footprint at the pointer, clipped at the map edge.
vi.mock("../../src/encounters/useMapEncounterSummaries.js", () => ({ useMapEncounterSummaries: () => ({ summaries: [], error: null }) }));
vi.mock("../../src/shared/EncounterBorder.js", () => ({ EncounterBorder: () => null }));

type Tool = { kind: "pencil" | "dropper" | "rect"; size?: { width: number; height: number } };
type Cell = { x: number; y: number };
type Rect = { x0: number; y0: number; x1: number; y1: number };
type Hover = { metatileId: number };
type Adapter = MapSurfaceAdapter<Tool, unknown, never, string, Hover>;
type Props = MapSurfaceProps<Tool, unknown, never, string, Hover>;

const context = { clearRect: vi.fn(), drawImage: vi.fn(), getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(128 * 112 * 4) })),
  putImageData: vi.fn(), save: vi.fn(), restore: vi.fn(), strokeRect: vi.fn(), fillRect: vi.fn(), setLineDash: vi.fn() };
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(0);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); });

// A 6x5 map of 16px cells inside a one-cell border ring: cell (cx,cy) spans client [16+16cx, 32+16cx).
function adapter(extra: Partial<Adapter> = {}): Adapter {
  return {
    geometry: { pixelWidth: 128, pixelHeight: 112, origin: { x: 16, y: 16 }, paintCellPx: 16, eventCellPx: 16, width: 6, height: 5 },
    blocks: [], skipFirstBlocksChange: false, imageUrl: (map) => `/${map}.png`, overlays: [],
    hoverAt: () => null, statusItems: () => [],
    paintBody: vi.fn(() => null), finishBody: vi.fn(() => null),
    findEventAt: () => null, eventPosition: () => null,
    dropperStamp: vi.fn((cell: Cell) => `one:${cell.x},${cell.y}`),
    captureStamp: vi.fn((r: Rect) => `cap:${r.x0},${r.y0},${r.x1},${r.y1}`),
    brushSize: vi.fn((tool: Tool) => (tool.kind === "pencil" ? tool.size ?? null : null)),
    encounters: { family: "gba", side: "right", band: 2, unitPx: 16, legendHint: "" }, ...extra,
  };
}
const session = () => ({ beginStroke: vi.fn(async () => {}), applyPaint: vi.fn(async () => {}), endStroke: vi.fn(async () => {}) });
function mount(extra: Partial<Props> = {}, wrap: (node: ReactNode) => ReactNode = (node) => node) {
  const register = vi.fn();
  const base: Props = { mapName: "A", adapter: adapter(), editSession: session(), activeTool: { kind: "dropper" },
    view: { zoom: 1, pan: { x: 0, y: 0 } }, onStrokeChain: register, ...extra };
  let props = base;
  const tree = () => wrap(<MapSurface {...props} />);
  const host = render(<>{tree()}</>);
  return { ...host, props: base, get canvas() { return host.container.querySelector("canvas")!; },
    get img() { return host.container.querySelector("img")!; },
    update(next: Partial<Props>) { props = { ...props, ...next }; host.rerender(<>{tree()}</>); },
    async settled() { const chain = register.mock.calls.find((call) => call[1])?.[0] as SettledChain;
      await act(async () => { await chain.settled(); }); } };
}
const px = (c: number) => 24 + 16 * c; // client coordinate of a cell's centre
const down = (canvas: HTMLCanvasElement, c: Cell) => fireEvent.mouseDown(canvas, { button: 0, buttons: 1, clientX: px(c.x), clientY: px(c.y) });
const move = (canvas: HTMLCanvasElement, c: Cell, buttons = 1) => fireEvent.mouseMove(canvas, { button: 0, buttons, clientX: px(c.x), clientY: px(c.y) });
const up = (canvas: HTMLCanvasElement, c: Cell) => fireEvent.mouseUp(canvas, { button: 0, buttons: 0, clientX: px(c.x), clientY: px(c.y) });
const rawMove = (canvas: HTMLCanvasElement, x: number, y: number) => fireEvent.mouseMove(canvas, { button: 0, buttons: 1, clientX: x, clientY: y });
const rawUp = (canvas: HTMLCanvasElement, x: number, y: number) => fireEvent.mouseUp(canvas, { button: 0, buttons: 0, clientX: x, clientY: y });
function pointer(canvas: HTMLCanvasElement, type: string) {
  const event = new Event(type, { bubbles: true });
  Object.defineProperties(event, { pointerId: { value: 7 }, button: { value: 0 } });
  fireEvent(canvas, event);
}
function capturePointer(canvas: HTMLCanvasElement) {
  Object.defineProperties(canvas, { setPointerCapture: { configurable: true, value: vi.fn() },
    hasPointerCapture: { configurable: true, value: () => true }, releasePointerCapture: { configurable: true, value: vi.fn() } });
  pointer(canvas, "pointerdown");
}

describe("Dropper capture drag", () => {
  it("a drag from (2,2) to (4,3) hands the shell the captured 3x2 rectangle once, on release", () => {
    const pick = vi.fn(); const host = mount({ onDropperPick: pick });
    down(host.canvas, { x: 2, y: 2 }); move(host.canvas, { x: 3, y: 3 }); move(host.canvas, { x: 4, y: 3 });
    expect(pick).not.toHaveBeenCalled();
    up(host.canvas, { x: 4, y: 3 });
    expect(host.props.adapter.captureStamp).toHaveBeenCalledWith({ x0: 2, y0: 2, x1: 4, y1: 3 });
    expect(pick.mock.calls).toEqual([["cap:2,2,4,3"]]);
  });
  it("the reverse drag (4,3) to (2,2), and a mixed-direction drag, capture the same rectangle", () => {
    const pick = vi.fn(); const host = mount({ onDropperPick: pick });
    down(host.canvas, { x: 4, y: 3 }); move(host.canvas, { x: 2, y: 2 }); up(host.canvas, { x: 2, y: 2 });
    down(host.canvas, { x: 4, y: 2 }); move(host.canvas, { x: 2, y: 3 }); up(host.canvas, { x: 2, y: 3 });
    expect(pick.mock.calls).toEqual([["cap:2,2,4,3"], ["cap:2,2,4,3"]]);
  });
  it("a one-cell drag keeps today's single-cell pick through dropperStamp", () => {
    const pick = vi.fn(); const host = mount({ onDropperPick: pick });
    down(host.canvas, { x: 3, y: 1 }); up(host.canvas, { x: 3, y: 1 });
    expect(host.props.adapter.dropperStamp).toHaveBeenCalledWith({ x: 3, y: 1 });
    expect(host.props.adapter.captureStamp).not.toHaveBeenCalled();
    expect(pick.mock.calls).toEqual([["one:3,1"]]);
  });
  it("a drag that returns to its start cell is a one-cell pick", () => {
    const pick = vi.fn(); const host = mount({ onDropperPick: pick });
    down(host.canvas, { x: 3, y: 1 }); move(host.canvas, { x: 4, y: 2 }); move(host.canvas, { x: 3, y: 1 }); up(host.canvas, { x: 3, y: 1 });
    expect(pick.mock.calls).toEqual([["one:3,1"]]);
  });
  it("starts no stroke, and a press outside the map starts no capture", async () => {
    const pick = vi.fn(); const host = mount({ onDropperPick: pick });
    fireEvent.mouseDown(host.canvas, { button: 0, buttons: 1, clientX: 2, clientY: 2 });
    rawMove(host.canvas, px(3), px(3)); up(host.canvas, { x: 3, y: 3 });
    down(host.canvas, { x: 1, y: 1 }); move(host.canvas, { x: 2, y: 2 }); up(host.canvas, { x: 2, y: 2 });
    await host.settled();
    expect(pick.mock.calls).toEqual([["cap:1,1,2,2"]]);
    expect(host.props.editSession!.beginStroke).not.toHaveBeenCalled();
  });
  it("a release outside the canvas, in Chromium's order, commits once with the end clamped to the map", () => {
    const pick = vi.fn(); const host = mount({ onDropperPick: pick });
    capturePointer(host.canvas); down(host.canvas, { x: 1, y: 1 }); rawMove(host.canvas, 400, -90);
    pointer(host.canvas, "pointerup"); rawUp(host.canvas, 400, -90);
    pointer(host.canvas, "lostpointercapture"); fireEvent.mouseLeave(host.canvas);
    rawUp(host.canvas, 400, -90);
    expect(pick.mock.calls).toEqual([["cap:1,0,5,1"]]);
  });
  it("without pointer capture, leaving the canvas abandons the capture and the later release commits nothing", () => {
    const pick = vi.fn(); const host = mount({ onDropperPick: pick });
    down(host.canvas, { x: 1, y: 1 }); move(host.canvas, { x: 3, y: 3 }); fireEvent.mouseLeave(host.canvas);
    up(host.canvas, { x: 3, y: 3 });
    expect(pick).not.toHaveBeenCalled();
  });
  it.each(["pointercancel", "lostpointercapture"])("%s mid-drag abandons the capture", (type) => {
    const pick = vi.fn(); const host = mount({ onDropperPick: pick });
    capturePointer(host.canvas); down(host.canvas, { x: 1, y: 1 }); move(host.canvas, { x: 3, y: 3 });
    pointer(host.canvas, type); up(host.canvas, { x: 3, y: 3 });
    expect(pick).not.toHaveBeenCalled();
  });
  it("a map switch mid-drag drops the capture", () => {
    const pick = vi.fn(); const host = mount({ onDropperPick: pick });
    down(host.canvas, { x: 1, y: 1 }); move(host.canvas, { x: 3, y: 3 });
    host.update({ mapName: "B" }); up(host.canvas, { x: 3, y: 3 });
    expect(pick).not.toHaveBeenCalled();
  });
  it("moves with no button held never extend the capture", () => {
    const pick = vi.fn(); const host = mount({ onDropperPick: pick });
    down(host.canvas, { x: 1, y: 1 }); move(host.canvas, { x: 4, y: 4 }, 0); up(host.canvas, { x: 1, y: 1 });
    expect(pick.mock.calls).toEqual([["one:1,1"]]);
  });
  it("a read-only surface (no session) captures nothing", () => {
    const pick = vi.fn(); const host = mount({ onDropperPick: pick, editSession: undefined });
    down(host.canvas, { x: 1, y: 1 }); move(host.canvas, { x: 3, y: 3 }); up(host.canvas, { x: 3, y: 3 });
    expect(pick).not.toHaveBeenCalled();
  });
});

describe("capture ownership (review fixes)", () => {
  it("switching tool mid-drag ends the capture: the release picks nothing, and no stale rectangle returns", () => {
    const pick = vi.fn(); const host = mount({ onDropperPick: pick });
    down(host.canvas, { x: 1, y: 1 }); move(host.canvas, { x: 3, y: 3 });
    host.update({ activeTool: { kind: "pencil" } }); up(host.canvas, { x: 3, y: 3 });
    host.update({ activeTool: { kind: "dropper" } }); up(host.canvas, { x: 3, y: 3 });
    expect(pick).not.toHaveBeenCalled();
  });
  it("losing the edit session mid-drag ends the capture", () => {
    const pick = vi.fn(); const host = mount({ onDropperPick: pick });
    down(host.canvas, { x: 1, y: 1 }); move(host.canvas, { x: 3, y: 3 });
    host.update({ editSession: undefined }); up(host.canvas, { x: 3, y: 3 });
    expect(pick).not.toHaveBeenCalled();
  });
  it("only the primary button's release commits: a right-button release mid-drag does not", () => {
    const pick = vi.fn(); const host = mount({ onDropperPick: pick });
    down(host.canvas, { x: 1, y: 1 }); move(host.canvas, { x: 3, y: 3 });
    fireEvent.mouseUp(host.canvas, { button: 2, buttons: 1, clientX: px(3), clientY: px(3) });
    expect(pick).not.toHaveBeenCalled();
    move(host.canvas, { x: 4, y: 3 }); up(host.canvas, { x: 4, y: 3 });
    expect(pick.mock.calls).toEqual([["cap:1,1,4,3"]]);
  });
  it("a right-button release keeps the pointer capture, so leaving the canvas does not abandon the drag", () => {
    const pick = vi.fn(); const host = mount({ onDropperPick: pick });
    capturePointer(host.canvas); down(host.canvas, { x: 1, y: 1 }); move(host.canvas, { x: 3, y: 3 });
    fireEvent.mouseUp(host.canvas, { button: 2, buttons: 1, clientX: px(3), clientY: px(3) });
    fireEvent.mouseLeave(host.canvas); rawMove(host.canvas, 400, 400); rawUp(host.canvas, 400, 400);
    expect(pick.mock.calls).toEqual([["cap:1,1,5,4"]]);
  });
  it("the hover readout keeps tracking while the capture drags", () => {
    const hoverAt = vi.fn(() => null); const host = mount({ onDropperPick: vi.fn(), adapter: adapter({ hoverAt }) });
    down(host.canvas, { x: 1, y: 1 }); hoverAt.mockClear();
    move(host.canvas, { x: 2, y: 2 }); move(host.canvas, { x: 3, y: 3 });
    expect(hoverAt).toHaveBeenCalledTimes(2);
  });
});

describe("marquee drawing", () => {
  it("draws the cell rectangle under the drag on the stage, tracking the pointer, and clears on release", () => {
    const host = mount({ onDropperPick: vi.fn() }); fireEvent.load(host.img);
    down(host.canvas, { x: 1, y: 1 }); context.strokeRect.mockClear(); context.fillRect.mockClear();
    move(host.canvas, { x: 3, y: 2 });
    expect(context.strokeRect.mock.calls.at(-1)).toEqual([32, 32, 48, 32]);
    expect(context.fillRect.mock.calls.at(-1)).toEqual([32, 32, 48, 32]);
    move(host.canvas, { x: 0, y: 0 });
    expect(context.strokeRect.mock.calls.at(-1)).toEqual([16, 16, 32, 32]);
    up(host.canvas, { x: 0, y: 0 }); context.strokeRect.mockClear();
    move(host.canvas, { x: 2, y: 2 }, 0);
    expect(context.strokeRect).not.toHaveBeenCalled();
  });
  it("a marquee dragged past the map edge stops at the map edge", () => {
    const host = mount({ onDropperPick: vi.fn() }); fireEvent.load(host.img);
    capturePointer(host.canvas); down(host.canvas, { x: 4, y: 3 }); context.strokeRect.mockClear();
    rawMove(host.canvas, 500, 500);
    expect(context.strokeRect.mock.calls.at(-1)).toEqual([80, 64, 32, 32]);
  });
});

describe("shell isolation (S13)", () => {
  it("a drag changes no shell-visible state: no shell render, no callback before release", () => {
    let shellRenders = 0; let spyRenders = 0;
    const Spy = () => { spyRenders++; return null; };
    const Shell = ({ children }: { children: ReactNode }) => { const count = useRef(0); count.current++; shellRenders++; return <><Spy />{children}</>; };
    const pick = vi.fn(), view = vi.fn(), select = vi.fn(), hoverId = vi.fn();
    const host = mount({ onDropperPick: pick, onViewChange: view, onSelectEvent: select, onHoverMetatile: hoverId },
      (node) => <Shell>{node}</Shell>);
    const baseline = { shell: shellRenders, spy: spyRenders }; const calls = hoverId.mock.calls.length;
    down(host.canvas, { x: 1, y: 1 }); move(host.canvas, { x: 2, y: 1 }); move(host.canvas, { x: 3, y: 2 }); move(host.canvas, { x: 4, y: 3 });
    expect(shellRenders).toBe(baseline.shell); expect(spyRenders).toBe(baseline.spy);
    expect(pick).not.toHaveBeenCalled(); expect(view).not.toHaveBeenCalled(); expect(hoverId.mock.calls.length).toBe(calls);
    up(host.canvas, { x: 4, y: 3 });
    expect(pick).toHaveBeenCalledTimes(1);
  });
});

describe("ghost of the pencil brush", () => {
  const pencil = (width: number, height: number): Partial<Props> => ({ activeTool: { kind: "pencil", size: { width, height } } });
  const ghostAt = (host: ReturnType<typeof mount>, c: Cell) => { context.strokeRect.mockClear(); move(host.canvas, c, 0); return context.strokeRect.mock.calls.at(-1); };
  it("outlines the whole footprint at the pointer cell, top-left anchored", () => {
    const host = mount(pencil(2, 2)); fireEvent.load(host.img);
    expect(ghostAt(host, { x: 2, y: 1 })).toEqual([48, 32, 32, 32]);
    expect(context.fillRect.mock.calls.at(-1)).toEqual([48, 32, 32, 32]);
    expect(ghostAt(host, { x: 0, y: 0 })).toEqual([16, 16, 32, 32]);
  });
  it("clips at the right edge, the bottom edge and the corner", () => {
    const host = mount(pencil(2, 2)); fireEvent.load(host.img);
    expect(ghostAt(host, { x: 5, y: 1 })).toEqual([96, 32, 16, 32]);
    expect(ghostAt(host, { x: 2, y: 4 })).toEqual([48, 80, 32, 16]);
    expect(ghostAt(host, { x: 5, y: 4 })).toEqual([96, 80, 16, 16]);
  });
  it("a brush larger than the map is clipped to the map", () => {
    const host = mount(pencil(99, 99)); fireEvent.load(host.img);
    expect(ghostAt(host, { x: 1, y: 1 })).toEqual([32, 32, 80, 64]);
  });
  it("is gone after the pointer leaves, outside the map, with another tool, with no brush, and with no session", () => {
    const host = mount(pencil(2, 2)); fireEvent.load(host.img);
    ghostAt(host, { x: 2, y: 1 }); context.strokeRect.mockClear(); fireEvent.mouseLeave(host.canvas);
    expect(context.strokeRect).not.toHaveBeenCalled();
    host.update(pencil(2, 2)); context.strokeRect.mockClear();
    fireEvent.mouseMove(host.canvas, { button: 0, buttons: 0, clientX: 4, clientY: 4 });
    expect(context.strokeRect).not.toHaveBeenCalled();
    host.update({ activeTool: { kind: "rect" } }); expect(ghostAt(host, { x: 2, y: 1 })).toBeUndefined();
    host.update({ activeTool: { kind: "pencil" } }); expect(ghostAt(host, { x: 2, y: 1 })).toBeUndefined();
    host.update({ ...pencil(2, 2), editSession: undefined }); expect(ghostAt(host, { x: 2, y: 1 })).toBeUndefined();
  });
  it("appears when the pencil is picked under a stationary pointer, and follows a pan without a mouse move", () => {
    const host = mount({ activeTool: { kind: "rect" } }); fireEvent.load(host.img);
    move(host.canvas, { x: 2, y: 1 }, 0); context.strokeRect.mockClear();
    host.update(pencil(2, 2));
    expect(context.strokeRect.mock.calls.at(-1)).toEqual([48, 32, 32, 32]);
    host.update({ view: { zoom: 1, pan: { x: 16, y: 0 } } });
    expect(context.strokeRect.mock.calls.at(-1)).toEqual([48, 32, 32, 32]); // pointer now over cell (1,1): 16+16+16
  });
  it("follows the pointer without a stroke, and a map switch clears it", () => {
    const host = mount(pencil(2, 1)); fireEvent.load(host.img);
    ghostAt(host, { x: 2, y: 1 });
    host.update({ mapName: "B" }); context.strokeRect.mockClear();
    fireEvent.load(host.img);
    expect(context.strokeRect).not.toHaveBeenCalled();
  });
});
