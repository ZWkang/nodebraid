import { describe, expect, it } from 'bun:test';

import {
  distanceToEdgeRoute,
  routeEdge,
  type EdgeRouteBounds,
  type EdgeRouteObstacle,
  type EdgeRoutePoint,
} from '../src';
import {
  captureEdgeRouteObstacles,
  isAvoidRouteAffectedByObstacleChanges,
  routeEdgeWithPreparedObstacles,
  type AvoidObstacleChange,
} from '../src/internal';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface RefRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function refCompareNumbers(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function refStrictlyInside(pt: EdgeRoutePoint, r: RefRect): boolean {
  const eps = 1e-6;
  return pt.x > r.left + eps && pt.x < r.right - eps && pt.y > r.top + eps && pt.y < r.bottom - eps;
}

/** Reference full-sort Top-36 selection matching pre-P1-2 behavior. */
function referenceSelectTop36Obstacles(
  from: EdgeRoutePoint,
  to: EdgeRoutePoint,
  obstacles: readonly EdgeRouteObstacle[],
  padding: number,
): EdgeRouteObstacle[] {
  const midX = from.x / 2 + to.x / 2;
  const midY = from.y / 2 + to.y / 2;
  const candidates: { obstacle: EdgeRouteObstacle; rect: RefRect; distance: number }[] = [];

  for (const obstacle of obstacles) {
    if (obstacle.width <= 0 || obstacle.height <= 0) continue;
    const raw: RefRect = {
      left: obstacle.x,
      top: obstacle.y,
      right: obstacle.x + obstacle.width,
      bottom: obstacle.y + obstacle.height,
    };
    if (refStrictlyInside(from, raw) || refStrictlyInside(to, raw)) continue;
    const padded: RefRect = {
      left: raw.left - padding,
      top: raw.top - padding,
      right: raw.right + padding,
      bottom: raw.bottom + padding,
    };
    const rect = refStrictlyInside(from, padded) || refStrictlyInside(to, padded) ? raw : padded;
    const cx = rect.left / 2 + rect.right / 2;
    const cy = rect.top / 2 + rect.bottom / 2;
    candidates.push({ obstacle, rect, distance: Math.hypot(cx / 4 - midX / 4, cy / 4 - midY / 4) });
  }

  if (candidates.length > 36) {
    candidates.sort((a, b) => {
      if (a.distance !== b.distance) return refCompareNumbers(a.distance, b.distance);
      if (a.rect.left !== b.rect.left) return refCompareNumbers(a.rect.left, b.rect.left);
      if (a.rect.top !== b.rect.top) return refCompareNumbers(a.rect.top, b.rect.top);
      if (a.rect.right !== b.rect.right) return refCompareNumbers(a.rect.right, b.rect.right);
      return refCompareNumbers(a.rect.bottom, b.rect.bottom);
    });
    candidates.length = 36;
  }

  return candidates.map((c) => c.obstacle);
}

describe('@nodebraid/edge-routing P1-2 bounded Top-36, prepared obstacles, and local invalidation', () => {
  it('matches reference full-sort Top-36 identically across seeded random scenes, ties, and hit-test queries', () => {
    const rng = mulberry32(20261224);

    for (let trial = 0; trial < 40; trial += 1) {
      const obstacleCount = trial < 10 ? 36 + trial : 60 + Math.floor(rng() * 140);
      const obstacles: EdgeRouteObstacle[] = [];
      for (let i = 0; i < obstacleCount; i += 1) {
        // Quantize some coordinates to force exact distance & rect ties
        const quantize = trial % 3 === 0 ? 20 : 1;
        obstacles.push({
          id: `obs-${i}`,
          x: Math.round((rng() * 1000 - 200) / quantize) * quantize,
          y: Math.round((rng() * 800 - 200) / quantize) * quantize,
          width: i % 17 === 0 ? 0 : 40 + Math.round((rng() * 80) / quantize) * quantize,
          height: 30 + Math.round((rng() * 60) / quantize) * quantize,
        });
      }

      const source: EdgeRoutePoint = { x: 100, y: 150 };
      const target: EdgeRoutePoint = { x: 600, y: 350 };
      const padding = [0, 8, 16, 24][trial % 4]!;
      const startStub: EdgeRoutePoint = { x: source.x + 24, y: source.y };
      const endStub: EdgeRoutePoint = { x: target.x - 24, y: target.y };

      // Reference route using only the reference full-sort Top-36 obstacles
      const refTop36 = referenceSelectTop36Obstacles(startStub, endStub, obstacles, padding);
      const refRoute = routeEdge({
        strategy: 'orthogonal-avoid',
        source,
        target,
        sourceNormal: { x: 1, y: 0 },
        targetNormal: { x: -1, y: 0 },
        obstacles: refTop36,
        obstaclePadding: padding,
      });

      // New route via public routeEdge over ALL obstacles
      const actualRoute = routeEdge({
        strategy: 'orthogonal-avoid',
        source,
        target,
        sourceNormal: { x: 1, y: 0 },
        targetNormal: { x: -1, y: 0 },
        obstacles,
        obstaclePadding: padding,
      });

      // New route via prepared obstacle set + endpoint exclusion
      const withEndpoints: EdgeRouteObstacle[] = [
        ...obstacles,
        { id: 'src-node', x: 0, y: 120, width: 100, height: 60 },
        { id: 'dst-node', x: 600, y: 320, width: 100, height: 60 },
      ];
      const obstacleSet = captureEdgeRouteObstacles(withEndpoints);
      const prepared = routeEdgeWithPreparedObstacles({
        strategy: 'orthogonal-avoid',
        source,
        target,
        sourceNormal: { x: 1, y: 0 },
        targetNormal: { x: -1, y: 0 },
        obstacleSet,
        excludedObstacleIds: ['src-node', 'dst-node'],
        obstaclePadding: padding,
        recordAvoidDependency: true,
      });

      expect(actualRoute.segments).toEqual(refRoute.segments);
      expect(actualRoute.bounds).toEqual(refRoute.bounds);
      expect(actualRoute.sourceHandle).toEqual(refRoute.sourceHandle);
      expect(actualRoute.targetHandle).toEqual(refRoute.targetHandle);
      expect(actualRoute.labelPoint).toEqual(refRoute.labelPoint);
      expect(actualRoute.arrow).toEqual(refRoute.arrow);

      expect(prepared.route).toEqual(actualRoute);
      expect(prepared.avoidDependency).toBeDefined();

      // Verify hit-test distance parity at sample points
      for (const probe of [
        actualRoute.labelPoint,
        actualRoute.sourceHandle,
        actualRoute.targetHandle,
        { x: 350, y: 250 },
      ]) {
        expect(distanceToEdgeRoute(probe, prepared.route)).toBe(distanceToEdgeRoute(probe, refRoute));
      }
    }
  });

  it('enforces exact tie-break order at the 36th obstacle threshold', () => {
    // Place 36 identical-distance obstacles on a circle/symmetry around leg midpoint (300, 100)
    const source: EdgeRoutePoint = { x: 100, y: 100 };
    const target: EdgeRoutePoint = { x: 500, y: 100 };
    const obstacles: EdgeRouteObstacle[] = [];
    // 35 close obstacles
    for (let i = 0; i < 35; i += 1) {
      obstacles.push({
        id: `close-${i}`,
        x: 260 + (i % 7) * 10,
        y: 200 + Math.floor(i / 7) * 20,
        width: 10,
        height: 10,
      });
    }
    // 36th obstacle at center (300, 600) => distance from mid (300, 100) is 500/4 = 125
    // left = 290, top = 590, right = 310, bottom = 610 (padded by 16 => 274, 574, 326, 626)
    obstacles.push({
      id: 'rank-36',
      x: 290,
      y: 590,
      width: 20,
      height: 20,
    });

    const obstacleSet = captureEdgeRouteObstacles(obstacles);
    const { avoidDependency } = routeEdgeWithPreparedObstacles({
      strategy: 'orthogonal-avoid',
      source,
      target,
      sourceNormal: { x: 1, y: 0 },
      targetNormal: { x: -1, y: 0 },
      obstacleSet,
      recordAvoidDependency: true,
    });
    expect(avoidDependency).toBeDefined();
    expect(avoidDependency!.legs).toHaveLength(1);
    expect(avoidDependency!.legs[0]!.saturated).toBe(true);

    // 1. Exact tie with rank-36 (same center, same rect) => conservatively affected
    expect(
      isAvoidRouteAffectedByObstacleChanges(avoidDependency!, [
        { id: 'new-tie', after: { x: 290, y: 590, width: 20, height: 20 } },
      ]),
    ).toBe(true);

    // 2. Same distance (center (300, -400), dy = -500 => same distance 125), smaller top (-410 < 590) => beats rank-36 => affected
    expect(
      isAvoidRouteAffectedByObstacleChanges(avoidDependency!, [
        { id: 'new-better-tie', after: { x: 290, y: -410, width: 20, height: 20 } },
      ]),
    ).toBe(true);

    // 3. Same distance (center (300, 600)), larger left (wider? no, narrower => larger left: x=295, width=10 => left=295 > 290) => loses tie => NOT affected
    expect(
      isAvoidRouteAffectedByObstacleChanges(avoidDependency!, [
        { id: 'new-worse-tie', after: { x: 295, y: 595, width: 10, height: 10 } },
      ]),
    ).toBe(false);

    // 4. Farther obstacle (center (300, 700)) => NOT affected
    expect(
      isAvoidRouteAffectedByObstacleChanges(avoidDependency!, [
        { id: 'new-far', after: { x: 290, y: 690, width: 20, height: 20 } },
      ]),
    ).toBe(false);

    // 5. Obstacle moving INTO Top-36 even though completely outside old route bbox (e.g. y = 400, route is at y = 100) => affected
    expect(
      isAvoidRouteAffectedByObstacleChanges(avoidDependency!, [
        {
          id: 'far-moving-in',
          before: { x: 290, y: 1200, width: 20, height: 20 },
          after: { x: 290, y: 400, width: 20, height: 20 },
        },
      ]),
    ).toBe(true);

    // 6. Selected obstacle moving OUT of Top-36 => affected
    expect(
      isAvoidRouteAffectedByObstacleChanges(avoidDependency!, [
        {
          id: 'rank-36',
          before: { x: 290, y: 590, width: 20, height: 20 },
          after: { x: 290, y: 1500, width: 20, height: 20 },
        },
      ]),
    ).toBe(true);
  });

  it('catches parallel lane shift obstruction, self-loop candidate hits, endpoint enclosure, custom padding, and multi-waypoint legs', () => {
    // A. Parallel lane shift obstruction by an obstacle outside Top-36
    const manyClose: EdgeRouteObstacle[] = [];
    for (let i = 0; i < 40; i += 1) {
      manyClose.push({
        id: `mid-${i}`,
        x: 280 + (i % 8) * 6,
        y: 120 + Math.floor(i / 8) * 6,
        width: 4,
        height: 4,
      });
    }
    const parallelSet = captureEdgeRouteObstacles(manyClose);
    const parallelRes = routeEdgeWithPreparedObstacles({
      strategy: 'orthogonal-avoid',
      source: { x: 0, y: 0 },
      target: { x: 600, y: 0 },
      sourceNormal: { x: 1, y: 0 },
      targetNormal: { x: -1, y: 0 },
      parallel: { index: 0, count: 2, spacing: 30 },
      obstacleSet: parallelSet,
      recordAvoidDependency: true,
    });
    expect(parallelRes.avoidDependency!.segmentChecks.length).toBeGreaterThanOrEqual(2);
    // Moving an obstacle onto the startStub -> startLane segment (x = 24, y in [-15, 0]) must trigger invalidation
    expect(
      isAvoidRouteAffectedByObstacleChanges(parallelRes.avoidDependency!, [
        { id: 'lane-blocker', after: { x: 10, y: -20, width: 30, height: 15 } },
      ]),
    ).toBe(true);

    // B. Collinear same-side self-loop candidate hit check
    const selfLoopSet = captureEdgeRouteObstacles(manyClose);
    const selfLoopRes = routeEdgeWithPreparedObstacles({
      strategy: 'orthogonal-avoid',
      source: { x: 100, y: 100 },
      target: { x: 100, y: 100 },
      sourceNormal: { x: 1, y: 0 },
      targetNormal: { x: 1, y: 0 },
      sourceBounds: { x: 0, y: 70, width: 100, height: 60 },
      targetBounds: { x: 0, y: 70, width: 100, height: 60 },
      isSelfLoop: true,
      obstacleSet: selfLoopSet,
      excludedObstacleIds: ['self-node'],
      recordAvoidDependency: true,
    });
    expect(selfLoopRes.avoidDependency!.legs.length).toBe(2);
    expect(selfLoopRes.avoidDependency!.segmentChecks.length).toBeGreaterThan(0);

    // C. Multi-waypoint edge: change near leg 2 affects route; change far from all legs does not
    const wpRes = routeEdgeWithPreparedObstacles({
      strategy: 'orthogonal-avoid',
      source: { x: 0, y: 0 },
      target: { x: 800, y: 0 },
      waypoints: [
        { x: 200, y: 200 },
        { x: 600, y: 200 },
      ],
      obstacleSet: parallelSet,
      obstaclePadding: 8,
      recordAvoidDependency: true,
    });
    expect(wpRes.avoidDependency!.legs).toHaveLength(3);
    expect(
      isAvoidRouteAffectedByObstacleChanges(wpRes.avoidDependency!, [
        { id: 'near-leg-2', after: { x: 400, y: 180, width: 20, height: 20 } },
      ]),
    ).toBe(true);
    expect(
      isAvoidRouteAffectedByObstacleChanges(wpRes.avoidDependency!, [
        { id: 'very-far', after: { x: 5000, y: 5000, width: 20, height: 20 } },
      ]),
    ).toBe(false);

    // D. Anonymous obstacle forces conservative alwaysDirty fallback
    const anonSet = captureEdgeRouteObstacles([{ x: 200, y: 100, width: 40, height: 40 }]);
    const anonRes = routeEdgeWithPreparedObstacles({
      strategy: 'orthogonal-avoid',
      source: { x: 0, y: 120 },
      target: { x: 400, y: 120 },
      obstacleSet: anonSet,
      recordAvoidDependency: true,
    });
    expect(anonRes.avoidDependency!.alwaysDirty).toBe(true);
    expect(
      isAvoidRouteAffectedByObstacleChanges(anonRes.avoidDependency!, [
        { id: 'anything', after: { x: 99999, y: 99999, width: 10, height: 10 } },
      ]),
    ).toBe(true);
  });

  it('has ZERO false negatives across 120 seeded random mutations (move, resize, add, remove, waypoints, parallel, self-loop)', () => {
    const rng = mulberry32(99887766);

    for (let trial = 0; trial < 120; trial += 1) {
      const count = 20 + Math.floor(rng() * 60); // spans both <36 (unsaturated) and >=36 (saturated)
      const obstacles = new Map<string, EdgeRouteBounds>();
      for (let i = 0; i < count; i += 1) {
        obstacles.set(`n${i}`, {
          x: Math.round(rng() * 900),
          y: Math.round(rng() * 700),
          width: 30 + Math.round(rng() * 70),
          height: 20 + Math.round(rng() * 50),
        });
      }

      const isSelfLoop = trial % 7 === 0;
      const hasWaypoints = !isSelfLoop && trial % 5 === 0;
      const isParallel = !hasWaypoints && trial % 4 === 0;
      const padding = [0, 8, 16, 28][trial % 4]!;
      const source: EdgeRoutePoint = isSelfLoop ? { x: 200, y: 200 } : { x: 100, y: 150 };
      const target: EdgeRoutePoint = isSelfLoop ? { x: 200, y: 200 } : { x: 700, y: 450 };
      const waypoints: EdgeRoutePoint[] = hasWaypoints
        ? [
            { x: 300, y: 250 },
            { x: 500, y: 350 },
          ]
        : [];
      const sourceBounds: EdgeRouteBounds = isSelfLoop
        ? { x: 100, y: 170, width: 100, height: 60 }
        : { x: 0, y: 120, width: 100, height: 60 };
      const targetBounds: EdgeRouteBounds = isSelfLoop ? sourceBounds : { x: 700, y: 420, width: 100, height: 60 };

      const toObstacleList = (map: Map<string, EdgeRouteBounds>): EdgeRouteObstacle[] =>
        [...map.entries()].map(([id, b]) => ({ id, ...b }));

      const beforeSet = captureEdgeRouteObstacles(toObstacleList(obstacles));
      const beforeResult = routeEdgeWithPreparedObstacles({
        strategy: 'orthogonal-avoid',
        source,
        target,
        sourceNormal: { x: 1, y: 0 },
        targetNormal: isSelfLoop ? { x: 1, y: 0 } : { x: -1, y: 0 },
        sourceBounds,
        targetBounds,
        waypoints,
        parallel: isParallel ? { index: trial % 2, count: 2, spacing: 24 } : undefined,
        isSelfLoop,
        obstaclePadding: padding,
        obstacleSet: beforeSet,
        excludedObstacleIds: ['src', 'dst'],
        recordAvoidDependency: true,
      });

      // Apply 1..3 random mutations (move, resize, add, remove)
      const mutationCount = 1 + Math.floor(rng() * 3);
      const changes: AvoidObstacleChange[] = [];
      for (let m = 0; m < mutationCount; m += 1) {
        const op = Math.floor(rng() * 4);
        if (op === 0) {
          // Add new obstacle
          const id = `added-${trial}-${m}`;
          const after: EdgeRouteBounds = {
            x: Math.round(rng() * 1200 - 100),
            y: Math.round(rng() * 1000 - 100),
            width: 30 + Math.round(rng() * 60),
            height: 20 + Math.round(rng() * 40),
          };
          obstacles.set(id, after);
          changes.push({ id, before: undefined, after });
        } else if (op === 1 && obstacles.size > 0) {
          // Remove existing obstacle
          const keys = [...obstacles.keys()];
          const id = keys[Math.floor(rng() * keys.length)]!;
          const before = obstacles.get(id)!;
          obstacles.delete(id);
          changes.push({ id, before, after: undefined });
        } else if (obstacles.size > 0) {
          // Move / resize existing obstacle
          const keys = [...obstacles.keys()];
          const id = keys[Math.floor(rng() * keys.length)]!;
          const before = obstacles.get(id)!;
          const after: EdgeRouteBounds = {
            x: Math.round(rng() * 1200 - 100),
            y: Math.round(rng() * 1000 - 100),
            width: op === 2 ? before.width : 10 + Math.round(rng() * 100),
            height: op === 2 ? before.height : 10 + Math.round(rng() * 80),
          };
          obstacles.set(id, after);
          changes.push({ id, before, after });
        }
      }

      const affected = isAvoidRouteAffectedByObstacleChanges(beforeResult.avoidDependency!, changes);
      if (!affected) {
        // Soundness invariant: if predicted unaffected, routing from scratch MUST be 100% identical!
        const afterSet = captureEdgeRouteObstacles(toObstacleList(obstacles));
        const afterResult = routeEdgeWithPreparedObstacles({
          strategy: 'orthogonal-avoid',
          source,
          target,
          sourceNormal: { x: 1, y: 0 },
          targetNormal: isSelfLoop ? { x: 1, y: 0 } : { x: -1, y: 0 },
          sourceBounds,
          targetBounds,
          waypoints,
          parallel: isParallel ? { index: trial % 2, count: 2, spacing: 24 } : undefined,
          isSelfLoop,
          obstaclePadding: padding,
          obstacleSet: afterSet,
          excludedObstacleIds: ['src', 'dst'],
        });
        expect(afterResult.route).toEqual(beforeResult.route);
      }
    }
  });
});
