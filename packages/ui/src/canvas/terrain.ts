import { applyTerrain } from "@pokemap/core/terrain/apply";
import type { TerrainBrush } from "@pokemap/core/terrain/model";
import type { Point } from "./view.js";
import type { MapTool } from "./mapSurfaceAdapter.js";

/** The canvas tool while a usable brush is in hand (Plan 14B-6). */
export interface TerrainTool { kind: "terrain"; brush: TerrainBrush; mode: "paint" | "erase" }

const isTerrainTool = (tool: MapTool): tool is TerrainTool => tool.kind === "terrain";

/** The terrain adapter slots both families share. `eventNames` takes paint cells; `eventData` is the raw event
 *  data, stable until an event changes: the ghost's outlines follow it. */
export function terrainSlots<B extends { metatileId: number }>(
  blocks: B[], width: number, height: number, eventNames: (cells: readonly Point[]) => string[], eventData: unknown,
) {
  return {
    ghostCells: (tool: MapTool, cell: Point) => {
      if (!isTerrainTool(tool)) return null;
      const { changed } = applyTerrain(blocks, width, height, tool.brush, tool.mode, [cell]);
      return { cells: changed, outlined: changed.filter((c) => eventNames([c]).length > 0) };
    },
    ghostDeps: [eventData],
    terrain: {
      eventNames,
      /** One queued body applied to `grid`, a copy the caller carries through a stroke. */
      apply: (grid: unknown, tool: MapTool, body: unknown) => isTerrainTool(tool) && (body as { tool: string }).tool === "terrain"
        ? applyTerrain(grid as B[], width, height, tool.brush, tool.mode, (body as { targets: Point[] }).targets)
        : null,
    },
  };
}
