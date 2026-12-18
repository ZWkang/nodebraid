import { expect, test } from 'bun:test';

import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';
import { createLayoutInput } from '@nodebraid/layout-api';
import { registerFullLayoutProviderContract } from '../../../tests/layout-provider-contract';

import { elkLayoutEngine } from '../src';

test('ELK computes deterministic top-left world positions for a full Layout Input', async () => {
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

  const proposal = await elkLayoutEngine.compute(
    input,
    {
      algorithm: 'layered',
      direction: 'RIGHT',
      nodeSpacing: 20,
      layerSpacing: 50,
      padding: 0,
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

for (const { algorithm, mode } of [
  { algorithm: 'layered', mode: 'full' },
  { algorithm: 'stress', mode: 'full' },
  { algorithm: 'stress', mode: 'incremental' },
] as const) {
  test(`ELK ${algorithm} ${mode} treats seed zero as the fixed default seed`, async () => {
    const kernel = createCanvasKernel();
    const ids = Array.from({ length: 12 }, (_, index) => nodeId(`zero-seed-${index}`));
    kernel.transact((transaction) => {
      for (const [index, id] of ids.entries()) {
        transaction.nodes.add({
          id,
          type: 'task',
          position: mode === 'full' ? { x: 0, y: 0 } : { x: (index % 4) * 100, y: Math.floor(index / 4) * 80 },
          size: { width: 40, height: 20 },
          data: null,
        });
        for (const delta of [1, 4]) {
          transaction.edges.add({
            id: edgeId(`zero-seed-${index}-${delta}`),
            type: 'flow',
            source: { nodeId: id },
            target: { nodeId: ids[(index + delta) % ids.length]! },
            data: null,
          });
        }
      }
    });
    const input = createLayoutInput(kernel.read(), { mode, fixedNodeIds: mode === 'incremental' ? [ids[0]!] : [] });
    const context = { signal: new AbortController().signal };
    const compute = (randomSeed: number) =>
      elkLayoutEngine.compute(input, Object.freeze({ algorithm, randomSeed }), context);
    const expected = await compute(1);

    for (const seed of [0, -0, 0]) expect(await compute(seed)).toEqual(expected);
  });
}

test('ELK rejects non-integer and unsafe seeds', async () => {
  const input = createLayoutInput(createCanvasKernel().read(), { mode: 'full', fixedNodeIds: [] });
  for (const randomSeed of [Number.NaN, Number.POSITIVE_INFINITY, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    await expect(
      elkLayoutEngine.compute(input, { randomSeed }, { signal: new AbortController().signal }),
    ).rejects.toBeInstanceOf(RangeError);
  }
});

registerFullLayoutProviderContract({
  name: 'ELK',
  engine: elkLayoutEngine,
  config: {},
  capabilities: {
    incremental: false,
    fixedNodes: false,
    selfLoops: true,
    nested: true,
    subset: true,
    ports: true,
    edgeRouting: true,
  },
});

test('ELK rejects a non-finite Provider configuration before layout', async () => {
  const input = createLayoutInput(createCanvasKernel().read(), { mode: 'full', fixedNodeIds: [] });

  let error: unknown;
  try {
    await elkLayoutEngine.compute(input, { nodeSpacing: Number.NaN }, { signal: new AbortController().signal });
  } catch (reason) {
    error = reason;
  }

  expect({ type: error?.constructor.name, message: (error as Error | undefined)?.message }).toEqual({
    type: 'RangeError',
    message: 'ELK nodeSpacing must be a finite non-negative number.',
  });
});

test('ELK rejects non-object, null, array, and null-field configs without reading later getters', async () => {
  const input = createLayoutInput(createCanvasKernel().read(), { mode: 'full', fixedNodeIds: [] });
  const context = { signal: new AbortController().signal };

  for (const invalidConfig of [undefined, null, 42, 'bad', []]) {
    await expect(elkLayoutEngine.compute(input, invalidConfig as never, context)).rejects.toBeInstanceOf(TypeError);
  }

  await expect(elkLayoutEngine.compute(input, { algorithm: null as never }, context)).rejects.toBeInstanceOf(TypeError);
  await expect(elkLayoutEngine.compute(input, { direction: null as never }, context)).rejects.toBeInstanceOf(TypeError);
  for (const field of ['nodeSpacing', 'layerSpacing', 'padding', 'randomSeed'] as const) {
    await expect(elkLayoutEngine.compute(input, { [field]: null as never }, context)).rejects.toBeInstanceOf(
      RangeError,
    );
  }

  let readLater = false;
  await expect(
    elkLayoutEngine.compute(
      input,
      {
        algorithm: 'invalid' as never,
        get direction(): never {
          readLater = true;
          throw new Error('must not read direction');
        },
      },
      context,
    ),
  ).rejects.toBeInstanceOf(TypeError);
  expect(readLater).toBeFalse();

  const reads = {
    algorithm: 0,
    direction: 0,
    nodeSpacing: 0,
    layerSpacing: 0,
    padding: 0,
    randomSeed: 0,
  };
  await elkLayoutEngine.compute(
    input,
    {
      get algorithm() {
        reads.algorithm += 1;
        return 'layered' as const;
      },
      get direction() {
        reads.direction += 1;
        return 'RIGHT' as const;
      },
      get nodeSpacing() {
        reads.nodeSpacing += 1;
        return 20;
      },
      get layerSpacing() {
        reads.layerSpacing += 1;
        return 50;
      },
      get padding() {
        reads.padding += 1;
        return 0;
      },
      get randomSeed() {
        reads.randomSeed += 1;
        return 7;
      },
    },
    context,
  );
  expect(reads).toEqual({
    algorithm: 1,
    direction: 1,
    nodeSpacing: 1,
    layerSpacing: 1,
    padding: 1,
    randomSeed: 1,
  });
});

test('ELK preserves int32 randomSeed boundaries and maps out-of-int32 safe integers deterministically', async () => {
  const kernel = createCanvasKernel();
  const ids = Array.from({ length: 12 }, (_, index) => nodeId(`big-seed-${index}`));
  kernel.transact((transaction) => {
    for (const [index, id] of ids.entries()) {
      transaction.nodes.add({
        id,
        type: 'task',
        position: { x: 0, y: 0 },
        size: { width: 40, height: 20 },
        data: null,
      });
      for (const delta of [1, 4]) {
        transaction.edges.add({
          id: edgeId(`big-seed-${index}-${delta}`),
          type: 'flow',
          source: { nodeId: id },
          target: { nodeId: ids[(index + delta) % ids.length]! },
          data: null,
        });
      }
    }
  });
  const input = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });
  const context = { signal: new AbortController().signal };

  const seed1 = await elkLayoutEngine.compute(input, { algorithm: 'stress', randomSeed: 1 }, context);
  const seedInt32MinA = await elkLayoutEngine.compute(
    input,
    { algorithm: 'stress', randomSeed: -2_147_483_648 },
    context,
  );
  const seedInt32MinB = await elkLayoutEngine.compute(
    input,
    { algorithm: 'stress', randomSeed: -2_147_483_648 },
    context,
  );
  const seedInt32Max = await elkLayoutEngine.compute(
    input,
    { algorithm: 'stress', randomSeed: 2_147_483_647 },
    context,
  );
  const seedOver32A = await elkLayoutEngine.compute(input, { algorithm: 'stress', randomSeed: 2_147_483_648 }, context);
  const seedOver32B = await elkLayoutEngine.compute(input, { algorithm: 'stress', randomSeed: 2_147_483_648 }, context);
  const seedMaxSafe = await elkLayoutEngine.compute(
    input,
    { algorithm: 'stress', randomSeed: Number.MAX_SAFE_INTEGER },
    context,
  );
  const seedMinSafe = await elkLayoutEngine.compute(
    input,
    { algorithm: 'stress', randomSeed: Number.MIN_SAFE_INTEGER },
    context,
  );

  expect(seedInt32MinA).toEqual(seedInt32MinB);
  expect(seedInt32MinA).not.toEqual(seed1);
  expect(seedInt32Max).not.toEqual(seed1);
  expect(seedInt32MinA).not.toEqual(seedInt32Max);
  expect(seedOver32A).toEqual(seedOver32B);
  expect(seedOver32A).not.toEqual(seed1);
  expect(seedMaxSafe).not.toEqual(seed1);
  expect(seedMinSafe).not.toEqual(seed1);
  expect(seedOver32A).not.toEqual(seedMaxSafe);

  const layeredA = await elkLayoutEngine.compute(
    input,
    { algorithm: 'layered', randomSeed: Number.MAX_SAFE_INTEGER },
    context,
  );
  const layeredB = await elkLayoutEngine.compute(
    input,
    { algorithm: 'layered', randomSeed: Number.MAX_SAFE_INTEGER },
    context,
  );
  expect(layeredA).toEqual(layeredB);
  expect(
    layeredA.positions.every(({ position }) => Number.isFinite(position.x) && Number.isFinite(position.y)),
  ).toBeTrue();
});
