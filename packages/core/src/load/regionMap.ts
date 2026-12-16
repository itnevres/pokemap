import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSectionsJson } from "../regionMap/sectionsJson.js";
import { applyTemplateKey, parseTemplateLoops, templateKeyFor } from "../regionMap/templateKey.js";
import type { Liveness, RegionMapFinding, RegionMapSource, RegionMapSources, SectionList } from "../regionMap/types.js";

const DIR = "src/data/region_map";
const JSON_NAME = /^region_map_sections.*\.json$/;
const TEMPLATE_NAME = /^region_map_sections.*\.json\.txt$/;

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `built` when a makefile names the file as a whole token outside `#` comments; `unknown` without makefiles. */
export function sourceLiveness(fileName: string, makefileTexts: string[]): Liveness {
  if (makefileTexts.length === 0) return "unknown";
  const token = new RegExp(`(?<![A-Za-z0-9_.-])${escapeRegExp(fileName)}(?![A-Za-z0-9_.-])`);
  return makefileTexts.some(text => token.test(text.replace(/#[^\r\n]*/g, ""))) ? "built" : "unreferenced";
}

const tryRead = (path: string): Buffer | null => {
  try { return readFileSync(path); } catch { return null; }
};

function makefileTexts(root: string): string[] {
  let mk: string[] = [];
  try {
    mk = readdirSync(root, { withFileTypes: true })
      .filter(e => (e.isFile() || e.isSymbolicLink()) && e.name.endsWith(".mk"))
      .map(e => e.name)
      .sort();
  } catch { /* unreadable root: no .mk files */ }
  return ["Makefile", ...mk]
    .map(name => tryRead(join(root, name)))
    .filter((b): b is Buffer => b !== null)
    .map(b => b.toString("utf8"));
}

/** `<stem>.json` pairs with `<stem>.json.txt` and `<stem>.<anything>.json.txt`. */
const pairs = (jsonName: string, templateName: string): boolean => {
  const stem = jsonName.slice(0, -".json".length);
  return templateName === `${stem}.json.txt`
    || (templateName.startsWith(`${stem}.`) && templateName.endsWith(".json.txt")
      && templateName.length > stem.length + 1 + ".json.txt".length);
};

/** Reads the GBA region map sections JSON files and their Inja templates. Never writes, never throws on a bad file. */
export function loadGbaRegionMapSources(root: string): RegionMapSources {
  let names: string[];
  try {
    // Sorted by code unit, so paired templates, findings and `at` do not depend on the filesystem's listing order.
    names = readdirSync(join(root, DIR), { withFileTypes: true })
      .filter(e => e.isFile() || e.isSymbolicLink())
      .map(e => e.name)
      .sort(); // code-unit order
  } catch {
    return { sources: [], findings: [] };
  }
  // A matching file that cannot be read (or a dangling link) is reported first, in name order.
  const unreadable: RegionMapFinding[] = [];
  const files = names
    .filter(n => JSON_NAME.test(n) || TEMPLATE_NAME.test(n))
    .flatMap(name => {
      const path = `${DIR}/${name}`;
      const bytes = tryRead(join(root, DIR, name));
      if (bytes === null) {
        unreadable.push({
          severity: "defect", code: "JSON_UNREADABLE", path, fix: `Make ${path} a readable file.`,
          message: `${path} cannot be read.`,
        });
        return [];
      }
      return [{ name, path, bytes }];
    });
  if (files.length === 0) return { sources: [], findings: unreadable };

  const makefiles = makefileTexts(root);
  const templates = files
    .filter(f => TEMPLATE_NAME.test(f.name))
    .map(f => ({ name: f.name, path: f.path, loops: parseTemplateLoops(f.bytes.toString("utf8")) }));

  const loaded = files.map(f => {
    const liveness = sourceLiveness(f.name, makefiles);
    const rawSha256 = createHash("sha256").update(f.bytes).digest("hex");
    const template = templates.find(t => t.path === f.path);
    if (template) {
      const source: RegionMapSource = {
        path: f.path, kind: "sections-template", liveness, rawSha256, lists: [], meta: [], loops: template.loops,
      };
      return { source, findings: [] as RegionMapFinding[] };
    }
    const parsed = parseSectionsJson(f.bytes.toString("utf8"), f.path);
    const paired = templates.filter(t => pairs(f.name, t.name));
    const findings = [...parsed.findings];
    const lists: SectionList[] = parsed.lists.map(list => {
      const applied = applyTemplateKey(list, templateKeyFor(paired, list.jsonKey), f.path, liveness);
      findings.push(...applied.findings);
      return applied.list;
    });
    const source: RegionMapSource = {
      path: f.path, kind: "sections-json", liveness, rawSha256, lists, meta: parsed.meta, loops: [],
    };
    return { source, findings };
  });

  loaded.sort((a, b) => (a.source.path < b.source.path ? -1 : a.source.path > b.source.path ? 1 : 0));
  return { sources: loaded.map(l => l.source), findings: [...unreadable, ...loaded.flatMap(l => l.findings)] };
}
