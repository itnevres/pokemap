import { codeLines, splitArgs, stripComment } from "../gbc/load/asm.js";

export interface GbcClassConst {
  name: string;
  start: number;
  end: number;
}

export interface GbcClassBlock {
  className: string;
  start: number;
  consts: GbcClassConst[];
  lastEnd: number;
  irregular?: string;
}

export interface GbcMember {
  level: string;
  species: string;
  item?: string;
  moves?: string[];
  start: number;
  end: number;
}

/** Spans in this module are JS string indices (UTF-16 units), not byte offsets: splice strings, not Buffers. */
export type GbcPartyKind = "NORMAL" | "MOVES" | "ITEM" | "ITEM_MOVES";

export interface GbcTrainer {
  name: string;
  typeText: string;
  start: number;
  end: number;
  terminated: boolean;
  leadComment?: string;
  kind: GbcPartyKind | null;
  members: GbcMember[];
  unsupported?: string;
}

export interface GbcGroup {
  label: string;
  start: number;
  labelEnd: number;
  trainers: GbcTrainer[];
  lastEnd: number;
  malformed?: string;
}

export interface GbcClassCheck {
  className: string;
  consts: number;
  trainers: number;
  group?: string;
  ok: boolean;
  reason?: string;
}

export function readGbcClassBlocks(constantsText: string): GbcClassBlock[] {
  const blocks: GbcClassBlock[] = [];
  let block: GbcClassBlock | undefined;
  for (const line of codeLines(constantsText)) {
    const code = stripComment(line.text);
    const header = /^\s*trainerclass\s+(\w+)\s*$/.exec(code);
    if (header) {
      block = { className: header[1]!, start: line.start, consts: [], lastEnd: line.end };
      blocks.push(block);
      continue;
    }
    if (!block) continue;
    const constant = /^\s*const\s+(\w+)\s*$/.exec(code);
    if (constant) {
      block.consts.push({ name: constant[1]!, start: line.start, end: line.end });
      block.lastEnd = line.end;
    }
    // Counter-changing directives make positional IDs unsafe even if counts match.
    const irregular = /^\s*(const_skip|const_next|const_def|shift_const)\b/.exec(code);
    if (irregular) block.irregular ??= `Counter directive ${irregular[1]}`;
  }
  return blocks;
}

function classify(typeText: string): { kind: GbcPartyKind | null; unsupported?: string } {
  if (typeText === "") return { kind: null, unsupported: "Missing trainer type" };
  const flags = typeText.split("|").map((part) => part.trim().replace(/^TRAINERTYPE_/, ""));
  // Preserve this priority when several unsupported flags are ORed together.
  if (flags.includes("VARIABLE")) return { kind: null, unsupported: "variable-by-badge party" };
  if (flags.includes("RANDOM")) return { kind: null, unsupported: "RANDOM party" };
  for (const flag of ["NICKNAME", "DVS", "STAT_EXP", "HAPPINESS"]) {
    if (flags.includes(flag)) return { kind: null, unsupported: `Unsupported flag ${flag}` };
  }
  const unknown = flags.find((flag) => !["NORMAL", "MOVES", "ITEM", "ITEM_MOVES"].includes(flag));
  if (unknown !== undefined) return { kind: null, unsupported: `Unknown flag ${unknown}` };
  const item = flags.includes("ITEM") || flags.includes("ITEM_MOVES");
  const moves = flags.includes("MOVES") || flags.includes("ITEM_MOVES");
  return { kind: item ? (moves ? "ITEM_MOVES" : "ITEM") : (moves ? "MOVES" : "NORMAL") };
}

export function readGbcGroups(partiesText: string): GbcGroup[] {
  const groups: GbcGroup[] = [];
  let group: GbcGroup | undefined;
  let trainer: GbcTrainer | undefined;
  let previous: { lineIndex: number; text: string } | undefined;

  const finishTrainer = (): void => {
    if (!trainer || !group) return;
    if (!trainer.terminated) group.malformed ??= `Trainer ${trainer.name} missing db -1`;
    if (trainer.kind !== null && (trainer.members.length < 1 || trainer.members.length > 6)) {
      trainer.unsupported = `Party has ${trainer.members.length} members, expected 1 to 6`;
      trainer.kind = null;
      trainer.members = [];
    }
    group.trainers.push(trainer);
    group.lastEnd = trainer.end;
    trainer = undefined;
  };

  for (const line of codeLines(partiesText)) {
    // codeLines emits a synthetic empty line after a final newline, not file content.
    if (line.start === partiesText.length && line.end === line.start) continue;
    const code = stripComment(line.text);
    const label = /^(\w+)::?\s*$/.exec(code);
    const header = /^\s*db\s+"([^"]*)@"\s*,\s*(.+)$/.exec(code);
    if (label || /^\s*SECTION\b/.test(code)) {
      finishTrainer();
      group = undefined;
      if (label?.[1]?.endsWith("Group")) {
        group = { label: label[1], start: line.start, labelEnd: line.end, trainers: [], lastEnd: line.end };
        groups.push(group);
      }
    } else if (group && header) {
      // A new header closes an unterminated trainer without consuming the new line.
      finishTrainer();
      // The first argument is the type; later ones (RANDOM's count and list) are not read.
      let typeText = "";
      let badArguments = false;
      try {
        typeText = splitArgs(header[2]!)[0] ?? "";
      } catch {
        badArguments = true;
      }
      trainer = {
        name: header[1]!, typeText, start: line.start, end: line.end,
        terminated: false, members: [], ...classify(typeText),
      };
      if (badArguments) {
        trainer.kind = null;
        trainer.unsupported = "Invalid header arguments";
      }
      // Adjacency is physical: skipped MACRO lines cannot supply a lead comment.
      if (previous?.lineIndex === line.lineIndex - 1 && /^\s*;/.test(previous.text)) {
        trainer.leadComment = previous.text.trim();
      }
    } else if (trainer) {
      // Only code lines extend the span: blank and comment lines after an unterminated trainer belong to what follows.
      if (code.trim() !== "") trainer.end = line.end;
      if (/^\s*db\s+-1\s*$/.test(code)) {
        trainer.terminated = true;
        finishTrainer();
      } else if (code.trim() !== "" && trainer.kind !== null) {
        // Unsupported layouts (including VARIABLE sub-parties and their `db $fe`) are span-only reads. In a supported
        // trainer `db $fe` is a one-field line, so it fails the member check below and makes the trainer unsupported.
        const member = /^\s*db(?:\s+(.*))?$/.exec(code);
        let args: string[] = [];
        try {
          if (member) args = splitArgs(member[1] ?? "");
        } catch {
          // A missing field is unsupported, never silently shifted left.
        }
        const kind = trainer.kind;
        const expected = { NORMAL: 2, ITEM: 3, MOVES: 6, ITEM_MOVES: 7 }[kind];
        if (!member || args.length !== expected) {
          trainer.kind = null;
          trainer.members = [];
          trainer.unsupported = `Invalid member: expected ${expected} fields`;
        } else {
          const parsed: GbcMember = { level: args[0]!, species: args[1]!, start: line.start, end: line.end };
          if (kind === "ITEM" || kind === "ITEM_MOVES") parsed.item = args[2]!;
          // ITEM_MOVES stores the item before the four moves.
          if (kind === "MOVES" || kind === "ITEM_MOVES") parsed.moves = args.slice(kind === "MOVES" ? 2 : 3);
          trainer.members.push(parsed);
        }
      }
    } else if (group && code.trim() !== "") {
      // Code between trainers (an orphan member line, a second `db -1`) changes what the game reads: refuse the group.
      group.malformed ??= `Unexpected line outside a trainer: ${code.trim()}`;
    }
    previous = line;
  }
  finishTrainer();
  return groups;
}

export function checkPositions(blocks: GbcClassBlock[], groups: GbcGroup[]): GbcClassCheck[] {
  const classes = blocks.filter((block) => block.className !== "TRAINER_NONE");
  return classes.map((block, index) => {
    const group = groups[index];
    const consts = block.consts.length;
    const trainers = group?.trainers.length ?? 0;
    const reasons: string[] = [];
    // A global count mismatch invalidates every positional pairing.
    if (classes.length !== groups.length) reasons.push(`${classes.length} classes but ${groups.length} groups`);
    if (consts !== trainers) reasons.push(`${consts} consts but ${trainers} trainers`);
    if (block.irregular) reasons.push(block.irregular);
    if (group?.malformed) reasons.push(group.malformed);
    const result: GbcClassCheck = { className: block.className, consts, trainers, ok: reasons.length === 0 };
    if (group) result.group = group.label;
    if (reasons.length) result.reason = reasons.join("; ");
    return result;
  });
}
