import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { TerrainBrush } from "@pokemap/core/terrain/model";
import { TerrainPanel } from "../../src/shared/TerrainPanel.js";
import type { TerrainLibrary } from "../../src/shared/terrainApi.js";

const P1 = "data/tilesets/primary/general/metatiles.bin";
const S1 = "data/tilesets/secondary/petalburg/metatiles.bin";
const S2 = "data/tilesets/secondary/rustboro/metatiles.bin";
const SPLIT = { metatiles: 512, palettes: 6, version: "emerald" };

const gba = (id: string, name: string, secondary = S1, split: unknown = SPLIT): TerrainBrush => ({
  id, name, family: "gba", tilesetFiles: [P1, secondary], split,
  roles: { "255": { metatileId: 1, collision: 0, elevation: 3 } },
  extraMembers: [], erase: { metatileId: 2, collision: 0, elevation: 3 }, createdAt: 1,
});
const gbc = (id: string, name: string, file = "data/tilesets/johto_metatiles.bin"): TerrainBrush => ({
  id, name, family: "gbc", tilesetFiles: [file],
  roles: { "255": { metatileId: 5 } }, extraMembers: [],
  erase: { metatileId: 6 }, createdAt: 1,
});

const fakeLibrary = (list: TerrainBrush[] = []): TerrainLibrary & { [K in keyof TerrainLibrary]: ReturnType<typeof vi.fn> } => ({
  list: vi.fn(async () => list),
  create: vi.fn(async () => ({ ...gba("new", "New") })),
  replace: vi.fn(),
  rename: vi.fn(),
  remove: vi.fn(async () => {}),
}) as never;

const rows = () => screen.getAllByRole("listitem");
const findRow = (name: RegExp) => waitFor(() => {
  const row = screen.queryAllByRole("listitem").find((li) => name.test(li.textContent ?? ""));
  if (!row) throw new Error(`no row ${name}`);
  return row;
});
const mountGba = (lib: TerrainLibrary, over: Partial<Parameters<typeof TerrainPanel>[0]> = {}) => {
  const onSelect = vi.fn();
  const onMode = vi.fn();
  const props: Parameters<typeof TerrainPanel>[0] = { family: "gba", library: lib, tilesetFiles: [P1, S1], split: SPLIT, selectedId: null, mode: "paint", onSelect, onMode, thumbnailSrc: (id) => `/api/metatile/${encodeURIComponent("layout")}/${id}.png`, ...over };
  const view = render(<TerrainPanel {...props} />);
  const update = (next: Partial<Parameters<typeof TerrainPanel>[0]>) => view.rerender(<TerrainPanel {...props} {...next} />);
  return { onSelect, onMode, update, ...view };
};

const editorContext = { stamp: { width: 1, height: 1, cells: [{ metatileId: 3 }] } };

beforeEach(() => vi.restoreAllMocks());

describe("TerrainPanel list (Plan 14B-5a)", () => {
  it("loads the library once on mount and shows each brush's name and centre-block thumbnail", async () => {
    const lib = fakeLibrary([gba("a", "Grass"), gba("b", "Pond")]);
    mountGba(lib);
    const row = await findRow(/Grass/);
    expect(lib.list).toHaveBeenCalledTimes(1);
    expect(rows()).toHaveLength(2);
    const img = row.querySelector("img");
    expect(img?.getAttribute("src")).toBe("/api/metatile/layout/1.png");
  });

  it("an empty library says so", async () => {
    mountGba(fakeLibrary([]));
    expect(await screen.findByText(/no terrain brushes/i)).toBeTruthy();
  });

  it("shows Loading brushes… while the first list is pending", async () => {
    const lib = fakeLibrary([]);
    let deliver: (items: TerrainBrush[]) => void = () => {};
    lib.list.mockReturnValue(new Promise<TerrainBrush[]>((resolve) => { deliver = resolve; }));
    mountGba(lib);
    expect(await screen.findByText(/loading brushes/i)).toBeTruthy();
    deliver([gba("a", "Grass")]);
    await findRow(/Grass/);
    expect(screen.queryByText(/loading brushes/i)).toBeNull();
  });

  it("a failed list shows the server's message in a polite live region, with no alert", async () => {
    const lib = fakeLibrary();
    lib.list.mockRejectedValue(new Error("pokemap/terrain-brushes.json is not a valid terrain brush library"));
    mountGba(lib);
    const message = await screen.findByText(/not a valid terrain brush library/);
    expect(message.getAttribute("aria-live")).toBe("polite");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a wrong-family brush is disabled with a family reason and clicking it does not call onSelect", async () => {
    const lib = fakeLibrary([gba("a", "Grass")]);
    const { onSelect } = mountGba(lib, { family: "gbc" });
    const row = await findRow(/Grass/);
    expect(row.getAttribute("aria-disabled")).toBe("true");
    expect(row.textContent).toMatch(/saved for GBA maps, not GBC/);
    fireEvent.click(row);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(row, { key: "Enter" });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("a tileset-incompatible brush is disabled with its reason and clicking it does not call onSelect", async () => {
    const lib = fakeLibrary([gba("a", "Grass", S2)]);
    const { onSelect } = mountGba(lib);
    const row = await findRow(/Grass/);
    expect(row.getAttribute("aria-disabled")).toBe("true");
    expect(row.textContent).toMatch(/secondary tileset differs/i);
    fireEvent.click(row);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("unknown open tileset files disable every brush with a reason", async () => {
    const lib = fakeLibrary([gba("a", "Grass")]);
    const { onSelect } = mountGba(lib, { tilesetFiles: undefined });
    const row = await findRow(/Grass/);
    expect(row.getAttribute("aria-disabled")).toBe("true");
    expect(row.textContent).toMatch(/tileset/i);
    fireEvent.click(row);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("a broken brush (no 255 centre role) is disabled with a broken reason and clicking it does not call onSelect", async () => {
    const broken = { ...gba("a", "Grass"), roles: { "1": { metatileId: 1, collision: 0, elevation: 3 } } };
    const lib = fakeLibrary([broken]);
    const { onSelect } = mountGba(lib);
    const row = await findRow(/Grass/);
    expect(row.getAttribute("aria-disabled")).toBe("true");
    expect(row.textContent).toMatch(/broken/i);
    fireEvent.click(row);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("a GBC brush is usable on a GBC map with matching tileset files", async () => {
    const { onSelect } = mountGba(fakeLibrary([gbc("g", "Johto grass")]), { family: "gbc", tilesetFiles: ["data/tilesets/johto_metatiles.bin"], split: undefined });
    const row = await findRow(/Johto grass/);
    expect(row.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledWith("g");
  });

  it("a good brush click and Enter call onSelect(id)", async () => {
    const { onSelect } = mountGba(fakeLibrary([gba("a", "Grass")]));
    const row = await findRow(/Grass/);
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledWith("a");
    onSelect.mockClear();
    fireEvent.keyDown(row, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("a");
  });

  it("ArrowDown and ArrowUp move focus between rows and stop at the ends", async () => {
    mountGba(fakeLibrary([gba("a", "Grass"), gba("b", "Pond"), gba("c", "Rustboro house", S2)]));
    await findRow(/^Grass/);
    rows()[0]!.focus();
    fireEvent.keyDown(rows()[0]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows()[1]);
    fireEvent.keyDown(rows()[1]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows()[2]);
    fireEvent.keyDown(rows()[2]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows()[2]);
    fireEvent.keyDown(rows()[2]!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(rows()[1]);
    rows()[0]!.focus();
    fireEvent.keyDown(rows()[0]!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(rows()[0]);
  });

  it("the selected row carries the --selected class", async () => {
    const { onSelect } = mountGba(fakeLibrary([gba("a", "Grass"), gba("b", "Pond")]), { selectedId: "b" });
    await findRow(/Grass/);
    expect(rows()[1]!.className).toContain("terrain-panel__row--selected");
    expect(rows()[0]!.className).not.toContain("terrain-panel__row--selected");
    fireEvent.click(rows()[1]!);
    expect(onSelect).toHaveBeenCalledWith("b");
  });
});

describe("TerrainPanel delete (14B-5a)", () => {
  it("Delete on a row asks first; cancelling makes no request", async () => {
    const lib = fakeLibrary([gba("a", "Grass")]);
    mountGba(lib);
    const row = await findRow(/Grass/);
    fireEvent.click(screen.getByRole("button", { name: /^delete Grass$/i }));
    expect(screen.getByText(/delete brush "Grass"/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /cancel delete/i }));
    expect(lib.remove).not.toHaveBeenCalled();
    expect(screen.queryByText(/delete brush/i)).toBeNull();
  });

  it("confirming calls the library once with the id, removes the row, and selects nothing when it was selected", async () => {
    const lib = fakeLibrary([gba("a", "Grass"), gba("b", "Pond")]);
    const { onSelect } = mountGba(lib, { selectedId: "a" });
    await findRow(/^Grass/);
    fireEvent.click(screen.getByRole("button", { name: /^delete Grass$/i }));
    fireEvent.click(screen.getByRole("button", { name: /confirm delete/i }));
    await waitFor(() => expect(lib.remove).toHaveBeenCalledWith("a"));
    expect(lib.remove).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]!.textContent).toContain("Pond");
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  it("a broken brush and an incompatible brush can still be deleted", async () => {
    const broken = { ...gba("a", "Broken"), roles: { "1": { metatileId: 1, collision: 0, elevation: 3 } } };
    const other = gba("b", "Elsewhere", S2);
    const lib = fakeLibrary([broken, other]);
    mountGba(lib);
    await findRow(/Broken/);
    expect((screen.getByRole("button", { name: /^delete Broken$/i }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: /^delete Elsewhere$/i }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /^delete Broken$/i }));
    fireEvent.click(screen.getByRole("button", { name: /confirm delete/i }));
    await waitFor(() => expect(lib.remove).toHaveBeenCalledWith("a"));
  });

  it("confirming a non-selected brush does not change the selection", async () => {
    const lib = fakeLibrary([gba("a", "Grass"), gba("b", "Pond")]);
    const { onSelect } = mountGba(lib, { selectedId: "a" });
    await findRow(/^Pond/);
    fireEvent.click(screen.getByRole("button", { name: /^delete Pond$/i }));
    fireEvent.click(screen.getByRole("button", { name: /confirm delete/i }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(onSelect).not.toHaveBeenCalledWith(null);
  });

  it("a failed delete keeps the row and shows the error in a role=alert", async () => {
    const lib = fakeLibrary([gba("a", "Grass")]);
    lib.remove.mockRejectedValue(new Error("no brush a"));
    mountGba(lib);
    await findRow(/Grass/);
    fireEvent.click(screen.getByRole("button", { name: /^delete Grass$/i }));
    fireEvent.click(screen.getByRole("button", { name: /confirm delete/i }));
    expect((await screen.findByRole("alert")).textContent).toContain("no brush a");
    expect(rows()).toHaveLength(1);
  });

  it("Escape on a row with its delete confirmation open closes it and returns focus to the row", async () => {
    mountGba(fakeLibrary([gba("a", "Grass")]));
    const row = await findRow(/Grass/);
    fireEvent.click(screen.getByRole("button", { name: /^delete Grass$/i }));
    expect(screen.getByRole("button", { name: /confirm delete/i })).toBeTruthy();
    fireEvent.keyDown(row, { key: "Escape" });
    expect(screen.queryByRole("button", { name: /confirm delete/i })).toBeNull();
    expect(document.activeElement).toBe(row);
  });
});

describe("TerrainPanel mode and new brush (14B-5a)", () => {
  it("mode buttons call onMode and show aria-pressed", async () => {
    const { onMode } = mountGba(fakeLibrary([]));
    const paint = screen.getByRole("button", { name: "Paint" });
    const erase = screen.getByRole("button", { name: "Erase" });
    expect(paint.getAttribute("aria-pressed")).toBe("true");
    expect(erase.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(erase);
    expect(onMode).toHaveBeenCalledWith("erase");
    fireEvent.click(paint);
    expect(onMode).toHaveBeenLastCalledWith("paint");
    const group = screen.getByRole("group", { name: "Terrain mode" });
    expect(group).toBeTruthy();
  });

  it("New brush is disabled without editorContext and carries the not-available title", async () => {
    mountGba(fakeLibrary([]));
    const button = screen.getByRole("button", { name: /new brush/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("title")).toBe("The brush editor is not available yet");
    fireEvent.click(button);
    expect(screen.getByRole("button", { name: /new brush/i })).toBeTruthy();
    expect(screen.queryByLabelText(/brush name/i)).toBeNull();
  });

  it("New brush opens the editor when editorContext is given", async () => {
    mountGba(fakeLibrary([]), { editorContext });
    const button = screen.getByRole("button", { name: /new brush/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("title")).toBeNull();
    fireEvent.click(button);
    expect(screen.getByLabelText(/brush name/i)).toBeTruthy();
  });

  it("Edit <name> appears on a same-family row and opens the editor with the brush name", async () => {
    mountGba(fakeLibrary([gba("a", "Grass")]), { editorContext });
    await findRow(/Grass/);
    fireEvent.click(screen.getByRole("button", { name: /^edit Grass$/i }));
    expect(screen.getByLabelText(/brush name/i)).toBeTruthy();
    expect((screen.getByLabelText(/brush name/i) as HTMLInputElement).value).toBe("Grass");
  });

  it("no Edit button on a different-family row", async () => {
    mountGba(fakeLibrary([gbc("g", "Johto grass")]), { editorContext, family: "gba", tilesetFiles: [P1, S1] });
    await findRow(/Johto grass/);
    expect(screen.queryByRole("button", { name: /^edit Johto grass$/i })).toBeNull();
  });

  it("a controlled mode change is reflected by aria-pressed", async () => {
    const { rerender } = mountGba(fakeLibrary([]));
    rerender(<TerrainPanel family="gba" library={fakeLibrary([])} tilesetFiles={[P1, S1]} split={SPLIT} selectedId={null} mode="erase" onSelect={vi.fn()} onMode={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Erase" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Paint" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("handled keys (arrows, Enter) stay in the panel; other keys still reach the window so tool shortcuts work", async () => {
    const outer = vi.fn();
    window.addEventListener("keydown", outer);
    mountGba(fakeLibrary([gba("a", "Grass"), gba("b", "Pond")]));
    const row = await findRow(/Grass/);
    fireEvent.keyDown(row, { key: "ArrowDown" });
    fireEvent.keyDown(row, { key: "Enter" });
    expect(outer).not.toHaveBeenCalled();
    fireEvent.keyDown(row, { key: "g" });
    fireEvent.keyDown(row, { key: "z", ctrlKey: true });
    window.removeEventListener("keydown", outer);
    expect(outer).toHaveBeenCalledTimes(2);
  });
});

describe("TerrainPanel brush editor (14B-5b)", () => {
  const button = (name: RegExp | string) => screen.getByRole("button", { name }) as HTMLButtonElement;
  const shape = (mask: number) => document.querySelector(`[data-mask="${mask}"]`) as HTMLButtonElement;

  it("without editorContext there are no Edit buttons", async () => {
    mountGba(fakeLibrary([gba("a", "Grass")]));
    await findRow(/Grass/);
    expect(screen.queryByRole("button", { name: /^edit Grass$/i })).toBeNull();
  });

  it("New brush stays disabled while the open map's tileset files are unknown", async () => {
    mountGba(fakeLibrary([]), { editorContext, tilesetFiles: undefined });
    const newButton = button(/new brush/i);
    expect(newButton.disabled).toBe(true);
    expect(newButton.getAttribute("title")).toMatch(/tileset files are unknown/i);
  });

  it("while the editor is open it replaces the brush list, and Cancel brings the list back unchanged", async () => {
    const lib = fakeLibrary([gba("a", "Grass")]);
    mountGba(lib, { editorContext });
    await findRow(/Grass/);
    fireEvent.click(button(/new brush/i));
    expect(screen.queryByRole("list", { name: "Terrain brushes" })).toBeNull();
    expect(screen.getByRole("list", { name: "Shapes" })).toBeTruthy();
    expect(button(/new brush/i).disabled).toBe(true);
    fireEvent.click(button("Cancel"));
    expect(screen.queryByRole("list", { name: "Shapes" })).toBeNull();
    expect(await findRow(/Grass/)).toBeTruthy();
    expect(lib.create).not.toHaveBeenCalled();
    expect(lib.replace).not.toHaveBeenCalled();
  });

  it("a saved new brush is appended to the list in place and put in hand through onSelect", async () => {
    const lib = fakeLibrary([gba("a", "Grass")]);
    const { onSelect, update } = mountGba(lib, { editorContext });
    await findRow(/Grass/);
    fireEvent.click(button(/new brush/i));
    fireEvent.change(screen.getByLabelText("Brush name"), { target: { value: "New" } });
    fireEvent.click(shape(255));
    fireEvent.click(button("Assign palette block"));
    update({ editorContext: { stamp: { width: 1, height: 1, cells: [{ metatileId: 4 }] } } });
    fireEvent.click(button("Assign palette block as erase block"));
    fireEvent.click(button("Save"));
    await waitFor(() => expect(lib.create).toHaveBeenCalledTimes(1));
    // The new brush opened with the open map's own tileset files and split.
    expect(lib.create.mock.calls[0]![0]).toMatchObject({ name: "New", family: "gba", tilesetFiles: [P1, S1], split: SPLIT });
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows().map((row) => row.textContent)).toEqual([expect.stringContaining("Grass"), expect.stringContaining("New")]);
    expect(onSelect).toHaveBeenCalledWith("new");
    expect(lib.list).toHaveBeenCalledTimes(1);
  });

  it("a saved edit replaces that row in place, keeps the order, and selects the brush", async () => {
    const lib = fakeLibrary([gba("a", "Grass"), gba("b", "Pond")]);
    const edited = { ...gba("a", "Grass"), roles: { "255": { metatileId: 7, collision: 0, elevation: 3 } } };
    lib.replace.mockResolvedValue(edited);
    const { onSelect } = mountGba(lib, { editorContext });
    await findRow(/Grass/);
    fireEvent.click(button(/^edit Grass$/i));
    expect((screen.getByLabelText("Brush name") as HTMLInputElement).value).toBe("Grass");
    fireEvent.click(button("Save"));
    await waitFor(() => expect(lib.replace).toHaveBeenCalledWith("a", expect.objectContaining({ extraMembers: [] })));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[0]!.textContent).toContain("Grass");
    expect(rows()[0]!.querySelector("img")?.getAttribute("src")).toBe("/api/metatile/layout/7.png");
    expect(rows()[1]!.textContent).toContain("Pond");
    expect(onSelect).toHaveBeenCalledWith("a");
  });

  it("a broken brush and a tileset-incompatible brush of the right family can be edited; a different-family brush cannot", async () => {
    const broken = { ...gba("a", "Broken"), roles: { "1": { metatileId: 1, collision: 0, elevation: 3 } } };
    const elsewhere = gba("b", "Elsewhere", S2);
    mountGba(fakeLibrary([broken, elsewhere, gbc("g", "Johto grass")]), { editorContext });
    await findRow(/Broken/);
    expect(button(/^edit Broken$/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^edit Johto grass$/i })).toBeNull();
    fireEvent.click(button(/^edit Elsewhere$/i));
    expect((screen.getByLabelText("Brush name") as HTMLInputElement).value).toBe("Elsewhere");
  });

  it("repairing an incompatible brush saves it but does not put it in hand", async () => {
    const lib = fakeLibrary([gba("b", "Elsewhere", S2)]);
    lib.replace.mockResolvedValue(gba("b", "Elsewhere", S2));
    const { onSelect } = mountGba(lib, { editorContext });
    await findRow(/Elsewhere/);
    fireEvent.click(button(/^edit Elsewhere$/i));
    fireEvent.click(button("Save"));
    await waitFor(() => expect(lib.replace).toHaveBeenCalledTimes(1));
    await findRow(/Elsewhere/);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("the editor passes the active stamp through: Assign palette block is enabled for a one-cell stamp", async () => {
    mountGba(fakeLibrary([]), { editorContext });
    fireEvent.click(button(/new brush/i));
    fireEvent.click(shape(255));
    expect(button("Assign palette block").disabled).toBe(false);
  });

  /** Open Edit on Grass and press Save while the library's replace is still pending. */
  async function saveInFlight(lib: ReturnType<typeof fakeLibrary>) {
    let finish: (brush: TerrainBrush) => void = () => {};
    lib.replace.mockReturnValue(new Promise<TerrainBrush>((resolve) => { finish = resolve; }));
    const view = mountGba(lib, { editorContext });
    await findRow(/Grass/);
    fireEvent.click(button(/^edit Grass$/i));
    fireEvent.click(button("Save"));
    expect(button("Cancel").disabled).toBe(true);
    return { ...view, finish };
  }

  it("a save that finishes after the panel was unmounted (map switch) does not select the brush", async () => {
    const lib = fakeLibrary([gba("a", "Grass")]);
    const { onSelect, unmount, finish } = await saveInFlight(lib);
    unmount();
    finish(gba("a", "Grass"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(lib.replace).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("a save that finishes after the library prop changed does not select the brush or touch the new library's list", async () => {
    const lib = fakeLibrary([gba("a", "Grass")]);
    const { onSelect, update, finish } = await saveInFlight(lib);
    const other = fakeLibrary([gba("z", "Zed")]);
    update({ library: other });
    finish({ ...gba("a", "Grass"), name: "Renamed" });
    await findRow(/Zed/);
    expect(onSelect).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(1);
    expect(screen.queryByText("Renamed")).toBeNull();
  });
});
