import { describe, expect, it } from "vitest";
import {
  MapListPatchError,
  addMapBlocks,
  addMapConstant,
  addMapHeader,
  addMapScript,
  pickAnchorMap,
  type MapListPatchCode,
  type NewMapHeader,
} from "../../../src/gbc/write/mapListPatch.js";
import { parseMapConstants, parseMapHeaders } from "../../../src/gbc/load/map.js";

/** Joins lines with a terminator; every expected text below is written out by hand. */
const lf = (...lines: string[]): string => lines.map((l) => `${l}\n`).join("");
const crlf = (s: string): string => s.replaceAll("\n", "\r\n");
const noFinal = (s: string): string => s.replace(/\n$/, "");

const CONSTANTS = lf(
  "MACRO map_const",
  "\tDEF MAP_\\1 EQU __map_value__",
  "ENDM",
  "\tconst_def",
  "",
  "\tnewgroup ONE                                                  ;  1",
  "\tmap_const ONE_TOWN,                                    10,  9 ;  1",
  "\tmap_const ONE_HOUSE,                                    4,  4 ;  2",
  "\tendgroup",
  "",
  "\tnewgroup TWO                                                  ;  2",
  "\tmap_const TWO_CAVE,                                    20, 18 ;  1",
  "\tendgroup",
);
const CONSTANTS_MIDDLE = lf(
  "MACRO map_const",
  "\tDEF MAP_\\1 EQU __map_value__",
  "ENDM",
  "\tconst_def",
  "",
  "\tnewgroup ONE                                                  ;  1",
  "\tmap_const ONE_TOWN,                                    10,  9 ;  1",
  "\tmap_const ONE_HOUSE,                                    4,  4 ;  2",
  "\tmap_const NEW_MAP,                                     12,  5 ;  3",
  "\tendgroup",
  "",
  "\tnewgroup TWO                                                  ;  2",
  "\tmap_const TWO_CAVE,                                    20, 18 ;  1",
  "\tendgroup",
);
const CONSTANTS_LAST = lf(
  "MACRO map_const",
  "\tDEF MAP_\\1 EQU __map_value__",
  "ENDM",
  "\tconst_def",
  "",
  "\tnewgroup ONE                                                  ;  1",
  "\tmap_const ONE_TOWN,                                    10,  9 ;  1",
  "\tmap_const ONE_HOUSE,                                    4,  4 ;  2",
  "\tendgroup",
  "",
  "\tnewgroup TWO                                                  ;  2",
  "\tmap_const TWO_CAVE,                                    20, 18 ;  1",
  "\tmap_const NEW_MAP,                                     12,  5 ;  2",
  "\tendgroup",
);

const TAIL = "TILESET_HOUSE, INDOOR, LANDMARK_X, MUSIC_X, FALSE, PALETTE_DAY, FISHGROUP_SHORE";
const HEADER: NewMapHeader = {
  name: "NewMap",
  tileset: "TILESET_CAVE",
  environment: "CAVE",
  landmark: "LANDMARK_Y",
  music: "MUSIC_Y",
  phoneFlag: "TRUE",
  palette: "PALETTE_DARK",
  fishGroup: "FISHGROUP_POND",
};
const NEW_LINE = "\tmap NewMap, TILESET_CAVE, CAVE, LANDMARK_Y, MUSIC_Y, TRUE, PALETTE_DARK, FISHGROUP_POND";
const MAPS_HEAD = [
  "MapGroupPointers::",
  "\ttable_width 2",
  "\tdw MapGroup_One ;  1",
  "\tdw MapGroup_Two ;  2",
  "\tassert_table_length NUM_MAP_GROUPS",
  "",
  "MapGroup_One:",
  "\ttable_width MAP_LENGTH",
  `\tmap OneTown, ${TAIL}`,
  `\tmap OneHouse, ${TAIL}`,
];
const MAPS_MID = ["\tassert_table_length NUM_ONE_MAPS", "", "MapGroup_Two:", "\ttable_width MAP_LENGTH", `\tmap TwoCave, ${TAIL}`];
const MAPS = lf(...MAPS_HEAD, ...MAPS_MID, "\tassert_table_length NUM_TWO_MAPS");
const MAPS_MIDDLE = lf(...MAPS_HEAD, NEW_LINE, ...MAPS_MID, "\tassert_table_length NUM_TWO_MAPS");
const MAPS_LAST = lf(...MAPS_HEAD, ...MAPS_MID, NEW_LINE, "\tassert_table_length NUM_TWO_MAPS");

const BLOCKS = lf(
  'SECTION "Map Blocks 1", ROMX',
  "",
  "OneTown_Blocks:",
  "OneHouse_Blocks: ; shared",
  '\tINCBIN "maps/OneTown.blk"',
  "",
  "TwoCave_Blocks:",
  '\tINCBIN "maps/TwoCave.blk"',
  "",
  "ENDSECTION",
);
const BLOCKS_MIDDLE = lf(
  'SECTION "Map Blocks 1", ROMX',
  "",
  "OneTown_Blocks:",
  "OneHouse_Blocks: ; shared",
  '\tINCBIN "maps/OneTown.blk"',
  "",
  "NewMap_Blocks:",
  '\tINCBIN "maps/NewMap.blk"',
  "",
  "TwoCave_Blocks:",
  '\tINCBIN "maps/TwoCave.blk"',
  "",
  "ENDSECTION",
);
const BLOCKS_LAST = lf(
  'SECTION "Map Blocks 1", ROMX',
  "",
  "OneTown_Blocks:",
  "OneHouse_Blocks: ; shared",
  '\tINCBIN "maps/OneTown.blk"',
  "",
  "TwoCave_Blocks:",
  '\tINCBIN "maps/TwoCave.blk"',
  "",
  "NewMap_Blocks:",
  '\tINCBIN "maps/NewMap.blk"',
  "",
  "ENDSECTION",
);

const SCRIPTS = lf('SECTION "Map Scripts 1", ROMX', "", 'INCLUDE "maps/OneHouse.asm"', 'INCLUDE "maps/TwoCave.asm"', "", "ENDSECTION");
const SCRIPTS_MIDDLE = lf(
  'SECTION "Map Scripts 1", ROMX',
  "",
  'INCLUDE "maps/OneHouse.asm"',
  'INCLUDE "maps/NewMap.asm"',
  'INCLUDE "maps/TwoCave.asm"',
  "",
  "ENDSECTION",
);
const SCRIPTS_LAST = lf(
  'SECTION "Map Scripts 1", ROMX',
  "",
  'INCLUDE "maps/OneHouse.asm"',
  'INCLUDE "maps/TwoCave.asm"',
  'INCLUDE "maps/NewMap.asm"',
  "",
  "ENDSECTION",
);

const CONST = { constName: "NEW_MAP", width: 12, height: 5 };

const CASES: { file: string; before: string; patch: (t: string, where: "middle" | "last") => string; middle: string; last: string }[] = [
  {
    file: "map_constants.asm",
    before: CONSTANTS,
    patch: (t, w) => addMapConstant(t, w === "middle" ? 1 : 2, CONST),
    middle: CONSTANTS_MIDDLE,
    last: CONSTANTS_LAST,
  },
  {
    file: "maps.asm",
    before: MAPS,
    patch: (t, w) => addMapHeader(t, w === "middle" ? 1 : 2, HEADER),
    middle: MAPS_MIDDLE,
    last: MAPS_LAST,
  },
  {
    file: "blocks.asm",
    before: BLOCKS,
    patch: (t, w) => addMapBlocks(t, w === "middle" ? "OneHouse" : null, "NewMap"),
    middle: BLOCKS_MIDDLE,
    last: BLOCKS_LAST,
  },
  {
    file: "scripts.asm",
    before: SCRIPTS,
    patch: (t, w) => addMapScript(t, w === "middle" ? "OneHouse" : null, "NewMap"),
    middle: SCRIPTS_MIDDLE,
    last: SCRIPTS_LAST,
  },
];

describe.each(CASES)("$file patcher", ({ before, patch, middle, last }) => {
  it("appends to a middle group", () => expect(patch(before, "middle")).toBe(middle));
  it("appends to the last group", () => expect(patch(before, "last")).toBe(last));
  it("keeps CRLF line endings", () => expect(patch(crlf(before), "middle")).toBe(crlf(middle)));
  it("keeps a missing final newline", () => expect(patch(noFinal(before), "last")).toBe(noFinal(last)));
});

describe("positional agreement", () => {
  it("the new constant's position equals its id comment and its map line's position", () => {
    for (const group of [1, 2]) {
      const constants = addMapConstant(CONSTANTS, group, CONST);
      const c = parseMapConstants(constants).find((e) => e.constName === "NEW_MAP")!;
      const h = parseMapHeaders(addMapHeader(MAPS, group, HEADER)).find((e) => e.name === "NewMap")!;
      const comment = /map_const NEW_MAP,.*; +(\d+)/.exec(constants)![1];
      expect([c.group, h.group]).toEqual([group, group]);
      expect(Number(comment)).toBe(c.number);
      expect(h.number).toBe(c.number);
    }
  });

  it("writes no id comment when the sibling has none, and appends at an unterminated sibling", () => {
    const before = "\tnewgroup ONE\n\tmap_const A, 1, 1\n\tendgroup";
    expect(addMapConstant(before, 1, CONST)).toBe("\tnewgroup ONE\n\tmap_const A, 1, 1\n\tmap_const NEW_MAP, 12, 5\n\tendgroup");
  });

  it("appends after a last line with no newline", () => {
    expect(addMapScript('INCLUDE "maps/A.asm"', null, "NewMap")).toBe('INCLUDE "maps/A.asm"\nINCLUDE "maps/NewMap.asm"');
  });
});

describe("pickAnchorMap", () => {
  it("names the group's last map when the file has its entry, else null", () => {
    expect(pickAnchorMap(BLOCKS, "blocks", "OneHouse")).toBe("OneHouse");
    expect(pickAnchorMap(SCRIPTS, "scripts", "TwoCave")).toBe("TwoCave");
    expect(pickAnchorMap(SCRIPTS, "scripts", "OneTown")).toBeNull();
    expect(pickAnchorMap("\tmap_attributes OneTown, ONE_TOWN, $00\n", "attributes", "OneTown")).toBe("OneTown");
    expect(pickAnchorMap("\tmap_attributes OneTown, ONE_TOWN, $00\n", "attributes", "One")).toBeNull();
  });
});

describe("refusals", () => {
  const cases: [string, () => string, MapListPatchCode, string][] = [
    ["unknown group (constants)", () => addMapConstant(CONSTANTS, 3, CONST), "UNKNOWN_GROUP", "constants/map_constants.asm"],
    ["unknown group 0 (maps)", () => addMapHeader(MAPS, 0, HEADER), "UNKNOWN_GROUP", "data/maps/maps.asm"],
    ["present (constants)", () => addMapConstant(CONSTANTS, 2, { ...CONST, constName: "ONE_TOWN" }), "MAP_EXISTS", "constants/map_constants.asm"],
    ["present (maps)", () => addMapHeader(MAPS, 2, { ...HEADER, name: "OneTown" }), "MAP_EXISTS", "data/maps/maps.asm"],
    ["present (blocks)", () => addMapBlocks(BLOCKS, null, "OneHouse"), "MAP_EXISTS", "data/maps/blocks.asm"],
    ["present (blocks, one line)", () => addMapBlocks('A_Blocks:\n\tINCBIN "a"\n\nB_Blocks: INCBIN "maps/B.blk"\n\nC_Blocks:\n\tINCBIN "c"\n', null, "B"), "MAP_EXISTS", "data/maps/blocks.asm"],
    ["present (scripts)", () => addMapScript(SCRIPTS, null, "TwoCave"), "MAP_EXISTS", "data/maps/scripts.asm"],
    ["absent anchor (blocks)", () => addMapBlocks(BLOCKS, "Nope", "NewMap"), "MAP_NOT_FOUND", "data/maps/blocks.asm"],
    ["absent anchor (scripts)", () => addMapScript(SCRIPTS, "Nope", "NewMap"), "MAP_NOT_FOUND", "data/maps/scripts.asm"],
    ["no endgroup", () => addMapConstant(CONSTANTS.replaceAll("\tendgroup\n", ""), 1, CONST), "UNRECOGNISED_SHAPE", "constants/map_constants.asm"],
    ["conditional in a group", () => addMapConstant(CONSTANTS.replace("\tendgroup", "\tENDC\n\tendgroup"), 1, CONST), "UNRECOGNISED_SHAPE", "constants/map_constants.asm"],
    ["wrong id comment", () => addMapConstant(CONSTANTS.replace(";  2\n\tendgroup", ";  7\n\tendgroup"), 1, CONST), "UNRECOGNISED_SHAPE", "constants/map_constants.asm"],
    ["no pointer table", () => addMapHeader("MapGroup_One:\n", 1, HEADER), "UNRECOGNISED_SHAPE", "data/maps/maps.asm"],
    ["short map line", () => addMapHeader(MAPS.replace(`OneHouse, ${TAIL}`, "OneHouse, A"), 1, HEADER), "UNRECOGNISED_SHAPE", "data/maps/maps.asm"],
    ["label without INCBIN", () => addMapBlocks("A_Blocks:\n\tds 1\n", "A", "NewMap"), "UNRECOGNISED_SHAPE", "data/maps/blocks.asm"],
    ["empty scripts", () => addMapScript("", null, "NewMap"), "UNRECOGNISED_SHAPE", "data/maps/scripts.asm"],
    ["split dw pointers", () => addMapHeader(MAPS.replace("dw MapGroup_One ;  1", "dw MapGroup_One, MapGroup_X"), 1, HEADER), "UNRECOGNISED_SHAPE", "data/maps/maps.asm"],
    ["stray label in a group", () => addMapHeader(MAPS.replace("\tmap OneHouse", "Extra:\n\tmap OneHouse"), 1, HEADER), "UNRECOGNISED_SHAPE", "data/maps/maps.asm"],
    ["blank map argument", () => addMapHeader(MAPS.replace(`OneTown, TILESET_HOUSE`, "OneTown, "), 1, HEADER), "UNRECOGNISED_SHAPE", "data/maps/maps.asm"],
    ["malformed earlier map_const", () => addMapConstant(CONSTANTS.replace("10,  9 ;  1", "10 ;  1"), 1, CONST), "UNRECOGNISED_SHAPE", "constants/map_constants.asm"],
    ["two INCBINs", () => addMapBlocks('A_Blocks:\n\tINCBIN "a"\n\tINCBIN "b"\n', "A", "NewMap"), "UNRECOGNISED_SHAPE", "data/maps/blocks.asm"],
    ["present, extra spaces", () => addMapScript('INCLUDE  "maps/NewMap.asm"', null, "NewMap"), "MAP_EXISTS", "data/maps/scripts.asm"],
    ["INCBIN with an offset", () => addMapBlocks('A_Blocks:\n\tINCBIN "a"\n\tINCBIN "b", 0, 4\n', "A", "NewMap"), "UNRECOGNISED_SHAPE", "data/maps/blocks.asm"],
    ["repeated dw label", () => addMapHeader(MAPS.replace("dw MapGroup_Two", "dw MapGroup_One"), 1, HEADER), "UNRECOGNISED_SHAPE", "data/maps/maps.asm"],
    ["nameless group", () => addMapConstant("newgroup\nmap_const A, 1, 1\nendgroup", 1, CONST), "UNRECOGNISED_SHAPE", "constants/map_constants.asm"],
    ["end of file inside an entry", () => addMapBlocks('A_Blocks:\n\tINCBIN "a"\n\tINCBIN "b", 0, 4\n\tdb 1\n', null, "NewMap"), "UNRECOGNISED_SHAPE", "data/maps/blocks.asm"],
    ["inline bytes after the INCBIN", () => addMapBlocks('A_Blocks:\n\tINCBIN "a"\n\tdb $01\n', "A", "NewMap"), "UNRECOGNISED_SHAPE", "data/maps/blocks.asm"],
    ["another label inside an entry", () => addMapBlocks('A_Blocks:\n\tINCBIN "a"\nAExtension:\n\tdb $01\n', "A", "NewMap"), "UNRECOGNISED_SHAPE", "data/maps/blocks.asm"],
    ["256th map in a group", () => addMapConstant(`newgroup ONE\n${Array.from({ length: 255 }, (_, i) => `map_const M${i}, 1, 1\n`).join("")}endgroup\n`, 1, CONST), "UNRECOGNISED_SHAPE", "constants/map_constants.asm"],
    ["256th map line in a group", () => addMapHeader(MAPS.replace("\tmap OneTown", `${Array.from({ length: 253 }, (_, i) => `\tmap M${i}, ${TAIL}\n`).join("")}\tmap OneTown`), 1, HEADER), "UNRECOGNISED_SHAPE", "data/maps/maps.asm"],
    ["INCLUDE inside IF", () => addMapScript('IF DEF(_DEBUG)\nINCLUDE "maps/A.asm"\nENDC\n', "A", "NewMap"), "UNRECOGNISED_SHAPE", "data/maps/scripts.asm"],
  ];
  it.each(cases)("%s", (_label, run, code, file) => {
    let caught: unknown;
    try {
      run();
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(MapListPatchError);
    expect((caught as MapListPatchError).code).toBe(code);
    expect((caught as MapListPatchError).message).toContain(`${file}: map "`);
  });

  it("rejects values that would change a line's structure", () => {
    expect(() => addMapConstant(CONSTANTS, 1, { ...CONST, constName: "A, 1" })).toThrow(RangeError);
    expect(() => addMapHeader(MAPS, 1, { ...HEADER, music: "X\n" })).toThrow(RangeError);
  });
});
