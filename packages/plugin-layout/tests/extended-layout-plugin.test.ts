import { expect, test } from 'bun:test';

import { edgeId, nodeId, type CanvasCommit } from '@nodebraid/kernel';
import { defineLayoutEngine, type LayoutError, type LayoutInput, type LayoutProposal } from '@nodebraid/layout-api';
import { commandPlugin, commandService, defineCommand, type CommandService } from '@nodebraid/plugin-command';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  createLayoutPlugin,
  type CreateLayoutPluginOptions,
  type LayoutCommandInput,
  type LayoutCommandResult,
  type LayoutPortServiceLike,
} from '../src';

async function setupRuntime<Config>(options: CreateLayoutPluginOptions<Config>): Promise<{
  host: ReturnType<typeof createPluginHost>;
  kernel: KernelService;
  commands: CommandService;
  layoutInstallation: ReturnType<ReturnType<typeof createPluginHost>['install']>;
}> {
  let kernel: KernelService | undefined;
  let commands: CommandService | undefined;
  const consumer = definePlugin({
    requires: { kernel: kernelService, commands: commandService },
    setup(context) {
      kernel = context.services.kernel;
      commands = context.services.commands;
    },
  });
  const host = createPluginHost();
  const kernelInst = host.install(kernelPlugin);
  const commandInst = host.install(commandPlugin);
  const layoutInstallation = host.install(createLayoutPlugin(options));
  const consumerInst = host.install(consumer);
  await Promise.all([kernelInst, commandInst, layoutInstallation, consumerInst].map((i) => i.whenActive()));
  if (!kernel || !commands) throw new Error('Expected runtime services.');
  return { host, kernel, commands, layoutInstallation };
}

test('commits node positions, container sizes, and edge waypoints atomically with single-step Undo/Redo and net-zero repeat', async () => {
  const group = nodeId('group');
  const childA = nodeId('child-a');
  const childB = nodeId('child-b');
  const edgeAB = edgeId('edge-ab');
  const command = defineCommand<LayoutCommandInput<Record<string, never>>, LayoutCommandResult>('layout.atomic');
  const engine = defineLayoutEngine<Record<string, never>>({
    id: 'atomic-compound',
    capabilities: {
      incremental: false,
      fixedNodes: false,
      selfLoops: true,
      nested: true,
      subset: true,
      ports: false,
      edgeRouting: true,
    },
    compute(input) {
      return {
        sourceRevision: input.revision,
        positions: [
          { id: group, position: { x: 10, y: 10 } },
          { id: childA, position: { x: 30, y: 30 } },
          { id: childB, position: { x: 160, y: 30 } },
        ],
        sizes: [{ id: group, size: { width: 250, height: 100 } }],
        edgeWaypoints: [
          {
            id: edgeAB,
            waypoints: [
              { x: 125, y: 50 },
              { x: 145, y: 50 },
            ],
          },
        ],
      };
    },
  });

  const { host, kernel, commands } = await setupRuntime({ engine, command });
  try {
    kernel.transact((tx) => {
      tx.nodes.add({
        id: group,
        type: 'group',
        position: { x: 0, y: 0 },
        size: { width: 120, height: 80 },
        data: null,
      });
      tx.nodes.add({
        id: childA,
        type: 'task',
        position: { x: 5, y: 5 },
        size: { width: 80, height: 40 },
        parentId: group,
        data: null,
      });
      tx.nodes.add({
        id: childB,
        type: 'task',
        position: { x: 20, y: 20 },
        size: { width: 80, height: 40 },
        parentId: group,
        data: null,
      });
      tx.edges.add({ id: edgeAB, type: 'flow', source: { nodeId: childA }, target: { nodeId: childB }, data: null });
    });

    const before = kernel.read();
    const commits: CanvasCommit[] = [];
    kernel.observeCommits((c) => commits.push(c));

    const commit = await commands.execute(command, { mode: 'full', fixedNodeIds: [], config: {} });
    expect(commit).not.toBeNull();
    expect(commits.length).toBe(1);
    expect(commit!.changeSet.origin).toBe('layout');
    expect(commit!.changeSet.commandId).toBe('layout.atomic');
    expect(kernel.read().query.getNode(group)).toMatchObject({
      position: { x: 10, y: 10 },
      size: { width: 250, height: 100 },
    });
    expect(kernel.read().query.getNode(childB)?.position).toEqual({ x: 160, y: 30 });
    expect(kernel.read().query.getEdge(edgeAB)?.waypoints).toEqual([
      { x: 125, y: 50 },
      { x: 145, y: 50 },
    ]);

    // Repeating exact same layout is net-zero (returns null, no extra commit).
    expect(await commands.execute(command, { mode: 'full', fixedNodeIds: [], config: {} })).toBeNull();
    expect(commits.length).toBe(1);

    // Single reverse replay restores positions, container size, and edge waypoints together.
    kernel.transact((tx) => tx.applyChangeSet(commit!.changeSet, 'reverse'));
    expect(kernel.read().snapshot.nodes).toEqual(before.snapshot.nodes);
    expect(kernel.read().snapshot.edges).toEqual(before.snapshot.edges);

    // Single forward replay reapplies everything atomically.
    kernel.transact((tx) => tx.applyChangeSet(commit!.changeSet, 'forward'));
    expect(kernel.read().query.getNode(group)?.size).toEqual({ width: 250, height: 100 });
    expect(kernel.read().query.getEdge(edgeAB)?.waypoints).toEqual([
      { x: 125, y: 50 },
      { x: 145, y: 50 },
    ]);
  } finally {
    await host.dispose();
  }
});

test('subset layout touches only selected nodes and internal edges while leaving unselected entities intact', async () => {
  const a = nodeId('a');
  const b = nodeId('b');
  const untouched = nodeId('untouched');
  const innerEdge = edgeId('inner');
  const crossEdge = edgeId('cross');
  const command = defineCommand<LayoutCommandInput<Record<string, never>>, LayoutCommandResult>('layout.subset');
  const engine = defineLayoutEngine<Record<string, never>>({
    id: 'subset-shift',
    capabilities: { incremental: false, fixedNodes: false, selfLoops: true, subset: true },
    compute(input) {
      expect(input.isSubset).toBeTrue();
      expect(input.nodes.map((n) => n.id)).toEqual([a, b]);
      expect(input.edges.map((e) => e.id)).toEqual([innerEdge]);
      return {
        sourceRevision: input.revision,
        positions: input.nodes.map((n) => ({ id: n.id, position: { x: n.position.x + 40, y: n.position.y } })),
      };
    },
  });

  const { host, kernel, commands } = await setupRuntime({ engine, command });
  try {
    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 100, y: 100 }, size: { width: 80, height: 40 }, data: null });
      tx.nodes.add({ id: b, type: 'task', position: { x: 220, y: 100 }, size: { width: 80, height: 40 }, data: null });
      tx.nodes.add({
        id: untouched,
        type: 'task',
        position: { x: 600, y: 600 },
        size: { width: 80, height: 40 },
        data: null,
      });
      tx.edges.add({
        id: innerEdge,
        type: 'flow',
        source: { nodeId: a },
        target: { nodeId: b },
        waypoints: [{ x: 190, y: 120 }],
        data: null,
      });
      tx.edges.add({
        id: crossEdge,
        type: 'flow',
        source: { nodeId: b },
        target: { nodeId: untouched },
        waypoints: [{ x: 400, y: 350 }],
        data: null,
      });
    });

    const beforeUntouched = kernel.read().query.getNode(untouched);
    const beforeCrossEdge = kernel.read().query.getEdge(crossEdge);

    const commit = await commands.execute(command, {
      mode: 'full',
      fixedNodeIds: [],
      nodeIds: [a, b],
      config: {},
    });
    expect(commit).not.toBeNull();
    expect(kernel.read().query.getNode(a)?.position).toEqual({ x: 140, y: 100 });
    expect(kernel.read().query.getNode(b)?.position).toEqual({ x: 260, y: 100 });
    expect(kernel.read().query.getNode(untouched)).toBe(beforeUntouched);
    // Internal edge waypoints cleared under full mode; cross-boundary edge untouched!
    expect(kernel.read().query.getEdge(innerEdge)?.waypoints).toBeUndefined();
    expect(kernel.read().query.getEdge(crossEdge)).toBe(beforeCrossEdge);
  } finally {
    await host.dispose();
  }
});

test('cancel-previous concurrency aborts superseded computations and lets the latest request commit', async () => {
  const a = nodeId('a');
  const command = defineCommand<LayoutCommandInput<{ x: number }>, LayoutCommandResult>('layout.cancel-prev');
  const started = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const released = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const observedSignals: AbortSignal[] = [];
  let callIndex = 0;

  const engine = defineLayoutEngine<{ x: number }>({
    id: 'slow-cancel-prev',
    capabilities: { incremental: false, fixedNodes: false, selfLoops: false },
    async compute(input, config, context): Promise<LayoutProposal> {
      const idx = callIndex++;
      observedSignals.push(context.signal);
      started[idx]!.resolve();
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => reject(context.signal.reason);
        context.signal.addEventListener('abort', onAbort, { once: true });
        released[idx]!.promise.then(() => {
          context.signal.removeEventListener('abort', onAbort);
          resolve();
        });
      });
      return {
        sourceRevision: input.revision,
        positions: [{ id: a, position: { x: config.x, y: 0 } }],
      };
    },
  });

  const { host, kernel, commands } = await setupRuntime({ engine, command, concurrency: 'cancel-previous' });
  try {
    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
    });

    const first = commands
      .execute(command, { mode: 'full', fixedNodeIds: [], config: { x: 100 } })
      .catch((err: unknown) => err);
    await started[0]!.promise;
    expect(observedSignals[0]!.aborted).toBeFalse();

    // A pre-aborted call must NOT cancel the active first computation.
    const preAborted = new AbortController();
    const preReason = new Error('pre-aborted');
    preAborted.abort(preReason);
    await expect(
      commands.execute(command, { mode: 'full', fixedNodeIds: [], config: { x: 999 } }, { signal: preAborted.signal }),
    ).rejects.toBe(preReason);
    expect(observedSignals[0]!.aborted).toBeFalse();

    // Starting a valid second computation aborts the first computation immediately.
    const second = commands.execute(command, { mode: 'full', fixedNodeIds: [], config: { x: 250 } });
    await started[1]!.promise;
    expect(observedSignals[0]!.aborted).toBeTrue();
    expect(observedSignals[1]!.aborted).toBeFalse();

    const firstError = (await first) as Error;
    expect(firstError.name).toBe('AbortError');

    released[1]!.resolve();
    const secondCommit = await second;
    expect(secondCommit).not.toBeNull();
    expect(kernel.read().query.getNode(a)?.position).toEqual({ x: 250, y: 0 });
  } finally {
    for (const gate of released) gate.resolve();
    await host.dispose();
  }
});

test('plugin-layout bridges getNodePorts, getPortService, and resolveCapabilities without requiring plugin-port', async () => {
  const a = nodeId('a');
  const b = nodeId('b');
  const e = edgeId('e');
  const observedInputs: LayoutInput[] = [];
  let computeCalls = 0;

  const engine = defineLayoutEngine<{ allowPorts: boolean }>({
    id: 'port-aware-test',
    capabilities: { incremental: false, fixedNodes: false, selfLoops: true, ports: false },
    resolveCapabilities: (config) => ({
      incremental: false,
      fixedNodes: false,
      selfLoops: true,
      ports: config.allowPorts,
    }),
    compute(input) {
      computeCalls += 1;
      observedInputs.push(input);
      return {
        sourceRevision: input.revision,
        positions: input.nodes.map((n, i) => ({ id: n.id, position: { x: i * 100, y: 0 } })),
      };
    },
  });

  // 1. Port service bridge (structural mock matching PortService.snapshot without importing @nodebraid/plugin-port).
  const fakePortService: LayoutPortServiceLike = {
    snapshot() {
      return {
        nodes: [
          { nodeId: a, ports: [{ id: 'out', role: 'source', order: 0 }] },
          { nodeId: b, ports: [{ id: 'in', role: 'target', side: 'top', order: 0, offset: 0.5 }] },
        ],
      };
    },
  };
  const command = defineCommand<LayoutCommandInput<{ allowPorts: boolean }>, LayoutCommandResult>('layout.port-bridge');
  const { host, kernel, commands } = await setupRuntime({
    engine,
    command,
    getPortService: () => fakePortService,
  });
  try {
    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 10, y: 10 }, size: { width: 80, height: 40 }, data: null });
      tx.nodes.add({ id: b, type: 'task', position: { x: 20, y: 20 }, size: { width: 80, height: 40 }, data: null });
      tx.edges.add({
        id: e,
        type: 'flow',
        source: { nodeId: a, portId: 'out' },
        target: { nodeId: b, portId: 'in' },
        data: null,
      });
    });

    // When portAware: true and config disallows ports, resolveCapabilities rejects before compute runs.
    await expect(
      commands.execute(command, { mode: 'full', fixedNodeIds: [], config: { allowPorts: false }, portAware: true }),
    ).rejects.toMatchObject({
      code: 'UNSUPPORTED_FEATURE',
      details: { feature: 'ports', providerId: 'port-aware-test' },
    });
    expect(computeCalls).toBe(0);

    // When portAware is omitted, node-topology layout runs even when allowPorts is false.
    await commands.execute(command, { mode: 'full', fixedNodeIds: [], config: { allowPorts: false } });
    expect(computeCalls).toBe(1);
    expect(observedInputs[0]!.nodes.every((n) => n.ports === undefined)).toBeTrue();
    expect(observedInputs[0]!.edges[0]).toEqual({ id: e, sourceNodeId: a, targetNodeId: b });

    // When portAware: true and allowPorts: true, resolved PortService sides/orders are projected!
    await commands.execute(command, { mode: 'full', fixedNodeIds: [], config: { allowPorts: true }, portAware: true });
    expect(computeCalls).toBe(2);
    expect(observedInputs[1]!.nodes[0]!.ports).toEqual([{ id: 'out', side: 'right', order: 0 }]);
    expect(observedInputs[1]!.nodes[1]!.ports).toEqual([{ id: 'in', side: 'top', order: 0, offset: 0.5 }]);
    expect(observedInputs[1]!.edges[0]).toEqual({
      id: e,
      sourceNodeId: a,
      targetNodeId: b,
      sourcePortId: 'out',
      targetPortId: 'in',
    });
  } finally {
    await host.dispose();
  }
});

test('plugin-layout rejects invalid concurrency, conflicting port bridges, and non-boolean portAware', async () => {
  const engine = defineLayoutEngine<Record<string, never>>({
    id: 'validation',
    capabilities: { incremental: false, fixedNodes: false, selfLoops: false },
    compute: (input) => ({ sourceRevision: input.revision, positions: [] }),
  });
  const command = defineCommand<LayoutCommandInput<Record<string, never>>, LayoutCommandResult>('layout.invalid-opts');

  try {
    createLayoutPlugin({ engine, command, concurrency: 'queue' as never });
    throw new Error('Expected invalid concurrency error.');
  } catch (error) {
    expect((error as LayoutError).code).toBe('INVALID_REQUEST');
    expect((error as LayoutError).details).toEqual({ issue: 'INVALID_CONCURRENCY', concurrency: 'queue' });
  }
  try {
    createLayoutPlugin({ engine, command, concurrency: null as never });
    throw new Error('Expected null concurrency error.');
  } catch (error) {
    expect((error as LayoutError).code).toBe('INVALID_REQUEST');
    expect((error as LayoutError).details).toEqual({ issue: 'INVALID_CONCURRENCY', receivedType: 'null' });
  }
  try {
    createLayoutPlugin({
      engine,
      command,
      getNodePorts: () => [],
      getPortService: () => undefined,
    });
    throw new Error('Expected conflict error.');
  } catch (error) {
    expect((error as LayoutError).code).toBe('INVALID_REQUEST');
    expect((error as LayoutError).details).toEqual({ issue: 'CONFLICTING_PORT_OPTIONS' });
  }

  const { host, commands } = await setupRuntime({ engine, command });
  try {
    await expect(
      commands.execute(command, { mode: 'full', fixedNodeIds: [], config: {}, portAware: 'yes' as never }),
    ).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
      details: { issue: 'INVALID_PORT_AWARE', receivedType: 'string' },
    });
  } finally {
    await host.dispose();
  }
});

test('plugin-layout getNodePorts forwards (nodeId, view) on real nodes and projects ports onto LayoutInput', async () => {
  const a = nodeId('a');
  const b = nodeId('b');
  const e = edgeId('e');
  const observedInputs: LayoutInput[] = [];
  const receivedCalls: Array<{ readonly nodeId: string; readonly revision: number }> = [];
  const command = defineCommand<LayoutCommandInput<Record<string, never>>, LayoutCommandResult>(
    'layout.get-node-ports',
  );
  const engine = defineLayoutEngine<Record<string, never>>({
    id: 'get-node-ports-engine',
    capabilities: { incremental: false, fixedNodes: false, selfLoops: true, ports: true },
    compute(input) {
      observedInputs.push(input);
      return {
        sourceRevision: input.revision,
        positions: input.nodes.map((n, i) => ({ id: n.id, position: { x: i * 120, y: 0 } })),
      };
    },
  });

  const { host, kernel, commands } = await setupRuntime({
    engine,
    command,
    getNodePorts(targetNodeId, view) {
      receivedCalls.push({ nodeId: targetNodeId, revision: view.snapshot.revision });
      if (targetNodeId === a) return [{ id: 'out', side: 'right', order: 0 }];
      if (targetNodeId === b) return [{ id: 'in', side: 'left', order: 0, offset: 0.25 }];
      return undefined;
    },
  });
  try {
    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
      tx.nodes.add({ id: b, type: 'task', position: { x: 10, y: 10 }, size: { width: 80, height: 40 }, data: null });
      tx.edges.add({
        id: e,
        type: 'flow',
        source: { nodeId: a, portId: 'out' },
        target: { nodeId: b, portId: 'in' },
        data: null,
      });
    });
    const rev = kernel.read().snapshot.revision;
    await commands.execute(command, { mode: 'full', fixedNodeIds: [], config: {}, portAware: true });
    expect(receivedCalls).toEqual([
      { nodeId: a, revision: rev },
      { nodeId: b, revision: rev },
    ]);
    expect(observedInputs[0]!.nodes[0]!.ports).toEqual([{ id: 'out', side: 'right', order: 0 }]);
    expect(observedInputs[0]!.nodes[1]!.ports).toEqual([{ id: 'in', side: 'left', order: 0, offset: 0.25 }]);
    expect(observedInputs[0]!.edges[0]).toEqual({
      id: e,
      sourceNodeId: a,
      targetNodeId: b,
      sourcePortId: 'out',
      targetPortId: 'in',
    });
  } finally {
    await host.dispose();
  }
});

test('cancel-previous aborts superseded run during validateLayoutProposal and on plugin disposal', async () => {
  const a = nodeId('a');
  const command = defineCommand<LayoutCommandInput<Record<string, never>>, LayoutCommandResult>('layout.cancel-races');

  // 1. Re-entrant Request 2 triggered during Request 1 proposal validation aborts Request 1 before commit.
  let runNumber = 0;
  let triggerSecondRequest: (() => Promise<LayoutCommandResult>) | undefined;
  let secondRequestPromise: Promise<LayoutCommandResult> | undefined;
  const directEngine = {
    id: 'reentrant-direct',
    capabilities: { incremental: false, fixedNodes: false, selfLoops: true },
    async compute(input: LayoutInput): Promise<LayoutProposal> {
      runNumber += 1;
      if (runNumber === 1) {
        return {
          sourceRevision: input.revision,
          get positions() {
            secondRequestPromise = triggerSecondRequest!();
            return [{ id: a, position: { x: 999, y: 999 } }];
          },
        };
      }
      return {
        sourceRevision: input.revision,
        positions: [{ id: a, position: { x: 42, y: 24 } }],
      };
    },
  };

  const { host, kernel, commands } = await setupRuntime({
    engine: directEngine,
    command,
    concurrency: 'cancel-previous',
  });
  try {
    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
    });
    triggerSecondRequest = () => commands.execute(command, { mode: 'full', fixedNodeIds: [], config: {} });
    await expect(commands.execute(command, { mode: 'full', fixedNodeIds: [], config: {} })).rejects.toMatchObject({
      name: 'AbortError',
    });
    const secondCommit = await secondRequestPromise!;
    expect(secondCommit).not.toBeNull();
    expect(kernel.read().query.getNode(a)!.position).toEqual({ x: 42, y: 24 });
  } finally {
    await host.dispose();
  }

  // 2. Disposing the layout plugin installation aborts an in-flight cancel-previous computation cleanly.
  const enteredCompute = Promise.withResolvers<void>();
  let abortedOnDispose = false;
  const hangingEngine = defineLayoutEngine<Record<string, never>>({
    id: 'dispose-abort-engine',
    capabilities: { incremental: false, fixedNodes: false, selfLoops: true },
    compute(_input, _config, context) {
      enteredCompute.resolve();
      return new Promise((_resolve, reject) => {
        context.signal.addEventListener(
          'abort',
          () => {
            abortedOnDispose = true;
            reject(context.signal.reason);
          },
          { once: true },
        );
      });
    },
  });
  const runtime2 = await setupRuntime({
    engine: hangingEngine,
    command,
    concurrency: 'cancel-previous',
  });
  try {
    runtime2.kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 5, y: 5 }, size: { width: 80, height: 40 }, data: null });
    });
    const inFlight = runtime2.commands.execute(command, { mode: 'full', fixedNodeIds: [], config: {} });
    await enteredCompute.promise;
    await runtime2.layoutInstallation.dispose();
    await expect(inFlight).rejects.toMatchObject({ name: 'AbortError' });
    expect(abortedOnDispose).toBeTrue();
    expect(runtime2.kernel.read().query.getNode(a)!.position).toEqual({ x: 5, y: 5 });
  } finally {
    await runtime2.host.dispose();
  }
});

test('commits size-only and waypoint-only layout changes with single-step Undo/Redo and net-zero repeat', async () => {
  const group = nodeId('group');
  const child = nodeId('child');
  const edgeGC = edgeId('edge-gc');
  const command = defineCommand<LayoutCommandInput<{ phase: 'size' | 'waypoints' }>, LayoutCommandResult>(
    'layout.partial-deltas',
  );
  const engine = defineLayoutEngine<{ phase: 'size' | 'waypoints' }>({
    id: 'partial-delta-engine',
    capabilities: { incremental: false, fixedNodes: false, selfLoops: true, nested: true, edgeRouting: true },
    compute(input, config) {
      // Always keep node positions identical to input.
      const positions = input.nodes.map((node) => ({ id: node.id, position: node.position }));
      if (config.phase === 'size') {
        return {
          sourceRevision: input.revision,
          positions,
          sizes: [{ id: group, size: { width: 320, height: 180 } }],
        };
      }
      return {
        sourceRevision: input.revision,
        positions,
        edgeWaypoints: [{ id: edgeGC, waypoints: [{ x: 150, y: 90 }] }],
      };
    },
  });

  const { host, kernel, commands } = await setupRuntime({ engine, command });
  try {
    kernel.transact((tx) => {
      tx.nodes.add({
        id: group,
        type: 'group',
        position: { x: 0, y: 0 },
        size: { width: 120, height: 80 },
        data: null,
      });
      tx.nodes.add({
        id: child,
        type: 'task',
        position: { x: 10, y: 10 },
        size: { width: 60, height: 40 },
        parentId: group,
        data: null,
      });
      tx.edges.add({ id: edgeGC, type: 'flow', source: { nodeId: group }, target: { nodeId: child }, data: null });
    });

    // 1. Size-only change commits, repeats as null, and replays cleanly in reverse/forward.
    const sizeCommit = await commands.execute(command, { mode: 'full', fixedNodeIds: [], config: { phase: 'size' } });
    expect(sizeCommit).not.toBeNull();
    expect(kernel.read().query.getNode(group)!.size).toEqual({ width: 320, height: 180 });
    expect(await commands.execute(command, { mode: 'full', fixedNodeIds: [], config: { phase: 'size' } })).toBeNull();

    kernel.transact((tx) => tx.applyChangeSet(sizeCommit!.changeSet, 'reverse'));
    expect(kernel.read().query.getNode(group)!.size).toEqual({ width: 120, height: 80 });
    kernel.transact((tx) => tx.applyChangeSet(sizeCommit!.changeSet, 'forward'));
    expect(kernel.read().query.getNode(group)!.size).toEqual({ width: 320, height: 180 });

    // 2. Waypoint-only change commits, repeats as null, and replays cleanly in reverse/forward.
    const wpCommit = await commands.execute(command, {
      mode: 'full',
      fixedNodeIds: [],
      config: { phase: 'waypoints' },
    });
    expect(wpCommit).not.toBeNull();
    expect(kernel.read().query.getEdge(edgeGC)!.waypoints).toEqual([{ x: 150, y: 90 }]);
    expect(
      await commands.execute(command, { mode: 'full', fixedNodeIds: [], config: { phase: 'waypoints' } }),
    ).toBeNull();

    kernel.transact((tx) => tx.applyChangeSet(wpCommit!.changeSet, 'reverse'));
    expect(kernel.read().query.getEdge(edgeGC)!.waypoints).toBeUndefined();
    kernel.transact((tx) => tx.applyChangeSet(wpCommit!.changeSet, 'forward'));
    expect(kernel.read().query.getEdge(edgeGC)!.waypoints).toEqual([{ x: 150, y: 90 }]);
  } finally {
    await host.dispose();
  }
});

test('plugin-layout reads engine.resolveCapabilities, config getters (even frozen), and port snapshot fields once', async () => {
  const a = nodeId('a');
  let resolveCapabilitiesReads = 0;
  let configFlagReads = 0;
  let portRoleReads = 0;
  let portOrderReads = 0;
  let portOffsetReads = 0;

  const command = defineCommand<LayoutCommandInput<{ readonly allowPorts: boolean }>, LayoutCommandResult>(
    'layout.single-reads',
  );
  const rawEngine = {
    id: 'single-read-engine',
    capabilities: { incremental: false, fixedNodes: false, selfLoops: true, ports: true },
    get resolveCapabilities() {
      resolveCapabilitiesReads += 1;
      return (config: { readonly allowPorts: boolean }) => ({
        incremental: false,
        fixedNodes: false,
        selfLoops: true,
        ports: config.allowPorts,
      });
    },
    async compute(input: LayoutInput, config: { readonly allowPorts: boolean }): Promise<LayoutProposal> {
      expect(config.allowPorts).toBeTrue();
      return {
        sourceRevision: input.revision,
        positions: input.nodes.map((node) => ({
          id: node.id,
          position: { x: node.position.x + 10, y: node.position.y },
        })),
      };
    },
  };

  const portService: LayoutPortServiceLike = {
    snapshot() {
      return {
        nodes: [
          {
            nodeId: a,
            ports: [
              {
                id: 'p1',
                get role() {
                  portRoleReads += 1;
                  return 'source' as const;
                },
                get order() {
                  portOrderReads += 1;
                  return 0;
                },
                get offset() {
                  portOffsetReads += 1;
                  return 0.5;
                },
              },
            ],
          },
        ],
      };
    },
  };

  const { host, kernel, commands } = await setupRuntime({
    engine: rawEngine,
    command,
    getPortService: () => portService,
  });
  try {
    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
    });
    const frozenConfig = Object.freeze(
      Object.defineProperty({} as { readonly allowPorts: boolean }, 'allowPorts', {
        enumerable: true,
        get() {
          configFlagReads += 1;
          return true;
        },
      }),
    );
    await commands.execute(command, { mode: 'full', fixedNodeIds: [], config: frozenConfig, portAware: true });
    await commands.execute(command, { mode: 'full', fixedNodeIds: [], config: { allowPorts: true }, portAware: false });
    expect(resolveCapabilitiesReads).toBe(1);
    expect(configFlagReads).toBe(1);
    expect(portRoleReads).toBe(1);
    expect(portOrderReads).toBe(1);
    expect(portOffsetReads).toBe(1);
  } finally {
    await host.dispose();
  }
});

test('cancel-previous handles re-entrant requests, re-entrant disposal, and abort of newer signal during previous abort listener', async () => {
  const a = nodeId('a');
  const command = defineCommand<LayoutCommandInput<{ x: number }>, LayoutCommandResult>('layout.reentrant-cancel');

  // 1. Request 1 abort listener synchronously launches Request 3: Request 2 must abort without calling compute, and Request 3 commits.
  {
    const req1Started = Promise.withResolvers<void>();
    const computeXs: number[] = [];
    let launchReq3: (() => Promise<LayoutCommandResult>) | undefined;
    let req3Promise: Promise<LayoutCommandResult> | undefined;

    const engine = defineLayoutEngine<{ x: number }>({
      id: 'reentrant-req3',
      capabilities: { incremental: false, fixedNodes: false, selfLoops: true },
      compute(input, config, context) {
        computeXs.push(config.x);
        if (config.x === 100) {
          req1Started.resolve();
          return new Promise((_resolve, reject) => {
            context.signal.addEventListener(
              'abort',
              () => {
                req3Promise = launchReq3!();
                reject(context.signal.reason);
              },
              { once: true },
            );
          });
        }
        return Promise.resolve({
          sourceRevision: input.revision,
          positions: [{ id: a, position: { x: config.x, y: 0 } }],
        });
      },
    });

    const { host, kernel, commands } = await setupRuntime({ engine, command, concurrency: 'cancel-previous' });
    try {
      kernel.transact((tx) => {
        tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
      });
      launchReq3 = () => commands.execute(command, { mode: 'full', fixedNodeIds: [], config: { x: 300 } });
      const req1 = commands.execute(command, { mode: 'full', fixedNodeIds: [], config: { x: 100 } }).catch((e) => e);
      await req1Started.promise;

      const req2 = commands.execute(command, { mode: 'full', fixedNodeIds: [], config: { x: 200 } }).catch((e) => e);
      expect(((await req1) as Error).name).toBe('AbortError');
      expect(((await req2) as Error).name).toBe('AbortError');
      const req3Commit = await req3Promise!;
      expect(req3Commit).not.toBeNull();
      expect(computeXs).toEqual([100, 300]);
      expect(kernel.read().query.getNode(a)!.position).toEqual({ x: 300, y: 0 });
    } finally {
      await host.dispose();
    }
  }

  // 2. Request 1 abort listener synchronously disposes the layout plugin: Request 2 aborts without invoking compute or committing.
  {
    const req1Started = Promise.withResolvers<void>();
    let computeCalls = 0;
    let disposeLayout: (() => Promise<void>) | undefined;
    let disposePromise: Promise<void> | undefined;

    const engine = defineLayoutEngine<{ x: number }>({
      id: 'reentrant-dispose',
      capabilities: { incremental: false, fixedNodes: false, selfLoops: true },
      compute(input, config, context) {
        computeCalls += 1;
        if (config.x === 100) {
          req1Started.resolve();
          return new Promise((_resolve, reject) => {
            context.signal.addEventListener(
              'abort',
              () => {
                disposePromise = disposeLayout!();
                reject(context.signal.reason);
              },
              { once: true },
            );
          });
        }
        return Promise.resolve({
          sourceRevision: input.revision,
          positions: [{ id: a, position: { x: config.x, y: 0 } }],
        });
      },
    });

    const { host, kernel, commands, layoutInstallation } = await setupRuntime({
      engine,
      command,
      concurrency: 'cancel-previous',
    });
    try {
      kernel.transact((tx) => {
        tx.nodes.add({ id: a, type: 'task', position: { x: 10, y: 10 }, size: { width: 80, height: 40 }, data: null });
      });
      disposeLayout = () => layoutInstallation.dispose();
      const req1 = commands.execute(command, { mode: 'full', fixedNodeIds: [], config: { x: 100 } }).catch((e) => e);
      await req1Started.promise;

      const req2 = commands.execute(command, { mode: 'full', fixedNodeIds: [], config: { x: 200 } }).catch((e) => e);
      expect(((await req1) as Error).name).toBe('AbortError');
      expect(((await req2) as Error).name).toBe('AbortError');
      await disposePromise;
      expect(computeCalls).toBe(1);
      expect(kernel.read().query.getNode(a)!.position).toEqual({ x: 10, y: 10 });
    } finally {
      await host.dispose();
    }
  }

  // 3. Request 1 abort listener synchronously aborts Request 2's execution.signal: Request 2 rejects with its own reason without invoking compute.
  {
    const req1Started = Promise.withResolvers<void>();
    let computeCalls = 0;
    const req2Controller = new AbortController();
    const req2AbortReason = new Error('request 2 aborted by req1 listener');

    const engine = defineLayoutEngine<{ x: number }>({
      id: 'reentrant-abort-req2',
      capabilities: { incremental: false, fixedNodes: false, selfLoops: true },
      compute(input, config, context) {
        computeCalls += 1;
        if (config.x === 100) {
          req1Started.resolve();
          return new Promise((_resolve, reject) => {
            context.signal.addEventListener(
              'abort',
              () => {
                req2Controller.abort(req2AbortReason);
                reject(context.signal.reason);
              },
              { once: true },
            );
          });
        }
        return Promise.resolve({
          sourceRevision: input.revision,
          positions: [{ id: a, position: { x: config.x, y: 0 } }],
        });
      },
    });

    const { host, kernel, commands } = await setupRuntime({ engine, command, concurrency: 'cancel-previous' });
    try {
      kernel.transact((tx) => {
        tx.nodes.add({ id: a, type: 'task', position: { x: 5, y: 5 }, size: { width: 80, height: 40 }, data: null });
      });
      const req1 = commands.execute(command, { mode: 'full', fixedNodeIds: [], config: { x: 100 } }).catch((e) => e);
      await req1Started.promise;

      const req2 = commands
        .execute(command, { mode: 'full', fixedNodeIds: [], config: { x: 200 } }, { signal: req2Controller.signal })
        .catch((e) => e);
      expect(((await req1) as Error).name).toBe('AbortError');
      expect(await req2).toBe(req2AbortReason);
      expect(computeCalls).toBe(1);
    } finally {
      await host.dispose();
    }
  }
});

test('plugin-layout defers getPortService and PortSnapshot until request and node validation succeed', async () => {
  const a = nodeId('a');
  let portServiceCalls = 0;
  let snapshotCalls = 0;
  const command = defineCommand<LayoutCommandInput<Record<string, never>>, LayoutCommandResult>('layout.lazy-ports');
  const engine = defineLayoutEngine<Record<string, never>>({
    id: 'lazy-ports-engine',
    capabilities: { incremental: false, fixedNodes: true, selfLoops: true, subset: true, ports: true },
    compute(input) {
      return {
        sourceRevision: input.revision,
        positions: input.nodes.map((node) => ({ id: node.id, position: node.position })),
      };
    },
  });

  const { host, kernel, commands } = await setupRuntime({
    engine,
    command,
    getPortService() {
      portServiceCalls += 1;
      return {
        snapshot() {
          snapshotCalls += 1;
          return { nodes: [] };
        },
      };
    },
  });
  try {
    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
    });

    await expect(
      commands.execute(command, {
        mode: 'full',
        fixedNodeIds: [nodeId('missing')],
        portAware: true,
        config: {},
      }),
    ).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
      details: { issue: 'UNKNOWN_FIXED_NODE', nodeId: nodeId('missing') },
    });

    await expect(
      commands.execute(command, {
        mode: 'full',
        fixedNodeIds: [],
        nodeIds: [],
        portAware: true,
        config: {},
      }),
    ).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
      details: { issue: 'EMPTY_SUBSET' },
    });

    expect(portServiceCalls).toBe(0);
    expect(snapshotCalls).toBe(0);

    // Valid portAware execution invokes getPortService and snapshot exactly once.
    await expect(
      commands.execute(command, { mode: 'full', fixedNodeIds: [], portAware: true, config: {} }),
    ).resolves.toBeNull();
    expect(portServiceCalls).toBe(1);
    expect(snapshotCalls).toBe(1);
  } finally {
    await host.dispose();
  }
});

for (const concurrency of ['first-commit-wins', 'cancel-previous'] as const) {
  test(`plugin-layout disposal awaits in-flight async layout before releasing command (${concurrency})`, async () => {
    const a = nodeId('a');
    const command = defineCommand<LayoutCommandInput<Record<string, never>>, LayoutCommandResult>(
      `layout.dispose-drain.${concurrency}`,
    );
    const computeStarted = Promise.withResolvers<void>();
    const releaseCompute = Promise.withResolvers<void>();
    let observedSignal: AbortSignal | undefined;
    let firstComputeCalls = 0;
    let reentrantExecute: Promise<unknown> | undefined;

    const slowEngine = defineLayoutEngine<Record<string, never>>({
      id: `slow-drain-${concurrency}`,
      capabilities: { incremental: false, fixedNodes: false, selfLoops: true },
      async compute(input, _config, context) {
        firstComputeCalls += 1;
        observedSignal = context.signal;
        context.signal.addEventListener(
          'abort',
          () => {
            reentrantExecute = commands
              .execute(command, { mode: 'full', fixedNodeIds: [], config: {} })
              .catch((error) => error);
          },
          { once: true },
        );
        computeStarted.resolve();
        await releaseCompute.promise;
        context.signal.throwIfAborted();
        return {
          sourceRevision: input.revision,
          positions: input.nodes.map((node) => ({ id: node.id, position: node.position })),
        };
      },
    });
    const replacementEngine = defineLayoutEngine<Record<string, never>>({
      id: `replacement-drain-${concurrency}`,
      capabilities: { incremental: false, fixedNodes: false, selfLoops: true },
      compute(input) {
        return {
          sourceRevision: input.revision,
          positions: input.nodes.map((node) => ({ id: node.id, position: { x: 42, y: 24 } })),
        };
      },
    });

    const { host, kernel, commands, layoutInstallation } = await setupRuntime({
      engine: slowEngine,
      command,
      concurrency,
    });
    try {
      kernel.transact((tx) => {
        tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
      });

      const execution = commands
        .execute(command, { mode: 'full', fixedNodeIds: [], config: {} })
        .catch((error) => error);
      await computeStarted.promise;

      let disposeSettled = false;
      const disposal = layoutInstallation.dispose().then(() => {
        disposeSettled = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(observedSignal?.aborted).toBeTrue();
      expect(disposeSettled).toBeFalse();
      expect(reentrantExecute).toBeDefined();
      expect(await reentrantExecute).toMatchObject({
        domain: 'plugin.command',
        code: 'COMMAND_NOT_FOUND',
      });

      releaseCompute.resolve();
      await disposal;
      expect(disposeSettled).toBeTrue();
      expect(firstComputeCalls).toBe(1);

      const replacement = host.install(createLayoutPlugin({ engine: replacementEngine, command, concurrency }));
      await replacement.whenActive();
      const executionResult = await execution;
      expect((executionResult as Error).name).toBe('AbortError');

      const commit = await commands.execute(command, { mode: 'full', fixedNodeIds: [], config: {} });
      expect(commit).not.toBeNull();
      expect(kernel.read().query.getNode(a)?.position).toEqual({ x: 42, y: 24 });
    } finally {
      releaseCompute.resolve();
      await host.dispose();
    }
  });
}
