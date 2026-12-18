import { test } from 'bun:test';

import {
  createCanvasKernel,
  edgeId,
  findDirectedCycles,
  getConnectedComponents,
  getEdgesBetween,
  getEdgesByPort,
  getNodeAncestors,
  getNodeDescendants,
  getNodeParent,
  getPredecessors,
  getRootNodes,
  getSuccessors,
  nodeId,
  topologicalSort,
  type CanvasEdge,
  type CanvasNode,
  type ChangeSet,
  type NodeId,
  type TopologicalSortResult,
} from '../src';

test('keeps the public Kernel contract type-safe', () => {
  const verifyTypes = () => {
    const kernel = createCanvasKernel();
    const view = kernel.read();
    const node: CanvasNode = {
      id: nodeId('node'),
      type: 'task',
      position: { x: 0, y: 0 },
      data: { label: 'Task' },
    };
    const edge: CanvasEdge = {
      id: edgeId('edge'),
      type: 'flow',
      source: { nodeId: node.id },
      target: { nodeId: node.id },
      data: null,
    };

    // @ts-expect-error Canvas Snapshot collections stay readonly.
    view.snapshot.nodes.push(node);
    // @ts-expect-error Canvas Snapshot revision stays readonly.
    view.snapshot.revision = 2;
    // @ts-expect-error Domain data stays unknown until a caller narrows it.
    const label: string = node.data.label;
    void label;

    kernel.transact((transaction) => {
      // @ts-expect-error Node writers reject Edge identifiers.
      transaction.nodes.remove(edge.id);
      // @ts-expect-error Edge writers reject Node entities.
      transaction.edges.add(node);
      transaction.nodes.add(node);
      transaction.edges.add(edge);
    });

    const changeSet: ChangeSet = {
      beforeRevision: 0,
      revision: 1,
      changes: [{ entity: 'node', id: node.id, before: null, after: node }],
    };
    // @ts-expect-error Change Set collections stay readonly.
    changeSet.changes.push({ entity: 'node', id: node.id, before: node, after: null });
    // @ts-expect-error Node IDs cannot be assigned from ordinary strings.
    const forgedId: NodeId = 'node';
    void forgedId;

    const parent: CanvasNode | undefined = getNodeParent(view, node.id);
    const ancestors: readonly CanvasNode[] = getNodeAncestors(view, node.id);
    const descendants: readonly CanvasNode[] = getNodeDescendants(view, node.id);
    const roots: readonly CanvasNode[] = getRootNodes(view);
    const preds: readonly CanvasNode[] = getPredecessors(view, node.id);
    const succs: readonly CanvasNode[] = getSuccessors(view, node.id);
    const portEdges: readonly CanvasEdge[] = getEdgesByPort(view, node.id, 'out');
    const between: readonly CanvasEdge[] = getEdgesBetween(view, node.id, node.id);
    const topo: TopologicalSortResult = topologicalSort(view);
    const cycles: readonly (readonly NodeId[])[] = findDirectedCycles(view);
    const components: readonly (readonly NodeId[])[] = getConnectedComponents(view);
    // @ts-expect-error Topological sort results stay readonly.
    topo.order.push(node.id);
    // @ts-expect-error Topology helpers reject EdgeId where NodeId is required.
    getNodeParent(view, edge.id);
    // @ts-expect-error Cycle results stay readonly.
    cycles[0]?.push(node.id);
    void [parent, ancestors, descendants, roots, preds, succs, portEdges, between, components];

    const spatialHits = view.query.queryNodesInRect({ minX: 0, minY: 0, maxX: 100, maxY: 100 });
    const unsizedHits = view.query.queryNodesInRect(
      { minX: 0, minY: 0, maxX: 100, maxY: 100 },
      { includeUnsized: true },
    );
    // @ts-expect-error Query results stay readonly.
    spatialHits.push(node);
    // @ts-expect-error Query option includeUnsized must be a boolean.
    const invalidOption = view.query.queryNodesInRect({ minX: 0, minY: 0, maxX: 1, maxY: 1 }, { includeUnsized: 1 });
    void unsizedHits;
    void invalidOption;
  };

  void verifyTypes;
});
