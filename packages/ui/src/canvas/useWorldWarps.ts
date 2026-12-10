import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { errorMessage } from "@pokemap/core/errorMessage";
import { smallTilesAt, warpPoint } from "./worldView.js";
import type { WireConflict } from "@pokemap/core/world/conflictAcceptance";
import type { SurfacePlacement, SurfaceWarp, SurfaceWorld, WorldSurfaceAdapter } from "./worldSurfaceAdapter.js";
import type { View } from "./view.js";

export interface UseWorldWarpsResult {
  failedWarps: ReadonlyMap<string, string>;
  unresolvedWarp: string | null;
  setUnresolvedWarp: (map: string | null) => void;
  clearWarpErrors: () => void;
  warpVersion: number;
  warpCache: ReadonlyMap<string, readonly SurfaceWarp[] | null>;
  warpMarkerEntries: Array<{ key: string; sx: number; sy: number; warp: SurfaceWarp }>;
}

/**
 * The warp fetch seam: cache state, the tile-version invalidation block, the fetch effect,
 * the cleanup effect and the warp-marker memo.
 */
export function useWorldWarps<P extends SurfacePlacement, C extends WireConflict, W extends SurfaceWorld<P, C>>({
  adapter,
  world,
  visible,
  view,
  viewport,
  warpsOn,
  linesOn,
  mapFilter,
  tileVersions,
}: {
  adapter: Pick<WorldSurfaceAdapter<P, C, W>, "fetchWarps" | "nativePx" | "warpOffset">;
  world: W | null;
  visible: readonly P[];
  view: View;
  viewport: { w: number; h: number };
  warpsOn: boolean;
  linesOn: boolean;
  mapFilter: Set<string> | null;
  tileVersions?: Record<string, number>;
}): UseWorldWarpsResult {
  const [failedWarps, setFailedWarps] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [unresolvedWarp, setUnresolvedWarp] = useState<string | null>(null);
  const [warpVersion, setWarpVersion] = useState(0);
  const warpCache = useRef(new Map<string, readonly SurfaceWarp[] | null>());
  const warpRequests = useRef(new Map<string, object>());
  // Seeded at mount: a keyed remount with saved versions evicts nothing, while a map's first save (absent -> 1) does.
  const seenWarpTileVersions = useRef(new Map(Object.entries(tileVersions ?? {})));
  const [warpEpoch, setWarpEpoch] = useState(0);
  const clearWarpErrors = () => {
    setFailedWarps(new Map());
    setUnresolvedWarp(null);
  };
  useLayoutEffect(() => {
    let changed = false;
    for (const [name, version] of Object.entries(tileVersions ?? {})) {
      const seen = seenWarpTileVersions.current;
      if (seen.get(name) !== version) {
        warpCache.current.delete(name);
        warpRequests.current.delete(name);
        changed = true;
      }
      seen.set(name, version);
    }
    if (changed) {
      // Drop graphics before paint and refetch even when the view is stationary. Other maps keep their cache/token.
      setWarpVersion((v) => v + 1);
      setWarpEpoch((v) => v + 1);
    }
  }, [tileVersions]);
  // Sample current adapter/world only when the scope or view changes. Error renders, new adapter objects and a
  // warpVersion bump are not retry triggers: deleting a failed entry must never create a fetch/error render loop.
  const warpInputsRef = useRef({ adapter, world });
  useLayoutEffect(() => { warpInputsRef.current = { adapter, world }; });
  const warpNames = new Set<string>();
  if (warpsOn && !smallTilesAt(view.zoom, adapter.nativePx)) visible.forEach((p) => warpNames.add(p.map));
  if (mapFilter && linesOn) mapFilter.forEach((name) => {
    if (world?.placements.has(name)) warpNames.add(name);
  });
  const warpScope = JSON.stringify([...warpNames].sort());
  useEffect(() => {
    const current = warpInputsRef.current;
    if (!current.world || !current.adapter.fetchWarps) return;
    const names = JSON.parse(warpScope) as string[];
    for (const name of names) {
      if (warpCache.current.has(name)) continue;
      const request = {};
      warpCache.current.set(name, null);
      warpRequests.current.set(name, request);
      // Promise.resolve also routes a synchronous adapter failure into the same observable alert and retry policy.
      void Promise.resolve().then(() => {
        if (warpRequests.current.get(name) !== request) return null;
        return current.adapter.fetchWarps!(name, current.world!);
      }).then((warps) => {
        if (warpRequests.current.get(name) !== request || warps === null) return;
        warpRequests.current.delete(name);
        warpCache.current.set(name, warps);
        setFailedWarps((previous) => {
          if (!previous.has(name)) return previous;
          const next = new Map(previous);
          next.delete(name);
          return next;
        });
        setWarpVersion((v) => v + 1);
      }).catch((cause: unknown) => {
        if (warpRequests.current.get(name) !== request) return;
        warpRequests.current.delete(name);
        warpCache.current.delete(name);
        const message = errorMessage(cause);
        // Re-insert so the map's latest failure is last: the alert names the newest failure still failing.
        setFailedWarps((previous) => {
          const next = new Map(previous);
          next.delete(name);
          return next.set(name, message);
        });
      });
    }
  }, [warpScope, view, warpsOn, linesOn, mapFilter, viewport.w, viewport.h, warpEpoch]);
  useEffect(() => () => {
    for (const name of warpRequests.current.keys()) warpCache.current.delete(name);
    warpRequests.current.clear();
  }, []);
  const warpMarkerEntries = useMemo(() => {
    if (!warpsOn || smallTilesAt(view.zoom, adapter.nativePx)) return [];
    return visible.flatMap((p) => (warpCache.current.get(p.map) ?? []).map((warp, index) => {
      const point = warpPoint(p, warp.point, adapter.warpOffset ?? 1, view);
      return { key: `${p.map}:${index}`, sx: point.x, sy: point.y, warp };
    }));
  }, [warpsOn, visible, view, adapter.nativePx, adapter.warpOffset, warpVersion]);
  return {
    failedWarps,
    unresolvedWarp,
    setUnresolvedWarp,
    clearWarpErrors,
    warpVersion,
    warpCache: warpCache.current,
    warpMarkerEntries,
  };
}
