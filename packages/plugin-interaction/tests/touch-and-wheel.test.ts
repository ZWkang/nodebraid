import { expect, test } from 'bun:test';

import type { DiagnosticEvent } from '@nodebraid/diagnostics';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import { edgeId, nodeId, type CanvasEdge, type CanvasSnapshot, type Point } from '@nodebraid/kernel';
import { commandPlugin } from '@nodebraid/plugin-command';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPortContributionPlugin, portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import type {
  CanvasRenderer,
  HitResult,
  InputDisposition,
  InputModifiers,
  PointerButton,
  PointerInput,
  PointerType,
  RendererDocumentUpdate,
  RendererInput,
  RendererInputDispositionListener,
  RendererInputListener,
  ScreenPoint,
  WheelInput,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  interactionDiagnosticEvents,
  interactionPlugin,
  interactionToolService,
  type InteractionConfig,
  type InteractionToolService,
} from '../src';

const noModifiers: InputModifiers = Object.freeze({ alt: false, control: false, meta: false, shift: false });
const ctrlModifiers: InputModifiers = Object.freeze({ alt: false, control: true, meta: false, shift: false });

class TouchWheelTestRenderer implements CanvasRenderer {
  document?: CanvasSnapshot;
  session?: SessionSnapshot;
  interaction: InteractionProjection | null = null;
  readonly interactionHistory: (InteractionProjection | null)[] = [];
  readonly capturedPointers = new Set<number>();
  readonly captureLog: { type: 'capture' | 'release'; pointerId: number }[] = [];
  readonly #listeners: {
    listener: RendererInputListener;
    decideDisposition?: RendererInputDispositionListener;
  }[] = [];
  hitResolver: (
    point: ScreenPoint,
    document: CanvasSnapshot | undefined,
    session: SessionSnapshot | undefined,
  ) => HitResult | null = (point, _document, session) => {
    const viewport = session?.viewport ?? { x: 0, y: 0, zoom: 1 };
    return {
      type: 'canvas',
      worldPoint: {
        x: (point.x - viewport.x) / viewport.zoom,
        y: (point.y - viewport.y) / viewport.zoom,
      },
    };
  };
  failCapturePointerId?: number;

  updateDocument(update: RendererDocumentUpdate): void {
    this.document = update.type === 'reset' ? update.view.snapshot : update.commit.after.snapshot;
  }

  updateSession(snapshot: SessionSnapshot): void {
    this.session = snapshot;
  }

  updateInteraction(projection: InteractionProjection | null): void {
    this.interaction = projection;
    this.interactionHistory.push(projection);
  }

  getProjectionSnapshot() {
    return {
      viewport: this.effectiveViewport(),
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
    const entry = { listener, decideDisposition };
    this.#listeners.push(entry);
    return () => {
      const index = this.#listeners.indexOf(entry);
      if (index !== -1) this.#listeners.splice(index, 1);
    };
  }

  hitTest(point: ScreenPoint): HitResult | null {
    return this.hitResolver(point, this.document, this.session);
  }

  capturePointer(pointerId: number): void {
    if (this.failCapturePointerId === pointerId) {
      throw new Error(`Simulated capture failure for pointer ${pointerId}`);
    }
    this.capturedPointers.add(pointerId);
    this.captureLog.push({ type: 'capture', pointerId });
  }

  releasePointer(pointerId: number): void {
    this.capturedPointers.delete(pointerId);
    this.captureLog.push({ type: 'release', pointerId });
  }

  focus(): void {}

  dispose(): Promise<void> {
    this.capturedPointers.clear();
    return Promise.resolve();
  }

  effectiveViewport() {
    if (this.interaction?.type === 'viewport-pan') return this.interaction.viewport;
    return this.session?.viewport ?? { x: 0, y: 0, zoom: 1 };
  }

  decideDisposition(input: RendererInput): InputDisposition | undefined {
    let disposition: InputDisposition | undefined;
    for (const entry of Array.from(this.#listeners)) {
      const next = entry.decideDisposition?.(input);
      if (next) disposition = next;
    }
    return disposition;
  }

  emit(input: RendererInput): { immediateDisposition?: InputDisposition; listenerDisposition?: InputDisposition } {
    const immediateDisposition = this.decideDisposition(input);
    let listenerDisposition: InputDisposition | undefined;
    for (const entry of Array.from(this.#listeners)) {
      const next = entry.listener(input);
      if (next) listenerDisposition = next;
    }
    if (input.type === 'pointer.up' || input.type === 'pointer.cancel') {
      this.capturedPointers.delete(input.pointerId);
    }
    return { immediateDisposition, listenerDisposition };
  }

  pointer(
    type: PointerInput['type'],
    pointerId: number,
    screenPoint: Point,
    options: { pointerType?: PointerType; button?: PointerButton | null; modifiers?: InputModifiers } = {},
  ): PointerInput {
    const viewport = this.effectiveViewport();
    const button = type === 'pointer.move' || type === 'pointer.cancel' ? null : (options.button ?? 'primary');
    return {
      type,
      pointerId,
      pointerType: options.pointerType ?? 'touch',
      screenPoint,
      worldPoint: {
        x: (screenPoint.x - viewport.x) / viewport.zoom,
        y: (screenPoint.y - viewport.y) / viewport.zoom,
      },
      button,
      pressedButtons: type === 'pointer.up' || type === 'pointer.cancel' ? [] : ['primary'],
      modifiers: options.modifiers ?? noModifiers,
    };
  }

  wheel(screenPoint: Point, deltaX: number, deltaY: number, modifiers: InputModifiers = noModifiers): WheelInput {
    const viewport = this.effectiveViewport();
    return {
      type: 'wheel',
      screenPoint,
      worldPoint: {
        x: (screenPoint.x - viewport.x) / viewport.zoom,
        y: (screenPoint.y - viewport.y) / viewport.zoom,
      },
      deltaX,
      deltaY,
      modifiers,
    };
  }
}

async function setupRuntime(config?: InteractionConfig) {
  const renderer = new TouchWheelTestRenderer();
  const events: DiagnosticEvent[] = [];
  const host = createPluginHost({
    diagnostics: {
      sink(event) {
        events.push(event);
      },
    },
  });
  let kernel!: KernelService;
  let session!: SessionService;
  let tools!: InteractionToolService;
  let createdEdges = 0;

  const interactionConfig: InteractionConfig = {
    connection: {
      materializeEdge({ source, target }): CanvasEdge {
        createdEdges += 1;
        return { id: edgeId(`e-${createdEdges}`), type: 'flow', source, target, data: null };
      },
    },
    ...config,
  };

  const portsContribution = createPortContributionPlugin({
    id: 'test-ports',
    definePorts: () => [
      { id: 'out', role: 'source' },
      { id: 'in', role: 'target' },
    ],
  });

  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(portsContribution),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => renderer)),
    host.install(interactionPlugin, interactionConfig),
    host.install(
      definePlugin({
        requires: { kernel: kernelService, session: sessionService, tools: interactionToolService },
        setup(context) {
          kernel = context.services.kernel;
          session = context.services.session;
          tools = context.services.tools;
        },
      }),
    ),
  ];

  await Promise.all(installations.map((installation) => installation.whenActive()));
  kernel.transact((tx) => {
    tx.nodes.add({
      id: nodeId('n1'),
      type: 'task',
      position: { x: 100, y: 100 },
      size: { width: 120, height: 60 },
      data: null,
    });
    tx.nodes.add({
      id: nodeId('n2'),
      type: 'task',
      position: { x: 320, y: 100 },
      size: { width: 120, height: 60 },
      data: null,
    });
    tx.nodes.add({
      id: nodeId('n3'),
      type: 'task',
      position: { x: 320, y: 240 },
      size: { width: 120, height: 60 },
      data: null,
    });
    tx.edges.add({
      id: edgeId('e1'),
      type: 'flow',
      source: { nodeId: nodeId('n1'), portId: 'out' },
      target: { nodeId: nodeId('n2'), portId: 'in' },
      data: null,
    });
  });

  const viewportUpdates: SessionSnapshot['viewport'][] = [];
  let lastViewport = session.getSnapshot().viewport;
  session.subscribe(() => {
    const next = session.getSnapshot().viewport;
    if (next.x !== lastViewport.x || next.y !== lastViewport.y || next.zoom !== lastViewport.zoom) {
      lastViewport = next;
      viewportUpdates.push(next);
    }
  });

  return {
    host,
    renderer,
    kernel,
    session,
    tools,
    events,
    viewportUpdates,
    interactionInstallation: installations[6]!,
  };
}

test('two-finger touch pinch previews zoom + pan around midpoint via ViewportPanInteractionProjection and commits once on lift', async () => {
  const { host, renderer, session, viewportUpdates } = await setupRuntime({
    touchGestures: true,
    minZoom: 0.5,
    maxZoom: 3,
  });
  try {
    renderer.emit(renderer.pointer('pointer.down', 1, { x: 100, y: 100 }));
    renderer.emit(renderer.pointer('pointer.down', 2, { x: 200, y: 100 }));
    expect(renderer.capturedPointers).toEqual(new Set([1, 2]));
    expect(viewportUpdates).toHaveLength(0);

    // Spread from distance 100 (midpoint 150,100) to distance 200 (midpoint 170,120) -> zoom 2, world(150,100) -> screen(170,120).
    renderer.emit(renderer.pointer('pointer.move', 1, { x: 70, y: 120 }));
    renderer.emit(renderer.pointer('pointer.move', 2, { x: 270, y: 120 }));
    expect(renderer.interaction).toEqual({
      type: 'viewport-pan',
      baseViewport: { x: 0, y: 0, zoom: 1 },
      viewport: { x: -130, y: -80, zoom: 2 },
    });
    expect(viewportUpdates).toHaveLength(0);

    // Spread past maxZoom (distance 500 -> raw zoom 5 clamped to 3, midpoint stays 170,120).
    renderer.emit(renderer.pointer('pointer.move', 2, { x: 570, y: 120 }));
    expect(renderer.interaction).toEqual({
      type: 'viewport-pan',
      baseViewport: { x: 0, y: 0, zoom: 1 },
      viewport: { x: -130, y: -180, zoom: 3 },
    });

    // Release one finger -> commits once, clears projection, and releases both captured pointers.
    renderer.emit(renderer.pointer('pointer.up', 1, { x: 70, y: 120 }));
    expect(renderer.interaction).toBeNull();
    expect(renderer.capturedPointers.size).toBe(0);
    expect(viewportUpdates).toEqual([{ x: -130, y: -180, zoom: 3 }]);
    expect(session.getSnapshot().viewport).toEqual({ x: -130, y: -180, zoom: 3 });

    // Remaining finger trailing move and lift do not mutate viewport or selection.
    renderer.emit(renderer.pointer('pointer.move', 2, { x: 500, y: 140 }));
    renderer.emit(renderer.pointer('pointer.up', 2, { x: 500, y: 140 }));
    expect(viewportUpdates).toHaveLength(1);
    expect(session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });
  } finally {
    await host.dispose();
  }
});

test('single touch within dragThreshold upgrades seamlessly to pinch without triggering click selection', async () => {
  const { host, renderer, session } = await setupRuntime({ touchGestures: true, dragThreshold: 8 });
  try {
    renderer.hitResolver = (point) => ({
      type: 'node',
      nodeId: nodeId('n1'),
      worldPoint: point,
    });
    // Start with n2 selected so we also verify existing selection is preserved untouched.
    session.setSelection({ nodeIds: [nodeId('n2')], edgeIds: [] });

    // Finger 1 lands on unselected n1 and moves 3px (< dragThreshold 8).
    renderer.emit(renderer.pointer('pointer.down', 10, { x: 120, y: 120 }));
    expect(session.getSnapshot().selection).toEqual({ nodeIds: [nodeId('n2')], edgeIds: [] });
    renderer.emit(renderer.pointer('pointer.move', 10, { x: 123, y: 120 }));
    expect(renderer.interaction).toBeNull();

    // Finger 2 lands -> upgrades to pinch from finger 1's current position (123, 120) and finger 2 (223, 120).
    renderer.emit(renderer.pointer('pointer.down', 11, { x: 223, y: 120 }));
    expect(renderer.capturedPointers).toEqual(new Set([10, 11]));
    // Move both fingers by (+20, +10) with same distance 100 -> pure pan (+20, +10) at zoom 1.
    renderer.emit(renderer.pointer('pointer.move', 10, { x: 143, y: 130 }));
    renderer.emit(renderer.pointer('pointer.move', 11, { x: 243, y: 130 }));
    expect(renderer.interaction).toEqual({
      type: 'viewport-pan',
      baseViewport: { x: 0, y: 0, zoom: 1 },
      viewport: { x: 20, y: 10, zoom: 1 },
    });

    renderer.emit(renderer.pointer('pointer.up', 11, { x: 243, y: 130 }));
    renderer.emit(renderer.pointer('pointer.up', 10, { x: 143, y: 130 }));
    expect(session.getSnapshot().viewport).toEqual({ x: 20, y: 10, zoom: 1 });
    // Selection was NEVER changed to n1!
    expect(session.getSnapshot().selection).toEqual({ nodeIds: [nodeId('n2')], edgeIds: [] });
  } finally {
    await host.dispose();
  }
});

test('third touch pointer during pinch is ignored safely without disturbing active pointer captures', async () => {
  const { host, renderer, session, events } = await setupRuntime({ touchGestures: true });
  try {
    renderer.emit(renderer.pointer('pointer.down', 1, { x: 100, y: 100 }));
    renderer.emit(renderer.pointer('pointer.down', 2, { x: 200, y: 100 }));
    renderer.emit(renderer.pointer('pointer.move', 2, { x: 300, y: 100 }));

    // Third finger arrives -> rejected, NOT captured, active captures {1, 2} stay intact.
    renderer.emit(renderer.pointer('pointer.down', 3, { x: 50, y: 50 }));
    expect(renderer.capturedPointers).toEqual(new Set([1, 2]));
    expect(events).toContainEqual(
      expect.objectContaining({
        name: interactionDiagnosticEvents.pointerRejected,
        attributes: { inputType: 'pointer.down', gestureType: 'viewport-pinch', reason: 'additional-pointer' },
      }),
    );
    renderer.emit(renderer.pointer('pointer.move', 3, { x: 10, y: 10 }));
    renderer.emit(renderer.pointer('pointer.up', 3, { x: 10, y: 10 }));
    expect(renderer.capturedPointers).toEqual(new Set([1, 2]));

    // Pinch finishes normally.
    renderer.emit(renderer.pointer('pointer.up', 2, { x: 300, y: 100 }));
    renderer.emit(renderer.pointer('pointer.up', 1, { x: 100, y: 100 }));
    expect(renderer.capturedPointers.size).toBe(0);
    expect(session.getSnapshot().viewport.zoom).toBe(2);
  } finally {
    await host.dispose();
  }
});

test('pointer.cancel and plugin disposal release all captured pinch pointers and restore committed viewport', async () => {
  // Part A: pointer.cancel
  const runA = await setupRuntime({ touchGestures: true });
  try {
    runA.renderer.emit(runA.renderer.pointer('pointer.down', 1, { x: 100, y: 100 }));
    runA.renderer.emit(runA.renderer.pointer('pointer.down', 2, { x: 200, y: 100 }));
    runA.renderer.emit(runA.renderer.pointer('pointer.move', 2, { x: 300, y: 100 }));
    expect(runA.renderer.interaction?.type).toBe('viewport-pan');

    runA.renderer.emit(runA.renderer.pointer('pointer.cancel', 2, { x: 300, y: 100 }));
    expect(runA.renderer.interaction).toBeNull();
    expect(runA.renderer.capturedPointers.size).toBe(0);
    expect(runA.session.getSnapshot().viewport).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(runA.viewportUpdates).toHaveLength(0);
    expect(runA.events).toContainEqual(
      expect.objectContaining({
        name: interactionDiagnosticEvents.gestureCancelled,
        attributes: { gestureType: 'viewport-pinch', reason: 'pointer-cancel' },
      }),
    );

    // Remaining pointer 1 trailing events are ignored cleanly.
    runA.renderer.emit(runA.renderer.pointer('pointer.move', 1, { x: 150, y: 150 }));
    runA.renderer.emit(runA.renderer.pointer('pointer.up', 1, { x: 150, y: 150 }));
    expect(runA.session.getSnapshot().viewport).toEqual({ x: 0, y: 0, zoom: 1 });
  } finally {
    await runA.host.dispose();
  }

  // Part B: plugin disposal during active pinch
  const runB = await setupRuntime({ touchGestures: true });
  try {
    runB.renderer.emit(runB.renderer.pointer('pointer.down', 4, { x: 100, y: 100 }));
    runB.renderer.emit(runB.renderer.pointer('pointer.down', 5, { x: 200, y: 100 }));
    runB.renderer.emit(runB.renderer.pointer('pointer.move', 5, { x: 300, y: 100 }));
    expect(runB.renderer.capturedPointers).toEqual(new Set([4, 5]));
    expect(runB.renderer.interaction?.type).toBe('viewport-pan');

    await runB.interactionInstallation.dispose();
    expect(runB.renderer.interaction).toBeNull();
    expect(runB.renderer.capturedPointers.size).toBe(0);
    expect(runB.session.getSnapshot().viewport).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(runB.events).toContainEqual(
      expect.objectContaining({
        name: interactionDiagnosticEvents.gestureCancelled,
        attributes: { gestureType: 'viewport-pinch', reason: 'lifecycle' },
      }),
    );
  } finally {
    await runB.host.dispose();
  }
});

test('touchGestures enables single-finger touch and pen node drag, connection, and edge reconnection while default keeps rejecting touch/pen connection', async () => {
  for (const pointerType of ['touch', 'pen'] as const) {
    const { host, renderer, kernel, session } = await setupRuntime({ touchGestures: true });
    try {
      // 1. Tap selects node, drag moves node
      renderer.hitResolver = (point) => ({ type: 'node', nodeId: nodeId('n1'), worldPoint: point });
      renderer.emit(renderer.pointer('pointer.down', 1, { x: 120, y: 120 }, { pointerType }));
      renderer.emit(renderer.pointer('pointer.move', 1, { x: 150, y: 140 }, { pointerType }));
      renderer.emit(renderer.pointer('pointer.up', 1, { x: 150, y: 140 }, { pointerType }));
      expect(kernel.read().query.getNode(nodeId('n1'))?.position).toEqual({ x: 130, y: 120 });
      expect(session.getSnapshot().selection.nodeIds).toEqual([nodeId('n1')]);

      // 2. Connection from port n1:out to n3:in
      renderer.hitResolver = (point) =>
        point.x < 250
          ? { type: 'port', nodeId: nodeId('n1'), portId: 'out', role: 'source', worldPoint: point }
          : { type: 'port', nodeId: nodeId('n3'), portId: 'in', role: 'target', worldPoint: point };
      renderer.emit(renderer.pointer('pointer.down', 2, { x: 220, y: 150 }, { pointerType }));
      expect(renderer.interaction?.type).toBe('connection-preview');
      renderer.emit(renderer.pointer('pointer.move', 2, { x: 320, y: 270 }, { pointerType }));
      renderer.emit(renderer.pointer('pointer.up', 2, { x: 320, y: 270 }, { pointerType }));
      expect(kernel.read().snapshot.edges).toHaveLength(2);

      // 3. Reconnect e1 target from n2:in to n3:in
      renderer.hitResolver = (point) =>
        point.y < 180
          ? { type: 'edge-endpoint', edgeId: edgeId('e1'), endpoint: 'target', worldPoint: point }
          : { type: 'port', nodeId: nodeId('n3'), portId: 'in', role: 'target', worldPoint: point };
      renderer.emit(renderer.pointer('pointer.down', 3, { x: 320, y: 130 }, { pointerType }));
      expect(renderer.interaction?.type).toBe('edge-reconnection');
      renderer.emit(renderer.pointer('pointer.move', 3, { x: 320, y: 270 }, { pointerType }));
      renderer.emit(renderer.pointer('pointer.up', 3, { x: 320, y: 270 }, { pointerType }));
      expect(kernel.read().query.getEdge(edgeId('e1'))?.target).toEqual({ nodeId: nodeId('n3'), portId: 'in' });
    } finally {
      await host.dispose();
    }
  }

  // Default (touchGestures omitted / false) keeps rejecting touch/pen connections, edge reconnections, and two-finger pinch,
  // and keeps immediate touch selection on pointer.down.
  for (const pointerType of ['touch', 'pen'] as const) {
    const { host, renderer, kernel, session, events } = await setupRuntime();
    try {
      renderer.hitResolver = (point) => ({
        type: 'port',
        nodeId: nodeId('n1'),
        portId: 'out',
        role: 'source',
        worldPoint: point,
      });
      renderer.emit(renderer.pointer('pointer.down', 1, { x: 220, y: 150 }, { pointerType }));
      expect(renderer.interaction).toBeNull();
      expect(events).toContainEqual(
        expect.objectContaining({
          name: interactionDiagnosticEvents.inputRejected,
          attributes: { inputType: 'pointer.down', gestureType: 'connection', reason: 'unsupported-pointer' },
        }),
      );

      renderer.hitResolver = (point) => ({
        type: 'edge-endpoint',
        edgeId: edgeId('e1'),
        endpoint: 'target',
        worldPoint: point,
      });
      renderer.emit(renderer.pointer('pointer.down', 2, { x: 320, y: 130 }, { pointerType }));
      expect(renderer.interaction).toBeNull();
      expect(events).toContainEqual(
        expect.objectContaining({
          name: interactionDiagnosticEvents.inputRejected,
          attributes: { inputType: 'pointer.down', gestureType: 'edge-reconnection', reason: 'unsupported-pointer' },
        }),
      );

      if (pointerType === 'touch') {
        renderer.hitResolver = (point) => ({ type: 'canvas', worldPoint: point });
        renderer.emit(renderer.pointer('pointer.down', 10, { x: 100, y: 100 }, { pointerType: 'touch' }));
        renderer.emit(renderer.pointer('pointer.down', 11, { x: 200, y: 100 }, { pointerType: 'touch' }));
        expect(renderer.capturedPointers).toEqual(new Set([10]));
        expect(events).toContainEqual(
          expect.objectContaining({
            name: interactionDiagnosticEvents.pointerRejected,
            attributes: { inputType: 'pointer.down', gestureType: 'box-selection', reason: 'additional-pointer' },
          }),
        );
        renderer.emit(renderer.pointer('pointer.up', 10, { x: 100, y: 100 }, { pointerType: 'touch' }));
        renderer.emit(renderer.pointer('pointer.up', 11, { x: 200, y: 100 }, { pointerType: 'touch' }));

        // Immediate touch selection on pointer.down remains backward-compatible when touchGestures is false.
        renderer.hitResolver = (point) => ({ type: 'node', nodeId: nodeId('n1'), worldPoint: point });
        renderer.emit(renderer.pointer('pointer.down', 12, { x: 120, y: 120 }, { pointerType: 'touch' }));
        expect(session.getSnapshot().selection.nodeIds).toEqual([nodeId('n1')]);
        renderer.emit(renderer.pointer('pointer.up', 12, { x: 120, y: 120 }, { pointerType: 'touch' }));
      }
      expect(kernel.read().snapshot.edges).toHaveLength(1);
    } finally {
      await host.dispose();
    }
  }
});

test('wheelMode pan-and-pinch pans on plain wheel and zooms around pointer with default prevention on ctrl+wheel', async () => {
  const { host, renderer, session } = await setupRuntime({
    wheelMode: 'pan-and-pinch',
    wheelZoomSensitivity: 0.01,
    minZoom: 0.25,
    maxZoom: 4,
  });
  try {
    // Plain wheel pans viewport by (-deltaX, -deltaY) without forcing preventDefault disposition.
    const panResult = renderer.emit(renderer.wheel({ x: 200, y: 150 }, 30, 45, noModifiers));
    expect(panResult.immediateDisposition).toBeUndefined();
    expect(session.getSnapshot().viewport).toEqual({ x: -30, y: -45, zoom: 1 });

    // Zero delta plain wheel is a no-op.
    const beforeZero = session.getSnapshot();
    renderer.emit(renderer.wheel({ x: 200, y: 150 }, 0, 0, noModifiers));
    expect(session.getSnapshot()).toBe(beforeZero);

    // Ctrl+wheel zooms around pointer AND returns synchronous prevent disposition to block browser page zoom.
    const screenPoint = { x: 200, y: 150 };
    const worldBefore = {
      x: (screenPoint.x - -30) / 1,
      y: (screenPoint.y - -45) / 1,
    };
    const pinchResult = renderer.emit(renderer.wheel(screenPoint, 0, -50, ctrlModifiers));
    expect(pinchResult.immediateDisposition).toEqual({ defaultAction: 'prevent' });
    const afterZoom = session.getSnapshot().viewport;
    expect(afterZoom.zoom).toBeCloseTo(Math.exp(0.5), 12);
    // Anchor world point stays pinned to screenPoint.
    expect(worldBefore.x * afterZoom.zoom + afterZoom.x).toBeCloseTo(screenPoint.x, 10);
    expect(worldBefore.y * afterZoom.zoom + afterZoom.y).toBeCloseTo(screenPoint.y, 10);

    // Default wheelMode ('zoom') does not prevent ctrl+wheel via select-mode disposition and zooms on plain wheel.
    const defaultRun = await setupRuntime();
    try {
      const zoomRes = defaultRun.renderer.emit(defaultRun.renderer.wheel({ x: 100, y: 100 }, 0, -100, noModifiers));
      expect(zoomRes.immediateDisposition).toBeUndefined();
      expect(defaultRun.session.getSnapshot().viewport.zoom).toBeGreaterThan(1);
    } finally {
      await defaultRun.host.dispose();
    }
  } finally {
    await host.dispose();
  }
});

test('pinch edge cases: active drag blocks second finger, mixed pointerTypes do not pinch, stale viewport cancels cleanly, capture failure cleans up first finger, and single touch tap still selects', async () => {
  // 1. Once a single-finger touch drag crosses dragThreshold, a second touch is rejected as additional-pointer.
  const run1 = await setupRuntime({ touchGestures: true, dragThreshold: 4 });
  try {
    run1.renderer.hitResolver = (point) => ({ type: 'node', nodeId: nodeId('n1'), worldPoint: point });
    run1.renderer.emit(run1.renderer.pointer('pointer.down', 1, { x: 120, y: 120 }));
    run1.renderer.emit(run1.renderer.pointer('pointer.move', 1, { x: 140, y: 120 }));
    expect(run1.renderer.interaction?.type).toBe('node-drag');

    run1.renderer.emit(run1.renderer.pointer('pointer.down', 2, { x: 240, y: 120 }));
    expect(run1.renderer.capturedPointers).toEqual(new Set([1]));
    expect(run1.renderer.interaction?.type).toBe('node-drag');
    expect(run1.events).toContainEqual(
      expect.objectContaining({
        name: interactionDiagnosticEvents.pointerRejected,
        attributes: { inputType: 'pointer.down', gestureType: 'node-drag', reason: 'additional-pointer' },
      }),
    );
    run1.renderer.emit(run1.renderer.pointer('pointer.up', 1, { x: 140, y: 120 }));
    expect(run1.kernel.read().query.getNode(nodeId('n1'))?.position).toEqual({ x: 120, y: 100 });
  } finally {
    await run1.host.dispose();
  }

  // 2. Mixed pointer types (mouse+touch or touch+pen) do not upgrade to pinch; single touch tap selects hit node/edge.
  const run2 = await setupRuntime({ touchGestures: true });
  try {
    run2.renderer.emit(run2.renderer.pointer('pointer.down', 1, { x: 50, y: 50 }, { pointerType: 'mouse' }));
    run2.renderer.emit(run2.renderer.pointer('pointer.down', 2, { x: 150, y: 50 }, { pointerType: 'touch' }));
    expect(run2.renderer.capturedPointers).toEqual(new Set([1]));
    run2.renderer.emit(run2.renderer.pointer('pointer.up', 1, { x: 50, y: 50 }, { pointerType: 'mouse' }));
    run2.renderer.emit(run2.renderer.pointer('pointer.up', 2, { x: 150, y: 50 }, { pointerType: 'touch' }));

    // Single touch tap on unselected node selects it on pointer.up.
    run2.renderer.hitResolver = (point) => ({ type: 'node', nodeId: nodeId('n1'), worldPoint: point });
    run2.renderer.emit(run2.renderer.pointer('pointer.down', 3, { x: 120, y: 120 }, { pointerType: 'touch' }));
    expect(run2.session.getSnapshot().selection.nodeIds).toEqual([]);
    run2.renderer.emit(run2.renderer.pointer('pointer.up', 3, { x: 121, y: 120 }, { pointerType: 'touch' }));
    expect(run2.session.getSnapshot().selection.nodeIds).toEqual([nodeId('n1')]);
  } finally {
    await run2.host.dispose();
  }

  // 3. External session.setViewport during active pinch cancels as stale and releases both captures;
  //    capturePointer failure on second finger releases first finger cleanly; zero distance clamps to minZoom.
  const run3 = await setupRuntime({ touchGestures: true, minZoom: 0.5, maxZoom: 4 });
  try {
    run3.renderer.emit(run3.renderer.pointer('pointer.down', 1, { x: 100, y: 100 }));
    run3.renderer.emit(run3.renderer.pointer('pointer.down', 2, { x: 200, y: 100 }));
    // Collapse fingers to exact coincidence -> clamps cleanly to minZoom (0.5), no NaN.
    run3.renderer.emit(run3.renderer.pointer('pointer.move', 2, { x: 100, y: 100 }));
    expect(run3.renderer.interaction).toEqual({
      type: 'viewport-pan',
      baseViewport: { x: 0, y: 0, zoom: 1 },
      viewport: { x: 25, y: 50, zoom: 0.5 },
    });

    run3.session.setViewport({ x: 10, y: 20, zoom: 1.5 });
    expect(run3.renderer.interaction).toBeNull();
    expect(run3.renderer.capturedPointers.size).toBe(0);
    expect(run3.events).toContainEqual(
      expect.objectContaining({
        name: interactionDiagnosticEvents.gestureCancelled,
        attributes: { gestureType: 'viewport-pinch', reason: 'stale' },
      }),
    );

    // Second finger capture failure cancels first finger and releases its capture.
    run3.renderer.failCapturePointerId = 20;
    run3.renderer.emit(run3.renderer.pointer('pointer.down', 19, { x: 100, y: 100 }));
    expect(run3.renderer.capturedPointers).toEqual(new Set([19]));
    expect(() => run3.renderer.emit(run3.renderer.pointer('pointer.down', 20, { x: 200, y: 100 }))).toThrow(
      'Simulated capture failure for pointer 20',
    );
    expect(run3.renderer.capturedPointers.size).toBe(0);
  } finally {
    await run3.host.dispose();
  }
});

test('pointer ID reuse after uncaptured lift outside canvas does not wedge subsequent gestures', async () => {
  const { host, renderer, kernel, session } = await setupRuntime({ touchGestures: true });
  try {
    // 1. Pinch ends on finger 1 lift; finger 2 (id=2) is lifted outside canvas (no pointer.up received).
    renderer.emit(renderer.pointer('pointer.down', 1, { x: 100, y: 100 }));
    renderer.emit(renderer.pointer('pointer.down', 2, { x: 200, y: 100 }));
    renderer.emit(renderer.pointer('pointer.move', 2, { x: 300, y: 100 }));
    renderer.emit(renderer.pointer('pointer.up', 1, { x: 100, y: 100 }));
    expect(session.getSnapshot().viewport.zoom).toBe(2);

    // Next gesture reuses pointerId=2 immediately (drag n1) without an intervening pointer.up for id=2.
    renderer.hitResolver = (point) => ({ type: 'node', nodeId: nodeId('n1'), worldPoint: point });
    renderer.emit(renderer.pointer('pointer.down', 2, { x: 120, y: 120 }));
    renderer.emit(renderer.pointer('pointer.move', 2, { x: 160, y: 140 }));
    renderer.emit(renderer.pointer('pointer.up', 2, { x: 160, y: 140 }));
    expect(kernel.read().query.getNode(nodeId('n1'))?.position).toEqual({ x: 120, y: 110 });

    // 2. Rejected third pointer (id=3) lifted outside canvas (no pointer.up received) must not poison reuse of id=3.
    renderer.hitResolver = (point) => ({ type: 'canvas', worldPoint: point });
    renderer.emit(renderer.pointer('pointer.down', 1, { x: 100, y: 100 }));
    renderer.emit(renderer.pointer('pointer.down', 2, { x: 200, y: 100 }));
    renderer.emit(renderer.pointer('pointer.down', 3, { x: 50, y: 50 }));
    renderer.emit(renderer.pointer('pointer.cancel', 1, { x: 100, y: 100 }));

    // Reusing id=3 and id=2 in a fresh pinch works and commits cleanly.
    const beforeZoom = session.getSnapshot().viewport.zoom;
    renderer.emit(renderer.pointer('pointer.down', 3, { x: 100, y: 100 }));
    renderer.emit(renderer.pointer('pointer.down', 2, { x: 200, y: 100 }));
    renderer.emit(renderer.pointer('pointer.move', 2, { x: 250, y: 100 }));
    renderer.emit(renderer.pointer('pointer.up', 3, { x: 100, y: 100 }));
    expect(session.getSnapshot().viewport.zoom).toBeCloseTo(beforeZoom * 1.5, 10);
  } finally {
    await host.dispose();
  }
});

test('pinch supports coincident start points, non-1 initial zoom, tool-switch cancel, and wheelMode respects active gestures and custom tools', async () => {
  const { host, renderer, session, tools, events } = await setupRuntime({
    touchGestures: true,
    wheelMode: 'pan-and-pinch',
    minZoom: 0.25,
    maxZoom: 4,
  });
  try {
    // Non-1 initial zoom + non-zero viewport offset pinch keeps world midpoint pinned.
    session.setViewport({ x: 50, y: -30, zoom: 2 });
    renderer.emit(renderer.pointer('pointer.down', 1, { x: 150, y: 170 }));
    renderer.emit(renderer.pointer('pointer.down', 2, { x: 250, y: 170 }));
    const startWorldMid = { x: (200 - 50) / 2, y: (170 - -30) / 2 };
    renderer.emit(renderer.pointer('pointer.move', 1, { x: 120, y: 190 }));
    renderer.emit(renderer.pointer('pointer.move', 2, { x: 320, y: 190 }));
    const projected = renderer.interaction;
    expect(projected?.type).toBe('viewport-pan');
    if (projected?.type === 'viewport-pan') {
      expect(projected.viewport.zoom).toBe(4);
      expect(startWorldMid.x * projected.viewport.zoom + projected.viewport.x).toBeCloseTo(220, 10);
      expect(startWorldMid.y * projected.viewport.zoom + projected.viewport.y).toBeCloseTo(190, 10);
    }

    // Active gesture blocks pan-and-pinch wheel pan/zoom while ctrl+wheel still prevents browser page zoom.
    const ctrlDuringPinch = renderer.emit(renderer.wheel({ x: 200, y: 170 }, 0, -40, ctrlModifiers));
    expect(ctrlDuringPinch.immediateDisposition).toEqual({ defaultAction: 'prevent' });
    expect(events).toContainEqual(
      expect.objectContaining({
        name: interactionDiagnosticEvents.inputRejected,
        attributes: { inputType: 'wheel', gestureType: 'viewport-pinch', reason: 'active-gesture' },
      }),
    );

    // Switching to a custom tool mid-pinch cancels pinch, releases both captured pointers, and restores viewport.
    const toolWheelEvents: WheelInput[] = [];
    const toolRegistration = tools.register({
      id: 'custom-tool',
      onInput(input) {
        if (input.type === 'wheel') toolWheelEvents.push(input);
      },
    });
    tools.setActiveTool('custom-tool');
    expect(renderer.interaction).toBeNull();
    expect(renderer.capturedPointers.size).toBe(0);
    expect(session.getSnapshot().viewport).toEqual({ x: 50, y: -30, zoom: 2 });

    // Custom tool owns wheel input and disposition while active.
    const customWheel = renderer.emit(renderer.wheel({ x: 200, y: 170 }, 20, 30, ctrlModifiers));
    expect(customWheel.immediateDisposition).toBeUndefined();
    expect(toolWheelEvents).toHaveLength(1);
    expect(session.getSnapshot().viewport).toEqual({ x: 50, y: -30, zoom: 2 });
    toolRegistration.dispose();

    // Coincident start points (startDistance === 0) pan cleanly without NaN/Infinity zoom.
    session.setViewport({ x: 0, y: 0, zoom: 1 });
    renderer.emit(renderer.pointer('pointer.down', 10, { x: 100, y: 100 }));
    renderer.emit(renderer.pointer('pointer.down', 11, { x: 100, y: 100 }));
    renderer.emit(renderer.pointer('pointer.move', 10, { x: 130, y: 120 }));
    renderer.emit(renderer.pointer('pointer.move', 11, { x: 150, y: 120 }));
    expect(renderer.interaction).toEqual({
      type: 'viewport-pan',
      baseViewport: { x: 0, y: 0, zoom: 1 },
      viewport: { x: 40, y: 20, zoom: 1 },
    });
    renderer.emit(renderer.pointer('pointer.up', 10, { x: 130, y: 120 }));
    expect(session.getSnapshot().viewport).toEqual({ x: 40, y: 20, zoom: 1 });
  } finally {
    await host.dispose();
  }
});
