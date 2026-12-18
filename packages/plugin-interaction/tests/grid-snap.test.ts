import { expect, test } from 'bun:test';

import type { DiagnosticEvent, DiagnosticFault } from '@nodebraid/diagnostics';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import { nodeId, type Point } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import {
  historyPlugin,
  historyService,
  redoCommand,
  undoCommand,
  type HistoryService,
} from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService, type Viewport } from '@nodebraid/plugin-session';
import type {
  CanvasRenderer,
  HitResult,
  RendererInput,
  RendererInputListener,
  ScreenPoint,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  gridSnapService,
  interactionPlugin,
  type GridSnap,
  type GridSnapService,
  type InteractionConfig,
} from '../src';

const alphaId = nodeId('alpha');
const betaId = nodeId('beta');

test('free drag preserves exact world coordinates when grid snap is disabled by default', async () => {
  const f = await activateFixture();
  try {
    expect(f.gridSnap.getSnapshot()).toEqual({ enabled: false });
    f.session.setViewport({ x: 40, y: -20, zoom: 2 });

    // Start at world (85, 103), drag screen (+26, +18) => world delta (+13, +9) => target (98, 112).
    f.dragNode(alphaId, { x: 230, y: 210 }, { x: 256, y: 228 });
    expect(f.lastNodeDragPositions()).toEqual([{ nodeId: alphaId, position: { x: 98, y: 112 } }]);

    f.renderer.pointer('pointer.up', { x: 256, y: 228 });
    await nextTask();
    expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 98, y: 112 });
  } finally {
    await f.host.dispose();
  }
});

test('single-node drag snaps world coordinates consistently between preview and commit across zoom and pan', async () => {
  const f = await activateFixture();
  try {
    f.gridSnap.set({ enabled: true, step: 16 });
    expect(f.gridSnap.getSnapshot()).toEqual({ enabled: true, step: 16 });

    // Zoomed in (2x) and panned (40, -20):
    // alpha starts at (85, 103). Screen (230, 210) -> (256, 228) is world delta (+13, +9).
    // Raw target = (98, 112) -> snapped to step 16 = (96, 112).
    f.session.setViewport({ x: 40, y: -20, zoom: 2 });
    f.dragNode(alphaId, { x: 230, y: 210 }, { x: 256, y: 228 });
    expect(f.lastNodeDragPositions()).toEqual([{ nodeId: alphaId, position: { x: 96, y: 112 } }]);
    expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 85, y: 103 });

    f.renderer.pointer('pointer.up', { x: 256, y: 228 });
    await nextTask();
    expect(f.renderer.projections.at(-1)).toBeNull();
    expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 96, y: 112 });

    // Zoomed out (0.5x) and panned (-30, 50):
    // alpha starts at (96, 112). Screen (20, 100) -> (35, 113) is screen delta (+15, +13), world delta (+30, +26).
    // Raw target = (126, 138) -> snapped to step 16 = (128, 144).
    f.session.setViewport({ x: -30, y: 50, zoom: 0.5 });
    f.dragNode(alphaId, { x: 20, y: 100 }, { x: 35, y: 113 });
    expect(f.lastNodeDragPositions()).toEqual([{ nodeId: alphaId, position: { x: 128, y: 144 } }]);

    f.renderer.pointer('pointer.up', { x: 35, y: 113 });
    await nextTask();
    expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 128, y: 144 });

    // Turning snap off restores free drag on the next drag.
    f.gridSnap.set({ enabled: false });
    expect(f.gridSnap.getSnapshot()).toEqual({ enabled: false });
    f.dragNode(alphaId, { x: 35, y: 113 }, { x: 40, y: 116 });
    expect(f.lastNodeDragPositions()).toEqual([{ nodeId: alphaId, position: { x: 138, y: 150 } }]);
    f.renderer.pointer('pointer.up', { x: 40, y: 116 });
    await nextTask();
    expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 138, y: 150 });
  } finally {
    await f.host.dispose();
  }
});

test('initial InteractionConfig gridSnap activates enabled snapping and normalizes negative zero', async () => {
  const f = await activateFixture({ gridSnap: { enabled: true, step: 16 } });
  try {
    expect(f.gridSnap.getSnapshot()).toEqual({ enabled: true, step: 16 });
    // alpha at (85, 103). Drag world delta (-88, -113) => raw (-3, -10) => snapped (+0, -16).
    f.dragNode(alphaId, { x: 100, y: 120 }, { x: 12, y: 7 });
    const preview = f.lastNodeDragPositions();
    expect(preview).toEqual([{ nodeId: alphaId, position: { x: 0, y: -16 } }]);
    expect(Object.is(preview[0]!.position.x, 0)).toBe(true);

    f.renderer.pointer('pointer.up', { x: 12, y: 7 });
    await nextTask();
    const committed = f.kernel.read().query.getNode(alphaId)?.position;
    expect(committed).toEqual({ x: 0, y: -16 });
    expect(Object.is(committed?.x, 0)).toBe(true);
  } finally {
    await f.host.dispose();
  }
});

test('gridSnapService notifies subscribers, validates inputs once, isolates listener faults, and guards disposal', async () => {
  const f = await activateFixture();
  try {
    const snapshots: GridSnap[] = [];
    const unsubscribe = f.gridSnap.subscribe(() => {
      snapshots.push(f.gridSnap.getSnapshot());
    });
    const listenerError = new Error('grid snap subscriber failed');
    const stopFaulty = f.gridSnap.subscribe(() => {
      throw listenerError;
    });

    f.gridSnap.set({ enabled: false });
    expect(snapshots).toEqual([]);

    let enabledReads = 0;
    let stepReads = 0;
    const singleReadInput: GridSnap = {
      get enabled(): true {
        enabledReads += 1;
        return true;
      },
      get step() {
        stepReads += 1;
        return stepReads === 1 ? 16 : -99;
      },
    };
    f.gridSnap.set(singleReadInput);
    expect(enabledReads).toBe(1);
    expect(stepReads).toBe(1);
    expect(f.gridSnap.getSnapshot()).toEqual({ enabled: true, step: 16 });
    expect(Object.isFrozen(f.gridSnap.getSnapshot())).toBe(true);
    expect(snapshots).toEqual([{ enabled: true, step: 16 }]);
    expect(f.faults).toHaveLength(1);
    expect(f.faults[0]?.event.name).toBe('nodebraid.plugin.interaction.grid-snap.fault');
    expect(f.faults[0]?.error).toBe(listenerError);

    stopFaulty();
    f.gridSnap.set({ enabled: true, step: 16 });
    expect(snapshots).toHaveLength(1);

    for (const invalid of [
      null,
      undefined,
      [],
      { enabled: 'true', step: 16 },
      { enabled: false, step: 16 },
      { enabled: false, unexpected: true },
      { enabled: true },
      { enabled: true, step: 0 },
      { enabled: true, step: -16 },
      { enabled: true, step: Number.NaN },
      { enabled: true, step: Number.POSITIVE_INFINITY },
      { enabled: true, step: '16' },
      { enabled: true, step: 16, unexpected: true },
    ]) {
      expect(() => f.gridSnap.set(invalid as never)).toThrow(
        expect.objectContaining({ domain: 'interaction', code: 'INVALID_GRID_SNAP' }),
      );
    }
    expect(f.gridSnap.getSnapshot()).toEqual({ enabled: true, step: 16 });
    expect(() => f.gridSnap.subscribe(null as never)).toThrow(TypeError);

    unsubscribe();
    await f.interaction.dispose();
    expect(() => f.gridSnap.getSnapshot()).toThrow(
      expect.objectContaining({ domain: 'interaction', code: 'GRID_SNAP_DISPOSED' }),
    );
    expect(() => f.gridSnap.subscribe(() => undefined)).toThrow(
      expect.objectContaining({ domain: 'interaction', code: 'GRID_SNAP_DISPOSED' }),
    );
    expect(() => f.gridSnap.set({ enabled: false })).toThrow(
      expect.objectContaining({ domain: 'interaction', code: 'GRID_SNAP_DISPOSED' }),
    );
  } finally {
    await f.host.dispose();
  }
});

test('multi-select drag uses the dragged node as snap anchor, preserves relative offsets, and undoes in one step', async () => {
  const f = await activateFixture({ gridSnap: { enabled: true, step: 16 } });
  try {
    // alpha=(85, 103), beta=(150, 140), relative offset beta - alpha = (65, 37).
    f.session.setSelection({ nodeIds: [alphaId, betaId], edgeIds: [] });
    f.session.setViewport({ x: -24, y: 36, zoom: 1.5 });
    const revisionBefore = f.kernel.read().snapshot.revision;

    // Drag beta (non-first canonical ID) by world delta (+11, -10) => screen delta (+16.5, -15).
    // Raw beta = (161, 130) -> snapped (160, 128), delta = (+10, -12) -> alpha = (95, 91).
    f.dragNode(betaId, { x: 201, y: 246 }, { x: 217.5, y: 231 });
    expect(f.lastNodeDragPositions()).toEqual([
      { nodeId: alphaId, position: { x: 95, y: 91 } },
      { nodeId: betaId, position: { x: 160, y: 128 } },
    ]);

    f.renderer.pointer('pointer.up', { x: 217.5, y: 231 });
    await nextTask();
    expect(f.kernel.read().snapshot.revision).toBe(revisionBefore + 1);
    expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 95, y: 91 });
    expect(f.kernel.read().query.getNode(betaId)?.position).toEqual({ x: 160, y: 128 });

    // Single Undo restores both nodes in one step; single Redo reapplies both.
    await f.commands.execute(undoCommand, undefined);
    expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 85, y: 103 });
    expect(f.kernel.read().query.getNode(betaId)?.position).toEqual({ x: 150, y: 140 });
    await f.commands.execute(redoCommand, undefined);
    expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 95, y: 91 });
    expect(f.kernel.read().query.getNode(betaId)?.position).toEqual({ x: 160, y: 128 });

    // Undo back to (85, 103) and (150, 140), then drag alpha as anchor by the same world delta (+11, -10).
    // Raw alpha = (96, 93) -> snapped (96, 96), delta = (+11, -7) -> beta = (161, 133).
    await f.commands.execute(undoCommand, undefined);
    f.session.setSelection({ nodeIds: [alphaId, betaId], edgeIds: [] });
    f.dragNode(alphaId, { x: 103.5, y: 190.5 }, { x: 120, y: 175.5 });
    expect(f.lastNodeDragPositions()).toEqual([
      { nodeId: alphaId, position: { x: 96, y: 96 } },
      { nodeId: betaId, position: { x: 161, y: 133 } },
    ]);
    f.renderer.pointer('pointer.up', { x: 120, y: 175.5 });
    await nextTask();
    expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 96, y: 96 });
    expect(f.kernel.read().query.getNode(betaId)?.position).toEqual({ x: 161, y: 133 });
    await f.commands.execute(undoCommand, undefined);
    expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 85, y: 103 });
    expect(f.kernel.read().query.getNode(betaId)?.position).toEqual({ x: 150, y: 140 });
  } finally {
    await f.host.dispose();
  }
});

test('cancelling a dragged node via Escape or pointer.cancel restores original positions without committing', async () => {
  for (const reason of ['escape', 'pointer-cancel'] as const) {
    const f = await activateFixture({ gridSnap: { enabled: true, step: 16 } });
    try {
      f.session.setSelection({ nodeIds: [alphaId, betaId], edgeIds: [] });
      const before = f.kernel.read();
      const historyBefore = f.history.getSnapshot();
      f.events.length = 0;

      f.dragNode(betaId, { x: 150, y: 140 }, { x: 190, y: 180 });
      expect(f.lastNodeDragPositions()).toEqual([
        { nodeId: alphaId, position: { x: 127, y: 139 } },
        { nodeId: betaId, position: { x: 192, y: 176 } },
      ]);

      if (reason === 'escape') {
        f.renderer.key('Escape');
      } else {
        f.renderer.pointer('pointer.cancel', { x: 190, y: 180 });
      }
      expect(f.renderer.projections.at(-1)).toBeNull();
      expect(f.renderer.captured.size).toBe(0);

      // Subsequent pointer move/up after cancel must not resume or commit the drag.
      f.renderer.pointer('pointer.move', { x: 220, y: 200 });
      f.renderer.pointer('pointer.up', { x: 220, y: 200 });
      await nextTask();

      expect(f.kernel.read()).toBe(before);
      expect(f.history.getSnapshot()).toBe(historyBefore);
      expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 85, y: 103 });
      expect(f.kernel.read().query.getNode(betaId)?.position).toEqual({ x: 150, y: 140 });
      expect(
        f.events
          .filter((event) => event.name === 'nodebraid.plugin.interaction.gesture.cancelled')
          .map((event) => event.attributes),
      ).toEqual([{ gestureType: 'node-drag', reason }]);
    } finally {
      await f.host.dispose();
    }
  }
});

test('snapping back to original on-grid position commits no change and mid-drag toggles apply to the next drag', async () => {
  const f = await activateFixture({ gridSnap: { enabled: true, step: 16 } });
  try {
    // Move alpha onto the 16-grid first: (85, 103) + (+11, +9) => (96, 112).
    f.dragNode(alphaId, { x: 85, y: 103 }, { x: 96, y: 112 });
    f.renderer.pointer('pointer.up', { x: 96, y: 112 });
    await nextTask();
    expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 96, y: 112 });

    const beforeNoop = f.kernel.read();
    // Drag past threshold (+5px screen) so raw target (101, 112) snaps right back to (96, 112).
    f.dragNode(alphaId, { x: 96, y: 112 }, { x: 101, y: 112 });
    expect(f.lastNodeDragPositions()).toEqual([{ nodeId: alphaId, position: { x: 96, y: 112 } }]);
    f.renderer.pointer('pointer.up', { x: 101, y: 112 });
    await nextTask();
    expect(f.kernel.read()).toBe(beforeNoop);

    // Toggling snap off mid-drag keeps the in-flight gesture snapped, then applies free drag to the next drag.
    f.dragNode(alphaId, { x: 96, y: 112 }, { x: 109, y: 112 });
    f.gridSnap.set({ enabled: false });
    f.renderer.pointer('pointer.move', { x: 115, y: 112 });
    expect(f.lastNodeDragPositions()).toEqual([{ nodeId: alphaId, position: { x: 112, y: 112 } }]);
    f.renderer.pointer('pointer.up', { x: 115, y: 112 });
    await nextTask();
    expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 112, y: 112 });

    f.dragNode(alphaId, { x: 112, y: 112 }, { x: 117, y: 115 });
    expect(f.lastNodeDragPositions()).toEqual([{ nodeId: alphaId, position: { x: 117, y: 115 } }]);
    f.renderer.pointer('pointer.up', { x: 117, y: 115 });
    await nextTask();
    expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 117, y: 115 });
  } finally {
    await f.host.dispose();
  }
});

test('grid snap produces finite coordinates for extreme finite step and position values', async () => {
  const cases = [
    {
      name: 'tiny step 1e-308',
      base: { x: 85, y: 103 },
      delta: { x: 10, y: 10 },
      step: 1e-308,
      expected: { x: 95, y: 113 },
    },
    {
      name: 'huge step 1e308 rounding overflow',
      base: { x: 1.5e308, y: -1.6e308 },
      delta: { x: 0, y: 0 },
      step: 1e308,
      expected: { x: 1e308, y: -1e308 },
    },
    {
      name: 'huge coordinate 1e308 with fractional step 0.1',
      base: { x: 1e308, y: -1e308 },
      delta: { x: 0, y: 0 },
      step: 0.1,
      expected: { x: 1e308, y: -1e308 },
    },
  ] as const;

  for (const scenario of cases) {
    const f = await activateFixture({ gridSnap: { enabled: true, step: scenario.step } });
    try {
      f.kernel.transact((transaction) => {
        const node = transaction.query.getNode(alphaId);
        if (!node) throw new Error('Expected alpha node.');
        transaction.nodes.replace(alphaId, { ...node, position: scenario.base });
      });
      // Screen drag exceeds dragThreshold while delivering exact world delta.
      f.session.setViewport({ x: 0, y: 0, zoom: 1 });
      f.renderer.hitNode = alphaId;
      f.renderer.pointer('pointer.down', { x: 100, y: 100 });
      f.renderer.emit({
        type: 'pointer.move',
        pointerId: 1,
        pointerType: 'mouse',
        screenPoint: { x: 120, y: 120 },
        worldPoint: { x: 100 + scenario.delta.x, y: 100 + scenario.delta.y },
        button: null,
        pressedButtons: ['primary'],
        modifiers: { alt: false, control: false, meta: false, shift: false },
      });
      const preview = f.lastNodeDragPositions();
      expect(Number.isFinite(preview[0]!.position.x)).toBe(true);
      expect(Number.isFinite(preview[0]!.position.y)).toBe(true);
      expect(preview).toEqual([{ nodeId: alphaId, position: scenario.expected }]);

      f.renderer.pointer('pointer.up', { x: 120, y: 120 });
      await nextTask();
      expect(f.faults).toEqual([]);
      expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual(scenario.expected);
    } finally {
      await f.host.dispose();
    }
  }
});

test('gridSnapService delivers reentrant updates breadth-first and keeps duplicate listener unsubscriptions independent', async () => {
  const f = await activateFixture();
  try {
    const log: string[] = [];
    let triggered = false;
    const stopA = f.gridSnap.subscribe(() => {
      const current = f.gridSnap.getSnapshot();
      log.push(`A:${current.enabled ? current.step : 'off'}`);
      if (!triggered && current.enabled && current.step === 16) {
        triggered = true;
        f.gridSnap.set({ enabled: true, step: 32 });
      }
    });
    const stopB = f.gridSnap.subscribe(() => {
      const current = f.gridSnap.getSnapshot();
      log.push(`B:${current.enabled ? current.step : 'off'}`);
    });

    f.gridSnap.set({ enabled: true, step: 16 });
    expect(log).toEqual(['A:16', 'B:16', 'A:32', 'B:32']);
    expect(f.gridSnap.getSnapshot()).toEqual({ enabled: true, step: 32 });
    stopA();
    stopB();

    let calls = 0;
    const duplicate = () => {
      calls += 1;
    };
    const offFirst = f.gridSnap.subscribe(duplicate);
    const offSecond = f.gridSnap.subscribe(duplicate);
    f.gridSnap.set({ enabled: false });
    expect(calls).toBe(2);

    // Unsubscribing the first handle twice must not remove the second independent registration.
    offFirst();
    offFirst();
    f.gridSnap.set({ enabled: true, step: 16 });
    expect(calls).toBe(3);

    offSecond();
    offSecond();
    f.gridSnap.set({ enabled: false });
    expect(calls).toBe(3);
  } finally {
    await f.host.dispose();
  }
});

async function activateFixture(config?: InteractionConfig) {
  let services:
    | {
        commands: CommandService;
        history: HistoryService;
        kernel: KernelService;
        session: SessionService;
        gridSnap: GridSnapService;
      }
    | undefined;
  const consumer = definePlugin({
    requires: {
      commands: commandService,
      history: historyService,
      kernel: kernelService,
      session: sessionService,
      gridSnap: gridSnapService,
    },
    setup(context) {
      services = context.services;
    },
  });
  const renderer = new GridSnapTestRenderer();
  const faults: DiagnosticFault[] = [];
  const events: DiagnosticEvent[] = [];
  const host = createPluginHost({
    diagnostics: {
      sink: (event) => {
        events.push(event);
      },
      faultReporter: (fault) => {
        faults.push(fault);
      },
    },
  });
  const base = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(historyPlugin),
    host.install(createRendererPlugin(() => renderer)),
  ];
  const interaction = host.install(interactionPlugin, config);
  await Promise.all([...base, interaction, host.install(consumer)].map((installation) => installation.whenActive()));
  if (!services) throw new Error('Expected Interaction grid-snap runtime services.');
  services.kernel.transact((transaction) => {
    transaction.nodes.add({ id: alphaId, type: 'step', position: { x: 85, y: 103 }, data: null });
    transaction.nodes.add({ id: betaId, type: 'step', position: { x: 150, y: 140 }, data: null });
  });
  return {
    ...services,
    host,
    renderer,
    interaction,
    faults,
    events,
    dragNode(targetNodeId: ReturnType<typeof nodeId>, start: ScreenPoint, current: ScreenPoint) {
      renderer.hitNode = targetNodeId;
      renderer.pointer('pointer.down', start);
      renderer.pointer('pointer.move', current);
    },
    lastNodeDragPositions() {
      const projection = renderer.projections.at(-1);
      if (projection?.type !== 'node-drag') {
        throw new Error(`Expected node-drag projection, received ${projection?.type ?? 'null'}.`);
      }
      return projection.nodes.map((node) => ({ nodeId: node.nodeId, position: node.position }));
    },
  };
}

class GridSnapTestRenderer implements CanvasRenderer {
  readonly captured = new Set<number>();
  readonly projections: Array<InteractionProjection | null> = [];
  readonly #listeners = new Set<RendererInputListener>();
  hitNode: ReturnType<typeof nodeId> | undefined;
  viewport: Viewport = { x: 0, y: 0, zoom: 1 };

  updateDocument(): void {}
  updateSession(snapshot: SessionSnapshot): void {
    this.viewport = snapshot.viewport;
  }
  updateInteraction(projection: InteractionProjection | null): void {
    this.projections.push(projection);
  }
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
  subscribeInput(listener: RendererInputListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }
  hitTest(point: ScreenPoint): HitResult {
    const worldPoint = this.world(point);
    return this.hitNode ? { type: 'node', nodeId: this.hitNode, worldPoint } : { type: 'canvas', worldPoint };
  }
  capturePointer(pointerId: number): void {
    this.captured.add(pointerId);
  }
  releasePointer(pointerId: number): void {
    this.captured.delete(pointerId);
  }
  focus(): void {}
  dispose(): Promise<void> {
    this.captured.clear();
    this.#listeners.clear();
    return Promise.resolve();
  }
  world(point: ScreenPoint): Point {
    return {
      x: (point.x - this.viewport.x) / this.viewport.zoom,
      y: (point.y - this.viewport.y) / this.viewport.zoom,
    };
  }
  emit(input: RendererInput): void {
    for (const listener of this.#listeners) listener(input);
  }
  pointer(type: 'pointer.down' | 'pointer.move' | 'pointer.up' | 'pointer.cancel', point: ScreenPoint): void {
    this.emit({
      type,
      pointerId: 1,
      pointerType: 'mouse',
      screenPoint: point,
      worldPoint: this.world(point),
      button: type === 'pointer.move' || type === 'pointer.cancel' ? null : 'primary',
      pressedButtons: type === 'pointer.up' || type === 'pointer.cancel' ? [] : ['primary'],
      modifiers: { alt: false, control: false, meta: false, shift: false },
    });
  }
  key(code: string, type: 'key.down' | 'key.up' = 'key.down'): void {
    this.emit({
      type,
      key: code,
      code,
      repeat: false,
      modifiers: { alt: false, control: false, meta: false, shift: false },
    });
  }
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
