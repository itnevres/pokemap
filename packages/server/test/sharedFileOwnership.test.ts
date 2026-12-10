import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BlockEditRefusal } from "@pokemap/core/blockEdit/types";
import type { EditSession } from "@pokemap/core/write/save";
import type { GbcEditSession } from "@pokemap/core/gbc/write/save";
import { GBA_WILD_ENCOUNTERS_PATH, holdsSharedFile, requireSharedFileOwnership, sharedFileOwner } from "../src/sharedFileOwnership.js";

const ROOT = resolve("shared-file-root");
const FISH = "data/wild/fish.asm";

/** Only the fields the ownership check reads; the rest of a session is irrelevant to it. */
const gba = (fields: Partial<EditSession> = {}): { session: EditSession } => ({ session: { ...fields } as EditSession });
const gbc = (fields: Partial<GbcEditSession> = {}): { session: GbcEditSession } => ({ session: { eventsText: "", ...fields } as GbcEditSession });
const encounters = (edits: number, inserts = 0): EditSession["encounterEdits"] => ({
  originalJson: "{}",
  edits: Array.from({ length: edits }, () => ({}) as never),
  inserts: Array.from({ length: inserts }, () => ({}) as never),
});
const fishEdit = { path: FISH, before: "a", after: "b" };

function refusal(run: () => void): BlockEditRefusal {
  try { run(); } catch (e) { return e as BlockEditRefusal; }
  throw new Error("expected a refusal");
}

describe("holdsSharedFile", () => {
  it("GBA: staged encounter edits or inserts hold wild_encounters.json, an empty staging does not", () => {
    expect(holdsSharedFile(gba({ encounterEdits: encounters(1) }).session, ROOT, GBA_WILD_ENCOUNTERS_PATH)).toBe(true);
    expect(holdsSharedFile(gba({ encounterEdits: encounters(0, 1) }).session, ROOT, GBA_WILD_ENCOUNTERS_PATH)).toBe(true);
    expect(holdsSharedFile(gba({ encounterEdits: encounters(0) }).session, ROOT, GBA_WILD_ENCOUNTERS_PATH)).toBe(false);
    expect(holdsSharedFile(gba().session, ROOT, GBA_WILD_ENCOUNTERS_PATH)).toBe(false);
  });

  it("GBA: encounter edits hold only the wild file, not other files", () => {
    expect(holdsSharedFile(gba({ encounterEdits: encounters(2) }).session, ROOT, "include/constants/flags.h")).toBe(false);
  });

  it("GBA: a scriptReplaces entry holds its file, compared after resolving against the root", () => {
    const session = gba({ scriptReplaces: [{ path: "include/constants/flags.h", before: "a", after: "b" }] }).session;
    expect(holdsSharedFile(session, ROOT, "include/constants/flags.h")).toBe(true);
    expect(holdsSharedFile(session, ROOT, "include/constants/../constants/flags.h")).toBe(true);
    expect(holdsSharedFile(session, ROOT, "include/constants/vars.h")).toBe(false);
  });

  it("GBC: a constEdits entry holds its file, and only that file", () => {
    const session = gbc({ constEdits: [fishEdit] }).session;
    expect(holdsSharedFile(session, ROOT, FISH)).toBe(true);
    expect(holdsSharedFile(session, ROOT, "data/wild/./fish.asm")).toBe(true);
    expect(holdsSharedFile(session, ROOT, "data/wild/treemons.asm")).toBe(false);
    expect(holdsSharedFile(gbc().session, ROOT, FISH)).toBe(false);
  });
});

describe("requireSharedFileOwnership", () => {
  it("refuses a second map while another holds staged GBA encounter edits, naming the owner", () => {
    const entries: [string, { session: EditSession }][] = [["Route101", gba({ encounterEdits: encounters(1) })], ["Route102", gba()]];
    const e = refusal(() => requireSharedFileOwnership(entries, ROOT, "Route102", GBA_WILD_ENCOUNTERS_PATH));
    expect(e).toBeInstanceOf(BlockEditRefusal);
    expect(e.code).toBe("NOT_OWNER");
    expect(e.message).toBe(`${GBA_WILD_ENCOUNTERS_PATH}: Route101 has unsaved edits to this file; save or discard them there first`);
  });

  it("refuses a second map while another holds a GBC wild constEdits entry", () => {
    const entries: [string, { session: GbcEditSession }][] = [["CherrygroveCity", gbc({ constEdits: [fishEdit] })], ["NewBarkTown", gbc()]];
    const e = refusal(() => requireSharedFileOwnership(entries, ROOT, "NewBarkTown", FISH));
    expect(e.code).toBe("NOT_OWNER");
    expect(e.message).toBe(`${FISH}: CherrygroveCity has unsaved edits to this file; save or discard them there first`);
  });

  it("allows the owner itself", () => {
    const entries: [string, { session: GbcEditSession }][] = [["A", gbc({ constEdits: [fishEdit] })], ["B", gbc()]];
    expect(() => requireSharedFileOwnership(entries, ROOT, "A", FISH)).not.toThrow();
    const gbaEntries: [string, { session: EditSession }][] = [["A", gba({ encounterEdits: encounters(1) })]];
    expect(() => requireSharedFileOwnership(gbaEntries, ROOT, "A", GBA_WILD_ENCOUNTERS_PATH)).not.toThrow();
  });

  it("allows a different file than the one the other map holds", () => {
    const entries: [string, { session: GbcEditSession }][] = [["A", gbc({ constEdits: [fishEdit] })], ["B", gbc()]];
    expect(() => requireSharedFileOwnership(entries, ROOT, "B", "data/wild/treemons.asm")).not.toThrow();
    const gbaEntries: [string, { session: EditSession }][] = [["A", gba({ encounterEdits: encounters(1) })], ["B", gba()]];
    expect(() => requireSharedFileOwnership(gbaEntries, ROOT, "B", "include/constants/flags.h")).not.toThrow();
  });

  it("allows everything when no other session is open", () => {
    expect(() => requireSharedFileOwnership([], ROOT, "A", FISH)).not.toThrow();
    expect(() => requireSharedFileOwnership([["A", gba()]], ROOT, "A", GBA_WILD_ENCOUNTERS_PATH)).not.toThrow();
  });

  it("names the alphabetically first owner when two maps hold the file, whatever the entry order", () => {
    const held = gbc({ constEdits: [fishEdit] });
    const forward: [string, { session: GbcEditSession }][] = [["Zubat", held], ["Azalea", gbc({ constEdits: [fishEdit] })], ["Mine", gbc()]];
    const e = refusal(() => requireSharedFileOwnership(forward, ROOT, "Mine", FISH));
    expect(e.message).toBe(`${FISH}: Azalea has unsaved edits to this file; save or discard them there first`);
    expect(sharedFileOwner([...forward].reverse(), ROOT, "Mine", FISH)).toBe("Azalea");
  });

  it("uses the code it is given", () => {
    const entries: [string, { session: GbcEditSession }][] = [["A", gbc({ constEdits: [fishEdit] })]];
    expect(refusal(() => requireSharedFileOwnership(entries, ROOT, "B", FISH, "SHARED_GRID")).code).toBe("SHARED_GRID");
  });
});
