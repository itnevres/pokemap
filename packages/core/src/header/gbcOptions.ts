import { existsSync } from "node:fs";
import { join } from "node:path";
import { optionName, read } from "../addEvent/sources.js";
import { codeLines, stripComment } from "../gbc/load/asm.js";

export interface GbcHeaderOptions { environment: string[]; landmark: string[]; music: string[]; palette: string[]; fishingGroup: string[]; phoneFlag: string[] }

export function loadGbcHeaderOptions(root: string): GbcHeaderOptions {
  const lines = (file: string): string[] => {
    const path = join(root, "constants", file);
    return existsSync(path) ? codeLines(read(path)).map(l => stripComment(l.text)) : [];
  };
  const name = (line: string): string | undefined => /^\s*const\s+([A-Za-z_]\w*)\b/.exec(line)?.[1];
  const prefixed = (source: string[], prefix: string): string[] => [...new Set(source.flatMap(line => {
    const n = name(line); return n && n.startsWith(prefix) && optionName(n) ? [n] : [];
  }))];
  const map = lines("map_data_constants.asm");
  const environment: string[] = [], palette: string[] = [];
  let inEnvironment = false, environmentStarted = false, inPalette = false, paletteEnded = false;
  for (const line of map) {
    if (!environmentStarted && /^\s*const_def\s+1\s*$/.test(line)) { inEnvironment = true; environmentStarted = true; }
    if (inEnvironment && /\bNUM_ENVIRONMENTS\b/.test(line)) inEnvironment = false;
    const n = name(line);
    if (!n) continue;
    if (inEnvironment && optionName(n)) environment.push(n);
    if (!paletteEnded && n.startsWith("PALETTE_")) {
      inPalette = true;
      if (optionName(n)) palette.push(n);
    } else if (inPalette) paletteEnded = true;
  }
  return { environment: [...new Set(environment)], palette: [...new Set(palette)], fishingGroup: prefixed(map, "FISHGROUP_"),
    landmark: prefixed(lines("landmark_constants.asm"), "LANDMARK_"), music: prefixed(lines("music_constants.asm"), "MUSIC_"), phoneFlag: ["FALSE", "TRUE"] };
}
