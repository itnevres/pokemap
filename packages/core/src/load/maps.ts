export type ConnectionDirection = "up" | "down" | "left" | "right" | "dive" | "emerge";

export interface Connection {
  map: string;
  offset: number;
  direction: ConnectionDirection;
}

export interface ObjectEvent {
  graphicsId: string;
  x: number;
  y: number;
  elevation: number;
  movementType: string;
  movementRangeX: number;
  movementRangeY: number;
  trainerType: string;
  trainerSightOrBerryTreeId: string;
  script: string;
  flag: string;
}

export interface WarpEvent {
  x: number;
  y: number;
  elevation: number;
  destMap: string;
  destWarpId: string;
}

export interface CoordEvent {
  type?: string;
  x: number;
  y: number;
  elevation: number;
  [k: string]: unknown;
}

export interface BgEvent {
  type: string;
  x: number;
  y: number;
  elevation: number;
  [k: string]: unknown;
}

/** The ten scalar `map.json` header fields the header editor may change, keyed by their JSON (snake_case) names. */
export const HEADER_KEYS = ["music", "weather", "map_type", "region_map_section", "battle_scene",
  "requires_flash", "allow_cycling", "allow_escaping", "allow_running", "show_map_name"] as const;
export type HeaderKey = typeof HEADER_KEYS[number];
export const HEADER_STRING_KEYS = ["music", "weather", "map_type", "region_map_section", "battle_scene"] as const;
export const HEADER_BOOLEAN_KEYS = ["requires_flash", "allow_cycling", "allow_escaping", "allow_running", "show_map_name"] as const;
/** A key absent from the file, or present with the wrong type, is `undefined`: never coerced. */
export type MapHeader = Partial<{
  music: string; weather: string; map_type: string; region_map_section: string; battle_scene: string;
  requires_flash: boolean; allow_cycling: boolean; allow_escaping: boolean; allow_running: boolean; show_map_name: boolean;
}>;

function parseHeader(r: Record<string, unknown>): MapHeader {
  const header: Record<string, string | boolean> = {};
  for (const key of HEADER_STRING_KEYS) if (typeof r[key] === "string") header[key] = r[key] as string;
  for (const key of HEADER_BOOLEAN_KEYS) if (typeof r[key] === "boolean") header[key] = r[key] as boolean;
  return header as MapHeader;
}

export interface MapData {
  id: string;
  name: string;
  layout: string;
  music: string;
  regionMapSection: string;
  mapType: string;
  weather: string;
  floorNumber?: number;
  region?: string;
  /** The editable header scalars, as read from the same JSON (a session's staged map reflects pending edits). */
  header: MapHeader;
  connections: Connection[];
  objectEvents: ObjectEvent[];
  warpEvents: WarpEvent[];
  coordEvents: CoordEvent[];
  bgEvents: BgEvent[];
}

export interface MapGroups {
  groupOrder: string[];
  groups: Record<string, string[]>;
  allMapNames(): string[];
}

export function parseMapGroups(text: string): MapGroups {
  const raw = JSON.parse(text) as Record<string, unknown>;
  const groupOrder = raw.group_order;
  // Every one of the six target trees has this key. Without the check, a fork
  // that named it differently would fail as a bare "undefined is not iterable"
  // naming no file and no cause -- the opposite of invariant I7's "refuse and
  // say what to fix".
  if (!Array.isArray(groupOrder)) {
    throw new Error("map_groups.json has no `group_order` array; cannot enumerate maps");
  }
  const order: string[] = groupOrder;
  const groups: Record<string, string[]> = {};
  for (const g of order) groups[g] = (raw[g] as string[]) ?? [];
  return { groupOrder: order, groups, allMapNames: () => order.flatMap((g) => groups[g] ?? []) };
}

export function parseMap(text: string): MapData {
  const r = JSON.parse(text) as Record<string, any>;
  return {
    id: r.id,
    name: r.name,
    layout: r.layout,
    music: r.music,
    regionMapSection: r.region_map_section,
    mapType: r.map_type,
    weather: r.weather,
    floorNumber: r.floor_number,
    region: r.region,
    header: parseHeader(r),
    // `connections` is the one event array the decomp ever writes as the bare
    // number `0` instead of `null` or `[]` for "no connections" -- measured
    // across the subject repo: 185 maps a real array, 633 the literal `0`, 391
    // `null`, 0 anything else. `0 ?? []` returns `0` because `0` is not
    // nullish, so `.map` then throws on more than half the tree. The four
    // sibling arrays below (object_events, warp_events, coord_events,
    // bg_events) never use this idiom, so they keep the plain `?? []` rather
    // than all being swept with the same guard.
    connections: (Array.isArray(r.connections) ? r.connections : []).map((c: any) => ({
      map: c.map,
      offset: Number(c.offset),
      direction: c.direction,
    })),
    objectEvents: (r.object_events ?? []).map((o: any) => ({
      graphicsId: o.graphics_id,
      x: Number(o.x),
      y: Number(o.y),
      elevation: Number(o.elevation),
      movementType: o.movement_type,
      movementRangeX: Number(o.movement_range_x),
      movementRangeY: Number(o.movement_range_y),
      trainerType: o.trainer_type,
      trainerSightOrBerryTreeId: String(o.trainer_sight_or_berry_tree_id),
      script: o.script,
      flag: String(o.flag),
    })),
    warpEvents: (r.warp_events ?? []).map((w: any) => ({
      x: Number(w.x),
      y: Number(w.y),
      elevation: Number(w.elevation),
      destMap: w.dest_map,
      destWarpId: String(w.dest_warp_id),
    })),
    coordEvents: r.coord_events ?? [],
    bgEvents: r.bg_events ?? [],
  };
}
