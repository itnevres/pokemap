import { Fragment, memo, useEffect, useMemo, useRef, useState } from "react";
import type { Split } from "@pokemap/core/model/types";
import type { Stamp, StampCell } from "@pokemap/core/edit/paint";
import { useFollowHover } from "../shared/useFollowHover.js";
import { useTilesetVersion } from "../shared/tilesetVersion.js";
import { chunkRows, pickFold } from "../shared/paletteFold.js";
import { useUniformRows, type ThumbSignature } from "../shared/useUniformRows.js";
import { PaletteFrame, PaletteSelection } from "../shared/PaletteFrame.js";
import { FoldedGrid } from "../shared/FoldedGrid.js";
import { hex } from "../shared/format.js";

export interface MetatilePaletteProps {
  layoutName: string;
  split: Split;
  primaryCount: number;
  secondaryCount: number;
  onSelect(stamp: Stamp): void;
  /** Purely visual echo of whatever the parent's own `currentStamp` holds
   *  (App.tsx) -- same controlled-prop shape CollisionPalette's own
   *  `selected` already uses. A cell is highlighted when its id appears
   *  among `selected.cells`' metatileIds; every real caller of `onSelect`
   *  (a single click, a drag-rect, or MapCanvas's dropper pick) always
   *  produces cells that carry a real metatileId, so this never needs to
   *  handle a collision-only cell (StampCell.metatileId can be omitted in
   *  general, per paint.ts's own doc comment, but never for a stamp that
   *  reaches this component). */
  selected?: Stamp | null;
  /** Plan 9 (R2): the metatile under the canvas cursor, marked like GBC's hover highlight */
  highlightId?: number | null;
  /** Overrides the rendered id set with a single contiguous `0..N-1` range
   *  -- ONLY meaningful for exercising the out-of-range gap between a
   *  tileset's REAL count and the split boundary (ids `primaryCount` up to
   *  `split.metatiles`), which the default (no `visibleCount`) never
   *  renders at all: a real palette shows exactly the metatiles that
   *  exist (`primaryCount` real primary ids, then `secondaryCount` real
   *  secondary ids starting at `split.metatiles`) -- there is nothing
   *  useful to browse in the unused split-only gap in normal use, and
   *  rendering it by default would mean a grid of hundreds of blank
   *  disabled cells on every real layout. `visibleCount` exists so a test
   *  (or a future "show me the raw split range" debug view) can force
   *  rendering into that gap on demand; production code never passes it. */
  visibleCount?: number;
  columns?: number;
  /** Test seam for the fold's uniform-row check (Plan 9F); production uses the canvas pixel signature. */
  thumbSignature?: ThumbSignature;
  /** Plan 14.2 (N9): right-clicking a cell opens the block editor for that metatile. Absent: no
   *  `onContextMenu` handler at all, so the browser's own menu is untouched. */
  onEditBlock?: (id: number) => void;
}

/**
 * Renders primary then secondary metatiles for the open layout's split,
 * with the boundary drawn as a visible divider naming the actual number
 * (split.metatiles) and the layout's own layout_version. An id past the
 * owning tileset's REAL count is struck through and not selectable -- the
 * Saffron_Temp situation (a split-legal, tileset-illegal id) becomes
 * visibly impossible to repeat, matching this project's own reason to
 * exist rather than just describing it.
 */
// Memoised like MapTree (Plan 9 follow-up O2): up to 1,024 cells, and every prop is stable across edit-session replies.
export const MetatilePalette = memo(function MetatilePalette({
  layoutName, split, primaryCount, secondaryCount, onSelect, selected, highlightId = null, visibleCount, columns = 8, thumbSignature, onEditBlock,
}: MetatilePaletteProps) {
  const [query, setQuery] = useState("");
  const [dragStart, setDragStart] = useState<number | null>(null);
  const cellRefs = useRef(new Map<number, HTMLButtonElement>());
  const [follow, setFollow] = useFollowHover();
  const tilesetVersion = useTilesetVersion();

  useEffect(() => {
    if (!follow || highlightId === null) return;
    cellRefs.current.get(highlightId)?.scrollIntoView({ block: "nearest" });
  }, [highlightId, follow]);

  const selectedIds = useMemo(
    () => new Set((selected?.cells ?? []).map((c) => c.metatileId).filter((id): id is number => id !== undefined)),
    [selected],
  );

  /** Default: exactly the ids that REALLY exist -- primary 0..primaryCount-1,
   *  then secondary split.metatiles..split.metatiles+secondaryCount-1 -- so
   *  a real layout (e.g. primaryCount=512, secondaryCount=100) renders 612
   *  cells, not `split.metatiles + secondaryCount` (up to 740) worth of
   *  mostly-empty, mostly-disabled space for a gap nobody needs to browse.
   *  `visibleCount`, when given, replaces this with a single raw `0..N-1`
   *  range instead (see its own doc comment on `MetatilePaletteProps`). */
  const ids = useMemo(() => {
    if (visibleCount !== undefined) return Array.from({ length: visibleCount }, (_, i) => i);
    const primary = Array.from({ length: primaryCount }, (_, i) => i);
    const secondary = Array.from({ length: secondaryCount }, (_, i) => split.metatiles + i);
    return [...primary, ...secondary];
  }, [visibleCount, primaryCount, secondaryCount, split.metatiles]);

  const isOutOfRange = (id: number): boolean =>
    id < split.metatiles ? id >= primaryCount : id >= split.metatiles + secondaryCount;

  const normalizedQuery = query.trim().toLowerCase();
  const visible = useMemo(() => normalizedQuery
    ? ids.filter((id) => hex(id).toLowerCase().includes(normalizedQuery))
    : ids, [ids, normalizedQuery]);

  const searching = normalizedQuery !== "";
  const rows = useMemo(() => chunkRows(visible, columns), [visible, columns]);
  const src = (id: number) => `/api/metatile/${encodeURIComponent(layoutName)}/${id}.png${tilesetVersion > 0 ? `?tv=${tilesetVersion}` : ""}`;
  const { uniformRows, onThumbLoad, onThumbError } = useUniformRows(searching ? [] : rows, layoutName, thumbSignature);
  // The primary/secondary boundary is a safe cut only when secondary starts a fresh row in the index order.
  const boundaryRow = visibleCount === undefined && secondaryCount > 0 && primaryCount % columns === 0 ? primaryCount / columns : undefined;
  const fold = searching ? rows.length : pickFold(rows.length, uniformRows, boundaryRow);
  // Plan 9F final review: a drag whose ends sit in different newspaper columns would select the logical rectangle
  // between them (up to ~80 rows the user cannot see as one shape); it selects nothing.
  const sameColumn = (a: number, b: number) =>
    (Math.floor(visible.indexOf(a) / columns) < fold) === (Math.floor(visible.indexOf(b) / columns) < fold);
  const selectionCells = selected ? Array.from({ length: selected.width * selected.height }, (_, i) => selected.cells[i]?.metatileId ?? null) : [];

  const selectSingle = (id: number) => {
    if (isOutOfRange(id)) return;
    onSelect({ width: 1, height: 1, cells: [{ metatileId: id }] });
  };

  /**
   * Review fix: this used to derive row/col straight from the raw
   * `metatileId` (`id % columns`, `Math.floor(id / columns)`), which is
   * only valid when the id space is a gapless 0..N-1 run. It never is --
   * `ids` jumps from `primaryCount-1` straight to `split.metatiles` (e.g.
   * 511 -> 640), and the same problem hits whenever a search filter is
   * active (the visible list becomes non-contiguous by value in general).
   * Confirmed live: dragging from id 511 to id 640 -- adjacent cells on
   * screen, one primary/secondary boundary apart -- produced a stamp
   * spanning ids 504-647 (144 cells), none of which the user could see or
   * intended to select.
   *
   * Fixed by deriving the drag rectangle from each cell's INDEX within the
   * currently rendered `visible` array (its actual on-screen grid
   * position), not from its raw id. Adjacent visual cells are adjacent
   * INDICES even when their raw ids jump, so a boundary-crossing drag now
   * naturally produces a small rect, and a drag under an active search
   * filter operates against what's actually on screen instead of the full
   * unfiltered id space. `visible[index]` can legitimately be missing (a
   * short trailing row) or out-of-range (still possible when `visibleCount`
   * forces the raw split-only gap into view) -- either is skipped rather
   * than producing a garbage cell, mirroring how `paintCells` (core/edit/
   * paint.ts) already tolerates a missing stamp cell by skipping it.
   */
  const selectRect = (startId: number, endId: number) => {
    const startIndex = visible.indexOf(startId);
    const endIndex = visible.indexOf(endId);
    if (startIndex === -1 || endIndex === -1) return; // stale endpoint (e.g. the filter changed mid-drag) -- nothing sane to select
    const startCol = startIndex % columns, startRow = Math.floor(startIndex / columns);
    const endCol = endIndex % columns, endRow = Math.floor(endIndex / columns);
    const x0 = Math.min(startCol, endCol), x1 = Math.max(startCol, endCol);
    const y0 = Math.min(startRow, endRow), y1 = Math.max(startRow, endRow);
    const width = x1 - x0 + 1, height = y1 - y0 + 1;
    const cells: StampCell[] = [];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const id = visible[y * columns + x];
        if (id === undefined || isOutOfRange(id)) continue;
        cells[(y - y0) * width + (x - x0)] = { metatileId: id };
      }
    }
    onSelect({ width, height, cells });
  };

  return (
    <PaletteFrame
      className="metatile-palette"
      selection={<PaletteSelection cells={selectionCells} width={selected?.width ?? 0} src={src} cellPx={16} />}
      query={query}
      onQuery={setQuery}
      follow={follow}
      onFollow={setFollow}
    >
      <FoldedGrid
        rows={rows}
        fold={fold}
        columns={columns}
        cellPx={16}
        className="metatile-palette__grid"
        renderCell={(id) => {
          const outOfRange = isOutOfRange(id);
          const atBoundary = id === split.metatiles;
          const isSelected = selectedIds.has(id);
          return (
            <Fragment key={id}>
              {atBoundary && (
                <div className="metatile-palette__boundary">
                  primary {split.metatiles} · secondary starts here · {split.version}
                </div>
              )}
              <button
                type="button"
                aria-label={`metatile ${hex(id)}`}
                aria-pressed={isSelected}
                className={`metatile-palette__cell${outOfRange ? " metatile-palette__cell--out-of-range" : ""}${isSelected ? " metatile-palette__cell--selected" : ""}${id === highlightId ? " metatile-palette__cell--hovered" : ""}`}
                disabled={outOfRange}
                ref={(el) => { if (el) cellRefs.current.set(id, el); else cellRefs.current.delete(id); }}
                // Split three ways, not two: `onMouseDown`/`onMouseUp` alone
                // detect a drag-rect (down on one cell, up on another) but
                // never fire for a keyboard Enter/Space activation -- a
                // focused <button> answers keyboard activation with a lone
                // `click` event, no preceding mousedown/mouseup at all. Real
                // browsers also never fire `click` when a mousedown/mouseup
                // pair lands on two different elements (an actual drag), so
                // `onClick`'s own `selectSingle` and `onMouseUp`'s
                // `selectRect` never both fire for the same gesture: a
                // same-cell mouse press+release reaches `onClick` only
                // (mouseup's own branch below is a no-op there), a genuine
                // cross-cell drag reaches `onMouseUp` only, and a keyboard
                // press reaches `onClick` only, having triggered no mouse
                // events at all.
                // Plan 14.2 (N9): only the primary button starts a drag selection -- a right press belongs
                // to the contextmenu handler below, and must leave the selection untouched.
                onMouseDown={(event) => { if (event.button === 0) setDragStart(id); }}
                onMouseUp={(event) => {
                  if (event.button !== 0) return;
                  if (dragStart !== null && dragStart !== id && sameColumn(dragStart, id)) selectRect(dragStart, id);
                  setDragStart(null);
                }}
                onClick={() => selectSingle(id)}
                onContextMenu={onEditBlock ? (event) => { event.preventDefault(); onEditBlock(id); } : undefined}
              >
                {/* draggable={false}: confirmed live -- an <img> is natively
                    draggable by default, so a real mouse-drag starting on
                    this thumb fired the browser's own dragstart/dragend
                    instead of a same-target mousedown -> different-target
                    mouseup pair, and onMouseUp's own selectRect above never
                    ran at all (jsdom's fireEvent.mouseDown/mouseUp in this
                    component's own test suite has no native drag concept,
                    so this was invisible there). This is the standard fix
                    for "an image inside a click/drag target shouldn't start
                    its own drag". */}
                <img className="metatile-palette__thumb" src={src(id)} alt="" width={16} height={16} draggable={false} onLoad={(e) => onThumbLoad(id, e.currentTarget)} onError={() => onThumbError(id)} />
              </button>
            </Fragment>
          );
        }}
      />
    </PaletteFrame>
  );
});
