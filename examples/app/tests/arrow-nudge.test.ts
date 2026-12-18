import { expect, test } from 'bun:test';

import {
  commandService,
  createBasicCanvasPlugin,
  createPluginHost,
  definePlugin,
  edgeId,
  historyService,
  kernelService,
  nodeId,
  redoCommand,
  sessionService,
  undoCommand,
  type CanvasCommit,
  type CanvasRenderer,
  type CommandService,
  type DiagnosticEvent,
  type DiagnosticFault,
  type HitResult,
  type HistoryService,
  type InputDisposition,
  type InputModifiers,
  type InteractionProjection,
  type KernelService,
  type KeyboardInput,
  type RendererDocumentUpdate,
  type RendererInput,
  type RendererInputDispositionListener,
  type RendererInputListener,
  type ScreenPoint,
  type SessionService,
  type SessionSnapshot,
} from '@nodebraid/core';

import { arrowNudgePlugin } from '../src/example-runtime/arrow-nudge-plugin';

const plainModifiers: InputModifiers = Object.freeze({ alt: false, control: false, meta: false, shift: false });
const shiftModifiers: InputModifiers = Object.freeze({ alt: false, control: false, meta: false, shift: true });

async function setupNudgeRuntime() {
  const events: DiagnosticEvent[] = [];
  const faults: DiagnosticFault[] = [];
  const commits: CanvasCommit[] = [];
  const renderer = new InputRenderer();
  let services:
    | {
        readonly commands: CommandService;
        readonly history: HistoryService;
        readonly kernel: KernelService;
        readonly session: SessionService;
      }
    | undefined;

  const host = createPluginHost({
    diagnostics: {
      sink: (event) => events.push(event),
      faultReporter: (fault) => faults.push(fault),
    },
  });
  const basicCanvas = host.install(
    createBasicCanvasPlugin(() => renderer),
    undefined,
  );
  const arrowNudge = host.install(arrowNudgePlugin);
  const consumer = host.install(
    definePlugin({
      name: 'test.arrow-nudge.consumer',
      requires: {
        commands: commandService,
        history: historyService,
        kernel: kernelService,
        session: sessionService,
      },
      setup(context) {
        services = context.services;
      },
    }),
  );

  await Promise.all([basicCanvas.whenActive(), arrowNudge.whenActive(), consumer.whenActive()]);
  if (!services) throw new Error('Expected Basic Canvas Runtime Services.');

  const nodeA = nodeId('node-a');
  const nodeB = nodeId('node-b');
  const nodeC = nodeId('node-c');
  const edgeAB = edgeId('edge-a-b');
  services.kernel.transact((transaction) => {
    transaction.nodes.add({ id: nodeA, type: 'step', position: { x: 80, y: 100 }, data: null });
    transaction.nodes.add({ id: nodeB, type: 'step', position: { x: 360, y: 260 }, data: null });
    transaction.nodes.add({ id: nodeC, type: 'step', position: { x: 660, y: 120 }, data: null });
    transaction.edges.add({
      id: edgeAB,
      type: 'flow',
      source: { nodeId: nodeA },
      target: { nodeId: nodeB },
      data: null,
    });
  });

  const stopObserving = services.kernel.observeCommits((commit) => commits.push(commit));

  return {
    host,
    arrowNudge,
    renderer,
    events,
    faults,
    commits,
    nodeA,
    nodeB,
    nodeC,
    edgeAB,
    ...services,
    async cleanup() {
      stopObserving();
      await host.dispose();
    },
  };
}

test('nudges a single selected node by 8 units on Arrow keys and 16 units on Shift+Arrow keys', async () => {
  const runtime = await setupNudgeRuntime();
  try {
    runtime.session.setSelection({ nodeIds: [runtime.nodeA], edgeIds: [] });

    const steps = [
      { code: 'ArrowRight', shift: false, expected: { x: 88, y: 100 } },
      { code: 'ArrowDown', shift: false, expected: { x: 88, y: 108 } },
      { code: 'ArrowLeft', shift: false, expected: { x: 80, y: 108 } },
      { code: 'ArrowUp', shift: false, expected: { x: 80, y: 100 } },
      { code: 'ArrowRight', shift: true, expected: { x: 96, y: 100 } },
      { code: 'ArrowDown', shift: true, expected: { x: 96, y: 116 } },
      { code: 'ArrowLeft', shift: true, expected: { x: 80, y: 116 } },
      { code: 'ArrowUp', shift: true, expected: { x: 80, y: 100 } },
    ] as const;

    for (const step of steps) {
      const modifiers = step.shift ? shiftModifiers : plainModifiers;
      expect(runtime.renderer.emit(keyInput('key.down', step.code, { modifiers }))).toEqual({
        defaultAction: 'prevent',
      });
      await nextTask();
      expect(runtime.kernel.read().query.getNode(runtime.nodeA)?.position).toEqual(step.expected);
    }

    const revisionAfterNudges = runtime.kernel.read().snapshot.revision;
    expect(runtime.renderer.emit(keyInput('key.up', 'ArrowRight'))).toBeUndefined();
    for (const modifiers of [
      { alt: true, control: false, meta: false, shift: false },
      { alt: false, control: true, meta: false, shift: false },
      { alt: false, control: false, meta: true, shift: false },
      { alt: false, control: true, meta: false, shift: true },
    ]) {
      expect(runtime.renderer.emit(keyInput('key.down', 'ArrowRight', { modifiers }))).toBeUndefined();
    }
    await nextTask();
    expect(runtime.kernel.read().snapshot.revision).toBe(revisionAfterNudges);
    expect(runtime.kernel.read().query.getNode(runtime.nodeA)?.position).toEqual({ x: 80, y: 100 });
    expect(runtime.faults).toEqual([]);
  } finally {
    await runtime.cleanup();
  }
});

test('multi-selection commits all selected nodes in one Transaction, preserves relative offsets, and normalizes -0', async () => {
  const runtime = await setupNudgeRuntime();
  try {
    runtime.kernel.transact((transaction) => {
      const node = transaction.query.getNode(runtime.nodeA)!;
      transaction.nodes.replace(runtime.nodeA, { ...node, position: { x: -8, y: 16 } });
    });
    runtime.commits.length = 0;

    runtime.session.setSelection({ nodeIds: [runtime.nodeB, runtime.nodeA], edgeIds: [runtime.edgeAB] });
    const beforeRevision = runtime.kernel.read().snapshot.revision;

    expect(runtime.renderer.emit(keyInput('key.down', 'ArrowRight'))).toEqual({ defaultAction: 'prevent' });
    await nextTask();

    expect(runtime.commits).toHaveLength(1);
    expect(runtime.commits[0]?.changeSet).toMatchObject({
      origin: 'interaction',
      commandId: 'interaction.nodes.move',
    });
    expect(runtime.kernel.read().snapshot.revision).toBe(beforeRevision + 1);

    const movedA = runtime.kernel.read().query.getNode(runtime.nodeA)!.position;
    const movedB = runtime.kernel.read().query.getNode(runtime.nodeB)!.position;
    const untouchedC = runtime.kernel.read().query.getNode(runtime.nodeC)!.position;
    expect(movedA).toEqual({ x: 0, y: 16 });
    expect(Object.is(movedA.x, 0)).toBe(true);
    expect(movedB).toEqual({ x: 368, y: 260 });
    expect(movedB.x - movedA.x).toBe(368);
    expect(movedB.y - movedA.y).toBe(244);
    expect(untouchedC).toEqual({ x: 660, y: 120 });
    expect(runtime.session.getSnapshot().selection).toEqual({
      nodeIds: [runtime.nodeA, runtime.nodeB],
      edgeIds: [runtime.edgeAB],
    });

    expect(runtime.renderer.emit(keyInput('key.down', 'ArrowUp', { modifiers: shiftModifiers }))).toEqual({
      defaultAction: 'prevent',
    });
    await nextTask();
    const afterShiftUpA = runtime.kernel.read().query.getNode(runtime.nodeA)!.position;
    const afterShiftUpB = runtime.kernel.read().query.getNode(runtime.nodeB)!.position;
    expect(afterShiftUpA).toEqual({ x: 0, y: 0 });
    expect(Object.is(afterShiftUpA.y, 0)).toBe(true);
    expect(afterShiftUpB).toEqual({ x: 368, y: 244 });
    expect(afterShiftUpB.x - afterShiftUpA.x).toBe(368);
    expect(afterShiftUpB.y - afterShiftUpA.y).toBe(244);
    expect(runtime.faults).toEqual([]);
  } finally {
    await runtime.cleanup();
  }
});

test('moves by the same world-coordinate step regardless of Viewport zoom and pan', async () => {
  const runtime = await setupNudgeRuntime();
  try {
    runtime.session.setSelection({ nodeIds: [runtime.nodeA, runtime.nodeB], edgeIds: [] });

    runtime.session.setViewport({ x: -180, y: 95, zoom: 0.5 });
    runtime.renderer.emit(keyInput('key.down', 'ArrowRight'));
    await nextTask();
    expect(runtime.kernel.read().query.getNode(runtime.nodeA)?.position).toEqual({ x: 88, y: 100 });
    expect(runtime.kernel.read().query.getNode(runtime.nodeB)?.position).toEqual({ x: 368, y: 260 });

    runtime.session.setViewport({ x: 240, y: -110, zoom: 2.5 });
    runtime.renderer.emit(keyInput('key.down', 'ArrowDown', { modifiers: shiftModifiers }));
    await nextTask();
    expect(runtime.kernel.read().query.getNode(runtime.nodeA)?.position).toEqual({ x: 88, y: 116 });
    expect(runtime.kernel.read().query.getNode(runtime.nodeB)?.position).toEqual({ x: 368, y: 276 });
    expect(runtime.faults).toEqual([]);
  } finally {
    await runtime.cleanup();
  }
});

test('a single keypress creates one History Entry so one Undo restores all selected nodes and Redo reapplies', async () => {
  const runtime = await setupNudgeRuntime();
  try {
    runtime.session.setSelection({ nodeIds: [runtime.nodeA, runtime.nodeB], edgeIds: [] });

    runtime.renderer.emit(keyInput('key.down', 'ArrowRight'));
    await nextTask();
    runtime.renderer.emit(keyInput('key.down', 'ArrowDown', { modifiers: shiftModifiers }));
    await nextTask();

    expect(runtime.kernel.read().query.getNode(runtime.nodeA)?.position).toEqual({ x: 88, y: 116 });
    expect(runtime.kernel.read().query.getNode(runtime.nodeB)?.position).toEqual({ x: 368, y: 276 });

    await runtime.commands.execute(undoCommand, undefined);
    expect(runtime.kernel.read().query.getNode(runtime.nodeA)?.position).toEqual({ x: 88, y: 100 });
    expect(runtime.kernel.read().query.getNode(runtime.nodeB)?.position).toEqual({ x: 368, y: 260 });

    await runtime.commands.execute(undoCommand, undefined);
    expect(runtime.kernel.read().query.getNode(runtime.nodeA)?.position).toEqual({ x: 80, y: 100 });
    expect(runtime.kernel.read().query.getNode(runtime.nodeB)?.position).toEqual({ x: 360, y: 260 });

    await runtime.commands.execute(redoCommand, undefined);
    expect(runtime.kernel.read().query.getNode(runtime.nodeA)?.position).toEqual({ x: 88, y: 100 });
    expect(runtime.kernel.read().query.getNode(runtime.nodeB)?.position).toEqual({ x: 368, y: 260 });
    expect(runtime.faults).toEqual([]);
  } finally {
    await runtime.cleanup();
  }
});

test('executes repeated keydown events via allowRepeat while still rejecting active gestures', async () => {
  const runtime = await setupNudgeRuntime();
  try {
    runtime.session.setSelection({ nodeIds: [runtime.nodeA], edgeIds: [] });
    const initialUndoCount = runtime.history.getSnapshot().undoCount;

    expect(runtime.renderer.emit(keyInput('key.down', 'ArrowRight', { repeat: true }))).toEqual({
      defaultAction: 'prevent',
    });
    expect(
      runtime.renderer.emit(keyInput('key.down', 'ArrowDown', { repeat: true, modifiers: shiftModifiers })),
    ).toEqual({
      defaultAction: 'prevent',
    });
    await nextTask();

    expect(runtime.kernel.read().query.getNode(runtime.nodeA)?.position).toEqual({ x: 88, y: 116 });
    expect(runtime.history.getSnapshot()).toMatchObject({ canUndo: true, undoCount: initialUndoCount + 2 });

    const beforeActiveGestureView = runtime.kernel.read();
    const beforeActiveGestureHistory = runtime.history.getSnapshot();
    runtime.renderer.emit(pointerInput('pointer.down'));
    expect(runtime.renderer.emit(keyInput('key.down', 'ArrowLeft'))).toEqual({ defaultAction: 'prevent' });
    expect(runtime.renderer.emit(keyInput('key.down', 'ArrowLeft', { repeat: true }))).toEqual({
      defaultAction: 'prevent',
    });
    runtime.renderer.emit(pointerInput('pointer.cancel'));
    await nextTask();

    expect(runtime.kernel.read()).toBe(beforeActiveGestureView);
    expect(runtime.history.getSnapshot()).toBe(beforeActiveGestureHistory);
    expect(
      runtime.events
        .filter((event) => event.name === 'nodebraid.plugin.interaction.input.rejected')
        .map((event) => event.attributes),
    ).toEqual([
      { inputType: 'key.down', gestureType: 'box-selection', reason: 'active-gesture' },
      { inputType: 'key.down', gestureType: 'box-selection', reason: 'active-gesture' },
    ]);
    expect(runtime.faults).toEqual([]);
  } finally {
    await runtime.cleanup();
  }
});

test('empty selection and edge-only selection are clean no-ops with no Transaction or History entry', async () => {
  const runtime = await setupNudgeRuntime();
  try {
    const beforeView = runtime.kernel.read();
    const beforeHistory = runtime.history.getSnapshot();

    expect(runtime.renderer.emit(keyInput('key.down', 'ArrowRight'))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(runtime.kernel.read()).toBe(beforeView);
    expect(runtime.history.getSnapshot()).toBe(beforeHistory);

    runtime.session.setSelection({ nodeIds: [], edgeIds: [runtime.edgeAB] });
    expect(runtime.renderer.emit(keyInput('key.down', 'ArrowDown', { modifiers: shiftModifiers }))).toEqual({
      defaultAction: 'prevent',
    });
    await nextTask();
    expect(runtime.kernel.read()).toBe(beforeView);
    expect(runtime.history.getSnapshot()).toBe(beforeHistory);
    expect(runtime.faults).toEqual([]);
  } finally {
    await runtime.cleanup();
  }
});

test('disposing arrowNudgePlugin cleanly unregisters all shortcuts and commands and allows fresh re-installation', async () => {
  const runtime = await setupNudgeRuntime();
  try {
    runtime.session.setSelection({ nodeIds: [runtime.nodeA], edgeIds: [] });

    await runtime.arrowNudge.dispose();
    const beforeView = runtime.kernel.read();

    for (const code of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const) {
      expect(runtime.renderer.emit(keyInput('key.down', code))).toBeUndefined();
      expect(runtime.renderer.emit(keyInput('key.down', code, { modifiers: shiftModifiers }))).toBeUndefined();
    }
    await nextTask();
    expect(runtime.kernel.read()).toBe(beforeView);

    const reinstalled = runtime.host.install(arrowNudgePlugin);
    await reinstalled.whenActive();
    expect(runtime.renderer.emit(keyInput('key.down', 'ArrowRight'))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(runtime.kernel.read().query.getNode(runtime.nodeA)?.position).toEqual({ x: 88, y: 100 });
    expect(runtime.faults).toEqual([]);
  } finally {
    await runtime.cleanup();
  }
});

class InputRenderer implements CanvasRenderer {
  readonly #subscriptions = new Set<{
    readonly listener: RendererInputListener;
    readonly decideDisposition?: RendererInputDispositionListener;
  }>();

  updateDocument(_update: RendererDocumentUpdate): void {}
  updateSession(_snapshot: SessionSnapshot): void {}
  updateInteraction(_projection: InteractionProjection | null): void {}
  getProjectionSnapshot() {
    return {
      viewport: { x: 0, y: 0, zoom: 1 },
      targetSize: { width: 800, height: 600 },
      visibleWorldRect: { x: 0, y: 0, width: 800, height: 600 },
      documentRevision: 0,
      interactive: false,
    };
  }
  subscribeProjection(): () => void {
    return () => undefined;
  }
  resolveOverlayGeometry() {
    return null;
  }
  subscribeInput(listener: RendererInputListener, decideDisposition?: RendererInputDispositionListener): () => void {
    const subscription = { listener, decideDisposition };
    this.#subscriptions.add(subscription);
    return () => this.#subscriptions.delete(subscription);
  }
  hitTest(point: ScreenPoint): HitResult {
    return { type: 'canvas', worldPoint: point };
  }
  capturePointer(_pointerId: number): void {}
  releasePointer(_pointerId: number): void {}
  focus(): void {}
  dispose(): Promise<void> {
    this.#subscriptions.clear();
    return Promise.resolve();
  }
  emit(input: RendererInput): InputDisposition | undefined {
    let disposition: InputDisposition | undefined;
    for (const subscription of this.#subscriptions) {
      disposition = subscription.decideDisposition?.(input) ?? disposition;
    }
    for (const subscription of this.#subscriptions) {
      disposition = subscription.listener(input) ?? disposition;
    }
    return disposition;
  }
}

function keyInput(
  type: 'key.down' | 'key.up',
  code: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight',
  options?: { readonly repeat?: boolean; readonly modifiers?: InputModifiers },
): KeyboardInput {
  return {
    type,
    key: code,
    code,
    repeat: options?.repeat ?? false,
    modifiers: options?.modifiers ?? plainModifiers,
  };
}

function pointerInput(type: 'pointer.down' | 'pointer.cancel'): RendererInput {
  return {
    type,
    pointerId: 7,
    pointerType: 'mouse',
    screenPoint: { x: 10, y: 10 },
    worldPoint: { x: 10, y: 10 },
    button: type === 'pointer.down' ? 'primary' : null,
    pressedButtons: type === 'pointer.down' ? ['primary'] : [],
    modifiers: plainModifiers,
  };
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
