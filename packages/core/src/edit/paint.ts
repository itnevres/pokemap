export interface StampCell { metatileId?: number; collision?: number; elevation?: number; }
/** Row-major, `cells[y * width + x]`. A 1x1 stamp is the common pencil case;
 *  a larger one is a copied rectangle from the palette or another part of
 *  the map (the dropper's own "reads id, collision and elevation together"
 *  output is a 1x1 stamp with both fields present). Generic over the cell
 *  shape so the GBC family can reuse the algorithms with `{ metatileId }`
 *  cells; the default is GBA's `StampCell`. */
export interface Stamp<C = StampCell> { width: number; height: number; cells: C[]; }

export function readBlock<B extends object>(blocks: B[], gridWidth: number, gridHeight: number, x: number, y: number): B | undefined {
  if (x < 0 || y < 0 || x >= gridWidth || y >= gridHeight) return undefined;
  const block = blocks[y * gridWidth + x];
  return block ? { ...block } as B : undefined;
}

/**
 * Builds one output block by merging `cell` over `existing`, limited to
 * `keys`: each key takes `cell[key] ?? existing[key]`, so an omitted (or
 * null/undefined) stamp value preserves the target's own. Keys outside the
 * list are never copied from either side -- that is what keeps a GBC block
 * from gaining `collision`/`elevation` even when a stamp cell carries them.
 */
function mergeBlock<B extends object>(keys: readonly (keyof B)[], existing: B, cell?: Partial<B>): B {
  // Built from the key list alone, never spread from `existing`: that is
  // what drops a foreign field (e.g. `collision` on a GBC block) rather
  // than copying it through.
  const out: Partial<Record<keyof B, unknown>> = {};
  for (const key of keys) out[key] = cell?.[key] ?? existing[key];
  return out as unknown as B;
}

/**
 * Paints `stamp`, tiled, across every cell in `targets` that falls inside
 * the grid -- an out-of-bounds target is silently skipped (a drag that
 * crosses the map edge should not throw mid-stroke). Tiling is anchored at
 * `(originX, originY)` -- the drag's own start point, or a rect's own
 * corner -- not at the grid's (0,0), so a stamp painted starting mid-grid
 * still begins its own pattern at its first painted cell.
 *
 * Generic over the block shape `B`. A stamp cell missing a field preserves
 * whatever the TARGET block already had there: an ordinary metatile paint
 * never disturbs collision/elevation painted separately, and the symmetric
 * case (a stamp cell missing `metatileId`, Task 12's collision/elevation
 * tool) preserves the target's existing id. Only keys the target block
 * already has can ever appear in the result -- a GBC block never gains
 * `collision`/`elevation` even if the stamp cell carries them.
 *
 * `keys` narrows every output block to exactly that key list, painted or
 * not (so foreign fields on input blocks are dropped); omitted, untouched
 * blocks are copied with their own keys and painted blocks use the existing
 * block's own keys.
 *
 * Never mutates its input -- returns a fresh array every call, copying
 * every untouched block too (not just the painted ones), so a caller
 * holding onto the original `blocks` reference (e.g. EditSession.blocks
 * before a command applies) never sees it change out from under it.
 */
export function paintCells<B extends { metatileId: number }>(
  blocks: B[], gridWidth: number, gridHeight: number,
  targets: { x: number; y: number }[], stamp: Stamp<Partial<NoInfer<B>>>, originX: number, originY: number,
  keys?: readonly (keyof B)[],
): B[] {
  const out: B[] = blocks.map((b) => keys ? mergeBlock(keys, b) : { ...b } as B);
  for (const t of targets) {
    if (t.x < 0 || t.y < 0 || t.x >= gridWidth || t.y >= gridHeight) continue;
    const sx = ((t.x - originX) % stamp.width + stamp.width) % stamp.width;
    const sy = ((t.y - originY) % stamp.height + stamp.height) % stamp.height;
    const cell = stamp.cells[sy * stamp.width + sx];
    if (!cell) continue;
    const index = t.y * gridWidth + t.x;
    const existing = out[index];
    if (!existing) continue;
    out[index] = mergeBlock(keys ?? (Object.keys(existing) as (keyof B)[]), existing, cell);
  }
  return out;
}

/**
 * 4-connected flood fill from `(x,y)`, bounded by the grid edge, replacing
 * every metatile-id-connected cell with `replacement`. Iterative (an
 * explicit stack array, not a recursive call) -- some real layouts are
 * 60x80+, and a recursive fill would blow the call stack on one.
 *
 * Generic over the block shape `B`, with the same merge rule as
 * `paintCells`: each replacement field the block already has takes
 * `replacement[key] ?? existing[key]`, and `keys` (when given) narrows
 * every output block to exactly that list. An out-of-grid start returns an
 * equal fresh array, and the input is never mutated.
 */
export function floodFill<B extends { metatileId: number }>(
  blocks: B[], gridWidth: number, gridHeight: number, x: number, y: number,
  replacement: Partial<NoInfer<B>>, keys?: readonly (keyof B)[],
): B[] {
  const copyAll = (): B[] => keys ? blocks.map((b) => mergeBlock(keys, b)) : blocks.map((b) => ({ ...b } as B));
  const start = readBlock(blocks, gridWidth, gridHeight, x, y);
  if (!start) return copyAll();
  const targetId = start.metatileId;

  const out = copyAll();
  const visited = new Uint8Array(gridWidth * gridHeight);
  const stack: [number, number][] = [[x, y]];

  while (stack.length > 0) {
    const [cx, cy] = stack.pop()!;
    if (cx < 0 || cy < 0 || cx >= gridWidth || cy >= gridHeight) continue;
    const index = cy * gridWidth + cx;
    if (visited[index]) continue;
    const here = out[index];
    if (!here || here.metatileId !== targetId) continue;
    visited[index] = 1;
    out[index] = mergeBlock(keys ?? (Object.keys(here) as (keyof B)[]), here, replacement);
    stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
  }

  return out;
}

/**
 * Moves the whole `gridWidth x gridHeight` region by `(dx, dy)`, wrapping
 * at the edges -- Porymap's own "Shift Layout" semantics (a torus, not a
 * clip-and-fill). Only ever touches indices `0` through
 * `gridWidth*gridHeight - 1`; a trailing block beyond that (the 19-layout
 * shape binary.ts's own doc comment describes) is copied through
 * unchanged, never touched by the shift.
 *
 * Events are not part of this function's input at all -- "without moving
 * events" is automatically true because this only ever returns a `Block[]`
 * and the caller (Task 10's own event-aware wiring) never feeds this
 * function anything event-shaped to begin with.
 */
export function shiftGrid<B extends object>(blocks: B[], gridWidth: number, gridHeight: number, dx: number, dy: number): B[] {
  const out = blocks.map((b) => ({ ...b } as B));
  for (let y = 0; y < gridHeight; y++) {
    for (let x = 0; x < gridWidth; x++) {
      const srcX = ((x - dx) % gridWidth + gridWidth) % gridWidth;
      const srcY = ((y - dy) % gridHeight + gridHeight) % gridHeight;
      const src = blocks[srcY * gridWidth + srcX];
      if (src) out[y * gridWidth + x] = { ...src } as B;
    }
  }
  // Anything at or beyond gridWidth*gridHeight (a trailing block) is
  // already an exact copy from the initial `blocks.map` above and is
  // never touched by the loop, which only ever writes indices below it.
  return out;
}
