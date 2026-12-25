# Task 14C-9, part 1: create-map options route

Plan status: Plan 14C row 14C-9 partly done, left: part 2 (the dialog).

**Tier:** Medium. The change is a read route across core and server, and a wrong answer fails a test or shows as a planner refusal.

**Built:** `GET /api/map-create/options?map=<name>` for both families (`newMapOptions.ts` in `edit/` and `gbc/edit/`).

**Answer fields:** `groups`, `group`, `maps`, `size`, `header`, `headerOptions`. GBA adds `primaryTilesets`, `secondaryTilesets`, `primary`, `secondary` and `layoutVersions`. GBC adds `tilesets` and `tileset`; the border block is `header.border`, as the create form takes it. An unreadable map answers 500 with a message that names the file.

**Judgement call:** the GBC planner accepts an environment only if some map already uses it, so `headerOptions.environment` lists only those.

**Implemented inline**, not delegated, because the change is small and the card had a tight budget.

**Gate at f2b4da7e:** lint pass, typecheck pass, named tests 173 pass / 0 fail / 0 skipped, affected 1244 pass / 0 fail / 41 files in three shards. The named run includes the corpus route tests, which did not skip. No new CI skips. No UI change, so no live check.

**Review:** one combined spec-and-quality review by Gemini (offload): approve, no defects.

**Subject repos:** both were clean before the runs. Afterwards `pokecrystal-PerfPlus` had an untracked `pokemap/` folder (`patterns.json` with `pat0` to `pat2`, `terrain-brushes.json` with `wall`), written at 16:07 on 2026-12-24. That falls inside the first affected-test shard. No test in this worktree creates those names, so another session is the likely writer, but this is not proven. The folder was left in place.
