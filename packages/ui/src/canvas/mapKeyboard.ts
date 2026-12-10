import type { Point, View } from "./view.js";

// Plan 14A-4b: the pure and module-level pieces of the map canvas keyboard model (spec S8). The state itself (cursor,
// anchor) lives in MapSurface; nothing here touches React.

/** How far Ctrl+Arrow moves the view, in screen pixels, at any zoom. */
export const KEY_PAN_PX = 64;

const ARROWS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
};
/** The unit step of an Arrow key, or null for any other key. */
export function arrowStep(key: string): Point | null {
  return ARROWS[key] ?? null;
}

/** Rect and Shift take two corners: the first Enter anchors, the second commits. */
export const isTwoCornerTool = (kind: string) => kind === "rect" || kind === "shift";

export function moveCursor(cursor: Point, step: Point, width: number, height: number): Point {
  return { x: Math.max(0, Math.min(width - 1, cursor.x + step.x)), y: Math.max(0, Math.min(height - 1, cursor.y + step.y)) };
}

/** The view with its pan moved by the minimum that brings the screen rectangle fully inside the viewport (a
 *  rectangle larger than the viewport lines up with its top-left edge); null when it is already visible or the
 *  viewport is unmeasured. */
export function revealRect<V extends View>(view: V, viewport: { w: number; h: number },
  rect: { x: number; y: number; w: number; h: number }): V | null {
  if (viewport.w <= 0 || viewport.h <= 0) return null;
  const axis = (start: number, size: number, extent: number) =>
    start < 0 || size > extent ? -start : start + size > extent ? extent - start - size : 0;
  const dx = axis(rect.x, rect.w, viewport.w);
  const dy = axis(rect.y, rect.h, viewport.h);
  return dx === 0 && dy === 0 ? null : { ...view, pan: { x: view.pan.x + dx, y: view.pan.y + dy } };
}

/** Ctrl+Arrow: the view moves in the arrow's direction, like a scrollbar. */
export function keyPanned<V extends View>(view: V, step: Point): V {
  return { ...view, pan: { x: view.pan.x - step.x * KEY_PAN_PX, y: view.pan.y - step.y * KEY_PAN_PX } };
}

// --- Escape ownership -------------------------------------------------------------------------------------------
// The Add Event bar and the world context both listen for Escape on `window` in the capture phase, so a handler on the
// canvas element would run after them and could not keep one press from also cancelling a placement or leaving the
// map. This module registers ONE capture listener at import, before any component mounts, so it runs first. A claim
// returns true when it used the press; the press is then spent for every other listener (they check defaultPrevented
// or never run).
// The registry hangs off globalThis so a re-evaluated copy of this module (HMR) joins the one listener already installed
// instead of adding a second one behind everything registered since.
type EscapeClaim = (event: KeyboardEvent) => boolean;
const REGISTRY = Symbol.for("pokemap.mapKeyboard.escapeClaims");
const escapeClaims: Set<EscapeClaim> = (() => {
  const shared = globalThis as unknown as Record<symbol, Set<EscapeClaim> | undefined>;
  const existing = shared[REGISTRY];
  if (existing) return existing;
  const claims = new Set<EscapeClaim>();
  shared[REGISTRY] = claims;
  if (typeof window !== "undefined") {
    window.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      for (const claim of claims) {
        if (!claim(event)) continue;
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
    }, true);
  }
  return claims;
})();
/** Register an Escape claim; returns its unregister function. */
export function claimEscape(claim: (event: KeyboardEvent) => boolean): () => void {
  escapeClaims.add(claim);
  return () => { escapeClaims.delete(claim); };
}

// --- Focus return -----------------------------------------------------------------------------------------------
// A dialog restores focus to the element that was focused when it opened (dialogFocus.ts). That works while the
// canvas element survives. When a map switch remounts the canvas, the opener is gone and focus falls to <body>
// (B6). The canvas arms a return when it opens a dialog; once a modal has been seen and is gone again with focus
// lost, the current canvas takes focus. State is module-level so it survives the old canvas unmounting.
type CanvasGetter = () => HTMLElement | null;
let pending: { owner: CanvasGetter; sawModal: boolean } | null = null;
let observer: MutationObserver | null = null;
/** A modal that is not the canvas's own surface: the warp-destination workspace is itself aria-modal and its canvas
 *  must stay operable, but any dialog opened over it (or over a plain canvas) takes the keys. A missing canvas (it was
 *  unmounted by a map switch) counts every modal. */
export function modalAbove(canvas: Element | null): boolean {
  return [...document.querySelectorAll('[aria-modal="true"]')].some((modal) => !canvas || !modal.contains(canvas));
}

function checkFocusReturn() {
  if (!pending) return;
  const canvas = pending.owner();
  if (modalAbove(canvas)) { pending.sawModal = true; return; }
  if (!pending.sawModal) return;
  pending = null;
  observer?.disconnect(); observer = null;
  if (canvas?.isConnected && (document.activeElement === null || document.activeElement === document.body)) canvas.focus();
}

/** The canvas opened a dialog (Edit block, Add Event, Sign): take focus back when it closes. */
export function armFocusReturn(owner: CanvasGetter) {
  pending = { owner, sawModal: modalAbove(owner()) };
  if (typeof MutationObserver === "undefined") return;
  observer?.disconnect();
  observer = new MutationObserver(checkFocusReturn);
  observer.observe(document.body, { childList: true, subtree: true });
}
/** A canvas mounted: a return armed by a previous instance now belongs to this one. */
export function adoptFocusReturn(owner: CanvasGetter) {
  if (!pending) return;
  pending.owner = owner;
  checkFocusReturn();
}
/** A canvas unmounted: an armed return with no dialog open has nothing left to wait for. */
export function releaseFocusReturn(owner: CanvasGetter) {
  if (!pending || pending.owner !== owner || modalAbove(null)) return;
  pending = null;
  observer?.disconnect(); observer = null;
}
/** The user used the canvas again before any dialog appeared: the armed return was never needed. */
export function disarmIdleFocusReturn() {
  if (!pending || pending.sawModal) return;
  pending = null;
  observer?.disconnect(); observer = null;
}
