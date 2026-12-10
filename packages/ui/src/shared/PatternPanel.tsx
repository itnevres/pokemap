import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type React from "react";
import { errorMessage } from "@pokemap/core/errorMessage";
import { isPatternCompatible, type PatternCell, type PatternCellGba, type SavedPattern } from "@pokemap/core/world/patterns";
import type { NewPattern, PatternLibrary } from "./patternApi.js";

export interface PatternBrush {
  width: number;
  height: number;
  // `metatileId` is optional because the GBA editor's `StampCell` is (a cell with none is a hole here).
  cells: { metatileId?: number; collision?: number; elevation?: number }[];
}

export interface PatternPanelProps {
  family: "gba" | "gbc";
  library: PatternLibrary;
  /** The brush currently in hand; null until one is picked or captured. */
  brush: PatternBrush | null;
  /** A saved pattern, flattened row-major, handed back as the new brush. */
  onLoad(brush: PatternBrush): void;
  /** Canonical files of the open map's tilesets; undefined when the map is not known yet. */
  tilesetFiles: string[] | undefined;
  /** GBA layout split of the open map (absent on GBC). */
  split?: unknown;
}

const MAX_NAME = 64;

function patternToBrush(pattern: SavedPattern): PatternBrush {
  return {
    width: pattern.width,
    height: pattern.height,
    cells: pattern.cells.flat().map((cell) =>
      pattern.family === "gba"
        ? { metatileId: cell.metatileId, collision: (cell as PatternCellGba).collision, elevation: (cell as PatternCellGba).elevation }
        : { metatileId: cell.metatileId },
    ),
  };
}

/** Why the pattern cannot be stamped on the open map, or null when it can. */
function incompatibility(pattern: SavedPattern, family: "gba" | "gbc", tilesetFiles: string[] | undefined, split: unknown): string | null {
  if (pattern.family !== family) return `This pattern was saved for ${pattern.family.toUpperCase()} maps, not ${family.toUpperCase()}.`;
  if (tilesetFiles === undefined) return "The open map's tileset files are unknown, so this pattern cannot be matched.";
  const result = isPatternCompatible(pattern, tilesetFiles, split);
  return result.compatible ? null : result.reason;
}

/** Why the current brush cannot be saved, or null when it can. */
function saveBlocker(brush: PatternBrush | null, family: "gba" | "gbc", tilesetFiles: string[] | undefined, listLoading: boolean): string | null {
  // The first list GET replaces the array when it lands, so a pattern created before then would vanish from the list
  // (and the duplicate-name check would run on an incomplete list).
  if (listLoading) return "Saved patterns are still loading; save is available once they have.";
  if (tilesetFiles === undefined) return "The open map's tileset files are unknown; this brush cannot be saved yet.";
  if (brush === null) return "Pick or capture a brush to save it as a pattern.";
  const expected = brush.width * brush.height;
  let missing = brush.width < 1 || brush.height < 1 || brush.cells.length !== expected;
  for (let i = 0; !missing && i < expected; i++) missing = brush.cells[i]?.metatileId === undefined;
  if (missing) return "This brush has a hole; a complete stamp is needed to save it as a pattern.";
  if (family === "gba" && brush.cells.some((cell) => cell.collision === undefined || cell.elevation === undefined)) {
    return "A palette brush carries no collision or elevation; capture the area with the Dropper to save it as a pattern.";
  }
  return null;
}

/** The Save as pattern request, laid out row by row exactly as `SavedPattern.cells[y][x]`. */
function buildNewPattern(name: string, family: "gba" | "gbc", brush: PatternBrush, tilesetFiles: string[], split: unknown): NewPattern {
  const cells: PatternCell[][] = [];
  for (let y = 0; y < brush.height; y++) {
    const row: PatternCell[] = [];
    for (let x = 0; x < brush.width; x++) {
      const cell = brush.cells[y * brush.width + x]!;
      row.push(family === "gba"
        ? { metatileId: cell.metatileId as number, collision: cell.collision as number, elevation: cell.elevation as number }
        : { metatileId: cell.metatileId as number });
    }
    cells.push(row);
  }
  return { name, family, width: brush.width, height: brush.height, tilesetFiles, ...(family === "gba" ? { split } : {}), cells };
}

/** The inline refusal message for a name draft, or null when it is acceptable. */
function nameError(draft: string, patterns: SavedPattern[], ownId: string | null): string | null {
  const name = draft.trim();
  if (name.length < 1 || name.length > MAX_NAME) return "The pattern name must be between 1 and 64 characters.";
  if (patterns.some((pattern) => pattern.id !== ownId && pattern.name.trim() === name)) return `A pattern named "${name}" already exists.`;
  return null;
}

export function PatternPanel({ family, library, brush, onLoad, tilesetFiles, split }: PatternPanelProps): React.JSX.Element {
  const [patterns, setPatterns] = useState<SavedPattern[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [focusIndex, setFocusIndex] = useState(0);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [savingOpen, setSavingOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [busy, setBusy] = useState(false);
  // True only while the first list GET is pending; a failed GET has settled (nothing late can overwrite), so Save may go on.
  const listLoading = patterns === null && listError === null;
  // The library this render talks to: a request that finishes after the prop changed belongs to the old library and must
  // not touch the list the new library's GET is still loading.
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const saveButtonRef = useRef<HTMLButtonElement>(null);
  // Focus to restore after the render that removes the focused control (a closed field, a deleted row).
  const pendingFocus = useRef<{ row: string } | { save: true } | null>(null);
  useEffect(() => {
    const want = pendingFocus.current;
    if (want === null) return;
    pendingFocus.current = null;
    if ("row" in want) rowRefs.current.get(want.row)?.focus(); else saveButtonRef.current?.focus();
  });

  useEffect(() => {
    let cancelled = false;
    setPatterns(null);
    setListError(null);
    library.list()
      .then((items) => { if (!cancelled) setPatterns(items); })
      .catch((error: unknown) => { if (!cancelled) setListError(errorMessage(error)); });
    return () => { cancelled = true; };
  }, [library]);

  const cancelName = () => {
    if (editingId !== null) pendingFocus.current = { row: editingId }; else if (savingOpen) pendingFocus.current = { save: true };
    setEditingId(null); setSavingOpen(false); setNameDraft(""); setActionError(null);
  };
  const beginRename = (pattern: SavedPattern) => { setConfirmId(null); setSavingOpen(false); setEditingId(pattern.id); setNameDraft(pattern.name); setActionError(null); };
  const beginSave = () => { setEditingId(null); setConfirmId(null); setNameDraft(""); setActionError(null); setSavingOpen(true); };

  const commitRename = async (pattern: SavedPattern) => {
    if (busy) return;
    const name = nameDraft.trim();
    if (name === pattern.name) return cancelName();
    const invalid = nameError(nameDraft, patterns ?? [], pattern.id);
    if (invalid !== null) return setActionError(invalid);
    setBusy(true);
    try {
      const updated = await library.rename(pattern.id, name);
      if (libraryRef.current !== library) return;
      setPatterns((prev) => (prev === null ? prev : prev.map((item) => (item.id === updated.id ? updated : item))));
      pendingFocus.current = { row: pattern.id };
      setEditingId(null);
      setNameDraft("");
      setActionError(null);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const commitSave = async () => {
    const source = brush;
    const files = tilesetFiles;
    if (busy || source === null || files === undefined) return;
    // The brush can change while the form is open (a palette pick drops collision/elevation): re-check, do not send it.
    const blocked = saveBlocker(source, family, files, listLoading);
    if (blocked !== null) return setActionError(blocked);
    const invalid = nameError(nameDraft, patterns ?? [], null);
    if (invalid !== null) return setActionError(invalid);
    setBusy(true);
    try {
      const created = await library.create(buildNewPattern(nameDraft.trim(), family, source, files, split));
      if (libraryRef.current !== library) return;
      setPatterns((prev) => (prev === null ? [created] : [...prev, created]));
      pendingFocus.current = { save: true };
      setSavingOpen(false);
      setNameDraft("");
      setActionError(null);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async (pattern: SavedPattern) => {
    if (busy) return;
    setBusy(true);
    try {
      await library.remove(pattern.id);
      if (libraryRef.current !== library) return;
      const at = patterns?.findIndex((item) => item.id === pattern.id) ?? -1;
      const neighbour = patterns?.[at + 1] ?? patterns?.[at - 1];
      pendingFocus.current = neighbour ? { row: neighbour.id } : { save: true };
      setPatterns((prev) => (prev === null ? prev : prev.filter((item) => item.id !== pattern.id)));
      setActionError(null);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setConfirmId(null);
      setBusy(false);
    }
  };

  const moveFocus = (index: number, delta: number) => {
    const total = patterns?.length ?? 0;
    if (total === 0) return;
    const next = Math.max(0, Math.min(index + delta, total - 1));
    setFocusIndex(next);
    const target = patterns?.[next];
    if (target !== undefined) rowRefs.current.get(target.id)?.focus();
  };

  const onRowKey = (event: KeyboardEvent<HTMLLIElement>, index: number, pattern: SavedPattern, disabled: boolean) => {
    // Escape closes this row's open confirmation and stays local. `stopPropagation` only hides it from document and
    // bubble listeners: the in-context world overlay's window CAPTURE listener (`useWorldContext`) runs first, so the
    // row carries `data-escape-local` while the confirmation is open and that listener skips it.
    if (event.key === "Escape" && confirmId === pattern.id) {
      event.stopPropagation();
      pendingFocus.current = { row: pattern.id };
      setConfirmId(null);
      return;
    }
    // Keys from a button or input inside the row belong to that control.
    if (event.target !== event.currentTarget) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(index, event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter") {
      if (!disabled) onLoad(patternToBrush(pattern));
    } else if (event.key === "Delete") {
      event.preventDefault();
      setEditingId(null);
      setActionError(null);
      setConfirmId(pattern.id);
    }
  };

  const onNameKey = (event: KeyboardEvent<HTMLInputElement>, commit: () => void) => {
    // Always local: the map tools listen on document and would see typed letters as shortcuts.
    event.stopPropagation();
    if (event.key === "Enter") { event.preventDefault(); commit(); }
    else if (event.key === "Escape") { event.preventDefault(); cancelName(); }
  };

  const alert = actionError ?? listError;
  const blocker = saveBlocker(brush, family, tilesetFiles, listLoading);
  const activeIndex = patterns === null ? 0 : Math.min(focusIndex, patterns.length - 1);
  const draftInput = (commit: () => void) => (
    <input
      className="pattern-panel__input"
      aria-label="Pattern name"
      value={nameDraft}
      autoFocus
      onChange={(event) => { setNameDraft(event.target.value); setActionError(null); }}
      onKeyDown={(event) => onNameKey(event, commit)}
    />
  );

  return (
    <section className="pattern-panel" aria-label="Patterns">
      <h3 className="pattern-panel__heading">Patterns</h3>
      {/* A failed load is not something the user just did, so it is announced politely by a live region with no role (the editor already has its own alerts and statuses, and tests find those by role); a failed save, rename or delete is an alert. */}
      {alert !== null ? <p className="pattern-panel__error" role={actionError !== null ? "alert" : undefined} aria-live={actionError !== null ? undefined : "polite"}>{alert}</p> : null}
      {patterns === null ? (
        listError === null ? <p className="pattern-panel__hint">Loading patterns…</p> : null
      ) : patterns.length === 0 ? (
        <p className="pattern-panel__hint">No saved patterns yet.</p>
      ) : (
        <ul className="pattern-panel__list" aria-label="Saved patterns">
          {patterns.map((pattern, index) => {
            const reason = incompatibility(pattern, family, tilesetFiles, split);
            const disabled = reason !== null;
            const stop = (event: { stopPropagation(): void }) => event.stopPropagation();
            return (
              <li
                key={pattern.id}
                ref={(element) => { if (element !== null) rowRefs.current.set(pattern.id, element); else rowRefs.current.delete(pattern.id); }}
                aria-disabled={disabled ? "true" : undefined}
                data-escape-local={confirmId === pattern.id ? "true" : undefined}
                tabIndex={index === activeIndex ? 0 : -1}
                className={`pattern-panel__row${disabled ? " pattern-panel__row--disabled" : ""}`}
                onFocus={(event) => { if (event.target === event.currentTarget) setFocusIndex(index); }}
                onKeyDown={(event) => onRowKey(event, index, pattern, disabled)}
                onClick={(event) => { if (!(event.target instanceof Element && event.target.closest("button, input")) && !disabled) onLoad(patternToBrush(pattern)); }}
              >
                {editingId === pattern.id ? draftInput(() => void commitRename(pattern)) : (
                  <>
                    <span className="pattern-panel__name">{pattern.name}</span>
                    <span className="pattern-panel__size">{pattern.width}x{pattern.height}</span>
                    {reason !== null ? <span className="pattern-panel__reason">{reason}</span> : null}
                    <button type="button" className="pattern-panel__action" disabled={busy} onClick={(event) => { stop(event); beginRename(pattern); }}>
                      Rename {pattern.name}
                    </button>
                    <button type="button" className="pattern-panel__action" disabled={busy} onClick={(event) => { stop(event); setEditingId(null); setActionError(null); setConfirmId(pattern.id); }}>
                      Delete {pattern.name}
                    </button>
                    {confirmId === pattern.id ? (
                      <span className="pattern-panel__confirm">
                        <span className="pattern-panel__confirm-text">Delete pattern "{pattern.name}"?</span>
                        <button type="button" className="pattern-panel__action" onClick={(event) => { stop(event); void confirmDelete(pattern); }}>
                          Confirm delete
                        </button>
                        <button type="button" className="pattern-panel__action" onClick={(event) => { stop(event); pendingFocus.current = { row: pattern.id }; setConfirmId(null); }}>
                          Cancel delete
                        </button>
                      </span>
                    ) : null}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="pattern-panel__save">
        <button type="button" ref={saveButtonRef} className="pattern-panel__save-button" disabled={blocker !== null} onClick={beginSave}>
          Save as pattern
        </button>
        {blocker !== null ? <p className="pattern-panel__hint">{blocker}</p> : null}
        {savingOpen ? (
          <div className="pattern-panel__save-form">
            {draftInput(() => void commitSave())}
            <button type="button" className="pattern-panel__action" disabled={busy} onClick={() => void commitSave()}>Save</button>
            <button type="button" className="pattern-panel__action" onClick={cancelName}>Cancel</button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
