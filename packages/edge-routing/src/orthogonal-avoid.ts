import type { EdgeRouteBounds, EdgeRouteNormal, EdgeRoutePoint } from './contracts';
import { freezePoint, pointsEqual } from './geometry';

interface Rect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

const MAX_ACTIVE_OBSTACLES = 36;
const INTERIOR_EPS = 1e-6;

export interface CapturedObstacle {
  readonly id?: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ObstacleScanSource {
  readonly obstacles: readonly CapturedObstacle[];
  readonly excludedId1?: string;
  readonly excludedId2?: string;
  readonly excludedIdSet?: ReadonlySet<string>;
  readonly extraObstacles?: readonly EdgeRouteBounds[];
}

export interface AvoidCandidateKey {
  readonly distance: number;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface AvoidLegDependency {
  readonly from: EdgeRoutePoint;
  readonly to: EdgeRoutePoint;
  readonly midX: number;
  readonly midY: number;
  readonly padding: number;
  readonly saturated: boolean;
  readonly threshold: AvoidCandidateKey | null;
  readonly selectedObstacleIds: ReadonlySet<string>;
}

export interface AvoidSegmentCheck {
  readonly from: EdgeRoutePoint;
  readonly to: EdgeRoutePoint;
}

export interface AvoidRouteDependency {
  readonly excludedObstacleIds: ReadonlySet<string>;
  readonly legs: readonly AvoidLegDependency[];
  readonly segmentChecks: readonly AvoidSegmentCheck[];
  readonly alwaysDirty: boolean;
}

export interface AvoidObstacleChange {
  readonly id: string;
  readonly before?: EdgeRouteBounds;
  readonly after?: EdgeRouteBounds;
}

export interface AvoidDependencyRecorder {
  readonly legs: AvoidLegDependency[];
  readonly segmentChecks: AvoidSegmentCheck[];
  alwaysDirty: boolean;
}

interface CardinalDir {
  readonly dx: -1 | 0 | 1;
  readonly dy: -1 | 0 | 1;
}

function cardinalDirFromSegment(
  from: EdgeRoutePoint,
  to: EdgeRoutePoint,
  fallbackX: number,
  fallbackY: number,
): CardinalDir {
  let dx = to.x - from.x;
  let dy = to.y - from.y;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    dx = to.x / 2 - from.x / 2;
    dy = to.y / 2 - from.y / 2;
  }
  if (dx !== 0 || dy !== 0) {
    if (Math.abs(dx) >= Math.abs(dy)) return { dx: dx > 0 ? 1 : -1, dy: 0 };
    return { dx: 0, dy: dy > 0 ? 1 : -1 };
  }
  if (Math.abs(fallbackX) >= Math.abs(fallbackY)) {
    return fallbackX === 0 ? { dx: 0, dy: 0 } : { dx: fallbackX > 0 ? 1 : -1, dy: 0 };
  }
  return fallbackY === 0 ? { dx: 0, dy: 0 } : { dx: 0, dy: fallbackY > 0 ? 1 : -1 };
}

function isReverseStep(stepDx: number, stepDy: number, dir: CardinalDir | null): boolean {
  if (!dir || (dir.dx === 0 && dir.dy === 0)) return false;
  return stepDx * dir.dx + stepDy * dir.dy < 0;
}

function isAlignedStep(stepDx: number, stepDy: number, dir: CardinalDir | null): boolean {
  if (!dir || (dir.dx === 0 && dir.dy === 0)) return false;
  return stepDx * dir.dx + stepDy * dir.dy > 0;
}

/**
 * Deterministic orthogonal obstacle-avoidance router over a Hanan visibility grid.
 * Routes leg-by-leg from `startStub` through optional `waypoints` to `endStub`,
 * avoiding obstacle interiors while minimizing Manhattan length + bend count.
 */
export function routeOrthogonalAvoidPolyline(
  source: EdgeRoutePoint,
  startStub: EdgeRoutePoint,
  endStub: EdgeRoutePoint,
  target: EdgeRoutePoint,
  waypoints: readonly EdgeRoutePoint[],
  obstacleSource: ObstacleScanSource,
  padding: number,
  sourceNormal: EdgeRouteNormal,
  targetNormal: EdgeRouteNormal,
  dependencyRecorder?: AvoidDependencyRecorder,
): readonly EdgeRoutePoint[] {
  const anchors: EdgeRoutePoint[] = [startStub, ...waypoints, endStub];
  const fullPath: EdgeRoutePoint[] = [source];
  const startDir = cardinalDirFromSegment(source, startStub, sourceNormal.x, sourceNormal.y);
  const endDir = cardinalDirFromSegment(endStub, target, -targetNormal.x, -targetNormal.y);

  for (let index = 0; index < anchors.length - 1; index += 1) {
    const from = anchors[index]!;
    const to = anchors[index + 1]!;
    const legStartDir = index === 0 ? startDir : null;
    const legEndDir = index === anchors.length - 2 ? endDir : null;

    const leg = routeSingleLeg(from, to, obstacleSource, padding, legStartDir, legEndDir, dependencyRecorder);
    for (const pt of leg) {
      if (fullPath.length === 0 || !pointsEqual(fullPath[fullPath.length - 1]!, pt)) {
        fullPath.push(pt);
      }
    }
  }

  if (!pointsEqual(fullPath[fullPath.length - 1]!, target)) {
    fullPath.push(target);
  }

  return simplifyOrthogonalPolyline(fullPath);
}

function routeSingleLeg(
  from: EdgeRoutePoint,
  to: EdgeRoutePoint,
  obstacleSource: ObstacleScanSource,
  padding: number,
  preferredStartDir: CardinalDir | null,
  preferredEndDir: CardinalDir | null,
  dependencyRecorder?: AvoidDependencyRecorder,
): readonly EdgeRoutePoint[] {
  if (pointsEqual(from, to)) return [from];

  const activeRects = selectActiveRects(from, to, obstacleSource, padding, dependencyRecorder);

  // Fast path: straight horizontal/vertical line unobstructed and not reversing into an endpoint stub.
  if ((from.x === to.x || from.y === to.y) && !segmentBlocked(from.x, from.y, to.x, to.y, activeRects)) {
    const stepDx = to.x > from.x ? 1 : to.x < from.x ? -1 : 0;
    const stepDy = to.y > from.y ? 1 : to.y < from.y ? -1 : 0;
    if (!isReverseStep(stepDx, stepDy, preferredStartDir) && !isReverseStep(stepDx, stepDy, preferredEndDir)) {
      return [from, to];
    }
  }

  const { xs, ys } = buildVisibilityGrid(from, to, activeRects, padding);
  const startIx = findIndex(xs, from.x);
  const startIy = findIndex(ys, from.y);
  const goalIx = findIndex(xs, to.x);
  const goalIy = findIndex(ys, to.y);

  const solved = aStarOrthogonal(
    xs,
    ys,
    startIx,
    startIy,
    goalIx,
    goalIy,
    activeRects,
    Math.max(1, padding),
    preferredStartDir,
    preferredEndDir,
  );
  if (solved) return solved;

  // Deterministic fallback when an endpoint or waypoint is enclosed inside an obstacle.
  const startHorizontal = preferredStartDir !== null && preferredStartDir.dx !== 0;
  if (startHorizontal) {
    const elbow = freezePoint(to.x, from.y);
    return simplifyOrthogonalPolyline([from, elbow, to]);
  }
  const elbow = freezePoint(from.x, to.y);
  return simplifyOrthogonalPolyline([from, elbow, to]);
}

function clampFiniteCoordinate(value: number): number {
  if (Number.isFinite(value)) return value;
  return value > 0 ? Number.MAX_VALUE : -Number.MAX_VALUE;
}

function compareNumbers(left: number, right: number): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

interface ActiveCandidate {
  readonly id?: string;
  readonly isExtra: boolean;
  readonly rect: Rect;
  readonly distance: number;
}

function compareCandidateKeys(
  aDist: number,
  aLeft: number,
  aTop: number,
  aRight: number,
  aBottom: number,
  bDist: number,
  bLeft: number,
  bTop: number,
  bRight: number,
  bBottom: number,
): number {
  if (aDist !== bDist) return compareNumbers(aDist, bDist);
  if (aLeft !== bLeft) return compareNumbers(aLeft, bLeft);
  if (aTop !== bTop) return compareNumbers(aTop, bTop);
  if (aRight !== bRight) return compareNumbers(aRight, bRight);
  return compareNumbers(aBottom, bBottom);
}

function compareActiveCandidates(a: ActiveCandidate, b: ActiveCandidate): number {
  return compareCandidateKeys(
    a.distance,
    a.rect.left,
    a.rect.top,
    a.rect.right,
    a.rect.bottom,
    b.distance,
    b.rect.left,
    b.rect.top,
    b.rect.right,
    b.rect.bottom,
  );
}

function siftDownMaxHeap(heap: ActiveCandidate[], startIdx: number): void {
  const length = heap.length;
  let idx = startIdx;
  while (true) {
    const left = idx * 2 + 1;
    if (left >= length) break;
    const right = left + 1;
    let largest = left;
    if (right < length && compareActiveCandidates(heap[right]!, heap[left]!) > 0) {
      largest = right;
    }
    if (compareActiveCandidates(heap[idx]!, heap[largest]!) >= 0) break;
    const tmp = heap[idx]!;
    heap[idx] = heap[largest]!;
    heap[largest] = tmp;
    idx = largest;
  }
}

function buildMaxHeap(heap: ActiveCandidate[]): void {
  for (let i = (heap.length >> 1) - 1; i >= 0; i -= 1) {
    siftDownMaxHeap(heap, i);
  }
}

function isObstacleExcluded(id: string | undefined, source: ObstacleScanSource): boolean {
  if (id === undefined) return false;
  if (id === source.excludedId1 || id === source.excludedId2) return true;
  return source.excludedIdSet !== undefined && source.excludedIdSet.has(id);
}

function selectActiveRects(
  from: EdgeRoutePoint,
  to: EdgeRoutePoint,
  obstacleSource: ObstacleScanSource,
  padding: number,
  dependencyRecorder?: AvoidDependencyRecorder,
): Rect[] {
  const candidates: ActiveCandidate[] = [];
  let heapified = false;
  const fromX = from.x;
  const fromY = from.y;
  const toX = to.x;
  const toY = to.y;
  const midX = fromX / 2 + toX / 2;
  const midY = fromY / 2 + toY / 2;

  const considerObstacle = (
    x: number,
    y: number,
    width: number,
    height: number,
    id: string | undefined,
    isExtra: boolean,
  ): void => {
    if (width <= 0 || height <= 0) return;
    const rawLeft = x;
    const rawTop = y;
    const rawRight = x + width;
    const rawBottom = y + height;
    if (
      strictlyInsideCoords(fromX, fromY, rawLeft, rawTop, rawRight, rawBottom) ||
      strictlyInsideCoords(toX, toY, rawLeft, rawTop, rawRight, rawBottom)
    ) {
      // Endpoint lies inside the obstacle itself; exclude for this leg so the path can escape.
      return;
    }
    const paddedLeft = rawLeft - padding;
    const paddedTop = rawTop - padding;
    const paddedRight = rawRight + padding;
    const paddedBottom = rawBottom + padding;
    const useRaw =
      strictlyInsideCoords(fromX, fromY, paddedLeft, paddedTop, paddedRight, paddedBottom) ||
      strictlyInsideCoords(toX, toY, paddedLeft, paddedTop, paddedRight, paddedBottom);
    const left = useRaw ? rawLeft : paddedLeft;
    const top = useRaw ? rawTop : paddedTop;
    const right = useRaw ? rawRight : paddedRight;
    const bottom = useRaw ? rawBottom : paddedBottom;
    const cx = clampFiniteCoordinate(left) / 2 + clampFiniteCoordinate(right) / 2;
    const cy = clampFiniteCoordinate(top) / 2 + clampFiniteCoordinate(bottom) / 2;
    const dx = cx / 4 - midX / 4;
    const dy = cy / 4 - midY / 4;

    if (candidates.length < MAX_ACTIVE_OBSTACLES) {
      candidates.push({
        id,
        isExtra,
        rect: { left, top, right, bottom },
        distance: Math.hypot(dx, dy),
      });
      return;
    }

    if (!heapified) {
      buildMaxHeap(candidates);
      heapified = true;
    }

    const worst = candidates[0]!;
    if (Math.abs(dx) > worst.distance || Math.abs(dy) > worst.distance) return;
    const distance = Math.hypot(dx, dy);
    if (distance > worst.distance) return;
    if (
      compareCandidateKeys(
        distance,
        left,
        top,
        right,
        bottom,
        worst.distance,
        worst.rect.left,
        worst.rect.top,
        worst.rect.right,
        worst.rect.bottom,
      ) >= 0
    ) {
      return;
    }

    candidates[0] = {
      id,
      isExtra,
      rect: { left, top, right, bottom },
      distance,
    };
    siftDownMaxHeap(candidates, 0);
  };

  const shared = obstacleSource.obstacles;
  for (let i = 0; i < shared.length; i += 1) {
    const obstacle = shared[i]!;
    if (isObstacleExcluded(obstacle.id, obstacleSource)) continue;
    considerObstacle(obstacle.x, obstacle.y, obstacle.width, obstacle.height, obstacle.id, false);
  }

  const extra = obstacleSource.extraObstacles;
  if (extra) {
    for (let i = 0; i < extra.length; i += 1) {
      const obstacle = extra[i]!;
      considerObstacle(obstacle.x, obstacle.y, obstacle.width, obstacle.height, undefined, true);
    }
  }

  if (heapified) {
    candidates.sort(compareActiveCandidates);
  }

  if (dependencyRecorder) {
    const selectedObstacleIds = new Set<string>();
    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i]!;
      if (!candidate.isExtra) {
        if (candidate.id === undefined) {
          dependencyRecorder.alwaysDirty = true;
        } else {
          selectedObstacleIds.add(candidate.id);
        }
      }
    }
    const saturated = candidates.length === MAX_ACTIVE_OBSTACLES;
    let threshold: AvoidCandidateKey | null = null;
    if (saturated) {
      let worst = candidates[candidates.length - 1]!;
      if (!heapified) {
        worst = candidates[0]!;
        for (let i = 1; i < candidates.length; i += 1) {
          if (compareActiveCandidates(candidates[i]!, worst) > 0) {
            worst = candidates[i]!;
          }
        }
      }
      threshold = {
        distance: worst.distance,
        left: worst.rect.left,
        top: worst.rect.top,
        right: worst.rect.right,
        bottom: worst.rect.bottom,
      };
    }
    dependencyRecorder.legs.push({
      from,
      to,
      midX,
      midY,
      padding,
      saturated,
      threshold,
      selectedObstacleIds,
    });
  }

  const rects: Rect[] = new Array(candidates.length);
  for (let i = 0; i < candidates.length; i += 1) {
    rects[i] = candidates[i]!.rect;
  }
  return rects;
}

function buildVisibilityGrid(
  from: EdgeRoutePoint,
  to: EdgeRoutePoint,
  rects: readonly Rect[],
  padding: number,
): { xs: number[]; ys: number[] } {
  const xSet = new Set<number>([from.x, to.x, from.x / 2 + to.x / 2]);
  const ySet = new Set<number>([from.y, to.y, from.y / 2 + to.y / 2]);

  let minX = Math.min(from.x, to.x);
  let maxX = Math.max(from.x, to.x);
  let minY = Math.min(from.y, to.y);
  let maxY = Math.max(from.y, to.y);

  for (const rect of rects) {
    if (Number.isFinite(rect.left)) {
      xSet.add(rect.left);
      if (rect.left < minX) minX = rect.left;
    }
    if (Number.isFinite(rect.right)) {
      xSet.add(rect.right);
      if (rect.right > maxX) maxX = rect.right;
    }
    if (Number.isFinite(rect.top)) {
      ySet.add(rect.top);
      if (rect.top < minY) minY = rect.top;
    }
    if (Number.isFinite(rect.bottom)) {
      ySet.add(rect.bottom);
      if (rect.bottom > maxY) maxY = rect.bottom;
    }
  }

  const hullMargin = Math.max(padding, 24);
  const leftHull = minX - hullMargin;
  const rightHull = maxX + hullMargin;
  const topHull = minY - hullMargin;
  const bottomHull = maxY + hullMargin;
  if (Number.isFinite(leftHull)) xSet.add(leftHull);
  if (Number.isFinite(rightHull)) xSet.add(rightHull);
  if (Number.isFinite(topHull)) ySet.add(topHull);
  if (Number.isFinite(bottomHull)) ySet.add(bottomHull);

  const xs = [...xSet].sort(compareNumbers);
  const ys = [...ySet].sort(compareNumbers);
  return { xs, ys };
}

function findIndex(sorted: readonly number[], target: number): number {
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const value = sorted[mid]!;
    if (value === target) return mid;
    if (value < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return 0;
}

function strictlyInsideCoords(
  px: number,
  py: number,
  left: number,
  top: number,
  right: number,
  bottom: number,
): boolean {
  return px > left + INTERIOR_EPS && px < right - INTERIOR_EPS && py > top + INTERIOR_EPS && py < bottom - INTERIOR_EPS;
}

function segmentBlocked(x1: number, y1: number, x2: number, y2: number, rects: readonly Rect[]): boolean {
  if (y1 === y2) {
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    for (const rect of rects) {
      if (
        y1 > rect.top + INTERIOR_EPS &&
        y1 < rect.bottom - INTERIOR_EPS &&
        maxX > rect.left + INTERIOR_EPS &&
        minX < rect.right - INTERIOR_EPS
      ) {
        return true;
      }
    }
    return false;
  }
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  for (const rect of rects) {
    if (
      x1 > rect.left + INTERIOR_EPS &&
      x1 < rect.right - INTERIOR_EPS &&
      maxY > rect.top + INTERIOR_EPS &&
      minY < rect.bottom - INTERIOR_EPS
    ) {
      return true;
    }
  }
  return false;
}

interface HeapNode {
  readonly state: number;
  readonly f: number;
  readonly g: number;
  readonly iy: number;
  readonly ix: number;
  readonly dir: number;
}

function aStarOrthogonal(
  xs: readonly number[],
  ys: readonly number[],
  startIx: number,
  startIy: number,
  goalIx: number,
  goalIy: number,
  rects: readonly Rect[],
  turnPenalty: number,
  preferredStartDir: CardinalDir | null,
  preferredEndDir: CardinalDir | null,
): readonly EdgeRoutePoint[] | null {
  const width = xs.length;
  const height = ys.length;
  const totalStates = width * height * 3;
  const goalX = xs[goalIx]!;
  const goalY = ys[goalIy]!;

  const stateId = (ix: number, iy: number, dir: number) => (iy * width + ix) * 3 + dir;

  const gScore = new Float64Array(totalStates);
  gScore.fill(Number.POSITIVE_INFINITY);
  const parent = new Int32Array(totalStates);
  parent.fill(-1);
  const closed = new Uint8Array(totalStates);

  const startState = stateId(startIx, startIy, 0);
  gScore[startState] = 0;

  const heap: HeapNode[] = [];
  const push = (node: HeapNode) => {
    heap.push(node);
    let idx = heap.length - 1;
    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1;
      if (compareHeapNode(heap[idx]!, heap[parentIdx]!) >= 0) break;
      const tmp = heap[parentIdx]!;
      heap[parentIdx] = heap[idx]!;
      heap[idx] = tmp;
      idx = parentIdx;
    }
  };
  const pop = (): HeapNode => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let idx = 0;
      const n = heap.length;
      while (true) {
        let best = idx;
        const left = idx * 2 + 1;
        const right = left + 1;
        if (left < n && compareHeapNode(heap[left]!, heap[best]!) < 0) best = left;
        if (right < n && compareHeapNode(heap[right]!, heap[best]!) < 0) best = right;
        if (best === idx) break;
        const tmp = heap[best]!;
        heap[best] = heap[idx]!;
        heap[idx] = tmp;
        idx = best;
      }
    }
    return top;
  };

  const spanX = xs[width - 1]! / 4 - xs[0]! / 4;
  const spanY = ys[height - 1]! / 4 - ys[0]! / 4;
  const maxSpan = Math.max(spanX, spanY);
  const costScale = maxSpan <= 1e100 && turnPenalty <= 1e100 ? 1 : Math.max(maxSpan, turnPenalty / 4);
  const scaledSpan = costScale === 1 ? maxSpan : maxSpan / costScale;
  const scaledTurnPenalty =
    turnPenalty > 0 ? Math.max(costScale === 1 ? turnPenalty : turnPenalty / costScale, scaledSpan * 1e-9) : 0;
  const scaledAxisDistance = (left: number, right: number): number =>
    costScale === 1 ? Math.abs(left - right) : Math.abs(left / costScale - right / costScale);

  const heuristic = (x: number, y: number, dir: number): number => {
    const manhattan = scaledAxisDistance(x, goalX) + scaledAxisDistance(y, goalY);
    if (x !== goalX && y !== goalY) return manhattan + scaledTurnPenalty;
    if (dir === 1 && y !== goalY) return manhattan + scaledTurnPenalty;
    if (dir === 2 && x !== goalX) return manhattan + scaledTurnPenalty;
    return manhattan;
  };

  push({
    state: startState,
    f: heuristic(xs[startIx]!, ys[startIy]!, 0),
    g: 0,
    iy: startIy,
    ix: startIx,
    dir: 0,
  });

  const dirs: readonly [number, number, 1 | 2][] = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 2],
    [0, -1, 2],
  ];

  let goalState = -1;
  while (heap.length > 0) {
    const current = pop();
    if (closed[current.state] === 1) continue;
    closed[current.state] = 1;

    if (current.ix === goalIx && current.iy === goalIy) {
      goalState = current.state;
      break;
    }

    const cx = xs[current.ix]!;
    const cy = ys[current.iy]!;

    for (const [dx, dy, nextDir] of dirs) {
      const nix = current.ix + dx;
      const niy = current.iy + dy;
      if (nix < 0 || nix >= width || niy < 0 || niy >= height) continue;
      const nx = xs[nix]!;
      const ny = ys[niy]!;
      if (segmentBlocked(cx, cy, nx, ny, rects)) continue;

      const nextState = stateId(nix, niy, nextDir);
      if (closed[nextState] === 1) continue;

      let stepCost = scaledAxisDistance(nx, cx) + scaledAxisDistance(ny, cy);
      if (current.dir !== 0 && current.dir !== nextDir) {
        stepCost += scaledTurnPenalty;
      } else if (current.dir === 0 && preferredStartDir !== null) {
        if (isReverseStep(dx, dy, preferredStartDir)) {
          stepCost += scaledTurnPenalty * 4;
        } else if (!isAlignedStep(dx, dy, preferredStartDir)) {
          stepCost += scaledTurnPenalty * 0.25;
        }
      }
      if (nix === goalIx && niy === goalIy && preferredEndDir !== null) {
        if (isReverseStep(dx, dy, preferredEndDir)) {
          stepCost += scaledTurnPenalty * 4;
        } else if (!isAlignedStep(dx, dy, preferredEndDir)) {
          stepCost += scaledTurnPenalty * 0.25;
        }
      }

      const tentativeG = current.g + stepCost;
      if (tentativeG < gScore[nextState]!) {
        gScore[nextState] = tentativeG;
        parent[nextState] = current.state;
        push({
          state: nextState,
          f: tentativeG + heuristic(nx, ny, nextDir),
          g: tentativeG,
          iy: niy,
          ix: nix,
          dir: nextDir,
        });
      }
    }
  }

  if (goalState === -1) return null;

  const reversed: EdgeRoutePoint[] = [];
  let cursor = goalState;
  while (cursor !== -1) {
    const cell = Math.floor(cursor / 3);
    const ix = cell % width;
    const iy = Math.floor(cell / width);
    reversed.push(freezePoint(xs[ix]!, ys[iy]!));
    cursor = parent[cursor]!;
  }
  reversed.reverse();
  return simplifyOrthogonalPolyline(reversed);
}

function compareHeapNode(a: HeapNode, b: HeapNode): number {
  if (a.f !== b.f) return compareNumbers(a.f, b.f);
  if (a.g !== b.g) return compareNumbers(a.g, b.g);
  if (a.iy !== b.iy) return a.iy - b.iy;
  if (a.ix !== b.ix) return a.ix - b.ix;
  return a.dir - b.dir;
}

export function isSingleObstacleObstructingSegment(
  from: EdgeRoutePoint,
  to: EdgeRoutePoint,
  obstacle: EdgeRouteBounds,
): boolean {
  if (obstacle.width <= 0 || obstacle.height <= 0) return false;
  const left = obstacle.x;
  const top = obstacle.y;
  const right = obstacle.x + obstacle.width;
  const bottom = obstacle.y + obstacle.height;
  if (strictlyInsideCoords(to.x, to.y, left, top, right, bottom)) return true;
  if (from.y === to.y) {
    const minX = from.x < to.x ? from.x : to.x;
    const maxX = from.x > to.x ? from.x : to.x;
    return (
      from.y > top + INTERIOR_EPS &&
      from.y < bottom - INTERIOR_EPS &&
      maxX > left + INTERIOR_EPS &&
      minX < right - INTERIOR_EPS
    );
  }
  const minY = from.y < to.y ? from.y : to.y;
  const maxY = from.y > to.y ? from.y : to.y;
  return (
    from.x > left + INTERIOR_EPS &&
    from.x < right - INTERIOR_EPS &&
    maxY > top + INTERIOR_EPS &&
    minY < bottom - INTERIOR_EPS
  );
}

export function isOrthogonalSegmentObstructed(
  from: EdgeRoutePoint,
  to: EdgeRoutePoint,
  obstacleSource: ObstacleScanSource,
): boolean {
  const shared = obstacleSource.obstacles;
  for (let i = 0; i < shared.length; i += 1) {
    const obstacle = shared[i]!;
    if (isObstacleExcluded(obstacle.id, obstacleSource)) continue;
    if (isSingleObstacleObstructingSegment(from, to, obstacle)) return true;
  }
  const extra = obstacleSource.extraObstacles;
  if (extra) {
    for (let i = 0; i < extra.length; i += 1) {
      if (isSingleObstacleObstructingSegment(from, to, extra[i]!)) return true;
    }
  }
  return false;
}

export function isAvoidRouteAffectedByObstacleChanges(
  dependency: AvoidRouteDependency,
  changes: readonly AvoidObstacleChange[],
): boolean {
  if (changes.length === 0) return false;
  if (dependency.alwaysDirty) return true;

  const { excludedObstacleIds, segmentChecks, legs } = dependency;

  if (segmentChecks.length > 0) {
    for (let i = 0; i < changes.length; i += 1) {
      const change = changes[i]!;
      if (excludedObstacleIds.has(change.id)) return true;
      for (let j = 0; j < segmentChecks.length; j += 1) {
        const check = segmentChecks[j]!;
        if (change.before && isSingleObstacleObstructingSegment(check.from, check.to, change.before)) {
          return true;
        }
        if (change.after && isSingleObstacleObstructingSegment(check.from, check.to, change.after)) {
          return true;
        }
      }
    }
  }

  for (let i = 0; i < changes.length; i += 1) {
    const change = changes[i]!;
    if (excludedObstacleIds.has(change.id)) return true;
    const after = change.after;
    const hasValidAfter = after !== undefined && after.width > 0 && after.height > 0;
    const rawLeft = hasValidAfter ? after.x : 0;
    const rawTop = hasValidAfter ? after.y : 0;
    const rawRight = hasValidAfter ? after.x + after.width : 0;
    const rawBottom = hasValidAfter ? after.y + after.height : 0;

    for (let j = 0; j < legs.length; j += 1) {
      const leg = legs[j]!;
      if (leg.selectedObstacleIds.has(change.id)) return true;
      if (!hasValidAfter) continue;
      if (
        strictlyInsideCoords(leg.from.x, leg.from.y, rawLeft, rawTop, rawRight, rawBottom) ||
        strictlyInsideCoords(leg.to.x, leg.to.y, rawLeft, rawTop, rawRight, rawBottom)
      ) {
        continue;
      }
      if (!leg.saturated || leg.threshold === null) return true;
      const paddedLeft = rawLeft - leg.padding;
      const paddedTop = rawTop - leg.padding;
      const paddedRight = rawRight + leg.padding;
      const paddedBottom = rawBottom + leg.padding;
      const useRaw =
        strictlyInsideCoords(leg.from.x, leg.from.y, paddedLeft, paddedTop, paddedRight, paddedBottom) ||
        strictlyInsideCoords(leg.to.x, leg.to.y, paddedLeft, paddedTop, paddedRight, paddedBottom);
      const left = useRaw ? rawLeft : paddedLeft;
      const top = useRaw ? rawTop : paddedTop;
      const right = useRaw ? rawRight : paddedRight;
      const bottom = useRaw ? rawBottom : paddedBottom;
      const cx = clampFiniteCoordinate(left) / 2 + clampFiniteCoordinate(right) / 2;
      const cy = clampFiniteCoordinate(top) / 2 + clampFiniteCoordinate(bottom) / 2;
      const dx = cx / 4 - leg.midX / 4;
      const dy = cy / 4 - leg.midY / 4;
      const threshold = leg.threshold;
      if (Math.abs(dx) > threshold.distance || Math.abs(dy) > threshold.distance) continue;
      const distance = Math.hypot(dx, dy);
      if (distance > threshold.distance) continue;
      if (
        compareCandidateKeys(
          distance,
          left,
          top,
          right,
          bottom,
          threshold.distance,
          threshold.left,
          threshold.top,
          threshold.right,
          threshold.bottom,
        ) <= 0
      ) {
        return true;
      }
    }
  }

  return false;
}

function sameAxisDirection(prev: number, curr: number, next: number): boolean {
  return (curr >= prev && next >= curr) || (curr <= prev && next <= curr);
}

export function simplifyOrthogonalPolyline(points: readonly EdgeRoutePoint[]): readonly EdgeRoutePoint[] {
  const deduped: EdgeRoutePoint[] = [];
  for (const pt of points) {
    if (deduped.length === 0 || !pointsEqual(deduped[deduped.length - 1]!, pt)) {
      deduped.push(pt);
    }
  }
  if (deduped.length <= 2) return deduped;

  const simplified: EdgeRoutePoint[] = [deduped[0]!];
  for (let index = 1; index < deduped.length - 1; index += 1) {
    const prev = simplified[simplified.length - 1]!;
    const curr = deduped[index]!;
    const next = deduped[index + 1]!;
    const collinearX = prev.x === curr.x && curr.x === next.x && sameAxisDirection(prev.y, curr.y, next.y);
    const collinearY = prev.y === curr.y && curr.y === next.y && sameAxisDirection(prev.x, curr.x, next.x);
    if (collinearX || collinearY) continue;
    simplified.push(curr);
  }
  simplified.push(deduped[deduped.length - 1]!);
  return simplified;
}
