import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { codeLines, matchCall, parseNum, stripComment } from "./asm.js";
import { constCounter } from "./constCounter.js";
import type {
  FileSource, FindingCode, Liveness, RegionMapFinding, RegionMapItem, RegionMapModel,
} from "../../regionMap/types.js";

const LANDMARKS = "data/maps/landmarks.asm";
const CONSTANTS = "constants/landmark_constants.asm";
const FLYPOINTS = "data/maps/flypoints.asm";
const MAP_DATA = "constants/map_data_constants.asm";
const FILES: [string, FileSource["kind"]][] = [
  [LANDMARKS, "landmarks"], [CONSTANTS, "landmark-constants"], [FLYPOINTS, "flypoints"], [MAP_DATA, "flypoint-constants"],
];

type Region = "Johto" | "Kanto";
type Report = (severity: RegionMapFinding["severity"], code: FindingCode, path: string, message: string, fix: string) => void;

const lines = (text: string): string[] => text.split(/\r?\n/);
const tryRead = (path: string): Buffer | null => {
  try { return readFileSync(path); } catch { return null; }
};

/** Every `INCLUDE "..."` path in the root and `engine/` .asm files; null when there are none to scan. */
function includedPaths(root: string): Set<string> | null {
  const names: string[] = [];
  for (const [dir, recursive] of [["", false], ["engine", true]] as const) {
    try {
      for (const name of readdirSync(join(root, dir), { recursive, encoding: "utf8" })) {
        if (name.endsWith(".asm")) names.push(join(dir, name));
      }
    } catch { /* no such directory */ }
  }
  if (names.length === 0) return null;
  const out = new Set<string>();
  for (const name of names) {
    const text = tryRead(join(root, name))?.toString("utf8") ?? "";
    for (const m of text.matchAll(/^[ \t]*INCLUDE[ \t]+"([^"]+)"/gm)) out.add(m[1]!);
  }
  return out;
}

/** The value `DEF <name> EQU const_value` takes, counted from the `const_def` above it; null when it cannot be resolved. */
function constValueAt(text: string, name: string): number | null {
  const all = lines(text);
  const at = all.findIndex(l => new RegExp(`^\\s*DEF\\s+${name}\\s+EQU\\s+const_value\\s*$`).test(stripComment(l)));
  if (at === -1) return null;
  const from = all.slice(0, at).findLastIndex(l => /^\s*const_def\b/.test(l));
  try {
    return constCounter([...all.slice(Math.max(from, 0), at), "const AT_DEF"].join("\n")).at(-1)!.value;
  } catch {
    return null;
  }
}

/** The region of the last `; Johto` or `; Kanto` comment above each line (0-based). */
function commentRegions(text: string): (Region | null)[] {
  let region: Region | null = null;
  return lines(text).map(l => {
    const m = /^\s*;\s*(johto|kanto)\b/i.exec(l);
    if (m) region = m[1]!.toLowerCase() === "johto" ? "Johto" : "Kanto";
    return region;
  });
}

/** `<Label>: db "<name>"` lines, with `<BSP>` as a space and the `@` end mark removed. */
function nameTexts(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const l of codeLines(text)) {
    const m = /^([A-Za-z_]\w*)::?\s*db\s+"([^"]*)"/.exec(l.text);
    if (m) out.set(m[1]!, m[2]!.replaceAll("<BSP>", " ").replace(/@$/, ""));
  }
  return out;
}

/** `matchCall` that reports a blank argument (which it throws on) as null args instead of no match. */
function callArgs(line: string, keyword: string): string[] | null | undefined {
  try { return matchCall(line, keyword) ?? undefined; } catch { return null; }
}

interface Row { x: number; y: number; nameLabel: string; line: number }

/** One entry per `landmark` line, in file order; null for one that cannot be read, so later rows keep their position. */
function landmarkRows(text: string, report: Report): (Row | null)[] {
  const rows: (Row | null)[] = [];
  for (const l of codeLines(text)) {
    const args = callArgs(l.text, "landmark");
    if (args === undefined) continue;
    const line = l.lineIndex + 1;
    try {
      if (args?.length !== 3) throw new Error("not three arguments");
      rows.push({ x: parseNum(args[0]!), y: parseNum(args[1]!), nameLabel: args[2]!, line });
    } catch {
      rows.push(null);
      report("defect", "UNSUPPORTED_SHAPE", LANDMARKS, `${LANDMARKS}:${line} is not "landmark x, y, NameLabel" with plain numbers.`, `Write line ${line} as landmark x, y, NameLabel.`);
    }
  }
  return rows;
}

/** The names of the first `const_def` block; the later special values (EVENT, GIFT) have no row by design. */
function landmarkConstants(text: string, report: Report): ReturnType<typeof constCounter> | null {
  const all = lines(text);
  const defs = all.flatMap((l, i) => (/^\s*const_def\b/.test(l) ? [i] : []));
  try {
    return constCounter(all.slice(0, defs[1]).join("\n"), CONSTANTS);
  } catch (e) {
    report("defect", "UNSUPPORTED_SHAPE", CONSTANTS, `${CONSTANTS} cannot be counted: ${e instanceof Error ? e.message : String(e)}`, `Use plain numbers in const_def and const_next in ${CONSTANTS}.`);
    return null;
  }
}

/**
 * Picks the region of each entry: by the constants when `bounds` resolved, else by the file's comments
 * (reported once), else null (reported once).
 */
function regionPicker(
  text: string, path: string, constantName: string, bounds: boolean, report: Report,
): (byConstant: () => Region, line: number) => Region | null {
  if (bounds) return byConstant => byConstant();
  const regions = commentRegions(text);
  const said = new Set<FindingCode>();
  return (_, line) => {
    const region = regions[line] ?? null;
    const code: FindingCode = region === null ? "REGION_SPLIT_UNRESOLVED" : "REGION_SPLIT_COMMENTS";
    if (!said.has(code)) {
      said.add(code);
      report("finding", code, path,
        region === null
          ? `${constantName} cannot be resolved and ${path} has no "; Johto" or "; Kanto" comment above line ${line + 1}.`
          : `${constantName} cannot be resolved; the "; Johto" and "; Kanto" comments of ${path} were used.`,
        `Define ${constantName} as DEF ${constantName} EQU const_value.`);
    }
    return region;
  };
}

/** Reads Crystal's landmarks and fly points. Never writes, never throws on a bad file. */
export function loadGbcRegionMap(root: string): RegionMapModel {
  const findings: RegionMapFinding[] = [];
  const report: Report = (severity, code, path, message, fix) => { findings.push({ severity, code, path, message, fix }); };
  const included = includedPaths(root);
  const sources: FileSource[] = [];
  const texts = new Map<string, string>();
  for (const [path, kind] of FILES) {
    const bytes = tryRead(join(root, path));
    if (bytes === null) {
      report("defect", "SOURCE_UNREADABLE", path, `${path} cannot be read.`, `Make ${path} a readable file.`);
      continue;
    }
    const liveness: Liveness = included === null ? "unknown" : included.has(path) ? "included" : "unreferenced";
    sources.push({ path, kind, liveness, rawSha256: createHash("sha256").update(bytes).digest("hex"), items: [] });
    texts.set(path, bytes.toString("utf8"));
  }

  const pages: Record<Region, RegionMapItem[]> = { Johto: [], Kanto: [] };
  const drawn = new Map<string, { item: RegionMapItem; region: Region }>();
  const landmarkText = texts.get(LANDMARKS);
  const constantText = texts.get(CONSTANTS);
  const constants = constantText === undefined ? null : landmarkConstants(constantText, report);

  if (landmarkText !== undefined && constantText !== undefined && constants !== null) {
    const rows = landmarkRows(landmarkText, report);
    const names = nameTexts(landmarkText);
    const kanto = constValueAt(constantText, "KANTO_LANDMARK");
    const pick = regionPicker(constantText, CONSTANTS, "KANTO_LANDMARK", kanto !== null, report);

    // A constant's position is its value, which is the index the game reads the table with: const_skip leaves a gap.
    const byValue = new Map(constants.map(c => [c.value, c]));
    rows.forEach((row, i) => {
      const constant = byValue.get(i);
      if (!constant) {
        const where = row ? `${LANDMARKS}:${row.line}` : LANDMARKS;
        report("finding", "LANDMARK_NO_CONSTANT", LANDMARKS, `${where} is row ${i}, and ${CONSTANTS} has no constant for it.`, `Add its constant to ${CONSTANTS}.`);
        return;
      }
      if (!row) return;
      const label = names.get(row.nameLabel);
      if (label === undefined) {
        report("finding", "LANDMARK_NAME_MISSING", LANDMARKS, `${LANDMARKS}:${row.line} names ${row.nameLabel}, which has no db text.`, `Add ${row.nameLabel}: db "NAME@" to ${LANDMARKS}.`);
      }
      // LANDMARK_SPECIAL sits off the screen at -8, -16.
      if (constant.name === "LANDMARK_SPECIAL") return;
      // No region at all: show it on Johto rather than lose it (the finding says so).
      const region = pick(() => (constant.value >= kanto! ? "Kanto" : "Johto"), constant.line) ?? "Johto";
      const item: RegionMapItem = {
        id: constant.name, label: label ?? row.nameLabel, kind: "landmark", rect: null, point: { x: row.x, y: row.y },
        detail: { constant: constant.name, spriteX: row.x + 8, spriteY: row.y + 16, line: row.line },
      };
      pages[region].push(item);
      drawn.set(constant.name, { item, region });
    });

    for (const constant of constants.filter(c => c.value < 0 || c.value >= rows.length)) {
      report("finding", "LANDMARK_NO_ROW", CONSTANTS, `${constant.name} has no landmark row in ${LANDMARKS}.`, `Add its row to ${LANDMARKS}.`);
    }
  }

  const flyText = texts.get(FLYPOINTS);
  if (flyText !== undefined) {
    const mapData = texts.get(MAP_DATA) ?? "";
    const johto = constValueAt(mapData, "JOHTO_FLYPOINT");
    const kanto = constValueAt(mapData, "KANTO_FLYPOINT");
    const pick = regionPicker(flyText, FLYPOINTS, johto === null ? "JOHTO_FLYPOINT" : "KANTO_FLYPOINT", johto !== null && kanto !== null, report);

    let index = 0;
    for (const l of codeLines(flyText)) {
      const args = callArgs(l.text, "db");
      if (args === undefined) continue;
      if (args?.[0] === "-1") break;
      const at = index++;
      const line = l.lineIndex + 1;
      if (args?.length !== 2) {
        report("defect", "UNSUPPORTED_SHAPE", FLYPOINTS, `${FLYPOINTS}:${line} is not "db LANDMARK_X, SPAWN_Y".`, `Write line ${line} as db LANDMARK_X, SPAWN_Y.`);
        continue;
      }
      const [landmark, spawn] = args as [string, string];
      const target = drawn.get(landmark);
      if (!target) {
        // Without the landmarks every fly point would be unknown; the defect above already says why.
        if (landmarkText !== undefined && constants !== null) {
          report("finding", "FLYPOINT_UNKNOWN_LANDMARK", FLYPOINTS, `${FLYPOINTS}:${line} names ${landmark}, which has no drawn landmark.`, `Name a landmark of ${CONSTANTS} that has a row.`);
        }
        continue;
      }
      // A fly point before both splits is Johto; one with no region goes where its landmark is.
      const region = pick(() => (at >= kanto! ? "Kanto" : "Johto"), l.lineIndex) ?? target.region;
      pages[region].push({
        id: `flypoint:${at}`, label: target.item.label, kind: "flypoint", rect: null, point: target.item.point,
        detail: { landmark, spawn, line },
      });
    }
  }

  return {
    family: "gbc",
    pages: (["Johto", "Kanto"] as const).map(id => ({ id, label: id, widthPx: 160, heightPx: 144, art: null, items: pages[id] })),
    sources,
    findings,
  };
}
