import { useEffect, useRef, useState } from "react";
import type { StrokeSession } from "../shared/useStrokeChain.js";
import type { MapTool } from "./mapSurfaceAdapter.js";
import type { terrainSlots } from "./terrain.js";

type Terrain = ReturnType<typeof terrainSlots>["terrain"];

/**
 * The "Terrain painted over N event(s)" notice. `track` wraps a stroke's session: each body that applies is replayed
 * on a local copy of the grid (the staged grid lags behind the pointer), and the notice appears once the stroke has
 * ended. It goes away on the next stroke, a map switch (`clear`), any undo (`canRedo` turns true) and any event change,
 * since after another edit its Undo would no longer remove the terrain.
 */
export function useTerrainNotice(mapName: string, blocks: unknown, terrain: Terrain | undefined, canRedo: boolean) {
  const [notice, setNotice] = useState<{ map: string; names: string[]; events: string } | null>(null);
  const latest = useRef(0);
  // Terrain strokes only: another tool's stroke must not leave `carried` behind.
  const latestTerrain = useRef(0);
  // The grid left by strokes that are still in flight, for a stroke started before the staged grid caught up.
  const carried = useRef<{ map: string; grid: unknown } | null>(null);
  const events = notice ? JSON.stringify(terrain?.eventData) : null;
  const redoWas = useRef(canRedo);
  useEffect(() => {
    if (canRedo && !redoWas.current) setNotice(null);
    redoWas.current = canRedo;
  }, [canRedo]);
  useEffect(() => { if (notice && notice.events !== events) setNotice(null); }, [notice, events]);
  const clear = () => { latest.current++; setNotice(null); };
  const track = <Body,>(session: StrokeSession<Body>, tool: MapTool): StrokeSession<Body> => {
    clear();
    if (tool.kind !== "terrain" || !terrain) return session;
    const stroke = latest.current;
    const mine = ++latestTerrain.current;
    const changed = new Map<string, { x: number; y: number }>();
    let grid = blocks;
    return {
      beginStroke: async () => {
        await session.beginStroke();
        if (carried.current?.map === mapName) grid = carried.current.grid;
      },
      applyPaint: async (body) => {
        await session.applyPaint(body);
        const result = terrain.apply(grid, tool, body)!;
        grid = result.blocks;
        carried.current = { map: mapName, grid };
        for (const cell of result.changed) changed.set(`${cell.x},${cell.y}`, cell);
      },
      endStroke: async () => {
        try {
          await session.endStroke();
          if (stroke !== latest.current) return;
          const names = terrain.eventNames([...changed.values()]);
          if (names.length > 0) setNotice({ map: mapName, names, events: JSON.stringify(terrain.eventData) });
        } finally {
          if (mine === latestTerrain.current) carried.current = null;
        }
      },
    };
  };
  return { notice: notice?.map === mapName && notice.events === events ? notice.names : null, track, clear };
}
