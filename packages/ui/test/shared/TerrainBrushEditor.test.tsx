import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { TerrainBrush } from "@pokemap/core/terrain/model";
import { TerrainBrushEditor, type TerrainBrushEditorProps } from "../../src/shared/TerrainBrushEditor.js";
import type { TerrainLibrary } from "../../src/shared/terrainApi.js";

const P1 = "data/tilesets/primary/general/metatiles.bin";
const S1 = "data/tilesets/secondary/petalburg/metatiles.bin";
const SPLIT = { metatiles: 512, palettes: 6, version: "emerald" };

const gba = (over: Partial<TerrainBrush> = {}): TerrainBrush => ({
  id: "a", name: "Grass", family: "gba", tilesetFiles: [P1, S1], split: SPLIT,
  roles: { "255": { metatileId: 26, collision: 0, elevation: 3 } },
  extraMembers: [], erase: { metatileId: 2, collision: 0, elevation: 3 }, createdAt: 1, ...over,
});
const gbc = (over: Partial<TerrainBrush> = {}): TerrainBrush => ({
  id: "g", name: "Johto grass", family: "gbc", tilesetFiles: ["data/tilesets/johto_metatiles.bin"],
  roles: { "255": { metatileId: 5 } }, extraMembers: [], erase: { metatileId: 6 }, createdAt: 1, ...over,
});

type FakeLibrary = TerrainLibrary & { [K in keyof TerrainLibrary]: ReturnType<typeof vi.fn> };
const fakeLibrary = (): FakeLibrary => ({
  list: vi.fn(async () => []),
  create: vi.fn(async (b: object) => ({ ...b, id: "new1", createdAt: 5 })),
  replace: vi.fn(async (id: string, body: object) => ({ ...gba(), ...body, id })),
  rename: vi.fn(),
  remove: vi.fn(),
}) as never;

const one = (metatileId: number, extra: { collision?: number; elevation?: number } = {}) => ({ width: 1, height: 1, cells: [{ metatileId, ...extra }] });

function setup(over: Partial<TerrainBrushEditorProps> = {}) {
  const library = fakeLibrary();
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const base: TerrainBrushEditorProps = { family: "gba", library, brush: null, tilesetFiles: [P1, S1], split: SPLIT, stamp: one(3), onClose, onSaved };
  const view = render(<TerrainBrushEditor {...base} {...over} />);
  const again = (next: Partial<TerrainBrushEditorProps>) => view.rerender(<TerrainBrushEditor {...base} {...over} {...next} />);
  return { library, onClose, onSaved, again, ...view };
}

const shape = (mask: number) => document.querySelector(`[data-mask="${mask}"]`) as HTMLButtonElement;
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const reasons = () => screen.queryByRole("alert", { name: /why this brush/i })?.textContent ?? "";

beforeEach(() => vi.restoreAllMocks());

describe("TerrainBrushEditor header (14B-5b behaviour 1)", () => {
  it("a new brush starts with an empty name; Save and Cancel are present", () => {
    setup();
    expect((screen.getByLabelText("Brush name") as HTMLInputElement).value).toBe("");
    expect(button("Save")).toBeTruthy();
    expect(button("Cancel")).toBeTruthy();
  });

  it("editing starts with the brush name and cannot rename it", () => {
    setup({ brush: gba() });
    const input = screen.getByLabelText("Brush name") as HTMLInputElement;
    expect(input.value).toBe("Grass");
    expect(input.readOnly).toBe(true);
  });

  it("Cancel calls onClose and saves nothing", () => {
    const { onClose, library } = setup({ brush: gba() });
    fireEvent.click(button("Cancel"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(library.create).not.toHaveBeenCalled();
    expect(library.replace).not.toHaveBeenCalled();
  });
});

describe("TerrainBrushEditor role grid (behaviour 2)", () => {
  it("lists 47 shapes: the 13 core in order, then the other 34 ascending", () => {
    setup();
    const list = screen.getByRole("list", { name: "Shapes" });
    const masks = within(list).getAllByRole("listitem").map((li) => Number(li.querySelector("button")!.getAttribute("data-mask")));
    expect(masks).toHaveLength(47);
    expect(masks.slice(0, 13)).toEqual([255, 124, 241, 199, 31, 112, 193, 7, 28, 253, 247, 223, 127]);
    expect(masks.slice(13, 22)).toEqual([0, 1, 4, 5, 16, 17, 20, 21, 23]);
    expect(masks[46]).toBe(245);
    const rest = masks.slice(13);
    expect(rest).toEqual([...rest].sort((a, b) => a - b));
    expect(new Set(masks).size).toBe(47);
  });

  it("each shape button is labelled from roleLabel and carries a 3x3 glyph (set bit filled, centre always filled)", () => {
    setup();
    expect(button("centre (255)").getAttribute("data-mask")).toBe("255");
    expect(button("edge-N (124)").getAttribute("data-mask")).toBe("124");
    const glyph = (mask: number) => shape(mask).querySelector(".terrain-editor__glyph")!.getAttribute("data-glyph");
    // Reading order NW N NE / W C E / SW S SE. 124 = E SE S SW W; 7 = N NE E; 0 = nothing.
    expect(glyph(255)).toBe("111111111");
    expect(glyph(124)).toBe("000111111");
    expect(glyph(7)).toBe("011011000");
    expect(glyph(0)).toBe("000010000");
    expect(shape(124).querySelectorAll(".terrain-editor__glyph-cell")).toHaveLength(9);
  });

  it("the drawn glyph cells (not just data-glyph) are filled where a bit is set", () => {
    setup();
    // Cell indices in reading order: 0 NW, 1 N, 2 NE, 3 W, 4 centre, 5 E, 6 SW, 7 S, 8 SE.
    const filled = (mask: number) => [...shape(mask).querySelectorAll(".terrain-editor__glyph-cell")].flatMap((cell, index) => (cell.classList.contains("terrain-editor__glyph-cell--on") ? [index] : []));
    expect(filled(255)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(filled(124)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(filled(7)).toEqual([1, 2, 4, 5]);
    expect(filled(0)).toEqual([4]);
  });

  it("a mapped shape's label also says it is mapped and names its block; an unmapped one keeps the plain label", () => {
    setup({ brush: gba() });
    expect(button("centre (255), mapped, block 0x1A")).toBeTruthy();
    expect(button("edge-N (124)")).toBeTruthy();
  });

  it("clicking a shape selects it through aria-pressed, one at a time", () => {
    setup();
    expect(shape(124).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(shape(124));
    expect(shape(124).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(shape(241));
    expect(shape(124).getAttribute("aria-pressed")).toBe("false");
    expect(shape(241).getAttribute("aria-pressed")).toBe("true");
  });

  it("a mapped shape shows a mapped marker, its thumbnail and its block id in hex; an unmapped one shows none", () => {
    setup({ brush: gba(), thumbnailSrc: (id) => `/t/${id}.png` });
    expect(shape(255).querySelector(".terrain-editor__mapped")).not.toBeNull();
    expect(shape(255).getAttribute("data-mapped")).toBe("true");
    expect(shape(255).querySelector("img")!.getAttribute("src")).toBe("/t/26.png");
    expect(shape(255).textContent).toContain("0x1A");
    expect(shape(124).querySelector(".terrain-editor__mapped")).toBeNull();
    expect(shape(124).querySelector("img")).toBeNull();
    expect(shape(124).getAttribute("data-mapped")).toBeNull();
  });

  it("without thumbnailSrc a mapped shape has the id but no picture", () => {
    setup({ brush: gba() });
    expect(shape(255).querySelector("img")).toBeNull();
    expect(shape(255).textContent).toContain("0x1A");
  });
});

describe("TerrainBrushEditor assign and clear (behaviour 3)", () => {
  it("Assign palette block needs a selected shape and a single-cell stamp with a block", () => {
    const { again } = setup();
    expect(button("Assign palette block").disabled).toBe(true);
    fireEvent.click(shape(124));
    expect(button("Assign palette block").disabled).toBe(false);
    again({ stamp: { width: 2, height: 1, cells: [{ metatileId: 3 }, { metatileId: 4 }] } });
    expect(button("Assign palette block").disabled).toBe(true);
    again({ stamp: { width: 1, height: 1, cells: [{}] } });
    expect(button("Assign palette block").disabled).toBe(true);
    again({ stamp: null });
    expect(button("Assign palette block").disabled).toBe(true);
  });

  it("assigning sets the selected shape's block", () => {
    setup({ thumbnailSrc: (id) => `/t/${id}.png` });
    fireEvent.click(shape(124));
    fireEvent.click(button("Assign palette block"));
    expect(shape(124).textContent).toContain("0x03");
    expect(shape(124).querySelector("img")!.getAttribute("src")).toBe("/t/3.png");
    expect(shape(255).querySelector("img")).toBeNull();
  });

  it("Clear role removes the selected shape's block", () => {
    setup({ brush: gba({ roles: { "255": { metatileId: 26, collision: 0, elevation: 3 }, "124": { metatileId: 27, collision: 0, elevation: 3 } } }) });
    expect(screen.getByText("2 of 47 shapes mapped")).toBeTruthy();
    fireEvent.click(shape(124));
    fireEvent.click(button("Clear role"));
    expect(shape(124).getAttribute("data-mapped")).toBeNull();
    expect(screen.getByText("1 of 47 shapes mapped")).toBeTruthy();
  });

  it("Clear role is disabled for the centre (255) with an explaining title, and for an unmapped shape", () => {
    setup({ brush: gba() });
    fireEvent.click(shape(255));
    expect(button("Clear role").disabled).toBe(true);
    expect(button("Clear role").getAttribute("title")).toMatch(/centre.*required/i);
    fireEvent.click(shape(124));
    expect(button("Clear role").disabled).toBe(true);
  });

  it("T6: a role assigned from a stamp cell takes that cell's collision and elevation, else 0 and 3", () => {
    const { again } = setup({ stamp: one(3, { collision: 1, elevation: 5 }) });
    fireEvent.click(shape(124));
    fireEvent.click(button("Assign palette block"));
    expect(field("Collision").value).toBe("1");
    expect(field("Elevation").value).toBe("5");
    again({ stamp: one(4) });
    fireEvent.click(shape(241));
    fireEvent.click(button("Assign palette block"));
    expect(field("Collision").value).toBe("0");
    expect(field("Elevation").value).toBe("3");
  });

  it("T6: the last edited role's collision and elevation win over the stamp cell", () => {
    const { again } = setup({ stamp: one(3, { collision: 1, elevation: 5 }) });
    fireEvent.click(shape(255));
    fireEvent.click(button("Assign palette block"));
    type("Collision", "2");
    again({ stamp: one(4, { collision: 0, elevation: 0 }) });
    fireEvent.click(shape(124));
    fireEvent.click(button("Assign palette block"));
    expect(field("Collision").value).toBe("2");
    expect(field("Elevation").value).toBe("5");
  });

  it("a GBC role stores only the block id", async () => {
    const { library, again } = setup({ family: "gbc", split: undefined, tilesetFiles: ["data/tilesets/johto_metatiles.bin"], stamp: one(3, { collision: 1, elevation: 5 }) });
    fireEvent.click(shape(255));
    fireEvent.click(button("Assign palette block"));
    again({ stamp: one(4) });
    fireEvent.click(button("Assign palette block as erase block"));
    fireEvent.change(screen.getByLabelText("Brush name"), { target: { value: "Tall grass" } });
    fireEvent.click(button("Save"));
    await waitFor(() => expect(library.create).toHaveBeenCalledTimes(1));
    const body = library.create.mock.calls[0]![0] as TerrainBrush;
    expect(body.roles).toEqual({ "255": { metatileId: 3 } });
    expect(body.erase).toEqual({ metatileId: 4 });
  });
});

describe("TerrainBrushEditor GBA role fields (behaviour 4)", () => {
  const mapped = () => setup({ brush: gba({ roles: { "255": { metatileId: 26, collision: 2, elevation: 7 } } }) });

  it("shows the selected role's collision and elevation, and none before a shape is selected", () => {
    mapped();
    expect(screen.queryByLabelText("Collision")).toBeNull();
    fireEvent.click(shape(255));
    expect(field("Collision").value).toBe("2");
    expect(field("Elevation").value).toBe("7");
  });

  it("no fields for an unmapped shape", () => {
    mapped();
    fireEvent.click(shape(124));
    expect(screen.queryByLabelText("Collision")).toBeNull();
    expect(screen.queryByLabelText("Elevation")).toBeNull();
  });

  it("a valid edit is saved with the role", async () => {
    const { library } = mapped();
    fireEvent.click(shape(255));
    type("Collision", "3");
    type("Elevation", "15");
    fireEvent.click(button("Save"));
    await waitFor(() => expect(library.replace).toHaveBeenCalledTimes(1));
    expect((library.replace.mock.calls[0]![1] as { roles: object }).roles).toEqual({ "255": { metatileId: 26, collision: 3, elevation: 15 } });
  });

  it.each([["collision", "Collision", "4"], ["collision", "Collision", "-1"], ["collision", "Collision", "1.5"], ["collision", "Collision", ""], ["elevation", "Elevation", "16"], ["elevation", "Elevation", "2.5"]])(
    "%s %s = %j is invalid: aria-invalid, Save disabled, the reason listed",
    (_name, label, value) => {
      mapped();
      fireEvent.click(shape(255));
      type(label!, value!);
      expect(field(label!).getAttribute("aria-invalid")).toBe("true");
      expect(button("Save").disabled).toBe(true);
      expect(reasons()).toContain(`${label} of centre (255) must be a whole number`);
    },
  );

  it("the range edges 0 and 3 / 0 and 15 are valid, and fixing a bad value re-enables Save", () => {
    mapped();
    fireEvent.click(shape(255));
    type("Collision", "9");
    expect(button("Save").disabled).toBe(true);
    type("Collision", "0");
    expect(field("Collision").getAttribute("aria-invalid")).toBeNull();
    type("Elevation", "0");
    type("Elevation", "15");
    expect(button("Save").disabled).toBe(false);
  });
});

describe("TerrainBrushEditor GBC collision badges (behaviour 5)", () => {
  const byBlock = Array.from({ length: 8 }, () => ({ tl: 0, tr: 0, bl: 0, br: 0 }));
  byBlock[5] = { tl: 0, tr: 1, bl: 2, br: 2 };
  const gbcCollision = { byBlock, info: { "0": { name: "COLL_FLOOR" }, "1": { name: "WATER" }, "2": { name: "BUOY" } } };

  it("shows the selected block's four quadrants by name, read-only, with no number inputs", () => {
    setup({ family: "gbc", brush: gbc(), split: undefined, gbcCollision });
    fireEvent.click(shape(255));
    const badges = [...document.querySelectorAll('[data-owner="role"] .terrain-editor__badge')].map((el) => el.textContent);
    expect(badges).toEqual(["tl COLL_FLOOR", "tr WATER", "bl BUOY", "br BUOY"]);
    expect(screen.queryByLabelText("Collision")).toBeNull();
    expect(screen.queryByLabelText("Elevation")).toBeNull();
    expect(screen.queryAllByRole("spinbutton")).toHaveLength(0);
  });

  it("a block past the collision table says so instead of crashing", () => {
    setup({ family: "gbc", brush: gbc({ roles: { "255": { metatileId: 200 } } }), split: undefined, gbcCollision });
    fireEvent.click(shape(255));
    expect(screen.getByText(/no collision data/i)).toBeTruthy();
  });

  it("a raw value with no info entry falls back to its number", () => {
    const sparse = { byBlock, info: { "0": { name: "COLL_FLOOR" } } };
    setup({ family: "gbc", brush: gbc(), split: undefined, gbcCollision: sparse });
    fireEvent.click(shape(255));
    expect([...document.querySelectorAll('[data-owner="role"] .terrain-editor__badge')].map((el) => el.textContent)).toEqual(["tl COLL_FLOOR", "tr 1", "bl 2", "br 2"]);
  });

  it("the erase block's quadrants are shown too (T7), without selecting a shape", () => {
    setup({ family: "gbc", brush: gbc({ erase: { metatileId: 5 } }), split: undefined, gbcCollision });
    expect([...document.querySelectorAll('[data-owner="erase"] .terrain-editor__badge')].map((el) => el.textContent)).toEqual(["tl COLL_FLOOR", "tr WATER", "bl BUOY", "br BUOY"]);
    expect(document.querySelector('[data-owner="role"]')).toBeNull();
  });

  it("a GBA brush never shows badges", () => {
    setup({ brush: gba(), gbcCollision });
    fireEvent.click(shape(255));
    expect(document.querySelector(".terrain-editor__badge")).toBeNull();
  });
});

describe("TerrainBrushEditor erase block (behaviour 6)", () => {
  it("a new brush starts with no erase block and Save is refused for it", () => {
    setup();
    expect(screen.getByText("No erase block yet.")).toBeTruthy();
    expect(reasons()).toContain("An erase block is required.");
    expect(screen.queryByLabelText("Erase collision")).toBeNull();
  });

  it("Assign palette block as erase block follows the single-cell rule", () => {
    const { again } = setup();
    expect(button("Assign palette block as erase block").disabled).toBe(false);
    again({ stamp: { width: 2, height: 1, cells: [{ metatileId: 3 }, { metatileId: 4 }] } });
    expect(button("Assign palette block as erase block").disabled).toBe(true);
    again({ stamp: null });
    expect(button("Assign palette block as erase block").disabled).toBe(true);
  });

  it("assigning takes the stamp cell's collision and elevation (else 0 and 3) on GBA and satisfies the requirement", () => {
    const { again } = setup({ stamp: one(4, { collision: 1, elevation: 9 }) });
    fireEvent.click(button("Assign palette block as erase block"));
    expect(screen.getByText("Block 0x04")).toBeTruthy();
    expect(field("Erase collision").value).toBe("1");
    expect(field("Erase elevation").value).toBe("9");
    expect(reasons()).not.toContain("erase block is required");
    again({ stamp: one(8) });
    fireEvent.click(button("Assign palette block as erase block"));
    expect(field("Erase collision").value).toBe("0");
    expect(field("Erase elevation").value).toBe("3");
  });

  it("the erase fields validate like the role fields", () => {
    setup({ brush: gba() });
    type("Erase collision", "4");
    expect(field("Erase collision").getAttribute("aria-invalid")).toBe("true");
    expect(button("Save").disabled).toBe(true);
    expect(reasons()).toContain("Erase collision must be a whole number from 0 to 3.");
    type("Erase collision", "1");
    type("Erase elevation", "16");
    expect(button("Save").disabled).toBe(true);
    type("Erase elevation", "4");
    expect(button("Save").disabled).toBe(false);
  });

  it("GBC has no erase number fields", () => {
    setup({ family: "gbc", brush: gbc(), split: undefined });
    expect(screen.queryByLabelText("Erase collision")).toBeNull();
    expect(screen.getByText("Block 0x06")).toBeTruthy();
  });

  it("an erase block that is also a terrain block is refused", () => {
    const { again } = setup({ brush: gba() });
    again({ stamp: one(26) });
    fireEvent.click(button("Assign palette block as erase block"));
    expect(reasons()).toMatch(/erase block is also a terrain block/i);
    expect(button("Save").disabled).toBe(true);
  });
});

describe("TerrainBrushEditor extra members (behaviour 7)", () => {
  it("adds the stamp block, ignores a duplicate, and removes one by its button", () => {
    const { again } = setup({ brush: gba() });
    fireEvent.click(button("Add palette block as extra member"));
    fireEvent.click(button("Add palette block as extra member"));
    again({ stamp: one(12) });
    fireEvent.click(button("Add palette block as extra member"));
    expect(screen.getByText("0x03")).toBeTruthy();
    expect(screen.getByText("0x0C")).toBeTruthy();
    expect(screen.getAllByText("0x03")).toHaveLength(1);
    fireEvent.click(button("Remove extra member 0x03"));
    expect(screen.queryByText("0x03")).toBeNull();
    expect(screen.getByText("0x0C")).toBeTruthy();
  });

  it("the add button follows the single-cell rule", () => {
    const { again } = setup();
    expect(button("Add palette block as extra member").disabled).toBe(false);
    again({ stamp: { width: 3, height: 3, cells: Array.from({ length: 9 }, (_, i) => ({ metatileId: i })) } });
    expect(button("Add palette block as extra member").disabled).toBe(true);
  });

  it("an extra member equal to the erase block is refused", () => {
    const { again } = setup({ brush: gba(), stamp: one(2) });
    fireEvent.click(button("Add palette block as extra member"));
    expect(reasons()).toMatch(/erase block is also a terrain block/i);
    again({});
    fireEvent.click(button("Remove extra member 0x02"));
    expect(button("Save").disabled).toBe(false);
  });
});

describe("TerrainBrushEditor mapped summary (behaviour 8)", () => {
  it("counts mapped shapes and names every unmapped one through roleLabel", () => {
    setup({ brush: gba({ roles: { "255": { metatileId: 26, collision: 0, elevation: 3 }, "124": { metatileId: 27, collision: 0, elevation: 3 } } }) });
    expect(screen.getByText("2 of 47 shapes mapped")).toBeTruthy();
    expect(screen.getByText("Shapes using a fallback")).toBeTruthy();
    const items = [...document.querySelectorAll(".terrain-editor__fallback-list li")].map((li) => li.textContent);
    expect(items).toHaveLength(45);
    expect(items).toContain("edge-E (241)");
    expect(items).toContain("outer-NW (28)");
    expect(items).toContain("open-N-E-S-W (0)");
    expect(items).not.toContain("centre (255)");
    expect(items).not.toContain("edge-N (124)");
  });

  it("an empty new brush has 0 of 47 mapped, and mapping a shape updates the count", () => {
    setup();
    expect(screen.getByText("0 of 47 shapes mapped")).toBeTruthy();
    fireEvent.click(shape(255));
    fireEvent.click(button("Assign palette block"));
    expect(screen.getByText("1 of 47 shapes mapped")).toBeTruthy();
    expect(document.querySelectorAll(".terrain-editor__fallback-list li")).toHaveLength(46);
  });
});

describe("TerrainBrushEditor fill nine roles (behaviour 9, T17)", () => {
  // Cell ids 10..18 row-major; the middle cell has no collision or elevation on purpose.
  const nine = {
    width: 3, height: 3,
    cells: [10, 11, 12, 13, 14, 15, 16, 17, 18].map((metatileId, i) => (i === 4 ? { metatileId } : { metatileId, collision: i % 4, elevation: i })),
  };

  it("assigns the nine roles by T17 and leaves every other role and the erase block alone", async () => {
    const brush = gba({ roles: { "255": { metatileId: 26, collision: 0, elevation: 3 }, "1": { metatileId: 40, collision: 2, elevation: 6 } } });
    const { library } = setup({ brush, stamp: nine });
    fireEvent.click(button("Fill nine roles from the active 3x3 stamp"));
    fireEvent.click(button("Save"));
    await waitFor(() => expect(library.replace).toHaveBeenCalledTimes(1));
    const [id, body] = library.replace.mock.calls[0]! as [string, { roles: object; erase: object; extraMembers: number[] }];
    expect(id).toBe("a");
    expect(body.roles).toEqual({
      "28": { metatileId: 10, collision: 0, elevation: 0 },
      "124": { metatileId: 11, collision: 1, elevation: 1 },
      "112": { metatileId: 12, collision: 2, elevation: 2 },
      "31": { metatileId: 13, collision: 3, elevation: 3 },
      "255": { metatileId: 14, collision: 0, elevation: 3 },
      "241": { metatileId: 15, collision: 1, elevation: 5 },
      "7": { metatileId: 16, collision: 2, elevation: 6 },
      "199": { metatileId: 17, collision: 3, elevation: 7 },
      "193": { metatileId: 18, collision: 0, elevation: 8 },
      "1": { metatileId: 40, collision: 2, elevation: 6 },
    });
    expect(body.erase).toEqual({ metatileId: 2, collision: 0, elevation: 3 });
    expect(body.extraMembers).toEqual([]);
  });

  it("on GBC the nine roles store only block ids", async () => {
    const { library, again } = setup({ family: "gbc", brush: gbc(), split: undefined, stamp: nine });
    fireEvent.click(button("Fill nine roles from the active 3x3 stamp"));
    again({});
    fireEvent.click(button("Save"));
    await waitFor(() => expect(library.replace).toHaveBeenCalledTimes(1));
    expect((library.replace.mock.calls[0]![1] as { roles: object }).roles).toEqual({
      "28": { metatileId: 10 }, "124": { metatileId: 11 }, "112": { metatileId: 12 },
      "31": { metatileId: 13 }, "255": { metatileId: 14 }, "241": { metatileId: 15 },
      "7": { metatileId: 16 }, "199": { metatileId: 17 }, "193": { metatileId: 18 },
    });
  });

  it("is enabled only for a complete 3x3 stamp, and says why otherwise", () => {
    const { again } = setup({ stamp: nine });
    expect(button("Fill nine roles from the active 3x3 stamp").disabled).toBe(false);
    again({ stamp: { width: 3, height: 3, cells: nine.cells.map((cell, i) => (i === 7 ? {} : cell)) } });
    expect(button("Fill nine roles from the active 3x3 stamp").disabled).toBe(true);
    expect(button("Fill nine roles from the active 3x3 stamp").getAttribute("title")).toBeTruthy();
    again({ stamp: { width: 3, height: 2, cells: nine.cells.slice(0, 6) } });
    expect(button("Fill nine roles from the active 3x3 stamp").disabled).toBe(true);
    again({ stamp: { width: 2, height: 2, cells: [{ metatileId: 1 }, { metatileId: 2 }, { metatileId: 3 }, { metatileId: 4 }] } });
    expect(button("Fill nine roles from the active 3x3 stamp").disabled).toBe(true);
    again({ stamp: one(3) });
    expect(button("Fill nine roles from the active 3x3 stamp").disabled).toBe(true);
    again({ stamp: null });
    expect(button("Fill nine roles from the active 3x3 stamp").disabled).toBe(true);
  });

  it("the shapes show the filled blocks", () => {
    setup({ stamp: nine });
    fireEvent.click(button("Fill nine roles from the active 3x3 stamp"));
    expect(shape(28).textContent).toContain("0x0A");
    expect(shape(193).textContent).toContain("0x12");
    expect(screen.getByText("9 of 47 shapes mapped")).toBeTruthy();
  });
});

describe("TerrainBrushEditor save (behaviour 10)", () => {
  /** A new GBA brush that is otherwise valid: name, centre 3, erase 4. */
  function fillNew(extra: Partial<TerrainBrushEditorProps> = {}) {
    const view = setup(extra);
    fireEvent.change(screen.getByLabelText("Brush name"), { target: { value: "  Tall grass  " } });
    fireEvent.click(shape(255));
    fireEvent.click(button("Assign palette block"));
    view.again({ stamp: one(4) });
    fireEvent.click(button("Assign palette block as erase block"));
    return view;
  }

  it("a new GBA brush is created with the trimmed name, the tileset files, the split, roles, members and erase, then reported and closed", async () => {
    const { library, onSaved, onClose } = fillNew();
    fireEvent.click(button("Save"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(library.create).toHaveBeenCalledWith({
      name: "Tall grass", family: "gba", tilesetFiles: [P1, S1], split: SPLIT,
      roles: { "255": { metatileId: 3, collision: 0, elevation: 3 } }, extraMembers: [],
      erase: { metatileId: 4, collision: 0, elevation: 3 },
    });
    expect(library.replace).not.toHaveBeenCalled();
    expect(onSaved.mock.calls[0]![0]).toMatchObject({ id: "new1", name: "Tall grass" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a new GBC brush has no split key", async () => {
    const { library } = fillNew({ family: "gbc", split: undefined, tilesetFiles: ["data/tilesets/johto_metatiles.bin"] });
    fireEvent.click(button("Save"));
    await waitFor(() => expect(library.create).toHaveBeenCalledTimes(1));
    const body = library.create.mock.calls[0]![0] as object;
    expect(body).not.toHaveProperty("split");
    expect(body).toMatchObject({ family: "gbc", tilesetFiles: ["data/tilesets/johto_metatiles.bin"], roles: { "255": { metatileId: 3 } } });
  });

  it("editing replaces by id with only roles, extraMembers and erase", async () => {
    const { library, onSaved, onClose } = setup({ brush: gba({ extraMembers: [9] }) });
    fireEvent.click(button("Save"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(library.replace).toHaveBeenCalledWith("a", {
      roles: { "255": { metatileId: 26, collision: 0, elevation: 3 } }, extraMembers: [9],
      erase: { metatileId: 2, collision: 0, elevation: 3 },
    });
    expect(library.create).not.toHaveBeenCalled();
    expect(onSaved.mock.calls[0]![0]).toMatchObject({ id: "a" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("an empty new brush lists why it cannot be saved: name, centre role, erase block", () => {
    setup();
    expect(button("Save").disabled).toBe(true);
    expect(reasons()).toContain("The brush name must be 1 to 64 characters.");
    expect(reasons()).toContain("No centre role (255)");
    expect(reasons()).toContain("An erase block is required.");
  });

  it("a blank or 65-character name is refused, 64 characters is fine", () => {
    fillNew();
    fireEvent.change(screen.getByLabelText("Brush name"), { target: { value: "   " } });
    expect(button("Save").disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Brush name"), { target: { value: "x".repeat(65) } });
    expect(button("Save").disabled).toBe(true);
    expect(reasons()).toContain("1 to 64 characters");
    fireEvent.change(screen.getByLabelText("Brush name"), { target: { value: "x".repeat(64) } });
    expect(button("Save").disabled).toBe(false);
  });

  it("a new GBA brush needs the open map's split", () => {
    fillNew({ split: undefined });
    expect(button("Save").disabled).toBe(true);
    expect(reasons()).toMatch(/layout split is unknown/i);
  });

  it("a broken brush (no centre) can be repaired: it opens with the reason and saves once the centre is assigned", async () => {
    const broken = gba({ roles: { "124": { metatileId: 27, collision: 0, elevation: 3 } } });
    const { library } = setup({ brush: broken });
    expect(reasons()).toContain("No centre role (255)");
    expect(button("Save").disabled).toBe(true);
    fireEvent.click(shape(255));
    fireEvent.click(button("Assign palette block"));
    fireEvent.click(button("Save"));
    await waitFor(() => expect(library.replace).toHaveBeenCalledTimes(1));
    expect((library.replace.mock.calls[0]![1] as { roles: object }).roles).toEqual({
      "124": { metatileId: 27, collision: 0, elevation: 3 }, "255": { metatileId: 3, collision: 0, elevation: 3 },
    });
  });

  it("a failed save shows the error in a role=alert and keeps the editor open", async () => {
    const { library, onSaved, onClose } = setup({ brush: gba() });
    library.replace.mockRejectedValue(new Error("pokemap/terrain-brushes.json is locked"));
    fireEvent.click(button("Save"));
    expect((await screen.findByRole("alert")).textContent).toContain("is locked");
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Brush name")).toBeTruthy();
    expect(button("Save").disabled).toBe(false);
  });

  it("Save is not sent twice while a save is in flight", async () => {
    const { library } = setup({ brush: gba() });
    let finish: (value: unknown) => void = () => {};
    library.replace.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    fireEvent.click(button("Save"));
    expect(button("Save").disabled).toBe(true);
    expect(button("Cancel").disabled).toBe(true);
    fireEvent.click(button("Save"));
    expect(library.replace).toHaveBeenCalledTimes(1);
    finish(gba());
    await waitFor(() => expect(button("Save").disabled).toBe(false));
    expect(button("Cancel").disabled).toBe(false);
  });
});

describe("TerrainBrushEditor keys (behaviour 11)", () => {
  it("keys typed in the name input and the number inputs never reach the window shortcuts; Enter and Escape do nothing special", () => {
    const window$ = vi.fn();
    window.addEventListener("keydown", window$);
    const { onClose, library } = setup({ brush: gba() });
    fireEvent.click(shape(255));
    for (const target of [screen.getByLabelText("Brush name"), field("Collision"), field("Elevation"), field("Erase collision")]) {
      fireEvent.keyDown(target, { key: "g" });
      fireEvent.keyDown(target, { key: "Enter" });
      fireEvent.keyDown(target, { key: "Escape" });
    }
    window.removeEventListener("keydown", window$);
    expect(window$).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(library.replace).not.toHaveBeenCalled();
    expect(library.create).not.toHaveBeenCalled();
  });
});
