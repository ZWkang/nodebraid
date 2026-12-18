import { describe, expect, test } from 'bun:test';

import type { DiagnosticFault } from '@nodebraid/diagnostics';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import { edgeId, nodeId, type CanvasEdge, type CanvasNode } from '@nodebraid/kernel';
import { commandPlugin, commandService, defineCommand, type CommandService } from '@nodebraid/plugin-command';
import { establishHistoryBaselineCommand, historyPlugin } from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { nodeEditingPlugin } from '@nodebraid/plugin-node-editing';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import type {
  CanvasRenderer,
  HitResult,
  InputDisposition,
  KeyboardInput,
  RendererInput,
  RendererInputDispositionListener,
  RendererInputListener,
  RendererProjectionSnapshot,
  ScreenPoint,
} from '@nodebraid/renderer-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  InteractionError,
  defineInteractionShortcut,
  interactionDiagnosticEvents,
  interactionHoverService,
  interactionPlugin,
  interactionShortcutService,
  interactionToolService,
  nodePlacementService,
  type HoverSnapshot,
  type InteractionHoverService,
  type InteractionShortcutService,
  type InteractionToolService,
  type NodePlacementService,
} from '../src';

const nodeA = nodeId('hover-a');
const nodeB = nodeId('hover-b');
const edgeAB = edgeId('hover-ab');

class HoverTestRenderer implements CanvasRenderer {
  readonly #listeners = new Set<RendererInputListener>();
  readonly #dispositions = new Set<RendererInputDispositionListener>();
  readonly capturedPointers = new Set<number>();
  hitTestCalls: ScreenPoint[] = [];
  hitResolver: (point: ScreenPoint) => HitResult | null = () => ({
    type: 'canvas',
    worldPoint: { x: 0, y: 0 },
  });

  updateDocument(): void {}
  updateSession(): void {}
  updateInteraction(_projection: InteractionProjection | null): void {}
  getProjectionSnapshot(): RendererProjectionSnapshot {
    return Object.freeze({
      viewport: Object.freeze({ x: 0, y: 0, zoom: 1 }),
      targetSize: Object.freeze({ width: 800, height: 600 }),
      visibleWorldRect: Object.freeze({ x: 0, y: 0, width: 800, height: 600 }),
      documentRevision: 0,
      interactive: false,
    });
  }
  subscribeProjection(): () => void {
    return () => undefined;
  }
  resolveOverlayGeometry() {
    return null;
  }

  subscribeInput(listener: RendererInputListener, decideDisposition?: RendererInputDispositionListener): () => void {
    this.#listeners.add(listener);
    if (decideDisposition) this.#dispositions.add(decideDisposition);
    return () => {
      this.#listeners.delete(listener);
      if (decideDisposition) this.#dispositions.delete(decideDisposition);
    };
  }

  hitTest(point: ScreenPoint): HitResult | null {
    this.hitTestCalls.push({ x: point.x, y: point.y });
    return this.hitResolver(point);
  }

  capturePointer(pointerId: number): void {
    this.capturedPointers.add(pointerId);
  }

  releasePointer(pointerId: number): void {
    this.capturedPointers.delete(pointerId);
  }

  focus(): void {}
  async dispose(): Promise<void> {}

  emit(input: RendererInput): { readonly disposition: InputDisposition | undefined } {
    let disposition: InputDisposition | undefined;
    for (const decide of Array.from(this.#dispositions)) {
      disposition = decide(input) ?? disposition;
    }
    for (const listener of Array.from(this.#listeners)) {
      disposition = listener(input) ?? disposition;
    }
    return { disposition };
  }
}

async function setupHarness(faults: DiagnosticFault[] = []) {
  const renderer = new HoverTestRenderer();
  const host = createPluginHost({
    diagnostics: {
      faultReporter(fault) {
        faults.push(fault);
      },
    },
  });
  let kernel!: KernelService;
  let session!: SessionService;
  let commands!: CommandService;
  let hover!: InteractionHoverService;
  let shortcuts!: InteractionShortcutService;
  let tools!: InteractionToolService;
  let placement!: NodePlacementService;

  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(nodeEditingPlugin),
    host.install(sessionPlugin),
    host.install(historyPlugin),
    host.install(createRendererPlugin(() => renderer)),
    host.install(interactionPlugin, { dragThreshold: 4 }),
    host.install(
      definePlugin({
        requires: {
          kernel: kernelService,
          session: sessionService,
          commands: commandService,
          hover: interactionHoverService,
          shortcuts: interactionShortcutService,
          tools: interactionToolService,
          placement: nodePlacementService,
        },
        setup({ services }) {
          kernel = services.kernel;
          session = services.session;
          commands = services.commands;
          hover = services.hover;
          shortcuts = services.shortcuts;
          tools = services.tools;
          placement = services.placement;
        },
      }),
    ),
  ];

  await Promise.all(installations.map((installation) => installation.whenActive()));
  kernel.transact((tx) => {
    const first: CanvasNode = {
      id: nodeA,
      type: 'task',
      position: { x: 100, y: 100 },
      size: { width: 80, height: 40 },
      data: null,
    };
    const second: CanvasNode = {
      id: nodeB,
      type: 'task',
      position: { x: 300, y: 100 },
      size: { width: 80, height: 40 },
      data: null,
    };
    const edge: CanvasEdge = {
      id: edgeAB,
      type: 'flow',
      source: { nodeId: nodeA },
      target: { nodeId: nodeB },
      data: null,
    };
    tx.nodes.add(first);
    tx.nodes.add(second);
    tx.edges.add(edge);
  });

  return { host, renderer, kernel, session, commands, hover, shortcuts, tools, placement };
}

function pointerMove(x: number, y: number, pointerId = 1): RendererInput {
  return {
    type: 'pointer.move',
    pointerId,
    pointerType: 'mouse',
    screenPoint: { x, y },
    worldPoint: { x, y },
    button: null,
    pressedButtons: [],
    modifiers: { alt: false, control: false, meta: false, shift: false },
  };
}

function pointerDown(
  x: number,
  y: number,
  button: 'primary' | 'auxiliary' | 'secondary' = 'primary',
  pointerId = 1,
): RendererInput {
  return {
    type: 'pointer.down',
    pointerId,
    pointerType: 'mouse',
    screenPoint: { x, y },
    worldPoint: { x, y },
    button,
    pressedButtons: [button],
    modifiers: { alt: false, control: false, meta: false, shift: false },
  };
}

function pointerUp(x: number, y: number, pointerId = 1): RendererInput {
  return {
    type: 'pointer.up',
    pointerId,
    pointerType: 'mouse',
    screenPoint: { x, y },
    worldPoint: { x, y },
    button: 'primary',
    pressedButtons: [],
    modifiers: { alt: false, control: false, meta: false, shift: false },
  };
}

function keyInput(
  type: 'key.down' | 'key.up',
  overrides: Partial<Omit<KeyboardInput, 'type'>> & { readonly key: string; readonly code: string },
): KeyboardInput {
  return {
    type,
    repeat: false,
    modifiers: { alt: false, control: false, meta: false, shift: false },
    ...overrides,
  };
}

describe('@nodebraid/plugin-interaction hover service', () => {
  test('tracks idle pointer.move targets with reference-stable deduplication and immutable snapshots', async () => {
    const { host, renderer, hover } = await setupHarness();
    const initial = hover.getSnapshot();
    expect(initial).toEqual({ target: null, screenPoint: null });
    expect(hover.getSnapshot()).toBe(initial);
    expect(Object.isFrozen(initial)).toBeTrue();

    const observed: HoverSnapshot[] = [];
    const unsubscribe = hover.subscribe(() => {
      observed.push(hover.getSnapshot());
    });

    const mutableHit: { type: 'node'; nodeId: typeof nodeA; worldPoint: { x: number; y: number } } = {
      type: 'node',
      nodeId: nodeA,
      worldPoint: { x: 120, y: 115 },
    };
    renderer.hitResolver = () => mutableHit;

    renderer.emit(pointerMove(120, 115));
    const afterNode = hover.getSnapshot();
    expect(afterNode).toEqual({
      target: { type: 'node', nodeId: nodeA, worldPoint: { x: 120, y: 115 } },
      screenPoint: { x: 120, y: 115 },
    });
    expect(Object.isFrozen(afterNode)).toBeTrue();
    expect(Object.isFrozen(afterNode.target)).toBeTrue();
    expect(Object.isFrozen(afterNode.target?.worldPoint)).toBeTrue();
    expect(Object.isFrozen(afterNode.screenPoint)).toBeTrue();
    expect(observed).toHaveLength(1);

    // Mutating the Provider's returned object must not affect the stored snapshot.
    mutableHit.worldPoint.x = 999;
    expect(afterNode.target?.worldPoint.x).toBe(120);

    // Repeating an identical hit and screenPoint keeps reference stability and emits no notification.
    renderer.hitResolver = () => ({ type: 'node', nodeId: nodeA, worldPoint: { x: 120, y: 115 } });
    renderer.emit(pointerMove(120, 115));
    expect(hover.getSnapshot()).toBe(afterNode);
    expect(observed).toHaveLength(1);

    // Moving onto a port, edge, edge-endpoint, connection-anchor, and outside target updates accurately.
    const targets: readonly HitResult[] = [
      { type: 'port', nodeId: nodeA, portId: 'out', role: 'source', worldPoint: { x: 180, y: 120 } },
      { type: 'edge', edgeId: edgeAB, worldPoint: { x: 240, y: 120 } },
      { type: 'edge-endpoint', edgeId: edgeAB, endpoint: 'target', worldPoint: { x: 295, y: 120 } },
      { type: 'connection-anchor', nodeId: nodeB, role: 'target', worldPoint: { x: 300, y: 120 } },
      { type: 'canvas', worldPoint: { x: 10, y: 10 } },
    ];
    for (const target of targets) {
      renderer.hitResolver = () => target;
      renderer.emit(pointerMove(target.worldPoint.x, target.worldPoint.y));
      expect(hover.getSnapshot()).toEqual({ target, screenPoint: target.worldPoint });
    }
    expect(observed).toHaveLength(1 + targets.length);

    // Hit outside target clears to null/null and deduplicates repeated clears.
    renderer.hitResolver = () => null;
    renderer.emit(pointerMove(-5, -5));
    const cleared = hover.getSnapshot();
    expect(cleared).toEqual({ target: null, screenPoint: null });
    expect(cleared).toBe(initial);
    renderer.emit(pointerMove(-10, -10));
    expect(hover.getSnapshot()).toBe(initial);
    expect(observed).toHaveLength(2 + targets.length);

    unsubscribe();
    await host.dispose();
  });

  test('clears hover on pointer.leave, focus.lost, Document reset, active drag/pan gestures, and disposal', async () => {
    const { host, renderer, commands, kernel, hover } = await setupHarness();
    const hoverNodeA = () => {
      renderer.hitResolver = () => ({ type: 'node', nodeId: nodeA, worldPoint: { x: 120, y: 115 } });
      renderer.emit(pointerMove(120, 115));
      expect(hover.getSnapshot().target).toEqual({ type: 'node', nodeId: nodeA, worldPoint: { x: 120, y: 115 } });
    };

    // 1. pointer.leave clears hover and deduplicates repeated clears.
    hoverNodeA();
    let notifications = 0;
    const stop = hover.subscribe(() => {
      notifications += 1;
    });
    renderer.emit({ type: 'pointer.leave', pointerId: 1, pointerType: 'mouse' });
    expect(hover.getSnapshot()).toEqual({ target: null, screenPoint: null });
    expect(notifications).toBe(1);
    renderer.emit({ type: 'pointer.leave', pointerId: 1, pointerType: 'mouse' });
    expect(notifications).toBe(1);

    // 2. focus.lost clears hover.
    hoverNodeA();
    renderer.emit({ type: 'focus.lost' });
    expect(hover.getSnapshot()).toEqual({ target: null, screenPoint: null });

    // 3. Document reset (history.establish-baseline and explicit origin: 'reset') clears hover.
    hoverNodeA();
    await commands.execute(establishHistoryBaselineCommand, (tx) => {
      tx.nodes.add({ id: nodeId('reset-node'), type: 'task', position: { x: 0, y: 0 }, data: null });
    });
    expect(hover.getSnapshot()).toEqual({ target: null, screenPoint: null });

    hoverNodeA();
    kernel.transact(
      (tx) => {
        tx.nodes.add({ id: nodeId('reset-origin-node'), type: 'task', position: { x: 10, y: 10 }, data: null });
      },
      { origin: 'reset' },
    );
    expect(hover.getSnapshot()).toEqual({ target: null, screenPoint: null });

    // 4. Active Node Drag clears hover and skips idle hover hitTest during drag moves.
    hoverNodeA();
    renderer.hitTestCalls = [];
    renderer.emit(pointerDown(120, 115, 'primary'));
    expect(hover.getSnapshot()).toEqual({ target: null, screenPoint: null });
    expect(renderer.hitTestCalls).toHaveLength(1);
    renderer.emit(pointerMove(140, 130));
    expect(hover.getSnapshot()).toEqual({ target: null, screenPoint: null });
    expect(renderer.hitTestCalls).toHaveLength(1);
    renderer.emit(pointerUp(140, 130));
    renderer.emit(pointerMove(140, 130));
    expect(hover.getSnapshot().target).toEqual({ type: 'node', nodeId: nodeA, worldPoint: { x: 120, y: 115 } });

    // 5. Active Viewport Pan (middle button / Space) clears hover.
    renderer.emit(pointerDown(20, 20, 'auxiliary'));
    expect(hover.getSnapshot()).toEqual({ target: null, screenPoint: null });
    renderer.emit(pointerMove(50, 40));
    expect(hover.getSnapshot()).toEqual({ target: null, screenPoint: null });
    renderer.emit(pointerUp(50, 40));

    // 6. Secondary button down does not start a drag/pan gesture and preserves hover for context menus.
    hoverNodeA();
    renderer.emit(pointerDown(120, 115, 'secondary'));
    expect(hover.getSnapshot().target).toEqual({ type: 'node', nodeId: nodeA, worldPoint: { x: 120, y: 115 } });

    stop();

    // 7. Disposal clears and rejects subsequent getSnapshot/subscribe calls.
    await host.dispose();
    expect(() => hover.getSnapshot()).toThrow(InteractionError);
    expect(() => hover.getSnapshot()).toThrow(expect.objectContaining({ code: 'HOVER_DISPOSED' }));
    expect(() => hover.subscribe(() => {})).toThrow(expect.objectContaining({ code: 'HOVER_DISPOSED' }));
  });

  test('isolates hover subscriber faults and rejects non-function subscribers', async () => {
    const faults: DiagnosticFault[] = [];
    const { host, renderer, hover } = await setupHarness(faults);

    expect(() => hover.subscribe('not-a-fn' as unknown as () => void)).toThrow(TypeError);

    const failure = new Error('hover subscriber boom');
    let secondCalled = 0;
    hover.subscribe(() => {
      throw failure;
    });
    hover.subscribe(() => {
      secondCalled += 1;
    });

    renderer.hitResolver = () => ({ type: 'node', nodeId: nodeA, worldPoint: { x: 100, y: 100 } });
    renderer.emit(pointerMove(100, 100));

    expect(secondCalled).toBe(1);
    expect(faults).toHaveLength(1);
    expect(faults[0]?.event.name).toBe(interactionDiagnosticEvents.hoverFault);
    expect(faults[0]?.error).toBe(failure);

    await host.dispose();
  });
});

describe('@nodebraid/plugin-interaction IME composing guards', () => {
  test('ignores shortcuts, Delete, Space pan, and Escape cancellations while input.isComposing is true', async () => {
    const { host, renderer, kernel, session, commands, shortcuts, tools, placement } = await setupHarness();

    let shortcutExecutions = 0;
    const testCommand = defineCommand<void, void>('test.ime.shortcut');
    const commandReg = commands.register(testCommand, () => {
      shortcutExecutions += 1;
    });
    const shortcutReg = shortcuts.register({
      shortcut: defineInteractionShortcut({
        code: 'KeyD',
        modifierAlternatives: [{ alt: false, control: true, meta: false, shift: false }],
      }),
      command: testCommand,
    });

    // 1. Registered shortcut is ignored when isComposing === true (no execution and no preventDefault).
    const composingShortcut = renderer.emit(
      keyInput('key.down', {
        key: 'd',
        code: 'KeyD',
        isComposing: true,
        modifiers: { alt: false, control: true, meta: false, shift: false },
      }),
    );
    expect(composingShortcut.disposition).toBeUndefined();
    await Promise.resolve();
    expect(shortcutExecutions).toBe(0);

    // Non-composing (and omitted isComposing) still fires shortcut normally.
    const normalShortcut = renderer.emit(
      keyInput('key.down', {
        key: 'd',
        code: 'KeyD',
        modifiers: { alt: false, control: true, meta: false, shift: false },
      }),
    );
    expect(normalShortcut.disposition).toEqual({ defaultAction: 'prevent' });
    await Promise.resolve();
    expect(shortcutExecutions).toBe(1);

    // 2. Delete key is ignored while composing (selected node stays intact).
    session.setSelection({ nodeIds: [nodeA], edgeIds: [] });
    renderer.emit(keyInput('key.down', { key: 'Delete', code: 'Delete', isComposing: true }));
    await Promise.resolve();
    expect(kernel.read().query.getNode(nodeA)).toBeDefined();

    // 3. Space key while composing does not arm Viewport Pan.
    renderer.hitResolver = () => ({ type: 'canvas', worldPoint: { x: 10, y: 10 } });
    renderer.emit(keyInput('key.down', { key: ' ', code: 'Space', isComposing: true }));
    const beforeViewport = session.getSnapshot().viewport;
    renderer.emit(pointerDown(10, 10, 'primary'));
    renderer.emit(pointerMove(60, 50));
    renderer.emit(pointerUp(60, 50));
    expect(session.getSnapshot().viewport).toEqual(beforeViewport);

    // 4. Escape while composing does not cancel an active Node Drag.
    session.setSelection({ nodeIds: [nodeA], edgeIds: [] });
    renderer.hitResolver = () => ({ type: 'node', nodeId: nodeA, worldPoint: { x: 110, y: 110 } });
    renderer.emit(pointerDown(110, 110, 'primary'));
    renderer.emit(pointerMove(150, 140));
    renderer.emit(keyInput('key.down', { key: 'Escape', code: 'Escape', isComposing: true }));
    renderer.emit(pointerUp(150, 140));
    await Promise.resolve();
    expect(kernel.read().query.getNode(nodeA)?.position).toEqual({ x: 140, y: 130 });

    // 5. Escape while composing does not cancel armed Node Placement or preventDefault.
    const placementRequest = placement.begin(({ worldPoint }) => ({
      id: nodeId('placed-ime'),
      type: 'task',
      position: worldPoint,
      data: null,
    }));
    const composingPlacementEsc = renderer.emit(
      keyInput('key.down', { key: 'Escape', code: 'Escape', isComposing: true }),
    );
    expect(composingPlacementEsc.disposition).toBeUndefined();
    const normalPlacementEsc = renderer.emit(
      keyInput('key.down', { key: 'Escape', code: 'Escape', isComposing: false }),
    );
    expect(normalPlacementEsc.disposition).toEqual({ defaultAction: 'prevent' });
    expect(await placementRequest.result).toEqual({ type: 'cancelled' });

    // 6. Escape and non-Escape keys while composing do not cancel or reach an active custom tool.
    let toolCancelled = false;
    const toolDispositions: string[] = [];
    const toolInputs: string[] = [];
    const toolReg = tools.register({
      id: 'ime-tool',
      decideDisposition(input) {
        toolDispositions.push(input.type);
        return input.type === 'key.down' ? { defaultAction: 'prevent' } : undefined;
      },
      onInput(input) {
        toolInputs.push(input.type);
        return input.type === 'key.down' ? { defaultAction: 'prevent' } : undefined;
      },
      onCancel() {
        toolCancelled = true;
      },
    });
    tools.setActiveTool('ime-tool');
    const composingToolKey = renderer.emit(keyInput('key.down', { key: 'x', code: 'KeyX', isComposing: true }));
    expect(composingToolKey.disposition).toBeUndefined();
    expect(toolDispositions).toEqual([]);
    expect(toolInputs).toEqual([]);

    const normalToolKey = renderer.emit(keyInput('key.down', { key: 'x', code: 'KeyX', isComposing: false }));
    expect(normalToolKey.disposition).toEqual({ defaultAction: 'prevent' });
    expect(toolDispositions).toEqual(['key.down']);
    expect(toolInputs).toEqual(['key.down']);

    const composingToolEsc = renderer.emit(keyInput('key.down', { key: 'Escape', code: 'Escape', isComposing: true }));
    expect(composingToolEsc.disposition).toBeUndefined();
    expect(tools.getSnapshot().activeToolId).toBe('ime-tool');
    expect(toolCancelled).toBeFalse();

    const normalToolEsc = renderer.emit(keyInput('key.down', { key: 'Escape', code: 'Escape', isComposing: false }));
    expect(normalToolEsc.disposition).toEqual({ defaultAction: 'prevent' });
    expect(tools.getSnapshot().activeToolId).toBe('select');
    expect(toolCancelled).toBeTrue();

    // 7. Built-in Ctrl/Cmd+A selectAll is ignored while composing (no selection change, no preventDefault).
    session.setSelection({ nodeIds: [], edgeIds: [] });
    const composingSelectAll = renderer.emit(
      keyInput('key.down', {
        key: 'a',
        code: 'KeyA',
        isComposing: true,
        modifiers: { alt: false, control: true, meta: false, shift: false },
      }),
    );
    expect(composingSelectAll.disposition).toBeUndefined();
    await Promise.resolve();
    expect(session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });

    const normalSelectAll = renderer.emit(
      keyInput('key.down', {
        key: 'a',
        code: 'KeyA',
        isComposing: false,
        modifiers: { alt: false, control: true, meta: false, shift: false },
      }),
    );
    expect(normalSelectAll.disposition).toEqual({ defaultAction: 'prevent' });
    await Promise.resolve();
    expect(session.getSnapshot().selection.nodeIds).toEqual([nodeA, nodeB]);

    toolReg.dispose();
    await shortcutReg.dispose();
    await commandReg.dispose();
    await host.dispose();
  });

  test('clears hover immediately when a custom tool starts a gesture via setProjection or capturePointer', async () => {
    const { host, renderer, hover, tools } = await setupHarness();
    renderer.hitResolver = () => ({ type: 'node', nodeId: nodeA, worldPoint: { x: 100, y: 100 } });

    // Hover nodeA while idle.
    renderer.emit(pointerMove(100, 100));
    expect(hover.getSnapshot().target).toEqual({ type: 'node', nodeId: nodeA, worldPoint: { x: 100, y: 100 } });

    // Case 1: Custom tool calls setProjection(nonNull) directly in onActivate -> hover clears immediately.
    const projectionToolReg = tools.register({
      id: 'overlay-on-activate',
      onActivate(context) {
        context.setProjection({
          type: 'transient-overlay',
          paths: [
            {
              kind: 'guide',
              points: [
                { x: 0, y: 0 },
                { x: 10, y: 10 },
              ],
            },
          ],
        });
      },
    });
    tools.setActiveTool('overlay-on-activate');
    expect(hover.getSnapshot()).toEqual({ target: null, screenPoint: null });

    // Pointer move while custom tool holds projection must keep hover null and skip idle hitTest.
    renderer.hitTestCalls.length = 0;
    renderer.emit(pointerMove(120, 120));
    expect(hover.getSnapshot()).toEqual({ target: null, screenPoint: null });
    expect(renderer.hitTestCalls).toHaveLength(0);

    // Return to select, hover again, then test capturePointer custom tool gesture.
    tools.setActiveTool('select');
    projectionToolReg.dispose();
    renderer.emit(pointerMove(100, 100));
    expect(hover.getSnapshot().target).toEqual({ type: 'node', nodeId: nodeA, worldPoint: { x: 100, y: 100 } });

    const captureToolReg = tools.register({
      id: 'capture-tool',
      onInput(input, context) {
        if (input.type === 'pointer.down') context.capturePointer(input.pointerId);
      },
    });
    tools.setActiveTool('capture-tool');
    // Idle custom tool without gesture still preserves hover until gesture starts.
    expect(hover.getSnapshot().target).toEqual({ type: 'node', nodeId: nodeA, worldPoint: { x: 100, y: 100 } });

    renderer.emit(pointerDown(100, 100));
    expect(hover.getSnapshot()).toEqual({ target: null, screenPoint: null });

    renderer.hitTestCalls.length = 0;
    renderer.emit(pointerMove(130, 130));
    expect(hover.getSnapshot()).toEqual({ target: null, screenPoint: null });
    expect(renderer.hitTestCalls).toHaveLength(0);

    renderer.emit(pointerUp(130, 130));
    renderer.emit(pointerMove(140, 140));
    expect(hover.getSnapshot().target).toEqual({ type: 'node', nodeId: nodeA, worldPoint: { x: 100, y: 100 } });

    captureToolReg.dispose();
    await host.dispose();
  });

  test('stops dispatching to active custom tool if a hover subscriber disposes the host on pointer.leave or Document reset', async () => {
    // Subcase A: host.dispose() inside hover subscriber during pointer.leave.
    {
      const faults: DiagnosticFault[] = [];
      const { host, renderer, hover, tools } = await setupHarness(faults);
      const seenInputs: string[] = [];
      const cancelReasons: string[] = [];
      tools.register({
        id: 'leave-disposal-tool',
        onInput(input, context) {
          seenInputs.push(input.type);
          context.hitTest({ x: 10, y: 10 });
        },
        onCancel(reason) {
          cancelReasons.push(reason);
        },
      });
      tools.setActiveTool('leave-disposal-tool');

      renderer.hitResolver = () => ({ type: 'node', nodeId: nodeA, worldPoint: { x: 100, y: 100 } });
      renderer.emit(pointerMove(100, 100));
      expect(hover.getSnapshot().target).not.toBeNull();

      let disposalPromise: Promise<void> | undefined;
      hover.subscribe(() => {
        if (hover.getSnapshot().target === null) {
          disposalPromise = host.dispose();
        }
      });

      renderer.emit({ type: 'pointer.leave', pointerId: 1, pointerType: 'mouse' });
      expect(disposalPromise).toBeDefined();
      await disposalPromise;

      expect(seenInputs).toEqual(['pointer.move']);
      expect(cancelReasons).toEqual(['dispose']);
      expect(faults).toEqual([]);
    }

    // Subcase B: host.dispose() inside hover subscriber during Document reset.
    {
      const faults: DiagnosticFault[] = [];
      const { host, commands, renderer, hover, tools } = await setupHarness(faults);
      const cancelReasons: string[] = [];
      tools.register({
        id: 'reset-disposal-tool',
        onCancel(reason) {
          cancelReasons.push(reason);
        },
      });
      tools.setActiveTool('reset-disposal-tool');

      renderer.hitResolver = () => ({ type: 'node', nodeId: nodeA, worldPoint: { x: 100, y: 100 } });
      renderer.emit(pointerMove(100, 100));
      expect(hover.getSnapshot().target).not.toBeNull();

      let disposalPromise: Promise<void> | undefined;
      hover.subscribe(() => {
        if (hover.getSnapshot().target === null) {
          disposalPromise = host.dispose();
        }
      });

      await commands.execute(establishHistoryBaselineCommand, (tx) => {
        tx.edges.remove(edgeAB);
        tx.nodes.remove(nodeA);
      });
      expect(disposalPromise).toBeDefined();
      await disposalPromise;

      expect(cancelReasons).toEqual(['dispose']);
      expect(faults).toEqual([]);
    }
  });
});
