import {
  fitViewport as fitCoreViewport,
  zoomViewportAtCenter as zoomCoreViewportAtCenter,
  type CanvasNode,
  type Size,
  type Viewport,
} from '@nodebraid/core';

export const exampleZoomRange = Object.freeze({ minZoom: 0.25, maxZoom: 4 });
const exampleFitPadding = 48;

export function hasPositiveTargetSize(size: Size): boolean {
  return Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0;
}

export function zoomViewportAtCenter(current: Viewport, targetSize: Size, factor: number): Viewport {
  return zoomCoreViewportAtCenter(current, targetSize, factor, exampleZoomRange);
}

export function fitViewport(nodes: readonly CanvasNode[], targetSize: Size): Viewport | null {
  if (nodes.length === 0 || !hasPositiveTargetSize(targetSize)) return null;
  const minDimension = Math.min(targetSize.width, targetSize.height);
  const padding =
    exampleFitPadding * 2 < minDimension
      ? exampleFitPadding
      : Math.max(0, Math.min(exampleFitPadding, Math.floor((minDimension - 1) / 2)));
  try {
    return fitCoreViewport(nodes, targetSize, { ...exampleZoomRange, padding });
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
