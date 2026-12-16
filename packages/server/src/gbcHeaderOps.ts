import type { GbcProject } from "@pokemap/core/gbc/project";
import {
  GBC_HEADER_KEYS, GBC_MAPS_ASM, gbcHeaderOf, readGbcHeader, setGbcHeaderField, stagedMapsAsm, type GbcHeader,
} from "@pokemap/core/gbc/edit/header";
import type { GbcHeaderOptions } from "@pokemap/core/header/gbcOptions";
import { gbcSnapshotOf, type GbcSessionEntry } from "./gbcEditSessions.js";
import type { HeaderFamilyOps } from "./headerRoutes.js";

/** The GBC header payload: the same shape as GBA's `HeaderPayload` (row 2d reads both), with the six `maps.asm` fields. */
export interface GbcHeaderPayload {
  mapName: string;
  /** The staged header: what the panel shows. */
  header: GbcHeader;
  /** The header as the file has it. */
  original: GbcHeader;
  /** Keys whose staged value differs from the file's. */
  pending: string[];
  options: GbcHeaderOptions;
}

/**
 * GBC header ops for the shared header routes (Plan 3 row 2c): `setGbcHeaderField` behind the family-neutral
 * `HeaderFamilyOps`. Every key stages into the shared `data/maps/maps.asm`, so `targetFile` names it and the
 * route enforces one owner per file. `loadOptions` is injected (the hub's cache of `loadGbcHeaderOptions`).
 */
export function createGbcHeaderOps(proj: GbcProject, loadOptions: () => GbcHeaderOptions): HeaderFamilyOps<GbcSessionEntry> {
  return {
    snapshot: gbcSnapshotOf,
    targetFile: key => ((GBC_HEADER_KEYS as readonly string[]).includes(key) ? GBC_MAPS_ASM : undefined),
    apply(_name, entry, key, value) {
      setGbcHeaderField(proj.root, entry.session, key, value, loadOptions());
    },
    read(name, entry): GbcHeaderPayload {
      const saved = gbcHeaderOf(proj.map(name));
      const staged = entry ? stagedMapsAsm(entry.session) : undefined;
      const header = (staged && readGbcHeader(staged.after, name)) ?? saved;
      const original = (staged && readGbcHeader(staged.before, name)) ?? saved;
      const pending = GBC_HEADER_KEYS.filter(key => header[key] !== original[key]);
      return { mapName: name, header, original, pending, options: loadOptions() };
    },
  };
}
