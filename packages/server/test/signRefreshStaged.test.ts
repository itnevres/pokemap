// Plan 3 brief 3d-A (spec E11): a species-linked sign and the Indicator species list read the map's STAGED wild table,
// and a committed wild edit is what the next refresh sees. Temporary subject copy per family; everything is computed
// from the temp-copy files at run time.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { openProject } from "@pokemap/core/project";
import { openGbcProject } from "@pokemap/core/gbc/project";
import { findGbaSign } from "@pokemap/core/signs/gbaSign";
import { findGbcSign } from "@pokemap/core/gbc/signs";
import { linkedSpecies } from "@pokemap/core/signs/linked";
import { SUBJECT_ROOT, hasProject } from "@pokemap/core/test/helpers/corpus.js";
import { GBC_SUBJECT_ROOT, hasGbcProject } from "@pokemap/core/test/gbc/helpers/corpus.js";
import { effectiveGbaScripts, refreshGbaLinkedSigns, refreshGbcLinkedSigns } from "../src/signRefresh.js";
import { bare, displayName, freeGbcTiles, pickSwap, stageSwap, startGba, startGbc, type Env } from "./helpers/wildSignHarness.js";

interface Family {
  title: string;
  present: boolean;
  start: () => Promise<Env<any>>;
  map: string;
  other: string;
  label: (map: string, n: number) => string;
  /** The sign text a save plan built NOW would carry (the pure refresh, as signPlan calls it). */
  planned: (env: Env<any>, map: string, label: string) => string;
  /** The sign text on disk. */
  committed: (env: Env<any>, map: string, label: string) => string;
  tile: (env: Env<any>, map: string, n: number) => [number, number];
  /** The species of the map's wild table on disk, display names, as a linked sign lists them. */
  diskNames: (env: Env<any>, map: string) => string[];
  /** A wild edit staged on `map` that also changes `other`'s table (GBC: a shared fishing group). GBA tables are per map: none. */
  shared?: { pick: (env: Env<any>) => Promise<FishSwap>; stage: (env: Env<any>, swap: FishSwap) => Promise<void> };
}

type FishSwap = { to: string; toName: string; index: number; level: number };

/**
 * A fishing time-group row (day slot) the two maps share through their common group, and a species neither map's
 * payload mentions at all (both from the current temp-copy payloads). Putting that species in the shared row ADDS it to
 * `b`'s table: its Indicator list and linked sign must show it once the commit is done.
 */
async function pickFishSwap(env: Env<any>, a: string, b: string): Promise<FishSwap> {
  const pa = (await env.get(`/api/edit/${a}/encounters`)).body;
  const pb = (await env.get(`/api/edit/${b}/encounters`)).body;
  const tg = (pb.fishing?.timeGroups ?? []).find((t: { index: number }) => (pa.fishing?.timeGroups ?? []).some((g: { index: number }) => g.index === t.index));
  if (!tg) throw new Error(`${a}/${b}: no shared fishing time group`);
  const all = JSON.stringify({ ...pa, speciesList: undefined, session: undefined }) + JSON.stringify({ ...pb, speciesList: undefined, session: undefined });
  const named = (x: string) => { try { displayName(env, x); return true; } catch { return false; } };
  const to: string | undefined = pa.speciesList.find((x: string) => !all.includes(`"${bare(x)}"`) && !all.includes(`"SPECIES_${bare(x)}"`)
    && /^[A-Z]+$/.test(bare(x)) && named(x));
  if (!to) throw new Error(`${a}/${b}: no unused species`);
  return { to, toName: displayName(env, to), index: tg.index, level: tg.day.level };
}

async function stageFishSwap(env: Env<any>, a: string, swap: FishSwap): Promise<void> {
  const r = await env.post(`/api/edit/${a}/encounters`, { op: "fishTime", index: swap.index, day: { species: swap.to, level: swap.level } });
  if (r.status !== 200) throw new Error(`fishTime op refused: ${JSON.stringify(r.body)}`);
}

const flat = (paragraphs: string[][]) => paragraphs.flat().join(" ");
const families: Family[] = [
  {
    title: "GBA", present: hasProject(SUBJECT_ROOT), start: startGba, map: "Route101", other: "Route102",
    label: (map, n) => `${map}_EventScript_PokemapSign${n}`,
    planned: (env, map, label) => {
      const proj = openProject(env.root);
      const refreshed = refreshGbaLinkedSigns(proj, env.store.open(map));
      return flat(findGbaSign(effectiveGbaScripts(proj, refreshed.session), label).paragraphs);
    },
    committed: (env, map, label) => flat(findGbaSign(readFileSync(`${env.root}/data/maps/${map}/scripts.inc`, "utf8"), label).paragraphs),
    tile: (_env, _map, n) => [n, 0],
    diskNames: (env, map) => linkedSpecies("gba", openProject(env.root), map),
  },
  {
    title: "GBC", present: hasGbcProject(GBC_SUBJECT_ROOT), start: startGbc, map: "Route30", other: "Route31",
    label: (map, n) => `${map}PokemapSign${n}`,
    planned: (env, map, label) => {
      const refreshed = refreshGbcLinkedSigns(openGbcProject(env.root), env.store.open(map));
      return flat(findGbcSign(refreshed.session.eventsText, label).paragraphs);
    },
    committed: (env, map, label) => flat(findGbcSign(readFileSync(`${env.root}/maps/${map}.asm`, "utf8"), label).paragraphs),
    tile: (env, map, n) => freeGbcTiles(env.store.open(map).session.events, 2)[n]!,
    diskNames: (env, map) => linkedSpecies("gbc", openGbcProject(env.root), map),
    shared: { pick: env => pickFishSwap(env, "Route30", "Route31"), stage: (env, swap) => stageFishSwap(env, "Route30", swap) },
  },
];

for (const f of families) {
  describe.skipIf(!f.present)(`${f.title} sign refresh and Indicator read the staged wild table (temporary subject copy)`, () => {
    let env: Env<any>;
    const putSign = async (map: string, n: number) => {
      const [x, y] = f.tile(env, map, n - 1);
      const r = await env.post(`/api/edit/${map}/sign/put`, { x, y, mode: "species", text: "" });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return f.label(map, n);
    };
    /** Plan then commit, the real save flow (fingerprint from the plan). */
    const save = async (map: string) => {
      const plan = (await env.get(`/api/edit/${map}/plan`)).body;
      expect(plan.refusals, JSON.stringify(plan.refusals)).toEqual([]);
      const commit = await env.post(`/api/edit/${map}/commit`, { fingerprint: plan.fingerprint });
      expect(commit.status, JSON.stringify(commit.body)).toBe(200);
    };
    const indicatorNames = async (map: string): Promise<string[]> => {
      const r = await env.get(`/api/indicator/${map}/suggestions`);
      expect(r.status).toBe(200);
      return r.body.species.map((s: { name: string }) => s.name);
    };

    // A fresh subject copy per test: each commits a wild edit, and a failing test cannot cascade into the next one.
    beforeEach(async () => { env = await f.start(); }, 120_000);
    afterEach(async () => {
      for (const map of [f.map, f.other]) await env.post(`/api/edit/${map}/discard`);
      await env.stop();
    });

    it("the planned and the committed sign list the STAGED species, not the table still on disk", async () => {
      const label = await putSign(f.map, 1);
      const swap = await pickSwap(env, f.map);
      const before = f.planned(env, f.map, label);
      expect(before).toContain(swap.fromName);
      expect(before).not.toContain(swap.toName);

      await stageSwap(env, f.map, swap);
      const staged = f.planned(env, f.map, label);
      expect(staged).toContain(swap.toName);
      expect(staged).not.toContain(swap.fromName);
      expect(staged).not.toBe(before);

      await save(f.map);
      expect(env.store.has(f.map)).toBe(false); // the commit closed the session
      const committed = f.committed(env, f.map, label);
      expect(committed).toBe(staged);
      expect(committed).toContain(swap.toName);
      expect(committed).not.toContain(swap.fromName);
    }, 120_000);

    // The post-commit reads below go THROUGH THE SERVER: the Indicator route answers from the hub's cached project when
    // the map has no session (GBA project.encounters(), GBC proj.wild()), so a commit that did not clear those caches
    // (the "wild" / "project.forgetEncounters" invalidators) leaves the pre-commit table in the answer. The cache is primed
    // with the disk table first, so a missing invalidator cannot hide behind a lazily empty cache.
    it("E11 committed case: after a commit of a wild edit, the Indicator (cached project) and a later save plan list the committed table", async () => {
      const swap = await pickSwap(env, f.map);
      expect(await indicatorNames(f.map)).toContain(swap.fromName); // primes the hub's cached wild data
      await stageSwap(env, f.map, swap);
      await save(f.map);
      expect(env.store.has(f.map)).toBe(false); // no session: the route reads the hub's cached project

      const names = await indicatorNames(f.map);
      expect(names).toContain(swap.toName);
      expect(names).not.toContain(swap.fromName);

      // A species sign created on the edited map after the commit, planned and committed through the routes.
      const label = await putSign(f.map, 1);
      await save(f.map);
      const text = f.committed(env, f.map, label);
      expect(text).toContain(swap.toName);
      expect(text).not.toContain(swap.fromName);
      for (const name of f.diskNames(env, f.map)) expect(text).toContain(name);
    }, 120_000);

    // GBA wild tables are per map, so another map's table can never be touched by a commit: (b) exists for GBC only
    // (a shared fishing group, as in encounterRoutesGbc "after a commit a fishing edit shows in every payload").
    if (f.shared) {
      const shared = f.shared;
      it("E11 committed case, shared fishing group: another map's open session and Indicator see the committed table", async () => {
        const swap = await shared.pick(env);
        const label = await putSign(f.other, 1); // `other` keeps its own session and a species sign while `map` commits
        const before = await indicatorNames(f.other); // primes the cached wild data with the disk table
        expect(before).not.toContain(swap.toName);
        expect(f.planned(env, f.other, label)).not.toContain(swap.toName);

        await shared.stage(env, swap);
        await save(f.map);
        expect(env.store.has(f.map)).toBe(false);
        expect(env.store.has(f.other)).toBe(true);

        // The commit added the species to the shared fishing row: `other`'s Indicator (cached project) lists it ...
        expect(await indicatorNames(f.other)).toContain(swap.toName);
        // ... and its own save plan (its own table was touched by the commit) builds the sign from the committed table.
        await save(f.other);
        expect(f.committed(env, f.other, label)).toContain(swap.toName);
      }, 120_000);
    }

    it("Indicator species suggestions list the staged table; with nothing staged they list the disk table", async () => {
      const swap = await pickSwap(env, f.map);
      const disk = await indicatorNames(f.map);
      expect(env.store.has(f.map)).toBe(false);
      expect(disk).toContain(swap.fromName);
      expect(disk).not.toContain(swap.toName);

      await stageSwap(env, f.map, swap);
      const staged = await indicatorNames(f.map);
      expect(staged).toContain(swap.toName);
      expect(staged).not.toContain(swap.fromName);

      await env.post(`/api/edit/${f.map}/discard`);
      expect(await indicatorNames(f.map)).toEqual(disk); // nothing staged again: the disk table, unchanged
    }, 120_000);
  });
}
