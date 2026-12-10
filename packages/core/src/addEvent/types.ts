import type { AddGbaTrainerRequest } from "../trainers/addGbaTrainer.js";
import type { AddGbcTrainerRequest } from "../trainers/addGbcTrainer.js";

export type EventKind = "object" | "warp" | "coord" | "bg";
export type ObjectType = "npc" | "itemball" | "trainer";
/** `copyable` is set by the option loaders (N4): `true`, or why this trainer cannot be a copy source. */
export type TrainerRef = { id: string; label: string; copyable?: true | { reason: string } };
/** A copy source's party, in the member shape `addGbaTrainer` / `addGbcTrainer` take (Plan 19-5). */
export type TrainerParty =
  | { family: "gba"; id: string; kind: string; members: { species: string; lvl: number; iv: number; heldItem?: string; moves?: string[] }[] }
  | { family: "gbc"; id: string; kind: string; members: { level: number; species: string; item?: string; moves?: string[] }[] };
export type TrainerSource = TrainerParty | { reason: string };
/** Copy sources by trainer id. `layout` is set when the project's files cannot be read as a whole (every trainer is then unsupported). */
export class TrainerSources extends Map<string, TrainerSource> { layout?: string }
export type GbaBehaviors = Record<string, number>;
export interface EventOptions {
  family: "gba" | "gbc";
  sprites: string[]; movements: string[]; flags: string[]; vars: string[];
  items: string[]; trainers: TrainerRef[]; bgTypes: string[]; facings: string[];
  secretBases: string[]; palettes: string[]; maps: string[];
  objectCap: number; freeFlagSlots: number; freeVarSlots: number;
  /** Party member pickers (N10): `SPECIES_*` / `MOVE_*` on GBA, the bare constants on GBC. */
  species: string[]; moves: string[];
  /** GBA only (N6): `MAX_TRAINERS_COUNT - TRAINERS_COUNT`, less the staged new trainers. Absent when opponents.h gives no plain decimal pair. */
  trainerHeadroom?: number;
  /** N3: why "New trainer" is unavailable in this project (unsupported layout, unreadable counts or species/move lists). Absent when supported. */
  newTrainerBlocked?: string;
}
export interface MapEventOptions {
  entryPoints: string[]; localScripts: string[]; localTexts: string[]; scenes: string[];
  warps: { n: number; x: number; y: number }[];
  stagedFlags?: string[]; stagedVars?: string[];
  tileInfo?: { x: number; y: number; warpCapable: boolean }; returnsTo?: boolean;
}
export interface CopyPreview { label: string; body: string; texts: Record<string, string> }
export interface TextPreview { label: string; text: string }
/** Whole-file replacements; accumulate one entry per path, retaining the original before. */
export type FileReplace = { path: string; before: string; after: string };
export type ScriptChoice = { mode: "existing"; label: string }
  | { mode: "copy"; from: string; label: string; body: string; texts: Record<string, string> }
  | { mode: "new"; label: string; text: string };
export type TextChoice = { mode: "copy"; from: string; text: string } | { mode: "new"; text: string };
export type NameChoice = { mode: "existing"; name: string } | { mode: "new"; name: string };
export type NewTrainerChoice = AddGbaTrainerRequest | AddGbcTrainerRequest;
export interface AddEventForm {
  kind: EventKind; x: number; y: number; objectType?: ObjectType;
  fields: Record<string, string>; script?: ScriptChoice; newTrainer?: NewTrainerChoice;
  texts?: Record<"seen" | "beaten" | "after", TextChoice>; flag?: NameChoice; varName?: NameChoice;
}
export type RefusalCode = "NAME_INVALID" | "LABEL_TAKEN" | "OBJECT_CAP" | "NO_SCENES"
  | "NO_FLAG_SLOT" | "NO_VAR_SLOT" | "NO_SCRIPTS_INC" | "COPY_UNBOUNDED"
  | "COPY_FALLTHROUGH" | "COPY_FOREIGN_LOCAL" | "COPY_NOT_SCRIPT" | "BAD_OPTION"
  | "NOT_OWNER" | "NO_TRAINER_SLOT" | "NAME_TAKEN" | "SOURCE_UNSUPPORTED" | "BAD_PARTY" | "UNSUPPORTED_LAYOUT" | "BAD_NAME" | "INCONSISTENT_CLASS";
export class AddEventRefusal extends Error {
  constructor(public code: RefusalCode, message: string, public path?: string) {
    super(message); this.name = "AddEventRefusal";
  }
}
export type NameCheck = (name: string) => { taken: boolean; where?: string };
