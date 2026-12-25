import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { openGbcProject } from "../../../src/gbc/project.js";
import { planNewGbcMap, type NewGbcMapForm, type NewGbcMapPlan } from "../../../src/gbc/edit/newMap.js";
import { newGbcMapOptions } from "../../../src/gbc/edit/newMapOptions.js";
import { parseIncbins, parseIncludes } from "../../../src/gbc/load/incbin.js";
import { parseMapAttributes, parseMapConstants, parseMapHeaders } from "../../../src/gbc/load/map.js";
import { parseMapEvents } from "../../../src/gbc/load/events.js";

/** A two-group project small enough that every expected file is written by hand. */
const lines = (...l: string[]): string => l.join("\n") + "\n";

const CONSTANTS = lines(
  "\tnewgroup TOWNS                                                ;  1",
  "\tmap_const ALPHA,                                          4,  3 ; 1",
  "\tmap_const BETA,                                           2,  2 ; 2",
  "\tendgroup",
  "",
  "\tnewgroup CAVES                                                ;  2",
  "\tmap_const GAMMA,                                          2,  2 ; 1",
  "\tendgroup",
);
const MAPS = lines(
  "MapGroupPointers::",
  "\tdw MapGroup_Towns",
  "\tdw MapGroup_Caves",
  "",
  "MapGroup_Towns:",
  "\tmap Alpha, TILESET_JOHTO, TOWN, LANDMARK_A, MUSIC_A, FALSE, PALETTE_AUTO, FISHGROUP_A",
  "\tmap Beta, TILESET_HOUSE, INDOOR, LANDMARK_B, MUSIC_B, TRUE, PALETTE_DAY, FISHGROUP_B",
  "",
  "MapGroup_Caves:",
  "\tmap Gamma, TILESET_JOHTO, CAVE, LANDMARK_C, MUSIC_C, FALSE, PALETTE_NITE, FISHGROUP_C",
);
const ATTRIBUTES = lines(
  "\tmap_attributes Alpha, ALPHA, $05, EAST",
  "\tconnection east, Beta, BETA, 0",
  "",
  "\tmap_attributes Beta, BETA, $07, WEST",
  "\tconnection west, Alpha, ALPHA, 0",
  "",
  "\tmap_attributes Gamma, GAMMA, $09, 0",
);
const BLOCKS = lines(
  "Alpha_Blocks:", '\tINCBIN "maps/Alpha.blk"', "",
  "Beta_Blocks:", '\tINCBIN "maps/Beta.blk"', "",
  "Gamma_Blocks:", '\tINCBIN "maps/Gamma.blk"',
);
const SCRIPTS = lines('\tINCLUDE "maps/Alpha.asm"', '\tINCLUDE "maps/Beta.asm"', '\tINCLUDE "maps/Gamma.asm"');

const FIXTURE: Record<string, string | Buffer> = {
  "constants/map_constants.asm": CONSTANTS,
  "constants/tileset_constants.asm": lines("\tconst TILESET_JOHTO", "\tconst TILESET_HOUSE"),
  "constants/music_constants.asm": lines("\tconst MUSIC_Z", "\tshift_const RADIO_TOWER_MUSIC"),
  "constants/map_data_constants.asm": lines("\tconst PALETTE_DAY", "DEF FISHGROUP_DATA_LENGTH EQU 3"),
  "constants/gfx_constants.asm": lines("DEF MAP_CONNECTION_PADDING_WIDTH EQU 3"),
  "constants/other.asm": lines(
    "DEF TAKEN_WIDTH EQU 1", "DEF TAKEN_CONST EQU 1", "DEF Held_Blocks EQU 1", "DEF MUSIC_MAIL EQU 1", "DEF TILESET_LENGTH EQU 15",
  ),
  "constants/macro_made.asm": lines(
    "MACRO spare", "\tDEF HM_VALUE = 1", "ENDM", "\ttrainerclass FALKNER", "\tshift_const EAST", "\tadd_tm CURSE", "\tadd_hm CUT ; 2", "add_mt ICE_BEAM",
  ),
  "constants/hardware.inc": lines("def B_JOYP_START equ 3"),
  "ram/wram.asm": lines("wOverworldMapBlocks:: ds 100"),
  "data/maps/maps.asm": MAPS,
  "data/maps/attributes.asm": ATTRIBUTES,
  "data/maps/blocks.asm": BLOCKS,
  "data/maps/scripts.asm": SCRIPTS,
  "engine/x.asm": lines("Elsewhere_MapScripts:", "\tret", "LABELLED_HEIGHT:"),
  "maps/Alpha.blk": Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
  "maps/Beta.blk": Buffer.from([20, 21, 22, 23, 99]),
  "maps/Gamma.blk": Buffer.alloc(4, 3),
  "maps/Stray.blk": Buffer.alloc(1),
};

const temps: string[] = [];
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

function fixture(edits: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "pokemap-gbcnew-"));
  temps.push(root);
  for (const [rel, body] of Object.entries({ ...FIXTURE, ...edits })) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
  return root;
}

const form = (over: Partial<NewGbcMapForm> = {}): NewGbcMapForm => ({
  name: "Delta",
  group: "TOWNS",
  source: { kind: "blank", width: 3, height: 2 },
  connection: { neighbour: "Alpha", direction: "south", offset: 1 },
  ...over,
});

const plan = (f: NewGbcMapForm, edits: Record<string, string> = {}, options?: Parameters<typeof planNewGbcMap>[2]): NewGbcMapPlan =>
  planNewGbcMap(openGbcProject(fixture(edits)), f, options);

const file = (p: NewGbcMapPlan, suffix: string): Buffer => {
  const e = p.files.find((f) => f.path.endsWith(suffix));
  if (!e) throw new Error(`no planned file ${suffix}: ${JSON.stringify(p.refusals)}`);
  return e.after;
};
const text = (p: NewGbcMapPlan, suffix: string): string => file(p, suffix).toString("utf8");

const tree = (root: string): string[] =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => {
      const p = join(e.parentPath, e.name);
      return `${relative(root, p).split(sep).join("/")}:${readFileSync(p).toString("base64")}`;
    })
    .sort();

describe("newGbcMapOptions", () => {
  const edits = {
    "constants/map_data_constants.asm": lines(
      "\tconst_def 1", "\tconst TOWN", "\tconst INDOOR", "\tconst CAVE", "\tconst GATE", "DEF NUM_ENVIRONMENTS EQU 4",
      "\tconst PALETTE_DAY", "\tconst FISHGROUP_A"),
  };

  it("answers with the neighbour's values and the option lists, and writes nothing", () => {
    const root = fixture(edits);
    const before = tree(root);
    expect(newGbcMapOptions(openGbcProject(root), "Beta")).toEqual({
      groups: ["TOWNS", "CAVES"], group: "TOWNS", maps: ["Alpha", "Beta", "Gamma"], size: { width: 2, height: 2 },
      tilesets: ["TILESET_JOHTO", "TILESET_HOUSE"], tileset: "TILESET_HOUSE",
      header: {
        environment: "INDOOR", landmark: "LANDMARK_B", music: "MUSIC_B", phoneFlag: "TRUE",
        palette: "PALETTE_DAY", fishGroup: "FISHGROUP_B", border: 7,
      },
      headerOptions: {
        // GATE is defined but no map uses it, and the planner would refuse it.
        environment: ["TOWN", "INDOOR", "CAVE"], landmark: [], music: ["MUSIC_Z"],
        phoneFlag: ["FALSE", "TRUE"], palette: ["PALETTE_DAY"], fishGroup: ["FISHGROUP_A"],
      },
    });
    expect(tree(root)).toEqual(before);
  });

  it("gives a form the planner takes", () => {
    const proj = openGbcProject(fixture(edits));
    const o = newGbcMapOptions(proj, "Alpha")!;
    const p = planNewGbcMap(proj, {
      name: "Delta", group: o.group, header: o.header,
      source: { kind: "blank", width: 3, height: 2, tileset: o.tileset },
      connection: { neighbour: "Alpha", direction: "south", offset: 1 },
    });
    expect(p.refusals).toEqual([]);
  });

  it("is undefined for an unknown map and names the file of a layout it cannot read", () => {
    const proj = openGbcProject(fixture({ "maps/Beta.blk": "x" }));
    expect(newGbcMapOptions(proj, "Nope")).toBeUndefined();
    expect(() => newGbcMapOptions(proj, "Beta")).toThrow("maps/Beta.blk");
  });
});

describe("planNewGbcMap", () => {
  it("plans seven files with the hand-written text, and writes nothing", () => {
    const root = fixture();
    const before = tree(root);
    const p = planNewGbcMap(openGbcProject(root), form());
    expect(tree(root)).toEqual(before);
    expect(p.refusals).toEqual([]);
    expect(p.files.map((f) => relative(root, f.path).split(sep).join("/"))).toEqual([
      "maps/Delta.asm", "maps/Delta.blk", "constants/map_constants.asm", "data/maps/maps.asm",
      "data/maps/attributes.asm", "data/maps/blocks.asm", "data/maps/scripts.asm",
    ]);
    expect(p.files.map((f) => f.before === null)).toEqual([true, true, false, false, false, false, false]);
    expect([...file(p, "Delta.blk")]).toEqual([5, 5, 5, 5, 5, 5]);
    expect(text(p, "Delta.asm")).toBe(
      "Delta_MapScripts:\n\tdef_scene_scripts\n\n\tdef_callbacks\n\nDelta_MapEvents:\n\tdb 0, 0 ; filler\n\n" +
      "\tdef_warp_events\n\n\tdef_coord_events\n\n\tdef_bg_events\n\n\tdef_object_events\n");
    expect(text(p, "map_constants.asm")).toBe(CONSTANTS.replace(
      "2,  2 ; 2\n", "2,  2 ; 2\n\tmap_const DELTA,                                          3,  2 ; 3\n"));
    expect(text(p, "maps.asm")).toBe(MAPS.replace(
      "FISHGROUP_B\n", "FISHGROUP_B\n\tmap Delta, TILESET_JOHTO, TOWN, LANDMARK_A, MUSIC_A, FALSE, PALETTE_AUTO, FISHGROUP_A\n"));
    // Alpha gains SOUTH at 1; Delta links north back at -1 and sits after Beta, the group's last map.
    expect(text(p, "attributes.asm")).toBe(lines(
      "\tmap_attributes Alpha, ALPHA, $05, SOUTH | EAST",
      "\tconnection south, Delta, DELTA, 1",
      "\tconnection east, Beta, BETA, 0",
      "",
      "\tmap_attributes Beta, BETA, $07, WEST",
      "\tconnection west, Alpha, ALPHA, 0",
      "",
      "\tmap_attributes Delta, DELTA, $05, NORTH",
      "\tconnection north, Alpha, ALPHA, -1",
      "",
      "\tmap_attributes Gamma, GAMMA, $09, 0",
    ));
    expect(text(p, "blocks.asm")).toBe(BLOCKS.replace(
      '"maps/Beta.blk"\n', '"maps/Beta.blk"\n\nDelta_Blocks:\n\tINCBIN "maps/Delta.blk"\n'));
    expect(text(p, "scripts.asm")).toBe(SCRIPTS.replace(
      '"maps/Beta.asm"\n', '"maps/Beta.asm"\n\tINCLUDE "maps/Delta.asm"\n'));
  });

  it("applies the form's overrides, fill and map constant", () => {
    const p = plan(form({
      mapConst: "DELTA_X",
      source: { kind: "blank", width: 2, height: 3, fill: 0x2a, tileset: "TILESET_HOUSE" },
      header: { music: "MUSIC_Z", border: 0x1b },
    }));
    expect(p.refusals).toEqual([]);
    expect([...file(p, "Delta.blk")]).toEqual([42, 42, 42, 42, 42, 42]);
    expect(text(p, "maps.asm")).toContain("map Delta, TILESET_HOUSE, TOWN, LANDMARK_A, MUSIC_Z, FALSE,");
    expect(text(p, "map_constants.asm")).toContain("map_const DELTA_X,");
    expect(text(p, "attributes.asm")).toContain("map_attributes Delta, DELTA_X, $1B, NORTH");
  });

  it("copies the source's blocks, size, tileset and border, without the oversize tail", () => {
    const p = plan(form({ source: { kind: "copy", fromMap: "Beta" } }));
    expect(p.refusals).toEqual([]);
    expect([...file(p, "Delta.blk")]).toEqual([20, 21, 22, 23]);
    expect(text(p, "map_constants.asm")).toMatch(/map_const DELTA,\s+2,\s+2 ; 3/);
    expect(text(p, "maps.asm")).toContain("map Delta, TILESET_HOUSE, TOWN, LANDMARK_A,");
    expect(text(p, "attributes.asm")).toContain("map_attributes Delta, DELTA, $07, NORTH");
  });

  it("plans without a connection from the copy source, at the end of a group", () => {
    const p = plan(form({ group: "CAVES", source: { kind: "copy", fromMap: "Gamma" }, connection: undefined }));
    expect(p.refusals).toEqual([]);
    expect(text(p, "map_constants.asm")).toMatch(/map_const DELTA,\s+2,\s+2 ; 2\n\tendgroup\n$/);
    expect(text(p, "attributes.asm")).toBe(`${ATTRIBUTES}\n\tmap_attributes Delta, DELTA, $09, 0\n`);
  });

  it("takes a value a map already uses, however it is defined", () => {
    const p = plan(form({ header: { music: "MUSIC_B", landmark: "LANDMARK_C" } }));
    expect(p.refusals).toEqual([]);
  });

  it("takes a music expression", () => {
    const p = plan(form({ header: { music: "RADIO_TOWER_MUSIC | MUSIC_Z", environment: "CAVE", palette: "PALETTE_DAY" } }));
    expect(p.refusals).toEqual([]);
    expect(text(p, "maps.asm")).toContain("map Delta, TILESET_JOHTO, CAVE, LANDMARK_A, RADIO_TOWER_MUSIC | MUSIC_Z, FALSE, PALETTE_DAY,");
  });

  const refused: [string, string, Partial<NewGbcMapForm>, Record<string, string>?][] = [
    ["INVALID_NAME", "a name with a space", { name: "Bad Name" }],
    ["INVALID_NAME", "a lower case constant", { mapConst: "delta" }],
    ["GROUP_NOT_FOUND", "an unknown group", { group: "SEAS" }],
    ["SOURCE_NOT_FOUND", "an unknown copy source", { source: { kind: "copy", fromMap: "Nope" } }],
    ["SOURCE_NOT_FOUND", "an unknown neighbour", { connection: { neighbour: "Nope", direction: "south", offset: 0 } }],
    ["NAME_TAKEN", "an existing map", { name: "Alpha" }],
    ["NAME_TAKEN", "an existing map constant", { mapConst: "GAMMA" }],
    ["NAME_TAKEN", "a constant in constants/", { mapConst: "TAKEN_CONST" }],
    ["NAME_TAKEN", "a derived size constant", { mapConst: "TAKEN" }],
    ["NAME_TAKEN", "a label elsewhere", { name: "Elsewhere" }],
    ["NAME_TAKEN", "a file in another case", { name: "STRAY" }],
    ["NAME_TAKEN", "a constant that is our label", { name: "Held" }],
    ["NAME_TAKEN", "a label that is our constant", { mapConst: "LABELLED" }],
    ["NAME_TAKEN", "a name map_const derives from another map", { mapConst: "ALPHA_WIDTH" }],
    ["NAME_TAKEN", "a constant in a .inc file", { mapConst: "B_JOYP_START" }],
    ["NAME_TAKEN", "a define in a macro body", { mapConst: "HM_VALUE" }],
    ["NAME_TAKEN", "a map name that map_const derives", { name: "GROUP_GAMMA", mapConst: "DELTA" }],
    ["NAME_TAKEN", "a shift_const bit number", { mapConst: "EAST_F" }],
    ["NAME_TAKEN", "a trainerclass constant", { mapConst: "FALKNER" }],
    ["NAME_TAKEN", "a shift_const constant", { mapConst: "EAST" }],
    ["NAME_TAKEN", "an add_tm item", { mapConst: "TM_CURSE" }],
    ["NAME_TAKEN", "an add_tm flag", { mapConst: "CURSE_TMNUM" }],
    ["NAME_TAKEN", "an add_tm move alias", { mapConst: "TM01_MOVE" }],
    ["NAME_TAKEN", "an add_hm item", { mapConst: "HM_CUT" }],
    ["NAME_TAKEN", "an add_hm move alias", { mapConst: "HM01_MOVE" }],
    ["NAME_TAKEN", "an add_mt flag", { mapConst: "ICE_BEAM_TMNUM" }],
    ["NAME_TAKEN", "an add_mt move alias", { mapConst: "MT01_MOVE" }],
    ["NAME_TAKEN", "a newgroup constant", { mapConst: "MAPGROUP_CAVES" }],
    ["NAME_TAKEN", "an endgroup count", { mapConst: "NUM_CAVES_MAPS" }],
    ["INVALID_FORM", "a size define as tileset", { source: { kind: "blank", width: 2, height: 2, tileset: "TILESET_LENGTH" } }],
    ["INVALID_FORM", "a numeric header value", { header: { palette: "$10" } }],
    ["INVALID_FORM", "a phone flag that is no boolean", { header: { phoneFlag: "MUSIC_Z" } }],
    ["INVALID_FORM", "a constant of another field", { header: { palette: "MUSIC_Z" } }],
    ["INVALID_FORM", "a song with another field's constant", { header: { music: "MUSIC_Z | PALETTE_DAY" } }],
    ["INVALID_FORM", "another file's MUSIC_ constant", { header: { music: "MUSIC_MAIL" } }],
    ["INVALID_FORM", "a size define as fish group", { header: { fishGroup: "FISHGROUP_DATA_LENGTH" } }],
    ["INVALID_FORM", "a header file that is missing", { header: { landmark: "LANDMARK_Z" } }],
    ["INVALID_FORM", "an environment no map uses", { header: { environment: "MUSIC_Z" } }],
    ["NEIGHBOUR_UNSUPPORTED", "a dangling connection elsewhere", {}, {
      "data/maps/attributes.asm": ATTRIBUTES.replace("$09, 0\n", "$09, EAST\n\tconnection east, Lost, LOST, 0\n"),
    }],
    ["INVALID_FORM", "a bad direction", { connection: { neighbour: "Alpha", direction: "up" as "north", offset: 0 } }],
    ["INVALID_FORM", "a fractional offset", { connection: { neighbour: "Alpha", direction: "south", offset: 0.5 } }],
    ["INVALID_FORM", "a fill over a byte", { source: { kind: "blank", width: 2, height: 2, fill: 256 } }],
    ["INVALID_FORM", "an unknown tileset", { source: { kind: "blank", width: 2, height: 2, tileset: "TILESET_NOPE" } }],
    ["INVALID_FORM", "a header value with a comma", { header: { music: "A, B" } }],
    ["INVALID_FORM", "no neighbour to copy from", { connection: undefined }],
    ["SIZE_LIMIT", "zero width", { source: { kind: "blank", width: 0, height: 2 } }],
    ["SIZE_LIMIT", "side over a byte", { source: { kind: "blank", width: 2, height: 256 } }],
    ["EDGE_TAKEN", "a taken side", { connection: { neighbour: "Alpha", direction: "east", offset: 0 } }],
    ["NO_EDGE_OVERLAP", "an offset past the edge", { connection: { neighbour: "Alpha", direction: "south", offset: 4 } }],
    ["NEIGHBOUR_UNSUPPORTED", "flags that do not match", {}, {
      "data/maps/attributes.asm": ATTRIBUTES.replace("$05, EAST", "$05, EAST | NORTH"),
    }],
    ["GENERATED_UNREADABLE", "a group shape the patcher does not know", {}, {
      "constants/map_constants.asm": CONSTANTS.replace("2,  2 ; 2", "2,  2 ; 7"),
    }],
  ];
  it.each(refused)("refuses %s for %s", (code, _what, over, edits) => {
    const p = plan(form(over), edits);
    expect(p.refusals.map((r) => r.code)).toEqual([code]);
    expect(p.files).toEqual([]);
  });

  const thin: [string, number, number, string, boolean][] = [
    ["both maps have sides of 3 or more", 3, 3, "Alpha", false],
    ["the new map is under 3 wide", 2, 3, "Alpha", true],
    ["the new map is under 3 high", 3, 2, "Alpha", true],
    ["the neighbour has a side under 3", 3, 3, "Beta", true],
  ];
  it.each(thin)("warns SIDE_UNDER_PADDING only when needed: %s", (_what, width, height, neighbour, warns) => {
    const p = plan(form({ source: { kind: "blank", width, height }, connection: { neighbour, direction: "south", offset: 0 } }));
    expect(p.refusals).toEqual([]);
    expect(p.warnings.includes("SIDE_UNDER_PADDING")).toBe(warns);
  });

  it("does not warn about a thin map without a connection", () => {
    const p = plan(form({ source: { kind: "copy", fromMap: "Gamma" }, connection: undefined }));
    expect(p.warnings).toEqual([]);
  });

  it("limits the padded size to wOverworldMapBlocks, with the numbers", () => {
    // (4 + 6) * (4 + 6) = 100 fits; (5 + 6) * (4 + 6) = 110 does not.
    expect(plan(form({ source: { kind: "blank", width: 4, height: 4 } })).refusals).toEqual([]);
    const p = plan(form({ source: { kind: "blank", width: 5, height: 4 } }));
    expect(p.files).toEqual([]);
    expect(p.refusals[0]).toMatchObject({ code: "SIZE_LIMIT", message: expect.stringMatching(/110 .*100/) });
  });

  it("refuses a shared file it cannot rewrite byte for byte", () => {
    const root = fixture();
    writeFileSync(join(root, "data/maps/maps.asm"), Buffer.concat([Buffer.from("; \xe9\n", "latin1"), Buffer.from(MAPS)]));
    const p = planNewGbcMap(openGbcProject(root), form());
    expect(p.files).toEqual([]);
    expect(p.refusals[0]).toMatchObject({ code: "GENERATED_UNREADABLE", message: expect.stringContaining("UTF-8") });
  });

  it("skips the padded check when wOverworldMapBlocks cannot be read", () => {
    const p = plan(form({ source: { kind: "blank", width: 20, height: 20 } }), { "ram/wram.asm": "" });
    expect(p.refusals).toEqual([]);
  });

  const broken: [string, NonNullable<Parameters<typeof planNewGbcMap>[2]>["readers"]][] = [
    ["map_constants.asm", { parseMapConstants: (t) => parseMapConstants(t).map((e) => ({ ...e, width: e.height, height: e.width })) }],
    ["maps.asm", { parseMapHeaders: (t) => parseMapHeaders(t).map((e) => ({ ...e, group: 1 + (e.group % 2) })) }],
    ["attributes.asm", { parseMapAttributes: (t) => parseMapAttributes(t).map((e) => ({ ...e, connections: [] })) }],
    ["blocks.asm", { parseIncbins: (t) => parseIncbins(t).filter((e) => !e.labels.includes("Delta_Blocks")) }],
    ["scripts.asm", { parseIncludes: (t) => parseIncludes(t).filter((e) => !e.path.includes("Delta")) }],
    ["maps/Delta.asm", { parseMapEvents: (t, n) => ({ ...parseMapEvents(t, n), warps: [{} as never] }) }],
  ];
  it.each(broken)("refuses GENERATED_UNREADABLE when %s reads back wrong", (name, readers) => {
    const p = plan(form(), {}, { readers });
    expect(p.files).toEqual([]);
    expect(p.refusals).toHaveLength(1);
    expect(p.refusals[0]).toMatchObject({ code: "GENERATED_UNREADABLE", message: expect.stringContaining(name) });
  });
});
