import { expect, test } from 'bun:test';

import type { DiagnosticEvent, DiagnosticFault } from '@nodebraid/diagnostics';
import { edgeId, nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, defineCommand, type CommandService } from '@nodebraid/plugin-command';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin, portService, type PortService } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import type {
  CanvasRenderer,
  HitResult,
  InputDisposition,
  PointerInput,
  RendererDocumentUpdate,
  RendererInput,
  RendererInputListener,
  ScreenPoint,
} from '@nodebraid/renderer-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';
import type { SessionSnapshot } from '@nodebraid/session-api';

import {
  defineInteractionShortcut,
  interactionDiagnosticEvents,
  interactionPlugin,
  interactionShortcutService,
  interactionToolService,
  nodePlacementService,
  type InteractionConfig,
  type InteractionShortcutService,
  type InteractionToolService,
  type NodePlacementService,
} from '../src';

const noModifiers = Object.freeze({ alt: false, control: false, meta: false, shift: false });
const shiftModifier = Object.freeze({ alt: false, control: false, meta: false, shift: true });

const originPoint = Object.freeze({ x: 20, y: 20 });

class TestRenderer implements CanvasRenderer {
  private listener: RendererInputListener | undefined;
  readonly captured = new Set<number>();
  readonly releaseCalls: number[] = [];
  hit: HitResult | null = { type: 'canvas', worldPoint: originPoint };
  onFocus: (() => void) | undefined;
  onCapturePointer: ((pointerId: number) => void) | undefined;
  onReleasePointer: ((pointerId: number) => void) | undefined;
  onUpdateInteraction: ((projection: unknown) => void) | undefined;

  updateDocument(_update: RendererDocumentUpdate): void {}
  updateSession(_snapshot: SessionSnapshot): void {}
  updateInteraction(projection: unknown): void {
    this.onUpdateInteraction?.(projection);
  }
  getProjectionSnapshot() {
    return {
      viewport: { x: 0, y: 0, zoom: 1 },
      targetSize: { width: 800, height: 600 },
      visibleWorldRect: { x: 0, y: 0, width: 800, height: 600 },
      documentRevision: 0,
      interactive: true,
    };
  }
  subscribeProjection(): () => void {
    return () => {};
  }
  resolveOverlayGeometry() {
    return null;
  }
  subscribeInput(listener: RendererInputListener): () => void {
    this.listener = listener;
    return () => {
      this.listener = undefined;
    };
  }
  hitTest(_point: ScreenPoint): HitResult | null {
    return this.hit;
  }
  capturePointer(pointerId: number): void {
    this.onCapturePointer?.(pointerId);
    this.captured.add(pointerId);
  }
  releasePointer(pointerId: number): void {
    this.releaseCalls.push(pointerId);
    this.onReleasePointer?.(pointerId);
    this.captured.delete(pointerId);
  }
  focus(): void {
    this.onFocus?.();
  }
  dispose(): Promise<void> {
    return Promise.resolve();
  }
  emit(input: RendererInput): void | InputDisposition {
    return this.listener?.(input);
  }
}

function pointerEvent(type: PointerInput['type'], overrides: Partial<Omit<PointerInput, 'type'>> = {}): PointerInput {
  const button = overrides.button === undefined ? 'primary' : overrides.button;
  return {
    type,
    pointerId: 1,
    pointerType: 'mouse',
    button,
    pressedButtons: type === 'pointer.up' || button === null ? [] : [button],
    screenPoint: { x: 20, y: 20 },
    worldPoint: { x: 20, y: 20 },
    modifiers: noModifiers,
    ...overrides,
  };
}

async function setupFixture(config?: InteractionConfig) {
  const renderer = new TestRenderer();
  const events: DiagnosticEvent[] = [];
  const faults: DiagnosticFault[] = [];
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
  let kernel!: KernelService;
  let session!: SessionService;
  let commands!: CommandService;
  let ports!: PortService;
  let placement!: NodePlacementService;
  let shortcuts!: InteractionShortcutService;
  let tools!: InteractionToolService;

  const probe = definePlugin({
    name: 'probe',
    requires: {
      kernel: kernelService,
      session: sessionService,
      commands: commandService,
      ports: portService,
      placement: nodePlacementService,
      shortcuts: interactionShortcutService,
      tools: interactionToolService,
    },
    setup(context) {
      kernel = context.services.kernel;
      session = context.services.session;
      commands = context.services.commands;
      ports = context.services.ports;
      placement = context.services.placement;
      shortcuts = context.services.shortcuts;
      tools = context.services.tools;
    },
  });

  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => renderer)),
    host.install(interactionPlugin, config),
    host.install(probe),
  ];
  await Promise.all(installations.map((inst) => inst.whenActive()));
  return { host, renderer, events, faults, kernel, session, commands, ports, placement, shortcuts, tools };
}

test('I-1: selectMode rechecks tool switch, disposal, and placement arming across focus() and capturePointer()', async () => {
  const f = await setupFixture();
  try {
    f.tools.register({ id: 'custom', onInput() {} });

    // 1a. Switching to custom tool inside renderer.focus() must not capture pointer or wedge selectMode.
    f.renderer.onFocus = () => {
      f.tools.setActiveTool('custom');
    };
    f.renderer.emit(pointerEvent('pointer.down'));
    expect([...f.renderer.captured]).toEqual([]);

    f.renderer.onFocus = undefined;
    f.tools.setActiveTool('select');
    const armed = f.placement.begin(({ worldPoint }) => ({
      id: nodeId('placed'),
      type: 'task',
      position: worldPoint,
      data: null,
    }));
    armed.cancel();
    await expect(armed.result).resolves.toEqual({ type: 'cancelled' });

    // 1b. Switching to custom tool inside renderer.capturePointer() releases capture and does not wedge selectMode.
    f.renderer.onCapturePointer = () => {
      f.tools.setActiveTool('custom');
    };
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 2 }));
    expect([...f.renderer.captured]).toEqual([]);
    expect(f.renderer.releaseCalls).toContain(2);

    f.renderer.onCapturePointer = undefined;
    f.tools.setActiveTool('select');
    const armedAfterCapture = f.placement.begin(({ worldPoint }) => ({
      id: nodeId('placed-2'),
      type: 'task',
      position: worldPoint,
      data: null,
    }));
    armedAfterCapture.cancel();
    await expect(armedAfterCapture.result).resolves.toEqual({ type: 'cancelled' });

    // 1c. Arming placement inside renderer.focus() must not capture pointer or hijack placement.
    let armedInFocus: ReturnType<NodePlacementService['begin']> | undefined;
    f.renderer.onFocus = () => {
      f.renderer.onFocus = undefined;
      armedInFocus = f.placement.begin(({ worldPoint }) => ({
        id: nodeId('placed-in-focus'),
        type: 'task',
        position: worldPoint,
        data: null,
      }));
    };
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 3 }));
    expect([...f.renderer.captured]).toEqual([]);
    expect(armedInFocus).toBeDefined();
    armedInFocus!.cancel();
    await expect(armedInFocus!.result).resolves.toEqual({ type: 'cancelled' });

    // 1d. Disposing Activation inside renderer.focus() must not capture pointer.
    let disposalInFocus: Promise<void> | undefined;
    f.renderer.onFocus = () => {
      f.renderer.onFocus = undefined;
      disposalInFocus = f.host.dispose();
    };
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 4 }));
    expect([...f.renderer.captured]).toEqual([]);
    expect(disposalInFocus).toBeDefined();
    await disposalInFocus;
  } finally {
    await f.host.dispose();
  }
});

test('I-2: auxiliary-button and Space-pan over source port take precedence over non-mouse connection rejection', async () => {
  const f = await setupFixture({
    connection: {
      materializeEdge: ({ source, target }) => ({ id: edgeId('e-new'), type: 'flow', source, target, data: null }),
    },
  });
  try {
    const n1 = nodeId('n1');
    f.kernel.transact((tx) => {
      tx.nodes.add({ id: n1, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
    });
    f.renderer.hit = { type: 'port', nodeId: n1, portId: 'out', role: 'source', worldPoint: originPoint };

    // Pen + auxiliary button over source port starts viewport-pan instead of rejecting connection.
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 10, pointerType: 'pen', button: 'auxiliary' }));
    f.renderer.emit(
      pointerEvent('pointer.move', {
        pointerId: 10,
        pointerType: 'pen',
        button: 'auxiliary',
        screenPoint: { x: 60, y: 50 },
        worldPoint: { x: 60, y: 50 },
      }),
    );
    f.renderer.emit(
      pointerEvent('pointer.up', {
        pointerId: 10,
        pointerType: 'pen',
        button: 'auxiliary',
        screenPoint: { x: 60, y: 50 },
        worldPoint: { x: 60, y: 50 },
      }),
    );
    expect(f.session.getSnapshot().viewport).toEqual({ x: 40, y: 30, zoom: 1 });
    expect(f.events.filter((e) => e.name === interactionDiagnosticEvents.inputRejected)).toEqual([]);

    // Space + touch primary over source port also pans cleanly.
    f.renderer.emit({ type: 'key.down', key: ' ', code: 'Space', repeat: false, modifiers: noModifiers });
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 11, pointerType: 'touch', button: 'primary' }));
    f.renderer.emit(
      pointerEvent('pointer.move', {
        pointerId: 11,
        pointerType: 'touch',
        button: 'primary',
        screenPoint: { x: 30, y: 20 },
        worldPoint: { x: 30, y: 20 },
      }),
    );
    f.renderer.emit(
      pointerEvent('pointer.up', {
        pointerId: 11,
        pointerType: 'touch',
        button: 'primary',
        screenPoint: { x: 30, y: 20 },
        worldPoint: { x: 30, y: 20 },
      }),
    );
    expect(f.session.getSnapshot().viewport).toEqual({ x: 50, y: 30, zoom: 1 });
    expect(f.events.filter((e) => e.name === interactionDiagnosticEvents.inputRejected)).toEqual([]);
  } finally {
    await f.host.dispose();
  }
});

test('I-3: deferred selection gesture cancels cleanly when clicked node or edge is deleted before pointer.up', async () => {
  const f = await setupFixture();
  try {
    const n1 = nodeId('n1');
    const n2 = nodeId('n2');
    const e1 = edgeId('e1');
    f.kernel.transact((tx) => {
      tx.nodes.add({ id: n1, type: 'task', position: { x: 0, y: 0 }, data: null });
      tx.nodes.add({ id: n2, type: 'task', position: { x: 100, y: 0 }, data: null });
      tx.edges.add({ id: e1, type: 'flow', source: { nodeId: n1 }, target: { nodeId: n2 }, data: null });
    });

    // Shift-click on edge, then delete edge before pointer.up.
    f.renderer.hit = { type: 'edge', edgeId: e1, worldPoint: originPoint };
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 20, modifiers: shiftModifier }));
    f.kernel.transact((tx) => tx.edges.remove(e1));
    expect(() =>
      f.renderer.emit(pointerEvent('pointer.up', { pointerId: 20, modifiers: shiftModifier })),
    ).not.toThrow();
    expect([...f.renderer.captured]).toEqual([]);

    // Shift-click on node, then delete node before pointer.up.
    f.renderer.hit = { type: 'node', nodeId: n1, worldPoint: originPoint };
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 21, modifiers: shiftModifier }));
    f.kernel.transact((tx) => tx.nodes.remove(n1));
    expect(() =>
      f.renderer.emit(pointerEvent('pointer.up', { pointerId: 21, modifiers: shiftModifier })),
    ).not.toThrow();
    expect([...f.renderer.captured]).toEqual([]);

    // Shift-click on connection-anchor and edge-endpoint, then delete targets before pointer.up.
    const n3 = nodeId('n3');
    const e2 = edgeId('e2');
    f.kernel.transact((tx) => {
      tx.nodes.add({ id: n3, type: 'task', position: { x: 200, y: 0 }, data: null });
      tx.edges.add({ id: e2, type: 'flow', source: { nodeId: n2 }, target: { nodeId: n3 }, data: null });
    });
    f.renderer.hit = { type: 'edge-endpoint', edgeId: e2, endpoint: 'target', worldPoint: originPoint };
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 22, modifiers: shiftModifier }));
    f.kernel.transact((tx) => tx.edges.remove(e2));
    f.faults.length = 0;
    expect(() =>
      f.renderer.emit(pointerEvent('pointer.up', { pointerId: 22, modifiers: shiftModifier })),
    ).not.toThrow();
    expect(f.faults).toEqual([]);
    expect([...f.renderer.captured]).toEqual([]);

    f.renderer.hit = { type: 'connection-anchor', nodeId: n3, role: 'target', worldPoint: originPoint };
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 23, modifiers: shiftModifier }));
    f.kernel.transact((tx) => tx.nodes.remove(n3));
    expect(() =>
      f.renderer.emit(pointerEvent('pointer.up', { pointerId: 23, modifiers: shiftModifier })),
    ).not.toThrow();
    expect(f.faults).toEqual([]);
    expect([...f.renderer.captured]).toEqual([]);
    expect(f.faults).toEqual([]);
  } finally {
    await f.host.dispose();
  }
});

test('I-4: pointer.up releases pointer capture symmetrically for node-drag, viewport-pan, box-selection, and selection, aggregating cleanup errors', async () => {
  const f = await setupFixture();
  try {
    const n1 = nodeId('n1');
    f.kernel.transact((tx) => {
      tx.nodes.add({ id: n1, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
    });

    // 1. node-drag
    f.renderer.hit = { type: 'node', nodeId: n1, worldPoint: originPoint };
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 30 }));
    f.renderer.emit(
      pointerEvent('pointer.move', { pointerId: 30, screenPoint: { x: 40, y: 20 }, worldPoint: { x: 40, y: 20 } }),
    );
    f.renderer.emit(
      pointerEvent('pointer.up', { pointerId: 30, screenPoint: { x: 40, y: 20 }, worldPoint: { x: 40, y: 20 } }),
    );
    expect([...f.renderer.captured]).toEqual([]);

    // 2. viewport-pan
    f.renderer.hit = { type: 'canvas', worldPoint: originPoint };
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 31, button: 'auxiliary' }));
    f.renderer.emit(
      pointerEvent('pointer.move', {
        pointerId: 31,
        button: 'auxiliary',
        screenPoint: { x: 50, y: 50 },
        worldPoint: { x: 50, y: 50 },
      }),
    );
    f.renderer.emit(
      pointerEvent('pointer.up', {
        pointerId: 31,
        button: 'auxiliary',
        screenPoint: { x: 50, y: 50 },
        worldPoint: { x: 50, y: 50 },
      }),
    );
    expect([...f.renderer.captured]).toEqual([]);

    // 3. box-selection
    f.renderer.hit = { type: 'canvas', worldPoint: originPoint };
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 32 }));
    f.renderer.emit(
      pointerEvent('pointer.move', { pointerId: 32, screenPoint: { x: 80, y: 80 }, worldPoint: { x: 80, y: 80 } }),
    );
    f.renderer.emit(
      pointerEvent('pointer.up', { pointerId: 32, screenPoint: { x: 80, y: 80 }, worldPoint: { x: 80, y: 80 } }),
    );
    expect([...f.renderer.captured]).toEqual([]);

    // 4. selection (additive click)
    f.renderer.hit = { type: 'node', nodeId: n1, worldPoint: originPoint };
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 33, modifiers: shiftModifier }));
    f.renderer.emit(pointerEvent('pointer.up', { pointerId: 33, modifiers: shiftModifier }));
    expect([...f.renderer.captured]).toEqual([]);

    // 5. Aggregating cleanup errors when both projection.update(null) and releasePointer throw.
    const projErr = new Error('projection clear failed');
    const releaseErr = new Error('release failed');
    f.renderer.hit = { type: 'canvas', worldPoint: originPoint };
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 34, button: 'auxiliary' }));
    f.renderer.emit(
      pointerEvent('pointer.move', {
        pointerId: 34,
        button: 'auxiliary',
        screenPoint: { x: 90, y: 90 },
        worldPoint: { x: 90, y: 90 },
      }),
    );
    f.renderer.onUpdateInteraction = (proj) => {
      if (proj === null) throw projErr;
    };
    f.renderer.onReleasePointer = () => {
      throw releaseErr;
    };
    f.faults.length = 0;
    f.renderer.emit(
      pointerEvent('pointer.up', {
        pointerId: 34,
        button: 'auxiliary',
        screenPoint: { x: 90, y: 90 },
        worldPoint: { x: 90, y: 90 },
      }),
    );
    f.renderer.onUpdateInteraction = undefined;
    f.renderer.onReleasePointer = undefined;
    expect(f.faults).toHaveLength(1);
    const cleanupFault = f.faults[0]?.error;
    expect(cleanupFault).toBeInstanceOf(AggregateError);
    expect((cleanupFault as AggregateError).errors).toEqual([projErr, releaseErr]);
  } finally {
    await f.host.dispose();
  }
});

test('I-5 & I-7: resolveInteractionConfig rejects null numeric fields and captureConfig validates shape before reading connectionRule', async () => {
  const host = createPluginHost();
  try {
    const deps = [
      host.install(kernelPlugin),
      host.install(portPlugin),
      host.install(commandPlugin),
      host.install(sessionPlugin),
      host.install(createRendererPlugin(() => new TestRenderer())),
    ];
    await Promise.all(deps.map((d) => d.whenActive()));

    // I-5: explicit null numeric fields must reject with INVALID_CONFIG.
    for (const field of ['dragThreshold', 'wheelZoomSensitivity', 'minZoom', 'maxZoom'] as const) {
      const inst = host.install(interactionPlugin, { [field]: null } as never);
      await expect(inst.whenActive()).rejects.toMatchObject({ domain: 'interaction', code: 'INVALID_CONFIG' });
      await inst.dispose();
    }

    // I-7: unknown string/symbol keys and non-object configs must NOT read connectionRule during host.install.
    let ruleReads = 0;
    for (const invalidShape of [
      null,
      [],
      'bad',
      {
        unexpected: true,
        get connectionRule(): never {
          ruleReads += 1;
          throw new Error('connectionRule must not be read on invalid config shape');
        },
      },
      {
        [Symbol('unknown')]: true,
        get connectionRule(): never {
          ruleReads += 1;
          throw new Error('connectionRule must not be read on symbol-key config');
        },
      },
    ]) {
      const badInst = host.install(interactionPlugin, invalidShape as never);
      expect(ruleReads).toBe(0);
      await expect(badInst.whenActive()).rejects.toMatchObject({ domain: 'interaction', code: 'INVALID_CONFIG' });
      expect(ruleReads).toBe(0);
      await badInst.dispose();
    }
  } finally {
    await host.dispose();
  }
});

test('I-6: Escape cancels active node-drag, box-selection, connection, and edge-reconnection even when an Escape shortcut is registered', async () => {
  const f = await setupFixture({
    connection: {
      materializeEdge: ({ source, target }) => ({ id: edgeId('e-created'), type: 'flow', source, target, data: null }),
    },
  });
  try {
    const n1 = nodeId('n1');
    const n2 = nodeId('n2');
    const e1 = edgeId('e1');
    f.kernel.transact((tx) => {
      tx.nodes.add({ id: n1, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
      tx.nodes.add({ id: n2, type: 'task', position: { x: 200, y: 0 }, size: { width: 80, height: 40 }, data: null });
      tx.edges.add({ id: e1, type: 'flow', source: { nodeId: n1 }, target: { nodeId: n2 }, data: null });
    });

    let shortcutExecutions = 0;
    const escCommand = defineCommand<void, void>('test.escape-shortcut');
    f.commands.register(escCommand, () => {
      shortcutExecutions += 1;
    });
    f.shortcuts.register({
      shortcut: defineInteractionShortcut({ code: 'Escape', modifierAlternatives: [noModifiers] }),
      command: escCommand,
    });

    // 1. Active node-drag cancelled by Escape.
    f.renderer.hit = { type: 'node', nodeId: n1, worldPoint: originPoint };
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 40 }));
    f.renderer.emit(
      pointerEvent('pointer.move', { pointerId: 40, screenPoint: { x: 50, y: 20 }, worldPoint: { x: 50, y: 20 } }),
    );
    const dragEscDisp = f.renderer.emit({
      type: 'key.down',
      key: 'Escape',
      code: 'Escape',
      repeat: false,
      modifiers: noModifiers,
    });
    expect(dragEscDisp).toEqual({ defaultAction: 'prevent' });
    expect([...f.renderer.captured]).toEqual([]);

    // 2. Active box-selection cancelled by Escape.
    f.renderer.hit = { type: 'canvas', worldPoint: originPoint };
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 41 }));
    f.renderer.emit(
      pointerEvent('pointer.move', { pointerId: 41, screenPoint: { x: 80, y: 80 }, worldPoint: { x: 80, y: 80 } }),
    );
    const boxEscDisp = f.renderer.emit({
      type: 'key.down',
      key: 'Escape',
      code: 'Escape',
      repeat: false,
      modifiers: noModifiers,
    });
    expect(boxEscDisp).toEqual({ defaultAction: 'prevent' });
    expect([...f.renderer.captured]).toEqual([]);

    // 3. Active connection cancelled by Escape.
    f.renderer.hit = { type: 'port', nodeId: n1, portId: 'out', role: 'source', worldPoint: originPoint };
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 42 }));
    const connEscDisp = f.renderer.emit({
      type: 'key.down',
      key: 'Escape',
      code: 'Escape',
      repeat: false,
      modifiers: noModifiers,
    });
    expect(connEscDisp).toEqual({ defaultAction: 'prevent' });
    expect([...f.renderer.captured]).toEqual([]);

    // 4. Active edge-reconnection cancelled by Escape.
    f.renderer.hit = { type: 'edge-endpoint', edgeId: e1, endpoint: 'target', worldPoint: originPoint };
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 43 }));
    const reconnEscDisp = f.renderer.emit({
      type: 'key.down',
      key: 'Escape',
      code: 'Escape',
      repeat: false,
      modifiers: noModifiers,
    });
    expect(reconnEscDisp).toEqual({ defaultAction: 'prevent' });
    expect([...f.renderer.captured]).toEqual([]);

    expect(shortcutExecutions).toBe(0);
    expect(f.events.filter((e) => e.name === interactionDiagnosticEvents.inputRejected)).toEqual([]);

    // 5. When idle, Escape shortcut still runs normally.
    f.renderer.emit({ type: 'key.down', key: 'Escape', code: 'Escape', repeat: false, modifiers: noModifiers });
    await Promise.resolve();
    expect(shortcutExecutions).toBe(1);
  } finally {
    await f.host.dispose();
  }
});

test('I-8: interactionShortcutService.register() throws SHORTCUT_DISPOSED inside tool.onCancel(dispose) once context.signal aborts', async () => {
  const f = await setupFixture();
  const dummyCmd = defineCommand<void, void>('test.late-shortcut');
  let registerError: unknown;
  f.tools.register({
    id: 'dispose-watcher',
    onInput() {},
    onCancel(reason) {
      if (reason === 'dispose') {
        try {
          f.shortcuts.register({
            shortcut: defineInteractionShortcut({ code: 'KeyK', modifierAlternatives: [noModifiers] }),
            command: dummyCmd,
          });
        } catch (error) {
          registerError = error;
        }
      }
    },
  });
  f.tools.setActiveTool('dispose-watcher');

  await f.host.dispose();
  expect(registerError).toMatchObject({ domain: 'interaction', code: 'SHORTCUT_DISPOSED' });
});

test('I-9: node-placement pointer.down does not call releasePointer when focus() or capturePointer() throws before capture', async () => {
  const f = await setupFixture();
  try {
    const focusErr = new Error('focus failed');
    const releaseErr = new Error('not captured');
    f.renderer.onReleasePointer = () => {
      throw releaseErr;
    };

    // 1. focus() throws on pointer.down -> releasePointer not called, original focusErr preserved.
    const req1 = f.placement.begin(({ worldPoint }) => ({
      id: nodeId('p1'),
      type: 'task',
      position: worldPoint,
      data: null,
    }));
    f.renderer.onFocus = () => {
      throw focusErr;
    };
    f.renderer.releaseCalls.length = 0;
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 50 }));
    await expect(req1.result).rejects.toBe(focusErr);
    expect(f.renderer.releaseCalls).toEqual([]);

    // 2. capturePointer() throws -> releasePointer not called, original captureErr preserved.
    f.renderer.onFocus = undefined;
    const captureErr = new Error('capture failed');
    f.renderer.onCapturePointer = () => {
      throw captureErr;
    };
    const req2 = f.placement.begin(({ worldPoint }) => ({
      id: nodeId('p2'),
      type: 'task',
      position: worldPoint,
      data: null,
    }));
    f.renderer.releaseCalls.length = 0;
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 51 }));
    await expect(req2.result).rejects.toBe(captureErr);
    expect(f.renderer.releaseCalls).toEqual([]);

    // 3. capturePointer() switches tools and releasePointer() throws -> releasePointer called once, single releaseErr preserved.
    f.tools.register({ id: 'switch-during-placement', onInput() {} });
    f.renderer.onCapturePointer = () => {
      f.tools.setActiveTool('switch-during-placement');
    };
    const req3 = f.placement.begin(({ worldPoint }) => ({
      id: nodeId('p3'),
      type: 'task',
      position: worldPoint,
      data: null,
    }));
    f.renderer.releaseCalls.length = 0;
    f.faults.length = 0;
    f.renderer.emit(pointerEvent('pointer.down', { pointerId: 52 }));
    await expect(req3.result).resolves.toEqual({ type: 'cancelled' });
    expect(f.renderer.releaseCalls).toEqual([52]);
    expect(f.faults).toHaveLength(1);
    expect(f.faults[0]?.error).toBe(releaseErr);
  } finally {
    f.renderer.onFocus = undefined;
    f.renderer.onCapturePointer = undefined;
    f.renderer.onReleasePointer = undefined;
    await f.host.dispose();
  }
});
