import { expect, test } from 'bun:test';

import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';
import { createLayoutInput } from '@nodebraid/layout-api';

import { createElkLayoutEngine, elkLayoutEngine, type ElkGraphLike, type ElkWorkerLike } from '../src';
import { createCachedElkLoader } from '../src/elk-runtime';

interface MockElkWorker {
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  postMessage(message: unknown): void;
  terminate(): void;
  addEventListener?(type: 'error', listener: (event: unknown) => void): void;
  removeEventListener?(type: 'error', listener: (event: unknown) => void): void;
}

test('ELK resolveCapabilities accurately reports layered vs stress algorithm capabilities', () => {
  expect(elkLayoutEngine.capabilities).toEqual({
    incremental: false,
    fixedNodes: false,
    selfLoops: true,
    nested: true,
    subset: true,
    ports: true,
    edgeRouting: true,
  });
  expect(elkLayoutEngine.resolveCapabilities!({})).toEqual(elkLayoutEngine.capabilities);
  expect(elkLayoutEngine.resolveCapabilities!({ algorithm: 'layered' })).toEqual(elkLayoutEngine.capabilities);
  expect(elkLayoutEngine.resolveCapabilities!({ algorithm: 'stress' })).toEqual({
    incremental: true,
    fixedNodes: true,
    selfLoops: true,
    nested: false,
    subset: true,
    ports: false,
    edgeRouting: false,
  });
});

test('ELK layered computes multi-level nested compound graphs with world positions, adaptive container sizes, and world waypoints', async () => {
  const outer = nodeId('outer');
  const inner = nodeId('inner');
  const leafA = nodeId('leaf-a');
  const leafB = nodeId('leaf-b');
  const external = nodeId('external');
  const eInner = edgeId('e-inner');
  const eCross = edgeId('e-cross');
  const eBypass = edgeId('e-bypass');

  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({ id: outer, type: 'group', position: { x: 0, y: 0 }, size: { width: 100, height: 100 }, data: null });
    tx.nodes.add({
      id: inner,
      type: 'group',
      position: { x: 10, y: 10 },
      size: { width: 80, height: 60 },
      parentId: outer,
      data: null,
    });
    tx.nodes.add({
      id: leafA,
      type: 'task',
      position: { x: 15, y: 15 },
      size: { width: 80, height: 40 },
      parentId: inner,
      data: null,
    });
    tx.nodes.add({
      id: leafB,
      type: 'task',
      position: { x: 30, y: 30 },
      size: { width: 80, height: 40 },
      parentId: outer,
      data: null,
    });
    tx.nodes.add({
      id: external,
      type: 'task',
      position: { x: 500, y: 0 },
      size: { width: 80, height: 40 },
      data: null,
    });
    tx.edges.add({ id: eInner, type: 'flow', source: { nodeId: leafA }, target: { nodeId: leafB }, data: null });
    tx.edges.add({ id: eCross, type: 'flow', source: { nodeId: leafB }, target: { nodeId: external }, data: null });
    tx.edges.add({ id: eBypass, type: 'flow', source: { nodeId: leafA }, target: { nodeId: external }, data: null });
  });

  const input = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });
  const proposal = await elkLayoutEngine.compute(
    input,
    {
      algorithm: 'layered',
      direction: 'RIGHT',
      hierarchyHandling: 'INCLUDE_CHILDREN',
      edgeRouting: 'ORTHOGONAL',
      containerPadding: { top: 20, right: 20, bottom: 20, left: 20 },
      emitWaypoints: true,
    },
    { signal: new AbortController().signal },
  );

  const pos = new Map(proposal.positions.map((entry) => [entry.id, entry.position]));
  const sizes = new Map((proposal.sizes ?? []).map((entry) => [entry.id, entry.size]));

  expect(proposal.sizes?.map((s) => s.id)).toEqual([inner, outer]);
  const outerPos = pos.get(outer)!;
  const outerSize = sizes.get(outer)!;
  const innerPos = pos.get(inner)!;
  const innerSize = sizes.get(inner)!;
  const aPos = pos.get(leafA)!;
  const bPos = pos.get(leafB)!;
  const extPos = pos.get(external)!;

  // leafA must lie strictly inside inner with 20px padding.
  expect(aPos.x).toBeGreaterThanOrEqual(innerPos.x + 20 - 1e-6);
  expect(aPos.y).toBeGreaterThanOrEqual(innerPos.y + 20 - 1e-6);
  expect(aPos.x + 80).toBeLessThanOrEqual(innerPos.x + innerSize.width - 20 + 1e-6);
  expect(aPos.y + 40).toBeLessThanOrEqual(innerPos.y + innerSize.height - 20 + 1e-6);

  // inner and leafB must lie strictly inside outer with 20px padding.
  expect(innerPos.x).toBeGreaterThanOrEqual(outerPos.x + 20 - 1e-6);
  expect(innerPos.y).toBeGreaterThanOrEqual(outerPos.y + 20 - 1e-6);
  expect(innerPos.x + innerSize.width).toBeLessThanOrEqual(outerPos.x + outerSize.width - 20 + 1e-6);
  expect(innerPos.y + innerSize.height).toBeLessThanOrEqual(outerPos.y + outerSize.height - 20 + 1e-6);

  expect(bPos.x).toBeGreaterThanOrEqual(outerPos.x + 20 - 1e-6);
  expect(bPos.y).toBeGreaterThanOrEqual(outerPos.y + 20 - 1e-6);
  expect(bPos.x + 80).toBeLessThanOrEqual(outerPos.x + outerSize.width - 20 + 1e-6);
  expect(bPos.y + 40).toBeLessThanOrEqual(outerPos.y + outerSize.height - 20 + 1e-6);

  // RIGHT flow direction: leafA -> leafB -> external.
  expect(aPos.x).toBeLessThan(bPos.x);
  expect(outerPos.x + outerSize.width).toBeLessThanOrEqual(extPos.x + 1e-6);

  // Waypoints are emitted for every edge with finite world coordinates.
  expect(proposal.edgeWaypoints?.map((entry) => entry.id)).toEqual([eBypass, eCross, eInner]);
  const bypassWaypoints = proposal.edgeWaypoints!.find((entry) => entry.id === eBypass)!.waypoints;
  expect(bypassWaypoints.length).toBeGreaterThan(0);
  for (const pt of bypassWaypoints) {
    expect(Number.isFinite(pt.x) && Number.isFinite(pt.y)).toBeTrue();
  }
});

test('ELK port-aware layout honors 4-side port placement and port order (including WEST/SOUTH axis alignment)', async () => {
  const src = nodeId('src');
  const dstTop = nodeId('dst-top');
  const dstBottom = nodeId('dst-bottom');
  const e1 = edgeId('e1');
  const e2 = edgeId('e2');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({ id: src, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 80 }, data: null });
    tx.nodes.add({ id: dstTop, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 80 }, data: null });
    tx.nodes.add({
      id: dstBottom,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 100, height: 80 },
      data: null,
    });
    tx.edges.add({
      id: e1,
      type: 'flow',
      source: { nodeId: src, portId: 'out-a' },
      target: { nodeId: dstTop, portId: 'in' },
      data: null,
    });
    tx.edges.add({
      id: e2,
      type: 'flow',
      source: { nodeId: src, portId: 'out-b' },
      target: { nodeId: dstBottom, portId: 'in' },
      data: null,
    });
  });
  const view = kernel.read();

  const orderAB = createLayoutInput(view, {
    mode: 'full',
    fixedNodeIds: [],
    ports: {
      [src]: [
        { id: 'out-a', side: 'right', order: 0 },
        { id: 'out-b', side: 'right', order: 1 },
      ],
      [dstTop]: [{ id: 'in', side: 'left', order: 0 }],
      [dstBottom]: [{ id: 'in', side: 'left', order: 0 }],
    },
  });
  const orderBA = createLayoutInput(view, {
    mode: 'full',
    fixedNodeIds: [],
    ports: {
      [src]: [
        { id: 'out-a', side: 'right', order: 1 },
        { id: 'out-b', side: 'right', order: 0 },
      ],
      [dstTop]: [{ id: 'in', side: 'left', order: 0 }],
      [dstBottom]: [{ id: 'in', side: 'left', order: 0 }],
    },
  });

  const [resAB, resBA] = await Promise.all([
    elkLayoutEngine.compute(
      orderAB,
      { direction: 'RIGHT', portConstraints: 'FIXED_ORDER' },
      { signal: new AbortController().signal },
    ),
    elkLayoutEngine.compute(
      orderBA,
      { direction: 'RIGHT', portConstraints: 'FIXED_ORDER' },
      { signal: new AbortController().signal },
    ),
  ]);

  const yAB = (id: typeof dstTop) => resAB.positions.find((p) => p.id === id)!.position.y;
  const yBA = (id: typeof dstTop) => resBA.positions.find((p) => p.id === id)!.position.y;
  expect(yAB(dstTop)).toBeLessThan(yAB(dstBottom));
  expect(yBA(dstBottom)).toBeLessThan(yBA(dstTop));

  // Verify WEST side order: two sources feeding a single target's left ports (order 0 = top, order 1 = bottom).
  const srcA = nodeId('src-a');
  const srcB = nodeId('src-b');
  const sink = nodeId('sink');
  const westKernel = createCanvasKernel();
  westKernel.transact((tx) => {
    tx.nodes.add({ id: srcA, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 60 }, data: null });
    tx.nodes.add({ id: srcB, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 60 }, data: null });
    tx.nodes.add({ id: sink, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 80 }, data: null });
    tx.edges.add({
      id: edgeId('wa'),
      type: 'flow',
      source: { nodeId: srcA, portId: 'out' },
      target: { nodeId: sink, portId: 'in-top' },
      data: null,
    });
    tx.edges.add({
      id: edgeId('wb'),
      type: 'flow',
      source: { nodeId: srcB, portId: 'out' },
      target: { nodeId: sink, portId: 'in-bottom' },
      data: null,
    });
  });
  const westInput = createLayoutInput(westKernel.read(), {
    mode: 'full',
    fixedNodeIds: [],
    ports: {
      [srcA]: [{ id: 'out', side: 'right', order: 0 }],
      [srcB]: [{ id: 'out', side: 'right', order: 0 }],
      [sink]: [
        { id: 'in-top', side: 'left', order: 0 },
        { id: 'in-bottom', side: 'left', order: 1 },
      ],
    },
  });
  const westResult = await elkLayoutEngine.compute(
    westInput,
    { direction: 'RIGHT', portConstraints: 'FIXED_ORDER' },
    { signal: new AbortController().signal },
  );
  const srcAY = westResult.positions.find((p) => p.id === srcA)!.position.y;
  const srcBY = westResult.positions.find((p) => p.id === srcB)!.position.y;
  expect(srcAY).toBeLessThan(srcBY);

  // Verify NORTH (top) and SOUTH (bottom) port ordering (SOUTH reverses ELK clockwise index so order 0 stays left).
  const topSrc = nodeId('top-src');
  const dstLeft = nodeId('dst-left');
  const dstRight = nodeId('dst-right');
  const southKernel = createCanvasKernel();
  southKernel.transact((tx) => {
    tx.nodes.add({ id: topSrc, type: 'task', position: { x: 0, y: 0 }, size: { width: 120, height: 60 }, data: null });
    tx.nodes.add({ id: dstLeft, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 60 }, data: null });
    tx.nodes.add({
      id: dstRight,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.edges.add({
      id: edgeId('sa'),
      type: 'flow',
      source: { nodeId: topSrc, portId: 'out-left' },
      target: { nodeId: dstLeft, portId: 'in' },
      data: null,
    });
    tx.edges.add({
      id: edgeId('sb'),
      type: 'flow',
      source: { nodeId: topSrc, portId: 'out-right' },
      target: { nodeId: dstRight, portId: 'in' },
      data: null,
    });
  });
  const southInput = createLayoutInput(southKernel.read(), {
    mode: 'full',
    fixedNodeIds: [],
    ports: {
      [topSrc]: [
        { id: 'out-left', side: 'bottom', order: 0 },
        { id: 'out-right', side: 'bottom', order: 1 },
      ],
      [dstLeft]: [{ id: 'in', side: 'top', order: 0 }],
      [dstRight]: [{ id: 'in', side: 'top', order: 0 }],
    },
  });
  const southResult = await elkLayoutEngine.compute(
    southInput,
    { direction: 'DOWN', portConstraints: 'FIXED_ORDER' },
    { signal: new AbortController().signal },
  );
  const dstLeftX = southResult.positions.find((p) => p.id === dstLeft)!.position.x;
  const dstRightX = southResult.positions.find((p) => p.id === dstRight)!.position.x;
  expect(dstLeftX).toBeLessThan(dstRightX);

  // Verify NORTH (top) ports on a sink fed by two sources: order 0 = left, order 1 = right.
  const northSrcA = nodeId('north-src-a');
  const northSrcB = nodeId('north-src-b');
  const northSink = nodeId('north-sink');
  const northKernel = createCanvasKernel();
  northKernel.transact((tx) => {
    tx.nodes.add({
      id: northSrcA,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.nodes.add({
      id: northSrcB,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.nodes.add({
      id: northSink,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 120, height: 60 },
      data: null,
    });
    tx.edges.add({
      id: edgeId('na'),
      type: 'flow',
      source: { nodeId: northSrcA, portId: 'out' },
      target: { nodeId: northSink, portId: 'in-left' },
      data: null,
    });
    tx.edges.add({
      id: edgeId('nb'),
      type: 'flow',
      source: { nodeId: northSrcB, portId: 'out' },
      target: { nodeId: northSink, portId: 'in-right' },
      data: null,
    });
  });
  const northInput = createLayoutInput(northKernel.read(), {
    mode: 'full',
    fixedNodeIds: [],
    ports: {
      [northSrcA]: [{ id: 'out', side: 'bottom', order: 0 }],
      [northSrcB]: [{ id: 'out', side: 'bottom', order: 0 }],
      [northSink]: [
        { id: 'in-left', side: 'top', order: 0 },
        { id: 'in-right', side: 'top', order: 1 },
      ],
    },
  });
  const northResult = await elkLayoutEngine.compute(
    northInput,
    { direction: 'DOWN', portConstraints: 'FIXED_ORDER' },
    { signal: new AbortController().signal },
  );
  const northAX = northResult.positions.find((p) => p.id === northSrcA)!.position.x;
  const northBX = northResult.positions.find((p) => p.id === northSrcB)!.position.x;
  expect(northAX).toBeLessThan(northBX);
});

test('ELK subset layout anchors to the subset original bounding box and stress rejects unsupported features', async () => {
  const a = nodeId('a');
  const b = nodeId('b');
  const outside = nodeId('outside');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 320, y: 180 }, size: { width: 80, height: 40 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 450, y: 260 }, size: { width: 80, height: 40 }, data: null });
    tx.nodes.add({
      id: outside,
      type: 'task',
      position: { x: 10, y: 10 },
      size: { width: 80, height: 40 },
      data: null,
    });
    tx.edges.add({ id: edgeId('ab'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
  });

  const subsetInput = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [], nodeIds: [a, b] });
  const proposal = await elkLayoutEngine.compute(
    subsetInput,
    { algorithm: 'layered', direction: 'RIGHT' },
    { signal: new AbortController().signal },
  );
  const minX = Math.min(...proposal.positions.map((p) => p.position.x));
  const minY = Math.min(...proposal.positions.map((p) => p.position.y));
  expect(minX).toBeCloseTo(320, 6);
  expect(minY).toBeCloseTo(180, 6);

  // ELK stress also anchors subset bounding box in full mode.
  const stressSubsetProposal = await elkLayoutEngine.compute(
    subsetInput,
    { algorithm: 'stress' },
    { signal: new AbortController().signal },
  );
  const stressMinX = Math.min(...stressSubsetProposal.positions.map((p) => p.position.x));
  const stressMinY = Math.min(...stressSubsetProposal.positions.map((p) => p.position.y));
  expect(stressMinX).toBeCloseTo(320, 6);
  expect(stressMinY).toBeCloseTo(180, 6);

  // Stress rejects emitWaypoints: true, nested, and ports.
  await expect(
    elkLayoutEngine.compute(
      subsetInput,
      { algorithm: 'stress', emitWaypoints: true },
      { signal: new AbortController().signal },
    ),
  ).rejects.toMatchObject({
    code: 'UNSUPPORTED_FEATURE',
    details: { feature: 'edgeRouting', providerId: 'elk' },
  });

  const nestedKernel = createCanvasKernel();
  nestedKernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'group', position: { x: 0, y: 0 }, size: { width: 200, height: 120 }, data: null });
    tx.nodes.add({
      id: b,
      type: 'task',
      position: { x: 20, y: 20 },
      size: { width: 80, height: 40 },
      parentId: a,
      data: null,
    });
  });
  const nestedInput = createLayoutInput(nestedKernel.read(), { mode: 'full', fixedNodeIds: [] });
  await expect(
    elkLayoutEngine.compute(nestedInput, { algorithm: 'stress' }, { signal: new AbortController().signal }),
  ).rejects.toMatchObject({
    code: 'UNSUPPORTED_FEATURE',
    details: { feature: 'nested', providerId: 'elk' },
  });

  const portInput = createLayoutInput(kernel.read(), {
    mode: 'full',
    fixedNodeIds: [],
    nodeIds: [a],
    ports: { [a]: [{ id: 'p', side: 'left' }] },
  });
  await expect(
    elkLayoutEngine.compute(portInput, { algorithm: 'stress' }, { signal: new AbortController().signal }),
  ).rejects.toMatchObject({
    code: 'UNSUPPORTED_FEATURE',
    details: { feature: 'ports', providerId: 'elk' },
  });
});

test('createElkLayoutEngine offloads to workerFactory, terminates stale Worker on AbortSignal, and works with real Bun Worker', async () => {
  const a = nodeId('a');
  const b = nodeId('b');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 40 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 40 }, data: null });
    tx.edges.add({ id: edgeId('ab'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
  });
  const input = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });

  // 1. Controlled mock worker proving immediate termination on AbortSignal + subsequent clean run.
  let workersSpawned = 0;
  let workersTerminated = 0;
  const layoutReceived = Promise.withResolvers<void>();
  let holdFirstLayout = true;

  const mockWorkerEngine = createElkLayoutEngine({
    id: 'elk-mock-worker',
    workerFactory: (): ElkWorkerLike => {
      workersSpawned += 1;
      const shouldHold = holdFirstLayout;
      holdFirstLayout = false;
      const worker: MockElkWorker = {
        onmessage: null,
        postMessage(message: unknown) {
          const msg = message as { id: number; cmd: string; graph?: ElkGraphLike };
          if (msg.cmd === 'register') {
            queueMicrotask(() => worker.onmessage?.({ data: { id: msg.id, data: {} } }));
            return;
          }
          if (msg.cmd === 'layout') {
            if (shouldHold) {
              layoutReceived.resolve();
              return;
            }
            const graph = msg.graph!;
            queueMicrotask(() =>
              worker.onmessage?.({
                data: {
                  id: msg.id,
                  data: {
                    ...graph,
                    children: (graph.children ?? []).map((child, idx) => ({
                      ...child,
                      x: idx * 150,
                      y: 0,
                    })),
                  },
                },
              }),
            );
          }
        },
        terminate() {
          workersTerminated += 1;
        },
      };
      return worker;
    },
  });

  const controller = new AbortController();
  const abortReason = new Error('abort worker layout');
  const abortedRun = mockWorkerEngine
    .compute(input, { direction: 'RIGHT' }, { signal: controller.signal })
    .catch((err: unknown) => err);
  await layoutReceived.promise;
  controller.abort(abortReason);
  expect(await abortedRun).toBe(abortReason);
  expect(workersSpawned).toBe(1);
  expect(workersTerminated).toBe(1);

  const succeededRun = await mockWorkerEngine.compute(
    input,
    { direction: 'RIGHT' },
    { signal: new AbortController().signal },
  );
  expect(succeededRun.positions).toEqual([
    { id: a, position: { x: 0, y: 0 } },
    { id: b, position: { x: 150, y: 0 } },
  ]);
  expect(workersSpawned).toBe(2);
  expect(workersTerminated).toBe(2);

  // 2. Real off-thread Bun Web Worker running elkjs/lib/elk-worker.min.js.
  const workerUrl = import.meta.resolve('elkjs/lib/elk-worker.min.js');
  const realWorkerEngine = createElkLayoutEngine({
    id: 'elk-real-worker',
    workerFactory: () => new Worker(workerUrl),
  });
  const realWorkerProposal = await realWorkerEngine.compute(
    input,
    { algorithm: 'layered', direction: 'RIGHT', layerSpacing: 50, padding: 0 },
    { signal: new AbortController().signal },
  );
  expect(realWorkerProposal.positions).toEqual([
    { id: a, position: { x: 0, y: 0 } },
    { id: b, position: { x: 150, y: 0 } },
  ]);
});

test('ELK initialization failure is not permanently cached and succeeds on retry', async () => {
  const a = nodeId('a');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
  });
  const input = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });

  // 1. Direct loader cache retry unit check.
  let loaderAttempts = 0;
  const load = createCachedElkLoader(async () => {
    loaderAttempts += 1;
    if (loaderAttempts === 1) throw new Error('transient init failure');
    return {
      async layout(graph: ElkGraphLike) {
        return { ...graph, children: (graph.children ?? []).map((c) => ({ ...c, x: 42, y: 24 })) };
      },
    };
  });
  await expect(load()).rejects.toThrow('transient init failure');
  const instance = await load();
  expect(loaderAttempts).toBe(2);
  // Subsequent calls reuse the cached successful instance.
  expect(await load()).toBe(instance);
  expect(loaderAttempts).toBe(2);

  // 2. End-to-end via createElkLayoutEngine({ elkFactory }).
  let factoryCalls = 0;
  const retryEngine = createElkLayoutEngine({
    id: 'elk-retry',
    elkFactory() {
      factoryCalls += 1;
      if (factoryCalls === 1) return Promise.reject(new Error('first init failed'));
      return {
        async layout(graph: ElkGraphLike) {
          return { ...graph, children: (graph.children ?? []).map((c) => ({ ...c, x: 77, y: 88 })) };
        },
      };
    },
  });

  await expect(retryEngine.compute(input, {}, { signal: new AbortController().signal })).rejects.toThrow(
    'first init failed',
  );
  const proposal = await retryEngine.compute(input, {}, { signal: new AbortController().signal });
  expect(proposal.positions).toEqual([{ id: a, position: { x: 77, y: 88 } }]);
  expect(factoryCalls).toBe(2);

  // 3. workerFactory init failure also allows retry.
  let workerAttempts = 0;
  const retryWorkerEngine = createElkLayoutEngine({
    workerFactory() {
      workerAttempts += 1;
      if (workerAttempts === 1) throw new Error('worker creation failed');
      const worker: MockElkWorker = {
        onmessage: null,
        postMessage(message: unknown) {
          const msg = message as { id: number; cmd: string; graph?: ElkGraphLike };
          queueMicrotask(() =>
            worker.onmessage?.({
              data: {
                id: msg.id,
                data:
                  msg.cmd === 'register'
                    ? {}
                    : { ...msg.graph!, children: (msg.graph!.children ?? []).map((c) => ({ ...c, x: 11, y: 22 })) },
              },
            }),
          );
        },
        terminate() {},
      };
      return worker;
    },
  });
  await expect(retryWorkerEngine.compute(input, {}, { signal: new AbortController().signal })).rejects.toThrow(
    'worker creation failed',
  );
  const workerRetryProposal = await retryWorkerEngine.compute(input, {}, { signal: new AbortController().signal });
  expect(workerRetryProposal.positions).toEqual([{ id: a, position: { x: 11, y: 22 } }]);
  expect(workerAttempts).toBe(2);
});

test('ELK compound node port offsets default to FIXED_RATIO (or FIXED_ORDER on zero-size) and rescale after container resize', async () => {
  const group = nodeId('group');
  const childA = nodeId('child-a');
  const childB = nodeId('child-b');
  const outside = nodeId('outside');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    // Deliberately small initial container size so ELK resizes it much taller/wider.
    tx.nodes.add({ id: group, type: 'group', position: { x: 0, y: 0 }, size: { width: 40, height: 20 }, data: null });
    tx.nodes.add({
      id: childA,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 100, height: 80 },
      parentId: group,
      data: null,
    });
    tx.nodes.add({
      id: childB,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 100, height: 80 },
      parentId: group,
      data: null,
    });
    tx.nodes.add({
      id: outside,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 80, height: 40 },
      data: null,
    });
    tx.edges.add({
      id: edgeId('ab'),
      type: 'flow',
      source: { nodeId: childA },
      target: { nodeId: childB },
      data: null,
    });
    tx.edges.add({
      id: edgeId('go'),
      type: 'flow',
      source: { nodeId: group, portId: 'p-out' },
      target: { nodeId: outside, portId: 'p-in' },
      data: null,
    });
  });

  const input = createLayoutInput(kernel.read(), {
    mode: 'full',
    fixedNodeIds: [],
    ports: {
      [group]: [{ id: 'p-out', side: 'right', order: 0, offset: 0.5 }],
      [outside]: [{ id: 'p-in', side: 'left', order: 0, offset: 0.5 }],
    },
  });

  // Verify the ELK input graph assigns FIXED_RATIO to compound nodes with offset ports and FIXED_POS to leaves.
  let capturedGraph: ElkGraphLike | undefined;
  let capturedResult: ElkGraphLike | undefined;
  const spyEngine = createElkLayoutEngine({
    id: 'elk-port-constraint-spy',
    elkFactory: async () => {
      const module = await import('elkjs/lib/elk.bundled.js');
      const realElk = new module.default();
      return {
        async layout(graph: ElkGraphLike) {
          capturedGraph = graph;
          const result = (await realElk.layout(graph as never)) as unknown as ElkGraphLike;
          capturedResult = result;
          return result;
        },
      };
    },
  });

  const proposal = await spyEngine.compute(
    input,
    { algorithm: 'layered', direction: 'RIGHT', containerPadding: 20 },
    { signal: new AbortController().signal },
  );
  const compoundElkNode = capturedGraph!.children!.find((c) => (c.children?.length ?? 0) > 0)!;
  const leafElkNode = capturedGraph!.children!.find((c) => (c.children?.length ?? 0) === 0)!;
  expect(compoundElkNode.layoutOptions?.['elk.portConstraints']).toBe('FIXED_RATIO');
  expect(leafElkNode.layoutOptions?.['elk.portConstraints']).toBe('FIXED_POS');
  const resizedGroup = proposal.sizes!.find((entry) => entry.id === group)!.size;
  expect(resizedGroup.height).toBeGreaterThan(100);
  // With FIXED_RATIO, the offset=0.5 port rescales proportionally to ~50% of the resized container height (not old 10px).
  const laidOutCompound = capturedResult!.children!.find((c) => c.id === compoundElkNode.id)!;
  const laidOutPortY = laidOutCompound.ports![0]!.y!;
  expect(laidOutPortY).toBeCloseTo(resizedGroup.height * 0.5, 4);

  // Zero-size compound node falls back to FIXED_ORDER so ELK does not divide by zero.
  const zeroKernel = createCanvasKernel();
  zeroKernel.transact((tx) => {
    tx.nodes.add({ id: group, type: 'group', position: { x: 0, y: 0 }, size: { width: 0, height: 0 }, data: null });
    tx.nodes.add({
      id: childA,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 80, height: 40 },
      parentId: group,
      data: null,
    });
  });
  const zeroInput = createLayoutInput(zeroKernel.read(), {
    mode: 'full',
    fixedNodeIds: [],
    ports: { [group]: [{ id: 'p-out', side: 'right', order: 0, offset: 0.5 }] },
  });
  await spyEngine.compute(
    zeroInput,
    { algorithm: 'layered', direction: 'RIGHT' },
    { signal: new AbortController().signal },
  );
  expect(capturedGraph!.children![0]!.layoutOptions?.['elk.portConstraints']).toBe('FIXED_ORDER');
});

test('ELK nested edge waypoints translate by non-zero container world origin', async () => {
  const outer = nodeId('outer');
  const inner = nodeId('inner');
  const a = nodeId('a');
  const b = nodeId('b');
  const c = nodeId('c');
  const eInner = edgeId('e-inner');
  const eBack = edgeId('e-back');

  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({
      id: outer,
      type: 'group',
      position: { x: 300, y: 200 },
      size: { width: 200, height: 150 },
      data: null,
    });
    tx.nodes.add({
      id: inner,
      type: 'group',
      position: { x: 320, y: 220 },
      size: { width: 160, height: 110 },
      parentId: outer,
      data: null,
    });
    tx.nodes.add({
      id: a,
      type: 'task',
      position: { x: 330, y: 230 },
      size: { width: 80, height: 40 },
      parentId: inner,
      data: null,
    });
    tx.nodes.add({
      id: b,
      type: 'task',
      position: { x: 430, y: 230 },
      size: { width: 80, height: 40 },
      parentId: inner,
      data: null,
    });
    tx.nodes.add({
      id: c,
      type: 'task',
      position: { x: 530, y: 230 },
      size: { width: 80, height: 40 },
      parentId: inner,
      data: null,
    });
    // Two hops + skip edge forces interior bend points inside `inner`.
    tx.edges.add({ id: edgeId('ab'), type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
    tx.edges.add({ id: edgeId('bc'), type: 'flow', source: { nodeId: b }, target: { nodeId: c }, data: null });
    tx.edges.add({ id: eInner, type: 'flow', source: { nodeId: a }, target: { nodeId: c }, data: null });
    tx.edges.add({ id: eBack, type: 'flow', source: { nodeId: c }, target: { nodeId: a }, data: null });
  });

  // Use non-zero root padding so outer/inner are guaranteed to sit at non-zero world coordinates.
  const input = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });
  const proposal = await elkLayoutEngine.compute(
    input,
    {
      algorithm: 'layered',
      direction: 'RIGHT',
      padding: 120,
      containerPadding: 30,
      edgeRouting: 'ORTHOGONAL',
      emitWaypoints: true,
    },
    { signal: new AbortController().signal },
  );

  const pos = new Map(proposal.positions.map((entry) => [entry.id, entry.position]));
  const sizes = new Map((proposal.sizes ?? []).map((entry) => [entry.id, entry.size]));
  const outerPos = pos.get(outer)!;
  const innerPos = pos.get(inner)!;
  const innerSize = sizes.get(inner)!;

  expect(outerPos.x).toBeGreaterThanOrEqual(120 - 1e-6);
  expect(outerPos.y).toBeGreaterThanOrEqual(120 - 1e-6);
  expect(innerPos.x).toBeGreaterThanOrEqual(outerPos.x + 30 - 1e-6);
  expect(innerPos.y).toBeGreaterThanOrEqual(outerPos.y + 30 - 1e-6);

  const backWaypoints = proposal.edgeWaypoints!.find((entry) => entry.id === eBack)!.waypoints;
  expect(backWaypoints.length).toBeGreaterThan(0);
  // Every waypoint of the interior edge must lie in inner's world coordinate frame (not un-offset near 0,0).
  for (const pt of backWaypoints) {
    expect(pt.x).toBeGreaterThanOrEqual(innerPos.x - 1e-6);
    expect(pt.x).toBeLessThanOrEqual(innerPos.x + innerSize.width + 1e-6);
    expect(pt.y).toBeGreaterThanOrEqual(innerPos.y - 1e-6);
    expect(pt.y).toBeLessThanOrEqual(innerPos.y + innerSize.height + 1e-6);
  }
});

test('ELK rejects edgeless parentId cycles and missing ELK output nodes with structured LayoutError', async () => {
  const a = nodeId('a');
  const b = nodeId('b');
  const cyclicInput = Object.freeze({
    revision: 1,
    mode: 'full' as const,
    nodes: Object.freeze([
      Object.freeze({ id: a, position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, fixed: false, parentId: b }),
      Object.freeze({ id: b, position: { x: 100, y: 0 }, size: { width: 80, height: 40 }, fixed: false, parentId: a }),
    ]),
    edges: Object.freeze([]),
  });

  await expect(
    elkLayoutEngine.compute(cyclicInput, { algorithm: 'layered' }, { signal: new AbortController().signal }),
  ).rejects.toMatchObject({
    name: 'LayoutError',
    code: 'INVALID_INPUT',
    details: { issue: 'PARENT_CYCLE' },
  });

  // Custom elkFactory omitting a node from result.children must fail with INVALID_PROPOSAL / MISSING_NODE (not TypeError).
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 10, y: 20 }, size: { width: 80, height: 40 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 120, y: 20 }, size: { width: 80, height: 40 }, data: null });
    tx.nodes.add({
      id: nodeId('c'),
      type: 'task',
      position: { x: 300, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  const missingNodeEngine = createElkLayoutEngine({
    id: 'elk-missing-node',
    elkFactory: () => ({
      async layout(graph: ElkGraphLike) {
        return { ...graph, children: (graph.children ?? []).slice(0, 1).map((c) => ({ ...c, x: 5, y: 6 })) };
      },
    }),
  });

  const fullInput = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });
  await expect(
    missingNodeEngine.compute(fullInput, {}, { signal: new AbortController().signal }),
  ).rejects.toMatchObject({
    name: 'LayoutError',
    code: 'INVALID_PROPOSAL',
    details: { issue: 'MISSING_NODE', nodeId: b },
  });

  const subsetInput = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [], nodeIds: [a, b] });
  await expect(
    missingNodeEngine.compute(subsetInput, {}, { signal: new AbortController().signal }),
  ).rejects.toMatchObject({
    name: 'LayoutError',
    code: 'INVALID_PROPOSAL',
    details: { issue: 'MISSING_NODE', nodeId: b },
  });
});

test('ELK worker error events, synchronous layout throws, and setup-time errors clean up without unhandled rejections', async () => {
  const a = nodeId('a');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
  });
  const input = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });

  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    // 1. Worker 'error' event rejects with single-read event.error, terminates worker, and removes listener.
    let errorListeners = 0;
    let terminated = 0;
    let errorPropertyReads = 0;
    const workerBoom = new Error('worker crashed');
    const errorWorkerEngine = createElkLayoutEngine({
      id: 'elk-worker-error',
      workerFactory: (): ElkWorkerLike => {
        let onError: ((event: unknown) => void) | undefined;
        const worker: MockElkWorker = {
          onmessage: null,
          addEventListener(_type, listener) {
            errorListeners += 1;
            onError = listener;
          },
          removeEventListener(_type, listener) {
            if (onError === listener) {
              errorListeners -= 1;
              onError = undefined;
            }
          },
          postMessage(message: unknown) {
            const msg = message as { id: number; cmd: string };
            if (msg.cmd === 'register') {
              queueMicrotask(() => worker.onmessage?.({ data: { id: msg.id, data: {} } }));
              return;
            }
            if (msg.cmd === 'layout') {
              queueMicrotask(() => {
                onError?.({
                  get error() {
                    errorPropertyReads += 1;
                    return workerBoom;
                  },
                });
              });
            }
          },
          terminate() {
            terminated += 1;
          },
        };
        return worker;
      },
    });
    await expect(errorWorkerEngine.compute(input, {}, { signal: new AbortController().signal })).rejects.toBe(
      workerBoom,
    );
    expect(terminated).toBe(1);
    expect(errorListeners).toBe(0);
    expect(errorPropertyReads).toBe(1);

    // 2. Synchronous throw inside elkFactory.layout() cleans up abort listener without unhandledRejection.
    const syncBoom = new Error('sync layout throw');
    const syncThrowEngine = createElkLayoutEngine({
      id: 'elk-sync-throw',
      elkFactory: () => ({
        layout() {
          throw syncBoom;
        },
      }),
    });
    const syncController = new AbortController();
    await expect(syncThrowEngine.compute(input, {}, { signal: syncController.signal })).rejects.toBe(syncBoom);
    // Aborting after failure must not trigger unhandled rejection.
    syncController.abort(new Error('late abort'));

    // 3. Setup-time worker error while signal aborts during addEventListener cleans up without unhandledRejection.
    let setupTerminated = 0;
    let setupListeners = 0;
    const setupAbortController = new AbortController();
    const setupAbortReason = new Error('abort during worker setup');
    const setupErrorEngine = createElkLayoutEngine({
      id: 'elk-setup-error',
      workerFactory: (): ElkWorkerLike => {
        let onError: ((event: unknown) => void) | undefined;
        const worker: MockElkWorker = {
          onmessage: null,
          addEventListener(_type, listener) {
            setupListeners += 1;
            onError = listener;
            setupAbortController.abort(setupAbortReason);
            listener({ message: 'worker failed during setup' });
          },
          removeEventListener(_type, listener) {
            if (onError === listener) {
              setupListeners -= 1;
              onError = undefined;
            }
          },
          postMessage() {},
          terminate() {
            setupTerminated += 1;
          },
        };
        return worker;
      },
    });
    await expect(setupErrorEngine.compute(input, {}, { signal: setupAbortController.signal })).rejects.toBe(
      setupAbortReason,
    );
    expect(setupTerminated).toBe(1);
    expect(setupListeners).toBe(0);

    // 4. Synchronous worker 'error' during setup (without aborting signal) skips layout postMessage and terminates.
    let setupOnlyTerminated = 0;
    let layoutPostMessages = 0;
    const setupOnlyBoom = new Error('sync worker setup crash');
    const setupOnlyErrorEngine = createElkLayoutEngine({
      id: 'elk-setup-only-error',
      workerFactory: (): ElkWorkerLike => {
        const worker: MockElkWorker = {
          onmessage: null,
          addEventListener(_type, listener) {
            listener({ error: setupOnlyBoom });
          },
          removeEventListener() {},
          postMessage(message: unknown) {
            const msg = message as { cmd?: string };
            if (msg.cmd === 'layout') layoutPostMessages += 1;
          },
          terminate() {
            setupOnlyTerminated += 1;
          },
        };
        return worker;
      },
    });
    await expect(setupOnlyErrorEngine.compute(input, {}, { signal: new AbortController().signal })).rejects.toBe(
      setupOnlyBoom,
    );
    expect(setupOnlyTerminated).toBe(1);
    expect(layoutPostMessages).toBe(0);

    // 5. Abort triggered inside workerFactory() terminates created worker before new ElkApi() / postMessage.
    let factoryAbortTerminated = 0;
    let factoryAbortPosted = 0;
    const factoryAbortController = new AbortController();
    const factoryAbortReason = new Error('aborted during workerFactory');
    const factoryAbortEngine = createElkLayoutEngine({
      id: 'elk-factory-abort',
      workerFactory: (): ElkWorkerLike => {
        factoryAbortController.abort(factoryAbortReason);
        return {
          onmessage: null,
          postMessage() {
            factoryAbortPosted += 1;
          },
          terminate() {
            factoryAbortTerminated += 1;
          },
        };
      },
    });
    await expect(factoryAbortEngine.compute(input, {}, { signal: factoryAbortController.signal })).rejects.toBe(
      factoryAbortReason,
    );
    expect(factoryAbortTerminated).toBe(1);
    expect(factoryAbortPosted).toBe(0);

    // 6. Explicit null engine id is rejected instead of coerced to 'elk'.
    expect(() => createElkLayoutEngine({ id: null as never })).toThrow(TypeError);

    // 7. Synchronous worker.postMessage throw during register rejects, terminates once, and leaks no unhandledRejection.
    let registerThrowTerminated = 0;
    let registerThrowLayoutCalls = 0;
    const registerThrowError = new Error('worker postMessage boom');
    const registerThrowEngine = createElkLayoutEngine({
      id: 'elk-register-throw',
      workerFactory: (): ElkWorkerLike => ({
        onmessage: null,
        postMessage(message: unknown) {
          const msg = message as { cmd?: string };
          if (msg.cmd === 'layout') registerThrowLayoutCalls += 1;
          throw registerThrowError;
        },
        terminate() {
          registerThrowTerminated += 1;
        },
      }),
    });
    await expect(registerThrowEngine.compute(input, {}, { signal: new AbortController().signal })).rejects.toBe(
      registerThrowError,
    );
    expect(registerThrowTerminated).toBe(1);
    expect(registerThrowLayoutCalls).toBe(0);

    // 8. Worker error reply to register rejects promptly (does not hang), terminates once, and leaks no unhandledRejection.
    let registerReplyTerminated = 0;
    const registerReplyError = new Error('worker register rejected');
    const registerReplyEngine = createElkLayoutEngine({
      id: 'elk-register-reply-error',
      workerFactory: (): ElkWorkerLike => {
        const worker: MockElkWorker = {
          onmessage: null,
          postMessage(message: unknown) {
            const msg = message as { id: number; cmd?: string };
            if (msg.cmd === 'register') {
              queueMicrotask(() => {
                worker.onmessage?.({ data: { id: msg.id, error: registerReplyError } });
              });
            }
          },
          terminate() {
            registerReplyTerminated += 1;
          },
        };
        return worker;
      },
    });
    const registerReplyOutcome = await Promise.race([
      registerReplyEngine.compute(input, {}, { signal: new AbortController().signal }).then(
        () => 'resolved' as const,
        (err: unknown) => err,
      ),
      new Promise<'hung'>((resolve) => setTimeout(() => resolve('hung'), 250)),
    ]);
    expect(registerReplyOutcome).toBe(registerReplyError);
    expect(registerReplyTerminated).toBe(1);

    // 9. Synchronous worker error reply inside register postMessage rejects promptly without posting layout.
    let syncRegisterTerminated = 0;
    let syncRegisterLayoutCalls = 0;
    const syncRegisterError = new Error('sync worker register rejected');
    const syncRegisterEngine = createElkLayoutEngine({
      id: 'elk-sync-register-error',
      workerFactory: (): ElkWorkerLike => {
        const worker: MockElkWorker = {
          onmessage: null,
          postMessage(message: unknown) {
            const msg = message as { id: number; cmd?: string };
            if (msg.cmd === 'layout') syncRegisterLayoutCalls += 1;
            if (msg.cmd === 'register') {
              worker.onmessage?.({ data: { id: msg.id, error: syncRegisterError } });
            }
          },
          terminate() {
            syncRegisterTerminated += 1;
          },
        };
        return worker;
      },
    });
    await expect(syncRegisterEngine.compute(input, {}, { signal: new AbortController().signal })).rejects.toBe(
      syncRegisterError,
    );
    expect(syncRegisterTerminated).toBe(1);
    expect(syncRegisterLayoutCalls).toBe(0);

    // Flush microtasks/timers to surface any stray unhandledRejection.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(unhandled).toEqual([]);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('ELK layered handles compound nodes with side+offset ports and hierarchical boundary-crossing edges without crashing', async () => {
  const ext = nodeId('ext');
  const outer = nodeId('outer');
  const inner = nodeId('inner');
  const child = nodeId('child');

  // 1. External -> child edge crossing compound node with left/top side+offset ports (default & explicit FIXED_RATIO).
  for (const side of ['left', 'top'] as const) {
    for (const explicitConfig of [false, true]) {
      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        tx.nodes.add({ id: ext, type: 'task', position: { x: 0, y: 0 }, size: { width: 50, height: 50 }, data: null });
        tx.nodes.add({
          id: outer,
          type: 'group',
          position: { x: 100, y: 0 },
          size: { width: 200, height: 200 },
          data: null,
        });
        tx.nodes.add({
          id: child,
          type: 'task',
          position: { x: 120, y: 20 },
          size: { width: 50, height: 50 },
          parentId: outer,
          data: null,
        });
        tx.edges.add({
          id: edgeId('e1'),
          type: 'flow',
          source: { nodeId: ext },
          target: { nodeId: child },
          data: null,
        });
      });
      const input = createLayoutInput(kernel.read(), {
        mode: 'full',
        fixedNodeIds: [],
        ports: { [outer]: [{ id: 'pin', side, offset: 0.5 }] },
      });
      const proposal = await elkLayoutEngine.compute(
        input,
        explicitConfig ? { algorithm: 'layered', portConstraints: 'FIXED_RATIO' } : { algorithm: 'layered' },
        { signal: new AbortController().signal },
      );
      expect(proposal.positions).toHaveLength(3);
      for (const entry of proposal.positions) {
        expect(Number.isFinite(entry.position.x) && Number.isFinite(entry.position.y)).toBeTrue();
      }
      expect(proposal.sizes?.map((entry) => entry.id)).toEqual([outer]);
    }
  }

  // 2. Parent port -> child edge AND multi-level ext -> grandchild crossing outer & inner compound nodes.
  const nestedKernel = createCanvasKernel();
  nestedKernel.transact((tx) => {
    tx.nodes.add({ id: ext, type: 'task', position: { x: 0, y: 0 }, size: { width: 50, height: 50 }, data: null });
    tx.nodes.add({
      id: outer,
      type: 'group',
      position: { x: 100, y: 0 },
      size: { width: 240, height: 240 },
      data: null,
    });
    tx.nodes.add({
      id: inner,
      type: 'group',
      position: { x: 120, y: 20 },
      size: { width: 160, height: 160 },
      parentId: outer,
      data: null,
    });
    tx.nodes.add({
      id: child,
      type: 'task',
      position: { x: 140, y: 40 },
      size: { width: 50, height: 50 },
      parentId: inner,
      data: null,
    });
    tx.edges.add({
      id: edgeId('e-parent-child'),
      type: 'flow',
      source: { nodeId: outer, portId: 'pin' },
      target: { nodeId: child },
      data: null,
    });
    tx.edges.add({
      id: edgeId('e-ext-grandchild'),
      type: 'flow',
      source: { nodeId: ext },
      target: { nodeId: child },
      data: null,
    });
  });
  const nestedInput = createLayoutInput(nestedKernel.read(), {
    mode: 'full',
    fixedNodeIds: [],
    ports: {
      [outer]: [{ id: 'pin', side: 'left', offset: 0.5 }],
      [inner]: [{ id: 'inner-in', side: 'bottom', offset: 0.5 }],
    },
  });
  const nestedProposal = await elkLayoutEngine.compute(
    nestedInput,
    { algorithm: 'layered' },
    { signal: new AbortController().signal },
  );
  expect(Object.isFrozen(nestedProposal)).toBeTrue();
  expect(nestedProposal.positions).toHaveLength(4);
  expect(nestedProposal.sizes?.map((entry) => entry.id)).toEqual([inner, outer]);

  // 3. Exiting edge (child -> sibling) and selective per-compound FIXED_RATIO preservation in a mixed graph:
  //    inner is crossed by child -> sibling inside outer, while outer is only touched via outer:pout -> ext.
  const sibling = nodeId('sibling');
  const mixedKernel = createCanvasKernel();
  mixedKernel.transact((tx) => {
    tx.nodes.add({ id: ext, type: 'task', position: { x: 0, y: 0 }, size: { width: 50, height: 50 }, data: null });
    tx.nodes.add({
      id: outer,
      type: 'group',
      position: { x: 100, y: 0 },
      size: { width: 240, height: 240 },
      data: null,
    });
    tx.nodes.add({
      id: inner,
      type: 'group',
      position: { x: 120, y: 20 },
      size: { width: 120, height: 120 },
      parentId: outer,
      data: null,
    });
    tx.nodes.add({
      id: child,
      type: 'task',
      position: { x: 140, y: 40 },
      size: { width: 50, height: 50 },
      parentId: inner,
      data: null,
    });
    tx.nodes.add({
      id: sibling,
      type: 'task',
      position: { x: 260, y: 40 },
      size: { width: 50, height: 50 },
      parentId: outer,
      data: null,
    });
    tx.edges.add({
      id: edgeId('e-exit-inner'),
      type: 'flow',
      source: { nodeId: child },
      target: { nodeId: sibling },
      data: null,
    });
    tx.edges.add({
      id: edgeId('e-outer-ext'),
      type: 'flow',
      source: { nodeId: outer, portId: 'pout' },
      target: { nodeId: ext },
      data: null,
    });
  });
  let capturedMixedGraph: ElkGraphLike | undefined;
  const mixedSpyEngine = createElkLayoutEngine({
    id: 'elk-mixed-compound-spy',
    elkFactory: async () => {
      const module = await import('elkjs/lib/elk.bundled.js');
      const realElk = new module.default();
      return {
        async layout(graph: ElkGraphLike) {
          capturedMixedGraph = graph;
          return (await realElk.layout(graph as never)) as unknown as ElkGraphLike;
        },
      };
    },
  });
  const mixedInput = createLayoutInput(mixedKernel.read(), {
    mode: 'full',
    fixedNodeIds: [],
    ports: {
      [outer]: [{ id: 'pout', side: 'right', offset: 0.5 }],
      [inner]: [{ id: 'inner-out', side: 'right', offset: 0.5 }],
    },
  });
  const mixedProposal = await mixedSpyEngine.compute(
    mixedInput,
    { algorithm: 'layered' },
    { signal: new AbortController().signal },
  );
  expect(Object.isFrozen(mixedProposal)).toBeTrue();
  const outerElkNode = capturedMixedGraph!.children!.find((node) => (node.children?.length ?? 0) > 0)!;
  const innerElkNode = outerElkNode.children!.find((node) => (node.children?.length ?? 0) > 0)!;
  expect(outerElkNode.layoutOptions?.['elk.portConstraints']).toBe('FIXED_RATIO');
  expect(innerElkNode.layoutOptions?.['elk.portConstraints']).toBe('FIXED_ORDER');
});

test('createElkLayoutEngine honors AbortSignal while awaiting elkFactory without hanging or leaking unhandledRejection', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);

  try {
    const input = createLayoutInput(createCanvasKernel().read(), { mode: 'full', fixedNodeIds: [] });

    // 1. Hanging async elkFactory rejects promptly on AbortSignal.
    const hangingEngine = createElkLayoutEngine({
      id: 'elk-hanging-loader',
      elkFactory: () => new Promise(() => {}),
    });
    const controller = new AbortController();
    const cancelReason = new Error('cancelled during loadElk');
    const pending = hangingEngine.compute(input, { algorithm: 'layered' }, { signal: controller.signal });
    controller.abort(cancelReason);
    const outcome = await Promise.race([
      pending.then(
        () => 'resolved' as const,
        (error: unknown) => error,
      ),
      new Promise<'hung'>((resolve) => setTimeout(() => resolve('hung'), 200)),
    ]);
    expect(outcome).toBe(cancelReason);

    // 2. Late elkFactory rejection after abort clears cache for retries without unhandledRejection.
    let rejectFirstLoad!: (error: unknown) => void;
    let factoryCalls = 0;
    const retryEngine = createElkLayoutEngine({
      id: 'elk-retrying-loader',
      elkFactory: () => {
        factoryCalls += 1;
        if (factoryCalls === 1) {
          return new Promise((_resolve, reject) => {
            rejectFirstLoad = reject;
          });
        }
        return Promise.resolve({
          async layout(graph) {
            return graph;
          },
        });
      },
    });
    const retryController = new AbortController();
    const retryCancelReason = new Error('cancelled before loader rejected');
    const abortedCall = retryEngine.compute(input, { algorithm: 'layered' }, { signal: retryController.signal });
    retryController.abort(retryCancelReason);
    await expect(abortedCall).rejects.toBe(retryCancelReason);

    rejectFirstLoad(new Error('late factory failure'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(unhandled).toEqual([]);

    const proposal = await retryEngine.compute(
      input,
      { algorithm: 'layered' },
      { signal: new AbortController().signal },
    );
    expect(proposal.positions).toEqual([]);
    expect(factoryCalls).toBe(2);

    // 3. Synchronous abort+throw and abort+reject inside instance.layout() must not leak unhandledRejection.
    for (const mode of ['sync-throw', 'sync-reject'] as const) {
      const syncAbortController = new AbortController();
      const syncAbortReason = new Error(`aborted during layout (${mode})`);
      const syncAbortEngine = createElkLayoutEngine({
        id: `elk-sync-abort-${mode}`,
        elkFactory: async () => ({
          layout() {
            syncAbortController.abort(syncAbortReason);
            if (mode === 'sync-throw') throw new Error('sync layout throw after abort');
            return Promise.reject(new Error('sync layout rejection after abort'));
          },
        }),
      });
      await expect(
        syncAbortEngine.compute(input, { algorithm: 'layered' }, { signal: syncAbortController.signal }),
      ).rejects.toBe(syncAbortReason);
    }

    // 4. Signal aborted during config capture (after resolveCapabilities) must prevent invoking elkFactory at all.
    let configAbortFactoryCalls = 0;
    const configAbortController = new AbortController();
    const configAbortReason = new Error('aborted during config read');
    const configAbortEngine = createElkLayoutEngine({
      id: 'elk-config-abort',
      elkFactory: () => {
        configAbortFactoryCalls += 1;
        return Promise.reject(new Error('factory must not be invoked after config abort'));
      },
    });
    const abortingConfig = {
      algorithm: 'layered' as const,
      get direction(): 'RIGHT' {
        configAbortController.abort(configAbortReason);
        return 'RIGHT';
      },
    };
    await expect(
      configAbortEngine.compute(input, abortingConfig, { signal: configAbortController.signal }),
    ).rejects.toBe(configAbortReason);
    expect(configAbortFactoryCalls).toBe(0);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(unhandled).toEqual([]);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});
