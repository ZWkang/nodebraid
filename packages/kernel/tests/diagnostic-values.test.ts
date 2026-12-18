import { expect, test } from 'bun:test';

import { NodeBraidError } from '@nodebraid/diagnostics';

import { createCanvasKernel, edgeId, KernelError, nodeId, type KernelErrorCode } from '../src';

const alphaId = nodeId('alpha');
const betaId = nodeId('beta');
const flowId = edgeId('flow');
const plainSecret = { secret: 'domain-secret' };
const secretObject = {
  secret: 'domain-secret',
  toString() {
    return 'LEAKED';
  },
};

const unsafeNonStringValues: ReadonlyArray<{ label: string; value: unknown; receivedType: string }> = [
  { label: 'symbol', value: Symbol('bad'), receivedType: 'symbol' },
  { label: 'plain object', value: plainSecret, receivedType: 'object' },
  { label: 'object with toString', value: secretObject, receivedType: 'object' },
  { label: 'null', value: null, receivedType: 'null' },
  { label: 'undefined', value: undefined, receivedType: 'undefined' },
  { label: 'bigint', value: 1n, receivedType: 'bigint' },
  { label: 'function', value: () => undefined, receivedType: 'function' },
  { label: 'NaN', value: Number.NaN, receivedType: 'number' },
  { label: 'number', value: 42, receivedType: 'number' },
];

const unsafeNonNumberValues: ReadonlyArray<{ label: string; value: unknown; receivedType: string }> = [
  { label: 'string', value: '10', receivedType: 'string' },
  { label: 'negative string', value: '-5', receivedType: 'string' },
  { label: 'null', value: null, receivedType: 'null' },
  { label: 'undefined', value: undefined, receivedType: 'undefined' },
  { label: 'bigint', value: 1n, receivedType: 'bigint' },
  { label: 'symbol', value: Symbol('bad'), receivedType: 'symbol' },
  { label: 'plain object', value: plainSecret, receivedType: 'object' },
  { label: 'object with toString', value: secretObject, receivedType: 'object' },
  { label: 'function', value: () => undefined, receivedType: 'function' },
  { label: 'boolean', value: true, receivedType: 'boolean' },
];

function captureKernelError(action: () => void): KernelError {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(KernelError);
    expect(error).toBeInstanceOf(NodeBraidError);
    return error as KernelError;
  }
  throw new Error('Expected action to throw KernelError.');
}

function assertBoundedKernelError(
  error: KernelError,
  code: KernelErrorCode,
  expectedDetails: KernelError['details'],
): void {
  expect(error.name).toBe('KernelError');
  expect(error.domain).toBe('kernel');
  expect(error.code).toBe(code);
  expect(error.details).toEqual(expectedDetails);
  expect(error.message).not.toContain('LEAKED');
  expect(error.message).not.toContain('domain-secret');
  const serialized = JSON.stringify(error);
  expect(serialized).not.toContain('LEAKED');
  expect(serialized).not.toContain('domain-secret');
}

function seededKernel() {
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    transaction.nodes.add({ id: alphaId, type: 'task', position: { x: 0, y: 0 }, data: null });
    transaction.nodes.add({ id: betaId, type: 'task', position: { x: 10, y: 20 }, data: null });
    transaction.edges.add({
      id: flowId,
      type: 'flow',
      source: { nodeId: alphaId },
      target: { nodeId: betaId },
      data: null,
    });
  });
  return kernel;
}

test('transaction.nodes.add rejects empty string ID with INVALID_ID before reading other fields', () => {
  const kernel = createCanvasKernel();
  const before = kernel.read();
  let idReads = 0;
  let typeReads = 0;
  const error = captureKernelError(() =>
    kernel.transact((transaction) =>
      transaction.nodes.add({
        get id(): never {
          idReads += 1;
          return '' as never;
        },
        get type(): never {
          typeReads += 1;
          throw new Error('Other fields must not be read for invalid ID.');
        },
        position: { x: 0, y: 0 },
        data: null,
      }),
    ),
  );
  assertBoundedKernelError(error, 'INVALID_ID', { entity: 'node', value: '' });
  expect({ idReads, typeReads }).toEqual({ idReads: 1, typeReads: 0 });
  expect(kernel.read()).toBe(before);
});

test('transaction.edges.add rejects empty string ID with INVALID_ID before reading other fields', () => {
  const kernel = seededKernel();
  const before = kernel.read();
  let idReads = 0;
  let typeReads = 0;
  const error = captureKernelError(() =>
    kernel.transact((transaction) =>
      transaction.edges.add({
        get id(): never {
          idReads += 1;
          return '' as never;
        },
        get type(): never {
          typeReads += 1;
          throw new Error('Other fields must not be read for invalid ID.');
        },
        source: { nodeId: alphaId },
        target: { nodeId: betaId },
        data: null,
      }),
    ),
  );
  assertBoundedKernelError(error, 'INVALID_ID', { entity: 'edge', value: '' });
  expect({ idReads, typeReads }).toEqual({ idReads: 1, typeReads: 0 });
  expect(kernel.read()).toBe(before);
});

for (const { label, value, receivedType } of unsafeNonStringValues) {
  test(`transaction.nodes.add rejects ${label} ID with INVALID_ID without mutating draft`, () => {
    const kernel = createCanvasKernel();
    const before = kernel.read();
    let typeReads = 0;
    const error = captureKernelError(() =>
      kernel.transact((transaction) =>
        transaction.nodes.add({
          id: value as never,
          get type(): never {
            typeReads += 1;
            throw new Error('Other fields must not be read for invalid ID.');
          },
          position: { x: 0, y: 0 },
          data: null,
        }),
      ),
    );
    assertBoundedKernelError(error, 'INVALID_ID', { entity: 'node', receivedType });
    expect(typeReads).toBe(0);
    expect(kernel.read()).toBe(before);
  });

  test(`transaction.edges.add rejects ${label} ID with INVALID_ID without mutating draft`, () => {
    const kernel = seededKernel();
    const before = kernel.read();
    let typeReads = 0;
    const error = captureKernelError(() =>
      kernel.transact((transaction) =>
        transaction.edges.add({
          id: value as never,
          get type(): never {
            typeReads += 1;
            throw new Error('Other fields must not be read for invalid ID.');
          },
          source: { nodeId: alphaId },
          target: { nodeId: betaId },
          data: null,
        }),
      ),
    );
    assertBoundedKernelError(error, 'INVALID_ID', { entity: 'edge', receivedType });
    expect(typeReads).toBe(0);
    expect(kernel.read()).toBe(before);
  });
}

const queryMethods = ['getIncomingEdges', 'getOutgoingEdges', 'getIncidentEdges', 'getChildren'] as const;

for (const method of queryMethods) {
  for (const { label, value, receivedType } of unsafeNonStringValues) {
    test(`CanvasQuery.${method} classifies ${label} ID in ENTITY_NOT_FOUND without crashing or leaking`, () => {
      const kernel = seededKernel();
      const error = captureKernelError(() => kernel.read().query[method](value as never));
      assertBoundedKernelError(error, 'ENTITY_NOT_FOUND', { entity: 'node', receivedType });
      expect(error.message).toBe('Node does not exist.');
    });
  }

  test(`CanvasQuery.${method} preserves string ENTITY_NOT_FOUND message and details`, () => {
    const kernel = seededKernel();
    const error = captureKernelError(() => kernel.read().query[method](nodeId('missing')));
    assertBoundedKernelError(error, 'ENTITY_NOT_FOUND', { entity: 'node', id: 'missing' });
    expect(error.message).toBe('Node "missing" does not exist.');
  });
}

for (const { label, value, receivedType } of unsafeNonStringValues) {
  test(`writer remove classifies ${label} ID in ENTITY_NOT_FOUND for Nodes and Edges`, () => {
    const kernel = seededKernel();
    const nodeError = captureKernelError(() =>
      kernel.transact((transaction) => transaction.nodes.remove(value as never)),
    );
    assertBoundedKernelError(nodeError, 'ENTITY_NOT_FOUND', { entity: 'node', receivedType });
    expect(nodeError.message).toBe('Node does not exist.');

    const edgeError = captureKernelError(() =>
      kernel.transact((transaction) => transaction.edges.remove(value as never)),
    );
    assertBoundedKernelError(edgeError, 'ENTITY_NOT_FOUND', { entity: 'edge', receivedType });
    expect(edgeError.message).toBe('Edge does not exist.');
  });

  test(`writer replace classifies missing ${label} target ID before reading replacement entity.id`, () => {
    const kernel = seededKernel();
    let reads = 0;
    const nodeError = captureKernelError(() =>
      kernel.transact((transaction) =>
        transaction.nodes.replace(value as never, {
          get id(): never {
            reads += 1;
            throw new Error('Replacement ID must not be read when target is missing.');
          },
          type: 'task',
          position: { x: 0, y: 0 },
          data: null,
        }),
      ),
    );
    assertBoundedKernelError(nodeError, 'ENTITY_NOT_FOUND', { entity: 'node', receivedType });
    expect(nodeError.message).toBe('Node does not exist.');
    expect(reads).toBe(0);

    const edgeError = captureKernelError(() =>
      kernel.transact((transaction) =>
        transaction.edges.replace(value as never, {
          get id(): never {
            reads += 1;
            throw new Error('Replacement ID must not be read when target is missing.');
          },
          type: 'flow',
          source: { nodeId: alphaId },
          target: { nodeId: betaId },
          data: null,
        }),
      ),
    );
    assertBoundedKernelError(edgeError, 'ENTITY_NOT_FOUND', { entity: 'edge', receivedType });
    expect(edgeError.message).toBe('Edge does not exist.');
    expect(reads).toBe(0);
  });

  test(`writer replace classifies mismatched ${label} actualId in ENTITY_ID_MISMATCH`, () => {
    const kernel = seededKernel();
    const nodeError = captureKernelError(() =>
      kernel.transact((transaction) =>
        transaction.nodes.replace(alphaId, {
          id: value as never,
          type: 'task',
          position: { x: 0, y: 0 },
          data: null,
        }),
      ),
    );
    assertBoundedKernelError(nodeError, 'ENTITY_ID_MISMATCH', { entity: 'node', id: alphaId, receivedType });
    expect(nodeError.message).toBe(`Replacement Node ID does not match "${alphaId}".`);

    const edgeError = captureKernelError(() =>
      kernel.transact((transaction) =>
        transaction.edges.replace(flowId, {
          id: value as never,
          type: 'flow',
          source: { nodeId: alphaId },
          target: { nodeId: betaId },
          data: null,
        }),
      ),
    );
    assertBoundedKernelError(edgeError, 'ENTITY_ID_MISMATCH', { entity: 'edge', id: flowId, receivedType });
    expect(edgeError.message).toBe(`Replacement Edge ID does not match "${flowId}".`);
  });
}

test('writer replace and remove preserve string ENTITY_NOT_FOUND and ENTITY_ID_MISMATCH contracts', () => {
  const kernel = seededKernel();
  const removeErr = captureKernelError(() =>
    kernel.transact((transaction) => transaction.nodes.remove(nodeId('missing'))),
  );
  assertBoundedKernelError(removeErr, 'ENTITY_NOT_FOUND', { entity: 'node', id: 'missing' });
  expect(removeErr.message).toBe('Node "missing" does not exist.');

  const mismatchErr = captureKernelError(() =>
    kernel.transact((transaction) =>
      transaction.nodes.replace(alphaId, { id: betaId, type: 'task', position: { x: 0, y: 0 }, data: null }),
    ),
  );
  assertBoundedKernelError(mismatchErr, 'ENTITY_ID_MISMATCH', { entity: 'node', id: alphaId, actualId: betaId });
  expect(mismatchErr.message).toBe(`Replacement Node ID "${betaId}" does not match "${alphaId}".`);
});

for (const coordinate of ['x', 'y'] as const) {
  for (const { label, value, receivedType } of unsafeNonNumberValues) {
    test(`INVALID_POSITION classifies ${label} ${coordinate} coordinate as receivedType`, () => {
      const kernel = createCanvasKernel();
      const position = coordinate === 'x' ? { x: value as never, y: 0 } : { x: 0, y: value as never };
      const error = captureKernelError(() =>
        kernel.transact((transaction) => transaction.nodes.add({ id: alphaId, type: 'task', position, data: null })),
      );
      assertBoundedKernelError(error, 'INVALID_GRAPH', {
        issues: [{ code: 'INVALID_POSITION', nodeId: alphaId, coordinate, receivedType }],
      });
    });
  }

  for (const [value, receivedNumber] of [
    [Number.NaN, 'nan'],
    [Number.POSITIVE_INFINITY, 'positive-infinity'],
    [Number.NEGATIVE_INFINITY, 'negative-infinity'],
  ] as const) {
    test(`INVALID_POSITION preserves canonical receivedNumber for ${receivedNumber} ${coordinate}`, () => {
      const kernel = createCanvasKernel();
      const position = coordinate === 'x' ? { x: value, y: 0 } : { x: 0, y: value };
      const error = captureKernelError(() =>
        kernel.transact((transaction) => transaction.nodes.add({ id: alphaId, type: 'task', position, data: null })),
      );
      assertBoundedKernelError(error, 'INVALID_GRAPH', {
        issues: [{ code: 'INVALID_POSITION', nodeId: alphaId, coordinate, receivedNumber }],
      });
    });
  }
}

for (const dimension of ['width', 'height'] as const) {
  for (const { label, value, receivedType } of unsafeNonNumberValues) {
    test(`INVALID_SIZE classifies ${label} ${dimension} as receivedType`, () => {
      const kernel = createCanvasKernel();
      const size =
        dimension === 'width' ? { width: value as never, height: 10 } : { width: 10, height: value as never };
      const error = captureKernelError(() =>
        kernel.transact((transaction) =>
          transaction.nodes.add({ id: alphaId, type: 'task', position: { x: 0, y: 0 }, size, data: null }),
        ),
      );
      assertBoundedKernelError(error, 'INVALID_GRAPH', {
        issues: [{ code: 'INVALID_SIZE', nodeId: alphaId, dimension, receivedType }],
      });
    });
  }

  test(`INVALID_SIZE preserves finite negative value and non-finite receivedNumber for ${dimension}`, () => {
    const kernel = createCanvasKernel();
    const negSize = dimension === 'width' ? { width: -5, height: 10 } : { width: 10, height: -5 };
    const negError = captureKernelError(() =>
      kernel.transact((transaction) =>
        transaction.nodes.add({ id: alphaId, type: 'task', position: { x: 0, y: 0 }, size: negSize, data: null }),
      ),
    );
    assertBoundedKernelError(negError, 'INVALID_GRAPH', {
      issues: [{ code: 'INVALID_SIZE', nodeId: alphaId, dimension, value: -5 }],
    });

    const nanSize =
      dimension === 'width' ? { width: Number.NaN, height: 10 } : { width: 10, height: Number.POSITIVE_INFINITY };
    const nanError = captureKernelError(() =>
      kernel.transact((transaction) =>
        transaction.nodes.add({ id: alphaId, type: 'task', position: { x: 0, y: 0 }, size: nanSize, data: null }),
      ),
    );
    assertBoundedKernelError(nanError, 'INVALID_GRAPH', {
      issues: [
        {
          code: 'INVALID_SIZE',
          nodeId: alphaId,
          dimension,
          receivedNumber: dimension === 'width' ? 'nan' : 'positive-infinity',
        },
      ],
    });
  });
}

for (const { label, value, receivedType } of unsafeNonStringValues.filter((entry) => entry.value !== undefined)) {
  test(`MISSING_PARENT classifies ${label} parentId as receivedType`, () => {
    const kernel = createCanvasKernel();
    const error = captureKernelError(() =>
      kernel.transact((transaction) =>
        transaction.nodes.add({
          id: alphaId,
          type: 'task',
          position: { x: 0, y: 0 },
          parentId: value as never,
          data: null,
        }),
      ),
    );
    assertBoundedKernelError(error, 'INVALID_GRAPH', {
      issues: [{ code: 'MISSING_PARENT', nodeId: alphaId, receivedType }],
    });
  });
}

test('MISSING_PARENT preserves string parentId details', () => {
  const kernel = createCanvasKernel();
  const error = captureKernelError(() =>
    kernel.transact((transaction) =>
      transaction.nodes.add({
        id: alphaId,
        type: 'task',
        position: { x: 0, y: 0 },
        parentId: nodeId('missing-parent'),
        data: null,
      }),
    ),
  );
  assertBoundedKernelError(error, 'INVALID_GRAPH', {
    issues: [{ code: 'MISSING_PARENT', nodeId: alphaId, parentId: 'missing-parent' }],
  });
});

for (const endpoint of ['source', 'target'] as const) {
  for (const { label, value, receivedType } of unsafeNonStringValues) {
    test(`MISSING_EDGE_ENDPOINT classifies ${label} ${endpoint}.nodeId as receivedType`, () => {
      const kernel = createCanvasKernel();
      const source = endpoint === 'source' ? { nodeId: value as never } : { nodeId: alphaId };
      const target = endpoint === 'target' ? { nodeId: value as never } : { nodeId: alphaId };
      const error = captureKernelError(() =>
        kernel.transact((transaction) => {
          transaction.nodes.add({ id: alphaId, type: 'task', position: { x: 0, y: 0 }, data: null });
          transaction.edges.add({ id: flowId, type: 'flow', source, target, data: null });
        }),
      );
      assertBoundedKernelError(error, 'INVALID_GRAPH', {
        issues: [{ code: 'MISSING_EDGE_ENDPOINT', edgeId: flowId, endpoint, receivedType }],
      });
    });
  }

  test(`MISSING_EDGE_ENDPOINT preserves string ${endpoint}.nodeId details`, () => {
    const kernel = createCanvasKernel();
    const missing = nodeId('missing-node');
    const source = endpoint === 'source' ? { nodeId: missing } : { nodeId: alphaId };
    const target = endpoint === 'target' ? { nodeId: missing } : { nodeId: alphaId };
    const error = captureKernelError(() =>
      kernel.transact((transaction) => {
        transaction.nodes.add({ id: alphaId, type: 'task', position: { x: 0, y: 0 }, data: null });
        transaction.edges.add({ id: flowId, type: 'flow', source, target, data: null });
      }),
    );
    assertBoundedKernelError(error, 'INVALID_GRAPH', {
      issues: [{ code: 'MISSING_EDGE_ENDPOINT', edgeId: flowId, endpoint, nodeId: missing }],
    });
  });
}

for (const { label, value, receivedType } of unsafeNonStringValues) {
  test(`INVALID_TYPE rejects ${label} node.type with bounded details`, () => {
    const kernel = createCanvasKernel();
    const before = kernel.read();
    const error = captureKernelError(() =>
      kernel.transact((transaction) =>
        transaction.nodes.add({ id: alphaId, type: value as never, position: { x: 0, y: 0 }, data: null }),
      ),
    );
    assertBoundedKernelError(error, 'INVALID_GRAPH', {
      issues: [{ code: 'INVALID_TYPE', entity: 'node', id: alphaId, receivedType }],
    });
    expect(kernel.read()).toBe(before);
  });

  test(`INVALID_TYPE rejects ${label} edge.type with bounded details`, () => {
    const kernel = createCanvasKernel();
    const before = kernel.read();
    const error = captureKernelError(() =>
      kernel.transact((transaction) => {
        transaction.nodes.add({ id: alphaId, type: 'task', position: { x: 0, y: 0 }, data: null });
        transaction.edges.add({
          id: flowId,
          type: value as never,
          source: { nodeId: alphaId },
          target: { nodeId: alphaId },
          data: null,
        });
      }),
    );
    assertBoundedKernelError(error, 'INVALID_GRAPH', {
      issues: [{ code: 'INVALID_TYPE', entity: 'edge', id: flowId, receivedType }],
    });
    expect(kernel.read()).toBe(before);
  });
}

for (const endpoint of ['source', 'target'] as const) {
  for (const { label, value, receivedType } of unsafeNonStringValues.filter((entry) => entry.value !== undefined)) {
    test(`INVALID_PORT_ID rejects ${label} ${endpoint}.portId with bounded details`, () => {
      const kernel = createCanvasKernel();
      const before = kernel.read();
      const source = endpoint === 'source' ? { nodeId: alphaId, portId: value as never } : { nodeId: alphaId };
      const target = endpoint === 'target' ? { nodeId: alphaId, portId: value as never } : { nodeId: alphaId };
      const error = captureKernelError(() =>
        kernel.transact((transaction) => {
          transaction.nodes.add({ id: alphaId, type: 'task', position: { x: 0, y: 0 }, data: null });
          transaction.edges.add({ id: flowId, type: 'flow', source, target, data: null });
        }),
      );
      assertBoundedKernelError(error, 'INVALID_GRAPH', {
        issues: [{ code: 'INVALID_PORT_ID', edgeId: flowId, endpoint, receivedType }],
      });
      expect(kernel.read()).toBe(before);
    });
  }
}

test('empty string node/edge types and portId commit and reverse-replay cleanly', () => {
  const kernel = createCanvasKernel();
  const commit = kernel.transact((transaction) => {
    transaction.nodes.add({ id: alphaId, type: '', position: { x: 0, y: 0 }, data: null });
    transaction.edges.add({
      id: flowId,
      type: '',
      source: { nodeId: alphaId, portId: '' },
      target: { nodeId: alphaId },
      data: null,
    });
  });
  expect(commit).not.toBeNull();
  const undone = kernel.transact((transaction) => transaction.applyChangeSet(commit!.changeSet, 'reverse'));
  expect(undone).not.toBeNull();
  expect(kernel.read().snapshot.nodes).toEqual([]);
  expect(kernel.read().snapshot.edges).toEqual([]);
});

test('multi-issue graph validation sorts INVALID_TYPE (nodes before edges, by ID) before INVALID_PORT_ID', () => {
  const kernel = createCanvasKernel();
  const zNode = nodeId('z-node');
  const aNode = nodeId('a-node');
  const zEdge = edgeId('z-edge');
  const aEdge = edgeId('a-edge');

  const error = captureKernelError(() =>
    kernel.transact((transaction) => {
      transaction.nodes.add({ id: zNode, type: 1 as never, position: { x: 0, y: 0 }, data: null });
      transaction.nodes.add({ id: aNode, type: null as never, position: { x: Number.NaN, y: 0 }, data: null });
      transaction.edges.add({
        id: zEdge,
        type: true as never,
        source: { nodeId: aNode, portId: 42 as never },
        target: { nodeId: zNode, portId: plainSecret as never },
        data: null,
      });
      transaction.edges.add({
        id: aEdge,
        type: Symbol('bad-edge') as never,
        source: { nodeId: zNode, portId: false as never },
        target: { nodeId: aNode, portId: 7n as never },
        data: null,
      });
    }),
  );

  assertBoundedKernelError(error, 'INVALID_GRAPH', {
    issues: [
      { code: 'INVALID_POSITION', nodeId: aNode, coordinate: 'x', receivedNumber: 'nan' },
      { code: 'INVALID_TYPE', entity: 'node', id: aNode, receivedType: 'null' },
      { code: 'INVALID_TYPE', entity: 'node', id: zNode, receivedType: 'number' },
      { code: 'INVALID_TYPE', entity: 'edge', id: aEdge, receivedType: 'symbol' },
      { code: 'INVALID_TYPE', entity: 'edge', id: zEdge, receivedType: 'boolean' },
      { code: 'INVALID_PORT_ID', edgeId: aEdge, endpoint: 'source', receivedType: 'boolean' },
      { code: 'INVALID_PORT_ID', edgeId: aEdge, endpoint: 'target', receivedType: 'bigint' },
      { code: 'INVALID_PORT_ID', edgeId: zEdge, endpoint: 'source', receivedType: 'number' },
      { code: 'INVALID_PORT_ID', edgeId: zEdge, endpoint: 'target', receivedType: 'object' },
    ],
  });
});
