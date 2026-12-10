import { describe, it, expect } from "vitest";
import { addGbaTrainer, checkGbaPostconditions } from "../../src/trainers/addGbaTrainer.js";
import type {
  AddGbaMember,
  AddGbaTrainerFiles,
  AddGbaTrainerRequest,
  AddGbaTrainerResult,
  GbaRefusalCode,
} from "../../src/trainers/addGbaTrainer.js";
import {
  readGbaOpponents,
  readGbaTrainerRows,
  readGbaParties,
} from "../../src/trainers/gbaTrainers.js";
import type { Span } from "../../src/trainers/gbaTrainers.js";

// ------------------------------------------------------------------ fixtures
// Hand-written GBA text. Defines align their values at column 32.

const OPP_PATH = "include/constants/opponents.h";
const TRAINERS_PATH = "src/data/trainers.h";
const PARTIES_PATH = "src/data/trainer_parties.h";

const OPP_BEFORE = `#define TRAINER_NONE            0
#define TRAINER_BROCK_1         1
#define TRAINER_MISTY_1         2
#define TRAINER_SAWYER_1        3
#define TRAINER_RIVAL_1         4

#define TRAINERS_COUNT          5
#define MAX_TRAINERS_COUNT      8
`;

const OPP_AFTER = `#define TRAINER_NONE            0
#define TRAINER_BROCK_1         1
#define TRAINER_MISTY_1         2
#define TRAINER_SAWYER_1        3
#define TRAINER_RIVAL_1         4

#define TRAINER_TEST_1          5
#define TRAINERS_COUNT          6
#define MAX_TRAINERS_COUNT      8
`;

// Opponents with TRAINERS_COUNT == MAX_TRAINERS_COUNT (no spare slot).
const OPP_FULL = `#define TRAINER_NONE            0
#define TRAINER_BROCK_1         1
#define TRAINER_MISTY_1         2
#define TRAINER_SAWYER_1        3
#define TRAINER_RIVAL_1         4

#define TRAINERS_COUNT          8
#define MAX_TRAINERS_COUNT      8
`;

// Opponents with TRAINERS_COUNT > MAX_TRAINERS_COUNT.
const OPP_OVER = `#define TRAINER_NONE            0
#define TRAINER_BROCK_1         1
#define TRAINER_MISTY_1         2
#define TRAINER_SAWYER_1        3
#define TRAINER_RIVAL_1         4

#define TRAINERS_COUNT          9
#define MAX_TRAINERS_COUNT      8
`;

const OPP_NO_COUNT = `#define TRAINER_NONE            0
#define TRAINER_BROCK_1         1
#define TRAINER_MISTY_1         2
#define TRAINER_SAWYER_1        3
#define TRAINER_RIVAL_1         4

#define MAX_TRAINERS_COUNT      8
`;

const OPP_NO_MAX = `#define TRAINER_NONE            0
#define TRAINER_BROCK_1         1
#define TRAINER_MISTY_1         2
#define TRAINER_SAWYER_1        3
#define TRAINER_RIVAL_1         4

#define TRAINERS_COUNT          5
`;

// A define whose id (7) is >= TRAINERS_COUNT (5): id already taken.
const OPP_ID_TAKEN = OPP_BEFORE.replace(
  "#define TRAINERS_COUNT",
  "#define TRAINER_ZED_1           7\n#define TRAINERS_COUNT",
);

const TRAINERS_WITHOUT_CLOSE = `const struct Trainer gTrainers[] = {
    [TRAINER_NONE] =
    {
        .partyFlags = 0,
        .trainerClass = TRAINER_CLASS_PKMN_TRAINER_1,
        .encounterMusic_gender = TRAINER_ENCOUNTER_MUSIC_HG_BOY_1,
        .trainerPic = TRAINER_PIC_HIKER,
        .trainerName = _(""),
        .items = {},
        .doubleBattle = FALSE,
        .aiFlags = 0,
        .partySize = 0,
        .party = {.NoItemDefaultMoves = NULL},
    },
    [TRAINER_SAWYER_1] =
    {
        .trainerClass = TRAINER_CLASS_HIKER,
        .encounterMusic_gender = TRAINER_ENCOUNTER_MUSIC_HG_SUSPICIOUS_2,
        .trainerPic = TRAINER_PIC_HIKER,
        .trainerName = _("SAWYER"),
        .items = {},
        .doubleBattle = FALSE,
        .aiFlags = AI_SCRIPT_CHECK_BAD_MOVE | AI_SCRIPT_TRY_TO_FAINT,
        .party = NO_ITEM_DEFAULT_MOVES(sParty_Sawyer1),
    },
    [TRAINER_ROCKET_1] = {
        .trainerClass = TRAINER_CLASS_TEAM_ROCKET,
        .encounterMusic_gender = TRAINER_ENCOUNTER_MUSIC_HG_BOY_1,
        .trainerPic = TRAINER_PIC_TEAM_ROCKET_GRUNT_M,
        .trainerName = _("GRUNT"),
        .items = {},
        .doubleBattle = FALSE,
        .aiFlags = 0,
        .party = NO_ITEM_CUSTOM_MOVES(sParty_Rocket1),
    },
    [TRAINER_BRENDA_1] = {
        .trainerClass = TRAINER_CLASS_PKMN_RANGER,
        .encounterMusic_gender = TRAINER_ENCOUNTER_MUSIC_FEMALE,
        .trainerPic = TRAINER_PIC_POKEMON_RANGER_F,
        .trainerName = _("BRENDA"),
        .items = {},
        .doubleBattle = FALSE,
        .aiFlags = 0,
        .party = ITEM_DEFAULT_MOVES(sParty_Brenda1),
    },
    [TRAINER_TOWER_KO_8_1] = {
        .trainerClass = TRAINER_CLASS_PKMN_RANGER,
        .encounterMusic_gender = TRAINER_ENCOUNTER_MUSIC_FEMALE | TRAINER_ENCOUNTER_MUSIC_HG_BOY_1,
        .trainerPic = TRAINER_PIC_POKEMON_RANGER_F,
        .trainerName = _("CHELSEA"),
        .items = {},
        .doubleBattle = FALSE,
        .aiFlags = 0,
        .party = ITEM_CUSTOM_MOVES(sParty_TowerKnockout8_1),
    },
`;

const TRAINERS_BEFORE = TRAINERS_WITHOUT_CLOSE + "};\n";

const PARTIES_BEFORE = `static const struct TrainerMonNoItemDefaultMoves sParty_Sawyer1[] = {
    {
    .iv = 0,
    .lvl = 21,
    .species = SPECIES_GEODUDE,
    },
};

static const struct TrainerMonNoItemCustomMoves sParty_Rocket1[] = {
    {
        .iv = 0,
        .lvl = 10,
        .species = SPECIES_RATTATA,
        .moves = {MOVE_TACKLE, MOVE_TAIL_WHIP, MOVE_QUICK_ATTACK, MOVE_BITE},
    },
};

static const struct TrainerMonItemDefaultMoves sParty_Brenda1[] = {
    {
        .iv = 0,
        .lvl = 12,
        .species = SPECIES_ZUBAT,
        .heldItem = ITEM_BERRY_JUICE,
    },
};

static const struct TrainerMonItemCustomMoves sParty_TowerKnockout8_1[] = {
    {
        .iv = 0,
        .lvl = 40,
        .species = SPECIES_MACHOP,
        .heldItem = ITEM_LEFTOVERS,
        .moves = {MOVE_KNOCK_OFF, MOVE_SUBMISSION, MOVE_BULK_UP, MOVE_FOCUS_PUNCH},
    },
};
`;

// Canonical appended arrays (one per kind), as the success edits must write them.
const PARTY_DEFAULT = `static const struct TrainerMonNoItemDefaultMoves sParty_Test1[] = {
    {
        .iv = 12,
        .lvl = 7,
        .species = SPECIES_RATTATA,
    },
};
`;

const PARTY_CUSTOM = `static const struct TrainerMonNoItemCustomMoves sParty_Test1[] = {
    {
        .iv = 0,
        .lvl = 9,
        .species = SPECIES_PIDGEY,
        .moves = {MOVE_TACKLE, MOVE_SAND_ATTACK, MOVE_GUST, MOVE_QUICK_ATTACK},
    },
};
`;

const PARTY_ITEM_DEFAULT = `static const struct TrainerMonItemDefaultMoves sParty_Test1[] = {
    {
        .iv = 31,
        .lvl = 12,
        .species = SPECIES_ZUBAT,
        .heldItem = ITEM_ORAN_BERRY,
    },
};
`;

const PARTY_ITEM_CUSTOM = `static const struct TrainerMonItemCustomMoves sParty_Test1[] = {
    {
        .iv = 31,
        .lvl = 40,
        .species = SPECIES_MACHOP,
        .heldItem = ITEM_LEFTOVERS,
        .moves = {MOVE_KNOCK_OFF, MOVE_SUBMISSION, MOVE_BULK_UP, MOVE_FOCUS_PUNCH},
    },
};
`;

// Rows copied from each source, with only the designator, name and party arg changed.
const ROW_FROM_SAWYER = `    [TRAINER_TEST_1] =
    {
        .trainerClass = TRAINER_CLASS_HIKER,
        .encounterMusic_gender = TRAINER_ENCOUNTER_MUSIC_HG_SUSPICIOUS_2,
        .trainerPic = TRAINER_PIC_HIKER,
        .trainerName = _("ALBERT"),
        .items = {},
        .doubleBattle = FALSE,
        .aiFlags = AI_SCRIPT_CHECK_BAD_MOVE | AI_SCRIPT_TRY_TO_FAINT,
        .party = NO_ITEM_DEFAULT_MOVES(sParty_Test1),
    },
`;

const ROW_FROM_ROCKET = `    [TRAINER_TEST_1] = {
        .trainerClass = TRAINER_CLASS_TEAM_ROCKET,
        .encounterMusic_gender = TRAINER_ENCOUNTER_MUSIC_HG_BOY_1,
        .trainerPic = TRAINER_PIC_TEAM_ROCKET_GRUNT_M,
        .trainerName = _("ALBERT"),
        .items = {},
        .doubleBattle = FALSE,
        .aiFlags = 0,
        .party = NO_ITEM_CUSTOM_MOVES(sParty_Test1),
    },
`;

const ROW_FROM_BRENDA = `    [TRAINER_TEST_1] = {
        .trainerClass = TRAINER_CLASS_PKMN_RANGER,
        .encounterMusic_gender = TRAINER_ENCOUNTER_MUSIC_FEMALE,
        .trainerPic = TRAINER_PIC_POKEMON_RANGER_F,
        .trainerName = _("ALBERT"),
        .items = {},
        .doubleBattle = FALSE,
        .aiFlags = 0,
        .party = ITEM_DEFAULT_MOVES(sParty_Test1),
    },
`;

const ROW_FROM_TOWER = `    [TRAINER_TEST_1] = {
        .trainerClass = TRAINER_CLASS_PKMN_RANGER,
        .encounterMusic_gender = TRAINER_ENCOUNTER_MUSIC_FEMALE | TRAINER_ENCOUNTER_MUSIC_HG_BOY_1,
        .trainerPic = TRAINER_PIC_POKEMON_RANGER_F,
        .trainerName = _("ALBERT"),
        .items = {},
        .doubleBattle = FALSE,
        .aiFlags = 0,
        .party = ITEM_CUSTOM_MOVES(sParty_Test1),
    },
`;

/** Trainers text whose last row is a NO_ITEM_DEFAULT row with the given constant and party arg. */
const ghostTrainers = (partyArg: string, constant = "TRAINER_GHOST_1") =>
  TRAINERS_WITHOUT_CLOSE +
  `    [${constant}] = {
        .trainerClass = TRAINER_CLASS_HIKER,
        .encounterMusic_gender = TRAINER_ENCOUNTER_MUSIC_HG_BOY_1,
        .trainerPic = TRAINER_PIC_HIKER,
        .trainerName = _("GHOST"),
        .items = {},
        .doubleBattle = FALSE,
        .aiFlags = 0,
        .party = NO_ITEM_DEFAULT_MOVES(${partyArg}),
    },
};
`;

const OPAQUE_PARTY = `static const struct TrainerMonNoItemDefaultMoves sParty_Opaque1[] = {
    {
    .iv = 0,
    .lvl = 5,
    .species = SPECIES_RATTATA,
    .bogus = 1,
    },
};
`;

const WEIRD_KIND_PARTY = `static const struct TrainerMonWeird sParty_Weird1[] = {
    {
    .iv = 0,
    .lvl = 5,
    .species = SPECIES_RATTATA,
    },
};
`;

const stubParty = (name: string) => `static const struct TrainerMonNoItemDefaultMoves ${name}[] = {
    {
        .iv = 0,
        .lvl = 5,
        .species = SPECIES_PIDGEY,
    },
};
`;

// ------------------------------------------------------------------ helpers

const slice = (text: string, s: Span) => text.slice(s.start, s.end);

const files = (over: Partial<AddGbaTrainerFiles> = {}): AddGbaTrainerFiles => ({
  opponents: { path: OPP_PATH, text: OPP_BEFORE },
  trainers: { path: TRAINERS_PATH, text: TRAINERS_BEFORE },
  parties: { path: PARTIES_PATH, text: PARTIES_BEFORE },
  ...over,
});

const SAWYER_DEFAULT_PARTY: AddGbaMember[] = [{ species: "SPECIES_RATTATA", lvl: 7, iv: 12 }];

const req = (over: Partial<AddGbaTrainerRequest> = {}): AddGbaTrainerRequest => ({
  from: "TRAINER_SAWYER_1",
  constant: "TRAINER_TEST_1",
  name: "ALBERT",
  party: SAWYER_DEFAULT_PARTY,
  ...over,
});

function okOf(r: AddGbaTrainerResult): Extract<AddGbaTrainerResult, { ok: true }> {
  if (!r.ok) throw new Error(`expected success, got ${r.code}: ${r.message}`);
  return r;
}

function expectRefusal(r: AddGbaTrainerResult, code: GbaRefusalCode) {
  expect(r.ok).toBe(false);
  if (r.ok) return;
  expect(r.code).toBe(code);
}

/** One successful case per party kind; the source row decides the kind. */
const KINDS: { kind: string; from: string; struct: string; party: AddGbaMember[] }[] = [
  {
    kind: "NO_ITEM_DEFAULT_MOVES",
    from: "TRAINER_SAWYER_1",
    struct: "TrainerMonNoItemDefaultMoves",
    party: [{ species: "SPECIES_RATTATA", lvl: 7, iv: 12 }],
  },
  {
    kind: "NO_ITEM_CUSTOM_MOVES",
    from: "TRAINER_ROCKET_1",
    struct: "TrainerMonNoItemCustomMoves",
    party: [
      {
        species: "SPECIES_PIDGEY",
        lvl: 9,
        iv: 0,
        moves: ["MOVE_TACKLE", "MOVE_SAND_ATTACK", "MOVE_GUST", "MOVE_QUICK_ATTACK"],
      },
    ],
  },
  {
    kind: "ITEM_DEFAULT_MOVES",
    from: "TRAINER_BRENDA_1",
    struct: "TrainerMonItemDefaultMoves",
    party: [{ species: "SPECIES_ZUBAT", lvl: 12, iv: 31, heldItem: "ITEM_ORAN_BERRY" }],
  },
  {
    kind: "ITEM_CUSTOM_MOVES",
    from: "TRAINER_TOWER_KO_8_1",
    struct: "TrainerMonItemCustomMoves",
    party: [
      {
        species: "SPECIES_MACHOP",
        lvl: 40,
        iv: 31,
        heldItem: "ITEM_LEFTOVERS",
        moves: ["MOVE_KNOCK_OFF", "MOVE_SUBMISSION", "MOVE_BULK_UP", "MOVE_FOCUS_PUNCH"],
      },
    ],
  },
];

// ------------------------------------------------------------------ success

describe("addGbaTrainer: success edits", () => {
  it("NO_ITEM_DEFAULT_MOVES: two-line source row, party appended in canonical form", () => {
    const r = okOf(addGbaTrainer(files(), req()));
    expect(r.newId).toBe(5);
    expect(r.define).toBe("TRAINER_TEST_1");
    expect(r.partyName).toBe("sParty_Test1");
    expect(r.edits.map((e) => e.path)).toEqual([OPP_PATH, TRAINERS_PATH, PARTIES_PATH]);
    expect(r.edits[0]!.before).toBe(OPP_BEFORE);
    expect(r.edits[1]!.before).toBe(TRAINERS_BEFORE);
    expect(r.edits[2]!.before).toBe(PARTIES_BEFORE);
    expect(r.edits[0]!.after).toBe(OPP_AFTER);
    expect(r.edits[1]!.after).toBe(TRAINERS_WITHOUT_CLOSE + ROW_FROM_SAWYER + "};\n");
    expect(r.edits[2]!.after).toBe(PARTIES_BEFORE + "\n" + PARTY_DEFAULT);
  });

  it("NO_ITEM_CUSTOM_MOVES: one-line source row, four moves written as one braced list", () => {
    const k = KINDS[1]!;
    const r = okOf(addGbaTrainer(files(), req({ from: k.from, party: k.party })));
    expect(r.newId).toBe(5);
    expect(r.partyName).toBe("sParty_Test1");
    expect(r.edits[0]!.after).toBe(OPP_AFTER);
    expect(r.edits[1]!.after).toBe(TRAINERS_WITHOUT_CLOSE + ROW_FROM_ROCKET + "};\n");
    expect(r.edits[2]!.after).toBe(PARTIES_BEFORE + "\n" + PARTY_CUSTOM);
  });

  it("ITEM_DEFAULT_MOVES: one-line source row, heldItem written for the member", () => {
    const k = KINDS[2]!;
    const r = okOf(addGbaTrainer(files(), req({ from: k.from, party: k.party })));
    expect(r.newId).toBe(5);
    expect(r.partyName).toBe("sParty_Test1");
    expect(r.edits[0]!.after).toBe(OPP_AFTER);
    expect(r.edits[1]!.after).toBe(TRAINERS_WITHOUT_CLOSE + ROW_FROM_BRENDA + "};\n");
    expect(r.edits[2]!.after).toBe(PARTIES_BEFORE + "\n" + PARTY_ITEM_DEFAULT);
  });

  it("ITEM_CUSTOM_MOVES: source row with a | union music value is copied verbatim apart from name and party", () => {
    const k = KINDS[3]!;
    const r = okOf(addGbaTrainer(files(), req({ from: k.from, party: k.party })));
    expect(r.newId).toBe(5);
    expect(r.partyName).toBe("sParty_Test1");
    expect(r.edits[0]!.after).toBe(OPP_AFTER);
    expect(r.edits[1]!.after).toBe(TRAINERS_WITHOUT_CLOSE + ROW_FROM_TOWER + "};\n");
    expect(r.edits[2]!.after).toBe(PARTIES_BEFORE + "\n" + PARTY_ITEM_CUSTOM);
  });
});

// ------------------------------------------------------------ derived names

describe("addGbaTrainer: derived party name", () => {
  it("derives sParty_TowerKo73 from TRAINER_TOWER_KO_7_3", () => {
    const r = okOf(addGbaTrainer(files(), req({ constant: "TRAINER_TOWER_KO_7_3" })));
    expect(r.partyName).toBe("sParty_TowerKo73");
  });

  it("adds suffix _2 when the derived name is taken, then _3", () => {
    const one = PARTIES_BEFORE + "\n" + stubParty("sParty_Test1");
    const r1 = okOf(addGbaTrainer(files({ parties: { path: PARTIES_PATH, text: one } }), req()));
    expect(r1.partyName).toBe("sParty_Test1_2");

    const two = one + "\n" + stubParty("sParty_Test1_2");
    const r2 = okOf(addGbaTrainer(files({ parties: { path: PARTIES_PATH, text: two } }), req()));
    expect(r2.partyName).toBe("sParty_Test1_3");
  });

  it("always derives the party name even when an untyped caller supplies an override", () => {
    const request = { ...req(), partyName: "sParty_Albert" };
    const r = okOf(addGbaTrainer(files(), request));
    expect(r.partyName).toBe("sParty_Test1");
    expect(r.edits[2]!.after).toContain("sParty_Test1[]");
    expect(r.edits[2]!.after).not.toContain("sParty_Albert");
    const taken = files({ parties: { path: PARTIES_PATH, text: PARTIES_BEFORE + stubParty("sParty_Test1") } });
    expect(okOf(addGbaTrainer(taken, request)).partyName).toBe("sParty_Test1_2");
  });

  it("reserves identifiers in non-trainer arrays and comments", () => {
    const text = PARTIES_BEFORE + "\nstatic const u8 sParty_New[] = { 0 };\n/* sParty_New_2 */\n";
    const r = okOf(addGbaTrainer(files({ parties: { path: PARTIES_PATH, text } }), req({ constant: "TRAINER_NEW" })));
    expect(r.partyName).toBe("sParty_New_3");
    expect(r.edits[2]!.after.match(/\bsParty_New\[\]/g)).toHaveLength(1);
  });

  it("suffixes a derived party name reserved by a non-trainer array", () => {
    const text = PARTIES_BEFORE + "\nstatic const u8 sParty_New[] = { 0 };\n";
    const r = okOf(addGbaTrainer(files({ parties: { path: PARTIES_PATH, text } }), req({ constant: "TRAINER_NEW" })));
    expect(r.partyName).toBe("sParty_New_2");
    expect(r.edits[2]!.after.match(/\bsParty_New\[\]/g)).toHaveLength(1);
  });
});

// ------------------------------------------------------------------ CRLF

describe("addGbaTrainer: CRLF files", () => {
  it("keeps \\r\\n terminators in inserted text when opponents and parties use CRLF", () => {
    const f = files({
      opponents: { path: OPP_PATH, text: OPP_BEFORE.replace(/\n/g, "\r\n") },
      parties: { path: PARTIES_PATH, text: PARTIES_BEFORE.replace(/\n/g, "\r\n") },
    });
    const r = okOf(addGbaTrainer(f, req()));
    expect(r.edits[0]!.after).toBe(OPP_AFTER.replace(/\n/g, "\r\n"));
    expect(r.edits[2]!.after).toBe((PARTIES_BEFORE + "\n" + PARTY_DEFAULT).replace(/\n/g, "\r\n"));
    expect(r.edits[0]!.after).not.toMatch(/(^|[^\r])\n/);
    expect(r.edits[2]!.after).not.toMatch(/(^|[^\r])\n/);
  });
});

// ------------------------------------------------------------ refusals

describe("addGbaTrainer: refusals", () => {
  it("NO_TRAINER_SLOT when TRAINERS_COUNT equals MAX_TRAINERS_COUNT", () => {
    const r = addGbaTrainer(files({ opponents: { path: OPP_PATH, text: OPP_FULL } }), req());
    expectRefusal(r, "NO_TRAINER_SLOT");
  });

  it("NO_TRAINER_SLOT when TRAINERS_COUNT is above MAX_TRAINERS_COUNT", () => {
    const r = addGbaTrainer(files({ opponents: { path: OPP_PATH, text: OPP_OVER } }), req());
    expectRefusal(r, "NO_TRAINER_SLOT");
  });

  it.each([
    ["trainersParty is present", { trainersParty: "text" }],
    ["TRAINERS_COUNT is missing", { opponents: { path: OPP_PATH, text: OPP_NO_COUNT } }],
    ["MAX_TRAINERS_COUNT is missing", { opponents: { path: OPP_PATH, text: OPP_NO_MAX } }],
    ["an existing define id >= TRAINERS_COUNT", { opponents: { path: OPP_PATH, text: OPP_ID_TAKEN } }],
    ["gTrainers has no closing };", { trainers: { path: TRAINERS_PATH, text: TRAINERS_WITHOUT_CLOSE } }],
  ] as [string, Partial<AddGbaTrainerFiles>][])("UNSUPPORTED_LAYOUT when %s", (_label, over) => {
    expectRefusal(addGbaTrainer(files(over), req()), "UNSUPPORTED_LAYOUT");
  });

  it("NAME_TAKEN when the constant is already a define", () => {
    expectRefusal(addGbaTrainer(files(), req({ constant: "TRAINER_MISTY_1" })), "NAME_TAKEN");
  });

  it("NAME_TAKEN when the constant is already a row designator", () => {
    expectRefusal(addGbaTrainer(files(), req({ constant: "TRAINER_ROCKET_1" })), "NAME_TAKEN");
  });

  it.each([
    ["constant is lowercase", { constant: "trainer_x" }],
    ["constant is TRAINER_a", { constant: "TRAINER_a" }],
    ["name is 11 characters", { name: "ABCDEFGHIJK" }],
    ["name is empty", { name: "" }],
    ["name contains a double quote", { name: 'AL"BERT' }],
    ["name contains a backslash", { name: "AL\\BERT" }],
    ["name contains a line break", { name: "AL\nBERT" }],
    ["name contains lower-case letters", { name: "Albert" }],
    ["name contains a dollar sign", { name: "AL$BERT" }],
  ] as [string, Partial<AddGbaTrainerRequest>][])("BAD_NAME when %s", (_label, over) => {
    expectRefusal(addGbaTrainer(files(), req(over)), "BAD_NAME");
  });

  it("SOURCE_UNSUPPORTED when from is not a row designator", () => {
    expectRefusal(addGbaTrainer(files(), req({ from: "TRAINER_UNKNOWN_9" })), "SOURCE_UNSUPPORTED");
  });

  it("SOURCE_UNSUPPORTED when the source row is opaque (missing field)", () => {
    const full = ghostTrainers("sParty_Sawyer1", "TRAINER_BADROW_1");
    const needle = "        .items = {},\n";
    const at = full.lastIndexOf(needle); // the ghost row is the last row
    expect(at).toBeGreaterThan(0);
    const bad = full.slice(0, at) + full.slice(at + needle.length);
    const r = addGbaTrainer(
      files({ trainers: { path: TRAINERS_PATH, text: bad } }),
      req({ from: "TRAINER_BADROW_1" }),
    );
    expectRefusal(r, "SOURCE_UNSUPPORTED");
  });

  it("SOURCE_UNSUPPORTED when the source party array is missing", () => {
    const r = addGbaTrainer(
      files({ trainers: { path: TRAINERS_PATH, text: ghostTrainers("sParty_Missing1") } }),
      req({ from: "TRAINER_GHOST_1" }),
    );
    expectRefusal(r, "SOURCE_UNSUPPORTED");
  });

  it("SOURCE_UNSUPPORTED when the source party array is opaque", () => {
    const r = addGbaTrainer(
      files({
        trainers: { path: TRAINERS_PATH, text: ghostTrainers("sParty_Opaque1") },
        parties: { path: PARTIES_PATH, text: PARTIES_BEFORE + "\n" + OPAQUE_PARTY },
      }),
      req({ from: "TRAINER_GHOST_1" }),
    );
    expectRefusal(r, "SOURCE_UNSUPPORTED");
  });

  it("SOURCE_UNSUPPORTED when the source party kind is not one of the four", () => {
    const r = addGbaTrainer(
      files({
        trainers: { path: TRAINERS_PATH, text: ghostTrainers("sParty_Weird1") },
        parties: { path: PARTIES_PATH, text: PARTIES_BEFORE + "\n" + WEIRD_KIND_PARTY },
      }),
      req({ from: "TRAINER_GHOST_1" }),
    );
    expectRefusal(r, "SOURCE_UNSUPPORTED");
  });

  it("SOURCE_UNSUPPORTED when the source row's party macro disagrees with its party array's struct", () => {
    const full = ghostTrainers("sParty_Sawyer1"), needle = "NO_ITEM_DEFAULT_MOVES(sParty_Sawyer1)";
    const at = full.lastIndexOf(needle); // the ghost row is the last row
    expect(at).toBeGreaterThan(0);
    const mismatched = full.slice(0, at) + "ITEM_CUSTOM_MOVES(sParty_Sawyer1)" + full.slice(at + needle.length);
    const r = addGbaTrainer(
      files({ trainers: { path: TRAINERS_PATH, text: mismatched } }),
      req({ from: "TRAINER_GHOST_1" }),
    );
    expectRefusal(r, "SOURCE_UNSUPPORTED");
  });

  const SAWYER_FROM = "TRAINER_SAWYER_1";
  const ok1 ={ species: "SPECIES_RATTATA", lvl: 7, iv: 12 };
  const BAD_PARTY_CASES: { label: string; from: string; party: AddGbaMember[] }[] = [
    { label: "size 0", from: SAWYER_FROM, party: [] },
    { label: "size 7", from: SAWYER_FROM, party: Array.from({ length: 7 }, () => ({ ...ok1 })) },
    { label: "lvl 0", from: SAWYER_FROM, party: [{ ...ok1, lvl: 0 }] },
    { label: "lvl 101", from: SAWYER_FROM, party: [{ ...ok1, lvl: 101 }] },
    { label: "iv 256", from: SAWYER_FROM, party: [{ ...ok1, iv: 256 }] },
    { label: "iv -1", from: SAWYER_FROM, party: [{ ...ok1, iv: -1 }] },
    {
      label: "ITEM kind without heldItem",
      from: "TRAINER_BRENDA_1",
      party: [{ species: "SPECIES_ZUBAT", lvl: 12, iv: 31 }],
    },
    {
      label: "NO_ITEM kind with heldItem",
      from: SAWYER_FROM,
      party: [{ ...ok1, heldItem: "ITEM_POTION" }],
    },
    {
      label: "CUSTOM kind with 3 moves",
      from: "TRAINER_ROCKET_1",
      party: [{ species: "SPECIES_PIDGEY", lvl: 9, iv: 0, moves: ["MOVE_TACKLE", "MOVE_GUST", "MOVE_QUICK_ATTACK"] }],
    },
    {
      label: "DEFAULT kind with moves",
      from: SAWYER_FROM,
      party: [{ ...ok1, moves: ["MOVE_TACKLE", "MOVE_GUST", "MOVE_QUICK_ATTACK", "MOVE_BITE"] }],
    },
    { label: "lowercase species", from: SAWYER_FROM, party: [{ ...ok1, species: "species_rattata" }] },
  ];

  it.each(BAD_PARTY_CASES)("BAD_PARTY when $label", ({ from, party }) => {
    expectRefusal(addGbaTrainer(files(), req({ from, party })), "BAD_PARTY");
  });
});

// ------------------------------------------------------- round trip, purity

describe("addGbaTrainer: round trip through the readers", () => {
  it.each(KINDS)("$kind: after texts read back as the old data plus one define, row and party", (k) => {
    const r = okOf(addGbaTrainer(files(), req({ from: k.from, party: k.party })));
    const [oppAfter, trAfter, parAfter] = r.edits.map((e) => e.after) as [string, string, string];

    // opponents: exactly one new define, old defines untouched
    const o0 = readGbaOpponents(OPP_BEFORE);
    const o1 = readGbaOpponents(oppAfter);
    expect(o1.trainers.map((d) => [d.name, d.id])).toEqual([
      ...o0.trainers.map((d) => [d.name, d.id]),
      ["TRAINER_TEST_1", 5],
    ]);
    expect(o1.trainersCount?.value).toBe(6);
    o0.trainers.forEach((d, i) => expect(slice(oppAfter, o1.trainers[i]!.span)).toBe(slice(OPP_BEFORE, d.span)));

    // trainers: exactly one new row, old rows keep their text
    const t0 = readGbaTrainerRows(TRAINERS_BEFORE);
    const t1 = readGbaTrainerRows(trAfter);
    expect(t1.rows.map((row) => row.constant)).toEqual([...t0.rows.map((row) => row.constant), "TRAINER_TEST_1"]);
    t0.rows.forEach((row, i) => expect(slice(trAfter, t1.rows[i]!.span)).toBe(slice(TRAINERS_BEFORE, row.span)));
    const src = t0.rows.find((row) => row.constant === k.from)!.fields!;
    const added = t1.rows[t1.rows.length - 1]!.fields!;
    expect(added.trainerName).toBe("ALBERT");
    expect(added.partyArg).toBe("sParty_Test1");
    expect(added.partyMacro).toBe(src.partyMacro);
    expect({
      trainerClass: added.trainerClass,
      encounterMusicGender: added.encounterMusicGender,
      trainerPic: added.trainerPic,
      items: added.items,
      doubleBattle: added.doubleBattle,
      aiFlags: added.aiFlags,
    }).toEqual({
      trainerClass: src.trainerClass,
      encounterMusicGender: src.encounterMusicGender,
      trainerPic: src.trainerPic,
      items: src.items,
      doubleBattle: src.doubleBattle,
      aiFlags: src.aiFlags,
    });

    // parties: exactly one new party with the request's members, old parties untouched
    const p0 = readGbaParties(PARTIES_BEFORE).parties;
    const p1 = readGbaParties(parAfter).parties;
    expect(p1.map((p) => p.name)).toEqual([...p0.map((p) => p.name), "sParty_Test1"]);
    p0.forEach((p, i) => expect(slice(parAfter, p1[i]!.span)).toBe(slice(PARTIES_BEFORE, p.span)));
    const np = p1[p1.length - 1]!;
    expect(np.kind).toBe(k.kind);
    expect(np.structName).toBe(k.struct);
    expect(np.members.map((m) => ({ iv: m.iv, lvl: m.lvl, species: m.species, heldItem: m.heldItem, moves: m.moves }))).toEqual(
      k.party.map((m) => ({
        iv: m.iv,
        lvl: m.lvl,
        species: m.species,
        heldItem: m.heldItem ?? null,
        moves: m.moves ?? null,
      })),
    );
  });
});

describe("addGbaTrainer: purity", () => {
  it("does not mutate its inputs", () => {
    const f = files();
    const q = req({ party: [{ species: "SPECIES_RATTATA", lvl: 7, iv: 12 }] });
    const snapF = JSON.parse(JSON.stringify(f));
    const snapQ = JSON.parse(JSON.stringify(q));
    addGbaTrainer(f, q);
    expect(f).toEqual(snapF);
    expect(q).toEqual(snapQ);
  });

  it("never throws on garbage input and refuses instead", () => {
    const emptyOpp = files({ opponents: { path: OPP_PATH, text: "" } });
    expect(() => addGbaTrainer(emptyOpp, req())).not.toThrow();
    expect(addGbaTrainer(emptyOpp, req()).ok).toBe(false);

    const junk = files({ trainers: { path: TRAINERS_PATH, text: "\u0000}{{ \"" } });
    expect(() => addGbaTrainer(junk, req())).not.toThrow();

    const noParty = req({ party: null as unknown as AddGbaMember[] });
    expect(() => addGbaTrainer(files(), noParty)).not.toThrow();

    const noFrom = req({ from: "" });
    expect(() => addGbaTrainer(files(), noFrom)).not.toThrow();
    expect(addGbaTrainer(files(), noFrom).ok).toBe(false);
  });
});

// ------------------------------------------------------------ review round 1

describe("addGbaTrainer: review round 1 hardening", () => {
  const withTrainers = (text: string) => files({ trainers: { path: TRAINERS_PATH, text } });

  it("never throws on a non-string `from` (returns SOURCE_UNSUPPORTED)", () => {
    const weird = req({ from: { toString: null } as unknown as string });
    expect(() => addGbaTrainer(files(), weird)).not.toThrow();
    expectRefusal(addGbaTrainer(files(), weird), "SOURCE_UNSUPPORTED");
  });

  it("aligns the new define with the closest preceding TRAINER define even when that one is opaque", () => {
    const alias = "#define TRAINER_ALIAS_1" + " ".repeat(40 - "#define TRAINER_ALIAS_1".length) + "TRAINER_SAWYER_1\n";
    const before = OPP_BEFORE.replace("#define TRAINERS_COUNT          5\n", alias + "#define TRAINERS_COUNT          5\n");
    expect(before).not.toBe(OPP_BEFORE);
    const r = okOf(addGbaTrainer(files({ opponents: { path: OPP_PATH, text: before } }), req()));
    const want = before.replace(
      "#define TRAINERS_COUNT          5\n",
      "#define TRAINER_TEST_1" + " ".repeat(40 - "#define TRAINER_TEST_1".length) + "5\n#define TRAINERS_COUNT          6\n",
    );
    expect(r.edits[0]!.after).toBe(want);
  });

  it("NO_TRAINER_SLOT message names MAX_TRAINERS_COUNT and says to raise it by hand", () => {
    const r = addGbaTrainer(files({ opponents: { path: OPP_PATH, text: OPP_FULL } }), req());
    expectRefusal(r, "NO_TRAINER_SLOT");
    if (r.ok) return;
    expect(r.message).toBe("all spare trainer ids are used (TRAINERS_COUNT is 8, MAX_TRAINERS_COUNT is 8); raising MAX_TRAINERS_COUNT shifts every system and region flag, so do it by hand");
  });

  it("UNSUPPORTED_LAYOUT when the last gTrainers row has no trailing comma", () => {
    const text = TRAINERS_BEFORE.replace(/    \},\n\};\n$/, "    }\n};\n");
    expect(text).not.toBe(TRAINERS_BEFORE);
    expectRefusal(addGbaTrainer(withTrainers(text), req()), "UNSUPPORTED_LAYOUT");
  });

  it("UNSUPPORTED_LAYOUT when the closing `};` shares a line with the last row's brace", () => {
    const text = TRAINERS_BEFORE.replace(/    \},\n\};\n$/, "    }, };\n");
    expect(text).not.toBe(TRAINERS_BEFORE);
    expectRefusal(addGbaTrainer(withTrainers(text), req()), "UNSUPPORTED_LAYOUT");
  });

  it("SOURCE_UNSUPPORTED when the source designator is preceded by an unmatched comment end on its line", () => {
    const text = TRAINERS_BEFORE.replace("    [TRAINER_SAWYER_1]", "/* note\n */ [TRAINER_SAWYER_1]");
    expect(text).not.toBe(TRAINERS_BEFORE);
    expectRefusal(addGbaTrainer(withTrainers(text), req()), "SOURCE_UNSUPPORTED");
  });

  it("UNSUPPORTED_LAYOUT when TRAINERS_COUNT + 1 is not a safe integer", () => {
    const big =
      "#define TRAINER_NONE            0\n\n#define TRAINERS_COUNT          9007199254740992\n#define MAX_TRAINERS_COUNT      9007199254740994\n";
    expectRefusal(addGbaTrainer(files({ opponents: { path: OPP_PATH, text: big } }), req()), "UNSUPPORTED_LAYOUT");
  });

  it("UNSUPPORTED_LAYOUT when a file path is not a string", () => {
    const bad = files({ opponents: { path: 42 as unknown as string, text: OPP_BEFORE } });
    expectRefusal(addGbaTrainer(bad, req()), "UNSUPPORTED_LAYOUT");
  });

  it("refusal precedence: NO_TRAINER_SLOT beats BAD_NAME; NAME_TAKEN beats a missing source", () => {
    const full = files({ opponents: { path: OPP_PATH, text: OPP_FULL } });
    expectRefusal(addGbaTrainer(full, req({ name: "" })), "NO_TRAINER_SLOT");
    expectRefusal(addGbaTrainer(files(), req({ constant: "TRAINER_BROCK_1", from: "TRAINER_NOPE" })), "NAME_TAKEN");
  });

  it("keeps CRLF in the inserted trainers.h row when trainers.h uses CRLF", () => {
    const crlf = (s: string) => s.replace(/\n/g, "\r\n");
    const r = okOf(addGbaTrainer(withTrainers(crlf(TRAINERS_BEFORE)), req()));
    expect(r.edits[1]!.after).toBe(crlf(TRAINERS_WITHOUT_CLOSE + ROW_FROM_SAWYER + "};\n"));
  });

  it("UNSUPPORTED_LAYOUT when TRAINERS_COUNT shares its line with a comment end (insert would land in a comment)", () => {
    const line = "#define TRAINERS_COUNT          5\n";
    const text = OPP_BEFORE.replace(line, "/* note\n */ " + line);
    expect(text).not.toBe(OPP_BEFORE);
    expectRefusal(addGbaTrainer(files({ opponents: { path: OPP_PATH, text } }), req()), "UNSUPPORTED_LAYOUT");
  });
});

describe("addGbaTrainer: identifier length contract", () => {
  it("accepts exactly 120 suffix characters", () => {
    expect(addGbaTrainer(files(), req({ constant: "TRAINER_" + "A".repeat(120) })).ok).toBe(true);
  });

  it("refuses 121 suffix characters with BAD_NAME", () => {
    expectRefusal(addGbaTrainer(files(), req({ constant: "TRAINER_" + "A".repeat(121) })), "BAD_NAME");
  });

  it("keeps upper-case digits, spaces and existing punctuation valid", () => {
    expect(addGbaTrainer(files(), req({ name: "A 1.'-!?" })).ok).toBe(true);
  });
});

describe("checkGbaPostconditions", () => {
  const after = (): AddGbaTrainerFiles => files({
    opponents: { path: OPP_PATH, text: OPP_AFTER },
    trainers: { path: TRAINERS_PATH, text: TRAINERS_WITHOUT_CLOSE + ROW_FROM_SAWYER + "};\n" },
    parties: { path: PARTIES_PATH, text: PARTIES_BEFORE + "\n" + PARTY_DEFAULT },
  });
  const derived = { constant: "TRAINER_TEST_1", partyName: "sParty_Test1" };

  it("accepts all five postconditions", () => {
    expect(checkGbaPostconditions(files(), after(), derived)).toBeUndefined();
  });

  it.each([
    ["new define has the old count", "opponents", "TRAINER_TEST_1          5", "TRAINER_TEST_1          4", "new trainer define"],
    ["new define is present", "opponents", "#define TRAINER_TEST_1          5", "", "new trainer define"],
    ["count increments", "opponents", "TRAINERS_COUNT          6", "TRAINERS_COUNT          5", "TRAINERS_COUNT"],
    ["maximum is unchanged", "opponents", "MAX_TRAINERS_COUNT      8", "MAX_TRAINERS_COUNT      9", "MAX_TRAINERS_COUNT"],
    ["new row is present", "trainers", "[TRAINER_TEST_1]", "[TRAINER_OTHER]", "trainer row"],
    ["row references the derived party", "trainers", "NO_ITEM_DEFAULT_MOVES(sParty_Test1)", "NO_ITEM_DEFAULT_MOVES(sParty_Other)", "trainer row"],
    ["new party is present", "parties", "sParty_Test1[]", "sParty_Other[]", "party array"],
  ] as const)("rejects corruption: %s", (_label, file, from, to, problem) => {
    const corrupted = after();
    expect(corrupted[file].text).toContain(from);
    corrupted[file].text = corrupted[file].text.replace(from, to);
    expect(checkGbaPostconditions(files(), corrupted, derived)).toContain(problem);
  });
});
