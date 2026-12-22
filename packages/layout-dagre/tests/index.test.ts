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

test('Dagre avoids finite coordinate overflow in subset translation and resolveDagreRankSpacing', async () => {
  // 1. Subset layout with opposite-sign large origMinX (-1e308) and marginX (1e308) stays finite.
  const a = nodeId('sub-a');
  const b = nodeId('sub-b');
  const c = nodeId('sub-c');
  const outside = nodeId('outside');
  const subsetKernel = createCanvasKernel();
  subsetKernel.transact((tx) => {
    tx.nodes.add({
      id: a,
      type: 'task',
      position: { x: -1e308, y: 0 },
      size: { width: 100, height: 50 },
      data: null,
    });
    tx.nodes.add({
      id: b,
      type: 'task',
      position: { x: -1e308, y: 100 },
      size: { width: 100, height: 50 },
      data: null,
    });
    tx.nodes.add({
      id: c,
      type: 'task',
      position: { x: -1e308, y: 200 },
      size: { width: 100, height: 50 },
      data: null,
    });
    tx.nodes.add({ id: outside, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.edges.add({ id: edgeId('ab'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
    tx.edges.add({ id: edgeId('bc'), type: 'flow', source: { nodeId: b }, target: { nodeId: c }, data: null });
    tx.edges.add({ id: edgeId('ac'), type: 'flow', source: { nodeId: a }, target: { nodeId: c }, data: null });
  });
  const subsetProposal = await dagreLayoutEngine.compute(
    createLayoutInput(subsetKernel.read(), { mode: 'full', fixedNodeIds: [], nodeIds: [a, b, c] }),
    { marginX: 1e308, emitWaypoints: true },
    { signal: new AbortController().signal },
  );
  expect(
    subsetProposal.positions.every(({ position }) => Number.isFinite(position.x) && Number.isFinite(position.y)),
  ).toBeTrue();
  expect(Math.min(...subsetProposal.positions.map((entry) => entry.position.x))).toBe(-1e308);
  expect(subsetProposal.edgeWaypoints).toBeDefined();
  expect(subsetProposal.edgeWaypoints!.some((edge) => edge.waypoints.length > 0)).toBeTrue();
  for (const edge of subsetProposal.edgeWaypoints!) {
    for (const pt of edge.waypoints) {
      expect(Number.isFinite(pt.x)).toBeTrue();
      expect(Number.isFinite(pt.y)).toBeTrue();
    }
  }

  // 1b. Normal and finite opposite-sign subset anchors stay exact under large marginX instead of losing precision in origMin - layoutMin.
  for (const anchorX of [100, -7e307]) {
    const anchorKernel = createCanvasKernel();
    anchorKernel.transact((tx) => {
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
    const anchorProposal = await dagreLayoutEngine.compute(
      createLayoutInput(anchorKernel.read(), { mode: 'full', fixedNodeIds: [], nodeIds: [a] }),
      { marginX: 1e308 },
      { signal: new AbortController().signal },
    );
    expect(anchorProposal.positions).toEqual([{ id: a, position: { x: anchorX, y: 0 } }]);
  }

  // 2. Two 1e308-tall nodes plus a connected zero-height node keep ranksep finite instead of passing Infinity to Dagre.
  const tallA = nodeId('tall-a');
  const tallB = nodeId('tall-b');
  const zeroC = nodeId('zero-c');
  const tallKernel = createCanvasKernel();
  tallKernel.transact((tx) => {
    tx.nodes.add({
      id: tallA,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 100, height: 1e308 },
      data: null,
    });
    tx.nodes.add({
      id: tallB,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 100, height: 1e308 },
      data: null,
    });
    tx.nodes.add({
      id: zeroC,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 100, height: 0 },
      data: null,
    });
    tx.edges.add({ id: edgeId('e1'), type: 'flow', source: { nodeId: tallA }, target: { nodeId: zeroC }, data: null });
  });
  const tallProposal = await dagreLayoutEngine.compute(
    createLayoutInput(tallKernel.read(), { mode: 'full', fixedNodeIds: [] }),
    {},
    { signal: new AbortController().signal },
  );
  expect(tallProposal.positions).toHaveLength(3);
  expect(
    tallProposal.positions.every(({ position }) => Number.isFinite(position.x) && Number.isFinite(position.y)),
  ).toBeTrue();
});

test('Dagre avoids assignNodeIntersects crashes on large margins and mixed-scale non-zero connected nodes', async () => {
  const context = { signal: new AbortController().signal };

  // 1. Normal-sized connected graphs with large margins across all directions and full/subset modes.
  for (const direction of ['TB', 'BT', 'LR', 'RL'] as const) {
    for (const [size, margin] of [
      [{ width: 100, height: 50 }, 1e20],
      [{ width: 10, height: 10 }, 1e18],
      [{ width: 100, height: 50 }, 1e308],
    ] as const) {
      const a = nodeId('margin-a');
      const b = nodeId('margin-b');
      const outside = nodeId('margin-outside');
      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        tx.nodes.add({ id: a, type: 'task', position: { x: 10, y: 20 }, size, data: null });
        tx.nodes.add({ id: b, type: 'task', position: { x: 10, y: 120 }, size, data: null });
        tx.nodes.add({ id: outside, type: 'task', position: { x: 0, y: 0 }, size, data: null });
        tx.edges.add({ id: edgeId('ab'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
      });

      const fullProposal = await dagreLayoutEngine.compute(
        createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] }),
        { direction, marginX: margin, marginY: margin, emitWaypoints: true },
        context,
      );
      expect(fullProposal.positions).toHaveLength(3);
      expect(
        fullProposal.positions.every(({ position }) => Number.isFinite(position.x) && Number.isFinite(position.y)),
      ).toBeTrue();
      expect(Math.min(...fullProposal.positions.map(({ position }) => position.x))).toBeGreaterThanOrEqual(margin);
      expect(Math.min(...fullProposal.positions.map(({ position }) => position.y))).toBeGreaterThanOrEqual(margin);
      expect(fullProposal.edgeWaypoints).toBeDefined();
      expect(fullProposal.edgeWaypoints!.some((edge) => edge.waypoints.length > 0)).toBeTrue();
      for (const edge of fullProposal.edgeWaypoints!) {
        for (const pt of edge.waypoints) {
          expect(Number.isFinite(pt.x)).toBeTrue();
          expect(Number.isFinite(pt.y)).toBeTrue();
          expect(pt.x).toBeGreaterThanOrEqual(margin);
          expect(pt.y).toBeGreaterThanOrEqual(margin);
        }
      }

      const subsetProposal = await dagreLayoutEngine.compute(
        createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [], nodeIds: [a, b] }),
        { direction, marginX: margin, marginY: margin, emitWaypoints: true },
        context,
      );
      expect(subsetProposal.positions).toHaveLength(2);
      expect(
        subsetProposal.positions.every(({ position }) => Number.isFinite(position.x) && Number.isFinite(position.y)),
      ).toBeTrue();
      expect(Math.min(...subsetProposal.positions.map(({ position }) => position.x))).toBe(10);
      expect(Math.min(...subsetProposal.positions.map(({ position }) => position.y))).toBe(20);
      expect(subsetProposal.edgeWaypoints!.some((edge) => edge.waypoints.length > 0)).toBeTrue();
      for (const edge of subsetProposal.edgeWaypoints!) {
        for (const pt of edge.waypoints) {
          expect(Number.isFinite(pt.x)).toBeTrue();
          expect(Number.isFinite(pt.y)).toBeTrue();
        }
      }
    }
  }

  // 1b. Asymmetric single-axis large margins (exact Issue #391 repros #1 and #3) emit finite non-empty waypoints.
  for (const [size, cfg] of [
    [
      { width: 100, height: 50 },
      { direction: 'TB' as const, marginX: 0, marginY: 1e20, emitWaypoints: true },
    ],
    [
      { width: 10, height: 10 },
      { direction: 'TB' as const, marginY: 1e18, emitWaypoints: true },
    ],
  ] as const) {
    const a = nodeId('asym-a');
    const b = nodeId('asym-b');
    const kernel = createCanvasKernel();
    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size, data: null });
      tx.nodes.add({ id: b, type: 'task', position: { x: 0, y: 0 }, size, data: null });
      tx.edges.add({ id: edgeId('e1'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
    });
    const proposal = await dagreLayoutEngine.compute(
      createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] }),
      cfg,
      context,
    );
    expect(proposal.positions).toHaveLength(2);
    expect(
      proposal.positions.every(({ position }) => Number.isFinite(position.x) && Number.isFinite(position.y)),
    ).toBeTrue();
    expect(Math.min(...proposal.positions.map(({ position }) => position.y))).toBeGreaterThanOrEqual(cfg.marginY);
    expect(proposal.edgeWaypoints).toBeDefined();
    expect(proposal.edgeWaypoints![0]!.waypoints.length).toBeGreaterThan(0);
    for (const pt of proposal.edgeWaypoints![0]!.waypoints) {
      expect(Number.isFinite(pt.x)).toBeTrue();
      expect(Number.isFinite(pt.y)).toBeTrue();
    }
  }

  // 1c. Normal-range distinct marginX/marginY shifts full-layout positions and interior waypoints by exact (+marginX, +marginY),
  // while a (0, 0)-anchored subset layout ignores non-zero margins even when hasSubsetOffset is false.
  {
    const a = nodeId('norm-a');
    const b = nodeId('norm-b');
    const c = nodeId('norm-c');
    const outside = nodeId('norm-outside');
    const kernel = createCanvasKernel();
    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 40 }, data: null });
      tx.nodes.add({ id: b, type: 'task', position: { x: 0, y: 100 }, size: { width: 120, height: 50 }, data: null });
      tx.nodes.add({ id: c, type: 'task', position: { x: 100, y: 200 }, size: { width: 80, height: 40 }, data: null });
      tx.nodes.add({
        id: outside,
        type: 'task',
        position: { x: 500, y: 500 },
        size: { width: 60, height: 30 },
        data: null,
      });
      tx.edges.add({ id: edgeId('ab'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
      tx.edges.add({ id: edgeId('bc'), type: 'flow', source: { nodeId: b }, target: { nodeId: c }, data: null });
      tx.edges.add({ id: edgeId('ac'), type: 'flow', source: { nodeId: a }, target: { nodeId: c }, data: null });
    });
    const fullInput = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });
    const zeroAnchorSubsetInput = createLayoutInput(kernel.read(), {
      mode: 'full',
      fixedNodeIds: [],
      nodeIds: [a, b, c],
    });
    for (const direction of ['TB', 'BT', 'LR', 'RL'] as const) {
      const baseFull = await dagreLayoutEngine.compute(
        fullInput,
        { direction, marginX: 0, marginY: 0, emitWaypoints: true },
        context,
      );
      const shiftedFull = await dagreLayoutEngine.compute(
        fullInput,
        { direction, marginX: 30, marginY: 45, emitWaypoints: true },
        context,
      );
      expect(shiftedFull.positions).toEqual(
        baseFull.positions.map(({ id, position }) => ({
          id,
          position: { x: position.x + 30, y: position.y + 45 },
        })),
      );
      expect(baseFull.edgeWaypoints!.some((edge) => edge.waypoints.length > 0)).toBeTrue();
      expect(shiftedFull.edgeWaypoints).toEqual(
        baseFull.edgeWaypoints!.map(({ id, waypoints }) => ({
          id,
          waypoints: waypoints.map((pt) => ({ x: pt.x + 30, y: pt.y + 45 })),
        })),
      );

      const baseSubset = await dagreLayoutEngine.compute(
        zeroAnchorSubsetInput,
        { direction, marginX: 0, marginY: 0, emitWaypoints: true },
        context,
      );
      const marginedSubset = await dagreLayoutEngine.compute(
        zeroAnchorSubsetInput,
        { direction, marginX: 30, marginY: 45, emitWaypoints: true },
        context,
      );
      expect(marginedSubset).toEqual(baseSubset);
    }
  }

  // 2. Mixed-scale non-zero connected nodes (including exact power-of-2 ULP boundaries) with zero margins.
  const mixedCases = [
    {
      big: { width: 1e20, height: 50 },
      small: { width: 100, height: 50 },
      direction: 'LR' as const,
      rankSpacing: 50,
    },
    {
      big: { width: 1e300, height: 1e300 },
      small: { width: 100, height: 50 },
      direction: 'LR' as const,
      rankSpacing: 50,
    },
    {
      big: { width: 2 ** 58, height: 2 ** 58 },
      small: { width: 50, height: 50 },
      direction: 'TB' as const,
      rankSpacing: 50,
    },
    {
      big: { width: 2 ** 52, height: 2 ** 52 },
      small: { width: 1, height: 1 },
      direction: 'BT' as const,
      rankSpacing: 0,
    },
    {
      big: { width: 2 ** 52, height: 2 ** 52 },
      small: { width: 1, height: 1 },
      direction: 'RL' as const,
      rankSpacing: 1,
    },
  ];
  for (const entry of mixedCases) {
    const a = nodeId('mixed-a');
    const b = nodeId('mixed-b');
    const kernel = createCanvasKernel();
    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: entry.big, data: null });
      tx.nodes.add({ id: b, type: 'task', position: { x: 0, y: 0 }, size: entry.small, data: null });
      tx.edges.add({ id: edgeId('e1'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
    });

    const proposal = await dagreLayoutEngine.compute(
      createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] }),
      { direction: entry.direction, rankSpacing: entry.rankSpacing, marginX: 0, marginY: 0, emitWaypoints: true },
      context,
    );
    expect(proposal.positions).toHaveLength(2);
    expect(
      proposal.positions.every(({ position }) => Number.isFinite(position.x) && Number.isFinite(position.y)),
    ).toBeTrue();
    expect(proposal.edgeWaypoints).toBeDefined();
    expect(proposal.edgeWaypoints![0]!.waypoints.length).toBeGreaterThan(0);
    for (const edge of proposal.edgeWaypoints!) {
      for (const pt of edge.waypoints) {
        expect(Number.isFinite(pt.x)).toBeTrue();
        expect(Number.isFinite(pt.y)).toBeTrue();
      }
    }
  }
});
