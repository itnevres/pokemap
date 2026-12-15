import type { GbcEncounterEditorPayload, GbcRatePayload, GbcWildRowPayload, GbcWildTablePayload, GbcWildTime } from "@pokemap/server/src/encounterPayload.js";
import type { EncounterBody, EncounterEditModel, EncounterFields, EncounterRate, EncounterTable, EncounterVariant, SlotField } from "../shared/encounterModel.js";
import { isRecord } from "../shared/encounterModel.js";

const TIMES: readonly GbcWildTime[] = ["morn", "day", "nite"];
export const GBC_TIME_LABEL: Record<GbcWildTime, string> = { morn: "Morning", day: "Day", nite: "Night" };

/** Grass, water and swarm grass only (row 3e); fishing, headbutt, roam and contest belong to row 3i and are not shown here. */
const tableLabel = (t: GbcWildTablePayload): string => `${t.swarm ? "Swarm " : ""}${t.kind === "grass" ? "grass" : "water"}`;

function rateOf(table: GbcWildTablePayload, rate: GbcRatePayload, time: GbcWildTime | undefined): EncounterRate {
  return {
    label: "Encounter rate (percent, 0 to 100)", value: rate.percent, min: 0, max: 100,
    // A spelling other than `N percent` is shown as read-only source text: the server refuses to write it.
    ...(rate.percent === null ? { rawText: rate.raw } : {}),
    body: percent => ({ op: "rate", file: table.file, mapId: table.mapId, kind: table.kind, ...(time ? { time } : {}), percent }),
  };
}

function rowsOf(rows: GbcWildRowPayload[]): EncounterTable["rows"] {
  return rows.map(r => ({ slot: r.slot, species: r.species, min: r.level, max: null, percent: r.percent, unreachable: false }));
}

function tablesOf(table: GbcWildTablePayload): EncounterTable[] {
  const slotBody = (time: GbcWildTime | undefined) => (slot: number, field: SlotField, value: string | number): EncounterBody => ({
    op: "slot", file: table.file, mapId: table.mapId, kind: table.kind, ...(time ? { time } : {}), slot,
    ...(field === "species" ? { species: value } : { level: value }),
  });
  const label = tableLabel(table);
  if (table.kind === "water") {
    return [{ id: `${table.file}`, label, rate: rateOf(table, table.rate, undefined), rows: rowsOf(table.rows), groups: [], weightless: false, slotBody: slotBody(undefined) }];
  }
  // Three tabs of one block, never merged (E5).
  return TIMES.map(time => ({
    id: `${table.file}:${time}`, label, tab: { id: time, label: GBC_TIME_LABEL[time] },
    rate: rateOf(table, table.rates[time], time), rows: rowsOf(table.rows[time]), groups: [], weightless: false, slotBody: slotBody(time),
  }));
}

export const gbcEncounterFields: EncounterFields = {
  parse(raw: unknown): EncounterEditModel {
    if (!isRecord(raw) || !Array.isArray(raw.tables) || !Array.isArray(raw.speciesList) || !Array.isArray(raw.pending)) throw new Error("The encounters reply has an unexpected shape.");
    const payload = raw as unknown as GbcEncounterEditorPayload;
    const variants: EncounterVariant[] = payload.tables.map(t => ({ id: `${t.file}:${t.mapId}`, label: tableLabel(t), tables: tablesOf(t), addable: [] }));
    return {
      mapName: payload.mapName, variants, speciesList: payload.speciesList, pending: payload.pending.length > 0,
      unavailable: payload.unavailable, defects: payload.defects.map(d => `${d.file}: ${d.message}`),
    };
  },
};
