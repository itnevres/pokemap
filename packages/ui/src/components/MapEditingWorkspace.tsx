import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { MapCanvas, type MapCanvasProps } from "./MapCanvas.js";
import { Toolbar } from "./Toolbar.js";
import { CollisionPalette } from "./CollisionPalette.js";
import { MetatilePalette } from "./MetatilePalette.js";
import { EventInspector } from "./EventInspector.js";
import type { UseEditSessionResult } from "../hooks/useEditSession.js";
import type { MapLayoutData } from "../hooks/useMapLayout.js";
import { eventOpErrorMessage, type useMapEditing } from "../hooks/useMapEditing.js";
import { EditingWorkspace } from "../shared/EditingWorkspace.js";
import { GBA_CAPABILITIES, toolsFor, type BlockEditorSpec } from "../shell/adapter.js";
import { BlockEditorDialog } from "../shared/BlockEditorDialog.js";
import { SignEditor } from "../shared/SignEditor.js";
import { MAX_OBJECT_EVENTS, duplicateEventValue } from "../gba/duplicateEvent.js";
import { AddEventBar, focusCanvas, useEventPlacement } from "../shared/AddEventBar.js";
import { PatternPanel } from "../shared/PatternPanel.js";
import type { PatternLibrary } from "../shared/patternApi.js";
import { TerrainPanel } from "../shared/TerrainPanel.js";
import type { TerrainLibrary } from "../shared/terrainApi.js";
import type { TerrainBrush } from "@pokemap/core/terrain/model";
import type { EventPlacementProps } from "../canvas/MapSurface.js";
import { AddEventDialog, registerReturnWarpSource } from "../shared/AddEventDialog.js";
import * as addEventAdapter from "../gba/addEventFields.js";
import { useEventOptions } from "../shared/useEventOptions.js";
import { useVisit } from "../shared/useVisit.js";
import { hasPendingSessionMutations, type EventCreateSession, type BlockEditSession } from "../shared/useEditSessionCore.js";
import type { EventKind } from "@pokemap/core/addEvent/types";

/** The props the workspace builds for the canvas it hosts -- exactly what
 *  `App` passed to `MapCanvas` before the extraction (the controlled
 *  `view`/`onViewChange` pair is deliberately not part of this: a host that
 *  wants it adds it in its own `renderCanvas`). */
export type MapEditingCanvasProps = Pick<
  MapCanvasProps,
  "onEditError" | "onStrokeChain" | "mapName" | "data" | "editSession" | "activeTool" | "onEditBlock" | "editBlockDisabledReason" | "onSignPick" | "onSelectEvent" | "selectedEventRef" | "onMoveEvent" | "onDropperPick" | "onHoverMetatile"
> & EventPlacementProps;

interface MapEditingWorkspaceBase {
  blockEditorSpec?: BlockEditorSpec;
  /** Plan 14A 14A-6: the pattern library; absent mounts no Patterns panel in the rail. */
  patterns?: PatternLibrary;
  /** Plan 14B-5a: the terrain brush library; absent mounts no Terrain panel in the rail. */
  terrain?: TerrainLibrary;
  onStrokeChain?: MapCanvasProps["onStrokeChain"];
  hoveredMetatileId?: number | null;
  onHoverMetatile?: (id: number | null) => void;
  editSession: UseEditSessionResult;
  editing: ReturnType<typeof useMapEditing>;
  /** Plan 3 row 3e: opens the EncounterEditor (the runtime owns the dialog); absent renders no toolbar button. */
  onOpenEncounters?: () => void;
  /** Plan 3 row 2d: the map header section; mounted first in the right rail. Absent renders nothing. */
  headerPanel?: ReactNode;
}

/** Map mode: the chrome is on and there is always a map. `renderCanvas` is the seam for a second host (the
 *  Plan 6c E4 World view): it receives the canvas props built from `editing` and its output is rendered inside
 *  `.app__map-editing-body`, before `EventInspector`. Omitted: renders `<MapCanvas {...canvasProps} />`, the
 *  original Map-mode behaviour. */
interface ActiveMapEditingWorkspaceProps extends MapEditingWorkspaceBase {
  active?: true;
  mapName: string;
  data: MapLayoutData;
  renderCanvas?: (canvasProps: MapEditingCanvasProps) => ReactNode;
}

/** Plan 6c E4: `active={false}` renders only the wrapper and `.app__map-editing-body` holding the canvas slot (no
 *  Toolbar, strips, banners or EventInspector). The slot keeps its position either way, so the host's canvas is not
 *  remounted when the chrome switches on. There may be no map yet (`data` null); `renderCanvas` then receives null. */
interface InactiveMapEditingWorkspaceProps extends MapEditingWorkspaceBase {
  active: false;
  mapName: string | null;
  data: MapLayoutData | null;
  renderCanvas: (canvasProps: MapEditingCanvasProps | null) => ReactNode;
}

export type MapEditingWorkspaceProps = ActiveMapEditingWorkspaceProps | InactiveMapEditingWorkspaceProps;

/** Plan 6c E2: the map-editing chrome (toolbar, banners, canvas + rail)
 *  lifted verbatim out of `App.tsx`. State lives
 *  in `useMapEditing`; the edit session in `App`; `SaveDialog`/`PokemonIndicatorDialog`
 *  stay siblings at `<main>` level in `App` for stacking reasons. */
export function MapEditingWorkspace({ active = true, mapName, data, editSession, editing, renderCanvas, blockEditorSpec, patterns, terrain, onStrokeChain, hoveredMetatileId, onHoverMetatile, onOpenEncounters, headerPanel }: MapEditingWorkspaceProps) {
  // Plan 14.2 (Task 14a/14b): the block editor's own state -- a map cell (`from: "map"`, canvas or Edit
  // block tool) or a palette block (`from: "palette"`, right-click). Retired on a map visit change below.
  const [blockEdit, setBlockEdit] = useState<{ forMap: string; target: { x: number; y: number } | { block: number }; from: "map" | "palette" } | null>(null);
  const [signPick, setSignPick] = useState<{ x: number; y: number; anchor: DOMRect } | null>(null);
  // Plan 14B-5a: the brush in hand and paint/erase mode for the Terrain tool; reset when the map changes.
  const [terrainSel, setTerrainSel] = useState<{ brushId: string | null; mode: "paint" | "erase" }>({ brushId: null, mode: "paint" });
  useEffect(() => { setTerrainSel({ brushId: null, mode: "paint" }); }, [mapName]);
  const {
    activeToolKind, setActiveToolKind, collisionValue, setCollisionValue, currentStamp, setCurrentStamp,
    setSaveDialogOpen, setIndicatorOpen, signAddedMessage, setSignAddedMessage, eventOpError, setEventOpError,
    selectedEvent, currentMap, activeTool, handleDiscard, onSelectEvent, onCanvasMoveEvent, onMoveEventFromInspector,
    onDeleteEvent, isVisitCurrent,
  } = editing;
  const placement = useEventPlacement(mapName, activeToolKind, active);
  const [terrainBrush, setTerrainBrush] = useState<TerrainBrush | null>(null);
  // Terrain's state lives here, so this overrides the hook's null for it.
  const canvasTool = useMemo(() => activeToolKind === "terrain" && terrainBrush
    ? { kind: "terrain" as const, brush: terrainBrush, mode: terrainSel.mode } : activeTool,
  [activeToolKind, terrainBrush, terrainSel.mode, activeTool]);
  const visit = useVisit(active ? mapName : null);
  const options = useEventOptions(mapName, visit);
  const [creating, setCreating] = useState(false);
  const [editRequests, setEditRequests] = useState(0);
  const trackEdit = async <T,>(operation: () => Promise<T>): Promise<T> => {
    const isCurrent = visit.isCurrent;
    if (isCurrent()) setEditRequests(n => n + 1);
    try { return await operation(); } finally { if (isCurrent()) setEditRequests(n => n - 1); }
  };
  const requestSession: UseEditSessionResult = "createEvent" in editSession ? { ...editSession,
    beginStroke: () => trackEdit(() => editSession.beginStroke()),
    applyPaint: body => trackEdit(() => editSession.applyPaint(body)),
    endStroke: () => trackEdit(() => editSession.endStroke()),
    moveEvent: (...args) => trackEdit(() => editSession.moveEvent(...args)),
    addEvent: (...args) => trackEdit(() => editSession.addEvent(...args)),
    deleteEvent: (...args) => trackEdit(() => editSession.deleteEvent(...args)),
    undo: () => trackEdit(() => editSession.undo()),
    redo: () => trackEdit(() => editSession.redo()),
    discard: () => trackEdit(() => editSession.discard()),
  } : editSession;
  const [pendingSelection, setPendingSelection] = useState<{ kind: EventKind; index: number; returnTo?: HTMLElement | null; isCurrent(): boolean } | null>(null);
  const latestSelect = useRef(onSelectEvent);
  latestSelect.current = onSelectEvent;
  if (visit.changed) { if (blockEdit) setBlockEdit(null); if (creating) setCreating(false); if (editRequests) setEditRequests(0); if (pendingSelection) setPendingSelection(null); }
  useEffect(() => { void options.load().catch(() => { /* The dialog owns option-load errors; existing edit tools remain usable. */ }); }, [options.load, options.project, mapName]);
  useLayoutEffect(() => {
    if (pendingSelection && pendingSelection.isCurrent()) {
      latestSelect.current(pendingSelection);
      if (!document.querySelector('[aria-modal="true"]')) focusCanvas(pendingSelection.returnTo);
      setPendingSelection(null);
    }
  }, [pendingSelection, editSession.map]);
  useLayoutEffect(() => {
    if (mapName && active && editSession.isDirty) return registerReturnWarpSource(mapName, (currentMap?.warpEvents ?? []).map(w => ({ dest: w.destMap, warp: w.destWarpId, x: w.x, y: w.y })), (data?.map.warpEvents ?? []).map(w => ({ dest: w.destMap, warp: w.destWarpId, x: w.x, y: w.y })), options.project?.maps ?? []);
  }, [mapName, currentMap, data, active, options.project, editSession.isDirty]);
  const selectionRef = useRef(selectedEvent);
  selectionRef.current = selectedEvent;
  const onTrackedMove = (next: { kind: EventKind; index: number; x: number; y: number; elevation?: number }) => {
    void requestSession.moveEvent(next.kind, next.index, next.x, next.y, next.elevation).then(() => {
      if (!visit.isCurrent()) return;
      setEventOpError(null);
      const selection = selectionRef.current;
      if (selection?.kind === next.kind && selection.index === next.index) setPendingSelection({ kind: next.kind, index: next.index, isCurrent: visit.isCurrent });
    }).catch((error: unknown) => { if (visit.isCurrent()) setEventOpError(eventOpErrorMessage(error)); });
  };
  const onTrackedDiscard = () => {
    if (!("createEvent" in editSession)) { handleDiscard(); return; }
    if (!window.confirm("Discard all unsaved changes on this map? This cannot be undone.")) return;
    void requestSession.discard().then(() => { if (visit.isCurrent()) setEventOpError(null); }).catch((error: unknown) => { if (visit.isCurrent()) setEventOpError(eventOpErrorMessage(error)); });
  };
  // Plan 14.2 fix hop A / F5: one "an action is in flight" signal for the whole workspace. `editRequests`
  // counts every tracked session call (paint, undo, redo, discard, event ops) and `creating` the Add
  // dialog's own POST; `hasPendingSessionMutations` covers the two routes the shared core tracks
  // (`/event/create`, `/block/apply`) for callers that reach the session without this wrapper.
  const busy = editRequests > 0 || creating || hasPendingSessionMutations(mapName);
  // Read through a ref from the palette's stable callback (below): adding `busy` to that
  // `useCallback`'s deps would re-render the memoised palette on every request.
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const disabledReason = !active || !data || !mapName ? "No editable map" : busy ? "An edit request is in flight" : undefined;
  const addDisabled = disabledReason ? { object: disabledReason, warp: disabledReason, coord: disabledReason, bg: disabledReason } : {
    object: options.project && (currentMap?.objectEvents.length ?? 0) >= options.project.objectCap ? `This map already has ${options.project.objectCap} object events` : undefined,
  };
  // Duplicate reads the FULL event from the session map (the inspector's selection is partial), see duplicateEventValue.
  const duplicateKey = { object: "objectEvents", warp: "warpEvents", coord: "coordEvents", bg: "bgEvents" } as const;
  const onDuplicate = (): Promise<void> => {
    const full = selectedEvent && currentMap ? currentMap[duplicateKey[selectedEvent.kind]][selectedEvent.index] : undefined;
    if (!selectedEvent || !full || !data) return Promise.resolve();
    const value = duplicateEventValue(selectedEvent.kind, full as unknown as Record<string, unknown>, data.layout.width, data.layout.height);
    return requestSession.addEvent(selectedEvent.kind, value)
      .then(() => { if (isVisitCurrent()) setEventOpError(null); })
      .catch((e: unknown) => { if (isVisitCurrent()) setEventOpError(eventOpErrorMessage(e)); });
  };
  const duplicateDisabledReason = selectedEvent?.kind === "object" && (currentMap?.objectEvents.length ?? 0) >= MAX_OBJECT_EVENTS
    ? `The map already has ${MAX_OBJECT_EVENTS} object events` : undefined;
  const canvasProps: MapEditingCanvasProps | null =
    mapName !== null && data !== null
      ? {
          ...(onStrokeChain ? { onStrokeChain } : {}),
          ...(onHoverMetatile ? { onHoverMetatile } : {}),
          mapName,
          data,
          editSession: requestSession,
          ...(blockEditorSpec && "blockCheck" in editSession ? {
            onEditBlock: (cell: { x: number; y: number }) => setBlockEdit({ forMap: mapName, target: cell, from: "map" }),
            // F5: disabled for EVERY action barrier, not just the two the shared core tracks. This is
            // also the Edit block tool (K) gate -- `MapSurface`'s tool branch consults it before
            // calling `onEditBlock`. `busyRef` is the render-time snapshot (the tracked counters);
            // the registry is read live because a `/block/apply` can land without a workspace render.
            editBlockDisabledReason: () => busyRef.current || hasPendingSessionMutations(mapName) ? "Wait for the current change to finish" : null,
          } : {}),
          activeTool: canvasTool,
          placing: placement.placing,
          onEventPick: placement.onEventPick,
          onSelectEvent,
          selectedEventRef: selectedEvent ? { kind: selectedEvent.kind, index: selectedEvent.index } : null,
          onMoveEvent: "createEvent" in editSession ? onTrackedMove : onCanvasMoveEvent,
          onEditError: setEventOpError,
          onDropperPick: setCurrentStamp,
          onSignPick: (x, y, anchor) => setSignPick({ x, y, anchor }),
        }
      : null;
  const top = (
    <>
      <Toolbar
        activeToolKind={activeToolKind}
        onSelectTool={(kind) => { placement.clear(); setActiveToolKind(kind); }}
        isDirty={editSession.isDirty}
        onUndo={() => void requestSession.undo().catch((error: unknown) => { if (visit.isCurrent()) setEventOpError(eventOpErrorMessage(error)); })}
        onRedo={() => void requestSession.redo().catch((error: unknown) => { if (visit.isCurrent()) setEventOpError(eventOpErrorMessage(error)); })}
        canUndo={editSession.canUndo}
        canRedo={editSession.canRedo}
        onOpenSave={() => { placement.clear(); setSaveDialogOpen(true); }}
        onDiscard={() => { placement.clear(); onTrackedDiscard(); }}
        // Code-review fix: only tools actually wired to MapCanvas
        // may render enabled (see `activeTool`'s own doc comment in
        // useMapEditing.ts) -- everything else must render visibly disabled,
        // not clickable-but-silently-inert. All six tools are now
        // wired.
        tools={toolsFor(GBA_CAPABILITIES)}
        availableTools={toolsFor(GBA_CAPABILITIES)}
        onOpenIndicator={GBA_CAPABILITIES.pokemonIndicator ? () => { editing.setIndicatorEdit(undefined); setIndicatorOpen(true); } : undefined}
        onOpenEncounters={GBA_CAPABILITIES.encounters ? onOpenEncounters : undefined}
      />
      {/* Review fix: a failed move/add/delete used to be an
          unhandled rejection with zero visible signal -- reuses
          SaveDialog's own `.save-dialog__refusal`-style danger
          banner (role="alert", border-danger) rather than inventing
          a second error-surface convention. Dismissible so it
          doesn't linger forever after the player has seen it; also
          cleared automatically on the next successful event op. */}
      {eventOpError && (
        <div className="app__event-op-error" role="alert">
          <span>{eventOpError}</span>
          <button type="button" className="app__event-op-error-dismiss" onClick={() => setEventOpError(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}
      {/* Task 17: one-shot confirmation after a successful sign add
          -- same dismissible-banner shape as eventOpError just
          above, accent-toned (not danger) since this reports a
          success, not a failure. role="status" (not "alert"): this
          is informational, not urgent, matching the semantic
          distinction between the two ARIA live-region roles. */}
      {signAddedMessage && (
        <div className="app__sign-added" role="status">
          <span>{signAddedMessage}</span>
          <button type="button" className="app__sign-added-dismiss" onClick={() => setSignAddedMessage(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}
    </>
  );
  /* Plan 9 (D4): one right-hand rail, as GBC has had since Plan 7 -- the collision palette while the Collision tool
     is active, the metatile palette always (a pick with another tool active only sets the stamp, as a dropper pick
     does), then the Add buttons and EventInspector. */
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
  const side = (
    <>
      {headerPanel}
      {activeToolKind === "collision" && <CollisionPalette selected={collisionValue} onSelect={setCollisionValue} />}
      {data && (
        <MetatilePalette
          layoutName={data.layout.name}
          split={data.split}
          primaryCount={editSession.primaryCount ?? data.primaryCount}
          secondaryCount={editSession.secondaryCount ?? data.secondaryCount}
          onSelect={setCurrentStamp}
          selected={currentStamp}
          highlightId={hoveredMetatileId ?? null}
          onEditBlock={blockEditorSpec && mapName !== null && "blockCheck" in editSession ? onPaletteEditBlock : undefined}
        />
      )}
      <div className="edit-rail__lower">
      {patterns && data && <PatternPanel key={`patterns:${mapName ?? ""}`} family="gba" library={patterns} brush={currentStamp} onLoad={setCurrentStamp} tilesetFiles={data.tilesetFiles} split={data.split} />}
      {terrain && data && <TerrainPanel key={`terrain:${mapName ?? ""}`} family="gba" library={terrain} tilesetFiles={data.tilesetFiles} split={data.split}
        blockCounts={{ blockCount: data.split.metatiles + (editSession.secondaryCount ?? data.secondaryCount), primary: { count: editSession.primaryCount ?? data.primaryCount, split: data.split.metatiles } }}
        selectedId={terrainSel.brushId} mode={terrainSel.mode} onBrush={setTerrainBrush} thumbnailSrc={(id) => `/api/metatile/${encodeURIComponent(data.layout.name)}/${id}.png`} onSelect={(id) => { setTerrainSel((s) => ({ ...s, brushId: id })); if (id !== null) { placement.clear(); setActiveToolKind("terrain"); } }} onMode={(mode) => setTerrainSel((s) => ({ ...s, mode }))} editorContext={{ stamp: currentStamp }} />}
      <AddEventBar ref={placement.barRef} placing={placement.placing} onToggle={placement.onToggle}
        disabled={addDisabled} />
      <EventInspector indicatorSource={currentMap} mapName={mapName ?? undefined} onEditIndicator={(edit) => { editing.setIndicatorEdit(edit); setIndicatorOpen(true); }} selected={selectedEvent} onMove={"createEvent" in editSession ? onTrackedMove : onMoveEventFromInspector} onDelete={ref => trackEdit(() => onDeleteEvent(ref))} onDuplicate={onDuplicate} duplicateDisabledReason={duplicateDisabledReason} />
      </div>
    </>
  );
  return (
    <div className="app__map-editing">
      <EditingWorkspace
        active={active}
        top={top}
        side={side}
        canvasProps={canvasProps}
        Canvas={MapCanvas}
        renderCanvas={renderCanvas as ((p: MapEditingCanvasProps | null) => ReactNode) | undefined}
      />
      {blockEdit && mapName && blockEdit.forMap === mapName && active && blockEditorSpec && "blockCheck" in editSession && <BlockEditorDialog
        map={mapName} target={blockEdit.target} from={blockEdit.from} spec={blockEditorSpec} session={editSession as UseEditSessionResult & BlockEditSession}
        onClose={() => setBlockEdit(null)} onApplied={() => {}} />}
      {placement.pick && mapName && <AddEventDialog adapter={addEventAdapter} mapName={mapName}
        kind={placement.pick.kind} x={placement.pick.x} y={placement.pick.y}
        initialFields={data ? { elevation: String((editSession.blocks[placement.pick.y * data.layout.width + placement.pick.x] ?? data.blocks[placement.pick.y * data.layout.width + placement.pick.x])?.elevation ?? 0) } : undefined}
        createEvent={form => trackEdit(() => (editSession as UseEditSessionResult & EventCreateSession).createEvent(form))}
        onBusyChange={busy => { if (visit.isCurrent()) setCreating(busy); }}
        onCancel={() => { placement.clear(); focusCanvas(placement.pick?.returnTo); }}
        onCreated={created => {
          if (!visit.isCurrent()) return;
          setPendingSelection({ ...created, returnTo: placement.pick?.returnTo, isCurrent: visit.isCurrent });
          placement.clear(); setCreating(false);
          options.invalidate();
        }} />}
      {signPick && mapName && <SignEditor mapName={mapName} x={signPick.x} y={signPick.y} anchor={signPick.anchor}
        hasObjectEvent={currentMap?.objectEvents.some((event) => event.x === signPick.x && event.y === signPick.y) ?? false}
        onCancel={() => setSignPick(null)} onDone={() => setSignPick(null)}
        onSessionUpdated={(body) => {
          if (body && typeof body === "object" && "map" in body && "isDirty" in body) {
            editSession.applyExternalMapUpdate((body as { map: Parameters<typeof editSession.applyExternalMapUpdate>[0] }).map, Boolean((body as { isDirty: unknown }).isDirty));
          }
        }} />}
    </div>
  );
}
