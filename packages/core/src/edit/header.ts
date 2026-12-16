import { isDeepStrictEqual } from "node:util";
import type { EditSession } from "../write/save.js";
import type { JsonEdit, JsonPath } from "../write/jsonEdit.js";
import { HEADER_BOOLEAN_KEYS, HEADER_KEYS, HEADER_STRING_KEYS, type MapData } from "../load/maps.js";
import { validateConstant } from "../header/options.js";
import type { GbaHeaderOptions } from "../header/gbaOptions.js";

export type HeaderErrorCode = "UNKNOWN_KEY" | "KEY_ABSENT" | "UNKNOWN_CONSTANT" | "BAD_VALUE"
  /** GBC (row 2c): the patched `maps.asm` did not read back as the requested change. */
  | "GENERATED_UNREADABLE";
export class HeaderEditError extends Error {
  constructor(readonly code: HeaderErrorCode, message: string, readonly closest: string[] = []) {
    super(message);
    this.name = "HeaderEditError";
  }
}

type StringKey = typeof HEADER_STRING_KEYS[number];
/** Which option list validates each string key. */
const OPTION_LIST: Record<StringKey, keyof GbaHeaderOptions> = {
  weather: "weather", map_type: "mapType", battle_scene: "battleScene", music: "music", region_map_section: "regionMapSection",
};
/** The camelCase `MapData` fields that mirror four of the header keys (the rest of the app still reads these). */
const LEGACY: Partial<Record<string, "music" | "weather" | "mapType" | "regionMapSection">> = {
  music: "music", weather: "weather", map_type: "mapType", region_map_section: "regionMapSection",
};

const samePath = (a: JsonPath, b: JsonPath): boolean => a.length === b.length && a.every((part, i) => part === b[i]);

/**
 * Stages ONE scalar of the map's `map.json` header as a `jsonEdits` entry `{ path: [key], value }`.
 * Validates everything first, so a throw leaves the session exactly as it was. A key the file does not
 * carry is refused (`KEY_ABSENT`), never added. `session.map` is replaced, never mutated: undo snapshots hold the
 * previous object by reference (and a caller may pass a map the project cached). `isDirty` is NOT set here: the
 * command stack (the route's `snapshotCommand` push) owns it, so there is one dirty rule.
 */
export function setHeaderField(session: EditSession, key: string, value: unknown, options: GbaHeaderOptions): void {
  if (!(HEADER_KEYS as readonly string[]).includes(key)) {
    throw new HeaderEditError("UNKNOWN_KEY", `${key} is not an editable header field. Editable: ${HEADER_KEYS.join(", ")}.`);
  }
  const original = JSON.parse(session.originalMapJson) as Record<string, unknown>;
  if (!Object.hasOwn(original, key)) {
    throw new HeaderEditError("KEY_ABSENT", `${key} is not present in this map's file, so it cannot be set here.`);
  }
  if ((HEADER_BOOLEAN_KEYS as readonly string[]).includes(key)) {
    if (typeof value !== "boolean") throw new HeaderEditError("BAD_VALUE", `${key} must be true or false.`);
  } else {
    if (typeof value !== "string" || value === "") throw new HeaderEditError("BAD_VALUE", `${key} must be a non-empty string.`);
    // A hack constant the file already holds stays selectable ("keeps it unless changed", spec H6).
    if (!isDeepStrictEqual(value, original[key])) {
      const checked = validateConstant(value, options[OPTION_LIST[key as StringKey]]);
      if (!checked.ok) throw new HeaderEditError(checked.code, checked.message, checked.closest);
    }
  }

  const path: JsonPath = [key];
  const matches = (edit: JsonEdit): boolean => samePath(edit.path, path);
  // Always a NEW array: undo snapshots hold the previous one by reference.
  let jsonEdits: JsonEdit[];
  if (isDeepStrictEqual(value, original[key])) {
    jsonEdits = session.jsonEdits.filter(edit => !matches(edit));
  } else if (session.jsonEdits.some(matches)) {
    jsonEdits = session.jsonEdits.map(edit => matches(edit) ? { path, value } : edit);
  } else {
    jsonEdits = [...session.jsonEdits, { path, value }];
  }
  const legacy = LEGACY[key];
  const map: MapData = { ...session.map, header: { ...session.map.header, [key]: value }, ...(legacy ? { [legacy]: value as string } : {}) };
  session.jsonEdits = jsonEdits;
  session.map = map;
}
