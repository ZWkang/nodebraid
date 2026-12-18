import { describe, expect, it } from 'bun:test';

import type {
  EdgeRouteInput,
  EdgeRoutePoint,
  EdgeRouteResult,
  EdgeRouteSegment,
  EdgeRoutingErrorCode,
  EdgeRoutingStrategy,
} from '../src';

describe('@nodebraid/edge-routing types', () => {
  it('exposes renderer-agnostic structural routing contracts', () => {
    const strategies: readonly EdgeRoutingStrategy[] = ['straight', 'orthogonal', 'bezier', 'orthogonal-avoid'];
    // @ts-expect-error Unsupported strategy must be rejected at compile time.
    const badStrategy: EdgeRoutingStrategy = 'curved';
    const point: EdgeRoutePoint = { x: 1, y: 2 };
    const input: EdgeRouteInput = {
      strategy: strategies[0]!,
      source: point,
      target: { x: 10, y: 20 },
      waypoints: [{ x: 5, y: 10 }],
    };
    const errorCodes: readonly EdgeRoutingErrorCode[] = ['INVALID_ROUTE_INPUT', 'NON_FINITE_ROUTE'];

    const segmentCheck = (segment: EdgeRouteSegment): EdgeRoutePoint =>
      segment.kind === 'line' ? segment.end : segment.control2;

    const assertResultShape = (result: EdgeRouteResult) => {
      const _b: number = result.bounds.width;
      const _l: number = result.labelPoint.x;
      const _s: number = result.sourceHandle.y;
      const _t: number = result.targetHandle.y;
      return [_b, _l, _s, _t];
    };

    expect(strategies).toHaveLength(4);
    expect(badStrategy).toBeDefined();
    expect(input.strategy).toBe('straight');
    expect(errorCodes).toHaveLength(2);
    expect(typeof segmentCheck).toBe('function');
    expect(typeof assertResultShape).toBe('function');
  });
});
