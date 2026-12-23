import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, renderHook, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { GbcMapEditing, type GbcMapEditingCanvasProps } from "../../src/gbc/GbcMapEditing.js";
import type { UseGbcEditSessionResult } from "../../src/gbc/hooks/useGbcEditSession.js";
import type { GbcMapPayload } from "@pokemap/core/gbc/wire";
import type { GbcMapEvents } from "@pokemap/core/gbc/model/types";
import { gbcAdapter } from "../../src/gbc/adapter.js";
import { hasPendingSessionMutations, sessionMutationBarrier, useEditSessionCore, type BlockEditSession } from "../../src/shared/useEditSessionCore.js";

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

// 3x2 blocks, origin (32,32): client (72,72) = block (1,1) = step (2,2); client (84,100) = step (3,4).
const OBJECT = { x: 2, y: 2, sprite: "SPRITE_TEACHER", moveData: "M", radiusX: 0, radiusY: 0, hour1: "-1", hour2: "-1", palette: "0", objectType: "OBJECTTYPE_SCRIPT", sightRange: 0, script: "S", eventFlag: "-1", lineIndex: 0 };
const WARP = { x: 3, y: 4, mapConst: "ELMS_HOUSE", destWarp: 1, lineIndex: 0 };
const EVENTS: GbcMapEvents = { warps: [WARP], coords: [], bgs: [], objects: [OBJECT], sceneScripts: [], callbacks: [], objectConsts: [] };
const BLOCKS = [0, 1, 2, 3, 4, 5].map((metatileId) => ({ metatileId }));

const DATA: GbcMapPayload = {
  family: "gbc",
  map: { name: "M", constName: "M", group: 1, number: 1, width: 3, height: 2, blkPath: "maps/M.blk", tileset: "T", environment: "E", landmark: "L", music: "X", phoneFlag: "0", palette: "P", fishGroup: "0", border: 1, connectionFlags: "0", connections: [] },
  layout: { blkPath: "maps/M.blk", width: 3, height: 2 },
  blocks: BLOCKS, metatileCount: 6, tileset: { constName: "T", name: "T" },
  collision: Array.from({ length: 6 }, () => ({ tl: 0, tr: 0, bl: 0, br: 0 })),
  collisionInfo: { "0": { name: "COLL_FLOOR", category: "land", talk: false } },
  events: EVENTS, defects: [], incomplete: [], paddingWidth: 3,
};

function stub(over: Partial<UseGbcEditSessionResult> = {}): UseGbcEditSessionResult {
  return {
    blocks: BLOCKS, events: EVENTS, isDirty: false, canUndo: false, canRedo: false,
    beginStroke: vi.fn(() => Promise.resolve()), applyPaint: vi.fn(() => Promise.resolve()), endStroke: vi.fn(() => Promise.resolve()),
    undo: vi.fn(() => Promise.resolve()), redo: vi.fn(() => Promise.resolve()), discard: vi.fn(() => Promise.resolve()), markClean: vi.fn(),
    moveEvent: vi.fn(() => Promise.resolve()), addEvent: vi.fn(() => Promise.resolve()),
    deleteEvent: vi.fn(() => Promise.resolve({ warpRenumberWarnings: [] })),
    ...over,
  };
}

function mount(session: UseGbcEditSessionResult, mapName = "M") {
  const el = (n: string) => <GbcMapEditing mapName={n} data={DATA} time="day" session={session} hoveredMetatileId={null} onHoverMetatile={() => {}} onOpenSave={() => {}} />;
  const u = render(el(mapName));
  const canvas = () => document.querySelector("canvas.map-canvas__stage") as HTMLCanvasElement;
  return { ...u, canvas, switchTo: (n: string) => u.rerender(el(n)) };
}
const click = (c: HTMLElement, x: number, y: number) => {
  fireEvent.mouseDown(c, { clientX: x, clientY: y, button: 0 });
  fireEvent.mouseUp(c, { clientX: x, clientY: y, button: 0 });
};

describe("GbcMapEditing wiring (spec review F2/F5/F6, QR I1)", () => {
  it("a delete refusal shows the server's text in a role=alert, and the next success clears it", async () => {
    const s = stub({ deleteEvent: vi.fn(() => Promise.reject(new Error("M object[0]: const M_TEACHER is still referenced"))) });
    const m = mount(s);
    click(m.canvas(), 72, 72); // select the object
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("const M_TEACHER is still referenced"));
    // a later successful op (Duplicate) clears it
    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(s.addEvent).toHaveBeenCalled();
  });

  it("the banner can be dismissed", async () => {
    const m = mount(stub({ deleteEvent: vi.fn(() => Promise.reject(new Error("nope"))) }));
    click(m.canvas(), 72, 72);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a warp delete lists the renumber warnings in a role=status and clears the selection", async () => {
    const s = stub({ deleteEvent: vi.fn(() => Promise.resolve({ warpRenumberWarnings: [{ fromMap: "Other", warpIndex: 2, destWarp: 3 }] })) });
    const m = mount(s);
    click(m.canvas(), 84, 100); // the warp at step (3,4)
    expect(screen.getByText("Warp event #0")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Other warp[2] → 3"));
    expect(s.deleteEvent).toHaveBeenCalledWith("warp", 0);
    expect(screen.queryByText("Warp event #0")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss warnings" }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("Duplicate selects the new copy (index = list length before the call)", async () => {
    // addEvent appends to this session's list, as the server does
    const events: GbcMapEvents = { ...EVENTS, objects: [OBJECT] };
    const s = stub({ events, addEvent: vi.fn(() => { events.objects = [...events.objects, { ...OBJECT, x: 3 }]; return Promise.resolve(); }) });
    const m = mount(s);
    click(m.canvas(), 72, 72);
    expect(screen.getByText("Object event #0")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));
    await waitFor(() => expect(screen.getByText("Object event #1")).toBeTruthy());
    expect((s.addEvent as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toBe("object");
  });

  it("Discard asks GBA's exact question; cancel discards nothing, confirm does", async () => {
    const s = stub({ isDirty: true, canUndo: true });
    mount(s);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Discard Changes" }));
    expect(confirm).toHaveBeenCalledWith("Discard all unsaved changes on this map? This cannot be undone.");
    expect(s.discard).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Discard Changes" }));
    expect(s.discard).toHaveBeenCalledTimes(1);
    confirm.mockRestore();
  });

  it("a failed discard surfaces its message", async () => {
    mount(stub({ isDirty: true, discard: vi.fn(() => Promise.reject(new Error("POST /api/edit/M/discard -> 500"))) }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Discard Changes" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("discard -> 500"));
  });

  it("a paint request's failure text reaches the banner (not a generic message)", async () => {
    const s = stub({ beginStroke: vi.fn(() => Promise.reject(new Error("POST /api/edit/M/paint/begin -> 500"))) });
    const m = mount(s);
    fireEvent.click(screen.getByRole("button", { name: "Pencil" }));
    fireEvent.click(screen.getByLabelText("metatile 0x3"));
    click(m.canvas(), 72, 72);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("paint/begin -> 500"));
  });

  it("the picked stamp is keyed by map: it does not survive a switch", async () => {
    const s = stub();
    const m = mount(s);
    fireEvent.click(screen.getByRole("button", { name: "Pencil" }));
    fireEvent.click(screen.getByLabelText("metatile 0x3"));
    expect(screen.getByLabelText("metatile 0x3").className).toContain("--picked");
    m.switchTo("N");
    expect(document.querySelector(".gbc-metatile-palette__cell--picked")).toBeNull();
    click(m.canvas(), 72, 72); // pencil with no stamp is inert: no stroke
    expect(s.beginStroke).not.toHaveBeenCalled();
    m.switchTo("M");
    expect(document.querySelector(".gbc-metatile-palette__cell--picked")).toBeNull();
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function localHost(session: UseGbcEditSessionResult) {
  let props!: GbcMapEditingCanvasProps;
  const el = (name: string) => <GbcMapEditing mapName={name} data={DATA} time="day" session={session}
    hoveredMetatileId={null} onHoverMetatile={() => {}} onOpenSave={() => {}}
    renderCanvas={(p) => { props = p!; return <div data-testid="persistent-canvas-slot" />; }} />;
  const view = render(el("M"));
  return { current: () => props, switchTo: (name: string) => view.rerender(el(name)) };
}

describe("GbcMapEditing per-visit local state", () => {
  it("retires stamp, event and error on an actual visit, including A to B to A without intervening picks", () => {
    const host = localHost(stub());
    const slot = screen.getByTestId("persistent-canvas-slot");
    fireEvent.click(screen.getByRole("button", { name: "Pencil" }));
    fireEvent.click(screen.getByLabelText("metatile 0x3"));
    act(() => { host.current().onSelectEvent?.({ kind: "object", index: 0 }); host.current().onEditError?.("old error"); });
    host.switchTo("N");
    expect(screen.queryByRole("alert")).toBeNull();
    host.switchTo("M");
    expect(host.current().activeTool).toBeNull();
    expect(host.current().selectedEvent).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Pencil" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("persistent-canvas-slot")).toBe(slot);
  });

  it("retires warp warnings instead of hiding them for a return visit", async () => {
    const host = localHost(stub({ deleteEvent: vi.fn(async () => ({ warpRenumberWarnings: [{ fromMap: "Other", warpIndex: 2, destWarp: 3 }] })) }));
    act(() => host.current().onSelectEvent?.({ kind: "warp", index: 0 }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Other"));
    host.switchTo("N");
    host.switchTo("M");
    expect(screen.queryByRole("status")).toBeNull();
  });

  const cases = ["move", "delete", "duplicate", "undo", "redo", "discard"] as const;
  for (const op of cases) for (const aba of [false, true]) for (const failure of [false, true]) {
    it("ignores stale " + op + (failure ? " rejection" : " success") + (aba ? " after A to B to A" : " on B"), async () => {
      const pending = deferred<void>();
      const session = stub({ canUndo: true, canRedo: true, isDirty: true });
      const fn = vi.fn((..._args: unknown[]) => pending.promise);
      if (op === "move") session.moveEvent = fn;
      if (op === "delete") session.deleteEvent = (...args) => fn(...args).then(() => ({ warpRenumberWarnings: [{ fromMap: "Stale", warpIndex: 2, destWarp: 3 }] }));
      if (op === "duplicate") session.addEvent = fn;
      if (op === "undo") session.undo = fn;
      if (op === "redo") session.redo = fn;
      if (op === "discard") session.discard = fn;
      const host = localHost(session);
      act(() => host.current().onSelectEvent?.({ kind: "object", index: 0 }));
      if (op === "move") act(() => host.current().onMoveEvent?.({ kind: "object", index: 0, x: 3, y: 3 }));
      else if (op === "discard") {
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
        fireEvent.click(screen.getByRole("button", { name: "Discard Changes" }));
        confirm.mockRestore();
      } else fireEvent.click(screen.getByRole("button", { name: op === "duplicate" ? "Duplicate" : op === "delete" ? "Delete" : op === "undo" ? "Undo" : "Redo" }));
      expect(fn).toHaveBeenCalledTimes(1);
      host.switchTo("N");
      if (aba) host.switchTo("M");
      fireEvent.click(screen.getByRole("button", { name: "Pencil" }));
      fireEvent.click(screen.getByLabelText("metatile 0x3"));
      act(() => { host.current().onSelectEvent?.({ kind: "warp", index: 0 }); host.current().onEditError?.("current visit error"); });
      await act(async () => {
        if (failure) pending.reject(new Error("stale error"));
        else pending.resolve();
      });
      expect(host.current().selectedEvent).toEqual({ kind: "warp", index: 0 });
      expect(screen.getByLabelText("metatile 0x3").className).toContain("--picked");
      expect(screen.getByRole("alert").textContent).toContain("current visit error");
      expect(screen.queryByRole("status")).toBeNull();
    });
  }

  it.each([false, true])("ignores a captured canvas error callback after a new visit (ABA=%s)", (aba) => {
    const host = localHost(stub());
    const old = host.current().onEditError!;
    host.switchTo("N");
    if (aba) host.switchTo("M");
    act(() => host.current().onEditError?.("current visit error"));
    act(() => old("stale canvas error"));
    expect(screen.getByRole("alert").textContent).toContain("current visit error");
  });
});

describe("GbcMapEditing block editor mount (Plan 14.2 Task 14a)", () => {
  const body = {
    blockId: 5, viaBorder: false, revision: "r1",
    block: {
      tiles: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
      collision: ["FLOOR", "WALL", "FLOOR", "WATER"],
      tilePalettes: Array.from({ length: 16 }, () => "GRAY"),
    },
    sheet: {
      url: "/api/block-sheet/A.png?tv=1&time=nite", tileCount: 64,
      tileIds: Array.from({ length: 64 }, (_, i) => 0x10 + i), reservedTiles: [],
    },
    options: { collision: ["FLOOR", "WALL", "WATER"], palettes: ["GRAY", "RED"] },
    usage: {
      files: ["blocks.bin"], tilesets: ["A"],
      maps: [{ map: "M", interior: 1, border: 0, block0AsBorder: 0 }], sharedGrids: [],
    },
    owner: null, limits: { nextId: 6, cap: 256 },
  };
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
  let finishMutation: (() => void) | undefined;
  let mutationReply: Promise<Response> | undefined;

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
    const previousFetch = globalThis.fetch;
    fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/edit/M/block" && (init?.method ?? "GET") === "GET") {
        return new Response(JSON.stringify(body), { status: 200 });
      }
      if (url.pathname === "/api/edit/M/block/apply" && init?.method === "POST" && mutationReply) return mutationReply;
      return previousFetch(input, init);
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(async () => {
    finishMutation?.();
    await sessionMutationBarrier("M");
    finishMutation = undefined;
    mutationReply = undefined;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function sessionWithBlockEditor() {
    return {
      ...stub(),
      blockCheck: vi.fn<BlockEditSession["blockCheck"]>().mockResolvedValue(null),
      blockPreview: vi.fn<BlockEditSession["blockPreview"]>().mockResolvedValue(null),
      blockApply: vi.fn<BlockEditSession["blockApply"]>().mockResolvedValue(true),
    };
  }

  function workspace(session: ReturnType<typeof sessionWithBlockEditor>, mapName = "M", time: "day" | "nite" = "day") {
    return <GbcMapEditing mapName={mapName} data={DATA} time={time} session={session}
      hoveredMetatileId={null} onHoverMetatile={() => {}} onOpenSave={() => {}} blockEditorSpec={gbcAdapter.blockEditorSpec} />;
  }

  async function openDialog(container: HTMLElement) {
    const canvas = container.querySelector("canvas.map-canvas__stage") as HTMLCanvasElement;
    expect(canvas).not.toBeNull();
    const { width, height } = canvas;
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0, toJSON() {},
    });
    // Default zoom 1, pan (0,0); one 32px border ring gives origin (32,32).
    // source = ((112-0)/1,(80-0)/1) = (112,80); cell = floor((source-origin)/32) = (2,1).
    // A 16px event-step lookup would wrongly return (5,3), outside this 3x2 block map.
    expect(fireEvent.contextMenu(canvas, { clientX: 112, clientY: 80, button: 2 })).toBe(false);
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit block" }));
    await waitFor(() => {
      const panel = document.querySelector(".block-editor");
      expect(panel).not.toBeNull();
      expect(panel?.getAttribute("role")).toBe("dialog");
    });
    await screen.findByRole("button", { name: "OK" });
  }

  function blockRequests() {
    return fetchMock.mock.calls.map(([input]) => new URL(String(input), "http://localhost"))
      .filter(url => url.pathname === "/api/edit/M/block");
  }

  it("choosing Edit block renders the dialog for that block cell", async () => {
    const { container } = render(workspace(sessionWithBlockEditor()));
    await openDialog(container);
    const requests = blockRequests();
    expect(requests).toHaveLength(1);
    expect(requests[0]!.searchParams.get("x")).toBe("2");
    expect(requests[0]!.searchParams.get("y")).toBe("1");
  });

  it("a map switch closes the dialog", async () => {
    const session = sessionWithBlockEditor();
    const { container, rerender } = render(workspace(session));
    await openDialog(container);
    rerender(workspace(session, "N"));
    expect(document.querySelector(".block-editor")).toBeNull();
  });

  it("passes the current night time to the dialog's block request", async () => {
    const { container } = render(workspace(sessionWithBlockEditor(), "M", "nite"));
    await openDialog(container);
    const requests = blockRequests();
    expect(requests).toHaveLength(1);
    // useBlockEditor puts time on the GET that supplies preview sheet data, rather than blockPreview's body.
    expect(requests[0]!.searchParams.get("time")).toBe("nite");
  });

  function stage(container: HTMLElement) {
    const canvas = container.querySelector("canvas.map-canvas__stage") as HTMLCanvasElement;
    expect(canvas).not.toBeNull();
    const { width, height } = canvas;
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0, toJSON() {},
    });
    return canvas;
  }

  it("without blockEditorSpec leaves the browser menu untouched", () => {
    const { container } = render(<GbcMapEditing mapName="M" data={DATA} time="day" session={sessionWithBlockEditor()}
      hoveredMetatileId={null} onHoverMetatile={() => {}} onOpenSave={() => {}} />);
    // Origin=(32,32), zoom=1, pan=0: source=(112,80) -> block (2,1), as openDialog derives.
    expect(fireEvent.contextMenu(stage(container), { clientX: 112, clientY: 80, button: 2 })).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.querySelector(".block-editor")).toBeNull();
  });

  it("disables Edit block while a real session mutation is pending for the current map", async () => {
    mutationReply = new Promise<Response>(resolve => { finishMutation = () => resolve(new Response("{}", { status: 200 })); });
    const { result } = renderHook(() => useEditSessionCore("/api/edit", "M", DATA.blocks));
    let pending!: ReturnType<typeof result.current.post>;
    act(() => { pending = result.current.post("/block/apply", {}); });
    expect(hasPendingSessionMutations("M")).toBe(true);
    const { container } = render(workspace(sessionWithBlockEditor()));
    // The same (112,80) centre is block (2,1): floor(((p-0)/1-32)/32).
    try {
      expect(fireEvent.contextMenu(stage(container), { clientX: 112, clientY: 80, button: 2 })).toBe(false);
      const item = screen.getByRole("menuitem", { name: /Edit block.*Wait for the current change to finish/ });
      expect((item as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(item);
      expect(document.querySelector(".block-editor")).toBeNull();
    } finally {
      await act(async () => { finishMutation!(); await pending; await sessionMutationBarrier("M"); });
    }
    expect(hasPendingSessionMutations("M")).toBe(false);
  });

  // Plan 14.2 fix hop A: the palette is sized from the map payload, which only refetches when the map
  // changes -- so a block the editor appended ("Save as new") would stay invisible until a reload.
  // Every session reply now carries the map's effective metatile count and the workspace prefers it.
  it("Plan 14.2 I1: the palette follows the session's metatileCount, and shrinks again on the undo reply", () => {
    const session = sessionWithBlockEditor();
    const { rerender } = render(workspace(session));
    // DATA.metatileCount is 6: ids 0x0..0x5 exist, 0x6 is not offered yet.
    expect(screen.queryByRole("button", { name: "metatile 0x5" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "metatile 0x6" })).toBeNull();
    // The reply after a saveAsNew append reports metatileCount 6 -> 7, so the palette grows a cell.
    rerender(workspace({ ...session, metatileCount: 7 }));
    expect(screen.getByRole("button", { name: "metatile 0x6" })).not.toBeNull();
    // The reply after undoing that append reports 6 again, so the cell that no longer exists is gone.
    rerender(workspace(session));
    expect(screen.queryByRole("button", { name: "metatile 0x6" })).toBeNull();
  });

  // Plan 14.2 fix hop A (F5, spec 3e): the Edit block entry points wait on EVERY action barrier, not only
  // the two routes the shared core tracks (`/event/create`, `/block/apply`). The workspace's own
  // `editRequests` counter is what sees an undo in flight.
  it("Plan 14.2 F5: Edit block is disabled while an undo is in flight, and re-enables when it settles", async () => {
    let finishUndo!: () => void;
    const undo = new Promise<void>(resolve => { finishUndo = resolve; });
    const session = {
      ...stub({ canUndo: true, undo: vi.fn(() => undo) }),
      blockCheck: vi.fn<BlockEditSession["blockCheck"]>().mockResolvedValue(null),
      blockPreview: vi.fn<BlockEditSession["blockPreview"]>().mockResolvedValue(null),
      blockApply: vi.fn<BlockEditSession["blockApply"]>().mockResolvedValue(true),
    };
    const { container } = render(workspace(session));
    const canvas = stage(container);

    // Start the undo and hold it open: the request is in flight, the session mutation registry never saw it.
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(session.undo).toHaveBeenCalled();
    expect(hasPendingSessionMutations("M")).toBe(false);

    // The context menu's Edit block item is disabled, with the shared message (same (112,80) -> block (2,1)).
    expect(fireEvent.contextMenu(canvas, { clientX: 112, clientY: 80, button: 2 })).toBe(false);
    const item = screen.getByRole("menuitem", { name: /Edit block.*Wait for the current change to finish/ });
    expect((item as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(item);
    expect(document.querySelector(".block-editor")).toBeNull();
    // The palette's right-click entry point is gated by the same barrier.
    expect(fireEvent.contextMenu(screen.getByRole("button", { name: "metatile 0x3" }), { button: 2 })).toBe(false);
    expect(document.querySelector(".block-editor")).toBeNull();

    // Settle the undo: the barrier clears and Edit block works again.
    await act(async () => { finishUndo(); await undo; });
    fireEvent.contextMenu(canvas, { clientX: 112, clientY: 80, button: 2 });
    const enabled = screen.getByRole("menuitem", { name: "Edit block" });
    expect((enabled as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(enabled);
    await waitFor(() => expect(document.querySelector(".block-editor")).not.toBeNull());
  });

  // Task 14b: the GBC workspace's same dialog is reachable from the palette (right-click) and from
  // the Edit block tool on the canvas.
  describe("palette and tool entry points (Plan 14.2 Task 14b)", () => {
    it("suppresses the palette menu while a session mutation is pending", async () => {
      mutationReply = new Promise<Response>(resolve => { finishMutation = () => resolve(new Response("{}", { status: 200 })); });
      const { result } = renderHook(() => useEditSessionCore("/api/edit", "M", DATA.blocks));
      let pending!: ReturnType<typeof result.current.post>;
      act(() => { pending = result.current.post("/block/apply", {}); });
      expect(hasPendingSessionMutations("M")).toBe(true);
      render(workspace(sessionWithBlockEditor()));
      try {
        expect(fireEvent.contextMenu(screen.getByRole("button", { name: "metatile 0x3" }), { button: 2 })).toBe(false);
        expect(document.querySelector(".block-editor")).toBeNull();
      } finally {
        await act(async () => { finishMutation!(); await pending; await sessionMutationBarrier("M"); });
      }
      expect(hasPendingSessionMutations("M")).toBe(false);
    });

    it("leaves the palette browser menu untouched without a block editor spec", () => {
      render(<GbcMapEditing mapName="M" data={DATA} time="day" session={sessionWithBlockEditor()}
        hoveredMetatileId={null} onHoverMetatile={() => {}} onOpenSave={() => {}} />);
      expect(fireEvent.contextMenu(screen.getByRole("button", { name: "metatile 0x3" }), { button: 2 })).toBe(true);
      expect(document.querySelector(".block-editor")).toBeNull();
    });

    it("a palette right-click opens the dialog for that block with from: palette", async () => {
      const session = sessionWithBlockEditor();
      render(workspace(session));
      const cell = screen.getByRole("button", { name: "metatile 0x3" });
      expect(fireEvent.contextMenu(cell, { button: 2 })).toBe(false);
      await waitFor(() => expect(document.querySelector(".block-editor")).not.toBeNull());
      // A `{ block }` target loads by block id (plus the GBC time), with no x/y at all.
      const loads = blockRequests();
      expect(loads).toHaveLength(1);
      expect(loads[0]!.searchParams.get("block")).toBe("3");
      expect(loads[0]!.searchParams.get("x")).toBeNull();
      expect(loads[0]!.searchParams.get("time")).toBe("day");
      fireEvent.click(await screen.findByRole("button", { name: "OK" }));
      await waitFor(() => expect(session.blockCheck).toHaveBeenCalled());
      const sent = session.blockCheck.mock.calls[0]![0] as { request: { from: string } };
      expect(sent.request.from).toBe("palette");
      expect(session.beginStroke).not.toHaveBeenCalled();
    });

    it("the Edit block tool opens the dialog for the clicked block cell", async () => {
      const session = sessionWithBlockEditor();
      const { container } = render(workspace(session));
      fireEvent.click(screen.getByRole("button", { name: "Edit block" }));

      // GBC origin (32,32), 32px blocks, zoom 1, pan 0: the bottom-right event quadrant centre of
      // block (1,0) is (32+1*32+24, 32+0*32+24) = (88,56); block = floor((source-32)/32) = (1,0).
      // The 16px event step would give (floor(56/16),floor(24/16)) = (3,1) -- NOT the block.
      const canvas = stage(container);
      fireEvent.mouseDown(canvas, { button: 0, clientX: 88, clientY: 56 });
      fireEvent.mouseUp(canvas, { button: 0, clientX: 88, clientY: 56 });
      await waitFor(() => expect(document.querySelector(".block-editor")).not.toBeNull());
      const loads = blockRequests();
      expect(loads).toHaveLength(1);
      expect(loads[0]!.searchParams.get("x")).toBe("1");
      expect(loads[0]!.searchParams.get("y")).toBe("0");
      expect(session.beginStroke).not.toHaveBeenCalled();
      expect(session.applyPaint).not.toHaveBeenCalled();
    });
  });
});

const findRow = (name: RegExp) => waitFor(() => {
  const row = screen.queryAllByRole("listitem").find((li) => name.test(li.textContent ?? ""));
  if (!row) throw new Error(`no row ${name}`);
  return row;
});

describe("GbcMapEditing Patterns panel (Plan 14A 14A-6)", () => {
  const TILESET = "data/tilesets/t_metatiles.bin";
  const saved = { id: "p1", name: "Tree", family: "gbc" as const, width: 1, height: 2, tilesetFiles: [TILESET], cells: [[{ metatileId: 4 }], [{ metatileId: 5 }]], createdAt: 1 };
  const library = () => ({
    list: vi.fn(() => Promise.resolve([saved])), create: vi.fn(), rename: vi.fn(), remove: vi.fn(),
  });
  const mountWith = (patterns: ReturnType<typeof library> | undefined, tilesetFiles: string[] | undefined) =>
    render(<GbcMapEditing mapName="M" data={{ ...DATA, tilesetFiles }} time="day" session={stub()} hoveredMetatileId={null} onHoverMetatile={() => {}} onOpenSave={() => {}} patterns={patterns} />);

  it("without a library the rail has no Patterns panel (existing mounts are unchanged)", () => {
    mountWith(undefined, [TILESET]);
    expect(screen.queryByRole("region", { name: /patterns/i })).toBeNull();
  });

  it("with a library the rail lists patterns, enabled when the payload's tileset files match", async () => {
    const lib = library();
    mountWith(lib, [TILESET]);
    const row = await findRow(/Tree/);
    expect(lib.list).toHaveBeenCalledTimes(1);
    expect(row.getAttribute("aria-disabled")).not.toBe("true");
  });

  it("loading a pattern makes it the brush: the palette's Selection shows 1x2 from the first id", async () => {
    mountWith(library(), [TILESET]);
    fireEvent.keyDown(await findRow(/Tree/), { key: "Enter" });
    await waitFor(() => expect(screen.getByLabelText("Selection").textContent).toMatch(/1x2 from 0x4/));
  });

  it("a map whose tileset file differs shows the pattern disabled with a reason", async () => {
    mountWith(library(), ["data/tilesets/other_metatiles.bin"]);
    const row = await findRow(/Tree/);
    expect(row.getAttribute("aria-disabled")).toBe("true");
    expect(row.textContent).toMatch(/differs/i);
  });

  it("a payload without tilesetFiles disables every pattern", async () => {
    mountWith(library(), undefined);
    expect((await findRow(/Tree/)).getAttribute("aria-disabled")).toBe("true");
  });
});

describe("GbcMapEditing Terrain panel (Plan 14B-5a)", () => {
  const brush = {
    id: "t1", name: "Grass", family: "gbc" as const,
    tilesetFiles: ["data/tilesets/johto_metatiles.bin"],
    roles: { "255": { metatileId: 5 } }, extraMembers: [],
    erase: { metatileId: 6 }, createdAt: 1,
  };
  const terrainLibrary = () => ({ list: vi.fn(() => Promise.resolve([brush])), create: vi.fn(), replace: vi.fn(), rename: vi.fn(), remove: vi.fn() });
  const mountWithTerrain = (lib: ReturnType<typeof terrainLibrary> | undefined, tilesetFiles: string[] | undefined) =>
    render(<GbcMapEditing mapName="M" data={{ ...DATA, tilesetFiles }} time="day" session={stub()} hoveredMetatileId={null} onHoverMetatile={() => {}} onOpenSave={() => {}} terrain={lib} />);

  it("without a library there is no Terrain panel", () => {
    mountWithTerrain(undefined, brush.tilesetFiles);
    expect(screen.queryByRole("region", { name: /terrain/i })).toBeNull();
  });

  it("with a library the Terrain panel mounts and lists brushes", async () => {
    mountWithTerrain(terrainLibrary(), brush.tilesetFiles);
    expect(screen.getByRole("region", { name: /terrain/i })).toBeTruthy();
    await findRow(/Grass/);
  });

  it("clicking New brush with a library shows the editor (Brush name input present)", async () => {
    mountWithTerrain(terrainLibrary(), brush.tilesetFiles);
    await findRow(/Grass/);
    fireEvent.click(screen.getByRole("button", { name: /new brush/i }));
    expect(screen.getByLabelText(/brush name/i)).toBeTruthy();
  });

  it("the editor gets the map's per-block collision and the raw-value names (an unnamed value shows its number)", async () => {
    const lib = terrainLibrary();
    const view = render(<GbcMapEditing mapName="M" data={{ ...DATA, tilesetFiles: brush.tilesetFiles, collision: DATA.collision.map((c, i) => (i === 5 ? { tl: 0, tr: 7, bl: 0, br: 0 } : c)), collisionInfo: { "0": { name: "COLL_FLOOR", category: "land", talk: false }, "7": { name: null, category: "land", talk: false } } }} time="day" session={stub()} hoveredMetatileId={null} onHoverMetatile={() => {}} onOpenSave={() => {}} terrain={lib} />);
    await findRow(/Grass/);
    fireEvent.click(screen.getByRole("button", { name: /^edit Grass$/i }));
    fireEvent.click(document.querySelector('[data-mask="255"]')!);
    // The brush's centre block is 5.
    expect([...view.container.querySelectorAll('[data-owner="role"] .terrain-editor__badge')].map((el) => el.textContent)).toEqual(["tl COLL_FLOOR", "tr 7", "bl COLL_FLOOR", "br COLL_FLOOR"]);
  });

  it("the header, Patterns and Terrain panels sit side by side without a duplicate React key", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const patterns = { list: vi.fn(() => Promise.resolve([])), create: vi.fn(), rename: vi.fn(), remove: vi.fn() };
    // Both adapters key their header panel by the bare map name.
    render(<GbcMapEditing mapName="M" data={{ ...DATA, tilesetFiles: brush.tilesetFiles }} time="day" session={stub()} hoveredMetatileId={null} onHoverMetatile={() => {}} onOpenSave={() => {}} headerPanel={<section key="M" />} patterns={patterns} terrain={terrainLibrary()} />);
    await findRow(/Grass/);
    expect(error.mock.calls.some((call) => /same key/.test(String(call[0])))).toBe(false);
    error.mockRestore();
  });

  it("choosing a brush marks it selected and activates the Terrain tool; Erase mode is kept", async () => {
    mountWithTerrain(terrainLibrary(), brush.tilesetFiles);
    const row = await findRow(/Grass/);
    expect(screen.getByRole("button", { name: /^Terrain$/ }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(row);
    expect(screen.getByRole("button", { name: /^Terrain$/ }).getAttribute("aria-pressed")).toBe("true");
    expect((await findRow(/Grass/)).className).toContain("terrain-panel__row--selected");
    fireEvent.click(screen.getByRole("button", { name: /^Erase$/ }));
    expect(screen.getByRole("button", { name: /^Erase$/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /^Paint$/ }).getAttribute("aria-pressed")).toBe("false");
  });
});
