import { expect, test } from 'bun:test';

import { createCanvasKernel, nodeId, edgeId } from '../src';
import { isTrustedKernelCommit, iterateSnapshotNodes, iterateSnapshotEdges, snapshotCounts } from '../src/internal';

test.each([0, 1, 127, 128, 129, 255, 256, 257, 1025])('canonical snapshots and replay across %i entities', (count) => {
  const kernel = createCanvasKernel();
  const ids = Array.from({ length: count }, (_, i) => nodeId('n' + i)).reverse();
  kernel.transact(({ nodes, edges }) => {
    for (const id of ids) {
      nodes.add({ id, type: 'task', position: { x: 0, y: 0 }, data: null });
      edges.add({ id: edgeId(id), type: 'loop', source: { nodeId: id }, target: { nodeId: id }, data: null });
    }
  });
  const original = kernel.read();
  const sorted = ids.slice().sort();
  if (count > 256) {
    for (const index of [0, 127, 128, 255, 256, count - 1]) {
      const id = sorted[index]!;
      expect([...iterateSnapshotNodes(original.snapshot, id)].map((node) => node.id)).toEqual(sorted.slice(index + 1));
      expect([...iterateSnapshotEdges(original.snapshot, edgeId(id))].map((edge) => edge.id)).toEqual(
        sorted.slice(index + 1).map(edgeId),
      );
    }
  }
  const edit = kernel.transact(({ nodes, edges }) => {
    for (const id of ids.slice(0, Math.floor(count * 0.8))) {
      edges.remove(edgeId(id));
      nodes.remove(id);
    }
    nodes.add({ id: nodeId('n!'), type: 'task', position: { x: 1, y: 2 }, data: null });
  })!;
  expect(isTrustedKernelCommit(edit)).toBe(true);
  expect(isTrustedKernelCommit({ ...edit })).toBe(false);
  expect(isTrustedKernelCommit(new Proxy(edit, {}))).toBe(false);
  const remaining = ids.slice(Math.floor(count * 0.8)).sort();
  const changed = edit.after.snapshot;
  expect(snapshotCounts(changed)).toEqual({ nodes: remaining.length + 1, edges: remaining.length });
  expect([...iterateSnapshotNodes(changed)].map((n) => n.id)).toEqual([nodeId('n!'), ...remaining]);
  expect([...iterateSnapshotEdges(changed)].map((e) => e.id)).toEqual(remaining.map(edgeId));
  const restored = kernel.transact((tx) => tx.applyChangeSet(edit.changeSet, 'reverse'))!.after;
  const replayed = kernel.transact((tx) => tx.applyChangeSet(edit.changeSet, 'forward'))!.after;
  // First materialize the original only after later splits, merges and replays.
  expect(original.snapshot.nodes.map((n) => n.id)).toEqual(sorted);
  expect(original.snapshot.edges.map((e) => e.id)).toEqual(sorted.map(edgeId));
  expect(restored.snapshot.nodes).toEqual(original.snapshot.nodes);
  expect(restored.snapshot.edges).toEqual(original.snapshot.edges);
  expect(replayed.snapshot.nodes).toEqual(changed.nodes);
  expect(replayed.snapshot.edges).toEqual(changed.edges);
  for (const view of [original, edit.after, restored, replayed]) {
    const snapshot = view.snapshot;
    expect(view.snapshot).toBe(snapshot);
    for (const key of ['nodes', 'edges'] as const) {
      const array = snapshot[key];
      expect(Array.isArray(array)).toBe(true);
      expect(Object.isFrozen(array)).toBe(true);
      expect(snapshot[key]).toBe(array);
    }
    for (const node of snapshot.nodes) expect(view.query.getNode(node.id)).toBe(node);
    for (const edge of snapshot.edges) expect(view.query.getEdge(edge.id)).toBe(edge);
  }
});
