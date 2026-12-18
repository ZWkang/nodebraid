import { expect, test } from 'bun:test';

import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';
import { createLayoutInput } from '@nodebraid/layout-api';
import { registerFullLayoutProviderContract } from '../../../tests/layout-provider-contract';

import { dagreLayoutEngine } from '../src';

test('Dagre computes deterministic top-left world positions for a full Layout Input', async () => {
  const alphaId = nodeId('alpha');
  const betaId = nodeId('beta');
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    for (const id of [alphaId, betaId]) {
      transaction.nodes.add({
        id,
        type: 'task',
        position: { x: 999, y: 999 },
        size: { width: 100, height: 40 },
        data: null,
      });
    }
    transaction.edges.add({
      id: edgeId('alpha-beta'),
      type: 'flow',
      source: { nodeId: alphaId },
      target: { nodeId: betaId },
      data: null,
    });
  });
  const input = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });

  const proposal = await dagreLayoutEngine.compute(
    input,
    {
      direction: 'LR',
      nodeSpacing: 20,
      edgeSpacing: 10,
      rankSpacing: 50,
      marginX: 0,
      marginY: 0,
    },
    { signal: new AbortController().signal },
  );

  expect(proposal).toEqual({
    sourceRevision: 1,
    positions: [
      { id: alphaId, position: { x: 0, y: 0 } },
      { id: betaId, position: { x: 150, y: 0 } },
    ],
  });
});

registerFullLayoutProviderContract({
  name: 'Dagre',
  engine: dagreLayoutEngine,
  config: {},
  capabilities: {
    incremental: false,
    fixedNodes: false,
    selfLoops: true,
    nested: false,
    subset: true,
    ports: false,
    edgeRouting: true,
  },
});

test('Dagre preserves every edge constraint when opaque IDs contain graphlib delimiters', async () => {
  const kernel = createCanvasKernel();
  const sourceId = nodeId('A');
  const targetIds = [nodeId('B'), nodeId('B\u0001D')];
  kernel.transact((transaction) => {
    for (const id of [sourceId, ...targetIds]) {
      transaction.nodes.add({
        id,
        type: 'task',
        position: { x: 0, y: 0 },
        size: { width: 100, height: 40 },
        data: null,
      });
    }
    for (const [index, id] of [edgeId('D\u0001E'), edgeId('E')].entries()) {
      transaction.edges.add({
        id,
        type: 'flow',
        source: { nodeId: sourceId },
        target: { nodeId: targetIds[index]! },
        data: null,
      });
    }
  });
  const proposal = await dagreLayoutEngine.compute(
    createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] }),
    { direction: 'LR', rankSpacing: 50 },
    { signal: new AbortController().signal },
  );
  const source = proposal.positions.find((position) => position.id === sourceId)!;
  expect(proposal.positions.map((position) => position.id)).toEqual([sourceId, ...targetIds]);
  for (const id of targetIds) {
    const target = proposal.positions.find((position) => position.id === id)!;
    expect(target.position.x - source.position.x).toBeGreaterThanOrEqual(150);
  }
});

test('Dagre rejects a non-finite Provider configuration before layout', async () => {
  const input = createLayoutInput(createCanvasKernel().read(), { mode: 'full', fixedNodeIds: [] });

  let error: unknown;
  try {
    await dagreLayoutEngine.compute(input, { nodeSpacing: Number.NaN }, { signal: new AbortController().signal });
  } catch (reason) {
    error = reason;
  }

  expect({ type: error?.constructor.name, message: (error as Error | undefined)?.message }).toEqual({
    type: 'RangeError',
    message: 'Dagre nodeSpacing must be a finite non-negative number.',
  });
});

test('Dagre rejects non-object, null, array, and null-field configs without reading later getters', async () => {
  const input = createLayoutInput(createCanvasKernel().read(), { mode: 'full', fixedNodeIds: [] });
  const context = { signal: new AbortController().signal };

  for (const invalidConfig of [undefined, null, 42, 'bad', []]) {
    await expect(dagreLayoutEngine.compute(input, invalidConfig as never, context)).rejects.toBeInstanceOf(TypeError);
  }

  await expect(dagreLayoutEngine.compute(input, { direction: null as never }, context)).rejects.toBeInstanceOf(
    TypeError,
  );
  for (const field of ['nodeSpacing', 'edgeSpacing', 'rankSpacing', 'marginX', 'marginY'] as const) {
    await expect(dagreLayoutEngine.compute(input, { [field]: null as never }, context)).rejects.toBeInstanceOf(
      RangeError,
    );
  }

  let readLater = false;
  await expect(
    dagreLayoutEngine.compute(
      input,
      {
        direction: 'INVALID' as never,
        get nodeSpacing(): number {
          readLater = true;
          return 10;
        },
      },
      context,
    ),
  ).rejects.toBeInstanceOf(TypeError);
  expect(readLater).toBeFalse();

  const reads = {
    direction: 0,
    nodeSpacing: 0,
    edgeSpacing: 0,
    rankSpacing: 0,
    marginX: 0,
    marginY: 0,
  };
  await dagreLayoutEngine.compute(
    input,
    {
      get direction() {
        reads.direction += 1;
        return 'LR' as const;
      },
      get nodeSpacing() {
        reads.nodeSpacing += 1;
        return 20;
      },
      get edgeSpacing() {
        reads.edgeSpacing += 1;
        return 10;
      },
      get rankSpacing() {
        reads.rankSpacing += 1;
        return 50;
      },
      get marginX() {
        reads.marginX += 1;
        return 0;
      },
      get marginY() {
        reads.marginY += 1;
        return 0;
      },
    },
    context,
  );
  expect(reads).toEqual({
    direction: 1,
    nodeSpacing: 1,
    edgeSpacing: 1,
    rankSpacing: 1,
    marginX: 1,
    marginY: 1,
  });
});

test.each(['TB', 'BT', 'LR', 'RL'] as const)(
  'Dagre computes finite deterministic positions for zero-rank-extent Nodes with zero/sub-ULP rankSpacing and large margins (%s)',
  async (direction) => {
    const horizontal = direction === 'LR' || direction === 'RL';
    const zeroRankSize = horizontal ? { width: 0, height: 40 } : { width: 40, height: 0 };
    const a = nodeId('zero-a');
    const b = nodeId('normal-b');
    const c = nodeId('zero-c');
    const kernel = createCanvasKernel();
    kernel.transact((transaction) => {
      transaction.nodes.add({
        id: a,
        type: 'task',
        position: { x: 0, y: 0 },
        size: zeroRankSize,
        data: null,
      });
      transaction.nodes.add({
        id: b,
        type: 'task',
        position: { x: 0, y: 0 },
        size: { width: 100, height: 100 },
        data: null,
      });
      transaction.nodes.add({
        id: c,
        type: 'task',
        position: { x: 0, y: 0 },
        size: { width: 0, height: 0 },
        data: null,
      });
      transaction.edges.add({
        id: edgeId('e1'),
        type: 'flow',
        source: { nodeId: a },
        target: { nodeId: b },
        data: null,
      });
      transaction.edges.add({
        id: edgeId('e2'),
        type: 'flow',
        source: { nodeId: b },
        target: { nodeId: c },
        data: null,
      });
    });
    const input = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });
    const context = { signal: new AbortController().signal };

    for (const config of [
      { direction, rankSpacing: 0 },
      { direction, rankSpacing: 0, ...(horizontal ? { marginX: 1e7 } : { marginY: 1e7 }) },
      { direction, rankSpacing: Number.MIN_VALUE },
      { direction, rankSpacing: 1e-20 },
    ]) {
      const first = await dagreLayoutEngine.compute(input, config, context);
      const second = await dagreLayoutEngine.compute(input, config, context);

      expect(first).toEqual(second);
      expect(first.positions).toHaveLength(3);
      expect(
        first.positions.every(({ position }) => Number.isFinite(position.x) && Number.isFinite(position.y)),
      ).toBeTrue();
    }
  },
);

test('Dagre subset layout anchors to the original subset bounding box and emits shifted interior waypoints', async () => {
  const a = nodeId('a');
  const b = nodeId('b');
  const c = nodeId('c');
  const outside = nodeId('outside');
  const ab = edgeId('ab');
  const bc = edgeId('bc');
  const ac = edgeId('ac');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 400, y: 300 }, size: { width: 100, height: 40 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 650, y: 250 }, size: { width: 100, height: 40 }, data: null });
    tx.nodes.add({ id: c, type: 'task', position: { x: 500, y: 420 }, size: { width: 100, height: 40 }, data: null });
    tx.nodes.add({
      id: outside,
      type: 'task',
      position: { x: 50, y: 50 },
      size: { width: 100, height: 40 },
      data: null,
    });
    tx.edges.add({ id: ab, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
    tx.edges.add({ id: bc, type: 'flow', source: { nodeId: b }, target: { nodeId: c }, data: null });
    tx.edges.add({ id: ac, type: 'flow', source: { nodeId: a }, target: { nodeId: c }, data: null });
  });

  const subsetInput = createLayoutInput(kernel.read(), {
    mode: 'full',
    fixedNodeIds: [],
    nodeIds: [a, b, c],
  });
  const proposal = await dagreLayoutEngine.compute(
    subsetInput,
    { direction: 'LR', emitWaypoints: true },
    { signal: new AbortController().signal },
  );

  expect(proposal.positions.map((p) => p.id)).toEqual([a, b, c]);
  const minX = Math.min(...proposal.positions.map((p) => p.position.x));
  const minY = Math.min(...proposal.positions.map((p) => p.position.y));
  expect(minX).toBeCloseTo(400, 6);
  expect(minY).toBeCloseTo(250, 6);
  expect(proposal.edgeWaypoints).toBeDefined();
  expect(proposal.edgeWaypoints!.map((e) => e.id)).toEqual([ab, ac, bc]);
  const acWaypoints = proposal.edgeWaypoints!.find((e) => e.id === ac)!.waypoints;
  expect(acWaypoints.length).toBeGreaterThan(0);
  for (const pt of acWaypoints) {
    expect(pt.x).toBeGreaterThanOrEqual(400);
    expect(Number.isFinite(pt.y)).toBeTrue();
  }

  // Re-running with applied positions is idempotent (same bounding box anchor).
  kernel.transact((tx) => {
    for (const pos of proposal.positions) {
      tx.nodes.replace(pos.id, { ...tx.query.getNode(pos.id)!, position: pos.position });
    }
  });
  const repeat = await dagreLayoutEngine.compute(
    createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [], nodeIds: [a, b, c] }),
    { direction: 'LR', emitWaypoints: true },
    { signal: new AbortController().signal },
  );
  expect(repeat.positions).toEqual(proposal.positions);
  expect(repeat.edgeWaypoints).toEqual(proposal.edgeWaypoints);
});

test('Dagre rejects nested graphs, port-aware inputs, and non-boolean emitWaypoints', async () => {
  const parent = nodeId('parent');
  const child = nodeId('child');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({
      id: parent,
      type: 'group',
      position: { x: 0, y: 0 },
      size: { width: 200, height: 120 },
      data: null,
    });
    tx.nodes.add({
      id: child,
      type: 'task',
      position: { x: 20, y: 20 },
      size: { width: 80, height: 40 },
      parentId: parent,
      data: null,
    });
  });
  const nestedInput = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });
  await expect(
    dagreLayoutEngine.compute(nestedInput, {}, { signal: new AbortController().signal }),
  ).rejects.toMatchObject({
    code: 'UNSUPPORTED_FEATURE',
    details: { feature: 'nested', providerId: 'dagre' },
  });

  const portInput = createLayoutInput(kernel.read(), {
    mode: 'full',
    fixedNodeIds: [],
    nodeIds: [parent],
    ports: { [parent]: [{ id: 'out', side: 'right' }] },
  });
  await expect(
    dagreLayoutEngine.compute(portInput, {}, { signal: new AbortController().signal }),
  ).rejects.toMatchObject({
    code: 'UNSUPPORTED_FEATURE',
    details: { feature: 'ports', providerId: 'dagre' },
  });

  const flatInput = createLayoutInput(createCanvasKernel().read(), { mode: 'full', fixedNodeIds: [] });
  for (const invalidEmitWaypoints of ['yes', null, 1]) {
    await expect(
      dagreLayoutEngine.compute(
        flatInput,
        { emitWaypoints: invalidEmitWaypoints as never },
        { signal: new AbortController().signal },
      ),
    ).rejects.toBeInstanceOf(TypeError);
  }
});
