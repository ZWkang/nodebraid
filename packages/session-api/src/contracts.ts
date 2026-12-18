import type { EdgeId, NodeId } from '@nodebraid/kernel';

export interface SelectionSnapshot {
  /** Canonical membership only; array order is deterministic and has no primary-selection meaning. */
  readonly nodeIds: readonly NodeId[];
  readonly edgeIds: readonly EdgeId[];
}

export interface Viewport {
  /** Logical screen offset; browser Providers interpret these values as CSS pixels. */
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/** Immutable local view state with no Document revision or mutation capability. */
export interface SessionSnapshot {
  readonly selection: SelectionSnapshot;
  readonly viewport: Viewport;
}

export interface ScreenPoint {
  /** Logical screen coordinates, not device or backing-store pixels. */
  readonly x: number;
  readonly y: number;
}

export interface WorldRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ZoomLimits {
  readonly minZoom?: number;
  readonly maxZoom?: number;
}

/** Bounds for Viewport logical screen translation offsets (`Viewport.x` and `Viewport.y`). */
export interface ViewportTranslateExtent {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface ViewportConstraints {
  readonly zoomLimits?: ZoomLimits;
  readonly translateExtent?: ViewportTranslateExtent;
}

export interface FitViewportOptions extends ZoomLimits {
  readonly padding?: number;
}
