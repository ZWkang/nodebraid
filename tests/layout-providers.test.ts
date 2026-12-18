import { expect, test } from 'bun:test';

import {
  commandPlugin,
  commandService,
  createLayoutPlugin,
  createPluginHost,
  createPortContributionPlugin,
  defineCommand,
  defineLayoutEngine,
  definePlugin,
  edgeId,
  historyPlugin,
  kernelPlugin,
  kernelService,
  nodeId,
  portPlugin,
  portService,
  redoCommand,
  sessionPlugin,
  sessionService,
  undoCommand,
  type CanvasCommit,
  type CommandService,
  type KernelService,
  type LayoutCommandInput,
  type LayoutCommandResult,
  type LayoutEngine,
  type NodeId,
  type PortService,
  type SessionService,
} from '@nodebraid/core';
import { dagreLayoutEngine, type DagreLayoutConfig } from '@nodebraid/layout-dagre';
import { createElkLayoutEngine, elkLayoutEngine, type ElkLayoutConfig } from '@nodebraid/layout-elk';

test('Dagre lays out Port topology with one undoable commit and a no-op repeat', () =>
  assertPortLayoutHistory(dagreLayoutEngine, { direction: 'LR' }));

test('ELK lays out Port topology with one undoable commit and a no-op repeat', () =>
  assertPortLayoutHistory(elkLayoutEngine, { algorithm: 'layered', direction: 'RIGHT', randomSeed: 1 }));

test('accepted getter-backed Layout values survive Runtime revalidation and History replay', async () => {
  const reads: number[][] = [];
  const engine = defineLayoutEngine({
    id: 'accepted-values',
    capabilities: { incremental: false, fixedNodes: false, selfLoops: false },
    compute(input) {
      const currentReads = input.nodes.map(() => 0);
      reads.push(currentReads);
      return {
        sourceRevision: input.revision,
        positions: input.nodes.map((node, index) => ({
          id: node.id,
          position: {
            get x() {
              return ++currentReads[index]! === 1 ? index * 120 : NaN;
            },
            y: 0,
          },
        })),
      };
    },
  });
  await assertPortLayoutHistory(engine, {});
  expect(reads).toEqual([
    [1, 1, 1],
    [1, 1, 1],
  ]);
});

async function assertPortLayoutHistory<Config>(engine: LayoutEngine<Config>, config: Config) {
  const command = defineCommand<LayoutCommandInput<Config>, LayoutCommandResult>(`layout.${engine.id}`);
  let kernel: KernelService | undefined;
  let commands: CommandService | undefined;
  let session: SessionService | undefined;
  const consumer = definePlugin({
    requires: { kernel: kernelService, commands: commandService, session: sessionService },
    setup(context) {
      kernel = context.services.kernel;
      commands = context.services.commands;
      session = context.services.session;
    },
  });
  const host = createPluginHost();
  try {
    await Promise.all(
      [
        host.install(kernelPlugin),
        host.install(commandPlugin),
        host.install(sessionPlugin),
        host.install(historyPlugin),
        host.install(createLayoutPlugin({ engine, command })),
        host.install(consumer),
      ].map((installation) => installation.whenActive()),
    );
    if (!kernel || !commands || !session) throw new Error('Expected Runtime Services to activate.');
    const left = nodeId('left');
    const middle = nodeId('middle');
    const right = nodeId('right');
    const data = new Map([['business', { value: 7 }]]);
    kernel.transact((transaction) => {
      for (const [id, position] of [
        [left, { x: 300, y: 400 }],
        [middle, { x: 10, y: 500 }],
        [right, { x: 100, y: 20 }],
      ] as const) {
        transaction.nodes.add({ id, type: 'task', position, size: { width: 80, height: 40 }, data });
      }
      for (const [id, source, target] of [
        ['both', { nodeId: left, portId: 'out' }, { nodeId: middle, portId: 'in' }],
        ['plain', { nodeId: left }, { nodeId: middle }],
        ['source', { nodeId: middle, portId: 'out' }, { nodeId: right }],
        ['target', { nodeId: middle }, { nodeId: right, portId: 'in' }],
      ] as const) {
        transaction.edges.add({ id: edgeId(id), type: 'flow', source, target, data });
      }
    });
    session.setSelection({ nodeIds: [middle], edgeIds: [edgeId('both')] });
    session.setViewport({ x: 36, y: -20, zoom: 1.5 });
    const before = kernel.read();
    const beforeSession = session.getSnapshot();
    const commits: CanvasCommit[] = [];
    const unsubscribe = kernel.observeCommits((commit) => commits.push(commit));
    const request: LayoutCommandInput<Config> = { mode: 'full', fixedNodeIds: [], config };
    const commit = await commands.execute(command, request);
    if (!commit) throw new Error('Expected Layout to move the initial Nodes.');
    const after = kernel.read();
    expect(commits).toEqual([commit]);
    expect(commit.changeSet).toMatchObject({ origin: 'layout', commandId: `layout.${engine.id}`, revision: 2 });
    expect(commit.changeSet.changes.every((change) => change.entity === 'node')).toBe(true);
    expect(after.snapshot.nodes).not.toEqual(before.snapshot.nodes);
    for (const node of before.snapshot.nodes) {
      const moved = after.query.getNode(node.id);
      expect({ ...moved, position: node.position }).toEqual(node);
      expect(moved?.data).toBe(data);
    }
    for (const edge of before.snapshot.edges) expect(after.query.getEdge(edge.id)).toBe(edge);
    expect(session.getSnapshot()).toBe(beforeSession);

    expect(await commands.execute(command, request)).toBeNull();
    expect(kernel.read()).toBe(after);
    expect(commits).toEqual([commit]);

    await commands.execute(undoCommand, undefined);
    expect(kernel.read().snapshot.nodes).toEqual(before.snapshot.nodes);
    for (const edge of before.snapshot.edges) expect(kernel.read().query.getEdge(edge.id)).toBe(edge);
    expect(session.getSnapshot()).toBe(beforeSession);
    await commands.execute(redoCommand, undefined);
    expect(kernel.read().snapshot.nodes).toEqual(after.snapshot.nodes);
    for (const edge of before.snapshot.edges) expect(kernel.read().query.getEdge(edge.id)).toBe(edge);
    expect(session.getSnapshot()).toBe(beforeSession);
    unsubscribe();
  } finally {
    await host.dispose();
  }
}

test('Dagre and ELK compose with Provider-specific typed Runtime Commands', async () => {
  const dagre = await runProvider(dagreLayoutEngine, { direction: 'LR', rankSpacing: 50 } satisfies DagreLayoutConfig);
  const elk = await runProvider(
    elkLayoutEngine,
    { algorithm: 'stress', padding: 0, randomSeed: 1 } satisfies ElkLayoutConfig,
    true,
  );

  expect({ dagre, elk }).toEqual({
    dagre: {
      commandId: 'layout.dagre',
      revision: 2,
      fixedPositions: [],
    },
    elk: {
      commandId: 'layout.elk',
      revision: 2,
      fixedPositions: [
        { id: nodeId('left'), position: { x: 100, y: 100 } },
        { id: nodeId('right'), position: { x: 400, y: 100 } },
      ],
    },
  });
});

async function runProvider<Config>(engine: LayoutEngine<Config>, config: Config, useFixedNodes = false) {
  const leftId = nodeId('left');
  const middleId = nodeId('middle');
  const rightId = nodeId('right');
  const command = defineCommand<LayoutCommandInput<Config>, LayoutCommandResult>(`layout.${engine.id}`);
  const layoutPlugin = createLayoutPlugin({ engine, command });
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
  const installations = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    host.install(layoutPlugin),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!kernel || !commands) throw new Error('Expected Runtime Services to activate.');
  kernel.transact((transaction) => {
    for (const [id, position] of [
      [leftId, { x: 100, y: 100 }],
      [middleId, { x: 250, y: 260 }],
      [rightId, { x: 400, y: 100 }],
    ] as const) {
      transaction.nodes.add({
        id,
        type: 'task',
        position,
        size: { width: 80, height: 40 },
        data: null,
      });
    }
  });
  const fixedNodeIds: readonly NodeId[] = useFixedNodes ? [leftId, rightId] : [];
  const request: LayoutCommandInput<Config> = { mode: 'full', fixedNodeIds, config };
  const commit = await commands.execute(command, request);
  const fixedPositions = fixedNodeIds.map((id) => ({ id, position: kernel!.read().query.getNode(id)?.position }));
  const result = {
    commandId: commit?.changeSet.commandId,
    revision: kernel.read().snapshot.revision,
    fixedPositions,
  };
  await host.dispose();
  return result;
}

test('ELK nested compound graph layout commits container sizes, positions, and waypoints atomically with single-step Undo/Redo', async () => {
  const command = defineCommand<LayoutCommandInput<ElkLayoutConfig>, LayoutCommandResult>('layout.elk.nested');
  let kernel: KernelService | undefined;
  let commands: CommandService | undefined;
  let ports: PortService | undefined;
  const host = createPluginHost();
  try {
    await Promise.all(
      [
        host.install(kernelPlugin),
        host.install(commandPlugin),
        host.install(historyPlugin),
        host.install(portPlugin),
        host.install(
          createPortContributionPlugin({
            id: 'test.elk.ports',
            definePorts(node) {
              if (node.type === 'branch') {
                return [
                  { id: 'out-top', role: 'source', side: 'right', order: 0 },
                  { id: 'out-bottom', role: 'source', side: 'right', order: 1 },
                ];
              }
              if (node.type === 'task') {
                return [
                  { id: 'in', role: 'target', side: 'left', order: 0 },
                  { id: 'out', role: 'source', side: 'right', order: 0 },
                ];
              }
              return [];
            },
          }),
        ),
        host.install(
          createLayoutPlugin({
            engine: elkLayoutEngine,
            command,
            getPortService: () => ports,
          }),
        ),
        host.install(
          definePlugin({
            requires: { kernel: kernelService, commands: commandService, ports: portService },
            setup(context) {
              kernel = context.services.kernel;
              commands = context.services.commands;
              ports = context.services.ports;
            },
          }),
        ),
      ].map((inst) => inst.whenActive()),
    );
    if (!kernel || !commands) throw new Error('Expected runtime services.');

    const outer = nodeId('outer');
    const inner = nodeId('inner');
    const branch = nodeId('branch');
    const stepTop = nodeId('step-top');
    const stepBottom = nodeId('step-bottom');
    const sink = nodeId('sink');
    const eTop = edgeId('e-top');
    const eBottom = edgeId('e-bottom');
    const eExit = edgeId('e-exit');

    kernel.transact((tx) => {
      tx.nodes.add({
        id: outer,
        type: 'group',
        position: { x: 0, y: 0 },
        size: { width: 100, height: 100 },
        data: null,
      });
      tx.nodes.add({
        id: inner,
        type: 'group',
        position: { x: 5, y: 5 },
        size: { width: 80, height: 60 },
        parentId: outer,
        data: null,
      });
      tx.nodes.add({
        id: branch,
        type: 'branch',
        position: { x: 10, y: 10 },
        size: { width: 80, height: 60 },
        parentId: inner,
        data: null,
      });
      tx.nodes.add({
        id: stepTop,
        type: 'task',
        position: { x: 10, y: 10 },
        size: { width: 80, height: 40 },
        parentId: outer,
        data: null,
      });
      tx.nodes.add({
        id: stepBottom,
        type: 'task',
        position: { x: 10, y: 10 },
        size: { width: 80, height: 40 },
        parentId: outer,
        data: null,
      });
      tx.nodes.add({ id: sink, type: 'task', position: { x: 10, y: 10 }, size: { width: 80, height: 40 }, data: null });
      tx.edges.add({
        id: eTop,
        type: 'flow',
        source: { nodeId: branch, portId: 'out-top' },
        target: { nodeId: stepTop, portId: 'in' },
        data: null,
      });
      tx.edges.add({
        id: eBottom,
        type: 'flow',
        source: { nodeId: branch, portId: 'out-bottom' },
        target: { nodeId: stepBottom, portId: 'in' },
        data: null,
      });
      tx.edges.add({
        id: eExit,
        type: 'flow',
        source: { nodeId: stepTop, portId: 'out' },
        target: { nodeId: sink, portId: 'in' },
        data: null,
      });
    });

    const before = kernel.read();
    const commits: CanvasCommit[] = [];
    kernel.observeCommits((c) => commits.push(c));

    const commit = await commands.execute(command, {
      mode: 'full',
      fixedNodeIds: [],
      portAware: true,
      config: {
        algorithm: 'layered',
        direction: 'RIGHT',
        edgeRouting: 'ORTHOGONAL',
        containerPadding: 20,
        emitWaypoints: true,
      },
    });
    expect(commit).not.toBeNull();
    expect(commits.length).toBe(1);

    const after = kernel.read();
    const outerNode = after.query.getNode(outer)!;
    const innerNode = after.query.getNode(inner)!;
    const branchNode = after.query.getNode(branch)!;
    const topNode = after.query.getNode(stepTop)!;
    const bottomNode = after.query.getNode(stepBottom)!;

    // Containment verified across 3 levels (outer -> inner -> branch).
    expect(branchNode.position.x).toBeGreaterThanOrEqual(innerNode.position.x + 20 - 1e-6);
    expect(branchNode.position.x + branchNode.size!.width).toBeLessThanOrEqual(
      innerNode.position.x + innerNode.size!.width - 20 + 1e-6,
    );
    expect(innerNode.position.x).toBeGreaterThanOrEqual(outerNode.position.x + 20 - 1e-6);
    expect(innerNode.position.x + innerNode.size!.width).toBeLessThanOrEqual(
      outerNode.position.x + outerNode.size!.width - 20 + 1e-6,
    );
    // Port-aware order places stepTop above stepBottom.
    expect(topNode.position.y).toBeLessThan(bottomNode.position.y);

    // Single-step Undo restores exact initial nodes (positions + container sizes) and edges (waypoints).
    await commands.execute(undoCommand, undefined);
    expect(kernel.read().snapshot.nodes).toEqual(before.snapshot.nodes);
    expect(kernel.read().snapshot.edges).toEqual(before.snapshot.edges);

    // Single-step Redo reapplies exact layout state.
    await commands.execute(redoCommand, undefined);
    expect(kernel.read().snapshot.nodes).toEqual(after.snapshot.nodes);
    expect(kernel.read().snapshot.edges).toEqual(after.snapshot.edges);
  } finally {
    await host.dispose();
  }
});

test('subset layout through Dagre and ELK preserves unselected node coordinates untouched', async () => {
  for (const provider of [
    { name: 'dagre', engine: dagreLayoutEngine, config: { direction: 'LR' as const } },
    { name: 'elk', engine: elkLayoutEngine, config: { algorithm: 'layered' as const, direction: 'RIGHT' as const } },
  ] as const) {
    const command = defineCommand<LayoutCommandInput<typeof provider.config>, LayoutCommandResult>(
      `layout.subset.${provider.name}`,
    );
    let kernel: KernelService | undefined;
    let commands: CommandService | undefined;
    const host = createPluginHost();
    try {
      await Promise.all(
        [
          host.install(kernelPlugin),
          host.install(commandPlugin),
          host.install(
            createLayoutPlugin({ engine: provider.engine as LayoutEngine<typeof provider.config>, command }),
          ),
          host.install(
            definePlugin({
              requires: { kernel: kernelService, commands: commandService },
              setup(context) {
                kernel = context.services.kernel;
                commands = context.services.commands;
              },
            }),
          ),
        ].map((inst) => inst.whenActive()),
      );
      if (!kernel || !commands) throw new Error('Expected services.');
      const a = nodeId('a');
      const b = nodeId('b');
      const untouched = nodeId('untouched');
      kernel.transact((tx) => {
        tx.nodes.add({
          id: a,
          type: 'task',
          position: { x: 500, y: 300 },
          size: { width: 80, height: 40 },
          data: null,
        });
        tx.nodes.add({
          id: b,
          type: 'task',
          position: { x: 400, y: 300 },
          size: { width: 80, height: 40 },
          data: null,
        });
        tx.nodes.add({
          id: untouched,
          type: 'task',
          position: { x: 50, y: 60 },
          size: { width: 80, height: 40 },
          data: null,
        });
        tx.edges.add({ id: edgeId('ab'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
      });
      const beforeUntouched = kernel.read().query.getNode(untouched);
      const commit = await commands.execute(command, {
        mode: 'full',
        fixedNodeIds: [],
        nodeIds: [a, b],
        config: provider.config,
      });
      expect(commit).not.toBeNull();
      expect(kernel.read().query.getNode(untouched)).toBe(beforeUntouched);
      expect(kernel.read().query.getNode(a)!.position.x).toBeLessThan(kernel.read().query.getNode(b)!.position.x);
    } finally {
      await host.dispose();
    }
  }
});

test('ELK Web Worker engine composes with cancel-previous Layout Plugin', async () => {
  const workerUrl = import.meta.resolve('elkjs/lib/elk-worker.min.js');
  const workerEngine = createElkLayoutEngine({
    id: 'elk-worker-runtime',
    workerFactory: () => new Worker(workerUrl),
  });
  const command = defineCommand<LayoutCommandInput<ElkLayoutConfig>, LayoutCommandResult>('layout.elk.worker');
  let kernel: KernelService | undefined;
  let commands: CommandService | undefined;
  const host = createPluginHost();
  try {
    await Promise.all(
      [
        host.install(kernelPlugin),
        host.install(commandPlugin),
        host.install(createLayoutPlugin({ engine: workerEngine, command, concurrency: 'cancel-previous' })),
        host.install(
          definePlugin({
            requires: { kernel: kernelService, commands: commandService },
            setup(context) {
              kernel = context.services.kernel;
              commands = context.services.commands;
            },
          }),
        ),
      ].map((inst) => inst.whenActive()),
    );
    if (!kernel || !commands) throw new Error('Expected services.');
    const a = nodeId('a');
    const b = nodeId('b');
    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 300, y: 200 }, size: { width: 100, height: 40 }, data: null });
      tx.nodes.add({ id: b, type: 'task', position: { x: 50, y: 200 }, size: { width: 100, height: 40 }, data: null });
      tx.edges.add({ id: edgeId('ab'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
    });

    const first = commands
      .execute(command, { mode: 'full', fixedNodeIds: [], config: { algorithm: 'layered', direction: 'DOWN' } })
      .catch((err: unknown) => err);
    const second = await commands.execute(command, {
      mode: 'full',
      fixedNodeIds: [],
      config: { algorithm: 'layered', direction: 'RIGHT', layerSpacing: 50, padding: 0 },
    });
    const firstResult = await first;
    expect((firstResult as Error).name).toBe('AbortError');
    expect(second).not.toBeNull();
    expect(kernel.read().query.getNode(a)?.position).toEqual({ x: 0, y: 0 });
    expect(kernel.read().query.getNode(b)?.position).toEqual({ x: 150, y: 0 });
  } finally {
    await host.dispose();
  }
});
