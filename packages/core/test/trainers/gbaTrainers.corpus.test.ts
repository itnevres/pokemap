import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  readGbaOpponents,
  readGbaTrainerRows,
  readGbaParties,
} from "../../src/trainers/gbaTrainers.js";
import type { Span } from "../../src/trainers/gbaTrainers.js";
import { hasProject, SUBJECT_ROOT, REFERENCE_ROOTS } from "../helpers/corpus.js";

/** Subject counts. The opaque row count is conductor-corrected after the first real run. */
const SUBJECT_ROWS = 1366;
const SUBJECT_OPAQUE_ROWS = 1;
const SUBJECT_OPAQUE_PARTIES = 0;

const OPPONENTS = "include/constants/opponents.h";
const ROWS = "src/data/trainers.h";
const PARTIES = "src/data/trainer_parties.h";
// Populate only from confirmed missing declarations in a reference checkout.
const EXPECTED_MISSING: Partial<Record<string, string[]>> = {};

const hasTrainerFiles = (root: string) =>
  [OPPONENTS, ROWS, PARTIES].every((f) => existsSync(join(root, f)));
const read = (root: string, rel: string) => readFileSync(join(root, rel), "utf8");

/** Rebuilds a file from its spans plus the gaps between them. Must equal the input. */
function rebuild(text: string, spans: Span[], ending: RegExp): string {
  let out = "";
  let cursor = 0;
  for (const [i, s] of spans.entries()) {
    expect(s.start).toBeGreaterThanOrEqual(cursor);
    if (i > 0) expect(s.start).toBeGreaterThan(spans[i - 1]!.start);
    expect(s.end).toBeGreaterThan(s.start);
    expect(s.end).toBeLessThanOrEqual(text.length);
    expect(text.slice(s.start, s.end)).toMatch(ending);
    out += text.slice(cursor, s.start) + text.slice(s.start, s.end);
    cursor = s.end;
  }
  return out + text.slice(cursor);
}

const CANDIDATES: { name: string; root: string; subject: boolean }[] = [
  { name: "subject", root: SUBJECT_ROOT, subject: true },
  ...REFERENCE_ROOTS.map((root) => ({
    name: root.split(/[\\/]/).pop() ?? root,
    root,
    subject: false,
  })),
];

for (const c of CANDIDATES) {
  const ready = hasProject(c.root) && hasTrainerFiles(c.root);
  const label = ready ? c.name : `${c.name} (skipped: project or trainer files not present)`;

  describe.skipIf(!ready)(`GBA trainer readers, corpus: ${label}`, () => {
    it("opponents: trainers plus count defines equal the numeric TRAINER-family defines", () => {
      const text = read(c.root, OPPONENTS);
      const opp = readGbaOpponents(text);
      const numeric = [
        ...text.matchAll(
          /^#define[ \t]+(TRAINER_\w+|TRAINERS_COUNT|MAX_TRAINERS_COUNT)[ \t]+\d+[ \t]*(?:\/\/.*|\/\*.*)?\r?$/gm,
        ),
      ].length;
      const counted =
        opp.trainers.length + (opp.trainersCount ? 1 : 0) + (opp.maxTrainersCount ? 1 : 0);
      expect(counted).toBe(numeric);
      const defines = [...opp.trainers, ...[opp.trainersCount, opp.maxTrainersCount].filter((d) => d !== null)];
      for (const define of defines) {
        expect(text.slice(define.span.start, define.span.end).startsWith("#define")).toBe(true);
        // The span is the whole line (a trailing comment is allowed) and must reach past the value token.
        expect(text.slice(define.span.start, define.span.end)).toMatch(/^#define[ \t]+\S+[ \t]+\d+/);
        expect(define.span.end).toBeGreaterThanOrEqual(define.valueSpan.end);
        expect(text.slice(define.valueSpan.start, define.valueSpan.end)).toMatch(/^\d+$/);
      }
      if (c.subject) {
        // File order is NOT id order (TRAINER_KANTO_ARTHUR 908 appears after id 1208), but the ids are unique and
        // together cover exactly 0..TRAINERS_COUNT-1, so the next free id is TRAINERS_COUNT (what 19-2 relies on).
        const ids = opp.trainers.map((t) => t.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect([...ids].sort((a, b) => a - b)).toEqual(ids.map((_t, i) => i));
        expect(opp.trainersCount!.value).toBe(ids.length);
      }
    });

    it("rows: parsed plus opaque equals the total, and the subject has the expected counts", () => {
      const text = read(c.root, ROWS);
      const res = readGbaTrainerRows(text);
      const parsed = res.rows.filter((r) => r.fields !== null).length;
      const opaque = res.rows.filter((r) => r.opaque !== null).length;
      expect(res.arrayCloseOffset).not.toBeNull();
      expect(parsed + opaque).toBe(res.rows.length);
      if (c.subject) {
        expect(new Set(res.rows.map((r) => r.constant))).toEqual(
          new Set([...text.matchAll(/\[(TRAINER_\w+)\]\s*=/g)].map((m) => m[1])),
        );
        expect(res.rows.length).toBe(SUBJECT_ROWS);
        expect(opaque).toBe(SUBJECT_OPAQUE_ROWS);
      }
    });

    it("rows: each parsed partyArg names a party in trainer_parties.h", () => {
      const names = new Set(readGbaParties(read(c.root, PARTIES)).parties.map((p) => p.name));
      const args = readGbaTrainerRows(read(c.root, ROWS)).rows.flatMap((r) =>
        r.fields ? [r.fields.partyArg] : [],
      );
      const missing = args.filter((a) => !names.has(a));
      expect(missing).toEqual(EXPECTED_MISSING[c.name] ?? []);
    });

    if (c.subject) {
      it("parties: opaque count matches the subject expectation", () => {
        const { parties } = readGbaParties(read(c.root, PARTIES));
        expect(parties.filter((p) => p.opaque !== null).length).toBe(SUBJECT_OPAQUE_PARTIES);
      });
    }

    it("rows: rebuilding from spans reproduces the file byte for byte, each span starts with [TRAINER_", () => {
      const text = read(c.root, ROWS);
      const { rows } = readGbaTrainerRows(text);
      expect(rebuild(text, rows.map((r) => r.span), /},?$/)).toBe(text);
      for (const r of rows) {
        expect(text.slice(r.span.start, r.span.end).startsWith("[TRAINER_")).toBe(true);
        expect(text.slice(r.span.start, r.span.end)).toMatch(c.subject ? /\},$/ : /\},?$/);
      }
    });

    it("parties: rebuilding from spans reproduces the file byte for byte, each span starts with static or const", () => {
      const text = read(c.root, PARTIES);
      const { parties } = readGbaParties(text);
      const declarations = [...text.matchAll(/^\s*(?:static\s+)?const\s+struct\s+\w+\s+(sParty_\w+)\s*\[\s*\]/gm)];
      expect(parties.length).toBe(declarations.length);
      expect(rebuild(text, parties.map((p) => p.span), /;$/)).toBe(text);
      for (const p of parties) {
        expect(/^(static|const)\b/.test(text.slice(p.span.start, p.span.end))).toBe(true);
      }
    });
  });
}
