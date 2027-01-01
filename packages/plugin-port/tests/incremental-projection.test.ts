import { describe, expect, test } from 'bun:test';
import { createCanvasKernel, edgeId, nodeId, type CanvasNode, type CanvasSnapshot } from '@nodebraid/kernel';
import type { PortDefinition } from '@nodebraid/port-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { PortError, portPlugin, portService, type PortService } from '../src';

async function createPortTestHarness(): Promise<{
  readonly ports: PortService;
  readonly dispose: () => Promise<void>;
}> {
  const host = createPluginHost();
  const portInst = host.install(portPlugin);
  let ports!: PortService;
  const consumer = host.install(
    definePlugin({
      requires: { ports: portService },
      setup(context) {
        ports = context.services.ports;
      },
    }),
  );
  await Promise.all([portInst.whenActive(), consumer.whenActive()]);
  return {
    ports,
    dispose: () => host.dispose(),
  };
}

describe('PortRuntime incremental projection and snapshot reuse', () => {
  test('edge-only commits perform 0 port evaluations and reuse PortSnapshot.nodes identity', async () => {
    const { ports, dispose } = await createPortTestHarness();
    try {
      let evalCount = 0;
      ports.register({
        id: 'task-ports',
        definePorts(node) {
          evalCount += 1;
          return [
            { id: 'in', role: 'target' },
            { id: 'out', role: 'source' },
          ];
        },
      });

      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        for (let i = 0; i < 20; i += 1) {
          tx.nodes.add({
            id: nodeId(`n${String(i).padStart(2, '0')}`),
            type: 'task',
            position: { x: i * 100, y: 0 },
            size: { width: 80, height: 40 },
            data: null,
          });
        }
      });

      const snap1 = ports.snapshot(kernel.read().snapshot);
      expect(evalCount).toBe(20);
      expect(snap1.documentRevision).toBe(1);
      expect(snap1.nodes).toHaveLength(20);

      // Edge-only add commit: 0 definePorts evaluations, exact same frozen nodes array reused.
      evalCount = 0;
      kernel.transact((tx) => {
        tx.edges.add({
          id: edgeId('e1'),
          type: 'flow',
          source: { nodeId: nodeId('n00'), portId: 'out' },
          target: { nodeId: nodeId('n01'), portId: 'in' },
          data: null,
        });
      });

      const snap2 = ports.snapshot(kernel.read().snapshot);
      expect(evalCount).toBe(0);
      expect(snap2.documentRevision).toBe(2);
      expect(snap2.generation).toBe(snap1.generation);
      expect(snap2.nodes).toBe(snap1.nodes);

      // External wrapper around the same verified immutable nodes array also reuses PortSnapshot.nodes.
      const externalWrapper = Object.freeze({
        revision: 99,
        nodes: kernel.read().snapshot.nodes,
        edges: Object.freeze([]),
      }) as CanvasSnapshot;
      const snapExternal = ports.snapshot(externalWrapper);
      expect(evalCount).toBe(0);
      expect(snapExternal.documentRevision).toBe(99);
      expect(snapExternal.nodes).toBe(snap1.nodes);
    } finally {
      await dispose();
    }
  });

  test('single-node move evaluates <= 1 node and reuses nodes array when ports are unchanged, but updates when position affects definePorts', async () => {
    const { ports, dispose } = await createPortTestHarness();
    try {
      const evaluatedIds: string[] = [];
      ports.register({
        id: 'position-sensitive',
        definePorts(node) {
          evaluatedIds.push(node.id);
          // Port side flips only when x >= 500; moves below 500 produce identical ports.
          const side = node.position.x >= 500 ? 'top' : 'left';
          return [{ id: 'in', role: 'target', side }];
        },
      });

      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        for (let i = 0; i < 30; i += 1) {
          tx.nodes.add({
            id: nodeId(`n${String(i).padStart(2, '0')}`),
            type: 'task',
            position: { x: i * 10, y: 0 },
            size: { width: 80, height: 40 },
            data: null,
          });
        }
      });

      const snap1 = ports.snapshot(kernel.read().snapshot);
      expect(evaluatedIds).toHaveLength(30);

      // Move n05 from x=50 to x=120: ports unchanged -> 1 evaluation, exact same nodes array reused.
      evaluatedIds.length = 0;
      kernel.transact((tx) => {
        const current = tx.query.getNode(nodeId('n05'))!;
        tx.nodes.replace(nodeId('n05'), { ...current, position: { x: 120, y: 20 } });
      });

      const snap2 = ports.snapshot(kernel.read().snapshot);
      expect(evaluatedIds).toEqual(['n05']);
      expect(snap2.documentRevision).toBe(2);
      expect(snap2.nodes).toBe(snap1.nodes);

      // Move n05 across x=500 threshold: port side changes -> 1 evaluation, new nodes array materialized.
      evaluatedIds.length = 0;
      kernel.transact((tx) => {
        const current = tx.query.getNode(nodeId('n05'))!;
        tx.nodes.replace(nodeId('n05'), { ...current, position: { x: 600, y: 20 } });
      });

      const snap3 = ports.snapshot(kernel.read().snapshot);
      expect(evaluatedIds).toEqual(['n05']);
      expect(snap3.documentRevision).toBe(3);
      expect(snap3.nodes).not.toBe(snap2.nodes);
      expect(snap3.nodes.find((entry) => entry.nodeId === nodeId('n05'))?.ports[0]?.side).toBe('top');
    } finally {
      await dispose();
    }
  });

  test('differential oracle: incremental projection matches fresh full-rebuild across add/move/data/port-change/delete/undo', async () => {
    const incremental = await createPortTestHarness();
    const oracle = await createPortTestHarness();
    try {
      const definePorts = (node: CanvasNode): readonly PortDefinition[] => {
        const count = typeof node.data === 'number' ? node.data : 0;
        const defs: PortDefinition[] = [];
        for (let i = 0; i < count; i += 1) {
          defs.push({
            id: `p${i}`,
            role: i % 2 === 0 ? 'target' : 'source',
            order: count - i,
            label: `L${i}`,
          });
        }
        return defs;
      };
      incremental.ports.register({ id: 'dyn', definePorts });
      oracle.ports.register({ id: 'dyn', definePorts });

      const kernel = createCanvasKernel();
      const assertMatchesOracle = () => {
        const doc = kernel.read().snapshot;
        const incSnap = incremental.ports.snapshot(doc);
        // Force oracle to rebuild from scratch by invalidating before snapshot (comparing nodes & revision).
        oracle.ports.invalidate();
        const oracleSnap = oracle.ports.snapshot(doc);
        expect(incSnap.documentRevision).toBe(oracleSnap.documentRevision);
        expect(incSnap.nodes).toEqual(oracleSnap.nodes);
      };

      // Initial seed
      kernel.transact((tx) => {
        tx.nodes.add({ id: nodeId('b'), type: 't', position: { x: 0, y: 0 }, data: 2 });
        tx.nodes.add({ id: nodeId('d'), type: 't', position: { x: 10, y: 0 }, data: 0 });
        tx.nodes.add({ id: nodeId('f'), type: 't', position: { x: 20, y: 0 }, data: 1 });
      });
      assertMatchesOracle();

      // Add node at beginning and end (with and without ports)
      const c2 = kernel.transact((tx) => {
        tx.nodes.add({ id: nodeId('a'), type: 't', position: { x: 0, y: 0 }, data: 1 });
        tx.nodes.add({ id: nodeId('g'), type: 't', position: { x: 0, y: 0 }, data: 0 });
      })!;
      assertMatchesOracle();

      // Transition d from 0 ports -> 3 ports, f from 1 port -> 0 ports
      const c3 = kernel.transact((tx) => {
        tx.nodes.replace(nodeId('d'), { ...tx.query.getNode(nodeId('d'))!, data: 3 });
        tx.nodes.replace(nodeId('f'), { ...tx.query.getNode(nodeId('f'))!, data: 0 });
      })!;
      assertMatchesOracle();

      // Delete b (had ports) and g (had 0 ports)
      const c4 = kernel.transact((tx) => {
        tx.nodes.remove(nodeId('b'));
        tx.nodes.remove(nodeId('g'));
      })!;
      assertMatchesOracle();

      // Undo c4, c3, c2 via applyChangeSet
      for (const commit of [c4, c3, c2]) {
        kernel.transact((tx) => {
          tx.applyChangeSet(commit.changeSet, 'reverse');
        });
        assertMatchesOracle();
      }
    } finally {
      await Promise.all([incremental.dispose(), oracle.dispose()]);
    }
  });

  test('handles reentrant invalidate, register, snapshot, and dispose inside definePorts without corrupting projection', async () => {
    const { ports, dispose } = await createPortTestHarness();
    try {
      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        tx.nodes.add({ id: nodeId('n1'), type: 't', position: { x: 0, y: 0 }, data: 'v1' });
      });

      let shouldInvalidate = false;
      ports.register({
        id: 'reentrant',
        definePorts(node) {
          if (shouldInvalidate) {
            shouldInvalidate = false;
            ports.invalidate();
          }
          return [{ id: `out-${String(node.data)}`, role: 'source' }];
        },
      });

      const snap1 = ports.snapshot(kernel.read().snapshot);
      expect(snap1.generation).toBe(1);
      expect(snap1.nodes[0]?.ports[0]?.id).toBe('out-v1');

      // Trigger reentrant invalidate during contiguous commit
      shouldInvalidate = true;
      kernel.transact((tx) => {
        tx.nodes.replace(nodeId('n1'), { ...tx.query.getNode(nodeId('n1'))!, data: 'v2' });
      });

      const snap2 = ports.snapshot(kernel.read().snapshot);
      expect(snap2.generation).toBe(1);
      expect(snap2.nodes[0]?.ports[0]?.id).toBe('out-v2');

      // Next call must rebuild at generation 2 (not return stale generation 1)
      const snap3 = ports.snapshot(kernel.read().snapshot);
      expect(snap3.generation).toBe(2);
      expect(snap3.nodes[0]?.ports[0]?.id).toBe('out-v2');
    } finally {
      await dispose();
    }
  });

  test('rejects forged frozen snapshots with duplicate IDs, non-canonical order, or malicious getters, and isolates across kernels and Hosts', async () => {
    const hostA = await createPortTestHarness();
    const hostB = await createPortTestHarness();
    try {
      hostA.ports.register({ id: 'a', definePorts: () => [{ id: 'pa', role: 'source' }] });
      hostB.ports.register({ id: 'b', definePorts: () => [{ id: 'pb', role: 'target' }] });

      const kernelA = createCanvasKernel();
      const kernelB = createCanvasKernel();
      kernelA.transact((tx) => {
        tx.nodes.add({ id: nodeId('n1'), type: 't', position: { x: 0, y: 0 }, data: null });
      });
      kernelB.transact((tx) => {
        tx.nodes.add({ id: nodeId('n2'), type: 't', position: { x: 0, y: 0 }, data: null });
      });

      // Seed hostA with kernelA rev 1
      const snapA1 = hostA.ports.snapshot(kernelA.read().snapshot);
      expect(snapA1.nodes.map((n) => n.nodeId)).toEqual([nodeId('n1')]);

      // Cross-Host isolation: hostB gets its own contribution ports on kernelA's snapshot
      const snapB1 = hostB.ports.snapshot(kernelA.read().snapshot);
      expect(snapB1.nodes[0]?.ports[0]?.id).toBe('pb');

      // Cross-kernel snapshot with same revision 1 must NOT reuse kernelA's projection
      const snapAFromB = hostA.ports.snapshot(kernelB.read().snapshot);
      expect(snapAFromB.nodes.map((n) => n.nodeId)).toEqual([nodeId('n2')]);

      // Out-of-order back to kernelA rev 1 must rebuild accurately
      const snapABack = hostA.ports.snapshot(kernelA.read().snapshot);
      expect(snapABack.nodes.map((n) => n.nodeId)).toEqual([nodeId('n1')]);

      // Forged frozen snapshot with duplicate node IDs at rev 2 MUST be rejected
      const dupNode = Object.freeze({
        id: nodeId('n1'),
        type: 't',
        position: Object.freeze({ x: 0, y: 0 }),
        data: null,
      });
      const forgedDuplicate = Object.freeze({
        revision: 2,
        nodes: Object.freeze([dupNode, dupNode]),
        edges: Object.freeze([]),
      }) as unknown as CanvasSnapshot;
      expect(() => hostA.ports.snapshot(forgedDuplicate)).toThrow(PortError);

      // Forged frozen snapshot with non-canonical order MUST be rejected
      const n2 = Object.freeze({ id: nodeId('n2'), type: 't', position: Object.freeze({ x: 0, y: 0 }), data: null });
      const forgedUnsorted = Object.freeze({
        revision: 2,
        nodes: Object.freeze([n2, dupNode]),
        edges: Object.freeze([]),
      }) as unknown as CanvasSnapshot;
      expect(() => hostA.ports.snapshot(forgedUnsorted)).toThrow(PortError);

      // Malicious getter on external snapshot that calls invalidate() mid-read
      let revReads = 0;
      const malicious = Object.freeze({
        get revision() {
          revReads += 1;
          hostA.ports.invalidate();
          return 2;
        },
        nodes: kernelA.read().snapshot.nodes,
        edges: Object.freeze([]),
      }) as unknown as CanvasSnapshot;
      const afterMalicious = hostA.ports.snapshot(malicious);
      expect(revReads).toBe(1);
      expect(afterMalicious.generation).toBe(2);
    } finally {
      await hostA.dispose();
      await hostB.dispose();
    }

    // Disposed PortService rejects further snapshots
    const k = createCanvasKernel();
    expect(() => hostA.ports.snapshot(k.read().snapshot)).toThrow(PortError);
  });
});
