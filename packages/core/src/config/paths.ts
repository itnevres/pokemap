import { posix } from "node:path";

/** Project-root-relative location of the pattern library (tracked, not `.pokemap/`). */
export const PATTERN_LIBRARY_PATH = "pokemap/patterns.json";

/** Project-root-relative location of the terrain brush library (tracked, not `.pokemap/`). */
export const TERRAIN_LIBRARY_PATH = "pokemap/terrain-brushes.json";

/** True when a project-relative path from decomp data stays inside the project root. False for ".." climbs (also after normalising), absolute paths, UNC, and drive letters; backslashes count as separators. */
export function insideRoot(rel: string): boolean {
  const n = posix.normalize(rel.replace(/\\/g, "/"));
  return !(n === ".." || n.startsWith("../") || n.startsWith("/") || /^[A-Za-z]:/.test(n));
}

export interface ProjectPaths {
  root: string;
  layoutsJson: string;
  mapGroupsJson: string;
  fieldmapH: string;
  porymapCfg: string;
  wildEncountersJson: string;
  /** Region map files are globbed from here — the subject repo has two
   *  (`region_map_sections.json` and `region_map_sections_johto.json`) and
   *  Porymap knows about only one. Plan 3 Task 4 depends on the directory,
   *  not on a single hardcoded filename. */
  regionMapDir: string;
  regionMapSections: string;
  tilesetHeadersH: string;
  tilesetMetatilesH: string;
  tilesetGraphicsH: string;
  /** `gTileset_General` and its two Frontier siblings INCBIN their palettes
   *  here rather than in graphics.h — miss this file and those three
   *  tilesets resolve an empty palette list and render fully transparent. */
  tilesetGraphicsC: string;
  eventObjectsH: string;
  sidecar: string;
  /** .pokemap/dungeons.json -- Feature C's own sidecar file, deliberately
   *  separate from `sidecar` (layout/placement state) for the same
   *  single-responsibility reason sidecar.ts and resolve.ts are already
   *  split apart. */
  dungeons: string;
  mapDir(name: string): string;
  mapJson(name: string): string;
  mapScriptsInc(name: string): string;
  layoutDir(name: string): string;
  /** `speciesLower` is the lowercase directory form, e.g. "espeon" — not the C `SPECIES_ESPEON` constant. */
  monIconPng(speciesLower: string): string;
  /** `speciesLower` is the lowercase directory form, e.g. "espeon" — not the C `SPECIES_ESPEON` constant. */
  monOverworldPng(speciesLower: string): string;
}

export const norm = (s: string) => s.replace(/\\/g, "/").replace(/\/+$/, "");

export function projectPaths(root: string): ProjectPaths {
  const r = norm(root);
  return {
    root: r,
    layoutsJson: `${r}/data/layouts/layouts.json`,
    mapGroupsJson: `${r}/data/maps/map_groups.json`,
    fieldmapH: `${r}/include/fieldmap.h`,
    porymapCfg: `${r}/porymap.project.cfg`,
    wildEncountersJson: `${r}/src/data/wild_encounters.json`,
    regionMapDir: `${r}/src/data/region_map`,
    regionMapSections: `${r}/src/data/region_map/region_map_sections.json`,
    tilesetHeadersH: `${r}/src/data/tilesets/headers.h`,
    tilesetMetatilesH: `${r}/src/data/tilesets/metatiles.h`,
    tilesetGraphicsH: `${r}/src/data/tilesets/graphics.h`,
    tilesetGraphicsC: `${r}/src/graphics.c`,
    eventObjectsH: `${r}/include/constants/event_objects.h`,
    sidecar: `${r}/.pokemap/world.json`,
    dungeons: `${r}/.pokemap/dungeons.json`,
    mapDir: (n) => `${r}/data/maps/${n}`,
    mapJson: (n) => `${r}/data/maps/${n}/map.json`,
    mapScriptsInc: (n) => `${r}/data/maps/${n}/scripts.inc`,
    layoutDir: (n) => `${r}/data/layouts/${n}`,
    monIconPng: (s) => `${r}/graphics/pokemon/${s}/icon.png`,
    monOverworldPng: (s) => `${r}/graphics/object_events/pics/pokemon/${s}.png`,
  };
}
