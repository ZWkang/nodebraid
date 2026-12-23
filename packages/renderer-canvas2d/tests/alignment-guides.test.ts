import { expect, test } from 'bun:test';

import { createCanvasKernel, nodeId } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';

import { acceptInteractionProjection } from '../src/interaction-projection';

test('Canvas 2D acceptInteractionProjection validates and normalizes node-drag alignment guides', () => {
  const kernel = createCanvasKernel();
  const a = nodeId('a');
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 10, y: 20 }, size: { width: 80, height: 40 }, data: null });
  });
  const doc = kernel.read().snapshot;
  const ports: PortSnapshot = { documentRevision: doc.revision, generation: 0, nodes: [] };
  const session = { selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } };
  const baseNodes = [{ nodeId: a, basePosition: { x: 10, y: 20 }, position: { x: 30, y: 40 } }];

  const accepted = acceptInteractionProjection(
    {
      type: 'node-drag',
      nodes: baseNodes,
      guides: [{ orientation: 'vertical', position: -0, start: 10, end: 90 }],
    },
    doc,
    ports,
    session,
  );
  expect(accepted).toEqual({
    type: 'node-drag',
    nodes: baseNodes,
    guides: [{ orientation: 'vertical', position: 0, start: 10, end: 90 }],
  });
  expect(accepted.type === 'node-drag' && Object.is(accepted.guides?.[0]?.position, 0)).toBe(true);

  const emptyNormalized = acceptInteractionProjection(
    { type: 'node-drag', nodes: baseNodes, guides: [] },
    doc,
    ports,
    session,
  );
  expect(emptyNormalized.type === 'node-drag' && 'guides' in emptyNormalized).toBe(false);

  const sparse = new Array(1);
  for (const badGuides of [
    null,
    'vertical',
    sparse,
    [null],
    [{ orientation: 'diagonal', position: 0, start: 0, end: 10 }],
    [{ orientation: 'vertical', position: Number.NaN, start: 0, end: 10 }],
    [{ orientation: 'horizontal', position: 10, start: 50, end: 20 }],
  ]) {
    expect(() =>
      acceptInteractionProjection({ type: 'node-drag', nodes: baseNodes, guides: badGuides }, doc, ports, session),
    ).toThrow(RendererError);
  }
});
