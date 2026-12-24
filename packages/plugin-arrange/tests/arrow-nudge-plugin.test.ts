import { describe, expect, test } from 'bun:test';

import type { DiagnosticFault } from '@nodebraid/diagnostics';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import { nodeId, type CanvasNode } from '@nodebraid/kernel';
import { commandService, type CommandService } from '@nodebraid/plugin-command';
import {
  historyGroupService,
  historySavepointService,
  historyService,
  redoCommand,
  undoCommand,
  type HistoryGroupService,
  type HistorySavepointService,
  type HistoryService,
} from '@nodebraid/plugin-history';
import {
  gridSnapService,
  interactionModeService,
  type GridSnapService,
  type InteractionModeService,
} from '@nodebraid/plugin-interaction';
import { kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { sessionService, type SessionService } from '@nodebraid/plugin-session';
import { createBasicCanvasPlugin } from '@nodebraid/preset-basic';
import type {
  CanvasRenderer,
  HitResult,
  InputDisposition,
  InputModifiers,
  KeyboardInput,
  RendererDocumentUpdate,
  RendererInput,
  RendererInputDispositionListener,
  RendererInputListener,
  ScreenPoint,
} from '@nodebraid/renderer-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';
import type { SessionSnapshot } from '@nodebraid/session-api';

import { ArrangeError, createArrowNudgePlugin, type ArrowNudgeConfig } from '../src';

const plainModifiers: InputModifiers = Object.freeze({ alt: false, control: false, meta: false, shift: false });
const shiftModifiers: InputModifiers = Object.freeze({ alt: false, control: false, meta: false, shift: true });

class InputRenderer implements CanvasRenderer {
  readonly #subscriptions = new Set<{
    readonly listener: RendererInputListener;
    readonly decideDisposition?: RendererInputDispositionListener;
  }>();

  updateDocument(_update: RendererDocumentUpdate): void {}
  updateSession(_snapshot: SessionSnapshot): void {}
  updateInteraction(_projection: InteractionProjection | null): void {}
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
  subscribeInput(listener: RendererInputListener, decideDisposition?: RendererInputDispositionListener): () => void {
    const subscription = { listener, decideDisposition };
    this.#subscriptions.add(subscription);
    return () => this.#subscriptions.delete(subscription);
  }
  hitTest(point: ScreenPoint): HitResult {
    return { type: 'canvas', worldPoint: point };
  }
  capturePointer(_pointerId: number): void {}
  releasePointer(_pointerId: number): void {}
  focus(): void {}
  dispose(): Promise<void> {
    this.#subscriptions.clear();
    return Promise.resolve();
  }
  emit(input: RendererInput): InputDisposition | undefined {
    let disposition: InputDisposition | undefined;
    for (const subscription of this.#subscriptions) {
      disposition = subscription.decideDisposition?.(input) ?? disposition;
    }
    for (const subscription of this.#subscriptions) {
      disposition = subscription.listener(input) ?? disposition;
    }
    return disposition;
  }
}

function keyInput(
  code: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight',
  options?: { readonly shift?: boolean; readonly repeat?: boolean },
): KeyboardInput {
  return {
    type: 'key.down',
    key: code,
    code,
    repeat: options?.repeat ?? false,
    modifiers: options?.shift ? shiftModifiers : plainModifiers,
  };
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function setupNudgeRuntime(config?: ArrowNudgeConfig, initialNodes?: readonly CanvasNode[]) {
  const faults: DiagnosticFault[] = [];
  const renderer = new InputRenderer();
  const host = createPluginHost({
    diagnostics: { faultReporter: (fault) => faults.push(fault) },
  });
  let services:
    | {
        readonly commands: CommandService;
        readonly history: HistoryService;
        readonly historyGroup: HistoryGroupService;
        readonly historySavepoint: HistorySavepointService;
        readonly kernel: KernelService;
        readonly session: SessionService;
        readonly gridSnap: GridSnapService;
        readonly mode: InteractionModeService;
      }
    | undefined;

  const basic = host.install(
    createBasicCanvasPlugin(() => renderer),
    undefined,
  );
  const nudge = host.install(createArrowNudgePlugin(config));
  const consumer = host.install(
    definePlugin({
      name: 'test.arrow-nudge.consumer',
      requires: {
        commands: commandService,
        history: historyService,
        historyGroup: historyGroupService,
        historySavepoint: historySavepointService,
        kernel: kernelService,
        session: sessionService,
        gridSnap: gridSnapService,
        mode: interactionModeService,
      },
      setup(context) {
        services = context.services;
      },
    }),
  );
  await Promise.all([basic.whenActive(), nudge.whenActive(), consumer.whenActive()]);

  const nodes = initialNodes ?? [
    {
      id: nodeId('parent'),
      type: 'group',
      position: { x: 100, y: 100 },
      size: { width: 200, height: 140 },
      data: null,
    },
    {
      id: nodeId('child'),
      type: 'step',
      position: { x: 130, y: 130 },
      size: { width: 80, height: 40 },
      parentId: nodeId('parent'),
      data: null,
    },
    {
      id: nodeId('grandchild'),
      type: 'step',
      position: { x: 140, y: 140 },
      size: { width: 40, height: 20 },
      parentId: nodeId('child'),
      data: null,
    },
    { id: nodeId('other'), type: 'step', position: { x: 400, y: 200 }, size: { width: 100, height: 60 }, data: null },
  ];
  services!.kernel.transact((transaction) => {
    for (const node of nodes) transaction.nodes.add(node);
  });

  return { host, nudge, renderer, faults, ...services! };
}

describe('createArrowNudgePlugin', () => {
  test('validates ArrowNudgeConfig strictly at factory boundary', () => {
    expect(() => createArrowNudgePlugin(null as unknown as ArrowNudgeConfig)).toThrow(ArrangeError);
    expect(() => createArrowNudgePlugin({ step: 0 })).toThrow(ArrangeError);
    expect(() => createArrowNudgePlugin({ step: -4 })).toThrow(ArrangeError);
    expect(() => createArrowNudgePlugin({ shiftStep: Number.NaN })).toThrow(ArrangeError);
    expect(() => createArrowNudgePlugin({ followGridSnap: 'yes' as unknown as boolean })).toThrow(ArrangeError);
    expect(() => createArrowNudgePlugin({ mergeWindowMs: 0 })).toThrow(ArrangeError);
    expect(() => createArrowNudgePlugin({ mergeWindowMs: Number.POSITIVE_INFINITY })).toThrow(ArrangeError);
    expect(() => createArrowNudgePlugin({ unknownField: 1 } as unknown as ArrowNudgeConfig)).toThrow(ArrangeError);
  });

  test('propagates movement to nested descendants without double-offsetting and supports allowRepeat', async () => {
    const runtime = await setupNudgeRuntime({ step: 10, shiftStep: 25 });
    try {
      // Select both parent and child: child must move ONCE (+10), not twice (+20).
      runtime.session.setSelection({ nodeIds: [nodeId('parent'), nodeId('child')], edgeIds: [] });

      expect(runtime.renderer.emit(keyInput('ArrowRight'))).toEqual({ defaultAction: 'prevent' });
      expect(runtime.renderer.emit(keyInput('ArrowRight', { repeat: true }))).toEqual({ defaultAction: 'prevent' });
      expect(runtime.renderer.emit(keyInput('ArrowDown', { shift: true }))).toEqual({ defaultAction: 'prevent' });
      await waitMs(0);

      expect(runtime.kernel.read().query.getNode(nodeId('parent'))?.position).toEqual({ x: 120, y: 125 });
      expect(runtime.kernel.read().query.getNode(nodeId('child'))?.position).toEqual({ x: 150, y: 155 });
      expect(runtime.kernel.read().query.getNode(nodeId('grandchild'))?.position).toEqual({ x: 160, y: 165 });
      expect(runtime.kernel.read().query.getNode(nodeId('other'))?.position).toEqual({ x: 400, y: 200 });
      expect(runtime.faults).toEqual([]);
    } finally {
      await runtime.host.dispose();
    }
  });

  test('follows live gridSnapService step when followGridSnap is enabled and falls back when disabled', async () => {
    const runtime = await setupNudgeRuntime({ step: 5, shiftStep: 15, followGridSnap: true });
    try {
      runtime.session.setSelection({ nodeIds: [nodeId('other')], edgeIds: [] });

      // Grid snap initially disabled -> uses configured step=5 / shiftStep=15 (ratio 3x).
      runtime.renderer.emit(keyInput('ArrowRight'));
      await waitMs(0);
      expect(runtime.kernel.read().query.getNode(nodeId('other'))?.position).toEqual({ x: 405, y: 200 });

      // Enable gridSnap step=20 -> plain Arrow moves +20, Shift+Arrow moves +60 (20 * 15/5).
      runtime.gridSnap.set({ enabled: true, step: 20 });
      runtime.renderer.emit(keyInput('ArrowRight'));
      runtime.renderer.emit(keyInput('ArrowDown', { shift: true }));
      await waitMs(0);
      expect(runtime.kernel.read().query.getNode(nodeId('other'))?.position).toEqual({ x: 425, y: 260 });

      // Disable gridSnap -> falls back to step=5.
      runtime.gridSnap.set({ enabled: false });
      runtime.renderer.emit(keyInput('ArrowLeft'));
      await waitMs(0);
      expect(runtime.kernel.read().query.getNode(nodeId('other'))?.position).toEqual({ x: 420, y: 260 });
      expect(runtime.faults).toEqual([]);
    } finally {
      await runtime.host.dispose();
    }
  });

  test('collapses consecutive nudges within mergeWindowMs without blocking immediate Undo/Redo or absorbing external commits', async () => {
    const runtime = await setupNudgeRuntime({ step: 8, shiftStep: 16, mergeWindowMs: 120 });
    try {
      const undoBefore = runtime.history.getSnapshot().undoCount;
      runtime.session.setSelection({ nodeIds: [nodeId('other')], edgeIds: [] });

      // Burst of 3 synchronous nudges within mergeWindowMs -> single History Entry.
      runtime.renderer.emit(keyInput('ArrowRight'));
      runtime.renderer.emit(keyInput('ArrowRight', { repeat: true }));
      runtime.renderer.emit(keyInput('ArrowDown', { shift: true }));
      await waitMs(0);
      expect(runtime.kernel.read().query.getNode(nodeId('other'))?.position).toEqual({ x: 416, y: 216 });
      expect(runtime.history.getSnapshot().undoCount).toBe(undoBefore + 1);

      // Immediate Undo/Redo INSIDE mergeWindowMs (zero sleep!) succeeds without HISTORY_GROUP_ACTIVE.
      await runtime.commands.execute(undoCommand, undefined);
      expect(runtime.kernel.read().query.getNode(nodeId('other'))?.position).toEqual({ x: 400, y: 200 });
      expect(runtime.history.getSnapshot().undoCount).toBe(undoBefore);
      await runtime.commands.execute(redoCommand, undefined);
      expect(runtime.kernel.read().query.getNode(nodeId('other'))?.position).toEqual({ x: 416, y: 216 });
      expect(runtime.history.getSnapshot().undoCount).toBe(undoBefore + 1);

      // An unrelated external commit INSIDE mergeWindowMs (with selection unchanged!) is NOT absorbed into the nudge entry.
      runtime.renderer.emit(keyInput('ArrowRight'));
      await waitMs(0);
      expect(runtime.kernel.read().query.getNode(nodeId('other'))?.position).toEqual({ x: 424, y: 216 });
      expect(runtime.history.getSnapshot().undoCount).toBe(undoBefore + 2);

      runtime.kernel.transact((tx) => {
        const node = tx.query.getNode(nodeId('other'))!;
        tx.nodes.replace(nodeId('other'), { ...node, data: 'external-edit' });
      });
      expect(runtime.history.getSnapshot().undoCount).toBe(undoBefore + 3);

      // A nudge right after the external commit starts a fresh entry rather than folding into the external commit.
      runtime.renderer.emit(keyInput('ArrowRight'));
      await waitMs(0);
      expect(runtime.kernel.read().query.getNode(nodeId('other'))?.position).toEqual({ x: 432, y: 216 });
      expect(runtime.history.getSnapshot().undoCount).toBe(undoBefore + 4);

      // Undo step 1 reverts ONLY the post-external nudge.
      await runtime.commands.execute(undoCommand, undefined);
      expect(runtime.kernel.read().query.getNode(nodeId('other'))).toMatchObject({
        position: { x: 424, y: 216 },
        data: 'external-edit',
      });
      // Undo step 2 reverts ONLY the external edit (nudge before it stays intact!).
      await runtime.commands.execute(undoCommand, undefined);
      expect(runtime.kernel.read().query.getNode(nodeId('other'))).toMatchObject({
        position: { x: 424, y: 216 },
        data: null,
      });
      // Undo step 3 reverts the pre-external nudge.
      await runtime.commands.execute(undoCommand, undefined);
      expect(runtime.kernel.read().query.getNode(nodeId('other'))?.position).toEqual({ x: 416, y: 216 });

      // Savepoint (markSaved) and explicit seal() inside mergeWindowMs prevent folding into the sealed/saved entry.
      runtime.renderer.emit(keyInput('ArrowDown'));
      await waitMs(0);
      runtime.historySavepoint.markSaved();
      expect(runtime.history.getSnapshot().isDirty).toBe(false);
      runtime.renderer.emit(keyInput('ArrowDown'));
      await waitMs(0);
      expect(runtime.history.getSnapshot().isDirty).toBe(true);
      await runtime.commands.execute(undoCommand, undefined);
      expect(runtime.history.getSnapshot().isDirty).toBe(false);
      expect(runtime.kernel.read().query.getNode(nodeId('other'))?.position).toEqual({ x: 416, y: 224 });

      runtime.renderer.emit(keyInput('ArrowLeft'));
      await waitMs(0);
      const countAfterLeft = runtime.history.getSnapshot().undoCount;
      runtime.historyGroup.seal();
      runtime.renderer.emit(keyInput('ArrowLeft'));
      await waitMs(0);
      expect(runtime.history.getSnapshot().undoCount).toBe(countAfterLeft + 1);

      // Net-zero cancellation within mergeWindowMs pops the nudge entry cleanly.
      const countBeforeZero = runtime.history.getSnapshot().undoCount;
      runtime.renderer.emit(keyInput('ArrowRight'));
      runtime.renderer.emit(keyInput('ArrowLeft'));
      await waitMs(0);
      expect(runtime.history.getSnapshot().undoCount).toBe(countBeforeZero);

      // Selection change splits the merge window into distinct entries.
      runtime.renderer.emit(keyInput('ArrowRight'));
      await waitMs(0);
      const countBeforeSelChange = runtime.history.getSnapshot().undoCount;
      runtime.session.setSelection({ nodeIds: [nodeId('parent')], edgeIds: [] });
      runtime.session.setSelection({ nodeIds: [nodeId('other')], edgeIds: [] });
      runtime.renderer.emit(keyInput('ArrowRight'));
      await waitMs(0);
      expect(runtime.history.getSnapshot().undoCount).toBe(countBeforeSelChange + 1);

      // Switching to read-only blocks nudges and resets merge window; Undo still works immediately.
      const posBeforeReadOnly = runtime.kernel.read().query.getNode(nodeId('other'))!.position;
      runtime.mode.set('read-only');
      runtime.renderer.emit(keyInput('ArrowUp'));
      await waitMs(0);
      expect(runtime.kernel.read().query.getNode(nodeId('other'))?.position).toEqual(posBeforeReadOnly);
      await runtime.commands.execute(undoCommand, undefined);

      // Expiry past mergeWindowMs starts a fresh entry.
      runtime.mode.set('edit');
      runtime.renderer.emit(keyInput('ArrowUp'));
      await waitMs(0);
      const countBeforeExpiry = runtime.history.getSnapshot().undoCount;
      await waitMs(150);
      runtime.renderer.emit(keyInput('ArrowUp'));
      await waitMs(0);
      expect(runtime.history.getSnapshot().undoCount).toBe(countBeforeExpiry + 1);

      // Disposal during an active merge window leaves History clean for immediate Undo.
      await runtime.nudge.dispose();
      await runtime.commands.execute(undoCommand, undefined);
      expect(runtime.faults).toEqual([]);
    } finally {
      await runtime.host.dispose();
    }
  });

  test('does not resurrect a synchronously reset merge window or adopt observer follow-up commits', async () => {
    const runtime = await setupNudgeRuntime({ step: 8, shiftStep: 16, mergeWindowMs: 250 });
    try {
      runtime.session.setSelection({ nodeIds: [nodeId('other')], edgeIds: [] });

      // 1. Synchronous read-only toggle right after emit (before microtask resumes) must NOT be resurrected.
      const beforeModeToggle = runtime.history.getSnapshot().undoCount;
      runtime.renderer.emit(keyInput('ArrowRight'));
      runtime.mode.set('read-only');
      await waitMs(0);
      runtime.mode.set('edit');
      runtime.renderer.emit(keyInput('ArrowRight'));
      await waitMs(0);
      expect(runtime.history.getSnapshot().undoCount).toBe(beforeModeToggle + 2);

      // 2. Synchronous selection switch right after emit (before microtask resumes) must NOT be resurrected.
      runtime.session.setSelection({ nodeIds: [], edgeIds: [] });
      runtime.session.setSelection({ nodeIds: [nodeId('other')], edgeIds: [] });
      const beforeSelectionToggle = runtime.history.getSnapshot().undoCount;
      runtime.renderer.emit(keyInput('ArrowRight'));
      runtime.session.setSelection({ nodeIds: [nodeId('parent')], edgeIds: [] });
      await waitMs(0);
      runtime.session.setSelection({ nodeIds: [nodeId('other')], edgeIds: [] });
      runtime.renderer.emit(keyInput('ArrowRight'));
      await waitMs(0);
      expect(runtime.history.getSnapshot().undoCount).toBe(beforeSelectionToggle + 2);

      // 3. Synchronous selection change inside observeCommits during a fresh nudge invalidates merge state.
      runtime.session.setSelection({ nodeIds: [], edgeIds: [] });
      runtime.session.setSelection({ nodeIds: [nodeId('other')], edgeIds: [] });
      let selectionObserverRan = false;
      const stopSelectionObserver = runtime.kernel.observeCommits((commit) => {
        if (selectionObserverRan || commit.changeSet.origin !== 'interaction') return;
        selectionObserverRan = true;
        runtime.session.setSelection({ nodeIds: [nodeId('parent')], edgeIds: [] });
      });
      try {
        const beforeSyncSelectionReset = runtime.history.getSnapshot().undoCount;
        runtime.renderer.emit(keyInput('ArrowRight'));
        await waitMs(0);
        runtime.session.setSelection({ nodeIds: [nodeId('other')], edgeIds: [] });
        runtime.renderer.emit(keyInput('ArrowRight'));
        await waitMs(0);
        expect(runtime.history.getSnapshot().undoCount).toBe(beforeSyncSelectionReset + 2);
      } finally {
        stopSelectionObserver();
      }

      // 4. Synchronous observer follow-up commit during a fresh nudge must NOT be adopted as lastNudgeRevision.
      runtime.session.setSelection({ nodeIds: [], edgeIds: [] });
      runtime.session.setSelection({ nodeIds: [nodeId('other')], edgeIds: [] });
      let followUpRan = false;
      const stopObserving = runtime.kernel.observeCommits((commit) => {
        if (followUpRan || commit.changeSet.origin !== 'interaction') return;
        followUpRan = true;
        runtime.kernel.transact((tx) => {
          const target = tx.query.getNode(nodeId('parent'))!;
          tx.nodes.replace(nodeId('parent'), { ...target, data: 'observer-side-effect' });
        });
      });
      try {
        const beforeObserverNudge = runtime.history.getSnapshot().undoCount;
        runtime.renderer.emit(keyInput('ArrowDown'));
        await waitMs(0);
        // Nudge commit + observer follow-up commit = 2 separate entries.
        expect(runtime.history.getSnapshot().undoCount).toBe(beforeObserverNudge + 2);

        // Next nudge within mergeWindowMs must create a 3rd entry rather than folding into the observer commit.
        runtime.renderer.emit(keyInput('ArrowDown'));
        await waitMs(0);
        expect(runtime.history.getSnapshot().undoCount).toBe(beforeObserverNudge + 3);

        // Undoing once reverts ONLY the second nudge; observer side-effect remains intact.
        await runtime.commands.execute(undoCommand, undefined);
        expect(runtime.kernel.read().query.getNode(nodeId('parent'))?.data).toBe('observer-side-effect');
      } finally {
        stopObserving();
      }
      expect(runtime.faults).toEqual([]);
    } finally {
      await runtime.host.dispose();
    }
  });
});
