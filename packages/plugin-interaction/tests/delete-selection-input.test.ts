import { expect, test } from 'bun:test';

import type { DiagnosticEvent, DiagnosticFault } from '@nodebraid/diagnostics';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import { edgeId, nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, defineCommand } from '@nodebraid/plugin-command';
import { historyPlugin, historyService, type HistoryService } from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import type {
  CanvasRenderer,
  HitResult,
  InputDisposition,
  RendererDocumentUpdate,
  RendererInput,
  RendererInputDispositionListener,
  RendererInputListener,
  ScreenPoint,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createPluginHost, definePlugin, type PluginHostOptions } from '@nodebraid/runtime-cordis';

import {
  interactionModeService,
  interactionPlugin,
  interactionShortcutService,
  type InteractionConfig,
  type InteractionModeService,
  type InteractionShortcutService,
} from '../src';

test('a live Interaction Shortcut Binding executes its Command and prevents the matched input default', async () => {
  const events: DiagnosticEvent[] = [];
  const renderer = new InputRenderer();
  const command = defineCommand<void, void>('test.shortcut.execute');
  let executions = 0;
  const commandProvider = definePlugin({
    requires: { commands: commandService },
    setup(context) {
      const registration = context.services.commands.register(command, () => {
        executions += 1;
      });
      context.own(() => registration.dispose());
    },
  });
  const shortcutProvider = definePlugin({
    requires: { shortcuts: interactionShortcutService },
    setup(context) {
      const registration = context.services.shortcuts.register({
        shortcut: {
          code: 'KeyD',
          modifierAlternatives: [{ alt: false, control: true, meta: false, shift: false }],
        },
        command,
      });
      context.own(() => registration.dispose());
    },
  });
  const host = createPluginHost({ diagnostics: { sink: (event) => events.push(event) } });
  const commandInstallation = host.install(commandProvider);
  const shortcutInstallation = host.install(shortcutProvider);
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => renderer)),
    host.install(interactionPlugin),
    commandInstallation,
    shortcutInstallation,
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));

  expect(renderer.emit(keyInput('d', 'KeyD', false, { alt: false, control: true, meta: false, shift: false }))).toEqual(
    {
      defaultAction: 'prevent',
    },
  );
  await nextTask();
  expect(executions).toBe(1);

  const conflictingShortcut = host.install(shortcutProvider);
  await expect(conflictingShortcut.whenActive()).rejects.toMatchObject({
    domain: 'interaction',
    code: 'SHORTCUT_ALREADY_REGISTERED',
  });
  await conflictingShortcut.dispose();

  expect(renderer.emit(keyInput('d', 'KeyD', true, { alt: false, control: true, meta: false, shift: false }))).toEqual({
    defaultAction: 'prevent',
  });
  renderer.emit(pointerInput('pointer.down', 'primary', 0));
  expect(renderer.emit(keyInput('d', 'KeyD', false, { alt: false, control: true, meta: false, shift: false }))).toEqual(
    {
      defaultAction: 'prevent',
    },
  );
  renderer.emit(pointerInput('pointer.cancel', 'primary', 0));
  expect(executions).toBe(1);

  await commandInstallation.dispose();
  expect(renderer.emit(keyInput('d', 'KeyD', false, { alt: false, control: true, meta: false, shift: false }))).toEqual(
    {
      defaultAction: 'prevent',
    },
  );
  await nextTask();
  expect(
    events
      .filter((event) => event.name === 'nodebraid.plugin.interaction.input.rejected')
      .map((event) => event.attributes),
  ).toEqual([
    { inputType: 'key.down', reason: 'repeat' },
    { inputType: 'key.down', gestureType: 'box-selection', reason: 'active-gesture' },
    { inputType: 'key.down', reason: 'capability-unavailable' },
  ]);

  await shortcutInstallation.dispose();
  expect(
    renderer.emit(keyInput('d', 'KeyD', false, { alt: false, control: true, meta: false, shift: false })),
  ).toBeUndefined();
  await host.dispose();
});

test('Port clicks select and toggle their owning Node through Renderer Input', async () => {
  const { host, kernel, renderer, session } = await activateInputRuntime();
  const ownerId = nodeId('port-owner');
  const otherId = nodeId('other-node');
  const noModifiers = { alt: false, control: false, meta: false, shift: false };
  const additive = { ...noModifiers, shift: true };
  try {
    kernel.transact((transaction) => {
      transaction.nodes.add({ id: ownerId, type: 'task', position: { x: 0, y: 0 }, data: null });
      transaction.nodes.add({ id: otherId, type: 'task', position: { x: 100, y: 0 }, data: null });
    });
    const before = kernel.read();
    renderer.hit = { type: 'node', nodeId: otherId, worldPoint: { x: 100, y: 0 } };
    renderer.emit(pointerInput('pointer.down', 'primary', 0));
    renderer.emit(pointerInput('pointer.up', 'primary', 0));
    expect(session.getSnapshot().selection).toEqual({ nodeIds: [otherId], edgeIds: [] });

    for (const role of ['source', 'target'] as const) {
      renderer.hit = { type: 'port', nodeId: ownerId, portId: role, role, worldPoint: { x: 0, y: 0 } };
      session.setSelection({ nodeIds: [otherId], edgeIds: [] });
      renderer.emit(pointerInput('pointer.down', 'primary', 0));
      renderer.emit(pointerInput('pointer.up', 'primary', 0));
      expect(session.getSnapshot().selection).toEqual({ nodeIds: [ownerId], edgeIds: [] });

      session.setSelection({ nodeIds: [otherId], edgeIds: [] });
      renderer.emit(pointerInput('pointer.down', 'primary', 0, additive));
      renderer.emit(pointerInput('pointer.up', 'primary', 0, additive));
      expect(session.getSnapshot().selection).toEqual({ nodeIds: [otherId, ownerId], edgeIds: [] });
      renderer.emit(pointerInput('pointer.down', 'primary', 0, additive));
      renderer.emit(pointerInput('pointer.up', 'primary', 0, additive));
      expect(session.getSnapshot().selection).toEqual({ nodeIds: [otherId], edgeIds: [] });
    }
    expect(kernel.read()).toBe(before);
  } finally {
    await host.dispose();
  }
});

test('logical Delete key removes the current Selection through the public Renderer Input seam', async () => {
  const { host, kernel, renderer, session } = await activateInputRuntime();

  const sourceId = nodeId('source');
  const targetId = nodeId('target');
  const selectedEdgeId = edgeId('selected-edge');
  kernel.transact((transaction) => {
    transaction.nodes.add({ id: sourceId, type: 'task', position: { x: 0, y: 0 }, data: null });
    transaction.nodes.add({ id: targetId, type: 'task', position: { x: 100, y: 0 }, data: null });
    transaction.edges.add({
      id: selectedEdgeId,
      type: 'flow',
      source: { nodeId: sourceId },
      target: { nodeId: targetId },
      data: null,
    });
  });
  session.setSelection({ nodeIds: [], edgeIds: [selectedEdgeId] });

  renderer.emit({
    type: 'key.down',
    key: 'Delete',
    code: 'Unidentified',
    repeat: false,
    modifiers: { alt: false, control: false, meta: false, shift: false },
  });
  await nextTask();

  expect(kernel.read().snapshot).toMatchObject({ revision: 2, edges: [] });
  expect(session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });
  await host.dispose();
});

test('unmodified Backspace and Delete remove Selection while modifiers, repeat, composing, read-only, and custom shortcuts are guarded', async () => {
  const events: DiagnosticEvent[] = [];
  const { history, host, kernel, mode, renderer, session } = await activateInputRuntime({
    host: { diagnostics: { sink: (event) => events.push(event) } },
  });
  try {
    const firstId = nodeId('delete-backspace-first');
    const secondId = nodeId('delete-backspace-second');
    const thirdId = nodeId('delete-physical-third');
    kernel.transact((transaction) => {
      transaction.nodes.add({ id: firstId, type: 'task', position: { x: 0, y: 0 }, data: null });
      transaction.nodes.add({ id: secondId, type: 'task', position: { x: 100, y: 0 }, data: null });
      transaction.nodes.add({ id: thirdId, type: 'task', position: { x: 200, y: 0 }, data: null });
    });
    session.setSelection({ nodeIds: [firstId], edgeIds: [] });

    // Modified Delete / Backspace must NOT trigger built-in deletion or emit inputRejected.
    for (const keyName of ['Delete', 'Backspace'] as const) {
      for (const modifiers of [
        { alt: true, control: false, meta: false, shift: false },
        { alt: false, control: true, meta: false, shift: false },
        { alt: false, control: false, meta: true, shift: false },
        { alt: false, control: false, meta: false, shift: true },
        { alt: true, control: true, meta: true, shift: true },
      ]) {
        renderer.emit(keyInput(keyName, keyName, false, modifiers));
      }
    }
    await nextTask();
    expect(kernel.read().snapshot.revision).toBe(1);
    expect(kernel.read().query.getNode(firstId)).toBeDefined();
    expect(events.filter((event) => event.name === 'nodebraid.plugin.interaction.input.rejected')).toEqual([]);

    // Repeated Delete / Backspace is rejected with reason: 'repeat' and does NOT delete.
    renderer.emit(keyInput('Delete', 'Delete', true));
    renderer.emit(keyInput('Backspace', 'Backspace', true));
    await nextTask();
    expect(kernel.read().snapshot.revision).toBe(1);
    expect(
      events
        .filter((event) => event.name === 'nodebraid.plugin.interaction.input.rejected')
        .map((event) => event.attributes),
    ).toEqual([
      { inputType: 'key.down', reason: 'repeat' },
      { inputType: 'key.down', reason: 'repeat' },
    ]);

    // Composing Backspace is ignored.
    renderer.emit({
      type: 'key.down',
      key: 'Backspace',
      code: 'Backspace',
      repeat: false,
      isComposing: true,
      modifiers: { alt: false, control: false, meta: false, shift: false },
    });
    await nextTask();
    expect(kernel.read().snapshot.revision).toBe(1);

    // Read-only mode blocks Backspace and emits reason: 'read-only'.
    mode.set('read-only');
    renderer.emit(keyInput('Backspace', 'Backspace', false));
    await nextTask();
    expect(kernel.read().snapshot.revision).toBe(1);
    expect(events.at(-1)?.attributes).toEqual({ inputType: 'key.down', reason: 'read-only' });
    mode.set('edit');

    // Unmodified logical + physical Backspace deletes Selection.
    renderer.emit(keyInput('Backspace', 'Backspace', false));
    await nextTask();
    expect(kernel.read().query.getNode(firstId)).toBeUndefined();
    expect(session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });
    expect(history.getSnapshot()).toEqual({
      canUndo: true,
      canRedo: false,
      undoCount: 2,
      redoCount: 0,
      isDirty: true,
    });

    // Logical-only Backspace (code: 'Unidentified') deletes Selection.
    session.setSelection({ nodeIds: [secondId], edgeIds: [] });
    renderer.emit(keyInput('Backspace', 'Unidentified', false));
    await nextTask();
    expect(kernel.read().query.getNode(secondId)).toBeUndefined();

    // Physical-only Backspace (key: 'Unidentified', code: 'Backspace') deletes Selection.
    session.setSelection({ nodeIds: [thirdId], edgeIds: [] });
    renderer.emit(keyInput('Unidentified', 'Backspace', false));
    await nextTask();
    expect(kernel.read().query.getNode(thirdId)).toBeUndefined();

    // Empty Selection remains a no-op without revision or rejection.
    const revisionBeforeEmpty = kernel.read().snapshot.revision;
    const rejectionCountBeforeEmpty = events.filter(
      (event) => event.name === 'nodebraid.plugin.interaction.input.rejected',
    ).length;
    renderer.emit(keyInput('Backspace', 'Backspace', false));
    renderer.emit(keyInput('Delete', 'Delete', false));
    await nextTask();
    expect(kernel.read().snapshot.revision).toBe(revisionBeforeEmpty);
    expect(events.filter((event) => event.name === 'nodebraid.plugin.interaction.input.rejected')).toHaveLength(
      rejectionCountBeforeEmpty,
    );
  } finally {
    await host.dispose();
  }
});

test('custom shortcuts registered via interactionShortcutService override built-in Backspace and Delete', async () => {
  const { commands, host, kernel, renderer, session, shortcuts } = await activateInputRuntime();
  try {
    const selectedId = nodeId('custom-delete-override');
    kernel.transact((transaction) => {
      transaction.nodes.add({ id: selectedId, type: 'task', position: { x: 0, y: 0 }, data: null });
    });
    session.setSelection({ nodeIds: [selectedId], edgeIds: [] });

    let customRuns = 0;
    const customCommand = defineCommand<void, void>('test.custom.backspace-delete');
    const cmdReg = commands.register(customCommand, () => {
      customRuns += 1;
    });
    const backspaceReg = shortcuts.register({
      shortcut: {
        code: 'Backspace',
        modifierAlternatives: [{ alt: false, control: false, meta: false, shift: false }],
      },
      command: customCommand,
    });
    const deleteReg = shortcuts.register({
      shortcut: {
        code: 'Delete',
        modifierAlternatives: [{ alt: false, control: false, meta: false, shift: false }],
      },
      command: customCommand,
    });
    try {
      expect(renderer.emit(keyInput('Backspace', 'Backspace', false))).toEqual({ defaultAction: 'prevent' });
      expect(renderer.emit(keyInput('Delete', 'Delete', false))).toEqual({ defaultAction: 'prevent' });
      await nextTask();
      expect(customRuns).toBe(2);
      expect(kernel.read().query.getNode(selectedId)).toBeDefined();
    } finally {
      await backspaceReg.dispose();
      await deleteReg.dispose();
      await cmdReg.dispose();
    }
  } finally {
    await host.dispose();
  }
});

test('InteractionShortcutBinding allowRepeat permits repeated execution while obeying composing, read-only, and active gestures', async () => {
  const events: DiagnosticEvent[] = [];
  const { commands, host, mode, renderer, shortcuts } = await activateInputRuntime({
    host: { diagnostics: { sink: (event) => events.push(event) } },
  });
  try {
    let repeatRuns = 0;
    let readOnlyRepeatRuns = 0;
    const repeatCommand = defineCommand<void, void>('test.shortcut.allow-repeat');
    const readOnlyRepeatCommand = defineCommand<void, void>('test.shortcut.allow-repeat-readonly');
    const regCmd1 = commands.register(repeatCommand, () => {
      repeatRuns += 1;
    });
    const regCmd2 = commands.register(readOnlyRepeatCommand, () => {
      readOnlyRepeatRuns += 1;
    });

    // Rejects non-boolean allowRepeat values with InteractionError('INVALID_SHORTCUT').
    for (const invalid of [null, 1, 'true', {}]) {
      expect(() =>
        shortcuts.register({
          shortcut: {
            code: 'ArrowRight',
            modifierAlternatives: [{ alt: false, control: false, meta: false, shift: false }],
          },
          command: repeatCommand,
          allowRepeat: invalid as unknown as boolean,
        }),
      ).toThrow(expect.objectContaining({ domain: 'interaction', code: 'INVALID_SHORTCUT' }));
    }

    // Reads allowRepeat getter once and preserves original getter failure.
    const getterFailure = new Error('allowRepeat getter failed');
    expect(() =>
      shortcuts.register({
        shortcut: {
          code: 'ArrowRight',
          modifierAlternatives: [{ alt: false, control: false, meta: false, shift: false }],
        },
        command: repeatCommand,
        get allowRepeat(): boolean {
          throw getterFailure;
        },
      }),
    ).toThrow(getterFailure);

    let reads = 0;
    const repeatReg = shortcuts.register({
      shortcut: {
        code: 'ArrowRight',
        modifierAlternatives: [{ alt: false, control: false, meta: false, shift: false }],
      },
      command: repeatCommand,
      get allowRepeat(): boolean {
        reads += 1;
        return reads === 1 ? true : false;
      },
    });
    expect(reads).toBe(1);

    const readOnlyRepeatReg = shortcuts.register({
      shortcut: {
        code: 'ArrowLeft',
        modifierAlternatives: [{ alt: false, control: false, meta: false, shift: false }],
      },
      command: readOnlyRepeatCommand,
      allowInReadOnly: true,
      allowRepeat: true,
    });

    try {
      // Executes on initial keydown and repeated keydown events.
      expect(renderer.emit(keyInput('ArrowRight', 'ArrowRight', false))).toEqual({ defaultAction: 'prevent' });
      expect(renderer.emit(keyInput('ArrowRight', 'ArrowRight', true))).toEqual({ defaultAction: 'prevent' });
      expect(renderer.emit(keyInput('ArrowRight', 'ArrowRight', true))).toEqual({ defaultAction: 'prevent' });
      await nextTask();
      expect(repeatRuns).toBe(3);

      // Still obeys isComposing: true (ignored without preventing default).
      expect(
        renderer.emit({
          type: 'key.down',
          key: 'ArrowRight',
          code: 'ArrowRight',
          repeat: true,
          isComposing: true,
          modifiers: { alt: false, control: false, meta: false, shift: false },
        }),
      ).toBeUndefined();
      await nextTask();
      expect(repeatRuns).toBe(3);

      // Still obeys read-only write gating on repeat when allowInReadOnly is false.
      mode.set('read-only');
      expect(renderer.emit(keyInput('ArrowRight', 'ArrowRight', true))).toEqual({ defaultAction: 'prevent' });
      await nextTask();
      expect(repeatRuns).toBe(3);
      expect(events.at(-1)?.attributes).toEqual({
        inputType: 'key.down',
        commandId: 'test.shortcut.allow-repeat',
        reason: 'read-only',
      });

      // Executes on repeat in read-only mode when both allowInReadOnly and allowRepeat are true.
      expect(renderer.emit(keyInput('ArrowLeft', 'ArrowLeft', true))).toEqual({ defaultAction: 'prevent' });
      await nextTask();
      expect(readOnlyRepeatRuns).toBe(1);
      mode.set('edit');

      // Still obeys active gesture exclusion on repeat.
      renderer.emit(pointerInput('pointer.down', 'primary', 0));
      expect(renderer.emit(keyInput('ArrowRight', 'ArrowRight', true))).toEqual({ defaultAction: 'prevent' });
      await nextTask();
      expect(repeatRuns).toBe(3);
      expect(events.at(-1)?.attributes).toEqual({
        inputType: 'key.down',
        gestureType: 'box-selection',
        reason: 'active-gesture',
      });
      renderer.emit(pointerInput('pointer.cancel', 'primary', 0));
    } finally {
      await repeatReg.dispose();
      await readOnlyRepeatReg.dispose();
      await regCmd1.dispose();
      await regCmd2.dispose();
    }
  } finally {
    await host.dispose();
  }
});

test('unmodified Space keydown synchronously prevents default scroll and clears Space pan on keyup or focus.lost', async () => {
  const { host, renderer, session } = await activateInputRuntime();
  try {
    // Unmodified Space keydown (both initial and repeat) prevents default synchronously via decideDisposition and handleInput.
    const initialSpace = keyInput(' ', 'Space', false);
    const repeatSpace = keyInput(' ', 'Space', true);
    expect(renderer.decide(initialSpace)).toEqual({ defaultAction: 'prevent' });
    expect(renderer.emit(initialSpace)).toEqual({ defaultAction: 'prevent' });
    expect(renderer.decide(repeatSpace)).toEqual({ defaultAction: 'prevent' });
    expect(renderer.emit(repeatSpace)).toEqual({ defaultAction: 'prevent' });

    // Space + primary drag pans the viewport.
    renderer.emit(pointerInput('pointer.down', 'primary', 10));
    renderer.emit(pointerInput('pointer.move', 'primary', 40));
    renderer.emit(pointerInput('pointer.up', 'primary', 40));
    expect(session.getSnapshot().viewport).toEqual({ x: 30, y: 30, zoom: 1 });

    // Keyup clears Space pan even if modifiers changed before release.
    renderer.emit({
      type: 'key.up',
      key: ' ',
      code: 'Space',
      repeat: false,
      modifiers: { alt: false, control: false, meta: false, shift: true },
    });
    renderer.emit(pointerInput('pointer.down', 'primary', 10));
    renderer.emit(pointerInput('pointer.move', 'primary', 40));
    expect(renderer.interactions.at(-1)?.type).toBe('box-selection');
    renderer.emit(pointerInput('pointer.cancel', 'primary', 40));

    // Modified Space keydown does NOT prevent default or arm Space pan.
    for (const modifiers of [
      { alt: true, control: false, meta: false, shift: false },
      { alt: false, control: true, meta: false, shift: false },
      { alt: false, control: false, meta: true, shift: false },
      { alt: false, control: false, meta: false, shift: true },
    ]) {
      const modified = keyInput(' ', 'Space', false, modifiers);
      expect(renderer.decide(modified)).toBeUndefined();
      expect(renderer.emit(modified)).toBeUndefined();
    }

    // Composing Space keydown does NOT prevent default or arm Space pan.
    const composingSpace: RendererInput = {
      type: 'key.down',
      key: ' ',
      code: 'Space',
      repeat: false,
      isComposing: true,
      modifiers: { alt: false, control: false, meta: false, shift: false },
    };
    expect(renderer.decide(composingSpace)).toBeUndefined();
    expect(renderer.emit(composingSpace)).toBeUndefined();

    // focus.lost clears armed Space pan.
    expect(renderer.emit(initialSpace)).toEqual({ defaultAction: 'prevent' });
    renderer.emit({ type: 'focus.lost' });
    renderer.emit(pointerInput('pointer.down', 'primary', 10));
    renderer.emit(pointerInput('pointer.move', 'primary', 40));
    expect(renderer.interactions.at(-1)?.type).toBe('box-selection');
    renderer.emit(pointerInput('pointer.cancel', 'primary', 40));
  } finally {
    await host.dispose();
  }
});

test('Delete rejects active Box Selection, Node Drag, Viewport Pan, and Connection without cancelling them', async () => {
  for (const gesture of ['box-selection', 'node-drag', 'viewport-pan', 'connection'] as const) {
    const events: DiagnosticEvent[] = [];
    const selectedId = nodeId(`${gesture}-selected`);
    const targetId = nodeId(`${gesture}-target`);
    const { host, kernel, renderer, session } = await activateInputRuntime({
      host: { diagnostics: { sink: (event) => events.push(event) } },
      interaction:
        gesture === 'connection'
          ? {
              connection: {
                materializeEdge({ source, target }) {
                  return { id: edgeId('never-created'), type: 'flow', source, target, data: null };
                },
              },
            }
          : undefined,
    });
    kernel.transact((transaction) => {
      transaction.nodes.add({ id: selectedId, type: 'task', position: { x: 0, y: 0 }, data: null });
      if (gesture === 'connection') {
        transaction.nodes.add({ id: targetId, type: 'task', position: { x: 100, y: 0 }, data: null });
      }
    });
    session.setSelection({ nodeIds: [selectedId], edgeIds: [] });
    renderer.hit =
      gesture === 'node-drag'
        ? { type: 'node', nodeId: selectedId, worldPoint: { x: 0, y: 0 } }
        : gesture === 'connection'
          ? { type: 'connection-anchor', nodeId: selectedId, role: 'source', worldPoint: { x: 0, y: 0 } }
          : { type: 'canvas', worldPoint: { x: 0, y: 0 } };
    const button = gesture === 'viewport-pan' ? 'auxiliary' : 'primary';
    renderer.emit(pointerInput('pointer.down', button, 0));
    renderer.emit(pointerInput('pointer.move', button, 10));
    const projectionBeforeDelete = renderer.interactions.at(-1);

    renderer.emit(
      keyInput('Delete', gesture === 'box-selection' || gesture === 'connection' ? 'Escape' : 'Space', false),
    );
    await nextTask();

    expect(kernel.read().snapshot.revision).toBe(1);
    expect(session.getSnapshot().selection).toEqual({ nodeIds: [selectedId], edgeIds: [] });
    expect(renderer.interactions.at(-1)).toBe(projectionBeforeDelete);
    expect(
      events
        .filter((event) => event.name === 'nodebraid.plugin.interaction.input.rejected')
        .map((event) => event.attributes),
    ).toEqual([{ inputType: 'key.down', gestureType: gesture, reason: 'active-gesture' }]);
    renderer.emit(pointerInput('pointer.cancel', button, 10));
    if (gesture === 'node-drag' || gesture === 'viewport-pan') {
      renderer.hit = { type: 'node', nodeId: selectedId, worldPoint: { x: 0, y: 0 } };
      renderer.emit(pointerInput('pointer.down', 'primary', 0));
      renderer.emit(pointerInput('pointer.move', 'primary', 10));
      expect(renderer.interactions.at(-1)?.type).toBe('node-drag');
      renderer.emit(pointerInput('pointer.cancel', 'primary', 10));
    }
    await host.dispose();
  }
});

test('Delete key atomically cascade-deletes a selected parent Node and its child without faults', async () => {
  const faults: DiagnosticFault[] = [];
  const { history, host, kernel, renderer, session } = await activateInputRuntime({
    host: { diagnostics: { faultReporter: (fault) => faults.push(fault) } },
  });
  const parentId = nodeId('input-parent');
  const childId = nodeId('input-child');
  kernel.transact((transaction) => {
    transaction.nodes.add({ id: parentId, type: 'group', position: { x: 0, y: 0 }, data: null });
    transaction.nodes.add({ id: childId, type: 'task', position: { x: 10, y: 10 }, parentId, data: null });
  });
  session.setSelection({ nodeIds: [parentId], edgeIds: [] });
  const historyBefore = history.getSnapshot();

  renderer.emit(keyInput('Delete', 'Delete', false));
  await nextTask();

  expect(kernel.read().snapshot.nodes).toEqual([]);
  expect(session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });
  expect(history.getSnapshot().undoCount).toBe(historyBefore.undoCount + 1);
  expect(faults).toEqual([]);
  await host.dispose();
});

test('Delete Transaction failure preserves state and reports the original diagnostic identity exactly once', async () => {
  const faults: DiagnosticFault[] = [];
  const { history, host, kernel, renderer, session } = await activateInputRuntime({
    host: { diagnostics: { faultReporter: (fault) => faults.push(fault) } },
  });
  const targetId = nodeId('input-reentrant-target');
  kernel.transact((transaction) => {
    transaction.nodes.add({ id: targetId, type: 'task', position: { x: 0, y: 0 }, data: null });
  });
  session.setSelection({ nodeIds: [targetId], edgeIds: [] });
  const before = kernel.read();
  const historyBefore = history.getSnapshot();

  kernel.transact(() => {
    renderer.emit(keyInput('Delete', 'Delete', false));
  });
  await nextTask();

  expect(kernel.read()).toBe(before);
  expect(session.getSnapshot().selection).toEqual({ nodeIds: [targetId], edgeIds: [] });
  expect(history.getSnapshot()).toBe(historyBefore);
  expect(faults).toHaveLength(1);
  expect(faults[0]).toMatchObject({
    event: {
      name: 'nodebraid.plugin.interaction.command.fault',
      attributes: { commandId: 'interaction.selection.delete' },
    },
    error: { domain: 'kernel', code: 'TRANSACTION_REENTRANT' },
  });
  await host.dispose();
});

async function activateInputRuntime(
  options: Readonly<{ host?: PluginHostOptions; interaction?: InteractionConfig }> = {},
): Promise<{
  readonly commands: import('@nodebraid/plugin-command').CommandService;
  readonly history: HistoryService;
  readonly host: ReturnType<typeof createPluginHost>;
  readonly kernel: KernelService;
  readonly mode: InteractionModeService;
  readonly renderer: InputRenderer;
  readonly session: SessionService;
  readonly shortcuts: InteractionShortcutService;
}> {
  let commands: import('@nodebraid/plugin-command').CommandService | undefined;
  let history: HistoryService | undefined;
  let kernel: KernelService | undefined;
  let mode: InteractionModeService | undefined;
  let session: SessionService | undefined;
  let shortcuts: InteractionShortcutService | undefined;
  const renderer = new InputRenderer();
  const consumer = definePlugin({
    requires: {
      commands: commandService,
      history: historyService,
      kernel: kernelService,
      mode: interactionModeService,
      session: sessionService,
      shortcuts: interactionShortcutService,
    },
    setup(context) {
      commands = context.services.commands;
      history = context.services.history;
      kernel = context.services.kernel;
      mode = context.services.mode;
      session = context.services.session;
      shortcuts = context.services.shortcuts;
    },
  });
  const host = createPluginHost(options.host);
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => renderer)),
    host.install(interactionPlugin, options.interaction),
    host.install(historyPlugin),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!commands || !history || !kernel || !mode || !session || !shortcuts) {
    throw new Error('Expected Delete Selection Input Runtime Services.');
  }
  return { commands, history, host, kernel, mode, renderer, session, shortcuts };
}

class InputRenderer implements CanvasRenderer {
  readonly #listeners = new Set<
    Readonly<{ listener: RendererInputListener; decideDisposition?: RendererInputDispositionListener }>
  >();
  readonly interactions: Array<InteractionProjection | null> = [];
  hit: HitResult = { type: 'canvas', worldPoint: { x: 0, y: 0 } };

  updateDocument(_update: RendererDocumentUpdate): void {}
  updateSession(_snapshot: SessionSnapshot): void {}
  updateInteraction(projection: InteractionProjection | null): void {
    this.interactions.push(projection);
  }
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
    const registration = { listener, decideDisposition };
    this.#listeners.add(registration);
    return () => this.#listeners.delete(registration);
  }
  hitTest(_point: ScreenPoint): HitResult {
    return this.hit;
  }
  capturePointer(_pointerId: number): void {}
  releasePointer(_pointerId: number): void {}
  focus(): void {}
  dispose(): Promise<void> {
    this.#listeners.clear();
    return Promise.resolve();
  }
  decide(input: RendererInput): InputDisposition | undefined {
    let disposition: InputDisposition | undefined;
    for (const registration of this.#listeners) {
      disposition = registration.decideDisposition?.(input) ?? disposition;
    }
    return disposition;
  }
  emit(input: RendererInput) {
    let disposition: InputDisposition | undefined;
    for (const registration of this.#listeners) {
      disposition = registration.listener(input) ?? disposition;
    }
    return disposition;
  }
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function keyInput(
  key: string,
  code: string,
  repeat: boolean,
  modifiers = { alt: false, control: false, meta: false, shift: false },
): RendererInput {
  return { type: 'key.down', key, code, repeat, modifiers };
}

function pointerInput(
  type: 'pointer.down' | 'pointer.move' | 'pointer.up' | 'pointer.cancel',
  button: 'primary' | 'auxiliary',
  coordinate: number,
  modifiers = { alt: false, control: false, meta: false, shift: false },
): RendererInput {
  return {
    type,
    pointerId: 7,
    pointerType: 'mouse',
    screenPoint: { x: coordinate, y: coordinate },
    worldPoint: { x: coordinate, y: coordinate },
    button: type === 'pointer.move' || type === 'pointer.cancel' ? null : button,
    pressedButtons: type === 'pointer.up' || type === 'pointer.cancel' ? [] : [button],
    modifiers,
  };
}
