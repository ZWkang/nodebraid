import { describe, expect, test } from 'bun:test';

import { canvasEdgesEqual, canvasNodesEqual, edgeId, nodeId, type CanvasEdge, type CanvasNode } from '../src';

describe('@nodebraid/kernel entity equality', () => {
  test('compares CanvasNode values by exact Kernel fields and Object.is(data)', () => {
    const sharedData = { label: 'task' };
    const base: CanvasNode = {
      id: nodeId('n1'),
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 100, height: 40 },
      parentId: nodeId('group'),
      data: sharedData,
    };

    expect(canvasNodesEqual(null, null)).toBeTrue();
    expect(canvasNodesEqual(base, null)).toBeFalse();
    expect(canvasNodesEqual(null, base)).toBeFalse();
    expect(canvasNodesEqual(base, base)).toBeTrue();
    expect(
      canvasNodesEqual(base, {
        ...base,
        position: { x: 10, y: 20 },
        size: { width: 100, height: 40 },
      }),
    ).toBeTrue();

    expect(canvasNodesEqual(base, { ...base, id: nodeId('n2') })).toBeFalse();
    expect(canvasNodesEqual(base, { ...base, type: 'other' })).toBeFalse();
    expect(canvasNodesEqual(base, { ...base, position: { x: 11, y: 20 } })).toBeFalse();
    expect(canvasNodesEqual(base, { ...base, position: { x: 10, y: 21 } })).toBeFalse();
    expect(canvasNodesEqual(base, { ...base, size: { width: 101, height: 40 } })).toBeFalse();
    expect(canvasNodesEqual(base, { ...base, size: undefined })).toBeFalse();
    expect(canvasNodesEqual({ ...base, size: undefined }, { ...base, size: undefined })).toBeTrue();
    expect(canvasNodesEqual(base, { ...base, parentId: undefined })).toBeFalse();
    expect(canvasNodesEqual(base, { ...base, data: { label: 'task' } })).toBeFalse();
    expect(canvasNodesEqual({ ...base, data: Number.NaN }, { ...base, data: Number.NaN })).toBeTrue();
    expect(canvasNodesEqual({ ...base, data: 0 }, { ...base, data: -0 })).toBeFalse();
  });

  test('compares CanvasEdge values by exact Kernel fields and Object.is(data)', () => {
    const sharedData = { weight: 1 };
    const base: CanvasEdge = {
      id: edgeId('e1'),
      type: 'flow',
      source: { nodeId: nodeId('a'), portId: 'out' },
      target: { nodeId: nodeId('b'), portId: 'in' },
      data: sharedData,
    };

    expect(canvasEdgesEqual(null, null)).toBeTrue();
    expect(canvasEdgesEqual(base, null)).toBeFalse();
    expect(canvasEdgesEqual(null, base)).toBeFalse();
    expect(canvasEdgesEqual(base, base)).toBeTrue();
    expect(
      canvasEdgesEqual(base, {
        ...base,
        source: { nodeId: nodeId('a'), portId: 'out' },
        target: { nodeId: nodeId('b'), portId: 'in' },
      }),
    ).toBeTrue();

    expect(canvasEdgesEqual(base, { ...base, id: edgeId('e2') })).toBeFalse();
    expect(canvasEdgesEqual(base, { ...base, type: 'other' })).toBeFalse();
    expect(canvasEdgesEqual(base, { ...base, source: { nodeId: nodeId('c'), portId: 'out' } })).toBeFalse();
    expect(canvasEdgesEqual(base, { ...base, source: { nodeId: nodeId('a') } })).toBeFalse();
    expect(canvasEdgesEqual(base, { ...base, target: { nodeId: nodeId('c'), portId: 'in' } })).toBeFalse();
    expect(canvasEdgesEqual(base, { ...base, target: { nodeId: nodeId('b') } })).toBeFalse();
    expect(canvasEdgesEqual(base, { ...base, data: { weight: 1 } })).toBeFalse();
    expect(canvasEdgesEqual({ ...base, data: Number.NaN }, { ...base, data: Number.NaN })).toBeTrue();
    expect(canvasEdgesEqual({ ...base, data: 0 }, { ...base, data: -0 })).toBeFalse();
  });

  test('reads each input property at most once', () => {
    let nodePositionReads = 0;
    let nodeSizeReads = 0;
    const leftNode: CanvasNode = {
      id: nodeId('n1'),
      type: 'task',
      get position() {
        nodePositionReads += 1;
        return { x: 1, y: 2 };
      },
      get size() {
        nodeSizeReads += 1;
        return { width: 10, height: 20 };
      },
      data: null,
    };
    const rightNode: CanvasNode = {
      id: nodeId('n1'),
      type: 'task',
      position: { x: 1, y: 2 },
      size: { width: 10, height: 20 },
      data: null,
    };
    expect(canvasNodesEqual(leftNode, rightNode)).toBeTrue();
    expect(nodePositionReads).toBe(1);
    expect(nodeSizeReads).toBe(1);

    let edgeSourceReads = 0;
    let edgeTargetReads = 0;
    const leftEdge: CanvasEdge = {
      id: edgeId('e1'),
      type: 'flow',
      get source() {
        edgeSourceReads += 1;
        return { nodeId: nodeId('a'), portId: 'out' };
      },
      get target() {
        edgeTargetReads += 1;
        return { nodeId: nodeId('b'), portId: 'in' };
      },
      data: null,
    };
    const rightEdge: CanvasEdge = {
      id: edgeId('e1'),
      type: 'flow',
      source: { nodeId: nodeId('a'), portId: 'out' },
      target: { nodeId: nodeId('b'), portId: 'in' },
      data: null,
    };
    expect(canvasEdgesEqual(leftEdge, rightEdge)).toBeTrue();
    expect(edgeSourceReads).toBe(1);
    expect(edgeTargetReads).toBe(1);
  });
});
