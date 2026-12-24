import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadGbcRegionMap } from "../../src/gbc/load/regionMap.js";
import type { RegionMapModel } from "../../src/regionMap/types.js";
import { writeTownMap } from "../helpers/gbcTownMap.js";

const LANDMARKS = "data/maps/landmarks.asm";
const CONSTANTS = "constants/landmark_constants.asm";
const FLYPOINTS = "data/maps/flypoints.asm";
const MAP_DATA = "constants/map_data_constants.asm";

const BASE: Record<string, string> = {
  [LANDMARKS]: `MACRO landmark
; x, y, name
	db \\1 + 8, \\2 + 16
	dw \\3
ENDM

Landmarks:
	table_width 4, Landmarks
	landmark  -8, -16, SpecialName
	landmark 140, 100, NewBarkTownName
	; landmark 1, 2, GoneName
	landmark 100,  80, Route30Name
	assert_table_length KANTO_LANDMARK
	landmark  52, 108, PalletTownName
	assert_table_length NUM_LANDMARKS

NewBarkTownName: db "NEW BARK<BSP>TOWN@"
Route30Name:     db "ROUTE 30@"
PalletTownName:  db "PALLET TOWN@"
SpecialName:     db "SPECIAL@"
`,
  [CONSTANTS]: `; Landmarks
	const_def
	const LANDMARK_SPECIAL
; Johto landmarks
	const LANDMARK_NEW_BARK_TOWN
	const LANDMARK_ROUTE_30
DEF KANTO_LANDMARK EQU const_value
	const LANDMARK_PALLET_TOWN
DEF NUM_LANDMARKS EQU const_value

	const_def $7f, -1
	const LANDMARK_EVENT
	const LANDMARK_GIFT
`,
  [FLYPOINTS]: `Flypoints:
; Johto
	db LANDMARK_NEW_BARK_TOWN, SPAWN_NEW_BARK
; Kanto
	db LANDMARK_PALLET_TOWN, SPAWN_PALLET
	db -1 ; end
	db LANDMARK_ROUTE_30, SPAWN_AFTER_END
`,
  [MAP_DATA]: `	const_def $10
	const UNRELATED
	const_def
; johto
DEF JOHTO_FLYPOINT EQU const_value
	const FLY_NEW_BARK
; kanto
DEF KANTO_FLYPOINT EQU const_value
	const FLY_PALLET
DEF NUM_FLYPOINTS EQU const_value
`,
  "main.asm": `INCLUDE "${LANDMARKS}"
INCLUDE "${CONSTANTS}"
INCLUDE "${MAP_DATA}"
; INCLUDE "${FLYPOINTS}"
`,
};

const roots: string[] = [];
afterAll(() => roots.forEach(r => rmSync(r, { recursive: true, force: true })));

/** A project of BASE with `edit` applied; a null edit removes the file. */
function load(edit: Record<string, string | null> = {}, eol = "\n"): RegionMapModel {
  const root = mkdtempSync(join(tmpdir(), "pokemap-gbcrm-"));
  roots.push(root);
  for (const [path, text] of Object.entries({ ...BASE, ...edit })) {
    if (text === null) continue;
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text.replace(/\n/g, eol));
  }
  writeTownMap(root);
  return loadGbcRegionMap(root);
}

const swap = (path: string, from: string, to: string): Record<string, string> => {
  const text = BASE[path]!;
  if (!text.includes(from)) throw new Error(`fixture has no "${from}"`);
  return { [path]: text.replace(from, to) };
};

const ids = (m: RegionMapModel, page: number, kind: string): string[] =>
  m.pages[page]!.items.filter(i => i.kind === kind).map(i => i.id);
const codes = (m: RegionMapModel): string[] => m.findings.map(f => `${f.severity}:${f.code}:${f.path}`);

describe("loadGbcRegionMap", () => {
  it("returns two 160 x 144 pages with their art and no findings", () => {
    const m = load();
    expect(m.family).toBe("gbc");
    expect(m.findings).toEqual([]);
    expect(m.pages.map(p => [p.id, p.label, p.widthPx, p.heightPx, p.art?.stem]))
      .toEqual([["Johto", "Johto", 160, 144, "johto"], ["Kanto", "Kanto", 160, 144, "kanto"]]);
  });

  it("keeps the source point of the New Bark Town row and derives the sprite position", () => {
    expect(load().pages[0]!.items[0]).toEqual({
      id: "LANDMARK_NEW_BARK_TOWN", label: "NEW BARK TOWN", kind: "landmark", rect: null,
      point: { x: 140, y: 100 },
      detail: { constant: "LANDMARK_NEW_BARK_TOWN", spriteX: 148, spriteY: 116, line: 10 },
    });
  });

  it("splits landmarks at KANTO_LANDMARK, leaves out the special row and a commented-out row", () => {
    const m = load();
    expect(ids(m, 0, "landmark")).toEqual(["LANDMARK_NEW_BARK_TOWN", "LANDMARK_ROUTE_30"]);
    expect(ids(m, 1, "landmark")).toEqual(["LANDMARK_PALLET_TOWN"]);
  });

  it("splits fly points at the flypoint constants, at their landmark's point, and stops at db -1", () => {
    const m = load();
    expect(ids(m, 0, "flypoint")).toEqual(["flypoint:0"]);
    expect(ids(m, 1, "flypoint")).toEqual(["flypoint:1"]);
    expect(m.pages[1]!.items.find(i => i.kind === "flypoint")).toEqual({
      id: "flypoint:1", label: "PALLET TOWN", kind: "flypoint", rect: null, point: { x: 52, y: 108 },
      detail: { landmark: "LANDMARK_PALLET_TOWN", spawn: "SPAWN_PALLET", line: 5 },
    });
  });

  it("keeps a negative coordinate as written", () => {
    const m = load(swap(LANDMARKS, "100,  80, Route30Name", "-4,  -2, Route30Name"));
    expect(m.pages[0]!.items[1]).toMatchObject({ point: { x: -4, y: -2 }, detail: { spriteX: 4, spriteY: 14 } });
  });

  it("reads CRLF files the same", () => {
    const crlf = load({}, "\r\n");
    expect(crlf.pages).toEqual(load().pages);
    expect(crlf.findings).toEqual([]);
  });

  it("lists each file read with its liveness and the SHA-256 of its bytes", () => {
    const m = load();
    expect(m.sources.filter(s => s.kind !== "art").map(s => [s.path, s.kind, s.liveness])).toEqual([
      [LANDMARKS, "landmarks", "included"],
      [CONSTANTS, "landmark-constants", "included"],
      [FLYPOINTS, "flypoints", "unreferenced"],
      [MAP_DATA, "flypoint-constants", "included"],
    ]);
    expect(m.sources[0]!.rawSha256).toBe(createHash("sha256").update(BASE[LANDMARKS]!).digest("hex"));
  });

  it("splits fly points by comments, and says so, when the constants cannot be resolved", () => {
    const m = load({ [MAP_DATA]: "; nothing here\n" });
    expect(ids(m, 0, "flypoint")).toEqual(["flypoint:0"]);
    expect(ids(m, 1, "flypoint")).toEqual(["flypoint:1"]);
    expect(codes(m)).toEqual([`finding:REGION_SPLIT_COMMENTS:${FLYPOINTS}`]);
    expect(m.findings[0]!.message).toContain("comments");
  });

  it("splits landmarks by comments when KANTO_LANDMARK is missing", () => {
    const m = load(swap(CONSTANTS, "DEF KANTO_LANDMARK EQU const_value", "; Kanto landmarks"));
    expect(ids(m, 1, "landmark")).toEqual(["LANDMARK_PALLET_TOWN"]);
    expect(codes(m)).toEqual([`finding:REGION_SPLIT_COMMENTS:${CONSTANTS}`]);
  });

  it("reports when neither constants nor comments give a region", () => {
    const m = load({
      [MAP_DATA]: "",
      [FLYPOINTS]: "\tdb LANDMARK_PALLET_TOWN, SPAWN_PALLET\n\tdb -1\n",
    });
    expect(ids(m, 1, "flypoint")).toEqual(["flypoint:0"]);
    expect(codes(m)).toEqual([`finding:REGION_SPLIT_UNRESOLVED:${FLYPOINTS}`]);
  });

  it("reports a constant without a row", () => {
    const m = load(swap(CONSTANTS, "DEF NUM_LANDMARKS", "\tconst LANDMARK_EXTRA\nDEF NUM_LANDMARKS"));
    expect(codes(m)).toEqual([`finding:LANDMARK_NO_ROW:${CONSTANTS}`]);
    expect(m.findings[0]!.message).toContain("LANDMARK_EXTRA");
    expect(ids(m, 0, "landmark")).toHaveLength(2);
  });

  it("reports a row without a constant", () => {
    const m = load(swap(LANDMARKS, "\tassert_table_length NUM_LANDMARKS", "\tlandmark 1, 2, Route30Name"));
    expect(codes(m)).toEqual([`finding:LANDMARK_NO_CONSTANT:${LANDMARKS}`]);
    expect(ids(m, 1, "landmark")).toEqual(["LANDMARK_PALLET_TOWN"]);
  });

  it("reports a fly point that names an unknown landmark", () => {
    const m = load(swap(FLYPOINTS, "LANDMARK_NEW_BARK_TOWN", "LANDMARK_NOWHERE"));
    expect(codes(m)).toEqual([`finding:FLYPOINT_UNKNOWN_LANDMARK:${FLYPOINTS}`]);
    expect(ids(m, 0, "flypoint")).toEqual([]);
    expect(ids(m, 1, "flypoint")).toEqual(["flypoint:1"]);
  });

  it("reports a missing name label and keeps the landmark", () => {
    const m = load(swap(LANDMARKS, 'Route30Name:     db "ROUTE 30@"\n', ""));
    expect(codes(m)).toEqual([`finding:LANDMARK_NAME_MISSING:${LANDMARKS}`]);
    expect(m.pages[0]!.items[1]).toMatchObject({ id: "LANDMARK_ROUTE_30", label: "Route30Name" });
  });

  it("matches rows by the constant's value, so const_skip does not shift the rows after it", () => {
    const m = load(swap(CONSTANTS, "const LANDMARK_ROUTE_30", "const_skip"));
    expect(codes(m)).toEqual([`finding:LANDMARK_NO_CONSTANT:${LANDMARKS}`]);
    expect(m.pages[1]!.items[0]).toMatchObject({ id: "LANDMARK_PALLET_TOWN", point: { x: 52, y: 108 } });
  });

  it("reports a missing name label on the special row too", () => {
    const m = load(swap(LANDMARKS, 'SpecialName:     db "SPECIAL@"\n', ""));
    expect(codes(m)).toEqual([`finding:LANDMARK_NAME_MISSING:${LANDMARKS}`]);
  });

  it("reports a row it cannot read without shifting the rows after it", () => {
    const m = load(swap(LANDMARKS, "landmark 140, 100, NewBarkTownName", "landmark 140,, NewBarkTownName"));
    // The fly point of the dropped row is reported too.
    expect(codes(m)).toEqual([`defect:UNSUPPORTED_SHAPE:${LANDMARKS}`, `finding:FLYPOINT_UNKNOWN_LANDMARK:${FLYPOINTS}`]);
    expect(ids(m, 0, "landmark")).toEqual(["LANDMARK_ROUTE_30"]);
  });

  it("reports a constants file it cannot count, without throwing", () => {
    const m = load(swap(CONSTANTS, "const_def\n", "const_def FOO\n"));
    expect(codes(m)).toEqual([`defect:UNSUPPORTED_SHAPE:${CONSTANTS}`]);
  });

  it.each([LANDMARKS, CONSTANTS, FLYPOINTS, MAP_DATA])("names a missing %s as a defect and loads the rest", path => {
    const m = load({ [path]: null });
    expect(codes(m).filter(c => c.startsWith("defect"))).toEqual([`defect:SOURCE_UNREADABLE:${path}`]);
    expect(codes(m).filter(c => c.includes("LANDMARK_NO") || c.includes("UNKNOWN"))).toEqual([]);
    expect(m.sources.map(s => s.path)).not.toContain(path);
    expect(m.pages).toHaveLength(2);
  });
});
