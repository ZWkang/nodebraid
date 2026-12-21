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
  const rectBounds = createRectBounds(rect);
  const matchedNodeIds = nodes
    .filter((node) => {
      if (!node.size) return false;
      const nodeBounds = createRectBounds({ ...node.position, ...node.size });
      return effectiveMode === 'contain'
        ? boundsContain(rectBounds, nodeBounds)
        : boundsIntersect(rectBounds, nodeBounds);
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
      effectiveMode === 'contain'
        ? polylineContainedInRect(points, rectBounds)
        : polylineIntersectsRect(points, rectBounds);
    if (matched) matchedEdgeIds.push(edge.id);
  }
  matchedEdgeIds.sort(compareIds);
  if (!additive) return { nodeIds: matchedNodeIds, edgeIds: matchedEdgeIds };
  return {
    nodeIds: mergeSortedIds(current.nodeIds, matchedNodeIds),
    edgeIds: mergeSortedIds(current.edgeIds, matchedEdgeIds),
  };
}

interface ExactCoord {
  readonly base: number;
  readonly offset: number;
  readonly offsetShift: 0 | -1;
  readonly value: number;
}

interface EdgePoint {
  readonly x: ExactCoord;
  readonly y: ExactCoord;
}

interface RectBounds {
  readonly minX: ExactCoord;
  readonly maxX: ExactCoord;
  readonly minY: ExactCoord;
  readonly maxY: ExactCoord;
}

interface Dyadic {
  readonly mantissa: bigint;
  readonly exp: number;
}

const f64Scratch = new Float64Array(1);
const u64Scratch = new BigUint64Array(f64Scratch.buffer);

function finiteCoord(value: number): ExactCoord {
  return { base: value, offset: 0, offsetShift: 0, value };
}

function sumCoord(base: number, offset: number, offsetShift: 0 | -1): ExactCoord {
  return {
    base,
    offset,
    offsetShift,
    value: base + (offsetShift === -1 ? offset / 2 : offset),
  };
}

function createRectBounds(rect: WorldRect): RectBounds {
  return {
    minX: finiteCoord(rect.x),
    maxX: sumCoord(rect.x, rect.width, 0),
    minY: finiteCoord(rect.y),
    maxY: sumCoord(rect.y, rect.height, 0),
  };
}

function isFastMagnitude(value: number): boolean {
  if (value === 0) return true;
  const abs = Math.abs(value);
  return abs >= 1e-100 && abs <= 1e100;
}

function isFastCoord(coord: ExactCoord): boolean {
  return isFastMagnitude(coord.base) && isFastMagnitude(coord.offset);
}

function coordScale(coord: ExactCoord): number {
  return Math.abs(coord.base) + Math.abs(coord.offset);
}

function numberToDyadic(value: number): Dyadic {
  if (value === 0) return { mantissa: 0n, exp: 0 };
  f64Scratch[0] = value;
  const bits = u64Scratch[0]!;
  const negative = bits >> 63n !== 0n;
  const rawExp = Number((bits >> 52n) & 0x7ffn);
  const rawFrac = bits & 0xfffffffffffffn;
  const magnitude = rawExp === 0 ? rawFrac : rawFrac | (1n << 52n);
  const exp = rawExp === 0 ? -1074 : rawExp - 1075;
  return { mantissa: negative ? -magnitude : magnitude, exp };
}

function addDyadic(left: Dyadic, right: Dyadic): Dyadic {
  if (left.mantissa === 0n) return right;
  if (right.mantissa === 0n) return left;
  if (left.exp >= right.exp) {
    return { mantissa: (left.mantissa << BigInt(left.exp - right.exp)) + right.mantissa, exp: right.exp };
  }
  return { mantissa: left.mantissa + (right.mantissa << BigInt(right.exp - left.exp)), exp: left.exp };
}

function subDyadic(left: Dyadic, right: Dyadic): Dyadic {
  return addDyadic(left, { mantissa: -right.mantissa, exp: right.exp });
}

function coordToDyadic(coord: ExactCoord): Dyadic {
  const base = numberToDyadic(coord.base);
  if (coord.offset === 0) return base;
  const offset = numberToDyadic(coord.offset);
  return addDyadic(base, { mantissa: offset.mantissa, exp: offset.exp + coord.offsetShift });
}

function compareCoord(left: ExactCoord, right: ExactCoord): -1 | 0 | 1 {
  if (left.offset === 0 && right.offset === 0) {
    return left.base < right.base ? -1 : left.base > right.base ? 1 : 0;
  }
  if (isFastCoord(left) && isFastCoord(right)) {
    const diff = left.value - right.value;
    const bound = (coordScale(left) + coordScale(right)) * 1e-12;
    if (Math.abs(diff) > bound) {
      return diff < 0 ? -1 : 1;
    }
  }
  const exact = subDyadic(coordToDyadic(left), coordToDyadic(right)).mantissa;
  return exact < 0n ? -1 : exact > 0n ? 1 : 0;
}

function orient2dSign(start: EdgePoint, end: EdgePoint, cornerX: ExactCoord, cornerY: ExactCoord): -1 | 0 | 1 {
  if (
    isFastCoord(start.x) &&
    isFastCoord(start.y) &&
    isFastCoord(end.x) &&
    isFastCoord(end.y) &&
    isFastCoord(cornerX) &&
    isFastCoord(cornerY)
  ) {
    const ux = end.x.value - start.x.value;
    const uy = end.y.value - start.y.value;
    const vx = cornerX.value - start.x.value;
    const vy = cornerY.value - start.y.value;
    const det = ux * vy - uy * vx;
    const scaleX = coordScale(start.x) + coordScale(end.x) + coordScale(cornerX);
    const scaleY = coordScale(start.y) + coordScale(end.y) + coordScale(cornerY);
    if (Math.abs(det) > scaleX * scaleY * 1e-12) {
      return det > 0 ? 1 : -1;
    }
  }
  const ax = coordToDyadic(start.x);
  const ay = coordToDyadic(start.y);
  const ux = subDyadic(coordToDyadic(end.x), ax);
  const uy = subDyadic(coordToDyadic(end.y), ay);
  const vx = subDyadic(coordToDyadic(cornerX), ax);
  const vy = subDyadic(coordToDyadic(cornerY), ay);
  const p1: Dyadic = { mantissa: ux.mantissa * vy.mantissa, exp: ux.exp + vy.exp };
  const p2: Dyadic = { mantissa: uy.mantissa * vx.mantissa, exp: uy.exp + vx.exp };
  const diff = subDyadic(p1, p2).mantissa;
  return diff > 0n ? 1 : diff < 0n ? -1 : 0;
}

function buildEdgePolyline(
  sourceNode: CanvasNode,
  targetNode: CanvasNode,
  waypoints: readonly Point[] | undefined,
): readonly EdgePoint[] {
  const sourceCenter = nodeCenter(sourceNode);
  const targetCenter = nodeCenter(targetNode);
  if (!waypoints || waypoints.length === 0) return [sourceCenter, targetCenter];
  const points: EdgePoint[] = [sourceCenter];
  for (const waypoint of waypoints) {
    points.push({ x: finiteCoord(waypoint.x), y: finiteCoord(waypoint.y) });
  }
  points.push(targetCenter);
  return points;
}

function nodeCenter(node: CanvasNode): EdgePoint {
  if (!node.size) {
    return { x: finiteCoord(node.position.x), y: finiteCoord(node.position.y) };
  }
  return {
    x: sumCoord(node.position.x, node.size.width, -1),
    y: sumCoord(node.position.y, node.size.height, -1),
  };
}

function polylineContainedInRect(points: readonly EdgePoint[], rect: RectBounds): boolean {
  return points.every((point) => pointInRect(point, rect));
}

function polylineIntersectsRect(points: readonly EdgePoint[], rect: RectBounds): boolean {
  for (let index = 0; index < points.length - 1; index += 1) {
    if (segmentIntersectsRect(points[index]!, points[index + 1]!, rect)) return true;
  }
  return false;
}

function pointInRect(point: EdgePoint, rect: RectBounds): boolean {
  return (
    compareCoord(point.x, rect.minX) >= 0 &&
    compareCoord(point.x, rect.maxX) <= 0 &&
    compareCoord(point.y, rect.minY) >= 0 &&
    compareCoord(point.y, rect.maxY) <= 0
  );
}

function segmentIntersectsRect(start: EdgePoint, end: EdgePoint, rect: RectBounds): boolean {
  const cmpX = compareCoord(start.x, end.x);
  const segMinX = cmpX <= 0 ? start.x : end.x;
  const segMaxX = cmpX <= 0 ? end.x : start.x;
  if (compareCoord(segMaxX, rect.minX) < 0 || compareCoord(segMinX, rect.maxX) > 0) return false;

  const cmpY = compareCoord(start.y, end.y);
  const segMinY = cmpY <= 0 ? start.y : end.y;
  const segMaxY = cmpY <= 0 ? end.y : start.y;
  if (compareCoord(segMaxY, rect.minY) < 0 || compareCoord(segMinY, rect.maxY) > 0) return false;

  if (cmpX === 0 || cmpY === 0) return true;

  // By the 2D Separating Axis Theorem, once AABBs overlap, the closed segment intersects the
  // closed rectangle iff the four rectangle corners do not all lie strictly on one side of the line.
  const s00 = orient2dSign(start, end, rect.minX, rect.minY);
  if (s00 === 0) return true;
  if (orient2dSign(start, end, rect.maxX, rect.minY) !== s00) return true;
  if (orient2dSign(start, end, rect.minX, rect.maxY) !== s00) return true;
  return orient2dSign(start, end, rect.maxX, rect.maxY) !== s00;
}

function mergeSortedIds<T extends string>(existing: readonly T[], added: readonly T[]): T[] {
  return [...new Set([...existing, ...added])].sort(compareIds);
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function boundsIntersect(left: RectBounds, right: RectBounds): boolean {
  return (
    compareCoord(left.minX, right.maxX) <= 0 &&
    compareCoord(left.maxX, right.minX) >= 0 &&
    compareCoord(left.minY, right.maxY) <= 0 &&
    compareCoord(left.maxY, right.minY) >= 0
  );
}

function boundsContain(outer: RectBounds, inner: RectBounds): boolean {
  return (
    compareCoord(inner.minX, outer.minX) >= 0 &&
    compareCoord(inner.maxX, outer.maxX) <= 0 &&
    compareCoord(inner.minY, outer.minY) >= 0 &&
    compareCoord(inner.maxY, outer.maxY) <= 0
  );
}
