# Task 14C-1 ledger: folder creation with rollback in writeFilesAtomically

- Tier: High (writes to subject repos; rollback ownership of created folders).
- Tests first: Haiku subagent wrote 9 tests from a brief; 5 failed for the right reason (ENOENT on missing parent), 4 are regression pins that already passed. Committed before implementation.
- Implementer: `chain.py --tier sonnet`: particle-ai failed (infra), `nvidia/nemotron-3.5-super-vl-120b-a12b` done (26c827f4). Orchestrator fixes: typecheck errors (possibly-undefined fallbacks renamed `makeDir`/`removeDir`; `files[n]!` in tests).
- Mutations (`14c-1-mutations.md`): 7 mutants; M7 (EEXIST tolerance dropped) survived, killed by new pin test "tolerates a folder another process created first...". M6 was killed only incidentally; see review finding below.
- Reviews: Codex hit its usage limit (back Dec 12 2026), so Claude Opus `high-risk-reviewer`, two separate passes: `14c-1-review-spec.md` (approve, 5 low findings), `14c-1-review-quality.md` (changes needed, 9 findings).
  - Applied: walk stop uses `relative(resolvedRoot, cursor) !== ""` (same test as the guard, no climb above root on case differences); walk errors carry operation text `Failed to check folders`; rmdir ENOENT not reported; "folder not removed" message no longer says plain "delete it" (now "left in place; delete it if nothing else needs it"); depth helper duplicate removed (rollback uses reverse of creation order); new test "never creates the root folder itself".
  - Declined: mkdirSync/rmdirSync stay optional (logged decision: six other AtomicIo builders); symlink/junction inside root redirecting creation (writer never resolves links today; out of scope); entry that is also an ancestor of another entry gives EISDIR (rollback is correct, message only); `.toThrow()` weak assertion in the file-in-path test and fingerprint test placement (cosmetic); injected-io variant of the two-level test (default io exercises the same path; failure tests use injected io).

- Gate at 6501d77e (after merging origin/master): 6727 pass / 1 fail / 337 files (known env fail: core/test/config/engine.test.ts); typecheck pass, UI build pass; subjects unchanged.
