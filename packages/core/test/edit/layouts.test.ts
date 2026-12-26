import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Anchor, LayoutChangePlan } from "../../src/edit/layoutChange.js";
import { planGbaResize } from "../../src/edit/layouts.js";
import { parseBlocks } from "../../src/load/blocks.js";
import { openProject } from "../../src/project.js";
import { writeFilesAtomically } from "../../src/write/atomic.js";
import { makeGbaFixture } from "../blockEdit/gbaFixture.js";

/**
 * A made-up project in a temp folder, written with CRLF and tabs. Expected files
 * are the same text builders fed with numbers worked out by hand, so nothing
 * expected here comes from the planner.
 *
 *   Town and Twin share the 4x3 layout MAIN. North (5x4) is above Town, West (3x3)
 *   to its left, OneWay (5x4) links down to Twin with no link back.
 */

type Json = Record<string, unknown>;
interface Lay { id: string; width: number; height: number; [key: string]: unknown }
interface MapSpec {
  layout: string; objects?: number[][]; warps?: number[][]; coords?: number[][]; signs?: number[][];
  links?: [string, number, string][] | 0; extra?: Json;
}
interface Spec { layouts: Lay[]; maps: Record<string, MapSpec>; bins: Record<string, number[]> }

const word = (id: number, collision: number, elevation: number): number => id | (collision << 10) | (elevation << 12);
const u16 = (values: number[]): Buffer => {
  const b = Buffer.alloc(values.length * 2);
  values.forEach((v, i) => b.writeUInt16LE(v, i * 2));
  return b;
};

/** MAIN's twelve cells differ in elevation, so each can be told apart. */
const [c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c11, c12] =
  Array.from({ length: 12 }, (_, i) => word(1, 0, i + 1)) as [number, number, number, number, number, number, number, number, number, number, number, number];
const MAIN_CELLS = [c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c11, c12];
/** Border words as border.bin holds them: collision 0. */
const BORDER = [1, 2, 3, 0];
/** The same blocks as a filled cell must hold them: collision 1, elevation 0. */
const [F1, F2, F3, F0] = [word(1, 1, 0), word(2, 1, 0), word(3, 1, 0), word(0, 1, 0)] as const;

const TOP_LEFT: Anchor = { col: "left", row: "top" };
const CENTRE_BOTTOM: Anchor = { col: "centre", row: "bottom" };

const text = (value: unknown): string => JSON.stringify(value, null, "\t").replaceAll("\n", "\r\n") + "\r\n";

const layoutsText = (layouts: Lay[]): string => text({
  layouts_table_label: "gLayouts",
  // pokefirered keeps empty entries, so a layout's index is not its rank among the real ones.
  layouts: [{}, ...layouts.map(({ id, width, height, ...rest }) => ({
    id, name: `${id}_Layout`, width, height, border_width: 2, border_height: 2, unknown_key: [1, { a: null }],
    primary_tileset: "gTileset_A", secondary_tileset: "gTileset_S", layout_version: "emerald",
    border_filepath: `data/layouts/${id}/border.bin`, blockdata_filepath: `data/layouts/${id}/map.bin`, ...rest,
  }))],
});

const mapText = (name: string, m: MapSpec): string => text({
  id: `MAP_${name}`, name, layout: m.layout, ...m.extra,
  connections: m.links === 0 ? 0 : (m.links ?? []).map(([map, offset, direction]) => ({ map: `MAP_${map}`, offset, direction })),
  object_events: (m.objects ?? []).map(([x, y]) => ({ graphics_id: "G", x, y, elevation: 3 })),
  warp_events: (m.warps ?? []).map(([x, y]) => ({ x, y, elevation: 0, dest_map: "MAP_Town", dest_warp_id: "0" })),
  coord_events: (m.coords ?? []).map(([x, y]) => ({ type: "trigger", x, y, elevation: 3 })),
  bg_events: (m.signs ?? []).map(([x, y]) => ({ type: "sign", x, y, elevation: 0 })),
});

const baseSpec = (): Spec => ({
  layouts: [
    { id: "NORTH", width: 5, height: 4 }, { id: "MAIN", width: 4, height: 3 }, { id: "WEST", width: 3, height: 3 },
  ],
  maps: {
    Loner: { layout: "WEST", objects: [[1, 1]], links: 0 },
    Town: {
      layout: "MAIN", objects: [[0, 0]], warps: [[3, 2]], coords: [[1, 2]], signs: [[5, 1]],
      links: [["North", 1, "up"], ["West", 0, "left"], ["Loner", 5, "dive"]],
    },
    Twin: { layout: "MAIN", warps: [[2, 0]], links: [["Town", 1, "right"]] },
    North: { layout: "NORTH", objects: [[2, 2]], links: [["Town", -1, "down"]] },
    West: { layout: "WEST", links: [["Loner", 0, "up"], ["Town", 0, "right"]] },
    OneWay: { layout: "NORTH", links: [["Twin", 2, "down"]] },
  },
  bins: { NORTH: Array<number>(20).fill(1), MAIN: MAIN_CELLS, WEST: Array<number>(9).fill(2) },
});

const created: string[] = [];
afterEach(() => { while (created.length > 0) rmSync(created.pop()!, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

function put(root: string, rel: string, data: string | Buffer): void {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}

function build(edit: (spec: Spec) => void = () => {}): { root: string; spec: Spec } {
  const spec = baseSpec();
  edit(spec);
  const root = makeGbaFixture();
  created.push(root);
  put(root, "data/layouts/layouts.json", layoutsText(spec.layouts));
  for (const l of spec.layouts) {
    put(root, `data/layouts/${l.id}/map.bin`, u16(spec.bins[l.id]!));
    put(root, `data/layouts/${l.id}/border.bin`, u16(BORDER));
  }
  for (const [name, m] of Object.entries(spec.maps)) put(root, `data/maps/${name}/map.json`, mapText(name, m));
  put(root, "data/maps/map_groups.json", text({ group_order: ["g"], g: Object.keys(spec.maps) }));
  return { root, spec };
}

const plan = (root: string, width: number, height: number, anchor: Anchor = TOP_LEFT, map = "Town"): LayoutChangePlan =>
  planGbaResize(openProject(root), { kind: "resize", map, width, height, anchor });

const relOf = (root: string, path: string): string => path.slice(root.replaceAll("\\", "/").length + 1);
const filesOf = (root: string, p: LayoutChangePlan): Record<string, Buffer> =>
  Object.fromEntries(p.files.map((f) => [relOf(root, f.path), f.after]));
const codes = (p: LayoutChangePlan): string[] => p.refusals.map((r) => r.code);
const message = (p: LayoutChangePlan, code: string): string[] => p.impact.filter((i) => i.code === code).map((i) => i.message);
const words = (b: Buffer): number[] => Array.from({ length: b.length / 2 }, (_, i) => b.readUInt16LE(i * 2));

function expectRefused(p: LayoutChangePlan, expected: string[]): void {
  expect(codes(p)).toEqual(expected);
  expect(p.files).toEqual([]);
  expect(p.impact).toEqual([]);
}

/** MAIN grown from 4x3 to 7x4 with the centre bottom anchor: dx 1, dy 1. */
const GROWN_CELLS = [
  F1, F2, F1, F2, F1, F2, F1,
  F3, c1, c2, c3, c4, F0, F3,
  F1, c5, c6, c7, c8, F2, F1,
  F3, c9, c10, c11, c12, F0, F3,
];

describe("planGbaResize writes one set of files", () => {
  it("moves blocks, events and offsets of both maps on the layout and their neighbours", () => {
    const { root, spec } = build();
    const p = plan(root, 7, 4, CENTRE_BOTTOM);
    expect(p.refusals).toEqual([]);
    const files = filesOf(root, p);
    expect(Object.keys(files)).toEqual([
      "data/layouts/layouts.json", "data/layouts/MAIN/map.bin", "data/maps/Town/map.json", "data/maps/Twin/map.json",
      "data/maps/North/map.json", "data/maps/West/map.json", "data/maps/OneWay/map.json",
    ]);

    expect(files["data/layouts/layouts.json"]!.toString("utf8")).toBe(layoutsText([
      spec.layouts[0]!, { id: "MAIN", width: 7, height: 4 }, spec.layouts[2]!,
    ]));
    expect(files["data/layouts/MAIN/map.bin"]!.length).toBe(56);
    expect(words(files["data/layouts/MAIN/map.bin"]!)).toEqual(GROWN_CELLS);
    expect(files["data/maps/Town/map.json"]!.toString("utf8")).toBe(mapText("Town", {
      layout: "MAIN", objects: [[1, 1]], warps: [[4, 3]], coords: [[2, 3]], signs: [[6, 2]],
      links: [["North", 2, "up"], ["West", 1, "left"], ["Loner", 5, "dive"]],
    }));
    // Both ends of Twin's link to Town shift, so its offset stays.
    expect(files["data/maps/Twin/map.json"]!.toString("utf8")).toBe(mapText("Twin", {
      layout: "MAIN", warps: [[3, 1]], links: [["Town", 1, "right"]],
    }));
    expect(files["data/maps/North/map.json"]!.toString("utf8")).toBe(mapText("North", {
      layout: "NORTH", objects: [[2, 2]], links: [["Town", -2, "down"]],
    }));
    expect(files["data/maps/West/map.json"]!.toString("utf8")).toBe(mapText("West", {
      layout: "WEST", links: [["Loner", 0, "up"], ["Town", -1, "right"]],
    }));
    expect(files["data/maps/OneWay/map.json"]!.toString("utf8")).toBe(mapText("OneWay", {
      layout: "NORTH", links: [["Twin", 1, "down"]],
    }));
  });

  it("writes nothing itself, and the applied plan opens with the new size, events and offsets", () => {
    const { root } = build();
    const p = plan(root, 7, 4, CENTRE_BOTTOM);
    for (const f of p.files) expect(readFileSync(f.path).equals(f.before!)).toBe(true);
    writeFilesAtomically(p.files, root);

    const proj = openProject(root);
    const layout = proj.layoutForMap("Twin");
    expect([layout.width, layout.height]).toEqual([7, 4]);
    expect(parseBlocks(readFileSync(join(root, layout.blockdataFilepath)), proj.profile)).toHaveLength(28);
    expect(proj.map("Town").warpEvents.map(({ x, y }) => [x, y])).toEqual([[4, 3]]);
    expect(proj.map("Twin").warpEvents.map(({ x, y }) => [x, y])).toEqual([[3, 1]]);
    expect(proj.map("Town").connections.map((c) => c.offset)).toEqual([2, 1, 5]);
    expect(proj.map("North").connections.map((c) => c.offset)).toEqual([-2]);
  });

  it("grow then shrink returns the original bytes of every file", () => {
    // Without the sign outside the map: growing would take it in, and the shrink would then refuse.
    const { root } = build((s) => { s.maps.Town!.signs = []; });
    const grow = plan(root, 7, 4, CENTRE_BOTTOM);
    const original = new Map(grow.files.map((f) => [f.path, f.before!]));
    expect(original.size).toBe(7);
    writeFilesAtomically(grow.files, root);
    const shrink = plan(root, 4, 3, CENTRE_BOTTOM);
    expect(shrink.refusals).toEqual([]);
    expect(message(shrink, "CELLS_CUT")).toEqual(["16 cells are cut; 0 of them differ from the border fill."]);
    writeFilesAtomically(shrink.files, root);
    for (const [path, bytes] of original) expect(readFileSync(path).equals(bytes), path).toBe(true);
  });

  it("leaves out the maps whose bytes do not change", () => {
    const { root } = build();
    const p = plan(root, 6, 3);
    expect(p.refusals).toEqual([]);
    expect(Object.keys(filesOf(root, p))).toEqual(["data/layouts/layouts.json", "data/layouts/MAIN/map.bin"]);
    expect(words(p.files[1]!.after)).toEqual([
      c1, c2, c3, c4, F1, F2,
      c5, c6, c7, c8, F3, F0,
      c9, c10, c11, c12, F1, F2,
    ]);
  });

  it("drops the blocks past the declared size", () => {
    const { root } = build((s) => { s.bins.MAIN = [...MAIN_CELLS, word(3, 0, 5)]; s.maps.Town = { layout: "MAIN" }; });
    const p = plan(root, 4, 2);
    expect(p.refusals).toEqual([]);
    expect(words(filesOf(root, p)["data/layouts/MAIN/map.bin"]!)).toEqual([c1, c2, c3, c4, c5, c6, c7, c8]);
    expect(message(p, "TAIL_DROPPED")).toEqual(["1 block past the declared size is dropped from data/layouts/MAIN/map.bin."]);
  });

  it("reads the disk, not the project's cache, and keeps bytes that are not UTF-8", () => {
    const { root } = build();
    const proj = openProject(root);
    proj.mapNames().forEach((n) => proj.map(n));
    const moved = (x: number, y: number, up: number): Buffer => Buffer.from(mapText("Town", {
      layout: "MAIN", objects: [[x, y]], links: [["North", up, "up"]], extra: { note: "caf\u00e9" },
    }), "latin1");
    put(root, "data/maps/Town/map.json", moved(2, 1, 0));
    const p = planGbaResize(proj, { kind: "resize", map: "Town", width: 7, height: 4, anchor: CENTRE_BOTTOM });
    expect(filesOf(root, p)["data/maps/Town/map.json"]!.equals(moved(3, 2, 1))).toBe(true);
  });

  it("returns nothing for the size the layout already has", () => {
    const { root } = build();
    expect(plan(root, 4, 3, CENTRE_BOTTOM)).toEqual({ files: [], refusals: [], impact: [] });
  });
});

describe("planGbaResize report", () => {
  it("states each item it knows", () => {
    const { root } = build();
    const p = plan(root, 7, 4, CENTRE_BOTTOM);
    const bin = "data/layouts/MAIN/map.bin";
    expect(p.impact.map((i) => [i.code, i.subject, i.message, i.files])).toEqual([
      ["SIZE_CHANGE", "MAIN_Layout", "MAIN_Layout changes from 4x3 to 7x4 blocks.", ["data/layouts/layouts.json", bin]],
      ["SHARED_WITH", "MAIN_Layout", "1 other map on this layout changes too: Twin.", []],
      ["CELLS_ADDED", "MAIN_Layout", "16 cells are filled from the border, on these sides: top, left, right.", [bin]],
      ["EVENT_MOVED", "Town", "Town: 4 events move by 1 across and 1 down.", ["data/maps/Town/map.json"]],
      ["EVENT_MOVED", "Twin", "Twin: 1 event moves by 1 across and 1 down.", ["data/maps/Twin/map.json"]],
      ["EVENT_ALREADY_OUTSIDE", "Town", "Town: sign 0 at (5, 1) was already outside the map, and moves to (6, 2).", []],
      ["OFFSET_CHANGED", "Town", "Town: the up connection to North changes its offset from 1 to 2.", ["data/maps/Town/map.json"]],
      ["OFFSET_CHANGED", "Town", "Town: the left connection to West changes its offset from 0 to 1.", ["data/maps/Town/map.json"]],
      ["OFFSET_CHANGED", "North", "North: the down connection to Town changes its offset from -1 to -2.", ["data/maps/North/map.json"]],
      ["OFFSET_CHANGED", "West", "West: the right connection to Town changes its offset from 0 to -1.", ["data/maps/West/map.json"]],
      ["OFFSET_CHANGED", "OneWay", "OneWay: the down connection to Twin changes its offset from 2 to 1.", ["data/maps/OneWay/map.json"]],
      ["BORDER_PHASE", "MAIN_Layout", "The 2x2 border pattern shifts against the content on every side, because the game counts it from the new top-left corner.", []],
    ]);
  });

  it("counts cut cells that differ from the fill, and leaves out what does not apply", () => {
    // Cut with the right anchor: column 0 (three cells). Its top cell equals the fill, the other two do not.
    const { root } = build((s) => {
      s.maps = { Town: { layout: "MAIN" } };
      s.bins.MAIN = [F1, c2, c3, c4, F1, c6, c7, c8, c9, c10, c11, c12];
    });
    const p = plan(root, 3, 3, { col: "right", row: "top" });
    expect(message(p, "CELLS_CUT")).toEqual(["3 cells are cut; 2 of them differ from the border fill."]);
    expect(p.impact.map((i) => i.code)).toEqual(["SIZE_CHANGE", "CELLS_CUT", "BORDER_PHASE"]);
  });

  it("has no BORDER_PHASE when the shift is a multiple of the border", () => {
    const { root } = build();
    expect(message(plan(root, 6, 3, { col: "right", row: "top" }), "BORDER_PHASE")).toEqual([]);
  });
});

describe("planGbaResize refusals", () => {
  it("SIZE_LIMIT uses the engine's padded rule", () => {
    const { root } = build();
    for (const [w, h] of [[0, 3], [4, 0], [4.5, 3], [Number.NaN, 3], [114, 66], [113, 67]] as const) {
      expectRefused(plan(root, w, h), ["SIZE_LIMIT"]);
    }
    const largest = plan(root, 113, 66); // (113 + 15) * (66 + 14) = 10240
    expect(largest.refusals).toEqual([]);
    expect(filesOf(root, largest)["data/layouts/MAIN/map.bin"]!.length).toBe(113 * 66 * 2);
  });

  it("EVENTS_OUTSIDE lists every stranded event of every map on the layout", () => {
    const { root } = build();
    const p = plan(root, 2, 3);
    expectRefused(p, ["EVENTS_OUTSIDE"]);
    expect(p.refusals[0]!.message.split("\n")).toEqual([
      "2 events would be outside the 2x3 map:",
      "Town: warp 0 at (3, 2) would be at (3, 2)",
      "Twin: warp 0 at (2, 0) would be at (2, 0)",
    ]);
  });

  it("an event that was already outside is listed and does not refuse", () => {
    const { root } = build((s) => { s.maps.Town = { layout: "MAIN", signs: [[5, 1]] }; });
    const p = plan(root, 3, 3);
    expect(p.refusals).toEqual([]);
    expect(message(p, "EVENT_ALREADY_OUTSIDE")).toEqual(["Town: sign 0 at (5, 1) was already outside the map."]);
  });

  it("NO_EDGE_OVERLAP, for the map's own link and the link back", () => {
    const { root } = build((s) => {
      s.maps.Town = { layout: "MAIN", links: [["North", 3, "up"]] };
      s.maps.North = { layout: "NORTH", links: [["Town", -3, "down"]] };
    });
    const p = plan(root, 3, 3);
    expectRefused(p, ["NO_EDGE_OVERLAP", "NO_EDGE_OVERLAP"]);
    expect(p.refusals.map((r) => r.subject)).toEqual(["Town", "North"]);
  });

  it("NO_EDGE_OVERLAP is not raised when the maps shared no block before", () => {
    const { root } = build((s) => { s.maps.Town = { layout: "MAIN", links: [["North", 4, "up"]] }; });
    expect(plan(root, 3, 3).refusals).toEqual([]);
  });

  it("EDGE_OVERLAP when the grown map reaches the next map on a neighbour's edge", () => {
    const { root } = build((s) => { s.maps.North!.links = [["Town", 0, "down"], ["West", 4, "down"]]; });
    const p = plan(root, 5, 3);
    expectRefused(p, ["EDGE_OVERLAP"]);
    expect(p.refusals[0]!.message).toBe("Town and West would overlap on North's down edge.");
  });

  it("EDGE_OVERLAP is not raised when the two maps overlapped before", () => {
    const { root } = build((s) => { s.maps.North!.links = [["Town", 0, "down"], ["West", 3, "down"]]; });
    expect(plan(root, 5, 3).refusals).toEqual([]);
  });

  it("SHARED_EVENTS when a map on the layout borrows events from another layout", () => {
    const { root } = build((s) => { s.maps.Twin = { layout: "MAIN", extra: { shared_events_map: "North" } }; });
    expectRefused(plan(root, 7, 4, CENTRE_BOTTOM), ["SHARED_EVENTS"]);
    // North's event is at (2, 2): kept in place it is inside 5x4, and outside 4x2.
    expect(plan(root, 5, 4).refusals).toEqual([]);
    const { root: small } = build((s) => {
      s.maps.Town = { layout: "MAIN" };
      s.maps.Twin = { layout: "MAIN", extra: { shared_events_map: "North" } };
    });
    expectRefused(plan(small, 4, 2), ["SHARED_EVENTS"]);
  });

  it("SHARED_EVENTS when a map on another layout borrows from this one", () => {
    const { root } = build((s) => { s.maps.Loner = { layout: "WEST", extra: { shared_events_map: "Town" } }; });
    const p = plan(root, 7, 4, CENTRE_BOTTOM);
    expectRefused(p, ["SHARED_EVENTS"]);
    expect(p.refusals[0]!.subject).toBe("Loner");
    expect(plan(root, 7, 4).refusals).toEqual([]);
  });

  it("allows shared events when both maps are on the resized layout", () => {
    const { root } = build((s) => { s.maps.Twin = { layout: "MAIN", extra: { shared_events_map: "Town" } }; });
    expect(plan(root, 7, 4, CENTRE_BOTTOM).refusals).toEqual([]);
  });

  it("NO_BORDER only when cells must be filled", () => {
    const { root } = build((s) => { Object.assign(s.layouts[1]!, { border_width: 0, border_height: 0 }); s.maps.Town = { layout: "MAIN" }; });
    expectRefused(plan(root, 5, 3), ["NO_BORDER"]);
    expect(plan(root, 4, 2).refusals).toEqual([]);
  });

  it("UNKNOWN_VALUE for a map, a layout and a tileset the project does not define", () => {
    const { root } = build((s) => { s.maps.Loner!.layout = "NOWHERE"; s.layouts[1]!.primary_tileset = "gTileset_Nope"; });
    expectRefused(plan(root, 5, 3, TOP_LEFT, "Atlantis"), ["UNKNOWN_VALUE"]);
    expectRefused(plan(root, 5, 3, TOP_LEFT, "Loner"), ["UNKNOWN_VALUE"]);
    expectRefused(plan(root, 5, 3), ["UNKNOWN_VALUE"]);
  });

  it("UNKNOWN_VALUE for an anchor that is not one of the nine", () => {
    const { root } = build();
    // "constructor" is on every object, so a plain lookup by name would find something.
    const unknown = [
      { col: "center", row: "top" }, { col: "left", row: "centre" }, { col: "constructor", row: "top" },
      { col: "left" }, { row: "top" }, {}, null, undefined,
    ];
    for (const anchor of unknown) {
      // 4x3 is the size the layout already has: a wrong anchor is refused there too.
      for (const [w, h] of [[7, 4], [4, 3]] as const) {
        const p = planGbaResize(openProject(root), { kind: "resize", map: "Town", width: w, height: h, anchor: anchor as Anchor });
        expectRefused(p, ["UNKNOWN_VALUE"]);
        expect(p.refusals[0]!.message).toContain("anchor");
      }
    }
    for (const col of ["left", "centre", "right"] as const) {
      for (const row of ["top", "middle", "bottom"] as const) expect(plan(root, 7, 4, { col, row }).refusals).toEqual([]);
    }
  });

  it("BROKEN_PATH when the layout's file leaves the project", () => {
    const { root } = build((s) => { s.layouts[1]!.blockdata_filepath = "../outside/map.bin"; });
    expectRefused(plan(root, 5, 3), ["BROKEN_PATH"]);
  });

  it("SHARED_GRID names every other layout that uses the same map.bin", () => {
    const shared = "data/layouts/MAIN/map.bin";
    const { root: two } = build((s) => { s.layouts[2]!.blockdata_filepath = shared; });
    const p = plan(two, 5, 3);
    expectRefused(p, ["SHARED_GRID"]);
    expect(p.refusals[0]!.subject).toBe("MAIN_Layout");
    expect(p.refusals[0]!.message).toBe(
      "MAIN_Layout shares its block file data/layouts/MAIN/map.bin with another layout: WEST_Layout. A resize would change those blocks too.");

    const { root: three } = build((s) => { s.layouts[0]!.blockdata_filepath = shared; s.layouts[2]!.blockdata_filepath = shared; });
    const q = plan(three, 5, 3);
    expectRefused(q, ["SHARED_GRID"]);
    expect(q.refusals[0]!.message).toContain("with other layouts: NORTH_Layout, WEST_Layout.");
  });

  it("SHARED_GRID when two layouts spell the same map.bin differently", () => {
    for (const spelling of ["data/layouts/./MAIN/map.bin", "data/layouts/WEST/../MAIN/map.bin", "data//layouts/MAIN/map.bin"]) {
      // The odd spelling may sit on either side of the comparison.
      for (const [odd, plain] of [[2, 1], [1, 2]] as const) {
        const { root } = build((s) => {
          s.layouts[odd]!.blockdata_filepath = spelling;
          s.layouts[plain]!.blockdata_filepath = "data/layouts/MAIN/map.bin";
        });
        const p = plan(root, 5, 3);
        expectRefused(p, ["SHARED_GRID"]);
        expect(p.refusals[0]!.message).toContain("with another layout: WEST_Layout.");
      }
    }
  });

  it("GENERATED_UNREADABLE when a file cannot take or show the change", () => {
    // Two "width" keys: the splice changes the first, and JSON readers use the last.
    const { root } = build();
    const doubled = layoutsText(baseSpec().layouts).replace('"width": 4,', '"width": 4, "width": 4,');
    put(root, "data/layouts/layouts.json", doubled);
    expectRefused(plan(root, 5, 3), ["GENERATED_UNREADABLE"]);

    const { root: event } = build();
    put(event, "data/maps/Town/map.json", mapText("Town", baseSpec().maps.Town!).replace('"x": 3,', '"x": 3, "x": 3,'));
    expectRefused(plan(event, 7, 4, CENTRE_BOTTOM), ["GENERATED_UNREADABLE"]);

    const { root: short } = build((s) => { s.bins.MAIN = MAIN_CELLS.slice(0, 11); });
    expectRefused(plan(short, 5, 3), ["GENERATED_UNREADABLE"]);

    const { root: unreadable } = build();
    const proj = openProject(unreadable);
    put(unreadable, "data/maps/Loner/map.json", "{");
    const p = planGbaResize(proj, { kind: "resize", map: "Town", width: 5, height: 3, anchor: TOP_LEFT });
    expectRefused(p, ["GENERATED_UNREADABLE"]);
    expect(p.refusals[0]!.message).toContain("data/maps/Loner/map.json");
  });

  it("passes on what guardLayoutSave refuses", () => {
    const { root } = build((s) => { s.bins.MAIN = [word(7, 0, 0), ...MAIN_CELLS.slice(1)]; });
    expectRefused(plan(root, 5, 3), ["metatile-out-of-range"]);
    const { root: border } = build((s) => { Object.assign(s.layouts[1]!, { border_width: 3 }); });
    expectRefused(plan(border, 5, 3), ["border-size-mismatch"]);
  });
});
