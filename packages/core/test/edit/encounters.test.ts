import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  addEncounterMethod, applyEncounterEdits, discardEncounterEdits, EncounterEditError,
  setEncounterRate, setEncounterSlot, stagedEncounters, type EncounterErrorCode,
} from "../../src/edit/encounters.js";
import { parseEncounters, speciesChances } from "../../src/load/encounters.js";
import type { EditSession } from "../../src/write/save.js";
import type { Project } from "../../src/project.js";
import { stubProject } from "../helpers/stubProject.js";
import * as jsonEdit from "../../src/write/jsonEdit.js";
import * as encounterLoad from "../../src/load/encounters.js";

// Hand-authored twelve-slot table. Reusing its text keeps the variants' layout identical.
const land = `{
            "encounter_rate": 20,
            "mons": [
              {
                "min_level": 5,
                "max_level": 5,
                "species": "SPECIES_X"
              },
              {
                "min_level": 5,
                "max_level": 5,
                "species": "SPECIES_X"
              },
              {
                "min_level": 5,
                "max_level": 5,
                "species": "SPECIES_X"
              },
              {
                "min_level": 5,
                "max_level": 5,
                "species": "SPECIES_X"
              },
              {
                "min_level": 5,
                "max_level": 5,
                "species": "SPECIES_X"
              },
              {
                "min_level": 5,
                "max_level": 5,
                "species": "SPECIES_X"
              },
              {
                "min_level": 5,
                "max_level": 5,
                "species": "SPECIES_X"
              },
              {
                "min_level": 5,
                "max_level": 5,
                "species": "SPECIES_X"
              },
              {
                "min_level": 5,
                "max_level": 5,
                "species": "SPECIES_X"
              },
              {
                "min_level": 5,
                "max_level": 5,
                "species": "SPECIES_X"
              },
              {
                "min_level": 5,
                "max_level": 5,
                "species": "SPECIES_X"
              },
              {
                "min_level": 5,
                "max_level": 5,
                "species": "SPECIES_X"
              }
            ]
          }`;
const fixtureText = `{
  "wild_encounter_groups": [
    {
      "label": "gWildMonHeaders",
      "for_maps": true,
      "fields": [
        {
          "type": "land_mons",
          "encounter_rates": [
            20,
            20,
            10,
            10,
            10,
            10,
            5,
            5,
            4,
            4,
            1,
            1
          ]
        },
        {
          "type": "water_mons",
          "encounter_rates": [
            60,
            30,
            5,
            4,
            1
          ]
        },
        {
          "type": "fishing_mons",
          "encounter_rates": [
            70,
            30,
            60,
            20,
            20,
            40,
            40,
            15,
            4,
            1
          ]
        }
      ],
      "encounters": [
        {
          "map": "MAP_ROUTE101",
          "base_label": "gRoute101",
          "land_mons": ${land}
        },
        {
          "map": "MAP_ROUTE101",
          "base_label": "gRoute101_Night",
          "land_mons": ${land.replace('"species": "SPECIES_X"', '"species": "SPECIES_NIGHT"')}
        },
        {
          "map": "MAP_ROUTE102",
          "base_label": "gRoute102",
          "land_mons": ${land}
        }
      ]
    },
    {
      "label": "Other",
      "encounters": [
        {
          "base_label": "gOther",
          "land_mons": ${land}
        }
      ]
    }
  ]
}
`;
// Hand-written insertion oracle, including all ten slots and the comma before the new member.
const fishingAddition = `,
          "fishing_mons": {
            "encounter_rate": 35,
            "mons": [
              {
                "min_level": 7,
                "max_level": 7,
                "species": "SPECIES_Y"
              },
              {
                "min_level": 7,
                "max_level": 7,
                "species": "SPECIES_Y"
              },
              {
                "min_level": 7,
                "max_level": 7,
                "species": "SPECIES_Y"
              },
              {
                "min_level": 7,
                "max_level": 7,
                "species": "SPECIES_Y"
              },
              {
                "min_level": 7,
                "max_level": 7,
                "species": "SPECIES_Y"
              },
              {
                "min_level": 7,
                "max_level": 7,
                "species": "SPECIES_Y"
              },
              {
                "min_level": 7,
                "max_level": 7,
                "species": "SPECIES_Y"
              },
              {
                "min_level": 7,
                "max_level": 7,
                "species": "SPECIES_Y"
              },
              {
                "min_level": 7,
                "max_level": 7,
                "species": "SPECIES_Y"
              },
              {
                "min_level": 7,
                "max_level": 7,
                "species": "SPECIES_Y"
              }
            ]
          }`;
const species = ["SPECIES_X", "SPECIES_Y", "SPECIES_NIGHT"];
const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture(text = fixtureText) {
  const root = mkdtempSync(join(tmpdir(), "pokemap-encounters-"));
  roots.push(root);
  mkdirSync(join(root, "src/data"), { recursive: true });
  const path = join(root, "src/data/wild_encounters.json");
  writeFileSync(path, text);
  const proj = stubProject({ paths: { root, wildEncountersJson: path } as Project["paths"] });
  // These operations only read/write the encounter and dirty fields of a session.
  const session = { isDirty: false } as EditSession;
  return { proj, session, path };
}
function output(session: EditSession) { return applyEncounterEdits(session.encounterEdits!); }
const slotArgs = { baseLabel: "gRoute101", method: "land_mons", slot: 0, field: "species", value: "SPECIES_Y" } as const;
const addArgs = { baseLabel: "gRoute102", method: "fishing_mons", rate: 35, species: "SPECIES_Y", level: 7 } as const;

// An independent line oracle: locate a variant by its label, count slot species
// lines, and replace only the field literal in that known slot's three lines.
function replaceSlot(text: string, label: string, slot: number, field: string, value: string | number): string {
  let active = false;
  let index = 0;
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.includes('"base_label":')) {
      active = lines[i]!.includes(`"${label}"`);
      index = 0;
    }
    if (!active || !lines[i]!.includes('"species":')) continue;
    if (index++ !== slot) continue;
    const at = field === "species" ? i : field === "min_level" ? i - 2 : i - 1;
    lines[at] = lines[at]!.replace(new RegExp(`("${field}": )("[^"]*"|[0-9]+)`), (_all, prefix: string) => prefix + JSON.stringify(value));
    return lines.join("\n");
  }
  throw new Error("oracle slot absent");
}

function refused(code: EncounterErrorCode, action: () => void, session: EditSession): void {
  const before = structuredClone(session);
  try { action(); throw new Error("expected refusal"); }
  catch (error) {
    expect(error).toBeInstanceOf(EncounterEditError);
    expect((error as EncounterEditError).code).toBe(code);
    if (code === "UNKNOWN_SPECIES") expect((error as EncounterEditError).closest.length).toBeGreaterThan(0);
  }
  expect(session).toEqual(before);
}

describe("GBA encounter staging", () => {
  it.each(["gRoute101", "gRoute101_Night"])("edits only slot zero of %s", (baseLabel) => {
    const { proj, session } = fixture();
    setEncounterSlot(proj, session, { ...slotArgs, baseLabel }, species);
    expect(output(session)).toBe(replaceSlot(fixtureText, baseLabel, 0, "species", "SPECIES_Y"));
    expect(session.isDirty).toBe(true);
  });

  it("replaces an existing edit and removes it when the value returns to the original", () => {
    const { proj, session } = fixture();
    setEncounterSlot(proj, session, { ...slotArgs, field: "max_level", value: 10 }, species);
    expect(output(session)).toBe(replaceSlot(fixtureText, "gRoute101", 0, "max_level", 10));
    setEncounterSlot(proj, session, { ...slotArgs, field: "max_level", value: 11 }, species);
    expect(session.encounterEdits!.edits).toHaveLength(1);
    expect(output(session)).toBe(replaceSlot(fixtureText, "gRoute101", 0, "max_level", 11));
    setEncounterSlot(proj, session, { ...slotArgs, field: "max_level", value: 5 }, species);
    expect(session.encounterEdits!.edits).toEqual([]);
    expect(output(session)).toBe(fixtureText);
    expect(stagedEncounters(session)).toBeUndefined();
  });

  it("re-setting an already staged slot keeps its edit in place instead of reordering the list", () => {
    const { proj, session } = fixture();
    setEncounterSlot(proj, session, { ...slotArgs, slot: 0, field: "max_level", value: 10 }, species);
    setEncounterSlot(proj, session, { ...slotArgs, slot: 1, field: "max_level", value: 11 }, species);
    const before = structuredClone(session.encounterEdits!.edits);
    expect(before).toHaveLength(2);
    // The same value again is a no-op for the payload, and the edit must not move to the end of the list.
    setEncounterSlot(proj, session, { ...slotArgs, slot: 0, field: "max_level", value: 10 }, species);
    expect(session.encounterEdits!.edits).toEqual(before);
  });

  it("writes encounter_rate and supports rate replacement and removal", () => {
    const { proj, session } = fixture();
    const args = { baseLabel: "gRoute101", method: "land_mons" as const, value: 255 };
    setEncounterRate(proj, session, args);
    expect(output(session)).toBe(fixtureText.replace('"encounter_rate": 20', '"encounter_rate": 255'));
    setEncounterRate(proj, session, { ...args, value: 0 });
    expect(session.encounterEdits!.edits).toHaveLength(1);
    expect(output(session)).toBe(fixtureText.replace('"encounter_rate": 20', '"encounter_rate": 0'));
    setEncounterRate(proj, session, { ...args, value: 20 });
    expect(output(session)).toBe(fixtureText);
    expect(session.encounterEdits!.edits).toEqual([]);
  });

  it("adds ten fishing slots with exact formatting and refuses a second add", () => {
    const { proj, session } = fixture();
    addEncounterMethod(proj, session, addArgs, species);
    const marker = `"base_label": "gRoute102",\n          "land_mons": ${land}`;
    const expected = fixtureText.replace(marker, marker + fishingAddition);
    expect(output(session)).toBe(expected);
    expect(session.encounterEdits!.edits).toEqual([]);
    const table = stagedEncounters(session)!.forMap("MAP_ROUTE102")[0]!.methods.fishing_mons!;
    expect(table.mons).toEqual(Array.from({ length: 10 }, () => ({ minLevel: 7, maxLevel: 7, species: "SPECIES_Y" })));
    refused("METHOD_EXISTS", () => addEncounterMethod(proj, session, addArgs, species), session);
    refused("METHOD_EXISTS", () => addEncounterMethod(proj, session, { ...addArgs, baseLabel: "gRoute101", method: "land_mons" }, species), session);
    refused("METHOD_NOT_ADDABLE", () => addEncounterMethod(proj, session, { ...addArgs, baseLabel: "gOther" }, species), session);
  });

  it("updates pending methods without producing scalar edits or changing their slot count", () => {
    const { proj, session } = fixture();
    addEncounterMethod(proj, session, addArgs, species);
    setEncounterSlot(proj, session, { ...slotArgs, baseLabel: "gRoute102", method: "fishing_mons", slot: 9, value: "SPECIES_X" }, species);
    setEncounterSlot(proj, session, { ...slotArgs, baseLabel: "gRoute102", method: "fishing_mons", slot: 9, field: "max_level", value: 9 }, species);
    setEncounterSlot(proj, session, { ...slotArgs, baseLabel: "gRoute102", method: "fishing_mons", slot: 9, field: "min_level", value: 8 }, species);
    setEncounterRate(proj, session, { baseLabel: "gRoute102", method: "fishing_mons", value: 50 });
    const marker = `"base_label": "gRoute102",\n          "land_mons": ${land}`;
    // Exact handwritten changes to the insertion oracle, independently of JsonEdit paths.
    const expectedAddition = fishingAddition.replace('"encounter_rate": 35', '"encounter_rate": 50')
      .replace(/"min_level": 7,\n                "max_level": 7,\n                "species": "SPECIES_Y"(?=\n              }\n)/,
        '"min_level": 8,\n                "max_level": 9,\n                "species": "SPECIES_X"');
    expect(output(session)).toBe(fixtureText.replace(marker, marker + expectedAddition));
    expect(session.encounterEdits!.edits).toEqual([]);
    expect(stagedEncounters(session)!.forMap("MAP_ROUTE102")[0]!.methods.fishing_mons!.mons).toHaveLength(10);
    refused("BAD_LEVEL_RANGE", () => setEncounterSlot(proj, session, { ...slotArgs, baseLabel: "gRoute102", method: "fishing_mons", slot: 9, field: "min_level", value: 10 }, species), session);
  });

  it("keeps original scalar paths valid after multiple inserts in the same entry", () => {
    const { proj, session } = fixture();
    addEncounterMethod(proj, session, addArgs, species);
    addEncounterMethod(proj, session, { ...addArgs, method: "water_mons", rate: 0, level: 1 }, species);
    setEncounterSlot(proj, session, { ...slotArgs, baseLabel: "gRoute102" }, species);
    const entries = stagedEncounters(session)!.forMap("MAP_ROUTE102");
    expect(entries[0]!.methods.water_mons!.mons).toEqual(Array.from({ length: 5 }, () => ({ minLevel: 1, maxLevel: 1, species: "SPECIES_Y" })));
    expect(entries[0]!.methods.land_mons!.mons[0]!.species).toBe("SPECIES_Y");
    expect(session.encounterEdits!.edits).toHaveLength(1);
    expect(session.encounterEdits!.inserts).toHaveLength(2);
  });

  it("preserves CRLF through inserted methods and subsequent scalar edits", () => {
    const source = fixtureText.replace(/\n/g, "\r\n");
    const { proj, session } = fixture(source);
    addEncounterMethod(proj, session, addArgs, species);
    setEncounterSlot(proj, session, slotArgs, species);
    const marker = `"base_label": "gRoute102",\n          "land_mons": ${land}`;
    const expected = replaceSlot(fixtureText.replace(marker, marker + fishingAddition), "gRoute101", 0, "species", "SPECIES_Y");
    expect(output(session)).toBe(expected.replace(/\n/g, "\r\n"));
  });

  it.each([false, true])("keeps sessions atomic on every refusal (already staged: %s)", (staged) => {
    const { proj, session } = fixture();
    if (staged) setEncounterSlot(proj, session, slotArgs, species);
    refused("UNKNOWN_SPECIES", () => setEncounterSlot(proj, session, { ...slotArgs, value: "SPECIES_XX" }, species), session);
    for (const value of [0, 101, 1.5, 6]) {
      refused("BAD_LEVEL_RANGE", () => setEncounterSlot(proj, session, { ...slotArgs, field: "min_level", value }, species), session);
    }
    for (const value of [-1, 256, 1.5]) {
      refused("BAD_RATE", () => setEncounterRate(proj, session, { baseLabel: "gRoute101", method: "land_mons", value }), session);
    }
    refused("VARIANT_NOT_FOUND", () => setEncounterSlot(proj, session, { ...slotArgs, baseLabel: "missing" }, species), session);
    refused("VARIANT_NOT_FOUND", () => setEncounterSlot(proj, session, { ...slotArgs, method: "water_mons" }, species), session);
    for (const slot of [12, -1, 1.5]) refused("SLOT_NOT_FOUND", () => setEncounterSlot(proj, session, { ...slotArgs, slot }, species), session);
    refused("METHOD_NOT_ADDABLE", () => addEncounterMethod(proj, session, { ...addArgs, baseLabel: "gOther" }, species), session);
    refused("UNKNOWN_SPECIES", () => addEncounterMethod(proj, session, { ...addArgs, species: "SPECIES_XX" }, species), session);
    refused("BAD_LEVEL_RANGE", () => addEncounterMethod(proj, session, { ...addArgs, level: 0 }, species), session);
    refused("BAD_RATE", () => addEncounterMethod(proj, session, { ...addArgs, rate: -1 }, species), session);
  });

  it("refuses ambiguous labels across groups and entries", () => {
    const { proj, session } = fixture(fixtureText.replace('"base_label": "gOther"', '"base_label": "gRoute101"'));
    refused("VARIANT_NOT_FOUND", () => setEncounterSlot(proj, session, slotArgs, species), session);
    expect(() => setEncounterSlot(proj, session, slotArgs, species)).toThrow(/ambiguous/);
  });

  it("checks level ordering against earlier pending edits", () => {
    const { proj, session } = fixture();
    setEncounterSlot(proj, session, { ...slotArgs, field: "max_level", value: 10 }, species);
    setEncounterSlot(proj, session, { ...slotArgs, field: "min_level", value: 9 }, species);
    expect(output(session)).toBe(replaceSlot(replaceSlot(fixtureText, "gRoute101", 0, "max_level", 10), "gRoute101", 0, "min_level", 9));
    refused("BAD_LEVEL_RANGE", () => setEncounterSlot(proj, session, { ...slotArgs, field: "max_level", value: 8 }, species), session);
  });

  it("does not revalidate an unchanged species absent from current options", () => {
    const { proj, session } = fixture();
    setEncounterSlot(proj, session, { ...slotArgs, value: "SPECIES_X" }, ["SPECIES_Y"]);
    expect(output(session)).toBe(fixtureText);
    setEncounterSlot(proj, session, { ...slotArgs, field: "max_level", value: 6 }, []);
    expect(output(session)).toBe(replaceSlot(fixtureText, "gRoute101", 0, "max_level", 6));
  });

  it("previews species chances without altering the other variant; discard leaves dirty ownership to caller", () => {
    const { proj, session } = fixture();
    expect(stagedEncounters(session)).toBeUndefined();
    const original = parseEncounters(fixtureText);
    setEncounterSlot(proj, session, slotArgs, species);
    const staged = stagedEncounters(session)!;
    expect(speciesChances(staged, "MAP_ROUTE101", "land_mons")!.find((chance) => chance.species === "SPECIES_Y"))
      .toEqual({ species: "SPECIES_Y", percent: 20, minLevel: 5, maxLevel: 5, slots: [0] });
    expect(staged.forMap("MAP_ROUTE101")[1]).toEqual(original.forMap("MAP_ROUTE101")[1]);
    discardEncounterEdits(session);
    expect(session.encounterEdits).toBeUndefined();
    expect(session.isDirty).toBe(true);
  });

  it("captures the file at first staging and never rereads it for later operations", () => {
    const { proj, session, path } = fixture();
    setEncounterSlot(proj, session, slotArgs, species);
    rmSync(path);
    setEncounterRate(proj, session, { baseLabel: "gRoute101", method: "land_mons", value: 35 });
    expect(output(session)).toBe(replaceSlot(fixtureText, "gRoute101", 0, "species", "SPECIES_Y").replace('"encounter_rate": 20', '"encounter_rate": 35'));
  });

  it("dry parse refuses valid but unintended output, malformed output and loader failures atomically", () => {
    const { proj, session } = fixture();
    const edit = vi.spyOn(jsonEdit, "editJson").mockImplementation((text) => text);
    refused("GENERATED_UNREADABLE", () => setEncounterSlot(proj, session, slotArgs, species), session);
    edit.mockReturnValue("{");
    refused("GENERATED_UNREADABLE", () => setEncounterRate(proj, session, { baseLabel: "gRoute101", method: "land_mons", value: 30 }), session);
    edit.mockRestore();
    const insert = vi.spyOn(jsonEdit, "insertObjectKey").mockImplementation((text) => text);
    refused("GENERATED_UNREADABLE", () => addEncounterMethod(proj, session, addArgs, species), session);
    insert.mockRestore();
    vi.spyOn(encounterLoad, "parseEncounters").mockImplementation(() => { throw new Error("loader failure"); });
    refused("GENERATED_UNREADABLE", () => setEncounterSlot(proj, session, slotArgs, species), session);
  });

  it("dry parse refuses output that changes an untouched part of the tree even when the touched entry is right", () => {
    const { proj, session } = fixture();
    const real = jsonEdit.editJson;
    vi.spyOn(jsonEdit, "editJson").mockImplementation((text, edits) => real(text, edits).replace('"gRoute102"', '"gRoute102x"'));
    refused("GENERATED_UNREADABLE", () => setEncounterSlot(proj, session, slotArgs, species), session);
  });

  it("seeded sequences preserve every byte outside the selected literal lines in both variants", () => {
    const { proj, session } = fixture();
    let seed = 123456789;
    const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed >>> 16; };
    let expected = fixtureText;
    const visited = new Set<string>();
    for (let step = 0; step < 180; step++) {
      const baseLabel = ["gRoute101", "gRoute101_Night"][next() % 2]!;
      const slot = next() % 12;
      const field = ["species", "min_level", "max_level"][next() % 3]! as "species" | "min_level" | "max_level";
      visited.add(`${baseLabel}:${field}`);
      // Independent safe ranges allow any ordering while exercising both level fields.
      const value = field === "species" ? species[next() % species.length]! : field === "min_level" ? 1 + next() % 5 : 5 + next() % 96;
      setEncounterSlot(proj, session, { baseLabel, method: "land_mons", slot, field, value }, species);
      expected = replaceSlot(expected, baseLabel, slot, field, value);
      expect(output(session), `seeded step ${step}`).toBe(expected);
    }
    expect(visited.size).toBe(6);
  });
});

describe("reader visibility and fieldless group regressions", () => {
  const duplicateGroups = `{
    "wild_encounter_groups": [
      {"label": "gWild", "encounters": [
        {"map": "MAP_A", "base_label": "gA", "land_mons": {
          "encounter_rate": 20,
          "mons": [{"species": "SPECIES_X", "min_level": 5, "max_level": 5}]
        }}
      ]},
      {"label": "gWild", "encounters": [
        {"map": "MAP_B", "base_label": "gB", "land_mons": {
          "encounter_rate": 30,
          "mons": [{"species": "SPECIES_X", "min_level": 6, "max_level": 7}]
        }}
      ]}
    ]
  }`;
  const args = { ...slotArgs, baseLabel: "gA" };

  it.each([false, true])("refuses a touched entry hidden by duplicate group labels (dirty: %s)", (dirty) => {
    const { proj, session } = fixture(duplicateGroups);
    session.isDirty = dirty;
    refused("GENERATED_UNREADABLE", () => setEncounterSlot(proj, session, args, species), session);
    expect(session.encounterEdits).toBeUndefined();
    expect(session.isDirty).toBe(dirty);
  });

  it("allows the same edit with distinct group labels", () => {
    const { proj, session } = fixture(duplicateGroups.replace('"label": "gWild"', '"label": "gFirst"'));
    setEncounterSlot(proj, session, args, species);
    expect(stagedEncounters(session)!.forMap("MAP_A", "gFirst")[0]!.methods.land_mons!.mons)
      .toEqual([{ species: "SPECIES_Y", minLevel: 5, maxLevel: 5 }]);
  });

  it("allows edits to the surviving group despite duplicate labels elsewhere", () => {
    const { proj, session } = fixture(duplicateGroups);
    setEncounterSlot(proj, session, { ...args, baseLabel: "gB" }, species);
    expect(stagedEncounters(session)!.forMap("MAP_B", "gWild")[0]!.methods.land_mons!.mons)
      .toEqual([{ species: "SPECIES_Y", minLevel: 6, maxLevel: 7 }]);
  });

  it("edits existing slots and rates without fields but refuses adding a method", () => {
    const { proj, session } = fixture(duplicateGroups.replace('"label": "gWild"', '"label": "gFirst"'));
    setEncounterSlot(proj, session, args, species);
    setEncounterRate(proj, session, { baseLabel: "gA", method: "land_mons", value: 45 });
    expect(stagedEncounters(session)!.forMap("MAP_A", "gFirst")[0]!.methods.land_mons)
      .toEqual({ encounterRate: 45, mons: [{ species: "SPECIES_Y", minLevel: 5, maxLevel: 5 }] });
    refused("METHOD_NOT_ADDABLE", () => addEncounterMethod(proj, session, { ...addArgs, baseLabel: "gA" }, species), session);
  });

  it("checks reader visibility for inserted methods too", () => {
    const { proj, session } = fixture(fixtureText.replace('"label": "Other"', '"label": "gWildMonHeaders"'));
    refused("GENERATED_UNREADABLE", () => addEncounterMethod(proj, session, addArgs, species), session);
    expect(session.encounterEdits).toBeUndefined();
  });

  it.each(["rate", "species", "min", "max", "count"])("rejects reader %s mismatches without losing prior staging", (field) => {
    const { proj, session } = fixture();
    setEncounterSlot(proj, session, slotArgs, species);
    const reader = parseEncounters(output(session));
    const table = reader.forMap("MAP_ROUTE101")[0]!.methods.land_mons!;
    // Model the next intended edit before corrupting one independent reader field.
    table.encounterRate = 35;
    if (field === "rate") table.encounterRate = 36;
    if (field === "species") table.mons[0]!.species = "SPECIES_X";
    if (field === "min") table.mons[0]!.minLevel = 4;
    if (field === "max") table.mons[0]!.maxLevel = 6;
    if (field === "count") table.mons.pop();
    vi.spyOn(encounterLoad, "parseEncounters").mockReturnValue(reader);
    refused("GENERATED_UNREADABLE", () => setEncounterRate(proj, session, {
      baseLabel: "gRoute101", method: "land_mons", value: 35,
    }), session);
  });

  it("allows edits to tables that carry extra keys the reader drops", () => {
    const extra = `{
      "wild_encounter_groups": [
        {"label": "gOnly", "encounters": [
          {"map": "MAP_A", "base_label": "gA", "land_mons": {
            "encounter_rate": 20, "note": "keep",
            "mons": [{"species": "SPECIES_X", "min_level": 5, "max_level": 5, "tag": "keep"}]
          }}
        ]}
      ]
    }`;
    const { proj, session } = fixture(extra);
    setEncounterRate(proj, session, { baseLabel: "gA", method: "land_mons", value: 30 });
    setEncounterSlot(proj, session, { ...slotArgs, baseLabel: "gA" }, species);
    const text = output(session);
    expect(text).toContain('"note": "keep"');
    expect(text).toContain('"tag": "keep"');
    expect(stagedEncounters(session)!.forMap("MAP_A", "gOnly")[0]!.methods.land_mons)
      .toEqual({ encounterRate: 30, mons: [{ species: "SPECIES_Y", minLevel: 5, maxLevel: 5 }] });
  });
});
