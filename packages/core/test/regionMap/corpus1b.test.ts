import { expect, it } from "vitest";
import { itWithCorpus, referenceRoot, SUBJECT_ROOT } from "../helpers/corpus.js";
import { loadGbaRegionMap } from "../../src/load/regionMap.js";
import type { FileSource } from "../../src/regionMap/types.js";

const D = "src/data/region_map/";
const SHAPE_CODES = ["GRID_SIZE_UNRESOLVED", "GRID_SHAPE", "ENTRY_TABLE_SHAPE"] as const;

type GridRow = (string | number | null)[];
type TableRow = (string | number)[];
type Summary = {
  pages: [string, string, number][];
  grids: [string, string, GridRow[]][];
  tables: [string, string, TableRow[]][];
  defects: string[];
  cross?: { SECTION_NO_GRID: number; GRID_ID_NOT_IN_JSON: number; MAP_SECTION_NOT_IN_JSON: number };
  art?: Array<[string, number, number, number] | null>;
};

const summarize = (root: string, name: string): Summary => {
  const r = loadGbaRegionMap(root);
  const pages = r.pages.map(p => [p.id, p.label, p.items.length] as [string, string, number]);
  const grids = r.sources
    .filter((s): s is FileSource => s.kind === "grid-header")
    .map(s => [s.path, s.liveness, s.items.map(i => [i.name, i.detail.elementType, i.detail.layers, i.detail.rows, i.detail.cols])] as [string, string, GridRow[]]);
  const tables = r.sources
    .filter((s): s is FileSource => s.kind === "entry-table")
    .map(s => [s.path, s.liveness, s.items.map(i => [i.name, i.detail.rows])] as [string, string, TableRow[]]);
  const defects = r.findings
    .filter(f => f.severity === "defect" && (SHAPE_CODES as readonly string[]).includes(f.code))
    .map(f => f.code)
    .sort();
  const out: Summary = { pages, grids, tables, defects };
  if (name === "subject") {
    out.cross = {
      SECTION_NO_GRID: r.findings.filter(f => f.code === "SECTION_NO_GRID").length,
      GRID_ID_NOT_IN_JSON: r.findings.filter(f => f.code === "GRID_ID_NOT_IN_JSON").length,
      MAP_SECTION_NOT_IN_JSON: r.findings.filter(f => f.code === "MAP_SECTION_NOT_IN_JSON").length,
    };
  }
  if (name === "subject" || name === "pokeemerald") {
    out.art = r.pages.map(p => p.art && [p.art.stem, p.art.widthPx, p.art.heightPx, p.art.palBase]);
  }
  return out;
};

const EXPECTED: Record<string, Summary> = {
  subject: {
    grids: [
      [`${D}region_map_layout.h`, "included", [["sRegionMap_MapSectionLayout", "u16", 1, 15, 28]]],
      [`${D}region_map_layout_hoenn.h`, "included", [["sRegionMap_MapSectionLayout_Hoenn", "u16", 1, 15, 28]]],
      [`${D}region_map_layout_jk.h`, "unreferenced", [["sRegionMap_MapSectionLayout_JK", "u8", 1, 15, 28]]],
      [`${D}region_map_layout_johto.h`, "included", [["sRegionMap_MapSectionLayout_Johto", "u16", 1, 15, 28]]],
    ],
    pages: [
      ["sRegionMap_MapSectionLayout", "Main", 92],
      ["sRegionMap_MapSectionLayout_Hoenn", "Hoenn", 54],
      ["sRegionMap_MapSectionLayout_Johto", "Johto", 56],
    ],
    tables: [
      [`${D}region_map_entries_johto.h`, "unreferenced", [["gRegionMapEntries_Johto", 114]]],
      ["src/region_map.c", "built", [["gRegionMapEntries_Johto", 115]]],
    ],
    cross: { SECTION_NO_GRID: 12, GRID_ID_NOT_IN_JSON: 47, MAP_SECTION_NOT_IN_JSON: 135 },
    defects: [],
    art: [
      ["graphics/pokenav/region_map/map", 512, 512, 112],
      ["graphics/pokenav/region_map/map_hoenn", 512, 512, 112],
      null,
    ],
  },
  pokeemerald: {
    grids: [[`${D}region_map_layout.h`, "included", [["sRegionMap_MapSectionLayout", "mapsec_u8_t", 1, 15, 28]]]],
    pages: [["sRegionMap_MapSectionLayout", "Main", 54]],
    tables: [],
    defects: [],
    art: [["graphics/pokenav/region_map/map", 512, 512, 112]],
  },
  pokefirered: {
    grids: [
      [`${D}region_map_layout_kanto.h`, "included", [["sRegionMapSections_Kanto", "u8", 2, 15, 22]]],
      [`${D}region_map_layout_sevii_123.h`, "included", [["sRegionMapSections_Sevii123", "u8", 2, 15, 22]]],
      [`${D}region_map_layout_sevii_45.h`, "included", [["sRegionMapSections_Sevii45", "u8", 2, 15, 22]]],
      [`${D}region_map_layout_sevii_67.h`, "included", [["sRegionMapSections_Sevii67", "u8", 2, 15, 22]]],
    ],
    pages: [
      ["sRegionMapSections_Kanto", "Kanto", 49],
      ["sRegionMapSections_Sevii123", "Sevii123", 10],
      ["sRegionMapSections_Sevii45", "Sevii45", 9],
      ["sRegionMapSections_Sevii67", "Sevii67", 15],
    ],
    tables: [],
    defects: [],
  },
  "pokeemerald-expansion": {
    grids: [
      [`${D}region_map_layout.h`, "included", [["sRegionMap_MapSectionLayout", "mapsec_u8_t", 1, 15, 28]]],
      [`${D}region_map_layout_kanto.h`, "included", [["sRegionMapSections_Kanto", "u8", 1, 15, 28]]],
      [`${D}region_map_layout_sevii123.h`, "included", [["sRegionMapSections_Sevii123", "u8", 1, 15, 28]]],
      [`${D}region_map_layout_sevii45.h`, "included", [["sRegionMapSections_Sevii45", "u8", 1, 15, 28]]],
      [`${D}region_map_layout_sevii67.h`, "included", [["sRegionMapSections_Sevii67", "u8", 1, 15, 28]]],
    ],
    pages: [
      ["sRegionMap_MapSectionLayout", "Main", 54],
      ["sRegionMapSections_Kanto", "Kanto", 38],
      ["sRegionMapSections_Sevii123", "Sevii123", 8],
      ["sRegionMapSections_Sevii45", "Sevii45", 7],
      ["sRegionMapSections_Sevii67", "Sevii67", 11],
    ],
    tables: [],
    defects: [],
  },
  "modern-emerald": {
    grids: [[`${D}region_map_layout.h`, "included", [["sRegionMap_MapSectionLayout", "u8", 1, 15, 28]]]],
    pages: [["sRegionMap_MapSectionLayout", "Main", 56]],
    tables: [],
    defects: [],
  },
  pokeclassic: {
    grids: [],
    pages: [],
    tables: [["src/data/region_map/region_map_entries.h", "included", [["gRegionMapEntries", 213]]]],
    defects: [],
  },
};

itWithCorpus("region map load summary matches hand counts for every engine", () => {
  const roots: Record<string, string | undefined> = {
    subject: SUBJECT_ROOT,
    pokeemerald: referenceRoot("pokeemerald"),
    pokefirered: referenceRoot("pokefirered"),
    "pokeemerald-expansion": referenceRoot("pokeemerald-expansion"),
    "modern-emerald": referenceRoot("modern-emerald"),
    pokeclassic: referenceRoot("pokeclassic"),
  };
  const actual: Record<string, Summary> = {};
  for (const [name, root] of Object.entries(roots)) {
    if (root === undefined) continue;
    actual[name] = summarize(root, name);
  }
  for (const [name, exp] of Object.entries(EXPECTED)) {
    if (!(name in actual)) continue;
    const act = { ...actual[name]! };
    if (name !== "subject") delete act.cross;
    expect(act).toEqual(exp);
  }
  // Subject: exactly one ART_PAL_MISSING defect (Johto's stem has no .pal).
  const r = loadGbaRegionMap(SUBJECT_ROOT);
  const palMissing = r.findings.filter(f => f.code === "ART_PAL_MISSING");
  expect(palMissing).toHaveLength(1);
  expect(palMissing[0]!.severity).toBe("defect");
});
