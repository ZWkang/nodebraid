import {
  centerViewportOnPoint,
  fitViewportToRect,
  getNodesBounds,
  getVisibleWorldRect,
  screenToWorld,
  worldToScreen,
  type CanvasNode,
  type NodeId,
  type Point,
  type Size,
  type Viewport,
  type WorldRect,
} from '@nodebraid/core';

export const defaultMinimapTargetSize: Size = Object.freeze({ width: 960, height: 640 });
export const defaultMinimapSize: Size = Object.freeze({ width: 192, height: 128 });

const worldPadding = 48;

export interface MinimapRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface MinimapNode extends MinimapRect {
  readonly id: NodeId;
  readonly selected: boolean;
}

export interface MinimapLayout {
  readonly isEmpty: boolean;
  readonly worldBounds: WorldRect;
  readonly nodes: readonly MinimapNode[];
  readonly viewportRect: MinimapRect;
  worldPointFromMinimapPoint(point: Point): Point;
}

export function resolveTargetSize(size: Size): Size {
  return resolvePositiveSize(size, defaultMinimapTargetSize);
}

export function computeVisibleWorldRect(viewport: Viewport, targetSize: Size): WorldRect {
  return getVisibleWorldRect(viewport, resolveTargetSize(targetSize));
}

export function computeMinimapLayout(
  nodes: readonly CanvasNode[],
  viewport: Viewport,
  targetSize: Size,
  minimapSize: Size = defaultMinimapSize,
  selectedNodeIds: readonly NodeId[] = [],
): MinimapLayout {
  const minimap = resolvePositiveSize(minimapSize, defaultMinimapSize);
  const visible = computeVisibleWorldRect(viewport, targetSize);
  let nodeBounds: WorldRect | null = null;
  try {
    nodeBounds = getNodesBounds(nodes);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }

  const resolved = resolveMinimapWorld(visible, nodeBounds, minimap);
  const { worldBounds, minimapViewport } = resolved;
  const selected = new Set(selectedNodeIds);

  const projectRect = (x: number, y: number, width: number, height: number): MinimapRect | null => {
    try {
      const topLeft = worldToScreen({ x, y }, minimapViewport);
      const projectedWidth = normalizeZero(width * minimapViewport.zoom);
      const projectedHeight = normalizeZero(height * minimapViewport.zoom);
      if (
        !Number.isFinite(topLeft.x) ||
        !Number.isFinite(topLeft.y) ||
        !Number.isFinite(projectedWidth) ||
        !Number.isFinite(projectedHeight)
      ) {
        return null;
      }
      return { x: topLeft.x, y: topLeft.y, width: projectedWidth, height: projectedHeight };
    } catch (error) {
      if (error instanceof RangeError) return null;
      throw error;
    }
  };

  const projectedNodes: MinimapNode[] = [];
  for (const node of nodes) {
    const rect = projectRect(node.position.x, node.position.y, node.size?.width ?? 0, node.size?.height ?? 0);
    if (!rect) continue;
    projectedNodes.push({ id: node.id, ...rect, selected: selected.has(node.id) });
  }

  const viewportRect = projectRect(visible.x, visible.y, visible.width, visible.height) ?? {
    x: 0,
    y: 0,
    width: minimap.width,
    height: minimap.height,
  };

  return {
    isEmpty: nodes.length === 0,
    worldBounds,
    nodes: projectedNodes,
    viewportRect,
    worldPointFromMinimapPoint(point: Point): Point {
      return screenToWorld(point, minimapViewport);
    },
  };
}

function resolveMinimapWorld(
  visible: WorldRect,
  nodeBounds: WorldRect | null,
  minimap: Size,
): Readonly<{ worldBounds: WorldRect; minimapViewport: Viewport }> {
  const candidates: WorldRect[] = [];
  if (nodeBounds) {
    const combined = createPaddedWorldRect(
      Math.min(visible.x, nodeBounds.x),
      Math.min(visible.y, nodeBounds.y),
      Math.max(visible.x + visible.width, nodeBounds.x + nodeBounds.width),
      Math.max(visible.y + visible.height, nodeBounds.y + nodeBounds.height),
    );
    if (combined) candidates.push(combined);
  }
  const paddedVisible = createPaddedWorldRect(
    visible.x,
    visible.y,
    visible.x + visible.width,
    visible.y + visible.height,
  );
  if (paddedVisible) candidates.push(paddedVisible);
  candidates.push(visible);

  for (const worldBounds of candidates) {
    try {
      return { worldBounds, minimapViewport: fitViewportToRect(worldBounds, minimap) };
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  const fallback: WorldRect = Object.freeze({ x: 0, y: 0, width: minimap.width, height: minimap.height });
  return { worldBounds: fallback, minimapViewport: fitViewportToRect(fallback, minimap) };
}

function createPaddedWorldRect(minX: number, minY: number, maxX: number, maxY: number): WorldRect | null {
  const x = normalizeZero(minX - worldPadding);
  const y = normalizeZero(minY - worldPadding);
  const width = normalizeZero(maxX - minX + worldPadding * 2);
  const height = normalizeZero(maxY - minY + worldPadding * 2);
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  return Object.freeze({ x, y, width, height });
}

export function centerViewportOnWorldPoint(worldPoint: Point, currentViewport: Viewport, targetSize: Size): Viewport {
  return centerViewportOnPoint(currentViewport, worldPoint, resolveTargetSize(targetSize));
}

function resolvePositiveSize(size: Size, fallback: Size): Size {
  return Number.isFinite(size.width) && size.width > 0 && Number.isFinite(size.height) && size.height > 0
    ? size
    : fallback;
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}
