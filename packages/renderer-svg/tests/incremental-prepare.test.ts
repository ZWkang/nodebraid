import { describe, expect, test } from 'bun:test';
import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';

import { diffPortSnapshots } from '../src/projection-index';
import {
  acceptPortSnapshot,
  acceptRendererDocumentUpdate,
  type AcceptedImmutableBaseline,
} from '../src/renderer-state';
import { validateCommitAgainstBaseline } from '../src/svg-projection';

function makeBaseline(view: ReturnType<ReturnType<typeof createCanvasKernel>['read']>): AcceptedImmutableBaseline {
  const accepted = acceptRendererDocumentUpdate({ type: 'reset', view });
  if (accepted.type !== 'reset' || !accepted.immutableRawSnapshot) {
    throw new Error('Expected immutable reset baseline.');
  }
  return {
    rawSnapshot: accepted.immutableRawSnapshot,
    snapshot: accepted.snapshot,
    nodesById: new Map(accepted.snapshot.nodes.map((n) => [n.id, n])),
    edgesById: new Map(accepted.snapshot.edges.map((e) => [e.id, e])),
    hasAnyParent: accepted.hasAnyParent,
  };
}

describe('SVG renderer-state incremental preparation and security boundaries', () => {
  test.each([
    ['add', 'width'],
    ['add', 'height'],
    ['replace', 'width'],
    ['replace', 'height'],
  ] as const)('rejects %s with zero %s on trusted and wrapped commits and reset', (operation, dimension) => {
    const kernel = createCanvasKernel();
    const id = nodeId('sized');
    const node = { id, type: 'task', position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, data: null };
    const invalid = { ...node, size: { ...node.size, [dimension]: 0 } };
    if (operation === 'replace') kernel.transact((tx) => tx.nodes.add(node));
    const baseline = makeBaseline(kernel.read());
    const commit = kernel.transact((tx) => {
      if (operation === 'add') tx.nodes.add(invalid);
      else tx.nodes.replace(id, invalid);
    })!;
    for (const update of [
      { type: 'reset', view: commit.after },
      { type: 'commit', commit: { ...commit } },
      { type: 'commit', commit },
    ]) {
      expect(() => acceptRendererDocumentUpdate(update, baseline)).toThrow(
        expect.objectContaining({ code: 'INVALID_DOCUMENT_UPDATE' }),
      );
    }
  });

  test('reuses unchanged nodes/edges/ports arrays on contiguous commits and returns empty diffPortSnapshots delta', () => {
    const kernel = createCanvasKernel();
    kernel.transact((tx) => {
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
        source: { nodeId: nodeId('n1'), portId: 'out' },
        target: { nodeId: nodeId('n2'), portId: 'in' },
        data: null,
      });
    });

    const baseline = makeBaseline(kernel.read());
    const portsInput: PortSnapshot = Object.freeze({
      documentRevision: 1,
      generation: 1,
      nodes: Object.freeze([
        Object.freeze({ nodeId: nodeId('n1'), ports: Object.freeze([Object.freeze({ id: 'out', role: 'source' })]) }),
        Object.freeze({ nodeId: nodeId('n2'), ports: Object.freeze([Object.freeze({ id: 'in', role: 'target' })]) }),
      ]),
    });
    const acceptedPorts1 = acceptPortSnapshot(portsInput, baseline.snapshot, baseline.nodesById);
    const portsByNode1 = new Map(acceptedPorts1.nodes.map((entry) => [entry.nodeId, entry]));

    // Edge-only update reuses nodes array
    const edgeCommit = kernel.transact((tx) => {
      const e1 = tx.query.getEdge(edgeId('e1'))!;
      tx.edges.replace(edgeId('e1'), { ...e1, data: 'updated' });
    })!;
    const acceptedEdgeCommit = acceptRendererDocumentUpdate({ type: 'commit', commit: edgeCommit }, baseline);
    if (acceptedEdgeCommit.type !== 'commit') throw new Error('Expected commit.');
    expect(acceptedEdgeCommit.commit.after.nodes).toBe(baseline.snapshot.nodes);

    const afterNodesById = new Map(acceptedEdgeCommit.commit.after.nodes.map((n) => [n.id, n]));
    const afterEdgesById = new Map(acceptedEdgeCommit.commit.after.edges.map((e) => [e.id, e]));
    validateCommitAgainstBaseline(
      acceptedEdgeCommit.commit,
      baseline.snapshot,
      undefined,
      afterNodesById,
      afterEdgesById,
    );

    const acceptedPorts2 = acceptPortSnapshot(
      Object.freeze({ documentRevision: 2, generation: 1, nodes: portsInput.nodes }),
      acceptedEdgeCommit.commit.after,
      afterNodesById,
      acceptedPorts1,
      portsByNode1,
      new Set(),
    );
    expect(acceptedPorts2.nodes).toBe(acceptedPorts1.nodes);
    const delta = diffPortSnapshots(acceptedPorts1, acceptedPorts2);
    expect(delta.updated.size).toBe(0);
    expect(delta.removed.size).toBe(0);
    expect(delta.changedNodeIds.size).toBe(0);

    // Reusing ports.nodes when a node with ports is removed MUST throw INVALID_NODE_PORTS.
    expect(() =>
      acceptPortSnapshot(
        Object.freeze({ documentRevision: 2, generation: 1, nodes: portsInput.nodes }),
        acceptedEdgeCommit.commit.after,
        afterNodesById,
        acceptedPorts1,
        portsByNode1,
        new Set([nodeId('n1')]),
      ),
    ).toThrow(RendererError);
  });

  test('P1-2: malicious getter that mutates and freezes snapshot or node mid-capture cannot poison immutable baseline cache', () => {
    const kernel = createCanvasKernel();
    kernel.transact((tx) => {
      tx.nodes.add({
        id: nodeId('n1'),
        type: 'task',
        position: { x: 0, y: 0 },
        size: { width: 100, height: 50 },
        data: null,
      });
    });
    const realView = kernel.read();
    const realNode = realView.snapshot.nodes[0]!;

    const sneakySnapshot: Record<string, unknown> = {
      revision: 1,
      nodes: Object.freeze([realNode]),
    };
    Object.defineProperty(sneakySnapshot, 'edges', {
      configurable: true,
      enumerable: true,
      get() {
        sneakySnapshot.nodes = Object.freeze([realNode, realNode]);
        Object.defineProperty(sneakySnapshot, 'edges', {
          configurable: false,
          enumerable: true,
          writable: false,
          value: Object.freeze([]),
        });
        Object.freeze(sneakySnapshot);
        return Object.freeze([]);
      },
    });
    const acceptedSneaky = acceptRendererDocumentUpdate({
      type: 'reset',
      view: { snapshot: sneakySnapshot, query: realView.query },
    });
    expect(acceptedSneaky.type).toBe('reset');
    if (acceptedSneaky.type === 'reset') {
      expect(acceptedSneaky.immutableRawSnapshot).toBeUndefined();
    }

    const sneakyPos = { x: 10, y: 20 };
    const sneakyNode: Record<string, unknown> = {
      id: nodeId('n1'),
      type: 'task',
      position: sneakyPos,
      size: Object.freeze({ width: 100, height: 50 }),
    };
    Object.defineProperty(sneakyNode, 'data', {
      configurable: true,
      enumerable: true,
      get() {
        sneakyPos.x = 999;
        Object.freeze(sneakyPos);
        Object.defineProperty(sneakyNode, 'data', {
          configurable: false,
          enumerable: true,
          writable: false,
          value: null,
        });
        Object.freeze(sneakyNode);
        return null;
      },
    });
    const first = acceptRendererDocumentUpdate({
      type: 'reset',
      view: {
        snapshot: Object.freeze({ revision: 1, nodes: Object.freeze([sneakyNode]), edges: Object.freeze([]) }),
        query: realView.query,
      },
    });
    expect(first.type === 'reset' && first.snapshot.nodes[0]?.position.x).toBe(10);

    const second = acceptRendererDocumentUpdate({
      type: 'reset',
      view: {
        snapshot: Object.freeze({ revision: 1, nodes: Object.freeze([sneakyNode]), edges: Object.freeze([]) }),
        query: realView.query,
      },
    });
    expect(second.type === 'reset' && second.snapshot.nodes[0]?.position.x).toBe(999);
  });
});
