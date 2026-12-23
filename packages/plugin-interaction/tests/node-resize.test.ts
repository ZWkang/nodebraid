import { expect, test } from 'bun:test';

import type { DiagnosticFault } from '@nodebraid/diagnostics';
import type { InteractionProjection, NodeResizeInteractionProjection } from '@nodebraid/interaction-api';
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
  ResizeHandle,
  ScreenPoint,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  DEFAULT_MIN_NODE_SIZE,
  gridSnapService,
  interactionModeService,
  interactionPlugin,
  resizeNodeCommand,
  type GridSnapService,
  type InteractionConfig,
  type InteractionModeService,
} from '../src';

const alphaId = nodeId('alpha');
const betaId = nodeId('beta');
const linkId = edgeId('link');

test('resizeNodeCommand validates inputs, commits atomically with 1-step Undo/Redo, ignores zero change, and checks STALE_GESTURE', async () => {
  const f = await activateFixture({ minNodeSize: { width: 30, height: 20 } });
  try {
    f.kernel.transact((tx) => {
      tx.nodes.add({
        id: alphaId,
        type: 'task',
        position: { x: 100, y: 100 },
        size: { width: 100, height: 60 },
        data: { label: 'a' },
      });
      tx.nodes.add({
        id: betaId,
        type: 'task',
        position: { x: 300, y: 100 },
        size: { width: 80, height: 40 },
        data: null,
      });
    });

    // Zero net change returns null and records no history entry.
    const undoDepthBefore = f.history.getSnapshot().undoDepth;
    const noOp = await f.commands.execute(resizeNodeCommand, {
      nodeId: alphaId,
      basePosition: { x: 100, y: 100 },
      baseSize: { width: 100, height: 60 },
      position: { x: 100, y: 100 },
      size: { width: 100, height: 60 },
    });
    expect(noOp).toBeNull();
    expect(f.history.getSnapshot().undoDepth).toBe(undoDepthBefore);

    // Invalid inputs reject with INVALID_RESIZE.
    for (const bad of [
      null,
      {
        nodeId: '',
        basePosition: { x: 0, y: 0 },
        baseSize: { width: 100, height: 60 },
        position: { x: 0, y: 0 },
        size: { width: 100, height: 60 },
      },
      {
        nodeId: alphaId,
        basePosition: { x: Number.NaN, y: 0 },
        baseSize: { width: 100, height: 60 },
        position: { x: 0, y: 0 },
        size: { width: 100, height: 60 },
      },
      {
        nodeId: alphaId,
        basePosition: { x: 100, y: 100 },
        baseSize: { width: 100, height: 60 },
        position: { x: 100, y: 100 },
        size: { width: 20, height: 60 },
      },
      {
        nodeId: alphaId,
        basePosition: { x: 100, y: 100 },
        baseSize: { width: 100, height: 60 },
        position: { x: 100, y: 100 },
        size: { width: 100, height: 10 },
      },
      {
        nodeId: alphaId,
        basePosition: { x: 100, y: 100 },
        baseSize: { width: 100, height: 60 },
        position: { x: Number.MAX_VALUE, y: 0 },
        size: { width: Number.MAX_VALUE, height: 60 },
      },
    ]) {
      await expect(f.commands.execute(resizeNodeCommand, bad as never)).rejects.toMatchObject({
        domain: 'interaction',
        code: 'INVALID_RESIZE',
      });
    }

    // Unrelated commit and same-node data-only edit do not cause STALE_GESTURE.
    f.kernel.transact((tx) => {
      tx.nodes.replace(betaId, { ...tx.query.getNode(betaId)!, position: { x: 350, y: 120 } });
      tx.nodes.replace(alphaId, { ...tx.query.getNode(alphaId)!, data: { label: 'updated-label' } });
    });

    const commit = await f.commands.execute(resizeNodeCommand, {
      nodeId: alphaId,
      basePosition: { x: 100, y: 100 },
      baseSize: { width: 100, height: 60 },
      position: { x: 80, y: 90 },
      size: { width: 120, height: 70 },
    });
    expect(commit).not.toBeNull();
    expect(f.kernel.read().query.getNode(alphaId)).toMatchObject({
      position: { x: 80, y: 90 },
      size: { width: 120, height: 70 },
      data: { label: 'updated-label' },
    });

    // 1-step Undo and Redo restore position + size atomically.
    expect(f.history.getSnapshot().canUndo).toBe(true);
    await f.commands.execute(undoCommand, undefined);
    expect(f.kernel.read().query.getNode(alphaId)).toMatchObject({
      position: { x: 100, y: 100 },
      size: { width: 100, height: 60 },
    });
    await f.commands.execute(redoCommand, undefined);
    expect(f.kernel.read().query.getNode(alphaId)).toMatchObject({
      position: { x: 80, y: 90 },
      size: { width: 120, height: 70 },
    });

    // Concurrent position/size change or deletion rejects with STALE_GESTURE.
    await expect(
      f.commands.execute(resizeNodeCommand, {
        nodeId: alphaId,
        basePosition: { x: 100, y: 100 },
        baseSize: { width: 100, height: 60 },
        position: { x: 80, y: 90 },
        size: { width: 150, height: 90 },
      }),
    ).rejects.toMatchObject({
      domain: 'interaction',
      code: 'STALE_GESTURE',
    });

    f.kernel.transact((tx) => tx.nodes.remove(alphaId));
    await expect(
      f.commands.execute(resizeNodeCommand, {
        nodeId: alphaId,
        basePosition: { x: 80, y: 90 },
        baseSize: { width: 120, height: 70 },
        position: { x: 80, y: 90 },
        size: { width: 140, height: 90 },
      }),
    ).rejects.toMatchObject({
      domain: 'interaction',
      code: 'STALE_GESTURE',
    });
  } finally {
    await f.host.dispose();
  }
});

test('interactive resize supports all 4 corner handles, minNodeSize clamping without flipping, and gridSnap', async () => {
  const f = await activateFixture({ minNodeSize: { width: 40, height: 30 } });
  try {
    f.kernel.transact((tx) => {
      tx.nodes.add({
        id: alphaId,
        type: 'task',
        position: { x: 100, y: 100 },
        size: { width: 100, height: 80 },
        data: null,
      });
    });
    f.session.setSelection({ nodeIds: [alphaId], edgeIds: [] });

    // Drag SE corner outward.
    await dragResizeHandle(f, alphaId, 'se', { x: 200, y: 180 }, { x: 240, y: 210 });
    expect(f.kernel.read().query.getNode(alphaId)).toMatchObject({
      position: { x: 100, y: 100 },
      size: { width: 140, height: 110 },
    });

    // Drag NW corner past SE corner -> clamped to minNodeSize (40x30) without flipping past opposite edge (240, 210).
    await dragResizeHandle(f, alphaId, 'nw', { x: 100, y: 100 }, { x: 300, y: 300 });
    expect(f.kernel.read().query.getNode(alphaId)).toMatchObject({
      position: { x: 200, y: 180 },
      size: { width: 40, height: 30 },
    });

    // Drag NE corner up-right.
    await dragResizeHandle(f, alphaId, 'ne', { x: 240, y: 180 }, { x: 280, y: 120 });
    expect(f.kernel.read().query.getNode(alphaId)).toMatchObject({
      position: { x: 200, y: 120 },
      size: { width: 80, height: 90 },
    });

    // Drag SW corner down-left with gridSnap enabled at gesture start (step=20).
    f.gridSnap.set({ enabled: true, step: 20 });
    await dragResizeHandle(f, alphaId, 'sw', { x: 200, y: 210 }, { x: 173, y: 247 });
    // Raw left = 173 -> snaps to 180; raw bottom = 247 -> snaps to 240.
    // Right stays 280 -> width = 100; top stays 120 -> height = 120.
    expect(f.kernel.read().query.getNode(alphaId)).toMatchObject({
      position: { x: 180, y: 120 },
      size: { width: 100, height: 120 },
    });
  } finally {
    await f.host.dispose();
  }
});

test('interactive resize enforces read-only gating, Escape/pointer.cancel/read-only switch cancellation, and stale commit tolerance', async () => {
  const f = await activateFixture();
  try {
    expect(DEFAULT_MIN_NODE_SIZE).toEqual({ width: 24, height: 24 });
    f.kernel.transact((tx) => {
      tx.nodes.add({
        id: alphaId,
        type: 'task',
        position: { x: 100, y: 100 },
        size: { width: 100, height: 80 },
        data: null,
      });
      tx.nodes.add({
        id: betaId,
        type: 'task',
        position: { x: 300, y: 100 },
        size: { width: 60, height: 40 },
        data: null,
      });
      tx.edges.add({ id: linkId, type: 'flow', source: { nodeId: alphaId }, target: { nodeId: betaId }, data: null });
    });
    f.session.setSelection({ nodeIds: [alphaId], edgeIds: [] });

    // Read-only mode blocks resize start.
    f.mode.set('read-only');
    f.renderer.nextHit = { type: 'resize-handle', nodeId: alphaId, handle: 'se', worldPoint: { x: 200, y: 180 } };
    f.renderer.pointer('pointer.down', { x: 200, y: 180 });
    f.renderer.pointer('pointer.move', { x: 250, y: 230 });
    expect(f.renderer.projections.at(-1)).toBeUndefined();
    f.renderer.pointer('pointer.up', { x: 250, y: 230 });
    expect(f.kernel.read().query.getNode(alphaId)?.size).toEqual({ width: 100, height: 80 });

    f.mode.set('edit');

    // Start resize, unrelated commit + same-node data edit do NOT cancel active resize.
    f.renderer.pointer('pointer.down', { x: 200, y: 180 });
    f.renderer.pointer('pointer.move', { x: 250, y: 220 });
    const preview = f.renderer.projections.at(-1) as NodeResizeInteractionProjection | null;
    expect(preview).toMatchObject({
      type: 'node-resize',
      nodeId: alphaId,
      basePosition: { x: 100, y: 100 },
      baseSize: { width: 100, height: 80 },
      position: { x: 100, y: 100 },
      size: { width: 150, height: 120 },
    });

    f.kernel.transact((tx) => {
      tx.nodes.replace(betaId, { ...tx.query.getNode(betaId)!, position: { x: 320, y: 110 } });
      tx.nodes.replace(alphaId, { ...tx.query.getNode(alphaId)!, data: { renamed: true } });
    });
    // Still active — Escape cancels and clears projection.
    f.renderer.key('key.down', { key: 'Escape', code: 'Escape' });
    expect(f.renderer.projections.at(-1)).toBeNull();
    expect(f.kernel.read().query.getNode(alphaId)?.size).toEqual({ width: 100, height: 80 });

    // pointer.cancel clears projection and leaves geometry unchanged.
    f.renderer.pointer('pointer.down', { x: 200, y: 180 });
    f.renderer.pointer('pointer.move', { x: 260, y: 240 });
    expect(f.renderer.projections.at(-1)?.type).toBe('node-resize');
    f.renderer.pointer('pointer.cancel', { x: 260, y: 240 });
    expect(f.renderer.projections.at(-1)).toBeNull();

    // Switching to read-only mid-gesture cancels resize.
    f.renderer.pointer('pointer.down', { x: 200, y: 180 });
    f.renderer.pointer('pointer.move', { x: 260, y: 240 });
    expect(f.renderer.projections.at(-1)?.type).toBe('node-resize');
    f.mode.set('read-only');
    expect(f.renderer.projections.at(-1)).toBeNull();
    f.mode.set('edit');

    // Concurrent position/size mutation on the resizing node cancels active resize as stale.
    f.renderer.pointer('pointer.down', { x: 200, y: 180 });
    f.renderer.pointer('pointer.move', { x: 260, y: 240 });
    expect(f.renderer.projections.at(-1)?.type).toBe('node-resize');
    f.kernel.transact((tx) =>
      tx.nodes.replace(alphaId, { ...tx.query.getNode(alphaId)!, size: { width: 110, height: 80 } }),
    );
    expect(f.renderer.projections.at(-1)).toBeNull();
    expect(f.faults).toHaveLength(0);
  } finally {
    await f.host.dispose();
  }
});

test('interactionPlugin rejects invalid minNodeSize config with INVALID_CONFIG', async () => {
  for (const badMin of [
    null,
    'big',
    { width: 0, height: 24 },
    { width: -1, height: 24 },
    { width: 24, height: Number.NaN },
  ]) {
    const host = createPluginHost({
      diagnostics: { sink: () => undefined, faultReporter: () => undefined },
    });
    try {
      const k = host.install(kernelPlugin);
      const s = host.install(sessionPlugin);
      const c = host.install(commandPlugin);
      const p = host.install(portPlugin);
      const r = host.install(createRendererPlugin(() => createFakeRenderer(() => ({ x: 0, y: 0, zoom: 1 })).canvas));
      const i = host.install(interactionPlugin, { minNodeSize: badMin as never });
      await Promise.all([k.whenActive(), s.whenActive(), c.whenActive(), p.whenActive(), r.whenActive()]);
      await expect(i.whenActive()).rejects.toMatchObject({
        domain: 'interaction',
        code: 'INVALID_CONFIG',
      });
    } finally {
      await host.dispose();
    }
  }
});

async function dragResizeHandle(
  f: Awaited<ReturnType<typeof activateFixture>>,
  targetNodeId: ReturnType<typeof nodeId>,
  handle: ResizeHandle,
  start: Point,
  end: Point,
): Promise<void> {
  f.renderer.nextHit = { type: 'resize-handle', nodeId: targetNodeId, handle, worldPoint: start };
  f.renderer.pointer('pointer.down', start);
  f.renderer.pointer('pointer.move', end);
  f.renderer.pointer('pointer.up', end);
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function activateFixture(config: InteractionConfig = {}) {
  const faults: DiagnosticFault[] = [];
  const host = createPluginHost({
    diagnostics: {
      sink: () => undefined,
      faultReporter: (fault) => {
        faults.push(fault);
      },
    },
  });
  let kernel!: KernelService;
  let session!: SessionService;
  let commands!: CommandService;
  let history!: HistoryService;
  let gridSnap!: GridSnapService;
  let mode!: InteractionModeService;

  const renderer = createFakeRenderer(() => session?.getSnapshot().viewport ?? { x: 0, y: 0, zoom: 1 });

  const consumer = definePlugin({
    requires: {
      kernel: kernelService,
      session: sessionService,
      commands: commandService,
      history: historyService,
      gridSnap: gridSnapService,
      mode: interactionModeService,
    },
    setup(context) {
      kernel = context.services.kernel;
      session = context.services.session;
      commands = context.services.commands;
      history = context.services.history;
      gridSnap = context.services.gridSnap;
      mode = context.services.mode;
    },
  });

  const installations = [
    host.install(kernelPlugin),
    host.install(sessionPlugin),
    host.install(commandPlugin),
    host.install(historyPlugin),
    host.install(portPlugin),
    host.install(createRendererPlugin(() => renderer.canvas)),
    host.install(interactionPlugin, config),
    host.install(consumer),
  ];
  await Promise.all(installations.map((inst) => inst.whenActive()));
  return {
    host,
    faults,
    kernel,
    session,
    commands,
    history,
    gridSnap,
    mode,
    renderer,
  };
}

function createFakeRenderer(getViewport: () => Viewport) {
  const listeners = new Set<RendererInputListener>();
  const projections: Array<InteractionProjection | null> = [];
  let nextHit: HitResult = { type: 'canvas', worldPoint: { x: 0, y: 0 } };

  const toWorld = (point: ScreenPoint): Point => {
    const vp = getViewport();
    return { x: (point.x - vp.x) / vp.zoom, y: (point.y - vp.y) / vp.zoom };
  };

  const emit = (input: RendererInput) => {
    for (const listener of [...listeners]) listener(input);
  };

  const canvas: CanvasRenderer = {
    updateDocument() {},
    updateSession(_session: SessionSnapshot) {},
    updateInteraction(interaction) {
      projections.push(interaction);
    },
    hitTest: () => nextHit,
    getProjectionSnapshot: () => ({
      viewport: getViewport(),
      targetSize: { width: 800, height: 600 },
      visibleWorldRect: { x: 0, y: 0, width: 800, height: 600 },
      documentRevision: 0,
      interactive: false,
    }),
    subscribeProjection: () => () => undefined,
    resolveOverlayGeometry: () => null,
    capturePointer() {},
    releasePointer() {},
    focus() {},
    setCursor() {},
    subscribeInput(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: () => Promise.resolve(),
  };

  return {
    canvas,
    projections,
    get nextHit() {
      return nextHit;
    },
    set nextHit(value: HitResult) {
      nextHit = value;
    },
    pointer(type: 'pointer.down' | 'pointer.move' | 'pointer.up' | 'pointer.cancel', screenPoint: ScreenPoint) {
      emit({
        type,
        pointerId: 1,
        pointerType: 'mouse',
        button: type === 'pointer.move' || type === 'pointer.cancel' ? null : 'primary',
        pressedButtons: type === 'pointer.up' || type === 'pointer.cancel' ? [] : ['primary'],
        screenPoint,
        worldPoint: toWorld(screenPoint),
        modifiers: { alt: false, control: false, meta: false, shift: false },
      });
    },
    key(type: 'key.down' | 'key.up', { key, code }: { key: string; code: string }) {
      emit({
        type,
        key,
        code,
        repeat: false,
        isComposing: false,
        modifiers: { alt: false, control: false, meta: false, shift: false },
      });
    },
  };
}
