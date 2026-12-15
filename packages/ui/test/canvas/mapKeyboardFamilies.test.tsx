import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MapCanvas } from "../../src/components/MapCanvas.js";
import { GbcMapCanvas } from "../../src/gbc/GbcMapCanvas.js";
import type { MapLayoutData } from "../../src/hooks/useMapLayout.js";
import type { UseEditSessionResult } from "../../src/hooks/useEditSession.js";
import type { UseGbcEditSessionResult } from "../../src/gbc/hooks/useGbcEditSession.js";
import type { GbcMapPayload } from "@pokemap/core/gbc/wire";
import type { GbcMapEvents } from "@pokemap/core/gbc/model/types";

// Plan 14A-4b through the real GBA and GBC adapters, and the capture -> brush -> pencil path 14A-4 left unpinned:
// a keyboard capture sets the brush, and the Pencil then places that exact footprint at the keyboard cursor.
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
const key = (canvas: HTMLElement, name: string, shiftKey = false) => fireEvent.keyDown(canvas, { key: name, shiftKey });
const keys = (canvas: HTMLElement, ...names: string[]) => names.forEach((name) => key(canvas, name));
const applied = (spy: unknown) => (spy as ReturnType<typeof vi.fn>).mock.calls.map((call) => call[0]);

// ---- GBA: 3x2 metatiles --------------------------------------------------------------------------------------------
const GBA_BLOCKS = [
  { metatileId: 0x10, collision: 0, elevation: 3, behavior: 5 }, { metatileId: 0x11, collision: 1, elevation: 3, behavior: 5 },
  { metatileId: 0x12, collision: 0, elevation: 0, behavior: 5 }, { metatileId: 0x13, collision: 2, elevation: 4, behavior: 9 },
  { metatileId: 0x14, collision: 0, elevation: 1, behavior: 5 }, { metatileId: 0x15, collision: 3, elevation: 2, behavior: 5 },
];
const GBA_DATA: MapLayoutData = {
  map: { id: "MAP_FOO", name: "Foo", layout: "LAYOUT_FOO", music: "MUS_DUMMY", regionMapSection: "MAPSEC_NONE", mapType: "MAP_TYPE_TOWN",
    weather: "WEATHER_NONE", header: {}, connections: [], objectEvents: [], warpEvents: [], coordEvents: [], bgEvents: [] },
  layout: { id: "LAYOUT_FOO", name: "Foo_Layout", width: 3, height: 2, borderWidth: 1, borderHeight: 1, primaryTileset: "gTileset_General",
    secondaryTileset: "gTileset_Petalburg", borderFilepath: "data/layouts/Foo/border.bin", blockdataFilepath: "data/layouts/Foo/map.bin" },
  split: { version: "emerald", tiles: 512, metatiles: 512, pals: 6 }, blocks: GBA_BLOCKS, primaryCount: 512, secondaryCount: 144,
};
function gbaSession(): UseEditSessionResult {
  const done = () => vi.fn().mockResolvedValue(undefined);
  return { blocks: GBA_BLOCKS.map(({ behavior: _behavior, ...block }) => block), border: [], map: undefined, isDirty: false, canUndo: false, canRedo: false,
    beginStroke: done(), applyPaint: done(), endStroke: done(), undo: done(), redo: done(), markClean: vi.fn(), moveEvent: done(), addEvent: done(),
    deleteEvent: done(), applyExternalMapUpdate: vi.fn(), discard: done() } as unknown as UseEditSessionResult;
}

// ---- GBC: 3x2 blocks -----------------------------------------------------------------------------------------------
const NO_EVENTS: GbcMapEvents = { warps: [], coords: [], bgs: [], objects: [], sceneScripts: [], callbacks: [], objectConsts: [] };
const GBC_BLOCKS = [0, 1, 2, 3, 4, 5].map((metatileId) => ({ metatileId }));
const GBC_DATA: GbcMapPayload = {
  family: "gbc",
  map: { name: "M", constName: "M", group: 1, number: 1, width: 3, height: 2, blkPath: "maps/M.blk", tileset: "T",
    environment: "E", landmark: "L", music: "X", phoneFlag: "0", palette: "P", fishGroup: "0", border: 1, connectionFlags: "0", connections: [] },
  layout: { blkPath: "maps/M.blk", width: 3, height: 2 }, blocks: GBC_BLOCKS, metatileCount: 6, tileset: { constName: "T", name: "T" },
  collision: Array.from({ length: 6 }, () => ({ tl: 0, tr: 0, bl: 0, br: 0 })),
  collisionInfo: { "0": { name: "COLL_FLOOR", category: "land", talk: false } },
  events: NO_EVENTS, defects: [], incomplete: [], paddingWidth: 3,
};
function gbcSession(): UseGbcEditSessionResult {
  const done = () => vi.fn(() => Promise.resolve());
  return { blocks: GBC_BLOCKS, events: NO_EVENTS, isDirty: false, canUndo: false, canRedo: false, beginStroke: done(), applyPaint: done(), endStroke: done(),
    undo: done(), redo: done(), discard: done(), markClean: vi.fn(), moveEvent: done(), addEvent: done(),
    deleteEvent: vi.fn(() => Promise.resolve({ warpRenumberWarnings: [] })) };
}

const FAMILIES = [
  { name: "GBA", session: gbaSession as () => { applyPaint: unknown; endStroke: unknown },
    stamp: { width: 2, height: 2, cells: [{ metatileId: 0x10, collision: 0, elevation: 3 }, { metatileId: 0x11, collision: 1, elevation: 3 },
      { metatileId: 0x13, collision: 2, elevation: 4 }, { metatileId: 0x14, collision: 0, elevation: 1 }] },
    render: (props: Record<string, unknown>) => <MapCanvas mapName="Foo" data={GBA_DATA} {...props as object} /> },
  { name: "GBC", session: gbcSession as () => { applyPaint: unknown; endStroke: unknown },
    stamp: { width: 2, height: 2, cells: [{ metatileId: 0 }, { metatileId: 1 }, { metatileId: 3 }, { metatileId: 4 }] },
    render: (props: Record<string, unknown>) => <GbcMapCanvas mapName="M" data={GBC_DATA} time="day" {...props as object} /> },
];

describe.each(FAMILIES)("$name map canvas keyboard", ({ session, stamp, render: canvasFor }) => {
  const mountCanvas = (props: Record<string, unknown>) => {
    const host = render(canvasFor(props));
    return { ...host, canvas: host.container.querySelector("canvas.map-canvas__stage") as HTMLCanvasElement };
  };

  it("is a tab stop named by its cursor cell, and Enter with the Pencil paints exactly that cell", async () => {
    const s = session();
    const { canvas } = mountCanvas({ editSession: s, activeTool: { kind: "pencil", stamp: { width: 1, height: 1, cells: [stamp.cells[0]] } } });
    expect(canvas.tabIndex).toBe(0);
    expect(canvas.getAttribute("aria-label")).toBe("Map canvas, cell 0,0");
    canvas.focus();
    keys(canvas, "ArrowRight", "ArrowDown", "Enter");
    expect(canvas.getAttribute("aria-label")).toBe("Map canvas, cell 1,1");
    await waitFor(() => expect(s.endStroke).toHaveBeenCalledTimes(1));
    expect(applied(s.applyPaint)).toEqual([expect.objectContaining({ tool: "pencil", targets: [{ x: 1, y: 1 }], origin: { x: 1, y: 1 } })]);
  });

  it("Shift+Arrow then Enter with the Dropper captures the real cells; the Pencil then places that same footprint at the cursor", async () => {
    const s = session();
    function Shell() {
      const [brush, setBrush] = useState<typeof stamp | null>(null);
      const [tool, setTool] = useState<"dropper" | "pencil">("dropper");
      const activeTool = tool === "dropper" || !brush ? { kind: "dropper" } : { kind: "pencil", stamp: brush };
      return <>
        <button onClick={() => setTool("pencil")}>use brush</button>
        {canvasFor({ editSession: s, activeTool, onDropperPick: setBrush as (value: unknown) => void })}
      </>;
    }
    const { container } = render(<Shell />);
    const canvas = container.querySelector("canvas.map-canvas__stage") as HTMLCanvasElement;
    canvas.focus();
    key(canvas, "ArrowRight", true); key(canvas, "ArrowDown", true); // anchor (0,0), cursor (1,1)
    key(canvas, "Enter");
    fireEvent.click(screen.getByText("use brush"));
    canvas.focus();
    keys(canvas, "ArrowLeft", "ArrowUp", "ArrowRight", "Enter"); // cursor (1,0)
    await waitFor(() => expect(s.endStroke).toHaveBeenCalledTimes(1));
    expect(applied(s.applyPaint)).toEqual([{ tool: "pencil", stamp, origin: { x: 1, y: 0 },
      targets: [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }] }]);
  });

  it("Ctrl+Arrow pans the view by one step and leaves the cursor cell where it was", () => {
    const onViewChange = vi.fn();
    const { canvas } = mountCanvas({ editSession: session(), activeTool: { kind: "dropper" }, view: { zoom: 1, pan: { x: 5, y: 7 } }, onViewChange });
    canvas.focus();
    keys(canvas, "ArrowRight");
    onViewChange.mockClear();
    expect(fireEvent.keyDown(canvas, { key: "ArrowDown", ctrlKey: true })).toBe(false);
    expect(onViewChange).toHaveBeenCalledTimes(1);
    expect(onViewChange).toHaveBeenCalledWith({ zoom: 1, pan: { x: 5, y: 7 - 64 } });
    expect(canvas.getAttribute("aria-label")).toBe("Map canvas, cell 1,0");
  });
});
