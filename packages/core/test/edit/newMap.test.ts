import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { newMapOptions } from "../../src/edit/newMapOptions.js";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import type { Project } from "../../src/project.js";
import type { MapData } from "../../src/load/maps.js";
import { parseMap, parseMapGroups } from "../../src/load/maps.js";
import { parseLayouts } from "../../src/load/layouts.js";
import { parseBlocks } from "../../src/load/blocks.js";
import { projectPaths } from "../../src/config/paths.js";
import { defaultProfile } from "../../src/config/engine.js";
import { planNewMap, MAX_MAP_DATA_SIZE } from "../../src/edit/newMap.js";
import type { NewMapForm, NewMapPlan, NewMapRefusalCode, NewMapSource } from "../../src/edit/newMap.js";
import { buildWorld } from "../../src/world/connections.js";
import { writeFilesAtomically } from "../../src/write/atomic.js";
import type { AtomicEntry, AtomicIo } from "../../src/write/atomic.js";
import { stubProject } from "../helpers/stubProject.js";
import { removeGbaTemp } from "../helpers/gbaTempProject.js";

/**
 * Hand-derived fixture: a tiny pokeemerald-shaped tree built in a temp dir.
 * Every expected text below is written out by hand; nothing is read back from
 * the implementation under test except through the planner's own output.
 */

type Json = Record<string, unknown>;

/** Standard 18-key map.json key order (the TownsAndRoutes and Indoor exemplar set). */
const STD_KEYS = [
  "id", "name", "layout", "music", "region_map_section", "requires_flash", "weather", "map_type",
  "allow_cycling", "allow_escaping", "allow_running", "show_map_name", "battle_scene",
  "connections", "object_events", "warp_events", "coord_events", "bg_events",
];

const EVENT_LINES = [
  "@ fixture",
  "",
  '\t.include "data/maps/Alpha/scripts.inc"',
  '\t.include "data/maps/Beta/scripts.inc"',
  '\t.include "data/maps/Gamma/scripts.inc"',
  '\t.include "data/maps/Hall1/scripts.inc"',
  '\t.include "data/maps/Hall2/scripts.inc"',
  "",
  "@ end",
];

/** Text that follows the last layout element in layouts.json. */
const LAYOUTS_TAIL = "\n  ]\n}\n";

/** Alpha's map.json bare-zero connections line, which Case A replaces. */
const ALPHA_BARE_ZERO = '  "connections": 0,\n';

const created: string[] = [];
afterEach(() => {
  while (created.length > 0) removeGbaTemp(created.pop()!);
});

// ---------------------------------------------------------------- fixture

const u16 = (values: number[]): Buffer => {
  const b = Buffer.alloc(values.length * 2);
  values.forEach((v, i) => b.writeUInt16LE(v, i * 2));
  return b;
};
const seq = (start: number, n: number): number[] => Array.from({ length: n }, (_, i) => start + i);

interface LayoutSpec { name: string; id: string; width: number; height: number; primary: string; secondary: string; version: string }
const LAYOUT_SPECS: LayoutSpec[] = [
  { name: "Alpha", id: "LAYOUT_ALPHA", width: 4, height: 3, primary: "gTileset_General", secondary: "gTileset_Town", version: "emerald" },
  { name: "Beta", id: "LAYOUT_BETA", width: 5, height: 4, primary: "gTileset_General", secondary: "gTileset_Cave", version: "frlg" },
  { name: "Gamma", id: "LAYOUT_GAMMA", width: 6, height: 5, primary: "gTileset_Building", secondary: "gTileset_Cave", version: "emerald" },
];

function layoutRecord(s: LayoutSpec, strip: string[]): Json {
  const full: Json = {
    id: s.id,
    name: `${s.name}_Layout`,
    width: s.width,
    height: s.height,
    border_width: 2,
    border_height: 2,
    primary_tileset: s.primary,
    secondary_tileset: s.secondary,
    border_filepath: `data/layouts/${s.name}/border.bin`,
    blockdata_filepath: `data/layouts/${s.name}/map.bin`,
    layout_version: s.version,
  };
  return Object.fromEntries(Object.entries(full).filter(([k]) => !strip.includes(k)));
}

interface MapSpec {
  name: string; id: string; layout: string; music: string; region: string; weather: string; type: string;
  cycling: boolean; escaping: boolean; running: boolean; showName: boolean;
  sharedScripts?: string; connections: unknown;
}

function mapText(s: MapSpec): string {
  const o: Json = { id: s.id, name: s.name };
  if (s.sharedScripts !== undefined) o.shared_scripts_map = s.sharedScripts;
  Object.assign(o, {
    layout: s.layout,
    music: s.music,
    region_map_section: s.region,
    requires_flash: false,
    weather: s.weather,
    map_type: s.type,
    allow_cycling: s.cycling,
    allow_escaping: s.escaping,
    allow_running: s.running,
    show_map_name: s.showName,
    battle_scene: "MAP_BATTLE_SCENE_NORMAL",
    connections: s.connections,
    object_events: [],
    warp_events: [],
    coord_events: [],
    bg_events: [],
  });
  return JSON.stringify(o, null, 2) + "\n";
}

const MAP_SPECS: MapSpec[] = [
  { name: "Alpha", id: "MAP_ALPHA", layout: "LAYOUT_ALPHA", music: "MUS_TOWN", region: "MAPSEC_ALPHA", weather: "WEATHER_SUNNY", type: "MAP_TYPE_TOWN", cycling: true, escaping: false, running: true, showName: true, connections: 0 },
  { name: "Beta", id: "MAP_BETA", layout: "LAYOUT_BETA", music: "MUS_ROUTE", region: "MAPSEC_BETA", weather: "WEATHER_RAIN", type: "MAP_TYPE_ROUTE", cycling: true, escaping: true, running: true, showName: false, connections: [{ map: "MAP_GAMMA", offset: 0, direction: "up" }] },
  { name: "Gamma", id: "MAP_GAMMA", layout: "LAYOUT_GAMMA", music: "MUS_INDOOR", region: "MAPSEC_GAMMA", weather: "WEATHER_NONE", type: "MAP_TYPE_INDOOR", cycling: false, escaping: false, running: false, showName: false, connections: null },
  { name: "Hall1", id: "MAP_HALL1", layout: "LAYOUT_GAMMA", music: "MUS_INDOOR", region: "MAPSEC_GAMMA", weather: "WEATHER_NONE", type: "MAP_TYPE_INDOOR", cycling: false, escaping: false, running: false, showName: false, sharedScripts: "Gamma", connections: 0 },
  { name: "Hall2", id: "MAP_HALL2", layout: "LAYOUT_GAMMA", music: "MUS_INDOOR", region: "MAPSEC_GAMMA", weather: "WEATHER_NONE", type: "MAP_TYPE_INDOOR", cycling: false, escaping: false, running: false, showName: false, sharedScripts: "Gamma", connections: 0 },
];

interface Fixture { root: string; proj: Project }

function read(root: string, rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

/** Builds a stub project from the files on disk, parsed with the real loaders. */
function makeProject(root: string): Project {
  const { layouts } = parseLayouts(read(root, "data/layouts/layouts.json"));
  const groups = parseMapGroups(read(root, "data/maps/map_groups.json"));
  const names = groups.allMapNames();
  const cache = new Map<string, MapData>();
  const map = (n: string): MapData => {
    if (!names.includes(n)) throw new Error(`stub: no map named ${n}`);
    let m = cache.get(n);
    if (!m) {
      m = parseMap(read(root, `data/maps/${n}/map.json`));
      cache.set(n, m);
    }
    return m;
  };
  const layoutById = (id: string) => layouts.find((l) => l.id === id);
  const layoutForMap = (n: string) => {
    const l = layoutById(map(n).layout);
    if (!l) throw new Error(`stub: no layout for map ${n}`);
    return l;
  };
  return stubProject({
    paths: projectPaths(root),
    profile: defaultProfile("pokeemerald"),
    layouts,
    groups,
    layoutById,
    layoutForMap,
    map,
    mapNames: () => names,
  });
}

function makeFixture(opts: { stripLayoutKeys?: string[] } = {}): Fixture {
  const root = mkdtempSync(join(tmpdir(), "pokemap-newmap-"));
  created.push(root);
  const put = (rel: string, data: string | Buffer): void => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), data);
  };
  const strip = opts.stripLayoutKeys ?? [];

  put("data/layouts/layouts.json", JSON.stringify({
    layouts_table_label: "gMapLayouts",
    layouts: LAYOUT_SPECS.map((s) => layoutRecord(s, strip)),
  }, null, 2) + "\n");
  put("data/layouts/Alpha/map.bin", u16(seq(0x3001, 12)));
  put("data/layouts/Alpha/border.bin", u16([0x10, 0x11, 0x12, 0x13]));
  put("data/layouts/Beta/map.bin", u16(seq(0x3020, 20)));
  put("data/layouts/Beta/border.bin", u16(seq(0x40, 4)));
  put("data/layouts/Gamma/map.bin", u16(seq(0x3050, 30)));
  put("data/layouts/Gamma/border.bin", u16(seq(0x60, 4)));

  put("data/maps/map_groups.json", JSON.stringify({
    group_order: ["gMapGroup_TownsAndRoutes", "gMapGroup_Indoor"],
    gMapGroup_TownsAndRoutes: ["Alpha", "Beta"],
    gMapGroup_Indoor: ["Gamma", "Hall1", "Hall2"],
  }, null, 2) + "\n");
  for (const s of MAP_SPECS) {
    put(`data/maps/${s.name}/map.json`, mapText(s));
    put(`data/maps/${s.name}/scripts.inc`, `${s.name}_MapScripts::\n\t.byte 0\n`);
  }
  put("data/event_scripts.s", EVENT_LINES.join("\n") + "\n");

  return { root, proj: makeProject(root) };
}

/** Every file under root, keyed by forward-slash relative path, as base64 bytes. */
function tree(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else out.set(relative(root, p).split(sep).join("/"), readFileSync(p).toString("base64"));
    }
  };
  walk(root);
  return out;
}

const entry = (plan: NewMapPlan, suffix: string): AtomicEntry => {
  const e = plan.files.find((f) => f.path.replace(/\\/g, "/").endsWith(suffix));
  if (!e) throw new Error(`no planned file ending ${suffix}`);
  return e;
};
const afterText = (e: AtomicEntry): string => e.after.toString("utf8");
const beforeText = (e: AtomicEntry): string | null => (e.before === null ? null : e.before.toString("utf8"));
const plannedPaths = (root: string, plan: NewMapPlan): string[] =>
  plan.files.map((f) => relative(root, f.path).split(sep).join("/"));

/** The change from `before` to `after` is one contiguous inserted segment. */
function assertOneInsertion(before: string, after: string): void {
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let s = 0;
  while (s < before.length - p && s < after.length - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
  expect(p + s).toBe(before.length);
}

const blankSource = (
  width: number,
  height: number,
  opts: { fill?: { metatileId: number; collision: number; elevation: number }; primary?: string; secondary?: string } = {},
): NewMapSource => ({
  kind: "blank",
  width,
  height,
  ...(opts.fill ? { fill: opts.fill } : {}),
  primary: opts.primary ?? "gTileset_General",
  secondary: opts.secondary ?? "gTileset_Town",
});

/** A blank 2x2 TownsAndRoutes form with emerald layout version and no connection. */
const blank = (over: Partial<NewMapForm> = {}): NewMapForm => ({
  name: "Newname",
  group: "gMapGroup_TownsAndRoutes",
  source: blankSource(2, 2),
  layoutVersion: "emerald",
  ...over,
});

/** Case A: the main golden plan. */
const deltaForm = (): NewMapForm => ({
  name: "Delta",
  group: "gMapGroup_TownsAndRoutes",
  source: blankSource(3, 2, { fill: { metatileId: 1, collision: 0, elevation: 3 }, primary: "gTileset_General", secondary: "gTileset_Town" }),
  layoutVersion: "frlg",
  header: { music: "MUS_DELTA" },
  connection: { neighbour: "Alpha", direction: "right", offset: 1 },
});

// Expected text for Case A, written out by hand.
const DELTA_MAP_JSON = [
  "{",
  '  "id": "MAP_DELTA",',
  '  "name": "Delta",',
  '  "layout": "LAYOUT_DELTA",',
  '  "music": "MUS_DELTA",',
  '  "region_map_section": "MAPSEC_ALPHA",',
  '  "requires_flash": false,',
  '  "weather": "WEATHER_SUNNY",',
  '  "map_type": "MAP_TYPE_TOWN",',
  '  "allow_cycling": true,',
  '  "allow_escaping": false,',
  '  "allow_running": true,',
  '  "show_map_name": true,',
  '  "battle_scene": "MAP_BATTLE_SCENE_NORMAL",',
  '  "connections": [',
  "    {",
  '      "map": "MAP_ALPHA",',
  '      "offset": -1,',
  '      "direction": "left"',
  "    }",
  "  ],",
  '  "object_events": [],',
  '  "warp_events": [],',
  '  "coord_events": [],',
  '  "bg_events": []',
  "}",
].join("\n") + "\n";

const DELTA_LAYOUT_ELEMENT = [
  "    {",
  '      "id": "LAYOUT_DELTA",',
  '      "name": "Delta_Layout",',
  '      "width": 3,',
  '      "height": 2,',
  '      "border_width": 2,',
  '      "border_height": 2,',
  '      "primary_tileset": "gTileset_General",',
  '      "secondary_tileset": "gTileset_Town",',
  '      "border_filepath": "data/layouts/Delta/border.bin",',
  '      "blockdata_filepath": "data/layouts/Delta/map.bin",',
  '      "layout_version": "frlg"',
  "    }",
].join("\n");

const ALPHA_FORWARD_LINK = [
  '  "connections": [',
  "    {",
  '      "map": "MAP_DELTA",',
  '      "offset": 1,',
  '      "direction": "right"',
  "    }",
  "  ],",
  "",
].join("\n");

/** Inserts `line` at index `at` of the array, and returns the text with the file's LF ending. */
const withInserted = (lines: string[], at: number, line: string): string => {
  const out = [...lines];
  out.splice(at, 0, line);
  return out.join("\n") + "\n";
};

/** Adds `name` as a new array element after `prev` in a pretty-printed map_groups.json. */
const addToGroup = (before: string, prev: string, name: string): string => {
  const anchor = `    "${prev}"\n  ],`;
  expect(before).toContain(anchor);
  return before.replace(anchor, `    "${prev}",\n    "${name}"\n  ],`);
};

// ---------------------------------------------------------------- Case A

describe("Case A: blank Delta, neighbour Alpha on the right at offset 1", () => {
  let fx: Fixture;
  beforeEach(() => { fx = makeFixture(); });

  it("refuses nothing and warns about nothing", () => {
    const plan = planNewMap(fx.proj, deltaForm());
    expect(plan.refusals).toEqual([]);
    expect(plan.warnings).toEqual([]);
  });

  it("plans exactly the eight files, in order", () => {
    const plan = planNewMap(fx.proj, deltaForm());
    expect(plannedPaths(fx.root, plan)).toEqual([
      "data/layouts/Delta/map.bin",
      "data/layouts/Delta/border.bin",
      "data/maps/Delta/map.json",
      "data/maps/Delta/scripts.inc",
      "data/layouts/layouts.json",
      "data/maps/map_groups.json",
      "data/event_scripts.s",
      "data/maps/Alpha/map.json",
    ]);
  });

  it("new map.bin is six copies of fill 0x3001 (01 30), and is new", () => {
    const e = entry(planNewMap(fx.proj, deltaForm()), "data/layouts/Delta/map.bin");
    expect(e.before).toBeNull();
    expect(e.after).toEqual(Buffer.from("0130".repeat(6), "hex"));
  });

  it("new border.bin copies Alpha's border bytes when both tilesets match", () => {
    const e = entry(planNewMap(fx.proj, deltaForm()), "data/layouts/Delta/border.bin");
    expect(e.before).toBeNull();
    expect(e.after).toEqual(Buffer.from("1000110012001300", "hex"));
  });

  it("new map.json is the Alpha-shaped object with the header override and the reciprocal link", () => {
    const e = entry(planNewMap(fx.proj, deltaForm()), "data/maps/Delta/map.json");
    expect(e.before).toBeNull();
    expect(afterText(e)).toBe(DELTA_MAP_JSON);
  });

  it("new scripts.inc is the standard stub", () => {
    const e = entry(planNewMap(fx.proj, deltaForm()), "data/maps/Delta/scripts.inc");
    expect(e.before).toBeNull();
    expect(afterText(e)).toBe("Delta_MapScripts::\n\t.byte 0\n");
  });

  it("layouts.json gains the Delta element after Gamma and is otherwise byte-identical", () => {
    const plan = planNewMap(fx.proj, deltaForm());
    const e = entry(plan, "data/layouts/layouts.json");
    const before = read(fx.root, "data/layouts/layouts.json");
    expect(beforeText(e)).toBe(before);
    expect(before.endsWith(LAYOUTS_TAIL)).toBe(true);
    const expected = before.slice(0, -LAYOUTS_TAIL.length) + ",\n" + DELTA_LAYOUT_ELEMENT + LAYOUTS_TAIL;
    expect(afterText(e)).toBe(expected);
  });

  it("map_groups.json lists Delta after Beta and is otherwise identical", () => {
    const plan = planNewMap(fx.proj, deltaForm());
    const e = entry(plan, "data/maps/map_groups.json");
    const before = read(fx.root, "data/maps/map_groups.json");
    expect(beforeText(e)).toBe(before);
    expect(afterText(e)).toBe(addToGroup(before, "Beta", "Delta"));
  });

  it("event_scripts.s includes Delta's scripts right after Alpha's include", () => {
    const plan = planNewMap(fx.proj, deltaForm());
    const e = entry(plan, "data/event_scripts.s");
    expect(beforeText(e)).toBe(read(fx.root, "data/event_scripts.s"));
    expect(afterText(e)).toBe(withInserted(EVENT_LINES, 3, '\t.include "data/maps/Delta/scripts.inc"'));
  });

  it("Alpha's map.json replaces only its bare 0 connections with the forward link", () => {
    const plan = planNewMap(fx.proj, deltaForm());
    const e = entry(plan, "data/maps/Alpha/map.json");
    const before = read(fx.root, "data/maps/Alpha/map.json");
    expect(beforeText(e)).toBe(before);
    expect(before).toContain(ALPHA_BARE_ZERO);
    expect(afterText(e)).toBe(before.replace(ALPHA_BARE_ZERO, ALPHA_FORWARD_LINK));
  });

  it("with no fill, the default fill is the neighbour's first border block: 10 30 x6", () => {
    const form = deltaForm();
    form.source = blankSource(3, 2);
    const plan = planNewMap(fx.proj, form);
    expect(plan.refusals).toEqual([]);
    expect(entry(plan, "data/layouts/Delta/map.bin").after).toEqual(Buffer.from("1030".repeat(6), "hex"));
  });

  it("a secondary tileset other than Alpha's makes the border the fill repeated: 01 30 x4", () => {
    const form = deltaForm();
    form.source = blankSource(3, 2, { fill: { metatileId: 1, collision: 0, elevation: 3 }, primary: "gTileset_General", secondary: "gTileset_Other" });
    const plan = planNewMap(fx.proj, form);
    expect(plan.refusals).toEqual([]);
    expect(entry(plan, "data/layouts/Delta/border.bin").after).toEqual(Buffer.from("0130".repeat(4), "hex"));
  });
});

// ---------------------------------------------------------------- Case B

describe("Case B: blank Epsilon, neighbour Beta on the left at offset -1", () => {
  let fx: Fixture;
  beforeEach(() => { fx = makeFixture(); });

  const epsilonForm = (): NewMapForm => ({
    name: "Epsilon",
    group: "gMapGroup_TownsAndRoutes",
    source: blankSource(2, 2, { fill: { metatileId: 2, collision: 1, elevation: 3 }, primary: "gTileset_General", secondary: "gTileset_Cave" }),
    layoutVersion: "emerald",
    connection: { neighbour: "Beta", direction: "left", offset: -1 },
  });

  it("warns only ONE_WAY (Beta's link to Gamma has no reciprocal)", () => {
    const plan = planNewMap(fx.proj, epsilonForm());
    expect(plan.refusals).toEqual([]);
    expect(plan.warnings).toEqual(["ONE_WAY"]);
  });

  it("map.bin is the 2x2 fill 0x3402 (02 34), and border.bin is Beta's border bytes", () => {
    const plan = planNewMap(fx.proj, epsilonForm());
    expect(entry(plan, "data/layouts/Epsilon/map.bin").after).toEqual(Buffer.from("0234".repeat(4), "hex"));
    expect(entry(plan, "data/layouts/Epsilon/border.bin").after).toEqual(Buffer.from("4000410042004300", "hex"));
  });

  it("Epsilon's map.json has the standard keys, Beta's header values and the reciprocal link", () => {
    const plan = planNewMap(fx.proj, epsilonForm());
    const e = entry(plan, "data/maps/Epsilon/map.json");
    const j = JSON.parse(afterText(e)) as Json;
    expect(Object.keys(j)).toEqual(STD_KEYS);
    expect(j.id).toBe("MAP_EPSILON");
    expect(j.layout).toBe("LAYOUT_EPSILON");
    expect(j.music).toBe("MUS_ROUTE");
    expect(j.region_map_section).toBe("MAPSEC_BETA");
    expect(j.weather).toBe("WEATHER_RAIN");
    expect(j.map_type).toBe("MAP_TYPE_ROUTE");
    expect(j.connections).toEqual([{ map: "MAP_BETA", offset: 1, direction: "right" }]);
    expect(afterText(e).endsWith("}\n")).toBe(true);
  });

  it("Beta's map.json keeps its existing link and appends the forward link after it", () => {
    const plan = planNewMap(fx.proj, epsilonForm());
    const e = entry(plan, "data/maps/Beta/map.json");
    const before = read(fx.root, "data/maps/Beta/map.json");
    expect(beforeText(e)).toBe(before);
    const anchor = '    }\n  ],\n';
    expect(before).toContain(anchor);
    const expected = before.replace(anchor,
      '    },\n    {\n      "map": "MAP_EPSILON",\n      "offset": -1,\n      "direction": "left"\n    }\n  ],\n');
    expect(afterText(e)).toBe(expected);
  });

  it("the include goes after Beta's include and the group after Beta", () => {
    const plan = planNewMap(fx.proj, epsilonForm());
    expect(afterText(entry(plan, "data/event_scripts.s"))).toBe(
      withInserted(EVENT_LINES, 4, '\t.include "data/maps/Epsilon/scripts.inc"'));
    expect(afterText(entry(plan, "data/maps/map_groups.json"))).toBe(
      addToGroup(read(fx.root, "data/maps/map_groups.json"), "Beta", "Epsilon"));
  });
});

// ---------------------------------------------------------------- Case C

describe("Case C: copy of Beta, neighbour Alpha below it at offset 0", () => {
  let fx: Fixture;
  beforeEach(() => { fx = makeFixture(); });

  const copyForm = (): NewMapForm => ({
    name: "Copy1",
    group: "gMapGroup_Indoor",
    source: { kind: "copy", fromMap: "Beta" },
    connection: { neighbour: "Alpha", direction: "down", offset: 0 },
  });

  it("the new layout is Beta's size, tilesets and layout_version", () => {
    const plan = planNewMap(fx.proj, copyForm());
    expect(plan.refusals).toEqual([]);
    const layouts = JSON.parse(afterText(entry(plan, "data/layouts/layouts.json"))) as { layouts: Json[] };
    const last = layouts.layouts[layouts.layouts.length - 1]!;
    expect(last).toMatchObject({
      id: "LAYOUT_COPY1",
      name: "Copy1_Layout",
      width: 5,
      height: 4,
      primary_tileset: "gTileset_General",
      secondary_tileset: "gTileset_Cave",
      layout_version: "frlg",
    });
  });

  it("map.bin and border.bin are Beta's bytes", () => {
    const plan = planNewMap(fx.proj, copyForm());
    expect(entry(plan, "data/layouts/Copy1/map.bin").after).toEqual(readFileSync(join(fx.root, "data/layouts/Beta/map.bin")));
    expect(entry(plan, "data/layouts/Copy1/border.bin").after).toEqual(readFileSync(join(fx.root, "data/layouts/Beta/border.bin")));
  });

  it("map.json has exactly the standard 18 keys with Alpha's header, not shared_scripts_map", () => {
    const plan = planNewMap(fx.proj, copyForm());
    const j = JSON.parse(afterText(entry(plan, "data/maps/Copy1/map.json"))) as Json;
    expect(Object.keys(j)).toEqual(STD_KEYS);
    expect(j.region_map_section).toBe("MAPSEC_ALPHA");
    expect(j.connections).toEqual([{ map: "MAP_ALPHA", offset: 0, direction: "up" }]);
  });

  it("Alpha gets the down link and nothing is warned about", () => {
    const plan = planNewMap(fx.proj, copyForm());
    expect(plan.warnings).toEqual([]);
    const alpha = JSON.parse(afterText(entry(plan, "data/maps/Alpha/map.json"))) as Json;
    expect(alpha.connections).toEqual([{ map: "MAP_COPY1", offset: 0, direction: "down" }]);
  });
});

// ---------------------------------------------------------------- Case D

describe("Case D: no connection (Plan 17 reuse)", () => {
  let fx: Fixture;
  beforeEach(() => { fx = makeFixture(); });

  const zetaForm = (): NewMapForm => ({
    name: "Zeta2",
    group: "gMapGroup_TownsAndRoutes",
    source: blankSource(1, 1),
    layoutVersion: "emerald",
  });

  it("writes seven files with no neighbour map.json, and connections 0", () => {
    const plan = planNewMap(fx.proj, zetaForm());
    expect(plan.refusals).toEqual([]);
    expect(plan.files.length).toBe(7);
    expect(plannedPaths(fx.root, plan).some((p) => p.endsWith("data/maps/Alpha/map.json"))).toBe(false);
    expect(afterText(entry(plan, "data/maps/Zeta2/map.json"))).toContain('  "connections": 0,\n');
  });

  it("the fill block is 00 30 and the border is 00 30 repeated four times", () => {
    const plan = planNewMap(fx.proj, zetaForm());
    expect(entry(plan, "data/layouts/Zeta2/map.bin").after).toEqual(Buffer.from("0030", "hex"));
    expect(entry(plan, "data/layouts/Zeta2/border.bin").after).toEqual(Buffer.from("0030".repeat(4), "hex"));
  });

  it("the include goes after the LAST include line (Hall2's)", () => {
    const plan = planNewMap(fx.proj, zetaForm());
    expect(afterText(entry(plan, "data/event_scripts.s"))).toBe(
      withInserted(EVENT_LINES, 7, '\t.include "data/maps/Zeta2/scripts.inc"'));
  });
});

// ---------------------------------------------------------------- Variants

describe("layout key-set variants", () => {
  it("with no border_width, border_height or layout_version in the siblings, a blank plan needs no layoutVersion", () => {
    const f = makeFixture({ stripLayoutKeys: ["border_width", "border_height", "layout_version"] });
    const plan = planNewMap(f.proj, blank({
      name: "Delta",
      source: blankSource(3, 2),
      layoutVersion: undefined,
    }));
    expect(plan.refusals).toEqual([]);
    const layouts = JSON.parse(afterText(entry(plan, "data/layouts/layouts.json"))) as { layouts: Json[] };
    const last = layouts.layouts[layouts.layouts.length - 1]!;
    expect(Object.keys(last)).toEqual([
      "id", "name", "width", "height", "primary_tileset", "secondary_tileset", "border_filepath", "blockdata_filepath",
    ]);
  });
});

// ---------------------------------------------------------------- Refusals

interface RefusalCase {
  label: string;
  code: NewMapRefusalCode;
  form: NewMapForm;
  setup?: (root: string) => void;
}

const refusalCases: RefusalCase[] = [
  { label: "name Alpha is already a map", code: "NAME_TAKEN", form: blank({ name: "Alpha" }) },
  { label: "mapId MAP_BETA is already used", code: "NAME_TAKEN", form: blank({ mapId: "MAP_BETA" }) },
  { label: "layoutId LAYOUT_GAMMA is already used", code: "NAME_TAKEN", form: blank({ layoutId: "LAYOUT_GAMMA" }) },
  {
    label: "data/maps/Folder1 already exists on disk",
    code: "NAME_TAKEN",
    form: blank({ name: "Folder1" }),
    setup: (root) => mkdirSync(join(root, "data/maps/Folder1")),
  },
  {
    label: "data/layouts/Folder2 already exists on disk",
    code: "NAME_TAKEN",
    form: blank({ name: "Folder2" }),
    setup: (root) => mkdirSync(join(root, "data/layouts/Folder2")),
  },
  {
    label: "event_scripts.s already declares Theta_MapScripts",
    code: "NAME_TAKEN",
    form: blank({ name: "Theta" }),
    setup: (root) => appendFileSync(join(root, "data/event_scripts.s"), "Theta_MapScripts::\n"),
  },
  { label: "an empty name", code: "INVALID_NAME", form: blank({ name: "" }) },
  { label: "a name starting with a digit (1Bad)", code: "INVALID_NAME", form: blank({ name: "1Bad" }) },
  { label: "a name with a space (Has Space)", code: "INVALID_NAME", form: blank({ name: "Has Space" }) },
  { label: "a name with a hyphen (a-b)", code: "INVALID_NAME", form: blank({ name: "a-b" }) },
  { label: "an explicit mapId in lower case (map_x)", code: "INVALID_NAME", form: blank({ mapId: "map_x" }) },
  { label: "a group that is not in group_order", code: "GROUP_NOT_FOUND", form: blank({ group: "gMapGroup_Nope" }) },
  { label: "a copy of a map that does not exist", code: "SOURCE_NOT_FOUND", form: blank({ source: { kind: "copy", fromMap: "Nope" }, layoutVersion: undefined }) },
  {
    label: "a neighbour that does not exist",
    code: "SOURCE_NOT_FOUND",
    form: blank({ connection: { neighbour: "Nope", direction: "right", offset: 0 } }),
  },
  { label: "width 0", code: "SIZE_LIMIT", form: blank({ source: blankSource(0, 1) }) },
  { label: "height 0", code: "SIZE_LIMIT", form: blank({ source: blankSource(1, 0) }) },
  // The limit counts the padded map, (width + 15) x (height + 14) <= 10240.
  { label: "114x66: 129 x 80 = 10320, one column over", code: "SIZE_LIMIT", form: blank({ source: blankSource(114, 66) }) },
  { label: "113x67: 128 x 81 = 10368, one row over", code: "SIZE_LIMIT", form: blank({ source: blankSource(113, 67) }) },
  { label: "128x80: 143 x 94 = 13442, although 128 * 80 = 10240", code: "SIZE_LIMIT", form: blank({ source: blankSource(128, 80) }) },
  { label: "no layoutVersion when the siblings carry layout_version", code: "LAYOUT_VERSION_REQUIRED", form: blank({ layoutVersion: undefined }) },
  { label: "a layoutVersion outside emerald|frlg|hns", code: "LAYOUT_VERSION_REQUIRED", form: blank({ layoutVersion: "bogus" as unknown as NewMapForm["layoutVersion"] }) },
  {
    label: "Beta up at offset 2 overlaps Gamma on the shared edge",
    code: "EDGE_OVERLAP",
    form: blank({ source: blankSource(3, 2), connection: { neighbour: "Beta", direction: "up", offset: 2 } }),
  },
  {
    label: "Alpha right at offset 3 does not reach the new map's edge span",
    code: "NO_EDGE_OVERLAP",
    form: blank({ source: blankSource(3, 2), connection: { neighbour: "Alpha", direction: "right", offset: 3 } }),
  },
];

describe("refusals (each leaves files empty and the fixture untouched)", () => {
  it.each(refusalCases)("refuses: $label", (c) => {
    const f = makeFixture();
    c.setup?.(f.root);
    const before = tree(f.root);
    const plan = planNewMap(f.proj, c.form);
    expect(plan.files).toEqual([]);
    expect(plan.refusals.map((r) => r.code)).toContain(c.code);
    expect(tree(f.root)).toEqual(before);
  });

  // Swapped paddings would give 127 x 81 = 10287 and refuse it.
  it("accepts a padded size of exactly MAX_MAP_DATA_SIZE (113x66: 128 x 80 = 10240)", () => {
    expect(MAX_MAP_DATA_SIZE).toBe(10240);
    const f = makeFixture();
    const plan = planNewMap(f.proj, blank({ source: blankSource(113, 66) }));
    expect(plan.refusals).toEqual([]);
    expect(plan.files.length).toBe(7);
  });

  it("the size refusal states the size asked for and the padded rule", () => {
    const f = makeFixture();
    expect(planNewMap(f.proj, blank({ source: blankSource(128, 80) })).refusals[0]?.message).toBe(
      "128x80 is not a size the game can load: a map needs at least 1x1 whole blocks, and (width + 15) x (height + 14) may be at most 10240.",
    );
  });

  it("accepts a 1x1 blank map", () => {
    const f = makeFixture();
    const plan = planNewMap(f.proj, blank({ source: blankSource(1, 1) }));
    expect(plan.refusals).toEqual([]);
  });

  it("GENERATED_UNREADABLE when the generated map parses to a different id", () => {
    const f = makeFixture();
    const plan = planNewMap(f.proj, deltaForm(), {
      readers: {
        parseMap: (text) => {
          const m = parseMap(text);
          return m.id === "MAP_DELTA" ? { ...m, id: "MAP_OTHER" } : m;
        },
      },
    });
    expect(plan.files).toEqual([]);
    expect(plan.refusals.map((r) => r.code)).toEqual(["GENERATED_UNREADABLE"]);
  });

  it("GENERATED_UNREADABLE when the re-parsed layouts drop the new layout", () => {
    const f = makeFixture();
    const plan = planNewMap(f.proj, deltaForm(), {
      readers: {
        parseLayouts: (text) => {
          const r = parseLayouts(text);
          return { ...r, layouts: r.layouts.filter((l) => l.id !== "LAYOUT_DELTA") };
        },
      },
    });
    expect(plan.files).toEqual([]);
    expect(plan.refusals.map((r) => r.code)).toEqual(["GENERATED_UNREADABLE"]);
  });
});

// ---------------------------------------------------------------- Properties

describe("properties", () => {
  it("purity: planning changes no file on disk (case A and a refusal)", () => {
    const f = makeFixture();
    const before = tree(f.root);
    planNewMap(f.proj, deltaForm());
    expect(tree(f.root)).toEqual(before);
    planNewMap(f.proj, blank({ name: "Alpha" }));
    expect(tree(f.root)).toEqual(before);
  });

  it.each([
    ["Case A", () => deltaForm(), ["data/layouts/layouts.json", "data/maps/map_groups.json", "data/event_scripts.s"]],
    ["Case B", () => ({
      name: "Epsilon", group: "gMapGroup_TownsAndRoutes",
      source: blankSource(2, 2, { fill: { metatileId: 2, collision: 1, elevation: 3 }, primary: "gTileset_General", secondary: "gTileset_Cave" }),
      layoutVersion: "emerald" as const,
      connection: { neighbour: "Beta", direction: "left" as const, offset: -1 },
    }), ["data/layouts/layouts.json", "data/maps/map_groups.json", "data/event_scripts.s", "data/maps/Beta/map.json"]],
    ["Case D", () => ({ name: "Zeta2", group: "gMapGroup_TownsAndRoutes", source: blankSource(1, 1), layoutVersion: "emerald" as const }),
      ["data/layouts/layouts.json", "data/maps/map_groups.json", "data/event_scripts.s"]],
  ])("lossless: %s modified files differ by exactly one inserted segment", (_label, form, files) => {
    const f = makeFixture();
    const plan = planNewMap(f.proj, form());
    expect(plan.refusals).toEqual([]);
    for (const rel of files) {
      const e = entry(plan, rel);
      assertOneInsertion(beforeText(e)!, afterText(e));
    }
  });

  it("apply: after writing Case A to disk, the project reloads with Delta placed and linked", () => {
    const f = makeFixture();
    const proj1 = f.proj;
    const plan = planNewMap(proj1, deltaForm());
    expect(plan.refusals).toEqual([]);
    writeFilesAtomically(plan.files, f.root);

    const proj2 = makeProject(f.root);
    expect(proj2.mapNames()).toContain("Delta");
    expect(proj2.groups.groups.gMapGroup_TownsAndRoutes).toEqual(["Alpha", "Beta", "Delta"]);

    const layout = proj2.layoutForMap("Delta");
    expect([layout.width, layout.height, layout.primaryTileset, layout.secondaryTileset])
      .toEqual([3, 2, "gTileset_General", "gTileset_Town"]);

    expect(proj2.map("Alpha").connections).toEqual([{ map: "MAP_DELTA", offset: 1, direction: "right" }]);
    expect(proj2.map("Delta").connections).toEqual([{ map: "MAP_ALPHA", offset: -1, direction: "left" }]);

    const blocks = parseBlocks(readFileSync(join(f.root, "data/layouts/Delta/map.bin")), defaultProfile("pokeemerald"));
    expect(blocks).toEqual(Array.from({ length: 6 }, () => ({ metatileId: 1, collision: 0, elevation: 3 })));

    const w1 = buildWorld(proj1);
    const w2 = buildWorld(proj2);
    const alpha = w2.placements.get("Alpha")!;
    const delta = w2.placements.get("Delta")!;
    expect({ x: delta.x, y: delta.y }).toEqual({ x: alpha.x + 4, y: alpha.y + 1 });
    expect(w2.conflicts.length).toBe(w1.conflicts.length);
  });

  it("atomic failure: a rename failure on the 5th entry restores the tree and leaves no Delta folders", () => {
    const f = makeFixture();
    const plan = planNewMap(f.proj, deltaForm());
    expect(plan.refusals).toEqual([]);
    const start = tree(f.root);

    let renames = 0;
    const io: AtomicIo = {
      existsSync,
      readFileSync,
      writeFileSync,
      renameSync: (from, to) => {
        if (++renames === 5) throw new Error("injected rename failure");
        renameSync(from, to);
      },
      unlinkSync,
      mkdirSync,
      rmdirSync,
    };
    expect(() => writeFilesAtomically(plan.files, f.root, io)).toThrow("injected rename failure");

    expect(tree(f.root)).toEqual(start);
    expect(existsSync(join(f.root, "data/maps/Delta"))).toBe(false);
    expect(existsSync(join(f.root, "data/layouts/Delta"))).toBe(false);
  });
});

// ---------------------------------------------------------------- review gaps

describe("review gaps", () => {
  let fx: Fixture;
  beforeEach(() => { fx = makeFixture(); });

  const ALPHA_INC = '\t.include "data/maps/Alpha/scripts.inc"';
  const BETA_INC = '\t.include "data/maps/Beta/scripts.inc"';
  const DELTA_INC = '\t.include "data/maps/Delta/scripts.inc"';

  const deltaLayoutRecord: Json = {
    id: "LAYOUT_DELTA",
    name: "Delta_Layout",
    width: 3,
    height: 2,
    border_width: 2,
    border_height: 2,
    primary_tileset: "gTileset_General",
    secondary_tileset: "gTileset_Town",
    border_filepath: "data/layouts/Delta/border.bin",
    blockdata_filepath: "data/layouts/Delta/map.bin",
    layout_version: "frlg",
  };

  it("event_scripts.s with mixed line endings: the new line takes the Alpha line's own bare LF", () => {
    // First break is CRLF; the Alpha include line ends with a bare LF; every other line is CRLF.
    const src = EVENT_LINES.map((l, i) => l + (i === 2 ? "\n" : "\r\n")).join("");
    writeFileSync(join(fx.root, "data/event_scripts.s"), src);
    const plan = planNewMap(fx.proj, deltaForm());
    expect(plan.refusals).toEqual([]);
    const after = afterText(entry(plan, "data/event_scripts.s"));
    expect(after).toBe(src.replace(ALPHA_INC + "\n", ALPHA_INC + "\n" + DELTA_INC + "\n"));
    assertOneInsertion(src, after);
  });

  it("event_scripts.s all CRLF: the inserted line ends CRLF", () => {
    const src = EVENT_LINES.join("\r\n") + "\r\n";
    writeFileSync(join(fx.root, "data/event_scripts.s"), src);
    const plan = planNewMap(fx.proj, deltaForm());
    expect(plan.refusals).toEqual([]);
    const lines = [...EVENT_LINES];
    lines.splice(3, 0, DELTA_INC);
    const after = afterText(entry(plan, "data/event_scripts.s"));
    expect(after).toBe(lines.join("\r\n") + "\r\n");
  });

  it("event_scripts.s whose last line is the Alpha include with no trailing newline: old text + eol + new line + eol", () => {
    const tail = ["@ fixture", "", BETA_INC, ALPHA_INC];
    const lf = tail.join("\n");
    writeFileSync(join(fx.root, "data/event_scripts.s"), lf);
    const planLf = planNewMap(fx.proj, deltaForm());
    expect(planLf.refusals).toEqual([]);
    expect(afterText(entry(planLf, "data/event_scripts.s"))).toBe(lf + "\n" + DELTA_INC + "\n");

    const crlf = tail.join("\r\n");
    writeFileSync(join(fx.root, "data/event_scripts.s"), crlf);
    const planCrlf = planNewMap(fx.proj, deltaForm());
    expect(planCrlf.refusals).toEqual([]);
    expect(afterText(entry(planCrlf, "data/event_scripts.s"))).toBe(crlf + "\r\n" + DELTA_INC + "\r\n");
  });

  it.each<[string, () => NewMapForm]>([
    ["a fill with elevation 99", () => ({ ...deltaForm(), source: blankSource(3, 2, { fill: { metatileId: 1, collision: 0, elevation: 99 } }) })],
    ["a connection direction of dive", () => ({ ...deltaForm(), connection: { neighbour: "Alpha", direction: "dive" as never, offset: 1 } })],
    ["a fractional offset of 1.5", () => ({ ...deltaForm(), connection: { neighbour: "Alpha", direction: "right", offset: 1.5 } })],
  ])("refuses INVALID_FORM for %s and touches nothing", (_label, make) => {
    const before = tree(fx.root);
    const plan = planNewMap(fx.proj, make());
    expect(plan.files).toEqual([]);
    expect(plan.refusals.map((r) => r.code)).toEqual(["INVALID_FORM"]);
    expect(tree(fx.root)).toEqual(before);
  });

  it("NAME_TAKEN for a layout name clash only: an orphan layout named Orphan_Layout", () => {
    const layouts = JSON.parse(read(fx.root, "data/layouts/layouts.json")) as { layouts: Json[] };
    layouts.layouts.push({ ...layouts.layouts[0]!, id: "LAYOUT_ORPHAN_X", name: "Orphan_Layout" });
    writeFileSync(join(fx.root, "data/layouts/layouts.json"), JSON.stringify(layouts, null, 2) + "\n");
    const plan = planNewMap(makeProject(fx.root), blank({ name: "Orphan" }));
    expect(plan.files).toEqual([]);
    expect(plan.refusals.map((r) => r.code)).toEqual(["NAME_TAKEN"]);
    expect(plan.refusals[0]!.message).toContain("Orphan_Layout");
  });

  it("NAME_TAKEN for an include-path clash only: event_scripts.s already includes Ghost", () => {
    appendFileSync(join(fx.root, "data/event_scripts.s"), '\t.include "data/maps/Ghost/scripts.inc"\n');
    const plan = planNewMap(fx.proj, blank({ name: "Ghost" }));
    expect(plan.files).toEqual([]);
    expect(plan.refusals.map((r) => r.code)).toEqual(["NAME_TAKEN"]);
    expect(plan.refusals[0]!.message).toContain("data/maps/Ghost/scripts.inc");
  });

  it("a neighbour with no connections key gets the forward link appended as its last key", () => {
    const stripped = JSON.parse(read(fx.root, "data/maps/Alpha/map.json")) as Json;
    delete stripped.connections;
    const strippedText = JSON.stringify(stripped, null, 2) + "\n";
    writeFileSync(join(fx.root, "data/maps/Alpha/map.json"), strippedText);
    const plan = planNewMap(makeProject(fx.root), deltaForm());
    expect(plan.refusals).toEqual([]);
    const e = entry(plan, "data/maps/Alpha/map.json");
    expect(beforeText(e)).toBe(strippedText);
    const after = JSON.parse(afterText(e)) as Json;
    expect(Object.keys(after)).toEqual([...Object.keys(stripped), "connections"]);
    expect(after.connections).toEqual([{ map: "MAP_DELTA", offset: 1, direction: "right" }]);
    const withoutLink: Json = { ...after };
    delete withoutLink.connections;
    expect(withoutLink).toEqual(stripped);
  });

  it("key-set fallback: an Indoor group of only shared-script maps votes with the project-wide key set", () => {
    const groups = {
      group_order: ["gMapGroup_TownsAndRoutes", "gMapGroup_Indoor"],
      gMapGroup_TownsAndRoutes: ["Alpha", "Beta", "Gamma"],
      gMapGroup_Indoor: ["Hall1", "Hall2"],
    };
    writeFileSync(join(fx.root, "data/maps/map_groups.json"), JSON.stringify(groups, null, 2) + "\n");
    const plan = planNewMap(makeProject(fx.root), blank({
      name: "Zed",
      group: "gMapGroup_Indoor",
      source: blankSource(3, 2),
      connection: { neighbour: "Alpha", direction: "right", offset: 1 },
    }));
    expect(plan.refusals).toEqual([]);
    const j = JSON.parse(afterText(entry(plan, "data/maps/Zed/map.json"))) as Json;
    expect(Object.keys(j)).toEqual(STD_KEYS);
    expect(j).not.toHaveProperty("shared_scripts_map");
  });

  it("LAYOUT_VERSION_REQUIRED for a copy whose explicit layoutVersion is bogus", () => {
    const plan = planNewMap(fx.proj, blank({
      source: { kind: "copy", fromMap: "Beta" },
      layoutVersion: "bogus" as never,
    }));
    expect(plan.files).toEqual([]);
    expect(plan.refusals.map((r) => r.code)).toEqual(["LAYOUT_VERSION_REQUIRED"]);
  });

  it("default ids: MtPyre_1F, NewBarkTown and Route48 get MAP_ and LAYOUT_ ids by the upper-snake rule", () => {
    const cases: [string, string, string][] = [
      ["MtPyre_1F", "MAP_MT_PYRE_1F", "LAYOUT_MT_PYRE_1F"],
      ["NewBarkTown", "MAP_NEW_BARK_TOWN", "LAYOUT_NEW_BARK_TOWN"],
      ["Route48", "MAP_ROUTE48", "LAYOUT_ROUTE48"],
    ];
    for (const [name, mapId, layoutId] of cases) {
      const plan = planNewMap(fx.proj, blank({ name, source: blankSource(1, 1) }));
      expect(plan.refusals, name).toEqual([]);
      const j = JSON.parse(afterText(entry(plan, `data/maps/${name}/map.json`))) as Json;
      expect(j.id, name).toBe(mapId);
      expect(j.layout, name).toBe(layoutId);
      const layouts = JSON.parse(afterText(entry(plan, "data/layouts/layouts.json"))) as { layouts: Json[] };
      expect(layouts.layouts[layouts.layouts.length - 1]!.id, name).toBe(layoutId);
    }
  });

  it("a tab-indented layouts.json gets the new element indented with tabs and re-parses", () => {
    const old = JSON.parse(read(fx.root, "data/layouts/layouts.json")) as { layouts_table_label: string; layouts: Json[] };
    const tabbed = JSON.stringify(old, null, "\t") + "\n";
    writeFileSync(join(fx.root, "data/layouts/layouts.json"), tabbed);
    const plan = planNewMap(makeProject(fx.root), deltaForm());
    expect(plan.refusals).toEqual([]);
    const after = afterText(entry(plan, "data/layouts/layouts.json"));
    expect(after.split("\n").some((l) => l.startsWith(" "))).toBe(false);
    const tail = "\n\t]\n}\n";
    const element = [
      "\t\t{",
      '\t\t\t"id": "LAYOUT_DELTA",',
      '\t\t\t"name": "Delta_Layout",',
      '\t\t\t"width": 3,',
      '\t\t\t"height": 2,',
      '\t\t\t"border_width": 2,',
      '\t\t\t"border_height": 2,',
      '\t\t\t"primary_tileset": "gTileset_General",',
      '\t\t\t"secondary_tileset": "gTileset_Town",',
      '\t\t\t"border_filepath": "data/layouts/Delta/border.bin",',
      '\t\t\t"blockdata_filepath": "data/layouts/Delta/map.bin",',
      '\t\t\t"layout_version": "frlg"',
      "\t\t}",
    ].join("\n");
    expect(after).toBe(tabbed.slice(0, -tail.length) + ",\n" + element + tail);
    expect(JSON.parse(after)).toEqual({ layouts_table_label: old.layouts_table_label, layouts: [...old.layouts, deltaLayoutRecord] });
  });

  it("a CRLF layouts.json keeps every newline CRLF and re-parses", () => {
    const old = JSON.parse(read(fx.root, "data/layouts/layouts.json")) as { layouts_table_label: string; layouts: Json[] };
    const crlf = (JSON.stringify(old, null, 2) + "\n").replace(/\n/g, "\r\n");
    writeFileSync(join(fx.root, "data/layouts/layouts.json"), crlf);
    const plan = planNewMap(makeProject(fx.root), deltaForm());
    expect(plan.refusals).toEqual([]);
    const after = afterText(entry(plan, "data/layouts/layouts.json"));
    expect(after.replace(/\r\n/g, "")).not.toContain("\n");
    expect(after).toContain('    {\r\n      "id": "LAYOUT_DELTA",\r\n');
    expect(JSON.parse(after)).toEqual({ layouts_table_label: old.layouts_table_label, layouts: [...old.layouts, deltaLayoutRecord] });
  });
});


describe("newMapOptions", () => {
  const headerOptions = () => ({
    weather: ["WEATHER_RAIN"], mapType: ["MAP_TYPE_TOWN"], battleScene: ["MAP_BATTLE_SCENE_NORMAL"],
    music: ["MUS_TOWN"], regionMapSection: ["MAPSEC_ALPHA"],
  });
  const SECONDARY = ["gTileset_Town", "gTileset_Cave"];
  const withTilesets = (proj: Project): Project => ({
    ...proj,
    tilesetSymbols: () => ["gTileset_General", "gTileset_Town", "gTileset_Building", "gTileset_Cave"],
    tilesetPathsUnchecked: (s) => ({ isSecondary: SECONDARY.includes(s) }) as ReturnType<Project["tilesetPathsUnchecked"]>,
  });

  it("answers with the neighbour's values and the option lists, and writes nothing", () => {
    const { root, proj } = makeFixture();
    const before = tree(root);
    expect(newMapOptions(withTilesets(proj), "Beta", headerOptions)).toEqual({
      groups: ["gMapGroup_TownsAndRoutes", "gMapGroup_Indoor"],
      group: "gMapGroup_TownsAndRoutes",
      maps: ["Alpha", "Beta", "Gamma", "Hall1", "Hall2"],
      size: { width: 5, height: 4 },
      primaryTilesets: ["gTileset_General", "gTileset_Building"],
      secondaryTilesets: ["gTileset_Town", "gTileset_Cave"],
      primary: "gTileset_General",
      secondary: "gTileset_Cave",
      layoutVersions: ["emerald", "frlg"],
      header: {
        music: "MUS_ROUTE", region_map_section: "MAPSEC_BETA", weather: "WEATHER_RAIN", map_type: "MAP_TYPE_ROUTE",
        battle_scene: "MAP_BATTLE_SCENE_NORMAL", requires_flash: false, allow_cycling: true, allow_escaping: true,
        allow_running: true, show_map_name: false,
      },
      headerOptions: {
        music: ["MUS_TOWN"], weather: ["WEATHER_RAIN"], map_type: ["MAP_TYPE_TOWN"],
        region_map_section: ["MAPSEC_ALPHA"], battle_scene: ["MAP_BATTLE_SCENE_NORMAL"],
      },
    });
    expect(tree(root)).toEqual(before);
  });

  it("offers no layout_version for an engine without one", () => {
    const { proj } = makeFixture({ stripLayoutKeys: ["layout_version"] });
    expect(newMapOptions(withTilesets(proj), "Alpha", headerOptions)!.layoutVersions).toEqual([]);
  });

  it("gives a form the planner takes", () => {
    const { proj } = makeFixture();
    const o = newMapOptions(withTilesets(proj), "Alpha", headerOptions)!;
    const p = planNewMap(proj, {
      name: "Delta", group: o.group, header: o.header, layoutVersion: "frlg",
      source: { kind: "blank", width: 3, height: 2, primary: o.primary, secondary: o.secondary },
      connection: { neighbour: "Alpha", direction: "right", offset: 1 },
    });
    expect(p.refusals).toEqual([]);
  });

  it("is undefined for an unknown map and names the file of a layout it cannot find", () => {
    const { proj } = makeFixture();
    expect(newMapOptions(withTilesets(proj), "Nope", headerOptions)).toBeUndefined();
    const broken = { ...proj, map: () => { throw new Error("bad JSON"); } };
    expect(() => newMapOptions(withTilesets(broken), "Alpha", headerOptions)).toThrow(/Alpha[\\/]map\.json: bad JSON/);
  });
});
