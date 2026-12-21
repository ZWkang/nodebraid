import { describe, expect, test } from 'bun:test';

import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';
import type { Viewport } from '@nodebraid/session-api';

import {
  buildProjectionSnapshot,
  captureOverlayAnchorTarget,
  computeCullingWorldBounds,
  resolveOverlayGeometryValue,
} from '../src/overlay-geometry';
import { translateEdgeForDrag } from '../src/renderer-state';

function createOverlayFixture(viewport: Viewport) {
  const kernel = createCanvasKernel();
  const n1 = nodeId('n1');
  const n2 = nodeId('n2');
  const n3 = nodeId('n3');
  const n4 = nodeId('n4');
  const n5 = nodeId('n5');
  const e1 = edgeId('e1');
  const e2 = edgeId('e2');
  kernel.transact((tx) => {
    tx.nodes.add({ id: n1, type: 'step', position: { x: 1e308, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.nodes.add({
      id: n2,
      type: 'step',
      position: { x: 1e308, y: 100 },
      size: { width: 100, height: 50 },
      data: null,
    });
    tx.nodes.add({
      id: n3,
      type: 'step',
      position: { x: 1.5e308, y: 0 },
      size: { width: 1e308, height: 1e308 },
      data: null,
    });
    tx.nodes.add({
      id: n4,
      type: 'step',
      position: { x: 5e307, y: 0 },
      size: { width: 0, height: 0 },
      data: null,
    });
    tx.nodes.add({
      id: n5,
      type: 'step',
      position: { x: 10, y: 20 },
      size: { width: 100, height: 50 },
      data: null,
    });
    tx.edges.add({ id: e1, type: 'flow', source: { nodeId: n1 }, target: { nodeId: n2 }, data: null });
    tx.edges.add({ id: e2, type: 'flow', source: { nodeId: n3 }, target: { nodeId: n1 }, data: null });
  });
  const snapshot = kernel.read().snapshot;
  const ports: PortSnapshot = Object.freeze({
    documentRevision: snapshot.revision,
    generation: 1,
    nodes: Object.freeze([
      Object.freeze({
        nodeId: n1,
        ports: Object.freeze([Object.freeze({ id: 'out', role: 'source', side: 'right', offset: 0.5 })]),
      }),
      Object.freeze({
        nodeId: n3,
        ports: Object.freeze([
          Object.freeze({ id: 'r1', role: 'source', side: 'right' }),
          Object.freeze({ id: 'r2', role: 'source', side: 'right' }),
          Object.freeze({ id: 'l1', role: 'target', side: 'left' }),
          Object.freeze({ id: 'l2', role: 'target', side: 'left' }),
        ]),
      }),
      Object.freeze({
        nodeId: n5,
        ports: Object.freeze([Object.freeze({ id: 'out', role: 'source', side: 'right', offset: 0.5 })]),
      }),
    ]),
  });
  const nodesById = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const edgesById = new Map(snapshot.edges.map((edge) => [edge.id, edge]));
  const lookup = {
    getNode: (id: ReturnType<typeof nodeId>) => nodesById.get(id),
    getEdge: (id: ReturnType<typeof edgeId>) => edgesById.get(id),
  };
  const projection = buildProjectionSnapshot(snapshot, { viewport, selection: { nodeIds: [], edgeIds: [] } }, null, {
    width: 800,
    height: 600,
  });
  return { n1, n2, n3, n4, n5, e1, e2, ports, lookup, projection };
}

function expectFiniteOverlay(geometry: ReturnType<typeof resolveOverlayGeometryValue>): void {
  expect(geometry).not.toBeNull();
  const g = geometry!;
  for (const value of [
    g.worldRect.x,
    g.worldRect.y,
    g.worldRect.width,
    g.worldRect.height,
    g.screenRect.x,
    g.screenRect.y,
    g.screenRect.width,
    g.screenRect.height,
    g.worldPoint.x,
    g.worldPoint.y,
    g.screenPoint.x,
    g.screenPoint.y,
  ]) {
    expect(Number.isFinite(value)).toBeTrue();
  }
}

describe('Canvas2D resolveOverlayGeometryValue overflow safety', () => {
  test('resolves finite overlay geometry for node, edge-label, and port targets under zoom, pan, and size overflow', () => {
    // 1. Zoom overflow (x = 1e308, zoom = 2) across node, edge-label, and port targets.
    const zoomed = createOverlayFixture({ x: 0, y: 0, zoom: 2 });
    const zoomedNode = resolveOverlayGeometryValue(
      { type: 'node', nodeId: zoomed.n1 },
      zoomed.lookup,
      zoomed.ports,
      zoomed.projection,
      undefined,
    );
    expectFiniteOverlay(zoomedNode);
    expect(zoomedNode!.screenRect.x).toBe(Number.MAX_VALUE);
    expect(zoomedNode!.screenPoint.x).toBe(Number.MAX_VALUE);
    expect(zoomedNode!.visible).toBeFalse();

    const zoomedEdge = resolveOverlayGeometryValue(
      { type: 'edge-label', edgeId: zoomed.e1 },
      zoomed.lookup,
      zoomed.ports,
      zoomed.projection,
      undefined,
    );
    expectFiniteOverlay(zoomedEdge);
    expect(zoomedEdge!.screenPoint.x).toBe(Number.MAX_VALUE);
    expect(zoomedEdge!.visible).toBeFalse();

    const zoomedPort = resolveOverlayGeometryValue(
      { type: 'port', nodeId: zoomed.n1, portId: 'out' },
      zoomed.lookup,
      zoomed.ports,
      zoomed.projection,
      undefined,
    );
    expectFiniteOverlay(zoomedPort);
    expect(zoomedPort!.screenPoint.x).toBe(Number.MAX_VALUE);
    expect(zoomedPort!.visible).toBeFalse();

    // 2. Pan overflow (x = 1e308, viewport.x = 1e308, zoom = 1).
    const panned = createOverlayFixture({ x: 1e308, y: 0, zoom: 1 });
    const pannedNode = resolveOverlayGeometryValue(
      { type: 'node', nodeId: panned.n1 },
      panned.lookup,
      panned.ports,
      panned.projection,
      undefined,
    );
    expectFiniteOverlay(pannedNode);
    expect(pannedNode!.screenRect.x).toBe(Number.MAX_VALUE);
    expect(pannedNode!.visible).toBeFalse();

    // 3. Position + size/2, size * zoom, straight-edge endpoint, and multi-port along() overflow.
    const hugeNode = resolveOverlayGeometryValue(
      { type: 'node', nodeId: zoomed.n3 },
      zoomed.lookup,
      zoomed.ports,
      zoomed.projection,
      undefined,
    );
    expectFiniteOverlay(hugeNode);
    expect(hugeNode!.worldPoint.x).toBe(Number.MAX_VALUE);
    expect(hugeNode!.screenRect.width).toBe(Number.MAX_VALUE);
    expect(hugeNode!.screenRect.height).toBe(Number.MAX_VALUE);

    const hugeEdge = resolveOverlayGeometryValue(
      { type: 'edge-label', edgeId: zoomed.e2 },
      zoomed.lookup,
      zoomed.ports,
      zoomed.projection,
      undefined,
    );
    expectFiniteOverlay(hugeEdge);

    const hugeRightPort = resolveOverlayGeometryValue(
      { type: 'port', nodeId: zoomed.n3, portId: 'r2' },
      zoomed.lookup,
      zoomed.ports,
      zoomed.projection,
      undefined,
    );
    expectFiniteOverlay(hugeRightPort);
    expect(hugeRightPort!.worldPoint.x).toBe(Number.MAX_VALUE);
    expect(hugeRightPort!.worldPoint.y).toBeCloseTo((2 / 3) * 1e308, -295);

    const hugeLeftPort = resolveOverlayGeometryValue(
      { type: 'port', nodeId: zoomed.n3, portId: 'l2' },
      zoomed.lookup,
      zoomed.ports,
      zoomed.projection,
      undefined,
    );
    expectFiniteOverlay(hugeLeftPort);
    expect(hugeLeftPort!.worldPoint.y).toBeCloseTo((2 / 3) * 1e308, -295);

    // 4. Opposite-sign pan cancels zoomed coordinate overflow cleanly for on-screen overlays and preserves zero-size width.
    const cancelled = createOverlayFixture({ x: -1e308, y: 0, zoom: 2 });
    const onScreenZero = resolveOverlayGeometryValue(
      { type: 'node', nodeId: cancelled.n4 },
      cancelled.lookup,
      cancelled.ports,
      cancelled.projection,
      undefined,
    );
    expectFiniteOverlay(onScreenZero);
    expect(onScreenZero!.screenRect).toEqual({ x: 0, y: 0, width: 0, height: 0 });
    expect(onScreenZero!.screenPoint).toEqual({ x: 0, y: 0 });
    expect(onScreenZero!.visible).toBeTrue();

    const halfCancelled = createOverlayFixture({ x: -1.5e308, y: 0, zoom: 2 });
    const halfCancelledNode = resolveOverlayGeometryValue(
      { type: 'node', nodeId: halfCancelled.n1 },
      halfCancelled.lookup,
      halfCancelled.ports,
      halfCancelled.projection,
      undefined,
    );
    expectFiniteOverlay(halfCancelledNode);
    expect(halfCancelledNode!.screenRect.x).toBe(5e307);

    // 5. Normal-range projection and INVALID_OVERLAY_TARGET rejection remain exact.
    const normal = createOverlayFixture({ x: 20, y: -10, zoom: 2 });
    const normalNode = resolveOverlayGeometryValue(
      { type: 'node', nodeId: normal.n5 },
      normal.lookup,
      normal.ports,
      normal.projection,
      undefined,
    );
    expect(normalNode).toEqual({
      worldRect: { x: 10, y: 20, width: 100, height: 50 },
      screenRect: { x: 40, y: 30, width: 200, height: 100 },
      worldPoint: { x: 60, y: 45 },
      screenPoint: { x: 140, y: 80 },
      visible: true,
    });
    const normalPort = resolveOverlayGeometryValue(
      { type: 'port', nodeId: normal.n5, portId: 'out' },
      normal.lookup,
      normal.ports,
      normal.projection,
      undefined,
    );
    expect(normalPort).toEqual({
      worldRect: { x: 110, y: 45, width: 0, height: 0 },
      screenRect: { x: 240, y: 80, width: 0, height: 0 },
      worldPoint: { x: 110, y: 45 },
      screenPoint: { x: 240, y: 80 },
      visible: true,
    });

    expect(() => captureOverlayAnchorTarget(null as never)).toThrow(RendererError);
    expect(() => captureOverlayAnchorTarget({ type: 'node', nodeId: '' as never })).toThrow(RendererError);
    expect(() => captureOverlayAnchorTarget({ type: 'unknown' } as never)).toThrow(RendererError);
  });
});

describe('Canvas2D computeCullingWorldBounds and translateEdgeForDrag overflow safety', () => {
  test('avoids Infinity-Infinity NaN collapse at tiny zoom and preserves exact huge-zoom bounds', () => {
    // 1. Tiny zoom where both -viewport/zoom and overscan/zoom overflow +Infinity must not collapse minX/minY to 0.
    expect(computeCullingWorldBounds({ x: -100, y: -100, zoom: 1e-307 }, { width: 800, height: 600 }, 120)).toEqual({
      minX: -Number.MAX_VALUE,
      minY: -Number.MAX_VALUE,
      maxX: Number.MAX_VALUE,
      maxY: Number.MAX_VALUE,
    });

    // 2. Symmetrically, positive offset exceeding targetSize + overscan at tiny zoom must clamp maxX/maxY to -MAX_VALUE.
    expect(computeCullingWorldBounds({ x: 1000, y: 1000, zoom: 1e-307 }, { width: 800, height: 600 }, 120)).toEqual({
      minX: -Number.MAX_VALUE,
      minY: -Number.MAX_VALUE,
      maxX: -Number.MAX_VALUE,
      maxY: -Number.MAX_VALUE,
    });

    // 3. Huge zoom divides directly without 1/zoom subnormal precision loss.
    expect(
      computeCullingWorldBounds(
        { x: -Number.MAX_VALUE, y: -Number.MAX_VALUE, zoom: Number.MAX_VALUE },
        { width: 800, height: 600 },
        0,
      ),
    ).toEqual({ minX: 1, minY: 1, maxX: 1, maxY: 1 });

    // 4. Overflowing screen numerator with zoom > 1 recovers exact finite world bounds via split division.
    expect(
      computeCullingWorldBounds({ x: -1.5e308, y: 1.5e308, zoom: 2 }, { width: 1.5e308, height: 0 }, 1e308),
    ).toEqual({
      minX: 2.5e307,
      minY: -1.25e308,
      maxX: Number.MAX_VALUE,
      maxY: -2.5e307,
    });

    // 5. Normal-range culling bounds and +0 normalization remain exact.
    const normal = computeCullingWorldBounds({ x: -200, y: 100, zoom: 0.5 }, { width: 400, height: 300 }, 120);
    expect(normal).toEqual({ minX: 160, minY: -440, maxX: 1440, maxY: 640 });
    const zero = computeCullingWorldBounds({ x: 0, y: 0, zoom: 1 }, { width: 400, height: 300 }, 0);
    expect(Object.is(zero.minX, 0)).toBeTrue();
    expect(Object.is(zero.minY, 0)).toBeTrue();
  });

  test('translates edge waypoints across spanning drags and clamps genuinely overflowing waypoints', () => {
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

    // 1. Spanning drag (-1e308 -> +1e308, true delta = +2e308): finite waypoint recovers +1e308; overflowing clamps to +MAX_VALUE.
    const spanningCandidates = new Map([
      [a, { basePosition: { x: -1e308, y: -1e308 }, position: { x: 1e308, y: 1e308 } }],
      [b, { basePosition: { x: -1e308, y: -1e308 }, position: { x: 1e308, y: 1e308 } }],
    ]);
    const spanningTranslated = translateEdgeForDrag(edge, spanningCandidates);
    expect(spanningTranslated.waypoints).toEqual([
      { x: 1e308, y: 1e308 },
      { x: Number.MAX_VALUE, y: Number.MAX_VALUE },
    ]);

    // 2. Opposite spanning endpoint drags cancel to exact net-zero without producing NaN.
    const cancelingCandidates = new Map([
      [a, { basePosition: { x: -1e308, y: 1e308 }, position: { x: 1e308, y: -1e308 } }],
      [b, { basePosition: { x: 1e308, y: -1e308 }, position: { x: -1e308, y: 1e308 } }],
    ]);
    expect(translateEdgeForDrag(edge, cancelingCandidates)).toBe(edge);

    // 3. Finite delta that overflows waypoint sum clamps cleanly to ±Number.MAX_VALUE.
    const finiteOverflowCandidates = new Map([
      [a, { basePosition: { x: 0, y: 0 }, position: { x: 1e308, y: -1e308 } }],
      [b, { basePosition: { x: 0, y: 0 }, position: { x: 1e308, y: -1e308 } }],
    ]);
    const finiteOverflow = translateEdgeForDrag(
      { ...edge, waypoints: [{ x: 1e308, y: -1e308 }] },
      finiteOverflowCandidates,
    );
    expect(finiteOverflow.waypoints).toEqual([{ x: Number.MAX_VALUE, y: -Number.MAX_VALUE }]);

    // 4. Asymmetric spanning drag (one endpoint moves +3e308, other stays fixed -> finite average delta +1.5e308).
    const asymmetricCandidates = new Map([
      [a, { basePosition: { x: -1.5e308, y: 0 }, position: { x: 1.5e308, y: 0 } }],
      [b, { basePosition: { x: 0, y: 0 }, position: { x: 0, y: 0 } }],
    ]);
    const asymmetric = translateEdgeForDrag({ ...edge, waypoints: [{ x: -1e308, y: -0 }] }, asymmetricCandidates);
    expect(asymmetric.waypoints).toEqual([{ x: 5e307, y: 0 }]);
    expect(Object.is(asymmetric.waypoints![0]!.y, 0)).toBeTrue();
  });
});
