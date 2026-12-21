import { describe, expect, test } from 'bun:test';

import { nodeId, type CanvasNode } from '@nodebraid/kernel';

import {
  centerViewportOnPoint,
  clampViewport,
  createWorldRect,
  fitViewport,
  fitViewportToRect,
  getNodesBounds,
  getVisibleWorldRect,
  screenToWorld,
  worldToScreen,
  zoomViewportAtCenter,
  zoomViewportAtPoint,
  type FitViewportOptions,
  type ScreenPoint,
  type Viewport,
  type ViewportConstraints,
  type ViewportTranslateExtent,
  type WorldRect,
  type ZoomLimits,
} from '../src';

describe('coordinate transforms and world rects', () => {
  test('createWorldRect constructs a frozen direction-independent WorldRect and normalizes negative zero', () => {
    const reverse: WorldRect = createWorldRect({ x: 90, y: 70 }, { x: 20, y: 10 });
    expect(reverse).toEqual({ x: 20, y: 10, width: 70, height: 60 });
    expect(Object.isFrozen(reverse)).toBe(true);

    const degenerate = createWorldRect({ x: -0, y: 40 }, { x: -0, y: 40 });
    expect(degenerate).toEqual({ x: 0, y: 40, width: 0, height: 0 });
    expect(Object.is(degenerate.x, 0)).toBe(true);
    expect(Object.is(degenerate.width, 0)).toBe(true);
    expect(Object.is(degenerate.height, 0)).toBe(true);

    expect(() => createWorldRect({ x: Number.NaN, y: 0 }, { x: 1, y: 1 })).toThrow(RangeError);
    expect(() => createWorldRect({ x: -Number.MAX_VALUE, y: 0 }, { x: Number.MAX_VALUE, y: 0 })).toThrow(RangeError);
  });

  test('worldToScreen and screenToWorld satisfy ADR-0018 screen = world * zoom + offset and normalize -0', () => {
    const viewport: Viewport = { x: 60, y: -40, zoom: 2 };
    const world = { x: 15, y: -25 };

    // 15 * 2 + 60 = 90, -25 * 2 + (-40) = -90
    const screen: ScreenPoint = worldToScreen(world, viewport);
    expect(screen).toEqual({ x: 90, y: -90 });
    expect(Object.isFrozen(screen)).toBe(true);

    const roundTrip = screenToWorld(screen, viewport);
    expect(roundTrip).toEqual(world);
    expect(Object.isFrozen(roundTrip)).toBe(true);

    const zeroScreen = worldToScreen({ x: -0, y: -0 }, { x: -0, y: -0, zoom: 1 });
    expect(Object.is(zeroScreen.x, 0)).toBe(true);
    expect(Object.is(zeroScreen.y, 0)).toBe(true);

    const zeroWorld = screenToWorld({ x: -0, y: -0 }, { x: 0, y: 0, zoom: 2 });
    expect(Object.is(zeroWorld.x, 0)).toBe(true);
    expect(Object.is(zeroWorld.y, 0)).toBe(true);
  });

  test('worldToScreen and screenToWorld reject non-finite numbers and non-positive zoom with RangeError', () => {
    expect(() => worldToScreen({ x: Number.POSITIVE_INFINITY, y: 0 }, { x: 0, y: 0, zoom: 1 })).toThrow(RangeError);
    expect(() => worldToScreen({ x: 0, y: 0 }, { x: Number.NaN, y: 0, zoom: 1 })).toThrow(RangeError);
    expect(() => worldToScreen({ x: 0, y: 0 }, { x: 0, y: 0, zoom: 0 })).toThrow(RangeError);
    expect(() => worldToScreen({ x: 0, y: 0 }, { x: 0, y: 0, zoom: -1 })).toThrow(RangeError);
    expect(() => worldToScreen({ x: Number.MAX_VALUE, y: 0 }, { x: 0, y: 0, zoom: 2 })).toThrow(RangeError);

    expect(() => screenToWorld({ x: Number.NaN, y: 0 }, { x: 0, y: 0, zoom: 1 })).toThrow(RangeError);
    expect(() => screenToWorld({ x: 0, y: 0 }, { x: 0, y: 0, zoom: 0 })).toThrow(RangeError);
    expect(() => screenToWorld({ x: 0, y: 0 }, { x: 0, y: 0, zoom: -0.5 })).toThrow(RangeError);
    expect(() => screenToWorld({ x: Number.MAX_VALUE, y: 0 }, { x: 0, y: 0, zoom: 0.5 })).toThrow(RangeError);
  });

  test('screenToWorld, worldToScreen, centerViewportOnPoint, and fitViewport avoid intermediate subtraction/product overflow', () => {
    // 1. screenToWorld: opposite-sign screenPoint and viewport offset avoid (screen - offset) overflow when zoom > 1.
    const worldFromSpanning = screenToWorld({ x: 1e308, y: -1e308 }, { x: -1e308, y: 1e308, zoom: 10 });
    expect(worldFromSpanning).toEqual({ x: 2e307, y: -2e307 });
    expect(Object.isFrozen(worldFromSpanning)).toBe(true);
    expect(() => screenToWorld({ x: 1e308, y: 0 }, { x: -1e308, y: 0, zoom: 1 })).toThrow(RangeError);
    expect(() => screenToWorld({ x: 1.5e308, y: 0 }, { x: -1.5e308, y: 0, zoom: 1.5 })).toThrow(RangeError);

    // 2. worldToScreen: overflowing world * zoom cancels with opposite-sign offset (both |world| >= zoom and zoom > |world|).
    const screenFromLargeWorld = worldToScreen({ x: 1.2e308, y: -1.2e308 }, { x: -1.5e308, y: 1.5e308, zoom: 1.6 });
    expect(Math.abs(screenFromLargeWorld.x - 4.2e307) / 4.2e307).toBeLessThan(1e-14);
    expect(Math.abs(screenFromLargeWorld.y - -4.2e307) / 4.2e307).toBeLessThan(1e-14);
    expect(Object.isFrozen(screenFromLargeWorld)).toBe(true);

    const screenFromLargeZoom = worldToScreen({ x: 1.6, y: -1.6 }, { x: -1.5e308, y: 1.5e308, zoom: 1.2e308 });
    expect(Math.abs(screenFromLargeZoom.x - 4.2e307) / 4.2e307).toBeLessThan(1e-14);
    expect(Math.abs(screenFromLargeZoom.y - -4.2e307) / 4.2e307).toBeLessThan(1e-14);
    expect(Object.isFrozen(screenFromLargeZoom)).toBe(true);

    const screenExactDyadic = worldToScreen({ x: 1.25e308, y: -0 }, { x: -1.5e308, y: -0, zoom: 1.5 });
    expect(screenExactDyadic).toEqual({ x: 3.75e307, y: 0 });
    expect(Object.is(screenExactDyadic.y, 0)).toBe(true);

    const screenExactMax = worldToScreen(
      { x: Number.MAX_VALUE, y: -Number.MAX_VALUE },
      { x: -Number.MAX_VALUE, y: Number.MAX_VALUE, zoom: 2 },
    );
    expect(screenExactMax).toEqual({ x: Number.MAX_VALUE, y: -Number.MAX_VALUE });

    // Truly overflowing worldToScreen still throws RangeError.
    expect(() => worldToScreen({ x: 1.2e308, y: 0 }, { x: 1.5e308, y: 0, zoom: 1.6 })).toThrow(RangeError);
    expect(() => worldToScreen({ x: 1e308, y: 0 }, { x: -1e308, y: 0, zoom: 1e308 })).toThrow(RangeError);

    // 3. centerViewportOnPoint: overflowing world * zoom cancels against targetSize / 2.
    const centered = centerViewportOnPoint(
      { x: 0, y: 0, zoom: 1.6 },
      { x: 1.2e308, y: 0 },
      { width: 1.5e308, height: 100 },
    );
    expect(Math.abs(centered.x - -1.17e308) / 1.17e308).toBeLessThan(1e-14);
    expect(centered.y).toBe(50);
    expect(centered.zoom).toBe(1.6);
    expect(Object.isFrozen(centered)).toBe(true);

    const centeredLargeZoom = centerViewportOnPoint(
      { x: 0, y: 0, zoom: 1.2e308 },
      { x: 1.6, y: 1.6 },
      { width: 1.5e308, height: 1.5e308 },
    );
    expect(Math.abs(centeredLargeZoom.x - -1.17e308) / 1.17e308).toBeLessThan(1e-14);
    expect(Math.abs(centeredLargeZoom.y - -1.17e308) / 1.17e308).toBeLessThan(1e-14);
    expect(centeredLargeZoom.zoom).toBe(1.2e308);
    expect(Object.isFrozen(centeredLargeZoom)).toBe(true);

    const centeredZero = centerViewportOnPoint(
      { x: 0, y: 0, zoom: 2 },
      { x: 0.4e308, y: 0.4e308 },
      { width: 1.6e308, height: 1.6e308 },
    );
    expect(centeredZero).toEqual({ x: 0, y: 0, zoom: 2 });
    expect(Object.is(centeredZero.x, 0)).toBe(true);
    expect(Object.is(centeredZero.y, 0)).toBe(true);

    expect(() =>
      centerViewportOnPoint({ x: 0, y: 0, zoom: 1.6 }, { x: -1.2e308, y: 0 }, { width: 1.5e308, height: 100 }),
    ).toThrow(RangeError);
    expect(() =>
      centerViewportOnPoint({ x: 0, y: 0, zoom: 1.6 }, { x: 1.2e308, y: 0 }, { width: 100, height: 100 }),
    ).toThrow(RangeError);

    // 4. fitViewportToRect and fitViewport: overflowing center * zoom cancels against targetSize / 2.
    const fittedRect = fitViewportToRect(
      { x: 1.2e308, y: 0, width: 0, height: 0 },
      { width: 1.5e308, height: 100 },
      { maxZoom: 1.6 },
    );
    expect(Math.abs(fittedRect.x - -1.17e308) / 1.17e308).toBeLessThan(1e-14);
    expect(fittedRect.y).toBe(50);
    expect(fittedRect.zoom).toBe(1.6);
    expect(Object.isFrozen(fittedRect)).toBe(true);

    const fittedNodes = fitViewport(
      [{ position: { x: 1.2e308, y: 0 } }],
      { width: 1.5e308, height: 100 },
      { maxZoom: 1.6 },
    );
    expect(fittedNodes).not.toBeNull();
    expect(Math.abs(fittedNodes!.x - -1.17e308) / 1.17e308).toBeLessThan(1e-14);
    expect(fittedNodes!.y).toBe(50);
    expect(fittedNodes!.zoom).toBe(1.6);
    expect(Object.isFrozen(fittedNodes)).toBe(true);

    const fittedNonZeroRect = fitViewportToRect(
      { x: 1.2e308, y: 0, width: 1e307, height: 10 },
      { width: 1.5e308, height: 100 },
      { maxZoom: 1.6 },
    );
    expect(Math.abs(fittedNonZeroRect.x - -1.25e308) / 1.25e308).toBeLessThan(1e-14);
    expect(fittedNonZeroRect.y).toBe(42);
    expect(fittedNonZeroRect.zoom).toBe(1.6);

    expect(() =>
      fitViewportToRect({ x: -1.2e308, y: 0, width: 0, height: 0 }, { width: 1.5e308, height: 100 }, { maxZoom: 1.6 }),
    ).toThrow(RangeError);
    expect(() =>
      fitViewport([{ position: { x: 1.2e308, y: 0 } }], { width: 100, height: 100 }, { maxZoom: 1.6 }),
    ).toThrow(RangeError);
  });

  test('getVisibleWorldRect projects Target logical bounds into world coordinates', () => {
    const origin = getVisibleWorldRect({ x: 0, y: 0, zoom: 1 }, { width: 960, height: 640 });
    expect(origin).toEqual({ x: 0, y: 0, width: 960, height: 640 });
    expect(Object.is(origin.x, 0)).toBe(true);
    expect(Object.is(origin.y, 0)).toBe(true);
    expect(Object.isFrozen(origin)).toBe(true);

    expect(getVisibleWorldRect({ x: -240, y: 120, zoom: 2 }, { width: 800, height: 600 })).toEqual({
      x: 120,
      y: -60,
      width: 400,
      height: 300,
    });

    expect(() => getVisibleWorldRect({ x: 0, y: 0, zoom: 1 }, { width: 0, height: 600 })).toThrow(RangeError);
    expect(() => getVisibleWorldRect({ x: 0, y: 0, zoom: 1 }, { width: 800, height: -10 })).toThrow(RangeError);
    expect(() => getVisibleWorldRect({ x: 0, y: 0, zoom: 0 }, { width: 800, height: 600 })).toThrow(RangeError);
    expect(() => getVisibleWorldRect({ x: 0, y: 0, zoom: 1 }, { width: Number.NaN, height: 600 })).toThrow(RangeError);
    expect(() =>
      getVisibleWorldRect({ x: -Number.MAX_VALUE, y: 0, zoom: 1 }, { width: Number.MAX_VALUE, height: 100 }),
    ).toThrow(RangeError);
    expect(() =>
      getVisibleWorldRect({ x: 0, y: -Number.MAX_VALUE, zoom: 1 }, { width: 100, height: Number.MAX_VALUE }),
    ).toThrow(RangeError);
  });
});

describe('node bounds and viewport transforms', () => {
  test('getNodesBounds returns null for empty nodes and computes ADR-0027 top-left bounds', () => {
    expect(getNodesBounds([])).toBeNull();

    const bounds = getNodesBounds([
      { position: { x: -100, y: -50 }, size: { width: 100, height: 100 } },
      { position: { x: 100, y: 50 }, size: { width: 100, height: 100 } },
    ]);
    expect(bounds).toEqual({ x: -100, y: -50, width: 300, height: 200 });
    expect(Object.isFrozen(bounds)).toBe(true);

    const unsized = getNodesBounds([{ position: { x: -0, y: 20 } }]);
    expect(unsized).toEqual({ x: 0, y: 20, width: 0, height: 0 });
    expect(Object.is(unsized?.x, 0)).toBe(true);
    expect(Object.is(unsized?.width, 0)).toBe(true);
    expect(Object.is(unsized?.height, 0)).toBe(true);

    expect(() => getNodesBounds([{ position: { x: Number.NaN, y: 0 } }])).toThrow(RangeError);
    expect(() => getNodesBounds([{ position: { x: 0, y: 0 }, size: { width: -1, height: 10 } }])).toThrow(RangeError);
    expect(() =>
      getNodesBounds([{ position: { x: 0, y: 0 }, size: { width: 10, height: Number.POSITIVE_INFINITY } }]),
    ).toThrow(RangeError);
    expect(() =>
      getNodesBounds([{ position: { x: Number.MAX_VALUE, y: 0 }, size: { width: Number.MAX_VALUE, height: 0 } }]),
    ).toThrow(RangeError);
  });

  test('centerViewportOnPoint centers the target on the world point while preserving zoom and normalizing -0', () => {
    const centered = centerViewportOnPoint(
      { x: -50, y: 40, zoom: 1.5 },
      { x: 2280, y: 1444 },
      { width: 800, height: 600 },
    );
    expect(centered).toEqual({ x: -3020, y: -1866, zoom: 1.5 });
    expect(Object.isFrozen(centered)).toBe(true);

    const origin = centerViewportOnPoint({ x: 10, y: 20, zoom: 1 }, { x: 400, y: 300 }, { width: 800, height: 600 });
    expect(origin).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(Object.is(origin.x, 0)).toBe(true);
    expect(Object.is(origin.y, 0)).toBe(true);

    expect(() => centerViewportOnPoint({ x: 0, y: 0, zoom: 0 }, { x: 0, y: 0 }, { width: 800, height: 600 })).toThrow(
      RangeError,
    );
    expect(() =>
      centerViewportOnPoint({ x: 0, y: 0, zoom: 1 }, { x: Number.NaN, y: 0 }, { width: 800, height: 600 }),
    ).toThrow(RangeError);
    expect(() => centerViewportOnPoint({ x: 0, y: 0, zoom: 1 }, { x: 0, y: 0 }, { width: 0, height: 600 })).toThrow(
      RangeError,
    );
    expect(() =>
      centerViewportOnPoint({ x: 0, y: 0, zoom: 2 }, { x: Number.MAX_VALUE / 1.5, y: 0 }, { width: 960, height: 640 }),
    ).toThrow(RangeError);
  });

  test('zoomViewportAtPoint preserves the anchored world point without hardcoded zoom limits', () => {
    const current: Viewport = { x: 60, y: -40, zoom: 2 };
    const anchor: ScreenPoint = { x: 200, y: 160 };

    const zoomedOut = zoomViewportAtPoint(current, anchor, 0.5);
    expect(zoomedOut).toEqual({ x: 130, y: 60, zoom: 1 });
    expect(Object.isFrozen(zoomedOut)).toBe(true);
    expect(screenToWorld(anchor, zoomedOut)).toEqual(screenToWorld(anchor, current));

    // Without ZoomLimits, extreme zoom factors are NOT clamped to product constants.
    const unconstrainedHigh = zoomViewportAtPoint({ x: 0, y: 0, zoom: 1 }, { x: 100, y: 50 }, 100);
    expect(unconstrainedHigh).toEqual({ x: -9900, y: -4950, zoom: 100 });
    const unconstrainedLow = zoomViewportAtPoint({ x: 0, y: 0, zoom: 1 }, { x: 100, y: 50 }, 0.01);
    expect(unconstrainedLow).toEqual({ x: 99, y: 49.5, zoom: 0.01 });

    // Caller-supplied ZoomLimits clamp both directions and preserve exact viewport when already clamped.
    const limits: ZoomLimits = { minZoom: 0.25, maxZoom: 4 };
    expect(zoomViewportAtPoint({ x: 0, y: 0, zoom: 1 }, { x: 200, y: 160 }, 100, limits)).toEqual({
      x: -600,
      y: -480,
      zoom: 4,
    });
    expect(zoomViewportAtPoint({ x: -600, y: -480, zoom: 4 }, { x: 200, y: 160 }, 2, limits)).toEqual({
      x: -600,
      y: -480,
      zoom: 4,
    });

    expect(() => zoomViewportAtPoint(current, anchor, 0)).toThrow(RangeError);
    expect(() => zoomViewportAtPoint(current, anchor, -2)).toThrow(RangeError);
    expect(() => zoomViewportAtPoint(current, anchor, Number.NaN)).toThrow(RangeError);
    expect(() => zoomViewportAtPoint(current, anchor, 1.5, { minZoom: 0 })).toThrow(RangeError);
    expect(() => zoomViewportAtPoint(current, anchor, 1.5, { maxZoom: -1 })).toThrow(RangeError);
    expect(() => zoomViewportAtPoint(current, anchor, 1.5, { minZoom: 4, maxZoom: 2 })).toThrow(RangeError);
    expect(() => zoomViewportAtPoint(current, anchor, 1.5, { minZoom: Number.POSITIVE_INFINITY })).toThrow(RangeError);
  });

  test('zoomViewportAtCenter anchors zooming at targetSize center', () => {
    const current: Viewport = { x: 60, y: -40, zoom: 2 };
    const targetSize = { width: 400, height: 320 };

    expect(zoomViewportAtCenter(current, targetSize, 0.5)).toEqual({ x: 130, y: 60, zoom: 1 });
    expect(zoomViewportAtCenter({ x: 0, y: 0, zoom: 1 }, targetSize, 100, { minZoom: 0.25, maxZoom: 4 })).toEqual({
      x: -600,
      y: -480,
      zoom: 4,
    });
    expect(zoomViewportAtCenter({ x: 0, y: 0, zoom: 1 }, targetSize, 0.001, { minZoom: 0.25, maxZoom: 4 })).toEqual({
      x: 150,
      y: 120,
      zoom: 0.25,
    });

    expect(() => zoomViewportAtCenter(current, { width: 0, height: 320 }, 1.2)).toThrow(RangeError);
    expect(() => zoomViewportAtCenter(current, { width: 400, height: -10 }, 1.2)).toThrow(RangeError);
  });

  test('zoomViewportAtPoint and zoomViewportAtCenter avoid intermediate world-coordinate overflow and underflow', () => {
    // 1. Small zoom (1e-308) with finite ratio avoids intermediate (anchor - current) / zoom overflow.
    expect(zoomViewportAtPoint({ x: -100, y: 50, zoom: 1e-308 }, { x: 100, y: -50 }, 2)).toEqual({
      x: -300,
      y: 150,
      zoom: 2e-308,
    });
    expect(zoomViewportAtCenter({ x: -100, y: 0, zoom: 1e-308 }, { width: 800, height: 600 }, 2)).toEqual({
      x: -600,
      y: -300,
      zoom: 2e-308,
    });

    // 2. Opposite-sign anchor and offset avoid anchor - current overflow when the result is finite.
    const canceledAtPoint = zoomViewportAtPoint({ x: -1e308, y: 1e308, zoom: 2 }, { x: 1e308, y: -1e308 }, 0.5);
    expect(canceledAtPoint).toEqual({
      x: 0,
      y: 0,
      zoom: 1,
    });
    expect(Object.isFrozen(canceledAtPoint)).toBe(true);
    expect(Object.is(canceledAtPoint.x, 0)).toBe(true);
    expect(Object.is(canceledAtPoint.y, 0)).toBe(true);
    expect(zoomViewportAtPoint({ x: 0, y: 0, zoom: 1 }, { x: 1e308, y: -1e308 }, 2)).toEqual({
      x: -1e308,
      y: 1e308,
      zoom: 2,
    });
    const centerOppositeSign = zoomViewportAtCenter(
      { x: -1.5e308, y: -1.5e308, zoom: 2 },
      { width: 1.5e308, height: 1.5e308 },
      0.5,
    );
    expect(centerOppositeSign).toEqual({
      x: -3.75e307,
      y: -3.75e307,
      zoom: 1,
    });
    expect(Object.isFrozen(centerOppositeSign)).toBe(true);

    // 3. Large zoom avoids silent world-coordinate underflow to 0 on small offsets.
    expect(zoomViewportAtPoint({ x: 0, y: 0, zoom: 1e308 }, { x: 1e-20, y: -1e-20 }, 0.5)).toEqual({
      x: 5e-21,
      y: -5e-21,
      zoom: 5e307,
    });
    const centerLargeZoom = zoomViewportAtCenter({ x: 0, y: 0, zoom: 1e308 }, { width: 2e-20, height: 2e-20 }, 0.5);
    expect(centerLargeZoom).toEqual({
      x: 5e-21,
      y: 5e-21,
      zoom: 5e307,
    });
    expect(Object.isFrozen(centerLargeZoom)).toBe(true);

    // 4. Extreme zoom ratio overflow/underflow (including subnormal ratio and subnormal zoom)
    // still resolves accurate finite offsets and preserves anchor === current.
    expect(zoomViewportAtPoint({ x: 1e-300, y: 0, zoom: 1e-200 }, { x: 0, y: 0 }, 1e308, { minZoom: 1e200 })).toEqual({
      x: 1e100,
      y: 0,
      zoom: 1e200,
    });
    expect(zoomViewportAtPoint({ x: 1e300, y: 0, zoom: 1e200 }, { x: 0, y: 0 }, 1e-308, { maxZoom: 1e-200 })).toEqual({
      x: 1e-100,
      y: 0,
      zoom: 1e-200,
    });
    // Subnormal nextZoom / currentZoom ratio must not lose precision on normal inputs.
    const subnormalRatioA = zoomViewportAtPoint({ x: 1e308, y: 0, zoom: 1e200 }, { x: 0, y: 0 }, 1, {
      maxZoom: 2.5e-124,
    });
    expect(Math.abs(subnormalRatioA.x - 2.5e-16) / 2.5e-16).toBeLessThan(1e-12);
    expect(subnormalRatioA.y).toBe(0);
    expect(subnormalRatioA.zoom).toBe(2.5e-124);
    const subnormalRatioB = zoomViewportAtPoint({ x: 4e300, y: 0, zoom: 4e123 }, { x: 0, y: 0 }, 1e-308, {
      maxZoom: 1e-200,
    });
    expect(Math.abs(subnormalRatioB.x - 1e-23) / 1e-23).toBeLessThan(1e-12);
    expect(subnormalRatioB.y).toBe(0);
    expect(subnormalRatioB.zoom).toBe(1e-200);
    // Subnormal currentZoom with overflowing ratio and finite output must not throw RangeError.
    const subnormalZoomA = zoomViewportAtPoint({ x: 1e-10, y: 0, zoom: Number.MIN_VALUE }, { x: 0, y: 0 }, 1, {
      minZoom: 1e-10,
    });
    expect(Math.abs(subnormalZoomA.x - 1e-20 / Number.MIN_VALUE) / (1e-20 / Number.MIN_VALUE)).toBeLessThan(1e-12);
    expect(subnormalZoomA.y).toBe(0);
    expect(subnormalZoomA.zoom).toBe(1e-10);
    const subnormalZoomB = zoomViewportAtPoint({ x: 0, y: 0, zoom: 1e-320 }, { x: 1e-11, y: 0 }, 1, {
      minZoom: 1e-10,
    });
    const expectedSubnormalB = -((1e-11 * 1e-10) / 1e-320);
    expect(Math.abs(subnormalZoomB.x - expectedSubnormalB) / Math.abs(expectedSubnormalB)).toBeLessThan(1e-12);
    expect(subnormalZoomB.y).toBe(0);
    expect(subnormalZoomB.zoom).toBe(1e-10);
    const subnormalZoomCenter = zoomViewportAtCenter({ x: 0, y: 0, zoom: 1e-320 }, { width: 2e-11, height: 2e-11 }, 1, {
      minZoom: 1e-10,
    });
    expect(Math.abs(subnormalZoomCenter.x - expectedSubnormalB) / Math.abs(expectedSubnormalB)).toBeLessThan(1e-12);
    expect(Math.abs(subnormalZoomCenter.y - expectedSubnormalB) / Math.abs(expectedSubnormalB)).toBeLessThan(1e-12);
    expect(subnormalZoomCenter.zoom).toBe(1e-10);
    expect(Object.isFrozen(subnormalZoomCenter)).toBe(true);
    // Subnormal intermediate world = (anchor - current) / currentZoom must not lose precision on normal outputs.
    const subnormalWorldNormal = zoomViewportAtPoint(
      { x: 2.225073858507202e-308, y: 0, zoom: 0.67 },
      { x: 2.2250738585072014e-308, y: 0 },
      1,
      { minZoom: 1.7e308 },
    );
    const expectedSubnormalWorld = ((2.225073858507202e-308 - 2.2250738585072014e-308) * 1.7e308) / 0.67;
    expect(Math.abs(subnormalWorldNormal.x - expectedSubnormalWorld) / Math.abs(expectedSubnormalWorld)).toBeLessThan(
      1e-12,
    );
    expect(subnormalWorldNormal.y).toBe(0);
    expect(subnormalWorldNormal.zoom).toBe(1.7e308);
    const subnormalWorldCenter = zoomViewportAtCenter(
      { x: 0, y: 0, zoom: 0.67 },
      { width: 2 * Number.MIN_VALUE, height: 2 * Number.MIN_VALUE },
      1,
      { minZoom: 1.7e308 },
    );
    const expectedSubnormalCenter = -((Number.MIN_VALUE * 1.7e308) / 0.67);
    expect(Math.abs(subnormalWorldCenter.x - expectedSubnormalCenter) / Math.abs(expectedSubnormalCenter)).toBeLessThan(
      1e-12,
    );
    expect(Math.abs(subnormalWorldCenter.y - expectedSubnormalCenter) / Math.abs(expectedSubnormalCenter)).toBeLessThan(
      1e-12,
    );
    expect(subnormalWorldCenter.zoom).toBe(1.7e308);
    expect(Object.isFrozen(subnormalWorldCenter)).toBe(true);
    expect(zoomViewportAtPoint({ x: 100, y: 50, zoom: 1e-200 }, { x: 100, y: 50 }, 1e308, { minZoom: 1e200 })).toEqual({
      x: 100,
      y: 50,
      zoom: 1e200,
    });

    // 5. True output overflow still fails explicitly with RangeError.
    expect(() => zoomViewportAtPoint({ x: -1e308, y: 0, zoom: 1 }, { x: 1e308, y: 0 }, 2)).toThrow(RangeError);
    expect(() => zoomViewportAtCenter({ x: -1e308, y: 0, zoom: 1 }, { width: 1e308, height: 100 }, 2)).toThrow(
      RangeError,
    );
  });
});

describe('fit viewport helpers', () => {
  test('fitViewportToRect defaults padding to 0 with no hardcoded zoom limits and centers the rect', () => {
    const fitted = fitViewportToRect({ x: 0, y: 0, width: 100, height: 50 }, { width: 1000, height: 1000 });
    // Limiting dimension is width: 1000 / 100 = 10 (not clamped to a product limit like 4).
    // Rect center (50, 25), target center (500, 500) -> x = 0, y = 250.
    expect(fitted).toEqual({ x: 0, y: 250, zoom: 10 });
    expect(Object.is(fitted.x, 0)).toBe(true);
    expect(Object.isFrozen(fitted)).toBe(true);

    const options: FitViewportOptions = { minZoom: 0.25, maxZoom: 4, padding: 48 };
    expect(
      fitViewportToRect({ x: -100, y: -50, width: 300, height: 200 }, { width: 696, height: 696 }, options),
    ).toEqual({
      x: 248,
      y: 248,
      zoom: 2,
    });
    expect(fitViewportToRect({ x: 0, y: 0, width: 2000, height: 1000 }, { width: 400, height: 300 }, options)).toEqual({
      x: -50,
      y: 25,
      zoom: 0.25,
    });
  });

  test('fitViewportToRect safely handles zero-size and 1D rects without Infinity or NaN', () => {
    // Both width and height zero -> defaults to maxZoom ?? 1.
    expect(fitViewportToRect({ x: 10, y: 20, width: 0, height: 0 }, { width: 400, height: 300 })).toEqual({
      x: 190,
      y: 130,
      zoom: 1,
    });
    expect(
      fitViewportToRect({ x: 10, y: 20, width: 0, height: 0 }, { width: 400, height: 300 }, { maxZoom: 4 }),
    ).toEqual({
      x: 160,
      y: 70,
      zoom: 4,
    });
    expect(
      fitViewportToRect({ x: 10, y: 20, width: 0, height: 0 }, { width: 400, height: 300 }, { minZoom: 2 }),
    ).toEqual({
      x: 180,
      y: 110,
      zoom: 2,
    });

    // Horizontal segment (height === 0): fits width only.
    expect(fitViewportToRect({ x: 0, y: 50, width: 200, height: 0 }, { width: 400, height: 300 })).toEqual({
      x: 0,
      y: 50,
      zoom: 2,
    });

    // Vertical segment (width === 0): fits height only.
    expect(fitViewportToRect({ x: 50, y: 0, width: 0, height: 150 }, { width: 400, height: 300 })).toEqual({
      x: 100,
      y: 0,
      zoom: 2,
    });
  });

  test('fitViewportToRect explicitly rejects invalid rects, padding, limits, and padding * 2 >= targetSize with RangeError', () => {
    const rect: WorldRect = { x: 0, y: 0, width: 100, height: 100 };
    expect(() => fitViewportToRect({ x: 0, y: 0, width: -1, height: 10 }, { width: 400, height: 300 })).toThrow(
      RangeError,
    );
    expect(() => fitViewportToRect({ x: 0, y: 0, width: 10, height: -1 }, { width: 400, height: 300 })).toThrow(
      RangeError,
    );
    expect(() => fitViewportToRect(rect, { width: 0, height: 300 })).toThrow(RangeError);
    expect(() => fitViewportToRect(rect, { width: 400, height: 300 }, { padding: -1 })).toThrow(RangeError);
    expect(() => fitViewportToRect(rect, { width: 400, height: 300 }, { padding: Number.NaN })).toThrow(RangeError);
    expect(() => fitViewportToRect(rect, { width: 100, height: 300 }, { padding: 50 })).toThrow(RangeError);
    expect(() => fitViewportToRect(rect, { width: 100, height: 300 }, { padding: 60 })).toThrow(RangeError);
    expect(() => fitViewportToRect(rect, { width: 400, height: 100 }, { padding: 50 })).toThrow(RangeError);
    expect(() => fitViewportToRect(rect, { width: 400, height: 300 }, { minZoom: 0 })).toThrow(RangeError);
    expect(() => fitViewportToRect(rect, { width: 400, height: 300 }, { minZoom: 3, maxZoom: 2 })).toThrow(RangeError);
  });

  test('fitViewport returns null for empty nodes, fits CanvasNodes, and handles single zero-size nodes', () => {
    expect(fitViewport([], { width: 400, height: 300 })).toBeNull();
    expect(() => fitViewport([], { width: 0, height: 300 })).toThrow(RangeError);
    expect(() => fitViewport([], { width: 100, height: 300 }, { padding: 50 })).toThrow(RangeError);

    const unsizedNode: CanvasNode = { id: nodeId('point'), type: 'note', position: { x: 10, y: 20 }, data: null };
    expect(fitViewport([unsizedNode], { width: 400, height: 300 })).toEqual({ x: 190, y: 130, zoom: 1 });
    expect(fitViewport([unsizedNode], { width: 400, height: 300 }, { minZoom: 0.25, maxZoom: 4, padding: 48 })).toEqual(
      { x: 160, y: 70, zoom: 4 },
    );

    const nodes: readonly CanvasNode[] = [
      {
        id: nodeId('left'),
        type: 'step',
        position: { x: -100, y: -50 },
        size: { width: 100, height: 100 },
        data: null,
      },
      { id: nodeId('right'), type: 'step', position: { x: 100, y: 50 }, size: { width: 100, height: 100 }, data: null },
    ];
    expect(fitViewport(nodes, { width: 696, height: 696 }, { minZoom: 0.25, maxZoom: 4, padding: 48 })).toEqual({
      x: 248,
      y: 248,
      zoom: 2,
    });
  });

  test('rejects non-object, array, and non-array structural inputs with TypeError', () => {
    expect(() => createWorldRect(null as never, { x: 0, y: 0 })).toThrow(TypeError);
    expect(() => worldToScreen({ x: 0, y: 0 }, null as never)).toThrow(TypeError);
    expect(() => worldToScreen([] as never, { x: 0, y: 0, zoom: 1 })).toThrow(TypeError);
    expect(() => getNodesBounds(null as never)).toThrow(TypeError);
    expect(() => zoomViewportAtPoint({ x: 0, y: 0, zoom: 1 }, { x: 0, y: 0 }, 1, null as never)).toThrow(TypeError);
    expect(() => zoomViewportAtPoint({ x: 0, y: 0, zoom: 1 }, { x: 0, y: 0 }, 2, [] as never)).toThrow(TypeError);
    expect(() =>
      fitViewportToRect({ x: 0, y: 0, width: 10, height: 10 }, { width: 100, height: 100 }, null as never),
    ).toThrow(TypeError);
    expect(() =>
      fitViewportToRect({ x: 0, y: 0, width: 10, height: 10 }, { width: 100, height: 100 }, [] as never),
    ).toThrow(TypeError);
  });

  test('clampViewport clamps zoom and logical translation offsets, normalizes -0, and freezes output', () => {
    const extent: ViewportTranslateExtent = { minX: -100, minY: -50, maxX: 100, maxY: 50 };
    const constraints: ViewportConstraints = {
      zoomLimits: { minZoom: 0.5, maxZoom: 2 },
      translateExtent: extent,
    };

    const clampedHigh = clampViewport({ x: 250, y: -120, zoom: 5 }, constraints);
    expect(clampedHigh).toEqual({ x: 100, y: -50, zoom: 2 });
    expect(Object.isFrozen(clampedHigh)).toBe(true);

    const clampedLow = clampViewport({ x: -200, y: 90, zoom: 0.1 }, constraints);
    expect(clampedLow).toEqual({ x: -100, y: 50, zoom: 0.5 });

    const inside = clampViewport({ x: -0, y: -0, zoom: 1.5 }, constraints);
    expect(inside).toEqual({ x: 0, y: 0, zoom: 1.5 });
    expect(Object.is(inside.x, 0)).toBe(true);
    expect(Object.is(inside.y, 0)).toBe(true);

    const clampedZeroBound = clampViewport(
      { x: -10, y: 10, zoom: 1 },
      { translateExtent: { minX: -0, minY: -0, maxX: -0, maxY: -0 } },
    );
    expect(clampedZeroBound).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(Object.is(clampedZeroBound.x, 0)).toBe(true);
    expect(Object.is(clampedZeroBound.y, 0)).toBe(true);

    expect(clampViewport({ x: 15, y: -25, zoom: 3 })).toEqual({ x: 15, y: -25, zoom: 3 });
    expect(clampViewport({ x: 15, y: -25, zoom: 3 }, {})).toEqual({ x: 15, y: -25, zoom: 3 });
    expect(clampViewport({ x: 15, y: -25, zoom: 0.2 }, { zoomLimits: { minZoom: 0.5 } })).toEqual({
      x: 15,
      y: -25,
      zoom: 0.5,
    });
    expect(clampViewport({ x: 15, y: -25, zoom: 3 }, { zoomLimits: { maxZoom: 2 } })).toEqual({
      x: 15,
      y: -25,
      zoom: 2,
    });
  });

  test('clampViewport rejects invalid viewport and constraint inputs with TypeError or RangeError', () => {
    const valid: Viewport = { x: 0, y: 0, zoom: 1 };
    expect(() => clampViewport(null as never)).toThrow(TypeError);
    expect(() => clampViewport([] as never)).toThrow(TypeError);
    expect(() => clampViewport(valid, null as never)).toThrow(TypeError);
    expect(() => clampViewport(valid, [] as never)).toThrow(TypeError);
    expect(() => clampViewport(valid, { zoomLimits: null as never })).toThrow(TypeError);
    expect(() => clampViewport(valid, { zoomLimits: [] as never })).toThrow(TypeError);
    expect(() => clampViewport(valid, { translateExtent: null as never })).toThrow(TypeError);
    expect(() => clampViewport(valid, { translateExtent: [] as never })).toThrow(TypeError);

    expect(() => clampViewport({ x: Number.NaN, y: 0, zoom: 1 })).toThrow(RangeError);
    expect(() => clampViewport({ x: 0, y: Number.POSITIVE_INFINITY, zoom: 1 })).toThrow(RangeError);
    expect(() => clampViewport({ x: 0, y: 0, zoom: 0 })).toThrow(RangeError);
    expect(() => clampViewport({ x: 0, y: 0, zoom: -1 })).toThrow(RangeError);
    expect(() => clampViewport(valid, { zoomLimits: { minZoom: 0 } })).toThrow(RangeError);
    expect(() => clampViewport(valid, { zoomLimits: { maxZoom: -2 } })).toThrow(RangeError);
    expect(() => clampViewport(valid, { zoomLimits: { minZoom: 3, maxZoom: 1 } })).toThrow(RangeError);
    expect(() => clampViewport(valid, { translateExtent: { minX: Number.NaN, minY: 0, maxX: 10, maxY: 10 } })).toThrow(
      RangeError,
    );
    expect(() =>
      clampViewport(valid, { translateExtent: { minX: 0, minY: 0, maxX: Number.POSITIVE_INFINITY, maxY: 10 } }),
    ).toThrow(RangeError);
    expect(() => clampViewport(valid, { translateExtent: { minX: 20, minY: 0, maxX: 10, maxY: 10 } })).toThrow(
      RangeError,
    );
    expect(() => clampViewport(valid, { translateExtent: { minX: 0, minY: 20, maxX: 10, maxY: 10 } })).toThrow(
      RangeError,
    );
  });

  test('getNodesBounds and fitViewport reject sparse/inherited holes and invalid or unstable Proxy lengths', () => {
    const sampleNode = { position: { x: 10, y: 20 }, size: { width: 30, height: 40 } };

    // 1. Bare sparse hole and custom-prototype inherited element reject with TypeError.
    const bareSparse: unknown[] = [undefined];
    delete bareSparse[0];
    const inheritedSparse: unknown[] = [undefined];
    delete inheritedSparse[0];
    Object.setPrototypeOf(
      inheritedSparse,
      Object.create(Array.prototype, {
        0: { value: sampleNode, enumerable: true },
      }),
    );

    for (const badNodes of [bareSparse, inheritedSparse]) {
      expect(() => getNodesBounds(badNodes as never)).toThrow(TypeError);
      expect(() => fitViewport(badNodes as never, { width: 400, height: 300 })).toThrow(TypeError);
    }

    // 2. Sparse hole under global Array.prototype[0] pollution rejects with TypeError.
    const hadOwnZero = Object.hasOwn(Array.prototype, 0);
    const previousZeroDescriptor = Object.getOwnPropertyDescriptor(Array.prototype, 0);
    const globalSparse: unknown[] = [undefined];
    delete globalSparse[0];
    Object.defineProperty(Array.prototype, 0, {
      configurable: true,
      writable: true,
      value: sampleNode,
    });
    try {
      expect(() => getNodesBounds(globalSparse as never)).toThrow(TypeError);
      expect(() => fitViewport(globalSparse as never, { width: 400, height: 300 })).toThrow(TypeError);
    } finally {
      if (hadOwnZero && previousZeroDescriptor) {
        Object.defineProperty(Array.prototype, 0, previousZeroDescriptor);
      } else {
        delete (Array.prototype as unknown as Record<number, unknown>)[0];
      }
    }

    // 3. Single-read length capture: a mutating Proxy length is read once and stays consistent.
    let lengthReads = 0;
    const shrinkingProxy = new Proxy([sampleNode], {
      get(target, property, receiver) {
        if (property === 'length') {
          lengthReads += 1;
          return lengthReads === 1 ? 1 : 0;
        }
        return Reflect.get(target, property, receiver);
      },
    });
    expect(getNodesBounds(shrinkingProxy)).toEqual({ x: 10, y: 20, width: 30, height: 40 });
    expect(lengthReads).toBe(1);

    // 4. Invalid Proxy lengths fail before accessing any element.
    for (const [invalidLength, ExpectedError] of [
      ['1', TypeError],
      [null, TypeError],
      [undefined, TypeError],
      [Number.NaN, RangeError],
      [-1, RangeError],
      [1.5, RangeError],
      [Number.POSITIVE_INFINITY, RangeError],
      [0x1_0000_0000, RangeError],
    ] as const) {
      let elementAccesses = 0;
      const badLengthProxy = new Proxy([sampleNode], {
        get(target, property, receiver) {
          if (property === 'length') return invalidLength;
          elementAccesses += 1;
          return Reflect.get(target, property, receiver);
        },
        getOwnPropertyDescriptor(target, property) {
          if (property !== 'length') elementAccesses += 1;
          return Reflect.getOwnPropertyDescriptor(target, property);
        },
      });
      expect(() => getNodesBounds(badLengthProxy as never)).toThrow(ExpectedError);
      expect(elementAccesses).toBe(0);
    }
  });
});
