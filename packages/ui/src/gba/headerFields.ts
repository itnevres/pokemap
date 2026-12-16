import type { GbaHeaderOptions } from "@pokemap/core/header/gbaOptions";
import type { HeaderKey, MapHeader } from "@pokemap/core/load/maps";
import { isRecord } from "../shared/encounterModel.js";
import { isChanged, type HeaderBody, type HeaderFields, type HeaderFieldSpec, type HeaderPayloadOf } from "../shared/headerModel.js";

/** The option list behind each string key (the wire keys are snake_case, the option lists camelCase). */
const OPTION_LIST: Record<string, keyof GbaHeaderOptions> = {
  music: "music", weather: "weather", map_type: "mapType", region_map_section: "regionMapSection", battle_scene: "battleScene",
};
/** The ten keys, in the server's order. Type-only imports from core: its value exports pull in node modules the browser cannot load. */
const KEYS: readonly HeaderKey[] = ["music", "weather", "map_type", "region_map_section", "battle_scene",
  "requires_flash", "allow_cycling", "allow_escaping", "allow_running", "show_map_name"];
const BOOLEAN_KEYS: readonly HeaderKey[] = ["requires_flash", "allow_cycling", "allow_escaping", "allow_running", "show_map_name"];
const isBooleanKey = (key: string): boolean => (BOOLEAN_KEYS as readonly string[]).includes(key);
const BOOLEAN_OPTIONS = ["true", "false"];

const text = (value: unknown): string => (typeof value === "boolean" ? String(value) : typeof value === "string" ? value : "");

/**
 * GBA: the ten `map.json` header scalars (five constants, five booleans), in the server's key order. A key the
 * map's file does not carry is absent from the payload (the server would refuse it `KEY_ABSENT`), so it shows no field.
 */
export const gbaHeaderFields: HeaderFields = {
  parse(raw) {
    if (!isRecord(raw) || typeof raw.mapName !== "string" || !isRecord(raw.header) || !isRecord(raw.original) || !isRecord(raw.options)) {
      throw new Error("The header payload has the wrong shape.");
    }
    const payload = raw as unknown as HeaderPayloadOf<MapHeader, GbaHeaderOptions>;
    const pending = Array.isArray(payload.pending) ? payload.pending.filter((k): k is string => typeof k === "string") : [];
    const fields: HeaderFieldSpec[] = [];
    for (const key of KEYS) {
      const staged = payload.header[key];
      if (staged === undefined) continue;
      const value = text(staged);
      const original = text(payload.original[key]) || value;
      const list = OPTION_LIST[key];
      const listed = list ? payload.options[list] : undefined;
      fields.push({
        key, label: key, value, original,
        options: isBooleanKey(key) ? BOOLEAN_OPTIONS : Array.isArray(listed) ? listed.filter((o): o is string => typeof o === "string") : [],
        changed: isChanged(key, value, original, pending),
      });
    }
    return { mapName: payload.mapName, fields };
  },
  body(key, value): HeaderBody {
    return { key, value: isBooleanKey(key) ? value === "true" : value };
  },
};
