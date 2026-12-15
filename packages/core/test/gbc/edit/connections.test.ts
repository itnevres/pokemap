import { describe, it, expect } from "vitest";
import {
  GBC_DIRECTIONS,
  toPlanar,
  gbcPlaceFromConnection,
  gbcOffsetBetween,
  gbcReciprocal,
  gbcEdgeSpan,
  checkNewGbcConnection,
  type GbcDirection,
} from "../../../src/gbc/edit/connections.js";
import { buildGbcWorld } from "../../../src/gbc/world/connections.js";
import type { GbcMap, Connection } from "../../../src/gbc/model/types.js";
import { stubGbcProject as stubGbcProjectBase } from "../helpers/stubGbcProject.js";

// ---------------------------------------------------------------------------
// Placement maths. Hand-derived: here = (10,20) 6x4, size = 3x5.
//   north: (x + off, y - 5)     south: (x + off, y + 4)
//   west:  (x - 3,   y + off)   east:  (x + 6,   y + off)
// North/south offsets move x; west/east offsets move y.
// ---------------------------------------------------------------------------

const here = { x: 10, y: 20, width: 6, height: 4 };
const size = { width: 3, height: 5 };

type Placement = [direction: GbcDirection, offset: number, x: number, y: number];

const PLACEMENTS: Placement[] = [
  ["north", 2, 12, 15], // x 10+2, y 20-5
  ["north", 0, 10, 15],
  ["north", -1, 9, 15],
  ["south", 2, 12, 24], // x 10+2, y 20+4
  ["south", 0, 10, 24],
  ["south", -1, 9, 24],
  ["west", 3, 7, 23], // x 10-3, y 20+3
  ["west", 0, 7, 20],
  ["west", -1, 7, 19],
  ["east", -2, 16, 18], // x 10+6, y 20-2
  ["east", 0, 16, 20],
  ["east", 2, 16, 22], // x 10+6, y 20+2
];

describe("gbcPlaceFromConnection", () => {
  it.each(PLACEMENTS)("%s offset %d places the target at (%d, %d)", (d, off, x, y) => {
    expect(gbcPlaceFromConnection(here, size, d, off)).toEqual({ x, y });
  });

  it("north/south offsets move x only; west/east offsets move y only", () => {
    // north +2 vs 0: x 12 vs 10, y both 15 (x moves, y fixed)
    expect(gbcPlaceFromConnection(here, size, "north", 2)).toEqual({ x: 12, y: 15 });
    expect(gbcPlaceFromConnection(here, size, "north", 0)).toEqual({ x: 10, y: 15 });
    // west +3 vs 0: y 23 vs 20, x both 7 (y moves, x fixed)
    expect(gbcPlaceFromConnection(here, size, "west", 3)).toEqual({ x: 7, y: 23 });
    expect(gbcPlaceFromConnection(here, size, "west", 0)).toEqual({ x: 7, y: 20 });
  });
});

describe("gbcOffsetBetween", () => {
  it.each(PLACEMENTS)("inverts %s offset %d back from (%d, %d)", (d, off, x, y) => {
    expect(gbcOffsetBetween(here, size, d, x, y)).toBe(off);
  });

  it("returns +0 (not -0) for a zero offset", () => {
    expect(Object.is(gbcOffsetBetween(here, size, "east", 16, 20), 0)).toBe(true);
  });

  it("returns null when the target is not flush on that side", () => {
    expect(gbcOffsetBetween(here, size, "north", 12, 14)).toBeNull(); // flush would be y 15
    expect(gbcOffsetBetween(here, size, "south", 12, 25)).toBeNull(); // flush would be y 24
    expect(gbcOffsetBetween(here, size, "west", 6, 23)).toBeNull(); // flush would be x 7
    expect(gbcOffsetBetween(here, size, "east", 17, 18)).toBeNull(); // flush would be x 16
  });

  it("returns null for a fractional coordinate", () => {
    expect(gbcOffsetBetween(here, size, "north", 12.5, 15)).toBeNull();
    expect(gbcOffsetBetween(here, size, "west", 7, 23.5)).toBeNull();
  });
});

describe("gbcReciprocal", () => {
  it.each<[GbcDirection, number, GbcDirection, number]>([
    ["north", 2, "south", -2],
    ["south", -1, "north", 1],
    ["west", 3, "east", -3],
    ["east", -2, "west", 2],
  ])("%s %d is reciprocated as %s %d", (d, off, rd, roff) => {
    expect(gbcReciprocal(d, off)).toEqual({ direction: rd, offset: roff });
  });

  it.each<GbcDirection>(["north", "south", "west", "east"])("a zero offset from %s stays +0, not -0", (d) => {
    expect(Object.is(gbcReciprocal(d, 0).offset, 0)).toBe(true);
  });
});

describe("gbcEdgeSpan", () => {
  it("north and south span the x range, half-open", () => {
    expect(gbcEdgeSpan(here, "north")).toEqual({ start: 10, end: 16 });
    expect(gbcEdgeSpan(here, "south")).toEqual({ start: 10, end: 16 });
  });

  it("west and east span the y range, half-open", () => {
    expect(gbcEdgeSpan(here, "west")).toEqual({ start: 20, end: 24 });
    expect(gbcEdgeSpan(here, "east")).toEqual({ start: 20, end: 24 });
  });

  it("a 1-block rect at (0,3) spans [3,4) on its west edge", () => {
    expect(gbcEdgeSpan({ x: 0, y: 3, width: 1, height: 1 }, "west")).toEqual({ start: 3, end: 4 });
  });
});

describe("direction mapping", () => {
  it("lists the GBC directions in canonical order", () => {
    expect(GBC_DIRECTIONS).toEqual(["north", "south", "west", "east"]);
  });

  it("maps north/south/west/east to up/down/left/right", () => {
    expect(toPlanar("north")).toBe("up");
    expect(toPlanar("south")).toBe("down");
    expect(toPlanar("west")).toBe("left");
    expect(toPlanar("east")).toBe("right");
  });

  it("throws RangeError for non-GBC directions, naming the bad value", () => {
    expect(() => toPlanar("up" as never)).toThrow(RangeError);
    expect(() => toPlanar("dive" as never)).toThrow(RangeError);
    expect(() => toPlanar("dive" as never)).toThrow(/dive/);
  });

  it("gbcPlaceFromConnection throws RangeError for a non-GBC direction", () => {
    expect(() => gbcPlaceFromConnection(here, size, "up" as never, 0)).toThrow(RangeError);
  });
});

// ---------------------------------------------------------------------------
// checkNewGbcConnection. Partial maps are cast to GbcMap; buildGbcWorld reads
// only name, constName, width, height and connections.
// ---------------------------------------------------------------------------

const map = (
  name: string,
  constName: string,
  width: number,
  height: number,
  connections: Connection[] = [],
): GbcMap => ({ name, constName, width, height, connections }) as GbcMap;

const link = (
  direction: Connection["direction"],
  targetName: string,
  targetConst: string,
  offset: number,
): Connection => ({ direction, targetName, targetConst, offset });

function projectOf(maps: GbcMap[]) {
  const byName = new Map(maps.map((m) => [m.name, m]));
  return stubGbcProjectBase({
    maps,
    map: (name: string) => {
      const m = byName.get(name);
      if (!m) throw new Error(`stub: unknown map ${name}`);
      return m;
    },
  });
}

// World E. Hub (6x4) is the BFS seed at (0,0). Hub -east 0-> Side (3x3) at (6,0),
// Side -south 0-> Low (2x2) at (6,3). Every link reciprocates. Lone is its own
// component and must never produce a warning.
const worldE = () =>
  projectOf([
    map("Hub", "HUB", 6, 4, [link("east", "Side", "SIDE", 0)]),
    map("Side", "SIDE", 3, 3, [link("west", "Hub", "HUB", 0), link("south", "Low", "LOW", 0)]),
    map("Low", "LOW", 2, 2, [link("north", "Side", "SIDE", 0)]),
    map("Lone", "LONE", 2, 2),
  ]);

// World H. Hub (6x4) -east 0-> Solo (3x3) at (6,0), Solo -south 0-> Low (2x2) at (6,3).
// Solo has no west link back, so Hub's east link is one-way.
const worldH = () =>
  projectOf([
    map("Hub", "HUB", 6, 4, [link("east", "Solo", "SOLO", 0)]),
    map("Solo", "SOLO", 3, 3, [link("south", "Low", "LOW", 0)]),
    map("Low", "LOW", 2, 2, [link("north", "Solo", "SOLO", 0)]),
  ]);

describe("checkNewGbcConnection", () => {
  it("clean: a flush edge with no refusals, no PLACEMENT_OVERLAP, and no ONE_WAY (every Hub link reciprocates)", () => {
    // South of Hub at offset 0, 1x1: rect (0,4). Nothing sits there, and Hub's only link is reciprocated.
    expect(checkNewGbcConnection(worldE(), "Hub", "south", 0, { width: 1, height: 1 })).toEqual({
      refusals: [],
      warnings: [],
    });
  });

  it("an edge overlapping its neighbour by exactly one block is allowed", () => {
    // North of Hub at offset 5, 3 wide: spans x 5..8 against Hub's 0..6; the overlap is block 5 only.
    expect(checkNewGbcConnection(worldE(), "Hub", "north", 5, { width: 3, height: 5 }).refusals).toEqual([]);
  });

  it("NO_EDGE_OVERLAP when north/south spans only touch (offset equal to neighbour width)", () => {
    // Hub width 6: north at 6 spans 6..7, touching Hub's 0..6 without overlap.
    expect(checkNewGbcConnection(worldE(), "Hub", "north", 6, { width: 1, height: 1 }).refusals).toEqual([
      "NO_EDGE_OVERLAP",
    ]);
    expect(checkNewGbcConnection(worldE(), "Hub", "south", 6, { width: 1, height: 1 }).refusals).toEqual([
      "NO_EDGE_OVERLAP",
    ]);
  });

  it("NO_EDGE_OVERLAP when the south span only touches from the left (offset -3, width 3)", () => {
    // Spans -3..0 against Hub's 0..6: touching, not overlapping.
    expect(checkNewGbcConnection(worldE(), "Hub", "south", -3, { width: 3, height: 5 }).refusals).toEqual([
      "NO_EDGE_OVERLAP",
    ]);
  });

  it("NO_EDGE_OVERLAP when west/east spans only touch (offset equal to neighbour height)", () => {
    // Hub height 4: west at 4 spans y 4..9, touching Hub's 0..4.
    expect(checkNewGbcConnection(worldE(), "Hub", "west", 4, { width: 3, height: 5 }).refusals).toEqual([
      "NO_EDGE_OVERLAP",
    ]);
  });

  it("EDGE_TAKEN when the neighbour already has a link in that direction", () => {
    // Hub already has east (to Side). East at offset 1, 1x1 overlaps Hub's edge, so only EDGE_TAKEN fires.
    expect(checkNewGbcConnection(worldE(), "Hub", "east", 1, { width: 1, height: 1 }).refusals).toEqual([
      "EDGE_TAKEN",
    ]);
  });

  it("reports NO_EDGE_OVERLAP before EDGE_TAKEN when both apply", () => {
    // East at offset 4 (Hub height): spans y 4..5 against 0..4 (no overlap), and Hub already has east.
    expect(checkNewGbcConnection(worldE(), "Hub", "east", 4, { width: 1, height: 1 }).refusals).toEqual([
      "NO_EDGE_OVERLAP",
      "EDGE_TAKEN",
    ]);
  });

  it("PLACEMENT_OVERLAP when the new map sits on another map of the same component", () => {
    // South of Hub at offset 5, 3x3: world rect (5,4)-(8,7) lands on Low (6,3)-(8,5).
    // Side (y 0..3) is clear of it. The edge overlaps Hub by block 5, so no refusal.
    expect(checkNewGbcConnection(worldE(), "Hub", "south", 5, { width: 3, height: 3 })).toEqual({
      refusals: [],
      warnings: ["PLACEMENT_OVERLAP"],
    });
  });

  it("ONE_WAY when a neighbour link has no reciprocal", () => {
    // South of Hub at offset 0, 1x1: rect (0,4) is clear of Solo (6,0) and Low (6,3).
    // Hub's east link to Solo is not reciprocated.
    expect(checkNewGbcConnection(worldH(), "Hub", "south", 0, { width: 1, height: 1 })).toEqual({
      refusals: [],
      warnings: ["ONE_WAY"],
    });
  });

  it("reports PLACEMENT_OVERLAP before ONE_WAY, each at most once", () => {
    // South of Hub at offset 5, 3x3: world rect (5,4)-(8,7) lands on Low (6,3)-(8,5),
    // and Hub's east link to Solo is one-way.
    expect(checkNewGbcConnection(worldH(), "Hub", "south", 5, { width: 3, height: 3 })).toEqual({
      refusals: [],
      warnings: ["PLACEMENT_OVERLAP", "ONE_WAY"],
    });
  });

  it("maps that merely touch the new map are not a PLACEMENT_OVERLAP", () => {
    // South of Hub at offset 3, 3x1: world rect (3,4)-(6,5). Low is (6,3)-(8,5): shares the line x=6 only.
    expect(checkNewGbcConnection(worldE(), "Hub", "south", 3, { width: 3, height: 1 })).toEqual({
      refusals: [],
      warnings: [],
    });
  });

  it("places the new map from the neighbour's world position, not from the origin", () => {
    // Side sits at (6,0). East of Side at offset 0, 1x1: world rect (9,0)-(10,1), clear of everything.
    // Measured from the origin it would be (3,0), on top of Hub.
    expect(checkNewGbcConnection(worldE(), "Side", "east", 0, { width: 1, height: 1 })).toEqual({
      refusals: [],
      warnings: [],
    });
  });

  it("ignores maps of other components, even where the shelf-pack put one under the new map", () => {
    const proj = projectOf([map("Hub", "HUB", 6, 4), map("Lone", "LONE", 2, 2)]);
    const big = { width: 60, height: 60 };
    const lone = buildGbcWorld(proj).placements.get("Lone")!;
    // Precondition: Lone's shelf-pack spot lies inside the world rect of a 60x60 map east of Hub, (6,0)-(66,60).
    expect(lone.x + lone.width).toBeGreaterThan(6);
    expect(lone.x).toBeLessThan(66);
    expect(lone.y + lone.height).toBeGreaterThan(0);
    expect(lone.y).toBeLessThan(60);
    expect(checkNewGbcConnection(proj, "Hub", "east", 0, big)).toEqual({ refusals: [], warnings: [] });
  });

  it("ONE_WAY when the reverse link has the wrong offset", () => {
    const proj = projectOf([
      map("Hub", "HUB", 6, 4, [link("east", "Solo", "SOLO", 0)]),
      map("Solo", "SOLO", 3, 3, [link("west", "Hub", "HUB", 1)]),
    ]);
    expect(checkNewGbcConnection(proj, "Hub", "south", 0, { width: 1, height: 1 }).warnings).toEqual(["ONE_WAY"]);
  });

  it("ONE_WAY when the reverse link points at a different map", () => {
    const proj = projectOf([
      map("Hub", "HUB", 6, 4, [link("east", "Solo", "SOLO", 0)]),
      map("Solo", "SOLO", 3, 3, [link("west", "Other", "OTHER", 0)]),
      map("Other", "OTHER", 2, 2, [link("east", "Solo", "SOLO", 0)]),
    ]);
    expect(checkNewGbcConnection(proj, "Hub", "south", 0, { width: 1, height: 1 }).warnings).toEqual(["ONE_WAY"]);
  });

  it("a dangling targetConst anywhere in the project makes the check throw (buildGbcWorld's own error)", () => {
    const proj = projectOf([
      map("Hub", "HUB", 6, 4),
      map("Broken", "BROKEN", 2, 2, [link("north", "Ghost", "NO_SUCH_CONST", 0)]),
    ]);
    expect(() => checkNewGbcConnection(proj, "Hub", "south", 0, { width: 1, height: 1 })).toThrow(/NO_SUCH_CONST/);
  });

  it("throws RangeError for a fractional offset", () => {
    expect(() => checkNewGbcConnection(worldE(), "Hub", "north", 1.5, { width: 1, height: 1 })).toThrow(RangeError);
  });

  it("throws RangeError for a size that is not whole blocks of at least 1x1", () => {
    expect(() => checkNewGbcConnection(worldE(), "Hub", "south", 0, { width: 0, height: 3 })).toThrow(RangeError);
  });
});
