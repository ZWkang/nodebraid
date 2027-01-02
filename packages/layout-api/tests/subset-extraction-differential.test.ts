import { describe, expect, test } from 'bun:test';

import { createCanvasKernel, edgeId, nodeId, type CanvasEdge, type CanvasView, type NodeId } from '@nodebraid/kernel';

import { createLayoutInput } from '../src';

function referenceSubsetLayoutInput(view: CanvasView, nodeIds: readonly NodeId[]) {
  const subset = new Set(nodeIds);
  const nodes = view.snapshot.nodes
    .filter((n) => subset.has(n.id))
    .map((n) => ({
      id: n.id,
      position: { ...n.position },
      size: { ...n.size! },
      fixed: false,
      ...(n.parentId !== undefined && subset.has(n.parentId) ? { parentId: n.parentId } : {}),
    }));
  const edges = view.snapshot.edges
    .filter((e) => subset.has(e.source.nodeId) && subset.has(e.target.nodeId))
    .map((e) => ({
      id: e.id,
      sourceNodeId: e.source.nodeId,
      targetNodeId: e.target.nodeId,
    }));
  return {
    revision: view.snapshot.revision,
    mode: 'full' as const,
    nodes,
    edges,
    ...(subset.size < view.snapshot.nodes.length ? { isSubset: true as const } : {}),
  };
}

describe('Subset layout indexed extraction', () => {
  test('matches brute-force canonical ordering across sparse, boundary, and dense subsets with self-loops, parallel edges, and nesting', () => {
    let seed = 0x517cc1b7;
    const rand = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x1_0000_0000;
    };

    const kernel = createCanvasKernel();
    const ids = Array.from({ length: 100 }, (_, i) => nodeId(`node-${String(i).padStart(3, '0')}`));
    kernel.transact((tx) => {
      for (let i = 0; i < ids.length; i += 1) {
        const parentId = i >= 10 && rand() < 0.3 ? ids[Math.floor(rand() * 10)]! : undefined;
        tx.nodes.add({
          id: ids[i]!,
          type: i < 10 ? 'group' : 'task',
          position: { x: i * 10, y: i * 5 },
          size: { width: 100, height: 60 },
          ...(parentId !== undefined ? { parentId } : {}),
          data: null,
        });
      }
      // Regular edges, parallel edges, and self-loops.
      let eIdx = 0;
      for (let i = 0; i < 250; i += 1) {
        const s = ids[Math.floor(rand() * ids.length)]!;
        const t = rand() < 0.1 ? s : ids[Math.floor(rand() * ids.length)]!;
        tx.edges.add({
          id: edgeId(`e-${String(eIdx++).padStart(4, '0')}`),
          type: 'flow',
          source: { nodeId: s },
          target: { nodeId: t },
          data: null,
        });
        if (rand() < 0.15) {
          tx.edges.add({
            id: edgeId(`e-${String(eIdx++).padStart(4, '0')}`),
            type: 'flow',
            source: { nodeId: s },
            target: { nodeId: t },
            data: null,
          });
        }
      }
    });

    const view = kernel.read();
    // Test sparse (1%, 5%, 10%, 24%), boundary (25%, 26%), and dense (50%, 80%, 100%) in scrambled input order.
    for (const size of [1, 5, 10, 24, 25, 26, 50, 80, 100]) {
      const scrambled = [...ids].sort(() => rand() - 0.5).slice(0, size);
      const actual = createLayoutInput(view, { mode: 'full', fixedNodeIds: [], nodeIds: scrambled });
      const expected = referenceSubsetLayoutInput(view, scrambled);
      expect(actual).toEqual(expected);
    }
  });

  test('sparse 1% subset uses getOutgoingEdges without scanning full snapshot.edges', () => {
    const kernel = createCanvasKernel();
    const ids = Array.from({ length: 200 }, (_, i) => nodeId(`n-${String(i).padStart(3, '0')}`));
    kernel.transact((tx) => {
      for (let i = 0; i < ids.length; i += 1) {
        tx.nodes.add({
          id: ids[i]!,
          type: 'task',
          position: { x: i * 10, y: 0 },
          size: { width: 50, height: 50 },
          data: null,
        });
      }
      for (let i = 0; i < ids.length; i += 1) {
        tx.edges.add({
          id: edgeId(`e-${i}`),
          type: 'flow',
          source: { nodeId: ids[i]! },
          target: { nodeId: ids[(i + 1) % ids.length]! },
          data: null,
        });
      }
    });

    const view = kernel.read();
    let snapshotEdgeReads = 0;
    let outgoingCalls = 0;
    const instrumentedView: CanvasView = {
      snapshot: {
        revision: view.snapshot.revision,
        nodes: view.snapshot.nodes,
        edges: new Proxy(view.snapshot.edges, {
          get(target, prop, receiver) {
            if (typeof prop === 'string' && /^\d+$/.test(prop)) snapshotEdgeReads += 1;
            return Reflect.get(target, prop, receiver);
          },
        }),
      },
      query: {
        ...view.query,
        getOutgoingEdges(id: NodeId): readonly CanvasEdge[] {
          outgoingCalls += 1;
          return view.query.getOutgoingEdges(id);
        },
      },
    };

    const result = createLayoutInput(instrumentedView, {
      mode: 'full',
      fixedNodeIds: [],
      nodeIds: [ids[0]!, ids[1]!],
    });
    expect(result.nodes.map((n) => n.id)).toEqual([ids[0]!, ids[1]!]);
    expect(result.edges.map((e) => e.id)).toEqual([edgeId('e-0')]);
    expect(snapshotEdgeReads).toBe(0);
    expect(outgoingCalls).toBe(2);
  });
});
