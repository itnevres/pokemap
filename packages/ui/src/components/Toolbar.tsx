import "../styles/index.js";
import { useEffect, useRef } from "react";
import { TOOL_ICONS } from "./toolIcons.js";
import { shortcutBlocked } from "../shared/shortcutGuard.js";

export type ToolKind = "pencil" | "rect" | "bucket" | "dropper" | "shift" | "collision" | "sign" | "editBlock" | "terrain";

const TOOLS: ToolKind[] = ["pencil", "rect", "bucket", "dropper", "shift", "collision", "sign", "editBlock", "terrain"];

export const TOOL_LABEL: Record<ToolKind, string> = { pencil: "Pencil", rect: "Rect", bucket: "Bucket", dropper: "Dropper", shift: "Shift", collision: "Collision", sign: "Sign", editBlock: "Edit block", terrain: "Terrain" };
/** Accessible names that differ from the visible label (P11-4): the Collision tool is "Collision tool", so it never
 *  shares a name with the canvas's "Show collision overlay" toggle. Visible label and title stay `TOOL_LABEL`. */
const TOOL_ACCESSIBLE_NAME: Partial<Record<ToolKind, string>> = { collision: "Collision tool" };
/** Plan 9 (R1): the shortcut letter shown in each tool's tooltip; Toolbar's keydown listener reads the same table. */
export const TOOL_KEY: Record<ToolKind, string> = { pencil: "P", rect: "R", bucket: "B", dropper: "I", shift: "S", collision: "C", sign: "G", editBlock: "K", terrain: "" };

export interface ToolbarProps {
  activeToolKind: ToolKind | null;
  onSelectTool: (kind: ToolKind) => void;
  isDirty: boolean;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onOpenSave: () => void;
  /** Plan 2 follow-up 5: "give up on this whole session, revert to disk
   *  state" -- deliberately a SEPARATE action from Save/Cancel, gated on
   *  `isDirty` the same "nothing to act on otherwise" posture as the Save
   *  button just below. App.tsx's own handler confirms with the player
   *  first (this component never does -- see that file's own handleDiscard)
   *  before actually calling editSession.discard(). */
  onDiscard: () => void;
  /** Task 17: opens PokemonIndicatorDialog -- a one-shot modal authoring flow, not a
   *  canvas paint tool, so it is its own button rather than a seventh entry
   *  in `TOOLS` (which drives MapCanvas's activeTool selection). Not gated
   *  by `availableTools` (that mechanism only governs the six paint tools
   *  below): the Indicator write path is fully wired this task, so the
   *  button renders enabled immediately, same as Undo/Redo/Save's own
   *  always-available posture. */
  onOpenIndicator?: () => void;
  /** Plan 3 row 3e: opens the EncounterEditor. Absent (capability off) renders no button. */
  onOpenEncounters?: () => void;
  /** Code-review fix: which tools actually have MapCanvas-side behaviour
   *  wired today. Every tool in `TOOLS` renders as a button (matching
   *  Porymap's own toolbox, and ready for the follow-up tasks that wire the
   *  rest), but a tool NOT in this list is disabled with a "not yet
   *  available" title rather than looking clickable-but-silently-inert --
   *  App.tsx's own `activeTool` translation resolves an unavailable tool to
   *  a null MapCanvas activeTool (same as "nothing selected"), so a player
   *  could otherwise select "pencil," click the map, see nothing happen,
   *  and reasonably conclude the app is broken. */
  availableTools: ToolKind[];
  /** Plan 7 Task 5: which tool buttons to render; default is all six (GBA renders byte-identically). GBC passes
   *  five, with no collision button. */
  tools?: ToolKind[];
  /** Title of a disabled tool button; default "Not yet available". GBC uses it to say WHY (non-writable layout). */
  unavailableTitle?: string;
}

/**
 * Docked edit-mode toolbar -- tool selection, undo/redo, and the single
 * entry point into SaveDialog. Per invariant I6, no other control anywhere
 * in this app writes to disk; this button (disabled until `isDirty`) is the
 * only door into that flow.
 */
export function Toolbar({ activeToolKind, onSelectTool, isDirty, onUndo, onRedo, canUndo, canRedo, onOpenSave, onDiscard, onOpenIndicator, onOpenEncounters, availableTools, tools = TOOLS, unavailableTitle = "Not yet available" }: ToolbarProps) {
  // Plan 9 (R1): one window keydown listener while the toolbar is mounted (editing chrome only: Map view or
  // in-context, so at most one exists). Subscribed once; reads the latest props through a ref.
  const latest = useRef({ tools, availableTools, onSelectTool, onUndo, onRedo, canUndo, canRedo });
  latest.current = { tools, availableTools, onSelectTool, onUndo, onRedo, canUndo, canRedo };
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (shortcutBlocked(e, rootRef.current)) return;
      const p = latest.current;
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey && (key === "z" || (key === "y" && !e.shiftKey))) {
        const redo = key === "y" || e.shiftKey;
        if (!(redo ? p.canRedo : p.canUndo)) return;
        e.preventDefault();
        if (redo) p.onRedo(); else p.onUndo();
        return;
      }
      if (mod || e.altKey || e.shiftKey) return;
      // A tool with no shortcut key ("") can never be matched by a key press.
      const kind = p.tools.find((t) => TOOL_KEY[t] !== "" && TOOL_KEY[t].toLowerCase() === key);
      if (!kind || !p.availableTools.includes(kind)) return;
      e.preventDefault();
      p.onSelectTool(kind);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  return (
    <div className="toolbar" ref={rootRef}>
      <div className="toolbar__tools" role="group" aria-label="Tools">
        {tools.map((kind) => {
          const available = availableTools.includes(kind);
          return (
            <button
              key={kind}
              type="button"
              aria-pressed={activeToolKind === kind}
              aria-label={TOOL_ACCESSIBLE_NAME[kind]}
              disabled={!available}
              title={available ? (TOOL_KEY[kind] === "" ? TOOL_LABEL[kind] : `${TOOL_LABEL[kind]} (${TOOL_KEY[kind]})`) : unavailableTitle}
              className="map-canvas__btn toolbar__tool-btn"
              onClick={() => onSelectTool(kind)}
            >
              {TOOL_ICONS[kind]}
              <span>{TOOL_LABEL[kind]}</span>
            </button>
          );
        })}
      </div>
      <div className="toolbar__history" role="group" aria-label="History">
        <button type="button" aria-label="Undo" title="Undo (Ctrl+Z)" onClick={onUndo} disabled={!canUndo} className="map-canvas__btn">
          ↶ Undo
        </button>
        <button type="button" aria-label="Redo" title="Redo (Ctrl+Y)" onClick={onRedo} disabled={!canRedo} className="map-canvas__btn">
          ↷ Redo
        </button>
      </div>
      {onOpenIndicator && (
        <div className="toolbar__sign" role="group" aria-label={"Pok\u00e9mon Indicator"}>
          <button type="button" className="map-canvas__btn toolbar__tool-btn" onClick={onOpenIndicator} title={"Pok\u00e9mon Indicator"}>
            {TOOL_ICONS.sign}<span>{"Pok\u00e9mon Indicator"}</span>
          </button>
        </div>
      )}
      {onOpenEncounters && (
        <div className="toolbar__encounters" role="group" aria-label="Wild encounters">
          <button type="button" className="map-canvas__btn toolbar__tool-btn" onClick={onOpenEncounters} title="Edit wild encounters">
            <span>Edit encounters</span>
          </button>
        </div>
      )}
      <div className="toolbar__save">
        {isDirty && <span data-testid="dirty-indicator" className="toolbar__dirty-dot" title="Unsaved changes" />}
        <button
          type="button"
          aria-label="Save Changes"
          onClick={onOpenSave}
          disabled={!isDirty}
          className="map-canvas__btn toolbar__save-btn"
        >
          {isDirty ? "Save (unsaved changes)" : "Save"}
        </button>
      </div>
      {/* Plan 2 follow-up 5: its own group, not folded into toolbar__save --
          opposite action, opposite direction, deliberately visually distinct
          (danger-toned, see toolbar__discard-btn in styles.css) so a player
          can't easily misclick Save for Discard or back. Gated on isDirty
          for the same "nothing to act on" reason Save is. */}
      <div className="toolbar__discard">
        <button
          type="button"
          aria-label="Discard Changes"
          onClick={onDiscard}
          disabled={!isDirty}
          className="map-canvas__btn toolbar__discard-btn"
        >
          Discard Changes
        </button>
      </div>
    </div>
  );
}
