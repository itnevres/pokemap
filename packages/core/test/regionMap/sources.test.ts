import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadGbaRegionMapSources } from "../../src/load/regionMap.js";

const DIR = "src/data/region_map";
const fixtureBytes = (engine: string, name: string): Buffer =>
  readFileSync(new URL(`../fixtures/regionMap/${engine}/${name}`, import.meta.url));
const sha256 = (bytes: Buffer | string): string => createHash("sha256").update(bytes).digest("hex");

const F1_ENTRIES = `[{"map_section":"MAPSEC_A","name":"ALPHA","x":1,"y":2,"width":3,"height":4},{"map_section":"MAPSEC_B","name":"BETA","x":5,"y":6,"width":1,"height":1,"name_clone":true}]`;
const F1 = `{"map_sections":${F1_ENTRIES}}`;
const F1_ID = F1.replace(/"map_section":/g, `"id":`);
const F3 = `{"guard_name":"G","table_name":"T","name_prefix":"sJ","map_sections":${F1_ENTRIES}}`;
const BROKEN = `{"map_sections": [`;
/** A one-loop template whose only id read is on line 4. */
const ID_TEMPLATE = ["{{ doNotModifyHeader }}", "", "## for map_section in map_sections", "    [{{ map_section.id }}] = {},", "## endfor", ""].join("\n");
const rule = (...names: string[]): string => `x: ${names.map(n => `$(DATA_SRC_SUBDIR)/region_map/${n}`).join(" ")}\n\t$(JSONPROC) $^ $@\n`;

const made: string[] = [];
afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** Builds a throwaway project tree: keys are root-relative paths with `/`. */
function tree(files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), "pokemap-regionmap-"));
  made.push(root);
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root.replace(/\\/g, "/");
}

function listing(root: string): [string, number][] {
  const out: [string, number][] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { out.push([`${relative(root, path).replace(/\\/g, "/")}/`, 0]); visit(path); }
      else out.push([relative(root, path).replace(/\\/g, "/"), statSync(path).size]);
    }
  };
  visit(root);
  return out.sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

describe("loadGbaRegionMapSources: subject-like tree", () => {
  const template = fixtureBytes("subject", "region_map_sections.json.txt");
  const setup = () => tree({
    "Makefile": "include json_data_rules.mk\n",
    "json_data_rules.mk": fixtureBytes("subject", "json_data_rules.mk"),
    [`${DIR}/region_map_sections.json`]: F1,
    [`${DIR}/region_map_sections.json.txt`]: template,
    [`${DIR}/region_map_sections_johto.json`]: F3,
  });

  it("lists the three files in string order with liveness, keys and entries", () => {
    const r = loadGbaRegionMapSources(setup());
    expect(r.sources.map(s => [s.path, s.kind, s.liveness])).toEqual([
      [`${DIR}/region_map_sections.json`, "sections-json", "built"],
      [`${DIR}/region_map_sections.json.txt`, "sections-template", "built"],
      [`${DIR}/region_map_sections_johto.json`, "sections-json", "unreferenced"],
    ]);
    const [json, tpl, johto] = r.sources;
    expect(json!.lists.map(l => [l.jsonKey, l.idKey, l.templateKey, l.entries.length])).toEqual([["map_sections", "map_section", "map_section", 2]]);
    expect(json!.loops).toEqual([]);
    expect(tpl!.loops).toHaveLength(3);
    expect(tpl!.lists).toEqual([]);
    expect(tpl!.meta).toEqual([]);
    expect(johto!.lists.map(l => [l.jsonKey, l.idKey, l.templateKey, l.entries.length])).toEqual([["map_sections", "map_section", null, 2]]);
    expect(johto!.meta.map(([k]) => k)).toEqual(["guard_name", "table_name", "name_prefix"]);
  });

  it("a _johto.json is not paired with the plain template: exactly one TEMPLATE_KEY_UNKNOWN finding, on the johto file", () => {
    const r = loadGbaRegionMapSources(setup());
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({ code: "TEMPLATE_KEY_UNKNOWN", severity: "finding", path: `${DIR}/region_map_sections_johto.json` });
  });

  it("rawSha256 is the sha256 of the bytes on disk", () => {
    const r = loadGbaRegionMapSources(setup());
    expect(r.sources.map(s => s.rawSha256)).toEqual([sha256(F1), sha256(template), sha256(F3)]);
  });

  it("the entries carry their real values", () => {
    const r = loadGbaRegionMapSources(setup());
    expect(r.sources[0]!.lists[0]!.entries.map(e => [e.index, e.id, e.name, e.x, e.y, e.width, e.height])).toEqual([
      [0, "MAPSEC_A", "ALPHA", 1, 2, 3, 4],
      [1, "MAPSEC_B", "BETA", 5, 6, 1, 1],
    ]);
  });
});

describe("loadGbaRegionMapSources: the template's key against the JSON's key", () => {
  const files = (extra: Record<string, string>) => ({
    [`${DIR}/region_map_sections.json`]: F1,
    [`${DIR}/region_map_sections.json.txt`]: ID_TEMPLATE,
    ...extra,
  });
  const NAMES_BOTH = rule("region_map_sections.json", "region_map_sections.json.txt");

  it("built: a template reading id against a map_section JSON is one KEY_TEMPLATE_MISMATCH defect, and the list is still loaded", () => {
    const r = loadGbaRegionMapSources(tree(files({ "Makefile": NAMES_BOTH })));
    expect(r.findings).toHaveLength(1);
    const f = r.findings[0]!;
    expect(f).toMatchObject({ code: "KEY_TEMPLATE_MISMATCH", severity: "defect", path: `${DIR}/region_map_sections.json` });
    expect(f.fix).toContain("region_map_sections.json.txt");
    expect(f.fix).toMatch(/\b4\b/);
    const list = r.sources[0]!.lists[0]!;
    expect(list.idKey).toBe("map_section");
    expect(list.templateKey).toBe("id");
    expect(list.entries).toHaveLength(2);
  });

  it("no makefile at all: liveness is unknown and the mismatch is still a defect", () => {
    const r = loadGbaRegionMapSources(tree(files({})));
    expect(r.sources.map(s => s.liveness)).toEqual(["unknown", "unknown"]);
    expect(r.findings.map(f => [f.code, f.severity])).toEqual([["KEY_TEMPLATE_MISMATCH", "defect"]]);
  });

  it("a makefile that names neither: unreferenced, and the mismatch is only a finding", () => {
    const r = loadGbaRegionMapSources(tree(files({ "Makefile": "all:\n\techo hi\n" })));
    expect(r.sources.map(s => s.liveness)).toEqual(["unreferenced", "unreferenced"]);
    expect(r.findings.map(f => [f.code, f.severity])).toEqual([["KEY_TEMPLATE_MISMATCH", "finding"]]);
  });

  it("makefile texts come from every *.mk directly in the root, not only Makefile", () => {
    const r = loadGbaRegionMapSources(tree(files({ "Makefile": "all:\n", "rules.mk": NAMES_BOTH })));
    expect(r.sources.map(s => s.liveness)).toEqual(["built", "built"]);
  });

  it("a .mk below the root is not read", () => {
    const r = loadGbaRegionMapSources(tree(files({ "Makefile": "all:\n", "sub/rules.mk": NAMES_BOTH })));
    expect(r.sources.map(s => s.liveness)).toEqual(["unreferenced", "unreferenced"]);
  });

  it("matching keys give no finding", () => {
    const r = loadGbaRegionMapSources(tree({
      "Makefile": NAMES_BOTH,
      [`${DIR}/region_map_sections.json`]: F1_ID,
      [`${DIR}/region_map_sections.json.txt`]: ID_TEMPLATE,
    }));
    expect(r.findings).toEqual([]);
    expect(r.sources[0]!.lists[0]).toMatchObject({ idKey: "id", templateKey: "id" });
  });

  it("a mixed-key list is flagged KEY_MIXED and gets no mismatch finding", () => {
    const r = loadGbaRegionMapSources(tree({
      "Makefile": NAMES_BOTH,
      [`${DIR}/region_map_sections.json`]: `{"map_sections":[{"map_section":"A"},{"id":"B"}]}`,
      [`${DIR}/region_map_sections.json.txt`]: ID_TEMPLATE,
    }));
    expect(r.findings.map(f => f.code)).toEqual(["KEY_MIXED"]);
  });
});

describe("loadGbaRegionMapSources: engine-shaped trees", () => {
  it("pokefirered-like: one JSON (id) with three split templates, sources in string order, all built, no findings", () => {
    const names = ["region_map_sections.constants.json.txt", "region_map_sections.entries.json.txt", "region_map_sections.strings.json.txt"];
    const root = tree({
      "Makefile": rule("region_map_sections.json", ...names),
      [`${DIR}/region_map_sections.json`]: F1_ID,
      ...Object.fromEntries(names.map(n => [`${DIR}/${n}`, fixtureBytes("pokefirered", n)])),
    });
    const r = loadGbaRegionMapSources(root);
    expect(r.sources.map(s => [s.path, s.kind, s.liveness])).toEqual([
      [`${DIR}/region_map_sections.constants.json.txt`, "sections-template", "built"],
      [`${DIR}/region_map_sections.entries.json.txt`, "sections-template", "built"],
      [`${DIR}/region_map_sections.json`, "sections-json", "built"],
      [`${DIR}/region_map_sections.strings.json.txt`, "sections-template", "built"],
    ]);
    expect(r.sources[2]!.lists.map(l => [l.jsonKey, l.idKey, l.templateKey])).toEqual([["map_sections", "id", "id"]]);
    expect(r.findings).toEqual([]);
  });

  it("hns-v2-like: two lists of two entries, id keys everywhere, no findings", () => {
    const trimmed = fixtureBytes("hns-v2", "region_map_sections.trimmed.json");
    // The four ids, read off the fixture (cat -n hns-v2/region_map_sections.trimmed.json: lines 4, 12 and 23, 31).
    const ids = [...trimmed.toString("utf8").matchAll(/"id": "([^"]+)"/g)].map(m => m[1]);
    expect(ids).toEqual(["MAPSEC_LITTLEROOT_TOWN", "MAPSEC_OLDALE_TOWN", "MAPSEC_ABANDONED_SHIP", "MAPSEC_BATTLE_FRONTIER"]);
    const root = tree({
      "Makefile": "include json_data_rules.mk\n",
      "json_data_rules.mk": fixtureBytes("hns-v2", "json_data_rules.mk"),
      [`${DIR}/region_map_sections.json`]: trimmed,
      [`${DIR}/region_map_sections.json.txt`]: fixtureBytes("hns-v2", "region_map_sections.json.txt"),
      [`${DIR}/region_map_sections.constants.json.txt`]: fixtureBytes("hns-v2", "region_map_sections.constants.json.txt"),
    });
    const r = loadGbaRegionMapSources(root);
    expect(r.sources.map(s => [s.path, s.liveness])).toEqual([
      [`${DIR}/region_map_sections.constants.json.txt`, "built"],
      [`${DIR}/region_map_sections.json`, "built"],
      [`${DIR}/region_map_sections.json.txt`, "built"],
    ]);
    const json = r.sources[1]!;
    expect(json.lists.map(l => [l.jsonKey, l.idKey, l.templateKey, l.entries.map(e => e.id)])).toEqual([
      ["map_sections", "id", "id", ["MAPSEC_LITTLEROOT_TOWN", "MAPSEC_OLDALE_TOWN"]],
      ["hns_map_sections", "id", "id", ["MAPSEC_ABANDONED_SHIP", "MAPSEC_BATTLE_FRONTIER"]],
    ]);
    expect(r.sources[0]!.loops.map(l => [l.listKey, l.line])).toEqual([["map_sections", 10], ["hns_map_sections", 16], ["map_sections", 50]]);
    expect(r.findings).toEqual([]);
  });
});

describe("loadGbaRegionMapSources: order and pairing do not depend on the filesystem", () => {
  it("sources and findings come out in code-unit order of the path ('_' sorts before 'z'; NTFS lists them the other way)", () => {
    const r = loadGbaRegionMapSources(tree({
      [`${DIR}/region_map_sectionsz.json`]: F1,
      [`${DIR}/region_map_sections_x.json`]: F1,
    }));
    const paths = [`${DIR}/region_map_sections_x.json`, `${DIR}/region_map_sectionsz.json`];
    expect(r.sources.map(s => s.path)).toEqual(paths);
    expect(r.findings.map(f => f.path)).toEqual(paths);
  });

  it("with two paired templates reading the wrong key, the fix names the one that sorts first by code unit (uppercase before lowercase)", () => {
    const r = loadGbaRegionMapSources(tree({
      "Makefile": "all:\n",
      [`${DIR}/region_map_sections.json`]: F1,
      [`${DIR}/region_map_sections.json.txt`]: ID_TEMPLATE,
      [`${DIR}/region_map_sections.Zed.json.txt`]: ID_TEMPLATE,
    }));
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]!.code).toBe("KEY_TEMPLATE_MISMATCH");
    expect(r.findings[0]!.fix).toContain(`${DIR}/region_map_sections.Zed.json.txt line 4`);
  });

  it("a template whose name only starts with the JSON's stem (no dot) is not paired with it", () => {
    const r = loadGbaRegionMapSources(tree({
      [`${DIR}/region_map_sections.json`]: F1,
      // Two extra characters, so the name is long enough to pass the length guard and only the dot rule rejects it.
      [`${DIR}/region_map_sectionsXY.json.txt`]: ID_TEMPLATE,
    }));
    expect(r.sources.map(s => s.path)).toEqual([`${DIR}/region_map_sections.json`, `${DIR}/region_map_sectionsXY.json.txt`]);
    expect(r.sources[0]!.lists[0]!.templateKey).toBeNull();
    expect(r.findings.map(f => f.code)).toEqual(["TEMPLATE_KEY_UNKNOWN"]);
  });
});

describe("loadGbaRegionMapSources: links and unreadable files", () => {
  // Symbolic links need a privilege on some Windows setups: the test ends early where they cannot be made.
  const link = (target: string, path: string, type: "file" | "junction" = "file"): boolean => {
    try { symlinkSync(target, path, type); return true; } catch { return false; }
  };
  // A link to a directory needs no privilege on Windows (a junction); reading it as a file fails.

  it("a symlinked sections JSON is loaded like a regular file", () => {
    const root = tree({ "elsewhere/real.json": F1, [`${DIR}/.keep`]: "" });
    if (!link(join(root, "elsewhere/real.json"), join(root, DIR, "region_map_sections.json"))) return;
    const r = loadGbaRegionMapSources(root);
    expect(r.sources.map(s => [s.path, s.kind])).toEqual([[`${DIR}/region_map_sections.json`, "sections-json"]]);
    expect(r.sources[0]!.lists[0]!.entries).toHaveLength(2);
  });

  it("a matching file that cannot be read is one JSON_UNREADABLE defect, not a silent gap", () => {
    const root = tree({ [`${DIR}/region_map_sections_johto.json`]: F1, "elsewhere/real.json": F1 });
    expect(link(join(root, "elsewhere"), join(root, DIR, "region_map_sections.json"), "junction")).toBe(true);
    const r = loadGbaRegionMapSources(root);
    expect(r.sources.map(s => s.path)).toEqual([`${DIR}/region_map_sections_johto.json`]);
    expect(r.findings.map(f => [f.code, f.severity, f.path])).toEqual([
      ["JSON_UNREADABLE", "defect", `${DIR}/region_map_sections.json`],
      ["TEMPLATE_KEY_UNKNOWN", "finding", `${DIR}/region_map_sections_johto.json`],
    ]);
  });

  it("only an unreadable matching file: no sources, still the defect", () => {
    const root = tree({ [`${DIR}/.keep`]: "", "elsewhere/real.json": F1 });
    expect(link(join(root, "elsewhere"), join(root, DIR, "region_map_sections.json"), "junction")).toBe(true);
    expect(loadGbaRegionMapSources(root)).toEqual({
      sources: [],
      findings: [expect.objectContaining({ code: "JSON_UNREADABLE", severity: "defect", path: `${DIR}/region_map_sections.json` })],
    });
  });
});

describe("loadGbaRegionMapSources: absent and broken input", () => {
  it("a tree with no region map directory gives an empty result", () => {
    expect(loadGbaRegionMapSources(tree({ "Makefile": "all:\n" }))).toEqual({ sources: [], findings: [] });
  });

  it("a directory with only unrelated files gives an empty result", () => {
    const root = tree({ [`${DIR}/foo.json`]: F1, [`${DIR}/region_map_entries.h`]: "x", [`${DIR}/city_map_sections.json`]: F1 });
    expect(loadGbaRegionMapSources(root)).toEqual({ sources: [], findings: [] });
  });

  it("a root that does not exist gives an empty result rather than throwing", () => {
    const root = tree({});
    expect(loadGbaRegionMapSources(`${root}/nothing-here`)).toEqual({ sources: [], findings: [] });
  });

  it("unreadable JSON is one JSON_UNREADABLE defect, still listed, and the other files still load", () => {
    const root = tree({
      "Makefile": rule("region_map_sections.json", "region_map_sections.json.txt"),
      [`${DIR}/region_map_sections.json`]: BROKEN,
      [`${DIR}/region_map_sections.json.txt`]: fixtureBytes("subject", "region_map_sections.json.txt"),
      [`${DIR}/region_map_sections_johto.json`]: F1,
    });
    const r = loadGbaRegionMapSources(root);
    expect(r.sources.map(s => [s.path, s.kind, s.liveness])).toEqual([
      [`${DIR}/region_map_sections.json`, "sections-json", "built"],
      [`${DIR}/region_map_sections.json.txt`, "sections-template", "built"],
      [`${DIR}/region_map_sections_johto.json`, "sections-json", "unreferenced"],
    ]);
    expect(r.sources[0]!.lists).toEqual([]);
    expect(r.sources[0]!.meta).toEqual([]);
    expect(r.sources[0]!.rawSha256).toBe(sha256(BROKEN));
    expect(r.sources[1]!.loops).toHaveLength(3);
    expect(r.sources[2]!.lists[0]!.entries).toHaveLength(2);
    // Findings in source order: the unreadable file, then the johto file that has no paired template.
    expect(r.findings.map(f => [f.code, f.severity, f.path])).toEqual([
      ["JSON_UNREADABLE", "defect", `${DIR}/region_map_sections.json`],
      ["TEMPLATE_KEY_UNKNOWN", "finding", `${DIR}/region_map_sections_johto.json`],
    ]);
  });
});

describe("loadGbaRegionMapSources: paths and purity", () => {
  const files = (): Record<string, string | Buffer> => ({
    "Makefile": "include json_data_rules.mk\n",
    "json_data_rules.mk": fixtureBytes("subject", "json_data_rules.mk"),
    [`${DIR}/region_map_sections.json`]: F1,
    [`${DIR}/region_map_sections.json.txt`]: fixtureBytes("subject", "region_map_sections.json.txt"),
    [`${DIR}/region_map_sections_johto.json`]: F3,
  });

  it("a backslash root gives the same project-relative / paths", () => {
    const root = tree(files());
    const back = process.platform === "win32" ? root.replace(/\//g, "\\") : root;
    const viaBack = loadGbaRegionMapSources(back);
    expect(viaBack).toEqual(loadGbaRegionMapSources(root));
    expect(viaBack.sources.map(s => s.path)).toEqual([
      `${DIR}/region_map_sections.json`, `${DIR}/region_map_sections.json.txt`, `${DIR}/region_map_sections_johto.json`,
    ]);
  });

  it("is repeatable and writes nothing", () => {
    const root = tree(files());
    const before = listing(root);
    const first = loadGbaRegionMapSources(root);
    const second = loadGbaRegionMapSources(root);
    expect(second).toEqual(first);
    expect(listing(root)).toEqual(before);
  });
});
