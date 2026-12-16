import { describe, expect, it } from "vitest";
import { parseSectionsJson } from "../../src/regionMap/sectionsJson.js";
import type { SectionEntry } from "../../src/regionMap/types.js";

const PATH = "src/data/region_map/region_map_sections.json";
const parse = (text: string) => parseSectionsJson(text, PATH);

const entry = (over: Partial<SectionEntry> & { index: number }): SectionEntry => ({
  idKey: null, id: null, name: null, x: null, y: null, width: null, height: null, extra: [], ...over,
});

const F1 = `{"map_sections":[{"map_section":"MAPSEC_A","name":"ALPHA","x":1,"y":2,"width":3,"height":4},{"map_section":"MAPSEC_B","name":"BETA","x":5,"y":6,"width":1,"height":1,"name_clone":true}]}`;
const F1_RESULT = {
  lists: [{
    jsonKey: "map_sections", idKey: "map_section", templateKey: null,
    entries: [
      entry({ index: 0, idKey: "map_section", id: "MAPSEC_A", name: "ALPHA", x: 1, y: 2, width: 3, height: 4 }),
      entry({ index: 1, idKey: "map_section", id: "MAPSEC_B", name: "BETA", x: 5, y: 6, width: 1, height: 1, extra: [["name_clone", true]] }),
    ],
  }],
  meta: [],
  findings: [],
};

describe("parseSectionsJson: well-formed files", () => {
  it("F1: a map_section list lifts the known fields and keeps the rest in extra", () => {
    expect(parse(F1)).toEqual(F1_RESULT);
  });

  it("F2: the same data with \"id\" keeps the id key and never normalises it", () => {
    const r = parse(F1.replace(/"map_section":/g, `"id":`));
    expect(r.findings).toEqual([]);
    expect(r.lists).toHaveLength(1);
    const l = r.lists[0]!;
    expect(l.idKey).toBe("id");
    expect(l.entries.map(e => [e.idKey, e.id])).toEqual([["id", "MAPSEC_A"], ["id", "MAPSEC_B"]]);
    expect(JSON.stringify(r)).not.toContain("map_section\"");
    for (const e of l.entries) expect(e.extra.map(([k]) => k)).not.toContain("map_section");
  });

  it("F3: leading non-list properties go to meta, in file order, untouched", () => {
    const r = parse(`{"guard_name":"G","table_name":"T","name_prefix":"sJ","map_sections":[{"map_section":"MAPSEC_A","name":"ALPHA"}]}`);
    expect(r.meta).toEqual([["guard_name", "G"], ["table_name", "T"], ["name_prefix", "sJ"]]);
    expect(r.lists.map(l => l.jsonKey)).toEqual(["map_sections"]);
    expect(r.findings).toEqual([]);
  });

  it("F4: two lists come back in file order with their own extras", () => {
    const r = parse(JSON.stringify({
      map_sections: [{ id: "MAPSEC_A", name: "A", in_hns: true }],
      hns_map_sections: [{ id: "MAPSEC_B", name: "B", region: "REGION_X" }],
    }));
    expect(r.lists.map(l => [l.jsonKey, l.idKey])).toEqual([["map_sections", "id"], ["hns_map_sections", "id"]]);
    expect(r.lists[0]!.entries[0]!.extra).toEqual([["in_hns", true]]);
    expect(r.lists[1]!.entries[0]!.extra).toEqual([["region", "REGION_X"]]);
    expect(r.meta).toEqual([]);
    expect(r.findings).toEqual([]);
  });

  it("F9: extra keeps every unlifted key in file order, lifted fields excluded", () => {
    const r = parse(`{"map_sections":[{"map_section":"M","region":"R","name":"N","x":1,"y":1,"width":1,"height":1,"in_hns":true}]}`);
    expect(r.lists[0]!.entries[0]).toEqual(entry({
      index: 0, idKey: "map_section", id: "M", name: "N", x: 1, y: 1, width: 1, height: 1,
      extra: [["region", "R"], ["in_hns", true]],
    }));
  });

  it("extra values are untouched (nested objects, arrays, null, numbers)", () => {
    const r = parse(`{"map_sections":[{"id":"I","a":null,"b":[1,{"c":2}],"d":{"e":"f"},"g":1.5}]}`);
    expect(r.lists[0]!.entries[0]!.extra).toEqual([["a", null], ["b", [1, { c: 2 }]], ["d", { e: "f" }], ["g", 1.5]]);
  });

  it("F11: a BOM plus CRLF line endings parse to the same result as F1", () => {
    const pretty = JSON.stringify(JSON.parse(F1), null, 2).replace(/\n/g, "\r\n");
    expect(parse("﻿" + pretty)).toEqual(F1_RESULT);
    expect(parse("﻿" + F1)).toEqual(F1_RESULT);
  });

  it("F12: a non-object array element is skipped but its index still counts", () => {
    const r = parse(`{"map_sections":[7,{"map_section":"M"}]}`);
    expect(r.lists[0]!.entries).toEqual([entry({ index: 1, idKey: "map_section", id: "M" })]);
    expect(r.findings).toEqual([]);
  });

  it("a list is any top-level array holding an object with a string id key; other arrays stay in meta", () => {
    const r = parse(`{"numbers":[1,2],"empty":[],"objects_without_id":[{"name":"x"}],"id_not_string":[{"id":5}],"real":[{"id":"I"}]}`);
    expect(r.lists.map(l => l.jsonKey)).toEqual(["real"]);
    expect(r.meta).toEqual([["numbers", [1, 2]], ["empty", []], ["objects_without_id", [{ name: "x" }]], ["id_not_string", [{ id: 5 }]]]);
  });
});

describe("parseSectionsJson: id keys", () => {
  it("F5: one entry per key makes the list mixed: idKey null, entries keep their own key, one KEY_MIXED defect", () => {
    const r = parse(`{"map_sections":[{"map_section":"MAPSEC_A"},{"id":"MAPSEC_B"}]}`);
    expect(r.lists[0]!.idKey).toBeNull();
    expect(r.lists[0]!.entries.map(e => [e.idKey, e.id])).toEqual([["map_section", "MAPSEC_A"], ["id", "MAPSEC_B"]]);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({ code: "KEY_MIXED", severity: "defect", path: PATH });
    expect(r.findings[0]!.message).toContain("map_section");
    expect(r.findings[0]!.message).toContain("id");
    expect(r.findings[0]!.fix).toEqual(expect.any(String));
  });

  it("F6: an entry carrying both keys has idKey null and id null, and the list is KEY_MIXED", () => {
    const r = parse(`{"map_sections":[{"map_section":"MAPSEC_A","id":"MAPSEC_A"}]}`);
    expect(r.lists).toHaveLength(1);
    expect(r.lists[0]!.entries[0]!.idKey).toBeNull();
    expect(r.lists[0]!.entries[0]!.id).toBeNull();
    expect(r.lists[0]!.idKey).toBeNull();
    expect(r.findings.map(f => [f.code, f.severity])).toEqual([["KEY_MIXED", "defect"]]);
  });

  it("a list that mixes keys reports KEY_MIXED once, not once per entry", () => {
    const r = parse(`{"map_sections":[{"id":"A"},{"map_section":"B"},{"id":"C"},{"map_section":"D"}]}`);
    expect(r.findings.filter(f => f.code === "KEY_MIXED")).toHaveLength(1);
  });

  it("F7: an entry with neither key gets one ENTRY_NO_ID finding naming the list and index; the list keeps its key", () => {
    const r = parse(`{"map_sections":[{"map_section":"MAPSEC_A"},{"name":"NO ID"}]}`);
    expect(r.lists[0]!.idKey).toBe("map_section");
    expect(r.lists[0]!.entries[1]).toEqual(entry({ index: 1, idKey: null, id: null, name: "NO ID" }));
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({ code: "ENTRY_NO_ID", severity: "finding", path: PATH });
    expect(r.findings[0]!.message).toContain("map_sections");
    expect(r.findings[0]!.message).toMatch(/\b1\b/);
  });

  it("two entries without an id give two ENTRY_NO_ID findings", () => {
    const r = parse(`{"map_sections":[{"name":"X"},{"id":"A"},{"name":"Y"}]}`);
    expect(r.findings.map(f => f.code)).toEqual(["ENTRY_NO_ID", "ENTRY_NO_ID"]);
    expect(r.findings[0]!.message).toMatch(/\b0\b/);
    expect(r.findings[1]!.message).toMatch(/\b2\b/);
  });

  it("F8: an id key with a non-string value does not count and stays in extra", () => {
    const r = parse(`{"map_sections":[{"id":5,"map_section":"MAPSEC_A","name":"N"}]}`);
    expect(r.lists[0]!.idKey).toBe("map_section");
    expect(r.lists[0]!.entries[0]).toEqual(entry({ index: 0, idKey: "map_section", id: "MAPSEC_A", name: "N", extra: [["id", 5]] }));
    expect(r.findings).toEqual([]);
  });
});

describe("parseSectionsJson: known fields of the wrong type", () => {
  it("F8: a string x stays in extra while a numeric height is lifted", () => {
    const r = parse(`{"map_sections":[{"x":"7","map_section":"M","height":2}]}`);
    expect(r.lists[0]!.entries[0]).toEqual(entry({ index: 0, idKey: "map_section", id: "M", x: null, height: 2, extra: [["x", "7"]] }));
  });

  it("wrong-typed fields stay in extra at their original positions, between the right-typed ones", () => {
    const r = parse(`{"map_sections":[{"x":"7","region":"R","map_section":"M","y":"8","name":9,"width":3}]}`);
    expect(r.lists[0]!.entries[0]).toEqual(entry({
      index: 0, idKey: "map_section", id: "M", name: null, x: null, y: null, width: 3, height: null,
      extra: [["x", "7"], ["region", "R"], ["y", "8"], ["name", 9]],
    }));
  });
});

describe("parseSectionsJson: unreadable or oddly shaped files", () => {
  it("F10: invalid JSON gives exactly one JSON_UNREADABLE defect and nothing else", () => {
    const r = parse(`{"map_sections": [`);
    expect(r.lists).toEqual([]);
    expect(r.meta).toEqual([]);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({ code: "JSON_UNREADABLE", severity: "defect", path: PATH });
    expect(r.findings[0]!.message.length).toBeGreaterThan(0);
    expect(r.findings[0]!.fix).toContain("region_map_sections.json");
  });

  it("empty text is unreadable too", () => {
    const r = parse("");
    expect(r.findings.map(f => [f.code, f.severity])).toEqual([["JSON_UNREADABLE", "defect"]]);
  });

  it("F10: an array root is a JSON_SHAPE finding with no lists", () => {
    const r = parse(`[ {"map_section":"M"} ]`);
    expect(r.lists).toEqual([]);
    expect(r.findings.map(f => [f.code, f.severity, f.path])).toEqual([["JSON_SHAPE", "finding", PATH]]);
  });

  it("F10: a number root is a JSON_SHAPE finding", () => {
    const r = parse(`42`);
    expect(r.lists).toEqual([]);
    expect(r.findings.map(f => [f.code, f.severity])).toEqual([["JSON_SHAPE", "finding"]]);
  });

  it("F10: an object with no list keeps every property in meta and gets one JSON_SHAPE finding", () => {
    const r = parse(`{"a": 1, "b": [1,2], "c": [{"name":"x"}]}`);
    expect(r.lists).toEqual([]);
    expect(r.meta).toEqual([["a", 1], ["b", [1, 2]], ["c", [{ name: "x" }]]]);
    expect(r.findings.map(f => [f.code, f.severity, f.path])).toEqual([["JSON_SHAPE", "finding", PATH]]);
  });

  it("F10: {} is one JSON_SHAPE finding", () => {
    const r = parse(`{}`);
    expect(r).toMatchObject({ lists: [], meta: [] });
    expect(r.findings.map(f => [f.code, f.severity])).toEqual([["JSON_SHAPE", "finding"]]);
  });
});
