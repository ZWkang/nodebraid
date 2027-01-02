import { describe, expect, test } from 'bun:test';

import { createCanvasKernel, edgeId, nodeId, type CanvasEdge, type CanvasView, type NodeId } from '@nodebraid/kernel';
import { isTrustedKernelView } from '@nodebraid/kernel/internal';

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

  test('falls back uniformly to snapshot scanning on mixed snapshot/query views regardless of subset ratio', () => {
    const kernelA = createCanvasKernel();
    const kernelB = createCanvasKernel();
    const ids = Array.from({ length: 9 }, (_, i) => nodeId(`n-${i}`));

    kernelA.transact((tx) => {
      for (let i = 0; i < ids.length; i += 1) {
        tx.nodes.add({
          id: ids[i]!,
          type: 'task',
          position: { x: 100 + i * 10, y: 200 },
          size: { width: 50, height: 50 },
          data: null,
        });
      }
      // Connect all pairs in A (including between n-0, n-1, n-2).
      let eIdx = 0;
      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) {
          tx.edges.add({
            id: edgeId(`e-${String(eIdx++).padStart(2, '0')}`),
            type: 'flow',
            source: { nodeId: ids[i]! },
            target: { nodeId: ids[j]! },
            data: null,
          });
        }
      }
    });

    kernelB.transact((tx) => {
      for (let i = 0; i < ids.length; i += 1) {
        tx.nodes.add({
          id: ids[i]!,
          type: 'task',
          position: { x: 9000 + i, y: 8000 },
          size: { width: 50, height: 50 },
          data: null,
        });
      }
      // Kernel B intentionally has 0 edges.
    });

    const viewA = kernelA.read();
    const viewB = kernelB.read();
    expect(isTrustedKernelView(viewA)).toBe(true);
    expect(isTrustedKernelView(viewB)).toBe(true);

    const mixedView: CanvasView = {
      snapshot: viewA.snapshot,
      query: viewB.query,
    };
    expect(isTrustedKernelView(mixedView)).toBe(false);

    // 2 of 9 (would hit sparse branch if untrusted views were not guarded) MUST read A's coordinates and A's edge.
    const sparse2 = createLayoutInput(mixedView, {
      mode: 'full',
      fixedNodeIds: [],
      nodeIds: [ids[0]!, ids[1]!],
    });
    expect(sparse2.nodes.map((n) => n.position)).toEqual([
      { x: 100, y: 200 },
      { x: 110, y: 200 },
    ]);
    expect(sparse2.edges.length).toBe(1);

    // 3 of 9 (dense branch) MUST consistently read A's coordinates and A's 3 induced edges.
    const dense3 = createLayoutInput(mixedView, {
      mode: 'full',
      fixedNodeIds: [],
      nodeIds: [ids[0]!, ids[1]!, ids[2]!],
    });
    expect(dense3.nodes.map((n) => n.position)).toEqual([
      { x: 100, y: 200 },
      { x: 110, y: 200 },
      { x: 120, y: 200 },
    ]);
    expect(dense3.edges.length).toBe(3);
  });

  test('untrusted Proxy-wrapped view falls back to snapshot.edges without calling query.getOutgoingEdges', () => {
    const kernel = createCanvasKernel();
    const ids = Array.from({ length: 20 }, (_, i) => nodeId(`n-${String(i).padStart(3, '0')}`));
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
    let outgoingCalls = 0;
    const wrappedView: CanvasView = {
      snapshot: view.snapshot,
      query: {
        ...view.query,
        getOutgoingEdges(id: NodeId): readonly CanvasEdge[] {
          outgoingCalls += 1;
          return view.query.getOutgoingEdges(id);
        },
      },
    };

    const result = createLayoutInput(wrappedView, {
      mode: 'full',
      fixedNodeIds: [],
      nodeIds: [ids[0]!, ids[1]!],
    });
    expect(result.nodes.map((n) => n.id)).toEqual([ids[0]!, ids[1]!]);
    expect(result.edges.map((e) => e.id)).toEqual([edgeId('e-0')]);
    expect(outgoingCalls).toBe(0);
  });
});
