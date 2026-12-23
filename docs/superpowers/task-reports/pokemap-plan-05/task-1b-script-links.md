# Plan 5 row 1b: script links

Tier: Medium. It is an ordinary change across the server and the UI, and tests catch a wrong answer.

## What changed

- `GET /api/script-location/<label>` returns `{ file, line, path }` from the symbol index. Both handlers mount it. An unknown label gives 404, a malformed escape gives 400, and an index that cannot be built gives 500.
- `ScriptLink` shows the label and the "Open in editor" link in both event inspectors.
- A GBC local label is looked up as `<Map>_MapEvents.<name>`, which is the scope the defect check uses.
- A GBC `BGEVENT_ITEM` counts as a hidden item, so it shows no label row and sends no request.
- `PokemonIndicatorDialog.test.tsx` now uses a `"0"` script in its GBC fixture. Its `fetch` mocks answer by call order, and the new request took the first answer.

## Live check (2026-12-23, headless Playwright)

| Family | Selection | Link target | File on disk |
|---|---|---|---|
| GBC | NewBarkTown object 0, `NewBarkTownTeacherScript` | `maps/NewBarkTown.asm:72` | label on line 72 |
| GBA | LittlerootTown object 2, `LittlerootTown_EventScript_Boy` | `data/maps/LittlerootTown/scripts.inc:276` | label on line 276 |

Both links encode the spaces in the project path as `%20` and keep the drive colon. The link colour was set to the accent colour after this check.
