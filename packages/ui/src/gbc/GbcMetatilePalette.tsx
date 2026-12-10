import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { GbcStamp } from "@pokemap/core/gbc/edit/paint";
import type { GbcTimeOfDay } from "./time.js";
import { useFollowHover } from "../shared/useFollowHover.js";
import { useTilesetVersion } from "../shared/tilesetVersion.js";
import { chunkRows, pickFold } from "../shared/paletteFold.js";
import { useUniformRows, type ThumbSignature } from "../shared/useUniformRows.js";
import { PaletteFrame, PaletteSelection } from "../shared/PaletteFrame.js";
import { FoldedGrid } from "../shared/FoldedGrid.js";
import { hex } from "../shared/format.js";

export interface GbcMetatilePaletteProps {
  mapName: string;
  time: GbcTimeOfDay;
  tilesetName: string;
  metatileCount: number;
  /** The hovered block's metatile id (`GbcMapCanvas`'s own `hoveredMetatile`
   *  callback) -- `null` when nothing is hovered. Purely a visual echo, same
   *  controlled-prop shape as GBA's `MetatilePalette.selected`: this
   *  component never writes anything back. */
  highlightId?: number | null;
  /** Plan 7 Task 5: click (or Enter/Space) picks a cell as a 1x1 stamp. Absent: cells stay inert, as in 6b.
   *  Plan 14A Task 14A-5: dragging from one cell to another picks the rectangle between them as a
   *  `{ metatileId }` stamp grid (row-major), as GBA's palette does. */
  onSelect?: (stamp: GbcStamp) => void;
  /** The picked metatile id. Visually distinct from the hover `highlightId`: the picked cell gets
   *  `--picked` (accent border) while the hover keeps its legacy `--selected` class, which existing tests pin. */
  selected?: number | null;
  /** Plan 14A Task 14A-5: the whole picked stamp. When given, every cell it covers is `--picked` and the
   *  Selection figure shows the grid; `selected` is then ignored. Absent: `selected` alone, as before. */
  selectedStamp?: GbcStamp | null;
  /** Test seam for the fold's uniform-row check (Plan 9F); production uses the canvas pixel signature. */
  thumbSignature?: ThumbSignature;
  /** Plan 14.2 (N9): right-clicking a cell opens the block editor for that block. Absent: no
   *  `onContextMenu` handler at all, so the browser's own menu is untouched. */
  onEditBlock?: (id: number) => void;
}

/**
 * A grid of every metatile in the open map's tileset (Plan 6b Task
 * 4) -- `/api/metatile/:map/:id.png?time=` thumbnails at 32px, one per id
 * `0..metatileCount-1`. Like GBA's `MetatilePalette` it picks a stamp (click one cell, or drag a
 * rectangle; Plan 14A Task 14A-5) but has no primary/secondary split. It never writes anything
 * itself: it hands the shell a stamp, and highlights whichever id `GbcMapCanvas`'s hover already
 * resolved, scrolling it into view.
 *
 * Scrolling is gated on `highlightId` alone in the effect's own dependency
 * list -- React only re-runs an effect when a listed dependency's value
 * actually changes, so `scrollIntoView` fires once per real highlight
 * change, never on an unrelated re-render (e.g. the app's time-of-day
 * toggle) that leaves `highlightId` the same primitive value.
 *
 * Cells are real `<button type="button" aria-pressed>` (Plan 7 Task 5 fix round; they were `role="listitem"`
 * with a tabindex, an interactive element under a non-interactive role). `aria-current` marks the PICKED cell
 * only; the hover echo is visual (`--selected`) so assistive tech does not announce a transient pointer position
 * as "current". Disabled when there is no `onSelect` (read-only), which also takes them out of the Tab order.
 * Deliberately always shown, unlike GBA's strip, which only mounts for pencil/rect/bucket: browsing the tileset
 * while read-only predates editing (6b) and hiding it would regress that.
 *
 * Plan 9F: on the shared PaletteFrame, rows of 4 (Polished Map's METATILES_PER_ROW) folded into two columns, with the hex search.
 */
/** Polished Map's fixed sidebar width (`main-window.h` METATILES_PER_ROW): the view Crystal blocksets are authored for. */
const GBC_ROW = 4;

// Memoised like MapTree (Plan 9 follow-up O2); GbcMapEditing passes a stable onSelect.
export const GbcMetatilePalette = memo(function GbcMetatilePalette({ mapName, time, tilesetName, metatileCount, highlightId = null, onSelect, selected = null, selectedStamp, thumbSignature, onEditBlock }: GbcMetatilePaletteProps) {
  const cellRefs = useRef(new Map<number, HTMLButtonElement>());
  const [follow, setFollow] = useFollowHover();
  const [query, setQuery] = useState("");
  const [dragStart, setDragStart] = useState<number | null>(null);
  const tilesetVersion = useTilesetVersion();

  useEffect(() => {
    if (!follow || highlightId === null) return;
    cellRefs.current.get(highlightId)?.scrollIntoView({ block: "nearest" });
  }, [highlightId, follow]);

  const q = query.trim().toLowerCase();
  const searching = q !== "";
  const visible = useMemo(() => {
    const all = Array.from({ length: metatileCount }, (_, i) => i);
    return searching ? all.filter((id) => hex(id).toLowerCase().includes(q)) : all;
  }, [metatileCount, searching, q]);
  const rows = useMemo(() => chunkRows(visible, GBC_ROW), [visible]);
  const src = (id: number) => `/api/metatile/${encodeURIComponent(mapName)}/${id}.png?time=${time}${tilesetVersion > 0 ? `&tv=${tilesetVersion}` : ""}`;
  const { uniformRows, onThumbLoad, onThumbError } = useUniformRows(searching ? [] : rows, `${mapName}:${time}`, thumbSignature);
  const fold = searching ? rows.length : pickFold(rows.length, uniformRows);

  const stampIds = selectedStamp
    ? Array.from({ length: selectedStamp.width * selectedStamp.height }, (_, i) => selectedStamp.cells[i]?.metatileId ?? null)
    : selected === null ? [] : [selected];
  const stampWidth = selectedStamp ? selectedStamp.width : stampIds.length;
  const pickedIds = new Set(stampIds.filter((id): id is number => id !== null));

  // As GBA's palette (Plan 9F final review): a drag whose ends sit in different newspaper columns would select the
  // logical rectangle between them, a shape the user cannot see as one; it selects nothing.
  const sameColumn = (a: number, b: number) =>
    (Math.floor(visible.indexOf(a) / GBC_ROW) < fold) === (Math.floor(visible.indexOf(b) / GBC_ROW) < fold);

  // The rectangle is derived from each cell's INDEX in the rendered `visible` list (its on-screen position), not its id,
  // so a search filter selects what is shown. Every index in the rectangle exists unless the last row is short: those
  // holes are skipped, as `paintCells` skips a missing stamp cell.
  const selectRect = (startId: number, endId: number) => {
    const a = visible.indexOf(startId);
    const b = visible.indexOf(endId);
    if (a === -1 || b === -1) return;
    const x0 = Math.min(a % GBC_ROW, b % GBC_ROW), x1 = Math.max(a % GBC_ROW, b % GBC_ROW);
    const y0 = Math.min(Math.floor(a / GBC_ROW), Math.floor(b / GBC_ROW)), y1 = Math.max(Math.floor(a / GBC_ROW), Math.floor(b / GBC_ROW));
    const width = x1 - x0 + 1, height = y1 - y0 + 1;
    const cells: GbcStamp["cells"] = [];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const id = visible[y * GBC_ROW + x];
        if (id !== undefined) cells[(y - y0) * width + (x - x0)] = { metatileId: id };
      }
    }
    onSelect?.({ width, height, cells });
  };

  // One handler for all cells (the id rides on `data-id`), not 500+ closures rebuilt on every hover re-render.
  const pick = (e: React.MouseEvent<HTMLButtonElement>) => {
    onSelect?.({ width: 1, height: 1, cells: [{ metatileId: Number(e.currentTarget.dataset.id) }] });
  };

  return (
    <PaletteFrame
      className="gbc-metatile-palette"
      caption={<span className="gbc-metatile-palette__header">{tilesetName} · {metatileCount} metatiles</span>}
      selection={<PaletteSelection cells={stampIds} width={stampWidth} src={src} cellPx={32} />}
      query={query}
      onQuery={setQuery}
      follow={follow}
      onFollow={setFollow}
    >
      <FoldedGrid
        rows={rows}
        fold={fold}
        columns={GBC_ROW}
        cellPx={32}
        className="gbc-metatile-palette__grid"
        groupLabel="Metatiles"
        renderCell={(id) => {
          const hovered = id === highlightId;
          const picked = pickedIds.has(id);
          return (
            <button
              key={id}
              type="button"
              data-id={id}
              ref={(el) => {
                if (el) cellRefs.current.set(id, el);
                else cellRefs.current.delete(id);
              }}
              className={`gbc-metatile-palette__cell${hovered ? " gbc-metatile-palette__cell--selected" : ""}${picked ? " gbc-metatile-palette__cell--picked" : ""}`}
              aria-label={`metatile ${hex(id)}`}
              aria-pressed={picked}
              aria-current={picked && pickedIds.size === 1 ? "true" : undefined}
              disabled={!onSelect}
              // As GBA's: a keyboard Enter/Space gives a lone `click` (one cell); a real cross-cell drag gives
              // mousedown + mouseup on two elements and no click; a same-cell press gives `click` only.
              // Only the primary button drags (a right press belongs to the contextmenu handler).
              onMouseDown={(event) => { if (event.button === 0) setDragStart(id); }}
              onMouseUp={(event) => {
                if (event.button !== 0) return;
                if (dragStart !== null && dragStart !== id && sameColumn(dragStart, id)) selectRect(dragStart, id);
                setDragStart(null);
              }}
              onClick={pick}
              onContextMenu={onEditBlock ? (event) => { event.preventDefault(); onEditBlock(id); } : undefined}
            >
              <img
                className="gbc-metatile-palette__thumb"
                src={src(id)}
                alt=""
                width={32}
                height={32}
                draggable={false}
                onLoad={(e) => onThumbLoad(id, e.currentTarget)}
                onError={() => onThumbError(id)}
              />
            </button>
          );
        }}
      />
    </PaletteFrame>
  );
});
