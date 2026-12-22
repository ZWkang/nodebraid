import { describe, expect, test } from 'bun:test';

import { edgeId, nodeId } from '@nodebraid/kernel';
import { RendererError } from '@nodebraid/renderer-api';

import { computeStartArrow, createEdgeGeometry, distanceToEdge } from '../src/edge-geometry';
import { splitEdgeLabelLines } from '../src/edge-projection';
import {
  computeAdaptiveBackgroundStep,
  updateBackgroundLayer,
  type SvgBackgroundLayerState,
} from '../src/svg-background';
import { normalizeBackgroundConfig } from '../src/svg-config';
import { acceptDecorationSnapshot, compileDecorationState } from '../src/svg-decorations';
import { SvgRendererError } from '../src/svg-renderer-error';

describe('background config validation and adaptive step math', () => {
  test('defaults to undefined when omitted and normalizes valid dots/lines configs', () => {
    expect(normalizeBackgroundConfig(undefined)).toBeUndefined();
    expect(normalizeBackgroundConfig({ variant: 'dots' })).toEqual({
      variant: 'dots',
      gap: 20,
      size: 1.5,
      color: '#cbd5e1',
      minScreenGap: 8,
    });
    expect(normalizeBackgroundConfig({ variant: 'lines' })).toEqual({
      variant: 'lines',
      gap: 20,
      size: 1,
      color: '#cbd5e1',
      minScreenGap: 8,
    });
    expect(
      normalizeBackgroundConfig({
        variant: 'dots',
        gap: 32,
        size: 2.5,
        color: '#94a3b8',
        minScreenGap: 12,
      }),
    ).toEqual({
      variant: 'dots',
      gap: 32,
      size: 2.5,
      color: '#94a3b8',
      minScreenGap: 12,
    });
  });

  test('rejects invalid background configs and unknown fields with INVALID_CONFIG', () => {
    const badConfigs: unknown[] = [
      null,
      'dots',
      [],
      {},
      { variant: 'grid' },
      { variant: 'dots', extra: true },
      { variant: 'dots', gap: 0 },
      { variant: 'dots', gap: -10 },
      { variant: 'dots', gap: Number.NaN },
      { variant: 'dots', size: 0 },
      { variant: 'dots', size: Number.POSITIVE_INFINITY },
      { variant: 'dots', color: '' },
      { variant: 'dots', color: '   ' },
      { variant: 'dots', minScreenGap: 0 },
      { variant: 'lines', minScreenGap: -4 },
    ];
    for (const candidate of badConfigs) {
      expect(() => normalizeBackgroundConfig(candidate)).toThrow(SvgRendererError);
      try {
        normalizeBackgroundConfig(candidate);
      } catch (error) {
        expect(error).toMatchObject({ domain: 'renderer.svg', code: 'INVALID_CONFIG' });
      }
    }
  });

  test('computes power-of-2 adaptive world step when zoomed out below minScreenGap', () => {
    expect(computeAdaptiveBackgroundStep(20, 1, 8)).toBe(20);
    expect(computeAdaptiveBackgroundStep(20, 2.5, 8)).toBe(20);
    expect(computeAdaptiveBackgroundStep(20, 0.4, 8)).toBe(20);
    expect(computeAdaptiveBackgroundStep(20, 0.39, 8)).toBe(40);
    expect(computeAdaptiveBackgroundStep(20, 0.2, 8)).toBe(40);
    expect(computeAdaptiveBackgroundStep(20, 0.1, 8)).toBe(80);
    expect(computeAdaptiveBackgroundStep(20, 0.05, 8)).toBe(160);
    expect(computeAdaptiveBackgroundStep(20, 0.05, 8) * 0.05).toBeGreaterThanOrEqual(8);

    // Finite target step when minScreenGap / (gap * zoom) or 2 ** exponent overflows
    const tinyGapStep = computeAdaptiveBackgroundStep(1e-310, 1, 8);
    expect(Number.isFinite(tinyGapStep)).toBe(true);
    expect(tinyGapStep).toBeGreaterThanOrEqual(8);
    expect(tinyGapStep / 2).toBeLessThan(8);

    const subnormalGapStep = computeAdaptiveBackgroundStep(Number.MIN_VALUE, 1, 8);
    expect(subnormalGapStep).toBe(8);

    const tinyProductStep = computeAdaptiveBackgroundStep(1e-200, 1e-120, 8);
    expect(Number.isFinite(tinyProductStep)).toBe(true);
    expect(tinyProductStep * 1e-120).toBeGreaterThanOrEqual(8);
    expect((tinyProductStep / 2) * 1e-120).toBeLessThan(8);

    // Saturation to the largest finite power-of-2 multiple when no finite multiple reaches minScreenGap
    const tinyZoomDefaultStep = computeAdaptiveBackgroundStep(20, 1e-308, 8);
    expect(tinyZoomDefaultStep).toBe(20 * 2 ** 1019);
    expect(Number.isFinite(tinyZoomDefaultStep * 2)).toBe(false);

    const largeGapTinyZoomStep = computeAdaptiveBackgroundStep(1e300, 1e-308, 8);
    expect(largeGapTinyZoomStep).toBe(1e300 * 2 ** 27);
    expect(Number.isFinite(largeGapTinyZoomStep * 2)).toBe(false);

    // Non-positive or non-finite minScreenGap returns gap unchanged
    expect(computeAdaptiveBackgroundStep(20, 0.1, Number.NaN)).toBe(20);
    expect(computeAdaptiveBackgroundStep(20, 0.1, 0)).toBe(20);
  });

  test('updateBackgroundLayer avoids spanning targetSize - viewport overflow when computing background rect', () => {
    const createMockElement = () => {
      const attrs = new Map<string, string>();
      return {
        attrs,
        element: {
          setAttribute(name: string, value: string) {
            attrs.set(name, value);
          },
          getAttribute(name: string) {
            return attrs.get(name) ?? null;
          },
        },
      };
    };

    const layer = createMockElement();
    const pattern = createMockElement();
    const primitive = createMockElement();
    const rect = createMockElement();
    const state: SvgBackgroundLayerState = {
      config: { variant: 'dots', gap: 20, size: 1, color: '#ccc', minScreenGap: 8 },
      patternId: 'bg-span-test',
      layer: layer.element as unknown as SVGGElement,
      pattern: pattern.element as unknown as SVGPatternElement,
      primitive: primitive.element as unknown as SVGCircleElement,
      rect: rect.element as unknown as SVGRectElement,
    };

    // Spanning targetSize (1e308) and viewport (-1e308) at zoom 2: world range is [5e307, 1e308] (width/height = 5e307).
    updateBackgroundLayer(state, { x: -1e308, y: -1e308, zoom: 2 }, { width: 1e308, height: 1e308 });
    expect(Number(rect.attrs.get('x'))).toBe(5e307);
    expect(Number(rect.attrs.get('y'))).toBe(5e307);
    expect(Number(rect.attrs.get('width'))).toBe(5e307);
    expect(Number(rect.attrs.get('height'))).toBe(5e307);

    // High-zoom spanning coordinates avoid clamping maxX to Number.MAX_VALUE.
    updateBackgroundLayer(state, { x: -1e308, y: 0, zoom: 1e308 }, { width: 1e308, height: 600 });
    expect(Number(rect.attrs.get('x'))).toBe(-19);
    expect(Number(rect.attrs.get('width'))).toBe(41);
  });
});

describe('decoration snapshot validation and multi-layer compilation', () => {
  test('accepts valid DecorationSnapshot with single-pass capture and compiles layered overrides', () => {
    const n1 = nodeId('n1');
    const e1 = edgeId('e1');
    let statusReads = 0;
    const accepted = acceptDecorationSnapshot({
      revision: 3,
      layers: [
        {
          layerId: 'validation',
          nodes: [
            {
              nodeId: n1,
              get status() {
                statusReads += 1;
                return 'warning';
              },
              className: 'has-warning shared-cls nodebraid-renderer-svg__node',
              highlightColor: '#eab308',
              badge: '!',
            },
          ],
          edges: [{ edgeId: e1, status: 'warn', className: 'edge-warn', animated: true }],
          world: [{ id: 'w1', position: { x: -0, y: 12 }, kind: 'badge', label: 'Note', color: '#f59e0b' }],
        },
        {
          layerId: 'execution',
          nodes: [
            {
              nodeId: n1,
              status: 'running',
              className: 'is-running shared-cls',
              highlightColor: '#22c55e',
              badge: 'Run',
            },
          ],
          edges: [{ edgeId: e1, status: 'active', className: 'edge-exec' }],
          world: [{ id: 'c1', position: { x: 40, y: 80 }, kind: 'cursor', label: 'Alice', color: '#3b82f6' }],
        },
      ],
    });
    expect(statusReads).toBe(1);
    expect(Object.is(accepted.layers[0]?.world[0]?.position.x, 0)).toBeTrue();

    const compiled = compileDecorationState(accepted);
    const compiledNode = compiled.nodes.get(n1);
    expect(compiledNode).toEqual({
      status: 'running',
      classTokens: ['has-warning', 'shared-cls', 'is-running'],
      highlightColor: '#22c55e',
      badge: 'Run',
      badges: [
        { layerId: 'validation', badge: '!', highlightColor: '#eab308', status: 'warning' },
        { layerId: 'execution', badge: 'Run', highlightColor: '#22c55e', status: 'running' },
      ],
    });
    expect(compiled.edges.get(e1)).toEqual({
      status: 'active',
      classTokens: ['edge-warn', 'edge-exec'],
      animated: true,
    });
    expect(compiled.badgedNodeIds).toEqual([n1]);
    expect(compiled.world.map((entry) => `${entry.layerId}:${entry.decoration.id}`)).toEqual([
      'validation:w1',
      'execution:c1',
    ]);
  });

  test('rejects malformed DecorationSnapshot values with INVALID_DECORATION_SNAPSHOT', () => {
    const n1 = nodeId('n1');
    const badSnapshots: unknown[] = [
      null,
      {},
      { revision: -1, layers: [] },
      { revision: 1.5, layers: [] },
      { revision: 0, layers: 'nope' },
      { revision: 0, layers: [], extra: true },
      { revision: 0, layers: [{ layerId: '', nodes: [], edges: [], world: [] }] },
      {
        revision: 0,
        layers: [
          { layerId: 'dup', nodes: [], edges: [], world: [] },
          { layerId: 'dup', nodes: [], edges: [], world: [] },
        ],
      },
      {
        revision: 0,
        layers: [{ layerId: 'l1', nodes: [{ nodeId: n1 }, { nodeId: n1 }], edges: [], world: [] }],
      },
      {
        revision: 0,
        layers: [
          {
            layerId: 'l1',
            nodes: [],
            edges: [],
            world: [{ id: 'c1', position: { x: Number.NaN, y: 0 }, kind: 'cursor' }],
          },
        ],
      },
      {
        revision: 0,
        layers: [
          {
            layerId: 'l1',
            nodes: [],
            edges: [],
            world: [{ id: 'c1', position: { x: 0, y: 0 }, kind: 'invalid' }],
          },
        ],
      },
      new Date(),
      new Map(),
      new Set(),
      Object.create({ revision: 0, layers: [] }),
    ];
    for (const candidate of badSnapshots) {
      expect(() => acceptDecorationSnapshot(candidate)).toThrow(RendererError);
      try {
        acceptDecorationSnapshot(candidate);
      } catch (error) {
        expect(error).toMatchObject({ domain: 'renderer', code: 'INVALID_DECORATION_SNAPSHOT' });
      }
    }
    const nullProtoSnapshot = Object.assign(Object.create(null), { revision: 1, layers: [] });
    expect(acceptDecorationSnapshot(nullProtoSnapshot)).toEqual({ revision: 1, layers: [] });
  });
});

describe('extended edge start arrow geometry and multiline label splitting', () => {
  test('computes start arrow pointing back into source endpoint along line and cubic segments', () => {
    const horizontal = computeStartArrow(
      [{ kind: 'line', start: { x: 100, y: 50 }, end: { x: 250, y: 50 } }],
      { x: 100, y: 50 },
      { x: 1, y: 0 },
      10,
      5,
    );
    expect(horizontal).toEqual({
      tip: { x: 100, y: 50 },
      left: { x: 110, y: 55 },
      right: { x: 110, y: 45 },
    });

    const cubic = computeStartArrow(
      [
        {
          kind: 'cubic',
          start: { x: 0, y: 0 },
          control1: { x: 0, y: 40 },
          control2: { x: 80, y: 40 },
          end: { x: 80, y: 0 },
        },
      ],
      { x: 0, y: 0 },
      { x: 0, y: 1 },
      10,
      5,
    );
    expect(cubic).toEqual({
      tip: { x: 0, y: 0 },
      left: { x: -5, y: 10 },
      right: { x: 5, y: 10 },
    });

    // Large diagonal route where unscaled Math.hypot(dx, dy) overflows Infinity
    const largeDiagonal = createEdgeGeometry(
      { point: { x: 0, y: 0 }, side: 'right' },
      { point: { x: 1.5e308, y: 1.5e308 }, side: 'left' },
      { path: 'straight', arrow: 'both' },
    );
    const invSqrt2 = Math.SQRT1_2;
    expect(largeDiagonal.startArrow).toBeDefined();
    expect(largeDiagonal.startArrow!.tip).toEqual({ x: 0, y: 0 });
    expect(largeDiagonal.startArrow!.left.x).toBeCloseTo(10 * invSqrt2 - 5 * invSqrt2, 10);
    expect(largeDiagonal.startArrow!.left.y).toBeCloseTo(10 * invSqrt2 + 5 * invSqrt2, 10);
    expect(largeDiagonal.startArrow!.right.x).toBeCloseTo(10 * invSqrt2 + 5 * invSqrt2, 10);
    expect(largeDiagonal.startArrow!.right.y).toBeCloseTo(10 * invSqrt2 - 5 * invSqrt2, 10);

    // Spanning diagonal segment where raw start - end difference overflows Infinity
    const spanningDiagonal = computeStartArrow(
      [{ kind: 'line', start: { x: -1e308, y: -1e308 }, end: { x: 1e308, y: 1e308 } }],
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      10,
      5,
    );
    expect(spanningDiagonal).not.toBeNull();
    expect(spanningDiagonal!.left.x).toBeCloseTo(10 * invSqrt2 - 5 * invSqrt2, 10);
    expect(spanningDiagonal!.left.y).toBeCloseTo(10 * invSqrt2 + 5 * invSqrt2, 10);
    expect(spanningDiagonal!.right.x).toBeCloseTo(10 * invSqrt2 + 5 * invSqrt2, 10);
    expect(spanningDiagonal!.right.y).toBeCloseTo(10 * invSqrt2 - 5 * invSqrt2, 10);

    // Subnormal diagonal segment preserves true diagonal direction
    const subnormalDiagonal = computeStartArrow(
      [{ kind: 'line', start: { x: 0, y: 0 }, end: { x: Number.MIN_VALUE, y: Number.MIN_VALUE } }],
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      10,
      5,
    );
    expect(subnormalDiagonal).not.toBeNull();
    expect(subnormalDiagonal!.left.x).toBeCloseTo(10 * invSqrt2 - 5 * invSqrt2, 10);
    expect(subnormalDiagonal!.left.y).toBeCloseTo(10 * invSqrt2 + 5 * invSqrt2, 10);
  });

  test('splits CRLF/CR/LF labels and enforces maxLines truncation', () => {
    expect(splitEdgeLabelLines('Single line')).toEqual({ lines: ['Single line'], truncated: false });
    expect(splitEdgeLabelLines('One\nTwo\r\nThree\rFour')).toEqual({
      lines: ['One', 'Two', 'Three', 'Four'],
      truncated: false,
    });
    expect(splitEdgeLabelLines('One\nTwo\nThree', 2)).toEqual({
      lines: ['One', 'Two'],
      truncated: true,
    });
    expect(splitEdgeLabelLines('One\nTwo', 2)).toEqual({
      lines: ['One', 'Two'],
      truncated: false,
    });
  });

  test('aligns distanceToEdge and bounds with arrow modes (none, end, start, both)', () => {
    const source = { point: { x: 100, y: 110 }, side: 'right' as const };
    const target = { point: { x: 320, y: 110 }, side: 'left' as const };
    const startWingPoint = { x: 110, y: 114 };
    const endWingPoint = { x: 310, y: 114 };

    const noneGeom = createEdgeGeometry(source, target, { path: 'straight', arrow: 'none' });
    expect(noneGeom.startArrow).toBeUndefined();
    expect(noneGeom.bounds).toEqual({ x: 100, y: 110, width: 220, height: 0 });
    expect(distanceToEdge(startWingPoint, noneGeom)).toBe(4);
    expect(distanceToEdge(endWingPoint, noneGeom)).toBe(4);

    const endGeom = createEdgeGeometry(source, target, { path: 'straight', arrow: 'end' });
    expect(distanceToEdge(startWingPoint, endGeom)).toBe(4);
    expect(distanceToEdge(endWingPoint, endGeom)).toBe(0);

    const startGeom = createEdgeGeometry(source, target, { path: 'straight', arrow: 'start' });
    expect(startGeom.startArrow).toBeDefined();
    expect(distanceToEdge(startWingPoint, startGeom)).toBe(0);
    expect(distanceToEdge(endWingPoint, startGeom)).toBe(4);

    const bothGeom = createEdgeGeometry(source, target, { path: 'straight', arrow: 'both' });
    expect(bothGeom.startArrow).toBeDefined();
    expect(distanceToEdge(startWingPoint, bothGeom)).toBe(0);
    expect(distanceToEdge(endWingPoint, bothGeom)).toBe(0);
  });
});
