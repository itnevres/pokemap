import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MapSurface, type MapSurfaceProps } from "../../src/canvas/MapSurface.js";
import type { MapSurfaceAdapter } from "../../src/canvas/mapSurfaceAdapter.js";
import { sparseCells } from "../../src/canvas/cells.js";

vi.mock("../../src/encounters/useMapEncounterSummaries.js", () => ({
  useMapEncounterSummaries: () => ({ summaries: [], error: null }),
}));

type Tool = { kind: "pencil" | "dropper" };
type Cell = { x: number; y: number };
type Adapter = MapSurfaceAdapter<Tool, object, never, string, { metatileId: number }>;
type Props = MapSurfaceProps<Tool, object, never, string, { metatileId: number }>;

// Each rectangle drawn, with the line style in force at that moment. save/restore keep a real state stack, so a
// drawing that leaks its dash, alpha or line width is visible.
const stack: { lineWidth: number; globalAlpha: number; dash: number[] }[] = [];
let dash: number[] = [];
let alphas: number[] = [];
let fills: number[][] = [];
let strokes: { rect: number[]; width: number; dashed: boolean }[] = [];
const context = {
  lineWidth: 1, globalAlpha: 1, clearRect: vi.fn(), drawImage: vi.fn(),
  save() { stack.push({ lineWidth: context.lineWidth, globalAlpha: context.globalAlpha, dash }); },
  restore() {
    const state = stack.pop();
    if (!state) return;
    context.lineWidth = state.lineWidth; context.globalAlpha = state.globalAlpha; dash = state.dash;
  },
  getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(4) })), putImageData: vi.fn(),
  setLineDash: (next: number[]) => { dash = next; },
  fillRect: (...rect: number[]) => { fills.push(rect); alphas.push(context.globalAlpha); },
  strokeRect(...rect: number[]) { strokes.push({ rect, width: context.lineWidth, dashed: dash.length > 0 }); },
};
const forget = () => { fills = []; alphas = []; strokes = []; context.drawImage.mockClear(); };

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
  forget();
  Object.assign(context, { lineWidth: 1, globalAlpha: 1 });
  dash = [];
  stack.length = 0;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); });

// Three cells of a 3x3 map, no two adjacent. Origin (16,8), 32px cells, zoom 2, pan (5,3): 64px on screen,
// x = 5 + (16 + 32 * cx) * 2, y = 3 + (8 + 32 * cy) * 2.
const CELLS: Cell[] = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 2 }];
const RECTS = [[37, 19, 64, 64], [165, 19, 64, 64], [101, 147, 64, 64]];
const ghost = (rect: number[]) => ({ rect, width: 2, dashed: true });

function adapter(extra: Partial<Adapter> = {}): Adapter {
  return {
    geometry: { pixelWidth: 128, pixelHeight: 128, origin: { x: 16, y: 8 }, paintCellPx: 32, eventCellPx: 16, width: 3, height: 3 },
    blocks: [], skipFirstBlocksChange: false, imageUrl: (map) => `/${map}.png`, overlays: [],
    hoverAt: () => null, statusItems: () => [], paintBody: () => null, finishBody: () => null,
    findEventAt: () => null, eventPosition: () => null, dropperStamp: () => null, captureStamp: () => null,
    brushSize: () => ({ width: 2, height: 2 }),
    encounters: { family: "gbc", side: "right", band: 2, unitPx: 32, time: "day", legendHint: "" }, ...extra,
  };
}
function mount(extra: Partial<Adapter> = {}) {
  const session = { beginStroke: async () => {}, applyPaint: async () => {}, endStroke: async () => {} };
  let props: Props = { mapName: "A", adapter: adapter(extra), editSession: session, activeTool: { kind: "pencil" },
    view: { zoom: 2, pan: { x: 5, y: 3 } } };
  const host = render(<MapSurface {...props} />);
  const canvas = host.container.querySelector("canvas")!;
  fireEvent.load(host.container.querySelector("img")!);
  forget();
  return {
    canvas, session, get props() { return props; },
    update(next: Partial<Props>) { props = { ...props, ...next }; host.rerender(<MapSurface {...props} />); },
    // Client position of the middle of a paint cell.
    hover(x: number, y: number) { fireEvent.mouseMove(canvas, { clientX: 69 + 64 * x, clientY: 51 + 64 * y }); },
  };
}
const slot = (cells: Cell[] = CELLS, outlined: Cell[] = []) => vi.fn((_tool: Tool, _cell: Cell) => ({ cells, outlined }));

describe("sparseCells", () => {
  it("drops cells outside the map, fractional cells and duplicates", () => {
    const cells = [{ x: 2, y: 1 }, { x: 0, y: 0 }, { x: -1, y: 0 }, { x: 0, y: -1 }, { x: 3, y: 0 }, { x: 0, y: 2 },
      { x: 0.5, y: 0 }, { x: 0, y: 1.5 }, { x: Number.NaN, y: 0 }, { x: 0, y: 0 }];
    expect(sparseCells(cells, 3, 2)).toEqual([{ x: 0, y: 0 }, { x: 2, y: 1 }]);
  });
});

describe("sparse ghost", () => {
  it("draws each cell on its own, not the footprint or the bounding box", () => {
    const ghostCells = slot();
    const host = mount({ ghostCells });
    host.hover(0, 0);
    expect(ghostCells).toHaveBeenLastCalledWith({ kind: "pencil" }, { x: 0, y: 0 });
    expect(fills).toEqual(RECTS);
    expect(strokes).toEqual(RECTS.map(ghost));
  });
  it("does not draw outside, fractional or duplicate cells", () => {
    const host = mount({ ghostCells: slot([{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 1.5, y: 1 }, { x: 0, y: 0 }]) });
    host.hover(0, 0);
    expect(fills).toEqual([RECTS[0]]);
    expect(strokes).toEqual([ghost(RECTS[0]!)]);
  });
  it("adds a solid, wider outline on outlined cells only, over every ghost", () => {
    const host = mount({ ghostCells: slot(CELLS, [{ x: 2, y: 0 }, { x: 1, y: 1 }]) });
    host.hover(0, 0);
    // (1,1) is not a changed cell, so it gets no outline.
    expect(strokes).toEqual([...RECTS.map(ghost), { rect: RECTS[1], width: 4, dashed: false }]);
  });
  it("leaves no dash, alpha or line width behind", () => {
    const host = mount({ ghostCells: slot(CELLS, [CELLS[1]!]) });
    host.hover(0, 0);
    expect(alphas).toEqual([0.2, 0.2, 0.2]);
    expect({ lineWidth: context.lineWidth, globalAlpha: context.globalAlpha, dash, open: stack.length })
      .toEqual({ lineWidth: 1, globalAlpha: 1, dash: [], open: 0 });
  });
  it("redraws under a still pointer when a preview dependency changes", () => {
    const preview = (held: Cell[]) => ({ ghostCells: slot(CELLS, held), ghostDeps: [held] });
    const host = mount(preview([]));
    host.hover(0, 0);
    expect(strokes).toEqual(RECTS.map(ghost));
    forget();
    // Event data moved: same cell, tool and grid.
    host.update({ adapter: { ...host.props.adapter, ...preview([CELLS[0]!]) } });
    expect(strokes).toEqual([...RECTS.map(ghost), { rect: RECTS[0], width: 4, dashed: false }]);
  });
  it("redraws for another set of cells, and only then", () => {
    const ghostCells = vi.fn((_tool: Tool, cell: Cell) => ({ cells: cell.x === 2 ? [CELLS[2]!] : [CELLS[0]!], outlined: [] as Cell[] }));
    const host = mount({ ghostCells });
    host.hover(0, 0);
    expect(fills).toEqual([RECTS[0]]);
    forget();
    host.hover(1, 0); // another cell, same set
    expect(ghostCells).toHaveBeenCalledTimes(2);
    expect(context.drawImage).not.toHaveBeenCalled();
    host.hover(2, 0);
    expect(fills).toEqual([RECTS[2]]);
  });
  it("redraws when only the outlined cells change", () => {
    const ghostCells = vi.fn((_tool: Tool, cell: Cell) => ({ cells: CELLS, outlined: cell.x === 1 ? [CELLS[0]!] : [] }));
    const host = mount({ ghostCells });
    host.hover(0, 0);
    forget();
    host.hover(1, 0);
    expect(strokes).toEqual([...RECTS.map(ghost), { rect: RECTS[0], width: 4, dashed: false }]);
  });
  it("calls the slot once per cell, tool and staged grid", () => {
    const ghostCells = slot();
    const host = mount({ ghostCells });
    host.hover(0, 0);
    host.hover(0, 0);
    host.update({ adapter: { ...host.props.adapter } });
    expect(ghostCells).toHaveBeenCalledTimes(1);
    host.update({ adapter: { ...host.props.adapter, blocks: [] } });
    expect(ghostCells).toHaveBeenCalledTimes(2);
    host.update({ activeTool: { kind: "dropper" } });
    expect(ghostCells).toHaveBeenCalledTimes(3);
    host.hover(1, 0);
    expect(ghostCells).toHaveBeenCalledTimes(4);
  });
  it("needs an edit session and an active tool", () => {
    const ghostCells = slot();
    const host = mount({ ghostCells });
    host.update({ activeTool: null });
    host.hover(0, 0);
    host.update({ activeTool: { kind: "pencil" }, editSession: undefined });
    expect(ghostCells).not.toHaveBeenCalled();
    expect(fills).toEqual([]);
  });
  it("follows the keyboard cursor", () => {
    const ghostCells = slot();
    const host = mount({ ghostCells });
    fireEvent.focus(host.canvas);
    forget();
    fireEvent.keyDown(host.canvas, { key: "ArrowRight" });
    expect(ghostCells).toHaveBeenLastCalledWith({ kind: "pencil" }, { x: 1, y: 0 });
    expect(fills).toEqual(RECTS);
    // The cursor ring comes first.
    expect(strokes).toEqual([{ rect: [101, 19, 64, 64], width: 2, dashed: false }, ...RECTS.map(ghost)]);
  });
  it("is hidden during Add Event placement", () => {
    const host = mount({ ghostCells: slot() });
    host.hover(0, 0);
    forget();
    host.update({ placing: "object" });
    expect(context.drawImage).toHaveBeenCalled(); // the stage redrew, without a ghost
    expect(fills).toEqual([]);
    expect(strokes).toEqual([]);
  });
  it("is hidden during a Dropper capture", () => {
    const host = mount({ ghostCells: slot() });
    host.update({ activeTool: { kind: "dropper" } });
    host.hover(2, 2);
    forget();
    fireEvent.mouseDown(host.canvas, { button: 0, buttons: 1, clientX: 197, clientY: 179 });
    // Only the one-cell marquee.
    expect(fills).toEqual([[165, 147, 64, 64]]);
  });
  it.each([["without the slot", {}], ["when the slot returns null", { ghostCells: () => null }]])(
    "keeps the rectangular footprint %s", (_name, extra) => {
      const host = mount(extra);
      host.hover(0, 0);
      expect(fills).toEqual([[37, 19, 128, 128]]);
      expect(strokes).toEqual([ghost([37, 19, 128, 128])]);
    });
});
