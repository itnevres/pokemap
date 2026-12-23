# 14C-6b: `planNewGbcMap`

**Tier: High.** The output is written into game source, and a wrong plan assembles without an error.

**Routing:** the worker implemented this inline instead of delegating, because it is one new file at High tier on a small session budget. The spec and quality reviews went to Codex (`gpt-6.3-astra`, read-only, one run each), because the `agy` binary was not installed.

## What changed

- `packages/core/src/gbc/edit/newMap.ts` is the planner. It reads files and never writes.
- `packages/core/test/gbc/edit/newMap.test.ts` holds hand-written expected text on a small synthetic project, the refusal cases and the replaced-reader cases.
- `packages/core/test/gbc/edit/newMap.corpus.test.ts` covers the four directions and the golden `.asm` on a scratch copy of the GBC subject.

## Choices the card did not settle

- A copy source takes its own border block, not the neighbour's (the spec's "a copy source copies the layout's blocks and border only").
- Without a connection, header fields and the border come from the copy source. A blank source without a neighbour must give all of them, or it is refused with `INVALID_FORM`.
- Header overrides must fit their field: a value some map already uses, or a `const` from the file that defines that field (music may also carry `RADIO_TOWER_MUSIC`), only a used value for the environment, and `TRUE` or `FALSE` for `phoneFlag`.
- A shared file that is not valid UTF-8 is refused with `GENERATED_UNREADABLE`.
- A connection the world builder cannot place (a dangling constant anywhere) is refused with `NEIGHBOUR_UNSUPPORTED`.

## Mutation checks

All six were run against `newMap.test.ts` before the review fixes, which did not touch the mutated lines. Each was killed.

| Mutant | A failing test | Failed |
|---|---|---|
| Skip the neighbour's direction set | plans seven files with the hand-written text, and writes nothing | 8 |
| Reciprocal with the wrong sign | plans seven files with the hand-written text, and writes nothing | 1 |
| Skip the `.blk` | plans seven files with the hand-written text, and writes nothing | 3 |
| Constant and `maps.asm` line in different groups | plans seven files with the hand-written text, and writes nothing | 10 |
| Drop the dry parse | refuses GENERATED_UNREADABLE when maps.asm reads back wrong | 6 |
| Swap width and height | plans seven files with the hand-written text, and writes nothing | 8 |

## Review findings

Fixed: `TILESET_LENGTH` accepted as a tileset; label/constant cross-collisions and `map_const`-derived names not refused; non-UTF-8 bytes rewritten; unchecked header overrides; a dangling constant throwing out of the planner; this report missing. A re-review of the fix then found overrides taking another field's constant, a valid music expression refused, and a missing `tileset_constants.asm` throwing. All three are fixed. A third pass found that matching by prefix alone still took unrelated constants and depended on how `RADIO_TOWER_MUSIC` is defined; values are now read from each field's own constants file. A fourth pass found `MUSIC_MAHOGANY_MART` (a `DEF`) refused, so values already in use are accepted.

Not fixed:

- The replaced-reader cases (a dropped flags argument, reversed connection lines) need a reader that is deliberately wrong. Line order is the patcher's job and has its own test.
- A project with no `data/maps/scripts.asm` throws `ENOENT`, as the GBA planner does for a missing shared file.

## Left open (outside the card's size and value rulings)

- A tileset override keeps the neighbour's border and fill block ids, which may be outside the new tileset's block count.

## Driver review fix

- `NAME_TAKEN` missed the constants that `constants/` macros build from their argument (`trainerclass`, `shift_const`, `add_tm`, `add_hm`, `add_mt`, `add_tmnum`, `newgroup`, `endgroup`), and the `DEF`s and `const`s of `constants/*.inc`. `macroConstants` in the planner now collects them. A one-off run on a scratch copy of the GBC subject refused all the reviewer's cases.
- A connection where either map has a side under `MAP_CONNECTION_PADDING_WIDTH` (3) is still planned, and now carries the warning `SIDE_UNDER_PADDING`. The build check in WSL (14C-10) is the place to confirm what the engine does with such a strip.
