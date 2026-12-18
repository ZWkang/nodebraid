import { describe, expect, it } from 'bun:test';
import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';

import { acceptCanvasFragment, CanvasFragmentError, captureCanvasFragment, materializeCanvasFragment } from '../src';

describe('@nodebraid/canvas-fragment waypoints', () => {
  it('captures, validates, normalizes, and translates internal edge waypoints by materialization offset', () => {
    const kernel = createCanvasKernel();
    kernel.transact(({ nodes, edges }) => {
      nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 10, y: 20 }, data: 'a' });
      nodes.add({ id: nodeId('n2'), type: 'task', position: { x: 110, y: 20 }, data: 'b' });
      nodes.add({ id: nodeId('n3'), type: 'task', position: { x: 210, y: 20 }, data: 'c' });
      edges.add({
        id: edgeId('e-internal'),
        type: 'flow',
        source: { nodeId: nodeId('n1') },
        target: { nodeId: nodeId('n2') },
        waypoints: [
          { x: 40, y: -10 },
          { x: 80, y: 50 },
        ],
        data: 'in',
      });
      edges.add({
        id: edgeId('e-external'),
        type: 'flow',
        source: { nodeId: nodeId('n2') },
        target: { nodeId: nodeId('n3') },
        waypoints: [{ x: 160, y: 0 }],
        data: 'out',
      });
    });

    const fragment = captureCanvasFragment(kernel.read(), {
      nodeIds: [nodeId('n1'), nodeId('n2')],
      edgeIds: [edgeId('e-internal'), edgeId('e-external')],
    });
    expect(fragment).not.toBeNull();
    expect(fragment!.edges.map((e) => e.id)).toEqual([edgeId('e-internal')]);
    expect(fragment!.edges[0]!.waypoints).toEqual([
      { x: 40, y: -10 },
      { x: 80, y: 50 },
    ]);

    const accepted = acceptCanvasFragment(fragment);
    expect(accepted.edges[0]!.waypoints).toEqual([
      { x: 40, y: -10 },
      { x: 80, y: 50 },
    ]);
    expect(Object.isFrozen(accepted.edges[0]!.waypoints)).toBeTrue();

    const materialized = materializeCanvasFragment(
      accepted,
      {
        nodes: [
          { sourceId: nodeId('n1'), materializedId: nodeId('n1-copy') },
          { sourceId: nodeId('n2'), materializedId: nodeId('n2-copy') },
        ],
        edges: [{ sourceId: edgeId('e-internal'), materializedId: edgeId('e-copy') }],
      },
      { x: 30, y: -15 },
    );

    expect(materialized.edges[0]!.waypoints).toEqual([
      { x: 70, y: -25 },
      { x: 110, y: 35 },
    ]);
    expect(Object.isFrozen(materialized.edges[0]!.waypoints)).toBeTrue();
    expect(Object.isFrozen(materialized.edges[0]!.waypoints![0])).toBeTrue();
  });

  it('normalizes empty waypoints array and rejects non-finite or malformed waypoints', () => {
    const normalized = acceptCanvasFragment({
      type: 'nodebraid.canvas-fragment',
      nodes: [{ id: 'n1', type: 'task', position: { x: 0, y: 0 }, data: null }],
      edges: [
        {
          id: 'e1',
          type: 'flow',
          source: { nodeId: 'n1' },
          target: { nodeId: 'n1' },
          waypoints: [],
          data: null,
        },
      ],
      selection: { nodeIds: ['n1'], edgeIds: [] },
    });
    expect(normalized.edges[0]!.waypoints).toBeUndefined();

    expect(() =>
      acceptCanvasFragment({
        type: 'nodebraid.canvas-fragment',
        nodes: [{ id: 'n1', type: 'task', position: { x: 0, y: 0 }, data: null }],
        edges: [
          {
            id: 'e1',
            type: 'flow',
            source: { nodeId: 'n1' },
            target: { nodeId: 'n1' },
            waypoints: [{ x: Number.NaN, y: 0 }],
            data: null,
          },
        ],
        selection: { nodeIds: ['n1'], edgeIds: [] },
      }),
    ).toThrow(CanvasFragmentError);

    expect(() =>
      acceptCanvasFragment({
        type: 'nodebraid.canvas-fragment',
        nodes: [{ id: 'n1', type: 'task', position: { x: 0, y: 0 }, data: null }],
        edges: [
          {
            id: 'e1',
            type: 'flow',
            source: { nodeId: 'n1' },
            target: { nodeId: 'n1' },
            waypoints: 'bad',
            data: null,
          },
        ],
        selection: { nodeIds: ['n1'], edgeIds: [] },
      }),
    ).toThrow(CanvasFragmentError);
  });
});
