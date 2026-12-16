import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  applyTemplateKey, parseTemplateLoops, templateKeyFor,
} from "../../src/regionMap/templateKey.js";
import type { Liveness, RegionMapFinding, SectionList, TemplateLoop } from "../../src/regionMap/types.js";

const fixture = (engine: string, name: string): string =>
  readFileSync(new URL(`../fixtures/regionMap/${engine}/${name}`, import.meta.url), "utf8");
const templatesOf = (engine: string, names: string[]) =>
  names.map(name => ({ path: name, loops: parseTemplateLoops(fixture(engine, name)) }));
const read = (property: string, line: number) => ({ property, line });
const loop = (variable: string, listKey: string, line: number, reads: { property: string; line: number }[]): TemplateLoop =>
  ({ variable, listKey, line, reads });

describe("parseTemplateLoops: the real subject template", () => {
  const loops = parseTemplateLoops(fixture("subject", "region_map_sections.json.txt"));

  it("finds the three `## for map_section in map_sections` loops on the lines grep -n reports", () => {
    // grep -n "## for" subject/region_map_sections.json.txt -> lines 5, 9, 19
    expect(loops.map(l => [l.variable, l.listKey, l.line])).toEqual([
      ["map_section", "map_sections", 5],
      ["map_section", "map_sections", 9],
      ["map_section", "map_sections", 19],
    ]);
  });

  it("reads exactly the properties on each line, in order of appearance", () => {
    // Counted by hand with grep -n -o 'map_section\.[a-z_]*' on the fixture (8 name, 3 map_section, x, y, width, height once).
    // Line 6: getVar(.name) setVar(.name, .map_section). Line 10: .name .map_section. Line 11: .name twice. Line 14: .name twice.
    // Line 20: .map_section .x .y .width .height .name.
    expect(loops[0]!.reads).toEqual([read("name", 6), read("name", 6), read("map_section", 6)]);
    expect(loops[1]!.reads).toEqual([
      read("name", 10), read("map_section", 10), read("name", 11), read("name", 11), read("name", 14), read("name", 14),
    ]);
    expect(loops[2]!.reads).toEqual([
      read("map_section", 20), read("x", 20), read("y", 20), read("width", 20), read("height", 20), read("name", 20),
    ]);
  });

  it("every read is one of the six real properties, and the first map_section read is on line 6, 10 and 20", () => {
    for (const l of loops) {
      for (const r of l.reads) expect(["name", "map_section", "x", "y", "width", "height"]).toContain(r.property);
    }
    expect(loops.map(l => l.reads.find(r => r.property === "map_section")?.line)).toEqual([6, 10, 20]);
  });

  it("does not count existsIn(map_section, \"name_clone\") as a read (lines 6 and 13)", () => {
    // Line 13 is only `{% if existsIn(map_section, "name_clone") %}`; line 6 has existsIn plus three real reads.
    const all = loops.flatMap(l => l.reads);
    expect(all.filter(r => r.line === 13)).toEqual([]);
    expect(all.filter(r => r.line === 6)).toHaveLength(3);
    expect(all).toHaveLength(8 + 3 + 1 + 1 + 1 + 1); // 8 name + 3 map_section + x + y + width + height
  });
});

describe("parseTemplateLoops: synthetic templates", () => {
  const lines = [
    "## for s in map_sections",
    "{{ s.id }} {{ s.name }}",
    "## endfor",
    "outside the loop: s.id",
    "## for t in hns_map_sections",
    "{{ t.id }}",
    "## endfor",
  ];
  const expected = [
    loop("s", "map_sections", 1, [read("id", 2), read("name", 2)]),
    loop("t", "hns_map_sections", 5, [read("id", 6)]),
  ];

  it("reads only inside the loop; a mention outside any loop is not a read", () => {
    expect(parseTemplateLoops(lines.join("\n"))).toEqual(expected);
  });

  it("gives identical results for CRLF text", () => {
    expect(parseTemplateLoops(lines.join("\r\n"))).toEqual(expected);
    expect(parseTemplateLoops(lines.join("\r\n") + "\r\n")).toEqual(expected);
  });

  it("accepts the {% for %} form and leading spaces before ##", () => {
    const text = ["x", "{% for s in map_sections %}", "{{ s.id }}", "{% endfor %}", "   ## for u in other_list", "u.name", "   ## endfor"].join("\n");
    expect(parseTemplateLoops(text)).toEqual([
      loop("s", "map_sections", 2, [read("id", 3)]),
      loop("u", "other_list", 5, [read("name", 6)]),
    ]);
  });

  it("requires a word boundary before the variable (xs.id is not a read of s)", () => {
    const text = ["## for s in map_sections", "{{ xs.id }} {{ s.x }} {{ s_x.y }}", "## endfor"].join("\n");
    expect(parseTemplateLoops(text)).toEqual([loop("s", "map_sections", 1, [read("x", 2)])]);
  });

  it("does not count existsIn(VAR, \"x\") as a read, but counts a real read on the same line", () => {
    const text = ["## for s in map_sections", "{% if existsIn(s, \"x\") %}{{ s.x }}{% endif %}", "## endfor"].join("\n");
    expect(parseTemplateLoops(text)).toEqual([loop("s", "map_sections", 1, [read("x", 2)])]);
  });

  it("a key/value loop is not listed, but its endfor closes it and not the enclosing loop", () => {
    const tag = ["## for s in map_sections", "{% for k, v in s.extra %}{% endfor %}", "{{ s.id }}", "## endfor"].join("\n");
    expect(parseTemplateLoops(tag)).toEqual([loop("s", "map_sections", 1, [read("extra", 2), read("id", 3)])]);
    const stmt = ["## for s in map_sections", "## for k, v in s.extra", "{{ s.name }}", "## endfor", "{{ s.id }}", "## endfor"].join("\n");
    expect(parseTemplateLoops(stmt)).toEqual([loop("s", "map_sections", 1, [read("name", 3), read("id", 5)])]);
  });

  it("a read inside an Inja comment is not a read", () => {
    const text = ["## for s in map_sections", "{# old: s.map_section #}{{ s.id }}", "## endfor"].join("\n");
    expect(parseTemplateLoops(text)).toEqual([loop("s", "map_sections", 1, [read("id", 2)])]);
  });

  it("a dotted chain does not read its tail (foo.bar.s.id is not a read of s)", () => {
    const text = ["## for s in map_sections", "{{ foo.bar.s.id }}", "## endfor"].join("\n");
    expect(parseTemplateLoops(text)).toEqual([loop("s", "map_sections", 1, [])]);
  });

  it("attributes a read to the innermost loop whose variable matches, and returns loops in order of their for line", () => {
    const text = [
      "## for a in outer_list",   // 1
      "{{ a.p }}",                // 2
      "## for b in inner_list",   // 3
      "{{ a.q }} {{ b.r }}",      // 4: a.q still belongs to the outer loop, b.r to the inner
      "## endfor",                // 5 closes inner
      "{{ a.s }}",                // 6: back in the outer loop
      "## endfor",                // 7 closes outer
      "{{ a.t }}",                // 8: outside
    ].join("\n");
    expect(parseTemplateLoops(text)).toEqual([
      loop("a", "outer_list", 1, [read("p", 2), read("q", 4), read("s", 6)]),
      loop("b", "inner_list", 3, [read("r", 4)]),
    ]);
  });

  it("gives a nested loop that reuses the variable name the read, not the outer one", () => {
    const text = [
      "## for s in outer_list",  // 1
      "## for s in inner_list",  // 2
      "{{ s.id }}",              // 3: innermost loop with variable s
      "## endfor",               // 4
      "{{ s.name }}",            // 5: outer again
      "## endfor",               // 6
    ].join("\n");
    expect(parseTemplateLoops(text)).toEqual([
      loop("s", "outer_list", 1, [read("name", 5)]),
      loop("s", "inner_list", 2, [read("id", 3)]),
    ]);
  });

  it("returns no loops for text without any", () => {
    expect(parseTemplateLoops("")).toEqual([]);
    expect(parseTemplateLoops("{{ s.id }}\n// ## for is not at the line start\n")).toEqual([]);
  });
});

describe("templateKeyFor: truth table", () => {
  const T = (path: string, ...loops: TemplateLoop[]) => ({ path, loops });

  it("only id reads gives id, with `at` the first id read", () => {
    const tk = templateKeyFor([T("a.txt", loop("s", "L", 1, [read("name", 2), read("id", 3), read("id", 4)]))], "L");
    expect(tk).toEqual({ key: "id", reason: "ok", at: { path: "a.txt", line: 3 } });
  });

  it("only map_section reads gives map_section", () => {
    const tk = templateKeyFor([T("a.txt", loop("s", "L", 1, [read("map_section", 2)]))], "L");
    expect(tk).toEqual({ key: "map_section", reason: "ok", at: { path: "a.txt", line: 2 } });
  });

  it("both keys give null/both with `at` the first read of either", () => {
    const tk = templateKeyFor([T("a.txt",
      loop("s", "L", 1, [read("id", 5)]),
      loop("s", "L", 7, [read("map_section", 8)]))], "L");
    expect(tk).toEqual({ key: null, reason: "both", at: { path: "a.txt", line: 5 } });
  });

  it("neither key (name reads only) gives null/neither with no `at`", () => {
    const tk = templateKeyFor([T("a.txt", loop("s", "L", 1, [read("name", 2), read("x", 2)]))], "L");
    expect(tk).toEqual({ key: null, reason: "neither", at: null });
  });

  it("a loop with no reads at all is neither, not no-loop", () => {
    expect(templateKeyFor([T("a.txt", loop("s", "L", 1, []))], "L")).toEqual({ key: null, reason: "neither", at: null });
  });

  it("no loop over the list key anywhere gives null/no-loop", () => {
    expect(templateKeyFor([T("a.txt", loop("s", "Other", 1, [read("id", 2)]))], "L"))
      .toEqual({ key: null, reason: "no-loop", at: null });
    expect(templateKeyFor([], "L")).toEqual({ key: null, reason: "no-loop", at: null });
  });

  it("reads of loops over other lists do not count", () => {
    const tk = templateKeyFor([T("a.txt",
      loop("s", "Other", 1, [read("map_section", 2)]),
      loop("t", "L", 4, [read("id", 5)]))], "L");
    expect(tk).toEqual({ key: "id", reason: "ok", at: { path: "a.txt", line: 5 } });
  });

  it("gathers across templates: one reads id (a.txt line 3), one reads nothing relevant", () => {
    const tk = templateKeyFor([
      T("b.txt", loop("s", "L", 1, [read("name", 2)])),
      T("a.txt", loop("s", "L", 2, [read("id", 3)])),
    ], "L");
    expect(tk).toEqual({ key: "id", reason: "ok", at: { path: "a.txt", line: 3 } });
  });

  it("two templates reading different keys give both", () => {
    const tk = templateKeyFor([
      T("a.txt", loop("s", "L", 1, [read("id", 2)])),
      T("b.txt", loop("s", "L", 1, [read("map_section", 2)])),
    ], "L");
    expect(tk).toEqual({ key: null, reason: "both", at: { path: "a.txt", line: 2 } });
  });
});

describe("templateKeyFor: the real templates", () => {
  // grep -o '\bmap_section\.[A-Za-z_]*' <fixture> | sort | uniq -c, per fixture: the hns-v2, pokefirered and pokeemerald
  // templates have `map_section.id` reads and never `map_section.map_section`; modern-emerald and the subject have
  // `map_section.map_section` (3 each) and never `map_section.id`.
  it.each([
    ["hns-v2", ["region_map_sections.constants.json.txt", "region_map_sections.json.txt"], "map_sections", "id"],
    ["hns-v2", ["region_map_sections.constants.json.txt", "region_map_sections.json.txt"], "hns_map_sections", "id"],
    ["pokefirered", ["region_map_sections.constants.json.txt", "region_map_sections.entries.json.txt", "region_map_sections.strings.json.txt"], "map_sections", "id"],
    ["pokeemerald", ["region_map_sections.constants.json.txt", "region_map_sections.json.txt"], "map_sections", "id"],
    ["subject", ["region_map_sections.json.txt"], "map_sections", "map_section"],
    ["modern-emerald", ["region_map_sections.json.txt"], "map_sections", "map_section"],
  ] as const)("%s reads %s over %s -> %s", (engine, names, listKey, key) => {
    const tk = templateKeyFor(templatesOf(engine, [...names]), listKey);
    expect(tk.key).toBe(key);
    expect(tk.reason).toBe("ok");
  });

  it("reports the first read's template and line (hns-v2 constants: map_sections id at 12, hns_map_sections id at 18)", () => {
    // grep -n "map_section.id" hns-v2/region_map_sections.constants.json.txt -> 12, 18, 20, 51; loops: map_sections 10-14 and 50-52, hns_map_sections 16-22
    const templates = templatesOf("hns-v2", ["region_map_sections.constants.json.txt", "region_map_sections.json.txt"]);
    expect(templateKeyFor(templates, "map_sections").at).toEqual({ path: "region_map_sections.constants.json.txt", line: 12 });
    expect(templateKeyFor(templates, "hns_map_sections").at).toEqual({ path: "region_map_sections.constants.json.txt", line: 18 });
  });

  it("the subject's first map_section read is on line 6", () => {
    expect(templateKeyFor(templatesOf("subject", ["region_map_sections.json.txt"]), "map_sections").at)
      .toEqual({ path: "region_map_sections.json.txt", line: 6 });
  });

  it("the subject's template has no loop over a list it does not name", () => {
    expect(templateKeyFor(templatesOf("subject", ["region_map_sections.json.txt"]), "hns_map_sections"))
      .toEqual({ key: null, reason: "no-loop", at: null });
  });
});

describe("applyTemplateKey", () => {
  const JSON_PATH = "src/data/region_map/region_map_sections.json";
  const TEMPLATE_PATH = "src/data/region_map/region_map_sections.json.txt";
  const list = (idKey: SectionList["idKey"]): SectionList => ({ jsonKey: "map_sections", idKey, templateKey: null, entries: [] });
  const idTk = { key: "id" as const, reason: "ok" as const, at: { path: TEMPLATE_PATH, line: 17 } };
  const apply = (l: SectionList, tk: ReturnType<typeof templateKeyFor>, liveness: Liveness) => applyTemplateKey(l, tk, JSON_PATH, liveness);

  it("equal keys: templateKey set, no findings", () => {
    const r = apply(list("id"), idTk, "built");
    expect(r.list.templateKey).toBe("id");
    expect(r.list.jsonKey).toBe("map_sections");
    expect(r.findings).toEqual([]);
  });

  it("different keys and built: one KEY_TEMPLATE_MISMATCH defect whose fix names the template and its line", () => {
    const r = apply(list("map_section"), idTk, "built");
    expect(r.list.templateKey).toBe("id");
    expect(r.list.idKey).toBe("map_section");
    expect(r.findings).toHaveLength(1);
    const f = r.findings[0] as RegionMapFinding;
    expect(f).toMatchObject({ severity: "defect", code: "KEY_TEMPLATE_MISMATCH", path: JSON_PATH });
    expect(f.message).toContain("map_sections");
    expect(f.message).toContain('use the id key "map_section"');
    expect(f.message).toContain('the template reads "id"');
    expect(f.fix).toContain(TEMPLATE_PATH);
    expect(f.fix).toMatch(/\b17\b/);
  });

  it("the same mismatch is a defect when liveness is unknown", () => {
    expect(apply(list("map_section"), idTk, "unknown").findings.map(f => [f.code, f.severity]))
      .toEqual([["KEY_TEMPLATE_MISMATCH", "defect"]]);
  });

  it("the same mismatch is only a finding when the file is unreferenced", () => {
    const r = apply(list("map_section"), idTk, "unreferenced");
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({ severity: "finding", code: "KEY_TEMPLATE_MISMATCH", path: JSON_PATH });
    expect(r.list.templateKey).toBe("id");
  });

  it("works the other way round (template reads map_section, JSON uses id)", () => {
    const tk = { key: "map_section" as const, reason: "ok" as const, at: { path: TEMPLATE_PATH, line: 6 } };
    const r = apply(list("id"), tk, "built");
    expect(r.findings.map(f => [f.code, f.severity])).toEqual([["KEY_TEMPLATE_MISMATCH", "defect"]]);
    expect(r.list.templateKey).toBe("map_section");
  });

  it.each(["no-loop", "both", "neither"] as const)("unknown template key (%s): one TEMPLATE_KEY_UNKNOWN finding, templateKey null", reason => {
    const r = apply(list("id"), { key: null, reason, at: null }, "built");
    expect(r.list.templateKey).toBeNull();
    expect(r.findings).toHaveLength(1);
    const f = r.findings[0] as RegionMapFinding;
    expect(f).toMatchObject({ severity: "finding", code: "TEMPLATE_KEY_UNKNOWN", path: JSON_PATH, fix: null });
    expect(f.message).toContain("map_sections");
    expect(f.message).toContain(reason);
  });

  it("a list with no single id key (mixed or empty) gets the template key but no mismatch finding", () => {
    const r = apply(list(null), idTk, "built");
    expect(r.list.templateKey).toBe("id");
    expect(r.findings).toEqual([]);
  });
});
