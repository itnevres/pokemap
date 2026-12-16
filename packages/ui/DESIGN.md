# PokeMap UI — Design System

Established in Task 20 (`packages/ui`), for Plans 2–4 to read rather than
re-derive. Brief this was designed against: a desktop map editor for a
1,209-map ROM hack, wrapped in Electron, used for hours at a stretch, mostly
at night. The user is a decomp hacker, not a consumer — the audience is one
person staring at metatiles, not a landing page visitor. Dense information
density and a canvas that dominates the screen both win over any amount of
visual flourish.

Produced with `frontend-design` (aesthetic direction, motion/spacing
judgement) and `ui-ux-pro-max` (`--design-system` and domain searches against
`style`, `color`, `typography`, `ux` for "developer tool / IDE / dense
dashboard"). The tool's own default match for "map" data pulled a
consumer-marketplace pattern (search-hero, vibrant block colours) — wrong
audience entirely, discarded in favour of its "Data-Dense Dashboard" /
"Developer Tool IDE" / "Developer Mono" results, which is what follows.

## Aesthetic direction

**Instrument-panel, not showroom.** Porymap and every serious map/level editor
converges on the same shape for a reason: a tool you stare at for hours needs
to disappear into the work. No hero sections, no illustrative colour, no
motion for its own sake. Colour is reserved for meaning (selection, warning,
event kind) so it stays legible instead of decorative. The one place this
project gets to be *interesting* rather than merely neutral is monospaced
type used with intent — hex ids, coordinates and counts get a distinct
typographic voice from labels and prose, because that split *is* the
information architecture: "this is data, this is chrome."

## Colour tokens

Dark is the primary/default theme — this is a night-work tool — but light is
first-class, not an afterthought, because Electron will happily launch into
whatever OS theme is active.

```css
:root {
  /* Dark (default) */
  --bg-canvas: #0a0e16;       /* the canvas viewport itself: darkest surface,
                                  so rendered map art reads with maximum
                                  contrast and never fights a lighter frame */
  --bg-app: #0f172a;          /* app chrome background */
  --bg-panel: #161f33;        /* sidebar / inspector panel surface */
  --bg-panel-raised: #1e293b; /* list rows, cards, toolbar */
  --bg-hover: #253552;
  --bg-selected: #2c4470;
  --border: #293b5c;
  --border-strong: #3d5480;

  --text-primary: #f1f5f9;
  --text-secondary: #94a3b8;
  --text-muted: #64748b;
  --text-on-accent: #071019;

  --accent: #22c55e;          /* selection, primary action — "run green" */
  --accent-strong: #4ade80;
  --warn: #f59e0b;
  --danger: #ef4444;

  /* Overlay semantics (Task 21+): each overlay kind keeps one hue for its
     lifetime across the whole app — grid, collision, elevation, events. */
  --overlay-grid: rgba(255, 255, 255, 0.16);
  --overlay-collision: rgba(220, 40, 40, 0.55);
  --overlay-elevation-low: #3b82f6;
  --overlay-elevation-high: #f97316;
  --event-object: #3ccb5a;
  --event-warp: #f0be28;
  --event-coord: #c850f0;
  --event-bg: #3ca0f0;

  /* Encounter gutter (Task 28): one hue per wild-encounter method, its own
     small semantic group -- not a reuse of the event-kind colours above,
     which already mean something else (object/warp/coord/bg event) and
     could co-occur on screen with these in principle. Not overridden in
     light mode, matching the event-kind and elevation tokens' own
     precedent just above: these sit on small swatches/borders, not body
     text, so a single value clears contrast in both themes. */
  --encounter-land: #65a30d;
  --encounter-water: #06b6d4;
  --encounter-rock-smash: #a8763c;
  --encounter-fishing: #6366f1;
  /* GBC-only method (Plan 6b Task 6): the other 3 GBC method-lens slugs
     (water, fishing, rock-smash) reuse the tokens directly above -- only
     headbutt is new. Not overridden in light mode, same reasoning as its
     3 siblings just above. Violet, checked against every other hue in this
     file (land/water/rock-smash/fishing above; warn/danger; the elevation
     blue/orange; the event object/warp/coord/bg colours below; and
     --connection-1..8) -- it sits in the one clear gap between the blue/
     indigo cluster and the purple/pink cluster, and never co-occurs on
     screen with the two closest of those (the connection-line palette is
     GBA-only dungeon mode; event-coord is Map view, not World view). */
  --encounter-headbutt: #a855f7;

  /* Species spotlight (Task 29): darkens every non-matching map so the
     hits read as lit by contrast, not by a colour of their own. Overridden
     in light mode below, matching --overlay-grid/--overlay-collision's own
     precedent -- a plain rgba() literal with no light-mode value was this
     file's only unthemed overlay colour until this task's own review
     caught it. */
  --overlay-spotlight-dim: rgba(4, 8, 16, 0.72);

  /* Multi-select move: selection outlines and the live marquee rect share
     one cyan hue, distinct from every other overlay token above (accent
     green, warn amber, danger red, elevation blue/orange) so a selected
     map's outline never reads as a lens tint or a conflict badge. */
  --overlay-selection: #22d3ee;

  /* Dungeon connection lines (Feature C): deterministic per-connection
     colour, assigned by a stable sort order (source map name, then the
     warp's own index within it), not randomised or hashed -- so the same
     connection reads the same colour across sessions without persisting
     anything (spec §5.5). Eight visually distinct hues, none reused from
     any other overlay token above (selection cyan, conflict/danger red,
     dive/emerge blue/orange, warn amber) so a connection line never
     misreads as one of those existing meanings. */
  --connection-1: #e879f9;
  --connection-2: #34d399;
  --connection-3: #fb923c;
  --connection-4: #60a5fa;
  --connection-5: #facc15;
  --connection-6: #f472b6;
  --connection-7: #2dd4bf;
  --connection-8: #a78bfa;

  --focus-ring: #60a5fa;
}

[data-theme="light"] {
  --bg-canvas: #e2e8f0;       /* still the darkest of the light-mode surfaces,
                                  same reasoning as dark: art over chrome */
  --bg-app: #f8fafc;
  --bg-panel: #f1f5f9;
  --bg-panel-raised: #ffffff;
  --bg-hover: #e2e8f0;
  --bg-selected: #dbeafe;
  --border: #cbd5e1;
  --border-strong: #94a3b8;

  --text-primary: #0f172a;
  --text-secondary: #475569;
  --text-muted: #64748b;
  --text-on-accent: #052e16;

  --accent: #16a34a;
  --accent-strong: #15803d;
  --warn: #d97706;
  --danger: #dc2626;

  --overlay-grid: rgba(15, 23, 42, 0.14);
  --overlay-collision: rgba(200, 30, 30, 0.5);
  /* Same near-black-slate darkening approach as dark mode's own value, just
     proportioned for a light background -- --text-primary's own dark value
     (#0f172a) at high opacity, not literal black. */
  --overlay-spotlight-dim: rgba(15, 23, 42, 0.65);
  --overlay-selection: #0891b2;
  --focus-ring: #2563eb;
}
```

`--connection-1` through `--connection-8` (Feature C): the dungeon
connection-line palette, cycled by index (`PALETTE[i % 8]`) over a stable,
deterministically-sorted connection order -- see WorldCanvas.tsx's own
`connectionLines` memo.

Colour is never the only signal: every overlay kind above pairs with a
distinct shape or label in its legend (Task 21), not colour alone, for
colour-blind users and for grayscale screenshots in bug reports.

## Typography

**Developer Mono pairing**: JetBrains Mono for anything that is *data* —
map/group names, hex ids, coordinates, counts, the `layout_version` figure —
and IBM Plex Sans for UI chrome — button labels, section headers, empty-state
prose. The split is load-bearing: a user scanning the tree for `0x3F` vs
`Route29` should feel the difference between an identifier and a label
without reading either.

```css
/* Self-hosted (packages/ui/public/fonts, OFL licences beside them): variable
   woff2, latin subset, declared with @font-face in src/styles.css. */

--font-ui: "IBM Plex Sans", system-ui, sans-serif;
--font-data: "JetBrains Mono", ui-monospace, "Cascadia Code", monospace;
```

Type ramp (dense UI: nothing here is a marketing headline, so the whole ramp
sits low):

| Token | Size | Weight | Use |
|---|---|---|---|
| `--text-2xs` | 11px | 500 | counts, badges |
| `--text-xs`  | 12px | 400 | secondary labels, hints |
| `--text-sm`  | 13px | 400 | default body / tree rows / table cells |
| `--text-base`| 14px | 500 | panel section headers |
| `--text-lg`  | 16px | 600 | page/app title only |

13px as the *default* (not 16px) is a deliberate departure from the general
"16px minimum for mobile body text" web guideline — this is a desktop-only,
mouse-and-keyboard, information-dense tool where Porymap's own UI runs this
small, and the audience is staring at it on a desktop monitor, not a phone.
Line height 1.4 throughout (not 1.5–1.75): dense list rows, not prose.

## Spacing scale

4px base unit, because 16px metatiles and 16px grid cells are the atomic unit
of every layout this tool will ever draw — a 4px scale divides them evenly at
every step, an 8px-only scale would not give a size between "none" and "half
a tile."

```css
--space-1: 4px;
--space-2: 8px;
--space-3: 12px;
--space-4: 16px;
--space-6: 24px;
--space-8: 32px;
--space-12: 48px;
```

Panel padding defaults to `--space-3` (12px); list rows default to
`--space-2` vertical / `--space-3` horizontal — dense enough that 1,209 map
names don't force excessive scrolling, loose enough that a 44px+ *click*
target still exists on the row as a whole even though the visible padding is
tighter (the row, not just the text, is the hit target).

## Layout shape

```
┌─────────────────────────────────────────────────────────┐
│ toolbar (--bg-panel-raised, --space-2 padding, 40px tall)│
├───────────────┬─────────────────────────────────────────┤
│               │                                         │
│  map tree     │              canvas                     │
│  (--bg-panel) │           (--bg-canvas)                  │
│  280px fixed  │     flex: 1, no upper bound,             │
│               │     min-width: 480px                     │
│               ├─────────────────────────────────────────┤
│               │ status strip (--bg-panel-raised, 28px;   │
│               │ GBC: 44px, two rows)                     │
└───────────────┴─────────────────────────────────────────┘
```

**Smallest supported window width is 1,024 px.** Under 1,032 px (280 + 480 +
272, the three declared minimums) the tree collapses to a toggle button in
the header and opens as a 280 px drawer over the canvas; Escape or choosing a
map closes it. One breakpoint serves every mode: World and Dungeon have no edit rail and
would fit at 1,024 px, but a single layout per width is kept.

**What the canvas is owed.** The canvas is the reason this tool exists —
every other panel is furniture around it. Concretely that means:

- The canvas region's width is `flex: 1` with no max-width; every other panel
  (tree, and the `.edit-rail` contents) is the one that gets a fixed width,
  never the canvas.
- The canvas never shrinks to fit its content at a fractional CSS pixel — it
  gets a whole-pixel size from its flex box and then draws at an *integer*
  device-pixel zoom (1×/2×/4×) inside that box, because a blurred metatile
  misrepresents the art. `image-rendering: pixelated` and nearest-neighbour
  canvas scaling are non-negotiable (Task 21).
- Collapsing the tree (below 1,032 px, where it becomes a 280 px drawer over
  the canvas) must never resize or reflow the canvas's internal render — only
  the layout box around it. The canvas owns its own zoom/pan state independent
  of how much screen it is currently given.
- The status strip is part of the canvas's contract, not the tree's: it
  always shows the current layout's `layout_version` and resolved split
  (Task 21 §9) because getting that number right is this entire project's
  reason to exist, and it must never be more than a glance away from the art
  it describes.
- The strip is a fixed height, so a long readout can never resize the
  viewport under the cursor (that would feed the ResizeObserver and re-blit).
  GBA: 28px, one row, the hover readout right-aligned and ellipsising when it
  runs out of room. GBC: 44px, two rows (its hover line is far longer), the
  readout flowing left after the status items. Both canvases carry
  `min-width: 0` on `.map-canvas` so a long readout never widens the column.

### Edit layout (Plan 9, D4/D5)

```
┌ toolbar: tools (icon + label) │ Undo Redo │ [Add Sign] │ Save │ Discard ┐
├ banners (event-op error, sign added, GBC edit error)                    ┤
├──────────────────────────────────────────────┬──────────────────────────┤
│                                              │ edit-rail (272 px)       │
│  canvas (flex: 1, no max width)              │ [collision palette]      │
│                                              │ metatile palette (flex)  │
│                                              │ inspector (≤ 50%)        │
└──────────────────────────────────────────────┴──────────────────────────┘
```

- **Rail** (`.edit-rail`, 272 px): order collision palette (Collision tool only) → metatile palette (always, flex, scrolls) → inspector (≤ 50 % height). Removed: `.app__metatile-strip`, `.app__collision-strip`, `.gbc-map-editing__rail`. Flex children `min-width: 0`.
- **Rail palette** (Plan 9F, addendum `specs/2026-10-15-pokemap-plan-9-palette-addendum.md`): always shown; a pick while another tool is active only sets the stamp. One frame for both families (`shared/PaletteFrame.tsx`): a pinned header (GBC caption, Selection box with the picked stamp at palette scale, hex search, Follow hover) above `.palette__scroll`, the only scroller. Cells abut (no gap, border or radius) in the tileset's own rows (GBA 8, GBC 4: Polished Map's width), folded into two newspaper columns (`shared/FoldedGrid.tsx`): GBA 2 x 8 x 16 px, GBC 2 x 4 x 32 px. The fold (`shared/paletteFold.ts`) cuts after the pixel-identical row nearest the middle (`shared/useUniformRows.ts`), or GBA's primary/secondary boundary, ignoring a cut more than a quarter of the rows from the middle, else at the middle; one column while searching. A GBA drag-select whose ends sit in different columns selects nothing. Picked = inset accent ring, hovered = inward dashed outline, so both read on abutting cells.
- **Toolbar** (D5): each tool is an inline SVG icon (`components/toolIcons.tsx`) plus its capitalised label (`Pencil`, `Rect`, `Bucket`, `Dropper`, `Shift`, `Collision`, `Sign`, `Edit block`), tooltip `Label (Key)`; disabled tools keep their reason title instead. Undo/Redo tooltips `Undo (Ctrl+Z)` / `Redo (Ctrl+Y)`.
- **Shortcuts** (R1): P R B I S C G K; Ctrl/Cmd+Z undo; Ctrl/Cmd+Y and Ctrl/Cmd+Shift+Z redo. Ignored when `defaultPrevented`, target is input/textarea/select/contenteditable, an `[aria-modal="true"]` element exists, a letter key has any modifier (Ctrl, Meta, Alt, Shift), the tool is absent or disabled, or Undo/Redo is unavailable. Handled keys call `preventDefault`.
- **Sign editor**: Sign is a non-paint tool in both families. A tile click opens an anchored, modal popover with free, map-name, and species modes. Server validation owns final wrapping and character checks; a refusal remains visible in the editor. Hand-edited signs expose forceful Overwrite and Free text choices. The Save dialog lists protected linked signs under Linked signs and re-plans after Refresh or Unlink before allowing commit. The popover (`.sign-editor`) is 300 px wide and
  scrolls past `100vh - 16px`. It opens below a tile in the upper half of the window and above one in the lower half,
  with `left` clamped inside the window. Known gap: linked modes preview a placeholder, not the generated text (F2).
- **GBA hover-link** (R2): `metatile-palette__cell--hovered`, GBC's hover token pair.
- **Follow hover switch** (R4): both palettes scroll the hovered cell into view only while the shared "Follow hover" switch is on. One hook (`shared/useFollowHover.ts`), one switch (`shared/FollowHoverSwitch.tsx`), identical in both families. Default on; remembered in `localStorage` key `pokemap.palette.followHover`, every read/write in try/catch (falls back to on).
- **Fit shortcut** (R5): **F** fits the current view (Map, World, Dungeon; both families) by calling that canvas's own Fit action, and only while its Fit button is shown and enabled. Same ignore rules as R1 (one shared `shared/shortcutGuard.ts`); F with any modifier is ignored (Ctrl+F stays the browser's find). Every Fit button is labelled `Fit` (World view's "Fit world" (GBA) and "Fit all" (GBC) are renamed; user ruling 2026-10-14) and has the tooltip `"Fit to screen (F)"`. In-context editing: Fit (button and F) fits the map being edited, exactly as Map view's Fit does (stepped zoom, `fitWithBand`), in both families -- the world canvas calls the chromeless map canvas's own `fit`, registered through `useWorldContext` -- and while the context map is still loading, Fit is disabled.

## Motion

Minimal and functional only: 150ms ease-out on hover/focus state changes,
nothing else animates by default. `<details>` open/close uses the browser's
native behaviour (instant) rather than a custom expand animation — with up to
28 groups and 1,209 rows, an animated reflow on every toggle would be a
performance tax during exactly the interaction (browsing the tree) this
screen exists to make fast. Respect `prefers-reduced-motion` throughout.

## Accessibility baseline

- Every interactive control reachable by keyboard in visual tab order; no
  keyboard traps.
- Visible focus ring (`--focus-ring`, 2px, `outline-offset: 2px`) on every
  focusable element — never `outline: none` without a replacement.
- Colour is never the sole carrier of meaning (see overlay note above).
- Contrast: body text against panel/app backgrounds targets at least 4.5:1 in
  both themes; the palette above was chosen to clear that bar directly
  rather than relying on opacity tricks that quietly fail it.
- Selection state (`aria-current`) is expressed in the DOM, not just via a
  CSS class, so assistive tech gets it for free — established by `MapTree`
  in this task and expected of every later selectable-list component.

## What this task actually built

`MapTree` renders `data-tree` as an accented list of `<details>` sections (one
per group, in `groupOrder`), a `data-tree__filter` text input that narrows
maps by substring match (case-insensitive, name only — see the plan-review
notes in Task 20's report for why group-name matching is deliberately out of
scope here), and a "no maps match" empty state per spec §9 rather than a
silently blank panel. Colours/spacing/type above are wired via CSS custom
properties in `src/App.tsx`'s stylesheet import; components consume the
tokens, never hard-coded hex.

Selection reveal (Plan 6c C2): on every change of the selected map the tree
reveals its row (expands the group if collapsed, `scrollIntoView({ block:
"nearest" })`), but not while the filter input has focus. A world-view single
click selects the map this way without jumping the view; a tree click, a lens
list entry, or entering World mode jumps to the selection.

## Project hub (Plan 6c A2)

`ProjectPicker` (`hub-picker*`), `ProjectSwitcher` (`hub-switcher__btn`, plus
`hub-picker--modal` on the `.warp-modal__panel` it opens) and
`SwitchConfirmDialog` (`hub-confirm*`) — the recent-projects/browse/typed-path
open UI and its header switcher button. `ProjectPicker` reuses
`.map-canvas__btn` for every button in it (folder rows, Up, breadcrumb, Open,
form submit) rather than inventing a second button look, and
`SwitchConfirmDialog` mirrors `SaveDialog`'s own `.warp-modal__backdrop`/
`.warp-modal__panel` shell exactly.

Family badges (`.hub-picker__badge--gba`/`--gbc`) reuse the two elevation
tokens, `--overlay-elevation-high` (orange) and `--overlay-elevation-low`
(blue) — already-themed, already-distinct hues (also used for warp dive/
emerge) borrowed purely to tell the two engine families apart at a glance,
not because either carries any elevation meaning here. `--unsupported`
entries get no colour, just `--text-muted`.

Every row holding a full filesystem path (`.hub-picker__path`,
`.hub-picker__entry-name`) gets `min-width: 0` on the flex item plus
`overflow-wrap: anywhere` or ellipsis — this app's established fix for a
long string inside a flex row (the former `.encounter-gutter__row`'s own precedent) —
so a deep path never blows out the row or the fixed modal width.

## Encounter border (Plan 6c B3)

`EncounterBorder` (`encounter-border*`) replaces the two per-family
"gutters" (GBA `EncounterGutter`, GBC `GbcEncounterGutter`) in both world
views. In the world views it is off by default behind its own `Encounters` toggle
(`aria-pressed`); its legend (`role="note"`) exists only while the toggle is on.

The single-map views (`MapCanvas`, `GbcMapCanvas`) mount the same border inside
`.map-canvas__viewport` in its controlled mode (`enabled`): no toggle or legend of
its own. The toggle is the last button of the Overlays group (per-map: it reads off
on a map switch) and its legend line is a `.map-canvas__legend-item` ("hover or
focus a sprite", "none on this map", or the fetch error as `role="alert"`). The side
is the first free of left, top, right, bottom by the map's connections, and `Fit`
reserves one band on that side.

- **One sprite per species** on a free side of each map: `.encounter-border__strip`
  (`--left`/`--top`/`--right`/`--bottom`) fills exactly the band beside the map
  (`bandRect`, B2's `pickBorderSide` picks the side, left, top, right, bottom,
  first free wins). Sprites are `min(32, band px)` square; a side that cannot
  fit them all shows `k-1` sprites and a `+N` chip (`.encounter-border__more`,
  a focusable button named "N more species" whose tooltip lists the hidden names).
- **Sprite tile:** each `.encounter-border__sprite` sits on a rounded
  `--bg-panel-raised` tile with a 1px `--border` edge, so GBC's opaque white
  front sprites read as a card rather than a hole (harmless behind GBA's
  transparent icons). `image-rendering: pixelated`; hover/focus swaps the edge
  to `--focus-ring`.
- **Dimming (GBC):** a species not encountered at the current time of day gets
  `.encounter-border__sprite--dimmed`: its `img` fades to `opacity: 0.4` (not
  the button, so the focus ring stays full strength) AND the button gets a
  dashed `--text-muted` outline, so the state is never colour or opacity alone;
  the accessible name says "<name>, not encountered at <time>". It is dimmed,
  never hidden. GBA has no `time`, so nothing is dimmed.
- **Zoomed out** (below the family's LOD zoom: GBA 4, GBC 8) a strip becomes one
  `.encounter-border__badge` count pill in the same band rect, `"{map} · {n}
  species"` in its own visible text (it is `pointer-events: none`, so a `title`
  could never show).
- **Tooltip:** a top-level sibling of the control and strips (never inside a
  strip: a strip is its own stacking context and would trap it under the
  legend), one `<span>` per line: name, one line per encounter row (label,
  percent, level, rate or bite), the `+` level-buff note, and "Not encountered
  at <time>" when dimmed. Cleared whenever its sprite could have moved (toggle,
  zoom, entries, time).
- **Tokens:** `--bg-panel-raised`, `--border`, `--border-strong`,
  `--focus-ring`, `--text-muted`, `--bg-selected`. The per-method
  `--encounter-*` hues stay for the coverage lenses; the border no longer
  colours by method.

## Coverage lens legend (Plan 6c C1)

- The active lens's legend is a **row below the world toolbar**
  (`world-canvas__legend-row`, styled like `map-canvas__legend`, in flow with no
  `position`), never a popover, so it covers nothing: an earlier popover sat on
  the viewport's own `Encounters` toggle. `LensPanel` is the four toggles only;
  both canvases render `LensLegend` with the same `lens` state, so no lens is
  ever active without its legend.
- **Lists.** Empty maps gets a "List them" / "Hide list" action opening
  `lens-panel__list` (`lens-panel__list-btn` per map, payload order); Unused
  species gets "Show list" / "Hide list" opening `lens-panel__list--species`
  (`lens-panel__species`: icon + display name, not clickable). A list starts
  closed on every lens change.
- A map entry jumps like a tree click (`onJumpToMap` -> the app's `selectMap`).
  Where no jump target exists (a dungeon view) the Empty maps "List them"
  action is not rendered at all (never a list of disabled entries); the
  informational Unused species list still works.
- Before `/api/coverage` lands the row reads "Loading coverage…" (no counts,
  lists or method key); the row has `aria-label="Coverage lens legend"`. Map
  entries and species names carry `title` (the cells ellipsise); singular
  counts read "1 map has" / "1 species appears".

## World context menu (Plan 6c E3)

- One menu for both world canvases (`WorldContextMenu`, `.world-context-menu`), replacing
  the badge-only conflict popup. Right-click a map body or a conflict badge, or press the
  ContextMenu key / Shift+F10 on the focused canvas (opens at the centre of the one
  selected map, map items only). Absolutely positioned inside `.world-canvas__viewport`
  and clamped to it by its measured size (8px inset).
- **Items.** GBA: "Open in Map view" (when `onOpenMap` is wired; App always wires it),
  "Edit here" (only when `onEditHere` is supplied), then "Accept conflict" /
  "Un-accept conflict" on a badge. GBC: "Open in Map view", an enabled "Edit here"
  when `onEditHere` is supplied (World mode, since Plan 7 Task 5b), then the conflict
  item. Dungeon mode omits "Edit here". Accepting only acknowledges the conflict; a failed save keeps the menu open and
  shows the dismissible `Could not update conflict:` toast.
- **Keyboard.** Opening focuses the first enabled item; ArrowDown/ArrowUp cycle the
  enabled items; Enter/Space activate; Escape or Tab closes and refocuses the canvas. A pointerdown
  outside the menu (a pan start included) or a wheel closes it. `useWorldContextMenu` (same file) is the
  shared glue; it swallows the one native `contextmenu` Chromium fires after a keyboard open (a canvas
  pointerdown disarms that, so real right-clicks are never swallowed). The hint uses `--text-secondary`.
- Shift+double-click on a map opens it in Map view in both families (in GBC it
  bypasses the warp-marker preview).
- **Tokens:** `--bg-panel-raised`, `--border-strong`, `--bg-hover`, `--text-muted` (disabled label), `--text-secondary` (hint).

## Map context menu (Plan 14.2 Task 14a)

- Right-clicking the editable map canvas (Map view and the in-context overlay, both families) opens the shared
  `WorldContextMenu` (`.world-context-menu`) with the single item "Edit block".
- It always suppresses the browser menu when the block editor is available; while an event is being placed it
  suppresses the browser menu but opens nothing.
- Disabled with the hint "Not a map cell" outside the map interior and "Wait for the current change to finish" while a
  session mutation is pending (checked when the menu opens and again when the item is chosen). A map switch closes it.
- Escape on it never exits in-context editing (any open context menu blocks the world's exit request).
- Choosing it opens the block editor dialog for that cell (`from: "map"`).
- Known gap: focus falls to the page after the menu or the dialog closes (the map canvas is not focusable); Task 16.

## Edit block tool and palette (Plan 14.2 Task 14b)

- A new toolbar tool, **"Edit block"** (key **K**), appended LAST in the toolbar order after Sign, in both
  families. It carries the usual inline-SVG tool icon and the `Label (Key)` tooltip. Its availability is gated by
  the `blockEditor` capability (`shell/adapter.ts`): `toolsFor` drops it when a family reports `blockEditor: false`,
  exactly as it drops Collision and Sign.
- The canvas tool shape is `{ kind: "editBlock" }`. A tool click maps to the SAME paint cell the map context menu
  uses (GBA 16 px metatile, GBC 32 px block -- never GBC's 16 px event step) and opens the block editor for it
  (`from: "map"`); it begins no stroke, paints nothing, posts nothing, selects and drags no event, and never pans.
- Nothing opens from the map or palette while a session mutation is pending ("Wait for the current change to finish").
  The map tool also opens nothing outside the map interior; event placement still wins over the tool, so while placing
  an event a click picks the event cell.
- Right-clicking a palette cell opens the same dialog for that block (`from: "palette"`) and never changes the
  palette selection (the GBA drag-select starts on the primary button only). With no `onEditBlock` wired, the
  palette cells carry no `onContextMenu` handler and the browser's own menu is untouched.
- The `from` value is only sent in the dialog's check/apply request body; a `{ block }` target loads by `block=<id>`
  instead of `x`/`y`.

## In-context editing (GBA, Plan 6c E4)

- Double-clicking a map body on the GBA World view (or the context menu's "Edit here")
  edits that map in place, with the world still visible around it. Shift+double-click and
  "Open in Map view" still switch to the Map view. A warp marker (warps on) keeps previewing
  its destination instead; GBC does the same since Plan 7 Task 5b (below).
- **One canvas, never remounted.** The World view is always hosted by `MapEditingWorkspace`;
  `active` only switches the chrome (Toolbar, strips, banners, `EventInspector`) on, around the
  same `WorldCanvas`. Its pan/zoom, image cache and toggles survive entering and leaving.
- **Overlay.** `.world-canvas__context` fills `.world-canvas__viewport` exactly: a dim layer
  (`--overlay-spotlight-dim`), a `chromeless` `MapCanvas` (no toolbar, status strip or overlay
  legend; transparent viewport via `.map-canvas--chromeless`), and a bar (`.world-canvas__context-bar`,
  top-left: map name, 1x/2x/4x, Done) on `--bg-panel-raised` / `--border-strong`. Because the stage
  box equals the world canvas box, `MapCanvas`'s controlled `view` is the world's own pan/zoom
  expressed in the composite's frame (`world/contextView.ts`); a wheel, drag or zoom button over the
  overlay moves the world in lock-step. Entering snaps the world once to 16/32/64 px per tile with the
  map's centre at the double-click point (or the menu's open point, else the viewport centre).
  The Grid/Collision/Events/Encounters toggles are not reachable here (the collision tool still forces
  its overlay), a known limitation.
- **Exits.** Done, Escape, or a double-click on the overlay outside the map all ask the app to
  leave. A clean session leaves; a dirty one opens the ordinary Save dialog and stays. A mode switch,
  a tree click or any other selection change leaves without a prompt (the session persists as it
  does today). Escape (a capture-phase window listener) is ignored when another handler took it, a context menu or a modal dialog is open, or the key came from a text field. Leaving context returns focus to the world canvas.
- **After a save** only the saved map's world tile is re-requested (`/api/render/<map>.png?v=<n>`).
- **Tokens:** `--overlay-spotlight-dim`, `--bg-panel-raised`, `--border-strong`, `--text-primary`.

## In-context editing (GBC, Plan 7 Task 5b)

The same design, ported: the classes, tokens and exits above are shared (`GbcWorldCanvas` reuses `.world-canvas__context*`
and `.map-canvas--chromeless`). Differences only:
- The host is `GbcMapEditing` with `active={false}` (canvas slot only) and a `renderCanvas` seam; the overlay canvas is a
  chromeless, controlled `GbcMapCanvas`. Entering by a plain double-click or the menu's enabled "Edit here"; Shift+double-click
  and "Open in Map view" still open the Map view. Dungeon mode has no "Edit here" (a double-click still opens the Map view).
- World zoom is px per BLOCK (native 32): the context snaps to 32/64/128, and its cap is 128 (32 outside). `contextView.ts` takes a
  `native` argument (16 for GBA, 32 for GBC); the composite origin is the 1-block border ring (`GBC_COMPOSITE_ORIGIN` = 32 px).
- After a save only that map's tile is re-requested, as `/api/render/<map>.png?time=<t>&v=<n>`.
- Known GBA deferrals carried over unchanged: the world toolbar is cramped at 1024 px wide, the Grid/Collision/Events/Encounters
  toggles are unreachable in context, and a tile is blank until its image loads.

## Shared modules (Plan 8)

Behaviour that both families need lives once, in `src/shared/` (plus `hooks/useGuardedFetch.ts`); the family files keep only
what really differs. Change a row's module, not its two consumers.

| Module | What it owns | GBA consumer | GBC consumer |
|---|---|---|---|
| `shared/useStrokeChain.ts` | one ordered begin/apply/end chain per stroke, visit retirement; `useStrokeChainRegistry` (App-level `onStrokeChain` + `strokeSettled`) | `MapCanvas`, `FamilyApp` | `GbcMapCanvas`, `FamilyApp` |
| `shared/useWorldContext.ts` + `WorldContextOverlay.tsx` | in-context view sync, exits, Escape, the overlay bar | `canvas/WorldSurface` (both families) | `canvas/WorldSurface` |
| `shared/useContextEditing.ts` | context map, exit-with-save, tile versions after a save | `FamilyApp` | `FamilyApp` |
| `shared/useEditSessionCore.ts` | session record keyed on map + seed, reply ordering (tickets), discard, markClean | `hooks/useEditSession` | `gbc/hooks/useGbcEditSession` |
| `shared/EditingWorkspace.tsx` | the editing shell's slots (`top`, the `.edit-rail` contents, canvas) | `MapEditingWorkspace` | `GbcMapEditing` |
| `shared/useVisit.ts` | per-map visit identity: render-phase reset + stale-callback guard | `hooks/useMapEditing` | `GbcMapEditing` |
| `shared/useBeforeUnloadGuard.ts` | the dirty-only `beforeunload` prompt | `FamilyApp` | `FamilyApp` |
| `hooks/useGuardedFetch.ts` | fetch-once data hooks with a stale-response guard (older, used well beyond this pair) | `useCoverage`, `useMapGroups` | `useGbcCoverage`, `useGbcGroups` |
| `shared/useFollowHover.ts` + `FollowHoverSwitch.tsx` | the shared "Follow hover" switch (R4) | `MetatilePalette` | `GbcMetatilePalette` |
| `shared/shortcutGuard.ts` + `shared/useFitShortcut.ts` | shortcut ignore rules (R1/R5) and the F fit-to-screen key | `Toolbar`, `MapCanvas`/`WorldCanvas` | `Toolbar`, `GbcMapCanvas`/`GbcWorldCanvas` |
| `shell/FamilyApp.tsx` + `shell/adapter.ts` | the one app shell; `EngineAdapter`, `Capabilities`, `FamilyRuntime`, `ShellSlots`; `toolsFor` | `gba/adapter.tsx` (`useGbaRuntime`) | `gbc/adapter.tsx` (`useGbcRuntime`) |
| `shell/useDungeonFilter.ts` | the open dungeon's map filter (cached when `dungeonFilterCache`) | `FamilyApp` | `FamilyApp` |

Plan 11 (consumers as of Plan 12b; `shared/useCanvasView.ts` and `shared/useTileVersionRefetch.ts` were deleted in Plan 12b):

| Module | What it owns | GBA consumer | GBC consumer |
|---|---|---|---|
| `shared/CanvasZoomBar.tsx` | the map Zoom group | `canvas/MapSurface` (both families) | `canvas/MapSurface` |
| `shared/OverlayToggleGroup.tsx` | the map Overlays group | `canvas/MapSurface` | `canvas/MapSurface` |
| `shared/LegendBar.tsx` | the map legend frame, Events items and Encounters item | `canvas/MapSurface`, `gba/mapSurface` legends | `canvas/MapSurface`, `gbc/mapSurface` legends |
| `shared/MapCanvasViewport.tsx` | the viewport mount: source image and stage canvas (handlers, `onImgError`, EncounterBorder) | `canvas/MapSurface` | `canvas/MapSurface` |
| `shared/LensOverlay.tsx` | per-map coverage lens entries and overlay markup | `canvas/WorldSurface` (both families) | `canvas/WorldSurface` |
| `shared/worldTiles.ts` | pure low-detail rendered-tile image builder | `canvas/useWorldTiles` | `canvas/useWorldTiles` |
| `shared/worldBadges.ts` | conflict badge size and centre geometry | `canvas/WorldSurface` (both families) | `canvas/WorldSurface` |
| `shared/useViewportMeasure.ts` | viewport resize measurement | `canvas/useStage` | `canvas/useStage` |
| `shared/WorldLensControls.tsx` | encounter-fetch alert, lens picker or its coverage error, lens legend | `canvas/WorldSurface` (both families) | `canvas/WorldSurface` |
| `shared/WorldConflictOverlays.tsx` | Conflict/Accepted legend items, conflict-badge tooltip, acceptance-error toast | `canvas/WorldSurface` (both families) | `canvas/WorldSurface` |
| `world/useConflictAcceptance.ts` `useConflictAcceptanceMenu` | acceptance state plus the context menu and "Edit here" snap point | `canvas/WorldSurface` (both families) | `canvas/WorldSurface` |
| `world/DungeonAutoLayoutSwitch.tsx` `WorldToolbarSwitch` | the world toolbar switches (Dungeon auto-layout, Warps, Connection lines) | `canvas/WorldSurface` (both families) | `canvas/WorldSurface` |
| `canvas/worldView.ts` `centredFit`, `singletonSizes`; `canvas/worldColours.ts` `themedLevelColorMap` | fit centring, singleton map sizes, themed level-curve colours (moved in Plan 12b) | `canvas/WorldSurface`, `gba/worldSurface` | `canvas/WorldSurface`, `gbc/worldSurface` |
| `shared/SpotlightOverlay.tsx` | species spotlight overlay markup | `canvas/WorldSurface` (both families) | `canvas/WorldSurface` |
| `shared/placementLedger.ts` | per-map placement versions and GET-snapshot reconciliation (F1-F5) | `canvas/WorldSurface` (both families) | `canvas/WorldSurface` |

Plan 14.1 (Add Event, both families; spec `2026-11-02-pokemap-plan-14-1-add-event-design.md`):

| Module | What it owns | GBA consumer | GBC consumer |
|---|---|---|---|
| `shared/AddEventBar.tsx` | the four Add buttons (Object, Warp, Coord, BG): labels = tooltips, disabled reasons, `aria-pressed` placement toggle; placement cancels on Escape, re-click, tool change and map switch | `MapEditingWorkspace` | `GbcMapEditing` |
| placement mode (`placing` prop of `canvas/MapSurface.tsx`) | while placing, a canvas click picks the event cell (origin-aware) and opens the dialog instead of painting | `MapEditingWorkspace` | `GbcMapEditing` |
| `shared/AddEventDialog.tsx` | the Add dialog: family fields from `gba/addEventFields.ts` / `gbc/addEventFields.ts` (adapter `addEventFields`), Existing / Copy / New script and flag/var toggles, client identifier checks, modal focus trap, document-level topmost Escape, in-flight lock | `MapEditingWorkspace` | `GbcMapEditing` |
| `shared/useEventOptions.ts` | project options plus per-map options (entry points, copyable scripts, this map's own staged flags/vars), invalidated after create/undo/redo | `MapEditingWorkspace` | `GbcMapEditing` |
| `shared/useEditSessionCore.ts` `createEvent` + `eventCreateBarrier` | one create request at a time; Save, Discard, undo, redo and map switch wait on it; refusal codes read from the body (create and redo) | `hooks/useEditSession`, `FamilyApp`, `SaveDialog` | `gbc/hooks/useGbcEditSession`, `FamilyApp`, `SaveDialog` |

Plan 12a (shared canvas core, map pair; spec `2026-10-24-pokemap-plan-12-shared-canvas-core-design.md`). `canvas/` holds
no family branch: engine facts (cell sizes, origin, overlays, event lists, encounter band, `skipFirstBlocksChange`) come
from the adapter. Each map canvas is now a thin wrapper (`MapCanvas`, `GbcMapCanvas`) plus a family adapter hook.

| Module | What it owns | GBA consumer | GBC consumer |
|---|---|---|---|
| `canvas/view.ts` | pure view math: screen/source transforms, `zoomAboutPivot` (stepped or continuous policy), `fitView` | `components/mapView`, `canvas/useStage`, `canvas/MapSurface` | `canvas/useStage`, `canvas/MapSurface` |
| `canvas/cells.ts` | pure cell math: `rawCell` (unbounded), `boundedCell` (`null` outside, never clamped), `cellRect` | `canvas/MapSurface` | `canvas/MapSurface` |
| `canvas/useRasterComposite.ts` | source-image readiness keyed by URL (a stale load never composites, P12-4g), overlay raster and stage decoration | `canvas/MapSurface` | `canvas/MapSurface` |
| `canvas/useStage.ts` | controlled view, wheel zoom, pan with pointer capture (P12-4a), once-per-map auto-fit, one fit entry | `canvas/MapSurface`, `canvas/WorldSurface` | `canvas/MapSurface`, `canvas/WorldSurface` |
| `canvas/mapSurfaceAdapter.ts` | the `MapSurfaceAdapter` contract a family builds each render | `gba/mapSurface` | `gbc/mapSurface` |
| `canvas/MapSurface.tsx` | the one map canvas: toolbar, legend, viewport, status strip; stroke chain (same-cell skip, P12-4b), event drag, sign/dropper picks, paint-version debounce (`v=` only when > 0, P12-4h), hover callback (P12-4l) | `components/MapCanvas` | `gbc/GbcMapCanvas` |
| `canvas/events.ts` | ordered event lookup (`firstEventAt`, `eventAt`) over the adapter's `[kind, list]` tuples | `gba/mapSurface` | `gbc/mapSurface` |
| `shared/MapStatusStrip.tsx` | the status strip's items, same classes, text and order (P12-4k) | `canvas/MapSurface` | `canvas/MapSurface` |
| `gba/mapSurface.tsx` `useGbaMapSurface` | GBA engine facts: 16 px paint and event cells, border origin, overlays and legends, paint bodies, hover readout | `components/MapCanvas` | — |
| `gbc/mapSurface.tsx` `useGbcMapSurface` | GBC engine facts: 32 px paint cell, 16 px event step, time-of-day encounter hint, overlays, paint bodies, quadrant readout | — | `gbc/GbcMapCanvas` |

Plan 12b (shared canvas core, world pair; same spec). Each world canvas is now a thin wrapper (`WorldCanvas`,
`GbcWorldCanvas`) over `canvas/WorldSurface.tsx` plus a family adapter. `canvas/` still holds no family branch: per-family
behaviour is a named adapter fact (`nativePx`, `warpOffset`, `borderNeighbours`, `shiftClickSelects`, `saveErrorPolicy`, ...).

| Module | What it owns | GBA consumer | GBC consumer |
|---|---|---|---|
| `canvas/worldView.ts` | pure world view math: zoom range as scale x native px and the in-context cap (P12-4j), continuous zoom about a pivot, `fitClusters`/`fitFilter`/`jumpFit` (full fill, P12-4m amended), LOD, projection, `warpHit`, `hitPlacement` | `canvas/WorldSurface`, `gba/worldSurface`, `components/WorldCanvas` (`computeFit` GBA defaults) | `canvas/WorldSurface`, `gbc/worldSurface` |
| `canvas/useWorldTiles.ts` | one rendered-tile entry per map, retention until the current URL decodes (P12-7), cache key drop, small LOD tile | `canvas/WorldSurface` | `canvas/WorldSurface` |
| `canvas/useWorldDrag.ts` | the world drag dispatcher: pan, map move, group move, marquee; ledger begin/commit/noop per gesture; capture and leave | `canvas/WorldSurface` | `canvas/WorldSurface` |
| `canvas/worldSurfaceAdapter.ts` | the `WorldSurfaceAdapter` contract (data hook, URLs, POSTs, fetchers, layers, facts) | `gba/worldSurface` | `gbc/worldSurface` |
| `canvas/WorldSurface.tsx` | the one world canvas: first-load fit (P12-4e), toolbar, legend, overlays, culling, badges, warps and lines (P12-4r/s), keys (P12-4n), jump (P12-4m/p/q/u), menus, context editing | `components/WorldCanvas` | `gbc/GbcWorldCanvas` |
| `canvas/worldColours.ts` | conflict diamond, percentile level ramp, themed ramp ends | `canvas/WorldSurface` | `canvas/WorldSurface` |
| `shared/EncounterBorder.tsx` | encounter border bands, badges and sprite strips (moved from `components/` in Plan 12b) | `canvas/MapSurface`, `canvas/WorldSurface` | `canvas/MapSurface`, `canvas/WorldSurface` |
| `gba/worldSurface.tsx` `useGbaWorld` | GBA facts: 16 px tiles, warp offset 1, world GET and ledger reconciliation, vertical-link triangles, `drawnByDefault` (indoor hidden), encounter summary | `components/WorldCanvas` | — |
| `gbc/worldSurface.tsx` | GBC facts: 32 px blocks, warp offset 1/2, time-of-day cache key, scoped border neighbours, Shift-click selects, per-map save errors | — | `gbc/GbcWorldCanvas` |

Plan 13 (warp destination popups, dungeon scope; spec `2026-10-28-pokemap-plan-13-warp-popups-design.md`). A resolved
warp marker's double-click (World and Dungeon, both families) opens the destination's full Map view workspace in a shell
popup (P13-1); closing it returns to the source map through the family's `leave` guard (P13-2).

| Module | What it owns | GBA consumer | GBC consumer |
|---|---|---|---|
| `shell/useWarpPopup.ts` | popup state `{ destination, source }`, open guard (switch prompt / Save dialog / popup open), close after `strokeSettled()` through `leave` back to the source, `ShellSlots.openWarpDestination` | `shell/FamilyApp` | `shell/FamilyApp` |
| `shared/WarpPopup.tsx` | the popup modal around `runtime.renderMap`: workspace-sized panel (`warp-modal__panel--workspace`), Close button, Escape owned by any dialog above it or a text field first, no backdrop close | `shell/FamilyApp` | `shell/FamilyApp` |
| `shared/dialogFocus.ts` | `trapDialogFocus` (Tab trap) and `useRestoreFocus` (render-time opener capture, restore only when focus fell to body, StrictMode-safe) | `SaveDialog`, `SwitchPromptDialog`, `SignEditor`, `PokemonIndicatorDialog`, `WarpPopup` | same |

Still per family, on purpose (Plan 8 Task 7 stop rule): the app shell is now one (`FamilyApp`), so per family means
*behind the runtime or a capability* (switch policy in `runtime.leave`, `switchError`, time of day, defects banner, sign
composer, `useMapEditing` vs `GbcMapEditing` state lifetimes), with D1-D3/D6/D8 moving them in Plan 10. The map canvases'
and world canvases' engine facts live in their adapters (Plans 12a, 12b); the dungeon and map-layout hooks stay per
family.
