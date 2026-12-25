import type { AtomicEntry } from "../write/atomic.js";
import type { Refusal } from "../write/guards.js";

/** The types every row of the Plan 3 layout editor shares. Types only, so the UI can import them. */

/** The place in the new map where the old content sits. */
export type Anchor = { col: "left" | "centre" | "right"; row: "top" | "middle" | "bottom" };

export type LayoutChange =
  | { kind: "resize"; map: string; width: number; height: number; anchor: Anchor }  // both families
  | { kind: "border"; map: string; width: number; height: number }                  // GBA
  | { kind: "tilesets"; map: string; primary: string; secondary: string }           // GBA
  | { kind: "tileset"; map: string; tileset: string }                               // GBC
  | { kind: "switch"; map: string; layout: string }                                 // GBA
  | { kind: "delete"; layout: string };                                             // GBA

export interface ImpactItem {
  /** For example "EVENT_MOVED". */
  code: string;
  /** The map, layout or file it is about. */
  subject: string;
  /** One sentence for the dialog. */
  message: string;
  /** Project-relative files it explains; empty for advice. */
  files: string[];
}

export interface LayoutChangePlan {
  /** Empty when refused. */
  files: AtomicEntry[];
  refusals: Refusal[];
  impact: ImpactItem[];
}
