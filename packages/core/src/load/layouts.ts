import type { FieldmapConstants } from "../config/fieldmap.js";
import { insideRoot } from "../config/paths.js";
import type { BrokenPath, Layout, LayoutVersion, Split } from "../model/types.js";

export function parseLayouts(text: string): { tableLabel: string; layouts: Layout[] } {
  const raw = JSON.parse(text) as {
    layouts_table_label: string;
    layouts: Record<string, unknown>[];
  };
  return {
    tableLabel: raw.layouts_table_label,
    layouts: raw.layouts.map((l) => {
      const id = String(l.id);
      const brokenPaths: BrokenPath[] = [];
      for (const key of ["border_filepath", "blockdata_filepath"] as const) {
        const path = String(l[key]);
        if (!insideRoot(path)) {
          brokenPaths.push({
            file: "data/layouts/layouts.json",
            key,
            path,
            message: `layout ${id}: ${key} "${path}" leaves the project.`,
            fix: `Change ${key} of layout ${id} in data/layouts/layouts.json to a path inside the project.`,
          });
        }
      }
      return {
        id,
        name: String(l.name),
        width: Number(l.width),
        height: Number(l.height),
        borderWidth: l.border_width === undefined ? 2 : Number(l.border_width),
        borderHeight: l.border_height === undefined ? 2 : Number(l.border_height),
        primaryTileset: String(l.primary_tileset),
        secondaryTileset: String(l.secondary_tileset),
        borderFilepath: String(l.border_filepath),
        blockdataFilepath: String(l.blockdata_filepath),
        layoutVersion: l.layout_version as LayoutVersion | undefined,
        ...(brokenPaths.length ? { brokenPaths } : {}),
      };
    }),
  };
}

const KNOWN_VERSIONS: readonly LayoutVersion[] = ["emerald", "frlg", "hns"];

/**
 * Invariant I1. Every render, validate and write path takes its boundary from
 * here and never from an ambient constant.
 *
 * A layout with no `layout_version` resolves to emerald, matching the
 * `default:` branch of the engine's GetNumMetatilesInPrimary().
 */
export function resolveSplit(layout: Pick<Layout, "layoutVersion">, c: FieldmapConstants): Split {
  const raw = layout.layoutVersion;

  // A MISSING key defaults to emerald -- that is the engine's own `default:`
  // branch, not a guess. An UNRECOGNISED VALUE is a different thing entirely
  // and must not be guessed at: the ternary below would send it down the
  // non-emerald path and hand back 640 purely by accident of the comparison,
  // with nothing to signal that a boundary had been invented. A wrong boundary
  // corrupts map.bin on save, so refuse instead (invariant I7).
  if (raw !== undefined && !KNOWN_VERSIONS.includes(raw)) {
    throw new Error(
      `unknown layout_version ${JSON.stringify(raw)}; ` +
      `expected one of ${KNOWN_VERSIONS.join(", ")}. ` +
      `Add its boundary to resolveSplit rather than letting it default.`,
    );
  }

  const version: LayoutVersion = raw ?? "emerald";
  return version === "emerald"
    ? { version, tiles: c.tilesInPrimaryEmerald, metatiles: c.metatilesInPrimaryEmerald, pals: c.palsInPrimaryEmerald }
    : { version, tiles: c.tilesInPrimary, metatiles: c.metatilesInPrimary, pals: c.palsInPrimary };
}
