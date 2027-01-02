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
  createEdgeGeometries as createSvgEdgeGeometries,
  resolveEdgePresentations as resolveSvgEdgePresentations,
} from '../../renderer-svg/src/edge-geometry';

import { collectAffectedAvoidEdgeIds, createEdgeGeometries, resolveEdgePresentations } from '../src/edge-geometry';

function buildMixedAvoidScene() {
  const kernel = createCanvasKernel();
  const cols = 10;
  kernel.transact((tx) => {
    for (let i = 0; i < 80; i += 1) {
      tx.nodes.add({
        id: nodeId(`n${i}`),
        type: 'task',
        position: { x: (i % cols) * 240, y: Math.floor(i / cols) * 160 },
        size: { width: 120, height: 60 },
        data: null,
      });
    }
    // Regular avoid edges
    for (let i = 0; i < 60; i += 1) {
      tx.edges.add({
        id: edgeId(`e${i}`),
        type: 'flow',
        source: { nodeId: nodeId(`n${i}`) },
        target: { nodeId: nodeId(`n${i + 1}`) },
        data: null,
      });
    }
    // Parallel avoid edges
    tx.edges.add({
      id: edgeId('e-par-1'),
      type: 'flow',
      source: { nodeId: nodeId('n0') },
      target: { nodeId: nodeId('n1') },
      data: null,
    });
    // Self-loop avoid edge
    tx.edges.add({
      id: edgeId('e-self'),
      type: 'flow',
      source: { nodeId: nodeId('n5') },
      target: { nodeId: nodeId('n5') },
      data: null,
    });
    // Multi-waypoint avoid edge
    tx.edges.add({
      id: edgeId('e-wp'),
      type: 'flow',
      source: { nodeId: nodeId('n2') },
      target: { nodeId: nodeId('n15') },
      waypoints: [
        { x: 600, y: 80 },
        { x: 1000, y: 240 },
      ],
      data: null,
    });
  });
  return kernel;
}

describe('Canvas2D local avoid-route invalidation and SVG/Canvas2D parity', () => {
  test('matches SVG route geometry identically across regular, parallel, self-loop, and multi-waypoint avoid edges', () => {
    const kernel = buildMixedAvoidScene();
    const snapshot = kernel.read().snapshot;
    const ports: PortSnapshot = { documentRevision: snapshot.revision, generation: 0, nodes: [] };
    const c2dPres = resolveEdgePresentations(snapshot, {
      previewPath: 'orthogonal-avoid',
      resolve: (_edge: CanvasEdge) => ({ path: 'orthogonal-avoid' }),
    });
    const svgPres = resolveSvgEdgePresentations(snapshot, {
      previewPath: 'orthogonal-avoid',
      resolve: (_edge: CanvasEdge) => ({ path: 'orthogonal-avoid' }),
    });

    const c2dGeos = createEdgeGeometries(snapshot, ports, c2dPres);
    const svgGeos = createSvgEdgeGeometries(snapshot, ports, svgPres);

    for (const edge of snapshot.edges) {
      const c2d = c2dGeos.get(edge.id)!;
      const svg = svgGeos.get(edge.id)!;
      expect(c2d.route).toEqual(svg.route);
      expect(c2d.bounds).toEqual(svg.bounds);
      expect(c2d.sourceHandle).toEqual(svg.sourceHandle);
      expect(c2d.targetHandle).toEqual(svg.targetHandle);
      expect(c2d.labelPoint).toEqual(svg.labelPoint);
    }
  });

  test('locally invalidates only affected avoid edges on node move, add, and remove with zero false negatives', () => {
    const kernel = buildMixedAvoidScene();
    const snapshot = kernel.read().snapshot;
    const ports: PortSnapshot = { documentRevision: snapshot.revision, generation: 0, nodes: [] };
    const presentations = resolveEdgePresentations(snapshot, {
      previewPath: 'orthogonal-avoid',
      resolve: (_edge: CanvasEdge) => ({ path: 'orthogonal-avoid' }),
    });
    const geometries = createEdgeGeometries(snapshot, ports, presentations);
    const avoidEdgeIds = new Set<EdgeId>(snapshot.edges.map((e) => e.id));
    const beforeNodes = new Map<NodeId, CanvasNode>(snapshot.nodes.map((n) => [n.id, n]));

    // Move far node n79 -> strictly fewer than all avoid edges marked dirty, and every untouched edge matches fresh routing
    const n79 = beforeNodes.get(nodeId('n79'))!;
    const movedNodes = new Map(beforeNodes);
    movedNodes.set(n79.id, { ...n79, position: { x: n79.position.x + 15, y: n79.position.y } });

    const affectedOnMove = collectAffectedAvoidEdgeIds(
      avoidEdgeIds,
      new Set(),
      [n79.id],
      (id) => beforeNodes.get(id),
      (id) => movedNodes.get(id),
      geometries,
    );
    expect(affectedOnMove.length).toBeLessThan(avoidEdgeIds.size);

    const movedSnapshot = { ...snapshot, nodes: [...movedNodes.values()] };
    const freshAfterMove = createEdgeGeometries(movedSnapshot, ports, presentations);
    const affectedMoveSet = new Set(affectedOnMove);
    for (const edge of snapshot.edges) {
      if (affectedMoveSet.has(edge.id) || edge.source.nodeId === n79.id || edge.target.nodeId === n79.id) continue;
      expect(freshAfterMove.get(edge.id)!.route).toEqual(geometries.get(edge.id)!.route);
    }

    // Remove far node n79 -> edges that didn't select n79 stay untouched and match fresh routing
    const removedNodes = new Map(beforeNodes);
    removedNodes.delete(n79.id);
    const affectedOnRemove = collectAffectedAvoidEdgeIds(
      avoidEdgeIds,
      new Set(),
      [n79.id],
      (id) => beforeNodes.get(id),
      (id) => removedNodes.get(id),
      geometries,
    );
    expect(affectedOnRemove.length).toBeLessThan(avoidEdgeIds.size);

    const removedSnapshot = { ...snapshot, nodes: [...removedNodes.values()] };
    const freshAfterRemove = createEdgeGeometries(removedSnapshot, ports, presentations);
    const affectedRemoveSet = new Set(affectedOnRemove);
    for (const edge of snapshot.edges) {
      if (affectedRemoveSet.has(edge.id) || edge.source.nodeId === n79.id || edge.target.nodeId === n79.id) continue;
      expect(freshAfterRemove.get(edge.id)!.route).toEqual(geometries.get(edge.id)!.route);
    }

    // Add a new obstacle directly between n0 and n1 -> e0 MUST be invalidated
    const addedId = nodeId('n-new-blocker');
    const addedNodes = new Map(beforeNodes);
    addedNodes.set(addedId, {
      id: addedId,
      type: 'task',
      position: { x: 150, y: 0 },
      size: { width: 60, height: 60 },
      data: null,
    });
    const affectedOnAdd = collectAffectedAvoidEdgeIds(
      avoidEdgeIds,
      new Set(),
      [addedId],
      (id) => beforeNodes.get(id),
      (id) => addedNodes.get(id),
      geometries,
    );
    expect(affectedOnAdd).toContain(edgeId('e0'));
    expect(affectedOnAdd.length).toBeLessThan(avoidEdgeIds.size);
  });
});
