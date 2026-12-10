import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import { GbcMetatilePalette } from "../../src/gbc/GbcMetatilePalette.js";
import { paintCells } from "@pokemap/core/gbc/edit/paint";

const cells = (c: HTMLElement) => Array.from(c.querySelectorAll(".gbc-metatile-palette__cell")) as HTMLElement[];

describe("GbcMetatilePalette selection (Plan 7 Task 5)", () => {
  it("clicking a cell calls onSelect with a 1x1 stamp of that id", () => {
    const onSelect = vi.fn();
    const { container } = render(<GbcMetatilePalette mapName="A" time="day" tilesetName="T" metatileCount={4} onSelect={onSelect} />);
    fireEvent.click(cells(container)[2]!);
    expect(onSelect).toHaveBeenCalledWith({ width: 1, height: 1, cells: [{ metatileId: 2 }] });
  });

  it("the picked cell is aria-pressed and aria-current; the hover highlight is a distinct class and neither", () => {
    const { container } = render(<GbcMetatilePalette mapName="A" time="day" tilesetName="T" metatileCount={4} selected={1} highlightId={3} />);
    const cs = cells(container);
    expect(cs[1]!.getAttribute("aria-pressed")).toBe("true");
    expect(cs[1]!.getAttribute("aria-current")).toBe("true");
    expect(cs[1]!.className).toContain("gbc-metatile-palette__cell--picked");
    expect(cs[1]!.className).not.toContain("gbc-metatile-palette__cell--selected");
    expect(cs[3]!.className).toContain("gbc-metatile-palette__cell--selected");
    expect(cs[3]!.className).not.toContain("gbc-metatile-palette__cell--picked");
    expect(cs[3]!.getAttribute("aria-current")).toBeNull();
    expect(cs[3]!.getAttribute("aria-pressed")).toBe("false");
  });

  it("without onSelect cells are disabled buttons (inert, out of the Tab order)", () => {
    const onSelect = vi.fn();
    const { container } = render(<GbcMetatilePalette mapName="A" time="day" tilesetName="T" metatileCount={2} />);
    expect((cells(container)[0] as HTMLButtonElement).disabled).toBe(true);
    expect(onSelect).not.toHaveBeenCalled();
  });

  describe("drag-select rectangle (Plan 14A Task 14A-5)", () => {
    // 16 metatiles, rows of 4, fold at row 2 (no uniform rows in jsdom): ids 0-7 left column, 8-15 right.
    const byId = (c: HTMLElement, id: number) => c.querySelector(`.gbc-metatile-palette__cell[data-id="${id}"]`) as HTMLElement;
    const drag = (c: HTMLElement, from: number, to: number) => {
      fireEvent.mouseDown(byId(c, from), { button: 0 });
      fireEvent.mouseUp(byId(c, to), { button: 0 });
    };
    const setup = () => {
      const onSelect = vi.fn();
      const view = render(<GbcMetatilePalette mapName="A" time="day" tilesetName="T" metatileCount={16} onSelect={onSelect} />);
      return { onSelect, container: view.container };
    };

    it("dragging tile 1 to tile 6 selects the 2x2 rectangle in row-major order, ids only", () => {
      const { onSelect, container } = setup();
      drag(container, 1, 6);
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect).toHaveBeenCalledWith({ width: 2, height: 2, cells: [{ metatileId: 1 }, { metatileId: 2 }, { metatileId: 5 }, { metatileId: 6 }] });
      for (const cell of onSelect.mock.calls[0]![0].cells) expect(Object.keys(cell)).toEqual(["metatileId"]);
    });

    it("the reverse drag, and the two diagonals, give the same grid", () => {
      for (const [from, to] of [[6, 1], [2, 5], [5, 2]] as const) {
        const { onSelect, container } = setup();
        drag(container, from, to);
        expect(onSelect).toHaveBeenCalledWith({ width: 2, height: 2, cells: [{ metatileId: 1 }, { metatileId: 2 }, { metatileId: 5 }, { metatileId: 6 }] });
      }
    });

    it("the dragged stamp painted on a 4x3 GBC map lands as the same ids at the origin and leaves the rest", () => {
      const { onSelect, container } = setup();
      drag(container, 1, 6);
      const stamp = onSelect.mock.calls[0]![0];
      const blocks = Array.from({ length: 12 }, () => ({ metatileId: 0 }));
      const out = paintCells(blocks, 4, 3, [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }], stamp, 1, 1);
      expect(out.map((b) => b.metatileId)).toEqual([0, 0, 0, 0, 0, 1, 2, 0, 0, 5, 6, 0]);
      for (const b of out) expect(Object.keys(b)).toEqual(["metatileId"]);
    });

    it("a rectangle reaching past a short last row skips the missing cell and keeps the grid shape", () => {
      const onSelect = vi.fn();
      // 14 ids: 4 rows, fold at row 2, so rows 2-3 share the right column; row 3 holds only ids 12 and 13.
      const { container } = render(<GbcMetatilePalette mapName="A" time="day" tilesetName="T" metatileCount={14} onSelect={onSelect} />);
      fireEvent.mouseDown(byId(container, 10), { button: 0 });
      fireEvent.mouseUp(byId(container, 13), { button: 0 });
      const stamp = onSelect.mock.calls[0]![0];
      expect([stamp.width, stamp.height]).toEqual([2, 2]);
      expect(stamp.cells[0]).toEqual({ metatileId: 9 });
      expect(stamp.cells[1]).toEqual({ metatileId: 10 });
      expect(stamp.cells[2]).toEqual({ metatileId: 13 });
      expect(stamp.cells[3]).toBeUndefined();
    });

    it("aria-current marks the picked cell only when exactly one cell is picked", () => {
      const stamp = { width: 2, height: 1, cells: [{ metatileId: 1 }, { metatileId: 2 }] };
      const { container } = render(<GbcMetatilePalette mapName="A" time="day" tilesetName="T" metatileCount={4} onSelect={vi.fn()} selectedStamp={stamp} />);
      expect(byId(container, 1).getAttribute("aria-current")).toBeNull();
      expect(byId(container, 1).getAttribute("aria-pressed")).toBe("true");
    });

    it("a one-row drag gives a 3x1 stamp", () => {
      const { onSelect, container } = setup();
      drag(container, 0, 2);
      expect(onSelect).toHaveBeenCalledWith({ width: 3, height: 1, cells: [{ metatileId: 0 }, { metatileId: 1 }, { metatileId: 2 }] });
    });

    it("a click (press and release on one cell, then click) still gives a 1x1 stamp and no rectangle", () => {
      const { onSelect, container } = setup();
      const cell = byId(container, 2);
      fireEvent.mouseDown(cell, { button: 0 });
      fireEvent.mouseUp(cell, { button: 0 });
      fireEvent.click(cell);
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect).toHaveBeenCalledWith({ width: 1, height: 1, cells: [{ metatileId: 2 }] });
    });

    it("a drag across the fold selects nothing", () => {
      const { onSelect, container } = setup();
      drag(container, 1, 14);
      expect(onSelect).not.toHaveBeenCalled();
    });

    it("only the primary button drags: a right press then release on another cell selects nothing", () => {
      const { onSelect, container } = setup();
      fireEvent.mouseDown(byId(container, 1), { button: 2 });
      fireEvent.mouseUp(byId(container, 6), { button: 2 });
      expect(onSelect).not.toHaveBeenCalled();
    });

    it("under a search filter the rectangle follows the visible cells, not the raw ids", () => {
      const onSelect = vi.fn();
      const { container } = render(<GbcMetatilePalette mapName="A" time="day" tilesetName="T" metatileCount={32} onSelect={onSelect} />);
      // hex ids 0x10-0x1F contain "1": visible = 0x01, 0x10-0x1F (17 ids); index 0 and index 5 are ids 1 and 0x14.
      fireEvent.change(container.querySelector(".palette__search") as HTMLInputElement, { target: { value: "1" } });
      const visible = Array.from(container.querySelectorAll(".gbc-metatile-palette__cell")).map((e) => Number((e as HTMLElement).dataset.id));
      expect(visible.slice(0, 6)).toEqual([1, 16, 17, 18, 19, 20]);
      fireEvent.mouseDown(byId(container, 1), { button: 0 });
      fireEvent.mouseUp(byId(container, 20), { button: 0 });
      // index 0 -> (col 0,row 0); index 5 -> (col 1,row 1): 2x2 of visible[0,1,4,5]
      expect(onSelect).toHaveBeenCalledWith({ width: 2, height: 2, cells: [{ metatileId: 1 }, { metatileId: 16 }, { metatileId: 19 }, { metatileId: 20 }] });
    });

    it("selectedStamp marks every covered cell picked and captions the selection", () => {
      const stamp = { width: 2, height: 2, cells: [{ metatileId: 1 }, { metatileId: 2 }, { metatileId: 5 }, { metatileId: 6 }] };
      const { container } = render(<GbcMetatilePalette mapName="A" time="day" tilesetName="T" metatileCount={16} onSelect={vi.fn()} selectedStamp={stamp} />);
      for (const id of [1, 2, 5, 6]) {
        expect(byId(container, id).className).toContain("gbc-metatile-palette__cell--picked");
        expect(byId(container, id).getAttribute("aria-pressed")).toBe("true");
      }
      expect(byId(container, 0).className).not.toContain("--picked");
      expect(container.querySelector(".palette__selection-caption")!.textContent).toContain("2x2 from 0x1");
    });
  });
});
