// Pure text parsers for the GBA region-map sources (plan 15a, task 1b).
// Everything here works on text only: no file access, never throws.

/** Blank out `//` and block comments, keeping every newline and every offset. */
export function stripComments(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") {
        out += text[i] === "\r" ? "\r" : " ";
        i++;
      }
    } else if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        out += text[i] === "\n" || text[i] === "\r" ? text[i] : " ";
        i++;
      }
      if (i < text.length) {
        out += "  ";
        i += 2;
      }
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

export function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text[i] === "\n") line++;
  return line;
}

// ---------------------------------------------------------------- expressions

type Tok = { t: "num" | "name" | "op"; v: string };

function tokenize(expr: string): Tok[] | null {
  const toks: Tok[] = [];
  let i = 0;
  while (i < expr.length) {
    const rest = expr.slice(i);
    const ws = /^\s+/.exec(rest);
    if (ws) {
      i += ws[0].length;
      continue;
    }
    const num = /^(?:0[xX][0-9a-fA-F]+|\d+)[uUlL]*/.exec(rest);
    if (num) {
      toks.push({ t: "num", v: num[0] });
      i += num[0].length;
      continue;
    }
    const name = /^[A-Za-z_]\w*/.exec(rest);
    if (name) {
      toks.push({ t: "name", v: name[0] });
      i += name[0].length;
      continue;
    }
    const ch = rest[0]!;
    if ("+-*/()".includes(ch)) {
      toks.push({ t: "op", v: ch });
      i++;
      continue;
    }
    return null;
  }
  return toks;
}

const MAX_EXPR_DEPTH = 64;
const MAX_INIT_DEPTH = 16;

/** Integer expression (+ - * / parentheses, literals, defined names). Null when anything is unresolvable. */
export function evalIntExpr(expr: string, defines: Map<string, number>): number | null {
  const toks = tokenize(expr);
  if (!toks || toks.length === 0) return null;
  let pos = 0;
  let failed = false;
  let depth = 0;

  const peek = (): Tok | undefined => toks[pos];
  const sum = (): number => {
    let left = product();
    for (let t = peek(); t && t.t === "op" && (t.v === "+" || t.v === "-"); t = peek()) {
      pos++;
      const right = product();
      left = t.v === "+" ? left + right : left - right;
    }
    return left;
  };
  const product = (): number => {
    let left = unary();
    for (let t = peek(); t && t.t === "op" && (t.v === "*" || t.v === "/"); t = peek()) {
      pos++;
      const right = unary();
      if (t.v === "/" && right === 0) {
        failed = true;
        return 0;
      }
      left = t.v === "*" ? left * right : Math.trunc(left / right);
    }
    return left;
  };
  const unary = (): number => {
    if (depth >= MAX_EXPR_DEPTH) {
      failed = true;
      return 0;
    }
    depth++;
    try {
      const t = peek();
      if (t && t.t === "op" && t.v === "-") {
        pos++;
        return -unary();
      }
      return atom();
    } finally {
      depth--;
    }
  };
  const atom = (): number => {
    const t = peek();
    if (!t) {
      failed = true;
      return 0;
    }
    pos++;
    if (t.t === "num") return parseInt(t.v.replace(/[uUlL]+$/, ""), t.v.toLowerCase().startsWith("0x") ? 16 : 10);
    if (t.t === "name") {
      const v = defines.get(t.v);
      if (v === undefined) {
        failed = true;
        return 0;
      }
      return v;
    }
    if (t.v === "(") {
      const v = sum();
      const close = peek();
      if (!close || close.v !== ")") failed = true;
      else pos++;
      return v;
    }
    failed = true;
    return 0;
  };

  const value = sum();
  if (failed || pos !== toks.length) return null;
  return value;
}

export function parseDefines(text: string): Map<string, number> {
  const defines = new Map<string, number>();
  for (const line of stripComments(text).split(/\r?\n/)) {
    const m = /^[ \t]*#[ \t]*define[ \t]+([A-Za-z_]\w*)(\()?[ \t]*(.*)$/.exec(line);
    if (!m || m[2] !== undefined) continue;
    const name = m[1];
    const body = m[3];
    if (name === undefined || body === undefined || body.trim() === "") continue;
    const value = evalIntExpr(body, defines);
    if (value !== null) defines.set(name, value);
  }
  return defines;
}

/**
 * Adds the constants of plain `enum {...}` blocks to `defines`; an existing name wins.
 * A name is left out when two blocks give it different values (`#if`/`#else` branches), or when any block names it where its value
 * cannot be read (a body with a preprocessor line, or at and after an unknown value): which one is compiled is unknown.
 */
export function addEnumConstants(text: string, defines: Map<string, number>): void {
  const added = new Map<string, number>();
  const unsure = new Set<string>();
  for (const m of stripComments(text).matchAll(/\benum\b(?:\s+[A-Za-z_]\w*)?\s*\{([^{}]*)\}/g)) {
    const body = m[1] ?? "";
    // Null once the values can no longer be counted.
    let next: number | null = body.includes("#") ? null : 0;
    for (const item of body.replace(/^[ \t]*#(?:[^\r\n]*\\\r?\n)*[^\r\n]*/gm, ",").split(",")) {
      const name = /^\s*([A-Za-z_]\w*)/.exec(item)?.[1];
      if (name === undefined) continue;
      const e = /^\s*[A-Za-z_]\w*\s*(?:=([^=]+))?$/.exec(item);
      const value: number | null = next === null || !e ? null : e[1] === undefined ? next : evalIntExpr(e[1], defines);
      if (value === null) {
        unsure.add(name);
        next = null;
        continue;
      }
      if (!defines.has(name)) {
        defines.set(name, value);
        added.set(name, value);
      } else if (added.has(name) && added.get(name) !== value) unsure.add(name);
      next = value + 1;
    }
  }
  // A real #define stays.
  for (const name of unsure) if (added.has(name)) defines.delete(name);
}

// ---------------------------------------------------------------- grids

export interface GridDecl {
  name: string;
  elementType: string;
  dims: string[];
  /** The `[...]` written before row `i` and before its cell `j`, checked against `i` and `j` by `resolveGrid`. */
  layers: { label: string | null; rows: string[][]; rowDesignators: (string | null)[]; cellDesignators: (string | null)[][] }[];
  line: number;
  error: string | null;
}

interface InitItem {
  designator: string | null;
  value: string | InitNode;
}
interface InitNode {
  items: InitItem[];
}

/** Parse the `{ ... }` starting at `start` (which must be `{`). Returns null when unbalanced. */
function parseInit(text: string, start: number, nest = 0): { node: InitNode; end: number } | null {
  if (nest > MAX_INIT_DEPTH) return null;
  let pos = start + 1;
  const items: InitItem[] = [];
  for (;;) {
    while (pos < text.length && /[\s,]/.test(text[pos]!)) pos++;
    if (pos >= text.length) return null;
    if (text[pos] === "}") return { node: { items }, end: pos + 1 };

    let designator: string | null = null;
    if (text[pos] === "[") {
      const close = text.indexOf("]", pos);
      if (close < 0) return null;
      designator = text.slice(pos + 1, close).trim();
      pos = close + 1;
      while (pos < text.length && /\s/.test(text[pos]!)) pos++;
      if (text[pos] === "=") pos++;
      while (pos < text.length && /\s/.test(text[pos]!)) pos++;
    }

    if (text[pos] === "{") {
      const inner = parseInit(text, pos, nest + 1);
      if (!inner) return null;
      items.push({ designator, value: inner.node });
      pos = inner.end;
      continue;
    }

    let depth = 0;
    const begin = pos;
    while (pos < text.length) {
      const ch = text[pos]!;
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (depth <= 0 && (ch === "," || ch === "}" || ch === "{")) break;
      pos++;
    }
    if (pos >= text.length) return null;
    const token = text.slice(begin, pos).trim();
    if (token !== "") items.push({ designator, value: token });
  }
}

function rowOf(node: InitNode): string[] | null {
  const cells: string[] = [];
  for (const item of node.items) {
    if (typeof item.value !== "string") return null;
    cells.push(item.value);
  }
  return cells;
}

function rowsOf(node: InitNode): string[][] | null {
  const rows: string[][] = [];
  for (const item of node.items) {
    if (typeof item.value === "string") return null;
    const row = rowOf(item.value);
    if (!row) return null;
    rows.push(row);
  }
  return rows;
}

/** Only for a node `rowsOf` accepted. */
const designatorsOf = (node: InitNode) => ({
  rowDesignators: node.items.map(i => i.designator),
  cellDesignators: node.items.map(i => (i.value as InitNode).items.map(c => c.designator)),
});

function layersOf(node: InitNode): GridDecl["layers"] | null {
  const layers: GridDecl["layers"] = [];
  for (const item of node.items) {
    if (typeof item.value === "string") return null;
    const rows = rowsOf(item.value);
    if (!rows) return null;
    layers.push({ label: item.designator, rows, ...designatorsOf(item.value) });
  }
  return layers;
}

const GRID_DECL_RE = /([A-Za-z_]\w*)\s+([A-Za-z_]\w*)((?:\s*\[[^[\]]*\]){2,3})\s*=\s*\{/g;

export function parseGridDecls(text: string): GridDecl[] {
  const clean = stripComments(text);
  const result: GridDecl[] = [];
  GRID_DECL_RE.lastIndex = 0;
  for (let m = GRID_DECL_RE.exec(clean); m; m = GRID_DECL_RE.exec(clean)) {
    const elementType = m[1];
    const name = m[2];
    const dimsText = m[3];
    if (elementType === undefined || name === undefined || dimsText === undefined) continue;
    if (elementType === "RegionMapLocation") continue;

    const dims = [...dimsText.matchAll(/\[([^[\]]*)\]/g)].map(d => (d[1] ?? "").trim());
    const braceAt = m.index + m[0].length - 1;
    const line = lineOf(clean, m.index + m[0].indexOf(name, elementType.length));
    const fail = (error: string): GridDecl => ({ name, elementType, dims, layers: [], line, error });

    const parsed = parseInit(clean, braceAt);
    if (!parsed) {
      result.push(fail("unbalanced braces"));
      continue;
    }
    GRID_DECL_RE.lastIndex = parsed.end;

    if (dims.length === 2) {
      const rows = rowsOf(parsed.node);
      result.push(
        rows
          ? { name, elementType, dims, layers: [{ label: null, rows, ...designatorsOf(parsed.node) }], line, error: null }
          : fail("a layer or a cell was found where a row of cells was expected"),
      );
    } else {
      const layers = layersOf(parsed.node);
      result.push(
        layers
          ? { name, elementType, dims, layers, line, error: null }
          : fail("a row or a cell was found where a layer was expected"),
      );
    }
  }
  return result;
}

export interface Grid {
  name: string;
  elementType: string;
  layers: { label: string | null; cells: string[][] }[];
  rows: number;
  cols: number;
  line: number;
}

export type ResolvedGrid =
  /** `unresolved` holds the layer names whose position could not be checked. */
  | { ok: true; grid: Grid; unresolved: string[] }
  | { ok: false; code: "GRID_SIZE_UNRESOLVED" | "GRID_SHAPE"; message: string };

export function resolveGrid(decl: GridDecl, defines: Map<string, number>): ResolvedGrid {
  if (decl.error !== null) return { ok: false, code: "GRID_SHAPE", message: decl.error };

  const threeD = decl.dims.length === 3;
  const layersTok = threeD ? decl.dims[0] : undefined;
  const rowsTok = decl.dims[threeD ? 1 : 0];
  const colsTok = decl.dims[threeD ? 2 : 1];
  if (rowsTok === undefined || colsTok === undefined) {
    return { ok: false, code: "GRID_SHAPE", message: "the declaration has no row/column dimensions" };
  }

  const rows = evalIntExpr(rowsTok, defines);
  if (rows === null) return { ok: false, code: "GRID_SIZE_UNRESOLVED", message: `unresolved dimension ${rowsTok}` };
  const cols = evalIntExpr(colsTok, defines);
  if (cols === null) return { ok: false, code: "GRID_SIZE_UNRESOLVED", message: `unresolved dimension ${colsTok}` };

  if (layersTok !== undefined) {
    const layerCount = evalIntExpr(layersTok, defines);
    if (layerCount !== null && layerCount !== decl.layers.length) {
      return { ok: false, code: "GRID_SHAPE", message: `layer count ${layerCount} differs from the ${decl.layers.length} layers in the body` };
    }
  }

  // Cells, rows and layers are read in source order, so a designator must not say otherwise.
  // A layer name such as LAYER_MAP may be an enum constant these defines do not hold: one plain name, used once, is accepted and listed as unresolved.
  const unresolved: string[] = [];
  for (const [li, layer] of decl.layers.entries()) {
    const layerAt = layer.label === null ? null : evalIntExpr(layer.label, defines);
    const badName = layer.label !== null && layerAt === null
      && (!/^[A-Za-z_]\w*$/.test(layer.label) || decl.layers.findIndex(l => l.label === layer.label) !== li);
    if (badName || (layerAt !== null && layerAt !== li)) {
      return { ok: false, code: "GRID_SHAPE", message: `layer designator [${layer.label}] is at position ${li}` };
    }
    if (layer.label !== null && layerAt === null) unresolved.push(layer.label);
    for (const [ri, d] of layer.rowDesignators.entries()) {
      if (d !== null && evalIntExpr(d, defines) !== ri) {
        return { ok: false, code: "GRID_SHAPE", message: `row designator [${d}] is at position ${ri}` };
      }
    }
    for (const row of layer.cellDesignators) {
      for (const [ci, d] of row.entries()) {
        if (d !== null && evalIntExpr(d, defines) !== ci) {
          return { ok: false, code: "GRID_SHAPE", message: `cell designator [${d}] is at position ${ci}` };
        }
      }
    }
  }

  for (const layer of decl.layers) {
    if (layer.rows.length !== rows) {
      return { ok: false, code: "GRID_SHAPE", message: `row count ${layer.rows.length} differs from the declared ${rows}` };
    }
    for (const row of layer.rows) {
      if (row.length !== cols) {
        return { ok: false, code: "GRID_SHAPE", message: `a row has ${row.length} cells, the declared width is ${cols}` };
      }
    }
  }

  return {
    ok: true,
    unresolved,
    grid: {
      name: decl.name,
      elementType: decl.elementType,
      layers: decl.layers.map(l => ({ label: l.label, cells: l.rows })),
      rows,
      cols,
      line: decl.line,
    },
  };
}

export interface Footprint {
  section: string;
  x: number;
  y: number;
  w: number;
  h: number;
  cells: number;
  layers: number[];
}

export function gridFootprints(grid: Grid): Footprint[] {
  const found = new Map<string, { x0: number; y0: number; x1: number; y1: number; cells: number; layers: Set<number> }>();
  grid.layers.forEach((layer, li) => {
    layer.cells.forEach((row, y) => {
      row.forEach((cell, x) => {
        if (cell === "MAPSEC_NONE" || cell === "0") return;
        const f = found.get(cell);
        if (!f) {
          found.set(cell, { x0: x, y0: y, x1: x, y1: y, cells: 1, layers: new Set([li]) });
          return;
        }
        f.x0 = Math.min(f.x0, x);
        f.y0 = Math.min(f.y0, y);
        f.x1 = Math.max(f.x1, x);
        f.y1 = Math.max(f.y1, y);
        f.cells++;
        f.layers.add(li);
      });
    });
  });
  return [...found].map(([section, f]) => ({
    section,
    x: f.x0,
    y: f.y0,
    w: f.x1 - f.x0 + 1,
    h: f.y1 - f.y0 + 1,
    cells: f.cells,
    layers: [...f.layers].sort((a, b) => a - b),
  }));
}

// ---------------------------------------------------------------- entry tables

export interface EntryRow {
  section: string;
  x: number;
  y: number;
  width: number;
  height: number;
  nameRef: string;
  line: number;
}

export interface EntryTable {
  name: string;
  line: number;
  rows: EntryRow[];
  badRows: { line: number; text: string }[];
}

const ENTRY_TABLE_RE = /\bRegionMapLocation\s+([A-Za-z_]\w*)\s*\[(?:[^[\]]|\[[^[\]]*\])*\]\s*=\s*\{/g;
const ENTRY_ROW_RE = /^\[\s*([A-Za-z_]\w*)\s*\]\s*=\s*\{((?:[^{}"]|"(?:[^"\\\r\n]|\\.)*")*)\}$/;
const INT_RE = /^-?\d+$/;

function parseEntryFields(section: string, fieldsText: string, line: number): EntryRow | null {
  const fields = fieldsText.split(",").map(f => f.trim());
  if (fields.length > 0 && fields[fields.length - 1] === "") fields.pop();
  if (fields.length < 5) return null;
  const nums = fields.slice(0, 4);
  if (!nums.every(f => INT_RE.test(f))) return null;
  const [x, y, width, height] = nums.map(Number);
  const nameRef = fields[4];
  if (x === undefined || y === undefined || width === undefined || height === undefined) return null;
  if (nameRef === undefined || nameRef === "") return null;
  return { section, x, y, width, height, nameRef, line };
}

function matchingBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i]!;
    // A brace inside a literal, such as COMPOUND_STRING("}"), does not end the table.
    if (ch === '"' || ch === "'") {
      for (i++; i < text.length && text[i] !== ch && text[i] !== "\n"; i++) if (text[i] === "\\") i++;
    } else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return i;
  }
  return text.length;
}

/** The initialiser's top-level items: split at commas outside brackets and string literals. */
function topLevelItems(body: string): { at: number; text: string }[] {
  const items: { at: number; text: string }[] = [];
  let depth = 0;
  let begin = 0;
  const push = (end: number): void => {
    const raw = body.slice(begin, end);
    const text = raw.trim();
    if (text !== "") items.push({ at: begin + raw.indexOf(text), text });
    begin = end + 1;
  };
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (ch === '"' || ch === "'") {
      for (i++; i < body.length && body[i] !== ch && body[i] !== "\n"; i++) if (body[i] === "\\") i++;
    } else if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
    else if (ch === "," && depth === 0) push(i);
  }
  push(body.length);
  return items;
}

export function parseEntryTables(text: string): EntryTable[] {
  const clean = stripComments(text);
  const tables: EntryTable[] = [];
  ENTRY_TABLE_RE.lastIndex = 0;
  for (let m = ENTRY_TABLE_RE.exec(clean); m; m = ENTRY_TABLE_RE.exec(clean)) {
    const name = m[1];
    if (name === undefined) continue;
    const open = m.index + m[0].length - 1;
    const close = matchingBrace(clean, open);
    // A preprocessor directive (with its continuation lines) is not a row, but it does end one. Offsets stay.
    const body = clean.slice(open + 1, close).replace(/^[ \t]*#(?:[^\r\n]*\\\r?\n)*[^\r\n]*/gm, d => "," + d.slice(1).replace(/[^\r\n]/g, " "));
    const rows: EntryRow[] = [];
    const badRows: { line: number; text: string }[] = [];
    // An item that is not `[SECTION] = {...}` names no section: a bad row, never dropped.
    for (const item of topLevelItems(body)) {
      const offset = open + 1 + item.at;
      const line = lineOf(clean, offset);
      const r = ENTRY_ROW_RE.exec(item.text);
      const row = r ? parseEntryFields(r[1] ?? "", r[2] ?? "", line) : null;
      if (row) rows.push(row);
      else badRows.push({ line, text: text.slice(offset, offset + item.text.length).trim() });
    }
    tables.push({ name, line: lineOf(clean, m.index + m[0].indexOf(name)), rows, badRows });
    ENTRY_TABLE_RE.lastIndex = Math.max(close, m.index + m[0].length);
  }
  return tables;
}

// ---------------------------------------------------------------- misc

export function isGeneratedHeader(text: string): boolean {
  return text.split(/\r?\n/).slice(0, 10).some(l => /DO NOT MODIFY THIS FILE/i.test(l));
}

const ONE_DIM_RE = /([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*\[[^[\]]*\]\s*=\s*\{/g;

export function parseOneDimLists(text: string): { name: string; line: number }[] {
  const clean = stripComments(text);
  const result: { name: string; line: number }[] = [];
  ONE_DIM_RE.lastIndex = 0;
  for (let m = ONE_DIM_RE.exec(clean); m; m = ONE_DIM_RE.exec(clean)) {
    const type = m[1];
    const name = m[2];
    if (type === undefined || name === undefined || type === "RegionMapLocation") continue;
    if (!name.startsWith("sRegionMap") && !name.includes("Section")) continue;
    result.push({ name, line: lineOf(clean, m.index + m[0].indexOf(name, type.length)) });
  }
  return result;
}
