import type { CanvasEdge, CanvasNode, CanvasSnapshot, EdgeEndpoint, EdgeId, NodeId, Point } from '@nodebraid/kernel';
import type { PortSide, PortSnapshot } from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';
import type { SvgEdgeConfig, SvgEdgePath, SvgEdgePresentation } from './contracts';
import { resolveEdgeEndpointGeometry, resolveEdgeEndpointPoint, type ResolvedEndpointGeometry } from './port-geometry';
import { SvgRendererError } from './svg-renderer-error';

export type EdgePresentations = ReadonlyMap<EdgeId, Readonly<SvgEdgePresentation>>;
export type EdgeGeometries = ReadonlyMap<EdgeId, EdgeGeometry>;

type Line = readonly [Point, Point];
type Cubic = readonly [Point, Point, Point, Point];

export interface EdgeGeometry {
  readonly path: SvgEdgePath;
  readonly segments: readonly (Line | Cubic)[];
  readonly pathData: string;
  readonly arrow: readonly [Point, Point, Point];
  readonly arrowData: string;
  readonly sourceHandle: Point;
  readonly targetHandle: Point;
  readonly label?: string;
  readonly labelPoint: Point;
}

export function resolveEdgePresentations(
  snapshot: CanvasSnapshot,
  config: SvgEdgeConfig,
  assertActive?: () => void,
): EdgePresentations {
  return new Map(
    snapshot.edges.map((edge) => {
      assertActive?.();
      const input = Object.freeze({
        ...edge,
        source: Object.freeze({ ...edge.source }),
        target: Object.freeze({ ...edge.target }),
      });
      const value: unknown = config.resolve(input);
      assertActive?.();
      if (typeof value !== 'object' || value === null || Array.isArray(value)) invalidPresentation(edge.id);
      const path: unknown = Reflect.get(value, 'path');
      assertActive?.();
      const label: unknown = Reflect.get(value, 'label');
      assertActive?.();
      const keys = Reflect.ownKeys(value);
      assertActive?.();
      if (
        (path !== 'orthogonal' && path !== 'bezier') ||
        (label !== undefined && typeof label !== 'string') ||
        keys.some((key) => key !== 'path' && key !== 'label')
      )
        invalidPresentation(edge.id);
      return [edge.id, Object.freeze({ path, ...(label === undefined ? {} : { label }) })] as const;
    }),
  );
}

function invalidPresentation(edgeId: EdgeId): never {
  throw new SvgRendererError(
    'INVALID_EDGE_PRESENTATION',
    'Edge presentation must contain a supported path and optional plain-text label.',
    { edgeId },
  );
}

export type EdgeGeometryErrorCode = 'INVALID_DOCUMENT_UPDATE' | 'INVALID_INTERACTION_PROJECTION';

export function createEdgeGeometries(
  snapshot: CanvasSnapshot,
  ports: PortSnapshot,
  presentations: EdgePresentations,
  errorCode: EdgeGeometryErrorCode = 'INVALID_DOCUMENT_UPDATE',
): EdgeGeometries {
  const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const groups = new Map<string, EdgeId[]>();
  for (const edge of snapshot.edges) {
    const key = endpointPair(edge.source, edge.target);
    const group = groups.get(key);
    if (group) group.push(edge.id);
    else groups.set(key, [edge.id]);
  }
  const lanes = new Map<EdgeId, { index: number; count: number }>();
  for (const group of groups.values()) {
    group.forEach((id, index) => lanes.set(id, { index, count: group.length }));
  }
  const result = new Map<EdgeId, EdgeGeometry>();
  for (const edge of snapshot.edges) {
    if (edge.source.nodeId === edge.target.nodeId) {
      throw new RendererError('INVALID_DOCUMENT_UPDATE', 'SVG Renderer does not support self-loop Edges.', {
        issue: 'UNSUPPORTED_SELF_LOOP',
        edgeId: edge.id,
      });
    }
    const source = resolveEdgeEndpointGeometry(nodes, ports, edge.source, 'source', edge.id, true);
    const target = resolveEdgeEndpointGeometry(nodes, ports, edge.target, 'target', edge.id, true);
    const lane = lanes.get(edge.id)!;
    const presentation = presentations.get(edge.id);
    if (!presentation) throw new Error('Accepted Edge presentation is missing.');
    const sourceNode = nodes.get(edge.source.nodeId)!;
    const targetNode = nodes.get(edge.target.nodeId)!;
    const bounds: EdgeRouteBounds = {
      top: Math.min(sourceNode.position.y, targetNode.position.y),
      left: Math.min(sourceNode.position.x, targetNode.position.x),
    };
    result.set(edge.id, createEdgeGeometry(source, target, presentation, lane.index, lane.count, bounds, errorCode));
  }
  return result;
}

function endpointPair(source: EdgeEndpoint, target: EdgeEndpoint): string {
  const identity = (endpoint: EdgeEndpoint) => JSON.stringify([endpoint.nodeId, endpoint.portId ?? null]);
  const a = identity(source),
    b = identity(target);
  return JSON.stringify(a < b ? [a, b] : [b, a]);
}

export interface EdgeRouteBounds {
  readonly top: number;
  readonly left: number;
}

function sideNormal(side: PortSide): Point {
  switch (side) {
    case 'top':
      return { x: 0, y: -1 };
    case 'right':
      return { x: 1, y: 0 };
    case 'bottom':
      return { x: 0, y: 1 };
    case 'left':
      return { x: -1, y: 0 };
  }
}

function polylineSegments(points: readonly Point[]): Line[] {
  return points
    .slice(1)
    .map((point, index) => [points[index]!, point] as const)
    .filter(([start, end]) => start.x !== end.x || start.y !== end.y);
}

export function createEdgeGeometry(
  sourceEndpoint: ResolvedEndpointGeometry,
  targetEndpoint: ResolvedEndpointGeometry,
  presentation: Readonly<SvgEdgePresentation>,
  laneIndex = 0,
  laneCount = 1,
  bounds: EdgeRouteBounds = {
    top: Math.min(sourceEndpoint.point.y, targetEndpoint.point.y),
    left: Math.min(sourceEndpoint.point.x, targetEndpoint.point.x),
  },
  errorCode: EdgeGeometryErrorCode = 'INVALID_DOCUMENT_UPDATE',
): EdgeGeometry {
  const source = sourceEndpoint.point;
  const target = targetEndpoint.point;
  const sourceSide = sourceEndpoint.side;
  const targetSide = targetEndpoint.side;
  const stub = 24;
  const sn = sideNormal(sourceSide);
  const tn = sideNormal(targetSide);
  const sourceHorizontal = sn.x !== 0;
  const targetHorizontal = tn.x !== 0;

  let segments: (Line | Cubic)[];
  let labelPoint: Point;

  if (sourceHorizontal && targetHorizontal && sn.x === -tn.x) {
    // Opposite horizontal sides: LR (dir = +1) or RL (dir = -1).
    const dir = sn.x;
    const forwardSpan = (target.x - source.x) * dir;
    const separateTurns = presentation.path === 'orthogonal' && laneCount > 1 && forwardSpan <= stub * 2;
    const midpointX = source.x / 2 + target.x / 2;
    const laneY =
      forwardSpan >= stub * 2 && !separateTurns
        ? source.y / 2 + target.y / 2 + (laneIndex - (laneCount - 1) / 2) * 24
        : bounds.top - 32 - laneIndex * 24;
    const middle = { x: midpointX, y: laneY };
    labelPoint = middle;
    if (presentation.path === 'orthogonal') {
      // When the entry/exit stubs meet, distinct turn columns and outer lanes keep siblings independently hittable.
      const turn = separateTurns ? stub * (laneIndex + 1) : stub;
      segments = polylineSegments([
        source,
        { x: source.x + dir * turn, y: source.y },
        { x: source.x + dir * turn, y: laneY },
        { x: target.x - dir * turn, y: laneY },
        { x: target.x - dir * turn, y: target.y },
        target,
      ]);
    } else {
      const bend = Math.max(stub, Math.abs(target.x / 2 - source.x / 2));
      segments = [
        [source, { x: source.x + dir * bend, y: source.y }, { x: middle.x - (dir * bend) / 2, y: middle.y }, middle],
        [middle, { x: middle.x + (dir * bend) / 2, y: middle.y }, { x: target.x - dir * bend, y: target.y }, target],
      ];
    }
  } else if (!sourceHorizontal && !targetHorizontal && sn.y === -tn.y) {
    // Opposite vertical sides: TB (dir = +1) or BT (dir = -1).
    const dir = sn.y;
    const forwardSpan = (target.y - source.y) * dir;
    const separateTurns = presentation.path === 'orthogonal' && laneCount > 1 && forwardSpan <= stub * 2;
    const midpointY = source.y / 2 + target.y / 2;
    const laneX =
      forwardSpan >= stub * 2 && !separateTurns
        ? source.x / 2 + target.x / 2 + (laneIndex - (laneCount - 1) / 2) * 24
        : bounds.left - 32 - laneIndex * 24;
    const middle = { x: laneX, y: midpointY };
    labelPoint = middle;
    if (presentation.path === 'orthogonal') {
      const turn = separateTurns ? stub * (laneIndex + 1) : stub;
      segments = polylineSegments([
        source,
        { x: source.x, y: source.y + dir * turn },
        { x: laneX, y: source.y + dir * turn },
        { x: laneX, y: target.y - dir * turn },
        { x: target.x, y: target.y - dir * turn },
        target,
      ]);
    } else {
      const bend = Math.max(stub, Math.abs(target.y / 2 - source.y / 2));
      segments = [
        [source, { x: source.x, y: source.y + dir * bend }, { x: middle.x, y: middle.y - (dir * bend) / 2 }, middle],
        [middle, { x: middle.x, y: middle.y + (dir * bend) / 2 }, { x: target.x, y: target.y - dir * bend }, target],
      ];
    }
  } else if (sourceSide === targetSide) {
    // Same-side U-turn along shared outward normal; aligned ports detour on the cross axis to prevent 180-degree folds.
    if (sourceHorizontal) {
      const dir = sn.x;
      if (source.y === target.y) {
        const detourY = Math.min(bounds.top, source.y) - 32 - laneIndex * 24;
        if (presentation.path === 'orthogonal') {
          const sStubX = source.x + dir * (stub + laneIndex * 24);
          const tStubX = target.x + dir * ((source.x === target.x ? stub * 1.5 : stub) + laneIndex * 24);
          segments = polylineSegments([
            source,
            { x: sStubX, y: source.y },
            { x: sStubX, y: detourY },
            { x: tStubX, y: detourY },
            { x: tStubX, y: target.y },
            target,
          ]);
          labelPoint = { x: sStubX / 2 + tStubX / 2, y: detourY };
        } else {
          const midX = source.x === target.x ? source.x + dir * (stub + laneIndex * 24) : source.x / 2 + target.x / 2;
          const middle = { x: midX, y: detourY };
          const travel = source.x === target.x ? dir : source.x < target.x ? 1 : -1;
          const bend = Math.max(stub, Math.abs(target.x / 2 - source.x / 2));
          segments = [
            [
              source,
              { x: source.x + dir * bend, y: source.y },
              { x: middle.x - (travel * bend) / 2, y: middle.y },
              middle,
            ],
            [
              middle,
              { x: middle.x + (travel * bend) / 2, y: middle.y },
              { x: target.x + dir * bend, y: target.y },
              target,
            ],
          ];
          labelPoint = middle;
        }
      } else {
        const laneX =
          dir > 0
            ? Math.max(source.x, target.x) + stub + laneIndex * 24
            : Math.min(source.x, target.x) - stub - laneIndex * 24;
        if (presentation.path === 'orthogonal') {
          segments = polylineSegments([source, { x: laneX, y: source.y }, { x: laneX, y: target.y }, target]);
          labelPoint = { x: laneX, y: source.y / 2 + target.y / 2 };
        } else {
          const controlX = laneX + dir * stub;
          const curve: Cubic = [source, { x: controlX, y: source.y }, { x: controlX, y: target.y }, target];
          segments = [curve];
          labelPoint = cubicPoint(curve, 0.5);
        }
      }
    } else {
      const dir = sn.y;
      if (source.x === target.x) {
        const detourX = Math.min(bounds.left, source.x) - 32 - laneIndex * 24;
        if (presentation.path === 'orthogonal') {
          const sStubY = source.y + dir * (stub + laneIndex * 24);
          const tStubY = target.y + dir * ((source.y === target.y ? stub * 1.5 : stub) + laneIndex * 24);
          segments = polylineSegments([
            source,
            { x: source.x, y: sStubY },
            { x: detourX, y: sStubY },
            { x: detourX, y: tStubY },
            { x: target.x, y: tStubY },
            target,
          ]);
          labelPoint = { x: detourX, y: sStubY / 2 + tStubY / 2 };
        } else {
          const midY = source.y === target.y ? source.y + dir * (stub + laneIndex * 24) : source.y / 2 + target.y / 2;
          const middle = { x: detourX, y: midY };
          const travel = source.y === target.y ? dir : source.y < target.y ? 1 : -1;
          const bend = Math.max(stub, Math.abs(target.y / 2 - source.y / 2));
          segments = [
            [
              source,
              { x: source.x, y: source.y + dir * bend },
              { x: middle.x, y: middle.y - (travel * bend) / 2 },
              middle,
            ],
            [
              middle,
              { x: middle.x, y: middle.y + (travel * bend) / 2 },
              { x: target.x, y: target.y + dir * bend },
              target,
            ],
          ];
          labelPoint = middle;
        }
      } else {
        const laneY =
          dir > 0
            ? Math.max(source.y, target.y) + stub + laneIndex * 24
            : Math.min(source.y, target.y) - stub - laneIndex * 24;
        if (presentation.path === 'orthogonal') {
          segments = polylineSegments([source, { x: source.x, y: laneY }, { x: target.x, y: laneY }, target]);
          labelPoint = { x: source.x / 2 + target.x / 2, y: laneY };
        } else {
          const controlY = laneY + dir * stub;
          const curve: Cubic = [source, { x: source.x, y: controlY }, { x: target.x, y: controlY }, target];
          segments = [curve];
          labelPoint = cubicPoint(curve, 0.5);
        }
      }
    }
  } else {
    // Perpendicular sides (one horizontal normal, one vertical normal).
    const turn = stub + laneIndex * 24;
    if (presentation.path === 'orthogonal') {
      let sStub = { x: source.x + sn.x * turn, y: source.y + sn.y * turn };
      let tStub = { x: target.x + tn.x * turn, y: target.y + tn.y * turn };
      const cleanL =
        laneCount === 1 &&
        (tStub.x - sStub.x) * sn.x + (tStub.y - sStub.y) * sn.y >= 0 &&
        (sStub.x - tStub.x) * tn.x + (sStub.y - tStub.y) * tn.y >= 0;
      if (cleanL) {
        const corner = sourceHorizontal ? { x: target.x, y: source.y } : { x: source.x, y: target.y };
        segments = polylineSegments([source, corner, target]);
        labelPoint = corner;
      } else {
        // Half-step shifts avoid 180-degree folds when a stub lands on the opposite endpoint's axis and keep parallel lanes distinct.
        if (sourceHorizontal ? sStub.x === target.x : sStub.y === target.y) {
          sStub = { x: sStub.x + sn.x * (stub / 2), y: sStub.y + sn.y * (stub / 2) };
        }
        if (sourceHorizontal ? tStub.y === source.y : tStub.x === source.x) {
          tStub = { x: tStub.x + tn.x * (stub / 2), y: tStub.y + tn.y * (stub / 2) };
        }
        const corner = sourceHorizontal ? { x: sStub.x, y: tStub.y } : { x: tStub.x, y: sStub.y };
        segments = polylineSegments([source, sStub, corner, tStub, target]);
        labelPoint = corner;
      }
    } else {
      const bend =
        Math.max(stub, Math.hypot(target.x / 2 - source.x / 2, target.y / 2 - source.y / 2) * 0.8) + laneIndex * 24;
      const curve: Cubic = [
        source,
        { x: source.x + sn.x * bend, y: source.y + sn.y * bend },
        { x: target.x + tn.x * bend, y: target.y + tn.y * bend },
        target,
      ];
      segments = [curve];
      labelPoint = cubicPoint(curve, 0.5);
    }
  }

  // Approach the target along -tn, so the arrowhead base trails along +tn with perpendicular wings.
  const arrow = [
    target,
    { x: target.x + tn.x * 10 - tn.y * 5, y: target.y + tn.y * 10 + tn.x * 5 },
    { x: target.x + tn.x * 10 + tn.y * 5, y: target.y + tn.y * 10 - tn.x * 5 },
  ] as const;
  const { source: sourceHandle, target: targetHandle } = computeHandlesAlongSegments(source, target, segments);
  if (
    ![...segments.flat(), ...arrow, labelPoint, sourceHandle, targetHandle].every(
      (point) => Number.isFinite(point.x) && Number.isFinite(point.y),
    )
  ) {
    throw new RendererError(errorCode, 'SVG Edge Geometry must be finite.', {
      issue: 'NON_FINITE_EDGE_GEOMETRY',
    });
  }
  const pathData = `M ${pointText(source)} ${segments
    .map((segment) =>
      segment.length === 2
        ? `L ${pointText(segment[1])}`
        : `C ${pointText(segment[1])} ${pointText(segment[2])} ${pointText(segment[3])}`,
    )
    .join(' ')}`;
  return {
    path: presentation.path,
    segments,
    pathData,
    arrow,
    arrowData: `M ${pointText(arrow[0])} L ${pointText(arrow[1])} L ${pointText(arrow[2])} Z`,
    sourceHandle,
    targetHandle,
    ...(presentation.label === undefined ? {} : { label: presentation.label }),
    labelPoint,
  };
}

const EDGE_ENDPOINT_HANDLE_OFFSET = 16;

export function resolveEdgeEndpointHandles(
  edge: CanvasEdge,
  nodesById: ReadonlyMap<NodeId, CanvasNode>,
  ports: PortSnapshot,
  edgeGeometries?: EdgeGeometries,
): Readonly<{ source: Point; target: Point }> {
  if (edgeGeometries) {
    const geometry = edgeGeometries.get(edge.id);
    if (!geometry) throw new Error('Accepted Edge Geometry is missing.');
    return { source: geometry.sourceHandle, target: geometry.targetHandle };
  }
  const source = resolveEdgeEndpointPoint(nodesById, ports, edge.source, 'source', edge.id);
  const target = resolveEdgeEndpointPoint(nodesById, ports, edge.target, 'target', edge.id);
  return computeHandlesAlongSegments(source, target, [[source, target]]);
}

function computeHandlesAlongSegments(
  source: Point,
  target: Point,
  segments: readonly (Line | Cubic)[],
): Readonly<{ source: Point; target: Point }> {
  const polyline: Point[] = [];
  for (const segment of segments) {
    if (segment.length === 2) {
      if (polyline.length === 0) polyline.push(segment[0]);
      polyline.push(segment[1]);
    } else {
      const steps = 16;
      for (let step = polyline.length === 0 ? 0 : 1; step <= steps; step += 1) {
        polyline.push(cubicPoint(segment, step / steps));
      }
    }
  }
  if (polyline.length < 2) return { source, target };
  let totalLength = 0;
  for (let index = 1; index < polyline.length; index += 1) {
    totalLength += Math.hypot(polyline[index]!.x - polyline[index - 1]!.x, polyline[index]!.y - polyline[index - 1]!.y);
  }
  if (!Number.isFinite(totalLength) || totalLength === 0) return { source, target };
  const offset = Math.min(EDGE_ENDPOINT_HANDLE_OFFSET, totalLength / 4);
  return {
    source: pointAtPolylineDistance(polyline, offset),
    target: pointAtPolylineDistance(polyline, totalLength - offset),
  };
}

function pointAtPolylineDistance(polyline: readonly Point[], targetDistance: number): Point {
  let traversed = 0;
  for (let index = 1; index < polyline.length; index += 1) {
    const start = polyline[index - 1]!;
    const end = polyline[index]!;
    const segmentLength = Math.hypot(end.x - start.x, end.y - start.y);
    if (segmentLength === 0) continue;
    if (traversed + segmentLength >= targetDistance) {
      const ratio = (targetDistance - traversed) / segmentLength;
      return { x: start.x + (end.x - start.x) * ratio, y: start.y + (end.y - start.y) * ratio };
    }
    traversed += segmentLength;
  }
  return polyline[polyline.length - 1]!;
}

function pointText(point: Point): string {
  return `${point.x} ${point.y}`;
}

export function distanceToEdge(point: Point, geometry: EdgeGeometry): number {
  let distance = distanceToTriangle(point, geometry.arrow);
  for (const segment of geometry.segments) {
    distance = Math.min(
      distance,
      segment.length === 2 ? distanceToSegment(point, segment[0], segment[1]) : distanceToCubic(point, segment),
    );
  }
  return distance;
}

function distanceToTriangle(point: Point, triangle: readonly [Point, Point, Point]): number {
  const [a, b, c] = triangle;
  const cross = (start: Point, end: Point) =>
    (end.x - start.x) * (point.y - start.y) - (end.y - start.y) * (point.x - start.x);
  const values = [cross(a, b), cross(b, c), cross(c, a)];
  const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  if (area !== 0 && (values.every((value) => value >= 0) || values.every((value) => value <= 0))) return 0;
  return Math.min(distanceToSegment(point, a, b), distanceToSegment(point, b, c), distanceToSegment(point, c, a));
}

function distanceToSegment(point: Point, start: Point, end: Point): number {
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  if (length === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const dx = (end.x - start.x) / length,
    dy = (end.y - start.y) / length;
  const along = Math.max(0, Math.min(length, (point.x - start.x) * dx + (point.y - start.y) * dy));
  return Math.hypot(point.x - start.x - along * dx, point.y - start.y - along * dy);
}

function distanceToCubic(point: Point, curve: Cubic): number {
  const translated = curve.map((control) => ({ x: control.x - point.x, y: control.y - point.y }));
  const scale = Math.max(...translated.flatMap((control) => [Math.abs(control.x), Math.abs(control.y)]));
  if (scale === 0) return 0;
  const [p0, p1, p2, p3] = translated.map((control) => ({ x: control.x / scale, y: control.y / scale })) as [
    Point,
    Point,
    Point,
    Point,
  ];
  const subtract = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });
  const d0 = subtract(p1, p0),
    d1 = subtract(p2, p1),
    d2 = subtract(p3, p2);
  const a = { x: d2.x - 2 * d1.x + d0.x, y: d2.y - 2 * d1.y + d0.y };
  const b = { x: 3 * (d1.x - d0.x), y: 3 * (d1.y - d0.y) };
  const c = { x: 3 * d0.x, y: 3 * d0.y };
  const dot = (left: Point, right: Point) => left.x * right.x + left.y * right.y;
  // Stationary squared-distance points: (B(t) - point) · B'(t) = 0.
  const polynomial = [
    dot(p0, c),
    dot(c, c) + 2 * dot(p0, b),
    3 * dot(p0, a) + 3 * dot(c, b),
    4 * dot(c, a) + 2 * dot(b, b),
    5 * dot(a, b),
    3 * dot(a, a),
  ];
  let distance = Number.POSITIVE_INFINITY;
  for (const t of [0, 1, ...polynomialRoots(polynomial)]) {
    const value = cubicPoint([p0, p1, p2, p3], t);
    distance = Math.min(distance, Math.hypot(value.x, value.y) * scale);
  }
  return distance;
}

function cubicPoint(curve: Cubic, t: number): Point {
  const mix = (a: Point, b: Point) => ({ x: a.x * (1 - t) + b.x * t, y: a.y * (1 - t) + b.y * t });
  const a = mix(curve[0], curve[1]),
    b = mix(curve[1], curve[2]),
    c = mix(curve[2], curve[3]);
  return mix(mix(a, b), mix(b, c));
}

function polynomialRoots(coefficients: readonly number[]): number[] {
  let degree = coefficients.length - 1;
  while (degree > 0 && coefficients[degree] === 0) degree -= 1;
  if (degree === 0) return [];
  if (degree === 1) {
    const root = -coefficients[0]! / coefficients[1]!;
    return root > 0 && root < 1 ? [root] : [];
  }
  const derivative = coefficients.slice(1, degree + 1).map((value, index) => value * (index + 1));
  const boundaries = [0, ...polynomialRoots(derivative), 1];
  const evaluate = (t: number): number => {
    let value = coefficients[degree]!;
    for (let index = degree - 1; index >= 0; index -= 1) value = value * t + coefficients[index]!;
    return value;
  };
  const roots: number[] = [];
  for (let index = 1; index < boundaries.length; index += 1) {
    let left = boundaries[index - 1]!,
      right = boundaries[index]!;
    let leftValue = evaluate(left);
    const rightValue = evaluate(right);
    if (leftValue === 0) roots.push(left);
    if (rightValue === 0) {
      roots.push(right);
      continue;
    }
    if (leftValue === 0 || Math.sign(leftValue) === Math.sign(rightValue)) continue;
    // Derivative roots partition monotone intervals. Stop at adjacent representable parameters, not an iteration cap.
    while (true) {
      const middle = left + (right - left) / 2;
      if (middle === left || middle === right) {
        roots.push(middle);
        break;
      }
      const value = evaluate(middle);
      if (value === 0) {
        roots.push(middle);
        break;
      }
      if (Math.sign(value) === Math.sign(leftValue)) {
        left = middle;
        leftValue = value;
      } else right = middle;
    }
  }
  return roots;
}
