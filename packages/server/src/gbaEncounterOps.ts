import { relative } from "node:path";
import type { Project } from "@pokemap/core/project";
import { FISHING_RODS, speciesChances, type Encounters, type EncounterGroup, type Method } from "@pokemap/core/load/encounters";
import { EncounterEditError, addEncounterMethod, setEncounterRate, setEncounterSlot, stagedEncounters, type EncounterField } from "@pokemap/core/edit/encounters";
import { snapshotOf, type SessionEntry } from "./editSessions.js";
import { EncounterBadRequest, type EncounterFamilyOps } from "./encounterRoutes.js";
import type { EncounterMethodPayload, EncounterSlotPayload, EncounterVariantPayload, EncountersPayload } from "./encounterPayload.js";

const METHODS: readonly Method[] = ["land_mons", "water_mons", "rock_smash_mons", "fishing_mons"];
const FIELDS: readonly EncounterField[] = ["species", "min_level", "max_level"];
const OPS = ["slot", "rate", "addMethod"];

const str = (body: Record<string, unknown>, key: string): string => {
  const value = body[key];
  if (typeof value !== "string") throw new EncounterBadRequest(`${key}: expected a string`);
  return value;
};
const num = (body: Record<string, unknown>, key: string): number => {
  const value = body[key];
  if (typeof value !== "number" || !Number.isFinite(value)) throw new EncounterBadRequest(`${key}: expected a number`);
  return value;
};
const method = (body: Record<string, unknown>): Method => {
  const value = str(body, "method");
  if (!METHODS.includes(value as Method)) throw new EncounterBadRequest(`method: expected one of ${METHODS.join(", ")}`);
  return value as Method;
};

function methodPayload(enc: Encounters, group: EncounterGroup, mapId: string, index: number, kind: Method): EncounterMethodPayload {
  const table = group.entries.filter(e => e.map === mapId)[index]!.methods[kind]!;
  const weights = group.fields.get(kind) ?? [];
  const slots: EncounterSlotPayload[] = table.mons.map((mon, slot) => {
    const weight = weights[slot];
    const rod = kind === "fishing_mons" ? FISHING_RODS.find(r => slot >= r.from && slot < r.from + r.count)?.rod : undefined;
    return { species: mon.species, minLevel: mon.minLevel, maxLevel: mon.maxLevel,
      percent: weight ?? null, unreachable: weight === undefined, ...(rod ? { rod } : {}) };
  });
  const payload: EncounterMethodPayload = { encounterRate: table.encounterRate, weights, slots, chances: [] };
  if (kind === "fishing_mons") {
    payload.rods = FISHING_RODS.map(({ rod, from, count }) => ({ rod, from, count,
      chances: speciesChances(enc, mapId, kind, { entry: index, rod }, group.label) ?? [] }));
  } else {
    payload.chances = speciesChances(enc, mapId, kind, { entry: index }, group.label) ?? [];
  }
  return payload;
}

/**
 * GBA wild-table ops for the shared encounter routes (Plan 3 row 3c): the staging functions of
 * `core/edit/encounters.ts` behind the family-neutral `EncounterFamilyOps`. `speciesList` is
 * injected (the hub's cached `allSpecies`), never read here.
 */
export function createGbaEncounterOps(project: Project, speciesList: () => readonly string[]): EncounterFamilyOps<SessionEntry> {
  const file = relative(project.paths.root, project.paths.wildEncountersJson).replace(/\\/g, "/");
  return {
    // An empty `encounterEdits` (a slot set to its on-disk value) is the same state as none: normalise it, or the
    // route would see "no change" as a change and push an undo step / mark a fresh session dirty.
    snapshot(session) {
      const snap = snapshotOf(session);
      const staged = snap.encounterEdits;
      if (staged && staged.edits.length === 0 && staged.inserts.length === 0) snap.encounterEdits = undefined;
      return snap;
    },
    targetFile(body) {
      if (!OPS.includes(body.op as string)) throw new EncounterBadRequest(`unknown op ${JSON.stringify(body.op)}; expected one of ${OPS.join(", ")}`);
      return file;
    },
    apply(name, entry, body) {
      const baseLabel = str(body, "baseLabel");
      // The label must name a table of THIS map (the URL's): another map's table is edited from that map's own view.
      const mapId = project.map(name).id;
      const holders = [...project.encounters().groups.values()].flatMap(group => group.entries).filter(e => e.baseLabel === baseLabel);
      if (holders.length > 0 && !holders.some(e => e.map === mapId)) {
        throw new EncounterEditError("VARIANT_NOT_FOUND", `Encounter variant ${baseLabel} does not belong to map ${name}.`);
      }
      if (body.op === "slot") {
        const field = str(body, "field") as EncounterField;
        if (!FIELDS.includes(field)) throw new EncounterBadRequest(`field: expected one of ${FIELDS.join(", ")}`);
        const value = field === "species" ? str(body, "value") : num(body, "value");
        setEncounterSlot(project, entry.session, { baseLabel, method: method(body), slot: num(body, "slot"), field, value }, speciesList());
      } else if (body.op === "rate") {
        setEncounterRate(project, entry.session, { baseLabel, method: method(body), value: num(body, "value") });
      } else if (body.op === "addMethod") {
        addEncounterMethod(project, entry.session, { baseLabel, method: method(body), rate: num(body, "rate"), species: str(body, "species"), level: num(body, "level") }, speciesList());
      } else throw new EncounterBadRequest(`unknown op ${JSON.stringify(body.op)}`);
      // Core's `publish` installs an empty staging when a slot is set back to the disk value. Holding nothing means
      // holding no baseline either: drop it, or a later edit would stage on this session's stale `originalJson`.
      const staged = entry.session.encounterEdits;
      if (staged && staged.edits.length === 0 && staged.inserts.length === 0) entry.session.encounterEdits = undefined;
    },
    read(name, entry): EncountersPayload {
      const staged = entry ? stagedEncounters(entry.session) : undefined;
      const enc = staged ?? project.encounters();
      const mapId = project.map(name).id;
      const variants: EncounterVariantPayload[] = [];
      for (const group of enc.groups.values()) {
        group.entries.filter(e => e.map === mapId).forEach((variant, index) => {
          const methods: EncounterVariantPayload["methods"] = {};
          for (const kind of METHODS) if (variant.methods[kind]) methods[kind] = methodPayload(enc, group, mapId, index, kind);
          variants.push({ baseLabel: variant.baseLabel, group: group.label, methods,
            addable: METHODS.filter(kind => group.fields.has(kind) && !variant.methods[kind]) });
        });
      }
      return { mapName: name, mapId, variants, speciesList: speciesList(), pending: staged !== undefined, defects: [] };
    },
  };
}
