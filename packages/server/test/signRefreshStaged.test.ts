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
import { freeGbcTiles, pickSwap, stageSwap, startGba, startGbc, type Env } from "./helpers/wildSignHarness.js";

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

    it("E11 committed case: after a commit of a wild edit, a sign refreshed in another save plan sees the committed table", async () => {
      // `other` keeps its own open session (and a species sign) while `map` commits a wild edit.
      const otherLabel = await putSign(f.other, 1);
      const otherBefore = f.planned(env, f.other, otherLabel);
      const swap = await pickSwap(env, f.map);
      await stageSwap(env, f.map, swap);
      await save(f.map);
      expect(env.store.has(f.map)).toBe(false);
      expect(env.store.has(f.other)).toBe(true);

      // The committed table is on disk, so the other map's refresh reads it (never a cache that predates the commit).
      expect(f.diskNames(env, f.map)).toContain(swap.toName);
      expect(f.diskNames(env, f.map)).not.toContain(swap.fromName);
      const otherAfter = f.planned(env, f.other, otherLabel);
      for (const name of f.diskNames(env, f.other)) expect(otherAfter).toContain(name);
      expect(otherAfter).toBe(otherBefore); // its own table was not touched by the other map's edit

      // And a species sign created on the edited map after the commit lists the committed species.
      const label = await putSign(f.map, 1);
      const text = f.planned(env, f.map, label);
      expect(text).toContain(swap.toName);
      expect(text).not.toContain(swap.fromName);
    }, 120_000);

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
