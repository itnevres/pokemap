import { readGbcClassBlocks } from "../trainers/gbcTrainers.js";
import type { FileReplace, TrainerRef } from "./types.js";

/** Staged trainers are not copy sources in v1 (Plan 19-5 note). */
const STAGED_NOT_COPYABLE = { reason: "unsaved: save this trainer before copying it" };
export const GBA_TRAINER_FILES = ["include/constants/opponents.h", "src/data/trainers.h", "src/data/trainer_parties.h"] as const;
export const GBC_TRAINER_FILES = ["constants/trainer_constants.asm", "data/trainers/parties.asm"] as const;

/** Derive only newly staged option IDs from the original and current file text. */
export function stagedTrainerRefs(family: "gba" | "gbc", edits: readonly FileReplace[]): TrainerRef[] {
  const target = family === "gba" ? GBA_TRAINER_FILES[0] : GBC_TRAINER_FILES[0];
  const edit = edits.find(e => { const path = e.path.replace(/\\/g, "/"); return path === target || path.endsWith(`/${target}`); });
  if (!edit) return [];
  const ids = (text: string): string[] => family === "gba"
    ? [...text.matchAll(/^[ \t]*#[ \t]*define[ \t]+(TRAINER_[A-Za-z0-9_]+)[ \t]+\d+\b/gm)].map(m => m[1]!)
    : readGbcClassBlocks(text).filter(b => b.className !== "TRAINER_NONE").flatMap(b => b.consts.map(c => `${b.className},${c.name}`));
  const before = new Set(ids(edit.before));
  return ids(edit.after).filter(id => !before.has(id)).map(id => ({ id, label: id, copyable: STAGED_NOT_COPYABLE }));
}
