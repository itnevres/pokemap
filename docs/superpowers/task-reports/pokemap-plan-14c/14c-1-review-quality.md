# 14C-1 quality review: writeFilesAtomically folder creation

Scope: `git diff f566b4ba..HEAD` covering `packages/core/src/write/atomic.ts` and `packages/core/test/write/atomic.test.ts`, plus the mutation report `14c-1-mutations.md`. I read the code myself and did not run vitest or npm. I checked path behaviour with a node scratch script (`path.resolve`, `relative`, `dirname` on win32).

## Findings

### 1. (med) The folder walk can climb above root when root and entry differ only in case, and then create root and its ancestors
`atomic.ts:44` (guard) vs `atomic.ts:61-70` (walk).
The guard uses `relative()`, which ignores case on win32. The walk stops on `cursor !== resolvedRoot`, a case-sensitive string compare. `resolve` keeps the casing it is given, including the drive letter. Verified with node:
`walk(root="C:\Proj", entry="c:\proj\a\b\f")` visits `c:\proj\a\b`, `c:\proj\a`, `c:\proj`, `c:\`. It does not stop at root.
- If root exists, the only cost is extra `existsSync` calls on root and on folders above it.
- If root is missing (for example, a project folder that was deleted or renamed while open), `c:\proj` and any missing ancestor go into `wanted` and get created. That breaks the documented rule at `atomic.ts:35` that root itself is never created, and it creates folders outside root. On success those folders stay.
The same split applies to any other spelling difference that `relative` tolerates and `===` does not.
Fix: derive the folders from the guard's own result. Take `rel.split(sep)` minus its last segment, then `join(resolvedRoot, ...prefix)` for each prefix. This never goes above root, uses root's spelling, and reuses the guard computation. Add a test where root is missing, and a win32-only test with mixed case.

### 2. (med) A custom `io` without the folder methods silently falls back to the real disk
`atomic.ts:18-19, 55-56`.
`mkdirSync` and `rmdirSync` are optional, and the fallback is the real `node:fs`. An `AtomicIo` that virtualises or redirects the file system will still create and remove real folders, and it does so based on its own `existsSync` answers. A logging or instrumenting `io` also misses these calls without any sign of it. Examples are `gbaTrainerBuild.test.ts:226` `loggingIo`, `gbcTrainerBuild.test.ts:205`, `blockEdit/save.test.ts:430`, and `gbc/write/save.test.ts:87,117`. Every current `io` wraps real fs, so nothing breaks today. But this half-injected seam is the kind of mistake a reviewer would not catch.
Commit 733804e4 is titled "non-optional folder io fallbacks", yet the interface members are still optional.
Fix: make both members required, add them to the existing `io` literals, which are few, and drop the `?? mkdirSync` fallbacks.

### 3. (low-med) The error tells the user to delete a folder that may hold someone else's files
`atomic.ts:147`.
`folder not removed: X (delete it)` is emitted when `rmdir` fails. The usual cause is ENOTEMPTY, meaning the folder now holds a foreign file. The test at `atomic.test.ts:367-391` builds exactly that case. Telling the user to "delete it" invites deleting another program's file. The `(delete it)` advice is correct for temp files, which this call owns, but not for folders.
Fix: use wording such as `folder not removed: X (remove it if empty)`, or no advice. Optionally include the error code.

### 4. (low) `rmdir` ENOENT is reported as a failure
`atomic.ts:144-148`.
Temp cleanup treats ENOENT as already clean (`atomic.ts:138`), but folder rollback reports every error. If the folder is already gone, the message still says "folder not removed", which is false. Treat ENOENT the same way temps do.

### 5. (low) An error in the folder walk carries no operation context
`atomic.ts:54, 61-71`.
`operation` is still `""` while the walk calls `io.existsSync`, so a throw there produces a bare message with no "Failed to ..." prefix and no path. Mutant M6 was killed only because of this missing path (`atomic.test.ts:144-154` asserts `files[0].path`), not because root was created. Set `operation = \`Failed to check folder ${cursor}\`` before the call. Real `fs.existsSync` never throws, so this only matters for injected `io`.

### 6. (low) The `depth` helper is defined twice, and the rollback sort is redundant
`atomic.ts:72` and `atomic.ts:142`.
The same closure is written twice, and the second one shadows the first. `created` is already filled shallowest first, so the rollback can use `[...created].reverse()` and skip the sort. If the sort stays, hoist one module-level helper. Note that `split(sep).length` gives 2 for both `C:\` and `C:\a`. That does not matter today because root and anything above it are excluded, but it would matter if finding 1 were left partly fixed.

### 7. (low) Junctions and symlinks inside root can redirect folder creation outside root
`atomic.ts:43-48, 63-82`.
The guard is purely lexical. If `root\link` is a junction to `D:\elsewhere`, folders for `root\link\x\f` are created under `D:\elsewhere`. File writes already had this gap, so it is not new, but this change widens it to `mkdir`. A dangling link inside root makes `existsSync` return false and `mkdir` throw EEXIST. The EEXIST is tolerated, then the temp write fails, so nothing is damaged. Record this as a known limit in the doc comment, or check `realpath` of the deepest existing ancestor against `realpath(root)`.

### 8. (low) An entry that is also an ancestor of another entry gives a confusing error
`atomic.ts:63-71, 102-105`.
With entries `root\a` (file) and `root\a\b` (file), the walk creates folder `a`. The check step then calls `readFileSync` on a folder and fails with `Failed to check ...\a: EISDIR`. Rollback is correct: `a` is removed because it is empty once temps are cleaned. Only the message is unclear. This is acceptable if the planner can never produce such a plan. Otherwise reject it in the guard with a clear message.

### 9. (low) Test gaps and test quality
- No test for a missing root. Root never being created, the invariant in finding 1, is not pinned directly. See M6 above.
- `atomic.test.ts:453-458` ("path component is a file") uses `.toThrow()` with no message check, and does not assert that no folders were left. It passes for any throw.
- `atomic.test.ts:427-442`: the `planFingerprint` pin sits inside the "folder creation" describe block. Move it to its own describe. It also mirrors the implementation step by step, so it guards the format only, not correctness. That is fine as a format pin.
- `atomic.test.ts:458-459`: blank line missing between `it` blocks.
- Cleanliness is fine. Every test works under the `mkdtempSync` dir, and `afterEach` removes it with `rmSync(recursive, force)`. The outside-root test refuses before any IO, so nothing is created outside. The race test removes its folder only inside `dir`. I see no timing dependence and no flakiness.

## Mutation evidence
I checked the report against the code. M1 to M5 and M7 (after the follow-up) are killed by the tests named, and those tests do assert on the logic involved. M6 is killed only through the missing path in the message (see finding 5), so "root never created" has no direct guard. No other mutation was run, since running tests was out of scope for this pass.

## Checked and fine
- Order of folder creation: a parent always has fewer segments than its child, so the depth sort is a valid top-down order, and the Set removes shared parents.
- A failure partway through `mkdir` rolls back only folders this call created. The EEXIST race is not recorded as created.
- Rollback order: swapped files are restored or unlinked, then temps are removed, then folders are removed deepest first. `rmdirSync` cannot delete a non-empty folder, so foreign content is never removed.
- A drive root or UNC share as root ends the walk correctly when the case matches.
- ENOTDIR or ENOENT from a file in the path throws, and the file's bytes are untouched.

VERDICT: changes needed
