import { describe, expect, it } from "vitest";
import { gbcHeaderFields } from "../../src/gbc/headerFields.js";
import { gbcHeaderPayload } from "../shared/headerFixtures.js";

describe("gbcHeaderFields", () => {
  it("lists the six maps.asm fields, no tileset", () => {
    const { mapName, fields } = gbcHeaderFields.parse(gbcHeaderPayload());
    expect(mapName).toBe("NewBarkTown");
    expect(fields.map(f => f.key)).toEqual(["environment", "landmark", "music", "phoneFlag", "palette", "fishingGroup"]);
  });

  it("keeps a compound music value as staged text and lists the server's options beside it", () => {
    const payload = gbcHeaderPayload({ music: "MUSIC_A, MUSIC_B" });
    const music = gbcHeaderFields.parse(payload).fields.find(f => f.key === "music")!;
    expect(music.value).toBe("MUSIC_A, MUSIC_B");
    expect(music.original).toBe("MUSIC_NEW_BARK_TOWN");
    expect(music.options).toEqual(["MUSIC_NEW_BARK_TOWN", "MUSIC_ROUTE_29"]);
    expect(music.changed).toBe(true);
  });

  it("the phone flag is a TRUE/FALSE list sent as text", () => {
    const phone = gbcHeaderFields.parse(gbcHeaderPayload()).fields.find(f => f.key === "phoneFlag")!;
    expect(phone.options).toEqual(["FALSE", "TRUE"]);
    expect(gbcHeaderFields.body("phoneFlag", "TRUE")).toEqual({ key: "phoneFlag", value: "TRUE" });
    expect(gbcHeaderFields.body("fishingGroup", "FISHGROUP_OCEAN")).toEqual({ key: "fishingGroup", value: "FISHGROUP_OCEAN" });
  });

  it("throws on a payload of the wrong shape", () => {
    expect(() => gbcHeaderFields.parse({ mapName: "X", header: {} })).toThrow();
  });
});
