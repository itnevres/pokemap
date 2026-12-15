import { describe, expect, it } from "vitest";
import { gbcEncounterFields } from "../../src/gbc/encounterFields.js";
import { gbcPayload } from "../shared/encounterFixtures.js";

const model = (over?: Parameters<typeof gbcPayload>[0]) => gbcEncounterFields.parse(gbcPayload(over));

describe("gbcEncounterFields", () => {
  it("makes one variant per grass, swarm grass and water table, and none for fishing, headbutt, roam or contest (row 3i)", () => {
    expect(model().variants.map(v => v.label)).toEqual(["grass", "Swarm grass", "water"]);
  });

  it("grass keeps morn, day and nite as separate tabs with their own rows and rate", () => {
    const grass = model().variants[0]!;
    expect(grass.tables.map(t => t.tab!.id)).toEqual(["morn", "day", "nite"]);
    expect(grass.tables.map(t => t.rows[0]!.species)).toEqual(["PIDGEY", "PIDGEY", "HOOTHOOT"]);
    expect(grass.tables.map(t => t.rows[0]!.min)).toEqual([2, 3, 4]);
    expect(grass.tables.map(t => t.rate!.value)).toEqual([10, 10, 5]);
    expect(grass.tables[0]!.rows[0]).toMatchObject({ percent: 30, max: null, unreachable: false });
  });

  it("builds slot and rate bodies with the file, map id, kind and the table's time of day", () => {
    const grass = model().variants[0]!;
    const nite = grass.tables[2]!;
    expect(nite.slotBody(1, "level", 7)).toEqual({ op: "slot", file: "data/wild/johto_grass.asm", mapId: "ROUTE_29", kind: "grass", time: "nite", slot: 1, level: 7 });
    expect(nite.slotBody(0, "species", "RATTATA")).toEqual({ op: "slot", file: "data/wild/johto_grass.asm", mapId: "ROUTE_29", kind: "grass", time: "nite", slot: 0, species: "RATTATA" });
    expect(nite.rate!.body(12)).toEqual({ op: "rate", file: "data/wild/johto_grass.asm", mapId: "ROUTE_29", kind: "grass", time: "nite", percent: 12 });
    const swarm = model().variants[1]!.tables[0]!;
    expect(swarm.slotBody(0, "level", 9)).toMatchObject({ file: "data/wild/swarm_grass.asm", time: "morn" });
  });

  it("water has no time tab and its bodies carry no time", () => {
    const water = model().variants[2]!.tables[0]!;
    expect(water.tab).toBeUndefined();
    expect(water.slotBody(0, "level", 16)).toEqual({ op: "slot", file: "data/wild/johto_water.asm", mapId: "ROUTE_29", kind: "water", slot: 0, level: 16 });
    expect(water.rate!.body(3)).not.toHaveProperty("time");
  });

  it("a rate not spelled `N percent` is read only and keeps its source text", () => {
    const rate = model({ nullRate: true }).variants[0]!.tables[0]!.rate!;
    expect([rate.value, rate.rawText]).toEqual([null, "DEFAULT_RATE"]);
  });

  it("carries the unavailable flag and the defect text", () => {
    const m = model({ unavailable: true });
    expect(m.unavailable).toBe(true);
    expect(m.defects).toEqual(["data/wild/johto_grass.asm: row count is 20, expected 21"]);
  });
});
