import { useCallback, useMemo } from "react";
import type { LensId } from "../components/LensPanel.js";
import { themedLevelColorMap } from "./worldColours.js";
import { useLensOverlayEntries } from "../shared/LensOverlay.js";
import type { Rect } from "../encounters/borderSide.js";
import type { EncounterEntry } from "./worldSurfaceAdapter.js";

export interface UseLensOverlaysResult {
  lensEntries: readonly { map: string; rect: Rect; color: string }[];
}

/**
 * Lens overlay inputs: the per-map tint rects fed to LensOverlay. `lens`/`spotlightHits` state stay in the
 * component (toolbar UI); this hook only derives what the lens overlay reads.
 */
export function useLensOverlays({
  lens,
  visible,
  rectByMap,
  levelByMap,
  emptyMapNames,
  encounterCache,
  encounterVersion,
}: {
  lens: LensId | null;
  visible: readonly { map: string }[];
  rectByMap: Map<string, Rect>;
  levelByMap: readonly { mapName?: string | null; averageLevel: number }[];
  emptyMapNames: ReadonlySet<string>;
  encounterCache: ReadonlyMap<string, EncounterEntry | null>;
  encounterVersion: number;
}): UseLensOverlaysResult {
  const levelColorByMap = useMemo(() => themedLevelColorMap(levelByMap), [levelByMap]);
  const methodTintFor = useCallback((map: string) => encounterCache.get(map)?.methodTint ?? null, [encounterCache]);
  const rectFor = useCallback((p: { map: string }) => rectByMap.get(p.map)!, [rectByMap]);
  const lensEntries = useLensOverlayEntries({
    lens,
    visible,
    rectFor,
    levelColorByMap,
    emptyMapNames,
    methodTintFor,
    encounterVersion,
  });
  return { lensEntries };
}
