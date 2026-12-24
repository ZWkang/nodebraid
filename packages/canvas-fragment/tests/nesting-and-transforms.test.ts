import { describe, expect, test } from 'bun:test';

import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';

import { CanvasFragmentError, captureCanvasFragment, materializeCanvasFragment } from '../src';

describe('@nodebraid/canvas-fragment nesting and data transforms (ADR-0126)', () => {
  test('captureCanvasFragment expands transitive descendants and internal edges when includeDescendants is true', () => {
    const kernel = createCanvasKernel();
    const group = nodeId('group-1');
    const child = nodeId('child-1');
    const grandChild = nodeId('grandchild-1');
    const outside = nodeId('outside-1');
    const internalEdge = edgeId('edge-internal');
    const boundaryEdge = edgeId('edge-boundary');

    kernel.transact((tx) => {
      tx.nodes.add({
        id: group,
        type: 'group',
        position: { x: 0, y: 0 },
        size: { width: 300, height: 200 },
        data: null,
      });
      tx.nodes.add({ id: child, type: 'task', parentId: group, position: { x: 20, y: 20 }, data: null });
      tx.nodes.add({ id: grandChild, type: 'task', parentId: child, position: { x: 40, y: 40 }, data: null });
      tx.nodes.add({ id: outside, type: 'task', position: { x: 400, y: 0 }, data: null });
      tx.edges.add({
        id: internalEdge,
        type: 'flow',
        source: { nodeId: child },
        target: { nodeId: grandChild },
        data: null,
      });
      tx.edges.add({
        id: boundaryEdge,
        type: 'flow',
        source: { nodeId: grandChild },
        target: { nodeId: outside },
        data: null,
      });
    });

    const view = kernel.read();

    const defaultFragment = captureCanvasFragment(view, { nodeIds: [group], edgeIds: [] });
    expect(defaultFragment?.nodes.map((n) => n.id)).toEqual([group]);
    expect(defaultFragment?.edges).toEqual([]);

    const expanded = captureCanvasFragment(view, { nodeIds: [group], edgeIds: [] }, { includeDescendants: true });
    expect(expanded?.nodes.map((n) => n.id)).toEqual([child, grandChild, group]);
    expect(expanded?.selection.nodeIds).toEqual([child, grandChild, group]);
    expect(expanded?.edges.map((e) => e.id)).toEqual([internalEdge]);
  });

  test('materializeCanvasFragment detaches missing external parentId under detach policy while keeping internal and existing parents', () => {
    const kernel = createCanvasKernel();
    const missingParent = nodeId('missing-parent');
    const existingParent = nodeId('existing-parent');
    const childA = nodeId('child-a');
    const childB = nodeId('child-b');
    const grandChildA = nodeId('grandchild-a');

    kernel.transact((tx) => {
      tx.nodes.add({ id: missingParent, type: 'group', position: { x: 0, y: 0 }, data: null });
      tx.nodes.add({ id: existingParent, type: 'group', position: { x: 200, y: 0 }, data: null });
      tx.nodes.add({ id: childA, type: 'task', parentId: missingParent, position: { x: 10, y: 10 }, data: null });
      tx.nodes.add({ id: grandChildA, type: 'task', parentId: childA, position: { x: 20, y: 20 }, data: null });
      tx.nodes.add({ id: childB, type: 'task', parentId: existingParent, position: { x: 210, y: 10 }, data: null });
    });

    const fragment = captureCanvasFragment(kernel.read(), {
      nodeIds: [childA, grandChildA, childB],
      edgeIds: [],
    })!;

    const childACopy = nodeId('child-a-copy');
    const childBCopy = nodeId('child-b-copy');
    const grandChildACopy = nodeId('grandchild-a-copy');

    const mapping = {
      nodes: [
        { sourceId: childA, materializedId: childACopy },
        { sourceId: childB, materializedId: childBCopy },
        { sourceId: grandChildA, materializedId: grandChildACopy },
      ],
      edges: [],
    };

    const rejectedDefault = materializeCanvasFragment(fragment, mapping, { x: 10, y: 10 });
    expect(rejectedDefault.nodes.find((n) => n.id === childACopy)?.parentId).toBe(missingParent);
    expect(rejectedDefault.nodes.find((n) => n.id === grandChildACopy)?.parentId).toBe(childACopy);

    const detached = materializeCanvasFragment(
      fragment,
      mapping,
      { x: 10, y: 10 },
      {
        missingParentPolicy: 'detach',
        existingParentIds: new Set([existingParent]),
      },
    );
    expect(detached.nodes.find((n) => n.id === childACopy)?.parentId).toBeUndefined();
    expect(detached.nodes.find((n) => n.id === grandChildACopy)?.parentId).toBe(childACopy);
    expect(detached.nodes.find((n) => n.id === childBCopy)?.parentId).toBe(existingParent);
  });

  test('materializeCanvasFragment applies transformNodeData and transformEdgeData with full ID maps', () => {
    const kernel = createCanvasKernel();
    const a = nodeId('a');
    const b = nodeId('b');
    const e = edgeId('e');

    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: { targetRef: b, edgeRef: e } });
      tx.nodes.add({ id: b, type: 'task', position: { x: 100, y: 0 }, data: { ownerRef: a } });
      tx.edges.add({ id: e, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: { sourceCopy: a } });
    });

    const fragment = captureCanvasFragment(kernel.read(), { nodeIds: [a, b], edgeIds: [e] })!;
    const a2 = nodeId('a-copy');
    const b2 = nodeId('b-copy');
    const e2 = edgeId('e-copy');

    const materialized = materializeCanvasFragment(
      fragment,
      {
        nodes: [
          { sourceId: a, materializedId: a2 },
          { sourceId: b, materializedId: b2 },
        ],
        edges: [{ sourceId: e, materializedId: e2 }],
      },
      { x: 20, y: 20 },
      {
        transformNodeData: (node, { nodeIdMap, edgeIdMap }) => {
          const data = node.data as Record<string, string>;
          return Object.fromEntries(
            Object.entries(data).map(([key, value]) => [
              key,
              nodeIdMap.get(value as typeof a) ?? edgeIdMap.get(value as typeof e) ?? value,
            ]),
          );
        },
        transformEdgeData: (edge, { nodeIdMap }) => {
          const data = edge.data as { sourceCopy: typeof a };
          return { sourceCopy: nodeIdMap.get(data.sourceCopy) ?? data.sourceCopy };
        },
      },
    );

    expect(materialized.nodes.find((n) => n.id === a2)?.data).toEqual({ targetRef: b2, edgeRef: e2 });
    expect(materialized.nodes.find((n) => n.id === b2)?.data).toEqual({ ownerRef: a2 });
    expect(materialized.edges.find((item) => item.id === e2)?.data).toEqual({ sourceCopy: a2 });
  });

  test('rejects invalid capture and materialization options and transformer faults explicitly', () => {
    const kernel = createCanvasKernel();
    const a = nodeId('a');
    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: null });
    });
    const view = kernel.read();

    expect(() =>
      captureCanvasFragment(view, { nodeIds: [a], edgeIds: [] }, { includeDescendants: 'yes' as unknown as boolean }),
    ).toThrow(CanvasFragmentError);

    const fragment = captureCanvasFragment(view, { nodeIds: [a], edgeIds: [] })!;
    expect(() =>
      materializeCanvasFragment(
        fragment,
        { nodes: [{ sourceId: a, materializedId: nodeId('a2') }], edges: [] },
        { x: 0, y: 0 },
        { missingParentPolicy: 'drop' as unknown as 'detach' },
      ),
    ).toThrow(CanvasFragmentError);

    expect(() =>
      materializeCanvasFragment(
        fragment,
        { nodes: [{ sourceId: a, materializedId: nodeId('a2') }], edges: [] },
        { x: 0, y: 0 },
        {
          transformNodeData: () => {
            throw new Error('boom');
          },
        },
      ),
    ).toThrow(CanvasFragmentError);
  });
});
