import { expect, test } from 'bun:test';

import {
  commandPlugin,
  commandService,
  createPluginHost,
  definePlugin,
  edgeId,
  historyPlugin,
  historyService,
  kernelPlugin,
  kernelService,
  nodeEditingPlugin,
  nodeId,
  SessionError,
  sessionPlugin,
  sessionService,
  updateNodeDataCommand,
  type CanvasNode,
  type CommandService,
  type HistoryService,
  type KernelService,
  type SessionService,
} from '@nodebraid/core';

import {
  centerViewportOnNode,
  getNodeDisplayTitle,
  locateNode,
  searchNodesByTitle,
} from '../src/example-runtime/node-search';

function createNode(
  id: string,
  options: Readonly<{
    type?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    data?: unknown;
  }> = {},
): CanvasNode {
  const { type = 'step', x = 0, y = 0, width, height, data = null } = options;
  return {
    id: nodeId(id),
    type,
    position: { x, y },
    ...(width !== undefined && height !== undefined ? { size: { width, height } } : {}),
    data,
  };
}

async function setupRuntime() {
  const host = createPluginHost();
  const installations = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(historyPlugin),
    host.install(nodeEditingPlugin),
  ];
  let services:
    | {
        kernel: KernelService;
        commands: CommandService;
        session: SessionService;
        history: HistoryService;
      }
    | undefined;
  installations.push(
    host.install(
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
    ),
  );
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!services) throw new Error('Expected real NodeBraid runtime services.');
  return { host, ...services };
}

test('getNodeDisplayTitle matches canvas node rendering rules for label, null fallback, and empty label', () => {
  expect(getNodeDisplayTitle(createNode('n1', { type: 'step', data: { label: 'Deploy API', tags: ['prod'] } }))).toBe(
    'Deploy API',
  );
  expect(getNodeDisplayTitle(createNode('n2', { type: 'step', data: null }))).toBe('step');
  expect(getNodeDisplayTitle(createNode('n3', { type: 'note', data: null }))).toBe('note');
  expect(getNodeDisplayTitle(createNode('n4', { type: 'step', data: { label: '', tags: [] } }))).toBe('');
});

test('searchNodesByTitle performs case-insensitive substring matching and sorts deterministically by canonical Node ID', () => {
  const nodes: readonly CanvasNode[] = [
    createNode('node-2', { type: 'step', data: { label: 'Shared Task', tags: [] } }),
    createNode('node-10', { type: 'note', data: { label: 'Shared Task', tags: [] } }),
    createNode('Node-B', { type: 'step', data: { label: 'shared task review', tags: [] } }),
    createNode('alpha', { type: 'step', data: null }),
    createNode('blank-label', { type: 'step', data: { label: '', tags: [] } }),
    createNode('zh-node', { type: 'step', data: { label: '核心发布节点', tags: [] } }),
    createNode('api-node', { type: 'step', data: { label: 'Ingress API', tags: [] } }),
  ];

  // Canonical ID order uses code-unit order: 'Node-B' < 'node-10' < 'node-2'.
  expect(searchNodesByTitle(nodes, '  SHARED ')).toEqual([
    { id: nodeId('Node-B'), title: 'shared task review' },
    { id: nodeId('node-10'), title: 'Shared Task' },
    { id: nodeId('node-2'), title: 'Shared Task' },
  ]);

  // Fallback type name matches nodes with null data, but NOT nodes with explicit empty string label.
  expect(searchNodesByTitle(nodes, 'ST')).toEqual([{ id: nodeId('alpha'), title: 'step' }]);

  // Locale-independent ASCII case folding (e.g. 'I' / 'i').
  expect(searchNodesByTitle(nodes, 'api')).toEqual([{ id: nodeId('api-node'), title: 'Ingress API' }]);
  expect(searchNodesByTitle(nodes, 'INGRESS')).toEqual([{ id: nodeId('api-node'), title: 'Ingress API' }]);

  // Unicode / Chinese partial title match.
  expect(searchNodesByTitle(nodes, '发布')).toEqual([{ id: nodeId('zh-node'), title: '核心发布节点' }]);

  // Empty, whitespace-only, and unmatched queries return empty lists.
  expect(searchNodesByTitle(nodes, '')).toEqual([]);
  expect(searchNodesByTitle(nodes, '   \t\n  ')).toEqual([]);
  expect(searchNodesByTitle(nodes, 'nonexistent')).toEqual([]);
});

test('centerViewportOnNode centers a Node in the target across positive, negative, and unsized coordinates while preserving zoom', () => {
  const offScreenNode = createNode('far', { x: 2200, y: 1400, width: 160, height: 88 });

  // Target center (480, 320), node center (2280, 1444).
  expect(centerViewportOnNode(offScreenNode, { x: 15, y: -30, zoom: 1 }, { width: 960, height: 640 })).toEqual({
    x: -1800,
    y: -1124,
    zoom: 1,
  });

  // Non-1.0 zoom preserved: 480 - 2280 * 1.2 = -2256, 320 - 1444 * 1.2 = -1412.8.
  const zoomedIn = centerViewportOnNode(offScreenNode, { x: 0, y: 0, zoom: 1.2 }, { width: 960, height: 640 });
  expect(zoomedIn.zoom).toBe(1.2);
  expect(zoomedIn.x).toBeCloseTo(-2256, 10);
  expect(zoomedIn.y).toBeCloseTo(-1412.8, 10);

  // Zoomed out preserved: 480 - 2280 * 0.5 = -660, 320 - 1444 * 0.5 = -402.
  expect(centerViewportOnNode(offScreenNode, { x: 100, y: 200, zoom: 0.5 }, { width: 960, height: 640 })).toEqual({
    x: -660,
    y: -402,
    zoom: 0.5,
  });

  // Negative world coordinates: center (-420, -256), target center (480, 320), zoom 1.5 -> (1110, 704).
  const negativeNode = createNode('negative', { x: -500, y: -300, width: 160, height: 88 });
  expect(centerViewportOnNode(negativeNode, { x: -40, y: 20, zoom: 1.5 }, { width: 960, height: 640 })).toEqual({
    x: 1110,
    y: 704,
    zoom: 1.5,
  });

  // Missing size treated as 0.
  const unsizedNode = createNode('unsized', { x: -10, y: -20 });
  expect(centerViewportOnNode(unsizedNode, { x: 40, y: 50, zoom: 1 }, { width: 400, height: 300 })).toEqual({
    x: 210,
    y: 170,
    zoom: 1,
  });
});

test('locateNode updates Session Selection and Viewport without modifying Document or History, and search reflects renames and deletions', async () => {
  const runtime = await setupRuntime();
  try {
    const nearId = nodeId('dup-a');
    const farId = nodeId('dup-b');
    const edge = edgeId('e1');
    runtime.kernel.transact((tx) => {
      tx.nodes.add(
        createNode('dup-a', {
          x: 80,
          y: 100,
          width: 160,
          height: 88,
          data: Object.freeze({ label: 'Approval Gate', tags: Object.freeze([]) }),
        }),
      );
      tx.nodes.add(
        createNode('dup-b', {
          x: 2200,
          y: 1400,
          width: 160,
          height: 88,
          data: Object.freeze({ label: 'Approval Gate', tags: Object.freeze([]) }),
        }),
      );
      tx.edges.add({
        id: edge,
        type: 'flow',
        source: { nodeId: nearId },
        target: { nodeId: farId },
        data: null,
      });
    });

    // Establish initial non-default selection and zoom (with clean history check baseline).
    runtime.session.setSelection({ nodeIds: [nearId], edgeIds: [edge] });
    runtime.session.setViewport({ x: 35, y: -15, zoom: 1.25 });

    const beforeView = runtime.kernel.read();
    const beforeHistory = runtime.history.getSnapshot();

    // Locate the off-screen duplicate node.
    const located = locateNode(runtime, { width: 960, height: 640 }, farId);
    expect(located).toBe(true);

    // Selection switches solely to farId; Viewport centers farId while preserving zoom = 1.25.
    const sessionAfter = runtime.session.getSnapshot();
    expect(sessionAfter.selection).toEqual({ nodeIds: [farId], edgeIds: [] });
    // Target center (480, 320), farId center (2280, 1444): 480 - 2280 * 1.25 = -2370, 320 - 1444 * 1.25 = -1485.
    expect(sessionAfter.viewport).toEqual({ x: -2370, y: -1485, zoom: 1.25 });

    // Document revision and History snapshot are strictly untouched.
    expect(runtime.kernel.read()).toBe(beforeView);
    expect(runtime.kernel.read().snapshot.revision).toBe(beforeView.snapshot.revision);
    expect(runtime.history.getSnapshot()).toBe(beforeHistory);

    // Prove our observation detects real Document/History mutations when a rename occurs,
    // and verify search results reflect the rename immediately.
    const farNode = runtime.kernel.read().query.getNode(farId)!;
    await runtime.commands.execute(updateNodeDataCommand, {
      expectedNode: farNode,
      data: Object.freeze({ label: 'Final Signoff', tags: Object.freeze([]) }),
    });
    expect(runtime.kernel.read().snapshot.revision).toBe(beforeView.snapshot.revision + 1);
    expect(runtime.history.getSnapshot().canUndo).toBe(true);
    expect(searchNodesByTitle(runtime.kernel.read().snapshot.nodes, 'approval')).toEqual([
      { id: nearId, title: 'Approval Gate' },
    ]);
    expect(searchNodesByTitle(runtime.kernel.read().snapshot.nodes, 'signoff')).toEqual([
      { id: farId, title: 'Final Signoff' },
    ]);

    // Deleting the remaining node drops it from search results, and locating a deleted ID is a safe no-op.
    runtime.kernel.transact((tx) => {
      tx.edges.remove(edge);
      tx.nodes.remove(nearId);
    });
    expect(searchNodesByTitle(runtime.kernel.read().snapshot.nodes, 'approval')).toEqual([]);

    const sessionBeforeMissing = runtime.session.getSnapshot();
    expect(locateNode(runtime, { width: 960, height: 640 }, nearId)).toBe(false);
    expect(runtime.session.getSnapshot()).toBe(sessionBeforeMissing);
  } finally {
    await runtime.host.dispose();
  }
});

test('locateNode leaves Session Selection and Viewport unchanged when Viewport validation fails', async () => {
  const runtime = await setupRuntime();
  try {
    const selectedId = nodeId('selected');
    const targetId = nodeId('target');
    const overflowId = nodeId('overflow');
    runtime.kernel.transact((tx) => {
      tx.nodes.add(createNode('selected', { x: 80, y: 100, width: 160, height: 88 }));
      tx.nodes.add(createNode('target', { x: 2200, y: 1400, width: 160, height: 88 }));
      tx.nodes.add(createNode('overflow', { x: Number.MAX_VALUE / 1.5, y: 0 }));
    });

    runtime.session.setSelection({ nodeIds: [selectedId], edgeIds: [] });
    runtime.session.setViewport({ x: 24, y: -12, zoom: 2 });
    const beforeInvalidSize = runtime.session.getSnapshot();

    // Non-finite target size rejects with INVALID_VIEWPORT and does not partially mutate Selection.
    let invalidSizeError: unknown;
    try {
      locateNode(runtime, { width: Number.NaN, height: 640 }, targetId);
    } catch (error) {
      invalidSizeError = error;
    }
    expect(invalidSizeError).toBeInstanceOf(SessionError);
    expect(invalidSizeError).toMatchObject({ code: 'INVALID_VIEWPORT' });
    expect(runtime.session.getSnapshot()).toBe(beforeInvalidSize);

    // Overflowing center * zoom rejects with INVALID_VIEWPORT and preserves both Selection and Viewport.
    let overflowError: unknown;
    try {
      locateNode(runtime, { width: 960, height: 640 }, overflowId);
    } catch (error) {
      overflowError = error;
    }
    expect(overflowError).toBeInstanceOf(SessionError);
    expect(overflowError).toMatchObject({ code: 'INVALID_VIEWPORT' });
    expect(runtime.session.getSnapshot()).toBe(beforeInvalidSize);
  } finally {
    await runtime.host.dispose();
  }
});
