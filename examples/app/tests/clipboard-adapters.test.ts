import { afterEach, expect, test } from 'bun:test';
import { acceptCanvasFragment } from '@nodebraid/core';

import {
  createNavigatorClipboardTransport,
  exampleCanvasFragmentTextCodec,
  nodeBraidExampleClipboardType,
  nodeBraidExampleClipboardVersion,
} from '../src/example-runtime/clipboard-adapters';

const originalNavigator = globalThis.navigator;

afterEach(() => {
  Object.defineProperty(globalThis, 'navigator', {
    value: originalNavigator,
    configurable: true,
    writable: true,
  });
});

function setGlobalNavigator(value: unknown): void {
  Object.defineProperty(globalThis, 'navigator', {
    value,
    configurable: true,
    writable: true,
  });
}

test('createNavigatorClipboardTransport constructs when navigator.clipboard is absent and fails lazily on read/write', async () => {
  setGlobalNavigator({});
  const transport = createNavigatorClipboardTransport();

  await expect(transport.readText(new AbortController().signal)).rejects.toThrow(
    'The Examples Application requires navigator.clipboard text access.',
  );
  await expect(transport.writeText('hello', new AbortController().signal)).rejects.toThrow(
    'The Examples Application requires navigator.clipboard text access.',
  );

  // Aborted signals still report their abort reason before checking clipboard availability.
  const aborted = new AbortController();
  const reason = new Error('cancelled');
  aborted.abort(reason);
  await expect(transport.readText(aborted.signal)).rejects.toBe(reason);
  await expect(transport.writeText('hello', aborted.signal)).rejects.toBe(reason);
});

test('createNavigatorClipboardTransport allows writeText when only writeText is available', async () => {
  const written: string[] = [];
  setGlobalNavigator({
    clipboard: {
      async writeText(text: string) {
        written.push(text);
      },
    },
  });
  const transport = createNavigatorClipboardTransport();

  await transport.writeText('payload', new AbortController().signal);
  expect(written).toEqual(['payload']);
  await expect(transport.readText(new AbortController().signal)).rejects.toThrow(
    'The Examples Application requires navigator.clipboard text access.',
  );
});

test('exampleCanvasFragmentTextCodec.decode rejects SVG/port-incompatible fragments and accepts valid ones', () => {
  const wrap = (fragment: unknown) =>
    JSON.stringify({
      type: nodeBraidExampleClipboardType,
      version: nodeBraidExampleClipboardVersion,
      fragment,
    });

  // Missing node size
  expect(() =>
    exampleCanvasFragmentTextCodec.decode(
      wrap({
        type: 'nodebraid.canvas-fragment',
        nodes: [{ id: 'n1', type: 'step', position: { x: 0, y: 0 }, data: null }],
        edges: [],
        selection: { nodeIds: ['n1'], edgeIds: [] },
      }),
    ),
  ).toThrow('explicit size');

  // Self-loop edge
  expect(() =>
    exampleCanvasFragmentTextCodec.decode(
      wrap({
        type: 'nodebraid.canvas-fragment',
        nodes: [{ id: 'n1', type: 'step', position: { x: 0, y: 0 }, size: { width: 160, height: 88 }, data: null }],
        edges: [
          {
            id: 'e1',
            type: 'sequence',
            source: { nodeId: 'n1', portId: 'output' },
            target: { nodeId: 'n1', portId: 'input' },
            data: null,
          },
        ],
        selection: { nodeIds: ['n1'], edgeIds: [] },
      }),
    ),
  ).toThrow('itself');

  // Edge referencing port on note node
  expect(() =>
    exampleCanvasFragmentTextCodec.decode(
      wrap({
        type: 'nodebraid.canvas-fragment',
        nodes: [
          { id: 'n1', type: 'note', position: { x: 0, y: 0 }, size: { width: 160, height: 88 }, data: null },
          { id: 'n2', type: 'step', position: { x: 240, y: 0 }, size: { width: 160, height: 88 }, data: null },
        ],
        edges: [
          {
            id: 'e1',
            type: 'flow',
            source: { nodeId: 'n1', portId: 'output' },
            target: { nodeId: 'n2', portId: 'input' },
            data: null,
          },
        ],
        selection: { nodeIds: ['n1', 'n2'], edgeIds: [] },
      }),
    ),
  ).toThrow('unsupported source port');

  // Port edge referencing zero-size step node
  expect(() =>
    exampleCanvasFragmentTextCodec.decode(
      wrap({
        type: 'nodebraid.canvas-fragment',
        nodes: [
          { id: 'n1', type: 'step', position: { x: 0, y: 0 }, size: { width: 0, height: 0 }, data: null },
          { id: 'n2', type: 'step', position: { x: 240, y: 0 }, size: { width: 160, height: 88 }, data: null },
        ],
        edges: [
          {
            id: 'e1',
            type: 'flow',
            source: { nodeId: 'n1', portId: 'output' },
            target: { nodeId: 'n2', portId: 'input' },
            data: null,
          },
        ],
        selection: { nodeIds: ['n1', 'n2'], edgeIds: [] },
      }),
    ),
  ).toThrow('positive finite size');

  // Standalone zero-size step and note nodes without edges are also incompatible with @nodebraid/renderer-svg
  for (const node of [
    { id: 'zero-step', type: 'step', position: { x: 0, y: 0 }, size: { width: 0, height: 88 }, data: null },
    { id: 'zero-note', type: 'note', position: { x: 0, y: 0 }, size: { width: 160, height: 0 }, data: null },
  ]) {
    expect(() =>
      exampleCanvasFragmentTextCodec.decode(
        wrap({
          type: 'nodebraid.canvas-fragment',
          nodes: [node],
          edges: [],
          selection: { nodeIds: [node.id], edgeIds: [] },
        }),
      ),
    ).toThrow('positive finite size');
  }

  // Bezier ('flow') edges whose control points overflow float64 are rejected before commit
  for (const [sourceX, targetX] of [
    [1.2e308, 0],
    [0, -1.2e308],
    [1.5e308, -0.2e308],
  ] as const) {
    expect(() =>
      exampleCanvasFragmentTextCodec.decode(
        wrap({
          type: 'nodebraid.canvas-fragment',
          nodes: [
            { id: 'n1', type: 'step', position: { x: sourceX, y: 0 }, size: { width: 160, height: 88 }, data: null },
            { id: 'n2', type: 'step', position: { x: targetX, y: 0 }, size: { width: 160, height: 88 }, data: null },
          ],
          edges: [
            {
              id: 'e-overflow',
              type: 'flow',
              source: { nodeId: 'n1', portId: 'output' },
              target: { nodeId: 'n2', portId: 'input' },
              data: null,
            },
          ],
          selection: { nodeIds: ['n1', 'n2'], edgeIds: [] },
        }),
      ),
    ).toThrow('endpoint geometry must remain finite');
  }

  // Valid fragment (step with ports + note without portId)
  const valid = acceptCanvasFragment(
    exampleCanvasFragmentTextCodec.decode(
      wrap({
        type: 'nodebraid.canvas-fragment',
        nodes: [
          {
            id: 'n1',
            type: 'step',
            position: { x: 0, y: 0 },
            size: { width: 160, height: 88 },
            data: { label: 'Start', tags: ['v1'] },
          },
          { id: 'n2', type: 'note', position: { x: 240, y: 0 }, size: { width: 160, height: 88 }, data: null },
        ],
        edges: [
          {
            id: 'e1',
            type: 'flow',
            source: { nodeId: 'n1', portId: 'output' },
            target: { nodeId: 'n2' },
            data: { label: 'Note', tags: [] },
          },
        ],
        selection: { nodeIds: ['n1', 'n2'], edgeIds: [] },
      }),
    ),
  );
  expect(valid.nodes).toHaveLength(2);
  expect(valid.edges).toHaveLength(1);
});
