// Plan 3 row 2c (spec H3): `patchMapHeader` over hand-written before/after fixtures taken from real PerfPlus `maps.asm` lines.
import { describe, expect, it } from "vitest";
import { MapsPatchError, patchMapHeader, type MapHeaderFields } from "../../../src/gbc/write/mapsPatch.js";

// The real macro head of data/maps/maps.asm. Its comment lines contain the words "map name" and must never be touched.
const H = [
  "MACRO map",
  String.raw`;\1: map name: for the MapAttributes pointer (see data/maps/attributes.asm)`,
  String.raw`;\2: tileset: a TILESET_* constant`,
  String.raw`;\3: environment: TOWN, ROUTE, INDOOR, CAVE, ENVIRONMENT_5, GATE, or DUNGEON`,
  String.raw`;\4: location: a LANDMARK_* constant`,
  String.raw`;\5: music: a MUSIC_* constant`,
  String.raw`;\6: phone service flag: TRUE to prevent phone calls`,
  String.raw`;\7: time of day: a PALETTE_* constant`,
  String.raw`;\8: fishing group: a FISHGROUP_* constant`,
  "\t" + String.raw`db BANK(\1_MapAttributes), \2, \3`,
  "\t" + String.raw`dw \1_MapAttributes`,
  "\t" + String.raw`db \4, \5`,
  "\t" + String.raw`dn \6, \7`,
  "\t" + String.raw`db \8`,
  "ENDM",
  "",
  "MapGroupPointers::",
  "",
].join("\n");

const F1_IN = "\tmap OlivineGym, TILESET_CHAMPIONS_ROOM, INDOOR, LANDMARK_OLIVINE_CITY, MUSIC_GYM, TRUE, PALETTE_DAY, FISHGROUP_SHORE\n";
const F1_OUT = "\tmap OlivineGym, TILESET_CHAMPIONS_ROOM, INDOOR, LANDMARK_OLIVINE_CITY, MUSIC_VIOLET_CITY, FALSE, PALETTE_DAY, FISHGROUP_SHORE\n";
const F2_IN = "\tmap RadioTower1F, TILESET_RADIO_TOWER, INDOOR, LANDMARK_RADIO_TOWER, RADIO_TOWER_MUSIC | MUSIC_GOLDENROD_CITY, TRUE, PALETTE_DAY, FISHGROUP_SHORE\n";
const F3_IN = "\tmap OlivineGym, TILESET_CHAMPIONS_ROOM, INDOOR, LANDMARK_OLIVINE_CITY, MUSIC_GYM, TRUE, PALETTE_DAY, FISHGROUP_SHORE ; gym\n";
const TIMS = "\tmap OlivineTimsHouse, TILESET_HOUSE, INDOOR, LANDMARK_OLIVINE_CITY, MUSIC_VIOLET_CITY, FALSE, PALETTE_DAY, FISHGROUP_SHORE\n";

function refusal(text: string, mapName: string, fields: MapHeaderFields): MapsPatchError {
  try { patchMapHeader(text, mapName, fields); }
  catch (error) {
    expect(error).toBeInstanceOf(MapsPatchError);
    return error as MapsPatchError;
  }
  throw new Error("expected patchMapHeader to refuse");
}

describe("patchMapHeader: hand-written fixtures", () => {
  it("F1 plain line: music (argument 4) and phone flag (argument 5) change, nothing else", () => {
    expect(patchMapHeader(H + F1_IN, "OlivineGym", { music: "MUSIC_VIOLET_CITY", phoneFlag: "FALSE" })).toBe(H + F1_OUT);
  });

  it("each field lands on its own argument (environment 2, landmark 3, palette 6, fishing group 7)", () => {
    const base = H + F1_IN;
    expect(patchMapHeader(base, "OlivineGym", { environment: "GATE" })).toBe(H + F1_IN.replace(", INDOOR,", ", GATE,"));
    expect(patchMapHeader(base, "OlivineGym", { landmark: "LANDMARK_ROUTE_30" })).toBe(H + F1_IN.replace("LANDMARK_OLIVINE_CITY", "LANDMARK_ROUTE_30"));
    expect(patchMapHeader(base, "OlivineGym", { palette: "PALETTE_NITE" })).toBe(H + F1_IN.replace("PALETTE_DAY", "PALETTE_NITE"));
    expect(patchMapHeader(base, "OlivineGym", { fishGroup: "FISHGROUP_POND" })).toBe(H + F1_IN.replace("FISHGROUP_SHORE", "FISHGROUP_POND"));
  });

  it("F2 compound music: replaced whole when music is requested", () => {
    expect(patchMapHeader(H + F2_IN, "RadioTower1F", { music: "MUSIC_VIOLET_CITY" })).toBe(
      H + "\tmap RadioTower1F, TILESET_RADIO_TOWER, INDOOR, LANDMARK_RADIO_TOWER, MUSIC_VIOLET_CITY, TRUE, PALETTE_DAY, FISHGROUP_SHORE\n");
  });

  it("F2 compound music: left byte-identical when another field changes", () => {
    expect(patchMapHeader(H + F2_IN, "RadioTower1F", { environment: "TOWN" })).toBe(
      H + "\tmap RadioTower1F, TILESET_RADIO_TOWER, TOWN, LANDMARK_RADIO_TOWER, RADIO_TOWER_MUSIC | MUSIC_GOLDENROD_CITY, TRUE, PALETTE_DAY, FISHGROUP_SHORE\n");
  });

  it("F3 comment tail: the fishing group changes and ` ; gym` stays", () => {
    expect(patchMapHeader(H + F3_IN, "OlivineGym", { fishGroup: "FISHGROUP_OCEAN" })).toBe(
      H + "\tmap OlivineGym, TILESET_CHAMPIONS_ROOM, INDOOR, LANDMARK_OLIVINE_CITY, MUSIC_GYM, TRUE, PALETTE_DAY, FISHGROUP_OCEAN ; gym\n");
  });

  it("F4 neighbours and the macro head are untouched: only one argument of one line changes", () => {
    const out = patchMapHeader(H + F1_IN + TIMS, "OlivineGym", { landmark: "LANDMARK_AZALEA_TOWN" });
    expect(out).toBe(H + "\tmap OlivineGym, TILESET_CHAMPIONS_ROOM, INDOOR, LANDMARK_AZALEA_TOWN, MUSIC_GYM, TRUE, PALETTE_DAY, FISHGROUP_SHORE\n" + TIMS);
    expect(out.startsWith(H)).toBe(true);
  });

  it("F4 the neighbour line can be edited alone too (same prefix, different map)", () => {
    expect(patchMapHeader(H + F1_IN + TIMS, "OlivineTimsHouse", { music: "MUSIC_GYM" })).toBe(H + F1_IN + TIMS.replace("MUSIC_VIOLET_CITY", "MUSIC_GYM"));
  });
});

describe("patchMapHeader: refusals (HEADER_UNSUPPORTED, naming the map)", () => {
  it("the same name twice in the file", () => {
    const e = refusal(H + F1_IN + F1_IN, "OlivineGym", { music: "MUSIC_VIOLET_CITY" });
    expect(e.code).toBe("HEADER_UNSUPPORTED");
    expect(e.message).toContain("OlivineGym");
  });

  it("a call with 7 arguments", () => {
    const e = refusal(H + "\tmap Short, TILESET_HOUSE, INDOOR, LANDMARK_OLIVINE_CITY, MUSIC_GYM, TRUE, PALETTE_DAY\n", "Short", { music: "MUSIC_VIOLET_CITY" });
    expect(e.code).toBe("HEADER_UNSUPPORTED");
    expect(e.message).toContain("Short");
  });

  it("a name with no call", () => {
    const e = refusal(H + F1_IN, "NoSuchMap", { music: "MUSIC_VIOLET_CITY" });
    expect(e.code).toBe("HEADER_UNSUPPORTED");
    expect(e.message).toContain("NoSuchMap");
  });
});

describe("patchMapHeader: byte equality", () => {
  it("a request equal to the current values returns the input unchanged", () => {
    const text = H + F2_IN + TIMS;
    const same = patchMapHeader(text, "RadioTower1F", {
      environment: "INDOOR", landmark: "LANDMARK_RADIO_TOWER", music: "RADIO_TOWER_MUSIC | MUSIC_GOLDENROD_CITY",
      phoneFlag: "TRUE", palette: "PALETTE_DAY", fishGroup: "FISHGROUP_SHORE",
    });
    expect(same).toBe(text);
  });

  it("an empty request returns the input unchanged", () => {
    const text = H + F1_IN + TIMS;
    expect(patchMapHeader(text, "OlivineGym", {})).toBe(text);
  });

  it("a CRLF copy of F1 keeps CRLF and changes only the arguments", () => {
    const crlf = (s: string) => s.replace(/\n/g, "\r\n");
    const out = patchMapHeader(crlf(H + F1_IN + TIMS), "OlivineGym", { music: "MUSIC_VIOLET_CITY", phoneFlag: "FALSE" });
    expect(out).toBe(crlf(H + F1_OUT + TIMS));
  });

  it("a file without a final newline keeps that state", () => {
    const text = H + F1_IN.slice(0, -1);
    const out = patchMapHeader(text, "OlivineGym", { music: "MUSIC_VIOLET_CITY", phoneFlag: "FALSE" });
    expect(out).toBe(H + F1_OUT.slice(0, -1));
    expect(out.endsWith("\n")).toBe(false);
  });
});
