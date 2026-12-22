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

  it('encloses cubic extrema and detects arrow triangle interiors across extreme large and small finite scales', () => {
    const assertBoundsEncloses = (route: EdgeRouteResult, point: EdgeRoutePoint) => {
      expect(point.x).toBeGreaterThanOrEqual(route.bounds.x);
      expect(point.x).toBeLessThanOrEqual(route.bounds.x + route.bounds.width);
      expect(point.y).toBeGreaterThanOrEqual(route.bounds.y);
      expect(point.y).toBeLessThanOrEqual(route.bounds.y + route.bounds.height);
    };

    // Large-scale cubic Bézier (discriminant b^2 - 4ac overflows without normalization)
    const largeBezier = routeEdge({
      strategy: 'bezier',
      source: { x: 0, y: 0 },
      target: { x: 1e156, y: 1e155 },
      sourceNormal: { x: 0, y: 1 },
      targetNormal: { x: 0, y: 1 },
      stubLength: 1e156,
    });
    assertBoundsEncloses(largeBezier, largeBezier.labelPoint);
    expect(largeBezier.bounds.height).toBeGreaterThan(1.5e156);

    // Near-MAX_VALUE cubic Bézier (raw quadratic discriminant overflows without normalization)
    const nearMaxBezier = routeEdge({
      strategy: 'bezier',
      source: { x: 0, y: 0 },
      target: { x: 1e307, y: 0 },
      sourceNormal: { x: 0, y: 1 },
      targetNormal: { x: 1, y: 0 },
    });
    assertBoundsEncloses(nearMaxBezier, nearMaxBezier.labelPoint);
    expect(nearMaxBezier.bounds.height).toBeGreaterThan(1e306);

    // Spanning near-MAX_VALUE cubic Bézier (raw control differences overflow MAX_VALUE and require half-scaling)
    const halfScaledBezier = routeEdge({
      strategy: 'bezier',
      source: { x: -1e308, y: 0 },
      target: { x: -1e308, y: 1e307 },
      sourceNormal: { x: 1, y: 0 },
      targetNormal: { x: 1, y: 0 },
      stubLength: 1e308,
      parallel: { index: 0, count: 3, spacing: 5e307 },
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
    assertBoundsEncloses(halfScaledBezier, halfScaledBezier.labelPoint);
    expect(halfScaledBezier.bounds.width).toBeGreaterThan(1e308);

    // Small-scale cubic Bézier (unscaled 1e-12 thresholds drop extrema without normalization)
    const smallBezier = routeEdge({
      strategy: 'bezier',
      source: { x: 0, y: 0 },
      target: { x: 1e-14, y: 5e-15 },
      sourceNormal: { x: 0, y: 1 },
      targetNormal: { x: 0, y: 1 },
      stubLength: 1e-14,
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
    assertBoundsEncloses(smallBezier, smallBezier.labelPoint);
    expect(smallBezier.bounds.height).toBeGreaterThan(1.9e-14);

    // Large-offset translated cubic Bézier (raw -p0 + 3*p1 - 3*p2 + p3 loses precision relative to small deltas)
    const offset = 1e14;
    const translatedBezier = routeEdge({
      strategy: 'bezier',
      source: { x: offset, y: offset },
      target: { x: offset + 0.1, y: offset },
      sourceNormal: { x: 0, y: 1 },
      targetNormal: { x: 1, y: 0 },
      stubLength: 0.05,
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
    assertBoundsEncloses(translatedBezier, translatedBezier.labelPoint);

    // Large-scale arrow triangle interior and exterior hit-testing
    const largeArrowRoute = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 1e160, y: 0 },
      arrowLength: 1e160,
      arrowHalfWidth: 5e159,
    });
    expect(distanceToEdgeRoute({ x: 5e159, y: 1e159 }, largeArrowRoute)).toBe(0);
    expect(distanceToEdgeRoute({ x: 1.5e160, y: 0 }, largeArrowRoute)).toBeCloseTo(5e159, -150);

    // Spanning near-MAX_VALUE arrow triangle interior hit-testing (requires half-scaling)
    const spanningArrowRoute = {
      segments: [{ kind: 'line' as const, start: { x: -1e308, y: 0 }, end: { x: 1e308, y: 0 } }],
      arrow: {
        tip: { x: 1e308, y: 0 },
        left: { x: -1e308, y: -1e308 },
        right: { x: -1e308, y: 1e308 },
      },
    };
    expect(distanceToEdgeRoute({ x: 0, y: 2e307 }, spanningArrowRoute)).toBe(0);
    expect(distanceToEdgeRoute({ x: -1e308, y: 1.5e308 }, spanningArrowRoute)).toBeGreaterThan(0);

    // Small-scale arrow triangle interior and exterior hit-testing (area underflows without normalization)
    const smallArrowRoute = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 1e-170, y: 0 },
      arrowLength: 1e-170,
      arrowHalfWidth: 5e-171,
    });
    expect(distanceToEdgeRoute({ x: 5e-171, y: 1e-171 }, smallArrowRoute)).toBe(0);
    expect(distanceToEdgeRoute({ x: 2e-170, y: 0 }, smallArrowRoute)).toBeGreaterThan(0);

    // Degenerate zero-area arrow triangles fall back to finite edge-segment distance (axis-aligned & diagonal collinear)
    const degenerateArrowRoute = {
      segments: [{ kind: 'line' as const, start: { x: 0, y: 0 }, end: { x: 100, y: 0 } }],
      arrow: {
        tip: { x: 100, y: 0 },
        left: { x: 90, y: 0 },
        right: { x: 80, y: 0 },
      },
    };
    expect(distanceToEdgeRoute({ x: 95, y: 0 }, degenerateArrowRoute)).toBe(0);
    expect(distanceToEdgeRoute({ x: 95, y: 7 }, degenerateArrowRoute)).toBeCloseTo(7, 6);
    expect(distanceToEdgeRoute({ x: 105, y: 0 }, degenerateArrowRoute)).toBeCloseTo(5, 6);

    const diagonalDegenerateArrowRoute = {
      segments: [{ kind: 'line' as const, start: { x: 95, y: 475 }, end: { x: 100, y: 500 } }],
      arrow: {
        tip: { x: 100, y: 500 },
        left: { x: 99, y: 495 },
        right: { x: 95, y: 475 },
      },
    };
    expect(distanceToEdgeRoute({ x: 97, y: 485 }, diagonalDegenerateArrowRoute)).toBeCloseTo(0, 12);
    expect(distanceToEdgeRoute({ x: 104, y: 520 }, diagonalDegenerateArrowRoute)).toBeCloseTo(Math.hypot(4, 20), 6);

    const straddlingDiagonalDegenerateArrowRoute = {
      segments: [{ kind: 'line' as const, start: { x: -5, y: -25 }, end: { x: 1, y: 5 } }],
      arrow: {
        tip: { x: 0, y: 0 },
        left: { x: -5, y: -25 },
        right: { x: 1, y: 5 },
      },
    };
    expect(distanceToEdgeRoute({ x: 2, y: 10 }, straddlingDiagonalDegenerateArrowRoute)).toBeCloseTo(
      Math.hypot(1, 5),
      6,
    );

    const largeDiagonalDegenerateArrowRoute = {
      segments: [{ kind: 'line' as const, start: { x: 0, y: 0 }, end: { x: 5e160, y: 2.5e161 } }],
      arrow: {
        tip: { x: 0, y: 0 },
        left: { x: 1e160, y: 5e160 },
        right: { x: 5e160, y: 2.5e161 },
      },
    };
    expect(distanceToEdgeRoute({ x: -4e160, y: -2e161 }, largeDiagonalDegenerateArrowRoute)).toBeCloseTo(
      Math.hypot(4e160, 2e161),
      -150,
    );

    // High-aspect-ratio arrows and extreme vertex-ratio collinear triangles (avoids isotropic subnormal flushing)
    const slenderInteriorRoute = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 1e307, y: 0 },
      arrowLength: 1e307,
      arrowHalfWidth: 1e-17,
    });
    expect(distanceToEdgeRoute({ x: 5e306, y: 1e-18 }, slenderInteriorRoute)).toBe(0);

    const slenderExteriorRoute = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 1e308, y: 0 },
      arrowLength: 1e308,
      arrowHalfWidth: 1e-15,
    });
    expect(distanceToEdgeRoute({ x: 5e307, y: 6e-16 }, slenderExteriorRoute)).toBeGreaterThan(0);

    const extremeRatioCollinearRoute = {
      segments: [{ kind: 'line' as const, start: { x: 0, y: 0 }, end: { x: 3 * 2 ** 995, y: 2 ** 995 } }],
      arrow: {
        tip: { x: 0, y: 0 },
        left: { x: 3 * 2 ** 995, y: 2 ** 995 },
        right: { x: 3 * 2 ** -80, y: 2 ** -80 },
      },
    };
    expect(
      distanceToEdgeRoute({ x: 3 * 2 ** 500, y: 2 ** 500 + 2 ** 490 }, extremeRatioCollinearRoute),
    ).toBeGreaterThan(0);
  });

  it('scale-normalizes computeRouteArrow and computeHandlesAndLabel across large diagonal, spanning, L-shaped, and subnormal routes', () => {
    // 1. Large diagonal route (0, 0) -> (1.5e308, 1.5e308): raw hypot overflows Infinity without max-norm scaling.
    const diagArrowLen = 1e307;
    const diagArrowHalf = 5e306;
    const diagRoute = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 1.5e308, y: 1.5e308 },
      targetNormal: { x: 0, y: -1 },
      arrowLength: diagArrowLen,
      arrowHalfWidth: diagArrowHalf,
      handleInset: 1e307,
    });
    const baseDiag = 1.5e308 - Math.SQRT1_2 * diagArrowLen;
    expect(diagRoute.arrow.tip).toEqual({ x: 1.5e308, y: 1.5e308 });
    expect(Math.abs(diagRoute.arrow.left.x - (baseDiag + Math.SQRT1_2 * diagArrowHalf))).toBeLessThan(1e294);
    expect(Math.abs(diagRoute.arrow.left.y - (baseDiag - Math.SQRT1_2 * diagArrowHalf))).toBeLessThan(1e294);
    expect(Math.abs(diagRoute.arrow.right.x - (baseDiag - Math.SQRT1_2 * diagArrowHalf))).toBeLessThan(1e294);
    expect(Math.abs(diagRoute.arrow.right.y - (baseDiag + Math.SQRT1_2 * diagArrowHalf))).toBeLessThan(1e294);
    expect(Math.abs(diagRoute.labelPoint.x - 7.5e307)).toBeLessThan(1e294);
    expect(Math.abs(diagRoute.labelPoint.y - 7.5e307)).toBeLessThan(1e294);

    // 2. Subnormal diagonal route (0, 0) -> (Number.MIN_VALUE, Number.MIN_VALUE): avoids sqrt(2) arrow oversizing.
    const subnormalRoute = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: Number.MIN_VALUE, y: Number.MIN_VALUE },
      arrowLength: 10,
      arrowHalfWidth: 5,
    });
    const subBase = -10 * Math.SQRT1_2;
    expect(subnormalRoute.arrow.left.x).toBeCloseTo(subBase + 5 * Math.SQRT1_2, 10);
    expect(subnormalRoute.arrow.left.y).toBeCloseTo(subBase - 5 * Math.SQRT1_2, 10);
    expect(subnormalRoute.arrow.right.x).toBeCloseTo(subBase - 5 * Math.SQRT1_2, 10);
    expect(subnormalRoute.arrow.right.y).toBeCloseTo(subBase + 5 * Math.SQRT1_2, 10);

    // 3. Large L-shaped waypoint route whose sum of span lengths (3e308) exceeds Number.MAX_VALUE.
    const lRoute = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 1.5e308, y: 1.5e308 },
      waypoints: [{ x: 1.5e308, y: 0 }],
      arrowLength: 1e307,
      arrowHalfWidth: 5e306,
      handleInset: 1e307,
    });
    expect(lRoute.labelPoint).toEqual({ x: 1.5e308, y: 0 });
    expect(Math.abs(lRoute.sourceHandle.x - 1e307)).toBeLessThan(1e294);
    expect(lRoute.sourceHandle.y).toBe(0);
    expect(lRoute.targetHandle.x).toBe(1.5e308);
    expect(Math.abs(lRoute.targetHandle.y - 1.4e308)).toBeLessThan(1e294);

    // 4. Huge first span followed by normal last span keeps targetHandle exact along the final span.
    const asymmetricLRoute = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 1.5e308, y: 100 },
      waypoints: [{ x: 1.5e308, y: 0 }],
      handleInset: 16,
      arrowLength: 10,
      arrowHalfWidth: 5,
    });
    expect(asymmetricLRoute.targetHandle).toEqual({ x: 1.5e308, y: 84 });
    expect(Math.abs(asymmetricLRoute.labelPoint.x - 7.5e307)).toBeLessThan(1e294);
    expect(asymmetricLRoute.labelPoint.y).toBe(0);

    // 5. Extreme spanning normal vectors normalize cleanly without overflow or subnormal distortion.
    const extremeNormalRoute = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 0, y: 0 },
      targetNormal: { x: 1.5e308, y: 1.5e308 },
      arrowLength: 10,
      arrowHalfWidth: 5,
    });
    expect(extremeNormalRoute.arrow.left.x).toBeCloseTo(10 * Math.SQRT1_2 - 5 * Math.SQRT1_2, 10);
    expect(extremeNormalRoute.arrow.left.y).toBeCloseTo(10 * Math.SQRT1_2 + 5 * Math.SQRT1_2, 10);

    // 6. Subnormal multi-segment route places labelPoint along true arc length (sqrt(2) vs 1), not distorted 1 vs 1.
    // Five (MIN_VALUE, MIN_VALUE) steps have true length 5*sqrt(2)*MIN_VALUE (~7.071*MIN_VALUE) vs distorted 5*MIN_VALUE;
    // paired with a 7*MIN_VALUE vertical leg, true arc midpoint stays on the diagonal (y < 5*MIN_VALUE) instead of y = 6*MIN_VALUE.
    const mv = Number.MIN_VALUE;
    const subnormalLRoute = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 5 * mv, y: 12 * mv },
      waypoints: [
        { x: mv, y: mv },
        { x: 2 * mv, y: 2 * mv },
        { x: 3 * mv, y: 3 * mv },
        { x: 4 * mv, y: 4 * mv },
        { x: 5 * mv, y: 5 * mv },
      ],
      arrowLength: 10,
      arrowHalfWidth: 5,
    });
    expect(subnormalLRoute.labelPoint.x).toBe(5 * mv);
    expect(subnormalLRoute.labelPoint.y).toBe(5 * mv);

    // 7. Large diagonal cubic Bézier with finite bounds (1.4e308 x 1.4e308) whose arc length (> 1.98e308) exceeds MAX_VALUE.
    // Without scaled arc-length summation, totalLength overflows Infinity and falls back to off-curve chord midpoint (0, 0).
    const largeDiagCubic = routeEdge({
      strategy: 'bezier',
      source: { x: -7e307, y: -7e307 },
      target: { x: 7e307, y: 7e307 },
      sourceNormal: { x: 1, y: 0 },
      targetNormal: { x: 0, y: -1 },
      stubLength: 0,
      arrowLength: 1e307,
      arrowHalfWidth: 5e306,
      handleInset: 1e307,
    });
    expect(largeDiagCubic.labelPoint.x).toBeGreaterThan(2e307);
    expect(largeDiagCubic.labelPoint.y).toBeLessThan(-2e307);
    expect(distanceToEdgeRoute(largeDiagCubic.labelPoint, largeDiagCubic)).toBeLessThan(1e294);
    expect(largeDiagCubic.sourceHandle).not.toEqual({ x: -7e307, y: -7e307 });
    expect(largeDiagCubic.targetHandle).not.toEqual({ x: 7e307, y: 7e307 });
    expect(distanceToEdgeRoute(largeDiagCubic.sourceHandle, largeDiagCubic)).toBeLessThan(1e294);
    expect(distanceToEdgeRoute(largeDiagCubic.targetHandle, largeDiagCubic)).toBeLessThan(1e294);

    // 8. Large diagonal straight route (-8e307, -8e307) -> (8e307, 8e307) (finite bounds, length 2.26e308 > MAX_VALUE).
    const largeSpanningDiag = routeEdge({
      strategy: 'straight',
      source: { x: -8e307, y: -8e307 },
      target: { x: 8e307, y: 8e307 },
      handleInset: 1e307,
      arrowLength: 1e307,
      arrowHalfWidth: 5e306,
    });
    expect(largeSpanningDiag.labelPoint).toEqual({ x: 0, y: 0 });
    expect(Math.abs(largeSpanningDiag.sourceHandle.x - (-8e307 + Math.SQRT1_2 * 1e307))).toBeLessThan(1e294);
    expect(Math.abs(largeSpanningDiag.targetHandle.x - (8e307 - Math.SQRT1_2 * 1e307))).toBeLessThan(1e294);
  });

  it('distanceToEdgeRoute avoids float64 absorption on spanning, endpoint-anchored, large-offset, and subnormal line segments', () => {
    // 1. Spanning diagonal (-4e307, -8e307) -> (4e307, 8e307) must not collapse far-off points to 0.
    const diag = routeEdge({
      strategy: 'straight',
      source: { x: -4e307, y: -8e307 },
      target: { x: 4e307, y: 8e307 },
    });
    expect(distanceToEdgeRoute({ x: 50, y: 100 }, diag)).toBe(0);
    expect(distanceToEdgeRoute({ x: 100, y: 50 }, diag)).toBeCloseTo(150 / Math.sqrt(5), 10);
    const farDist = distanceToEdgeRoute({ x: 1e100, y: -1e100 }, diag);
    expect(Math.abs(farDist - 3e100 / Math.sqrt(5)) / (3e100 / Math.sqrt(5))).toBeLessThan(1e-12);

    // 2. Endpoint-anchored extreme diagonal (-1e308, -1e308) -> (0, 0) preserves exact on-segment and off-segment distances.
    const anchored = routeEdge({
      strategy: 'straight',
      source: { x: -1e308, y: -1e308 },
      target: { x: 0, y: 0 },
    });
    expect(distanceToEdgeRoute({ x: -100, y: -100 }, anchored)).toBe(0);
    expect(distanceToEdgeRoute({ x: -200, y: -60 }, anchored)).toBeCloseTo(140 / Math.SQRT2, 10);
    expect(distanceToEdgeRoute({ x: 10, y: 10 }, anchored)).toBeCloseTo(10 * Math.SQRT2, 10);

    // 3. Large-offset and spanning diagonal segments preserve exact perpendicular distance.
    const offset = routeEdge({
      strategy: 'straight',
      source: { x: 1e12, y: 0 },
      target: { x: 1e12, y: 100 },
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
    expect(distanceToEdgeRoute({ x: 1e12, y: 50 }, offset)).toBe(0);
    expect(distanceToEdgeRoute({ x: 1e12 + 0.25, y: 50 }, offset)).toBe(0.25);
    expect(distanceToEdgeRoute({ x: 1e12 - 0.5, y: 50 }, offset)).toBe(0.5);

    const spanning1e16 = routeEdge({
      strategy: 'straight',
      source: { x: -1e16, y: -1e16 },
      target: { x: 1e16, y: 1e16 },
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
    expect(distanceToEdgeRoute({ x: 0, y: 4 }, spanning1e16)).toBeCloseTo(4 / Math.SQRT2, 10);

    // 4. Normal-range (<= 1e5) spanning/endpoint-anchored diagonals resist float64 absorption,
    // false misses on exact collinear points, and endpoint-order asymmetry.
    const fastSpanning = routeEdge({
      strategy: 'straight',
      source: { x: -1e5, y: -1e5 },
      target: { x: 1e5, y: 1e5 },
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
    const tinyOffsetDist = distanceToEdgeRoute({ x: 1e-12, y: -1e-12 }, fastSpanning);
    expect(Math.abs(tinyOffsetDist - Math.SQRT2 * 1e-12) / (Math.SQRT2 * 1e-12)).toBeLessThan(1e-12);

    const fastAnchored = routeEdge({
      strategy: 'straight',
      source: { x: -1e5, y: -1e5 },
      target: { x: 0, y: 0 },
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
    const pastEndpointDist = distanceToEdgeRoute({ x: 1e-12, y: 1e-12 }, fastAnchored);
    expect(Math.abs(pastEndpointDist - Math.SQRT2 * 1e-12) / (Math.SQRT2 * 1e-12)).toBeLessThan(1e-12);

    const fastCollinear = routeEdge({
      strategy: 'straight',
      source: { x: -5e4, y: -1e5 },
      target: { x: 0, y: 0 },
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
    expect(distanceToEdgeRoute({ x: -5e-11, y: -1e-10 }, fastCollinear)).toBe(0);

    const smallFwd = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 1e-6, y: 1e-6 },
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
    const smallRev = routeEdge({
      strategy: 'straight',
      source: { x: 1e-6, y: 1e-6 },
      target: { x: 0, y: 0 },
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
    const dFwd = distanceToEdgeRoute({ x: 1e-23, y: -1e-23 }, smallFwd);
    const dRev = distanceToEdgeRoute({ x: 1e-23, y: -1e-23 }, smallRev);
    expect(dRev).toBe(dFwd);
    expect(Math.abs(dFwd - Math.SQRT2 * 1e-23) / (Math.SQRT2 * 1e-23)).toBeLessThan(1e-12);

    // 5. Subnormal, zero-length degenerate, and non-finite inputs behave accurately.
    const subnormal = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 2e-320, y: 0 },
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
    expect(distanceToEdgeRoute({ x: 1e-320, y: 1e-320 }, subnormal)).toBe(1e-320);

    const zeroLen = routeEdge({
      strategy: 'straight',
      source: { x: 1e200, y: -1e200 },
      target: { x: 1e200, y: -1e200 },
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
    expect(distanceToEdgeRoute({ x: 1e200, y: -1e200 }, zeroLen)).toBe(0);
    expect(distanceToEdgeRoute({ x: 1e200, y: 0 }, zeroLen)).toBe(1e200);
    expect(distanceToEdgeRoute({ x: Number.NaN, y: 0 }, zeroLen)).toBe(Number.POSITIVE_INFINITY);

    const maxBoundary = routeEdge({
      strategy: 'straight',
      source: { x: -1e307, y: -Number.MAX_VALUE },
      target: { x: 1e308, y: -Number.MAX_VALUE },
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
    expect(distanceToEdgeRoute({ x: -1e16, y: 0 }, maxBoundary)).toBe(Number.MAX_VALUE);
  });

  it('avoids distanceToTriangle cross-sign absorption and finite overflow in orthogonal-avoid and route-edge directions', () => {
    // 1. Exact dyadic orientation sign rejects points strictly outside arrow triangles even when float64 products tie,
    //    and classifies strictly interior points accurately on spanning+subnormal triangles without half-scaling underflow.
    for (const scale of [2 ** 108, 2 ** 200]) {
      const tip = { x: 0, y: 0 };
      const left = { x: scale * (1 + 2 ** -51), y: scale * (1 + 2 ** -52) };
      const right = { x: 0, y: scale * 2 };
      const outside = { x: scale * (1 + 2 ** -52), y: scale };
      const expected = scale * 2 ** -104 * Math.SQRT1_2;
      const dist = distanceToEdgeRoute(outside, { segments: [], arrow: { tip, left, right } });
      expect(dist).toBeGreaterThan(0);
      expect(Math.abs(dist - expected) / expected).toBeLessThan(1e-12);
    }
    const spanningSubnormalArrow = {
      tip: { x: -1e308, y: 0 },
      left: { x: 1e308, y: 0 },
      right: { x: 0, y: 2e-323 },
    };
    expect(distanceToEdgeRoute({ x: 0, y: 5e-324 }, { segments: [], arrow: spanningSubnormalArrow })).toBe(0);
    expect(distanceToEdgeRoute({ x: 0, y: -5e-324 }, { segments: [], arrow: spanningSubnormalArrow })).toBe(5e-324);
    expect(
      distanceToEdgeRoute(
        { x: Number.NaN, y: 0 },
        { segments: [], arrow: { tip: { x: 0, y: 0 }, left: { x: 10, y: 10 }, right: { x: 0, y: 10 } } },
      ),
    ).toBe(Number.POSITIVE_INFINITY);

    // 2. orthogonal-avoid normalizes A* costs and turn-penalty floor across both intermediate (1e20) and extreme (1e308)
    //    scales so detours avoid obstacles without 180-degree backtracking.
    const tallObstacle = { x: 4e307, y: -6e307, width: 2e307, height: 1.2e308 };
    const tallDetour = routeEdge({
      strategy: 'orthogonal-avoid',
      source: { x: 0, y: 0 },
      target: { x: 1e308, y: 0 },
      sourceNormal: { x: 1, y: 0 },
      targetNormal: { x: -1, y: 0 },
      obstacles: [tallObstacle],
    });
    expect(tallDetour.segments.length).toBeGreaterThan(1);
    for (const segment of tallDetour.segments) {
      expect(segment.kind).toBe('line');
      if (segment.kind === 'line') {
        expect(segment.start.y === 0 && segment.end.y === 0 && segment.start.x < 4e307 && segment.end.x > 6e307).toBe(
          false,
        );
      }
    }
    expect(tallDetour.segments[0]).toEqual({ kind: 'line', start: { x: 0, y: 0 }, end: { x: 24, y: 0 } });
    expect(tallDetour.segments[1]).toEqual({ kind: 'line', start: { x: 24, y: 0 }, end: { x: 24, y: -6e307 } });

    const intermediateDetour = routeEdge({
      strategy: 'orthogonal-avoid',
      source: { x: 0, y: 0 },
      target: { x: 1e20, y: 0 },
      sourceNormal: { x: 1, y: 0 },
      targetNormal: { x: -1, y: 0 },
      obstacles: [{ x: 4e19, y: -6e19, width: 2e19, height: 1.2e20 }],
    });
    expect(intermediateDetour.segments[0]).toEqual({ kind: 'line', start: { x: 0, y: 0 }, end: { x: 24, y: 0 } });
    expect(intermediateDetour.segments[1]).toEqual({ kind: 'line', start: { x: 24, y: 0 }, end: { x: 24, y: -6e19 } });

    // 3. orthogonal-avoid preserves infinite overflow bounds for blocking while omitting non-finite grid lines,
    //    routing around the unobstructed finite side and sorting >36 distant spanning obstacles without NaN.
    const nearBoundaryObstacle = { x: 1.6e308, y: -5e306, width: 1.9e307, height: 1e307 };
    const paddedOverflowRoute = routeEdge({
      strategy: 'orthogonal-avoid',
      source: { x: 1.78e308, y: -3e307 },
      target: { x: 1.78e308, y: 3e307 },
      sourceNormal: { x: 0, y: 1 },
      targetNormal: { x: 0, y: -1 },
      obstacles: [nearBoundaryObstacle],
      obstaclePadding: 2e307,
    });
    expect(paddedOverflowRoute.segments.length).toBeGreaterThan(1);
    let crossedObstacleBandAtX: number | undefined;
    for (const segment of paddedOverflowRoute.segments) {
      expect(segment.kind).toBe('line');
      if (segment.kind === 'line') {
        expect(Number.isFinite(segment.start.x) && Number.isFinite(segment.end.x)).toBe(true);
        const minY = Math.min(segment.start.y, segment.end.y);
        const maxY = Math.max(segment.start.y, segment.end.y);
        if (segment.start.x === segment.end.x && minY < 2.5e307 && maxY > -2.5e307) {
          crossedObstacleBandAtX = segment.start.x;
        }
      }
    }
    expect(crossedObstacleBandAtX).toBeDefined();
    expect(crossedObstacleBandAtX!).toBeLessThanOrEqual(1.4e308);

    // Obstacle whose raw right edge itself overflows Number.MAX_VALUE must still block the right side and detour left.
    const rawOverflowRoute = routeEdge({
      strategy: 'orthogonal-avoid',
      source: { x: 1.78e308, y: -3e307 },
      target: { x: 1.78e308, y: 3e307 },
      sourceNormal: { x: 0, y: 1 },
      targetNormal: { x: 0, y: -1 },
      obstacles: [{ x: 1.7e308, y: -5e306, width: 2e307, height: 1e307 }],
      obstaclePadding: 0,
    });
    let rawOverflowCrossX: number | undefined;
    for (const segment of rawOverflowRoute.segments) {
      expect(segment.kind).toBe('line');
      if (segment.kind === 'line') {
        const minY = Math.min(segment.start.y, segment.end.y);
        const maxY = Math.max(segment.start.y, segment.end.y);
        if (segment.start.x === segment.end.x && minY < 5e306 && maxY > -5e306) {
          rawOverflowCrossX = segment.start.x;
        }
      }
    }
    expect(rawOverflowCrossX).toBeDefined();
    expect(rawOverflowCrossX!).toBeLessThanOrEqual(1.7e308);

    // Multi-leg detour near +MAX_VALUE keeps bounds finite by routing left instead of clamping to +MAX_VALUE.
    const multiLegNearBoundary = routeEdge({
      strategy: 'orthogonal-avoid',
      source: { x: 1.78e308, y: -3e307 },
      waypoints: [{ x: 1.78e308, y: 3e307 }],
      target: { x: -1e306, y: 3e307 },
      sourceNormal: { x: 0, y: 1 },
      targetNormal: { x: -1, y: 0 },
      obstacles: [nearBoundaryObstacle],
      obstaclePadding: 2e307,
    });
    expect(Number.isFinite(multiLegNearBoundary.bounds.width)).toBe(true);
    expect(Number.isFinite(multiLegNearBoundary.bounds.height)).toBe(true);

    const blockingLocalObstacle = { x: -1e308 + 5e306, y: -1e306, width: 1e306, height: 2e306 };
    const manyObstacles = [
      ...Array.from({ length: 38 }, (_, index) => ({ x: 1e308, y: index * 100, width: 10, height: 10 })),
      blockingLocalObstacle,
    ];
    const sortedObstacleRoute = routeEdge({
      strategy: 'orthogonal-avoid',
      source: { x: -1e308, y: 0 },
      target: { x: -1e308 + 1e307, y: 0 },
      sourceNormal: { x: 1, y: 0 },
      targetNormal: { x: -1, y: 0 },
      obstacles: manyObstacles,
    });
    expect(sortedObstacleRoute.segments.length).toBeGreaterThan(1);
    for (const segment of sortedObstacleRoute.segments) {
      expect(segment.kind).toBe('line');
      if (segment.kind === 'line') {
        const minX = Math.min(segment.start.x, segment.end.x);
        const maxX = Math.max(segment.start.x, segment.end.x);
        const minY = Math.min(segment.start.y, segment.end.y);
        const maxY = Math.max(segment.start.y, segment.end.y);
        const cutsLocal =
          maxX > blockingLocalObstacle.x &&
          minX < blockingLocalObstacle.x + blockingLocalObstacle.width &&
          maxY > blockingLocalObstacle.y &&
          minY < blockingLocalObstacle.y + blockingLocalObstacle.height;
        expect(cutsLocal).toBe(false);
      }
    }

    // 4. Parallel straight lanes, non-cardinal parallel bezier lanes, bezier waypoints, and large diagonal self-loops
    //    avoid hypot overflow on extreme coordinates.
    const straightLane0 = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 1.5e308, y: 1.5e308 },
      parallel: { index: 0, count: 2, spacing: 1e300 },
    });
    const straightLane1 = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 1.5e308, y: 1.5e308 },
      parallel: { index: 1, count: 2, spacing: 1e300 },
    });
    expect(straightLane0.labelPoint.x).toBeGreaterThan(7.5e307);
    expect(straightLane0.labelPoint.y).toBeLessThan(7.5e307);
    expect(straightLane1.labelPoint.x).toBeLessThan(7.5e307);
    expect(straightLane1.labelPoint.y).toBeGreaterThan(7.5e307);

    const bezierLane0 = routeEdge({
      strategy: 'bezier',
      source: { x: 0, y: 0 },
      target: { x: 1.5e308, y: 1.5e308 },
      sourceNormal: { x: 1, y: 1 },
      targetNormal: { x: -1, y: -1 },
      parallel: { index: 0, count: 2, spacing: 1e300 },
    });
    const bezierLane1 = routeEdge({
      strategy: 'bezier',
      source: { x: 0, y: 0 },
      target: { x: 1.5e308, y: 1.5e308 },
      sourceNormal: { x: 1, y: 1 },
      targetNormal: { x: -1, y: -1 },
      parallel: { index: 1, count: 2, spacing: 1e300 },
    });
    expect(bezierLane0.segments[0]?.kind).toBe('cubic');
    expect(bezierLane1.segments[0]?.kind).toBe('cubic');
    if (bezierLane0.segments[0]?.kind === 'cubic' && bezierLane1.segments[0]?.kind === 'cubic') {
      expect(bezierLane0.segments[0].control1.x).toBeGreaterThan(bezierLane1.segments[0].control1.x);
      expect(bezierLane0.segments[0].control1.y).toBeLessThan(bezierLane1.segments[0].control1.y);
    }

    const bezierWaypoints = routeEdge({
      strategy: 'bezier',
      source: { x: 0, y: 0 },
      target: { x: 1.5e308, y: 1.5e308 },
      waypoints: [{ x: 7.5e307, y: 7.5e307 }],
    });
    expect(bezierWaypoints.segments).toHaveLength(2);
    const firstCubic = bezierWaypoints.segments[0];
    const secondCubic = bezierWaypoints.segments[1];
    expect(firstCubic?.kind).toBe('cubic');
    expect(secondCubic?.kind).toBe('cubic');
    if (firstCubic?.kind === 'cubic' && secondCubic?.kind === 'cubic') {
      expect(firstCubic.control2.x).toBeLessThan(firstCubic.end.x);
      expect(firstCubic.control2.y).toBeLessThan(firstCubic.end.y);
      expect(secondCubic.control1.x).toBeGreaterThan(secondCubic.start.x);
      expect(secondCubic.control1.y).toBeGreaterThan(secondCubic.start.y);
    }

    const largeSelfLoop = routeEdge({
      strategy: 'bezier',
      source: { x: 0, y: 0 },
      target: { x: 0, y: 1.3e308 },
      sourceNormal: { x: -1, y: 0 },
      targetNormal: { x: 0, y: 1 },
      isSelfLoop: true,
      sourceBounds: { x: 0, y: 0, width: 1.3e308, height: 1.3e308 },
    });
    expect(largeSelfLoop.segments).toHaveLength(2);
    for (const segment of largeSelfLoop.segments) {
      expect(segment.kind).toBe('cubic');
      if (segment.kind === 'cubic') {
        expect(Number.isFinite(segment.control1.x) && Number.isFinite(segment.control1.y)).toBe(true);
        expect(Number.isFinite(segment.control2.x) && Number.isFinite(segment.control2.y)).toBe(true);
      }
    }
  });

  it('distanceToEdgeRoute preserves accuracy on spanning, collinear, anchored, and curved extreme cubic Bezier routes', () => {
    // 1. Spanning ±4e307 diagonal Bezier must not absorb large perpendicular offsets to 0.
    const diagMax = routeEdge({
      strategy: 'bezier',
      source: { x: -4e307, y: -4e307 },
      target: { x: 4e307, y: 4e307 },
      sourceNormal: { x: 1, y: 1 },
      targetNormal: { x: -1, y: -1 },
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
    const diagMaxDist = distanceToEdgeRoute({ x: 0, y: 1e290 }, diagMax);
    const diagMaxExpected = 1e290 / Math.SQRT2;
    expect(Math.abs(diagMaxDist - diagMaxExpected) / diagMaxExpected).toBeLessThan(1e-12);

    // 2. Spanning ±1e18 diagonal Bezier must not suffer float64 subtraction absorption or asymmetric ULP distortion.
    const diag1e18 = routeEdge({
      strategy: 'bezier',
      source: { x: -1e18, y: -1e18 },
      target: { x: 1e18, y: 1e18 },
      sourceNormal: { x: 1, y: 1 },
      targetNormal: { x: -1, y: -1 },
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
    expect(distanceToEdgeRoute({ x: 0, y: 10 }, diag1e18)).toBeCloseTo(10 / Math.SQRT2, 10);
    expect(distanceToEdgeRoute({ x: 0, y: 50 }, diag1e18)).toBeCloseTo(50 / Math.SQRT2, 10);

    // 3. Exact on-curve points on a collinear horizontal ±1e17 Bezier report exact 0 (no power-basis cancellation).
    const horiz1e17 = routeEdge({
      strategy: 'bezier',
      source: { x: -1e17, y: 0 },
      target: { x: 1e17, y: 0 },
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
    expect(distanceToEdgeRoute({ x: 3e16, y: 0 }, horiz1e17)).toBe(0);

    // 4. Endpoint-anchored 1e308 cubic preserves tiny perpendicular offsets without scale underflow.
    const anchored = {
      segments: [
        {
          kind: 'cubic' as const,
          start: { x: -1e308, y: 0 },
          control1: { x: -1e308, y: 0 },
          control2: { x: 0, y: 0 },
          end: { x: 0, y: 0 },
        },
      ],
      arrow: { tip: { x: 0, y: 0 }, left: { x: 0, y: 0 }, right: { x: 0, y: 0 } },
    };
    expect(distanceToEdgeRoute({ x: 0, y: 1e-20 }, anchored)).toBe(1e-20);
    expect(distanceToEdgeRoute({ x: 0, y: 5e-324 }, anchored)).toBe(5e-324);

    // 5. Non-monotonic collinear fold-back cubic tracks full folded range accurately.
    const folded = {
      segments: [
        {
          kind: 'cubic' as const,
          start: { x: 0, y: 0 },
          control1: { x: 1e18, y: 0 },
          control2: { x: -1e18, y: 0 },
          end: { x: 0, y: 0 },
        },
      ],
      arrow: { tip: { x: 0, y: 0 }, left: { x: 0, y: 0 }, right: { x: 0, y: 0 } },
    };
    expect(distanceToEdgeRoute({ x: 2e17, y: 0 }, folded)).toBe(0);
    expect(distanceToEdgeRoute({ x: 2e17, y: 10 }, folded)).toBe(10);

    // 6. General (non-collinear) curved spanning cubics at ±1e18 and ±1e307 avoid absorption and scaling underflow.
    const sCurve = {
      segments: [
        {
          kind: 'cubic' as const,
          start: { x: -1e18, y: 0 },
          control1: { x: -1e18, y: 1e18 },
          control2: { x: 1e18, y: -1e18 },
          end: { x: 1e18, y: 0 },
        },
      ],
      arrow: { tip: { x: 1e18, y: 0 }, left: { x: 1e18, y: 0 }, right: { x: 1e18, y: 0 } },
    };
    expect(distanceToEdgeRoute({ x: 0, y: 0 }, sCurve)).toBe(0);
    expect(distanceToEdgeRoute({ x: 10, y: 20 }, sCurve)).toBeCloseTo(Math.hypot(10, 20), 10);

    const sCurveHuge = {
      segments: [
        {
          kind: 'cubic' as const,
          start: { x: -1e307, y: 0 },
          control1: { x: -1e307, y: 1e307 },
          control2: { x: 1e307, y: -1e307 },
          end: { x: 1e307, y: 0 },
        },
      ],
      arrow: { tip: { x: 1e307, y: 0 }, left: { x: 1e307, y: 0 }, right: { x: 1e307, y: 0 } },
    };
    const hugeNormalDist = distanceToEdgeRoute({ x: 1e-10, y: 2e-10 }, sCurveHuge);
    const hugeNormalExpected = Math.hypot(1e-10, 2e-10);
    expect(Math.abs(hugeNormalDist - hugeNormalExpected) / hugeNormalExpected).toBeLessThan(1e-12);
    expect(distanceToEdgeRoute({ x: Number.NaN, y: 0 }, sCurveHuge)).toBe(Number.POSITIVE_INFINITY);

    // 7. Smooth parabola, monotonic inflection, and arches at extreme scale (2^900 / 2^1000 / 1e18) must isolate interior minima.
    const makeCubicRoute = (
      start: { x: number; y: number },
      control1: { x: number; y: number },
      control2: { x: number; y: number },
      end: { x: number; y: number },
    ) => ({
      segments: [{ kind: 'cubic' as const, start, control1, control2, end }],
      arrow: { tip: start, left: start, right: start },
    });

    const p900 = 2 ** 900;
    const p1000 = 2 ** 1000;
    const p1015 = 2 ** 1015;

    const smoothParabola = makeCubicRoute(
      { x: 3 * p900, y: -3 },
      { x: -p900, y: -1 },
      { x: -p900, y: 1 },
      { x: 3 * p900, y: 3 },
    );
    expect(distanceToEdgeRoute({ x: 0, y: 0 }, smoothParabola)).toBe(0);
    expect(distanceToEdgeRoute({ x: -10, y: 0 }, smoothParabola)).toBeCloseTo(10, 12);

    const monotonicInflection = makeCubicRoute(
      { x: -p900, y: -3 },
      { x: p900, y: -1 },
      { x: -p900, y: 1 },
      { x: p900, y: 3 },
    );
    expect(distanceToEdgeRoute({ x: 0, y: 0 }, monotonicInflection)).toBe(0);
    expect(distanceToEdgeRoute({ x: 0, y: 5 }, monotonicInflection)).toBeCloseTo(5, 12);

    const arch2p1000 = makeCubicRoute(
      { x: -3, y: 3 * p1000 },
      { x: -1, y: -p1000 },
      { x: 1, y: -p1000 },
      { x: 3, y: 3 * p1000 },
    );
    expect(distanceToEdgeRoute({ x: 0, y: 0 }, arch2p1000)).toBe(0);

    const arch1e18 = makeCubicRoute({ x: -3, y: 3e18 }, { x: -1, y: -1e18 }, { x: 1, y: -1e18 }, { x: 3, y: 3e18 });
    expect(distanceToEdgeRoute({ x: 0, y: 0 }, arch1e18)).toBe(0);

    // 8. Dyadic (t = 1/2) and non-dyadic (t = 1/3) cusps at extreme scale resolve interior hit & offset distances accurately.
    for (const scale of [p900, p1015]) {
      const dyadicCusp = makeCubicRoute(
        { x: scale, y: 3 * scale },
        { x: -scale, y: -scale },
        { x: scale, y: -scale },
        { x: -scale, y: 3 * scale },
      );
      expect(distanceToEdgeRoute({ x: 0, y: 0 }, dyadicCusp)).toBe(0);
      expect(distanceToEdgeRoute({ x: 0, y: -1 }, dyadicCusp)).toBeCloseTo(1, 12);

      const nonDyadicCusp = makeCubicRoute(
        { x: -scale, y: scale },
        { x: 2 * scale, y: -scale },
        { x: -4 * scale, y: 0 },
        { x: 8 * scale, y: 4 * scale },
      );
      expect(distanceToEdgeRoute({ x: 0, y: 0 }, nonDyadicCusp)).toBe(0);
      expect(distanceToEdgeRoute({ x: 0, y: -1 }, nonDyadicCusp)).toBeCloseTo(1, 12);
    }

    const cusp1e306NonDyadic = makeCubicRoute(
      { x: -1e306, y: 1e306 },
      { x: 2e306, y: -1e306 },
      { x: -4e306, y: 0 },
      { x: 8e306, y: 4e306 },
    );
    expect(distanceToEdgeRoute({ x: 0, y: 0 }, cusp1e306NonDyadic)).toBe(0);

    // 9. Non-collinear endpoint-anchored 1e308 cubics preserve precision near both t = 1 and t = 0 (reversed).
    const anchoredNonCollinear = makeCubicRoute(
      { x: -1e308, y: 0 },
      { x: -1e308, y: 1e308 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    );
    const anchoredNonCollinearRev = makeCubicRoute(
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: -1e308, y: 1e308 },
      { x: -1e308, y: 0 },
    );
    for (const offset of [1e-20, 2 ** -500]) {
      const expected = offset / Math.SQRT2;
      const dFwd = distanceToEdgeRoute({ x: -offset, y: 0 }, anchoredNonCollinear);
      const dRev = distanceToEdgeRoute({ x: -offset, y: 0 }, anchoredNonCollinearRev);
      expect(Math.abs(dFwd - expected) / expected).toBeLessThan(1e-12);
      expect(Math.abs(dRev - expected) / expected).toBeLessThan(1e-12);
    }

    // 10. Extreme near-0 / near-1 roots (t ~ 2^-1690) converge accurately in both orientations.
    const nearZeroCurve = makeCubicRoute(
      { x: 0, y: 0 },
      { x: 1e308, y: 0 },
      { x: 1e308, y: 0 },
      { x: 1e308, y: 1e308 },
    );
    const nearOneCurve = makeCubicRoute({ x: 1e308, y: 1e308 }, { x: 1e308, y: 0 }, { x: 1e308, y: 0 }, { x: 0, y: 0 });
    expect(Math.abs(distanceToEdgeRoute({ x: 1e-200, y: 1e-200 }, nearZeroCurve) - 1e-200) / 1e-200).toBeLessThan(
      1e-12,
    );
    expect(Math.abs(distanceToEdgeRoute({ x: 1e-200, y: 1e-200 }, nearOneCurve) - 1e-200) / 1e-200).toBeLessThan(1e-12);

    // 11. Asymmetric collinear fold-backs preserve tiny extrema near both t = 0 and t = 1 without cancellation.
    const foldNearZero = makeCubicRoute({ x: 0, y: 0 }, { x: 1e100, y: 0 }, { x: -1e308, y: 0 }, { x: -1e308, y: 0 });
    const foldNearOne = makeCubicRoute({ x: -1e308, y: 0 }, { x: -1e308, y: 0 }, { x: 1e100, y: 0 }, { x: 0, y: 0 });
    const foldMax = (3e100 / 12) * (3e100 / 1e308);
    expect(foldMax).toBeGreaterThan(7e-109);
    expect(distanceToEdgeRoute({ x: foldMax, y: 0 }, foldNearZero)).toBeLessThan(1e-120);
    expect(distanceToEdgeRoute({ x: foldMax, y: 0 }, foldNearOne)).toBeLessThan(1e-120);
    expect(Math.abs(distanceToEdgeRoute({ x: 2 * foldMax, y: 0 }, foldNearZero) - foldMax) / foldMax).toBeLessThan(
      1e-12,
    );
    expect(Math.abs(distanceToEdgeRoute({ x: 2 * foldMax, y: 0 }, foldNearOne) - foldMax) / foldMax).toBeLessThan(
      1e-12,
    );

    // 11b. Large-scale collinear fold-backs with non-dyadic rational (t* = 1/3, 2/3) and irrational extrema (horizontal & diagonal).
    for (const scale of [2 ** 18, 2 ** 300, p1000]) {
      const colDeg1 = makeCubicRoute({ x: -scale, y: 0 }, { x: scale, y: 0 }, { x: 0, y: 0 }, { x: -4 * scale, y: 0 });
      const colDeg1Rev = makeCubicRoute(
        { x: -4 * scale, y: 0 },
        { x: 0, y: 0 },
        { x: scale, y: 0 },
        { x: -scale, y: 0 },
      );
      expect(distanceToEdgeRoute({ x: 0, y: 0 }, colDeg1)).toBe(0);
      expect(distanceToEdgeRoute({ x: 0, y: 1 }, colDeg1)).toBe(1);
      expect(distanceToEdgeRoute({ x: 0, y: 1e-100 }, colDeg1)).toBe(1e-100);
      expect(distanceToEdgeRoute({ x: 0, y: 0 }, colDeg1Rev)).toBe(0);
      expect(distanceToEdgeRoute({ x: 0, y: 1 }, colDeg1Rev)).toBe(1);

      const colDeg2 = makeCubicRoute(
        { x: -3 * scale, y: 0 },
        { x: 2 * scale, y: 0 },
        { x: 4 * scale, y: 0 },
        { x: -24 * scale, y: 0 },
      );
      const colDeg2Rev = makeCubicRoute(
        { x: -24 * scale, y: 0 },
        { x: 4 * scale, y: 0 },
        { x: 2 * scale, y: 0 },
        { x: -3 * scale, y: 0 },
      );
      const colDeg2Diag = makeCubicRoute(
        { x: -3 * scale, y: -3 * scale },
        { x: 2 * scale, y: 2 * scale },
        { x: 4 * scale, y: 4 * scale },
        { x: -24 * scale, y: -24 * scale },
      );
      expect(distanceToEdgeRoute({ x: 0, y: 0 }, colDeg2)).toBe(0);
      expect(distanceToEdgeRoute({ x: 0, y: 1 }, colDeg2)).toBe(1);
      expect(distanceToEdgeRoute({ x: 0, y: 0 }, colDeg2Rev)).toBe(0);
      expect(distanceToEdgeRoute({ x: 0, y: 0 }, colDeg2Diag)).toBe(0);
    }

    const colIrrational = makeCubicRoute(
      { x: -p1000, y: 0 },
      { x: p1000, y: 0 },
      { x: 1, y: 0 },
      { x: -4 * p1000, y: 0 },
    );
    const colIrrationalRev = makeCubicRoute(
      { x: -4 * p1000, y: 0 },
      { x: 1, y: 0 },
      { x: p1000, y: 0 },
      { x: -p1000, y: 0 },
    );
    expect(distanceToEdgeRoute({ x: 0, y: 0 }, colIrrational)).toBe(0);
    expect(distanceToEdgeRoute({ x: 0, y: 1 }, colIrrational)).toBe(1);
    expect(distanceToEdgeRoute({ x: 2 / 9, y: 0 }, colIrrational)).toBeLessThan(1e-15);
    expect(distanceToEdgeRoute({ x: 0, y: 0 }, colIrrationalRev)).toBe(0);
    expect(distanceToEdgeRoute({ x: 0, y: 1 }, colIrrationalRev)).toBe(1);

    // 11c. Near-orthogonal extreme endpoint root (estShift > EXACT_CUBIC_MAX_SHIFT) clamps scale jump cleanly.
    const p1020 = 2 ** 1020;
    const nearOrthoRev = makeCubicRoute(
      { x: p1020, y: p1020 },
      { x: Number.MIN_VALUE, y: p1020 },
      { x: Number.MIN_VALUE, y: p1020 },
      { x: 0, y: 0 },
    );
    const nearOrthoFwd = makeCubicRoute(
      { x: 0, y: 0 },
      { x: Number.MIN_VALUE, y: p1020 },
      { x: Number.MIN_VALUE, y: p1020 },
      { x: p1020, y: p1020 },
    );
    expect(distanceToEdgeRoute({ x: Number.MIN_VALUE, y: 0 }, nearOrthoRev)).toBe(Number.MIN_VALUE);
    expect(distanceToEdgeRoute({ x: Number.MIN_VALUE, y: 0 }, nearOrthoFwd)).toBe(Number.MIN_VALUE);

    // 12. High second-derivative (B''-dominated) cubic maintains full double precision at stationary minimum.
    const accelDominated = makeCubicRoute(
      { x: 0, y: 0 },
      { x: 2 ** 10, y: 0 },
      { x: 2 ** 11, y: 2 ** 77 },
      { x: 3 * 2 ** 10, y: 3 * 2 ** 77 },
    );
    const accelDist = distanceToEdgeRoute({ x: 1, y: 0 }, accelDominated);
    const tStarApprox = Math.cbrt(512 / (3 * 2 ** 154));
    const accelExpected = Math.hypot(1 - 3072 * tStarApprox, 3 * 2 ** 77 * tStarApprox * tStarApprox);
    expect(Math.abs(accelDist - accelExpected)).toBeLessThan(1e-15);
  });

  it('routeEdge rejects unsafe integers for parallel.count and parallel.index regardless of spacing', () => {
    for (const parallel of [
      { index: 0, count: 1e308, spacing: 0 },
      { index: 0, count: 1e308, spacing: 24 },
      { index: 0, count: Number.MAX_SAFE_INTEGER + 1, spacing: 0 },
      { index: 0, count: Number.MAX_SAFE_INTEGER + 3, spacing: 24 },
      { index: Number.MAX_SAFE_INTEGER + 1, count: Number.MAX_SAFE_INTEGER + 2, spacing: 0 },
      { index: Number.MAX_SAFE_INTEGER + 1, count: 2, spacing: 0 },
      { index: -1e20, count: 2, spacing: 0 },
    ]) {
      let caught: unknown;
      try {
        routeEdge({
          strategy: 'straight',
          source: { x: 0, y: 0 },
          target: { x: 100, y: 0 },
          parallel,
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(EdgeRoutingError);
      expect(caught).toMatchObject({ code: 'INVALID_ROUTE_INPUT' });
    }

    // Upper safe-integer boundary remains accepted when spacing is 0 (no coordinate overflow).
    const safeUpper = routeEdge({
      strategy: 'straight',
      source: { x: 0, y: 0 },
      target: { x: 100, y: 0 },
      parallel: { index: Number.MAX_SAFE_INTEGER - 1, count: Number.MAX_SAFE_INTEGER, spacing: 0 },
    });
    expect(safeUpper.segments).toHaveLength(1);
    expect(safeUpper.segments[0]).toMatchObject({
      kind: 'line',
      start: { x: 0, y: 0 },
      end: { x: 100, y: 0 },
    });
  });
});
