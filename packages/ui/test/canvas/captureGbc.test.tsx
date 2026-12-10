import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { GbcMapCanvas, type GbcMapCanvasProps } from "../../src/gbc/GbcMapCanvas.js";
import type { UseGbcEditSessionResult } from "../../src/gbc/hooks/useGbcEditSession.js";
import type { GbcMapPayload } from "@pokemap/core/gbc/wire";
import type { GbcMapEvents } from "@pokemap/core/gbc/model/types";

// Plan 14A-4, GBC family through the real adapter. 3x2 blocks, border ring 1 => origin (32,32), 32px blocks:
// block (bx,by) spans client [32+32bx, 64+32bx) x [32+32by, 64+32by).
const NO_EVENTS: GbcMapEvents = { warps: [], coords: [], bgs: [], objects: [], sceneScripts: [], callbacks: [], objectConsts: [] };
const BLOCKS = [0, 1, 2, 3, 4, 5].map((metatileId) => ({ metatileId }));
const DATA: GbcMapPayload = {
  family: "gbc",
  map: { name: "M", constName: "M", group: 1, number: 1, width: 3, height: 2, blkPath: "maps/M.blk", tileset: "T",
    environment: "E", landmark: "L", music: "X", phoneFlag: "0", palette: "P", fishGroup: "0", border: 1, connectionFlags: "0", connections: [] },
  layout: { blkPath: "maps/M.blk", width: 3, height: 2 }, blocks: BLOCKS, metatileCount: 6, tileset: { constName: "T", name: "T" },
  collision: Array.from({ length: 6 }, () => ({ tl: 0, tr: 0, bl: 0, br: 0 })),
  collisionInfo: { "0": { name: "COLL_FLOOR", category: "land", talk: false } },
  events: NO_EVENTS, defects: [], incomplete: [], paddingWidth: 3,
};
const context = { imageSmoothingEnabled: true, drawImage: vi.fn(), clearRect: vi.fn(), putImageData: vi.fn(), save: vi.fn(), restore: vi.fn(),
  strokeRect: vi.fn(), fillRect: vi.fn(), setLineDash: vi.fn(),
  getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h })) };
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(160);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(128);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

function session(): UseGbcEditSessionResult {
  const done = () => vi.fn(() => Promise.resolve());
  return { blocks: BLOCKS, events: NO_EVENTS, isDirty: false, canUndo: false, canRedo: false, beginStroke: done(), applyPaint: done(), endStroke: done(),
    undo: done(), redo: done(), discard: done(), markClean: vi.fn(), moveEvent: done(), addEvent: done(),
    deleteEvent: vi.fn(() => Promise.resolve({ warpRenumberWarnings: [] })) };
}
function mount(props: Partial<GbcMapCanvasProps> = {}) {
  const host = render(<GbcMapCanvas mapName="M" data={DATA} time="day" {...props} />);
  return { ...host, canvas: host.container.querySelector("canvas.map-canvas__stage") as HTMLCanvasElement };
}
const at = (x: number, y: number, buttons = 1) => ({ clientX: x, clientY: y, button: 0, buttons });
const block = (bx: number, by: number) => [48 + 32 * bx, 48 + 32 * by] as const;

describe("GBC capture", () => {
  it("a drag over blocks (0,0) to (1,1) captures the 2x2 ids row-major and no collision or elevation key", () => {
    const onDropperPick = vi.fn(); const { canvas } = mount({ editSession: session(), activeTool: { kind: "dropper" }, onDropperPick });
    fireEvent.mouseDown(canvas, at(...block(0, 0))); fireEvent.mouseMove(canvas, at(...block(1, 1))); fireEvent.mouseUp(canvas, at(...block(1, 1), 0));
    expect(onDropperPick).toHaveBeenCalledTimes(1);
    const stamp = onDropperPick.mock.calls[0]![0];
    expect(stamp).toEqual({ width: 2, height: 2, cells: [{ metatileId: 0 }, { metatileId: 1 }, { metatileId: 3 }, { metatileId: 4 }] });
    for (const cell of stamp.cells) expect(Object.keys(cell)).toEqual(["metatileId"]);
  });
  it("the reverse drag captures the same stamp, and a click is still a 1x1 stamp", () => {
    const onDropperPick = vi.fn(); const { canvas } = mount({ editSession: session(), activeTool: { kind: "dropper" }, onDropperPick });
    fireEvent.mouseDown(canvas, at(...block(2, 1))); fireEvent.mouseMove(canvas, at(...block(1, 0))); fireEvent.mouseUp(canvas, at(...block(1, 0), 0));
    expect(onDropperPick.mock.calls[0]![0]).toEqual({ width: 2, height: 2, cells: [{ metatileId: 1 }, { metatileId: 2 }, { metatileId: 4 }, { metatileId: 5 }] });
    fireEvent.mouseDown(canvas, at(...block(1, 1))); fireEvent.mouseUp(canvas, at(...block(1, 1), 0));
    expect(onDropperPick.mock.calls[1]![0]).toEqual({ width: 1, height: 1, cells: [{ metatileId: 4 }] });
  });
  it("a drag released past the map captures to the edge", () => {
    const onDropperPick = vi.fn(); const { canvas } = mount({ editSession: session(), activeTool: { kind: "dropper" }, onDropperPick });
    fireEvent.mouseDown(canvas, at(...block(1, 0))); fireEvent.mouseUp(canvas, at(900, 900, 0));
    expect(onDropperPick.mock.calls[0]![0].cells.map((c: { metatileId: number }) => c.metatileId)).toEqual([1, 2, 4, 5]);
  });
});

describe("GBC multi-block pencil", () => {
  const STAMP = { width: 2, height: 2, cells: [{ metatileId: 7 }, { metatileId: 8 }, { metatileId: 9 }, { metatileId: 10 }] };
  async function click(bx: number, by: number) {
    const s = session(); const { canvas } = mount({ editSession: s, activeTool: { kind: "pencil", stamp: STAMP } });
    fireEvent.mouseDown(canvas, at(...block(bx, by))); fireEvent.mouseUp(canvas, at(...block(bx, by), 0));
    await waitFor(() => expect(s.endStroke).toHaveBeenCalledTimes(1));
    return (s.applyPaint as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
  }
  it("a click places the whole footprint with the stamp anchored at the clicked block", async () => {
    expect(await click(0, 0)).toEqual([{ tool: "pencil", targets: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }], stamp: STAMP, origin: { x: 0, y: 0 } }]);
  });
  it("a click near the right and bottom edge is clipped to the map", async () => {
    expect(await click(2, 0)).toEqual([{ tool: "pencil", targets: [{ x: 2, y: 0 }, { x: 2, y: 1 }], stamp: STAMP, origin: { x: 2, y: 0 } }]);
    cleanup();
    expect(await click(2, 1)).toEqual([{ tool: "pencil", targets: [{ x: 2, y: 1 }], stamp: STAMP, origin: { x: 2, y: 1 } }]);
  });
  it("a 1x1 stamp still sends a single target", async () => {
    const one = { width: 1, height: 1, cells: [{ metatileId: 9 }] };
    const s = session(); const { canvas } = mount({ editSession: s, activeTool: { kind: "pencil", stamp: one } });
    fireEvent.mouseDown(canvas, at(...block(1, 1))); fireEvent.mouseUp(canvas, at(...block(1, 1), 0));
    await waitFor(() => expect(s.endStroke).toHaveBeenCalledTimes(1));
    expect((s.applyPaint as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0])).toEqual([{ tool: "pencil", targets: [{ x: 1, y: 1 }], stamp: one, origin: { x: 1, y: 1 } }]);
  });
});
