import { describe, it, expect } from "vitest";
import {
  readGbaOpponents,
  readGbaTrainerRows,
  readGbaParties,
} from "../../src/trainers/gbaTrainers.js";
import type { Span } from "../../src/trainers/gbaTrainers.js";

/** The element at `i`, which the test requires to exist. */
function at<T>(a: readonly T[], i: number): T {
  const v = a[i];
  if (v === undefined) throw new Error("no item " + i);
  return v;
}

const slice = (text: string, s: Span) => text.slice(s.start, s.end);

/** Rebuilds a file from its spans plus the gaps between them. Must equal the input. */
function rebuild(text: string, spans: Span[], ending: RegExp): string {
  let out = "";
  let cursor = 0;
  for (const [i, s] of spans.entries()) {
    expect(s.start).toBeGreaterThanOrEqual(cursor);
    if (i > 0) expect(s.start).toBeGreaterThan(at(spans, i - 1).start);
    expect(s.end).toBeGreaterThan(s.start);
    expect(s.end).toBeLessThanOrEqual(text.length);
    expect(slice(text, s)).toMatch(ending);
    out += text.slice(cursor, s.start) + text.slice(s.start, s.end);
    cursor = s.end;
  }
  return out + text.slice(cursor);
}

// ---------------------------------------------------------------- opponents

const L_NONE = "#define TRAINER_NONE                          0";
const L_BROCK = "#define TRAINER_BROCK_1                      1";
const L_MISTY = "#define TRAINER_MISTY_1                          2";
const L_RIVAL = "#define TRAINER_RIVAL_1                    3";
const L_TC = "#define TRAINERS_COUNT                      1396";
const L_MTC = "#define MAX_TRAINERS_COUNT                  1408";

const OPP = [
  "#ifndef GUARD_CONSTANTS_OPPONENTS_H",
  "#define GUARD_CONSTANTS_OPPONENTS_H",
  "",
  L_NONE,
  "",
  "// Gym leaders",
  L_BROCK,
  L_MISTY,
  "",
  "/* Rivals */",
  L_RIVAL,
  "",
  L_TC,
  L_MTC,
  "",
  "#endif  // GUARD_CONSTANTS_OPPONENTS_H",
].join("\n") + "\n";

describe("readGbaOpponents", () => {
  it("reads defines across comment blocks and extra whitespace, excluding the count defines", () => {
    const r = readGbaOpponents(OPP);
    expect(r.trainers.map((t) => t.name)).toEqual([
      "TRAINER_NONE",
      "TRAINER_BROCK_1",
      "TRAINER_MISTY_1",
      "TRAINER_RIVAL_1",
    ]);
    expect(r.trainers.map((t) => t.id)).toEqual([0, 1, 2, 3]);
    expect(r.trainersCount?.value).toBe(1396);
    expect(r.maxTrainersCount?.value).toBe(1408);
    expect(r.opaque).toEqual([]);
  });

  it("slices span to the whole define line and valueSpan to the digits", () => {
    const r = readGbaOpponents(OPP);
    expect(slice(OPP, at(r.trainers, 2).span)).toBe(L_MISTY);
    expect(slice(OPP, at(r.trainers, 2).valueSpan)).toBe("2");
    expect(slice(OPP, r.trainersCount!.span)).toBe(L_TC);
    expect(slice(OPP, r.trainersCount!.valueSpan)).toBe("1396");
    expect(slice(OPP, r.maxTrainersCount!.span)).toBe(L_MTC);
    expect(slice(OPP, r.maxTrainersCount!.valueSpan)).toBe("1408");
  });

  it("gives TRAINER_NONE id 0", () => {
    const r = readGbaOpponents(OPP);
    expect(at(r.trainers, 0).name).toBe("TRAINER_NONE");
    expect(at(r.trainers, 0).id).toBe(0);
  });

  it("puts hex, expression and alias TRAINER_* defines into opaque with a reason", () => {
    const text = [
      "#define TRAINER_HEX_ONE 0x10",
      "#define TRAINER_EXPR_ONE (TRAINER_NONE + 2)",
      "#define TRAINER_ALIAS_ONE TRAINER_NONE",
      "#define TRAINER_OK_ONE 5",
    ].join("\n") + "\n";
    const r = readGbaOpponents(text);
    expect(r.trainers.map((t) => t.name)).toEqual(["TRAINER_OK_ONE"]);
    expect(at(r.trainers, 0).id).toBe(5);
    expect(r.opaque.map((o) => o.name)).toEqual([
      "TRAINER_HEX_ONE",
      "TRAINER_EXPR_ONE",
      "TRAINER_ALIAS_ONE",
    ]);
    for (const o of r.opaque) expect(o.reason.length).toBeGreaterThan(0);
  });

  it("returns trainersCount null when TRAINERS_COUNT is absent", () => {
    const text = [
      "#define TRAINER_NONE 0",
      "#define TRAINER_A_1 1",
      "#define MAX_TRAINERS_COUNT 1408",
      "",
    ].join("\n");
    const r = readGbaOpponents(text);
    expect(r.trainersCount).toBeNull();
    expect(r.maxTrainersCount?.value).toBe(1408);
    expect(r.trainers.map((t) => t.name)).toEqual(["TRAINER_NONE", "TRAINER_A_1"]);
  });

  it("gives the same spans for CRLF text, with no \\r inside a span", () => {
    const crlf = OPP.replace(/\n/g, "\r\n");
    const r = readGbaOpponents(crlf);
    expect(r.trainers.map((t) => t.id)).toEqual([0, 1, 2, 3]);
    expect(slice(crlf, at(r.trainers, 2).span)).toBe(L_MISTY);
    expect(slice(crlf, at(r.trainers, 2).valueSpan)).toBe("2");
    expect(slice(crlf, r.trainersCount!.span)).toBe(L_TC);
  });
});

// -------------------------------------------------------------------- rows

const HEADER = "const struct Trainer gTrainers[] = {\n";
const FOOTER = "};\n";
const wrap = (...blocks: string[]) => HEADER + blocks.join("") + FOOTER;
/** Indents a row: lines[0] has no indent, the rest are written with their own indent. */
const block = (lines: string[]) => "    " + lines.join("\n") + "\n";

/** Field lines (index: 0 class, 1 music, 2 pic, 3 name, 4 items, 5 double, 6 aiFlags, 7 party). */
const FIELDS = (party: string, name = "SAWYER") => [
  "        .trainerClass = TRAINER_CLASS_HIKER,",
  "        .encounterMusic_gender = TRAINER_ENCOUNTER_MUSIC_HG_SUSPICIOUS_2,",
  "        .trainerPic = TRAINER_PIC_HIKER,",
  `        .trainerName = _("${name}"),`,
  "        .items = {},",
  "        .doubleBattle = FALSE,",
  "        .aiFlags = AI_SCRIPT_CHECK_BAD_MOVE | AI_SCRIPT_TRY_TO_FAINT | AI_SCRIPT_CHECK_VIABILITY,",
  `        .party = ${party},`,
];
const ROW = (constant: string, fields: string[]) => [`[${constant}] = {`, ...fields, "    },"];
const replaceAt = (lines: string[], i: number, line: string) =>
  lines.map((l, j) => (j === i ? line : l));
const dropAt = (lines: string[], i: number) => lines.filter((_l, j) => j !== i);
const swapAt = (lines: string[], i: number, j: number) =>
  lines.map((l, k) => (k === i ? at(lines, j) : k === j ? at(lines, i) : l));

const SAWYER_ROW = [
  "[TRAINER_SAWYER_1] =",
  "    {",
  "        .trainerClass = TRAINER_CLASS_HIKER,",
  "        .encounterMusic_gender = TRAINER_ENCOUNTER_MUSIC_HG_SUSPICIOUS_2,",
  "        .trainerPic = TRAINER_PIC_HIKER,",
  '        .trainerName = _("SAWYER"),',
  "        .items = {},",
  "        .doubleBattle = FALSE,",
  "        .aiFlags = AI_SCRIPT_CHECK_BAD_MOVE | AI_SCRIPT_TRY_TO_FAINT | AI_SCRIPT_CHECK_VIABILITY,",
  "        .party = NO_ITEM_DEFAULT_MOVES(sParty_Sawyer1),",
  "    },",
];

const TOWER_ROW = [
  "[TRAINER_TOWER_KO_8_1] = {",
  "        .trainerClass = TRAINER_CLASS_PKMN_RANGER,",
  "        .encounterMusic_gender = TRAINER_ENCOUNTER_MUSIC_FEMALE,",
  "        .trainerPic = TRAINER_PIC_POKEMON_RANGER_F,",
  '        .trainerName = _("CHELSEA"),',
  "        .items = {},",
  "        .doubleBattle = FALSE,",
  "        .aiFlags = AI_SCRIPT_CHECK_BAD_MOVE | AI_SCRIPT_TRY_TO_FAINT | AI_SCRIPT_CHECK_VIABILITY,",
  "        .party = ITEM_CUSTOM_MOVES(sParty_TowerKnockout8_1),",
  "    },",
];

const NONE_ROW = [
  "[TRAINER_NONE] =",
  "    {",
  "        .partyFlags = 0,",
  "        .trainerClass = TRAINER_CLASS_PKMN_TRAINER_1,",
  "        .encounterMusic_gender = TRAINER_ENCOUNTER_MUSIC_HG_BOY_1,",
  "        .trainerPic = TRAINER_PIC_HIKER,",
  '        .trainerName = _(""),',
  "        .items = {},",
  "        .doubleBattle = FALSE,",
  "        .aiFlags = 0,",
  "        .partySize = 0,",
  "        .party = {.NoItemDefaultMoves = NULL},",
  "    },",
];

const GOOD1 = block(ROW("TRAINER_GOOD_1", FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_G1)")));
const GOOD2 = block(ROW("TRAINER_GOOD_2", FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_G2)")));

/** Asserts that a broken row in the middle becomes opaque and both good neighbours still parse. */
function expectOpaqueMiddle(badFields: string[]) {
  const text = wrap(GOOD1, block(ROW("TRAINER_BAD_1", badFields)), GOOD2);
  const rows = readGbaTrainerRows(text).rows;
  expect(rows.map((r) => r.constant)).toEqual(["TRAINER_GOOD_1", "TRAINER_BAD_1", "TRAINER_GOOD_2"]);
  expect(at(rows, 0).fields?.partyArg).toBe("sParty_G1");
  expect(at(rows, 1).fields).toBeNull();
  expect(at(rows, 1).opaque?.length ?? 0).toBeGreaterThan(0);
  expect(at(rows, 2).fields?.partyArg).toBe("sParty_G2");
}

describe("readGbaTrainerRows", () => {
  it("parses a two-line layout row with every field and exact spans", () => {
    const text = wrap(block(SAWYER_ROW));
    const { rows } = readGbaTrainerRows(text);
    expect(rows).toHaveLength(1);
    const row = at(rows, 0);
    expect(row.constant).toBe("TRAINER_SAWYER_1");
    expect(row.braceOnNextLine).toBe(true);
    expect(row.opaque).toBeNull();
    const f = row.fields!;
    expect(f.trainerClass).toBe("TRAINER_CLASS_HIKER");
    expect(f.encounterMusicGender).toBe("TRAINER_ENCOUNTER_MUSIC_HG_SUSPICIOUS_2");
    expect(f.trainerPic).toBe("TRAINER_PIC_HIKER");
    expect(f.trainerName).toBe("SAWYER");
    expect(f.items).toBe("{}");
    expect(f.doubleBattle).toBe("FALSE");
    expect(f.aiFlags).toBe("AI_SCRIPT_CHECK_BAD_MOVE | AI_SCRIPT_TRY_TO_FAINT | AI_SCRIPT_CHECK_VIABILITY");
    expect(f.partyMacro).toBe("NO_ITEM_DEFAULT_MOVES");
    expect(f.partyArg).toBe("sParty_Sawyer1");
    expect(slice(text, row.span)).toBe(SAWYER_ROW.join("\n"));
    expect(slice(text, f.trainerNameSpan)).toBe("SAWYER");
    expect(slice(text, f.partyArgSpan)).toBe("sParty_Sawyer1");
  });

  it("parses a one-line layout row ([TRAINER_X] = {)", () => {
    const text = wrap(block(TOWER_ROW));
    const { rows } = readGbaTrainerRows(text);
    expect(rows).toHaveLength(1);
    const row = at(rows, 0);
    expect(row.constant).toBe("TRAINER_TOWER_KO_8_1");
    expect(row.braceOnNextLine).toBe(false);
    expect(row.opaque).toBeNull();
    const f = row.fields!;
    expect(f.trainerClass).toBe("TRAINER_CLASS_PKMN_RANGER");
    expect(f.encounterMusicGender).toBe("TRAINER_ENCOUNTER_MUSIC_FEMALE");
    expect(f.trainerPic).toBe("TRAINER_PIC_POKEMON_RANGER_F");
    expect(f.trainerName).toBe("CHELSEA");
    expect(f.partyMacro).toBe("ITEM_CUSTOM_MOVES");
    expect(f.partyArg).toBe("sParty_TowerKnockout8_1");
    expect(slice(text, row.span)).toBe(TOWER_ROW.join("\n"));
  });

  it("returns TRAINER_NONE as an opaque row that names the empty trainer", () => {
    const text = wrap(block(NONE_ROW));
    const { rows } = readGbaTrainerRows(text);
    expect(rows).toHaveLength(1);
    expect(at(rows, 0).constant).toBe("TRAINER_NONE");
    expect(at(rows, 0).fields).toBeNull();
    expect(at(rows, 0).opaque).not.toBeNull();
    expect(at(rows, 0).opaque!).toMatch(/empty trainer/i);
  });

  it("parses each of the four party macros", () => {
    const text = wrap(
      block(ROW("TRAINER_M_1", FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_A)"))),
      block(ROW("TRAINER_M_2", FIELDS("NO_ITEM_CUSTOM_MOVES(sParty_B)"))),
      block(ROW("TRAINER_M_3", FIELDS("ITEM_DEFAULT_MOVES(sParty_C)"))),
      block(ROW("TRAINER_M_4", FIELDS("ITEM_CUSTOM_MOVES(sParty_D)"))),
    );
    const { rows } = readGbaTrainerRows(text);
    expect(rows.map((r) => r.fields?.partyMacro)).toEqual([
      "NO_ITEM_DEFAULT_MOVES",
      "NO_ITEM_CUSTOM_MOVES",
      "ITEM_DEFAULT_MOVES",
      "ITEM_CUSTOM_MOVES",
    ]);
    expect(rows.map((r) => r.fields?.partyArg)).toEqual(["sParty_A", "sParty_B", "sParty_C", "sParty_D"]);
    expect(rows.every((r) => r.opaque === null)).toBe(true);
  });

  it("makes a row with an unknown party macro opaque, neighbours unaffected", () => {
    expectOpaqueMiddle(FIELDS("WEIRD_MACRO(sParty_X)"));
  });

  it("makes a row with a field expression opaque, neighbours unaffected", () => {
    expectOpaqueMiddle(replaceAt(FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_X)"), 2, "        .trainerPic = TRAINER_PIC_A + 1,"));
  });

  it("makes a row with fields in a different order opaque, neighbours unaffected", () => {
    expectOpaqueMiddle(swapAt(FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_X)"), 0, 1));
  });

  it("makes a row with a missing field opaque, neighbours unaffected", () => {
    expectOpaqueMiddle(dropAt(FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_X)"), 4));
  });

  it("does not end a row early on a '}' or '};' inside a string literal", () => {
    const fields = replaceAt(FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_B1)"), 3, '        .trainerName = _("A}B"),');
    const rowLines = ROW("TRAINER_BRACE_1", fields);
    const text = wrap(block(rowLines), GOOD2);
    const rows = readGbaTrainerRows(text).rows;
    expect(rows.map((r) => r.constant)).toEqual(["TRAINER_BRACE_1", "TRAINER_GOOD_2"]);
    expect(at(rows, 0).fields?.trainerName).toBe("A}B");
    expect(slice(text, at(rows, 0).span)).toBe(rowLines.join("\n"));
    expect(at(rows, 1).fields?.partyArg).toBe("sParty_G2");
  });

  it("does not end a row early on '};' inside a // comment", () => {
    const fields = FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_C1)");
    fields.splice(5, 0, "        // };");
    const rowLines = ROW("TRAINER_LINE_COMMENT_1", fields);
    const text = wrap(block(rowLines), GOOD2);
    const rows = readGbaTrainerRows(text).rows;
    expect(rows.map((r) => r.constant)).toEqual(["TRAINER_LINE_COMMENT_1", "TRAINER_GOOD_2"]);
    expect(at(rows, 0).fields?.aiFlags).toBe("AI_SCRIPT_CHECK_BAD_MOVE | AI_SCRIPT_TRY_TO_FAINT | AI_SCRIPT_CHECK_VIABILITY");
    expect(slice(text, at(rows, 0).span)).toBe(rowLines.join("\n"));
    expect(at(rows, 1).fields?.partyArg).toBe("sParty_G2");
  });

  it("does not end a row early on a '} ' inside a /* */ comment", () => {
    const fields = FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_D1)");
    fields.splice(5, 0, "        /* } */");
    const rowLines = ROW("TRAINER_BLOCK_COMMENT_1", fields);
    const text = wrap(block(rowLines), GOOD2);
    const rows = readGbaTrainerRows(text).rows;
    expect(rows.map((r) => r.constant)).toEqual(["TRAINER_BLOCK_COMMENT_1", "TRAINER_GOOD_2"]);
    expect(at(rows, 0).fields?.doubleBattle).toBe("FALSE");
    expect(slice(text, at(rows, 0).span)).toBe(rowLines.join("\n"));
    expect(at(rows, 1).fields?.partyArg).toBe("sParty_G2");
  });

  it("counts one row per [TRAINER_X] designator, skips #if/#endif lines, and finds the closing brace", () => {
    const text = wrap(
      block(ROW("TRAINER_A_1", FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_A1)"))),
      "#if DEBUG_TRAINERS\n",
      block(ROW("TRAINER_B_1", FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_B1)"))),
      "#endif\n",
      block(ROW("TRAINER_C_1", FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_C1)"))),
    );
    const res = readGbaTrainerRows(text);
    expect(res.rows.map((r) => r.constant)).toEqual(["TRAINER_A_1", "TRAINER_B_1", "TRAINER_C_1"]);
    expect(res.rows.every((r) => r.fields !== null)).toBe(true);
    const off = res.arrayCloseOffset!;
    expect(text[off]).toBe("}");
    expect(text[off + 1]).toBe(";");
    expect(text.slice(off - 1, off + 2)).toBe("\n};");
  });

  it("rebuilding from row spans and the gaps between them reproduces the input exactly", () => {
    const text = wrap(
      block(SAWYER_ROW),
      "    // }; a note between rows\n",
      "#if DEBUG_TRAINERS\n",
      block(TOWER_ROW),
      "#endif\n",
    );
    const { rows } = readGbaTrainerRows(text);
    expect(rows).toHaveLength(2);
    expect(rebuild(text, rows.map((r) => r.span), /},?$/)).toBe(text);
  });
});

// ----------------------------------------------------------------- parties

const PARTY_1 = [
  "static const struct TrainerMonNoItemDefaultMoves sParty_Sawyer1[] = {",
  "    {",
  "    .iv = 0,",
  "    .lvl = 21,",
  "    .species = SPECIES_GEODUDE,",
  "    }",
  "};",
].join("\n") + "\n";

/** Builds a four-space-style party from member field lines (no indent on the fields). */
const party = (name: string, struct: string, memberFields: string[]) =>
  [
    `static const struct ${struct} ${name}[] = {`,
    "    {",
    ...memberFields.map((l) => "    " + l),
    "    }",
    "};",
  ].join("\n") + "\n";

const GOOD_P1 = party("sParty_G1", "TrainerMonNoItemDefaultMoves", [".iv = 0,", ".lvl = 5,", ".species = SPECIES_RATTATA,"]);
const GOOD_P2 = party("sParty_G2", "TrainerMonNoItemDefaultMoves", [".iv = 0,", ".lvl = 6,", ".species = SPECIES_PIDGEY,"]);

/** Asserts a broken party in the middle is opaque with no members, and both neighbours parse. */
function expectOpaqueParty(struct: string, memberFields: string[], expectedKind: string | null) {
  const text = GOOD_P1 + party("sParty_BAD", struct, memberFields) + GOOD_P2;
  const { parties } = readGbaParties(text);
  expect(parties.map((p) => p.name)).toEqual(["sParty_G1", "sParty_BAD", "sParty_G2"]);
  expect(at(parties, 0).opaque).toBeNull();
  expect(at(parties, 0).members).toHaveLength(1);
  expect(at(parties, 1).kind).toBe(expectedKind);
  expect(at(parties, 1).opaque?.length ?? 0).toBeGreaterThan(0);
  expect(at(parties, 1).members).toEqual([]);
  expect(at(parties, 2).opaque).toBeNull();
  expect(at(parties, 2).members.map((m) => m.species)).toEqual(["SPECIES_PIDGEY"]);
}

describe("readGbaParties", () => {
  it("parses a one-member NoItemDefaultMoves party (four-space style) with exact spans", () => {
    const { parties } = readGbaParties(PARTY_1);
    expect(parties).toHaveLength(1);
    const p = at(parties, 0);
    expect(p.name).toBe("sParty_Sawyer1");
    expect(p.structName).toBe("TrainerMonNoItemDefaultMoves");
    expect(p.kind).toBe("NO_ITEM_DEFAULT_MOVES");
    expect(p.opaque).toBeNull();
    expect(p.members).toHaveLength(1);
    const m = at(p.members, 0);
    expect(m.iv).toBe(0);
    expect(m.lvl).toBe(21);
    expect(m.species).toBe("SPECIES_GEODUDE");
    expect(m.heldItem).toBeNull();
    expect(m.moves).toBeNull();
    expect(slice(PARTY_1, p.span)).toBe(PARTY_1.trimEnd());
    expect(slice(PARTY_1, m.span)).toBe("{\n    .iv = 0,\n    .lvl = 21,\n    .species = SPECIES_GEODUDE,\n    }");
  });

  it("parses one array per kind with the right optional fields", () => {
    const text = [
      "static const struct TrainerMonItemDefaultMoves sParty_IDef[] = {",
      "    {",
      "    .iv = 0,",
      "    .lvl = 30,",
      "    .species = SPECIES_CUBONE,",
      "    .heldItem = ITEM_SITRUS_BERRY,",
      "    }",
      "};",
      "static const struct TrainerMonNoItemCustomMoves sParty_NCust[] = {",
      "    {",
      "    .iv = 0,",
      "    .lvl = 40,",
      "    .species = SPECIES_MACHOP,",
      "    .moves = {MOVE_KARATE_CHOP, MOVE_LOW_KICK, MOVE_FOCUS_ENERGY, MOVE_SUBMISSION},",
      "    }",
      "};",
      "static const struct TrainerMonItemCustomMoves sParty_TowerKnockout8_3[] = {",
      "    {",
      "        .iv = 0,",
      "        .lvl = 57,",
      "        .species = SPECIES_KINGDRA,",
      "        .heldItem = ITEM_SALAC_BERRY,",
      "        .moves = {MOVE_TWISTER, MOVE_OCTAZOOKA, MOVE_AURORA_BEAM, MOVE_RETURN},",
      "    },",
      "};",
    ].join("\n") + "\n";
    const { parties } = readGbaParties(text);
    expect(parties.map((p) => p.kind)).toEqual([
      "ITEM_DEFAULT_MOVES",
      "NO_ITEM_CUSTOM_MOVES",
      "ITEM_CUSTOM_MOVES",
    ]);
    expect(parties.every((p) => p.opaque === null)).toBe(true);

    const idef = at(at(parties, 0).members, 0);
    expect(idef).toMatchObject({ iv: 0, lvl: 30, species: "SPECIES_CUBONE", heldItem: "ITEM_SITRUS_BERRY", moves: null });

    const ncust = at(at(parties, 1).members, 0);
    expect(ncust).toMatchObject({ iv: 0, lvl: 40, species: "SPECIES_MACHOP", heldItem: null });
    expect(ncust.moves).toEqual(["MOVE_KARATE_CHOP", "MOVE_LOW_KICK", "MOVE_FOCUS_ENERGY", "MOVE_SUBMISSION"]);

    const icust = at(at(parties, 2).members, 0);
    expect(icust).toMatchObject({ iv: 0, lvl: 57, species: "SPECIES_KINGDRA", heldItem: "ITEM_SALAC_BERRY" });
    expect(icust.moves).toEqual(["MOVE_TWISTER", "MOVE_OCTAZOOKA", "MOVE_AURORA_BEAM", "MOVE_RETURN"]);
  });

  it("keeps member order in a multi-member array; member and party spans slice correctly", () => {
    const text = [
      "static const struct TrainerMonNoItemDefaultMoves sParty_Multi[] = {",
      "    {",
      "    .iv = 1,",
      "    .lvl = 10,",
      "    .species = SPECIES_PIDGEY,",
      "    },",
      "    {",
      "    .iv = 2,",
      "    .lvl = 11,",
      "    .species = SPECIES_RATTATA,",
      "    },",
      "    {",
      "    .iv = 3,",
      "    .lvl = 12,",
      "    .species = SPECIES_ZUBAT,",
      "    }",
      "};",
    ].join("\n") + "\n";
    const { parties } = readGbaParties(text);
    expect(parties).toHaveLength(1);
    const p = at(parties, 0);
    expect(p.members.map((m) => m.species)).toEqual(["SPECIES_PIDGEY", "SPECIES_RATTATA", "SPECIES_ZUBAT"]);
    expect(p.members.map((m) => m.iv)).toEqual([1, 2, 3]);
    for (const m of p.members) {
      const s = slice(text, m.span);
      expect(s.startsWith("{")).toBe(true);
      expect(s.endsWith("}")).toBe(true);
    }
    const ps = slice(text, p.span);
    expect(ps.startsWith("static")).toBe(true);
    expect(ps.endsWith("};")).toBe(true);
  });

  it("makes a party with an unknown member field opaque, neighbours unaffected", () => {
    expectOpaqueParty(
      "TrainerMonNoItemDefaultMoves",
      [".iv = 0,", ".lvl = 5,", ".species = SPECIES_RATTATA,", '.nickname = "X",'],
      "NO_ITEM_DEFAULT_MOVES",
    );
  });

  it("makes a NoItem* party with a .heldItem opaque, neighbours unaffected", () => {
    expectOpaqueParty(
      "TrainerMonNoItemDefaultMoves",
      [".iv = 0,", ".lvl = 5,", ".species = SPECIES_RATTATA,", ".heldItem = ITEM_SITRUS_BERRY,"],
      "NO_ITEM_DEFAULT_MOVES",
    );
  });

  it("makes an *DefaultMoves party with a .moves opaque, neighbours unaffected", () => {
    expectOpaqueParty(
      "TrainerMonItemDefaultMoves",
      [".iv = 0,", ".lvl = 5,", ".species = SPECIES_RATTATA,", ".heldItem = ITEM_SITRUS_BERRY,", ".moves = {MOVE_TACKLE},"],
      "ITEM_DEFAULT_MOVES",
    );
  });

  it("makes a party with an unknown struct name opaque with kind null, neighbours unaffected", () => {
    expectOpaqueParty(
      "TrainerMonWeird",
      [".iv = 0,", ".lvl = 5,", ".species = SPECIES_RATTATA,"],
      null,
    );
  });

  it("does not end an array early on braces or '};' inside a // comment between members", () => {
    const text = [
      "static const struct TrainerMonNoItemDefaultMoves sParty_Comment[] = {",
      "    {",
      "    .iv = 0,",
      "    .lvl = 5,",
      "    .species = SPECIES_RATTATA,",
      "    },",
      "    // }; end of first member };",
      "    {",
      "    .iv = 0,",
      "    .lvl = 6,",
      "    .species = SPECIES_PIDGEY,",
      "    }",
      "};",
    ].join("\n") + "\n";
    const { parties } = readGbaParties(text);
    expect(parties).toHaveLength(1);
    expect(at(parties, 0).opaque).toBeNull();
    expect(at(parties, 0).members.map((m) => m.species)).toEqual(["SPECIES_RATTATA", "SPECIES_PIDGEY"]);
    expect(slice(text, at(parties, 0).span).endsWith("};")).toBe(true);
  });
});

// ------------------------------------------------------------ re-slicing ---

describe("lossless spans", () => {
  it("rebuilding the party text from party spans and gaps reproduces the input exactly", () => {
    const text = "#include \"constants/trainers.h\"\n\n" + PARTY_1 + "\n" + GOOD_P1;
    const { parties } = readGbaParties(text);
    expect(parties).toHaveLength(2);
    expect(rebuild(text, parties.map((p) => p.span), /;$/)).toBe(text);
  });
});

describe("review regressions", () => {
  it("returns the exact whole opponent define span without its line terminator", () => {
    const text = "// opponents\n#define TRAINER_A 1\n#define TRAINERS_COUNT 2\n#define MAX_TRAINERS_COUNT 3\n";
    const result = readGbaOpponents(text);
    expect(result.trainers).toHaveLength(1);
    expect(slice(text, at(result.trainers, 0).span)).toBe("#define TRAINER_A 1");
    expect(slice(text, result.trainersCount!.span)).toBe("#define TRAINERS_COUNT 2");
    expect(slice(text, result.maxTrainersCount!.span)).toBe("#define MAX_TRAINERS_COUNT 3");
  });

  it("returns the exact trainer row span including its trailing comma", () => {
    const text = "const struct Trainer gTrainers[] = {\n    [TRAINER_A] = {},\n};\n";
    const result = readGbaTrainerRows(text);
    expect(result.rows).toHaveLength(1);
    expect(slice(text, at(result.rows, 0).span)).toBe("[TRAINER_A] = {},");
  });

  it("returns the exact party declaration span including its semicolon", () => {
    const text = "// parties\nstatic const struct TrainerMonNoItemDefaultMoves sParty_A[] = {{.iv=0,.lvl=5,.species=SPECIES_A}};\n";
    const result = readGbaParties(text);
    expect(result.parties).toHaveLength(1);
    expect(at(result.parties, 0).opaque).toBeNull();
    expect(slice(text, at(result.parties, 0).span)).toBe("static const struct TrainerMonNoItemDefaultMoves sParty_A[] = {{.iv=0,.lvl=5,.species=SPECIES_A}};");
  });

  it.each(["\n", "\r\n"])("keeps comment markers inside continued directive literals with %j line endings", (eol) => {
    for (const quote of ['"', "'"]) {
      const text = [
        `#define LABEL ${quote}a\\`,
        `/*${quote}`,
        "const struct Trainer gTrainers[] = {",
        "    [TRAINER_X] = {},",
        "};",
      ].join(eol);
      const result = readGbaTrainerRows(text);
      expect(result.rows.map((r) => r.constant)).toEqual(["TRAINER_X"]);
      expect(result.arrayCloseOffset).toBe(text.lastIndexOf("}"));
    }
  });

  it("skips balanced unrecognised elements and nested trainer designators", () => {
    const text = wrap("[0] = { [TRAINER_NESTED] = {} }, [TRAINER_X] = {},\n");
    const result = readGbaTrainerRows(text);
    expect(result.rows.map((r) => r.constant)).toEqual(["TRAINER_X"]);
    expect(result.arrayCloseOffset).toBe(text.lastIndexOf("}"));
  });

  it("masks block comments opened in directives and directives after comments", () => {
    const text = wrap("#define NOTE /*\n[TRAINER_FAKE] = {},\n*/\n",
      "/* note */ #define END }\n", GOOD1);
    const result = readGbaTrainerRows(text);
    expect(result.rows.map((r) => r.constant)).toEqual(["TRAINER_GOOD_1"]);
    expect(at(result.rows, 0).opaque).toBeNull();
    expect(result.arrayCloseOffset).toBe(text.lastIndexOf("}"));
  });

  it("keeps skipping continued directives after masking their comments", () => {
    const text = wrap("#define NOTE // continued " + "\\" + "\n[TRAINER_FAKE] = {},\n", GOOD1);
    const result = readGbaTrainerRows(text);
    expect(result.rows.map((r) => r.constant)).toEqual(["TRAINER_GOOD_1"]);
    expect(result.arrayCloseOffset).toBe(text.lastIndexOf("}"));
  });

  it.each(["before", "after"])("accepts arbitrarily long comments %s the equals sign", (where) => {
    const comment = "/*" + " ".repeat(210) + "*/";
    const first = GOOD1.replace("[TRAINER_GOOD_1] =", where === "before"
      ? `[TRAINER_GOOD_1] ${comment} =` : `[TRAINER_GOOD_1] = ${comment}`);
    const result = readGbaTrainerRows(wrap(first, GOOD2));
    expect(result.rows.map((r) => r.constant)).toEqual(["TRAINER_GOOD_1", "TRAINER_GOOD_2"]);
    expect(result.rows.every((r) => r.opaque === null)).toBe(true);
  });

  it.each(["010", "0x10"])("rejects non-decimal opponent and count literal %s", (value) => {
    const result = readGbaOpponents(`#define TRAINER_A ${value}\n#define TRAINERS_COUNT ${value}\n#define MAX_TRAINERS_COUNT ${value}\n`);
    expect(result.trainers).toEqual([]);
    expect(result.trainersCount).toBeNull();
    expect(result.maxTrainersCount).toBeNull();
    expect(result.opaque.map((o) => o.name)).toEqual(["TRAINER_A", "TRAINERS_COUNT", "MAX_TRAINERS_COUNT"]);
    expect(result.opaque.every((o) => o.reason.length > 0)).toBe(true);
  });

  it.each(["iv", "lvl"])("rejects octal and hex .%s values", (field) => {
    for (const value of ["010", "0x10"]) {
      const text = GOOD_P1.replace(new RegExp(`\\.${field} = \\d+`), `.${field} = ${value}`);
      const p = at(readGbaParties(text).parties, 0);
      expect(p.members).toEqual([]);
      expect(p.opaque).toContain(`.${field}`);
    }
  });

  it.each(["", ",,"])("rejects malformed member separator %j", (separator) => {
    const member = "{.iv=0,.lvl=5,.species=SPECIES_A}";
    const text = `static const struct TrainerMonNoItemDefaultMoves sParty_X[] = {${member}${separator}${member}};`;
    const p = at(readGbaParties(text).parties, 0);
    expect(p.members).toEqual([]);
    expect(p.opaque).toBeTruthy();
  });

  it("rejects empty entries in member fields and row fields", () => {
    const p = at(readGbaParties(GOOD_P1.replace(".iv = 0,", ".iv = 0,,")).parties, 0);
    expect(p.members).toEqual([]);
    expect(p.opaque).toBeTruthy();
    expectOpaqueMiddle(FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_X)").map((s, i) => i === 0 ? s + "," : s));
  });

  it("rejects missing commas between row fields", () => {
    expectOpaqueMiddle(FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_X)").map((s, i) => i === 0 ? s.replace(/,$/, "") : s));
  });

  it.each(["constructor", "toString", "__proto__"])("treats inherited struct name %s as unknown", (struct) => {
    expectOpaqueParty(struct, [".iv=0,", ".lvl=5,", ".species=SPECIES_A,"], null);
  });

  it.each(["{ITEM_POTION + 1}", "{ITEM_POTION,,ITEM_NONE}", "{1}"])("rejects unsupported .items value %s", (items) => {
    const fields = replaceAt(FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_X)"), 4, `.items = ${items},`);
    expectOpaqueMiddle(fields);
    expect(at(readGbaTrainerRows(wrap(block(ROW("TRAINER_X", fields)))).rows, 0).opaque).toContain(".items");
  });

  it.each(["{}", "{ITEM_POTION}", "{ITEM_POTION, ITEM_NONE,}"])("accepts .items identifier list %s", (items) => {
    const fields = replaceAt(FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_X)"), 4, `.items = ${items},`);
    expect(at(readGbaTrainerRows(wrap(block(ROW("TRAINER_X", fields)))).rows, 0).fields?.items).toBe(items);
  });

  it("retains non-brace party initializers without swallowing following arrays", () => {
    const declaration = "static const struct TrainerMonNoItemDefaultMoves sParty_X[] = PARTY_DATA(X);";
    const text = declaration + "\n" + GOOD_P1;
    const { parties } = readGbaParties(text);
    expect(parties.map((p) => p.name)).toEqual(["sParty_X", "sParty_G1"]);
    expect(at(parties, 0)).toMatchObject({ structName: "TrainerMonNoItemDefaultMoves", kind: "NO_ITEM_DEFAULT_MOVES", members: [] });
    expect(at(parties, 0).opaque).toBeTruthy();
    expect(slice(text, at(parties, 0).span)).toBe(declaration);
    expect(at(parties, 1).opaque).toBeNull();
  });

  it.each(["\n", "\r\n"])("recovers an unbalanced non-brace initializer at its own semicolon with %j line endings", (eol) => {
    const declaration = "static const struct TrainerMonNoItemDefaultMoves sParty_Bad[] = PARTY_DATA(X;";
    const good = [
      "static const struct TrainerMonNoItemDefaultMoves sParty_Good[] = {",
      "    {.iv=0,.lvl=5,.species=SPECIES_A}",
      "};",
    ].join(eol);
    const text = declaration + eol + good;
    const { parties } = readGbaParties(text);
    expect(parties.map((p) => p.name)).toEqual(["sParty_Bad", "sParty_Good"]);
    expect(at(parties, 0).opaque).toBeTruthy();
    expect(at(parties, 0).members).toEqual([]);
    expect(slice(text, at(parties, 0).span)).toBe(declaration);
    expect(at(parties, 1).opaque).toBeNull();
    expect(at(parties, 1).members).toMatchObject([{ iv: 0, lvl: 5, species: "SPECIES_A" }]);
    expect(slice(text, at(parties, 1).span)).toBe(good);
  });

  it("decodes escaped quotes and backslashes while retaining raw name spans", () => {
    const raw = String.raw`A\"B\\C`;
    const text = wrap(block(ROW("TRAINER_X", FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_X)", raw))));
    const row = at(readGbaTrainerRows(text).rows, 0);
    expect(row.opaque).toBeNull();
    expect(row.fields?.trainerName).toBe('A"B\\C');
    expect(slice(text, row.fields!.trainerNameSpan)).toBe(raw);
  });

  it.each([String.raw`A\nB`, String.raw`A\x41B`, String.raw`A\101B`])("rejects unsupported name escape %s", (raw) => {
    const text = wrap(block(ROW("TRAINER_X", FIELDS("NO_ITEM_DEFAULT_MOVES(sParty_X)", raw))));
    const row = at(readGbaTrainerRows(text).rows, 0);
    expect(row.fields).toBeNull();
    expect(row.opaque).toContain(".trainerName");
  });

  it("checks party span end boundaries as well as reconstruction", () => {
    const text = PARTY_1 + GOOD_P1;
    const spans = readGbaParties(text).parties.map((p) => p.span);
    expect(spans).toHaveLength(2);
    expect(rebuild(text, spans, /;$/)).toBe(text);
    for (const span of spans) expect(slice(text, span).endsWith(";")).toBe(true);
  });

  it("checks row span end boundaries with and without trailing commas", () => {
    const text = wrap(GOOD1, GOOD2.replace(/},\n$/, "}\n"));
    const spans = readGbaTrainerRows(text).rows.map((r) => r.span);
    expect(spans).toHaveLength(2);
    expect(rebuild(text, spans, /},?$/)).toBe(text);
    for (const span of spans) expect(/},?$/.test(slice(text, span))).toBe(true);
  });
});
