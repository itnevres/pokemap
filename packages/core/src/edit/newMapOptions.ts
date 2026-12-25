import { errorMessage } from "../errorMessage.js";
import type { GbaHeaderOptions } from "../header/gbaOptions.js";
import type { MapHeader } from "../load/maps.js";
import type { Project } from "../project.js";

/** The choices and defaults of the create-map dialog, for a map attached to `map`. Keys match `NewMapForm`. */
export interface NewMapOptions {
  groups: string[];
  group: string;
  maps: string[];
  size: { width: number; height: number };
  primaryTilesets: string[];
  secondaryTilesets: string[];
  primary: string;
  secondary: string;
  /** The `layout_version` values in use, none marked as a default; empty when the engine has none. */
  layoutVersions: string[];
  header: MapHeader;
  headerOptions: Partial<Record<keyof MapHeader, string[]>>;
}

/** Reads only. Undefined for a map the project does not list. */
export function newMapOptions(proj: Project, map: string, options: () => GbaHeaderOptions): NewMapOptions | undefined {
  const maps = proj.mapNames();
  if (!maps.includes(map)) return undefined;
  let header: MapHeader;
  try {
    header = proj.map(map).header;
  } catch (error) {
    throw new Error(`cannot read ${proj.paths.mapJson(map)}: ${errorMessage(error)}`);
  }
  const layout = proj.layoutForMap(map); // its error names map.json and layouts.json
  const { groupOrder, groups } = proj.groups;
  const tilesets = proj.tilesetSymbols();
  const secondary = (symbol: string) => proj.tilesetPathsUnchecked(symbol).isSecondary;
  const { weather, mapType, battleScene, music, regionMapSection } = options();
  return {
    groups: groupOrder,
    group: groupOrder.find((g) => groups[g]?.includes(map))!,
    maps,
    size: { width: layout.width, height: layout.height },
    primaryTilesets: tilesets.filter((s) => !secondary(s)),
    secondaryTilesets: tilesets.filter(secondary),
    primary: layout.primaryTileset,
    secondary: layout.secondaryTileset,
    layoutVersions: [...new Set(proj.layouts.flatMap((l) => l.layoutVersion ?? []))],
    header,
    headerOptions: { music, weather, map_type: mapType, region_map_section: regionMapSection, battle_scene: battleScene },
  };
}
