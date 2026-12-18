import { expect, test } from 'bun:test';
import { createCanvasKernel, nodeId } from '@nodebraid/kernel';
import { createLayoutInput, type LayoutInputOptions } from '../src';

const id = nodeId('a');
function createView() {
  const kernel = createCanvasKernel();
  kernel.transact((tx) =>
    tx.nodes.add({
      id,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    }),
  );
  return kernel.read();
}

test('Layout Input retains the Request mode accepted during validation', () => {
  let reads = 0;
  const input = createLayoutInput(createView(), {
    get mode() {
      return ++reads <= 2 ? 'full' : ('invalid' as LayoutInputOptions['mode']);
    },
    fixedNodeIds: [],
  });
  expect(input.mode).toBe('full');
  expect(reads).toBe(1);
  expect(Object.isFrozen(input)).toBeTrue();
});

test('Layout Input retains an accepted incremental Request mode', () => {
  let reads = 0;
  const input = createLayoutInput(createView(), {
    get mode() {
      return ++reads <= 3 ? 'incremental' : ('invalid' as LayoutInputOptions['mode']);
    },
    fixedNodeIds: [],
  });
  expect(input.mode).toBe('incremental');
  expect(reads).toBe(1);
});

test.each([
  { value: 'wrong', details: { issue: 'INVALID_MODE', mode: 'wrong' } },
  { value: null, details: { issue: 'INVALID_MODE', receivedType: 'null' } },
  { value: 42, details: { issue: 'INVALID_MODE', receivedType: 'number' } },
  { value: { privateValue: 'must-not-escape' }, details: { issue: 'INVALID_MODE', receivedType: 'object' } },
])('Layout rejects the first invalid mode with bounded details: %p', ({ value, details }) => {
  let reads = 0,
    received: unknown;
  try {
    createLayoutInput(createView(), {
      get mode() {
        return (++reads === 1 ? value : 'full') as LayoutInputOptions['mode'];
      },
      fixedNodeIds: [],
    });
  } catch (error) {
    received = error;
  }
  expect(received).toMatchObject({ code: 'INVALID_REQUEST', details });
  expect(reads).toBe(1);
  expect(JSON.stringify(received)).not.toContain('must-not-escape');
});

test('Layout preserves the original mode read failure before Fixed Node processing', () => {
  const failure = new Error('original mode read failed');
  let fixedReads = 0,
    received: unknown;
  try {
    createLayoutInput(createView(), {
      get mode(): never {
        throw failure;
      },
      get fixedNodeIds() {
        fixedReads += 1;
        return [];
      },
    });
  } catch (error) {
    received = error;
  }
  expect(received).toBe(failure);
  expect(fixedReads).toBe(0);
});

test('Layout rejects an invalid mode before later Fixed Node read failures', () => {
  const failure = new Error('later Fixed Node read must not replace validation');
  let fixedReads = 0,
    received: unknown;
  try {
    createLayoutInput(createView(), {
      mode: 'wrong' as LayoutInputOptions['mode'],
      get fixedNodeIds(): never {
        fixedReads += 1;
        throw failure;
      },
    });
  } catch (error) {
    received = error;
  }
  expect(received).toMatchObject({ code: 'INVALID_REQUEST', details: { issue: 'INVALID_MODE', mode: 'wrong' } });
  expect(fixedReads).toBe(0);
});

test('Fixed Node resolution cannot replace the Request mode already accepted', () => {
  const options = {
    mode: 'full' as const,
    get fixedNodeIds() {
      Reflect.set(options, 'mode', 'invalid');
      return [id];
    },
  };
  const input = createLayoutInput(createView(), options);
  expect(input.mode).toBe('full');
  expect(input.nodes[0]?.fixed).toBeTrue();
  expect(options.mode as string).toBe('invalid');
});

test('Layout preserves a Fixed Node iterator failure after one mode capture', () => {
  const failure = new Error('original Fixed Node traversal failure');
  const ids = [id];
  Object.defineProperty(ids, Symbol.iterator, {
    get() {
      throw failure;
    },
  });
  let modeReads = 0,
    received: unknown;
  try {
    createLayoutInput(createView(), {
      get mode(): LayoutInputOptions['mode'] {
        modeReads += 1;
        return 'full';
      },
      fixedNodeIds: ids,
    });
  } catch (error) {
    received = error;
  }
  expect(received).toBe(failure);
  expect(modeReads).toBe(1);
});

test('createLayoutInput rejects non-object options and non-string/malformed fixedNodeIds with bounded details', () => {
  const view = createView();

  for (const [badOptions, receivedType] of [
    [null, 'null'],
    [undefined, 'undefined'],
    [42, 'number'],
    ['full', 'string'],
    [[], 'array'],
    [() => undefined, 'function'],
  ] as const) {
    expect(() => createLayoutInput(view, badOptions as never)).toThrow(
      expect.objectContaining({
        name: 'LayoutError',
        code: 'INVALID_REQUEST',
        details: { issue: 'INVALID_OPTIONS', receivedType },
      }),
    );
  }

  for (const [badFixed, receivedType] of [
    [null, 'null'],
    [undefined, 'undefined'],
    [42, 'number'],
    ['a', 'string'],
    [true, 'boolean'],
    [1n, 'bigint'],
    [Symbol('ids'), 'symbol'],
    [{ secret: 'domain-secret' }, 'object'],
    [{ [Symbol.iterator]: () => null }, 'object'],
    [{ [Symbol.iterator]: () => ({ next: 42 }) }, 'object'],
    [{ [Symbol.iterator]: () => ({ next: () => null }) }, 'object'],
  ] as const) {
    let error: unknown;
    try {
      createLayoutInput(view, { mode: 'full', fixedNodeIds: badFixed as never });
    } catch (reason) {
      error = reason;
    }
    expect(error).toMatchObject({
      name: 'LayoutError',
      code: 'INVALID_REQUEST',
      details: { issue: 'INVALID_FIXED_NODES', receivedType },
    });
    expect(JSON.stringify(error)).not.toContain('domain-secret');
  }

  // Preserves Set and stateful iterable receiver via Reflect.apply with single-read [Symbol.iterator].
  const setInput = createLayoutInput(view, { mode: 'full', fixedNodeIds: new Set([id]) as never });
  expect(setInput.nodes[0]?.fixed).toBeTrue();

  let iteratorReads = 0;
  const statefulIterable = {
    targetId: id,
    get [Symbol.iterator]() {
      iteratorReads += 1;
      return function (this: { targetId: typeof id }) {
        expect(this).toBe(statefulIterable);
        let done = false;
        return {
          next: () => {
            if (done) return { done: true as const, value: undefined };
            done = true;
            return { done: false as const, value: this.targetId };
          },
        };
      };
    },
  };
  const customInput = createLayoutInput(view, { mode: 'full', fixedNodeIds: statefulIterable as never });
  expect(customInput.nodes[0]?.fixed).toBeTrue();
  expect(iteratorReads).toBe(1);

  // Closes iterators cleanly on early loop-body validation failure without masking the LayoutError.
  let closed = false;
  const throwingReturnIterable = {
    [Symbol.iterator]() {
      let yielded = false;
      return {
        next() {
          if (yielded) return { done: true as const, value: undefined };
          yielded = true;
          return { done: false as const, value: nodeId('missing') };
        },
        return(): never {
          closed = true;
          throw new Error('cleanup failure must not mask LayoutError');
        },
      };
    },
  };
  expect(() => createLayoutInput(view, { mode: 'full', fixedNodeIds: throwingReturnIterable as never })).toThrow(
    expect.objectContaining({
      name: 'LayoutError',
      code: 'INVALID_REQUEST',
      details: { issue: 'UNKNOWN_FIXED_NODE', nodeId: nodeId('missing') },
    }),
  );
  expect(closed).toBeTrue();

  // Propagates original iterator next() failure without invoking return().
  const nextFailure = new Error('original iterator next failure');
  let returnCalls = 0;
  const failingNextIterable = {
    [Symbol.iterator]() {
      return {
        next(): never {
          throw nextFailure;
        },
        return() {
          returnCalls += 1;
          return { done: true as const, value: undefined };
        },
      };
    },
  };
  let receivedNextError: unknown;
  try {
    createLayoutInput(view, { mode: 'full', fixedNodeIds: failingNextIterable as never });
  } catch (error) {
    receivedNextError = error;
  }
  expect(receivedNextError).toBe(nextFailure);
  expect(returnCalls).toBe(0);
});
