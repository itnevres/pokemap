import { describe, it, expect } from "vitest";
import type { Project } from "../../src/project.js";
import type { Layout } from "../../src/model/types.js";
import type { Connection, ConnectionDirection, MapData } from "../../src/load/maps.js";
import {
  placeFromConnection,
  offsetBetween,
  offsetFromPlacement,
  reciprocal,
  edgeSpan,
  checkNewConnection,
  NonPlanarDirectionError,
} from "../../src/edit/connections.js";
import type { Rect, Size, PlanarDirection } from "../../src/edit/connections.js";
import { buildWorld } from "../../src/world/connections.js";
import { stubProject } from "../helpers/stubProject.js";

/**
 * Hand-derived fixtures only. The GBA corpus is covered in
 * connections.corpus.test.ts.
 */

interface StubMap { name: string; width: number; height: number; connections?: Connection[] }

/** Map ids are `MAP_<name>`, layout ids are `L_<name>`. Only what the module reads is filled in. */
function stubWith(defs: StubMap[]): Project {
  const byName = new Map<string, StubMap>(defs.map((d) => [d.name, d]));
  const need = (name: string): StubMap => {
    const d = byName.get(name);
    if (!d) throw new Error(`stub: no map named ${name}`);
    return d;
  };
  const layoutOf = (name: string): Layout => {
    const d = need(name);
    return { id: `L_${name}`, name: `${name}_Layout`, width: d.width, height: d.height } as unknown as Layout;
  };
  return stubProject({
    mapNames: () => defs.map((d) => d.name),
    map: (name) => {
      const d = need(name);
      return { id: `MAP_${name}`, layout: `L_${name}`, connections: d.connections ?? [] } as unknown as MapData;
    },
    layoutById: (id) => {
      const name = id.replace(/^L_/, "");
      return byName.has(name) ? layoutOf(name) : undefined;
    },
    layoutForMap: (name) => layoutOf(name),
  });
}

// World: A 10x10 at (0,0); B 4x4 at (10,2) via A's right; D 3x3 at (1,-3) via A's up.
// B's left connection points back to A, so A<->B is reciprocal. A->D has no return: one-way.
const A: StubMap = {
  name: "A",
  width: 10,
  height: 10,
  connections: [
    { map: "MAP_B", direction: "right", offset: 2 },
    { map: "MAP_D", direction: "up", offset: 1 },
  ],
};
const B: StubMap = { name: "B", width: 4, height: 4, connections: [{ map: "MAP_A", direction: "left", offset: -2 }] };
const D: StubMap = { name: "D", width: 3, height: 3, connections: [] };
const proj = stubWith([A, B, D]);

const here: Rect = { x: 10, y: 20, width: 30, height: 40 };
const size: Size = { width: 5, height: 7 };

describe("placeFromConnection", () => {
  const table: [ConnectionDirection, number, { x: number; y: number }][] = [
    ["left", 3, { x: 5, y: 23 }], ["left", 0, { x: 5, y: 20 }], ["left", -4, { x: 5, y: 16 }],
    ["right", 3, { x: 40, y: 23 }], ["right", 0, { x: 40, y: 20 }], ["right", -4, { x: 40, y: 16 }],
    ["up", 3, { x: 13, y: 13 }], ["up", 0, { x: 10, y: 13 }], ["up", -4, { x: 6, y: 13 }],
    ["down", 3, { x: 13, y: 60 }], ["down", 0, { x: 10, y: 60 }], ["down", -4, { x: 6, y: 60 }],
  ];
  it.each(table)("%s offset %i puts the neighbour at the expected top-left", (d, o, p) => {
    expect(placeFromConnection(here, size, d, o)).toEqual(p);
  });
});

describe("offsetBetween", () => {
  const table: [ConnectionDirection, number, number, number][] = [
    ["left", 3, 5, 23], ["left", 0, 5, 20], ["left", -4, 5, 16],
    ["right", 3, 40, 23], ["right", 0, 40, 20], ["right", -4, 40, 16],
    ["up", 3, 13, 13], ["up", 0, 10, 13], ["up", -4, 6, 13],
    ["down", 3, 13, 60], ["down", 0, 10, 60], ["down", -4, 6, 60],
  ];
  it.each(table)("%s offset %i is recovered from the neighbour top-left (%i, %i)", (d, o, x, y) => {
    expect(offsetBetween(here, size, d, x, y)).toBe(o);
  });

  it("returns null when left is not flush (toX = 6)", () => {
    expect(offsetBetween(here, size, "left", 6, 23)).toBeNull();
  });
  it("returns null when right is not flush (toX = 41)", () => {
    expect(offsetBetween(here, size, "right", 41, 23)).toBeNull();
  });
  it("returns null when up is not flush (toY = 14)", () => {
    expect(offsetBetween(here, size, "up", 13, 14)).toBeNull();
  });
  it("returns null when down is not flush (toY = 59)", () => {
    expect(offsetBetween(here, size, "down", 13, 59)).toBeNull();
  });
});

describe("one-block span", () => {
  const one: Rect = { x: 0, y: 0, width: 1, height: 1 };
  const unit: Size = { width: 1, height: 1 };
  it("left offset 0 -> (-1, 0)", () => {
    expect(placeFromConnection(one, unit, "left", 0)).toEqual({ x: -1, y: 0 });
  });
  it("right offset 0 -> (1, 0)", () => {
    expect(placeFromConnection(one, unit, "right", 0)).toEqual({ x: 1, y: 0 });
  });
  it("up offset 0 -> (0, -1)", () => {
    expect(placeFromConnection(one, unit, "up", 0)).toEqual({ x: 0, y: -1 });
  });
  it("down offset 0 -> (0, 1)", () => {
    expect(placeFromConnection(one, unit, "down", 0)).toEqual({ x: 0, y: 1 });
  });
  it("left offset -1 -> (-1, -1)", () => {
    expect(placeFromConnection(one, unit, "left", -1)).toEqual({ x: -1, y: -1 });
  });
  it("up offset 1 -> (1, -1)", () => {
    expect(placeFromConnection(one, unit, "up", 1)).toEqual({ x: 1, y: -1 });
  });
});

describe("edgeSpan", () => {
  const r: Rect = { x: 10, y: 20, width: 30, height: 40 };
  it("left and right span the y axis: [20, 60)", () => {
    expect(edgeSpan(r, "left")).toEqual({ start: 20, end: 60 });
    expect(edgeSpan(r, "right")).toEqual({ start: 20, end: 60 });
  });
  it("up and down span the x axis: [10, 40)", () => {
    expect(edgeSpan(r, "up")).toEqual({ start: 10, end: 40 });
    expect(edgeSpan(r, "down")).toEqual({ start: 10, end: 40 });
  });
});

describe("reciprocal", () => {
  it("left 3 -> right -3", () => {
    expect(reciprocal("left", 3)).toEqual({ direction: "right", offset: -3 });
  });
  it("right -2 -> left 2", () => {
    expect(reciprocal("right", -2)).toEqual({ direction: "left", offset: 2 });
  });
  it("up 0 -> down 0, and the offset is +0 not -0", () => {
    const r = reciprocal("up", 0);
    expect(r.direction).toBe("down");
    expect(r.offset).toBe(0);
  });
  it("down 5 -> up -5", () => {
    expect(reciprocal("down", 5)).toEqual({ direction: "up", offset: -5 });
  });
  it("round-trips for all four directions and offsets -3, 0, 7", () => {
    const dirs: PlanarDirection[] = ["up", "down", "left", "right"];
    for (const d of dirs) {
      for (const o of [-3, 0, 7]) {
        const once = reciprocal(d, o);
        expect(reciprocal(once.direction, once.offset)).toEqual({ direction: d, offset: o });
      }
    }
  });
});

describe("offsetFromPlacement (map names)", () => {
  it("right: neighbour top-left (10, 2) gives offset 2", () => {
    expect(offsetFromPlacement(proj, "A", "B", "right", 10, 2)).toBe(2);
  });
  it("right: toX = 11 is not flush and gives null", () => {
    expect(offsetFromPlacement(proj, "A", "B", "right", 11, 2)).toBeNull();
  });
  it("up: neighbour B (4 tall) at (2, -4) gives offset 2", () => {
    expect(offsetFromPlacement(proj, "A", "B", "up", 2, -4)).toBe(2);
  });
});

/** Runs fn and returns what it threw, or undefined if it returned. */
function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

describe("dive and emerge are refused by every direction-taking function", () => {
  const nonPlanarCalls = (d: ConnectionDirection): [string, () => unknown][] => [
    ["placeFromConnection", () => placeFromConnection(here, size, d, 0)],
    ["offsetBetween", () => offsetBetween(here, size, d, 0, 0)],
    ["offsetFromPlacement", () => offsetFromPlacement(proj, "A", "B", d, 0, 0)],
    ["reciprocal", () => reciprocal(d, 0)],
    ["edgeSpan", () => edgeSpan(here, d)],
    ["checkNewConnection", () => checkNewConnection(proj, "A", d, 0, { width: 3, height: 3 })],
  ];
  for (const d of ["dive", "emerge"] as const) {
    for (const [name, call] of nonPlanarCalls(d)) {
      it(`${name} throws NonPlanarDirectionError for "${d}"`, () => {
        const err = thrownBy(call);
        expect(err).toBeInstanceOf(NonPlanarDirectionError);
        expect((err as NonPlanarDirectionError).code).toBe("NON_PLANAR_DIRECTION");
      });
    }
  }
});

describe("checkNewConnection (stub world A, B, D)", () => {
  it("case 1: A right offset 6 {4,4} touches B only at the edge -> ONE_WAY", () => {
    expect(checkNewConnection(proj, "A", "right", 6, { width: 4, height: 4 })).toEqual({
      refusals: [],
      warnings: ["ONE_WAY"],
    });
  });

  it("case 2: A right offset 5 {4,4} overlaps B's edge and rectangle", () => {
    expect(checkNewConnection(proj, "A", "right", 5, { width: 4, height: 4 })).toEqual({
      refusals: ["EDGE_OVERLAP"],
      warnings: ["PLACEMENT_OVERLAP", "ONE_WAY"],
    });
  });

  it("case 3: A right offset 10 {4,4} is past A's edge -> NO_EDGE_OVERLAP", () => {
    expect(checkNewConnection(proj, "A", "right", 10, { width: 4, height: 4 })).toEqual({
      refusals: ["NO_EDGE_OVERLAP"],
      warnings: ["ONE_WAY"],
    });
  });

  it("case 4: A right offset -4 {4,4} only touches A's edge at a boundary -> NO_EDGE_OVERLAP", () => {
    expect(checkNewConnection(proj, "A", "right", -4, { width: 4, height: 4 })).toEqual({
      refusals: ["NO_EDGE_OVERLAP"],
      warnings: ["ONE_WAY"],
    });
  });

  it("case 5: A right offset -3 {4,4} shares one block with A and clears B -> no refusal", () => {
    expect(checkNewConnection(proj, "A", "right", -3, { width: 4, height: 4 })).toEqual({
      refusals: [],
      warnings: ["ONE_WAY"],
    });
  });

  it("case 6: A left offset 0 {3,3} is the free side -> ONE_WAY only", () => {
    expect(checkNewConnection(proj, "A", "left", 0, { width: 3, height: 3 })).toEqual({
      refusals: [],
      warnings: ["ONE_WAY"],
    });
  });

  it("case 7: B down offset 0 {2,2} is clear, and B's only outgoing link is reciprocal -> nothing", () => {
    expect(checkNewConnection(proj, "B", "down", 0, { width: 2, height: 2 })).toEqual({
      refusals: [],
      warnings: [],
    });
  });

  it("case 8: B down offset -3 {4,4} overlaps A's rectangle -> PLACEMENT_OVERLAP", () => {
    expect(checkNewConnection(proj, "B", "down", -3, { width: 4, height: 4 })).toEqual({
      refusals: [],
      warnings: ["PLACEMENT_OVERLAP"],
    });
  });

  it("a map in a different world component never triggers PLACEMENT_OVERLAP", () => {
    // E is unconnected, so buildWorld puts it in its own component. Case 1's result must not change.
    const withE = stubWith([A, B, D, { name: "E", width: 4, height: 4 }]);
    expect(checkNewConnection(withE, "A", "right", 6, { width: 4, height: 4 })).toEqual({
      refusals: [],
      warnings: ["ONE_WAY"],
    });
  });

  it("ignores a map of another component even when the new rectangle reaches its world position", () => {
    // Pin for the component filter: shelf-packing puts E at world (22,0)-(26,4), and a 20x4 map
    // right of A at offset -3 spans world (10,0)-(30,4), so only the component check keeps it quiet.
    const withE = stubWith([A, B, D, { name: "E", width: 4, height: 4 }]);
    const w = buildWorld(withE);
    const e = w.placements.get("E")!;
    expect([e.x, e.y]).toEqual([22, 0]);
    expect(w.placements.get("A")!.component).not.toBe(e.component);
    expect(checkNewConnection(withE, "A", "right", -3, { width: 20, height: 4 })).toEqual({
      refusals: [],
      warnings: ["ONE_WAY"],
    });
  });
});

describe("input guards (review finding)", () => {
  it("offsetBetween returns +0, never -0, for a signed-zero coordinate", () => {
    const r = offsetBetween({ x: 0, y: 0, width: 10, height: 10 }, { width: 1, height: 1 }, "right", 10, -0);
    expect(r).toBe(0);
    expect(Object.is(r, 0)).toBe(true);
  });
  it("offsetBetween returns null for NaN or fractional coordinates", () => {
    const h: Rect = { x: 0, y: 0, width: 10, height: 10 };
    expect(offsetBetween(h, { width: 1, height: 1 }, "right", 10, NaN)).toBeNull();
    expect(offsetBetween(h, { width: 1, height: 1 }, "right", 10, 0.5)).toBeNull();
  });
  it("checkNewConnection throws RangeError for a fractional offset, an empty size or a NaN size", () => {
    expect(() => checkNewConnection(proj, "A", "right", 0.5, { width: 1, height: 1 })).toThrow(RangeError);
    expect(() => checkNewConnection(proj, "A", "right", 5, { width: 1, height: 0 })).toThrow(RangeError);
    expect(() => checkNewConnection(proj, "A", "right", 0, { width: NaN, height: 1 })).toThrow(RangeError);
  });
});
