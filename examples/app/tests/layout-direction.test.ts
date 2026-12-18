import { expect, test } from 'bun:test';

import {
  commandPlugin,
  commandService,
  createLayoutPlugin,
  createPluginHost,
  createPortContributionPlugin,
  definePlugin,
  edgeId,
  historyPlugin,
  historyService,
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
  type HistoryService,
  type KernelService,
  type PortService,
  type SessionService,
} from '@nodebraid/core';
import { dagreLayoutEngine } from '@nodebraid/layout-dagre';

import {
  defaultExampleLayoutDirection,
  exampleLayoutCommand,
  type ExampleLayoutDirection,
} from '../src/example-runtime/create-example-runtime';

const nodeA = nodeId('path-a');
const nodeB = nodeId('path-b');
const nodeC = nodeId('path-c');
const edgeAB = edgeId('path-a-to-b');
const edgeBC = edgeId('path-b-to-c');

async function createThreeNodePathRuntime() {
  const host = createPluginHost();
  let services:
    | {
        kernel: KernelService;
        ports: PortService;
        commands: CommandService;
        session: SessionService;
        history: HistoryService;
      }
    | undefined;

  const stepPortsPlugin = createPortContributionPlugin({
    id: 'test.layout-direction.step-ports',
    definePorts(node) {
      return node.type === 'step'
        ? [
            { id: 'input', role: 'target' },
            { id: 'output', role: 'source' },
          ]
        : [];
    },
  });

  const consumer = definePlugin({
    requires: {
      kernel: kernelService,
      ports: portService,
      commands: commandService,
      session: sessionService,
      history: historyService,
    },
    setup(context) {
      services = context.services;
    },
  });

  await Promise.all(
    [
      host.install(kernelPlugin),
      host.install(portPlugin),
      host.install(stepPortsPlugin),
      host.install(commandPlugin),
      host.install(sessionPlugin),
      host.install(historyPlugin),
      host.install(createLayoutPlugin({ engine: dagreLayoutEngine, command: exampleLayoutCommand })),
      host.install(consumer),
    ].map((installation) => installation.whenActive()),
  );

  if (!services) throw new Error('Expected Layout Direction test Runtime Services to activate.');

  const nodeData = Object.freeze({ label: 'Step', tags: Object.freeze(['flow']) });
  const edgeData = Object.freeze({ label: 'Next', tags: Object.freeze([]) });

  services.kernel.transact((transaction) => {
    for (const [id, position] of [
      [nodeA, { x: 420, y: 310 }],
      [nodeB, { x: 120, y: 40 }],
      [nodeC, { x: 260, y: 180 }],
    ] as const) {
      transaction.nodes.add({
        id,
        type: 'step',
        position,
        size: { width: 160, height: 88 },
        data: nodeData,
      });
    }
    transaction.edges.add({
      id: edgeAB,
      type: 'sequence',
      source: { nodeId: nodeA, portId: 'output' },
      target: { nodeId: nodeB, portId: 'input' },
      data: edgeData,
    });
    transaction.edges.add({
      id: edgeBC,
      type: 'flow',
      source: { nodeId: nodeB, portId: 'output' },
      target: { nodeId: nodeC, portId: 'input' },
      data: edgeData,
    });
  });

  services.session.setSelection({ nodeIds: [nodeB], edgeIds: [edgeAB] });
  services.session.setViewport({ x: 48, y: -32, zoom: 1.5 });

  return { host, ...services };
}

function readPathPositions(kernel: KernelService) {
  const view = kernel.read();
  return {
    a: view.query.getNode(nodeA)!.position,
    b: view.query.getNode(nodeB)!.position,
    c: view.query.getNode(nodeC)!.position,
  };
}

function runLayout(commands: CommandService, direction: ExampleLayoutDirection) {
  return commands.execute(exampleLayoutCommand, {
    mode: 'full',
    fixedNodeIds: [],
    config: { direction },
  });
}

test('default Basic SVG layout direction is LR', () => {
  expect(defaultExampleLayoutDirection).toBe('LR');
});

test('same three-node path supports LR and TB main axes while preserving ports, edges, selection, viewport, and single-step undo', async () => {
  const { host, kernel, ports, commands, session, history } = await createThreeNodePathRuntime();
  const commits: CanvasCommit[] = [];
  const unsubscribe = kernel.observeCommits((commit) => commits.push(commit));

  try {
    const initialView = kernel.read();
    const initialPorts = ports.snapshot(initialView.snapshot);
    const initialSession = session.getSnapshot();

    // 1. LR layout on the 3-node path (A -> B -> C)
    const lrCommit = await runLayout(commands, 'LR');
    if (!lrCommit) throw new Error('Expected LR layout to commit position changes.');
    const afterLrView = kernel.read();
    const lrPositions = readPathPositions(kernel);

    expect(lrCommit.changeSet).toMatchObject({
      origin: 'layout',
      commandId: 'nodebraid.examples.layout.dagre',
    });
    expect(lrCommit.changeSet.changes.every((change) => change.entity === 'node')).toBe(true);
    expect(lrPositions.a.x).toBeLessThan(lrPositions.b.x);
    expect(lrPositions.b.x).toBeLessThan(lrPositions.c.x);
    expect(lrPositions.b.x - lrPositions.a.x).toBeGreaterThanOrEqual(160);
    expect(lrPositions.c.x - lrPositions.b.x).toBeGreaterThanOrEqual(160);
    expect(lrPositions.a.y).toBe(lrPositions.b.y);
    expect(lrPositions.b.y).toBe(lrPositions.c.y);

    expect(ports.snapshot(afterLrView.snapshot).nodes).toEqual(initialPorts.nodes);
    for (const edge of initialView.snapshot.edges) {
      expect(afterLrView.query.getEdge(edge.id)).toBe(edge);
    }
    expect(session.getSnapshot()).toBe(initialSession);
    expect(history.getSnapshot()).toEqual({
      canUndo: true,
      canRedo: false,
      undoCount: 2,
      redoCount: 0,
      isDirty: true,
    });

    // Re-running LR with no position changes is a no-op and adds no redundant History entry.
    const commitCountAfterLr = commits.length;
    expect(await runLayout(commands, 'LR')).toBeNull();
    expect(kernel.read()).toBe(afterLrView);
    expect(commits.length).toBe(commitCountAfterLr);

    // One-step Undo restores exact original positions and preserves ports, edges, selection, and viewport.
    await commands.execute(undoCommand, undefined);
    expect(kernel.read().snapshot.nodes).toEqual(initialView.snapshot.nodes);
    expect(ports.snapshot(kernel.read().snapshot).nodes).toEqual(initialPorts.nodes);
    for (const edge of initialView.snapshot.edges) {
      expect(kernel.read().query.getEdge(edge.id)).toBe(edge);
    }
    expect(session.getSnapshot()).toBe(initialSession);

    // 2. TB layout on the exact same 3-node path
    const tbCommit = await runLayout(commands, 'TB');
    if (!tbCommit) throw new Error('Expected TB layout to commit position changes.');
    const afterTbView = kernel.read();
    const tbPositions = readPathPositions(kernel);

    expect(tbCommit.changeSet).toMatchObject({
      origin: 'layout',
      commandId: 'nodebraid.examples.layout.dagre',
    });
    expect(tbCommit.changeSet.changes.every((change) => change.entity === 'node')).toBe(true);
    expect(tbPositions.a.y).toBeLessThan(tbPositions.b.y);
    expect(tbPositions.b.y).toBeLessThan(tbPositions.c.y);
    expect(tbPositions.b.y - tbPositions.a.y).toBeGreaterThanOrEqual(88);
    expect(tbPositions.c.y - tbPositions.b.y).toBeGreaterThanOrEqual(88);
    expect(tbPositions.a.x).toBe(tbPositions.b.x);
    expect(tbPositions.b.x).toBe(tbPositions.c.x);
    expect(tbPositions).not.toEqual(lrPositions);

    expect(ports.snapshot(afterTbView.snapshot).nodes).toEqual(initialPorts.nodes);
    for (const edge of initialView.snapshot.edges) {
      expect(afterTbView.query.getEdge(edge.id)).toBe(edge);
    }
    expect(session.getSnapshot()).toBe(initialSession);

    // Re-running TB with no position changes produces no commit and no redundant History entry.
    const commitCountAfterTb = commits.length;
    expect(await runLayout(commands, 'TB')).toBeNull();
    expect(kernel.read()).toBe(afterTbView);
    expect(commits.length).toBe(commitCountAfterTb);

    // One-step Undo restores exact original positions, and Redo restores TB positions.
    await commands.execute(undoCommand, undefined);
    expect(kernel.read().snapshot.nodes).toEqual(initialView.snapshot.nodes);
    expect(ports.snapshot(kernel.read().snapshot).nodes).toEqual(initialPorts.nodes);
    for (const edge of initialView.snapshot.edges) {
      expect(kernel.read().query.getEdge(edge.id)).toBe(edge);
    }
    expect(session.getSnapshot()).toBe(initialSession);

    await commands.execute(redoCommand, undefined);
    expect(kernel.read().snapshot.nodes).toEqual(afterTbView.snapshot.nodes);
    expect(session.getSnapshot()).toBe(initialSession);
  } finally {
    unsubscribe();
    await host.dispose();
  }
});

test('switching directly from LR to TB commits one undoable step back to the LR layout', async () => {
  const { host, kernel, commands, session } = await createThreeNodePathRuntime();
  try {
    const initialNodes = kernel.read().snapshot.nodes;
    const initialSession = session.getSnapshot();

    await runLayout(commands, 'LR');
    const lrNodes = kernel.read().snapshot.nodes;

    const tbCommit = await runLayout(commands, 'TB');
    expect(tbCommit).not.toBeNull();
    const tbPositions = readPathPositions(kernel);
    expect(tbPositions.a.y).toBeLessThan(tbPositions.b.y);
    expect(tbPositions.b.y).toBeLessThan(tbPositions.c.y);

    await commands.execute(undoCommand, undefined);
    expect(kernel.read().snapshot.nodes).toEqual(lrNodes);
    expect(session.getSnapshot()).toBe(initialSession);

    await commands.execute(undoCommand, undefined);
    expect(kernel.read().snapshot.nodes).toEqual(initialNodes);
    expect(session.getSnapshot()).toBe(initialSession);
  } finally {
    await host.dispose();
  }
});
