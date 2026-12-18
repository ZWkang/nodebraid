import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';

import { createCanvasKernel, nodeId } from '@nodebraid/kernel';
import type { HistoryService, HistorySnapshot } from '@nodebraid/plugin-history';
import type { KernelService } from '@nodebraid/plugin-kernel';
import type { RendererService } from '@nodebraid/plugin-renderer';
import type { SessionService, SessionSnapshot } from '@nodebraid/plugin-session';

import {
  useHistorySnapshot,
  useKernelView,
  useOverlayGeometry,
  useRendererProjection,
  useRuntimeMount,
  useServiceSnapshot,
  useSessionSnapshot,
  type SubscribableSnapshotService,
} from '../src';

function captureConsoleDuring<Result>(run: () => Result): {
  readonly result: Result;
  readonly errors: readonly unknown[][];
  readonly warnings: readonly unknown[][];
} {
  const errors: unknown[][] = [];
  const warnings: unknown[][] = [];
  const originalError = console.error;
  const originalWarn = console.warn;
  console.error = (...args: unknown[]) => {
    errors.push(args);
  };
  console.warn = (...args: unknown[]) => {
    warnings.push(args);
  };
  try {
    return { result: run(), errors, warnings };
  } finally {
    console.error = originalError;
    console.warn = originalWarn;
  }
}

function createServerServices() {
  const canvasKernel = createCanvasKernel();
  canvasKernel.transact((tx) => {
    tx.nodes.add({
      id: nodeId('n1'),
      type: 'task',
      position: { x: 10, y: 20 },
      data: Object.freeze({ label: 'Start' }),
    });
  });
  const kernel: KernelService = {
    read: () => canvasKernel.read(),
    transact: (callback, metadata) => canvasKernel.transact(callback, metadata),
    observeCommits: () => () => {},
  };
  const sessionSnapshot: SessionSnapshot = Object.freeze({
    selection: Object.freeze({ nodeIds: Object.freeze([nodeId('n1')]), edgeIds: Object.freeze([]) }),
    viewport: Object.freeze({ x: 12, y: 24, zoom: 1.5 }),
  }) as SessionSnapshot;
  const session: SessionService = {
    getSnapshot: () => sessionSnapshot,
    subscribe: () => () => {},
    setSelection() {},
    addToSelection() {},
    removeFromSelection() {},
    toggleSelection() {},
    clearSelection() {},
    setViewport() {},
    async transitionViewport() {
      return true;
    },
  };
  const historySnapshot: HistorySnapshot = Object.freeze({
    canUndo: true,
    canRedo: false,
    undoCount: 1,
    redoCount: 0,
    isDirty: true,
  });
  const history: HistoryService = {
    getSnapshot: () => historySnapshot,
    subscribe: () => () => {},
  };
  const gridSnapSnapshot = Object.freeze({ enabled: true, step: 16 });
  const gridSnap: SubscribableSnapshotService<Readonly<{ enabled: boolean; step: number }>> = {
    getSnapshot: () => gridSnapSnapshot,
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
    registerDecorationLayer: (layerId = 'stub') => ({ layerId, update() {}, dispose() {} }),
    getDecorationSnapshot: () => ({ revision: 0, layers: [] }),
    subscribeDecorations: () => () => {},
    getProjectionSnapshot: () => projectionSnapshot,
    subscribeProjection: () => () => {},
    resolveOverlayGeometry: () => null,
    subscribeInput: () => () => {},
    hitTest: () => null,
    capturePointer() {},
    releasePointer() {},
    focus() {},
    setCursor() {},
  };
  return { kernel, session, history, gridSnap, renderer };
}

test('server-renders full and selector Snapshot Hooks via getServerSnapshot without errors or warnings', () => {
  const { kernel, session, history, gridSnap } = createServerServices();

  function FullSnapshotsView() {
    const view = useKernelView(kernel);
    const sessionState = useSessionSnapshot(session);
    const historyState = useHistorySnapshot(history);
    const gridState = useServiceSnapshot(gridSnap);
    return (
      <div data-full="true">
        {`${view.snapshot.revision}|${sessionState.viewport.zoom}|${historyState.canUndo}|${gridState.step}`}
      </div>
    );
  }

  function SelectedSnapshotsView() {
    const label = useKernelView(
      kernel,
      (view) => (view.query.getNode(nodeId('n1'))?.data as { label: string } | undefined)?.label ?? '',
    );
    const selectionSummary = useSessionSnapshot(
      session,
      (snapshot) => ({ count: snapshot.selection.nodeIds.length }),
      (previous, next) => previous.count === next.count,
    );
    const canRedo = useHistorySnapshot(history, (snapshot) => snapshot.canRedo);
    const gridSummary = useServiceSnapshot(
      gridSnap,
      (snapshot) => ({ label: snapshot.enabled ? `grid:${snapshot.step}` : 'off' }),
      (previous, next) => previous.label === next.label,
    );
    return <div data-selected="true">{`${label}|${selectionSummary.count}|${canRedo}|${gridSummary.label}`}</div>;
  }

  const fullRender = captureConsoleDuring(() => renderToString(<FullSnapshotsView />));
  expect(fullRender.errors).toEqual([]);
  expect(fullRender.warnings).toEqual([]);
  expect(fullRender.result).toBe('<div data-full="true">1|1.5|true|16</div>');

  const selectedRender = captureConsoleDuring(() => renderToString(<SelectedSnapshotsView />));
  expect(selectedRender.errors).toEqual([]);
  expect(selectedRender.warnings).toEqual([]);
  expect(selectedRender.result).toBe('<div data-selected="true">Start|1|false|grid:16</div>');
});

test('fails explicitly when Renderer projection/overlay hooks are server-rendered without a hydration contract', () => {
  const { renderer } = createServerServices();

  function ProjectionConsumer() {
    const snapshot = useRendererProjection(renderer);
    return <span>{snapshot.documentRevision}</span>;
  }

  function OverlayConsumer({ active }: Readonly<{ active: boolean }>) {
    const geometry = useOverlayGeometry(renderer, active ? { type: 'node', nodeId: nodeId('n1') } : null);
    return <span>{String(geometry?.visible ?? false)}</span>;
  }

  expect(() => renderToString(<ProjectionConsumer />)).toThrow();
  expect(() => renderToString(<OverlayConsumer active />)).toThrow();
  expect(() => renderToString(<OverlayConsumer active={false} />)).toThrow();
});

test('server-renders useRuntimeMount in pending status without invoking the factory or emitting useLayoutEffect warnings', () => {
  let factoryCalls = 0;
  let failureReports = 0;

  const factory = async () => {
    factoryCalls += 1;
    return { dispose: async () => {} };
  };
  const reportFailure = () => {
    failureReports += 1;
  };

  function MountedCanvas() {
    const mount = useRuntimeMount<SVGSVGElement, { dispose(): Promise<void> }>(factory, reportFailure);
    return (
      <div>
        <svg ref={mount.ref} />
        <output>{mount.snapshot.status}</output>
      </div>
    );
  }

  const rendered = captureConsoleDuring(() => renderToString(<MountedCanvas />));
  expect(rendered.errors).toEqual([]);
  expect(rendered.warnings).toEqual([]);
  expect(factoryCalls).toBe(0);
  expect(failureReports).toBe(0);
  expect(rendered.result).toBe('<div><svg></svg><output>pending</output></div>');
});
