import { describe, it, expect } from "vitest";
import { checkPositions, readGbcClassBlocks, readGbcGroups } from "../../src/trainers/gbcTrainers.js";

// Fixtures are hand-copied from PerfPlus `constants/trainer_constants.asm` and `data/trainers/parties.asm`
// (and pret/pokecrystal where noted); expected values are written from the file format, not from the code.
const L = (...lines: string[]): string => lines.join("\n") + "\n";

const CONSTANTS = L(
  "DEF __trainer_class__ = 0",
  "",
  "MACRO trainerclass",
  "\tDEF \\1 EQU __trainer_class__",
  "\tDEF __trainer_class__ += 1",
  "\tconst_def 1",
  "ENDM",
  "",
  "; trainer class ids",
  "DEF CHRIS EQU __trainer_class__",
  "\ttrainerclass TRAINER_NONE ; 0",
  "\tconst PHONECONTACT_MOM",
  "\tconst PHONECONTACT_ELM",
  "DEF NUM_NONTRAINER_PHONECONTACTS EQU const_value - 1",
  "",
  "DEF KRIS EQU __trainer_class__",
  "\ttrainerclass FALKNER ; 1",
  "\tconst FALKNER1",
  "",
  "\ttrainerclass YOUNGSTER ; 16",
  "\tconst JOEY1",
  "\tconst MIKEY ; the second",
  "",
  "\t; a comment between consts",
  "\tconst ALBERT",
  "",
  "\ttrainerclass POKEMON_PROF ; a",
  "",
  "\ttrainerclass MYSTICALMAN ; 43",
  "\tconst EUSINE",
  "",
  "DEF NUM_TRAINER_CLASSES EQU __trainer_class__ - 1",
);

describe("readGbcClassBlocks", () => {
  const blocks = readGbcClassBlocks(CONSTANTS);

  it("lists each trainerclass in order with its consts; the macro body and DEF lines are not classes or consts", () => {
    expect(blocks.map((b) => b.className)).toEqual(["TRAINER_NONE", "FALKNER", "YOUNGSTER", "POKEMON_PROF", "MYSTICALMAN"]);
    expect(blocks.map((b) => b.consts.map((c) => c.name))).toEqual([
      ["PHONECONTACT_MOM", "PHONECONTACT_ELM"],
      ["FALKNER1"],
      ["JOEY1", "MIKEY", "ALBERT"],
      [],
      ["EUSINE"],
    ]);
  });

  it("comments and blank lines between consts do not change the count", () => {
    expect(blocks[2]!.consts).toHaveLength(3);
  });

  it("each const span is its own line, terminator excluded", () => {
    const c = blocks[2]!.consts;
    expect(CONSTANTS.slice(c[0]!.start, c[0]!.end)).toBe("\tconst JOEY1");
    expect(CONSTANTS.slice(c[1]!.start, c[1]!.end)).toBe("\tconst MIKEY ; the second");
    expect(CONSTANTS.slice(c[2]!.start, c[2]!.end)).toBe("\tconst ALBERT");
  });

  it("lastEnd is the end of the block's last const line, or of the trainerclass line when it has none", () => {
    expect(CONSTANTS.slice(blocks[2]!.lastEnd - "\tconst ALBERT".length, blocks[2]!.lastEnd)).toBe("\tconst ALBERT");
    expect(CONSTANTS.slice(blocks[3]!.start, blocks[3]!.lastEnd)).toBe("\ttrainerclass POKEMON_PROF ; a");
    expect(CONSTANTS.slice(blocks[4]!.lastEnd - "\tconst EUSINE".length, blocks[4]!.lastEnd)).toBe("\tconst EUSINE");
  });

  it("gives the same names and the same line spans for CRLF text", () => {
    const crlf = CONSTANTS.replace(/\n/g, "\r\n");
    const other = readGbcClassBlocks(crlf);
    expect(other.map((b) => b.consts.map((c) => c.name))).toEqual(blocks.map((b) => b.consts.map((c) => c.name)));
    const c = other[2]!.consts[0]!;
    expect(crlf.slice(c.start, c.end)).toBe("\tconst JOEY1");
  });

  it("a block that moves the const counter (const_skip, const_next) is irregular, with the reason", () => {
    const text = L("\ttrainerclass FOO ; 1", "\tconst A", "\tconst_skip", "\tconst B");
    const [foo] = readGbcClassBlocks(text);
    expect(foo!.irregular).toMatch(/const_skip/);
    expect(blocks.every((b) => b.irregular === undefined)).toBe(true);
  });

  it("a file with no trainerclass gives no blocks", () => {
    expect(readGbcClassBlocks(L("DEF X EQU 1", "\tconst A"))).toEqual([]);
  });
});

const PARTIES = L(
  "; Trainer data structure:",
  "; - db \"NAME@\", TRAINERTYPE_* constants |ed together",
  "; - db -1 ; end",
  "",
  "SECTION \"Enemy Trainer Parties 1\", ROMX",
  "",
  "FalknerGroup:",
  "\t; FALKNER (1)",
  "\tdb \"FALKNER@\", TRAINERTYPE_VARIABLE",
  "\t",
  "\t; No badges",
  "\tdb TRAINERTYPE_MOVES",
  "\tdb  9, HOOTHOOT,    PECK, MUD_SLAP, NO_MOVE, NO_MOVE",
  "\tdb  13, PIDGEOTTO,  TACKLE, MUD_SLAP, GUST, NO_MOVE",
  "\tdb $fe ; delimiter",
  "\t",
  "\t; 1 badge",
  "\tdb TRAINERTYPE_MOVES",
  "\tdb  12, HOOTHOOT,   PECK, MUD_SLAP, NO_MOVE, NO_MOVE",
  "\tdb $fe ; delimiter",
  "\tdb -1 ; end",
  "",
  "YoungsterGroup:",
  "\t; YOUNGSTER (1)",
  "\tdb \"JOEY@\", TRAINERTYPE_NORMAL",
  "\tdb  4, RATTATA",
  "\tdb -1 ; end",
  "",
  "\t; YOUNGSTER (2)",
  "\tdb \"MIKEY@\", TRAINERTYPE_NORMAL",
  "\tdb  2, PIDGEY",
  "\tdb  4, RATTATA",
  "\tdb -1 ; end",
  "",
  "\t; db \"GHOST@\", TRAINERTYPE_NORMAL",
  "\t; YOUNGSTER (3)",
  "\tdb \"JOEY@\", TRAINERTYPE_MOVES",
  "\tdb 35, RATICATE,   TAIL_WHIP, QUICK_ATTACK, HYPER_FANG, PURSUIT",
  "\tdb -1 ; end",
  "",
  "SchoolboyGroup:",
  "\t; SCHOOLBOY (1)",
  "\tdb \"CAL@\", TRAINERTYPE_ITEM",
  "\tdb 50, MEGANIUM, GOLD_BERRY",
  "\tdb 50, TYPHLOSION, GOLD_BERRY",
  "\tdb -1 ; end",
  "",
  "SECTION \"Enemy Trainer Parties 2\", ROMX",
  "",
  "BlueGroup:",
  "\t; BLUE (1)",
  "\tdb \"BLUE@\", TRAINERTYPE_ITEM_MOVES",
  "\tdb 57, NOCTOWL,    NO_ITEM,    RETURN, SHADOW_BALL, REST, DOUBLE_TEAM",
  "\tdb -1 ; end",
  "",
  "SECTION \"Random Party Lists\", ROMX",
  "",
  "RandomPartyLists::",
  "\tdb \"NOTATRAINER@\", TRAINERTYPE_NORMAL",
);

describe("readGbcGroups", () => {
  const groups = readGbcGroups(PARTIES);
  const byLabel = (label: string) => groups.find((g) => g.label === label)!;

  it("finds each ...Group label, stopping a group at the next label or SECTION; RandomPartyLists is not a group", () => {
    expect(groups.map((g) => g.label)).toEqual(["FalknerGroup", "YoungsterGroup", "SchoolboyGroup", "BlueGroup"]);
    expect(byLabel("BlueGroup").trainers).toHaveLength(1); // the line after "Random Party Lists" is not read
  });

  it("counts trainer headers only: sub-parties, `db TRAINERTYPE_*` lines and `db $fe` delimiters are not trainers", () => {
    expect(groups.map((g) => g.trainers.length)).toEqual([1, 3, 1, 1]);
  });

  it("a VARIABLE trainer is one unsupported trainer spanning its header to its `db -1`", () => {
    const t = byLabel("FalknerGroup").trainers[0]!;
    expect(t.name).toBe("FALKNER");
    expect(t.typeText).toBe("TRAINERTYPE_VARIABLE");
    expect(t.kind).toBeNull();
    expect(t.unsupported).toMatch(/variable/i);
    expect(t.members).toEqual([]);
    expect(t.terminated).toBe(true);
    expect(PARTIES.slice(t.start, t.end).startsWith("\tdb \"FALKNER@\", TRAINERTYPE_VARIABLE")).toBe(true);
    expect(PARTIES.slice(t.start, t.end).endsWith("\tdb -1 ; end")).toBe(true);
  });

  it("parses NORMAL members as level and species, with the trainer span re-slicing exactly", () => {
    const [joey, mikey] = byLabel("YoungsterGroup").trainers;
    expect(joey!.kind).toBe("NORMAL");
    expect(joey!.unsupported).toBeUndefined();
    expect(joey!.members.map((m) => [m.level, m.species])).toEqual([["4", "RATTATA"]]);
    expect(PARTIES.slice(joey!.start, joey!.end)).toBe(["\tdb \"JOEY@\", TRAINERTYPE_NORMAL", "\tdb  4, RATTATA", "\tdb -1 ; end"].join("\n"));
    expect(mikey!.members.map((m) => [m.level, m.species])).toEqual([["2", "PIDGEY"], ["4", "RATTATA"]]);
  });

  it("parses MOVES, ITEM and ITEM_MOVES members (the item comes before the moves)", () => {
    const moves = byLabel("YoungsterGroup").trainers[2]!;
    expect(moves.kind).toBe("MOVES");
    expect(moves.members[0]).toMatchObject({ level: "35", species: "RATICATE", moves: ["TAIL_WHIP", "QUICK_ATTACK", "HYPER_FANG", "PURSUIT"] });
    expect(moves.members[0]!.item).toBeUndefined();
    const item = byLabel("SchoolboyGroup").trainers[0]!;
    expect(item.kind).toBe("ITEM");
    expect(item.members.map((m) => [m.level, m.species, m.item])).toEqual([["50", "MEGANIUM", "GOLD_BERRY"], ["50", "TYPHLOSION", "GOLD_BERRY"]]);
    expect(item.members[0]!.moves).toBeUndefined();
    const both = byLabel("BlueGroup").trainers[0]!;
    expect(both.kind).toBe("ITEM_MOVES");
    expect(both.members[0]).toMatchObject({ level: "57", species: "NOCTOWL", item: "NO_ITEM", moves: ["RETURN", "SHADOW_BALL", "REST", "DOUBLE_TEAM"] });
  });

  it("a member span is its own line", () => {
    const m = byLabel("YoungsterGroup").trainers[0]!.members[0]!;
    expect(PARTIES.slice(m.start, m.end)).toBe("\tdb  4, RATTATA");
  });

  it("a commented-out header is not a trainer; the comment line directly above a header is its leadComment", () => {
    const third = byLabel("YoungsterGroup").trainers[2]!;
    expect(third.name).toBe("JOEY");
    expect(third.leadComment).toBe("; YOUNGSTER (3)");
    expect(byLabel("YoungsterGroup").trainers[0]!.leadComment).toBe("; YOUNGSTER (1)");
  });

  it("lastEnd is the end of the last trainer's `db -1` line, so a new party can be appended there", () => {
    const g = byLabel("YoungsterGroup");
    expect(PARTIES.slice(g.lastEnd - "\tdb -1 ; end".length, g.lastEnd)).toBe("\tdb -1 ; end");
    expect(g.lastEnd).toBe(g.trainers[2]!.end);
    // the label line is where an empty group would be appended
    expect(PARTIES.slice(g.start, g.labelEnd)).toBe("YoungsterGroup:");
  });

  it("the last group at end of file, with no trailing newline, is read", () => {
    const text = ["PryceGroup:", "\tdb \"PRYCE@\", TRAINERTYPE_NORMAL", "\tdb 31, SEEL", "\tdb -1 ; end"].join("\n");
    const [g] = readGbcGroups(text);
    expect(g!.trainers).toHaveLength(1);
    expect(g!.lastEnd).toBe(text.length);
  });

  it("a flag no form field exists for (NICKNAME, DVS, STAT_EXP, HAPPINESS, ORed or not) makes that trainer unsupported, naming the flag; it is still counted", () => {
    const text = L(
      "XGroup:",
      "\tdb \"A@\", TRAINERTYPE_NORMAL | TRAINERTYPE_NICKNAME",
      "\tdb 5, RATTATA, \"RAT@\"",
      "\tdb -1 ; end",
      "\tdb \"B@\", TRAINERTYPE_MOVES | TRAINERTYPE_DVS",
      "\tdb 5, RATTATA, TACKLE, NO_MOVE, NO_MOVE, NO_MOVE",
      "\tdb $ff, $ff",
      "\tdb -1 ; end",
      "\tdb \"C@\", TRAINERTYPE_HAPPINESS",
      "\tdb 5, RATTATA",
      "\tdb 70",
      "\tdb -1 ; end",
    );
    const [g] = readGbcGroups(text);
    expect(g!.trainers).toHaveLength(3);
    expect(g!.trainers.map((t) => t.kind)).toEqual([null, null, null]);
    expect(g!.trainers[0]!.unsupported).toMatch(/NICKNAME/);
    expect(g!.trainers[1]!.unsupported).toMatch(/DVS/);
    expect(g!.trainers[2]!.unsupported).toMatch(/HAPPINESS/);
    expect(g!.trainers.every((t) => t.terminated)).toBe(true);
  });

  it("a RANDOM header is unsupported with its reason and its extra arguments do not break the span", () => {
    const text = L("XGroup:", "\tdb \"R@\", TRAINERTYPE_RANDOM | TRAINERTYPE_ITEM, 3, RANDOM_LIST_A", "\tdb -1 ; end", "\tdb \"N@\", TRAINERTYPE_NORMAL", "\tdb 3, PIDGEY", "\tdb -1 ; end");
    const [g] = readGbcGroups(text);
    expect(g!.trainers.map((t) => t.name)).toEqual(["R", "N"]);
    expect(g!.trainers[0]!.unsupported).toMatch(/random/i);
    expect(g!.trainers[1]!.kind).toBe("NORMAL");
  });

  it("an unknown TRAINERTYPE is unsupported, not guessed", () => {
    const [g] = readGbcGroups(L("XGroup:", "\tdb \"A@\", TRAINERTYPE_WEIRD", "\tdb 5, RATTATA", "\tdb -1 ; end"));
    expect(g!.trainers[0]!.kind).toBeNull();
    expect(g!.trainers[0]!.unsupported).toMatch(/WEIRD/);
  });

  it("a member line with the wrong number of fields for the kind makes the trainer unsupported, still counted", () => {
    const [g] = readGbcGroups(L("XGroup:", "\tdb \"A@\", TRAINERTYPE_MOVES", "\tdb 5, RATTATA, TACKLE", "\tdb -1 ; end"));
    expect(g!.trainers).toHaveLength(1);
    expect(g!.trainers[0]!.kind).toBeNull();
    expect(g!.trainers[0]!.unsupported).toMatch(/member/i);
  });

  it("a trainer with no `db -1` before the next header or label is unterminated and the group is malformed", () => {
    const [a, b] = readGbcGroups(L("AGroup:", "\tdb \"A@\", TRAINERTYPE_NORMAL", "\tdb 5, RATTATA", "\tdb \"B@\", TRAINERTYPE_NORMAL", "\tdb 6, PIDGEY", "\tdb -1 ; end", "BGroup:", "\tdb \"C@\", TRAINERTYPE_NORMAL", "\tdb 7, MEW"));
    expect(a!.trainers.map((t) => [t.name, t.terminated])).toEqual([["A", false], ["B", true]]);
    expect(a!.malformed).toMatch(/db -1/);
    expect(b!.trainers.map((t) => [t.name, t.terminated])).toEqual([["C", false]]);
    expect(b!.malformed).toBeDefined();
  });

  it("gives the same structure for CRLF text, with spans that slice to the same lines", () => {
    const crlf = PARTIES.replace(/\n/g, "\r\n");
    const other = readGbcGroups(crlf);
    expect(other.map((g) => g.trainers.map((t) => `${t.name}:${t.kind}`))).toEqual(groups.map((g) => g.trainers.map((t) => `${t.name}:${t.kind}`)));
    const t = other[1]!.trainers[0]!;
    expect(crlf.slice(t.start, t.end)).toBe(["\tdb \"JOEY@\", TRAINERTYPE_NORMAL", "\tdb  4, RATTATA", "\tdb -1 ; end"].join("\r\n"));
  });

  it("a file with no group gives no groups", () => {
    expect(readGbcGroups(L("SECTION \"x\", ROMX", "RandomPartyLists::", "\tdb 1"))).toEqual([]);
  });
});

describe("checkPositions", () => {
  const blocks = readGbcClassBlocks(L(
    "\ttrainerclass TRAINER_NONE ; 0", "\tconst PHONECONTACT_MOM",
    "\ttrainerclass FALKNER ; 1", "\tconst FALKNER1",
    "\ttrainerclass YOUNGSTER ; 2", "\tconst JOEY1", "\tconst MIKEY",
    "\ttrainerclass POKEMON_PROF ; 3",
  ));
  const group = (label: string, n: number) => [`${label}Group:`, ...Array.from({ length: n }, (_, i) => `\tdb "T${i}@", TRAINERTYPE_NORMAL\n\tdb 5, RATTATA\n\tdb -1 ; end`)];
  const groupsOf = (...counts: number[]) => readGbcGroups(L(...counts.flatMap((n, i) => group(`G${i}`, n))));

  it("pairs classes with groups in order, skips TRAINER_NONE, and accepts a class whose consts equal its trainers (empty included)", () => {
    const checks = checkPositions(blocks, groupsOf(1, 2, 0));
    expect(checks.map((c) => c.className)).toEqual(["FALKNER", "YOUNGSTER", "POKEMON_PROF"]);
    expect(checks.map((c) => [c.consts, c.trainers, c.ok])).toEqual([[1, 1, true], [2, 2, true], [0, 0, true]]);
    expect(checks.map((c) => c.group)).toEqual(["G0Group", "G1Group", "G2Group"]);
  });

  it("a class with one fewer party than constants is inconsistent, named with both counts", () => {
    const checks = checkPositions(blocks, groupsOf(1, 1, 0));
    expect(checks.filter((c) => !c.ok).map((c) => c.className)).toEqual(["YOUNGSTER"]);
    const bad = checks[1]!;
    expect([bad.consts, bad.trainers]).toEqual([2, 1]);
    expect(bad.reason).toMatch(/2/);
    expect(bad.reason).toMatch(/1/);
  });

  it("a class with one more party than constants is inconsistent", () => {
    const checks = checkPositions(blocks, groupsOf(2, 2, 0));
    expect(checks.filter((c) => !c.ok).map((c) => c.className)).toEqual(["FALKNER"]);
  });

  it("when the group count differs from the class count, every class is inconsistent (the pairing is unreliable)", () => {
    const checks = checkPositions(blocks, groupsOf(1, 2));
    expect(checks.every((c) => !c.ok)).toBe(true);
    expect(checks[0]!.reason).toMatch(/group/i);
  });

  it("an irregular class block or a malformed group is inconsistent with that reason", () => {
    const skipBlocks = readGbcClassBlocks(L("\ttrainerclass TRAINER_NONE ; 0", "\ttrainerclass FALKNER ; 1", "\tconst A", "\tconst_skip", "\tconst B"));
    const ok = checkPositions(skipBlocks, groupsOf(2));
    expect(ok[0]!.ok).toBe(false);
    expect(ok[0]!.reason).toMatch(/const_skip/);
    const bad = readGbcGroups(L("FalknerGroup:", "\tdb \"A@\", TRAINERTYPE_NORMAL", "\tdb 5, RATTATA"));
    const fine = readGbcClassBlocks(L("\ttrainerclass TRAINER_NONE ; 0", "\ttrainerclass FALKNER ; 1", "\tconst A"));
    const checks = checkPositions(fine, bad);
    expect(checks[0]!.ok).toBe(false);
    expect(checks[0]!.reason).toMatch(/db -1/);
  });

  it("with no TRAINER_NONE block the first class still pairs with the first group", () => {
    const only = readGbcClassBlocks(L("\ttrainerclass FALKNER ; 1", "\tconst FALKNER1"));
    expect(checkPositions(only, groupsOf(1)).map((c) => c.ok)).toEqual([true]);
  });
});
