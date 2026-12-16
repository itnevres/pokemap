import { describe, it, expect } from "vitest";
import { copyFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, relative, sep } from "node:path";
import { openProject } from "../../src/project.js";
import type { Project } from "../../src/project.js";
import { buildWorld } from "../../src/world/connections.js";
import { placeFromConnection, reciprocal } from "../../src/edit/connections.js";
import type { PlanarDirection } from "../../src/edit/connections.js";
import { planNewMap } from "../../src/edit/newMap.js";
import type { NewMapForm, NewMapPlan, NewMapSource } from "../../src/edit/newMap.js";
import { writeFilesAtomically } from "../../src/write/atomic.js";
import type { AtomicEntry } from "../../src/write/atomic.js";
import { copyGbaTilesetProject, removeGbaTemp } from "../helpers/gbaTilesetProject.js";
import { subjectOnly, SUBJECT_ROOT, itWithCorpus } from "../helpers/corpus.js";

/**
 * Read-only against the GBA subject: planning never writes, and every write
 * goes to a fresh scratch copy that is removed at the end of its test.
 */

type Json = Record<string, unknown>;

const subject = subjectOnly(() => openProject(SUBJECT_ROOT));
const DIRECTIONS: PlanarDirection[] = ["up", "down", "left", "right"];

/** A scratch copy of the subject's maps, layouts and event_scripts.s. */
function freshScratch(): string {
  const root = copyGbaTilesetProject();
  try {
    mkdirSync(join(root, "data"), { recursive: true });
    copyFileSync(join(SUBJECT_ROOT, "data/event_scripts.s"), join(root, "data/event_scripts.s"));
  } catch (e) {
    removeGbaTemp(root);
    throw e;
  }
  return root;
}

function withScratch<T>(fn: (root: string) => T): T {
  const root = freshScratch();
  try {
    return fn(root);
  } finally {
    removeGbaTemp(root);
  }
}

/** sha256 of every file under data/maps and data/layouts, plus data/event_scripts.s. */
function hashFiles(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else out.set(relative(root, p).split(sep).join("/"), createHash("sha256").update(readFileSync(p)).digest("hex"));
    }
  };
  walk(join(root, "data/maps"));
  walk(join(root, "data/layouts"));
  out.set("data/event_scripts.s", createHash("sha256").update(readFileSync(join(root, "data/event_scripts.s"))).digest("hex"));
  return out;
}

const rawMap = (proj: Project, name: string): Json =>
  JSON.parse(readFileSync(proj.paths.mapJson(name), "utf8")) as Json;

const groupOf = (proj: Project, name: string): string => {
  const g = proj.groups.groupOrder.find((o) => proj.groups.groups[o]!.includes(name));
  if (!g) throw new Error(`no group holds ${name}`);
  return g;
};

const planFile = (plan: NewMapPlan, suffix: string): AtomicEntry => {
  const e = plan.files.find((f) => f.path.replace(/\\/g, "/").endsWith(suffix));
  if (!e) throw new Error(`no planned file ending ${suffix}`);
  return e;
};

const plannedRel = (root: string, plan: NewMapPlan): string[] =>
  plan.files.map((f) => relative(root, f.path).split(sep).join("/")).sort();

/** One contiguous segment removed from `before` to give `after`, with the common prefix and suffix. */
function removedSegment(before: string, after: string): string {
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let s = 0;
  while (s < before.length - p && s < after.length - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
  return before.slice(p, before.length - s);
}

function assertOneInsertion(before: string, after: string): void {
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let s = 0;
  while (s < before.length - p && s < after.length - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
  expect(p + s).toBe(before.length);
}

const cap = (s: string): string => s[0]!.toUpperCase() + s.slice(1);

/** The first map, in order, with no connections, a 2x2+ layout, and no shared_* keys. */
function pickNeighbour(proj: Project): string {
  for (const name of proj.mapNames()) {
    const raw = rawMap(proj, name);
    if (Object.keys(raw).some((k) => k.startsWith("shared_"))) continue;
    if (proj.map(name).connections.length !== 0) continue;
    const l = proj.layoutForMap(name);
    if (l.width < 2 || l.height < 2) continue;
    return name;
  }
  throw new Error("no free neighbour in the subject");
}

const blankSource = (width: number, height: number, primary: string, secondary: string): NewMapSource =>
  ({ kind: "blank", width, height, primary, secondary });

// ---------------------------------------------------------------- baseline

describe("GBA subject baseline", () => {
  itWithCorpus("the subject has 19 world conflicts before any planning", () => {
    expect(buildWorld(subject).conflicts.length).toBe(19);
  });
});

// ---------------------------------------------------------------- per direction

for (const dir of DIRECTIONS) {
  const name = `PmTest${cap(dir)}`;

  itWithCorpus(`plans, applies and reloads a 4x3 map on the ${dir} side of the first free neighbour`, () => {
    withScratch((root) => {
      const before = openProject(root);
      const baselineConflicts = buildWorld(before).conflicts;
      const nb = pickNeighbour(before);
      const nbLayout = before.layoutForMap(nb);
      const form: NewMapForm = {
        name,
        group: groupOf(before, nb),
        source: blankSource(4, 3, nbLayout.primaryTileset, nbLayout.secondaryTileset),
        layoutVersion: nbLayout.layoutVersion ?? "emerald",
        connection: { neighbour: nb, direction: dir, offset: 0 },
      };

      const plan = planNewMap(before, form);
      expect(plan.refusals).toEqual([]);
      expect(plan.files.length).toBe(8);

      const hashBefore = hashFiles(root);
      writeFilesAtomically(plan.files, root);

      const after = openProject(root);
      expect(after.mapNames()).toContain(name);
      expect(after.layoutForMap(name)).toMatchObject({ width: 4, height: 3 });

      const w = buildWorld(after);
      const nbAt = w.placements.get(nb)!;
      const at = w.placements.get(name)!;
      const rel = placeFromConnection({ x: 0, y: 0, width: nbLayout.width, height: nbLayout.height }, { width: 4, height: 3 }, dir, 0);
      expect({ x: at.x, y: at.y }).toEqual({ x: nbAt.x + rel.x, y: nbAt.y + rel.y });
      expect(w.conflicts).toEqual(baselineConflicts);

      const r = reciprocal(dir, 0);
      expect(after.map(name).connections).toEqual([{ map: after.map(nb).id, offset: r.offset, direction: r.direction }]);
      expect(after.map(nb).connections).toEqual([...before.map(nb).connections, { map: after.map(name).id, offset: 0, direction: dir }]);

      // Exactly the plan's eight paths changed or appeared, and nothing else.
      const hashAfter = hashFiles(root);
      const changed = [...hashAfter.keys()].filter((k) => hashBefore.get(k) !== hashAfter.get(k)).sort();
      expect(changed).toEqual(plannedRel(root, plan));

      // The three shared files differ by one inserted segment each.
      for (const suffix of ["data/layouts/layouts.json", "data/maps/map_groups.json", "data/event_scripts.s"]) {
        const e = planFile(plan, suffix);
        assertOneInsertion(e.before!.toString("utf8"), e.after.toString("utf8"));
      }

      // The neighbour's map.json differs only in its connections value, which was 0 or null.
      const nbEntry = planFile(plan, `data/maps/${nb}/map.json`);
      const bText = nbEntry.before!.toString("utf8");
      const aText = nbEntry.after.toString("utf8");
      expect(["0", "null", ""]).toContain(removedSegment(bText, aText));
      const bj = JSON.parse(bText) as Json;
      const aj = JSON.parse(aText) as Json;
      expect(Object.keys(aj)).toEqual(Object.keys(bj));
      for (const k of Object.keys(bj)) if (k !== "connections") expect(aj[k]).toEqual(bj[k]);
    });
  });
}

// ---------------------------------------------------------------- golden and key set

itWithCorpus("generates scripts.inc for Route49x as Route48's scripts.inc with the name replaced", () => {
  const plan = planNewMap(subject, {
    name: "Route49x",
    group: groupOf(subject, "Route48"),
    source: blankSource(1, 1, "gTileset_General", "gTileset_Town"),
    layoutVersion: "emerald",
  });
  expect(plan.refusals).toEqual([]);
  const expected = readFileSync(join(SUBJECT_ROOT, "data/maps/Route48/scripts.inc"), "utf8").split("Route48").join("Route49x");
  expect(planFile(plan, "data/maps/Route49x/scripts.inc").after.toString("utf8")).toBe(expected);
});

itWithCorpus("a new map in the subject's first group has the key set and order of Route48's map.json", () => {
  const first = subject.groups.groupOrder[0]!;
  const plan = planNewMap(subject, {
    name: "PmFirstGroup",
    group: first,
    source: blankSource(1, 1, "gTileset_General", "gTileset_Town"),
    layoutVersion: "emerald",
  });
  expect(plan.refusals).toEqual([]);
  const keys = Object.keys(JSON.parse(planFile(plan, "data/maps/PmFirstGroup/map.json").after.toString("utf8")) as Json);
  const route48 = Object.keys(JSON.parse(readFileSync(join(SUBJECT_ROOT, "data/maps/Route48/map.json"), "utf8")) as Json);
  expect(keys).toEqual(route48);
});

// ---------------------------------------------------------------- existing connection lists

itWithCorpus("neighbours with bare 0 connections get the forward link as their only element", () => {
  const picks = subject.mapNames().filter((n) => rawMap(subject, n).connections === 0).slice(0, 5);
  expect(picks.length).toBe(5);
  picks.forEach((nb, i) => {
    const plan = planNewMap(subject, {
      name: `PmBare${i}`,
      group: groupOf(subject, nb),
      source: blankSource(1, 1, "gTileset_General", "gTileset_Town"),
      layoutVersion: "emerald",
      connection: { neighbour: nb, direction: "right", offset: 0 },
    });
    expect(plan.refusals).toEqual([]);
    const newId = JSON.parse(planFile(plan, `data/maps/PmBare${i}/map.json`).after.toString("utf8")).id as string;
    const nbConns = JSON.parse(planFile(plan, `data/maps/${nb}/map.json`).after.toString("utf8")).connections;
    expect(nbConns).toEqual([{ map: newId, offset: 0, direction: "right" }]);
  });
});

itWithCorpus("a neighbour with an existing connection list keeps every element and appends one in a free direction", () => {
  let found: { nb: string; dir: "left" | "up" } | undefined;
  for (const nb of subject.mapNames()) {
    const raw = rawMap(subject, nb);
    if (!Array.isArray(raw.connections) || raw.connections.length === 0) continue;
    const used = new Set((raw.connections as Json[]).map((c) => c.direction));
    const dir = (["left", "up"] as const).find((d) => !used.has(d));
    if (dir) {
      found = { nb, dir };
      break;
    }
  }
  expect(found).toBeDefined();
  const { nb, dir } = found!;

  const oldConns = rawMap(subject, nb).connections as Json[];
  const nbLayout = subject.layoutForMap(nb);
  const plan = planNewMap(subject, {
    name: "PmExisting",
    group: groupOf(subject, nb),
    source: blankSource(2, 2, nbLayout.primaryTileset, nbLayout.secondaryTileset),
    layoutVersion: nbLayout.layoutVersion ?? "emerald",
    connection: { neighbour: nb, direction: dir, offset: 0 },
  });
  expect(plan.refusals).toEqual([]);

  const newId = JSON.parse(planFile(plan, "data/maps/PmExisting/map.json").after.toString("utf8")).id as string;
  const conns = JSON.parse(planFile(plan, `data/maps/${nb}/map.json`).after.toString("utf8")).connections as Json[];
  expect(conns.length).toBe(oldConns.length + 1);
  expect(conns.slice(0, oldConns.length)).toEqual(oldConns);
  expect(conns[conns.length - 1]).toEqual({ map: newId, offset: 0, direction: dir });
});
