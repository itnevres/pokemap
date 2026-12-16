import type { MapHeader } from "@pokemap/core/load/maps";
import type { GbaHeaderOptions } from "@pokemap/core/header/gbaOptions";
import type { GbcHeader } from "@pokemap/core/gbc/edit/header";
import type { GbcHeaderOptions } from "@pokemap/core/header/gbcOptions";
import type { HeaderPayloadOf } from "../../src/shared/headerModel.js";

export type HeaderPayload = HeaderPayloadOf<MapHeader, GbaHeaderOptions>;
export type GbcHeaderPayload = HeaderPayloadOf<GbcHeader, GbcHeaderOptions>;

/** A GBA header payload typed from the server's own header and option types (core): all ten scalars; `over` changes the STAGED header, `original` stays the file's. */
export function gbaHeaderPayload(over: HeaderPayload["header"] = {}, pending: string[] = Object.keys(over)): HeaderPayload {
  const original: HeaderPayload["header"] = {
    music: "MUS_LITTLEROOT", weather: "WEATHER_SUNNY", map_type: "MAP_TYPE_TOWN", region_map_section: "MAPSEC_LITTLEROOT_TOWN", battle_scene: "MAP_BATTLE_SCENE_NORMAL",
    requires_flash: false, allow_cycling: true, allow_escaping: false, allow_running: true, show_map_name: true,
  };
  return {
    mapName: "LittlerootTown", header: { ...original, ...over }, original, pending,
    options: {
      weather: ["WEATHER_SUNNY", "WEATHER_RAIN"], mapType: ["MAP_TYPE_TOWN", "MAP_TYPE_ROUTE"], battleScene: ["MAP_BATTLE_SCENE_NORMAL", "MAP_BATTLE_SCENE_GYM"],
      music: ["MUS_LITTLEROOT", "MUS_ROUTE101", "MUS_HG_END"], regionMapSection: ["MAPSEC_LITTLEROOT_TOWN", "MAPSEC_ROUTE_101"],
    },
  };
}

/** A GBC header payload typed from the server's own header and option types (core): the six `maps.asm` fields. `music` is a compound expression by default, which no option list holds. */
export function gbcHeaderPayload(over: Partial<GbcHeaderPayload["header"]> = {}, pending: string[] = Object.keys(over)): GbcHeaderPayload {
  const original: GbcHeaderPayload["header"] = {
    environment: "TOWN", landmark: "LANDMARK_NEW_BARK_TOWN", music: "MUSIC_NEW_BARK_TOWN", phoneFlag: "FALSE", palette: "PALETTE_DAY", fishingGroup: "FISHGROUP_SHORE",
  };
  return {
    mapName: "NewBarkTown", header: { ...original, ...over }, original, pending,
    options: {
      environment: ["TOWN", "ROUTE"], landmark: ["LANDMARK_NEW_BARK_TOWN", "LANDMARK_ROUTE_29"], music: ["MUSIC_NEW_BARK_TOWN", "MUSIC_ROUTE_29"],
      phoneFlag: ["FALSE", "TRUE"], palette: ["PALETTE_DAY", "PALETTE_NITE"], fishingGroup: ["FISHGROUP_SHORE", "FISHGROUP_OCEAN"],
    },
  };
}
