import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { checkPositions, readGbcClassBlocks, readGbcGroups } from "../../src/trainers/gbcTrainers.js";
import { gbcCorpusRoots, gbcRootLabel } from "../gbc/helpers/corpus.js";

// Read-only over the test-root copies of PerfPlus and pret/pokecrystal (D22, D29: nothing is written).
// Measured 2026-12-06 (the spec's "537 PerfPlus headers" is 541: both corpora have 541).
const PINS = {
  subject: { classes: 68, groups: 67, headers: 541, consts: 541, kinds: { NORMAL: 394, MOVES: 100, ITEM: 23, ITEM_MOVES: 3 }, unsupported: { variable: 21 } },
  pret: { classes: 68, groups: 67, headers: 541, consts: 541, kinds: { NORMAL: 397, MOVES: 121, ITEM: 20, ITEM_MOVES: 3 }, unsupported: {} },
} as const;

const roots = gbcCorpusRoots();
const skipReason = roots.length === 0 ? "no GBC corpus root (PerfPlus, pret) is on this machine" : "";

describe.skipIf(roots.length === 0)(`GBC trainer readers over the corpus${skipReason ? ` (skipped: ${skipReason})` : ""}`, () => {
  for (const root of roots) {
    const label = gbcRootLabel(root);
    const pin = PINS[label];
    const constants = readFileSync(join(root, "constants/trainer_constants.asm"), "utf8");
    const parties = readFileSync(join(root, "data/trainers/parties.asm"), "utf8");
    const blocks = readGbcClassBlocks(constants);
    const groups = readGbcGroups(parties);
    const trainers = groups.flatMap((g) => g.trainers);

    describe(label, () => {
      it("counts: every class, group and header is seen (none silently dropped)", () => {
        expect(blocks).toHaveLength(pin.classes);
        expect(blocks[0]!.className).toBe("TRAINER_NONE");
        expect(groups).toHaveLength(pin.groups);
        expect(trainers).toHaveLength(pin.headers);
        expect(blocks.slice(1).reduce((n, b) => n + b.consts.length, 0)).toBe(pin.consts);
      });

      it("every class is consistent (group header count equals const count), no block irregular, no group malformed", () => {
        const checks = checkPositions(blocks, groups);
        expect(checks).toHaveLength(pin.classes - 1);
        expect(checks.filter((c) => !c.ok).map((c) => `${c.className}: ${c.reason}`)).toEqual([]);
        expect(blocks.filter((b) => b.irregular !== undefined)).toEqual([]);
        expect(groups.filter((g) => g.malformed !== undefined)).toEqual([]);
      });

      it("trainers by kind; the unsupported ones are exactly the pinned ones", () => {
        const kinds: Record<string, number> = {};
        const unsupported: Record<string, number> = {};
        for (const t of trainers) {
          if (t.kind !== null) kinds[t.kind] = (kinds[t.kind] ?? 0) + 1;
          if (t.unsupported !== undefined) {
            const key = /variable/i.test(t.unsupported) ? "variable" : t.unsupported;
            unsupported[key] = (unsupported[key] ?? 0) + 1;
          }
        }
        expect(kinds).toEqual(pin.kinds);
        expect(unsupported).toEqual(pin.unsupported);
        expect(trainers.every((t) => t.terminated)).toBe(true);
      });

      it("every supported trainer's members parse (1 to 6, level and species present)", () => {
        for (const t of trainers.filter((x) => x.kind !== null)) {
          expect(t.members.length, t.name).toBeGreaterThanOrEqual(1);
          expect(t.members.length, t.name).toBeLessThanOrEqual(6);
          for (const m of t.members) expect(m.level !== "" && m.species !== "").toBe(true);
        }
      });

      it("spans re-slice the file: consts and trainers in order, non-overlapping, each slice the text it names", () => {
        let end = 0;
        for (const b of blocks) {
          for (const c of b.consts) {
            expect(c.start).toBeGreaterThanOrEqual(end);
            expect(constants.slice(c.start, c.end)).toMatch(new RegExp(String.raw`^\s*const\s+${c.name}\b`));
            end = c.end;
          }
        }
        end = 0;
        for (const g of groups) {
          expect(parties.slice(g.start, g.labelEnd)).toBe(`${g.label}:`);
          for (const t of g.trainers) {
            expect(t.start).toBeGreaterThanOrEqual(end);
            const text = parties.slice(t.start, t.end);
            const first = text.split("\n")[0]!;
            expect(first).toMatch(/^\s*db\s+"/);
            expect(first).toContain(`"${t.name}@"`);
            expect(first).toContain(t.typeText);
            expect(text).toMatch(/\bdb\s+-1\b[^\n]*$/);
            for (const m of t.members) expect(parties.slice(m.start, m.end)).toMatch(/^\s*db\s/);
            end = t.end;
          }
          expect(g.lastEnd).toBe(g.trainers.length > 0 ? g.trainers[g.trainers.length - 1]!.end : g.labelEnd);
        }
      });

      it("whole-file reconstruction: group labels, trainers and consts plus the gaps between them rebuild each file exactly (F15)", () => {
        const rebuild = (text: string, spans: { start: number; end: number }[]): string => {
          let out = "";
          let cursor = 0;
          for (const s of spans) {
            expect(s.start).toBeGreaterThanOrEqual(cursor);
            expect(s.end).toBeGreaterThan(s.start);
            expect(s.end).toBeLessThanOrEqual(text.length);
            out += text.slice(cursor, s.start) + text.slice(s.start, s.end);
            cursor = s.end;
          }
          return out + text.slice(cursor);
        };
        // Spans in file order across all groups: a group's label, then its trainers.
        const partySpans = groups.flatMap((g) => [{ start: g.start, end: g.labelEnd }, ...g.trainers.map((t) => ({ start: t.start, end: t.end }))]);
        expect(rebuild(parties, partySpans)).toBe(parties);
        expect(rebuild(constants, blocks.flatMap((b) => b.consts.map((c) => ({ start: c.start, end: c.end }))))).toBe(constants);
      });

      it("CRLF text gives the same structure", () => {
        const crlfBlocks = readGbcClassBlocks(constants.replace(/\r?\n/g, "\r\n"));
        const crlfGroups = readGbcGroups(parties.replace(/\r?\n/g, "\r\n"));
        expect(crlfBlocks.map((b) => b.consts.map((c) => c.name))).toEqual(blocks.map((b) => b.consts.map((c) => c.name)));
        expect(crlfGroups.map((g) => g.trainers.map((t) => `${t.name}:${t.kind}:${t.members.length}`))).toEqual(groups.map((g) => g.trainers.map((t) => `${t.name}:${t.kind}:${t.members.length}`)));
      });
    });
  }
});
