import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// Synthetic GBA and GBC trainer project roots (Plan 19-5). No subject repo is read, so tests using them never skip.

const roots: string[] = [];
export function makeRoot(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "pokemap-19-5-"));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
export function removeRoots(): void { for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true }); }

export const L = (...lines: string[]): string => lines.join("\n") + "\n";

// ---- GBA

export const GBA_OPPONENTS = L(
  "#define TRAINER_NONE 0",
  "#define TRAINER_SAWYER_1 1",
  "#define TRAINER_ROCKET_1 2",
  "#define TRAINER_HEX 0x3",
  "#define TRAINER_NO_ROW 4",
  "#define TRAINER_BAD_PARTY 5",
  "#define TRAINERS_COUNT 6",
  "#define MAX_TRAINERS_COUNT 855",
);
const row = (constant: string, party: string): string => L(
  `    [${constant}] =`,
  "    {",
  "        .trainerClass = TRAINER_CLASS_HIKER,",
  "        .encounterMusic_gender = TRAINER_ENCOUNTER_MUSIC_HG_BOY_1,",
  "        .trainerPic = TRAINER_PIC_HIKER,",
  '        .trainerName = _("X"),',
  "        .items = {},",
  "        .doubleBattle = FALSE,",
  "        .aiFlags = 0,",
  `        .party = ${party},`,
  "    },",
);
const TRAINERS = L("const struct Trainer gTrainers[] = {",
  "    [TRAINER_NONE] =",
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
) + row("TRAINER_SAWYER_1", "NO_ITEM_DEFAULT_MOVES(sParty_Sawyer1)")
  + row("TRAINER_ROCKET_1", "ITEM_CUSTOM_MOVES(sParty_Rocket1)")
  + row("TRAINER_BAD_PARTY", "NO_ITEM_DEFAULT_MOVES(sParty_Weird)") + "};\n";
const PARTIES = L(
  "static const struct TrainerMonNoItemDefaultMoves sParty_Sawyer1[] = {",
  "    {",
  "    .iv = 5,",
  "    .lvl = 21,",
  "    .species = SPECIES_GEODUDE,",
  "    },",
  "};",
  "",
  "static const struct TrainerMonItemCustomMoves sParty_Rocket1[] = {",
  "    {",
  "        .iv = 0,",
  "        .lvl = 10,",
  "        .species = SPECIES_RATTATA,",
  "        .heldItem = ITEM_ORAN_BERRY,",
  "        .moves = {MOVE_TACKLE, MOVE_TAIL_WHIP, MOVE_QUICK_ATTACK, MOVE_NONE},",
  "    },",
  "};",
  "",
  "static const struct TrainerMonNoItemDefaultMoves sParty_Weird[] = {",
  "    {",
  "    .iv = 0,",
  "    .lvl = LEVEL_OF_SOMETHING,",
  "    .species = SPECIES_GEODUDE,",
  "    },",
  "};",
);
export const gbaFiles = (extra: Record<string, string> = {}): Record<string, string> => ({
  "include/constants/opponents.h": GBA_OPPONENTS,
  "src/data/trainers.h": TRAINERS,
  "src/data/trainer_parties.h": PARTIES,
  ...extra,
});

// ---- GBC

const GBC_CONSTANTS = L(
  "\ttrainerclass TRAINER_NONE ; 0",
  "\tconst PHONECONTACT_MOM",
  "",
  "\ttrainerclass FALKNER ; 1",
  "\tconst FALKNER1",
  "",
  "\ttrainerclass YOUNGSTER ; 2",
  "\tconst JOEY1",
  "\tconst CAL_DVS",
);
const GBC_PARTIES = L(
  'SECTION "Enemy Trainer Parties 1", ROMX',
  "",
  "FalknerGroup:",
  '\tdb "FALKNER@", TRAINERTYPE_VARIABLE',
  "\tdb TRAINERTYPE_MOVES",
  "\tdb  9, HOOTHOOT, PECK, MUD_SLAP, NO_MOVE, NO_MOVE",
  "\tdb $fe ; delimiter",
  "\tdb -1 ; end",
  "",
  "YoungsterGroup:",
  '\tdb "JOEY@", TRAINERTYPE_ITEM_MOVES',
  "\tdb  4, RATTATA, BERRY, TACKLE, TAIL_WHIP, NO_MOVE, NO_MOVE",
  "\tdb -1 ; end",
  "",
  '\tdb "CAL@", TRAINERTYPE_NORMAL | TRAINERTYPE_DVS',
  "\tdb  4, PIDGEY",
  "\tdb -1 ; end",
);
const GBC_POINTERS = L("TrainerGroups:", "\tdba FalknerGroup", "\tdba YoungsterGroup");
export const gbcFiles = (extra: Record<string, string> = {}): Record<string, string> => ({
  "constants/trainer_constants.asm": GBC_CONSTANTS,
  "data/trainers/parties.asm": GBC_PARTIES,
  "data/trainers/party_pointers.asm": GBC_POINTERS,
  ...extra,
});

