# Plan 17A: Walking preview

A shared 2D player walking preview using each engine's movement/collision rules and connected-map transitions. Unsupported rules are surfaced; the preview does not replace in-game testing. 3D rendering and full game emulation are outside this plan.

## Status

Open. Spec written: [2026-12-09-pokemap-plan-17a-walking-preview-design.md](../specs/2026-12-09-pokemap-plan-17a-walking-preview-design.md) (measurements, rulings W1-W14 and R-G/R-C rule lists, verification, questions with defaults). Not started.

## Depends on

- Plans 12, 14, 14B, 14C and 17 (D18); it may move up to any point after Plan 14C (D24e). It needs collision data, Plan 14C's connection maths and, for cliffs only, Plan 14B's later phase.
- Risk: high (movement correctness may look plausible while wrong).

## Binding decisions

- D18, D24e (text in [decisions.md](decisions.md)).

## Traps and pitfalls

1. **The walk grid differs by family.** GBA collision and elevation are per cell in the blockdata and the behaviour comes from the metatile (the map payload already resolves it per block, `server/src/gbaReadRoutes.ts:57-106`). GBC collision is four quadrants per block from the tileset's `*_collision.asm`, so the player steps on a grid twice as fine as the block grid (LESSONS, GBA / Porymap Quirks: "GBC event steps divide by two into block units").
2. **The fixtures are the oracle, and they are hand-derived.** That is a High trigger. Follow the encounter atlas: every rule cites the engine source by file and line (RESUME, GBC facts: "every probability is derived from engine asm"). The sources are PerfPlus `engine/overworld/player_movement.asm` with `constants/collision_constants.asm` and `data/collision/collision_permissions.asm`, and the GBA engine's player-avatar and object-movement code.
3. **A plausible stepper passes a casual look.** GBA elevation has special values and bridges; ledges are one-way; water needs Surf. The spec lists each rule as supported or shown as unsupported, and the acceptance names a map in each subject for each supported rule.
4. **An animated preview does not fit the redraw-on-change surfaces.** Player position kept in shell state re-renders everything under it (LESSONS, React). The preview draws on its own overlay canvas from a ref.
5. **Arrow keys are wanted twice.** Plan 14A's keyboard model may give them to a cell cursor. The preview is a mode that owns them while it is on.
6. **No code here depends on Plan 17.** It needs collision data, connections (Plan 14C's maths) and, for cliffs only, Plan 14B's later phase. Its place after Plan 17 is D18's order, not a dependency.

## Questions

All eleven questions are answered (2026-12-09): walking and Surf; objects block with a toggle; warps shown and opened by a button; Map view only; a connection crossing switches the open map through the normal save-or-discard switch with Walk staying on; the preview walks on the map as edited, unsaved paint included, with the neighbours' saved strips; instant move. A step onto a cell with unmodeled behaviour (ice, currents, slides, waterfalls, bikes, sideways stairs) is accepted as an ordinary step with a non-modal warning naming the rule; no forced movement is simulated in v1.

## Subtasks

Tiers, files and verification are in the spec's table. Handoff points after 17A-3 and after 17A-5a.

- 17A-1 the rule table with citations, the measured gaps and the hand-derived fixtures, per family (High, oracle).
- 17A-2 a pure GBA stepper and world builder in core (High).
- 17A-3 a pure GBC stepper and world builder (High).
- 17A-4 crossing a connection, both families (High).
- 17A-5a the read-only walk route (High).
- 17A-5b the Walk mode on the map surface: key ownership, overlay from a ref, click to place, crossing hand-off (High, canvas core).
- 17A-5c toolbar button, panel and status line, both families (Medium).
- 17A-6 live acceptance.
- 17A-7 final review.
- 17A-8 cliffs painted by Plan 14B's later phase (High; only after that phase has merged).
- 17A-9 after v1: forced-movement tiles (ice, currents, slides, waterfalls, spin) modeled with engine-verified fixtures (High).

## Acceptance

- Walkable and blocked terrain, directional blocks, supported ledges and elevation, Surf, object blocking and crossings agree with independently checked, cited engine fixtures in both families.
- Every not-modeled rule is listed, and a step onto its cell is an ordinary step with a non-modal warning that names it.
- Representative terrain and map seams are verified, each supported rule on a map named in each subject, including the later cliff phase when supported.
- Live acceptance (17A-6).
