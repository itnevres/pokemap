import { describe, expect, it } from "vitest";
import { parseGrassFile, parseWaterFile } from "../../../src/gbc/load/encounters.js";
import { patchGrassBlock, patchWaterBlock, WildPatchError, type TimeOfDay } from "../../../src/gbc/write/wildPatch.js";

const grass = `JohtoGrassWildMons:

\tdef_grass_wildmons SPROUT_TOWER_2F
\tdb 2 percent, 2 percent, 2 percent ; encounter rates: morn/day/nite
\t; morn
\tdb 3, RATTATA
\tdb 4, RATTATA
\tdb 5, RATTATA
\tdb 6, RATTATA
\tdb 7, RATTATA
\tdb 8, RATTATA
\tdb 9, RATTATA
\t; day
\tdb 3, RATTATA
\tdb 4, RATTATA
\tdb 5, RATTATA
\tdb 6, RATTATA
\tdb 7, RATTATA
\tdb 8, RATTATA
\tdb 9, RATTATA
\t; nite
\tdb 3, RATTATA ; first night slot
\tdb 4, RATTATA
\tdb 5, RATTATA
\tdb 6, RATTATA
\tdb 7, RATTATA
\tdb 8, RATTATA
\tdb 9, RATTATA
\tend_grass_wildmons

\tdb -1 ; end
`;
const nightAfter = `JohtoGrassWildMons:

\tdef_grass_wildmons SPROUT_TOWER_2F
\tdb 2 percent, 2 percent, 2 percent ; encounter rates: morn/day/nite
\t; morn
\tdb 3, RATTATA
\tdb 4, RATTATA
\tdb 5, RATTATA
\tdb 6, RATTATA
\tdb 7, RATTATA
\tdb 8, RATTATA
\tdb 9, RATTATA
\t; day
\tdb 3, RATTATA
\tdb 4, RATTATA
\tdb 5, RATTATA
\tdb 6, RATTATA
\tdb 7, RATTATA
\tdb 8, RATTATA
\tdb 9, RATTATA
\t; nite
\tdb 12, ZUBAT ; first night slot
\tdb 4, RATTATA
\tdb 5, RATTATA
\tdb 6, RATTATA
\tdb 7, RATTATA
\tdb 8, RATTATA
\tdb 9, RATTATA
\tend_grass_wildmons

\tdb -1 ; end
`;
const rateAfter = `JohtoGrassWildMons:

\tdef_grass_wildmons SPROUT_TOWER_2F
\tdb 2 percent, 17 percent, 2 percent ; encounter rates: morn/day/nite
\t; morn
\tdb 3, RATTATA
\tdb 4, RATTATA
\tdb 5, RATTATA
\tdb 6, RATTATA
\tdb 7, RATTATA
\tdb 8, RATTATA
\tdb 9, RATTATA
\t; day
\tdb 3, RATTATA
\tdb 4, RATTATA
\tdb 5, RATTATA
\tdb 6, RATTATA
\tdb 7, RATTATA
\tdb 8, RATTATA
\tdb 9, RATTATA
\t; nite
\tdb 3, RATTATA ; first night slot
\tdb 4, RATTATA
\tdb 5, RATTATA
\tdb 6, RATTATA
\tdb 7, RATTATA
\tdb 8, RATTATA
\tdb 9, RATTATA
\tend_grass_wildmons

\tdb -1 ; end
`;
const water = `WaterWildMons:

\tdef_water_wildmons RUINS_OF_ALPH_OUTSIDE
\tdb 2 percent ; encounter rate
\tdb 15, WOOPER
\tdb 20, QUAGSIRE
\tdb 15, QUAGSIRE
\tend_water_wildmons

\tdb -1 ; end
`;
const waterAfter = `WaterWildMons:

\tdef_water_wildmons RUINS_OF_ALPH_OUTSIDE
\tdb 9 percent ; encounter rate
\tdb 15, WOOPER
\tdb 24, WOOPER
\tdb 15, QUAGSIRE
\tend_water_wildmons

\tdb -1 ; end
`;
const mapId = "SPROUT_TOWER_2F";
const waterMap = "RUINS_OF_ALPH_OUTSIDE";
const times: TimeOfDay[] = ["morn", "day", "nite"];

function refusal(text: string, run: () => unknown, code: string): void {
  const before = text;
  try {
    run();
    expect.fail("Expected a refusal");
  } catch (error) {
    expect(error).toBeInstanceOf(WildPatchError);
    expect((error as WildPatchError).code).toBe(code);
  }
  expect(text).toBe(before);
}

function changedLines(before: string, after: string): number[] {
  const a = before.split("\n");
  const b = after.split("\n");
  expect(b).toHaveLength(a.length);
  return a.flatMap((line, i) => line === b[i] ? [] : [i]);
}

describe("lossless wild patches", () => {
  it("changes only a night slot or day rate, including in a multi-block table", () => {
    expect(patchGrassBlock(grass, mapId, { slots: [{ time: "nite", slot: 0, level: 12, species: "ZUBAT" }] })).toBe(nightAfter);
    expect(patchGrassBlock(grass, mapId, { rates: { day: 17 } })).toBe(rateAfter);
    const multi = `	def_grass_wildmons ROUTE_3
	db 2 percent, 2 percent, 2 percent ; encounter rates: morn/day/nite
	; morn
	db 3, RATTATA
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	; day
	db 3, RATTATA
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	; nite
	db 3, RATTATA
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	end_grass_wildmons

	def_grass_wildmons ROUTE_30
	db 2 percent, 2 percent, 2 percent ; encounter rates: morn/day/nite
	; morn
	db 3, RATTATA
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	; day
	db 3, RATTATA
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	; nite
	db 3, RATTATA
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	end_grass_wildmons

	db -1 ; end
`;
    const expected = `	def_grass_wildmons ROUTE_3
	db 2 percent, 17 percent, 2 percent ; encounter rates: morn/day/nite
	; morn
	db 3, RATTATA
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	; day
	db 3, RATTATA
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	; nite
	db 3, RATTATA
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	end_grass_wildmons

	def_grass_wildmons ROUTE_30
	db 2 percent, 2 percent, 2 percent ; encounter rates: morn/day/nite
	; morn
	db 3, RATTATA
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	; day
	db 3, RATTATA
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	; nite
	db 3, RATTATA
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	end_grass_wildmons

	db -1 ; end
`;
    expect(patchGrassBlock(multi, "ROUTE_3", { rates: { day: 17 } })).toBe(expected);
  });

  it("preserves water wrappers and blank lines", () => {
    expect(patchWaterBlock(water, waterMap, { rate: 9, slots: [{ slot: 1, level: 24, species: "WOOPER" }] })).toBe(waterAfter);
  });

  it("supports wrapper-free swarm blocks", () => {
    const swarm = `SwarmGrassWildMons:
	; Dunsparce swarm
	map_id SPROUT_TOWER_2F
	db 2 percent, 2 percent, 2 percent
	; morn
	db 3, RATTATA
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	; day
	db 3, RATTATA
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	; nite
	db 3, RATTATA ; first night slot
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	db -1 ; end
`;
    const expected = `SwarmGrassWildMons:
	; Dunsparce swarm
	map_id SPROUT_TOWER_2F
	db 2 percent, 2 percent, 2 percent
	; morn
	db 3, RATTATA
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	; day
	db 3, RATTATA
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	; nite
	db 12, ZUBAT ; first night slot
	db 4, RATTATA
	db 5, RATTATA
	db 6, RATTATA
	db 7, RATTATA
	db 8, RATTATA
	db 9, RATTATA
	db -1 ; end
`;
    expect(patchGrassBlock(swarm, mapId, { slots: [{ time: "nite", slot: 0, level: 12, species: "ZUBAT" }] }, { swarm: true })).toBe(expected);
    refusal(grass, () => patchGrassBlock(grass, mapId, {}, { swarm: true }), "BLOCK_NOT_FOUND");
  });

  it("preserves a missing terminator and its exact recorded defect", () => {
    const before = grass.replace("\tdb -1 ; end\n", "");
    const after = patchGrassBlock(before, mapId, { rates: { day: 17 } });
    expect(after).toBe(rateAfter.replace("\tdb -1 ; end\n", ""));
    expect(after).not.toContain("db -1");
    const original = parseGrassFile(before, "kanto_grass.asm");
    expect(original.defects).toHaveLength(1);
    expect(parseGrassFile(after, "kanto_grass.asm").defects).toEqual(original.defects);
  });

  it("preserves CRLF on every line", () => {
    const before = grass.replaceAll("\n", "\r\n");
    expect(patchGrassBlock(before, mapId, { rates: { day: 17 } })).toBe(rateAfter.replaceAll("\n", "\r\n"));
  });

  it("preserves empty and equal-value requests and applies the last duplicate", () => {
    expect(patchGrassBlock(grass, mapId, { rates: {}, slots: [] })).toBe(grass);
    expect(patchGrassBlock(grass, mapId, { rates: { day: 2 }, slots: [{ time: "nite", slot: 0, level: 3, species: "RATTATA" }] })).toBe(grass);
    expect(patchWaterBlock(water, waterMap, { rate: 2, slots: [{ slot: 0, level: 15, species: "WOOPER" }] })).toBe(water);
    expect(patchGrassBlock(grass, mapId, { slots: [{ time: "nite", slot: 0, level: 30 }, { time: "nite", slot: 0, level: 12, species: "ZUBAT" }] })).toBe(nightAfter);
  });

  it("rejects missing and duplicate blocks", () => {
    refusal(grass, () => patchGrassBlock(grass, "MISSING", {}), "BLOCK_NOT_FOUND");
    refusal(grass + grass, () => patchGrassBlock(grass + grass, mapId, {}), "WILD_UNSUPPORTED");
  });

  it.each([
    grass.replace("\tdb 9, RATTATA\n", ""),
    grass.replace("\tend_grass_wildmons", "\tdb 9, RATTATA\n\tend_grass_wildmons"),
    grass.replace("db 3, RATTATA", "db 3, RATTATA + 1"),
    grass.replace("2 percent, 2 percent, 2 percent", "2 percent + 1, 2 percent, 2 percent"),
    grass.replace("2 percent, 2 percent, 2 percent", "2 percent, 2 percent"),
    grass.replace("2 percent, 2 percent, 2 percent", "5, 2 percent, 2 percent"),
  ])("rejects malformed block structure without changing input", (text) => {
    refusal(text, () => patchGrassBlock(text, mapId, {}), "WILD_UNSUPPORTED");
  });

  it("reports map and one-based source line on malformed tokens", () => {
    const text = grass.replace("db 3, RATTATA", "db 3, RATTATA + 1");
    expect(() => patchGrassBlock(text, mapId, {})).toThrow(/SPROUT_TOWER_2F.*6|6.*SPROUT_TOWER_2F/);
  });

  it("rejects invalid indices and negative or fractional replacement numbers", () => {
    for (const slot of [-1, 7, 21, 0.5]) refusal(grass, () => patchGrassBlock(grass, mapId, { slots: [{ time: "morn", slot, level: 4 }] }), "WILD_UNSUPPORTED");
    for (const slot of [-1, 3]) refusal(water, () => patchWaterBlock(water, waterMap, { slots: [{ slot, level: 4 }] }), "WILD_UNSUPPORTED");
    for (const rate of [-1, 1.5]) refusal(water, () => patchWaterBlock(water, waterMap, { rate }), "WILD_UNSUPPORTED");
    expect(patchWaterBlock(water, waterMap, { rate: 101 })).toContain("101 percent");
  });

  it("preserves token spacing and ignores commented-out headers", () => {
    const before = "; def_water_wildmons RUINS_OF_ALPH_OUTSIDE\n" + water
      .replace("db 2 percent", "db   02   percent")
      .replace("db 15, WOOPER", "db  015 ,   WOOPER  ; keep this");
    expect(patchWaterBlock(before, waterMap, { rate: 2, slots: [{ slot: 0, level: 15 }] })).toBe(before);
    expect(patchWaterBlock(before, waterMap, { rate: 7, slots: [{ slot: 0, level: 16, species: "ZUBAT" }] }))
      .toBe(before.replace("02   percent", "7   percent").replace("015 ,   WOOPER", "16 ,   ZUBAT"));
  });

  it("requires exactly three slot rows in water blocks", () => {
    const short = water.replace("\tdb 15, QUAGSIRE\n", "");
    const long = water.replace("\tend_water_wildmons", "\tdb 10, WOOPER\n\tend_water_wildmons");
    for (const text of [short, long]) {
      refusal(text, () => patchWaterBlock(text, waterMap, { slots: [{ slot: 1, level: 21 }] }), "WILD_UNSUPPORTED");
      expect(() => patchWaterBlock(text, waterMap, {})).toThrow(/RUINS_OF_ALPH_OUTSIDE: line \d+/);
    }
    expect(patchWaterBlock(water, waterMap, { slots: [{ slot: 1, level: 21 }] })).toBe(water.replace("db 20, QUAGSIRE", "db 21, QUAGSIRE"));
  });

  it("200 seeded edits change precisely the selected tokens and parser fields", () => {
    let seed = 0x3b2026;
    const random = (limit: number): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed >>> 8) % limit;
    };
    const coverage = { grassRate: 0, grassSlot: 0, waterRate: 0, waterSlot: 0 };
    for (let iteration = 0; iteration < 200; iteration++) {
      const isGrass = random(2) === 0;
      const isRate = random(3) === 0;
      coverage[isGrass ? (isRate ? "grassRate" : "grassSlot") : (isRate ? "waterRate" : "waterSlot")]++;
      const value = 25 + random(70);
      const species = random(2) ? "ZUBAT" : "PIDGEY";
      if (isGrass) {
        const time = times[random(3)]!;
        const slot = random(7);
        const expected = parseGrassFile(grass, "fixture.asm");
        const line = isRate ? 3 : 5 + times.indexOf(time) * 8 + slot;
        const after = patchGrassBlock(grass, mapId, isRate ? { rates: { [time]: value } } : { slots: [{ time, slot, level: value, species }] });
        expect(changedLines(grass, after)).toEqual([line]);
        const originalLine = grass.split("\n")[line]!;
        const actualLine = after.split("\n")[line]!;
        if (isRate) {
          expected.entries[0]!.rates[time] = { raw: `${value} percent`, resolved: Math.floor(value * 255 / 100) };
          const parts = originalLine.split(",");
          parts[times.indexOf(time)] = parts[times.indexOf(time)]!.replace("2 percent", `${value} percent`);
          expect(actualLine).toBe(parts.join(","));
        } else {
          expected.entries[0]!.slots[time][slot] = { level: value, species };
          expect(actualLine).toBe(originalLine.replace(/db \d+, RATTATA/, `db ${value}, ${species}`));
        }
        expect(parseGrassFile(after, "fixture.asm")).toEqual(expected);
      } else {
        const slot = random(3);
        const expected = parseWaterFile(water, "fixture.asm");
        const line = isRate ? 3 : 4 + slot;
        const after = patchWaterBlock(water, waterMap, isRate ? { rate: value } : { slots: [{ slot, level: value, species }] });
        expect(changedLines(water, after)).toEqual([line]);
        const originalLine = water.split("\n")[line]!;
        if (isRate) {
          expected.entries[0]!.rate = { raw: `${value} percent`, resolved: Math.floor(value * 255 / 100) };
          expect(after.split("\n")[line]).toBe(originalLine.replace("2 percent", `${value} percent`));
        } else {
          expected.entries[0]!.slots[slot] = { level: value, species };
          expect(after.split("\n")[line]).toBe(originalLine.replace(/db \d+, \w+/, `db ${value}, ${species}`));
        }
        expect(parseWaterFile(after, "fixture.asm")).toEqual(expected);
      }
    }
    for (const count of Object.values(coverage)) expect(count).toBeGreaterThan(0);
  });
});

it("patches map_id water headers without selecting an unrelated map_id", () => {
  const swarm = `map_id ROUTE_3
 db 5 percent
 db 10, SPECIES_X
 db 10, SPECIES_X
 db 10, SPECIES_X
 db -1
`;
  const expected = `map_id ROUTE_3
 db 5 percent
 db 10, SPECIES_X
 db 12, SPECIES_X
 db 10, SPECIES_X
 db -1
`;
  expect(patchWaterBlock(swarm, "ROUTE_3", { slots: [{ slot: 1, level: 12 }] })).toBe(expected);
  const plain = `map_id UNRELATED
 def_water_wildmons ROUTE_3
 db 5 percent
 db 10, SPECIES_X
 db 10, SPECIES_X
 db 10, SPECIES_X
 end_water_wildmons
 db -1
`;
  const plainExpected = `map_id UNRELATED
 def_water_wildmons ROUTE_3
 db 5 percent
 db 10, SPECIES_X
 db 12, SPECIES_X
 db 10, SPECIES_X
 end_water_wildmons
 db -1
`;
  expect(patchWaterBlock(plain, "ROUTE_3", { slots: [{ slot: 1, level: 12 }] })).toBe(plainExpected);
});

it.each([
  ["def_water_wildmons ROUTE_3, EXTRA", "ROUTE_3", "water"],
  ["def_grass_wildmons ROUTE_1, EXTRA", "ROUTE_1", "grass"],
  ["map_id ROUTE_3, EXTRA", "ROUTE_3", "swarm"],
  ["def_water_wildmons ROUTE_3,", "ROUTE_3", "water"],
  ["def_grass_wildmons", "ROUTE_1", "grass"],
  ["map_id , ROUTE_3", "ROUTE_3", "swarm"],
])("refuses malformed header arguments: %s", (header, id, kind) => {
  const text = `; header fixture\n${header}\n`;
  const run = () => kind === "water"
    ? patchWaterBlock(text, id, {})
    : patchGrassBlock(text, id, {}, { swarm: kind === "swarm" });
  refusal(text, run, "WILD_UNSUPPORTED");
  expect(run).toThrow(/line 2/);
  expect(run).toThrow(header.includes(id) ? id : header);
  // The fixture has no body, so only the header check can produce this message (not "missing rates line").
  expect(run).toThrow(/exactly one non-empty header argument/);
});
