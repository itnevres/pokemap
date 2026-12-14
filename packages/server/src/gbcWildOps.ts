import type { GbcProject } from "@pokemap/core/gbc/project";
import { gbcEncounterSources } from "@pokemap/core/gbc/analyse/atlas";
import { gbcWildNames, loadGbcWildData, wildForMap } from "@pokemap/core/gbc/load/encounters";
import { WildEditError, stageWildRate, stageWildSlot, type WildTableRef } from "@pokemap/core/gbc/edit/wild";
import { FISH_FILE, stageFishGroupChance, stageFishRod, stageFishTimeGroup, thresholdsToProbabilities, type FishRodEdit } from "@pokemap/core/gbc/edit/fish";
import { TREEMON_FILE, TREEMON_MAPS_FILE, stageTreemonList, stageTreemonMap, treemonSharing } from "@pokemap/core/gbc/edit/treemon";
import { CONTEST_FILE, ROAM_FILE, stageContest, stageRoamMap } from "@pokemap/core/gbc/edit/misc";
import { fishGroupUsers, roamJumpTargetCount, swarmGroupUsers, timeGroupRodRows, treemonSetUsers } from "@pokemap/core/gbc/edit/wildSharing";
import type { TimeOfDay } from "@pokemap/core/gbc/write/wildPatch";
import type { TreemonList } from "@pokemap/core/gbc/write/treemonPatch";
import type { GbcFishGroup, GbcFishRodRecord, GbcPercentValue, GbcTreemonRecord, GbcTreemonSet, GbcWildData, GbcWildSlot } from "@pokemap/core/gbc/model/types";
import { errorMessage } from "@pokemap/core/errorMessage";
import { gbcSnapshotOf, type GbcSessionEntry } from "./gbcEditSessions.js";
import { EncounterBadRequest, type EncounterFamilyOps } from "./encounterRoutes.js";
import type {
  GbcEncounterEditorPayload, GbcFishRowPayload, GbcFishingPayload, GbcRatePayload, GbcTreemonRowPayload, GbcTreemonSetPayload,
  GbcWildRowPayload, GbcWildSharingPayload, GbcWildTablePayload, GbcWildTime,
} from "./gbcWildPayload.js";

type Body = Record<string, unknown>;

const OPS = ["slot", "rate", "fishRod", "fishTime", "fishChance", "treemonList", "treemonMap", "roam", "contest"];
const TIMES: readonly TimeOfDay[] = ["morn", "day", "nite"];
const KINDS = ["grass", "water"] as const;
const RODS = ["old", "good", "super"] as const;
const LISTS: readonly TreemonList[] = ["common", "rare"];
const TABLES = ["tree", "rock"] as const;
/** The only files a slot or rate op may name; the file decides kind and swarm, never the body. */
const WILD_TABLE_FILES: ReadonlyMap<string, { kind: "grass" | "water"; swarm: boolean }> = new Map([
  ["data/wild/johto_grass.asm", { kind: "grass", swarm: false }], ["data/wild/kanto_grass.asm", { kind: "grass", swarm: false }],
  ["data/wild/swarm_grass.asm", { kind: "grass", swarm: true }], ["data/wild/johto_water.asm", { kind: "water", swarm: false }],
  ["data/wild/kanto_water.asm", { kind: "water", swarm: false }], ["data/wild/swarm_water.asm", { kind: "water", swarm: true }],
]);

const bad = (message: string): never => { throw new EncounterBadRequest(message); };
const str = (o: Body, key: string): string => typeof o[key] === "string" ? o[key] as string : bad(`${key}: expected a string`);
const num = (o: Body, key: string): number => typeof o[key] === "number" && Number.isFinite(o[key]) ? o[key] as number : bad(`${key}: expected a number`);
const optStr = (o: Body, key: string): string | undefined => o[key] === undefined ? undefined : str(o, key);
const optNum = (o: Body, key: string): number | undefined => o[key] === undefined ? undefined : num(o, key);
const oneOf = <T extends string>(o: Body, key: string, allowed: readonly T[]): T => {
  const value = str(o, key);
  return (allowed as readonly string[]).includes(value) ? value as T : bad(`${key}: expected one of ${allowed.join(", ")}`);
};
const isObj = (value: unknown): value is Body => value !== null && typeof value === "object" && !Array.isArray(value);
const optArr = (o: Body, key: string): unknown[] | undefined => {
  const value = o[key];
  if (value === undefined) return undefined;
  return Array.isArray(value) ? value : bad(`${key}: expected an array`);
};
const numArr = (o: Body, key: string): number[] | undefined => optArr(o, key)?.map((item, i) => typeof item === "number" && Number.isFinite(item) ? item : bad(`${key}[${i}]: expected a number`));
function rowArr<T extends { index: number }>(o: Body, key: string, strs: string[], nums: string[]): T[] | undefined {
  return optArr(o, key)?.map((item, i) => {
    if (!isObj(item)) return bad(`${key}[${i}]: expected an object`);
    const row: Record<string, unknown> = { index: num(item, "index") };
    for (const f of strs) { const v = optStr(item, f); if (v !== undefined) row[f] = v; }
    for (const f of nums) { const v = optNum(item, f); if (v !== undefined) row[f] = v; }
    return row as unknown as T;
  });
}
type LevelRow = { index: number; species?: string; level?: number };
const timeEdit = (o: Body, key: string): { species?: string; level?: number } | undefined => {
  const value = o[key];
  if (value === undefined) return undefined;
  if (!isObj(value)) return bad(`${key}: expected an object`);
  return { species: optStr(value, "species"), level: optNum(value, "level") };
};
const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

const rate = (value: GbcPercentValue): GbcRatePayload => {
  const m = /^(\d+)\s+percent(?:\s*\+\s*\d+)?$/.exec(value.raw.trim());
  return { raw: value.raw, resolved: value.resolved, percent: m ? Number(m[1]) : null };
};
const leadingInt = (value: GbcPercentValue): number | null => { const m = /^\s*(\d+)/.exec(value.raw); return m ? Number(m[1]) : null; };
const wildRows = (slots: readonly GbcWildSlot[], percents: readonly number[]): GbcWildRowPayload[] =>
  slots.map((s, slot) => ({ slot, level: s.level, species: s.species, percent: percents[slot] ?? 0 }));
const treemonRows = (rows: readonly GbcTreemonRecord[]): GbcTreemonRowPayload[] => rows.map((r, index) => ({ index, percent: r.percent, species: r.species, level: r.level }));
const treemonSet = (set: GbcTreemonSet | null): GbcTreemonSetPayload | null => set && ({
  setConst: set.constName, index: set.index, yieldsNothing: set.yieldsNothing,
  common: treemonRows(set.common), rare: set.rare ? treemonRows(set.rare) : null,
});

function fishRows(records: readonly GbcFishRodRecord[]): GbcFishRowPayload[] {
  const thresholds = records.map(r => leadingInt(r.chance));
  const probabilities = thresholds.every((t): t is number => t !== null) ? thresholdsToProbabilities(thresholds) : undefined;
  return records.map((r, index) => ({ index, percent: probabilities?.[index] ?? null, threshold: rate(r.chance),
    ...(r.kind === "species" ? { species: r.species, level: r.level } : { timeGroup: r.timeGroupIndex }) }));
}

/**
 * GBC wild-table ops for the shared encounter routes (Plan 3 row 3c): the `gbc/edit` staging functions
 * behind the family-neutral `EncounterFamilyOps`. Every request body is a trust boundary: fields are
 * type-checked, a slot/rate op's `file` must be one of the six wild table files and its `mapId` THIS
 * map's const, and a tree/rock op always targets this map. `speciesList` is injected, never read here.
 */
export function createGbcWildOps(proj: GbcProject, speciesList: () => readonly string[]): EncounterFamilyOps<GbcSessionEntry> {
  const overridesOf = (entry?: GbcSessionEntry): Map<string, string> | undefined => {
    const edits = entry?.session.constEdits ?? [];
    return edits.length > 0 ? new Map(edits.map(e => [e.path, e.after])) : undefined;
  };
  /** The wild data parsed from the STAGED text; throws when a staged (or disk) wild file does not parse. */
  const stagedWild = (entry?: GbcSessionEntry): GbcWildData => {
    const overrides = overridesOf(entry);
    return overrides ? loadGbcWildData(proj.root, overrides) : proj.wild();
  };
  const wildOrRefuse = (entry: GbcSessionEntry): GbcWildData => {
    try { return stagedWild(entry); }
    catch (error) { throw new WildEditError("WILD_UNSUPPORTED", `the wild-encounter files do not parse, so nothing can be edited: ${errorMessage(error)}`); }
  };
  const names = (entry: GbcSessionEntry) => gbcWildNames(proj.root, overridesOf(entry));

  /** Guards a slot/rate body: file in the six, kind from the file, mapId this map's, a table of that file. */
  function tableRef(name: string, body: Body, wild: GbcWildData): WildTableRef {
    const file = str(body, "file");
    const shape = WILD_TABLE_FILES.get(file);
    if (!shape) throw new WildEditError("WILD_UNSUPPORTED", `${file}: not a wild table file`);
    const kind = oneOf(body, "kind", KINDS);
    if (kind !== shape.kind) throw new WildEditError("WILD_UNSUPPORTED", `${file}: holds ${shape.kind} tables, not ${kind}`);
    const mapId = str(body, "mapId");
    const map = proj.map(name);
    if (mapId !== map.constName) throw new WildEditError("WILD_UNSUPPORTED", `${mapId}: not a table of ${name} (${map.constName})`);
    const tables: readonly { mapConst: string; file: string; swarm: boolean }[] = kind === "grass" ? wild.grass : wild.water;
    if (!tables.some(t => t.file === file && t.mapConst === mapId && t.swarm === shape.swarm)) {
      throw new WildEditError("WILD_UNSUPPORTED", `${file}: no ${kind} table for ${mapId}`);
    }
    return { file, mapId, kind, ...(shape.swarm ? { swarm: true } : {}) };
  }

  return {
    snapshot: gbcSnapshotOf,
    targetFile(body) {
      switch (body.op) {
        case "slot": case "rate": {
          const file = str(body, "file");
          if (!WILD_TABLE_FILES.has(file)) throw new WildEditError("WILD_UNSUPPORTED", `${file}: not a wild table file`);
          return file;
        }
        case "fishRod": case "fishTime": case "fishChance": return FISH_FILE;
        case "treemonList": return TREEMON_FILE;
        case "treemonMap": return TREEMON_MAPS_FILE;
        case "roam": return ROAM_FILE;
        case "contest": return CONTEST_FILE;
        default: throw new EncounterBadRequest(`unknown op ${JSON.stringify(body.op)}; expected one of ${OPS.join(", ")}`);
      }
    },
    apply(name, entry, body) {
      const { session } = entry;
      const wild = wildOrRefuse(entry); // a project whose wild files do not parse is refused as a whole (400), never a 500
      const species = speciesList();
      const ctx = () => { const n = names(entry); return { speciesList: species, groupNames: n.fishGroupNames, setNames: n.treemonSetNames }; };
      switch (body.op) {
        case "slot": {
          const table = tableRef(name, body, wild);
          const time = body.time === undefined ? undefined : oneOf(body, "time", TIMES);
          stageWildSlot(proj.root, session, table, defined({ time, slot: num(body, "slot"), level: optNum(body, "level"), species: optStr(body, "species") }), species);
          return;
        }
        case "rate": {
          const table = tableRef(name, body, wild);
          const time = body.time === undefined ? undefined : oneOf(body, "time", TIMES);
          stageWildRate(proj.root, session, table, defined({ time, percent: num(body, "percent") }));
          return;
        }
        case "fishRod": {
          const edit: FishRodEdit = defined({ probabilities: numArr(body, "probabilities"), slots: rowArr<LevelRow>(body, "slots", ["species"], ["level"]) });
          stageFishRod(proj.root, session, { groupIndex: num(body, "groupIndex"), rod: oneOf(body, "rod", RODS) }, edit, ctx());
          return;
        }
        case "fishTime":
          stageFishTimeGroup(proj.root, session, num(body, "index"), defined({ day: timeEdit(body, "day"), nite: timeEdit(body, "nite") }), ctx());
          return;
        case "fishChance":
          stageFishGroupChance(proj.root, session, num(body, "groupIndex"), num(body, "percent"), ctx());
          return;
        case "treemonList":
          stageTreemonList(proj.root, session, { setIndex: num(body, "setIndex"), list: oneOf(body, "list", LISTS) },
            defined({ percents: numArr(body, "percents"), rows: rowArr<LevelRow>(body, "rows", ["species"], ["level"]) }), ctx());
          return;
        case "treemonMap": // the map is ALWAYS this one; a body `mapId` is ignored
          stageTreemonMap(proj.root, session, { table: oneOf(body, "table", TABLES), mapId: proj.map(name).constName }, str(body, "setConst"), ctx());
          return;
        case "roam":
          stageRoamMap(proj.root, session, { startMap: str(body, "startMap"), jumpIndex: num(body, "jumpIndex") }, str(body, "mapId"), { mapConsts: proj.maps.map(m => m.constName) });
          return;
        case "contest":
          stageContest(proj.root, session, defined({ percents: numArr(body, "percents"), rows: rowArr<{ index: number; species?: string; minLevel?: number; maxLevel?: number }>(body, "rows", ["species"], ["minLevel", "maxLevel"]) }), { speciesList: species });
          return;
        default: throw new EncounterBadRequest(`unknown op ${JSON.stringify(body.op)}; expected one of ${OPS.join(", ")}`);
      }
    },
    read(name, entry): GbcEncounterEditorPayload {
      const map = proj.map(name);
      const pending = (entry?.session.constEdits ?? []).filter(e => e.path.startsWith("data/wild/") && e.before !== e.after).map(e => e.path).sort();
      const empty = (defects: GbcEncounterEditorPayload["defects"]): GbcEncounterEditorPayload => ({
        mapName: name, mapConst: map.constName, pending, unavailable: true, tables: [], sources: [], fishing: null, swarmFishing: null,
        treemon: { tree: null, rock: null }, roam: { rows: [] }, contest: { rows: [] },
        sharing: { fishGroup: null, swarmFishGroup: null, treemonSets: [], timeGroups: [], roam: [] }, speciesList: speciesList(), defects,
      });
      let staged: GbcWildData, w: ReturnType<typeof wildForMap>;
      try { staged = stagedWild(entry); w = wildForMap(staged, map); }
      catch (error) {
        const message = errorMessage(error);
        return empty([{ file: /data\/wild\/[\w.]+/.exec(message)?.[0] ?? "data/wild", message: `the wild-encounter files do not parse: ${message}`, kind: "build",
          fix: "Repair the wild data file named in the message so every table has the shape the project reader expects." }]);
      }
      const tables: GbcWildTablePayload[] = [];
      for (const g of [w.grass.base, w.grass.swarm]) if (g) tables.push({ kind: "grass", file: g.file, mapId: g.mapConst, swarm: g.swarm,
        rates: Object.fromEntries(TIMES.map(t => [t, rate(g.rates[t])])) as Record<GbcWildTime, GbcRatePayload>,
        rows: Object.fromEntries(TIMES.map(t => [t, wildRows(g.slots[t], staged.probabilities.grass)])) as Record<GbcWildTime, GbcWildRowPayload[]> });
      for (const wt of [w.water.base, w.water.swarm]) if (wt) tables.push({ kind: "water", file: wt.file, mapId: wt.mapConst, swarm: wt.swarm,
        rate: rate(wt.rate), rows: wildRows(wt.slots, staged.probabilities.water) });

      const usedTimeGroups = new Set<number>();
      /** One fishing group as the payload shows it; the time groups its rods read are added to `usedTimeGroups`. */
      const fishingOf = (group: GbcFishGroup | null): GbcFishingPayload | null => {
        if (!group) return null;
        const own = new Set<number>();
        const rods = ([["old", group.oldRod], ["good", group.goodRod], ["super", group.superRod]] as const).map(([rod, records]) => {
          for (const r of records) if (r.kind === "timeGroup") own.add(r.timeGroupIndex);
          return { rod, rows: fishRows(records) };
        });
        for (const index of own) usedTimeGroups.add(index);
        return { groupName: group.constName, groupIndex: group.index, chance: rate(group.biteChance), rods,
          timeGroups: staged.timeFishGroups.filter(t => own.has(t.index)).map(t => ({
            index: t.index, day: { species: t.day.species, level: t.day.level }, nite: { species: t.nite.species, level: t.nite.level } })) };
      };
      const group = w.fishing.group, swarmGroup = w.fishing.swarmVariant;
      const fishing = fishingOf(group);
      const swarmFishing = fishingOf(swarmGroup);

      // Sharing (E9): who else a shared edit reaches. Counts include this map.
      const noSession = { constEdits: entry?.session.constEdits ?? [], isDirty: false };
      const setNames = gbcWildNames(proj.root, overridesOf(entry)).treemonSetNames;
      const treemonSets: GbcWildSharingPayload["treemonSets"] = [];
      for (const set of [w.headbutt.set, w.rock]) {
        if (!set || treemonSets.some(t => t.setConst === set.constName)) continue;
        let sharesDataWith: string[] = [];
        try { sharesDataWith = treemonSharing(proj.root, noSession, set.index).map(i => setNames[i] ?? `index ${i}`); } catch { /* unreadable: no sharing info */ }
        treemonSets.push({ setConst: set.constName, ...treemonSetUsers(staged, set.constName), sharesDataWith });
      }
      const sharing: GbcWildSharingPayload = {
        fishGroup: group ? { name: group.constName, usedBy: fishGroupUsers(proj.maps, group.constName) } : null,
        swarmFishGroup: swarmGroup ? { name: swarmGroup.constName, usedBy: swarmGroupUsers(proj.maps, swarmGroup.constName) } : null,
        treemonSets,
        timeGroups: [...usedTimeGroups].sort((a, b) => a - b).map(index => ({ index, rodRows: timeGroupRodRows(staged, index) })),
        roam: staged.roamMaps.map(r => ({ startMap: r.startMap, targetOf: roamJumpTargetCount(staged, r.startMap) })),
      };

      const view: GbcProject = { ...proj, wild: () => staged };
      return {
        mapName: name, mapConst: map.constName, pending, unavailable: false, tables, sources: gbcEncounterSources(view, name),
        fishing, swarmFishing, treemon: { tree: treemonSet(w.headbutt.set), rock: treemonSet(w.rock) },
        roam: { rows: staged.roamMaps.map((r, index) => ({ index, startMap: r.startMap, jumps: [...r.jumps] })) },
        contest: { rows: staged.contestMons.map(c => ({ index: c.index, percent: c.percent, species: c.species, minLevel: c.minLevel, maxLevel: c.maxLevel })) },
        sharing, speciesList: speciesList(), defects: staged.defects,
      };
    },
  };
}
