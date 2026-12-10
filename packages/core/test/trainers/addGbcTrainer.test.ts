import { describe, it, expect } from "vitest";
import { addGbcTrainer, type AddGbcTrainerRequest, type AddGbcTrainerResult } from "../../src/trainers/addGbcTrainer.js";
import { checkPositions, readGbcClassBlocks, readGbcGroups } from "../../src/trainers/gbcTrainers.js";

// Expected texts are built by inserting hand-chosen lines into the fixture line arrays below; they are never
// produced by the code under test. Fixtures follow PerfPlus `constants/trainer_constants.asm` and
// `data/trainers/parties.asm` (class blocks, `; CLASS (n)` comments, `db -1 ; end`).
const PATHS = {
  constants: "constants/trainer_constants.asm",
  parties: "data/trainers/parties.asm",
  pokemon: "constants/pokemon_constants.asm",
};

const CONST_LINES: string[] = [
  "DEF __trainer_class__ = 0",
  "",
  "MACRO trainerclass",
  "\tDEF \\1 EQU __trainer_class__",
  "\tDEF __trainer_class__ += 1",
  "\tconst_def 1",
  "ENDM",
  "",
  "\ttrainerclass TRAINER_NONE ; 0",
  "\tconst PHONECONTACT_MOM",
  "",
  "\ttrainerclass FALKNER ; 1",
  "\tconst FALKNER1",
  "",
  "\ttrainerclass YOUNGSTER ; 2",
  "\tconst JOEY1",
  "\tconst MIKEY ; the second",
  "",
  "\ttrainerclass SCHOOLBOY ; 3",
  "\tconst CAL1",
  "",
  "\ttrainerclass MYSTICALMAN ; 4",
  "\tconst EUSINE",
  "",
  "DEF NUM_TRAINER_CLASSES EQU __trainer_class__ - 1",
];

const PARTY_LINES: string[] = [
  "; Trainer data structure:",
  "; - db \"NAME@\", TRAINERTYPE_* constants |ed together",
  "",
  "SECTION \"Enemy Trainer Parties 1\", ROMX",
  "",
  "FalknerGroup:",
  "\t; FALKNER (1)",
  "\tdb \"FALKNER@\", TRAINERTYPE_NORMAL",
  "\tdb 7, PIDGEY",
  "\tdb -1 ; end",
  "",
  "YoungsterGroup:",
  "\t; YOUNGSTER (1)",
  "\tdb \"JOEY@\", TRAINERTYPE_NORMAL",
  "\tdb  4, RATTATA",
  "\tdb -1 ; end",
  "",
  "\t; YOUNGSTER (2)",
  "\tdb \"MIKEY@\", TRAINERTYPE_MOVES",
  "\tdb 14, RATTATA, TACKLE, TAIL_WHIP, NO_MOVE, NO_MOVE",
  "\tdb -1 ; end",
  "",
  "SchoolboyGroup:",
  "\t; SCHOOLBOY (1)",
  "\tdb \"CAL@\", TRAINERTYPE_ITEM",
  "\tdb 50, MEGANIUM, GOLD_BERRY",
  "\tdb -1 ; end",
  "",
  "SECTION \"Enemy Trainer Parties 2\", ROMX",
  "",
  "MysticalmanGroup:",
  "\t; MYSTICALMAN (1)",
  "\tdb \"EUSINE@\", TRAINERTYPE_ITEM_MOVES",
  "\tdb 57, NOCTOWL, NO_ITEM, RETURN, SHADOW_BALL, REST, DOUBLE_TEAM",
  "\tdb -1 ; end",
];

// The pointer table lists the groups in class order (PerfPlus `dba`, pret `dw`).
const POINTER_LINES: string[] = [
  "; Groups are defined in data/trainers/parties.asm.",
  "",
  "TrainerGroups:",
  "; entries correspond to trainer classes (see constants/trainer_constants.asm)",
  "	table_width 3, TrainerGroups",
  "	dba FalknerGroup",
  "	dba YoungsterGroup",
  "	dba SchoolboyGroup",
  "	dba MysticalmanGroup",
  "	assert_table_length NUM_TRAINER_CLASSES",
];

const POKEMON_LINES: string[] = [
  "const_def 1",
  "\tconst BULBASAUR ; 001",
  "\tconst RATTATA ; 019",
  "\t; const COMMENTED_OUT",
  "DEF NUM_POKEMON EQU 251",
];

const join = (lines: string[], eol = "\n", final = true): string => lines.join(eol) + (final ? eol : "");
/** Index of the nth (1-based) line equal to `text`. */
const at = (lines: string[], text: string, nth = 1): number => {
  let seen = 0;
  for (let i = 0; i < lines.length; i++) if (lines[i] === text && ++seen === nth) return i;
  throw new Error(`fixture has no line ${nth} of ${JSON.stringify(text)}`);
};
const insertAfter = (lines: string[], index: number, added: string[]): string[] =>
  [...lines.slice(0, index + 1), ...added, ...lines.slice(index + 1)];
const replaceLines = (lines: string[], from: string, count: number, to: string[]): string[] => {
  const i = at(lines, from);
  return [...lines.slice(0, i), ...to, ...lines.slice(i + count)];
};

interface Variant { constEol?: string; partyEol?: string; final?: boolean }
const build = (v: Variant = {}, c = CONST_LINES, p = PARTY_LINES, ptr = POINTER_LINES): Record<string, string> => ({
  "data/trainers/party_pointers.asm": join(ptr, v.partyEol ?? "\n", v.final ?? true),
  [PATHS.constants]: join(c, v.constEol ?? "\n", v.final ?? true),
  [PATHS.parties]: join(p, v.partyEol ?? "\n", v.final ?? true),
  [PATHS.pokemon]: join(POKEMON_LINES),
});

const REQUEST: AddGbcTrainerRequest = {
  from: "FALKNER,FALKNER1",
  constant: "FALKNER2",
  name: "ABE",
  party: [{ level: 8, species: "PIDGEY" }],
};
const req = (over: Partial<AddGbcTrainerRequest> = {}): AddGbcTrainerRequest => ({ ...REQUEST, ...over });

function ok(res: AddGbcTrainerResult): Extract<AddGbcTrainerResult, { ok: true }> {
  if (!res.ok) throw new Error(`expected ok, got ${res.code}: ${res.message}`);
  return res;
}

/** The two expected `after` texts: lines inserted after one line of each fixture array. */
function expected(
  v: Variant,
  constAfter: string, constAdded: string[],
  partyAfterNth: number, partyAdded: string[],
  c = CONST_LINES, p = PARTY_LINES,
): { constants: string; parties: string } {
  const eolC = v.constEol ?? "\n";
  const eolP = v.partyEol ?? "\n";
  const final = v.final ?? true;
  return {
    constants: join(insertAfter(c, at(c, constAfter), constAdded), eolC, final),
    parties: join(insertAfter(p, at(p, "\tdb -1 ; end", partyAfterNth), partyAdded), eolP, final),
  };
}

function expectPatch(files: Record<string, string>, request: AddGbcTrainerRequest, want: { constants: string; parties: string }): void {
  const res = ok(addGbcTrainer(files, request));
  expect(res.edits.map((e) => e.path)).toEqual([PATHS.constants, PATHS.parties]);
  expect(res.edits[0]!.before).toBe(files[PATHS.constants]);
  expect(res.edits[1]!.before).toBe(files[PATHS.parties]);
  expect(res.edits[0]!.after).toBe(want.constants);
  expect(res.edits[1]!.after).toBe(want.parties);
  expect(res.newId).toBe(`${request.from.split(",")[0]},${request.constant}`);
}

describe("addGbcTrainer: placement per class", () => {
  it("first class (FALKNER, NORMAL): const after its last const, party after its group's last trainer", () => {
    const want = expected({}, "\tconst FALKNER1", ["\tconst FALKNER2"], 1, [
      "",
      "\t; FALKNER (2)",
      "\tdb \"ABE@\", TRAINERTYPE_NORMAL",
      "\tdb 8, PIDGEY",
      "\tdb -1 ; end",
    ]);
    expectPatch(build(), REQUEST, want);
  });

  it("middle class (YOUNGSTER) copying a MOVES source: kind and typeText follow the source, not the first trainer", () => {
    const want = expected({}, "\tconst MIKEY ; the second", ["\tconst TIM"], 3, [
      "",
      "\t; YOUNGSTER (3)",
      "\tdb \"TIM@\", TRAINERTYPE_MOVES",
      "\tdb 15, RATTATA, QUICK_ATTACK, TACKLE, NO_MOVE, NO_MOVE",
      "\tdb -1 ; end",
    ]);
    const request = req({
      from: "YOUNGSTER,MIKEY", constant: "TIM", name: "TIM",
      party: [{ level: 15, species: "RATTATA", moves: ["QUICK_ATTACK", "TACKLE", "NO_MOVE", "NO_MOVE"] }],
    });
    expectPatch(build(), request, want);
  });

  it("middle class copying its NORMAL source (the first const): new const still goes after the LAST const of the class", () => {
    const want = expected({}, "\tconst MIKEY ; the second", ["\tconst TOM"], 3, [
      "",
      "\t; YOUNGSTER (3)",
      "\tdb \"TOM@\", TRAINERTYPE_NORMAL",
      "\tdb 3, RATTATA",
      "\tdb -1 ; end",
    ]);
    expectPatch(build(), req({ from: "YOUNGSTER,JOEY1", constant: "TOM", name: "TOM", party: [{ level: 3, species: "RATTATA" }] }), want);
  });

  it("class whose group is followed by a SECTION (SCHOOLBOY, ITEM): the blank line and SECTION stay after the new party", () => {
    const want = expected({}, "\tconst CAL1", ["\tconst CAL2"], 4, [
      "",
      "\t; SCHOOLBOY (2)",
      "\tdb \"ALAN@\", TRAINERTYPE_ITEM",
      "\tdb 51, TYPHLOSION, GOLD_BERRY",
      "\tdb -1 ; end",
    ]);
    const request = req({ from: "SCHOOLBOY,CAL1", constant: "CAL2", name: "ALAN", party: [{ level: 51, species: "TYPHLOSION", item: "GOLD_BERRY" }] });
    expectPatch(build(), request, want);
  });

  it("last class and last group in the file (MYSTICALMAN, ITEM_MOVES): item before moves", () => {
    const want = expected({}, "\tconst EUSINE", ["\tconst EUSINE2"], 5, [
      "",
      "\t; MYSTICALMAN (2)",
      "\tdb \"EUSINE@\", TRAINERTYPE_ITEM_MOVES",
      "\tdb 60, XATU, LEFTOVERS, PSYCHIC_M, FUTURE_SIGHT, REST, NO_MOVE",
      "\tdb -1 ; end",
    ]);
    const request = req({
      from: "MYSTICALMAN,EUSINE", constant: "EUSINE2", name: "EUSINE",
      party: [{ level: 60, species: "XATU", item: "LEFTOVERS", moves: ["PSYCHIC_M", "FUTURE_SIGHT", "REST", "NO_MOVE"] }],
    });
    expectPatch(build(), request, want);
  });

  it("source typeText is copied verbatim, including an ORed spelling", () => {
    const p = replaceLines(PARTY_LINES, "\tdb \"EUSINE@\", TRAINERTYPE_ITEM_MOVES", 1, ["\tdb \"EUSINE@\", TRAINERTYPE_ITEM | TRAINERTYPE_MOVES"]);
    const want = expected({}, "\tconst EUSINE", ["\tconst EUSINE2"], 5, [
      "",
      "\t; MYSTICALMAN (2)",
      "\tdb \"EUSINE@\", TRAINERTYPE_ITEM | TRAINERTYPE_MOVES",
      "\tdb 60, XATU, LEFTOVERS, PSYCHIC_M, FUTURE_SIGHT, REST, NO_MOVE",
      "\tdb -1 ; end",
    ], CONST_LINES, p);
    const request = req({
      from: "MYSTICALMAN,EUSINE", constant: "EUSINE2", name: "EUSINE",
      party: [{ level: 60, species: "XATU", item: "LEFTOVERS", moves: ["PSYCHIC_M", "FUTURE_SIGHT", "REST", "NO_MOVE"] }],
    });
    expectPatch(build({}, CONST_LINES, p), request, want);
  });

  it("six members, levels 1 and 100: one member line each, single-space separators, in order", () => {
    const want = expected({}, "\tconst FALKNER1", ["\tconst FALKNER2"], 1, [
      "",
      "\t; FALKNER (2)",
      "\tdb \"DR. O'NEIL@\", TRAINERTYPE_NORMAL",
      "\tdb 1, RATTATA",
      "\tdb 2, PIDGEY",
      "\tdb 3, BULBASAUR",
      "\tdb 4, RATTATA",
      "\tdb 5, PIDGEY",
      "\tdb 100, BULBASAUR",
      "\tdb -1 ; end",
    ]);
    const party = [1, 2, 3, 4, 5, 100].map((level, i) => ({ level, species: ["RATTATA", "PIDGEY", "BULBASAUR"][i % 3]! }));
    expectPatch(build(), req({ name: "DR. O'NEIL", party }), want);
  });
});

describe("addGbcTrainer: line endings and file ends", () => {
  const expectedCrlf = (): { constants: string; parties: string } =>
    expected({ constEol: "\r\n", partyEol: "\r\n" }, "\tconst FALKNER1", ["\tconst FALKNER2"], 1, [
      "",
      "\t; FALKNER (2)",
      "\tdb \"ABE@\", TRAINERTYPE_NORMAL",
      "\tdb 8, PIDGEY",
      "\tdb -1 ; end",
    ]);

  it("CRLF files get CRLF inserts, no bare LF anywhere", () => {
    const v = { constEol: "\r\n", partyEol: "\r\n" };
    const want = expectedCrlf();
    expectPatch(build(v), REQUEST, want);
    expect(want.constants.replace(/\r\n/g, "")).not.toContain("\n");
    expect(want.parties.replace(/\r\n/g, "")).not.toContain("\n");
  });

  it("the line ending is detected per file: LF constants with CRLF parties", () => {
    const want = expected({}, "\tconst FALKNER1", ["\tconst FALKNER2"], 1, []);
    const wantParties = expectedCrlf().parties;
    const res = ok(addGbcTrainer(build({ partyEol: "\r\n" }), REQUEST));
    expect(res.edits[0]!.after).toBe(want.constants);
    expect(res.edits[1]!.after).toBe(wantParties);
  });

  it("files without a final newline (patch at end of file): none is added, the last line stays last", () => {
    const v = { final: false };
    const want = expected(v, "\tconst EUSINE", ["\tconst EUSINE2"], 5, [
      "",
      "\t; MYSTICALMAN (2)",
      "\tdb \"EUSINE@\", TRAINERTYPE_ITEM_MOVES",
      "\tdb 60, XATU, LEFTOVERS, PSYCHIC_M, FUTURE_SIGHT, REST, NO_MOVE",
      "\tdb -1 ; end",
    ]);
    const request = req({
      from: "MYSTICALMAN,EUSINE", constant: "EUSINE2", name: "EUSINE",
      party: [{ level: 60, species: "XATU", item: "LEFTOVERS", moves: ["PSYCHIC_M", "FUTURE_SIGHT", "REST", "NO_MOVE"] }],
    });
    const files = build(v);
    expect(files[PATHS.parties]!.endsWith("\tdb -1 ; end")).toBe(true);
    expectPatch(files, request, want);
  });
});

describe("addGbcTrainer: refusals", () => {
  function refuse(files: Record<string, string>, request: AddGbcTrainerRequest, code: string, message?: RegExp): void {
    const res = addGbcTrainer(files, request);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.code).toBe(code);
    if (message) expect(res.message).toMatch(message);
    expect("edits" in res).toBe(false);
  }

  describe("NAME_TAKEN", () => {
    const taken: [string, string][] = [
      ["a trainer const of the same class", "JOEY1"],
      ["a trainer const of another class", "CAL1"],
      ["a const of TRAINER_NONE", "PHONECONTACT_MOM"],
      ["a class name", "YOUNGSTER"],
      ["TRAINER_NONE itself", "TRAINER_NONE"],
      ["a const in another constants file", "RATTATA"],
      ["a DEF in another constants file", "NUM_POKEMON"],
      ["a DEF in the trainer constants file", "NUM_TRAINER_CLASSES"],
    ];
    for (const [why, constant] of taken) {
      it(`refuses ${why} (${constant})`, () => {
        refuse(build(), req({ constant }), "NAME_TAKEN", new RegExp(constant));
      });
    }

    it("a name only inside a comment is free", () => {
      expect(addGbcTrainer(build(), req({ constant: "COMMENTED_OUT" })).ok).toBe(true);
    });

    it("a file outside constants/ is not scanned", () => {
      const files = { ...build(), "data/other.asm": "\tconst ZOO_NAME\n" };
      expect(addGbcTrainer(files, req({ constant: "ZOO_NAME" })).ok).toBe(true);
    });

    it("the same constant cannot be added twice: patching again from the new id is refused", () => {
      const first = ok(addGbcTrainer(build(), REQUEST));
      const files = { ...build(), [PATHS.constants]: first.edits[0]!.after, [PATHS.parties]: first.edits[1]!.after };
      refuse(files, req({ from: first.newId }), "NAME_TAKEN");
    });
  });

  describe("BAD_NAME", () => {
    for (const name of ["ABCDEFGHIJK", "", "abe", "A\"B", "A@", " ABE", "A\nB", "A;B"]) {
      it(`display name ${JSON.stringify(name)}`, () => refuse(build(), req({ name }), "BAD_NAME"));
    }
    for (const constant of ["joey2", "", "2JOEY!", "A B", "A-B", "JOEY\"", "JOEY2\n"]) {
      it(`constant ${JSON.stringify(constant)}`, () => refuse(build(), req({ constant }), "BAD_NAME"));
    }
    it("a 10-character name is accepted", () => {
      expect(addGbcTrainer(build(), req({ name: "ABCDEFGHIJ" })).ok).toBe(true);
    });
  });

  describe("SOURCE_UNSUPPORTED", () => {
    const variableLines = replaceLines(PARTY_LINES, "\tdb \"FALKNER@\", TRAINERTYPE_NORMAL", 2, [
      "\tdb \"FALKNER@\", TRAINERTYPE_VARIABLE",
      "\tdb TRAINERTYPE_NORMAL",
      "\tdb 9, HOOTHOOT",
      "\tdb $fe ; delimiter",
    ]);
    it("a VARIABLE source names the reason", () => {
      refuse(build({}, CONST_LINES, variableLines), REQUEST, "SOURCE_UNSUPPORTED", /variable/i);
    });
    it("a source with an unsupported flag (DVS)", () => {
      const p = replaceLines(PARTY_LINES, "\tdb \"FALKNER@\", TRAINERTYPE_NORMAL", 1, ["\tdb \"FALKNER@\", TRAINERTYPE_NORMAL | TRAINERTYPE_DVS"]);
      refuse(build({}, CONST_LINES, p), REQUEST, "SOURCE_UNSUPPORTED", /DVS/);
    });
    it("a source with 7 members is unsupported (reader limit)", () => {
      const members = Array.from({ length: 7 }, () => "\tdb 7, PIDGEY");
      const p = replaceLines(PARTY_LINES, "\tdb 7, PIDGEY", 1, members);
      refuse(build({}, CONST_LINES, p), REQUEST, "SOURCE_UNSUPPORTED");
    });
    it("other sources are refused with their own VARIABLE class untouched: YOUNGSTER still works", () => {
      expect(addGbcTrainer(build({}, CONST_LINES, variableLines), req({ from: "YOUNGSTER,MIKEY", constant: "TIM", name: "TIM", party: [{ level: 5, species: "RATTATA", moves: ["TACKLE", "NO_MOVE", "NO_MOVE", "NO_MOVE"] }] })).ok).toBe(true);
    });
    for (const [why, from] of [
      ["unknown class", "NOPE,FALKNER1"],
      ["unknown const", "FALKNER,NOPE"],
      ["const of another class", "FALKNER,JOEY1"],
      ["TRAINER_NONE", "TRAINER_NONE,PHONECONTACT_MOM"],
      ["no comma", "FALKNER1"],
      ["empty", ""],
      ["extra part", "FALKNER,FALKNER1,X"],
    ] as const) {
      it(`unknown source: ${why}`, () => refuse(build(), req({ from }), "SOURCE_UNSUPPORTED"));
    }
    it("a project without the parties file", () => {
      const files = build();
      delete files[PATHS.parties];
      refuse(files, REQUEST, "SOURCE_UNSUPPORTED", /parties\.asm/);
    });
    it("a project without the trainer constants file", () => {
      const files = build();
      delete files[PATHS.constants];
      refuse(files, REQUEST, "SOURCE_UNSUPPORTED", /trainer_constants\.asm/);
    });
  });

  describe("INCONSISTENT_CLASS", () => {
    it("a class with more consts than trainers is refused; other classes stay usable", () => {
      const c = insertAfter(CONST_LINES, at(CONST_LINES, "\tconst MIKEY ; the second"), ["\tconst ALBERT"]);
      refuse(build({}, c), req({ from: "YOUNGSTER,JOEY1", constant: "TIM", name: "TIM", party: [{ level: 3, species: "RATTATA" }] }), "INCONSISTENT_CLASS", /YOUNGSTER/);
      expect(addGbcTrainer(build({}, c), REQUEST).ok).toBe(true);
    });
    it("a class block with const_skip is refused", () => {
      const c = insertAfter(CONST_LINES, at(CONST_LINES, "\tconst FALKNER1"), ["\tconst_skip"]);
      refuse(build({}, c), REQUEST, "INCONSISTENT_CLASS", /const_skip/);
    });
    it("a group whose last trainer has no `db -1` is refused", () => {
      const p = PARTY_LINES.filter((_, i) => i !== at(PARTY_LINES, "\tdb -1 ; end", 4));
      refuse(build({}, CONST_LINES, p), req({ from: "SCHOOLBOY,CAL1", constant: "CAL2", name: "ALAN", party: [{ level: 51, species: "TYPHLOSION", item: "GOLD_BERRY" }] }), "INCONSISTENT_CLASS");
    });
    it("when the group count differs from the class count every class is refused (pairing is unreliable)", () => {
      const start = at(PARTY_LINES, "SchoolboyGroup:");
      const p = [...PARTY_LINES.slice(0, start), ...PARTY_LINES.slice(start + 6)];
      refuse(build({}, CONST_LINES, p), REQUEST, "INCONSISTENT_CLASS", /groups/);
    });
  });

  describe("BAD_PARTY", () => {
    const rat = { level: 5, species: "RATTATA" };
    const moves4 = ["TACKLE", "TAIL_WHIP", "NO_MOVE", "NO_MOVE"];
    const cases: [string, Partial<AddGbcTrainerRequest>][] = [
      ["size 0", { party: [] }],
      ["size 7", { party: Array.from({ length: 7 }, () => rat) }],
      ["level 0", { party: [{ ...rat, level: 0 }] }],
      ["level 101", { party: [{ ...rat, level: 101 }] }],
      ["fractional level", { party: [{ ...rat, level: 5.5 }] }],
      ["NaN level", { party: [{ ...rat, level: Number.NaN }] }],
      ["string level", { party: [{ ...rat, level: "5" as unknown as number }] }],
      ["lower-case species", { party: [{ ...rat, species: "rattata" }] }],
      ["empty species", { party: [{ ...rat, species: "" }] }],
      ["species with a comma", { party: [{ ...rat, species: "RATTATA, PIDGEY" }] }],
      ["an item on a NORMAL source", { party: [{ ...rat, item: "GOLD_BERRY" }] }],
      ["moves on a NORMAL source", { party: [{ ...rat, moves: moves4 }] }],
      ["one bad member among good ones", { party: [rat, { ...rat, level: 0 }] }],
    ];
    for (const [why, over] of cases) {
      it(`NORMAL source: ${why}`, () => refuse(build(), req(over), "BAD_PARTY"));
    }
    const movesSource = { from: "YOUNGSTER,MIKEY", constant: "TIM", name: "TIM" };
    for (const [why, member] of [
      ["no moves", { ...rat }],
      ["3 moves", { ...rat, moves: ["TACKLE", "TAIL_WHIP", "NO_MOVE"] }],
      ["5 moves", { ...rat, moves: [...moves4, "TACKLE"] }],
      ["a lower-case move", { ...rat, moves: ["tackle", "NO_MOVE", "NO_MOVE", "NO_MOVE"] }],
      ["an item (MOVES has none)", { ...rat, item: "GOLD_BERRY", moves: moves4 }],
    ] as const) {
      it(`MOVES source: ${why}`, () => refuse(build(), req({ ...movesSource, party: [member] }), "BAD_PARTY"));
    }
    const itemSource = { from: "SCHOOLBOY,CAL1", constant: "CAL2", name: "ALAN" };
    for (const [why, member] of [
      ["no item", { ...rat }],
      ["empty item", { ...rat, item: "" }],
      ["a bad item name", { ...rat, item: "gold berry" }],
      ["moves (ITEM has none)", { ...rat, item: "GOLD_BERRY", moves: moves4 }],
    ] as const) {
      it(`ITEM source: ${why}`, () => refuse(build(), req({ ...itemSource, party: [member] }), "BAD_PARTY"));
    }
    const bothSource = { from: "MYSTICALMAN,EUSINE", constant: "EUSINE2", name: "EUSINE" };
    for (const [why, member] of [
      ["no item, no moves", { ...rat }],
      ["item only", { ...rat, item: "NO_ITEM" }],
      ["moves only", { ...rat, moves: moves4 }],
      ["item and 3 moves", { ...rat, item: "NO_ITEM", moves: ["TACKLE", "NO_MOVE", "NO_MOVE"] }],
    ] as const) {
      it(`ITEM_MOVES source: ${why}`, () => refuse(build(), req({ ...bothSource, party: [member] }), "BAD_PARTY"));
    }
  });

  describe("hardening (review round)", () => {
    it("two classes with the same name are refused, even when counts and groups match", () => {
      const c = replaceLines(CONST_LINES, "	trainerclass SCHOOLBOY ; 3", 1, ["	trainerclass FALKNER ; 3"]);
      refuse(build({}, c), REQUEST, "INCONSISTENT_CLASS", /more than once/);
    });
    it("a group order that differs from the pointer table is refused (swapped pointer entries)", () => {
      const ptr = POINTER_LINES.map((l) => (l === "	dba FalknerGroup" ? "	dba SchoolboyGroup" : l === "	dba SchoolboyGroup" ? "	dba FalknerGroup" : l));
      refuse(build({}, CONST_LINES, PARTY_LINES, ptr), REQUEST, "INCONSISTENT_CLASS", /party_pointers/);
    });
    it("a pointer table shorter than the class list is refused for the missing class", () => {
      const ptr = POINTER_LINES.filter((l) => l !== "	dba MysticalmanGroup");
      refuse(build({}, CONST_LINES, PARTY_LINES, ptr), req({ from: "MYSTICALMAN,EUSINE", constant: "EUSINE2", name: "EUSINE", party: [{ level: 5, species: "XATU", item: "NO_ITEM", moves: ["REST", "NO_MOVE", "NO_MOVE", "NO_MOVE"] }] }), "INCONSISTENT_CLASS", /party_pointers/);
    });
    it("pret's `dw` pointer form is read too; a project without the pointer file is refused (it is the order evidence)", () => {
      const dw = POINTER_LINES.map((l) => l.replace("	dba ", "	dw "));
      expect(addGbcTrainer(build({}, CONST_LINES, PARTY_LINES, dw), REQUEST).ok).toBe(true);
      const files = build();
      delete files["data/trainers/party_pointers.asm"];
      refuse(files, REQUEST, "SOURCE_UNSUPPORTED", /party_pointers/);
      const swappedDw = dw.map((l) => (l === "	dw FalknerGroup" ? "	dw YoungsterGroup" : l));
      refuse(build({}, CONST_LINES, PARTY_LINES, swappedDw), REQUEST, "INCONSISTENT_CLASS");
    });
    it("an unrecognised pointer entry cannot shift the later ones", () => {
      const parties = insertAfter(PARTY_LINES, at(PARTY_LINES, "	db -1 ; end", 3), ["", "SchoolboyAlias:"]);
      const ptr = ["TrainerGroups:", "\tdba SchoolboyAlias", "\tdba FalknerGroup", "\tdba YoungsterGroup", "\tdba MysticalmanGroup"];
      refuse(build({}, CONST_LINES, parties, ptr), REQUEST, "INCONSISTENT_CLASS", /party_pointers/);
    });
    it("a pointer table with more entries than groups is refused even for a class whose own entry matches", () => {
      const ptr = insertAfter(POINTER_LINES, at(POINTER_LINES, "\tdba MysticalmanGroup"), ["\tdba ExtraGroup"]);
      refuse(build({}, CONST_LINES, PARTY_LINES, ptr), REQUEST, "INCONSISTENT_CLASS", /5 entries, 4 groups/);
    });
    it("a pointer table with a directive that can move entries (REPT, IF, a macro call) is refused", () => {
      for (const directive of [["REPT 2", "\tdba FalknerGroup", "ENDR"], ["IF DEF(X)", "\tdba FalknerGroup", "ENDC"], ["somemacro FalknerGroup"]]) {
        const ptr = [...POINTER_LINES.slice(0, at(POINTER_LINES, "\tdba FalknerGroup")), ...directive, ...POINTER_LINES.slice(at(POINTER_LINES, "\tdba FalknerGroup") + 1)];
        refuse(build({}, CONST_LINES, PARTY_LINES, ptr), REQUEST, "INCONSISTENT_CLASS", /does not read/);
      }
    });
    it("a duplicate class is refused whichever block holds the source", () => {
      const c = replaceLines(CONST_LINES, "\ttrainerclass SCHOOLBOY ; 3", 1, ["\ttrainerclass FALKNER ; 3"]);
      refuse(build({}, c), req({ from: "FALKNER,CAL1" }), "INCONSISTENT_CLASS", /more than once/);
    });
    it("sparse moves are refused, not written as `db 5, RATTATA, , , , `", () => {
      refuse(build(), req({ from: "YOUNGSTER,MIKEY", constant: "TIM", name: "TIM", party: [{ level: 5, species: "RATTATA", moves: new Array<string>(4) }] }), "BAD_PARTY");
    });
    it("null and missing party members are refused, not thrown", () => {
      refuse(build(), req({ party: [null as unknown as AddGbcTrainerRequest["party"][number]] }), "BAD_PARTY");
      refuse(build(), req({ party: new Array(2) as AddGbcTrainerRequest["party"] }), "BAD_PARTY");
    });
    it("a non-string `from` is refused, not thrown", () => {
      refuse(build(), req({ from: null as unknown as string }), "SOURCE_UNSUPPORTED");
    });
  });

  it("an inconsistent class wins over an unsupported source, and an unsupported source wins over a bad name", () => {
    const variable = replaceLines(PARTY_LINES, "	db \"FALKNER@\", TRAINERTYPE_NORMAL", 2, [
      "	db \"FALKNER@\", TRAINERTYPE_VARIABLE",
      "	db TRAINERTYPE_NORMAL",
      "	db 9, HOOTHOOT",
      "	db $fe ; delimiter",
    ]);
    const skip = insertAfter(CONST_LINES, at(CONST_LINES, "	const FALKNER1"), ["	const_skip"]);
    expect((addGbcTrainer(build({}, skip, variable), req({ name: "" })) as { code: string }).code).toBe("INCONSISTENT_CLASS");
    expect((addGbcTrainer(build({}, CONST_LINES, variable), req({ name: "" })) as { code: string }).code).toBe("SOURCE_UNSUPPORTED");
  });

  it("check order: an unknown source wins over a bad name, a bad name over a bad party, a bad party over a taken name", () => {
    expect((addGbcTrainer(build(), req({ from: "NOPE,X", name: "", party: [] })) as { code: string }).code).toBe("SOURCE_UNSUPPORTED");
    expect((addGbcTrainer(build(), req({ name: "", party: [] })) as { code: string }).code).toBe("BAD_NAME");
    expect((addGbcTrainer(build(), req({ constant: "JOEY1", party: [] })) as { code: string }).code).toBe("BAD_PARTY");
  });
});

describe("addGbcTrainer: property over every class, kind and line ending", () => {
  const sources: AddGbcTrainerRequest[] = [
    REQUEST,
    req({ from: "YOUNGSTER,JOEY1", constant: "NEWY1", name: "NEWY", party: [{ level: 3, species: "RATTATA" }, { level: 4, species: "PIDGEY" }] }),
    req({ from: "YOUNGSTER,MIKEY", constant: "NEWY2", name: "NEWY", party: [{ level: 9, species: "RATTATA", moves: ["TACKLE", "NO_MOVE", "NO_MOVE", "NO_MOVE"] }] }),
    req({ from: "SCHOOLBOY,CAL1", constant: "NEWS", name: "NEWS", party: [{ level: 51, species: "TYPHLOSION", item: "GOLD_BERRY" }] }),
    req({ from: "MYSTICALMAN,EUSINE", constant: "NEWM", name: "NEWM", party: [{ level: 60, species: "XATU", item: "NO_ITEM", moves: ["REST", "NO_MOVE", "NO_MOVE", "NO_MOVE"] }] }),
  ];
  const variants: Variant[] = [{}, { constEol: "\r\n", partyEol: "\r\n" }, { final: false }, { constEol: "\r\n", partyEol: "\n", final: false }];

  const isSubsequence = (small: string[], big: string[]): boolean => {
    let i = 0;
    for (const line of big) if (i < small.length && small[i] === line) i++;
    return i === small.length;
  };
  const lines = (text: string): string[] => text.split(/\r?\n/);

  for (const request of sources) {
    for (const [vi, variant] of variants.entries()) {
      it(`${request.from} -> ${request.constant}, variant ${vi}`, () => {
        const files = Object.freeze(build(variant));
        const res = ok(addGbcTrainer(files, request));
        const [constEdit, partyEdit] = res.edits as [typeof res.edits[0], typeof res.edits[0]];
        // Only lines were inserted: the input is a subsequence of the output, by exactly 1 and 4 + members lines.
        expect(isSubsequence(lines(constEdit.before), lines(constEdit.after))).toBe(true);
        expect(lines(constEdit.after).length - lines(constEdit.before).length).toBe(1);
        expect(isSubsequence(lines(partyEdit.before), lines(partyEdit.after))).toBe(true);
        expect(lines(partyEdit.after).length - lines(partyEdit.before).length).toBe(4 + request.party.length);
        // The patched files still pair up and the new trainer is last in both.
        const blocks = readGbcClassBlocks(constEdit.after);
        const groups = readGbcGroups(partyEdit.after);
        const checks = checkPositions(blocks, groups);
        expect(checks.filter((c) => !c.ok).map((c) => `${c.className}: ${c.reason}`)).toEqual([]);
        const [className] = request.from.split(",");
        const classIndex = blocks.filter((b) => b.className !== "TRAINER_NONE").findIndex((b) => b.className === className);
        const block = blocks.find((b) => b.className === className)!;
        const group = groups[classIndex]!;
        expect(block.consts.at(-1)!.name).toBe(request.constant);
        expect(group.trainers).toHaveLength(block.consts.length);
        const added = group.trainers.at(-1)!;
        expect(added.name).toBe(request.name);
        expect(added.terminated).toBe(true);
        expect(added.members.map((m) => ({ level: Number(m.level), species: m.species, item: m.item, moves: m.moves })))
          .toEqual(request.party.map((m) => ({ level: m.level, species: m.species, item: m.item, moves: m.moves })));
        // The new trainer is a copy of its source in kind and typeText.
        const sourceTrainer = readGbcGroups(partyEdit.before)[classIndex]!.trainers[readGbcClassBlocks(constEdit.before).find((b) => b.className === className)!.consts.findIndex((c) => c.name === request.from.split(",")[1])]!;
        expect(added.kind).toBe(sourceTrainer.kind);
        expect(added.typeText).toBe(sourceTrainer.typeText);
        // Nothing about the other groups changed.
        expect(groups.map((g) => g.trainers.length)).toEqual(readGbcGroups(partyEdit.before).map((g, i) => g.trainers.length + (i === classIndex ? 1 : 0)));
        // The input object was not modified.
        expect(files[PATHS.constants]).toBe(constEdit.before);
      });
    }
  }

  it("a second trainer can be added from the first one's new id; both stay last in order", () => {
    const first = ok(addGbcTrainer(build(), REQUEST));
    const files = { ...build(), [PATHS.constants]: first.edits[0]!.after, [PATHS.parties]: first.edits[1]!.after };
    const second = ok(addGbcTrainer(files, req({ from: first.newId, constant: "FALKNER3", name: "BOB" })));
    expect(second.newId).toBe("FALKNER,FALKNER3");
    const groups = readGbcGroups(second.edits[1]!.after);
    expect(groups[0]!.trainers.map((t) => t.name)).toEqual(["FALKNER", "ABE", "BOB"]);
    expect(second.edits[1]!.after).toContain("\t; FALKNER (3)\n\tdb \"BOB@\", TRAINERTYPE_NORMAL");
    expect(readGbcClassBlocks(second.edits[0]!.after)[1]!.consts.map((c) => c.name)).toEqual(["FALKNER1", "FALKNER2", "FALKNER3"]);
  });
});

describe("addGbcTrainer: identifier contract", () => {
  it.each(["_NEW", "2NEW"])("accepts N7 constant %s", (constant) => {
    expect(addGbcTrainer(build(), req({ constant })).ok).toBe(true);
  });

  it("accepts exactly 60 trainer-name characters", () => {
    expect(addGbcTrainer(build(), req({ constant: "A".repeat(60) })).ok).toBe(true);
  });

  it("refuses 61 trainer-name characters with BAD_NAME", () => {
    const result = addGbcTrainer(build(), req({ constant: "A".repeat(61) }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("BAD_NAME");
    expect("edits" in result).toBe(false);
  });

  it.each([60, 61])("enforces the class boundary at %i characters", (length) => {
    const className = "A".repeat(length);
    const constants = CONST_LINES.map((line) => line.replace("trainerclass FALKNER ;", `trainerclass ${className} ;`));
    const result = addGbcTrainer(build({}, constants), req({ from: `${className},FALKNER1` }));
    if (length === 60) expect(result.ok).toBe(true);
    else {
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe("BAD_NAME");
    }
  });
});
