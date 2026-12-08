# Task 19-9 brief A: spec-compliance review of the whole Plan 19 diff

You are a read-only reviewer. Do not edit, create or delete files; do not run vitest, builds or git writes. Your reply is the report.

## Scope
Diff: `git diff 195b9ec..HEAD -- packages docs/superpowers/specs/2026-12-06-pokemap-plan-19-new-trainers-design.md` (HEAD = master with Plan 19 tasks 19-1 to 19-7 merged). Read `git diff --stat` first, then each source file in full where the diff is large. Tests are in the diff too: judge whether they pin the rulings.
Spec: `docs/superpowers/specs/2026-12-06-pokemap-plan-19-new-trainers-design.md` (Rulings N1-N14, Design, Verification, Acceptance). Plan: `docs/superpowers/plans/archive/plan-19-new-trainers.md` (Global Constraints, tasks 19-1..19-8). Binding decisions: `docs/superpowers/plans/decisions.md` D22, D23a-c, D24d, D24f, D25, D29, D33.

## Checklist (answer each: MET / NOT MET / PARTLY, with `file:line` evidence; for NOT MET and PARTLY name the failing input)
- **R1 / N4** Party fields are exactly what the copied trainer's own party uses (GBA kind from the party macro; GBC from `TRAINERTYPE_*`). Kind cannot change. GBC sources with NICKNAME, DVS, STAT_EXP, HAPPINESS, VARIABLE or RANDOM are disabled with a reason, in the option list AND refused server-side.
- **R2 / N5** No rematch-set handling anywhere; one new id only.
- **N3** Unsupported layouts (`trainers.party` present, `TRAINERS_COUNT` or `MAX_TRAINERS_COUNT` missing, pokefirered-style header) give a named refusal and a disabled mode with the reason; nothing guessed; rest of the project untouched (D25).
- **N1/N2** Copy is verbatim except designator, `.trainerName`, `.party` argument; placement exactly as N2 (GBA: define before `TRAINERS_COUNT`, row before closing `};`, party at end of `trainer_parties.h`; GBC: const after last const of the class block, party after last party of the group). Every pre-existing byte unchanged except insertions and, on GBA, the one `TRAINERS_COUNT` value (which becomes old+1; the patcher asserts it).
- **N6** `TRAINERS_COUNT + 1 > MAX_TRAINERS_COUNT` refuses `NO_TRAINER_SLOT` with the specified message; `MAX_TRAINERS_COUNT` is never edited; the dialog shows the headroom line and the mode is disabled at 0 left.
- **N7/N8** Name, constant, party-array naming and collision rules; party 1-6, level 1-100, iv 0-255, picked-from-list values, GBC `NO_MOVE` allowed. Collision = `NAME_TAKEN`, re-checked at plan and at commit.
- **N9** New text canonical; existing text never reformatted.
- **N10** Option lists `species` and `moves` added to the options payload (GBA species.h/moves.h; GBC pokemon_constants/move_constants), reusing `items`; the copy source's party comes from a separate route (not the cached options payload); ONE route module mounted by both handlers; guarded path and body decoding (D23a, D23b).
- **N11** New trainer edits ride in the same candidate/save set as the object event, previewed and saved together through the fingerprinted funnel, one `writeFilesAtomically` call (D23c); Undo of the Add Object removes the object and the trainer edits together; a failure of one entry leaves nothing written.
- **N12** The three GBA files and two GBC files are owned by one map session at a time via `requireHeaderOwnership`; a second map is refused `NOT_OWNER` naming the owner; reads never blocked; ownership released on save, discard and delete of the pending object.
- **N13** A staged trainer shows in later dialogs' Trainer select via a small overlay appended to the cached options, a stable reference until the staged trainers change; no index rebuild per load (plan trap 6).
- **N14 / D33** No new code reads or runs git.
- **Readers (19-1, 19-3)** Lossless: re-slicing every span reproduces the file byte for byte; opaque rows are listed, copy refused `SOURCE_UNSUPPORTED`, never rewritten; GBC `checkPositions` marks a class whose group header count differs "inconsistent" and refuses copy and append into it, while the project still opens. Corpus tests are read-only over the subjects (D22, D29) and skip cleanly when a subject is absent.
- **UI (19-7)** Trainer field has Use existing / New trainer modes for trainer objects only; New trainer shows Copy from (unsupported rows disabled with reason), Name, Constant (derived, editable), party editor (1-6, add/remove, fields per kind), inline errors; Add disabled until valid; no new global shortcut; one dialog, not a second.

## Also report
- Any behaviour in the diff that no ruling covers (scope creep) or that contradicts a decision in `decisions.md`.
- Any spec requirement with no test that would fail if it broke (name the requirement and the missing test).

## Report format
Severity-tagged findings, most severe first: S1 data loss/corruption or wrong bytes written to a subject, S2 ruling violated, S3 gap or untested requirement, S4 nit. Each: ID, severity, ruling, `file:line`, failing input, one-line fix idea. End with a table of the checklist verdicts. Cite only lines you opened; a finding without a real `file:line` is discarded.

## Running it (orchestrator)
`codex exec -s read-only -C <worktree> -m <slug from: python -I ~/.claude/skills/offload/codex_models.py astra> -o docs/superpowers/task-reports/pokemap-plan-19/task-19-9-review-spec.md "$(cat docs/superpowers/task-reports/pokemap-plan-19/brief-19-9-spec.md)"`
Fallback if Astra is parked or fails: Agent `high-risk-reviewer` (Opus) with this file's path, output to the same report file.
