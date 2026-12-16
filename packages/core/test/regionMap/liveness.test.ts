import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sourceLiveness } from "../../src/load/regionMap.js";

const fixture = (engine: string, name: string): string =>
  readFileSync(new URL(`../fixtures/regionMap/${engine}/${name}`, import.meta.url), "utf8");

const MAKEFILE =
  "AUTO_GEN_TARGETS += $(DATA_SRC_SUBDIR)/region_map/region_map_entries.h\n"
  + "$(DATA_SRC_SUBDIR)/region_map/region_map_entries.h: $(DATA_SRC_SUBDIR)/region_map/region_map_sections.json $(DATA_SRC_SUBDIR)/region_map/region_map_sections.json.txt\n"
  + "\t$(JSONPROC) $^ $@\n";

describe("sourceLiveness: whole-token matching", () => {
  it("a file named as a dependency is built", () => {
    expect(sourceLiveness("region_map_sections.json", [MAKEFILE])).toBe("built");
    expect(sourceLiveness("region_map_sections.json.txt", [MAKEFILE])).toBe("built");
  });

  it("a file the makefile does not name is unreferenced, even when its name shares a prefix", () => {
    expect(sourceLiveness("region_map_sections_johto.json", [MAKEFILE])).toBe("unreferenced");
    expect(sourceLiveness("region_map_sections.entries.json.txt", [MAKEFILE])).toBe("unreferenced");
  });

  it("the .json is not found inside a longer .json.txt token", () => {
    const onlyTemplate = "x: $(DATA_SRC_SUBDIR)/region_map/region_map_sections.json.txt\n";
    expect(sourceLiveness("region_map_sections.json", [onlyTemplate])).toBe("unreferenced");
    expect(sourceLiveness("region_map_sections.json.txt", [onlyTemplate])).toBe("built");
  });

  it("the name is not found as the tail of a longer file name", () => {
    expect(sourceLiveness("region_map_sections.json", ["x: old_region_map_sections.json\n"])).toBe("unreferenced");
    expect(sourceLiveness("region_map_sections.json", ["x: old-region_map_sections.json\n"])).toBe("unreferenced");
    expect(sourceLiveness("region_map_sections.json", ["x: old.region_map_sections.json\n"])).toBe("unreferenced");
    expect(sourceLiveness("region_map_sections.json", ["x: 2region_map_sections.json\n"])).toBe("unreferenced");
  });

  it("the name is not found as the head of a longer file name", () => {
    expect(sourceLiveness("region_map_sections.json", ["x: region_map_sections.json.bak\n"])).toBe("unreferenced");
    expect(sourceLiveness("region_map_sections.json", ["x: region_map_sections.json-old\n"])).toBe("unreferenced");
    expect(sourceLiveness("region_map_sections.json", ["x: region_map_sections.json_old\n"])).toBe("unreferenced");
  });

  it("a name followed by a rule colon, space, tab, quote or end of text is a token", () => {
    for (const text of [
      "region_map_sections.json: dep\n", "x: region_map_sections.json\ty\n", "x: \"region_map_sections.json\"\n",
      "x: region_map_sections.json", "(region_map_sections.json)", "x: $(D)/region_map_sections.json\n",
    ]) expect(sourceLiveness("region_map_sections.json", [text])).toBe("built");
  });
});

describe("sourceLiveness: comments, line endings, several makefiles", () => {
  it("a name only inside a whole-line # comment is unreferenced", () => {
    expect(sourceLiveness("region_map_sections.json", ["# x: region_map_sections.json\n"])).toBe("unreferenced");
    expect(sourceLiveness("region_map_sections.json", ["  # region_map_sections.json\n"])).toBe("unreferenced");
  });

  it("a name only inside a trailing # comment is unreferenced", () => {
    expect(sourceLiveness("region_map_sections.json", ["x: other.json # was region_map_sections.json\n"])).toBe("unreferenced");
  });

  it("a comment ends at the end of its line: a name on the next line is still found", () => {
    expect(sourceLiveness("region_map_sections.json", ["# a comment\nx: region_map_sections.json\n"])).toBe("built");
    expect(sourceLiveness("region_map_sections.json", ["# a comment\r\nx: region_map_sections.json\r\n"])).toBe("built");
  });

  it("a name before a trailing comment still counts", () => {
    expect(sourceLiveness("region_map_sections.json", ["x: region_map_sections.json # note\n"])).toBe("built");
  });

  it("a CRLF makefile works", () => {
    expect(sourceLiveness("region_map_sections.json", [MAKEFILE.replace(/\n/g, "\r\n")])).toBe("built");
    expect(sourceLiveness("region_map_sections.json.txt", [MAKEFILE.replace(/\n/g, "\r\n")])).toBe("built");
    expect(sourceLiveness("region_map_sections_johto.json", [MAKEFILE.replace(/\n/g, "\r\n")])).toBe("unreferenced");
  });

  it("two makefile texts: naming it in only the second is enough", () => {
    expect(sourceLiveness("region_map_sections.json", ["# nothing here\n", MAKEFILE])).toBe("built");
    expect(sourceLiveness("region_map_sections.json", [MAKEFILE, "# nothing here\n"])).toBe("built");
  });

  it("a name split across two makefile texts is not found", () => {
    expect(sourceLiveness("region_map_sections.json", ["x: region_map_", "sections.json\n"])).toBe("unreferenced");
  });

  it("no makefile text at all is unknown, but an empty text is a makefile that names nothing", () => {
    expect(sourceLiveness("region_map_sections.json", [])).toBe("unknown");
    expect(sourceLiveness("region_map_sections.json", [""])).toBe("unreferenced");
  });

  it("never returns included", () => {
    for (const texts of [[], [""], [MAKEFILE]]) {
      expect(sourceLiveness("region_map_sections.json", texts)).not.toBe("included");
    }
  });
});

describe("sourceLiveness: the real json_data_rules.mk files", () => {
  // grep -n "region_map_sections" subject/json_data_rules.mk -> line 11 names .json and .json.txt, nothing else
  // grep -n "region_map_sections" hns-v2/json_data_rules.mk -> line 5 (.json, .json.txt), line 11 (.json, .constants.json.txt)
  it("subject", () => {
    const mk = fixture("subject", "json_data_rules.mk");
    expect(sourceLiveness("region_map_sections.json", [mk])).toBe("built");
    expect(sourceLiveness("region_map_sections.json.txt", [mk])).toBe("built");
    expect(sourceLiveness("region_map_sections_johto.json", [mk])).toBe("unreferenced");
    expect(sourceLiveness("region_map_sections.constants.json.txt", [mk])).toBe("unreferenced");
  });

  it("hns-v2", () => {
    const mk = fixture("hns-v2", "json_data_rules.mk");
    expect(sourceLiveness("region_map_sections.json", [mk])).toBe("built");
    expect(sourceLiveness("region_map_sections.json.txt", [mk])).toBe("built");
    expect(sourceLiveness("region_map_sections.constants.json.txt", [mk])).toBe("built");
    expect(sourceLiveness("region_map_sections_johto.json", [mk])).toBe("unreferenced");
  });
});
