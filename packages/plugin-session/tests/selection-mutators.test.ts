import { describe, expect, test } from 'bun:test';

import { edgeId, nodeId } from '@nodebraid/kernel';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { SessionError, sessionPlugin, sessionService, type SelectionInput, type SessionService } from '../src';

describe('@nodebraid/plugin-session incremental selection mutators', () => {
  test('addToSelection, removeFromSelection, and toggleSelection update Selection canonically and suppress no-ops', async () => {
    const { host, session, a, b, c, ab, bc } = await activateWithGraph();
    try {
      let notifications = 0;
      session.subscribe(() => {
        notifications += 1;
      });

      const initial = session.getSnapshot();
      session.addToSelection({ nodeIds: [], edgeIds: [] });
      session.removeFromSelection({ nodeIds: [a], edgeIds: [ab] });
      session.toggleSelection({ nodeIds: [], edgeIds: [] });
      expect(session.getSnapshot()).toBe(initial);
      expect(notifications).toBe(0);

      // Add out-of-order and duplicated IDs -> canonical sorted & frozen.
      session.addToSelection({ nodeIds: [c, a, c], edgeIds: [bc, ab, bc] });
      const added = session.getSnapshot();
      expect(added.selection).toEqual({ nodeIds: [a, c], edgeIds: [ab, bc] });
      expect(Object.isFrozen(added.selection)).toBeTrue();
      expect(Object.isFrozen(added.selection.nodeIds)).toBeTrue();
      expect(Object.isFrozen(added.selection.edgeIds)).toBeTrue();
      expect(added.viewport).toBe(initial.viewport);
      expect(notifications).toBe(1);

      // Adding already-selected IDs is a no-op.
      session.addToSelection({ nodeIds: [a], edgeIds: [ab] });
      expect(session.getSnapshot()).toBe(added);
      expect(notifications).toBe(1);

      // Adding a new ID preserves existing selection and keeps canonical order.
      session.addToSelection({ nodeIds: [b], edgeIds: [] });
      expect(session.getSnapshot().selection).toEqual({ nodeIds: [a, b, c], edgeIds: [ab, bc] });
      expect(notifications).toBe(2);

      // Remove a subset -> keeps remaining canonically sorted.
      session.removeFromSelection({ nodeIds: [b, b], edgeIds: [ab] });
      const removed = session.getSnapshot();
      expect(removed.selection).toEqual({ nodeIds: [a, c], edgeIds: [bc] });
      expect(notifications).toBe(3);

      // Removing unselected existing IDs is a no-op.
      session.removeFromSelection({ nodeIds: [b], edgeIds: [ab] });
      expect(session.getSnapshot()).toBe(removed);
      expect(notifications).toBe(3);

      // Toggle removes selected and adds unselected; duplicates in input represent one member.
      session.toggleSelection({ nodeIds: [a, a, b], edgeIds: [ab, bc] });
      expect(session.getSnapshot().selection).toEqual({ nodeIds: [b, c], edgeIds: [ab] });
      expect(notifications).toBe(4);
    } finally {
      await host.dispose();
    }
  });

  test('incremental mutators reject missing Kernel entities, malformed inputs, and disposed services atomically', async () => {
    const { host, session, a, ab } = await activateWithGraph();
    try {
      session.setSelection({ nodeIds: [a], edgeIds: [ab] });
      const before = session.getSnapshot();
      let notifications = 0;
      session.subscribe(() => {
        notifications += 1;
      });

      const mutators = [
        (input: SelectionInput) => session.addToSelection(input),
        (input: SelectionInput) => session.removeFromSelection(input),
        (input: SelectionInput) => session.toggleSelection(input),
      ];

      for (const mutate of mutators) {
        expect(() => mutate({ nodeIds: [a, nodeId('missing-node')], edgeIds: [edgeId('missing-edge')] })).toThrow(
          expect.objectContaining({
            domain: 'plugin.session',
            code: 'SELECTION_ENTITY_NOT_FOUND',
            details: {
              missingNodeIds: [nodeId('missing-node')],
              missingEdgeIds: [edgeId('missing-edge')],
            },
          }),
        );
        expect(() => mutate({ nodeIds: null, edgeIds: [''] } as unknown as SelectionInput)).toThrow(
          expect.objectContaining({
            domain: 'plugin.session',
            code: 'INVALID_SELECTION',
          }),
        );
        expect(session.getSnapshot()).toBe(before);
        expect(notifications).toBe(0);
      }

      await host.dispose();

      for (const mutate of mutators) {
        expect(() => mutate({ nodeIds: [], edgeIds: [] })).toThrow(SessionError);
        expect(() => mutate({ nodeIds: [], edgeIds: [] })).toThrow(
          expect.objectContaining({ domain: 'plugin.session', code: 'SERVICE_DISPOSED' }),
        );
      }
    } finally {
      await host.dispose();
    }
  });

  test('linearizes reentrant incremental selection mutations in ADR-0022 breadth-first order', async () => {
    const { host, session, a, b, c } = await activateWithGraph();
    try {
      const deliveries: string[] = [];
      let triggered = false;
      session.subscribe(() => {
        const ids = session.getSnapshot().selection.nodeIds.join(',');
        deliveries.push(`first:${ids}`);
        if (!triggered && ids === a) {
          triggered = true;
          session.addToSelection({ nodeIds: [b], edgeIds: [] });
          session.addToSelection({ nodeIds: [c], edgeIds: [] });
          session.toggleSelection({ nodeIds: [a, b], edgeIds: [] });
          // Reentrant calls queue without mutating the current round's Snapshot.
          expect(session.getSnapshot().selection.nodeIds).toEqual([a]);
        }
      });
      session.subscribe(() => {
        deliveries.push(`second:${session.getSnapshot().selection.nodeIds.join(',')}`);
      });

      session.setSelection({ nodeIds: [a], edgeIds: [] });

      expect(deliveries).toEqual([
        `first:${a}`,
        `second:${a}`,
        `first:${a},${b}`,
        `second:${a},${b}`,
        `first:${a},${b},${c}`,
        `second:${a},${b},${c}`,
        `first:${c}`,
        `second:${c}`,
      ]);
      expect(session.getSnapshot().selection.nodeIds).toEqual([c]);
    } finally {
      await host.dispose();
    }
  });

  test('reads each input property and element once across incremental selection mutators', async () => {
    const { host, session, a, b, ab } = await activateWithGraph();
    try {
      for (const method of ['addToSelection', 'removeFromSelection', 'toggleSelection'] as const) {
        let nodeReads = 0;
        let edgeReads = 0;
        const input: SelectionInput = {
          get nodeIds() {
            nodeReads += 1;
            return nodeReads === 1 ? [a] : [b];
          },
          get edgeIds() {
            edgeReads += 1;
            return edgeReads === 1 ? [ab] : [];
          },
        };
        session[method](input);
        expect(nodeReads).toBe(1);
        expect(edgeReads).toBe(1);
      }
      expect(session.getSnapshot().selection).toEqual({ nodeIds: [a], edgeIds: [ab] });
    } finally {
      await host.dispose();
    }
  });

  test('skips selection reconciliation on non-removal commits and preserves exact removal semantics', async () => {
    const { host, kernel, session, a, b, c, ab, bc } = await activateWithGraph();
    try {
      const d = nodeId('d');
      const cd = edgeId('cd');
      session.setSelection({ nodeIds: [a, b], edgeIds: [ab, bc] });
      const beforeNoRemoval = session.getSnapshot();
      let notifications = 0;
      const observed: Array<{ nodeIds: readonly string[]; edgeIds: readonly string[] }> = [];
      session.subscribe(() => {
        notifications += 1;
        const sel = session.getSnapshot().selection;
        observed.push({ nodeIds: [...sel.nodeIds], edgeIds: [...sel.edgeIds] });
      });

      // 1. Move node, update data, add node & edge: no removals -> same snapshot, 0 notifications.
      kernel.transact((tx) => {
        tx.nodes.replace(a, { ...tx.query.getNode(a)!, position: { x: 42, y: 10 }, data: 'moved' });
        tx.edges.replace(ab, { ...tx.query.getEdge(ab)!, data: 'updated' });
        tx.nodes.add({ id: d, type: 'task', position: { x: 100, y: 0 }, data: null });
        tx.edges.add({ id: cd, type: 'flow', source: { nodeId: c }, target: { nodeId: d }, data: null });
      });
      expect(session.getSnapshot()).toBe(beforeNoRemoval);
      expect(notifications).toBe(0);

      // 2. Removing an unselected node keeps snapshot identical and emits 0 notifications.
      kernel.transact((tx) => {
        tx.edges.remove(cd);
        tx.nodes.remove(d);
      });
      expect(session.getSnapshot()).toBe(beforeNoRemoval);
      expect(notifications).toBe(0);

      // 3. Edge-only removal prunes edgeIds while reusing the untouched frozen nodeIds array.
      kernel.transact((tx) => {
        tx.edges.remove(ab);
      });
      const afterEdgeRemoval = session.getSnapshot();
      expect(afterEdgeRemoval.selection.nodeIds).toBe(beforeNoRemoval.selection.nodeIds);
      expect(afterEdgeRemoval.selection.edgeIds).toEqual([bc]);
      expect(Object.isFrozen(afterEdgeRemoval.selection.edgeIds)).toBe(true);
      expect(notifications).toBe(1);

      // 4. Node-only removal prunes nodeIds while reusing the untouched frozen edgeIds array.
      kernel.transact((tx) => {
        tx.nodes.remove(a);
      });
      const afterNodeRemoval = session.getSnapshot();
      expect(afterNodeRemoval.selection.nodeIds).toEqual([b]);
      expect(afterNodeRemoval.selection.edgeIds).toBe(afterEdgeRemoval.selection.edgeIds);
      expect(Object.isFrozen(afterNodeRemoval.selection.nodeIds)).toBe(true);
      expect(notifications).toBe(2);

      // 5. Mixed node + edge removal prunes both in one notification.
      kernel.transact((tx) => {
        tx.edges.remove(bc);
        tx.nodes.remove(b);
      });
      expect(session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });
      expect(notifications).toBe(3);
      expect(observed).toEqual([
        { nodeIds: [a, b], edgeIds: [bc] },
        { nodeIds: [b], edgeIds: [bc] },
        { nodeIds: [], edgeIds: [] },
      ]);
    } finally {
      await host.dispose();
    }
  });
});

async function activateWithGraph() {
  const a = nodeId('a');
  const b = nodeId('b');
  const c = nodeId('c');
  const ab = edgeId('ab');
  const bc = edgeId('bc');
  let kernel!: KernelService;
  let session!: SessionService;
  const host = createPluginHost();
  const consumer = definePlugin({
    requires: { kernel: kernelService, session: sessionService },
    setup(context) {
      kernel = context.services.kernel;
      session = context.services.session;
    },
  });
  const installations = [host.install(kernelPlugin), host.install(sessionPlugin), host.install(consumer)];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  kernel.transact((tx) => {
    for (const id of [a, b, c]) {
      tx.nodes.add({ id, type: 'task', position: { x: 0, y: 0 }, data: null });
    }
    tx.edges.add({ id: ab, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
    tx.edges.add({ id: bc, type: 'flow', source: { nodeId: b }, target: { nodeId: c }, data: null });
  });
  return { host, kernel, session, a, b, c, ab, bc };
}
