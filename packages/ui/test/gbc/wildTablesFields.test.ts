import { describe, expect, it } from "vitest";
import type { GbcEncounterEditorPayload } from "@pokemap/server/src/encounterPayload.js";
import { gbcWildTablesFields } from "../../src/gbc/wildTablesFields.js";
import type { WildTab, WildTablesModel } from "../../src/shared/wildTablesModel.js";
import { fishingGroup, gbcWildTablesPayload } from "../shared/wildTablesFixtures.js";

const parse = (edit?: (p: GbcEncounterEditorPayload) => void): WildTablesModel => {
  const payload = gbcWildTablesPayload();
  edit?.(payload);
  return gbcWildTablesFields.parse(payload);
};
/** The tab with this id, narrowed; throws when the model has none. */
function tabOf<Id extends WildTab["id"]>(model: WildTablesModel, id: Id): Extract<WildTab, { id: Id }> {
  const tab = model.tabs.find(t => t.id === id);
  if (!tab) throw new Error(`no ${id} tab`);
  return tab as Extract<WildTab, { id: Id }>;
}

describe("gbcWildTablesFields", () => {
  it("makes one tab each for fishing, headbutt, roamers and contest, in that order", () => {
    expect(parse().tabs.map(t => t.label)).toEqual(["Fishing", "Headbutt", "Roamers", "Contest"]);
  });

  it("leaves out a tab whose payload table is absent", () => {
    const model = parse(p => { p.fishing = null; p.contest = { rows: [] }; p.roam = { rows: [] }; });
    expect(model.tabs.map(t => t.id)).toEqual(["treemon"]);
  });

  it("shows the map's fishing group first and the swarm group under its own heading with its own used-by line", () => {
    const groups = tabOf(parse(p => {
      p.swarmFishing = fishingGroup("FISHGROUP_SWARM", 4);
      p.sharing.swarmFishGroup = { name: "FISHGROUP_SWARM", usedBy: ["Route31"] };
    }), "fishing").groups;
    expect(groups.map(g => g.heading)).toEqual(["Fishing group FISHGROUP_SHORE", "Swarm fishing group FISHGROUP_SWARM"]);
    expect(groups.map(g => g.usedBy)).toEqual(["used by 2 maps: Route29, Route30", "used by 1 maps: Route31"]);
    expect(groups[1]!.chance.body(40)).toEqual({ op: "fishChance", groupIndex: 4, percent: 40 });
  });

  it("builds fishChance and fishTime bodies", () => {
    const group = tabOf(parse(), "fishing").groups[0]!;
    expect(group.chance.body(40)).toEqual({ op: "fishChance", groupIndex: 1, percent: 40 });
    const pair = group.timeGroups[0]!;
    expect(pair.day.species.body("GOLDUCK")).toEqual({ op: "fishTime", index: 2, day: { species: "GOLDUCK" } });
    expect(pair.day.level.body(14)).toEqual({ op: "fishTime", index: 2, day: { level: 14 } });
    expect(pair.nite.species.body("SLOWBRO")).toEqual({ op: "fishTime", index: 2, nite: { species: "SLOWBRO" } });
    expect(pair.nite.level.body(15)).toEqual({ op: "fishTime", index: 2, nite: { level: 15 } });
  });

  it("shows a fishing chance spelled any other way as source text, with no editor", () => {
    const group = tabOf(parse(p => { p.fishing!.chance = { raw: "DEFAULT_FISH_RATE", resolved: 128, percent: null }; }), "fishing").groups[0]!;
    expect(group.chance.value).toBeNull();
    expect(group.chance.rawText).toBe("DEFAULT_FISH_RATE");
  });

  it("sends a probability edit as the whole fishRod array in row order, the last row taking the remainder", () => {
    const old = tabOf(parse(), "fishing").groups[0]!.rods[0]!;
    // 70 / 30 edited to 80: the array must still sum to 100, so the last row becomes 20.
    expect(old.rows[0]!.percent!.body(80)).toEqual({ op: "fishRod", groupIndex: 1, rod: "old", probabilities: [80, 20] });
    const good = tabOf(parse(), "fishing").groups[0]!.rods[1]!;
    expect(good.rows[0]!.percent!.body(10)).toEqual({ op: "fishRod", groupIndex: 1, rod: "good", probabilities: [10, 40, 50] });
    expect(good.rows[1]!.percent!.body(30)).toEqual({ op: "fishRod", groupIndex: 1, rod: "good", probabilities: [40, 30, 30] });
  });

  it("sends species and level of a rod row as one slot", () => {
    const old = tabOf(parse(), "fishing").groups[0]!.rods[0]!;
    expect(old.rows[1]!.species!.body("SEAKING")).toEqual({ op: "fishRod", groupIndex: 1, rod: "old", slots: [{ index: 1, species: "SEAKING" }] });
    expect(old.rows[1]!.level!.body(9)).toEqual({ op: "fishRod", groupIndex: 1, rod: "old", slots: [{ index: 1, level: 9 }] });
  });

  it("the last probability is the remainder, not an editor (E14), and a list with a raw threshold has no editor at all", () => {
    const good = tabOf(parse(), "fishing").groups[0]!.rods[1]!;
    expect(good.rows[2]!.percent).toBeNull();
    expect(good.rows[2]!.percentText).toBe("20%");
    const raw = tabOf(parse(p => {
      p.fishing!.rods[0]!.rows[0] = { index: 0, percent: null, threshold: { raw: "DEFAULT_FISH_RATE", resolved: 178, percent: null }, species: "MAGIKARP", level: 5 };
    }), "fishing").groups[0]!.rods[0]!;
    expect(raw.rows.map(r => [r.percent, r.percentText])).toEqual([[null, "DEFAULT_FISH_RATE"], [null, "30%"]]);
    expect(raw.percentSum).toBeNull();
  });

  it("a rod row that reads a time group has no species or level of its own", () => {
    const row = tabOf(parse(), "fishing").groups[0]!.rods[1]!.rows[1]!;
    expect(row.timeGroup).toBe(2);
    expect(row.species).toBeNull();
    expect(row.level).toBeNull();
    expect(row.percent!.value).toBe(40);
  });

  it("builds treemonList bodies: the whole percents array for a percent, rows for species and level", () => {
    const common = tabOf(parse(), "treemon").tables[0]!.lists[0]!;
    expect(common.list).toBe("common");
    expect(common.rows[0]!.percent!.body(60)).toEqual({ op: "treemonList", setIndex: 2, list: "common", percents: [60, 30, 10] });
    expect(common.rows[1]!.percent!.body(10)).toEqual({ op: "treemonList", setIndex: 2, list: "common", percents: [50, 10, 40] });
    expect(common.rows[2]!.percent).toBeNull();
    expect(common.rows[1]!.species.body("SPINARAK")).toEqual({ op: "treemonList", setIndex: 2, list: "common", rows: [{ index: 1, species: "SPINARAK" }] });
    const rare = tabOf(parse(), "treemon").tables[0]!.lists[1]!;
    expect(rare.list).toBe("rare");
    expect(rare.rows[0]!.level.body(15)).toEqual({ op: "treemonList", setIndex: 2, list: "rare", rows: [{ index: 0, level: 15 }] });
    const rock = tabOf(parse(), "treemon").tables[1]!;
    expect(rock.lists.map(l => l.list)).toEqual(["common"]);
    expect(rock.lists[0]!.rows[0]!.percent!.body(70)).toEqual({ op: "treemonList", setIndex: 5, list: "common", percents: [70, 30] });
  });

  it("offers the payload's set constants and sends treemonMap for the table being changed", () => {
    const tables = tabOf(parse(), "treemon").tables;
    expect(tables.map(t => [t.kind, t.setConst, [...t.setOptions]])).toEqual([
      ["tree", "TREEMON_SET_CANYON", ["TREEMON_SET_CANYON", "TREEMON_SET_ROCK"]],
      ["rock", "TREEMON_SET_ROCK", ["TREEMON_SET_ROCK", "TREEMON_SET_CANYON"]],
    ]);
    expect(tables[0]!.setBody("TREEMON_SET_ROCK")).toEqual({ op: "treemonMap", table: "tree", setConst: "TREEMON_SET_ROCK" });
    expect(tables[1]!.setBody("TREEMON_SET_CANYON")).toEqual({ op: "treemonMap", table: "rock", setConst: "TREEMON_SET_CANYON" });
  });

  it("a set that yields nothing keeps its set select but has no lists", () => {
    const tree = tabOf(parse(p => { p.treemon.tree!.yieldsNothing = true; }), "treemon").tables[0]!;
    expect(tree.yieldsNothing).toBe(true);
    expect(tree.lists).toEqual([]);
    expect(tree.setOptions).toContain("TREEMON_SET_ROCK");
  });

  it("builds the roam body with the row's start map and jump index, and the datalist from the payload's roam rows", () => {
    const model = parse();
    const rows = tabOf(model, "roam").rows;
    expect(rows[0]!.jumps[1]!.target.value).toBe("ROUTE_31");
    expect(rows[0]!.jumps[1]!.target.body("ROUTE_32")).toEqual({ op: "roam", startMap: "ROUTE_29", jumpIndex: 1, mapId: "ROUTE_32" });
    expect(rows[1]!.jumps[0]!.target.body("ROUTE_31")).toEqual({ op: "roam", startMap: "ROUTE_30", jumpIndex: 0, mapId: "ROUTE_31" });
    expect(model.mapOptions).toEqual(["ROUTE_29", "ROUTE_30", "ROUTE_31"]);
  });

  it("builds contest bodies: percents without the catch-all row, the last rated row taking the remainder", () => {
    const rows = tabOf(parse(), "contest").rows;
    expect(rows[0]!.percent!.body(50)).toEqual({ op: "contest", percents: [50, 35, 15] });
    expect(rows[1]!.percent!.body(20)).toEqual({ op: "contest", percents: [40, 20, 40] });
    expect(rows[2]!.percent).toBeNull();
    expect(rows[3]!.percent).toBeNull();
    expect(rows[3]!.percentText).toBe("catch-all");
    expect(rows[1]!.species.body("BUTTERFREE")).toEqual({ op: "contest", rows: [{ index: 1, species: "BUTTERFREE" }] });
    expect(rows[0]!.minLevel.body(12)).toEqual({ op: "contest", rows: [{ index: 0, minLevel: 12 }] });
    expect(rows[0]!.maxLevel.body(18)).toEqual({ op: "contest", rows: [{ index: 0, maxLevel: 18 }] });
  });

  it("renders the E9 used-by lines before any edit, from sharing alone", () => {
    const model = parse();
    const fishing = tabOf(model, "fishing").groups[0]!;
    expect(fishing.usedBy).toBe("used by 2 maps: Route29, Route30");
    expect(fishing.timeGroups[0]!.usedBy).toBe("used by 3 rod rows");
    const tables = tabOf(model, "treemon").tables;
    expect(tables[0]!.usedBy).toBe("used by 2 maps");
    expect(tables[0]!.sharesWith).toBe("shares data with set TREEMON_SET_CITY");
    expect(tables[1]!.usedBy).toBe("used by 1 maps");
    expect(tables[1]!.sharesWith).toBeNull();
    const roam = tabOf(model, "roam").rows;
    expect(roam[0]!.usedBy).toBe("also a jump target of 1 rows");
    expect(roam[1]!.usedBy).toBeNull();
  });

  it("carries the pending mark, the unavailable flag and the defect text", () => {
    expect(parse().pending).toBe(false);
    expect(parse(p => { p.pending = ["data/wild/fish.asm"]; }).pending).toBe(true);
    const broken = parse(p => {
      p.unavailable = true;
      p.defects = [{ file: "data/wild/fish.asm", message: "row count is 20, expected 21", kind: "build", fix: "restore the file" }];
    });
    expect(broken.unavailable).toBe(true);
    expect(broken.defects).toEqual(["data/wild/fish.asm: row count is 20, expected 21"]);
  });

  it("throws on a reply of the wrong shape", () => {
    expect(() => gbcWildTablesFields.parse({ mapName: "Route29" })).toThrow("unexpected shape");
  });
});
