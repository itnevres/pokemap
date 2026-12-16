# Task 14B-5b ledger: brush table editor

Tier: **Medium** (UI components; role table logic is covered by automatic tests: assign, T17 fill mapping, validation, save bodies). One combined spec-and-quality review. Stacked on 14B-5a (PR #139, branch `claude/pensive-gagarin-475980`).

## Routing (no Codex, user directive)

- Brief: `OVERNIGHT\h-14b-tools\brief-14b-5b.md`. `chain.py --tier sonnet --no-codex` (free hops, then Claude Sonnet floor). Trivial `--verify` (tests/typecheck need the shared lock, queue is hours long); conductor verifies through the lock.
- Actual route (cond-14b-4): free hops already failed on this task before handoff (deepseek capped, nemotron-3.5 half-file; stash `14b5b-wip-nemotron-killed-chain`). Draft from the stash applied, then Claude Sonnet subagent rewrote the editor and tests from the brief (draft had a syntax error and a wrong T17 map). Reason for no new free hop: same task already failed twice on free models.
- Review: one combined spec+quality review, Claude Sonnet `quality-reviewer` (deepseek pool capped): 0 S1, 2 S2, 9 S3 (report `OVERNIGHT\h-14b-tools\review-14b-5b.out.md`). Fixed: S2-1 (save in flight outlives editor: Cancel disabled while saving, mounted/library guard in `commitSave`), S2-2 (glyph test asserts drawn cells), S3-1 (GBC erase block badges), S3-2 (aria-label with mapped state and block id), S3-5 (workspace pass-through tests), S3-9. Left: S3-3 (brief asks role=alert), S3-4, S3-6..S3-8.
- Deviations from the brief (reviewed, accepted): New brush disabled while tilesetFiles unknown or editor open; after save `onSelect` only when brush is compatible and valid; new GBA brush needs a known split; GBA erase assignment takes the stamp cell collision/elevation else 0/3; GBC badges show raw info names.
- Lint (eslint 10, changed UI files): clean.
