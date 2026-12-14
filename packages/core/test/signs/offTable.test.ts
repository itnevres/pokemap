import { describe, expect, it } from "vitest";
import { offTableSigns } from "../../src/signs/offTable.js";

const set = (...names: string[]) => new Set(names);
const sign = (scriptLabel: string, text: string) => ({ scriptLabel, text });

describe("offTableSigns", () => {
  it("lists a sign naming a species that was in the table before and is gone after", () => {
    expect(offTableSigns([sign("A", "I SAW PIDGEY HERE")], set("PIDGEY", "RATTATA"), set("RATTATA")))
      .toEqual([{ scriptLabel: "A", species: ["PIDGEY"] }]);
  });

  it("matches whole words only (PIDGEYOTTO does not hit PIDGEY, and PIDGEY does not hit PIDGEYOTTO)", () => {
    const signs = [sign("A", "PIDGEYOTTO NEST"), sign("B", "A PIDGEY NEST"), sign("C", "X-PIDGEY, PIDGEY!")];
    expect(offTableSigns(signs, set("PIDGEY"), set())).toEqual([
      { scriptLabel: "B", species: ["PIDGEY"] }, { scriptLabel: "C", species: ["PIDGEY"] }]);
    expect(offTableSigns([sign("A", "PIDGEY ONLY")], set("PIDGEYOTTO"), set())).toEqual([]);
  });

  it("is case-insensitive and collapses newlines and runs of whitespace to single spaces", () => {
    expect(offTableSigns([sign("A", "see mr.\nmime\n\n  now")], set("MR. MIME"), set()))
      .toEqual([{ scriptLabel: "A", species: ["MR. MIME"] }]);
    expect(offTableSigns([sign("A", "Pidgey\tnest\r\nhere")], set("PIDGEY"), set()))
      .toEqual([{ scriptLabel: "A", species: ["PIDGEY"] }]);
  });

  it("does not list a species that is in both sets, nor one that was never in `before`", () => {
    const signs = [sign("A", "PIDGEY and RATTATA and ZUBAT")];
    // PIDGEY stays; RATTATA is only in `after`; ZUBAT was never in the table at all.
    expect(offTableSigns(signs, set("PIDGEY"), set("PIDGEY", "RATTATA"))).toEqual([]);
    expect(offTableSigns(signs, set("PIDGEY", "RATTATA"), set("PIDGEY", "RATTATA"))).toEqual([]);
    expect(offTableSigns(signs, set(), set("PIDGEY"))).toEqual([]);
  });

  it("lists several species of one sign, and skips signs with no hit", () => {
    const signs = [sign("A", "ZUBAT, PIDGEY and RATTATA"), sign("B", "NOTHING HERE"), sign("C", "ZUBAT")];
    expect(offTableSigns(signs, set("PIDGEY", "RATTATA", "ZUBAT"), set("RATTATA"))).toEqual([
      { scriptLabel: "A", species: ["PIDGEY", "ZUBAT"] }, { scriptLabel: "C", species: ["ZUBAT"] }]);
  });

  it("returns species alphabetically whatever order `before` iterates in, and signs in input order", () => {
    const signs = [sign("Z", "ODDISH GLOOM VILEPLUME"), sign("A", "GLOOM")];
    const one = offTableSigns(signs, set("VILEPLUME", "ODDISH", "GLOOM"), set());
    const two = offTableSigns(signs, set("GLOOM", "VILEPLUME", "ODDISH"), set());
    expect(one).toEqual(two);
    expect(one).toEqual([{ scriptLabel: "Z", species: ["GLOOM", "ODDISH", "VILEPLUME"] }, { scriptLabel: "A", species: ["GLOOM"] }]);
  });

  it("matches names with regex metacharacters and non-ASCII letters literally", () => {
    const before = set("MR. MIME", "FARFETCH'D", "NIDORAN♀", "NIDORAN♂", "PORYGON2", "HO-OH", "PORYGON");
    const signs = [
      sign("A", "WATCH FOR MR. MIME"), sign("B", "FARFETCH'D LIVES HERE"), sign("C", "A NIDORAN♀ LIVES HERE"),
      sign("D", "PORYGON2 ROOM"), sign("E", "HO-OH TRAIL"), sign("F", "MR MIME"), sign("G", "MRX MIME"),
    ];
    const hits = Object.fromEntries(offTableSigns(signs, before, set()).map((s) => [s.scriptLabel, s.species]));
    expect(hits).toEqual({
      A: ["MR. MIME"], B: ["FARFETCH'D"], C: ["NIDORAN♀"], D: ["PORYGON2"], E: ["HO-OH"],
    }); // "MR MIME" / "MRX MIME" do not match the "." (it is escaped), PORYGON2 does not hit PORYGON, ♀ is not ♂
  });

  it("returns nothing when no species was dropped", () => {
    expect(offTableSigns([sign("A", "PIDGEY")], set("PIDGEY"), set("PIDGEY"))).toEqual([]);
    expect(offTableSigns([], set("PIDGEY"), set())).toEqual([]);
  });

  it("is not stateful across signs (no sticky lastIndex)", () => {
    const signs = [sign("A", "PIDGEY"), sign("B", "PIDGEY"), sign("C", "PIDGEY")];
    expect(offTableSigns(signs, set("PIDGEY"), set()).map((s) => s.scriptLabel)).toEqual(["A", "B", "C"]);
  });
});
