import type { WorldRect } from '@nodebraid/interaction-api';
import type { CanvasEdge, CanvasNode, EdgeId, NodeId, Point } from '@nodebraid/kernel';
import type { SelectionInput, SelectionSnapshot } from '@nodebraid/plugin-session';

import type { BoxSelectionConfig } from './contracts';

export interface BoxSelectionEvaluationOptions {
  readonly edges: readonly CanvasEdge[];
  readonly config: Required<BoxSelectionConfig>;
  readonly startWorldPoint: Point;
  readonly endWorldPoint: Point;
}

export function computeBoxSelection(
  current: SelectionSnapshot,
  nodes: readonly CanvasNode[],
  rect: WorldRect,
  additive: boolean,
  options: BoxSelectionEvaluationOptions,
): SelectionInput {
  const effectiveMode: 'intersect' | 'contain' =
    options.config.mode === 'directional'
      ? options.endWorldPoint.x >= options.startWorldPoint.x
        ? 'contain'
        : 'intersect'
      : options.config.mode;
  const matchedNodeIds = nodes
    .filter((node) => {
      if (!node.size) return false;
      const nodeRect: WorldRect = { ...node.position, ...node.size };
      return effectiveMode === 'contain' ? rectangleContains(rect, nodeRect) : rectanglesIntersect(rect, nodeRect);
    })
    .map((node) => node.id)
    .sort(compareIds);
  if (!options.config.includeEdges) {
    if (!additive) return { nodeIds: matchedNodeIds, edgeIds: [] };
    return {
      nodeIds: mergeSortedIds(current.nodeIds, matchedNodeIds),
      edgeIds: current.edgeIds,
    };
  }
  const nodesById = new Map<NodeId, CanvasNode>();
  for (const node of nodes) {
    nodesById.set(node.id, node);
  }
  const matchedEdgeIds: EdgeId[] = [];
  for (const edge of options.edges) {
    const sourceNode = nodesById.get(edge.source.nodeId);
    const targetNode = nodesById.get(edge.target.nodeId);
    if (!sourceNode || !targetNode) continue;
    const points = buildEdgePolyline(sourceNode, targetNode, edge.waypoints);
    const matched =
      effectiveMode === 'contain' ? polylineContainedInRect(points, rect) : polylineIntersectsRect(points, rect);
    if (matched) matchedEdgeIds.push(edge.id);
  }
  matchedEdgeIds.sort(compareIds);
  if (!additive) return { nodeIds: matchedNodeIds, edgeIds: matchedEdgeIds };
  return {
    nodeIds: mergeSortedIds(current.nodeIds, matchedNodeIds),
    edgeIds: mergeSortedIds(current.edgeIds, matchedEdgeIds),
  };
}

function buildEdgePolyline(
  sourceNode: CanvasNode,
  targetNode: CanvasNode,
  waypoints: readonly Point[] | undefined,
): readonly Point[] {
  const sourceCenter = nodeCenter(sourceNode);
  const targetCenter = nodeCenter(targetNode);
  if (!waypoints || waypoints.length === 0) return [sourceCenter, targetCenter];
  return [sourceCenter, ...waypoints, targetCenter];
}

function nodeCenter(node: CanvasNode): Point {
  if (!node.size) return node.position;
  return {
    x: node.position.x + node.size.width / 2,
    y: node.position.y + node.size.height / 2,
  };
}

function polylineContainedInRect(points: readonly Point[], rect: WorldRect): boolean {
  return points.every((point) => pointInRect(point, rect));
}

function polylineIntersectsRect(points: readonly Point[], rect: WorldRect): boolean {
  for (let index = 0; index < points.length - 1; index += 1) {
    if (segmentIntersectsRect(points[index]!, points[index + 1]!, rect)) return true;
  }
  return false;
}

function pointInRect(point: Point, rect: WorldRect): boolean {
  return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
}

function segmentIntersectsRect(start: Point, end: Point, rect: WorldRect): boolean {
  if (pointInRect(start, rect) || pointInRect(end, rect)) return true;
  const minX = rect.x;
  const maxX = rect.x + rect.width;
  const minY = rect.y;
  const maxY = rect.y + rect.height;
  let tMin = 0;
  let tMax = 1;
  const dx = end.x - start.x;
  if (dx === 0) {
    if (start.x < minX || start.x > maxX) return false;
  } else {
    const t1 = (minX - start.x) / dx;
    const t2 = (maxX - start.x) / dx;
    tMin = Math.max(tMin, Math.min(t1, t2));
    tMax = Math.min(tMax, Math.max(t1, t2));
    if (tMin > tMax) return false;
  }
  const dy = end.y - start.y;
  if (dy === 0) {
    if (start.y < minY || start.y > maxY) return false;
  } else {
    const t1 = (minY - start.y) / dy;
    const t2 = (maxY - start.y) / dy;
    tMin = Math.max(tMin, Math.min(t1, t2));
    tMax = Math.min(tMax, Math.max(t1, t2));
    if (tMin > tMax) return false;
  }
  return tMin <= tMax;
}

function mergeSortedIds<T extends string>(existing: readonly T[], added: readonly T[]): T[] {
  return [...new Set([...existing, ...added])].sort(compareIds);
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function rectanglesIntersect(left: WorldRect, right: WorldRect): boolean {
  return (
    left.x <= right.x + right.width &&
    left.x + left.width >= right.x &&
    left.y <= right.y + right.height &&
    left.y + left.height >= right.y
  );
}

function rectangleContains(outer: WorldRect, inner: WorldRect): boolean {
  return (
    inner.x >= outer.x &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y >= outer.y &&
    inner.y + inner.height <= outer.y + outer.height
  );
}
