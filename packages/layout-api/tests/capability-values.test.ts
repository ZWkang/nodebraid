import { expect, test } from 'bun:test';
import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';

import { createLayoutInput, defineLayoutEngine, type LayoutCapabilities, type LayoutEngineDefinition } from '../src';

const capabilityNames = ['incremental', 'fixedNodes', 'selfLoops'] as const;
type Capability = (typeof capabilityNames)[number];
type Shape = 'prototype' | 'hidden-own' | 'enumerable-own';
const shapes: Shape[] = ['prototype', 'hidden-own', 'enumerable-own'];

function expectThrownValue(action: () => unknown, original: unknown): void {
  let threw = false;
  let caught: unknown;
  try {
    action();
  } catch (error) {
    threw = true;
    caught = error;
  }
  expect(threw).toBe(true);
  expect(caught).toBe(original);
}

test('retains inherited Capability values in the helper Engine', async () => {
  class SupportedCapabilities implements LayoutCapabilities {
    get incremental(): boolean {
      return true;
    }
    get fixedNodes(): boolean {
      return true;
    }
    get selfLoops(): boolean {
      return true;
    }
  }

  const supplied = new SupportedCapabilities();
  let calls = 0;
  const engine = defineLayoutEngine<void>({
    id: 'inherited-capabilities',
    capabilities: supplied,
    compute(input) {
      calls += 1;
      return { sourceRevision: input.revision, positions: [] };
    },
  });
  expect(engine.capabilities).toEqual({ incremental: true, fixedNodes: true, selfLoops: true });
  expect(Object.isFrozen(engine.capabilities)).toBe(true);
  expect(Object.isFrozen(supplied)).toBe(false);
  const input = createLayoutInput(createCanvasKernel().read(), { mode: 'incremental', fixedNodeIds: [] });
  await expect(engine.compute(input, undefined, { signal: new AbortController().signal })).resolves.toEqual({
    sourceRevision: 0,
    positions: [],
  });
  expect(calls).toBe(1);
});

function suppliedCapabilities(
  shape: Shape,
  values: { incremental: boolean; fixedNodes: boolean; selfLoops: boolean },
  failure?: { field: Capability; reason: unknown },
) {
  const counts = { incremental: 0, fixedNodes: 0, selfLoops: 0 };
  const metadata = { callerOwned: true };
  const symbol = Symbol('capability metadata');
  let supplied: LayoutCapabilities;
  const read = (field: Capability, receiver: unknown): boolean => {
    expect(receiver).toBe(supplied);
    counts[field] += 1;
    if (failure?.field === field) throw failure.reason;
    return values[field];
  };
  class Inherited implements LayoutCapabilities {
    readonly metadata = metadata;
    readonly [symbol] = metadata;
    get incremental(): boolean {
      return read('incremental', this);
    }
    get fixedNodes(): boolean {
      return read('fixedNodes', this);
    }
    get selfLoops(): boolean {
      return read('selfLoops', this);
    }
  }
  const own = {
    metadata,
    [symbol]: metadata,
    get incremental(): boolean {
      return read('incremental', this);
    },
    get fixedNodes(): boolean {
      return read('fixedNodes', this);
    },
    get selfLoops(): boolean {
      return read('selfLoops', this);
    },
  };
  if (shape === 'hidden-own') {
    for (const field of capabilityNames) Object.defineProperty(own, field, { enumerable: false });
  }
  supplied = shape === 'prototype' ? new Inherited() : own;
  return { supplied, counts, metadata, symbol };
}

function inputRequiringAllCapabilities() {
  const kernel = createCanvasKernel();
  const id = nodeId('fixed');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 0, height: 0 },
      data: null,
    });
    transaction.edges.add({
      id: edgeId('loop'),
      type: 'link',
      source: { nodeId: id, portId: '' },
      target: { nodeId: id, portId: '口' },
      data: null,
    });
  });
  return createLayoutInput(kernel.read(), { mode: 'incremental', fixedNodeIds: [id] });
}

for (const shape of shapes) {
  for (let mask = 0; mask < 8; mask += 1) {
    test(`owns all declared ${shape} Capability values for combination ${mask}`, async () => {
      const values = { incremental: (mask & 1) !== 0, fixedNodes: (mask & 2) !== 0, selfLoops: (mask & 4) !== 0 };
      const expected = { ...values };
      const source = suppliedCapabilities(shape, values);
      const originalPrototype = Object.getPrototypeOf(source.supplied);
      let capabilityReads = 0;
      let calls = 0;
      const config = { caller: Symbol('configuration') };
      const definition: LayoutEngineDefinition<typeof config> = {
        id: 'owned-capabilities',
        get capabilities() {
          capabilityReads += 1;
          expect(this).toBe(definition);
          return source.supplied;
        },
        compute(input, received) {
          calls += 1;
          expect(received).toBe(config);
          return {
            sourceRevision: input.revision,
            positions: input.nodes.map((node) => ({ id: node.id, position: node.position })),
          };
        },
      };
      const engine = defineLayoutEngine(definition);
      expect(engine.capabilities).toMatchObject(expected);
      expect(source.counts).toEqual({ incremental: 1, fixedNodes: 1, selfLoops: 1 });
      expect(capabilityReads).toBe(1);
      expect(Object.isFrozen(engine.capabilities)).toBe(true);
      expect(Object.isFrozen(source.supplied)).toBe(false);
      expect(Object.getPrototypeOf(source.supplied)).toBe(originalPrototype);
      expect(Reflect.get(engine.capabilities, 'metadata')).toBe(source.metadata);
      expect(Reflect.get(engine.capabilities, source.symbol)).toBe(source.metadata);
      expect(Object.isFrozen(source.metadata)).toBe(false);

      values.incremental = !values.incremental;
      values.fixedNodes = !values.fixedNodes;
      values.selfLoops = !values.selfLoops;
      const input = inputRequiringAllCapabilities();
      const computation = engine.compute(input, config, { signal: new AbortController().signal });
      const unsupported = capabilityNames.find((field) => !expected[field]);
      if (unsupported) {
        await expect(computation).rejects.toMatchObject({
          code: 'UNSUPPORTED_FEATURE',
          details: { feature: unsupported, providerId: 'owned-capabilities' },
        });
        expect(calls).toBe(0);
      } else {
        await expect(computation).resolves.toMatchObject({ sourceRevision: input.revision });
        expect(calls).toBe(1);
      }
      expect(engine.capabilities).toMatchObject(expected);
      expect(source.counts).toEqual({ incremental: 1, fixedNodes: 1, selfLoops: 1 });
      expect(capabilityReads).toBe(1);
    });
  }
}

const failures: unknown[] = [undefined, null, false, 0, '', Symbol('read failed')];
for (const shape of shapes) {
  for (const field of capabilityNames) {
    for (const [index, reason] of failures.entries()) {
      test(`preserves ${shape} ${field} read failure ${index}`, () => {
        const values = { incremental: true, fixedNodes: true, selfLoops: true };
        const source = suppliedCapabilities(shape, values, { field, reason });
        expectThrownValue(
          () =>
            defineLayoutEngine({
              id: 'failing-capability',
              capabilities: source.supplied,
              compute: (input) => ({ sourceRevision: input.revision, positions: [] }),
            }),
          reason,
        );
        expect(source.counts[field]).toBe(1);
        expect(Object.isFrozen(source.supplied)).toBe(false);
      });
    }
  }
}

test('preserves own enumerable copying order before materializing non-enumerable flags', () => {
  const first = new Error('own enumerable first');
  const later = new Error('hidden flag later');
  const reads: string[] = [];
  const supplied: LayoutCapabilities = {
    get selfLoops(): boolean {
      reads.push('selfLoops');
      throw first;
    },
    get incremental(): boolean {
      reads.push('incremental');
      throw later;
    },
    fixedNodes: true,
  };
  Object.defineProperty(supplied, 'incremental', { enumerable: false });
  expectThrownValue(
    () =>
      defineLayoutEngine({
        id: 'read-order',
        capabilities: supplied,
        compute: (input) => ({ sourceRevision: input.revision, positions: [] }),
      }),
    first,
  );
  expect(reads).toEqual(['selfLoops']);
});

test('preserves a capability-source getter failure without converting it to a Layout error', () => {
  const original = new Error('source failed');
  let reads = 0;
  const definition: LayoutEngineDefinition<void> = {
    id: 'source-failure',
    get capabilities(): LayoutCapabilities {
      expect(this).toBe(definition);
      reads += 1;
      throw original;
    },
    compute: (input) => ({ sourceRevision: input.revision, positions: [] }),
  };
  expectThrownValue(() => defineLayoutEngine(definition), original);
  expect(reads).toBe(1);
});

test('retains definition id and compute once while preserving receiver binding', async () => {
  let idReads = 0;
  let computeReads = 0;
  let originalCalls = 0;
  let replacementCalls = 0;
  let currentId = 'original-engine';
  const originalCompute: LayoutEngineDefinition<void>['compute'] = function (this: unknown, input) {
    expect(this).toBe(definition);
    originalCalls += 1;
    return {
      sourceRevision: input.revision,
      positions: input.nodes.map((node) => ({ id: node.id, position: { x: 12, y: 34 } })),
    };
  };
  let currentCompute = originalCompute;
  const definition: LayoutEngineDefinition<void> = {
    get id() {
      expect(this).toBe(definition);
      idReads += 1;
      return currentId;
    },
    capabilities: { incremental: false, fixedNodes: false, selfLoops: false },
    get compute() {
      expect(this).toBe(definition);
      computeReads += 1;
      return currentCompute;
    },
  };

  const engine = defineLayoutEngine(definition);
  currentId = 'mutated-engine';
  currentCompute = (input) => {
    replacementCalls += 1;
    return {
      sourceRevision: input.revision,
      positions: input.nodes.map((node) => ({ id: node.id, position: { x: 99, y: 99 } })),
    };
  };

  const kernel = createCanvasKernel();
  const id = nodeId('task');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  const fullInput = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });
  const incrementalInput = createLayoutInput(kernel.read(), { mode: 'incremental', fixedNodeIds: [] });

  expect(engine.id).toBe('original-engine');
  await expect(engine.compute(fullInput, undefined, { signal: new AbortController().signal })).resolves.toEqual({
    sourceRevision: fullInput.revision,
    positions: [{ id, position: { x: 12, y: 34 } }],
  });
  await expect(
    engine.compute(incrementalInput, undefined, { signal: new AbortController().signal }),
  ).rejects.toMatchObject({
    code: 'UNSUPPORTED_FEATURE',
    details: { feature: 'incremental', providerId: 'original-engine' },
  });
  expect({ idReads, computeReads, originalCalls, replacementCalls }).toEqual({
    idReads: 1,
    computeReads: 1,
    originalCalls: 1,
    replacementCalls: 0,
  });
});

test('preserves definition id and compute getter failures at creation time in read order', () => {
  const idFailure = { source: 'definition.id' };
  const computeFailure = { source: 'definition.compute' };
  let computeReads = 0;
  expectThrownValue(
    () =>
      defineLayoutEngine({
        capabilities: { incremental: false, fixedNodes: false, selfLoops: false },
        get id(): string {
          throw idFailure;
        },
        get compute(): LayoutEngineDefinition<void>['compute'] {
          computeReads += 1;
          throw computeFailure;
        },
      }),
    idFailure,
  );
  expect(computeReads).toBe(0);

  expectThrownValue(
    () =>
      defineLayoutEngine({
        capabilities: { incremental: false, fixedNodes: false, selfLoops: false },
        id: 'failing-compute',
        get compute(): LayoutEngineDefinition<void>['compute'] {
          computeReads += 1;
          throw computeFailure;
        },
      }),
    computeFailure,
  );
  expect(computeReads).toBe(1);
});

test('rejects non-object capabilities upfront with LayoutError(INVALID_REQUEST) in defineLayoutEngine and resolveCapabilities', async () => {
  for (const [badCapabilities, receivedType] of [
    [null, 'null'],
    [undefined, 'undefined'],
    [42, 'number'],
    ['caps', 'string'],
    [[], 'array'],
  ] as const) {
    expect(() =>
      defineLayoutEngine({
        id: 'bad-static-caps',
        capabilities: badCapabilities as never,
        compute: (input) => ({ sourceRevision: input.revision, positions: [] }),
      }),
    ).toThrow(
      expect.objectContaining({
        name: 'LayoutError',
        code: 'INVALID_REQUEST',
        details: { issue: 'INVALID_CAPABILITIES', receivedType },
      }),
    );

    let computeCalls = 0;
    const engine = defineLayoutEngine({
      id: 'bad-resolved-caps',
      capabilities: { incremental: false, fixedNodes: false, selfLoops: false },
      resolveCapabilities: () => badCapabilities as never,
      compute: (input) => {
        computeCalls += 1;
        return { sourceRevision: input.revision, positions: [] };
      },
    });
    const input = createLayoutInput(createCanvasKernel().read(), { mode: 'full', fixedNodeIds: [] });
    await expect(engine.compute(input, {}, { signal: new AbortController().signal })).rejects.toMatchObject({
      name: 'LayoutError',
      code: 'INVALID_REQUEST',
      details: { issue: 'INVALID_CAPABILITIES', receivedType },
    });
    expect(computeCalls).toBe(0);
  }
});

test('preserves non-plain config instances and guards throwing getPrototypeOf traps during memoization', async () => {
  class PrivateConfig {
    #value: number;
    constructor(value: number) {
      this.#value = value;
    }
    read(): number {
      return this.#value;
    }
  }

  const privateConfig = new PrivateConfig(7);
  const mapConfig = new Map([['k', 1]]);
  const throwingProtoProxy = new Proxy(
    { flag: 'ok' },
    {
      getPrototypeOf() {
        throw new Error('getPrototypeOf trap failed');
      },
    },
  );
  const seen: unknown[] = [];
  const engine = defineLayoutEngine<unknown>({
    id: 'non-plain-config',
    capabilities: { incremental: false, fixedNodes: false, selfLoops: false },
    resolveCapabilities(config) {
      if (config === privateConfig) {
        expect((config as PrivateConfig).read()).toBe(7);
      } else if (config === mapConfig) {
        expect((config as Map<string, number>).get('k')).toBe(1);
      }
      return { incremental: false, fixedNodes: false, selfLoops: false };
    },
    compute(input, config) {
      if (config === privateConfig) {
        seen.push((config as PrivateConfig).read());
      } else if (config === mapConfig) {
        seen.push((config as Map<string, number>).get('k'));
      } else {
        seen.push(Reflect.get(config as object, 'flag'));
      }
      return { sourceRevision: input.revision, positions: [] };
    },
  });

  const input = createLayoutInput(createCanvasKernel().read(), { mode: 'full', fixedNodeIds: [] });
  await expect(engine.compute(input, privateConfig, { signal: new AbortController().signal })).resolves.toEqual({
    sourceRevision: 0,
    positions: [],
  });
  await expect(engine.compute(input, mapConfig, { signal: new AbortController().signal })).resolves.toEqual({
    sourceRevision: 0,
    positions: [],
  });
  await expect(engine.compute(input, throwingProtoProxy, { signal: new AbortController().signal })).resolves.toEqual({
    sourceRevision: 0,
    positions: [],
  });
  expect(seen).toEqual([7, 1, 'ok']);
});
