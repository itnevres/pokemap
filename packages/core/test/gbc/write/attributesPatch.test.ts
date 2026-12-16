import { describe, it, expect } from "vitest";
import {
  AttributesPatchError,
  addGbcConnection,
  addMapAttributes,
  sliceAttributes,
  type NewAttributesEntry,
  type NewConnection,
} from "../../../src/gbc/write/attributesPatch.js";
import { parseMapAttributes } from "../../../src/gbc/load/map.js";

// The real `map_attributes` and `connection` macros: lines 1-97 of
// pokecrystal-PerfPlus data/maps/attributes.asm, copied verbatim. Both macros
// are included whole (their ENDMs too); an unclosed MACRO would swallow every
// block that follows it.
const MACRO_TEXT = String.raw`
MACRO map_attributes
;\1: map name
;\2: map id
;\3: border block
;\4: connections: combo of NORTH, SOUTH, WEST, and/or EAST, or 0 for none
	DEF CURRENT_MAP_WIDTH = \2_WIDTH
	DEF CURRENT_MAP_HEIGHT = \2_HEIGHT
\1_MapAttributes::
	db \3
	db CURRENT_MAP_HEIGHT, CURRENT_MAP_WIDTH
	db BANK(\1_Blocks)
	dw \1_Blocks
	db BANK(\1_MapScripts) ; aka BANK(\1_MapEvents)
	dw \1_MapScripts
	dw \1_MapEvents
	db \4
ENDM

; Connections go in order: north, south, west, east
MACRO connection
;\1: direction
;\2: map name
;\3: map id
;\4: offset of the target map relative to the current map
;    (x offset for east/west, y offset for north/south)

	; LEGACY: Support for old connection macro
	if _NARG == 6
		connection \1, \2, \3, (\4) - (\5)
	else

		; Calculate tile offsets for source (current) and target maps
		DEF _src = 0
		DEF _tgt = (\4) + MAP_CONNECTION_PADDING_WIDTH
		if _tgt < 0
			DEF _src = -_tgt
			DEF _tgt = 0
		endc

		if !STRCMP("\1", "north")
			DEF _blk = \3_WIDTH * (\3_HEIGHT - MAP_CONNECTION_PADDING_WIDTH) + _src
			DEF _map = _tgt
			DEF _win = (\3_WIDTH + MAP_CONNECTION_PADDING_WIDTH * 2) * \3_HEIGHT + 1
			DEF _y = \3_HEIGHT * 2 - 1
			DEF _x = (\4) * -2
			DEF _len = CURRENT_MAP_WIDTH + MAP_CONNECTION_PADDING_WIDTH - (\4)
			if _len > \3_WIDTH
				DEF _len = \3_WIDTH
			endc

		elif !STRCMP("\1", "south")
			DEF _blk = _src
			DEF _map = (CURRENT_MAP_WIDTH + MAP_CONNECTION_PADDING_WIDTH * 2) * (CURRENT_MAP_HEIGHT + MAP_CONNECTION_PADDING_WIDTH) + _tgt
			DEF _win = \3_WIDTH + MAP_CONNECTION_PADDING_WIDTH * 2 + 1
			DEF _y = 0
			DEF _x = (\4) * -2
			DEF _len = CURRENT_MAP_WIDTH + MAP_CONNECTION_PADDING_WIDTH - (\4)
			if _len > \3_WIDTH
				DEF _len = \3_WIDTH
			endc

		elif !STRCMP("\1", "west")
			DEF _blk = (\3_WIDTH * _src) + \3_WIDTH - MAP_CONNECTION_PADDING_WIDTH
			DEF _map = (CURRENT_MAP_WIDTH + MAP_CONNECTION_PADDING_WIDTH * 2) * _tgt
			DEF _win = (\3_WIDTH + MAP_CONNECTION_PADDING_WIDTH * 2) * 2 - MAP_CONNECTION_PADDING_WIDTH * 2
			DEF _y = (\4) * -2
			DEF _x = \3_WIDTH * 2 - 1
			DEF _len = CURRENT_MAP_HEIGHT + MAP_CONNECTION_PADDING_WIDTH - (\4)
			if _len > \3_HEIGHT
				DEF _len = \3_HEIGHT
			endc

		elif !STRCMP("\1", "east")
			DEF _blk = (\3_WIDTH * _src)
			DEF _map = (CURRENT_MAP_WIDTH + MAP_CONNECTION_PADDING_WIDTH * 2) * _tgt + CURRENT_MAP_WIDTH + MAP_CONNECTION_PADDING_WIDTH
			DEF _win = \3_WIDTH + MAP_CONNECTION_PADDING_WIDTH * 2 + 1
			DEF _y = (\4) * -2
			DEF _x = 0
			DEF _len = CURRENT_MAP_HEIGHT + MAP_CONNECTION_PADDING_WIDTH - (\4)
			if _len > \3_HEIGHT
				DEF _len = \3_HEIGHT
			endc

		else
			fail "Invalid direction for 'connection'."
		endc

	map_id \3
	dw \2_Blocks + _blk
	dw wOverworldMapBlocks + _map
	db _len - _src
	db \3_WIDTH
	db _y, _x
	dw wOverworldMapBlocks + _win

	endc
ENDM
`;

const HEAD = MACRO_TEXT + "\n";

// The fixture body: one block per entry, a blank line between blocks, tabs, LF.
const BASE = [
  "\tmap_attributes Alpha, ALPHA, $05, 0",
  "",
  "\tmap_attributes Beta, BETA, $35, NORTH | EAST",
  "\tconnection north, Alpha, ALPHA, 5",
  "\tconnection east, Gamma, GAMMA, -2",
  "",
  "\tmap_attributes Gamma, GAMMA, $05, SOUTH | WEST | EAST ; busy",
  "\tconnection south, Alpha, ALPHA, 0",
  "\tconnection west, Beta, BETA, 2",
  "\tconnection east, Delta, DELTA, 1",
  "",
  "\tmap_attributes Delta, DELTA, $15, WEST",
  "\tconnection west, Gamma, GAMMA, -1",
];
const FIXTURE = HEAD + BASE.join("\n") + "\n";

// A whole file from its body lines (LF endings, final newline). Every expected
// text below is spelled out this way, line by line.
const file = (lines: string[]): string => HEAD + lines.join("\n") + "\n";
const crlf = (s: string): string => s.replace(/\n/g, "\r\n");
const unterminated = (s: string): string => s.slice(0, -1);
const conn = (
  direction: NewConnection["direction"],
  targetName: string,
  targetConst: string,
  offset: number,
): NewConnection => ({ direction, targetName, targetConst, offset });
const entry = (name: string, constName: string, border: number, connections: NewConnection[] = []): NewAttributesEntry =>
  ({ name, constName, border, connections });

function errorOf(fn: () => unknown): AttributesPatchError {
  try {
    fn();
  } catch (e) {
    if (e instanceof AttributesPatchError) return e;
    throw e;
  }
  throw new Error("expected an AttributesPatchError, but nothing was thrown");
}

describe("sliceAttributes", () => {
  it("names the four blocks and keeps both MACRO bodies in head, not as blocks", () => {
    const { head, blocks } = sliceAttributes(FIXTURE);
    expect(blocks.map((b) => b.name)).toEqual(["Alpha", "Beta", "Gamma", "Delta"]);
    expect(head).toBe(HEAD);
    expect(head).toContain("MACRO map_attributes");
    expect(head).toContain("MACRO connection");
  });

  it.each([
    ["LF", FIXTURE],
    ["CRLF", crlf(FIXTURE)],
    ["no final newline", unterminated(FIXTURE)],
  ])("reassembles the %s fixture byte for byte", (_label, text) => {
    const { head, blocks } = sliceAttributes(text);
    expect(head + blocks.map((b) => b.text).join("")).toBe(text);
    expect(blocks.map((b) => b.name)).toEqual(["Alpha", "Beta", "Gamma", "Delta"]);
  });
});

describe("addGbcConnection: adding a direction", () => {
  it("Alpha (flags 0): north becomes the only flag and the connection line follows the map line", () => {
    expect(addGbcConnection(FIXTURE, "Alpha", conn("north", "Zed", "ZED", 4))).toBe(
      file(["\tmap_attributes Alpha, ALPHA, $05, NORTH", "\tconnection north, Zed, ZED, 4", ...BASE.slice(1)]),
    );
  });

  it("Alpha (flags 0): south with offset 0", () => {
    expect(addGbcConnection(FIXTURE, "Alpha", conn("south", "Zed", "ZED", 0))).toBe(
      file(["\tmap_attributes Alpha, ALPHA, $05, SOUTH", "\tconnection south, Zed, ZED, 0", ...BASE.slice(1)]),
    );
  });

  it("Alpha (flags 0): west with a negative offset written as -3", () => {
    expect(addGbcConnection(FIXTURE, "Alpha", conn("west", "Zed", "ZED", -3))).toBe(
      file(["\tmap_attributes Alpha, ALPHA, $05, WEST", "\tconnection west, Zed, ZED, -3", ...BASE.slice(1)]),
    );
  });

  it("Alpha (flags 0): east", () => {
    expect(addGbcConnection(FIXTURE, "Alpha", conn("east", "Zed", "ZED", 2))).toBe(
      file(["\tmap_attributes Alpha, ALPHA, $05, EAST", "\tconnection east, Zed, ZED, 2", ...BASE.slice(1)]),
    );
  });

  it("Beta: south goes after north and before the existing east line; flags in canonical order", () => {
    expect(addGbcConnection(FIXTURE, "Beta", conn("south", "Zed", "ZED", 7))).toBe(
      file([
        ...BASE.slice(0, 2),
        "\tmap_attributes Beta, BETA, $35, NORTH | SOUTH | EAST",
        "\tconnection north, Alpha, ALPHA, 5",
        "\tconnection south, Zed, ZED, 7",
        "\tconnection east, Gamma, GAMMA, -2",
        ...BASE.slice(5),
      ]),
    );
  });

  it("Beta: west goes between north and east", () => {
    expect(addGbcConnection(FIXTURE, "Beta", conn("west", "Zed", "ZED", 1))).toBe(
      file([
        ...BASE.slice(0, 2),
        "\tmap_attributes Beta, BETA, $35, NORTH | WEST | EAST",
        "\tconnection north, Alpha, ALPHA, 5",
        "\tconnection west, Zed, ZED, 1",
        "\tconnection east, Gamma, GAMMA, -2",
        ...BASE.slice(5),
      ]),
    );
  });

  it("Gamma (three connections, ; busy comment): north goes first and the comment survives", () => {
    expect(addGbcConnection(FIXTURE, "Gamma", conn("north", "Zed", "ZED", -4))).toBe(
      file([
        ...BASE.slice(0, 6),
        "\tmap_attributes Gamma, GAMMA, $05, NORTH | SOUTH | WEST | EAST ; busy",
        "\tconnection north, Zed, ZED, -4",
        ...BASE.slice(7),
      ]),
    );
  });

  it("Delta: north goes before the existing west line", () => {
    expect(addGbcConnection(FIXTURE, "Delta", conn("north", "Zed", "ZED", 9))).toBe(
      file([
        ...BASE.slice(0, 11),
        "\tmap_attributes Delta, DELTA, $15, NORTH | WEST",
        "\tconnection north, Zed, ZED, 9",
        "\tconnection west, Gamma, GAMMA, -1",
      ]),
    );
  });

  it("Delta: south goes before the existing west line", () => {
    expect(addGbcConnection(FIXTURE, "Delta", conn("south", "Zed", "ZED", -2))).toBe(
      file([
        ...BASE.slice(0, 11),
        "\tmap_attributes Delta, DELTA, $15, SOUTH | WEST",
        "\tconnection south, Zed, ZED, -2",
        "\tconnection west, Gamma, GAMMA, -1",
      ]),
    );
  });

  it("Delta: east goes after the last connection", () => {
    expect(addGbcConnection(FIXTURE, "Delta", conn("east", "Zed", "ZED", 3))).toBe(
      file([
        ...BASE.slice(0, 11),
        "\tmap_attributes Delta, DELTA, $15, WEST | EAST",
        "\tconnection west, Gamma, GAMMA, -1",
        "\tconnection east, Zed, ZED, 3",
      ]),
    );
  });

  it("CRLF: the new line and the flags line keep CRLF endings", () => {
    expect(addGbcConnection(crlf(FIXTURE), "Alpha", conn("north", "Zed", "ZED", 4))).toBe(
      crlf(file(["\tmap_attributes Alpha, ALPHA, $05, NORTH", "\tconnection north, Zed, ZED, 4", ...BASE.slice(1)])),
    );
  });

  it("no final newline: appending after the last line leaves the file unterminated", () => {
    expect(addGbcConnection(unterminated(FIXTURE), "Delta", conn("east", "Zed", "ZED", 3))).toBe(
      unterminated(
        file([
          ...BASE.slice(0, 11),
          "\tmap_attributes Delta, DELTA, $15, WEST | EAST",
          "\tconnection west, Gamma, GAMMA, -1",
          "\tconnection east, Zed, ZED, 3",
        ]),
      ),
    );
  });

  it("two-step: a connection added then parsed equals the parse of the original plus that connection", () => {
    const after = addGbcConnection(FIXTURE, "Delta", conn("north", "Zed", "ZED", 3));
    const expected = parseMapAttributes(FIXTURE).map((e) =>
      e.name === "Delta"
        ? {
            ...e,
            connectionFlags: "NORTH | WEST",
            connections: [{ direction: "north" as const, targetName: "Zed", targetConst: "ZED", offset: 3 }, ...e.connections],
          }
        : e,
    );
    expect(parseMapAttributes(after)).toEqual(expected);
  });
});

describe("addGbcConnection: refusals", () => {
  it("EDGE_TAKEN when the block already has that direction, naming the map", () => {
    const err = errorOf(() => addGbcConnection(FIXTURE, "Beta", conn("north", "Zed", "ZED", 1)));
    expect(err).toBeInstanceOf(AttributesPatchError);
    expect(err.code).toBe("EDGE_TAKEN");
    expect(err.message).toContain("Beta");
  });

  it("MAP_NOT_FOUND when the neighbour is not a block, naming it", () => {
    const err = errorOf(() => addGbcConnection(FIXTURE, "Nope", conn("north", "Zed", "ZED", 1)));
    expect(err).toBeInstanceOf(AttributesPatchError);
    expect(err.code).toBe("MAP_NOT_FOUND");
    expect(err.message).toContain("Nope");
  });

  it.each([
    ["a 6-argument legacy connection", "connection east, Gamma, GAMMA, -2", "connection east, Gamma, GAMMA, -2, 0, 0", "Beta", "west"],
    ["flags NORTH + SOUTH", "NORTH | EAST", "NORTH + SOUTH", "Beta", "west"],
    ["flags (NORTH)", "NORTH | EAST", "(NORTH)", "Beta", "west"],
    ["flags with an unknown word", "NORTH | EAST", "NORTH | FOO", "Beta", "west"],
    ["flags WEST with an east connection line", "connection west, Gamma, GAMMA, -1", "connection east, Gamma, GAMMA, -1", "Delta", "north"],
  ])("NEIGHBOUR_UNSUPPORTED for %s, naming the map", (_label, from, to, neighbour, direction) => {
    const broken = FIXTURE.replace(from, to);
    expect(broken).not.toBe(FIXTURE);
    const err = errorOf(() =>
      addGbcConnection(broken, neighbour, conn(direction as NewConnection["direction"], "Zed", "ZED", 1)),
    );
    expect(err).toBeInstanceOf(AttributesPatchError);
    expect(err.code).toBe("NEIGHBOUR_UNSUPPORTED");
    expect(err.message).toContain(neighbour);
  });

  it("unsupported is reported before taken: Beta is unsupported and already has north", () => {
    const broken = FIXTURE.replace("NORTH | EAST", "NORTH | FOO | EAST");
    const err = errorOf(() => addGbcConnection(broken, "Beta", conn("north", "Zed", "ZED", 1)));
    expect(err.code).toBe("NEIGHBOUR_UNSUPPORTED");
  });
});

describe("addMapAttributes", () => {
  const zeta = entry("Zeta", "ZETA", 255, []);
  const eta = entry("Eta", "ETA", 1, [conn("south", "Zed", "ZED", 2)]);
  const etaLines = ["", "\tmap_attributes Eta, ETA, $01, SOUTH", "\tconnection south, Zed, ZED, 2"];

  it("after Alpha: flags 0, no connections, border $FF", () => {
    expect(addMapAttributes(FIXTURE, "Alpha", zeta)).toBe(
      file([BASE[0]!, "", "\tmap_attributes Zeta, ZETA, $FF, 0", ...BASE.slice(1)]),
    );
  });

  it("after Beta: out-of-order connections come out canonical, border $0A", () => {
    const epsilon = entry("Epsilon", "EPSILON", 10, [conn("east", "Gamma", "GAMMA", 1), conn("north", "Alpha", "ALPHA", -2)]);
    expect(addMapAttributes(FIXTURE, "Beta", epsilon)).toBe(
      file([
        ...BASE.slice(0, 5),
        "",
        "\tmap_attributes Epsilon, EPSILON, $0A, NORTH | EAST",
        "\tconnection north, Alpha, ALPHA, -2",
        "\tconnection east, Gamma, GAMMA, 1",
        ...BASE.slice(5),
      ]),
    );
  });

  it("after Gamma: the blank separator stays between the new entry and Delta", () => {
    expect(addMapAttributes(FIXTURE, "Gamma", entry("Theta", "THETA", 16, []))).toBe(
      file([...BASE.slice(0, 10), "", "\tmap_attributes Theta, THETA, $10, 0", ...BASE.slice(10)]),
    );
  });

  it("after Delta (last block): appended with a final newline", () => {
    expect(addMapAttributes(FIXTURE, "Delta", eta)).toBe(file([...BASE, ...etaLines]));
  });

  it("null means after the last block: same text as after Delta", () => {
    expect(addMapAttributes(FIXTURE, null, eta)).toBe(addMapAttributes(FIXTURE, "Delta", eta));
    expect(addMapAttributes(FIXTURE, null, eta)).toBe(file([...BASE, ...etaLines]));
  });

  it("no final newline: appending at the end keeps the file unterminated", () => {
    expect(addMapAttributes(unterminated(FIXTURE), null, eta)).toBe(unterminated(file([...BASE, ...etaLines])));
  });

  it("CRLF: the entry uses the anchor's CRLF endings", () => {
    const epsilon = entry("Epsilon", "EPSILON", 10, [conn("east", "Gamma", "GAMMA", 1), conn("north", "Alpha", "ALPHA", -2)]);
    expect(addMapAttributes(crlf(FIXTURE), "Beta", epsilon)).toBe(
      crlf(
        file([
          ...BASE.slice(0, 5),
          "",
          "\tmap_attributes Epsilon, EPSILON, $0A, NORTH | EAST",
          "\tconnection north, Alpha, ALPHA, -2",
          "\tconnection east, Gamma, GAMMA, 1",
          ...BASE.slice(5),
        ]),
      ),
    );
  });

  it("an unsupported block elsewhere in the file is not an error here", () => {
    const broken = FIXTURE.replace("NORTH | EAST", "NORTH + SOUTH");
    expect(addMapAttributes(broken, "Alpha", zeta)).toBe(
      broken.replace(BASE[0]! + "\n", BASE[0]! + "\n\n\tmap_attributes Zeta, ZETA, $FF, 0\n"),
    );
  });

  it("MAP_EXISTS when the new name is already a block", () => {
    const err = errorOf(() => addMapAttributes(FIXTURE, "Alpha", entry("Beta", "BETA", 0, [])));
    expect(err).toBeInstanceOf(AttributesPatchError);
    expect(err.code).toBe("MAP_EXISTS");
  });

  it("MAP_NOT_FOUND when the anchor is not a block", () => {
    const err = errorOf(() => addMapAttributes(FIXTURE, "Nope", eta));
    expect(err).toBeInstanceOf(AttributesPatchError);
    expect(err.code).toBe("MAP_NOT_FOUND");
  });

  it("MAP_NOT_FOUND for a null anchor when the file has no block at all", () => {
    const err = errorOf(() => addMapAttributes(HEAD, null, eta));
    expect(err).toBeInstanceOf(AttributesPatchError);
    expect(err.code).toBe("MAP_NOT_FOUND");
  });

  it("EDGE_TAKEN when the entry repeats a direction", () => {
    const err = errorOf(() =>
      addMapAttributes(FIXTURE, "Alpha", entry("Iota", "IOTA", 0, [conn("north", "Zed", "ZED", 1), conn("north", "Zed", "ZED", 2)])),
    );
    expect(err).toBeInstanceOf(AttributesPatchError);
    expect(err.code).toBe("EDGE_TAKEN");
  });
});

describe("input guards (RangeError, nothing written)", () => {
  const bad: [string, () => unknown][] = [
    ["connection target name with a comma", () => addGbcConnection(FIXTURE, "Alpha", conn("north", "Zed, EVIL", "ZED", 0))],
    ["connection target const with a newline", () => addGbcConnection(FIXTURE, "Alpha", conn("north", "Zed", "ZED\nX", 0))],
    ["empty target name", () => addGbcConnection(FIXTURE, "Alpha", conn("north", "", "ZED", 0))],
    ["fractional offset", () => addGbcConnection(FIXTURE, "Alpha", conn("north", "Zed", "ZED", 1.5))],
    ["NaN offset", () => addGbcConnection(FIXTURE, "Alpha", conn("north", "Zed", "ZED", NaN))],
    ["non-GBC direction", () => addGbcConnection(FIXTURE, "Alpha", conn("up" as never, "Zed", "ZED", 0))],
    ["map name with a semicolon", () => addMapAttributes(FIXTURE, "Alpha", entry("Io;ta", "IOTA", 0))],
    ["map const with a space", () => addMapAttributes(FIXTURE, "Alpha", entry("Iota", "IO TA", 0))],
    ["offset too large to print as an integer", () => addGbcConnection(FIXTURE, "Alpha", conn("north", "Zed", "ZED", 1e21))],
    ["border above 255", () => addMapAttributes(FIXTURE, "Alpha", entry("Iota", "IOTA", 256))],
    ["negative border", () => addMapAttributes(FIXTURE, "Alpha", entry("Iota", "IOTA", -1))],
    ["fractional border", () => addMapAttributes(FIXTURE, "Alpha", entry("Iota", "IOTA", 5.5))],
    ["entry connection with a bad target", () =>
      addMapAttributes(FIXTURE, "Alpha", entry("Iota", "IOTA", 0, [conn("north", "Zed Zed", "ZED", 0)]))],
  ];
  it.each(bad)("%s", (_label, fn) => {
    expect(fn).toThrow(RangeError);
  });

  it("border 255 and 0 are written as $FF and $00", () => {
    expect(addMapAttributes(FIXTURE, "Alpha", entry("Iota", "IOTA", 255))).toContain("map_attributes Iota, IOTA, $FF, 0");
    expect(addMapAttributes(FIXTURE, "Alpha", entry("Iota", "IOTA", 0))).toContain("map_attributes Iota, IOTA, $00, 0");
  });
});

describe("vanilla pret 3-argument map_attributes", () => {
  const P = file([
    "\tmap_attributes Pa, PA, $05",
    "\tconnection north, Alpha, ALPHA, 1",
    "\tconnection east, Beta, BETA, 0",
    "",
    "\tmap_attributes Pb, PB, $07",
  ]);

  it("a block with no connections: the line goes right after map_attributes and nothing else changes", () => {
    expect(addGbcConnection(P, "Pb", conn("south", "Zed", "ZED", 2))).toBe(
      file([
        "\tmap_attributes Pa, PA, $05",
        "\tconnection north, Alpha, ALPHA, 1",
        "\tconnection east, Beta, BETA, 0",
        "",
        "\tmap_attributes Pb, PB, $07",
        "\tconnection south, Zed, ZED, 2",
      ]),
    );
  });

  it("a middle direction goes between the existing lines, with no flags to splice", () => {
    expect(addGbcConnection(P, "Pa", conn("west", "Zed", "ZED", -3))).toBe(
      file([
        "\tmap_attributes Pa, PA, $05",
        "\tconnection north, Alpha, ALPHA, 1",
        "\tconnection west, Zed, ZED, -3",
        "\tconnection east, Beta, BETA, 0",
        "",
        "\tmap_attributes Pb, PB, $07",
      ]),
    );
  });

  it("EDGE_TAKEN for a direction the block already has", () => {
    expect(errorOf(() => addGbcConnection(P, "Pa", conn("east", "Zed", "ZED", 1))).code).toBe("EDGE_TAKEN");
  });

  it("addMapAttributes copies the anchor's 3-argument shape", () => {
    expect(addMapAttributes(P, "Pa", entry("Pc", "PC", 16, [conn("north", "Zed", "ZED", 3)]))).toBe(
      file([
        "\tmap_attributes Pa, PA, $05",
        "\tconnection north, Alpha, ALPHA, 1",
        "\tconnection east, Beta, BETA, 0",
        "",
        "\tmap_attributes Pc, PC, $10",
        "\tconnection north, Zed, ZED, 3",
        "",
        "\tmap_attributes Pb, PB, $07",
      ]),
    );
  });

  it("a map_attributes line with 2 or 5 arguments is NEIGHBOUR_UNSUPPORTED, as neighbour and as anchor", () => {
    for (const bad of ["\tmap_attributes Pa, PA", "\tmap_attributes Pa, PA, $05, NORTH, 0"]) {
      const broken = file([bad, "\tconnection north, Alpha, ALPHA, 1"]);
      expect(errorOf(() => addGbcConnection(broken, "Pa", conn("south", "Zed", "ZED", 1))).code).toBe("NEIGHBOUR_UNSUPPORTED");
      expect(errorOf(() => addMapAttributes(broken, "Pa", entry("Pc", "PC", 1))).code).toBe("NEIGHBOUR_UNSUPPORTED");
    }
  });
});

describe("remaining cells of the add-a-connection grid", () => {
  it("one connection (east) takes west before it", () => {
    const text = file(["\tmap_attributes Eps, EPS, $01, EAST", "\tconnection east, Alpha, ALPHA, 0"]);
    expect(addGbcConnection(text, "Eps", conn("west", "Zed", "ZED", 2))).toBe(
      file([
        "\tmap_attributes Eps, EPS, $01, WEST | EAST",
        "\tconnection west, Zed, ZED, 2",
        "\tconnection east, Alpha, ALPHA, 0",
      ]),
    );
  });

  const tri = (flags: string, dirs: string[]): string =>
    file([`\tmap_attributes Tri, TRI, $02, ${flags}`, ...dirs.map((d) => `\tconnection ${d}, Alpha, ALPHA, 0`)]);

  it("three connections missing south: south goes in the middle", () => {
    expect(addGbcConnection(tri("NORTH | WEST | EAST", ["north", "west", "east"]), "Tri", conn("south", "Zed", "ZED", 4))).toBe(
      file([
        "\tmap_attributes Tri, TRI, $02, NORTH | SOUTH | WEST | EAST",
        "\tconnection north, Alpha, ALPHA, 0",
        "\tconnection south, Zed, ZED, 4",
        "\tconnection west, Alpha, ALPHA, 0",
        "\tconnection east, Alpha, ALPHA, 0",
      ]),
    );
  });

  it("three connections missing west: west goes before east", () => {
    expect(addGbcConnection(tri("NORTH | SOUTH | EAST", ["north", "south", "east"]), "Tri", conn("west", "Zed", "ZED", -1))).toBe(
      file([
        "\tmap_attributes Tri, TRI, $02, NORTH | SOUTH | WEST | EAST",
        "\tconnection north, Alpha, ALPHA, 0",
        "\tconnection south, Alpha, ALPHA, 0",
        "\tconnection west, Zed, ZED, -1",
        "\tconnection east, Alpha, ALPHA, 0",
      ]),
    );
  });

  it("three connections missing east: east is appended after the last line", () => {
    expect(addGbcConnection(tri("NORTH | SOUTH | WEST", ["north", "south", "west"]), "Tri", conn("east", "Zed", "ZED", 6))).toBe(
      file([
        "\tmap_attributes Tri, TRI, $02, NORTH | SOUTH | WEST | EAST",
        "\tconnection north, Alpha, ALPHA, 0",
        "\tconnection south, Alpha, ALPHA, 0",
        "\tconnection west, Alpha, ALPHA, 0",
        "\tconnection east, Zed, ZED, 6",
      ]),
    );
  });
});

describe("source spelling the loader tolerates", () => {
  const mixed = file([
    "\tmap_attributes Beta, BETA, $35, NORTH | EAST",
    "\tconnection North, Alpha, ALPHA, 5",
    "\tconnection East, Gamma, GAMMA, -2",
  ]);

  it("a capitalised existing direction still counts as taken", () => {
    expect(errorOf(() => addGbcConnection(mixed, "Beta", conn("north", "Zed", "ZED", 1))).code).toBe("EDGE_TAKEN");
  });

  it("a capitalised later direction still sorts after the new one", () => {
    expect(addGbcConnection(mixed, "Beta", conn("south", "Zed", "ZED", 1))).toBe(
      file([
        "\tmap_attributes Beta, BETA, $35, NORTH | SOUTH | EAST",
        "\tconnection North, Alpha, ALPHA, 5",
        "\tconnection south, Zed, ZED, 1",
        "\tconnection East, Gamma, GAMMA, -2",
      ]),
    );
  });

  it("a lone trailing CR at end of file is kept when inserting after the last line", () => {
    const text = HEAD + "\tmap_attributes Delta, DELTA, $15, WEST\r\n\tconnection west, Gamma, GAMMA, -1\r";
    expect(addGbcConnection(text, "Delta", conn("east", "Zed", "ZED", 1))).toBe(
      HEAD +
        "\tmap_attributes Delta, DELTA, $15, WEST | EAST\r\n\tconnection west, Gamma, GAMMA, -1\r\n\tconnection east, Zed, ZED, 1\r",
    );
  });

  it("MAP_EXISTS when the new const is already used by a block", () => {
    const err = errorOf(() => addMapAttributes(FIXTURE, "Alpha", entry("Iota", "BETA", 0)));
    expect(err.code).toBe("MAP_EXISTS");
    expect(err.message).toContain("BETA");
  });

  it("an unrecognised anchor is NEIGHBOUR_UNSUPPORTED for addMapAttributes too", () => {
    const broken = FIXTURE.replace("NORTH | EAST", "NORTH + SOUTH");
    expect(errorOf(() => addMapAttributes(broken, "Beta", entry("Iota", "IOTA", 0))).code).toBe("NEIGHBOUR_UNSUPPORTED");
  });
});
