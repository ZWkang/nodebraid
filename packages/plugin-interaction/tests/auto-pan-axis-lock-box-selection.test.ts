import { describe, expect, test } from 'bun:test';

import type { DiagnosticEvent, DiagnosticFault } from '@nodebraid/diagnostics';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import { edgeId, nodeId, type CanvasEdge, type CanvasNode, type Point, type Size } from '@nodebraid/kernel';
import { commandPlugin } from '@nodebraid/plugin-command';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import {
  sessionPlugin,
  sessionService,
  type SessionConfig,
  type SessionService,
  type Viewport,
} from '@nodebraid/plugin-session';
import type {
  CanvasRenderer,
  HitResult,
  InputModifiers,
  PointerButton,
  RendererInput,
  RendererInputListener,
  ScreenPoint,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  connectionFeedbackService,
  gridSnapService,
  interactionDiagnosticEvents,
  interactionModeService,
  interactionPlugin,
  interactionToolService,
  type ConnectionFeedbackService,
  type GridSnapService,
  type InteractionConfig,
  type InteractionModeService,
  type InteractionToolService,
} from '../src';

const alphaId = nodeId('alpha');
const betaId = nodeId('beta');
const gammaId = nodeId('gamma');
const farId = nodeId('far');
const unsizedId = nodeId('unsized');
const abId = edgeId('edge-ab');
const bcId = edgeId('edge-bc');
const acId = edgeId('edge-ac');

const noModifiers: InputModifiers = Object.freeze({ alt: false, control: false, meta: false, shift: false });
const shiftModifiers: InputModifiers = Object.freeze({ alt: false, control: false, meta: false, shift: true });

describe('Auto-Pan', () => {
  test('remains disabled by default and schedules no frames when dragging near viewport edges', async () => {
    await withFakeFrameClock(async (clock) => {
      const f = await activateFixture();
      try {
        f.renderer.nextHit = (worldPoint) => ({ type: 'node', nodeId: alphaId, worldPoint });
        f.renderer.pointer('pointer.down', { x: 100, y: 100 });
        f.renderer.pointer('pointer.move', { x: 595, y: 100 });
        expect(clock.pendingCount()).toBe(0);
        clock.step(20);
        expect(f.session.getSnapshot().viewport).toEqual({ x: 0, y: 0, zoom: 1 });
        f.renderer.pointer('pointer.up', { x: 595, y: 100 });
      } finally {
        await f.host.dispose();
      }
    });
  });

  test('auto-pans smoothly during node-drag, updates preview with Shift/gridSnap, and commits matching coordinates', async () => {
    await withFakeFrameClock(async (clock) => {
      const f = await activateFixture({
        autoPan: { enabled: true, edgeMargin: 40, maxSpeed: 400 },
        gridSnap: { enabled: true, step: 16 },
      });
      try {
        // alpha starts at (85, 103). Target size is 600x400.
        f.renderer.nextHit = (worldPoint) => ({ type: 'node', nodeId: alphaId, worldPoint });
        f.renderer.pointer('pointer.down', { x: 100, y: 120 });
        // Move to x=580 (halfway into 40px right edge margin => speed = -200 px/sec), y=135 (not in Y margin), holding Shift.
        f.renderer.pointer('pointer.move', { x: 580, y: 135 }, { modifiers: shiftModifiers });
        expect(clock.pendingCount()).toBe(1);

        // Step 25ms => dx = -200 * 0.025 = -5px. Viewport x = -5.
        clock.step(25);
        expect(f.session.getSnapshot().viewport).toEqual({ x: -5, y: 0, zoom: 1 });
        // Pointer screenPoint=(580, 135) under viewport (-5, 0, 1) => worldPoint=(585, 135).
        // rawDx = 585 - 100 = 485, rawDy = 15. Shift locks Y => locked Y=103 (zero snap drift!),
        // X target = snap(85 + 485 = 570, 16) = 576.
        expect(f.lastNodeDragPositions()).toEqual([{ nodeId: alphaId, position: { x: 576, y: 103 } }]);

        // Step 5000ms (simulating background tab throttle) => clamped to 50ms => dx = -200 * 0.05 = -10px => viewport.x = -15.
        clock.step(5000);
        expect(f.session.getSnapshot().viewport).toEqual({ x: -15, y: 0, zoom: 1 });
        // Pointer worldPoint = (595, 135), rawDx = 495, X target = snap(85 + 495 = 580, 16) = 576.
        expect(f.lastNodeDragPositions()).toEqual([{ nodeId: alphaId, position: { x: 576, y: 103 } }]);

        // Move beyond right boundary (x=620) => clamped ratio = 1 => speed = -400 px/sec.
        f.renderer.pointer('pointer.move', { x: 620, y: 135 }, { modifiers: shiftModifiers });
        clock.step(50);
        // dx = -400 * 0.05 = -20 => viewport.x = -35.
        // worldPoint.x = (620 - (-35)) = 655, rawDx = 555, targetX = snap(85 + 555 = 640, 16) = 640.
        expect(f.session.getSnapshot().viewport).toEqual({ x: -35, y: 0, zoom: 1 });
        expect(f.lastNodeDragPositions()).toEqual([{ nodeId: alphaId, position: { x: 640, y: 103 } }]);

        // Release pointer: auto-pan stops immediately and committed position equals preview exactly.
        f.renderer.pointer('pointer.up', { x: 620, y: 135 }, { modifiers: shiftModifiers });
        expect(clock.pendingCount()).toBe(0);
        await nextTask();
        expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 640, y: 103 });
        clock.step(50);
        expect(f.session.getSnapshot().viewport).toEqual({ x: -35, y: 0, zoom: 1 });
      } finally {
        await f.host.dispose();
      }
    });
  });

  test('auto-pans during box-selection without false stale cancellation while external setViewport still cancels stale', async () => {
    await withFakeFrameClock(async (clock) => {
      const f = await activateFixture({
        autoPan: { enabled: true, edgeMargin: 40, maxSpeed: 1000 },
      });
      try {
        // far node is at (650, 100, 80x40), initially outside 600x400 target.
        f.renderer.nextHit = (worldPoint) => ({ type: 'canvas', worldPoint });
        f.renderer.pointer('pointer.down', { x: 500, y: 80 });
        f.renderer.pointer('pointer.move', { x: 600, y: 160 });
        expect(clock.pendingCount()).toBe(1);

        // 3 frames x 50ms at -1000 px/s => viewport.x = -150.
        clock.step(50);
        clock.step(50);
        clock.step(50);
        expect(f.session.getSnapshot().viewport).toEqual({ x: -150, y: 0, zoom: 1 });
        // startWorldPoint stays anchored at (500, 80); currentWorldPoint = (600 - (-150), 160) = (750, 160).
        expect(f.renderer.projections.at(-1)).toEqual({
          type: 'box-selection',
          rect: { x: 500, y: 80, width: 250, height: 80 },
        });
        expect(f.events.filter((e) => e.name === interactionDiagnosticEvents.gestureCancelled)).toEqual([]);

        f.renderer.pointer('pointer.up', { x: 600, y: 160 });
        expect(clock.pendingCount()).toBe(0);
        expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [farId], edgeIds: [] });

        // Now verify external session.setViewport still triggers stale cancellation!
        f.session.setViewport({ x: 0, y: 0, zoom: 1 });
        f.renderer.pointer('pointer.down', { x: 500, y: 80 });
        f.renderer.pointer('pointer.move', { x: 600, y: 160 });
        clock.step(50);
        expect(f.session.getSnapshot().viewport).toEqual({ x: -50, y: 0, zoom: 1 });
        expect(clock.pendingCount()).toBe(1);

        f.session.setViewport({ x: -200, y: 0, zoom: 1 });
        expect(clock.pendingCount()).toBe(0);
        expect(f.renderer.projections.at(-1)).toBeNull();
        expect(f.events.at(-1)).toMatchObject({
          name: interactionDiagnosticEvents.gestureCancelled,
          attributes: { gestureType: 'box-selection', reason: 'stale' },
        });
      } finally {
        await f.host.dispose();
      }
    });
  });

  test('external re-entrant session.setViewport inside a session subscriber cancels box-selection as stale', async () => {
    await withFakeFrameClock(async (clock) => {
      const f = await activateFixture({
        autoPan: { enabled: true, edgeMargin: 40, maxSpeed: 1000 },
      });
      try {
        let hijackOnce = true;
        const stopHijack = f.session.subscribe(() => {
          if (hijackOnce && f.session.getSnapshot().viewport.x === -50) {
            hijackOnce = false;
            f.session.setViewport({ x: -300, y: 0, zoom: 1 });
          }
        });
        f.renderer.nextHit = (worldPoint) => ({ type: 'canvas', worldPoint });
        f.renderer.pointer('pointer.down', { x: 500, y: 80 });
        f.renderer.pointer('pointer.move', { x: 600, y: 160 });
        clock.step(50);
        stopHijack();

        expect(clock.pendingCount()).toBe(0);
        expect(f.renderer.projections.at(-1)).toBeNull();
        expect(f.events.at(-1)).toMatchObject({
          name: interactionDiagnosticEvents.gestureCancelled,
          attributes: { gestureType: 'box-selection', reason: 'stale' },
        });
      } finally {
        await f.host.dispose();
      }
    });
  });

  test('auto-pans during connection and edge-reconnection and continuously refreshes hit-tested targets', async () => {
    await withFakeFrameClock(async (clock) => {
      let createdEdgeCounter = 0;
      const f = await activateFixture({
        autoPan: { enabled: true, edgeMargin: 40, maxSpeed: 1000 },
        connection: {
          materializeEdge({ source, target }) {
            createdEdgeCounter += 1;
            return {
              id: edgeId(`auto-edge-${createdEdgeCounter}`),
              type: 'flow',
              source,
              target,
              data: null,
            };
          },
        },
      });
      try {
        // 1. Connection from alpha source to offscreen far target anchor at world (650, 120).
        f.renderer.nextHit = (worldPoint) => {
          if (Math.hypot(worldPoint.x - 165, worldPoint.y - 123) <= 10) {
            return { type: 'connection-anchor', nodeId: alphaId, role: 'source', worldPoint };
          }
          if (Math.hypot(worldPoint.x - 650, worldPoint.y - 120) <= 20) {
            return { type: 'connection-anchor', nodeId: farId, role: 'target', worldPoint };
          }
          return { type: 'canvas', worldPoint };
        };

        f.renderer.pointer('pointer.down', { x: 165, y: 123 });
        f.renderer.pointer('pointer.move', { x: 600, y: 120 });
        expect(f.feedback.getSnapshot()).toMatchObject({ type: 'preview', target: { type: 'none' } });
        expect(clock.pendingCount()).toBe(1);

        // Pan 50ms -> viewport.x = -50 -> screen (600, 120) maps to world (650, 120) => hits far target anchor!
        clock.step(50);
        expect(f.session.getSnapshot().viewport).toEqual({ x: -50, y: 0, zoom: 1 });
        expect(f.feedback.getSnapshot()).toMatchObject({
          type: 'preview',
          target: { type: 'valid', anchor: { nodeId: farId, role: 'target' } },
        });
        expect(f.renderer.projections.at(-1)).toMatchObject({
          type: 'connection-preview',
          pointerWorldPoint: { x: 650, y: 120 },
          target: { type: 'valid', anchor: { nodeId: farId, role: 'target' } },
        });

        f.renderer.pointer('pointer.up', { x: 600, y: 120 });
        expect(clock.pendingCount()).toBe(0);
        await nextTask();
        expect(
          f.kernel.read().snapshot.edges.some((e) => e.source.nodeId === alphaId && e.target.nodeId === farId),
        ).toBe(true);

        // 2. Edge reconnection of abId target from beta to far via auto-pan.
        f.session.setViewport({ x: 0, y: 0, zoom: 1 });
        f.renderer.nextHit = (worldPoint) => {
          if (Math.hypot(worldPoint.x - 240, worldPoint.y - 120) <= 10) {
            return { type: 'edge-endpoint', edgeId: abId, endpoint: 'target', worldPoint };
          }
          if (Math.hypot(worldPoint.x - 650, worldPoint.y - 120) <= 20) {
            return { type: 'connection-anchor', nodeId: farId, role: 'target', worldPoint };
          }
          return { type: 'canvas', worldPoint };
        };

        f.renderer.pointer('pointer.down', { x: 240, y: 120 });
        f.renderer.pointer('pointer.move', { x: 600, y: 120 });
        expect(clock.pendingCount()).toBe(1);
        clock.step(50);
        expect(f.renderer.projections.at(-1)).toMatchObject({
          type: 'edge-reconnection',
          edgeId: abId,
          pointerWorldPoint: { x: 650, y: 120 },
          target: { type: 'valid', anchor: { nodeId: farId, role: 'target' } },
        });
        f.renderer.pointer('pointer.up', { x: 600, y: 120 });
        expect(clock.pendingCount()).toBe(0);
        await nextTask();
        expect(f.kernel.read().query.getEdge(abId)?.target.nodeId).toBe(farId);
      } finally {
        await f.host.dispose();
      }
    });
  });

  test('respects translateExtent clamping, guards non-positive targetSize, and stops when pointer leaves edge zone', async () => {
    await withFakeFrameClock(async (clock) => {
      const f = await activateFixture(
        { autoPan: { enabled: true, edgeMargin: 40, maxSpeed: 1000 } },
        { translateExtent: { minX: -20, minY: -20, maxX: 20, maxY: 20 } },
      );
      try {
        // Non-positive targetSize must guard cleanly and never schedule frames.
        f.renderer.targetSize = { width: 0, height: 400 };
        f.renderer.nextHit = (worldPoint) => ({ type: 'node', nodeId: alphaId, worldPoint });
        f.renderer.pointer('pointer.down', { x: 100, y: 120 });
        f.renderer.pointer('pointer.move', { x: 590, y: 120 });
        expect(clock.pendingCount()).toBe(0);
        f.renderer.pointer('pointer.cancel', { x: 590, y: 120 });

        // Restore valid size and verify translateExtent clamping.
        f.renderer.targetSize = { width: 600, height: 400 };
        f.renderer.pointer('pointer.down', { x: 100, y: 120 });
        f.renderer.pointer('pointer.move', { x: 600, y: 120 });
        expect(clock.pendingCount()).toBe(1);

        // 50ms at -1000px/s requests -50, clamped by translateExtent to -20.
        clock.step(50);
        expect(f.session.getSnapshot().viewport).toEqual({ x: -20, y: 0, zoom: 1 });
        // worldPoint = (600 - (-20), 120) = (620, 120), rawDx = 520 => alpha=(85+520, 103)=(605, 103).
        expect(f.lastNodeDragPositions()).toEqual([{ nodeId: alphaId, position: { x: 605, y: 103 } }]);

        // Next frame hits the clamp wall => no redundant projection push.
        const countAtWall = f.renderer.projections.length;
        clock.step(50);
        expect(f.session.getSnapshot().viewport).toEqual({ x: -20, y: 0, zoom: 1 });
        expect(f.renderer.projections.length).toBe(countAtWall);

        // Moving pointer back to center stops auto-pan immediately.
        f.renderer.pointer('pointer.move', { x: 300, y: 200 });
        expect(clock.pendingCount()).toBe(0);
        f.renderer.pointer('pointer.up', { x: 300, y: 200 });
      } finally {
        await f.host.dispose();
      }
    });
  });

  test('stops auto-pan and cancels scheduled frames on pointer.cancel, Escape, focus.lost, read-only, tool switch, and dispose', async () => {
    await withFakeFrameClock(async (clock) => {
      const f = await activateFixture({ autoPan: { enabled: true, edgeMargin: 40, maxSpeed: 640 } });
      try {
        const startEdgeNodeDrag = () => {
          f.renderer.nextHit = (worldPoint) => ({ type: 'node', nodeId: alphaId, worldPoint });
          f.renderer.pointer('pointer.down', { x: 100, y: 120 });
          f.renderer.pointer('pointer.move', { x: 595, y: 120 });
          expect(clock.pendingCount()).toBe(1);
        };

        // 1. pointer.cancel
        startEdgeNodeDrag();
        f.renderer.pointer('pointer.cancel', { x: 595, y: 120 });
        expect(clock.pendingCount()).toBe(0);

        // 2. Escape
        startEdgeNodeDrag();
        f.renderer.key('Escape', 'Escape', 'key.down');
        expect(clock.pendingCount()).toBe(0);

        // 3. focus.lost
        startEdgeNodeDrag();
        f.renderer.emit({ type: 'focus.lost' });
        expect(clock.pendingCount()).toBe(0);
        f.renderer.pointer('pointer.cancel', { x: 595, y: 120 });

        // 4. mode switch to read-only during node-drag
        startEdgeNodeDrag();
        f.mode.set('read-only');
        expect(clock.pendingCount()).toBe(0);
        f.mode.set('edit');

        // 4b. mode switch to read-only during box-selection also immediately cancels pending auto-pan frame
        f.renderer.nextHit = (worldPoint) => ({ type: 'canvas', worldPoint });
        f.renderer.pointer('pointer.down', { x: 500, y: 120 });
        f.renderer.pointer('pointer.move', { x: 595, y: 160 });
        expect(clock.pendingCount()).toBe(1);
        f.mode.set('read-only');
        expect(clock.pendingCount()).toBe(0);
        f.renderer.pointer('pointer.cancel', { x: 595, y: 160 });
        f.mode.set('edit');

        // 5. tool switch
        const reg = f.tools.register({ id: 'custom-tool' });
        startEdgeNodeDrag();
        f.tools.setActiveTool('custom-tool');
        expect(clock.pendingCount()).toBe(0);
        f.tools.setActiveTool('select');
        reg.dispose();

        // 6. plugin dispose()
        startEdgeNodeDrag();
        await f.host.dispose();
        expect(clock.pendingCount()).toBe(0);
      } finally {
        await f.host.dispose();
      }
    });
  });

  test('falls back to setTimeout/clearTimeout when requestAnimationFrame is unavailable', async () => {
    const frameGlobal = globalThis as {
      requestAnimationFrame?: unknown;
      cancelAnimationFrame?: unknown;
      setTimeout: unknown;
      clearTimeout: unknown;
    };
    const originalRaf = frameGlobal.requestAnimationFrame;
    const originalCancelRaf = frameGlobal.cancelAnimationFrame;
    const originalSetTimeout = frameGlobal.setTimeout;
    const originalClearTimeout = frameGlobal.clearTimeout;
    const originalNow = performance.now.bind(performance);

    let nowMs = 1000;
    let nextTimerId = 1;
    const timers = new Map<number, () => void>();
    let clearedCount = 0;

    frameGlobal.requestAnimationFrame = undefined;
    frameGlobal.cancelAnimationFrame = undefined;
    performance.now = () => nowMs;
    frameGlobal.setTimeout = (cb: () => void) => {
      const id = nextTimerId++;
      timers.set(id, cb);
      return id;
    };
    frameGlobal.clearTimeout = (id: number) => {
      if (timers.delete(id)) clearedCount += 1;
    };

    const f = await activateFixture({ autoPan: { enabled: true, edgeMargin: 40, maxSpeed: 1000 } });
    try {
      f.renderer.nextHit = (worldPoint) => ({ type: 'node', nodeId: alphaId, worldPoint });
      f.renderer.pointer('pointer.down', { x: 100, y: 120 });
      f.renderer.pointer('pointer.move', { x: 600, y: 120 });
      expect(timers.size).toBe(1);

      nowMs += 20;
      const [[timerId, cb]] = [...timers.entries()];
      timers.delete(timerId);
      cb!();
      expect(f.session.getSnapshot().viewport).toEqual({ x: -20, y: 0, zoom: 1 });
      expect(timers.size).toBe(1);

      f.renderer.pointer('pointer.up', { x: 600, y: 120 });
      expect(timers.size).toBe(0);
      expect(clearedCount).toBe(1);
    } finally {
      await f.host.dispose();
      frameGlobal.requestAnimationFrame = originalRaf;
      frameGlobal.cancelAnimationFrame = originalCancelRaf;
      frameGlobal.setTimeout = originalSetTimeout;
      frameGlobal.clearTimeout = originalClearTimeout;
      performance.now = originalNow;
    }
  });
});

describe('Node Drag Shift Axis Lock', () => {
  test('locks to dominant axis (X when |dx| >= |dy|, Y otherwise) and toggles live on ShiftLeft/ShiftRight mid-drag', async () => {
    const f = await activateFixture();
    try {
      // alpha starts at (85, 103).
      f.renderer.nextHit = (worldPoint) => ({ type: 'node', nodeId: alphaId, worldPoint });
      f.renderer.pointer('pointer.down', { x: 100, y: 120 });
      // Drag free 2D: dx=+40, dy=+15 -> (125, 118).
      f.renderer.pointer('pointer.move', { x: 140, y: 135 });
      expect(f.lastNodeDragPositions()).toEqual([{ nodeId: alphaId, position: { x: 125, y: 118 } }]);

      // Press ShiftLeft mid-drag without moving mouse -> locks Y to 0 => (125, 103).
      f.renderer.key('Shift', 'ShiftLeft', 'key.down', shiftModifiers);
      expect(f.lastNodeDragPositions()).toEqual([{ nodeId: alphaId, position: { x: 125, y: 103 } }]);

      // Move to exact diagonal |dx| === |dy| (dx=+30, dy=-30) while Shift held -> |dx| >= |dy| locks Y => (115, 103).
      f.renderer.pointer('pointer.move', { x: 130, y: 90 }, { modifiers: shiftModifiers });
      expect(f.lastNodeDragPositions()).toEqual([{ nodeId: alphaId, position: { x: 115, y: 103 } }]);

      // Move to vertical dominant (dx=+10, dy=+50) while Shift held -> locks X => (85, 153).
      f.renderer.pointer('pointer.move', { x: 110, y: 170 }, { modifiers: shiftModifiers });
      expect(f.lastNodeDragPositions()).toEqual([{ nodeId: alphaId, position: { x: 85, y: 153 } }]);

      // Release ShiftLeft mid-drag without moving mouse -> immediately restores free 2D => (95, 153).
      f.renderer.key('Shift', 'ShiftLeft', 'key.up', noModifiers);
      expect(f.lastNodeDragPositions()).toEqual([{ nodeId: alphaId, position: { x: 95, y: 153 } }]);

      // Press ShiftRight mid-drag -> re-locks X => (85, 153), then commit.
      f.renderer.key('Shift', 'ShiftRight', 'key.down', shiftModifiers);
      expect(f.lastNodeDragPositions()).toEqual([{ nodeId: alphaId, position: { x: 85, y: 153 } }]);

      f.renderer.pointer('pointer.up', { x: 110, y: 170 }, { modifiers: shiftModifiers });
      await nextTask();
      expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 85, y: 153 });
    } finally {
      await f.host.dispose();
    }
  });

  test('keeps exact basePosition with zero gridSnap drift on locked axis across multi-node drag', async () => {
    const f = await activateFixture({ gridSnap: { enabled: true, step: 16 } });
    try {
      // alpha=(85, 103), beta=(240, 103) — both off the 16px grid on Y (103 % 16 !== 0).
      f.session.setSelection({ nodeIds: [alphaId, betaId], edgeIds: [] });
      f.renderer.nextHit = (worldPoint) => ({ type: 'node', nodeId: alphaId, worldPoint });
      f.renderer.pointer('pointer.down', { x: 100, y: 120 });
      // Drag horizontal dominant with Shift: rawDx=+40, rawDy=+10.
      // Active X snaps alpha: snap(85 + 40 = 125, 16) = 128 (snappedDeltaX = +43).
      // Locked Y keeps exact basePosition.y = 103 (NO snap to 96 or 112!).
      f.renderer.pointer('pointer.move', { x: 140, y: 130 }, { modifiers: shiftModifiers });
      expect(f.lastNodeDragPositions()).toEqual([
        { nodeId: alphaId, position: { x: 128, y: 103 } },
        { nodeId: betaId, position: { x: 283, y: 103 } },
      ]);

      // Drag vertical dominant with Shift: rawDx=+5, rawDy=+30.
      // Locked X keeps exact basePosition.x (85 and 240); active Y snaps alpha: snap(103 + 30 = 133, 16) = 128 (+25).
      f.renderer.pointer('pointer.move', { x: 105, y: 150 }, { modifiers: shiftModifiers });
      expect(f.lastNodeDragPositions()).toEqual([
        { nodeId: alphaId, position: { x: 85, y: 128 } },
        { nodeId: betaId, position: { x: 240, y: 128 } },
      ]);

      f.renderer.pointer('pointer.up', { x: 105, y: 150 }, { modifiers: shiftModifiers });
      await nextTask();
      expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 85, y: 128 });
      expect(f.kernel.read().query.getNode(betaId)?.position).toEqual({ x: 240, y: 128 });
    } finally {
      await f.host.dispose();
    }
  });

  test('moves expanded nested descendant closure without double-offsetting under autoPan + Shift + gridSnap and stops autoPan on hierarchy stale commit', async () => {
    await withFakeFrameClock(async (clock) => {
      const f = await activateFixture({
        autoPan: { enabled: true, edgeMargin: 40, maxSpeed: 400 },
        gridSnap: { enabled: true, step: 16 },
      });
      const parentId = nodeId('group-parent');
      const childId = nodeId('group-child');
      const grandChildId = nodeId('group-grandchild');
      const newcomerId = nodeId('group-newcomer');
      try {
        f.kernel.transact((tx) => {
          tx.nodes.add({
            id: parentId,
            type: 'group',
            position: { x: 65, y: 103 },
            size: { width: 200, height: 140 },
            data: null,
          });
          tx.nodes.add({
            id: childId,
            type: 'task',
            parentId,
            position: { x: 85, y: 123 },
            size: { width: 100, height: 60 },
            data: null,
          });
          tx.nodes.add({
            id: grandChildId,
            type: 'task',
            parentId: childId,
            position: { x: 95, y: 133 },
            size: { width: 40, height: 24 },
            data: null,
          });
        });

        // Select BOTH parent and child to verify descendant closure deduplication (no double-offsetting).
        f.session.setSelection({ nodeIds: [parentId, childId], edgeIds: [] });
        f.renderer.nextHit = (worldPoint) => ({ type: 'node', nodeId: parentId, worldPoint });
        f.renderer.pointer('pointer.down', { x: 100, y: 120 });
        // Move to right edge margin (x=580 => vx=-200 px/s) with Shift held and non-zero rawDy (+25).
        f.renderer.pointer('pointer.move', { x: 580, y: 145 }, { modifiers: shiftModifiers });
        expect(clock.pendingCount()).toBe(1);

        // Step 50ms => viewport pans by dx = -10. Pointer world = (590, 145).
        // rawDx = 490, rawDy = 25 => Shift locks Y to exact basePosition.y (no snap drift on Y!).
        // Anchor parent X = snap(65 + 490 = 555, 16) = 560 => snappedDeltaX = +495 applied once to every descendant.
        clock.step(50);
        expect(f.session.getSnapshot().viewport).toEqual({ x: -10, y: 0, zoom: 1 });
        expect(f.lastNodeDragPositions()).toEqual([
          { nodeId: childId, position: { x: 580, y: 123 } },
          { nodeId: grandChildId, position: { x: 590, y: 133 } },
          { nodeId: parentId, position: { x: 560, y: 103 } },
        ]);

        f.renderer.pointer('pointer.up', { x: 580, y: 145 }, { modifiers: shiftModifiers });
        expect(clock.pendingCount()).toBe(0);
        await nextTask();
        expect(f.kernel.read().query.getNode(parentId)?.position).toEqual({ x: 560, y: 103 });
        expect(f.kernel.read().query.getNode(childId)?.position).toEqual({ x: 580, y: 123 });
        expect(f.kernel.read().query.getNode(grandChildId)?.position).toEqual({ x: 590, y: 133 });

        // Start a second parent drag into the edge zone, then add a new child under parent mid-auto-pan:
        // stale hierarchy check must cancel drag, clear projection, release pointer capture, and stop auto-pan.
        f.session.setViewport({ x: 0, y: 0, zoom: 1 });
        f.session.setSelection({ nodeIds: [parentId], edgeIds: [] });
        f.renderer.pointer('pointer.down', { x: 100, y: 120 });
        f.renderer.pointer('pointer.move', { x: 590, y: 120 });
        expect(clock.pendingCount()).toBe(1);

        f.kernel.transact((tx) => {
          tx.nodes.add({
            id: newcomerId,
            type: 'task',
            parentId,
            position: { x: 570, y: 110 },
            size: { width: 40, height: 24 },
            data: null,
          });
        });

        expect(clock.pendingCount()).toBe(0);
        expect(f.renderer.captured.size).toBe(0);
        expect(f.renderer.projections.at(-1)).toBeNull();
        expect(
          f.events.some(
            (event) =>
              event.name === interactionDiagnosticEvents.gestureCancelled &&
              event.attributes?.gestureType === 'node-drag' &&
              event.attributes?.reason === 'stale',
          ),
        ).toBe(true);
      } finally {
        await f.host.dispose();
      }
    });
  });
});

describe('Box Selection Modes and includeEdges', () => {
  test('default config preserves 100% ADR-0071 intersect node-only parity', async () => {
    const f = await activateFixture();
    try {
      // Pre-select edge abId to ensure additive preserves existing edgeIds while non-additive clears them.
      f.session.setSelection({ nodeIds: [], edgeIds: [abId] });

      // Box (150, 90) -> (260, 150) overlaps alpha (85..165, 103..143), beta (240..320, 103..143), and edge abId.
      // Even left-to-right drag with partial overlap selects both intersecting nodes and NO edges.
      f.boxSelect({ x: 150, y: 90 }, { x: 260, y: 150 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [alphaId, betaId], edgeIds: [] });

      // Additive box-select preserves existing selected edgeIds without selecting crossed edges.
      f.session.setSelection({ nodeIds: [gammaId], edgeIds: [abId] });
      f.boxSelect({ x: 150, y: 90 }, { x: 200, y: 150 }, { modifiers: shiftModifiers });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [alphaId, gammaId], edgeIds: [abId] });
    } finally {
      await f.host.dispose();
    }
  });

  test('contain mode selects only completely enclosed sized nodes', async () => {
    const f = await activateFixture({ boxSelection: { mode: 'contain' } });
    try {
      // alpha is (85, 103, 80x40) => [85..165] x [103..143]; beta is [240..320] x [103..143].
      // Rect [85..260] x [103..143] completely contains alpha (boundary touch included) and partially overlaps beta.
      f.boxSelect({ x: 85, y: 103 }, { x: 260, y: 143 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [alphaId], edgeIds: [] });

      // Rect covering unsized node (position 10, 10 without size) must NOT select unsized node.
      f.boxSelect({ x: 0, y: 0 }, { x: 50, y: 50 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });
    } finally {
      await f.host.dispose();
    }
  });

  test('directional mode uses contain for left-to-right / vertical drag and intersect for right-to-left drag', async () => {
    const f = await activateFixture({ boxSelection: { mode: 'directional' } });
    try {
      // Left-to-right (80 -> 260): contain -> selects alpha only (beta is only partially overlapped).
      f.boxSelect({ x: 80, y: 95 }, { x: 260, y: 155 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [alphaId], edgeIds: [] });

      // Right-to-left (260 -> 80): intersect -> selects both alpha and beta.
      f.boxSelect({ x: 260, y: 95 }, { x: 80, y: 155 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [alphaId, betaId], edgeIds: [] });

      // Exact vertical drag (endX === startX = 120, y: 95 -> 155): endX >= startX => contain -> alpha (width 80) not contained.
      f.boxSelect({ x: 120, y: 95 }, { x: 120, y: 155 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });
    } finally {
      await f.host.dispose();
    }
  });

  test('includeEdges matches straight and waypoint edges in intersect, contain, directional, and additive modes', async () => {
    const f = await activateFixture({ boxSelection: { mode: 'directional', includeEdges: true } });
    try {
      // Node centers:
      // alpha (85, 103, 80x40) -> center (125, 123)
      // beta  (240, 103, 80x40) -> center (280, 123)
      // gamma (240, 260, 80x40) -> center (280, 280)
      // Edges:
      // abId: alpha -> beta (straight segment (125, 123) -> (280, 123))
      // bcId: beta -> gamma with waypoint (380, 200) -> polyline (280, 123) -> (380, 200) -> (280, 280)
      // acId: alpha -> gamma (straight diagonal (125, 123) -> (280, 280))

      // 1. Right-to-left intersect across the middle of abId and acId without touching any node:
      // Rect [190..220] x [115..135] crosses abId (y=123) only; acId at x=190..220 has y ~= 189..219.
      f.boxSelect({ x: 220, y: 115 }, { x: 190, y: 135 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [abId] });

      // 2. Right-to-left intersect around bcId's waypoint at (380, 200) (nowhere near beta or gamma):
      f.boxSelect({ x: 390, y: 190 }, { x: 370, y: 210 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [bcId] });

      // 3. Left-to-right contain covering alpha & beta centers (125,123)-(280,123) and nodes:
      // abId is fully contained, acId/bcId extend to gamma (280, 280) outside rect.
      f.boxSelect({ x: 80, y: 95 }, { x: 330, y: 155 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [alphaId, betaId], edgeIds: [abId] });

      // 4. Left-to-right contain covering alpha, beta, gamma nodes [80..330] x [95..310]:
      // bcId's waypoint at x=380 is OUTSIDE [80..330], so bcId is NOT contained while abId and acId ARE!
      f.boxSelect({ x: 80, y: 95 }, { x: 330, y: 310 });
      expect(f.session.getSnapshot().selection).toEqual({
        nodeIds: [alphaId, betaId, gammaId],
        edgeIds: [abId, acId],
      });

      // 5. Expanding right edge past x=380 now contains bcId too (canonical sorted edgeIds)!
      f.boxSelect({ x: 80, y: 95 }, { x: 390, y: 310 });
      expect(f.session.getSnapshot().selection).toEqual({
        nodeIds: [alphaId, betaId, gammaId],
        edgeIds: [abId, acId, bcId],
      });

      // 6. Additive Shift box-select merges edgeIds and nodeIds canonically without duplicates.
      f.session.setSelection({ nodeIds: [farId], edgeIds: [bcId] });
      f.boxSelect({ x: 220, y: 115 }, { x: 190, y: 135 }, { modifiers: shiftModifiers });
      expect(f.session.getSnapshot().selection).toEqual({
        nodeIds: [farId],
        edgeIds: [abId, bcId],
      });
    } finally {
      await f.host.dispose();
    }
  });

  test('includeEdges avoids finite overflow and underflow on extreme-coordinate edges and overflowing nodeCenter', async () => {
    const f = await activateFixture({ boxSelection: { mode: 'directional', includeEdges: true } });
    try {
      const nDiag1 = nodeId('extreme-diag-1');
      const nDiag2 = nodeId('extreme-diag-2');
      const nHoriz1 = nodeId('extreme-horiz-1');
      const nHoriz2 = nodeId('extreme-horiz-2');
      const nVert1 = nodeId('extreme-vert-1');
      const nVert2 = nodeId('extreme-vert-2');
      const nOrigin = nodeId('extreme-origin');
      const nWideDiag = nodeId('extreme-wide-diag');
      const nWideHoriz = nodeId('extreme-wide-horiz');
      const nTinyOrigin = nodeId('extreme-tiny-origin');
      const nFarDiag = nodeId('extreme-far-diag');
      const eDiag = edgeId('extreme-edge-diag');
      const eHoriz = edgeId('extreme-edge-horiz');
      const eVert = edgeId('extreme-edge-vert');
      const eWideDiag = edgeId('extreme-edge-wide-diag');
      const eWideHoriz = edgeId('extreme-edge-wide-horiz');
      const eUnderflowDiag = edgeId('extreme-edge-underflow-diag');

      f.kernel.transact((tx) => {
        for (const existingEdge of [abId, bcId, acId]) tx.edges.remove(existingEdge);
        for (const existingNode of [alphaId, betaId, gammaId, farId, unsizedId]) tx.nodes.remove(existingNode);

        tx.nodes.add({
          id: nDiag1,
          type: 'step',
          position: { x: -1e308, y: -1e308 },
          size: { width: 10, height: 10 },
          data: null,
        });
        tx.nodes.add({
          id: nDiag2,
          type: 'step',
          position: { x: 1e308, y: 1e308 },
          size: { width: 10, height: 10 },
          data: null,
        });
        tx.edges.add({ id: eDiag, type: 'flow', source: { nodeId: nDiag1 }, target: { nodeId: nDiag2 }, data: null });

        tx.nodes.add({
          id: nHoriz1,
          type: 'step',
          position: { x: -1e308, y: 0 },
          size: { width: 10, height: 10 },
          data: null,
        });
        tx.nodes.add({
          id: nHoriz2,
          type: 'step',
          position: { x: 1e308, y: 0 },
          size: { width: 10, height: 10 },
          data: null,
        });
        tx.edges.add({
          id: eHoriz,
          type: 'flow',
          source: { nodeId: nHoriz1 },
          target: { nodeId: nHoriz2 },
          data: null,
        });

        tx.nodes.add({
          id: nVert1,
          type: 'step',
          position: { x: 500, y: -1e308 },
          size: { width: 10, height: 10 },
          data: null,
        });
        tx.nodes.add({
          id: nVert2,
          type: 'step',
          position: { x: 500, y: 1e308 },
          size: { width: 10, height: 10 },
          data: null,
        });
        tx.edges.add({
          id: eVert,
          type: 'flow',
          source: { nodeId: nVert1 },
          target: { nodeId: nVert2 },
          data: null,
        });

        // Overflowing nodeCenter: position + size / 2 = 1.8e308 > Number.MAX_VALUE
        tx.nodes.add({
          id: nOrigin,
          type: 'step',
          position: { x: 0, y: 1000 },
          size: { width: 10, height: 10 },
          data: null,
        });
        tx.nodes.add({
          id: nWideDiag,
          type: 'step',
          position: { x: 1e308, y: 1e308 },
          size: { width: 1.6e308, height: 1.6e308 },
          data: null,
        });
        tx.edges.add({
          id: eWideDiag,
          type: 'flow',
          source: { nodeId: nOrigin },
          target: { nodeId: nWideDiag },
          data: null,
        });

        tx.nodes.add({
          id: nWideHoriz,
          type: 'step',
          position: { x: 1e308, y: 200 },
          size: { width: 1.6e308, height: 10 },
          data: null,
        });
        tx.edges.add({
          id: eWideHoriz,
          type: 'flow',
          source: { nodeId: nHoriz1 },
          target: { nodeId: nWideHoriz },
          data: null,
        });

        // Finite large diagonal where Liang-Barsky division (minX - start.x) / dx underflows to 0
        tx.nodes.add({
          id: nTinyOrigin,
          type: 'step',
          position: { x: 0, y: 0 },
          data: null,
        });
        tx.nodes.add({
          id: nFarDiag,
          type: 'step',
          position: { x: 1e308, y: 1e308 },
          data: null,
        });
        tx.edges.add({
          id: eUnderflowDiag,
          type: 'flow',
          source: { nodeId: nTinyOrigin },
          target: { nodeId: nFarDiag },
          data: null,
        });
      });

      const boxSelectWorld = (startWorld: Point, endWorld: Point) => {
        // Screen points cross dragThreshold cleanly while worldPoints carry exact extreme coordinates.
        f.renderer.nextHit = () => ({ type: 'canvas', worldPoint: startWorld });
        f.renderer.emit({
          type: 'pointer.down',
          pointerId: 1,
          pointerType: 'mouse',
          button: 'primary',
          pressedButtons: ['primary'],
          screenPoint: { x: 10, y: 10 },
          worldPoint: startWorld,
          modifiers: noModifiers,
        });
        f.renderer.emit({
          type: 'pointer.move',
          pointerId: 1,
          pointerType: 'mouse',
          button: null,
          pressedButtons: ['primary'],
          screenPoint: { x: 100, y: 100 },
          worldPoint: endWorld,
          modifiers: noModifiers,
        });
        f.renderer.emit({
          type: 'pointer.up',
          pointerId: 1,
          pointerType: 'mouse',
          button: 'primary',
          pressedButtons: [],
          screenPoint: { x: 100, y: 100 },
          worldPoint: endWorld,
          modifiers: noModifiers,
        });
      };

      // 1. Disjoint box far off spanning diagonal eDiag (right-to-left => intersect): no false positive.
      boxSelectWorld({ x: 1e307 + 1e295, y: -1e307 }, { x: 1e307, y: -1e307 + 1e295 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });

      // 2. Crossing box straddling spanning diagonal eDiag and eUnderflowDiag along y = x (intersect): selected.
      boxSelectWorld({ x: 5e307 + 1e306, y: 5e307 - 1e306 }, { x: 5e307 - 1e306, y: 5e307 + 1e306 });
      expect(f.session.getSnapshot().selection).toEqual({
        nodeIds: [],
        edgeIds: [eDiag, eUnderflowDiag, eWideDiag],
      });

      // 3. Crossing box directly over spanning horizontal eHoriz (y = 5) and eWideHoriz (y in [5, 205]): no false negative.
      boxSelectWorld({ x: 9e307, y: -10 }, { x: 8e307, y: 20 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [eHoriz] });

      // 4. Disjoint box off spanning horizontal eHoriz (y = -500..-400): not selected.
      boxSelectWorld({ x: 9e307, y: -500 }, { x: 8e307, y: -400 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });

      // 5. Crossing box directly over spanning vertical eVert (x = 505, y in [8e307, 9e307]): no false negative.
      boxSelectWorld({ x: 520, y: 8e307 }, { x: 490, y: 9e307 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [eVert] });

      // 6. Overflowing nodeCenter eWideDiag: disjoint box in opposite quadrant (1000..-1000) must not false-select.
      boxSelectWorld({ x: 1100, y: -1000 }, { x: 1000, y: -900 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });

      // 7. Overflowing nodeCenter eWideHoriz from (-1e308, 5) to (1.8e308, 205): crossing box at x=[8e307, 9e307], y=[100, 200] must select it.
      boxSelectWorld({ x: 9e307, y: 100 }, { x: 8e307, y: 200 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [eWideHoriz] });

      // 8. Disjoint sub-scale box [1e-20, 2e-20] x [1e-10, 2e-10] off diagonal (0,0)->(1e308,1e308): no underflow false positive.
      boxSelectWorld({ x: 2e-20, y: 1e-10 }, { x: 1e-20, y: 2e-10 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });

      // 9. Contain mode (left-to-right drag) over [0..1.5e308] x [0..1.5e308]: nWideDiag (center 1.8e308) and eWideDiag must NOT be contained.
      boxSelectWorld({ x: 0, y: 0 }, { x: 1.5e308, y: 1.5e308 });
      expect(f.session.getSnapshot().selection.nodeIds).not.toContain(nWideDiag);
      expect(f.session.getSnapshot().selection.edgeIds).not.toContain(eWideDiag);
      expect(f.session.getSnapshot().selection.edgeIds).toContain(eUnderflowDiag);
    } finally {
      await f.host.dispose();
    }
  });
});

async function activateFixture(interactionConfig?: InteractionConfig, sessionConfig?: SessionConfig) {
  const renderer = new GestureTestRenderer();
  const faults: DiagnosticFault[] = [];
  const events: DiagnosticEvent[] = [];
  const host = createPluginHost({
    diagnostics: {
      sink(event) {
        events.push(event);
      },
      faultReporter(fault) {
        faults.push(fault);
      },
    },
  });
  let services:
    | {
        readonly kernel: KernelService;
        readonly session: SessionService;
        readonly gridSnap: GridSnapService;
        readonly mode: InteractionModeService;
        readonly tools: InteractionToolService;
        readonly feedback: ConnectionFeedbackService;
      }
    | undefined;
  const consumer = definePlugin({
    name: 'test.auto-pan-consumer',
    requires: {
      kernel: kernelService,
      session: sessionService,
      gridSnap: gridSnapService,
      mode: interactionModeService,
      tools: interactionToolService,
      feedback: connectionFeedbackService,
    },
    setup(context) {
      services = context.services;
    },
  });
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin, sessionConfig),
    host.install(createRendererPlugin(() => renderer)),
    host.install(interactionPlugin, interactionConfig),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!services) throw new Error('Expected test runtime services.');
  services.kernel.transact((tx) => {
    const nodes: readonly CanvasNode[] = [
      { id: alphaId, type: 'step', position: { x: 85, y: 103 }, size: { width: 80, height: 40 }, data: null },
      { id: betaId, type: 'step', position: { x: 240, y: 103 }, size: { width: 80, height: 40 }, data: null },
      { id: gammaId, type: 'step', position: { x: 240, y: 260 }, size: { width: 80, height: 40 }, data: null },
      { id: farId, type: 'step', position: { x: 650, y: 100 }, size: { width: 80, height: 40 }, data: null },
      { id: unsizedId, type: 'step', position: { x: 10, y: 10 }, data: null },
    ];
    for (const node of nodes) tx.nodes.add(node);
    const edges: readonly CanvasEdge[] = [
      { id: abId, type: 'flow', source: { nodeId: alphaId }, target: { nodeId: betaId }, data: null },
      {
        id: bcId,
        type: 'flow',
        source: { nodeId: betaId },
        target: { nodeId: gammaId },
        waypoints: [{ x: 380, y: 200 }],
        data: null,
      },
      { id: acId, type: 'flow', source: { nodeId: alphaId }, target: { nodeId: gammaId }, data: null },
    ];
    for (const edge of edges) tx.edges.add(edge);
  });
  return {
    ...services,
    host,
    renderer,
    faults,
    events,
    boxSelect(start: ScreenPoint, end: ScreenPoint, options?: { modifiers?: InputModifiers }) {
      renderer.nextHit = (worldPoint) => ({ type: 'canvas', worldPoint });
      renderer.pointer('pointer.down', start, options);
      renderer.pointer('pointer.move', end, options);
      renderer.pointer('pointer.up', end, options);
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

class GestureTestRenderer implements CanvasRenderer {
  readonly captured = new Set<number>();
  readonly projections: Array<InteractionProjection | null> = [];
  readonly #listeners = new Set<RendererInputListener>();
  nextHit: (worldPoint: Point) => HitResult = (worldPoint) => ({ type: 'canvas', worldPoint });
  viewport: Viewport = { x: 0, y: 0, zoom: 1 };
  targetSize: Size = { width: 600, height: 400 };

  updateDocument(): void {}
  updateSession(snapshot: SessionSnapshot): void {
    this.viewport = snapshot.viewport;
  }
  updateInteraction(projection: InteractionProjection | null): void {
    this.projections.push(projection);
  }
  getProjectionSnapshot() {
    return {
      viewport: this.viewport,
      targetSize: this.targetSize,
      visibleWorldRect: {
        x: -this.viewport.x / this.viewport.zoom,
        y: -this.viewport.y / this.viewport.zoom,
        width: this.targetSize.width / this.viewport.zoom,
        height: this.targetSize.height / this.viewport.zoom,
      },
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
    return this.nextHit(this.world(point));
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
  pointer(
    type: 'pointer.down' | 'pointer.move' | 'pointer.up' | 'pointer.cancel',
    point: ScreenPoint,
    options?: { readonly pointerId?: number; readonly button?: PointerButton; readonly modifiers?: InputModifiers },
  ): void {
    const button = type === 'pointer.move' || type === 'pointer.cancel' ? null : (options?.button ?? 'primary');
    this.emit({
      type,
      pointerId: options?.pointerId ?? 1,
      pointerType: 'mouse',
      screenPoint: point,
      worldPoint: this.world(point),
      button,
      pressedButtons: type === 'pointer.up' || type === 'pointer.cancel' ? [] : [button ?? 'primary'],
      modifiers: options?.modifiers ?? noModifiers,
    });
  }
  key(key: string, code: string, type: 'key.down' | 'key.up', modifiers: InputModifiers = noModifiers): void {
    this.emit({
      type,
      key,
      code,
      repeat: false,
      modifiers,
    });
  }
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
