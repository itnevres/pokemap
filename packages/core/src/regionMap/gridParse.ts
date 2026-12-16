import { createHash } from "node:crypto";

export function parseDefines(text: string): Map<string, number> {
  const defines = new Map<string, number>();
  const lines = text.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("#define")) continue;

    const parts = trimmed.split(/\s+/);
    if (parts.length < 3) continue;

    const name = parts[1];
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) continue;
    if (name.includes("(")) continue;

    const exprParts = parts.slice(2);
    const commentIdx = exprParts.findIndex(p => p === "//");
    const exprText = (commentIdx >= 0 ? exprParts.slice(0, commentIdx) : exprParts).join(" ");

    if (exprText.includes("/*")) {
      const blockCommentIdx = exprText.indexOf("/*");
      const endIdx = exprText.indexOf("*/", blockCommentIdx);
      if (endIdx >= 0) {
        const before = exprText.slice(0, blockCommentIdx);
        const after = exprText.slice(endIdx + 2);
        exprText = before + after;
      }
    }

    try {
      const value = evaluateExpression(exprText, defines);
      if (value !== null) {
        defines.set(name, value);
      }
    } catch {
    }
  }

  return defines;
}

function evaluateExpression(expr: string, defines: Map<string, number>): number | null {
  const tokens = tokenize(expr);
  if (tokens.length === 0) return null;
  return parseExpression(tokens, defines);
}

function tokenize(expr: string): Array<{ type: "num" | "name" | "op" | "paren"; value: string }> {
  const tokens: Array<{ type: "num" | "name" | "op" | "paren"; value: string }> = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === "(" || ch === ")") {
      tokens.push({ type: "paren", value: ch });
      i++;
      continue;
    }

    if (/[+\-*/]/.test(ch)) {
      tokens.push({ type: "op", value: ch });
      i++;
      continue;
    }

    if (/[0-9]/.test(ch)) {
      let start = i;
      if (ch === "0" && i + 1 < expr.length && expr[i + 1] === "x") {
        i += 2;
        while (i < expr.length && /[0-9a-fA-F]/.test(expr[i])) i++;
      } else {
        while (i < expr.length && /[0-9]/.test(expr[i])) i++;
      }
      tokens.push({ type: "num", value: expr.slice(start, i) });
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      let start = i;
      while (i < expr.length && /[A-Za-z0-9_]/.test(expr[i])) i++;
      tokens.push({ type: "name", value: expr.slice(start, i) });
      continue;
    }

    i++;
  }

  return tokens;
}

function parseExpression(tokens: Array<{ type: string; value: string }>, defines: Map<string, number>): number {
  let pos = 0;

  function parseTerm(): number {
    let left = parseFactor();
    while (pos < tokens.length && (tokens[pos].value === "*" || tokens[pos].value === "/")) {
      const op = tokens[pos].value;
      pos++;
      const right = parseFactor();
      left = op === "*" ? left * right : Math.floor(left / right);
    }
    return left;
  }

  function parseFactor(): number {
    if (pos >= tokens.length) throw new Error("unexpected end");

    const token = tokens[pos];
    if (token.type === "num") {
      pos++;
      if (token.value.startsWith("0x")) {
        return parseInt(token.value.slice(2), 16);
      }
      return parseInt(token.value, 10);
    }

    if (token.type === "name") {
      pos++;
      const val = defines.get(token.value);
      if (val === undefined) throw new Error(`unknown name: ${token.value}`);
      return val;
    }

    if (token.value === "(") {
      pos++;
      const val = parseExpressionInner();
      if (pos >= tokens.length || tokens[pos].value !== ")") throw new Error("missing )");
      pos++;
      return val;
    }

    if (token.value === "-") {
      pos++;
      return -parseFactor();
    }

    throw new Error(`unexpected token: ${token.value}`);
  }

  function parseExpressionInner(): number {
    let left = parseTerm();
    while (pos < tokens.length && (tokens[pos].value === "+" || tokens[pos].value === "-")) {
      const op = tokens[pos].value;
      pos++;
      const right = parseTerm();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  const result = parseExpressionInner();
  if (pos !== tokens.length) throw new Error("trailing tokens");
  return result;
}

export interface GridDecl {
  name: string;
  elementType: string;
  dims: string[];
  layers: { label: string | null; rows: string[][] }[];
  line: number;
  error: string | null;
}

export function parseGridDecls(text: string): GridDecl[] {
  const result: GridDecl[] = [];
  const lines = text.split(/\r?\n/);

  let inBlockComment = false;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const processed = processLine(line, inBlockComment);
    inBlockComment = processed.inBlockComment;

    if (processed.line !== null) {
      const decl = tryParseGridDecl(processed.line, i + 1, lines, inBlockComment);
      if (decl) {
        result.push(decl);
      }
    }

    i++;
  }

  return result;
}

function processLine(line: string, inBlockComment: boolean): { line: string | null; inBlockComment: boolean } {
  let result = "";
  let i = 0;
  let inBlock = inBlockComment;

  while (i < line.length) {
    if (inBlock) {
      if (i + 1 < line.length && line[i] === "*" && line[i + 1] === "/") {
        inBlock = false;
        i += 2;
      } else {
        i++;
      }
      continue;
    }

    if (i + 1 < line.length && line[i] === "/" && line[i + 1] === "/") {
      break;
    }

    if (i + 1 < line.length && line[i] === "/" && line[i + 1] === "*") {
      inBlock = true;
      i += 2;
      continue;
    }

    result += line[i];
    i++;
  }

  return { line: result.trim(), inBlockComment: inBlock };
}

function tryParseGridDecl(cleanLine: string, startLine: number, allLines: string[], initialInBlock: boolean): GridDecl | null {
  const match = cleanLine.match(/^(?:static\s+)?(?:const\s+)?(\w+(?:_u8_t)?)\s+(\w+)\s*((?:\[\s*[^\]]*\s*\]){2,3})\s*=/);
  if (!match) return null;

  const elementType = match[1];
  const name = match[2];
  const dimsStr = match[3];

  if (name === "RegionMapLocation" || elementType === "RegionMapLocation" || elementType === "struct") {
    return null;
  }

  const dimMatches = dimsStr.match(/\[\s*([^\]]*)\s*\]/g);
  if (!dimMatches || (dimMatches.length !== 2 && dimMatches.length !== 3)) {
    return null;
  }

  const dims = dimMatches.map(d => d.slice(1, -1).trim());

  let braceCount = (cleanLine.match(/{/g) || []).length - (cleanLine.match(/}/g) || []).length;
  let bodyLines = [cleanLine.substring(cleanLine.indexOf("=") + 1)];
  let j = startLine;
  let inBlockComment = initialInBlock;

  while (j < allLines.length && braceCount > 0) {
    const processed = processLine(allLines[j], inBlockComment);
    inBlockComment = processed.inBlockComment;
    if (processed.line !== null) {
      bodyLines.push(processed.line);
      braceCount += (processed.line.match(/{/g) || []).length;
      braceCount -= (processed.line.match(/}/g) || []).length;
    }
    j++;
  }

  if (braceCount !== 0) {
    return {
      name,
      elementType,
      dims,
      layers: [],
      line: startLine,
      error: "unbalanced braces",
    };
  }

  const bodyText = bodyLines.join(" ").trim();

  if (dims.length === 2) {
    const layers = parse2DGridBody(bodyText);
    if (layers === null) {
      return { name, elementType, dims, layers: [], line: startLine, error: "invalid 2D grid body" };
    }
    return { name, elementType, dims, layers: [{ label: null, rows: layers }], line: startLine, error: null };
  } else {
    const layers = parse3DGridBody(bodyText);
    if (layers === null) {
      return { name, elementType, dims, layers: [], line: startLine, error: "invalid 3D grid body" };
    }
    return { name, elementType, dims, layers, line: startLine, error: null };
  }
}

function parse2DGridBody(text: string): string[][] | null {
  const rows: string[][] = [];
  let depth = 0;
  let currentRow: string[] = [];
  let currentCell = "";
  let inRow = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (ch === "{") {
      depth++;
      if (depth === 2) {
        inRow = true;
        currentCell = "";
      }
      continue;
    }

    if (ch === "}") {
      if (depth === 2 && inRow) {
        if (currentCell.trim()) currentRow.push(currentCell.trim());
        rows.push(currentRow);
        currentRow = [];
        inRow = false;
      }
      depth--;
      continue;
    }

    if (ch === ",") {
      if (depth === 2 && inRow) {
        currentRow.push(currentCell.trim());
        currentCell = "";
      }
      continue;
    }

    if (depth >= 2) {
      currentCell += ch;
    }
  }

  return rows.length > 0 ? rows : null;
}

function parse3DGridBody(text: string): { label: string | null; rows: string[][] }[] | null {
  const layers: { label: string | null; rows: string[][] }[] = [];
  let currentLabel: string | null = null;
  let currentLayerRows: string[][] = [];
  let depth = 0;
  let currentRow: string[] = [];
  let currentCell = "";
  let inRow = false;
  let inLayerLabel = false;
  let labelBuffer = "";

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (ch === "[" && !inRow) {
      inLayerLabel = true;
      labelBuffer = "";
      continue;
    }

    if (inLayerLabel) {
      if (ch === "]") {
        currentLabel = labelBuffer.trim();
        inLayerLabel = false;
      } else {
        labelBuffer += ch;
      }
      continue;
    }

    if (ch === "=" && i + 1 < text.length && text[i + 1] === "{" && depth === 0) {
      i++;
      depth = 1;
      continue;
    }

    if (ch === "{") {
      depth++;
      if (depth === 2) {
        inRow = true;
        currentCell = "";
      }
      continue;
    }

    if (ch === "}") {
      if (depth === 2 && inRow) {
        if (currentCell.trim()) currentRow.push(currentCell.trim());
        currentLayerRows.push(currentRow);
        currentRow = [];
        inRow = false;
      }
      depth--;
      if (depth === 0 && currentLayerRows.length > 0) {
        layers.push({ label: currentLabel, rows: currentLayerRows });
        currentLayerRows = [];
        currentLabel = null;
      }
      continue;
    }

    if (ch === ",") {
      if (depth === 2 && inRow) {
        currentRow.push(currentCell.trim());
        currentCell = "";
      }
      continue;
    }

    if (depth >= 2) {
      currentCell += ch;
    }
  }

  return layers.length > 0 ? layers : null;
}

export interface Grid {
  name: string;
  elementType: string;
  layers: { label: string | null; cells: string[][] }[];
  rows: number;
  cols: number;
  line: number;
}

export type ResolvedGrid = { ok: true; grid: Grid } | { ok: false; code: "GRID_SIZE_UNRESOLVED" | "GRID_SHAPE"; message: string };

function resolveDimToken(token: string, defines: Map<string, number>): number | null {
  try {
    return evaluateExpression(token, defines);
  } catch {
    return null;
  }
}

export function resolveGrid(decl: GridDecl, defines: Map<string, number>): ResolvedGrid {
  if (decl.error !== null) {
    return { ok: false, code: "GRID_SHAPE", message: decl.error };
  }

  const rowsToken = decl.dims[0];
  const colsToken = decl.dims[1];

  const rows = resolveDimToken(rowsToken, defines);
  if (rows === null) {
    return { ok: false, code: "GRID_SIZE_UNRESOLVED", message: `unresolved dimension: ${rowsToken}` };
  }

  const cols = resolveDimToken(colsToken, defines);
  if (cols === null) {
    return { ok: false, code: "GRID_SIZE_UNRESOLVED", message: `unresolved dimension: ${colsToken}` };
  }

  let layersCount: number | null = null;
  if (decl.dims.length === 3) {
    layersCount = resolveDimToken(decl.dims[2], defines);
  }

  let expectedLayers = decl.layers.length;
  if (layersCount !== null && layersCount !== expectedLayers) {
    return { ok: false, code: "GRID_SHAPE", message: `layer count ${layersCount} differs from body ${expectedLayers}` };
  }

  const layers = decl.layers.map(l => ({
    label: l.label,
    cells: l.rows,
  }));

  for (const layer of layers) {
    if (layer.cells.length !== rows) {
      return { ok: false, code: "GRID_SHAPE", message: `row count ${layer.cells.length} differs from declared ${rows}` };
    }
    for (const row of layer.cells) {
      if (row.length !== cols) {
        return { ok: false, code: "GRID_SHAPE", message: `cell count ${row.length} differs from declared ${cols}` };
      }
    }
  }

  return {
    ok: true,
    grid: {
      name: decl.name,
      elementType: decl.elementType,
      layers,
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
  const sectionMap = new Map<string, { minX: number; minY: number; maxX: number; maxY: number; cells: number; layerSet: Set<number> }>();

  for (let layerIdx = 0; layerIdx < grid.layers.length; layerIdx++) {
    const layer = grid.layers[layerIdx];
    for (let row = 0; row < layer.cells.length; row++) {
      const cells = layer.cells[row];
      for (let col = 0; col < cells.length; col++) {
        const cell = cells[col];
        if (cell === "MAPSEC_NONE" || cell === "0") continue;

        const existing = sectionMap.get(cell);
        if (!existing) {
          sectionMap.set(cell, {
            minX: col,
            minY: row,
            maxX: col,
            maxY: row,
            cells: 1,
            layerSet: new Set([layerIdx]),
          });
        } else {
          existing.minX = Math.min(existing.minX, col);
          existing.minY = Math.min(existing.minY, row);
          existing.maxX = Math.max(existing.maxX, col);
          existing.maxY = Math.max(existing.maxY, row);
          existing.cells++;
          existing.layerSet.add(layerIdx);
        }
      }
    }
  }

  const result: Footprint[] = [];
  for (const [section, data] of sectionMap.entries()) {
    result.push({
      section,
      x: data.minX,
      y: data.minY,
      w: data.maxX - data.minX + 1,
      h: data.maxY - data.minY + 1,
      cells: data.cells,
      layers: Array.from(data.layerSet).sort((a, b) => a - b),
    });
  }

  return result;
}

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

function parseEntryTableBody(text: string, startLine: number): { rows: EntryRow[]; badRows: { line: number; text: string }[] } {
  const rows: EntryRow[] = [];
  const badRows: { line: number; text: string }[] = [];

  let braceDepth = 0;
  let currentRow = "";
  let rowStartLine = startLine;
  let inBrace = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (ch === "{") {
      if (braceDepth === 0) {
        inBrace = true;
        currentRow = "";
      } else {
        currentRow += ch;
      }
      braceDepth++;
      continue;
    }

    if (ch === "}") {
      braceDepth--;
      if (braceDepth === 0 && inBrace) {
        inBrace = false;
        const rowText = currentRow.trim();
        if (rowText) {
          const parsed = parseEntryRow(rowText, rowStartLine);
          if (parsed) {
            rows.push(parsed);
          } else {
            badRows.push({ line: rowStartLine, text: rowText });
          }
        }
      } else if (inBrace) {
        currentRow += ch;
      }
      continue;
    }

    if (inBrace) {
      if (ch === "\n") {
        rowStartLine++;
      }
      currentRow += ch;
    }
  }

  return { rows, badRows };
}

function parseEntryRow(text: string, line: number): EntryRow | null {
  const cleanText = text.replace(/,?\s*\/\/.*$/, "").trim();
  if (!cleanText) return null;

  const match = cleanText.match(/^\s*\[([^\]]+)\]\s*=\s*\{([^}]+)\}\s*,?/);
  if (!match) return null;

  const section = match[1].trim();
  const fieldsText = match[2].trim();

  const fields = fieldsText.split(",").map(f => f.trim());
  if (fields.length < 5) return null;

  const x = parseInt(fields[0], 10);
  const y = parseInt(fields[1], 10);
  const width = parseInt(fields[2], 10);
  const height = parseInt(fields[3], 10);

  if (isNaN(x) || isNaN(y) || isNaN(width) || isNaN(height)) return null;

  const nameRef = fields[4].trim();

  return { section, x, y, width, height, nameRef, line };
}

export function parseEntryTables(text: string): EntryTable[] {
  const result: EntryTable[] = [];
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const match = line.match(/^(?:static\s+)?(?:const\s+)?(?:struct\s+)?RegionMapLocation\s+(\w+)\s*\[\s*\]\s*=/);
    if (!match) continue;

    const name = match[1];
    const tableLine = i + 1;

    let braceCount = (lines[i].match(/{/g) || []).length - (lines[i].match(/}/g) || []).length;
    let bodyLines = [lines[i].substring(lines[i].indexOf("=") + 1)];
    let j = i + 1;

    while (j < lines.length && braceCount > 0) {
      const l = lines[j];
      bodyLines.push(l);
      braceCount += (l.match(/{/g) || []).length;
      braceCount -= (l.match(/}/g) || []).length;
      j++;
    }

    const bodyText = bodyLines.join("\n");
    const { rows, badRows } = parseEntryTableBody(bodyText, tableLine + 1);

    result.push({ name, line: tableLine, rows, badRows });
  }

  return result;
}

export function isGeneratedHeader(text: string): boolean {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < Math.min(10, lines.length); i++) {
    if (/DO NOT MODIFY THIS FILE/i.test(lines[i])) {
      return true;
    }
  }
  return false;
}

export function parseOneDimLists(text: string): { name: string; line: number }[] {
  const result: { name: string; line: number }[] = [];
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const match = line.match(/^(?:static\s+)?(?:const\s+)?\w+\s+(\w+)\s*\[[^\]]*\]\s*=/);
    if (!match) continue;

    const name = match[1];
    if ((name.startsWith("sRegionMap") || name.includes("Section")) && !name.includes("RegionMapLocation")) {
      result.push({ name, line: i + 1 });
    }
  }

  return result;
}