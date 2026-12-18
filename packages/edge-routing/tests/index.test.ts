import { describe, expect, it } from 'bun:test';

import {
  distanceToEdgeRoute,
  EdgeRoutingError,
  formatEdgeRouteArrowSvgPath,
  formatEdgeRouteSvgPath,
  routeEdge,
  type EdgeRouteObstacle,
  type EdgeRoutePoint,
  type EdgeRouteResult,
  type EdgeRouteSegment,
} from '../src';

function segmentIntersectsRectInterior(segment: EdgeRouteSegment, rect: EdgeRouteObstacle): boolean {
  if (segment.kind !== 'line') return false;
  const eps = 1e-6;
  const left = rect.x + eps;
  const right = rect.x + rect.width - eps;
  const top = rect.y + eps;
  const bottom = rect.y + rect.height - eps;
  if (segment.start.y === segment.end.y) {
    const y = segment.start.y;
    const minX = Math.min(segment.start.x, segment.end.x);
    const maxX = Math.max(segment.start.x, segment.end.x);
    return y > top && y < bottom && maxX > left && minX < right;
  }
  if (segment.start.x === segment.end.x) {
    const x = segment.start.x;
    const minY = Math.min(segment.start.y, segment.end.y);
    const maxY = Math.max(segment.start.y, segment.end.y);
    return x > left && x < right && maxY > top && minY < bottom;
  }
  return false;
}

function routePassesThroughPoint(route: EdgeRouteResult, point: EdgeRoutePoint): boolean {
  return distanceToEdgeRoute(point, route) < 1e-6;
}

describe('@nodebraid/edge-routing', () => {
  it('routes straight edges directly, through waypoints, and with parallel separation', () => {
    const direct = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 100, y: 0 },
    });
    expect(direct.strategy).toBe('straight');
    expect(direct.segments).toEqual([{ kind: 'line', start: { x: 0, y: 0 }, end: { x: 100, y: 0 } }]);
    expect(direct.sourceHandle).toEqual({ x: 16, y: 0 });
    expect(direct.targetHandle).toEqual({ x: 84, y: 0 });
    expect(direct.labelPoint).toEqual({ x: 50, y: 0 });
    expect(direct.arrow.tip).toEqual({ x: 100, y: 0 });
    expect(direct.arrow.left).toEqual({ x: 90, y: -5 });
    expect(direct.arrow.right).toEqual({ x: 90, y: 5 });
    expect(direct.bounds).toEqual({ x: 0, y: -5, width: 100, height: 10 });
    expect(Object.isFrozen(direct)).toBe(true);
    expect(Object.isFrozen(direct.segments)).toBe(true);

    const withWaypoints = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 100, y: 100 },
      waypoints: [
        { x: 40, y: 10 },
        { x: 60, y: 90 },
      ],
    });
    expect(withWaypoints.segments).toHaveLength(3);
    expect(routePassesThroughPoint(withWaypoints, { x: 40, y: 10 })).toBe(true);
    expect(routePassesThroughPoint(withWaypoints, { x: 60, y: 90 })).toBe(true);
    expect(distanceToEdgeRoute({ x: 40, y: 10 }, withWaypoints)).toBe(0);

    const parallelA = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 100, y: 0 },
      parallel: { index: 0, count: 2 },
    });
    const parallelB = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 100, y: 0 },
      parallel: { index: 1, count: 2 },
    });
    expect(parallelA.labelPoint.y).not.toBe(parallelB.labelPoint.y);
  });

  it('routes orthogonal edges with port normals, parallel lanes, narrow-gap detour, and waypoints', () => {
    const basic = routeEdge({
      strategy: 'orthogonal',
      source: { x: 100, y: 50 },
      target: { x: 300, y: 150 },
    });
    expect(basic.segments.every((segment) => segment.kind === 'line')).toBe(true);
    expect(basic.arrow.tip).toEqual({ x: 300, y: 150 });
    expect(basic.arrow.left.x).toBeLessThan(basic.arrow.tip.x);
    expect(basic.arrow.right.x).toBeLessThan(basic.arrow.tip.x);

    // Narrow gap parallel lanes stay separated
    const lane0 = routeEdge({
      strategy: 'orthogonal',
      source: { x: 100, y: 50 },
      target: { x: 120, y: 50 },
      sourceBounds: { x: 0, y: 20, width: 100, height: 60 },
      targetBounds: { x: 120, y: 20, width: 100, height: 60 },
      parallel: { index: 0, count: 2 },
    });
    const lane1 = routeEdge({
      strategy: 'orthogonal',
      source: { x: 100, y: 50 },
      target: { x: 120, y: 50 },
      sourceBounds: { x: 0, y: 20, width: 100, height: 60 },
      targetBounds: { x: 120, y: 20, width: 100, height: 60 },
      parallel: { index: 1, count: 2 },
    });
    expect(lane0.labelPoint.y).not.toBe(lane1.labelPoint.y);

    // Vertical exit/entry normals
    const vertical = routeEdge({
      strategy: 'orthogonal',
      source: { x: 50, y: 100 },
      target: { x: 150, y: 200 },
      sourceNormal: { x: 0, y: 1 },
      targetNormal: { x: 0, y: -1 },
    });
    expect(vertical.segments[0]).toEqual({ kind: 'line', start: { x: 50, y: 100 }, end: { x: 50, y: 150 } });
    expect(vertical.arrow.tip).toEqual({ x: 150, y: 200 });
    expect(vertical.arrow.left.y).toBeLessThan(vertical.arrow.tip.y);

    // Waypoint constraint
    const wp = { x: 200, y: 10 };
    const constrained = routeEdge({
      strategy: 'orthogonal',
      source: { x: 100, y: 100 },
      target: { x: 300, y: 100 },
      waypoints: [wp],
    });
    expect(routePassesThroughPoint(constrained, wp)).toBe(true);
    for (const seg of constrained.segments) {
      expect(seg.kind).toBe('line');
      if (seg.kind === 'line') {
        expect(seg.start.x === seg.end.x || seg.start.y === seg.end.y).toBe(true);
      }
    }
  });

  it('routes bezier edges deterministically with smooth waypoint pass-through and exact cubic hit distance', () => {
    const basic = routeEdge({
      strategy: 'bezier',
      source: { x: 100, y: 40 },
      target: { x: 320, y: 140 },
    });
    expect(basic.segments.every((segment) => segment.kind === 'cubic')).toBe(true);
    expect(distanceToEdgeRoute(basic.labelPoint, basic)).toBeLessThan(1e-6);
    expect(formatEdgeRouteSvgPath(basic.segments)).toContain('C ');
    expect(formatEdgeRouteArrowSvgPath(basic.arrow)).toContain('Z');

    const wp1 = { x: 180, y: 20 };
    const wp2 = { x: 240, y: 160 };
    const constrained = routeEdge({
      strategy: 'bezier',
      source: { x: 100, y: 80 },
      target: { x: 340, y: 80 },
      waypoints: [wp1, wp2],
    });
    expect(constrained.segments).toHaveLength(3);
    expect(routePassesThroughPoint(constrained, wp1)).toBe(true);
    expect(routePassesThroughPoint(constrained, wp2)).toBe(true);
    // Bounds tightly enclose waypoints and endpoints
    expect(constrained.bounds.x).toBeLessThanOrEqual(100);
    expect(constrained.bounds.x + constrained.bounds.width).toBeGreaterThanOrEqual(340);
    expect(constrained.bounds.y).toBeLessThanOrEqual(20);
    expect(constrained.bounds.y + constrained.bounds.height).toBeGreaterThanOrEqual(160);
  });

  it('routes orthogonal-avoid edges around obstacles deterministically and through waypoints', () => {
    const obstacle: EdgeRouteObstacle = { id: 'mid', x: 200, y: 0, width: 100, height: 100 };
    const input = {
      strategy: 'orthogonal-avoid' as const,
      source: { x: 100, y: 50 },
      target: { x: 400, y: 50 },
      sourceBounds: { x: 0, y: 0, width: 100, height: 100 },
      targetBounds: { x: 400, y: 0, width: 100, height: 100 },
      obstacles: [obstacle],
    };

    const routeA = routeEdge(input);
    const routeB = routeEdge(input);
    expect(routeA).toEqual(routeB);

    // Every segment is strictly orthogonal and avoids the blocking obstacle interior.
    for (const seg of routeA.segments) {
      expect(seg.kind).toBe('line');
      if (seg.kind === 'line') {
        expect(seg.start.x === seg.end.x || seg.start.y === seg.end.y).toBe(true);
      }
      expect(segmentIntersectsRectInterior(seg, obstacle)).toBe(false);
    }

    // With explicit waypoint below obstacle, route passes through waypoint while avoiding obstacle.
    const waypoint = { x: 250, y: 150 };
    const constrained = routeEdge({ ...input, waypoints: [waypoint] });
    expect(routePassesThroughPoint(constrained, waypoint)).toBe(true);
    for (const seg of constrained.segments) {
      expect(segmentIntersectsRectInterior(seg, obstacle)).toBe(false);
    }
  });

  it('routes self-loops across all strategies with parallel separation and explicit waypoints', () => {
    const nodeBounds = { x: 100, y: 100, width: 120, height: 60 };
    for (const strategy of ['straight', 'orthogonal', 'bezier', 'orthogonal-avoid'] as const) {
      const loop0 = routeEdge({
        strategy,
        source: { x: 220, y: 130 },
        target: { x: 100, y: 130 },
        sourceBounds: nodeBounds,
        targetBounds: nodeBounds,
        isSelfLoop: true,
        parallel: { index: 0, count: 2 },
      });
      const loop1 = routeEdge({
        strategy,
        source: { x: 220, y: 130 },
        target: { x: 100, y: 130 },
        sourceBounds: nodeBounds,
        targetBounds: nodeBounds,
        isSelfLoop: true,
        parallel: { index: 1, count: 2 },
      });

      expect(loop0.segments.length).toBeGreaterThanOrEqual(2);
      expect(loop0.labelPoint.y).toBeLessThan(nodeBounds.y);
      expect(loop1.labelPoint.y).toBeLessThan(loop0.labelPoint.y);
      expect(loop0.bounds.width).toBeGreaterThan(nodeBounds.width);
      expect(distanceToEdgeRoute(loop0.labelPoint, loop0)).toBeLessThan(1e-6);
      expect(distanceToEdgeRoute(loop0.sourceHandle, loop0)).toBeLessThan(1e-3);
      expect(distanceToEdgeRoute(loop0.targetHandle, loop0)).toBeLessThan(1e-3);
    }

    // Self-loop with identical source & target points (e.g. default-mode center-to-center self-loop)
    const identical = routeEdge({
      strategy: 'orthogonal',
      source: { x: 160, y: 130 },
      target: { x: 160, y: 130 },
      sourceNormal: { x: 1, y: 0 },
      targetNormal: { x: 1, y: 0 },
      sourceBounds: nodeBounds,
      targetBounds: nodeBounds,
      isSelfLoop: true,
    });
    expect(identical.bounds.width).toBeGreaterThan(0);
    expect(identical.bounds.height).toBeGreaterThan(0);

    // Self-loop with explicit waypoints passes through them
    const loopWithWp = routeEdge({
      strategy: 'straight',
      source: { x: 220, y: 130 },
      target: { x: 100, y: 130 },
      sourceBounds: nodeBounds,
      targetBounds: nodeBounds,
      isSelfLoop: true,
      waypoints: [
        { x: 260, y: 210 },
        { x: 60, y: 210 },
      ],
    });
    expect(routePassesThroughPoint(loopWithWp, { x: 260, y: 210 })).toBe(true);
    expect(routePassesThroughPoint(loopWithWp, { x: 60, y: 210 })).toBe(true);
  });

  it('rejects invalid inputs with EdgeRoutingError', () => {
    expect(() =>
      routeEdge({
        strategy: 'invalid' as never,
        source: { x: 0, y: 0 },
        target: { x: 10, y: 0 },
      }),
    ).toThrow(EdgeRoutingError);

    expect(() =>
      routeEdge({
        strategy: 'straight',
        source: { x: Number.NaN, y: 0 },
        target: { x: 10, y: 0 },
      }),
    ).toThrow(EdgeRoutingError);

    expect(() =>
      routeEdge({
        strategy: 'orthogonal',
        source: { x: 0, y: 0 },
        target: { x: 10, y: 0 },
        sourceNormal: { x: 0, y: 0 },
      }),
    ).toThrow(EdgeRoutingError);

    expect(() =>
      routeEdge({
        strategy: 'straight',
        source: { x: 0, y: 0 },
        target: { x: 10, y: 0 },
        waypoints: [{ x: 1, y: Number.POSITIVE_INFINITY }],
      }),
    ).toThrow(EdgeRoutingError);

    expect(() =>
      routeEdge({
        strategy: 'straight',
        source: { x: 0, y: 0 },
        target: { x: 10, y: 0 },
        parallel: { index: 2, count: 2 },
      }),
    ).toThrow(EdgeRoutingError);
  });

  it('handles extreme remote coordinates without falsely hitting origin', () => {
    const remote = routeEdge({
      strategy: 'bezier',
      source: { x: 1e18, y: 1e18 },
      target: { x: 1e18 + 200, y: 1e18 },
    });
    expect(distanceToEdgeRoute({ x: 0, y: 0 }, remote)).toBeGreaterThan(1e17);

    // Opposite extreme float coordinates must never yield NaN.
    const extremeCubicRoute = {
      segments: [
        {
          kind: 'cubic' as const,
          start: { x: 1e308, y: 0 },
          control1: { x: 1e308, y: 0 },
          control2: { x: 1e308, y: 0 },
          end: { x: 1e308, y: 0 },
        },
      ],
      arrow: { tip: { x: 1e308, y: 0 }, left: { x: 1e308, y: 0 }, right: { x: 1e308, y: 0 } },
    };
    const farDist = distanceToEdgeRoute({ x: -1e308, y: 0 }, extremeCubicRoute);
    expect(Number.isNaN(farDist)).toBe(false);
    expect(farDist).toBe(Number.POSITIVE_INFINITY);

    const spanningExtremeCubic = {
      segments: [
        {
          kind: 'cubic' as const,
          start: { x: -1e308, y: 0 },
          control1: { x: -1e308, y: 0 },
          control2: { x: 1e308, y: 0 },
          end: { x: 1e308, y: 0 },
        },
      ],
      arrow: { tip: { x: 1e308, y: 0 }, left: { x: 1e308, y: 0 }, right: { x: 1e308, y: 0 } },
    };
    expect(distanceToEdgeRoute({ x: -1e308, y: 0 }, spanningExtremeCubic)).toBe(0);

    const spanningExtremeLine = {
      segments: [{ kind: 'line' as const, start: { x: -1e308, y: 0 }, end: { x: 1e308, y: 0 } }],
      arrow: { tip: { x: 1e308, y: 0 }, left: { x: 1e308, y: 0 }, right: { x: 1e308, y: 0 } },
    };
    expect(distanceToEdgeRoute({ x: 0, y: 0 }, spanningExtremeLine)).toBe(0);

    // Real finite routes at extreme coordinates queried from the opposite extreme must never yield NaN.
    const extremeVertStraight = routeEdge({
      strategy: 'straight',
      source: { x: 1e308, y: 0 },
      target: { x: 1e308, y: 100 },
    });
    expect(distanceToEdgeRoute({ x: -1e308, y: 0 }, extremeVertStraight)).toBe(Number.POSITIVE_INFINITY);

    const extremeHorizStraight = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 1e308 },
      target: { x: 100, y: 1e308 },
    });
    expect(distanceToEdgeRoute({ x: 0, y: -1e308 }, extremeHorizStraight)).toBe(Number.POSITIVE_INFINITY);

    const extremeVertBezier = routeEdge({
      strategy: 'bezier',
      source: { x: 1e308, y: 0 },
      target: { x: 1e308, y: 100 },
      sourceNormal: { x: 0, y: 1 },
      targetNormal: { x: 0, y: -1 },
    });
    expect(distanceToEdgeRoute({ x: -1e308, y: 0 }, extremeVertBezier)).toBe(Number.POSITIVE_INFINITY);
  });

  it('handles coinciding parallel stubs, large-padding/zero-bounds self-loops, and exotic path arrays without diagonals or backtracking', () => {
    const assertAxisAlignedNonBacktracking = (route: EdgeRouteResult) => {
      for (let i = 0; i < route.segments.length; i += 1) {
        const seg = route.segments[i]!;
        expect(seg.kind).toBe('line');
        if (seg.kind === 'line') {
          expect(seg.start.x === seg.end.x || seg.start.y === seg.end.y).toBe(true);
          if (i > 0) {
            const prev = route.segments[i - 1]!;
            if (prev.kind === 'line') {
              if (prev.start.x === prev.end.x && seg.start.x === seg.end.x) {
                expect((prev.end.y - prev.start.y) * (seg.end.y - seg.start.y)).toBeGreaterThan(0);
              }
              if (prev.start.y === prev.end.y && seg.start.y === seg.end.y) {
                expect((prev.end.x - prev.start.x) * (seg.end.x - seg.start.x)).toBeGreaterThan(0);
              }
            }
          }
        }
      }
    };

    // Perpendicular normals with coinciding stubs across both even (2) and odd (3) lane counts
    for (const strategy of ['orthogonal', 'orthogonal-avoid'] as const) {
      const lanes = [0, 1, 2].map((index) =>
        routeEdge({
          strategy,
          source: { x: 100, y: 100 },
          target: { x: 124, y: 124 },
          sourceNormal: { x: 1, y: 0 },
          targetNormal: { x: 0, y: -1 },
          parallel: { index, count: 3 },
        }),
      );
      for (const lane of lanes) assertAxisAlignedNonBacktracking(lane);
      expect(lanes[0]!.segments).not.toEqual(lanes[1]!.segments);
      expect(lanes[1]!.segments).not.toEqual(lanes[2]!.segments);
      expect(lanes[0]!.segments).not.toEqual(lanes[2]!.segments);

      // Identical same-side endpoints must never emit a backtracking spike on any lane (including middle lane)
      for (const index of [0, 1, 2]) {
        const samePt = routeEdge({
          strategy,
          source: { x: 100, y: 100 },
          target: { x: 100, y: 100 },
          sourceNormal: { x: 1, y: 0 },
          targetNormal: { x: 1, y: 0 },
          parallel: { index, count: 3 },
        });
        assertAxisAlignedNonBacktracking(samePt);
        expect(samePt.segments).toEqual([{ kind: 'line', start: { x: 100, y: 100 }, end: { x: 100, y: 100 } }]);
      }
    }

    // Opposing parallel stubs coinciding at exactly 2 * stubLength (48px)
    const avoidCoinciding0 = routeEdge({
      strategy: 'orthogonal-avoid',
      source: { x: 100, y: 100 },
      target: { x: 148, y: 100 },
      parallel: { index: 0, count: 2 },
    });
    const avoidCoinciding1 = routeEdge({
      strategy: 'orthogonal-avoid',
      source: { x: 100, y: 100 },
      target: { x: 148, y: 100 },
      parallel: { index: 1, count: 2 },
    });
    assertAxisAlignedNonBacktracking(avoidCoinciding0);
    assertAxisAlignedNonBacktracking(avoidCoinciding1);
    expect(avoidCoinciding0.labelPoint.y).not.toBe(avoidCoinciding1.labelPoint.y);

    // Self-loop with obstaclePadding >= exitDist on boundary-aligned ports
    const largePaddingLoop = routeEdge({
      strategy: 'orthogonal-avoid',
      source: { x: 220, y: 100 },
      target: { x: 100, y: 100 },
      sourceBounds: { x: 100, y: 100, width: 120, height: 60 },
      targetBounds: { x: 100, y: 100, width: 120, height: 60 },
      obstaclePadding: 40,
      isSelfLoop: true,
    });
    assertAxisAlignedNonBacktracking(largePaddingLoop);
    expect(largePaddingLoop.labelPoint.y).toBeLessThan(100);

    // Self-loop with zero-sized bounds
    const zeroBoundsLoop = routeEdge({
      strategy: 'orthogonal-avoid',
      source: { x: 100, y: 100 },
      target: { x: 100, y: 100 },
      sourceBounds: { x: 100, y: 100, width: 0, height: 0 },
      targetBounds: { x: 100, y: 100, width: 0, height: 0 },
      isSelfLoop: true,
    });
    assertAxisAlignedNonBacktracking(zeroBoundsLoop);
    expect(zeroBoundsLoop.bounds.width).toBeGreaterThan(0);
    expect(zeroBoundsLoop.bounds.height).toBeGreaterThan(0);

    // formatEdgeRouteSvgPath returns empty string for exotic Proxy lengths (-1, NaN, 0.5)
    for (const exoticLength of [-1, Number.NaN, 0.5]) {
      const proxySegments = new Proxy([] as EdgeRouteSegment[], {
        get(target, prop, receiver) {
          if (prop === 'length') return exoticLength;
          return Reflect.get(target, prop, receiver);
        },
      });
      expect(formatEdgeRouteSvgPath(proxySegments)).toBe('');
    }
  });

  it('produces strictly axis-aligned non-backtracking orthogonal self-loops for all normal pairs', () => {
    const nodeBounds = { x: 100, y: 100, width: 120, height: 60 };
    const cases = [
      {
        name: 'same-side distinct right ports',
        source: { x: 220, y: 115 },
        target: { x: 220, y: 145 },
        sourceNormal: { x: 1, y: 0 },
        targetNormal: { x: 1, y: 0 },
      },
      {
        name: 'same-side identical center',
        source: { x: 160, y: 130 },
        target: { x: 160, y: 130 },
        sourceNormal: { x: 1, y: 0 },
        targetNormal: { x: 1, y: 0 },
      },
      {
        name: 'same-side vertical identical',
        source: { x: 160, y: 160 },
        target: { x: 160, y: 160 },
        sourceNormal: { x: 0, y: 1 },
        targetNormal: { x: 0, y: 1 },
      },
      {
        name: 'adjacent right-to-top normals',
        source: { x: 220, y: 130 },
        target: { x: 160, y: 100 },
        sourceNormal: { x: 1, y: 0 },
        targetNormal: { x: 0, y: -1 },
      },
      {
        name: 'adjacent top-to-left normals',
        source: { x: 160, y: 100 },
        target: { x: 100, y: 130 },
        sourceNormal: { x: 0, y: -1 },
        targetNormal: { x: -1, y: 0 },
      },
    ] as const;

    for (const strategy of ['orthogonal', 'orthogonal-avoid'] as const) {
      for (const item of cases) {
        const route = routeEdge({
          strategy,
          source: item.source,
          target: item.target,
          sourceNormal: item.sourceNormal,
          targetNormal: item.targetNormal,
          sourceBounds: nodeBounds,
          targetBounds: nodeBounds,
          isSelfLoop: true,
        });
        expect(route.segments.length).toBeGreaterThanOrEqual(2);
        for (let i = 0; i < route.segments.length; i += 1) {
          const seg = route.segments[i]!;
          expect(seg.kind).toBe('line');
          if (seg.kind === 'line') {
            const axisAligned = seg.start.x === seg.end.x || seg.start.y === seg.end.y;
            expect(axisAligned).toBe(true);
            if (i > 0) {
              const prev = route.segments[i - 1]!;
              if (prev.kind === 'line') {
                const sameVertical = prev.start.x === prev.end.x && seg.start.x === seg.end.x;
                const sameHorizontal = prev.start.y === prev.end.y && seg.start.y === seg.end.y;
                // Must never reverse direction along the same line.
                if (sameVertical) {
                  expect((prev.end.y - prev.start.y) * (seg.end.y - seg.start.y)).toBeGreaterThan(0);
                }
                if (sameHorizontal) {
                  expect((prev.end.x - prev.start.x) * (seg.end.x - seg.start.x)).toBeGreaterThan(0);
                }
              }
            }
          }
        }
        expect(distanceToEdgeRoute(route.labelPoint, route)).toBeLessThan(1e-6);
      }
    }
  });

  it('routes orthogonal-avoid self-loops around obstacles placed directly above the node', () => {
    const nodeBounds = { x: 100, y: 100, width: 120, height: 60 };
    const aboveObstacle: EdgeRouteObstacle = { x: 110, y: 20, width: 100, height: 70 };

    const route = routeEdge({
      strategy: 'orthogonal-avoid',
      source: { x: 220, y: 130 },
      target: { x: 100, y: 130 },
      sourceBounds: nodeBounds,
      targetBounds: nodeBounds,
      obstacles: [aboveObstacle],
      isSelfLoop: true,
    });

    for (const seg of route.segments) {
      expect(segmentIntersectsRectInterior(seg, aboveObstacle)).toBe(false);
      expect(segmentIntersectsRectInterior(seg, nodeBounds)).toBe(false);
    }
    expect(distanceToEdgeRoute(route.labelPoint, route)).toBeLessThan(1e-6);
    const labelInsideObstacle =
      route.labelPoint.x > aboveObstacle.x &&
      route.labelPoint.x < aboveObstacle.x + aboveObstacle.width &&
      route.labelPoint.y > aboveObstacle.y &&
      route.labelPoint.y < aboveObstacle.y + aboveObstacle.height;
    expect(labelInsideObstacle).toBe(false);

    // Same-side identical center self-loop also avoids the obstacle above the node.
    const identicalLoop = routeEdge({
      strategy: 'orthogonal-avoid',
      source: { x: 160, y: 130 },
      target: { x: 160, y: 130 },
      sourceNormal: { x: 1, y: 0 },
      targetNormal: { x: 1, y: 0 },
      sourceBounds: nodeBounds,
      targetBounds: nodeBounds,
      obstacles: [aboveObstacle],
      isSelfLoop: true,
    });
    for (const seg of identicalLoop.segments) {
      expect(segmentIntersectsRectInterior(seg, aboveObstacle)).toBe(false);
    }
    expect(distanceToEdgeRoute(identicalLoop.labelPoint, identicalLoop)).toBeLessThan(1e-6);
  });

  it('separates parallel aligned orthogonal and orthogonal-avoid edges across normal orientations', () => {
    // Vertical aligned orthogonal parallel edges
    const vert0 = routeEdge({
      strategy: 'orthogonal',
      source: { x: 100, y: 100 },
      target: { x: 100, y: 300 },
      sourceNormal: { x: 0, y: 1 },
      targetNormal: { x: 0, y: -1 },
      parallel: { index: 0, count: 2 },
    });
    const vert1 = routeEdge({
      strategy: 'orthogonal',
      source: { x: 100, y: 100 },
      target: { x: 100, y: 300 },
      sourceNormal: { x: 0, y: 1 },
      targetNormal: { x: 0, y: -1 },
      parallel: { index: 1, count: 2 },
    });
    expect(vert0.labelPoint.x).not.toBe(vert1.labelPoint.x);

    // Reversed horizontal aligned orthogonal parallel edges
    const rev0 = routeEdge({
      strategy: 'orthogonal',
      source: { x: 300, y: 100 },
      target: { x: 100, y: 100 },
      sourceNormal: { x: -1, y: 0 },
      targetNormal: { x: 1, y: 0 },
      parallel: { index: 0, count: 2 },
    });
    const rev1 = routeEdge({
      strategy: 'orthogonal',
      source: { x: 300, y: 100 },
      target: { x: 100, y: 100 },
      sourceNormal: { x: -1, y: 0 },
      targetNormal: { x: 1, y: 0 },
      parallel: { index: 1, count: 2 },
    });
    expect(rev0.labelPoint.y).not.toBe(rev1.labelPoint.y);

    // Unobstructed horizontal orthogonal-avoid parallel edges
    const avoid0 = routeEdge({
      strategy: 'orthogonal-avoid',
      source: { x: 100, y: 100 },
      target: { x: 300, y: 100 },
      parallel: { index: 0, count: 2 },
    });
    const avoid1 = routeEdge({
      strategy: 'orthogonal-avoid',
      source: { x: 100, y: 100 },
      target: { x: 300, y: 100 },
      parallel: { index: 1, count: 2 },
    });
    expect(avoid0.labelPoint.y).not.toBe(avoid1.labelPoint.y);
    expect(avoid0.segments).not.toEqual(avoid1.segments);
  });

  it('reads each caller input property once and rejects sparse or exotic waypoint arrays', () => {
    const sparseWaypoints = [{ x: 10, y: 20 }];
    delete sparseWaypoints[0];
    expect(() =>
      routeEdge({
        strategy: 'straight',
        source: { x: 0, y: 0 },
        target: { x: 100, y: 0 },
        waypoints: sparseWaypoints,
      }),
    ).toThrow(EdgeRoutingError);

    const negativeLength = new Proxy([] as EdgeRoutePoint[], {
      get(target, prop, receiver) {
        if (prop === 'length') return -1;
        return Reflect.get(target, prop, receiver);
      },
    });
    expect(() =>
      routeEdge({
        strategy: 'straight',
        source: { x: 0, y: 0 },
        target: { x: 100, y: 0 },
        waypoints: negativeLength,
      }),
    ).toThrow(EdgeRoutingError);

    let boundsReads = 0;
    let parallelReads = 0;
    const result = routeEdge({
      strategy: 'orthogonal',
      source: { x: 0, y: 0 },
      target: { x: 200, y: 0 },
      get sourceBounds() {
        boundsReads += 1;
        if (boundsReads > 1) throw new Error('sourceBounds read more than once');
        return { x: -100, y: -30, width: 100, height: 60 };
      },
      get parallel() {
        parallelReads += 1;
        if (parallelReads > 1) throw new Error('parallel read more than once');
        return { index: 0, count: 2, spacing: 24 };
      },
    });
    expect(boundsReads).toBe(1);
    expect(parallelReads).toBe(1);
    expect(result.segments.length).toBeGreaterThanOrEqual(1);
  });
});
