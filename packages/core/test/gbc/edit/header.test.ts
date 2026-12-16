// Plan 3 row 2c (spec H4): staging one GBC header field as a whole-file `constEdits` entry for data/maps/maps.asm.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GBC_MAPS_ASM, readGbcHeader, setGbcHeaderField } from "../../../src/gbc/edit/header.js";
import { HeaderEditError, type HeaderErrorCode } from "../../../src/edit/header.js";
import { MapsPatchError } from "../../../src/gbc/write/mapsPatch.js";
import * as mapsPatch from "../../../src/gbc/write/mapsPatch.js";
import type { GbcHeaderOptions } from "../../../src/header/gbcOptions.js";
import type { GbcEditSession } from "../../../src/gbc/write/save.js";

const HEAD = "MACRO map\n" + String.raw`;\1: map name: for the MapAttributes pointer (see data/maps/attributes.asm)` + "\n" +
  "\tdb \\8\nENDM\n\nMapGroupPointers::\n\tdw MapGroup_Olivine\n\nMapGroup_Olivine:\n";
const GYM = "\tmap OlivineGym, TILESET_CHAMPIONS_ROOM, INDOOR, LANDMARK_OLIVINE_CITY, MUSIC_GYM, TRUE, PALETTE_DAY, FISHGROUP_SHORE\n";
const RADIO = "\tmap RadioTower1F, TILESET_RADIO_TOWER, INDOOR, LANDMARK_RADIO_TOWER, RADIO_TOWER_MUSIC | MUSIC_GOLDENROD_CITY, TRUE, PALETTE_DAY, FISHGROUP_SHORE\n";
const TIMS = "\tmap OlivineTimsHouse, TILESET_HOUSE, INDOOR, LANDMARK_OLIVINE_CITY, MUSIC_VIOLET_CITY, FALSE, PALETTE_DAY, FISHGROUP_SHORE\n";
const TEXT = HEAD + GYM + RADIO + TIMS;

// Hand-written option lists. LANDMARK_RADIO_TOWER is deliberately absent (a "hack constant" the file already holds),
// and the compound music expression is of course in no list.
const OPTIONS: GbcHeaderOptions = {
  environment: ["TOWN", "ROUTE", "INDOOR", "CAVE", "GATE"],
  landmark: ["LANDMARK_OLIVINE_CITY", "LANDMARK_AZALEA_TOWN"],
  music: ["MUSIC_GYM", "MUSIC_VIOLET_CITY", "MUSIC_GOLDENROD_CITY"],
  palette: ["PALETTE_AUTO", "PALETTE_DAY", "PALETTE_NITE"],
  fishingGroup: ["FISHGROUP_SHORE", "FISHGROUP_OCEAN"],
  phoneFlag: ["FALSE", "TRUE"],
};

type Session = Pick<GbcEditSession, "mapName" | "constEdits">;
let root: string;
const sessionFor = (mapName: string): Session => ({ mapName, constEdits: undefined });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pokemap-gbc-header-"));
  mkdirSync(join(root, "data/maps"), { recursive: true });
  writeFileSync(join(root, GBC_MAPS_ASM), TEXT);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

function refusal(session: Session, key: string, value: unknown): Error {
  try { setGbcHeaderField(root, session, key, value, OPTIONS); }
  catch (error) { return error as Error; }
  throw new Error("expected setGbcHeaderField to refuse");
}

describe("setGbcHeaderField: staging", () => {
  it("stages one whole-file constEdits entry: before is the disk text, after the patched text", () => {
    const s = sessionFor("OlivineGym");
    setGbcHeaderField(root, s, "music", "MUSIC_VIOLET_CITY", OPTIONS);
    expect(s.constEdits).toEqual([{ path: GBC_MAPS_ASM, before: TEXT, after: HEAD + GYM.replace("MUSIC_GYM", "MUSIC_VIOLET_CITY") + RADIO + TIMS }]);
  });

  it("each key edits its own argument (fishingGroup is the eighth argument, phoneFlag the sixth)", () => {
    const s = sessionFor("OlivineGym");
    setGbcHeaderField(root, s, "fishingGroup", "FISHGROUP_OCEAN", OPTIONS);
    setGbcHeaderField(root, s, "phoneFlag", "FALSE", OPTIONS);
    setGbcHeaderField(root, s, "environment", "GATE", OPTIONS);
    setGbcHeaderField(root, s, "landmark", "LANDMARK_AZALEA_TOWN", OPTIONS);
    setGbcHeaderField(root, s, "palette", "PALETTE_NITE", OPTIONS);
    const gym = "\tmap OlivineGym, TILESET_CHAMPIONS_ROOM, GATE, LANDMARK_AZALEA_TOWN, MUSIC_GYM, FALSE, PALETTE_NITE, FISHGROUP_OCEAN\n";
    expect(s.constEdits).toEqual([{ path: GBC_MAPS_ASM, before: TEXT, after: HEAD + gym + RADIO + TIMS }]);
  });

  it("a second edit replaces the one entry; before stays the disk text at first staging", () => {
    const s = sessionFor("OlivineGym");
    setGbcHeaderField(root, s, "music", "MUSIC_VIOLET_CITY", OPTIONS);
    writeFileSync(join(root, GBC_MAPS_ASM), TEXT + "; outside\n"); // a later disk change must not move the staged baseline
    setGbcHeaderField(root, s, "phoneFlag", "FALSE", OPTIONS);
    expect(s.constEdits).toHaveLength(1);
    expect(s.constEdits![0]!.before).toBe(TEXT);
    expect(s.constEdits![0]!.after).toBe(HEAD + GYM.replace("MUSIC_GYM", "MUSIC_VIOLET_CITY").replace("TRUE", "FALSE") + RADIO + TIMS);
  });

  it("setting every field back to the original removes the entry", () => {
    const s = sessionFor("OlivineGym");
    setGbcHeaderField(root, s, "music", "MUSIC_VIOLET_CITY", OPTIONS);
    setGbcHeaderField(root, s, "phoneFlag", "FALSE", OPTIONS);
    setGbcHeaderField(root, s, "music", "MUSIC_GYM", OPTIONS);
    expect(s.constEdits).toHaveLength(1);
    setGbcHeaderField(root, s, "phoneFlag", "TRUE", OPTIONS);
    expect(s.constEdits).toEqual([]);
  });

  it("other constEdits entries are kept", () => {
    const other = { path: "data/wild/fish.asm", before: "a", after: "b" };
    const s: Session = { mapName: "OlivineGym", constEdits: [other] };
    setGbcHeaderField(root, s, "music", "MUSIC_VIOLET_CITY", OPTIONS);
    expect(s.constEdits![0]).toBe(other);
    expect(s.constEdits!.map(e => e.path)).toEqual(["data/wild/fish.asm", GBC_MAPS_ASM]);
    setGbcHeaderField(root, s, "music", "MUSIC_GYM", OPTIONS);
    expect(s.constEdits).toEqual([other]);
  });

  it("replaces objects, never mutates them (undo snapshots hold the old array and entry)", () => {
    const s = sessionFor("OlivineGym");
    setGbcHeaderField(root, s, "music", "MUSIC_VIOLET_CITY", OPTIONS);
    const firstArray = s.constEdits!, firstEntry = firstArray[0]!, firstAfter = firstEntry.after;
    setGbcHeaderField(root, s, "phoneFlag", "FALSE", OPTIONS);
    expect(s.constEdits).not.toBe(firstArray);
    expect(firstArray).toEqual([{ path: GBC_MAPS_ASM, before: TEXT, after: firstAfter }]);
    expect(firstEntry.after).toBe(firstAfter);
    setGbcHeaderField(root, s, "music", "MUSIC_GYM", OPTIONS);
    setGbcHeaderField(root, s, "phoneFlag", "TRUE", OPTIONS);
    expect(firstArray).toHaveLength(1);
  });

  it("a compound-music map keeps its music when another field changes", () => {
    const s = sessionFor("RadioTower1F");
    setGbcHeaderField(root, s, "environment", "TOWN", OPTIONS);
    expect(s.constEdits![0]!.after).toBe(HEAD + GYM + RADIO.replace("INDOOR", "TOWN") + TIMS);
    expect(readGbcHeader(s.constEdits![0]!.after, "RadioTower1F")).toMatchObject({ music: "RADIO_TOWER_MUSIC | MUSIC_GOLDENROD_CITY", environment: "TOWN" });
  });

  it("a value equal to the map's current argument text is accepted even when it is in no list", () => {
    const s = sessionFor("RadioTower1F");
    setGbcHeaderField(root, s, "music", "RADIO_TOWER_MUSIC | MUSIC_GOLDENROD_CITY", OPTIONS);
    setGbcHeaderField(root, s, "landmark", "LANDMARK_RADIO_TOWER", OPTIONS);
    expect(s.constEdits ?? []).toEqual([]);
    // Changed away and back: the original hack value is still accepted and the entry goes.
    setGbcHeaderField(root, s, "music", "MUSIC_GOLDENROD_CITY", OPTIONS);
    setGbcHeaderField(root, s, "music", "RADIO_TOWER_MUSIC | MUSIC_GOLDENROD_CITY", OPTIONS);
    expect(s.constEdits).toEqual([]);
  });
});

describe("setGbcHeaderField: refusals leave the session untouched", () => {
  const cases: [string, unknown, HeaderErrorCode][] = [
    ["tileset", "TILESET_HOUSE", "UNKNOWN_KEY"],
    ["weather", "WEATHER_NONE", "UNKNOWN_KEY"],
    ["fishGroup", "FISHGROUP_OCEAN", "UNKNOWN_KEY"],
    ["phoneFlag", "MAYBE", "BAD_VALUE"],
    ["phoneFlag", true, "BAD_VALUE"],
    ["music", "", "BAD_VALUE"],
    ["music", 5, "BAD_VALUE"],
    ["environment", "INDOORS", "UNKNOWN_CONSTANT"],
  ];
  for (const [key, value, code] of cases) {
    it(`${key} = ${JSON.stringify(value)} is refused ${code}`, () => {
      const s = sessionFor("OlivineGym");
      setGbcHeaderField(root, s, "palette", "PALETTE_NITE", OPTIONS);
      const before = s.constEdits!, snapshot = structuredClone(before);
      const error = refusal(s, key, value);
      expect(error).toBeInstanceOf(HeaderEditError);
      expect((error as HeaderEditError).code).toBe(code);
      expect(s.constEdits).toBe(before);
      expect(s.constEdits).toEqual(snapshot);
    });
  }

  it("UNKNOWN_CONSTANT carries the closest matches", () => {
    const s = sessionFor("OlivineGym");
    const error = refusal(s, "music", "MUSIC_GYMM") as HeaderEditError;
    expect(error).toBeInstanceOf(HeaderEditError);
    expect(error.code).toBe("UNKNOWN_CONSTANT");
    expect(error.closest[0]).toBe("MUSIC_GYM");
    expect(s.constEdits).toBeUndefined();
  });

  it("a map with two calls is refused HEADER_UNSUPPORTED and nothing is staged", () => {
    writeFileSync(join(root, GBC_MAPS_ASM), TEXT + GYM);
    const s = sessionFor("OlivineGym");
    const error = refusal(s, "music", "MUSIC_VIOLET_CITY") as MapsPatchError;
    expect(error).toBeInstanceOf(MapsPatchError);
    expect(error.code).toBe("HEADER_UNSUPPORTED");
    expect(error.message).toContain("OlivineGym");
    expect(s.constEdits).toBeUndefined();
  });

  it("a patched text whose re-parse changes another map is refused GENERATED_UNREADABLE and nothing is staged", () => {
    const real = mapsPatch.patchMapHeader;
    vi.spyOn(mapsPatch, "patchMapHeader").mockImplementation((text, mapName, fields) =>
      real(text, mapName, fields).replace("MUSIC_VIOLET_CITY, FALSE", "MUSIC_GYM, FALSE")); // also touches OlivineTimsHouse
    const s = sessionFor("OlivineGym");
    const error = refusal(s, "music", "MUSIC_VIOLET_CITY") as HeaderEditError;
    expect(error).toBeInstanceOf(HeaderEditError);
    expect(error.code).toBe("GENERATED_UNREADABLE");
    expect(s.constEdits).toBeUndefined();
  });

  it("a patched text whose edited map does not read back as the intent is refused GENERATED_UNREADABLE", () => {
    const real = mapsPatch.patchMapHeader;
    vi.spyOn(mapsPatch, "patchMapHeader").mockImplementation((text, mapName, fields) =>
      real(text, mapName, fields).replace("PALETTE_DAY, FISHGROUP_SHORE\n\tmap Radio", "PALETTE_NITE, FISHGROUP_SHORE\n\tmap Radio"));
    const s = sessionFor("OlivineGym");
    expect((refusal(s, "music", "MUSIC_VIOLET_CITY") as HeaderEditError).code).toBe("GENERATED_UNREADABLE");
    expect(s.constEdits).toBeUndefined();
  });
});

describe("readGbcHeader", () => {
  it("reads the six fields of one map from maps.asm text, undefined for a missing map", () => {
    expect(readGbcHeader(TEXT, "OlivineTimsHouse")).toEqual({
      environment: "INDOOR", landmark: "LANDMARK_OLIVINE_CITY", music: "MUSIC_VIOLET_CITY",
      phoneFlag: "FALSE", palette: "PALETTE_DAY", fishingGroup: "FISHGROUP_SHORE",
    });
    expect(readGbcHeader(TEXT, "Nope")).toBeUndefined();
  });
});
