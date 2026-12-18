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
  const dx = to.x - from.x;
  const dy = to.y - from.y;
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
  obstacles: readonly EdgeRouteBounds[],
  padding: number,
  sourceNormal: EdgeRouteNormal,
  targetNormal: EdgeRouteNormal,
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

    const leg = routeSingleLeg(from, to, obstacles, padding, legStartDir, legEndDir);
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
  obstacles: readonly EdgeRouteBounds[],
  padding: number,
  preferredStartDir: CardinalDir | null,
  preferredEndDir: CardinalDir | null,
): readonly EdgeRoutePoint[] {
  if (pointsEqual(from, to)) return [from];

  const activeRects = selectActiveRects(from, to, obstacles, padding);

  // Fast path: straight horizontal/vertical line unobstructed and not reversing into an endpoint stub.
  if ((from.x === to.x || from.y === to.y) && !segmentBlocked(from.x, from.y, to.x, to.y, activeRects)) {
    const stepDx = Math.sign(to.x - from.x);
    const stepDy = Math.sign(to.y - from.y);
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

function selectActiveRects(
  from: EdgeRoutePoint,
  to: EdgeRoutePoint,
  obstacles: readonly EdgeRouteBounds[],
  padding: number,
): Rect[] {
  const candidates: { rect: Rect; distance: number }[] = [];
  const midX = from.x / 2 + to.x / 2;
  const midY = from.y / 2 + to.y / 2;

  for (const obstacle of obstacles) {
    if (obstacle.width <= 0 || obstacle.height <= 0) continue;
    const raw: Rect = {
      left: obstacle.x,
      top: obstacle.y,
      right: obstacle.x + obstacle.width,
      bottom: obstacle.y + obstacle.height,
    };
    if (strictlyInside(from, raw) || strictlyInside(to, raw)) {
      // Endpoint lies inside the obstacle itself; exclude for this leg so the path can escape.
      continue;
    }
    const padded: Rect = {
      left: raw.left - padding,
      top: raw.top - padding,
      right: raw.right + padding,
      bottom: raw.bottom + padding,
    };
    const rect = strictlyInside(from, padded) || strictlyInside(to, padded) ? raw : padded;
    const cx = rect.left / 2 + rect.right / 2;
    const cy = rect.top / 2 + rect.bottom / 2;
    candidates.push({ rect, distance: Math.hypot(cx - midX, cy - midY) });
  }

  if (candidates.length > MAX_ACTIVE_OBSTACLES) {
    candidates.sort((a, b) => {
      if (a.distance !== b.distance) return a.distance - b.distance;
      if (a.rect.left !== b.rect.left) return a.rect.left - b.rect.left;
      if (a.rect.top !== b.rect.top) return a.rect.top - b.rect.top;
      if (a.rect.right !== b.rect.right) return a.rect.right - b.rect.right;
      return a.rect.bottom - b.rect.bottom;
    });
    candidates.length = MAX_ACTIVE_OBSTACLES;
  }

  return candidates.map((item) => item.rect);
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
    xSet.add(rect.left);
    xSet.add(rect.right);
    ySet.add(rect.top);
    ySet.add(rect.bottom);
    if (rect.left < minX) minX = rect.left;
    if (rect.right > maxX) maxX = rect.right;
    if (rect.top < minY) minY = rect.top;
    if (rect.bottom > maxY) maxY = rect.bottom;
  }

  const hullMargin = Math.max(padding, 24);
  xSet.add(minX - hullMargin);
  xSet.add(maxX + hullMargin);
  ySet.add(minY - hullMargin);
  ySet.add(maxY + hullMargin);

  const xs = [...xSet].sort((a, b) => a - b);
  const ys = [...ySet].sort((a, b) => a - b);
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

function strictlyInside(point: EdgeRoutePoint, rect: Rect): boolean {
  return (
    point.x > rect.left + INTERIOR_EPS &&
    point.x < rect.right - INTERIOR_EPS &&
    point.y > rect.top + INTERIOR_EPS &&
    point.y < rect.bottom - INTERIOR_EPS
  );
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

  const heuristic = (x: number, y: number, dir: number): number => {
    const manhattan = Math.abs(x - goalX) + Math.abs(y - goalY);
    if (x !== goalX && y !== goalY) return manhattan + turnPenalty;
    if (dir === 1 && y !== goalY) return manhattan + turnPenalty;
    if (dir === 2 && x !== goalX) return manhattan + turnPenalty;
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

      let stepCost = Math.abs(nx - cx) + Math.abs(ny - cy);
      if (current.dir !== 0 && current.dir !== nextDir) {
        stepCost += turnPenalty;
      } else if (current.dir === 0 && preferredStartDir !== null) {
        if (isReverseStep(dx, dy, preferredStartDir)) {
          stepCost += turnPenalty * 4;
        } else if (!isAlignedStep(dx, dy, preferredStartDir)) {
          stepCost += turnPenalty * 0.25;
        }
      }
      if (nix === goalIx && niy === goalIy && preferredEndDir !== null) {
        if (isReverseStep(dx, dy, preferredEndDir)) {
          stepCost += turnPenalty * 4;
        } else if (!isAlignedStep(dx, dy, preferredEndDir)) {
          stepCost += turnPenalty * 0.25;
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
  if (a.f !== b.f) return a.f - b.f;
  if (a.g !== b.g) return a.g - b.g;
  if (a.iy !== b.iy) return a.iy - b.iy;
  if (a.ix !== b.ix) return a.ix - b.ix;
  return a.dir - b.dir;
}

export function isOrthogonalSegmentObstructed(
  from: EdgeRoutePoint,
  to: EdgeRoutePoint,
  obstacles: readonly EdgeRouteBounds[],
): boolean {
  const rects: Rect[] = [];
  for (const obstacle of obstacles) {
    if (obstacle.width <= 0 || obstacle.height <= 0) continue;
    const raw: Rect = {
      left: obstacle.x,
      top: obstacle.y,
      right: obstacle.x + obstacle.width,
      bottom: obstacle.y + obstacle.height,
    };
    if (strictlyInside(to, raw)) return true;
    rects.push(raw);
  }
  return segmentBlocked(from.x, from.y, to.x, to.y, rects);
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
    const collinearX = prev.x === curr.x && curr.x === next.x && (curr.y - prev.y) * (next.y - curr.y) >= 0;
    const collinearY = prev.y === curr.y && curr.y === next.y && (curr.x - prev.x) * (next.x - curr.x) >= 0;
    if (collinearX || collinearY) continue;
    simplified.push(curr);
  }
  simplified.push(deduped[deduped.length - 1]!);
  return simplified;
}
