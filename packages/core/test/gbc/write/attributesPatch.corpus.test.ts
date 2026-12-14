import { readFileSync } from "node:fs";
import { describe, expect } from "vitest";
import {
  AttributesPatchError,
  addGbcConnection,
  addMapAttributes,
  sliceAttributes,
  type NewAttributesEntry,
  type NewConnection,
} from "../../../src/gbc/write/attributesPatch.js";
import { parseMapAttributes, type MapAttributesEntry } from "../../../src/gbc/load/map.js";
import { gbcCorpusRoots, gbcRootLabel, itWithGbcCorpus } from "../helpers/corpus.js";

const ORDER = ["north", "south", "west", "east"] as const;
type Dir = (typeof ORDER)[number];
const rank = (d: string): number => ORDER.indexOf(d as Dir);
const FLAG = (d: string): string => d.toUpperCase();

/**
 * Vanilla pret/pokecrystal still writes `map_attributes Name, CONST, border`
 * (3 arguments; its `connection` macro builds the direction set), while the
 * subject writes the 4-argument form this patcher edits. The patcher must
 * refuse every pret block rather than guess, so the loops below assert that
 * for the "pret" root and the full behaviour for the subject.
 */
function expectEveryBlockUnsupported(text: string): void {
  const entries = parseMapAttributes(text);
  expect(entries.length).toBeGreaterThan(300);
  for (const e of entries) {
    const err = errorOf(() => addGbcConnection(text, e.name, { direction: "north", targetName: "ZzNew", targetConst: "ZZ_NEW", offset: 1 }));
    expect(err.code).toBe("NEIGHBOUR_UNSUPPORTED");
    expect(err.message).toContain(e.name);
  }
}

/** Every corpus root's attributes.asm text. Read-only: nothing is written to a real root. */
function corpusTexts(): { root: string; label: "subject" | "pret"; text: string }[] {
  const roots = gbcCorpusRoots();
  expect(roots.length).toBeGreaterThan(0);
  return roots.map((root) => ({ root, label: gbcRootLabel(root), text: readFileSync(`${root}/data/maps/attributes.asm`, "utf8") }));
}

function errorOf(fn: () => unknown): AttributesPatchError {
  try {
    fn();
  } catch (e) {
    if (e instanceof AttributesPatchError) return e;
    throw e;
  }
  throw new Error("expected an AttributesPatchError, but nothing was thrown");
}

function commonPrefix(a: string[], b: string[]): number {
  let k = 0;
  while (k < a.length && k < b.length && a[k] === b[k]) k++;
  return k;
}

/**
 * Where the run of inserted lines starts: the p such that removing the d lines
 * that follow p in `after` gives back `before` exactly. Null if none exists.
 */
function findRunStart(before: string[], after: string[], d: number): number | null {
  const k = commonPrefix(before, after);
  let s = 0;
  while (s < before.length && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
  for (let p = Math.max(0, before.length - s); p <= k; p++) {
    if (before.slice(p).every((l, j) => l === after[p + d + j])) return p;
  }
  return null;
}

describe("attributes.asm patcher over the real corpus", () => {
  itWithGbcCorpus("slices every map_attributes block losslessly", () => {
    for (const { text } of corpusTexts()) {
      const { head, blocks } = sliceAttributes(text);
      expect(head + blocks.map((b) => b.text).join("")).toBe(text);
      expect(blocks.map((b) => b.name)).toEqual(parseMapAttributes(text).map((e) => e.name));
      let pos = head.length;
      for (const b of blocks) {
        expect(pos === 0 || text[pos - 1] === "\n").toBe(true);
        pos += b.text.length;
      }
    }
  });

  itWithGbcCorpus(
    "adds a connection in every free direction of every map, changing only the intended lines",
    () => {
      let subjects = 0;
      for (const { text, label } of corpusTexts()) {
        if (label === "pret") {
          expectEveryBlockUnsupported(text);
          continue;
        }
        subjects++;
        const before = parseMapAttributes(text);
        const beforeLines = text.split("\n");
        let patches = 0;
        for (let i = 0; i < before.length; i++) {
          const entry = before[i]!;
          for (const direction of ORDER) {
            if (entry.connections.some((c) => c.direction === direction)) continue;
            const offset = patches % 2 === 0 ? 3 : -4;
            patches++;
            const conn: NewConnection = { direction, targetName: "ZzNew", targetConst: "ZZ_NEW", offset };
            const after = addGbcConnection(text, entry.name, conn);
            const afterLines = after.split("\n");
            expect(afterLines.length).toBe(beforeLines.length + 1);

            // Parsed view: this map gains the connection at its canonical position, with
            // canonical flags; every other map is unchanged.
            const at = entry.connections.findIndex((c) => rank(c.direction) > rank(direction));
            const connections = [...entry.connections];
            connections.splice(at === -1 ? connections.length : at, 0, conn);
            const wantedFlags = ORDER.filter((d) => d === direction || entry.connections.some((c) => c.direction === d))
              .map(FLAG)
              .join(" | ");
            const expected: MapAttributesEntry[] = before.map((e, j) =>
              j === i ? { ...e, connectionFlags: wantedFlags, connections } : e,
            );
            expect(parseMapAttributes(after)).toEqual(expected);

            // Line level: exactly one line is inserted; with it removed, at most the flags line differs.
            const inserted = `connection ${direction}, ZzNew, ZZ_NEW, ${offset}`;
            const kept = afterLines.filter((l) => l.trim() !== inserted);
            expect(afterLines.length - kept.length).toBe(1);
            expect(kept.length).toBe(beforeLines.length);
            expect(kept.filter((l, k) => l !== beforeLines[k]).length).toBeLessThanOrEqual(1);
          }
        }
        expect(patches).toBeGreaterThan(300);
      }
      expect(subjects).toBe(1);
    },
    300_000,
  );

  itWithGbcCorpus("refuses every taken direction", () => {
    let subjects = 0;
    for (const { text, label } of corpusTexts()) {
      if (label === "pret") continue; // every pret block is NEIGHBOUR_UNSUPPORTED, asserted above
      subjects++;
      let refused = 0;
      for (const entry of parseMapAttributes(text)) {
        for (const c of entry.connections) {
          const err = errorOf(() =>
            addGbcConnection(text, entry.name, { direction: c.direction, targetName: "ZzNew", targetConst: "ZZ_NEW", offset: 1 }),
          );
          expect(err).toBeInstanceOf(AttributesPatchError);
          expect(err.code).toBe("EDGE_TAKEN");
          refused++;
        }
      }
      expect(refused).toBeGreaterThan(0);
    }
    expect(subjects).toBe(1);
  });

  itWithGbcCorpus("inserts a map_attributes entry after every block, and at the end for null", () => {
    for (const { text } of corpusTexts()) {
      const before = parseMapAttributes(text);
      expect(before.some((e) => e.name === "ZzEntry")).toBe(false);
      const beforeLines = text.split("\n");
      const entry: NewAttributesEntry = {
        name: "ZzEntry",
        constName: "ZZ_ENTRY",
        border: 7,
        connections: [{ direction: "north", targetName: "ZzNew", targetConst: "ZZ_NEW", offset: 2 }],
      };
      const wanted: MapAttributesEntry = {
        name: "ZzEntry",
        constName: "ZZ_ENTRY",
        border: 7,
        connectionFlags: "NORTH",
        connections: [{ direction: "north", targetName: "ZzNew", targetConst: "ZZ_NEW", offset: 2 }],
      };
      const anchors: (string | null)[] = [...before.map((e) => e.name), null];
      for (const anchor of anchors) {
        const after = addMapAttributes(text, anchor, entry);
        const at = anchor === null ? before.length : before.findIndex((e) => e.name === anchor) + 1;
        expect(parseMapAttributes(after)).toEqual([...before.slice(0, at), wanted, ...before.slice(at)]);

        const afterLines = after.split("\n");
        const d = afterLines.length - beforeLines.length;
        expect(d).toBeGreaterThan(0);
        const start = findRunStart(beforeLines, afterLines, d);
        expect(start).not.toBeNull();
        const run = afterLines.slice(start!, start! + d);
        expect(run.some((l) => l.trim() === "map_attributes ZzEntry, ZZ_ENTRY, $07, NORTH")).toBe(true);
        expect([...afterLines.slice(0, start!), ...afterLines.slice(start! + d)]).toEqual(beforeLines);
      }
    }
  }, 300_000);
});
