import { expect, test } from 'bun:test';

import { createCanvasKernel, nodeId } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';

import { acceptInteractionProjection, isInteractionCompatibleWithDocument } from '../src/interaction-projection';

test('Canvas 2D acceptInteractionProjection validates node-resize and detects stale baselines', () => {
  const kernel = createCanvasKernel();
  const a = nodeId('a');
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 10, y: 20 }, size: { width: 80, height: 40 }, data: null });
  });
  const doc = kernel.read().snapshot;
  const ports: PortSnapshot = { documentRevision: doc.revision, generation: 0, nodes: [] };
  const session = { selection: { nodeIds: [a], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } };

  const accepted = acceptInteractionProjection(
    {
      type: 'node-resize',
      nodeId: a,
      basePosition: { x: 10, y: 20 },
      baseSize: { width: 80, height: 40 },
      position: { x: 0, y: 10 },
      size: { width: 100, height: 50 },
    },
    doc,
    ports,
    session,
  );
  expect(accepted).toEqual({
    type: 'node-resize',
    nodeId: a,
    basePosition: { x: 10, y: 20 },
    baseSize: { width: 80, height: 40 },
    position: { x: 0, y: 10 },
    size: { width: 100, height: 50 },
  });
  expect(isInteractionCompatibleWithDocument(accepted, doc, ports)).toBe(true);

  // Stale baseline throws INTERACTION_OUT_OF_SYNC.
  expect(() =>
    acceptInteractionProjection(
      {
        type: 'node-resize',
        nodeId: a,
        basePosition: { x: 10, y: 20 },
        baseSize: { width: 99, height: 40 },
        position: { x: 0, y: 10 },
        size: { width: 100, height: 50 },
      },
      doc,
      ports,
      session,
    ),
  ).toThrow(RendererError);

  // Invalid geometry throws INVALID_INTERACTION_PROJECTION.
  for (const bad of [
    {
      type: 'node-resize',
      nodeId: '',
      basePosition: { x: 10, y: 20 },
      baseSize: { width: 80, height: 40 },
      position: { x: 0, y: 10 },
      size: { width: 100, height: 50 },
    },
    {
      type: 'node-resize',
      nodeId: a,
      basePosition: { x: 10, y: 20 },
      baseSize: { width: 80, height: 40 },
      position: { x: 0, y: 10 },
      size: { width: -1, height: 50 },
    },
    {
      type: 'node-resize',
      nodeId: a,
      basePosition: { x: 10, y: 20 },
      baseSize: { width: 80, height: 40 },
      position: { x: Number.MAX_VALUE, y: 10 },
      size: { width: Number.MAX_VALUE, height: 50 },
    },
  ]) {
    expect(() => acceptInteractionProjection(bad, doc, ports, session)).toThrow(RendererError);
  }
});
