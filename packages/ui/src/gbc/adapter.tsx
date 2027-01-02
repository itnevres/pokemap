import { createPatternLibrary } from "../shared/patternApi.js";
import { createTerrainLibrary } from "../shared/terrainApi.js";
import { addEventFields, addEventDefaults } from "./addEventFields.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { GbcMapEditing, type GbcMapEditingCanvasProps } from "./GbcMapEditing.js";
import { GbcMapCanvas, GBC_COMPOSITE_ORIGIN } from "./GbcMapCanvas.js";
import { GbcWorldCanvas } from "./GbcWorldCanvas.js";
import { DefectsBanner } from "../shared/DefectsBanner.js";
import { useGbcGroups } from "./hooks/useGbcGroups.js";
import { useGbcMap } from "./hooks/useGbcMap.js";
import { PokemonIndicatorDialog } from "../components/PokemonIndicatorDialog.js";
import { EncounterEditor } from "../shared/EncounterEditor.js";
import { gbcEncounterFields } from "./encounterFields.js";
import { HeaderPanel, useChangeCount } from "../shared/HeaderPanel.js";
import { gbcHeaderFields } from "./headerFields.js";
import { WildTablesDialog } from "../shared/WildTablesDialog.js";
import { gbcWildTablesFields } from "./wildTablesFields.js";
import type { IndicatorBlock } from "@pokemap/core/indicator/gba";
import { useGbcEditSession, isSessionBody } from "./hooks/useGbcEditSession.js";
import { useGbcWorld } from "./hooks/useGbcWorld.js";
import { useDungeons } from "../hooks/useDungeons.js";
import type { GbcTimeOfDay } from "./time.js";
import { GBC_HIDDEN_MAP_TYPES } from "../world/visibility.js";
import { useTilesetVersion } from "../shared/tilesetVersion.js";
import { GBC_CAPABILITIES, type BlockEditorSpec, type EngineAdapter, type FamilyRuntime, type RuntimeArgs, type ShellSlots } from "../shell/adapter.js";
import { errorMessage } from "@pokemap/core/errorMessage";
import { gbcCreateMap } from "./createMapFields.js";

const TIME_ORDER: readonly GbcTimeOfDay[] = ["morn", "day", "nite"];
const TIME_LABEL: Record<GbcTimeOfDay, string> = { morn: "Morn", day: "Day", nite: "Nite" };

/** The GBC-only half of the shell (was GbcApp.tsx): time of day, data hooks, edit session, discard-before-switch,
 *  switchError, defects banner, canvases. */
export function useGbcRuntime({ selected, mode, requestPrompt }: RuntimeArgs): FamilyRuntime {
  const [time, setTime] = useState<GbcTimeOfDay>("day");
  // The hovered block's metatile id (GbcMapCanvas's own hoveredMetatile
  // callback), driving GbcMetatilePalette's highlight -- reset on a real map
  // switch so a stale highlight from the PREVIOUS map's tileset never
  // survives onto a freshly selected one.
  const [hoveredMetatileId, setHoveredMetatileId] = useState<number | null>(null);
  const dungeons = useDungeons(mode === "dungeon");
  const groups = useGbcGroups();
  const { data: world, error: worldError, reload: reloadWorld } = useGbcWorld(mode === "world");
  // Tree visibility before FamilyApp merges this session's manual placements (FamilyApp's SR8 merge).
  const placed = useMemo(
    () => world ? new Map(Object.entries(world.placements).map(([name, p]) => [name, { mapType: p.mapType, manual: p.manual }])) : null,
    [world],
  );
  const map = useGbcMap(selected);
  // Q7 (b): another map's append/undo on a SHARED tileset changes this map's effective metatile count, and
  // the hub announces it only through `tilesetVersion`. Re-read this map's payload when that moves so the
  // palette is right even with no session open here -- passive, so a failure is swallowed; the first
  // version this hook sees is its mount value, not a change. `reloadMap`'s identity moves with the base
  // payload, and the guard below is what keeps that from costing an extra read.
  const tilesetVersion = useTilesetVersion();
  const seenTilesetVersion = useRef(tilesetVersion);
  const reloadMap = map.reload;
  useEffect(() => {
    if (seenTilesetVersion.current === tilesetVersion) return;
    seenTilesetVersion.current = tilesetVersion;
    void reloadMap().catch(() => {});
  }, [tilesetVersion, reloadMap]);
  // Fix round (spec review finding 3): `useGuardedFetch` now resets
  // `data`/`error` on every URL change, but there is still one render tick
  // between `selected` changing and that reset effect actually running
  // where `map.data` can still be the PREVIOUS map's payload. Requiring
  // `map.data.map.name === selected` (not just `map.data` truthy) means the
  // canvas/palette/banner only ever render a payload that actually belongs
  // to the currently selected map -- never the previous one's data rendered
  // under the new one's name, and never the previous one's Fit/pan/defects.
  const ready = map.data && map.data.map.name === selected ? map.data : null;
  // Plan 7 Task 5: the edit session for whatever map is `selected`, tracked here and never gated on `mode`, so a
  // World/Dungeon round trip cannot lose the client's view of a session the server still holds dirty (the
  // reasoning at App.tsx:50-62). Seeded from the ready payload only: `ready` already ignores the previous map's.
  const session = useGbcEditSession(selected, ready?.blocks, ready?.events);
  const [saveOpen, setSaveOpen] = useState(false);
  const [indicator, setIndicator] = useState<{ mapName: string; edit?: { index: number; block: IndicatorBlock } } | null>(null);
  const [indicatorMessage, setIndicatorMessage] = useState<string | null>(null);
  // Plan 3 row 3e: the map the EncounterEditor is open for; cleared on a map switch like the Indicator.
  const [encountersFor, setEncountersFor] = useState<string | null>(null);
  // Plan 3 row 3i: the map the WildTablesDialog (fishing, headbutt, roamers, contest) is open for, stacked on the EncounterEditor.
  const [wildTablesFor, setWildTablesFor] = useState<string | null>(null);
  const [encountersKey, setEncountersKey] = useState(0);
  useEffect(() => { setIndicator(null); setEncountersFor(null); setWildTablesFor(null); }, [selected]);
  // A failed discard-before-switch (or post-save reload): the switch is abandoned and this says why.
  const [switchError, setSwitchError] = useState<string | null>(null);

  // Every change of `selected` goes through this: tree click, world click, world double-click, jump. A clean
  // session just proceeds. A dirty one needs GBA's exact confirm, then the server session is discarded BEFORE the
  // switch (the hook is keyed on `selected`, so switching first would orphan a dirty server session the client
  // can no longer see). A failed discard keeps the user on the map with the reason shown.
  // The Map tab itself changes no selection, so entering it from World needs no guard of its own: the world click
  // that moved the selection already passed through here.
  // `sameMap` (a tree click on the selected map, GbcApp.tsx:159): no prompt and no discard.
  // Plan 10a: the shared shell now owns the prompt and waits for strokes before server discard.
  const leave = (go: () => void, { sameMap }: { sameMap: boolean }) => {
    if (sameMap || !session.isDirty) go();
    else requestPrompt(go);
  };

  const defectsBanner = ready && <DefectsBanner key={selected} defects={ready.defects} incomplete={ready.incomplete} />;

  // Plan 3 row 2d: the header section in the rail. The session has no revision number, so the pieces an Undo, Redo, save or
  // discard replaces (the events, the flags) drive the panel's re-read.
  const headerRevision = useChangeCount([session.events, session.isDirty, session.canUndo, session.canRedo]);
  const headerPanel = selected ? (
    <HeaderPanel key={selected} mapName={selected} fields={gbcHeaderFields} reloadKey={headerRevision} session={{ applyFlags: flags => session.applyFlags?.(flags) }} />
  ) : undefined;

  const editingProps = {
    headerPanel,
    time, session, hoveredMetatileId,
    onHoverMetatile: setHoveredMetatileId,
    onOpenSave: () => setSaveOpen(true),
    onOpenIndicator: (edit?: { index: number; block: IndicatorBlock }) => { if (selected) setIndicator({ mapName: selected, edit }); },
    onOpenEncounters: () => { if (selected) setEncountersFor(selected); },
    indicatorMessage,
    onDismissIndicatorMessage: () => setIndicatorMessage(null),
    onDiscarded: () => setSwitchError(null),
    patterns,
    terrain,
  };

  const renderWorld = (s: ShellSlots) => {
    // The World view is hosted by GbcMapEditing at all times (one stable element and key), so the GbcWorldCanvas inside is
    // never remounted when in-context editing turns the chrome on or off. The overlay's canvas is built from the SAME props
    // GbcMapEditing assembles for Map view, plus chromeless and the controlled view.
    const contextActive = s.contextMap !== null && ready !== null;
    const world = (canvasProps: GbcMapEditingCanvasProps | null) => (
      <GbcWorldCanvas
        key="world"
        newMap={s.newMap}
        onAddMap={s.addMap}
        time={time}
        jumpToMap={s.jumpTarget}
        jumpToken={s.jumpToken}
        onSelectMap={s.selectMapFromWorld}
        onOpenMap={s.openMapFromWorld}
        onEditHere={s.enterContext}
        onOpenWarpDestination={s.openWarpDestination}
        onJumpToMap={s.selectMap}
        onPlacementsSaved={(names) => { names.forEach(s.markManualPlacement); reloadWorld(); }}
        onLayoutChanged={reloadWorld}
        tileVersions={s.tileVersions}
        context={
          s.contextMap === null
            ? undefined
            : {
                map: s.contextMap,
                origin: ready ? { x: GBC_COMPOSITE_ORIGIN, y: GBC_COMPOSITE_ORIGIN } : null,
                renderCanvas: (view, onViewChange) =>
                  canvasProps && ready ? <GbcMapCanvas {...canvasProps} chromeless view={view} onViewChange={onViewChange} /> : null,
                onExitRequest: s.requestExitContext,
              }
        }
      />
    );
    return (
      <div className="app__map-editing" key="world-host">
        {contextActive && defectsBanner}
        {s.contextMap !== null && !ready && (
          map.error ? <p className="app__event-op-error" role="alert">Could not load {s.contextMap}: {map.error}</p>
            : <p className="app__canvas-placeholder" role="status">Loading {s.contextMap}…</p>
        )}
        <GbcMapEditing blockEditorSpec={blockEditorSpec} onStrokeChain={s.onStrokeChain} active={contextActive} mapName={selected} data={ready} {...editingProps} renderCanvas={world} />
      </div>
    );
  };

  return {
    groups,
    session,
    leave,
    setSwitchError,
    onSelected: () => { setSwitchError(null); setHoveredMetatileId(null); },
    onEnterContext: (name) => { if (name === selected) { setSwitchError(null); setHoveredMetatileId(null); } },
    visibility: { placed, error: worldError },
    hiddenMapTypes: GBC_HIDDEN_MAP_TYPES,
    dungeons,
    map: { error: map.error, ready: ready !== null, name: ready?.map.name ?? null },
    renderMap: (s) =>
      selected && ready ? (
        <div className="app__map-editing">
          {defectsBanner}
          <GbcMapEditing blockEditorSpec={blockEditorSpec} onStrokeChain={s.onStrokeChain} mapName={selected} data={ready} {...editingProps} />
        </div>
      ) : null,
    renderWorld,
    renderDungeon: (mapFilter, s) => (
      <GbcWorldCanvas key="dungeon" time={time} mapFilter={mapFilter} tileVersions={s.tileVersions}
        onOpenMap={s.openMapFromWorld} onOpenWarpDestination={s.openWarpDestination}
        onPlacementsSaved={(names) => names.forEach(s.markManualPlacement)} />
    ),
    renderRegionMap: () => <p className="app__canvas-placeholder">Town map: nothing to show yet.</p>,
    headerExtras: (
      <div className="app__mode gbc-app__time" role="group" aria-label="Time of day">
        {TIME_ORDER.map((t) => (
          <button key={t} type="button" className="map-canvas__btn" aria-pressed={time === t} onClick={() => setTime(t)}>
            {TIME_LABEL[t]}
          </button>
        ))}
      </div>
    ),
    // At <main> level so a failed discard-before-switch (or a failed post-save reload) is visible in EVERY
    // mode: a world click or double-click abandons the switch, and the user is still in World.
    banners: switchError && (
      <div className="app__event-op-error" role="alert">
        <span>{switchError}</span>
        <button type="button" className="app__event-op-error-dismiss" onClick={() => setSwitchError(null)} aria-label="Dismiss">
          ×
        </button>
      </div>
    ),
    modals: <>{indicator && indicator.mapName === selected ? (
      <PokemonIndicatorDialog key={`${selected}:${indicator.edit?.index ?? "add"}`} mapName={indicator.mapName} edit={indicator.edit}
        onCancel={() => setIndicator(null)}
        onDone={(scriptLabel, payload) => {
          if (!isSessionBody(payload) || payload.events === null) throw new Error("Invalid Indicator session response.");
          session.applyExternalSession?.(payload);
          setIndicator(null);
          setIndicatorMessage(`${indicator.edit ? "Updated" : "Placed"} Pok\u00e9mon Indicator: ${scriptLabel}`);
        }}
        onEditEncounters={GBC_CAPABILITIES.encounters ? () => { setIndicator(null); setEncountersFor(indicator.mapName); } : undefined} />
    ) : null}
    {encountersFor !== null && encountersFor === selected ? (
      <EncounterEditor key={`${encountersFor}:${encountersKey}`} mapName={encountersFor} fields={gbcEncounterFields} onClose={() => { setWildTablesFor(null); setEncountersFor(null); }}
        onOpenWildTables={() => setWildTablesFor(encountersFor)}
        session={{ canUndo: session.canUndo, canRedo: session.canRedo, undo: session.undo, redo: session.redo, applyFlags: flags => session.applyFlags?.(flags) }} />
    ) : null}
    {wildTablesFor !== null && wildTablesFor === selected ? (
      <WildTablesDialog key={wildTablesFor} mapName={wildTablesFor} fields={gbcWildTablesFields} onClose={() => { setWildTablesFor(null); setEncountersKey(k => k + 1); }}
        session={{ canUndo: session.canUndo, canRedo: session.canRedo, undo: session.undo, redo: session.redo, applyFlags: flags => session.applyFlags?.(flags) }} />
    ) : null}</>,
    saveDialog: {
      open: saveOpen,
      setOpen: setSaveOpen,
      // After ctx.onCommitted(): re-read the payload so the canvas and palette show what is on disk (GbcApp.tsx:345-349).
      onCommitted: () => {
        map.reload().catch((e: unknown) => setSwitchError(`Saved, but could not reload the map: ${errorMessage(e)}`));
      },
    },
  };
}

const blockEditorSpec: BlockEditorSpec = {
  family: "gbc", width: 4, layers: 1, squareControls: ["palette"],
  blockFields: [
    { key: "collision0", label: "Collision (top left)", optionsKey: "collision" },
    { key: "collision1", label: "Collision (top right)", optionsKey: "collision" },
    { key: "collision2", label: "Collision (bottom left)", optionsKey: "collision" },
    { key: "collision3", label: "Collision (bottom right)", optionsKey: "collision" },
  ],
  modes: ["1x1", "2x2", "4x4"],
};

const patterns = createPatternLibrary();
const terrain = createTerrainLibrary();

export const gbcAdapter = {
  blockEditorSpec,
  createMap: gbcCreateMap,
  patterns,
  terrain,
  addEventFields, addEventDefaults,
  family: "gbc",
  label: "Crystal",
  capabilities: GBC_CAPABILITIES,
  useRuntime: useGbcRuntime,
} satisfies EngineAdapter;
