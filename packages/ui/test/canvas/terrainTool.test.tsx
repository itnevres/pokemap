// Plan 14B-6 part 2: the Terrain tool on the map, both families through the real adapters.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { TerrainBrush } from "@pokemap/core/terrain/model";
import type { GbcMapPayload } from "@pokemap/core/gbc/wire";
import type { GbcMapEvents } from "@pokemap/core/gbc/model/types";
import { MapCanvas } from "../../src/components/MapCanvas.js";
import { MapEditingWorkspace } from "../../src/components/MapEditingWorkspace.js";
import { useMapEditing } from "../../src/hooks/useMapEditing.js";
import type { MapLayoutData } from "../../src/hooks/useMapLayout.js";
import type { UseEditSessionResult } from "../../src/hooks/useEditSession.js";
import { GbcMapCanvas } from "../../src/gbc/GbcMapCanvas.js";
import { GbcMapEditing } from "../../src/gbc/GbcMapEditing.js";
import type { UseGbcEditSessionResult } from "../../src/gbc/hooks/useGbcEditSession.js";

vi.mock("../../src/encounters/useMapEncounterSummaries.js", () => ({
  useMapEncounterSummaries: () => ({ summaries: [], error: null }),
}));

// 5x5 maps. Erased block 0; role 0 (no terrain neighbour) 1, role E 2, role W 3, centre 4. Hand derivation: painting
// (2,2) next to a lone block at (1,2) makes (1,2) "terrain to the east" (2) and (2,2) "terrain to the west" (3).
const brush = (family: "gba" | "gbc", extra: Partial<TerrainBrush> = {}): TerrainBrush => ({
  id: "water", name: "Water", family, tilesetFiles: ["t"], ...(family === "gba" ? { split: { version: "emerald", tiles: 512, metatiles: 512, pals: 6 } } : {}),
  roles: { "0": { metatileId: 1 }, "4": { metatileId: 2 }, "64": { metatileId: 3 }, "255": { metatileId: 4 } },
  extraMembers: [], erase: { metatileId: 0 }, createdAt: 0, ...extra,
});
const grid = (set: Record<string, number> = {}) => Array.from({ length: 25 }, (_, i) => ({ metatileId: set[`${i % 5},${Math.floor(i / 5)}`] ?? 0, collision: 0, elevation: 0 }));

const gbaData = (objects: { x: number; y: number }[]): MapLayoutData => ({
  map: { id: "MAP_A", name: "A", layout: "L", music: "M", regionMapSection: "S", mapType: "T", weather: "W", header: {}, connections: [],
    objectEvents: objects.map((o) => ({ ...o, elevation: 0, graphicsId: "GFX_BOY", movementType: "M", script: "S" })), warpEvents: [], coordEvents: [], bgEvents: [] },
  layout: { id: "L", name: "A_Layout", width: 5, height: 5, borderWidth: 1, borderHeight: 1, primaryTileset: "p", secondaryTileset: "s", borderFilepath: "b", blockdataFilepath: "m" },
  split: { version: "emerald", tiles: 512, metatiles: 512, pals: 6 }, blocks: grid().map((b) => ({ ...b, behavior: 0 })), primaryCount: 512, secondaryCount: 0, tilesetFiles: ["t"],
} as unknown as MapLayoutData);
const gbcEvents = (objects: { x: number; y: number }[]): GbcMapEvents => ({ warps: [], coords: [], bgs: [], sceneScripts: [], callbacks: [], objectConsts: [],
  objects: objects.map((o) => ({ ...o, sprite: "SPRITE_BOY", movement: "M", radiusX: 0, radiusY: 0, hour1: "-1", hour2: "-1", palette: "0", objectType: "T", sightRange: 0, script: "S", eventFlag: "-1" })) }) as unknown as GbcMapEvents;
const gbcData = (events: GbcMapEvents): GbcMapPayload & { tilesetFiles: string[] } => ({
  family: "gbc",
  map: { name: "A", constName: "A", group: 1, number: 1, width: 5, height: 5, blkPath: "a.blk", tileset: "T", environment: "E", landmark: "L", music: "X",
    phoneFlag: "0", palette: "P", fishGroup: "0", border: 1, connectionFlags: "0", connections: [] },
  layout: { blkPath: "a.blk", width: 5, height: 5 }, blocks: grid(), metatileCount: 6, tileset: { constName: "T", name: "T" },
  collision: Array.from({ length: 6 }, () => ({ tl: 0, tr: 0, bl: 0, br: 0 })), collisionInfo: { "0": { name: "COLL_FLOOR", category: "land", talk: false } },
  events, defects: [], incomplete: [], paddingWidth: 3, tilesetFiles: ["t"],
});

let fills: number[][] = [];
const context = { imageSmoothingEnabled: true, drawImage: vi.fn(), clearRect: vi.fn(), putImageData: vi.fn(), save: vi.fn(), restore: vi.fn(),
  strokeRect: vi.fn(), fillRect: (...rect: number[]) => { fills.push(rect); }, setLineDash: vi.fn(),
  getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h })) };
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(224);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(224);
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const VIEW = { zoom: 1 as const, pan: { x: 0, y: 0 } };
type Mode = "paint" | "erase";
interface Options { blocks?: ReturnType<typeof grid>; events?: { x: number; y: number }[]; mode?: Mode; canRedo?: boolean; mapName?: string }

function session() {
  const log: string[] = [];
  const note = (name: string) => vi.fn(async (..._: unknown[]) => { log.push(name); });
  return { log, beginStroke: note("begin"), applyPaint: note("apply"), endStroke: note("end"), undo: note("undo"), redo: note("redo"),
    discard: note("discard"), moveEvent: note("move"), addEvent: note("add"), deleteEvent: note("delete"), markClean: vi.fn(), applyExternalMapUpdate: vi.fn(), isDirty: false, canUndo: true };
}
/** `step` is what `eventCellPx` counts in: GBA events are on metatiles, GBC events on 16px steps. */
const FAMILIES = [
  {
    family: "gba" as const, px: 16, name: "object #0 GFX_BOY",
    element(s: ReturnType<typeof session>, o: Options) {
      const data = stable(["gba", o.events], () => gbaData(o.events ?? []));
      return <MapCanvas mapName={o.mapName ?? "A"} data={data} view={VIEW} activeTool={stable(["tool", "gba", o.mode], () => ({ kind: "terrain" as const, brush: brush("gba"), mode: o.mode ?? "paint" }))}
        editSession={{ ...s, canRedo: !!o.canRedo, blocks: o.blocks ?? BLANK, border: [], map: data.map } as unknown as UseEditSessionResult} />;
    },
  },
  {
    family: "gbc" as const, px: 32, name: "object #0 SPRITE_BOY",
    element(s: ReturnType<typeof session>, o: Options) {
      // The GBA-style cell coordinates of the tests become the block's top-left step.
      const events = stable(["gbc", o.events], () => gbcEvents((o.events ?? []).map((e) => ({ x: 2 * e.x, y: 2 * e.y }))));
      return <GbcMapCanvas mapName={o.mapName ?? "A"} data={stable(["gbcData", o.events], () => gbcData(events))} time="day" view={VIEW} activeTool={stable(["tool", "gbc", o.mode], () => ({ kind: "terrain" as const, brush: brush("gbc"), mode: o.mode ?? "paint" }))}
        editSession={{ ...s, canRedo: !!o.canRedo, blocks: o.blocks ?? BLANK, events } as unknown as UseGbcEditSessionResult} />;
    },
  },
];
const BLANK = grid();
// Map and event objects keep their identity across rerenders, as the real stores do: a test must not pass only because
// a rebuilt object happened to refresh the ghost.
const cache = new Map<string, unknown>();
function stable<T>(key: unknown, make: () => T): T {
  const id = JSON.stringify(key);
  if (!cache.has(id)) cache.set(id, make());
  return cache.get(id) as T;
}

describe.each(FAMILIES)("$family terrain tool", ({ family, px, name, element }) => {
  // Border ring of one block/metatile: the map starts one cell in.
  const at = (x: number, y: number, buttons = 1) => ({ clientX: px * (x + 1.5), clientY: px * (y + 1.5), button: 0, buttons });
  const rect = (x: number, y: number) => [px * (x + 1), px * (y + 1), px, px];
  function mount(options: Options = {}) {
    const s = session();
    let opts = options;
    const host = render(element(s, opts));
    const canvas = host.container.querySelector("canvas.map-canvas__stage") as HTMLCanvasElement;
    fireEvent.load(host.container.querySelector("img")!);
    return {
      s, canvas,
      update(next: Options) { opts = { ...opts, ...next }; host.rerender(element(s, opts)); },
      hover(x: number, y: number) { fills = []; fireEvent.mouseMove(canvas, at(x, y, 0)); },
      async stroke(...cells: [number, number][]) {
        const ends = s.endStroke.mock.calls.length + 1;
        fireEvent.mouseDown(canvas, at(...cells[0]!));
        for (const cell of cells.slice(1)) fireEvent.mouseMove(canvas, at(...cell));
        fireEvent.mouseUp(canvas, at(...cells.at(-1)!, 0));
        await waitFor(() => expect(s.endStroke).toHaveBeenCalledTimes(ends));
        await act(async () => {});
      },
    };
  }
  const sent = (s: ReturnType<typeof session>) => s.applyPaint.mock.calls.map((c) => c[0]);
  const body = (x: number, y: number, mode: Mode = "paint") => ({ tool: "terrain", brushId: "water", mode, targets: [{ x, y }] });
  const notice = () => screen.queryByRole("status");

  it("hover draws exactly the changed cells, the repaired neighbour included", () => {
    const view = mount({ blocks: grid({ "1,2": 1 }) });
    view.hover(2, 2);
    expect(fills).toEqual([rect(1, 2), rect(2, 2)]);
  });

  it("previews on the staged grid as it is after an apply", () => {
    const view = mount();
    view.hover(2, 2);
    expect(fills).toEqual([rect(2, 2)]);
    fills = [];
    view.update({ blocks: grid({ "1,2": 1 }) });
    expect(fills.slice(-2)).toEqual([rect(1, 2), rect(2, 2)]);
  });

  it("erase previews only terrain cells", () => {
    const view = mount({ mode: "erase", blocks: grid({ "1,2": 2, "2,2": 3 }) });
    view.hover(4, 4);
    expect(fills).toEqual([]);
    view.hover(2, 2);
    expect(fills).toEqual([rect(1, 2), rect(2, 2)]);
  });

  it("the ghost stays inside the map at the edge", () => {
    const view = mount();
    view.hover(0, 0);
    expect(fills).toEqual([rect(0, 0)]);
  });

  it("a drag over three cells queues three bodies between one begin and one end", async () => {
    const view = mount();
    await view.stroke([0, 0], [1, 0], [1, 0], [2, 0]);
    expect(view.s.log).toEqual(["begin", "apply", "apply", "apply", "end"]);
    expect(sent(view.s)).toEqual([body(0, 0), body(1, 0), body(2, 0)]);
  });

  it("Enter sends one body at the keyboard cursor, in the tool's mode", async () => {
    const view = mount({ mode: "erase" });
    fireEvent.keyDown(view.canvas, { key: "ArrowRight" });
    fireEvent.keyDown(view.canvas, { key: "Enter" });
    await waitFor(() => expect(view.s.endStroke).toHaveBeenCalledTimes(1));
    expect(sent(view.s)).toEqual([body(1, 0, "erase")]);
  });

  it("an event under a repaired neighbour raises one notice naming it, at the end of the stroke", async () => {
    const view = mount({ blocks: grid({ "1,2": 1 }), events: [{ x: 1, y: 2 }] });
    fireEvent.mouseDown(view.canvas, at(2, 2));
    await act(async () => {});
    expect(notice()).toBeNull();
    fireEvent.mouseUp(view.canvas, at(2, 2, 0));
    await act(async () => {});
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(notice()!.textContent).toBe(`Terrain painted over 1 event(s): ${name}Undo`);
  });

  it("no notice when the stroke covers no event", async () => {
    const view = mount({ events: [{ x: 4, y: 4 }] });
    await view.stroke([2, 2]);
    expect(notice()).toBeNull();
  });

  it("no notice when the stroke fails: its Undo would remove an earlier step", async () => {
    const view = mount({ events: [{ x: 2, y: 2 }] });
    view.s.applyPaint.mockRejectedValueOnce(new Error("refused"));
    await view.stroke([2, 2]);
    expect(notice()).toBeNull();
  });

  it("the notice's Undo calls undo once and removes it", async () => {
    const view = mount({ events: [{ x: 2, y: 2 }] });
    await view.stroke([2, 2]);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(view.s.undo).toHaveBeenCalledTimes(1);
    expect(notice()).toBeNull();
  });

  it.each([
    ["any other undo", { canRedo: true }],
    ["a map switch", { mapName: "B" }],
    ["an event change", { events: [{ x: 3, y: 3 }] }],
  ] as [string, Options][])("the notice goes away on %s", async (_label, next) => {
    const view = mount({ events: [{ x: 2, y: 2 }] });
    await view.stroke([2, 2]);
    expect(notice()).not.toBeNull();
    view.update(next);
    expect(notice()).toBeNull();
  });

  it("the notice goes away on the next stroke", async () => {
    const view = mount({ events: [{ x: 2, y: 2 }] });
    await view.stroke([2, 2]);
    await view.stroke([4, 4]);
    expect(notice()).toBeNull();
  });

  it("the rail: no brush or a disabled brush leaves the tool inert, a usable one paints", async () => {
    const terrain = { list: async () => [brush(family), brush(family, { id: "bad", name: "Broken", roles: {} })],
      create: vi.fn(), replace: vi.fn(), rename: vi.fn(), remove: vi.fn() };
    const s = session();
    const events = gbcEvents([]);
    const data = gbaData([]);
    const gbaSession = { ...s, canRedo: false, blocks: BLANK, border: [], map: data.map } as unknown as UseEditSessionResult;
    function Gba() {
      const editing = useMapEditing({ editSession: gbaSession, layoutData: data, mapName: "A" });
      return <MapEditingWorkspace mapName="A" data={data} editSession={gbaSession} editing={editing} terrain={terrain}
        renderCanvas={(props) => <MapCanvas {...props} view={VIEW} />} />;
    }
    const host = render(family === "gba" ? <Gba /> : <GbcMapEditing mapName="A" data={gbcData(events)} time="day" terrain={terrain}
      session={{ ...s, canRedo: false, blocks: BLANK, events } as unknown as UseGbcEditSessionResult}
      hoveredMetatileId={null} onHoverMetatile={() => {}} onOpenSave={() => {}} renderCanvas={(props) => <GbcMapCanvas {...props!} view={VIEW} />} />);
    const click = async () => {
      const canvas = host.container.querySelector("canvas.map-canvas__stage") as HTMLCanvasElement;
      fireEvent.mouseDown(canvas, at(2, 2)); fireEvent.mouseUp(canvas, at(2, 2, 0));
      await act(async () => {});
    };
    await screen.findByText("Water");
    fireEvent.click(screen.getByRole("button", { name: /^Terrain/ }));
    await click();
    fireEvent.click(screen.getByText("Broken"));
    await click();
    expect(s.beginStroke).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Water"));
    await click();
    expect(sent(s)).toEqual([body(2, 2)]);
  });
});
