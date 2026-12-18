import { expect, test } from 'bun:test';

import {
  DiagnosticsError,
  DiagnosticValueError,
  NodeBraidError,
  diagnosticEvents,
  describeDiagnosticEvent,
  describeError,
  describeNonFiniteNumber,
  normalizeDiagnosticAttributes,
  type DiagnosticEvent,
} from '../src';

test('the Diagnostics event catalog has stable searchable names', () => {
  expect(diagnosticEvents).toEqual({
    sinkFault: 'nodebraid.diagnostics.sink.fault',
    faultReportingFault: 'nodebraid.diagnostics.fault-reporting.fault',
  });
});

test('Diagnostic normalization rejects an accessor without invoking it', () => {
  let reads = 0;
  const attributes = {};
  Object.defineProperty(attributes, 'secret', {
    enumerable: true,
    get() {
      reads += 1;
      return 'hidden';
    },
  });

  expect(() => normalizeDiagnosticAttributes(attributes)).toThrow(
    'Diagnostic value at attributes.secret must use a data property; received accessor.',
  );
  expect(reads).toBe(0);
});

test('Diagnostic normalization rejects a Symbol key instead of dropping it', () => {
  const secret = Symbol('secret');
  const attributes = { [secret]: 'hidden' };

  expect(() => normalizeDiagnosticAttributes(attributes)).toThrow(
    'Diagnostic value at attributes must use string keys; received Symbol(secret).',
  );
});

test('Diagnostic arrays are normalized without executing an input map method', () => {
  let calls = 0;
  const values = [{ count: 2 }];
  Object.defineProperty(values, 'map', {
    value() {
      calls += 1;
      return [Number.NaN];
    },
  });

  const normalized = normalizeDiagnosticAttributes({ values });
  values[0]!.count = 3;

  expect(calls).toBe(0);
  expect(normalized.values).toEqual([{ count: 2 }]);
  expect(Object.isFrozen(normalized.values)).toBeTrue();
  expect(Object.isFrozen(normalized.values[0])).toBeTrue();
  expect(JSON.stringify(normalized)).toBe('{"values":[{"count":2}]}');
});

test.each(['own', 'inherited'] as const)(
  'Diagnostic normalization rejects %s array index accessors without invoking them',
  (ownership) => {
    let reads = 0;
    const values = new Array<number>(1);
    const owner = ownership === 'own' ? values : Object.create(Array.prototype);
    Object.defineProperty(owner, '0', {
      get() {
        reads += 1;
        return 1;
      },
    });
    if (ownership === 'inherited') Object.setPrototypeOf(values, owner);

    expect(() => normalizeDiagnosticAttributes({ nested: { values } })).toThrow(
      'Diagnostic value at attributes.nested.values[0] must use a data property; received accessor.',
    );
    expect(reads).toBe(0);
  },
);

test('Diagnostic arrays reject Symbol keys instead of dropping them', () => {
  const values = Object.assign([1], { [Symbol('secret')]: 'hidden' });

  expect(() => normalizeDiagnosticAttributes({ values })).toThrow(
    'Diagnostic value at attributes.values must use string keys; received Symbol(secret).',
  );
});

test('Diagnostic arrays validate inherited elements instead of replacing them with holes', () => {
  const values = new Array<number>(1);
  Object.setPrototypeOf(values, Object.create(Array.prototype, { 0: { value: Number.NaN } }));

  expect(() => normalizeDiagnosticAttributes({ values })).toThrow(
    'Diagnostic value at attributes.values[0] must be finite; received NaN.',
  );
});

test('Diagnostic arrays copy inherited data while preserving genuine holes', () => {
  const inherited = { count: 2 };
  const values = new Array<{ count: number }>(2);
  Object.setPrototypeOf(values, Object.create(Array.prototype, { 0: { value: inherited } }));

  const normalized = normalizeDiagnosticAttributes({ values });
  inherited.count = 3;

  expect(normalized.values[0]).toEqual({ count: 2 });
  expect(Object.isFrozen(normalized.values[0])).toBeTrue();
  expect(normalized.values.length).toBe(2);
  expect(Object.hasOwn(normalized.values, 1)).toBeFalse();
});

test('Diagnostic arrays are copied without reading a constructor hook', () => {
  const values = [1];
  Object.defineProperty(values, 'constructor', {
    get() {
      throw new Error('Input constructor must not run.');
    },
  });

  expect(normalizeDiagnosticAttributes({ values })).toEqual({ values: [1] });
});

test('structural error details reject an unsafe nested array element at its exact path', () => {
  expect(() => new DiagnosticsError('INVALID_EVENT', 'Invalid event.', { values: [[Number.NaN]] })).toThrow(
    'Diagnostic value at details.values[0][0] must be finite; received NaN.',
  );
});

test('describeNonFiniteNumber provides the canonical diagnostic representation', () => {
  expect([
    describeNonFiniteNumber(Number.NaN),
    describeNonFiniteNumber(Number.POSITIVE_INFINITY),
    describeNonFiniteNumber(Number.NEGATIVE_INFINITY),
  ]).toEqual(['nan', 'positive-infinity', 'negative-infinity']);
  expect(() => describeNonFiniteNumber(0)).toThrow('Expected a non-finite number; received 0.');
});

class ExampleError extends NodeBraidError<
  'example',
  'BROKEN',
  Readonly<{ field: string; nested: Readonly<{ count: number }> }>
> {
  override readonly name = 'ExampleError';

  constructor(cause: unknown) {
    super('example', 'BROKEN', 'Example failed.', {
      details: { field: 'selection', nested: { count: 2 } },
      cause,
    });
  }
}

test('a NodeBraid structural error exposes stable identity, cause, and immutable details', () => {
  const cause = new Error('upstream failed');
  const error = new ExampleError(cause);

  expect({
    isError: error instanceof Error,
    name: error.name,
    domain: error.domain,
    code: error.code,
    message: error.message,
    causeIdentity: error.cause === cause,
    details: error.details,
    detailsFrozen: Object.isFrozen(error.details),
    nestedFrozen: Object.isFrozen(error.details.nested),
  }).toEqual({
    isError: true,
    name: 'ExampleError',
    domain: 'example',
    code: 'BROKEN',
    message: 'Example failed.',
    causeIdentity: true,
    details: { field: 'selection', nested: { count: 2 } },
    detailsFrozen: true,
    nestedFrozen: true,
  });
});

test('a NodeBraid structural error rejects an unsafe detail at its exact path', () => {
  expect(
    () =>
      new (class extends NodeBraidError<'example', 'UNSAFE'> {
        constructor() {
          super('example', 'UNSAFE', 'Unsafe details.', {
            details: { nested: { callback: () => undefined } } as never,
          });
        }
      })(),
  ).toThrow('Diagnostic value at details.nested.callback must be JSON-safe; received function.');
});

test('a NodeBraid structural error rejects a non-finite numeric detail', () => {
  expect(
    () =>
      new (class extends NodeBraidError<'example', 'NON_FINITE'> {
        constructor() {
          super('example', 'NON_FINITE', 'Non-finite details.', {
            details: { coordinate: Number.NaN },
          });
        }
      })(),
  ).toThrow('Diagnostic value at details.coordinate must be finite; received NaN.');
});

test('a NodeBraid structural error rejects class instances instead of traversing them', () => {
  class Token {
    readonly name = 'kernel';
  }

  expect(
    () =>
      new (class extends NodeBraidError<'example', 'INSTANCE'> {
        constructor() {
          super('example', 'INSTANCE', 'Instance details.', {
            details: { token: new Token() } as never,
          });
        }
      })(),
  ).toThrow('Diagnostic value at details.token must be a plain record; received Token.');
});

test('a NodeBraid structural error rejects a circular detail at the first back-reference', () => {
  const details: Record<string, unknown> = {};
  details.self = details;

  expect(
    () =>
      new (class extends NodeBraidError<'example', 'CIRCULAR'> {
        constructor() {
          super('example', 'CIRCULAR', 'Circular details.', { details: details as never });
        }
      })(),
  ).toThrow('Diagnostic value at details.self must not be circular; first seen at details.');
});

test('describeError returns a JSON-ready NodeBraid error with its original cause', () => {
  const error = new ExampleError(new Error('upstream failed'));
  const description = describeError(error);

  expect(description).toEqual({
    kind: 'nodebraid',
    name: 'ExampleError',
    message: 'Example failed.',
    stack: expect.any(String),
    domain: 'example',
    code: 'BROKEN',
    details: { field: 'selection', nested: { count: 2 } },
    cause: {
      kind: 'error',
      name: 'Error',
      message: 'upstream failed',
      stack: expect.any(String),
    },
  });
  expect(JSON.parse(JSON.stringify(description))).toEqual(description);
});

test('describeError preserves nested AggregateError stages', () => {
  const error = new AggregateError(
    [new Error('first disposer failed'), new AggregateError([new Error('child failed')], 'Child cleanup failed.')],
    'Host cleanup failed.',
  );

  expect(describeError(error)).toEqual({
    kind: 'aggregate',
    name: 'AggregateError',
    message: 'Host cleanup failed.',
    stack: expect.any(String),
    errors: [
      {
        kind: 'error',
        name: 'Error',
        message: 'first disposer failed',
        stack: expect.any(String),
      },
      {
        kind: 'aggregate',
        name: 'AggregateError',
        message: 'Child cleanup failed.',
        stack: expect.any(String),
        errors: [
          {
            kind: 'error',
            name: 'Error',
            message: 'child failed',
            stack: expect.any(String),
          },
        ],
      },
    ],
  });
});

test('describeError represents a circular cause as an explicit reference', () => {
  const error = new Error('cause loop');
  error.cause = error;

  expect(describeError(error)).toEqual({
    kind: 'error',
    name: 'Error',
    message: 'cause loop',
    stack: expect.any(String),
    cause: { kind: 'circular', reference: '$' },
  });
});

test('describeError preserves a safe primitive thrown value', () => {
  expect(describeError('boom')).toEqual({
    kind: 'unknown',
    type: 'string',
    value: 'boom',
  });
});

test('describeDiagnosticEvent replaces the raw error with its JSON-ready description', () => {
  const rawError = new ExampleError(new Error('upstream failed'));
  const event: DiagnosticEvent = Object.freeze({
    version: 1,
    id: 'canvas.event.4',
    sequence: 4,
    timestamp: 123,
    name: 'nodebraid.runtime.installation.status.changed',
    level: 'error',
    scope: Object.freeze({ hostId: 'canvas', installationId: 'canvas.installation.2' }),
    attributes: Object.freeze({ from: 'active', to: 'failed' }),
    error: rawError,
  });

  const description = describeDiagnosticEvent(event);

  expect(description).toEqual({
    ...event,
    error: {
      kind: 'nodebraid',
      name: 'ExampleError',
      message: 'Example failed.',
      stack: expect.any(String),
      domain: 'example',
      code: 'BROKEN',
      details: { field: 'selection', nested: { count: 2 } },
      cause: {
        kind: 'error',
        name: 'Error',
        message: 'upstream failed',
        stack: expect.any(String),
      },
    },
  });
  expect(description.error).not.toBe(rawError);
  expect(JSON.parse(JSON.stringify(description))).toEqual(description);
});

test('normalizeDiagnosticAttributes and NodeBraidError enforce plain-record roots and single-pass option reads', () => {
  const nullPrototypeRoot = Object.assign(Object.create(null) as Record<string, number>, { ok: 1 });
  const normalizedNullPrototype = normalizeDiagnosticAttributes(nullPrototypeRoot);
  expect(normalizedNullPrototype).toEqual({ ok: 1 });
  expect(Object.isFrozen(normalizedNullPrototype)).toBe(true);

  const nonRecords: readonly [unknown, Readonly<Record<string, string>>][] = [
    [['arr'], { issue: 'NON_PLAIN_OBJECT', receivedClass: 'Array' }],
    ['str', { issue: 'NON_PLAIN_OBJECT', receivedType: 'string' }],
    [42, { issue: 'NON_PLAIN_OBJECT', receivedType: 'number' }],
    [true, { issue: 'NON_PLAIN_OBJECT', receivedType: 'boolean' }],
    [null, { issue: 'NON_PLAIN_OBJECT', receivedType: 'null' }],
    [undefined, { issue: 'NON_PLAIN_OBJECT', receivedType: 'undefined' }],
    [() => undefined, { issue: 'NON_PLAIN_OBJECT', receivedType: 'function' }],
    [new Date(), { issue: 'NON_PLAIN_OBJECT', receivedClass: 'Date' }],
  ];
  for (const [invalid, expectedTail] of nonRecords) {
    try {
      normalizeDiagnosticAttributes(invalid as never);
      throw new Error('Expected normalizeDiagnosticAttributes to reject non-record root.');
    } catch (error) {
      expect(error).toBeInstanceOf(DiagnosticValueError);
      expect((error as DiagnosticValueError).details).toEqual({ path: 'attributes', ...expectedTail });
    }
  }

  class DetailsError extends NodeBraidError<'example', 'DETAILS'> {
    constructor(options: unknown) {
      super('example', 'DETAILS', 'Details check.', options as never);
    }
  }

  const invalidDetailsCases: readonly [unknown, Readonly<Record<string, string>>][] = [
    [['arr'], { path: 'details', issue: 'NON_PLAIN_OBJECT', receivedClass: 'Array' }],
    ['str', { path: 'details', issue: 'NON_PLAIN_OBJECT', receivedType: 'string' }],
    [42, { path: 'details', issue: 'NON_PLAIN_OBJECT', receivedType: 'number' }],
    [true, { path: 'details', issue: 'NON_PLAIN_OBJECT', receivedType: 'boolean' }],
    [null, { path: 'details', issue: 'NON_PLAIN_OBJECT', receivedType: 'null' }],
    [false, { path: 'details', issue: 'NON_PLAIN_OBJECT', receivedType: 'boolean' }],
    [0, { path: 'details', issue: 'NON_PLAIN_OBJECT', receivedType: 'number' }],
    ['', { path: 'details', issue: 'NON_PLAIN_OBJECT', receivedType: 'string' }],
    [Number.NaN, { path: 'details', issue: 'NON_PLAIN_OBJECT', receivedType: 'number' }],
    [() => undefined, { path: 'details', issue: 'NON_PLAIN_OBJECT', receivedType: 'function' }],
    [new Date(), { path: 'details', issue: 'NON_PLAIN_OBJECT', receivedClass: 'Date' }],
  ];
  for (const [invalid, expectedDetails] of invalidDetailsCases) {
    for (const createError of [
      () => new DetailsError({ details: invalid }),
      () => new DiagnosticsError('INVALID_EVENT', 'Invalid.', invalid as never),
    ]) {
      try {
        createError();
        throw new Error('Expected NodeBraidError to reject invalid details.');
      } catch (error) {
        expect(error).toBeInstanceOf(DiagnosticValueError);
        expect((error as DiagnosticValueError).details).toEqual(expectedDetails);
      }
    }
  }

  expect(new DetailsError({ details: undefined }).details).toEqual({});
  expect(new DiagnosticsError('INVALID_EVENT', 'Invalid.', undefined).details).toEqual({});

  let causeReads = 0;
  let detailsReads = 0;
  const firstCause = new Error('first cause');
  const error = new DetailsError({
    get cause() {
      causeReads += 1;
      return causeReads === 1 ? firstCause : new Error('second cause');
    },
    get details() {
      detailsReads += 1;
      return detailsReads === 1 ? { ok: 1 } : { ok: 2 };
    },
  });
  expect(causeReads).toBe(1);
  expect(detailsReads).toBe(1);
  expect(error.cause).toBe(firstCause);
  expect(error.details).toEqual({ ok: 1 });
});

test('non-plain object rejection never invokes prototype constructor getters and handles non-string names safely', () => {
  class Token {}
  let constructorGetterCalls = 0;
  let nameGetterCalls = 0;
  const throwingConstructor = Object.create({
    get constructor(): never {
      constructorGetterCalls += 1;
      throw new Error('constructor getter must not run');
    },
  });
  const throwingName = Object.create({
    constructor: Object.defineProperty(() => undefined, 'name', {
      get(): never {
        nameGetterCalls += 1;
        throw new Error('constructor.name getter must not run');
      },
    }),
  });
  const symbolName = Object.create({ constructor: { name: Symbol('sym') } });
  const numericName = Object.create({ constructor: { name: 123 } });
  const emptyName = Object.create({ constructor: { name: '' } });
  const cyclicPrototype: object = new Proxy(
    {},
    {
      getPrototypeOf() {
        return cyclicPrototype;
      },
    },
  );
  const cyclicPrototypeObject = Object.create(cyclicPrototype);
  const inheritedToken = Object.create(new Token());
  const functionPrototypeObject = Object.create(Function.prototype);

  for (const candidate of [
    throwingConstructor,
    throwingName,
    symbolName,
    numericName,
    emptyName,
    cyclicPrototypeObject,
  ]) {
    try {
      normalizeDiagnosticAttributes({ value: candidate } as never);
      throw new Error('Expected non-plain object rejection.');
    } catch (error) {
      expect(error).toBeInstanceOf(DiagnosticValueError);
      expect((error as DiagnosticValueError).details).toEqual({
        path: 'attributes.value',
        issue: 'NON_PLAIN_OBJECT',
        receivedClass: 'object',
      });
    }
  }
  expect(constructorGetterCalls).toBe(0);
  expect(nameGetterCalls).toBe(0);

  for (const [candidate, expectedClass] of [
    [inheritedToken, 'Token'],
    [functionPrototypeObject, 'Function'],
  ] as const) {
    try {
      normalizeDiagnosticAttributes({ value: candidate } as never);
      throw new Error(`Expected ${expectedClass} instance rejection.`);
    } catch (error) {
      expect(error).toBeInstanceOf(DiagnosticValueError);
      expect((error as DiagnosticValueError).details).toEqual({
        path: 'attributes.value',
        issue: 'NON_PLAIN_OBJECT',
        receivedClass: expectedClass,
      });
    }
  }
});

test('Diagnostic array normalization reads length once with native ToLength semantics and preserves sparse holes', () => {
  const sparseTarget: number[] = [];
  sparseTarget[1] = 20;
  let stringLengthReads = 0;
  const sparseStringLength = new Proxy(sparseTarget, {
    get(target, key, receiver) {
      if (key === 'length') {
        stringLengthReads += 1;
        return '2';
      }
      return Reflect.get(target, key, receiver);
    },
  });
  const normalizedSparse = normalizeDiagnosticAttributes({ values: sparseStringLength as never });
  expect(stringLengthReads).toBe(1);
  expect((normalizedSparse.values as readonly unknown[]).length).toBe(2);
  expect(Object.hasOwn(normalizedSparse.values as object, 0)).toBe(false);
  expect((normalizedSparse.values as readonly unknown[])[1]).toBe(20);

  let valueOfCalls = 0;
  let fractionalLengthReads = 0;
  const fractionalLengthArray = new Proxy([10, 20], {
    get(target, key, receiver) {
      if (key === 'length') {
        fractionalLengthReads += 1;
        return {
          valueOf() {
            valueOfCalls += 1;
            return valueOfCalls === 1 ? 1.5 : 2;
          },
        };
      }
      return Reflect.get(target, key, receiver);
    },
  });
  expect(normalizeDiagnosticAttributes({ values: fractionalLengthArray as readonly number[] })).toEqual({
    values: [10],
  });
  expect(fractionalLengthReads).toBe(1);
  expect(valueOfCalls).toBe(1);

  const createLengthTrackingProxy = (lengthValue: unknown) => {
    let lengthReads = 0;
    let indexReads = 0;
    const proxy = new Proxy([10], {
      get(target, key, receiver) {
        if (key === 'length') {
          lengthReads += 1;
          return lengthValue;
        }
        if (key === '0') indexReads += 1;
        return Reflect.get(target, key, receiver);
      },
      getOwnPropertyDescriptor(target, key) {
        if (key === '0') indexReads += 1;
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    return {
      proxy,
      get lengthReads() {
        return lengthReads;
      },
      get indexReads() {
        return indexReads;
      },
    };
  };

  const positiveControl = createLengthTrackingProxy(1);
  expect(normalizeDiagnosticAttributes({ values: positiveControl.proxy as readonly number[] })).toEqual({
    values: [10],
  });
  expect(positiveControl.lengthReads).toBe(1);
  expect(positiveControl.indexReads).toBe(1);

  for (const emptyLength of [0, -1, 0.5, Number.NaN, undefined, '0']) {
    const tracked = createLengthTrackingProxy(emptyLength);
    expect(normalizeDiagnosticAttributes({ values: tracked.proxy as readonly number[] })).toEqual({ values: [] });
    expect(tracked.lengthReads).toBe(1);
    expect(tracked.indexReads).toBe(0);
  }

  for (const invalidLength of [1n, Symbol('length')]) {
    const tracked = createLengthTrackingProxy(invalidLength);
    expect(() => normalizeDiagnosticAttributes({ values: tracked.proxy as never })).toThrow(TypeError);
    expect(tracked.lengthReads).toBe(1);
    expect(tracked.indexReads).toBe(0);
  }
});

test('Diagnostic normalization ignores Array.prototype[0] when checking own symbol keys', () => {
  const original = Object.getOwnPropertyDescriptor(Array.prototype, 0);
  const ownSymbol = Symbol('own');

  for (const polluted of ['polluted', Symbol('polluted')]) {
    Object.defineProperty(Array.prototype, 0, {
      value: polluted,
      configurable: true,
      writable: true,
    });
    try {
      expect(normalizeDiagnosticAttributes({})).toEqual({});
      expect(normalizeDiagnosticAttributes({ count: 1, empty: [], nested: { items: [1, 'a'] } })).toEqual({
        count: 1,
        empty: [],
        nested: { items: [1, 'a'] },
      });
      const error = new DiagnosticsError('INVALID_EVENT', 'valid error', { a: 1 });
      expect(error).toBeInstanceOf(DiagnosticsError);
      expect(error.details).toEqual({ a: 1 });

      class CustomError extends NodeBraidError<'custom', 'TEST'> {
        constructor() {
          super('custom', 'TEST', 'custom error', { details: { ok: true, items: [1] } });
        }
      }
      const custom = new CustomError();
      expect(custom.details).toEqual({ ok: true, items: [1] });

      const withOwnSymbol: Record<PropertyKey, unknown> = { a: 1, [ownSymbol]: 'secret' };
      let symbolError: unknown;
      try {
        normalizeDiagnosticAttributes(withOwnSymbol as never);
      } catch (caught) {
        symbolError = caught;
      }
      expect(symbolError).toBeInstanceOf(DiagnosticValueError);
      expect((symbolError as DiagnosticValueError).details).toEqual({
        path: 'attributes',
        issue: 'SYMBOL_KEY',
        receivedKey: String(ownSymbol),
      });

      const arrayWithOwnSymbol: unknown[] = [];
      Object.defineProperty(arrayWithOwnSymbol, ownSymbol, { value: 'secret' });
      let arraySymbolError: unknown;
      try {
        normalizeDiagnosticAttributes({ list: arrayWithOwnSymbol as never });
      } catch (caught) {
        arraySymbolError = caught;
      }
      expect(arraySymbolError).toBeInstanceOf(DiagnosticValueError);
      expect((arraySymbolError as DiagnosticValueError).details).toEqual({
        path: 'attributes.list',
        issue: 'SYMBOL_KEY',
        receivedKey: String(ownSymbol),
      });
    } finally {
      if (original) {
        Object.defineProperty(Array.prototype, 0, original);
      } else {
        delete (Array.prototype as unknown as Record<number, unknown>)[0];
      }
    }
  }
});
