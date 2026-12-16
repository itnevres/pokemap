import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSectionsJson } from "../regionMap/sectionsJson.js";
import { applyTemplateKey, parseTemplateLoops, templateKeyFor } from "../regionMap/templateKey.js";
import { parseDefines, parseGridDecls, resolveGrid, gridFootprints, parseEntryTables, isGeneratedHeader, parseOneDimLists } from "../regionMap/gridParse.js";
import type { EntryTable } from "../regionMap/gridParse.js";
type EntryTableWithSource = EntryTable & { sourcePath: string };
import { composeTilemapArt, derivePalBase, type ComposeResult } from "../regionMap/compose.js";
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

interface CFileData {
  path: string;
  text: string;
  defines: Map<string, number>;
  includes: string[];
  entryTables: ReturnType<typeof parseEntryTables>;
  oneDimLists: ReturnType<typeof parseOneDimLists>;
}

interface GridHeaderSource {
  path: string;
  name: string;
  liveness: Liveness;
  rawSha256: string;
  gridDecls: ReturnType<typeof parseGridDecls>;
  entryTables: ReturnType<typeof parseEntryTables>;
  oneDimLists: ReturnType<typeof parseOneDimLists>;
  defines: Map<string, number>;
}

interface ArtSet {
  stem: string;
  png: string;
  pal: string | null;
  bin: string;
  proof: string | null;
  liveness: Liveness;
}

function labelFromGridName(name: string): string {
  let label = name;
  if (label.startsWith("s")) label = label.slice(1);
  if (label.startsWith("RegionMap_MapSectionLayout")) label = label.slice("RegionMap_MapSectionLayout".length);
  else if (label.startsWith("RegionMapSections")) label = label.slice("RegionMapSections".length);
  if (label.startsWith("_")) label = label.slice(1);
  return label || "Main";
}

function findEntryTableForLabel(label: string, tables: EntryTableWithSource[]): EntryTableWithSource | null {
  const target = label === "Main" ? "gRegionMapEntries" : `gRegionMapEntries_${label}`;
  for (const table of tables) {
    if (table.name.toLowerCase() === target.toLowerCase()) {
      return table;
    }
  }
  return null;
}

function findEntryRow(table: EntryTableWithSource, section: string): EntryTableWithSource["rows"][0] | null {
  return table.rows.find(r => r.section === section) ?? null;
}

function parseMapJsonFiles(root: string): Set<string> {
  const result = new Set<string>();
  const mapsDir = join(root, "data/maps");
  try {
    const entries = readdirSync(mapsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const mapJson = join(mapsDir, entry.name, "map.json");
      try {
        const text = readFileSync(mapJson, "utf8");
        const parsed = JSON.parse(text);
        if (parsed.region_map_section) {
          result.add(parsed.region_map_section);
        }
      } catch {
      }
    }
  } catch {
  }
  return result;
}

function getSectionsJsonIds(sources: RegionMapSource[]): Set<string> {
  const ids = new Set<string>();
  for (const source of sources) {
    if (source.kind !== "sections-json") continue;
    for (const list of source.lists) {
      if (list.idKey === null) continue;
      for (const entry of list.entries) {
        if (entry.id) ids.add(entry.id);
      }
    }
  }
  return ids;
}

function findArtSets(root: string, cFiles: CFileData[]): ArtSet[] {
  const sets: ArtSet[] = [];
  const artDirs = ["graphics/pokenav/region_map", "graphics/region_map", "graphics/pokedex"];

  for (const artDir of artDirs) {
    const fullDir = join(root, artDir);
    try {
      const entries = readdirSync(fullDir, { withFileTypes: true });
      const stems = new Map<string, { png: boolean; bin: boolean; pal: boolean }>();

      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const name = entry.name;
        if (name.endsWith(".png")) {
          const stem = name.slice(0, -4);
          const existing = stems.get(stem) || { png: false, bin: false, pal: false };
          existing.png = true;
          stems.set(stem, existing);
        } else if (name.endsWith(".bin")) {
          const stem = name.slice(0, -4);
          const existing = stems.get(stem) || { png: false, bin: false, pal: false };
          existing.bin = true;
          stems.set(stem, existing);
        } else if (name.endsWith(".pal")) {
          const stem = name.slice(0, -4);
          const existing = stems.get(stem) || { png: false, bin: false, pal: false };
          existing.pal = true;
          stems.set(stem, existing);
        }
      }

      for (const [stem, files] of stems.entries()) {
        if (!files.png || !files.bin) continue;
        const isPokedex = artDir === "graphics/pokedex";
        const fullStem = `${artDir}/${stem}`;
        const pngPath = `${artDir}/${stem}.png`;
        const binPath = `${artDir}/${stem}.bin`;
        const palPath = files.pal ? `${artDir}/${stem}.pal` : null;

        let proof: string | null = null;
        let liveness: Liveness = "unreferenced";

        if (cFiles.length > 0) {
          const suffixes = [".gbapal", ".pal", ".png", ".8bpp", ".4bpp", ".1bpp", ".bin", ".lz", ".smol", ".smolTM", ".rl"];
          for (const cFile of cFiles) {
            for (const suffix of suffixes) {
              const searchStr = `"${fullStem}${suffix}"`;
              const idx = cFile.text.indexOf(searchStr);
              if (idx >= 0) {
                const lineNum = cFile.text.substring(0, idx).split(/\r?\n/).length;
                proof = `${cFile.path}:${lineNum}`;
                liveness = "included";
                break;
              }
            }
            if (proof) break;
          }
        } else {
          liveness = "unknown";
        }

        if (isPokedex && !stem.includes("region_map")) {
          sets.push({ stem: fullStem, png: pngPath, pal: palPath!, bin: binPath, proof, liveness });
        } else {
          sets.push({ stem: fullStem, png: pngPath, pal: palPath!, bin: binPath, proof, liveness });
        }
      }
    } catch {
    }
  }

  return sets;
}

export function loadGbaRegionMap(root: string): RegionMapModel {
  const sourcesResult = loadGbaRegionMapSources(root);
  const baseSources = sourcesResult.sources;
  const baseFindings = sourcesResult.findings;

  const cFiles: CFileData[] = [];
  try {
    const srcDir = join(root, "src");
    const entries = readdirSync(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".c")) continue;
      const path = `src/${entry.name}`;
      const fullPath = join(root, path);
      const text = tryRead(fullPath)?.toString("utf8") ?? "";
      const defines = parseDefines(text);
      const includes: string[] = [];
      for (const line of text.split(/\r?\n/)) {
        const match = line.match(/#include\s+"(data\/region_map\/[^"]+)"/);
        if (match) includes.push(match[1]);
      }
      const entryTables = parseEntryTables(text);
      const oneDimLists = parseOneDimLists(text);
      cFiles.push({ path, text, defines, includes, entryTables, oneDimLists });
    }
  } catch {
  }

  const headerSources: GridHeaderSource[] = [];
  try {
    const headerDir = join(root, DIR);
    const entries = readdirSync(headerDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".h")) continue;
      const path = `${DIR}/${entry.name}`;
      const fullPath = join(root, path);
      const text = tryRead(fullPath)?.toString("utf8") ?? "";
      if (isGeneratedHeader(text)) continue;

      const gridDecls = parseGridDecls(text);
      const entryTables = parseEntryTables(text);
      const oneDimLists = parseOneDimLists(text);

      if (gridDecls.length === 0 && entryTables.length === 0 && oneDimLists.length === 0) continue;

      let defines = new Map<string, number>();
      let liveness: Liveness = "unreferenced";

      const includingCFiles = cFiles.filter(c => c.includes.includes(path));
      if (includingCFiles.length > 0) {
        liveness = "included";
        includingCFiles.sort((a, b) => a.path.localeCompare(b.path));
        defines = includingCFiles[0].defines;
      } else {
        const anyGridHeaderIncluded = cFiles.some(c => c.includes.some(i => i.startsWith("data/region_map/") && i.endsWith(".h")));
        if (anyGridHeaderIncluded) {
          const candidateCFiles = cFiles.filter(c => c.includes.some(i => i.startsWith("data/region_map/") && i.endsWith(".h")));
          candidateCFiles.sort((a, b) => a.path.localeCompare(b.path));
          if (candidateCFiles.length > 0) defines = candidateCFiles[0].defines;
        }
        liveness = "unreferenced";
      }

      const rawSha256 = createHash("sha256").update(text).digest("hex");
      headerSources.push({ path, name: entry.name, liveness, rawSha256, gridDecls, entryTables, oneDimLists, defines });
    }
  } catch {
  }

  const fileSources: FileSource[] = [];
  const findings: RegionMapFinding[] = [...baseFindings];

  for (const header of headerSources) {
    let hasGridHeaderItems = false;
    let hasEntryTableItems = false;
    let hasUnsupportedShapeItems = false;

    for (const decl of header.gridDecls) {
      hasGridHeaderItems = true;
      const resolved = resolveGrid(decl, header.defines);
      if (resolved.ok) {
        fileSources.push({
          path: header.path,
          kind: "grid-header",
          liveness: header.liveness,
          rawSha256: header.rawSha256,
          items: [{ name: decl.name, detail: { elementType: decl.elementType, layers: resolved.grid.layers.length, rows: resolved.grid.rows, cols: resolved.grid.cols } }],
        });
      } else {
        const code = resolved.code;
        fileSources.push({
          path: header.path,
          kind: "grid-header",
          liveness: header.liveness,
          rawSha256: header.rawSha256,
          items: [{ name: decl.name, detail: { elementType: decl.elementType, layers: null, rows: null, cols: null } }],
        });
        findings.push({
          severity: "defect",
          code,
          path: header.path,
          message: resolved.message,
          fix: code === "GRID_SIZE_UNRESOLVED" ? `Define ${resolved.message.split(": ")[1] || "the missing dimension"}` : `Fix grid shape: ${resolved.message}`,
        });
      }
    }

    if (header.entryTables.length > 0) {
      hasEntryTableItems = true;
      for (const table of header.entryTables) {
        if (table.badRows.length > 0) {
          findings.push({
            severity: "defect",
            code: "ENTRY_TABLE_SHAPE",
            path: header.path,
            message: `table ${table.name} has bad rows, first at line ${table.badRows[0]!.line}`,
            fix: `Fix row at line ${table.badRows[0]!.line}: ${table.badRows[0]!.text}`,
          });
        }
      }
      fileSources.push({
        path: header.path,
        kind: "entry-table",
        liveness: header.liveness,
        rawSha256: header.rawSha256,
        items: header.entryTables.map(t => ({ name: t.name, detail: { rows: t.rows.length, badRows: t.badRows.length } })),
      });
    }

    if (header.oneDimLists.length > 0) {
      hasUnsupportedShapeItems = true;
      for (const list of header.oneDimLists) {
        findings.push({
          severity: "finding",
          code: "UNSUPPORTED_SHAPE",
          path: header.path,
          message: `one-dimensional list ${list.name} at line ${list.line}`,
          fix: "Use a 2D or 3D grid declaration instead",
        });
      }
      fileSources.push({
        path: header.path,
        kind: "unsupported-shape",
        liveness: header.liveness,
        rawSha256: header.rawSha256,
        items: header.oneDimLists.map(l => ({ name: l.name, detail: { line: l.line } })),
      });
    }
  }

  // Process .c file entry tables for bad rows (ENTRY_TABLE_SHAPE findings)
  for (const cFile of cFiles) {
    for (const table of cFile.entryTables) {
      if (table.badRows.length > 0) {
        findings.push({
          severity: "defect",
          code: "ENTRY_TABLE_SHAPE",
          path: cFile.path,
          message: `table ${table.name} has bad rows, first at line ${table.badRows[0]!.line}`,
          fix: `Fix row at line ${table.badRows[0]!.line}: ${table.badRows[0]!.text}`,
        });
      }
    }
    if (cFile.entryTables.length > 0) {
      fileSources.push({
        path: cFile.path,
        kind: "entry-table",
        liveness: "built",
        rawSha256: createHash("sha256").update(cFile.text).digest("hex"),
        items: cFile.entryTables.map(t => ({ name: t.name, detail: { rows: t.rows.length, badRows: t.badRows.length } })),
      });
    }
  }

  fileSources.sort((a, b) => {
    const kindOrder = ["grid-header", "entry-table", "art", "unsupported-shape"];
    const ka = kindOrder.indexOf(a.kind);
    const kb = kindOrder.indexOf(b.kind);
    if (ka !== kb) return ka - kb;
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  });

  const artSets = findArtSets(root, cFiles);

  const artFileSources: FileSource[] = [];
  for (const set of artSets) {
    const binBytes = tryRead(join(root, set.bin));
    const rawSha256 = binBytes ? createHash("sha256").update(binBytes).digest("hex") : "";
    artFileSources.push({
      path: set.bin,
      kind: "art",
      liveness: set.liveness,
      rawSha256,
      items: [{ name: set.stem, detail: { png: set.png, pal: set.pal, bin: set.bin, proof: set.proof } }],
    });
  }

  fileSources.push(...artFileSources);

  const includedResolvedGrids: Array<{ grid: ReturnType<typeof resolveGrid>; decl: ReturnType<typeof parseGridDecls>[0]; header: GridHeaderSource; includingCFile: CFileData | null }> = [];

  for (const header of headerSources) {
    for (const decl of header.gridDecls) {
      const resolved = resolveGrid(decl, header.defines);
      if (!resolved.ok) continue;

      let includingCFile: CFileData | null = null;
      const includingCFiles = cFiles.filter(c => c.includes.includes(header.path));
      if (includingCFiles.length > 0) {
        includingCFiles.sort((a, b) => a.path.localeCompare(b.path));
        includingCFile = includingCFiles[0];
      }

      includedResolvedGrids.push({ grid: resolved, decl, header, includingCFile });
    }
  }

  includedResolvedGrids.sort((a, b) => {
    const pathA = a.header.path;
    const pathB = b.header.path;
    if (pathA !== pathB) return pathA < pathB ? -1 : 1;
    return a.decl.line - b.decl.line;
  });

  const allTables: EntryTableWithSource[] = [];
  for (const cFile of cFiles) {
    for (const table of cFile.entryTables) {
      allTables.push({ ...table, sourcePath: cFile.path });
    }
  }
  for (const header of headerSources) {
    for (const table of header.entryTables) {
      if (!isGeneratedHeader(readFileSync(join(root, header.path), "utf8") ?? "")) {
        allTables.push({ ...table, sourcePath: header.path });
      }
    }
  }

  const sectionsJsonSources = baseSources.filter(s => s.kind === "sections-json");
  const jsonIds = getSectionsJsonIds(sectionsJsonSources);
  const mapSectionIds = parseMapJsonFiles(root);

  const gridIdsInIncludedHeaders = new Set<string>();
  for (const item of includedResolvedGrids) {
    for (const layer of item.grid.grid.layers) {
      for (const row of layer.cells) {
        for (const cell of row) {
          if (cell !== "MAPSEC_NONE" && cell !== "0") {
            gridIdsInIncludedHeaders.add(cell);
          }
        }
      }
    }
  }

  for (const jsonId of jsonIds) {
    let found = false;
    for (const header of headerSources) {
      for (const decl of header.gridDecls) {
        const resolved = resolveGrid(decl, header.defines);
        if (!resolved.ok) continue;
        for (const layer of resolved.grid.layers) {
          for (const row of layer.cells) {
            if (row.includes(jsonId)) {
              found = true;
              break;
            }
          }
          if (found) break;
        }
        if (found) break;
      }
      if (found) break;
    }
    if (!found) {
      findings.push({
        severity: "finding",
        code: "SECTION_NO_GRID",
        path: "src/data/region_map/region_map_sections.json",
        message: `section ${jsonId} appears in JSON but in no grid`,
        fix: "Add the section to a grid or remove from JSON",
      });
    }
  }

  for (const gridId of gridIdsInIncludedHeaders) {
    if (!jsonIds.has(gridId)) {
      let firstHeader = "";
      for (const item of includedResolvedGrids) {
        for (const layer of item.grid.grid.layers) {
          for (const row of layer.cells) {
            if (row.includes(gridId)) {
              firstHeader = item.header.path;
              break;
            }
          }
          if (firstHeader) break;
        }
        if (firstHeader) break;
      }
      if (firstHeader) {
        findings.push({
          severity: "finding",
          code: "GRID_ID_NOT_IN_JSON",
          path: firstHeader,
          message: `grid id ${gridId} not in any JSON sections list`,
          fix: "Add the section to JSON or remove from grid",
        });
      }
    }
  }

  for (const mapId of Array.from(mapSectionIds).sort()) {
    if (!jsonIds.has(mapId)) {
      findings.push({
        severity: "finding",
        code: "MAP_SECTION_NOT_IN_JSON",
        path: "data/maps",
        message: `map section ${mapId} not in any JSON sections list`,
        fix: "Add the section to JSON or fix map.json",
      });
    }
  }

  const pages: RegionMapPage[] = [];

  for (const item of includedResolvedGrids) {
    const grid = item.grid.grid;
    const decl = item.decl;
    const header = item.header;
    const includingCFile = item.includingCFile;

    const label = labelFromGridName(decl.name);
    const pageId = decl.name;

    const originX = includingCFile?.defines.get("MAPCURSOR_X_MIN") ?? 0;
    const originY = includingCFile?.defines.get("MAPCURSOR_Y_MIN") ?? 0;

    const footprints = gridFootprints(grid);
    const entryTable = findEntryTableForLabel(label, allTables);

    const pageItems: RegionMapItem[] = [];

    for (const fp of footprints) {
      const entryRow = entryTable ? findEntryRow(entryTable, fp.section) : null;
      const entryCells = entryRow ? { x: entryRow.x, y: entryRow.y, w: entryRow.width, h: entryRow.height } : null;
      const entryRectPx = entryCells ? { x: (entryCells.x + originX) * 8, y: (entryCells.y + originY) * 8, w: entryCells.w * 8, h: entryCells.h * 8 } : null;
      const footprintRectPx = { x: (fp.x + originX) * 8, y: (fp.y + originY) * 8, w: fp.w * 8, h: fp.h * 8 };

      let entryRectPxNull: Rect | null = null;
      if (entryRectPx && (entryRectPx.x !== footprintRectPx.x || entryRectPx.y !== footprintRectPx.y || entryRectPx.w !== footprintRectPx.w || entryRectPx.h !== footprintRectPx.h)) {
        entryRectPxNull = entryRectPx;
        findings.push({
          severity: "finding",
          code: "FOOTPRINT_MISMATCH",
          path: entryTable ? entryTable.sourcePath : "unknown",
          message: `footprint mismatch for ${fp.section}: grid ${footprintRectPx.x},${footprintRectPx.y} ${footprintRectPx.w}x${footprintRectPx.h} vs entry ${entryRectPx.x},${entryRectPx.y} ${entryRectPx.w}x${entryRectPx.h}`,
          fix: "Align grid footprint with entry table rect",
        });
      }

      pageItems.push({
        id: fp.section,
        label: fp.section,
        kind: "section",
        rect: footprintRectPx,
        point: null,
        detail: {
          footprintCells: { x: fp.x, y: fp.y, w: fp.w, h: fp.h },
          entryCells,
          entryRectPx: entryRectPxNull,
          layers: fp.layers,
          cells: fp.cells,
          grid: decl.name,
          nameRef: entryRow?.nameRef ?? null,
        },
      });
    }

    const pageArtSets = artSets.filter(set => {
      if (set.liveness === "unreferenced" && set.proof === null) return false;
      return set.stem.startsWith("graphics/pokenav/region_map/") || set.stem.startsWith("graphics/region_map/");
    });

    let matchingArt: ArtSet | null = null;
    if (label === "Main") {
      matchingArt = pageArtSets.find(set => {
        const stemName = set.stem.split("/").pop() || "";
        return stemName.toLowerCase() === "map";
      }) ?? null;
    } else {
      matchingArt = pageArtSets.find(set => {
        const stemName = set.stem.split("/").pop() || "";
        const stemLower = stemName.toLowerCase().replace(/_/g, "");
        const labelLower = label.toLowerCase();
        return stemLower.includes(labelLower);
      }) ?? null;
    }

    let art: ArtRef | null = null;
    let pageWidthPx: number;
    let pageHeightPx: number;

    if (matchingArt) {
      try {
        const pngBuf = tryRead(join(root, matchingArt.png));
        const palBuf = matchingArt.pal ? tryRead(join(root, matchingArt.pal)) : null;
        const binBuf = tryRead(join(root, matchingArt.bin));

        if (!pngBuf || !binBuf) throw new Error("missing file");
        if (!palBuf) {
          findings.push({ severity: "defect", code: "ART_PAL_MISSING", path: matchingArt.png, message: `missing .pal for ${matchingArt.stem}`, fix: `Provide ${matchingArt.stem}.pal` });
        } else {
          try {
            const png = readIndexedPng(pngBuf);
            const pal = parseJascPal(palBuf.toString("utf8"));
            const layout = derivePalBase(png.indices, pal.length);
            if ("error" in layout) {
              findings.push({ severity: "defect", code: "ART_PAL_RANGE", path: matchingArt.pal!, message: `palette base derivation failed for ${matchingArt.stem}`, fix: "Check palette size and PNG indices" });
            } else {
              const composeResult = composeTilemapArt({ png: pngBuf, pal, bin: binBuf, palBase: layout.palBase });
              if (composeResult.ok) {
                pageWidthPx = composeResult.raster.width;
                pageHeightPx = composeResult.raster.height;
                art = {
                  stem: matchingArt.stem,
                  png: matchingArt.png,
                  pal: matchingArt.pal!,
                  bin: matchingArt.bin,
                  widthPx: pageWidthPx,
                  heightPx: pageHeightPx,
                  palBase: layout.palBase,
                };
                if (layout.palBase !== 0) {
                  findings.push({ severity: "finding", code: "ART_PAL_OFFSET", path: matchingArt.pal!, message: `palette base offset ${layout.palBase} for ${matchingArt.stem}`, fix: null });
                }
              } else {
                if (composeResult.code === "ART_PNG_UNREADABLE") {
                  findings.push({ severity: "defect", code: "ART_PNG_UNREADABLE", path: matchingArt.png, message: `unreadable PNG for ${matchingArt.stem}`, fix: "Provide a valid indexed PNG" });
                } else if (composeResult.code === "ART_PAL_RANGE") {
                  findings.push({ severity: "defect", code: "ART_PAL_RANGE", path: matchingArt.pal!, message: `palette index out of range for ${matchingArt.stem}`, fix: "Check palette size and PNG indices" });
                } else if (composeResult.code === "ART_SHAPE") {
                  findings.push({ severity: "defect", code: "ART_SHAPE", path: matchingArt.bin, message: `bin length ${binBuf.length} has no layout for ${matchingArt.stem}`, fix: "Use a supported bin size (1200, 2048, 4096)" });
                }
              }
            }
          } catch (e) {
            if (e instanceof Error && e.message.includes("JASC-PAL")) {
              findings.push({ severity: "defect", code: "ART_PAL_UNREADABLE", path: matchingArt.pal!, message: `unreadable .pal for ${matchingArt.stem}`, fix: "Provide a valid JASC-PAL file" });
            } else {
              findings.push({ severity: "defect", code: "ART_PNG_UNREADABLE", path: matchingArt.png, message: `unreadable PNG for ${matchingArt.stem}`, fix: "Provide a valid indexed PNG" });
            }
          }
        }
      } catch {
        findings.push({ severity: "defect", code: "ART_PNG_UNREADABLE", path: matchingArt.png, message: `unreadable art files for ${matchingArt.stem}`, fix: "Provide valid art files" });
      }
    }

    if (!art) {
      pageWidthPx = 8 * (originX + grid.cols);
      pageHeightPx = 8 * (originY + grid.rows);
    }

    pages.push({
      id: pageId,
      label,
      widthPx: pageWidthPx,
      heightPx: pageHeightPx,
      art,
      items: pageItems,
    });
  }

  return {
    family: "gba",
    pages,
    sources: [...baseSources, ...fileSources],
    findings,
  };
}

export function renderGbaRegionMapPage(root: string, page: RegionMapPage): ComposeResult | null {
  if (!page.art) return null;

  try {
    const pngBuf = tryRead(join(root, page.art.png));
    const palBuf = tryRead(join(root, page.art.pal));
    const binBuf = tryRead(join(root, page.art.bin));

    if (!pngBuf || !palBuf || !binBuf) {
      return { ok: false, code: "ART_PNG_UNREADABLE", message: "art file unreadable" };
    }

    const pal = parseJascPal(palBuf.toString("utf8"));
    return composeTilemapArt({ png: pngBuf, pal, bin: binBuf, palBase: page.art.palBase });
  } catch {
    return { ok: false, code: "ART_PNG_UNREADABLE", message: "art file unreadable" };
  }
}