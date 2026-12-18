import { describe, expect, test } from 'bun:test';

import type { DiagnosticEvent, DiagnosticFault } from '@nodebraid/diagnostics';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import { edgeId, nodeId, type CanvasEdge, type CanvasNode, type Point } from '@nodebraid/kernel';
import { commandPlugin, commandService, defineCommand, type CommandService } from '@nodebraid/plugin-command';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { nodeEditingPlugin } from '@nodebraid/plugin-node-editing';
import { createPortContributionPlugin, portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService, type Viewport } from '@nodebraid/plugin-session';
import type {
  CanvasRenderer,
  HitResult,
  InputDisposition,
  InputModifiers,
  KeyboardInput,
  PointerButton,
  PointerInput,
  PointerType,
  RendererInput,
  RendererInputDispositionListener,
  RendererInputListener,
  ScreenPoint,
  WheelInput,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  connectionFeedbackService,
  createEdgeCommand,
  defineInteractionShortcut,
  deleteSelectionCommand,
  interactionDiagnosticEvents,
  interactionModeService,
  interactionPlugin,
  interactionShortcutService,
  interactionToolService,
  moveNodesCommand,
  nodePlacementService,
  type ConnectionFeedbackService,
  type InteractionConfig,
  type InteractionMode,
  type InteractionModeService,
  type InteractionShortcutService,
  type InteractionToolService,
  type NodePlacementService,
} from '../src';

const alphaId = nodeId('alpha');
const betaId = nodeId('beta');
const gammaId = nodeId('gamma');
const abId = edgeId('edge-ab');

const noModifiers: InputModifiers = Object.freeze({ alt: false, control: false, meta: false, shift: false });
const shiftModifiers: InputModifiers = Object.freeze({ alt: false, control: false, meta: false, shift: true });
const ctrlModifiers: InputModifiers = Object.freeze({ alt: false, control: true, meta: false, shift: false });

describe('interactionModeService lifecycle and validation', () => {
  test('defaults to edit, preserves SessionSnapshot shape, supports subscribe/set, and isolates faults', async () => {
    const f = await activateFixture();
    try {
      expect(f.mode.getSnapshot()).toBe('edit');
      expect(Object.keys(f.session.getSnapshot()).sort()).toEqual(['selection', 'viewport']);

      const observed: InteractionMode[] = [];
      const unsubscribe = f.mode.subscribe(() => {
        observed.push(f.mode.getSnapshot());
      });
      const faultError = new Error('mode listener boom');
      f.mode.subscribe(() => {
        throw faultError;
      });
      const secondObserved: InteractionMode[] = [];
      f.mode.subscribe(() => {
        secondObserved.push(f.mode.getSnapshot());
      });

      // Setting the same value is a no-op.
      f.mode.set('edit');
      expect(observed).toEqual([]);
      expect(f.faults).toEqual([]);

      f.mode.set('read-only');
      expect(f.mode.getSnapshot()).toBe('read-only');
      expect(observed).toEqual(['read-only']);
      expect(secondObserved).toEqual(['read-only']);
      expect(f.faults).toHaveLength(1);
      expect(f.faults[0]?.event.name).toBe(interactionDiagnosticEvents.modeFault);
      expect(f.faults[0]?.error).toBe(faultError);

      // Re-setting same value does not re-notify.
      f.mode.set('read-only');
      expect(observed).toEqual(['read-only']);

      unsubscribe();
      f.mode.set('edit');
      expect(f.mode.getSnapshot()).toBe('edit');
      expect(observed).toEqual(['read-only']);
      expect(secondObserved).toEqual(['read-only', 'edit']);
    } finally {
      await f.host.dispose();
    }
  });

  test('initializes from InteractionConfig.mode and linearizes re-entrant set calls breadth-first', async () => {
    const f = await activateFixture({ mode: 'read-only' });
    try {
      expect(f.mode.getSnapshot()).toBe('read-only');

      const log: string[] = [];
      let triggered = false;
      f.mode.subscribe(() => {
        const current = f.mode.getSnapshot();
        log.push(`first:${current}`);
        if (!triggered && current === 'edit') {
          triggered = true;
          f.mode.set('read-only');
        }
      });
      f.mode.subscribe(() => {
        log.push(`second:${f.mode.getSnapshot()}`);
      });

      f.mode.set('edit');
      expect(f.mode.getSnapshot()).toBe('read-only');
      expect(log).toEqual(['first:edit', 'second:edit', 'first:read-only', 'second:read-only']);
    } finally {
      await f.host.dispose();
    }
  });

  test('rejects invalid mode values and non-function subscribers without mutating state', async () => {
    const f = await activateFixture();
    try {
      const notifications: InteractionMode[] = [];
      f.mode.subscribe(() => notifications.push(f.mode.getSnapshot()));

      for (const invalid of ['readonly', 'view', '', null, undefined, true, 0, {}]) {
        expect(() => f.mode.set(invalid as InteractionMode)).toThrow(
          expect.objectContaining({ domain: 'interaction', code: 'INVALID_INTERACTION_MODE' }),
        );
      }
      expect(f.mode.getSnapshot()).toBe('edit');
      expect(notifications).toEqual([]);

      expect(() => f.mode.subscribe(null as never)).toThrow(TypeError);
    } finally {
      await f.host.dispose();
    }
  });

  test('disposed service rejects getSnapshot, subscribe, and set with INTERACTION_MODE_DISPOSED', async () => {
    const f = await activateFixture({ mode: 'read-only' });
    const mode = f.mode;
    let notifications = 0;
    mode.subscribe(() => {
      notifications += 1;
    });

    await f.interaction.dispose();

    expect(() => mode.getSnapshot()).toThrow(
      expect.objectContaining({ domain: 'interaction', code: 'INTERACTION_MODE_DISPOSED' }),
    );
    expect(() => mode.subscribe(() => {})).toThrow(
      expect.objectContaining({ domain: 'interaction', code: 'INTERACTION_MODE_DISPOSED' }),
    );
    expect(() => mode.set('edit')).toThrow(
      expect.objectContaining({ domain: 'interaction', code: 'INTERACTION_MODE_DISPOSED' }),
    );
    expect(notifications).toBe(0);
    await f.host.dispose();
  });
});

describe('read-only mode allowed interactions and programmatic writes (AC 1)', () => {
  test('allows pan, wheel zoom, click/shift-select/box-selection, Ctrl/Cmd+A, allowInReadOnly shortcuts, and programmatic writes', async () => {
    const f = await activateFixture({ mode: 'read-only', touchGestures: true });
    try {
      // 1. Click node -> selects without inputRejected.
      f.renderer.nextHit = (worldPoint) => ({ type: 'node', nodeId: alphaId, worldPoint });
      f.renderer.pointer('pointer.down', { x: 100, y: 100 });
      f.renderer.pointer('pointer.up', { x: 100, y: 100 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [alphaId], edgeIds: [] });

      // 2. Shift+click second node -> additive selection.
      f.renderer.nextHit = (worldPoint) => ({ type: 'node', nodeId: betaId, worldPoint });
      f.renderer.pointer('pointer.down', { x: 300, y: 100 }, { modifiers: shiftModifiers });
      f.renderer.pointer('pointer.up', { x: 300, y: 100 }, { modifiers: shiftModifiers });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [alphaId, betaId], edgeIds: [] });

      // 3. Click already-selected node inside multi-selection without dragging -> collapses selection.
      f.renderer.nextHit = (worldPoint) => ({ type: 'node', nodeId: alphaId, worldPoint });
      f.renderer.pointer('pointer.down', { x: 100, y: 100 });
      f.renderer.pointer('pointer.up', { x: 100, y: 100 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [alphaId], edgeIds: [] });

      // 4. Click edge -> selects edge.
      f.renderer.nextHit = (worldPoint) => ({ type: 'edge', edgeId: abId, worldPoint });
      f.renderer.pointer('pointer.down', { x: 200, y: 120 });
      f.renderer.pointer('pointer.up', { x: 200, y: 120 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [abId] });

      // 5. Box selection across empty canvas selects intersecting nodes.
      f.renderer.nextHit = (worldPoint) => ({ type: 'canvas', worldPoint });
      f.renderer.pointer('pointer.down', { x: 50, y: 50 });
      f.renderer.pointer('pointer.move', { x: 350, y: 200 });
      expect(f.renderer.projections.at(-1)?.type).toBe('box-selection');
      f.renderer.pointer('pointer.up', { x: 350, y: 200 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [alphaId, betaId], edgeIds: [] });

      // 6. Ctrl+A selects all nodes.
      const selectAllDisp = f.renderer.key('KeyA', { key: 'a', modifiers: ctrlModifiers });
      expect(selectAllDisp).toEqual({ defaultAction: 'prevent' });
      await nextTask();
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [alphaId, betaId, gammaId], edgeIds: [] });

      // 7. Auxiliary button pan AND Space+primary pan update viewport.
      f.renderer.pointer('pointer.down', { x: 100, y: 100 }, { button: 'auxiliary' });
      f.renderer.pointer('pointer.move', { x: 140, y: 130 }, { button: null });
      expect(f.renderer.projections.at(-1)?.type).toBe('viewport-pan');
      f.renderer.pointer('pointer.up', { x: 140, y: 130 }, { button: 'auxiliary' });
      expect(f.session.getSnapshot().viewport).toEqual({ x: 40, y: 30, zoom: 1 });

      f.renderer.key('Space', { key: ' ', type: 'key.down' });
      f.renderer.pointer('pointer.down', { x: 100, y: 100 });
      f.renderer.pointer('pointer.move', { x: 120, y: 110 });
      f.renderer.pointer('pointer.up', { x: 120, y: 110 });
      f.renderer.key('Space', { key: ' ', type: 'key.up' });
      expect(f.session.getSnapshot().viewport).toEqual({ x: 60, y: 40, zoom: 1 });

      // 8. Wheel zoom updates viewport.
      f.renderer.wheel({ x: 200, y: 200 }, -100);
      expect(f.session.getSnapshot().viewport.zoom).toBeGreaterThan(1);

      // 9. Shortcut marked allowInReadOnly: true executes in read-only mode.
      let readOnlySafeRuns = 0;
      const safeCommand = defineCommand<void, void>('test.read-only-safe');
      const cmdReg = f.commands.register(safeCommand, () => {
        readOnlySafeRuns += 1;
      });
      const scReg = f.shortcuts.register({
        shortcut: defineInteractionShortcut({ code: 'KeyR', modifierAlternatives: [noModifiers] }),
        command: safeCommand,
        allowInReadOnly: true,
      });
      expect(f.renderer.key('KeyR', { key: 'r' })).toEqual({ defaultAction: 'prevent' });
      await nextTask();
      expect(readOnlySafeRuns).toBe(1);
      await scReg.dispose();
      await cmdReg.dispose();

      // Verify zero inputRejected events occurred across all allowed interactions.
      expect(f.events.filter((event) => event.name === interactionDiagnosticEvents.inputRejected)).toEqual([]);

      // 10. Programmatic kernel.transact and commands.execute remain allowed in read-only mode.
      const beforeRev = f.kernel.read().snapshot.revision;
      f.kernel.transact((tx) => {
        const current = tx.query.getNode(alphaId)!;
        tx.nodes.replace(alphaId, { ...current, position: { x: 111, y: 112 } });
      });
      expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 111, y: 112 });
      expect(f.kernel.read().snapshot.revision).toBe(beforeRev + 1);

      await f.commands.execute(moveNodesCommand, {
        moves: [{ nodeId: alphaId, basePosition: { x: 111, y: 112 }, position: { x: 120, y: 125 } }],
      });
      expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual({ x: 120, y: 125 });

      const newEdge: CanvasEdge = {
        id: edgeId('prog-edge'),
        type: 'flow',
        source: { nodeId: betaId, portId: 'out' },
        target: { nodeId: gammaId, portId: 'in' },
        data: null,
      };
      await f.commands.execute(createEdgeCommand, {
        edge: newEdge,
        source: { nodeId: betaId, portId: 'out', role: 'source' },
        target: { nodeId: gammaId, portId: 'in', role: 'target' },
      });
      expect(f.kernel.read().query.getEdge(newEdge.id)).toBeDefined();

      await f.commands.execute(deleteSelectionCommand, {
        selection: { nodeIds: [], edgeIds: [newEdge.id] },
        evidence: f.kernel.read().snapshot,
      });
      expect(f.kernel.read().query.getEdge(newEdge.id)).toBeUndefined();
    } finally {
      await f.host.dispose();
    }
  });
});

describe('read-only mode blocks write interactions, shortcuts, and placement (AC 2)', () => {
  test('blocks node drag, connection, edge reconnection, Delete, write shortcuts, and nodePlacementService.begin', async () => {
    const f = await activateFixture({ mode: 'read-only' });
    try {
      const initialRev = f.kernel.read().snapshot.revision;
      const initialAlphaPos = f.kernel.read().query.getNode(alphaId)!.position;

      // 1. Node drag is blocked after dragThreshold, emits inputRejected once per attempt, keeps selection & position.
      f.renderer.nextHit = (worldPoint) => ({ type: 'node', nodeId: alphaId, worldPoint });
      f.renderer.pointer('pointer.down', { x: 100, y: 100 });
      f.renderer.pointer('pointer.move', { x: 102, y: 100 }); // below threshold (4)
      expect(f.events.filter((e) => e.name === interactionDiagnosticEvents.inputRejected)).toEqual([]);
      f.renderer.pointer('pointer.move', { x: 140, y: 130 }); // past threshold
      f.renderer.pointer('pointer.move', { x: 160, y: 150 }); // further move must not duplicate event
      f.renderer.pointer('pointer.up', { x: 160, y: 150 });
      await nextTask();

      expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual(initialAlphaPos);
      expect(f.kernel.read().snapshot.revision).toBe(initialRev);
      expect(f.renderer.projections).toEqual([]);
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [alphaId], edgeIds: [] });
      expect(f.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.inputRejected,
        level: 'info',
        attributes: { inputType: 'pointer.move', gestureType: 'node-drag', reason: 'read-only' },
      });
      expect(f.events.filter((e) => e.name === interactionDiagnosticEvents.inputRejected)).toHaveLength(1);

      // 2. Connection start from source port/anchor is blocked on pointer.down.
      f.renderer.nextHit = (worldPoint) => ({
        type: 'port',
        nodeId: alphaId,
        portId: 'out',
        role: 'source',
        worldPoint,
      });
      f.renderer.pointer('pointer.down', { x: 180, y: 120 }, { pointerId: 2 });
      f.renderer.pointer('pointer.move', { x: 260, y: 120 }, { pointerId: 2 });
      f.renderer.pointer('pointer.up', { x: 260, y: 120 }, { pointerId: 2 });
      await nextTask();

      expect(f.renderer.captured.has(2)).toBeFalse();
      expect(f.renderer.projections).toEqual([]);
      expect(f.feedback.getSnapshot()).toEqual({ type: 'idle' });
      expect(f.kernel.read().snapshot.edges).toHaveLength(1);
      expect(f.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.inputRejected,
        level: 'info',
        attributes: { inputType: 'pointer.down', gestureType: 'connection', reason: 'read-only' },
      });

      // Space+drag starting on source port STILL pans in read-only mode!
      f.renderer.key('Space', { key: ' ', type: 'key.down' });
      f.renderer.pointer('pointer.down', { x: 180, y: 120 }, { pointerId: 3 });
      f.renderer.pointer('pointer.move', { x: 200, y: 120 }, { pointerId: 3 });
      f.renderer.pointer('pointer.up', { x: 200, y: 120 }, { pointerId: 3 });
      f.renderer.key('Space', { key: ' ', type: 'key.up' });
      expect(f.session.getSnapshot().viewport).toEqual({ x: 20, y: 0, zoom: 1 });
      f.session.setViewport({ x: 0, y: 0, zoom: 1 });

      // 3. Edge reconnection start from edge-endpoint handle is blocked on pointer.down.
      f.renderer.nextHit = (worldPoint) => ({
        type: 'edge-endpoint',
        edgeId: abId,
        endpoint: 'target',
        worldPoint,
      });
      f.renderer.pointer('pointer.down', { x: 280, y: 120 }, { pointerId: 4 });
      f.renderer.pointer('pointer.move', { x: 480, y: 120 }, { pointerId: 4 });
      f.renderer.pointer('pointer.up', { x: 480, y: 120 }, { pointerId: 4 });
      await nextTask();

      expect(f.renderer.captured.has(4)).toBeFalse();
      expect(f.kernel.read().query.getEdge(abId)?.target).toEqual({ nodeId: betaId, portId: 'in' });
      expect(f.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.inputRejected,
        level: 'info',
        attributes: { inputType: 'pointer.down', gestureType: 'edge-reconnection', reason: 'read-only' },
      });

      // 4. Delete key is blocked and does not remove selected node.
      f.session.setSelection({ nodeIds: [alphaId], edgeIds: [] });
      f.renderer.key('Delete', { key: 'Delete' });
      await nextTask();
      expect(f.kernel.read().query.getNode(alphaId)).toBeDefined();
      expect(f.kernel.read().snapshot.revision).toBe(initialRev);
      expect(f.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.inputRejected,
        level: 'info',
        attributes: { inputType: 'key.down', reason: 'read-only' },
      });

      // 5. Default shortcut (allowInReadOnly omitted) and explicit allowInReadOnly: false are blocked while preventing default.
      let writeRuns = 0;
      let explicitFalseRuns = 0;
      const writeCmd = defineCommand<void, void>('test.write-shortcut');
      const explicitFalseCmd = defineCommand<void, void>('test.explicit-false-shortcut');
      const r1 = f.commands.register(writeCmd, () => {
        writeRuns += 1;
      });
      const r2 = f.commands.register(explicitFalseCmd, () => {
        explicitFalseRuns += 1;
      });
      const s1 = f.shortcuts.register({
        shortcut: defineInteractionShortcut({ code: 'ArrowRight', modifierAlternatives: [noModifiers] }),
        command: writeCmd,
      });
      const s2 = f.shortcuts.register({
        shortcut: defineInteractionShortcut({ code: 'KeyD', modifierAlternatives: [ctrlModifiers] }),
        command: explicitFalseCmd,
        allowInReadOnly: false,
      });

      expect(f.renderer.decideKey('ArrowRight')).toEqual({ defaultAction: 'prevent' });
      expect(f.renderer.key('ArrowRight')).toEqual({ defaultAction: 'prevent' });
      expect(f.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.inputRejected,
        level: 'info',
        attributes: { inputType: 'key.down', commandId: writeCmd.id, reason: 'read-only' },
      });

      expect(f.renderer.decideKey('KeyD', { modifiers: ctrlModifiers })).toEqual({ defaultAction: 'prevent' });
      expect(f.renderer.key('KeyD', { key: 'd', modifiers: ctrlModifiers })).toEqual({ defaultAction: 'prevent' });
      expect(f.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.inputRejected,
        level: 'info',
        attributes: { inputType: 'key.down', commandId: explicitFalseCmd.id, reason: 'read-only' },
      });
      await nextTask();
      expect(writeRuns).toBe(0);
      expect(explicitFalseRuns).toBe(0);

      // 6. nodePlacementService.begin throws InteractionError('READ_ONLY') in read-only mode.
      expect(() => f.placement.begin(({ worldPoint }) => makeNode('placed-1', worldPoint))).toThrow(
        expect.objectContaining({ domain: 'interaction', code: 'READ_ONLY' }),
      );
      // Invalid materializer still fails boundary validation first.
      expect(() => f.placement.begin(null as never)).toThrow(
        expect.objectContaining({ domain: 'interaction', code: 'INVALID_NODE_PLACEMENT' }),
      );

      // Switching back to edit restores write shortcuts, dragging, Delete, and placement!
      f.mode.set('edit');
      expect(f.renderer.key('ArrowRight')).toEqual({ defaultAction: 'prevent' });
      expect(f.renderer.key('KeyD', { key: 'd', modifiers: ctrlModifiers })).toEqual({ defaultAction: 'prevent' });
      await nextTask();
      expect(writeRuns).toBe(1);
      expect(explicitFalseRuns).toBe(1);

      await s1.dispose();
      await s2.dispose();
      await r1.dispose();
      await r2.dispose();
    } finally {
      await f.host.dispose();
    }
  });

  test('validates InteractionShortcutBinding.allowInReadOnly strictly as optional boolean with single read', async () => {
    const f = await activateFixture();
    try {
      const cmd = defineCommand<void, void>('test.validate-flag');
      const shortcut = defineInteractionShortcut({ code: 'KeyK', modifierAlternatives: [noModifiers] });

      for (const invalid of ['true', 1, 0, null, {}]) {
        expect(() =>
          f.shortcuts.register({
            shortcut,
            command: cmd,
            allowInReadOnly: invalid as never,
          }),
        ).toThrow(expect.objectContaining({ domain: 'interaction', code: 'INVALID_SHORTCUT' }));
      }

      let reads = 0;
      const binding = {
        shortcut,
        command: cmd,
        get allowInReadOnly() {
          reads += 1;
          return reads === 1 ? true : false;
        },
      };
      const reg = f.shortcuts.register(binding);
      expect(reads).toBe(1);
      await reg.dispose();
    } finally {
      await f.host.dispose();
    }
  });

  test('nodePlacementService.begin rejects READ_ONLY without cancelling an active custom tool', async () => {
    const f = await activateFixture({ mode: 'read-only' });
    try {
      let cancelCalls = 0;
      const toolReg = f.tools.register({
        id: 'read-only-lasso',
        onCancel() {
          cancelCalls += 1;
        },
      });
      f.tools.setActiveTool('read-only-lasso');

      expect(() => f.placement.begin(({ worldPoint }) => makeNode('p1', worldPoint))).toThrow(
        expect.objectContaining({ domain: 'interaction', code: 'READ_ONLY' }),
      );
      expect(cancelCalls).toBe(0);
      expect(f.tools.getSnapshot().activeToolId).toBe('read-only-lasso');
      toolReg.dispose();
    } finally {
      await f.host.dispose();
    }
  });
});

describe('mid-gesture edit -> read-only transition (AC 3)', () => {
  test('cancels active node-drag (and pre-threshold node-drag), clears projection, and releases pointer', async () => {
    const f = await activateFixture();
    try {
      const initialPos = f.kernel.read().query.getNode(alphaId)!.position;
      f.renderer.nextHit = (worldPoint) => ({ type: 'node', nodeId: alphaId, worldPoint });

      // Active drag past threshold
      f.renderer.pointer('pointer.down', { x: 100, y: 100 }, { pointerId: 11 });
      f.renderer.pointer('pointer.move', { x: 140, y: 130 }, { pointerId: 11 });
      expect(f.renderer.projections.at(-1)?.type).toBe('node-drag');
      expect(f.renderer.captured.has(11)).toBeTrue();

      f.mode.set('read-only');

      expect(f.renderer.projections.at(-1)).toBeNull();
      expect(f.renderer.captured.has(11)).toBeFalse();
      expect(f.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.gestureCancelled,
        attributes: { gestureType: 'node-drag', reason: 'read-only' },
      });

      // Finishing pointer sequence does NOT commit movement.
      f.renderer.pointer('pointer.move', { x: 180, y: 170 }, { pointerId: 11 });
      f.renderer.pointer('pointer.up', { x: 180, y: 170 }, { pointerId: 11 });
      await nextTask();
      expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual(initialPos);

      // Pre-threshold node-drag also cancels cleanly when switching to read-only.
      f.mode.set('edit');
      f.renderer.pointer('pointer.down', { x: 100, y: 100 }, { pointerId: 12 });
      expect(f.renderer.captured.has(12)).toBeTrue();
      f.mode.set('read-only');
      expect(f.renderer.captured.has(12)).toBeFalse();
      f.renderer.pointer('pointer.move', { x: 200, y: 200 }, { pointerId: 12 });
      f.renderer.pointer('pointer.up', { x: 200, y: 200 }, { pointerId: 12 });
      await nextTask();
      expect(f.kernel.read().query.getNode(alphaId)?.position).toEqual(initialPos);
    } finally {
      await f.host.dispose();
    }
  });

  test('cancels active connection gesture, clears projection/feedback, and releases pointer', async () => {
    const f = await activateFixture();
    try {
      f.renderer.nextHit = (worldPoint) => ({
        type: 'port',
        nodeId: alphaId,
        portId: 'out',
        role: 'source',
        worldPoint,
      });
      f.renderer.pointer('pointer.down', { x: 180, y: 120 }, { pointerId: 21 });
      expect(f.renderer.projections.at(-1)?.type).toBe('connection-preview');
      expect(f.feedback.getSnapshot().type).toBe('preview');
      expect(f.renderer.captured.has(21)).toBeTrue();

      f.mode.set('read-only');

      expect(f.renderer.projections.at(-1)).toBeNull();
      expect(f.feedback.getSnapshot()).toEqual({ type: 'idle' });
      expect(f.renderer.captured.has(21)).toBeFalse();
      expect(f.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.gestureCancelled,
        attributes: { gestureType: 'connection', reason: 'read-only' },
      });

      // Releasing on valid target port does NOT create an edge.
      f.renderer.nextHit = (worldPoint) => ({
        type: 'port',
        nodeId: gammaId,
        portId: 'in',
        role: 'target',
        worldPoint,
      });
      f.renderer.pointer('pointer.up', { x: 500, y: 120 }, { pointerId: 21 });
      await nextTask();
      expect(f.kernel.read().snapshot.edges).toHaveLength(1);
    } finally {
      await f.host.dispose();
    }
  });

  test('cancels active edge-reconnection gesture, clears projection/feedback, and releases pointer', async () => {
    const f = await activateFixture();
    try {
      f.renderer.nextHit = (worldPoint) => ({
        type: 'edge-endpoint',
        edgeId: abId,
        endpoint: 'target',
        worldPoint,
      });
      f.renderer.pointer('pointer.down', { x: 280, y: 120 }, { pointerId: 31 });
      expect(f.renderer.projections.at(-1)?.type).toBe('edge-reconnection');
      expect(f.feedback.getSnapshot().type).toBe('preview');
      expect(f.renderer.captured.has(31)).toBeTrue();

      f.mode.set('read-only');

      expect(f.renderer.projections.at(-1)).toBeNull();
      expect(f.feedback.getSnapshot()).toEqual({ type: 'idle' });
      expect(f.renderer.captured.has(31)).toBeFalse();
      expect(f.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.gestureCancelled,
        attributes: { gestureType: 'edge-reconnection', reason: 'read-only' },
      });

      // Releasing on valid target port does NOT reconnect the edge.
      f.renderer.nextHit = (worldPoint) => ({
        type: 'port',
        nodeId: gammaId,
        portId: 'in',
        role: 'target',
        worldPoint,
      });
      f.renderer.pointer('pointer.up', { x: 500, y: 120 }, { pointerId: 31 });
      await nextTask();
      expect(f.kernel.read().query.getEdge(abId)?.target).toEqual({ nodeId: betaId, portId: 'in' });
    } finally {
      await f.host.dispose();
    }
  });

  test('cancels armed node placement and in-flight node-placement pointer gesture', async () => {
    const f = await activateFixture();
    try {
      // Case A: armed placement without pointer down yet
      const armed = f.placement.begin(({ worldPoint }) => makeNode('armed-node', worldPoint));
      f.mode.set('read-only');
      await expect(armed.result).resolves.toEqual({ type: 'cancelled' });

      // Clicking canvas afterwards does not place a node.
      f.renderer.nextHit = (worldPoint) => ({ type: 'canvas', worldPoint });
      f.renderer.pointer('pointer.down', { x: 20, y: 20 });
      f.renderer.pointer('pointer.up', { x: 20, y: 20 });
      await nextTask();
      expect(f.kernel.read().snapshot.nodes).toHaveLength(3);

      // Case B: pointer down already started node-placement gesture
      f.mode.set('edit');
      const activePlacement = f.placement.begin(({ worldPoint }) => makeNode('active-node', worldPoint));
      f.renderer.pointer('pointer.down', { x: 20, y: 20 }, { pointerId: 41 });
      expect(f.renderer.captured.has(41)).toBeTrue();

      f.mode.set('read-only');

      expect(f.renderer.captured.has(41)).toBeFalse();
      await expect(activePlacement.result).resolves.toEqual({ type: 'cancelled' });
      expect(f.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.gestureCancelled,
        attributes: { gestureType: 'node-placement', reason: 'read-only' },
      });
      f.renderer.pointer('pointer.up', { x: 20, y: 20 }, { pointerId: 41 });
      await nextTask();
      expect(f.kernel.read().snapshot.nodes).toHaveLength(3);
    } finally {
      await f.host.dispose();
    }
  });

  test('preserves in-flight viewport-pan (while still cancelling armed placement) and preserves box-selection', async () => {
    const f = await activateFixture();
    try {
      // 1. Arm placement AND start Space+drag pan simultaneously, then switch to read-only.
      const armed = f.placement.begin(({ worldPoint }) => makeNode('pan-armed', worldPoint));
      f.renderer.nextHit = (worldPoint) => ({ type: 'canvas', worldPoint });
      f.renderer.key('Space', { key: ' ', type: 'key.down' });
      f.renderer.pointer('pointer.down', { x: 100, y: 100 }, { pointerId: 51 });
      f.renderer.pointer('pointer.move', { x: 130, y: 120 }, { pointerId: 51 });
      expect(f.renderer.projections.at(-1)?.type).toBe('viewport-pan');
      expect(f.renderer.captured.has(51)).toBeTrue();

      f.mode.set('read-only');

      // Armed placement is cancelled, while viewport-pan continues uninterrupted!
      await expect(armed.result).resolves.toEqual({ type: 'cancelled' });
      expect(f.renderer.captured.has(51)).toBeTrue();
      expect(f.renderer.projections.at(-1)?.type).toBe('viewport-pan');

      f.renderer.pointer('pointer.move', { x: 160, y: 150 }, { pointerId: 51 });
      f.renderer.pointer('pointer.up', { x: 160, y: 150 }, { pointerId: 51 });
      f.renderer.key('Space', { key: ' ', type: 'key.up' });
      expect(f.session.getSnapshot().viewport).toEqual({ x: 60, y: 50, zoom: 1 });

      // Reset viewport and switch back to edit to test box-selection preservation.
      f.session.setViewport({ x: 0, y: 0, zoom: 1 });
      f.mode.set('edit');
      f.session.setSelection({ nodeIds: [], edgeIds: [] });

      // 2. Start box-selection in edit mode, switch to read-only mid-gesture, then complete it.
      f.renderer.nextHit = (worldPoint) => ({ type: 'canvas', worldPoint });
      f.renderer.pointer('pointer.down', { x: 50, y: 50 }, { pointerId: 61 });
      f.renderer.pointer('pointer.move', { x: 200, y: 180 }, { pointerId: 61 });
      expect(f.renderer.projections.at(-1)?.type).toBe('box-selection');
      expect(f.renderer.captured.has(61)).toBeTrue();

      f.mode.set('read-only');

      expect(f.renderer.captured.has(61)).toBeTrue();
      expect(f.renderer.projections.at(-1)?.type).toBe('box-selection');

      f.renderer.pointer('pointer.move', { x: 350, y: 200 }, { pointerId: 61 });
      f.renderer.pointer('pointer.up', { x: 350, y: 200 }, { pointerId: 61 });
      expect(f.session.getSnapshot().selection).toEqual({ nodeIds: [alphaId, betaId], edgeIds: [] });
    } finally {
      await f.host.dispose();
    }
  });

  test('preserves in-flight viewport-pinch when switching from edit to read-only', async () => {
    const f = await activateFixture({ touchGestures: true });
    try {
      f.renderer.nextHit = (worldPoint) => ({ type: 'canvas', worldPoint });
      f.renderer.pointer('pointer.down', { x: 100, y: 100 }, { pointerId: 81, pointerType: 'touch' });
      f.renderer.pointer('pointer.down', { x: 200, y: 100 }, { pointerId: 82, pointerType: 'touch' });
      f.renderer.pointer('pointer.move', { x: 250, y: 100 }, { pointerId: 82, pointerType: 'touch' });
      expect(f.renderer.projections.at(-1)?.type).toBe('viewport-pan');
      expect(f.renderer.captured.has(81)).toBeTrue();
      expect(f.renderer.captured.has(82)).toBeTrue();

      f.mode.set('read-only');

      // Pinch gesture stays active and retains both captured pointers.
      expect(f.renderer.captured.has(81)).toBeTrue();
      expect(f.renderer.captured.has(82)).toBeTrue();
      expect(f.events.filter((e) => e.name === interactionDiagnosticEvents.gestureCancelled)).toEqual([]);

      f.renderer.pointer('pointer.move', { x: 300, y: 100 }, { pointerId: 82, pointerType: 'touch' });
      f.renderer.pointer('pointer.up', { x: 100, y: 100 }, { pointerId: 81, pointerType: 'touch' });
      expect(f.session.getSnapshot().viewport.zoom).toBe(2);
      expect(f.renderer.captured.size).toBe(0);
    } finally {
      await f.host.dispose();
    }
  });

  test('propagates single and aggregate cleanup failures on edit -> read-only while updating snapshot and recovering', async () => {
    const f = await activateFixture();
    try {
      const observed: InteractionMode[] = [];
      f.mode.subscribe(() => observed.push(f.mode.getSnapshot()));

      // Case 1: single cleanup failure (releasePointer throws during node-drag cancellation).
      f.renderer.nextHit = (worldPoint) => ({ type: 'node', nodeId: alphaId, worldPoint });
      f.renderer.pointer('pointer.down', { x: 100, y: 100 }, { pointerId: 91 });
      f.renderer.pointer('pointer.move', { x: 140, y: 100 }, { pointerId: 91 });
      const releaseFailure = new Error('release failed on read-only');
      f.renderer.onReleasePointer = () => {
        f.renderer.onReleasePointer = undefined;
        throw releaseFailure;
      };

      let singleCaught: unknown;
      try {
        f.mode.set('read-only');
      } catch (error) {
        singleCaught = error;
      }
      expect(singleCaught).toBe(releaseFailure);
      expect(f.mode.getSnapshot()).toBe('read-only');
      expect(observed).toEqual(['read-only']);

      // Subsequent transitions still work cleanly (publishing flag recovered).
      f.mode.set('edit');
      expect(f.mode.getSnapshot()).toBe('edit');
      expect(observed).toEqual(['read-only', 'edit']);

      // Case 2: multiple cleanup failures (projection.update(null) and releasePointer both throw -> AggregateError).
      f.renderer.pointer('pointer.down', { x: 100, y: 100 }, { pointerId: 92 });
      f.renderer.pointer('pointer.move', { x: 140, y: 100 }, { pointerId: 92 });
      const projectionFailure = new Error('projection clear failed');
      const secondReleaseFailure = new Error('second release failed');
      f.renderer.onUpdateInteraction = (projection) => {
        if (projection === null) {
          f.renderer.onUpdateInteraction = undefined;
          throw projectionFailure;
        }
      };
      f.renderer.onReleasePointer = () => {
        f.renderer.onReleasePointer = undefined;
        throw secondReleaseFailure;
      };

      let aggregateCaught: unknown;
      try {
        f.mode.set('read-only');
      } catch (error) {
        aggregateCaught = error;
      }
      expect(aggregateCaught).toBeInstanceOf(AggregateError);
      expect((aggregateCaught as AggregateError).errors).toEqual([projectionFailure, secondReleaseFailure]);
      expect(f.mode.getSnapshot()).toBe('read-only');
      expect(observed).toEqual(['read-only', 'edit', 'read-only']);

      f.mode.set('edit');
      expect(f.mode.getSnapshot()).toBe('edit');
    } finally {
      await f.host.dispose();
    }
  });

  test('guards against re-entrant switch to read-only during renderer.focus() or connectionRule evaluation', async () => {
    let ruleBehavior: 'allow' | 'switch-allow' | 'switch-deny' = 'allow';
    let modeRef: InteractionModeService | undefined;
    const f = await activateFixture({
      connectionRule() {
        if (ruleBehavior === 'switch-allow') {
          ruleBehavior = 'allow';
          modeRef?.set('read-only');
          return { type: 'allow' };
        }
        if (ruleBehavior === 'switch-deny') {
          ruleBehavior = 'allow';
          modeRef?.set('read-only');
          return { type: 'deny', reason: { code: 'LOCKED', message: 'Locked during evaluation.' } };
        }
        return { type: 'allow' };
      },
    });
    modeRef = f.mode;
    try {
      // 1. Switching to read-only inside renderer.focus() blocks connection start and releases captured pointer.
      f.renderer.onFocus = () => {
        f.renderer.onFocus = undefined;
        f.mode.set('read-only');
      };
      f.renderer.nextHit = (worldPoint) => ({
        type: 'port',
        nodeId: alphaId,
        portId: 'out',
        role: 'source',
        worldPoint,
      });
      f.renderer.pointer('pointer.down', { x: 180, y: 120 }, { pointerId: 71 });
      expect(f.renderer.captured.has(71)).toBeFalse();
      expect(f.renderer.projections).toEqual([]);
      expect(f.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.inputRejected,
        attributes: { inputType: 'pointer.down', gestureType: 'connection', reason: 'read-only' },
      });

      // 2. Switching to read-only inside connectionRule (allow) during pointer.up aborts edge creation.
      f.mode.set('edit');
      f.renderer.pointer('pointer.down', { x: 180, y: 120 }, { pointerId: 72 });
      expect(f.renderer.projections.at(-1)?.type).toBe('connection-preview');
      ruleBehavior = 'switch-allow';
      f.renderer.nextHit = (worldPoint) => ({
        type: 'port',
        nodeId: gammaId,
        portId: 'in',
        role: 'target',
        worldPoint,
      });
      f.renderer.pointer('pointer.up', { x: 500, y: 120 }, { pointerId: 72 });
      await nextTask();
      expect(f.mode.getSnapshot()).toBe('read-only');
      expect(f.feedback.getSnapshot()).toEqual({ type: 'idle' });
      expect(f.kernel.read().snapshot.edges).toHaveLength(1);
      expect(f.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.gestureCancelled,
        attributes: { gestureType: 'connection', reason: 'read-only' },
      });

      // 3. Switching to read-only inside connectionRule (deny) during connection pointer.up resets feedback to idle.
      f.mode.set('edit');
      f.renderer.nextHit = (worldPoint) => ({
        type: 'port',
        nodeId: alphaId,
        portId: 'out',
        role: 'source',
        worldPoint,
      });
      f.renderer.pointer('pointer.down', { x: 180, y: 120 }, { pointerId: 73 });
      ruleBehavior = 'switch-deny';
      f.renderer.nextHit = (worldPoint) => ({
        type: 'port',
        nodeId: gammaId,
        portId: 'in',
        role: 'target',
        worldPoint,
      });
      f.renderer.pointer('pointer.up', { x: 500, y: 120 }, { pointerId: 73 });
      await nextTask();
      expect(f.mode.getSnapshot()).toBe('read-only');
      expect(f.feedback.getSnapshot()).toEqual({ type: 'idle' });
      expect(f.kernel.read().snapshot.edges).toHaveLength(1);
      expect(f.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.gestureCancelled,
        attributes: { gestureType: 'connection', reason: 'read-only' },
      });

      // 4. Switching to read-only inside connectionRule (deny) during edge-reconnection pointer.up resets feedback to idle.
      f.mode.set('edit');
      f.renderer.nextHit = (worldPoint) => ({
        type: 'edge-endpoint',
        edgeId: abId,
        endpoint: 'target',
        worldPoint,
      });
      f.renderer.pointer('pointer.down', { x: 280, y: 120 }, { pointerId: 74 });
      ruleBehavior = 'switch-deny';
      f.renderer.nextHit = (worldPoint) => ({
        type: 'port',
        nodeId: gammaId,
        portId: 'in',
        role: 'target',
        worldPoint,
      });
      f.renderer.pointer('pointer.up', { x: 500, y: 120 }, { pointerId: 74 });
      await nextTask();
      expect(f.mode.getSnapshot()).toBe('read-only');
      expect(f.feedback.getSnapshot()).toEqual({ type: 'idle' });
      expect(f.kernel.read().query.getEdge(abId)?.target.nodeId).toBe(betaId);
      expect(f.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.gestureCancelled,
        attributes: { gestureType: 'edge-reconnection', reason: 'read-only' },
      });
    } finally {
      await f.host.dispose();
    }
  });

  test('guards against re-entrant switch to read-only inside materializeEdge during pointer.up', async () => {
    let modeRef: InteractionModeService | undefined;
    let materializeCalls = 0;
    const f = await activateFixture({
      connection: {
        materializeEdge({ source, target }) {
          materializeCalls += 1;
          modeRef?.set('read-only');
          return { id: edgeId('should-not-commit'), type: 'flow', source, target, data: null };
        },
      },
    });
    modeRef = f.mode;
    try {
      f.renderer.nextHit = (worldPoint) => ({
        type: 'port',
        nodeId: alphaId,
        portId: 'out',
        role: 'source',
        worldPoint,
      });
      f.renderer.pointer('pointer.down', { x: 180, y: 120 }, { pointerId: 75 });
      f.renderer.nextHit = (worldPoint) => ({
        type: 'port',
        nodeId: gammaId,
        portId: 'in',
        role: 'target',
        worldPoint,
      });
      f.renderer.pointer('pointer.up', { x: 500, y: 120 }, { pointerId: 75 });
      await nextTask();

      expect(materializeCalls).toBe(1);
      expect(f.mode.getSnapshot()).toBe('read-only');
      expect(f.feedback.getSnapshot()).toEqual({ type: 'idle' });
      expect(f.kernel.read().snapshot.edges).toHaveLength(1);
      expect(f.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.gestureCancelled,
        attributes: { gestureType: 'connection', reason: 'read-only' },
      });
    } finally {
      await f.host.dispose();
    }
  });
});

function makeNode(id: string, position: Point): CanvasNode {
  return { id: nodeId(id), type: 'step', position, size: { width: 80, height: 40 }, data: null };
}

async function activateFixture(config?: Partial<InteractionConfig>) {
  const renderer = new ModeTestRenderer();
  const events: DiagnosticEvent[] = [];
  const faults: DiagnosticFault[] = [];
  let edgeSeq = 1;
  const host = createPluginHost({
    diagnostics: {
      sink: (event) => events.push(event),
      faultReporter: (fault) => faults.push(fault),
    },
  });

  let services:
    | {
        readonly kernel: KernelService;
        readonly session: SessionService;
        readonly commands: CommandService;
        readonly mode: InteractionModeService;
        readonly shortcuts: InteractionShortcutService;
        readonly placement: NodePlacementService;
        readonly feedback: ConnectionFeedbackService;
        readonly tools: InteractionToolService;
      }
    | undefined;

  const consumer = definePlugin({
    requires: {
      kernel: kernelService,
      session: sessionService,
      commands: commandService,
      mode: interactionModeService,
      shortcuts: interactionShortcutService,
      placement: nodePlacementService,
      feedback: connectionFeedbackService,
      tools: interactionToolService,
    },
    setup(context) {
      services = context.services;
    },
  });

  const portsContribution = createPortContributionPlugin({
    id: 'test.mode-ports',
    definePorts() {
      return [
        { id: 'in', role: 'target' },
        { id: 'out', role: 'source' },
      ];
    },
  });

  const interactionConfig: InteractionConfig = {
    connection: {
      materializeEdge({ source, target }) {
        return {
          id: edgeId(`created-${edgeSeq++}`),
          type: 'flow',
          source,
          target,
          data: null,
        };
      },
    },
    ...config,
  };

  const base = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(portsContribution),
    host.install(commandPlugin),
    host.install(nodeEditingPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => renderer)),
  ];
  const interaction = host.install(interactionPlugin, interactionConfig);
  const consumerInstall = host.install(consumer);

  await Promise.all([...base, interaction, consumerInstall].map((i) => i.whenActive()));
  if (!services) throw new Error('Expected Interaction mode test services.');

  services.kernel.transact((tx) => {
    tx.nodes.add(makeNode('alpha', { x: 80, y: 100 }));
    tx.nodes.add(makeNode('beta', { x: 280, y: 100 }));
    tx.nodes.add(makeNode('gamma', { x: 480, y: 100 }));
    tx.edges.add({
      id: abId,
      type: 'flow',
      source: { nodeId: alphaId, portId: 'out' },
      target: { nodeId: betaId, portId: 'in' },
      data: null,
    });
  });

  return {
    ...services,
    host,
    renderer,
    interaction,
    events,
    faults,
  };
}

class ModeTestRenderer implements CanvasRenderer {
  readonly captured = new Set<number>();
  readonly projections: Array<InteractionProjection | null> = [];
  readonly #listeners = new Set<RendererInputListener>();
  readonly #dispositions = new Set<RendererInputDispositionListener>();
  nextHit: (worldPoint: Point) => HitResult = (worldPoint) => ({ type: 'canvas', worldPoint });
  onFocus?: () => void;
  onUpdateInteraction?: (projection: InteractionProjection | null) => void;
  onReleasePointer?: (pointerId: number) => void;
  viewport: Viewport = { x: 0, y: 0, zoom: 1 };

  updateDocument(): void {}
  updateSession(snapshot: SessionSnapshot): void {
    this.viewport = snapshot.viewport;
  }
  updateInteraction(projection: InteractionProjection | null): void {
    this.onUpdateInteraction?.(projection);
    this.projections.push(projection);
  }
  getProjectionSnapshot() {
    return {
      viewport: this.viewport,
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
    this.#listeners.add(listener);
    if (decideDisposition) this.#dispositions.add(decideDisposition);
    return () => {
      this.#listeners.delete(listener);
      if (decideDisposition) this.#dispositions.delete(decideDisposition);
    };
  }
  hitTest(point: ScreenPoint): HitResult {
    return this.nextHit(this.world(point));
  }
  capturePointer(pointerId: number): void {
    this.captured.add(pointerId);
  }
  releasePointer(pointerId: number): void {
    this.onReleasePointer?.(pointerId);
    this.captured.delete(pointerId);
  }
  focus(): void {
    this.onFocus?.();
  }
  dispose(): Promise<void> {
    this.captured.clear();
    this.#listeners.clear();
    this.#dispositions.clear();
    return Promise.resolve();
  }
  world(point: ScreenPoint): Point {
    return {
      x: (point.x - this.viewport.x) / this.viewport.zoom,
      y: (point.y - this.viewport.y) / this.viewport.zoom,
    };
  }
  emit(input: RendererInput): InputDisposition | undefined {
    let disposition: InputDisposition | undefined;
    for (const listener of this.#listeners) disposition = listener(input) ?? disposition;
    return disposition;
  }
  decide(input: RendererInput): InputDisposition | undefined {
    let disposition: InputDisposition | undefined;
    for (const listener of this.#dispositions) disposition = listener(input) ?? disposition;
    return disposition;
  }
  pointer(
    type: PointerInput['type'],
    point: ScreenPoint,
    options?: {
      readonly pointerId?: number;
      readonly pointerType?: PointerType;
      readonly button?: PointerButton | null;
      readonly modifiers?: InputModifiers;
    },
  ): InputDisposition | undefined {
    const button =
      options?.button !== undefined
        ? options.button
        : type === 'pointer.move' || type === 'pointer.cancel'
          ? null
          : 'primary';
    return this.emit({
      type,
      pointerId: options?.pointerId ?? 1,
      pointerType: options?.pointerType ?? 'mouse',
      screenPoint: point,
      worldPoint: this.world(point),
      button,
      pressedButtons: type === 'pointer.up' || type === 'pointer.cancel' ? [] : [button ?? 'primary'],
      modifiers: options?.modifiers ?? noModifiers,
    });
  }
  key(
    code: string,
    options?: {
      readonly key?: string;
      readonly type?: KeyboardInput['type'];
      readonly repeat?: boolean;
      readonly modifiers?: InputModifiers;
    },
  ): InputDisposition | undefined {
    return this.emit({
      type: options?.type ?? 'key.down',
      key: options?.key ?? code,
      code,
      repeat: options?.repeat ?? false,
      modifiers: options?.modifiers ?? noModifiers,
    });
  }
  decideKey(
    code: string,
    options?: { readonly key?: string; readonly modifiers?: InputModifiers },
  ): InputDisposition | undefined {
    return this.decide({
      type: 'key.down',
      key: options?.key ?? code,
      code,
      repeat: false,
      modifiers: options?.modifiers ?? noModifiers,
    });
  }
  wheel(point: ScreenPoint, deltaY: number, modifiers: InputModifiers = noModifiers): void {
    const input: WheelInput = {
      type: 'wheel',
      screenPoint: point,
      worldPoint: this.world(point),
      deltaX: 0,
      deltaY,
      modifiers,
    };
    this.emit(input);
  }
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
