import { existsSync } from "node:fs";
import { join } from "node:path";
import { codeLines, parseConstDefs, stripComment } from "../gbc/load/asm.js";
import { constCounter, gbcEventGap } from "../gbc/load/constCounter.js";
import { errorMessage } from "../errorMessage.js";
import { copyableOf, guardedSources, optionName, read, textFiles } from "./sources.js";
import { groupPointers } from "../trainers/addGbcTrainer.js";
import { checkPositions, readGbcClassBlocks, readGbcGroups } from "../trainers/gbcTrainers.js";
import { TrainerSources, type EventOptions, type TrainerRef } from "./types.js";

/** Party member pickers (N10): the constants before `NUM_POKEMON` / `NUM_ATTACKS`, so the egg and unrelated blocks stay out.
 * A missing or unreadable list file does not throw (the options payload must still load for NPC and warp dialogs):
 * both lists are then empty and `newTrainerBlocked` names the file. */
export function gbcPartyLists(root: string): { species: string[]; moves: string[]; newTrainerBlocked?: string } {
  const names = (file: string, end: string) => {
    const path = join(root, "constants", file);
    if (!existsSync(path)) throw new Error(`constants/${file}: missing (party editor lists)`);
    const out: string[] = [];
    let found = false;
    for (const l of codeLines(read(path))) {
      const code = stripComment(l.text);
      if (new RegExp(String.raw`^\s*(?:DEF\s+)?${end}\b`).test(code)) { found = true; break; }
      const m = /^\s*const\s+([A-Za-z_]\w*)\s*$/.exec(code);
      if (m && optionName(m[1]!)) out.push(m[1]!);
    }
    if (!found || out.length === 0) throw new Error(`constants/${file}: no constants before ${end}`);
    return [...new Set(out)];
  };
  try {
    return { species: names("pokemon_constants.asm", "NUM_POKEMON"), moves: names("move_constants.asm", "NUM_ATTACKS") };
  } catch (error) {
    return { species: [], moves: [], newTrainerBlocked: `Species and move lists cannot be read: ${errorMessage(error)}` };
  }
}

/** N3: why "New trainer" cannot work in this project (a trainer constants, parties or pointer file is missing), or undefined. */
export function gbcNewTrainerBlocked(root: string): string | undefined {
  for (const file of ["constants/trainer_constants.asm", "data/trainers/parties.asm", "data/trainers/party_pointers.asm"]) {
    if (!existsSync(join(root, file))) return `Missing ${file}: this project does not keep trainers in the supported layout`;
  }
  return undefined;
}

/** What each trainer's party is, or why it cannot be a copy source (N4): the same checks `addGbcTrainer` makes
 * (class positions, the pointer table, a supported `TRAINERTYPE_*`). Never throws. Reads the disk on every call. */
export function gbcTrainerSources(root: string): TrainerSources {
  const out = new TrainerSources();
  const files = ["constants/trainer_constants.asm", "data/trainers/parties.asm", "data/trainers/party_pointers.asm"] as const;
  for (const file of files) {
    if (!existsSync(join(root, file))) { out.layout = `Missing ${file}: this project does not keep trainers in the supported layout`; return out; }
  }
  const [constantsText, partiesText, pointersText] = files.map(f => read(join(root, f))) as [string, string, string];
  const blocks = readGbcClassBlocks(constantsText), groups = readGbcGroups(partiesText);
  const classes = blocks.filter(b => b.className !== "TRAINER_NONE");
  const checks = checkPositions(blocks, groups), pointers = groupPointers(pointersText);
  classes.forEach((block, index) => {
    const group = groups[index], check = checks[index]!;
    let reason: string | undefined;
    if (classes.filter(b => b.className === block.className).length > 1) reason = `Class ${block.className} is defined more than once`;
    else if (!check.ok || !group) reason = `Class ${block.className} cannot be read: ${check.reason ?? "no party group"}`;
    else if (pointers.unknown !== undefined) reason = `party_pointers.asm has a line this tool does not read (${pointers.unknown})`;
    else if (pointers.entries.length !== groups.length || pointers.entries[index] !== group.label) {
      reason = `Class ${block.className} expects ${group.label} at its place in party_pointers.asm`;
    }
    block.consts.forEach((c, i) => {
      const id = `${block.className},${c.name}`;
      if (out.has(id)) return;
      const trainer = group?.trainers[i];
      if (reason !== undefined || !trainer) { out.set(id, { reason: reason ?? "No party found" }); return; }
      if (trainer.kind === null) { out.set(id, { reason: `Cannot be copied: ${trainer.unsupported ?? "unsupported party"}` }); return; }
      const bad = trainer.members.find(m => !/^\d+$/.test(m.level) || Number(m.level) < 1 || Number(m.level) > 100);
      if (bad) { out.set(id, { reason: `Level ${bad.level} is not a number from 1 to 100` }); return; }
      out.set(id, { family: "gbc", id, kind: trainer.kind, members: trainer.members.map(m => ({
        level: Number(m.level), species: m.species, ...(m.item !== undefined ? { item: m.item } : {}), ...(m.moves !== undefined ? { moves: m.moves } : {}),
      })) });
    });
  });
  return out;
}

export function loadGbcEventOptions(root: string): EventOptions {
  const source = (name: string) => read(join(root, "constants", name));
  const all = textFiles(join(root, "constants"), [".asm"]).map(read).join("\n");
  // For names alone no numeric interpretation is required (some enums use expressions).
  const names = [...new Set(codeLines(all).flatMap(l => {
    const m = /^\s*(?:const\s+|DEF\s+)([A-Za-z_]\w*)\b/.exec(stripComment(l.text));
    return m && optionName(m[1]!) ? [m[1]!] : [];
  }))];
  const withPrefix = (prefix: string) => names.filter(n => n.startsWith(prefix));
  const trainers: TrainerRef[] = [];
  const sources = guardedSources(() => gbcTrainerSources(root));
  const lists = gbcPartyLists(root);
  const blocked = gbcNewTrainerBlocked(root) ?? lists.newTrainerBlocked;
  let trainerClass = "";
  for (const l of codeLines(source("trainer_constants.asm"))) {
    const s = stripComment(l.text);
    const c = /^\s*trainerclass\s+(\w+)/.exec(s);
    if (c) trainerClass = c[1]!;
    const t = /^\s*const\s+(\w+)/.exec(s);
    if (t && trainerClass && trainerClass !== "TRAINER_NONE") {
      const id = `${trainerClass},${t[1]!}`; trainers.push({ id, label: id, copyable: copyableOf(sources, id) });
    }
  }
  const itemText = source("item_constants.asm");
  const machineItems = codeLines(itemText).flatMap(l => {
    const m = /^\s*add_(tm|hm)\s+(\w+)\s*$/.exec(stripComment(l.text));
    return m ? [`${m[1]!.toUpperCase()}_${m[2]!}`] : [];
  });
  const items = [...new Set([...parseConstDefs(itemText).keys(), ...machineItems])].filter(optionName);
  const flags = constCounter(source("event_flags.asm"), join(root, "constants/event_flags.asm")).map(c => c.name).filter(n => n.startsWith("EVENT_"));
  const maps = codeLines(source("map_constants.asm")).flatMap(l => {
    const m = /^\s*map_const\s+(\w+)/.exec(stripComment(l.text)); return m ? [m[1]!] : [];
  });
  return { family: "gbc", sprites: constCounter(source("sprite_constants.asm"), join(root, "constants/sprite_constants.asm")).map(c => c.name).filter(n => n.startsWith("SPRITE_") && optionName(n)), movements: withPrefix("SPRITEMOVEDATA_"), flags,
    vars: [], items, trainers, bgTypes: withPrefix("BGEVENT_").filter(n => n !== "BGEVENT_COPY"),
    facings: [], secretBases: [], palettes: ["0", ...withPrefix("PAL_NPC_")], maps, objectCap: 15,
    freeFlagSlots: gbcEventGap(source("event_flags.asm"), join(root, "constants/event_flags.asm"))?.remaining ?? 0, freeVarSlots: 0, species: lists.species, moves: lists.moves,
    ...(blocked !== undefined ? { newTrainerBlocked: blocked } : {}) };
}

/** home/map.asm:234-235 calls CheckWarpCollision; engine/overworld/tile_events.asm:1-16
 * accepts COLL_PIT, COLL_PIT_68, or high nibble HI_NYBBLE_WARPS ($70).
 * constants/collision_constants.asm:66-81 names the full warp collision family.
 */
export function gbcWarpCapable(coll: number, names: Map<number, string>): boolean {
  if (!Number.isInteger(coll) || coll < 0 || coll > 255) return false;
  return (coll & 0xf0) === 0x70 || names.get(coll) === "COLL_PIT" || names.get(coll) === "COLL_PIT_68";
}

/** home/map.asm:1714-1741 GetCoordTile: rr d adds 1 for odd x;
 * rr e adds 2 for odd y. Collision quarters are TL, TR, BL, BR.
 */
export function gbcEventQuarter(x: number, y: number): number {
  return (x & 1) + 2 * (y & 1);
}
export function gbcTileWarpCapable(blockCollisions: readonly number[], x: number, y: number, names: Map<number, string>): boolean {
  const coll = blockCollisions[gbcEventQuarter(x, y)];
  return coll !== undefined && gbcWarpCapable(coll, names);
}
