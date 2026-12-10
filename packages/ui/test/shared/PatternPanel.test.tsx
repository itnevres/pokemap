import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";
import type { SavedPattern } from "@pokemap/core/world/patterns";
import { PatternPanel } from "../../src/shared/PatternPanel.js";
import type { PatternLibrary } from "../../src/shared/patternApi.js";

const P1 = "data/tilesets/primary/general/metatiles.bin";
const S1 = "data/tilesets/secondary/petalburg/metatiles.bin";
const S2 = "data/tilesets/secondary/rustboro/metatiles.bin";
const SPLIT = { metatiles: 512, palettes: 6, version: "emerald" };

const gba = (id: string, name: string, secondary = S1, split: unknown = SPLIT): SavedPattern => ({
  id, name, family: "gba", width: 2, height: 1, tilesetFiles: [P1, secondary], split, createdAt: 1,
  cells: [[{ metatileId: 1, collision: 0, elevation: 3 }, { metatileId: 2, collision: 1, elevation: 3 }]],
});
const gbc = (id: string, name: string, file = "data/tilesets/johto_metatiles.bin"): SavedPattern => ({
  id, name, family: "gbc", width: 1, height: 2, tilesetFiles: [file], createdAt: 1,
  cells: [[{ metatileId: 5 }], [{ metatileId: 6 }]],
});

const fakeLibrary = (list: SavedPattern[] = []): PatternLibrary & { [K in keyof PatternLibrary]: ReturnType<typeof vi.fn> } => ({
  list: vi.fn(async () => list),
  create: vi.fn(async (p) => ({ ...p, id: "new", createdAt: 2 }) as SavedPattern),
  rename: vi.fn(async (id: string, name: string) => ({ ...list.find((x) => x.id === id)!, name })),
  remove: vi.fn(async () => {}),
}) as never;

const gbaBrush = { width: 2, height: 1, cells: [{ metatileId: 1, collision: 0, elevation: 3 }, { metatileId: 2, collision: 1, elevation: 3 }] };
const gbcBrush = { width: 1, height: 2, cells: [{ metatileId: 5 }, { metatileId: 6 }] };

const rows = () => screen.getAllByRole("listitem");
const findRow = (name: RegExp) => waitFor(() => {
  const row = screen.queryAllByRole("listitem").find((li) => name.test(li.textContent ?? ""));
  if (!row) throw new Error(`no row ${name}`);
  return row;
});
const mountGba = (lib: PatternLibrary, over: Partial<Parameters<typeof PatternPanel>[0]> = {}) => {
  const onLoad = vi.fn();
  const view = render(<PatternPanel family="gba" library={lib} brush={gbaBrush} onLoad={onLoad} tilesetFiles={[P1, S1]} split={SPLIT} {...over} />);
  return { onLoad, ...view };
};

beforeEach(() => vi.restoreAllMocks());

describe("PatternPanel list (Plan 14A 14A-6, S2, B8)", () => {
  it("loads the library once on mount and shows each pattern's name and size", async () => {
    const lib = fakeLibrary([gba("a", "House"), gba("b", "Pond")]);
    mountGba(lib);
    await findRow(/House/);
    expect(lib.list).toHaveBeenCalledTimes(1);
    expect(rows()).toHaveLength(2);
    expect(rows()[0]!.textContent).toContain("2x1");
  });

  it("an empty library says so", async () => {
    mountGba(fakeLibrary([]));
    expect(await screen.findByText(/no saved patterns/i)).toBeTruthy();
  });

  it("a failed list shows the server's message in a polite live region, with no alert or status role", async () => {
    const lib = fakeLibrary();
    lib.list.mockRejectedValue(new Error("pokemap/patterns.json is not a valid pattern library"));
    mountGba(lib);
    const message = await screen.findByText(/not a valid pattern library/);
    expect(message.getAttribute("aria-live")).toBe("polite");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("an incompatible row is aria-disabled and shows its reason; a compatible one has none", async () => {
    const lib = fakeLibrary([gba("a", "House"), gba("b", "Rustboro house", S2)]);
    mountGba(lib);
    await findRow(/House/);
    const [ok, bad] = rows();
    expect(ok!.getAttribute("aria-disabled")).not.toBe("true");
    expect(bad!.getAttribute("aria-disabled")).toBe("true");
    expect(bad!.textContent).toMatch(/secondary tileset differs/i);
    expect(ok!.textContent).not.toMatch(/differs/i);
  });

  it("a different GBA split is incompatible with a reason", async () => {
    mountGba(fakeLibrary([gba("a", "House")]), { split: { ...SPLIT, metatiles: 640 } });
    const row = await findRow(/House/);
    expect(row.getAttribute("aria-disabled")).toBe("true");
    expect(row.textContent).toMatch(/split/i);
  });

  it("unknown open tileset files disable every row with a reason", async () => {
    mountGba(fakeLibrary([gba("a", "House")]), { tilesetFiles: undefined });
    const row = await findRow(/House/);
    expect(row.getAttribute("aria-disabled")).toBe("true");
    expect(row.textContent).toMatch(/tileset/i);
  });

  it("Enter on a compatible row loads the pattern into the brush (GBA keeps collision and elevation)", async () => {
    const { onLoad } = mountGba(fakeLibrary([gba("a", "House")]));
    const row = await findRow(/House/);
    fireEvent.keyDown(row, { key: "Enter" });
    expect(onLoad).toHaveBeenCalledTimes(1);
    expect(onLoad).toHaveBeenCalledWith({ width: 2, height: 1, cells: [{ metatileId: 1, collision: 0, elevation: 3 }, { metatileId: 2, collision: 1, elevation: 3 }] });
  });

  it("a GBC pattern loads as row-major { metatileId } cells only", async () => {
    const onLoad = vi.fn();
    render(<PatternPanel family="gbc" library={fakeLibrary([gbc("a", "Tree")])} brush={null} onLoad={onLoad} tilesetFiles={["data/tilesets/johto_metatiles.bin"]} />);
    fireEvent.keyDown(await findRow(/Tree/), { key: "Enter" });
    expect(onLoad).toHaveBeenCalledWith({ width: 1, height: 2, cells: [{ metatileId: 5 }, { metatileId: 6 }] });
  });

  it("a click on a compatible row also loads it; Enter or click on a disabled row does nothing", async () => {
    const { onLoad } = mountGba(fakeLibrary([gba("a", "House"), gba("b", "Rustboro house", S2)]));
    await findRow(/^House/);
    fireEvent.click(rows()[0]!);
    expect(onLoad).toHaveBeenCalledTimes(1);
    onLoad.mockClear();
    fireEvent.keyDown(rows()[1]!, { key: "Enter" });
    fireEvent.click(rows()[1]!);
    expect(onLoad).not.toHaveBeenCalled();
  });

  it("ArrowDown and ArrowUp move focus between rows and stop at the ends", async () => {
    mountGba(fakeLibrary([gba("a", "House"), gba("b", "Pond"), gba("c", "Rustboro house", S2)]));
    await findRow(/^House/);
    rows()[0]!.focus();
    fireEvent.keyDown(rows()[0]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows()[1]);
    fireEvent.keyDown(rows()[1]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows()[2]); // a disabled row is still focusable (the reason is read there)
    fireEvent.keyDown(rows()[2]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows()[2]);
    fireEvent.keyDown(rows()[2]!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(rows()[1]);
    rows()[0]!.focus();
    fireEvent.keyDown(rows()[0]!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(rows()[0]);
  });
});

describe("PatternPanel delete (S18)", () => {
  it("Delete on a row asks first; cancelling makes no request", async () => {
    const lib = fakeLibrary([gba("a", "House")]);
    mountGba(lib);
    const row = await findRow(/House/);
    fireEvent.keyDown(row, { key: "Delete" });
    expect(screen.getByText(/delete pattern/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /cancel delete/i }));
    expect(lib.remove).not.toHaveBeenCalled();
    expect(screen.queryByText(/delete pattern/i)).toBeNull();
  });

  it("confirming calls the library once with the id and removes the row", async () => {
    const lib = fakeLibrary([gba("a", "House"), gba("b", "Pond")]);
    mountGba(lib);
    const row = await findRow(/^House/);
    fireEvent.keyDown(row, { key: "Delete" });
    fireEvent.click(screen.getByRole("button", { name: /confirm delete/i }));
    await waitFor(() => expect(lib.remove).toHaveBeenCalledWith("a"));
    expect(lib.remove).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]!.textContent).toContain("Pond");
  });

  it("the row's Delete button opens the same confirmation (no key needed)", async () => {
    const lib = fakeLibrary([gba("a", "House")]);
    mountGba(lib);
    await findRow(/House/);
    fireEvent.click(screen.getByRole("button", { name: /^delete House$/i }));
    expect(lib.remove).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /confirm delete/i })).toBeTruthy();
  });

  it("a failed delete keeps the row and shows the error", async () => {
    const lib = fakeLibrary([gba("a", "House")]);
    lib.remove.mockRejectedValue(new Error("no pattern a"));
    mountGba(lib);
    fireEvent.keyDown(await findRow(/House/), { key: "Delete" });
    fireEvent.click(screen.getByRole("button", { name: /confirm delete/i }));
    expect((await screen.findByRole("alert")).textContent).toContain("no pattern a");
    expect(rows()).toHaveLength(1);
  });
});

describe("PatternPanel rename (S4, S15, B7)", () => {
  const startRename = async (lib: ReturnType<typeof fakeLibrary>) => {
    mountGba(lib);
    await findRow(/^House/);
    fireEvent.click(screen.getByRole("button", { name: /^rename House$/i }));
    return screen.getByRole("textbox", { name: /pattern name/i }) as HTMLInputElement;
  };

  it("renaming sends the trimmed name for that id and updates the row", async () => {
    const lib = fakeLibrary([gba("a", "House")]);
    const input = await startRename(lib);
    expect(input.value).toBe("House");
    fireEvent.change(input, { target: { value: "  Big house " } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(lib.rename).toHaveBeenCalledWith("a", "Big house"));
    await waitFor(() => expect(rows()[0]!.textContent).toContain("Big house"));
  });

  it("a duplicate name is refused inline with no request", async () => {
    const lib = fakeLibrary([gba("a", "House"), gba("b", "Pond")]);
    const input = await startRename(lib);
    fireEvent.change(input, { target: { value: "Pond" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect((await screen.findByRole("alert")).textContent).toMatch(/already/i);
    expect(lib.rename).not.toHaveBeenCalled();
  });

  it("an empty or 65-character name is refused inline with no request; 64 is accepted", async () => {
    const lib = fakeLibrary([gba("a", "House")]);
    const input = await startRename(lib);
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("alert").textContent).toMatch(/1.*64/);
    fireEvent.change(input, { target: { value: "x".repeat(65) } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("alert").textContent).toMatch(/1.*64/);
    expect(lib.rename).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "x".repeat(64) } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(lib.rename).toHaveBeenCalledWith("a", "x".repeat(64)));
  });

  it("keeping the same name is a no-op, not a duplicate error; Escape cancels the edit", async () => {
    const lib = fakeLibrary([gba("a", "House")]);
    const input = await startRename(lib);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(lib.rename).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^rename House$/i }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: /pattern name/i }), { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: /pattern name/i })).toBeNull();
  });
});

describe("PatternPanel save as pattern (S5, S10, S18)", () => {
  const openSave = async (lib: ReturnType<typeof fakeLibrary>, over: Partial<Parameters<typeof PatternPanel>[0]> = {}, family: "gba" | "gbc" = "gba") => {
    const onLoad = vi.fn();
    const view = family === "gba"
      ? render(<PatternPanel family="gba" library={lib} brush={gbaBrush} onLoad={onLoad} tilesetFiles={[P1, S1]} split={SPLIT} {...over} />)
      : render(<PatternPanel family="gbc" library={lib} brush={gbcBrush} onLoad={onLoad} tilesetFiles={["data/tilesets/johto_metatiles.bin"]} {...over} />);
    await waitFor(() => expect((screen.getByRole("button", { name: /save as pattern/i }) as HTMLButtonElement).disabled).toBe(false)); // the first list has loaded
    fireEvent.click(screen.getByRole("button", { name: /save as pattern/i }));
    return { ...view, input: screen.getByRole("textbox", { name: /pattern name/i }) as HTMLInputElement };
  };

  it("GBA: sends the brush cells row by row with collision and elevation, the open files and the split", async () => {
    const lib = fakeLibrary([]);
    const { input } = await openSave(lib);
    fireEvent.change(input, { target: { value: " House " } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(lib.create).toHaveBeenCalledTimes(1));
    expect(lib.create).toHaveBeenCalledWith({
      name: "House", family: "gba", width: 2, height: 1, tilesetFiles: [P1, S1], split: SPLIT,
      cells: [[{ metatileId: 1, collision: 0, elevation: 3 }, { metatileId: 2, collision: 1, elevation: 3 }]],
    });
  });

  it("GBC: cells are { metatileId } only and no split is sent", async () => {
    const lib = fakeLibrary([]);
    const { input } = await openSave(lib, {}, "gbc");
    fireEvent.change(input, { target: { value: "Tree" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(lib.create).toHaveBeenCalledTimes(1));
    const sent = lib.create.mock.calls[0]![0];
    expect(sent).not.toHaveProperty("split");
    expect(sent.cells).toEqual([[{ metatileId: 5 }], [{ metatileId: 6 }]]);
    expect(sent.tilesetFiles).toEqual(["data/tilesets/johto_metatiles.bin"]);
  });

  it("the saved pattern appears in the list and the name field closes", async () => {
    const lib = fakeLibrary([]);
    const { input } = await openSave(lib);
    fireEvent.change(input, { target: { value: "House" } });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    await findRow(/House/);
    expect(screen.queryByRole("textbox", { name: /pattern name/i })).toBeNull();
  });

  it("a duplicate, empty or 65-character name shows an inline error and makes no request", async () => {
    const lib = fakeLibrary([gba("a", "House")]);
    const { input } = await openSave(lib);
    for (const bad of ["House", "  House ", "", "x".repeat(65)]) {
      fireEvent.change(input, { target: { value: bad } });
      fireEvent.keyDown(input, { key: "Enter" });
      expect(screen.getByRole("alert")).toBeTruthy();
    }
    expect(lib.create).not.toHaveBeenCalled();
  });

  it("a server refusal (409) is shown inline and the field stays open", async () => {
    const lib = fakeLibrary([]);
    lib.create.mockRejectedValue(new Error("a pattern named House already exists"));
    const { input } = await openSave(lib);
    fireEvent.change(input, { target: { value: "House" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect((await screen.findByRole("alert")).textContent).toContain("already exists");
    expect(screen.getByRole("textbox", { name: /pattern name/i })).toBeTruthy();
  });

  it("Escape in the name field cancels it and is not seen by an outer listener", async () => {
    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    const lib = fakeLibrary([]);
    const { input } = await openSave(lib);
    fireEvent.keyDown(input, { key: "Escape" });
    document.removeEventListener("keydown", outer);
    expect(screen.queryByRole("textbox", { name: /pattern name/i })).toBeNull();
    expect(outer).not.toHaveBeenCalled();
  });

  it("with no brush, Save as pattern is disabled and says to pick or capture one", async () => {
    mountGba(fakeLibrary([]), { brush: null });
    await screen.findByText(/no saved patterns/i);
    const button = screen.getByRole("button", { name: /save as pattern/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText(/pick or capture/i)).toBeTruthy();
  });

  it("GBA: a brush picked from the palette (no collision/elevation) cannot be saved; it says to capture with the Dropper", async () => {
    mountGba(fakeLibrary([]), { brush: { width: 1, height: 1, cells: [{ metatileId: 3 }] } });
    await screen.findByText(/no saved patterns/i);
    expect((screen.getByRole("button", { name: /save as pattern/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/dropper/i)).toBeTruthy();
  });

  it("unknown open tileset files disable Save as pattern", async () => {
    mountGba(fakeLibrary([]), { tilesetFiles: undefined });
    expect((screen.getByRole("button", { name: /save as pattern/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("a stamp with a hole (a missing cell) cannot be saved", async () => {
    const holey = { width: 2, height: 1, cells: [{ metatileId: 1, collision: 0, elevation: 0 }] };
    mountGba(fakeLibrary([]), { brush: holey });
    expect((screen.getByRole("button", { name: /save as pattern/i }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("PatternPanel container", () => {
  it("is one labelled region", async () => {
    mountGba(fakeLibrary([]));
    const region = screen.getByRole("region", { name: /patterns/i });
    expect(within(region).getByRole("button", { name: /save as pattern/i })).toBeTruthy();
  });
});

describe("PatternPanel review fixes (Plan 14A 14A-6)", () => {
  it("an action error is not hidden by an earlier list error", async () => {
    const lib = fakeLibrary();
    lib.list.mockRejectedValue(new Error("list failed"));
    lib.create.mockRejectedValue(new Error("create failed"));
    mountGba(lib);
    await screen.findByText(/list failed/);
    fireEvent.click(screen.getByRole("button", { name: /save as pattern/i }));
    const input = screen.getByRole("textbox", { name: /pattern name/i });
    fireEvent.change(input, { target: { value: "House" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("create failed"));
  });

  it("Save re-checks the brush when committing: a palette brush picked while the field is open is not sent", async () => {
    const lib = fakeLibrary([]);
    const view = mountGba(lib);
    await waitFor(() => expect((screen.getByRole("button", { name: /save as pattern/i }) as HTMLButtonElement).disabled).toBe(false)); // the first list has loaded
    fireEvent.click(screen.getByRole("button", { name: /save as pattern/i }));
    const input = screen.getByRole("textbox", { name: /pattern name/i });
    view.rerender(<PatternPanel family="gba" library={lib} brush={{ width: 1, height: 1, cells: [{ metatileId: 3 }] }} onLoad={vi.fn()} tilesetFiles={[P1, S1]} split={SPLIT} />);
    fireEvent.change(input, { target: { value: "House" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("alert").textContent).toMatch(/dropper/i);
    expect(lib.create).not.toHaveBeenCalled();
  });

  it("Escape on a row with its delete confirmation open closes it, returns focus to the row and is not seen by an outer listener", async () => {
    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    mountGba(fakeLibrary([gba("a", "House")]));
    const row = await findRow(/House/);
    fireEvent.keyDown(row, { key: "Delete" });
    expect(screen.getByRole("button", { name: /confirm delete/i })).toBeTruthy();
    outer.mockClear();
    fireEvent.keyDown(row, { key: "Escape" });
    document.removeEventListener("keydown", outer);
    expect(screen.queryByRole("button", { name: /confirm delete/i })).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(row);
  });

  it("Escape with the confirmation open reaches a window CAPTURE listener (stopPropagation cannot hide it) from inside a data-escape-local element, so the in-context exit skips it (14A-9 finding 1)", async () => {
    // The world overlay's exit listener (`useWorldContext`) is a window capture listener: it runs before React's bubble
    // handlers, so the panel's `stopPropagation` never reaches it. What it can see is the DOM as the key press found it.
    const seen: { local: boolean; target: EventTarget | null }[] = [];
    const capture = (e: KeyboardEvent) => {
      if (e.key === "Escape") seen.push({ local: e.target instanceof Element && e.target.closest('[data-escape-local="true"]') !== null, target: e.target });
    };
    mountGba(fakeLibrary([gba("a", "House")]));
    const row = await findRow(/House/);
    window.addEventListener("keydown", capture, true);
    try {
      fireEvent.keyDown(row, { key: "Escape" });
      expect(seen).toEqual([{ local: false, target: row }]); // no confirmation open: Escape is the overlay's
      seen.length = 0;
      fireEvent.keyDown(row, { key: "Delete" });
      fireEvent.keyDown(row, { key: "Escape" });
      expect(seen).toEqual([{ local: true, target: row }]); // the confirmation was open when the key press arrived
      expect(screen.queryByRole("button", { name: /confirm delete/i })).toBeNull();
      seen.length = 0;
      fireEvent.keyDown(row, { key: "Escape" });
      expect(seen).toEqual([{ local: false, target: row }]); // closed again: back to the overlay
      // The Confirm delete button inside the open row is local too.
      fireEvent.keyDown(row, { key: "Delete" });
      seen.length = 0;
      fireEvent.keyDown(screen.getByRole("button", { name: /confirm delete/i }), { key: "Escape" });
      expect(seen.map((x) => x.local)).toEqual([true]);
    } finally {
      window.removeEventListener("keydown", capture, true);
    }
  });

  it("deleting a row moves focus to the next row, or the Save button when none is left", async () => {
    const lib = fakeLibrary([gba("a", "House"), gba("b", "Pond")]);
    mountGba(lib);
    fireEvent.keyDown(await findRow(/^House/), { key: "Delete" });
    fireEvent.click(screen.getByRole("button", { name: /confirm delete/i }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(document.activeElement).toBe(rows()[0]);
    fireEvent.keyDown(rows()[0]!, { key: "Delete" });
    fireEvent.click(screen.getByRole("button", { name: /confirm delete/i }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: /save as pattern/i })));
  });

  it("finishing a rename returns focus to its row", async () => {
    mountGba(fakeLibrary([gba("a", "House")]));
    await findRow(/House/);
    fireEvent.click(screen.getByRole("button", { name: /^rename House$/i }));
    const input = screen.getByRole("textbox", { name: /pattern name/i });
    fireEvent.change(input, { target: { value: "Home" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(rows()[0]!.textContent).toContain("Home"));
    expect(document.activeElement).toBe(rows()[0]);
  });

  it("Rename and Delete are disabled while a request is in flight", async () => {
    const lib = fakeLibrary([gba("a", "House")]);
    let release: () => void = () => {};
    lib.remove.mockReturnValue(new Promise<void>((resolve) => { release = resolve; }));
    mountGba(lib);
    fireEvent.keyDown(await findRow(/House/), { key: "Delete" });
    fireEvent.click(screen.getByRole("button", { name: /confirm delete/i }));
    expect((screen.getByRole("button", { name: /^rename House$/i }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /^delete House$/i }) as HTMLButtonElement).disabled).toBe(true);
    release();
    await waitFor(() => expect(screen.queryAllByRole("listitem")).toHaveLength(0));
  });

  it("the roving tab stop follows real focus", async () => {
    mountGba(fakeLibrary([gba("a", "House"), gba("b", "Pond")]));
    await findRow(/House/);
    expect(rows().map((row) => row.tabIndex)).toEqual([0, -1]);
    fireEvent.focus(rows()[1]!);
    expect(rows().map((row) => row.tabIndex)).toEqual([-1, 0]);
  });

  it("rows are plain list items: no listbox/option roles around the buttons", async () => {
    mountGba(fakeLibrary([gba("a", "House")]));
    await findRow(/House/);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.queryByRole("option")).toBeNull();
  });
});

describe("PatternPanel Save while the first list is loading (14A-9 finding 2)", () => {
  const slowLibrary = (list: SavedPattern[]) => {
    const lib = fakeLibrary(list);
    let deliver: (items: SavedPattern[]) => void = () => {};
    lib.list.mockReturnValue(new Promise<SavedPattern[]>((resolve) => { deliver = resolve; }));
    return { lib, deliver: (items: SavedPattern[] = list) => deliver(items) };
  };
  const saveButton = () => screen.getByRole("button", { name: /save as pattern/i }) as HTMLButtonElement;

  it("keeps Save disabled, with the reason, until the first list has arrived", async () => {
    const { lib, deliver } = slowLibrary([gba("a", "House")]);
    mountGba(lib);
    expect(saveButton().disabled).toBe(true);
    expect(screen.getByText(/still loading/i)).toBeTruthy();
    deliver();
    await findRow(/House/);
    expect(saveButton().disabled).toBe(false);
    expect(screen.queryByText(/still loading/i)).toBeNull();
  });

  it("a pattern saved after the slow first list lands is in the list together with the loaded ones", async () => {
    const { lib, deliver } = slowLibrary([gba("a", "House")]);
    mountGba(lib);
    fireEvent.click(saveButton()); // disabled: no form, no request
    expect(screen.queryByRole("textbox", { name: /pattern name/i })).toBeNull();
    deliver();
    await findRow(/House/);
    fireEvent.click(saveButton());
    const input = screen.getByRole("textbox", { name: /pattern name/i });
    fireEvent.change(input, { target: { value: "Pond" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows().map((row) => row.textContent).join("|")).toMatch(/House.*Pond/);
    expect(lib.create).toHaveBeenCalledTimes(1);
  });

  it("a request that finishes after the library prop changed does not fill the list the new library is still loading", async () => {
    const first = fakeLibrary([gba("a", "House")]);
    let finish: (p: SavedPattern) => void = () => {};
    first.create.mockReturnValue(new Promise<SavedPattern>((resolve) => { finish = resolve; }));
    const view = mountGba(first);
    await findRow(/House/);
    fireEvent.click(saveButton());
    const input = screen.getByRole("textbox", { name: /pattern name/i });
    fireEvent.change(input, { target: { value: "Pond" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const { lib: second, deliver } = slowLibrary([gba("a", "House"), gba("b", "Shop")]);
    view.rerender(<PatternPanel family="gba" library={second} brush={gbaBrush} onLoad={vi.fn()} tilesetFiles={[P1, S1]} split={SPLIT} />);
    await act(async () => { finish({ ...gba("n", "Pond") }); });
    expect(saveButton().disabled).toBe(true); // the second list is still loading, the old create changed nothing
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    deliver();
    await findRow(/Shop/);
    expect(rows()).toHaveLength(2);
  });

  it("an open Save form cannot commit while a replacement library's list is loading (the commit re-check)", async () => {
    const first = fakeLibrary([]);
    const view = mountGba(first);
    await screen.findByText(/no saved patterns/i);
    fireEvent.click(saveButton());
    const { lib: second, deliver } = slowLibrary([]);
    view.rerender(<PatternPanel family="gba" library={second} brush={gbaBrush} onLoad={vi.fn()} tilesetFiles={[P1, S1]} split={SPLIT} />);
    fireEvent.change(screen.getByRole("textbox", { name: /pattern name/i }), { target: { value: "Pond" } });
    fireEvent.keyDown(screen.getByRole("textbox", { name: /pattern name/i }), { key: "Enter" });
    expect(screen.getByRole("alert").textContent).toMatch(/still loading/i);
    expect(first.create).not.toHaveBeenCalled();
    expect(second.create).not.toHaveBeenCalled();
    deliver();
  });

  it("a failed first list does not block Save for good", async () => {
    const lib = fakeLibrary();
    lib.list.mockRejectedValue(new Error("down"));
    mountGba(lib);
    await screen.findByText(/down/);
    expect(saveButton().disabled).toBe(false);
  });
});
