import { expect, test } from 'bun:test';

import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';
import { createLayoutInput, LayoutError } from '@nodebraid/layout-api';

import { createElkLayoutEngine, elkLayoutEngine, type ElkGraphLike } from '../src';

test('ELK Stress keeps Fixed Nodes and their connected layout in absolute world coordinates', async () => {
  const leftId = nodeId('left');
  const movableId = nodeId('movable');
  const rightId = nodeId('right');
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    for (const [id, position] of [
      [leftId, { x: 100, y: 100 }],
      [movableId, { x: 250, y: 260 }],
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
    transaction.edges.add({
      id: edgeId('left-movable'),
      type: 'flow',
      source: { nodeId: leftId },
      target: { nodeId: movableId },
      data: null,
    });
    transaction.edges.add({
      id: edgeId('movable-right'),
      type: 'flow',
      source: { nodeId: movableId },
      target: { nodeId: rightId },
      data: null,
    });
  });
  const input = createLayoutInput(kernel.read(), {
    mode: 'full',
    fixedNodeIds: [leftId, rightId],
  });

  const proposal = await elkLayoutEngine.compute(
    input,
    { algorithm: 'stress', padding: 0, randomSeed: 1 },
    { signal: new AbortController().signal },
  );
  const positions = new Map(proposal.positions.map((position) => [position.id, position.position]));

  expect(positions.get(leftId)).toEqual({ x: 100, y: 100 });
  expect(positions.get(rightId)).toEqual({ x: 400, y: 100 });
  expect(Math.abs(positions.get(movableId)!.y - 100)).toBeLessThan(160);

  const offset = { x: 1000, y: -700 };
  kernel.transact((transaction) => {
    for (const node of input.nodes) {
      transaction.nodes.replace(node.id, {
        ...transaction.query.getNode(node.id)!,
        position: { x: node.position.x + offset.x, y: node.position.y + offset.y },
      });
    }
  });
  const translated = await elkLayoutEngine.compute(
    createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [leftId, rightId] }),
    { algorithm: 'stress', padding: 0, randomSeed: 1 },
    { signal: new AbortController().signal },
  );
  const moved = translated.positions.find(({ id }) => id === movableId)!.position;
  expect(moved.x).toBeCloseTo(positions.get(movableId)!.x + offset.x, 6);
  expect(moved.y).toBeCloseTo(positions.get(movableId)!.y + offset.y, 6);
});

test('ELK Stress incremental layout uses current positions as a deterministic soft constraint', async () => {
  const alphaId = nodeId('alpha');
  const betaId = nodeId('beta');
  const gammaId = nodeId('gamma');
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    for (const [id, position] of [
      [alphaId, { x: 500, y: 300 }],
      [betaId, { x: 650, y: 450 }],
      [gammaId, { x: 800, y: 300 }],
    ] as const) {
      transaction.nodes.add({
        id,
        type: 'task',
        position,
        size: { width: 80, height: 40 },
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
    transaction.edges.add({
      id: edgeId('beta-gamma'),
      type: 'flow',
      source: { nodeId: betaId },
      target: { nodeId: gammaId },
      data: null,
    });
  });
  const fullInput = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });
  const incrementalInput = createLayoutInput(kernel.read(), { mode: 'incremental', fixedNodeIds: [] });
  const config = { algorithm: 'stress' as const, padding: 0, randomSeed: 1 };
  const context = { signal: new AbortController().signal };

  const [full, incremental, repeated] = await Promise.all([
    elkLayoutEngine.compute(fullInput, config, context),
    elkLayoutEngine.compute(incrementalInput, config, context),
    elkLayoutEngine.compute(incrementalInput, config, context),
  ]);
  const sourcePositions = new Map(incrementalInput.nodes.map((node) => [node.id, node.position]));
  const movement = (positions: typeof full.positions) =>
    positions.reduce((total, result) => {
      const source = sourcePositions.get(result.id)!;
      return total + Math.abs(result.position.x - source.x) + Math.abs(result.position.y - source.y);
    }, 0);

  expect(movement(incremental.positions)).toBeGreaterThan(0);
  expect(movement(incremental.positions)).toBeLessThan(movement(full.positions));
  expect(incremental).toEqual(repeated);
});

test('ELK rejects incremental and Fixed Node requests for unproven algorithms', async () => {
  const taskId = nodeId('task');
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: taskId,
      type: 'task',
      position: { x: 100, y: 100 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  const inputs = [
    createLayoutInput(kernel.read(), { mode: 'incremental', fixedNodeIds: [] }),
    createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [taskId] }),
  ];
  const errors = [];
  for (const input of inputs) {
    try {
      await elkLayoutEngine.compute(input, { algorithm: 'layered' }, { signal: new AbortController().signal });
      errors.push(undefined);
    } catch (reason) {
      const error = reason as LayoutError;
      errors.push({ code: error.code, details: error.details });
    }
  }

  expect(errors).toEqual([
    {
      code: 'UNSUPPORTED_FEATURE',
      details: { feature: 'incremental', providerId: 'elk' },
    },
    {
      code: 'UNSUPPORTED_FEATURE',
      details: { feature: 'fixedNodes', providerId: 'elk' },
    },
  ]);
});

test('ELK avoids finite coordinate overflow across subset, incremental, and fixed-node world translations', async () => {
  // 1. Real ELK layered subset layout with extreme and normal anchors under padding = 1e308 stays finite and exact.
  const a = nodeId('a');
  const b = nodeId('b');
  const c = nodeId('c');
  const outside = nodeId('outside');
  for (const anchorX of [-1e308, -7e307, 100]) {
    const subsetKernel = createCanvasKernel();
    subsetKernel.transact((tx) => {
      tx.nodes.add({
        id: a,
        type: 'task',
        position: { x: anchorX, y: 0 },
        size: { width: 100, height: 50 },
        data: null,
      });
      tx.nodes.add({
        id: outside,
        type: 'task',
        position: { x: 0, y: 0 },
        size: { width: 100, height: 50 },
        data: null,
      });
    });
    const subsetProposal = await elkLayoutEngine.compute(
      createLayoutInput(subsetKernel.read(), { mode: 'full', fixedNodeIds: [], nodeIds: [a] }),
      { algorithm: 'layered', padding: 1e308, emitWaypoints: true },
      { signal: new AbortController().signal },
    );
    expect(subsetProposal.positions).toEqual([{ id: a, position: { x: anchorX, y: 0 } }]);
  }

  // 2. Real ELK stress incremental layout with 3 nodes and padding = 1e308 / Number.MAX_VALUE avoids overflow and preserves centroid.
  const incKernel = createCanvasKernel();
  incKernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 100, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.nodes.add({ id: c, type: 'task', position: { x: 200, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.edges.add({ id: edgeId('e1'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
    tx.edges.add({ id: edgeId('e2'), type: 'flow', source: { nodeId: b }, target: { nodeId: c }, data: null });
  });
  for (const padding of [1e308, Number.MAX_VALUE]) {
    const incProposal = await elkLayoutEngine.compute(
      createLayoutInput(incKernel.read(), { mode: 'incremental', fixedNodeIds: [] }),
      { algorithm: 'stress', padding },
      { signal: new AbortController().signal },
    );
    expect(incProposal.positions).toHaveLength(3);
    expect(
      incProposal.positions.every(({ position }) => Number.isFinite(position.x) && Number.isFinite(position.y)),
    ).toBeTrue();
    const meanX =
      incProposal.positions.reduce((sum, entry) => sum + entry.position.x, 0) / incProposal.positions.length;
    expect(meanX).toBeCloseTo(100, 6);
  }

  // 3. Real and mocked fixed-node component translation stays exact under large padding and opposite-sign anchors.
  for (const anchorX of [100, -100, -7e307]) {
    const realFixedKernel = createCanvasKernel();
    realFixedKernel.transact((tx) => {
      tx.nodes.add({
        id: a,
        type: 'task',
        position: { x: anchorX, y: 0 },
        size: { width: 100, height: 50 },
        data: null,
      });
    });
    const realFixedProposal = await elkLayoutEngine.compute(
      createLayoutInput(realFixedKernel.read(), { mode: 'full', fixedNodeIds: [a] }),
      { algorithm: 'stress', padding: 1e308 },
      { signal: new AbortController().signal },
    );
    expect(realFixedProposal.positions).toEqual([{ id: a, position: { x: anchorX, y: 0 } }]);
  }

  const fixedEngine = createElkLayoutEngine({
    id: 'elk-fixed-extreme',
    elkFactory: async () => ({
      async layout(graph: ElkGraphLike): Promise<ElkGraphLike> {
        return {
          ...graph,
          children: (graph.children ?? []).map((child, index) => ({
            ...child,
            x: 1e308,
            y: index * 100,
          })),
        };
      },
    }),
  });
  for (const anchorX of [-1e308, -7e307]) {
    const fixedKernel = createCanvasKernel();
    fixedKernel.transact((tx) => {
      tx.nodes.add({
        id: a,
        type: 'task',
        position: { x: anchorX, y: 0 },
        size: { width: 100, height: 50 },
        data: null,
      });
      tx.nodes.add({
        id: b,
        type: 'task',
        position: { x: anchorX, y: 100 },
        size: { width: 100, height: 50 },
        data: null,
      });
      tx.edges.add({ id: edgeId('e1'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
    });
    const fixedProposal = await fixedEngine.compute(
      createLayoutInput(fixedKernel.read(), { mode: 'full', fixedNodeIds: [a] }),
      { algorithm: 'stress' },
      { signal: new AbortController().signal },
    );
    expect(fixedProposal.positions).toEqual([
      { id: a, position: { x: anchorX, y: 0 } },
      { id: b, position: { x: anchorX, y: 100 } },
    ]);
  }

  // 4. Layered subset edge waypoints (top-level and nested compound containers) stay finite and preserve fractional precision.
  const parent = nodeId('parent');
  const nestedOverflowKernel = createCanvasKernel();
  nestedOverflowKernel.transact((tx) => {
    tx.nodes.add({
      id: parent,
      type: 'group',
      position: { x: 0, y: 0 },
      size: { width: 400, height: 300 },
      data: null,
    });
    tx.nodes.add({
      id: a,
      parentId: parent,
      type: 'task',
      position: { x: 10, y: 10 },
      size: { width: 0.8e308, height: 50 },
      data: null,
    });
    tx.nodes.add({
      id: b,
      parentId: parent,
      type: 'task',
      position: { x: 10, y: 100 },
      size: { width: 0.8e308, height: 50 },
      data: null,
    });
    tx.nodes.add({
      id: c,
      parentId: parent,
      type: 'task',
      position: { x: 10, y: 200 },
      size: { width: 0.8e308, height: 50 },
      data: null,
    });
    tx.nodes.add({ id: outside, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.edges.add({ id: edgeId('ab'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
    tx.edges.add({ id: edgeId('bc'), type: 'flow', source: { nodeId: b }, target: { nodeId: c }, data: null });
    tx.edges.add({ id: edgeId('ac'), type: 'flow', source: { nodeId: a }, target: { nodeId: c }, data: null });
  });
  const nestedOverflowProposal = await elkLayoutEngine.compute(
    createLayoutInput(nestedOverflowKernel.read(), { mode: 'full', fixedNodeIds: [], nodeIds: [parent, a, b, c] }),
    { algorithm: 'layered', padding: 1e308, emitWaypoints: true },
    { signal: new AbortController().signal },
  );
  expect(nestedOverflowProposal.edgeWaypoints).toBeDefined();
  expect(nestedOverflowProposal.edgeWaypoints!.some((edge) => edge.waypoints.length > 0)).toBeTrue();
  for (const edge of nestedOverflowProposal.edgeWaypoints!) {
    for (const pt of edge.waypoints) {
      expect(Number.isFinite(pt.x)).toBeTrue();
      expect(Number.isFinite(pt.y)).toBeTrue();
    }
  }

  const nestedPrecisionKernel = createCanvasKernel();
  nestedPrecisionKernel.transact((tx) => {
    tx.nodes.add({
      id: parent,
      type: 'group',
      position: { x: 0, y: 0 },
      size: { width: 400, height: 300 },
      data: null,
    });
    tx.nodes.add({
      id: a,
      parentId: parent,
      type: 'task',
      position: { x: 10, y: 10 },
      size: { width: 100.25, height: 50.5 },
      data: null,
    });
    tx.nodes.add({
      id: b,
      parentId: parent,
      type: 'task',
      position: { x: 10, y: 100 },
      size: { width: 100.25, height: 50.5 },
      data: null,
    });
    tx.nodes.add({
      id: c,
      parentId: parent,
      type: 'task',
      position: { x: 10, y: 200 },
      size: { width: 100.25, height: 50.5 },
      data: null,
    });
    tx.nodes.add({ id: outside, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.edges.add({ id: edgeId('ab'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
    tx.edges.add({ id: edgeId('bc'), type: 'flow', source: { nodeId: b }, target: { nodeId: c }, data: null });
    tx.edges.add({ id: edgeId('ac'), type: 'flow', source: { nodeId: a }, target: { nodeId: c }, data: null });
  });
  const nestedZeroPadding = await elkLayoutEngine.compute(
    createLayoutInput(nestedPrecisionKernel.read(), { mode: 'full', fixedNodeIds: [], nodeIds: [parent, a, b, c] }),
    { algorithm: 'layered', padding: 0, emitWaypoints: true },
    { signal: new AbortController().signal },
  );
  const nestedLargePadding = await elkLayoutEngine.compute(
    createLayoutInput(nestedPrecisionKernel.read(), { mode: 'full', fixedNodeIds: [], nodeIds: [parent, a, b, c] }),
    { algorithm: 'layered', padding: 1e16, emitWaypoints: true },
    { signal: new AbortController().signal },
  );
  expect(nestedLargePadding.edgeWaypoints).toEqual(nestedZeroPadding.edgeWaypoints);
  expect(
    nestedLargePadding.edgeWaypoints!.some((edge) =>
      edge.waypoints.some((pt) => !Number.isInteger(pt.x) || !Number.isInteger(pt.y)),
    ),
  ).toBeTrue();

  const waypointEngine = createElkLayoutEngine({
    id: 'elk-subset-waypoints-extreme',
    elkFactory: async () => ({
      async layout(graph: ElkGraphLike): Promise<ElkGraphLike> {
        return {
          ...graph,
          children: (graph.children ?? []).map((child, index) => ({
            ...child,
            x: 1e308,
            y: index * 100,
          })),
          edges: (graph.edges ?? []).map((edge) => ({
            ...edge,
            sections: [
              {
                startPoint: { x: 1e308, y: 25 },
                bendPoints: [{ x: 1e308, y: 60 }],
                endPoint: { x: 1e308, y: 100 },
              },
            ],
          })),
        };
      },
    }),
  });
  const wpKernel = createCanvasKernel();
  wpKernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: -1e308, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.nodes.add({
      id: b,
      type: 'task',
      position: { x: -1e308, y: 100 },
      size: { width: 100, height: 50 },
      data: null,
    });
    tx.nodes.add({ id: outside, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.edges.add({ id: edgeId('e1'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
  });
  const wpProposal = await waypointEngine.compute(
    createLayoutInput(wpKernel.read(), { mode: 'full', fixedNodeIds: [], nodeIds: [a, b] }),
    { algorithm: 'layered', emitWaypoints: true },
    { signal: new AbortController().signal },
  );
  expect(wpProposal.positions).toEqual([
    { id: a, position: { x: -1e308, y: 0 } },
    { id: b, position: { x: -1e308, y: 100 } },
  ]);
  expect(wpProposal.edgeWaypoints).toEqual([{ id: edgeId('e1'), waypoints: [{ x: -1e308, y: 60 }] }]);
});

test('ELK Stress bounds iterationLimit when large coordinates or sizes overflow ELK stress energy', async () => {
  const a = nodeId('stress-a');
  const b = nodeId('stress-b');
  const c = nodeId('stress-c');

  // 1. Fixed nodes separated by 2e154 (dist^2 overflows Infinity) complete promptly with finite deterministic positions.
  const farFixedKernel = createCanvasKernel();
  farFixedKernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 2e154, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.nodes.add({ id: c, type: 'task', position: { x: 1e154, y: 100 }, size: { width: 100, height: 50 }, data: null });
    tx.edges.add({ id: edgeId('e1'), type: 'flow', source: { nodeId: a }, target: { nodeId: c }, data: null });
    tx.edges.add({ id: edgeId('e2'), type: 'flow', source: { nodeId: c }, target: { nodeId: b }, data: null });
  });
  const farFixedProposal = await elkLayoutEngine.compute(
    createLayoutInput(farFixedKernel.read(), { mode: 'full', fixedNodeIds: [a, b] }),
    { algorithm: 'stress', randomSeed: 1 },
    { signal: new AbortController().signal },
  );
  const farFixedPositions = new Map(farFixedProposal.positions.map((entry) => [entry.id, entry.position]));
  expect(farFixedPositions.get(a)).toEqual({ x: 0, y: 0 });
  expect(farFixedPositions.get(b)).toEqual({ x: 2e154, y: 0 });
  const cPos = farFixedPositions.get(c)!;
  expect(Number.isFinite(cPos.x) && Number.isFinite(cPos.y)).toBeTrue();
  expect(Math.abs(cPos.x - 1e154) / 1e154).toBeLessThan(1e-12);
  expect(cPos.y).toBe(0);

  // 2. Fixed nodes with huge node size (center separation > 1.34e154) also complete promptly instead of spinning.
  const hugeSizeKernel = createCanvasKernel();
  hugeSizeKernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 4e154, height: 50 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.nodes.add({ id: c, type: 'task', position: { x: 0, y: 100 }, size: { width: 100, height: 50 }, data: null });
    tx.edges.add({ id: edgeId('e1'), type: 'flow', source: { nodeId: a }, target: { nodeId: c }, data: null });
    tx.edges.add({ id: edgeId('e2'), type: 'flow', source: { nodeId: c }, target: { nodeId: b }, data: null });
  });
  const hugeSizeProposal = await elkLayoutEngine.compute(
    createLayoutInput(hugeSizeKernel.read(), { mode: 'full', fixedNodeIds: [a, b] }),
    { algorithm: 'stress', randomSeed: 1 },
    { signal: new AbortController().signal },
  );
  expect(hugeSizeProposal.positions).toHaveLength(3);
  for (const entry of hugeSizeProposal.positions) {
    expect(Number.isFinite(entry.position.x) && Number.isFinite(entry.position.y)).toBeTrue();
  }

  // 3. Spanning ±1e308 fixed nodes complete promptly with structured LayoutError('INVALID_PROPOSAL') rather than hanging.
  const spanningFixedKernel = createCanvasKernel();
  spanningFixedKernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: -1e308, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 1e308, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.nodes.add({ id: c, type: 'task', position: { x: 0, y: 100 }, size: { width: 100, height: 50 }, data: null });
    tx.edges.add({ id: edgeId('e1'), type: 'flow', source: { nodeId: a }, target: { nodeId: c }, data: null });
    tx.edges.add({ id: edgeId('e2'), type: 'flow', source: { nodeId: c }, target: { nodeId: b }, data: null });
  });
  let spanningError: unknown;
  try {
    await elkLayoutEngine.compute(
      createLayoutInput(spanningFixedKernel.read(), { mode: 'full', fixedNodeIds: [a, b] }),
      { algorithm: 'stress', randomSeed: 1 },
      { signal: new AbortController().signal },
    );
  } catch (error) {
    spanningError = error;
  }
  expect(spanningError).toBeDefined();
  expect((spanningError as LayoutError).code).toBe('INVALID_PROPOSAL');

  // 4. Normal-range stress inputs do not inject iterationLimit, preserving full ELK convergence behavior.
  const capturedOptions: Array<Record<string, string> | undefined> = [];
  const spyEngine = createElkLayoutEngine({
    id: 'elk-stress-options-spy',
    elkFactory: async () => ({
      async layout(graph: ElkGraphLike): Promise<ElkGraphLike> {
        capturedOptions.push(graph.layoutOptions);
        return graph;
      },
    }),
  });
  const normalKernel = createCanvasKernel();
  normalKernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 200, y: 0 }, size: { width: 80, height: 40 }, data: null });
    tx.edges.add({ id: edgeId('e1'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
  });
  await spyEngine.compute(
    createLayoutInput(normalKernel.read(), { mode: 'incremental', fixedNodeIds: [] }),
    { algorithm: 'stress', randomSeed: 1 },
    { signal: new AbortController().signal },
  );
  expect(capturedOptions[0]?.['org.eclipse.elk.stress.iterationLimit']).toBeUndefined();
});

test('ELK stress fixedComponentTranslation uses scale-aware tolerance for large coordinates/padding while still rejecting true drift', async () => {
  const a = nodeId('a');
  const b = nodeId('b');
  const c = nodeId('c');

  // 1. Connected fixed nodes spanning -5e9 introduce ~5.7e-7 float64 shift rounding in ELK and must succeed.
  const largeCoordKernel = createCanvasKernel();
  largeCoordKernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 0.1, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 100.2, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.nodes.add({ id: c, type: 'task', position: { x: -5e9, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.edges.add({ id: edgeId('e1'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
    tx.edges.add({ id: edgeId('e2'), type: 'flow', source: { nodeId: b }, target: { nodeId: c }, data: null });
  });
  const largeCoordProposal = await elkLayoutEngine.compute(
    createLayoutInput(largeCoordKernel.read(), { mode: 'incremental', fixedNodeIds: [a, b, c] }),
    { algorithm: 'stress', randomSeed: 1 },
    { signal: new AbortController().signal },
  );
  const largeCoordPos = new Map(largeCoordProposal.positions.map((entry) => [entry.id, entry.position]));
  expect(largeCoordPos.get(a)).toEqual({ x: 0.1, y: 0 });
  expect(largeCoordPos.get(b)).toEqual({ x: 100.2, y: 0 });
  expect(largeCoordPos.get(c)).toEqual({ x: -5e9, y: 0 });

  // 2. Large padding (1e10) and 1e16+2 coordinates with padding 1 also preserve exact fixed positions.
  const paddedKernel = createCanvasKernel();
  paddedKernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 0.1, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 100.2, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.edges.add({ id: edgeId('e1'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
  });
  const paddedProposal = await elkLayoutEngine.compute(
    createLayoutInput(paddedKernel.read(), { mode: 'incremental', fixedNodeIds: [a, b] }),
    { algorithm: 'stress', padding: 1e10, randomSeed: 1 },
    { signal: new AbortController().signal },
  );
  expect(new Map(paddedProposal.positions.map((entry) => [entry.id, entry.position])).get(b)).toEqual({
    x: 100.2,
    y: 0,
  });

  const hugeFixedKernel = createCanvasKernel();
  hugeFixedKernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.nodes.add({
      id: b,
      type: 'task',
      position: { x: 1e16 + 2, y: 0 },
      size: { width: 100, height: 50 },
      data: null,
    });
    tx.edges.add({ id: edgeId('e1'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
  });
  const hugeFixedProposal = await elkLayoutEngine.compute(
    createLayoutInput(hugeFixedKernel.read(), { mode: 'incremental', fixedNodeIds: [a, b] }),
    { algorithm: 'stress', padding: 1, randomSeed: 1 },
    { signal: new AbortController().signal },
  );
  expect(new Map(hugeFixedProposal.positions.map((entry) => [entry.id, entry.position])).get(b)).toEqual({
    x: 1e16 + 2,
    y: 0,
  });

  // 2b. Small non-zero fixed positions with huge node dimensions (ELK center round-trip rounding) also succeed.
  const hugeSizeFixedKernel = createCanvasKernel();
  hugeSizeFixedKernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 0.1, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 100.2, y: 0 }, size: { width: 1e10, height: 50 }, data: null });
    tx.edges.add({ id: edgeId('e1'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
  });
  const hugeSizeFixedProposal = await elkLayoutEngine.compute(
    createLayoutInput(hugeSizeFixedKernel.read(), { mode: 'incremental', fixedNodeIds: [a, b] }),
    { algorithm: 'stress', randomSeed: 1 },
    { signal: new AbortController().signal },
  );
  expect(new Map(hugeSizeFixedProposal.positions.map((entry) => [entry.id, entry.position])).get(b)).toEqual({
    x: 100.2,
    y: 0,
  });

  // 3. Genuine relative drift between fixed nodes still fails with INCONSISTENT_FIXED_TRANSLATION.
  const driftingEngine = createElkLayoutEngine({
    id: 'elk-drifting-fixed-spy',
    elkFactory: async () => ({
      async layout(graph: ElkGraphLike): Promise<ElkGraphLike> {
        return {
          ...graph,
          children: graph.children?.map((child, index) => ({
            ...child,
            x: (child.x ?? 0) + 5e9 + (index === 1 ? 1 : 0),
          })),
        };
      },
    }),
  });
  let driftError: unknown;
  try {
    await driftingEngine.compute(
      createLayoutInput(largeCoordKernel.read(), { mode: 'incremental', fixedNodeIds: [a, b, c] }),
      { algorithm: 'stress', randomSeed: 1 },
      { signal: new AbortController().signal },
    );
  } catch (error) {
    driftError = error;
  }
  expect(driftError).toBeInstanceOf(LayoutError);
  expect(driftError).toMatchObject({
    code: 'INVALID_PROPOSAL',
    details: { issue: 'INCONSISTENT_FIXED_TRANSLATION', nodeId: b },
  });
});
