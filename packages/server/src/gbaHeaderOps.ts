import { isDeepStrictEqual } from "node:util";
import type { Project } from "@pokemap/core/project";
import { setHeaderField } from "@pokemap/core/edit/header";
import { HEADER_KEYS, type MapHeader } from "@pokemap/core/load/maps";
import type { GbaHeaderOptions } from "@pokemap/core/header/gbaOptions";
import { snapshotOf, type SessionEntry } from "./editSessions.js";
import type { HeaderFamilyOps } from "./headerRoutes.js";

export interface HeaderPayload {
  mapName: string;
  /** The staged header: what the panel shows. */
  header: MapHeader;
  /** The header as the file has it. */
  original: MapHeader;
  /** Keys whose staged value differs from the file's. */
  pending: string[];
  options: GbaHeaderOptions;
}

/**
 * GBA header ops for the shared header routes (Plan 3 row 2b): `setHeaderField` behind the family-neutral
 * `HeaderFamilyOps`. `loadOptions` is injected (the hub's per-handler cache of `loadGbaHeaderOptions`), never read here.
 */
export function createGbaHeaderOps(project: Project, loadOptions: () => GbaHeaderOptions): HeaderFamilyOps<SessionEntry> {
  return {
    snapshot: snapshotOf,
    apply(_name, entry, key, value) {
      setHeaderField(entry.session, key, value, loadOptions());
    },
    read(name, entry): HeaderPayload {
      const header = entry ? entry.session.map.header : project.map(name).header;
      const original = entry ? entry.session.originalMap.header : project.map(name).header;
      const pending = HEADER_KEYS.filter(key => !isDeepStrictEqual(header[key], original[key]));
      return { mapName: name, header, original, pending, options: loadOptions() };
    },
  };
}
