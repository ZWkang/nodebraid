import { expect, test } from 'bun:test';

import type { DiagnosticFault } from '@nodebraid/diagnostics';
import type { EdgeWaypointDragInteractionProjection, InteractionProjection } from '@nodebraid/interaction-api';
import { edgeId, nodeId, type Point } from '@nodebraid/kernel';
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
  interactionModeService,
  interactionPlugin,
  updateEdgeWaypointsCommand,
  type GridSnapService,
  type InteractionConfig,
  type InteractionModeService,
} from '../src';

const alphaId = nodeId('alpha');
const betaId = nodeId('beta');
const linkId = edgeId('link');

test('updateEdgeWaypointsCommand validates inputs, commits atomically with 1-step Undo/Redo, resets to undefined, and enforces STALE_GESTURE', async () => {
  const f = await activateFixture();
  try {
    seedGraph(f);

    const undoCountBefore = f.history.getSnapshot().undoCount;
    const noOp = await f.commands.execute(updateEdgeWaypointsCommand, {
      edgeId: linkId,
      baseWaypoints: undefined,
      waypoints: undefined,
    });
    expect(noOp).toBeNull();
    expect(f.history.getSnapshot().undoCount).toBe(undoCountBefore);

    const emptyNoOp = await f.commands.execute(updateEdgeWaypointsCommand, {
      edgeId: linkId,
      baseWaypoints: [],
      waypoints: [],
    });
    expect(emptyNoOp).toBeNull();
    expect(f.history.getSnapshot().undoCount).toBe(undoCountBefore);

    for (const bad of [
      null,
      {},
      { edgeId: '', baseWaypoints: undefined, waypoints: [{ x: 1, y: 2 }] },
      { edgeId: linkId, baseWaypoints: 'bad', waypoints: [{ x: 1, y: 2 }] },
      { edgeId: linkId, baseWaypoints: undefined, waypoints: [{ x: Number.NaN, y: 2 }] },
      { edgeId: linkId, baseWaypoints: undefined, waypoints: [{ x: 1, y: Number.POSITIVE_INFINITY }] },
      { edgeId: linkId, baseWaypoints: undefined, waypoints: [null] },
    ]) {
      await expect(f.commands.execute(updateEdgeWaypointsCommand, bad as never)).rejects.toMatchObject({
        code: 'INVALID_WAYPOINTS',
      });
    }

    const addCommit = await f.commands.execute(updateEdgeWaypointsCommand, {
      edgeId: linkId,
      baseWaypoints: undefined,
      waypoints: [{ x: 250, y: 180 }],
    });
    expect(addCommit).not.toBeNull();
    expect(f.kernel.read().query.getEdge(linkId)).toMatchObject({
      id: linkId,
      type: 'flow',
      data: { label: 'main' },
      waypoints: [{ x: 250, y: 180 }],
    });
    expect(f.history.getSnapshot().undoCount).toBe(undoCountBefore + 1);

    await expect(
      f.commands.execute(updateEdgeWaypointsCommand, {
        edgeId: linkId,
        baseWaypoints: undefined,
        waypoints: [{ x: 260, y: 190 }],
      }),
    ).rejects.toMatchObject({ code: 'STALE_GESTURE' });

    const resetCommit = await f.commands.execute(updateEdgeWaypointsCommand, {
      edgeId: linkId,
      baseWaypoints: [{ x: 250, y: 180 }],
      waypoints: undefined,
    });
    expect(resetCommit).not.toBeNull();
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toBeUndefined();

    await f.commands.execute(undoCommand, undefined);
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toEqual([{ x: 250, y: 180 }]);

    await f.commands.execute(undoCommand, undefined);
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toBeUndefined();

    await f.commands.execute(redoCommand, undefined);
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toEqual([{ x: 250, y: 180 }]);

    await f.commands.execute(redoCommand, undefined);
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toBeUndefined();
    expect(f.faults).toEqual([]);
  } finally {
    await f.dispose();
  }
});

test('dragging an existing edge-waypoint previews with gridSnap and commits atomically with 1-step Undo/Redo', async () => {
  const f = await activateFixture({ dragThreshold: 4, gridSnap: { enabled: true, step: 20 } });
  try {
    seedGraph(f, [{ x: 220, y: 140 }]);
    f.session.setSelection({ nodeIds: [], edgeIds: [linkId] });
    const undoBefore = f.history.getSnapshot().undoCount;

    f.setHit({ type: 'edge-waypoint', edgeId: linkId, index: 0, worldPoint: { x: 220, y: 140 } });
    f.emit(pointerEvent('pointer.down', 1, { x: 220, y: 140 }, 'primary'));
    f.emit(pointerEvent('pointer.move', 1, { x: 222, y: 141 }, null));
    expect(f.projections).toEqual([]);

    f.emit(pointerEvent('pointer.move', 1, { x: 253, y: 188 }, null));
    const last = f.projections.at(-1) as EdgeWaypointDragInteractionProjection;
    expect(last).toEqual({
      type: 'edge-waypoint-drag',
      edgeId: linkId,
      baseWaypoints: [{ x: 220, y: 140 }],
      waypoints: [{ x: 260, y: 180 }],
    });
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toEqual([{ x: 220, y: 140 }]);

    f.emit(pointerEvent('pointer.up', 1, { x: 253, y: 188 }, 'primary'));
    await flushMicrotasks();

    expect(f.projections.at(-1)).toBeNull();
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toEqual([{ x: 260, y: 180 }]);
    expect(f.history.getSnapshot().undoCount).toBe(undoBefore + 1);

    await f.commands.execute(undoCommand, undefined);
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toEqual([{ x: 220, y: 140 }]);

    await f.commands.execute(redoCommand, undefined);
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toEqual([{ x: 260, y: 180 }]);
    expect(f.faults).toEqual([]);
  } finally {
    await f.dispose();
  }
});

test('dragging from a selected edge inserts a new waypoint at the nearest segment and supports 1-step Undo/Redo', async () => {
  const f = await activateFixture({ dragThreshold: 4 });
  try {
    seedGraph(f, [{ x: 250, y: 130 }]);
    f.session.setSelection({ nodeIds: [], edgeIds: [linkId] });
    const undoBefore = f.history.getSnapshot().undoCount;

    // Source anchor is (200, 130), existing waypoint is (250, 130), target anchor is (300, 130).
    // Start dragging on the second segment around (275, 130).
    f.setHit({ type: 'edge', edgeId: linkId, worldPoint: { x: 275, y: 130 } });
    f.emit(pointerEvent('pointer.down', 1, { x: 275, y: 130 }, 'primary'));
    f.emit(pointerEvent('pointer.move', 1, { x: 280, y: 200 }, null));

    const preview = f.projections.at(-1) as EdgeWaypointDragInteractionProjection;
    expect(preview).toEqual({
      type: 'edge-waypoint-drag',
      edgeId: linkId,
      baseWaypoints: [{ x: 250, y: 130 }],
      waypoints: [
        { x: 250, y: 130 },
        { x: 280, y: 200 },
      ],
    });

    f.emit(pointerEvent('pointer.up', 1, { x: 280, y: 200 }, 'primary'));
    await flushMicrotasks();

    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toEqual([
      { x: 250, y: 130 },
      { x: 280, y: 200 },
    ]);
    expect(f.history.getSnapshot().undoCount).toBe(undoBefore + 1);

    await f.commands.execute(undoCommand, undefined);
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toEqual([{ x: 250, y: 130 }]);
    expect(f.faults).toEqual([]);
  } finally {
    await f.dispose();
  }
});

test('double-clicking a selected edge inserts a waypoint and double-clicking a waypoint deletes it (restoring auto-routing when empty)', async () => {
  const f = await activateFixture({ gridSnap: { enabled: true, step: 10 } });
  try {
    seedGraph(f);
    // Unselected edge double-click does nothing.
    f.setHit({ type: 'edge', edgeId: linkId, worldPoint: { x: 244, y: 136 } });
    f.emit(doubleClickEvent({ x: 244, y: 136 }));
    await flushMicrotasks();
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toBeUndefined();

    // Select edge and double-click to insert a snapped waypoint.
    f.session.setSelection({ nodeIds: [], edgeIds: [linkId] });
    f.emit(doubleClickEvent({ x: 244, y: 136 }));
    await flushMicrotasks();
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toEqual([{ x: 240, y: 140 }]);

    // Double-click the waypoint to remove it and restore auto-routing (undefined).
    f.setHit({ type: 'edge-waypoint', edgeId: linkId, index: 0, worldPoint: { x: 240, y: 140 } });
    f.emit(doubleClickEvent({ x: 240, y: 140 }));
    await flushMicrotasks();
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toBeUndefined();

    // 1-step Undo restores the waypoint, second Undo restores empty.
    await f.commands.execute(undoCommand, undefined);
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toEqual([{ x: 240, y: 140 }]);
    await f.commands.execute(undoCommand, undefined);
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toBeUndefined();
    expect(f.faults).toEqual([]);
  } finally {
    await f.dispose();
  }
});

test('Delete/Backspace deletes a focused or hovered waypoint before deleting the selected edge', async () => {
  const f = await activateFixture({ dragThreshold: 4 });
  try {
    seedGraph(f, [
      { x: 220, y: 160 },
      { x: 260, y: 160 },
    ]);
    f.session.setSelection({ nodeIds: [], edgeIds: [linkId] });

    // Click waypoint 0 without dragging to focus it, then press Delete.
    f.setHit({ type: 'edge-waypoint', edgeId: linkId, index: 0, worldPoint: { x: 220, y: 160 } });
    f.emit(pointerEvent('pointer.down', 1, { x: 220, y: 160 }, 'primary'));
    f.emit(pointerEvent('pointer.up', 1, { x: 220, y: 160 }, 'primary'));
    f.emit(keyDownEvent('Delete', 'Delete'));
    await flushMicrotasks();

    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toEqual([{ x: 260, y: 160 }]);

    // Hover remaining waypoint 0 and press Backspace to clear all waypoints -> undefined.
    f.setHit({ type: 'edge-waypoint', edgeId: linkId, index: 0, worldPoint: { x: 260, y: 160 } });
    f.emit(pointerEvent('pointer.move', 2, { x: 260, y: 160 }, null));
    f.emit(keyDownEvent('Backspace', 'Backspace'));
    await flushMicrotasks();

    expect(f.kernel.read().query.getEdge(linkId)).toBeDefined();
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toBeUndefined();

    // Move hover to canvas and press Delete -> deletes the selected edge as usual.
    f.setHit({ type: 'canvas', worldPoint: { x: 10, y: 10 } });
    f.emit(pointerEvent('pointer.move', 2, { x: 10, y: 10 }, null));
    f.emit(keyDownEvent('Delete', 'Delete'));
    await flushMicrotasks();
    expect(f.kernel.read().query.getEdge(linkId)).toBeUndefined();

    // Undo restores edge (without waypoints), next Undo restores last waypoint.
    await f.commands.execute(undoCommand, undefined);
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toBeUndefined();
    await f.commands.execute(undoCommand, undefined);
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toEqual([{ x: 260, y: 160 }]);
    expect(f.faults).toEqual([]);
  } finally {
    await f.dispose();
  }
});

test('Escape, pointer.cancel, concurrent mutation, and read-only mode cancel waypoint editing without committing', async () => {
  const f = await activateFixture({ dragThreshold: 4 });
  try {
    seedGraph(f, [{ x: 220, y: 140 }]);
    f.session.setSelection({ nodeIds: [], edgeIds: [linkId] });

    // 1. Escape cancels active drag and restores original waypoints.
    f.setHit({ type: 'edge-waypoint', edgeId: linkId, index: 0, worldPoint: { x: 220, y: 140 } });
    f.emit(pointerEvent('pointer.down', 1, { x: 220, y: 140 }, 'primary'));
    f.emit(pointerEvent('pointer.move', 1, { x: 250, y: 190 }, null));
    expect(f.projections.at(-1)?.type).toBe('edge-waypoint-drag');

    f.emit(keyDownEvent('Escape', 'Escape'));
    expect(f.projections.at(-1)).toBeNull();
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toEqual([{ x: 220, y: 140 }]);

    // 2. pointer.cancel cancels active drag.
    f.emit(pointerEvent('pointer.down', 2, { x: 220, y: 140 }, 'primary'));
    f.emit(pointerEvent('pointer.move', 2, { x: 250, y: 190 }, null));
    expect(f.projections.at(-1)?.type).toBe('edge-waypoint-drag');

    f.emit(pointerEvent('pointer.cancel', 2, { x: 250, y: 190 }, null));
    expect(f.projections.at(-1)).toBeNull();
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toEqual([{ x: 220, y: 140 }]);

    // 3. Concurrent modification to the edge waypoints cancels active drag as stale.
    f.emit(pointerEvent('pointer.down', 3, { x: 220, y: 140 }, 'primary'));
    f.emit(pointerEvent('pointer.move', 3, { x: 250, y: 190 }, null));
    expect(f.projections.at(-1)?.type).toBe('edge-waypoint-drag');

    f.kernel.transact((tx) => {
      const edge = tx.query.getEdge(linkId)!;
      tx.edges.replace(linkId, { ...edge, waypoints: [{ x: 230, y: 150 }] });
    });
    expect(f.projections.at(-1)).toBeNull();
    f.emit(pointerEvent('pointer.up', 3, { x: 250, y: 190 }, 'primary'));
    await flushMicrotasks();
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toEqual([{ x: 230, y: 150 }]);

    // 4. Read-only mode blocks drag, double-click, and cancels active drag on mode switch.
    f.emit(pointerEvent('pointer.down', 4, { x: 230, y: 150 }, 'primary'));
    f.emit(pointerEvent('pointer.move', 4, { x: 260, y: 200 }, null));
    expect(f.projections.at(-1)?.type).toBe('edge-waypoint-drag');
    f.mode.set('read-only');
    expect(f.projections.at(-1)).toBeNull();

    f.emit(pointerEvent('pointer.down', 5, { x: 230, y: 150 }, 'primary'));
    f.emit(pointerEvent('pointer.move', 5, { x: 270, y: 210 }, null));
    f.emit(pointerEvent('pointer.up', 5, { x: 270, y: 210 }, 'primary'));
    f.emit(doubleClickEvent({ x: 230, y: 150 }));
    await flushMicrotasks();
    expect(f.kernel.read().query.getEdge(linkId)?.waypoints).toEqual([{ x: 230, y: 150 }]);
    expect(f.faults).toEqual([]);
  } finally {
    await f.dispose();
  }
});

function seedGraph(f: Awaited<ReturnType<typeof activateFixture>>, waypoints?: readonly Point[]): void {
  f.kernel.transact((tx) => {
    tx.nodes.add({
      id: alphaId,
      type: 'task',
      position: { x: 100, y: 100 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.nodes.add({
      id: betaId,
      type: 'task',
      position: { x: 300, y: 100 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.edges.add({
      id: linkId,
      type: 'flow',
      source: { nodeId: alphaId },
      target: { nodeId: betaId },
      ...(waypoints ? { waypoints } : {}),
      data: { label: 'main' },
    });
  });
}

async function activateFixture(config: InteractionConfig = {}) {
  const listeners = new Set<RendererInputListener>();
  const projections: Array<InteractionProjection | null> = [];
  const faults: DiagnosticFault[] = [];
  let currentHit: HitResult | null = { type: 'canvas', worldPoint: { x: 0, y: 0 } };
  let currentViewport: Viewport = { x: 0, y: 0, zoom: 1 };

  const renderer: CanvasRenderer = {
    updateDocument() {},
    updateSession(snapshot: SessionSnapshot) {
      currentViewport = snapshot.viewport;
    },
    updateInteraction(projection) {
      projections.push(projection);
    },
    getProjectionSnapshot() {
      return {
        viewport: currentViewport,
        targetSize: { width: 800, height: 600 },
        visibleWorldRect: { x: 0, y: 0, width: 800, height: 600 },
        documentRevision: 0,
        interactive: true,
      };
    },
    subscribeProjection: () => () => {},
    resolveOverlayGeometry: () => null,
    subscribeInput(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hitTest: () => currentHit,
    capturePointer() {},
    releasePointer() {},
    focus() {},
    dispose: async () => {},
  };

  let kernel!: KernelService;
  let session!: SessionService;
  let commands!: CommandService;
  let history!: HistoryService;
  let gridSnap!: GridSnapService;
  let mode!: InteractionModeService;

  const probe = definePlugin({
    name: 'test.probe',
    requires: {
      kernel: kernelService,
      session: sessionService,
      commands: commandService,
      history: historyService,
      gridSnap: gridSnapService,
      mode: interactionModeService,
    },
    setup(ctx) {
      kernel = ctx.services.kernel;
      session = ctx.services.session;
      commands = ctx.services.commands;
      history = ctx.services.history;
      gridSnap = ctx.services.gridSnap;
      mode = ctx.services.mode;
    },
  });

  const host = createPluginHost({
    diagnostics: {
      sink: () => undefined,
      faultReporter(fault) {
        faults.push(fault);
      },
    },
  });
  const installations = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    host.install(historyPlugin),
    host.install(portPlugin),
    host.install(sessionPlugin),
    host.install(
      createRendererPlugin(() => renderer),
      {},
    ),
    host.install(interactionPlugin, config),
    host.install(probe),
  ];
  await Promise.all(installations.map((inst) => inst.whenActive()));

  return {
    kernel,
    session,
    commands,
    history,
    gridSnap,
    mode,
    projections,
    faults,
    setHit(hit: HitResult | null) {
      currentHit = hit;
    },
    emit(input: RendererInput) {
      for (const listener of listeners) listener(input);
    },
    dispose: () => host.dispose(),
  };
}

function pointerEvent(
  type: 'pointer.down' | 'pointer.move' | 'pointer.up' | 'pointer.cancel',
  pointerId: number,
  point: ScreenPoint,
  button: 'primary' | null,
): RendererInput {
  return {
    type,
    pointerId,
    pointerType: 'mouse',
    screenPoint: point,
    worldPoint: point,
    button,
    pressedButtons: type === 'pointer.up' || type === 'pointer.cancel' ? [] : ['primary'],
    modifiers: { alt: false, control: false, meta: false, shift: false },
  };
}

function doubleClickEvent(point: ScreenPoint): RendererInput {
  return {
    type: 'double-click',
    screenPoint: point,
    worldPoint: point,
    button: 'primary',
    modifiers: { alt: false, control: false, meta: false, shift: false },
  };
}

function keyDownEvent(key: string, code: string): RendererInput {
  return {
    type: 'key.down',
    key,
    code,
    repeat: false,
    modifiers: { alt: false, control: false, meta: false, shift: false },
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}
