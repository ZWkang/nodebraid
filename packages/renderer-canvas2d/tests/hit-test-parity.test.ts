import { describe, expect, test } from 'bun:test';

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
import {
  computeNodeHierarchy,
  showsEdgeEndpoints,
  showsEdgeWaypoints,
  showsResizeHandles,
} from '@nodebraid/renderer-api/internal';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createSpatialIndex } from '@nodebraid/spatial-index';

import { hitTestProjection as hitTestSvgProjection } from '../../renderer-svg/src/hit-test';
import { buildPortsByNode } from '../src/port-geometry';
import { hitTestProjection as hitTestCanvas2dProjection } from '../src/hit-test';
import { computeNodeBounds, computeStraightEdgeBounds } from '../src/projection-index';

function createFakeSvgTarget(width: number, height: number): SVGSVGElement {
  return {
    isConnected: true,
    getScreenCTM: () => ({
      a: 1,
      b: 0,
      c: 0,
      d: 1,
      e: 0,
      f: 0,
      inverse: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    }),
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0 }),
  } as unknown as SVGSVGElement;
}

describe('SVG and Canvas2D hit-test parity', () => {
  test('matches SVG identically across nested hierarchy, waypoints, resize handles, and tie-breaks', () => {
    const kernel = createCanvasKernel();
    const outer = nodeId('z-outer');
    const inner = nodeId('a-inner');
    const leaf = nodeId('b-leaf');
    const sibling = nodeId('c-sibling');
    const eInner = edgeId('e-inner');

    kernel.transact((tx) => {
      tx.nodes.add({
        id: outer,
        type: 'group',
        position: { x: 20, y: 20 },
        size: { width: 420, height: 260 },
        data: null,
      });
      tx.nodes.add({
        id: inner,
        type: 'group',
        parentId: outer,
        position: { x: 50, y: 50 },
        size: { width: 320, height: 180 },
        data: null,
      });
      tx.nodes.add({
        id: leaf,
        type: 'task',
        parentId: inner,
        position: { x: 80, y: 90 },
        size: { width: 80, height: 50 },
        data: null,
      });
      tx.nodes.add({
        id: sibling,
        type: 'task',
        parentId: inner,
        position: { x: 250, y: 90 },
        size: { width: 80, height: 50 },
        data: null,
      });
      tx.edges.add({
        id: eInner,
        type: 'flow',
        source: { nodeId: leaf },
        target: { nodeId: sibling },
        waypoints: [
          { x: 205, y: 70 },
          { x: 205, y: 160 },
        ],
        data: null,
      });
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
        bounds: computeStraightEdgeBounds(
          edge,
          (id) => nodesById.get(id),
          ports,
          portsByNode,
          'INVALID_DOCUMENT_UPDATE',
        ),
      })),
    );

    const targetSize = { width: 600, height: 400 };
    const svgTarget = createFakeSvgTarget(targetSize.width, targetSize.height);

    const runParity = (sessionSnapshot: SessionSnapshot, point: { x: number; y: number }) => {
      const selectedEdgeIdSet = new Set<EdgeId>(sessionSnapshot.selection.edgeIds);
      const shared = {
        getNode: (id: NodeId) => nodesById.get(id),
        getEdge: (id: EdgeId) => edgesById.get(id),
        nodeSpatial,
        edgeSpatial,
        portSnapshot: ports,
        portsByNode,
        sessionSnapshot,
        selectedEdgeIdSet,
        edgeHitTolerance: 5,
        connectionAnchorHitTolerance: 8,
        includeEdgeEndpoints: showsEdgeEndpoints(null),
        includeEdgeWaypoints: showsEdgeWaypoints(null),
        includeResizeHandles: showsResizeHandles(null),
        hierarchy,
      };
      const svgHit = hitTestSvgProjection(point, svgTarget, shared);
      const c2dHit = hitTestCanvas2dProjection(point, targetSize, shared);
      expect(c2dHit).toEqual(svgHit);
      return c2dHit;
    };

    const emptySession: SessionSnapshot = {
      selection: { nodeIds: [], edgeIds: [] },
      viewport: { x: 0, y: 0, zoom: 1 },
    };

    // 1. Leaf inside nested containers beats both inner and outer containers.
    expect(runParity(emptySession, { x: 120, y: 115 })).toEqual({
      type: 'node',
      nodeId: leaf,
      worldPoint: { x: 120, y: 115 },
    });

    // 2. Edge inside nested container beats container background.
    expect(runParity(emptySession, { x: 205, y: 115 })).toEqual({
      type: 'edge',
      edgeId: eInner,
      worldPoint: { x: 205, y: 115 },
    });

    // 3. Inner container beats outer container.
    expect(runParity(emptySession, { x: 60, y: 60 })).toEqual({
      type: 'node',
      nodeId: inner,
      worldPoint: { x: 60, y: 60 },
    });

    // 4. Outer container hit where inner does not cover.
    expect(runParity(emptySession, { x: 30, y: 30 })).toEqual({
      type: 'node',
      nodeId: outer,
      worldPoint: { x: 30, y: 30 },
    });

    // 5. Blank canvas outside outer container.
    expect(runParity(emptySession, { x: 500, y: 350 })).toEqual({
      type: 'canvas',
      worldPoint: { x: 500, y: 350 },
    });

    // 6. Selected edge waypoint hit parity.
    const edgeSelectedSession: SessionSnapshot = {
      selection: { nodeIds: [], edgeIds: [eInner] },
      viewport: { x: 0, y: 0, zoom: 1 },
    };
    expect(runParity(edgeSelectedSession, { x: 205, y: 70 })).toEqual({
      type: 'edge-waypoint',
      edgeId: eInner,
      index: 0,
      worldPoint: { x: 205, y: 70 },
    });
    expect(runParity(edgeSelectedSession, { x: 205, y: 160 })).toEqual({
      type: 'edge-waypoint',
      edgeId: eInner,
      index: 1,
      worldPoint: { x: 205, y: 160 },
    });

    // 7. Single-selected node resize handles (nw, ne, se, sw) hit parity.
    const nodeSelectedSession: SessionSnapshot = {
      selection: { nodeIds: [leaf], edgeIds: [] },
      viewport: { x: 0, y: 0, zoom: 1 },
    };
    expect(runParity(nodeSelectedSession, { x: 80, y: 90 })).toEqual({
      type: 'resize-handle',
      nodeId: leaf,
      handle: 'nw',
      worldPoint: { x: 80, y: 90 },
    });
    expect(runParity(nodeSelectedSession, { x: 160, y: 90 })).toEqual({
      type: 'resize-handle',
      nodeId: leaf,
      handle: 'ne',
      worldPoint: { x: 160, y: 90 },
    });
    expect(runParity(nodeSelectedSession, { x: 160, y: 140 })).toEqual({
      type: 'resize-handle',
      nodeId: leaf,
      handle: 'se',
      worldPoint: { x: 160, y: 140 },
    });
    expect(runParity(nodeSelectedSession, { x: 80, y: 140 })).toEqual({
      type: 'resize-handle',
      nodeId: leaf,
      handle: 'sw',
      worldPoint: { x: 80, y: 140 },
    });

    // 8. Multi-selected nodes must NOT hit resize handles.
    const multiSelectedSession: SessionSnapshot = {
      selection: { nodeIds: [leaf, sibling], edgeIds: [] },
      viewport: { x: 0, y: 0, zoom: 1 },
    };
    expect(runParity(multiSelectedSession, { x: 80, y: 90 })).toEqual({
      type: 'node',
      nodeId: leaf,
      worldPoint: { x: 80, y: 90 },
    });
  });

  test('reuses caller selectedEdgeIdSet without per-hit Set construction when > 16 edges are selected', () => {
    const kernel = createCanvasKernel();
    const a = nodeId('a');
    const b = nodeId('b');
    const edgeIds: EdgeId[] = [];

    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 60, height: 40 }, data: null });
      tx.nodes.add({ id: b, type: 'task', position: { x: 300, y: 0 }, size: { width: 60, height: 40 }, data: null });
      for (let i = 0; i < 64; i += 1) {
        const id = edgeId(`e-${String(i).padStart(3, '0')}`);
        edgeIds.push(id);
        tx.edges.add({
          id,
          type: 'flow',
          source: { nodeId: a },
          target: { nodeId: b },
          waypoints: [{ x: 180, y: 20 + i * 10 }],
          data: null,
        });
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
        bounds: computeStraightEdgeBounds(
          edge,
          (id) => nodesById.get(id),
          ports,
          portsByNode,
          'INVALID_DOCUMENT_UPDATE',
        ),
      })),
    );

    let hasCalls = 0;
    class TrackedSet extends Set<EdgeId> {
      override has(id: EdgeId): boolean {
        hasCalls += 1;
        return super.has(id);
      }
    }
    const trackedSelectedSet: ReadonlySet<EdgeId> = new TrackedSet(edgeIds);

    const sessionSnapshot: SessionSnapshot = {
      selection: { nodeIds: [], edgeIds },
      viewport: { x: 0, y: 0, zoom: 1 },
    };
    const targetSize = { width: 800, height: 800 };
    const svgTarget = createFakeSvgTarget(targetSize.width, targetSize.height);

    const shared = {
      getNode: (id: NodeId) => nodesById.get(id),
      getEdge: (id: EdgeId) => edgesById.get(id),
      nodeSpatial,
      edgeSpatial,
      portSnapshot: ports,
      portsByNode,
      sessionSnapshot,
      selectedEdgeIdSet: trackedSelectedSet,
      edgeHitTolerance: 5,
      connectionAnchorHitTolerance: 8,
      includeEdgeEndpoints: true,
      includeEdgeWaypoints: true,
      includeResizeHandles: true,
      hierarchy,
    };

    const point = { x: 180, y: 20 + 30 * 10 };
    const c2dHit = hitTestCanvas2dProjection(point, targetSize, shared);
    const hasCallsAfterC2d = hasCalls;
    const svgHit = hitTestSvgProjection(point, svgTarget, shared);

    expect(c2dHit).toEqual({
      type: 'edge-waypoint',
      edgeId: edgeId('e-030'),
      index: 0,
      worldPoint: point,
    });
    expect(svgHit).toEqual(c2dHit);
    // Both backends must consult the provided selectedEdgeIdSet directly instead of allocating a new Set.
    expect(hasCallsAfterC2d).toBeGreaterThan(0);
    expect(hasCalls).toBeGreaterThan(hasCallsAfterC2d);
  });
});
