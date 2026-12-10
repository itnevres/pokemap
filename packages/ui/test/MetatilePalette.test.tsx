import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import { MetatilePalette } from "../src/components/MetatilePalette.js";
import type { ThumbSignature } from "../src/shared/useUniformRows.js";
import { noteTilesetVersion, resetTilesetVersion } from "../src/shared/tilesetVersion.js";

let originalScrollIntoView: typeof Element.prototype.scrollIntoView;

beforeEach(() => {
  originalScrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  localStorage.clear();
  Element.prototype.scrollIntoView = originalScrollIntoView;
  vi.unstubAllGlobals();
});

const SPLIT = { version: "hns" as const, tiles: 640, metatiles: 640, pals: 7 };

describe("MetatilePalette", () => {
  it("renders one thumbnail per metatile up to primaryCount + secondaryCount, split-aware", () => {
    render(<MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={4} secondaryCount={3} onSelect={() => {}} />);
    // 4 primary (0-3) + 3 secondary (640-642) = 7 selectable thumbnails.
    expect(screen.getAllByRole("button", { name: /^metatile 0x/i })).toHaveLength(7);
  });

  it("shows the split boundary as a labelled divider naming the real primary count and layout_version", () => {
    render(<MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={4} secondaryCount={3} onSelect={() => {}} />);
    expect(screen.getByText(/640/)).toBeTruthy();
    expect(screen.getByText(/hns/)).toBeTruthy();
  });

  it("an id past the owning tileset's real count is struck through and not selectable", () => {
    // primaryCount=2 means ids 2..639 (up to split.metatiles) are past the
    // REAL primary count but still under the split boundary -- exactly the
    // Saffron_Temp shape (an id legal by split, illegal by real tileset
    // size). Render a small window so the test stays fast; pass a prop
    // limiting the visible id range for this purpose (see step 5's
    // component -- `visibleCount` overrides the rendered id set with a raw
    // 0..N-1 range specifically to force rendering into this gap for
    // testing; the default renders only real ids and never reaches here).
    render(<MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={2} secondaryCount={3} onSelect={() => {}} visibleCount={5} />);
    const outOfRange = screen.getByRole("button", { name: /metatile 0x2\b/i }) as HTMLButtonElement;
    // No @testing-library/jest-dom in this repo (confirmed: no matcher
    // extension anywhere under packages/ui/test) -- `toBeDisabled()` is not
    // a real chai assertion here, so this checks the DOM property directly,
    // the same way every other test in this repo reads plain attributes
    // (e.g. EncounterGutter.test.tsx's `toggle.getAttribute("aria-pressed")`).
    expect(outOfRange.disabled).toBe(true);
    expect(outOfRange.className).toContain("out-of-range");
  });

  it("clicking a valid metatile calls onSelect with a 1x1 stamp naming that id", () => {
    const onSelect = vi.fn();
    render(<MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={4} secondaryCount={3} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: /metatile 0x1\b/i }));
    expect(onSelect).toHaveBeenCalledWith({ width: 1, height: 1, cells: [{ metatileId: 1 }] });
  });

  it("dragging a rectangle of metatiles selects a stamp matching that rectangle's own shape and ids", () => {
    const onSelect = vi.fn();
    render(<MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={4} secondaryCount={3} onSelect={onSelect} columns={2} />);
    // With columns=2: ids 0,1 on row 0, ids 2,3 on row 1. Drag from id 0 to id 3 selects all four in a 2x2 stamp.
    fireEvent.mouseDown(screen.getByRole("button", { name: /metatile 0x0\b/i }));
    fireEvent.mouseUp(screen.getByRole("button", { name: /metatile 0x3\b/i }));
    expect(onSelect).toHaveBeenCalledWith({ width: 2, height: 2, cells: [{ metatileId: 0 }, { metatileId: 1 }, { metatileId: 2 }, { metatileId: 3 }] });
  });

  it("filters by hex id as the user types", () => {
    render(<MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={20} secondaryCount={0} onSelect={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: "0x1" } });
    // 0x1, 0x10-0x13 (16-19 decimal, within primaryCount=20) all contain "1" in hex form when matched as a substring of "0x1..".
    expect(screen.queryByRole("button", { name: /metatile 0x0\b/i })).toBeNull();
    expect(screen.getByRole("button", { name: /metatile 0x1\b/i })).toBeTruthy();
  });

  // Review fix: selectRect used to derive row/col straight from the raw
  // metatileId, which only works for a gapless 0..N-1 id run. `ids` jumps
  // from `primaryCount-1` straight to `split.metatiles` -- e.g. with
  // primaryCount=4, secondaryCount=3, columns=4, primary fills exactly one
  // row (ids 0-3) and secondary starts on the next visual row (640-642),
  // adjacent on screen but 636 apart by raw id. Dragging between them used
  // to produce a stamp spanning ids 504-647 (144 cells) -- none of which
  // the user could see or intended to select. This pins the fix: the
  // result must stay small and contain only ids actually on screen.
  it("a drag from the last primary id to the first secondary id produces a small rect, not one spanning the unused split gap", () => {
    const onSelect = vi.fn();
    // Plan 9F: 28 secondary ids (8 rows) keep the boundary far from the middle, so rows 0 and 1 share the left column.
    render(<MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={4} secondaryCount={28} onSelect={onSelect} columns={4} />);
    fireEvent.mouseDown(screen.getByRole("button", { name: "metatile 0x3" })); // last primary id
    fireEvent.mouseUp(screen.getByRole("button", { name: "metatile 0x280" })); // first secondary id (640 decimal)

    expect(onSelect).toHaveBeenCalledTimes(1);
    const stamp = onSelect.mock.calls[0]![0] as { width: number; height: number; cells: ({ metatileId: number } | undefined)[] };
    expect(stamp.width).toBeLessThanOrEqual(4);
    expect(stamp.height).toBeLessThanOrEqual(2);
    const ids = stamp.cells.filter((c): c is { metatileId: number } => Boolean(c)).map((c) => c.metatileId).sort((a, b) => a - b);
    expect(ids).toEqual([0, 1, 2, 3, 640, 641, 642, 643]);
    // The old bug's own failure signature: nothing from the unused gap
    // (real ids 4-639, none of them ever rendered) leaks into the stamp.
    expect(ids.every((id) => id < 4 || id >= 640)).toBe(true);
  });

  // Review fix, second angle: the same raw-id math also broke under an
  // active search filter, since a filtered `visible` list is non-contiguous
  // by value in general (not just at the primary/secondary boundary).
  // primaryCount=18 with query "1" filters to ids 1 (0x1), 16 (0x10) and 17
  // (0x11) -- a real 14-id gap (2..15) sits, unrendered, between the first
  // two matches. Dragging between the first two cells actually on screen
  // (adjacent visually, columns=1) must select only those two filtered
  // ids, not the hidden gap between their raw values.
  it("a drag while a search filter is active operates against the filtered visible list, not the full id space", () => {
    const onSelect = vi.fn();
    render(<MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={18} secondaryCount={0} onSelect={onSelect} columns={1} />);
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: "1" } });

    fireEvent.mouseDown(screen.getByRole("button", { name: "metatile 0x1" }));
    fireEvent.mouseUp(screen.getByRole("button", { name: "metatile 0x10" }));
    expect(onSelect).toHaveBeenCalledWith({ width: 1, height: 2, cells: [{ metatileId: 1 }, { metatileId: 16 }] });
  });

  // Follow-up 6: MetatilePalette had no notion of a currently-selected cell
  // -- a pick worked (fed onSelect) but was invisible. `selected` is a
  // purely visual echo of App.tsx's own currentStamp, same controlled-prop
  // shape CollisionPalette's own `selected` already uses.
  it("highlights the cell whose id is in selected.cells, and no other", () => {
    render(
      <MetatilePalette
        layoutName="Test_Layout" split={SPLIT} primaryCount={4} secondaryCount={3}
        onSelect={() => {}} selected={{ width: 1, height: 1, cells: [{ metatileId: 1 }] }}
      />,
    );
    const picked = screen.getByRole("button", { name: /metatile 0x1\b/i }) as HTMLButtonElement;
    expect(picked.getAttribute("aria-pressed")).toBe("true");
    expect(picked.className).toContain("metatile-palette__cell--selected");
    // Regression guard: an <img> is natively draggable by default, which in
    // a real browser fires dragstart/dragend instead of a same-cell
    // mousedown -> different-cell mouseup pair, silently breaking
    // selectRect's own drag-to-select entirely (confirmed live, invisible
    // under jsdom's fireEvent.mouseDown/mouseUp, which has no native-drag
    // concept) -- pins the fix so a future cleanup of this <img> tag can't
    // silently drop the prop and reintroduce it.
    expect(picked.querySelector("img")!.draggable).toBe(false);

    const notPicked = screen.getByRole("button", { name: /metatile 0x2\b/i }) as HTMLButtonElement;
    expect(notPicked.getAttribute("aria-pressed")).toBe("false");
    expect(notPicked.className).not.toContain("metatile-palette__cell--selected");
  });

  // Regression guard, not just "doesn't crash": omitting `selected` (or
  // passing null, App.tsx's own initial currentStamp value) must not mark
  // ANY cell as selected.
  it("shows no cell as selected when selected is omitted or null", () => {
    const { rerender } = render(
      <MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={4} secondaryCount={3} onSelect={() => {}} />,
    );
    for (const btn of screen.getAllByRole("button", { name: /^metatile 0x/i })) {
      expect((btn as HTMLButtonElement).getAttribute("aria-pressed")).toBe("false");
    }

    rerender(
      <MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={4} secondaryCount={3} onSelect={() => {}} selected={null} />,
    );
    for (const btn of screen.getAllByRole("button", { name: /^metatile 0x/i })) {
      expect((btn as HTMLButtonElement).getAttribute("aria-pressed")).toBe("false");
    }
  });

  // MetatilePalette is a controlled/uncontrolled mix: it calls onSelect, but
  // the actual highlight only moves once the PARENT re-renders with a new
  // `selected` prop (App.tsx's own currentStamp, set from onSelect). This
  // simulates that parent round trip and confirms the OLD highlight clears
  // -- not two cells highlighted at once.
  it("moves the highlight to a newly selected cell once the parent re-renders with the new selected prop, clearing the old one", () => {
    const onSelect = vi.fn();
    const { rerender } = render(
      <MetatilePalette
        layoutName="Test_Layout" split={SPLIT} primaryCount={4} secondaryCount={3}
        onSelect={onSelect} selected={{ width: 1, height: 1, cells: [{ metatileId: 1 }] }}
      />,
    );
    const first = screen.getByRole("button", { name: /metatile 0x1\b/i }) as HTMLButtonElement;
    const second = screen.getByRole("button", { name: /metatile 0x2\b/i }) as HTMLButtonElement;
    expect(first.getAttribute("aria-pressed")).toBe("true");
    expect(second.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(second);
    expect(onSelect).toHaveBeenCalledWith({ width: 1, height: 1, cells: [{ metatileId: 2 }] });
    // A real click alone doesn't move the highlight -- this component holds
    // no selection state of its own -- so without a re-render the OLD
    // selected prop is still in effect here.
    expect(first.getAttribute("aria-pressed")).toBe("true");
    expect(second.getAttribute("aria-pressed")).toBe("false");

    // Simulate App.tsx's own re-render with the new currentStamp.
    rerender(
      <MetatilePalette
        layoutName="Test_Layout" split={SPLIT} primaryCount={4} secondaryCount={3}
        onSelect={onSelect} selected={{ width: 1, height: 1, cells: [{ metatileId: 2 }] }}
      />,
    );
    expect(screen.getByRole("button", { name: /metatile 0x1\b/i }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("button", { name: /metatile 0x2\b/i }).getAttribute("aria-pressed")).toBe("true");
  });

  it("highlightId marks exactly that cell as hovered (Plan 9 R2)", () => {
    const { container } = render(<MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={4} secondaryCount={3} onSelect={() => {}} highlightId={1} />);
    const hovered = [...container.querySelectorAll(".metatile-palette__cell--hovered")];
    expect(hovered).toHaveLength(1);
    expect(hovered[0]!.getAttribute("aria-label")).toBe("metatile 0x1");
  });

  it("scrolls the hovered cell into view while Follow hover is on (Plan 9 R4)", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { rerender } = render(<MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={4} secondaryCount={3} onSelect={() => {}} highlightId={null} />);
    expect(screen.getByRole("switch", { name: "Follow hover" }).getAttribute("aria-checked")).toBe("true");
    rerender(<MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={4} secondaryCount={3} onSelect={() => {}} highlightId={1} />);
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("does not scroll once Follow hover is switched off, and the switch shows off (Plan 9 R4)", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { rerender } = render(<MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={4} secondaryCount={3} onSelect={() => {}} highlightId={null} />);
    fireEvent.click(screen.getByRole("switch", { name: "Follow hover" }));
    expect(screen.getByRole("switch", { name: "Follow hover" }).getAttribute("aria-checked")).toBe("false");
    rerender(<MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={4} secondaryCount={3} onSelect={() => {}} highlightId={1} />);
    expect(scroll).not.toHaveBeenCalled();
  });

  // Plan 9F: the pinned header, the two-column fold, the Selection box.
  const ids = (el: Element | null) => [...(el?.querySelectorAll(".metatile-palette__cell") ?? [])].map((b) => b.getAttribute("aria-label"));

  it("the header (Selection, search, Follow hover) sits outside the scroller", () => {
    const { container } = render(<MetatilePalette layoutName="L" split={SPLIT} primaryCount={16} secondaryCount={0} onSelect={() => {}} />);
    const pinned = container.querySelector(".palette__pinned")!;
    expect(pinned.querySelector('input[placeholder="Search by hex id…"]')).toBeTruthy();
    expect(pinned.querySelector('[role="switch"]')).toBeTruthy();
    expect(pinned.textContent).toContain("Selection · Nothing picked");
    expect(container.querySelector(".palette__scroll .metatile-palette__grid")).toBeTruthy();
  });

  it("folds 4 rows of 8 at the middle into two columns when no row is known uniform", () => {
    const { container } = render(<MetatilePalette layoutName="L" split={SPLIT} primaryCount={32} secondaryCount={0} onSelect={() => {}} />);
    expect(ids(container.querySelector(".palette__column--left"))).toHaveLength(16);
    expect(ids(container.querySelector(".palette__column--right"))[0]).toBe("metatile 0x10");
  });

  it("folds at the primary/secondary boundary when primaryCount is a whole number of rows", () => {
    // 2 primary rows (0-15) + 4 secondary rows (640-671): rows 6, middle 3, boundary 2 is the only candidate.
    const { container } = render(<MetatilePalette layoutName="L" split={SPLIT} primaryCount={16} secondaryCount={32} onSelect={() => {}} />);
    expect(ids(container.querySelector(".palette__column--right"))[0]).toBe("metatile 0x280");
    expect(container.querySelector(".palette__column--right .metatile-palette__boundary")).toBeTruthy();
  });

  it("folds after a row whose thumbnails turn out identical, once they load", async () => {
    // 6 rows of 8; row 1 (ids 8-15) is blank -> cut 2 (|2-3| = 1) beats nothing; then the right column starts at 0x10.
    const sig: ThumbSignature = (img) => (/\/(8|9|1[0-5])\.png$/.test(img.getAttribute("src")!) ? "blank" : img.getAttribute("src"));
    const { container } = render(<MetatilePalette layoutName="L" split={SPLIT} primaryCount={48} secondaryCount={0} onSelect={() => {}} thumbSignature={sig} />);
    expect(ids(container.querySelector(".palette__column--right"))[0]).toBe("metatile 0x18"); // middle (3) before loads
    act(() => {
      for (const img of container.querySelectorAll(".palette__scroll img")) fireEvent.load(img);
    });
    await waitFor(() => expect(ids(container.querySelector(".palette__column--right"))[0]).toBe("metatile 0x10"));
  });

  it("an active search shows one column of the matches; no matches keeps the header (Review Focus 1)", () => {
    const { container } = render(<MetatilePalette layoutName="L" split={SPLIT} primaryCount={32} secondaryCount={0} onSelect={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText("Search by hex id…"), { target: { value: "1" } });
    expect(container.querySelector(".palette__column--right")).toBeNull();
    fireEvent.change(screen.getByPlaceholderText("Search by hex id…"), { target: { value: "zz" } });
    expect(container.querySelectorAll(".metatile-palette__cell")).toHaveLength(0);
    expect(container.querySelector(".palette__pinned [role=switch]")).toBeTruthy();
  });

  it("the Selection box shows the picked stamp, abutting, with its caption", () => {
    const stamp = { width: 2, height: 1, cells: [{ metatileId: 3 }, { metatileId: 4 }] };
    const { container } = render(<MetatilePalette layoutName="L" split={SPLIT} primaryCount={8} secondaryCount={0} onSelect={() => {}} selected={stamp} />);
    expect(container.querySelector(".palette__selection")!.textContent).toBe("Selection · 2x1 from 0x3");
    expect([...container.querySelectorAll(".palette__selection img")].map((i) => i.getAttribute("src"))).toEqual(["/api/metatile/L/3.png", "/api/metatile/L/4.png"]);
  });

  it("a drag from the left column into the right one selects nothing; within one column it still selects (Plan 9F)", () => {
    const onSelect = vi.fn();
    render(<MetatilePalette layoutName="L" split={SPLIT} primaryCount={32} secondaryCount={0} onSelect={onSelect} />);
    // 4 rows of 8, folded at row 2: 0x1 (row 0) is left, 0x11 (row 2) is right.
    fireEvent.mouseDown(screen.getByRole("button", { name: "metatile 0x1" }));
    fireEvent.mouseUp(screen.getByRole("button", { name: "metatile 0x11" }));
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByRole("button", { name: "metatile 0x1" }));
    fireEvent.mouseUp(screen.getByRole("button", { name: "metatile 0x9" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("a cell both picked and hovered carries both classes (Review Focus 4)", () => {
    render(<MetatilePalette layoutName="L" split={SPLIT} primaryCount={8} secondaryCount={0} onSelect={() => {}} selected={{ width: 1, height: 1, cells: [{ metatileId: 2 }] }} highlightId={2} />);
    const cls = screen.getByRole("button", { name: "metatile 0x2" }).className;
    expect(cls).toContain("metatile-palette__cell--selected");
    expect(cls).toContain("metatile-palette__cell--hovered");
  });
});

// Task 10b: the thumbnail URL carries the hub's tileset version so a staged edit cannot stay on screen.
describe("MetatilePalette tileset version (Task 10b)", () => {
  afterEach(() => { resetTilesetVersion(); });

  it("keeps today's URL at version 0 and appends tv= to the same mounted palette", () => {
    const { container } = render(
      <MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={2} secondaryCount={1} onSelect={() => {}} />,
    );
    // Ids render in order: primary 0, 1, then the single secondary id at the split (640).
    const thumbs = () => [...container.querySelectorAll(".metatile-palette__thumb")];
    const srcAt = (index: number) => thumbs()[index]!.getAttribute("src");
    expect(thumbs()).toHaveLength(3);

    // Version 0 is today's exact URL: no tv parameter at all.
    expect(srcAt(0)).toBe("/api/metatile/Test_Layout/0.png");
    expect(srcAt(1)).toBe("/api/metatile/Test_Layout/1.png");
    expect(srcAt(2)).toBe("/api/metatile/Test_Layout/640.png");

    act(() => noteTilesetVersion(5));

    expect(srcAt(0)).toBe("/api/metatile/Test_Layout/0.png?tv=5");
    expect(srcAt(1)).toBe("/api/metatile/Test_Layout/1.png?tv=5");
    // The secondary id proves the version is added to every thumbnail, not just the first.
    expect(srcAt(2)).toBe("/api/metatile/Test_Layout/640.png?tv=5");
  });
});

// Task 14b (N9): a right-click on a palette cell opens the block editor for that metatile and never
// changes the palette selection. The cell's onMouseDown has no button check today, so a right press
// would start a drag selection -- these cases pin the `event.button === 0` guard.
describe("MetatilePalette block editor (Task 14b)", () => {
  it("right-click opens the editor for that metatile and prevents the browser menu", () => {
    const onEditBlock = vi.fn();
    render(<MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={8} secondaryCount={0}
      onSelect={() => {}} onEditBlock={onEditBlock} />);
    // fireEvent returns false only when preventDefault() ran: the browser menu must stay suppressed.
    expect(fireEvent.contextMenu(screen.getByRole("button", { name: "metatile 0x5" }), { button: 2 })).toBe(false);
    expect(onEditBlock).toHaveBeenCalledTimes(1);
    expect(onEditBlock).toHaveBeenCalledWith(5);
  });

  it("a right press never changes the selection", () => {
    const onSelect = vi.fn(), onEditBlock = vi.fn();
    render(<MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={32} secondaryCount={0}
      onSelect={onSelect} onEditBlock={onEditBlock} />);
    // 32 ids over the default 8 columns = 4 rows, folded at row 2. 0x1 (index 1, row 0) and
    // 0x9 (index 9, row 1) are BOTH in the left column (row < fold), so a LEFT drag 0x1 -> 0x9
    // would call selectRect and select a 1x2 rectangle -- exactly what the existing
    // "a drag from the left column into the right one selects nothing" case pins for that column.
    const a = screen.getByRole("button", { name: "metatile 0x1" });
    const b = screen.getByRole("button", { name: "metatile 0x9" });
    fireEvent.mouseDown(a, { button: 2 });
    fireEvent.mouseUp(b, { button: 2 });
    fireEvent.contextMenu(b, { button: 2 });
    expect(onSelect).not.toHaveBeenCalled();
    expect(onEditBlock).toHaveBeenCalledWith(9);
  });

  it("a right release after a stale drag never changes the selection", () => {
    const onSelect = vi.fn();
    render(<MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={32} secondaryCount={0}
      onSelect={onSelect} onEditBlock={vi.fn()} />);
    // 0x1 and 0x9 are in the same folded column (rows 0 and 1).
    fireEvent.mouseDown(screen.getByRole("button", { name: "metatile 0x1" }), { button: 0 });
    const cell = screen.getByRole("button", { name: "metatile 0x9" });
    fireEvent.mouseUp(cell, { button: 2 });
    fireEvent.contextMenu(cell, { button: 2 });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("no onEditBlock, no handler", () => {
    render(<MetatilePalette layoutName="Test_Layout" split={SPLIT} primaryCount={8} secondaryCount={0} onSelect={() => {}} />);
    // No onContextMenu prop at all: the browser's own menu is untouched.
    expect(fireEvent.contextMenu(screen.getByRole("button", { name: "metatile 0x5" }), { button: 2 })).toBe(true);
  });
});
