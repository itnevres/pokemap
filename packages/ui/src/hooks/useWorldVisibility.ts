import { useCallback, useEffect, useState } from "react";
import type { MapVisibilityInfo } from "../world/visibility.js";
import { errorMessage } from "@pokemap/core/errorMessage";

export interface UseWorldVisibilityResult {
  /** Every map with a real placement, keyed by name. A name absent here
   *  has NO placement at all -- see visibility.ts's own isDrawnByDefault
   *  and the sidebar grey-out (a later task) for how the two cases combine
   *  into one "greyed" state. Null while loading or disabled. */
  placed: Map<string, MapVisibilityInfo> | null;
  error: string | null;
  /** Refetches /api/world in place (keeps `placed` until the new answer lands). No-op while disabled. */
  refresh(): void;
}

/**
 * Feeds the sidebar's World-mode grey-out (dungeon-mode-and-warp-tools
 * spec §3.3) -- independent of WorldCanvas's own /api/world fetch by
 * design, the same "each component fetches what it needs, the server
 * caches the expensive part" split SpeciesSpotlight's own /api/species
 * fetch already established. `enabled` gates the fetch so Map mode never
 * pays for 1,209 placements it has no use for.
 */
export function useWorldVisibility(enabled: boolean): UseWorldVisibilityResult {
  const [placed, setPlaced] = useState<Map<string, MapVisibilityInfo> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gen, setGen] = useState(0);
  const refresh = useCallback(() => setGen((g) => g + 1), []);

  useEffect(() => {
    if (!enabled) {
      setPlaced(null);
      setError(null);
      return;
    }
    let cancelled = false;
    fetch("/api/world")
      .then((r) => {
        if (!r.ok) throw new Error(`GET /api/world -> ${r.status}`);
        return r.json() as Promise<{ placements: Record<string, { mapType: string; manual: boolean }> }>;
      })
      .then((d) => {
        if (cancelled) return;
        const out = new Map<string, MapVisibilityInfo>();
        for (const [name, p] of Object.entries(d.placements)) out.set(name, { mapType: p.mapType, manual: p.manual });
        setPlaced(out);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(errorMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, gen]);

  return { placed, error, refresh };
}
