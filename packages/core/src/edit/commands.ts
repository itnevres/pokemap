import type { EditSession } from "../write/save.js";

export interface EditCommand<S = EditSession> {
  label: string;
  /** MUST NOT throw. `undo`/`redo` pop the command from its source stack
   *  before calling `revert`/`apply`; a throw here would lose the command
   *  from both stacks with no defined recovery. */
  apply(session: S): void;
  /** MUST NOT throw -- see `apply`. */
  revert(session: S): void;
}

/**
 * Unbounded undo/redo over one open session (GBA `EditSession` by default;
 * generic so the GBC session reuses the same stack, Plan 7 Task 4). Owns only the stack
 * mechanics -- it has no idea what a "paint stroke" or "event move" is,
 * only that some caller decided one `EditCommand` is one undo step. A
 * stroke being a single command (not one per block) is a property of WHO
 * CALLS `push`, not of this class.
 *
 * `cleanIndex` is the stack position considered "matches what's on disk" --
 * `isDirty()` compares the current position against it, not against the
 * position the session first loaded at, so `markSaved()` (called right
 * after a successful `commitSave`) correctly moves the clean point forward
 * without needing to know or reset any of the session's own committed
 * blocks/map data (`planSave`/`commitSave` already read those live off the
 * session; the stack's only job is knowing WHETHER they differ from disk).
 */
// Generic so the GBC session reuses this stack; the EditSession default keeps every GBA use unchanged.
export class EditCommandStack<S extends { isDirty: boolean } = EditSession> {
  private undoStack: EditCommand<S>[] = [];
  private redoStack: EditCommand<S>[] = [];
  private cleanIndex = 0;

  push(session: S, command: EditCommand<S>): void {
    // If the clean point lives deeper than where we currently are, it can
    // only be reached by redoing through the branch we're about to discard
    // below. Once discarded, that saved state is unreachable forever --
    // mark clean as permanently gone (an impossible stack length) rather
    // than let a stale numeric coincidence (undoStack.length happening to
    // equal cleanIndex again later) silently report clean.
    if (this.redoStack.length > 0 && this.cleanIndex > this.undoStack.length) {
      this.cleanIndex = -1;
    }
    command.apply(session);
    this.undoStack.push(command);
    this.redoStack = []; // pushing after an undo discards the redo branch
    session.isDirty = this.isDirty();
  }

  /** Like `redo`: `validate` sees the state the undo would produce and may throw to refuse it, before anything changes. */
  undo(session: S, validate?: (candidate: S) => void): void {
    const command = this.undoStack[this.undoStack.length - 1];
    if (!command) return; // unbounded but not infinite -- past the start is a no-op
    if (validate) {
      const candidate = structuredClone(session);
      command.revert(candidate);
      validate(candidate);
    }
    this.undoStack.pop();
    command.revert(session);
    this.redoStack.push(command);
    session.isDirty = this.isDirty();
  }

  /** Validate the target snapshot before consuming redo history or changing the live session. */
  redo(session: S, validate?: (candidate: S) => void): void {
    const command = this.redoStack[this.redoStack.length - 1];
    if (!command) return;
    if (validate) {
      const candidate = structuredClone(session);
      command.apply(candidate);
      validate(candidate);
    }
    this.redoStack.pop();
    command.apply(session);
    this.undoStack.push(command);
    session.isDirty = this.isDirty();
  }

  /** Call right after a successful commitSave. */
  markSaved(): void {
    this.cleanIndex = this.undoStack.length;
  }

  isDirty(): boolean {
    return this.undoStack.length !== this.cleanIndex;
  }

  /** Task 13: the Toolbar's Undo/Redo buttons need to know whether calling
   *  undo()/redo() would do anything, without the server having to invent a
   *  new route just to answer that -- the stack already knows. Exact, not a
   *  heuristic: mirrors undo()/redo()'s own `.pop()` guard above. */
  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }
}
