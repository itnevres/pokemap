import { describe, it, expect } from "vitest";
import { openProject } from "../../src/project.js";
import type { ConnectionDirection } from "../../src/load/maps.js";
import { buildWorld } from "../../src/world/connections.js";
import {
  placeFromConnection,
  offsetFromPlacement,
  reciprocal,
  checkNewConnection,
} from "../../src/edit/connections.js";
import type { PlanarDirection } from "../../src/edit/connections.js";
import { subjectOnly, SUBJECT_ROOT, itWithCorpus } from "../helpers/corpus.js";

/** Read-only: the GBA subject is never written by these tests. */
const proj = subjectOnly(() => openProject(SUBJECT_ROOT));

const PLANAR = new Set<ConnectionDirection>(["up", "down", "left", "right"]);

interface PlanarEdge {
  from: string;
  to: string;
  direction: PlanarDirection;
  offset: number;
}

let edgeCache: PlanarEdge[] | undefined;

/** Every planar connection whose target id resolves to a map name. Built once, on first use. */
function planarEdges(): PlanarEdge[] {
  if (edgeCache) return edgeCache;
  const names = proj.mapNames();
  const idToName = new Map<string, string>(names.map((n) => [proj.map(n).id, n]));
  const out: PlanarEdge[] = [];
  for (const from of names) {
    for (const c of proj.map(from).connections) {
      const to = idToName.get(c.map);
      if (!to || !PLANAR.has(c.direction)) continue;
      out.push({ from, to, direction: c.direction as PlanarDirection, offset: c.offset });
    }
  }
  edgeCache = out;
  return out;
}

/** True when B has a connection back to A with exactly reciprocal(direction, offset). */
function hasReciprocal(e: PlanarEdge): boolean {
  const r = reciprocal(e.direction, e.offset);
  const aId = proj.map(e.from).id;
  return proj.map(e.to).connections.some(
    (c) => c.map === aId && c.direction === r.direction && c.offset === r.offset,
  );
}

describe("planar connections in the GBA subject", () => {
  itWithCorpus("has 374 planar connections", () => {
    expect(planarEdges().length).toBe(374);
  });

  itWithCorpus("placing B by forward placement and reading it back with offsetFromPlacement recovers the stored offset", () => {
    for (const e of planarEdges()) {
      const a = proj.layoutForMap(e.from);
      const b = proj.layoutForMap(e.to);
      const pos = placeFromConnection(
        { x: 0, y: 0, width: a.width, height: a.height },
        { width: b.width, height: b.height },
        e.direction,
        e.offset,
      );
      expect(
        offsetFromPlacement(proj, e.from, e.to, e.direction, pos.x, pos.y),
        `${e.from} -> ${e.to} ${e.direction} ${e.offset}`,
      ).toBe(e.offset);
    }
  });

  itWithCorpus("agrees with buildWorld's placements for every edge whose target is not in a conflict", () => {
    const w = buildWorld(proj);
    const conflicted = new Set(w.conflicts.map((c) => c.map));
    let checked = 0;
    for (const e of planarEdges()) {
      if (conflicted.has(e.to)) continue;
      const a = proj.layoutForMap(e.from);
      const b = proj.layoutForMap(e.to);
      const pa = w.placements.get(e.from)!;
      const pb = w.placements.get(e.to)!;
      const expected = placeFromConnection(
        { x: 0, y: 0, width: a.width, height: a.height },
        { width: b.width, height: b.height },
        e.direction,
        e.offset,
      );
      expect({ x: pb.x - pa.x, y: pb.y - pa.y }, `${e.from} -> ${e.to} ${e.direction} ${e.offset}`).toEqual(expected);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  itWithCorpus("has 368 connections with a reciprocal, and exactly 6 one-way", () => {
    const edges = planarEdges();
    const withRecip = edges.filter(hasReciprocal);
    expect(withRecip.length).toBe(368);
    expect(edges.length - withRecip.length).toBe(6);
  });

  itWithCorpus("reciprocal(reciprocal(x)) returns the original for every connection that has a reciprocal", () => {
    for (const e of planarEdges().filter(hasReciprocal)) {
      const r = reciprocal(e.direction, e.offset);
      expect(reciprocal(r.direction, r.offset)).toEqual({ direction: e.direction, offset: e.offset });
    }
  });

  itWithCorpus("warns ONE_WAY for every map with a one-way outgoing connection, and not for a map with only reciprocal ones", () => {
    const edges = planarEdges();
    const oneWay = edges.filter((e) => !hasReciprocal(e));
    expect(oneWay.length).toBe(6);

    const dirs: PlanarDirection[] = ["up", "down", "left", "right"];
    for (const e of oneWay) {
      for (const d of dirs) {
        expect(
          checkNewConnection(proj, e.from, d, 0, { width: 1, height: 1 }).warnings,
          `${e.from} ${d}`,
        ).toContain("ONE_WAY");
      }
    }

    const clean = proj.mapNames().find((n) => {
      const mine = edges.filter((e) => e.from === n);
      return mine.length > 0 && mine.every(hasReciprocal);
    });
    expect(clean).toBeDefined();
    expect(checkNewConnection(proj, clean!, "up", 0, { width: 1, height: 1 }).warnings).not.toContain("ONE_WAY");
  });

  itWithCorpus("refuses NO_EDGE_OVERLAP for an offset far outside a connected map's edge", () => {
    const first = planarEdges()[0]!;
    const r = checkNewConnection(proj, first.from, first.direction, 10000, { width: 1, height: 1 });
    expect(r.refusals).toContain("NO_EDGE_OVERLAP");
  });

  itWithCorpus("refuses EDGE_OVERLAP for a 1x1 map placed mid-edge on an existing right or down connection", () => {
    const e = planarEdges().find((x) => x.direction === "right" || x.direction === "down");
    expect(e).toBeDefined();
    const target = proj.layoutForMap(e!.to);
    // The existing target occupies [offset, offset + span) along the shared edge.
    const span = e!.direction === "right" ? target.height : target.width;
    const mid = e!.offset + Math.floor(span / 2);
    const r = checkNewConnection(proj, e!.from, e!.direction, mid, { width: 1, height: 1 });
    expect(r.refusals).toContain("EDGE_OVERLAP");
  });
});
