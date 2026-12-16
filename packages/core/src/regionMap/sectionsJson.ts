import type { IdKey, JsonValue, RegionMapFinding, SectionEntry, SectionList } from "./types.js";

type JsonObject = { [k: string]: JsonValue };

const isObject = (v: JsonValue | undefined): v is JsonObject => typeof v === "object" && v !== null && !Array.isArray(v);
const hasStringId = (v: JsonValue): boolean =>
  isObject(v) && (typeof v["map_section"] === "string" || typeof v["id"] === "string");

function entryOf(obj: JsonObject, index: number): SectionEntry {
  const hasMs = typeof obj["map_section"] === "string";
  const hasId = typeof obj["id"] === "string";
  const idKey: IdKey | null = hasMs === hasId ? null : hasMs ? "map_section" : "id";
  const entry: SectionEntry = { index, idKey, id: null, name: null, x: null, y: null, width: null, height: null, extra: [] };
  for (const [key, value] of Object.entries(obj)) {
    if (key === idKey && typeof value === "string") entry.id = value;
    else if (key === "name" && typeof value === "string") entry.name = value;
    else if ((key === "x" || key === "y" || key === "width" || key === "height") && typeof value === "number" && Number.isFinite(value)) {
      entry[key] = value;
    } else entry.extra.push([key, value]);
  }
  return entry;
}

/** An entry with both id keys as strings keeps both in extra (neither is lifted). */
const carriesBoth = (e: SectionEntry): boolean =>
  e.idKey === null
  && e.extra.some(([k, v]) => k === "map_section" && typeof v === "string")
  && e.extra.some(([k, v]) => k === "id" && typeof v === "string");

function listOf(jsonKey: string, items: JsonValue[], path: string, findings: RegionMapFinding[]): SectionList {
  const entries: SectionEntry[] = [];
  items.forEach((item, index) => { if (isObject(item)) entries.push(entryOf(item, index)); });

  let ms = 0, id = 0, both = 0;
  for (const e of entries) {
    if (e.idKey === "map_section") ms++;
    else if (e.idKey === "id") id++;
    else if (carriesBoth(e)) both++;
  }
  const mixed = both > 0 || (ms > 0 && id > 0);
  if (mixed) {
    findings.push({
      severity: "defect", code: "KEY_MIXED", path,
      message: `"${jsonKey}" mixes id keys: ${ms} entries use "map_section", ${id} use "id", ${both} carry both.`,
      fix: `Use one id key ("map_section" or "id") in every entry of "${jsonKey}" in ${path}.`,
    });
  }
  for (const e of entries) {
    if (e.idKey !== null || carriesBoth(e)) continue;
    findings.push({
      severity: "finding", code: "ENTRY_NO_ID", path, fix: null,
      message: `Entry ${e.index} of "${jsonKey}" has no string "map_section" or "id".`,
    });
  }
  const idKey: IdKey | null = mixed ? null : ms > 0 ? "map_section" : id > 0 ? "id" : null;
  return { jsonKey, idKey, templateKey: null, entries };
}

/** Parses a region_map_sections*.json text into its section lists and the other top-level properties. */
export function parseSectionsJson(
  text: string, path: string,
): { lists: SectionList[]; meta: Array<[string, JsonValue]>; findings: RegionMapFinding[] } {
  let root: JsonValue;
  try {
    root = JSON.parse(text.replace(/^\uFEFF/, "")) as JsonValue;
  } catch (err) {
    return {
      lists: [], meta: [],
      findings: [{
        severity: "defect", code: "JSON_UNREADABLE", path,
        message: `${path} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
        fix: `Fix the JSON syntax of ${path}.`,
      }],
    };
  }
  if (!isObject(root)) {
    return {
      lists: [], meta: [],
      findings: [{ severity: "finding", code: "JSON_SHAPE", path, fix: null, message: `The top level of ${path} is not a JSON object.` }],
    };
  }

  const lists: SectionList[] = [];
  const meta: Array<[string, JsonValue]> = [];
  const findings: RegionMapFinding[] = [];
  for (const [key, value] of Object.entries(root)) {
    if (Array.isArray(value) && value.some(hasStringId)) lists.push(listOf(key, value, path, findings));
    else meta.push([key, value]);
  }
  if (lists.length === 0) {
    findings.push({
      severity: "finding", code: "JSON_SHAPE", path, fix: null,
      message: `${path} has no list of objects with a string "map_section" or "id".`,
    });
  }
  return { lists, meta, findings };
}
