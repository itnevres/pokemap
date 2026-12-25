# Card gbc-palette-height: the block palette in the right rail keeps a usable height

Tier: Medium. The change is rail layout across both families, and tests and a live check show a wrong result.

## Change

- The palette's scroll area has a 160 px minimum inside the rail.
- The panels below the palette (patterns, terrain, add-event bar, event inspector) sit in one `.edit-rail__lower` wrapper. It takes at most half the rail and scrolls.
- The rail itself scrolls only when the minimums do not fit. This did not happen in any measured state.
- The open header panel can shrink to 32 px.

The markup changed because CSS alone could not do it. A scrollbar on the whole 272 px rail would take width from the palette's 256 px of columns.

## Live check

Headless Playwright on scratch copies of both projects (GBC `TeamRocketBaseB1F`, GBA `PetalburgCity`). Values are the height of the palette's scroll area in px. In every measured state a palette cell was clicked and shown as selected, the palette did not overlap the lower panels, and the rail stayed 272 px wide.

| State | GBC 1500x950 | GBC 1024x768 | GBA 1500x950 | GBA 1024x768 |
|---|---|---|---|---|
| Patterns and one brush listed, event selected | 221 | 160 | 160 | 160 |
| Header panel open, event selected | 160 | 160 | not measured separately | not measured separately |
| Brush editor open, event selected | 221 | 160 | 160 (with collision palette) | 160 (with collision palette) |
| Brush editor and header panel open, event selected | 160 | 160 | 160 (with collision palette) | 160 (with collision palette) |

The GBA header-panel state without the editor was not measured. The editor-and-header state covers it with more content.

Keyboard: tabbing through the rail at 1024x768 never focused a hidden control (GBC 136 stops, GBA 500 stops, the loop's limit).

At 1024x768 with the editor and the header panel both open, the header panel is small (35 to 50 px) and scrolls.

Screenshots of the reported case (brush editor open, 1500x950):

- Before, scroll area 0 px: `gbc-palette-height-before.png`
- After: `gbc-palette-height-after.png`
- GBA after: `gbc-palette-height-gba-after.png`

## Incident: the first GBC run wrote to the real subject

`serve.ts --gbc <path>` ignores the path and opens `gbc.projectPath` from `pokemap.config.json`. The first GBC live check therefore ran against `C:/Programming Projects/pokecrystal-PerfPlus`, not a scratch copy.

- It created `pokemap/patterns.json` and `pokemap/terrain-brushes.json` there, holding only the run's three patterns and one brush.
- No map was saved, and `git status` showed only those two files.
- Both files and the empty `pokemap/` folder were removed, and `git status` is clean.

The GBC check and both GBC screenshots were then redone on a scratch copy, opened as a positional path without `--gbc`. The GBC numbers above come from that run and match the first one. Future live checks should not use `--gbc` with a scratch path.
