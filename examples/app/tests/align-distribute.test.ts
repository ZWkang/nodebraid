import { expect, test } from 'bun:test';

import {
  arrangePlugin,
  commandPlugin,
  commandService,
  createPluginHost,
  createRendererPlugin,
  definePlugin,
  edgeId,
  historyPlugin,
  historyService,
  interactionPlugin,
  kernelPlugin,
  kernelService,
  nodeId,
  portPlugin,
  redoCommand,
  sessionPlugin,
  sessionService,
  undoCommand,
  type CanvasEdge,
  type CanvasNode,
  type CanvasRenderer,
  type CommandService,
  type HistoryService,
  type HitResult,
  type KernelService,
  type RendererDocumentUpdate,
  type RendererInputListener,
  type ScreenPoint,
  type SessionService,
  type SessionSnapshot,
} from '@nodebraid/core';

import {
  arrangeSelectedNodes,
  canArrangeSelection,
  planSelectionArrange,
} from '../src/example-runtime/align-distribute';

class HeadlessRenderer implements CanvasRenderer {
  updateDocument(_update: RendererDocumentUpdate): void {}
  updateSession(_snapshot: SessionSnapshot): void {}
  updateInteraction(): void {}
  getProjectionSnapshot() {
    return {
      viewport: { x: 0, y: 0, zoom: 1 },
      targetSize: { width: 800, height: 600 },
      visibleWorldRect: { x: 0, y: 0, width: 800, height: 600 },
      documentRevision: 0,
      interactive: false,
    };
  }
  subscribeProjection(): () => void {
    return () => undefined;
  }
  resolveOverlayGeometry() {
    return null;
  }
  subscribeInput(_listener: RendererInputListener): () => void {
    return () => undefined;
  }
  hitTest(_point: ScreenPoint): HitResult {
    return { type: 'canvas', worldPoint: { x: 0, y: 0 } };
  }
  capturePointer(_pointerId: number): void {}
  releasePointer(_pointerId: number): void {}
  focus(): void {}
  dispose(): Promise<void> {
    return Promise.resolve();
  }
}

async function createTestRuntime(nodes: readonly CanvasNode[], edges: readonly CanvasEdge[] = []) {
  const host = createPluginHost();
  let services:
    | {
        kernel: KernelService;
        commands: CommandService;
        session: SessionService;
        history: HistoryService;
      }
    | undefined;
  const baseInstallations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => new HeadlessRenderer())),
    host.install(interactionPlugin),
    host.install(arrangePlugin),
  ];
  await Promise.all(baseInstallations.map((installation) => installation.whenActive()));

  let kernelOnly: KernelService | undefined;
  const seeder = host.install(
    definePlugin({
      requires: { kernel: kernelService },
      setup(context) {
        kernelOnly = context.services.kernel;
      },
    }),
  );
  await seeder.whenActive();
  if (!kernelOnly) throw new Error('Expected Kernel Service for test seeding.');
  if (nodes.length > 0 || edges.length > 0) {
    kernelOnly.transact((transaction) => {
      for (const node of nodes) transaction.nodes.add(node);
      for (const edge of edges) transaction.edges.add(edge);
    });
  }
  await seeder.dispose();

  const historyInstall = host.install(historyPlugin);
  const consumer = host.install(
    definePlugin({
      requires: {
        kernel: kernelService,
        commands: commandService,
        session: sessionService,
        history: historyService,
      },
      setup(context) {
        services = context.services;
      },
    }),
  );
  await Promise.all([historyInstall.whenActive(), consumer.whenActive()]);
  if (!services) throw new Error('Expected real Move Nodes and History services.');
  return { host, ...services };
}

function makeNode(id: string, x: number, y: number, width: number, height: number): CanvasNode {
  return {
    id: nodeId(id),
    type: 'step',
    position: { x, y },
    size: { width, height },
    data: null,
  };
}

function positionsOf(kernel: KernelService): Record<string, Readonly<{ x: number; y: number }>> {
  return Object.fromEntries(kernel.read().snapshot.nodes.map((node) => [node.id, node.position]));
}

test('align left aligns different-sized selected nodes by left edge in one reversible Commit', async () => {
  const runtime = await createTestRuntime([
    makeNode('wide', 240, 40, 260, 120),
    makeNode('narrow', 120, 200, 90, 60),
    makeNode('medium', 310, 320, 160, 88),
    makeNode('unselected', 30, 500, 140, 70),
  ]);
  try {
    runtime.session.setSelection({
      nodeIds: [nodeId('wide'), nodeId('narrow'), nodeId('medium')],
      edgeIds: [],
    });
    const beforeRevision = runtime.kernel.read().snapshot.revision;
    expect(runtime.history.getSnapshot()).toEqual({
      canUndo: false,
      canRedo: false,
      undoCount: 0,
      redoCount: 0,
      isDirty: false,
    });

    const commit = await arrangeSelectedNodes(runtime, 'align-left');
    expect(commit?.changeSet.commandId).toBe('interaction.nodes.move');
    expect(runtime.kernel.read().snapshot.revision).toBe(beforeRevision + 1);
    expect(runtime.history.getSnapshot()).toEqual({
      canUndo: true,
      canRedo: false,
      undoCount: 1,
      redoCount: 0,
      isDirty: true,
    });
    expect(positionsOf(runtime.kernel)).toEqual({
      medium: { x: 120, y: 320 },
      narrow: { x: 120, y: 200 },
      unselected: { x: 30, y: 500 },
      wide: { x: 120, y: 40 },
    });

    await runtime.commands.execute(undoCommand, undefined);
    expect(runtime.history.getSnapshot()).toEqual({
      canUndo: false,
      canRedo: true,
      undoCount: 0,
      redoCount: 1,
      isDirty: false,
    });
    expect(positionsOf(runtime.kernel)).toEqual({
      medium: { x: 310, y: 320 },
      narrow: { x: 120, y: 200 },
      unselected: { x: 30, y: 500 },
      wide: { x: 240, y: 40 },
    });

    await runtime.commands.execute(redoCommand, undefined);
    expect(positionsOf(runtime.kernel)).toEqual({
      medium: { x: 120, y: 320 },
      narrow: { x: 120, y: 200 },
      unselected: { x: 30, y: 500 },
      wide: { x: 120, y: 40 },
    });
  } finally {
    await runtime.host.dispose();
  }
});

test('align top aligns different-sized selected nodes by top edge in one reversible Commit', async () => {
  const runtime = await createTestRuntime([
    makeNode('tall', 40, 190, 100, 180),
    makeNode('short', 260, 75, 220, 50),
    makeNode('unselected', 500, 10, 120, 80),
  ]);
  try {
    runtime.session.setSelection({
      nodeIds: [nodeId('tall'), nodeId('short')],
      edgeIds: [],
    });
    const beforeRevision = runtime.kernel.read().snapshot.revision;

    const commit = await arrangeSelectedNodes(runtime, 'align-top');
    expect(commit?.changeSet.commandId).toBe('interaction.nodes.move');
    expect(runtime.kernel.read().snapshot.revision).toBe(beforeRevision + 1);
    expect(positionsOf(runtime.kernel)).toEqual({
      short: { x: 260, y: 75 },
      tall: { x: 40, y: 75 },
      unselected: { x: 500, y: 10 },
    });

    await runtime.commands.execute(undoCommand, undefined);
    expect(positionsOf(runtime.kernel)).toEqual({
      short: { x: 260, y: 75 },
      tall: { x: 40, y: 190 },
      unselected: { x: 500, y: 10 },
    });
  } finally {
    await runtime.host.dispose();
  }
});

test('distribute horizontally preserves end nodes and equalizes adjacent gaps across 3 and 4 different-sized nodes', async () => {
  const runtime = await createTestRuntime([
    // Intentionally give IDs in reverse order of x to exercise canonical move sorting.
    makeNode('z-left', 100, 40, 80, 60), // right = 180 (fixed)
    makeNode('m-mid-1', 210, 90, 120, 70),
    makeNode('b-mid-2', 360, 150, 60, 90),
    makeNode('a-right', 540, 20, 100, 50), // left = 540 (fixed)
    makeNode('unselected', 280, 300, 150, 80),
  ]);
  try {
    // Available space between z-left.right (180) and a-right.left (540) = 360.
    // Middle widths = 120 + 60 = 180 -> total gap = 180 -> 3 gaps of 60 each.
    // Expected: z-left=100, m-mid-1=240 (right=360), b-mid-2=420 (right=480), a-right=540.
    runtime.session.setSelection({
      nodeIds: [nodeId('z-left'), nodeId('m-mid-1'), nodeId('b-mid-2'), nodeId('a-right')],
      edgeIds: [],
    });
    const beforeRevision = runtime.kernel.read().snapshot.revision;

    const commit = await arrangeSelectedNodes(runtime, 'distribute-horizontal');
    expect(commit?.changeSet.commandId).toBe('interaction.nodes.move');
    expect(runtime.kernel.read().snapshot.revision).toBe(beforeRevision + 1);
    expect(runtime.history.getSnapshot()).toEqual({
      canUndo: true,
      canRedo: false,
      undoCount: 1,
      redoCount: 0,
      isDirty: true,
    });
    expect(positionsOf(runtime.kernel)).toEqual({
      'a-right': { x: 540, y: 20 },
      'b-mid-2': { x: 420, y: 150 },
      'm-mid-1': { x: 240, y: 90 },
      unselected: { x: 280, y: 300 },
      'z-left': { x: 100, y: 40 },
    });

    // Check adjacent edge-to-edge gaps explicitly.
    const view = runtime.kernel.read().query;
    const zLeft = view.getNode(nodeId('z-left'))!;
    const mid1 = view.getNode(nodeId('m-mid-1'))!;
    const mid2 = view.getNode(nodeId('b-mid-2'))!;
    const aRight = view.getNode(nodeId('a-right'))!;
    expect(mid1.position.x - (zLeft.position.x + zLeft.size!.width)).toBe(60);
    expect(mid2.position.x - (mid1.position.x + mid1.size!.width)).toBe(60);
    expect(aRight.position.x - (mid2.position.x + mid2.size!.width)).toBe(60);

    // 1-step Undo restores all moved nodes cleanly.
    await runtime.commands.execute(undoCommand, undefined);
    expect(runtime.history.getSnapshot()).toEqual({
      canUndo: false,
      canRedo: true,
      undoCount: 0,
      redoCount: 1,
      isDirty: false,
    });
    expect(positionsOf(runtime.kernel)).toEqual({
      'a-right': { x: 540, y: 20 },
      'b-mid-2': { x: 360, y: 150 },
      'm-mid-1': { x: 210, y: 90 },
      unselected: { x: 280, y: 300 },
      'z-left': { x: 100, y: 40 },
    });

    // Select 3 nodes with negative start coordinates and unequal widths:
    // z-left at x=100 (w=80, right=180), b-mid-2 at x=360 (w=60), a-right at x=540 (w=100).
    // Space = 540 - 180 - 60 = 300 -> 2 gaps of 150 -> b-mid-2 moves to 180 + 150 = 330.
    runtime.session.setSelection({
      nodeIds: [nodeId('z-left'), nodeId('b-mid-2'), nodeId('a-right')],
      edgeIds: [],
    });
    await arrangeSelectedNodes(runtime, 'distribute-horizontal');
    expect(positionsOf(runtime.kernel)).toEqual({
      'a-right': { x: 540, y: 20 },
      'b-mid-2': { x: 330, y: 150 },
      'm-mid-1': { x: 210, y: 90 },
      unselected: { x: 280, y: 300 },
      'z-left': { x: 100, y: 40 },
    });
  } finally {
    await runtime.host.dispose();
  }
});

test('distribute vertically preserves end nodes and equalizes adjacent gaps across 4 different-sized nodes', async () => {
  const runtime = await createTestRuntime([
    makeNode('d-top', 60, -100, 140, 50), // bottom = -50 (fixed)
    makeNode('c-mid-1', 120, 10, 180, 90),
    makeNode('b-mid-2', 40, 140, 110, 70),
    makeNode('a-bottom', 200, 290, 160, 120), // top = 290 (fixed)
    makeNode('unselected', 400, 50, 100, 100),
  ]);
  try {
    // Space between d-top.bottom (-50) and a-bottom.top (290) = 340.
    // Middle heights = 90 + 70 = 160 -> total gap = 180 -> 3 gaps of 60 each.
    // Expected y: d-top=-100, c-mid-1=10 (unchanged!), b-mid-2=160 (bottom=230), a-bottom=290.
    runtime.session.setSelection({
      nodeIds: [nodeId('d-top'), nodeId('c-mid-1'), nodeId('b-mid-2'), nodeId('a-bottom')],
      edgeIds: [],
    });
    const beforeRevision = runtime.kernel.read().snapshot.revision;

    const commit = await arrangeSelectedNodes(runtime, 'distribute-vertical');
    expect(commit?.changeSet.commandId).toBe('interaction.nodes.move');
    expect(runtime.kernel.read().snapshot.revision).toBe(beforeRevision + 1);
    expect(positionsOf(runtime.kernel)).toEqual({
      'a-bottom': { x: 200, y: 290 },
      'b-mid-2': { x: 40, y: 160 },
      'c-mid-1': { x: 120, y: 10 },
      'd-top': { x: 60, y: -100 },
      unselected: { x: 400, y: 50 },
    });

    const view = runtime.kernel.read().query;
    const dTop = view.getNode(nodeId('d-top'))!;
    const mid1 = view.getNode(nodeId('c-mid-1'))!;
    const mid2 = view.getNode(nodeId('b-mid-2'))!;
    const aBottom = view.getNode(nodeId('a-bottom'))!;
    expect(mid1.position.y - (dTop.position.y + dTop.size!.height)).toBe(60);
    expect(mid2.position.y - (mid1.position.y + mid1.size!.height)).toBe(60);
    expect(aBottom.position.y - (mid2.position.y + mid2.size!.height)).toBe(60);

    await runtime.commands.execute(undoCommand, undefined);
    expect(positionsOf(runtime.kernel)).toEqual({
      'a-bottom': { x: 200, y: 290 },
      'b-mid-2': { x: 40, y: 140 },
      'c-mid-1': { x: 120, y: 10 },
      'd-top': { x: 60, y: -100 },
      unselected: { x: 400, y: 50 },
    });
  } finally {
    await runtime.host.dispose();
  }
});

test('distribute keeps endpoints fixed and equalizes negative gaps when middle nodes overlap endpoints', () => {
  const nodes: readonly CanvasNode[] = [
    makeNode('a', 0, 0, 200, 80), // [0, 200]
    makeNode('b', 50, 20, 100, 60), // width 100
    makeNode('c', 220, 40, 120, 50), // [220, 340]
  ];
  // Space = 220 - 200 - 100 = -80 -> gap = -40 -> b moves to 200 + (-40) = 160 (right = 260, gap to c = -40).
  expect(planSelectionArrange(nodes, 'distribute-horizontal')).toEqual([
    { nodeId: nodeId('b'), basePosition: { x: 50, y: 20 }, position: { x: 160, y: 20 } },
  ]);
  const after = [makeNode('a', 0, 0, 200, 80), makeNode('b', 160, 20, 100, 60), makeNode('c', 220, 40, 120, 50)];
  expect(planSelectionArrange(after, 'distribute-horizontal')).toEqual([]);
});

test('distribute preserves outer span and is idempotent across wide-middle, wide-first, zero-extent, and deeply overlapping nodes', async () => {
  const cases: readonly Readonly<{
    name: string;
    operation: 'distribute-horizontal' | 'distribute-vertical';
    nodes: readonly CanvasNode[];
    expected: Readonly<Record<string, Readonly<{ x: number; y: number }>>>;
  }>[] = [
    {
      name: 'wide-middle fitting within outer span [0, 400]',
      operation: 'distribute-horizontal' as const,
      nodes: [makeNode('a', 0, 0, 40, 40), makeNode('b', 100, 100, 300, 40), makeNode('c', 200, 200, 40, 40)],
      expected: {
        a: { x: 0, y: 0 },
        b: { x: 50, y: 100 },
        c: { x: 360, y: 200 },
      },
    },
    {
      name: 'wide-middle vertically fitting within outer span [0, 400]',
      operation: 'distribute-vertical' as const,
      nodes: [makeNode('a', 0, 0, 40, 40), makeNode('b', 100, 100, 40, 300), makeNode('c', 200, 200, 40, 40)],
      expected: {
        a: { x: 0, y: 0 },
        b: { x: 100, y: 50 },
        c: { x: 200, y: 360 },
      },
    },
    {
      name: 'wide-first overflowing outer span [0, 400]',
      operation: 'distribute-horizontal' as const,
      nodes: [makeNode('a', 0, 0, 400, 40), makeNode('b', 100, 80, 80, 40), makeNode('c', 250, 160, 80, 40)],
      expected: {
        a: { x: 0, y: 0 },
        b: { x: 125, y: 80 },
        c: { x: 250, y: 160 },
      },
    },
    {
      name: 'zero-extent middle node tie-breaking by trailing edge',
      operation: 'distribute-horizontal' as const,
      nodes: [
        makeNode('z', 0, 0, 100, 40),
        { id: nodeId('b'), type: 'note', position: { x: 50, y: 80 }, data: null },
        makeNode('a', 100, 160, 100, 40),
      ],
      expected: {
        a: { x: 100, y: 160 },
        b: { x: 100, y: 80 },
        z: { x: 0, y: 0 },
      },
    },
    {
      name: 'deeply overlapping unequal widths [0, 200], [100, 160], [120, 240]',
      operation: 'distribute-horizontal' as const,
      nodes: [makeNode('a', 0, 0, 200, 40), makeNode('b', 100, 80, 60, 40), makeNode('c', 120, 160, 120, 40)],
      expected: {
        a: { x: 0, y: 0 },
        b: { x: 60, y: 80 },
        c: { x: 120, y: 160 },
      },
    },
  ];

  for (const scenario of cases) {
    const runtime = await createTestRuntime(scenario.nodes);
    try {
      const axis = scenario.operation === 'distribute-horizontal' ? 'x' : 'y';
      const extent = axis === 'x' ? 'width' : 'height';
      const minStart = Math.min(...scenario.nodes.map((node) => node.position[axis]));
      const maxEnd = Math.max(...scenario.nodes.map((node) => node.position[axis] + (node.size?.[extent] ?? 0)));

      runtime.session.setSelection({
        nodeIds: scenario.nodes.map((node) => node.id),
        edgeIds: [],
      });

      const firstCommit = await arrangeSelectedNodes(runtime, scenario.operation);
      expect(firstCommit, scenario.name).not.toBeNull();
      expect(positionsOf(runtime.kernel), scenario.name).toEqual(scenario.expected);

      for (const node of runtime.kernel.read().snapshot.nodes) {
        expect(node.position[axis], scenario.name).toBeGreaterThanOrEqual(minStart);
        expect(node.position[axis] + (node.size?.[extent] ?? 0), scenario.name).toBeLessThanOrEqual(maxEnd);
      }

      // Second execution must be an exact no-op (no Commit, no History entry).
      const afterFirstView = runtime.kernel.read();
      const afterFirstHistory = runtime.history.getSnapshot();
      expect(await arrangeSelectedNodes(runtime, scenario.operation), scenario.name).toBeNull();
      expect(runtime.kernel.read(), scenario.name).toBe(afterFirstView);
      expect(runtime.history.getSnapshot(), scenario.name).toBe(afterFirstHistory);
    } finally {
      await runtime.host.dispose();
    }
  }
});

test('distribute right after align left on unequal widths is a no-op with zero History entries', async () => {
  const runtime = await createTestRuntime([
    makeNode('a', 60, 80, 100, 60),
    makeNode('b', 60, 210, 180, 100),
    makeNode('c', 60, 410, 120, 70),
  ]);
  try {
    runtime.session.setSelection({
      nodeIds: [nodeId('a'), nodeId('b'), nodeId('c')],
      edgeIds: [],
    });
    const beforeView = runtime.kernel.read();
    const beforeHistory = runtime.history.getSnapshot();

    expect(await arrangeSelectedNodes(runtime, 'distribute-horizontal')).toBeNull();
    expect(await arrangeSelectedNodes(runtime, 'distribute-horizontal')).toBeNull();
    expect(runtime.kernel.read()).toBe(beforeView);
    expect(runtime.history.getSnapshot()).toBe(beforeHistory);
  } finally {
    await runtime.host.dispose();
  }
});

test('distribute remains bit-for-bit idempotent under IEEE-754 decimal rounding boundaries', () => {
  const nodes: readonly CanvasNode[] = [
    makeNode('n1', 0.5, 0, 0.1, 10),
    makeNode('n2', 0.4, 20, 0.2, 10),
    { id: nodeId('n3'), type: 'note', position: { x: 0.9, y: 40 }, data: null },
    makeNode('n4', 0.5, 60, 0.2, 10),
  ];
  const firstMoves = planSelectionArrange(nodes, 'distribute-horizontal');
  expect(firstMoves.length).toBeGreaterThan(0);
  const moveById = new Map(firstMoves.map((move) => [move.nodeId, move.position]));
  const updated = nodes.map((node) => ({ ...node, position: moveById.get(node.id) ?? node.position }));
  for (const node of updated) {
    expect(node.position.x).toBeGreaterThanOrEqual(0.4);
    expect(node.position.x + (node.size?.width ?? 0)).toBeLessThanOrEqual(0.9);
  }
  expect(planSelectionArrange(updated, 'distribute-horizontal')).toEqual([]);
});

test('distribute treats missing node size as zero and breaks equal-coordinate ties by canonical ID', () => {
  const nodes: readonly CanvasNode[] = [
    { id: nodeId('b'), type: 'note', position: { x: 0, y: 10 }, data: null },
    { id: nodeId('a'), type: 'note', position: { x: 0, y: 20 }, data: null },
    { id: nodeId('c'), type: 'note', position: { x: 100, y: 30 }, data: null },
  ];
  // Ordered by (x, id): a(0), b(0), c(100) -> gap = 50 -> b moves to 50.
  expect(planSelectionArrange(nodes, 'distribute-horizontal')).toEqual([
    { nodeId: nodeId('b'), basePosition: { x: 0, y: 10 }, position: { x: 50, y: 10 } },
  ]);
});

test('no-op align and distribute commit nothing and leave History unchanged', async () => {
  const runtime = await createTestRuntime([
    makeNode('a', 0, 100, 100, 60),
    makeNode('b', 150, 100, 50, 80),
    makeNode('c', 250, 100, 70, 40),
    makeNode('d', 421, 100, 80, 90),
  ]);
  try {
    // Below minimum thresholds (0, 1, 2 nodes).
    for (const count of [0, 1]) {
      const nodeIds = count === 0 ? [] : [nodeId('a')];
      runtime.session.setSelection({ nodeIds, edgeIds: [] });
      const beforeView = runtime.kernel.read();
      const beforeHistory = runtime.history.getSnapshot();
      for (const operation of ['align-left', 'align-top', 'distribute-horizontal', 'distribute-vertical'] as const) {
        expect(await arrangeSelectedNodes(runtime, operation)).toBeNull();
        expect(runtime.kernel.read()).toBe(beforeView);
        expect(runtime.history.getSnapshot()).toBe(beforeHistory);
      }
    }

    // 2 nodes selected: distribute is a no-op; align-top is already equal (y=100) so also no-op.
    runtime.session.setSelection({ nodeIds: [nodeId('a'), nodeId('b')], edgeIds: [] });
    const beforeTwoView = runtime.kernel.read();
    const beforeTwoHistory = runtime.history.getSnapshot();
    expect(await arrangeSelectedNodes(runtime, 'distribute-horizontal')).toBeNull();
    expect(await arrangeSelectedNodes(runtime, 'distribute-vertical')).toBeNull();
    expect(await arrangeSelectedNodes(runtime, 'align-top')).toBeNull();
    expect(runtime.kernel.read()).toBe(beforeTwoView);
    expect(runtime.history.getSnapshot()).toBe(beforeTwoHistory);

    // 3 nodes already evenly distributed horizontally: a=[0,100], b=[150,200] (gap 50), c=[250,320] (gap 50).
    runtime.session.setSelection({ nodeIds: [nodeId('a'), nodeId('b'), nodeId('c')], edgeIds: [] });
    expect(await arrangeSelectedNodes(runtime, 'distribute-horizontal')).toBeNull();
    expect(runtime.kernel.read()).toBe(beforeTwoView);
    expect(runtime.history.getSnapshot()).toEqual({
      canUndo: false,
      canRedo: false,
      undoCount: 0,
      redoCount: 0,
      isDirty: false,
    });

    // 4 nodes with repeating-fraction gap: (422 - 100 - (50 + 70)) / 3 = 202 / 3.
    runtime.kernel.transact((transaction) => {
      const d = transaction.query.getNode(nodeId('d'))!;
      transaction.nodes.replace(d.id, { ...d, position: { x: 422, y: 100 } });
    });
    // Baseline check: moving DOES increment revision and enable Undo (proving our observer detects commits).
    runtime.session.setSelection({
      nodeIds: [nodeId('a'), nodeId('b'), nodeId('c'), nodeId('d')],
      edgeIds: [],
    });
    const beforeFractionalRevision = runtime.kernel.read().snapshot.revision;
    const firstCommit = await arrangeSelectedNodes(runtime, 'distribute-horizontal');
    expect(firstCommit).not.toBeNull();
    expect(runtime.kernel.read().snapshot.revision).toBe(beforeFractionalRevision + 1);
    expect(runtime.history.getSnapshot().canUndo).toBe(true);

    // Repeating distribute on the already-distributed fractional positions produces zero Commit.
    const afterFirstView = runtime.kernel.read();
    const afterFirstHistory = runtime.history.getSnapshot();
    expect(await arrangeSelectedNodes(runtime, 'distribute-horizontal')).toBeNull();
    expect(runtime.kernel.read()).toBe(afterFirstView);
    expect(runtime.history.getSnapshot()).toBe(afterFirstHistory);

    // Repeating align-left after aligning produces zero Commit.
    expect(await arrangeSelectedNodes(runtime, 'align-left')).not.toBeNull();
    const afterAlignView = runtime.kernel.read();
    expect(await arrangeSelectedNodes(runtime, 'align-left')).toBeNull();
    expect(runtime.kernel.read()).toBe(afterAlignView);
  } finally {
    await runtime.host.dispose();
  }
});

test('mixed node and edge selection counts and moves only selected nodes', async () => {
  const runtime = await createTestRuntime(
    [makeNode('n1', 50, 40, 120, 60), makeNode('n2', 240, 140, 160, 80), makeNode('n3', 420, 260, 100, 50)],
    [
      {
        id: edgeId('e1'),
        type: 'flow',
        source: { nodeId: nodeId('n1') },
        target: { nodeId: nodeId('n2') },
        data: null,
      },
      {
        id: edgeId('e2'),
        type: 'flow',
        source: { nodeId: nodeId('n2') },
        target: { nodeId: nodeId('n3') },
        data: null,
      },
    ],
  );
  try {
    // 1 node + 2 edges: does not meet align threshold (2 nodes).
    runtime.session.setSelection({
      nodeIds: [nodeId('n1')],
      edgeIds: [edgeId('e1'), edgeId('e2')],
    });
    const beforeView = runtime.kernel.read();
    expect(await arrangeSelectedNodes(runtime, 'align-left')).toBeNull();
    expect(await arrangeSelectedNodes(runtime, 'distribute-horizontal')).toBeNull();
    expect(runtime.kernel.read()).toBe(beforeView);

    // 2 nodes + 2 edges: does not meet distribute threshold (3 nodes), but align-left moves only those 2 nodes.
    runtime.session.setSelection({
      nodeIds: [nodeId('n1'), nodeId('n2')],
      edgeIds: [edgeId('e1'), edgeId('e2')],
    });
    expect(await arrangeSelectedNodes(runtime, 'distribute-horizontal')).toBeNull();
    expect(runtime.kernel.read()).toBe(beforeView);

    const commit = await arrangeSelectedNodes(runtime, 'align-left');
    expect(commit).not.toBeNull();
    expect(positionsOf(runtime.kernel)).toEqual({
      n1: { x: 50, y: 40 },
      n2: { x: 50, y: 140 },
      n3: { x: 420, y: 260 },
    });
  } finally {
    await runtime.host.dispose();
  }
});

test('negative zero coordinates are normalized to positive zero and threshold checks match spec', () => {
  expect(canArrangeSelection(0, 'align-left')).toBe(false);
  expect(canArrangeSelection(1, 'align-left')).toBe(false);
  expect(canArrangeSelection(2, 'align-left')).toBe(true);
  expect(canArrangeSelection(1, 'align-top')).toBe(false);
  expect(canArrangeSelection(2, 'align-top')).toBe(true);
  expect(canArrangeSelection(2, 'distribute-horizontal')).toBe(false);
  expect(canArrangeSelection(3, 'distribute-horizontal')).toBe(true);
  expect(canArrangeSelection(2, 'distribute-vertical')).toBe(false);
  expect(canArrangeSelection(3, 'distribute-vertical')).toBe(true);

  const alignMoves = planSelectionArrange(
    [makeNode('a', -0, 10, 100, 50), makeNode('b', 40, 20, 100, 50)],
    'align-left',
  );
  expect(alignMoves).toHaveLength(1);
  expect(Object.is(alignMoves[0]!.position.x, 0)).toBe(true);

  const distributeMoves = planSelectionArrange(
    [makeNode('a', -50, 0, 50, 50), makeNode('b', 10, 0, 50, 50), makeNode('c', 50, 0, 50, 50)],
    'distribute-horizontal',
  );
  // firstEnd = 0, lastStart = 50, middleExtent = 50 -> gap = 0 -> b target = 0 (not -0).
  expect(distributeMoves).toHaveLength(1);
  expect(Object.is(distributeMoves[0]!.position.x, 0)).toBe(true);
});

test('distribute stays finite, ordered, and idempotent across extreme spanning and overflowing bounds', async () => {
  const applyMoves = (nodes: readonly CanvasNode[], moves: ReturnType<typeof planSelectionArrange>): CanvasNode[] => {
    const moveById = new Map(moves.map((move) => [move.nodeId, move.position]));
    return nodes.map((node) => ({ ...node, position: moveById.get(node.id) ?? node.position }));
  };

  // 1. Non-last node whose position + size overflows Number.MAX_VALUE must emit finite, idempotent moves.
  const overflowingEndNodes: readonly CanvasNode[] = [
    makeNode('a', 0, 0, 100, 50),
    makeNode('b', 1e308, 0, 1e308, 50),
    makeNode('c', 1.5e308, 0, 100, 50),
  ];
  const infEndMoves = planSelectionArrange(overflowingEndNodes, 'distribute-horizontal');
  expect(infEndMoves.length).toBeGreaterThan(0);
  for (const move of infEndMoves) {
    expect(Number.isFinite(move.position.x)).toBe(true);
    expect(Number.isFinite(move.position.y)).toBe(true);
  }
  const afterInfEnd = applyMoves(overflowingEndNodes, infEndMoves);
  expect(planSelectionArrange(afterInfEnd, 'distribute-horizontal')).toEqual([]);

  // Also verify arrangeSelectedNodes commits cleanly through moveNodesCommand without INVALID_MOVE.
  const runtime = await createTestRuntime(overflowingEndNodes);
  try {
    runtime.session.setSelection({ nodeIds: [nodeId('a'), nodeId('b'), nodeId('c')], edgeIds: [] });
    const commit = await arrangeSelectedNodes(runtime, 'distribute-horizontal');
    expect(commit).not.toBeNull();
    const afterCommit = positionsOf(runtime.kernel);
    expect(Number.isFinite(afterCommit.b!.x)).toBe(true);
    expect(Number.isFinite(afterCommit.c!.x)).toBe(true);
    expect(await arrangeSelectedNodes(runtime, 'distribute-horizontal')).toBeNull();
  } finally {
    await runtime.host.dispose();
  }

  // 2. Opposite-sign spanning coordinates keep the centered middle node at 0 instead of collapsing to maxEnd.
  const spanningNodes: readonly CanvasNode[] = [
    makeNode('a', -1e308, 0, 100, 50),
    makeNode('b', 0, 0, 100, 50),
    makeNode('c', 1e308, 0, 100, 50),
  ];
  expect(planSelectionArrange(spanningNodes, 'distribute-horizontal')).toEqual([]);

  // 3. Overflow fallback linearly interpolates across spanning coordinates without overflowing lastStart - minStart.
  const fallbackSpanNodes: readonly CanvasNode[] = [
    makeNode('a', -1e308, 0, 1.5e308, 50),
    makeNode('b', -5e307, 0, 0.8e308, 50),
    makeNode('c', 1e308, 0, 100, 50),
  ];
  expect(planSelectionArrange(fallbackSpanNodes, 'distribute-horizontal')).toEqual([
    { nodeId: nodeId('b'), basePosition: { x: -5e307, y: 0 }, position: { x: 0, y: 0 } },
  ]);
  expect(
    planSelectionArrange(
      applyMoves(fallbackSpanNodes, planSelectionArrange(fallbackSpanNodes, 'distribute-horizontal')),
      'distribute-horizontal',
    ),
  ).toEqual([]);

  // 4. fitWithinMaxEnd stays finite when maxEnd is Number.MAX_VALUE and maxEnd - size + size rounds to Infinity.
  const maxEndRoundingNodes: readonly CanvasNode[] = [
    makeNode('n0', 5e307, 0, 8e307, 10),
    makeNode('n1', Number.MIN_VALUE, 10, 50, 10),
    makeNode('n2', 1e-13, 20, 0.1, 10),
    makeNode('n3', 1e-13, 30, Number.MAX_VALUE, 10),
    makeNode('n4', Number.MAX_VALUE, 40, 1e20, 10),
  ];
  const maxEndMoves = planSelectionArrange(maxEndRoundingNodes, 'distribute-horizontal');
  for (const move of maxEndMoves) {
    expect(Number.isFinite(move.position.x)).toBe(true);
    expect(move.position.x).toBeGreaterThanOrEqual(Number.MIN_VALUE);
  }
  expect(planSelectionArrange(applyMoves(maxEndRoundingNodes, maxEndMoves), 'distribute-horizontal')).toEqual([]);

  // 5. Equal-position tie-breaking compares extents directly without float64 absorption at 1e20 or Infinity - Infinity NaN at 1e308.
  const tieAbsorbNodes: readonly CanvasNode[] = [
    makeNode('a', 1e20, 0, 200, 50),
    makeNode('b', 1e20, 0, 100, 50),
    makeNode('c', 1e20 + 1e6, 0, 100, 50),
  ];
  const tieMoves = planSelectionArrange(tieAbsorbNodes, 'distribute-horizontal');
  expect(tieMoves.map((move) => move.nodeId)).toEqual([nodeId('a')]);
  expect(planSelectionArrange(applyMoves(tieAbsorbNodes, tieMoves), 'distribute-horizontal')).toEqual([]);

  const tieOverflowNodes: readonly CanvasNode[] = [
    makeNode('a', 1e308, 0, 1.2e308, 50),
    makeNode('b', 1e308, 0, 1e308, 50),
    makeNode('c', 1.6e308, 0, 1.5e308, 50),
  ];
  const tieOverflowMoves = planSelectionArrange(tieOverflowNodes, 'distribute-horizontal');
  expect(tieOverflowMoves.map((move) => move.nodeId)).toEqual([nodeId('a')]);
  expect(Number.isFinite(tieOverflowMoves[0]!.position.x)).toBe(true);
  expect(planSelectionArrange(applyMoves(tieOverflowNodes, tieOverflowMoves), 'distribute-horizontal')).toEqual([]);

  // 6. Exact half-gap preserves small free space and stays idempotent when overflowing span cancels nonLastExtent.
  const exactHalfGapCases: ReadonlyArray<readonly CanvasNode[]> = [
    [makeNode('a', 0, 0, 1e308, 50), makeNode('b', 1, 0, 1e308, 50), makeNode('c', 1e308, 0, 1e308, 50)],
    [makeNode('a', -1e308, 0, 1e308, 50), makeNode('b', 0, 0, 1e308, 50), makeNode('c', 1e308, 0, 1e308, 50)],
    [
      makeNode('a', -1e308, 0, 1.5e308, 50),
      makeNode('b', -1e308, 0, 1.5e308, 50),
      makeNode('c', 1e308, 0, 100, 50),
      makeNode('d', 1e308, 0, 100, 50),
    ],
    [
      makeNode('n0', -1.7976931348623155e308, 0, 1.7976931348623157e308, 10),
      makeNode('n1', 1.0000000000000002e308, 0, 3.99168061906944e292, 10),
      makeNode('n2', 1e308, 0, 1.7976931348623153e308, 10),
      makeNode('n3', 1.7976931348623153e308, 0, 3.99168061906944e292, 10),
    ],
  ];
  for (const nodes of exactHalfGapCases) {
    const moves = planSelectionArrange(nodes, 'distribute-horizontal');
    for (const move of moves) {
      expect(Number.isFinite(move.position.x)).toBe(true);
      expect(Object.is(move.position.x, -0)).toBe(false);
    }
    expect(planSelectionArrange(applyMoves(nodes, moves), 'distribute-horizontal')).toEqual([]);
  }

  // Value-level checks that exactHalfGap is not absorbed into extentOf(prev) / 2 on spanning cancellation.
  const exactCancel3Nodes: readonly CanvasNode[] = [
    makeNode('a', -1e308, 0, 1e308, 50),
    makeNode('b', 500, 0, 1e308, 50),
    makeNode('c', 1.0000000000000002e308, 0, 100, 50),
  ];
  const exactCancel3Moves = planSelectionArrange(exactCancel3Nodes, 'distribute-horizontal');
  const expectedGap3 = 2 ** 970; // half of 2^971 true free space
  expect(exactCancel3Moves).toEqual([
    { nodeId: nodeId('b'), basePosition: { x: 500, y: 0 }, position: { x: expectedGap3, y: 0 } },
  ]);
  expect(planSelectionArrange(applyMoves(exactCancel3Nodes, exactCancel3Moves), 'distribute-horizontal')).toEqual([]);

  const exactCancel4Nodes: readonly CanvasNode[] = [
    makeNode('a', -1e308, 0, 1e308, 50),
    makeNode('b', 100, 0, 100, 50),
    makeNode('c', 200, 0, 1e308, 50),
    makeNode('d', 1.0000000000000002e308, 0, 100, 50),
  ];
  const exactCancel4Moves = planSelectionArrange(exactCancel4Nodes, 'distribute-horizontal');
  const expectedGap4 = (2 ** 971 - 100) / 3;
  expect(exactCancel4Moves.map((move) => move.nodeId)).toEqual([nodeId('b'), nodeId('c')]);
  expect(exactCancel4Moves[0]!.position.x).toBeCloseTo(expectedGap4, -278);
  expect(exactCancel4Moves[1]!.position.x).toBeCloseTo(2 * expectedGap4, -278);
  expect(planSelectionArrange(applyMoves(exactCancel4Nodes, exactCancel4Moves), 'distribute-horizontal')).toEqual([]);

  const exactCase4Moves = planSelectionArrange(exactHalfGapCases[3]!, 'distribute-horizontal');
  expect(exactCase4Moves).toEqual([
    {
      nodeId: nodeId('n1'),
      basePosition: { x: 1.0000000000000002e308, y: 0 },
      position: { x: 1.7976931348623153e308, y: 0 },
    },
    {
      nodeId: nodeId('n2'),
      basePosition: { x: 1e308, y: 0 },
      position: { x: (2 / 3) * 2 ** 971, y: 0 },
    },
    {
      nodeId: nodeId('n3'),
      basePosition: { x: 1.7976931348623153e308, y: 0 },
      position: { x: Number.MAX_VALUE, y: 0 },
    },
  ]);

  // 7. Wider preceding node clamping near ULP boundaries avoids tie-break swaps on repeat across horizontal and vertical axes.
  const ulp1e20 = 2 ** (66 - 52);
  const ulpMax = 2 ** (1023 - 52);
  const clampTieCases: ReadonlyArray<readonly CanvasNode[]> = [
    [
      makeNode('a', 1e20, 0, 200, 50),
      makeNode('b', 1e20 + ulp1e20, 0, 100, 50),
      makeNode('c', 1e20 + 2 * ulp1e20, 0, 50, 50),
    ],
    [
      makeNode('a', Number.MAX_VALUE - 2 * ulpMax, 0, 2 * ulpMax, 50),
      makeNode('b', Number.MAX_VALUE - ulpMax, 0, ulpMax, 50),
      makeNode('c', Number.MAX_VALUE, 0, 100, 50),
    ],
  ];
  for (const nodes of clampTieCases) {
    const hMoves = planSelectionArrange(nodes, 'distribute-horizontal');
    for (const move of hMoves) expect(Number.isFinite(move.position.x)).toBe(true);
    expect(planSelectionArrange(applyMoves(nodes, hMoves), 'distribute-horizontal')).toEqual([]);

    const verticalNodes = nodes.map((node) => ({
      ...node,
      position: { x: 0, y: node.position.x },
      size: { width: node.size!.height, height: node.size!.width },
    }));
    const vMoves = planSelectionArrange(verticalNodes, 'distribute-vertical');
    for (const move of vMoves) expect(Number.isFinite(move.position.y)).toBe(true);
    expect(planSelectionArrange(applyMoves(verticalNodes, vMoves), 'distribute-vertical')).toEqual([]);
  }
});
