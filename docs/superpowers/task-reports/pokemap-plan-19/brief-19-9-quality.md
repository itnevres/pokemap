# Task 19-9 brief B: code-quality and adversarial review of the whole Plan 19 diff

You are a read-only reviewer. Do not edit, create or delete files; do not run vitest, builds or git writes. Your reply is the report.

## Scope
Diff: `git diff 195b9ec..HEAD -- packages docs/superpowers/specs/2026-12-06-pokemap-plan-19-new-trainers-design.md` (HEAD = master with Plan 19 tasks 19-1 to 19-7 merged). Start with `git diff --stat`; read the large source files in full. This pass is about whether the code is right and safe, not whether every ruling is listed (a separate pass does that). Project rules: `CLAUDE.md`, `docs/superpowers/plans/decisions.md`; the spec's Rulings N1-N14 are the intended behaviour.

## Where to dig (this plan writes into the user's game source; a wrong byte is silent because no test assembles the C or asm)
1. **Patchers (`packages/core/src/trainers/`, GBA and GBC).** Off-by-one and span arithmetic; CRLF vs LF files (does the insertion use the file's own line ending?); a file without a trailing newline; `}` or `;` inside strings and comments when finding the closing `};` of `gTrainers`; `#define` lines with tabs or odd spacing; `TRAINERS_COUNT` followed by a comment; two matches of a name; GBC last-class and middle-class insertion; party array name collision suffixing; Unicode or charmap encoding of the display name; numeric edge values (iv 255, level 100, 6 members, species 0).
2. **Readers.** Catastrophic regex backtracking on the real 32k-line `trainer_parties.h`; anything O(n^2) per row (1,366 rows); state held between calls; opaque rows silently dropped instead of listed.
3. **Save funnel and atomicity.** Is every trainer file edit in the same `writeFilesAtomically` call? What happens when preview and commit see different file text (fingerprint, `before` byte comparison)? Can a path outside the project root reach the writer (D23c)? Are paths from request bodies decoded and contained (D23a, D23b)? What does a half-failed save leave?
4. **Ownership and staging.** Races between two map sessions staging at once; ownership leaked after discard, delete, map switch or error; the staged-name overlay's identity stability (a new array each render would freeze the page, plan trap 6); undo/redo of the Add Object with trainer edits; delete of a pending object after another map referenced its trainer.
5. **Server routes.** Input validation of every field of `newTrainer` (types, lengths, array sizes, prototype keys); error codes and messages stable; the copy-source party route on an unknown or hostile id; caching of the options payload (does the new species/moves list bloat it or get cached stale?).
6. **UI (`TrainerPartyEditor.tsx`, dialog changes).** Controlled-input bugs, stale state after switching copy source, race between two quick source selections (late response overwriting), Add enabled with an invalid form, keyboard and focus, labels for assistive tech, memo/effect dependency loops, unbounded re-fetching.
7. **Tests.** Fixtures derived by hand vs produced by the code under test (a self-confirming oracle); mutation-resistance of the key assertions; tests that skip silently; tests writing outside a temp root (never a subject repo, D29); the pinned `EXPECTED_SKIPPED` count still honest.
8. **Cleanliness.** Dead code, duplicated helpers between GBA and GBC that should be shared, comments that describe history rather than the code, console output, new dependencies, any git use (D33).

## Report format
Severity-tagged findings, most severe first: S1 wrong or lost bytes in a subject / data corruption, S2 correctness bug or race with a reachable failing input, S3 robustness or test gap, S4 nit. Each: ID, severity, `file:line`, concrete failing input or state sequence, one-line fix idea. Only report what you verified by reading the code; a finding without a real `file:line` is discarded. If you find nothing in a section, say "checked, nothing" and what you looked at.

## Running it (orchestrator)
`codex exec -s read-only -C <worktree> -m <slug from: python -I ~/.claude/skills/offload/codex_models.py astra> -o docs/superpowers/task-reports/pokemap-plan-19/task-19-9-review-quality.md "$(cat docs/superpowers/task-reports/pokemap-plan-19/brief-19-9-quality.md)"`
Fallback if Astra is parked or fails: Agent `high-risk-reviewer` (Opus) with this file's path, output to the same report file.
