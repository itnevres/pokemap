import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { sessionMutationBarrier, hasPendingSessionMutations, registerSettledSource } from "../shared/useEditSessionCore.js";
import { resetTilesetVersion } from "../shared/tilesetVersion.js";
import { MapTree } from "../components/MapTree.js";
import { DungeonSidebar } from "../components/DungeonSidebar.js";
import { SwitchPromptDialog } from "../shared/SwitchPromptDialog.js";
import { SaveDialog } from "../components/SaveDialog.js";
import { useContextEditing } from "../shared/useContextEditing.js";
import { useBeforeUnloadGuard } from "../shared/useBeforeUnloadGuard.js";
import { useStrokeChainRegistry } from "../shared/useStrokeChain.js";
import { useDungeonFilter } from "./useDungeonFilter.js";
import { useWarpPopup } from "./useWarpPopup.js";
import { WarpPopup } from "../shared/WarpPopup.js";
import { DefectsBanner } from "../shared/DefectsBanner.js";
import type { DataDefect } from "@pokemap/core/defects/types";
import type { EngineAdapter, Mode, ShellSlots } from "./adapter.js";
import { CreateMapDialog, type CreatedMap, type CreateMapRequest, type MapSize } from "../shared/CreateMapDialog.js";
import type { EdgeGhostSlot, EdgeSide } from "../canvas/EdgeGhost.js";

/** A map blocked by a broken path: show the defect (file/message/fix) via DefectsBanner
 *  instead of the bare "Could not load" HTTP error. Shared by the canvas and warp popup. */
function BrokenPathPlaceholder({ name, defects }: { name: string; defects: DataDefect[] }) {
  return (
    <>
      <DefectsBanner defects={defects} />
      <p className="app__canvas-placeholder">{name} cannot be opened until this is fixed.</p>
    </>
  );
}

export interface FamilyAppProps {
  /** Fixed for the life of the mount: Root keys this component on family:root:gen. */
  adapter: EngineAdapter;
  /** Plan 6c A2: the header's project-switcher button, supplied by Root. */
  switcher?: ReactNode;
  /** A map's files were written (14C-9): Root reloads the project and lists them. */
  onMapCreated?: (result: CreatedMap) => void;
}

/**
 * The one app shell for both families (Plan 9). Owns what App.tsx and GbcApp.tsx shared: mode, selection, the jump
 * pair, the open dungeon, the stroke-chain registry, context editing, the beforeunload guard, header, sidebar and
 * SaveDialog. Everything family-specific comes from `adapter.useRuntime`; where the two shells disagreed, the
 * difference sits behind the runtime (leave, onSelected, onEnterContext, saveDialog.onCommitted) or a capability.
 */
export function FamilyApp({ adapter, switcher, onMapCreated }: FamilyAppProps) {
  const caps = adapter.capabilities;
  // Root keys this component on family:root:gen, so every project switch unmounts it. Drop the old project's tileset
  // version here; a new project starts at 0 and never inherits a stale URL.
  useEffect(() => () => resetTilesetVersion(), []);
  const [mode, setMode] = useState<Mode>("map");
  // L1: below 1,032 px the map tree leaves the flex row and becomes a drawer over the canvas, opened from the
  // header's Tree toggle. Above that width the toggle is hidden and this state has no visual effect.
  const [treeOpen, setTreeOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  // Bumped on every sidebar click, even a re-click of the same map name --
  // see WorldCanvas's own jumpToken doc comment for why jumpToMap alone
  // can't carry that signal.
  const [selectVersion, setSelectVersion] = useState(0);
  // The map a TREE click last asked GbcWorldCanvas to jump to -- separate
  // from `selected` (fix round, spec review F1). `selected` also changes on
  // a plain CANVAS click (selectMapFromWorld below), and passing `selected`
  // itself as `jumpToMap` meant the canvas's own click silently changed
  // GbcWorldCanvas's jump TARGET too: the jump effect's "retry once world
  // itself changes" guard only records a token as applied once it has a
  // real `jumpToMap` to act on, so the very FIRST canvas click (with
  // `selected` still null beforehand) turned `jumpToMap` non-null for the
  // first time and triggered a full jump -- confirmed live (spec review
  // probe P3: a single canvas click on a fresh load re-zoomed and flashed
  // the jump outline). Keeping this as its own state, set ONLY by tree
  // clicks (selectMap below), means a canvas click can never touch it.
  const [jumpTarget, setJumpTarget] = useState<string | null>(null);
  const [openDungeonId, setOpenDungeonId] = useState<string | null>(null);
  const [manualPlacementMaps, setManualPlacementMaps] = useState<ReadonlySet<string>>(new Set());

  const [pendingSwitch, setPendingSwitch] = useState<{ go: () => void } | null>(null);
  const [switchBusy, setSwitchBusy] = useState(false);
  // Refs also guard requests made before React has rendered the pending state.
  const switchPending = useRef(false);
  const switchInFlight = useRef(false);
  const saveAfterSwitch = useRef<(() => void) | null>(null);
  const requestPrompt = (go: () => void) => {
    if (switchPending.current) return;
    switchPending.current = true;
    setPendingSwitch({ go });
  };
  const clearSwitch = () => {
    switchPending.current = false;
    switchInFlight.current = false;
    saveAfterSwitch.current = null;
    setPendingSwitch(null);
    setSwitchBusy(false);
  };
  const runtime = adapter.useRuntime({ selected, mode, requestPrompt });
  const waitingForMutation = useRef(false);
  const [settledLeave, setSettledLeave] = useState<{ map: string | null; go: () => void; opts: { sameMap: boolean } } | null>(null);
  // Decide dirty ownership on the render after session mutations settle, using the fresh session flags.
  useEffect(() => {
    if (!settledLeave) return;
    setSettledLeave(null);
    if (hasPendingSessionMutations(selected)) {
      void sessionMutationBarrier(selected).then(() => setSettledLeave(settledLeave));
      return;
    }
    waitingForMutation.current = false;
    if (selected === settledLeave.map && !switchPending.current) runtime.leave(settledLeave.go, settledLeave.opts);
  }, [settledLeave, selected, runtime]);
  const guardedLeave = (go: () => void, opts: { sameMap: boolean }) => {
    if (switchPending.current || waitingForMutation.current) return;
    if (hasPendingSessionMutations(selected)) {
      waitingForMutation.current = true;
      void sessionMutationBarrier(selected).then(() => setSettledLeave({ map: selected, go, opts }));
    } else runtime.leave(go, opts);
  };

  // Shared browser-level half of I6's dirty-session guard; the in-app guard is runtime.leave.
  useBeforeUnloadGuard(runtime.session.isDirty);

  // L1: Escape closes the tree drawer, but only while it is open. This listener is registered before any dialog's
  // (document listeners run in registration order), so `defaultPrevented` alone cannot tell it a dialog owns the
  // key: skip while a modal is mounted, or while the key is typed in a text field (the dungeon rename input in the
  // drawer cancels its own edit). Closing with focus inside the drawer returns focus to the toggle.
  const treeToggleRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!treeOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "Escape") return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable='true']")) return;
      if (document.getElementById("app-sidebar")?.contains(document.activeElement)) treeToggleRef.current?.focus();
      setTreeOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [treeOpen]);

  // Context entry and every non-tree switch: the family's policy, never the same-map shortcut.
  const leave = (go: () => void) => guardedLeave(go, { sameMap: false });
  // Every change of `selected` runs the family's side effects (GBC clears switchError and the hover id).
  const select = (name: string) => {
    setSelected(name);
    runtime.onSelected(name);
  };
  const { onStrokeChain, strokeSettled } = useStrokeChainRegistry();
  // The session barrier (Discard, Save, undo, redo) waits for the selected map's in-flight paint links.
  // In-context editing selects the map first (useContextEditing), so one registration covers every surface.
  useEffect(() => (selected ? registerSettledSource(selected, strokeSettled) : undefined), [selected, strokeSettled]);
  const ctx = useContextEditing({
    selected, session: runtime.session, leave, select,
    openSave: () => runtime.saveDialog.setOpen(true),
    strokeSettled,
  });
  const warp = useWarpPopup({
    selected, leave, select, strokeSettled,
    blocked: () => switchPending.current || runtime.saveDialog.open,
    onOpen: ctx.leaveContext, mode,
  });

  // A tree click: GBA prompts even for the selected map; GBC does not (runtime.leave's sameMap).
  // Plan 10a: both families now bypass the prompt for the selected map.
  const selectMap = (name: string) =>
    guardedLeave(() => {
      select(name);
      ctx.leaveContext(); // a tree click leaves in-context editing (a jump would also move the world under the overlay)
      setJumpTarget(name);
      setSelectVersion((v) => v + 1);
    }, { sameMap: name === selected });

  // The memoised tree gets one stable callback that always runs the latest selectMap (Plan 9 follow-up O2).
  // L1: it also closes the drawer, so choosing a map at narrow widths gets the canvas out from under the tree.
  const selectMapRef = useRef(selectMap);
  selectMapRef.current = selectMap;
  const onTreeSelect = useCallback((name: string) => {
    setTreeOpen(false);
    selectMapRef.current(name);
  }, []);

  // A world-view click selects (tree highlight + scroll) but is not a jump request. Re-clicking the selected map
  // must not raise the "discard and switch" confirm.
  const selectMapFromWorld = (name: string) => {
    if (name !== selected) leave(() => select(name));
  };

  // The world context menu's "Open in Map view" (and Shift+double-click, GBC double-click): select through the
  // family's guard, and switch to Map view only if the user did not cancel it.
  const openMapFromWorld = (name: string) => {
    if (switchPending.current) return;
    const go = () => {
      select(name);
      ctx.leaveContext();
      setMode("map");
    };
    if (name === selected) go(); else leave(go);
  };

  const enterContext = (name: string) => {
    if (switchPending.current) return;
    runtime.onEnterContext(name);
    ctx.enter(name);
  };
  const switchMode = (next: Mode) => {
    ctx.leaveContext();
    setMode(next);
  };

  // Entering World centres on the selected map, wherever the selection came from (tree, world click,
  // Map view). A world click itself never jumps (F1); this is a mode entry, not a click.
  const enterWorld = () => {
    if (mode === "world") return;
    setJumpTarget(selected);
    setSelectVersion((v) => v + 1);
    setMode("world");
  };

  const openDungeon = mode === "dungeon" ? (runtime.dungeons.data?.find((d) => d.id === openDungeonId) ?? null) : null;
  const mapFilter = useDungeonFilter(openDungeon);
  const groupsData = runtime.groups.data;
  const allMapNames = useMemo(
    () => (groupsData ? groupsData.groupOrder.flatMap((g) => groupsData.groups[g] ?? []) : []),
    [groupsData],
  );

  // Review fix: the plan's own draft inline arrow (`(id) => { dungeons.remove(id); if (...) setOpenDungeonId(null); }`)
  // discarded the Promise remove() returns and cleared openDungeonId
  // unconditionally, even on a rejected delete (e.g. a 404 if the dungeon
  // was already gone, or a network failure) -- that would desync the UI
  // (sidebar still lists the dungeon, but the canvas already fell back to
  // the placeholder) and the rejection would be an uncaught promise
  // rejection with zero user feedback. This awaits it explicitly and only
  // clears openDungeonId -- and thus mapFilter, via openDungeon above --
  // once the delete has actually succeeded, and rethrows on failure so
  // DungeonSidebar's own deleteDungeon (which awaits onDelete and reports
  // into its existing actionError slot) surfaces the rejection instead of
  // wrongly clearing its error state as if the delete had gone through.
  const deleteDungeon = async (id: string) => {
    await runtime.dungeons.remove(id);
    // Functional form, not `if (openDungeonId === id) setOpenDungeonId(null)`:
    // this runs after an `await`, so the plain closed-over `openDungeonId`
    // could be stale by the time the DELETE resolves -- e.g. open dungeon A,
    // click Delete, then (before the request resolves) switch to open
    // dungeon B instead. The stale comparison would still see "A" === "A"
    // from when this function was called and incorrectly clear
    // openDungeonId, closing dungeon B even though B was never deleted.
    // Comparing against the CURRENT state at the moment the setter actually
    // runs closes that race.
    setOpenDungeonId((cur) => (cur === id ? null : cur));
  };

  const markManualPlacement = (name: string) =>
    setManualPlacementMaps((previous) => (previous.has(name) ? previous : new Set(previous).add(name)));
  const placed = runtime.visibility.placed;
  // SR8: a placement also ADDS the entry a map lacks (a singleton absent from `placed` with auto-layout off), so its
  // row un-greys in the same render pass; `manual` makes the mapType irrelevant to isDrawnByDefault.
  const visibility = useMemo(() => {
    if (!placed) return placed;
    const merged = new Map([...placed].map(([name, info]) => [name, { ...info, manual: info.manual || manualPlacementMaps.has(name) }]));
    for (const name of manualPlacementMaps) if (!merged.has(name)) merged.set(name, { mapType: "", manual: true });
    return merged;
  }, [placed, manualPlacementMaps]);

  // 14C-9: the create dialog and the canvas ghost share the side and offset held here.
  const [creating, setCreating] = useState<{ map: string; side: EdgeSide | ""; offset: string } | null>(null);
  const [newSize, setNewSize] = useState<MapSize | null>(null);
  const committing = useRef<CreateMapRequest>(false);
  const addMap = useCallback((map: string) => { if (!committing.current) setCreating({ map, side: "", offset: "0" }); }, []);
  const setSide = useCallback((side: EdgeSide) => setCreating((c) => c && { ...c, side }), []);
  const setOffset = useCallback((offset: string) => setCreating((c) => c && { ...c, offset }), []);
  // The ghost is on the world canvas only, so the panel goes with the view. A running create keeps it, for its answer.
  useEffect(() => { if (committing.current !== "create") setCreating(null); }, [mode]);
  const newMap = useMemo((): EdgeGhostSlot => ({
    state: creating?.side && newSize
      ? { map: creating.map, side: creating.side, offset: Math.trunc(Number(creating.offset)) || 0, ...newSize }
      : null,
    onPick: (map, side) => !committing.current && setCreating((c) => (c?.map === map ? { ...c, side } : { map, side, offset: "0" })),
    onOffset: (offset) => { if (!committing.current) setOffset(String(offset)); },
    onCancel: () => { if (!committing.current) setCreating(null); },
  }), [creating, newSize, setOffset]);

  const slots: ShellSlots = {
    newMap, addMap,
    jumpTarget, jumpToken: selectVersion, selectMap, selectMapFromWorld, openMapFromWorld, enterContext,
    requestExitContext: ctx.requestExit, contextMap: ctx.contextMap, tileVersions: ctx.tileVersions,
    onStrokeChain, markManualPlacement,
    openWarpDestination: warp.open,
  };
  const { error, data } = runtime.groups;

  // One entry per Mode: adding a mode without handling it here fails the typecheck.
  const mapTree = () => error ? null : data ? (
    <MapTree data={data} selected={selected} onSelect={onTreeSelect} worldMode={mode === "world"}
      visibility={visibility} hiddenMapTypes={runtime.hiddenMapTypes} />
  ) : (
    <p className="map-tree__empty">Loading map groups…</p>
  );
  const sidebarFor: Record<Mode, () => ReactNode> = {
    map: mapTree,
    world: mapTree,
    dungeon: () => (
      <DungeonSidebar dungeons={runtime.dungeons.data} error={runtime.dungeons.error} openId={openDungeonId}
        onOpen={setOpenDungeonId} onCreate={runtime.dungeons.create} onRename={runtime.dungeons.rename}
        onSetMaps={runtime.dungeons.setMaps} onDelete={deleteDungeon} allMapNames={allMapNames} />
    ),
    regionMap: () => <p className="map-tree__empty">Town map view: no map list.</p>,
  };
  const canvasFor: Record<Mode, () => ReactNode> = {
    map: () => !selected ? <p className="app__canvas-placeholder">Select a map</p> : runtime.map.error ? (
      runtime.map.defects?.length ? (
        <BrokenPathPlaceholder name={selected} defects={runtime.map.defects} />
      ) : (
        <p className="app__canvas-placeholder">Could not load {selected}: {runtime.map.error}</p>
      )
    ) : runtime.map.ready ? runtime.renderMap(slots) : <p className="app__canvas-placeholder">Loading {selected}…</p>,
    world: () => runtime.renderWorld(slots),
    dungeon: () => openDungeon && mapFilter ? runtime.renderDungeon(mapFilter, slots) : <p className="app__canvas-placeholder">Select or create a dungeon</p>,
    regionMap: () => runtime.renderRegionMap(slots),
  };

  return (
    <div className="app">
      <header className="app__toolbar">
        <h1 className="app__title">PokeMap</h1>
        <button ref={treeToggleRef} type="button" className="app__tree-toggle map-canvas__btn" aria-expanded={treeOpen}
          aria-controls="app-sidebar" aria-label="Toggle map tree" onClick={() => setTreeOpen((open) => !open)}>
          Tree
        </button>
        {adapter.label && <span className="gbc-app__family">{adapter.label}</span>}
        <div className="app__mode" role="group" aria-label="View">
          <button type="button" className="map-canvas__btn" aria-pressed={mode === "map"} onClick={() => switchMode("map")}>
            Map
          </button>
          <button type="button" className="map-canvas__btn" aria-pressed={mode === "world"} onClick={enterWorld}>
            World
          </button>
          <button type="button" className="map-canvas__btn" aria-pressed={mode === "dungeon"} onClick={() => switchMode("dungeon")}>
            Dungeon
          </button>
          {caps.regionMap && (
            <button type="button" className="map-canvas__btn" aria-pressed={mode === "regionMap"} onClick={() => switchMode("regionMap")}>
              Town map
            </button>
          )}
        </div>
        {caps.timeOfDay && runtime.headerExtras}
        {mode === "map" && selected && <span className="app__status">{selected}</span>}
        {switcher}
      </header>
      <div className="app__body">
        <aside id="app-sidebar" className={`app__sidebar${treeOpen ? " app__sidebar--open" : ""}`}>
          {/* Review fix: this used to live only inside the non-dungeon
              branch below, so a failed /api/groups fetch was invisible in
              Dungeon mode -- yet DungeonSidebar's add-map input hard-
              requires allMapNames.includes(...), so allMapNames silently
              degrading to [] on that same failure turned every add-map
              attempt into a silent no-op with zero explanation. Hoisted
              here so the error is surfaced regardless of which mode is
              active; the ternary below still renders it (and only it, as
              before) for Map/World mode via its own `error ? null` branch,
              so that behaviour is unchanged. */}
          {error && <p className="map-tree__empty">Could not load map groups: {error}</p>}
          {mode === "world" && runtime.visibility.error && (
            <p className="map-tree__empty">Could not load world visibility: {runtime.visibility.error}</p>
          )}
          {sidebarFor[mode]()}
        </aside>
        <main className="app__canvas">
          {runtime.banners}
          {canvasFor[mode]()}
          {warp.popup && (
            <WarpPopup mapName={warp.popup.destination} onClose={warp.requestClose}>
              {runtime.banners}
              {runtime.map.error ? (
                runtime.map.defects?.length ? (
                  <BrokenPathPlaceholder name={warp.popup.destination} defects={runtime.map.defects} />
                ) : (
                  <p className="app__canvas-placeholder">Could not load {warp.popup.destination}: {runtime.map.error}</p>
                )
              ) : runtime.map.ready && runtime.map.name === warp.popup.destination ? runtime.renderMap(slots) : (
                <p className="app__canvas-placeholder">Loading {warp.popup.destination}…</p>
              )}
            </WarpPopup>
          )}
          {/* Task 13: SaveDialog owns its own modal shell (backdrop, Escape-
              to-cancel, autofocus -- mirrors WarpDestinationModal's own
              established pattern exactly, see that component's own "Review
              fix" comment). Rendered as a sibling of the branches above, at
              this level, for the same stacking-context reason
              WarpDestinationModal documents on its own backdrop: a modal
              nested inside a lower box could never paint above its
              siblings regardless of z-index. */}
          {runtime.saveDialog.open && selected && (
            <SaveDialog mapName={selected}
              // markClean first (ctx.onCommitted): the dialog's commit closes the server session behind the hook's
              // back. Then the family's own follow-up (GBC re-reads the map).
              onCommitted={() => {
                if (warp.popup) ctx.bumpTile(warp.popup.destination);
                ctx.onCommitted(); runtime.saveDialog.setOpen(false); runtime.saveDialog.onCommitted();
                const go = saveAfterSwitch.current;
                clearSwitch();
                go?.();
              }}
              onCancel={() => { runtime.saveDialog.setOpen(false); clearSwitch(); }} />
          )}
          {pendingSwitch && selected && !runtime.saveDialog.open && (
            <SwitchPromptDialog mapName={selected} busy={switchBusy}
              onCancel={() => { if (!switchInFlight.current) clearSwitch(); }}
              onSave={() => {
                if (switchInFlight.current) return;
                switchInFlight.current = true;
                setSwitchBusy(true);
                saveAfterSwitch.current = pendingSwitch.go;
                runtime.saveDialog.setOpen(true);
              }}
              onDiscard={() => {
                if (switchInFlight.current) return;
                switchInFlight.current = true;
                setSwitchBusy(true);
                strokeSettled().then(() => runtime.session.discard()).then(() => {
                  const go = pendingSwitch.go;
                  clearSwitch();
                  go();
                }, (e: unknown) => {
                  clearSwitch();
                  runtime.setSwitchError(e instanceof Error ? e.message : "Could not discard the changes.");
                });
              }} />
          )}
          {runtime.modals}
          {creating && adapter.createMap && (
            <CreateMapDialog key={creating.map} spec={adapter.createMap} map={creating.map} side={creating.side}
              offset={creating.offset} onSide={setSide} onOffset={setOffset} onSize={setNewSize}
              onClose={() => setCreating(null)} busyRef={committing}
              onCreated={(result) => { setCreating(null); onMapCreated?.(result); }} />
          )}
        </main>
      </div>
    </div>
  );
}
