import { errorMessage } from "../../errorMessage.js";
import { loadGbcHeaderOptions } from "../../header/gbcOptions.js";
import type { GbcProject } from "../project.js";
import { constNames, type NewGbcMapHeader } from "./newMap.js";

/** The choices and defaults of the create-map dialog, for a map attached to `map`. Keys match `NewGbcMapForm`. */
export interface NewGbcMapOptions {
  groups: string[];
  group: string;
  maps: string[];
  size: { width: number; height: number };
  tilesets: string[];
  tileset: string;
  header: Required<NewGbcMapHeader>;
  headerOptions: Record<Exclude<keyof NewGbcMapHeader, "border">, string[]>;
}

/** Reads only. Undefined for a map the project does not list. */
export function newGbcMapOptions(proj: GbcProject, map: string): NewGbcMapOptions | undefined {
  const found = proj.maps.find((m) => m.name === map);
  if (!found) return undefined;
  try {
    proj.layout(found); // refuses a broken path or a short file
  } catch (error) {
    throw new Error(`cannot read ${found.blkPath}: ${errorMessage(error)}`);
  }
  const groups = proj.groupNames();
  const { environment, landmark, music, palette, fishingGroup, phoneFlag } = loadGbcHeaderOptions(proj.root);
  return {
    groups,
    group: groups[found.group - 1]!,
    maps: proj.maps.map((m) => m.name),
    size: { width: found.width, height: found.height },
    tilesets: [...constNames(proj.root, "tileset")],
    tileset: found.tileset,
    header: {
      environment: found.environment, landmark: found.landmark, music: found.music,
      phoneFlag: found.phoneFlag, palette: found.palette, fishGroup: found.fishGroup, border: found.border,
    },
    // The planner takes only an environment some map already uses, so no other is offered.
    headerOptions: {
      environment: environment.filter((e) => proj.maps.some((m) => m.environment === e)),
      landmark, music, phoneFlag, palette, fishGroup: fishingGroup,
    },
  };
}
