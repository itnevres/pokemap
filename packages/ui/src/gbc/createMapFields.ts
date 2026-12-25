import type { CreateMapSpec } from "../shared/CreateMapDialog.js";
import { changedHeader } from "../shared/CreateMapDialog.js";
import type { FieldSpec } from "../shell/adapter.js";
import { freeGbcSides } from "./worldSurface.js";

const SELECTS = [["environment", "Environment"], ["landmark", "Landmark"], ["music", "Music"], ["phoneFlag", "Phone service flag"], ["palette", "Palette"], ["fishGroup", "Fishing group"]] as const;
const DIRECTIONS = { up: "north", down: "south", left: "west", right: "east" } as const;

/** Core's planner derives the same: `FuchsiaPokecenter2FBeta` -> `FUCHSIA_POKECENTER_2F_BETA`, `Route48` -> `ROUTE_48`. */
function upperSnake(name: string): string {
  return name.replace(/([a-z])([A-Z0-9])/g, "$1_$2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2").toUpperCase().replace(/__+/g, "_");
}

export const gbcCreateMap: CreateMapSpec = {
  sides: freeGbcSides,
  constants: (name) => ({ mapConst: upperSnake(name) }),
  tilesetFields: (o) => [{ key: "tileset", label: "Tileset", kind: "select", options: o.tilesets }],
  headerFields: (o) => [
    ...SELECTS.map(([key, label]): FieldSpec => ({ key: `header.${key}`, label, kind: "select", options: o.headerOptions[key] })),
    { key: "header.border", label: "Border block", kind: "number" },
  ],
  defaults: (o) => ({ tileset: o.tileset! }),
  form: (v, o, { neighbour, side, offset }) => ({
    name: v.name!,
    mapConst: v.mapConst!,
    group: v.group!,
    source: v.contents === "copy"
      ? { kind: "copy", fromMap: v.fromMap! }
      : { kind: "blank", width: Number(v.width), height: Number(v.height), tileset: v.tileset! },
    ...changedHeader(v, o, (key, value) => (key === "border" ? Number(value) : value)),
    connection: { neighbour, direction: DIRECTIONS[side], offset: -offset },
  }),
};
