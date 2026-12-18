import { expect, test } from 'bun:test';

import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';

import {
  assertLayoutCapabilities,
  createLayoutInput,
  defineLayoutEngine,
  validateLayoutProposal,
  type LayoutCapabilities,
  type LayoutError,
  type LayoutProposal,
} from '../src';

function captureError(action: () => unknown): LayoutError {
  try {
    action();
  } catch (error) {
    return error as LayoutError;
  }
  throw new Error('Expected LayoutError.');
}

test('subset layout projects only selected nodes, internal parent links, and internal edges', () => {
  const groupId = nodeId('group');
  const childA = nodeId('child-a');
  const childB = nodeId('child-b');
  const outside = nodeId('outside');
  const innerEdge = edgeId('inner');
  const crossEdge = edgeId('cross');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({
      id: groupId,
      type: 'group',
      position: { x: 0, y: 0 },
      size: { width: 300, height: 200 },
      data: null,
    });
    tx.nodes.add({
      id: childA,
      type: 'task',
      position: { x: 20, y: 20 },
      size: { width: 80, height: 40 },
      parentId: groupId,
      data: null,
    });
    tx.nodes.add({
      id: childB,
      type: 'task',
      position: { x: 140, y: 20 },
      size: { width: 80, height: 40 },
      parentId: groupId,
      data: null,
    });
    // Intentionally unsized outside node should not fail a subset that excludes it.
    tx.nodes.add({ id: outside, type: 'task', position: { x: 500, y: 0 }, data: null });
    tx.edges.add({ id: innerEdge, type: 'flow', source: { nodeId: childA }, target: { nodeId: childB }, data: null });
    tx.edges.add({ id: crossEdge, type: 'flow', source: { nodeId: childB }, target: { nodeId: outside }, data: null });
  });

  // Subset containing group + children keeps parentId and internal edges, marks isSubset: true.
  const nestedSubset = createLayoutInput(kernel.read(), {
    mode: 'full',
    fixedNodeIds: [childA],
    nodeIds: [groupId, childA, childB],
  });
  expect(nestedSubset.isSubset).toBe(true);
  expect(nestedSubset.nodes.map((n) => ({ id: n.id, parentId: n.parentId, fixed: n.fixed }))).toEqual([
    { id: childA, parentId: groupId, fixed: true },
    { id: childB, parentId: groupId, fixed: false },
    { id: groupId, parentId: undefined, fixed: false },
  ]);
  expect(nestedSubset.edges).toEqual([{ id: innerEdge, sourceNodeId: childA, targetNodeId: childB }]);

  // Subset excluding the parent strips dangling parentId from selected children.
  const childOnlySubset = createLayoutInput(kernel.read(), {
    mode: 'full',
    fixedNodeIds: [],
    nodeIds: [childA, childB],
  });
  expect(childOnlySubset.isSubset).toBe(true);
  expect(childOnlySubset.nodes.every((n) => !('parentId' in n))).toBe(true);

  // Full nodeIds covering every node omits isSubset.
  kernel.transact((tx) => {
    tx.nodes.replace(outside, { ...tx.query.getNode(outside)!, size: { width: 60, height: 30 } });
  });
  const allSelected = createLayoutInput(kernel.read(), {
    mode: 'full',
    fixedNodeIds: [],
    nodeIds: [groupId, childA, childB, outside],
  });
  expect('isSubset' in allSelected).toBe(false);
});

test('subset layout rejects empty, duplicate, unknown, non-string, non-iterable, and out-of-subset fixed nodes', () => {
  const a = nodeId('a');
  const b = nodeId('b');
  const missing = nodeId('missing');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 100, y: 0 }, size: { width: 80, height: 40 }, data: null });
  });
  const view = kernel.read();

  expect(captureError(() => createLayoutInput(view, { mode: 'full', fixedNodeIds: [], nodeIds: [] }))).toMatchObject({
    code: 'INVALID_REQUEST',
    details: { issue: 'EMPTY_SUBSET' },
  });
  expect(
    captureError(() => createLayoutInput(view, { mode: 'full', fixedNodeIds: [], nodeIds: [a, a] })),
  ).toMatchObject({
    code: 'INVALID_REQUEST',
    details: { issue: 'DUPLICATE_SUBSET_NODE', nodeId: a },
  });
  expect(
    captureError(() => createLayoutInput(view, { mode: 'full', fixedNodeIds: [], nodeIds: [missing] })),
  ).toMatchObject({
    code: 'INVALID_REQUEST',
    details: { issue: 'UNKNOWN_SUBSET_NODE', nodeId: missing },
  });
  expect(
    captureError(() => createLayoutInput(view, { mode: 'full', fixedNodeIds: [], nodeIds: [42 as never] })),
  ).toMatchObject({
    code: 'INVALID_REQUEST',
    details: { issue: 'UNKNOWN_SUBSET_NODE', receivedType: 'number' },
  });
  expect(
    captureError(() => createLayoutInput(view, { mode: 'full', fixedNodeIds: [], nodeIds: null as never })),
  ).toMatchObject({
    code: 'INVALID_REQUEST',
    details: { issue: 'INVALID_SUBSET', receivedType: 'null' },
  });
  expect(captureError(() => createLayoutInput(view, { mode: 'full', fixedNodeIds: [b], nodeIds: [a] }))).toMatchObject({
    code: 'INVALID_REQUEST',
    details: { issue: 'FIXED_NODE_OUTSIDE_SUBSET', nodeId: b },
  });
});

test('port projection normalizes, sorts, freezes ports and projects edge portIds only when enabled', () => {
  const a = nodeId('a');
  const b = nodeId('b');
  const e = edgeId('e');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 120, y: 0 }, size: { width: 80, height: 40 }, data: null });
    tx.edges.add({
      id: e,
      type: 'flow',
      source: { nodeId: a, portId: 'out-2' },
      target: { nodeId: b, portId: 'in-1' },
      data: null,
    });
  });
  const view = kernel.read();

  // Record-based ports projection sorts by (order, id), normalizes -0, and freezes.
  const viaRecord = createLayoutInput(view, {
    mode: 'full',
    fixedNodeIds: [],
    ports: {
      [a]: [
        { id: 'out-unranked', side: 'right' },
        { id: 'out-2', side: 'right', order: 1, offset: 0.75 },
        { id: 'out-1', side: 'right', order: -0, offset: -0 },
      ],
      [b]: [{ id: 'in-1', side: 'left', order: 0 }],
    },
  });
  expect(viaRecord.nodes[0]?.ports).toEqual([
    { id: 'out-1', side: 'right', order: 0, offset: 0 },
    { id: 'out-2', side: 'right', order: 1, offset: 0.75 },
    { id: 'out-unranked', side: 'right' },
  ]);
  expect(Object.is(viaRecord.nodes[0]?.ports?.[0]?.order, 0)).toBeTrue();
  expect(Object.is(viaRecord.nodes[0]?.ports?.[0]?.offset, 0)).toBeTrue();
  expect(viaRecord.edges).toEqual([
    { id: e, sourceNodeId: a, targetNodeId: b, sourcePortId: 'out-2', targetPortId: 'in-1' },
  ]);
  expect(Object.isFrozen(viaRecord.nodes[0]?.ports)).toBeTrue();
  expect(Object.isFrozen(viaRecord.nodes[0]?.ports?.[0])).toBeTrue();

  // Hook-based getNodePorts produces identical projection.
  const viaHook = createLayoutInput(view, {
    mode: 'full',
    fixedNodeIds: [],
    getNodePorts: (id) =>
      id === a
        ? [
            { id: 'out-unranked', side: 'right' },
            { id: 'out-2', side: 'right', order: 1, offset: 0.75 },
            { id: 'out-1', side: 'right', order: 0, offset: 0 },
          ]
        : [{ id: 'in-1', side: 'left', order: 0 }],
  });
  expect(viaHook).toEqual(viaRecord);

  // Conflicting ports + getNodePorts or invalid port definitions fail cleanly.
  expect(
    captureError(() =>
      createLayoutInput(view, {
        mode: 'full',
        fixedNodeIds: [],
        ports: {},
        getNodePorts: () => [],
      }),
    ),
  ).toMatchObject({ code: 'INVALID_REQUEST', details: { issue: 'CONFLICTING_PORT_OPTIONS' } });

  expect(
    captureError(() =>
      createLayoutInput(view, {
        mode: 'full',
        fixedNodeIds: [],
        ports: { [a]: [{ id: 'dup' }, { id: 'dup' }] },
      }),
    ),
  ).toMatchObject({ code: 'INVALID_INPUT', details: { issue: 'DUPLICATE_PORT', nodeId: a, portId: 'dup' } });

  expect(
    captureError(() =>
      createLayoutInput(view, {
        mode: 'full',
        fixedNodeIds: [],
        ports: { [a]: [{ id: 'p', side: 'diagonal' as never }] },
      }),
    ),
  ).toMatchObject({ code: 'INVALID_INPUT', details: { issue: 'INVALID_PORT', nodeId: a, portId: 'p', field: 'side' } });

  expect(
    captureError(() =>
      createLayoutInput(view, {
        mode: 'full',
        fixedNodeIds: [],
        ports: { [a]: [{ id: 'p', offset: 1.5 }] },
      }),
    ),
  ).toMatchObject({
    code: 'INVALID_INPUT',
    details: { issue: 'INVALID_PORT', nodeId: a, portId: 'p', field: 'offset' },
  });

  expect(
    captureError(() =>
      createLayoutInput(view, {
        mode: 'full',
        fixedNodeIds: [],
        ports: { [a]: [{ id: 'p', order: Number.NaN }] },
      }),
    ),
  ).toMatchObject({
    code: 'INVALID_INPUT',
    details: { issue: 'INVALID_PORT', nodeId: a, portId: 'p', field: 'order', receivedNumber: 'nan' },
  });
});

test('assertLayoutCapabilities enforces nested, subset, and ports with omitted flags defaulting to false', () => {
  const parent = nodeId('parent');
  const child = nodeId('child');
  const other = nodeId('other');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({
      id: parent,
      type: 'group',
      position: { x: 0, y: 0 },
      size: { width: 200, height: 100 },
      data: null,
    });
    tx.nodes.add({
      id: child,
      type: 'task',
      position: { x: 10, y: 10 },
      size: { width: 80, height: 40 },
      parentId: parent,
      data: null,
    });
    tx.nodes.add({ id: other, type: 'task', position: { x: 300, y: 0 }, size: { width: 80, height: 40 }, data: null });
  });
  const view = kernel.read();
  const legacyCaps: LayoutCapabilities = { incremental: false, fixedNodes: false, selfLoops: true };

  const nestedInput = createLayoutInput(view, { mode: 'full', fixedNodeIds: [] });
  expect(captureError(() => assertLayoutCapabilities('legacy', legacyCaps, nestedInput))).toMatchObject({
    code: 'UNSUPPORTED_FEATURE',
    details: { feature: 'nested', providerId: 'legacy' },
  });

  const subsetInput = createLayoutInput(view, { mode: 'full', fixedNodeIds: [], nodeIds: [other] });
  expect(captureError(() => assertLayoutCapabilities('legacy', legacyCaps, subsetInput))).toMatchObject({
    code: 'UNSUPPORTED_FEATURE',
    details: { feature: 'subset', providerId: 'legacy' },
  });

  const portInput = createLayoutInput(view, {
    mode: 'full',
    fixedNodeIds: [],
    nodeIds: [other],
    ports: { [other]: [{ id: 'p1', side: 'left' }] },
  });
  expect(
    captureError(() => assertLayoutCapabilities('legacy', { ...legacyCaps, subset: true }, portInput)),
  ).toMatchObject({
    code: 'UNSUPPORTED_FEATURE',
    details: { feature: 'ports', providerId: 'legacy' },
  });

  expect(() =>
    assertLayoutCapabilities('full-featured', { ...legacyCaps, nested: true, subset: true, ports: true }, nestedInput),
  ).not.toThrow();
});

test('defineLayoutEngine supports resolveCapabilities and freezes resolved capabilities', async () => {
  const parent = nodeId('parent');
  const child = nodeId('child');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({
      id: parent,
      type: 'group',
      position: { x: 0, y: 0 },
      size: { width: 200, height: 100 },
      data: null,
    });
    tx.nodes.add({
      id: child,
      type: 'task',
      position: { x: 10, y: 10 },
      size: { width: 80, height: 40 },
      parentId: parent,
      data: null,
    });
  });
  const nestedInput = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });

  let calls = 0;
  const engine = defineLayoutEngine<{ allowNested: boolean }>({
    id: 'dynamic-caps',
    capabilities: { incremental: false, fixedNodes: false, selfLoops: true, nested: false },
    resolveCapabilities(config) {
      return { incremental: false, fixedNodes: false, selfLoops: true, nested: config.allowNested };
    },
    compute(input) {
      calls += 1;
      return {
        sourceRevision: input.revision,
        positions: input.nodes.map((n) => ({ id: n.id, position: n.position })),
      };
    },
  });

  const resolvedFalse = engine.resolveCapabilities!({ allowNested: false });
  const resolvedTrue = engine.resolveCapabilities!({ allowNested: true });
  expect(Object.isFrozen(resolvedFalse)).toBeTrue();
  expect(resolvedFalse.nested).toBe(false);
  expect(resolvedTrue.nested).toBe(true);

  await expect(
    engine.compute(nestedInput, { allowNested: false }, { signal: new AbortController().signal }),
  ).rejects.toMatchObject({
    code: 'UNSUPPORTED_FEATURE',
    details: { feature: 'nested', providerId: 'dynamic-caps' },
  });
  expect(calls).toBe(0);

  const proposal = await engine.compute(nestedInput, { allowNested: true }, { signal: new AbortController().signal });
  expect(proposal.sourceRevision).toBe(nestedInput.revision);
  expect(calls).toBe(1);
});

test('validateLayoutProposal validates, sorts, and deep-freezes sizes and edgeWaypoints', () => {
  const a = nodeId('a');
  const b = nodeId('b');
  const e1 = edgeId('e1');
  const e2 = edgeId('e2');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'group', position: { x: 0, y: 0 }, size: { width: 100, height: 60 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 10, y: 10 }, size: { width: 40, height: 20 }, data: null });
    tx.edges.add({ id: e1, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
    tx.edges.add({ id: e2, type: 'flow', source: { nodeId: b }, target: { nodeId: a }, data: null });
  });
  const input = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });

  const valid = validateLayoutProposal(input, {
    sourceRevision: input.revision,
    positions: [
      { id: b, position: { x: 20, y: 30 } },
      { id: a, position: { x: 0, y: 0 } },
    ],
    sizes: [
      { id: b, size: { width: 50, height: -0 } },
      { id: a, size: { width: 220, height: 140 } },
    ],
    edgeWaypoints: [
      { id: e2, waypoints: [] },
      {
        id: e1,
        waypoints: [
          { x: 100, y: 50 },
          { x: 140, y: 50 },
        ],
      },
    ],
  });

  expect(valid).toEqual({
    sourceRevision: input.revision,
    positions: [
      { id: a, position: { x: 0, y: 0 } },
      { id: b, position: { x: 20, y: 30 } },
    ],
    sizes: [
      { id: a, size: { width: 220, height: 140 } },
      { id: b, size: { width: 50, height: 0 } },
    ],
    edgeWaypoints: [
      {
        id: e1,
        waypoints: [
          { x: 100, y: 50 },
          { x: 140, y: 50 },
        ],
      },
      { id: e2, waypoints: [] },
    ],
  });
  expect(Object.is(valid.sizes?.[1]?.size.height, 0)).toBeTrue();
  expect(
    [
      valid,
      valid.sizes,
      valid.sizes?.[0],
      valid.sizes?.[0]?.size,
      valid.edgeWaypoints,
      valid.edgeWaypoints?.[0],
      valid.edgeWaypoints?.[0]?.waypoints,
      valid.edgeWaypoints?.[0]?.waypoints[0],
    ].every((v) => Object.isFrozen(v)),
  ).toBeTrue();

  const basePositions: LayoutProposal['positions'] = [
    { id: a, position: { x: 0, y: 0 } },
    { id: b, position: { x: 10, y: 10 } },
  ];
  expect(
    captureError(() =>
      validateLayoutProposal(input, {
        sourceRevision: input.revision,
        positions: basePositions,
        sizes: [{ id: nodeId('foreign'), size: { width: 10, height: 10 } }],
      }),
    ),
  ).toMatchObject({ code: 'INVALID_PROPOSAL', details: { issue: 'UNKNOWN_NODE', nodeId: nodeId('foreign') } });

  expect(
    captureError(() =>
      validateLayoutProposal(input, {
        sourceRevision: input.revision,
        positions: basePositions,
        sizes: [
          { id: a, size: { width: 10, height: 10 } },
          { id: a, size: { width: 20, height: 20 } },
        ],
      }),
    ),
  ).toMatchObject({ code: 'INVALID_PROPOSAL', details: { issue: 'DUPLICATE_NODE_SIZE', nodeId: a } });

  expect(
    captureError(() =>
      validateLayoutProposal(input, {
        sourceRevision: input.revision,
        positions: basePositions,
        sizes: [{ id: a, size: { width: -1, height: 10 } }],
      }),
    ),
  ).toMatchObject({ code: 'INVALID_PROPOSAL', details: { issue: 'INVALID_SIZE', nodeId: a, dimension: 'width' } });

  expect(
    captureError(() =>
      validateLayoutProposal(input, {
        sourceRevision: input.revision,
        positions: basePositions,
        edgeWaypoints: [{ id: edgeId('foreign'), waypoints: [] }],
      }),
    ),
  ).toMatchObject({ code: 'INVALID_PROPOSAL', details: { issue: 'UNKNOWN_EDGE', edgeId: edgeId('foreign') } });

  expect(
    captureError(() =>
      validateLayoutProposal(input, {
        sourceRevision: input.revision,
        positions: basePositions,
        edgeWaypoints: [
          { id: e1, waypoints: [] },
          { id: e1, waypoints: [] },
        ],
      }),
    ),
  ).toMatchObject({ code: 'INVALID_PROPOSAL', details: { issue: 'DUPLICATE_EDGE', edgeId: e1 } });

  expect(
    captureError(() =>
      validateLayoutProposal(input, {
        sourceRevision: input.revision,
        positions: basePositions,
        edgeWaypoints: [{ id: e1, waypoints: [{ x: Number.POSITIVE_INFINITY, y: 10 }] }],
      }),
    ),
  ).toMatchObject({
    code: 'INVALID_PROPOSAL',
    details: { issue: 'INVALID_WAYPOINT', edgeId: e1, index: 0, coordinate: 'x', receivedNumber: 'positive-infinity' },
  });
});

test('validateLayoutProposal reads sizes and edgeWaypoints properties once each', () => {
  const a = nodeId('a');
  const b = nodeId('b');
  const e = edgeId('e');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'group', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 10, y: 10 }, size: { width: 40, height: 20 }, data: null });
    tx.edges.add({ id: e, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
  });
  const input = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });

  let widthReads = 0;
  let wpXReads = 0;
  const proposal = validateLayoutProposal(input, {
    sourceRevision: input.revision,
    positions: [
      { id: a, position: { x: 0, y: 0 } },
      { id: b, position: { x: 10, y: 10 } },
    ],
    sizes: [
      {
        id: a,
        size: {
          get width() {
            return ++widthReads === 1 ? 120 : -99;
          },
          height: 80,
        },
      },
    ],
    edgeWaypoints: [
      {
        id: e,
        waypoints: [
          {
            get x() {
              return ++wpXReads === 1 ? 50 : Number.NaN;
            },
            y: 25,
          },
        ],
      },
    ],
  });

  expect(widthReads).toBe(1);
  expect(wpXReads).toBe(1);
  expect(proposal.sizes).toEqual([{ id: a, size: { width: 120, height: 80 } }]);
  expect(proposal.edgeWaypoints).toEqual([{ id: e, waypoints: [{ x: 50, y: 25 }] }]);
});

test('validateLayoutProposal rejects malformed iterables and array entries in sizes and edgeWaypoints with LayoutError', () => {
  const a = nodeId('a');
  const b = nodeId('b');
  const e = edgeId('e');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'group', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 10, y: 10 }, size: { width: 40, height: 20 }, data: null });
    tx.edges.add({ id: e, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
  });
  const input = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });
  const basePositions = [
    { id: a, position: { x: 0, y: 0 } },
    { id: b, position: { x: 10, y: 10 } },
  ];

  const badIterables = [
    [null, 'null'],
    ['abc', 'string'],
    [42, 'number'],
    [{ [Symbol.iterator]: 42 }, 'object'],
    [{ [Symbol.iterator]: () => null }, 'object'],
    [{ [Symbol.iterator]: () => ({ next: 42 }) }, 'object'],
    [{ [Symbol.iterator]: () => ({ next: () => null }) }, 'object'],
  ] as const;

  for (const [bad, receivedType] of badIterables) {
    expect(
      captureError(() =>
        validateLayoutProposal(input, {
          sourceRevision: input.revision,
          positions: basePositions,
          sizes: bad as never,
        }),
      ),
    ).toMatchObject({
      name: 'LayoutError',
      code: 'INVALID_PROPOSAL',
      details: { issue: 'INVALID_SIZES', receivedType },
    });

    expect(
      captureError(() =>
        validateLayoutProposal(input, {
          sourceRevision: input.revision,
          positions: basePositions,
          edgeWaypoints: bad as never,
        }),
      ),
    ).toMatchObject({
      name: 'LayoutError',
      code: 'INVALID_PROPOSAL',
      details: { issue: 'INVALID_EDGE_WAYPOINTS', receivedType },
    });

    expect(
      captureError(() =>
        validateLayoutProposal(input, {
          sourceRevision: input.revision,
          positions: basePositions,
          edgeWaypoints: [{ id: e, waypoints: bad as never }],
        }),
      ),
    ).toMatchObject({
      name: 'LayoutError',
      code: 'INVALID_PROPOSAL',
      details: { issue: 'INVALID_WAYPOINT', edgeId: e, receivedType },
    });
  }

  // Array entries report receivedType: 'array' instead of 'object'.
  expect(
    captureError(() =>
      validateLayoutProposal(input, {
        sourceRevision: input.revision,
        positions: basePositions,
        sizes: [[] as never],
      }),
    ),
  ).toMatchObject({ code: 'INVALID_PROPOSAL', details: { issue: 'INVALID_SIZE', receivedType: 'array' } });
  expect(
    captureError(() =>
      validateLayoutProposal(input, {
        sourceRevision: input.revision,
        positions: basePositions,
        sizes: [{ id: a, size: [] as never }],
      }),
    ),
  ).toMatchObject({ code: 'INVALID_PROPOSAL', details: { issue: 'INVALID_SIZE', nodeId: a, receivedType: 'array' } });
  expect(
    captureError(() =>
      validateLayoutProposal(input, {
        sourceRevision: input.revision,
        positions: basePositions,
        edgeWaypoints: [[] as never],
      }),
    ),
  ).toMatchObject({ code: 'INVALID_PROPOSAL', details: { issue: 'INVALID_EDGE_WAYPOINTS', receivedType: 'array' } });
  expect(
    captureError(() =>
      validateLayoutProposal(input, {
        sourceRevision: input.revision,
        positions: basePositions,
        edgeWaypoints: [{ id: e, waypoints: [[] as never] }],
      }),
    ),
  ).toMatchObject({
    code: 'INVALID_PROPOSAL',
    details: { issue: 'INVALID_WAYPOINT', edgeId: e, index: 0, receivedType: 'array' },
  });

  // Early loop-body failure closes custom iterators cleanly without masking the LayoutError.
  let closed = false;
  const closingIterable = {
    [Symbol.iterator]() {
      let emitted = false;
      return {
        next() {
          if (emitted) return { done: true as const, value: undefined };
          emitted = true;
          return { done: false as const, value: { id: nodeId('missing'), size: { width: 10, height: 10 } } };
        },
        return() {
          closed = true;
          throw new Error('return failure must not mask LayoutError');
        },
      };
    },
  };
  expect(
    captureError(() =>
      validateLayoutProposal(input, {
        sourceRevision: input.revision,
        positions: basePositions,
        sizes: closingIterable as never,
      }),
    ),
  ).toMatchObject({
    name: 'LayoutError',
    code: 'INVALID_PROPOSAL',
    details: { issue: 'UNKNOWN_NODE', nodeId: nodeId('missing') },
  });
  expect(closed).toBeTrue();
});

test('validateLayoutProposal rejects malformed proposal, positions iterable, and position entries as structured LayoutError without leaking objects', () => {
  const a = nodeId('a');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
  });
  const input = createLayoutInput(kernel.read(), { mode: 'full', fixedNodeIds: [] });
  const secretObject = {
    privateValue: 'must-not-escape',
    toString() {
      return 'must-not-escape';
    },
  };

  for (const [value, receivedType] of [
    [null, 'null'],
    [undefined, 'undefined'],
    [42, 'number'],
    ['proposal', 'string'],
    [[], 'array'],
  ] as const) {
    const error = captureError(() => validateLayoutProposal(input, value as never));
    expect(error).toMatchObject({
      name: 'LayoutError',
      domain: 'layout',
      code: 'INVALID_PROPOSAL',
      details: { issue: 'INVALID_PROPOSAL', receivedType },
    });
  }

  for (const [value, receivedType] of [
    [null, 'null'],
    [undefined, 'undefined'],
    [42, 'number'],
    ['abc', 'string'],
    [secretObject, 'object'],
  ] as const) {
    const error = captureError(() =>
      validateLayoutProposal(input, {
        sourceRevision: input.revision,
        positions: value as never,
      }),
    );
    expect(error).toMatchObject({
      name: 'LayoutError',
      domain: 'layout',
      code: 'INVALID_PROPOSAL',
      details: { issue: 'INVALID_POSITIONS', receivedType },
    });
    expect(JSON.stringify(error)).not.toContain('must-not-escape');
  }

  for (const [value, receivedType] of [
    [null, 'null'],
    [undefined, 'undefined'],
    [42, 'number'],
    ['entry', 'string'],
    [[], 'array'],
  ] as const) {
    const error = captureError(() =>
      validateLayoutProposal(input, {
        sourceRevision: input.revision,
        positions: [value as never],
      }),
    );
    expect(error).toMatchObject({
      name: 'LayoutError',
      domain: 'layout',
      code: 'INVALID_PROPOSAL',
      details: { issue: 'INVALID_POSITION', receivedType },
    });
  }

  for (const [value, receivedType] of [
    [null, 'null'],
    [undefined, 'undefined'],
    [42, 'number'],
    ['point', 'string'],
    [[], 'array'],
  ] as const) {
    const error = captureError(() =>
      validateLayoutProposal(input, {
        sourceRevision: input.revision,
        positions: [{ id: a, position: value as never }],
      }),
    );
    expect(error).toMatchObject({
      name: 'LayoutError',
      domain: 'layout',
      code: 'INVALID_PROPOSAL',
      details: { issue: 'INVALID_POSITION', nodeId: a, receivedType },
    });
  }

  // Early positions validation failure closes custom iterators without masking LayoutError.
  let closed = false;
  const closingPositions = {
    [Symbol.iterator]() {
      let emitted = false;
      return {
        next() {
          if (emitted) return { done: true as const, value: undefined };
          emitted = true;
          return { done: false as const, value: { id: nodeId('missing'), position: { x: 0, y: 0 } } };
        },
        return() {
          closed = true;
          throw new Error('return failure must not mask LayoutError');
        },
      };
    },
  };
  expect(
    captureError(() =>
      validateLayoutProposal(input, {
        sourceRevision: input.revision,
        positions: closingPositions as never,
      }),
    ),
  ).toMatchObject({
    name: 'LayoutError',
    code: 'INVALID_PROPOSAL',
    details: { issue: 'UNKNOWN_NODE', nodeId: nodeId('missing') },
  });
  expect(closed).toBeTrue();
});
