import type { CreateMapOptions, CreateMapSpec } from "../shared/CreateMapDialog.js";
import { changedHeader } from "../shared/CreateMapDialog.js";
import type { FieldSpec } from "../shell/adapter.js";

const SELECTS = [["music", "Music"], ["weather", "Weather"], ["map_type", "Map type"], ["region_map_section", "Map section"], ["battle_scene", "Battle scene"]] as const;
const FLAGS = [["requires_flash", "Requires flash"], ["allow_cycling", "Allow cycling"], ["allow_escaping", "Allow escaping"], ["allow_running", "Allow running"], ["show_map_name", "Show map name"]] as const;

/** Core's planner derives the same: `NewBarkTown` -> `NEW_BARK_TOWN`, `Route48` -> `ROUTE48`. */
function upperSnake(name: string): string {
  return name.replace(/([a-z])([A-Z])/g, "$1_$2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2").toUpperCase().replace(/__+/g, "_");
}

export const gbaCreateMap: CreateMapSpec = {
  sides: async () => ["up", "down", "left", "right"],
  constants: (name) => ({ mapId: name && `MAP_${upperSnake(name)}`, layoutId: name && `LAYOUT_${upperSnake(name)}` }),
  tilesetFields: (o: CreateMapOptions): FieldSpec[] => [
    { key: "primary", label: "Primary tileset", kind: "select", options: o.primaryTilesets },
    { key: "secondary", label: "Secondary tileset", kind: "select", options: o.secondaryTilesets },
  ],
  headerFields: (o) => [
    ...SELECTS.map(([key, label]): FieldSpec => o.headerOptions[key]?.length
      ? { key: `header.${key}`, label, kind: "select", options: o.headerOptions[key] }
      : { key: `header.${key}`, label, kind: "text" }),
    ...FLAGS.filter(([key]) => o.header[key] !== undefined)
      .map(([key, label]): FieldSpec => ({ key: `header.${key}`, label, kind: "select", options: ["true", "false"] })),
  ],
  defaults: (o) => ({ primary: o.primary!, secondary: o.secondary! }),
  form: (v, o, { neighbour, side, offset }) => ({
    name: v.name!,
    mapId: v.mapId!,
    layoutId: v.layoutId!,
    group: v.group!,
    source: v.contents === "copy"
      ? { kind: "copy", fromMap: v.fromMap! }
      : { kind: "blank", width: Number(v.width), height: Number(v.height), primary: v.primary!, secondary: v.secondary! },
    ...(v.layoutVersion && { layoutVersion: v.layoutVersion }),
    ...changedHeader(v, o, (key, value) => (FLAGS.some(([flag]) => flag === key) ? value === "true" : value)),
    connection: { neighbour, direction: side, offset: -offset },
  }),
};
