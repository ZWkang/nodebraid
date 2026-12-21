import { expect, test } from 'bun:test';
import { edgeId, nodeId } from '@nodebraid/kernel';

import { acceptCanvasFragment, materializeCanvasFragment, type CanvasFragmentNodeIdMapping } from '../src';

function fragmentInput() {
  const id = nodeId('source');
  return {
    type: 'nodebraid.canvas-fragment' as const,
    nodes: [{ id, type: 'task', position: { x: 0, y: 0 }, data: { opaque: true } }],
    edges: [
      {
        id: edgeId('loop'),
        type: 'flow',
        source: { nodeId: id, portId: 'out' },
        target: { nodeId: id, portId: 'in' },
        data: null,
      },
    ],
    selection: { nodeIds: [id], edgeIds: [edgeId('loop')] },
  };
}

function materializationInput() {
  return {
    nodes: [{ sourceId: nodeId('source'), materializedId: nodeId('copy') }],
    edges: [{ sourceId: edgeId('loop'), materializedId: edgeId('copy-loop') }],
  };
}

test.each([0, 0.5, -1, '0', Number.NaN, undefined, null, false])(
  'rejects an empty normalized Node collection for length %s',
  (length) => {
    const nodes = new Proxy([], {
      get(target, key, receiver) {
        return key === 'length' ? length : Reflect.get(target, key, receiver);
      },
    });

    expect(() =>
      acceptCanvasFragment({
        type: 'nodebraid.canvas-fragment',
        nodes,
        edges: [],
        selection: { nodeIds: [], edgeIds: [] },
      }),
    ).toThrow(
      expect.objectContaining({
        domain: 'canvas-fragment',
        code: 'INVALID_FRAGMENT',
        message: 'Canvas Fragment must contain at least one Node.',
      }),
    );
  },
);

test('returns the same Node collection that passed Fragment validation', () => {
  const input = fragmentInput();
  let lengthReads = 0;
  input.nodes = new Proxy(input.nodes, {
    get(target, key, receiver) {
      return key === 'length' ? (lengthReads++ === 0 ? 1 : 0) : Reflect.get(target, key, receiver);
    },
  });

  const accepted = acceptCanvasFragment(input);

  expect(accepted.nodes.map((node) => node.id)).toEqual([nodeId('source')]);
  expect(accepted.nodes[0]?.data).toBe(input.nodes[0]!.data);
  expect(acceptCanvasFragment(accepted)).toEqual(accepted);
});

test('rejects malformed Fragment elements even when the array defines map', () => {
  const input = fragmentInput();
  input.nodes[0]!.position.x = Number.NaN;
  let mapped = false;
  Object.defineProperty(input.nodes, 'map', {
    value() {
      mapped = true;
      return [input.nodes[0]];
    },
  });

  expect(() => acceptCanvasFragment(input)).toThrow(
    expect.objectContaining({ domain: 'canvas-fragment', code: 'INVALID_FRAGMENT' }),
  );
  expect(mapped).toBe(false);
});

test('materializes the actual mapping elements even when the array defines map', () => {
  const mappings = materializationInput();
  let mapped = false;
  Object.defineProperty(mappings.nodes, 'map', {
    value(project: (value: CanvasFragmentNodeIdMapping) => unknown) {
      mapped = true;
      project(mappings.nodes[0]!);
      return [{ sourceId: nodeId('source'), materializedId: 42 }];
    },
  });

  const result = materializeCanvasFragment(fragmentInput(), mappings, { x: 0, y: 0 });

  expect(result.nodes[0]?.id).toBe(nodeId('copy'));
  expect(mapped).toBe(false);
});

test('validates every element within a Proxy array length', () => {
  const input = fragmentInput();
  input.nodes.push({ ...input.nodes[0]!, id: nodeId('invalid'), position: { x: Number.NaN, y: 0 } });
  input.nodes = new Proxy(input.nodes, {
    get(target, key, receiver) {
      return key === 'length' ? '2' : Reflect.get(target, key, receiver);
    },
  });

  expect(() => acceptCanvasFragment(input)).toThrow(
    expect.objectContaining({ domain: 'canvas-fragment', code: 'INVALID_FRAGMENT' }),
  );
});

test('accepts frozen array data without invoking method, iterator or constructor hooks', () => {
  const input = fragmentInput();
  const mappings = materializationInput();
  const hookError = new Error('array hooks must not choose Fragment contents');
  for (const values of [
    input.nodes,
    input.edges,
    input.selection.nodeIds,
    input.selection.edgeIds,
    mappings.nodes,
    mappings.edges,
  ]) {
    for (const key of ['map', 'constructor', Symbol.iterator]) {
      Object.defineProperty(values, key, {
        get() {
          throw hookError;
        },
      });
    }
    Object.freeze(values);
  }

  const accepted = acceptCanvasFragment(input);
  const result = materializeCanvasFragment(input, mappings, { x: 2, y: 3 });

  expect(accepted.nodes[0]?.id).toBe(nodeId('source'));
  expect(result.nodes[0]?.id).toBe(nodeId('copy'));
  expect(result.nodes[0]?.position).toEqual({ x: 2, y: 3 });
  expect(result.nodes[0]?.data).toBe(input.nodes[0]?.data);
  expect(Object.isFrozen(accepted.nodes[0])).toBe(true);
  expect(Object.isFrozen(result.nodes[0])).toBe(true);
});

for (const field of ['nodes', 'edges', 'selectionNodes', 'selectionEdges'] as const) {
  test(`rejects a missing Fragment ${field} element`, () => {
    const input = fragmentInput();
    const arrays = {
      nodes: input.nodes,
      edges: input.edges,
      selectionNodes: input.selection.nodeIds,
      selectionEdges: input.selection.edgeIds,
    };
    delete arrays[field][0];

    expect(() => acceptCanvasFragment(input)).toThrow(
      expect.objectContaining({ domain: 'canvas-fragment', code: 'INVALID_FRAGMENT' }),
    );
  });
}

for (const field of ['nodes', 'edges'] as const) {
  test(`rejects a missing ${field} materialization element`, () => {
    const mappings = materializationInput();
    delete mappings[field][0];

    expect(() => materializeCanvasFragment(fragmentInput(), mappings, { x: 0, y: 0 })).toThrow(
      expect.objectContaining({ domain: 'canvas-fragment', code: 'INVALID_MATERIALIZATION' }),
    );
  });
}

test('preserves an array element read failure', () => {
  const input = fragmentInput();
  const readError = new Error('element read failed');
  Object.defineProperty(input.nodes, '0', {
    get() {
      throw readError;
    },
  });
  let failure: unknown;
  try {
    acceptCanvasFragment(input);
  } catch (error) {
    failure = error;
  }

  expect(failure).toBe(readError);
});

test.each([Number.POSITIVE_INFINITY, 4_294_967_296])(
  'preserves index-0 failures and validation errors lazily for oversized Proxy length %s',
  (oversizedLength) => {
    const readError = new Error('index-0 getter failure');
    const throwingNodes = new Proxy([], {
      get(target, key, receiver) {
        if (key === 'length') return oversizedLength;
        if (key === '0') throw readError;
        return Reflect.get(target, key, receiver);
      },
    });
    let caught: unknown;
    try {
      acceptCanvasFragment({
        type: 'nodebraid.canvas-fragment',
        nodes: throwingNodes,
        edges: [],
        selection: { nodeIds: [], edgeIds: [] },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBe(readError);

    const malformedNodes = new Proxy([null], {
      get(target, key, receiver) {
        if (key === 'length') return oversizedLength;
        return Reflect.get(target, key, receiver);
      },
    });
    expect(() =>
      acceptCanvasFragment({
        type: 'nodebraid.canvas-fragment',
        nodes: malformedNodes,
        edges: [],
        selection: { nodeIds: [], edgeIds: [] },
      }),
    ).toThrow(expect.objectContaining({ domain: 'canvas-fragment', code: 'INVALID_FRAGMENT' }));
  },
);

test('rejects BigInt, Symbol, and non-primitive Proxy array lengths with structured CanvasFragmentError while preserving ECMA ToPrimitive', () => {
  const badLengths: unknown[] = [
    1n,
    Symbol('len'),
    Object.create(null),
    { [Symbol.toPrimitive]: 123 },
    { [Symbol.toPrimitive]: () => ({}) },
    { [Symbol.toPrimitive]: () => 1n },
    { valueOf: () => Symbol('val') },
  ];

  for (const badLength of badLengths) {
    const badProxy = new Proxy([], {
      get(target, key, receiver) {
        return key === 'length' ? badLength : Reflect.get(target, key, receiver);
      },
    });

    expect(() =>
      acceptCanvasFragment({
        type: 'nodebraid.canvas-fragment',
        nodes: badProxy,
        edges: [],
        selection: { nodeIds: [], edgeIds: [] },
      }),
    ).toThrow(expect.objectContaining({ domain: 'canvas-fragment', code: 'INVALID_FRAGMENT' }));

    const waypointInput = fragmentInput();
    (waypointInput.edges[0] as Record<string, unknown>).waypoints = badProxy;
    expect(() => acceptCanvasFragment(waypointInput)).toThrow(
      expect.objectContaining({ domain: 'canvas-fragment', code: 'INVALID_FRAGMENT' }),
    );

    const mappings = materializationInput();
    mappings.nodes = badProxy as never;
    expect(() => materializeCanvasFragment(fragmentInput(), mappings, { x: 0, y: 0 })).toThrow(
      expect.objectContaining({ domain: 'canvas-fragment', code: 'INVALID_MATERIALIZATION' }),
    );
  }

  // ECMA-262 GetMethod treats [Symbol.toPrimitive]: null as absent and falls back to valueOf / toString.
  for (const validCoercedLength of [
    { [Symbol.toPrimitive]: null, valueOf: () => 1 },
    { valueOf: () => ({}), toString: () => '1' },
  ]) {
    const input = fragmentInput();
    input.nodes = new Proxy(input.nodes, {
      get(target, key, receiver) {
        return key === 'length' ? validCoercedLength : Reflect.get(target, key, receiver);
      },
    });
    expect(acceptCanvasFragment(input).nodes.map((node) => node.id)).toEqual([nodeId('source')]);
  }

  // Caller-thrown valueOf error (including when [Symbol.toPrimitive]: null) is preserved unchanged.
  const callerError = new TypeError('caller length coercion failure');
  for (const throwingLength of [
    {
      valueOf() {
        throw callerError;
      },
    },
    {
      [Symbol.toPrimitive]: null,
      valueOf() {
        throw callerError;
      },
    },
  ]) {
    const throwingLengthProxy = new Proxy([], {
      get(target, key, receiver) {
        if (key === 'length') return throwingLength;
        return Reflect.get(target, key, receiver);
      },
    });
    let caught: unknown;
    try {
      acceptCanvasFragment({
        type: 'nodebraid.canvas-fragment',
        nodes: throwingLengthProxy,
        edges: [],
        selection: { nodeIds: [], edgeIds: [] },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBe(callerError);
  }
});
