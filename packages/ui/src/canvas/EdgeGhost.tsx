import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { edgeSpan, offsetBetween, placeFromConnection, type PlanarDirection, type Rect } from "@pokemap/core/edit/connectionMaths";
import type { View } from "./view.js";
import { rectOf } from "./worldView.js";

export type EdgeSide = PlanarDirection;

/** The new map's outline. `offset` is the connection offset from `map` in blocks; `width`/`height` are its size. */
export interface EdgeGhostState {
  map: string;
  side: EdgeSide;
  offset: number;
  width: number;
  height: number;
  /** `false` marks the outline invalid for a reason of the host's own; no shared edge is detected here. */
  valid?: boolean;
}

/** The host owns the pick: it passes the state down and applies what the user does. */
export interface EdgeGhostSlot {
  state: EdgeGhostState | null;
  onPick(map: string, side: EdgeSide): void;
  onOffset(offset: number): void;
  onCancel(): void;
}

const COMPASS: Record<EdgeSide, string> = { up: "north", down: "south", left: "west", right: "east" };
const horizontal = (side: EdgeSide) => side === "up" || side === "down";

/** `state`'s offset moved `blocks` whole blocks along its edge, read back through the connection maths. */
function slid(map: Rect, state: EdgeGhostState, blocks: number): number | null {
  const at = placeFromConnection(map, state, state.side, state.offset);
  const along = horizontal(state.side);
  return offsetBetween(map, state, state.side, at.x + (along ? blocks : 0), at.y + (along ? 0 : blocks));
}

export function EdgeGhost({ view, canvasRef, placement, handles, ghost }: {
  view: View;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  placement(map: string): (Rect & { map: string }) | undefined;
  handles: { map: string; sides: readonly EdgeSide[] } | null;
  ghost?: EdgeGhostSlot;
}) {
  const drag = useRef<{ el: Element; pointer: number; at: number; travel: number; state: EdgeGhostState; last: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const cancel = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !ghost) return false;
    e.preventDefault();
    drag.current = null;
    ghost.onCancel();
    canvasRef.current?.focus();
    return true;
  };
  // The overlay sits above the canvas, which owns the wheel listener. React's own is passive, so it could not
  // stop the browser from scrolling or zooming the page as well.
  useEffect(() => {
    const el = root.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      canvasRef.current?.dispatchEvent(new window.WheelEvent("wheel", e));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [canvasRef]);

  // The host may re-pick mid-gesture: that drag is over, even if the old side is picked again.
  useLayoutEffect(() => { drag.current = null; }, [ghost?.state?.map, ghost?.state?.side]);

  const owner = handles ? placement(handles.map) : undefined;
  const state = ghost?.state ?? null;
  const map = state ? placement(state.map) : undefined;
  let outline = null;
  if (ghost && state && map) {
    const rect: Rect = { ...placeFromConnection(map, state, state.side, state.offset), width: state.width, height: state.height };
    const a = edgeSpan(rect, state.side);
    const b = edgeSpan(map, state.side);
    const valid = state.valid !== false && a.start < b.end && b.start < a.end;
    const screen = rectOf(rect, view);
    const invalidText = valid ? "" : a.start < b.end && b.start < a.end ? "invalid" : "invalid: shares no edge";
    const along = (e: PointerEvent) => (horizontal(state.side) ? e.clientX : e.clientY);
    // A restored outline is a new element, so a drag begun on the removed one does not match it.
    const current = (el: Element) => (drag.current?.el === el ? drag.current : null);
    const move = (e: PointerEvent) => {
      const d = current(e.currentTarget);
      if (!d || d.pointer !== e.pointerId) return;
      // Each step counts at the zoom it was made in: a wheel zoom mid-drag must not rescale the travel so far.
      d.travel += (along(e) - d.at) / view.zoom;
      d.at = along(e);
      const next = slid(map, d.state, Math.round(d.travel));
      if (next === null || next === d.last) return;
      d.last = next;
      ghost.onOffset(next);
    };
    const end = (e: PointerEvent) => { if (drag.current?.pointer === e.pointerId) drag.current = null; };
    const size = horizontal(state.side) ? map.width : map.height;
    const length = horizontal(state.side) ? state.width : state.height;
    outline = (
      <>
        <div
          role="slider"
          tabIndex={0}
          className={`world-canvas__ghost${valid ? "" : " world-canvas__ghost--invalid"}`}
          data-escape-local="true"
          aria-label={`New map to the ${COMPASS[state.side]} of ${state.map}`}
          aria-orientation={horizontal(state.side) ? "horizontal" : "vertical"}
          aria-valuenow={state.offset}
          aria-valuemin={Math.min(state.offset, 1 - length)}
          aria-valuemax={Math.max(state.offset, size - 1)}
          aria-valuetext={`Offset ${state.offset}${invalidText && `, ${invalidText}`}`}
          style={{ left: screen.x, top: screen.y, width: screen.w, height: screen.h }}
          onPointerDown={(e) => {
            if (e.button !== 0 || current(e.currentTarget)) return;
            e.preventDefault();
            e.currentTarget.focus();
            e.currentTarget.setPointerCapture?.(e.pointerId);
            drag.current = { el: e.currentTarget, pointer: e.pointerId, at: along(e), travel: 0, state, last: state.offset };
          }}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
          onLostPointerCapture={end}
          onKeyDown={(e) => {
            if (cancel(e) || e.ctrlKey || e.altKey || e.metaKey || !e.key.startsWith("Arrow")) return;
            e.preventDefault();
            const keys = horizontal(state.side) ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
            const at = keys.indexOf(e.key);
            const next = at < 0 ? null : slid(map, state, at === 0 ? -1 : 1);
            if (next !== null) ghost.onOffset(next);
          }}
        />
        <span className="world-canvas__ghost-status" role="status">
          {invalidText && `New map outline ${invalidText}`}
        </span>
      </>
    );
  }

  return (
    <div ref={root} className="world-canvas__edges">
      {ghost && owner && handles!.sides.map((side) => {
        const r = rectOf(owner, view);
        const x = side === "left" ? r.x : side === "right" ? r.x + r.w : r.x + r.w / 2;
        const y = side === "up" ? r.y : side === "down" ? r.y + r.h : r.y + r.h / 2;
        const label = `Add a map to the ${COMPASS[side]} of ${owner.map}`;
        return (
          <button
            key={side}
            type="button"
            className="world-canvas__edge-handle"
            data-side={side}
            data-escape-local="true"
            aria-label={label}
            title={label}
            style={{ left: x, top: y }}
            onClick={() => ghost.onPick(owner.map, side)}
            onKeyDown={cancel}
          >
            +
          </button>
        );
      })}
      {outline}
    </div>
  );
}
