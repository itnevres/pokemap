import type { GbcHeader, GbcHeaderKey } from "@pokemap/core/gbc/edit/header";
import type { GbcHeaderOptions } from "@pokemap/core/header/gbcOptions";
import { isRecord } from "../shared/encounterModel.js";
import { isChanged, type HeaderBody, type HeaderFields, type HeaderFieldSpec, type HeaderPayloadOf } from "../shared/headerModel.js";

/** The six keys, in the server's order. Type-only imports from core: its value exports pull in node modules the browser cannot load. */
const KEYS: readonly GbcHeaderKey[] = ["environment", "landmark", "music", "phoneFlag", "palette", "fishingGroup"];

/**
 * GBC: the six `maps.asm` header fields (environment, landmark, music, phone flag, palette, fishing group). The
 * tileset is not here (it belongs to row 8f). Every value is a constant or source text sent back as typed; the
 * current value stays selectable even when it is a compound expression the option list does not hold.
 */
export const gbcHeaderFields: HeaderFields = {
  parse(raw) {
    if (!isRecord(raw) || typeof raw.mapName !== "string" || !isRecord(raw.header) || !isRecord(raw.original) || !isRecord(raw.options)) {
      throw new Error("The header payload has the wrong shape.");
    }
    const payload = raw as unknown as HeaderPayloadOf<GbcHeader, GbcHeaderOptions>;
    const pending = Array.isArray(payload.pending) ? payload.pending.filter((k): k is string => typeof k === "string") : [];
    const fields: HeaderFieldSpec[] = [];
    for (const key of KEYS) {
      const value = payload.header[key];
      if (typeof value !== "string") continue;
      const original = typeof payload.original[key] === "string" ? payload.original[key] : value;
      const listed: unknown = payload.options[key];
      fields.push({
        key, label: key, value, original,
        options: Array.isArray(listed) ? listed.filter((o): o is string => typeof o === "string") : [],
        changed: isChanged(key, value, original, pending),
      });
    }
    return { mapName: payload.mapName, fields };
  },
  body(key, value): HeaderBody {
    return { key, value };
  },
};
