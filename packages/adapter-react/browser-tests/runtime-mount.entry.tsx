import { StrictMode, Suspense, startTransition, useCallback, useState, type RefCallback } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';

import { edgeId, nodeId, type CanvasView, type NodeId } from '@nodebraid/kernel';
import type { HistoryService, HistorySnapshot } from '@nodebraid/plugin-history';
import type { KernelService } from '@nodebraid/plugin-kernel';
import type {
  OverlayAnchorTarget,
  OverlayGeometry,
  RendererProjectionSnapshot,
  RendererService,
} from '@nodebraid/plugin-renderer';
import type { SessionService, SessionSnapshot } from '@nodebraid/plugin-session';

import {
  formatViewportCssTransform,
  useHistorySnapshot,
  useKernelView,
  useOverlayGeometry,
  useRendererProjection,
  useRuntimeMount,
  useServiceSnapshot,
  useSessionSnapshot,
  type RuntimeMountFailure,
  type SubscribableSnapshotService,
} from '../src';

interface ControlledRuntime {
  readonly id: number;
  dispose(): Promise<void>;
}

interface RuntimeAttempt {
  readonly id: number;
  readonly reject: (error: unknown) => void;
  readonly resolve: () => void;
}

interface RuntimeDisposal {
  readonly id: number;
  readonly resolve: () => void;
}

interface ReportedFailure {
  readonly phase: RuntimeMountFailure['phase'];
  readonly sameError: boolean;
}

interface RuntimeRender {
  readonly generation: number;
  readonly runtimeId: number | null;
  readonly status: string;
}

class ControlledRuntimeFactory {
  readonly attempts: RuntimeAttempt[] = [];
  readonly deferredDisposalIds = new Set<number>();
  readonly disposals: RuntimeDisposal[] = [];
  readonly events: string[] = [];
  expectedFailure: unknown;
  failDisposeId: number | undefined;

  readonly create = async (target: HTMLDivElement): Promise<ControlledRuntime> => {
    const id = this.attempts.length + 1;
    this.events.push(`create:${id}`);
    let resolveAttempt: (() => void) | undefined;
    let rejectAttempt: ((error: unknown) => void) | undefined;
    const gate = new Promise<void>((resolve, reject) => {
      resolveAttempt = resolve;
      rejectAttempt = reject;
    });
    this.attempts.push({
      id,
      resolve: () => {
        this.events.push(`resolve:${id}`);
        resolveAttempt?.();
      },
      reject: (error) => {
        this.events.push(`reject:${id}`);
        rejectAttempt?.(error);
      },
    });
    await gate;
    target.dataset.runtimeId = String(id);
    return {
      id,
      dispose: async () => {
        this.events.push(`dispose:start:${id}`);
        if (this.failDisposeId === id) {
          this.events.push(`dispose:reject:${id}`);
          throw this.expectedFailure;
        }
        if (this.deferredDisposalIds.has(id)) {
          await new Promise<void>((resolve) => this.disposals.push({ id, resolve }));
        }
        delete target.dataset.runtimeId;
        this.events.push(`dispose:end:${id}`);
      },
    };
  };

  deferDisposal(id: number): void {
    this.deferredDisposalIds.add(id);
  }

  finishDisposal(id: number): void {
    const disposal = this.disposals.find((candidate) => candidate.id === id);
    if (!disposal) throw new Error(`Runtime ${id} disposal is not pending.`);
    this.deferredDisposalIds.delete(id);
    disposal.resolve();
  }
}

class RuntimeController {
  readonly factory = new ControlledRuntimeFactory();
  readonly failures: ReportedFailure[] = [];
  readonly renders: RuntimeRender[] = [];
  remount: (() => void) | undefined;
  replaceTarget: (() => void) | undefined;

  report(failure: RuntimeMountFailure): void {
    this.factory.events.push(`report:${failure.phase}`);
    this.failures.push({ phase: failure.phase, sameError: failure.error === this.factory.expectedFailure });
  }

  recordRender(generation: number, status: string, runtimeId: number | null): void {
    this.renders.push({ generation, status, runtimeId });
  }
}

function RuntimeHarness({ controller }: Readonly<{ controller: RuntimeController }>) {
  const [generation, setGeneration] = useState(0);
  const [targetGeneration, setTargetGeneration] = useState(0);
  controller.remount = () => setGeneration((value) => value + 1);
  controller.replaceTarget = () => setTargetGeneration((value) => value + 1);
  const factory = useCallback((target: HTMLDivElement) => controller.factory.create(target), [controller, generation]);
  const reportFailure = useCallback((failure: RuntimeMountFailure) => controller.report(failure), [controller]);
  const mount = useRuntimeMount(factory, reportFailure);
  controller.recordRender(
    generation,
    mount.snapshot.status,
    mount.snapshot.status === 'ready' ? mount.snapshot.runtime.id : null,
  );

  return (
    <section
      data-runtime-status={mount.snapshot.status}
      data-runtime-id={mount.snapshot.status === 'ready' ? String(mount.snapshot.runtime.id) : undefined}
      data-failure-phase={mount.snapshot.status === 'failed' ? mount.snapshot.failure.phase : undefined}
    >
      <div key={targetGeneration} data-runtime-target data-target-generation={targetGeneration} ref={mount.ref} />
    </section>
  );
}

async function runLifecycleScenario() {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const controller = new RuntimeController();
  root.render(
    <StrictMode>
      <RuntimeHarness controller={controller} />
    </StrictMode>,
  );

  await waitFor(() => controller.factory.attempts.length === 1);
  controller.remount?.();
  await delay(50);
  const createCountWhileFirstPending = controller.factory.attempts.length;
  controller.factory.attempts[0]?.resolve();
  await waitFor(() => controller.factory.attempts.length === 2);
  const staleResolutionEvents = [...controller.factory.events];
  const staleRuntimeWasPublished = controller.renders.some(
    (render) => render.status === 'ready' && render.runtimeId === 1,
  );
  controller.factory.attempts[1]?.resolve();
  await waitFor(() => readStatus(container).runtimeId === '2');
  const firstReady = readStatus(container);

  controller.factory.deferDisposal(2);
  const renderCountBeforeReadyRemount = controller.renders.length;
  controller.remount?.();
  await waitFor(() => controller.renders.length > renderCountBeforeReadyRemount);
  const firstReadyRemountRender = controller.renders[renderCountBeforeReadyRemount];
  await waitFor(() => controller.factory.disposals.some((disposal) => disposal.id === 2));
  await delay(50);
  const createCountWhileDisposePending = controller.factory.attempts.length;
  const statusWhileDisposePending = readStatus(container).status;
  controller.factory.finishDisposal(2);
  await waitFor(() => controller.factory.attempts.length === 3);
  const readyRemountEvents = [...controller.factory.events];
  controller.factory.attempts[2]?.resolve();
  await waitFor(() => readStatus(container).runtimeId === '3');

  const targetBeforeReplacement = container.querySelector('[data-runtime-target]');
  controller.factory.deferDisposal(3);
  controller.replaceTarget?.();
  await waitFor(() => container.querySelector('[data-runtime-target]') !== targetBeforeReplacement);
  const targetAfterReplacement = container.querySelector('[data-runtime-target]');
  await waitFor(() => controller.factory.disposals.some((disposal) => disposal.id === 3));
  const oldTargetConnectedWhileDisposing = targetBeforeReplacement?.isConnected ?? false;
  await delay(50);
  const createCountWhileTargetDisposePending = controller.factory.attempts.length;
  controller.factory.finishDisposal(3);
  await waitFor(() => controller.factory.attempts.length === 4);
  const targetReplacementEvents = [...controller.factory.events];
  controller.factory.attempts[3]?.resolve();
  await waitFor(() => readStatus(container).runtimeId === '4');
  root.unmount();
  await waitFor(() => controller.factory.events.includes('dispose:end:4'));
  const targetConnectedAfterUnmount = container.querySelector('[data-runtime-target]')?.isConnected ?? false;
  container.remove();

  return {
    createCountWhileFirstPending,
    createCountWhileDisposePending,
    createCountWhileTargetDisposePending,
    staleResolutionEvents,
    staleRuntimeWasPublished,
    firstReady,
    firstReadyRemountRender,
    statusWhileDisposePending,
    readyRemountEvents,
    targetWasReplaced: targetAfterReplacement !== targetBeforeReplacement,
    oldTargetConnectedWhileDisposing,
    targetReplacementEvents,
    finalEvents: controller.factory.events,
    failures: controller.failures,
    targetConnectedAfterUnmount,
  };
}

async function runFailureScenario() {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const controller = new RuntimeController();
  root.render(
    <StrictMode>
      <RuntimeHarness controller={controller} />
    </StrictMode>,
  );

  await waitFor(() => controller.factory.attempts.length === 1);
  const createFailure = new Error('controlled create failure');
  controller.factory.expectedFailure = createFailure;
  controller.factory.attempts[0]?.reject(createFailure);
  await waitFor(() => readStatus(container).failurePhase === 'create' && controller.failures.length === 1);
  const createFailureState = readStatus(container);

  controller.remount?.();
  await waitFor(() => controller.factory.attempts.length === 2);
  controller.factory.attempts[1]?.resolve();
  await waitFor(() => readStatus(container).runtimeId === '2');
  const disposeFailure = new Error('controlled dispose failure');
  controller.factory.expectedFailure = disposeFailure;
  controller.factory.failDisposeId = 2;
  controller.remount?.();
  await waitFor(() => readStatus(container).failurePhase === 'dispose' && controller.failures.length === 2);
  await delay(50);
  const disposeFailureState = readStatus(container);
  const createCountAfterDisposeFailure = controller.factory.attempts.length;
  root.unmount();
  container.remove();

  return {
    createFailureState,
    disposeFailureState,
    createCountAfterDisposeFailure,
    failures: controller.failures,
    events: controller.factory.events,
  };
}

const suspendedForever = new Promise<never>(() => {});

class ReporterRaceController {
  readonly factory = new ControlledRuntimeFactory();
  readonly reporterCalls = { committed: 0, abandoned: 0 };
  renderAbandonedReporter: (() => void) | undefined;
  suspendedRenderCount = 0;

  readonly committedReporter = (_failure: RuntimeMountFailure) => {
    this.reporterCalls.committed += 1;
  };

  readonly abandonedReporter = (_failure: RuntimeMountFailure) => {
    this.reporterCalls.abandoned += 1;
  };
}

function ReporterRaceHarness({ controller }: Readonly<{ controller: ReporterRaceController }>) {
  const [renderAbandonedReporter, setRenderAbandonedReporter] = useState(false);
  controller.renderAbandonedReporter = () => {
    startTransition(() => setRenderAbandonedReporter(true));
  };
  return (
    <Suspense fallback={<span data-suspended-fallback />}>
      <ReporterRaceMount controller={controller} abandoned={renderAbandonedReporter} />
    </Suspense>
  );
}

function ReporterRaceMount({
  controller,
  abandoned,
}: Readonly<{ controller: ReporterRaceController; abandoned: boolean }>) {
  const mount = useRuntimeMount(
    controller.factory.create,
    abandoned ? controller.abandonedReporter : controller.committedReporter,
  );
  if (abandoned) {
    controller.suspendedRenderCount += 1;
    throw suspendedForever;
  }
  return <div ref={mount.ref} data-reporter-race-target />;
}

async function runReporterRaceScenario() {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const controller = new ReporterRaceController();
  root.render(<ReporterRaceHarness controller={controller} />);
  await waitFor(() => controller.factory.attempts.length === 1);
  controller.renderAbandonedReporter?.();
  await waitFor(() => controller.suspendedRenderCount > 0);
  controller.factory.attempts[0]?.reject(new Error('committed reporter race failure'));
  await waitFor(() => controller.reporterCalls.committed + controller.reporterCalls.abandoned === 1);
  root.unmount();
  container.remove();
  return controller.reporterCalls;
}

interface RefProbeController {
  ref: RefCallback<HTMLDivElement> | undefined;
}

function RefProbe({ controller }: Readonly<{ controller: RefProbeController }>) {
  const mount = useRuntimeMount(
    async () => ({ dispose: async () => {} }),
    () => {},
  );
  controller.ref = mount.ref;
  return null;
}

async function runMultipleTargetScenario() {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const controller: RefProbeController = { ref: undefined };
  root.render(<RefProbe controller={controller} />);
  await waitFor(() => controller.ref !== undefined);
  const first = document.createElement('div');
  const second = document.createElement('div');
  let message: string | undefined;
  controller.ref?.(first);
  try {
    controller.ref?.(second);
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  } finally {
    controller.ref?.(null);
  }
  await delay(0);
  root.unmount();
  container.remove();
  return message;
}

interface SnapshotSources {
  readonly history: HistoryService;
  readonly historyListeners: Set<() => void>;
  readonly kernel: KernelService;
  readonly kernelListeners: Set<() => void>;
  readonly session: SessionService;
  readonly sessionListeners: Set<() => void>;
  updateKernel(): void;
  updateSession(): void;
  updateHistory(): void;
}

function createSnapshotSources(): SnapshotSources {
  const kernelListeners = new Set<() => void>();
  const sessionListeners = new Set<() => void>();
  const historyListeners = new Set<() => void>();
  let view = Object.freeze({ snapshot: Object.freeze({ revision: 0 }) }) as CanvasView;
  let sessionSnapshot = Object.freeze({
    selection: Object.freeze({ nodeIds: Object.freeze([]), edgeIds: Object.freeze([]) }),
    viewport: Object.freeze({ x: 0, y: 0, zoom: 1 }),
  }) as SessionSnapshot;
  let historySnapshot = Object.freeze({
    canUndo: false,
    canRedo: false,
    undoCount: 0,
    redoCount: 0,
    isDirty: false,
  }) as HistorySnapshot;

  const kernel = {
    read: () => view,
    transact: () => null,
    observeCommits(observer) {
      const listener = () => observer(undefined as never);
      kernelListeners.add(listener);
      return () => kernelListeners.delete(listener);
    },
  } satisfies KernelService;
  const session = {
    getSnapshot: () => sessionSnapshot,
    subscribe(listener) {
      sessionListeners.add(listener);
      return () => sessionListeners.delete(listener);
    },
    setSelection() {},
    addToSelection() {},
    removeFromSelection() {},
    toggleSelection() {},
    clearSelection() {},
    setViewport() {},
    async transitionViewport() {
      return true;
    },
  } satisfies SessionService;
  const history = {
    getSnapshot: () => historySnapshot,
    subscribe(listener) {
      historyListeners.add(listener);
      return () => historyListeners.delete(listener);
    },
  } satisfies HistoryService;

  return {
    history,
    historyListeners,
    kernel,
    kernelListeners,
    session,
    sessionListeners,
    updateKernel() {
      view = Object.freeze({ snapshot: Object.freeze({ revision: 4 }) }) as CanvasView;
      for (const listener of kernelListeners) listener();
    },
    updateSession() {
      sessionSnapshot = Object.freeze({
        selection: Object.freeze({ nodeIds: Object.freeze([]), edgeIds: Object.freeze([]) }),
        viewport: Object.freeze({ x: 20, y: 30, zoom: 2 }),
      }) as SessionSnapshot;
      for (const listener of sessionListeners) listener();
    },
    updateHistory() {
      historySnapshot = Object.freeze({
        canUndo: true,
        canRedo: false,
        undoCount: 1,
        redoCount: 0,
        isDirty: true,
      });
      for (const listener of historyListeners) listener();
    },
  };
}

function SnapshotHarness({ sources }: Readonly<{ sources: SnapshotSources }>) {
  const view = useKernelView(sources.kernel);
  const session = useSessionSnapshot(sources.session);
  const history = useHistorySnapshot(sources.history);
  return (
    <output data-snapshot-value>
      {view.snapshot.revision}|{session.viewport.zoom}|{String(history.canUndo)}
    </output>
  );
}

async function runSnapshotScenario() {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const sources = createSnapshotSources();
  root.render(<SnapshotHarness sources={sources} />);
  await waitFor(() => readSnapshotValue(container) === '0|1|false');
  const initial = readSnapshotValue(container);
  const subscriptionsWhileMounted = readSubscriptionCounts(sources);
  sources.updateKernel();
  await waitFor(() => readSnapshotValue(container) === '4|1|false');
  const afterKernelUpdate = readSnapshotValue(container);
  sources.updateSession();
  await waitFor(() => readSnapshotValue(container) === '4|2|false');
  const afterSessionUpdate = readSnapshotValue(container);
  sources.updateHistory();
  await waitFor(() => readSnapshotValue(container) === '4|2|true');
  const updated = readSnapshotValue(container);
  root.unmount();
  const subscriptionsAfterUnmount = readSubscriptionCounts(sources);
  container.remove();
  return {
    initial,
    afterKernelUpdate,
    afterSessionUpdate,
    updated,
    subscriptionsWhileMounted,
    subscriptionsAfterUnmount,
  };
}

function createProjectionGeometry(x: number, y: number, visible = true): OverlayGeometry {
  return Object.freeze({
    worldRect: Object.freeze({ x, y, width: 100, height: 60 }),
    screenRect: Object.freeze({ x: x + 10, y: y + 20, width: 100, height: 60 }),
    worldPoint: Object.freeze({ x: x + 50, y: y + 30 }),
    screenPoint: Object.freeze({ x: x + 60, y: y + 50 }),
    visible,
  });
}

function createRendererProjectionSource() {
  const listeners = new Set<() => void>();
  let subscribeCalls = 0;
  let projection: RendererProjectionSnapshot = Object.freeze({
    viewport: Object.freeze({ x: 10, y: 20, zoom: 1 }),
    targetSize: Object.freeze({ width: 800, height: 600 }),
    visibleWorldRect: Object.freeze({ x: -10, y: -20, width: 800, height: 600 }),
    documentRevision: 1,
    interactive: false,
  });
  const geometries = new Map<string, OverlayGeometry | null>([
    ['node:n1', createProjectionGeometry(40, 60)],
    ['edge-label:e1', createProjectionGeometry(150, 120)],
    ['port:n1:out', createProjectionGeometry(140, 90)],
  ]);

  const targetKey = (target: OverlayAnchorTarget): string =>
    target.type === 'node'
      ? `node:${target.nodeId}`
      : target.type === 'edge-label'
        ? `edge-label:${target.edgeId}`
        : `port:${target.nodeId}:${target.portId}`;

  const renderer: RendererService = {
    bindInteractionProjection: () => ({ update() {}, dispose() {} }),
    registerDecorationLayer: (layerId = 'stub') => ({ layerId, update() {}, dispose() {} }),
    getDecorationSnapshot: () => ({ revision: 0, layers: [] }),
    subscribeDecorations: () => () => {},
    getProjectionSnapshot: () => projection,
    subscribeProjection(listener) {
      subscribeCalls += 1;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    resolveOverlayGeometry: (target) => geometries.get(targetKey(target)) ?? null,
    subscribeInput: () => () => {},
    hitTest: () => null,
    capturePointer() {},
    releasePointer() {},
    focus() {},
    setCursor() {},
  };

  const notify = () => {
    for (const listener of Array.from(listeners)) listener();
  };

  return {
    renderer,
    listeners,
    getSubscribeCalls: () => subscribeCalls,
    updatePan(x: number, y: number, zoom: number, interactive: boolean) {
      projection = Object.freeze({
        viewport: Object.freeze({ x, y, zoom }),
        targetSize: projection.targetSize,
        visibleWorldRect: Object.freeze({
          x: -x / zoom,
          y: -y / zoom,
          width: projection.targetSize.width / zoom,
          height: projection.targetSize.height / zoom,
        }),
        documentRevision: projection.documentRevision,
        interactive,
      });
      notify();
    },
    updateNodeDrag(x: number, y: number) {
      geometries.set('node:n1', createProjectionGeometry(x, y));
      notify();
    },
    emitNoop() {
      notify();
    },
  };
}

function ProjectionOverlayHarness({
  renderer,
  mode,
  onOverlayRender,
}: Readonly<{
  renderer: RendererService;
  mode: 'node' | 'port' | 'edge-label' | 'none';
  onOverlayRender: () => void;
}>) {
  const projection = useRendererProjection(renderer);
  const transform = formatViewportCssTransform(projection.viewport);
  return (
    <div>
      <output data-projection-value>
        {projection.documentRevision}|{String(projection.interactive)}|{transform}
      </output>
      <OverlayOnlyConsumer renderer={renderer} mode={mode} onRender={onOverlayRender} />
    </div>
  );
}

function OverlayOnlyConsumer({
  renderer,
  mode,
  onRender,
}: Readonly<{
  renderer: RendererService;
  mode: 'node' | 'port' | 'edge-label' | 'none';
  onRender: () => void;
}>) {
  onRender();
  // Intentionally pass fresh inline object literals every render to verify stable subscription and caching.
  const target: OverlayAnchorTarget | null =
    mode === 'none'
      ? null
      : mode === 'node'
        ? { type: 'node', nodeId: nodeId('n1') }
        : mode === 'edge-label'
          ? { type: 'edge-label', edgeId: edgeId('e1') }
          : { type: 'port', nodeId: nodeId('n1'), portId: 'out' };
  const geometry = useOverlayGeometry(renderer, target);
  return (
    <output data-overlay-value>
      {geometry ? `${geometry.worldRect.x},${geometry.worldRect.y}|${String(geometry.visible)}` : 'null'}
    </output>
  );
}

async function runRendererProjectionScenario() {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const source = createRendererProjectionSource();
  let overlayRenders = 0;
  let setMode!: (mode: 'node' | 'port' | 'edge-label' | 'none') => void;
  let forceParentRender!: () => void;

  function Controller() {
    const [mode, updateMode] = useState<'node' | 'port' | 'edge-label' | 'none'>('node');
    const [, setTick] = useState(0);
    setMode = updateMode;
    forceParentRender = () => setTick((value) => value + 1);
    return (
      <StrictMode>
        <ProjectionOverlayHarness
          renderer={source.renderer}
          mode={mode}
          onOverlayRender={() => {
            overlayRenders += 1;
          }}
        />
      </StrictMode>
    );
  }

  root.render(<Controller />);
  await waitFor(
    () =>
      container.querySelector('[data-projection-value]')?.textContent === '1|false|translate(10px, 20px) scale(1)' &&
      container.querySelector('[data-overlay-value]')?.textContent === '40,60|true',
  );
  const initialProjection = container.querySelector('[data-projection-value]')?.textContent ?? null;
  const initialOverlay = container.querySelector('[data-overlay-value]')?.textContent ?? null;
  const activeListenersInStrictMode = source.listeners.size;
  const subscribeCallsBeforeRerender = source.getSubscribeCalls();

  // Re-rendering with inline target literal must NOT re-subscribe!
  forceParentRender();
  await delay(30);
  const subscribeCallsAfterInlineRerender = source.getSubscribeCalls();

  // No-op notification must NOT re-render overlay consumer.
  const rendersBeforeNoop = overlayRenders;
  source.emitNoop();
  await delay(30);
  const rendersAfterNoop = overlayRenders;

  // Live node-drag notification updates overlay geometry immediately even when projection snapshot reference is unchanged.
  source.updateNodeDrag(120, 140);
  await waitFor(() => container.querySelector('[data-overlay-value]')?.textContent === '120,140|true');
  const afterDragOverlay = container.querySelector('[data-overlay-value]')?.textContent ?? null;

  // Live viewport-pan updates projection snapshot and CSS transform immediately.
  source.updatePan(-30, 45, 2, true);
  await waitFor(
    () => container.querySelector('[data-projection-value]')?.textContent === '1|true|translate(-30px, 45px) scale(2)',
  );
  const afterPanProjection = container.querySelector('[data-projection-value]')?.textContent ?? null;

  // Switching to null unsubscribes overlay listener (leaving only useRendererProjection's 1 listener).
  setMode('none');
  await waitFor(() => container.querySelector('[data-overlay-value]')?.textContent === 'null');
  const listenersWhenTargetNull = source.listeners.size;

  // Switching to port and edge-label resolves both target variants cleanly.
  setMode('port');
  await waitFor(() => container.querySelector('[data-overlay-value]')?.textContent === '140,90|true');
  const portOverlay = container.querySelector('[data-overlay-value]')?.textContent ?? null;

  setMode('edge-label');
  await waitFor(() => container.querySelector('[data-overlay-value]')?.textContent === '150,120|true');
  const edgeLabelOverlay = container.querySelector('[data-overlay-value]')?.textContent ?? null;

  root.unmount();
  const listenersAfterUnmount = source.listeners.size;
  container.remove();

  return {
    initialProjection,
    initialOverlay,
    activeListenersInStrictMode,
    resubscribedOnInlineTarget: subscribeCallsAfterInlineRerender !== subscribeCallsBeforeRerender,
    rerenderedOnNoop: rendersAfterNoop !== rendersBeforeNoop,
    afterDragOverlay,
    afterPanProjection,
    listenersWhenTargetNull,
    portOverlay,
    edgeLabelOverlay,
    listenersAfterUnmount,
  };
}

function readStatus(container: HTMLElement) {
  const state = container.querySelector<HTMLElement>('[data-runtime-status]');
  return {
    status: state?.dataset.runtimeStatus ?? null,
    runtimeId: state?.dataset.runtimeId ?? null,
    failurePhase: state?.dataset.failurePhase ?? null,
    targetRuntimeId: container.querySelector<HTMLElement>('[data-runtime-target]')?.dataset.runtimeId ?? null,
  };
}

function readSnapshotValue(container: HTMLElement): string | null {
  return container.querySelector('[data-snapshot-value]')?.textContent ?? null;
}

function readSubscriptionCounts(sources: SnapshotSources) {
  return {
    kernel: sources.kernelListeners.size,
    session: sources.sessionListeners.size,
    history: sources.historyListeners.size,
  };
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = performance.now() + 5_000;
  while (!predicate()) {
    if (performance.now() >= deadline) throw new Error('React Adapter browser scenario timed out.');
    await delay(10);
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function createSubscribableSource<Snapshot>(initial: Snapshot) {
  let snapshot = initial;
  const listeners = new Set<() => void>();
  const service: SubscribableSnapshotService<Snapshot> = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    service,
    listeners,
    emit(next: Snapshot) {
      snapshot = next;
      for (const listener of listeners) listener();
    },
  };
}

async function runSelectorScenario() {
  type GridState = Readonly<{ enabled: boolean; step: number; tick: number }>;
  const sources = createSnapshotSources();
  const grid = createSubscribableSource<GridState>(Object.freeze({ enabled: true, step: 16, tick: 0 }));
  const altGrid = createSubscribableSource<GridState>(Object.freeze({ enabled: false, step: 32, tick: 0 }));
  const panSessionSource = createSubscribableSource<SessionSnapshot>(sources.session.getSnapshot());
  const panSession: SessionService = {
    ...panSessionSource.service,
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

  let selectionRenders = 0;
  let zoomRenders = 0;
  let gridRenders = 0;
  let swapGrid: (() => void) | undefined;

  function SelectionPanel() {
    selectionRenders += 1;
    const selection = useSessionSnapshot(panSession, (snapshot) => snapshot.selection);
    return <output data-selector-selection>{selection.nodeIds.join(',')}</output>;
  }

  function ZoomPanel() {
    zoomRenders += 1;
    const zoom = useSessionSnapshot(panSession, (snapshot) => snapshot.viewport.zoom);
    return <output data-selector-zoom>{zoom}</output>;
  }

  function GridPanel({ service }: Readonly<{ service: SubscribableSnapshotService<GridState> }>) {
    gridRenders += 1;
    const summary = useServiceSnapshot(
      service,
      (snapshot) => ({ enabled: snapshot.enabled, step: snapshot.step }),
      (previous, next) => previous.enabled === next.enabled && previous.step === next.step,
    );
    return <output data-selector-grid>{`${summary.enabled}:${summary.step}`}</output>;
  }

  function SelectorHarness() {
    const [useAlt, setUseAlt] = useState(false);
    swapGrid = () => setUseAlt(true);
    return (
      <div>
        <SelectionPanel />
        <ZoomPanel />
        <GridPanel service={useAlt ? altGrid.service : grid.service} />
      </div>
    );
  }

  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  root.render(
    <StrictMode>
      <SelectorHarness />
    </StrictMode>,
  );
  await waitFor(
    () =>
      container.querySelector('[data-selector-zoom]')?.textContent === '1' &&
      container.querySelector('[data-selector-grid]')?.textContent === 'true:16',
  );
  const initialSelectionRenders = selectionRenders;
  const initialGridRenders = gridRenders;

  // Simulate 60 viewport pan/zoom frames + unrelated grid ticks without changing selected slices.
  for (let frame = 1; frame <= 60; frame += 1) {
    panSessionSource.emit(
      Object.freeze({
        selection: panSession.getSnapshot().selection,
        viewport: Object.freeze({ x: frame * 5, y: frame * 3, zoom: 1 + frame }),
      }) as SessionSnapshot,
    );
    grid.emit(Object.freeze({ enabled: true, step: 16, tick: frame }));
  }
  await waitFor(() => container.querySelector('[data-selector-zoom]')?.textContent === '61');
  const selectionRendersDeltaDuringPan = selectionRenders - initialSelectionRenders;
  const gridRendersDeltaDuringUnchangedTicks = gridRenders - initialGridRenders;

  // Update selection and swap service dynamically.
  panSessionSource.emit(
    Object.freeze({
      selection: Object.freeze({ nodeIds: Object.freeze(['n1' as NodeId]), edgeIds: Object.freeze([]) }),
      viewport: panSession.getSnapshot().viewport,
    }) as SessionSnapshot,
  );
  await waitFor(() => container.querySelector('[data-selector-selection]')?.textContent === 'n1');
  const selectionRendersDeltaAfterSelect = selectionRenders - initialSelectionRenders;

  swapGrid?.();
  await waitFor(() => container.querySelector('[data-selector-grid]')?.textContent === 'false:32');
  const gridSubscriptionsAfterSwap = { primary: grid.listeners.size, alt: altGrid.listeners.size };

  altGrid.emit(Object.freeze({ enabled: true, step: 64, tick: 1 }));
  await waitFor(() => container.querySelector('[data-selector-grid]')?.textContent === 'true:64');

  const finalText = [
    container.querySelector('[data-selector-selection]')?.textContent,
    container.querySelector('[data-selector-zoom]')?.textContent,
    container.querySelector('[data-selector-grid]')?.textContent,
  ].join('|');

  root.unmount();
  container.remove();
  return {
    selectionRendersDeltaDuringPan,
    gridRendersDeltaDuringUnchangedTicks,
    selectionRendersDeltaAfterSelect,
    zoomUpdated: zoomRenders > initialSelectionRenders,
    gridSubscriptionsAfterSwap,
    finalText,
    subscriptionsAfterUnmount: {
      session: panSessionSource.listeners.size,
      primaryGrid: grid.listeners.size,
      altGrid: altGrid.listeners.size,
    },
  };
}

async function runHydrationScenario() {
  const sources = createSnapshotSources();
  const modeSource = createSubscribableSource<Readonly<{ mode: string; tick: number }>>(
    Object.freeze({ mode: 'select', tick: 0 }),
  );
  let createCalls = 0;
  let disposeCalls = 0;
  const factory = async () => {
    createCalls += 1;
    return {
      dispose: async () => {
        disposeCalls += 1;
      },
    };
  };
  const reportFailure = () => {};

  function HydratedApp() {
    const mount = useRuntimeMount<HTMLDivElement, { dispose(): Promise<void> }>(factory, reportFailure);
    const revision = useKernelView(sources.kernel, (view) => view.snapshot.revision);
    const zoom = useSessionSnapshot(sources.session, (snapshot) => snapshot.viewport.zoom);
    const canUndo = useHistorySnapshot(sources.history, (snapshot) => snapshot.canUndo);
    const modeSummary = useServiceSnapshot(
      modeSource.service,
      (snapshot) => ({ mode: snapshot.mode }),
      (previous, next) => previous.mode === next.mode,
    );
    return (
      <div>
        <div data-hydrated-target ref={mount.ref} />
        <output data-hydrated-status>{mount.snapshot.status}</output>
        <output data-hydrated-values>{`${revision}|${zoom}|${canUndo}|${modeSummary.mode}`}</output>
      </div>
    );
  }

  const serverHtml = renderToString(<HydratedApp />);
  const createCallsDuringServerRender = createCalls;

  const container = document.createElement('div');
  container.innerHTML = serverHtml;
  const serverStatus = container.querySelector('[data-hydrated-status]')?.textContent ?? null;
  const serverValues = container.querySelector('[data-hydrated-values]')?.textContent ?? null;
  document.body.append(container);

  const recoverableErrors: string[] = [];
  const root = hydrateRoot(container, <HydratedApp />, {
    onRecoverableError(error) {
      recoverableErrors.push(error instanceof Error ? error.message : String(error));
    },
  });

  await waitFor(() => container.querySelector('[data-hydrated-status]')?.textContent === 'ready');
  const hydratedValuesBeforeUpdate = container.querySelector('[data-hydrated-values]')?.textContent ?? null;

  sources.updateKernel();
  sources.updateSession();
  sources.updateHistory();
  modeSource.emit(Object.freeze({ mode: 'lasso', tick: 1 }));
  await waitFor(() => container.querySelector('[data-hydrated-values]')?.textContent === '4|2|true|lasso');
  const hydratedValuesAfterUpdate = container.querySelector('[data-hydrated-values]')?.textContent ?? null;

  root.unmount();
  await waitFor(() => disposeCalls === 1);
  container.remove();

  return {
    serverHasPending: serverStatus === 'pending',
    serverHasInitialValues: serverValues === '0|1|false|select',
    createCallsDuringServerRender,
    createCallsAfterHydration: createCalls,
    disposeCallsAfterUnmount: disposeCalls,
    recoverableErrors,
    hydratedValuesBeforeUpdate,
    hydratedValuesAfterUpdate,
    subscriptionsAfterUnmount: {
      ...readSubscriptionCounts(sources),
      mode: modeSource.listeners.size,
    },
  };
}

declare global {
  var __nodebraidReactAdapterLifecycle: typeof runLifecycleScenario;
  var __nodebraidReactAdapterFailures: typeof runFailureScenario;
  var __nodebraidReactAdapterSnapshots: typeof runSnapshotScenario;
  var __nodebraidReactAdapterRendererProjection: typeof runRendererProjectionScenario;
  var __nodebraidReactAdapterReporterRace: typeof runReporterRaceScenario;
  var __nodebraidReactAdapterMultipleTarget: typeof runMultipleTargetScenario;
  var __nodebraidReactAdapterSelectors: typeof runSelectorScenario;
  var __nodebraidReactAdapterHydration: typeof runHydrationScenario;
}

globalThis.__nodebraidReactAdapterLifecycle = runLifecycleScenario;
globalThis.__nodebraidReactAdapterFailures = runFailureScenario;
globalThis.__nodebraidReactAdapterSnapshots = runSnapshotScenario;
globalThis.__nodebraidReactAdapterRendererProjection = runRendererProjectionScenario;
globalThis.__nodebraidReactAdapterReporterRace = runReporterRaceScenario;
globalThis.__nodebraidReactAdapterMultipleTarget = runMultipleTargetScenario;
globalThis.__nodebraidReactAdapterSelectors = runSelectorScenario;
globalThis.__nodebraidReactAdapterHydration = runHydrationScenario;
