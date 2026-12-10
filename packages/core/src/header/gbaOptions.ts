import { existsSync } from "node:fs";
import { join } from "node:path";
import { cDefines, optionName, read } from "../addEvent/sources.js";

export interface GbaHeaderOptions { weather: string[]; mapType: string[]; battleScene: string[]; music: string[]; regionMapSection: string[] }

export function loadGbaHeaderOptions(root: string): GbaHeaderOptions {
  // `optionName` drops _START/_END/_COUNT sentinels, but real songs end that way (MUS_HG_END): music keeps every define.
  const names = (file: string, prefix: string, keepAll = false): string[] => {
    const path = join(root, "include/constants", file);
    return existsSync(path) ? [...new Set(cDefines(read(path)).map(d => d.name).filter(n => n.startsWith(prefix) && (keepAll || optionName(n))))] : [];
  };
  return {
    weather: names("weather.h", "WEATHER_"), mapType: names("map_types.h", "MAP_TYPE_"),
    battleScene: names("map_types.h", "MAP_BATTLE_SCENE_"), music: names("songs.h", "MUS_", true),
    regionMapSection: names("region_map_sections.h", "MAPSEC_"),
  };
}
