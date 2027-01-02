import { describe, expect, test } from 'bun:test';
import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';

import { diffPortSnapshots } from '../src/projection-index';
import {
  acceptPortSnapshot,
  acceptRendererDocumentUpdate,
  validateCommitAgainstBaseline,
  type AcceptedImmutableBaseline,
} from '../src/renderer-state';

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

describe('Canvas2D renderer-state incremental preparation and security boundaries', () => {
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

  test('reuses immutable baseline nodes/edges/ports on contiguous commits and returns empty port delta', () => {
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
    const initialPortsInput: PortSnapshot = Object.freeze({
      documentRevision: 1,
      generation: 1,
      nodes: Object.freeze([
        Object.freeze({ nodeId: nodeId('n1'), ports: Object.freeze([Object.freeze({ id: 'out', role: 'source' })]) }),
        Object.freeze({ nodeId: nodeId('n2'), ports: Object.freeze([Object.freeze({ id: 'in', role: 'target' })]) }),
      ]),
    });
    const acceptedPorts1 = acceptPortSnapshot(initialPortsInput, baseline.snapshot, baseline.nodesById);
    const portsByNode1 = new Map(acceptedPorts1.nodes.map((entry) => [entry.nodeId, entry]));

    // Node-only move commit: edges array reference is unchanged and reused; ports.nodes reference is reused.
    const moveCommit = kernel.transact((tx) => {
      const n1 = tx.query.getNode(nodeId('n1'))!;
      tx.nodes.replace(nodeId('n1'), { ...n1, position: { x: 40, y: 20 } });
    })!;

    const acceptedMove = acceptRendererDocumentUpdate({ type: 'commit', commit: moveCommit }, baseline);
    expect(acceptedMove.type).toBe('commit');
    if (acceptedMove.type !== 'commit') throw new Error('Expected commit.');
    expect(acceptedMove.commit.before).toBe(baseline.snapshot);
    expect(acceptedMove.commit.after.edges).toBe(baseline.snapshot.edges);

    const afterNodesById = new Map(acceptedMove.commit.after.nodes.map((n) => [n.id, n]));
    const afterEdgesById = new Map(acceptedMove.commit.after.edges.map((e) => [e.id, e]));
    validateCommitAgainstBaseline(acceptedMove.commit, baseline.snapshot, undefined, afterNodesById, afterEdgesById);

    const nextPortsInput: PortSnapshot = Object.freeze({
      documentRevision: 2,
      generation: 1,
      nodes: initialPortsInput.nodes,
    });
    const acceptedPorts2 = acceptPortSnapshot(
      nextPortsInput,
      acceptedMove.commit.after,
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
  });

  test('rejects reused port array referencing a deleted node, forged changeSet mismatch, out-of-order commits, and deleting selected entities', () => {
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
    });

    const baseline = makeBaseline(kernel.read());
    const initialPortsInput: PortSnapshot = Object.freeze({
      documentRevision: 1,
      generation: 1,
      nodes: Object.freeze([
        Object.freeze({ nodeId: nodeId('n1'), ports: Object.freeze([Object.freeze({ id: 'out', role: 'source' })]) }),
      ]),
    });
    const acceptedPorts1 = acceptPortSnapshot(initialPortsInput, baseline.snapshot, baseline.nodesById);
    const portsByNode1 = new Map(acceptedPorts1.nodes.map((entry) => [entry.nodeId, entry]));

    const deleteCommit = kernel.transact((tx) => {
      tx.nodes.remove(nodeId('n1'));
    })!;

    const acceptedDelete = acceptRendererDocumentUpdate({ type: 'commit', commit: deleteCommit }, baseline);
    if (acceptedDelete.type !== 'commit') throw new Error('Expected commit.');
    const afterNodesById = new Map(acceptedDelete.commit.after.nodes.map((n) => [n.id, n]));
    const afterEdgesById = new Map(acceptedDelete.commit.after.edges.map((e) => [e.id, e]));

    // Reusing old ports.nodes when n1 was deleted MUST fail with INVALID_NODE_PORTS.
    const stalePorts: PortSnapshot = Object.freeze({
      documentRevision: 2,
      generation: 1,
      nodes: initialPortsInput.nodes,
    });
    expect(() =>
      acceptPortSnapshot(
        stalePorts,
        acceptedDelete.commit.after,
        afterNodesById,
        acceptedPorts1,
        portsByNode1,
        new Set([nodeId('n1')]),
      ),
    ).toThrow(RendererError);

    // Deleting a selected node without prior session reconciliation MUST fail.
    const staleSession: SessionSnapshot = {
      selection: { nodeIds: [nodeId('n1')], edgeIds: [] },
      viewport: { x: 0, y: 0, zoom: 1 },
    };
    expect(() =>
      validateCommitAgainstBaseline(
        acceptedDelete.commit,
        baseline.snapshot,
        staleSession,
        afterNodesById,
        afterEdgesById,
      ),
    ).toThrow(RendererError);

    // Forged commit claiming empty changeSet when after differs MUST fail.
    const forgedCommit = {
      ...acceptedDelete.commit,
      changeSet: { beforeRevision: 1, revision: 2, changes: [] },
    };
    expect(() =>
      validateCommitAgainstBaseline(forgedCommit, baseline.snapshot, undefined, afterNodesById, afterEdgesById),
    ).toThrow(RendererError);

    // Out-of-order commit (wrong beforeRevision) MUST fail with DOCUMENT_OUT_OF_SYNC.
    const outOfOrder = {
      ...acceptedDelete.commit,
      before: { ...acceptedDelete.commit.before, revision: 5 },
      after: { ...acceptedDelete.commit.after, revision: 6 },
      changeSet: { ...acceptedDelete.commit.changeSet, beforeRevision: 5, revision: 6 },
    };
    expect(() =>
      validateCommitAgainstBaseline(outOfOrder, baseline.snapshot, undefined, afterNodesById, afterEdgesById),
    ).toThrow(RendererError);
  });

  test('rejects forged commit deleting a node while reusing edges array with a dangling endpoint', () => {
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
        source: { nodeId: nodeId('n1') },
        target: { nodeId: nodeId('n2') },
        data: null,
      });
    });

    const beforeView = kernel.read();
    const baseline = makeBaseline(beforeView);

    const forgedAfterView = Object.freeze({
      snapshot: Object.freeze({
        revision: 2,
        nodes: Object.freeze([beforeView.snapshot.nodes[1]!]),
        edges: beforeView.snapshot.edges,
      }),
      query: beforeView.query,
    });
    const forgedCommit = Object.freeze({
      before: beforeView,
      after: forgedAfterView,
      changeSet: Object.freeze({
        beforeRevision: 1,
        revision: 2,
        changes: Object.freeze([
          Object.freeze({ entity: 'node', id: nodeId('n1'), before: beforeView.snapshot.nodes[0]!, after: null }),
        ]),
      }),
    });

    expect(() => acceptRendererDocumentUpdate({ type: 'commit', commit: forgedCommit }, baseline)).toThrow(
      RendererError,
    );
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

    // 1. Snapshot shell that mutates nodes to duplicate [n1, n1] and freezes itself inside edges getter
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

    // 2. Node whose data getter mutates position.x and freezes itself mid-capture must not enter verifiedImmutableNodes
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
