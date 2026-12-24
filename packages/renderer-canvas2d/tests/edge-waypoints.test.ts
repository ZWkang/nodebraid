import { expect, test } from 'bun:test';

import type { EdgeWaypointDragInteractionProjection } from '@nodebraid/interaction-api';
import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import type { SessionSnapshot } from '@nodebraid/session-api';

import { acceptInteractionProjection, isInteractionCompatibleWithDocument } from '../src/interaction-projection';

test('Canvas 2D acceptInteractionProjection validates edge-waypoint-drag and detects stale baselines', () => {
  const kernel = createCanvasKernel();
  const a = nodeId('a');
  const b = nodeId('b');
  const e1 = edgeId('e1');
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'box', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
    tx.nodes.add({ id: b, type: 'box', position: { x: 200, y: 0 }, size: { width: 80, height: 40 }, data: null });
    tx.edges.add({
      id: e1,
      type: 'flow',
      source: { nodeId: a },
      target: { nodeId: b },
      waypoints: [{ x: 120, y: 60 }],
      data: null,
    });
  });

  const snapshot = kernel.read().snapshot;
  const ports: PortSnapshot = { documentRevision: snapshot.revision, generation: 0, nodes: [] };
  const session: SessionSnapshot = {
    selection: { nodeIds: [], edgeIds: [e1] },
    viewport: { x: 0, y: 0, zoom: 1 },
  };

  const valid: EdgeWaypointDragInteractionProjection = {
    type: 'edge-waypoint-drag',
    edgeId: e1,
    baseWaypoints: [{ x: 120, y: 60 }],
    waypoints: [{ x: 140, y: 80 }],
  };
  const accepted = acceptInteractionProjection(valid, snapshot, ports, session);
  expect(accepted).toEqual(valid);
  expect(isInteractionCompatibleWithDocument(accepted, snapshot, ports)).toBeTrue();

  expect(() =>
    acceptInteractionProjection({ ...valid, baseWaypoints: [{ x: 999, y: 60 }] }, snapshot, ports, session),
  ).toThrow(/out of sync/i);

  expect(() =>
    acceptInteractionProjection({ ...valid, waypoints: [{ x: Number.NaN, y: 80 }] }, snapshot, ports, session),
  ).toThrow(/finite/i);

  kernel.transact((tx) => {
    const edge = tx.query.getEdge(e1)!;
    tx.edges.replace(e1, { ...edge, waypoints: [{ x: 130, y: 70 }] });
  });
  const nextSnapshot = kernel.read().snapshot;
  expect(isInteractionCompatibleWithDocument(accepted, nextSnapshot, ports)).toBeFalse();
});
