import type { EncounterMethodPayload, EncountersPayload, EncounterVariantPayload } from "@pokemap/server/src/encounterPayload.js";
import type { AddableMethod, EncounterEditModel, EncounterFields, EncounterRowGroup, EncounterTable, EncounterVariant, SlotField } from "../shared/encounterModel.js";
import { isRecord } from "../shared/encounterModel.js";

type Method = keyof EncounterVariantPayload["methods"];

export const GBA_METHOD_LABEL: Record<Method, string> = {
  land_mons: "Land (grass)", water_mons: "Surf", rock_smash_mons: "Rock smash", fishing_mons: "Fishing",
};
const ROD_LABEL = { old: "Old Rod", good: "Good Rod", super: "Super Rod" } as const;

/** The wire `field` names are snake_case (`min_level`); the model's are neutral. */
const WIRE_FIELD: Record<SlotField, "species" | "min_level" | "max_level"> = { species: "species", min: "min_level", max: "max_level", level: "min_level" };

function tableOf(variant: EncounterVariantPayload, method: Method, payload: EncounterMethodPayload): EncounterTable {
  const weightless = payload.weights.length === 0;
  const groups: EncounterRowGroup[] = (payload.rods ?? []).map(r => ({ label: ROD_LABEL[r.rod], from: r.from, count: r.count }));
  return {
    id: method,
    label: GBA_METHOD_LABEL[method],
    rate: {
      label: "Encounter rate (0 to 255)", value: payload.encounterRate, min: 0, max: 255,
      body: value => ({ op: "rate", baseLabel: variant.baseLabel, method, value }),
    },
    // Group without weights: percent column blank and no "unreachable" mark (every slot would carry it); only slots beyond a weight list do.
    weightless,
    groups,
    rows: payload.slots.map((slot, index) => ({
      slot: index, species: slot.species, min: slot.minLevel, max: slot.maxLevel,
      percent: weightless ? null : slot.percent,
      ...(slot.rod && !weightless ? { percentOf: `of ${ROD_LABEL[slot.rod]}` } : {}),
      unreachable: !weightless && slot.unreachable,
    })),
    slotBody: (slot, field, value) => ({ op: "slot", baseLabel: variant.baseLabel, method, slot, field: WIRE_FIELD[field], value }),
  };
}

function variantOf(variant: EncounterVariantPayload): EncounterVariant {
  const methods = Object.entries(variant.methods) as [Method, EncounterMethodPayload][];
  const addable: AddableMethod[] = variant.addable.map(method => ({
    id: method, label: GBA_METHOD_LABEL[method],
    body: (rate, species, level) => ({ op: "addMethod", baseLabel: variant.baseLabel, method, rate, species, level }),
  }));
  return { id: variant.baseLabel, label: variant.baseLabel, tables: methods.map(([method, payload]) => tableOf(variant, method, payload)), addable };
}

export const gbaEncounterFields: EncounterFields = {
  parse(raw: unknown): EncounterEditModel {
    if (!isRecord(raw) || !Array.isArray(raw.variants) || !Array.isArray(raw.speciesList)) throw new Error("The encounters reply has an unexpected shape.");
    const payload = raw as unknown as EncountersPayload;
    return {
      mapName: payload.mapName, variants: payload.variants.map(variantOf), speciesList: payload.speciesList,
      pending: payload.pending, unavailable: false, defects: [],
    };
  },
};
