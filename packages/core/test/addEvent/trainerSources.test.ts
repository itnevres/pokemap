import { afterEach, describe, expect, it } from "vitest";
import { gbaNewTrainerBlocked, gbaPartyLists, gbaTrainerSources, loadGbaEventOptions, trainerHeadroomOf } from "../../src/addEvent/gbaOptions.js";
import { gbcNewTrainerBlocked, gbcPartyLists, gbcTrainerSources, loadGbcEventOptions } from "../../src/addEvent/gbcOptions.js";
import { copyableOf, guardedSources } from "../../src/addEvent/sources.js";
import { GBA_OPPONENTS, L, gbaFiles, gbcFiles, makeRoot, removeRoots } from "../helpers/trainerFixtures.js";

// Plan 19-5 (spec N4, N10): species and move lists, and which trainers can be copied, from synthetic project roots.
// No subject repo is read, so none of these tests skips in CI.

afterEach(removeRoots);

const reasonOf = (sources: ReturnType<typeof gbaTrainerSources>, id: string): string => {
  const copyable = copyableOf(sources, id);
  if (copyable === true || copyable === undefined) throw new Error(`${id} is copyable`);
  return copyable.reason;
};

// ------------------------------------------------------------------ GBA

describe("gbaPartyLists", () => {
  const speciesH = L(
    "#define SPECIES_NONE 0", "#define SPECIES_BULBASAUR 1", "#define SPECIES_IVYSAUR 2", "#define SPECIES_OLD_UNOWN_B 3",
    "#define SPECIES_EGG 4", "#define NUM_SPECIES SPECIES_EGG", "#define SPECIES_UNOWN_B (NUM_SPECIES + 1)",
    "#define SPECIES_SHINY_TAG (SPECIES_UNOWN_B + 1)");
  const movesH = L(
    "#define MOVE_NONE 0", "#define MOVE_POUND 1", "#define MOVE_KARATE_CHOP 2", "#define MOVES_COUNT 3",
    "#define MOVE_POUND_ALIAS MOVE_POUND", "#define MOVE_UNAVAILABLE 0xFFFF");

  it("reads species and moves from the project's own headers, stopping at NUM_SPECIES and MOVES_COUNT", () => {
    const root = makeRoot({ "include/constants/species.h": speciesH, "include/constants/moves.h": movesH });
    expect(gbaPartyLists(root)).toEqual({
      species: ["SPECIES_BULBASAUR", "SPECIES_IVYSAUR"],
      moves: ["MOVE_NONE", "MOVE_POUND", "MOVE_KARATE_CHOP"],
    });
  });

  it("does not throw on a missing header or end marker: empty lists and a newTrainerBlocked reason naming the problem (F10)", () => {
    const missing = gbaPartyLists(makeRoot({}));
    expect(missing).toMatchObject({ species: [], moves: [] });
    expect(missing.newTrainerBlocked).toMatch(/species\.h/);
    const noMarker = makeRoot({ "include/constants/species.h": speciesH, "include/constants/moves.h": "#define MOVE_NONE 0\n" });
    const broken = gbaPartyLists(noMarker);
    expect(broken).toMatchObject({ species: [], moves: [] });
    expect(broken.newTrainerBlocked).toMatch(/moves\.h.*MOVES_COUNT/);
  });

  it("a broken list file leaves loadGbaEventOptions working, with empty lists and a named blocked reason (F10)", () => {
    const root = makeRoot(gbaFiles({
      "data/maps/map_groups.json": '{"group_order":["gMapGroup_A"],"gMapGroup_A":["Route1"]}',
      "include/constants/global.h": "#define OBJECT_EVENT_TEMPLATES_COUNT 64\n",
      "include/constants/event_objects.h": "#define OBJ_EVENT_GFX_X 0\n",
      "include/constants/items.h": L("#define ITEM_NONE 0", "#define ITEMS_COUNT 1"),
      "include/constants/secret_bases.h": "\n",
      "include/constants/flags.h": "#define FLAG_A 1\n",
      "include/constants/vars.h": "#define VAR_A 1\n",
      "include/constants/moves.h": movesH,
    }));
    const options = loadGbaEventOptions(root);
    expect(options.species).toEqual([]);
    expect(options.moves).toEqual([]);
    expect(options.maps).toEqual(["Route1"]);
    expect(options.newTrainerBlocked).toMatch(/species\.h/);
  });
});

describe("gbaNewTrainerBlocked (N3, F07)", () => {
  it("is undefined for a supported layout", () => {
    expect(gbaNewTrainerBlocked(makeRoot(gbaFiles()))).toBeUndefined();
  });
  it("names trainers.party", () => {
    expect(gbaNewTrainerBlocked(makeRoot(gbaFiles({ "src/data/trainers.party": "=== TRAINER_SAWYER_1 ===\n" })))).toMatch(/trainers\.party/);
  });
  it("names a missing trainers.h or trainer_parties.h", () => {
    expect(gbaNewTrainerBlocked(makeRoot({ "include/constants/opponents.h": GBA_OPPONENTS }))).toMatch(/trainers\.h/);
    const { "src/data/trainer_parties.h": _parties, ...noParties } = gbaFiles();
    expect(gbaNewTrainerBlocked(makeRoot(noParties))).toMatch(/trainer_parties\.h/);
  });
  it("names a missing opponents.h", () => {
    const { "include/constants/opponents.h": _opponents, ...noOpponents } = gbaFiles();
    expect(gbaNewTrainerBlocked(makeRoot(noOpponents))).toMatch(/opponents\.h/);
  });
  it("names a missing TRAINERS_COUNT or MAX_TRAINERS_COUNT", () => {
    expect(gbaNewTrainerBlocked(makeRoot(gbaFiles({ "include/constants/opponents.h": L("#define TRAINER_NONE 0", "#define MAX_TRAINERS_COUNT 855") })))).toMatch(/TRAINERS_COUNT.*missing/);
    expect(gbaNewTrainerBlocked(makeRoot(gbaFiles({ "include/constants/opponents.h": L("#define TRAINER_NONE 0", "#define TRAINERS_COUNT 6") })))).toMatch(/MAX_TRAINERS_COUNT.*missing/);
  });
  it("names a TRAINERS_COUNT that is not a plain decimal define (FireRed-style header)", () => {
    const opponents = L("#define TRAINER_NONE 0", "#define TRAINERS_COUNT 0x10", "#define MAX_TRAINERS_COUNT 855");
    expect(gbaNewTrainerBlocked(makeRoot(gbaFiles({ "include/constants/opponents.h": opponents })))).toMatch(/TRAINERS_COUNT.*hex/);
  });
});

describe("trainerHeadroomOf (N6)", () => {
  const opponents = (count: string, max: string) => L("#define TRAINER_NONE 0", `#define TRAINERS_COUNT ${count}`, `#define MAX_TRAINERS_COUNT ${max}`);
  it("is MAX_TRAINERS_COUNT minus TRAINERS_COUNT", () => {
    expect(trainerHeadroomOf(makeRoot({ "include/constants/opponents.h": opponents("855", "864") }))).toEqual({ trainerHeadroom: 9 });
    expect(trainerHeadroomOf(makeRoot({ "include/constants/opponents.h": opponents("864", "864") }))).toEqual({ trainerHeadroom: 0 });
  });
  it("is absent, not 0, when the pair is missing, not decimal or the file is gone", () => {
    expect(trainerHeadroomOf(makeRoot({ "include/constants/opponents.h": L("#define MAX_TRAINERS_COUNT 768") }))).toEqual({});
    expect(trainerHeadroomOf(makeRoot({ "include/constants/opponents.h": opponents("0x10", "864") }))).toEqual({});
    expect(trainerHeadroomOf(makeRoot({}))).toEqual({});
  });
});

describe("gbaTrainerSources", () => {
  it("returns the party and kind of a copyable row, in the shape the add patcher takes", () => {
    const src = gbaTrainerSources(makeRoot(gbaFiles()));
    expect(src.get("TRAINER_SAWYER_1")).toEqual({
      family: "gba", id: "TRAINER_SAWYER_1", kind: "NO_ITEM_DEFAULT_MOVES",
      members: [{ species: "SPECIES_GEODUDE", lvl: 21, iv: 5 }],
    });
    expect(src.get("TRAINER_ROCKET_1")).toEqual({
      family: "gba", id: "TRAINER_ROCKET_1", kind: "ITEM_CUSTOM_MOVES",
      members: [{ species: "SPECIES_RATTATA", lvl: 10, iv: 0, heldItem: "ITEM_ORAN_BERRY",
        moves: ["MOVE_TACKLE", "MOVE_TAIL_WHIP", "MOVE_QUICK_ATTACK", "MOVE_NONE"] }],
    });
    expect(copyableOf(src, "TRAINER_SAWYER_1")).toBe(true);
  });

  it("gives a reason for the empty trainer, an opaque party and an id with no row", () => {
    const src = gbaTrainerSources(makeRoot(gbaFiles()));
    expect(reasonOf(src, "TRAINER_NONE")).toMatch(/empty trainer/);
    expect(reasonOf(src, "TRAINER_BAD_PARTY")).toMatch(/sParty_Weird/);
    expect(reasonOf(src, "TRAINER_NO_ROW")).toMatch(/No trainer data/);
    expect(reasonOf(src, "TRAINER_HEX")).toMatch(/No trainer data/);
  });

  it("refuses a party the add patcher would refuse unedited (level out of range)", () => {
    const parties = gbaFiles()["src/data/trainer_parties.h"]!.replace(".lvl = 21", ".lvl = 0");
    const src = gbaTrainerSources(makeRoot(gbaFiles({ "src/data/trainer_parties.h": parties })));
    expect(reasonOf(src, "TRAINER_SAWYER_1")).toMatch(/level 0/);
    expect(src.get("TRAINER_ROCKET_1")).toMatchObject({ family: "gba" });
  });

  it("refuses a row whose party macro disagrees with its party array's struct (F05)", () => {
    const trainers = gbaFiles()["src/data/trainers.h"]!.replace("NO_ITEM_DEFAULT_MOVES(sParty_Sawyer1)", "ITEM_CUSTOM_MOVES(sParty_Sawyer1)");
    const src = gbaTrainerSources(makeRoot(gbaFiles({ "src/data/trainers.h": trainers })));
    expect(reasonOf(src, "TRAINER_SAWYER_1")).toMatch(/ITEM_CUSTOM_MOVES.*sParty_Sawyer1/);
    expect(src.get("TRAINER_ROCKET_1")).toMatchObject({ family: "gba" });
  });

  it("normalises a missing heldItem to ITEM_NONE and pads short moves with MOVE_NONE (F06)", () => {
    const parties = gbaFiles()["src/data/trainer_parties.h"]!
      .replace("        .heldItem = ITEM_ORAN_BERRY,\n", "")
      .replace("{MOVE_TACKLE, MOVE_TAIL_WHIP, MOVE_QUICK_ATTACK, MOVE_NONE}", "{MOVE_TACKLE, MOVE_TAIL_WHIP}");
    const src = gbaTrainerSources(makeRoot(gbaFiles({ "src/data/trainer_parties.h": parties })));
    expect(copyableOf(src, "TRAINER_ROCKET_1")).toBe(true);
    expect(src.get("TRAINER_ROCKET_1")).toEqual({
      family: "gba", id: "TRAINER_ROCKET_1", kind: "ITEM_CUSTOM_MOVES",
      members: [{ species: "SPECIES_RATTATA", lvl: 10, iv: 0, heldItem: "ITEM_NONE", moves: ["MOVE_TACKLE", "MOVE_TAIL_WHIP", "MOVE_NONE", "MOVE_NONE"] }],
    });
  });

  it("marks every trainer unsupported, with the file named, when a layout file is missing or trainers.party exists", () => {
    const missing = gbaTrainerSources(makeRoot({ "include/constants/opponents.h": GBA_OPPONENTS }));
    expect(missing.layout).toMatch(/trainers\.h/);
    expect(reasonOf(missing, "TRAINER_SAWYER_1")).toMatch(/trainers\.h/);
    const party = gbaTrainerSources(makeRoot(gbaFiles({ "src/data/trainers.party": "=== TRAINER_SAWYER_1 ===\n" })));
    expect(party.layout).toMatch(/trainers\.party/);
  });
});

describe("guardedSources", () => {
  it("turns a reader failure into an unsupported layout instead of throwing", () => {
    const src = guardedSources(() => { throw new Error("boom"); });
    expect(src.layout).toMatch(/boom/);
    expect(reasonOf(src, "ANY")).toMatch(/boom/);
  });
});

// ------------------------------------------------------------------ GBC

describe("gbcPartyLists", () => {
  const pokemon = L(
    "\tconst_def 1", "\tconst BULBASAUR ; 001", "\t; const COMMENTED_OUT", "\tconst_skip", "\tconst IVYSAUR",
    "DEF NUM_POKEMON EQU const_value - 1", "\tconst_skip", "\tconst EGG ; fd");
  const moves = L(
    "\tconst_def", "\tconst NO_MOVE ; 00", "\tconst POUND ; 01", "DEF NUM_ATTACKS EQU const_value - 1", "\tconst_def 1", "\tconst NOT_A_MOVE");

  it("reads species and moves up to their own counts, without const_skip or the egg", () => {
    const root = makeRoot({ "constants/pokemon_constants.asm": pokemon, "constants/move_constants.asm": moves });
    expect(gbcPartyLists(root)).toEqual({ species: ["BULBASAUR", "IVYSAUR"], moves: ["NO_MOVE", "POUND"] });
  });

  it("accepts the count line without DEF", () => {
    const root = makeRoot({
      "constants/pokemon_constants.asm": pokemon.replace("DEF NUM_POKEMON", "NUM_POKEMON"), "constants/move_constants.asm": moves });
    expect(gbcPartyLists(root).species).toEqual(["BULBASAUR", "IVYSAUR"]);
  });

  it("does not throw on a missing file or end marker: empty lists and a newTrainerBlocked reason naming the problem (F10)", () => {
    const missing = gbcPartyLists(makeRoot({}));
    expect(missing).toMatchObject({ species: [], moves: [] });
    expect(missing.newTrainerBlocked).toMatch(/pokemon_constants\.asm/);
    const noMoves = gbcPartyLists(makeRoot({ "constants/pokemon_constants.asm": pokemon }));
    expect(noMoves).toMatchObject({ species: [], moves: [] });
    expect(noMoves.newTrainerBlocked).toMatch(/move_constants\.asm/);
    const noMarker = gbcPartyLists(makeRoot({ "constants/pokemon_constants.asm": pokemon.replace("DEF NUM_POKEMON", "; DEF NUM_POKEMON"), "constants/move_constants.asm": moves }));
    expect(noMarker.newTrainerBlocked).toMatch(/NUM_POKEMON/);
  });
});

describe("gbcNewTrainerBlocked (N3, F07)", () => {
  it("is undefined for a supported layout", () => {
    expect(gbcNewTrainerBlocked(makeRoot(gbcFiles()))).toBeUndefined();
  });
  it.each(["constants/trainer_constants.asm", "data/trainers/parties.asm", "data/trainers/party_pointers.asm"])("names the missing %s", file => {
    const files = gbcFiles(); delete files[file];
    expect(gbcNewTrainerBlocked(makeRoot(files))).toContain(file);
  });
});

describe("gbcTrainerSources", () => {
  it("returns members and kind for a copyable trainer, in the shape the add patcher takes", () => {
    const src = gbcTrainerSources(makeRoot(gbcFiles()));
    expect(src.get("YOUNGSTER,JOEY1")).toEqual({
      family: "gbc", id: "YOUNGSTER,JOEY1", kind: "ITEM_MOVES",
      members: [{ level: 4, species: "RATTATA", item: "BERRY", moves: ["TACKLE", "TAIL_WHIP", "NO_MOVE", "NO_MOVE"] }],
    });
  });

  it("gives a reason for a variable trainer and for a DVS trainer", () => {
    const src = gbcTrainerSources(makeRoot(gbcFiles()));
    expect(reasonOf(src, "FALKNER,FALKNER1")).toMatch(/variable/i);
    expect(reasonOf(src, "YOUNGSTER,CAL_DVS")).toMatch(/DVS/);
  });

  it("refuses a level the add patcher would refuse", () => {
    const parties = gbcFiles()["data/trainers/parties.asm"]!.replace("db  4, RATTATA", "db  0, RATTATA");
    const src = gbcTrainerSources(makeRoot(gbcFiles({ "data/trainers/parties.asm": parties })));
    expect(reasonOf(src, "YOUNGSTER,JOEY1")).toMatch(/1 to 100/);
  });

  it("refuses a whole class whose pointer table does not confirm the group order", () => {
    const swapped = L("TrainerGroups:", "\tdba YoungsterGroup", "\tdba FalknerGroup");
    const src = gbcTrainerSources(makeRoot(gbcFiles({ "data/trainers/party_pointers.asm": swapped })));
    expect(reasonOf(src, "YOUNGSTER,JOEY1")).toMatch(/YoungsterGroup|party_pointers/);
  });

  it("refuses a class whose const count does not match its group, a duplicate class and a counter directive", () => {
    const constants = gbcFiles()["constants/trainer_constants.asm"]!;
    const extra = gbcTrainerSources(makeRoot(gbcFiles({ "constants/trainer_constants.asm": constants + "\tconst EXTRA\n" })));
    expect(reasonOf(extra, "YOUNGSTER,JOEY1")).toMatch(/consts but/);
    const dup = gbcTrainerSources(makeRoot(gbcFiles({ "constants/trainer_constants.asm": constants + "\ttrainerclass YOUNGSTER\n\tconst JOEY2\n" })));
    expect(reasonOf(dup, "YOUNGSTER,JOEY1")).toMatch(/more than once|groups/);
    const skip = gbcTrainerSources(makeRoot(gbcFiles({ "constants/trainer_constants.asm": constants.replace("\tconst CAL_DVS", "\tconst_skip\n\tconst CAL_DVS") })));
    expect(reasonOf(skip, "YOUNGSTER,JOEY1")).toMatch(/const_skip/);
  });

  it("marks every trainer unsupported when a layout file is missing", () => {
    const src = gbcTrainerSources(makeRoot({ "constants/trainer_constants.asm": gbcFiles()["constants/trainer_constants.asm"]! }));
    expect(src.layout).toMatch(/parties\.asm/);
  });
});

describe("loadGbcEventOptions", () => {
  it("attaches copyable to every trainer and the species and move lists to the payload", () => {
    const root = makeRoot(gbcFiles({
      "constants/pokemon_constants.asm": L("\tconst_def 1", "\tconst RATTATA", "DEF NUM_POKEMON EQU const_value - 1"),
      "constants/move_constants.asm": L("\tconst_def", "\tconst NO_MOVE", "\tconst TACKLE", "DEF NUM_ATTACKS EQU const_value - 1"),
      "constants/item_constants.asm": L("\tconst_def 1", "\tconst BERRY"),
      "constants/event_flags.asm": L("\tconst_def", "\tconst EVENT_A"),
      "constants/map_constants.asm": L("\tmap_const ROUTE_1, 4, 4"),
      "constants/sprite_constants.asm": L("\tconst_def 1", "\tconst SPRITE_YOUNGSTER"),
    }));
    const options = loadGbcEventOptions(root);
    expect(options.newTrainerBlocked).toBeUndefined();
    expect(options.species).toEqual(["RATTATA"]);
    expect(options.moves).toEqual(["NO_MOVE", "TACKLE"]);
    const byId = Object.fromEntries(options.trainers.map(t => [t.id, t.copyable]));
    expect(byId["YOUNGSTER,JOEY1"]).toBe(true);
    expect(byId["FALKNER,FALKNER1"]).toMatchObject({ reason: expect.stringMatching(/variable/i) });
    expect(Object.keys(byId)).toEqual(["FALKNER,FALKNER1", "YOUNGSTER,JOEY1", "YOUNGSTER,CAL_DVS"]);
  });

  it("a missing species list leaves the payload loading, with empty lists and a named blocked reason (F10)", () => {
    const root = makeRoot(gbcFiles({
      "constants/move_constants.asm": L("\tconst_def", "\tconst NO_MOVE", "DEF NUM_ATTACKS EQU const_value - 1"),
      "constants/item_constants.asm": L("\tconst_def 1", "\tconst BERRY"),
      "constants/event_flags.asm": L("\tconst_def", "\tconst EVENT_A"),
      "constants/map_constants.asm": L("\tmap_const ROUTE_1, 4, 4"),
      "constants/sprite_constants.asm": L("\tconst_def 1", "\tconst SPRITE_YOUNGSTER"),
    }));
    const options = loadGbcEventOptions(root);
    expect(options.species).toEqual([]);
    expect(options.moves).toEqual([]);
    expect(options.maps).toEqual(["ROUTE_1"]);
    expect(options.newTrainerBlocked).toMatch(/pokemon_constants\.asm/);
  });
});
