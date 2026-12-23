import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { ZOOM_LEVELS, type MapView } from "./view.js";
import { EncounterBorder, type EncounterBorderEntry } from "../shared/EncounterBorder.js";
import { useMapEncounterSummaries } from "../encounters/useMapEncounterSummaries.js";
import { CanvasZoomBar } from "../shared/CanvasZoomBar.js";
import { OverlayToggleGroup } from "../shared/OverlayToggleGroup.js";
import { EncountersLegendItem, LegendBar } from "../shared/LegendBar.js";
import { MapStatusStrip } from "../shared/MapStatusStrip.js";
import { useMapContextMenu } from "../shared/MapContextMenu.js";
import { MapCanvasViewport } from "../shared/MapCanvasViewport.js";
import { useStrokeChain, type SettledChain, type StrokeSession } from "../shared/useStrokeChain.js";
import { boundedCell, cellRect, clampedRect, clipFootprint, rawCell, sparseCells } from "./cells.js";
import { screenToSource, type Point } from "./view.js";
import { useStage, useStageAutoFit } from "./useStage.js";
import { useRasterComposite } from "./useRasterComposite.js";
import { useTerrainNotice } from "./useTerrainNotice.js";
import type { MapHover, MapSurfaceAdapter, MapTool } from "./mapSurfaceAdapter.js";
import type { EventKind } from "@pokemap/core/addEvent/types";
import { adoptFocusReturn, armFocusReturn, arrowStep, claimEscape, disarmIdleFocusReturn, isTwoCornerTool, keyPanned, modalAbove, moveCursor, releaseFocusReturn, revealRect } from "./mapKeyboard.js";

export interface EventPlacementProps {
  placing?: EventKind | null;
  /** `returnTo` is this canvas: the Add Event dialog gives focus back to it when it closes (spec S8). */
  onEventPick?: (x: number, y: number, anchor: DOMRect, returnTo?: HTMLElement | null) => void;
}

// begin/apply/end return fresh blocks even without a content change. Coalesce the gesture's cache-bypassing
// renders into one trailing refresh; overlays still track live blocks immediately.
const PAINT_VERSION_DEBOUNCE_MS = 200;
const ZOOM_POLICY = { kind: "stepped", levels: ZOOM_LEVELS } as const;

export interface MapSurfaceProps<Tool extends MapTool, Body, Event, Stamp, Hover extends MapHover> extends EventPlacementProps {
  mapName: string;
  adapter: MapSurfaceAdapter<Tool, Body, Event, Stamp, Hover>;
  /** `undo`, `canUndo` and `revision` drive the terrain notice; every real edit session has all three. */
  editSession?: StrokeSession<Body> & { undo?(): Promise<unknown>; canUndo?: boolean; revision?(): number };
  activeTool?: Tool | null;
  selectedEvent?: Event | null;
  onSelectEvent?: (event: Event | null) => void;
  onMoveEvent?: (event: Event & Point) => void;
  onEditBlock?: (cell: Point) => void;
  editBlockDisabledReason?: () => string | null;
  onSignPick?: (x: number, y: number, anchor: DOMRect) => void;
  onDropperPick?: (stamp: Stamp) => void;
  onHoverMetatile?: (id: number | null) => void;
  onEditError?: (message: string) => void;
  onStrokeChain?: (chain: SettledChain, mounted: boolean) => void;
  view?: MapView;
  onViewChange?: (view: MapView) => void;
  chromeless?: boolean;
}

export function MapSurface<Tool extends MapTool, Body, Event, Stamp, Hover extends MapHover>({
  mapName, adapter, editSession, activeTool, selectedEvent, onSelectEvent, onMoveEvent, onSignPick, placing, onEventPick,
  onEditBlock, editBlockDisabledReason, onDropperPick, onHoverMetatile, onEditError, onStrokeChain, view, onViewChange, chromeless,
}: MapSurfaceProps<Tool, Body, Event, Stamp, Hover>) {
  const g = adapter.geometry;
  const imgRef = useRef<HTMLImageElement>(null);
  // One completion chain orders begin, every apply and end: even a fast click must not send end before
  // begin/apply settles. Registration lets shell discard await the entire chain, including end.
  const chain = useStrokeChain<Body>(mapName, (message) => onEditError?.(message));
  useEffect(() => {
    onStrokeChain?.(chain, true);
    return () => onStrokeChain?.(chain, false);
  }, [chain, onStrokeChain]);
  const terrainNotice = useTerrainNotice(mapName, adapter.blocks, adapter.terrain, () => editSession?.revision?.() ?? 0);
  const startStroke = (session: StrokeSession<Body>, tool: Tool, cell: Point) =>
    chain.start(terrainNotice.track(session, tool), adapter.paintBody(tool, cell));
  // Rect/shift capture one start and apply once after all queued work (they need just start/end, never a
  // per-cell trail). Pencil/collision remember only the last cell: repeated mousemoves within it must not
  // enqueue duplicate requests (GbcMapCanvas).
  const strokeStart = useRef<Point | null>(null);
  const lastCell = useRef<string | null>(null);
  // Capture event identity and its starting event-grid cell; preview moves locally, commit only on release.
  const eventDrag = useRef<{ event: Event; start: Point } | null>(null);
  // The ref owns release/cancel immediately; state redraws the marquee without involving the shell.
  const captureDrag = useRef<{ map: string; start: Point; end: Point } | null>(null);
  const [captureState, setCapture] = useState<typeof captureDrag.current>(null);
  const capture = captureState?.map === mapName ? captureState : null;
  // The pointer's canvas-local position, not its cell: the ghost cell is derived each render, so a zoom, pan or
  // tool switch under a stationary pointer moves the ghost with the view and a map switch shows none.
  const [pointerState, setPointer] = useState<{ map: string; at: Point | null }>({ map: mapName, at: null });
  const pointerAt = pointerState.map === mapName ? pointerState.at : null;
  // Keyboard model (spec S8): a clamped cell cursor, and the anchor of a Rect/Shift/Dropper selection. Refs own them
  // so back-to-back key presses read the latest; state redraws. Like the capture, they never reach the shell (S13).
  const cursorRef = useRef<Point>({ x: 0, y: 0 });
  const anchorRef = useRef<Point | null>(null);
  const [cursorState, setCursorState] = useState<{ map: string; at: Point }>({ map: mapName, at: cursorRef.current });
  const [anchorState, setAnchorState] = useState<{ map: string; at: Point | null }>({ map: mapName, at: null });
  const cursor = cursorState.map === mapName ? cursorState.at : { x: 0, y: 0 };
  const anchor = anchorState.map === mapName ? anchorState.at : null;
  // Whether the last input was the keyboard: the cursor ring and the ghost follow the cursor instead of the pointer.
  const [keyboardInput, setKeyboardInput] = useState(false);
  const [focused, setFocused] = useState(false);
  const setCursor = (at: Point) => { cursorRef.current = at; setCursorState({ map: mapName, at }); };
  const setAnchor = (at: Point | null) => { anchorRef.current = at; setAnchorState({ map: mapName, at }); };
  const panning = useRef(false);
  const [dragPreview, setDragPreview] = useState<Point | null>(null);
  const [toggleState, setToggleState] = useState<{ map: string; values: Record<string, boolean> }>({ map: mapName, values: {} });
  const toggles = toggleState.map === mapName ? toggleState.values : {};
  const enabled = Object.fromEntries(adapter.overlays.map((layer) => [layer.key, !!toggles[layer.key] || !!layer.forced]));
  // Encounters are DOM over the viewport, separate from destructive raster toggles. Key by map so a
  // switch renders them off immediately, without fetching for the new map or briefly showing stale entries.
  const [encountersFor, setEncountersFor] = useState<string | null>(null);
  // Chromeless hides toolbar/legend/status only; it does not revoke an already-enabled encounter border.
  const encountersOn = encountersFor === mapName;
  const encounter = adapter.encounters;
  const { summaries, error: encounterError } = useMapEncounterSummaries(mapName, encounter.family, encountersOn);
  const [hoverState, setHover] = useState<{ map: string; value: Hover | null }>({ map: mapName, value: null });
  const hover = hoverState.map === mapName ? hoverState.value : null;
  const hoverId = hover?.metatileId ?? null;
  const hoverCallback = useRef(onHoverMetatile);
  useLayoutEffect(() => { hoverCallback.current = onHoverMetatile; });
  // Callback identity is not hover state: fresh parent callbacks must not clear an in-progress hover.
  // Notify only id transitions, including leave and map switch (P12-4l).
  useEffect(() => { hoverCallback.current?.(hoverId); }, [hoverId]);

  const [paintVersion, setPaintVersion] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previous = useRef({ map: mapName, blocks: adapter.blocks });
  // A session can reseed in a later tick after the map-name effect already ran. Comparing only
  // previous map names would mistake that second tick for paint; the adapter's explicit skip absorbs it.
  const skipNextBump = useRef(adapter.skipFirstBlocksChange);
  useEffect(() => {
    const prev = previous.current;
    previous.current = { map: mapName, blocks: adapter.blocks };
    if (prev.map !== mapName) {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
      skipNextBump.current = adapter.skipFirstBlocksChange;
      return;
    }
    if (prev.blocks === adapter.blocks) return;
    if (skipNextBump.current) { skipNextBump.current = false; return; }
    if (!editSession) return;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; setPaintVersion((version) => version + 1); }, PAINT_VERSION_DEBOUNCE_MS);
    // Session presence and policy are sampled on blocks changes, never themselves refresh triggers (P12-8).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapName, adapter.blocks]);
  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current); }, []);
  // Never reset the version: revisiting a painted map must not reuse its initial, stale browser cache key.
  // The server renders live session pixels, but a same-URL image cannot pick up those pixels: the
  // trailing version must change its src. Read-only consumers never need cache-bypassing requests.
  const imageUrl = adapter.imageUrl(mapName, editSession ? paintVersion : 0);

  // End awaits every apply round trip, then a following stroke waits for end. With no capture, leave must
  // also close the server stroke or two edits squash into one undo step. A missing end cell abandons
  // rect/shift; pointer cancellation uses the same no-final-apply path (P12-4a).
  const finishStroke = (end: Point | null) => {
    const start = strokeStart.current;
    strokeStart.current = null;
    lastCell.current = null;
    if (!chain.isOpen()) return;
    chain.finish(start && end && activeTool ? adapter.finishBody(activeTool, start, end) : null);
  };
  const abandon = () => {
    captureDrag.current = null;
    setCapture(null);
    finishStroke(null); // Cancel has no end cell: never apply a rectangle or shift using a stale preview.
    eventDrag.current = null;
    setDragPreview(null);
    panning.current = false;
  };
  const stage = useStage<MapView>({ mapName, view, onViewChange, zoomPolicy: ZOOM_POLICY,
    pixelWidth: g.pixelWidth, pixelHeight: g.pixelHeight, bandNative: encountersOn ? encounter.band * encounter.unitPx : 0,
    side: encounter.side, chromeless, imgLoaded: false, onCancel: abandon });
  const { pan, zoom } = stage.view;
  const selection = selectedEvent == null ? null : adapter.eventPosition(selectedEvent);
  const highlight = dragPreview ?? selection;
  const marquee = capture ? clampedRect(capture.start, capture.end, g.width, g.height)
    : anchor ? clampedRect(anchor, cursor, g.width, g.height) : null;
  const cursorRing = focused && keyboardInput ? cursor : null;
  const brushSize = editSession && activeTool ? adapter.brushSize?.(activeTool) : null;
  const ghostCell = keyboardInput ? (focused ? cursor : null) : pointerAt ? boundedCell(pointerAt, { ...stage.view, originX: g.origin.x, originY: g.origin.y, cellPx: g.paintCellPx }, g.width, g.height) : null;
  const ghostAt = !placing && !capture && editSession && activeTool ? ghostCell : null;
  // The adapter is rebuilt each render, so the slot is keyed by what its answer depends on: map, cell, tool, grid
  // and whatever else the adapter lists in ghostDeps.
  const sparse = useMemo(() => {
    const found = ghostAt && activeTool ? adapter.ghostCells?.(activeTool, ghostAt) : null;
    if (!found) return null;
    const cells = sparseCells(found.cells, g.width, g.height);
    const held = new Set(sparseCells(found.outlined, g.width, g.height).map((c) => `${c.x},${c.y}`));
    const outlined = cells.filter((c) => held.has(`${c.x},${c.y}`));
    return { cells, outlined, key: JSON.stringify([cells, outlined]) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapName, ghostAt?.x, ghostAt?.y, activeTool, adapter.blocks, g.width, g.height, ...(adapter.ghostDeps ?? [])]);
  const ghost = !sparse && ghostAt && brushSize ? clipFootprint(ghostAt, brushSize, g.width, g.height) : null;
  const raster = useRasterComposite({ imageUrl, imgRef, stageRef: stage.canvasRef,
    width: g.pixelWidth, height: g.pixelHeight, view: stage.view, viewport: stage.viewport,
    layers: adapter.overlays.map((layer) => ({ ...layer, enabled: enabled[layer.key]! })),
    decorateDeps: [highlight?.x, highlight?.y, !!dragPreview, g.origin.x, g.origin.y, g.eventCellPx, g.paintCellPx,
      cursorRing?.x, cursorRing?.y, marquee?.x0, marquee?.y0, marquee?.x1, marquee?.y1, ghost?.x, ghost?.y, ghost?.w, ghost?.h, sparse?.key],
    decorate: (ctx) => {
      // Selection and the local drag candidate redraw only the stage, never the destructive overlay raster.
      // The candidate wins over the static ring; event geometry is in steps for GBC, not paint blocks.
      if (!highlight && !marquee && !ghost && !sparse && !cursorRing) return;
      // Canvas strokeStyle cannot resolve CSS var() itself. Read the live theme token at draw time;
      // dark-mode fallback also serves tests with no stylesheet.
      const color = getComputedStyle(document.documentElement).getPropertyValue("--overlay-selection").trim() || "#22d3ee";
      if (highlight) {
        ctx.save(); ctx.lineWidth = 2; ctx.strokeStyle = dragPreview ? "#ffffff" : color;
        ctx.strokeRect(pan.x + (g.origin.x + highlight.x * g.eventCellPx) * zoom + 1,
          pan.y + (g.origin.y + highlight.y * g.eventCellPx) * zoom + 1, g.eventCellPx * zoom - 2, g.eventCellPx * zoom - 2);
        ctx.restore();
      }
      if (cursorRing) {
        // The keyboard cursor: an outline of the exact cell Enter will act on, under any selection or ghost.
        ctx.save(); ctx.lineWidth = 2; ctx.strokeStyle = color;
        ctx.strokeRect(pan.x + (g.origin.x + cursorRing.x * g.paintCellPx) * zoom, pan.y + (g.origin.y + cursorRing.y * g.paintCellPx) * zoom,
          g.paintCellPx * zoom, g.paintCellPx * zoom);
        ctx.restore();
      }
      const drawGhost = (cells: { x: number; y: number; w: number; h: number }) => {
        const x = pan.x + (g.origin.x + cells.x * g.paintCellPx) * zoom;
        const y = pan.y + (g.origin.y + cells.y * g.paintCellPx) * zoom;
        const w = cells.w * g.paintCellPx * zoom;
        const h = cells.h * g.paintCellPx * zoom;
        ctx.save(); ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineWidth = 2;
        ctx.setLineDash?.([4, 3]);
        ctx.globalAlpha = 0.2;
        ctx.fillRect(x, y, w, h);
        ctx.globalAlpha = 1;
        ctx.strokeRect(x, y, w, h);
        ctx.restore();
      };
      if (marquee) drawGhost({ x: marquee.x0, y: marquee.y0, w: marquee.x1 - marquee.x0 + 1, h: marquee.y1 - marquee.y0 + 1 });
      else if (ghost) drawGhost(ghost);
      else if (sparse) {
        for (const cell of sparse.cells) drawGhost({ ...cell, w: 1, h: 1 });
        // Event holders last, so a neighbour's dashed edge never covers their solid outline.
        ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 4; ctx.setLineDash?.([]);
        for (const cell of sparse.outlined) {
          ctx.strokeRect(pan.x + (g.origin.x + cell.x * g.paintCellPx) * zoom, pan.y + (g.origin.y + cell.y * g.paintCellPx) * zoom,
            g.paintCellPx * zoom, g.paintCellPx * zoom);
        }
        ctx.restore();
      }
    },
  });
  // Raster readiness is available after stage construction. Sample the same stage.fit once per map only;
  // paint/time reloads must never snap the player's view. useStage's internal readiness stays false here.
  useStageAutoFit(raster.imgLoaded, mapName, stage.controlled, stage.fit);
  // Real map switches clear local overlays/hover/drags; useStrokeChain retires the stroke itself.
  useLayoutEffect(() => {
    terrainNotice.clear();
    strokeStart.current = null;
    captureDrag.current = null;
    setCapture(null);
    setPointer({ map: mapName, at: null });
    setCursor({ x: 0, y: 0 });
    setAnchor(null);
    lastCell.current = null;
    eventDrag.current = null;
    panning.current = false;
    setDragPreview(null);
    setToggleState({ map: mapName, values: {} });
    setEncountersFor(null); // A -> B -> A must not bring A's encounter border back.
    setHover({ map: mapName, value: null });
  }, [mapName]);

  // A capture belongs to the Dropper with a session: any other tool (or a lost session) ends it without a pick.
  useLayoutEffect(() => {
    if (activeTool?.kind === "dropper" && editSession) return;
    captureDrag.current = null;
    setCapture(null);
  }, [activeTool?.kind, !!editSession]);
  // There is one active tool (B1): an anchor or selection belongs to the tool and session that began it, and to the
  // moment before Add Event placement starts; changing any of them drops it.
  useLayoutEffect(() => { setAnchor(null); }, [activeTool?.kind, !!editSession, !!placing]);

  const canvasOf = useCallback(() => stage.canvasRef.current, [stage.canvasRef]);
  useLayoutEffect(() => {
    // Escape belongs to an open anchor or a mouse selection still being dragged, and only when the press was made on this
    // canvas with no dialog above it: any other press is left for the Add Event bar, the world context and the dialogs
    // (they listen in the capture phase too).
    const release = claimEscape((event) => {
      const canvas = canvasOf();
      if (event.target !== canvas || modalAbove(canvas)) return false;
      if (captureDrag.current === null && anchorRef.current === null) return false;
      captureDrag.current = null; setCapture(null); setAnchor(null);
      return true;
    });
    adoptFocusReturn(canvasOf);
    return () => { release(); releaseFocusReturn(canvasOf); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const geometry = (cellPx: number) => ({ ...stage.view, originX: g.origin.x, originY: g.origin.y, cellPx });
  const point = (event: MouseEvent<HTMLCanvasElement>): Point => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  // Single-cell starts are bounded (outside means no edit); rect/shift ends stay raw because the server
  // skips overshooting targets. Event selection/releases use their own raw grid, allowing outside deselect.
  const paintAt = (event: MouseEvent<HTMLCanvasElement>) => boundedCell(point(event), geometry(g.paintCellPx), g.width, g.height);
  // Opening a dialog arms the return of focus to this canvas for when it closes (B6).
  const openEditBlock = (cell: Point) => { if (onEditBlock) { armFocusReturn(canvasOf); onEditBlock(cell); } };
  const pickEvent = (pick: ((x: number, y: number, anchor: DOMRect, returnTo?: HTMLElement | null) => void) | undefined, x: number, y: number, anchorRect: DOMRect) => {
    if (!pick) return;
    armFocusReturn(canvasOf);
    // Only an Add Event pick hands over its canvas as the focus target; the Sign editor keeps its own focus handling.
    if (placing) pick(x, y, anchorRect, canvasOf()); else pick(x, y, anchorRect);
  };
  const contextMenu = useMapContextMenu({ cellAt: paintAt, disabledReason: editBlockDisabledReason ?? (() => null),
    onEditBlock: openEditBlock, resetKey: mapName, viewport: stage.viewport, suppressed: !!placing,
    onClose: () => canvasOf()?.focus() });
  const rawPaintAt = (event: MouseEvent<HTMLCanvasElement>) => rawCell(point(event), geometry(g.paintCellPx));
  const eventAt = (event: MouseEvent<HTMLCanvasElement>) => rawCell(point(event), geometry(g.eventCellPx));
  const onMouseDown = (event: MouseEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    // The pointer takes over from the keyboard: its anchor is dropped and the ghost goes back to the pointer.
    disarmIdleFocusReturn();
    setAnchor(null);
    setKeyboardInput(false);
    if (placing || activeTool?.kind === "sign") {
      const cell = boundedCell(point(event), geometry(g.eventCellPx), g.width * g.paintCellPx / g.eventCellPx, g.height * g.paintCellPx / g.eventCellPx);
      const pick = placing ? onEventPick : onSignPick;
      if (cell) pickEvent(pick, cell.x, cell.y, cellRect(event.currentTarget.getBoundingClientRect(),
        event.currentTarget.width, event.currentTarget.height, cell, geometry(g.eventCellPx)));
      return;
    }
    // Plan 14.2 (N7, N10): the Edit block tool opens the editor for the SAME paint cell the map context
    // menu uses (GBA 16px metatile, GBC 32px block) and nothing else -- no stroke, no event selection, no
    // pan. Event placement above still wins.
    if (activeTool?.kind === "editBlock") {
      const cell = paintAt(event);
      if (cell && !editBlockDisabledReason?.()) openEditBlock(cell);
      return;
    }
    // Event selection precedes paint only with no tool. Raw cells deliberately allow an outside deselect, and a
    // miss falls through to pan rather than consuming the gesture. Selection is harmless without a session
    // (read-only navigation); omitted callbacks leave previews unaffected.
    if (!activeTool && onSelectEvent) {
      const cell = eventAt(event);
      const hit = adapter.findEventAt(cell);
      onSelectEvent(hit);
      if (hit !== null) { eventDrag.current = { event: hit, start: cell }; return; }
    }
    if (editSession && activeTool?.kind === "dropper") {
      // Defer the pick until release so one cell and a captured rectangle share the same gesture.
      const cell = paintAt(event);
      if (cell) {
        captureDrag.current = { map: mapName, start: cell, end: cell };
        setCapture(captureDrag.current);
      }
      return;
    }
    if (editSession && activeTool) {
      const cell = paintAt(event);
      if (!cell) return;
      strokeStart.current = cell;
      lastCell.current = `${cell.x},${cell.y}`;
      startStroke(editSession, activeTool, cell);
      return;
    }
    panning.current = true;
    stage.startPan(event);
  };
  const onMouseMove = (event: MouseEvent<HTMLCanvasElement>) => {
    // Placing owns the click, not the drag: keep the hover readout live, skip drag/paint/pan.
    if (placing) { setHover({ map: mapName, value: adapter.hoverAt(screenToSource(point(event), stage.view), enabled) }); return; }
    setPointer({ map: mapName, at: point(event) });
    setKeyboardInput(false);
    if (captureDrag.current) {
      // Hover keeps tracking under a capture drag: the readout and the hovered-metatile callback stay live.
      setHover({ map: mapName, value: adapter.hoverAt(screenToSource(point(event), stage.view), enabled) });
      if (event.buttons === 1) {
        const drag = captureDrag.current;
        const raw = rawPaintAt(event);
        const end = { x: Math.max(0, Math.min(g.width - 1, raw.x)), y: Math.max(0, Math.min(g.height - 1, raw.y)) };
        if (end.x !== drag.end.x || end.y !== drag.end.y) {
          captureDrag.current = { ...drag, end };
          setCapture(captureDrag.current);
        }
      }
      return;
    }
    // Event identity already owns this gesture until release/cancel, so unlike paint trails it needs
    // no buttons===1 guard. Preview never posts: the candidate is local and event moves are single-shot (no paint lifecycle).
    if (eventDrag.current) { setDragPreview(eventAt(event)); return; }
    // Collision dragging follows pencil's trail. Synthetic mouse events must explicitly supply buttons;
    // a hover (buttons:0) must never paint, even if a chain is still open.
    if (editSession && (activeTool?.kind === "pencil" || activeTool?.kind === "collision" || activeTool?.kind === "terrain") && chain.isOpen() && event.buttons === 1) {
      const cell = paintAt(event);
      if (cell && lastCell.current !== `${cell.x},${cell.y}`) {
        lastCell.current = `${cell.x},${cell.y}`;
        const body = adapter.paintBody(activeTool, cell);
        if (body !== null) chain.queue(body);
      }
      return;
    }
    if (panning.current) stage.movePan(event);
    else setHover({ map: mapName, value: adapter.hoverAt(screenToSource(point(event), stage.view), enabled) });
  };
  const onMouseUp = (event: MouseEvent<HTMLCanvasElement>) => {
    if (placing) return;
    // Only the primary button ends a capture: another button's release mid-drag must neither commit it nor reach
    // the tail below (endPan would drop the pointer capture the drag still needs).
    if (captureDrag.current && event.button !== 0) return;
    if (captureDrag.current) {
      const { start } = captureDrag.current;
      const rect = clampedRect(start, rawPaintAt(event), g.width, g.height);
      captureDrag.current = null;
      setCapture(null);
      const stamp = rect.x0 === rect.x1 && rect.y0 === rect.y1 ? adapter.dropperStamp(start) : adapter.captureStamp(rect);
      if (stamp != null) onDropperPick?.(stamp);
    }
    if (eventDrag.current) {
      const cell = eventAt(event);
      // Capture locals BEFORE clearing ownership (the clear drops kind/index/start). The final drop position is
      // the release's raw cell, not the last preview: mouseup carries the actual final position.
      const { event: selected, start } = eventDrag.current;
      eventDrag.current = null;
      setDragPreview(null);
      if (cell.x !== start.x || cell.y !== start.y) onMoveEvent?.({ ...selected, ...cell });
    }
    // Dropper starts no chain, so finishStroke is a no-op for it.
    finishStroke(rawPaintAt(event)); // Unbounded rect/shift end: the server skips targets beyond the layout.
    panning.current = false;
    stage.endPan();
  };
  const onMouseLeave = () => {
    setHover({ map: mapName, value: null });
    setPointer((previous) => previous.at === null ? previous : { map: mapName, at: null });
    // Capture held: leave clears hover only. Missing/refused capture: abandon drag without a reliable
    // final cell and finish the stroke without applying rect/shift (P12-4a no-capture fallback).
    if (!stage.hasCapture()) { abandon(); stage.endPan(); }
  };
  // Enter applies the active tool at the keyboard cursor, mirroring what a click at that cell does (spec S8).
  const onEnter = (canvas: HTMLCanvasElement) => {
    const at = cursorRef.current;
    if (placing || activeTool?.kind === "sign") {
      // Event cells can be finer than paint cells (GBC): the event goes at the cursor block's top-left step.
      const scale = g.paintCellPx / g.eventCellPx;
      pickEvent(placing ? onEventPick : onSignPick, at.x * scale, at.y * scale,
        cellRect(canvas.getBoundingClientRect(), canvas.width, canvas.height, at, geometry(g.paintCellPx)));
      return;
    }
    if (!activeTool) return;
    if (activeTool.kind === "editBlock") {
      if (!editBlockDisabledReason?.()) openEditBlock(at);
      return;
    }
    if (!editSession) return;
    const start = anchorRef.current;
    if (activeTool.kind === "dropper") {
      const rect = start ? clampedRect(start, at, g.width, g.height) : null;
      const stamp = rect && (rect.x0 !== rect.x1 || rect.y0 !== rect.y1) ? adapter.captureStamp(rect) : adapter.dropperStamp(start ?? at);
      setAnchor(null);
      if (stamp != null) onDropperPick?.(stamp);
      return;
    }
    if (chain.isOpen()) return; // a mouse stroke is still in flight: it owns the gesture, the keyboard starts nothing
    if (isTwoCornerTool(activeTool.kind) && !start) { setAnchor(at); return; }
    setAnchor(null);
    strokeStart.current = start ?? at;
    lastCell.current = null;
    startStroke(editSession, activeTool, start ?? at);
    finishStroke(at);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    if (event.defaultPrevented || event.altKey || event.metaKey || modalAbove(event.currentTarget)) return;
    disarmIdleFocusReturn();
    if (captureDrag.current) return; // a mouse drag owns the selection until it ends or Escape cancels it
    const step = arrowStep(event.key);
    if (step) {
      if (event.ctrlKey) { event.preventDefault(); stage.updateView((view) => keyPanned(view, step)); return; }
      // Shift+Arrow grows a selection, which only the Dropper has (B2); anywhere else it is not ours.
      const selecting = activeTool?.kind === "dropper" && !!editSession;
      if (event.shiftKey && !selecting) return;
      event.preventDefault();
      if (event.shiftKey && anchorRef.current === null) setAnchor(cursorRef.current);
      const next = moveCursor(cursorRef.current, step, g.width, g.height);
      setCursor(next);
      setKeyboardInput(true);
      const origin = { x: g.origin.x + next.x * g.paintCellPx, y: g.origin.y + next.y * g.paintCellPx };
      const revealed = revealRect(stage.view, stage.viewport, { x: stage.view.pan.x + origin.x * zoom, y: stage.view.pan.y + origin.y * zoom,
        w: g.paintCellPx * zoom, h: g.paintCellPx * zoom });
      if (revealed) stage.updateView(revealed);
      return;
    }
    if (event.key === "Enter" && !event.ctrlKey && !event.shiftKey && !event.repeat) {
      event.preventDefault();
      setKeyboardInput(true);
      onEnter(event.currentTarget);
    }
  };
  // Focus by keyboard shows the cursor at once; a click does not (the ring would follow every mouse press).
  const onFocus = (event: React.FocusEvent<HTMLCanvasElement>) => {
    setFocused(true);
    try { if (event.currentTarget.matches(":focus-visible")) setKeyboardInput(true); } catch { setKeyboardInput(true); }
  };
  // The composite rect includes border rings, so sprites never cover map/border-block pixels.
  // Memoised: EncounterBorder clears tooltips on entries changes; unrelated renders must not clear one.
  const entries = useMemo<EncounterBorderEntry[]>(() => [{ map: mapName,
    rect: { x: pan.x, y: pan.y, width: g.pixelWidth * zoom, height: g.pixelHeight * zoom }, side: encounter.side, summaries }],
  [mapName, pan.x, pan.y, g.pixelWidth, g.pixelHeight, zoom, encounter.side, summaries]);
  const anyOverlay = adapter.overlays.some((layer) => enabled[layer.key]);
  return <section className={`map-canvas${adapter.className ? ` ${adapter.className}` : ""}${chromeless ? " map-canvas--chromeless" : ""}${placing ? " map-canvas--placing" : ""}`} aria-label={`${mapName} canvas`}>
    {!chromeless && <div className="map-canvas__toolbar">
      <CanvasZoomBar zoom={zoom} zoomLevels={ZOOM_LEVELS} applyZoom={stage.applyZoom} centerPivot={stage.centerPivot} fit={stage.fit} />
      <OverlayToggleGroup toggles={[...adapter.overlays.map((layer) => ({ key: layer.key, label: layer.label,
        pressed: !!toggles[layer.key], onClick: () => setToggleState({ map: mapName, values: { ...toggles, [layer.key]: !toggles[layer.key] } }) })),
      { key: "encounters", label: "Encounters", pressed: encountersOn, onClick: () => setEncountersFor(encountersOn ? null : mapName) }]} />
    </div>}
    {!chromeless && (anyOverlay || encountersOn) && <LegendBar>
      {adapter.overlays.map((layer) => enabled[layer.key] ? <Fragment key={layer.key}>{layer.legend}</Fragment> : null)}
      {encountersOn && <EncountersLegendItem error={encounterError} empty={summaries?.length === 0} hint={encounter.legendHint} />}
    </LegendBar>}
    <MapCanvasViewport containerRef={stage.containerRef} canvasRef={stage.canvasRef} imgRef={imgRef}
      imageUrl={imageUrl} onImgLoad={raster.onImgLoad} onImgError={raster.onImgError}
      width={stage.viewport.w || g.pixelWidth} height={stage.viewport.h || g.pixelHeight}
      onPointerDown={(event) => { if (event.button === 0) stage.onPointerDown(event); }}
      onPointerCancel={stage.onPointerCancel} onLostPointerCapture={stage.onLostPointerCapture}
      onContextMenu={onEditBlock ? contextMenu.onContextMenu : undefined}
      onMouseDown={onMouseDown} onMouseMove={onMouseMove} onMouseUp={onMouseUp} onMouseLeave={onMouseLeave}
      ariaLabel={`Map canvas, cell ${cursor.x},${cursor.y}`} onKeyDown={onKeyDown} onFocus={onFocus} onBlur={() => setFocused(false)}>
      {onEditBlock && contextMenu.element}
      {terrainNotice.notice && <div className="map-canvas__terrain-notice" role="status">
        <span>Terrain painted over {terrainNotice.notice.length} event(s): {terrainNotice.notice.join(", ")}</span>
        <button type="button" onClick={() => {
          terrainNotice.clear();
          canvasOf()?.focus();
          if (editSession?.canUndo) editSession.undo?.().catch((e: unknown) => onEditError?.(e instanceof Error ? e.message : "Undo failed."));
        }}>Undo</button>
      </div>}
      {placing && <div className="map-canvas__placement-hint" role="status">Click a tile to place the event. Esc to cancel.</div>}
      <EncounterBorder enabled={encountersOn} entries={entries} zoom={zoom * encounter.unitPx} lodZoom={0}
        band={encounter.band} time={encounter.time} />
    </MapCanvasViewport>
    {!chromeless && <MapStatusStrip items={adapter.statusItems(hover, enabled)} />}
  </section>;
}
