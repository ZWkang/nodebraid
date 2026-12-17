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
  const nodeBounds = getNodesBounds(nodes);
  const minX = nodeBounds ? Math.min(visible.x, nodeBounds.x) : visible.x;
  const minY = nodeBounds ? Math.min(visible.y, nodeBounds.y) : visible.y;
  const maxX = nodeBounds
    ? Math.max(visible.x + visible.width, nodeBounds.x + nodeBounds.width)
    : visible.x + visible.width;
  const maxY = nodeBounds
    ? Math.max(visible.y + visible.height, nodeBounds.y + nodeBounds.height)
    : visible.y + visible.height;

  const worldBounds: WorldRect = Object.freeze({
    x: normalizeZero(minX - worldPadding),
    y: normalizeZero(minY - worldPadding),
    width: normalizeZero(maxX - minX + worldPadding * 2),
    height: normalizeZero(maxY - minY + worldPadding * 2),
  });
  const minimapViewport = fitViewportToRect(worldBounds, minimap);
  const selected = new Set(selectedNodeIds);

  const projectRect = (x: number, y: number, width: number, height: number): MinimapRect => {
    const topLeft = worldToScreen({ x, y }, minimapViewport);
    return {
      x: topLeft.x,
      y: topLeft.y,
      width: normalizeZero(width * minimapViewport.zoom),
      height: normalizeZero(height * minimapViewport.zoom),
    };
  };

  return {
    isEmpty: nodes.length === 0,
    worldBounds,
    nodes: nodes.map((node) => ({
      id: node.id,
      ...projectRect(node.position.x, node.position.y, node.size?.width ?? 0, node.size?.height ?? 0),
      selected: selected.has(node.id),
    })),
    viewportRect: projectRect(visible.x, visible.y, visible.width, visible.height),
    worldPointFromMinimapPoint(point: Point): Point {
      return screenToWorld(point, minimapViewport);
    },
  };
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
