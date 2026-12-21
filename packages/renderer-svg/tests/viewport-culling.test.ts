import { describe, expect, test } from 'bun:test';

import { edgeId, nodeId } from '@nodebraid/kernel';
import { validateConfig } from '../src/svg-config';
import { translateEdgeForDrag } from '../src/svg-projection';
import { SvgRendererError } from '../src/svg-renderer-error';
import {
  computeCullingWorldBounds,
  createVisibleEdgeIdLookup,
  worldBoundsEqual,
  worldBoundsIntersect,
} from '../src/viewport-culling';

function createFakeSvgTarget(): SVGSVGElement {
  class FakeSVGSVGElement {}
  const target = new FakeSVGSVGElement() as unknown as Record<string, unknown>;
  target.ownerDocument = {
    defaultView: {
      SVGSVGElement: FakeSVGSVGElement,
    },
  };
  return target as unknown as SVGSVGElement;
}

describe('viewportCulling config validation', () => {
  test('defaults to disabled when omitted and normalizes valid configs', () => {
    const target = createFakeSvgTarget();
    expect(validateConfig({ target }).viewportCulling).toEqual({ enabled: false });
    expect(validateConfig({ target, viewportCulling: { enabled: false } }).viewportCulling).toEqual({
      enabled: false,
    });
    expect(validateConfig({ target, viewportCulling: { enabled: false, overscan: 0 } }).viewportCulling).toEqual({
      enabled: false,
    });
    expect(validateConfig({ target, viewportCulling: { enabled: true } }).viewportCulling).toEqual({
      enabled: true,
      overscan: 120,
    });
    const zeroOverscan = validateConfig({ target, viewportCulling: { enabled: true, overscan: -0 } }).viewportCulling;
    expect(zeroOverscan).toEqual({ enabled: true, overscan: 0 });
    expect(zeroOverscan.enabled && Object.is(zeroOverscan.overscan, 0)).toBeTrue();
    expect(validateConfig({ target, viewportCulling: { enabled: true, overscan: 240.5 } }).viewportCulling).toEqual({
      enabled: true,
      overscan: 240.5,
    });
  });

  test('rejects malformed viewportCulling objects, unknown fields, and invalid values even when disabled', () => {
    const target = createFakeSvgTarget();
    const cases: readonly Readonly<{
      readonly label: string;
      readonly viewportCulling: unknown;
      readonly field: string;
    }>[] = [
      { label: 'null', viewportCulling: null, field: 'viewportCulling' },
      { label: 'boolean', viewportCulling: true, field: 'viewportCulling' },
      { label: 'array', viewportCulling: [], field: 'viewportCulling' },
      { label: 'missing enabled', viewportCulling: {}, field: 'viewportCulling.enabled' },
      { label: 'string enabled', viewportCulling: { enabled: 'true' }, field: 'viewportCulling.enabled' },
      {
        label: 'negative overscan',
        viewportCulling: { enabled: true, overscan: -1 },
        field: 'viewportCulling.overscan',
      },
      {
        label: 'negative overscan when disabled',
        viewportCulling: { enabled: false, overscan: -0.01 },
        field: 'viewportCulling.overscan',
      },
      {
        label: 'NaN overscan',
        viewportCulling: { enabled: true, overscan: Number.NaN },
        field: 'viewportCulling.overscan',
      },
      {
        label: 'Infinity overscan',
        viewportCulling: { enabled: true, overscan: Number.POSITIVE_INFINITY },
        field: 'viewportCulling.overscan',
      },
      {
        label: 'string overscan',
        viewportCulling: { enabled: true, overscan: '120' },
        field: 'viewportCulling.overscan',
      },
      {
        label: 'unknown key',
        viewportCulling: { enabled: true, margin: 60 },
        field: 'viewportCulling.margin',
      },
      {
        label: 'unknown key when disabled',
        viewportCulling: { enabled: false, margin: 60 },
        field: 'viewportCulling.margin',
      },
      {
        label: 'symbol key',
        viewportCulling: { enabled: true, [Symbol('extra')]: 1 },
        field: 'viewportCulling.[symbol]',
      },
    ];

    for (const testCase of cases) {
      let caught: unknown;
      try {
        validateConfig({ target, viewportCulling: testCase.viewportCulling as never });
      } catch (error) {
        caught = error;
      }
      expect(caught, testCase.label).toBeInstanceOf(SvgRendererError);
      expect(caught, testCase.label).toMatchObject({
        code: 'INVALID_CONFIG',
        details: { field: testCase.field },
      });
    }
  });

  test('reads viewportCulling, enabled, and overscan once at the boundary', () => {
    const target = createFakeSvgTarget();
    const counts = { viewportCulling: 0, enabled: 0, overscan: 0 };
    const viewportCullingObj = Object.defineProperties(
      {},
      {
        enabled: {
          enumerable: true,
          get() {
            counts.enabled += 1;
            return counts.enabled === 1 ? true : 'corrupted';
          },
        },
        overscan: {
          enumerable: true,
          get() {
            counts.overscan += 1;
            return counts.overscan === 1 ? 80 : -999;
          },
        },
      },
    );
    const config = Object.defineProperties(
      { target },
      {
        viewportCulling: {
          enumerable: true,
          get() {
            counts.viewportCulling += 1;
            return counts.viewportCulling === 1 ? viewportCullingObj : null;
          },
        },
      },
    );
    const validated = validateConfig(config as never);
    expect(counts).toEqual({ viewportCulling: 1, enabled: 1, overscan: 1 });
    expect(validated.viewportCulling).toEqual({ enabled: true, overscan: 80 });
  });
});

describe('culling world bounds math', () => {
  test('expands visible world rect by overscan / zoom across zoom levels and offsets', () => {
    expect(computeCullingWorldBounds({ x: 0, y: 0, zoom: 1 }, { width: 400, height: 300 }, 120)).toEqual({
      minX: -120,
      minY: -120,
      maxX: 520,
      maxY: 420,
    });
    expect(computeCullingWorldBounds({ x: 0, y: 0, zoom: 2 }, { width: 400, height: 300 }, 120)).toEqual({
      minX: -60,
      minY: -60,
      maxX: 260,
      maxY: 210,
    });
    expect(computeCullingWorldBounds({ x: -200, y: 100, zoom: 0.5 }, { width: 400, height: 300 }, 120)).toEqual({
      minX: 160,
      minY: -440,
      maxX: 1440,
      maxY: 640,
    });
    const zeroOverscan = computeCullingWorldBounds({ x: 0, y: 0, zoom: 1 }, { width: 400, height: 300 }, 0);
    expect(zeroOverscan).toEqual({ minX: 0, minY: 0, maxX: 400, maxY: 300 });
    expect(Object.is(zeroOverscan.minX, 0)).toBeTrue();
    expect(Object.is(zeroOverscan.minY, 0)).toBeTrue();
  });

  test('clamps extreme coordinates and tiny zoom to finite ordered WorldBounds', () => {
    const cases = [
      computeCullingWorldBounds({ x: 0, y: 0, zoom: 1e-308 }, { width: 400, height: 300 }, 120),
      computeCullingWorldBounds({ x: -1e308, y: -1e308, zoom: 0.5 }, { width: 400, height: 300 }, 120),
      computeCullingWorldBounds({ x: 1e308, y: 1e308, zoom: 0.5 }, { width: 400, height: 300 }, 120),
      computeCullingWorldBounds(
        { x: -Number.MAX_VALUE, y: Number.MAX_VALUE, zoom: 2 },
        { width: 400, height: 300 },
        120,
      ),
      computeCullingWorldBounds({ x: 0, y: 0, zoom: 2 }, { width: 400, height: 300 }, Number.MAX_VALUE),
    ];
    for (const bounds of cases) {
      expect(Number.isFinite(bounds.minX)).toBeTrue();
      expect(Number.isFinite(bounds.minY)).toBeTrue();
      expect(Number.isFinite(bounds.maxX)).toBeTrue();
      expect(Number.isFinite(bounds.maxY)).toBeTrue();
      expect(bounds.minX <= bounds.maxX).toBeTrue();
      expect(bounds.minY <= bounds.maxY).toBeTrue();
    }
  });

  test('checks closed-interval intersection, equality, and visible edge lookup', () => {
    const rect = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
    expect(worldBoundsEqual(rect, { minX: 0, minY: 0, maxX: 100, maxY: 100 })).toBeTrue();
    expect(worldBoundsEqual(rect, undefined)).toBeFalse();
    expect(worldBoundsEqual(undefined, undefined)).toBeTrue();
    expect(worldBoundsIntersect(rect, { minX: 100, minY: 100, maxX: 150, maxY: 150 })).toBeTrue();
    expect(worldBoundsIntersect(rect, { minX: 101, minY: 0, maxX: 150, maxY: 50 })).toBeFalse();
    expect(worldBoundsIntersect(rect, { minX: -500, minY: 50, maxX: 500, maxY: 50 })).toBeTrue();

    const e1 = edgeId('e-1');
    const e2 = edgeId('e-2');
    const e3 = edgeId('e-3');
    const dummy = {} as SVGElement;
    const lookup = createVisibleEdgeIdLookup(
      new Map([
        [e3, dummy],
        [e1, dummy],
      ]),
      new Map([[e2, dummy]]),
      new Set([e1]),
    );
    expect(lookup.size).toBe(2);
    expect(lookup.has(e1)).toBeFalse();
    expect(lookup.has(e2)).toBeTrue();
    expect(lookup.has(e3)).toBeTrue();
    expect(lookup.toSortedIds()).toEqual([e2, e3]);
  });

  test('avoids tiny-zoom NaN collapse and huge-zoom subnormal 1/zoom precision drift', () => {
    expect(computeCullingWorldBounds({ x: -100, y: -100, zoom: 1e-307 }, { width: 800, height: 600 }, 120)).toEqual({
      minX: -Number.MAX_VALUE,
      minY: -Number.MAX_VALUE,
      maxX: Number.MAX_VALUE,
      maxY: Number.MAX_VALUE,
    });
    expect(computeCullingWorldBounds({ x: 1000, y: 1000, zoom: 1e-307 }, { width: 800, height: 600 }, 120)).toEqual({
      minX: -Number.MAX_VALUE,
      minY: -Number.MAX_VALUE,
      maxX: -Number.MAX_VALUE,
      maxY: -Number.MAX_VALUE,
    });
    expect(
      computeCullingWorldBounds(
        { x: -Number.MAX_VALUE, y: -Number.MAX_VALUE, zoom: Number.MAX_VALUE },
        { width: 800, height: 600 },
        0,
      ),
    ).toEqual({ minX: 1, minY: 1, maxX: 1, maxY: 1 });
    expect(
      computeCullingWorldBounds({ x: -1.5e308, y: 1.5e308, zoom: 2 }, { width: 1.5e308, height: 0 }, 1e308),
    ).toEqual({
      minX: 2.5e307,
      minY: -1.25e308,
      maxX: Number.MAX_VALUE,
      maxY: -2.5e307,
    });
  });

  test('translateEdgeForDrag handles spanning endpoint drags and clamps overflowing waypoints', () => {
    const a = nodeId('a');
    const b = nodeId('b');
    const edge = {
      id: edgeId('e1'),
      type: 'flow',
      source: { nodeId: a },
      target: { nodeId: b },
      waypoints: [
        { x: -1e308, y: -1e308 },
        { x: 0, y: 1e308 },
      ],
      data: null,
    };

    const spanningCandidates = new Map([
      [a, { basePosition: { x: -1e308, y: -1e308 }, position: { x: 1e308, y: 1e308 } }],
      [b, { basePosition: { x: -1e308, y: -1e308 }, position: { x: 1e308, y: 1e308 } }],
    ]);
    expect(translateEdgeForDrag(edge, spanningCandidates).waypoints).toEqual([
      { x: 1e308, y: 1e308 },
      { x: Number.MAX_VALUE, y: Number.MAX_VALUE },
    ]);

    const cancelingCandidates = new Map([
      [a, { basePosition: { x: -1e308, y: 1e308 }, position: { x: 1e308, y: -1e308 } }],
      [b, { basePosition: { x: 1e308, y: -1e308 }, position: { x: -1e308, y: 1e308 } }],
    ]);
    expect(translateEdgeForDrag(edge, cancelingCandidates)).toBe(edge);

    const finiteOverflowCandidates = new Map([
      [a, { basePosition: { x: 0, y: 0 }, position: { x: 1e308, y: -1e308 } }],
      [b, { basePosition: { x: 0, y: 0 }, position: { x: 1e308, y: -1e308 } }],
    ]);
    expect(
      translateEdgeForDrag({ ...edge, waypoints: [{ x: 1e308, y: -1e308 }] }, finiteOverflowCandidates).waypoints,
    ).toEqual([{ x: Number.MAX_VALUE, y: -Number.MAX_VALUE }]);

    const asymmetricCandidates = new Map([
      [a, { basePosition: { x: -1.5e308, y: 0 }, position: { x: 1.5e308, y: 0 } }],
      [b, { basePosition: { x: 0, y: 0 }, position: { x: 0, y: 0 } }],
    ]);
    const asymmetric = translateEdgeForDrag({ ...edge, waypoints: [{ x: -1e308, y: -0 }] }, asymmetricCandidates);
    expect(asymmetric.waypoints).toEqual([{ x: 5e307, y: 0 }]);
    expect(Object.is(asymmetric.waypoints![0]!.y, 0)).toBeTrue();
  });
});
