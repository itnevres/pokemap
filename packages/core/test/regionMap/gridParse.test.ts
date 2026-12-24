import { describe, it, expect } from "vitest";
import {
  parseDefines,
  parseGridDecls,
  resolveGrid,
  gridFootprints,
  parseEntryTables,
  isGeneratedHeader,
  parseOneDimLists,
  evalIntExpr,
  addEnumConstants,
} from "../../src/regionMap/gridParse.js";

const d = (text: string): Map<string, number> => parseDefines(text);

describe("gridParse: parseDefines", () => {
  it("A1 hand-derived defines", () => {
    const defines = d(
      `#define MAP_WIDTH 28\n` +
      `#define MAP_HEIGHT 15 // rows\n` +
      `#define MAPCURSOR_X_MIN 1\n` +
      `#define MAPCURSOR_X_MAX (MAPCURSOR_X_MIN + MAP_WIDTH - 1)\n` +
      `#define HEX 0x10\n` +
      `#define FN(a) (a)\n` +
      `#define STR "text"\n` +
      `#define LATE (UNKNOWN + 1)\n` +
      `#define TWICE 1\n` +
      `#define TWICE 2\n`,
    );
    expect([...defines.entries()]).toEqual([
      ["MAP_WIDTH", 28],
      ["MAP_HEIGHT", 15],
      ["MAPCURSOR_X_MIN", 1],
      ["MAPCURSOR_X_MAX", 28],
      ["HEX", 16],
      ["TWICE", 2],
    ]);
  });
});

const GRID_2D = `#define MAP_HEIGHT 3\n#define MAP_WIDTH 4\n` +
  `static const u16 sGrid_Test[MAP_HEIGHT][MAP_WIDTH] = {\n` +
  `    {MAPSEC_NONE, MAPSEC_A, MAPSEC_A, MAPSEC_NONE},\n` +
  `    {MAPSEC_B, MAPSEC_A, MAPSEC_NONE, MAPSEC_B}, // comment, with comma\n` +
  `    {MAPSEC_NONE, MAPSEC_NONE, MAPSEC_C, MAPSEC_NONE},\n` +
  `};\n`;

describe("gridParse: parseGridDecls / resolveGrid / gridFootprints", () => {
  it("A2 3 x 4 grid: decl, resolve, footprints", () => {
    const decl = parseGridDecls(GRID_2D)[0]!;
    expect(decl.error).toBeNull();
    expect(decl.name).toBe("sGrid_Test");
    expect(decl.elementType).toBe("u16");
    expect(decl.dims).toEqual(["MAP_HEIGHT", "MAP_WIDTH"]);
    expect(decl.layers).toHaveLength(1);
    expect(decl.layers[0]!.label).toBeNull();
    expect(decl.layers[0]!.rows).toEqual([
      ["MAPSEC_NONE", "MAPSEC_A", "MAPSEC_A", "MAPSEC_NONE"],
      ["MAPSEC_B", "MAPSEC_A", "MAPSEC_NONE", "MAPSEC_B"],
      ["MAPSEC_NONE", "MAPSEC_NONE", "MAPSEC_C", "MAPSEC_NONE"],
    ]);

    const resolved = resolveGrid(decl, d("#define MAP_HEIGHT 3\n#define MAP_WIDTH 4\n"));
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) throw new Error("unreachable");
    const grid = resolved.grid;
    expect(grid.rows).toBe(3);
    expect(grid.cols).toBe(4);
    expect(grid.elementType).toBe("u16");

    const footprints = gridFootprints(grid);
    expect(footprints.map(f => [f.section, f.x, f.y, f.w, f.h, f.cells, f.layers])).toEqual([
      ["MAPSEC_A", 1, 0, 2, 2, 3, [0]],
      ["MAPSEC_B", 0, 1, 4, 1, 2, [0]],
      ["MAPSEC_C", 2, 2, 1, 1, 1, [0]],
    ]);
  });

  it("A3 3-layer grid: dims, labels, layers, footprints", () => {
    const text = `#define MAP_HEIGHT 2\n#define MAP_WIDTH 2\n` +
      `static const u8 sGrid_Layered[LAYER_COUNT][MAP_HEIGHT][MAP_WIDTH] = {\n` +
      `    [LAYER_MAP] =\n` +
      `    {\n` +
      `        {MAPSEC_NONE, MAPSEC_P},\n` +
      `        {MAPSEC_NONE, MAPSEC_NONE},\n` +
      `    },\n` +
      `    [LAYER_DUNGEON] =\n` +
      `    {\n` +
      `        {MAPSEC_Q, MAPSEC_NONE},\n` +
      `        {MAPSEC_NONE, MAPSEC_P},\n` +
      `    },\n` +
      `    [LAYER_SPECIAL] =\n` +
      `    {\n` +
      `        {0, 0},\n` +
      `        {MAPSEC_Q, 0},\n` +
      `    },\n` +
      `};\n`;
    const decl = parseGridDecls(text)[0]!;
    expect(decl.error).toBeNull();
    expect(decl.dims).toEqual(["LAYER_COUNT", "MAP_HEIGHT", "MAP_WIDTH"]);
    expect(decl.layers.map(l => l.label)).toEqual(["LAYER_MAP", "LAYER_DUNGEON", "LAYER_SPECIAL"]);
    expect(decl.layers[0]!.rows).toEqual([
      ["MAPSEC_NONE", "MAPSEC_P"],
      ["MAPSEC_NONE", "MAPSEC_NONE"],
    ]);

    const defines = d("#define MAP_HEIGHT 2\n#define MAP_WIDTH 2\n");
    const r2 = resolveGrid(decl, defines);
    expect(r2.ok).toBe(true);
    if (!r2.ok) throw new Error("unreachable");
    expect(r2.grid.layers).toHaveLength(3);
    expect(r2.grid.rows).toBe(2);
    expect(r2.grid.cols).toBe(2);

    const footprints = gridFootprints(r2.grid);
    expect(footprints.map(f => [f.section, f.x, f.y, f.w, f.h, f.cells, f.layers])).toEqual([
      ["MAPSEC_P", 1, 0, 1, 2, 2, [0, 1]],
      ["MAPSEC_Q", 0, 0, 1, 2, 2, [1, 2]],
    ]);

    // LAYER_COUNT unresolved -> body count used (GRID_SHAPE only on mismatch).
    const r3 = resolveGrid(decl, d("#define MAP_HEIGHT 2\n#define MAP_WIDTH 2\n#define LAYER_COUNT 2\n"));
    expect(r3.ok).toBe(false);
    expect(r3.ok ? null : r3.code).toBe("GRID_SHAPE");
    const r4 = resolveGrid(decl, d("#define MAP_HEIGHT 2\n#define MAP_WIDTH 2\n#define LAYER_COUNT 3\n"));
    expect(r4.ok).toBe(true);
  });

  it("A4 refusals", () => {
    // unresolved MAP_WIDTH
    const declUnres = parseGridDecls(
      `#define MAP_HEIGHT 3\n` +
      `static const u16 sGrid_X[MAP_HEIGHT][MAP_WIDTH] = {\n{MAPSEC_A},\n};\n`,
    )[0]!;
    const resUnres = resolveGrid(declUnres, d("#define MAP_HEIGHT 3\n"));
    expect(resUnres.ok).toBe(false);
    if (resUnres.ok) throw new Error("unreachable");
    expect(resUnres.code).toBe("GRID_SIZE_UNRESOLVED");
    expect(resUnres.message).toContain("MAP_WIDTH");

    // 2 rows where rows=3 -> GRID_SHAPE
    const declShapeRows = parseGridDecls(
      `#define MAP_HEIGHT 3\n#define MAP_WIDTH 4\n` +
      `static const u16 sGrid_Y[MAP_HEIGHT][MAP_WIDTH] = {\n{MAPSEC_A, MAPSEC_A, MAPSEC_A, MAPSEC_A},\n{MAPSEC_A, MAPSEC_A, MAPSEC_A, MAPSEC_A}\n};\n`,
    )[0]!;
    expect(declShapeRows.error).toBeNull();
    const rowsRes = resolveGrid(declShapeRows, d("#define MAP_HEIGHT 3\n#define MAP_WIDTH 4\n"));
    expect(rowsRes.ok ? null : rowsRes.code).toBe("GRID_SHAPE");

    // row of 3 cells where cols=4 -> GRID_SHAPE
    const declShapeCols = parseGridDecls(
      `#define MAP_HEIGHT 3\n#define MAP_WIDTH 4\n` +
      `static const u16 sGrid_Z[MAP_HEIGHT][MAP_WIDTH] = {\n{MAPSEC_A, MAPSEC_A, MAPSEC_A},\n{MAPSEC_A, MAPSEC_A, MAPSEC_A, MAPSEC_A},\n{MAPSEC_A, MAPSEC_A, MAPSEC_A, MAPSEC_A}\n};\n`,
    )[0]!;
    const colsRes = resolveGrid(declShapeCols, d("#define MAP_HEIGHT 3\n#define MAP_WIDTH 4\n"));
    expect(colsRes.ok ? null : colsRes.code).toBe("GRID_SHAPE");

    // unbalanced braces
    const declUnbal = parseGridDecls(`static const u16 sGrid_U[2][2] = { {MAPSEC_A, MAPSEC_B},`)[0]!;
    expect(declUnbal.error).not.toBeNull();
    const unbalRes = resolveGrid(declUnbal, new Map());
    expect(unbalRes.ok ? null : unbalRes.code).toBe("GRID_SHAPE");

    // literal dims resolve with empty defines
    const declLit = parseGridDecls(`static const u16 sGrid_L[3][4] = {{A,A,A,A},{A,A,A,A},{A,A,A,A}};\n`)[0]!;
    expect(resolveGrid(declLit, new Map()).ok).toBe(true);

    // two declarations in file order
    const two = parseGridDecls(
      `static const u16 sGrid_1[2][2] = {\n{MAPSEC_A, MAPSEC_B},\n{MAPSEC_C, MAPSEC_D}\n};\n` +
      `static const u8 sGrid_2[1][1] = {\n{MAPSEC_C}\n};\n`,
    );
    expect(two.map(x => x.name)).toEqual(["sGrid_1", "sGrid_2"]);

    // a // { in a comment must not unbalance anything
    const withComment = parseGridDecls(
      `#define MAP_HEIGHT 1\n#define MAP_WIDTH 1\n` +
      `static const u16 sGrid_W[MAP_HEIGHT][MAP_WIDTH] = { // {\n{MAPSEC_A}\n};\n`,
    )[0]!;
    expect(withComment.error).toBeNull();
    expect(resolveGrid(withComment, d("#define MAP_HEIGHT 1\n#define MAP_WIDTH 1\n")).ok).toBe(true);

    // one-dimensional array and a RegionMapLocation table are not returned
    const mixed = parseGridDecls(
      `static const u8 sGrid_1d[5] = {1};\n` +
      `const struct RegionMapLocation gRegionMapEntries[] = {};\n` +
      `static const u16 sGrid_Real[1][1] = {{MAPSEC_A}};\n`,
    );
    expect(mixed.map(x => x.name)).toEqual(["sGrid_Real"]);
  });
});

describe("gridParse: parseEntryTables", () => {
  it("A5 entry table: rows, bad rows, line numbers", () => {
    const text = `const struct RegionMapLocation gRegionMapEntries_Test[] = {\n` +
      `    [MAPSEC_X] = { 7, 5, 1, 1, sMapName_X},\n` +
      `    [MAPSEC_Y] = {3,17,2,1,   sMapName_Y }, // c\n` +
      `    [MAPSEC_NEG] = { -1, 0, 1, 1,\n` +
      `        sMapName_NEG },\n` +
      `    [MAPSEC_Z] = { 1, 2, three, 1, sMapName_Z},\n` +
      `    [MAPSEC_SHORT] = { 1, 2, 3, 4 },\n` +
      `};\n`;
    const table = parseEntryTables(text)[0]!;
    expect(table.name).toBe("gRegionMapEntries_Test");
    expect(table.line).toBe(1);
    expect(table.rows).toEqual([
      { section: "MAPSEC_X", x: 7, y: 5, width: 1, height: 1, nameRef: "sMapName_X", line: 2 },
      { section: "MAPSEC_Y", x: 3, y: 17, width: 2, height: 1, nameRef: "sMapName_Y", line: 3 },
      { section: "MAPSEC_NEG", x: -1, y: 0, width: 1, height: 1, nameRef: "sMapName_NEG", line: 4 },
    ]);
    expect(table.badRows).toHaveLength(2);
    expect(table.badRows.map(b => b.text)).toEqual(
      expect.arrayContaining([expect.stringContaining("MAPSEC_Z"), expect.stringContaining("MAPSEC_SHORT")]),
    );
  });
});

describe("gridParse: isGeneratedHeader / parseOneDimLists", () => {
  it("A6 isGeneratedHeader", () => {
    const gen = `line1\n// DO NOT MODIFY THIS FILE! It is auto-generated\nline3\n`;
    expect(isGeneratedHeader(gen)).toBe(true);
    const late = Array(12).fill("x").join("\n") + "\n// DO NOT MODIFY THIS FILE! It is auto-generated\n";
    expect(isGeneratedHeader(late)).toBe(false);
    expect(isGeneratedHeader("static const int x = 1;\n")).toBe(false);
  });

  it("A7 parseOneDimLists", () => {
    const text = `static const u16 sRegionMapSections_Kanto[] = {1};\n` +
      `static const u8 sOdd[MAP_HEIGHT * MAP_WIDTH] = {1};\n` +
      `static const u8 sRegionMapFlat[MAP_HEIGHT * MAP_WIDTH] = {1};\n` +
      `static const u16 sPokenavCityMaps[NUM_CITY_MAPS] = {1};\n` +
      `static const u16 sGrid[3][4] = {{1}};\n` +
      `const struct RegionMapLocation sRegionMapEntries[] = {};\n`;
    const lists = parseOneDimLists(text);
    expect(lists).toEqual([
      { name: "sRegionMapSections_Kanto", line: 1 },
      { name: "sRegionMapFlat", line: 3 },
    ]);
  });
});

describe("gridParse: review fixes (15-1b)", () => {
  it("A8 block comments: a commented-out grid is absent and a brace inside a comment does not unbalance a grid", () => {
    const text = `/* u16 sOld[1][1] = {{MAPSEC_OLD}}; */\n` +
      `u16 sNew[1][2] = { {/* { */ MAPSEC_A, MAPSEC_B /* } */ } };\n`;
    const decls = parseGridDecls(text);
    expect(decls.map(g => g.name)).toEqual(["sNew"]);
    expect(decls[0]!.error).toBeNull();
    expect(decls[0]!.layers[0]!.rows).toEqual([["MAPSEC_A", "MAPSEC_B"]]);
  });

  it("A9 deeply nested input never throws (braces, parentheses, unary minus)", () => {
    const braces = parseGridDecls("u16 sDeep[1][1] = " + "{".repeat(30000));
    expect(braces).toHaveLength(1);
    expect(braces[0]!.error).not.toBeNull();
    expect(evalIntExpr("(".repeat(30000) + "1" + ")".repeat(30000), new Map())).toBeNull();
    expect(evalIntExpr("-".repeat(30000) + "1", new Map())).toBeNull();
    expect(() => parseDefines("#define X " + "(".repeat(30000))).not.toThrow();
    expect(evalIntExpr("((((1 + 2))))", new Map())).toBe(3);
    expect(evalIntExpr("--4", new Map())).toBe(4);
  });
});

describe("gridParse: mutation survivors (15-1b)", () => {
  const ev = (text: string): number | null => evalIntExpr(text, new Map());

  it("A10 integer expressions: suffixes, C division, precedence, sign, malformed text", () => {
    expect([ev("4u"), ev("0x10UL"), ev("7 / 2"), ev("8 - 2 - 1"), ev("1 + 2 * 3"), ev("-4")]).toEqual([4, 16, 3, 5, 7, -4]);
    expect([ev("1 / 0"), ev("4 4"), ev("(4")]).toEqual([null, null, null]);
  });

  it("A11 line numbers survive a multi-line block comment", () => {
    const text = `/* one\ntwo\nthree */\nu16 sLate[1][1] = {{MAPSEC_A}};\n` +
      `const struct RegionMapLocation gRegionMapEntries[] = {\n    [MAPSEC_A] = { 0, 0, 1, 1, sA},\n};\n`;
    expect(parseGridDecls(text)[0]!.line).toBe(4);
    const table = parseEntryTables(text)[0]!;
    expect([table.line, table.rows[0]!.line]).toEqual([5, 6]);
  });

  it("A12 a 3-D grid that is not square reads [layers][rows][cols]", () => {
    const decl = parseGridDecls(`u8 sWide[1][2][3] = {{{A, B, C}, {D, E, F}}};\n`)[0]!;
    const res = resolveGrid(decl, new Map());
    if (!res.ok) throw new Error(res.message);
    expect([res.grid.rows, res.grid.cols]).toEqual([2, 3]);
  });

  it("A13 a footprint grows left on a later row and up on a later layer", () => {
    const decl = parseGridDecls(
      `u8 sBox[2][2][2] = {\n` +
      `  {{MAPSEC_NONE, MAPSEC_A}, {MAPSEC_A, MAPSEC_B}},\n` +
      `  {{MAPSEC_NONE, MAPSEC_B}, {MAPSEC_NONE, MAPSEC_NONE}},\n};\n`)[0]!;
    const res = resolveGrid(decl, new Map());
    if (!res.ok) throw new Error(res.message);
    expect(gridFootprints(res.grid)).toEqual([
      { section: "MAPSEC_A", x: 0, y: 0, w: 2, h: 2, cells: 2, layers: [0] },
      { section: "MAPSEC_B", x: 1, y: 0, w: 1, h: 2, cells: 2, layers: [0, 1] },
    ]);
  });

  it("A14 a macro call with a comma is one cell; a 2-D RegionMapLocation array is not a grid", () => {
    const decls = parseGridDecls(
      `const struct RegionMapLocation sPairs[1][1] = {{0}};\nu16 sMacro[1][2] = {{SEC(1, 2), MAPSEC_A}};\n`);
    expect(decls.map(g => g.name)).toEqual(["sMacro"]);
    expect(decls[0]!.layers[0]!.rows).toEqual([["SEC(1, 2)", "MAPSEC_A"]]);
  });

  it("A15 the generated marker is matched in any case; a 1-D name containing Section is listed", () => {
    expect(isGeneratedHeader("// do not modify this file\n")).toBe(true);
    expect(parseOneDimLists(`u8 sMySectionList[] = {1};\n`)).toEqual([{ name: "sMySectionList", line: 1 }]);
  });
});

describe("gridParse: designators (15-1c)", () => {
  it("A22 entry rows split by preprocessor lines need no comma; a continued #define is not a row", () => {
    const table = parseEntryTables(
      `const struct RegionMapLocation t[] = {\n#define R(a) \\\n  { 0, 0, 1, 1, a }\n#ifdef X\n  [A] = { 0, 0, 1, 1, sA }\n#else\n  [A] = { 5, 0, 1, 1, sB }\n#endif\n};\n`,
    )[0]!;
    expect(table.badRows).toEqual([]);
    expect(table.rows.map(r => [r.nameRef, r.line])).toEqual([["sA", 5], ["sB", 7]]);
  });

  const resolve = (text: string, defines = "") => resolveGrid(parseGridDecls(text)[0]!, parseDefines(defines));

  it("A20 a row designator that is not its position refuses the grid; a matching one is accepted", () => {
    const swapped = resolve(`u16 sG[2][1] = { [1] = {B}, [0] = {A} };`);
    expect(swapped.ok ? null : swapped.code).toBe("GRID_SHAPE");
    const unknown = resolve(`u16 sG[1][1] = { [ROW] = {A} };`);
    expect(unknown.ok ? null : unknown.code).toBe("GRID_SHAPE");
    const good = resolve(`u16 sG[2][1] = { [0] = {A}, [ROW_B] = {B} };`, "#define ROW_B 1\n");
    if (!good.ok) throw new Error(good.message);
    expect(good.grid.layers[0]!.cells).toEqual([["A"], ["B"]]);
  });

  it("A21 layer designators in a 3-D grid: numbers must match positions, enum names are accepted", () => {
    const swapped = resolve(`u8 sG[2][1][1] = { [1] = {{B}}, [0] = {{A}} };`);
    expect(swapped.ok ? null : swapped.code).toBe("GRID_SHAPE");
    const inner = resolve(`u8 sG[1][2][1] = { [LAYER_MAP] = { [1] = {B}, [0] = {A} } };`);
    expect(inner.ok ? null : inner.code).toBe("GRID_SHAPE");
    for (const bad of [`{ [0 ... 1] = {{A}} }`, `{ [LAYER_MAP] = {{B}}, [LAYER_MAP] = {{A}} }`]) {
      const res = resolve(`u8 sG[LAYER_COUNT][1][1] = ${bad};`);
      expect(res.ok ? null : res.code, bad).toBe("GRID_SHAPE");
    }
    expect(resolve(`u8 sG[2][1][1] = { [0] = {{A}}, [1] = {{B}} };`).ok).toBe(true);
    const unchecked = resolve(`u8 sG[2][1][1] = { [LAYER_MAP] = {{A}}, [LAYER_DUNGEON] = {{B}} };`);
    expect(unchecked.ok ? unchecked.unresolved : null).toEqual(["LAYER_MAP", "LAYER_DUNGEON"]);
  });
});

describe("gridParse: cell designators (15-1c)", () => {
  const code = (text: string) => {
    const res = resolveGrid(parseGridDecls(text)[0]!, parseDefines("#define COL_B 1\n"));
    return res.ok ? "ok" : res.code;
  };

  it("A25 a cell designator that is not its position refuses the grid; a matching one is accepted", () => {
    expect(code(`u16 sG[1][2] = { {[1] = B, [0] = A} };`)).toBe("GRID_SHAPE");
    expect(code(`u8 sG[1][1][2] = { {{[1] = B, [0] = A}} };`)).toBe("GRID_SHAPE");
    expect(code(`u16 sG[1][2] = { {[0] = A, [COL_B] = B} };`)).toBe("ok");
    expect(code(`u8 sG[1][1][2] = { {{[0] = A, [COL_B] = B}} };`)).toBe("ok");
  });
});

describe("gridParse: enum constants (15-1c)", () => {
  it("A24 counts on from explicit values, keeps defines, stops at an unknown value or a preprocessor line", () => {
    const defines = new Map([["KEPT", 9], ["BASE", 4]]);
    addEnumConstants(
      `enum { A, B, C = BASE, D, };\nenum Named { KEPT, E };\nenum { F = OTHER, G };\nenum {\n#ifdef X\n H,\n#endif\n I };\n`,
      defines,
    );
    expect(Object.fromEntries(defines)).toEqual({ KEPT: 9, BASE: 4, A: 0, B: 1, C: 4, D: 5, E: 1 });
  });
});

describe("gridParse: conflicting enums (15-1c)", () => {
  it("A26 a name two enum blocks give different values stays unknown; an agreeing one is kept", () => {
    const defines = new Map<string, number>();
    addEnumConstants(`#ifdef X\nenum { A, B, N };\n#else\nenum { B, A, N };\n#endif\n`, defines);
    expect(Object.fromEntries(defines)).toEqual({ N: 2 });
  });
});

describe("gridParse: entry table bounds (15-1c)", () => {
  it("A23 a nested bracket size and a brace inside a literal do not drop rows", () => {
    const table = parseEntryTables(
      `const struct RegionMapLocation t[sizeof(n) / sizeof(n[0])] = {\n  [A] = { 0, 0, 1, 1, S("}") },\n  { 0, 0, 1, 1, sB },\n};\n`,
    )[0]!;
    expect(table.rows.map(r => r.nameRef)).toEqual([`S("}")`]);
    expect(table.badRows.map(r => r.line)).toEqual([3]);
  });
});
