// Plan 3 brief 3d-B (spec E11 + user ruling Q5(a)): the save plan lists signs that END OFF-TABLE (a sign the refresh does
// not rewrite whose text names a species the staged wild table dropped) and never rewrites them. Temporary subject copy
// per test and family; every species is computed from the temp-copy files at run time.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { openProject } from "@pokemap/core/project";
import { openGbcProject } from "@pokemap/core/gbc/project";
import { findGbaSign } from "@pokemap/core/signs/gbaSign";
import { findGbcSign } from "@pokemap/core/gbc/signs";
import { SUBJECT_ROOT, hasProject } from "@pokemap/core/test/helpers/corpus.js";
import { GBC_SUBJECT_ROOT, hasGbcProject } from "@pokemap/core/test/gbc/helpers/corpus.js";
import { effectiveGbaScripts, refreshGbaLinkedSigns, refreshGbcLinkedSigns } from "../src/signRefresh.js";
import { freeGbcTiles, pickSwap, stageSwap, startGba, startGbc, type Env, type Swap } from "./helpers/wildSignHarness.js";

interface Family {
  title: string;
  present: boolean;
  start: () => Promise<Env<any>>;
  map: string;
  label: (map: string, n: number) => string;
  /** The next free tile for a new sign (the session already holds the signs put before). */
  tile: (env: Env<any>, map: string, already: number) => [number, number];
  /** The sign block a save plan built NOW would carry (the pure refresh, as signPlan calls it). */
  planned: (env: Env<any>, map: string, label: string) => { body: string; text: string };
  committedText: (env: Env<any>, map: string, label: string) => string;
}

const flat = (paragraphs: string[][]) => paragraphs.flat().join(" ");
const families: Family[] = [
  {
    title: "GBA", present: hasProject(SUBJECT_ROOT), start: startGba, map: "Route101",
    label: (map, n) => `${map}_EventScript_PokemapSign${n}`,
    tile: (_env, _map, already) => [already, 0],
    planned: (env, map, label) => {
      const proj = openProject(env.root);
      const refreshed = refreshGbaLinkedSigns(proj, env.store.open(map));
      const block = findGbaSign(effectiveGbaScripts(proj, refreshed.session), label);
      return { body: block.body, text: flat(block.paragraphs) };
    },
    committedText: (env, map, label) => flat(findGbaSign(readFileSync(`${env.root}/data/maps/${map}/scripts.inc`, "utf8"), label).paragraphs),
  },
  {
    title: "GBC", present: hasGbcProject(GBC_SUBJECT_ROOT), start: startGbc, map: "Route30",
    label: (map, n) => `${map}PokemapSign${n}`,
    tile: (env, map) => freeGbcTiles(env.store.open(map).session.events, 1)[0]!,
    planned: (env, map, label) => {
      const refreshed = refreshGbcLinkedSigns(openGbcProject(env.root), env.store.open(map));
      const block = findGbcSign(refreshed.session.eventsText, label);
      return { body: block.body, text: flat(block.paragraphs) };
    },
    committedText: (env, map, label) => flat(findGbcSign(readFileSync(`${env.root}/maps/${map}.asm`, "utf8"), label).paragraphs),
  },
];

for (const f of families) {
  describe.skipIf(!f.present)(`${f.title} off-table signs in the save plan (temporary subject copy)`, () => {
    let env: Env<any>;
    let puts = 0;
    const put = async (mode: "free" | "species", text: string) => {
      const [x, y] = f.tile(env, f.map, puts);
      const r = await env.post(`/api/edit/${f.map}/sign/put`, { x, y, mode, text });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return f.label(f.map, ++puts);
    };
    const plan = async () => {
      const r = await env.get(`/api/edit/${f.map}/plan`);
      expect(r.status).toBe(200);
      expect(r.body.refusals, JSON.stringify(r.body.refusals)).toEqual([]);
      return r.body;
    };
    /** A free sign naming `name`, plus a species-linked sign, on the map. */
    const setup = async (nameOf: (swap: Swap) => string, minHolders = 1) => {
      const swap = await pickSwap(env, f.map, minHolders);
      const linked = await put("species", "");
      const free = await put("free", `I SAW ${nameOf(swap)} HERE`);
      return { swap, linked, free };
    };

    beforeEach(async () => { puts = 0; env = await f.start(); }, 120_000);
    // Every test leaves no session behind, even when an assertion throws before its own cleanup.
    afterEach(async () => {
      await env.post(`/api/edit/${f.map}/discard`);
      await env.stop();
    });

    it("lists a free sign naming a species the staged table dropped, never rewrites it, and refreshes the linked sign instead", async () => {
      const { swap, linked, free } = await setup(s => s.fromName);
      expect((await plan()).offTableSigns).toEqual([]); // nothing staged yet
      const freeBefore = f.planned(env, f.map, free);
      const linkedBefore = f.planned(env, f.map, linked);
      expect(freeBefore.text).toContain(swap.fromName);
      expect(linkedBefore.text).toContain(swap.fromName);

      await stageSwap(env, f.map, swap);
      const body = await plan();
      expect(body.offTableSigns).toEqual([{ scriptLabel: free, species: [swap.fromName] }]);
      // The free sign is byte-identical in the plan; the linked sign was rewritten to the staged table and is not listed.
      expect(f.planned(env, f.map, free).body).toBe(freeBefore.body);
      const linkedAfter = f.planned(env, f.map, linked);
      expect(linkedAfter.text).toContain(swap.toName);
      expect(linkedAfter.text).not.toContain(swap.fromName);
      expect(body.offTableSigns.map((s: { scriptLabel: string }) => s.scriptLabel)).not.toContain(linked);

      // Commit: the free sign still names the dropped species (the user decides), the linked sign was refreshed.
      const commit = await env.post(`/api/edit/${f.map}/commit`, { fingerprint: body.fingerprint });
      expect(commit.status, JSON.stringify(commit.body)).toBe(200);
      expect(f.committedText(env, f.map, free)).toBe(freeBefore.text);
      expect(f.committedText(env, f.map, linked)).toBe(linkedAfter.text);
    }, 120_000);

    it("lists nothing when no wild edit is staged", async () => {
      const { swap, free } = await setup(s => s.fromName);
      expect(swap.holders).toBeGreaterThan(0);
      const body = await plan();
      expect(body.changes.length).toBeGreaterThan(0); // the signs are staged, so this is a real plan
      expect(body.offTableSigns).toEqual([]);
      expect(f.planned(env, f.map, free).text).toContain(swap.fromName);
    }, 120_000);

    it("lists nothing while the species is still in the staged table (one slot keeps it)", async () => {
      const { swap } = await setup(s => s.fromName, 2);
      expect(swap.holders).toBeGreaterThan(1); // the pick holds the species in several slots, so one can stay
      await stageSwap(env, f.map, swap, true);
      expect((await plan()).offTableSigns).toEqual([]);
    }, 120_000);

    it("lists nothing for a sign naming a species the map never had", async () => {
      const { swap, free } = await setup(s => s.toName); // toName is in no slot of the map's table on disk
      await stageSwap(env, f.map, swap);
      const body = await plan();
      expect(body.offTableSigns).toEqual([]);
      expect(f.planned(env, f.map, free).text).toContain(swap.toName);
    }, 120_000);
  });
}
