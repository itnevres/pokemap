import { useEffect, useRef, useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MapSurface, type MapSurfaceProps } from "../../src/canvas/MapSurface.js";
import type { MapSurfaceAdapter } from "../../src/canvas/mapSurfaceAdapter.js";
import { useRestoreFocus } from "../../src/shared/dialogFocus.js";
import { useEventPlacement } from "../../src/shared/AddEventBar.js";
import type { SettledChain } from "../../src/shared/useStrokeChain.js";

// Plan 14A-4b: the map canvas is keyboard-operable. A focusable canvas with the label "Map canvas, cell X,Y" holds a
// clamped cell cursor; Arrow moves it (scrolling it into view), Ctrl+Arrow pans without moving it, Enter applies the
// active tool at the cursor, Escape cancels an anchor only, and focus comes back after a menu or dialog closes.
vi.mock("../../src/encounters/useMapEncounterSummaries.js", () => ({ useMapEncounterSummaries: () => ({ summaries: [], error: null }) }));
vi.mock("../../src/shared/EncounterBorder.js", () => ({ EncounterBorder: () => null }));

type Kind = "pencil" | "collision" | "bucket" | "rect" | "shift" | "dropper" | "sign" | "editBlock";
type Tool = { kind: Kind };
type Cell = { x: number; y: number };
type Rect = { x0: number; y0: number; x1: number; y1: number };
type Hover = { metatileId: number };
type Body = { tool: string; cell?: Cell; start?: Cell; end?: Cell };
type Adapter = MapSurfaceAdapter<Tool, Body, never, string, Hover>;
type Props = MapSurfaceProps<Tool, Body, never, string, Hover>;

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
    paintBody: vi.fn((tool: Tool, cell: Cell) => (tool.kind === "rect" || tool.kind === "shift" ? null : { tool: tool.kind, cell })),
    finishBody: vi.fn((tool: Tool, start: Cell, end: Cell) => (tool.kind === "rect" || tool.kind === "shift" ? { tool: tool.kind, start, end } : null)),
    findEventAt: () => null, eventPosition: () => null,
    dropperStamp: vi.fn((cell: Cell) => `one:${cell.x},${cell.y}`),
    captureStamp: vi.fn((r: Rect) => `cap:${r.x0},${r.y0},${r.x1},${r.y1}`),
    brushSize: () => null,
    encounters: { family: "gba", side: "right", band: 2, unitPx: 16, legendHint: "" }, ...extra,
  };
}
const session = () => ({ beginStroke: vi.fn(async () => {}), applyPaint: vi.fn(async (_body: Body) => {}), endStroke: vi.fn(async () => {}) });
function mount(extra: Partial<Props> = {}) {
  const register = vi.fn();
  let props: Props = { mapName: "A", adapter: adapter(), editSession: session(), activeTool: { kind: "pencil" },
    view: { zoom: 1, pan: { x: 0, y: 0 } }, onStrokeChain: register, ...extra };
  const host = render(<MapSurface {...props} />);
  return { ...host, get props() { return props; }, get canvas() { return host.container.querySelector("canvas")!; },
    get img() { return host.container.querySelector("img")!; },
    update(next: Partial<Props>) { props = { ...props, ...next }; host.rerender(<MapSurface {...props} />); },
    async settled() { const chain = register.mock.calls.find((call) => call[1])?.[0] as SettledChain;
      await act(async () => { await chain.settled(); }); } };
}
const label = (canvas: HTMLCanvasElement) => canvas.getAttribute("aria-label");
/** fireEvent returns false when a handler called preventDefault. */
const key = (canvas: HTMLElement, name: string, mods: { ctrlKey?: boolean; shiftKey?: boolean } = {}) =>
  fireEvent.keyDown(canvas, { key: name, ...mods });
const keys = (canvas: HTMLElement, ...names: string[]) => names.forEach((name) => key(canvas, name));
const lastStroke = () => context.strokeRect.mock.lastCall;

describe("focus and name", () => {
  it("the canvas is a tab stop whose accessible name is the cursor cell, starting at 0,0", () => {
    const host = mount();
    expect(host.canvas.tabIndex).toBe(0);
    expect(label(host.canvas)).toBe("Map canvas, cell 0,0");
    host.canvas.focus();
    expect(document.activeElement).toBe(host.canvas);
  });
  it("the name follows the cursor after every Arrow press, and a map switch resets it", () => {
    const host = mount();
    key(host.canvas, "ArrowRight"); expect(label(host.canvas)).toBe("Map canvas, cell 1,0");
    key(host.canvas, "ArrowDown"); expect(label(host.canvas)).toBe("Map canvas, cell 1,1");
    key(host.canvas, "ArrowDown"); key(host.canvas, "ArrowLeft"); expect(label(host.canvas)).toBe("Map canvas, cell 0,2");
    key(host.canvas, "ArrowUp"); expect(label(host.canvas)).toBe("Map canvas, cell 0,1");
    host.update({ mapName: "B" });
    expect(label(host.canvas)).toBe("Map canvas, cell 0,0");
  });
  it("the Arrow keys clamp at all four edges", () => {
    const host = mount();
    keys(host.canvas, "ArrowLeft", "ArrowUp"); expect(label(host.canvas)).toBe("Map canvas, cell 0,0");
    for (let i = 0; i < 9; i++) key(host.canvas, "ArrowRight");
    for (let i = 0; i < 9; i++) key(host.canvas, "ArrowDown");
    expect(label(host.canvas)).toBe("Map canvas, cell 5,4");
    keys(host.canvas, "ArrowRight", "ArrowDown"); expect(label(host.canvas)).toBe("Map canvas, cell 5,4");
  });
  it("an Arrow key never scrolls the page: the press is claimed", () => {
    const host = mount();
    expect(key(host.canvas, "ArrowRight")).toBe(false);
  });
  it("Space does nothing on every tool: no cursor move, no edit, no pick, key left alone", () => {
    for (const kind of ["pencil", "collision", "bucket", "rect", "shift", "dropper", "sign", "editBlock"] as Kind[]) {
      const [pick, sign, edit] = [vi.fn(), vi.fn(), vi.fn()];
      const s = session();
      const host = mount({ activeTool: { kind }, editSession: s, onDropperPick: pick, onSignPick: sign, onEditBlock: edit });
      expect(key(host.canvas, " ")).toBe(true);
      expect(label(host.canvas)).toBe("Map canvas, cell 0,0");
      expect([pick, sign, edit, s.beginStroke, s.applyPaint, s.endStroke].every((spy) => spy.mock.calls.length === 0)).toBe(true);
      cleanup();
    }
  });
});

describe("scrolling and panning", () => {
  function sized() {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(160);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(128);
  }
  afterEach(() => { vi.unstubAllGlobals(); });
  // Zoom 4: the map image is 512x448 screen px in a 160x128 viewport, cell (cx,cy) spans [64+64cx, 128+64cx).
  it("an Arrow that leaves the viewport scrolls the cell fully into view, the minimum distance", () => {
    sized();
    const onViewChange = vi.fn();
    const host = mount({ view: { zoom: 4, pan: { x: 0, y: 0 } }, onViewChange });
    key(host.canvas, "ArrowRight"); // cell (1,0) right edge 192 > 160
    expect(onViewChange).toHaveBeenLastCalledWith({ zoom: 4, pan: { x: -32, y: 0 } });
    key(host.canvas, "ArrowDown"); // cell (1,1) bottom edge 192 > 128
    expect(onViewChange).toHaveBeenLastCalledWith({ zoom: 4, pan: { x: -32, y: -64 } });
  });
  it("a cursor that stays visible leaves the view alone", () => {
    sized();
    const onViewChange = vi.fn();
    const host = mount({ view: { zoom: 1, pan: { x: 0, y: 0 } }, onViewChange });
    keys(host.canvas, "ArrowRight", "ArrowDown", "ArrowRight");
    expect(onViewChange).not.toHaveBeenCalled();
  });
  it("Ctrl+Arrow pans the view in the arrow's direction and leaves the cursor and the label alone", () => {
    sized();
    const onViewChange = vi.fn();
    const host = mount({ view: { zoom: 2, pan: { x: 10, y: 20 } }, onViewChange });
    expect(key(host.canvas, "ArrowRight", { ctrlKey: true })).toBe(false);
    expect(onViewChange).toHaveBeenLastCalledWith({ zoom: 2, pan: { x: 10 - 64, y: 20 } });
    key(host.canvas, "ArrowLeft", { ctrlKey: true }); expect(onViewChange).toHaveBeenLastCalledWith({ zoom: 2, pan: { x: 74, y: 20 } });
    key(host.canvas, "ArrowDown", { ctrlKey: true }); expect(onViewChange).toHaveBeenLastCalledWith({ zoom: 2, pan: { x: 10, y: -44 } });
    key(host.canvas, "ArrowUp", { ctrlKey: true }); expect(onViewChange).toHaveBeenLastCalledWith({ zoom: 2, pan: { x: 10, y: 84 } });
    expect(label(host.canvas)).toBe("Map canvas, cell 0,0");
  });
});

describe("Enter applies the active tool at the cursor", () => {
  it.each(["pencil", "collision", "bucket"] as Kind[])("%s paints the cursor cell as one stroke", async (kind) => {
    const s = session(); const host = mount({ activeTool: { kind }, editSession: s });
    keys(host.canvas, "ArrowRight", "ArrowRight", "ArrowDown", "Enter");
    await host.settled();
    expect(s.beginStroke).toHaveBeenCalledTimes(1);
    expect(s.applyPaint.mock.calls).toEqual([[{ tool: kind, cell: { x: 2, y: 1 } }]]);
    expect(s.endStroke).toHaveBeenCalledTimes(1);
  });
  it("with no edit session Enter paints nothing", async () => {
    const host = mount({ editSession: undefined });
    key(host.canvas, "Enter");
    expect(host.props.adapter.paintBody).not.toHaveBeenCalled();
  });
  it.each(["rect", "shift"] as Kind[])("%s: the first Enter anchors, Arrow moves the far corner, the second Enter commits once", async (kind) => {
    const s = session(); const host = mount({ activeTool: { kind }, editSession: s });
    keys(host.canvas, "ArrowRight", "ArrowDown", "Enter");
    expect(s.beginStroke).not.toHaveBeenCalled();
    keys(host.canvas, "ArrowRight", "ArrowRight", "ArrowDown");
    expect(s.beginStroke).not.toHaveBeenCalled();
    key(host.canvas, "Enter");
    await host.settled();
    expect(host.props.adapter.finishBody).toHaveBeenCalledWith({ kind }, { x: 1, y: 1 }, { x: 3, y: 2 });
    expect(s.applyPaint.mock.calls).toEqual([[{ tool: kind, start: { x: 1, y: 1 }, end: { x: 3, y: 2 } }]]);
    expect(s.endStroke).toHaveBeenCalledTimes(1);
  });
  it("after a rect commit the next Enter anchors a new rectangle", async () => {
    const s = session(); const host = mount({ activeTool: { kind: "rect" }, editSession: s });
    keys(host.canvas, "Enter", "ArrowRight", "Enter");
    await host.settled();
    key(host.canvas, "Enter");
    expect(host.props.adapter.finishBody).toHaveBeenCalledTimes(1);
  });
  it("Dropper: a bare Enter picks the one cell at the cursor", () => {
    const pick = vi.fn(); const host = mount({ activeTool: { kind: "dropper" }, onDropperPick: pick });
    keys(host.canvas, "ArrowRight", "ArrowDown", "ArrowDown", "Enter");
    expect(host.props.adapter.dropperStamp).toHaveBeenCalledWith({ x: 1, y: 2 });
    expect(pick.mock.calls).toEqual([["one:1,2"]]);
  });
  it("Dropper: Shift+Arrow twice then Enter captures a 3-cell-wide brush, once", () => {
    const pick = vi.fn(); const host = mount({ activeTool: { kind: "dropper" }, onDropperPick: pick });
    key(host.canvas, "ArrowDown");
    key(host.canvas, "ArrowRight", { shiftKey: true }); key(host.canvas, "ArrowRight", { shiftKey: true });
    expect(pick).not.toHaveBeenCalled();
    key(host.canvas, "Enter");
    expect(host.props.adapter.captureStamp).toHaveBeenCalledWith({ x0: 0, y0: 1, x1: 2, y1: 1 });
    expect(pick.mock.calls).toEqual([["cap:0,1,2,1"]]);
  });
  it("Dropper: the selection grows, shrinks and turns the corner with Shift+Arrow and sorts its corners", () => {
    const pick = vi.fn(); const host = mount({ activeTool: { kind: "dropper" }, onDropperPick: pick });
    keys(host.canvas, "ArrowRight", "ArrowRight", "ArrowDown", "ArrowDown");
    key(host.canvas, "ArrowLeft", { shiftKey: true }); key(host.canvas, "ArrowLeft", { shiftKey: true }); key(host.canvas, "ArrowUp", { shiftKey: true });
    key(host.canvas, "ArrowRight", { shiftKey: true });
    key(host.canvas, "Enter");
    expect(pick.mock.calls).toEqual([["cap:1,1,2,2"]]);
  });
  it("Dropper: a plain Arrow with a selection open moves the far corner too", () => {
    const pick = vi.fn(); const host = mount({ activeTool: { kind: "dropper" }, onDropperPick: pick });
    key(host.canvas, "ArrowRight", { shiftKey: true }); key(host.canvas, "ArrowDown");
    key(host.canvas, "Enter");
    expect(pick.mock.calls).toEqual([["cap:0,0,1,1"]]);
  });
  it("Dropper: Enter after a pick starts clean, and without an edit session nothing is picked", () => {
    const pick = vi.fn(); const host = mount({ activeTool: { kind: "dropper" }, onDropperPick: pick });
    key(host.canvas, "ArrowRight", { shiftKey: true }); key(host.canvas, "Enter"); key(host.canvas, "Enter");
    expect(pick.mock.calls).toEqual([["cap:0,0,1,0"], ["one:1,0"]]);
    host.update({ editSession: undefined }); pick.mockClear();
    key(host.canvas, "Enter");
    expect(pick).not.toHaveBeenCalled();
  });
  it("Sign Enter opens at the cursor's event cell with the cell's screen rectangle", () => {
    const sign = vi.fn(); const host = mount({ activeTool: { kind: "sign" }, onSignPick: sign });
    keys(host.canvas, "ArrowRight", "ArrowRight", "ArrowDown", "Enter");
    expect(sign).toHaveBeenCalledTimes(1);
    expect(sign.mock.calls[0]!.slice(0, 2)).toEqual([2, 1]);
    expect(sign.mock.calls[0]![2]).toBeTruthy();
  });
  it("Edit block Enter opens the editor at the cursor cell, and respects a disabled reason", () => {
    const edit = vi.fn(); const reason = vi.fn((): string | null => null);
    const host = mount({ activeTool: { kind: "editBlock" }, onEditBlock: edit, editBlockDisabledReason: reason });
    keys(host.canvas, "ArrowDown", "ArrowRight", "Enter");
    expect(edit.mock.calls).toEqual([[{ x: 1, y: 1 }]]);
    reason.mockReturnValue("Save first"); key(host.canvas, "Enter");
    expect(edit).toHaveBeenCalledTimes(1);
  });
  it("Add Event placing: Enter places at the cursor cell", () => {
    const pick = vi.fn(); const host = mount({ activeTool: null, placing: "warp" as never, onEventPick: pick });
    keys(host.canvas, "ArrowRight", "ArrowDown", "ArrowDown", "Enter");
    expect(pick.mock.calls[0]!.slice(0, 2)).toEqual([1, 2]);
  });
  it("with no tool Enter does nothing", () => {
    const s = session(); const host = mount({ activeTool: null, editSession: s });
    key(host.canvas, "Enter");
    expect(s.beginStroke).not.toHaveBeenCalled();
  });
});

describe("the cursor, the selection and the ghost are drawn on the stage", () => {
  it("the keyboard selection draws its rectangle exactly like the mouse marquee, anchor to cursor", () => {
    const host = mount({ activeTool: { kind: "dropper" } }); fireEvent.load(host.img);
    keys(host.canvas, "ArrowDown");
    key(host.canvas, "ArrowRight", { shiftKey: true }); key(host.canvas, "ArrowRight", { shiftKey: true });
    expect(lastStroke()).toEqual([16, 32, 48, 16]);
    expect(context.fillRect.mock.lastCall).toEqual([16, 32, 48, 16]);
  });
  it("a Rect anchor draws its rectangle to the cursor and Escape erases it", () => {
    const host = mount({ activeTool: { kind: "rect" } }); fireEvent.load(host.img);
    keys(host.canvas, "Enter", "ArrowRight", "ArrowDown");
    expect(lastStroke()).toEqual([16, 16, 32, 32]);
    context.strokeRect.mockClear(); context.fillRect.mockClear();
    key(host.canvas, "Escape");
    const after = lastStroke();
    expect(after === undefined || after[2] !== 32 || after[3] !== 32).toBe(true);
  });
  it("the pencil brush ghost follows the keyboard cursor, clipped at the edge", () => {
    const host = mount({ adapter: adapter({ brushSize: () => ({ width: 2, height: 2 }) }) }); fireEvent.load(host.img);
    host.canvas.focus();
    key(host.canvas, "ArrowRight");
    expect(lastStroke()).toEqual([32, 16, 32, 32]);
    for (let i = 0; i < 4; i++) key(host.canvas, "ArrowRight");
    keys(host.canvas, "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown");
    expect(lastStroke()).toEqual([96, 80, 16, 16]);
  });
  it("a focused canvas outlines the cursor cell so a keyboard user sees where Enter acts", () => {
    const host = mount(); fireEvent.load(host.img);
    host.canvas.focus();
    keys(host.canvas, "ArrowRight", "ArrowDown");
    expect(lastStroke()).toEqual([32, 32, 16, 16]);
  });
});

describe("Escape cancels an anchor or selection only", () => {
  const spy = (host: { canvas: HTMLCanvasElement }) => {
    const heard = vi.fn(); window.addEventListener("keydown", heard, true);
    return { heard, off: () => window.removeEventListener("keydown", heard, true) };
  };
  it("with an anchor Escape clears it and is claimed: a capture-phase listener registered later never hears it", () => {
    const s = session(); const host = mount({ activeTool: { kind: "rect" }, editSession: s });
    const { heard, off } = spy(host);
    keys(host.canvas, "Enter", "ArrowRight");
    expect(key(host.canvas, "Escape")).toBe(false);
    expect(heard.mock.calls.filter(([event]) => (event as KeyboardEvent).key === "Escape")).toHaveLength(0);
    key(host.canvas, "Enter"); // anchors afresh, does not commit the stale rectangle
    expect(host.props.adapter.finishBody).not.toHaveBeenCalled();
    off();
  });
  it("with no anchor Escape is left alone and reaches every other listener", () => {
    const host = mount({ activeTool: { kind: "rect" } });
    const { heard, off } = spy(host);
    expect(key(host.canvas, "Escape")).toBe(true);
    expect(heard.mock.calls.filter(([event]) => (event as KeyboardEvent).key === "Escape")).toHaveLength(1);
    off();
  });
  it("a Dropper selection is cancelled the same way, and the next Enter is a one-cell pick", () => {
    const pick = vi.fn(); const host = mount({ activeTool: { kind: "dropper" }, onDropperPick: pick });
    key(host.canvas, "ArrowRight", { shiftKey: true });
    expect(key(host.canvas, "Escape")).toBe(false);
    key(host.canvas, "Enter");
    expect(pick.mock.calls).toEqual([["one:1,0"]]);
  });
  it("a dialog over the canvas keeps its own Escape: the dialog hears it unclaimed and the anchor survives", () => {
    const host = mount({ activeTool: { kind: "rect" } });
    keys(host.canvas, "Enter", "ArrowRight");
    const modal = document.createElement("div"); modal.setAttribute("aria-modal", "true");
    const button = document.createElement("button"); modal.append(button); document.body.append(modal); button.focus();
    const dialogHeard = vi.fn((event: Event) => { expect(event.defaultPrevented).toBe(false); });
    modal.addEventListener("keydown", dialogHeard);
    fireEvent.keyDown(button, { key: "Escape" });
    expect(dialogHeard).toHaveBeenCalledTimes(1);
    // The same press made ON the canvas while a dialog is up is not claimed either.
    expect(key(host.canvas, "Escape")).toBe(true);
    modal.remove();
    key(host.canvas, "Enter"); // the anchor is still there: this commits
    expect(host.props.adapter.finishBody).toHaveBeenCalledTimes(1);
  });
  it("Escape during a mouse Dropper drag cancels the marquee at once and for good: the release picks nothing", () => {
    const pick = vi.fn(); const host = mount({ activeTool: { kind: "dropper" }, onDropperPick: pick }); fireEvent.load(host.img);
    host.canvas.focus();
    fireEvent.mouseDown(host.canvas, { button: 0, buttons: 1, clientX: 40, clientY: 40 });
    fireEvent.mouseMove(host.canvas, { button: 0, buttons: 1, clientX: 72, clientY: 56 });
    expect(lastStroke()).toEqual([32, 32, 48, 32]);
    context.strokeRect.mockClear();
    expect(key(host.canvas, "Escape")).toBe(false);
    fireEvent.mouseMove(host.canvas, { button: 0, buttons: 1, clientX: 88, clientY: 72 }); // button still held
    expect(context.strokeRect).not.toHaveBeenCalled();
    fireEvent.mouseUp(host.canvas, { button: 0, buttons: 0, clientX: 88, clientY: 72 });
    expect(pick).not.toHaveBeenCalled();
  });
  it("a keyboard selection cannot start under a mouse drag, and Escape ends the drag and any anchor together", () => {
    const pick = vi.fn(); const host = mount({ activeTool: { kind: "dropper" }, onDropperPick: pick });
    host.canvas.focus();
    fireEvent.mouseDown(host.canvas, { button: 0, buttons: 1, clientX: 40, clientY: 40 });
    expect(key(host.canvas, "ArrowRight", { shiftKey: true })).toBe(true); // left alone: the mouse owns the gesture
    expect(label(host.canvas)).toBe("Map canvas, cell 0,0");
    key(host.canvas, "Escape");
    fireEvent.mouseUp(host.canvas, { button: 0, buttons: 0, clientX: 40, clientY: 40 });
    key(host.canvas, "Enter");
    expect(pick.mock.calls).toEqual([["one:0,0"]]);
  });
  it("inside a modal workspace (warp popup) Escape still cancels the anchor and stays out of the popup's own handler", () => {
    const props: Props = { mapName: "A", adapter: adapter(), editSession: session(), activeTool: { kind: "rect" }, view: { zoom: 1, pan: { x: 0, y: 0 } } };
    const { container } = render(<div aria-modal="true" data-warp-popup><MapSurface {...props} /></div>);
    const canvas = container.querySelector("canvas")!; const popupHeard = vi.fn();
    container.firstElementChild!.addEventListener("keydown", popupHeard);
    keys(canvas, "Enter", "ArrowRight");
    expect(key(canvas, "Escape")).toBe(false);
    expect(popupHeard.mock.calls.filter(([event]) => (event as KeyboardEvent).key === "Escape")).toHaveLength(0);
    expect(key(canvas, "Escape")).toBe(true); // nothing left to cancel: the popup gets its Escape
  });
  it("a module re-evaluated after other Escape listeners joined still runs first (HMR): one shared listener", async () => {
    const intervening = vi.fn(); window.addEventListener("keydown", intervening, true);
    vi.resetModules();
    const copy = await import("../../src/canvas/mapKeyboard.js");
    const claim = vi.fn(() => true); const off = copy.claimEscape(claim);
    fireEvent.keyDown(document.body, { key: "Escape" });
    off(); window.removeEventListener("keydown", intervening, true);
    expect(claim).toHaveBeenCalledTimes(1);
    expect(intervening).not.toHaveBeenCalled();
  });
  it("with the Add Event bar placing, Escape with no anchor cancels the placement; the claim never blocks it", () => {
    function Bar() {
      const placement = useEventPlacement("A", "pencil", true);
      return <>
        <button onClick={() => placement.onToggle("warp" as never)}>toggle</button>
        <MapSurface {...baseProps} placing={placement.placing} onEventPick={placement.onEventPick} />
        <output>{placement.placing ?? "none"}</output>
      </>;
    }
    const baseProps: Props = { mapName: "A", adapter: adapter(), editSession: session(), activeTool: { kind: "rect" }, view: { zoom: 1, pan: { x: 0, y: 0 } } };
    const { container } = render(<Bar />);
    const canvas = container.querySelector("canvas")!;
    fireEvent.click(screen.getByText("toggle"));
    expect(container.querySelector("output")!.textContent).toBe("warp");
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "Escape" });
    expect(container.querySelector("output")!.textContent).toBe("none");
  });
});

describe("the workspace inside a modal popup, and a mouse stroke in flight", () => {
  it("a canvas that sits inside an aria-modal workspace (the warp destination popup) stays keyboard-operable", () => {
    const pick = vi.fn();
    const props: Props = { mapName: "A", adapter: adapter(), editSession: session(), activeTool: { kind: "dropper" }, onDropperPick: pick, view: { zoom: 1, pan: { x: 0, y: 0 } } };
    const { container } = render(<div aria-modal="true" data-warp-popup><MapSurface {...props} /></div>);
    const canvas = container.querySelector("canvas")!;
    keys(canvas, "ArrowRight", "ArrowDown", "Enter");
    expect(label(canvas)).toBe("Map canvas, cell 1,1");
    expect(pick.mock.calls).toEqual([["one:1,1"]]);
  });
  it("a dialog opened over that popup takes the keys again", () => {
    const props: Props = { mapName: "A", adapter: adapter(), editSession: session(), activeTool: { kind: "dropper" }, view: { zoom: 1, pan: { x: 0, y: 0 } } };
    const { container } = render(<div aria-modal="true"><MapSurface {...props} /><div aria-modal="true" id="over" /></div>);
    const canvas = container.querySelector("canvas")!;
    key(canvas, "ArrowRight");
    expect(label(canvas)).toBe("Map canvas, cell 0,0");
  });
  it("Enter while a mouse Rect stroke is open starts nothing: no stray anchor survives the release", () => {
    const host = mount({ activeTool: { kind: "rect" } });
    fireEvent.mouseDown(host.canvas, { button: 0, buttons: 1, clientX: 24, clientY: 24 });
    key(host.canvas, "Enter");
    fireEvent.mouseMove(host.canvas, { button: 0, buttons: 1, clientX: 56, clientY: 40 });
    fireEvent.mouseUp(host.canvas, { button: 0, buttons: 0, clientX: 56, clientY: 40 });
    expect(host.props.adapter.finishBody).toHaveBeenCalledTimes(1);
    key(host.canvas, "ArrowRight"); key(host.canvas, "Enter"); // anchors afresh instead of committing a ghost
    expect(host.props.adapter.finishBody).toHaveBeenCalledTimes(1);
  });
});

describe("one tool at a time: anchors and selections end with the tool", () => {
  it("switching tool clears an anchor, so the next Enter on Rect anchors afresh", () => {
    const host = mount({ activeTool: { kind: "rect" } });
    keys(host.canvas, "Enter", "ArrowRight");
    host.update({ activeTool: { kind: "pencil" } }); host.update({ activeTool: { kind: "rect" } });
    key(host.canvas, "Enter");
    expect(host.props.adapter.finishBody).not.toHaveBeenCalled();
  });
  it("switching tool clears a Dropper selection and its drawing", () => {
    const pick = vi.fn(); const host = mount({ activeTool: { kind: "dropper" }, onDropperPick: pick });
    key(host.canvas, "ArrowRight", { shiftKey: true });
    host.update({ activeTool: { kind: "rect" } }); host.update({ activeTool: { kind: "dropper" } });
    key(host.canvas, "Enter");
    expect(pick.mock.calls).toEqual([["one:1,0"]]);
  });
  it("starting Add Event placement, losing the session or switching map clears an anchor", () => {
    const host = mount({ activeTool: { kind: "rect" } });
    keys(host.canvas, "Enter", "ArrowRight");
    host.update({ placing: "warp" as never }); host.update({ placing: null });
    key(host.canvas, "Enter"); expect(host.props.adapter.finishBody).not.toHaveBeenCalled();
    keys(host.canvas, "ArrowRight");
    host.update({ editSession: undefined }); host.update({ editSession: session() });
    key(host.canvas, "Enter"); expect(host.props.adapter.finishBody).not.toHaveBeenCalled();
    keys(host.canvas, "ArrowRight");
    host.update({ mapName: "B" });
    key(host.canvas, "Enter"); expect(host.props.adapter.finishBody).not.toHaveBeenCalled();
  });
  it("a mouse press ends a keyboard anchor", () => {
    const host = mount({ activeTool: { kind: "rect" } });
    keys(host.canvas, "Enter", "ArrowRight");
    fireEvent.mouseDown(host.canvas, { button: 0, buttons: 1, clientX: 24, clientY: 24 });
    fireEvent.mouseUp(host.canvas, { button: 0, buttons: 0, clientX: 24, clientY: 24 });
    host.props.adapter.finishBody = vi.fn(() => null);
    key(host.canvas, "Enter");
    expect(host.props.adapter.finishBody).not.toHaveBeenCalled();
  });
  it("B2: Shift+Arrow does nothing outside the Dropper", () => {
    const host = mount({ activeTool: { kind: "pencil" } });
    expect(key(host.canvas, "ArrowRight", { shiftKey: true })).toBe(true);
    expect(label(host.canvas)).toBe("Map canvas, cell 0,0");
    host.update({ activeTool: { kind: "rect" } });
    keys(host.canvas, "Enter"); key(host.canvas, "ArrowRight", { shiftKey: true });
    expect(label(host.canvas)).toBe("Map canvas, cell 0,0");
    host.update({ activeTool: { kind: "dropper" }, editSession: undefined });
    key(host.canvas, "ArrowRight", { shiftKey: true });
    expect(label(host.canvas)).toBe("Map canvas, cell 0,0");
  });
});

describe("focus returns to the canvas", () => {
  function Modal({ onClose }: { onClose(): void }) {
    useRestoreFocus();
    const ref = useRef<HTMLButtonElement>(null);
    useEffect(() => { ref.current?.focus(); }, []);
    return <div role="dialog" aria-modal="true"><button ref={ref} onClick={onClose}>Close dialog</button></div>;
  }
  function Host({ mapName, remount }: { mapName: string; remount?: boolean }) {
    const [open, setOpen] = useState(false);
    const [stable] = useState(() => ({ adapter: adapter(), session: session() }));
    const surface = <MapSurface key={remount ? mapName : "same"} mapName={mapName} adapter={stable.adapter} editSession={stable.session}
      activeTool={{ kind: "editBlock" }} view={{ zoom: 1, pan: { x: 0, y: 0 } }} onEditBlock={() => setOpen(true)} />;
    return <>{surface}{open && <Modal onClose={() => setOpen(false)} />}</>;
  }
  const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
  const canvasOf = (container: HTMLElement) => container.querySelector("canvas")!;

  it("closing the Edit block dialog opened from the keyboard returns focus to the canvas", async () => {
    const { container } = render(<Host mapName="A" />);
    canvasOf(container).focus();
    key(canvasOf(container), "Enter");
    expect(screen.getByText("Close dialog")).toBe(document.activeElement);
    fireEvent.click(screen.getByText("Close dialog")); await flush();
    expect(document.activeElement).toBe(canvasOf(container));
  });
  it("closing the right-click menu returns focus to the canvas, by Escape and by a selection", async () => {
    const { container } = render(<Host mapName="A" />);
    const canvas = canvasOf(container);
    fireEvent.contextMenu(canvas, { clientX: 40, clientY: 40 });
    expect(document.activeElement).toBe(screen.getByRole("menuitem"));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menuitem")).toBeNull();
    expect(document.activeElement).toBe(canvas);
    fireEvent.contextMenu(canvas, { clientX: 40, clientY: 40 });
    fireEvent.click(screen.getByRole("menuitem"));
    expect(screen.getByText("Close dialog")).toBe(document.activeElement);
    fireEvent.click(screen.getByText("Close dialog")); await flush();
    expect(document.activeElement).toBe(canvas);
  });
  it("B6: a map switch that remounts the canvas while a dialog is open focuses the NEW canvas on close", async () => {
    const { container, rerender } = render(<Host mapName="A" remount />);
    const first = canvasOf(container);
    first.focus(); key(first, "Enter");
    rerender(<Host mapName="B" remount />);
    const second = canvasOf(container);
    expect(second).not.toBe(first);
    fireEvent.click(screen.getByText("Close dialog")); await flush();
    expect(document.activeElement).toBe(second);
  });
  it("B6 also holds under StrictMode, with the workspace inside a modal popup", async () => {
    const { StrictMode } = await import("react");
    const { container, rerender } = render(<StrictMode><div aria-modal="true" data-warp-popup><Host mapName="A" remount /></div></StrictMode>);
    const first = canvasOf(container);
    first.focus(); key(first, "Enter");
    rerender(<StrictMode><div aria-modal="true" data-warp-popup><Host mapName="B" remount /></div></StrictMode>);
    const second = canvasOf(container);
    expect(second).not.toBe(first);
    fireEvent.click(screen.getByText("Close dialog")); await flush();
    expect(document.activeElement).toBe(second);
  });
  it("a dialog that was never opened by the canvas never pulls focus to it", async () => {
    render(<><button>other</button><Host mapName="A" /></>);
    screen.getByText("other").focus();
    const stray = document.createElement("div"); stray.setAttribute("aria-modal", "true"); document.body.append(stray);
    await flush(); stray.remove(); await flush();
    expect(document.activeElement).toBe(screen.getByText("other"));
  });
});
