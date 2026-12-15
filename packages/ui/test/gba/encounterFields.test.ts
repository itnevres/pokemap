import { describe, expect, it } from "vitest";
import { gbaEncounterFields } from "../../src/gba/encounterFields.js";
import { gbaPayload } from "../shared/encounterFixtures.js";

const model = () => gbaEncounterFields.parse(gbaPayload());
const day = () => model().variants.find(v => v.id === "gRoute101")!;
const night = () => model().variants.find(v => v.id === "gRoute101_Night")!;

describe("gbaEncounterFields", () => {
  it("lists one variant per base label, suffix included", () => {
    expect(model().variants.map(v => v.label)).toEqual(["gRoute101", "gRoute101_Night"]);
  });

  it("copies the server's percent and marks only the slot beyond the weights unreachable", () => {
    const land = day().tables.find(t => t.id === "land_mons")!;
    expect(land.rows.map(r => [r.percent, r.unreachable])).toEqual([[60, false], [40, false], [null, true]]);
    expect(land.weightless).toBe(false);
  });

  it("a group without weights shows a blank percent column and no unreachable mark (E3)", () => {
    const land = night().tables[0]!;
    expect(land.weightless).toBe(true);
    expect(land.rows.map(r => [r.percent, r.unreachable])).toEqual([[null, false], [null, false]]);
  });

  it("fishing: three rods with boundaries at slots 0, 2 and 5, and per-rod percent wording", () => {
    const fishing = day().tables.find(t => t.id === "fishing_mons")!;
    expect(fishing.groups).toEqual([{ label: "Old Rod", from: 0, count: 2 }, { label: "Good Rod", from: 2, count: 3 }, { label: "Super Rod", from: 5, count: 5 }]);
    expect([fishing.rows[0]!.percent, fishing.rows[0]!.percentOf]).toEqual([70, "of Old Rod"]);
    expect([fishing.rows[2]!.percent, fishing.rows[2]!.percentOf]).toEqual([60, "of Good Rod"]);
    expect(fishing.rows[9]!.percentOf).toBe("of Super Rod");
  });

  it("builds slot, rate and addMethod bodies addressed by base label", () => {
    const land = night().tables[0]!;
    expect(land.slotBody(1, "min", 5)).toEqual({ op: "slot", baseLabel: "gRoute101_Night", method: "land_mons", slot: 1, field: "min_level", value: 5 });
    expect(land.slotBody(0, "max", 9)).toMatchObject({ field: "max_level" });
    expect(land.slotBody(0, "species", "SPECIES_WURMPLE")).toMatchObject({ field: "species", value: "SPECIES_WURMPLE" });
    expect(land.rate!.body(77)).toEqual({ op: "rate", baseLabel: "gRoute101_Night", method: "land_mons", value: 77 });
    expect(land.rate).toMatchObject({ value: 10, min: 0, max: 255 });
    const add = night().addable;
    expect(add.map(a => a.id)).toEqual(["water_mons"]);
    expect(add[0]!.body(4, "SPECIES_TENTACOOL", 20)).toEqual({ op: "addMethod", baseLabel: "gRoute101_Night", method: "water_mons", rate: 4, species: "SPECIES_TENTACOOL", level: 20 });
  });

  it("refuses a payload of the wrong shape", () => {
    expect(() => gbaEncounterFields.parse({ tables: [] })).toThrow(/unexpected shape/);
  });
});
