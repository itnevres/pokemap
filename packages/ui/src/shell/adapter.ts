import type { ReactNode } from "react";
import type { DataDefect } from "@pokemap/core/defects/types";
import type { ToolKind } from "../components/Toolbar.js";
import type { MapGroupsData } from "../components/MapTree.js";
import type { MapVisibilityInfo } from "../world/visibility.js";
import type { UseDungeonsResult } from "../hooks/useDungeons.js";
import type { UseContextEditingArgs, ContextEditing } from "../shared/useContextEditing.js";
import type { useStrokeChainRegistry } from "../shared/useStrokeChain.js";
import type { PatternLibrary } from "../shared/patternApi.js";
import type { TerrainLibrary } from "../shared/terrainApi.js";

export type Family = "gba" | "gbc";
export type Mode = "map" | "world" | "dungeon" | "regionMap";

/** What only one engine does today (Plan 9). Flags marked "descriptive" have no reader yet; a test pins their values. */
export interface Capabilities {
  collisionTool: boolean;       // read: toolbar tool list (toolsFor)
  elevationOverlay: boolean;    // descriptive (MapCanvas owns the toggle); read from Plan 11
  addEvent: boolean;            // descriptive (the inspector is per family); read from Plan 10
  pokemonIndicator: boolean;             // read: toolbar "Pok\u00e9mon Indicator"
  signTool: boolean;            // read: toolbar Sign tool
  blockEditor: boolean;         // read: toolbar Edit block tool (toolsFor)
  terrain: boolean;             // read: toolbar Terrain tool (toolsFor)
  timeOfDay: boolean;           // read: header slot
  encounters: boolean;          // read: toolbar "Encounters" button and the Indicator dialog's "Edit encounters" (Plan 3 row 3e)
  regionMap: boolean;           // read: header "Town map" button (Plan 15a)
}

export const GBA_CAPABILITIES: Capabilities = {
  collisionTool: true, elevationOverlay: true, addEvent: true, pokemonIndicator: true, signTool: true, blockEditor: true, terrain: true, timeOfDay: false, encounters: true, regionMap: true,
};

export const GBC_CAPABILITIES: Capabilities = {
  collisionTool: false, elevationOverlay: false, addEvent: false, pokemonIndicator: true, signTool: true, blockEditor: true, terrain: true, timeOfDay: true, encounters: true, regionMap: true,
};

export const ALL_TOOLS: ToolKind[] = ["pencil", "rect", "bucket", "dropper", "shift", "collision", "sign", "editBlock", "terrain"];

/** The toolbar's tool list for a family, in toolbar order. */
export const toolsFor = (caps: Capabilities): ToolKind[] => ALL_TOOLS.filter((k) => (k !== "collision" || caps.collisionTool) && (k !== "sign" || caps.signTool) && (k !== "editBlock" || caps.blockEditor) && (k !== "terrain" || caps.terrain));

/** The runtime hook's only inputs. Everything else reaches the render slots as ShellSlots. */
export interface RuntimeArgs {
  selected: string | null;
  mode: Mode;
  requestPrompt(go: () => void): void;
}

/** What FamilyApp hands the runtime's render slots on every render (never hook inputs). */
export interface ShellSlots {
  jumpTarget: string | null;
  jumpToken: number;
  selectMap(name: string): void;
  selectMapFromWorld(name: string): void;
  openMapFromWorld(name: string): void;
  openWarpDestination(name: string): void;
  /** The create dialog's ghost and world-bar entry (14C-9); the World view passes both to its canvas. */
  newMap?: import("../canvas/EdgeGhost.js").EdgeGhostSlot;
  addMap?(name: string): void;
  enterContext(name: string): void;
  requestExitContext(): void;
  contextMap: string | null;
  tileVersions: ContextEditing["tileVersions"];
  onStrokeChain: ReturnType<typeof useStrokeChainRegistry>["onStrokeChain"];
  markManualPlacement(name: string): void;
}

export interface FamilyRuntime {
  groups: { data: MapGroupsData | null; error: string | null };
  /** The edit session for `selected` (beforeunload guard and context editing). */
  session: UseContextEditingArgs["session"] & { discard(): Promise<void> };
  setSwitchError(message: string | null): void;
  /** The family's switch policy. `sameMap` is true only for a tree click on the selected map. */
  leave(go: () => void, opts: { sameMap: boolean }): void;
  /** Family side effects of every selection change (after setSelected). */
  onSelected(name: string): void;
  /** Family side effects before entering in-context editing on `name`. */
  onEnterContext(name: string): void;
  /** Tree visibility before FamilyApp's manual-placement merge. */
  visibility: { placed: Map<string, MapVisibilityInfo> | null; error: string | null };
  hiddenMapTypes: ReadonlySet<string>;
  dungeons: UseDungeonsResult;
  /** Map view: error for `selected`, and whether its payload is ready to render. */
  map: {
    error: string | null;
    ready: boolean;
    name: string | null;
    /** Defects that block this map from loading; the shell shows them instead of the bare error. */
    defects?: DataDefect[];
  };
  renderMap(slots: ShellSlots): ReactNode;
  renderWorld(slots: ShellSlots): ReactNode;
  renderDungeon(mapFilter: Set<string>, slots: ShellSlots): ReactNode;
  renderRegionMap(slots: ShellSlots): ReactNode;
  headerExtras: ReactNode;
  /** At <main> level in every mode. */
  banners: ReactNode;
  /** Siblings after SaveDialog at <main> level. */
  modals: ReactNode;
  saveDialog: { open: boolean; setOpen(open: boolean): void; onCommitted(): void };
}

export type FieldSpec = { key: string; label: string; kind: "select" | "text" | "number" | "multiline" | "source";
  options?: string[]; locked?: boolean; modes?: ("existing" | "copy" | "new")[]; showIf?: (v: Record<string, string>) => boolean };
export interface AddEventContext { mapName: string; x: number; y: number; options: import("@pokemap/core/addEvent/types").EventOptions; map: import("@pokemap/core/addEvent/types").MapEventOptions }
export interface AddEventFieldAdapter {
  family: Family;
  addEventFields(kind: import("@pokemap/core/addEvent/types").EventKind, objectType: import("@pokemap/core/addEvent/types").ObjectType, ctx: AddEventContext): FieldSpec[];
  addEventDefaults(kind: import("@pokemap/core/addEvent/types").EventKind, objectType: import("@pokemap/core/addEvent/types").ObjectType, ctx: AddEventContext): Record<string, string>;
}

export interface BlockEditorSpec {
  family: "gba" | "gbc";
  width: 4 | 2;
  layers: 1 | 2;
  squareControls: ("palette" | "flip")[];
  blockFields: { key: string; label: string; optionsKey: "collision" | "behaviors" | "layerTypes" }[];
  modes: ("1x1" | "2x2" | "4x4")[];
}

export interface EngineAdapter {
  blockEditorSpec?: BlockEditorSpec;
  createMap?: import("../shared/CreateMapDialog.js").CreateMapSpec;
  /** Plan 14A 14A-6 (B9): the saved-pattern library (list, create, rename, delete). Both families call the same
   *  `/api/patterns` routes; the hub mounts the right family's project behind them. */
  patterns?: PatternLibrary;
  /** Plan 14B-5a: the terrain brush library (list, create, replace, rename, delete). Both families call the same
   *  `/api/terrain-brushes` routes; the hub mounts the right family's project behind them. */
  terrain?: TerrainLibrary;
  family: Family;
  addEventFields: AddEventFieldAdapter["addEventFields"];
  addEventDefaults: AddEventFieldAdapter["addEventDefaults"];
  /** Shown after the title ("Crystal" for GBC); null renders nothing (GBA). */
  label: string | null;
  capabilities: Capabilities;
  /** Called once per render of FamilyApp. The adapter never changes within a mount (Root keys the shell on
   *  family:root:gen), so the hook order inside it is fixed. */
  useRuntime(args: RuntimeArgs): FamilyRuntime;
}
