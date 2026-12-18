import { expect, test } from 'bun:test';

import type { DiagnosticEvent } from '@nodebraid/diagnostics';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import { edgeId, nodeId, type CanvasNode, type Point } from '@nodebraid/kernel';
import {
  CommandError,
  commandPlugin,
  commandService,
  defineCommand,
  type CommandService,
} from '@nodebraid/plugin-command';
import { historyPlugin, historyService, type HistoryService } from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import type {
  CanvasRenderer,
  HitResult,
  InputDisposition,
  KeyboardInput,
  PointerInput,
  RendererDocumentUpdate,
  RendererInput,
  RendererInputDispositionListener,
  RendererInputListener,
  ScreenPoint,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  defineInteractionShortcut,
  interactionDiagnosticEvents,
  interactionPlugin,
  interactionShortcutService,
  selectAllCommand,
  type InteractionShortcutService,
} from '../src';

class SelectAllTestRenderer implements CanvasRenderer {
  private listener?: RendererInputListener;
  private dispositionListener?: RendererInputDispositionListener;
  private nodes: readonly CanvasNode[] = [];
  private session: SessionSnapshot = {
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  };

  updateDocument(update: RendererDocumentUpdate): void {
    this.nodes = update.type === 'reset' ? update.view.snapshot.nodes : update.commit.after.snapshot.nodes;
  }

  updateSession(snapshot: SessionSnapshot): void {
    this.session = snapshot;
  }

  updateInteraction(_projection: InteractionProjection | null): void {}

  getProjectionSnapshot() {
    return {
      viewport: this.session.viewport,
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
    this.listener = listener;
    this.dispositionListener = decideDisposition;
    return () => {
      if (this.listener === listener) this.listener = undefined;
      if (this.dispositionListener === decideDisposition) this.dispositionListener = undefined;
    };
  }

  hitTest(point: ScreenPoint): HitResult | null {
    const { viewport } = this.session;
    const worldPoint: Point = {
      x: (point.x - viewport.x) / viewport.zoom,
      y: (point.y - viewport.y) / viewport.zoom,
    };
    for (let index = this.nodes.length - 1; index >= 0; index -= 1) {
      const node = this.nodes[index]!;
      const size = node.size ?? { width: 80, height: 40 };
      if (
        worldPoint.x >= node.position.x &&
        worldPoint.x <= node.position.x + size.width &&
        worldPoint.y >= node.position.y &&
        worldPoint.y <= node.position.y + size.height
      ) {
        return { type: 'node', nodeId: node.id, worldPoint };
      }
    }
    return { type: 'canvas', worldPoint };
  }

  focus(): void {}
  capturePointer(_pointerId: number): void {}
  releasePointer(_pointerId: number): void {}
  async dispose(): Promise<void> {}

  decide(input: RendererInput): void | InputDisposition {
    return this.dispositionListener?.(input);
  }

  dispatch(input: RendererInput): void | InputDisposition {
    return this.listener?.(input);
  }
}

async function activateRuntime() {
  const renderer = new SelectAllTestRenderer();
  const events: DiagnosticEvent[] = [];
  const faults: unknown[] = [];
  let commands!: CommandService;
  let kernel!: KernelService;
  let session!: SessionService;
  let history!: HistoryService;
  let shortcuts!: InteractionShortcutService;

  const probe = definePlugin({
    name: 'test.select-all-probe',
    requires: {
      commands: commandService,
      kernel: kernelService,
      session: sessionService,
      history: historyService,
      shortcuts: interactionShortcutService,
    },
    setup(context) {
      commands = context.services.commands;
      kernel = context.services.kernel;
      session = context.services.session;
      history = context.services.history;
      shortcuts = context.services.shortcuts;
    },
  });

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
  host.install(kernelPlugin);
  host.install(portPlugin);
  host.install(commandPlugin);
  host.install(sessionPlugin);
  host.install(historyPlugin);
  host.install(createRendererPlugin(() => renderer));
  const interactionInstallation = host.install(interactionPlugin);
  const probeInstallation = host.install(probe);
  await probeInstallation.whenActive();

  return { host, renderer, commands, kernel, session, history, shortcuts, events, faults, interactionInstallation };
}

function keyInput(
  overrides: Partial<KeyboardInput> & { readonly type?: 'key.down' | 'key.up'; readonly code?: string } = {},
): KeyboardInput {
  return {
    type: overrides.type ?? 'key.down',
    key: overrides.key ?? 'a',
    code: overrides.code ?? 'KeyA',
    repeat: overrides.repeat ?? false,
    modifiers: overrides.modifiers ?? { alt: false, control: true, meta: false, shift: false },
  };
}

function pointerInput(type: PointerInput['type'], point: Point, overrides: Partial<PointerInput> = {}): PointerInput {
  return {
    type,
    pointerId: overrides.pointerId ?? 1,
    pointerType: overrides.pointerType ?? 'mouse',
    button: overrides.button ?? (type === 'pointer.move' ? null : 'primary'),
    pressedButtons: overrides.pressedButtons ?? (type === 'pointer.up' || type === 'pointer.cancel' ? [] : ['primary']),
    screenPoint: overrides.screenPoint ?? point,
    worldPoint: overrides.worldPoint ?? point,
    modifiers: overrides.modifiers ?? { alt: false, control: false, meta: false, shift: false },
  };
}

test('selectAllCommand selects all Nodes in canonical order with empty edgeIds and no Commit or History Entry', async () => {
  const { commands, history, host, kernel, session } = await activateRuntime();
  const nodeZ = nodeId('node-z');
  const nodeA = nodeId('node-a');
  const nodeM = nodeId('node-m');
  const edgeAB = edgeId('edge-1');

  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeZ,
      type: 'task',
      position: { x: 200, y: 0 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeA,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeM,
      type: 'task',
      position: { x: 100, y: 0 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.edges.add({
      id: edgeAB,
      type: 'flow',
      source: { nodeId: nodeA },
      target: { nodeId: nodeZ },
      data: null,
    });
  });
  session.setSelection({ nodeIds: [nodeZ], edgeIds: [edgeAB] });
  const revisionBefore = kernel.read().snapshot.revision;
  const historyBefore = history.getSnapshot();
  let commits = 0;
  const stopCommits = kernel.observeCommits(() => {
    commits += 1;
  });

  const result = await commands.execute(selectAllCommand, undefined);

  expect(selectAllCommand.id).toBe('interaction.selection.select-all');
  expect(result).toEqual({ nodeIds: [nodeA, nodeM, nodeZ], edgeIds: [] });
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.nodeIds)).toBe(true);
  expect(Object.isFrozen(result.edgeIds)).toBe(true);
  expect(session.getSnapshot().selection).toEqual({ nodeIds: [nodeA, nodeM, nodeZ], edgeIds: [] });
  expect(commits).toBe(0);
  expect(kernel.read().snapshot.revision).toBe(revisionBefore);
  expect(history.getSnapshot()).toEqual(historyBefore);

  stopCommits();
  await host.dispose();
});

test('selectAllCommand returns an empty SelectionSnapshot on an empty Document and respects AbortSignal', async () => {
  const { commands, host, kernel, session } = await activateRuntime();
  let sessionNotifications = 0;
  const stopSession = session.subscribe(() => {
    sessionNotifications += 1;
  });

  const emptyResult = await commands.execute(selectAllCommand, undefined);
  expect(emptyResult).toEqual({ nodeIds: [], edgeIds: [] });
  expect(Object.isFrozen(emptyResult)).toBe(true);
  expect(sessionNotifications).toBe(0);
  expect(kernel.read().snapshot.revision).toBe(0);

  const nodeA = nodeId('node-a');
  kernel.transact((transaction) => {
    transaction.nodes.add({ id: nodeA, type: 'task', position: { x: 0, y: 0 }, data: null });
  });
  const abortController = new AbortController();
  const reason = new Error('aborted-select-all');
  abortController.abort(reason);
  await expect(commands.execute(selectAllCommand, undefined, { signal: abortController.signal })).rejects.toBe(reason);
  expect(session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });

  stopSession();
  await host.dispose();
});

test('built-in Ctrl+A and Cmd+A prevent default synchronously and select all Nodes only', async () => {
  const { faults, host, kernel, renderer, session } = await activateRuntime();
  const nodeA = nodeId('a');
  const nodeB = nodeId('b');
  const edge1 = edgeId('e1');
  kernel.transact((transaction) => {
    transaction.nodes.add({ id: nodeB, type: 'task', position: { x: 100, y: 0 }, data: null });
    transaction.nodes.add({ id: nodeA, type: 'task', position: { x: 0, y: 0 }, data: null });
    transaction.edges.add({
      id: edge1,
      type: 'flow',
      source: { nodeId: nodeA },
      target: { nodeId: nodeB },
      data: null,
    });
  });

  for (const modifiers of [
    { alt: false, control: true, meta: false, shift: false },
    { alt: false, control: false, meta: true, shift: false },
  ]) {
    session.setSelection({ nodeIds: [], edgeIds: [edge1] });
    const input = keyInput({ modifiers });
    expect(renderer.decide(input)).toEqual({ defaultAction: 'prevent' });
    expect(renderer.dispatch(input)).toEqual({ defaultAction: 'prevent' });
    await Promise.resolve();
    expect(session.getSnapshot().selection).toEqual({ nodeIds: [nodeA, nodeB], edgeIds: [] });
  }

  session.clearSelection();
  const nonMatchingInputs: KeyboardInput[] = [
    keyInput({ modifiers: { alt: false, control: false, meta: false, shift: false } }),
    keyInput({ modifiers: { alt: false, control: true, meta: false, shift: true } }),
    keyInput({ modifiers: { alt: true, control: true, meta: false, shift: false } }),
    keyInput({ modifiers: { alt: false, control: true, meta: true, shift: false } }),
    keyInput({ type: 'key.up', modifiers: { alt: false, control: true, meta: false, shift: false } }),
  ];
  for (const input of nonMatchingInputs) {
    expect(renderer.decide(input)).toBeUndefined();
    expect(renderer.dispatch(input)).toBeUndefined();
  }
  await Promise.resolve();
  expect(session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });
  expect(faults).toEqual([]);

  await host.dispose();
});

test('built-in Ctrl/Cmd+A rejects repeat and active gestures with inputRejected while preventing default', async () => {
  const { events, host, kernel, renderer, session } = await activateRuntime();
  const nodeA = nodeId('drag-a');
  const nodeB = nodeId('drag-b');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeA,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeB,
      type: 'task',
      position: { x: 200, y: 0 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });

  const repeatInput = keyInput({ repeat: true });
  expect(renderer.decide(repeatInput)).toEqual({ defaultAction: 'prevent' });
  expect(renderer.dispatch(repeatInput)).toEqual({ defaultAction: 'prevent' });
  await Promise.resolve();
  expect(session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });
  expect(events.at(-1)).toMatchObject({
    name: interactionDiagnosticEvents.inputRejected,
    level: 'info',
    attributes: { inputType: 'key.down', reason: 'repeat' },
  });

  // Start an active node-drag gesture on nodeA
  renderer.dispatch(pointerInput('pointer.down', { x: 20, y: 20 }));
  renderer.dispatch(pointerInput('pointer.move', { x: 50, y: 20 }));
  const duringGesture = keyInput();
  expect(renderer.decide(duringGesture)).toEqual({ defaultAction: 'prevent' });
  expect(renderer.dispatch(duringGesture)).toEqual({ defaultAction: 'prevent' });
  await Promise.resolve();
  expect(session.getSnapshot().selection).toEqual({ nodeIds: [nodeA], edgeIds: [] });
  expect(events.at(-1)).toMatchObject({
    name: interactionDiagnosticEvents.inputRejected,
    level: 'info',
    attributes: { inputType: 'key.down', gestureType: 'node-drag', reason: 'active-gesture' },
  });

  renderer.dispatch(pointerInput('pointer.cancel', { x: 50, y: 20 }));
  await host.dispose();
});

test('application custom Ctrl/Cmd+A shortcut overrides built-in behavior without conflict and restores on dispose', async () => {
  const { commands, host, kernel, renderer, session, shortcuts } = await activateRuntime();
  const nodeA = nodeId('a');
  const nodeB = nodeId('b');
  kernel.transact((transaction) => {
    transaction.nodes.add({ id: nodeA, type: 'task', position: { x: 0, y: 0 }, data: null });
    transaction.nodes.add({ id: nodeB, type: 'task', position: { x: 100, y: 0 }, data: null });
  });

  const customCommand = defineCommand<void, void>('app.custom-select-all');
  let customRuns = 0;
  const commandReg = commands.register(customCommand, () => {
    customRuns += 1;
  });
  const shortcutReg = shortcuts.register({
    shortcut: defineInteractionShortcut({
      code: 'KeyA',
      modifierAlternatives: [
        { alt: false, control: true, meta: false, shift: false },
        { alt: false, control: false, meta: true, shift: false },
      ],
    }),
    command: customCommand,
  });

  const ctrlA = keyInput({ modifiers: { alt: false, control: true, meta: false, shift: false } });
  expect(renderer.decide(ctrlA)).toEqual({ defaultAction: 'prevent' });
  expect(renderer.dispatch(ctrlA)).toEqual({ defaultAction: 'prevent' });
  await Promise.resolve();
  expect(customRuns).toBe(1);
  expect(session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });

  await shortcutReg.dispose();
  expect(renderer.decide(ctrlA)).toEqual({ defaultAction: 'prevent' });
  expect(renderer.dispatch(ctrlA)).toEqual({ defaultAction: 'prevent' });
  await Promise.resolve();
  expect(customRuns).toBe(1);
  expect(session.getSnapshot().selection).toEqual({ nodeIds: [nodeA, nodeB], edgeIds: [] });

  await commandReg.dispose();
  await host.dispose();
});

test('disposing interactionPlugin unregisters selectAllCommand', async () => {
  const { commands, host, interactionInstallation } = await activateRuntime();
  await expect(commands.execute(selectAllCommand, undefined)).resolves.toEqual({ nodeIds: [], edgeIds: [] });

  await interactionInstallation.dispose();
  let error: unknown;
  try {
    await commands.execute(selectAllCommand, undefined);
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(CommandError);
  expect((error as CommandError).code).toBe('COMMAND_NOT_FOUND');

  await host.dispose();
});
