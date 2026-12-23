# LESSONS.md — PokeMap Handoff Traps & Conventions

Purpose: This document collects every reusable trap, rule, and convention discovered during two months of PokeMap development so a new engineer or AI agent can avoid known failure modes without re-living them. Each entry states a bold rule, its identifying tell (the observation that reveals the trap), the why/how, and a source tag tracing to the original lesson section.

## Table of Contents
- [Testing (Vitest / Testing Library / StrictMode / flakes / fixtures)](#testing-vitest--testing-library--strictmode--flakes--fixtures)
- [Mutation Testing & Review Process](#mutation-testing--review-process)
- [React / UI Patterns](#react--ui-patterns)
- [Canvas / World View Rendering](#canvas--world-view-rendering)
- [Editing Sessions & Save Safety](#editing-sessions--save-safety)
- [Server / Routes](#server--routes)
- [GBC Format & Engine Quirks](#gbc-format--engine-quirks)
- [GBA / Porymap Quirks](#gba--porymap-quirks)
- [Live Browser Verification (Playwright / CDP / Headless)](#live-browser-verification-playwright--cdp--headless)
- [Windows / Tooling / Git / Worktrees](#windows--tooling--git--worktrees)
- [Delegation to Codex / Aider / Subagents](#delegation-to-codex--aider--subagents)

---

## Testing (Vitest / Testing Library / StrictMode / flakes / fixtures)

**A power loss mid-gate can corrupt the real subject (Plan 14.1, 2026-11-08).** `saveRoutes.test` commits to the real GBA subject and restores in `finally`; an outage in that window left `AzaleaTown/map.bin` zero-filled (renamed atomic write, data never flushed) and an empty `*.pokemap-tmp-*`. The next run read the zeroed file as its "before" and wrote it back. Tell: `blocks.test` corpus counts change with no parser change. After any crash or outage, run `git status` in both subjects, compare with the last snapshot, and restore from subject HEAD before trusting a gate.

**Never put a DOM-mutating probe inside `waitFor` when the probe can flip the DOM back and forth (Plan 11 T5).** A position check that hovers two points changes the hover text on every call; each change re-triggers `waitFor`'s MutationObserver, the microtasks starve its timeout, and the vitest worker spins at 100% CPU forever (one ran ~12 h overnight). Tell: a test file that never finishes, a `tinypool` node process with hours of CPU time, no failure output. Poll with a timer loop in `act` instead (see `expectNeighbourY` in `test/world/placementResync.test.tsx`). Run new async tests under `timeout` first, and kill leftover `tinypool`/`vitest` node processes after.

**A stale-GET test must let the stale response reach reconciliation (Plan 11 T5 review).** The reload that an acknowledgement triggers cancels the earlier GET's effect, so releasing the stale GET after waiting for the fresh one tests cancellation, not ownership. Tell: a mutation that judges ownership against current state survives. Release the stale GET in the same `act` tick as the acknowledgement.

**Viewport-helper leak (Plan 9 final review m1):** `withViewport`-style helpers save `Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth")`, but jsdom defines `clientWidth` on `Element.prototype`, so the saved value is `undefined` and the restore never runs: a fake 100 px viewport leaks into every later test in the file. Tell: a test passes alone (`-t`) and fails in the full-file run, and moving it to another describe "fixes" it. (Plan 9) **Fixed 2026-10-15:** use `test/viewport.ts` (`stubViewport`/`restoreViewport`/`withViewport`), never a new copy.

**Use `copyGbcSubjectToTemp` (or equivalent temp copy) for every test a mutation could turn into a write.** A test that dry-runs against the real PerfPlus corpus can write under a "dry run commits" mutation; the write was restored byte-identical only by luck. (Plan 7)

**A cheap model's mutation table can claim red without actually running the test.** The coordinator's re-run catches this. (Plan 7)

**Spec fixtures can hide the very bug a mutation targets.** Task 1's `blkPath` equalled the map name; Task 2's diagonals — both found by reviewers, not the test. (Plan 7)

**A deferred test's negative assertion must let the relevant queued microtasks run.** The adjacent-stroke witness missed removal of an `end await` until a coordinator mutation exposed the scheduling gap. (Plan 7)

**Cached image readiness requires both decoded metadata and the current image URL.** A synthetic `load` event without natural dimensions can race the mounted-image readiness effect; do not weaken geometry assertions or inflate timeouts. (Plan 7)

**Run `vitest` from the repo root.** From `packages/ui` the jsdom glob misses; tell: `document is not defined` or `HTMLElement is not defined`. (Plan 8)

**New load-only flake class (baseline gate at `3f9f8ce`):**
- `WorldCanvasContext.test.tsx` "Escape that closes an open context menu…" — tell: `TestingLibraryElementError … role "menu"`. **Fixed in PR #155** (also "the ContextMenu key's open point…", role "menuitem"): `mount()` returned on the unfitted paint, before the first-fit effect ran.
- `gbc/GbcAppEditing.test.tsx` "dirty guard…" — tell: `EPERM … pokemap-gbc-*\maps\ElmsHouse.asm`  
Rerun in isolation before calling either a regression. (Plan 8)

**Plan 10a load flakes (each passed alone):** `App.test` "P selects Pencil" (once in Task 7, 3/3 alone) and `gbc/GbcAppEditing` "beforeunload is registered only while dirty" (tell: `expected +0 to be 1`; 11/11 in 3 isolated reruns). Rerun alone before calling a regression. The `beforeunload` one is **fixed in PR #155**: the listener attaches in an effect that can run after the dirty badge appears. (Plan 10a)

**Reproduce an effect-timing flake by delaying React's scheduler.** Preload a file that wraps `globalThis.setImmediate` in a 15 ms `setTimeout` (`NODE_OPTIONS="--require <file>"`) and run the real test file. A test that asserts on an effect too early then fails every time: 11 of 38 in `WorldCanvasContext.test.tsx` and 16 of 103 in `WorldCanvas.test.tsx` before their fixes, 0 after. Looping the same steps 800 times without the delay failed once. The cause can be product code: `CommitInput` copied its value into the draft in an effect, which wiped a value typed before that effect ran; it now resets while rendering. (PR #155)

**For StrictMode witnesses use `renderHook(..., { reactStrictMode: true })`.** A `<StrictMode>` wrapper runs effects only ONCE here (React 19.2, RTL 16.3); the option runs them twice. (Plan 8)

**New load-only flake class since Task 5** (tell: `expected N to be less than -1` in `gbc/GbcAppWorldGuard` "a world click, confirmed: POST /discard goes out BEFORE…" or `gbc/GbcAppEditing` "dirty guard: … BEFORE switching"; also `GbcApp` "palette highlight resets…"): the status shows the new map before its GET effect fires. Order `discard < GET` held in every instrumented run. **Fixed in `6560014`**: the three ordering tests now wait for the new map's GET (cause: status text commits a scheduler task before the fetch effect runs). (Plan 8)

**`await expect(act(async () => ...)).rejects.toThrow()` can leak its `AssertionError` as an Unhandled Error:** the run exits 1 but the test counts as passed and later asserts never run (Task 5 E3 vs `useEditSession.test.tsx`). Witnesses catch the rejection themselves. (Plan 8)

**Tests written in the cloud may never have run on Windows.** Examples: `spawnSync("npx")` (a `.cmd` shim, gives `ENOENT` without a shell; spawn `process.execPath, ["--import","tsx",…]` instead), or a regex built from `path.split("/")`. Treat new Windows-only failures as portability bugs in the test and fix them test-only. (Plan 6b)

**Mutation harnesses restore from `git show HEAD:<file>`.** Running one over *uncommitted* edits silently discards those edits (happened in Task 5). Commit before you mutate. (Plan 6b)

**Anchor drift:** after a refactor, a harness whose anchor no longer matches can *silently skip* a mutation. Task 5's X2 and X12 never ran; the harness printed nothing for them. Always cross-check requested IDs against printed results. (Plan 6b)

**Deleting a component's tests loses pins silently.** B3's old→new table looked complete, but the GBC LOD 7/8 threshold was pinned only by the deleted gutter test; the new component test pinned a generic threshold, not the canvas wiring (mutant `lodZoom={4}` survived). For each deleted test, mutate the *wiring*, not just the component. (Plan 6c Phase B)

**`waitFor` on a condition already true at mount is no gate.** The WorldCanvas jump test's `waitFor(clearRect)` passed on its first check (the draw runs while `world` is null), so the synchronous highlight read raced the jump effect's re-render under load. Wait on the asserted thing itself. Same test as Phase B's timer flake: a second, independent race. (Plan 6c Phase C)

**Capture the first full run to a file, always.** That's how the flake was finally named: the WorldCanvas jump highlight clears on a real 2 s `setTimeout`, and full-suite load stretched mount-to-assert past it. The fix holds that one timer per test and fires it with an explicit `flush()` (a `clearTimeout` of a held id drops it, so "cancelled and never rescheduled" is still caught). Pattern for any real-timer test: hold the timer, don't sleep past it. (Plan 6c Phase B)

**Load-only flakes still seen** (each passed alone): `gbcRoutes.test.ts` `/api/where/:species` DUNSPARCE 5 s timeout; `GbcApp.test.tsx` "palette highlight resets…" (1 s `waitFor`). **Never run two full suites at once:** `dungeons.test.ts` reads and writes the subject's shared `.pokemap/dungeons.json`, so concurrent suites race across processes (seen once). Measure the phase gate on a quiet machine. (Plan 6c Phase B)

**Quick U1 check per test file:** `git diff <base> -- <file> | grep -c '^-[^-]'` (removed lines); anything non-zero outside the spec's table needs a name and a reason. (Plan 6c Phase C)

**This repo has NO `@testing-library/jest-dom`.** `toBeInTheDocument`, `toHaveValue`, `toBeDisabled`, `toBeEnabled`, `toHaveAttribute` are not real matchers — every UI task's plan-text snippets used them anyway and every implementer had to adapt to plain DOM property/attribute reads (`.getAttribute(...)`, `.disabled`, `.value`, `document.body.contains(el)`). Tell implementers up front. (Plan 2)

**A `*/` inside a CSS comment is silent in the browser.** It closes the comment early, and the next rule is dropped as an invalid selector. Cost the spotlight its `position: relative` for four weeks; the only other symptom was a `vite build` failure recorded as cosmetic. `packages/ui/test/styles.test.ts` now parses the sheet strictly with lightningcss. (Plan 6b)

---

**React batches same-tick refreshes into one GET, so a GET count cannot prove "one refresh per commit".** `useWorldVisibility.refresh()` bumps a state counter; three calls in one tick make one fetch. Tell: the count test passes on the old per-name code and under the "refresh per name" mutation. Count the calls instead: `vi.mock` the hook with a wrapper that delegates to the real one and counts `refresh()` (`test/shell/placementCommit.test.tsx`). (Plan 11 T7)

- **Test roots are scratch copies (Plan 14.2 Task 0, 2026-11-10).** `vitest.config.ts` globalSetup `testRootsSetup.ts` copies every configured root (allow-listed folders only) into `%TEMP%/pokemap-test-roots-*` and sets `POKEMAP_TEST_CONFIG` and `POKEMAP_HOME`; tests get roots only through `testConfig()` (`core/test/helpers/testRoots.ts`), never `pokemap.config.json`. Teardown fails the run if any real root's allow-listed files changed (size+mtime manifest). Cost: ~90 s copy + ~45 s check on EVERY vitest run, even one file; batch files into one run. Tell of a new real-root reader: it reads `pokemap.config.json` or names a real path in a test (grep).

- **A test that scans the whole subject corpus for its fixture must be fast enough to survive a loaded machine (blockEditRoutes 11b.2/11b.3, 2026-12-06).** CI skips these (`describe.skipIf(!present)`: no subject); locally 11b.2 searched every map x block id and re-derived `mapNames().filter(layoutForMap...)` and `gbaConsumingLayouts` per pair, taking ~97 s of its 120 s timeout (91 s in the e-stream gate). On a busier box it times out, and the abandoned run may also fail 11b.3 after it (not reproduced; 11b.3 alone takes ~1.3 s). Tell: a `*.test` that passes in CI, passes alone on a quiet box, and shows one test in the 90 s+ range in `--reporter=verbose`. Memoize the per-symbol and per-layout lookups in the oracle (now 1.8 s); never raise the timeout or relax an assertion.

## Mutation Testing & Review Process

**Retaining a ref to the latest request does not make a stroke completion barrier.** Return the first `apply` promise, queue every move, `await end`, and capture visit identity plus start/end cleanup. (Plan 7)

**An "equivalent mutant" is still a finding.** After a fix makes a guard unreachable, record it as equivalent with the live witness named (Task 1's M6/M8). (Plan 8)

**The coordinator re-running a reviewer's surviving mutations on the final fix commit is cheap.** Several times it replaced a whole extra review round. (Plan 6)

**Measured "surprises" need an Opus reviewer to decide real-data vs wrong-rule.** Examples: NewBarkTown's no-op roof swap, and Task 11's 2 connection conflicts. Both turned out real, but only independent derivation could establish it. (Plan 6)

**Review rhythm that worked:** Opus spec review mutates code and runs servers; Sonnet quality review is strictly read-only. They can run concurrently in one checkout. The coordinator commits review reports with a pathspec commit (`git commit -- <path>`). A reviewer's in-flight mutation can therefore sit safely in the tree, and the stop hook's "uncommitted changes" prompt must never be answered by committing it. (Plan 6b)

**Sessions die mid-task:** rate limits (5-hour and weekly) and container restarts. Every agent commits each green step. On resume: `git status`, `git log`, `git diff --stat`, check for stray `tsx`/`vite` processes. Resume the same agent via SendMessage when its context survives; after a container restart it doesn't, so brief a fresh agent from the report and the commits. (Plan 6b)

**"Existing GBA tests unchanged" needs checking in every fix round.** Task 6's fix round edited a GBA test to make a LensPanel change pass. The coordinator caught it with `git diff <base> -- packages/ui/test/<gba files>` (additions only), then reverted it and made the GBC side real instead. (Plan 6b)

**Canvas-drawn UI (badges, tints) can be verified without DOM hooks.** Scan `getImageData` for the token's exact RGB, cluster the hits, and hover each cluster. For lenses, count the tint elements by `style.background` and compare the counts with an independent in-page recomputation from the API. (Plan 6b)

**Every phase gate must run the whole suite.** D3 gave `GbcApp` a Dungeon button and silently broke `Root.test.tsx`, which asserted "no Dungeon text ⇒ App not mounted". No D3 dispatch ran that file; only the full gate caught it. When a task adds UI to a shell, grep the tests for absence assertions (`queryBy…).toBeNull()`) on that text. (Plan 6c Phase D close)

**Check that every required coordinator mutation run left a committed record.** D3's was missing: only uncommitted scratch harnesses existed. The rerun found a survivor (D3-M3 at the `visible`-memo site). The scoped fixture's outsider lay beyond the fit, so viewport culling hid it with or without the filter. When a mutant removes a filter, make sure the fixture puts the filtered item *inside* the viewport. (Plan 6c Phase D close)

**Near-warp layout must see manual placements** (`phase-D-review.md` R1, fixed in `6aa47ae`). Before the fix, `placeNearWarps` ran on automatic positions and `applySidecar` ran last, so obstacle checks never saw where manual maps are drawn. Callers now pass `manualPlacements`. (Plan 6c Phase D close)

---

**`renderHook` + `act()` hides a stale first render.** `act` flushes effects before `result.current` is read, so a test of "the first render after a key change already forgets old state" passes against an effect-based reset too. Record every render in the hook callback (`seen.push(...)`) and assert on that list. Tell: the fix's test also passes with the pre-fix source restored. (Plan 9F)

**The GbcApp "palette highlight resets when switching to a different map" load flake recurred** after `6560014` (1 of ~6 full runs on 2026-10-15, 33/33 in isolation twice). Rerun it alone before calling it a regression. (Plan 9F)

## React / UI Patterns

**Shell-level state re-renders everything below it.** The edit session and the hovered metatile id live in the family runtime, so every edit reply and every hover re-renders `FamilyApp`. Big lists under it (`MapTree`, both palettes) must be `memo` with stable callbacks (a ref-held latest handler). Tell: in the Vite dev build the dirty indicator trails a paint by 0.3-0.7 s and a CPU profile is mostly `jsxDEV` under `MapTree`; the production build hides it (~40 ms). Measure dev and `vite preview` both. (Plan 9 O2)

**Never call one React state setter inside another's updater.** `main.tsx` renders under `<StrictMode>`, which runs updaters twice in dev. So `setZoom(z => { setPan(...) })` applies the pan twice. **Tell:** zoom/pan is wrong or the canvas is blank only in the Vite dev server, and correct in a production build. Instrument `drawImage`'s destination rect before explaining it. **Fix:** a single `view = { zoom, pan }` state, plus a StrictMode test that pins the exact pan. Fixed for GBA in 6c E1: `MapCanvas` now holds one `view` state; do not split it again. (Plan 6b)

**Flex children that hold long text need `min-width: 0`.** **Tell:** a screenshot taken while hovering shows the sidebar cut off on the left. **Check:** `document.documentElement.scrollWidth === clientWidth` while hovering, at 1280 and 1024 px wide. (Plan 6b)

**An agent's explanation of a visual anomaly can be confidently wrong.** Task 4's "4× is blank because of a headless canvas size limit" was false. The real cause was the StrictMode double pan. Its screenshot was stale, captured before the fix or before the image loaded. **Tell:** the explanation contradicted a reviewer's measurement that a 10,496 px destination renders fine. The coordinator reproduces any such claim with instrumentation before accepting it. (Plan 6b)

**Specs can contradict themselves.** A2's spec said both "mirror SaveDialog's backdrop" and "never two stacked backdrops". The implementer followed both literally, producing nested backdrops, and Escape closed the whole switcher. Both reviewers caught it. The coordinator's call: a confirm *inside* a modal has no backdrop of its own and stops Escape's propagation. Check new specs for this pattern: a nested dialog plus "mirror the modal shell". (Plan 6c Phase A)

**Per-map UI state:** a "reset on map change" `useEffect` runs after child hooks' effects, so a hook keyed on the old toggle fires for the new map in the first render (B4 fetched the wrong map). Hold the state as `forMap: string | null` (`on = forMap === mapName`) instead of resetting it. (Plan 6c Phase B)

**Spec self-check caught a contradiction before dispatch:** per-key state (`listFor === active`) reopens a list when you return to its lens, but the spec's test said "closed". For "always starts fresh on change", a `key={active}` inner component is simpler than per-key state. (Per-key state is still right when the *first render after* a change must already be correct: B4's `encountersFor`.) (Plan 6c Phase C)

**The in-app browser pane can be hidden, and then layout lies.** With the pane hidden, `document.hidden` is true, `requestAnimationFrame` never runs and a `ResizeObserver` never delivers (not even its initial callback), so the canvas keeps a stale `viewport` and a jump looked off-screen. It was not an app bug. Check `document.visibilityState` first; for anything layout- or resize-dependent, use the Playwright MCP's `browser_run_code_unsafe` (it renders normally) and keep each check in one call. (Plan 6c Phase C)

**Ask "what happens on remount, for each selection source?"** C2's spec copied GBC's F1 split (`jumpTarget` set only by tree clicks), and both reviewers confirmed a design gap: after a world click, Map → World re-entry jumped to the *stale* tree target, because the world canvases remount per mode with a fresh `appliedJumpTokenRef`. Fix: entering World from another mode jumps to the current selection (`enterWorld`, both apps). When two fixes work, prefer the one that doesn't touch a shared effect: the alternative changed both canvases' jump effects. (Plan 6c Phase C)

**Equivalent mutants, again.** `enterWorld`'s token bump is redundant today (the remount alone makes any token unapplied); it was kept for intent and recorded as equivalent, not chased with a test. (Plan 6c Phase C)

**Drafting the next task's spec while the current implementer runs** saved a round trip. Commit it with a pathspec commit only after the implementer stops committing, to avoid an index-lock race. (Plan 6c Phase C)

**Modal components own their own shell now, not a half-copy split with `App.tsx`.** `SaveDialog.tsx` set this precedent (backdrop, `onKeyDown` Escape handler, `autoFocus` on the default action) after Task 13's review caught a regression of an *already-once-fixed* bug (`WarpDestinationModal`'s own "Review fix" comment already named this exact failure mode) — Escape silently no-oped because focus never moved into the modal. `SignComposer.tsx` (Task 17) mirrors this. Any future modal component should mirror `SaveDialog.tsx`'s shell exactly, not reinvent it. (Plan 2)

**Every response-consuming component must validate response shape before trusting it, not just check `r.ok`.** `SaveDialog` originally cast every fetch response `as DiffPlan` with no validation — crashed on a real 500 response's `{error: string}` body. Fixed with a real type-guard (`isDiffPlan`); `SignComposer` was built with the equivalent guard from the start once this became an established pattern. Apply this to any new fetch-consuming component. (Plan 2)

**Silent failure on async handlers is a recurring defect class** this plan paid down twice (SaveDialog, then EventInspector's App.tsx wiring) and should not need a third catch. Every `.then()`-based handler wired to a server call needs a real `.catch()` with a visible error surface — check this proactively in review rather than waiting for it to be found. (Plan 2)

**A component that always receives a truthy prop object will always take that branch, even when the object's OWN fields are empty/default** — "is the prop present" and "does the prop have real data" are different questions, and code written as if they're the same silently breaks. `MapCanvas.tsx`'s `blocks = editSession ? editSession.blocks : staticBlocks` looks like a safe live/static fallback, but `App.tsx` always passes a real `editSession` object (the hook never returns `undefined`) — so it ALWAYS takes the live branch, even when `editSession.blocks` is `[]`. This bit twice: the live-render mechanism needs `imgLoaded` to genuinely cycle false→true on every reload, not just once ever, or the canvas freezes on stale pixels; and the discard follow-up's `useEditSession.discard()` had to deliberately bypass its own file's otherwise-consistent `call()`/`applyResponse` helper and reset local state to `initialBlocks`/`initialMap` (the pre-edit seed) instead of the server's own empty "nothing open" response — routing it through the normal path would have blanked the canvas permanently after every discard. Both fixes needed a doc comment explicit enough that a future "simplification" back to the file's own normal pattern wouldn't silently reintroduce the bug — write that comment, don't rely on the fix being obviously load-bearing from the diff alone. (Plan 2 follow-ups)

**A UI convenience action (a button, a tool) can quietly change the meaning of an EXISTING button's label if you're not careful** — check what a word like "Cancel"/"Discard" already promises before wiring new destructive capability near it. `SaveDialog.tsx`'s "Cancel" button had a comment explicitly flagging "no real discard route exists" as the reason it wasn't already called "Discard." Once a real discard route existed, the tempting shortcut was wiring Cancel straight to it — but Cancel's established meaning ("not right now, keep my edits") and a real discard's meaning ("throw away all my edits") are opposite operations that happen to sound similar. The coordinator made this call explicitly before dispatch (new, separate, confirmation-gated button; leave Cancel alone) rather than leaving it for the implementer to guess — worth doing any time a new capability could plausibly get attached to an existing control whose name almost-but-not-quite already implies it. (Plan 2 follow-ups)

**A hook that returns an object built fresh on every load, and an effect that depends on it, loop forever.** Plan 14.1 W1: `useEventOptions` merged staged names into a new `project` object per load; the workspace effects reloaded options whenever `options.project` changed, so a staged new flag pegged the renderer and the page stopped taking clicks. Unit tests passed; only the live run saw it. Build derived objects in `useMemo` keyed on their inputs, and test that a second render returns the same identity. (`864418f`)

**Never remount a heavy canvas to add chrome around it.** Render the wrapper in every state and gate its pieces with `{active && …}`, so the canvas slot keeps its position and identity. The test captures the DOM node before and after and counts the `/api/world` calls. (Plan 6c Phase E)

**Snapping a view while chrome is mounting uses stale coordinates.** Record pointers in client coordinates and convert at snap time with `getBoundingClientRect()`, after the layout that moves the box has committed. (Plan 6c Phase E)

---

**Never put a button inside an ellipsis-truncated span** (`.world-canvas__toolbar-error` is `nowrap; overflow: hidden; text-overflow: ellipsis`). A long message clips it. Tell: the button is in the DOM and the a11y tree, but its box extends past the span's right edge and the screenshot shows `…` where the × should be. Make the group the `role="alert"` and the button a flex sibling of the text. (Plan 11 T9)

## Canvas / World View Rendering

**Live pixel alignment (`live/pix.mjs`):** compare the overlay canvas's map body (opaque bbox inset by the border ring, 32 px at 1×) with the world canvas under it. After hovering or painting, the overlay draws a cyan (34,211,238) cursor-cell outline the world lacks: exclude it, or measure before the pointer enters. GBA's Pencil metatile strip shifts the stage and clips the composite's top, so measure before opening it. Painting the metatile a cell already has leaves the session clean, so Escape then exits without a dialog. (Plan 8)

**Live GBA context paint:** once the Pencil strip is open, a read of the overlay can show 0 opaque pixels (mid-resize); re-read after a redraw. A `mouse.click` at the overlay's lower-middle can paint nothing (Undo stays disabled). `mouse.move` onto the map body, then `down`/`up`, painted. Confirm a paint by the dirty dot or an enabled Undo before going on. (Plan 8)

**Canvas badge verification worked:** scan `getImageData` for the exact `--danger` and `--text-muted` RGB, cluster the hits, read each cluster's tooltip by hovering, then right-click its centre. Run each check inside one `browser_run_code_unsafe` call. (Plan 6c Phase D close)

**A re-entered context snaps to a different view.** The second paint landed on a different tile than the first. Locate painted tiles from the on-disk byte diff (`cmp -l` plus layout width), not from screen positions, then reverse-paint at the hover readout's tile coordinates. (Plan 6c F1 close-out)

**Pick visually distinct metatiles for a "tile updated" check.** Grass 0x00 → 0x01 saved correctly but looked the same. (Plan 6c F1 close-out)

**Read button labels from the DOM before scripting them.** For example, GBC's unused-species list button says "Show list", not "List them". A wrong label silently scripts nothing. (Plan 6c F1 close-out)

---

**Live hover checks: the palette's hover echo lags the pointer.** Reading `.metatile-palette__cell--hovered` right after `mouse.move` gives the previous point's id; settle ~120 ms per point. In-context the canvas is `canvas.world-canvas__stage` (not `map-canvas__stage`), and a locator wait on the Map-view-only `.map-canvas__hover` stalls 30 s per point. Tell: the in-context run hangs to timeout while the Map-view run passes. Script: scratchpad `live/f9.mjs`. (Plan 9F)

## Editing Sessions & Save Safety

**A test that writes+restores a real corpus file must check every OTHER test file that reads or writes that same real file, not just files in its own package.** This bit three separate times across Task 18/19 alone: Task 18's spec review caught `writeCommands.test.ts` (package `cli`) racing `signRoutes.test.ts` (package `server`) on Route30's `scripts.inc`; the implementer's follow-up grep found 5 MORE `cli`-vs-`server` collisions; Task 19's spec review caught the new `corpus.test.ts` (package `core`) funnel test racing `blocks.test.ts` (also `core`) on NewBarkTown's real `map.bin` — and the implementer's fix-round grep found 5 more `core`-vs-`server` collisions. **Before adding a real read/write test against the subject decomp or a reference engine, grep `packages/*/test/**` (every package) for the specific map/route/file name you're about to use.** A second, narrower hazard: even a test that only *restores* unconditionally (writes back pre-edit bytes in a `finally`, never changing anything) is still a real `writeFileSync` that can race a concurrent *whole-corpus scanner* in another file — prefer read-guarding a restore (`if (!current.equals(before)) writeFileSync(...)`) over an unconditional one whenever the write is provably a no-op in the common case; see `corpus.test.ts`'s funnel test `finally` block for the pattern. (Plan 2 Task 18/19)

**A plan's own illustrative code can be wrong about which fields of a dependency it actually needs — verify unchecked type-assertion casts (`as Parameters<typeof fn>[0]`, `as SomeType`) against the REAL function body, not the plan's own comment claiming the cast is safe.** Task 19's plan text asserted `planSave`/`commitSave` "only ever read `proj.paths` and `proj.profile`" and that a future drift would "fail type-checking, not silently pass with `undefined`" — both false: `guardLayoutSave`/`guardMapSave` already read `proj.splitFor`/`proj.tileset`/`proj.constants`/`map.warpEvents` unconditionally, and an unchecked type assertion compiles silently regardless. The fix was to reuse this repo's existing `packages/core/test/helpers/stubProject.ts` (predates Task 19, already used by `guards.test.ts`/`save.test.ts`) rather than inventing a new partial-`Project` pattern — check for an existing stub/fixture helper before building a new one when a test needs a partial version of a real interface. (Plan 2 Task 18/19)

**Live-verify on a write-adjacent path (event elevation, discard) needs the same I8 before/after decomp-baseline discipline as a real save, even though the feature itself might never write** — the event-elevation follow-up's live-verify caught a real, unrelated, pre-existing bug (`applyJsonOps` ordering) specifically *because* it exercised a real "Add Event then move it" sequence against the real decomp, which a narrower "just check the elevation field persists" test would never have reached. Real, end-to-end live-verify keeps finding things scoped unit tests structurally cannot. (Plan 2 follow-ups)

**Run the end-to-end demo against the real subject, protected by byte snapshots.** Before the demo, copy every file the demo can write: the porcelain, `.pokemap/*.json`, and the layout `map.bin`. Restore by reverse paint where the UI allows it, and by copying the snapshot bytes for sidecars. Then `cmp` everything. A sidecar touched by an accept/un-accept cycle comes back re-serialized with `acceptedConflicts: []`, which differs only in bytes. (Plan 6c F1 close-out)

**Porymap strips `layout_version` from `layouts.json` on save** if the user opens the project in real Porymap concurrently. Fix by splicing the keys back from `git show HEAD:...` keyed on layout id — never `git checkout`, which would also discard real edits. (Things that will bite you)

---

## Server / Routes

**The hub refuses cross-site requests.** Every request (`hub.ts` `isCrossOriginRequest`) is checked: an `Origin` must be a local hostname, and so must the `Host`. That covers every existing project route too (a drive-by POST to `/commit` was possible before). The Vite proxy and node `fetch` in tests both pass. A new client that sets a non-local `Host` gets a 403. (Plan 6c Phase A)

**Server routes follow an established per-tool/per-op shape validation convention now** (`validateStampAndOrigin`-style shared helpers, `handleEventOp`-style shared snapshot/push helpers) — reuse them for any new route rather than hand-rolling validation/undo-wiring again. Task 17's `/sign/add` route reused Task 14's `handleEventOp` helper directly for its snapshot/push sequence, proving it generalizes past single-field mutations to the two-array-field (`insertOps` + `scriptAppends`) case. (Plan 2)

**The server's `pngCache` was never invalidated on commit.** The unit tests faked `Image`, so "saving updates the world tile" would have failed live. The quality reviewer caught it by reading the server, not the UI. (Plan 6c Phase E)

---

## GBC Format & Engine Quirks

**Saving clears undo history.** Reverse a saved GBC edit by repainting the original metatiles, and read them with `cmp -l` (its byte values are **octal**). (Plan 8)

**Corpus facts the plan had wrong:** only `UNOWN` breaks lowercasing in PerfPlus (`→ unown_a`); `NIDORAN_F`/`MR__MIME`/`HO_OH` lowercase to their real folders. The 295 `gfx/pokemon` entries are 278 folders + 17 `.asm` files. Every PerfPlus front sprite is opaque with a white index 0 (they render as cards). The species→folder mapping needs both `data/pokemon/pic_pointers.asm` (species-indexed labels) and `gfx/pics.asm` (label→file, label and INCBIN on one line, so `parseIncbins` doesn't apply). (Plan 6c Phase B)

**GBC caches normalized warp links at the handler, not the payload builder.** `buildGbcWorldPayload` accepts optional normalized warps; a focused test proves supplied links avoid event loading and that repeated pure resolutions leave the same base placements intact. The route supplies its immutable cache. Do not claim an external test observed the private handler cache unless it gains an intentional seam. (Plan 6c Phase D, D1-D2 handoff)

---

## GBA / Porymap Quirks

**GBA at 1× opens with the map anchored at the stage's bottom right,** so the stage centre is off the map. The tell: no requests and "Hover the map…". Hover first to find on-map points. (Plan 8)

**In GBA, pick a stamp from a palette thumb.** Dropper-then-Pencil gave no stamp; this is unconfirmed on `master`. (Plan 8)

**GBA's Pencil metatile strip shifts the stage and clips the composite's top,** so measure before opening it. (Plan 8)

**Painting the metatile a cell already has leaves the session clean,** so Escape then exits without a dialog. (Plan 8)

**GBA's shelf remains only the enabled-layout fallback.** `resolveWorldPlacements` first retains auto-layout fallback positions, replaces reachable shown singletons near warps, and applies manual sidecar placements last. `dungeonAutoLayout:false` continues to remove singleton placements. (Plan 6c Phase D, D1-D2 handoff)

**GBA coordinates are already tile units; GBC event steps divide by two into block units, preserving halves.** Unresolved arrivals can traverse a hidden map but cannot end an anchor path. `placeNearWarps` preserves its input Map iteration order; deterministic comparisons canonicalize entries rather than imposing a new paint order. (Plan 6c Phase D, D1-D2 handoff)

---

## Live Browser Verification (Playwright / CDP / Headless)

**`TaskStop` on a `npx tsx` hub leaves the node child listening on 5184.** Stop it by port (`Get-NetTCPConnection -LocalPort 5184`). (Plan 8)

**Playwright MCP may only write under the main checkout's `.playwright-mcp/` (pre-existing, untracked).** Remove your own files from it afterwards. (Plan 8)

**Keep `browser_run_code_unsafe` results small.** An `evaluateAll` over the GBA palette returned about 2,000 rows. (Plan 8)

**Playwright MCP held by another session** (tell: `Browser is already in use for …mcp-chrome-…`): launch `%LOCALAPPDATA%\ms-playwright\chromium-1208\chrome-win64\chrome.exe --headless=new --remote-debugging-port=9333 --user-data-dir=<scratch>` and drive it with the cached `playwright-core` (`npm-cache/_npx/9833c18b2d85bc59/...`) via `connectOverCDP`; the driver and step scripts are in the scratchpad `live/` (`pw.mjs`, `pix.mjs`). Pass `executablePath`/CDP, never `playwright install`. (Plan 8)

**Live-verify Vite on Windows:** use `fileURLToPath(new URL(".", import.meta.url))` for `root`; `URL.pathname` keeps `%20` for the space in "Programming Projects", and Vite then serves 404s. (Plan 6c Phase B)

**`chromium-1208` is gone; use `chromium_headless_shell-1248`** (`%LOCALAPPDATA%\ms-playwright\chromium_headless_shell-1248\chrome-headless-shell-win64\chrome-headless-shell.exe`) as `executablePath` for the cached `playwright-core`. **A Pencil click paints nothing until a palette metatile is picked** (tell: Selection reads "Nothing picked", the Save button stays disabled); click the palette first. Driver: `task-reports/pokemap-plan-10a3-save-integrity/shots/live.mjs`. (Plan 10a3)

**Cloud browser:** `import { chromium } from "/opt/node22/lib/node_modules/playwright/index.mjs"` works without `playwright install`. (Plan 6b)

**Windows browser:** the Playwright MCP's `browser_run_code_unsafe` can save screenshots to disk. Keep each check inside one call: twice, a synthetic click (pointerdown→click within 1 ms) landed on an open dropdown *between* calls. An in-page event logger caught it. (Plan 6b)

**The Playwright MCP writes console/snapshot logs to `.playwright-mcp/` in the repo root.** Remove your own after a live verify; older files there aren't yours. (Plan 6c Phase C)

**Escape listeners that must yield to React modals go in the capture phase.** React 18 flushes a discrete update in the microtask after the root listener, so a window *bubble* listener runs after the modal is already gone. jsdom can't show this; the test has to mimic the flush with a document listener that removes the modal. (Plan 6c Phase E)

**Hash a subject repo with absolute output paths.** A manifest script that `cd`s into the subject and redirects to a relative file writes that file *inside* the subject, and the manifest then hashes itself (tell: an untracked `*.txt` in the subject's porcelain). Manifest = `git status --porcelain -uall` plus `sha1sum` of `git ls-files -co --exclude-standard`; restore from byte copies taken before, not `git checkout` (autocrlf). (Plan 10a Task 8)

**Restart the hub before a reload check after writing to disk.** The hub caches `project.map`, so after a commit or a hand restore a reload can show pre-write data (ledger M8). Stop by port, start again, then reload. Background hubs stopped by port report `exit 127` in the task notice; that is expected. (Plan 10a Task 8)

---

**Wheel events go to whatever is under the mouse.** After clicking a toolbar button (Fit), `page.mouse.wheel` scrolls the button, not the canvas. Tell: the zoom readout does not move after a Fit. Move the mouse back over the canvas first. (Plan 11 T9)

**A release outside a captured canvas: Chromium sends `mouseup` before `mouseleave`.** Measured order: `pointerdown mousedown pointerup mouseup lostpointercapture mouseleave`, so a leave handler that abandons a gesture without capture never pre-empts the release. Tell: a reviewer predicts the leave lands between pointerup and mouseup; capture-phase listeners on the stage canvas settle it (`task-reports/pokemap-plan-12-canvas-core/task-8-shots/outside.mjs`). Pinned in `MapSurface.test.tsx`. (Plan 12a T9)

**Selecting an event moves the map canvas down (the event panel opens above it).** Driver cell positions computed before a selection then hit the row above. Tell: the hover readout at the computed point names a different row than intended. Re-read the canvas `boundingBox()` before each step (`task-8-shots/edit.mjs` `sync()`). (Plan 12a T8)

**Test error UI live without touching the subject:** `page.route` the POST and GET to `fulfill({ status: 500 })`. Nothing reaches the hub, so the subject stays byte-identical (`task-reports/pokemap-plan-11-canvas-leaf/task-9-shots/toasts.mjs`). (Plan 11 final review)

**Live checks that must save: serve a scratch clone, not the subject.** `git clone` the subject into the scratchpad (copy the ignored `.pokemap/` too when the sidecar matters) and start the hub on the clone; commits can then be real and the subject's manifest stays unchanged with no POST guard. Seed missing sidecar state through the hub's own POSTs on the clone. (`task-reports/pokemap-plan-13-warp-popups/task-6-live.md`.)

**Check the scratch hub really started before trusting a live run.** A leftover hub from an earlier session can still own the port; the new one dies with `EADDRINUSE` and the driver talks to the old hub, with its old staged state (Plan 14.1 W2 re-check got a false `LABEL_TAKEN`). Read the hub log for its "pokemap hub on" line, or pick unused ports.

**A modal that reuses a preview's panel size clips a full workspace.** The Plan 13 popup inherited `.warp-modal__panel` (720x560) and cut the toolbar's Discard and the palette at 1400x900; no unit test can see it. Tell: the first live screenshot shows a wrapped toolbar. Screenshot every new modal at the harness size.

**A GBC dungeon fit can open below the warp-marker zoom** (6% for a dungeon with shelved indoor members), so no markers render. Wheel in over the anchored member before looking for markers.

## Windows / Tooling / Git / Worktrees

**When the main checkout holds unrelated uncommitted work, gate and live-verify from a detached `git -c core.longpaths=true worktree add` in scratch (with its own `npm ci`).** Never stash or restore. (Plan 7)

**Tell reviewers which directories they must not write.** A 2026-10-12 spec reviewer `tar`-extracted HEAD over the coordinator's running mutation worktree. Run mutations in their own worktree, and rerun any mutant that was in flight. (Plan 7)

**Never use `pkill -f vite`.** It matches your own shell's command line (exit 144). Kill by PID from `ps aux | grep -E "tsx packages/server|node.*vite" | grep -v grep`. (Plan 6b)

**No worktrees in the cloud.** `pokemap.config.json` is skip-worktree, so a fresh worktree gets the committed Windows paths and the corpus tests silently skip. Run tasks sequentially in the one checkout. (Plan 6b)

**Shell on Windows:** Bash-tool heredocs and `python` work (verified 2026-10-13). Backticks in a commit message passed through Bash can trigger shell substitution: read the commit back after writing it. In Python string literals use raw strings for Windows paths: `"...Pokemon Game\refs..."` turns `\r` into a carriage return (tell: `Gameefs` in the output). (Things that will bite you; Plan 8)

**Stale dev servers from an earlier session can hold 5173/5174.** In A2, the 6b session's `serve.ts --gbc` (pre-hub code) and its Vite were still running. Don't kill what this session didn't start. Live-verify on other ports instead: an `--import` preload that remaps `http.Server.prototype.listen(5174)` to 5184, so the *real* `serve.ts` runs unmodified; Vite started programmatically (`createServer({ root: packages/ui, configFile: false, plugins: [react()], server: { port: 5183, proxy: { "/api": "http://127.0.0.1:5184" } } })`); a scratch `POKEMAP_HOME`, so the real `~/.pokemap` stays untouched. (Plan 6c Phase A)

**Scratch live setup on Windows:** `vite.mjs` must import through `pathToFileURL(require.resolve(...)).href`, and its `createRequire` base must be `packages/ui/package.json`, because `@vitejs/plugin-react` is installed only there. Start the hub with `node --import file:///…/preload.mjs --import tsx packages/server/src/serve.ts <root>`. (Plan 6c Phase D close)

**Background `npx tsx` hubs started with `run_in_background` outlive their task timeout as a node child on 5184** (tell: next hub `EADDRINUSE 127.0.0.1:5184`). Stop by port. (Plan 8)

**Rate limits kill agents mid-mutation.** Twice an agent was cut off with a mutation still applied on disk. When resuming one, the first instruction must be: "diff your files against your intended code, revert any leftover mutation, re-run the suite". (Plan 6)

**Reviewer mutation scripts that restore from a hardcoded snapshot silently discard later uncommitted work.** Restore from the in-memory read or from `git show <commit>:path`, never from a stale file copy. (Plan 6)

**Parallel implementers in isolated worktrees work well.**
- The worktree may start on a stale base, so tell the agent to `git merge --ff-only <branch>` first.
- Keep each task's additions to shared files (`gbcCommands.ts` and its test) in separate blocks. Cherry-pick integration then only conflicts on import lines and comments.
- Don't run two agents that commit in the same checkout at once. (Plan 6)

**Don't use `git checkout`/`git restore` to undo an experiment; commit first.** (Plan 6c Phase B)

**`git add -f <dir>/*.log` stages every ignored log in that folder, including stale ones from earlier tasks.** Name the task's logs (`task-7-*.log`). (Plan 8)

**The decomp baseline moves.** Measure `git status --porcelain` in the subject decomp fresh at session start — it was 6 modified + 1 untracked (`docs/human-tasks-notes.md`, `NavelRock*`/`fieldmap.h`/`layouts.json` files, all mtimes from Aug 29-30) for the entirety of Plan 2, unchanged throughout all 19 tasks. Confirm this number fresh rather than trusting this file's own number if much time has passed. (Things that will bite you)

**Agents get killed mid-edit, including by rate limits mid-review.** Read `git status --porcelain` + `git log --oneline -3` before deciding what to do next, every time. A clean tree at the point of interruption means resume-in-place (via `SendMessage` to the same agent) is safe and usually the RIGHT call if the partial work looks coherent (read the actual diff, don't just trust the last visible status line) — Plan 2 successfully resumed several implementer agents mid-task this way (Task 4, Task 11, Task 15, and twice more in Task 19's own fix rounds) rather than discarding and redispatching from scratch. Discard-and-redispatch only when the partial diff itself looks garbled/incomplete in a way that can't be safely continued. One wrinkle in Task 19: a rate-limited agent can finish its actual file edits and commit, then get cut off only on its final reply/report-append step — `git log`/`git status` after an interruption can show a fully clean, already-committed state even though the notification says "failed"; check before assuming there's partial work to resume at all. (Things that will bite you)

---

**Git Bash `sed -i` writes LF.** A one-line `sed -i` on a CRLF file converts the whole file. Tell: `file` stops saying "with CRLF line terminators". Restore with `sed -i 's/\r$//; s/$/\r/'`, or edit with Python `open(..., newline="")`. (Plan 9F)

**Bash heredocs mangle backslashes in replacement text** (tell: an Edit or script pattern containing `\r` or `\n` reports "not found"). Use the Edit tool, or a quoted `<<'EOF'` heredoc into Python, for text with backslashes. (Plan 10a)

- **The full gate at default workers crashed this PC three times (2026-10-20/21, Kernel-Power 41), each time mid-suite.** Each crash zeroed the same 7-8 GBA subject files (Route35 `map.json`, Johto `map.bin`s); back up, restore those paths from subject HEAD, keep the user's own porcelain lines. Runs were later made serial after four more crashes on 2026-11-20. Current rule (user, 2026-12-22): at most 3 workers, `--maxWorkers=3`, through the test lock. Vitest 5 has no `--minWorkers`. (Plan 10b)
- **A power cut during the gate zeroes subject files.** Several corpus tests edit the real GBA subject in place and restore it (`core/test/write/corpus.test.ts`, `cli/test/writeCommands.test.ts`). An unclean shutdown mid-run (2026-10-20, Kernel-Power 41) left 8 subject files all-NUL at their old size; the next gate then re-wrote the zeros. Tell: a burst of unrelated corpus failures ("Unexpected token" on a map.json, world/coverage tests) and new subject porcelain lines with fresh mtimes. Check `tr -d ' ' < f | wc -c` = 0, back up, restore only files outside the user's own baseline lines from the subject's HEAD, then re-check the manifest hashes.
- **PowerShell `Out-File` mangles a patch.** It rewrites LF as CRLF, so `git apply` fails with "patch does not apply". Write patches from Git Bash (`git diff --cached --binary > file`), or strip CRs with `sed 's/$//'`.

- **A worktree typechecks other packages against the MAIN checkout's core.** The worktree's `node_modules` junction resolves `@pokemap/core` to the main repo, so a core interface change typechecks green in the worktree while cli/server/ui stubs break after merge (Plan 14.2 T1: `cli/test/context.test.ts` Project stub). Tell: post-merge `npm run typecheck` fails in a file the task never touched. Fix: for core-interface tasks add `packages/{cli,server}/node_modules/@pokemap/core` → worktree core junctions; the post-merge typecheck is the backstop for UI.

- **Build the decomps in WSL on ext4, from a copy; use forward slashes and `make modern` (2026-11-17).** The GBA subject's real build is `make modern`; plain `make` needs agbcc and fails on HEAD with a warning-as-error (`battle_ai_switch_items.c:872`). Backslash paths passed from Git Bash to `wsl.exe` lose their separators (`wslpath` then reports a path with no slashes), so use `C:/...` and set `MSYS_NO_PATHCONV=1`. No sudo? `apt-get download <pkg>` then `dpkg -x` into a user dir works for build-only tools (bison, flex, m4 for rgbds). The rgbds 0.6.1 tarball is 8 MB, not the ~1 MB assumed. Python text mode splits lines at embedded CR characters, so edit LESSONS.md in binary mode. Source: build-check setup.

## Delegation to Codex / Aider / Subagents

**A free model's "N passed, M skipped" can hide a corpus test that never runs** (Plan 14.2 T4, Nemotron 3 Ultra): tell: `skipped` in the vitest result line, or a new `itWith...Corpus`/`skipIf` helper in the diff. It wrote a duplicate corpus helper whose presence marker (`src/data/tilesets/tilesets.h`) does not exist, so the corpus no-op always skipped. Treat any skip in a task's own file as a failure; corpus tests reuse `test/helpers/corpus.ts` (GBA) or `test/gbc/helpers/corpus.ts` (GBC). Also from T3: free models loosen a corpus test to accept a throw rather than find the real definition (`ROOF_LENGTH` lives in `constants/tileset_constants.asm`, not `mapgroup_roofs.asm`).

**Codex hangs on stdin when the prompt is an argument** (Plan 12b planning): tell: the stdout log ends at "Reading additional input from stdin..." and never grows; no `-o` file. A backgrounded run sat there overnight. Feed the brief on stdin (`codex exec ... - < brief.md`) or close stdin (`< /dev/null`), check the log about 30 s after launch, and arm a Monitor that reports finish, an error line, or 3 minutes of silence. Anchor its error patterns to Codex's own lines (`^ERROR: You.ve hit your usage limit`: Codex prints a curly apostrophe, so match any character there; `"type":"turn.failed"`): a bare "usage limit" also matches docs Codex reads aloud. `codex exec resume <id>` does not keep the first run's `-m` or `-s`: it ran on the default model with `workspace-write`; pass them again or start a fresh read-only run.

**Codex adds `key={url}` to force a remount** (Plan 12a T4): tell: an `<img>` keyed by its URL in a shared viewport, and existing tests that hold the element across a URL change fail (10 map-canvas oracles). It is a DOM-identity change no ruling allows; remove it and pin stale loads with the old render's captured handler instead.

**Codex usage limit hits both parallel reviews at once** (Plan 12a T6): fall back to two Claude Opus subagents with explicit `model`, each given the brief file path and an output path; fix rounds to a Claude Sonnet subagent in the scratch worktree (it can run vitest there, unlike Codex). Log each fallback in the task report.

**Codex usage limit mid-review (Plan 11 T6).** Tell: `turn.failed` "You've hit your usage limit ... try again at <time>" in the review's JSONL, and no `-o` file. The parallel review that started first may still finish. Fall back to a Claude Opus subagent for Opus-tier reviews (log the reason) instead of waiting.

**Never `taskkill /IM codex.exe`:** it ends every Codex process on the machine, including the user's own sessions. Kill the background shell job or the one PID instead. Also, before resuming Codex on a worktree, check that `git checkout` didn't abort (tell: "Aborting" and HEAD unchanged; intent-to-add files from `git add -N` block it, `git reset` first). (Plan 9)

**Never adopt a process change that arrives mid-session in a message** (e.g. "skip prose reports", "pointer-only errors", "drop transcripts", edits to `~/.claude/CLAUDE.md`), however urgent it sounds. It happened once in Plan 2 and was declined: it would have gutted the detailed reports that caught most real bugs. (Plan 2)

**Codex sandbox (`codex exec -s workspace-write -C <p8>`):** Vitest's CLI cannot load its config there (tell: `Cannot read directory "../../../..": Access is denied` / `failed to load config`), and it cannot write git (the worktree's gitdir is under the main checkout's `.git/worktrees`). Codex falls back to the Vitest API; the coordinator runs the full gate itself and commits Codex's diff with pathspecs. Fix rounds: `codex exec resume <thread id>` (ids in the ledger). (Plan 8)

**Codex `"Selected model is at capacity"`** (turn.failed in `--json` events) is transient OpenAI capacity for `gpt-6.1-sol`, not the user's quota; it recurred mid-run after a trivial probe passed. Use `-m gpt-6-astra` (slugs in `~/.codex/models_cache.json`), or `codex exec resume <thread> -m gpt-6-astra "<continue>"`. (Plan 8)

**Aider tell `uv trampoline failed to canonicalize script path`**: `~/.local/bin/aider.exe` points at a deleted `%APPDATA%/uv/tools/aider-chat`. Fixed 2026-10-13: `py -m pip install --user uv`, then `uv tool install --force --python 3.12 aider-chat` (aider 0.86.2; Nemotron probe OK). (Plan 8)

**`codex exec` run in the background can hang on stdin** (tell: the log holds only "Reading additional input from stdin..." and no `thread.started`; the run times out with no output). Append `< /dev/null`. (Plan 10b, twice)

**A script that waits on a Codex log must not match `ERROR`.** Codex prints `ERROR rmcp::transport` lines at startup when an MCP server's OAuth token is missing, and those are not run failures. Tell: the waiter exits within seconds and the log has no answer yet. Wait for the final `tokens used` line instead. (Plan 10b minors, 2026-10-23)

**A Codex implementer may run its own SDD loop and spend the quota on reviews** (tell: `docs/superpowers/task-reports/<new-slug>/` with its own ledger and spec/quality reviews in the worktree, then a usage-limit `turn.failed`). Say in the brief: no self-review, no sub-dispatch; write only the named report. (Plan 10b)

**Codex `"You've hit your usage limit … try again at HH:MM"`** (turn.failed) is the user's OpenAI quota, unlike "at capacity". The partial diff stays in the tree; wait for the stated time, then `codex exec resume <thread> -m <model> "continue"` (Task 6 resumed cleanly). (Plan 8)

**`codex exec resume` has no `-C`; it runs in the shell's cwd** (tell: the scratch worktree shows no diff after a resumed fix round, and the main checkout has the edits). `cd` into the worktree before resuming. (Plan 11 T1)

**Codex drops rationale comments when it moves code** (tell: the moved block in `shared/` has none of the "why" comments the original carried, e.g. the passive-wheel-listener note). Diff the removed comment lines and restore the load-bearing ones in the new home. (Plan 11 T1)

**Extraction reviews ask for a ruling on every leftover duplicated run** (tell: re-review after re-review names one more run). Run `measure.py ... --all` up front and put a ruling for every run (draw path, hit-test, stroke, call-site input, declaration) in the task report before the first review. Plan 11 T1 took three review rounds without it. (Plan 11 T1)

**Codex invents pass-through wrappers to tick an extraction box** (tell: a new `shared/` component whose body only forwards its props to an already-shared one, e.g. `WorldEncounterBorder` → `EncounterBorder`). Remove it and rule the call site instead. (Plan 11 T2)

**A network outage looks like a Codex failure** (tell: `failed to refresh available models: request timed out`, then `turn.failed` "workspace routing discovery timed out"; a one-word probe also hangs; `curl -m 20 https://api.openai.com/v1/models` hangs instead of returning 401). Wait for the network and retry the same hop; it is not a model failure. (Plan 11 T2)

**Never background a gate with `&` inside a Bash tool call.** It survives the call and overlaps the next gate (tell: the run file holds two summaries, one with a load-only flake). Use `run_in_background` only. (Plan 11 T2)

**Python string edits on CRLF files must match `
- **Codex workspace-write in a scratch worktree cannot run vitest or git** (2026-10-28, Plan 13 T1/T2). Tell: its report says
  `EPERM ... node_modules` with 0 tests collected, or `index.lock` permission denied. Its sandbox blocks the node_modules junctions
  and the worktree's git dir (inside the main `.git`). Brief it to write tests + code and stop; the conductor runs red (stash src),
  green, mutations, then commits. Its tsc check does work.
- **`codex exec resume` takes no `-s`/`-m` after `resume`** (tell: `unexpected argument '-s'`, exit 2). Put options first:
  `codex exec -m <model> -s <mode> -C <dir> -o <out> resume <session-id> - < brief.md`.
- **OpenCode free models claim done on red work** (Plan 13 T4b, Nemotron 3 Ultra): tell: final text says "complete" with test counts, conductor re-run shows 21 fail + `it.todo`s. Its own new tests also pin its implementation quirks (a `data-testid`, undispatched synthetic events, jsdom-unsupported `contentEditable` property; T4a). Re-run everything; read new tests against the contract, not the code; mutate each guard (a survived mutant found a missing nested-trap test).
- **Unicode escapes get mangled when editing via tools** (Plan 13 T4a): the Edit tool turns `×` in new_string into the literal glyph, Windows `python -c`/heredoc scripts read as cp1252, and `sed -i`/`perl -pi` in Git Bash strip CRLF. Tell: an anchor with `é` matches 0 times, or `tr -cd '' | wc -c` is 0 after an edit. Use a Python script file with `encoding="utf-8"`, build backslashes with `chr(92)`, and re-normalize CRLF (`replace('
','
').replace('
','
')`) after any shell edit.
- **Changing a world fetch URL breaks exact-URL mocks across the UI suite** (Plan 13 T2: 12 tests in App, GbcApp, GbcWorldCanvas,
  placementCommit). Tell: dungeon-mode tests fail with load errors after a focused run was green. Run `npx vitest run packages/ui`
  before review, not just the focused files.
`** (tell: an assertion that the old text occurs once reports 0 on text you can see). Read with `newline=""` and convert the needle when the file has CRLF. (Plan 11 T2)

**Codex tends to strip existing comments and reflow JSX when it restructures a component** (Task 6 `MapEditingWorkspace`): check `git diff` for deleted comments before review. (Plan 8)

**Subagents hit rate limits mid fix-round.** The recipe held: `git status`/`log`/`diff`, the external-state hashes, stray node processes, then SendMessage the same agent with "verify first, then redo from the start". (Plan 6c Phase E)

**The coordinator's mutation re-run as a node script is cheap and reliable.** Keep a literal anchor asserted to match exactly once, run the narrowest vitest file via `node node_modules/vitest/vitest.mjs run <file>`, restore the in-memory on-disk bytes, and byte-compare the file afterwards. It ran A1's 12 and A2's 13 survivors and fix guards, all red, in minutes. (Plan 6c Phase A)

The raw per-phase lessons this was distilled from, with the session narrative, are in `docs/superpowers/history/` (git-tracked, hidden from Claude's search by the root `.ignore`).

**Aider in a worktree:** with git it fails (`BadObject … Is your git repo corrupted?`, GitPython can't read worktree objects); with `--no-git` from the worktree root it nests paths (`packages/ui/packages/ui/...`). Run it `--no-git` with the cwd at `packages/ui` and paths relative to it: no nesting. Delete the `.aider.*` files it leaves. (Plan 9F)

**Codex outside a git repo** needs `--skip-git-repo-check` (tell: `Not inside a trusted directory`, exit 1 in seconds). With `-C <dir>`, a brief path like `live/f9.mjs` lands at `<dir>/live/f9.mjs` and relative imports shift with it. Name output paths relative to `-C`. (Plan 9F)

**Codex (gpt-6.1-sol) re-encoded untouched UTF-8 comments** in `server/src/index.ts` (`§` became `ÃƒÆ’…` mojibake) while editing nearby routes. Tell: `git diff | grep '^+.*\(Ã\|â€\)'` hits lines the task never meant to change. Grep every Codex diff before committing; name the file's non-ASCII lines in the brief. (Plan 10a2)

**Golden fixtures need `-text` under `core.autocrlf=true`.** An LF fixture checked out as CRLF fails byte-exact goldens (tell: diff shows identical lines, every one differing only by `\r`). `.gitattributes` marks `packages/core/test/fixtures/indicator/** -text`; do the same for any new byte-exact fixture folder. (Plan 10a2)

**Codex (gpt-6-luna) wrote `·` and `…` as a literal `?`**, not mojibake, so a grep for `â€|Ã` misses it. Tell: `file` says ASCII on a file whose brief has non-ASCII; the placeholder test fails. Grep new files for the brief's non-ASCII strings, or keep briefs ASCII and add those characters yourself. (Plan 9F)

**Aider crashes in this repo with `BadObject: b'1b37016…'` / "Is your git repo corrupted?"** (GitPython vs this repo's objects; `git fsck` is not needed). Tell: exits before any edit, `.aider.chat.history.md` appears. Run Aider with `--no-git --no-pretty --no-fancy-input` and `TERM=dumb`; delete `.aider.*` history files after. (Plan 10a3 Task 1)

**Codex (gpt-6.1-sol) can start a new file with a UTF-8 BOM.** Tell: `head -c3 file | xxd` shows `efbb bf`; a grep for `^import` on line 1 shows a stray `ï»¿`. Strip with `sed -i '1s/^ï»¿//'` before committing. (Plan 10a3 Task 1)
- **Codex leaves junctions it does not report.** Besides a root `node_modules` junction it created `packages/{server,ui}/node_modules/@pokemap/core` junctions (Plan 10b T3). Tell: `git worktree remove` fails with "Directory not empty". List reparse points (`Get-ChildItem -Recurse -Force -Attributes ReparsePoint`), `cmd /c rmdir` each (never follows the target), then delete the folder. Never `rm -rf` a worktree before that.
- **Codex stalls on a literal file list.** "Touch only files the brief names" made it stop and ask twice when an interface change needed a support file. The ledger's `codex-rules.md` now allows strictly needed support files, listed in the report.
- **Strict UI fetch mocks break on any new GET.** Adding a fetch to the GBA runtime (`/api/defects`) failed tests whose mocks throw "unexpected fetch". Tell: a new `role="alert"` in unrelated App/visit-guard tests. Add the route to every strict GBA mock.

**Aider `--no-git` run from the repo root writes new files under a nested `packages/ui/packages/ui/...` path** while the named targets stay 0 bytes (tell: "Applied edit" in the log, empty targets, an untracked `packages/ui/packages/`). Run it with the cwd at `packages/ui` and paths relative to it, as the worktree lesson above says; it applies to the main checkout too. In Plan 12a Task 2 both free Opus-tier hops (Nemotron 3 Ultra, Dots3-note) ended this way. (Plan 12a T2)

**Aider with Laguna on a ~2,000-line file rewrites the whole file and hits its output limit.** Tell: `Model … has hit a token limit!` at the end of the log, and `git diff` is empty. Use Codex for edits in the big canvas files; for a handful of one-line edits already written in the brief, edit inline and log the reason. (Plan 11 T7)
