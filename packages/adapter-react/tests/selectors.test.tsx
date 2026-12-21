import { expect, test } from 'bun:test';
import { act, Component, type ReactElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

import { createCanvasKernel, nodeId, type CanvasCommit, type NodeId } from '@nodebraid/kernel';
import type { HistoryService, HistorySnapshot } from '@nodebraid/plugin-history';
import type { CommitObserver, KernelService } from '@nodebraid/plugin-kernel';
import type { SessionService, SessionSnapshot } from '@nodebraid/plugin-session';

import {
  useHistorySnapshot,
  useKernelView,
  useServiceSnapshot,
  useSessionSnapshot,
  type SubscribableSnapshotService,
} from '../src';

class MinimalDomNode {
  readonly nodeType: number;
  readonly nodeName: string;
  readonly tagName?: string;
  readonly children: MinimalDomNode[] = [];
  parentNode: MinimalDomNode | null = null;
  textContent = '';
  readonly namespaceURI = 'http://www.w3.org/1999/xhtml';
  readonly ownerDocument: MinimalDomDocument;

  constructor(nodeType: number, nodeName: string, ownerDocument: MinimalDomDocument) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    if (nodeType === 1) this.tagName = nodeName;
    this.ownerDocument = ownerDocument;
  }

  get nodeValue(): string {
    return this.textContent;
  }

  set nodeValue(value: string) {
    this.textContent = value;
  }

  get firstChild(): MinimalDomNode | null {
    return this.children[0] ?? null;
  }

  get lastChild(): MinimalDomNode | null {
    return this.children[this.children.length - 1] ?? null;
  }

  get nextSibling(): MinimalDomNode | null {
    if (!this.parentNode) return null;
    const index = this.parentNode.children.indexOf(this);
    return index >= 0 ? (this.parentNode.children[index + 1] ?? null) : null;
  }

  appendChild(child: MinimalDomNode): MinimalDomNode {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child: MinimalDomNode, before: MinimalDomNode | null): MinimalDomNode {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    const index = before ? this.children.indexOf(before) : -1;
    if (index < 0) this.children.push(child);
    else this.children.splice(index, 0, child);
    return child;
  }

  removeChild(child: MinimalDomNode): MinimalDomNode {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    child.parentNode = null;
    return child;
  }

  addEventListener(): void {}
  removeEventListener(): void {}
}

interface MinimalDomDocument {
  readonly nodeType: 9;
  readonly nodeName: '#document';
  defaultView: MinimalDomWindow | null;
  documentElement: MinimalDomNode;
  createElement(tag: string): MinimalDomNode;
  createTextNode(text: string): MinimalDomNode;
  createComment(text: string): MinimalDomNode;
  addEventListener(): void;
  removeEventListener(): void;
}

interface MinimalDomWindow {
  readonly document: MinimalDomDocument;
  event: undefined;
  readonly HTMLIFrameElement: new () => object;
}

function readNodeText(node: MinimalDomNode): string {
  if (node.nodeType === 3) return node.textContent;
  if (node.children.length === 0) return node.textContent;
  return node.children.map(readNodeText).join('');
}

async function withReactMount(
  run: (harness: {
    render(element: ReactElement): Promise<void>;
    text(): string;
    unmount(): Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const globals = globalThis as Record<string, unknown>;
  const previousWindow = globals.window;
  const previousDocument = globals.document;
  const previousAct = globals.IS_REACT_ACT_ENVIRONMENT;

  const doc: MinimalDomDocument = {
    nodeType: 9,
    nodeName: '#document',
    defaultView: null,
    documentElement: null as unknown as MinimalDomNode,
    createElement(tag: string) {
      return new MinimalDomNode(1, tag.toUpperCase(), doc);
    },
    createTextNode(text: string) {
      const node = new MinimalDomNode(3, '#text', doc);
      node.textContent = text;
      return node;
    },
    createComment(text: string) {
      const node = new MinimalDomNode(8, '#comment', doc);
      node.textContent = text;
      return node;
    },
    addEventListener() {},
    removeEventListener() {},
  };
  doc.documentElement = new MinimalDomNode(1, 'HTML', doc);
  const win: MinimalDomWindow = {
    document: doc,
    event: undefined,
    HTMLIFrameElement: class {},
  };
  doc.defaultView = win;

  let root: ReturnType<typeof createRoot> | null = null;
  let unmounted = false;

  const unmount = async () => {
    if (unmounted || !root) return;
    unmounted = true;
    const activeRoot = root;
    await act(async () => {
      activeRoot.unmount();
    });
  };

  try {
    globals.window = win;
    globals.document = doc;
    globals.IS_REACT_ACT_ENVIRONMENT = true;

    const container = doc.createElement('div');
    root = createRoot(container as unknown as Element);
    const activeRoot = root;

    await run({
      async render(element) {
        await act(async () => {
          activeRoot.render(element);
        });
      },
      text() {
        return readNodeText(container);
      },
      unmount,
    });
  } finally {
    await unmount();
    if (previousWindow === undefined) delete globals.window;
    else globals.window = previousWindow;
    if (previousDocument === undefined) delete globals.document;
    else globals.document = previousDocument;
    if (previousAct === undefined) delete globals.IS_REACT_ACT_ENVIRONMENT;
    else globals.IS_REACT_ACT_ENVIRONMENT = previousAct;
  }
}

function createFakeService<Snapshot>(initial: Snapshot) {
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

function createFakeSessionService() {
  const baseSelection = Object.freeze({ nodeIds: Object.freeze([] as readonly NodeId[]), edgeIds: Object.freeze([]) });
  let snapshot: SessionSnapshot = Object.freeze({
    selection: baseSelection,
    viewport: Object.freeze({ x: 0, y: 0, zoom: 1 }),
  }) as SessionSnapshot;
  const listeners = new Set<() => void>();
  const service: SessionService = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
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
  };
  return {
    service,
    listeners,
    setViewport(x: number, y: number, zoom: number) {
      snapshot = Object.freeze({
        selection: snapshot.selection,
        viewport: Object.freeze({ x, y, zoom }),
      }) as SessionSnapshot;
      for (const listener of listeners) listener();
    },
    setSelection(nodeIds: readonly string[]) {
      snapshot = Object.freeze({
        selection: Object.freeze({
          nodeIds: Object.freeze([...nodeIds] as NodeId[]),
          edgeIds: Object.freeze([]),
        }),
        viewport: snapshot.viewport,
      }) as SessionSnapshot;
      for (const listener of listeners) listener();
    },
  };
}

function createKernelTestService(initialLabels: Record<string, string>) {
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    for (const [id, label] of Object.entries(initialLabels)) {
      tx.nodes.add({ id: nodeId(id), type: 'task', position: { x: 0, y: 0 }, data: Object.freeze({ label }) });
    }
  });
  const listeners = new Set<CommitObserver>();
  const service: KernelService = {
    read: () => kernel.read(),
    transact(callback, metadata) {
      const commit: CanvasCommit | null = kernel.transact(callback, metadata);
      if (commit !== null) {
        for (const listener of listeners) listener(commit);
      }
      return commit;
    },
    observeCommits(observer) {
      listeners.add(observer);
      return () => {
        listeners.delete(observer);
      };
    },
  };
  return {
    service,
    listeners,
    updateNode(id: string, label: string) {
      service.transact((tx) => {
        const targetId = nodeId(id);
        const existing = tx.query.getNode(targetId);
        if (!existing) throw new Error(`Missing node ${id}`);
        tx.nodes.replace(targetId, {
          ...existing,
          position: { x: existing.position.x + 1, y: existing.position.y },
          data: Object.freeze({ label }),
        });
      });
    },
  };
}

test('useSessionSnapshot selector causes 0 re-renders during 60fps viewport pan/zoom when selection is unchanged', async () => {
  const session = createFakeSessionService();
  let selectionRenders = 0;
  let zoomRenders = 0;

  function SelectionPanel() {
    selectionRenders += 1;
    const selection = useSessionSnapshot(session.service, (snapshot) => snapshot.selection);
    return <span>{selection.nodeIds.join(',')}</span>;
  }

  function ZoomBadge() {
    zoomRenders += 1;
    const zoom = useSessionSnapshot(session.service, (snapshot) => snapshot.viewport.zoom);
    return <span>{zoom}</span>;
  }

  await withReactMount(async (harness) => {
    await harness.render(
      <div>
        <SelectionPanel />|<ZoomBadge />
      </div>,
    );
    expect(selectionRenders).toBe(1);
    expect(zoomRenders).toBe(1);
    expect(harness.text()).toBe('|1');

    // Simulate 60 pan/zoom frames without changing selection.
    await act(async () => {
      for (let frame = 1; frame <= 60; frame += 1) {
        session.setViewport(frame * 4, frame * 2, 1 + frame * 0.01);
      }
    });
    expect(selectionRenders).toBe(1);
    expect(zoomRenders).toBeGreaterThan(1);

    // Changing selection proves the observer detects relevant updates.
    await act(async () => {
      session.setSelection(['node-1']);
    });
    expect(selectionRenders).toBe(2);
    expect(harness.text()).toBe('node-1|1.6');
  });

  expect(session.listeners.size).toBe(0);
});

test('useKernelView and useHistorySnapshot selectors skip unrelated commits and re-render on selected slice changes', async () => {
  const kernel = createKernelTestService({ a: 'Alpha', b: 'Beta' });
  let historySnapshot: HistorySnapshot = Object.freeze({
    canUndo: false,
    canRedo: false,
    undoCount: 0,
    redoCount: 0,
    isDirty: false,
  });
  const historyListeners = new Set<() => void>();
  const history: HistoryService = {
    getSnapshot: () => historySnapshot,
    subscribe(listener) {
      historyListeners.add(listener);
      return () => {
        historyListeners.delete(listener);
      };
    },
  };

  let nodeARenders = 0;
  let undoRenders = 0;

  function NodeALabel() {
    nodeARenders += 1;
    const label = useKernelView(
      kernel.service,
      (view) => (view.query.getNode(nodeId('a'))?.data as { label: string } | undefined)?.label,
    );
    return <span>{label ?? 'missing'}</span>;
  }

  function UndoButton() {
    undoRenders += 1;
    const canUndo = useHistorySnapshot(history, (snapshot) => snapshot.canUndo);
    return <span>{String(canUndo)}</span>;
  }

  await withReactMount(async (harness) => {
    await harness.render(
      <div>
        <NodeALabel />|<UndoButton />
      </div>,
    );
    expect(nodeARenders).toBe(1);
    expect(undoRenders).toBe(1);
    expect(harness.text()).toBe('Alpha|false');

    // Unrelated node commit and unrelated canRedo change cause 0 re-renders.
    await act(async () => {
      kernel.updateNode('b', 'Beta 2');
      historySnapshot = Object.freeze({
        canUndo: false,
        canRedo: true,
        undoCount: 0,
        redoCount: 1,
        isDirty: false,
      });
      for (const listener of historyListeners) listener();
    });
    expect(nodeARenders).toBe(1);
    expect(undoRenders).toBe(1);

    // Targeted changes trigger re-renders.
    await act(async () => {
      kernel.updateNode('a', 'Alpha 2');
      historySnapshot = Object.freeze({
        canUndo: true,
        canRedo: true,
        undoCount: 1,
        redoCount: 1,
        isDirty: true,
      });
      for (const listener of historyListeners) listener();
    });
    expect(nodeARenders).toBe(2);
    expect(undoRenders).toBe(2);
    expect(harness.text()).toBe('Alpha 2|true');
  });

  expect(kernel.listeners.size).toBe(0);
  expect(historyListeners.size).toBe(0);
});

test('useServiceSnapshot supports full subscriptions, custom isEqual caching, and special values (undefined, NaN)', async () => {
  type GridSnapState = Readonly<{ enabled: boolean; size: number; revision: number }>;
  type ToolState = Readonly<{ activeToolId: string; registeredToolIds: readonly string[] }>;
  type SpecialState = Readonly<{ value: number | undefined; tick: number }>;

  const gridSnap = createFakeService<GridSnapState>(Object.freeze({ enabled: true, size: 16, revision: 0 }));
  const toolService = createFakeService<ToolState>(
    Object.freeze({ activeToolId: 'select', registeredToolIds: Object.freeze(['select', 'lasso']) }),
  );
  const specialService = createFakeService<SpecialState>(Object.freeze({ value: undefined, tick: 0 }));

  let fullRenders = 0;
  let slicedRenders = 0;
  let specialRenders = 0;
  const observedSlices: Array<Readonly<{ enabled: boolean; size: number }>> = [];

  function FullToolConsumer() {
    fullRenders += 1;
    const snapshot = useServiceSnapshot(toolService.service);
    return <span>{snapshot.activeToolId}</span>;
  }

  function GridSummaryConsumer() {
    slicedRenders += 1;
    // Intentionally allocates a new object on every selector call; custom isEqual keeps the cached reference.
    const summary = useServiceSnapshot(
      gridSnap.service,
      (snapshot) => ({ enabled: snapshot.enabled, size: snapshot.size }),
      (previous, next) => previous.enabled === next.enabled && previous.size === next.size,
    );
    observedSlices.push(summary);
    return <span>{`${summary.enabled}:${summary.size}`}</span>;
  }

  function SpecialValueConsumer() {
    specialRenders += 1;
    const value = useServiceSnapshot(specialService.service, (snapshot) => snapshot.value);
    return <span>{String(value)}</span>;
  }

  await withReactMount(async (harness) => {
    await harness.render(
      <div>
        <FullToolConsumer />|<GridSummaryConsumer />|<SpecialValueConsumer />
      </div>,
    );
    expect(fullRenders).toBe(1);
    expect(slicedRenders).toBe(1);
    expect(specialRenders).toBe(1);
    expect(harness.text()).toBe('select|true:16|undefined');

    // Unrelated revision/tick updates must cause 0 re-renders even for freshly constructed objects and undefined/NaN.
    await act(async () => {
      gridSnap.emit(Object.freeze({ enabled: true, size: 16, revision: 1 }));
      gridSnap.emit(Object.freeze({ enabled: true, size: 16, revision: 2 }));
      specialService.emit(Object.freeze({ value: undefined, tick: 1 }));
    });
    expect(slicedRenders).toBe(1);
    expect(specialRenders).toBe(1);

    // Transition to NaN, then emit an unrelated tick while value remains NaN.
    await act(async () => {
      specialService.emit(Object.freeze({ value: Number.NaN, tick: 2 }));
    });
    expect(specialRenders).toBe(2);
    await act(async () => {
      specialService.emit(Object.freeze({ value: Number.NaN, tick: 3 }));
    });
    expect(specialRenders).toBe(2);

    // Parent re-render with unchanged slice keeps the exact cached reference via custom isEqual.
    await harness.render(
      <div>
        <FullToolConsumer />|<GridSummaryConsumer />|<SpecialValueConsumer />
      </div>,
    );
    expect(observedSlices[0]).toBe(observedSlices[1]);

    // Real slice and full service updates re-render cleanly.
    await act(async () => {
      toolService.emit(Object.freeze({ activeToolId: 'lasso', registeredToolIds: Object.freeze(['select', 'lasso']) }));
      gridSnap.emit(Object.freeze({ enabled: false, size: 32, revision: 3 }));
    });
    expect(fullRenders).toBe(3);
    expect(slicedRenders).toBe(3);
    expect(harness.text()).toBe('lasso|false:32|NaN');
  });

  expect(gridSnap.listeners.size).toBe(0);
  expect(toolService.listeners.size).toBe(0);
  expect(specialService.listeners.size).toBe(0);
});

test('handles changing service, selector, and isEqual references without stale closures or torn reads', async () => {
  type PairState = Readonly<{ primary: string; secondary: string }>;
  const serviceA = createFakeService<PairState>(Object.freeze({ primary: 'a1', secondary: 'x1' }));
  const serviceB = createFakeService<PairState>(Object.freeze({ primary: 'b1', secondary: 'y1' }));

  let renders = 0;

  interface ConsumerProps {
    readonly service: SubscribableSnapshotService<Readonly<{ primary: string; secondary: string }>>;
    readonly field: 'primary' | 'secondary';
    readonly strict: boolean;
  }

  function DynamicConsumer({ service, field, strict }: ConsumerProps) {
    renders += 1;
    const slice = useServiceSnapshot(
      service,
      (snapshot) => ({ primary: snapshot.primary, secondary: snapshot.secondary, selected: snapshot[field] }),
      strict
        ? (previous, next) =>
            previous.primary === next.primary &&
            previous.secondary === next.secondary &&
            previous.selected === next.selected
        : (previous, next) => previous.selected === next.selected,
    );
    return <span>{`${slice.selected}(${slice.primary}/${slice.secondary})`}</span>;
  }

  await withReactMount(async (harness) => {
    await harness.render(<DynamicConsumer service={serviceA.service} field="primary" strict={false} />);
    expect(harness.text()).toBe('a1(a1/x1)');
    expect(renders).toBe(1);

    // Secondary changes while non-strict comparator only checks `selected` -> 0 re-renders.
    await act(async () => {
      serviceA.emit(Object.freeze({ primary: 'a1', secondary: 'x2' }));
    });
    expect(renders).toBe(1);
    expect(harness.text()).toBe('a1(a1/x1)');

    // Tightening isEqual without store emitting detects the diverged secondary field.
    await harness.render(<DynamicConsumer service={serviceA.service} field="primary" strict={true} />);
    expect(harness.text()).toBe('a1(a1/x2)');

    // Changing selector closure (field prop) without store emitting reads the new field immediately.
    await harness.render(<DynamicConsumer service={serviceA.service} field="secondary" strict={true} />);
    expect(harness.text()).toBe('x2(a1/x2)');

    // Swapping service reads serviceB immediately and unsubscribes from serviceA.
    await harness.render(<DynamicConsumer service={serviceB.service} field="primary" strict={true} />);
    expect(harness.text()).toBe('b1(b1/y1)');
    expect(serviceA.listeners.size).toBe(0);
    expect(serviceB.listeners.size).toBe(1);

    const rendersAfterSwap = renders;
    // Updates to old serviceA must not trigger any re-render.
    await act(async () => {
      serviceA.emit(Object.freeze({ primary: 'a-stale', secondary: 'x-stale' }));
    });
    expect(renders).toBe(rendersAfterSwap);

    // Updates to active serviceB propagate immediately.
    await act(async () => {
      serviceB.emit(Object.freeze({ primary: 'b2', secondary: 'y1' }));
    });
    expect(renders).toBe(rendersAfterSwap + 1);
    expect(harness.text()).toBe('b2(b2/y1)');
  });

  expect(serviceA.listeners.size).toBe(0);
  expect(serviceB.listeners.size).toBe(0);
});

test('does not leak previous service committed slice into new service isEqual on kernel or service swaps', async () => {
  const kernelA = createKernelTestService({ n1: 'Doc A' });
  const kernelB = createKernelTestService({ n1: 'Doc B' });
  let kernelComparatorCalls = 0;
  const observedSlices: Array<Readonly<{ revision: number; label: string }>> = [];

  function KernelSliceConsumer({ kernel, tick }: Readonly<{ kernel: KernelService; tick: number }>) {
    const slice = useKernelView(
      kernel,
      (view) => {
        const node = view.query.getNode(nodeId('n1'));
        const label = ((node?.data as Readonly<{ label?: string }> | undefined)?.label ?? '') as string;
        return { revision: view.snapshot.revision, label };
      },
      (previous, next) => {
        kernelComparatorCalls += 1;
        return previous.revision === next.revision;
      },
    );
    observedSlices.push(slice);
    return <span>{`${slice.revision}:${slice.label}:${tick}`}</span>;
  }

  await withReactMount(async (harness) => {
    await harness.render(<KernelSliceConsumer kernel={kernelA.service} tick={0} />);
    expect(harness.text()).toBe('1:Doc A:0');
    expect(kernelComparatorCalls).toBe(0);

    // Same kernel re-render with inline selector/isEqual preserves slice reference via isEqual.
    await harness.render(<KernelSliceConsumer kernel={kernelA.service} tick={1} />);
    expect(harness.text()).toBe('1:Doc A:1');
    expect(kernelComparatorCalls).toBe(1);
    expect(observedSlices[1]).toBe(observedSlices[0]);

    // Swapping to kernelB at the same revision must NOT compare against kernelA's committed slice.
    const callsBeforeSwap = kernelComparatorCalls;
    await harness.render(<KernelSliceConsumer kernel={kernelB.service} tick={2} />);
    expect(harness.text()).toBe('1:Doc B:2');
    expect(kernelComparatorCalls).toBe(callsBeforeSwap);
    expect(observedSlices[2]).not.toBe(observedSlices[1]);

    // Subsequent inline re-render on kernelB preserves kernelB's slice reference cleanly.
    await harness.render(<KernelSliceConsumer kernel={kernelB.service} tick={3} />);
    expect(harness.text()).toBe('1:Doc B:3');
    expect(kernelComparatorCalls).toBe(callsBeforeSwap + 1);
    expect(observedSlices[3]).toBe(observedSlices[2]);
  });

  expect(kernelA.listeners.size).toBe(0);
  expect(kernelB.listeners.size).toBe(0);

  // Generic useServiceSnapshot swapping between differently-shaped services must not throw in isEqual.
  type ViewportOnly = Readonly<{ viewport: Readonly<{ zoom: number }> }>;
  type SelectionOnly = Readonly<{ selection: Readonly<{ nodeIds: readonly string[] }> }>;
  const serviceA = createFakeService<ViewportOnly>(Object.freeze({ viewport: Object.freeze({ zoom: 1 }) }));
  const serviceB = createFakeService<SelectionOnly>(
    Object.freeze({ selection: Object.freeze({ nodeIds: Object.freeze(['n1']) }) }),
  );

  interface GenericConsumerProps<S, T> {
    readonly service: SubscribableSnapshotService<S>;
    readonly selector: (snapshot: S) => T;
    readonly isEqual: (previous: T, next: T) => boolean;
    readonly format: (value: T) => string;
  }

  function GenericConsumer<S, T>({ service, selector, isEqual, format }: GenericConsumerProps<S, T>) {
    const selected = useServiceSnapshot(service, selector, isEqual);
    return <span>{format(selected)}</span>;
  }

  await withReactMount(async (harness) => {
    await harness.render(
      <GenericConsumer
        service={serviceA.service}
        selector={(snapshot) => ({ zoom: snapshot.viewport.zoom })}
        isEqual={(previous, next) => previous.zoom === next.zoom}
        format={(value) => `zoom=${value.zoom}`}
      />,
    );
    expect(harness.text()).toBe('zoom=1');

    await harness.render(
      <GenericConsumer
        service={serviceB.service}
        selector={(snapshot) => ({ nodeIds: snapshot.selection.nodeIds })}
        isEqual={(previous, next) => previous.nodeIds.length === next.nodeIds.length}
        format={(value) => `sel=${value.nodeIds.length}`}
      />,
    );
    expect(harness.text()).toBe('sel=1');
  });

  expect(serviceA.listeners.size).toBe(0);
  expect(serviceB.listeners.size).toBe(0);
});

class TestErrorBoundary extends Component<
  Readonly<{ children: ReactNode }>,
  Readonly<{ errorMessage: string | null }>
> {
  override state = { errorMessage: null as string | null };

  static getDerivedStateFromError(error: unknown) {
    return { errorMessage: error instanceof Error ? error.message : String(error) };
  }

  override render() {
    if (this.state.errorMessage !== null) return <span>error:{this.state.errorMessage}</span>;
    return this.props.children;
  }
}

test('does not poison selector cache when a selector throws on an update of the same mounted instance', async () => {
  type State = Readonly<{ ok: boolean; value: string }>;
  const persistentFailureSource = createFakeService<State>(Object.freeze({ ok: true, value: 'initial' }));
  const persistentSelector = (snapshot: State): string => {
    if (!snapshot.ok) throw new Error('selector-boom');
    return snapshot.value;
  };

  function PersistentConsumer() {
    const value = useServiceSnapshot(persistentFailureSource.service, persistentSelector);
    return <span>ok:{value}</span>;
  }

  const transientFailureSource = createFakeService<State>(Object.freeze({ ok: true, value: 'initial' }));
  let throwOnceOnNextCheck = true;
  const transientSelector = (snapshot: State): string => {
    if (snapshot.value === 'recovered' && throwOnceOnNextCheck) {
      throwOnceOnNextCheck = false;
      throw new Error('transient-selector-boom');
    }
    return snapshot.value;
  };

  function TransientConsumer() {
    const value = useServiceSnapshot(transientFailureSource.service, transientSelector);
    return <span>ok:{value}</span>;
  }

  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    // 1. Persistent throw after a committed render must surface to the error boundary rather than returning stale cached state.
    await withReactMount(async (harness) => {
      await harness.render(
        <TestErrorBoundary>
          <PersistentConsumer />
        </TestErrorBoundary>,
      );
      expect(harness.text()).toBe('ok:initial');

      await act(async () => {
        persistentFailureSource.emit(Object.freeze({ ok: false, value: 'broken' }));
      });
      expect(harness.text()).toBe('error:selector-boom');
    });

    // 2. Transient throw during store check must not cache stale selection for the same snapshot on the subsequent render.
    await withReactMount(async (harness) => {
      await harness.render(
        <TestErrorBoundary>
          <TransientConsumer />
        </TestErrorBoundary>,
      );
      expect(harness.text()).toBe('ok:initial');

      await act(async () => {
        transientFailureSource.emit(Object.freeze({ ok: true, value: 'recovered' }));
      });
      expect(throwOnceOnNextCheck).toBe(false);
      expect(harness.text()).toBe('ok:recovered');
    });
  } finally {
    console.error = originalConsoleError;
  }

  expect(persistentFailureSource.listeners.size).toBe(0);
  expect(transientFailureSource.listeners.size).toBe(0);
});
