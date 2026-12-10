// GBA (pokeemerald family) trainer readers: opponents.h, trainers.h, trainer_parties.h.
// Pure functions of the text passed in. Spans are half-open offsets into that exact text.
// Anything not recognised becomes "opaque" with a reason; nothing here throws on odd input.

export interface Span { start: number; end: number }

// ---------------------------------------------------------------- scanner

/** Fill character for the inside of string and char literals in the masked text. */
const FILL = "\u0001";

/**
 * The one tokenizer. Returns a copy of `text` with the SAME length (so offsets carry over) in which
 * comments are blanked to spaces and the insides of "..." and '...' literals are replaced by FILL.
 * Preprocessor lines (`#if`, `#define`, ...) are blanked too unless `keepPreprocessor` is set.
 * Line terminators are always kept. Structural scanning on the result needs no literal awareness.
 */
function maskCode(text: string, keepPreprocessor: boolean): string {
  const n = text.length;
  const out: string[] = [];
  let copied = 0;
  const replace = (from: number, to: number, fill: string, keepNewlines: boolean): void => {
    if (from > copied) out.push(text.slice(copied, from));
    let chunk = "";
    for (let k = from; k < to; k++) {
      const ch = text[k];
      chunk += keepNewlines && (ch === "\n" || ch === "\r") ? ch : fill;
    }
    out.push(chunk);
    copied = to;
  };
  let i = 0;
  while (i < n) {
    const c = text[i];
    if (c === "\n") { i++; continue; }
    if (c === " " || c === "\t" || c === "\r") { i++; continue; }
    if (c === "/" && text[i + 1] === "/") {
      let j = i + 2;
      while (j < n && text[j] !== "\n" && text[j] !== "\r") j++;
      replace(i, j, " ", true);
      i = j;
      continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      const close = text.indexOf("*/", i + 2);
      const j = close === -1 ? n : close + 2;
      replace(i, j, " ", true);
      i = j;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && text[j] !== c && text[j] !== "\n" && text[j] !== "\r") {
        if (text[j] === "\\" && text[j + 1] === "\r" && text[j + 2] === "\n") j += 3;
        else if (text[j] === "\\" && j + 1 < n && text[j + 1] !== "\r") j += 2;
        else j++;
      }
      if (j < n && text[j] === c) {
        replace(i + 1, j, FILL, true);
        i = j + 1;
        continue;
      }
    }
    i++;
  }
  if (copied < n) out.push(text.slice(copied));
  const masked = out.join("");
  if (keepPreprocessor) return masked;
  // Mask comments first, including those opened on directive lines. A leading comment
  // is whitespace for directive recognition, and multiline comments retain their state.
  let continued = false;
  return masked.replace(/[^\n]*(?:\n|$)/g, (line: string, offset: number) => {
    const directive = continued || /^[ \t\r]*#/.test(line);
    // Continuations are physical source spelling, even if the slash was masked in a comment.
    continued = directive && /\\\r?\n$/.test(text.slice(offset, offset + line.length));
    return directive ? line.replace(/[^\r\n]/g, " ") : line;
  });
}

/** Index of the `}` matching the `{` at `open`, or -1. Works on masked text. */
function matchBrace(m: string, open: number): number {
  let depth = 0;
  for (let i = open; i < m.length; i++) {
    const c = m[i];
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Splits at depth-zero commas; preserves empty entries except a single trailing one. */
function splitTop(m: string, start: number, end: number): Span[] {
  const parts: Span[] = [];
  let depth = 0;
  let from = start;
  const push = (a: number, b: number): void => {
    while (a < b && /\s/.test(m[a]!)) a++;
    while (b > a && /\s/.test(m[b - 1]!)) b--;
    parts.push({ start: a, end: b });
  };
  for (let i = start; i < end; i++) {
    const c = m[i];
    if (c === "{" || c === "(" || c === "[") depth++;
    else if (c === "}" || c === ")" || c === "]") depth--;
    else if (c === "," && depth === 0) {
      push(from, i);
      from = i + 1;
    }
  }
  push(from, end);
  if (parts[parts.length - 1]!.start === parts[parts.length - 1]!.end) parts.pop();
  return parts;
}

interface Entry { name: string; value: string; valueStart: number; valueEnd: number }

/** Parses `.name = value` out of a trimmed range of masked text; null when it is not that shape. */
function parseEntry(m: string, r: Span): Entry | null {
  const mt = /^\.([A-Za-z_]\w*)\s*=\s*/.exec(m.slice(r.start, r.end));
  if (!mt) return null;
  const valueStart = r.start + mt[0].length;
  if (valueStart >= r.end) return null;
  return { name: mt[1]!, value: m.slice(valueStart, r.end), valueStart, valueEnd: r.end };
}

// ---------------------------------------------------- include/constants/opponents.h

export interface GbaOpponentDefine {
  name: string;
  id: number;
  span: Span;
  valueSpan: Span;
}
export interface GbaOpponentCount { value: number; span: Span; valueSpan: Span }
export interface GbaOpponents {
  trainers: GbaOpponentDefine[];
  trainersCount: GbaOpponentCount | null;
  maxTrainersCount: GbaOpponentCount | null;
  opaque: { name: string; reason: string }[];
}

export function readGbaOpponents(text: string): GbaOpponents {
  const m = maskCode(text, true);
  const result: GbaOpponents = { trainers: [], trainersCount: null, maxTrainersCount: null, opaque: [] };
  const re = /^[ \t]*(#[ \t]*define[ \t]+(TRAINER_\w+|TRAINERS_COUNT|MAX_TRAINERS_COUNT)([ \t]+[^\n]*)?)$/gm;
  let mt: RegExpExecArray | null;
  while ((mt = re.exec(m)) !== null) {
    const name = mt[2]!;
    const lineStart = mt.index + mt[0].indexOf("#");
    let lineEnd = mt.index + mt[0].length;
    if (m[lineEnd - 1] === "\r") lineEnd--;
    const rest = mt[3] ?? "";
    const restStart = mt.index + mt[0].length - rest.length;
    const lead = /^[ \t]*/.exec(rest)![0].length;
    const valueText = rest.trim();
    const valueStart = restStart + lead;
    if (/^(0|[1-9][0-9]*)$/.test(valueText)) {
      const span = { start: lineStart, end: lineEnd };
      const valueSpan = { start: valueStart, end: valueStart + valueText.length };
      const value = parseInt(valueText, 10);
      if (name === "TRAINERS_COUNT") {
        if (!result.trainersCount) result.trainersCount = { value, span, valueSpan };
      } else if (name === "MAX_TRAINERS_COUNT") {
        if (!result.maxTrainersCount) result.maxTrainersCount = { value, span, valueSpan };
      } else {
        result.trainers.push({ name, id: value, span, valueSpan });
      }
    } else {
      const reason = valueText === ""
        ? "define has no value"
        : /^0[xX]/.test(valueText)
          ? `value "${valueText}" is hex, not a plain decimal`
          : /^[A-Za-z_]\w*$/.test(valueText)
            ? `value "${valueText}" is another define, not a plain decimal`
            : `value "${valueText}" is an expression, not a plain decimal`;
      result.opaque.push({ name, reason });
    }
  }
  return result;
}

// ------------------------------------------------------------ src/data/trainers.h

export type GbaPartyMacro = "NO_ITEM_DEFAULT_MOVES" | "NO_ITEM_CUSTOM_MOVES" | "ITEM_DEFAULT_MOVES" | "ITEM_CUSTOM_MOVES";
export interface GbaTrainerFields {
  trainerClass: string;
  encounterMusicGender: string;
  trainerPic: string;
  trainerName: string;
  trainerNameSpan: Span;
  items: string;
  doubleBattle: string;
  aiFlags: string;
  partyMacro: GbaPartyMacro;
  partyArg: string;
  partyArgSpan: Span;
}
export interface GbaTrainerRow {
  constant: string;
  span: Span;
  braceOnNextLine: boolean;
  fields: GbaTrainerFields | null;
  opaque: string | null;
}
export interface GbaTrainerRows {
  rows: GbaTrainerRow[];
  arrayCloseOffset: number | null;
}

const PARTY_MACROS: readonly GbaPartyMacro[] = [
  "NO_ITEM_DEFAULT_MOVES", "NO_ITEM_CUSTOM_MOVES", "ITEM_DEFAULT_MOVES", "ITEM_CUSTOM_MOVES",
];
const ROW_FIELD_ORDER = [
  "trainerClass", "encounterMusic_gender", "trainerPic", "trainerName", "items", "doubleBattle", "aiFlags", "party",
] as const;

type RowParse = { fields: GbaTrainerFields } | { opaque: string };

function parseRowBody(text: string, m: string, open: number, close: number): RowParse {
  const entries: Entry[] = [];
  for (const r of splitTop(m, open + 1, close)) {
    const e = parseEntry(m, r);
    if (!e) return { opaque: `unrecognised entry "${m.slice(r.start, r.end).slice(0, 40)}"` };
    entries.push(e);
  }
  const got = entries.map((e) => e.name);
  if (got.length !== ROW_FIELD_ORDER.length || got.some((g, i) => g !== ROW_FIELD_ORDER[i])) {
    return { opaque: `fields are not the expected ${ROW_FIELD_ORDER.length} in fixed order (got: ${got.join(", ") || "none"})` };
  }
  const simple = (e: Entry): string | null => (/^\w+$/.test(e.value) ? e.value : null);
  const cls = entries[0]!, music = entries[1]!, pic = entries[2]!, name = entries[3]!;
  const items = entries[4]!, dbl = entries[5]!, ai = entries[6]!, party = entries[7]!;
  for (const e of [cls, pic, dbl]) {
    if (simple(e) === null) return { opaque: `.${e.name} value "${e.value}" is an expression` };
  }
  // The subject writes the music/gender field as a `|` flag union (F_TRAINER_FEMALE | ...).
  if (!/^\w+(\s*\|\s*\w+)*$/.test(music.value)) return { opaque: `.encounterMusic_gender value "${music.value}" is an expression` };
  const nameMatch = /^_\(\s*"([^"]*)"\s*\)$/.exec(name.value);
  if (!nameMatch) return { opaque: `.trainerName value "${name.value.slice(0, 40)}" is not _("...")` };
  const nameStart = name.valueStart + name.value.indexOf('"') + 1;
  const nameEnd = nameStart + nameMatch[1]!.length;
  const rawName = text.slice(nameStart, nameEnd);
  let decodedName = "";
  for (let i = 0; i < rawName.length; i++) {
    if (rawName[i] !== "\\") { decodedName += rawName[i]; continue; }
    const escaped = rawName[++i];
    if (escaped !== '"' && escaped !== "\\") return { opaque: ".trainerName contains an unsupported escape" };
    decodedName += escaped;
  }
  if (!/^\{\s*(?:[A-Z][A-Z0-9_]*(?:\s*,\s*[A-Z][A-Z0-9_]*)*\s*,?\s*)?\}$/.test(items.value)) {
    return { opaque: `.items value "${items.value.slice(0, 40)}" is not a list of identifiers` };
  }
  if (!/^\w+(\s*\|\s*\w+)*$/.test(ai.value)) return { opaque: `.aiFlags value "${ai.value.slice(0, 60)}" is an expression` };
  const pm = /^(\w+)\(\s*(\w+)\s*\)$/.exec(party.value);
  if (!pm) return { opaque: `.party value "${party.value.slice(0, 40)}" is not MACRO(identifier)` };
  const macro = PARTY_MACROS.find((x) => x === pm[1]);
  if (!macro) return { opaque: `unknown party macro ${pm[1]}` };
  const argStart = party.valueStart + party.value.indexOf(pm[2]!, pm[1]!.length);
  return {
    fields: {
      trainerClass: cls.value,
      encounterMusicGender: music.value,
      trainerPic: pic.value,
      trainerName: decodedName,
      trainerNameSpan: { start: nameStart, end: nameEnd },
      items: items.value,
      doubleBattle: dbl.value,
      aiFlags: ai.value,
      partyMacro: macro,
      partyArg: pm[2]!,
      partyArgSpan: { start: argStart, end: argStart + pm[2]!.length },
    },
  };
}

export function readGbaTrainerRows(text: string): GbaTrainerRows {
  const m = maskCode(text, false);
  const rows: GbaTrainerRow[] = [];
  const head = /\bgTrainers\s*\[[^\]]*\]\s*=\s*\{/.exec(m);
  if (!head) return { rows, arrayCloseOffset: null };
  let i = head.index + head[0].length;
  let arrayCloseOffset: number | null = null;
  let arrayDepth = 1;
  const n = m.length;
  while (i < n) {
    const c = m[i];
    if (c === "{") { arrayDepth++; i++; continue; }
    if (c === "}") {
      arrayDepth--;
      if (arrayDepth === 0) { arrayCloseOffset = i; break; }
      i++; continue;
    }
    if (c !== "[" || arrayDepth !== 1) { i++; continue; }
    const des = /^\[\s*(TRAINER_\w+)\s*\]\s*=(\s*)/.exec(m.slice(i));
    if (!des) { i++; continue; }
    const start = i;
    const constant = des[1]!;
    const afterEq = i + des[0].length;
    const braceOnNextLine = /[\n\r]/.test(des[2]!);
    if (m[afterEq] !== "{") {
      // Not a brace row: consume to the next top-level comma.
      let j = afterEq;
      let depth = 0;
      while (j < n) {
        const d = m[j];
        if (d === "{" || d === "(" || d === "[") depth++;
        else if (d === "}" || d === ")" || d === "]") {
          if (depth === 0) break;
          depth--;
        } else if (d === "," && depth === 0) { j++; break; }
        j++;
      }
      let end = j;
      while (end > start && /\s/.test(text[end - 1]!)) end--;
      rows.push({ constant, span: { start, end }, braceOnNextLine: false, fields: null, opaque: "designator is not followed by a brace initializer" });
      i = j;
      continue;
    }
    const close = matchBrace(m, afterEq);
    if (close === -1) {
      let end = n;
      while (end > start && /\s/.test(text[end - 1]!)) end--;
      rows.push({ constant, span: { start, end }, braceOnNextLine, fields: null, opaque: "unbalanced braces: row never closes" });
      break;
    }
    let end = close + 1;
    let k = end;
    while (k < n && (m[k] === " " || m[k] === "\t")) k++;
    if (m[k] === ",") end = k + 1;
    let row: GbaTrainerRow;
    if (constant === "TRAINER_NONE") {
      row = {
        constant, span: { start, end }, braceOnNextLine, fields: null,
        opaque: "TRAINER_NONE is the empty trainer: its row has its own shape (.partyFlags, .partySize, .party = {...})",
      };
    } else {
      const parsed = parseRowBody(text, m, afterEq, close);
      row = "fields" in parsed
        ? { constant, span: { start, end }, braceOnNextLine, fields: parsed.fields, opaque: null }
        : { constant, span: { start, end }, braceOnNextLine, fields: null, opaque: parsed.opaque };
    }
    rows.push(row);
    i = end;
  }
  return { rows, arrayCloseOffset };
}

// ------------------------------------------------------ src/data/trainer_parties.h

export type GbaPartyKind = GbaPartyMacro;
export interface GbaPartyMember {
  iv: number; lvl: number; species: string;
  heldItem: string | null;
  moves: string[] | null;
  span: Span;
}
export interface GbaParty {
  name: string;
  structName: string;
  kind: GbaPartyKind | null;
  members: GbaPartyMember[];
  opaque: string | null;
  span: Span;
}

const STRUCT_KINDS: Record<string, GbaPartyKind> = {
  TrainerMonNoItemDefaultMoves: "NO_ITEM_DEFAULT_MOVES",
  TrainerMonNoItemCustomMoves: "NO_ITEM_CUSTOM_MOVES",
  TrainerMonItemDefaultMoves: "ITEM_DEFAULT_MOVES",
  TrainerMonItemCustomMoves: "ITEM_CUSTOM_MOVES",
};

type MemberParse = { member: GbaPartyMember } | { opaque: string };

function parseMember(m: string, open: number, close: number, kind: GbaPartyKind): MemberParse {
  const seen = new Map<string, Entry>();
  for (const r of splitTop(m, open + 1, close)) {
    const e = parseEntry(m, r);
    if (!e) return { opaque: `unrecognised member entry "${m.slice(r.start, r.end).slice(0, 40)}"` };
    if (!["iv", "lvl", "species", "heldItem", "moves"].includes(e.name)) return { opaque: `unknown member field .${e.name}` };
    if (seen.has(e.name)) return { opaque: `duplicate member field .${e.name}` };
    seen.set(e.name, e);
  }
  const hasItem = kind === "ITEM_DEFAULT_MOVES" || kind === "ITEM_CUSTOM_MOVES";
  const hasMoves = kind === "NO_ITEM_CUSTOM_MOVES" || kind === "ITEM_CUSTOM_MOVES";
  for (const req of ["iv", "lvl", "species"]) {
    if (!seen.has(req)) return { opaque: `member is missing .${req}` };
  }
  // .heldItem is optional for ITEM_* kinds: the subject has members that omit it (zero-initialised).
  if (!hasItem && seen.has("heldItem")) return { opaque: `${kind} member must not have .heldItem` };
  if (hasMoves && !seen.has("moves")) return { opaque: `${kind} member is missing .moves` };
  if (!hasMoves && seen.has("moves")) return { opaque: `${kind} member must not have .moves` };
  const iv = seen.get("iv")!;
  const lvl = seen.get("lvl")!;
  const species = seen.get("species")!;
  if (!/^(0|[1-9][0-9]*)$/.test(iv.value)) return { opaque: `.iv value "${iv.value}" is not a plain decimal` };
  if (!/^(0|[1-9][0-9]*)$/.test(lvl.value)) return { opaque: `.lvl value "${lvl.value}" is not a plain decimal` };
  if (!/^\w+$/.test(species.value)) return { opaque: `.species value "${species.value}" is an expression` };
  const held = seen.get("heldItem");
  if (held && !/^\w+$/.test(held.value)) return { opaque: `.heldItem value "${held.value}" is an expression` };
  let moves: string[] | null = null;
  const mv = seen.get("moves");
  if (mv) {
    const mm = /^\{\s*(\w+(?:\s*,\s*\w+)*)\s*,?\s*\}$/.exec(mv.value);
    if (!mm) return { opaque: `.moves value "${mv.value.slice(0, 60)}" is not a list of identifiers` };
    moves = mm[1]!.split(",").map((s) => s.trim());
  }
  return {
    member: {
      iv: parseInt(iv.value, 10),
      lvl: parseInt(lvl.value, 10),
      species: species.value,
      heldItem: held ? held.value : null,
      moves,
      span: { start: open, end: close + 1 },
    },
  };
}

export function readGbaParties(text: string): { parties: GbaParty[] } {
  const m = maskCode(text, false);
  const parties: GbaParty[] = [];
  const re = /(?:\bstatic\s+)?\bconst\s+struct\s+(\w+)\s+(\w+)\s*\[[^\]]*\]\s*=\s*/g;
  let mt: RegExpExecArray | null;
  while ((mt = re.exec(m)) !== null) {
    const start = mt.index;
    const structName = mt[1]!;
    const name = mt[2]!;
    const kind = Object.prototype.hasOwnProperty.call(STRUCT_KINDS, structName) ? STRUCT_KINDS[structName] ?? null : null;
    const open = mt.index + mt[0].length;
    if (m[open] !== "{") {
      let end = open;
      for (; end < m.length; end++) {
        // Masked strings/comments cannot contribute semicolons. Recover even if
        // an unsupported initializer has unmatched parentheses or brackets.
        if (m[end] === ";") { end++; break; }
      }
      parties.push({ name, structName, kind, members: [], opaque: "declaration is not a brace initializer", span: { start, end } });
      re.lastIndex = end;
      continue;
    }
    const close = matchBrace(m, open);
    if (close === -1) {
      let end = m.length;
      while (end > start && /\s/.test(text[end - 1]!)) end--;
      parties.push({ name, structName, kind, members: [], opaque: "unbalanced braces: array never closes", span: { start, end } });
      break;
    }
    let end = close + 1;
    let k = end;
    while (k < m.length && /\s/.test(m[k]!)) k++;
    const hasSemi = m[k] === ";";
    if (hasSemi) end = k + 1;
    re.lastIndex = end;

    let opaque: string | null = null;
    const members: GbaPartyMember[] = [];
    if (kind === null) {
      opaque = `unknown struct ${structName}`;
    } else if (!hasSemi) {
      opaque = "declaration is not closed by ';'";
    } else {
      for (const range of splitTop(m, open + 1, close)) {
        if (m[range.start] !== "{") { opaque = "expected a brace member separated by one comma"; break; }
        const mc = matchBrace(m, range.start);
        if (mc !== range.end - 1) { opaque = "member must end before the separating comma"; break; }
        const parsed = parseMember(m, range.start, mc, kind);
        if ("member" in parsed) members.push(parsed.member);
        else { opaque = parsed.opaque; break; }
      }
    }
    parties.push({
      name, structName, kind,
      members: opaque === null ? members : [],
      opaque,
      span: { start, end },
    });
  }
  return { parties };
}
