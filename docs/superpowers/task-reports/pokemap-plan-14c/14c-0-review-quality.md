1. **major — `packages/ui/src/canvas/useWorldWarps.ts:33`**: `fetchWarps(..., world: unknown)` and the placements-only `world` stand-in erase the original relationship between `WorldSurfaceAdapter<P, C, W>` and `W`. Method parameter bivariance allows a narrower adapter through without proving that the supplied world satisfies its requirements. Preserve the shared generic world type and derive the adapter subset from the real interface.

2. **minor — `packages/ui/test/canvas/useWorldHooksPins.test.tsx:111`**: The method-lens update test passes a fresh `levelByMap: []` on every render. That recreates `levelColorByMap`, independently invalidating the downstream memo. Consequently, the test can pass even if `encounterVersion` stops invalidating the overlay. Hoist the empty array so the version is the only changing input.

3. **minor — `packages/ui/src/canvas/useWorldWarps.ts:12` and `packages/ui/src/canvas/useWorldEncounters.ts:7`**: Returning writable maps exposes hook-owned state without its corresponding version updates. A caller can mutate the cache while leaving memoized graphics stale. Expose `ReadonlyMap` to consumers. Neither ref is currently replaced, so returning `.current` itself is safe for identity.

4. **minor — `packages/ui/src/canvas/WorldSurface.tsx:14`, `:50`, `:471`**: The extraction leaves unused `useLensOverlayEntries`, `EncounterEntry`, `SurfaceWarp`, and the destructured `warpEpoch`. Remove these leftovers; the epoch can remain internal to the warp hook.

The mutation report explicitly discloses that literal M10 was not rerun and that its replacement is only a hook-level analogue; it does not establish that the original survivor is killed. No new effect-ordering or stale-closure regression was found. Tests were inspected, not executed; reported mutation results were not independently reproduced.

VERDICT: changes needed