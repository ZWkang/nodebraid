import { expect, test } from 'bun:test';

import {
  DiagnosticsError,
  DiagnosticValueError,
  diagnosticEvents,
  type DiagnosticEvent,
  type DiagnosticFault,
} from '@nodebraid/diagnostics';
import type { InteractionProjection, TransientPathOverlayProjection } from '@nodebraid/interaction-api';
import { nodeId, type CanvasNode, type NodeId, type Point } from '@nodebraid/kernel';
import { commandPlugin, commandService, defineCommand, type CommandService } from '@nodebraid/plugin-command';
import { establishHistoryBaselineCommand, historyPlugin } from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { nodeEditingPlugin } from '@nodebraid/plugin-node-editing';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import {
  RendererError,
  type CanvasRenderer,
  type HitResult,
  type InputDisposition,
  type PointerInput,
  type RendererInput,
  type RendererInputDispositionListener,
  type RendererInputListener,
  type ScreenPoint,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createPluginHost, definePlugin, type PluginInstallation } from '@nodebraid/runtime-cordis';

import {
  defineInteractionShortcut,
  InteractionError,
  interactionDiagnosticEvents,
  interactionPlugin,
  interactionShortcutService,
  interactionToolService,
  nodePlacementService,
  type InteractionShortcutService,
  type InteractionTool,
  type InteractionToolCancelReason,
  type InteractionToolContext,
  type InteractionToolRegistration,
  type InteractionToolService,
  type InteractionToolSnapshot,
  type NodePlacementService,
} from '../src';

const nodeA = nodeId('lasso-a');
const nodeB = nodeId('lasso-b');
const nodeC = nodeId('lasso-c');

class ToolTestRenderer implements CanvasRenderer {
  readonly interactions: (InteractionProjection | null)[] = [];
  readonly capturedPointers = new Set<number>();
  readonly releaseHistory: number[] = [];
  readonly focusCalls: number[] = [];
  inputSubscriptionCount = 0;
  currentProjection: InteractionProjection | null = null;
  hitOverride?: (point: ScreenPoint) => HitResult | null;
  onUpdateInteraction?: (projection: InteractionProjection | null) => void;
  private listener?: RendererInputListener;
  private decideDisposition?: RendererInputDispositionListener;
  private session: SessionSnapshot = {
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  };
  private readonly projectionSnapshot = Object.freeze({
    viewport: Object.freeze({ x: 0, y: 0, zoom: 1 }),
    targetSize: Object.freeze({ width: 800, height: 600 }),
    visibleWorldRect: Object.freeze({ x: 0, y: 0, width: 800, height: 600 }),
    documentRevision: 0,
    interactive: false,
  });
  private nodes: readonly CanvasNode[] = [];

  updateDocument(update: Parameters<CanvasRenderer['updateDocument']>[0]): void {
    this.nodes = update.type === 'reset' ? update.view.snapshot.nodes : update.commit.after.snapshot.nodes;
    if (update.type === 'reset') {
      this.currentProjection = null;
    }
  }

  updateSession(snapshot: SessionSnapshot): void {
    this.session = snapshot;
  }

  updateInteraction(projection: InteractionProjection | null): void {
    this.currentProjection = projection;
    this.interactions.push(projection);
    this.onUpdateInteraction?.(projection);
  }

  getProjectionSnapshot() {
    return this.projectionSnapshot;
  }

  subscribeProjection(): () => void {
    return () => undefined;
  }

  resolveOverlayGeometry() {
    return null;
  }

  subscribeInput(listener: RendererInputListener, decideDisposition?: RendererInputDispositionListener): () => void {
    this.inputSubscriptionCount += 1;
    this.listener = listener;
    this.decideDisposition = decideDisposition;
    return () => {
      if (this.listener === listener) this.listener = undefined;
      if (this.decideDisposition === decideDisposition) this.decideDisposition = undefined;
    };
  }

  hitTest(point: ScreenPoint): HitResult | null {
    if (this.hitOverride) return this.hitOverride(point);
    const { viewport } = this.session;
    const worldPoint: Point = {
      x: (point.x - viewport.x) / viewport.zoom,
      y: (point.y - viewport.y) / viewport.zoom,
    };
    for (let index = this.nodes.length - 1; index >= 0; index -= 1) {
      const node = this.nodes[index]!;
      const size = node.size ?? { width: 80, height: 40 };
      if (
        worldPoint.x >= node.position.x &&
        worldPoint.x <= node.position.x + size.width &&
        worldPoint.y >= node.position.y &&
        worldPoint.y <= node.position.y + size.height
      ) {
        return { type: 'node', nodeId: node.id, worldPoint };
      }
    }
    return { type: 'canvas', worldPoint };
  }

  capturePointer(pointerId: number): void {
    this.capturedPointers.add(pointerId);
  }

  releasePointer(pointerId: number): void {
    this.capturedPointers.delete(pointerId);
    this.releaseHistory.push(pointerId);
  }

  focus(): void {
    this.focusCalls.push(1);
  }

  async dispose(): Promise<void> {}

  emit(input: RendererInput): {
    disposition: InputDisposition | void;
    listenerDisposition: InputDisposition | void;
  } {
    const disposition = validateRendererDisposition(this.decideDisposition?.(input));
    const listenerDisposition = validateRendererDisposition(this.listener?.(input));
    return { disposition, listenerDisposition };
  }

  pointer(
    type: PointerInput['type'],
    point: Point,
    options: { pointerId?: number; shift?: boolean } = {},
  ): ReturnType<ToolTestRenderer['emit']> {
    const { viewport } = this.session;
    const worldPoint: Point = {
      x: (point.x - viewport.x) / viewport.zoom,
      y: (point.y - viewport.y) / viewport.zoom,
    };
    return this.emit({
      type,
      pointerId: options.pointerId ?? 1,
      pointerType: 'mouse',
      screenPoint: point,
      worldPoint,
      button: type === 'pointer.move' ? null : 'primary',
      pressedButtons: type === 'pointer.up' || type === 'pointer.cancel' ? [] : ['primary'],
      modifiers: { alt: false, control: false, meta: false, shift: options.shift ?? false },
    });
  }

  keyDown(code: string, key = code): ReturnType<ToolTestRenderer['emit']> {
    return this.emit({
      type: 'key.down',
      key,
      code,
      repeat: false,
      modifiers: { alt: false, control: false, meta: false, shift: false },
    });
  }
}

interface Fixture {
  readonly host: ReturnType<typeof createPluginHost>;
  readonly renderer: ToolTestRenderer;
  readonly kernel: KernelService;
  readonly session: SessionService;
  readonly commands: CommandService;
  readonly tools: InteractionToolService;
  readonly shortcuts: InteractionShortcutService;
  readonly placement: NodePlacementService;
  readonly interaction: PluginInstallation;
  readonly events: DiagnosticEvent[];
  readonly faults: DiagnosticFault[];
}

async function createFixture(): Promise<Fixture> {
  const renderer = new ToolTestRenderer();
  const events: DiagnosticEvent[] = [];
  const faults: DiagnosticFault[] = [];
  const host = createPluginHost({
    diagnostics: {
      sink: (event) => events.push(event),
      faultReporter: (fault) => faults.push(fault),
    },
  });
  let kernel!: KernelService;
  let session!: SessionService;
  let commands!: CommandService;
  let tools!: InteractionToolService;
  let shortcuts!: InteractionShortcutService;
  let placement!: NodePlacementService;

  const interaction = host.install(interactionPlugin);
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(nodeEditingPlugin),
    host.install(sessionPlugin),
    host.install(historyPlugin),
    host.install(createRendererPlugin(() => renderer)),
    interaction,
    host.install(
      definePlugin({
        requires: {
          kernel: kernelService,
          session: sessionService,
          commands: commandService,
          tools: interactionToolService,
          shortcuts: interactionShortcutService,
          placement: nodePlacementService,
        },
        setup(context) {
          kernel = context.services.kernel;
          session = context.services.session;
          commands = context.services.commands;
          tools = context.services.tools;
          shortcuts = context.services.shortcuts;
          placement = context.services.placement;
        },
      }),
    ),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  kernel.transact((tx) => {
    tx.nodes.add({ id: nodeA, type: 'task', position: { x: 20, y: 20 }, size: { width: 40, height: 40 }, data: null });
    tx.nodes.add({ id: nodeB, type: 'task', position: { x: 100, y: 20 }, size: { width: 40, height: 40 }, data: null });
    tx.nodes.add({
      id: nodeC,
      type: 'task',
      position: { x: 260, y: 220 },
      size: { width: 40, height: 40 },
      data: null,
    });
  });
  return { host, renderer, kernel, session, commands, tools, shortcuts, placement, interaction, events, faults };
}

function pointInPolygon(point: Point, polygon: readonly Point[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const xi = polygon[i]!.x;
    const yi = polygon[i]!.y;
    const xj = polygon[j]!.x;
    const yj = polygon[j]!.y;
    const intersects = yi > point.y !== yj > point.y && point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/**
 * Reference external Interaction Tool plugin built strictly on public seams.
 * Draws a closed transient-overlay polygon and commits enclosed Nodes to Selection.
 */
function createLassoSelectionToolPlugin(tracker?: {
  activations: number;
  deactivations: number;
  cancellations: InteractionToolCancelReason[];
  lastContext?: InteractionToolContext;
}) {
  return definePlugin({
    name: 'external-lasso-selection-tool',
    requires: { tools: interactionToolService },
    setup(context) {
      let drawingPointerId: number | undefined;
      let points: Point[] = [];
      let additive = false;

      const tool: InteractionTool = {
        id: 'lasso',
        onActivate(toolContext) {
          if (tracker) {
            tracker.activations += 1;
            tracker.lastContext = toolContext;
          }
        },
        onDeactivate() {
          drawingPointerId = undefined;
          points = [];
          if (tracker) tracker.deactivations += 1;
        },
        onCancel(reason) {
          drawingPointerId = undefined;
          points = [];
          tracker?.cancellations.push(reason);
        },
        onInput(input, toolContext) {
          if (tracker) tracker.lastContext = toolContext;
          if (input.type === 'pointer.down' && input.button === 'primary' && drawingPointerId === undefined) {
            toolContext.focus();
            toolContext.capturePointer(input.pointerId);
            drawingPointerId = input.pointerId;
            additive = input.modifiers.shift || input.modifiers.meta || input.modifiers.control;
            points = [input.worldPoint];
            toolContext.setProjection({
              type: 'transient-overlay',
              paths: [{ kind: 'lasso', closed: false, points: [...points] }],
            });
            return;
          }
          if (input.type === 'pointer.move' && input.pointerId === drawingPointerId) {
            points.push(input.worldPoint);
            toolContext.setProjection({
              type: 'transient-overlay',
              paths: [{ kind: 'lasso', closed: true, points: [...points] }],
            });
            return;
          }
          if (input.type === 'pointer.up' && input.pointerId === drawingPointerId) {
            points.push(input.worldPoint);
            const polygon = points;
            drawingPointerId = undefined;
            points = [];
            toolContext.setProjection(null);
            toolContext.releasePointer(input.pointerId);
            const enclosed: NodeId[] = [];
            for (const node of toolContext.kernel.read().snapshot.nodes) {
              const size = node.size ?? { width: 0, height: 0 };
              const center = { x: node.position.x + size.width / 2, y: node.position.y + size.height / 2 };
              if (pointInPolygon(center, polygon)) enclosed.push(node.id);
            }
            const current = toolContext.session.getSnapshot().selection;
            const nodeIds = additive ? [...current.nodeIds, ...enclosed] : enclosed;
            toolContext.session.setSelection({ nodeIds, edgeIds: additive ? current.edgeIds : [] });
            return;
          }
          if (input.type === 'pointer.cancel' && input.pointerId === drawingPointerId) {
            drawingPointerId = undefined;
            points = [];
            toolContext.setProjection(null);
            toolContext.releasePointer(input.pointerId);
          }
        },
      };

      const registration = context.services.tools.register(tool);
      context.own(() => registration.dispose());
    },
  });
}

test('external Lasso Selection tool draws transient-overlay polygon and commits enclosed selection through single projection authority', async () => {
  const f = await createFixture();
  try {
    expect(f.renderer.inputSubscriptionCount).toBe(1);
    expect(f.tools.getSnapshot()).toEqual({ activeToolId: 'select', toolIds: ['select'] });

    const snapshots: InteractionToolSnapshot[] = [];
    const unsubscribe = f.tools.subscribe(() => snapshots.push(f.tools.getSnapshot()));
    const tracker = { activations: 0, deactivations: 0, cancellations: [] as InteractionToolCancelReason[] };
    const lassoInstallation = f.host.install(createLassoSelectionToolPlugin(tracker));
    await lassoInstallation.whenActive();

    expect(f.renderer.inputSubscriptionCount).toBe(1);
    expect(f.tools.getSnapshot()).toEqual({ activeToolId: 'select', toolIds: ['select', 'lasso'] });
    expect(snapshots).toEqual([{ activeToolId: 'select', toolIds: ['select', 'lasso'] }]);

    f.tools.setActiveTool('lasso');
    expect(tracker.activations).toBe(1);
    expect(f.tools.getSnapshot()).toEqual({ activeToolId: 'lasso', toolIds: ['select', 'lasso'] });

    // Draw a polygon enclosing nodeA (20..60, 20..60) and nodeB (100..140, 20..60), excluding nodeC (260..300, 220..260).
    f.renderer.pointer('pointer.down', { x: 0, y: 0 });
    expect(f.renderer.capturedPointers.has(1)).toBe(true);
    expect(f.renderer.currentProjection).toEqual({
      type: 'transient-overlay',
      paths: [{ kind: 'lasso', closed: false, points: [{ x: 0, y: 0 }] }],
    });

    f.renderer.pointer('pointer.move', { x: 180, y: 0 });
    f.renderer.pointer('pointer.move', { x: 180, y: 100 });
    expect((f.renderer.currentProjection as TransientPathOverlayProjection).paths[0]).toEqual({
      kind: 'lasso',
      closed: true,
      points: [
        { x: 0, y: 0 },
        { x: 180, y: 0 },
        { x: 180, y: 100 },
      ],
    });

    f.renderer.pointer('pointer.up', { x: 0, y: 100 });
    expect(f.renderer.currentProjection).toBeNull();
    expect(f.renderer.capturedPointers.size).toBe(0);
    expect(f.session.getSnapshot().selection.nodeIds).toEqual([nodeA, nodeB]);

    // While lasso is active, clicking on nodeC does not trigger select-mode click selection.
    f.renderer.pointer('pointer.down', { x: 270, y: 230 });
    f.renderer.pointer('pointer.up', { x: 270, y: 230 });
    expect(f.session.getSnapshot().selection.nodeIds).toEqual([]);

    // Switching back to 'select' restores normal built-in click selection.
    f.tools.setActiveTool('select');
    expect(tracker.deactivations).toBe(1);
    f.renderer.pointer('pointer.down', { x: 270, y: 230 });
    f.renderer.pointer('pointer.up', { x: 270, y: 230 });
    expect(f.session.getSnapshot().selection.nodeIds).toEqual([nodeC]);

    unsubscribe();
  } finally {
    await f.host.dispose();
  }
});

test('Escape cancels an active Lasso gesture, clears projection, releases captured pointers, and falls back to select', async () => {
  const f = await createFixture();
  try {
    const tracker = { activations: 0, deactivations: 0, cancellations: [] as InteractionToolCancelReason[] };
    await f.host.install(createLassoSelectionToolPlugin(tracker)).whenActive();
    f.tools.setActiveTool('lasso');

    f.renderer.pointer('pointer.down', { x: 0, y: 0 }, { pointerId: 7 });
    f.renderer.pointer('pointer.move', { x: 180, y: 0 }, { pointerId: 7 });
    f.renderer.pointer('pointer.move', { x: 180, y: 100 }, { pointerId: 7 });
    expect(f.renderer.currentProjection?.type).toBe('transient-overlay');
    expect(f.renderer.capturedPointers.has(7)).toBe(true);

    const { disposition, listenerDisposition } = f.renderer.keyDown('Escape');
    expect(disposition).toEqual({ defaultAction: 'prevent' });
    expect(listenerDisposition).toEqual({ defaultAction: 'prevent' });
    expect(f.tools.getSnapshot().activeToolId).toBe('select');
    expect(f.renderer.currentProjection).toBeNull();
    expect(f.renderer.capturedPointers.size).toBe(0);
    expect(f.renderer.releaseHistory).toContain(7);
    expect(tracker.cancellations).toEqual(['escape']);
    expect(tracker.deactivations).toBe(1);
    expect(f.session.getSnapshot().selection.nodeIds).toEqual([]);

    // Late pointer.up after Escape does not commit lasso selection.
    f.renderer.pointer('pointer.up', { x: 0, y: 100 }, { pointerId: 7 });
    expect(f.session.getSnapshot().selection.nodeIds).toEqual([]);
  } finally {
    await f.host.dispose();
  }
});

test('switching tools mid-gesture synchronously clears projection, releases pointers, and switches to target tool', async () => {
  const f = await createFixture();
  try {
    const tracker = { activations: 0, deactivations: 0, cancellations: [] as InteractionToolCancelReason[] };
    await f.host.install(createLassoSelectionToolPlugin(tracker)).whenActive();
    let otherActivated = 0;
    const otherRegistration = f.tools.register({
      id: 'annotate',
      onActivate() {
        otherActivated += 1;
      },
    });

    f.tools.setActiveTool('lasso');
    f.renderer.pointer('pointer.down', { x: 0, y: 0 }, { pointerId: 3 });
    f.renderer.pointer('pointer.move', { x: 100, y: 100 }, { pointerId: 3 });
    expect(f.renderer.currentProjection?.type).toBe('transient-overlay');
    expect(f.renderer.capturedPointers.has(3)).toBe(true);

    f.tools.setActiveTool('annotate');
    expect(f.tools.getSnapshot().activeToolId).toBe('annotate');
    expect(f.renderer.currentProjection).toBeNull();
    expect(f.renderer.capturedPointers.size).toBe(0);
    expect(tracker.cancellations).toEqual(['switch']);
    expect(tracker.deactivations).toBe(1);
    expect(otherActivated).toBe(1);

    // Switching back to select from an idle custom tool works cleanly.
    f.tools.setActiveTool('select');
    expect(f.tools.getSnapshot().activeToolId).toBe('select');
    otherRegistration.dispose();
  } finally {
    await f.host.dispose();
  }
});

test('Document reset via establishHistoryBaselineCommand and origin=reset cancels active tool, clears projection, releases pointers, and falls back to select', async () => {
  const f = await createFixture();
  try {
    const tracker = { activations: 0, deactivations: 0, cancellations: [] as InteractionToolCancelReason[] };
    await f.host.install(createLassoSelectionToolPlugin(tracker)).whenActive();

    // 1. Canonical Document reset via establishHistoryBaselineCommand.
    f.tools.setActiveTool('lasso');
    f.renderer.pointer('pointer.down', { x: 0, y: 0 }, { pointerId: 11 });
    f.renderer.pointer('pointer.move', { x: 120, y: 80 }, { pointerId: 11 });
    expect(f.renderer.currentProjection?.type).toBe('transient-overlay');
    expect(f.renderer.capturedPointers.has(11)).toBe(true);

    await f.commands.execute(establishHistoryBaselineCommand, (tx) => {
      for (const node of f.kernel.read().snapshot.nodes) tx.nodes.remove(node.id);
      tx.nodes.add({
        id: nodeId('fresh'),
        type: 'task',
        position: { x: 10, y: 10 },
        size: { width: 40, height: 40 },
        data: null,
      });
    });

    expect(f.tools.getSnapshot().activeToolId).toBe('select');
    expect(f.renderer.currentProjection).toBeNull();
    expect(f.renderer.capturedPointers.size).toBe(0);
    expect(tracker.cancellations).toEqual(['reset']);
    expect(tracker.deactivations).toBe(1);

    // 2. Direct Document reset commit metadata (origin: 'reset').
    f.tools.setActiveTool('lasso');
    f.renderer.pointer('pointer.down', { x: 0, y: 0 }, { pointerId: 12 });
    f.renderer.pointer('pointer.move', { x: 80, y: 80 }, { pointerId: 12 });
    expect(f.renderer.currentProjection?.type).toBe('transient-overlay');
    expect(f.renderer.capturedPointers.has(12)).toBe(true);

    f.kernel.transact(
      (tx) => {
        tx.nodes.add({ id: nodeId('reset-node'), type: 'task', position: { x: 50, y: 50 }, data: null });
      },
      { origin: 'reset' },
    );

    expect(f.tools.getSnapshot().activeToolId).toBe('select');
    expect(f.renderer.currentProjection).toBeNull();
    expect(f.renderer.capturedPointers.size).toBe(0);
    expect(tracker.cancellations).toEqual(['reset', 'reset']);
    expect(tracker.deactivations).toBe(2);
  } finally {
    await f.host.dispose();
  }
});

test('plugin and registration dispose synchronously cancels active tool, clears projection, releases captured pointers, and preserves replacement identity', async () => {
  const f = await createFixture();
  try {
    const tracker = { activations: 0, deactivations: 0, cancellations: [] as InteractionToolCancelReason[] };
    const installation = f.host.install(createLassoSelectionToolPlugin(tracker));
    await installation.whenActive();
    f.tools.setActiveTool('lasso');

    f.renderer.pointer('pointer.down', { x: 0, y: 0 }, { pointerId: 5 });
    f.renderer.pointer('pointer.move', { x: 150, y: 90 }, { pointerId: 5 });
    expect(f.renderer.currentProjection?.type).toBe('transient-overlay');
    expect(f.renderer.capturedPointers.has(5)).toBe(true);

    await installation.dispose();

    expect(f.tools.getSnapshot()).toEqual({ activeToolId: 'select', toolIds: ['select'] });
    expect(f.renderer.currentProjection).toBeNull();
    expect(f.renderer.capturedPointers.size).toBe(0);
    expect(tracker.cancellations).toEqual(['dispose']);
    expect(tracker.deactivations).toBe(1);

    // Re-registering the same ID after disposal works, and an old handle cannot dispose the replacement.
    const first = f.tools.register({ id: 'lasso' });
    first.dispose();
    const second = f.tools.register({ id: 'lasso' });
    first.dispose();
    expect(f.tools.getSnapshot().toolIds).toEqual(['select', 'lasso']);
    second.dispose();
    expect(f.tools.getSnapshot().toolIds).toEqual(['select']);
  } finally {
    await f.host.dispose();
  }
});

test('rejects reserved ID, duplicate ID, invalid tool definitions, and unknown active tool IDs with structured InteractionError', async () => {
  const f = await createFixture();
  try {
    expect(() => f.tools.register({ id: 'select' })).toThrow(InteractionError);
    try {
      f.tools.register({ id: 'select' });
    } catch (error) {
      expect(error).toBeInstanceOf(InteractionError);
      expect((error as InteractionError).code).toBe('RESERVED_TOOL_ID');
    }

    const registration = f.tools.register({ id: 'custom' });
    try {
      f.tools.register({ id: 'custom' });
      throw new Error('Expected duplicate registration to fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(InteractionError);
      expect((error as InteractionError).code).toBe('TOOL_ALREADY_REGISTERED');
    }

    for (const invalid of [
      null,
      'lasso',
      [],
      { id: '' },
      { id: '   ' },
      { id: ' padded ' },
      { id: 'bad-cb', onInput: 'nope' },
      { id: 'bad-act', onActivate: 42 },
      { id: 'bad-deact', onDeactivate: {} },
      { id: 'bad-cancel', onCancel: false },
      { id: 'bad-disp', decideDisposition: [] },
    ]) {
      try {
        f.tools.register(invalid as never);
        throw new Error('Expected invalid tool to throw.');
      } catch (error) {
        expect(error).toBeInstanceOf(InteractionError);
        expect((error as InteractionError).code).toBe('INVALID_TOOL');
      }
    }

    try {
      f.tools.setActiveTool('missing-tool');
      throw new Error('Expected unknown tool to throw.');
    } catch (error) {
      expect(error).toBeInstanceOf(InteractionError);
      expect((error as InteractionError).code).toBe('TOOL_NOT_FOUND');
    }

    try {
      f.tools.setActiveTool('');
      throw new Error('Expected empty tool id to throw.');
    } catch (error) {
      expect(error).toBeInstanceOf(InteractionError);
      expect((error as InteractionError).code).toBe('INVALID_TOOL');
    }

    registration.dispose();
  } finally {
    await f.host.dispose();
  }
});

test('rejects stale, inactive, and disposed setProjection and pointer calls without overwriting Renderer state', async () => {
  const f = await createFixture();
  try {
    let epochOneContext: InteractionToolContext | undefined;
    let epochTwoContext: InteractionToolContext | undefined;
    let cancelWriteError: unknown;
    let activationCount = 0;

    const registration: InteractionToolRegistration = f.tools.register({
      id: 'guarded',
      onActivate(ctx) {
        activationCount += 1;
        if (activationCount === 1) epochOneContext = ctx;
        else epochTwoContext = ctx;
      },
      onCancel() {
        try {
          epochOneContext?.setProjection({
            type: 'transient-overlay',
            paths: [{ kind: 'leak', points: [{ x: 0, y: 0 }] }],
          });
        } catch (error) {
          cancelWriteError = error;
        }
      },
    });

    f.tools.setActiveTool('guarded');
    expect(epochOneContext).toBeDefined();
    epochOneContext!.setProjection({
      type: 'transient-overlay',
      paths: [{ kind: 'ok', points: [{ x: 1, y: 2 }] }],
    });
    expect(f.renderer.currentProjection?.type).toBe('transient-overlay');

    // Switch back to select -> epochOneContext is rejected even inside onCancel.
    f.tools.setActiveTool('select');
    expect(cancelWriteError).toBeInstanceOf(InteractionError);
    expect((cancelWriteError as InteractionError).code).toBe('TOOL_INACTIVE');
    expect(f.renderer.currentProjection).toBeNull();

    const interactionsBeforeStale = f.renderer.interactions.length;
    for (const op of [
      () =>
        epochOneContext!.setProjection({
          type: 'transient-overlay',
          paths: [{ kind: 'stale', points: [{ x: 1, y: 1 }] }],
        }),
      () => epochOneContext!.capturePointer(1),
      () => epochOneContext!.releasePointer(1),
      () => epochOneContext!.hitTest({ x: 10, y: 10 }),
      () => epochOneContext!.focus(),
    ]) {
      try {
        op();
        throw new Error('Expected inactive context call to throw.');
      } catch (error) {
        expect(error).toBeInstanceOf(InteractionError);
        expect((error as InteractionError).code).toBe('TOOL_INACTIVE');
      }
    }
    expect(f.renderer.interactions.length).toBe(interactionsBeforeStale);

    // Re-activating the same tool creates a fresh epoch; epochOneContext stays permanently stale.
    f.tools.setActiveTool('guarded');
    expect(epochTwoContext).toBeDefined();
    try {
      epochOneContext!.setProjection({
        type: 'transient-overlay',
        paths: [{ kind: 'stale-epoch', points: [{ x: 0, y: 0 }] }],
      });
      throw new Error('Expected stale epoch write to throw.');
    } catch (error) {
      expect(error).toBeInstanceOf(InteractionError);
      expect((error as InteractionError).code).toBe('TOOL_INACTIVE');
    }

    // Active epochTwoContext succeeds.
    epochTwoContext!.setProjection({
      type: 'transient-overlay',
      paths: [{ kind: 'epoch-two', points: [{ x: 5, y: 6 }] }],
    });
    expect(f.renderer.currentProjection?.type).toBe('transient-overlay');

    // Disposing registration makes epochTwoContext throw TOOL_DISPOSED even if another tool reuses 'guarded'.
    registration.dispose();
    expect(f.renderer.currentProjection).toBeNull();
    const replacement = f.tools.register({ id: 'guarded' });
    f.tools.setActiveTool('guarded');
    try {
      epochTwoContext!.setProjection({
        type: 'transient-overlay',
        paths: [{ kind: 'disposed', points: [{ x: 9, y: 9 }] }],
      });
      throw new Error('Expected disposed registration write to throw.');
    } catch (error) {
      expect(error).toBeInstanceOf(InteractionError);
      expect((error as InteractionError).code).toBe('TOOL_DISPOSED');
    }
    expect(f.renderer.currentProjection).toBeNull();
    replacement.dispose();
  } finally {
    await f.host.dispose();
  }
});

test('multi-pointer capture, forgotten pointer.up release, built-in gesture switch, placement, shortcuts, and Activation disposal stay clean', async () => {
  const f = await createFixture();
  try {
    // Multi-pointer capture cleanup on Escape.
    const multiReg = f.tools.register({
      id: 'multi',
      onInput(input, ctx) {
        if (input.type === 'pointer.down') {
          ctx.capturePointer(input.pointerId);
          ctx.setProjection({
            type: 'transient-overlay',
            paths: [{ kind: 'multi', points: [input.worldPoint] }],
          });
        } else if (input.type === 'pointer.up') {
          ctx.setProjection(null);
        }
      },
    });
    f.tools.setActiveTool('multi');
    f.renderer.pointer('pointer.down', { x: 10, y: 10 }, { pointerId: 1 });
    f.renderer.pointer('pointer.down', { x: 20, y: 20 }, { pointerId: 2 });
    expect(Array.from(f.renderer.capturedPointers).sort()).toEqual([1, 2]);
    f.renderer.keyDown('Escape');
    expect(f.renderer.capturedPointers.size).toBe(0);
    expect(f.renderer.currentProjection).toBeNull();

    // Auto-release pointer on pointer.up even if the tool forgets to call releasePointer.
    f.tools.setActiveTool('multi');
    f.renderer.pointer('pointer.down', { x: 10, y: 10 }, { pointerId: 9 });
    expect(f.renderer.capturedPointers.has(9)).toBe(true);
    f.renderer.pointer('pointer.up', { x: 10, y: 10 }, { pointerId: 9 });
    expect(f.renderer.capturedPointers.has(9)).toBe(false);
    f.tools.setActiveTool('select');

    // Switching from an active built-in box-selection cancels the built-in gesture cleanly.
    f.renderer.pointer('pointer.down', { x: 0, y: 0 }, { pointerId: 4 });
    f.renderer.pointer('pointer.move', { x: 80, y: 80 }, { pointerId: 4 });
    expect(f.renderer.currentProjection?.type).toBe('box-selection');
    expect(f.renderer.capturedPointers.has(4)).toBe(true);
    f.tools.setActiveTool('multi');
    expect(f.renderer.currentProjection).toBeNull();
    expect(f.renderer.capturedPointers.size).toBe(0);

    // Placement fails with PLACEMENT_BUSY while a custom tool holds an active gesture,
    // and switches back to 'select' when the custom tool is idle.
    f.renderer.pointer('pointer.down', { x: 10, y: 10 }, { pointerId: 6 });
    try {
      f.placement.begin(({ worldPoint }) => ({ id: nodeId('p'), type: 'task', position: worldPoint, data: null }));
      throw new Error('Expected PLACEMENT_BUSY.');
    } catch (error) {
      expect(error).toBeInstanceOf(InteractionError);
      expect((error as InteractionError).code).toBe('PLACEMENT_BUSY');
    }
    f.renderer.keyDown('Escape');
    f.tools.setActiveTool('multi');
    const armed = f.placement.begin(({ worldPoint }) => ({
      id: nodeId('p'),
      type: 'task',
      position: worldPoint,
      data: null,
    }));
    expect(f.tools.getSnapshot().activeToolId).toBe('select');
    // Switching back to custom tool cancels armed placement.
    f.tools.setActiveTool('multi');
    expect(await armed.result).toEqual({ type: 'cancelled' });

    // Registered shortcut is rejected while custom tool captures a pointer, and runs when idle.
    let shortcutRuns = 0;
    const cmd = defineCommand<void, void>('test.tool.shortcut');
    const cmdReg = f.commands.register(cmd, () => {
      shortcutRuns += 1;
    });
    const scReg = f.shortcuts.register({
      shortcut: defineInteractionShortcut({
        code: 'KeyK',
        modifierAlternatives: [{ alt: false, control: false, meta: false, shift: false }],
      }),
      command: cmd,
    });
    f.renderer.pointer('pointer.down', { x: 10, y: 10 }, { pointerId: 8 });
    f.renderer.keyDown('KeyK', 'k');
    await Promise.resolve();
    expect(shortcutRuns).toBe(0);
    f.renderer.pointer('pointer.up', { x: 10, y: 10 }, { pointerId: 8 });
    f.renderer.keyDown('KeyK', 'k');
    await Promise.resolve();
    expect(shortcutRuns).toBe(1);
    await scReg.dispose();
    await cmdReg.dispose();

    // Disposing interactionPlugin Activation while custom tool holds pointer + projection cleans up completely.
    f.renderer.pointer('pointer.down', { x: 10, y: 10 }, { pointerId: 15 });
    expect(f.renderer.capturedPointers.has(15)).toBe(true);
    expect(f.renderer.currentProjection?.type).toBe('transient-overlay');
    await f.interaction.dispose();
    expect(f.renderer.capturedPointers.size).toBe(0);
    expect(f.renderer.currentProjection).toBeNull();
    expect(() => f.tools.getSnapshot()).toThrow(InteractionError);
    multiReg.dispose();
  } finally {
    await f.host.dispose();
  }
});

test('failing onActivate rolls back to select and subscriber faults report through toolFault', async () => {
  const f = await createFixture();
  try {
    const activationError = new Error('boom onActivate');
    let failedContext: InteractionToolContext | undefined;
    const brokenReg = f.tools.register({
      id: 'broken',
      onActivate(ctx) {
        failedContext = ctx;
        ctx.setProjection({ type: 'transient-overlay', paths: [{ kind: 'partial', points: [{ x: 0, y: 0 }] }] });
        throw activationError;
      },
    });
    expect(() => f.tools.setActiveTool('broken')).toThrow(activationError);
    expect(f.tools.getSnapshot().activeToolId).toBe('select');
    expect(f.renderer.currentProjection).toBeNull();
    expect(() => failedContext!.setProjection(null)).toThrow(InteractionError);
    brokenReg.dispose();

    const subscriberFailure = new Error('subscriber failure');
    const seen: string[] = [];
    const stopBad = f.tools.subscribe(() => {
      throw subscriberFailure;
    });
    const stopGood = f.tools.subscribe(() => {
      seen.push(f.tools.getSnapshot().activeToolId);
    });
    const goodReg = f.tools.register({ id: 'good' });
    f.tools.setActiveTool('good');
    expect(seen).toEqual(['select', 'good']);
    expect(
      f.faults.some(
        (fault) => fault.event.name === interactionDiagnosticEvents.toolFault && fault.error === subscriberFailure,
      ),
    ).toBe(true);
    stopBad();
    stopGood();
    goodReg.dispose();

    // Failing onCancel still clears projection, releases pointers, and falls back to select.
    const cancelError = new Error('boom onCancel');
    const throwingCancelReg = f.tools.register({
      id: 'throwing-cancel',
      decideDisposition(input) {
        return input.type === 'wheel' ? { defaultAction: 'prevent' } : undefined;
      },
      onInput(input, ctx) {
        if (input.type === 'pointer.down') {
          ctx.capturePointer(input.pointerId);
          ctx.setProjection({ type: 'transient-overlay', paths: [{ kind: 'err', points: [input.worldPoint] }] });
        }
      },
      onCancel() {
        throw cancelError;
      },
    });
    f.tools.setActiveTool('throwing-cancel');
    expect(
      f.renderer.emit({
        type: 'wheel',
        screenPoint: { x: 10, y: 10 },
        worldPoint: { x: 10, y: 10 },
        deltaX: 0,
        deltaY: 10,
        modifiers: { alt: false, control: false, meta: false, shift: false },
      }).disposition,
    ).toEqual({ defaultAction: 'prevent' });
    f.renderer.pointer('pointer.down', { x: 10, y: 10 }, { pointerId: 21 });
    expect(() => f.tools.setActiveTool('select')).toThrow(cancelError);
    expect(f.tools.getSnapshot().activeToolId).toBe('select');
    expect(f.renderer.currentProjection).toBeNull();
    expect(f.renderer.capturedPointers.size).toBe(0);
    throwingCancelReg.dispose();
  } finally {
    await f.host.dispose();
  }
});

test('setProjection captures immutable snapshots, diagnostics enforce active epoch, projection-only gestures block shortcuts, and reentrant lifecycle transitions stay consistent', async () => {
  const f = await createFixture();
  try {
    // 1. Captured projection resists caller mutation across Kernel and Session updates.
    let savedCtx!: InteractionToolContext;
    const seenDuringCallbacks: string[] = [];
    const toolA = f.tools.register({
      id: 'tool-a',
      onActivate(ctx) {
        savedCtx = ctx;
        seenDuringCallbacks.push(`activate:${f.tools.getSnapshot().activeToolId}`);
      },
      onCancel() {
        seenDuringCallbacks.push(`cancel:${f.tools.getSnapshot().activeToolId}`);
      },
      onDeactivate() {
        seenDuringCallbacks.push(`deactivate:${f.tools.getSnapshot().activeToolId}`);
      },
    });

    f.tools.setActiveTool('tool-a');
    const mutablePoints = [
      { x: 10, y: 20 },
      { x: 50, y: 60 },
    ];
    const mutablePaths = [{ kind: 'lasso', closed: true, points: mutablePoints }];
    savedCtx.setProjection({ type: 'transient-overlay', paths: mutablePaths });

    // Mutate caller payload after setProjection, then trigger non-reset Kernel and Session updates.
    mutablePoints[0]!.x = 9999;
    mutablePoints.push({ x: 888, y: 777 });
    mutablePaths.length = 0;
    f.kernel.transact((tx) => {
      tx.nodes.add({ id: nodeId('unrelated-commit'), type: 'task', position: { x: 400, y: 400 }, data: null });
    });
    f.session.setViewport({ x: 5, y: 5, zoom: 1 });
    expect(f.renderer.currentProjection).toEqual({
      type: 'transient-overlay',
      paths: [
        {
          kind: 'lasso',
          closed: true,
          points: [
            { x: 10, y: 20 },
            { x: 50, y: 60 },
          ],
        },
      ],
    });

    // 2. Projection-only tool gesture (without pointer capture) blocks shortcuts until projection clears.
    let shortcutRuns = 0;
    const cmd = defineCommand<void, void>('test.tool.projection-shortcut');
    const cmdReg = f.commands.register(cmd, () => {
      shortcutRuns += 1;
    });
    const scReg = f.shortcuts.register({
      shortcut: defineInteractionShortcut({
        code: 'KeyJ',
        modifierAlternatives: [{ alt: false, control: false, meta: false, shift: false }],
      }),
      command: cmd,
    });
    f.renderer.keyDown('KeyJ', 'j');
    await Promise.resolve();
    expect(shortcutRuns).toBe(0);
    savedCtx.setProjection(null);
    f.renderer.keyDown('KeyJ', 'j');
    await Promise.resolve();
    expect(shortcutRuns).toBe(1);
    await scReg.dispose();
    await cmdReg.dispose();

    // 3. Tool diagnostics tag toolId while active and reject calls after deactivation or disposal.
    savedCtx.diagnostics.emit({ name: 'test.tool.active', level: 'info', attributes: { phase: 'run' } });
    expect(f.events.at(-1)?.attributes).toEqual({ phase: 'run', toolId: 'tool-a' });
    const toolFaultErr = new Error('active tool fault');
    savedCtx.diagnostics.reportFault(toolFaultErr, { name: 'test.tool.fault' });
    expect(f.faults.at(-1)?.event.attributes).toEqual({ toolId: 'tool-a' });

    f.tools.setActiveTool('select');
    expect(seenDuringCallbacks).toEqual(['activate:tool-a', 'cancel:select', 'deactivate:select']);
    for (const op of [
      () => savedCtx.diagnostics.emit({ name: 'test.tool.stale', level: 'info' }),
      () => savedCtx.diagnostics.reportFault(new Error('stale'), { name: 'test.tool.stale-fault' }),
    ]) {
      try {
        op();
        throw new Error('Expected stale diagnostics call to fail.');
      } catch (error) {
        expect(error).toBeInstanceOf(InteractionError);
        expect((error as InteractionError).code).toBe('TOOL_INACTIVE');
      }
    }

    // 4. Reentrant setActiveTool('select') during A -> B switch aborts B activation
    //    and defers subscriber notification until after A.onDeactivate() completes.
    let bActivated = 0;
    const switchTrace: string[] = [];
    const toolB = f.tools.register({
      id: 'tool-b',
      onActivate() {
        bActivated += 1;
      },
    });
    const guardReg = f.tools.register({
      id: 'guard-switch',
      onCancel(reason) {
        switchTrace.push(`cancel:${f.tools.getSnapshot().activeToolId}`);
        if (reason === 'switch') f.tools.setActiveTool('select');
      },
      onDeactivate() {
        switchTrace.push(`deactivate:${f.tools.getSnapshot().activeToolId}`);
      },
    });
    f.tools.setActiveTool('guard-switch');
    const stopTrace = f.tools.subscribe(() => {
      switchTrace.push(`notify:${f.tools.getSnapshot().activeToolId}`);
    });
    f.tools.setActiveTool('tool-b');
    stopTrace();
    expect(f.tools.getSnapshot().activeToolId).toBe('select');
    expect(bActivated).toBe(0);
    expect(switchTrace).toEqual(['cancel:select', 'deactivate:select', 'notify:select']);
    guardReg.dispose();

    // 5. Reentrant tool reactivation inside placement.begin()'s switch teardown throws PLACEMENT_BUSY without arming.
    const hijackReg = f.tools.register({
      id: 'hijack',
      onDeactivate() {
        f.tools.setActiveTool('tool-b');
      },
    });
    f.tools.setActiveTool('hijack');
    try {
      f.placement.begin(({ worldPoint }) => ({ id: nodeId('never'), type: 'task', position: worldPoint, data: null }));
      throw new Error('Expected PLACEMENT_BUSY when teardown re-activates another tool.');
    } catch (error) {
      expect(error).toBeInstanceOf(InteractionError);
      expect((error as InteractionError).code).toBe('PLACEMENT_BUSY');
    }
    expect(f.tools.getSnapshot().activeToolId).toBe('tool-b');
    hijackReg.dispose();
    toolB.dispose();
    toolA.dispose();
  } finally {
    await f.host.dispose();
  }
});

test('toolDiagnostics enforces DiagnosticsError validation and preserves faults on invalid reportFault inputs', async () => {
  const f = await createFixture();
  try {
    let toolCtx!: InteractionToolContext;
    const reg = f.tools.register({
      id: 'diag-strict',
      onActivate(ctx) {
        toolCtx = ctx;
      },
    });
    f.tools.setActiveTool('diag-strict');

    // Spoofed valid toolId is overridden by active tool id.
    toolCtx.diagnostics.emit({
      name: 'test.tool.override',
      level: 'info',
      attributes: { phase: 'ok', toolId: 'spoofed' },
    });
    expect(f.events.at(-1)?.attributes).toEqual({ phase: 'ok', toolId: 'diag-strict' });

    // Non-plain object, accessor (without invoking getter), non-enumerable symbol key, and invalid caller toolId fail emit.
    let getterCalls = 0;
    const accessorAttrs = Object.defineProperty({}, 'secret', {
      enumerable: true,
      get() {
        getterCalls += 1;
        return 'leaked';
      },
    });
    const symbolAttrs = Object.defineProperty({ ok: 1 }, Symbol('hidden'), {
      enumerable: false,
      value: 'secret',
    });
    for (const invalidAttributes of [new Date(), accessorAttrs, symbolAttrs, { toolId: Number.NaN }]) {
      try {
        toolCtx.diagnostics.emit({
          name: 'test.tool.invalid',
          level: 'info',
          attributes: invalidAttributes as never,
        });
        throw new Error('Expected invalid attributes to throw DiagnosticsError.');
      } catch (error) {
        expect(error).toBeInstanceOf(DiagnosticsError);
        expect((error as DiagnosticsError).code).toBe('INVALID_DIAGNOSTIC_VALUE');
      }
    }
    expect(getterCalls).toBe(0);

    // Invalid attributes in reportFault emit faultReportingFault preserving original error and contractCode.
    const originalAttrFault = new Error('original attribute fault');
    toolCtx.diagnostics.reportFault(originalAttrFault, {
      name: 'test.tool.bad-fault-attrs',
      attributes: new Date() as never,
    });
    const badAttrFault = f.faults.at(-1)!;
    expect(badAttrFault.event.name).toBe(diagnosticEvents.faultReportingFault);
    expect(badAttrFault.event.attributes).toEqual({
      attemptedEventName: 'test.tool.bad-fault-attrs',
      contractCode: 'INVALID_DIAGNOSTIC_VALUE',
    });
    expect(badAttrFault.error).toBeInstanceOf(AggregateError);
    expect((badAttrFault.error as AggregateError).errors[0]).toBe(originalAttrFault);
    expect((badAttrFault.error as AggregateError).errors[1]).toBeInstanceOf(DiagnosticsError);

    // Throwing getters on reportFault input are invoked once and preserve original error through faultReportingFault.
    let nameGetterCalls = 0;
    const nameGetterError = new Error('name getter boom');
    const originalNameFault = new Error('original name fault');
    toolCtx.diagnostics.reportFault(originalNameFault, {
      get name(): string {
        nameGetterCalls += 1;
        throw nameGetterError;
      },
    });
    expect(nameGetterCalls).toBe(1);
    const badNameFault = f.faults.at(-1)!;
    expect(badNameFault.event.name).toBe(diagnosticEvents.faultReportingFault);
    expect(badNameFault.error).toBeInstanceOf(AggregateError);
    expect((badNameFault.error as AggregateError).errors).toEqual([originalNameFault, nameGetterError]);

    let attrGetterCalls = 0;
    const attrGetterError = new Error('attributes getter boom');
    const originalAttrGetterFault = new Error('original attr getter fault');
    toolCtx.diagnostics.reportFault(originalAttrGetterFault, {
      name: 'test.tool.throwing-attrs',
      get attributes(): never {
        attrGetterCalls += 1;
        throw attrGetterError;
      },
    });
    expect(attrGetterCalls).toBe(1);
    const badAttrGetterFault = f.faults.at(-1)!;
    expect(badAttrGetterFault.event.name).toBe(diagnosticEvents.faultReportingFault);
    expect(badAttrGetterFault.event.attributes).toEqual({
      attemptedEventName: 'test.tool.throwing-attrs',
      contractCode: 'UNKNOWN_CONTRACT_FAILURE',
    });
    expect(badAttrGetterFault.error).toBeInstanceOf(AggregateError);
    expect((badAttrGetterFault.error as AggregateError).errors).toEqual([originalAttrGetterFault, attrGetterError]);

    reg.dispose();
  } finally {
    await f.host.dispose();
  }
});

test('throwing or malformed tool decideDisposition reports toolFault without leaking pointer capture or blocking gestures', async () => {
  const f = await createFixture();
  try {
    const dispositionError = new Error('boom decideDisposition');
    let mode: 'throw' | 'malformed' | 'prevent' = 'throw';
    const reg = f.tools.register({
      id: 'flaky-disposition',
      decideDisposition(input) {
        if (input.type === 'pointer.up' || input.type === 'pointer.cancel') {
          if (mode === 'throw') throw dispositionError;
          if (mode === 'malformed') return { defaultAction: 'allow', extra: true } as unknown as InputDisposition;
        }
        if (input.type === 'wheel' && mode === 'prevent') {
          return { defaultAction: 'prevent' };
        }
        return undefined;
      },
      onInput(input, ctx) {
        if (input.type === 'pointer.down') {
          ctx.capturePointer(input.pointerId);
        }
      },
    });

    f.tools.setActiveTool('flaky-disposition');

    // Throwing decideDisposition on pointer.up still allows handleInput to release pointer capture.
    f.renderer.pointer('pointer.down', { x: 10, y: 10 }, { pointerId: 31 });
    expect(f.renderer.capturedPointers.has(31)).toBe(true);
    const upResult = f.renderer.pointer('pointer.up', { x: 20, y: 20 }, { pointerId: 31 });
    expect(upResult.disposition).toBeUndefined();
    expect(f.renderer.capturedPointers.has(31)).toBe(false);
    const throwFault = f.faults.at(-1)!;
    expect(throwFault.event.name).toBe(interactionDiagnosticEvents.toolFault);
    expect(throwFault.event.attributes).toEqual({ toolId: 'flaky-disposition', phase: 'decideDisposition' });
    expect(throwFault.error).toBe(dispositionError);

    // Malformed decideDisposition on pointer.cancel reports toolFault and releases capture cleanly.
    mode = 'malformed';
    f.renderer.pointer('pointer.down', { x: 10, y: 10 }, { pointerId: 32 });
    expect(f.renderer.capturedPointers.has(32)).toBe(true);
    const cancelResult = f.renderer.pointer('pointer.cancel', { x: 20, y: 20 }, { pointerId: 32 });
    expect(cancelResult.disposition).toBeUndefined();
    expect(f.renderer.capturedPointers.has(32)).toBe(false);
    const malformedFault = f.faults.at(-1)!;
    expect(malformedFault.event.name).toBe(interactionDiagnosticEvents.toolFault);
    expect(malformedFault.event.attributes).toEqual({ toolId: 'flaky-disposition', phase: 'decideDisposition' });
    expect(malformedFault.error).toBeInstanceOf(InteractionError);
    expect((malformedFault.error as InteractionError).code).toBe('INVALID_TOOL');

    // Valid disposition still succeeds and tool is no longer stuck with a leaked active gesture.
    mode = 'prevent';
    expect(
      f.renderer.emit({
        type: 'wheel',
        screenPoint: { x: 10, y: 10 },
        worldPoint: { x: 10, y: 10 },
        deltaX: 0,
        deltaY: 5,
        modifiers: { alt: false, control: false, meta: false, shift: false },
      }).disposition,
    ).toEqual({ defaultAction: 'prevent' });

    const armed = f.placement.begin(({ worldPoint }) => ({
      id: nodeId('after-disposition-fault'),
      type: 'task',
      position: worldPoint,
      data: null,
    }));
    expect(f.tools.getSnapshot().activeToolId).toBe('select');
    armed.cancel();
    expect(await armed.result).toEqual({ type: 'cancelled' });

    reg.dispose();
  } finally {
    await f.host.dispose();
  }
});

test('throwing or malformed tool onInput return isolates faults and releases captured pointers without crashing Renderer', async () => {
  const f = await createFixture();
  try {
    const getterError = new Error('boom onInput disposition getter');
    const inputThrowError = new Error('boom onInput throw');
    let mode: 'malformed' | 'throwing-getter' | 'throw' | 'prevent' = 'malformed';
    const reg = f.tools.register({
      id: 'flaky-on-input',
      onInput(input, ctx) {
        if (input.type === 'pointer.down') {
          ctx.capturePointer(input.pointerId);
          return undefined;
        }
        if (input.type === 'pointer.up' || input.type === 'pointer.cancel') {
          if (mode === 'malformed') {
            return { defaultAction: 'allow', extra: true } as unknown as InputDisposition;
          }
          if (mode === 'throwing-getter') {
            return {
              get defaultAction(): 'prevent' {
                throw getterError;
              },
            };
          }
          if (mode === 'throw') {
            throw inputThrowError;
          }
          return { defaultAction: 'prevent' };
        }
        return undefined;
      },
    });

    f.tools.setActiveTool('flaky-on-input');

    // Malformed onInput disposition on pointer.up reports toolFault, returns undefined, and releases capture.
    f.renderer.pointer('pointer.down', { x: 10, y: 10 }, { pointerId: 41 });
    expect(f.renderer.capturedPointers.has(41)).toBe(true);
    const malformedUp = f.renderer.pointer('pointer.up', { x: 20, y: 20 }, { pointerId: 41 });
    expect(malformedUp.listenerDisposition).toBeUndefined();
    expect(f.renderer.capturedPointers.has(41)).toBe(false);
    const malformedFault = f.faults.at(-1)!;
    expect(malformedFault.event.name).toBe(interactionDiagnosticEvents.toolFault);
    expect(malformedFault.event.attributes).toEqual({ toolId: 'flaky-on-input', phase: 'onInput' });
    expect(malformedFault.error).toBeInstanceOf(InteractionError);
    expect((malformedFault.error as InteractionError).code).toBe('INVALID_TOOL');

    // Throwing defaultAction getter on pointer.up reports toolFault and releases capture.
    mode = 'throwing-getter';
    f.renderer.pointer('pointer.down', { x: 10, y: 10 }, { pointerId: 42 });
    const getterUp = f.renderer.pointer('pointer.up', { x: 20, y: 20 }, { pointerId: 42 });
    expect(getterUp.listenerDisposition).toBeUndefined();
    expect(f.renderer.capturedPointers.has(42)).toBe(false);
    const getterFault = f.faults.at(-1)!;
    expect(getterFault.event.name).toBe(interactionDiagnosticEvents.toolFault);
    expect(getterFault.event.attributes).toEqual({ toolId: 'flaky-on-input', phase: 'onInput' });
    expect(getterFault.error).toBe(getterError);

    // Direct throw from onInput on pointer.cancel reports toolFault and releases capture.
    mode = 'throw';
    f.renderer.pointer('pointer.down', { x: 10, y: 10 }, { pointerId: 43 });
    const throwCancel = f.renderer.pointer('pointer.cancel', { x: 20, y: 20 }, { pointerId: 43 });
    expect(throwCancel.listenerDisposition).toBeUndefined();
    expect(f.renderer.capturedPointers.has(43)).toBe(false);
    const throwFault = f.faults.at(-1)!;
    expect(throwFault.event.name).toBe(interactionDiagnosticEvents.toolFault);
    expect(throwFault.event.attributes).toEqual({ toolId: 'flaky-on-input', phase: 'onInput' });
    expect(throwFault.error).toBe(inputThrowError);

    // Valid onInput disposition passes through normalized as frozen prevent disposition.
    mode = 'prevent';
    f.renderer.pointer('pointer.down', { x: 10, y: 10 }, { pointerId: 44 });
    const validUp = f.renderer.pointer('pointer.up', { x: 20, y: 20 }, { pointerId: 44 });
    expect(validUp.listenerDisposition).toEqual({ defaultAction: 'prevent' });
    expect(Object.isFrozen(validUp.listenerDisposition)).toBe(true);
    expect(f.renderer.capturedPointers.has(44)).toBe(false);

    reg.dispose();
  } finally {
    await f.host.dispose();
  }
});

test('toolDiagnostics rejects non-plain-record and failing Proxy attributes in a single pass without bypassing toolId', async () => {
  const f = await createFixture();
  try {
    let toolCtx!: InteractionToolContext;
    const reg = f.tools.register({
      id: 'diag-boundary',
      onActivate(ctx) {
        toolCtx = ctx;
      },
    });
    f.tools.setActiveTool('diag-boundary');

    // Null-prototype plain records remain accepted and tagged with active toolId.
    const nullProtoAttrs = Object.assign(Object.create(null), { phase: 'null-proto', toolId: 'spoofed' });
    toolCtx.diagnostics.emit({ name: 'test.tool.null-proto', level: 'info', attributes: nullProtoAttrs });
    expect(f.events.at(-1)?.attributes).toEqual({ phase: 'null-proto', toolId: 'diag-boundary' });

    const nonRecordValues: readonly unknown[] = [null, ['arr'], 'str', 42, true, Symbol('sym'), () => {}, new Date()];
    for (const invalidAttributes of nonRecordValues) {
      const eventsBefore = f.events.length;
      try {
        toolCtx.diagnostics.emit({
          name: 'test.tool.non-record',
          level: 'info',
          attributes: invalidAttributes as never,
        });
        throw new Error('Expected non-record attributes to throw DiagnosticsError.');
      } catch (error) {
        expect(error).toBeInstanceOf(DiagnosticsError);
        expect((error as DiagnosticsError).code).toBe('INVALID_DIAGNOSTIC_VALUE');
        expect((error as DiagnosticsError).message).toBe('Diagnostic Event attributes must be JSON-safe.');
        expect((error as DiagnosticsError).cause).toBeInstanceOf(DiagnosticValueError);
        if (invalidAttributes === null) {
          expect((error as DiagnosticsError).details).toEqual({
            path: 'attributes',
            issue: 'NON_PLAIN_OBJECT',
            receivedType: 'null',
          });
        }
      }
      expect(f.events).toHaveLength(eventsBefore);

      const originalError = new Error('original non-record fault');
      toolCtx.diagnostics.reportFault(originalError, {
        name: 'test.tool.non-record-fault',
        attributes: invalidAttributes as never,
      });
      const fault = f.faults.at(-1)!;
      expect(fault.event.name).toBe(diagnosticEvents.faultReportingFault);
      expect(fault.event.attributes).toEqual({
        attemptedEventName: 'test.tool.non-record-fault',
        contractCode: 'INVALID_DIAGNOSTIC_VALUE',
      });
      expect(fault.error).toBeInstanceOf(AggregateError);
      expect((fault.error as AggregateError).errors[0]).toBe(originalError);
      expect((fault.error as AggregateError).errors[1]).toBeInstanceOf(DiagnosticsError);
      expect(((fault.error as AggregateError).errors[1] as DiagnosticsError).cause).toBeInstanceOf(
        DiagnosticValueError,
      );
    }

    // Non-JSON-safe DiagnosticValueError thrown inside normalizeDiagnosticAttributes must wrap with fallback details,
    // while a DiagnosticValueError thrown directly by the input.attributes getter itself propagates verbatim.
    const poisonedCause = new DiagnosticValueError('poisoned', { receivedClass: Symbol('bad') } as never);
    const poisonedProxy = new Proxy(
      {},
      {
        getPrototypeOf() {
          throw poisonedCause;
        },
      },
    );
    const eventsBeforePoison = f.events.length;
    let wrappedPoison: unknown;
    try {
      toolCtx.diagnostics.emit({
        name: 'test.tool.poisoned-details',
        level: 'info',
        attributes: poisonedProxy as never,
      });
    } catch (error) {
      wrappedPoison = error;
    }
    expect(wrappedPoison).toBeInstanceOf(DiagnosticsError);
    expect(wrappedPoison).toMatchObject({
      code: 'INVALID_DIAGNOSTIC_VALUE',
      message: 'Diagnostic Event attributes must be JSON-safe.',
      details: { path: 'attributes', issue: 'INVALID_DIAGNOSTIC_VALUE' },
      cause: poisonedCause,
    });
    expect(f.events).toHaveLength(eventsBeforePoison);

    const poisonFaultOriginal = new Error('original poisoned proxy fault');
    toolCtx.diagnostics.reportFault(poisonFaultOriginal, {
      name: 'test.tool.poisoned-details-fault',
      attributes: poisonedProxy as never,
    });
    const poisonFault = f.faults.at(-1)!;
    expect(poisonFault.event.name).toBe(diagnosticEvents.faultReportingFault);
    expect(poisonFault.event.attributes).toEqual({
      attemptedEventName: 'test.tool.poisoned-details-fault',
      contractCode: 'INVALID_DIAGNOSTIC_VALUE',
    });
    expect(poisonFault.error).toBeInstanceOf(AggregateError);
    expect((poisonFault.error as AggregateError).errors[0]).toBe(poisonFaultOriginal);
    expect((poisonFault.error as AggregateError).errors[1]).toMatchObject({
      code: 'INVALID_DIAGNOSTIC_VALUE',
      details: { path: 'attributes', issue: 'INVALID_DIAGNOSTIC_VALUE' },
      cause: poisonedCause,
    });

    let getterThrown: unknown;
    try {
      toolCtx.diagnostics.emit({
        name: 'test.tool.getter-throws-dve',
        level: 'info',
        get attributes(): never {
          throw poisonedCause;
        },
      });
    } catch (error) {
      getterThrown = error;
    }
    expect(getterThrown).toBe(poisonedCause);

    const getterFaultOriginal = new Error('original getter dve fault');
    toolCtx.diagnostics.reportFault(getterFaultOriginal, {
      name: 'test.tool.getter-throws-dve-fault',
      get attributes(): never {
        throw poisonedCause;
      },
    });
    const getterFault = f.faults.at(-1)!;
    expect(getterFault.event.name).toBe(diagnosticEvents.faultReportingFault);
    expect(getterFault.event.attributes).toEqual({
      attemptedEventName: 'test.tool.getter-throws-dve-fault',
      contractCode: 'UNKNOWN_CONTRACT_FAILURE',
    });
    expect(getterFault.error).toBeInstanceOf(AggregateError);
    expect((getterFault.error as AggregateError).errors[0]).toBe(getterFaultOriginal);
    expect((getterFault.error as AggregateError).errors[1]).toBe(poisonedCause);

    // Callable function inputs must still be mediated through tagToolAttributes for emit and reportFault.
    const eventsBeforeFn = f.events.length;
    expect(() =>
      toolCtx.diagnostics.emit(
        Object.assign(function probeEmitFn() {}, { level: 'info', attributes: ['arr'] }) as never,
      ),
    ).toThrow(expect.objectContaining({ code: 'INVALID_DIAGNOSTIC_VALUE' }));
    expect(f.events).toHaveLength(eventsBeforeFn);

    toolCtx.diagnostics.emit(
      Object.assign(function probeEmitValidFn() {}, {
        level: 'info',
        attributes: { phase: 'callable', toolId: 'spoofed' },
      }) as never,
    );
    expect(f.events.at(-1)?.name).toBe('probeEmitValidFn');
    expect(f.events.at(-1)?.attributes).toEqual({ phase: 'callable', toolId: 'diag-boundary' });

    const fnFaultOriginal = new Error('callable fault');
    toolCtx.diagnostics.reportFault(
      fnFaultOriginal,
      Object.assign(function probeFaultBadFn() {}, { attributes: ['arr'] }) as never,
    );
    expect(f.faults.at(-1)?.event.name).toBe(diagnosticEvents.faultReportingFault);
    expect(f.faults.at(-1)?.event.attributes).toEqual({
      attemptedEventName: 'probeFaultBadFn',
      contractCode: 'INVALID_DIAGNOSTIC_VALUE',
    });

    toolCtx.diagnostics.reportFault(
      fnFaultOriginal,
      Object.assign(function probeFaultValidFn() {}, { attributes: { toolId: 'spoofed' } }) as never,
    );
    expect(f.faults.at(-1)?.event.name).toBe('probeFaultValidFn');
    expect(f.faults.at(-1)?.event.attributes).toEqual({ toolId: 'diag-boundary' });

    // Single-pass getPrototypeOf: a Proxy returning Object.prototype once must not be re-inspected.
    let protoReads = 0;
    const oneShotProto = new Proxy(
      { phase: 'proto-once', toolId: 'spoofed' },
      {
        getPrototypeOf() {
          protoReads += 1;
          return protoReads === 1 ? Object.prototype : Date.prototype;
        },
      },
    );
    toolCtx.diagnostics.emit({
      name: 'test.tool.proto-once',
      level: 'info',
      attributes: oneShotProto as never,
    });
    expect(protoReads).toBe(1);
    expect(f.events.at(-1)?.attributes).toEqual({ phase: 'proto-once', toolId: 'diag-boundary' });

    // Mutating Proxy that presents a Symbol key on call 1 and valid keys + spoofed toolId on call 2+ must fail on pass 1.
    const createOneShotInvalidProxy = () => {
      let ownKeysCalls = 0;
      const secret = Symbol('bad');
      const proxy = new Proxy(
        { phase: 'now-valid', toolId: 'spoofed' },
        {
          ownKeys(target) {
            ownKeysCalls += 1;
            return ownKeysCalls === 1 ? [secret, 'phase', 'toolId'] : Reflect.ownKeys(target);
          },
          getOwnPropertyDescriptor(target, prop) {
            if (prop === secret) {
              return { enumerable: false, configurable: true, value: 'secret' };
            }
            return Reflect.getOwnPropertyDescriptor(target, prop);
          },
        },
      );
      return { proxy, getOwnKeysCalls: () => ownKeysCalls };
    };

    const emitProxy = createOneShotInvalidProxy();
    const eventsBeforeProxy = f.events.length;
    try {
      toolCtx.diagnostics.emit({
        name: 'test.tool.sneaky-emit',
        level: 'info',
        attributes: emitProxy.proxy as never,
      });
      throw new Error('Expected mutating Proxy attributes to fail on pass 1.');
    } catch (error) {
      expect(error).toBeInstanceOf(DiagnosticsError);
      expect((error as DiagnosticsError).code).toBe('INVALID_DIAGNOSTIC_VALUE');
    }
    expect(emitProxy.getOwnKeysCalls()).toBe(1);
    expect(f.events).toHaveLength(eventsBeforeProxy);

    const faultProxy = createOneShotInvalidProxy();
    const originalProxyError = new Error('original proxy fault');
    toolCtx.diagnostics.reportFault(originalProxyError, {
      name: 'test.tool.sneaky-fault',
      attributes: faultProxy.proxy as never,
    });
    expect(faultProxy.getOwnKeysCalls()).toBe(1);
    const proxyFault = f.faults.at(-1)!;
    expect(proxyFault.event.name).toBe(diagnosticEvents.faultReportingFault);
    expect(proxyFault.event.attributes).toEqual({
      attemptedEventName: 'test.tool.sneaky-fault',
      contractCode: 'INVALID_DIAGNOSTIC_VALUE',
    });
    expect(proxyFault.error).toBeInstanceOf(AggregateError);
    expect((proxyFault.error as AggregateError).errors[0]).toBe(originalProxyError);
    expect((proxyFault.error as AggregateError).errors[1]).toBeInstanceOf(DiagnosticsError);

    reg.dispose();
  } finally {
    await f.host.dispose();
  }
});

test('setProjection enforces single-pass ToLength own-index capture and isolates Array values in record slots', async () => {
  const f = await createFixture();
  try {
    let toolCtx!: InteractionToolContext;
    const reg = f.tools.register({
      id: 'proj-boundary',
      onActivate(ctx) {
        toolCtx = ctx;
      },
    });
    f.tools.setActiveTool('proj-boundary');

    // 1. Single-pass ToLength on transient-overlay paths, points, and node-drag nodes.
    let pathValOfCalls = 0;
    const mutatingPaths = new Proxy(
      [
        { kind: 'first', points: [{ x: 1, y: 2 }] },
        { kind: 'second', points: [{ x: 3, y: 4 }] },
      ],
      {
        get(target, key, receiver) {
          if (key === 'length') {
            return {
              valueOf() {
                pathValOfCalls += 1;
                return pathValOfCalls === 1 ? 1.5 : 2;
              },
            };
          }
          return Reflect.get(target, key, receiver);
        },
      },
    );
    toolCtx.setProjection({ type: 'transient-overlay', paths: mutatingPaths as never });
    expect(pathValOfCalls).toBe(1);
    expect(f.renderer.currentProjection).toEqual({
      type: 'transient-overlay',
      paths: [{ kind: 'first', points: [{ x: 1, y: 2 }] }],
    });

    let pointValOfCalls = 0;
    const mutatingPoints = new Proxy(
      [
        { x: 10, y: 20 },
        { x: 30, y: 40 },
      ],
      {
        get(target, key, receiver) {
          if (key === 'length') {
            return {
              valueOf() {
                pointValOfCalls += 1;
                return pointValOfCalls === 1 ? 1.5 : 2;
              },
            };
          }
          return Reflect.get(target, key, receiver);
        },
      },
    );
    toolCtx.setProjection({
      type: 'transient-overlay',
      paths: [{ kind: 'lasso', points: mutatingPoints as never }],
    });
    expect(pointValOfCalls).toBe(1);
    expect(f.renderer.currentProjection).toEqual({
      type: 'transient-overlay',
      paths: [{ kind: 'lasso', points: [{ x: 10, y: 20 }] }],
    });

    let nodeValOfCalls = 0;
    const mutatingNodes = new Proxy(
      [
        { nodeId: nodeA, basePosition: { x: 0, y: 0 }, position: { x: 5, y: 5 } },
        { nodeId: nodeB, basePosition: { x: 10, y: 10 }, position: { x: 15, y: 15 } },
      ],
      {
        get(target, key, receiver) {
          if (key === 'length') {
            return {
              valueOf() {
                nodeValOfCalls += 1;
                return nodeValOfCalls === 1 ? 1.5 : 2;
              },
            };
          }
          return Reflect.get(target, key, receiver);
        },
      },
    );
    toolCtx.setProjection({ type: 'node-drag', nodes: mutatingNodes as never });
    expect(nodeValOfCalls).toBe(1);
    expect(f.renderer.currentProjection).toEqual({
      type: 'node-drag',
      nodes: [{ nodeId: nodeA, basePosition: { x: 0, y: 0 }, position: { x: 5, y: 5 } }],
    });

    // Empty/non-positive lengths do not read index 0.
    for (const emptyLength of [0, -1, 0.5, Number.NaN, undefined, '0']) {
      let lengthReads = 0;
      let indexReads = 0;
      const emptyProxy = new Proxy([{ x: 1, y: 2 }], {
        get(target, key, receiver) {
          if (key === 'length') {
            lengthReads += 1;
            return emptyLength;
          }
          if (key === '0') indexReads += 1;
          return Reflect.get(target, key, receiver);
        },
      });
      toolCtx.setProjection({
        type: 'transient-overlay',
        paths: [{ kind: 'empty', points: emptyProxy as never }],
      });
      expect(lengthReads).toBe(1);
      expect(indexReads).toBe(0);
      expect(f.renderer.currentProjection).toEqual({
        type: 'transient-overlay',
        paths: [{ kind: 'empty', points: [] }],
      });
    }

    // Non-coercible BigInt and Symbol lengths fail with TypeError without reading index 0.
    for (const invalidLength of [1n, Symbol('length')]) {
      let indexReads = 0;
      const badProxy = new Proxy([{ x: 1, y: 2 }], {
        get(target, key, receiver) {
          if (key === 'length') return invalidLength;
          if (key === '0') indexReads += 1;
          return Reflect.get(target, key, receiver);
        },
      });
      expect(() =>
        toolCtx.setProjection({
          type: 'transient-overlay',
          paths: [{ kind: 'bad', points: badProxy as never }],
        }),
      ).toThrow(TypeError);
      expect(indexReads).toBe(0);
    }

    // Sparse arrays must not inherit prototype elements through holes.
    const sparsePoints: Point[] = [];
    sparsePoints.length = 1;
    Object.setPrototypeOf(
      sparsePoints,
      Object.create(Array.prototype, { 0: { value: { x: 99, y: 99 }, enumerable: true } }),
    );
    toolCtx.setProjection({
      type: 'transient-overlay',
      paths: [{ kind: 'sparse', points: sparsePoints }],
    });
    expect(f.renderer.currentProjection).toEqual({
      type: 'transient-overlay',
      paths: [{ kind: 'sparse', points: [undefined as never] }],
    });

    // Non-array mutable objects in collection slots are replaced with empty frozen records.
    const fakePaths = { 0: { kind: 'fake', points: [] } };
    toolCtx.setProjection({ type: 'transient-overlay', paths: fakePaths as never });
    fakePaths[0].kind = 'mutated';
    expect(f.renderer.currentProjection).toEqual({ type: 'transient-overlay', paths: {} as never });
    expect(Object.isFrozen((f.renderer.currentProjection as { paths: object }).paths)).toBe(true);

    // Array elements inside paths and nodes collections are also isolated.
    const arrayPathEntry = Object.assign([], { kind: 'lasso', points: [{ x: 1, y: 2 }] });
    toolCtx.setProjection({ type: 'transient-overlay', paths: [arrayPathEntry as never] });
    arrayPathEntry.kind = 'mutated';
    expect(f.renderer.currentProjection).toEqual({ type: 'transient-overlay', paths: [[] as never] });

    const arrayNodeEntry = Object.assign([], {
      nodeId: nodeA,
      basePosition: { x: 0, y: 0 },
      position: { x: 5, y: 5 },
    });
    toolCtx.setProjection({ type: 'node-drag', nodes: [arrayNodeEntry as never] });
    arrayNodeEntry.position.x = 999;
    expect(f.renderer.currentProjection).toEqual({ type: 'node-drag', nodes: [[] as never] });

    // 2. Caller-owned Arrays in top-level or nested record slots are replaced with empty frozen arrays, never leaked.
    const topArray = Object.assign([], {
      type: 'box-selection',
      rect: { x: 10, y: 20, width: 30, height: 40 },
    });
    toolCtx.setProjection(topArray as never);
    topArray.rect.x = 9999;
    expect(f.renderer.currentProjection).toEqual([] as never);
    expect(Object.isFrozen(f.renderer.currentProjection)).toBe(true);
    expect(Reflect.get(f.renderer.currentProjection as object, 'type')).toBeUndefined();

    const arrayRect = Object.assign([], { x: 10, y: 20, width: 30, height: 40 });
    toolCtx.setProjection({ type: 'box-selection', rect: arrayRect as never });
    arrayRect.x = 8888;
    expect(f.renderer.currentProjection).toEqual({ type: 'box-selection', rect: [] as never });
    expect(Reflect.get((f.renderer.currentProjection as { rect: object }).rect, 'x')).toBeUndefined();

    const arrayPoint = Object.assign([], { x: 5, y: 6 });
    const arrayViewport = Object.assign([], { x: 1, y: 2, zoom: 1 });
    const arrayAnchor = Object.assign([], { nodeId: nodeA, role: 'source' });
    const arrayTarget = Object.assign([], { type: 'valid', anchor: { nodeId: nodeB, role: 'target' } });
    const arrayReason = Object.assign([], { origin: 'rule', code: 'E', message: 'M' });

    toolCtx.setProjection({
      type: 'viewport-pan',
      baseViewport: arrayViewport as never,
      viewport: arrayViewport as never,
    });
    expect(f.renderer.currentProjection).toEqual({
      type: 'viewport-pan',
      baseViewport: [] as never,
      viewport: [] as never,
    });

    toolCtx.setProjection({
      type: 'connection-preview',
      source: arrayAnchor as never,
      pointerWorldPoint: arrayPoint as never,
      target: arrayTarget as never,
    });
    expect(f.renderer.currentProjection).toEqual({
      type: 'connection-preview',
      source: [] as never,
      pointerWorldPoint: [] as never,
      target: [] as never,
    });

    toolCtx.setProjection({
      type: 'connection-preview',
      source: { nodeId: nodeA, role: 'source' },
      pointerWorldPoint: { x: 0, y: 0 },
      target: { type: 'invalid', anchor: { nodeId: nodeB, role: 'target' }, reason: arrayReason as never },
    });
    expect(f.renderer.currentProjection).toEqual({
      type: 'connection-preview',
      source: { nodeId: nodeA, role: 'source' },
      pointerWorldPoint: { x: 0, y: 0 },
      target: { type: 'invalid', anchor: { nodeId: nodeB, role: 'target' }, reason: [] as never },
    });

    // Callable functions in record or collection slots are also isolated rather than retained by reference.
    const fnRect = Object.assign(() => {}, { x: 1, y: 2, width: 3, height: 4 });
    toolCtx.setProjection({ type: 'box-selection', rect: fnRect as never });
    fnRect.x = 999;
    expect(f.renderer.currentProjection).toEqual({ type: 'box-selection', rect: [] as never });

    const fnPaths = Object.assign(() => {}, { 0: { kind: 'fn', points: [] } });
    toolCtx.setProjection({ type: 'transient-overlay', paths: fnPaths as never });
    expect(f.renderer.currentProjection).toEqual({ type: 'transient-overlay', paths: {} as never });

    reg.dispose();
  } finally {
    await f.host.dispose();
  }
});

test('setProjection clears projection on reentrant deactivation, preserves nested updates, and rolls back on throw', async () => {
  const f = await createFixture();
  try {
    let toolCtx!: InteractionToolContext;
    const cancels: InteractionToolCancelReason[] = [];
    const reg = f.tools.register({
      id: 'reentrant-proj',
      onActivate(ctx) {
        toolCtx = ctx;
      },
      onCancel(reason) {
        cancels.push(reason);
      },
    });

    // 1. Reentrant switch back to 'select' during setProjection clears projection and prevents stale reapply.
    f.tools.setActiveTool('reentrant-proj');
    let switched = false;
    f.renderer.onUpdateInteraction = (proj) => {
      if (!switched && proj !== null) {
        switched = true;
        f.tools.setActiveTool('select');
      }
    };
    toolCtx.setProjection({ type: 'transient-overlay', paths: [{ kind: 'first', points: [{ x: 1, y: 2 }] }] });
    f.renderer.onUpdateInteraction = undefined;
    expect(f.tools.getSnapshot().activeToolId).toBe('select');
    expect(f.renderer.currentProjection).toBeNull();
    expect(cancels).toEqual(['switch']);
    f.session.setViewport({ x: 10, y: 10, zoom: 1 });
    expect(f.renderer.currentProjection).toBeNull();

    // 2. Nested setProjection inside updateInteraction keeps the latest projection across subsequent reapplications.
    f.tools.setActiveTool('reentrant-proj');
    const secondProjection: TransientPathOverlayProjection = {
      type: 'transient-overlay',
      paths: [{ kind: 'second', points: [{ x: 50, y: 60 }] }],
    };
    let nestedDone = false;
    f.renderer.onUpdateInteraction = (proj) => {
      if (!nestedDone && proj?.type === 'transient-overlay' && proj.paths[0]?.kind === 'first') {
        nestedDone = true;
        toolCtx.setProjection(secondProjection);
      }
    };
    toolCtx.setProjection({ type: 'transient-overlay', paths: [{ kind: 'first', points: [{ x: 1, y: 2 }] }] });
    f.renderer.onUpdateInteraction = undefined;
    expect(f.renderer.currentProjection).toEqual(secondProjection);
    f.session.setViewport({ x: 20, y: 20, zoom: 1 });
    expect(f.renderer.currentProjection).toEqual(secondProjection);

    // 3. Throwing updateInteraction rolls back currentProjection to the prior snapshot.
    const updateError = new Error('rejected projection update');
    f.renderer.onUpdateInteraction = () => {
      throw updateError;
    };
    expect(() =>
      toolCtx.setProjection({ type: 'transient-overlay', paths: [{ kind: 'bad', points: [{ x: 0, y: 0 }] }] }),
    ).toThrow(updateError);
    f.renderer.onUpdateInteraction = undefined;
    f.session.setViewport({ x: 30, y: 30, zoom: 1 });
    expect(f.renderer.currentProjection).toEqual(secondProjection);

    // 4. Nested setProjection(null) followed by outer projection.update(null) throw must not resurrect prior projection.
    let nestedNullDone = false;
    const outerNullError = new Error('outer null update failed');
    f.renderer.onUpdateInteraction = (proj) => {
      if (!nestedNullDone && proj === null) {
        nestedNullDone = true;
        toolCtx.setProjection(null);
        throw outerNullError;
      }
    };
    expect(() => toolCtx.setProjection(null)).toThrow(outerNullError);
    f.renderer.onUpdateInteraction = undefined;
    expect(f.renderer.currentProjection).toBeNull();
    f.session.setViewport({ x: 35, y: 35, zoom: 1 });
    expect(f.renderer.currentProjection).toBeNull();

    // 5. Reentrant deactivation or switch during captureInteractionProjection fails with TOOL_INACTIVE without painting.
    const otherProjection: TransientPathOverlayProjection = {
      type: 'transient-overlay',
      paths: [{ kind: 'other', points: [{ x: 7, y: 8 }] }],
    };
    const otherReg = f.tools.register({
      id: 'other-tool',
      onActivate(ctx) {
        ctx.setProjection(otherProjection);
      },
    });
    expect(() =>
      toolCtx.setProjection({
        get type(): 'transient-overlay' {
          f.tools.setActiveTool('select');
          return 'transient-overlay';
        },
        paths: [{ kind: 'zombie', points: [{ x: 1, y: 2 }] }],
      }),
    ).toThrow(expect.objectContaining({ domain: 'interaction', code: 'TOOL_INACTIVE' }));
    expect(f.tools.getSnapshot().activeToolId).toBe('select');
    expect(f.renderer.currentProjection).toBeNull();

    f.tools.setActiveTool('reentrant-proj');
    expect(() =>
      toolCtx.setProjection({
        get type(): 'transient-overlay' {
          f.tools.setActiveTool('other-tool');
          return 'transient-overlay';
        },
        paths: [{ kind: 'clobber', points: [{ x: 1, y: 2 }] }],
      }),
    ).toThrow(expect.objectContaining({ domain: 'interaction', code: 'TOOL_INACTIVE' }));
    expect(f.tools.getSnapshot().activeToolId).toBe('other-tool');
    expect(f.renderer.currentProjection).toEqual(otherProjection);
    f.tools.setActiveTool('select');
    otherReg.dispose();

    // 6. Reentrant registration disposal during captureInteractionProjection fails with TOOL_DISPOSED without painting.
    f.tools.setActiveTool('reentrant-proj');
    let disposed = false;
    f.renderer.onUpdateInteraction = (proj) => {
      if (!disposed && proj !== null) {
        disposed = true;
        reg.dispose();
      }
    };
    toolCtx.setProjection({ type: 'transient-overlay', paths: [{ kind: 'disposed', points: [{ x: 3, y: 4 }] }] });
    f.renderer.onUpdateInteraction = undefined;
    expect(f.tools.getSnapshot().activeToolId).toBe('select');
    expect(f.renderer.currentProjection).toBeNull();

    let reg2Ctx!: InteractionToolContext;
    const reg2 = f.tools.register({
      id: 'reentrant-dispose-capture',
      onActivate(ctx) {
        reg2Ctx = ctx;
      },
    });
    f.tools.setActiveTool('reentrant-dispose-capture');
    expect(() =>
      reg2Ctx.setProjection({
        get type(): 'transient-overlay' {
          reg2.dispose();
          return 'transient-overlay';
        },
        paths: [{ kind: 'zombie-disposed', points: [{ x: 9, y: 9 }] }],
      }),
    ).toThrow(expect.objectContaining({ domain: 'interaction', code: 'TOOL_DISPOSED' }));
    expect(f.tools.getSnapshot().activeToolId).toBe('select');
    expect(f.renderer.currentProjection).toBeNull();
  } finally {
    await f.host.dispose();
  }
});

function validateRendererDisposition(received: unknown): InputDisposition | undefined {
  if (received === undefined) return undefined;
  if (typeof received !== 'object' || received === null || Array.isArray(received)) {
    throw new RendererError('INVALID_INPUT_DISPOSITION', 'Renderer Input disposition is malformed.');
  }
  const keys = Reflect.ownKeys(received);
  if (keys.length !== 1 || keys[0] !== 'defaultAction' || Reflect.get(received, 'defaultAction') !== 'prevent') {
    throw new RendererError('INVALID_INPUT_DISPOSITION', 'Renderer Input disposition is malformed.');
  }
  return received as InputDisposition;
}
