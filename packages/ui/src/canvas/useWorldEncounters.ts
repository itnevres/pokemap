import { useEffect, useRef, useState } from "react";
import type { EncounterEntry } from "./worldSurfaceAdapter.js";

export const FAILED_ENCOUNTERS: EncounterEntry = { summaries: [], methodTint: null };

export interface UseWorldEncountersResult {
  encounterCache: ReadonlyMap<string, EncounterEntry | null>;
  encounterVersion: number;
  failedCount: number;
}

/**
 * Encounters per visible map, at most once ever (not keyed on cacheKey). The placeholder (null) is written
 * synchronously so an effect re-run never refetches. A failure is counted (disclosed, not silently "no
 * encounters") and stored as loaded-empty so the map never retries in a loop.
 */
export function useWorldEncounters(visible: readonly { map: string }[], adapter: { fetchEncounters(map: string): Promise<EncounterEntry> }): UseWorldEncountersResult {
  const encounterCache = useRef(new Map<string, EncounterEntry | null>());
  const [encounterVersion, setEncounterVersion] = useState(0);
  const [failedCount, setFailedCount] = useState(0);
  useEffect(() => {
    for (const p of visible) {
      if (encounterCache.current.has(p.map)) continue;
      encounterCache.current.set(p.map, null);
      adapter.fetchEncounters(p.map).then(
        (entry) => {
          encounterCache.current.set(p.map, entry);
          setEncounterVersion((v) => v + 1);
        },
        () => {
          encounterCache.current.set(p.map, FAILED_ENCOUNTERS);
          setFailedCount((n) => n + 1);
          setEncounterVersion((v) => v + 1);
        },
      );
    }
  }, [visible, adapter]);
  return { encounterCache: encounterCache.current, encounterVersion, failedCount };
}
