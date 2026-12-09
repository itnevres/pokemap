# 14C-1 spec-compliance review

Scope: `git diff f566b4ba..HEAD` (packages/core/src/write/atomic.ts, packages/core/test/write/atomic.test.ts, 14c-1-mutations.md). Checked against plan Task 14C-1 and spec ruling C13. I read the code myself. I did not run vitest; the mutation table was checked by reasoning through each mutant against the tests.

## Requirement trace

| Requirement | Code | Test pin | Status |
|---|---|---|---|
| Outside-root guard before any IO and any mkdir | atomic.ts:43-48 runs before the try block and before makeDir/existsSync | "creates no folder and does no IO when any entry is outside the root" (in-root entry first, so mkdir-first mutant M3 is caught); existing noIo tests | Met |
| Missing parents created top-down inside root; root never created | atomic.ts:61-82 (walk stops at resolvedRoot; sorted by depth ascending) | two-levels-down test; mkdir-fail test; M6 is killed | Met (see finding 3 for a Windows edge) |
| Only folders this call created are recorded | atomic.ts:76-79 (push only after mkdir succeeds; EEXIST is not recorded) | "does not re-create existing parent folders"; EEXIST race test (M7 follow-up) | Met |
| Rollback after files restored, deepest first, only empty | atomic.ts:141-149 run after the swapped restore (122-130) and temp unlink (133-140); depth descending; plain non-recursive rmdir | later-rename-fails test kills M2 and M5 | Met |
| Non-empty created folder left and named in the error | atomic.ts:146-147 | foreign-file test checks `folder not removed: <kept>` | Met |
| A folder not created is never touched | only `created` is iterated | pre-existing test (non-empty folder) and race test (empty folder) | Met; pin is weaker than it looks (finding 1) |
| planFingerprint unchanged | atomic.ts:155-170 untouched in the diff | independent hash oracle test | Met |
| Optional mkdirSync/rmdirSync on AtomicIo with real-fs fallback | atomic.ts:18-19, 28-29, 55-56 | withFolders supplies both; realIo omits both (fallback path is used by the older tests) | Met as briefed. The plan text says "gains mkdirSync(path) and rmdirSync(path)" without saying optional; the brief accepts optional. |

## Findings

1. **(low/med) The "pre-existing folder survives rollback" test cannot catch an rmdir of a pre-existing folder.** packages/core/test/write/atomic.test.ts:351-362. The pre-existing folder `a` holds `keep.txt`, so a real non-recursive rmdir would refuse it even if the code wrongly tried. A mutant that rmdirs pre-existing ancestors, such as recording every walked ancestor in `created` or iterating `wanted` plus existing ancestors, passes this test. The mutation table agrees: M4 is killed only by the mkdir-count test (:445-457), which never runs a rollback. The race test (:466-492) does cover an empty, not-created folder, but only through the EEXIST path. Failure scenario: a later refactor rolls back "every folder on the path that is empty" and deletes an existing empty `data/maps/` subfolder the user made, and no test fails. Fix: in this test make the pre-existing folder empty (put the new file at `a/b/new.txt` with `a` empty), or wrap rmdirSync in a spy and assert it was called only with created paths.

2. **(low) An existsSync failure during the folder walk is reported without an operation label.** atomic.ts:63-71. `operation` is still `""` there, so the error has no "Failed to ..." prefix, unlike every other phase. Scenario: a permission error on `existsSync(data/maps/New)` surfaces as a bare message with no folder named. Suggested fix: set `operation = \`Failed to check folder ${cursor}\`` before the call. This is cosmetic and not a spec breach.

3. **(low) On Windows, the root-stop check compares paths case-sensitively but the guard does not.** atomic.ts:65 versus :44. `relative()` on win32 ignores case, so `root = C:\Proj` with an entry `c:\proj\new\f` passes the guard. The walk then never equals `resolvedRoot` and climbs to the drive root. If the root folder itself is missing, it ends up in `wanted` and is created, which breaks "root never created". This only happens with a missing root plus a case mismatch, and real callers pass paths derived from `proj.root`, so it is unlikely. A fix is to stop the walk when `relative(resolvedRoot, cursor) === ""`.

4. **(low) The "two levels down" test uses the default IO, not an injected one.** atomic.test.ts:326-332. Plan Step 1 says "Failing tests with an injected IO". The behaviour is still pinned through the real fs, and the other new tests do inject. This is a wording deviation only.

5. **(low, informational) The error advice for a kept folder says "(delete it)" even when the folder now holds someone else's file.** atomic.ts:147. The spec only asks for the folder to be named, which it is. Telling the user to delete a folder holding a foreign file is questionable advice. Consider "(remove it once empty)".

## Mutation evidence

I traced M1-M7 by hand against the tests. M2 and M5 are killed by the a/b + a/c rename-failure test: `one` would still sit in `a/b`, and the shallow-first order would leave `a`. M3 is killed by the call log in the outside-root test. M7 is killed by the race test. All four mutants the plan requires (skip cleanup; remove before files; mkdir before guard; remove a pre-existing folder) are present and reported killed. The fourth (M4) is killed by a test that does not exercise rollback, which is why I raised finding 1.

No high-severity spec gap. Every C13 and Task 14C-1 interface requirement is implemented, and each has at least one test.

VERDICT: approve
