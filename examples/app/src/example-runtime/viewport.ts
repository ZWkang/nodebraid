import {
  fitViewport as fitCoreViewport,
  zoomViewportAtCenter as zoomCoreViewportAtCenter,
  type CanvasNode,
  type Size,
  type Viewport,
} from '@nodebraid/core';

export const exampleZoomRange = Object.freeze({ minZoom: 0.25, maxZoom: 4 });
const exampleFitPadding = 48;

export function zoomViewportAtCenter(current: Viewport, targetSize: Size, factor: number): Viewport {
  return zoomCoreViewportAtCenter(current, targetSize, factor, exampleZoomRange);
}

export function fitViewport(nodes: readonly CanvasNode[], targetSize: Size): Viewport | null {
  return fitCoreViewport(nodes, targetSize, { ...exampleZoomRange, padding: exampleFitPadding });
}
