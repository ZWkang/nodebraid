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
