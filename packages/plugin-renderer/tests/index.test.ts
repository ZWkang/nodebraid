import { describe, expect, test } from 'bun:test';

import type { DiagnosticFault } from '@nodebraid/diagnostics';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import { edgeId, nodeId, type CanvasView } from '@nodebraid/kernel';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPortContributionPlugin, portPlugin, portService, type PortService } from '@nodebraid/plugin-port';
import {
  RendererError,
  type CanvasRenderer,
  type DecorationSnapshot,
  type HitResult,
  type OverlayAnchorTarget,
  type OverlayGeometry,
  type RendererCursor,
  type RendererDocumentUpdate,
  type RendererInput,
  type RendererInputDispositionListener,
  type RendererInputListener,
  type RendererProjectionSnapshot,
  type ScreenPoint,
} from '@nodebraid/renderer-api';
import { sessionPlugin, sessionService, type SessionService, type SessionSnapshot } from '@nodebraid/plugin-session';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  createRendererPlugin,
  rendererDiagnosticEvents,
  rendererService,
  RendererPluginError,
  type RendererService,
} from '../src';

describe('@nodebraid/plugin-renderer', () => {
  test('publishes the stable Renderer diagnostic event catalog', () => {
    expect(rendererDiagnosticEvents).toEqual({
      decorationListenerFault: 'nodebraid.plugin.renderer.decoration-listener.fault',
      inputListenerFault: 'nodebraid.plugin.renderer.input-listener.fault',
      projectionListenerFault: 'nodebraid.plugin.renderer.projection-listener.fault',
      syncFault: 'nodebraid.plugin.renderer.sync.fault',
    });
  });

  test('creates one Renderer and publishes only the narrow Runtime Service', async () => {
    const recording = new RecordingRenderer();
    const plugin = createRendererPlugin<{ target: string }>((config) => {
      expect(config).toEqual({ target: 'surface' });
      return recording;
    });
    const runtime = await activateRenderer(plugin, { target: 'surface' });

    expect(recording.deliveries).toEqual(['document:reset:0', 'session:0:0:1']);
    expect(Object.keys(runtime.renderer).sort()).toEqual([
      'bindInteractionProjection',
      'capturePointer',
      'focus',
      'getDecorationSnapshot',
      'getProjectionSnapshot',
      'hitTest',
      'registerDecorationLayer',
      'releasePointer',
      'resolveOverlayGeometry',
      'setCursor',
      'subscribeDecorations',
      'subscribeInput',
      'subscribeProjection',
    ]);

    await runtime.host.dispose();
    expect(recording.disposeCalls).toBe(1);
    expect(() => runtime.renderer.focus()).toThrow(RendererPluginError);
    expect(() => runtime.renderer.setCursor('pointer')).toThrow(
      expect.objectContaining({ domain: 'plugin.renderer', code: 'SERVICE_DISPOSED' }),
    );
    expect(() => runtime.renderer.getProjectionSnapshot()).toThrow(
      expect.objectContaining({ domain: 'plugin.renderer', code: 'SERVICE_DISPOSED' }),
    );
    expect(() => runtime.renderer.subscribeProjection(() => undefined)).toThrow(
      expect.objectContaining({ domain: 'plugin.renderer', code: 'SERVICE_DISPOSED' }),
    );
    expect(() => runtime.renderer.resolveOverlayGeometry({ type: 'node', nodeId: nodeId('n') })).toThrow(
      expect.objectContaining({ domain: 'plugin.renderer', code: 'SERVICE_DISPOSED' }),
    );
  });

  test('keeps every delivered Session resolvable while Document entities are removed', async () => {
    const recording = new RecordingRenderer();
    const plugin = createRendererPlugin(() => recording);
    const runtime = await activateRenderer(plugin);
    const selectedId = nodeId('selected');
    runtime.kernel.transact((transaction) => {
      transaction.nodes.add({ id: selectedId, type: 'task', position: { x: 0, y: 0 }, data: null });
    });
    runtime.session.setSelection({ nodeIds: [selectedId], edgeIds: [] });
    recording.deliveries.length = 0;

    runtime.kernel.transact((transaction) => {
      transaction.nodes.remove(selectedId);
    });

    expect(recording.deliveries).toEqual(['session:0:0:1', 'document:commit:2']);
    expect(recording.sessionIsResolvable).toBeTrue();

    await runtime.host.dispose();
  });

  test('waits for reentrant Session reconciliation before delivering a deleting Commit', async () => {
    const recording = new RecordingRenderer();
    const plugin = createRendererPlugin(() => recording);
    const runtime = await activateRenderer(plugin);
    const selectedId = nodeId('reentrant-selected');
    runtime.kernel.transact((transaction) => {
      transaction.nodes.add({ id: selectedId, type: 'task', position: { x: 0, y: 0 }, data: null });
    });
    runtime.session.setSelection({ nodeIds: [selectedId], edgeIds: [] });
    recording.deliveries.length = 0;
    runtime.session.subscribe(() => {
      const snapshot = runtime.session.getSnapshot();
      if (snapshot.viewport.x !== 1 || snapshot.selection.nodeIds.length === 0) return;
      runtime.kernel.transact((transaction) => {
        transaction.nodes.remove(selectedId);
      });
    });

    runtime.session.setViewport({ x: 1, y: 0, zoom: 1 });

    expect(recording.deliveries).toEqual(['session:1:1:1', 'session:0:1:1', 'document:commit:2']);
    expect(recording.sessionIsResolvable).toBeTrue();

    await runtime.host.dispose();
  });

  test('delegates input, hit testing, capture and focus without exposing update methods', async () => {
    const recording = new RecordingRenderer();
    recording.hit = { type: 'canvas', worldPoint: { x: 5, y: 10 } };
    const plugin = createRendererPlugin(() => recording);
    const runtime = await activateRenderer(plugin);
    const inputs: string[] = [];
    const stop = runtime.renderer.subscribeInput(
      (input) => {
        inputs.push(input.type);
      },
      () => ({ defaultAction: 'prevent' }),
    );

    expect(recording.emit(createPointerInput('pointer.down'))).toEqual({ defaultAction: 'prevent' });
    runtime.renderer.capturePointer(7);
    runtime.renderer.releasePointer(7);
    runtime.renderer.focus();

    expect(inputs).toEqual(['pointer.down']);
    expect(runtime.renderer.hitTest({ x: 10, y: 20 })).toEqual(recording.hit);
    expect(recording.controls).toEqual(['capture:7', 'release:7', 'focus']);
    stop();
    recording.emit(createPointerInput('pointer.move'));
    expect(inputs).toEqual(['pointer.down']);

    await runtime.host.dispose();
  });

  test('validates RendererCursor and delegates setCursor when supported by Provider', async () => {
    const withCursor = new CursorRecordingRenderer();
    const runtimeWithCursor = await activateRenderer(createRendererPlugin(() => withCursor));
    const supported: readonly RendererCursor[] = [
      'default',
      'pointer',
      'grab',
      'grabbing',
      'crosshair',
      'move',
      'not-allowed',
    ];
    for (const cursor of supported) {
      runtimeWithCursor.renderer.setCursor(cursor);
    }
    expect(withCursor.cursors).toEqual([...supported]);

    for (const invalid of ['wait', '', 'toString', '__proto__', null, undefined, 42]) {
      expect(() => runtimeWithCursor.renderer.setCursor(invalid as RendererCursor)).toThrow(
        expect.objectContaining({ domain: 'renderer', code: 'INVALID_CURSOR' }),
      );
    }
    expect(withCursor.cursors).toEqual([...supported]);
    await runtimeWithCursor.host.dispose();

    const withoutCursor = new RecordingRenderer();
    const runtimeWithoutCursor = await activateRenderer(createRendererPlugin(() => withoutCursor));
    for (const cursor of supported) {
      expect(() => runtimeWithoutCursor.renderer.setCursor(cursor)).not.toThrow();
    }
    expect(() => runtimeWithoutCursor.renderer.setCursor('wait' as RendererCursor)).toThrow(
      expect.objectContaining({ domain: 'renderer', code: 'INVALID_CURSOR' }),
    );
    await runtimeWithoutCursor.host.dispose();
  });

  test('binds one exclusive Interaction Projection writer for the Renderer Activation', async () => {
    const recording = new RecordingRenderer();
    const runtime = await activateRenderer(createRendererPlugin(() => recording));
    const projection: InteractionProjection = {
      type: 'node-drag',
      nodes: [
        {
          nodeId: nodeId('binding-node'),
          basePosition: { x: 0, y: 0 },
          position: { x: 20, y: 30 },
        },
      ],
    };

    const binding = runtime.renderer.bindInteractionProjection();
    binding.update(projection);
    expect(recording.interactions).toEqual([projection]);
    expect(() => runtime.renderer.bindInteractionProjection()).toThrow(
      expect.objectContaining({ code: 'INTERACTION_ALREADY_BOUND' }),
    );

    binding.dispose();
    expect(recording.interactions).toEqual([projection, null]);
    expect(() => binding.update(projection)).toThrow(expect.objectContaining({ code: 'INTERACTION_BINDING_DISPOSED' }));
    const replacement = runtime.renderer.bindInteractionProjection();
    replacement.dispose();

    await runtime.host.dispose();
  });

  test('isolates Input listener faults through Host diagnostics', async () => {
    const faults: DiagnosticFault[] = [];
    const recording = new RecordingRenderer();
    const plugin = createRendererPlugin(() => recording);
    const runtime = await activateRenderer(plugin, undefined, faults);
    const seen: string[] = [];
    runtime.renderer.subscribeInput(() => {
      throw new Error('listener failed');
    });
    runtime.renderer.subscribeInput((input) => {
      seen.push(input.type);
    });

    recording.emit(createPointerInput('pointer.down'));

    expect(seen).toEqual(['pointer.down']);
    expect(faults).toHaveLength(1);
    expect(faults[0]?.event.name).toBe(rendererDiagnosticEvents.inputListenerFault);
    expect(faults[0]?.error).toEqual(new Error('listener failed'));

    await runtime.host.dispose();
  });

  test('delegates projection snapshots, overlay geometry, and projection subscriptions with fault isolation and cleanup', async () => {
    const faults: DiagnosticFault[] = [];
    const recording = new RecordingRenderer();
    const expectedOverlay: OverlayGeometry = Object.freeze({
      worldRect: Object.freeze({ x: 10, y: 20, width: 100, height: 50 }),
      screenRect: Object.freeze({ x: 30, y: 40, width: 200, height: 100 }),
      worldPoint: Object.freeze({ x: 60, y: 45 }),
      screenPoint: Object.freeze({ x: 130, y: 90 }),
      visible: true,
    });
    recording.overlay = expectedOverlay;
    const runtime = await activateRenderer(
      createRendererPlugin(() => recording),
      undefined,
      faults,
    );

    const firstSnapshot = runtime.renderer.getProjectionSnapshot();
    expect(runtime.renderer.getProjectionSnapshot()).toBe(firstSnapshot);
    expect(runtime.renderer.resolveOverlayGeometry({ type: 'node', nodeId: nodeId('n1') })).toBe(expectedOverlay);
    expect(() => runtime.renderer.subscribeProjection('bad' as never)).toThrow(
      expect.objectContaining({ domain: 'renderer', code: 'INVALID_PROJECTION_SUBSCRIBER' }),
    );

    let notifications = 0;
    const stopThrowing = runtime.renderer.subscribeProjection(() => {
      throw new Error('projection listener failed');
    });
    const stopCounting = runtime.renderer.subscribeProjection(() => {
      notifications += 1;
    });

    recording.emitProjection();
    expect(notifications).toBe(1);
    expect(faults).toHaveLength(1);
    expect(faults[0]?.event.name).toBe(rendererDiagnosticEvents.projectionListenerFault);
    expect(faults[0]?.error).toEqual(new Error('projection listener failed'));

    stopThrowing();
    recording.emitProjection();
    expect(notifications).toBe(2);
    expect(faults).toHaveLength(1);

    // Remaining subscription must be automatically unsubscribed on Activation dispose.
    expect(recording.projectionListeners).toHaveLength(1);
    await runtime.host.dispose();
    expect(recording.projectionListeners).toHaveLength(0);
    expect(recording.projectionUnsubscribes).toBe(2);
    stopCounting();
    recording.emitProjection();
    expect(notifications).toBe(2);
  });

  test('reports an out-of-sync Renderer and re-establishes its current baseline', async () => {
    const faults: DiagnosticFault[] = [];
    const recording = new RecordingRenderer();
    recording.rejectNextCommitAsOutOfSync = true;
    const plugin = createRendererPlugin(() => recording);
    const runtime = await activateRenderer(plugin, undefined, faults);

    runtime.kernel.transact((transaction) => {
      transaction.nodes.add({ id: nodeId('node'), type: 'task', position: { x: 0, y: 0 }, data: null });
    });

    expect(recording.deliveries).toEqual(['document:reset:0', 'session:0:0:1', 'document:reset:1', 'session:0:0:1']);
    expect(faults).toHaveLength(1);
    expect(faults[0]?.event.name).toBe(rendererDiagnosticEvents.syncFault);
    expect(faults[0]?.error).toBeInstanceOf(RendererError);

    await runtime.host.dispose();
  });

  test('attempts one full recovery after an arbitrary internal synchronization fault', async () => {
    const faults: DiagnosticFault[] = [];
    const recording = new RecordingRenderer();
    const syncError = new Error('injected commit synchronization failure');
    recording.rejectNextCommitWith = syncError;
    const runtime = await activateRenderer(
      createRendererPlugin(() => recording),
      undefined,
      faults,
    );

    runtime.kernel.transact((transaction) => {
      transaction.nodes.add({ id: nodeId('recovered-node'), type: 'task', position: { x: 0, y: 0 }, data: null });
    });

    expect(recording.deliveries).toEqual(['document:reset:0', 'session:0:0:1', 'document:reset:1', 'session:0:0:1']);
    expect(faults.map((fault) => fault.error)).toEqual([syncError]);
    runtime.renderer.focus();
    expect(recording.controls).toEqual(['focus']);

    await runtime.host.dispose();
  });

  test('enters terminal Sync Failure when the single full recovery also fails', async () => {
    const faults: DiagnosticFault[] = [];
    const recording = new RecordingRenderer();
    const runtime = await activateRenderer(
      createRendererPlugin(() => recording),
      undefined,
      faults,
    );
    const inputs: string[] = [];
    let projectionNotifications = 0;
    runtime.renderer.subscribeInput((input) => {
      inputs.push(input.type);
    });
    runtime.renderer.subscribeProjection(() => {
      projectionNotifications += 1;
    });
    const binding = runtime.renderer.bindInteractionProjection();
    const syncError = new Error('injected synchronization failure');
    const recoveryError = new Error('injected recovery failure');
    recording.rejectNextCommitWith = syncError;
    recording.rejectNextResetWith = recoveryError;

    runtime.kernel.transact((transaction) => {
      transaction.nodes.add({ id: nodeId('failed-node'), type: 'task', position: { x: 0, y: 0 }, data: null });
    });

    expect(faults).toHaveLength(2);
    expect(faults[0]?.error).toBe(syncError);
    const terminalError = faults[1]?.error;
    expect(terminalError).toMatchObject({ domain: 'plugin.renderer', code: 'SYNC_FAILED' });
    expect(terminalError).toHaveProperty('cause', expect.objectContaining({ errors: [syncError, recoveryError] }));
    recording.emit(createPointerInput('pointer.move'));
    recording.emitProjection();
    expect(inputs).toEqual([]);
    expect(projectionNotifications).toBe(0);
    expect(() => runtime.renderer.getProjectionSnapshot()).toThrow(terminalError);
    expect(() => runtime.renderer.subscribeProjection(() => undefined)).toThrow(terminalError);
    expect(() => runtime.renderer.resolveOverlayGeometry({ type: 'node', nodeId: nodeId('failed-node') })).toThrow(
      terminalError,
    );
    expect(() => runtime.renderer.hitTest({ x: 10, y: 20 })).toThrow(terminalError);
    expect(() => runtime.renderer.focus()).toThrow(terminalError);
    expect(() => runtime.renderer.setCursor('grab')).toThrow(terminalError);
    expect(() => runtime.renderer.capturePointer(7)).toThrow(terminalError);
    expect(() => runtime.renderer.releasePointer(7)).toThrow(terminalError);
    expect(() => binding.update(null)).toThrow(terminalError);
    const interactionsBeforeDispose = recording.interactions.length;
    recording.rejectNextInteractionWith = new Error('should not clear interaction after SYNC_FAILED');
    expect(() => binding.dispose()).not.toThrow();
    expect(recording.interactions).toHaveLength(interactionsBeforeDispose);
    recording.rejectNextInteractionWith = undefined;

    await runtime.host.dispose();
  });

  test('does not report queued Commits already subsumed by an out-of-sync reset', async () => {
    const faults: DiagnosticFault[] = [];
    const recording = new RecordingRenderer();
    const rendererPlugin = createRendererPlugin(() => recording);
    let kernel: KernelService | undefined;
    let session: SessionService | undefined;
    let renderer: RendererService | undefined;
    const secondId = nodeId('second-after-gap');
    const earlierObserver = definePlugin({
      requires: { kernel: kernelService },
      setup(context) {
        kernel = context.services.kernel;
        context.own(
          context.services.kernel.observeCommits((commit) => {
            if (commit.changeSet.revision !== 1) return;
            context.services.kernel.transact((transaction) => {
              transaction.nodes.add({ id: secondId, type: 'task', position: { x: 20, y: 0 }, data: null });
            });
          }),
        );
      },
    });
    const consumer = definePlugin({
      requires: { session: sessionService, renderer: rendererService },
      setup(context) {
        session = context.services.session;
        renderer = context.services.renderer;
      },
    });
    const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
    const kernelInstallation = host.install(kernelPlugin);
    host.install(portPlugin);
    const sessionInstallation = host.install(sessionPlugin);
    const observerInstallation = host.install(earlierObserver);
    await Promise.all([
      kernelInstallation.whenActive(),
      sessionInstallation.whenActive(),
      observerInstallation.whenActive(),
    ]);
    const rendererInstallation = host.install(rendererPlugin);
    const consumerInstallation = host.install(consumer);
    await Promise.all([rendererInstallation.whenActive(), consumerInstallation.whenActive()]);
    if (!kernel || !session || !renderer) throw new Error('Expected Renderer Runtime Services to activate.');
    recording.rejectNextCommitAsOutOfSync = true;

    kernel.transact((transaction) => {
      transaction.nodes.add({ id: nodeId('first-before-gap'), type: 'task', position: { x: 0, y: 0 }, data: null });
    });

    expect(kernel.read().snapshot.revision).toBe(2);
    expect(recording.deliveries).toEqual(['document:reset:0', 'session:0:0:1', 'document:reset:2', 'session:0:0:1']);
    expect(faults).toHaveLength(1);
    expect(faults[0]?.event.name).toBe(rendererDiagnosticEvents.syncFault);

    await host.dispose();
  });

  test('does not deadlock when a session subscriber commits twice after deleting a selected node', async () => {
    const faults: DiagnosticFault[] = [];
    const recording = new RecordingRenderer();
    const runtime = await activateRenderer(
      createRendererPlugin(() => recording),
      undefined,
      faults,
    );
    const a = nodeId('a');
    const b = nodeId('b');
    const d = nodeId('d');

    try {
      runtime.kernel.transact((transaction) => {
        transaction.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: null });
        transaction.nodes.add({ id: b, type: 'task', position: { x: 40, y: 0 }, data: null });
      });
      runtime.session.setSelection({ nodeIds: [a], edgeIds: [] });
      recording.deliveries.length = 0;

      let triggered = false;
      runtime.session.subscribe(() => {
        if (triggered) return;
        triggered = true;
        runtime.kernel.transact((transaction) => {
          transaction.nodes.remove(a);
        });
        runtime.kernel.transact((transaction) => {
          transaction.nodes.remove(b);
        });
      });

      runtime.session.setViewport({ x: 1, y: 0, zoom: 1 });
      runtime.kernel.transact((transaction) => {
        transaction.nodes.add({ id: d, type: 'task', position: { x: 80, y: 0 }, data: null });
      });
      runtime.session.setViewport({ x: 99, y: 0, zoom: 1 });

      expect(faults).toEqual([]);
      expect(recording.sessionIsResolvable).toBeTrue();
      expect(recording.deliveries).toContain('document:commit:2');
      expect(recording.deliveries).toContain('document:commit:3');
      expect(recording.deliveries).toContain('document:commit:4');
      expect(recording.deliveries.at(-1)).toBe('session:0:99:1');
    } finally {
      await runtime.host.dispose();
    }
  });

  test('drops subsumed commits after a reset even when new selection does not exist in older revisions', async () => {
    const faults: DiagnosticFault[] = [];
    const recording = new RecordingRenderer();
    let kernel: KernelService | undefined;
    let session: SessionService | undefined;
    let renderer: RendererService | undefined;
    const n1 = nodeId('n1');
    const n2 = nodeId('n2');
    const n3 = nodeId('n3');

    const earlierObserver = definePlugin({
      requires: { kernel: kernelService, ports: portService, session: sessionService },
      setup(context) {
        kernel = context.services.kernel;
        session = context.services.session;
        let triggered = false;
        context.own(
          context.services.kernel.observeCommits((commit) => {
            if (triggered || commit.changeSet.revision !== 1) return;
            triggered = true;
            context.services.kernel.transact((transaction) => {
              transaction.nodes.add({ id: n2, type: 'task', position: { x: 20, y: 0 }, data: null });
            });
            context.services.ports.register({ id: 'jump-reset', definePorts: () => [] });
            context.services.session.setSelection({ nodeIds: [n2], edgeIds: [] });
          }),
        );
      },
    });
    const consumer = definePlugin({
      requires: { renderer: rendererService },
      setup(context) {
        renderer = context.services.renderer;
      },
    });
    const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
    const kInst = host.install(kernelPlugin);
    const pInst = host.install(portPlugin);
    const sInst = host.install(sessionPlugin);
    const eInst = host.install(earlierObserver);
    await Promise.all([kInst.whenActive(), pInst.whenActive(), sInst.whenActive(), eInst.whenActive()]);
    const rInst = host.install(createRendererPlugin(() => recording));
    const cInst = host.install(consumer);
    await Promise.all([rInst.whenActive(), cInst.whenActive()]);

    try {
      kernel!.transact((transaction) => {
        transaction.nodes.add({ id: n1, type: 'task', position: { x: 0, y: 0 }, data: null });
      });
      kernel!.transact((transaction) => {
        transaction.nodes.add({ id: n3, type: 'task', position: { x: 40, y: 0 }, data: null });
      });
      session!.setViewport({ x: 42, y: 0, zoom: 1 });

      expect(faults).toEqual([]);
      expect(recording.sessionIsResolvable).toBeTrue();
      expect(recording.deliveries).toContain('document:reset:2');
      expect(recording.deliveries).not.toContain('document:commit:1');
      expect(recording.deliveries).not.toContain('document:commit:2');
      expect(recording.deliveries).toContain('document:commit:3');
      expect(recording.deliveries.at(-1)).toBe('session:1:42:1');
      renderer!.focus();
    } finally {
      await host.dispose();
    }
  });

  test('drops superseded intermediate session snapshots when a deleting commit was already delivered', async () => {
    const faults: DiagnosticFault[] = [];
    const recording = new RecordingRenderer();
    const runtime = await activateRenderer(
      createRendererPlugin(() => recording),
      undefined,
      faults,
    );
    const a = nodeId('superseded-a');

    try {
      runtime.kernel.transact((transaction) => {
        transaction.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: null });
      });
      recording.deliveries.length = 0;

      let triggered = false;
      runtime.session.subscribe(() => {
        if (triggered) return;
        triggered = true;
        runtime.session.setSelection({ nodeIds: [a], edgeIds: [] });
        runtime.kernel.transact((transaction) => {
          transaction.nodes.remove(a);
        });
      });

      runtime.session.setViewport({ x: 5, y: 0, zoom: 1 });
      runtime.session.setViewport({ x: 77, y: 0, zoom: 1 });

      expect(faults).toEqual([]);
      expect(recording.sessionIsResolvable).toBeTrue();
      expect(recording.deliveries).toContain('document:commit:2');
      expect(recording.deliveries.at(-1)).toBe('session:0:77:1');
    } finally {
      await runtime.host.dispose();
    }
  });

  test('bridges unresolvable deliveredSession before document reset for strict ADR-0036 providers', async () => {
    const faults: DiagnosticFault[] = [];
    const recording = new RecordingRenderer();
    recording.enforceStrictResetSession = true;
    let kernel: KernelService | undefined;
    let session: SessionService | undefined;
    let renderer: RendererService | undefined;
    const a = nodeId('strict-a');
    const b = nodeId('strict-b');

    const earlySessionPlugin = definePlugin({
      requires: { kernel: kernelService, ports: portService, session: sessionService },
      setup(context) {
        kernel = context.services.kernel;
        session = context.services.session;
        let triggered = false;
        context.own(
          context.services.session.subscribe(() => {
            if (triggered) return;
            const snap = context.services.session.getSnapshot();
            if (snap.selection.nodeIds.length === 1 && snap.selection.nodeIds[0] === b) {
              triggered = true;
              context.services.ports.register({ id: 'strict-port', definePorts: () => [] });
            }
          }),
        );
      },
    });
    const consumer = definePlugin({
      requires: { renderer: rendererService },
      setup(context) {
        renderer = context.services.renderer;
      },
    });
    const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
    const kInst = host.install(kernelPlugin);
    const pInst = host.install(portPlugin);
    const sInst = host.install(sessionPlugin);
    const eInst = host.install(earlySessionPlugin);
    await Promise.all([kInst.whenActive(), pInst.whenActive(), sInst.whenActive(), eInst.whenActive()]);
    const rInst = host.install(createRendererPlugin(() => recording));
    const cInst = host.install(consumer);
    await Promise.all([rInst.whenActive(), cInst.whenActive()]);

    try {
      kernel!.transact((transaction) => {
        transaction.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: null });
        transaction.nodes.add({ id: b, type: 'task', position: { x: 20, y: 0 }, data: null });
      });
      session!.setSelection({ nodeIds: [a, b], edgeIds: [] });
      kernel!.transact((transaction) => {
        transaction.nodes.remove(a);
      });
      expect(faults).toEqual([]);
      expect(recording.sessionIsResolvable).toBeTrue();

      // Also verify ADR-0065 recovery bridges deliveredSession when a transient fault occurs while selection still holds b.
      recording.deliveries.length = 0;
      const c = nodeId('strict-c');
      recording.rejectNextSessionWith = new Error('transient session failure');
      kernel!.transact((transaction) => {
        transaction.nodes.remove(b);
        transaction.nodes.add({ id: c, type: 'task', position: { x: 40, y: 0 }, data: null });
      });
      session!.setSelection({ nodeIds: [c], edgeIds: [] });

      expect(faults).toHaveLength(1);
      expect(faults[0]?.error).toEqual(new Error('transient session failure'));
      expect(recording.sessionIsResolvable).toBeTrue();
      expect(recording.deliveries).toEqual(['session:0:0:1', 'document:reset:3', 'session:0:0:1', 'session:1:0:1']);
      expect(() => renderer!.focus()).not.toThrow();
    } finally {
      await host.dispose();
    }
  });

  test('defers port reset emitted inside kernel.observeCommits before sessionPlugin reconciles a deletion', async () => {
    const faults: DiagnosticFault[] = [];
    const recording = new RecordingRenderer();
    recording.enforceStrictResetSession = true;
    let kernel: KernelService | undefined;
    let session: SessionService | undefined;
    let renderer: RendererService | undefined;
    const a = nodeId('early-port-delete-a');

    // Installed BEFORE sessionPlugin so its kernel.observeCommits runs before session reconciliation.
    const earlyPortMutator = definePlugin({
      requires: { kernel: kernelService, ports: portService },
      setup(context) {
        kernel = context.services.kernel;
        context.own(
          context.services.kernel.observeCommits((commit) => {
            if (commit.before.query.getNode(a) !== undefined && commit.after.query.getNode(a) === undefined) {
              context.services.ports.register({ id: 'during-delete-commit', definePorts: () => [] });
            }
          }),
        );
      },
    });
    const consumer = definePlugin({
      requires: { session: sessionService, renderer: rendererService },
      setup(context) {
        session = context.services.session;
        renderer = context.services.renderer;
      },
    });
    const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
    const kInst = host.install(kernelPlugin);
    const pInst = host.install(portPlugin);
    const eInst = host.install(earlyPortMutator);
    await Promise.all([kInst.whenActive(), pInst.whenActive(), eInst.whenActive()]);
    const sInst = host.install(sessionPlugin);
    const rInst = host.install(createRendererPlugin(() => recording));
    const cInst = host.install(consumer);
    await Promise.all([sInst.whenActive(), rInst.whenActive(), cInst.whenActive()]);

    try {
      kernel!.transact((transaction) => {
        transaction.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: null });
      });
      session!.setSelection({ nodeIds: [a], edgeIds: [] });

      kernel!.transact((transaction) => {
        transaction.nodes.remove(a);
      });

      expect(faults).toEqual([]);
      expect(recording.sessionIsResolvable).toBeTrue();
      expect(recording.deliveries.at(-2)).toBe('document:reset:2');
      expect(recording.deliveries.at(-1)).toBe('session:0:0:1');
      expect(() => renderer!.focus()).not.toThrow();
    } finally {
      await host.dispose();
    }
  });

  test('validates decideDisposition upfront and isolates disposition callback faults', async () => {
    const faults: DiagnosticFault[] = [];
    const recording = new RecordingRenderer();
    const runtime = await activateRenderer(
      createRendererPlugin(() => recording),
      undefined,
      faults,
    );

    try {
      expect(() => runtime.renderer.subscribeInput(() => {}, 123 as never)).toThrow(
        expect.objectContaining({
          name: 'RendererError',
          domain: 'renderer',
          code: 'INVALID_INPUT_SUBSCRIBER',
          details: { receivedType: 'number' },
        }),
      );
      expect(() => runtime.renderer.subscribeInput(() => {}, null as never)).toThrow(
        expect.objectContaining({
          name: 'RendererError',
          domain: 'renderer',
          code: 'INVALID_INPUT_SUBSCRIBER',
          details: { receivedType: 'null' },
        }),
      );

      const seen: string[] = [];
      const dispositionError = new Error('disposition boom');
      runtime.renderer.subscribeInput(
        () => {},
        () => {
          throw dispositionError;
        },
      );
      runtime.renderer.subscribeInput(
        (input) => {
          seen.push(input.type);
        },
        () => ({ defaultAction: 'prevent' }),
      );

      const disposition = recording.emit(createPointerInput('pointer.down'));
      expect(disposition).toEqual({ defaultAction: 'prevent' });
      expect(seen).toEqual(['pointer.down']);
      expect(faults).toHaveLength(1);
      expect(faults[0]?.event.name).toBe(rendererDiagnosticEvents.inputListenerFault);
      expect(faults[0]?.event.attributes).toEqual({ inputType: 'pointer.down' });
      expect(faults[0]?.error).toBe(dispositionError);
    } finally {
      await runtime.host.dispose();
    }
  });

  test('treats InteractionProjectionBinding.dispose() as an idempotent no-op after service disposal', async () => {
    const recording = new RecordingRenderer();
    recording.throwOnDisposedUpdateInteraction = true;
    const runtime = await activateRenderer(createRendererPlugin(() => recording));
    const binding = runtime.renderer.bindInteractionProjection();

    await runtime.host.dispose();
    expect(() => binding.dispose()).not.toThrow();
    expect(() => binding.dispose()).not.toThrow();
    expect(recording.interactions).toEqual([]);
  });

  test('retains exclusive interaction binding reservation if live binding.dispose() cleanup fails', async () => {
    const recording = new RecordingRenderer();
    const runtime = await activateRenderer(createRendererPlugin(() => recording));
    const binding = runtime.renderer.bindInteractionProjection();
    const cleanupError = new Error('preview cleanup failed');
    recording.rejectNextInteractionWith = cleanupError;

    try {
      expect(() => binding.dispose()).toThrow(cleanupError);
      expect(() => binding.dispose()).not.toThrow();
      expect(() => runtime.renderer.bindInteractionProjection()).toThrow(
        expect.objectContaining({ domain: 'plugin.renderer', code: 'INTERACTION_ALREADY_BOUND' }),
      );
    } finally {
      await runtime.host.dispose();
    }
  });

  test('drops superseded session even when its selection is resolvable in a newer liveView', async () => {
    const faults: DiagnosticFault[] = [];
    const recording = new RecordingRenderer();
    const runtime = await activateRenderer(
      createRendererPlugin(() => recording),
      undefined,
      faults,
    );
    const a = nodeId('live-superseded-a');
    const b = nodeId('live-superseded-b');
    const d = nodeId('live-superseded-d');

    try {
      runtime.kernel.transact((transaction) => {
        transaction.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: null });
        transaction.nodes.add({ id: b, type: 'task', position: { x: 20, y: 0 }, data: null });
      });
      runtime.session.setSelection({ nodeIds: [b], edgeIds: [] });
      recording.deliveries.length = 0;

      let step = 0;
      runtime.session.subscribe(() => {
        const snapshot = runtime.session.getSnapshot();
        if (step === 0 && snapshot.viewport.x === 5) {
          step = 1;
          runtime.session.setSelection({ nodeIds: [a, b], edgeIds: [] });
          runtime.kernel.transact((transaction) => {
            transaction.nodes.remove(a);
          });
          return;
        }
        if (step === 1) {
          step = 2;
          runtime.kernel.transact((transaction) => {
            transaction.nodes.remove(b);
          });
          runtime.kernel.transact((transaction) => {
            transaction.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: null });
            transaction.nodes.add({ id: b, type: 'task', position: { x: 20, y: 0 }, data: null });
          });
        }
      });

      runtime.session.setViewport({ x: 5, y: 0, zoom: 1 });
      runtime.kernel.transact((transaction) => {
        transaction.nodes.add({ id: d, type: 'task', position: { x: 40, y: 0 }, data: null });
      });
      runtime.session.setViewport({ x: 99, y: 0, zoom: 1 });

      expect(faults).toEqual([]);
      expect(recording.sessionIsResolvable).toBeTrue();
      expect(recording.deliveries).toContain('document:commit:5');
      expect(recording.deliveries.at(-1)).toBe('session:0:99:1');
    } finally {
      await runtime.host.dispose();
    }
  });

  test('does not deadlock when an atomic delete-and-add commit selects the replacement in a commit observer', async () => {
    const faults: DiagnosticFault[] = [];
    const recording = new RecordingRenderer();
    const runtime = await activateRenderer(
      createRendererPlugin(() => recording),
      undefined,
      faults,
    );
    const a = nodeId('atomic-a');
    const b = nodeId('atomic-b');
    const x = nodeId('atomic-x');
    const d = nodeId('atomic-d');

    try {
      runtime.kernel.transact((transaction) => {
        transaction.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: null });
      });
      runtime.session.setSelection({ nodeIds: [a], edgeIds: [] });
      recording.deliveries.length = 0;

      let triggered = false;
      runtime.kernel.observeCommits((commit) => {
        if (triggered || commit.changeSet.revision !== 2) return;
        triggered = true;
        runtime.kernel.transact((transaction) => {
          transaction.nodes.remove(a);
          transaction.nodes.add({ id: b, type: 'task', position: { x: 20, y: 0 }, data: null });
        });
        runtime.session.setSelection({ nodeIds: [b], edgeIds: [] });
      });

      runtime.kernel.transact((transaction) => {
        transaction.nodes.add({ id: x, type: 'task', position: { x: 10, y: 0 }, data: null });
      });
      runtime.kernel.transact((transaction) => {
        transaction.nodes.add({ id: d, type: 'task', position: { x: 30, y: 0 }, data: null });
      });
      runtime.session.setViewport({ x: 77, y: 0, zoom: 1 });

      expect(faults).toEqual([]);
      expect(recording.sessionIsResolvable).toBeTrue();
      expect(recording.deliveries).toContain('document:commit:3');
      expect(recording.deliveries).toContain('document:commit:4');
      expect(recording.deliveries.at(-1)).toBe('session:1:77:1');
    } finally {
      await runtime.host.dispose();
    }
  });

  test('does not deadlock when a deleted entity is re-added and re-selected before the deleting commit delivers', async () => {
    const faults: DiagnosticFault[] = [];
    const recording = new RecordingRenderer();
    let kernel: KernelService | undefined;
    let session: SessionService | undefined;
    const a = nodeId('readd-a');
    const b = nodeId('readd-b');
    const x = nodeId('readd-x');
    const d = nodeId('readd-d');

    const betweenObserver = definePlugin({
      requires: { kernel: kernelService, session: sessionService },
      setup(context) {
        kernel = context.services.kernel;
        session = context.services.session;
        let step = 0;
        context.own(
          context.services.kernel.observeCommits((commit) => {
            if (step === 0 && commit.changeSet.revision === 2) {
              step = 1;
              context.services.kernel.transact((transaction) => {
                transaction.nodes.remove(a);
                transaction.nodes.add({ id: b, type: 'task', position: { x: 20, y: 0 }, data: null });
              });
              context.services.kernel.transact((transaction) => {
                transaction.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: null });
              });
              context.services.session.setSelection({ nodeIds: [b], edgeIds: [] });
              return;
            }
            if (step === 1 && commit.changeSet.revision === 3) {
              step = 2;
              context.services.session.setSelection({ nodeIds: [a, b], edgeIds: [] });
            }
          }),
        );
      },
    });
    const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
    const kInst = host.install(kernelPlugin);
    const pInst = host.install(portPlugin);
    const sInst = host.install(sessionPlugin);
    const bInst = host.install(betweenObserver);
    await Promise.all([kInst.whenActive(), pInst.whenActive(), sInst.whenActive(), bInst.whenActive()]);
    const rInst = host.install(createRendererPlugin(() => recording));
    await rInst.whenActive();

    try {
      kernel!.transact((transaction) => {
        transaction.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: null });
      });
      session!.setSelection({ nodeIds: [a], edgeIds: [] });
      recording.deliveries.length = 0;

      kernel!.transact((transaction) => {
        transaction.nodes.add({ id: x, type: 'task', position: { x: 10, y: 0 }, data: null });
      });
      kernel!.transact((transaction) => {
        transaction.nodes.add({ id: d, type: 'task', position: { x: 30, y: 0 }, data: null });
      });
      session!.setViewport({ x: 88, y: 0, zoom: 1 });

      expect(faults).toEqual([]);
      expect(recording.sessionIsResolvable).toBeTrue();
      expect(recording.deliveries).toContain('document:commit:3');
      expect(recording.deliveries).toContain('document:commit:4');
      expect(recording.deliveries).toContain('document:commit:5');
      expect(recording.deliveries.at(-1)).toBe('session:2:88:1');
    } finally {
      await host.dispose();
    }
  });

  test('suppresses inbound sync and event dispatch after context.signal aborts while allowing dependent teardown', async () => {
    const faults: DiagnosticFault[] = [];
    const recording = new RecordingRenderer();
    let kernel: KernelService | undefined;
    let session: SessionService | undefined;
    let inputCalls = 0;
    let dispositionCalls = 0;
    let projectionCalls = 0;
    let releaseDependent!: () => void;
    let markCleanupStarted!: () => void;
    const cleanupStarted = new Promise<void>((resolve) => {
      markCleanupStarted = resolve;
    });

    const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
    const kInst = host.install(kernelPlugin);
    const pInst = host.install(portPlugin);
    const pcInst = host.install(createPortContributionPlugin({ id: 'abort-window-ports', definePorts: () => [] }));
    const sInst = host.install(sessionPlugin);
    const rInst = host.install(createRendererPlugin(() => recording));
    const depInst = host.install(
      definePlugin({
        name: 'abort-window-dependent',
        requires: { kernel: kernelService, session: sessionService, renderer: rendererService },
        setup(context) {
          kernel = context.services.kernel;
          session = context.services.session;
          const binding = context.services.renderer.bindInteractionProjection();
          const stopInput = context.services.renderer.subscribeInput(
            () => {
              inputCalls += 1;
            },
            () => {
              dispositionCalls += 1;
              return { defaultAction: 'prevent' };
            },
          );
          const stopProjection = context.services.renderer.subscribeProjection(() => {
            projectionCalls += 1;
          });
          context.own(async () => {
            markCleanupStarted();
            await new Promise<void>((resolve) => {
              releaseDependent = resolve;
            });
            stopInput();
            stopProjection();
            context.services.renderer.releasePointer(7);
            binding.dispose();
          });
        },
      }),
    );

    await Promise.all([kInst, pInst, pcInst, sInst, rInst, depInst].map((inst) => inst.whenActive()));
    try {
      recording.deliveries.length = 0;
      recording.controls.length = 0;
      recording.interactions.length = 0;

      const disposePromise = rInst.dispose();
      await cleanupStarted;

      // Renderer Activation signal is now aborted while dependent teardown is still awaiting completion.
      await pcInst.dispose();
      kernel!.transact((tx) => {
        tx.nodes.add({ id: nodeId('after-abort'), type: 'task', position: { x: 1, y: 2 }, data: null });
      });
      session!.setViewport({ x: 42, y: 0, zoom: 1 });
      const disposition = recording.emit(createPointerInput('pointer.move'));
      recording.emitProjection();

      expect(recording.deliveries).toEqual([]);
      expect(inputCalls).toBe(0);
      expect(dispositionCalls).toBe(0);
      expect(disposition).toBeUndefined();
      expect(projectionCalls).toBe(0);
      expect(faults).toEqual([]);

      // Dependent teardown continues to use rendererService cleanup hooks per ADR-0004.
      releaseDependent();
      await disposePromise;

      expect(recording.controls).toEqual(['release:7']);
      expect(recording.interactions).toEqual([null]);
      expect(recording.disposeCalls).toBe(1);
      expect(faults).toEqual([]);
    } finally {
      await host.dispose();
    }
  });

  test('stops draining queued updates and skips recovery reset when context.signal aborts mid-drain', async () => {
    // 1. Non-throwing mid-drain abort clears remaining queued updates without delivering them.
    {
      const faults: DiagnosticFault[] = [];
      let disposeRenderer: (() => Promise<void>) | undefined;
      let disposePromise: Promise<void> | undefined;
      let session: SessionService | undefined;
      let kernel: KernelService | undefined;
      let shouldAbortOnCommit = false;

      class AbortingCommitRenderer extends RecordingRenderer {
        override updateDocument(update: RendererDocumentUpdate): void {
          super.updateDocument(update);
          if (update.type === 'commit' && shouldAbortOnCommit) {
            shouldAbortOnCommit = false;
            // Enqueue a follow-up session update, then abort the renderer mid-drain.
            session!.setViewport({ x: 99, y: 0, zoom: 1 });
            disposePromise = disposeRenderer!();
          }
        }
      }

      const recording = new AbortingCommitRenderer();
      const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
      const kInst = host.install(kernelPlugin);
      const pInst = host.install(portPlugin);
      const sInst = host.install(sessionPlugin);
      const rInst = host.install(createRendererPlugin(() => recording));
      const consumerInst = host.install(
        definePlugin({
          name: 'mid-drain-consumer',
          requires: { kernel: kernelService, session: sessionService, renderer: rendererService },
          setup(context) {
            kernel = context.services.kernel;
            session = context.services.session;
          },
        }),
      );
      disposeRenderer = () => rInst.dispose();
      await Promise.all([kInst, pInst, sInst, rInst, consumerInst].map((inst) => inst.whenActive()));
      try {
        recording.deliveries.length = 0;
        shouldAbortOnCommit = true;
        kernel!.transact((tx) => {
          tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null });
        });
        await disposePromise;
        expect(recording.deliveries).toEqual(['document:commit:1']);
        expect(faults).toEqual([]);
      } finally {
        await host.dispose();
      }
    }

    // 2. Throwing mid-drain after abort reports only the original fault and skips recovery reset / SYNC_FAILED.
    {
      const faults: DiagnosticFault[] = [];
      const syncBoom = new Error('mid-drain failure after abort');
      let disposeRenderer: (() => Promise<void>) | undefined;
      let disposePromise: Promise<void> | undefined;
      let kernel: KernelService | undefined;
      let shouldAbortAndThrow = false;

      class ThrowingAbortRenderer extends RecordingRenderer {
        override updateDocument(update: RendererDocumentUpdate): void {
          if (update.type === 'commit' && shouldAbortAndThrow) {
            shouldAbortAndThrow = false;
            disposePromise = disposeRenderer!();
            throw syncBoom;
          }
          super.updateDocument(update);
        }
      }

      const recording = new ThrowingAbortRenderer();
      const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
      const kInst = host.install(kernelPlugin);
      const pInst = host.install(portPlugin);
      const sInst = host.install(sessionPlugin);
      const rInst = host.install(createRendererPlugin(() => recording));
      const consumerInst = host.install(
        definePlugin({
          name: 'mid-drain-throw-consumer',
          requires: { kernel: kernelService, renderer: rendererService },
          setup(context) {
            kernel = context.services.kernel;
          },
        }),
      );
      disposeRenderer = () => rInst.dispose();
      await Promise.all([kInst, pInst, sInst, rInst, consumerInst].map((inst) => inst.whenActive()));
      try {
        recording.deliveries.length = 0;
        shouldAbortAndThrow = true;
        kernel!.transact((tx) => {
          tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null });
        });
        await disposePromise;
        expect(recording.deliveries).toEqual([]);
        expect(faults).toHaveLength(1);
        expect(faults[0]?.error).toBe(syncBoom);
      } finally {
        await host.dispose();
      }
    }
  });

  test('stops multi-step delivery and avoids SYNC_FAILED latch when abort occurs inside ports.snapshot, bridgeSessionForView, reset, or recovery', async () => {
    // 1. Abort inside ports.snapshot() during deliverCommit skips renderer.updateDocument.
    {
      const faults: DiagnosticFault[] = [];
      const recording = new RecordingRenderer();
      let disposeRenderer!: () => Promise<void>;
      let disposePromise: Promise<void> | undefined;
      let armPortAbort = false;
      let kernel: KernelService | undefined;

      const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
      const kInst = host.install(kernelPlugin);
      const pInst = host.install(portPlugin);
      const pcInst = host.install(
        createPortContributionPlugin({
          id: 'abort-in-commit-ports',
          definePorts() {
            if (armPortAbort) {
              armPortAbort = false;
              disposePromise = disposeRenderer();
            }
            return [];
          },
        }),
      );
      const sInst = host.install(sessionPlugin);
      const rInst = host.install(createRendererPlugin(() => recording));
      const cInst = host.install(
        definePlugin({
          name: 'commit-port-abort-consumer',
          requires: { kernel: kernelService, renderer: rendererService },
          setup(ctx) {
            kernel = ctx.services.kernel;
          },
        }),
      );
      disposeRenderer = () => rInst.dispose();
      await Promise.all([kInst, pInst, pcInst, sInst, rInst, cInst].map((i) => i.whenActive()));
      try {
        recording.deliveries.length = 0;
        armPortAbort = true;
        kernel!.transact((tx) => {
          tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null });
        });
        expect(disposePromise).toBeDefined();
        await disposePromise;
        expect(recording.deliveries).toEqual([]);
        expect(faults).toEqual([]);
      } finally {
        await host.dispose();
      }
    }

    // 2. Abort inside resetToCurrentState's renderer.updateDocument skips trailing deliverSession.
    {
      const faults: DiagnosticFault[] = [];
      let disposeRenderer!: () => Promise<void>;
      let disposePromise: Promise<void> | undefined;
      let armResetAbort = false;
      let ports: { invalidate(): void } | undefined;

      class AbortOnResetRenderer extends RecordingRenderer {
        override updateDocument(update: RendererDocumentUpdate): void {
          super.updateDocument(update);
          if (update.type === 'reset' && armResetAbort) {
            armResetAbort = false;
            disposePromise = disposeRenderer();
          }
        }
      }

      const recording = new AbortOnResetRenderer();
      const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
      const kInst = host.install(kernelPlugin);
      const pInst = host.install(portPlugin);
      const sInst = host.install(sessionPlugin);
      const rInst = host.install(createRendererPlugin(() => recording));
      const cInst = host.install(
        definePlugin({
          name: 'reset-abort-consumer',
          requires: { ports: portService, renderer: rendererService },
          setup(ctx) {
            ports = ctx.services.ports;
          },
        }),
      );
      disposeRenderer = () => rInst.dispose();
      await Promise.all([kInst, pInst, sInst, rInst, cInst].map((i) => i.whenActive()));
      try {
        recording.deliveries.length = 0;
        armResetAbort = true;
        ports!.invalidate();
        expect(disposePromise).toBeDefined();
        await disposePromise;
        expect(recording.deliveries).toEqual(['document:reset:0']);
        expect(faults).toEqual([]);
      } finally {
        await host.dispose();
      }
    }

    // 3. Abort inside bridgeSessionForView's renderer.updateSession skips following deliverCommit.
    {
      const faults: DiagnosticFault[] = [];
      let disposeRenderer!: () => Promise<void>;
      let disposePromise: Promise<void> | undefined;
      let armBridgeAbort = false;
      let kernel: KernelService | undefined;
      let session: SessionService | undefined;
      const a = nodeId('a');
      const b = nodeId('b');
      const x = nodeId('x');

      class AbortOnBridgeRenderer extends RecordingRenderer {
        override updateSession(snapshot: SessionSnapshot): void {
          super.updateSession(snapshot);
          if (armBridgeAbort) {
            armBridgeAbort = false;
            disposePromise = disposeRenderer();
          }
        }
      }

      const recording = new AbortOnBridgeRenderer();
      const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
      const kInst = host.install(kernelPlugin);
      const pInst = host.install(portPlugin);
      const sInst = host.install(sessionPlugin);
      const rInst = host.install(createRendererPlugin(() => recording));
      const cInst = host.install(
        definePlugin({
          name: 'bridge-abort-consumer',
          requires: { kernel: kernelService, session: sessionService, renderer: rendererService },
          setup(ctx) {
            kernel = ctx.services.kernel;
            session = ctx.services.session;
          },
        }),
      );
      disposeRenderer = () => rInst.dispose();
      await Promise.all([kInst, pInst, sInst, rInst, cInst].map((i) => i.whenActive()));
      try {
        kernel!.transact((tx) => {
          tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: null });
        });
        session!.setSelection({ nodeIds: [a], edgeIds: [] });
        recording.deliveries.length = 0;

        // Reentrant commit observer queues [session([b]), commit(rev 3)] so deliverNextUpdate enters bridgeSessionForView.
        let triggered = false;
        const stopObserver = kernel!.observeCommits((commit) => {
          if (triggered || commit.changeSet.revision !== 2) return;
          triggered = true;
          kernel!.transact((tx) => {
            tx.nodes.remove(a);
            tx.nodes.add({ id: b, type: 'task', position: { x: 20, y: 0 }, data: null });
          });
          session!.setSelection({ nodeIds: [b], edgeIds: [] });
        });
        try {
          armBridgeAbort = true;
          kernel!.transact((tx) => {
            tx.nodes.add({ id: x, type: 'task', position: { x: 10, y: 0 }, data: null });
          });
        } finally {
          stopObserver();
        }
        expect(disposePromise).toBeDefined();
        await disposePromise;
        // Commit 2 delivered, then bridgeSessionForView delivered bridged empty selection and aborted before commit 3.
        expect(recording.deliveries).toEqual(['document:commit:2', 'session:0:0:1']);
        expect(faults).toEqual([]);
      } finally {
        await host.dispose();
      }
    }

    // 4. Abort + throw inside recovery resetToCurrentState(true) does not latch SYNC_FAILED or break dependent teardown.
    {
      const faults: DiagnosticFault[] = [];
      const initialBoom = new Error('initial commit error');
      const recoveryBoom = new Error('recovery aborted error');
      let disposeRenderer!: () => Promise<void>;
      let disposePromise: Promise<void> | undefined;
      let failNextCommit = false;
      let failAndAbortNextReset = false;
      let kernel: KernelService | undefined;
      let dependentTeardownError: unknown;

      class RecoveryAbortRenderer extends RecordingRenderer {
        override updateDocument(update: RendererDocumentUpdate): void {
          if (update.type === 'commit' && failNextCommit) {
            failNextCommit = false;
            failAndAbortNextReset = true;
            throw initialBoom;
          }
          if (update.type === 'reset' && failAndAbortNextReset) {
            failAndAbortNextReset = false;
            disposePromise = disposeRenderer();
            throw recoveryBoom;
          }
          super.updateDocument(update);
        }
      }

      const recording = new RecoveryAbortRenderer();
      const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
      const kInst = host.install(kernelPlugin);
      const pInst = host.install(portPlugin);
      const sInst = host.install(sessionPlugin);
      const rInst = host.install(createRendererPlugin(() => recording));
      const depInst = host.install(
        definePlugin({
          name: 'recovery-abort-dependent',
          requires: { kernel: kernelService, renderer: rendererService },
          setup(ctx) {
            kernel = ctx.services.kernel;
            const binding = ctx.services.renderer.bindInteractionProjection();
            ctx.own(() => {
              try {
                ctx.services.renderer.releasePointer(7);
                binding.dispose();
              } catch (error) {
                dependentTeardownError = error;
                throw error;
              }
            });
          },
        }),
      );
      disposeRenderer = () => rInst.dispose();
      await Promise.all([kInst, pInst, sInst, rInst, depInst].map((i) => i.whenActive()));
      try {
        recording.controls.length = 0;
        recording.interactions.length = 0;
        failNextCommit = true;
        kernel!.transact((tx) => {
          tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null });
        });
        expect(disposePromise).toBeDefined();
        await disposePromise;
        expect(dependentTeardownError).toBeUndefined();
        expect(faults).toHaveLength(1);
        expect(faults[0]?.error).toBe(initialBoom);
        expect(recording.controls).toEqual(['release:7']);
        expect(recording.interactions).toEqual([null]);
      } finally {
        await host.dispose();
      }
    }
  });

  test('skips remaining setup subscriptions and initial resetToCurrentState when activation aborts during setup', async () => {
    const faults: DiagnosticFault[] = [];
    const recording = new RecordingRenderer();
    let disposeRenderer: (() => Promise<void>) | undefined;
    let disposePromise: Promise<void> | undefined;
    let sessionSubscribeCalls = 0;
    let portSubscribeCalls = 0;

    const customHost = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
    const fakeKernelInst = customHost.install(
      definePlugin({
        name: 'setup-abort-fake-kernel',
        provides: { kernel: kernelService },
        setup() {
          return {
            kernel: Object.freeze({
              read() {
                throw new Error('resetToCurrentState should not read kernel after setup-time abort');
              },
              transact() {
                return null;
              },
              observeCommits() {
                if (!disposePromise) disposePromise = disposeRenderer!();
                return () => undefined;
              },
            }) as unknown as KernelService,
          };
        },
      }),
    );
    const fakePortInst = customHost.install(
      definePlugin({
        name: 'setup-abort-fake-ports',
        provides: { ports: portService },
        setup() {
          return {
            ports: Object.freeze({
              snapshot() {
                return Object.freeze({ documentRevision: 0, nodes: Object.freeze([]) });
              },
              subscribe() {
                portSubscribeCalls += 1;
                return () => undefined;
              },
            }) as unknown as PortService,
          };
        },
      }),
    );
    const fakeSessionInst = customHost.install(
      definePlugin({
        name: 'setup-abort-fake-session',
        provides: { session: sessionService },
        setup() {
          return {
            session: Object.freeze({
              getSnapshot() {
                throw new Error('resetToCurrentState should not read session after setup-time abort');
              },
              subscribe() {
                sessionSubscribeCalls += 1;
                return () => undefined;
              },
            }) as unknown as SessionService,
          };
        },
      }),
    );
    await Promise.all([fakeKernelInst, fakePortInst, fakeSessionInst].map((inst) => inst.whenActive()));
    const rInst = customHost.install(createRendererPlugin(() => recording));
    disposeRenderer = () => rInst.dispose();

    try {
      await expect(rInst.whenActive()).rejects.toThrow();
      expect(disposePromise).toBeDefined();
      await disposePromise;
      expect(sessionSubscribeCalls).toBe(0);
      expect(portSubscribeCalls).toBe(0);
      expect(recording.deliveries).toEqual([]);
      expect(recording.disposeCalls).toBe(1);
      expect(faults).toEqual([]);
    } finally {
      await customHost.dispose();
    }
  });

  test('supports multi-contributor Decoration layers without mutating Document, Session, or exclusive InteractionProjection', async () => {
    const recording = new DecorationRecordingRenderer();
    const runtime = await activateRenderer(createRendererPlugin(() => recording));
    const n1 = nodeId('n1');
    const n2 = nodeId('n2');
    const e1 = edgeId('e1');

    try {
      const initial = runtime.renderer.getDecorationSnapshot();
      expect(initial).toEqual({ revision: 0, layers: [] });
      expect(Object.isFrozen(initial)).toBeTrue();
      expect(recording.decorations).toEqual([]);

      const interactionBinding = runtime.renderer.bindInteractionProjection();
      const validationLayer = runtime.renderer.registerDecorationLayer('validation');
      const executionLayer = runtime.renderer.registerDecorationLayer('execution');
      const autoLayer = runtime.renderer.registerDecorationLayer();

      expect(validationLayer.layerId).toBe('validation');
      expect(executionLayer.layerId).toBe('execution');
      expect(autoLayer.layerId).toBe('decoration-layer-1');
      // Registering empty layers does not churn revision or renderer deliveries.
      expect(runtime.renderer.getDecorationSnapshot()).toBe(initial);

      const revisions: number[] = [];
      const stop = runtime.renderer.subscribeDecorations(() => {
        revisions.push(runtime.renderer.getDecorationSnapshot().revision);
      });

      // Update second layer before first; snapshot order stays deterministic by registration order.
      executionLayer.update({
        nodes: [{ nodeId: n2, status: 'running', className: 'is-running', highlightColor: '#22c55e', badge: 'Run' }],
        edges: [{ edgeId: e1, status: 'active', animated: true }],
      });
      validationLayer.update({
        nodes: [
          { nodeId: n2, status: 'warning', badge: '!' },
          { nodeId: n1, status: 'error', highlightColor: '#ef4444' },
        ],
        world: [{ id: 'cursor-1', position: { x: 40, y: 50 }, kind: 'cursor', label: 'Alice', color: '#3b82f6' }],
      });

      const snapshot = runtime.renderer.getDecorationSnapshot();
      expect(snapshot.revision).toBe(2);
      expect(snapshot.layers.map((layer) => layer.layerId)).toEqual(['validation', 'execution']);
      // Nodes within a layer are canonically sorted by nodeId.
      expect(snapshot.layers[0]?.nodes.map((node) => node.nodeId)).toEqual([n1, n2]);
      expect(Object.isFrozen(snapshot.layers)).toBeTrue();
      expect(Object.isFrozen(snapshot.layers[0])).toBeTrue();
      expect(Object.isFrozen(snapshot.layers[0]?.world[0]?.position)).toBeTrue();
      expect(revisions).toEqual([1, 2]);
      expect(recording.decorations.map((entry) => entry.revision)).toEqual([1, 2]);
      // Document & Session stay completely untouched.
      expect(runtime.kernel.read().snapshot.revision).toBe(0);
      expect(runtime.session.getSnapshot()).toEqual({
        selection: { nodeIds: [], edgeIds: [] },
        viewport: { x: 0, y: 0, zoom: 1 },
      });

      // Identical update preserves referential stability with zero redundant deliveries.
      executionLayer.update({
        nodes: [{ nodeId: n2, status: 'running', className: 'is-running', highlightColor: '#22c55e', badge: 'Run' }],
        edges: [{ edgeId: e1, status: 'active', animated: true }],
      });
      expect(runtime.renderer.getDecorationSnapshot()).toBe(snapshot);
      expect(revisions).toEqual([1, 2]);

      // Clearing one layer via null leaves the other contributor intact.
      validationLayer.update(null);
      expect(runtime.renderer.getDecorationSnapshot().revision).toBe(3);
      expect(runtime.renderer.getDecorationSnapshot().layers.map((layer) => layer.layerId)).toEqual(['execution']);
      // Repeated null is a no-op.
      validationLayer.update(null);
      expect(runtime.renderer.getDecorationSnapshot().revision).toBe(3);

      // Disposing an active layer cleans up its contribution and stays idempotent.
      executionLayer.dispose();
      executionLayer.dispose();
      expect(runtime.renderer.getDecorationSnapshot().revision).toBe(4);
      expect(runtime.renderer.getDecorationSnapshot().layers).toEqual([]);
      expect(() => executionLayer.update(null)).toThrow(
        expect.objectContaining({ domain: 'plugin.renderer', code: 'SERVICE_DISPOSED' }),
      );

      // Disposed explicit layerId can be cleanly re-registered.
      const reRegistered = runtime.renderer.registerDecorationLayer('execution');
      reRegistered.update({ world: [{ id: 'b1', position: { x: 0, y: 0 }, kind: 'badge', label: 'Ready' }] });
      expect(runtime.renderer.getDecorationSnapshot().layers.map((layer) => layer.layerId)).toEqual(['execution']);

      stop();
      interactionBinding.dispose();
    } finally {
      await runtime.host.dispose();
    }

    // Activation disposal automatically clears active decorations on the renderer and rejects subsequent calls.
    expect(recording.decorations.at(-1)?.layers).toEqual([]);
    expect(() => runtime.renderer.getDecorationSnapshot()).toThrow(
      expect.objectContaining({ domain: 'plugin.renderer', code: 'SERVICE_DISPOSED' }),
    );
    expect(() => runtime.renderer.registerDecorationLayer('late')).toThrow(
      expect.objectContaining({ domain: 'plugin.renderer', code: 'SERVICE_DISPOSED' }),
    );
    expect(() => runtime.renderer.subscribeDecorations(() => undefined)).toThrow(
      expect.objectContaining({ domain: 'plugin.renderer', code: 'SERVICE_DISPOSED' }),
    );
  });

  test('validates Decoration layer IDs, inputs, and listeners synchronously with INVALID_DECORATION', async () => {
    const recording = new DecorationRecordingRenderer();
    const runtime = await activateRenderer(createRendererPlugin(() => recording));
    const n1 = nodeId('n1');
    const e1 = edgeId('e1');

    try {
      expect(() => runtime.renderer.registerDecorationLayer('')).toThrow(
        expect.objectContaining({ domain: 'plugin.renderer', code: 'INVALID_DECORATION' }),
      );
      expect(() => runtime.renderer.registerDecorationLayer('   ')).toThrow(
        expect.objectContaining({ domain: 'plugin.renderer', code: 'INVALID_DECORATION' }),
      );
      expect(() => runtime.renderer.registerDecorationLayer(42 as never)).toThrow(
        expect.objectContaining({ domain: 'plugin.renderer', code: 'INVALID_DECORATION' }),
      );
      expect(() => runtime.renderer.subscribeDecorations(null as never)).toThrow(
        expect.objectContaining({ domain: 'plugin.renderer', code: 'INVALID_DECORATION' }),
      );

      const layer = runtime.renderer.registerDecorationLayer('exec');
      expect(() => runtime.renderer.registerDecorationLayer('exec')).toThrow(
        expect.objectContaining({ domain: 'plugin.renderer', code: 'INVALID_DECORATION' }),
      );

      const invalidInputs: unknown[] = [
        undefined,
        'bad',
        [],
        { extra: true },
        { nodes: 'not-array' },
        { nodes: [null] },
        { nodes: [{ nodeId: '' }] },
        { nodes: [{ nodeId: n1, unknownKey: 1 }] },
        { nodes: [{ nodeId: n1, status: '  ' }] },
        { nodes: [{ nodeId: n1, className: '' }] },
        { nodes: [{ nodeId: n1, highlightColor: '' }] },
        { nodes: [{ nodeId: n1, badge: ' ' }] },
        {
          nodes: [
            { nodeId: n1, status: 'a' },
            { nodeId: n1, status: 'b' },
          ],
        },
        { edges: [{ edgeId: '' }] },
        { edges: [{ edgeId: e1, animated: 'yes' }] },
        { edges: [{ edgeId: e1 }, { edgeId: e1 }] },
        { world: [{ id: '', position: { x: 0, y: 0 }, kind: 'cursor' }] },
        { world: [{ id: 'w1', position: { x: Number.NaN, y: 0 }, kind: 'cursor' }] },
        { world: [{ id: 'w1', position: { x: 0, y: Number.POSITIVE_INFINITY }, kind: 'cursor' }] },
        { world: [{ id: 'w1', position: { x: 0, y: 0, z: 1 }, kind: 'cursor' }] },
        { world: [{ id: 'w1', position: { x: 0, y: 0 }, kind: 'tooltip' }] },
        { world: [{ id: 'w1', position: { x: 0, y: 0 }, kind: 'badge', label: 123 }] },
        { world: [{ id: 'w1', position: { x: 0, y: 0 }, kind: 'badge', color: '' }] },
        {
          world: [
            { id: 'w1', position: { x: 0, y: 0 }, kind: 'cursor' },
            { id: 'w1', position: { x: 1, y: 1 }, kind: 'badge' },
          ],
        },
      ];
      // Sparse array and non-plain object checks
      const sparseNodes: unknown[] = [];
      sparseNodes[1] = { nodeId: n1, status: 'ok' };
      invalidInputs.push(
        { nodes: sparseNodes },
        new Date(),
        new Map(),
        new Set(),
        Object.create({ nodes: [{ nodeId: n1, status: 'inherited' }] }),
      );

      for (const bad of invalidInputs) {
        expect(() => layer.update(bad as never)).toThrow(
          expect.objectContaining({ domain: 'plugin.renderer', code: 'INVALID_DECORATION' }),
        );
      }

      // Null-prototype plain objects are accepted.
      const nullProtoInput = Object.assign(Object.create(null), {
        nodes: [Object.assign(Object.create(null), { nodeId: n1, status: 'null-proto' })],
      });
      layer.update(nullProtoInput);
      expect(runtime.renderer.getDecorationSnapshot().layers[0]?.nodes[0]?.status).toBe('null-proto');

      // Single-pass getter check: each property read only once.
      let statusReads = 0;
      layer.update({
        nodes: [
          {
            nodeId: n1,
            get status() {
              statusReads += 1;
              return 'ok';
            },
          },
        ],
      });
      expect(statusReads).toBe(1);
      expect(runtime.renderer.getDecorationSnapshot().revision).toBe(2);
    } finally {
      await runtime.host.dispose();
    }
  });

  test('isolates decoration listener faults, supports renderers omitting updateDecorations, and handles renderer delivery faults', async () => {
    const faults: DiagnosticFault[] = [];
    // Renderer without updateDecorations remains 100% compatible.
    const legacy = new RecordingRenderer();
    const legacyRuntime = await activateRenderer(
      createRendererPlugin(() => legacy),
      undefined,
      faults,
    );
    try {
      const layer = legacyRuntime.renderer.registerDecorationLayer('legacy');
      const seen: number[] = [];
      const boom = new Error('decoration listener boom');
      legacyRuntime.renderer.subscribeDecorations(() => {
        throw boom;
      });
      legacyRuntime.renderer.subscribeDecorations(() => {
        seen.push(legacyRuntime.renderer.getDecorationSnapshot().revision);
      });
      layer.update({ nodes: [{ nodeId: nodeId('n1'), status: 'ok' }] });
      expect(seen).toEqual([1]);
      expect(faults).toHaveLength(1);
      expect(faults[0]?.event.name).toBe(rendererDiagnosticEvents.decorationListenerFault);
      expect(faults[0]?.error).toBe(boom);
    } finally {
      await legacyRuntime.host.dispose();
    }

    // Renderer whose updateDecorations fails once recovers cleanly via full reset + decoration redelivery.
    const recoveryFaults: DiagnosticFault[] = [];
    const recoverable = new DecorationRecordingRenderer();
    const runtime = await activateRenderer(
      createRendererPlugin(() => recoverable),
      undefined,
      recoveryFaults,
    );
    try {
      const layer = runtime.renderer.registerDecorationLayer('exec');
      const deliveryError = new Error('transient decoration delivery failure');
      recoverable.rejectNextDecorationWith = deliveryError;
      layer.update({ nodes: [{ nodeId: nodeId('n1'), status: 'running' }] });
      expect(recoveryFaults.map((f) => f.error)).toEqual([deliveryError]);
      expect(recoverable.decorations.at(-1)?.revision).toBe(1);
      expect(recoverable.deliveries.at(-2)).toBe('document:reset:0');

      // Double failure (delivery + recovery) enters terminal SYNC_FAILED.
      const fatalDelivery = new Error('fatal decoration delivery failure');
      const fatalRecovery = new Error('fatal recovery failure');
      recoverable.rejectNextDecorationWith = fatalDelivery;
      recoverable.rejectNextResetWith = fatalRecovery;
      layer.update({ nodes: [{ nodeId: nodeId('n1'), status: 'failed' }] });
      expect(recoveryFaults.at(-1)?.error).toMatchObject({ domain: 'plugin.renderer', code: 'SYNC_FAILED' });
      expect(() => layer.update(null)).toThrow(
        expect.objectContaining({ domain: 'plugin.renderer', code: 'SYNC_FAILED' }),
      );
      expect(() => layer.dispose()).not.toThrow();
    } finally {
      await runtime.host.dispose();
    }
  });

  test('delivers final empty decoration snapshot when dependent teardown disposes its layer during host disposal', async () => {
    const recording = new DecorationRecordingRenderer();
    const host = createPluginHost();
    const kInst = host.install(kernelPlugin);
    const pInst = host.install(portPlugin);
    const sInst = host.install(sessionPlugin);
    const rInst = host.install(createRendererPlugin(() => recording));
    const depInst = host.install(
      definePlugin({
        name: 'decoration-dependent-teardown',
        requires: { renderer: rendererService },
        setup(context) {
          const layer = context.services.renderer.registerDecorationLayer('dependent-layer');
          layer.update({ nodes: [{ nodeId: nodeId('n1'), status: 'running' }] });
          context.own(() => {
            layer.dispose();
          });
        },
      }),
    );
    await Promise.all([kInst, pInst, sInst, rInst, depInst].map((inst) => inst.whenActive()));
    expect(recording.decorations.at(-1)?.layers).toHaveLength(1);
    await host.dispose();
    expect(recording.decorations.at(-1)?.layers).toEqual([]);
    expect(recording.disposeCalls).toBe(1);
  });

  test('defers reentrant decoration subscriber notifications until queued delivery completes and skips on SYNC_FAILED', async () => {
    const events: string[] = [];
    class ReentrantProjectionRenderer extends DecorationRecordingRenderer {
      override updateDocument(update: RendererDocumentUpdate): void {
        super.updateDocument(update);
        if (update.type === 'commit') {
          events.push(`commit:${update.commit.after.snapshot.revision}`);
          this.emitProjection();
        }
      }

      override updateDecorations(snapshot: DecorationSnapshot): void {
        events.push(`deliver-decoration:${snapshot.revision}`);
        super.updateDecorations(snapshot);
      }
    }

    const faults: DiagnosticFault[] = [];
    const renderer = new ReentrantProjectionRenderer();
    const runtime = await activateRenderer(
      createRendererPlugin(() => renderer),
      undefined,
      faults,
    );
    try {
      const layer = runtime.renderer.registerDecorationLayer('reentrant');
      let triggerReentrant = false;
      let reentrantStep = 0;
      runtime.renderer.subscribeProjection(() => {
        if (!triggerReentrant) return;
        triggerReentrant = false;
        reentrantStep += 1;
        events.push('projection-callback');
        layer.update({ nodes: [{ nodeId: nodeId('n1'), status: `reentrant-${reentrantStep}` }] });
      });
      runtime.renderer.subscribeDecorations(() => {
        events.push(`subscriber:${runtime.renderer.getDecorationSnapshot().revision}`);
      });

      // 1. Reentrant update during commit drain notifies subscribers ONLY AFTER renderer.updateDecorations runs.
      triggerReentrant = true;
      runtime.kernel.transact((tx) => {
        tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null });
      });
      expect(events).toEqual(['commit:1', 'projection-callback', 'deliver-decoration:1', 'subscriber:1']);

      // 2. If queued reentrant delivery fails and recovery fails (SYNC_FAILED), subscribers are NOT notified.
      events.length = 0;
      triggerReentrant = true;
      renderer.rejectNextDecorationWith = new Error('deferred decoration boom');
      renderer.rejectNextResetWith = new Error('recovery reset boom');
      runtime.kernel.transact((tx) => {
        tx.nodes.add({ id: nodeId('n2'), type: 'task', position: { x: 100, y: 0 }, data: null });
      });
      expect(events).toEqual(['commit:2', 'projection-callback', 'deliver-decoration:2']);
      expect(faults.at(-1)?.error).toMatchObject({ domain: 'plugin.renderer', code: 'SYNC_FAILED' });
    } finally {
      await runtime.host.dispose();
    }
  });

  test('drains reentrant updates queued during drainUpdates recovery before notifying decoration subscribers', async () => {
    const events: string[] = [];
    let onReset: (() => void) | undefined;
    let onDecoration: ((snapshot: DecorationSnapshot) => void) | undefined;
    let onSession: ((snapshot: SessionSnapshot) => void) | undefined;
    class RecoveryReentrantRenderer extends DecorationRecordingRenderer {
      override updateDocument(update: RendererDocumentUpdate): void {
        if (update.type === 'reset') {
          events.push(`doc:reset:${update.view.snapshot.revision}:ports=${update.ports?.generation ?? 'none'}`);
        } else {
          events.push(`doc:commit:${update.commit.after.snapshot.revision}`);
        }
        super.updateDocument(update);
        if (update.type === 'reset') {
          const cb = onReset;
          onReset = undefined;
          cb?.();
        }
      }

      override updateSession(snapshot: SessionSnapshot): void {
        events.push(`session:${snapshot.viewport.x}`);
        super.updateSession(snapshot);
        const cb = onSession;
        onSession = undefined;
        cb?.(snapshot);
      }

      override updateDecorations(snapshot: DecorationSnapshot): void {
        events.push(`dec:${snapshot.revision}`);
        super.updateDecorations(snapshot);
        const cb = onDecoration;
        onDecoration = undefined;
        cb?.(snapshot);
      }
    }

    const faults: DiagnosticFault[] = [];
    const renderer = new RecoveryReentrantRenderer();
    const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
    let kernel!: KernelService;
    let ports!: PortService;
    let session!: SessionService;
    let rendererSvc!: RendererService;
    const installs = [
      host.install(kernelPlugin),
      host.install(portPlugin),
      host.install(sessionPlugin),
      host.install(createRendererPlugin(() => renderer)),
      host.install(
        definePlugin({
          requires: {
            kernel: kernelService,
            ports: portService,
            session: sessionService,
            renderer: rendererService,
          },
          setup(ctx) {
            kernel = ctx.services.kernel;
            ports = ctx.services.ports;
            session = ctx.services.session;
            rendererSvc = ctx.services.renderer;
          },
        }),
      ),
    ];
    await Promise.all(installs.map((inst) => inst.whenActive()));

    try {
      const layer = rendererSvc.registerDecorationLayer('exec');
      layer.update({ nodes: [{ nodeId: nodeId('n1'), status: 'initial' }] });
      rendererSvc.subscribeDecorations(() => {
        events.push(`dec-sub:${rendererSvc.getDecorationSnapshot().revision}`);
      });

      // 1. Reentrant commit, session update, port invalidation, and decoration update inside recovery reset all drain.
      events.length = 0;
      renderer.rejectNextCommitWith = new Error('transient commit failure');
      onReset = () => {
        kernel.transact((tx) => {
          tx.nodes.add({ id: nodeId('n2'), type: 'task', position: { x: 100, y: 0 }, data: null });
        });
        session.setViewport({ x: 99, y: 0, zoom: 1 });
        ports.invalidate();
      };
      onDecoration = () => {
        layer.update({ nodes: [{ nodeId: nodeId('n2'), status: 'during-recovery' }] });
      };

      kernel.transact((tx) => {
        tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null });
      });

      expect(faults).toHaveLength(1);
      expect(renderer.deliveries.at(-1)).toBe('session:0:99:1');
      expect(renderer.decorations.at(-1)?.revision).toBe(2);
      // Latest decoration rev 2 must be delivered to the renderer before subscribeDecorations fires.
      const lastDecDeliverIndex = events.lastIndexOf('dec:2');
      const lastDecSubIndex = events.indexOf('dec-sub:2');
      expect(lastDecDeliverIndex).toBeGreaterThan(-1);
      expect(lastDecSubIndex).toBeGreaterThan(lastDecDeliverIndex);
      expect(events.filter((e) => e === 'dec-sub:2')).toHaveLength(1);
      // Both n1 (rev 1) and reentrant n2 (rev 2) plus ports generation 1 are converged in the renderer.
      expect(events).toContain('doc:reset:2:ports=1');

      // 2. Without ports.invalidate(): reentrant layer.update inside recovery updateDocument(reset) delivers the new
      // revision ONCE (no duplicate delivery from queued { type: 'decorations' }) and notifies subscribers after delivery.
      events.length = 0;
      renderer.rejectNextCommitWith = new Error('transient commit failure for dedup');
      onReset = () => {
        layer.update({ nodes: [{ nodeId: nodeId('n2'), status: 'during-reset-dedup' }] });
      };
      kernel.transact((tx) => {
        tx.nodes.add({ id: nodeId('n3'), type: 'task', position: { x: 200, y: 0 }, data: null });
      });
      expect(events.filter((e) => e === 'dec:3')).toEqual(['dec:3']);
      expect(events.indexOf('dec-sub:3')).toBeGreaterThan(events.indexOf('dec:3'));
      expect(events.filter((e) => e === 'dec-sub:3')).toHaveLength(1);

      // 3. Without ports.invalidate(): reentrant layer.update inside recovery updateDecorations drains via
      // deliverNextUpdate({ type: 'decorations' }) so rev 3 then rev 4 are both delivered before subscribers fire.
      events.length = 0;
      renderer.rejectNextCommitWith = new Error('transient commit failure for redelivery');
      onDecoration = () => {
        layer.update({ nodes: [{ nodeId: nodeId('n3'), status: 'during-update-decorations' }] });
      };
      kernel.transact((tx) => {
        tx.nodes.add({ id: nodeId('n4'), type: 'task', position: { x: 300, y: 0 }, data: null });
      });
      expect(events.filter((e) => e.startsWith('dec:'))).toEqual(['dec:3', 'dec:4']);
      expect(events.indexOf('dec-sub:4')).toBeGreaterThan(events.indexOf('dec:4'));
      expect(events.filter((e) => e.startsWith('dec-sub:'))).toEqual(['dec-sub:4']);

      // 4. If recovery itself fails (SYNC_FAILED) after a reentrant decoration update, subscribers are NOT notified.
      events.length = 0;
      renderer.rejectNextSessionWith = new Error('fatal session delivery');
      renderer.rejectNextDecorationWith = new Error('fatal recovery decoration');
      onSession = () => {
        layer.update({ nodes: [{ nodeId: nodeId('n2'), status: 'failed-recovery' }] });
      };
      session.setViewport({ x: 123, y: 0, zoom: 1 });

      expect(faults.at(-1)?.error).toMatchObject({ domain: 'plugin.renderer', code: 'SYNC_FAILED' });
      expect(events.filter((e) => e.startsWith('dec-sub:'))).toEqual([]);
    } finally {
      await host.dispose();
    }
  });

  test('subsumes faultReporter mutations into recovery reset without backwards replay or duplicate decoration delivery', async () => {
    const faults: DiagnosticFault[] = [];
    const renderer = new DecorationRecordingRenderer();
    let kernel!: KernelService;
    let session!: SessionService;
    let rendererSvc!: RendererService;
    let layer!: ReturnType<RendererService['registerDecorationLayer']>;
    let faultAction: (() => void) | undefined;

    const host = createPluginHost({
      diagnostics: {
        faultReporter(fault) {
          faults.push(fault);
          const action = faultAction;
          faultAction = undefined;
          action?.();
        },
      },
    });
    const installs = [
      host.install(kernelPlugin),
      host.install(portPlugin),
      host.install(sessionPlugin),
      host.install(createRendererPlugin(() => renderer)),
      host.install(
        definePlugin({
          requires: { kernel: kernelService, session: sessionService, renderer: rendererService },
          setup(ctx) {
            kernel = ctx.services.kernel;
            session = ctx.services.session;
            rendererSvc = ctx.services.renderer;
          },
        }),
      ),
    ];
    await Promise.all(installs.map((inst) => inst.whenActive()));

    try {
      layer = rendererSvc.registerDecorationLayer('exec');
      const notifiedRevisions: number[] = [];
      rendererSvc.subscribeDecorations(() => {
        notifiedRevisions.push(rendererSvc.getDecorationSnapshot().revision);
      });

      // 1. Recovery from deliverDecorations: faultReporter session/kernel/decoration mutations are subsumed by reset.
      renderer.deliveries.length = 0;
      renderer.decorations.length = 0;
      renderer.rejectNextDecorationWith = new Error('transient decoration fail');
      faultAction = () => {
        session.setViewport({ x: 50, y: 0, zoom: 1 });
        session.setViewport({ x: 60, y: 0, zoom: 1 });
        kernel.transact((tx) => {
          tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null });
        });
        layer.update({ nodes: [{ nodeId: nodeId('n1'), status: 'from-fault-reporter' }] });
      };

      layer.update({ nodes: [{ nodeId: nodeId('n1'), status: 'trigger' }] });

      expect(faults).toHaveLength(1);
      expect(renderer.deliveries).toEqual(['document:reset:1', 'session:0:60:1']);
      expect(renderer.decorations.map((snap) => snap.revision)).toEqual([2]);
      expect(notifiedRevisions).toEqual([2]);

      // 2. Recovery from drainUpdates (commit failure): faultReporter session mutations apply synchronously
      // and are subsumed by resetToCurrentState(true) without backwards replay.
      renderer.deliveries.length = 0;
      renderer.decorations.length = 0;
      notifiedRevisions.length = 0;
      renderer.rejectNextCommitWith = new Error('transient commit fail');
      faultAction = () => {
        session.setViewport({ x: 70, y: 0, zoom: 1 });
        session.setViewport({ x: 80, y: 0, zoom: 1 });
      };

      kernel.transact((tx) => {
        tx.nodes.add({ id: nodeId('n2'), type: 'task', position: { x: 100, y: 0 }, data: null });
      });

      expect(faults).toHaveLength(2);
      expect(renderer.deliveries).toEqual(['document:reset:2', 'session:0:80:1']);
      expect(renderer.decorations.map((snap) => snap.revision)).toEqual([2]);
      expect(notifiedRevisions).toEqual([]);
    } finally {
      await host.dispose();
    }
  });

  test('drains reentrant updates emitted during setup initial reset before activation resolves', async () => {
    const renderer = new RecordingRenderer();
    const host = createPluginHost();
    let kernel!: KernelService;
    let ports!: PortService;
    let session!: SessionService;
    const baseInstalls = [
      host.install(kernelPlugin),
      host.install(portPlugin),
      host.install(sessionPlugin),
      host.install(
        definePlugin({
          requires: { kernel: kernelService, ports: portService, session: sessionService },
          setup(ctx) {
            kernel = ctx.services.kernel;
            ports = ctx.services.ports;
            session = ctx.services.session;
          },
        }),
      ),
    ];
    await Promise.all(baseInstalls.map((inst) => inst.whenActive()));

    try {
      const n1 = nodeId('n1');
      const n2 = nodeId('n2');
      kernel.transact((tx) => {
        tx.nodes.add({ id: n1, type: 'task', position: { x: 0, y: 0 }, data: null });
      });

      let triggered = false;
      ports.register({
        id: 'reenter-during-initial-reset',
        definePorts() {
          if (!triggered) {
            triggered = true;
            session.setViewport({ x: 77, y: 0, zoom: 1 });
            kernel.transact((tx) => {
              tx.nodes.add({ id: n2, type: 'task', position: { x: 120, y: 0 }, data: null });
            });
          }
          return [];
        },
      });

      await host.install(createRendererPlugin(() => renderer)).whenActive();

      expect(renderer.deliveries).toEqual(['document:reset:1', 'session:0:0:1', 'session:0:77:1', 'document:commit:2']);
      expect(renderer.sessionIsResolvable).toBeTrue();
    } finally {
      await host.dispose();
    }
  });
});

interface ActivatedRenderer {
  readonly host: ReturnType<typeof createPluginHost>;
  readonly kernel: KernelService;
  readonly session: SessionService;
  readonly renderer: RendererService;
}

async function activateRenderer<Config>(
  plugin: ReturnType<typeof createRendererPlugin<Config>>,
  config?: Config,
  faults: DiagnosticFault[] = [],
): Promise<ActivatedRenderer> {
  let kernel: KernelService | undefined;
  let session: SessionService | undefined;
  let renderer: RendererService | undefined;
  const consumer = definePlugin({
    requires: { kernel: kernelService, session: sessionService, renderer: rendererService },
    setup(context) {
      kernel = context.services.kernel;
      session = context.services.session;
      renderer = context.services.renderer;
    },
  });
  const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
  const configArguments = (config === undefined ? [] : [config]) as RendererInstallArguments<Config>;
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(sessionPlugin),
    host.install(plugin, ...configArguments),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!kernel || !session || !renderer) throw new Error('Expected Renderer Runtime Services to activate.');
  return { host, kernel, session, renderer };
}

type RendererInstallArguments<Config> = undefined extends Config ? [config?: Config] : [config: Config];

class RecordingRenderer implements CanvasRenderer {
  readonly deliveries: string[] = [];
  readonly controls: string[] = [];
  readonly inputListeners: RendererInputListener[] = [];
  readonly projectionListeners: Array<() => void> = [];
  readonly dispositionListeners: RendererInputDispositionListener[] = [];
  readonly interactions: Array<InteractionProjection | null> = [];
  disposeCalls = 0;
  projectionUnsubscribes = 0;
  hit: HitResult | null = null;
  overlay: OverlayGeometry | null = null;
  projectionSnapshot: RendererProjectionSnapshot = Object.freeze({
    viewport: Object.freeze({ x: 0, y: 0, zoom: 1 }),
    targetSize: Object.freeze({ width: 800, height: 600 }),
    visibleWorldRect: Object.freeze({ x: 0, y: 0, width: 800, height: 600 }),
    documentRevision: 0,
    interactive: false,
  });
  rejectNextCommitAsOutOfSync = false;
  rejectNextCommitWith: unknown;
  rejectNextResetWith: unknown;
  rejectNextSessionWith: unknown;
  rejectNextInteractionWith: unknown;
  enforceStrictResetSession = false;
  throwOnDisposedUpdateInteraction = false;
  sessionIsResolvable = true;
  #view: CanvasView | undefined;
  #session: SessionSnapshot | undefined;
  #disposed = false;

  updateDocument(update: RendererDocumentUpdate): void {
    if (update.type === 'reset' && this.rejectNextResetWith !== undefined) {
      const error = this.rejectNextResetWith;
      this.rejectNextResetWith = undefined;
      throw error;
    }
    if (update.type === 'commit' && this.rejectNextCommitWith !== undefined) {
      const error = this.rejectNextCommitWith;
      this.rejectNextCommitWith = undefined;
      throw error;
    }
    if (update.type === 'commit' && this.rejectNextCommitAsOutOfSync) {
      this.rejectNextCommitAsOutOfSync = false;
      throw new RendererError('DOCUMENT_OUT_OF_SYNC', 'test gap');
    }
    const nextView = update.type === 'reset' ? update.view : update.commit.after;
    if (update.type === 'reset' && this.enforceStrictResetSession && this.#session) {
      const resolvable =
        this.#session.selection.nodeIds.every((id) => nextView.query.getNode(id) !== undefined) &&
        this.#session.selection.edgeIds.every((id) => nextView.query.getEdge(id) !== undefined);
      if (!resolvable) {
        throw new RendererError('INVALID_SESSION_SNAPSHOT', 'Accepted Session references removed entity on reset.');
      }
    }
    this.#view = nextView;
    const revision = this.#view.snapshot.revision;
    this.deliveries.push(`document:${update.type}:${revision}`);
  }

  updateSession(snapshot: SessionSnapshot): void {
    if (this.rejectNextSessionWith !== undefined) {
      const error = this.rejectNextSessionWith;
      this.rejectNextSessionWith = undefined;
      throw error;
    }
    const view = this.#view;
    if (!view) throw new Error('Expected Document before Session.');
    const resolvable =
      snapshot.selection.nodeIds.every((id) => view.query.getNode(id) !== undefined) &&
      snapshot.selection.edgeIds.every((id) => view.query.getEdge(id) !== undefined);
    this.sessionIsResolvable &&= resolvable;
    if (this.enforceStrictResetSession && !resolvable) {
      throw new RendererError('INVALID_SESSION_SNAPSHOT', 'Session references missing entity.');
    }
    this.#session = snapshot;
    this.deliveries.push(
      `session:${snapshot.selection.nodeIds.length}:${snapshot.viewport.x}:${snapshot.viewport.zoom}`,
    );
  }

  updateInteraction(projection: InteractionProjection | null): void {
    if (this.rejectNextInteractionWith !== undefined) {
      const error = this.rejectNextInteractionWith;
      this.rejectNextInteractionWith = undefined;
      throw error;
    }
    if (this.#disposed && this.throwOnDisposedUpdateInteraction) {
      throw new RendererError('RENDERER_DISPOSED', 'Renderer has been disposed.');
    }
    this.interactions.push(projection);
  }

  getProjectionSnapshot(): RendererProjectionSnapshot {
    return this.projectionSnapshot;
  }

  subscribeProjection(listener: () => void): () => void {
    this.projectionListeners.push(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.projectionUnsubscribes += 1;
      const index = this.projectionListeners.indexOf(listener);
      if (index >= 0) this.projectionListeners.splice(index, 1);
    };
  }

  emitProjection(): void {
    for (const listener of Array.from(this.projectionListeners)) listener();
  }

  resolveOverlayGeometry(_target: OverlayAnchorTarget): OverlayGeometry | null {
    return this.overlay;
  }

  subscribeInput(listener: RendererInputListener, decideDisposition?: RendererInputDispositionListener): () => void {
    this.inputListeners.push(listener);
    if (decideDisposition) this.dispositionListeners.push(decideDisposition);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const index = this.inputListeners.indexOf(listener);
      if (index >= 0) this.inputListeners.splice(index, 1);
      if (decideDisposition) {
        const dispositionIndex = this.dispositionListeners.indexOf(decideDisposition);
        if (dispositionIndex >= 0) this.dispositionListeners.splice(dispositionIndex, 1);
      }
    };
  }

  emit(input: RendererInput) {
    let disposition;
    for (const decide of Array.from(this.dispositionListeners)) disposition = decide(input) ?? disposition;
    for (const listener of Array.from(this.inputListeners)) listener(input);
    return disposition;
  }

  hitTest(_point: ScreenPoint): HitResult | null {
    return this.hit;
  }

  capturePointer(pointerId: number): void {
    this.controls.push(`capture:${pointerId}`);
  }

  releasePointer(pointerId: number): void {
    this.controls.push(`release:${pointerId}`);
  }

  focus(): void {
    this.controls.push('focus');
  }

  async dispose(): Promise<void> {
    this.#disposed = true;
    this.disposeCalls += 1;
    this.inputListeners.length = 0;
    this.projectionListeners.length = 0;
    this.dispositionListeners.length = 0;
  }
}

class CursorRecordingRenderer extends RecordingRenderer {
  readonly cursors: RendererCursor[] = [];

  setCursor(cursor: RendererCursor): void {
    this.cursors.push(cursor);
  }
}

class DecorationRecordingRenderer extends RecordingRenderer {
  readonly decorations: DecorationSnapshot[] = [];
  rejectNextDecorationWith: unknown;

  updateDecorations(snapshot: DecorationSnapshot): void {
    if (this.rejectNextDecorationWith !== undefined) {
      const error = this.rejectNextDecorationWith;
      this.rejectNextDecorationWith = undefined;
      throw error;
    }
    this.decorations.push(snapshot);
  }
}

function createPointerInput(type: 'pointer.down' | 'pointer.move'): RendererInput {
  return {
    type,
    pointerId: 7,
    pointerType: 'mouse',
    screenPoint: { x: 10, y: 20 },
    worldPoint: { x: 5, y: 10 },
    button: type === 'pointer.down' ? 'primary' : null,
    pressedButtons: ['primary'],
    modifiers: { alt: false, control: false, meta: false, shift: false },
  };
}
