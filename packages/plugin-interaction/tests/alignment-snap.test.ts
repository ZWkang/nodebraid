import { expect, test } from 'bun:test';

import type { DiagnosticFault } from '@nodebraid/diagnostics';
import type { AlignmentGuide, InteractionProjection } from '@nodebraid/interaction-api';
import { nodeId, type Point } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { historyPlugin, historyService, type HistoryService } from '@nodebraid/plugin-history';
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
  alignmentSnapService,
  DEFAULT_ALIGNMENT_SNAP_THRESHOLD,
  gridSnapService,
  interactionDiagnosticEvents,
  InteractionError,
  interactionPlugin,
  type AlignmentSnap,
  type AlignmentSnapService,
  type GridSnapService,
  type InteractionConfig,
} from '../src';

const alphaId = nodeId('alpha');
const betaId = nodeId('beta');
const refId = nodeId('ref');
const groupId = nodeId('group');
const childId = nodeId('child');
const grandChildId = nodeId('grand-child');

test('alignmentSnapService validates config/updates, handles subscribers and faults, and enforces disposal', async () => {
  const f = await activateFixture();
  try {
    expect(f.alignmentSnap.getSnapshot()).toEqual({ enabled: false });

    const observed: AlignmentSnap[] = [];
    const unsub = f.alignmentSnap.subscribe(() => {
      observed.push(f.alignmentSnap.getSnapshot());
    });

    // Default threshold when enabled without explicit threshold.
    f.alignmentSnap.set({ enabled: true });
    expect(f.alignmentSnap.getSnapshot()).toEqual({ enabled: true, threshold: DEFAULT_ALIGNMENT_SNAP_THRESHOLD });
    // No-op repeat does not notify again.
    f.alignmentSnap.set({ enabled: true, threshold: DEFAULT_ALIGNMENT_SNAP_THRESHOLD });
    f.alignmentSnap.set({ enabled: true, threshold: 10 });
    f.alignmentSnap.set({ enabled: false });
    expect(observed).toEqual([
      { enabled: true, threshold: DEFAULT_ALIGNMENT_SNAP_THRESHOLD },
      { enabled: true, threshold: 10 },
      { enabled: false },
    ]);

    // Subscriber error is isolated and reported via alignmentSnapFault.
    const listenerError = new Error('alignment listener boom');
    const unsubBad = f.alignmentSnap.subscribe(() => {
      throw listenerError;
    });
    f.alignmentSnap.set({ enabled: true, threshold: 8 });
    expect(f.faults).toHaveLength(1);
    expect(f.faults[0]?.error).toBe(listenerError);
    expect(f.faults[0]?.event.name).toBe(interactionDiagnosticEvents.alignmentSnapFault);
    unsubBad();
    unsub();

    // Invalid subscriber throws TypeError.
    expect(() => f.alignmentSnap.subscribe(null as never)).toThrow(TypeError);

    // Invalid set() values throw InteractionError('INVALID_ALIGNMENT_SNAP').
    for (const bad of [
      null,
      42,
      [],
      { enabled: 'yes' },
      { enabled: false, threshold: 6 },
      { enabled: true, threshold: 0 },
      { enabled: true, threshold: -2 },
      { enabled: true, threshold: Number.NaN },
      { enabled: true, threshold: Number.POSITIVE_INFINITY },
      { enabled: true, extra: 1 },
    ]) {
      expect(() => f.alignmentSnap.set(bad as never)).toThrow(InteractionError);
      try {
        f.alignmentSnap.set(bad as never);
      } catch (error) {
        expect(error).toMatchObject({ domain: 'interaction', code: 'INVALID_ALIGNMENT_SNAP' });
      }
    }

    await f.host.dispose();
    expect(() => f.alignmentSnap.getSnapshot()).toThrow(
      expect.objectContaining({ domain: 'interaction', code: 'ALIGNMENT_SNAP_DISPOSED' }),
    );
    expect(() => f.alignmentSnap.set({ enabled: false })).toThrow(
      expect.objectContaining({ domain: 'interaction', code: 'ALIGNMENT_SNAP_DISPOSED' }),
    );
    expect(() => f.alignmentSnap.subscribe(() => undefined)).toThrow(
      expect.objectContaining({ domain: 'interaction', code: 'ALIGNMENT_SNAP_DISPOSED' }),
    );
  } finally {
    await f.host.dispose();
  }
});

test('single-node drag snaps to reference edges and center axis and maintains screen-pixel threshold across zoom', async () => {
  const f = await activateFixture({ alignmentSnap: { enabled: true, threshold: 6 } });
  try {
    // ref at (200, 300) size (100, 60) -> X anchors: 200, 250, 300; Y anchors: 300, 330, 360.
    // alpha at (0, 0) size (80, 40) -> X anchors: x, x+40, x+80; Y anchors: y, y+20, y+40.

    // 1. Zoom = 1: threshold = 6 world units.
    // Move alpha to raw (196, 100): left edge 196 is 4px from ref left 200 (<= 6) -> snaps X to 200; Y far from ref -> no Y snap.
    f.dragNode(alphaId, { x: 20, y: 20 }, { x: 216, y: 120 });
    expect(f.lastNodeDrag()).toEqual({
      nodes: [{ nodeId: alphaId, position: { x: 200, y: 100 } }],
      guides: [{ orientation: 'vertical', position: 200, start: 100, end: 360 }],
    });

    // Move alpha so its center (x + 40 = 253 -> raw x = 213) is 3px from ref center 250,
    // and its middle (y + 20 = 327 -> raw y = 307) is 3px from ref middle 330.
    f.renderer.pointer('pointer.move', { x: 233, y: 327 });
    expect(f.lastNodeDrag()).toEqual({
      nodes: [{ nodeId: alphaId, position: { x: 210, y: 310 } }],
      guides: [
        { orientation: 'vertical', position: 250, start: 300, end: 360 },
        { orientation: 'horizontal', position: 330, start: 200, end: 300 },
      ],
    });

    // Release commits snapped position and clears guides.
    f.renderer.pointer('pointer.up', { x: 233, y: 327 });
    await nextTask();
    expect(f.renderer.projections.at(-1)).toBeNull();
    expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 210, y: 310 });

    // 2. Zoom = 2: 6px screen threshold = 3 world units.
    // Move alpha from (210, 310) by screen (+8, 0) = world (+4, 0) -> raw X = 214 (center 254, 4 world = 8px > 6px -> NO snap).
    f.session.setViewport({ x: 0, y: 0, zoom: 2 });
    f.dragNode(alphaId, { x: 440, y: 640 }, { x: 448, y: 640 });
    expect(f.lastNodeDrag()).toEqual({
      nodes: [{ nodeId: alphaId, position: { x: 214, y: 310 } }],
      guides: [{ orientation: 'horizontal', position: 330, start: 200, end: 300 }],
    });

    // Move alpha back to screen (+6, 0) = world (+3, 0) -> raw X = 213 (center 253, 3 world = 6px <= 6px -> SNAPS to 210).
    f.renderer.pointer('pointer.move', { x: 446, y: 640 });
    expect(f.lastNodeDrag()).toEqual({
      nodes: [{ nodeId: alphaId, position: { x: 210, y: 310 } }],
      guides: [
        { orientation: 'vertical', position: 250, start: 300, end: 360 },
        { orientation: 'horizontal', position: 330, start: 200, end: 300 },
      ],
    });

    // Escape cancels and clears guides without committing.
    f.renderer.key('key.down', { key: 'Escape', code: 'Escape' });
    expect(f.renderer.projections.at(-1)).toBeNull();

    // 3. Zoom = 0.5: 6px screen threshold = 12 world units.
    // Move alpha from (210, 310) by screen (+50, 0) = world (+100, 0) -> raw X = 310 (left edge 310 is 10 world = 5px <= 6px from ref right 300 -> SNAPS to 300).
    f.session.setViewport({ x: 0, y: 0, zoom: 0.5 });
    f.dragNode(alphaId, { x: 110, y: 160 }, { x: 160, y: 160 });
    expect(f.lastNodeDrag()).toEqual({
      nodes: [{ nodeId: alphaId, position: { x: 300, y: 310 } }],
      guides: [
        { orientation: 'vertical', position: 300, start: 300, end: 360 },
        { orientation: 'horizontal', position: 330, start: 200, end: 380 },
      ],
    });
    // Move 2px further to screen (+52, 0) = world (+104, 0) -> raw X = 314 (14 world = 7px > 6px -> NO vertical snap).
    f.renderer.pointer('pointer.move', { x: 162, y: 160 });
    expect(f.lastNodeDrag()).toEqual({
      nodes: [{ nodeId: alphaId, position: { x: 314, y: 310 } }],
      guides: [{ orientation: 'horizontal', position: 330, start: 200, end: 394 }],
    });
    f.renderer.pointer('pointer.cancel', { x: 162, y: 160 });
    expect(f.renderer.projections.at(-1)).toBeNull();
  } finally {
    await f.host.dispose();
  }
});

test('multi-select drag aligns by union bounding box and arbitrates per axis with gridSnap', async () => {
  const f = await activateFixture({
    alignmentSnap: { enabled: true, threshold: 6 },
    gridSnap: { enabled: true, step: 20 },
  });
  try {
    // Move ref to off-grid X = 137, Y = 500 (size 100x60 -> right = 237).
    f.kernel.transact((tx) => {
      const ref = tx.query.getNode(refId)!;
      tx.nodes.replace(refId, { ...ref, position: { x: 137, y: 500 } });
    });

    // Select alpha (0, 0, 80x40) and beta (100, 20, 60x40).
    // Union bbox at start: X [0, 160], Y [0, 60].
    f.session.setSelection({ nodeIds: [alphaId, betaId], edgeIds: [] });

    // Drag by (+135, +33):
    // - Raw union X: [135, 295]. Union left 135 is 2px from ref left 137 (<= 6) -> X snaps by +2 to 137 (off-grid!).
    // - Raw anchor Y: 33. Far from ref Y [500, 560] -> Y falls back to gridSnap(33, 20) = 40!
    f.dragNode(alphaId, { x: 20, y: 20 }, { x: 155, y: 53 });
    expect(f.lastNodeDrag()).toEqual({
      nodes: [
        { nodeId: alphaId, position: { x: 137, y: 40 } },
        { nodeId: betaId, position: { x: 237, y: 60 } },
      ],
      // Vertical guide at x=137 spans from final union minY (40) to ref maxY (560).
      // Also union right = 297 (not aligned), beta left = 237 is NOT a union edge, so only x=137!
      guides: [{ orientation: 'vertical', position: 137, start: 40, end: 560 }],
    });

    f.renderer.pointer('pointer.up', { x: 155, y: 53 });
    await nextTask();
    expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 137, y: 40 });
    expect(f.kernel.read().query.getNode(betaId)?.position).toEqual({ x: 237, y: 60 });
    expect(f.renderer.projections.at(-1)).toBeNull();
  } finally {
    await f.host.dispose();
  }
});

test('nested parent drag excludes transitive descendants from alignment targets so it never self-snaps', async () => {
  const f = await activateFixture({ alignmentSnap: { enabled: true, threshold: 10 } });
  try {
    // Remove all other nodes so ONLY group -> child -> grandChild exist.
    f.kernel.transact((tx) => {
      tx.nodes.remove(alphaId);
      tx.nodes.remove(betaId);
      tx.nodes.remove(refId);
      tx.nodes.add({
        id: groupId,
        type: 'group',
        position: { x: 100, y: 100 },
        size: { width: 200, height: 160 },
        data: null,
      });
      tx.nodes.add({
        id: childId,
        type: 'group',
        position: { x: 112, y: 115 },
        size: { width: 120, height: 100 },
        parentId: groupId,
        data: null,
      });
      tx.nodes.add({
        id: grandChildId,
        type: 'task',
        position: { x: 118, y: 122 },
        size: { width: 60, height: 40 },
        parentId: childId,
        data: null,
      });
    });

    // Drag group by (+5, +7): within 10px of child/grandChild original positions, but they move with group so zero snap/guides!
    f.dragNode(groupId, { x: 105, y: 105 }, { x: 110, y: 112 });
    expect(f.lastNodeDrag()).toEqual({
      nodes: [
        { nodeId: childId, position: { x: 117, y: 122 } },
        { nodeId: grandChildId, position: { x: 123, y: 129 } },
        { nodeId: groupId, position: { x: 105, y: 107 } },
      ],
      guides: undefined,
    });
  } finally {
    await f.host.dispose();
  }
});

test('stale commit and reset clear alignment guides cleanly', async () => {
  const f = await activateFixture({ alignmentSnap: { enabled: true, threshold: 6 } });
  try {
    f.dragNode(alphaId, { x: 20, y: 20 }, { x: 216, y: 120 });
    expect(f.lastNodeDrag()?.guides).toEqual([{ orientation: 'vertical', position: 200, start: 100, end: 360 }]);

    // Concurrent external move of dragged node invalidates the drag and clears projection/guides.
    f.kernel.transact((tx) => {
      const alpha = tx.query.getNode(alphaId)!;
      tx.nodes.replace(alphaId, { ...alpha, position: { x: 50, y: 50 } });
    });
    expect(f.renderer.projections.at(-1)).toBeNull();
  } finally {
    await f.host.dispose();
  }
});

test('handles extreme-span center without overflow, avoids spurious guides at large coordinates, and respects Shift axis lock', async () => {
  // 1. Extreme-span union (-1e308..1e308) must not overflow center to Infinity or flood bogus guides.
  {
    const f = await activateFixture({ alignmentSnap: { enabled: true, threshold: 6 } });
    try {
      f.kernel.transact((tx) => {
        tx.nodes.replace(alphaId, {
          ...tx.query.getNode(alphaId)!,
          position: { x: -1e308, y: 0 },
          size: { width: 0, height: 10 },
        });
        tx.nodes.replace(betaId, {
          ...tx.query.getNode(betaId)!,
          position: { x: 1e308, y: 0 },
          size: { width: 0, height: 10 },
        });
        tx.nodes.replace(refId, {
          ...tx.query.getNode(refId)!,
          position: { x: 500, y: 500 },
          size: { width: 100, height: 60 },
        });
      });
      f.session.setSelection({ nodeIds: [alphaId, betaId], edgeIds: [] });
      f.dragNode(alphaId, { x: 0, y: 0 }, { x: 10, y: 20 });
      // Neither edge nor center (0) is within 6 of ref (500..600), so zero guides!
      expect(f.lastNodeDrag()?.guides).toBeUndefined();
    } finally {
      await f.host.dispose();
    }
  }

  // 2. Large world coordinates (1e8): a reference node 50 units away must NOT trigger a spurious guide.
  {
    const f = await activateFixture({ alignmentSnap: { enabled: true, threshold: 6 } });
    try {
      const base = 1e8;
      f.kernel.transact((tx) => {
        tx.nodes.replace(alphaId, {
          ...tx.query.getNode(alphaId)!,
          position: { x: base, y: 0 },
          size: { width: 20, height: 20 },
        });
        tx.nodes.replace(betaId, {
          ...tx.query.getNode(betaId)!,
          position: { x: base + 50, y: 100 },
          size: { width: 20, height: 20 },
        });
        tx.nodes.replace(refId, {
          ...tx.query.getNode(refId)!,
          position: { x: base + 200, y: 0 },
          size: { width: 20, height: 20 },
        });
      });
      // Drag alpha horizontally by (+10, 0) -> raw X = base + 10.
      // Y aligns with ref (y=0), X is 40 away from beta (base+50) -> only horizontal guide, NO bogus vertical guide!
      f.dragNode(alphaId, { x: 0, y: 0 }, { x: 10, y: 2 });
      expect(f.lastNodeDrag()).toEqual({
        nodes: [{ nodeId: alphaId, position: { x: base + 10, y: 0 } }],
        guides: [
          { orientation: 'horizontal', position: 0, start: base + 10, end: base + 220 },
          { orientation: 'horizontal', position: 10, start: base + 10, end: base + 220 },
          { orientation: 'horizontal', position: 20, start: base + 10, end: base + 220 },
        ],
      });
    } finally {
      await f.host.dispose();
    }
  }

  // 3. Shift axis lock prevents snapping and guide emission on the locked axis while snapping the unlocked axis.
  {
    const f = await activateFixture({ alignmentSnap: { enabled: true, threshold: 6 } });
    try {
      // ref at (200, 300) size (100, 60). alpha at (0, 297) size (80, 40).
      f.kernel.transact((tx) => {
        tx.nodes.replace(alphaId, {
          ...tx.query.getNode(alphaId)!,
          position: { x: 0, y: 297 },
          size: { width: 80, height: 40 },
        });
      });
      // Horizontal-dominant drag with Shift locks Y at 297 (even though 297 is within 6px of ref top 300),
      // while X moves to 196 and snaps to ref left 200!
      f.renderer.nextHit = { type: 'node', nodeId: alphaId, worldPoint: { x: 10, y: 307 } };
      f.renderer.pointer('pointer.down', { x: 10, y: 307 }, false);
      f.renderer.pointer('pointer.move', { x: 206, y: 310 }, true);
      expect(f.lastNodeDrag()).toEqual({
        nodes: [{ nodeId: alphaId, position: { x: 200, y: 297 } }],
        guides: [{ orientation: 'vertical', position: 200, start: 297, end: 360 }],
      });
    } finally {
      await f.host.dispose();
    }
  }
});

async function activateFixture(config?: InteractionConfig) {
  let kernel: KernelService | undefined;
  let session: SessionService | undefined;
  let commands: CommandService | undefined;
  let history: HistoryService | undefined;
  let gridSnap: GridSnapService | undefined;
  let alignmentSnap: AlignmentSnapService | undefined;

  const faults: DiagnosticFault[] = [];
  const renderer = createFakeRenderer(() => session?.getSnapshot().viewport ?? { x: 0, y: 0, zoom: 1 });
  const host = createPluginHost({
    diagnostics: {
      sink: () => undefined,
      faultReporter: (fault) => faults.push(fault),
    },
  });

  const consumer = definePlugin({
    requires: {
      kernel: kernelService,
      session: sessionService,
      commands: commandService,
      history: historyService,
      gridSnap: gridSnapService,
      alignmentSnap: alignmentSnapService,
    },
    setup(context) {
      kernel = context.services.kernel;
      session = context.services.session;
      commands = context.services.commands;
      history = context.services.history;
      gridSnap = context.services.gridSnap;
      alignmentSnap = context.services.alignmentSnap;
    },
  });

  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => renderer.canvas)),
    host.install(interactionPlugin, config),
    host.install(historyPlugin),
    host.install(consumer),
  ];
  await Promise.all(installations.map((i) => i.whenActive()));
  if (!kernel || !session || !commands || !history || !gridSnap || !alignmentSnap) {
    throw new Error('Expected interaction test services.');
  }

  kernel.transact((tx) => {
    tx.nodes.add({ id: alphaId, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
    tx.nodes.add({
      id: betaId,
      type: 'task',
      position: { x: 100, y: 20 },
      size: { width: 60, height: 40 },
      data: null,
    });
    tx.nodes.add({
      id: refId,
      type: 'task',
      position: { x: 200, y: 300 },
      size: { width: 100, height: 60 },
      data: null,
    });
  });

  return {
    host,
    kernel,
    session,
    commands,
    history,
    gridSnap,
    alignmentSnap,
    faults,
    renderer,
    dragNode(targetNodeId: typeof alphaId, from: ScreenPoint, to: ScreenPoint) {
      renderer.nextHit = { type: 'node', nodeId: targetNodeId, worldPoint: renderer.toWorld(from) };
      renderer.pointer('pointer.down', from);
      renderer.pointer('pointer.move', to);
    },
    lastNodeDrag():
      | { readonly nodes: readonly { nodeId: string; position: Point }[]; readonly guides?: readonly AlignmentGuide[] }
      | undefined {
      const latest = renderer.projections.at(-1);
      if (latest?.type !== 'node-drag') return undefined;
      return {
        nodes: latest.nodes.map((node) => ({ nodeId: node.nodeId, position: node.position })),
        guides: latest.guides,
      };
    },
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
    toWorld,
    pointer(
      type: 'pointer.down' | 'pointer.move' | 'pointer.up' | 'pointer.cancel',
      screenPoint: ScreenPoint,
      shift = false,
    ) {
      emit({
        type,
        pointerId: 1,
        pointerType: 'mouse',
        button: type === 'pointer.move' || type === 'pointer.cancel' ? null : 'primary',
        pressedButtons: type === 'pointer.up' || type === 'pointer.cancel' ? [] : ['primary'],
        screenPoint,
        worldPoint: toWorld(screenPoint),
        modifiers: { alt: false, control: false, meta: false, shift },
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

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
