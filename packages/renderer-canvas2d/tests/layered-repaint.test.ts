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
import {
  paintCanvas2dStaticLayerContent,
  type Canvas2dPaintScene,
  type Canvas2dSurfaceMetrics,
} from '../src/canvas2d-paint';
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

  test('P1-1: listens for offscreen contextlost/contextrestored, falls back to direct-full on loss or mid-paint abort, and unbinds on dispose', () => {
    const display = createMockCanvas(1200, 800);
    const listeners = new Map<string, Set<(event: Event) => void>>();
    let offscreenLost = false;
    let loseMidPaint = false;
    const offscreen = createMockCanvas();
    (offscreen.ctx as unknown as { isContextLost: () => boolean }).isContextLost = () => offscreenLost;
    const originalClearRect = offscreen.ctx.clearRect.bind(offscreen.ctx);
    (offscreen.ctx as unknown as { clearRect: (...args: unknown[]) => void }).clearRect = (...args: unknown[]) => {
      originalClearRect(...(args as [number, number, number, number]));
      if (loseMidPaint) offscreenLost = true;
    };
    const offscreenCanvas = offscreen.canvas as unknown as {
      addEventListener: (type: string, fn: (event: Event) => void) => void;
      removeEventListener: (type: string, fn: (event: Event) => void) => void;
    };
    offscreenCanvas.addEventListener = (type, fn) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    };
    offscreenCanvas.removeEventListener = (type, fn) => {
      listeners.get(type)?.delete(fn);
    };

    const compositor = new Canvas2dLayerCompositor(() => offscreen.canvas);
    const { scene, nodesById, ports, portsByNode } = buildGridScene(4, 3);

    // 1. Initial full paint registers contextlost & contextrestored listeners.
    const first = compositor.paint(display.ctx, scene, surface1x, 120);
    expect(first.mode).toBe('full');
    expect(listeners.get('contextlost')?.size).toBe(1);
    expect(listeners.get('contextrestored')?.size).toBe(1);

    // 2. Dispatch offscreen contextlost -> must preventDefault, fall back to direct-full on displayCtx (never composite blank static canvas).
    let prevented = false;
    offscreenLost = true;
    for (const fn of listeners.get('contextlost') ?? []) {
      fn({ preventDefault: () => (prevented = true) } as unknown as Event);
    }
    expect(prevented).toBe(true);
    const displayFillsBefore = display.stats.fills;
    const duringLoss = compositor.paint(display.ctx, scene, surface1x, 120);
    expect(duringLoss.mode).toBe('direct-full');
    expect(duringLoss.staticNodesPainted).toBe(12);
    expect(display.stats.fills).toBeGreaterThan(displayFillsBefore);

    // 3. Dispatch contextrestored with healthy context -> resumes static caching (full -> overlay-only).
    offscreenLost = false;
    for (const fn of listeners.get('contextrestored') ?? []) {
      fn({} as Event);
    }
    const afterRestore = compositor.paint(display.ctx, scene, surface1x, 120);
    expect(afterRestore.mode).toBe('full');
    const overlayAfterRestore = compositor.paint(display.ctx, scene, surface1x, 120);
    expect(overlayAfterRestore.mode).toBe('overlay-only');
    expect(overlayAfterRestore.staticNodesPainted).toBe(0);

    // 4. Mid-paint offscreen context loss during dirty-rect repaint must NOT be treated as success; falls back to direct-full on displayCtx.
    loseMidPaint = true;
    compositor.markDirtyWorldBounds(
      computeNodePaintBounds(nodesById.get(nodeId('n-0-0'))!, ports, portsByNode, compositor),
    );
    const displayFillsBeforeMidLoss = display.stats.fills;
    const midLoss = compositor.paint(display.ctx, scene, surface1x, 120);
    expect(midLoss.mode).toBe('direct-full');
    expect(midLoss.staticNodesPainted).toBe(12);
    expect(display.stats.fills).toBeGreaterThan(displayFillsBeforeMidLoss);
    loseMidPaint = false;

    // 5. dispose() synchronously unbinds offscreen listeners.
    compositor.dispose();
    expect(listeners.get('contextlost')?.size ?? 0).toBe(0);
    expect(listeners.get('contextrestored')?.size ?? 0).toBe(0);
  });

  test('P1-2: dirty-rect partial repaint respects overscan=0 viewport culling identically to full repaint', () => {
    const display = createMockCanvas(400, 300);
    const offscreen = createMockCanvas();
    const compositor = new Canvas2dLayerCompositor(() => offscreen.canvas);

    const kernel = createCanvasKernel();
    const inside = nodeId('n-inside');
    const outside = nodeId('n-outside');
    kernel.transact((tx) => {
      tx.nodes.add({
        id: inside,
        type: 'task',
        position: { x: 330, y: 100 },
        size: { width: 64, height: 40 },
        data: null,
      });
      // 2px outside the 400px viewport right edge: excluded by overscan=0 cullingBounds [0, 400],
      // but its left anchor (radius 4) would overlap [398, 402] if dirty-rect query didn't intersect cullingBounds.
      tx.nodes.add({
        id: outside,
        type: 'task',
        position: { x: 402, y: 100 },
        size: { width: 64, height: 40 },
        data: null,
      });
    });
    const snapshot = kernel.read().snapshot;
    const nodesById = new Map<NodeId, CanvasNode>(snapshot.nodes.map((node) => [node.id, node]));
    const ports: PortSnapshot = { documentRevision: snapshot.revision, generation: 0, nodes: [] };
    const portsByNode = buildPortsByNode(ports);
    const nodeSpatial = createSpatialIndex<NodeId>();
    nodeSpatial.bulkLoad(snapshot.nodes.map((node) => ({ id: node.id, bounds: computeNodeBounds(node) })));
    const edgeSpatial = createSpatialIndex<EdgeId>();

    const queriedNodeIds: NodeId[] = [];
    const scene: Canvas2dPaintScene = {
      baseline: snapshot,
      ports,
      portsByNode,
      session: { selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } },
      interaction: null,
      getEffectiveNode: (id) => nodesById.get(id),
      getEffectiveEdge: () => undefined,
      getAllEffectiveNodes: () => snapshot.nodes,
      queryVisibleNodes: (bounds) => {
        const hits = nodeSpatial.queryRect(bounds);
        queriedNodeIds.push(...hits);
        return hits;
      },
      queryVisibleEdges: (bounds) => edgeSpatial.queryRect(bounds),
      selectedNodeIds: new Set(),
      selectedEdgeIds: new Set(),
      reconnectingEdgeId: null,
      edgeGeometries: undefined,
      edgePresentations: undefined,
      edgeConfig: undefined,
      renderNode: undefined,
      hierarchy: computeNodeHierarchy(snapshot.nodes, nodesById),
    };
    const surface400: Canvas2dSurfaceMetrics = {
      targetSize: { width: 400, height: 300 },
      backingSize: { width: 400, height: 300 },
      offsetX: 0,
      offsetY: 0,
      dpr: 1,
    };

    const full = compositor.paint(display.ctx, scene, surface400, 0);
    expect(full.mode).toBe('full');
    expect(full.staticNodesPainted).toBe(1);
    expect(queriedNodeIds).toEqual([inside]);

    queriedNodeIds.length = 0;
    compositor.markDirtyWorldBounds(computeNodePaintBounds(nodesById.get(inside)!, ports, portsByNode, compositor));
    const partial = compositor.paint(display.ctx, scene, surface400, 0);
    expect(partial.mode).toBe('dirty-rect');
    expect(partial.staticNodesPainted).toBe(1);
    expect(queriedNodeIds).toEqual([inside]);
    expect(queriedNodeIds).not.toContain(outside);
  });

  test('P1-3: paints selected outer container before unselected inner container to match depth hit-test order', () => {
    const kernel = createCanvasKernel();
    const outer = nodeId('z-outer');
    const inner = nodeId('a-inner');
    const leaf = nodeId('b-leaf');
    kernel.transact((tx) => {
      tx.nodes.add({
        id: outer,
        type: 'group',
        position: { x: 10, y: 10 },
        size: { width: 300, height: 200 },
        data: null,
      });
      tx.nodes.add({
        id: inner,
        type: 'group',
        parentId: outer,
        position: { x: 30, y: 30 },
        size: { width: 220, height: 140 },
        data: null,
      });
      tx.nodes.add({
        id: leaf,
        type: 'task',
        parentId: inner,
        position: { x: 60, y: 60 },
        size: { width: 80, height: 48 },
        data: null,
      });
    });

    const snapshot = kernel.read().snapshot;
    const nodesById = new Map<NodeId, CanvasNode>(snapshot.nodes.map((node) => [node.id, node]));
    const ports: PortSnapshot = { documentRevision: snapshot.revision, generation: 0, nodes: [] };
    const portsByNode = buildPortsByNode(ports);
    const hierarchy = computeNodeHierarchy(snapshot.nodes, nodesById);
    const nodeSpatial = createSpatialIndex<NodeId>();
    nodeSpatial.bulkLoad(snapshot.nodes.map((node) => ({ id: node.id, bounds: computeNodeBounds(node) })));
    const edgeSpatial = createSpatialIndex<EdgeId>();

    const fillOrder: string[] = [];
    const mock = createMockCanvas(400, 300);
    const origFill = mock.ctx.fill.bind(mock.ctx);
    mock.ctx.fill = (() => {
      fillOrder.push(String(mock.ctx.fillStyle));
      origFill();
    }) as CanvasRenderingContext2D['fill'];

    const scene: Canvas2dPaintScene = {
      baseline: snapshot,
      ports,
      portsByNode,
      session: { selection: { nodeIds: [outer], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } },
      interaction: null,
      getEffectiveNode: (id) => nodesById.get(id),
      getEffectiveEdge: () => undefined,
      getAllEffectiveNodes: () => snapshot.nodes,
      queryVisibleNodes: (bounds) => nodeSpatial.queryRect(bounds),
      queryVisibleEdges: (bounds) => edgeSpatial.queryRect(bounds),
      selectedNodeIds: new Set([outer]),
      selectedEdgeIds: new Set(),
      reconnectingEdgeId: null,
      edgeGeometries: undefined,
      edgePresentations: undefined,
      edgeConfig: undefined,
      renderNode: undefined,
      hierarchy,
    };

    paintCanvas2dStaticLayerContent(mock.ctx, scene, 1, 1, {
      nodeQueryBounds: { minX: 0, minY: 0, maxX: 400, maxY: 300 },
      edgeQueryBounds: { minX: 0, minY: 0, maxX: 400, maxY: 300 },
    });

    // Container layer fills: outer (selected: #dfe7ff) MUST be painted BEFORE inner (unselected: #f8faff),
    // followed by leaf (#f8faff) and anchors (#ffffff).
    expect(fillOrder[0]).toBe('#dfe7ff');
    expect(fillOrder[1]).toBe('#f8faff');
    expect(fillOrder[2]).toBe('#f8faff');
  });

  test('P1-5: flushes overlapping nodes A and C independently of unrelated middle node B selection or local query', () => {
    const kernel = createCanvasKernel();
    const nA = nodeId('n-a');
    const nB = nodeId('n-b');
    const nC = nodeId('n-c');
    kernel.transact((tx) => {
      // A and C partially overlap; B is far away and sorts between A and C by canonical ID.
      tx.nodes.add({ id: nA, type: 'task', position: { x: 40, y: 40 }, size: { width: 100, height: 60 }, data: null });
      tx.nodes.add({ id: nB, type: 'task', position: { x: 320, y: 200 }, size: { width: 80, height: 50 }, data: null });
      tx.nodes.add({ id: nC, type: 'task', position: { x: 90, y: 65 }, size: { width: 100, height: 60 }, data: null });
    });

    const snapshot = kernel.read().snapshot;
    const nodesById = new Map<NodeId, CanvasNode>(snapshot.nodes.map((node) => [node.id, node]));
    const ports: PortSnapshot = { documentRevision: snapshot.revision, generation: 0, nodes: [] };
    const portsByNode = buildPortsByNode(ports);
    const hierarchy = computeNodeHierarchy(snapshot.nodes, nodesById);
    const nodeSpatial = createSpatialIndex<NodeId>();
    nodeSpatial.bulkLoad(snapshot.nodes.map((node) => ({ id: node.id, bounds: computeNodeBounds(node) })));
    const edgeSpatial = createSpatialIndex<EdgeId>();

    const recordNodePaintOps = (
      selected: readonly NodeId[],
      queryBounds: { minX: number; minY: number; maxX: number; maxY: number },
    ) => {
      const ops: string[] = [];
      const mock = createMockCanvas(480, 320);
      const origMoveTo = mock.ctx.moveTo.bind(mock.ctx);
      mock.ctx.moveTo = ((x: number, y: number) => {
        if (Math.abs(x - 48) < 1 && Math.abs(y - 40) < 1) ops.push('trace:A');
        else if (Math.abs(x - 328) < 1 && Math.abs(y - 200) < 1) ops.push('trace:B');
        else if (Math.abs(x - 98) < 1 && Math.abs(y - 65) < 1) ops.push('trace:C');
        origMoveTo(x, y);
      }) as CanvasRenderingContext2D['moveTo'];
      const origFill = mock.ctx.fill.bind(mock.ctx);
      mock.ctx.fill = (() => {
        if (mock.ctx.fillStyle === '#f8faff' || mock.ctx.fillStyle === '#dfe7ff')
          ops.push(`fill:${mock.ctx.fillStyle}`);
        origFill();
      }) as CanvasRenderingContext2D['fill'];
      const origStroke = mock.ctx.stroke.bind(mock.ctx);
      mock.ctx.stroke = (() => {
        if (mock.ctx.strokeStyle === '#4263eb' || mock.ctx.strokeStyle === '#2448c6')
          ops.push(`stroke:${mock.ctx.strokeStyle}`);
        origStroke();
      }) as CanvasRenderingContext2D['stroke'];

      const scene: Canvas2dPaintScene = {
        baseline: snapshot,
        ports,
        portsByNode,
        session: { selection: { nodeIds: selected, edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } },
        interaction: null,
        getEffectiveNode: (id) => nodesById.get(id),
        getEffectiveEdge: () => undefined,
        getAllEffectiveNodes: () => snapshot.nodes,
        queryVisibleNodes: (bounds) => nodeSpatial.queryRect(bounds),
        queryVisibleEdges: (bounds) => edgeSpatial.queryRect(bounds),
        selectedNodeIds: new Set(selected),
        selectedEdgeIds: new Set(),
        reconnectingEdgeId: null,
        edgeGeometries: undefined,
        edgePresentations: undefined,
        edgeConfig: undefined,
        renderNode: undefined,
        hierarchy,
      };
      paintCanvas2dStaticLayerContent(mock.ctx, scene, 1, 1, {
        nodeQueryBounds: queryBounds,
        edgeQueryBounds: queryBounds,
      });
      return ops;
    };

    const fullBounds = { minX: 0, minY: 0, maxX: 480, maxY: 320 };
    const localACBounds = { minX: 30, minY: 30, maxX: 210, maxY: 140 };

    // 1. All unselected: A & B batch together, then C flushes before tracing so A is filled+stroked before C!
    const opsUnselected = recordNodePaintOps([], fullBounds);
    expect(opsUnselected.indexOf('stroke:#4263eb')).toBeLessThan(opsUnselected.indexOf('trace:C'));

    // 2. B selected: A is filled+stroked before B and before C.
    const opsBSelected = recordNodePaintOps([nB], fullBounds);
    expect(opsBSelected.indexOf('stroke:#4263eb')).toBeLessThan(opsBSelected.indexOf('trace:C'));

    // 3. Local query containing only A and C (excluding B): A is STILL filled+stroked before C!
    const opsLocalAC = recordNodePaintOps([nB], localACBounds);
    expect(opsLocalAC).toEqual([
      'trace:A',
      'fill:#f8faff',
      'stroke:#4263eb',
      'trace:C',
      'fill:#f8faff',
      'stroke:#4263eb',
    ]);
  });
});
