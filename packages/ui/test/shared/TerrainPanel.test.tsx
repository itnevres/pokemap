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
  const view = render(<TerrainPanel family="gba" library={lib} tilesetFiles={[P1, S1]} split={SPLIT} selectedId={null} mode="paint" onSelect={onSelect} onMode={onMode} thumbnailSrc={(id) => `/api/metatile/${encodeURIComponent("layout")}/${id}.png`} {...over} />);
  return { onSelect, onMode, ...view };
};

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

  it("New brush is disabled without onNew and carries the not-available title", async () => {
    mountGba(fakeLibrary([]));
    const button = screen.getByRole("button", { name: /new brush/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("title")).toBe("The brush editor is not available yet");
    fireEvent.click(button);
    expect(screen.getByRole("button", { name: /new brush/i })).toBeTruthy();
  });

  it("New brush calls onNew when given", async () => {
    const onNew = vi.fn();
    mountGba(fakeLibrary([]), { onNew });
    const button = screen.getByRole("button", { name: /new brush/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("title")).toBeNull();
    fireEvent.click(button);
    expect(onNew).toHaveBeenCalledTimes(1);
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
