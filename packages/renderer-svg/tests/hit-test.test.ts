import { describe, expect, test } from 'bun:test';

import { edgeId, nodeId, type CanvasEdge, type CanvasNode, type EdgeId, type NodeId } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import type { SessionSnapshot, Viewport } from '@nodebraid/session-api';
import { createSpatialIndex } from '@nodebraid/spatial-index';

import { hitTestProjection, type HitTestScene } from '../src/hit-test';
import {
  normalizeContextMenuInput,
  normalizeDoubleClickInput,
  normalizePointerInput,
  normalizeWheelInput,
} from '../src/input-normalization';
import { FLAT_NODE_HIERARCHY } from '../src/node-hierarchy';

const emptyPorts: PortSnapshot = Object.freeze({
  documentRevision: 0,
  generation: 0,
  nodes: Object.freeze([]),
});

function createFakeSvgTarget(width: number, height: number): SVGSVGElement {
  const identityMatrix = {
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    e: 0,
    f: 0,
    inverse() {
      return identityMatrix;
    },
  };
  return {
    isConnected: true,
    getScreenCTM: () => identityMatrix,
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height, right: width, bottom: height }),
  } as unknown as SVGSVGElement;
}

function createScene(
  nodeList: readonly CanvasNode[],
  edgeList: readonly CanvasEdge[],
  viewport: Viewport = { x: 0, y: 0, zoom: 1 },
  edgeHitTolerance = 4,
): HitTestScene {
  const nodes = new Map<NodeId, CanvasNode>();
  const edges = new Map<EdgeId, CanvasEdge>();
  const nodeSpatial = createSpatialIndex<NodeId>();
  const edgeSpatial = createSpatialIndex<EdgeId>();

  for (const node of nodeList) {
    nodes.set(node.id, node);
    const width = node.size?.width ?? 0;
    const height = node.size?.height ?? 0;
    const maxX = Number.isFinite(node.position.x + width) ? node.position.x + width : Number.MAX_VALUE;
    const maxY = Number.isFinite(node.position.y + height) ? node.position.y + height : Number.MAX_VALUE;
    nodeSpatial.update({
      id: node.id,
      bounds: { minX: node.position.x, minY: node.position.y, maxX, maxY },
    });
  }

  for (const edge of edgeList) {
    edges.set(edge.id, edge);
    const src = nodes.get(edge.source.nodeId)!;
    const dst = nodes.get(edge.target.nodeId)!;
    const sx = src.position.x + (src.size?.width ?? 0) / 2;
    const sy = src.position.y + (src.size?.height ?? 0) / 2;
    const tx = dst.position.x + (dst.size?.width ?? 0) / 2;
    const ty = dst.position.y + (dst.size?.height ?? 0) / 2;
    edgeSpatial.update({
      id: edge.id,
      bounds: {
        minX: Math.min(sx, tx),
        minY: Math.min(sy, ty),
        maxX: Math.max(sx, tx),
        maxY: Math.max(sy, ty),
      },
    });
  }

  return {
    getNode: (id) => nodes.get(id),
    getEdge: (id) => edges.get(id),
    nodeSpatial,
    edgeSpatial,
    portSnapshot: emptyPorts,
    portsByNode: new Map(),
    sessionSnapshot: {
      viewport,
      selection: { nodeIds: [], edgeIds: [] },
    },
    edgeHitTolerance,
    connectionAnchorHitTolerance: 8,
    includeEdgeEndpoints: false,
    includeEdgeWaypoints: false,
    includeResizeHandles: false,
    hierarchy: FLAT_NODE_HIERARCHY,
  };
}

describe('SVG hitTestProjection straight-edge distance', () => {
  test('hits and misses large-coordinate, spanning, diagonal, and zoomed straight edges without overflow', () => {
    const svgTarget = createFakeSvgTarget(400, 300);

    // 1. Spanning horizontal edge (-1e155, 50) -> (1e155, 50): dx^2 overflows Infinity in naive distanceToSegment.
    const n1 = nodeId('n1');
    const n2 = nodeId('n2');
    const e1 = edgeId('e1');
    const scene1 = createScene(
      [
        { id: n1, type: 'step', position: { x: -1e155, y: 30 }, size: { width: 40, height: 40 }, data: null },
        { id: n2, type: 'step', position: { x: 1e155, y: 30 }, size: { width: 40, height: 40 }, data: null },
      ],
      [{ id: e1, type: 'flow', source: { nodeId: n1 }, target: { nodeId: n2 }, data: null }],
    );
    expect(hitTestProjection({ x: 100, y: 50 }, svgTarget, scene1)).toEqual({
      type: 'edge',
      edgeId: e1,
      worldPoint: { x: 100, y: 50 },
    });
    expect(hitTestProjection({ x: 100, y: 53 }, svgTarget, scene1)?.type).toBe('edge');
    expect(hitTestProjection({ x: 100, y: 56 }, svgTarget, scene1)?.type).toBe('canvas');

    // 2. One-sided large edge (0, 50) -> (1e155, 50): naive projection collapses to 0 and misses (100, 50).
    const n3 = nodeId('n3');
    const n4 = nodeId('n4');
    const e2 = edgeId('e2');
    const scene2 = createScene(
      [
        { id: n3, type: 'step', position: { x: -20, y: 30 }, size: { width: 40, height: 40 }, data: null },
        { id: n4, type: 'step', position: { x: 1e155, y: 30 }, size: { width: 40, height: 40 }, data: null },
      ],
      [{ id: e2, type: 'flow', source: { nodeId: n3 }, target: { nodeId: n4 }, data: null }],
    );
    expect(hitTestProjection({ x: 100, y: 50 }, svgTarget, scene2)).toEqual({
      type: 'edge',
      edgeId: e2,
      worldPoint: { x: 100, y: 50 },
    });
    expect(hitTestProjection({ x: 100, y: 60 }, svgTarget, scene2)?.type).toBe('canvas');

    // 3. Extreme spanning ±1e308 horizontal edge with zoom = 2 (source.x * zoom would overflow Infinity).
    const n5 = nodeId('n5');
    const n6 = nodeId('n6');
    const e3 = edgeId('e3');
    const scene3 = createScene(
      [
        { id: n5, type: 'step', position: { x: -1e308, y: 30 }, size: { width: 40, height: 40 }, data: null },
        { id: n6, type: 'step', position: { x: 1e308, y: 30 }, size: { width: 40, height: 40 }, data: null },
      ],
      [{ id: e3, type: 'flow', source: { nodeId: n5 }, target: { nodeId: n6 }, data: null }],
      { x: 0, y: 0, zoom: 2 },
      4,
    );
    expect(hitTestProjection({ x: 100, y: 100 }, svgTarget, scene3)).toEqual({
      type: 'edge',
      edgeId: e3,
      worldPoint: { x: 50, y: 50 },
    });
    expect(hitTestProjection({ x: 100, y: 103 }, svgTarget, scene3)?.type).toBe('edge');
    expect(hitTestProjection({ x: 100, y: 106 }, svgTarget, scene3)?.type).toBe('canvas');

    // 4. Spanning diagonal edge (-5e307, -1e308) -> (5e307, 1e308) avoids catastrophic absorption on off-diagonal points.
    const n7 = nodeId('n7');
    const n8 = nodeId('n8');
    const e4 = edgeId('e4');
    const scene4 = createScene(
      [
        { id: n7, type: 'step', position: { x: -5e307, y: -1e308 }, size: { width: 10, height: 10 }, data: null },
        { id: n8, type: 'step', position: { x: 5e307, y: 1e308 }, size: { width: 10, height: 10 }, data: null },
      ],
      [{ id: e4, type: 'flow', source: { nodeId: n7 }, target: { nodeId: n8 }, data: null }],
    );
    expect(hitTestProjection({ x: 50, y: 100 }, svgTarget, scene4)?.type).toBe('edge');
    expect(hitTestProjection({ x: 100, y: 50 }, svgTarget, scene4)?.type).toBe('canvas');

    // 5. Endpoint-projection absorption check on huge diagonal (-1e308, -1e308) -> (0, 0).
    // With edgeHitTolerance = 10, world (10, 10) passes broad-phase (<= 10 from [maxX=0, maxY=0])
    // yet is 10*sqrt(2) ~= 14.14px past the endpoint (0, 0) -> miss;
    // (-10, -10) lies inside the segment -> hit; (-20, -6) is 9.90px off -> hit; (-20, -5) is 10.61px off -> miss.
    const n9 = nodeId('n9');
    const n10 = nodeId('n10');
    const e5 = edgeId('e5');
    const scene5 = createScene(
      [
        { id: n9, type: 'step', position: { x: -1e308, y: -1e308 }, size: { width: 4, height: 4 }, data: null },
        { id: n10, type: 'step', position: { x: -2, y: -2 }, size: { width: 4, height: 4 }, data: null },
      ],
      [{ id: e5, type: 'flow', source: { nodeId: n9 }, target: { nodeId: n10 }, data: null }],
      { x: 100, y: 100, zoom: 1 },
      10,
    );
    expect(hitTestProjection({ x: 110, y: 110 }, svgTarget, scene5)?.type).toBe('canvas');
    expect(hitTestProjection({ x: 90, y: 90 }, svgTarget, scene5)).toEqual({
      type: 'edge',
      edgeId: e5,
      worldPoint: { x: -10, y: -10 },
    });
    expect(hitTestProjection({ x: 80, y: 94 }, svgTarget, scene5)?.type).toBe('edge');
    expect(hitTestProjection({ x: 80, y: 95 }, svgTarget, scene5)?.type).toBe('canvas');
  });

  test('avoids pan-absorption false hits on large-pan viewports, mixed pan+zoom overflow, zero-length, tiny-scale, and non-finite worldPoint', () => {
    const svgTarget = createFakeSvgTarget(400, 300);

    // 1. Large-pan viewport at x = 1e155, 1e17, and 1e16: vertical edge projects to screen x = 0, y in [0, 100].
    for (const [offset, missX] of [
      [1e155, 399],
      [1e17, 7],
      [1e16, 4.5],
    ] as const) {
      const a = nodeId('a');
      const b = nodeId('b');
      const e = edgeId('e');
      const scene = createScene(
        [
          { id: a, type: 'step', position: { x: offset, y: 0 }, size: { width: 0, height: 0 }, data: null },
          { id: b, type: 'step', position: { x: offset, y: 100 }, size: { width: 0, height: 0 }, data: null },
        ],
        [{ id: e, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null }],
        { x: -offset, y: 0, zoom: 1 },
        4,
      );
      expect(hitTestProjection({ x: 0, y: 50 }, svgTarget, scene)?.type).toBe('edge');
      expect(hitTestProjection({ x: 3, y: 50 }, svgTarget, scene)?.type).toBe('edge');
      expect(hitTestProjection({ x: missX, y: 50 }, svgTarget, scene)?.type).toBe('canvas');
    }

    // 2. Mixed large-pan + endpoint-zoom overflow: (5e307, -1e308) -> (5e307, 1e308) at viewport = { x: -1e308, y: 0, zoom: 2 }.
    // Projects to screen x = 0 spanning y in [-2e308, 2e308].
    const m1 = nodeId('m1');
    const m2 = nodeId('m2');
    const em = edgeId('em');
    const mixedScene = createScene(
      [
        { id: m1, type: 'step', position: { x: 5e307, y: -1e308 }, size: { width: 0, height: 0 }, data: null },
        { id: m2, type: 'step', position: { x: 5e307, y: 1e308 }, size: { width: 0, height: 0 }, data: null },
      ],
      [{ id: em, type: 'flow', source: { nodeId: m1 }, target: { nodeId: m2 }, data: null }],
      { x: -1e308, y: 0, zoom: 2 },
      4,
    );
    expect(hitTestProjection({ x: 3, y: 50 }, svgTarget, mixedScene)?.type).toBe('edge');
    expect(hitTestProjection({ x: 399, y: 50 }, svgTarget, mixedScene)?.type).toBe('canvas');

    // 3. Spanning diagonal with non-zero pan: (-5e307, -1e308) -> (5e307, 1e308) at viewport = { x: 20, y: 10, zoom: 1 }.
    // World (0, 0) maps to screen (20, 10) -> must hit; (100, 10) is 80*2/sqrt(5) ~= 71.6px away -> must miss.
    const d1 = nodeId('d1');
    const d2 = nodeId('d2');
    const ed = edgeId('ed');
    const pannedDiagScene = createScene(
      [
        { id: d1, type: 'step', position: { x: -5e307, y: -1e308 }, size: { width: 10, height: 10 }, data: null },
        { id: d2, type: 'step', position: { x: 5e307, y: 1e308 }, size: { width: 10, height: 10 }, data: null },
      ],
      [{ id: ed, type: 'flow', source: { nodeId: d1 }, target: { nodeId: d2 }, data: null }],
      { x: 20, y: 10, zoom: 1 },
      4,
    );
    expect(hitTestProjection({ x: 20, y: 10 }, svgTarget, pannedDiagScene)?.type).toBe('edge');
    expect(hitTestProjection({ x: 100, y: 10 }, svgTarget, pannedDiagScene)?.type).toBe('canvas');

    // 4. Non-finite worldPoint (zoom = 1e-308, viewport = (50, 50)): (53 - 50) / 1e-308 overflows to Infinity,
    // while edge (0, 0) -> (1e308, 0) projects to screen (50, 50) -> (51, 50) (hits at x=53, misses at x=56).
    const nf1 = nodeId('nf1');
    const nf2 = nodeId('nf2');
    const enf = edgeId('enf');
    const nonFiniteWorldScene = createScene(
      [
        { id: nf1, type: 'step', position: { x: 0, y: 0 }, size: { width: 0, height: 0 }, data: null },
        { id: nf2, type: 'step', position: { x: 1e308, y: 0 }, size: { width: 0, height: 0 }, data: null },
      ],
      [{ id: enf, type: 'flow', source: { nodeId: nf1 }, target: { nodeId: nf2 }, data: null }],
      { x: 50, y: 50, zoom: 1e-308 },
      4,
    );
    expect(hitTestProjection({ x: 53, y: 50 }, svgTarget, nonFiniteWorldScene)?.type).toBe('edge');
    expect(hitTestProjection({ x: 56, y: 50 }, svgTarget, nonFiniteWorldScene)?.type).toBe('canvas');

    // 5. Degenerate zero-length straight edge at (50, 50) hits within tolerance and misses outside.
    const z1 = nodeId('z1');
    const z2 = nodeId('z2');
    const ez = edgeId('ez');
    const zeroLenScene = createScene(
      [
        { id: z1, type: 'step', position: { x: 50, y: 50 }, size: { width: 0, height: 0 }, data: null },
        { id: z2, type: 'step', position: { x: 50, y: 50 }, size: { width: 0, height: 0 }, data: null },
      ],
      [{ id: ez, type: 'flow', source: { nodeId: z1 }, target: { nodeId: z2 }, data: null }],
      { x: 0, y: 0, zoom: 1 },
      4,
    );
    expect(hitTestProjection({ x: 53, y: 50 }, svgTarget, zeroLenScene)?.type).toBe('edge');
    expect(hitTestProjection({ x: 55, y: 50 }, svgTarget, zeroLenScene)?.type).toBe('canvas');

    // 6. Tiny/sub-1e-150 coordinates with large zoom (1e200): edge (0, 50e-200) -> (200e-200, 50e-200) projects to (0, 50) -> (200, 50).
    const t1 = nodeId('t1');
    const t2 = nodeId('t2');
    const et = edgeId('et');
    const tinyScene = createScene(
      [
        { id: t1, type: 'step', position: { x: 0, y: 50e-200 }, size: { width: 0, height: 0 }, data: null },
        { id: t2, type: 'step', position: { x: 200e-200, y: 50e-200 }, size: { width: 0, height: 0 }, data: null },
      ],
      [{ id: et, type: 'flow', source: { nodeId: t1 }, target: { nodeId: t2 }, data: null }],
      { x: 0, y: 0, zoom: 1e200 },
      4,
    );
    expect(hitTestProjection({ x: 100, y: 53 }, svgTarget, tinyScene)?.type).toBe('edge');
    expect(hitTestProjection({ x: 100, y: 56 }, svgTarget, tinyScene)?.type).toBe('canvas');
  });

  test('handles spanning screen/viewport coordinates across handles, nodes, and input normalization without overflow', () => {
    const svgTarget = createFakeSvgTarget(1.5e308, 1000);
    const spanningViewport: Viewport = { x: -1e308, y: 0, zoom: 2 };

    // 1. Connection-anchor hit at exact world (1e308, 25) from screen (1e308, 50).
    const n1 = nodeId('span-anchor');
    const anchorScene = createScene(
      [{ id: n1, type: 'step', position: { x: 1e308, y: 0 }, size: { width: 100, height: 50 }, data: null }],
      [],
      spanningViewport,
    );
    expect(hitTestProjection({ x: 1e308, y: 50 }, svgTarget, anchorScene)).toEqual({
      type: 'connection-anchor',
      nodeId: n1,
      role: 'source',
      worldPoint: { x: 1e308, y: 25 },
    });

    // 2. Port hit at exact world (1e308, 25) when port worldPoint * zoom overflows Infinity.
    const p1 = 'in';
    const portNode = {
      nodeId: n1,
      ports: Object.freeze([
        Object.freeze({ id: p1, role: 'target' as const, side: 'left' as const, offset: 0.5, order: 0 }),
      ]),
    };
    const portScene: HitTestScene = {
      ...anchorScene,
      portSnapshot: Object.freeze({ documentRevision: 1, generation: 1, nodes: Object.freeze([portNode]) }),
      portsByNode: new Map([[n1, portNode]]),
    };
    expect(hitTestProjection({ x: 1e308, y: 50 }, svgTarget, portScene)).toEqual({
      type: 'port',
      nodeId: n1,
      portId: p1,
      role: 'target',
      worldPoint: { x: 1e308, y: 25 },
    });

    // 3. Selected edge-endpoint hit at inset source handle world (1e308, 41) => screen (1e308, 82).
    const n2 = nodeId('span-dst');
    const e1 = edgeId('span-edge');
    const endpointBase = createScene(
      [
        { id: n1, type: 'step', position: { x: 1e308, y: 0 }, size: { width: 100, height: 50 }, data: null },
        { id: n2, type: 'step', position: { x: 1e308, y: 200 }, size: { width: 100, height: 50 }, data: null },
      ],
      [{ id: e1, type: 'flow', source: { nodeId: n1 }, target: { nodeId: n2 }, data: null }],
      spanningViewport,
    );
    const endpointScene: HitTestScene = {
      ...endpointBase,
      includeEdgeEndpoints: true,
      sessionSnapshot: { viewport: spanningViewport, selection: { nodeIds: [], edgeIds: [e1] } },
    };
    expect(hitTestProjection({ x: 1e308, y: 82 }, svgTarget, endpointScene)).toEqual({
      type: 'edge-endpoint',
      edgeId: e1,
      endpoint: 'source',
      worldPoint: { x: 1e308, y: 41 },
    });

    // 4. Node body hit when away from anchors on spanning coordinates.
    const bodyNode = nodeId('span-body');
    const bodyScene = createScene(
      [{ id: bodyNode, type: 'step', position: { x: 1e308, y: 0 }, size: { width: 100, height: 200 }, data: null }],
      [],
      spanningViewport,
    );
    expect(hitTestProjection({ x: 1e308, y: 50 }, svgTarget, bodyScene)).toEqual({
      type: 'node',
      nodeId: bodyNode,
      worldPoint: { x: 1e308, y: 25 },
    });

    // 5. High-zoom spanning handle (zoom > |world|): world.x = 1.5, zoom = 1.5e308, viewport.x = -1.5e308 => screen.x = 7.5e307.
    const hiZoomNode = nodeId('hi-zoom');
    const hiZoomScene = createScene(
      [
        {
          id: hiZoomNode,
          type: 'step',
          position: { x: 1.5, y: 0 },
          size: { width: 1e-300, height: 1e-308 },
          data: null,
        },
      ],
      [],
      { x: -1.5e308, y: 0, zoom: 1.5e308 },
    );
    expect(hitTestProjection({ x: 7.5e307, y: 0 }, svgTarget, hiZoomScene)?.type).toBe('connection-anchor');

    // 6. Off-screen overflowing handles (selected-edge endpoint and wide-node anchor) invoke worldToScreenAxis(1e308, 2, 0) without throwing or false-hitting.
    const offscreenEdgeBase = createScene(
      [
        { id: n1, type: 'step', position: { x: 1e308, y: 0 }, size: { width: 100, height: 50 }, data: null },
        { id: n2, type: 'step', position: { x: 1e308, y: 200 }, size: { width: 100, height: 50 }, data: null },
      ],
      [{ id: e1, type: 'flow', source: { nodeId: n1 }, target: { nodeId: n2 }, data: null }],
      { x: 0, y: 0, zoom: 2 },
    );
    const offscreenEdgeScene: HitTestScene = {
      ...offscreenEdgeBase,
      includeEdgeEndpoints: true,
      sessionSnapshot: { viewport: { x: 0, y: 0, zoom: 2 }, selection: { nodeIds: [], edgeIds: [e1] } },
    };
    expect(hitTestProjection({ x: 100, y: 50 }, createFakeSvgTarget(400, 300), offscreenEdgeScene)).toEqual({
      type: 'canvas',
      worldPoint: { x: 50, y: 25 },
    });
    const wideOverflowNode = nodeId('wide-overflow');
    const wideOverflowScene = createScene(
      [
        {
          id: wideOverflowNode,
          type: 'step',
          position: { x: 0, y: 0 },
          size: { width: 1e308, height: 50 },
          data: null,
        },
      ],
      [],
      { x: 0, y: 0, zoom: 2 },
    );
    expect(hitTestProjection({ x: 100, y: 50 }, createFakeSvgTarget(400, 300), wideOverflowScene)).toEqual({
      type: 'node',
      nodeId: wideOverflowNode,
      worldPoint: { x: 50, y: 25 },
    });

    // 7. Input normalization emits finite worldPoint on spanning screen/viewport offsets across pointer, double-click, context-menu, and wheel.
    const session: SessionSnapshot = {
      viewport: spanningViewport,
      selection: { nodeIds: [], edgeIds: [] },
    };
    const baseMouse = {
      clientX: 1e308,
      clientY: 50,
      button: 0,
      buttons: 1,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    };
    expect(
      normalizePointerInput(
        { ...baseMouse, type: 'pointerdown', pointerId: 1, pointerType: 'mouse' } as unknown as PointerEvent,
        svgTarget,
        session,
      ).worldPoint,
    ).toEqual({ x: 1e308, y: 25 });
    expect(normalizeDoubleClickInput(baseMouse as unknown as MouseEvent, svgTarget, session)?.worldPoint).toEqual({
      x: 1e308,
      y: 25,
    });
    expect(normalizeContextMenuInput(baseMouse as unknown as MouseEvent, svgTarget, session).worldPoint).toEqual({
      x: 1e308,
      y: 25,
    });
    const previousWheelEvent = globalThis.WheelEvent;
    Object.defineProperty(globalThis, 'WheelEvent', {
      value: { DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 },
      configurable: true,
      writable: true,
    });
    try {
      expect(
        normalizeWheelInput(
          { ...baseMouse, deltaMode: 0, deltaX: 0, deltaY: 120 } as unknown as WheelEvent,
          svgTarget,
          session,
        ).worldPoint,
      ).toEqual({ x: 1e308, y: 25 });
    } finally {
      if (previousWheelEvent === undefined) {
        delete (globalThis as { WheelEvent?: unknown }).WheelEvent;
      } else {
        Object.defineProperty(globalThis, 'WheelEvent', {
          value: previousWheelEvent,
          configurable: true,
          writable: true,
        });
      }
    }

    // Non-finite screenPoint preserves signed Infinity instead of producing NaN via Infinity - Infinity.
    const overflowBoundsTarget = {
      ...svgTarget,
      getBoundingClientRect: () => ({ left: -1e308, top: 0, width: 1000, height: 1000 }),
    } as unknown as SVGSVGElement;
    const overflowScreenWorld = normalizePointerInput(
      { ...baseMouse, type: 'pointerdown', pointerId: 1, pointerType: 'mouse' } as unknown as PointerEvent,
      overflowBoundsTarget,
      { viewport: { x: 1e308, y: 0, zoom: 0.5 }, selection: { nodeIds: [], edgeIds: [] } },
    ).worldPoint;
    expect(overflowScreenWorld.x).toBe(Number.POSITIVE_INFINITY);
    expect(Number.isNaN(overflowScreenWorld.x)).toBe(false);
  });
});
