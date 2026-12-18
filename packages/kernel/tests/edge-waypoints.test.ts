import { describe, expect, it } from 'bun:test';

import { createCanvasKernel, edgeId, KernelError, nodeId, type Point } from '../src';

describe('CanvasEdge waypoints', () => {
  it('freezes waypoints, normalizes empty arrays to omitted, and treats waypoint changes as net changes', () => {
    const kernel = createCanvasKernel();
    const wp1 = { x: 40, y: -20 };
    const wp2 = { x: 120, y: 80 };
    const inputWaypoints = [wp1, wp2];

    const first = kernel.transact(({ nodes, edges }) => {
      nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null });
      nodes.add({ id: nodeId('n2'), type: 'task', position: { x: 200, y: 0 }, data: null });
      edges.add({
        id: edgeId('e1'),
        type: 'flow',
        source: { nodeId: nodeId('n1') },
        target: { nodeId: nodeId('n2') },
        waypoints: inputWaypoints,
        data: null,
      });
      edges.add({
        id: edgeId('e-empty'),
        type: 'flow',
        source: { nodeId: nodeId('n1') },
        target: { nodeId: nodeId('n2') },
        waypoints: [],
        data: null,
      });
    });

    expect(first).not.toBeNull();
    // Mutating caller input does not affect committed snapshot.
    wp1.x = 999;
    inputWaypoints.push({ x: 1, y: 2 });

    const edge = kernel.read().query.getEdge(edgeId('e1'))!;
    expect(edge.waypoints).toEqual([
      { x: 40, y: -20 },
      { x: 120, y: 80 },
    ]);
    expect(Object.isFrozen(edge.waypoints)).toBeTrue();
    expect(Object.isFrozen(edge.waypoints![0])).toBeTrue();

    const emptyEdge = kernel.read().query.getEdge(edgeId('e-empty'))!;
    expect(emptyEdge.waypoints).toBeUndefined();
    expect('waypoints' in emptyEdge).toBeFalse();

    // Replacing with identical waypoints is net-zero.
    const noOp = kernel.transact(({ edges }) => {
      edges.replace(edgeId('e1'), {
        ...edge,
        waypoints: [
          { x: 40, y: -20 },
          { x: 120, y: 80 },
        ],
      });
    });
    expect(noOp).toBeNull();

    // Replacing empty edge with waypoints: [] is also net-zero.
    const noOpEmpty = kernel.transact(({ edges }) => {
      edges.replace(edgeId('e-empty'), { ...emptyEdge, waypoints: [] });
    });
    expect(noOpEmpty).toBeNull();

    // Modifying a waypoint produces a commit and replays cleanly via applyChangeSet.
    const moved = kernel.transact(({ edges }) => {
      edges.replace(edgeId('e1'), {
        ...edge,
        waypoints: [
          { x: 50, y: -10 },
          { x: 120, y: 80 },
        ],
      });
    });
    expect(moved).not.toBeNull();
    expect(kernel.read().query.getEdge(edgeId('e1'))!.waypoints).toEqual([
      { x: 50, y: -10 },
      { x: 120, y: 80 },
    ]);

    kernel.transact((tx) => tx.applyChangeSet(moved!.changeSet, 'reverse'));
    expect(kernel.read().query.getEdge(edgeId('e1'))!.waypoints).toEqual([
      { x: 40, y: -20 },
      { x: 120, y: 80 },
    ]);

    kernel.transact((tx) => tx.applyChangeSet(moved!.changeSet, 'forward'));
    expect(kernel.read().query.getEdge(edgeId('e1'))!.waypoints).toEqual([
      { x: 50, y: -10 },
      { x: 120, y: 80 },
    ]);
  });

  it('rejects non-finite waypoints with INVALID_WAYPOINT GraphIssue', () => {
    const kernel = createCanvasKernel();
    kernel.transact(({ nodes }) => {
      nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null });
    });

    try {
      kernel.transact(({ edges }) => {
        edges.add({
          id: edgeId('e1'),
          type: 'flow',
          source: { nodeId: nodeId('n1') },
          target: { nodeId: nodeId('n1') },
          waypoints: [
            { x: 10, y: Number.NaN },
            { x: Number.POSITIVE_INFINITY, y: 20 },
          ],
          data: null,
        });
      });
      throw new Error('Expected INVALID_GRAPH');
    } catch (error) {
      expect(error).toBeInstanceOf(KernelError);
      const kernelError = error as KernelError;
      expect(kernelError.code).toBe('INVALID_GRAPH');
      expect(kernelError.details.issues).toEqual([
        { code: 'INVALID_WAYPOINT', edgeId: 'e1', index: 0, coordinate: 'y', receivedNumber: 'nan' },
        { code: 'INVALID_WAYPOINT', edgeId: 'e1', index: 1, coordinate: 'x', receivedNumber: 'positive-infinity' },
      ]);
    }
  });

  it('reads edge.waypoints once before edge.data and ignores custom array iterators', () => {
    const kernel = createCanvasKernel();
    const order: string[] = [];
    let waypointReads = 0;

    const points = [{ x: 12, y: 34 }] as Point[];
    Object.defineProperty(points, Symbol.iterator, {
      value() {
        throw new Error('Iterator must not be invoked.');
      },
    });

    kernel.transact(({ nodes, edges }) => {
      nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null });
      const edge = {
        id: edgeId('e1'),
        type: 'flow',
        source: { nodeId: nodeId('n1') },
        target: { nodeId: nodeId('n1') },
        get waypoints() {
          waypointReads += 1;
          order.push('waypoints');
          return points;
        },
        get data() {
          order.push('data');
          return 'payload';
        },
      };
      edges.add(edge);
    });

    expect(waypointReads).toBe(1);
    expect(order).toEqual(['waypoints', 'data']);
    expect(kernel.read().query.getEdge(edgeId('e1'))!.waypoints).toEqual([{ x: 12, y: 34 }]);
  });

  it('rejects numeric non-array waypoints and non-record entries instead of fabricating points', () => {
    const kernel = createCanvasKernel();
    kernel.transact(({ nodes }) => {
      nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null });
      nodes.add({ id: nodeId('n2'), type: 'task', position: { x: 100, y: 0 }, data: null });
    });

    for (const invalidWaypoints of [42, [99], [null], ['bad']] as unknown[]) {
      try {
        kernel.transact(({ edges }) => {
          edges.add({
            id: edgeId('e-bad'),
            type: 'flow',
            source: { nodeId: nodeId('n1') },
            target: { nodeId: nodeId('n2') },
            waypoints: invalidWaypoints as readonly Point[],
            data: null,
          });
        });
        throw new Error('Expected INVALID_GRAPH');
      } catch (error) {
        expect(error).toBeInstanceOf(KernelError);
        const kernelError = error as KernelError;
        expect(kernelError.code).toBe('INVALID_GRAPH');
        const issues = kernelError.details.issues as readonly { code: string }[];
        expect(issues.length).toBeGreaterThanOrEqual(2);
        expect(issues.every((issue) => issue.code === 'INVALID_WAYPOINT')).toBeTrue();
      }
    }

    expect(kernel.read().query.getEdge(edgeId('e-bad'))).toBeUndefined();
  });

  it('normalizes exotic proxy array lengths (-1, NaN, 0.5) to omitted waypoints', () => {
    const kernel = createCanvasKernel();
    kernel.transact(({ nodes, edges }) => {
      nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null });
      nodes.add({ id: nodeId('n2'), type: 'task', position: { x: 100, y: 0 }, data: null });
      const lengths = [-1, Number.NaN, 0.5];
      lengths.forEach((exoticLength, index) => {
        const proxyWaypoints = new Proxy([] as Point[], {
          get(target, prop, receiver) {
            if (prop === 'length') return exoticLength;
            return Reflect.get(target, prop, receiver);
          },
        });
        edges.add({
          id: edgeId(`e-proxy-${index}`),
          type: 'flow',
          source: { nodeId: nodeId('n1') },
          target: { nodeId: nodeId('n2') },
          waypoints: proxyWaypoints,
          data: null,
        });
      });
    });

    for (let index = 0; index < 3; index += 1) {
      const edge = kernel.read().query.getEdge(edgeId(`e-proxy-${index}`))!;
      expect(edge.waypoints).toBeUndefined();
      expect('waypoints' in edge).toBeFalse();
    }
  });
});
