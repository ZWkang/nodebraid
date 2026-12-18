import { expect, test } from 'bun:test';

import { createCanvasKernel, edgeId, nodeId, type GraphChange } from '../src';

test('replay retains the target whose kind and ID passed validation', () => {
  const kernel = createCanvasKernel();
  const accepted = { id: nodeId('accepted-a'), type: 'task', position: { x: 10, y: 20 }, data: null };
  const substitute = { id: nodeId('unvalidated-b'), type: 'task', position: { x: 100, y: 200 }, data: null };
  let reads = 0;
  const change: GraphChange = {
    entity: 'node',
    id: accepted.id,
    before: null,
    get after() {
      return ++reads <= 2 ? accepted : substitute;
    },
  };

  const commit = kernel.transact((transaction) =>
    transaction.applyChangeSet({ beforeRevision: 0, revision: 1, changes: [change] }, 'forward'),
  );

  expect(kernel.read().snapshot.nodes).toEqual([accepted]);
  expect(kernel.read().query.getNode(substitute.id)).toBeUndefined();
  expect(commit?.changeSet.changes[0]?.id).toBe(accepted.id);
  expect(reads).toBe(1);
});

test('a changing source record cannot bypass replay conflict preflight', () => {
  const kernel = createCanvasKernel();
  const id = nodeId('task');
  kernel.transact((transaction) => {
    transaction.nodes.add({ id, type: 'task', position: { x: 0, y: 0 }, data: null });
  });
  const original = kernel.read().query.getNode(id)!;
  kernel.transact((transaction) => {
    transaction.nodes.replace(id, { ...original, position: { x: 999, y: 999 } });
  });
  const before = kernel.read();
  const newer = before.query.getNode(id)!;
  let reads = 0;
  const change: GraphChange = {
    entity: 'node',
    id,
    get before() {
      return ++reads <= 2 ? original : newer;
    },
    after: { ...original, position: { x: 100, y: 100 } },
  };

  expect(() =>
    kernel.transact((transaction) =>
      transaction.applyChangeSet({ beforeRevision: 1, revision: 2, changes: [change] }, 'forward'),
    ),
  ).toThrow(expect.objectContaining({ code: 'CHANGE_SET_CONFLICT' }));
  expect(kernel.read()).toBe(before);
  expect(kernel.read().query.getNode(id)?.position).toEqual({ x: 999, y: 999 });
  expect(reads).toBe(1);
});

test('replay retains the entity ID accepted before target materialization', () => {
  const kernel = createCanvasKernel();
  const acceptedId = nodeId('accepted');
  const substituteId = nodeId('substitute');
  let reads = 0;
  const target = {
    get id() {
      return ++reads <= 2 ? acceptedId : substituteId;
    },
    type: 'task',
    position: { x: 10, y: 20 },
    data: null,
  };

  kernel.transact((transaction) =>
    transaction.applyChangeSet(
      { beforeRevision: 0, revision: 1, changes: [{ entity: 'node', id: acceptedId, before: null, after: target }] },
      'forward',
    ),
  );

  expect(kernel.read().snapshot.nodes.map((node) => node.id)).toEqual([acceptedId]);
  expect(kernel.read().query.getNode(substituteId)).toBeUndefined();
  expect(reads).toBe(1);
});

test('changing source coordinates cannot replace the values checked by replay validation', () => {
  const kernel = createCanvasKernel();
  const id = nodeId('task');
  kernel.transact((transaction) => {
    transaction.nodes.add({ id, type: 'task', position: { x: 0, y: 0 }, data: null });
  });
  const original = kernel.read().query.getNode(id)!;
  kernel.transact((transaction) => {
    transaction.nodes.replace(id, { ...original, position: { x: 999, y: 999 } });
  });
  const before = kernel.read();
  let xReads = 0;
  let yReads = 0;
  const source = {
    ...original,
    position: {
      get x() {
        return ++xReads === 1 ? 0 : 999;
      },
      get y() {
        return ++yReads === 1 ? 0 : 999;
      },
    },
  };

  expect(() =>
    kernel.transact((transaction) =>
      transaction.applyChangeSet(
        {
          beforeRevision: 1,
          revision: 2,
          changes: [{ entity: 'node', id, before: source, after: { ...original, position: { x: 100, y: 100 } } }],
        },
        'forward',
      ),
    ),
  ).toThrow(expect.objectContaining({ code: 'CHANGE_SET_CONFLICT' }));
  expect(kernel.read()).toBe(before);
  expect({ xReads, yReads }).toEqual({ xReads: 1, yReads: 1 });
});

test('a stale source rejects before reading opaque source or target data', () => {
  const kernel = createCanvasKernel();
  const id = nodeId('task');
  kernel.transact((transaction) => {
    transaction.nodes.add({ id, type: 'task', position: { x: 0, y: 0 }, data: null });
  });
  const original = kernel.read().query.getNode(id)!;
  kernel.transact((transaction) => {
    transaction.nodes.replace(id, { ...original, position: { x: 999, y: 999 } });
  });
  const before = kernel.read();
  let dataReads = 0;
  const value = (x: number) => ({
    ...original,
    position: { x, y: x },
    get data(): never {
      dataReads += 1;
      throw new Error('Opaque data must not precede a known conflict.');
    },
  });

  expect(() =>
    kernel.transact((transaction) =>
      transaction.applyChangeSet(
        { beforeRevision: 1, revision: 2, changes: [{ entity: 'node', id, before: value(0), after: value(100) }] },
        'forward',
      ),
    ),
  ).toThrow(expect.objectContaining({ code: 'CHANGE_SET_CONFLICT' }));
  expect(kernel.read()).toBe(before);
  expect(dataReads).toBe(0);
});

const directions = ['forward', 'reverse'] as const;
const nodeFields = [
  'id',
  'type',
  'position',
  'position.x',
  'position.y',
  'size',
  'size.width',
  'size.height',
  'parentId',
];
for (const direction of directions) {
  test.each(nodeFields)(`${direction} replay captures Node %s once`, (field) => {
    const kernel = createCanvasKernel();
    const id = nodeId('accepted');
    const parentId = nodeId('group');
    const data = { opaque: 'node' };
    kernel.transact((transaction) => {
      transaction.nodes.add({ id: parentId, type: 'group', position: { x: 0, y: 0 }, data: null });
    });
    const target = { id, type: 'task', position: { x: 10, y: 20 }, size: { width: 80, height: 40 }, parentId, data };
    const replacements: Record<string, unknown> = {
      id: nodeId('substitute'),
      type: 'changed',
      position: { x: 999, y: 999 },
      'position.x': 999,
      'position.y': 999,
      size: { width: 999, height: 999 },
      'size.width': 999,
      'size.height': 999,
      parentId: nodeId('missing-parent'),
    };
    const [outer, inner] = field.split('.');
    const reads = changing(inner ? Reflect.get(target, outer!) : target, inner ?? outer!, replacements[field]);
    const change: GraphChange = {
      entity: 'node',
      id,
      before: direction === 'reverse' ? target : null,
      after: direction === 'forward' ? target : null,
    };

    const commit = kernel.transact((transaction) =>
      transaction.applyChangeSet({ beforeRevision: 1, revision: 2, changes: [change] }, direction),
    );

    expect(kernel.read().query.getNode(id)).toEqual({
      id,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      parentId,
      data,
    });
    expect(
      kernel
        .read()
        .query.getChildren(parentId)
        .map((node) => node.id),
    ).toEqual([id]);
    expect(commit?.changeSet.changes[0]?.id).toBe(id);
    expect(kernel.read().query.getNode(id)?.data).toBe(data);
    expect(Object.isFrozen(data)).toBe(false);
    expect(reads()).toBe(1);
  });
}

const edgeFields = [
  'id',
  'type',
  'source',
  'source.nodeId',
  'source.portId',
  'target',
  'target.nodeId',
  'target.portId',
];
for (const direction of directions) {
  test.each(edgeFields)(`${direction} replay captures Edge %s once`, (field) => {
    const kernel = createCanvasKernel();
    const a = nodeId('a');
    const b = nodeId('b');
    const c = nodeId('c');
    kernel.transact((transaction) => {
      for (const id of [a, b, c]) transaction.nodes.add({ id, type: 'task', position: { x: 0, y: 0 }, data: null });
    });
    const id = edgeId('accepted');
    const data = { opaque: 'edge' };
    const target = {
      id,
      type: 'flow',
      source: { nodeId: a, portId: 'out' },
      target: { nodeId: b, portId: 'in' },
      data,
    };
    const replacements: Record<string, unknown> = {
      id: edgeId('substitute'),
      type: 'changed',
      source: { nodeId: c, portId: 'changed' },
      'source.nodeId': c,
      'source.portId': 'changed',
      target: { nodeId: c, portId: 'changed' },
      'target.nodeId': c,
      'target.portId': 'changed',
    };
    const [outer, inner] = field.split('.');
    const reads = changing(inner ? Reflect.get(target, outer!) : target, inner ?? outer!, replacements[field]);
    const change: GraphChange = {
      entity: 'edge',
      id,
      before: direction === 'reverse' ? target : null,
      after: direction === 'forward' ? target : null,
    };

    kernel.transact((transaction) =>
      transaction.applyChangeSet({ beforeRevision: 1, revision: 2, changes: [change] }, direction),
    );

    expect(kernel.read().query.getEdge(id)).toEqual({
      id,
      type: 'flow',
      source: { nodeId: a, portId: 'out' },
      target: { nodeId: b, portId: 'in' },
      data,
    });
    expect(
      kernel
        .read()
        .query.getOutgoingEdges(a)
        .map((edge) => edge.id),
    ).toEqual([id]);
    expect(
      kernel
        .read()
        .query.getIncomingEdges(b)
        .map((edge) => edge.id),
    ).toEqual([id]);
    expect(kernel.read().query.getIncidentEdges(c)).toEqual([]);
    expect(kernel.read().query.getEdge(id)?.data).toBe(data);
    expect(Object.isFrozen(data)).toBe(false);
    expect(reads()).toBe(1);
  });
}

test('a later replay record cannot mutate a previously accepted target shell', () => {
  const kernel = createCanvasKernel();
  const a = { id: nodeId('a'), type: 'task', position: { x: 10, y: 20 }, size: { width: 80, height: 40 }, data: null };
  const b = { id: nodeId('b'), type: 'task', position: { x: 30, y: 40 }, data: null };
  const changes: GraphChange[] = [
    { entity: 'node', id: a.id, before: null, after: a },
    {
      entity: 'node',
      id: b.id,
      before: null,
      get after() {
        a.type = 'changed';
        a.position.x = 999;
        a.size.width = 999;
        return b;
      },
    },
  ];

  kernel.transact((transaction) => transaction.applyChangeSet({ beforeRevision: 0, revision: 1, changes }, 'forward'));

  expect(kernel.read().query.getNode(a.id)).toMatchObject({
    type: 'task',
    position: { x: 10, y: 20 },
    size: { width: 80, height: 40 },
  });
  expect(a.position.x).toBe(999);
});

test('replay observes opaque data in its existing comparison and write phases', () => {
  const kernel = createCanvasKernel();
  const id = nodeId('task');
  const sourceData = { source: true };
  const targetData = { target: true };
  kernel.transact((transaction) => {
    transaction.nodes.add({ id, type: 'task', position: { x: 0, y: 0 }, data: sourceData });
  });
  const original = kernel.read().query.getNode(id)!;
  const observations: string[] = [];
  const source = {
    ...original,
    get data() {
      observations.push('source');
      return sourceData;
    },
  };
  const target = {
    ...original,
    position: { x: 10, y: 20 },
    get data() {
      observations.push('target');
      return targetData;
    },
  };

  const commit = kernel.transact((transaction) =>
    transaction.applyChangeSet(
      { beforeRevision: 1, revision: 2, changes: [{ entity: 'node', id, before: source, after: target }] },
      'forward',
    ),
  );

  expect(observations).toEqual(['source', 'target']);
  expect(commit?.before.query.getNode(id)?.data).toBe(sourceData);
  expect(commit?.after.query.getNode(id)?.data).toBe(targetData);
  expect(Object.isFrozen(sourceData) || Object.isFrozen(targetData)).toBe(false);
});

test.each(['source', 'target'] as const)('replay preserves the original opaque %s data error', (phase) => {
  const kernel = createCanvasKernel();
  const id = nodeId('task');
  kernel.transact((transaction) => {
    transaction.nodes.add({ id, type: 'task', position: { x: 0, y: 0 }, data: null });
  });
  const before = kernel.read();
  const original = before.query.getNode(id)!;
  const failure = new Error(`original ${phase} data failure`);
  const source = {
    ...original,
    get data() {
      if (phase === 'source') throw failure;
      return null;
    },
  };
  const target = {
    ...original,
    position: { x: 10, y: 20 },
    get data() {
      if (phase === 'target') throw failure;
      return null;
    },
  };

  let received: unknown;
  try {
    kernel.transact((transaction) =>
      transaction.applyChangeSet(
        { beforeRevision: 1, revision: 2, changes: [{ entity: 'node', id, before: source, after: target }] },
        'forward',
      ),
    );
  } catch (error) {
    received = error;
  }
  expect(received).toBe(failure);
  expect(kernel.read()).toBe(before);
});

test.each(['entity', 'id'] as const)('replay captures the record %s before later reads can replace it', (field) => {
  const kernel = createCanvasKernel();
  const id = nodeId('accepted');
  const target = { id, type: 'task', position: { x: 10, y: 20 }, data: null };
  const change: GraphChange = { entity: 'node', id, before: null, after: target };
  const reads = changing(change, field, field === 'entity' ? 'edge' : nodeId('substitute'));

  const commit = kernel.transact((transaction) =>
    transaction.applyChangeSet({ beforeRevision: 0, revision: 1, changes: [change] }, 'forward'),
  );

  expect(commit?.changeSet.changes[0]).toMatchObject({ entity: 'node', id });
  expect(kernel.read().query.getNode(id)?.position).toEqual({ x: 10, y: 20 });
  expect(reads()).toBe(1);
});

test.each(['id', 'type', 'position', 'size', 'parentId'] as const)(
  'replay retains the original Node %s read exception',
  (field) => {
    const kernel = createCanvasKernel();
    const before = kernel.read();
    const id = nodeId('accepted');
    const failure = new Error(`original ${field} read failed`);
    const target = { id, type: 'task', position: { x: 10, y: 20 }, data: null };
    Object.defineProperty(target, field, {
      get() {
        throw failure;
      },
    });

    let received: unknown;
    try {
      kernel.transact((transaction) =>
        transaction.applyChangeSet(
          { beforeRevision: 0, revision: 1, changes: [{ entity: 'node', id, before: null, after: target }] },
          'forward',
        ),
      );
    } catch (error) {
      received = error;
    }
    expect(received).toBe(failure);
    expect(kernel.read()).toBe(before);
  },
);

test('invalid first geometry keeps its structural error before a later getter failure', () => {
  const kernel = createCanvasKernel();
  const before = kernel.read();
  const id = nodeId('accepted');
  let laterReads = 0;
  const target = {
    id,
    type: 'task',
    position: {
      x: 'invalid' as never,
      get y(): never {
        laterReads += 1;
        throw new Error('Later coordinate must not replace the shape failure.');
      },
    },
    data: null,
  };
  expect(() =>
    kernel.transact((transaction) =>
      transaction.applyChangeSet(
        { beforeRevision: 0, revision: 1, changes: [{ entity: 'node', id, before: null, after: target }] },
        'forward',
      ),
    ),
  ).toThrow(
    expect.objectContaining({ code: 'INVALID_CHANGE_SET', details: { index: 0, side: 'after', entity: 'node', id } }),
  );
  expect(laterReads).toBe(0);
  expect(kernel.read()).toBe(before);
});

test('inherited values and the opaque data getter keep their original receiver', () => {
  const kernel = createCanvasKernel();
  const id = nodeId('accepted');
  const data = { application: true };
  const target = { id, type: 'task', position: { x: 10, y: 20 }, data, payload: data };
  const prototype = {
    id,
    type: 'task',
    position: { x: 10, y: 20 },
    get data() {
      return Reflect.get(this, 'payload');
    },
  };
  for (const key of ['id', 'type', 'position', 'data']) Reflect.deleteProperty(target, key);
  Object.setPrototypeOf(target, prototype);

  kernel.transact((transaction) =>
    transaction.applyChangeSet(
      { beforeRevision: 0, revision: 1, changes: [{ entity: 'node', id, before: null, after: target }] },
      'forward',
    ),
  );

  expect(kernel.read().query.getNode(id)?.data).toBe(data);
  expect(kernel.read().query.getNode(id)?.position).toEqual({ x: 10, y: 20 });
});

test('a caught value-based conflict leaves only subsequent deliberate writes', () => {
  const kernel = createCanvasKernel();
  const a = nodeId('a');
  const b = nodeId('b');
  kernel.transact((transaction) => {
    for (const id of [a, b]) transaction.nodes.add({ id, type: 'task', position: { x: 0, y: 0 }, data: null });
  });
  const originalA = kernel.read().query.getNode(a)!;
  const originalB = kernel.read().query.getNode(b)!;
  kernel.transact((transaction) => {
    transaction.nodes.replace(b, { ...originalB, position: { x: 999, y: 0 } });
  });
  let reads = 0;
  const source = {
    ...originalB,
    position: {
      get x() {
        return ++reads === 1 ? 0 : 999;
      },
      y: 0,
    },
  };
  const changes: GraphChange[] = [
    { entity: 'node', id: a, before: originalA, after: { ...originalA, position: { x: 100, y: 100 } } },
    { entity: 'node', id: b, before: source, after: { ...originalB, position: { x: 100, y: 100 } } },
  ];

  const commit = kernel.transact((transaction) => {
    expect(() => transaction.applyChangeSet({ beforeRevision: 1, revision: 2, changes }, 'forward')).toThrow(
      expect.objectContaining({ code: 'CHANGE_SET_CONFLICT' }),
    );
    expect(transaction.query.getNode(a)?.position).toEqual({ x: 0, y: 0 });
    expect(transaction.query.getNode(b)?.position).toEqual({ x: 999, y: 0 });
    transaction.nodes.add({ id: nodeId('deliberate'), type: 'task', position: { x: 7, y: 8 }, data: null });
  });

  expect(commit?.changeSet.changes.map((change) => change.id)).toEqual([nodeId('deliberate')]);
  expect(reads).toBe(1);
});

test.each([
  { entity: 'node', direction: 'forward' },
  { entity: 'node', direction: 'reverse' },
  { entity: 'edge', direction: 'forward' },
  { entity: 'edge', direction: 'reverse' },
] as const)(
  'a caught throwing target.data getter on a later %s entry (%s) leaves Draft untouched',
  ({ entity, direction }) => {
    const kernel = createCanvasKernel();
    const a = nodeId('a');
    const b = nodeId('b');
    const e1 = edgeId('e1');
    const e2 = edgeId('e2');
    kernel.transact((transaction) => {
      transaction.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: 'a0' });
      transaction.nodes.add({ id: b, type: 'task', position: { x: 1, y: 1 }, data: 'b0' });
      transaction.edges.add({ id: e1, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: 'e1-0' });
      transaction.edges.add({ id: e2, type: 'flow', source: { nodeId: b }, target: { nodeId: a }, data: 'e2-0' });
    });
    const before = kernel.read();
    const failure = new Error(`throwing ${entity} target.data`);
    const nodeA = before.query.getNode(a)!;
    const nodeB = before.query.getNode(b)!;
    const edge1 = before.query.getEdge(e1)!;
    const edge2 = before.query.getEdge(e2)!;

    const throwingTarget = <T extends { readonly data: unknown }>(base: T): T => ({
      ...base,
      get data(): never {
        throw failure;
      },
    });
    const pair = <T extends { readonly data: unknown }>(current: T, next: T) =>
      direction === 'forward' ? { before: current, after: next } : { before: next, after: current };

    const changes: GraphChange[] =
      entity === 'node'
        ? [
            {
              entity: 'node',
              id: a,
              ...pair(
                nodeA,
                direction === 'forward'
                  ? { ...nodeA, position: { x: 10, y: 10 } }
                  : throwingTarget({ ...nodeA, position: { x: 10, y: 10 } }),
              ),
            },
            {
              entity: 'node',
              id: b,
              ...pair(
                nodeB,
                direction === 'forward'
                  ? throwingTarget({ ...nodeB, position: { x: 20, y: 20 } })
                  : { ...nodeB, position: { x: 20, y: 20 } },
              ),
            },
          ]
        : [
            {
              entity: 'edge',
              id: e1,
              ...pair(
                edge1,
                direction === 'forward'
                  ? { ...edge1, type: 'updated-1' }
                  : throwingTarget({ ...edge1, type: 'updated-1' }),
              ),
            },
            {
              entity: 'edge',
              id: e2,
              ...pair(
                edge2,
                direction === 'forward'
                  ? throwingTarget({ ...edge2, type: 'updated-2' })
                  : { ...edge2, type: 'updated-2' },
              ),
            },
          ];

    let received: unknown;
    const commit = kernel.transact((transaction) => {
      try {
        transaction.applyChangeSet({ beforeRevision: 1, revision: 2, changes }, direction);
      } catch (error) {
        received = error;
      }
      expect(transaction.query.getNode(a)).toBe(nodeA);
      expect(transaction.query.getNode(b)).toBe(nodeB);
      expect(transaction.query.getEdge(e1)).toBe(edge1);
      expect(transaction.query.getEdge(e2)).toBe(edge2);
      transaction.nodes.add({ id: nodeId('deliberate'), type: 'task', position: { x: 7, y: 8 }, data: null });
    });

    expect(received).toBe(failure);
    expect(commit?.changeSet.changes.map((change) => change.id)).toEqual([nodeId('deliberate')]);
    expect(kernel.read().query.getNode(a)).toBe(nodeA);
    expect(kernel.read().query.getNode(b)).toBe(nodeB);
    expect(kernel.read().query.getEdge(e1)).toBe(edge1);
    expect(kernel.read().query.getEdge(e2)).toBe(edge2);
  },
);

test('reentrant source.data and target.data mutations cannot bypass applyChangeSet conflict checks', () => {
  const kernel = createCanvasKernel();
  const a = nodeId('a');
  const b = nodeId('b');
  const added = nodeId('added');
  kernel.transact((transaction) => {
    transaction.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: 'a0' });
    transaction.nodes.add({ id: b, type: 'task', position: { x: 1, y: 1 }, data: 'b0' });
  });
  const nodeA = kernel.read().query.getNode(a)!;
  const nodeB = kernel.read().query.getNode(b)!;

  // 1. Entry 2's source.data reentrantly mutates already-preflighted entry 1 -> conflict before any target.data runs.
  let targetReads = 0;
  kernel.transact((transaction) => {
    const changes: GraphChange[] = [
      {
        entity: 'node',
        id: a,
        before: nodeA,
        after: {
          ...nodeA,
          position: { x: 10, y: 10 },
          get data() {
            targetReads += 1;
            return 'a1';
          },
        },
      },
      {
        entity: 'node',
        id: b,
        before: {
          ...nodeB,
          get data() {
            transaction.nodes.replace(a, { ...nodeA, position: { x: 99, y: 99 } });
            return nodeB.data;
          },
        },
        after: {
          ...nodeB,
          position: { x: 20, y: 20 },
          get data() {
            targetReads += 1;
            return 'b1';
          },
        },
      },
    ];
    expect(() => transaction.applyChangeSet({ beforeRevision: 1, revision: 2, changes }, 'forward')).toThrow(
      expect.objectContaining({ code: 'CHANGE_SET_CONFLICT', details: expect.objectContaining({ id: a }) }),
    );
    expect(targetReads).toBe(0);
    // Revert the reentrant mutation so the transaction is net-zero.
    transaction.nodes.replace(a, nodeA);
  });

  // 2. Entry 1's target.data reentrantly mutates entry 2 -> conflict before applying any ChangeSet write.
  kernel.transact((transaction) => {
    const changes: GraphChange[] = [
      {
        entity: 'node',
        id: a,
        before: nodeA,
        after: {
          ...nodeA,
          position: { x: 10, y: 10 },
          get data() {
            transaction.nodes.replace(b, { ...nodeB, position: { x: 88, y: 88 } });
            return 'a1';
          },
        },
      },
      {
        entity: 'node',
        id: b,
        before: nodeB,
        after: { ...nodeB, position: { x: 20, y: 20 } },
      },
    ];
    expect(() => transaction.applyChangeSet({ beforeRevision: 1, revision: 2, changes }, 'forward')).toThrow(
      expect.objectContaining({ code: 'CHANGE_SET_CONFLICT', details: expect.objectContaining({ id: b }) }),
    );
    expect(transaction.query.getNode(a)).toBe(nodeA);
    transaction.nodes.replace(b, nodeB);
  });

  // 3. Add-entry target.data reentrantly adds the same ID -> conflict instead of ENTITY_ALREADY_EXISTS or partial write.
  kernel.transact((transaction) => {
    const changes: GraphChange[] = [
      {
        entity: 'node',
        id: added,
        before: null,
        after: {
          id: added,
          type: 'task',
          position: { x: 5, y: 5 },
          get data() {
            transaction.nodes.add({ id: added, type: 'task', position: { x: 77, y: 77 }, data: 'reentrant' });
            return 'target';
          },
        },
      },
    ];
    expect(() => transaction.applyChangeSet({ beforeRevision: 1, revision: 2, changes }, 'forward')).toThrow(
      expect.objectContaining({
        code: 'CHANGE_SET_CONFLICT',
        details: expect.objectContaining({ id: added, expectedState: 'missing', actualState: 'present' }),
      }),
    );
    transaction.nodes.remove(added);
  });

  // 4. Edge reentrant mutations during source.data and target.data also fail with CHANGE_SET_CONFLICT and zero partial writes.
  const e1 = edgeId('e1');
  const e2 = edgeId('e2');
  const addedEdge = edgeId('e-added');
  kernel.transact((transaction) => {
    transaction.edges.add({ id: e1, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: 'e1-0' });
    transaction.edges.add({ id: e2, type: 'flow', source: { nodeId: b }, target: { nodeId: a }, data: 'e2-0' });
  });
  const edge1 = kernel.read().query.getEdge(e1)!;
  const edge2 = kernel.read().query.getEdge(e2)!;

  let edgeTargetReads = 0;
  kernel.transact((transaction) => {
    const changes: GraphChange[] = [
      {
        entity: 'edge',
        id: e1,
        before: edge1,
        after: {
          ...edge1,
          get data() {
            edgeTargetReads += 1;
            return 'e1-1';
          },
        },
      },
      {
        entity: 'edge',
        id: e2,
        before: {
          ...edge2,
          get data() {
            transaction.edges.replace(e1, { ...edge1, data: 'e1-mutated' });
            return edge2.data;
          },
        },
        after: {
          ...edge2,
          get data() {
            edgeTargetReads += 1;
            return 'e2-1';
          },
        },
      },
    ];
    expect(() => transaction.applyChangeSet({ beforeRevision: 2, revision: 3, changes }, 'forward')).toThrow(
      expect.objectContaining({ code: 'CHANGE_SET_CONFLICT', details: expect.objectContaining({ id: e1 }) }),
    );
    expect(edgeTargetReads).toBe(0);
    transaction.edges.replace(e1, edge1);
  });

  kernel.transact((transaction) => {
    const changes: GraphChange[] = [
      {
        entity: 'edge',
        id: e1,
        before: edge1,
        after: {
          ...edge1,
          get data() {
            transaction.edges.replace(e2, { ...edge2, data: 'e2-mutated' });
            return 'e1-1';
          },
        },
      },
      {
        entity: 'edge',
        id: e2,
        before: edge2,
        after: { ...edge2, data: 'e2-1' },
      },
    ];
    expect(() => transaction.applyChangeSet({ beforeRevision: 2, revision: 3, changes }, 'forward')).toThrow(
      expect.objectContaining({ code: 'CHANGE_SET_CONFLICT', details: expect.objectContaining({ id: e2 }) }),
    );
    expect(transaction.query.getEdge(e1)).toBe(edge1);
    transaction.edges.replace(e2, edge2);
  });

  kernel.transact((transaction) => {
    const changes: GraphChange[] = [
      {
        entity: 'edge',
        id: addedEdge,
        before: null,
        after: {
          id: addedEdge,
          type: 'flow',
          source: { nodeId: a },
          target: { nodeId: b },
          get data() {
            transaction.edges.add({
              id: addedEdge,
              type: 'flow',
              source: { nodeId: a },
              target: { nodeId: b },
              data: 'reentrant',
            });
            return 'target';
          },
        },
      },
    ];
    expect(() => transaction.applyChangeSet({ beforeRevision: 2, revision: 3, changes }, 'forward')).toThrow(
      expect.objectContaining({
        code: 'CHANGE_SET_CONFLICT',
        details: expect.objectContaining({ id: addedEdge, expectedState: 'missing', actualState: 'present' }),
      }),
    );
    transaction.edges.remove(addedEdge);
  });
});

test('canvasNodesEqual distinguishes -0 vs +0, matches provisional NaN, and compares size presence', () => {
  const kernel = createCanvasKernel();
  const id = nodeId('geom');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id,
      type: 'task',
      position: { x: -0, y: 0 },
      size: { width: -0, height: 10 },
      data: null,
    });
  });
  const negZeroNode = kernel.read().query.getNode(id)!;
  expect(Object.is(negZeroNode.position.x, -0)).toBeTrue();
  expect(Object.is(negZeroNode.size?.width, -0)).toBeTrue();

  // Identical -0 replacement remains net-zero.
  expect(
    kernel.transact((transaction) =>
      transaction.nodes.replace(id, {
        ...negZeroNode,
        position: { x: -0, y: 0 },
        size: { width: -0, height: 10 },
      }),
    ),
  ).toBeNull();

  // Replacing -0 with +0 commits and reverses cleanly back to -0.
  const clearNegZero = kernel.transact((transaction) =>
    transaction.nodes.replace(id, {
      ...negZeroNode,
      position: { x: 0, y: 0 },
      size: { width: 0, height: 10 },
    }),
  );
  expect(clearNegZero).not.toBeNull();
  expect(Object.is(clearNegZero!.after.query.getNode(id)!.position.x, 0)).toBeTrue();
  expect(Object.is(clearNegZero!.after.query.getNode(id)!.size?.width, 0)).toBeTrue();

  const restored = kernel.transact((transaction) => transaction.applyChangeSet(clearNegZero!.changeSet, 'reverse'));
  expect(restored).not.toBeNull();
  expect(Object.is(restored!.after.query.getNode(id)!.position.x, -0)).toBeTrue();
  expect(Object.is(restored!.after.query.getNode(id)!.size?.width, -0)).toBeTrue();

  // Provisional NaN matches via Object.is during applyChangeSet inside a transaction.
  const nanCommit = kernel.transact((transaction) => {
    const provisional = {
      id,
      type: 'task',
      position: { x: Number.NaN, y: 0 },
      data: null,
    };
    transaction.nodes.replace(id, provisional);
    transaction.applyChangeSet(
      {
        beforeRevision: 0,
        revision: 1,
        changes: [
          {
            entity: 'node',
            id,
            before: provisional,
            after: { ...provisional, position: { x: 12, y: 34 } },
          },
        ],
      },
      'forward',
    );
  });
  expect(nanCommit?.after.query.getNode(id)?.position).toEqual({ x: 12, y: 34 });

  // Explicit provisional size { width: undefined, height: undefined } does not match omitted size.
  const sizeCheck = kernel.transact((transaction) => {
    const current = transaction.query.getNode(id)!;
    transaction.nodes.replace(id, {
      ...current,
      size: { width: undefined as never, height: undefined as never },
    });
    expect(() =>
      transaction.applyChangeSet(
        {
          beforeRevision: 0,
          revision: 1,
          changes: [
            {
              entity: 'node',
              id,
              before: { id, type: 'task', position: { x: 12, y: 34 }, data: null },
              after: { id, type: 'task', position: { x: 50, y: 60 }, data: null },
            },
          ],
        },
        'forward',
      ),
    ).toThrow(expect.objectContaining({ code: 'CHANGE_SET_CONFLICT' }));
    transaction.nodes.replace(id, { id, type: 'task', position: { x: 12, y: 34 }, data: null });
  });
  expect(sizeCheck).toBeNull();
});

test('canvasEdgesEqual distinguishes -0 vs +0 and matches provisional NaN in edge waypoints', () => {
  const kernel = createCanvasKernel();
  const sourceId = nodeId('wp-src');
  const targetId = nodeId('wp-tgt');
  const eId = edgeId('wp-edge');
  kernel.transact((transaction) => {
    transaction.nodes.add({ id: sourceId, type: 'task', position: { x: 0, y: 0 }, data: null });
    transaction.nodes.add({ id: targetId, type: 'task', position: { x: 100, y: 0 }, data: null });
    transaction.edges.add({
      id: eId,
      type: 'flow',
      source: { nodeId: sourceId },
      target: { nodeId: targetId },
      waypoints: [{ x: -0, y: 0 }],
      data: null,
    });
  });
  const negZeroEdge = kernel.read().query.getEdge(eId)!;
  expect(Object.is(negZeroEdge.waypoints?.[0]?.x, -0)).toBeTrue();

  // Identical -0 waypoint replacement remains net-zero.
  expect(
    kernel.transact((transaction) => transaction.edges.replace(eId, { ...negZeroEdge, waypoints: [{ x: -0, y: 0 }] })),
  ).toBeNull();

  // Replacing -0 waypoint with +0 commits and reverses cleanly back to -0.
  const clearNegZero = kernel.transact((transaction) =>
    transaction.edges.replace(eId, { ...negZeroEdge, waypoints: [{ x: 0, y: 0 }] }),
  );
  expect(clearNegZero).not.toBeNull();
  expect(Object.is(clearNegZero!.after.query.getEdge(eId)?.waypoints?.[0]?.x, 0)).toBeTrue();

  const restored = kernel.transact((transaction) => transaction.applyChangeSet(clearNegZero!.changeSet, 'reverse'));
  expect(restored).not.toBeNull();
  expect(Object.is(restored!.after.query.getEdge(eId)?.waypoints?.[0]?.x, -0)).toBeTrue();

  // Provisional NaN waypoint matches via Object.is during applyChangeSet inside a transaction.
  const nanCommit = kernel.transact((transaction) => {
    const provisional = {
      ...negZeroEdge,
      waypoints: [{ x: Number.NaN, y: 0 }],
    };
    transaction.edges.replace(eId, provisional);
    transaction.applyChangeSet(
      {
        beforeRevision: 0,
        revision: 1,
        changes: [
          {
            entity: 'edge',
            id: eId,
            before: provisional,
            after: { ...negZeroEdge, waypoints: [{ x: 42, y: 12 }] },
          },
        ],
      },
      'forward',
    );
  });
  expect(nanCommit?.after.query.getEdge(eId)?.waypoints).toEqual([{ x: 42, y: 12 }]);
});

function changing(owner: object, key: string, replacement: unknown): () => number {
  const accepted = Reflect.get(owner, key);
  let reads = 0;
  Object.defineProperty(owner, key, {
    configurable: true,
    enumerable: true,
    get() {
      return ++reads === 1 ? accepted : replacement;
    },
  });
  return () => reads;
}
