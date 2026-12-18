import { describe, expect, test } from 'bun:test';

import { nodeId, type CanvasNode, type GraphChange, type NodeId } from '@nodebraid/kernel';

import {
  FLAT_NODE_HIERARCHY,
  commitChangesHierarchy,
  compareNodePaintOrder,
  compareNodeRenderOrder,
  computeNodeHierarchy,
  getNodeDepth,
  isContainerNode,
} from '../src/node-hierarchy';

function makeNode(id: string, parentId?: string): CanvasNode {
  return {
    id: nodeId(id),
    type: 'task',
    position: { x: 0, y: 0 },
    size: { width: 80, height: 40 },
    ...(parentId === undefined ? {} : { parentId: nodeId(parentId) }),
    data: null,
  };
}

describe('node-hierarchy', () => {
  test('returns the shared flat hierarchy singleton when no node has a parentId', () => {
    const nodes = [makeNode('a'), makeNode('b'), makeNode('z')];
    const byId = new Map<NodeId, CanvasNode>(nodes.map((node) => [node.id, node]));
    const hierarchy = computeNodeHierarchy(nodes, byId);
    expect(hierarchy).toBe(FLAT_NODE_HIERARCHY);
    expect(hierarchy.hasNesting).toBeFalse();
    expect(getNodeDepth(hierarchy, nodeId('a'))).toBe(0);
    expect(isContainerNode(hierarchy, nodeId('a'))).toBeFalse();
  });

  test('computes ancestry depths, container flags, and render/paint ordering across multi-level trees', () => {
    const nodes = [
      makeNode('child-a', 'group-z'),
      makeNode('deep-a', 'sub-m'),
      makeNode('group-z'),
      makeNode('root-b'),
      makeNode('sub-m', 'group-z'),
    ];
    const byId = new Map<NodeId, CanvasNode>(nodes.map((node) => [node.id, node]));
    const hierarchy = computeNodeHierarchy(nodes, byId);

    expect(hierarchy.hasNesting).toBeTrue();
    expect(getNodeDepth(hierarchy, nodeId('group-z'))).toBe(0);
    expect(getNodeDepth(hierarchy, nodeId('root-b'))).toBe(0);
    expect(getNodeDepth(hierarchy, nodeId('child-a'))).toBe(1);
    expect(getNodeDepth(hierarchy, nodeId('sub-m'))).toBe(1);
    expect(getNodeDepth(hierarchy, nodeId('deep-a'))).toBe(2);

    expect(isContainerNode(hierarchy, nodeId('group-z'))).toBeTrue();
    expect(isContainerNode(hierarchy, nodeId('sub-m'))).toBeTrue();
    expect(isContainerNode(hierarchy, nodeId('root-b'))).toBeFalse();
    expect(isContainerNode(hierarchy, nodeId('child-a'))).toBeFalse();
    expect(isContainerNode(hierarchy, nodeId('deep-a'))).toBeFalse();

    const byRender = nodes.map((node) => node.id).sort((left, right) => compareNodeRenderOrder(left, right, hierarchy));
    expect(byRender).toEqual([
      nodeId('group-z'),
      nodeId('root-b'),
      nodeId('child-a'),
      nodeId('sub-m'),
      nodeId('deep-a'),
    ]);

    const byPaint = nodes.map((node) => node.id).sort((left, right) => compareNodePaintOrder(left, right, hierarchy));
    expect(byPaint).toEqual([
      nodeId('group-z'),
      nodeId('sub-m'),
      nodeId('root-b'),
      nodeId('child-a'),
      nodeId('deep-a'),
    ]);
  });

  test('handles deep parent chains iteratively without overflowing the call stack', () => {
    const depth = 5000;
    const nodes: CanvasNode[] = [];
    for (let index = 0; index < depth; index += 1) {
      nodes.push(
        makeNode(
          `n-${String(index).padStart(4, '0')}`,
          index === 0 ? undefined : `n-${String(index - 1).padStart(4, '0')}`,
        ),
      );
    }
    const byId = new Map<NodeId, CanvasNode>(nodes.map((node) => [node.id, node]));
    const hierarchy = computeNodeHierarchy(nodes, byId);
    expect(hierarchy.hasNesting).toBeTrue();
    expect(getNodeDepth(hierarchy, nodeId('n-0000'))).toBe(0);
    expect(getNodeDepth(hierarchy, nodeId(`n-${String(depth - 1).padStart(4, '0')}`))).toBe(depth - 1);
    expect(isContainerNode(hierarchy, nodeId('n-0000'))).toBeTrue();
    expect(isContainerNode(hierarchy, nodeId(`n-${String(depth - 1).padStart(4, '0')}`))).toBeFalse();
  });

  test('commitChangesHierarchy detects only additions, removals, or updates affecting parentId', () => {
    const rootBefore = makeNode('root');
    const rootMoved = { ...rootBefore, position: { x: 20, y: 30 } };
    const child = makeNode('child', 'root');
    const childMoved = { ...child, position: { x: 10, y: 15 } };
    const childDetached = makeNode('child');

    const nonHierarchyChanges: readonly GraphChange[] = [
      { entity: 'node', id: rootBefore.id, before: rootBefore, after: rootMoved },
      { entity: 'node', id: child.id, before: child, after: childMoved },
      { entity: 'node', id: nodeId('fresh-root'), before: null, after: makeNode('fresh-root') },
      { entity: 'node', id: nodeId('old-root'), before: makeNode('old-root'), after: null },
    ];
    expect(commitChangesHierarchy(nonHierarchyChanges)).toBeFalse();

    expect(commitChangesHierarchy([{ entity: 'node', id: child.id, before: null, after: child }])).toBeTrue();
    expect(commitChangesHierarchy([{ entity: 'node', id: child.id, before: child, after: null }])).toBeTrue();
    expect(commitChangesHierarchy([{ entity: 'node', id: child.id, before: child, after: childDetached }])).toBeTrue();
  });
});
