import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { HeaderEditError } from "../../edit/header.js";
import { validateConstant } from "../../header/options.js";
import type { GbcHeaderOptions } from "../../header/gbcOptions.js";
import { parseMapHeaders, type MapHeaderEntry } from "../load/map.js";
import type { GbcEditSession } from "../write/save.js";
import * as mapsPatch from "../write/mapsPatch.js";
import type { MapHeaderFields } from "../write/mapsPatch.js";

/** The shared GBC header file, relative to the project root. Every map's header line lives here. */
export const GBC_MAPS_ASM = "data/maps/maps.asm";

/** The editable GBC header keys (spec H3; the tileset belongs to row 8f). Names match `GbcHeaderOptions`. */
export const GBC_HEADER_KEYS = ["environment", "landmark", "music", "phoneFlag", "palette", "fishingGroup"] as const;
export type GbcHeaderKey = typeof GBC_HEADER_KEYS[number];
export type GbcHeader = Record<GbcHeaderKey, string>;

/** The `maps.asm` field (`GbcMap` / `MapHeaderEntry` name) behind each key. */
const FIELD: Record<GbcHeaderKey, keyof MapHeaderFields> = {
  environment: "environment", landmark: "landmark", music: "music", phoneFlag: "phoneFlag", palette: "palette", fishingGroup: "fishGroup",
};

type Session = Pick<GbcEditSession, "mapName" | "constEdits">;

/** The six editable fields of a parsed header (or a `GbcMap`), keyed as the API names them. */
export function gbcHeaderOf(entry: Pick<MapHeaderEntry, keyof MapHeaderFields>): GbcHeader {
  return {
    environment: entry.environment, landmark: entry.landmark, music: entry.music,
    phoneFlag: entry.phoneFlag, palette: entry.palette, fishingGroup: entry.fishGroup,
  };
}

/** `mapName`'s six header fields as `maps.asm` text `text` has them; undefined when it has no `map` line. */
export function readGbcHeader(text: string, mapName: string): GbcHeader | undefined {
  const entry = parseMapHeaders(text).find((h) => h.name === mapName);
  return entry ? gbcHeaderOf(entry) : undefined;
}

/** The session's staged `maps.asm` entry, if it holds one. */
export function stagedMapsAsm(session: Pick<GbcEditSession, "constEdits">): { before: string; after: string } | undefined {
  return session.constEdits?.find((edit) => edit.path === GBC_MAPS_ASM);
}

/** `parseMapHeaders(text)`, a source that does not parse refused `HEADER_UNSUPPORTED` naming the map. */
function parseSource(text: string, mapName: string): MapHeaderEntry[] {
  try {
    return parseMapHeaders(text);
  } catch (error) {
    throw new mapsPatch.MapsPatchError("HEADER_UNSUPPORTED", `${mapName}: ${GBC_MAPS_ASM} could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function unreadable(mapName: string, detail: string): never {
  throw new HeaderEditError("GENERATED_UNREADABLE", `${GBC_MAPS_ASM}: ${mapName}: ${detail}`);
}

/**
 * Stages ONE header field of `session.mapName` (spec H4) as the session's
 * whole-file `constEdits` entry for `data/maps/maps.asm`: `before` is the disk
 * text at first staging, `after` the patched text. Setting every field back
 * removes the entry.
 *
 * Validates everything before mutating, so a throw leaves the session as it
 * was: the key (`UNKNOWN_KEY`, the tileset included), the value (`BAD_VALUE`;
 * the phone flag is `TRUE` or `FALSE`), the constant (`UNKNOWN_CONSTANT` with
 * the closest matches; a value equal to the map's current argument text is
 * always accepted, so a compound music expression or a hack constant keeps
 * unless changed), the patch (`MapsPatchError`), and a dry re-parse of the
 * patched text that must show exactly the requested change on this map and no
 * change on any other (`GENERATED_UNREADABLE`). The array and entry are
 * replaced, never mutated (undo snapshots hold them by reference). `isDirty`
 * is not set here: the route's command stack owns it.
 */
export function setGbcHeaderField(root: string, session: Session, key: string, value: unknown, options: GbcHeaderOptions): void {
  if (!(GBC_HEADER_KEYS as readonly string[]).includes(key)) {
    throw new HeaderEditError("UNKNOWN_KEY", `${key} is not an editable header field. Editable: ${GBC_HEADER_KEYS.join(", ")}.`);
  }
  const headerKey = key as GbcHeaderKey;
  if (typeof value !== "string" || value === "") throw new HeaderEditError("BAD_VALUE", `${key} must be a non-empty string.`);
  if (headerKey === "phoneFlag" && value !== "TRUE" && value !== "FALSE") throw new HeaderEditError("BAD_VALUE", "phoneFlag must be TRUE or FALSE.");

  const held = stagedMapsAsm(session);
  const current = held?.after ?? readFileSync(join(root, GBC_MAPS_ASM), "utf8");
  const before = held?.before ?? current;
  const { mapName } = session;
  const field = FIELD[headerKey];

  const text: string = value;

  // The values the map has now (staged) and had on disk; either is always accepted.
  const currentHeaders = parseSource(current, mapName);
  const currentValue = currentHeaders.find((h) => h.name === mapName)?.[field];
  const originalValue = parseSource(before, mapName).find((h) => h.name === mapName)?.[field];
  if (headerKey !== "phoneFlag" && text !== currentValue && text !== originalValue) {
    const checked = validateConstant(text, options[headerKey]);
    if (!checked.ok) throw new HeaderEditError(checked.code, checked.message, checked.closest);
  }

  const request: MapHeaderFields = {};
  request[field] = text;
  const after = mapsPatch.patchMapHeader(current, mapName, request);

  // E12-style dry parse: the edited map shows exactly the intent, every other header is unchanged.
  const expected = currentHeaders.map((h): MapHeaderEntry => {
    if (h.name !== mapName) return h;
    const edited: MapHeaderEntry = { ...h };
    edited[field] = text;
    return edited;
  });
  let actual: MapHeaderEntry[] = [];
  try {
    actual = parseMapHeaders(after);
  } catch (error) {
    unreadable(mapName, error instanceof Error ? error.message : String(error));
  }
  if (!isDeepStrictEqual(actual, expected)) unreadable(mapName, "the patched file does not read back as the requested change");

  const edits = session.constEdits ?? [];
  const index = edits.findIndex((edit) => edit.path === GBC_MAPS_ASM);
  if (after === before) {
    if (index !== -1) session.constEdits = edits.filter((_, i) => i !== index);
    return;
  }
  const replacement = { path: GBC_MAPS_ASM, before, after };
  session.constEdits = index === -1 ? [...edits, replacement] : edits.map((edit, i) => (i === index ? replacement : edit));
}
