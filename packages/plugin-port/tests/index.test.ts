import { expect, test } from 'bun:test';
import type { DiagnosticFault } from '@nodebraid/diagnostics';
import { createCanvasKernel, nodeId } from '@nodebraid/kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  createPortContributionPlugin,
  PortError,
  portDiagnosticEvents,
  portPlugin,
  portService,
  type PortService,
} from '../src';

test('domain Plugins contribute canonical Ports and disposal removes them', async () => {
  const host = createPluginHost();
  host.install(portPlugin);
  const source = nodeId('source');
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: source,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 100, height: 60 },
      data: null,
    });
  });
  let ports!: PortService;
  const consumer = host.install(
    definePlugin({
      requires: { ports: portService },
      setup(context) {
        ports = context.services.ports;
      },
    }),
  );
  const contribution = host.install(
    createPortContributionPlugin({
      id: 'task-ports',
      definePorts(node) {
        return node.type === 'task'
          ? [
              { id: 'out-b', role: 'source' },
              { id: 'in', role: 'target' },
              { id: 'out-a', role: 'source' },
            ]
          : [];
      },
    }),
  );
  await Promise.all([consumer.whenActive(), contribution.whenActive()]);

  expect(ports.snapshot(kernel.read().snapshot)).toEqual({
    documentRevision: 1,
    generation: 1,
    nodes: [
      {
        nodeId: source,
        ports: [
          { id: 'in', role: 'target' },
          { id: 'out-a', role: 'source' },
          { id: 'out-b', role: 'source' },
        ],
      },
    ],
  });
  const sourceNode = kernel.read().query.getNode(source);
  if (!sourceNode) throw new Error('Expected source Node.');
  expect(ports.isConnectionTargetDefined(sourceNode, { nodeId: source, portId: 'out-a', role: 'source' })).toBeTrue();
  expect(ports.isConnectionTargetDefined(sourceNode, { nodeId: source, role: 'source' })).toBeFalse();

  await contribution.dispose();
  expect(ports.snapshot(kernel.read().snapshot).nodes).toEqual([]);
  expect(ports.isConnectionTargetDefined(sourceNode, { nodeId: source, role: 'source' })).toBeTrue();
  await host.dispose();
});

test('Port capability rejects duplicate contribution and per-Node Port identities explicitly', async () => {
  const host = createPluginHost();
  host.install(portPlugin);
  let ports!: PortService;
  const consumer = host.install(
    definePlugin({
      requires: { ports: portService },
      setup(context) {
        ports = context.services.ports;
      },
    }),
  );
  await consumer.whenActive();
  ports.register({ id: 'first', definePorts: () => [{ id: 'same', role: 'source' }] });
  expect(() => ports.register({ id: 'first', definePorts: () => [] })).toThrow(
    new PortError('CONTRIBUTION_ALREADY_REGISTERED', 'Port Contribution ID is already registered.', {
      contributionId: 'first',
    }),
  );
  ports.register({ id: 'second', definePorts: () => [{ id: 'same', role: 'target' }] });
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeId('node'),
      type: 'task',
      position: { x: 0, y: 0 },
      data: null,
    });
  });
  expect(() => ports.snapshot(kernel.read().snapshot)).toThrow(PortError);
  await host.dispose();
});

test('subscriber faults report explicitly without hiding an accepted registration', async () => {
  const faults: DiagnosticFault[] = [];
  const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
  host.install(portPlugin);
  let ports!: PortService;
  const consumer = host.install(
    definePlugin({
      requires: { ports: portService },
      setup(context) {
        ports = context.services.ports;
      },
    }),
  );
  await consumer.whenActive();
  const subscriberError = new Error('port subscriber failed');
  ports.subscribe(() => {
    throw subscriberError;
  });

  ports.register({ id: 'accepted', definePorts: () => [] });

  expect(faults).toHaveLength(1);
  expect(faults[0]?.event.name).toBe(portDiagnosticEvents.subscriberFault);
  expect(faults[0]?.error).toBe(subscriberError);
  expect(ports.snapshot(createCanvasKernel().read().snapshot).generation).toBe(1);
  await host.dispose();
  expect(() => ports.snapshot(createCanvasKernel().read().snapshot)).toThrow(
    expect.objectContaining({ domain: 'plugin.port', code: 'SERVICE_DISPOSED' }),
  );
  expect(() => ports.invalidate()).toThrow(
    expect.objectContaining({ domain: 'plugin.port', code: 'SERVICE_DISPOSED' }),
  );
});

test('isConnectionTargetDefined rejects undefined roles for missing ports and captures target fields once', async () => {
  const host = createPluginHost();
  host.install(portPlugin);
  let ports!: PortService;
  const consumer = host.install(
    definePlugin({
      requires: { ports: portService },
      setup(context) {
        ports = context.services.ports;
      },
    }),
  );
  await consumer.whenActive();

  const source = nodeId('source');
  const plain = nodeId('plain');
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: source,
      type: 'task',
      position: { x: 0, y: 0 },
      data: null,
    });
    transaction.nodes.add({
      id: plain,
      type: 'plain',
      position: { x: 20, y: 0 },
      data: null,
    });
  });
  const sourceNode = kernel.read().query.getNode(source)!;
  const plainNode = kernel.read().query.getNode(plain)!;

  let roleMutated = false;
  ports.register({
    id: 'task-ports',
    definePorts(node) {
      if (node.type !== 'task') return [];
      roleMutated = true;
      return [
        { id: 'in', role: 'target' },
        { id: 'out', role: 'source' },
      ];
    },
  });

  try {
    expect(
      ports.isConnectionTargetDefined(sourceNode, {
        nodeId: source,
        portId: 'nonexistent',
        role: undefined as never,
      }),
    ).toBeFalse();
    expect(
      ports.isConnectionTargetDefined(sourceNode, {
        nodeId: source,
        portId: 'out',
        role: undefined as never,
      }),
    ).toBeFalse();
    expect(
      ports.isConnectionTargetDefined(plainNode, {
        nodeId: plain,
        role: undefined as never,
      }),
    ).toBeFalse();
    expect(
      ports.isConnectionTargetDefined(plainNode, {
        nodeId: plain,
        role: 'invalid' as never,
      }),
    ).toBeFalse();

    let portIdReads = 0;
    let roleReads = 0;
    roleMutated = false;
    const target = {
      nodeId: source,
      get portId() {
        portIdReads += 1;
        return portIdReads === 1 ? 'out' : 'mutated';
      },
      get role() {
        roleReads += 1;
        return (roleMutated ? 'target' : 'source') as 'source';
      },
    };
    expect(ports.isConnectionTargetDefined(sourceNode, target)).toBeTrue();
    expect({ portIdReads, roleReads, roleMutated }).toEqual({
      portIdReads: 1,
      roleReads: 1,
      roleMutated: true,
    });
  } finally {
    await host.dispose();
  }
});

test('snapshot captures document fields in one pass and stamps the pre-reentrancy generation', async () => {
  const host = createPluginHost();
  host.install(portPlugin);
  let ports!: PortService;
  const consumer = host.install(
    definePlugin({
      requires: { ports: portService },
      setup(context) {
        ports = context.services.ports;
      },
    }),
  );
  await consumer.whenActive();

  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeId('n1'),
      type: 'task',
      position: { x: 0, y: 0 },
      data: null,
    });
  });
  const committed = kernel.read().snapshot;

  try {
    const baseRegistration = ports.register({
      id: 'base-port',
      definePorts: () => [{ id: 'base', role: 'source' }],
    });

    // Single-pass capture of revision, nodes, and edges (immune to changing getters / Symbol.iterator).
    let revisionReads = 0;
    let nodesReads = 0;
    let iteratorCalls = 0;
    const rawNodes = [...committed.nodes];
    Object.defineProperty(rawNodes, Symbol.iterator, {
      value() {
        iteratorCalls += 1;
        throw new Error('Symbol.iterator must not be invoked');
      },
    });
    const dynamicDocument = {
      get revision() {
        revisionReads += 1;
        return revisionReads === 1 ? 3 : -999;
      },
      get nodes() {
        nodesReads += 1;
        return nodesReads === 1 ? rawNodes : [];
      },
      edges: committed.edges,
    } as unknown as typeof committed;

    const capturedSnapshot = ports.snapshot(dynamicDocument);
    expect(capturedSnapshot.documentRevision).toBe(3);
    expect(capturedSnapshot.nodes).toEqual([
      {
        nodeId: nodeId('n1'),
        ports: [{ id: 'base', role: 'source' }],
      },
    ]);
    expect({ revisionReads, nodesReads, iteratorCalls }).toEqual({
      revisionReads: 1,
      nodesReads: 1,
      iteratorCalls: 0,
    });

    // Sparse, inherited, malformed, and out-of-range nodes arrays reject with INVALID_CONTRIBUTION.
    const sparseNodes = [...committed.nodes];
    delete sparseNodes[0];
    const inheritedNodes = [...committed.nodes];
    delete inheritedNodes[0];
    Object.setPrototypeOf(inheritedNodes, Object.create(Array.prototype, { 0: { value: committed.nodes[0] } }));
    const infiniteLengthNodes = new Proxy([], {
      get(target, property, receiver) {
        if (property === 'length') return Number.POSITIVE_INFINITY;
        return Reflect.get(target, property, receiver);
      },
    });
    for (const badNodes of [sparseNodes, inheritedNodes, [null], [{}], [{ id: '' }], infiniteLengthNodes]) {
      expect(() =>
        ports.snapshot({
          revision: 1,
          nodes: badNodes as never,
          edges: [],
        }),
      ).toThrow(expect.objectContaining({ domain: 'plugin.port', code: 'INVALID_CONTRIBUTION' }));
    }

    baseRegistration.dispose();

    // Reentrant register() inside definePorts must not stamp generation G+1 onto generation G results.
    let reenteredRegister = false;
    let addedRegistration: ReturnType<PortService['register']> | undefined;
    const c1 = ports.register({
      id: 'c1',
      definePorts() {
        if (!reenteredRegister) {
          reenteredRegister = true;
          addedRegistration = ports.register({
            id: 'c2',
            definePorts: () => [{ id: 'added', role: 'source' }],
          });
        }
        return [];
      },
    });

    const firstSnapshot = ports.snapshot(committed);
    const secondSnapshot = ports.snapshot(committed);
    expect(firstSnapshot.generation).toBe(3);
    expect(firstSnapshot.nodes).toEqual([]);
    expect(secondSnapshot.generation).toBe(4);
    expect(secondSnapshot.nodes).toEqual([
      {
        nodeId: nodeId('n1'),
        ports: [{ id: 'added', role: 'source' }],
      },
    ]);
    c1.dispose();

    // Reentrant registration.dispose() inside definePorts must also retain pre-disposal generation.
    let reenteredDispose = false;
    const disposer = ports.register({
      id: 'c3-disposer',
      definePorts() {
        if (!reenteredDispose) {
          reenteredDispose = true;
          addedRegistration?.dispose();
        }
        return [];
      },
    });
    const beforeDisposeSnapshot = ports.snapshot(committed);
    const afterDisposeSnapshot = ports.snapshot(committed);
    expect(beforeDisposeSnapshot.generation).toBe(6);
    expect(beforeDisposeSnapshot.nodes).toEqual([
      {
        nodeId: nodeId('n1'),
        ports: [{ id: 'added', role: 'source' }],
      },
    ]);
    expect(afterDisposeSnapshot.generation).toBe(7);
    expect(afterDisposeSnapshot.nodes).toEqual([]);
    disposer.dispose();
  } finally {
    await host.dispose();
  }
});

test('subscribe isolates duplicate callbacks and delivers reentrant notifications breadth-first without duplicates', async () => {
  const host = createPluginHost();
  host.install(portPlugin);
  let ports!: PortService;
  const consumer = host.install(
    definePlugin({
      requires: { ports: portService },
      setup(context) {
        ports = context.services.ports;
      },
    }),
  );
  await consumer.whenActive();

  const emptyDoc = createCanvasKernel().read().snapshot;

  try {
    // Duplicate callbacks and stale unsubscribe handles stay isolated.
    let sharedCalls = 0;
    const shared = () => {
      sharedCalls += 1;
    };
    const unsubscribeFirst = ports.subscribe(shared);
    const unsubscribeSecond = ports.subscribe(shared);

    unsubscribeFirst();
    unsubscribeFirst();
    const r1 = ports.register({ id: 'sub-1', definePorts: () => [] });
    expect(sharedCalls).toBe(1);

    const unsubscribeResubscribed = ports.subscribe(shared);
    unsubscribeFirst(); // stale handle must not cancel live subscriptions
    const r2 = ports.register({ id: 'sub-2', definePorts: () => [] });
    expect(sharedCalls).toBe(3);

    unsubscribeSecond();
    unsubscribeResubscribed();
    r1.dispose();
    r2.dispose();
    expect(sharedCalls).toBe(3);

    // Reentrant mutation inside L1 delivers breadth-first without duplicate fanout to L2.
    const order: string[] = [];
    let triggeredRegister = false;
    let reentrantReg: ReturnType<PortService['register']> | undefined;
    const unsubL1 = ports.subscribe(() => {
      const gen = ports.snapshot(emptyDoc).generation;
      order.push(`L1:${gen}`);
      if (!triggeredRegister) {
        triggeredRegister = true;
        reentrantReg = ports.register({ id: 'reentrant-c2', definePorts: () => [] });
      }
    });
    const unsubL2 = ports.subscribe(() => {
      const gen = ports.snapshot(emptyDoc).generation;
      order.push(`L2:${gen}`);
    });

    const outerReg = ports.register({ id: 'reentrant-c1', definePorts: () => [] });
    expect(order).toEqual(['L1:5', 'L2:6', 'L1:6']);

    // Reentrant registration.dispose() inside a listener also stays breadth-first without duplicate fanout.
    order.length = 0;
    let triggeredDispose = false;
    const unsubDisposeHook = ports.subscribe(() => {
      const gen = ports.snapshot(emptyDoc).generation;
      order.push(`L3:${gen}`);
      if (!triggeredDispose) {
        triggeredDispose = true;
        reentrantReg?.dispose();
      }
    });
    outerReg.dispose();
    expect(order).toEqual(['L1:7', 'L2:7', 'L3:7', 'L1:8', 'L2:8', 'L3:8']);
    unsubDisposeHook();
    unsubL1();
    unsubL2();

    // Mid-dispatch unsubscription suppresses the unsubscribed sibling without skipping later siblings.
    const midDispatch: string[] = [];
    let unsubMid2!: () => void;
    const unsubMid1 = ports.subscribe(() => {
      midDispatch.push('mid1');
      unsubMid2();
    });
    unsubMid2 = ports.subscribe(() => {
      midDispatch.push('mid2');
    });
    const unsubMid3 = ports.subscribe(() => {
      midDispatch.push('mid3');
    });
    ports.register({ id: 'mid-dispatch', definePorts: () => [] });
    expect(midDispatch).toEqual(['mid1', 'mid3']);
    unsubMid1();
    unsubMid3();
  } finally {
    await host.dispose();
  }
});

test('Port definitions preserve placement metadata and sort by explicit order before canonical ID', async () => {
  const host = createPluginHost();
  host.install(portPlugin);
  let ports!: PortService;
  const consumer = host.install(
    definePlugin({
      requires: { ports: portService },
      setup(context) {
        ports = context.services.ports;
      },
    }),
  );
  await consumer.whenActive();
  const kernel = createCanvasKernel();
  const branchNode = nodeId('branch');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: branchNode,
      type: 'switch',
      position: { x: 0, y: 0 },
      size: { width: 120, height: 80 },
      data: null,
    });
  });

  ports.register({
    id: 'switch-ports',
    definePorts() {
      return [
        { id: 'fallback-b', role: 'source', side: 'right' },
        { id: 'branch-10', role: 'source', side: 'bottom', offset: 1, order: 10, label: 'Branch 10' },
        { id: 'branch-2', role: 'source', side: 'bottom', offset: 0.5, order: 2, label: 'Branch 2' },
        { id: 'branch-1', role: 'source', side: 'bottom', offset: -0, order: -0, label: '' },
        { id: 'tie-b', role: 'source', order: 2 },
        { id: 'tie-a', role: 'source', order: 2 },
        { id: 'in', role: 'target', side: 'top', order: -1, label: 'In' },
        { id: 'fallback-a', role: 'target', side: 'left' },
      ];
    },
  });

  const snapshot = ports.snapshot(kernel.read().snapshot);
  expect(snapshot.nodes[0]?.ports).toEqual([
    { id: 'in', role: 'target', side: 'top', order: -1, label: 'In' },
    { id: 'branch-1', role: 'source', side: 'bottom', offset: 0, order: 0, label: '' },
    { id: 'branch-2', role: 'source', side: 'bottom', offset: 0.5, order: 2, label: 'Branch 2' },
    { id: 'tie-a', role: 'source', order: 2 },
    { id: 'tie-b', role: 'source', order: 2 },
    { id: 'branch-10', role: 'source', side: 'bottom', offset: 1, order: 10, label: 'Branch 10' },
    { id: 'fallback-a', role: 'target', side: 'left' },
    { id: 'fallback-b', role: 'source', side: 'right' },
  ]);
  expect(Object.is(snapshot.nodes[0]!.ports[1]!.offset, 0)).toBeTrue();
  expect(Object.is(snapshot.nodes[0]!.ports[1]!.order, 0)).toBeTrue();
  expect(Object.keys(snapshot.nodes[0]!.ports[6]!)).toEqual(['id', 'role', 'side']);
  await host.dispose();
});

test('PortService caches snapshots by (document.revision, generation) without skipping input validation', async () => {
  const host = createPluginHost();
  host.install(portPlugin);
  let ports!: PortService;
  const consumer = host.install(
    definePlugin({
      requires: { ports: portService },
      setup(context) {
        ports = context.services.ports;
      },
    }),
  );
  await consumer.whenActive();
  const kernel = createCanvasKernel();
  const node = nodeId('cached-node');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: node,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 100, height: 60 },
      data: { schema: 'v1' },
    });
  });

  let evaluations = 0;
  let schemaSide: 'right' | 'bottom' = 'right';
  const registration = ports.register({
    id: 'dynamic-schema',
    definePorts() {
      evaluations += 1;
      return [{ id: 'out', role: 'source', side: schemaSide }];
    },
  });

  const rev1 = kernel.read().snapshot;
  const first = ports.snapshot(rev1);
  const second = ports.snapshot(rev1);
  expect(second).toBe(first);
  expect(Object.isFrozen(first)).toBeTrue();
  expect(evaluations).toBe(1);

  // Different kernel snapshot at the same revision must not collide with the cached snapshot.
  const otherKernel = createCanvasKernel();
  const otherNode = nodeId('other-kernel-node');
  otherKernel.transact((transaction) => {
    transaction.nodes.add({
      id: otherNode,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 100, height: 60 },
      data: null,
    });
  });
  const otherRev1 = otherKernel.read().snapshot;
  expect(otherRev1.revision).toBe(rev1.revision);
  const otherSnap = ports.snapshot(otherRev1);
  expect(otherSnap).not.toBe(first);
  expect(otherSnap.nodes.map((entry) => entry.nodeId)).toEqual([otherNode]);
  expect(ports.snapshot(otherRev1)).toBe(otherSnap);

  // Re-prime cache with rev1 before testing invalid inputs and invalidate().
  const reprimed = ports.snapshot(rev1);
  expect(ports.snapshot(rev1)).toBe(reprimed);
  const evalsBeforeInvalid = evaluations;

  // Malformed snapshots with the same revision must still be rejected rather than hitting cache.
  for (const invalid of [
    null,
    { revision: rev1.revision, nodes: null, edges: [] },
    { revision: rev1.revision, nodes: [], edges: null },
    { revision: rev1.revision, nodes: [{ id: '' }], edges: [] },
    { revision: -1, nodes: [], edges: [] },
  ]) {
    expect(() => ports.snapshot(invalid as never)).toThrow(
      expect.objectContaining({ domain: 'plugin.port', code: 'INVALID_CONTRIBUTION' }),
    );
  }
  expect(ports.snapshot(rev1)).toBe(reprimed);
  expect(evaluations).toBe(evalsBeforeInvalid);

  // invalidate() advances generation, clears cache, and re-evaluates external schema changes.
  schemaSide = 'bottom';
  ports.invalidate();
  const afterInvalidate = ports.snapshot(rev1);
  expect(afterInvalidate).not.toBe(reprimed);
  expect(afterInvalidate.generation).toBe(reprimed.generation + 1);
  expect(afterInvalidate.nodes[0]?.ports).toEqual([{ id: 'out', role: 'source', side: 'bottom' }]);
  expect(evaluations).toBe(evalsBeforeInvalid + 1);
  expect(ports.snapshot(rev1)).toBe(afterInvalidate);
  expect(evaluations).toBe(evalsBeforeInvalid + 1);

  // New document revision recomputes and caches the new revision.
  kernel.transact((transaction) => {
    const current = transaction.query.getNode(node)!;
    transaction.nodes.replace(node, { ...current, position: { x: 20, y: 20 } });
  });
  const rev2 = kernel.read().snapshot;
  const third = ports.snapshot(rev2);
  expect(third).not.toBe(afterInvalidate);
  expect(third.documentRevision).toBe(rev2.revision);
  expect(evaluations).toBe(evalsBeforeInvalid + 2);
  expect(ports.snapshot(rev2)).toBe(third);
  expect(evaluations).toBe(evalsBeforeInvalid + 2);

  // Disposing registration invalidates cache.
  registration.dispose();
  const afterDispose = ports.snapshot(rev2);
  expect(afterDispose.nodes).toEqual([]);
  expect(afterDispose.generation).toBe(third.generation + 1);
  await host.dispose();
});

test('PortService.invalidate notifies subscribers breadth-first without duplicate generation fanout', async () => {
  const host = createPluginHost();
  host.install(portPlugin);
  let ports!: PortService;
  const consumer = host.install(
    definePlugin({
      requires: { ports: portService },
      setup(context) {
        ports = context.services.ports;
      },
    }),
  );
  await consumer.whenActive();
  const emptyDoc = createCanvasKernel().read().snapshot;

  const events: string[] = [];
  let triggeredReentrant = false;
  ports.subscribe(() => {
    events.push(`L1:${ports.snapshot(emptyDoc).generation}`);
    if (!triggeredReentrant) {
      triggeredReentrant = true;
      ports.invalidate();
    }
  });
  ports.subscribe(() => {
    events.push(`L2:${ports.snapshot(emptyDoc).generation}`);
  });

  ports.invalidate();
  expect(events).toEqual(['L1:1', 'L2:2', 'L1:2']);
  expect(ports.snapshot(emptyDoc).generation).toBe(2);
  await host.dispose();
});

test('re-entrant invalidate inside definePorts does not cache a torn snapshot under the new generation', async () => {
  const host = createPluginHost();
  host.install(portPlugin);
  let ports!: PortService;
  const consumer = host.install(
    definePlugin({
      requires: { ports: portService },
      setup(context) {
        ports = context.services.ports;
      },
    }),
  );
  await consumer.whenActive();
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    transaction.nodes.add({ id: nodeId('n'), type: 'task', position: { x: 0, y: 0 }, data: null });
  });

  let callCount = 0;
  ports.register({
    id: 'reentrant',
    definePorts() {
      callCount += 1;
      if (callCount === 1) {
        ports.invalidate();
        return [{ id: 'stale', role: 'source' }];
      }
      return [{ id: 'fresh', role: 'source', side: 'bottom' }];
    },
  });

  const doc = kernel.read().snapshot;
  const first = ports.snapshot(doc);
  expect(first.generation).toBe(1);
  expect(first.nodes[0]?.ports).toEqual([{ id: 'stale', role: 'source' }]);
  const second = ports.snapshot(doc);
  expect(second).not.toBe(first);
  expect(second.generation).toBe(2);
  expect(second.nodes[0]?.ports).toEqual([{ id: 'fresh', role: 'source', side: 'bottom' }]);
  expect(ports.snapshot(doc)).toBe(second);
  expect(callCount).toBe(2);
  await host.dispose();
});

test('PortService.snapshot does not serve stale cached ports for mutable-then-frozen or getter-backed nodes', async () => {
  const host = createPluginHost();
  host.install(portPlugin);
  let ports!: PortService;
  const consumer = host.install(
    definePlugin({
      requires: { ports: portService },
      setup(context) {
        ports = context.services.ports;
      },
    }),
  );
  await consumer.whenActive();

  ports.register({
    id: 'type-and-data-ports',
    definePorts(node) {
      if (node.type === 'a') return [{ id: 'port-a', role: 'source', side: 'right' }];
      if (node.type === 'b') return [{ id: 'port-b', role: 'source', side: 'bottom' }];
      return [{ id: `data-${String(node.data)}`, role: 'target', side: 'top' }];
    },
  });

  try {
    // 1. Mutable node evaluated, then mutated and frozen at the same revision must NOT hit stale cache.
    const mutableNode = {
      id: nodeId('mut'),
      type: 'a',
      position: Object.freeze({ x: 0, y: 0 }),
      data: null,
    };
    const mutableDoc = { revision: 1, nodes: [mutableNode], edges: [] };
    expect(ports.snapshot(mutableDoc).nodes[0]?.ports).toEqual([{ id: 'port-a', role: 'source', side: 'right' }]);

    mutableNode.type = 'b';
    Object.freeze(mutableNode);
    const afterFreeze = ports.snapshot(mutableDoc);
    expect(afterFreeze.nodes[0]?.ports).toEqual([{ id: 'port-b', role: 'source', side: 'bottom' }]);
    // Now that the node is genuinely frozen plain data, repeated reads reuse the fresh cached snapshot.
    expect(ports.snapshot(mutableDoc)).toBe(afterFreeze);

    // 2. Frozen node with a getter on `type` or `data` must NOT be treated as immutable in cache.
    let dynamicData = 'v1';
    const getterNode = Object.freeze(
      Object.defineProperties(
        {},
        {
          id: { enumerable: true, value: nodeId('getter-node') },
          type: { enumerable: true, value: 'dynamic' },
          position: { enumerable: true, value: Object.freeze({ x: 0, y: 0 }) },
          data: {
            enumerable: true,
            get() {
              return dynamicData;
            },
          },
        },
      ),
    );
    const frozenGetterDoc = Object.freeze({
      revision: 2,
      nodes: Object.freeze([getterNode]),
      edges: Object.freeze([]),
    });
    expect(ports.snapshot(frozenGetterDoc as never).nodes[0]?.ports).toEqual([
      { id: 'data-v1', role: 'target', side: 'top' },
    ]);
    dynamicData = 'v2';
    expect(ports.snapshot(frozenGetterDoc as never).nodes[0]?.ports).toEqual([
      { id: 'data-v2', role: 'target', side: 'top' },
    ]);
  } finally {
    await host.dispose();
  }
});

test('PortService reuses unchanged immutable node port entries across revisions within the same generation', async () => {
  const host = createPluginHost();
  host.install(portPlugin);
  let ports!: PortService;
  const consumer = host.install(
    definePlugin({
      requires: { ports: portService },
      setup(context) {
        ports = context.services.ports;
      },
    }),
  );
  await consumer.whenActive();

  const kernel = createCanvasKernel();
  const nodeA = nodeId('a');
  const nodeB = nodeId('b');
  const nodeEmpty = nodeId('c');
  kernel.transact((transaction) => {
    transaction.nodes.add({ id: nodeA, type: 'with-ports', position: { x: 0, y: 0 }, data: 'a1' });
    transaction.nodes.add({ id: nodeB, type: 'with-ports', position: { x: 100, y: 0 }, data: 'b1' });
    transaction.nodes.add({ id: nodeEmpty, type: 'no-ports', position: { x: 200, y: 0 }, data: null });
  });

  const evalsByNode = new Map<string, number>();
  let side: 'right' | 'bottom' = 'right';
  const registration = ports.register({
    id: 'per-node-cache',
    definePorts(node) {
      evalsByNode.set(node.id, (evalsByNode.get(node.id) ?? 0) + 1);
      if (node.type === 'no-ports') return [];
      return [{ id: `out-${String(node.data)}`, role: 'source', side }];
    },
  });

  try {
    const snap1 = ports.snapshot(kernel.read().snapshot);
    expect(evalsByNode.get(nodeA)).toBe(1);
    expect(evalsByNode.get(nodeB)).toBe(1);
    expect(evalsByNode.get(nodeEmpty)).toBe(1);
    expect(snap1.nodes.map((entry) => entry.nodeId)).toEqual([nodeA, nodeB]);

    // Modifying only nodeA re-evaluates nodeA while reusing frozen entries for nodeB and nodeEmpty.
    kernel.transact((transaction) => {
      const current = transaction.query.getNode(nodeA)!;
      transaction.nodes.replace(nodeA, { ...current, position: { x: 20, y: 10 }, data: 'a2' });
    });
    const snap2 = ports.snapshot(kernel.read().snapshot);
    expect(snap2).not.toBe(snap1);
    expect(snap2.documentRevision).toBe(2);
    expect(evalsByNode.get(nodeA)).toBe(2);
    expect(evalsByNode.get(nodeB)).toBe(1);
    expect(evalsByNode.get(nodeEmpty)).toBe(1);
    expect(snap2.nodes[0]?.ports).toEqual([{ id: 'out-a2', role: 'source', side: 'right' }]);
    expect(snap2.nodes[1]).toBe(snap1.nodes[1]);

    // invalidate() clears per-node cache and re-evaluates all nodes under the next generation.
    side = 'bottom';
    ports.invalidate();
    const snap3 = ports.snapshot(kernel.read().snapshot);
    expect(snap3.generation).toBe(snap2.generation + 1);
    expect(evalsByNode.get(nodeA)).toBe(3);
    expect(evalsByNode.get(nodeB)).toBe(2);
    expect(evalsByNode.get(nodeEmpty)).toBe(2);
    expect(snap3.nodes[1]?.ports).toEqual([{ id: 'out-b1', role: 'source', side: 'bottom' }]);

    // Prototype-inherited id must not be treated as immutable or cached.
    const proto = { id: nodeId('proto-node'), type: 'with-ports', data: 'p1' };
    const inheritedNode = Object.freeze(Object.create(proto));
    const inheritedDoc = Object.freeze({
      revision: 10,
      nodes: Object.freeze([inheritedNode]),
      edges: Object.freeze([]),
    });
    expect(ports.snapshot(inheritedDoc as never).nodes[0]?.ports).toEqual([
      { id: 'out-p1', role: 'source', side: 'bottom' },
    ]);
    proto.data = 'p2';
    expect(ports.snapshot(inheritedDoc as never).nodes[0]?.ports).toEqual([
      { id: 'out-p2', role: 'source', side: 'bottom' },
    ]);
  } finally {
    registration.dispose();
    await host.dispose();
  }
});

test('resolveNodePorts enforces bounded own-index capture without invoking Symbol.iterator', async () => {
  const host = createPluginHost();
  host.install(portPlugin);
  let ports!: PortService;
  const consumer = host.install(
    definePlugin({
      requires: { ports: portService },
      setup(context) {
        ports = context.services.ports;
      },
    }),
  );
  await consumer.whenActive();

  const kernel = createCanvasKernel();
  const taskId = nodeId('task-1');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: taskId,
      type: 'task',
      position: { x: 0, y: 0 },
      data: null,
    });
  });
  const doc = kernel.read().snapshot;
  const taskNode = kernel.read().query.getNode(taskId)!;

  try {
    // 1. Overridden Symbol.iterator is never invoked; own indexed elements are read once.
    let iteratorCalls = 0;
    let indexReads = 0;
    const customIterArray: unknown[] = [undefined];
    delete customIterArray[0];
    Object.defineProperty(customIterArray, 0, {
      enumerable: true,
      configurable: true,
      get() {
        indexReads += 1;
        return { id: `own-${indexReads}`, role: 'source' };
      },
    });
    Object.defineProperty(customIterArray, Symbol.iterator, {
      value() {
        iteratorCalls += 1;
        throw new Error('Symbol.iterator must not be invoked');
      },
    });
    const iterReg = ports.register({
      id: 'iter-check',
      definePorts: () => customIterArray as never,
    });
    expect(ports.snapshot(doc).nodes).toEqual([
      {
        nodeId: taskId,
        ports: [{ id: 'own-1', role: 'source' }],
      },
    ]);
    expect({ iteratorCalls, indexReads }).toEqual({ iteratorCalls: 0, indexReads: 1 });
    iterReg.dispose();

    // 2. Sparse arrays (bare hole and prototype-backed inherited entry) reject with INVALID_PORT_DEFINITION.
    const bareSparse: unknown[] = [undefined];
    delete bareSparse[0];
    const inheritedSparse: unknown[] = [undefined];
    delete inheritedSparse[0];
    Object.setPrototypeOf(
      inheritedSparse,
      Object.create(Array.prototype, {
        0: { value: { id: 'inherited-port', role: 'source' }, enumerable: true },
      }),
    );

    for (const badReturn of [bareSparse, inheritedSparse]) {
      const reg = ports.register({
        id: 'sparse-check',
        definePorts: () => badReturn as never,
      });
      try {
        expect(() => ports.snapshot(doc)).toThrow(
          expect.objectContaining({
            domain: 'plugin.port',
            code: 'INVALID_PORT_DEFINITION',
            details: { contributionId: 'sparse-check' },
          }),
        );
        expect(() =>
          ports.isConnectionTargetDefined(taskNode, {
            nodeId: taskId,
            portId: 'inherited-port',
            role: 'source',
          }),
        ).toThrow(
          expect.objectContaining({
            domain: 'plugin.port',
            code: 'INVALID_PORT_DEFINITION',
            details: { contributionId: 'sparse-check' },
          }),
        );
      } finally {
        reg.dispose();
      }
    }

    // 3. Sparse hole under global Array.prototype[0] pollution also rejects with INVALID_PORT_DEFINITION.
    const hadOwnZero = Object.hasOwn(Array.prototype, 0);
    const previousZeroDescriptor = Object.getOwnPropertyDescriptor(Array.prototype, 0);
    const globalSparse: unknown[] = [undefined];
    delete globalSparse[0];
    const globalReg = ports.register({
      id: 'global-proto-check',
      definePorts: () => globalSparse as never,
    });
    Object.defineProperty(Array.prototype, 0, {
      configurable: true,
      writable: true,
      value: { id: 'polluted-port', role: 'source' },
    });
    try {
      expect(() => ports.snapshot(doc)).toThrow(
        expect.objectContaining({
          domain: 'plugin.port',
          code: 'INVALID_PORT_DEFINITION',
          details: { contributionId: 'global-proto-check' },
        }),
      );
    } finally {
      if (hadOwnZero && previousZeroDescriptor) {
        Object.defineProperty(Array.prototype, 0, previousZeroDescriptor);
      } else {
        delete (Array.prototype as unknown as Record<number, unknown>)[0];
      }
      globalReg.dispose();
    }

    // 4. Proxy-backed arrays with invalid or out-of-range lengths reject with INVALID_PORT_DEFINITION.
    for (const invalidLength of [Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY, 0x1_0000_0000, '1']) {
      const proxyArray = new Proxy([{ id: 'p1', role: 'source' }], {
        get(target, property, receiver) {
          if (property === 'length') return invalidLength;
          return Reflect.get(target, property, receiver);
        },
      });
      const reg = ports.register({
        id: 'bad-length-check',
        definePorts: () => proxyArray as never,
      });
      try {
        expect(() => ports.snapshot(doc)).toThrow(
          expect.objectContaining({
            domain: 'plugin.port',
            code: 'INVALID_PORT_DEFINITION',
            details: { contributionId: 'bad-length-check' },
          }),
        );
      } finally {
        reg.dispose();
      }
    }
  } finally {
    await host.dispose();
  }
});

test('isConnectionTargetDefined rejects malformed objects and empty or missing node IDs without calling contributions', async () => {
  const host = createPluginHost();
  const provider = host.install(portPlugin);
  let ports!: PortService;
  const consumer = host.install(
    definePlugin({
      requires: { ports: portService },
      setup(context) {
        ports = context.services.ports;
      },
    }),
  );
  await consumer.whenActive();

  let contributionCalls = 0;
  ports.register({
    id: 'spy-contribution',
    definePorts() {
      contributionCalls += 1;
      return [];
    },
  });

  const validNode = {
    id: nodeId('valid-node'),
    type: 'task',
    position: { x: 0, y: 0 },
    data: null,
  };
  const validTarget = { nodeId: nodeId('valid-node'), role: 'source' as const };

  try {
    for (const [node, target] of [
      [null, validTarget],
      [undefined, validTarget],
      ['not-an-object', validTarget],
      [[], validTarget],
      [validNode, null],
      [validNode, undefined],
      [validNode, 'not-an-object'],
      [validNode, []],
      [{ id: '' }, { nodeId: '', role: 'source' }],
      [{}, { role: 'source' }],
      [{ id: 123 }, { nodeId: 123, role: 'source' }],
      [validNode, { nodeId: '', role: 'source' }],
      [{ id: '' }, validTarget],
    ] as const) {
      expect(ports.isConnectionTargetDefined(node as never, target as never)).toBeFalse();
    }
    expect(contributionCalls).toBe(0);

    // Valid target still succeeds and invokes contributions.
    expect(ports.isConnectionTargetDefined(validNode, validTarget)).toBeTrue();
    expect(contributionCalls).toBe(1);

    // Post-disposal calls still throw SERVICE_DISPOSED even for malformed inputs.
    await provider.dispose();
    expect(() => ports.isConnectionTargetDefined(null as never, null as never)).toThrow(
      expect.objectContaining({ domain: 'plugin.port', code: 'SERVICE_DISPOSED' }),
    );
    expect(() => ports.isConnectionTargetDefined({ id: '' } as never, { nodeId: '', role: 'source' } as never)).toThrow(
      expect.objectContaining({ domain: 'plugin.port', code: 'SERVICE_DISPOSED' }),
    );
  } finally {
    await host.dispose();
  }
});

test('PortService rejects array inputs, unsafe revisions, unsorted/duplicate nodeIds, and short-circuits malformed portId', async () => {
  const host = createPluginHost();
  host.install(portPlugin);
  let ports!: PortService;
  const consumer = host.install(
    definePlugin({
      requires: { ports: portService },
      setup(context) {
        ports = context.services.ports;
      },
    }),
  );
  await consumer.whenActive();

  try {
    // 1. Array contributions are rejected before reading own/getter properties.
    let getterReads = 0;
    const arrayContribution: unknown[] = [];
    Object.defineProperties(arrayContribution, {
      id: {
        enumerable: true,
        get() {
          getterReads += 1;
          return 'arr-contrib';
        },
      },
      definePorts: {
        enumerable: true,
        get() {
          getterReads += 1;
          return () => [];
        },
      },
    });
    for (const badContribution of [[], arrayContribution]) {
      expect(() => ports.register(badContribution as never)).toThrow(
        expect.objectContaining({ domain: 'plugin.port', code: 'INVALID_CONTRIBUTION' }),
      );
    }
    expect(getterReads).toBe(0);

    let defineCalls = 0;
    ports.register({
      id: 'spy',
      definePorts() {
        defineCalls += 1;
        return [{ id: 'out', role: 'source' }];
      },
    });

    const nodeA = { id: nodeId('a'), type: 'task', position: { x: 0, y: 0 }, data: null };
    const nodeZ = { id: nodeId('z'), type: 'task', position: { x: 10, y: 0 }, data: null };
    const frozenA = Object.freeze({
      id: nodeId('a'),
      type: 'task',
      position: Object.freeze({ x: 0, y: 0 }),
      data: null,
    });
    // Prime verifiedImmutableNodes cache for frozenA.
    expect(ports.snapshot({ revision: 0, nodes: [frozenA], edges: [] }).nodes).toHaveLength(1);
    defineCalls = 0;

    // 2. Array document & array node rejected before invoking contributions.
    const arrayNode = Object.assign([], { id: nodeId('arr'), type: 'task', position: { x: 0, y: 0 }, data: null });
    const arrayDoc = Object.assign([], { revision: 1, nodes: [nodeA], edges: [] });
    for (const badDoc of [
      [],
      arrayDoc,
      { revision: 1, nodes: [[]], edges: [] },
      { revision: 1, nodes: [arrayNode], edges: [] },
    ]) {
      expect(() => ports.snapshot(badDoc as never)).toThrow(
        expect.objectContaining({ domain: 'plugin.port', code: 'INVALID_CONTRIBUTION' }),
      );
    }

    // 3. Unsafe float64 integer revisions rejected; MAX_SAFE_INTEGER accepted.
    for (const unsafeRev of [Number.MAX_VALUE, Number.MAX_SAFE_INTEGER + 1, Number.MAX_SAFE_INTEGER + 2]) {
      expect(() => ports.snapshot({ revision: unsafeRev, nodes: [], edges: [] } as never)).toThrow(
        expect.objectContaining({ domain: 'plugin.port', code: 'INVALID_CONTRIBUTION' }),
      );
    }
    expect(ports.snapshot({ revision: Number.MAX_SAFE_INTEGER, nodes: [], edges: [] }).documentRevision).toBe(
      Number.MAX_SAFE_INTEGER,
    );

    // 4. Unsorted and duplicate nodeId entries (both uncached and cached immutable nodes) rejected.
    for (const nonCanonicalDoc of [
      { revision: 2, nodes: [nodeZ, nodeA], edges: [] },
      { revision: 2, nodes: [nodeA, { ...nodeA, position: { x: 1, y: 0 } }], edges: [] },
      { revision: 2, nodes: [frozenA, frozenA], edges: [] },
      { revision: 2, nodes: [nodeZ, frozenA], edges: [] },
    ]) {
      expect(() => ports.snapshot(nonCanonicalDoc as never)).toThrow(
        expect.objectContaining({ domain: 'plugin.port', code: 'INVALID_CONTRIBUTION' }),
      );
    }
    expect(defineCalls).toBe(0);

    // 5. Malformed non-undefined target.portId short-circuits without invoking contributions.
    for (const badPortId of ['', 123, null, {}, []]) {
      expect(
        ports.isConnectionTargetDefined(nodeA, {
          nodeId: nodeA.id,
          portId: badPortId as never,
          role: 'source',
        }),
      ).toBeFalse();
    }
    expect(defineCalls).toBe(0);
    expect(ports.isConnectionTargetDefined(nodeA, { nodeId: nodeA.id, portId: 'out', role: 'source' })).toBeTrue();
    expect(defineCalls).toBe(1);
  } finally {
    await host.dispose();
  }
});
