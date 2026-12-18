import { describe, expect, test } from 'bun:test';

import {
  formatViewportCssTransform,
  useHistorySnapshot,
  useKernelView,
  useOverlayGeometry,
  useRendererProjection,
  useRuntimeMount,
  useServiceSnapshot,
  useSessionSnapshot,
} from '../src';

test('exports the React Adapter hooks and viewport transform helper through its public entrypoint', () => {
  expect(useRuntimeMount).toBeFunction();
  expect(useKernelView).toBeFunction();
  expect(useSessionSnapshot).toBeFunction();
  expect(useHistorySnapshot).toBeFunction();
  expect(useServiceSnapshot).toBeFunction();
  expect(useRendererProjection).toBeFunction();
  expect(useOverlayGeometry).toBeFunction();
  expect(formatViewportCssTransform).toBeFunction();
});

describe('formatViewportCssTransform', () => {
  test('formats translate-then-scale CSS transform matching worldToScreen and normalizes negative zero', () => {
    expect(formatViewportCssTransform({ x: 0, y: 0, zoom: 1 })).toBe('translate(0px, 0px) scale(1)');
    expect(formatViewportCssTransform({ x: -0, y: -0, zoom: 1 })).toBe('translate(0px, 0px) scale(1)');
    expect(formatViewportCssTransform({ x: 120, y: -45.5, zoom: 1.75 })).toBe('translate(120px, -45.5px) scale(1.75)');
  });

  test('rejects invalid viewport inputs explicitly', () => {
    expect(() => formatViewportCssTransform(null as never)).toThrow(TypeError);
    expect(() => formatViewportCssTransform([] as never)).toThrow(TypeError);
    expect(() => formatViewportCssTransform({ x: Number.NaN, y: 0, zoom: 1 })).toThrow(RangeError);
    expect(() => formatViewportCssTransform({ x: 0, y: Number.POSITIVE_INFINITY, zoom: 1 })).toThrow(RangeError);
    expect(() => formatViewportCssTransform({ x: 0, y: 0, zoom: 0 })).toThrow(RangeError);
    expect(() => formatViewportCssTransform({ x: 0, y: 0, zoom: -1 })).toThrow(RangeError);
    expect(() => formatViewportCssTransform({ x: 0, y: 0, zoom: Number.NaN })).toThrow(RangeError);
  });
});
