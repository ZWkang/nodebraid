import { expect, test } from 'bun:test';
import { nodeId } from '@nodebraid/kernel';

import {
  getNodePortSnapshot,
  getPortDefinition,
  hasPortDefinitions,
  isConnectionTargetDefined,
  type PortDefinition,
  type PortSide,
  type PortSnapshot,
} from '../src';

test('Port Snapshot lookup preserves node ownership and roles', () => {
  const owner = nodeId('owner');
  const snapshot: PortSnapshot = Object.freeze({
    documentRevision: 4,
    generation: 2,
    nodes: Object.freeze([
      Object.freeze({
        nodeId: owner,
        ports: Object.freeze([
          Object.freeze({ id: 'in', role: 'target' as const }),
          Object.freeze({ id: 'out', role: 'source' as const }),
        ]),
      }),
    ]),
  });

  expect(getNodePortSnapshot(snapshot, owner)?.ports).toHaveLength(2);
  expect(getPortDefinition(snapshot, owner, 'out')).toEqual({ id: 'out', role: 'source' });
  expect(hasPortDefinitions(snapshot, owner)).toBeTrue();
  expect(hasPortDefinitions(snapshot, nodeId('missing'))).toBeFalse();
  expect(isConnectionTargetDefined(snapshot, { nodeId: owner, portId: 'out', role: 'source' })).toBeTrue();
  expect(isConnectionTargetDefined(snapshot, { nodeId: owner, role: 'source' })).toBeFalse();
  expect(isConnectionTargetDefined(snapshot, { nodeId: nodeId('plain'), role: 'target' })).toBeTrue();
  expect(
    isConnectionTargetDefined(snapshot, {
      nodeId: owner,
      portId: 'nonexistent',
      role: undefined as never,
    }),
  ).toBeFalse();
  expect(
    isConnectionTargetDefined(snapshot, {
      nodeId: nodeId('plain'),
      portId: 'nonexistent',
      role: undefined as never,
    }),
  ).toBeFalse();
  expect(
    isConnectionTargetDefined(snapshot, {
      nodeId: owner,
      portId: 'out',
      role: undefined as never,
    }),
  ).toBeFalse();
  expect(
    isConnectionTargetDefined(snapshot, {
      nodeId: nodeId('plain'),
      role: undefined as never,
    }),
  ).toBeFalse();
  expect(
    isConnectionTargetDefined(snapshot, {
      nodeId: nodeId('plain'),
      role: 'invalid' as never,
    }),
  ).toBeFalse();

  let portIdReads = 0;
  let roleReads = 0;
  const singlePassTarget = {
    nodeId: owner,
    get portId() {
      portIdReads += 1;
      return portIdReads === 1 ? 'out' : 'mutated';
    },
    get role() {
      roleReads += 1;
      return (roleReads === 1 ? 'source' : 'target') as 'source';
    },
  };
  expect(isConnectionTargetDefined(snapshot, singlePassTarget)).toBeTrue();
  expect({ portIdReads, roleReads }).toEqual({ portIdReads: 1, roleReads: 1 });
});

test('PortDefinition supports optional side, offset, order, and label with indexed frozen lookups', () => {
  const sides: readonly PortSide[] = ['top', 'right', 'bottom', 'left'];
  const nodes = Array.from({ length: 200 }, (_, index) => {
    const id = nodeId(`node-${String(index).padStart(3, '0')}`);
    const ports: readonly PortDefinition[] = Object.freeze([
      Object.freeze({
        id: 'branch-10',
        role: 'source' as const,
        side: sides[index % 4],
        offset: 0.75,
        order: 1,
        label: 'Branch 10',
      }),
      Object.freeze({
        id: 'branch-2',
        role: 'source' as const,
        side: 'bottom' as const,
        offset: 0.25,
        order: 2,
        label: 'Branch 2',
      }),
      Object.freeze({
        id: 'in',
        role: 'target' as const,
        side: 'top' as const,
      }),
    ]);
    return Object.freeze({ nodeId: id, ports });
  });
  const snapshot: PortSnapshot = Object.freeze({
    documentRevision: 9,
    generation: 3,
    nodes: Object.freeze(nodes),
  });

  const target = nodeId('node-145');
  expect(getNodePortSnapshot(snapshot, target)?.ports.map((port) => port.id)).toEqual(['branch-10', 'branch-2', 'in']);
  expect(getPortDefinition(snapshot, target, 'branch-2')).toEqual({
    id: 'branch-2',
    role: 'source',
    side: 'bottom',
    offset: 0.25,
    order: 2,
    label: 'Branch 2',
  });
  expect(getPortDefinition(snapshot, target, 'branch-10')).toEqual({
    id: 'branch-10',
    role: 'source',
    side: 'right',
    offset: 0.75,
    order: 1,
    label: 'Branch 10',
  });
  expect(getPortDefinition(snapshot, target, 'unknown')).toBeUndefined();
  expect(getNodePortSnapshot(snapshot, nodeId('missing'))).toBeUndefined();
});

test('Port Snapshot lookup keeps mutable and accessor custom inputs safe without stale indexing', () => {
  const owner = nodeId('mutable-owner');
  const mutablePorts: PortDefinition[] = [{ id: 'a', role: 'source' }];
  const mutableSnapshot: PortSnapshot = {
    documentRevision: 1,
    generation: 1,
    nodes: [{ nodeId: owner, ports: mutablePorts }],
  };

  expect(getPortDefinition(mutableSnapshot, owner, 'a')).toEqual({ id: 'a', role: 'source' });
  expect(getPortDefinition(mutableSnapshot, owner, 'b')).toBeUndefined();
  mutablePorts.push({ id: 'b', role: 'target', side: 'top', offset: 0.5 });
  expect(getPortDefinition(mutableSnapshot, owner, 'b')).toEqual({
    id: 'b',
    role: 'target',
    side: 'top',
    offset: 0.5,
  });

  // Frozen snapshot with duplicate custom entries preserves Array.prototype.find first-match semantics.
  const first: PortDefinition = Object.freeze({ id: 'dup', role: 'source', label: 'first' });
  const second: PortDefinition = Object.freeze({ id: 'dup', role: 'target', label: 'second' });
  const duplicateSnapshot: PortSnapshot = Object.freeze({
    documentRevision: 2,
    generation: 1,
    nodes: Object.freeze([Object.freeze({ nodeId: owner, ports: Object.freeze([first, second]) })]),
  });
  expect(getPortDefinition(duplicateSnapshot, owner, 'dup')).toBe(first);

  // Frozen snapshot whose element exposes a getter falls back without caching stale getter values.
  let dynamicPortId = 'first-id';
  const getterPort = Object.freeze(
    Object.defineProperties(
      {},
      {
        id: {
          enumerable: true,
          get() {
            return dynamicPortId;
          },
        },
        role: { enumerable: true, value: 'source' as const },
      },
    ) as PortDefinition,
  );
  const getterSnapshot: PortSnapshot = Object.freeze({
    documentRevision: 3,
    generation: 1,
    nodes: Object.freeze([Object.freeze({ nodeId: owner, ports: Object.freeze([getterPort]) })]),
  });
  expect(getPortDefinition(getterSnapshot, owner, 'first-id')).toBe(getterPort);
  dynamicPortId = 'second-id';
  expect(getPortDefinition(getterSnapshot, owner, 'second-id')).toBe(getterPort);
  expect(getPortDefinition(getterSnapshot, owner, 'first-id')).toBeUndefined();

  // Single read of snapshot.nodes even when falling back to linear search.
  let nodesReads = 0;
  const singleReadNodesSnapshot = {
    documentRevision: 4,
    generation: 1,
    get nodes() {
      nodesReads += 1;
      return nodesReads === 1 ? [{ nodeId: owner, ports: [{ id: 'a', role: 'source' as const }] }] : [];
    },
  } as PortSnapshot;
  expect(getNodePortSnapshot(singleReadNodesSnapshot, owner)?.ports).toEqual([{ id: 'a', role: 'source' }]);
  expect(nodesReads).toBe(1);
});
