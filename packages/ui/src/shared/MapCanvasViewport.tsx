import type { FocusEventHandler, KeyboardEventHandler, MouseEventHandler, PointerEventHandler, ReactEventHandler, ReactNode, RefObject } from "react";

interface MapCanvasViewportProps {
  containerRef: RefObject<HTMLDivElement | null>;
  imgRef: RefObject<HTMLImageElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  imageUrl: string;
  onImgLoad: () => void;
  onImgError?: ReactEventHandler<HTMLImageElement>;
  onPointerDown?: PointerEventHandler<HTMLCanvasElement>;
  onPointerCancel?: PointerEventHandler<HTMLCanvasElement>;
  onLostPointerCapture?: PointerEventHandler<HTMLCanvasElement>;
  width: number;
  height: number;
  onContextMenu?: MouseEventHandler<HTMLCanvasElement>;
  onMouseDown: MouseEventHandler<HTMLCanvasElement>;
  onMouseMove: MouseEventHandler<HTMLCanvasElement>;
  onMouseUp: MouseEventHandler<HTMLCanvasElement>;
  onMouseLeave: MouseEventHandler<HTMLCanvasElement>;
  /** Keyboard access (Plan 14A-4b): the canvas is a tab stop with an accessible name that follows the cursor cell. */
  ariaLabel?: string;
  onKeyDown?: KeyboardEventHandler<HTMLCanvasElement>;
  onFocus?: FocusEventHandler<HTMLCanvasElement>;
  onBlur?: FocusEventHandler<HTMLCanvasElement>;
  /** The family's EncounterBorder (its geometry, band and time differ). */
  children: ReactNode;
}

/** The map canvas mount: hidden source image, the stage canvas, then the family's overlay children. */
export function MapCanvasViewport({ containerRef, imgRef, canvasRef, imageUrl, onImgLoad, onImgError, onPointerDown, onPointerCancel, onLostPointerCapture, width, height, onContextMenu, onMouseDown, onMouseMove, onMouseUp, onMouseLeave, children, ariaLabel, onKeyDown, onFocus, onBlur }: MapCanvasViewportProps) {
  return (
    <div className="map-canvas__viewport" ref={containerRef}>
      <img ref={imgRef} src={imageUrl} onLoad={onImgLoad} onError={onImgError} alt="" className="map-canvas__source-image" />
      <canvas
        ref={canvasRef}
        className="map-canvas__stage"
        width={width}
        height={height}
        onPointerDown={onPointerDown}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onLostPointerCapture}
        onContextMenu={onContextMenu}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={onMouseLeave}
        tabIndex={ariaLabel === undefined ? undefined : 0}
        aria-label={ariaLabel}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={onBlur}
      />
      {children}
    </div>
  );
}
