import { readFile } from 'node:fs/promises';
import { expect, test } from 'bun:test';

import type { DiagnosticEvent, DiagnosticFault } from '@nodebraid/diagnostics';
import { nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import {
  HistoryError,
  historyPlugin,
  historyService,
  redoCommand,
  undoCommand,
  type HistoryService,
} from '@nodebraid/plugin-history';
import {
  interactionDiagnosticEvents,
  InteractionError,
  interactionModeService,
  interactionPlugin,
  type InteractionModeService,
} from '@nodebraid/plugin-interaction';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin } from '@nodebraid/plugin-session';
import type {
  InputDisposition,
  KeyboardInput,
  RendererInput,
  RendererInputDispositionListener,
  RendererInputListener,
} from '@nodebraid/renderer-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createBasicCanvasPlugin, createHistoryShortcutPlugin, type CreateHistoryShortcutPluginOptions } from '../src';
import { TestCanvasRenderer } from './test-renderer';

test('@nodebraid/plugin-history stays strictly headless with zero dependency on @nodebraid/plugin-interaction', async () => {
  const raw = await readFile(new URL('../../plugin-history/package.json', import.meta.url), 'utf8');
  const pkg = JSON.parse(raw) as Readonly<{
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  }>;
  expect(pkg.dependencies?.['@nodebraid/plugin-interaction']).toBeUndefined();
  expect(pkg.devDependencies?.['@nodebraid/plugin-interaction']).toBeUndefined();
  expect(pkg.peerDependencies?.['@nodebraid/plugin-interaction']).toBeUndefined();
});

test('createHistoryShortcutPlugin routes Mod+Z, Mod+Shift+Z, and Mod+Y through Interaction and obeys read-only, repeat, active gesture, and capability-unavailable', async () => {
  const events: DiagnosticEvent[] = [];
  const renderer = new KeyboardTestRenderer();
  let kernel!: KernelService;
  let history!: HistoryService;
  let commands!: CommandService;
  let mode!: InteractionModeService;

  const host = createPluginHost({ diagnostics: { sink: (event) => events.push(event) } });
  const consumer = definePlugin({
    requires: {
      kernel: kernelService,
      history: historyService,
      commands: commandService,
      mode: interactionModeService,
    },
    setup(context) {
      kernel = context.services.kernel;
      history = context.services.history;
      commands = context.services.commands;
      mode = context.services.mode;
    },
  });

  const historyInstall = host.install(historyPlugin);
  const shortcutInstall = host.install(createHistoryShortcutPlugin());
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => renderer)),
    host.install(interactionPlugin),
    historyInstall,
    shortcutInstall,
    host.install(consumer),
  ];

  try {
    await Promise.all(installations.map((installation) => installation.whenActive()));
    const first = nodeId('hist-shortcut-first');
    const second = nodeId('hist-shortcut-second');
    kernel.transact((tx) => {
      tx.nodes.add({ id: first, type: 'task', position: { x: 0, y: 0 }, data: null });
    });
    kernel.transact((tx) => {
      tx.nodes.add({ id: second, type: 'task', position: { x: 40, y: 0 }, data: null });
    });
    expect(history.getSnapshot()).toMatchObject({ canUndo: true, canRedo: false, undoCount: 2, redoCount: 0 });

    // Ctrl+Z undoes second commit.
    expect(renderer.emit(keyDown('z', 'KeyZ', { control: true }))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(kernel.read().query.getNode(second)).toBeUndefined();
    expect(kernel.read().query.getNode(first)).toBeDefined();

    // Meta+Z undoes first commit.
    expect(renderer.emit(keyDown('z', 'KeyZ', { meta: true }))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(kernel.read().query.getNode(first)).toBeUndefined();

    // Ctrl+Shift+Z redoes first commit.
    expect(renderer.emit(keyDown('Z', 'KeyZ', { control: true, shift: true }))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(kernel.read().query.getNode(first)).toBeDefined();
    expect(kernel.read().query.getNode(second)).toBeUndefined();

    // Meta+Y redoes second commit.
    expect(renderer.emit(keyDown('y', 'KeyY', { meta: true }))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(kernel.read().query.getNode(second)).toBeDefined();

    // Ctrl+Y and Meta+Shift+Z also work after another undo.
    expect(renderer.emit(keyDown('z', 'KeyZ', { control: true }))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(renderer.emit(keyDown('y', 'KeyY', { control: true }))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(kernel.read().query.getNode(second)).toBeDefined();

    expect(renderer.emit(keyDown('z', 'KeyZ', { meta: true }))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(renderer.emit(keyDown('Z', 'KeyZ', { meta: true, shift: true }))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(kernel.read().query.getNode(second)).toBeDefined();

    // Extra Alt modifier does not match.
    expect(renderer.emit(keyDown('z', 'KeyZ', { control: true, alt: true }))).toBeUndefined();
    expect(renderer.emit(keyDown('y', 'KeyY', { meta: true, shift: true }))).toBeUndefined();

    // Repeat is rejected by default.
    expect(renderer.emit(keyDown('z', 'KeyZ', { control: true }, true))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(kernel.read().query.getNode(second)).toBeDefined();
    expect(events.at(-1)).toMatchObject({
      name: interactionDiagnosticEvents.inputRejected,
      attributes: { inputType: 'key.down', reason: 'repeat' },
    });

    // Active gesture rejects Mod+Z, Mod+Shift+Z, and Mod+Y without cancelling the gesture or mutating state.
    const gestureEventStart = events.length;
    renderer.emit({
      type: 'pointer.down',
      pointerId: 1,
      pointerType: 'mouse',
      button: 'primary',
      pressedButtons: ['primary'],
      screenPoint: { x: 10, y: 10 },
      worldPoint: { x: 10, y: 10 },
      modifiers: { alt: false, control: false, meta: false, shift: false },
    });
    expect(renderer.emit(keyDown('z', 'KeyZ', { control: true }))).toEqual({ defaultAction: 'prevent' });
    expect(renderer.emit(keyDown('Z', 'KeyZ', { control: true, shift: true }))).toEqual({ defaultAction: 'prevent' });
    expect(renderer.emit(keyDown('y', 'KeyY', { control: true }))).toEqual({ defaultAction: 'prevent' });
    renderer.emit({
      type: 'pointer.cancel',
      pointerId: 1,
      pointerType: 'mouse',
      button: null,
      pressedButtons: [],
      screenPoint: { x: 10, y: 10 },
      worldPoint: { x: 10, y: 10 },
      modifiers: { alt: false, control: false, meta: false, shift: false },
    });
    await nextTask();
    expect(kernel.read().query.getNode(second)).toBeDefined();
    expect(
      events
        .slice(gestureEventStart)
        .filter((e) => e.name === interactionDiagnosticEvents.inputRejected)
        .map((e) => e.attributes),
    ).toEqual([
      { inputType: 'key.down', gestureType: 'box-selection', reason: 'active-gesture' },
      { inputType: 'key.down', gestureType: 'box-selection', reason: 'active-gesture' },
      { inputType: 'key.down', gestureType: 'box-selection', reason: 'active-gesture' },
    ]);

    // Read-only mode blocks Mod+Z, Mod+Shift+Z, and Mod+Y while allowing programmatic undo/redo.
    mode.set('read-only');
    expect(renderer.emit(keyDown('z', 'KeyZ', { control: true }))).toEqual({ defaultAction: 'prevent' });
    expect(renderer.emit(keyDown('Z', 'KeyZ', { meta: true, shift: true }))).toEqual({ defaultAction: 'prevent' });
    expect(renderer.emit(keyDown('y', 'KeyY', { control: true }))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(kernel.read().query.getNode(second)).toBeDefined();
    expect(
      events
        .filter((e) => e.name === interactionDiagnosticEvents.inputRejected && e.attributes?.reason === 'read-only')
        .map((e) => e.attributes?.commandId),
    ).toEqual(['history.undo', 'history.redo', 'history.redo']);

    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getNode(second)).toBeUndefined();
    await commands.execute(redoCommand, undefined);
    expect(kernel.read().query.getNode(second)).toBeDefined();
    mode.set('edit');

    // Disposing historyPlugin causes Mod+Z to emit capability-unavailable without crashing (ADR-0074).
    await historyInstall.dispose();
    expect(renderer.emit(keyDown('z', 'KeyZ', { control: true }))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(events.at(-1)).toMatchObject({
      name: interactionDiagnosticEvents.inputRejected,
      attributes: { inputType: 'key.down', reason: 'capability-unavailable' },
    });
  } finally {
    await host.dispose();
  }
});

test('createHistoryShortcutPlugin supports disabling secondaryRedoShortcut with null and customizing shortcuts', async () => {
  const renderer = new KeyboardTestRenderer();
  let kernel!: KernelService;
  const consumer = definePlugin({
    requires: { kernel: kernelService },
    setup(context) {
      kernel = context.services.kernel;
    },
  });
  let reads = { undo: 0, redo: 0, secondary: 0 };
  const options: CreateHistoryShortcutPluginOptions = {
    get undoShortcut() {
      reads.undo += 1;
      return { code: 'KeyU', modifierAlternatives: [{ alt: false, control: true, meta: false, shift: false }] };
    },
    get redoShortcut() {
      reads.redo += 1;
      return { code: 'KeyR', modifierAlternatives: [{ alt: false, control: true, meta: false, shift: false }] };
    },
    get secondaryRedoShortcut() {
      reads.secondary += 1;
      return null;
    },
  };
  const shortcutPlugin = createHistoryShortcutPlugin(options);
  expect(reads).toEqual({ undo: 1, redo: 1, secondary: 1 });

  for (let generation = 0; generation < 2; generation += 1) {
    const host = createPluginHost();
    try {
      await Promise.all(
        [
          host.install(kernelPlugin),
          host.install(portPlugin),
          host.install(commandPlugin),
          host.install(sessionPlugin),
          host.install(createRendererPlugin(() => renderer)),
          host.install(interactionPlugin),
          host.install(historyPlugin),
          host.install(shortcutPlugin),
          host.install(consumer),
        ].map((installation) => installation.whenActive()),
      );
      const id = nodeId(`custom-hist-${generation}`);
      kernel.transact((tx) => {
        tx.nodes.add({ id, type: 'task', position: { x: 0, y: 0 }, data: null });
      });
      // Default Mod+Z and Mod+Y are NOT bound.
      expect(renderer.emit(keyDown('z', 'KeyZ', { control: true }))).toBeUndefined();
      expect(renderer.emit(keyDown('y', 'KeyY', { control: true }))).toBeUndefined();

      expect(renderer.emit(keyDown('u', 'KeyU', { control: true }))).toEqual({ defaultAction: 'prevent' });
      await nextTask();
      expect(kernel.read().query.getNode(id)).toBeUndefined();

      expect(renderer.emit(keyDown('r', 'KeyR', { control: true }))).toEqual({ defaultAction: 'prevent' });
      await nextTask();
      expect(kernel.read().query.getNode(id)).toBeDefined();
    } finally {
      await host.dispose();
    }
  }
  expect(reads).toEqual({ undo: 1, redo: 1, secondary: 1 });
});

test('createHistoryShortcutPlugin validates options strictly and rejects duplicate shortcut conflicts', async () => {
  for (const invalid of [null, 123, 'yes', []]) {
    expect(() => createHistoryShortcutPlugin(invalid as never)).toThrow(TypeError);
  }
  const unknown = { undoShortcut: undefined, bogus: true };
  Object.defineProperty(unknown, 'undoShortcut', {
    get(): never {
      throw new Error('must not read undoShortcut before rejecting unknown field');
    },
  });
  expect(() => createHistoryShortcutPlugin(unknown as never)).toThrow(TypeError);

  expect(() => createHistoryShortcutPlugin({ undoShortcut: { code: '', modifierAlternatives: [] } })).toThrow(
    InteractionError,
  );
  expect(() => createHistoryShortcutPlugin({ redoShortcut: null as never })).toThrow(InteractionError);
  expect(() =>
    createHistoryShortcutPlugin({ secondaryRedoShortcut: { code: 'KeyY', modifierAlternatives: [] } }),
  ).toThrow(InteractionError);

  // Duplicate shortcut registration fails deterministically on activation.
  const renderer = new KeyboardTestRenderer();
  const host = createPluginHost();
  const duplicatePlugin = createHistoryShortcutPlugin({
    undoShortcut: { code: 'KeyZ', modifierAlternatives: [{ alt: false, control: true, meta: false, shift: false }] },
    secondaryRedoShortcut: {
      code: 'KeyZ',
      modifierAlternatives: [{ alt: false, control: true, meta: false, shift: false }],
    },
  });
  try {
    await Promise.all(
      [
        host.install(kernelPlugin),
        host.install(portPlugin),
        host.install(commandPlugin),
        host.install(sessionPlugin),
        host.install(createRendererPlugin(() => renderer)),
        host.install(interactionPlugin),
      ].map((installation) => installation.whenActive()),
    );
    const conflictInstall = host.install(duplicatePlugin);
    await expect(conflictInstall.whenActive()).rejects.toMatchObject({
      domain: 'interaction',
      code: 'SHORTCUT_ALREADY_REGISTERED',
    });

    // Cordis rollback must release earlier undo/redo registrations so the keys are unbound and reinstall succeeds.
    expect(renderer.decide(keyDown('z', 'KeyZ', { control: true }))).toBeUndefined();
    expect(renderer.decide(keyDown('Z', 'KeyZ', { control: true, shift: true }))).toBeUndefined();
    expect(renderer.decide(keyDown('y', 'KeyY', { control: true }))).toBeUndefined();
    expect(renderer.emit(keyDown('z', 'KeyZ', { control: true }))).toBeUndefined();

    let kernel!: KernelService;
    const recoveryInstallations = [
      host.install(historyPlugin),
      host.install(createHistoryShortcutPlugin()),
      host.install(
        definePlugin({
          requires: { kernel: kernelService },
          setup(context) {
            kernel = context.services.kernel;
          },
        }),
      ),
    ];
    await Promise.all(recoveryInstallations.map((installation) => installation.whenActive()));
    const recoveredNode = nodeId('recovered-after-conflict');
    kernel.transact((tx) => {
      tx.nodes.add({ id: recoveredNode, type: 'task', position: { x: 0, y: 0 }, data: null });
    });
    expect(renderer.emit(keyDown('z', 'KeyZ', { control: true }))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(kernel.read().query.getNode(recoveredNode)).toBeUndefined();
    expect(renderer.emit(keyDown('y', 'KeyY', { control: true }))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(kernel.read().query.getNode(recoveredNode)).toBeDefined();
  } finally {
    await host.dispose();
  }
});

test('empty-stack History shortcut presses report HistoryError(UNDO_EMPTY | REDO_EMPTY) via commandFault without mutating Kernel', async () => {
  const faults: DiagnosticFault[] = [];
  const renderer = new KeyboardTestRenderer();
  let kernel!: KernelService;
  let history!: HistoryService;
  const host = createPluginHost({
    diagnostics: {
      faultReporter(fault) {
        faults.push(fault);
      },
    },
  });
  const consumer = definePlugin({
    requires: { kernel: kernelService, history: historyService },
    setup(context) {
      kernel = context.services.kernel;
      history = context.services.history;
    },
  });
  try {
    await Promise.all(
      [host.install(createBasicCanvasPlugin(() => renderer, { historyShortcuts: true })), host.install(consumer)].map(
        (installation) => installation.whenActive(),
      ),
    );

    // Empty undo stack: Ctrl+Z reports UNDO_EMPTY via commandFault and leaves Kernel unchanged.
    expect(history.getSnapshot()).toMatchObject({ canUndo: false, canRedo: false });
    expect(renderer.emit(keyDown('z', 'KeyZ', { control: true }))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(kernel.read().snapshot.revision).toBe(0);
    expect(faults).toHaveLength(1);
    expect(faults[0]).toMatchObject({
      event: {
        name: interactionDiagnosticEvents.commandFault,
        attributes: { commandId: undoCommand.id },
      },
    });
    expect(faults[0]?.error).toBeInstanceOf(HistoryError);
    expect((faults[0]?.error as HistoryError).code).toBe('UNDO_EMPTY');

    // Empty redo stack: Ctrl+Shift+Z and Ctrl+Y report REDO_EMPTY via commandFault and leave Kernel unchanged.
    const id = nodeId('empty-redo-node');
    kernel.transact((tx) => {
      tx.nodes.add({ id, type: 'task', position: { x: 0, y: 0 }, data: null });
    });
    expect(history.getSnapshot()).toMatchObject({ canUndo: true, canRedo: false });
    expect(renderer.emit(keyDown('Z', 'KeyZ', { control: true, shift: true }))).toEqual({ defaultAction: 'prevent' });
    expect(renderer.emit(keyDown('y', 'KeyY', { control: true }))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(kernel.read().snapshot.revision).toBe(1);
    expect(kernel.read().query.getNode(id)).toBeDefined();
    expect(faults).toHaveLength(3);
    for (const fault of faults.slice(1)) {
      expect(fault).toMatchObject({
        event: {
          name: interactionDiagnosticEvents.commandFault,
          attributes: { commandId: redoCommand.id },
        },
      });
      expect(fault.error).toBeInstanceOf(HistoryError);
      expect((fault.error as HistoryError).code).toBe('REDO_EMPTY');
    }
  } finally {
    await host.dispose();
  }
});

test('BasicCanvasPluginOptions.historyShortcuts defaults to false, supports true or options object, and validates strictly', async () => {
  // Invalid historyShortcuts values fail at factory call time.
  for (const invalid of [null, 42, 'true', []]) {
    expect(() =>
      createBasicCanvasPlugin(() => new KeyboardTestRenderer(), { historyShortcuts: invalid as never }),
    ).toThrow(TypeError);
  }
  expect(() =>
    createBasicCanvasPlugin(() => new KeyboardTestRenderer(), {
      historyShortcuts: { unknown: true } as never,
    }),
  ).toThrow(TypeError);
  expect(() =>
    createBasicCanvasPlugin(() => new KeyboardTestRenderer(), {
      historyShortcuts: { undoShortcut: { code: '', modifierAlternatives: [] } },
    }),
  ).toThrow(InteractionError);

  // Default (omitted): Mod+Z / Mod+Shift+Z / Mod+Y are NOT bound.
  {
    const renderer = new KeyboardTestRenderer();
    const host = createPluginHost();
    try {
      await host.install(createBasicCanvasPlugin(() => renderer)).whenActive();
      expect(renderer.emit(keyDown('z', 'KeyZ', { control: true }))).toBeUndefined();
      expect(renderer.emit(keyDown('Z', 'KeyZ', { control: true, shift: true }))).toBeUndefined();
      expect(renderer.emit(keyDown('y', 'KeyY', { control: true }))).toBeUndefined();
    } finally {
      await host.dispose();
    }
  }

  // historyShortcuts: true binds Mod+Z, Mod+Shift+Z, Mod+Y.
  {
    const renderer = new KeyboardTestRenderer();
    let kernel!: KernelService;
    const host = createPluginHost();
    try {
      await Promise.all([
        host.install(createBasicCanvasPlugin(() => renderer, { historyShortcuts: true })).whenActive(),
        host
          .install(
            definePlugin({
              requires: { kernel: kernelService },
              setup(context) {
                kernel = context.services.kernel;
              },
            }),
          )
          .whenActive(),
      ]);
      const id = nodeId('basic-shortcut-node');
      kernel.transact((tx) => {
        tx.nodes.add({ id, type: 'task', position: { x: 0, y: 0 }, data: null });
      });
      expect(renderer.emit(keyDown('z', 'KeyZ', { meta: true }))).toEqual({ defaultAction: 'prevent' });
      await nextTask();
      expect(kernel.read().query.getNode(id)).toBeUndefined();
      expect(renderer.emit(keyDown('y', 'KeyY', { control: true }))).toEqual({ defaultAction: 'prevent' });
      await nextTask();
      expect(kernel.read().query.getNode(id)).toBeDefined();
    } finally {
      await host.dispose();
    }
  }

  // historyShortcuts: { secondaryRedoShortcut: null } disables Mod+Y.
  {
    const renderer = new KeyboardTestRenderer();
    const host = createPluginHost();
    try {
      await host
        .install(createBasicCanvasPlugin(() => renderer, { historyShortcuts: { secondaryRedoShortcut: null } }))
        .whenActive();
      expect(renderer.decide(keyDown('z', 'KeyZ', { control: true }))).toEqual({ defaultAction: 'prevent' });
      expect(renderer.decide(keyDown('Z', 'KeyZ', { control: true, shift: true }))).toEqual({
        defaultAction: 'prevent',
      });
      expect(renderer.decide(keyDown('y', 'KeyY', { control: true }))).toBeUndefined();
    } finally {
      await host.dispose();
    }
  }
});

class KeyboardTestRenderer extends TestCanvasRenderer {
  #listener?: RendererInputListener;
  #decide?: RendererInputDispositionListener;

  override subscribeInput(
    listener: RendererInputListener,
    decideDisposition?: RendererInputDispositionListener,
  ): () => void {
    this.#listener = listener;
    this.#decide = decideDisposition;
    return () => {
      this.#listener = undefined;
      this.#decide = undefined;
    };
  }

  decide(input: RendererInput): void | InputDisposition {
    return this.#decide?.(input);
  }

  emit(input: RendererInput): void | InputDisposition {
    return this.#listener?.(input);
  }
}

function keyDown(
  key: string,
  code: string,
  modifiers: Partial<KeyboardInput['modifiers']> = {},
  repeat = false,
): KeyboardInput {
  return {
    type: 'key.down',
    key,
    code,
    repeat,
    modifiers: {
      alt: modifiers.alt ?? false,
      control: modifiers.control ?? false,
      meta: modifiers.meta ?? false,
      shift: modifiers.shift ?? false,
    },
  };
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
