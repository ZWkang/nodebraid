import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';

import { nodeId } from '@nodebraid/kernel';
import type { HistoryService } from '@nodebraid/plugin-history';
import type { RendererService } from '@nodebraid/plugin-renderer';

import { useHistorySnapshot, useOverlayGeometry, useRendererProjection } from '../src';

const history: HistoryService = {
  getSnapshot: () => Object.freeze({ canUndo: false, canRedo: false }),
  subscribe: () => () => {},
};

const projectionSnapshot = Object.freeze({
  viewport: Object.freeze({ x: 0, y: 0, zoom: 1 }),
  targetSize: Object.freeze({ width: 800, height: 600 }),
  visibleWorldRect: Object.freeze({ x: 0, y: 0, width: 800, height: 600 }),
  documentRevision: 0,
  interactive: false,
});

const renderer: RendererService = {
  bindInteractionProjection: () => ({ update() {}, dispose() {} }),
  getProjectionSnapshot: () => projectionSnapshot,
  subscribeProjection: () => () => {},
  resolveOverlayGeometry: () => null,
  subscribeInput: () => () => {},
  hitTest: () => null,
  capturePointer() {},
  releasePointer() {},
  focus() {},
};

function SnapshotConsumer() {
  const snapshot = useHistorySnapshot(history);
  return <span>{String(snapshot.canUndo)}</span>;
}

function ProjectionConsumer() {
  const snapshot = useRendererProjection(renderer);
  return <span>{snapshot.documentRevision}</span>;
}

function OverlayConsumer({ active }: Readonly<{ active: boolean }>) {
  const geometry = useOverlayGeometry(renderer, active ? { type: 'node', nodeId: nodeId('n1') } : null);
  return <span>{String(geometry?.visible ?? false)}</span>;
}

test('fails explicitly when a Snapshot Hook is server-rendered without a hydration contract', () => {
  expect(() => renderToString(<SnapshotConsumer />)).toThrow();
  expect(() => renderToString(<ProjectionConsumer />)).toThrow();
  expect(() => renderToString(<OverlayConsumer active />)).toThrow();
  expect(() => renderToString(<OverlayConsumer active={false} />)).toThrow();
});
