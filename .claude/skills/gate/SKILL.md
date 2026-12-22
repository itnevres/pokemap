---
name: gate
description: Run PokeMap's lighter gate (eslint on changed files, typecheck, affected tests incl. private-corpus ones; CI runs the full suite) and record the evidence. Use before any claim that work is done, before a review dispatch, and before a commit that closes a task.
---

# PokeMap gate (lighter gate, decided 2026-12-16)

CI is the full-suite gate (about 9 min). **Do not run the full suite or the UI build locally.** Work is done only when CI is green.

Every command below goes through the machine-wide test lock, and every vitest call carries `--maxWorkers=3` (user, 2026-12-22). Never go above 3: runs with more workers crashed the machine. If a run at 3 crashes it, go back to `--no-file-parallelism` and tell the user:

```bash
python -I C:/Users/Serve/.claude/locks/lockrun.py "<cmd>"
```

## Steps

1. **Worktree check.** If the change touches `packages/core`, `packages/{cli,server,mcp,ui}/node_modules/@pokemap/core` must be a junction to **this** worktree's `packages/core`. Otherwise other packages resolve core from the main checkout: tests are missed and typecheck passes by mistake. `packages/ui/node_modules` must not itself be a junction into the main checkout when you add that link.
2. **List the changed files** (committed, uncommitted and new):
   ```bash
   { git diff --name-only --diff-filter=d $(git merge-base origin/master HEAD); git ls-files --others --exclude-standard; } | sort -u
   ```
3. **Snapshot the subjects** (needed for any vitest run that touches them). A test run once zeroed GBA subject files (LESSONS, Plan 10b):
   ```bash
   for d in "$(node -p 'require("./pokemap.config.json").projectPath')" "$(node -p 'require("./pokemap.config.json").gbc.projectPath')"; do echo "== $d"; git -C "$d" status --porcelain; done
   ```
4. **Lint** the changed `.ts`/`.tsx`/`.js`/`.mjs` files: `npx eslint <files>`.
5. **Typecheck:** `npm run typecheck`.
6. **Affected tests:** pass the changed source and test files to vitest, which follows the import graph:
   ```bash
   python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest related --run --maxWorkers=3 <changed .ts/.tsx files>"
   ```
   - Never pass `package.json` or a `vite`/`vitest` config: they re-run the whole suite. Leave those to CI.
   - A run that collects 0 tests is a failure, not a pass. If no changed file is code (docs only), record `affected n/a`.
   - Files read at run time rather than imported (fixtures, CSS, YAML) are not followed: run the tests that read them by path.
7. **Private-corpus tests.** CI has no private GBA subject, so every test gated on it skips there (`itWithCorpus`, `subjectOnly`, `skipIf(!hasProject(SUBJECT_ROOT))`, the `subjectSnapshot().gba` checks). On this PC they run as part of step 6. List the gated files:
   ```bash
   grep -rlE '\bSUBJECT_ROOT\b|itWithCorpus|subjectOnly|blockEditRoutesSuite|subjectSnapshot|(config|cfg)\.projectPath' packages/*/test --include=*.test.ts --include=*.test.tsx
   ```
   If the change can alter GBA behaviour that step 6 did not reach, run the relevant files from that list: `npx vitest run --maxWorkers=3 <paths>`. Check that they ran and did not skip. (The GBC subject is public and runs in CI. The few `win32`-only tests also skip in CI; step 6 runs them when affected.)
8. **Snapshot the subjects again** and compare with step 3. Any new porcelain line is damage the run caused. Restore only those paths from subject HEAD and keep the user's own lines.
9. **Push and wait for CI.** If the change adds or removes tests that skip in CI (new corpus-gated or `win32`-only tests), update `EXPECTED_SKIPPED` in `.github/workflows/ci.yml`. CI's "Skipped count" step prints the measured number; check the difference matches the tests you added.

## Record

Report one line, at the commit you measured:

`Gate at <short sha>: lint <pass|fail>, typecheck <pass|fail>, affected <N pass / M fail / F files>, corpus <N pass / M fail / F files | n/a>; CI <run url> <green|red>; subjects unchanged|<paths restored>.`

- Name each failing test. Mark known flakes only if RESUME.md or LESSONS.md already lists them, and say which list.
- Put the line in the task report (`docs/superpowers/task-reports/<plan-slug>/`) and, when a task or plan closes, in `docs/superpowers/RESUME.md`.
- If anything failed or CI is not green, don't call the work done.
