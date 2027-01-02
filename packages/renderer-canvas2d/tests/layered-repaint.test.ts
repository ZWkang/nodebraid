import { describe, expect, test } from 'bun:test';

import type { InteractionProjection } from '@nodebraid/interaction-api';
import {
  createCanvasKernel,
  edgeId,
  nodeId,
  type CanvasEdge,
  type CanvasNode,
  type EdgeId,
  type NodeId,
} from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { computeNodeHierarchy } from '@nodebraid/renderer-api/internal';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createSpatialIndex } from '@nodebraid/spatial-index';

import { Canvas2dLayerCompositor, computeNodePaintBounds, MAX_STATIC_CACHE_PIXELS } from '../src/canvas2d-layers';
import type { Canvas2dPaintScene, Canvas2dSurfaceMetrics } from '../src/canvas2d-paint';
import { buildPortsByNode } from '../src/port-geometry';
import { computeNodeBounds, computeStraightEdgeBounds } from '../src/projection-index';

interface MockCanvas2dRecorder {
  readonly ctx: CanvasRenderingContext2D;
  readonly canvas: HTMLCanvasElement;
  readonly stats: {
    clearRects: number;
    clips: number;
    drawImages: number;
    fills: number;
    strokes: number;
  };
}

function createMockCanvas(initialWidth = 0, initialHeight = 0): MockCanvas2dRecorder {
  const stats = {
    clearRects: 0,
    clips: 0,
    drawImages: 0,
    fills: 0,
    strokes: 0,
  };
  const ctx = {
    save() {},
    restore() {},
    setTransform() {},
    translate() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    bezierCurveTo() {},
    quadraticCurveTo() {},
    rect() {},
    arc() {},
    fillRect() {
      stats.fills += 1;
    },
    strokeRect() {
      stats.strokes += 1;
    },
    fill() {
      stats.fills += 1;
    },
    stroke() {
      stats.strokes += 1;
    },
    clip() {
      stats.clips += 1;
    },
    clearRect() {
      stats.clearRects += 1;
    },
    drawImage() {
      stats.drawImages += 1;
    },
    setLineDash() {},
    fillText() {},
    measureText(text: string) {
      return { width: text.length * 7 };
    },
    isContextLost: () => false,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
  } as unknown as CanvasRenderingContext2D;

  const canvas = {
    width: initialWidth,
    height: initialHeight,
    getContext: (kind: string) => (kind === '2d' ? ctx : null),
  } as unknown as HTMLCanvasElement;

  return { ctx, canvas, stats };
}

function buildGridScene(
  cols: number,
  rows: number,
  options?: {
    interaction?: InteractionProjection | null;
    viewport?: { x: number; y: number; zoom: number };
    renderNode?: Canvas2dPaintScene['renderNode'];
  },
): {
  scene: Canvas2dPaintScene;
  nodesById: Map<NodeId, CanvasNode>;
  ports: PortSnapshot;
  portsByNode: ReturnType<typeof buildPortsByNode>;
} {
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        tx.nodes.add({
          id: nodeId(`n-${r}-${c}`),
          type: 'task',
          position: { x: 20 + c * 110, y: 20 + r * 80 },
          size: { width: 80, height: 48 },
          data: null,
        });
      }
    }
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols - 1; c += 1) {
        tx.edges.add({
          id: edgeId(`e-${r}-${c}`),
          type: 'flow',
          source: { nodeId: nodeId(`n-${r}-${c}`) },
          target: { nodeId: nodeId(`n-${r}-${c + 1}`) },
          data: null,
        });
      }
    }
  });
  const snapshot = kernel.read().snapshot;
  const nodesById = new Map<NodeId, CanvasNode>(snapshot.nodes.map((node) => [node.id, node]));
  const edgesById = new Map<EdgeId, CanvasEdge>(snapshot.edges.map((edge) => [edge.id, edge]));
  const ports: PortSnapshot = { documentRevision: snapshot.revision, generation: 0, nodes: [] };
  const portsByNode = buildPortsByNode(ports);
  const hierarchy = computeNodeHierarchy(snapshot.nodes, nodesById);

  const nodeSpatial = createSpatialIndex<NodeId>();
  nodeSpatial.bulkLoad(snapshot.nodes.map((node) => ({ id: node.id, bounds: computeNodeBounds(node) })));
  const edgeSpatial = createSpatialIndex<EdgeId>();
  edgeSpatial.bulkLoad(
    snapshot.edges.map((edge) => ({
      id: edge.id,
      bounds: computeStraightEdgeBounds(edge, (id) => nodesById.get(id), ports, portsByNode, 'INVALID_DOCUMENT_UPDATE'),
    })),
  );

  const session: SessionSnapshot = {
    selection: { nodeIds: [], edgeIds: [] },
    viewport: options?.viewport ?? { x: 0, y: 0, zoom: 1 },
  };

  const scene: Canvas2dPaintScene = {
    baseline: snapshot,
    ports,
    portsByNode,
    session,
    interaction: options?.interaction ?? null,
    getEffectiveNode: (id) => nodesById.get(id),
    getEffectiveEdge: (id) => edgesById.get(id),
    getAllEffectiveNodes: () => snapshot.nodes,
    queryVisibleNodes: (bounds) => nodeSpatial.queryRect(bounds),
    queryVisibleEdges: (bounds) => edgeSpatial.queryRect(bounds),
    selectedNodeIds: new Set(),
    selectedEdgeIds: new Set(),
    reconnectingEdgeId: null,
    edgeGeometries: undefined,
    edgePresentations: undefined,
    edgeConfig: undefined,
    renderNode: options?.renderNode,
    hierarchy,
  };
  return { scene, nodesById, ports, portsByNode };
}

describe('Canvas2dLayerCompositor static/transient separation and dirty-rect repaint', () => {
  const surface1x: Canvas2dSurfaceMetrics = {
    targetSize: { width: 1200, height: 800 },
    backingSize: { width: 1200, height: 800 },
    offsetX: 0,
    offsetY: 0,
    dpr: 1,
  };

  test('repaints 0 static entities on pure transient overlay updates (box-selection, connection-preview, transient-overlay)', () => {
    const display = createMockCanvas(1200, 800);
    const offscreen = createMockCanvas();
    const compositor = new Canvas2dLayerCompositor(() => offscreen.canvas);
    const { scene } = buildGridScene(10, 8);

    // Initial full paint populates static layer.
    const first = compositor.paint(display.ctx, scene, surface1x, 120);
    expect(first.mode).toBe('full');
    expect(first.staticNodesPainted).toBe(80);
    expect(first.staticEdgesPainted).toBe(72);
    expect(first.extraVramBytes).toBe(1200 * 800 * 4);

    // Pure box-selection overlay update -> 0 static nodes/edges repainted.
    const boxMetrics = compositor.paint(
      display.ctx,
      {
        ...scene,
        interaction: {
          type: 'box-selection',
          rect: { x: 40, y: 40, width: 200, height: 120 },
        },
      },
      surface1x,
      120,
    );
    expect(boxMetrics.mode).toBe('overlay-only');
    expect(boxMetrics.staticNodesPainted).toBe(0);
    expect(boxMetrics.staticEdgesPainted).toBe(0);
    expect(boxMetrics.dirtyPixelArea).toBe(0);

    // Pure transient-overlay update -> 0 static nodes/edges repainted.
    const lassoMetrics = compositor.paint(
      display.ctx,
      {
        ...scene,
        interaction: {
          type: 'transient-overlay',
          paths: [
            {
              kind: 'lasso',
              closed: true,
              points: [
                { x: 10, y: 10 },
                { x: 100, y: 10 },
                { x: 50, y: 80 },
              ],
            },
          ],
        },
      },
      surface1x,
      120,
    );
    expect(lassoMetrics.mode).toBe('overlay-only');
    expect(lassoMetrics.staticNodesPainted).toBe(0);
    expect(lassoMetrics.staticEdgesPainted).toBe(0);
    expect(display.stats.drawImages).toBe(3);

    compositor.dispose();
    expect(compositor.extraVramBytes).toBe(0);
  });

  test('uses clipped dirty-rect partial repaint for local node changes and reduces painted entity count', () => {
    const display = createMockCanvas(1200, 800);
    const offscreen = createMockCanvas();
    const compositor = new Canvas2dLayerCompositor(() => offscreen.canvas);
    const { scene, nodesById, ports, portsByNode } = buildGridScene(10, 8);

    compositor.paint(display.ctx, scene, surface1x, 120);
    const clipsBefore = offscreen.stats.clips;

    const targetNode = nodesById.get(nodeId('n-0-0'))!;
    compositor.markDirtyWorldBounds(computeNodePaintBounds(targetNode, ports, portsByNode, compositor));
    const partial = compositor.paint(display.ctx, scene, surface1x, 120);

    expect(partial.mode).toBe('dirty-rect');
    expect(partial.dirtyRectCount).toBe(1);
    expect(partial.dirtyPixelRatio).toBeGreaterThan(0);
    expect(partial.dirtyPixelRatio).toBeLessThan(0.05);
    expect(partial.staticNodesPainted).toBeLessThan(10);
    expect(partial.staticEdgesPainted).toBeLessThan(10);
    expect(offscreen.stats.clips).toBe(clipsBefore + 1);
  });

  test('conservatively falls back to full refresh on custom renderNode mutation, viewport/DPR/resize change, context restore, and VRAM cap', () => {
    const display = createMockCanvas(1200, 800);
    const offscreen = createMockCanvas();
    const compositor = new Canvas2dLayerCompositor(() => offscreen.canvas);
    let customCalls = 0;
    const renderNode: Canvas2dPaintScene['renderNode'] = () => {
      customCalls += 1;
    };
    const { scene, nodesById, ports, portsByNode } = buildGridScene(4, 3, { renderNode });

    // Initial full paint with custom renderNode.
    const initial = compositor.paint(display.ctx, scene, surface1x, 120);
    expect(initial.mode).toBe('full');
    expect(customCalls).toBe(12);

    // Pure overlay change with custom renderNode STILL skips static repaint (0 renderNode calls)!
    const overlayOnly = compositor.paint(
      display.ctx,
      {
        ...scene,
        interaction: {
          type: 'box-selection',
          rect: { x: 10, y: 10, width: 100, height: 100 },
        },
      },
      surface1x,
      120,
    );
    expect(overlayOnly.mode).toBe('overlay-only');
    expect(customCalls).toBe(12);

    // Static mutation with custom renderNode MUST fall back to full refresh (unbounded custom draw).
    compositor.markDirtyWorldBounds(
      computeNodePaintBounds(nodesById.get(nodeId('n-0-0'))!, ports, portsByNode, compositor),
    );
    const customMutation = compositor.paint(display.ctx, scene, surface1x, 120);
    expect(customMutation.mode).toBe('full');
    expect(customCalls).toBe(24);

    // Viewport pan -> full refresh.
    const panned = compositor.paint(
      display.ctx,
      { ...scene, session: { ...scene.session, viewport: { x: 50, y: 30, zoom: 1 } } },
      surface1x,
      120,
    );
    expect(panned.mode).toBe('full');

    // DPR change (1 -> 2) -> full refresh & offscreen backing resized.
    const surface2x: Canvas2dSurfaceMetrics = {
      ...surface1x,
      backingSize: { width: 2400, height: 1600 },
      dpr: 2,
    };
    const dprChanged = compositor.paint(display.ctx, scene, surface2x, 120);
    expect(dprChanged.mode).toBe('full');
    expect(dprChanged.extraVramBytes).toBe(2400 * 1600 * 4);

    // Context restore invalidation -> full refresh.
    compositor.invalidateSurface();
    const restored = compositor.paint(display.ctx, scene, surface2x, 120);
    expect(restored.mode).toBe('full');

    // Oversized backing store (> MAX_STATIC_CACHE_PIXELS) -> direct-full & releases offscreen VRAM.
    const hugeSide = Math.ceil(Math.sqrt(MAX_STATIC_CACHE_PIXELS)) + 16;
    const hugeSurface: Canvas2dSurfaceMetrics = {
      targetSize: { width: hugeSide, height: hugeSide },
      backingSize: { width: hugeSide, height: hugeSide },
      offsetX: 0,
      offsetY: 0,
      dpr: 1,
    };
    const oversized = compositor.paint(display.ctx, scene, hugeSurface, 120);
    expect(oversized.mode).toBe('direct-full');
    expect(oversized.extraVramBytes).toBe(0);
  });
});
