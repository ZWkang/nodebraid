import { expect, test } from 'bun:test';

import type { CanvasFragment } from '@nodebraid/canvas-fragment';
import type { DiagnosticEvent } from '@nodebraid/diagnostics';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import { nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import {
  createDuplicateSelectionPlugin,
  createDuplicateSelectionShortcutPlugin,
} from '@nodebraid/plugin-duplicate-selection';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import {
  interactionDiagnosticEvents,
  interactionModeService,
  interactionPlugin,
  type InteractionModeService,
} from '@nodebraid/plugin-interaction';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import type {
  CanvasRenderer,
  HitResult,
  InputDisposition,
  KeyboardInput,
  RendererDocumentUpdate,
  RendererInput,
  RendererInputListener,
  ScreenPoint,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  createClipboardPlugin,
  createClipboardShortcutPlugin,
  cutSelectionCommand,
  pasteClipboardCommand,
} from '../src';

test('default Clipboard Shortcuts route exact Mod+C and Mod+V through Interaction', async () => {
  const renderer = new InputRenderer();
  let text = '';
  let fragment: CanvasFragment | undefined;
  let encodeCount = 0;
  const sourceId = nodeId('shortcut-source');
  const pastedId = nodeId('shortcut-pasted');
  let kernel: KernelService | undefined;
  let session: SessionService | undefined;
  const consumer = definePlugin({
    requires: { kernel: kernelService, session: sessionService },
    setup(context) {
      kernel = context.services.kernel;
      session = context.services.session;
    },
  });
  const host = createPluginHost();
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => renderer)),
    host.install(interactionPlugin),
    host.install(
      createClipboardPlugin({
        transport: {
          async readText() {
            return text;
          },
          async writeText(value) {
            text = value;
          },
        },
        codec: {
          encode(value) {
            encodeCount += 1;
            fragment = value;
            return 'nodebraid:test';
          },
          decode() {
            return fragment;
          },
        },
        materializeIds: ({ nodeIds }) => ({
          nodes: nodeIds.map((sourceId) => ({ sourceId, materializedId: pastedId })),
          edges: [],
        }),
      }),
    ),
    host.install(createClipboardShortcutPlugin()),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!kernel || !session) throw new Error('Expected Clipboard Shortcut Runtime Services.');
  kernel.transact((transaction) => {
    transaction.nodes.add({ id: sourceId, type: 'task', position: { x: 0, y: 0 }, data: null });
  });
  session.setSelection({ nodeIds: [sourceId], edgeIds: [] });

  expect(renderer.emit(modInput('KeyC'))).toEqual({ defaultAction: 'prevent' });
  await nextTask();
  expect(text).toBe('nodebraid:test');
  expect(renderer.emit(modInput('KeyV'))).toEqual({ defaultAction: 'prevent' });
  await nextTask();
  expect(kernel.read().query.getNode(pastedId)?.position).toEqual({ x: 24, y: 24 });
  expect(
    renderer.emit({ ...modInput('KeyC'), modifiers: { ...modInput('KeyC').modifiers, shift: true } }),
  ).toBeUndefined();
  expect(
    renderer.emit({ ...modInput('KeyC'), modifiers: { ...modInput('KeyC').modifiers, alt: true } }),
  ).toBeUndefined();
  expect(renderer.emit({ ...modInput('KeyC'), repeat: true })).toEqual({ defaultAction: 'prevent' });
  renderer.emit(pointerInput('pointer.down'));
  expect(renderer.emit(modInput('KeyC'))).toEqual({ defaultAction: 'prevent' });
  renderer.emit(pointerInput('pointer.cancel'));
  await nextTask();
  // Mod+X cuts the selected node after writing to clipboard.
  session.setSelection({ nodeIds: [pastedId], edgeIds: [] });
  expect(renderer.emit(modInput('KeyX'))).toEqual({ defaultAction: 'prevent' });
  await nextTask();
  expect(kernel.read().query.getNode(pastedId)).toBeUndefined();
  expect(kernel.read().query.getNode(sourceId)).toBeDefined();
  expect(session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });
  expect(encodeCount).toBe(2);
  expect(renderer.emit({ ...modInput('KeyX'), repeat: true })).toEqual({ defaultAction: 'prevent' });
  expect(
    renderer.emit({ ...modInput('KeyX'), modifiers: { ...modInput('KeyX').modifiers, shift: true } }),
  ).toBeUndefined();
  await host.dispose();
});

test('createClipboardShortcutPlugin validates cutShortcut and allows custom cutShortcut bindings', async () => {
  expect(() =>
    createClipboardShortcutPlugin({
      cutShortcut: { code: '', modifierAlternatives: [] },
    }),
  ).toThrow(expect.objectContaining({ domain: 'plugin.clipboard', code: 'INVALID_CONFIG' }));

  const unknownOptions = { cutShortcut: undefined, extra: true };
  Object.defineProperty(unknownOptions, 'cutShortcut', {
    get(): never {
      throw new Error('must not read cutShortcut before checking unknown keys');
    },
  });
  expect(() => createClipboardShortcutPlugin(unknownOptions as never)).toThrow(
    expect.objectContaining({ domain: 'plugin.clipboard', code: 'INVALID_CONFIG' }),
  );

  let cutReads = 0;
  const customShortcutPlugin = createClipboardShortcutPlugin({
    get cutShortcut() {
      cutReads += 1;
      return {
        code: 'KeyK',
        modifierAlternatives: [{ alt: false, control: true, meta: false, shift: false }],
      };
    },
  });
  expect(cutReads).toBe(1);

  const renderer = new InputRenderer();
  let text = '';
  const sourceId = nodeId('custom-cut-source');
  let kernel!: KernelService;
  let session!: SessionService;
  const consumer = definePlugin({
    requires: { kernel: kernelService, session: sessionService },
    setup(context) {
      kernel = context.services.kernel;
      session = context.services.session;
    },
  });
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
        host.install(
          createClipboardPlugin({
            transport: {
              async readText() {
                return text;
              },
              async writeText(value) {
                text = value;
              },
            },
            codec: {
              encode: () => 'custom-cut-payload',
              decode: () => undefined,
            },
            materializeIds: () => ({ nodes: [], edges: [] }),
          }),
        ),
        host.install(customShortcutPlugin),
        host.install(consumer),
      ].map((installation) => installation.whenActive()),
    );
    kernel.transact((tx) => {
      tx.nodes.add({ id: sourceId, type: 'task', position: { x: 0, y: 0 }, data: null });
    });
    session.setSelection({ nodeIds: [sourceId], edgeIds: [] });

    // Default Mod+X is not bound when custom cutShortcut is configured.
    expect(renderer.emit(modInput('KeyX'))).toBeUndefined();
    expect(
      renderer.emit({
        type: 'key.down',
        key: 'k',
        code: 'KeyK',
        repeat: false,
        modifiers: { alt: false, control: true, meta: false, shift: false },
      }),
    ).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(text).toBe('custom-cut-payload');
    expect(kernel.read().query.getNode(sourceId)).toBeUndefined();
  } finally {
    await host.dispose();
  }
});

test('read-only mode allows Mod+C copy, blocks Mod+V paste and Mod+D duplicate with inputRejected, and allows programmatic paste', async () => {
  const renderer = new InputRenderer();
  const events: DiagnosticEvent[] = [];
  let text = '';
  let fragment: CanvasFragment | undefined;
  let pasteSeq = 1;
  let dupSeq = 1;
  const sourceId = nodeId('ro-source');
  let kernel!: KernelService;
  let session!: SessionService;
  let commands!: CommandService;
  let mode!: InteractionModeService;
  const consumer = definePlugin({
    requires: {
      kernel: kernelService,
      session: sessionService,
      commands: commandService,
      mode: interactionModeService,
    },
    setup(context) {
      kernel = context.services.kernel;
      session = context.services.session;
      commands = context.services.commands;
      mode = context.services.mode;
    },
  });
  const host = createPluginHost({ diagnostics: { sink: (event) => events.push(event) } });
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => renderer)),
    host.install(interactionPlugin, { mode: 'read-only' }),
    host.install(
      createClipboardPlugin({
        transport: {
          async readText() {
            return text;
          },
          async writeText(value) {
            text = value;
          },
        },
        codec: {
          encode(value) {
            fragment = value;
            return 'nodebraid:ro-test';
          },
          decode() {
            return fragment;
          },
        },
        materializeIds: ({ nodeIds }) => ({
          nodes: nodeIds.map((id) => ({ sourceId: id, materializedId: nodeId(`pasted-${pasteSeq++}`) })),
          edges: [],
        }),
      }),
    ),
    host.install(createClipboardShortcutPlugin()),
    host.install(
      createDuplicateSelectionPlugin({
        materializeIds: ({ nodeIds }) => ({
          nodes: nodeIds.map((id) => ({ sourceId: id, duplicateId: nodeId(`dup-${dupSeq++}`) })),
          edges: [],
        }),
      }),
    ),
    host.install(createDuplicateSelectionShortcutPlugin()),
    host.install(consumer),
  ];
  try {
    await Promise.all(installations.map((installation) => installation.whenActive()));
    kernel.transact((tx) => {
      tx.nodes.add({ id: sourceId, type: 'task', position: { x: 0, y: 0 }, data: null });
    });
    session.setSelection({ nodeIds: [sourceId], edgeIds: [] });

    // Mod+C copy is marked allowInReadOnly: true and succeeds.
    expect(renderer.emit(modInput('KeyC'))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(text).toBe('nodebraid:ro-test');
    expect(events.filter((e) => e.name === interactionDiagnosticEvents.inputRejected)).toEqual([]);

    // Mod+V paste is blocked in read-only mode while still preventing default.
    expect(renderer.emit(modInput('KeyV'))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(kernel.read().snapshot.nodes).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({
      name: interactionDiagnosticEvents.inputRejected,
      level: 'info',
      attributes: { inputType: 'key.down', commandId: 'clipboard.paste', reason: 'read-only' },
    });

    // Mod+X cut is blocked in read-only mode while still preventing default.
    expect(renderer.emit(modInput('KeyX'))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(kernel.read().snapshot.nodes).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({
      name: interactionDiagnosticEvents.inputRejected,
      level: 'info',
      attributes: { inputType: 'key.down', commandId: 'clipboard.cut', reason: 'read-only' },
    });

    // Mod+D duplicate is blocked in read-only mode while still preventing default.
    expect(
      renderer.emit({
        type: 'key.down',
        key: 'd',
        code: 'KeyD',
        repeat: false,
        modifiers: { alt: false, control: false, meta: true, shift: false },
      }),
    ).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(kernel.read().snapshot.nodes).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({
      name: interactionDiagnosticEvents.inputRejected,
      level: 'info',
      attributes: { inputType: 'key.down', commandId: 'selection.duplicate', reason: 'read-only' },
    });

    // Programmatic paste command still works in read-only mode.
    await commands.execute(pasteClipboardCommand, undefined);
    expect(kernel.read().snapshot.nodes).toHaveLength(2);

    // Switching back to edit re-enables Mod+V paste and Mod+X cut shortcuts.
    mode.set('edit');
    expect(renderer.emit(modInput('KeyV'))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(kernel.read().snapshot.nodes).toHaveLength(3);
    expect(renderer.emit(modInput('KeyX'))).toEqual({ defaultAction: 'prevent' });
    await nextTask();
    expect(kernel.read().snapshot.nodes).toHaveLength(2);
    // Programmatic cut command still works in read-only mode.
    mode.set('read-only');
    session.setSelection({ nodeIds: [sourceId], edgeIds: [] });
    await expect(commands.execute(cutSelectionCommand, undefined)).resolves.not.toBeNull();
    expect(kernel.read().snapshot.nodes).toHaveLength(1);
  } finally {
    await host.dispose();
  }
});

class InputRenderer implements CanvasRenderer {
  readonly #listeners = new Set<RendererInputListener>();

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
  subscribeInput(listener: RendererInputListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  hitTest(point: ScreenPoint): HitResult {
    return { type: 'canvas', worldPoint: point };
  }
  capturePointer(_pointerId: number): void {}
  releasePointer(_pointerId: number): void {}
  focus(): void {}
  dispose(): Promise<void> {
    this.#listeners.clear();
    return Promise.resolve();
  }
  emit(input: RendererInput): InputDisposition | undefined {
    let disposition: InputDisposition | undefined;
    for (const listener of this.#listeners) disposition = listener(input) ?? disposition;
    return disposition;
  }
}

function modInput(code: 'KeyC' | 'KeyV' | 'KeyX'): KeyboardInput {
  return {
    type: 'key.down',
    key: code === 'KeyC' ? 'c' : code === 'KeyV' ? 'v' : 'x',
    code,
    repeat: false,
    modifiers: { alt: false, control: false, meta: true, shift: false },
  };
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function pointerInput(type: 'pointer.down' | 'pointer.cancel'): RendererInput {
  return {
    type,
    pointerId: 7,
    pointerType: 'mouse',
    screenPoint: { x: 10, y: 10 },
    worldPoint: { x: 10, y: 10 },
    button: type === 'pointer.down' ? 'primary' : null,
    pressedButtons: type === 'pointer.down' ? ['primary'] : [],
    modifiers: { alt: false, control: false, meta: false, shift: false },
  };
}
