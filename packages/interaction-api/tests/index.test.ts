import { expect, test } from 'bun:test';

import { edgeId, nodeId } from '@nodebraid/kernel';

import { createWorldRect as createSessionWorldRect } from '@nodebraid/session-api';

import {
  createWorldRect,
  type EdgeWaypointDragInteractionProjection,
  type InteractionProjection,
  type NodeResizeInteractionProjection,
  type TransientPathOverlayProjection,
  type WorldRect,
} from '../src';

test('describes backend-neutral Interaction Projection values', () => {
  const projection: InteractionProjection = {
    type: 'node-drag',
    nodes: [
      {
        nodeId: nodeId('node'),
        basePosition: { x: 10, y: 20 },
        position: { x: 30, y: 40 },
      },
    ],
  };

  expect(projection).toEqual({
    type: 'node-drag',
    nodes: [
      {
        nodeId: nodeId('node'),
        basePosition: { x: 10, y: 20 },
        position: { x: 30, y: 40 },
      },
    ],
  });
  const connection: InteractionProjection = {
    type: 'connection-preview',
    source: { nodeId: nodeId('source'), role: 'source' },
    pointerWorldPoint: { x: 80, y: 40 },
    target: { type: 'valid', anchor: { nodeId: nodeId('target'), role: 'target' } },
  };
  expect(connection.target.type).toBe('valid');

  const reconnection: InteractionProjection = {
    type: 'edge-reconnection',
    edgeId: edgeId('existing-edge'),
    endpoint: 'source',
    fixedAnchor: { nodeId: nodeId('target'), portId: 'in', role: 'target' },
    pointerWorldPoint: { x: 20, y: 40 },
    target: { type: 'valid', anchor: { nodeId: nodeId('next-source'), portId: 'out', role: 'source' } },
  };
  expect(reconnection.endpoint).toBe('source');
  expect(reconnection.target.type).toBe('valid');

  const rect: WorldRect = { x: 10, y: 20, width: 30, height: 40 };
  const boxSelection: InteractionProjection = { type: 'box-selection', rect };
  expect(boxSelection).toEqual({
    type: 'box-selection',
    rect: { x: 10, y: 20, width: 30, height: 40 },
  });

  const transientOverlay: TransientPathOverlayProjection = {
    type: 'transient-overlay',
    paths: [
      {
        kind: 'lasso',
        closed: true,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
        ],
      },
      {
        kind: 'guide',
        points: [
          { x: 10, y: 10 },
          { x: 50, y: 50 },
        ],
      },
    ],
  };
  const projectionUnion: InteractionProjection = transientOverlay;
  expect(projectionUnion).toEqual(transientOverlay);

  const nodeResize: NodeResizeInteractionProjection = {
    type: 'node-resize',
    nodeId: nodeId('node'),
    basePosition: { x: 10, y: 20 },
    baseSize: { width: 100, height: 60 },
    position: { x: 0, y: 10 },
    size: { width: 110, height: 70 },
  };
  const resizeUnion: InteractionProjection = nodeResize;
  expect(resizeUnion).toEqual(nodeResize);

  const waypointDrag: EdgeWaypointDragInteractionProjection = {
    type: 'edge-waypoint-drag',
    edgeId: edgeId('existing-edge'),
    baseWaypoints: [{ x: 40, y: 50 }],
    waypoints: [{ x: 60, y: 70 }],
  };
  const waypointUnion: InteractionProjection = waypointDrag;
  expect(waypointUnion).toEqual(waypointDrag);
});

test('creates immutable direction-independent World Rect values including zero area', () => {
  const reverse = createWorldRect({ x: 90, y: 70 }, { x: 20, y: 10 });
  const horizontal = createWorldRect({ x: 20, y: 40 }, { x: 80, y: 40 });

  expect(reverse).toEqual({ x: 20, y: 10, width: 70, height: 60 });
  expect(horizontal).toEqual({ x: 20, y: 40, width: 60, height: 0 });
  expect(Object.isFrozen(reverse)).toBeTrue();
  expect(Object.isFrozen(horizontal)).toBeTrue();
  expect(createWorldRect).toBe(createSessionWorldRect);
});
