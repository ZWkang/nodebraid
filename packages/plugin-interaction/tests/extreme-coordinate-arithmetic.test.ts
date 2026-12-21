import { describe, expect, test } from 'bun:test';

import type { DiagnosticFault } from '@nodebraid/diagnostics';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import { edgeId, nodeId, type CanvasSnapshot, type Point, type Size } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { establishHistoryBaselineCommand, historyPlugin, undoCommand } from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, SessionError, type SessionService } from '@nodebraid/plugin-session';
import type {
  CanvasRenderer,
  HitResult,
  InputModifiers,
  PointerButton,
  PointerInput,
  PointerType,
  RendererDocumentUpdate,
  RendererInput,
  RendererInputListener,
  ScreenPoint,
  WheelInput,
} from '@nodebraid/renderer-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';
import type { SessionSnapshot } from '@nodebraid/session-api';

import {
  InteractionError,
  interactionDiagnosticEvents,
  interactionPlugin,
  moveNodesCommand,
  type InteractionConfig,
} from '../src';

const noModifiers: InputModifiers = Object.freeze({ alt: false, control: false, meta: false, shift: false });
const shiftModifiers: InputModifiers = Object.freeze({ alt: false, control: false, meta: false, shift: true });

class ExtremeArithmeticRenderer implements CanvasRenderer {
  document?: CanvasSnapshot;
  session?: SessionSnapshot;
  interaction: InteractionProjection | null = null;
  targetSize: Size = { width: 800, height: 600 };
  readonly capturedPointers = new Set<number>();
  readonly #listeners: RendererInputListener[] = [];
  hitResolver: (point: ScreenPoint, viewport: SessionSnapshot['viewport']) => HitResult | null = (point, viewport) => ({
    type: 'canvas',
    worldPoint: {
      x: (point.x - viewport.x) / viewport.zoom,
      y: (point.y - viewport.y) / viewport.zoom,
    },
  });

  updateDocument(update: RendererDocumentUpdate): void {
    this.document = update.type === 'reset' ? update.view.snapshot : update.commit.after.snapshot;
  }

  updateSession(snapshot: SessionSnapshot): void {
    this.session = snapshot;
  }

  updateInteraction(projection: InteractionProjection | null): void {
    this.interaction = projection;
  }

  getProjectionSnapshot() {
    return {
      viewport: this.effectiveViewport(),
      targetSize: this.targetSize,
      visibleWorldRect: { x: 0, y: 0, width: this.targetSize.width, height: this.targetSize.height },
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
    this.#listeners.push(listener);
    return () => {
      const index = this.#listeners.indexOf(listener);
      if (index !== -1) this.#listeners.splice(index, 1);
    };
  }

  hitTest(point: ScreenPoint): HitResult | null {
    return this.hitResolver(point, this.effectiveViewport());
  }

  capturePointer(pointerId: number): void {
    this.capturedPointers.add(pointerId);
  }

  releasePointer(pointerId: number): void {
    this.capturedPointers.delete(pointerId);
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

  emit(input: RendererInput): void {
    for (const listener of Array.from(this.#listeners)) {
      listener(input);
    }
    if (input.type === 'pointer.up' || input.type === 'pointer.cancel') {
      this.capturedPointers.delete(input.pointerId);
    }
  }

  pointer(
    type: PointerInput['type'],
    pointerId: number,
    screenPoint: Point,
    options: {
      pointerType?: PointerType;
      button?: PointerButton | null;
      modifiers?: InputModifiers;
      worldPoint?: Point;
    } = {},
  ): PointerInput {
    const viewport = this.effectiveViewport();
    const button = type === 'pointer.move' || type === 'pointer.cancel' ? null : (options.button ?? 'primary');
    return {
      type,
      pointerId,
      pointerType: options.pointerType ?? 'mouse',
      screenPoint,
      worldPoint: options.worldPoint ?? {
        x: (screenPoint.x - viewport.x) / viewport.zoom,
        y: (screenPoint.y - viewport.y) / viewport.zoom,
      },
      button,
      pressedButtons: type === 'pointer.up' || type === 'pointer.cancel' ? [] : ['primary'],
      modifiers: options.modifiers ?? noModifiers,
    };
  }

  wheel(
    screenPoint: Point,
    deltaY: number,
    options: { worldPoint?: Point; modifiers?: InputModifiers } = {},
  ): WheelInput {
    const viewport = this.effectiveViewport();
    return {
      type: 'wheel',
      screenPoint,
      worldPoint: options.worldPoint ?? {
        x: (screenPoint.x - viewport.x) / viewport.zoom,
        y: (screenPoint.y - viewport.y) / viewport.zoom,
      },
      deltaX: 0,
      deltaY,
      modifiers: options.modifiers ?? noModifiers,
    };
  }
}

async function setup(config?: InteractionConfig) {
  const renderer = new ExtremeArithmeticRenderer();
  const faults: DiagnosticFault[] = [];
  const host = createPluginHost({
    diagnostics: {
      faultReporter(fault) {
        faults.push(fault);
      },
    },
  });
  let kernel!: KernelService;
  let commands!: CommandService;
  let session!: SessionService;

  const installations = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(portPlugin),
    host.install(createRendererPlugin(() => renderer)),
    host.install(historyPlugin),
    host.install(interactionPlugin, config),
    host.install(
      definePlugin({
        requires: { kernel: kernelService, commands: commandService, session: sessionService },
        setup(context) {
          kernel = context.services.kernel;
          commands = context.services.commands;
          session = context.services.session;
        },
      }),
    ),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  return { host, renderer, kernel, commands, session, faults };
}

async function withFakeFrameClock(
  run: (clock: { pendingCount(): number; step(deltaMs: number): void }) => Promise<void>,
): Promise<void> {
  type FrameCallback = (timestamp: number) => void;
  const frameGlobal = globalThis as {
    requestAnimationFrame?: (callback: FrameCallback) => number;
    cancelAnimationFrame?: (id: number) => void;
  };
  const originalRaf = frameGlobal.requestAnimationFrame;
  const originalCancelRaf = frameGlobal.cancelAnimationFrame;
  const originalNow = performance.now.bind(performance);

  let nowMs = 1000;
  let nextId = 1;
  const queue = new Map<number, FrameCallback>();

  frameGlobal.requestAnimationFrame = (callback: FrameCallback): number => {
    const id = nextId++;
    queue.set(id, callback);
    return id;
  };
  frameGlobal.cancelAnimationFrame = (id: number): void => {
    queue.delete(id);
  };
  performance.now = () => nowMs;

  try {
    await run({
      pendingCount() {
        return queue.size;
      },
      step(deltaMs: number) {
        nowMs += deltaMs;
        const batch = [...queue.entries()];
        queue.clear();
        for (const [, callback] of batch) {
          callback(nowMs);
        }
      },
    });
  } finally {
    frameGlobal.requestAnimationFrame = originalRaf;
    frameGlobal.cancelAnimationFrame = originalCancelRaf;
    performance.now = originalNow;
  }
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('plugin-interaction extreme coordinate and viewport arithmetic', () => {
  test('moveNodesCommand translates waypoints without intermediate overflow on spanning and cancelling dual-endpoint moves', async () => {
    const { host, kernel, commands } = await setup();
    try {
      const n1 = nodeId('n1');
      const n2 = nodeId('n2');
      const e12 = edgeId('e12');

      // 1. Equal-delta spanning move (-1e308 -> 1e308) translates waypoint at -1e308 to 1e308 and undoes cleanly.
      await commands.execute(establishHistoryBaselineCommand, ({ nodes, edges }) => {
        nodes.add({ id: n1, type: 'task', position: { x: -1e308, y: 0 }, data: null });
        nodes.add({ id: n2, type: 'task', position: { x: -1e308, y: 10 }, data: null });
        edges.add({
          id: e12,
          type: 'flow',
          source: { nodeId: n1 },
          target: { nodeId: n2 },
          waypoints: [{ x: -1e308, y: 5 }],
          data: null,
        });
      });

      const commit = await commands.execute(moveNodesCommand, {
        moves: [
          { nodeId: n1, basePosition: { x: -1e308, y: 0 }, position: { x: 1e308, y: 0 } },
          { nodeId: n2, basePosition: { x: -1e308, y: 10 }, position: { x: 1e308, y: 10 } },
        ],
      });
      expect(commit).not.toBeNull();
      expect(kernel.read().query.getEdge(e12)?.waypoints).toEqual([{ x: 1e308, y: 5 }]);

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getEdge(e12)?.waypoints).toEqual([{ x: -1e308, y: 5 }]);

      // 2. Opposite-delta spanning moves cancel to zero average delta without NaN or INVALID_MOVE.
      kernel.transact(({ nodes, edges }) => {
        nodes.replace(n1, { id: n1, type: 'task', position: { x: -1e308, y: 0 }, data: null });
        nodes.replace(n2, { id: n2, type: 'task', position: { x: 1e308, y: 0 }, data: null });
        edges.replace(e12, {
          id: e12,
          type: 'flow',
          source: { nodeId: n1 },
          target: { nodeId: n2 },
          waypoints: [{ x: 0, y: 0 }],
          data: null,
        });
      });

      const cancelled = await commands.execute(moveNodesCommand, {
        moves: [
          { nodeId: n1, basePosition: { x: -1e308, y: 0 }, position: { x: 1e308, y: 0 } },
          { nodeId: n2, basePosition: { x: 1e308, y: 0 }, position: { x: -1e308, y: 0 } },
        ],
      });
      expect(cancelled).not.toBeNull();
      expect(kernel.read().query.getEdge(e12)?.waypoints).toEqual([{ x: 0, y: 0 }]);

      // 3. Asymmetric spanning move averages cleanly to 1e308 and normalizes -0 to 0.
      kernel.transact(({ nodes, edges }) => {
        nodes.replace(n1, { id: n1, type: 'task', position: { x: -1e308, y: 0 }, data: null });
        nodes.replace(n2, { id: n2, type: 'task', position: { x: 0, y: 0 }, data: null });
        edges.replace(e12, {
          id: e12,
          type: 'flow',
          source: { nodeId: n1 },
          target: { nodeId: n2 },
          waypoints: [{ x: -1e308, y: -0 }],
          data: null,
        });
      });

      await commands.execute(moveNodesCommand, {
        moves: [
          { nodeId: n1, basePosition: { x: -1e308, y: 0 }, position: { x: 1e308, y: 0 } },
          { nodeId: n2, basePosition: { x: 0, y: 0 }, position: { x: 0, y: 0 } },
        ],
      });
      const asymmetricPoint = kernel.read().query.getEdge(e12)?.waypoints?.[0];
      expect(asymmetricPoint).toEqual({ x: 0, y: 0 });
      expect(Object.is(asymmetricPoint?.x, 0)).toBeTrue();
      expect(Object.is(asymmetricPoint?.y, 0)).toBeTrue();

      // 4. Truly non-finite translated waypoint (0 + 2e308) still rejects with INVALID_MOVE and preserves state.
      kernel.transact(({ nodes, edges }) => {
        nodes.replace(n1, { id: n1, type: 'task', position: { x: -1e308, y: 0 }, data: null });
        nodes.replace(n2, { id: n2, type: 'task', position: { x: -1e308, y: 10 }, data: null });
        edges.replace(e12, {
          id: e12,
          type: 'flow',
          source: { nodeId: n1 },
          target: { nodeId: n2 },
          waypoints: [{ x: 0, y: 5 }],
          data: null,
        });
      });

      let rejected: unknown;
      try {
        await commands.execute(moveNodesCommand, {
          moves: [
            { nodeId: n1, basePosition: { x: -1e308, y: 0 }, position: { x: 1e308, y: 0 } },
            { nodeId: n2, basePosition: { x: -1e308, y: 10 }, position: { x: 1e308, y: 10 } },
          ],
        });
      } catch (error) {
        rejected = error;
      }
      expect(rejected).toBeInstanceOf(InteractionError);
      expect((rejected as InteractionError).code).toBe('INVALID_MOVE');
      expect(kernel.read().query.getEdge(e12)?.waypoints).toEqual([{ x: 0, y: 5 }]);
    } finally {
      await host.dispose();
    }
  });

  test('wheel zoom avoids intermediate world-coordinate underflow/overflow and still rejects genuinely non-finite viewports', async () => {
    const { host, renderer, session, faults } = await setup({
      minZoom: 1e-308,
      maxZoom: 1e308,
      wheelZoomSensitivity: Math.LN2,
    });
    try {
      // 1. Large zoom underflow: worldPoint underflows to 0, but ratio-based zoom preserves exact offset 5e-21.
      session.setViewport({ x: 0, y: 0, zoom: 1e308 });
      renderer.emit(renderer.wheel({ x: 1e-20, y: 0 }, 1, { worldPoint: { x: 0, y: 0 } }));
      expect(session.getSnapshot().viewport).toEqual({ x: 5e-21, y: 0, zoom: 5e307 });

      // 2. Small zoom overflow: (screen - viewport) / zoom overflows to Infinity, but ratio-based zoom yields finite (-300, 100).
      session.setViewport({ x: -100, y: 50, zoom: 1e-308 });
      renderer.emit(
        renderer.wheel({ x: 100, y: 0 }, -1, {
          worldPoint: { x: Number.POSITIVE_INFINITY, y: Number.NEGATIVE_INFINITY },
        }),
      );
      expect(session.getSnapshot().viewport).toEqual({ x: -300, y: 100, zoom: 2e-308 });

      // 3. Spanning opposite-sign anchor and viewport: 1e308 - (1e308 - (-1e308)) * 0.5 = 0 without intermediate diff overflow.
      session.setViewport({ x: -1e308, y: 1e308, zoom: 2 });
      renderer.emit(renderer.wheel({ x: 1e308, y: -1e308 }, 1));
      const spanningViewport = session.getSnapshot().viewport;
      expect(spanningViewport).toEqual({ x: 0, y: 0, zoom: 1 });
      expect(Object.is(spanningViewport.x, 0)).toBeTrue();
      expect(Object.is(spanningViewport.y, 0)).toBeTrue();

      // 4. Large-exponent wheel zoom avoids intermediate Math.exp overflow/underflow in both directions.
      session.setViewport({ x: 0, y: 0, zoom: 1e-300 });
      renderer.emit(renderer.wheel({ x: 0, y: 0 }, -1100));
      const zoomedIn = session.getSnapshot().viewport;
      expect(zoomedIn.x).toBe(0);
      expect(zoomedIn.y).toBe(0);
      expect(zoomedIn.zoom).toBeGreaterThan(1e30);
      expect(zoomedIn.zoom).toBeLessThan(2e31);
      expect(Math.abs(zoomedIn.zoom - Math.exp(Math.log(1e-300) + 1100 * Math.LN2)) / zoomedIn.zoom).toBeLessThan(
        1e-12,
      );

      session.setViewport({ x: 0, y: 0, zoom: 1e300 });
      renderer.emit(renderer.wheel({ x: 0, y: 0 }, 1100));
      const zoomedOut = session.getSnapshot().viewport;
      expect(zoomedOut.x).toBe(0);
      expect(zoomedOut.y).toBe(0);
      expect(zoomedOut.zoom).toBeGreaterThan(7e-32);
      expect(zoomedOut.zoom).toBeLessThan(8e-32);
      expect(Math.abs(zoomedOut.zoom - Math.exp(Math.log(1e300) - 1100 * Math.LN2)) / zoomedOut.zoom).toBeLessThan(
        1e-12,
      );

      // 5. Truly non-finite resulting viewport (0 - (0 - 1e308) * 2 = 2e308) still fails explicitly via SessionError fault.
      expect(faults).toEqual([]);
      session.setViewport({ x: 1e308, y: 0, zoom: 1 });
      renderer.emit(renderer.wheel({ x: 0, y: 0 }, -1));
      expect(session.getSnapshot().viewport).toEqual({ x: 1e308, y: 0, zoom: 1 });
      expect(faults).toHaveLength(1);
      const wheelFault = faults[0]!;
      expect(wheelFault.error).toBeInstanceOf(SessionError);
      expect((wheelFault.error as SessionError).code).toBe('INVALID_VIEWPORT');
    } finally {
      await host.dispose();
    }
  });

  test('touch pinch zoom avoids midpoint, distance, and world-midpoint overflow while rejecting truly non-finite commits', async () => {
    const { host, renderer, session, faults } = await setup({
      touchGestures: true,
      minZoom: 1e-308,
      maxZoom: 1e308,
    });
    try {
      // 1. Small-zoom pinch: startWorldMidpoint would overflow to Infinity, but ratio math computes (-300, 100, 2e-308).
      session.setViewport({ x: -100, y: 50, zoom: 1e-308 });
      renderer.emit(renderer.pointer('pointer.down', 1, { x: 50, y: 0 }, { pointerType: 'touch' }));
      renderer.emit(renderer.pointer('pointer.down', 2, { x: 150, y: 0 }, { pointerType: 'touch' }));
      renderer.emit(renderer.pointer('pointer.move', 1, { x: 0, y: 0 }, { pointerType: 'touch' }));
      renderer.emit(renderer.pointer('pointer.move', 2, { x: 200, y: 0 }, { pointerType: 'touch' }));
      expect(renderer.interaction).toEqual({
        type: 'viewport-pan',
        baseViewport: { x: -100, y: 50, zoom: 1e-308 },
        viewport: { x: -300, y: 100, zoom: 2e-308 },
      });
      renderer.emit(renderer.pointer('pointer.up', 1, { x: 0, y: 0 }, { pointerType: 'touch' }));
      expect(session.getSnapshot().viewport).toEqual({ x: -300, y: 100, zoom: 2e-308 });

      // 2. Spanning touch coordinates across scale=1 -> scale=4 boundary double zoom cleanly without NaN.
      session.setViewport({ x: 0, y: 0, zoom: 1 });
      renderer.emit(renderer.pointer('pointer.down', 3, { x: -0.5e308, y: 0 }, { pointerType: 'touch' }));
      renderer.emit(renderer.pointer('pointer.down', 4, { x: 0.5e308, y: 0 }, { pointerType: 'touch' }));
      renderer.emit(renderer.pointer('pointer.move', 3, { x: -1e308, y: 0 }, { pointerType: 'touch' }));
      renderer.emit(renderer.pointer('pointer.move', 4, { x: 1e308, y: 0 }, { pointerType: 'touch' }));
      expect(renderer.interaction).toEqual({
        type: 'viewport-pan',
        baseViewport: { x: 0, y: 0, zoom: 1 },
        viewport: { x: 0, y: 0, zoom: 2 },
      });
      renderer.emit(renderer.pointer('pointer.up', 3, { x: -1e308, y: 0 }, { pointerType: 'touch' }));
      expect(session.getSnapshot().viewport).toEqual({ x: 0, y: 0, zoom: 2 });

      // 3. Same-sign extreme touch coordinates avoid midpointOf overflow and pan accurately when coincident.
      session.setViewport({ x: 1e308, y: 1e308, zoom: 1 });
      renderer.emit(renderer.pointer('pointer.down', 5, { x: 1e308, y: 1e308 }, { pointerType: 'touch' }));
      renderer.emit(renderer.pointer('pointer.down', 6, { x: 1e308, y: 1e308 }, { pointerType: 'touch' }));
      renderer.emit(renderer.pointer('pointer.move', 5, { x: 0.5e308, y: 1e308 }, { pointerType: 'touch' }));
      renderer.emit(renderer.pointer('pointer.move', 6, { x: 0.5e308, y: 1e308 }, { pointerType: 'touch' }));
      renderer.emit(renderer.pointer('pointer.up', 5, { x: 0.5e308, y: 1e308 }, { pointerType: 'touch' }));
      expect(session.getSnapshot().viewport).toEqual({ x: 0.5e308, y: 1e308, zoom: 1 });

      // 4. Extreme-ratio pinch zoom + subnormal diff uses exponent-normalized paths without bit truncation or spurious overflow.
      const subnormalPinch = await setup({
        touchGestures: true,
        minZoom: Number.MIN_VALUE,
        maxZoom: Number.MAX_VALUE,
      });
      try {
        // 4a. Start distance=5e-324, current distance=2e308 (ratio overflows Infinity):
        //     baseZoom=5e-324 -> nextZoom=2e308 (clamped to MAX_VALUE? wait: 5e-324 * (1e308 / 5e-324) = 1e308).
        //     startMid.x = 1.5e-323, current.x = 0 -> diff/currentZoom = 3, scaled = 3e308 > MAX_VALUE,
        //     target.x = 1.5e308 -> 1.5e308 - 3e308 = -1.5e308 (finite!).
        subnormalPinch.session.setViewport({ x: 0, y: 0, zoom: 5e-324 });
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer('pointer.down', 101, { x: 1.5e-323, y: 0 }, { pointerType: 'touch' }),
        );
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer('pointer.down', 102, { x: 1.5e-323, y: 5e-324 }, { pointerType: 'touch' }),
        );
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer('pointer.move', 101, { x: 1.5e308, y: -5e307 }, { pointerType: 'touch' }),
        );
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer('pointer.move', 102, { x: 1.5e308, y: 5e307 }, { pointerType: 'touch' }),
        );
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer('pointer.up', 101, { x: 1.5e308, y: -5e307 }, { pointerType: 'touch' }),
        );
        expect(subnormalPinch.faults).toEqual([]);
        expect(subnormalPinch.session.getSnapshot().viewport).toEqual({ x: -1.5e308, y: 0, zoom: 1e308 });

        // 4b. Subnormal diff precision: baseZoom=1e-323, startMid.x=1.5e-323 (world=1.5), nextZoom=MAX_VALUE, target.x=MAX_VALUE -> -0.5*MAX_VALUE.
        subnormalPinch.session.setViewport({ x: 0, y: 0, zoom: 1e-323 });
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer('pointer.down', 103, { x: 1.5e-323, y: -5e-324 }, { pointerType: 'touch' }),
        );
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer('pointer.down', 104, { x: 1.5e-323, y: 5e-324 }, { pointerType: 'touch' }),
        );
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer(
            'pointer.move',
            103,
            { x: Number.MAX_VALUE, y: -Number.MAX_VALUE / 2 },
            { pointerType: 'touch' },
          ),
        );
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer(
            'pointer.move',
            104,
            { x: Number.MAX_VALUE, y: Number.MAX_VALUE / 2 },
            { pointerType: 'touch' },
          ),
        );
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer(
            'pointer.up',
            103,
            { x: Number.MAX_VALUE, y: -Number.MAX_VALUE / 2 },
            { pointerType: 'touch' },
          ),
        );
        expect(subnormalPinch.faults).toEqual([]);
        const subnormalPrecisionViewport = subnormalPinch.session.getSnapshot().viewport;
        const expectedSubnormalX = -0.5 * Number.MAX_VALUE;
        expect(Math.abs(subnormalPrecisionViewport.x - expectedSubnormalX) / Math.abs(expectedSubnormalX)).toBeLessThan(
          1e-15,
        );
        expect(subnormalPrecisionViewport.y).toBe(0);
        expect(subnormalPrecisionViewport.zoom).toBe(Number.MAX_VALUE);

        // 4c. Underflowing distance ratio (currentDistance / startDistance < MIN_NORMAL_NUMBER) stays exact via exponent normalization.
        subnormalPinch.session.setViewport({ x: -1e308, y: 0, zoom: 1e308 });
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer('pointer.down', 105, { x: 1e308, y: -5e307 }, { pointerType: 'touch' }),
        );
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer('pointer.down', 106, { x: 1e308, y: 5e307 }, { pointerType: 'touch' }),
        );
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer('pointer.move', 105, { x: 10, y: 0 }, { pointerType: 'touch' }),
        );
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer('pointer.move', 106, { x: 10, y: 5e-324 }, { pointerType: 'touch' }),
        );
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer('pointer.up', 105, { x: 10, y: 0 }, { pointerType: 'touch' }),
        );
        expect(subnormalPinch.faults).toEqual([]);
        expect(subnormalPinch.session.getSnapshot().viewport).toEqual({ x: 10, y: 0, zoom: 5e-324 });

        // 4d. Subnormal diff whose scaled offset truly exceeds MAX_VALUE (1.0005 * MAX_VALUE from target=0) rejects with INVALID_VIEWPORT.
        subnormalPinch.session.setViewport({ x: -1e-320, y: 0, zoom: 1e-320 });
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer('pointer.down', 107, { x: 5e-324, y: 0 }, { pointerType: 'touch' }),
        );
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer('pointer.down', 108, { x: 5e-324, y: 1e-320 }, { pointerType: 'touch' }),
        );
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer(
            'pointer.move',
            107,
            { x: 0, y: -Number.MAX_VALUE / 2 },
            { pointerType: 'touch' },
          ),
        );
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer(
            'pointer.move',
            108,
            { x: 0, y: Number.MAX_VALUE / 2 },
            { pointerType: 'touch' },
          ),
        );
        subnormalPinch.renderer.emit(
          subnormalPinch.renderer.pointer(
            'pointer.up',
            107,
            { x: 0, y: -Number.MAX_VALUE / 2 },
            { pointerType: 'touch' },
          ),
        );
        expect(subnormalPinch.session.getSnapshot().viewport).toEqual({ x: -1e-320, y: 0, zoom: 1e-320 });
        expect(subnormalPinch.faults).toHaveLength(1);
        expect(subnormalPinch.faults[0]!.error).toBeInstanceOf(SessionError);
        expect((subnormalPinch.faults[0]!.error as SessionError).code).toBe('INVALID_VIEWPORT');
      } finally {
        await subnormalPinch.host.dispose();
      }

      // 5. Truly non-finite pinch viewport commit still fails with SessionError('INVALID_VIEWPORT') fault.
      expect(faults).toEqual([]);
      session.setViewport({ x: 1e308, y: 0, zoom: 1 });
      renderer.emit(renderer.pointer('pointer.down', 7, { x: -50, y: 0 }, { pointerType: 'touch' }));
      renderer.emit(renderer.pointer('pointer.down', 8, { x: 50, y: 0 }, { pointerType: 'touch' }));
      renderer.emit(renderer.pointer('pointer.move', 7, { x: -100, y: 0 }, { pointerType: 'touch' }));
      renderer.emit(renderer.pointer('pointer.move', 8, { x: 100, y: 0 }, { pointerType: 'touch' }));
      renderer.emit(renderer.pointer('pointer.up', 7, { x: -100, y: 0 }, { pointerType: 'touch' }));
      expect(session.getSnapshot().viewport).toEqual({ x: 1e308, y: 0, zoom: 1 });
      expect(faults).toHaveLength(1);
      const pinchFault = faults[0]!;
      expect(pinchFault.error).toBeInstanceOf(SessionError);
      expect((pinchFault.error as SessionError).code).toBe('INVALID_VIEWPORT');
    } finally {
      await host.dispose();
    }
  });

  test('viewport pan avoids intermediate screen-delta overflow while rejecting truly non-finite viewport commits', async () => {
    const { host, renderer, session, faults } = await setup();
    try {
      // 1. Spanning Space-pan: baseViewport.x=-1e308, start=-1e308, end=1e308 -> commits x=1e308.
      session.setViewport({ x: -1e308, y: 0, zoom: 1 });
      renderer.emit({
        type: 'key.down',
        key: ' ',
        code: 'Space',
        repeat: false,
        modifiers: noModifiers,
      });
      renderer.emit(renderer.pointer('pointer.down', 1, { x: -1e308, y: 0 }));
      renderer.emit(renderer.pointer('pointer.move', 1, { x: 1e308, y: 0 }));
      expect(renderer.interaction).toEqual({
        type: 'viewport-pan',
        baseViewport: { x: -1e308, y: 0, zoom: 1 },
        viewport: { x: 1e308, y: 0, zoom: 1 },
      });
      renderer.emit(renderer.pointer('pointer.up', 1, { x: 1e308, y: 0 }));
      expect(session.getSnapshot().viewport).toEqual({ x: 1e308, y: 0, zoom: 1 });

      // 2. Truly overflowing pan (base=1e308, delta=+2e308 -> 3e308) still rejects with SessionError fault.
      expect(faults).toEqual([]);
      renderer.emit(renderer.pointer('pointer.down', 2, { x: -1e308, y: 0 }));
      renderer.emit(renderer.pointer('pointer.move', 2, { x: 1e308, y: 0 }));
      renderer.emit(renderer.pointer('pointer.up', 2, { x: 1e308, y: 0 }));
      expect(session.getSnapshot().viewport).toEqual({ x: 1e308, y: 0, zoom: 1 });
      expect(faults).toHaveLength(1);
      const panFault = faults[0]!;
      expect(panFault.error).toBeInstanceOf(SessionError);
      expect((panFault.error as SessionError).code).toBe('INVALID_VIEWPORT');

      renderer.emit({
        type: 'key.up',
        key: ' ',
        code: 'Space',
        repeat: false,
        modifiers: noModifiers,
      });
    } finally {
      await host.dispose();
    }
  });

  test('node drag avoids intermediate delta overflow across plain drag, Shift axis-lock, and multi-node grid snap', async () => {
    const { host, renderer, kernel, faults } = await setup({
      gridSnap: { enabled: false },
    });
    try {
      const n1 = nodeId('n1');
      kernel.transact(({ nodes }) => {
        nodes.add({ id: n1, type: 'task', position: { x: -1e308, y: 0 }, data: null });
      });

      // 1. Plain spanning node drag commits x=1e308 without INVALID_MOVE.
      renderer.hitResolver = (point) => ({ type: 'node', nodeId: n1, worldPoint: point });
      renderer.emit(renderer.pointer('pointer.down', 1, { x: -1e308, y: 0 }, { worldPoint: { x: -1e308, y: 0 } }));
      renderer.emit(renderer.pointer('pointer.move', 1, { x: 1e308, y: 0 }, { worldPoint: { x: 1e308, y: 0 } }));
      expect(renderer.interaction).toEqual({
        type: 'node-drag',
        nodes: [{ nodeId: n1, basePosition: { x: -1e308, y: 0 }, position: { x: 1e308, y: 0 } }],
      });
      renderer.emit(renderer.pointer('pointer.up', 1, { x: 1e308, y: 0 }, { worldPoint: { x: 1e308, y: 0 } }));
      await nextTask();
      expect(kernel.read().query.getNode(n1)?.position).toEqual({ x: 1e308, y: 0 });
      expect(faults).toEqual([]);

      // 2. Shift axis-lock compares spanning magnitudes (|dx|=2e308 < |dy|=2.4e308) and locks X, moving Y to 1.2e308.
      kernel.transact(({ nodes }) => {
        nodes.replace(n1, { id: n1, type: 'task', position: { x: -1e308, y: -1.2e308 }, data: null });
      });
      renderer.emit(
        renderer.pointer('pointer.down', 2, { x: -1e308, y: -1.2e308 }, { worldPoint: { x: -1e308, y: -1.2e308 } }),
      );
      renderer.emit(
        renderer.pointer(
          'pointer.move',
          2,
          { x: 1e308, y: 1.2e308 },
          { worldPoint: { x: 1e308, y: 1.2e308 }, modifiers: shiftModifiers },
        ),
      );
      expect(renderer.interaction).toEqual({
        type: 'node-drag',
        nodes: [{ nodeId: n1, basePosition: { x: -1e308, y: -1.2e308 }, position: { x: -1e308, y: 1.2e308 } }],
      });
      renderer.emit(
        renderer.pointer(
          'pointer.up',
          2,
          { x: 1e308, y: 1.2e308 },
          { worldPoint: { x: 1e308, y: 1.2e308 }, modifiers: shiftModifiers },
        ),
      );
      await nextTask();
      expect(kernel.read().query.getNode(n1)?.position).toEqual({ x: -1e308, y: 1.2e308 });
      expect(faults).toEqual([]);

      // 3. Truly overflowing node drag (base=1e308, delta=+2e308) still reports INVALID_MOVE fault and preserves position.
      kernel.transact(({ nodes }) => {
        nodes.replace(n1, { id: n1, type: 'task', position: { x: 1e308, y: 0 }, data: null });
      });
      renderer.emit(renderer.pointer('pointer.down', 3, { x: -1e308, y: 0 }, { worldPoint: { x: -1e308, y: 0 } }));
      renderer.emit(renderer.pointer('pointer.move', 3, { x: 1e308, y: 0 }, { worldPoint: { x: 1e308, y: 0 } }));
      renderer.emit(renderer.pointer('pointer.up', 3, { x: 1e308, y: 0 }, { worldPoint: { x: 1e308, y: 0 } }));
      await nextTask();
      expect(kernel.read().query.getNode(n1)?.position).toEqual({ x: 1e308, y: 0 });
      expect(faults).toHaveLength(1);
      const fault = faults[0]!;
      expect(fault.event.name).toBe(interactionDiagnosticEvents.commandFault);
      expect(fault.error).toBeInstanceOf(InteractionError);
      expect((fault.error as InteractionError).code).toBe('INVALID_MOVE');
    } finally {
      await host.dispose();
    }

    // 4. Multi-node grid-snapped drag avoids anchor/sibling snappedDelta overflow.
    const snapped = await setup({ gridSnap: { enabled: true, step: 16 } });
    try {
      const a = nodeId('a');
      const b = nodeId('b');
      snapped.kernel.transact(({ nodes }) => {
        nodes.add({ id: a, type: 'task', position: { x: -1e308, y: 0 }, data: null });
        nodes.add({ id: b, type: 'task', position: { x: -1e308, y: 32 }, data: null });
      });
      snapped.session.setSelection({ nodeIds: [a, b], edgeIds: [] });
      snapped.renderer.hitResolver = (point) => ({ type: 'node', nodeId: a, worldPoint: point });
      snapped.renderer.emit(
        snapped.renderer.pointer('pointer.down', 1, { x: -1e308, y: 0 }, { worldPoint: { x: -1e308, y: 0 } }),
      );
      snapped.renderer.emit(
        snapped.renderer.pointer('pointer.move', 1, { x: 1e308, y: 0 }, { worldPoint: { x: 1e308, y: 0 } }),
      );
      snapped.renderer.emit(
        snapped.renderer.pointer('pointer.up', 1, { x: 1e308, y: 0 }, { worldPoint: { x: 1e308, y: 0 } }),
      );
      await nextTask();
      expect(snapped.kernel.read().query.getNode(a)?.position).toEqual({ x: 1e308, y: 0 });
      expect(snapped.kernel.read().query.getNode(b)?.position).toEqual({ x: 1e308, y: 32 });
      expect(snapped.faults).toEqual([]);
    } finally {
      await snapped.host.dispose();
    }
    // 5. Auto-pan tick during node-drag with spanning screenPoint/viewport avoids screenToWorldAxis subtraction overflow.
    await withFakeFrameClock(async (clock) => {
      const autoPanSetup = await setup({
        autoPan: { enabled: true, edgeMargin: 40, maxSpeed: 1000 },
        gridSnap: { enabled: false },
      });
      try {
        const n1 = nodeId('auto-pan-n1');
        autoPanSetup.kernel.transact(({ nodes }) => {
          nodes.add({ id: n1, type: 'task', position: { x: 0, y: 0 }, data: null });
        });
        autoPanSetup.session.setViewport({ x: -1e308, y: 0, zoom: 10 });
        autoPanSetup.renderer.hitResolver = (point) => ({ type: 'node', nodeId: n1, worldPoint: point });

        autoPanSetup.renderer.emit(
          autoPanSetup.renderer.pointer('pointer.down', 1, { x: 0, y: 0 }, { worldPoint: { x: 1e307, y: 0 } }),
        );
        // Move to spanning screenPoint.x=1e308 (so 1e308 - (-1e308) overflows Infinity) and y=620 (past bottom edge to trigger auto-pan).
        autoPanSetup.renderer.emit(
          autoPanSetup.renderer.pointer('pointer.move', 1, { x: 1e308, y: 620 }, { worldPoint: { x: 2e307, y: 62 } }),
        );
        expect(clock.pendingCount()).toBe(1);

        // Step 50ms -> viewport.y pans by -50, triggering updateGestureAfterAutoPan -> screenToWorldAxis(1e308, -1e308, 10) = 2e307.
        clock.step(50);
        expect(autoPanSetup.session.getSnapshot().viewport).toEqual({ x: -1e308, y: -50, zoom: 10 });
        expect(autoPanSetup.renderer.interaction).toEqual({
          type: 'node-drag',
          nodes: [{ nodeId: n1, basePosition: { x: 0, y: 0 }, position: { x: 1e307, y: 67 } }],
        });

        autoPanSetup.renderer.emit(
          autoPanSetup.renderer.pointer('pointer.up', 1, { x: 1e308, y: 620 }, { worldPoint: { x: 2e307, y: 67 } }),
        );
        await nextTask();
        expect(autoPanSetup.kernel.read().query.getNode(n1)?.position).toEqual({ x: 1e307, y: 67 });
        expect(autoPanSetup.faults).toEqual([]);
      } finally {
        await autoPanSetup.host.dispose();
      }
    });
  });
});
