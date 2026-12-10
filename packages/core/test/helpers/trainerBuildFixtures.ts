import { readFileSync } from "node:fs";
import { join } from "node:path";
import { projectPaths } from "../../src/config/paths.js";
import { addGbaTrainer, type AddGbaTrainerFiles, type AddGbaTrainerRequest } from "../../src/trainers/addGbaTrainer.js";
import { addGbcTrainer, type AddGbcTrainerRequest } from "../../src/trainers/addGbcTrainer.js";
import { readGbaParties, readGbaTrainerRows } from "../../src/trainers/gbaTrainers.js";
import { readGbcClassBlocks, readGbcGroups } from "../../src/trainers/gbcTrainers.js";

/**
 * Test-side oracles for the Plan 19 new-trainer tests. The file lists are written out literally here, NOT imported from
 * `addEvent/trainerFiles.ts`, so a wrong list in the source cannot make its own test pass.
 */
export const GBA_TRAINER_RELS = ["include/constants/opponents.h", "src/data/trainers.h", "src/data/trainer_parties.h"] as const;
export const GBC_TRAINER_RELS = ["constants/trainer_constants.asm", "data/trainers/parties.asm"] as const;
export const GBC_POINTERS_REL = "data/trainers/party_pointers.asm";
/** Extra files for `copyGbaAddEventProject(extra)`: opponents.h is already in its fixed list. */
export const GBA_EXTRA_COPY = ["src/data/trainers.h", "src/data/trainer_parties.h"];

/** The absolute path form the GBA builder emits: `projectPaths(root).root + "/" + rel`. */
export const gbaAbs = (root: string, rel: string): string => `${projectPaths(root).root}/${rel}`;

/** The three GBA trainer files as the patcher wants them. `over` replaces a file's text (rel -> text). */
export function gbaFiles(root: string, over: Partial<Record<string, string>> = {}): AddGbaTrainerFiles {
  const file = (rel: string) => ({ path: gbaAbs(root, rel), text: over[rel] ?? readFileSync(gbaAbs(root, rel), "utf8") });
  return { opponents: file(GBA_TRAINER_RELS[0]), trainers: file(GBA_TRAINER_RELS[1]), parties: file(GBA_TRAINER_RELS[2]) };
}

/**
 * A request copied from the first trainer of kind NO_ITEM_DEFAULT_MOVES that the patcher can really copy.
 * Throws when the subject has none, so a missing fixture never reads as a pass.
 */
export function gbaRequest(files: AddGbaTrainerFiles, constant = "TRAINER_POKEMAP_TEST_ONE", name = "NEWBIE"): AddGbaTrainerRequest {
  const parties = readGbaParties(files.parties.text).parties;
  for (const row of readGbaTrainerRows(files.trainers.text).rows) {
    if (!row.fields || row.opaque !== null) continue;
    const party = parties.find((p) => p.name === row.fields!.partyArg);
    if (!party || party.opaque !== null || party.kind !== "NO_ITEM_DEFAULT_MOVES") continue;
    const request: AddGbaTrainerRequest = { from: row.constant, constant, name, party: [{ species: "SPECIES_RATTATA", lvl: 5, iv: 0 }] };
    if (addGbaTrainer(files, request).ok) return request;
  }
  throw new Error("the subject has no copyable NO_ITEM_DEFAULT_MOVES trainer");
}

/** The three GBC trainer files, keyed by project-relative path (what `addGbcTrainer` and `ctx.trainerDisk` use). */
export function gbcFiles(root: string): Record<string, string> {
  return Object.fromEntries([...GBC_TRAINER_RELS, GBC_POINTERS_REL].map((rel) => [rel, readFileSync(join(root, rel), "utf8")]));
}

/** A request copied from the first plain NORMAL trainer the patcher can really copy (PerfPlus has many). */
export function gbcRequest(files: Readonly<Record<string, string>>, constant = "POKEMAP_TEST_TRAINER", name = "NEWBIE"): AddGbcTrainerRequest {
  const blocks = readGbcClassBlocks(files[GBC_TRAINER_RELS[0]]!).filter((b) => b.className !== "TRAINER_NONE");
  const groups = readGbcGroups(files[GBC_TRAINER_RELS[1]]!);
  for (const [i, block] of blocks.entries()) {
    for (const [j, trainer] of (groups[i]?.trainers ?? []).entries()) {
      if (trainer.kind !== "NORMAL" || trainer.unsupported !== undefined || !block.consts[j]) continue;
      const request: AddGbcTrainerRequest = { from: `${block.className},${block.consts[j]!.name}`, constant, name, party: [{ level: 5, species: "RATTATA" }] };
      if (addGbcTrainer(files, request).ok) return request;
    }
  }
  throw new Error("the subject has no copyable NORMAL trainer");
}
