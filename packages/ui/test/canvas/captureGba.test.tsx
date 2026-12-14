import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { MapCanvas, type MapCanvasProps } from "../../src/components/MapCanvas.js";
import type { MapLayoutData } from "../../src/hooks/useMapLayout.js";
import type { UseEditSessionResult } from "../../src/hooks/useEditSession.js";

// Plan 14A-4, GBA family through the real adapter. 3x2 metatiles, border ring 1 => origin (16,16), 16px cells:
// cell (x,y) spans client [16+16x, 32+16x) x [16+16y, 32+16y).
const BLOCKS = [
  { metatileId: 0x10, collision: 0, elevation: 3, behavior: 5 }, { metatileId: 0x11, collision: 1, elevation: 3, behavior: 5 },
  { metatileId: 0x12, collision: 0, elevation: 0, behavior: 5 }, { metatileId: 0x13, collision: 2, elevation: 4, behavior: 9 },
  { metatileId: 0x14, collision: 0, elevation: 1, behavior: 5 }, { metatileId: 0x15, collision: 3, elevation: 2, behavior: 5 },
];
const DATA: MapLayoutData = {
  map: { id: "MAP_FOO", name: "Foo", layout: "LAYOUT_FOO", music: "MUS_DUMMY", regionMapSection: "MAPSEC_NONE", mapType: "MAP_TYPE_TOWN",
    weather: "WEATHER_NONE", header: {}, connections: [], objectEvents: [], warpEvents: [], coordEvents: [], bgEvents: [] },
  layout: { id: "LAYOUT_FOO", name: "Foo_Layout", width: 3, height: 2, borderWidth: 1, borderHeight: 1, primaryTileset: "gTileset_General",
    secondaryTileset: "gTileset_Petalburg", borderFilepath: "data/layouts/Foo/border.bin", blockdataFilepath: "data/layouts/Foo/map.bin" },
  split: { version: "emerald", tiles: 512, metatiles: 512, pals: 6 }, blocks: BLOCKS, primaryCount: 512, secondaryCount: 144,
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

function session(): UseEditSessionResult {
  const done = () => vi.fn().mockResolvedValue(undefined);
  return { blocks: BLOCKS.map(({ behavior: _behavior, ...block }) => block), border: [], map: undefined, isDirty: false, canUndo: false, canRedo: false,
    beginStroke: done(), applyPaint: done(), endStroke: done(), undo: done(), redo: done(), markClean: vi.fn(), moveEvent: done(), addEvent: done(),
    deleteEvent: done(), applyExternalMapUpdate: vi.fn(), discard: done() } as unknown as UseEditSessionResult;
}
function mount(props: Partial<MapCanvasProps> = {}) {
  const host = render(<MapCanvas mapName="Foo" data={DATA} {...props} />);
  return { ...host, canvas: host.container.querySelector("canvas.map-canvas__stage") as HTMLCanvasElement };
}
const at = (x: number, y: number, buttons = 1) => ({ clientX: x, clientY: y, button: 0, buttons });
const cell = (x: number, y: number) => [24 + 16 * x, 24 + 16 * y] as const;

describe("GBA capture", () => {
  it("a drag over (0,0) to (1,1) captures four cells carrying exactly metatileId, collision and elevation", () => {
    const onDropperPick = vi.fn(); const { canvas } = mount({ editSession: session(), activeTool: { kind: "dropper" }, onDropperPick });
    fireEvent.mouseDown(canvas, at(...cell(0, 0))); fireEvent.mouseMove(canvas, at(...cell(1, 1))); fireEvent.mouseUp(canvas, at(...cell(1, 1), 0));
    expect(onDropperPick).toHaveBeenCalledTimes(1);
    const stamp = onDropperPick.mock.calls[0]![0];
    expect(stamp).toEqual({ width: 2, height: 2, cells: [
      { metatileId: 0x10, collision: 0, elevation: 3 }, { metatileId: 0x11, collision: 1, elevation: 3 },
      { metatileId: 0x13, collision: 2, elevation: 4 }, { metatileId: 0x14, collision: 0, elevation: 1 }] });
    for (const c of stamp.cells) expect(Object.keys(c).sort()).toEqual(["collision", "elevation", "metatileId"]);
  });
  it("the reverse drag captures the same cells; a click is still the 1x1 whole-block pick", () => {
    const onDropperPick = vi.fn(); const { canvas } = mount({ editSession: session(), activeTool: { kind: "dropper" }, onDropperPick });
    fireEvent.mouseDown(canvas, at(...cell(2, 1))); fireEvent.mouseMove(canvas, at(...cell(1, 0))); fireEvent.mouseUp(canvas, at(...cell(1, 0), 0));
    expect(onDropperPick.mock.calls[0]![0]).toEqual({ width: 2, height: 2, cells: [
      { metatileId: 0x11, collision: 1, elevation: 3 }, { metatileId: 0x12, collision: 0, elevation: 0 },
      { metatileId: 0x14, collision: 0, elevation: 1 }, { metatileId: 0x15, collision: 3, elevation: 2 }] });
    fireEvent.mouseDown(canvas, at(...cell(2, 1))); fireEvent.mouseUp(canvas, at(...cell(2, 1), 0));
    expect(onDropperPick.mock.calls[1]![0]).toEqual({ width: 1, height: 1, cells: [{ metatileId: 0x15, collision: 3, elevation: 2 }] });
  });
});

describe("GBA multi-cell pencil", () => {
  const STAMP = { width: 2, height: 2, cells: [0x30, 0x31, 0x32, 0x33].map((metatileId) => ({ metatileId, collision: 1, elevation: 2 })) };
  async function click(x: number, y: number) {
    const s = session(); const { canvas } = mount({ editSession: s, activeTool: { kind: "pencil", stamp: STAMP } });
    fireEvent.mouseDown(canvas, at(...cell(x, y))); fireEvent.mouseUp(canvas, at(...cell(x, y), 0));
    await waitFor(() => expect(s.endStroke).toHaveBeenCalledTimes(1));
    return (s.applyPaint as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
  }
  it("a click places the whole footprint with the stamp anchored at the clicked cell", async () => {
    expect(await click(1, 0)).toEqual([{ tool: "pencil", targets: [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }], stamp: STAMP, origin: { x: 1, y: 0 } }]);
  });
  it("a click at the right and bottom edge is clipped to the map", async () => {
    expect(await click(2, 0)).toEqual([{ tool: "pencil", targets: [{ x: 2, y: 0 }, { x: 2, y: 1 }], stamp: STAMP, origin: { x: 2, y: 0 } }]);
    cleanup();
    expect(await click(2, 1)).toEqual([{ tool: "pencil", targets: [{ x: 2, y: 1 }], stamp: STAMP, origin: { x: 2, y: 1 } }]);
  });
  it("the collision tool and a 1x1 stamp keep a single target", async () => {
    const s = session(); const { canvas } = mount({ editSession: s, activeTool: { kind: "collision", value: { collision: 1, elevation: 2 } } });
    fireEvent.mouseDown(canvas, at(...cell(1, 1))); fireEvent.mouseUp(canvas, at(...cell(1, 1), 0));
    await waitFor(() => expect(s.endStroke).toHaveBeenCalledTimes(1));
    expect((s.applyPaint as ReturnType<typeof vi.fn>).mock.calls[0]![0].targets).toEqual([{ x: 1, y: 1 }]);
  });
});
