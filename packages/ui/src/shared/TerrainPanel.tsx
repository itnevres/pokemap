import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type React from "react";
import { errorMessage } from "@pokemap/core/errorMessage";
import { isBrushCompatible, validateBrush, type BrushBlockCounts } from "@pokemap/core/terrain/library";
import type { TerrainBrush } from "@pokemap/core/terrain/model";
import type { TerrainLibrary } from "./terrainApi.js";
import { TerrainBrushEditor, type TerrainEditorGbcCollision, type TerrainEditorStamp } from "./TerrainBrushEditor.js";

export interface TerrainPanelProps {
  family: "gba" | "gbc";
  library: TerrainLibrary;
  /** Canonical files of the open map's tilesets; undefined when the map is not known yet. */
  tilesetFiles: string[] | undefined;
  /** GBA layout split of the open map (absent on GBC). */
  split?: unknown;
  /** The open map's live block counts, as the hub checks them: a brush that names a missing block is listed disabled. */
  blockCounts?: BrushBlockCounts;
  /** The brush currently in hand; null until one is picked. */
  selectedId: string | null;
  mode: "paint" | "erase";
  /** The selected brush when it can be used on the open map, else null. */
  onBrush?: (brush: TerrainBrush | null) => void;
  onSelect(id: string | null): void;
  onMode(mode: "paint" | "erase"): void;
  /** Thumbnail of a brush's centre block (role 255); absent renders no picture. */
  thumbnailSrc?: (metatileId: number) => string;
  /** Context for opening the brush editor; absent renders a disabled "New brush" button and no Edit buttons. */
  editorContext?: {
    /** The active palette stamp the editor assigns blocks from. */
    stamp: TerrainEditorStamp | null;
    /** GBC only: collision quadrants of the open map's blocks, for the editor's read-only badges. */
    gbcCollision?: TerrainEditorGbcCollision;
  };
}

/** Why the brush cannot be used on the open map, or null when it can. */
function incompatibility(brush: TerrainBrush, family: "gba" | "gbc", tilesetFiles: string[] | undefined, split: unknown): string | null {
  if (brush.family !== family) return `This brush was saved for ${brush.family.toUpperCase()} maps, not ${family.toUpperCase()}.`;
  if (tilesetFiles === undefined) return "The open map's tileset files are unknown, so this brush cannot be matched.";
  const result = isBrushCompatible(brush, tilesetFiles, split);
  return result.compatible ? null : result.reason ?? null;
}

export function TerrainPanel({ family, library, tilesetFiles, split, blockCounts, selectedId, mode, onBrush, onSelect, onMode, thumbnailSrc, editorContext }: TerrainPanelProps): React.JSX.Element {
  const [brushes, setBrushes] = useState<TerrainBrush[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [focusIndex, setFocusIndex] = useState(0);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingBrush, setEditingBrush] = useState<TerrainBrush | null>(null);
  // The library this render talks to: a request that finishes after the prop changed belongs to the old library and must
  // not touch the list the new library's GET is still loading.
  const libraryRef = useRef(library);
  libraryRef.current = library;
  // False once the panel is gone: a save that finishes after a map switch must not select a brush of the old map.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  // Focus to restore after the render that removes the focused control (a deleted row).
  const pendingFocus = useRef<{ row: string } | null>(null);
  useEffect(() => {
    const want = pendingFocus.current;
    if (want === null) return;
    pendingFocus.current = null;
    if ("row" in want) rowRefs.current.get(want.row)?.focus();
  });

  useEffect(() => {
    let cancelled = false;
    setBrushes(null);
    setListError(null);
    library.list()
      .then((items) => { if (!cancelled) setBrushes(items); })
      .catch((error: unknown) => { if (!cancelled) setListError(errorMessage(error)); });
    return () => { cancelled = true; };
  }, [library]);

  // The canvas paints with the chosen brush only while it is usable on the open map.
  const chosen = brushes?.find((item) => item.id === selectedId);
  const usable = chosen && incompatibility(chosen, family, tilesetFiles, split) === null && validateBrush(chosen, blockCounts).length === 0 ? chosen : null;
  useEffect(() => {
    onBrush?.(usable);
    return () => onBrush?.(null);
  }, [usable, onBrush]);

  const commitDelete = async (brush: TerrainBrush) => {
    setActionError(null);
    try {
      await library.remove(brush.id);
      if (libraryRef.current !== library) return;
      const at = brushes?.findIndex((item) => item.id === brush.id) ?? -1;
      const neighbour = brushes?.[at + 1] ?? brushes?.[at - 1];
      pendingFocus.current = neighbour ? { row: neighbour.id } : null;
      setBrushes((prev) => (prev === null ? prev : prev.filter((item) => item.id !== brush.id)));
      if (selectedId === brush.id) onSelect(null);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setConfirmId(null);
    }
  };

  const moveFocus = (index: number, delta: number) => {
    const total = brushes?.length ?? 0;
    if (total === 0) return;
    const next = Math.max(0, Math.min(index + delta, total - 1));
    setFocusIndex(next);
    const target = brushes?.[next];
    if (target !== undefined) rowRefs.current.get(target.id)?.focus();
  };

  const onRowKey = (event: KeyboardEvent<HTMLLIElement>, index: number, brush: TerrainBrush, disabled: boolean) => {
    // Escape closes this row's open confirmation and stays local.
    if (event.key === "Escape" && confirmId === brush.id) {
      event.stopPropagation();
      pendingFocus.current = { row: brush.id };
      setConfirmId(null);
      return;
    }
    // Keys from a button inside the row belong to that control.
    if (event.target !== event.currentTarget) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(index, event.key === "ArrowDown" ? 1 : -1);
      event.stopPropagation();
    } else if (event.key === "Enter") {
      if (!disabled) onSelect(brush.id);
      event.stopPropagation();
    }
    // Every other key is left alone: a row keeps focus after a click, and tool shortcuts and Ctrl+Z must still work.
  };

  const commitSave = (result: TerrainBrush) => {
    // The save belongs to the library and panel it started in (the data is saved either way; only this panel's state and selection are skipped).
    if (!mounted.current || libraryRef.current !== library) return;
    // An edited brush is replaced in place, a new one is appended.
    setBrushes((prev) => {
      if (prev === null) return prev;
      return prev.some((item) => item.id === result.id) ? prev.map((item) => (item.id === result.id ? result : item)) : [...prev, result];
    });
    // A repaired brush that still does not fit the open map must not be put in hand.
    if (incompatibility(result, family, tilesetFiles, split) === null && validateBrush(result, blockCounts).length === 0) onSelect(result.id);
    setEditorOpen(false);
    setEditingBrush(null);
  };

  const alert = actionError ?? listError;
  const activeIndex = brushes === null ? 0 : Math.min(focusIndex, brushes.length - 1);
  const newDisabled = editorContext === undefined || tilesetFiles === undefined || editorOpen;
  const newTitle = editorContext === undefined ? "The brush editor is not available yet" : tilesetFiles === undefined ? "The open map's tileset files are unknown, so a new brush cannot be matched to it." : undefined;

  return (
    <section className="terrain-panel" aria-label="Terrain">
      <h3 className="terrain-panel__heading">Terrain</h3>
      {/* A failed load is not something the user just did, so it is announced politely by a live region with no role; a failed delete is an alert. */}
      {alert !== null ? <p className="terrain-panel__error" role={actionError !== null ? "alert" : undefined} aria-live={actionError !== null ? undefined : "polite"}>{alert}</p> : null}
      {editorOpen ? (
        <TerrainBrushEditor
          key={editingBrush?.id ?? "terrain-editor:new"}
          family={family}
          library={library}
          brush={editingBrush}
          tilesetFiles={editingBrush === null ? tilesetFiles ?? [] : editingBrush.tilesetFiles}
          split={split}
          stamp={editorContext?.stamp ?? null}
          thumbnailSrc={thumbnailSrc}
          gbcCollision={editorContext?.gbcCollision}
          onClose={() => { setEditorOpen(false); setEditingBrush(null); }}
          onSaved={commitSave}
        />
      ) : brushes === null ? (
        listError === null ? <p className="terrain-panel__hint">Loading brushes…</p> : null
      ) : brushes.length === 0 ? (
        <p className="terrain-panel__hint">No terrain brushes yet.</p>
      ) : (
        <ul className="terrain-panel__list" aria-label="Terrain brushes">
          {brushes.map((brush, index) => {
            const reason = incompatibility(brush, family, tilesetFiles, split);
            const broken = validateBrush(brush, blockCounts);
            const disabled = reason !== null || broken.length > 0;
            const stop = (event: { stopPropagation(): void }) => event.stopPropagation();
            const centre = brush.roles["255"];
            return (
              <li
                key={brush.id}
                ref={(element) => { if (element !== null) rowRefs.current.set(brush.id, element); else rowRefs.current.delete(brush.id); }}
                aria-disabled={disabled ? "true" : undefined}
                data-escape-local={confirmId === brush.id ? "true" : undefined}
                tabIndex={index === activeIndex ? 0 : -1}
                className={`terrain-panel__row${brush.id === selectedId ? " terrain-panel__row--selected" : ""}${disabled ? " terrain-panel__row--disabled" : ""}`}
                aria-current={brush.id === selectedId ? "true" : undefined}
                onFocus={(event) => { if (event.target === event.currentTarget) setFocusIndex(index); }}
                onKeyDown={(event) => onRowKey(event, index, brush, disabled)}
                onClick={(event) => { if (!(event.target instanceof Element && event.target.closest("button")) && !disabled) onSelect(brush.id); }}
              >
                <span className="terrain-panel__thumbnail">{centre !== undefined && thumbnailSrc !== undefined ? <img alt="" src={thumbnailSrc(centre.metatileId)} /> : null}</span>
                <span className="terrain-panel__name">{brush.name}</span>
                {(reason !== null || broken.length > 0) ? <span className="terrain-panel__reason">{reason ?? `This brush is broken: ${broken.join("; ")}`}</span> : null}
                {editorContext !== undefined && brush.family === family ? (
                  <button type="button" className="terrain-panel__action" onClick={(event) => { stop(event); setEditingBrush(brush); setEditorOpen(true); }}>
                    Edit {brush.name}
                  </button>
                ) : null}
                {/* A disabled or broken brush stays deletable: delete is how a user clears one out. */}
                <button type="button" className="terrain-panel__action" onClick={(event) => { stop(event); setConfirmId(brush.id); }}>
                  Delete {brush.name}
                </button>
                {confirmId === brush.id ? (
                  <span className="terrain-panel__confirm">
                    <span className="terrain-panel__confirm-text">Delete brush "{brush.name}"?</span>
                    <button type="button" className="terrain-panel__action" onClick={(event) => { stop(event); void commitDelete(brush); }}>
                      Confirm delete
                    </button>
                    <button type="button" className="terrain-panel__action" onClick={(event) => { stop(event); pendingFocus.current = { row: brush.id }; setConfirmId(null); }}>
                      Cancel delete
                    </button>
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <div className="terrain-panel__mode" role="group" aria-label="Terrain mode">
        <button type="button" className="terrain-panel__mode-btn" aria-pressed={mode === "paint"} onClick={() => onMode("paint")}>Paint</button>
        <button type="button" className="terrain-panel__mode-btn" aria-pressed={mode === "erase"} onClick={() => onMode("erase")}>Erase</button>
      </div>
      <div className="terrain-panel__new">
        <button type="button" className="terrain-panel__new-button" disabled={newDisabled} title={newTitle} onClick={() => { setEditingBrush(null); setEditorOpen(true); }}>
          New brush
        </button>
      </div>
    </section>
  );
}
