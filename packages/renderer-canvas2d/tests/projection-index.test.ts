import { describe, expect, test } from 'bun:test';

import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';

import { createEdgeGeometries, resolveEdgePresentations } from '../src/edge-geometry';
import { hitTestProjection } from '../src/hit-test';
import { buildPortsByNode } from '../src/port-geometry';
import { Canvas2dProjectionIndex, preflightResetSpatialEntries } from '../src/projection-index';

function resetIndexForKernel(
  index: Canvas2dProjectionIndex,
  kernel: ReturnType<typeof createCanvasKernel>,
  edgeConfig: { resolve: () => { path: 'straight' }; previewPath: 'straight' },
) {
  const snapshot = kernel.read().snapshot;
  const ports: PortSnapshot = { documentRevision: snapshot.revision, generation: 0, nodes: [] };
  const portsByNode = buildPortsByNode(ports);
  const presentations = resolveEdgePresentations(snapshot, edgeConfig);
  const geometries = createEdgeGeometries(snapshot, ports, presentations, portsByNode);
  const nodesById = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const spatialEntries = preflightResetSpatialEntries(snapshot, nodesById, ports, portsByNode, geometries);
  index.reset(snapshot, ports, spatialEntries, presentations, [], []);
  return { ports, geometries };
}

describe('Canvas2dProjectionIndex.reset', () => {
  test('clears stale node and edge spatial entries when resetting to a smaller or empty Document', () => {
    const edgeConfig = { resolve: () => ({ path: 'straight' as const }), previewPath: 'straight' as const };
    const index = new Canvas2dProjectionIndex();

    const firstKernel = createCanvasKernel();
    firstKernel.transact((tx) => {
      tx.nodes.add({
        id: nodeId('n1'),
        type: 'task',
        position: { x: 0, y: 0 },
        size: { width: 100, height: 50 },
        data: null,
      });
      tx.nodes.add({
        id: nodeId('n2'),
        type: 'task',
        position: { x: 200, y: 0 },
        size: { width: 100, height: 50 },
        data: null,
      });
      tx.edges.add({
        id: edgeId('e1'),
        type: 'flow',
        source: { nodeId: nodeId('n1') },
        target: { nodeId: nodeId('n2') },
        data: null,
      });
    });
    const first = resetIndexForKernel(index, firstKernel, edgeConfig);

    expect(index.nodeSpatial.queryPoint({ x: 50, y: 25 }, 0)).toEqual([nodeId('n1')]);
    expect(index.edgeSpatial.queryPoint({ x: 150, y: 25 }, 4)).toEqual([edgeId('e1')]);
    expect(
      hitTestProjection(
        { x: 150, y: 25 },
        { width: 800, height: 600 },
        {
          getNode: index.getEffectiveNode,
          getEdge: index.getEffectiveEdge,
          nodeSpatial: index.nodeSpatial,
          edgeSpatial: index.edgeSpatial,
          portSnapshot: first.ports,
          portsByNode: index.portsByNode,
          sessionSnapshot: { selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } },
          edgeHitTolerance: 4,
          connectionAnchorHitTolerance: 8,
          edgeGeometries: first.geometries,
          includeEdgeEndpoints: true,
        },
      ),
    ).toMatchObject({ type: 'edge', edgeId: edgeId('e1') });

    // Reset to a smaller Document containing only n3 far from n1/n2/e1.
    const smallerKernel = createCanvasKernel();
    smallerKernel.transact((tx) => {
      tx.nodes.add({
        id: nodeId('n3'),
        type: 'task',
        position: { x: 400, y: 400 },
        size: { width: 100, height: 50 },
        data: null,
      });
    });
    const smaller = resetIndexForKernel(index, smallerKernel, edgeConfig);

    expect(index.nodeSpatial.queryPoint({ x: 50, y: 25 }, 0)).toEqual([]);
    expect(index.nodeSpatial.queryPoint({ x: 450, y: 425 }, 0)).toEqual([nodeId('n3')]);
    expect(index.edgeSpatial.queryPoint({ x: 150, y: 25 }, 4)).toEqual([]);
    expect(
      hitTestProjection(
        { x: 150, y: 25 },
        { width: 800, height: 600 },
        {
          getNode: index.getEffectiveNode,
          getEdge: index.getEffectiveEdge,
          nodeSpatial: index.nodeSpatial,
          edgeSpatial: index.edgeSpatial,
          portSnapshot: smaller.ports,
          portsByNode: index.portsByNode,
          sessionSnapshot: { selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } },
          edgeHitTolerance: 4,
          connectionAnchorHitTolerance: 8,
          edgeGeometries: smaller.geometries,
          includeEdgeEndpoints: true,
        },
      ),
    ).toMatchObject({ type: 'canvas' });
    expect(
      hitTestProjection(
        { x: 50, y: 25 },
        { width: 800, height: 600 },
        {
          getNode: index.getEffectiveNode,
          getEdge: index.getEffectiveEdge,
          nodeSpatial: index.nodeSpatial,
          edgeSpatial: index.edgeSpatial,
          portSnapshot: smaller.ports,
          portsByNode: index.portsByNode,
          sessionSnapshot: { selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } },
          edgeHitTolerance: 4,
          connectionAnchorHitTolerance: 8,
          edgeGeometries: smaller.geometries,
          includeEdgeEndpoints: true,
        },
      ),
    ).toMatchObject({ type: 'canvas' });

    // Reset to an empty Document must also clear n3 (bulkLoad returns early on empty input).
    const emptyKernel = createCanvasKernel();
    const empty = resetIndexForKernel(index, emptyKernel, edgeConfig);

    expect(index.nodeSpatial.queryPoint({ x: 450, y: 425 }, 0)).toEqual([]);
    expect(index.edgeSpatial.queryPoint({ x: 150, y: 25 }, 4)).toEqual([]);
    expect(
      hitTestProjection(
        { x: 450, y: 425 },
        { width: 800, height: 600 },
        {
          getNode: index.getEffectiveNode,
          getEdge: index.getEffectiveEdge,
          nodeSpatial: index.nodeSpatial,
          edgeSpatial: index.edgeSpatial,
          portSnapshot: empty.ports,
          portsByNode: index.portsByNode,
          sessionSnapshot: { selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } },
          edgeHitTolerance: 4,
          connectionAnchorHitTolerance: 8,
          edgeGeometries: empty.geometries,
          includeEdgeEndpoints: true,
        },
      ),
    ).toMatchObject({ type: 'canvas' });
  });
});
