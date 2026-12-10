import { expect, it } from "vitest";
import { closestMatches, validateConstant, withCurrent } from "../../src/header/options.js";

it("preserves unlisted current values and copies listed options", () => {
  const values = ["MUSIC_NONE", "MUSIC_GOLDENROD_CITY"];
  expect(withCurrent(values, "RADIO_TOWER_MUSIC | MUSIC_GOLDENROD_CITY")).toEqual({
    values: ["RADIO_TOWER_MUSIC | MUSIC_GOLDENROD_CITY", ...values], currentNotInList: true,
  });
  expect(withCurrent(values, "MUSIC_NONE")).toEqual({ values, currentNotInList: false });
  expect(withCurrent(values, "").values).not.toBe(values);
});
it("ranks matches and removes duplicates stably", () => {
  expect(closestMatches("WEATHER_SUNY", ["WEATHER_RAIN", "WEATHER_SUNNY", "WEATHER_SUNNY"])[0]).toBe("WEATHER_SUNNY");
  expect(closestMatches("sun", ["SUNNY", "sun", "sunrise", "SUNNY", "rain"], 3)).toEqual(["sun", "SUNNY", "sunrise"]);
  expect(closestMatches("", ["A"])).toEqual([]);
});
it("validates known constants and describes unknown ones", () => {
  expect(validateConstant("WEATHER_SUNNY", ["WEATHER_SUNNY"])).toEqual({ ok: true });
  expect(validateConstant("WEATHER_SUNY", ["WEATHER_SUNNY"])).toEqual({ ok: false, code: "UNKNOWN_CONSTANT",
    message: expect.stringContaining("WEATHER_SUNY"), closest: ["WEATHER_SUNNY"] });
  expect(validateConstant("BAD", ["GOOD"])).toMatchObject({ message: expect.stringContaining("GOOD") });
});
