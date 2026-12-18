import { describe, expect, test } from 'bun:test';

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
  KernelError,
  nodeId,
  topologicalSort,
  type CanvasEdge,
  type CanvasNode,
  type CanvasView,
  type NodeId,
  type TopologicalSortResult,
} from '../src';

function makeNode(id: string, parentId?: string): CanvasNode {
  return {
    id: nodeId(id),
    type: parentId === undefined ? 'group' : 'task',
    position: { x: 0, y: 0 },
    ...(parentId === undefined ? {} : { parentId: nodeId(parentId) }),
    data: null,
  };
}

function makeEdge(
  id: string,
  source: string,
  target: string,
  sourcePortId?: string,
  targetPortId?: string,
): CanvasEdge {
  return {
    id: edgeId(id),
    type: 'flow',
    source: { nodeId: nodeId(source), ...(sourcePortId === undefined ? {} : { portId: sourcePortId }) },
    target: { nodeId: nodeId(target), ...(targetPortId === undefined ? {} : { portId: targetPortId }) },
    data: null,
  };
}

function createView(nodes: readonly CanvasNode[], edges: readonly CanvasEdge[] = []): CanvasView {
  const kernel = createCanvasKernel();
  if (nodes.length > 0 || edges.length > 0) {
    kernel.transact((tx) => {
      for (const node of nodes) tx.nodes.add(node);
      for (const edge of edges) tx.edges.add(edge);
    });
  }
  return kernel.read();
}

describe('@nodebraid/kernel topology queries', () => {
  test('returns frozen empty results on an empty graph and rejects missing nodes with ENTITY_NOT_FOUND', () => {
    const empty = createView([]);
    const missing = nodeId('missing');

    const roots = getRootNodes(empty);
    const topo: TopologicalSortResult = topologicalSort(empty);
    const cycles = findDirectedCycles(empty);
    const components = getConnectedComponents(empty);

    expect(roots).toEqual([]);
    expect(Object.isFrozen(roots)).toBe(true);
    expect(topo).toEqual({ order: [], hasCycle: false, remaining: [] });
    expect(Object.isFrozen(topo)).toBe(true);
    expect(Object.isFrozen(topo.order)).toBe(true);
    expect(Object.isFrozen(topo.remaining)).toBe(true);
    expect(cycles).toEqual([]);
    expect(Object.isFrozen(cycles)).toBe(true);
    expect(components).toEqual([]);
    expect(Object.isFrozen(components)).toBe(true);

    const existingView = createView([makeNode('present')]);
    const present = nodeId('present');
    for (const call of [
      () => getNodeParent(empty, missing),
      () => getNodeAncestors(empty, missing),
      () => getNodeDescendants(empty, missing),
      () => getPredecessors(empty, missing),
      () => getSuccessors(empty, missing),
      () => getEdgesByPort(empty, missing, 'out'),
      () => getEdgesBetween(existingView, missing, present),
      () => getEdgesBetween(existingView, present, missing),
    ]) {
      expect(call).toThrow(KernelError);
      expect(call).toThrow(
        expect.objectContaining({
          domain: 'kernel',
          code: 'ENTITY_NOT_FOUND',
          details: { entity: 'node', id: missing },
        }),
      );
    }
  });

  test('queries hierarchy parents, ancestors, descendants, and root nodes deterministically', () => {
    const view = createView([
      makeNode('z-root'),
      makeNode('a-root'),
      makeNode('a-group', 'z-root'),
      makeNode('m-sub', 'a-group'),
      makeNode('b-leaf', 'm-sub'),
      makeNode('c-leaf', 'a-group'),
    ]);

    expect(getNodeParent(view, nodeId('z-root'))).toBeUndefined();
    expect(getNodeParent(view, nodeId('b-leaf'))).toBe(view.query.getNode(nodeId('m-sub')));

    const ancestors = getNodeAncestors(view, nodeId('b-leaf'));
    expect(Object.isFrozen(ancestors)).toBe(true);
    expect(ancestors.map((node) => node.id)).toEqual([nodeId('m-sub'), nodeId('a-group'), nodeId('z-root')]);
    expect(getNodeAncestors(view, nodeId('z-root'))).toEqual([]);

    const descendants = getNodeDescendants(view, nodeId('z-root'));
    expect(Object.isFrozen(descendants)).toBe(true);
    expect(descendants.map((node) => node.id)).toEqual([
      nodeId('a-group'),
      nodeId('b-leaf'),
      nodeId('c-leaf'),
      nodeId('m-sub'),
    ]);
    expect(getNodeDescendants(view, nodeId('b-leaf'))).toEqual([]);

    const roots = getRootNodes(view);
    expect(Object.isFrozen(roots)).toBe(true);
    expect(roots.map((node) => node.id)).toEqual([nodeId('a-root'), nodeId('z-root')]);
  });

  test('queries predecessors, successors, port edges, and directed edges between nodes with self-loops and parallel edges', () => {
    const view = createView(
      [makeNode('a'), makeNode('b'), makeNode('c'), makeNode('isolated')],
      [
        makeEdge('e-z', 'a', 'b', 'out', 'in'),
        makeEdge('e-a', 'a', 'b', 'out', 'alt'),
        makeEdge('e-back', 'b', 'a', 'reply', 'in'),
        makeEdge('e-loop-same', 'a', 'a', 'out', 'out'),
        makeEdge('e-loop-diff', 'a', 'a', 'loop-src', 'in'),
        makeEdge('e-empty-port', 'c', 'a', '', ''),
        makeEdge('e-no-port', 'c', 'b'),
      ],
    );

    const a = nodeId('a');
    const b = nodeId('b');
    const c = nodeId('c');
    const isolated = nodeId('isolated');

    const preds = getPredecessors(view, a);
    expect(Object.isFrozen(preds)).toBe(true);
    expect(preds.map((node) => node.id)).toEqual([a, b, c]);

    const succs = getSuccessors(view, a);
    expect(Object.isFrozen(succs)).toBe(true);
    expect(succs.map((node) => node.id)).toEqual([a, b]);

    expect(getPredecessors(view, isolated)).toEqual([]);
    expect(getSuccessors(view, isolated)).toEqual([]);

    // Port edges include both source and target matches on that node and deduplicate self-loops on the same port.
    const aOut = getEdgesByPort(view, a, 'out');
    expect(Object.isFrozen(aOut)).toBe(true);
    expect(aOut.map((edge) => edge.id)).toEqual([edgeId('e-a'), edgeId('e-loop-same'), edgeId('e-z')]);

    const aIn = getEdgesByPort(view, a, 'in');
    expect(aIn.map((edge) => edge.id)).toEqual([edgeId('e-back'), edgeId('e-loop-diff')]);

    expect(getEdgesByPort(view, a, '').map((edge) => edge.id)).toEqual([edgeId('e-empty-port')]);
    expect(getEdgesByPort(view, c, 'missing-port')).toEqual([]);
    // Non-string portId must never falsely match portless edges (portId: undefined).
    expect(getEdgesByPort(view, c, undefined as unknown as string)).toEqual([]);

    const aToB = getEdgesBetween(view, a, b);
    expect(Object.isFrozen(aToB)).toBe(true);
    expect(aToB.map((edge) => edge.id)).toEqual([edgeId('e-a'), edgeId('e-z')]);
    expect(getEdgesBetween(view, b, a).map((edge) => edge.id)).toEqual([edgeId('e-back')]);
    expect(getEdgesBetween(view, a, a).map((edge) => edge.id)).toEqual([edgeId('e-loop-diff'), edgeId('e-loop-same')]);
    expect(getEdgesBetween(view, a, isolated)).toEqual([]);
  });

  test('computes deterministic Kahn topologicalSort with canonical ID tie-breaking, parallel edges, and cycles', () => {
    // Disconnected multi-branch DAG with parallel edges:
    // c -> d, c -> b, a -> b (x2), a -> e, b -> e
    const dag = createView(
      [makeNode('e'), makeNode('d'), makeNode('c'), makeNode('b'), makeNode('a')],
      [
        makeEdge('e1', 'c', 'd'),
        makeEdge('e2', 'c', 'b'),
        makeEdge('e3', 'a', 'b'),
        makeEdge('e4', 'a', 'b'),
        makeEdge('e5', 'a', 'e'),
        makeEdge('e6', 'b', 'e'),
      ],
    );
    const dagResult = topologicalSort(dag);
    expect(dagResult).toEqual({
      order: [nodeId('a'), nodeId('c'), nodeId('b'), nodeId('d'), nodeId('e')],
      hasCycle: false,
      remaining: [],
    });
    expect(Object.isFrozen(dagResult)).toBe(true);
    expect(Object.isFrozen(dagResult.order)).toBe(true);
    expect(Object.isFrozen(dagResult.remaining)).toBe(true);

    // Partial DAG with cycle + downstream dependent + free root + self-loop
    const cyclic = createView(
      [makeNode('start'), makeNode('a'), makeNode('b'), makeNode('end'), makeNode('free'), makeNode('self')],
      [
        makeEdge('e1', 'start', 'a'),
        makeEdge('e2', 'a', 'b'),
        makeEdge('e3', 'b', 'a'),
        makeEdge('e4', 'b', 'end'),
        makeEdge('e5', 'self', 'self'),
      ],
    );
    expect(topologicalSort(cyclic)).toEqual({
      order: [nodeId('free'), nodeId('start')],
      hasCycle: true,
      remaining: [nodeId('a'), nodeId('b'), nodeId('end'), nodeId('self')],
    });
  });

  test('detects canonical elementary directed cycles across self-loops, parallel edges, overlapping cycles, and disconnected graphs', () => {
    const dag = createView(
      [makeNode('a'), makeNode('b'), makeNode('c')],
      [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c')],
    );
    expect(findDirectedCycles(dag)).toEqual([]);

    // Complex graph:
    // Component 1 (overlapping figure-8 + 3-cycle + parallel edges + self-loop):
    //   a <-> b (parallel a->b), b <-> c, c -> a, b -> b (parallel self-loop)
    // Component 2 (disconnected reversed 3-cycle):
    //   x -> z -> y -> x
    // Component 3 (acyclic tail):
    //   p -> q
    const complex = createView(
      [
        makeNode('a'),
        makeNode('b'),
        makeNode('c'),
        makeNode('x'),
        makeNode('y'),
        makeNode('z'),
        makeNode('p'),
        makeNode('q'),
      ],
      [
        makeEdge('ab1', 'a', 'b'),
        makeEdge('ab2', 'a', 'b'),
        makeEdge('ba', 'b', 'a'),
        makeEdge('bc', 'b', 'c'),
        makeEdge('cb', 'c', 'b'),
        makeEdge('ca', 'c', 'a'),
        makeEdge('bb1', 'b', 'b'),
        makeEdge('bb2', 'b', 'b'),
        makeEdge('xz', 'x', 'z'),
        makeEdge('zy', 'z', 'y'),
        makeEdge('yx', 'y', 'x'),
        makeEdge('pq', 'p', 'q'),
      ],
    );

    const cycles = findDirectedCycles(complex);
    expect(Object.isFrozen(cycles)).toBe(true);
    for (const cycle of cycles) expect(Object.isFrozen(cycle)).toBe(true);
    expect(cycles).toEqual([
      [nodeId('a'), nodeId('b')],
      [nodeId('a'), nodeId('b'), nodeId('c')],
      [nodeId('b')],
      [nodeId('b'), nodeId('c')],
      [nodeId('x'), nodeId('z'), nodeId('y')],
    ]);
  });

  test('computes weakly connected components ordered by smallest NodeId without merging parent-only hierarchies', () => {
    const view = createView(
      [
        makeNode('z'),
        makeNode('a'),
        makeNode('m', 'a'),
        makeNode('c'),
        makeNode('b'),
        makeNode('d', 'b'),
        makeNode('e'),
      ],
      [makeEdge('e1', 'z', 'a'), makeEdge('e2', 'm', 'z'), makeEdge('e3', 'c', 'b'), makeEdge('e4', 'e', 'e')],
    );

    const components = getConnectedComponents(view);
    expect(Object.isFrozen(components)).toBe(true);
    for (const component of components) expect(Object.isFrozen(component)).toBe(true);
    // d has parentId=b but no edge to b, so d stays its own weakly connected component.
    expect(components).toEqual([
      [nodeId('a'), nodeId('m'), nodeId('z')],
      [nodeId('b'), nodeId('c')],
      [nodeId('d')],
      [nodeId('e')],
    ]);
  });

  test('handles deep chains and large cycles iteratively without stack overflow and binds results to one CanvasView revision', () => {
    const kernel = createCanvasKernel();
    const size = 2500;
    const ids: NodeId[] = Array.from({ length: size }, (_, index) => nodeId(`n-${String(index).padStart(4, '0')}`));
    kernel.transact((tx) => {
      for (let index = 0; index < size; index += 1) {
        tx.nodes.add({
          id: ids[index]!,
          type: 'task',
          position: { x: index, y: 0 },
          data: null,
        });
      }
      for (let index = 0; index < size - 1; index += 1) {
        tx.edges.add({
          id: edgeId(`e-${String(index).padStart(4, '0')}`),
          type: 'flow',
          source: { nodeId: ids[index]! },
          target: { nodeId: ids[index + 1]! },
          data: null,
        });
      }
    });
    const dagView = kernel.read();
    expect(topologicalSort(dagView)).toEqual({ order: ids, hasCycle: false, remaining: [] });
    expect(findDirectedCycles(dagView)).toEqual([]);
    expect(getConnectedComponents(dagView)).toEqual([ids]);

    // Close the chain into one 2,500-node cycle; earlier dagView remains acyclic.
    kernel.transact((tx) => {
      tx.edges.add({
        id: edgeId('e-close'),
        type: 'flow',
        source: { nodeId: ids[size - 1]! },
        target: { nodeId: ids[0]! },
        data: null,
      });
    });
    const cyclicView = kernel.read();
    expect(findDirectedCycles(dagView)).toEqual([]);
    expect(findDirectedCycles(cyclicView)).toEqual([ids]);
    expect(topologicalSort(cyclicView)).toEqual({ order: [], hasCycle: true, remaining: ids });
  });
});
