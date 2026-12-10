import { readFileSync } from "node:fs";
import { canonicalTilesetPath } from "../../blockEdit/canonicalTilesetPath.js";
import type { Collision, GbcTileset, Metatile, PaletteMapEntry } from "../model/types.js";
import type { GbcCollisionInfoEntry } from "../wire.js";
import { norm } from "../../config/paths.js";
import { codeLines, stripMacroDefs, stripComment, matchCall, parseConstDefs, findDefEqu } from "./asm.js";
import { parseIncbins, parseIncludes } from "./incbin.js";
import { parseNum } from "./map.js";
import { assertInsideRoot } from "./pathGuard.js";
import { readShadesPng } from "./png.js";

/**
 * `_metatiles.bin` is headerless: 16-byte records, each a 4x4 grid of tile
 * ids, row-major, no attribute bits (GBC format findings §3.2). The
 * per-tileset metatile count is `buf.length / 16` and is NOT a constant --
 * measured 40 (forest), 64 (most) or 128 (johto/johto_modern/kanto/
 * battle_tower_outside/unused_johto). Never derive the count from collision
 * data; `forest_collision.asm` has 64 lines for only 40 metatiles.
 *
 * Task 5 extends this file with palette-map and collision loading.
 */
export function parseMetatiles(buf: Buffer, source: string = "<metatiles>"): Metatile[] {
  if (buf.length % 16 !== 0) {
    throw new Error(`parseMetatiles: ${source}: buffer length ${buf.length} is not a multiple of 16`);
  }
  const out: Metatile[] = new Array(buf.length / 16);
  for (let i = 0; i < out.length; i++) {
    out[i] = { tiles: [...buf.subarray(i * 16, i * 16 + 16)] };
  }
  return out;
}

/**
 * The exact inverse of `parseMetatiles`. Refuses (throws, naming the
 * metatile index) a record whose `tiles` is not exactly 16 entries, and
 * refuses (throws, naming the metatile and tile index and value) any tile id
 * that is not an integer 0-255, rather than masking or truncating it.
 */
export function encodeMetatiles(ms: Metatile[]): Buffer {
  const buf = Buffer.alloc(ms.length * 16);
  ms.forEach((m, i) => {
    if (m.tiles.length !== 16) {
      throw new Error(`metatile ${i}: tiles.length ${m.tiles.length} !== 16`);
    }
    m.tiles.forEach((t, j) => {
      if (!Number.isInteger(t) || t < 0 || t > 255) {
        throw new Error(`metatile ${i} tile ${j}: ${t} is not an integer 0-255`);
      }
      buf[i * 16 + j] = t;
    });
  });
  return buf;
}

// `parseConstDefs` moved to `asm.ts` (code-quality review, Task 6 fix round
// 2) -- it grew from a `TILESET_*`/`PAL_BG_*`-only parser into a generic
// RGBDS-enum primitive `palette.ts` also uses for unrelated domains
// (environment/palette/clock-time enums), so it now lives alongside the
// other shared RGBDS-line primitives in `asm.ts`. Imported above.

/**
 * `data/tilesets.asm`'s `Tilesets::` table: each `tileset <Name>` call, in
 * source order. Table index i is `TILESET_*` value i (index 0, "Tileset0",
 * has no matching constant since `const_def 1` starts at 1 -- Tileset0 is
 * reached only by table index / by name, mirroring the real corpus where it
 * aliases Johto). The `MACRO tileset ... ENDM` definition itself is skipped
 * by `stripMacroDefs`, so its own `\1GFX` etc. never look like a real call.
 */
export function parseTilesetsTable(text: string): string[] {
  const out: string[] = [];
  for (const line of stripMacroDefs(text)) {
    const t = matchCall(line, "tileset");
    if (t) out.push(t[0]!);
  }
  return out;
}

const TILEPAL_NAMES = 8;
/** Tile ids 0x00-0x5F (96), then the 0x60-0x7F (32) filler, then 0x80-0xDF (96) -- 224 total (GBC format findings §3.4 step 6). */
const PALETTE_MAP_TILE_COUNT = 224;

type PalMapPhase = "low" | "reptStart" | "reptDb" | "reptEnd" | "high" | "done";

/**
 * `gfx/tilesets/<name>_palette_map.asm`: 12 `tilepal 0, <8 names>` lines
 * (tiles $00-$5F), then `rept 16 / db $ff / endr` (tiles $60-$7F, no
 * palette entry), then 12 `tilepal 1, <8 names>` lines (tiles $80-$DF) --
 * every one of the 37 real files has exactly this shape, and Task 5 spec
 * review Issue 1 found that a merely-224-total check silently accepts real
 * deviations (extra/missing tilepal lines, swapped blocks, filler in the
 * wrong place, an out-of-range bank) and produces wrong `pngTileIndex`
 * results. This is therefore a strict phase machine, not a bag of counts:
 * exactly 12 bank-0 `tilepal` lines, then exactly `rept 16` / `db $ff` /
 * `endr`, then exactly 12 bank-1 `tilepal` lines, then nothing else.
 *
 * Each `tilepal` line's 8 names map 1:1, in source order, to its 8 tile ids
 * (verified against the `dn`/`shift` macro expansion: pair (\2,\3) ->
 * low/high nibble of one byte -> tiles 2k/2k+1, so listing the names in
 * order already gives the right tile assignment without redoing the nibble
 * packing).
 *
 * Refuses (throws, naming `source` -- the palette-map file's repo-relative
 * path, or "<palette map>" for a caller with no file -- and the 1-based
 * line number) on any deviation: a `tilepal` line without exactly 8 names,
 * a `tilepal` bank other than the one its block requires (0 in the first
 * block, 1 in the second -- never merely "truthy"), an unknown
 * `PAL_BG_<name>`, a mis-shaped/missing `rept 16`/`db $ff`/`endr`, any
 * other unrecognized line, or a shape that doesn't end exactly on the 12th
 * bank-1 `tilepal` line.
 */
export function parsePaletteMap(
  text: string,
  palBg: Map<string, number>,
  source: string = "<palette map>",
): (PaletteMapEntry | null)[] {
  const entries: (PaletteMapEntry | null)[] = [];
  let phase: PalMapPhase = "low";
  let lowCount = 0;
  let highCount = 0;

  const fail = (lineIndex: number, msg: string): never => {
    throw new Error(`parsePaletteMap: ${source}:${lineIndex + 1}: ${msg}`);
  };

  for (const { lineIndex, text: rawLine } of codeLines(text)) {
    const stripped = stripComment(rawLine);
    if (stripped.trim() === "") continue;

    if (phase === "low" || phase === "high") {
      const tp = matchCall(rawLine, "tilepal");
      if (!tp) {
        throw fail(lineIndex, `expected a "tilepal" line (in the ${phase === "low" ? "first" : "second"} 12-line block), got "${stripped.trim()}"`);
      }
      const [bankStr, ...names] = tp;
      if (names.length !== TILEPAL_NAMES) {
        throw fail(lineIndex, `"tilepal" line has ${names.length} palette names, expected ${TILEPAL_NAMES}: "${stripped.trim()}"`);
      }
      const bank = parseNum(bankStr!);
      const expectedBank = phase === "low" ? 0 : 1;
      if (bank !== expectedBank) {
        throw fail(
          lineIndex,
          `"tilepal" bank is ${bank}, expected ${expectedBank} in the ${phase === "low" ? "first" : "second"} 12-line block: "${stripped.trim()}"`,
        );
      }
      for (const name of names) {
        const key = `PAL_BG_${name}`;
        const pal = palBg.get(key);
        if (pal === undefined) throw fail(lineIndex, `unknown palette name "${key}"`);
        entries.push({ bank, pal });
      }
      if (phase === "low") {
        lowCount++;
        if (lowCount === 12) phase = "reptStart";
      } else {
        highCount++;
        if (highCount === 12) phase = "done";
      }
      continue;
    }

    if (phase === "reptStart") {
      const rept = stripped.match(/^\s*rept\s+(\S+)/);
      if (!rept) throw fail(lineIndex, `expected "rept 16" (the $60-$7F filler), got "${stripped.trim()}"`);
      const n = parseNum(rept[1]!);
      if (n !== 16) throw fail(lineIndex, `"rept ${n}", expected "rept 16"`);
      phase = "reptDb";
      continue;
    }
    if (phase === "reptEnd") {
      if (!/^\s*endr\b/.test(stripped)) throw fail(lineIndex, `expected "endr", got "${stripped.trim()}"`);
      phase = "high";
      continue;
    }
    if (phase === "reptDb") {
      if (!/^\s*db\s+\$ff\s*$/i.test(stripped)) throw fail(lineIndex, `expected "db $ff", got "${stripped.trim()}"`);
      for (let i = 0; i < 32; i++) entries.push(null);
      phase = "reptEnd";
      continue;
    }
    // phase === "done"
    throw fail(lineIndex, `unexpected trailing content after the 12/rept-16/12 shape: "${stripped.trim()}"`);
  }

  if (phase !== "done") {
    throw new Error(
      `parsePaletteMap: ${source}: incomplete -- ended after ${entries.length} of ${PALETTE_MAP_TILE_COUNT} tile entries (in phase "${phase}")`,
    );
  }
  return entries;
}

/**
 * `constants/collision_constants.asm`: `DEF COLL_<NAME> EQU $xx [; comment]`.
 * `<NAME>` may itself look numeric (`COLL_01`, `COLL_FF`) -- it's a name,
 * not a value. Runs through `stripMacroDefs` like its sibling
 * `parseConstDefs`, even though the real file has no `MACRO`/`ENDM` block
 * (code-quality review Minor #4) -- one "iterate this file's code lines"
 * implementation, not two, so a future macro block in this file wouldn't
 * silently mis-parse.
 */
export function parseCollisionConstants(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of stripMacroDefs(text)) {
    const stripped = stripComment(line);
    const m = stripped.match(/^\s*DEF\s+(COLL_[A-Za-z0-9_]+)\s+EQU\s+(\S+)/);
    if (m) out.set(m[1]!, parseNum(m[2]!));
  }
  return out;
}

/**
 * `data/tilesets/<name>_collision.asm`: one `tilecoll TL, TR, BL, BR` line
 * per metatile (GBC format findings §3.3 -- quadrant order confirmed against
 * `GetCoordTile`). Each token is looked up as `COLL_<token>`, exactly as
 * written (a token that looks numeric, e.g. "01", is still a name suffix,
 * never a literal value). Refuses (throws, naming `source` -- the
 * collision file's repo-relative path, or "<collision>" for a caller with
 * no file -- and the token) on an unknown one, and (naming `source` and the
 * count) on a `tilecoll` line without exactly 4 tokens.
 */
export function parseCollision(text: string, collConsts: Map<string, number>, source: string = "<collision>"): Collision[] {
  const out: Collision[] = [];
  for (const line of stripMacroDefs(text)) {
    const tc = matchCall(line, "tilecoll");
    if (!tc) continue;
    if (tc.length !== 4) {
      throw new Error(`parseCollision: ${source}: "tilecoll" line has ${tc.length} args, expected 4: "${stripComment(line).trim()}"`);
    }
    const vals = tc.map((tok) => {
      const key = `COLL_${tok.trim()}`;
      const v = collConsts.get(key);
      if (v === undefined) throw new Error(`parseCollision: ${source}: unknown collision token "${tok}" (looked up as "${key}")`);
      return v;
    });
    out.push({ tl: vals[0]!, tr: vals[1]!, bl: vals[2]!, br: vals[3]! });
  }
  return out;
}

// --- Task 12: collision CATEGORY (not COLL_* value) lookup, for the atlas's
// fishing-reachability check (a map has fishing only if its layout contains a
// WATER_TILE-category metatile quadrant, engine/events/overworld.asm:1663-64,
// FishFunction.TryFish: `call GetTileCollision / cp WATER_TILE`). This is a
// SEPARATE table from `parseCollisionConstants` above (which resolves the
// 37-tileset-specific `data/tilesets/<name>_collision.asm` COLL_* tokens to
// their raw numeric value): the category table below is the ONE global
// `TileCollisionTable` (`data/collision/collision_permissions.asm`) that maps
// every possible raw COLL_* byte (0-255) to a coarse category
// (LAND_TILE/WATER_TILE/WALL_TILE, optionally OR'd with TALK).

/**
 * `constants/collision_constants.asm`'s bare (non-`COLL_`) category bits --
 * `LAND_TILE EQU $00` / `WATER_TILE EQU $01` / `WALL_TILE EQU $0f` /
 * `TALK EQU $10` (constants/collision_constants.asm:1-4).
 * `parseCollisionConstants` above only captures `COLL_*` names (its own doc),
 * so these 4 need their own lookup -- read via `findDefEqu` rather than
 * hand-copying $00/$01/$0f/$10 so a fork that renumbers them is never
 * silently stale here.
 */
export interface CollisionCategoryBits {
  land: number;
  water: number;
  wall: number;
  talk: number;
}
export function parseCollisionCategoryBits(text: string, source: string): CollisionCategoryBits {
  return {
    land: findDefEqu(text, "LAND_TILE", source),
    water: findDefEqu(text, "WATER_TILE", source),
    wall: findDefEqu(text, "WALL_TILE", source),
    talk: findDefEqu(text, "TALK", source),
  };
}

/**
 * `data/collision/collision_permissions.asm`'s `TileCollisionTable::`: 256
 * `db TOKEN` / `db TOKEN | TOKEN2` rows, in COLL_* value order -- row index i
 * IS the raw COLL_* byte i, the same index `GetTileCollision`
 * (home/map_objects.asm:88-112) uses directly (`ld hl, TileCollisionTable /
 * ld e, a {the raw COLL_* byte} / add hl, de / ld e, [hl]`). Each `|`-joined
 * token is looked up against `bits`; refuses (throws, naming `source` and the
 * token) on an unknown one, or (naming `source` and the count) unless the
 * table has exactly 256 rows (`assert_table_length $100`,
 * data/collision/collision_permissions.asm's last line).
 */
export function parseTileCollisionCategoryTable(text: string, bits: CollisionCategoryBits, source: string): number[] {
  const named: Record<string, number> = { LAND_TILE: bits.land, WATER_TILE: bits.water, WALL_TILE: bits.wall, TALK: bits.talk };
  const out: number[] = [];
  for (const line of stripMacroDefs(text)) {
    const stripped = stripComment(line).trim();
    const m = stripped.match(/^db\s+(.+)$/);
    if (!m) continue;
    let value = 0;
    for (const tokRaw of m[1]!.split("|")) {
      const tok = tokRaw.trim();
      const v = named[tok];
      if (v === undefined) throw new Error(`parseTileCollisionCategoryTable: ${source}: unknown category token "${tok}"`);
      value |= v;
    }
    out.push(value);
  }
  if (out.length !== 256) {
    throw new Error(`parseTileCollisionCategoryTable: ${source}: found ${out.length} row(s), expected 256`);
  }
  return out;
}

/**
 * The two global collision files (`constants/collision_constants.asm` for
 * both the 4 bare category bits AND the 109 `COLL_*` names, and
 * `data/collision/collision_permissions.asm`'s 256-row category table),
 * read and parsed exactly once each per call -- shared by
 * `loadGbcWaterCollisionValues` and `loadGbcCollisionInfo` (Plan 6b task
 * spec: "Factor the constants-file and table-file reads ... into one
 * internal helper, so each file is read in one place"), which no longer
 * duplicate this pair of reads between themselves. Not exported. Quality
 * review note: `loadGbcTileset` (below) still reads
 * `constants/collision_constants.asm` separately for its own
 * `parseCollisionConstants` call -- the spec asked only to de-duplicate the
 * water/info pair, not every reader of this file.
 */
function loadCollisionTables(root: string): { collConsts: Map<string, number>; bits: CollisionCategoryBits; categories: number[] } {
  const r = norm(root);
  const collisionConstantsFile = "constants/collision_constants.asm";
  const collisionConstantsText = readFileSync(`${r}/${collisionConstantsFile}`, "utf8");
  const collConsts = parseCollisionConstants(collisionConstantsText);
  const bits = parseCollisionCategoryBits(collisionConstantsText, collisionConstantsFile);
  const tableFile = "data/collision/collision_permissions.asm";
  const categories = parseTileCollisionCategoryTable(readFileSync(`${r}/${tableFile}`, "utf8"), bits, tableFile);
  return { collConsts, bits, categories };
}

/**
 * The set of raw COLL_* byte values (0-255) that resolve to the WATER_TILE
 * category -- i.e. every index in `parseTileCollisionCategoryTable`'s output
 * whose value, masked to its low nybble, equals `WATER_TILE`. The `& 0xf`
 * mirrors `GetTileCollision`'s own mask (home/map_objects.asm:107-108:
 * `ld a, e / and $f ; lo nybble only`), which strips the `TALK` bit before
 * the caller ever compares against `WATER_TILE` -- so a category like
 * `WATER_TILE | TALK` (e.g. `COLL_WHIRLPOOL`, $24) still reads as water. This
 * is the ONE loader Task 12's fishing-reachability check
 * (`gbc/analyse/atlas.ts`) uses; never hand-list the COLL_* water values.
 */
export function loadGbcWaterCollisionValues(root: string): Set<number> {
  const { bits, categories } = loadCollisionTables(root);
  const out = new Set<number>();
  categories.forEach((v, collValue) => {
    if ((v & 0xf) === bits.water) out.add(collValue);
  });
  return out;
}

/**
 * Every raw COLL_* byte value (0-255) resolved to its display info (Plan 6b
 * "Collision display"): `name` is the `COLL_*` constant with that value
 * (`null` when none names it -- most of the 256 possible byte values have no
 * `COLL_*` name at all, only the 109 the corpus actually defines do),
 * `category` is the same low-nybble-masked land/water/wall bucket
 * `loadGbcWaterCollisionValues` derives (here for all three buckets, not
 * just water), and `talk` is the `TALK` bit, unmasked.
 *
 * Refuses (throws, naming both names and the shared value) if two `COLL_*`
 * names ever resolved to the same value -- the corpus's real 109 names map
 * one-to-one onto 109 distinct values (review finding 7), so this can only
 * fire on a fork that breaks that invariant; picking one name silently would
 * be a guess (G4). Refuses (throws, naming the value and its low nybble) if
 * a category-table row's low nybble is none of land/water/wall -- every real
 * row is exactly one of the three (`LAND_TILE`/`WATER_TILE`/`WALL_TILE` are
 * disjoint low-nybble values by construction), so this too can only fire on
 * a fork that adds a fourth category this loader doesn't know about yet.
 */
export function loadGbcCollisionInfo(root: string): Map<number, GbcCollisionInfoEntry> {
  const { collConsts, bits, categories } = loadCollisionTables(root);

  const nameByValue = new Map<number, string>();
  for (const [name, value] of collConsts) {
    const existing = nameByValue.get(value);
    if (existing !== undefined) {
      throw new Error(
        `loadGbcCollisionInfo: constants/collision_constants.asm: "${existing}" and "${name}" both resolve to value ${value} -- refusing to pick one name`,
      );
    }
    nameByValue.set(value, name);
  }

  const out = new Map<number, GbcCollisionInfoEntry>();
  categories.forEach((v, value) => {
    const low = v & 0xf;
    let category: GbcCollisionInfoEntry["category"];
    if (low === bits.land) category = "land";
    else if (low === bits.water) category = "water";
    else if (low === bits.wall) category = "wall";
    else {
      throw new Error(
        `loadGbcCollisionInfo: data/collision/collision_permissions.asm: value ${value}: low nybble $${low.toString(16)} matches none of land ($${bits.land.toString(16)}) / water ($${bits.water.toString(16)}) / wall ($${bits.wall.toString(16)})`,
      );
    }
    out.set(value, { name: nameByValue.get(value) ?? null, category, talk: (v & bits.talk) !== 0 });
  });
  return out;
}

/**
 * Chunks a decoded PNG's shade data into 8x8 tiles, row-major, 16 per PNG
 * row (GBC format findings, "Tileset graphics"). Refuses (throws, naming
 * `source` and the actual width/height) a PNG whose dimensions aren't a
 * multiple of 8 -- code-quality review Issue I1: an off dimension would
 * otherwise make the `ty < rows`/`tx < cols` loop run a fractional extra
 * iteration that reads past `shades`, and `Uint8Array` silently coerces
 * that `undefined` read to `0` rather than throwing.
 */
export function sliceTiles(png: { width: number; height: number; shades: Uint8Array }, source: string): Uint8Array[] {
  if (png.width % 8 !== 0 || png.height % 8 !== 0) {
    throw new Error(`sliceTiles: ${source}: ${png.width}x${png.height} isn't a multiple of 8x8`);
  }
  const cols = png.width / 8;
  const rows = png.height / 8;
  const out: Uint8Array[] = [];
  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      const tile = new Uint8Array(64);
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          tile[y * 8 + x] = png.shades[(ty * 8 + y) * png.width + (tx * 8 + x)]!;
        }
      }
      out.push(tile);
    }
  }
  return out;
}

/**
 * The GFX INCBIN path (`gfx/tilesets/<name>.2bpp.lz`, a gitignored build
 * artifact) always has a sibling source `.png` (I3) -- this never touches the
 * `.2bpp.lz` file itself. Strict to `.2bpp.lz` only (Task 5's own invariant:
 * every real tileset GFX INCBIN in the corpus has the `.lz` suffix, so a bare
 * `.2bpp` here would be a real anomaly worth refusing, not tolerating).
 * `data/maps/roofs.asm`'s `Roofs:` INCBINs use a bare `.2bpp` instead --
 * `roofs.ts` has its own tiny resolver for that one file (fix round 1, spec
 * review minor m7: an earlier revision loosened this function to accept both,
 * which silently widened what a tileset GFX INCBIN could look like too).
 */
export function pngPathFor(gfxIncbinPath: string): string {
  const m = gfxIncbinPath.match(/^(.*)\.2bpp\.lz$/);
  if (!m) throw new Error(`loadGbcTileset: GFX path "${gfxIncbinPath}" doesn't end in ".2bpp.lz"`);
  return `${m[1]}.png`;
}

interface LabeledPath {
  path: string;
  /** 1-based line of the directive that named it. */
  line: number;
}

function labelMap(entries: { labels: string[]; path: string; line: number }[]): Map<string, LabeledPath> {
  const out = new Map<string, LabeledPath>();
  for (const e of entries) for (const label of e.labels) out.set(label, { path: e.path, line: e.line });
  return out;
}

/**
 * Loads one tileset by its `Tilesets::` table entry name (e.g. "TilesetJohto"),
 * resolving GFX/Meta/Coll/PalMap purely through the stacked labels in
 * `gfx/tilesets.asm` and `gfx/tileset_palette_maps.asm` (I4 -- never by
 * name-mangling), so real aliases resolve correctly: `TilesetBattleTowerOutsideGFX`
 * shares johto_modern's INCBIN, `TilesetDarkCaveMeta`/`Coll`/`PalMap` share
 * cave's (but not its GFX), and the 5 "word room" `PalMap` labels share
 * `TilesetRuinsOfAlph`'s (GBC format findings, "Extra findings"). `constName`
 * is stored as given (or `name` when omitted) -- Tileset0 has no matching
 * `TILESET_*` constant, since `const_def 1` starts at 1.
 */
export function loadGbcTilesetByName(
  root: string,
  name: string,
  constName: string = name,
  read?: (path: string) => Buffer,
): GbcTileset {
  const r = norm(root);
  const readFile = read ?? ((rel: string) => readFileSync(`${r}/${rel}`));
  const readText = (rel: string) => readFile(rel).toString("utf8");

  // Code-quality review Issue I3: read+scan gfx/tilesets.asm once, not
  // twice -- cheap to avoid, and this function is called per-map by Task 9/10.
  const tilesetsAsmText = readText("gfx/tilesets.asm");
  const gfxIncbins = parseIncbins(tilesetsAsmText);
  const collIncludes = parseIncludes(tilesetsAsmText);
  const palMapIncludes = parseIncludes(readText("gfx/tileset_palette_maps.asm"));

  const gfxByLabel = labelMap(gfxIncbins);
  const collByLabel = labelMap(collIncludes);
  const palMapByLabel = labelMap(palMapIncludes);

  const gfxLabel = `${name}GFX`;
  const metaLabel = `${name}Meta`;
  const collLabel = `${name}Coll`;
  const palMapLabel = `${name}PalMap`;

  const gfxEntry = gfxByLabel.get(gfxLabel);
  if (!gfxEntry) throw new Error(`loadGbcTilesetByName: no INCBIN label "${gfxLabel}" found in gfx/tilesets.asm`);
  const metaEntry = gfxByLabel.get(metaLabel);
  if (!metaEntry) throw new Error(`loadGbcTilesetByName: no INCBIN label "${metaLabel}" found in gfx/tilesets.asm`);
  const collEntry = collByLabel.get(collLabel);
  if (!collEntry) throw new Error(`loadGbcTilesetByName: no INCLUDE label "${collLabel}" found in gfx/tilesets.asm`);
  const palMapEntry = palMapByLabel.get(palMapLabel);
  if (!palMapEntry) {
    throw new Error(`loadGbcTilesetByName: no INCLUDE label "${palMapLabel}" found in gfx/tileset_palette_maps.asm`);
  }

  // D25: refuse an escaping decomp path before reading it (never outside the
  // project). Only this tileset is affected; the others still load.
  assertInsideRoot(gfxEntry.path, { file: "gfx/tilesets.asm", line: gfxEntry.line, key: "INCBIN" });
  assertInsideRoot(metaEntry.path, { file: "gfx/tilesets.asm", line: metaEntry.line, key: "INCBIN" });
  assertInsideRoot(collEntry.path, { file: "gfx/tilesets.asm", line: collEntry.line, key: "INCLUDE" });
  assertInsideRoot(palMapEntry.path, { file: "gfx/tileset_palette_maps.asm", line: palMapEntry.line, key: "INCLUDE" });

  const gfxIncbinPath = gfxEntry.path;
  const metatilesPath = metaEntry.path;
  const collisionPath = collEntry.path;
  const palMapPath = palMapEntry.path;

  const tilesetConstants = parseConstDefs(readText("constants/tileset_constants.asm"));
  const collisionConstants = parseCollisionConstants(readText("constants/collision_constants.asm"));

  const metatiles = parseMetatiles(readFile(metatilesPath), metatilesPath);
  const palMap = parsePaletteMap(readText(palMapPath), tilesetConstants, palMapPath);
  const collisionAll = parseCollision(readText(collisionPath), collisionConstants, collisionPath);

  if (collisionAll.length < metatiles.length) {
    throw new Error(
      `loadGbcTilesetByName: ${name}: collision (${collisionPath}) has ${collisionAll.length} entries, fewer than its ${metatiles.length} metatiles`,
    );
  }
  // Extra lines beyond the metatile count (forest: 64 lines for 40
  // metatiles) are trimmed, never exposed or refused (GBC format findings §3.2).
  const collision = collisionAll.slice(0, metatiles.length);

  const gfxPath = pngPathFor(gfxIncbinPath);
  let png;
  try {
    png = readShadesPng(readFile(gfxPath));
  } catch (e) {
    // Spec review note: readShadesPng's own errors name the pixel but not
    // the file, so a corpus-level failure among 36+ PNGs wouldn't say which
    // one. Wrap with gfxPath here, the one place that knows it.
    throw new Error(`loadGbcTilesetByName: ${gfxPath}: ${(e as Error).message}`);
  }
  const tiles = sliceTiles(png, gfxPath);

  return {
    constName, name,
    gfxPath: canonicalTilesetPath(gfxPath),
    metatilesPath: canonicalTilesetPath(metatilesPath),
    collisionPath: canonicalTilesetPath(collisionPath),
    palMapPath: canonicalTilesetPath(palMapPath),
    metatiles, collision, palMap, tiles,
  };
}

/**
 * Loads one tileset by its `TILESET_*` constant (e.g. "TILESET_JOHTO", as
 * found in a map header's tileset field). Resolves the constant to a
 * `Tilesets::` table index via `constants/tileset_constants.asm`, then the
 * table index to a table entry name via `data/tilesets.asm`, then defers to
 * `loadGbcTilesetByName` for the rest. Refuses (throws, naming the
 * constant) on an unknown constant or one beyond the table's length.
 *
 * This function stays a pure, side-effect-free read on every call, with no
 * internal cache -- deliberately (code-quality review Minor #5). A caller
 * loading many maps (391 maps share 37 tilesets) should cache by
 * `tilesetConst` on its own side, e.g. a `Map<string, GbcTileset>`, the way
 * this module's own placed-tile corpus test already does, rather than this
 * module re-reading/re-parsing the shared table files per map.
 */
export function loadGbcTileset(
  root: string,
  tilesetConst: string,
  read?: (path: string) => Buffer,
): GbcTileset {
  // Spec review Issue 2: constants/tileset_constants.asm also defines the
  // unrelated PAL_BG_* enum, and parseConstDefs deliberately merges both
  // (see its own doc comment) since a real caller only ever passes a
  // TILESET_* value. A non-TILESET_* name can still collide with a real
  // table index (e.g. PAL_BG_RED -- index 1 -- silently resolving to
  // TilesetJohto), so refuse it here before ever doing the index lookup.
  if (!tilesetConst.startsWith("TILESET_")) {
    throw new Error(`loadGbcTileset: "${tilesetConst}" is not a TILESET_* constant`);
  }

  const r = norm(root);
  const readFile = read ?? ((rel: string) => readFileSync(`${r}/${rel}`));
  const tilesetConstants = parseConstDefs(readFile("constants/tileset_constants.asm").toString("utf8"));
  const index = tilesetConstants.get(tilesetConst);
  if (index === undefined) throw new Error(`loadGbcTileset: unknown tileset constant "${tilesetConst}"`);

  const table = parseTilesetsTable(readFile("data/tilesets.asm").toString("utf8"));
  const name = table[index];
  if (name === undefined) {
    throw new Error(`loadGbcTileset: ${tilesetConst} resolves to table index ${index}, but Tilesets:: has only ${table.length} entries`);
  }

  return loadGbcTilesetByName(r, name, tilesetConst, read);
}

/**
 * Tile id -> PNG tile index, deriving the VRAM bank from the palette map's
 * own bit rather than from the tile id's high bit (GBC format findings §3.2):
 * `(bank ? 0x60 : 0) + (t & 0x7F)`, valid only when `t & 0x7F < 0x60` (the
 * findings' own caveat). Returns `null` (never guesses) for a tile id with
 * no palette-map entry (the $60-$7F/beyond-224 filler range, which only
 * ever appears in never-placed garbage metatiles), one whose `t & 0x7F` is
 * already >= 0x60 (spec review Issue 1 -- defense in depth: with
 * `parsePaletteMap` now enforcing the fixed shape this can't arise from a
 * real palette map, but this function takes `palMap` as plain data, not
 * necessarily one `parsePaletteMap` produced), or one whose resolved index
 * is beyond this tileset's own PNG tile count.
 */
export function pngTileIndex(ts: Pick<GbcTileset, "palMap" | "tiles">, tileId: number): number | null {
  const entry = tileId >= 0 && tileId < ts.palMap.length ? ts.palMap[tileId] : undefined;
  if (!entry) return null;
  const low7 = tileId & 0x7f;
  if (low7 >= 0x60) return null;
  const idx = (entry.bank ? 0x60 : 0) + low7;
  return idx < ts.tiles.length ? idx : null;
}
