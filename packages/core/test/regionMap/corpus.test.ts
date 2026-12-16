import { expect } from "vitest";
import { itWithCorpus, referenceRoot, SUBJECT_ROOT } from "../helpers/corpus.js";
import { loadGbaRegionMapSources } from "../../src/load/regionMap.js";
import type { RegionMapSources } from "../../src/regionMap/types.js";

const DIR = "src/data/region_map/";

type ListRow = [string, string | null, string | null, number];
type Summary = { sources: [string, string, string, ListRow[]][]; findings: [string, string, string][] };

const summarize = (r: RegionMapSources): Summary => ({
  sources: r.sources.map(s => [s.path, s.kind, s.liveness, s.lists.map(l => [l.jsonKey, l.idKey, l.templateKey, l.entries.length] as ListRow)]),
  findings: r.findings.map(f => [f.code, f.severity, f.path]),
});

const template = (name: string): Summary["sources"][number] => [DIR + name, "sections-template", "built", []];
const json = (name: string, liveness: string, lists: ListRow[]): Summary["sources"][number] => [DIR + name, "sections-json", liveness, lists];

// Hand-counted on the real files (JSON with python: json.load, len(d["map_sections"]); key = which of map_section/id is a
// string in every entry; template key = which of map_section.map_section / map_section.id the templates read):
//   game/src/data/region_map/region_map_sections.json        115 entries, key map_section
//   game/src/data/region_map/region_map_sections_johto.json  115 entries, key map_section (plus guard_name/table_name/name_prefix)
//   refs/pokeemerald 213 id, refs/pokefirered 197 id, refs/pokeemerald-expansion 209 id, refs/modern-emerald 215 map_section
// Liveness: each file name matched as a whole token in Makefile + json_data_rules.mk of its root (the only makefiles the
// test-root copy keeps); only the subject's _johto.json is absent from them. refs/pokeclassic has no region_map_sections*.
// Sources sort by plain string `<`: "." (0x2e) sorts before "_" (0x5f) and "c" < "e" < "j" < "s".
const EXPECTED: Record<string, Summary> = {
  subject: {
    sources: [
      json("region_map_sections.json", "built", [["map_sections", "map_section", "map_section", 115]]),
      template("region_map_sections.json.txt"),
      json("region_map_sections_johto.json", "unreferenced", [["map_sections", "map_section", null, 115]]),
    ],
    findings: [["TEMPLATE_KEY_UNKNOWN", "finding", `${DIR}region_map_sections_johto.json`]],
  },
  pokeemerald: {
    sources: [
      template("region_map_sections.constants.json.txt"),
      json("region_map_sections.json", "built", [["map_sections", "id", "id", 213]]),
      template("region_map_sections.json.txt"),
    ],
    findings: [],
  },
  pokefirered: {
    sources: [
      template("region_map_sections.constants.json.txt"),
      template("region_map_sections.entries.json.txt"),
      json("region_map_sections.json", "built", [["map_sections", "id", "id", 197]]),
      template("region_map_sections.strings.json.txt"),
    ],
    findings: [],
  },
  "pokeemerald-expansion": {
    sources: [
      template("region_map_sections.constants.json.txt"),
      json("region_map_sections.json", "built", [["map_sections", "id", "id", 209]]),
      template("region_map_sections.json.txt"),
    ],
    findings: [],
  },
  "modern-emerald": {
    sources: [
      json("region_map_sections.json", "built", [["map_sections", "map_section", "map_section", 215]]),
      template("region_map_sections.json.txt"),
    ],
    findings: [],
  },
  pokeclassic: { sources: [], findings: [] },
};

itWithCorpus("the region map sources of the subject and the reference decomps match the hand counts", () => {
  const roots: Record<string, string | undefined> = {
    subject: SUBJECT_ROOT,
    pokeemerald: referenceRoot("pokeemerald"),
    pokefirered: referenceRoot("pokefirered"),
    "pokeemerald-expansion": referenceRoot("pokeemerald-expansion"),
    "modern-emerald": referenceRoot("modern-emerald"),
    pokeclassic: referenceRoot("pokeclassic"),
  };
  const actual: Record<string, Summary> = {};
  const expected: Record<string, Summary> = {};
  for (const [name, root] of Object.entries(roots)) {
    if (root === undefined) continue; // a root that is not checked out on this machine is skipped on both sides
    actual[name] = summarize(loadGbaRegionMapSources(root));
    expected[name] = EXPECTED[name]!;
  }
  expect(actual).toEqual(expected);
});
