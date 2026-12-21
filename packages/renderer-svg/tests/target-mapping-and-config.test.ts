import { describe, expect, test } from 'bun:test';

import { normalizeInputPolicies, validateConfig } from '../src/svg-config';
import { SvgRendererError } from '../src/svg-renderer-error';
import { composeViewportMatrix, formatSvgMatrix, type AffineMatrix } from '../src/target-mapping';

const IDENTITY: AffineMatrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

function parseMatrixEntries(formatted: string): number[] {
  const match = /^matrix\(([^)]+)\)$/.exec(formatted);
  expect(match).not.toBeNull();
  const entries = match![1]!.split(' ').map(Number);
  expect(entries).toHaveLength(6);
  return entries;
}

describe('SVG target-mapping matrix formatting and viewport composition', () => {
  test('preserves normal 12-decimal noise rounding and near-zero snapping', () => {
    expect(
      formatSvgMatrix({
        a: 0.8187307530779818,
        b: 1e-16,
        c: -1e-16,
        d: 0.8187307530779818,
        e: 77.19038703830294,
        f: 68.12692469220214,
      }),
    ).toBe('matrix(0.818730753078 0 0 0.818730753078 77.190387038303 68.126924692202)');

    expect(formatSvgMatrix({ a: 2 / 3, b: -0, c: 0, d: 0.5, e: -1e-15, f: 1e-15 })).toBe(
      'matrix(0.666666666667 0 0 0.5 0 0)',
    );
  });

  test('keeps large finite matrix entries finite without overflowing * 1e12', () => {
    const formatted = formatSvgMatrix({ a: 1, b: 0, c: 0, d: 1, e: 1e297, f: -Number.MAX_VALUE });
    expect(formatted).not.toContain('Infinity');
    expect(formatted).not.toContain('NaN');
    const entries = parseMatrixEntries(formatted);
    expect(entries).toEqual([1, 0, 0, 1, 1e297, -Number.MAX_VALUE]);
  });

  test('preserves sub-1e-12 positive zoom scales instead of collapsing to a singular zero matrix', () => {
    const tiny = formatSvgMatrix({ a: 1e-13, b: 1e-30, c: -1e-30, d: 1e-13, e: 0, f: 0 });
    expect(tiny).toBe('matrix(1e-13 0 0 1e-13 0 0)');

    const anisotropic = formatSvgMatrix({ a: 1, b: 0, c: 0, d: 1e-13, e: 0, f: 0 });
    expect(anisotropic).toBe('matrix(1 0 0 1e-13 0 0)');

    const preciseSmall = formatSvgMatrix({ a: 1.234e-11, b: 0, c: 0, d: 1.234e-11, e: 0, f: 0 });
    expect(preciseSmall).toBe('matrix(1.234e-11 0 0 1.234e-11 0 0)');
  });

  test('composes viewport transforms without Infinity or NaN on extreme zoom, pan, or opposing-sign cancellation', () => {
    const scaledTarget: AffineMatrix = { a: 2, b: 0, c: 0, d: 1, e: 10, f: -20 };
    const overflowZoom = composeViewportMatrix(scaledTarget, { x: 0, y: 0, zoom: 1e308 });
    expect(Object.values(overflowZoom).every(Number.isFinite)).toBeTrue();
    expect(overflowZoom.a).toBe(Number.MAX_VALUE);
    expect(overflowZoom.d).toBe(Number.MAX_VALUE / 2);
    expect(formatSvgMatrix(overflowZoom)).not.toContain('Infinity');

    const overflowPan = composeViewportMatrix(scaledTarget, { x: 1e308, y: -1e308, zoom: 1 });
    expect(Object.values(overflowPan).every(Number.isFinite)).toBeTrue();
    expect(overflowPan.e).toBe(Number.MAX_VALUE);
    expect(overflowPan.f).toBe(-1e308);
    expect(formatSvgMatrix(overflowPan)).not.toContain('Infinity');

    const rotatedTarget: AffineMatrix = { a: 2, b: -2, c: -2, d: 2, e: 42, f: -7 };
    const cancelled = composeViewportMatrix(rotatedTarget, { x: 1e308, y: 1e308, zoom: 1 });
    expect(Object.values(cancelled).every(Number.isFinite)).toBeTrue();
    expect(cancelled.e).toBe(42);
    expect(cancelled.f).toBe(-7);
    expect(formatSvgMatrix(cancelled)).toBe('matrix(2 -2 -2 2 42 -7)');

    const threeTermCancel = composeViewportMatrix(
      { a: 1, b: 0, c: 1, d: 1, e: -1e308, f: 0 },
      {
        x: 1e308,
        y: 1e308,
        zoom: 1,
      },
    );
    expect(threeTermCancel.e).toBe(1e308);

    const underflowZoom = composeViewportMatrix(
      { a: 1, b: 0, c: 0, d: 0.25, e: 0, f: 0 },
      { x: 0, y: 0, zoom: Number.MIN_VALUE },
    );
    expect(Object.values(underflowZoom).every(Number.isFinite)).toBeTrue();
    expect(underflowZoom.a).toBeGreaterThan(0);
    expect(underflowZoom.d).toBeGreaterThan(0);
    expect(underflowZoom.a / underflowZoom.d).toBe(4);

    const extremeAspectOverflow = composeViewportMatrix(
      { a: 1e200, b: 0, c: 0, d: 1e-200, e: 0, f: 0 },
      { x: 0, y: 0, zoom: 1e200 },
    );
    expect(Object.values(extremeAspectOverflow).every(Number.isFinite)).toBeTrue();
    expect(extremeAspectOverflow.a).toBe(Number.MAX_VALUE);
    expect(extremeAspectOverflow.d).toBeGreaterThan(0);

    const extremeAspectUnderflow = composeViewportMatrix(
      { a: 1e200, b: 0, c: 0, d: 1e-200, e: 0, f: 0 },
      { x: 0, y: 0, zoom: 1e-200 },
    );
    expect(Object.values(extremeAspectUnderflow).every(Number.isFinite)).toBeTrue();
    expect(extremeAspectUnderflow.a).toBeGreaterThan(0);
    expect(extremeAspectUnderflow.d).toBe(Number.MIN_VALUE);

    const uniformUnderflow = composeViewportMatrix(
      { a: 1e-200, b: 0, c: 0, d: 1e-200, e: 0, f: 0 },
      { x: 0, y: 0, zoom: 1e-200 },
    );
    expect(uniformUnderflow.a).toBe(Number.MIN_VALUE);
    expect(uniformUnderflow.d).toBe(Number.MIN_VALUE);

    const nonPow2Underflow = composeViewportMatrix(
      { a: 1, b: 0, c: 0, d: 0.3, e: 0, f: 0 },
      { x: 0, y: 0, zoom: Number.MIN_VALUE },
    );
    expect(Object.values(nonPow2Underflow).every(Number.isFinite)).toBeTrue();
    expect(nonPow2Underflow.a).toBeGreaterThan(0);
    expect(nonPow2Underflow.d).toBe(Number.MIN_VALUE);

    const tinyZoom = composeViewportMatrix(IDENTITY, { x: 1e297, y: 0, zoom: 1e-13 });
    const tinyFormatted = formatSvgMatrix(tinyZoom);
    expect(tinyFormatted).toBe('matrix(1e-13 0 0 1e-13 1e+297 0)');
  });
});

describe('SVG config array rejection parity', () => {
  function expectInvalidConfig(fn: () => unknown, message: string, expectedDetails?: Record<string, string>) {
    let caught: unknown;
    try {
      fn();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(SvgRendererError);
    const err = caught as SvgRendererError;
    expect(err.code).toBe('INVALID_CONFIG');
    expect(err.message).toBe(message);
    if (expectedDetails) {
      expect(err.details).toEqual(expectedDetails);
    }
  }

  test('rejects Array inputs for top-level config, edges, input, and input channels as non-objects', () => {
    expectInvalidConfig(() => validateConfig([] as never), 'SVG Renderer config must be an object.');

    class FakeSVGSVGElement {}
    const fakeTarget = Object.assign(new FakeSVGSVGElement(), {
      ownerDocument: { defaultView: { SVGSVGElement: FakeSVGSVGElement } },
    });
    expectInvalidConfig(
      () => validateConfig({ target: fakeTarget as unknown as SVGSVGElement, edges: [] as never }),
      'edges must be an object.',
      { field: 'edges' },
    );

    expectInvalidConfig(() => normalizeInputPolicies([]), 'SVG Renderer input policy must be an object.', {
      field: 'input',
    });

    for (const channel of ['pointer', 'wheel', 'keyboard', 'contextMenu'] as const) {
      expectInvalidConfig(
        () => normalizeInputPolicies({ [channel]: [] }),
        'SVG Renderer DOM event policy must be an object.',
        { field: channel },
      );
    }
  });
});
