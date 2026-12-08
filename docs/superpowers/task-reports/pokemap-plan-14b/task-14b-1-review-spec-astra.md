SPEC: FINDINGS

1. **should-fix — `packages/core/test/terrain/browserSafe.test.ts:16–17,32–34`**: The import scanner misses dynamic imports and silently skips unresolved relative imports. Adding `import("node:fs")` inside a terrain function would leave this test passing. It therefore does not prove that no `node:` import is reachable. Use syntax-aware import discovery and fail on unresolved runtime dependencies.

Otherwise verified:

- **Masks and pictures:** Independently derived 16 + 16 + 8 + 2 + 4 + 1 = **47** by grouping orthogonal configurations and their permitted diagonals. They match `CANONICAL_MASKS`, literal A (`mask.test.ts:27`), and all 47 distinct, valid 3×3 pictures (`fixtures/shapes.txt:1`). The parser correctly maps `NW N NE / W # E / SW S SE` (`mask.test.ts:39`). Independent authorship of B cannot be established from the diff alone.
- **Fallback arithmetic:** All expectations and distance comments are correct (`resolve.test.ts:15–49`): `17→31 (6)`, `68→124 (6)`, `21→31 (2)`, `5→7 (1)`, `69→199 (2)`, `85→127 (3)`, `0→7 (9)`. Singleton-centre distances are 12 and 20. The additional 253 tie for mask 85 is correct.
- **Implementation/interfaces:** All 13 core masks and labels match the spec (`mask.ts:43–59`). Resolution implements the weights and lowest-mask tie rule; it is total for valid nonempty mapped sets (`resolve.ts:16–28`). Empty-set rejection does not violate T3, which requires 255. Types match the specified shape (`model.ts:4–32`).
- All seven required files and exports are present; no scope creep. Current source imports are browser-safe.

No tests, builds, or writes performed.