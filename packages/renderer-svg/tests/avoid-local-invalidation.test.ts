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

import { collectAffectedAvoidEdgeIds, createEdgeGeometries, resolveEdgePresentations } from '../src/edge-geometry';

function buildGridScene(nodeCount: number, edgeCount: number) {
  const kernel = createCanvasKernel();
  const cols = 10;
  kernel.transact((tx) => {
    for (let i = 0; i < nodeCount; i += 1) {
      tx.nodes.add({
        id: nodeId(`n${i}`),
        type: 'task',
        position: { x: (i % cols) * 240, y: Math.floor(i / cols) * 160 },
        size: { width: 120, height: 60 },
        data: null,
      });
    }
    for (let i = 0; i < edgeCount; i += 1) {
      const src = i % nodeCount;
      const dst = (src + 1) % nodeCount;
      tx.edges.add({
        id: edgeId(`e${i}`),
        type: 'flow',
        source: { nodeId: nodeId(`n${src}`) },
        target: { nodeId: nodeId(`n${dst}`) },
        data: null,
      });
    }
  });
  return kernel;
}

describe('SVG edge-geometry local avoid-route invalidation', () => {
  test('invalidates only affected avoid edges on distant move, zero on data-only update, and falls back conservatively when metadata is missing', () => {
    const kernel = buildGridScene(80, 80);
    const snapshot = kernel.read().snapshot;
    const ports: PortSnapshot = { documentRevision: snapshot.revision, generation: 0, nodes: [] };
    const presentations = resolveEdgePresentations(snapshot, {
      previewPath: 'orthogonal-avoid',
      resolve: (_edge: CanvasEdge) => ({ path: 'orthogonal-avoid' }),
    });
    const geometries = createEdgeGeometries(snapshot, ports, presentations);
    const avoidEdgeIds = new Set<EdgeId>(snapshot.edges.map((e) => e.id));
    const beforeNodes = new Map<NodeId, CanvasNode>(snapshot.nodes.map((n) => [n.id, n]));

    // 1. Data-only change on n79 -> 0 avoid edges invalidated
    const dataOnlyAfter = new Map(beforeNodes);
    const n79 = beforeNodes.get(nodeId('n79'))!;
    dataOnlyAfter.set(n79.id, { ...n79, data: { label: 'renamed' } });
    const dataAffected = collectAffectedAvoidEdgeIds(
      avoidEdgeIds,
      new Set(),
      [n79.id],
      (id) => beforeNodes.get(id),
      (id) => dataOnlyAfter.get(id),
      geometries,
    );
    expect(dataAffected).toHaveLength(0);

    // 2. Small move of far corner node n79 -> only nearby edges invalidated, NOT all 80
    const movedAfter = new Map(beforeNodes);
    movedAfter.set(n79.id, { ...n79, position: { x: n79.position.x + 12, y: n79.position.y + 8 } });
    const movedAffected = collectAffectedAvoidEdgeIds(
      avoidEdgeIds,
      new Set(),
      [n79.id],
      (id) => beforeNodes.get(id),
      (id) => movedAfter.get(id),
      geometries,
    );
    expect(movedAffected.length).toBeGreaterThan(0);
    expect(movedAffected.length).toBeLessThan(avoidEdgeIds.size);

    // 3. Verify every edge NOT marked affected produces identical geometry when routed fresh
    const affectedSet = new Set(movedAffected);
    const freshSnapshot = {
      ...snapshot,
      nodes: [...movedAfter.values()],
    };
    const freshGeometries = createEdgeGeometries(freshSnapshot, ports, presentations);
    for (const edge of snapshot.edges) {
      if (affectedSet.has(edge.id) || edge.source.nodeId === n79.id || edge.target.nodeId === n79.id) continue;
      expect(freshGeometries.get(edge.id)!.route).toEqual(geometries.get(edge.id)!.route);
    }

    // 4. Missing avoidDependency falls back conservatively to marking dirty
    const fallbackAffected = collectAffectedAvoidEdgeIds(
      avoidEdgeIds,
      new Set(),
      [n79.id],
      (id) => beforeNodes.get(id),
      (id) => movedAfter.get(id),
      undefined,
    );
    expect(fallbackAffected).toHaveLength(avoidEdgeIds.size);
  });
});
