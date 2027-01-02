import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { GbcMapPayload } from "@pokemap/core/gbc/wire";
import type { GbcStamp } from "@pokemap/core/gbc/edit/paint";
import type { GbcEventKind, GbcWarpRenumberWarning } from "@pokemap/core/gbc/edit/events";
import { Toolbar, type ToolKind } from "../components/Toolbar.js";
import { GbcMapCanvas, type GbcActiveTool, type GbcEventRef, type GbcMapCanvasProps } from "./GbcMapCanvas.js";
import { GbcMetatilePalette } from "./GbcMetatilePalette.js";
import { GbcEventInspector } from "./GbcEventInspector.js";
import type { UseGbcEditSessionResult } from "./hooks/useGbcEditSession.js";
import type { GbcTimeOfDay } from "./time.js";
import { EditingWorkspace } from "../shared/EditingWorkspace.js";
import { PatternPanel } from "../shared/PatternPanel.js";
import type { PatternLibrary } from "../shared/patternApi.js";
import { TerrainPanel } from "../shared/TerrainPanel.js";
import type { TerrainLibrary } from "../shared/terrainApi.js";
import type { TerrainBrush } from "@pokemap/core/terrain/model";
import { useVisit } from "../shared/useVisit.js";
import { GBC_CAPABILITIES, toolsFor, type BlockEditorSpec } from "../shell/adapter.js";
import type { IndicatorBlock } from "@pokemap/core/indicator/gba";
import { BlockEditorDialog } from "../shared/BlockEditorDialog.js";
import { SignEditor } from "../shared/SignEditor.js";
import { AddEventBar, focusCanvas, useEventPlacement } from "../shared/AddEventBar.js";
import type { EventPlacementProps } from "../canvas/MapSurface.js";
import { AddEventDialog, registerReturnWarpSource } from "../shared/AddEventDialog.js";
import * as addEventAdapter from "./addEventFields.js";
import { useEventOptions } from "../shared/useEventOptions.js";
import { hasPendingSessionMutations, type EventCreateSession, type BlockEditSession } from "../shared/useEditSessionCore.js";

/** No collision button (Plan 7 Goal: GBC collision is per metatile, not per block) with the shared Indicator dialog. */
export const GBC_TOOLS: ToolKind[] = toolsFor(GBC_CAPABILITIES);

const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** The props this component builds for the canvas it hosts -- everything `GbcMapCanvas` needs for editing. The World
 *  view's in-context overlay (Plan 7 Task 5b) renders its own chromeless, controlled `GbcMapCanvas` from exactly these,
 *  through `renderCanvas`, so the prop assembly lives in one place. */
export type GbcMapEditingCanvasProps = Pick<
  GbcMapCanvasProps,
  "onStrokeChain" | "mapName" | "data" | "time" | "hoveredMetatile" | "editSession" | "activeTool" | "onEditBlock" | "editBlockDisabledReason" | "onSignPick" | "onDropperPick" | "selectedEvent" | "onSelectEvent" | "onMoveEvent" | "onEditError"
> & EventPlacementProps;

export interface GbcMapEditingProps {
  blockEditorSpec?: BlockEditorSpec;
  /** Plan 14A 14A-6: the pattern library; absent mounts no Patterns panel in the rail. */
  patterns?: PatternLibrary;
  /** Plan 14B-5a: the terrain brush library; absent mounts no Terrain panel in the rail. */
  terrain?: TerrainLibrary;
  onStrokeChain?: GbcMapCanvasProps["onStrokeChain"];
  /** Null only while `active` is false and no map is selected yet. */
  mapName: string | null;
  /** Null only while `active` is false (the World view before the context map's payload has loaded). */
  data: (GbcMapPayload & { tilesetFiles?: string[] }) | null; // `tilesetFiles`: Plan 14A 14A-6, sent by the server's map payload
  time: GbcTimeOfDay;
  session: UseGbcEditSessionResult;
  hoveredMetatileId: number | null;
  onHoverMetatile: (id: number | null) => void;
  /** Opens `SaveDialog`, which `GbcApp` mounts at `<main>` level for stacking (as GBA's `App` does). */
  onOpenSave: () => void;
  onOpenIndicator?: (edit?: { index: number; block: IndicatorBlock }) => void;
  /** Plan 3 row 3e: opens the EncounterEditor (the runtime owns the dialog); absent renders no toolbar button. */
  onOpenEncounters?: () => void;
  /** Plan 3 row 2d: the map header section; mounted first in the right rail while a map is loaded. Absent renders nothing. */
  headerPanel?: ReactNode;
  indicatorMessage?: string | null;
  onDismissIndicatorMessage?: () => void;
  /** After a successful toolbar Discard: the runtime clears its stale failed-discard-before-switch banner (Plan 9 O1). */
  onDiscarded?: () => void;
  /** Plan 7 Task 5b. False renders only `.app__map-editing-body` holding the canvas slot (no Toolbar, banner, palette or
   *  inspector), so the World view's canvas keeps its position in the tree and is NOT remounted when in-context editing
   *  switches the chrome on (GBA's `MapEditingWorkspace` `active={false}` seam). Default true. */
  active?: boolean;
  /** The seam for the World host: receives the canvas props built here (null while there is no map payload) and its
   *  output is rendered in the canvas slot. Omitted: `<GbcMapCanvas {...canvasProps} />`, the Map-view behaviour. */
  renderCanvas?: (canvasProps: GbcMapEditingCanvasProps | null) => ReactNode;
}

/**
 * The GBC counterpart of `components/MapEditingWorkspace.tsx`, without GBA types: toolbar, the metatile palette,
 * the event-op error banner, and canvas + inspector in `.app__map-editing-body`. The edit session itself lives in
 * `GbcApp` (always mounted); everything here is per-visit UI state, including in the persistent World host.
 *
 * Per-map state (the picked stamp, the selected event, the error banner, warnings) is held as `{ forMap, ... }`
 * and retired on a map visit change before children render. A committed visit identity guards deferred local
 * callbacks, including A -> B -> A. The chosen TOOL deliberately survives; tileset picks must not.

 */
export function GbcMapEditing({ mapName, data, time, session, hoveredMetatileId, onHoverMetatile, onOpenSave, onOpenIndicator, onOpenEncounters, headerPanel, indicatorMessage, onDismissIndicatorMessage, onDiscarded, active = true, renderCanvas, blockEditorSpec, patterns, terrain, onStrokeChain }: GbcMapEditingProps) {
  const [toolKind, setToolKind] = useState<ToolKind | null>(null);
  // Plan 14B-5a: the brush in hand and paint/erase mode for the Terrain tool; reset when the map changes.
  const [terrainSel, setTerrainSel] = useState<{ brushId: string | null; mode: "paint" | "erase" }>({ brushId: null, mode: "paint" });
  useEffect(() => { setTerrainSel({ brushId: null, mode: "paint" }); }, [mapName]);
  const [terrainBrush, setTerrainBrush] = useState<TerrainBrush | null>(null);
  const placement = useEventPlacement(mapName, toolKind, active);
  // Plan 14.2 (Task 14a/14b): a map cell (`from: "map"`, canvas or Edit block tool) or a palette block
  // (`from: "palette"`, right-click). Retired on a map visit change below.
  const [blockEdit, setBlockEdit] = useState<{ forMap: string; target: { x: number; y: number } | { block: number }; from: "map" | "palette" } | null>(null);
  const [signPick, setSignPick] = useState<{ x: number; y: number; anchor: DOMRect } | null>(null);
  // `key` is never a real map name when there is no map, so nothing reads as "mine" until one is selected.
  const key = mapName ?? "";
  const [pick, setPick] = useState<{ forMap: string; stamp: GbcStamp | null; event: GbcEventRef | null }>({ forMap: key, stamp: null, event: null });
  const [err, setErr] = useState<{ forMap: string; text: string } | null>(null);
  const [warn, setWarn] = useState<{ forMap: string; list: GbcWarpRenumberWarning[] } | null>(null);
  const visit = useVisit(active ? mapName : null);
  const options = useEventOptions(mapName, visit);
  const [creating, setCreating] = useState(false);
  const [editRequests, setEditRequests] = useState(0);
  const trackEdit = async <T,>(operation: () => Promise<T>): Promise<T> => {
    const isCurrent = visit.isCurrent;
    if (isCurrent()) setEditRequests(n => n + 1);
    try { return await operation(); } finally { if (isCurrent()) setEditRequests(n => n - 1); }
  };
  const requestSession: UseGbcEditSessionResult = { ...session,
    beginStroke: () => trackEdit(() => session.beginStroke()),
    applyPaint: body => trackEdit(() => session.applyPaint(body)),
    endStroke: () => trackEdit(() => session.endStroke()),
    moveEvent: (...args) => trackEdit(() => session.moveEvent(...args)),
    addEvent: (...args) => trackEdit(() => session.addEvent(...args)),
    deleteEvent: (...args) => trackEdit(() => session.deleteEvent(...args)),
    undo: () => trackEdit(() => session.undo()),
    redo: () => trackEdit(() => session.redo()),
    discard: () => trackEdit(() => session.discard()),
  };
  const [returnFocus, setReturnFocus] = useState<{ to: HTMLElement | null | undefined } | null>(null);
  useLayoutEffect(() => {
    if (returnFocus) {
      if (!document.querySelector('[aria-modal="true"]')) focusCanvas(returnFocus.to);
      setReturnFocus(null);
    }
  }, [returnFocus]);
  useEffect(() => { void options.load().catch(() => { /* The dialog displays option errors. */ }); }, [options.load, options.project, mapName]);
  useLayoutEffect(() => {
    if (mapName && active && session.isDirty) return registerReturnWarpSource(mapName, session.events.warps.map(w => ({ dest: w.mapConst, warp: String(w.destWarp), x: w.x, y: w.y })), (data?.events.warps ?? []).map(w => ({ dest: w.mapConst, warp: String(w.destWarp), x: w.x, y: w.y })), options.project?.maps ?? []);
  }, [mapName, session.events, data, active, options.project, session.isDirty]);
  // Adjust this component's state during render: React retries it before rendering children, so no old pick is exposed.
  if (visit.changed) {
    if (blockEdit) setBlockEdit(null);
    if (creating) setCreating(false); if (editRequests) setEditRequests(0);
    if (returnFocus) setReturnFocus(null);
    setPick({ forMap: key, stamp: null, event: null });
    setErr(null);
    setWarn(null);
  }
  const isCurrent = visit.isCurrent;

  const mine = pick.forMap === key;
  const stamp = mine ? pick.stamp : null;
  const selectedEvent = mine ? pick.event : null;
  const error = err && err.forMap === key ? err.text : null;
  const warnings = warn && warn.forMap === key ? warn.list : [];
  // Functional updaters: a deferred `setEvent(null)` (a delete resolving) must not overwrite a stamp picked meanwhile.
  const fresh = (p: typeof pick) => (p.forMap === key ? p : { forMap: key, stamp: null, event: null });
  const setStamp = (next: GbcStamp) => { if (isCurrent()) setPick((p) => ({ ...fresh(p), stamp: next })); };
  // The memoised palette gets one stable pick callback that runs the latest setStamp (Plan 9 follow-up O2).
  const setStampRef = useRef(setStamp);
  setStampRef.current = setStamp;
  const onPalettePick = useCallback((next: GbcStamp) => setStampRef.current(next), []);
  const setEvent = (ref: GbcEventRef | null) => { if (isCurrent()) setPick((p) => ({ ...fresh(p), event: ref })); };
  const fail = (e: unknown, fallback = "Edit failed.") => { if (isCurrent()) setErr({ forMap: key, text: message(e, fallback) }); };
  const ok = () => { if (isCurrent()) setErr(null); };

  const activeTool = useMemo<GbcActiveTool | null>(() => {
    if (toolKind === null) return null;
    if (toolKind === "terrain") return terrainBrush ? { kind: "terrain", brush: terrainBrush, mode: terrainSel.mode } : null;
    if (toolKind === "shift" || toolKind === "dropper" || toolKind === "sign" || toolKind === "editBlock") return { kind: toolKind };
    if (toolKind === "pencil" || toolKind === "rect" || toolKind === "bucket") return stamp ? { kind: toolKind, stamp } : null; // inert until a cell is picked
    return null;
  }, [toolKind, stamp, terrainBrush, terrainSel.mode]);

  const pickedId = stamp && stamp.cells.length === 1 ? stamp.cells[0]!.metatileId : null;

  const onMove = (next: { kind: GbcEventKind; index: number; x: number; y: number }) => {
    requestSession.moveEvent(next.kind, next.index, next.x, next.y).then(ok).catch((e: unknown) => fail(e, "Failed to move event."));
  };
  const onDelete = (ref: GbcEventRef): Promise<void> =>
    requestSession.deleteEvent(ref.kind, ref.index).then(({ warpRenumberWarnings }) => {
      if (!isCurrent()) return;
      ok();
      setEvent(null);
      setWarn(warpRenumberWarnings.length > 0 ? { forMap: key, list: warpRenumberWarnings } : null);
    }).catch((e: unknown) => fail(e, "Failed to delete event."));
  const onDuplicate = (kind: GbcEventKind, args: string[]): Promise<void> => {
    // add always appends, so the copy's index is the list's length BEFORE the call.
    const list = kind === "object" ? session.events.objects : kind === "warp" ? session.events.warps : kind === "coord" ? session.events.coords : session.events.bgs;
    const newIndex = list.length;
    return requestSession.addEvent(kind, args).then(() => {
      if (!isCurrent()) return;
      ok();
      setEvent({ kind, index: newIndex });
    }).catch((e: unknown) => fail(e, "Failed to duplicate event."));
  };

  const onDiscard = () => {
    placement.clear();
    if (!window.confirm("Discard all unsaved changes on this map? This cannot be undone.")) return;
    requestSession.discard().then(() => { ok(); onDiscarded?.(); }).catch((e: unknown) => fail(e, "Failed to discard."));
  };

  // Plan 14.2 fix hop A / F5: one "an action is in flight" signal for the whole workspace -- every
  // tracked session call (paint, undo, redo, discard, event ops) plus the Add dialog's own POST,
  // plus the two routes the shared core tracks (`/event/create`, `/block/apply`).
  const busy = editRequests > 0 || creating || hasPendingSessionMutations(mapName);
  // Read through a ref from the palette's stable callback (below): adding `busy` to that
  // `useCallback`'s deps would re-render the memoised palette on every request.
  const busyRef = useRef(busy);
  busyRef.current = busy;
  // Plan 14.2 (N9): a palette right-click opens the same dialog for a block id. Stable identity so the memoised
  // palette is not re-rendered on every workspace render.
  const onPaletteEditBlock = useCallback(
    (id: number) => {
      // F5: any pending action (save, discard, undo, redo, map switch, paint, event create, block
      // apply) blocks the entry point, not only the two the shared core tracks. `busyRef` keeps this
      // callback's identity stable for the memoised palette; the registry is read live for the same
      // reason as `editBlockDisabledReason` above.
      if (mapName !== null && !busyRef.current && !hasPendingSessionMutations(mapName)) setBlockEdit({ forMap: mapName, target: { block: id }, from: "palette" });
    },
    [mapName],
  );

  const canvasProps: GbcMapEditingCanvasProps | null =
    mapName !== null && data !== null
      ? {
          ...(onStrokeChain ? { onStrokeChain } : {}),
          mapName,
          data,
          time,
          hoveredMetatile: onHoverMetatile,
          editSession: requestSession,
          ...(blockEditorSpec && "blockCheck" in session ? {
            onEditBlock: (cell: { x: number; y: number }) => setBlockEdit({ forMap: mapName, target: cell, from: "map" }),
            // F5: disabled for EVERY action barrier, not just the two the shared core tracks. This is
            // also the Edit block tool (K) gate -- `MapSurface`'s tool branch consults it before
            // calling `onEditBlock`. `busyRef` is the render-time snapshot (the tracked counters);
            // the registry is read live because a `/block/apply` can land without a workspace render.
            editBlockDisabledReason: () => busyRef.current || hasPendingSessionMutations(mapName) ? "Wait for the current change to finish" : null,
          } : {}),
          activeTool,
          placing: placement.placing,
          onEventPick: placement.onEventPick,
          onDropperPick: setStamp,
          onSignPick: (x, y, anchor) => setSignPick({ x, y, anchor }),
          selectedEvent,
          onSelectEvent: setEvent,
          onMoveEvent: onMove,
          onEditError: (m) => fail(new Error(m)),
        }
      : null;
  const top = <>
      <Toolbar
        activeToolKind={toolKind}
        onSelectTool={(kind) => { placement.clear(); setToolKind(kind); }}
        tools={GBC_TOOLS}
        availableTools={GBC_TOOLS}
        isDirty={session.isDirty}
        onUndo={() => void requestSession.undo().then(ok).catch((e: unknown) => fail(e, "Undo failed."))}
        onRedo={() => void requestSession.redo().then(ok).catch((e: unknown) => fail(e, "Redo failed."))}
        canUndo={session.canUndo}
        canRedo={session.canRedo}
        onOpenSave={() => { placement.clear(); onOpenSave(); }}
        onDiscard={onDiscard}
        onOpenIndicator={GBC_CAPABILITIES.pokemonIndicator && onOpenIndicator ? () => onOpenIndicator() : undefined}
        onOpenEncounters={GBC_CAPABILITIES.encounters ? onOpenEncounters : undefined}
      />
      {indicatorMessage && <div className="app__sign-added" role="status"><span>{indicatorMessage}</span><button type="button" className="app__sign-added-dismiss" aria-label="Dismiss" onClick={onDismissIndicatorMessage}>x</button></div>}
      {error && (
        <div className="app__event-op-error" role="alert">
          <span>{error}</span>
          <button type="button" className="app__event-op-error-dismiss" onClick={ok} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}
    </>;
  // The shared rail (EditingWorkspace, .edit-rail): palette over inspector.
  const side = mapName !== null && data !== null ? (
    <>
      {headerPanel}
      <GbcMetatilePalette
        mapName={mapName}
        time={time}
        tilesetName={data.tileset.constName}
        metatileCount={session.metatileCount ?? data.metatileCount}
        highlightId={hoveredMetatileId}
        onSelect={onPalettePick}
        selected={pickedId}
        selectedStamp={stamp}
        onEditBlock={blockEditorSpec && "blockCheck" in session ? onPaletteEditBlock : undefined}
      />
      <div className="edit-rail__lower">
      {patterns && <PatternPanel key={`patterns:${mapName ?? ""}`} family="gbc" library={patterns} brush={stamp} onLoad={setStamp} tilesetFiles={data.tilesetFiles} />}
      {terrain && data && <TerrainPanel key={`terrain:${mapName ?? ""}`} family="gbc" library={terrain} tilesetFiles={data.tilesetFiles} blockCounts={{ blockCount: session.metatileCount ?? data.metatileCount }} selectedId={terrainSel.brushId} mode={terrainSel.mode} onBrush={setTerrainBrush} thumbnailSrc={(id) => `/api/metatile/${encodeURIComponent(mapName ?? "")}/${id}.png?time=${time}`} onSelect={(id) => { setTerrainSel((s) => ({ ...s, brushId: id })); if (id !== null) { placement.clear(); setToolKind("terrain"); } }} onMode={(mode) => setTerrainSel((s) => ({ ...s, mode }))} editorContext={{ stamp, gbcCollision: { byBlock: data.collision, info: Object.fromEntries(Object.entries(data.collisionInfo).map(([k, v]) => [k, { name: v.name ?? k }])) } }} />}
      <AddEventBar ref={placement.barRef} placing={placement.placing} onToggle={placement.onToggle} disabled={busy ? {
        object: "An edit request is in flight", warp: "An edit request is in flight", coord: "An edit request is in flight", bg: "An edit request is in flight",
      } : {
        object: session.events.objects.length >= 15 ? "This map already has 15 object events" : undefined,
        coord: session.events.sceneScripts.length === 0 ? "This map has no scenes" : undefined,
      }} />
      <GbcEventInspector
        mapName={onOpenIndicator ? mapName : undefined}
        onEditIndicator={onOpenIndicator}
        events={session.events}
        selected={selectedEvent}
        stepsW={2 * data.layout.width}
        stepsH={2 * data.layout.height}
        onMove={onMove}
        onDelete={onDelete}
        onDuplicate={onDuplicate}
        warnings={warnings}
        onDismissWarnings={() => { if (isCurrent()) setWarn(null); }}
      />
      </div>
    </>
  ) : <AddEventBar ref={placement.barRef} placing={null} onToggle={placement.onToggle} disabled={{ object: "No editable map", warp: "No editable map", coord: "No editable map", bg: "No editable map" }} />;
  return <>
    <EditingWorkspace active={active} top={top} side={side} canvasProps={canvasProps} Canvas={GbcMapCanvas} renderCanvas={renderCanvas} />
    {blockEdit && mapName && blockEdit.forMap === mapName && active && blockEditorSpec && "blockCheck" in session && <BlockEditorDialog
      map={mapName} target={blockEdit.target} from={blockEdit.from} spec={blockEditorSpec} session={session as UseGbcEditSessionResult & BlockEditSession} time={time}
      onClose={() => setBlockEdit(null)} onApplied={() => {}} />}
    {placement.pick && mapName && <AddEventDialog adapter={addEventAdapter} mapName={mapName}
      kind={placement.pick.kind} x={placement.pick.x} y={placement.pick.y}
      createEvent={form => trackEdit(() => (session as UseGbcEditSessionResult & EventCreateSession).createEvent(form))}
      onBusyChange={busy => { if (isCurrent()) setCreating(busy); }}
      onCancel={() => { placement.clear(); focusCanvas(placement.pick?.returnTo); }}
      onCreated={created => {
        if (!isCurrent()) return;
        setEvent(created); placement.clear(); setCreating(false); setReturnFocus({ to: placement.pick?.returnTo }); options.invalidate();
      }} />}
    {signPick && mapName && <SignEditor mapName={mapName} x={signPick.x} y={signPick.y} anchor={signPick.anchor}
      hasObjectEvent={session.events.objects.some((event) => event.x === signPick.x && event.y === signPick.y)}
      onCancel={() => setSignPick(null)} onDone={() => setSignPick(null)} onSessionUpdated={(body) => session.applyExternalSession?.(body)} />}
  </>;
}
