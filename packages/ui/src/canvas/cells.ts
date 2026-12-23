import { screenToSource, type Point, type View } from "./view.js";

export interface CellGeometry extends View {
  originX: number;
  originY: number;
  cellPx: number;
}

export interface CellRect { x0: number; y0: number; x1: number; y1: number }

export function clampedRect(a: Point, b: Point, width: number, height: number): CellRect {
  const ax = Math.max(0, Math.min(width - 1, a.x));
  const ay = Math.max(0, Math.min(height - 1, a.y));
  const bx = Math.max(0, Math.min(width - 1, b.x));
  const by = Math.max(0, Math.min(height - 1, b.y));
  return { x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) };
}

export function captureRectStamp<B, C>(blocks: readonly B[], width: number, height: number, rect: CellRect,
  pick: (block: B) => C): { width: number; height: number; cells: C[] } | null {
  const { x0, y0, x1, y1 } = rect;
  if (![x0, y0, x1, y1].every(Number.isInteger) || x0 < 0 || y0 < 0 || x1 >= width || y1 >= height || x0 > x1 || y0 > y1) return null;
  const cells: C[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const block = blocks[y * width + x];
      if (block === undefined) return null;
      cells.push(pick(block));
    }
  }
  return { width: x1 - x0 + 1, height: y1 - y0 + 1, cells };
}

export function clipFootprint(cell: Point, size: { width: number; height: number }, width: number, height: number): { x: number; y: number; w: number; h: number } | null {
  if (!Number.isFinite(cell.x) || !Number.isFinite(cell.y) || cell.x < 0 || cell.y < 0 || cell.x >= width || cell.y >= height) return null;
  return { x: cell.x, y: cell.y, w: Math.min(size.width, width - cell.x), h: Math.min(size.height, height - cell.y) };
}

export function footprintTargets(cell: Point, size: { width: number; height: number }, width: number, height: number): Point[] {
  const rect = clipFootprint(cell, size, width, height);
  const targets: Point[] = [];
  if (!rect) return targets;
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) targets.push({ x, y });
  }
  return targets;
}

/** The in-map integer cells, without duplicates, in row order so equal sets compare equal. */
export function sparseCells(cells: readonly Point[], width: number, height: number): Point[] {
  const indices = new Set<number>();
  for (const { x, y } of cells) {
    if (Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height) indices.add(y * width + x);
  }
  return [...indices].sort((a, b) => a - b).map((i) => ({ x: i % width, y: Math.floor(i / width) }));
}

/** Unbounded: rect/shift end cells may overshoot the map; the server skips out-of-range targets. */
export function rawCell(point: Point, geometry: CellGeometry): Point {
  const source = screenToSource(point, geometry);
  return {
    x: Math.floor((source.x - geometry.originX) / geometry.cellPx),
    y: Math.floor((source.y - geometry.originY) / geometry.cellPx),
  };
}

/** Single-cell paint and sign picks must do nothing on a click outside the map, never clamp to its edge. */
export function boundedCell(point: Point, geometry: CellGeometry, width: number, height: number): Point | null {
  const cell = rawCell(point, geometry);
  // NaN (zero zoom at the pan origin) slips past every comparison, so reject non-finite cells too.
  if (!Number.isFinite(cell.x) || !Number.isFinite(cell.y)) return null;
  return cell.x < 0 || cell.y < 0 || cell.x >= width || cell.y >= height ? null : cell;
}

export function cellRect(
  canvasClientRect: Pick<DOMRect, "left" | "top" | "width" | "height">,
  canvasWidth: number,
  canvasHeight: number,
  cell: Point,
  { pan, zoom, originX, originY, cellPx }: CellGeometry,
): DOMRect {
  const scaleX = canvasClientRect.width / canvasWidth;
  const scaleY = canvasClientRect.height / canvasHeight;
  return new DOMRect(
    canvasClientRect.left + (pan.x + (originX + cell.x * cellPx) * zoom) * scaleX,
    canvasClientRect.top + (pan.y + (originY + cell.y * cellPx) * zoom) * scaleY,
    cellPx * zoom * scaleX,
    cellPx * zoom * scaleY,
  );
}
