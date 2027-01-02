import type {
  EdgeRouteBounds,
  EdgeRouteCubicSegment,
  EdgeRouteInput,
  EdgeRouteLineSegment,
  EdgeRouteNormal,
  EdgeRouteObstacle,
  EdgeRoutePoint,
  EdgeRouteResult,
  EdgeRouteSegment,
  EdgeRoutingStrategy,
} from './contracts';
import { EdgeRoutingError } from './edge-routing-error';
import {
  computeHandlesAndLabel,
  computeRouteArrow,
  computeRouteBounds,
  cubicPoint,
  freezePoint,
  isPointFinite,
  midpoint,
  normalizeNormal,
  normalizeSegmentDirection,
  pointsEqual,
} from './geometry';
import {
  isOrthogonalSegmentObstructed,
  routeOrthogonalAvoidPolyline,
  simplifyOrthogonalPolyline,
  type AvoidDependencyRecorder,
  type AvoidRouteDependency,
  type CapturedObstacle,
  type ObstacleScanSource,
} from './orthogonal-avoid';

const VALID_STRATEGIES = new Set<EdgeRoutingStrategy>(['straight', 'orthogonal', 'bezier', 'orthogonal-avoid']);
const DEFAULT_STUB_LENGTH = 24;
const DEFAULT_LANE_SPACING = 24;
const DEFAULT_OBSTACLE_PADDING = 16;
const DEFAULT_HANDLE_INSET = 16;
const DEFAULT_ARROW_LENGTH = 10;
const DEFAULT_ARROW_HALF_WIDTH = 5;
const DEFAULT_SOURCE_NORMAL: EdgeRouteNormal = Object.freeze({ x: 1, y: 0 });
const DEFAULT_TARGET_NORMAL: EdgeRouteNormal = Object.freeze({ x: -1, y: 0 });

interface NormalizedInput {
  readonly strategy: EdgeRoutingStrategy;
  readonly source: EdgeRoutePoint;
  readonly target: EdgeRoutePoint;
  readonly sourceNormal: EdgeRouteNormal;
  readonly targetNormal: EdgeRouteNormal;
  readonly sourceBounds?: EdgeRouteBounds;
  readonly targetBounds?: EdgeRouteBounds;
  readonly waypoints: readonly EdgeRoutePoint[];
  readonly obstacles: readonly CapturedObstacle[];
  readonly excludedObstacleIds?: readonly string[];
  readonly laneIndex: number;
  readonly laneCount: number;
  readonly laneSpacing: number;
  readonly isSelfLoop: boolean;
  readonly stubLength: number;
  readonly obstaclePadding: number;
  readonly handleInset: number;
  readonly arrowLength: number;
  readonly arrowHalfWidth: number;
}

declare const OBSTACLE_SET_BRAND: unique symbol;

export interface EdgeRouteObstacleSet {
  readonly [OBSTACLE_SET_BRAND]: true;
  readonly size: number;
}

export interface PreparedEdgeRouteInput extends Omit<EdgeRouteInput, 'obstacles'> {
  readonly obstacleSet?: EdgeRouteObstacleSet;
  readonly excludedObstacleIds?: readonly string[];
  readonly recordAvoidDependency?: boolean;
}

export interface PreparedEdgeRouteResult {
  readonly route: EdgeRouteResult;
  readonly avoidDependency?: AvoidRouteDependency;
}

const OBSTACLE_SET_STORE = new WeakMap<EdgeRouteObstacleSet, readonly CapturedObstacle[]>();

export function captureEdgeRouteObstacles(obstacles: Iterable<EdgeRouteObstacle>): EdgeRouteObstacleSet {
  const captured: CapturedObstacle[] = [];
  let index = 0;
  for (const item of obstacles) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new EdgeRoutingError('INVALID_ROUTE_INPUT', `Edge route obstacles[${index}] must be a bounds object.`, {
        field: `obstacles[${index}]`,
      });
    }
    const id = Reflect.get(item, 'id');
    if (id !== undefined && typeof id !== 'string') {
      throw new EdgeRoutingError('INVALID_ROUTE_INPUT', `Edge route obstacles[${index}].id must be a string.`, {
        field: `obstacles[${index}].id`,
      });
    }
    const x = Reflect.get(item, 'x');
    const y = Reflect.get(item, 'y');
    const width = Reflect.get(item, 'width');
    const height = Reflect.get(item, 'height');
    if (
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      typeof width !== 'number' ||
      typeof height !== 'number' ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width < 0 ||
      height < 0
    ) {
      throw new EdgeRoutingError(
        'INVALID_ROUTE_INPUT',
        `Edge route obstacles[${index}] must have finite coordinates and size >= 0.`,
        { field: `obstacles[${index}]` },
      );
    }
    captured.push({ id, x, y, width, height });
    index += 1;
  }
  const handle = Object.freeze({ size: captured.length }) as EdgeRouteObstacleSet;
  OBSTACLE_SET_STORE.set(handle, captured);
  return handle;
}

export function routeEdge(input: EdgeRouteInput): EdgeRouteResult {
  const normalized = validateAndNormalizeInput(input, undefined, undefined);
  return finalizeRoute(normalized, undefined).route;
}

export function routeEdgeWithPreparedObstacles(input: PreparedEdgeRouteInput): PreparedEdgeRouteResult {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new EdgeRoutingError('INVALID_ROUTE_INPUT', 'Edge route input must be an object.');
  }
  let preparedObstacles: readonly CapturedObstacle[] | undefined;
  if (input.obstacleSet !== undefined) {
    preparedObstacles = OBSTACLE_SET_STORE.get(input.obstacleSet);
    if (!preparedObstacles) {
      throw new EdgeRoutingError(
        'INVALID_ROUTE_INPUT',
        'Edge route obstacleSet must be created by captureEdgeRouteObstacles.',
      );
    }
  }
  const normalized = validateAndNormalizeInput(input, preparedObstacles ?? [], input.excludedObstacleIds);
  const dependencyRecorder: AvoidDependencyRecorder | undefined =
    input.recordAvoidDependency && normalized.strategy === 'orthogonal-avoid'
      ? { legs: [], segmentChecks: [], alwaysDirty: false }
      : undefined;
  return finalizeRoute(normalized, dependencyRecorder);
}

function finalizeRoute(
  normalized: NormalizedInput,
  dependencyRecorder: AvoidDependencyRecorder | undefined,
): PreparedEdgeRouteResult {
  const { segments, preferredLabelPoint } = computeSegments(normalized, dependencyRecorder);

  const arrow = computeRouteArrow(
    segments,
    normalized.target,
    normalized.targetNormal,
    normalized.arrowLength,
    normalized.arrowHalfWidth,
  );
  const { sourceHandle, targetHandle, labelPoint } = computeHandlesAndLabel(
    normalized.source,
    normalized.target,
    segments,
    normalized.handleInset,
    preferredLabelPoint,
  );
  const bounds = computeRouteBounds(segments, arrow);

  validateFiniteResult(segments, arrow, sourceHandle, targetHandle, labelPoint, bounds);

  const route: EdgeRouteResult = Object.freeze({
    strategy: normalized.strategy,
    segments: Object.freeze(segments),
    arrow,
    sourceHandle,
    targetHandle,
    labelPoint,
    bounds,
  });

  if (!dependencyRecorder) {
    return { route };
  }

  return {
    route,
    avoidDependency: {
      excludedObstacleIds: new Set(normalized.excludedObstacleIds ?? []),
      legs: dependencyRecorder.legs,
      segmentChecks: dependencyRecorder.segmentChecks,
      alwaysDirty: dependencyRecorder.alwaysDirty,
    },
  };
}

function validateAndNormalizeInput(
  input: EdgeRouteInput | PreparedEdgeRouteInput,
  preparedObstacles: readonly CapturedObstacle[] | undefined,
  excludedObstacleIds: readonly string[] | undefined,
): NormalizedInput {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new EdgeRoutingError('INVALID_ROUTE_INPUT', 'Edge route input must be an object.');
  }

  const strategy = input.strategy;
  if (typeof strategy !== 'string' || !VALID_STRATEGIES.has(strategy as EdgeRoutingStrategy)) {
    throw new EdgeRoutingError('INVALID_ROUTE_INPUT', 'Unsupported edge routing strategy.', { strategy });
  }

  const source = capturePoint(input.source, 'source');
  const target = capturePoint(input.target, 'target');

  const rawSourceNormal = input.sourceNormal;
  const rawTargetNormal = input.targetNormal;
  const sourceNormal =
    rawSourceNormal === undefined ? DEFAULT_SOURCE_NORMAL : captureNormal(rawSourceNormal, 'sourceNormal');
  const targetNormal =
    rawTargetNormal === undefined ? DEFAULT_TARGET_NORMAL : captureNormal(rawTargetNormal, 'targetNormal');

  const rawSourceBounds = input.sourceBounds;
  const rawTargetBounds = input.targetBounds;
  const sourceBounds = rawSourceBounds === undefined ? undefined : captureBounds(rawSourceBounds, 'sourceBounds');
  const targetBounds = rawTargetBounds === undefined ? undefined : captureBounds(rawTargetBounds, 'targetBounds');

  const waypoints = captureWaypoints(input.waypoints);
  const obstacles =
    preparedObstacles !== undefined
      ? preparedObstacles
      : captureObstacles('obstacles' in input ? input.obstacles : undefined);

  let laneIndex = 0;
  let laneCount = 1;
  let laneSpacing = DEFAULT_LANE_SPACING;
  const rawParallel = input.parallel;
  if (rawParallel !== undefined) {
    if (typeof rawParallel !== 'object' || rawParallel === null || Array.isArray(rawParallel)) {
      throw new EdgeRoutingError('INVALID_ROUTE_INPUT', 'Edge route parallel lane must be an object.');
    }
    const index = Reflect.get(rawParallel, 'index');
    const count = Reflect.get(rawParallel, 'count');
    const spacing = Reflect.get(rawParallel, 'spacing');
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) {
      throw new EdgeRoutingError('INVALID_ROUTE_INPUT', 'Parallel lane count must be a safe integer >= 1.');
    }
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= count) {
      throw new EdgeRoutingError('INVALID_ROUTE_INPUT', 'Parallel lane index must be in [0, count - 1].');
    }
    if (spacing !== undefined && (typeof spacing !== 'number' || !Number.isFinite(spacing) || spacing < 0)) {
      throw new EdgeRoutingError('INVALID_ROUTE_INPUT', 'Parallel lane spacing must be a finite number >= 0.');
    }
    laneIndex = index;
    laneCount = count;
    if (spacing !== undefined) laneSpacing = spacing;
  }

  const isSelfLoop = input.isSelfLoop ?? false;
  if (typeof isSelfLoop !== 'boolean') {
    throw new EdgeRoutingError('INVALID_ROUTE_INPUT', 'isSelfLoop must be a boolean.');
  }

  const stubLength = captureNonNegativeFinite(input.stubLength, DEFAULT_STUB_LENGTH, 'stubLength');
  const obstaclePadding = captureNonNegativeFinite(input.obstaclePadding, DEFAULT_OBSTACLE_PADDING, 'obstaclePadding');
  const handleInset = captureNonNegativeFinite(input.handleInset, DEFAULT_HANDLE_INSET, 'handleInset');
  const arrowLength = captureNonNegativeFinite(input.arrowLength, DEFAULT_ARROW_LENGTH, 'arrowLength');
  const arrowHalfWidth = captureNonNegativeFinite(input.arrowHalfWidth, DEFAULT_ARROW_HALF_WIDTH, 'arrowHalfWidth');

  return {
    strategy: strategy as EdgeRoutingStrategy,
    source,
    target,
    sourceNormal,
    targetNormal,
    sourceBounds,
    targetBounds,
    waypoints,
    obstacles,
    excludedObstacleIds,
    laneIndex,
    laneCount,
    laneSpacing,
    isSelfLoop,
    stubLength,
    obstaclePadding,
    handleInset,
    arrowLength,
    arrowHalfWidth,
  };
}

function capturePoint(value: unknown, field: string): EdgeRoutePoint {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new EdgeRoutingError('INVALID_ROUTE_INPUT', `Edge route ${field} must be a point object.`, { field });
  }
  const x = Reflect.get(value, 'x');
  const y = Reflect.get(value, 'y');
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
    throw new EdgeRoutingError('INVALID_ROUTE_INPUT', `Edge route ${field} coordinates must be finite numbers.`, {
      field,
    });
  }
  return freezePoint(x, y);
}

function captureNormal(value: unknown, field: string): EdgeRouteNormal {
  const point = capturePoint(value, field);
  const normalized = normalizeNormal(point);
  if (!normalized) {
    throw new EdgeRoutingError('INVALID_ROUTE_INPUT', `Edge route ${field} must be a non-zero finite vector.`, {
      field,
    });
  }
  return normalized;
}

function captureBounds(value: unknown, field: string): EdgeRouteBounds {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new EdgeRoutingError('INVALID_ROUTE_INPUT', `Edge route ${field} must be a bounds object.`, { field });
  }
  const x = Reflect.get(value, 'x');
  const y = Reflect.get(value, 'y');
  const width = Reflect.get(value, 'width');
  const height = Reflect.get(value, 'height');
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < 0 ||
    height < 0
  ) {
    throw new EdgeRoutingError(
      'INVALID_ROUTE_INPUT',
      `Edge route ${field} must have finite coordinates and size >= 0.`,
      {
        field,
      },
    );
  }
  return Object.freeze({ x, y, width, height });
}

function captureIndexedArray<Output>(
  value: readonly unknown[],
  captureItem: (item: unknown, index: number) => Output,
  field: string,
): Output[] {
  const length: unknown = value.length;
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0 || length > 0xffff_ffff) {
    throw new EdgeRoutingError('INVALID_ROUTE_INPUT', `Edge route ${field} must be a valid array.`, { field });
  }
  const result = new Array<Output>(length);
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(value, index)) {
      throw new EdgeRoutingError('INVALID_ROUTE_INPUT', `Edge route ${field}[${index}] is missing.`, {
        field: `${field}[${index}]`,
      });
    }
    result[index] = captureItem(value[index], index);
  }
  return result;
}

function captureWaypoints(value: unknown): readonly EdgeRoutePoint[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new EdgeRoutingError('INVALID_ROUTE_INPUT', 'Edge route waypoints must be an array.');
  }
  return captureIndexedArray(value, (item, index) => capturePoint(item, `waypoints[${index}]`), 'waypoints');
}

function captureObstacleBounds(value: unknown, field: string): CapturedObstacle {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new EdgeRoutingError('INVALID_ROUTE_INPUT', `Edge route ${field} must be a bounds object.`, { field });
  }
  const x = Reflect.get(value, 'x');
  const y = Reflect.get(value, 'y');
  const width = Reflect.get(value, 'width');
  const height = Reflect.get(value, 'height');
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < 0 ||
    height < 0
  ) {
    throw new EdgeRoutingError(
      'INVALID_ROUTE_INPUT',
      `Edge route ${field} must have finite coordinates and size >= 0.`,
      {
        field,
      },
    );
  }
  return { x, y, width, height };
}

function captureObstacles(value: unknown): readonly CapturedObstacle[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new EdgeRoutingError('INVALID_ROUTE_INPUT', 'Edge route obstacles must be an array.');
  }
  return captureIndexedArray(value, (item, index) => captureObstacleBounds(item, `obstacles[${index}]`), 'obstacles');
}

function captureNonNegativeFinite(value: unknown, fallback: number, field: string): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new EdgeRoutingError('INVALID_ROUTE_INPUT', `Edge route ${field} must be a finite number >= 0.`, { field });
  }
  return value;
}

function computeSegments(
  input: NormalizedInput,
  dependencyRecorder: AvoidDependencyRecorder | undefined,
): {
  readonly segments: readonly EdgeRouteSegment[];
  readonly preferredLabelPoint?: EdgeRoutePoint;
} {
  if (input.isSelfLoop && input.waypoints.length === 0) {
    return routeSelfLoopWithoutWaypoints(input, dependencyRecorder);
  }

  switch (input.strategy) {
    case 'straight':
      return routeStraight(input);
    case 'orthogonal':
      return routeOrthogonal(input);
    case 'bezier':
      return routeBezier(input);
    case 'orthogonal-avoid':
      return routeOrthogonalAvoid(input, dependencyRecorder);
  }
}

function lineSegment(start: EdgeRoutePoint, end: EdgeRoutePoint): EdgeRouteLineSegment {
  return Object.freeze({ kind: 'line', start, end });
}

function cubicSegment(
  start: EdgeRoutePoint,
  control1: EdgeRoutePoint,
  control2: EdgeRoutePoint,
  end: EdgeRoutePoint,
): EdgeRouteCubicSegment {
  return Object.freeze({ kind: 'cubic', start, control1, control2, end });
}

function polylineToSegments(
  points: readonly EdgeRoutePoint[],
  source: EdgeRoutePoint,
  target: EdgeRoutePoint,
): EdgeRouteLineSegment[] {
  const segments: EdgeRouteLineSegment[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1]!;
    const end = points[index]!;
    if (!pointsEqual(start, end)) {
      segments.push(lineSegment(start, end));
    }
  }
  if (segments.length === 0) {
    segments.push(lineSegment(source, target));
  }
  return segments;
}

function cardinalNormal(normal: EdgeRouteNormal): EdgeRouteNormal {
  if (Math.abs(normal.x) >= Math.abs(normal.y)) {
    return normal.x >= 0 ? DEFAULT_SOURCE_NORMAL : DEFAULT_TARGET_NORMAL;
  }
  return normal.y >= 0 ? Object.freeze({ x: 0, y: 1 }) : Object.freeze({ x: 0, y: -1 });
}

function isCardinalNormal(normal: EdgeRouteNormal): boolean {
  return (
    (Math.abs(Math.abs(normal.x) - 1) < 1e-6 && Math.abs(normal.y) < 1e-6) ||
    (Math.abs(normal.x) < 1e-6 && Math.abs(Math.abs(normal.y) - 1) < 1e-6)
  );
}

function isHorizontalDefaultNormals(input: NormalizedInput): boolean {
  return (
    Math.abs(input.sourceNormal.x - 1) < 1e-6 &&
    Math.abs(input.sourceNormal.y) < 1e-6 &&
    Math.abs(input.targetNormal.x + 1) < 1e-6 &&
    Math.abs(input.targetNormal.y) < 1e-6
  );
}

function routeStraight(input: NormalizedInput): { segments: EdgeRouteSegment[]; preferredLabelPoint?: EdgeRoutePoint } {
  const { source, target, waypoints, laneIndex, laneCount, laneSpacing } = input;
  if (waypoints.length > 0) {
    const points = [source, ...waypoints, target];
    return { segments: polylineToSegments(points, source, target) };
  }

  if (laneCount > 1) {
    const laneOffset = (laneIndex - (laneCount - 1) / 2) * laneSpacing;
    if (laneOffset !== 0) {
      const direction = normalizeSegmentDirection(source, target);
      const px = direction ? -direction.y : 0;
      const py = direction ? direction.x : -1;
      const mid = freezePoint(
        source.x / 2 + target.x / 2 + px * laneOffset,
        source.y / 2 + target.y / 2 + py * laneOffset,
      );
      return {
        segments: polylineToSegments([source, mid, target], source, target),
        preferredLabelPoint: mid,
      };
    }
  }

  return { segments: [lineSegment(source, target)] };
}

function routeOrthogonal(input: NormalizedInput): {
  segments: EdgeRouteSegment[];
  preferredLabelPoint?: EdgeRoutePoint;
} {
  const { source, target, waypoints, sourceNormal, targetNormal, stubLength, laneIndex, laneCount, laneSpacing } =
    input;
  const top = Math.min(input.sourceBounds?.y ?? source.y, input.targetBounds?.y ?? target.y);
  const left = Math.min(input.sourceBounds?.x ?? source.x, input.targetBounds?.x ?? target.x);
  const sn = cardinalNormal(sourceNormal);
  const tn = cardinalNormal(targetNormal);
  const laneShift = (laneIndex - (laneCount - 1) / 2) * laneSpacing;

  if (waypoints.length === 0) {
    if (!isHorizontalDefaultNormals(input) && pointsEqual(source, target)) {
      return { segments: [lineSegment(source, target)] };
    }
    const sourceHorizontal = sn.x !== 0;
    const targetHorizontal = tn.x !== 0;

    if (sourceHorizontal && targetHorizontal && sn.x === -tn.x) {
      // Opposite horizontal normals: LR (dir = +1) or RL (dir = -1).
      const dir = sn.x;
      const forwardSpan = (target.x - source.x) * dir;
      const separateTurns = laneCount > 1 && forwardSpan <= stubLength * 2;
      const midpointX = source.x / 2 + target.x / 2;
      const laneY =
        forwardSpan >= stubLength * 2 && !separateTurns
          ? source.y / 2 + target.y / 2 + laneShift
          : top - 32 - laneIndex * laneSpacing;
      const middle = freezePoint(midpointX, laneY);
      const turn = separateTurns ? stubLength * (laneIndex + 1) : stubLength;
      const points: EdgeRoutePoint[] = [
        source,
        freezePoint(source.x + dir * turn, source.y),
        freezePoint(source.x + dir * turn, laneY),
        freezePoint(target.x - dir * turn, laneY),
        freezePoint(target.x - dir * turn, target.y),
        target,
      ];
      return {
        segments: polylineToSegments(simplifyOrthogonalPolyline(points), source, target),
        preferredLabelPoint: middle,
      };
    }

    if (!sourceHorizontal && !targetHorizontal && sn.y === -tn.y) {
      // Opposite vertical normals: TB (dir = +1) or BT (dir = -1).
      const dir = sn.y;
      const forwardSpan = (target.y - source.y) * dir;
      const separateTurns = laneCount > 1 && forwardSpan <= stubLength * 2;
      const midpointY = source.y / 2 + target.y / 2;
      if (laneCount === 1 && forwardSpan >= stubLength * 2 && source.x !== target.x) {
        const points: EdgeRoutePoint[] = [
          source,
          freezePoint(source.x, midpointY),
          freezePoint(target.x, midpointY),
          target,
        ];
        return {
          segments: polylineToSegments(simplifyOrthogonalPolyline(points), source, target),
          preferredLabelPoint: freezePoint(source.x / 2 + target.x / 2, midpointY),
        };
      }
      const laneX =
        forwardSpan >= stubLength * 2 && !separateTurns
          ? source.x / 2 + target.x / 2 + laneShift
          : left - 32 - laneIndex * laneSpacing;
      const middle = freezePoint(laneX, midpointY);
      const turn = separateTurns ? stubLength * (laneIndex + 1) : stubLength;
      const points: EdgeRoutePoint[] = [
        source,
        freezePoint(source.x, source.y + dir * turn),
        freezePoint(laneX, source.y + dir * turn),
        freezePoint(laneX, target.y - dir * turn),
        freezePoint(target.x, target.y - dir * turn),
        target,
      ];
      return {
        segments: polylineToSegments(simplifyOrthogonalPolyline(points), source, target),
        preferredLabelPoint: middle,
      };
    }

    if (sn.x === tn.x && sn.y === tn.y) {
      // Same-side U-turn along shared outward normal; aligned ports detour on the cross axis to prevent 180-degree folds.
      if (sourceHorizontal) {
        const dir = sn.x;
        if (source.y === target.y) {
          const detourY = Math.min(top, source.y) - 32 - laneIndex * laneSpacing;
          const sStubX = source.x + dir * (stubLength + laneIndex * laneSpacing);
          const tStubX = target.x + dir * (stubLength + laneIndex * laneSpacing);
          const points: EdgeRoutePoint[] = [
            source,
            freezePoint(sStubX, source.y),
            freezePoint(sStubX, detourY),
            freezePoint(tStubX, detourY),
            freezePoint(tStubX, target.y),
            target,
          ];
          return {
            segments: polylineToSegments(simplifyOrthogonalPolyline(points), source, target),
            preferredLabelPoint: freezePoint(sStubX / 2 + tStubX / 2, detourY),
          };
        }
        const laneX =
          dir > 0
            ? Math.max(source.x, target.x) + stubLength + laneIndex * laneSpacing
            : Math.min(source.x, target.x) - stubLength - laneIndex * laneSpacing;
        const points: EdgeRoutePoint[] = [source, freezePoint(laneX, source.y), freezePoint(laneX, target.y), target];
        return {
          segments: polylineToSegments(simplifyOrthogonalPolyline(points), source, target),
          preferredLabelPoint: freezePoint(laneX, source.y / 2 + target.y / 2),
        };
      }
      const dir = sn.y;
      if (source.x === target.x) {
        const detourX = Math.min(left, source.x) - 32 - laneIndex * laneSpacing;
        const sStubY = source.y + dir * (stubLength + laneIndex * laneSpacing);
        const tStubY = target.y + dir * (stubLength + laneIndex * laneSpacing);
        const points: EdgeRoutePoint[] = [
          source,
          freezePoint(source.x, sStubY),
          freezePoint(detourX, sStubY),
          freezePoint(detourX, tStubY),
          freezePoint(target.x, tStubY),
          target,
        ];
        return {
          segments: polylineToSegments(simplifyOrthogonalPolyline(points), source, target),
          preferredLabelPoint: freezePoint(detourX, sStubY / 2 + tStubY / 2),
        };
      }
      const laneY =
        dir > 0
          ? Math.max(source.y, target.y) + stubLength + laneIndex * laneSpacing
          : Math.min(source.y, target.y) - stubLength - laneIndex * laneSpacing;
      const points: EdgeRoutePoint[] = [source, freezePoint(source.x, laneY), freezePoint(target.x, laneY), target];
      return {
        segments: polylineToSegments(simplifyOrthogonalPolyline(points), source, target),
        preferredLabelPoint: freezePoint(source.x / 2 + target.x / 2, laneY),
      };
    }

    // Perpendicular sides (one horizontal normal, one vertical normal).
    const turn = stubLength + laneIndex * laneSpacing;
    let sStub = freezePoint(source.x + sn.x * turn, source.y + sn.y * turn);
    let tStub = freezePoint(target.x + tn.x * turn, target.y + tn.y * turn);
    const cleanL =
      laneCount === 1 &&
      (tStub.x - sStub.x) * sn.x + (tStub.y - sStub.y) * sn.y >= 0 &&
      (sStub.x - tStub.x) * tn.x + (sStub.y - tStub.y) * tn.y >= 0;
    if (cleanL) {
      const corner = sourceHorizontal ? freezePoint(target.x, source.y) : freezePoint(source.x, target.y);
      return {
        segments: polylineToSegments(simplifyOrthogonalPolyline([source, corner, target]), source, target),
        preferredLabelPoint: corner,
      };
    }
    if (sourceHorizontal ? sStub.x === target.x : sStub.y === target.y) {
      sStub = freezePoint(sStub.x + sn.x * (stubLength / 2), sStub.y + sn.y * (stubLength / 2));
    }
    if (sourceHorizontal ? tStub.y === source.y : tStub.x === source.x) {
      tStub = freezePoint(tStub.x + tn.x * (stubLength / 2), tStub.y + tn.y * (stubLength / 2));
    }
    const corner = sourceHorizontal ? freezePoint(sStub.x, tStub.y) : freezePoint(tStub.x, sStub.y);
    return {
      segments: polylineToSegments(simplifyOrthogonalPolyline([source, sStub, corner, tStub, target]), source, target),
      preferredLabelPoint: corner,
    };
  }

  const startStub = freezePoint(source.x + sn.x * stubLength, source.y + sn.y * stubLength);
  const endStub = freezePoint(target.x + tn.x * stubLength, target.y + tn.y * stubLength);

  const points: EdgeRoutePoint[] = [source, startStub];
  const anchors: EdgeRoutePoint[] = [...waypoints, endStub];
  let prev = startStub;
  let preferHorizontal = sn.x !== 0;

  for (let index = 0; index < anchors.length; index += 1) {
    const next = anchors[index]!;
    if (prev.x !== next.x && prev.y !== next.y) {
      if (preferHorizontal) {
        // Horizontal first, then vertical into `next` -> next leg starts horizontally.
        points.push(freezePoint(next.x, prev.y));
      } else {
        // Vertical first, then horizontal into `next` -> next leg starts vertically.
        points.push(freezePoint(prev.x, next.y));
      }
    } else if (prev.x === next.x && prev.y !== next.y) {
      // Pure vertical arrival -> prefer horizontal next.
      preferHorizontal = true;
    } else if (prev.y === next.y && prev.x !== next.x) {
      // Pure horizontal arrival -> prefer vertical next.
      preferHorizontal = false;
    }
    points.push(next);
    prev = next;
  }

  points.push(target);
  const simplified = simplifyOrthogonalPolyline(points);
  return { segments: polylineToSegments(simplified, source, target) };
}

function routeBezier(input: NormalizedInput): { segments: EdgeRouteSegment[]; preferredLabelPoint?: EdgeRoutePoint } {
  const { source, target, waypoints, sourceNormal, targetNormal, stubLength, laneIndex, laneCount, laneSpacing } =
    input;
  const top = Math.min(input.sourceBounds?.y ?? source.y, input.targetBounds?.y ?? target.y);
  const left = Math.min(input.sourceBounds?.x ?? source.x, input.targetBounds?.x ?? target.x);

  if (waypoints.length === 0 && isCardinalNormal(sourceNormal) && isCardinalNormal(targetNormal)) {
    const sn = cardinalNormal(sourceNormal);
    const tn = cardinalNormal(targetNormal);
    const sourceHorizontal = sn.x !== 0;
    const targetHorizontal = tn.x !== 0;
    const laneShift = (laneIndex - (laneCount - 1) / 2) * laneSpacing;

    if (sourceHorizontal && targetHorizontal && sn.x === -tn.x) {
      // Opposite horizontal normals: LR (dir = +1) or RL (dir = -1).
      const dir = sn.x;
      const forwardSpan = (target.x - source.x) * dir;
      const midpointX = source.x / 2 + target.x / 2;
      const laneY =
        forwardSpan >= stubLength * 2 ? source.y / 2 + target.y / 2 + laneShift : top - 32 - laneIndex * laneSpacing;
      const middle = freezePoint(midpointX, laneY);
      const bend = Math.max(stubLength, Math.abs(target.x / 2 - source.x / 2));
      return {
        segments: [
          cubicSegment(
            source,
            freezePoint(source.x + dir * bend, source.y),
            freezePoint(middle.x - (dir * bend) / 2, middle.y),
            middle,
          ),
          cubicSegment(
            middle,
            freezePoint(middle.x + (dir * bend) / 2, middle.y),
            freezePoint(target.x - dir * bend, target.y),
            target,
          ),
        ],
        preferredLabelPoint: middle,
      };
    }

    if (!sourceHorizontal && !targetHorizontal && sn.y === -tn.y) {
      // Opposite vertical normals: TB (dir = +1) or BT (dir = -1).
      const dir = sn.y;
      const forwardSpan = (target.y - source.y) * dir;
      const midpointY = source.y / 2 + target.y / 2;
      const laneX =
        forwardSpan >= stubLength * 2 ? source.x / 2 + target.x / 2 + laneShift : left - 32 - laneIndex * laneSpacing;
      const middle = freezePoint(laneX, midpointY);
      const bend = Math.max(stubLength, Math.abs(target.y / 2 - source.y / 2));
      return {
        segments: [
          cubicSegment(
            source,
            freezePoint(source.x, source.y + dir * bend),
            freezePoint(middle.x, middle.y - (dir * bend) / 2),
            middle,
          ),
          cubicSegment(
            middle,
            freezePoint(middle.x, middle.y + (dir * bend) / 2),
            freezePoint(target.x, target.y - dir * bend),
            target,
          ),
        ],
        preferredLabelPoint: middle,
      };
    }

    if (sn.x === tn.x && sn.y === tn.y) {
      // Same-side smooth U-turn; aligned ports detour on the cross axis to prevent flat collapse.
      if (sourceHorizontal) {
        const dir = sn.x;
        if (source.y === target.y) {
          const detourY = Math.min(top, source.y) - 32 - laneIndex * laneSpacing;
          const midX =
            source.x === target.x
              ? source.x + dir * (stubLength + laneIndex * laneSpacing)
              : source.x / 2 + target.x / 2;
          const middle = freezePoint(midX, detourY);
          const travel = source.x === target.x ? dir : source.x < target.x ? 1 : -1;
          const bend = Math.max(stubLength, Math.abs(target.x / 2 - source.x / 2));
          return {
            segments: [
              cubicSegment(
                source,
                freezePoint(source.x + dir * bend, source.y),
                freezePoint(middle.x - (travel * bend) / 2, middle.y),
                middle,
              ),
              cubicSegment(
                middle,
                freezePoint(middle.x + (travel * bend) / 2, middle.y),
                freezePoint(target.x + dir * bend, target.y),
                target,
              ),
            ],
            preferredLabelPoint: middle,
          };
        }
        const laneX =
          dir > 0
            ? Math.max(source.x, target.x) + stubLength + laneIndex * laneSpacing
            : Math.min(source.x, target.x) - stubLength - laneIndex * laneSpacing;
        const controlX = laneX + dir * stubLength;
        const curve = cubicSegment(source, freezePoint(controlX, source.y), freezePoint(controlX, target.y), target);
        return {
          segments: [curve],
          preferredLabelPoint: cubicPoint(curve, 0.5),
        };
      }
      const dir = sn.y;
      if (source.x === target.x) {
        const detourX = Math.min(left, source.x) - 32 - laneIndex * laneSpacing;
        const midY =
          source.y === target.y ? source.y + dir * (stubLength + laneIndex * laneSpacing) : source.y / 2 + target.y / 2;
        const middle = freezePoint(detourX, midY);
        const travel = source.y === target.y ? dir : source.y < target.y ? 1 : -1;
        const bend = Math.max(stubLength, Math.abs(target.y / 2 - source.y / 2));
        return {
          segments: [
            cubicSegment(
              source,
              freezePoint(source.x, source.y + dir * bend),
              freezePoint(middle.x, middle.y - (travel * bend) / 2),
              middle,
            ),
            cubicSegment(
              middle,
              freezePoint(middle.x, middle.y + (travel * bend) / 2),
              freezePoint(target.x, target.y + dir * bend),
              target,
            ),
          ],
          preferredLabelPoint: middle,
        };
      }
      const laneY =
        dir > 0
          ? Math.max(source.y, target.y) + stubLength + laneIndex * laneSpacing
          : Math.min(source.y, target.y) - stubLength - laneIndex * laneSpacing;
      const controlY = laneY + dir * stubLength;
      const curve = cubicSegment(source, freezePoint(source.x, controlY), freezePoint(target.x, controlY), target);
      return {
        segments: [curve],
        preferredLabelPoint: cubicPoint(curve, 0.5),
      };
    }

    // Perpendicular sides (one horizontal normal, one vertical normal).
    const bend =
      Math.max(stubLength, Math.hypot(target.x / 2 - source.x / 2, target.y / 2 - source.y / 2) * 0.8) +
      laneIndex * laneSpacing;
    const curve = cubicSegment(
      source,
      freezePoint(source.x + sn.x * bend, source.y + sn.y * bend),
      freezePoint(target.x + tn.x * bend, target.y + tn.y * bend),
      target,
    );
    return {
      segments: [curve],
      preferredLabelPoint: cubicPoint(curve, 0.5),
    };
  }

  if (waypoints.length === 0) {
    const bend = Math.max(stubLength * 1.5, scaledSegmentDistance(source, target, 0.4));
    const laneShift = (laneIndex - (laneCount - 1) / 2) * laneSpacing;
    const direction = normalizeSegmentDirection(source, target);
    const perpX = direction ? -direction.y : 0;
    const perpY = direction ? direction.x : -1;
    const c1 = freezePoint(
      source.x + sourceNormal.x * bend + perpX * laneShift,
      source.y + sourceNormal.y * bend + perpY * laneShift,
    );
    const c2 = freezePoint(
      target.x + targetNormal.x * bend + perpX * laneShift,
      target.y + targetNormal.y * bend + perpY * laneShift,
    );
    return {
      segments: [cubicSegment(source, c1, c2, target)],
    };
  }

  // Piecewise C1-continuous cubic spline passing through every waypoint while honoring exit normals.
  const pts: EdgeRoutePoint[] = [source];
  for (const pt of [...waypoints, target]) {
    if (!pointsEqual(pts[pts.length - 1]!, pt)) pts.push(pt);
  }
  if (pts.length < 2) pts.push(target);
  const segments: EdgeRouteCubicSegment[] = [];

  for (let index = 0; index < pts.length - 1; index += 1) {
    const p0 = pts[index]!;
    const p1 = pts[index + 1]!;
    const handleLength = Math.max(stubLength * 0.5, scaledSegmentDistance(p0, p1, 0.35));

    let c1: EdgeRoutePoint;
    if (index === 0) {
      c1 = freezePoint(p0.x + sourceNormal.x * handleLength, p0.y + sourceNormal.y * handleLength);
    } else {
      const prev = pts[index - 1]!;
      const tangent = normalizeSegmentDirection(prev, p1);
      if (tangent !== null) {
        c1 = freezePoint(p0.x + tangent.x * handleLength, p0.y + tangent.y * handleLength);
      } else {
        c1 = midpoint(p0, p1);
      }
    }

    let c2: EdgeRoutePoint;
    if (index === pts.length - 2) {
      c2 = freezePoint(p1.x + targetNormal.x * handleLength, p1.y + targetNormal.y * handleLength);
    } else {
      const next = pts[index + 2]!;
      const tangent = normalizeSegmentDirection(p0, next);
      if (tangent !== null) {
        c2 = freezePoint(p1.x - tangent.x * handleLength, p1.y - tangent.y * handleLength);
      } else {
        c2 = midpoint(p0, p1);
      }
    }

    segments.push(cubicSegment(p0, c1, c2, p1));
  }

  return { segments };
}

function createObstacleScanSource(
  obstacles: readonly CapturedObstacle[],
  excludedObstacleIds: readonly string[] | undefined,
  extraObstacles?: readonly EdgeRouteBounds[],
): ObstacleScanSource {
  if (!excludedObstacleIds || excludedObstacleIds.length === 0) {
    return { obstacles, extraObstacles };
  }
  if (excludedObstacleIds.length === 1) {
    return { obstacles, excludedId1: excludedObstacleIds[0], extraObstacles };
  }
  if (excludedObstacleIds.length === 2) {
    return {
      obstacles,
      excludedId1: excludedObstacleIds[0],
      excludedId2: excludedObstacleIds[1],
      extraObstacles,
    };
  }
  return {
    obstacles,
    excludedIdSet: new Set(excludedObstacleIds),
    extraObstacles,
  };
}

function routeOrthogonalAvoid(
  input: NormalizedInput,
  dependencyRecorder: AvoidDependencyRecorder | undefined,
): {
  segments: EdgeRouteSegment[];
  preferredLabelPoint?: EdgeRoutePoint;
} {
  const {
    source,
    target,
    waypoints,
    sourceNormal,
    targetNormal,
    stubLength,
    obstacles,
    excludedObstacleIds,
    obstaclePadding,
    laneIndex,
    laneCount,
    laneSpacing,
  } = input;

  const sn = cardinalNormal(sourceNormal);
  const tn = cardinalNormal(targetNormal);

  // Include source/target bounds as obstacles too when provided so routes wrap cleanly around endpoint nodes.
  const extraObstacles: EdgeRouteBounds[] = [];
  if (input.sourceBounds) extraObstacles.push(input.sourceBounds);
  if (input.targetBounds) extraObstacles.push(input.targetBounds);
  const obstacleSource = createObstacleScanSource(
    obstacles,
    excludedObstacleIds,
    extraObstacles.length > 0 ? extraObstacles : undefined,
  );

  const axisGap = sn.x !== 0 ? Math.abs(target.x - source.x) : Math.abs(target.y - source.y);
  const maxExtraStub =
    laneCount > 1 && axisGap > stubLength * 2
      ? Math.min(laneSpacing / 2, (axisGap - stubLength * 2) / (2 * Math.max(1, laneCount - 1)))
      : 0;
  let stub = laneCount > 1 ? stubLength + laneIndex * Math.min(maxExtraStub, Math.max(stubLength, 8)) : stubLength;
  let startStub = freezePoint(source.x + sn.x * stub, source.y + sn.y * stub);
  let endStub = freezePoint(target.x + tn.x * stub, target.y + tn.y * stub);

  if (waypoints.length === 0 && pointsEqual(source, target)) {
    return { segments: [lineSegment(source, target)] };
  }

  let startAnchor = startStub;
  let endAnchor = endStub;
  const laneShift = (laneIndex - (laneCount - 1) / 2) * laneSpacing;
  if (waypoints.length === 0 && laneCount > 1) {
    const stubsCoincide = pointsEqual(startStub, endStub);
    const opposingNormals = sn.x === -tn.x && sn.y === -tn.y;
    const perpendicularNormals = (sn.x !== 0) !== (tn.x !== 0);
    if (stubsCoincide && opposingNormals && laneShift !== 0) {
      stub /= 2;
      startStub = freezePoint(source.x + sn.x * stub, source.y + sn.y * stub);
      endStub = freezePoint(target.x + tn.x * stub, target.y + tn.y * stub);
      startAnchor = startStub;
      endAnchor = endStub;
    } else if (stubsCoincide && perpendicularNormals && laneSpacing > 0) {
      stub = stubLength + laneIndex * (laneSpacing / 2);
      startStub = freezePoint(source.x + sn.x * stub, source.y + sn.y * stub);
      endStub = freezePoint(target.x + tn.x * stub, target.y + tn.y * stub);
      startAnchor = startStub;
      endAnchor = endStub;
    }

    if (laneShift !== 0 && !pointsEqual(startStub, endStub) && !(stubsCoincide && perpendicularNormals)) {
      const startLane =
        sn.x !== 0
          ? freezePoint(startStub.x, startStub.y + laneShift)
          : freezePoint(startStub.x + laneShift, startStub.y);
      dependencyRecorder?.segmentChecks.push({ from: startStub, to: startLane });
      if (!isOrthogonalSegmentObstructed(startStub, startLane, obstacleSource)) {
        startAnchor = startLane;
      }
      const endLane =
        tn.x !== 0 ? freezePoint(endStub.x, endStub.y + laneShift) : freezePoint(endStub.x + laneShift, endStub.y);
      dependencyRecorder?.segmentChecks.push({ from: endLane, to: endStub });
      if (!isOrthogonalSegmentObstructed(endLane, endStub, obstacleSource)) {
        endAnchor = endLane;
      }
    }
  }

  const innerPolyline = routeOrthogonalAvoidPolyline(
    startStub,
    startAnchor,
    endAnchor,
    endStub,
    waypoints,
    obstacleSource,
    obstaclePadding,
    sn,
    tn,
    dependencyRecorder,
  );
  const polyline = simplifyOrthogonalPolyline([source, ...innerPolyline, target]);
  return { segments: polylineToSegments(polyline, source, target) };
}

function polylineLength(points: readonly EdgeRoutePoint[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    const prev = points[index - 1]!;
    const curr = points[index]!;
    total += Math.abs(curr.x - prev.x) + Math.abs(curr.y - prev.y);
  }
  return total;
}

function countObstacleHits(
  points: readonly EdgeRoutePoint[],
  obstacleSource: ObstacleScanSource,
  dependencyRecorder: AvoidDependencyRecorder | undefined,
): number {
  if (dependencyRecorder) {
    for (let index = 1; index < points.length; index += 1) {
      dependencyRecorder.segmentChecks.push({ from: points[index - 1]!, to: points[index]! });
    }
  }
  if (obstacleSource.obstacles.length === 0 && !obstacleSource.extraObstacles?.length) return 0;
  let hits = 0;
  for (let index = 1; index < points.length; index += 1) {
    if (isOrthogonalSegmentObstructed(points[index - 1]!, points[index]!, obstacleSource)) {
      hits += 1;
    }
  }
  return hits;
}

function routeSelfLoopWithoutWaypoints(
  input: NormalizedInput,
  dependencyRecorder: AvoidDependencyRecorder | undefined,
): {
  segments: EdgeRouteSegment[];
  preferredLabelPoint?: EdgeRoutePoint;
} {
  const { source, target, sourceNormal, targetNormal, stubLength, laneIndex, laneSpacing, strategy } = input;
  const bounds: EdgeRouteBounds = input.sourceBounds ??
    input.targetBounds ?? {
      x: Math.min(source.x, target.x) - 20,
      y: Math.min(source.y, target.y) - 20,
      width: Math.max(40, Math.abs(target.x - source.x) + 40),
      height: Math.max(40, Math.abs(target.y - source.y) + 40),
    };

  const exitDist = Math.max(stubLength, 24) + laneIndex * laneSpacing;
  const loopClearance = Math.max(stubLength, 28) + laneIndex * laneSpacing;
  const boundsRight = bounds.x + bounds.width;
  const boundsBottom = bounds.y + bounds.height;
  const sn = cardinalNormal(sourceNormal);
  const tn = cardinalNormal(targetNormal);

  const oppositeHorizontal = sn.x !== 0 && tn.x !== 0 && sn.x * tn.x < 0;
  const oppositeVertical = sn.y !== 0 && tn.y !== 0 && sn.y * tn.y < 0;
  const sameSideHorizontal = sn.x !== 0 && tn.x === sn.x;
  const sameSideVertical = sn.y !== 0 && tn.y === sn.y;
  const adjacentNormals = (sn.x !== 0) !== (tn.x !== 0);

  if (strategy === 'orthogonal-avoid') {
    const baseMinX = Math.min(bounds.x, source.x, target.x);
    const baseMinY = Math.min(bounds.y, source.y, target.y);
    const baseMaxX = Math.max(boundsRight, source.x, target.x);
    const baseMaxY = Math.max(boundsBottom, source.y, target.y);
    const baseWidth = baseMaxX - baseMinX;
    const baseHeight = baseMaxY - baseMinY;
    const basePad = input.obstaclePadding === 0 || baseWidth === 0 || baseHeight === 0 ? 12 : 0;
    const lanePad = laneIndex * laneSpacing + basePad;
    const selfLoopObstacle: EdgeRouteBounds = {
      x: baseMinX - lanePad,
      y: baseMinY - lanePad,
      width: baseWidth + lanePad * 2,
      height: baseHeight + lanePad * 2,
    };
    const baseObstacleSource = createObstacleScanSource(input.obstacles, input.excludedObstacleIds);
    const allObstacleSource = createObstacleScanSource(input.obstacles, input.excludedObstacleIds, [selfLoopObstacle]);
    const avoidExitDist = Math.max(exitDist, lanePad + input.obstaclePadding + 4);
    const avoidLoopClearance = Math.max(loopClearance, lanePad + input.obstaclePadding + 4);

    const p1 =
      sn.x !== 0
        ? freezePoint(sn.x > 0 ? baseMaxX + avoidExitDist : baseMinX - avoidExitDist, source.y)
        : freezePoint(source.x, sn.y > 0 ? baseMaxY + avoidExitDist : baseMinY - avoidExitDist);

    const sameSideCollinear =
      (sameSideHorizontal && source.y === target.y) || (sameSideVertical && source.x === target.x);

    if (sameSideCollinear) {
      // Approach target from an orthogonal side so identical/collinear same-side self-loops never collapse or backtrack.
      const candidates: readonly { readonly p4: EdgeRoutePoint; readonly entryNormal: EdgeRouteNormal }[] =
        sameSideHorizontal
          ? [
              {
                p4: freezePoint(target.x, baseMinY - avoidLoopClearance),
                entryNormal: Object.freeze({ x: 0, y: -1 }),
              },
              {
                p4: freezePoint(target.x, baseMaxY + avoidLoopClearance),
                entryNormal: Object.freeze({ x: 0, y: 1 }),
              },
            ]
          : [
              {
                p4: freezePoint(baseMaxX + avoidLoopClearance, target.y),
                entryNormal: Object.freeze({ x: 1, y: 0 }),
              },
              {
                p4: freezePoint(baseMinX - avoidLoopClearance, target.y),
                entryNormal: Object.freeze({ x: -1, y: 0 }),
              },
            ];

      let bestPolyline: readonly EdgeRoutePoint[] | undefined;
      let bestHits = Number.POSITIVE_INFINITY;
      let bestLength = Number.POSITIVE_INFINITY;
      for (const candidate of candidates) {
        const polyline = routeOrthogonalAvoidPolyline(
          source,
          p1,
          candidate.p4,
          target,
          [],
          allObstacleSource,
          input.obstaclePadding,
          sn,
          candidate.entryNormal,
          dependencyRecorder,
        );
        const hits = countObstacleHits(polyline, baseObstacleSource, dependencyRecorder);
        const length = polylineLength(polyline);
        if (hits < bestHits || (hits === bestHits && length < bestLength)) {
          bestHits = hits;
          bestLength = length;
          bestPolyline = polyline;
        }
      }
      return {
        segments: polylineToSegments(bestPolyline!, source, target),
      };
    }

    const p4 =
      tn.x !== 0
        ? freezePoint(tn.x > 0 ? baseMaxX + avoidExitDist : baseMinX - avoidExitDist, target.y)
        : freezePoint(target.x, tn.y > 0 ? baseMaxY + avoidExitDist : baseMinY - avoidExitDist);

    const polyline = routeOrthogonalAvoidPolyline(
      source,
      p1,
      p4,
      target,
      [],
      allObstacleSource,
      input.obstaclePadding,
      sn,
      tn,
      dependencyRecorder,
    );
    return {
      segments: polylineToSegments(polyline, source, target),
    };
  }

  let orthogonalPoints: readonly EdgeRoutePoint[];
  let apex: EdgeRoutePoint;
  let bezierTangentFrom: EdgeRoutePoint;
  let bezierTangentTo: EdgeRoutePoint;
  let bezierTargetNormal: EdgeRouteNormal = targetNormal;

  if (oppositeHorizontal) {
    const topY = Math.min(bounds.y, source.y, target.y) - loopClearance;
    const x1 = sn.x > 0 ? Math.max(source.x, boundsRight) + exitDist : Math.min(source.x, bounds.x) - exitDist;
    const x4 = tn.x > 0 ? Math.max(target.x, boundsRight) + exitDist : Math.min(target.x, bounds.x) - exitDist;
    const p1 = freezePoint(x1, source.y);
    const p2 = freezePoint(x1, topY);
    const p3 = freezePoint(x4, topY);
    const p4 = freezePoint(x4, target.y);
    orthogonalPoints = [source, p1, p2, p3, p4, target];
    apex = freezePoint(x1 / 2 + x4 / 2, topY);
    bezierTangentFrom = p2;
    bezierTangentTo = p3;
  } else if (oppositeVertical) {
    const rightX = Math.max(boundsRight, source.x, target.x) + loopClearance;
    const y1 = sn.y > 0 ? Math.max(source.y, boundsBottom) + exitDist : Math.min(source.y, bounds.y) - exitDist;
    const y4 = tn.y > 0 ? Math.max(target.y, boundsBottom) + exitDist : Math.min(target.y, bounds.y) - exitDist;
    const p1 = freezePoint(source.x, y1);
    const p2 = freezePoint(rightX, y1);
    const p3 = freezePoint(rightX, y4);
    const p4 = freezePoint(target.x, y4);
    orthogonalPoints = [source, p1, p2, p3, p4, target];
    apex = freezePoint(rightX, y1 / 2 + y4 / 2);
    bezierTangentFrom = p2;
    bezierTangentTo = p3;
  } else if (adjacentNormals) {
    if (sn.x !== 0) {
      const x1 =
        sn.x > 0
          ? Math.max(source.x, target.x, boundsRight) + exitDist
          : Math.min(source.x, target.x, bounds.x) - exitDist;
      const y4 =
        tn.y > 0
          ? Math.max(source.y, target.y, boundsBottom) + exitDist
          : Math.min(source.y, target.y, bounds.y) - exitDist;
      const p1 = freezePoint(x1, source.y);
      const corner = freezePoint(x1, y4);
      const p4 = freezePoint(target.x, y4);
      orthogonalPoints = [source, p1, corner, p4, target];
      apex = corner;
      bezierTangentFrom = p1;
      bezierTangentTo = p4;
    } else {
      const y1 =
        sn.y > 0
          ? Math.max(source.y, target.y, boundsBottom) + exitDist
          : Math.min(source.y, target.y, bounds.y) - exitDist;
      const x4 =
        tn.x > 0
          ? Math.max(source.x, target.x, boundsRight) + exitDist
          : Math.min(source.x, target.x, bounds.x) - exitDist;
      const p1 = freezePoint(source.x, y1);
      const corner = freezePoint(x4, y1);
      const p4 = freezePoint(x4, target.y);
      orthogonalPoints = [source, p1, corner, p4, target];
      apex = corner;
      bezierTangentFrom = p1;
      bezierTangentTo = p4;
    }
  } else if (sameSideHorizontal) {
    const xOut =
      sn.x > 0
        ? Math.max(source.x, target.x, boundsRight) + exitDist
        : Math.min(source.x, target.x, bounds.x) - exitDist;
    if (source.y !== target.y) {
      const p1 = freezePoint(xOut, source.y);
      const p4 = freezePoint(xOut, target.y);
      orthogonalPoints = [source, p1, p4, target];
      apex = freezePoint(xOut, source.y / 2 + target.y / 2);
      bezierTangentFrom = p1;
      bezierTangentTo = p4;
    } else {
      const topY = Math.min(bounds.y, source.y) - loopClearance;
      const p1 = freezePoint(xOut, source.y);
      const p2 = freezePoint(xOut, topY);
      const p3 = freezePoint(target.x, topY);
      orthogonalPoints = [source, p1, p2, p3, target];
      apex = midpoint(p2, p3);
      bezierTangentFrom = p2;
      bezierTangentTo = p3;
      bezierTargetNormal = Object.freeze({ x: 0, y: -1 });
    }
  } else {
    // Same-side vertical normals
    const yOut =
      sn.y > 0
        ? Math.max(source.y, target.y, boundsBottom) + exitDist
        : Math.min(source.y, target.y, bounds.y) - exitDist;
    if (source.x !== target.x) {
      const p1 = freezePoint(source.x, yOut);
      const p4 = freezePoint(target.x, yOut);
      orthogonalPoints = [source, p1, p4, target];
      apex = freezePoint(source.x / 2 + target.x / 2, yOut);
      bezierTangentFrom = p1;
      bezierTangentTo = p4;
    } else {
      const rightX = Math.max(boundsRight, source.x) + loopClearance;
      const p1 = freezePoint(source.x, yOut);
      const p2 = freezePoint(rightX, yOut);
      const p3 = freezePoint(rightX, target.y);
      orthogonalPoints = [source, p1, p2, p3, target];
      apex = midpoint(p2, p3);
      bezierTangentFrom = p2;
      bezierTangentTo = p3;
      bezierTargetNormal = Object.freeze({ x: 1, y: 0 });
    }
  }

  if (strategy === 'bezier') {
    const span = Math.max(exitDist, scaledSegmentDistance(bezierTangentFrom, bezierTangentTo, 0.35));
    const tangent = normalizeSegmentDirection(bezierTangentFrom, bezierTangentTo);
    const tx = tangent ? tangent.x : -1;
    const ty = tangent ? tangent.y : 0;
    const outDist = Math.max(exitDist * 1.4, 36);
    const c1a = freezePoint(source.x + sourceNormal.x * outDist, source.y + sourceNormal.y * outDist);
    const c2a = freezePoint(apex.x - tx * span, apex.y - ty * span);
    const c1b = freezePoint(apex.x + tx * span, apex.y + ty * span);
    const c2b = freezePoint(target.x + bezierTargetNormal.x * outDist, target.y + bezierTargetNormal.y * outDist);
    return {
      segments: [cubicSegment(source, c1a, c2a, apex), cubicSegment(apex, c1b, c2b, target)],
      preferredLabelPoint: apex,
    };
  }

  // 'orthogonal' or 'straight' self-loop
  const simplified = simplifyOrthogonalPolyline(orthogonalPoints);
  return {
    segments: polylineToSegments(simplified, source, target),
    ...(oppositeHorizontal || oppositeVertical ? { preferredLabelPoint: apex } : {}),
  };
}

function scaledSegmentDistance(from: EdgeRoutePoint, to: EdgeRoutePoint, factor: number): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Number.isFinite(dx) && Number.isFinite(dy)) {
    const distance = Math.hypot(dx, dy);
    if (Number.isFinite(distance)) return distance * factor;
  }
  return Math.hypot(to.x / 4 - from.x / 4, to.y / 4 - from.y / 4) * (factor * 4);
}

function validateFiniteResult(
  segments: readonly EdgeRouteSegment[],
  arrow: EdgeRouteResult['arrow'],
  sourceHandle: EdgeRoutePoint,
  targetHandle: EdgeRoutePoint,
  labelPoint: EdgeRoutePoint,
  bounds: EdgeRouteBounds,
): void {
  const segmentPointsFinite = segments.every((segment) =>
    segment.kind === 'line'
      ? isPointFinite(segment.start) && isPointFinite(segment.end)
      : isPointFinite(segment.start) &&
        isPointFinite(segment.control1) &&
        isPointFinite(segment.control2) &&
        isPointFinite(segment.end),
  );
  const allFinite =
    segmentPointsFinite &&
    isPointFinite(arrow.tip) &&
    isPointFinite(arrow.left) &&
    isPointFinite(arrow.right) &&
    isPointFinite(sourceHandle) &&
    isPointFinite(targetHandle) &&
    isPointFinite(labelPoint) &&
    Number.isFinite(bounds.x) &&
    Number.isFinite(bounds.y) &&
    Number.isFinite(bounds.width) &&
    Number.isFinite(bounds.height);
  if (!allFinite) {
    throw new EdgeRoutingError('NON_FINITE_ROUTE', 'Computed edge route contains non-finite coordinates.');
  }
}
