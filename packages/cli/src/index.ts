#!/usr/bin/env node
import { Command } from "commander";
import { readFileSync, writeFileSync } from "node:fs";
import { detectEngineFamily } from "@pokemap/core/family";
import type { EngineFamily } from "@pokemap/core/family";
import type { SpeciesChance } from "@pokemap/core/load/encounters";
import { resolveProject, resolveRoot, layoutNameFor } from "./context.js";
import { parseBorder, parseBbox, parseScale, parseTime } from "./args.js";
import type { GbcCommandResult } from "./gbcCommands.js";
import { errorMessage } from "@pokemap/core/errorMessage";

const program = new Command();
program.name("pokemap").option("-p, --project <path>", "decomp root");

// Heavy command modules load inside the action that needs them (Plan 4 row
// 6b), so `pokemap render` does not pay for every other command's import graph.
async function loadGbcCommands() {
  return import("./gbcCommands.js");
}

async function loadWriteCommands() {
  return import("./writeCommands.js");
}

/**
 * The one root-resolution step every command shares (Task 10): resolve the
 * decomp root once, then probe its engine family once, so the family branch
 * below is never hand-copied per command.
 */
function resolveRootAndFamily(explicit?: string): { root: string; family: EngineFamily } {
  const root = resolveRoot(explicit);
  return { root, family: detectEngineFamily(root) };
}

/**
 * Refuses with one consistent message naming `command` when the resolved
 * root is a GBC (pokecrystal-family) project. Called as a plain guard-clause
 * statement at the top of a GBA-only action, BEFORE that action's body (and
 * therefore any GBA loader) ever runs -- `render`/`query` (Task 10) and
 * `encounters`/`where`/`coverage` (Task 12) are the commands with a real GBC
 * implementation; every other command (sign/paint/diff -- G7, no write path
 * for GBC yet) calls this instead.
 */
function refuseIfGbc(family: EngineFamily, command: string): void {
  if (family === "gbc") {
    throw new Error(`${command} is not supported for gbc (pokecrystal-family) projects yet`);
  }
}

/** Prints a GBC handler's result: stderr (warnings) first, then stdout. */
function emit(r: GbcCommandResult): void {
  if (r.stderr) process.stderr.write(r.stderr);
  process.stdout.write(r.stdout);
}

program
  .command("render <target>")
  .description("render a map or layout to a PNG")
  .option("-o, --out <file>", "output path", "out.png")
  .option("--border <rings>", "rings of border to draw", parseBorder, 0)
  .option("--time <time>", "time of day (gbc only): morn, day, or nite", parseTime, "day")
  .action(async (target: string, opts: { out: string; border: number; time: "morn" | "day" | "nite" }) => {
    const { root, family } = resolveRootAndFamily(program.opts().project);
    if (family === "gbc") {
      const { runGbcRender } = await loadGbcCommands();
      const { stdout, stderr } = runGbcRender(root, target, { out: opts.out, border: opts.border, time: opts.time });
      if (stderr) process.stderr.write(stderr);
      process.stdout.write(stdout);
      return;
    }
    const { renderLayout } = await import("@pokemap/core/render/layout");
    const { encodePng } = await import("./png.js");
    const proj = await resolveProject(root);
    const r = renderLayout(proj, layoutNameFor(proj, target), { border: opts.border });
    writeFileSync(opts.out, encodePng(r));
    process.stdout.write(`${opts.out} ${r.width}x${r.height} outOfRange=${r.outOfRangeCount}\n`);
  });

program
  .command("render-world")
  .description("render a region of the stitched world to a PNG")
  .requiredOption("--bbox <x,y,w,h>", "region in tiles (gba) or blocks (gbc)", parseBbox)
  .option("-o, --out <file>", "output path", "world.png")
  // No commander-level default (Task 11): GBA's own quarter-scale default is
  // 4 px/tile (16px tile / 4) and GBC's is 8 px/block (32px block / 4) -- the
  // same "quarter overview" ratio, but a different raw number, so the default
  // is resolved per family below rather than baked into this one option
  // definition. `parseScale` itself stays family-agnostic (a positive
  // integer, full stop): GBA's unit is a 16px tile and GBC's is a 32px
  // block, so a single "must divide N" check here would be wrong for one
  // family or the other. `renderGbcWorld` (core) does its own divisor-of-32
  // refusal for the GBC path; GBA's `blitScaled(..., scale / 16)` below has
  // always accepted any positive integer, unchanged here.
  .option("--scale <n>", "pixels per tile/block (gba default 4, gbc default 8)", parseScale)
  .option("--no-dungeons", "exclude auto-placed dungeon maps (gba only; ignored for gbc)")
  .option("--time <time>", "time of day (gbc only): morn, day, or nite", parseTime, "day")
  .action(async (opts: { bbox: ReturnType<typeof parseBbox>; out: string; scale?: number; dungeons: boolean; time: "morn" | "day" | "nite" }) => {
    const { root, family } = resolveRootAndFamily(program.opts().project);
    if (family === "gbc") {
      // --no-dungeons is a GBA-only concept (dungeon auto-layout has no GBC
      // UI in Plan 6, task spec "Out of scope"); silently ignored here rather
      // than refused, since a user who scripts both families' render-world
      // calls the same way should not have to special-case GBC just to drop
      // a flag that means nothing for it.
      //
      // Fix round 1 (quality review Important #2): plain `opts.scale ?? 8`,
      // not `cmd.getOptionValueSource("scale") === "default" || ...` -- this
      // option has no commander-level default any more (see the comment
      // above), so `getOptionValueSource` can only ever return `undefined`
      // here, never the string `"default"`; that half of the old condition
      // was dead code, confirmed against the installed commander directly.
      // The simpler form is exactly the same shape GBA already uses two
      // lines down (`opts.scale ?? 4`), and needs no `Command` parameter.
      const scale = opts.scale ?? 8;
      const { runGbcRenderWorld } = await loadGbcCommands();
      const { stdout, stderr } = runGbcRenderWorld(root, { bbox: opts.bbox, out: opts.out, scale, time: opts.time });
      if (stderr) process.stderr.write(stderr);
      process.stdout.write(stdout);
      return;
    }
    const { buildWorld, resolveWorldPlacements } = await import("@pokemap/core/world/resolve");
    const { readSidecar } = await import("@pokemap/core/world/sidecar");
    const { createRaster, blitScaled } = await import("@pokemap/core/render/raster");
    const { resolvePlacementRect } = await import("./renderWorld.js");
    const { renderLayout } = await import("@pokemap/core/render/layout");
    const { encodePng } = await import("./png.js");
    const proj = await resolveProject(root);
    const { x: bx, y: by, w: bw, h: bh } = opts.bbox;
    const scale = opts.scale ?? 4;

    const world = buildWorld(proj);
    const sidecar = readSidecar(proj.paths.root);
    // Same shared helper the server's /api/world route uses
    // (packages/core/src/world/resolve.ts) -- see its own doc comment for
    // why the dungeons-off case has to positively delete unplaced maps
    // from the base set, not just skip repositioning them.
    const placements = resolveWorldPlacements(proj, world, sidecar, { dungeons: opts.dungeons });

    const dst = createRaster(bw * scale, bh * scale);
    let drawn = 0;
    for (const p of placements.values()) {
      // Review fix: this used to skip every component:-1 placement (a
      // stale or not-yet-clustered manual entry -- see
      // packages/core/test/world/sidecar.test.ts) outright, reasoning
      // there was no cheap way to size it. resolvePlacementRect recovers
      // the real size via proj.layoutForMap instead (see its own doc
      // comment for why that reasoning was wrong) -- null only for the
      // genuinely unrecoverable case, a manual placement naming a map no
      // longer in the project at all.
      const rect = resolvePlacementRect(proj, p);
      if (!rect) continue;
      if (p.x + rect.width <= bx || p.x >= bx + bw || p.y + rect.height <= by || p.y >= by + bh) continue;
      blitScaled(dst, renderLayout(proj, rect.layoutName), (p.x - bx) * scale, (p.y - by) * scale, scale / 16);
      drawn++;
    }

    writeFileSync(opts.out, encodePng(dst));
    process.stdout.write(`${opts.out} ${dst.width}x${dst.height} maps=${drawn}\n`);
  });

program
  .command("query <map>")
  .description("print a map's header, connections, events and resolved split, as JSON")
  .option("--header", "header fields only")
  .option("--connections", "connections only")
  .option("--events", "events only")
  .action(async (map: string, opts: { header?: boolean; connections?: boolean; events?: boolean }) => {
    const { root, family } = resolveRootAndFamily(program.opts().project);
    if (family === "gbc") {
      const { runGbcQuery } = await loadGbcCommands();
      const { stdout, stderr } = runGbcQuery(root, map, opts);
      if (stderr) process.stderr.write(stderr);
      process.stdout.write(stdout);
      return;
    }
    const proj = await resolveProject(root);
    const m = proj.map(map);
    // layoutForMap, not layoutById(m.layout): it throws naming both map.json
    // and layouts.json when the layout id is dangling, instead of a
    // hand-rolled message naming neither.
    const layout = proj.layoutForMap(map);

    const all = !opts.header && !opts.connections && !opts.events;
    const out: Record<string, unknown> = {};
    if (all || opts.header) {
      const { connections, objectEvents, warpEvents, coordEvents, bgEvents, ...header } = m;
      out.header = header;
      // The split is the thing this tool exists to get right; always report it.
      out.layout = { name: layout.name, width: layout.width, height: layout.height,
                     borderWidth: layout.borderWidth, borderHeight: layout.borderHeight,
                     layoutVersion: layout.layoutVersion ?? null,
                     primaryTileset: layout.primaryTileset, secondaryTileset: layout.secondaryTileset };
      out.split = proj.splitFor(layout);
    }
    if (all || opts.connections) out.connections = m.connections;
    if (all || opts.events) {
      out.events = { object: m.objectEvents, warp: m.warpEvents, coord: m.coordEvents, bg: m.bgEvents };
    }
    process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  });

program
  .command("validate")
  .description("run static checks over the project")
  .option("--metatile-range", "check every metatile id against its layout's split")
  .option("--palette-range", "check every tile entry's palette index resolves")
  .option("--json", "machine-readable output")
  .action(async (opts: { metatileRange?: boolean; paletteRange?: boolean; json?: boolean }) => {
    const { root, family } = resolveRootAndFamily(program.opts().project);
    refuseIfGbc(family, "validate");
    const { validateMetatileRange, validatePaletteRange } = await import("@pokemap/core/validate/metatileRange");
    const proj = await resolveProject(root);

    // Selecting no check runs every check. `opts.metatileRange === false` is
    // never true -- commander sets a bare flag to `true` or leaves it
    // `undefined`, so that comparison made the flag decorative and ran the
    // check unconditionally. This is the same inert-flag defect as Task 15's
    // `--json`, and `query` already uses the pattern below.
    const all = !opts.metatileRange && !opts.paletteRange;
    const findings = [
      ...(all || opts.metatileRange ? validateMetatileRange(proj) : []),
      ...(all || opts.paletteRange ? validatePaletteRange(proj) : []),
    ];
    if (opts.json) { process.stdout.write(`${JSON.stringify(findings, null, 2)}\n`); }
    else {
      for (const f of findings) {
        process.stdout.write(f.kind === "metatile-range"
          ? `${f.layout} (${f.split.version}, ${f.source}): ${f.ids.length} bad id(s), worst 0x${f.ids[0]!.id.toString(16)} x${f.ids[0]!.count}\n`
          : `${f.tileset}: ${f.entries} tile entr(ies) name palette ${f.indices.join(", ")}, which it has no .pal for\n`);
      }
      process.stdout.write(`${findings.length} finding(s)\n`);
    }
    // F1d: the validators skip a layout or tileset whose path leaves the project; say so, never report a clean run.
    const { brokenComponentsOf } = await import("@pokemap/core/brokenComponents");
    const skipped = brokenComponentsOf(proj);
    for (const b of skipped) process.stderr.write(`warning: not checked, ${b.message} ${b.fix}
`);
    process.exitCode = findings.length || skipped.length ? 1 : 0;
  });

program
  .command("encounters <map>")
  .description("wild encounters for a map, with true percentages")
  .option("--json", "machine-readable output")
  .action(async (map: string, opts: { json?: boolean }) => {
    const { root, family } = resolveRootAndFamily(program.opts().project);
    if (family === "gbc") {
      const { runGbcEncounters } = await loadGbcCommands();
      const { stdout, stderr } = runGbcEncounters(root, map, opts);
      if (stderr) process.stderr.write(stderr);
      process.stdout.write(stdout);
      return;
    }
    const { parseEncounters, speciesChances } = await import("@pokemap/core/load/encounters");
    const proj = await resolveProject(root);
    const enc = parseEncounters(readFileSync(proj.paths.wildEncountersJson, "utf8"));
    const mapId = proj.map(map).id;
    const result = Object.fromEntries(
      (["land_mons", "water_mons", "rock_smash_mons", "fishing_mons"] as const)
        .map((m) => [m, speciesChances(enc, mapId, m)])
        .filter(([, v]) => v),
    );
    if (opts.json) return void process.stdout.write(JSON.stringify(result, null, 2));
    for (const [method, chances] of Object.entries(result)) {
      process.stdout.write(`${method}\n`);
      for (const c of chances as SpeciesChance[]) {
        process.stdout.write(`  ${c.percent.toFixed(1).padStart(5)}%  Lv ${c.minLevel}-${c.maxLevel}  ${c.species}\n`);
      }
    }
  });

program
  .command("where <species>")
  .description("every map a species can be caught on")
  .option("--json", "machine-readable output")
  .action(async (species: string, opts: { json?: boolean }) => {
    const { root, family } = resolveRootAndFamily(program.opts().project);
    if (family === "gbc") {
      // Raw, unmodified input -- runGbcWhere calls normalizeGbcSpecies
      // (core/gbc/analyse/atlas.ts) to do the uppercasing and "SPECIES_"
      // stripping (fix round 1, spec review M7; moved to core in Plan 6b
      // Task 2, fix round 1 finding 6a).
      const { runGbcWhere } = await loadGbcCommands();
      const { stdout, stderr } = runGbcWhere(root, species, opts);
      if (stderr) process.stderr.write(stderr);
      process.stdout.write(stdout);
      return;
    }
    const { whereSpecies } = await import("@pokemap/core/analyse/coverage");
    const proj = await resolveProject(root);
    const hits = whereSpecies(proj, species.startsWith("SPECIES_") ? species : `SPECIES_${species.toUpperCase()}`);
    if (opts.json) return void process.stdout.write(JSON.stringify(hits, null, 2));
    if (hits.length === 0) return void process.stdout.write(`${species} appears in no encounter table\n`);
    for (const h of hits) {
      process.stdout.write(`${(h.mapName ?? h.mapId).padEnd(32)} ${h.percent.toFixed(1).padStart(5)}%  Lv ${h.minLevel}-${h.maxLevel}  ${h.method}\n`);
    }
  });

program
  .command("coverage")
  .description("encounter design gaps across the project")
  .option("--empty", "list maps with no encounter table")
  .option("--unused", "list species in no encounter table")
  .option("--json", "machine-readable output")
  .action(async (opts: { empty?: boolean; unused?: boolean; json?: boolean }) => {
    const { root, family } = resolveRootAndFamily(program.opts().project);
    if (family === "gbc") {
      const { runGbcCoverage } = await loadGbcCommands();
      const { stdout, stderr } = runGbcCoverage(root, opts);
      if (stderr) process.stderr.write(stderr);
      process.stdout.write(stdout);
      return;
    }
    const { coverage } = await import("@pokemap/core/analyse/coverage");
    const proj = await resolveProject(root);
    const c = coverage(proj);
    if (opts.json) return void process.stdout.write(JSON.stringify(c, null, 2));
    process.stdout.write(`${c.mapsWithEncounters} maps with encounters, ${c.mapsWithoutEncounters.length} without\n`);
    if (opts.empty) for (const m of c.mapsWithoutEncounters) process.stdout.write(`  ${m}\n`);
    if (opts.unused) for (const s of c.unusedSpecies) process.stdout.write(`  ${s}\n`);
  });

// A `program.command("sign suggest <map>")` one-liner does NOT nest a
// "suggest" subcommand under "sign" the way it reads -- commander 12's own
// `.command(nameAndArgs)` splits nameAndArgs on the FIRST space only
// (`nameAndArgs.match(/([^ ]+) *(.*)/)`), so that string registers a
// TOP-LEVEL command literally named "sign" whose remaining text
// ("suggest <map>") is handed to `.arguments()`, which splits it on
// whitespace AGAIN and defines two positional arguments -- one literally
// named "suggest", one named "map" -- not a nested "sign suggest"
// subcommand at all. Real nesting needs an attached parent command
// (`program.command("indicator")`) with subcommands created off of THAT
// object, exactly as below.
const indicator = program.command("indicator").description("Pok\u00e9mon Indicator commands");

indicator
  .command("suggest <map>")
  .description("rank catchable species and suggest a placement for a Pok\u00e9mon Indicator on this map")
  .action(async (map: string) => {
    const { root, family } = resolveRootAndFamily(program.opts().project);
    refuseIfGbc(family, "indicator suggest");
    const { runIndicatorSuggest } = await loadWriteCommands();
    const proj = await resolveProject(root);
    process.stdout.write(`${runIndicatorSuggest(proj, map)}\n`);
  });

indicator
  .command("add <map>")
  .description("add a Pok\u00e9mon Indicator -- prints the plan by default, writes only with --yes")
  .requiredOption("--species <name>", "e.g. RATTATA or SPECIES_RATTATA")
  .requiredOption("--text <text>", "text shown on interact (wrapped to the subject text width)")
  .requiredOption("--x <n>", "tile x", Number)
  .requiredOption("--y <n>", "tile y", Number)
  .option("--elevation <n>", "tile elevation", Number, 0)
  .option("--yes", "actually write")
  .action(async (map: string, opts: { species: string; text: string; x: number; y: number; elevation: number; yes?: boolean }) => {
    const { root, family } = resolveRootAndFamily(program.opts().project);
    refuseIfGbc(family, "indicator add");
    const { runIndicatorAdd } = await loadWriteCommands();
    const proj = await resolveProject(root);
    process.stdout.write(`${runIndicatorAdd(proj, { map, x: opts.x, y: opts.y, elevation: opts.elevation, species: opts.species, text: opts.text, yes: !!opts.yes })}\n`);
  });

indicator
  .command("list <map>")
  .description("list existing Pok\u00e9mon Indicators (overworld-species object events) on a map")
  .action(async (map: string) => {
    const { root, family } = resolveRootAndFamily(program.opts().project);
    refuseIfGbc(family, "indicator list");
    const { runIndicatorList } = await loadWriteCommands();
    const proj = await resolveProject(root);
    process.stdout.write(`${runIndicatorList(proj, map)}\n`);
  });

program
  .command("paint <map>")
  .description("paint one metatile (pencil), a rectangle (rect) or a flood fill (bucket, gbc only) -- prints the plan by default, writes only with --yes")
  .requiredOption("--tool <tool>", "pencil or rect (gbc also: bucket)")
  .requiredOption("--x <n>", "tile x (gbc: block x) (or rect's first corner)", Number)
  .requiredOption("--y <n>", "tile y (gbc: block y) (or rect's first corner)", Number)
  .option("--x1 <n>", "rect's second corner x (tiles; gbc: blocks)", Number)
  .option("--y1 <n>", "rect's second corner y (tiles; gbc: blocks)", Number)
  .requiredOption("--metatile <id>", "metatile id to stamp", Number)
  .option("--yes", "actually write")
  .action(async (map: string, opts: { tool: "pencil" | "rect" | "bucket"; x: number; y: number; x1?: number; y1?: number; metatile: number; yes?: boolean }) => {
    const { root, family } = resolveRootAndFamily(program.opts().project);
    if (family === "gbc") {
      const { runGbcPaint } = await loadGbcCommands();
      emit(runGbcPaint(root, map, { tool: opts.tool, x: opts.x, y: opts.y, x1: opts.x1, y1: opts.y1, metatile: opts.metatile, yes: !!opts.yes }));
      return;
    }
    const { runPaint } = await loadWriteCommands();
    const proj = await resolveProject(root);
    process.stdout.write(`${runPaint(proj, { map, tool: opts.tool, x: opts.x, y: opts.y, x1: opts.x1, y1: opts.y1, metatileId: opts.metatile, yes: !!opts.yes })}\n`);
  });

program
  .command("diff <map>")
  .description("preview a paint edit's plan without writing (always a dry run)")
  .requiredOption("--tool <tool>", "pencil or rect (gbc also: bucket)")
  .requiredOption("--x <n>", "tile x (gbc: block x) (or rect's first corner)", Number)
  .requiredOption("--y <n>", "tile y (gbc: block y) (or rect's first corner)", Number)
  .option("--x1 <n>", "rect's second corner x (tiles; gbc: blocks)", Number)
  .option("--y1 <n>", "rect's second corner y (tiles; gbc: blocks)", Number)
  .requiredOption("--metatile <id>", "metatile id to stamp", Number)
  .action(async (map: string, opts: { tool: "pencil" | "rect" | "bucket"; x: number; y: number; x1?: number; y1?: number; metatile: number }) => {
    const { root, family } = resolveRootAndFamily(program.opts().project);
    if (family === "gbc") {
      const { runGbcDiff } = await loadGbcCommands();
      emit(runGbcDiff(root, map, { tool: opts.tool, x: opts.x, y: opts.y, x1: opts.x1, y1: opts.y1, metatile: opts.metatile }));
      return;
    }
    const { runDiff } = await loadWriteCommands();
    const proj = await resolveProject(root);
    process.stdout.write(`${runDiff(proj, { map, tool: opts.tool, x: opts.x, y: opts.y, x1: opts.x1, y1: opts.y1, metatileId: opts.metatile })}\n`);
  });

// GBC-only event editing (Plan 7 Task 6). Same nested-command shape as `sign`
// above. Coordinates are event steps (16 px), not blocks. On a GBA root every
// sub refuses: GBA's CLI never had event commands.
function gbcOnlyRoot(sub: string): string {
  const { root, family } = resolveRootAndFamily(program.opts().project);
  if (family !== "gbc") throw new Error(`event ${sub} is not supported for gba projects (GBC-only today)`);
  return root;
}

const event = program.command("event").description("GBC event editing -- prints the plan by default, writes only with --yes");

event
  .command("move <map>")
  .description("move one event to (x, y), in event steps")
  .requiredOption("--kind <kind>", "warp, coord, bg or object")
  .requiredOption("--index <n>", "0-based index within that kind", Number)
  .requiredOption("--x <n>", "event x (16 px steps)", Number)
  .requiredOption("--y <n>", "event y (16 px steps)", Number)
  .option("--yes", "actually write")
  .action(async (map: string, opts: { kind: string; index: number; x: number; y: number; yes?: boolean }) => {
    const root = gbcOnlyRoot("move");
    const { runGbcEventMove } = await loadGbcCommands();
    emit(runGbcEventMove(root, map, { ...opts, yes: !!opts.yes }));
  });

event
  .command("add <map>")
  .description("append one event; --args is the macro's full argument list in source order")
  .requiredOption("--kind <kind>", "warp, coord, bg or object")
  .requiredOption("--args <list>", "comma-separated macro arguments (4 for warp/coord/bg, 13 for object)")
  .option("--const <NAME>", "object only: name of the new object_const_def const")
  .option("--yes", "actually write")
  .action(async (map: string, opts: { kind: string; args: string; const?: string; yes?: boolean }) => {
    const root = gbcOnlyRoot("add");
    const { runGbcEventAdd } = await loadGbcCommands();
    emit(runGbcEventAdd(root, map, { ...opts, yes: !!opts.yes }));
  });

event
  .command("delete <map>")
  .description("delete one event (a warp delete warns about warps it re-targets)")
  .requiredOption("--kind <kind>", "warp, coord, bg or object")
  .requiredOption("--index <n>", "0-based index within that kind", Number)
  .option("--yes", "actually write")
  .action(async (map: string, opts: { kind: string; index: number; yes?: boolean }) => {
    const root = gbcOnlyRoot("delete");
    const { runGbcEventDelete } = await loadGbcCommands();
    emit(runGbcEventDelete(root, map, { ...opts, yes: !!opts.yes }));
  });

// parseAsync, not a sync parse()+try/catch: every action handler is async
// (they load their modules with await import(), Plan 4 row 6b), and a sync
// try/catch silently does not observe a rejected promise thrown from inside
// an async action. This also
// matches what Node already does on an uncaught throw (exit 1) and what
// commander does for its own errors (e.g. an unknown option), so the only
// change in behaviour is that our own thrown Errors get a one-line message
// instead of a raw stack dump.
//
// exitOverride() was considered and is the wrong tool here: it intercepts
// commander's own process.exit calls (--help, an unknown option), not
// exceptions thrown from inside an action handler -- those propagate as a
// normal rejected promise from parseAsync regardless.
async function main(): Promise<void> {
  await program.parseAsync();
}

main().catch((e: unknown) => {
  process.stderr.write(`pokemap: ${errorMessage(e)}\n`);
  process.exit(1);
});
