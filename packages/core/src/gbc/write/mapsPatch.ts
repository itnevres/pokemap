/**
 * Surgical patcher for one map's header line in `data/maps/maps.asm` (Plan 3
 * row 2c, spec H3). A header is one `map` call with 8 arguments:
 * `map Name, TILESET, ENVIRONMENT, LANDMARK, MUSIC, PHONE_FLAG, PALETTE, FISHGROUP`.
 * Only the requested arguments are replaced, each through `spliceArg`; every
 * other byte (the `MACRO map ... ENDM` head and its comments, other maps'
 * lines, spacing, trailing comments, line endings, the final-newline state)
 * stays. The tileset (argument 1) is not editable here: row 8f owns it.
 */
import { scanCalls, type AsmCall } from "../load/asm.js";
import { spliceArg } from "./asmSplice.js";

export type MapsPatchCode = "HEADER_UNSUPPORTED" | "BAD_VALUE";

export class MapsPatchError extends Error {
  constructor(readonly code: MapsPatchCode, message: string) {
    super(message);
    this.name = "MapsPatchError";
  }
}

/** The header fields this patcher edits, as source text. A compound expression (`RADIO_TOWER_MUSIC | MUSIC_GOLDENROD_CITY`) is one value. */
export interface MapHeaderFields {
  environment?: string;
  landmark?: string;
  music?: string;
  phoneFlag?: string;
  palette?: string;
  fishGroup?: string;
}

/** 0-based argument index of each field in a `map` call (0 is the map name, 1 the tileset). */
export const MAP_HEADER_ARG_INDEX: Readonly<Record<keyof MapHeaderFields, number>> = {
  environment: 2, landmark: 3, music: 4, phoneFlag: 5, palette: 6, fishGroup: 7,
};

const MAP_ARG_COUNT = 8;
const FILE = "data/maps/maps.asm";

/** The one `map` call whose first argument is `mapName`; refuses `HEADER_UNSUPPORTED` (naming the map) otherwise. */
function locateHeader(text: string, mapName: string): AsmCall {
  let calls: AsmCall[];
  try {
    calls = scanCalls(text, "map");
  } catch (error) {
    throw new MapsPatchError("HEADER_UNSUPPORTED", `${mapName}: ${FILE} could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  const matches = calls.filter((call) => call.args[0]?.text === mapName);
  if (matches.length === 0) throw new MapsPatchError("HEADER_UNSUPPORTED", `${mapName}: no "map ${mapName}, ..." line in ${FILE}`);
  if (matches.length > 1) throw new MapsPatchError("HEADER_UNSUPPORTED", `${mapName}: ${matches.length} "map ${mapName}, ..." lines in ${FILE}, expected exactly 1`);
  const call = matches[0]!;
  if (call.args.length !== MAP_ARG_COUNT) {
    throw new MapsPatchError("HEADER_UNSUPPORTED", `${mapName}: its ${FILE} line has ${call.args.length} argument(s), expected ${MAP_ARG_COUNT}`);
  }
  return call;
}

/**
 * Replaces only the named arguments of `mapName`'s `map` line. A request equal
 * to the current argument text, or an empty request, returns `text` unchanged.
 * Refuses `HEADER_UNSUPPORTED` when the name has no call, more than one call,
 * or a call with other than 8 arguments; `BAD_VALUE` for an empty value or one
 * that would change the line's structure (a comma, `;`, a newline, or
 * leading/trailing whitespace).
 */
export function patchMapHeader(text: string, mapName: string, fields: MapHeaderFields): string {
  const call = locateHeader(text, mapName);
  // Highest argument first, so each splice leaves the offsets of the lower arguments valid.
  const order = (Object.keys(MAP_HEADER_ARG_INDEX) as (keyof MapHeaderFields)[])
    .sort((a, b) => MAP_HEADER_ARG_INDEX[b] - MAP_HEADER_ARG_INDEX[a]);
  let out = text;
  for (const field of order) {
    const value = fields[field];
    if (value === undefined) continue;
    const index = MAP_HEADER_ARG_INDEX[field];
    if (value === call.args[index]!.text) continue;
    try {
      out = spliceArg(out, call, index, value);
    } catch (error) {
      throw new MapsPatchError("BAD_VALUE", `${mapName}: ${field}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return out;
}
