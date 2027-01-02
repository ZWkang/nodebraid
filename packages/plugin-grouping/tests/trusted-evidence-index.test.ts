import { describe, expect, test } from 'bun:test';

import { edgeId, nodeId, type CanvasSnapshot } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { GroupingError, groupingPlugin, groupNodesCommand, reparentNodesCommand, ungroupNodeCommand } from '../src';

async function setup() {
  const host = createPluginHost();
  const installs = [host.install(kernelPlugin), host.install(commandPlugin), host.install(groupingPlugin)];
  let services: { kernel: KernelService; commands: CommandService } | undefined;
  const consumer = host.install(
    definePlugin({
      requires: { kernel: kernelService, commands: commandService },
      setup(context) {
        services = context.services;
      },
    }),
  );
  await Promise.all([...installs, consumer].map((i) => i.whenActive()));
  return { host, ...services! };
}

describe('Grouping trusted snapshot index reuse vs untrusted input validation', () => {
  test('trusted snapshot executes group, reparent, and ungroup accurately while rejecting stale/conflict/cycle', async () => {
    const { host, kernel, commands } = await setup();
    try {
      const a = nodeId('a');
      const b = nodeId('b');
      const g1 = nodeId('g1');
      const g2 = nodeId('g2');
      const e1 = edgeId('e1');

      kernel.transact((tx) => {
        tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 50, height: 50 }, data: null });
        tx.nodes.add({ id: b, type: 'task', position: { x: 100, y: 0 }, size: { width: 50, height: 50 }, data: null });
        tx.nodes.add({
          id: g2,
          type: 'group',
          position: { x: 0, y: 0 },
          size: { width: 200, height: 200 },
          data: null,
        });
      });

      const snap1 = kernel.read().snapshot;
      await commands.execute(groupNodesCommand, {
        groupNode: { id: g1, type: 'group', position: { x: 0, y: 0 }, size: { width: 150, height: 150 }, data: null },
        nodeIds: [a, b],
        evidence: snap1,
      });
      expect(
        kernel
          .read()
          .query.getChildren(g1)
          .map((n) => n.id),
      ).toEqual([a, b]);

      // Reparent g1 under g2 using trusted snapshot.
      const snap2 = kernel.read().snapshot;
      await commands.execute(reparentNodesCommand, {
        nodeIds: [g1],
        parentId: g2,
        evidence: snap2,
      });
      expect(kernel.read().query.getNode(g1)?.parentId).toBe(g2);

      // Attach an incident edge to g1; ungroup without removeIncidentEdges must reject TARGET_CONFLICT.
      kernel.transact((tx) => {
        tx.edges.add({ id: e1, type: 'flow', source: { nodeId: g1 }, target: { nodeId: b }, data: null });
      });
      const snap3 = kernel.read().snapshot;
      await expect(commands.execute(ungroupNodeCommand, { groupNodeId: g1, evidence: snap3 })).rejects.toMatchObject({
        name: 'GroupingError',
        code: 'TARGET_CONFLICT',
      });

      // Ungroup with removeIncidentEdges: true promotes children to g2 and removes e1 + g1.
      await commands.execute(ungroupNodeCommand, {
        groupNodeId: g1,
        removeIncidentEdges: true,
        evidence: snap3,
      });
      const afterUngroup = kernel.read();
      expect(afterUngroup.query.getNode(g1)).toBeUndefined();
      expect(afterUngroup.query.getEdge(e1)).toBeUndefined();
      expect(afterUngroup.query.getNode(a)?.parentId).toBe(g2);
      expect(afterUngroup.query.getNode(b)?.parentId).toBe(g2);

      // Reusing stale trusted snapshot snap3 must fail with STALE_TARGET or INVALID_INPUT.
      await expect(
        commands.execute(ungroupNodeCommand, { groupNodeId: g1, removeIncidentEdges: true, evidence: snap3 }),
      ).rejects.toMatchObject({ name: 'GroupingError', code: 'STALE_TARGET' });
    } finally {
      await host.dispose();
    }
  });

  test('falls back to full validation for shallow-cloned, forged, or malformed external evidence', async () => {
    const { host, kernel, commands } = await setup();
    try {
      const g1 = nodeId('g1');
      const a = nodeId('a');
      kernel.transact((tx) => {
        tx.nodes.add({
          id: g1,
          type: 'group',
          position: { x: 0, y: 0 },
          size: { width: 100, height: 100 },
          data: null,
        });
        tx.nodes.add({
          id: a,
          type: 'task',
          position: { x: 10, y: 10 },
          size: { width: 20, height: 20 },
          parentId: g1,
          data: null,
        });
      });

      const realSnap = kernel.read().snapshot;

      // Shallow clone with duplicate Node ID -> NOT trusted -> must reject INVALID_INPUT!
      const duplicateNodeEvidence = {
        revision: realSnap.revision,
        nodes: [...realSnap.nodes, realSnap.nodes[0]!],
        edges: realSnap.edges,
      } as unknown as CanvasSnapshot;
      await expect(
        commands.execute(ungroupNodeCommand, { groupNodeId: g1, evidence: duplicateNodeEvidence }),
      ).rejects.toBeInstanceOf(GroupingError);

      // Shallow clone with non-finite coordinate -> must reject INVALID_INPUT!
      const nonFiniteEvidence = {
        revision: realSnap.revision,
        nodes: [{ ...realSnap.nodes[0]!, position: { x: Number.NaN, y: 0 } }, realSnap.nodes[1]!],
        edges: realSnap.edges,
      } as unknown as CanvasSnapshot;
      await expect(
        commands.execute(reparentNodesCommand, { nodeIds: [a], parentId: undefined, evidence: nonFiniteEvidence }),
      ).rejects.toMatchObject({ name: 'GroupingError', code: 'INVALID_INPUT' });

      // Sparse edges array on external evidence -> must reject INVALID_INPUT!
      const sparseEdges = new Array(2);
      const sparseEvidence = {
        revision: realSnap.revision,
        nodes: [...realSnap.nodes],
        edges: sparseEdges,
      } as unknown as CanvasSnapshot;
      await expect(
        commands.execute(ungroupNodeCommand, { groupNodeId: g1, evidence: sparseEvidence }),
      ).rejects.toMatchObject({ name: 'GroupingError', code: 'INVALID_INPUT' });

      // Valid external shallow clone (preserving real entity refs) still works via fallback path!
      const validClone: CanvasSnapshot = {
        revision: realSnap.revision,
        nodes: [...realSnap.nodes],
        edges: [...realSnap.edges],
      };
      await commands.execute(ungroupNodeCommand, { groupNodeId: g1, evidence: validClone });
      expect(kernel.read().query.getNode(g1)).toBeUndefined();
      expect(kernel.read().query.getNode(a)?.parentId).toBeUndefined();
    } finally {
      await host.dispose();
    }
  });
});
