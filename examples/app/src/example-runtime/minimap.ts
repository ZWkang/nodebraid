import type { CanvasNode, NodeId, Point, Size, Viewport, WorldRect } from '@nodebraid/core';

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
  const target = resolveTargetSize(targetSize);
  return {
    x: normalizeZero(-viewport.x / viewport.zoom),
    y: normalizeZero(-viewport.y / viewport.zoom),
    width: normalizeZero(target.width / viewport.zoom),
    height: normalizeZero(target.height / viewport.zoom),
  };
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
  let minX = visible.x;
  let minY = visible.y;
  let maxX = visible.x + visible.width;
  let maxY = visible.y + visible.height;

  for (const node of nodes) {
    const width = node.size?.width ?? 0;
    const height = node.size?.height ?? 0;
    minX = Math.min(minX, node.position.x);
    minY = Math.min(minY, node.position.y);
    maxX = Math.max(maxX, node.position.x + width);
    maxY = Math.max(maxY, node.position.y + height);
  }

  const worldBounds: WorldRect = {
    x: normalizeZero(minX - worldPadding),
    y: normalizeZero(minY - worldPadding),
    width: normalizeZero(maxX - minX + worldPadding * 2),
    height: normalizeZero(maxY - minY + worldPadding * 2),
  };
  const scale = Math.min(minimap.width / worldBounds.width, minimap.height / worldBounds.height);
  const offsetX = (minimap.width - worldBounds.width * scale) / 2;
  const offsetY = (minimap.height - worldBounds.height * scale) / 2;
  const selected = new Set(selectedNodeIds);

  const projectRect = (x: number, y: number, width: number, height: number): MinimapRect => ({
    x: normalizeZero(offsetX + (x - worldBounds.x) * scale),
    y: normalizeZero(offsetY + (y - worldBounds.y) * scale),
    width: normalizeZero(width * scale),
    height: normalizeZero(height * scale),
  });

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
      return {
        x: normalizeZero(worldBounds.x + (point.x - offsetX) / scale),
        y: normalizeZero(worldBounds.y + (point.y - offsetY) / scale),
      };
    },
  };
}

export function centerViewportOnWorldPoint(worldPoint: Point, currentViewport: Viewport, targetSize: Size): Viewport {
  const target = resolveTargetSize(targetSize);
  return {
    x: normalizeZero(target.width / 2 - worldPoint.x * currentViewport.zoom),
    y: normalizeZero(target.height / 2 - worldPoint.y * currentViewport.zoom),
    zoom: currentViewport.zoom,
  };
}

function resolvePositiveSize(size: Size, fallback: Size): Size {
  return Number.isFinite(size.width) && size.width > 0 && Number.isFinite(size.height) && size.height > 0
    ? size
    : fallback;
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}
