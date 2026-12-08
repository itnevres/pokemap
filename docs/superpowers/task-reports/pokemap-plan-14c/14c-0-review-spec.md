1. **major — `packages/ui/src/canvas/WorldSurface.tsx:321`, `:484`, `:719`:** Extraction is incomplete. Specified seams still contain inline encounter border derivation (`sideByMap`/`borderEntries`), warp connection-line derivation, and lens/spotlight rendering. Lens controls and legend also remain at `:763` and `:772`.

2. **minor — `packages/ui/src/canvas/WorldSurface.tsx:14`, `:50`, `:471`:** Unused symbols remain: `useLensOverlayEntries`, `EncounterEntry`, `SurfaceWarp`, and destructured `warpEpoch`.

VERDICT: changes needed