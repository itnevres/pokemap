# Brief 19-7: Trainer field modes and party editor (UI)

Worktree: `C:\Programming Projects\PokeMap\.claude\worktrees\trusting-wescoff-155cbc` (branch `claude/plan-19-7`). Plan: `docs/superpowers/plans/plan-19-new-trainers.md` Task 19-7. Spec: `docs/superpowers/specs/2026-12-06-pokemap-plan-19-new-trainers-design.md` (N4, N6, N7, N8, N10).

Do not run vitest, npm test, typecheck or builds; the orchestrator verifies. Do not touch `.codex/`, `.agents/` or any subject repo. No new global keyboard shortcut. Never loosen a check to make a test pass. Report unrelated bugs instead of fixing them. At 80 tool calls stop, commit what passes, and report what is left.

## What exists already (merged by 19-5 and 19-6)

- `EventOptions` (core `addEvent/types.ts`) has `trainers: {id,label,copyable?: true | {reason}}[]`, `species: string[]`, `moves: string[]`, `items: string[]`, and (new, GBA only, optional) `trainerHeadroom?: number` (spare trainer ids, already net of staged trainers). `copyable === undefined` counts as copyable (older fixtures); only `{reason}` disables a source.
- Trainer ids: GBA `TRAINER_X`; GBC `CLASS,NAME`.
- `GET /api/trainer-party/<encodeURIComponent(id)>` -> 200 `TrainerParty` (type in core `addEvent/types.ts`): GBA `{family:"gba",id,kind,members:[{species,lvl,iv,heldItem?,moves?}]}`; GBC `{family:"gbc",id,kind,members:[{level,species,item?,moves?}]}`. 409 `{error,reason}` unsupported, 404 unknown, 400 malformed. Errors are thrown by `useEventOptions`'s `request` as `Error(body.error)`.
- Party kinds: GBA `NO_ITEM_DEFAULT_MOVES` (species, level, iv), `ITEM_DEFAULT_MOVES` (+ item), `NO_ITEM_CUSTOM_MOVES` (+ 4 moves), `ITEM_CUSTOM_MOVES` (+ item + 4 moves). GBC `NORMAL` (species, level), `MOVES` (+ 4 moves), `ITEM` (+ item), `ITEM_MOVES` (+ both). GBC has no IV field. The kind cannot be changed (N4).
- Form request shape (`AddEventForm.newTrainer`): GBA `{from, constant, name, party:[{species, lvl, iv, heldItem?, moves?}]}`; GBC `{from, constant, name, party:[{level, species, item?, moves?}]}` (`heldItem`/`item`/`moves` present only when the kind has them; moves are exactly four constants). `from` is the source trainer id. GBA `constant` is the full `TRAINER_X`; GBC `constant` is the bare `X`. With `newTrainer` set, `form.fields.trainer` must be omitted. The builder sets the object's trainer itself.
- Dialog: `packages/ui/src/shared/AddEventDialog.tsx` (`EventForm`, `SelectField`, `source()` rendering of Use existing / Copy from / New for flag, script, texts). Fields per family: `packages/ui/src/gba/addEventFields.ts`, `packages/ui/src/gbc/addEventFields.ts`. Options fetching: `packages/ui/src/shared/useEventOptions.ts`. Existing dialog tests: `packages/ui/test/shared/AddEventDialog.test.tsx` (helpers `options(family)`, `network(extra, project)`, `standalone(kind)`, `change(label, value)`, `add()`, `tick()`).

## DOM contract (tests and implementation both follow this exactly)

Object type select (`aria-label="Object type"`) option for value `trainer` is now labelled "Trainer" (was "Existing trainer").

Mode select, trainer objects only (`kind === "object" && objectType === "trainer"`):
- `<select aria-label="Trainer source">` with options `existing` ("Use existing") and `new` ("New trainer"). Not rendered for npc, itemball, warp, coord, bg. Default `existing`. In `existing` mode the page is exactly as today (the `Trainer` SelectField, `aria-label="Trainer"`).
- The `new` option is `disabled` when `options.trainerHeadroom === 0` (GBA).
- GBA with `trainerHeadroom` defined: a `<p role="status">` with text `N trainer ids left` (`1 trainer id left` for one; at 0: `No trainer ids left: raise MAX_TRAINERS_COUNT by hand (it shifts every system and region flag)`). Shown in both modes next to the mode select. GBC and undefined headroom: no such line.

New-trainer mode renders, in this order, inside the Trainer fieldset:
1. `SelectField` label `Copy from` (so `aria-label="Copy from"`, and `Search Copy from` over 20 options) listing every `options.trainers` id. Option text is the trainer's `label`; a trainer with `copyable: {reason}` is rendered `<option disabled>` with text `<label> (unsupported: <reason>)`. `SelectField` gets one new optional prop `optionDisabled?(value): boolean` (the existing `optionLabel` builds the text).
2. `<input aria-label="Trainer name">`: the display name. Value is forced to upper case as typed.
3. `<input aria-label="Trainer constant">`: derived from the name (`deriveConstant`) until the user edits it, then kept as typed.
4. When a source is picked: status `Loading party...` (`role="status"`) while the fetch is pending, then the party editor. After a failed fetch show the error in the form's existing `role="alert"` and leave the source unselected.
5. Party editor: `<fieldset>` legend `Party`. Per member `n` (1-based) a `<div role="group" aria-label="Member n">` containing:
   - `SelectField` label `Species n` (options `options.species`)
   - `<input type="number" aria-label="Level n">`
   - GBA only: `<input type="number" aria-label="IV n">`
   - if the kind has an item: `SelectField` label `Item n` (options `options.items`)
   - if the kind has moves: four `SelectField`s labelled `Move n.1` .. `Move n.4` (options `options.moves`)
   - `<button type="button" aria-label="Remove member n">Remove</button>`, disabled when only one member.
   Below the members: `<button type="button">Add member</button>`, disabled at 6 members. A new member is a copy of the last member.
6. One problem line, `<p role="status" className="add-event-dialog__problem">`, showing the first problem, or nothing when valid. Problems, in this order (text is asserted by tests exactly as written; `N` is the 1-based member):
   - name non-empty and not matching `^[A-Z0-9][A-Z0-9 .'-]{0,9}$`: `Name must be 1 to 10 characters: A-Z, 0-9, space, . ' -` (an empty name just keeps Add disabled, no message)
   - constant invalid: GBA (must match `^TRAINER_[A-Z0-9_]+$`) `Constant must be TRAINER_ followed by A-Z, 0-9 and _`; GBC (must match `^[A-Z][A-Z0-9_]*$`) `Constant must start with A-Z and use only A-Z, 0-9 and _` (an empty constant just keeps Add disabled, no message)
   - constant already taken (GBA: equals any `options.trainers[].id`; GBC: equals the part after the comma of any trainer id): `<constant> is already used`
   - level not an integer 1..100: `Member N: level must be 1 to 100`
   - GBA iv not an integer 0..255: `Member N: IV must be 0 to 255`
   - species empty or not in `options.species`: `Member N: choose a species`
   - item needed and empty/not in `options.items`: `Member N: choose an item`
   - move needed and any empty/not in `options.moves`: `Member N: choose all four moves`

Add stays disabled in new mode until: a source is picked, its party has loaded (no pending fetch), the name is non-empty, and there is no problem. Switching mode back to `existing`, changing object type, or choosing another source resets the draft (party reloads from the new source; name and constant are kept when only the source changes). A fetch result that arrives after the source changed or the mode was left is ignored (same ticket pattern as `preview` in `EventForm`).

Submit in new mode: `form.newTrainer` as above built from the draft (level/iv converted to numbers, `heldItem`/`item`/`moves` only for kinds that have them); `form.fields` has no `trainer` key; texts, flag, script handled exactly as today.

## Files

Modify: `packages/ui/src/shared/AddEventDialog.tsx`, `packages/ui/src/gba/addEventFields.ts`, `packages/ui/src/gbc/addEventFields.ts` (trainer field gets `modes: ["existing","new"]`; defaults get `trainerMode: "existing"`), `packages/ui/src/shared/useEventOptions.ts` (add `party(id)` -> `Promise<TrainerParty>` using the same `request` and visit-staleness as `copy`/`text`; return it from the hook).
Create: `packages/ui/src/shared/TrainerPartyEditor.tsx` exporting:

```ts
export interface PartyMember { species: string; level: string; iv: string; item: string; moves: string[] }
export interface NewTrainerDraft { from: string; kind: string | null; loading: boolean; name: string; constant: string; constantEdited: boolean; party: PartyMember[] }
export const emptyDraft: NewTrainerDraft
export function deriveConstant(family: "gba" | "gbc", name: string): string      // GBA "TRAINER_" + name upper, runs of non [A-Z0-9] -> "_", trimmed of "_"; GBC the same without the prefix; empty name -> ""
export function kindShape(family: "gba" | "gbc", kind: string): { item: boolean; moves: boolean; iv: boolean }
export function draftFromParty(party: TrainerParty): { kind: string; party: PartyMember[] }
export function draftProblem(family: "gba" | "gbc", draft: NewTrainerDraft, options: EventOptions): string | null
export function newTrainerChoice(family: "gba" | "gbc", draft: NewTrainerDraft): NewTrainerChoice
export function TrainerPartyEditor(props: { family: "gba" | "gbc"; options: EventOptions; draft: NewTrainerDraft; disabled: boolean; onChange(next: NewTrainerDraft): void; onPickSource(id: string): void }): JSX.Element
```

`TrainerPartyEditor` renders items 1-6 above (the mode select and the headroom line live in the dialog). It is controlled: it never owns the draft. Member editing calls `onChange` with a new draft; typing in the name updates `constant` through `deriveConstant` unless `constantEdited`; typing in the constant sets `constantEdited: true`. For a GBA member without a held item/moves, `item` is `""` and `moves` is `["","","",""]`.
Tests: `packages/ui/test/shared/TrainerPartyEditor.test.tsx` (new), cases added to `packages/ui/test/shared/AddEventDialog.test.tsx`.

## Implementer notes

The failing tests are already committed and are the oracle: `packages/ui/test/shared/TrainerPartyEditor.test.tsx` and the new cases at the end of `packages/ui/test/shared/AddEventDialog.test.tsx`. Read them first; where this brief and a test disagree on a detail, the test wins, and say so in your report. Do not edit any test. Verify command (the orchestrator runs it): `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/ui/test/shared/AddEventDialog.test.tsx packages/ui/test/shared/TrainerPartyEditor.test.tsx"`. Existing dialog tests must stay green. Style only if needed: reuse existing `add-event-dialog__*` classes; a small rule for `.add-event-dialog__problem` in the UI stylesheet that already holds `.add-event-dialog__select` is fine.
