import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSectionsJson } from "../regionMap/sectionsJson.js";
import { applyTemplateKey, parseTemplateLoops, templateKeyFor } from "../regionMap/templateKey.js";
import { parseDefines, addEnumConstants, parseGridDecls, resolveGrid, gridFootprints, parseEntryTables, isGeneratedHeader, parseOneDimLists, stripComments, lineOf } from "../regionMap/gridParse.js";
import type { EntryTable, Footprint, Grid, GridDecl, ResolvedGrid } from "../regionMap/gridParse.js";
import { composeTilemapArt, derivePalBase, tilemapLayoutFor, type ComposeResult } from "../regionMap/compose.js";
import { readIndexedPng } from "../load/png.js";
import { parseJascPal } from "../load/pal.js";
import type { RGB } from "../model/types.js";
import type {
  Liveness,
  RegionMapFinding,
  RegionMapSource,
  RegionMapSources,
  SectionList,
  RegionMapModel,
  RegionMapPage,
  ArtRef,
  RegionMapItem,
  Rect,
  FileSource,
  FindingCode,
} from "../regionMap/types.js";

const DIR = "src/data/region_map";
const JSON_NAME = /^region_map_sections.*\.json$/;
const TEMPLATE_NAME = /^region_map_sections.*\.json\.txt$/;

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `built` when a makefile names the file as a whole token outside `#` comments; `unknown` without makefiles. */
export function sourceLiveness(fileName: string, makefileTexts: string[]): Liveness {
  if (makefileTexts.length === 0) return "unknown";
  const token = new RegExp(`(?<![A-Za-z0-9_.-])${escapeRegExp(fileName)}(?![A-Za-z0-9_.-])`);
  return makefileTexts.some(text => token.test(text.replace(/#[^\r\n]*/g, ""))) ? "built" : "unreferenced";
}

const tryRead = (path: string): Buffer | null => {
  try { return readFileSync(path); } catch { return null; }
};

function makefileTexts(root: string): string[] {
  let mk: string[] = [];
  try {
    mk = readdirSync(root, { withFileTypes: true })
      .filter(e => (e.isFile() || e.isSymbolicLink()) && e.name.endsWith(".mk"))
      .map(e => e.name)
      .sort();
  } catch { /* unreadable root: no .mk files */ }
  return ["Makefile", ...mk]
    .map(name => tryRead(join(root, name)))
    .filter((b): b is Buffer => b !== null)
    .map(b => b.toString("utf8"));
}

/** `<stem>.json` pairs with `<stem>.json.txt` and `<stem>.<anything>.json.txt`. */
const pairs = (jsonName: string, templateName: string): boolean => {
  const stem = jsonName.slice(0, -".json".length);
  return templateName === `${stem}.json.txt`
    || (templateName.startsWith(`${stem}.`) && templateName.endsWith(".json.txt")
      && templateName.length > stem.length + 1 + ".json.txt".length);
};

/** Reads the GBA region map sections JSON files and their Inja templates. Never writes, never throws on a bad file. */
export function loadGbaRegionMapSources(root: string): RegionMapSources {
  let names: string[];
  try {
    names = readdirSync(join(root, DIR), { withFileTypes: true })
      .filter(e => e.isFile() || e.isSymbolicLink())
      .map(e => e.name)
      .sort();
  } catch {
    return { sources: [], findings: [] };
  }
  const unreadable: RegionMapFinding[] = [];
  const files = names
    .filter(n => JSON_NAME.test(n) || TEMPLATE_NAME.test(n))
    .flatMap(name => {
      const path = `${DIR}/${name}`;
      const bytes = tryRead(join(root, DIR, name));
      if (bytes === null) {
        unreadable.push({
          severity: "defect", code: "JSON_UNREADABLE", path, fix: `Make ${path} a readable file.`,
          message: `${path} cannot be read.`,
        });
        return [];
      }
      return [{ name, path, bytes }];
    });
  if (files.length === 0) return { sources: [], findings: unreadable };

  const makefiles = makefileTexts(root);
  const templates = files
    .filter(f => TEMPLATE_NAME.test(f.name))
    .map(f => ({ name: f.name, path: f.path, loops: parseTemplateLoops(f.bytes.toString("utf8")) }));

  const loaded = files.map(f => {
    const liveness = sourceLiveness(f.name, makefiles);
    const rawSha256 = createHash("sha256").update(f.bytes).digest("hex");
    const template = templates.find(t => t.path === f.path);
    if (template) {
      const source: RegionMapSource = {
        path: f.path, kind: "sections-template", liveness, rawSha256, lists: [], meta: [], loops: template.loops,
      };
      return { source, findings: [] as RegionMapFinding[] };
    }
    const parsed = parseSectionsJson(f.bytes.toString("utf8"), f.path);
    const paired = templates.filter(t => pairs(f.name, t.name));
    const findings = [...parsed.findings];
    const lists: SectionList[] = parsed.lists.map(list => {
      const applied = applyTemplateKey(list, templateKeyFor(paired, list.jsonKey), f.path, liveness);
      findings.push(...applied.findings);
      return applied.list;
    });
    const source: RegionMapSource = {
      path: f.path, kind: "sections-json", liveness, rawSha256, lists, meta: parsed.meta, loops: [],
    };
    return { source, findings };
  });

  loaded.sort((a, b) => (a.source.path < b.source.path ? -1 : a.source.path > b.source.path ? 1 : 0));
  return { sources: loaded.map(l => l.source), findings: [...unreadable, ...loaded.flatMap(l => l.findings)] };
}


// ---------------------------------------------------------------------------
// Plan 15a task 1b: the grid headers, entry tables and art that make up pages.
// ---------------------------------------------------------------------------

const REGION_DIR = "src/data/region_map";
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const sha256 = (b: Buffer): string => createHash("sha256").update(b).digest("hex");

function listFiles(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter(e => e.isFile() || e.isSymbolicLink())
      .map(e => e.name)
      .sort(cmp);
  } catch {
    return [];
  }
}

interface CFile {
  path: string;
  bytes: Buffer;
  defines: Map<string, number>;
  /** File names of `#include "data/region_map/<file>"` lines. */
  includes: string[];
  entryTables: EntryTable[];
  literals: { literal: string; line: number }[];
}

function incbinLiterals(text: string): { literal: string; line: number }[] {
  if (!/INC(?:BIN|GFX)/.test(text)) return [];
  const clean = stripComments(text);
  const out: { literal: string; line: number }[] = [];
  for (const call of clean.matchAll(/\bINC(?:BIN|GFX)\w*\s*\(([^)]*)\)/g)) {
    const bodyStart = call.index + call[0].indexOf("(") + 1;
    for (const lit of (call[1] ?? "").matchAll(/"([^"]*)"/g)) {
      out.push({ literal: lit[1] ?? "", line: lineOf(clean, bodyStart + lit.index) });
    }
  }
  return out;
}

function readCFiles(root: string, findings: RegionMapFinding[]): CFile[] {
  const files: CFile[] = [];
  for (const name of listFiles(join(root, "src")).filter(n => n.endsWith(".c"))) {
    const bytes = tryRead(join(root, "src", name));
    if (bytes === null) {
      findings.push(defect("SOURCE_UNREADABLE", `src/${name}`, `src/${name} cannot be read.`, `Make src/${name} readable.`));
      continue;
    }
    const text = bytes.toString("utf8");
    const includes = [...stripComments(text).matchAll(/^[ \t]*#[ \t]*include[ \t]+"data\/region_map\/([^"]+)"/gm)].map(m => m[1] ?? "");
    const defines = includes.length > 0 ? parseDefines(text) : new Map<string, number>();
    if (includes.length > 0) addEnumConstants(text, defines);
    files.push({
      path: `src/${name}`,
      bytes,
      defines,
      includes,
      entryTables: text.includes("RegionMapLocation") ? parseEntryTables(text) : [],
      literals: incbinLiterals(text),
    });
  }
  return files;
}

interface HeaderFile {
  path: string;
  name: string;
  bytes: Buffer;
  liveness: Liveness;
  grids: GridDecl[];
  entryTables: EntryTable[];
  oneDim: { name: string; line: number }[];
}

function readHeaders(root: string, cFiles: CFile[], findings: RegionMapFinding[]): HeaderFile[] {
  const headers: HeaderFile[] = [];
  for (const name of listFiles(join(root, REGION_DIR)).filter(n => n.endsWith(".h"))) {
    const bytes = tryRead(join(root, REGION_DIR, name));
    if (bytes === null) {
      findings.push(defect("SOURCE_UNREADABLE", `${REGION_DIR}/${name}`, `${REGION_DIR}/${name} cannot be read.`, `Make ${REGION_DIR}/${name} readable.`));
      continue;
    }
    const text = bytes.toString("utf8");
    if (isGeneratedHeader(text)) continue;
    const liveness: Liveness = cFiles.length === 0 ? "unknown" : cFiles.some(c => c.includes.includes(name)) ? "included" : "unreferenced";
    headers.push({
      path: `${REGION_DIR}/${name}`,
      name,
      bytes,
      liveness,
      grids: parseGridDecls(text),
      entryTables: parseEntryTables(text),
      oneDim: parseOneDimLists(text),
    });
  }
  return headers;
}

/** The .c whose defines apply to a header: its first includer, else the first .c including any grid header. */
function includerOf(header: HeaderFile, cFiles: CFile[], headers: HeaderFile[]): CFile | null {
  const direct = cFiles.find(c => c.includes.includes(header.name));
  if (direct) return direct;
  const gridNames = new Set(headers.filter(h => h.grids.length > 0).map(h => h.name));
  return cFiles.find(c => c.includes.some(i => gridNames.has(i))) ?? null;
}

interface GridEntry {
  header: HeaderFile;
  decl: GridDecl;
  result: ResolvedGrid;
  cFile: CFile | null;
}

function labelFromGridName(name: string): string {
  let label = name.startsWith("s") ? name.slice(1) : name;
  if (label.startsWith("RegionMap_MapSectionLayout")) label = label.slice("RegionMap_MapSectionLayout".length);
  else if (label.startsWith("RegionMapSections")) label = label.slice("RegionMapSections".length);
  if (label.startsWith("_")) label = label.slice(1);
  return label === "" ? "Main" : label;
}

const defect = (code: FindingCode, path: string, message: string, fix: string): RegionMapFinding =>
  ({ severity: "defect", code, path, message, fix });

// ------------------------------------------------------------------ art

interface ArtSet {
  stem: string;
  png: string;
  pal: string | null;
  bin: string;
  fileStem: string;
}

function findArtSets(root: string, dirs: string[], onlyRegionMap: boolean): ArtSet[] {
  const sets: ArtSet[] = [];
  for (const dir of dirs) {
    const names = new Set(listFiles(join(root, dir)));
    for (const n of names) {
      if (!n.endsWith(".bin")) continue;
      const fileStem = n.slice(0, -".bin".length);
      if (!names.has(`${fileStem}.png`)) continue;
      if (onlyRegionMap && !fileStem.includes("region_map")) continue;
      sets.push({
        stem: `${dir}/${fileStem}`,
        png: `${dir}/${fileStem}.png`,
        pal: names.has(`${fileStem}.pal`) ? `${dir}/${fileStem}.pal` : null,
        bin: `${dir}/${fileStem}.bin`,
        fileStem,
      });
    }
  }
  return sets.sort((a, b) => cmp(a.bin, b.bin));
}

const SUFFIX_RUN = /^(?:\.(?:gbapal|pal|png|8bpp|4bpp|1bpp|bin|lz|smol|smolTM|rl))*$/;

function artProof(stem: string, cFiles: CFile[]): string | null {
  for (const c of cFiles) {
    for (const l of c.literals) {
      if (l.literal.startsWith(stem) && SUFFIX_RUN.test(l.literal.slice(stem.length))) return `${c.path}:${l.line}`;
    }
  }
  return null;
}

function artSource(root: string, set: ArtSet, cFiles: CFile[], findings: RegionMapFinding[]): FileSource {
  const proof = artProof(set.stem, cFiles);
  const bytes = tryRead(join(root, set.bin));
  if (bytes === null) {
    findings.push({
      severity: "finding", code: "SOURCE_UNREADABLE", path: set.bin,
      message: `${set.bin} cannot be read, so it has no hash.`, fix: `Make ${set.bin} readable.`,
    });
  }
  return {
    path: set.bin,
    kind: "art",
    liveness: cFiles.length === 0 ? "unknown" : proof !== null ? "included" : "unreferenced",
    rawSha256: bytes === null ? "" : sha256(bytes),
    items: [{ name: set.stem, detail: { png: set.png, pal: set.pal, bin: set.bin, proof } }],
  };
}

function artForLabel(label: string, sets: ArtSet[]): ArtSet | null {
  if (label === "Main") return sets.find(s => s.fileStem === "map") ?? null;
  const want = label.toLowerCase();
  return sets.find(s => s.fileStem.toLowerCase().replace(/_/g, "").includes(want)) ?? null;
}

/** Validates a matched set; a refusal adds its defect to `findings` and yields null for that page only. */
function validateArt(root: string, set: ArtSet, findings: RegionMapFinding[]): ArtRef | null {
  const refuse = (code: FindingCode, path: string, message: string, fix: string): null => {
    findings.push(defect(code, path, message, fix));
    return null;
  };
  if (set.pal === null) {
    return refuse("ART_PAL_MISSING", `${set.stem}.pal`, `${set.stem} has a .png and a .bin but no .pal.`, `Add ${set.stem}.pal (JASC-PAL).`);
  }
  let pal: RGB[];
  try {
    pal = parseJascPal(readFileSync(join(root, set.pal), "utf8"));
  } catch (e) {
    return refuse("ART_PAL_UNREADABLE", set.pal, `${set.pal} cannot be read: ${e instanceof Error ? e.message : String(e)}`, `Make ${set.pal} a valid JASC-PAL file.`);
  }
  let png: Buffer;
  let indices: Uint8Array;
  try {
    png = readFileSync(join(root, set.png));
    indices = readIndexedPng(png).indices;
  } catch (e) {
    return refuse("ART_PNG_UNREADABLE", set.png, `${set.png} cannot be read: ${e instanceof Error ? e.message : String(e)}`, `Make ${set.png} a valid 4- or 8-bit indexed PNG.`);
  }
  const bin = tryRead(join(root, set.bin));
  const layout = bin === null ? null : tilemapLayoutFor(bin.length);
  if (bin === null || layout === null) {
    return refuse("ART_SHAPE", set.bin, `${set.bin} is ${bin === null ? "unreadable" : `${bin.length} bytes, which is no known tilemap size`}.`, "Use a tilemap of 1200, 2048 or 4096 bytes.");
  }
  const base = derivePalBase(indices, pal.length);
  if ("error" in base) {
    return refuse("ART_PAL_RANGE", set.pal, `${set.stem}: ${base.error}`, `Make ${set.pal} cover every colour index the PNG uses.`);
  }
  // Drawn once here so art that cannot be drawn is refused at load, not at render.
  const drawn = composeTilemapArt({ png, pal, bin, palBase: base.palBase });
  if (!drawn.ok) {
    const [path, fix] = drawn.code === "ART_PAL_RANGE"
      ? [set.pal, `Make ${set.pal} hold every colour ${set.stem}'s tilemap uses.`]
      : [set.bin, `Make ${set.bin} name only tiles that ${set.png} has.`];
    return refuse(drawn.code, path, `${set.stem}: ${drawn.message}`, fix);
  }
  if (base.palBase !== 0) {
    findings.push({
      severity: "finding", code: "ART_PAL_OFFSET", path: set.pal,
      message: `${set.stem} uses PNG indices from palette slot ${base.palBase}; its colours are read from ${set.pal} at that offset.`,
      fix: null,
    });
  }
  return { stem: set.stem, png: set.png, pal: set.pal, bin: set.bin, widthPx: layout.tilesWide * 8, heightPx: layout.tilesHigh * 8, palBase: base.palBase };
}

// ------------------------------------------------------------------ pages

const cellRectPx = (r: Rect, ox: number, oy: number): Rect => ({ x: (r.x + ox) * 8, y: (r.y + oy) * 8, w: r.w * 8, h: r.h * 8 });
const sameRect = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

interface TableRef {
  table: EntryTable;
  path: string;
}

function buildItem(fp: Footprint, grid: Grid, label: string, tables: TableRef[], origin: { x: number; y: number }, findings: RegionMapFinding[]): RegionMapItem {
  const footprintCells: Rect = { x: fp.x, y: fp.y, w: fp.w, h: fp.h };
  const footprintPx = cellRectPx(footprintCells, origin.x, origin.y);
  const tableName = (label === "Main" ? "gRegionMapEntries" : `gRegionMapEntries_${label}`).toLowerCase();
  let found: { row: EntryTable["rows"][number]; path: string } | null = null;
  for (const t of tables) {
    if (t.table.name.toLowerCase() !== tableName) continue;
    const row = t.table.rows.find(r => r.section === fp.section);
    if (row) {
      found = { row, path: t.path };
      break;
    }
  }
  let entryCells: Rect | null = null;
  let entryRectPx: Rect | null = null;
  if (found) {
    entryCells = { x: found.row.x, y: found.row.y, w: found.row.width, h: found.row.height };
    const px = cellRectPx(entryCells, origin.x, origin.y);
    if (!sameRect(px, footprintPx)) {
      entryRectPx = px;
      findings.push({
        severity: "finding", code: "FOOTPRINT_MISMATCH", path: found.path,
        message: `${fp.section} on page ${label}: the grid covers ${footprintPx.x},${footprintPx.y} ${footprintPx.w}x${footprintPx.h} px but ${found.row.section}'s entry says ${px.x},${px.y} ${px.w}x${px.h} px.`,
        fix: null,
      });
    }
  }
  return {
    id: fp.section, label: fp.section, kind: "section", rect: footprintPx, point: null,
    detail: { footprintCells, entryCells, entryRectPx, layers: fp.layers, cells: fp.cells, grid: grid.name, nameRef: found?.row.nameRef ?? null },
  };
}

function gridFindings(g: GridEntry): RegionMapFinding[] {
  if (g.result.ok) {
    if (g.result.unresolved.length === 0) return [];
    const names = g.result.unresolved.join(", ");
    return [{
      severity: "finding", code: "LAYER_NAME_UNRESOLVED", path: g.header.path,
      message: `${g.decl.name}: the value of layer name ${names} is unknown, so the layers are read in source order.`,
      fix: `Define ${names} in the .c that includes ${g.header.path}.`,
    }];
  }
  const r = g.result;
  const fix = r.code === "GRID_SIZE_UNRESOLVED"
    ? `Add a #define for the unresolved size to the .c that includes ${g.header.path} (${r.message}).`
    : `Make the rows, cells and designators of ${g.decl.name} match its declared dimensions (${r.message}).`;
  return [defect(r.code, g.header.path, `${g.decl.name}: ${r.message}`, fix)];
}

function gridSources(headers: HeaderFile[], grids: GridEntry[]): FileSource[] {
  return headers.filter(h => h.grids.length > 0).map(h => ({
    path: h.path,
    kind: "grid-header" as const,
    liveness: h.liveness,
    rawSha256: sha256(h.bytes),
    items: grids.filter(g => g.header === h).map(g => ({
      name: g.decl.name,
      detail: g.result.ok
        ? { elementType: g.decl.elementType, layers: g.result.grid.layers.length, rows: g.result.grid.rows, cols: g.result.grid.cols }
        : { elementType: g.decl.elementType, layers: null, rows: null, cols: null },
    })),
  }));
}

function tableSources(files: { path: string; bytes: Buffer; liveness: Liveness; tables: EntryTable[] }[], findings: RegionMapFinding[]): FileSource[] {
  const out: FileSource[] = [];
  for (const f of files.filter(x => x.tables.length > 0).sort((a, b) => cmp(a.path, b.path))) {
    for (const t of f.tables) {
      const bad = t.badRows[0];
      if (bad) {
        findings.push(defect("ENTRY_TABLE_SHAPE", f.path, `${t.name} has ${t.badRows.length} malformed row(s); the first is at line ${bad.line}: ${bad.text}`, `Give line ${bad.line} of ${f.path} four integers and a name: [MAPSEC_X] = { x, y, w, h, name }.`));
      }
    }
    out.push({
      path: f.path, kind: "entry-table", liveness: f.liveness, rawSha256: sha256(f.bytes),
      items: f.tables.map(t => ({ name: t.name, detail: { rows: t.rows.length, badRows: t.badRows.length } })),
    });
  }
  return out;
}

function unsupportedSources(headers: HeaderFile[], findings: RegionMapFinding[]): FileSource[] {
  const out: FileSource[] = [];
  for (const h of headers.filter(x => x.oneDim.length > 0)) {
    for (const l of h.oneDim) {
      findings.push({
        severity: "finding", code: "UNSUPPORTED_SHAPE", path: h.path,
        message: `${l.name} (line ${l.line}) is a one-dimensional list; only two- and three-dimensional grids are read.`,
        fix: null,
      });
    }
    out.push({
      path: h.path, kind: "unsupported-shape", liveness: h.liveness, rawSha256: sha256(h.bytes),
      items: h.oneDim.map(l => ({ name: l.name, detail: { line: l.line } })),
    });
  }
  return out;
}

// ------------------------------------------------------------------ cross-file findings

function mapSectionIds(root: string): string[] {
  const ids = new Set<string>();
  let dirs: string[] = [];
  try {
    dirs = readdirSync(join(root, "data/maps"), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
  } catch { /* no data/maps */ }
  for (const d of dirs) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(join(root, "data/maps", d, "map.json"), "utf8"));
      const id = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>)["region_map_section"] : undefined;
      if (typeof id === "string") ids.add(id);
    } catch { /* unreadable or invalid: skipped */ }
  }
  return [...ids].sort(cmp);
}

const isNone = (cell: string): boolean => cell === "MAPSEC_NONE" || cell === "0";

function crossFindings(root: string, sources: RegionMapSource[], headers: HeaderFile[]): RegionMapFinding[] {
  const built = sources.filter(s => s.kind === "sections-json" && s.liveness === "built");
  if (!built.some(s => s.lists.some(l => l.idKey !== null))) return [];
  const jsonIds: { id: string; path: string }[] = [];
  for (const s of built) {
    for (const l of s.lists) {
      if (l.idKey === null) continue;
      for (const e of l.entries) if (e.id !== null) jsonIds.push({ id: e.id, path: s.path });
    }
  }
  const known = new Set(jsonIds.map(j => j.id));
  const cellsOf = (h: HeaderFile): string[] => h.grids.flatMap(d => d.layers.flatMap(l => l.rows.flat()));
  const allCells = new Set(headers.flatMap(cellsOf));

  const out: RegionMapFinding[] = [];
  const seen = new Set<string>();
  for (const j of jsonIds) {
    if (seen.has(j.id) || allCells.has(j.id)) continue;
    seen.add(j.id);
    out.push({ severity: "finding", code: "SECTION_NO_GRID", path: j.path, message: `${j.id} is listed in ${j.path} but appears in no grid.`, fix: null });
  }
  const reported = new Set<string>();
  for (const h of headers.filter(x => x.liveness === "included")) {
    for (const cell of cellsOf(h)) {
      if (isNone(cell) || known.has(cell) || reported.has(cell)) continue;
      reported.add(cell);
      out.push({ severity: "finding", code: "GRID_ID_NOT_IN_JSON", path: h.path, message: `${cell} appears in a grid of ${h.path} but in no sections JSON.`, fix: null });
    }
  }
  for (const id of mapSectionIds(root)) {
    if (known.has(id)) continue;
    out.push({ severity: "finding", code: "MAP_SECTION_NOT_IN_JSON", path: "data/maps", message: `${id} is the region_map_section of a map but is in no sections JSON.`, fix: null });
  }
  return out;
}

// ------------------------------------------------------------------ entry points

function buildPages(grids: GridEntry[], tables: TableRef[], artSets: ArtSet[], root: string, findings: RegionMapFinding[]): RegionMapPage[] {
  const pages: RegionMapPage[] = [];
  const included = grids
    .filter(g => g.header.liveness === "included")
    .sort((a, b) => cmp(a.header.path, b.header.path) || a.decl.line - b.decl.line);
  // Grid names are C identifiers, so a `~n` suffix cannot collide with one.
  const named = new Map<string, { at: string; count: number }>();
  for (const g of included) {
    if (!g.result.ok) continue;
    const grid = g.result.grid;
    const label = labelFromGridName(grid.name);
    const origin = { x: g.cFile?.defines.get("MAPCURSOR_X_MIN") ?? 0, y: g.cFile?.defines.get("MAPCURSOR_Y_MIN") ?? 0 };
    const items = gridFootprints(grid).map(fp => buildItem(fp, grid, label, tables, origin, findings));
    const set = artForLabel(label, artSets);
    const art = set ? validateArt(root, set, findings) : null;
    let id = grid.name;
    const at = `${g.header.path}:${g.decl.line}`;
    const first = named.get(grid.name);
    if (first) {
      id = `${grid.name}~${++first.count}`;
      findings.push({
        severity: "finding", code: "PAGE_ID_DUPLICATE", path: g.header.path,
        message: `${grid.name} is declared at ${first.at} and at ${at}; the later page's id is ${id}.`,
        fix: "Give the two grids different names.",
      });
    } else named.set(grid.name, { at, count: 1 });
    pages.push({
      id,
      label,
      widthPx: art ? art.widthPx : 8 * (origin.x + grid.cols),
      heightPx: art ? art.heightPx : 8 * (origin.y + grid.rows),
      art,
      items,
    });
  }
  return pages;
}

export function loadGbaRegionMap(root: string): RegionMapModel {
  const base = loadGbaRegionMapSources(root);
  const findings: RegionMapFinding[] = [...base.findings];
  const cFiles = readCFiles(root, findings);
  const headers = readHeaders(root, cFiles, findings);

  const grids: GridEntry[] = headers.flatMap(h => {
    const cFile = includerOf(h, cFiles, headers);
    return h.grids.map(decl => ({ header: h, decl, result: resolveGrid(decl, cFile?.defines ?? new Map()), cFile }));
  });
  const gridSrc = gridSources(headers, grids);
  grids.forEach(g => findings.push(...gridFindings(g)));

  const tableFiles = [
    ...headers.map(h => ({ path: h.path, bytes: h.bytes, liveness: h.liveness, tables: h.entryTables })),
    ...cFiles.map(c => ({ path: c.path, bytes: c.bytes, liveness: "built" as Liveness, tables: c.entryTables })),
  ];
  const tableSrc = tableSources(tableFiles, findings);
  const unsupportedSrc = unsupportedSources(headers, findings);

  const pageSets = findArtSets(root, ["graphics/pokenav/region_map", "graphics/region_map"], false);
  const artSrc = [...pageSets, ...findArtSets(root, ["graphics/pokedex"], true)]
    .sort((a, b) => cmp(a.bin, b.bin))
    .map(s => artSource(root, s, cFiles, findings));

  const tables: TableRef[] = [
    ...cFiles.flatMap(c => c.entryTables.map(table => ({ table, path: c.path }))),
    ...headers.flatMap(h => h.entryTables.map(table => ({ table, path: h.path }))),
  ];
  const pages = buildPages(grids, tables, pageSets, root, findings);
  findings.push(...crossFindings(root, base.sources, headers));

  return {
    family: "gba",
    pages,
    sources: [...base.sources, ...gridSrc, ...tableSrc, ...artSrc, ...unsupportedSrc],
    findings,
  };
}

export function renderGbaRegionMapPage(root: string, page: RegionMapPage): ComposeResult | null {
  const art = page.art;
  if (!art) return null;
  try {
    const png = readFileSync(join(root, art.png));
    const pal = parseJascPal(readFileSync(join(root, art.pal), "utf8"));
    const bin = readFileSync(join(root, art.bin));
    return composeTilemapArt({ png, pal, bin, palBase: art.palBase });
  } catch (e) {
    return { ok: false, code: "ART_PNG_UNREADABLE", message: `art for ${art.stem} cannot be read: ${e instanceof Error ? e.message : String(e)}` };
  }
}
