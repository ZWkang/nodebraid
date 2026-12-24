import { describe, expect, test } from 'bun:test';

import type { DiagnosticEvent, DiagnosticFault } from '@nodebraid/diagnostics';
import { edgeId, nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, defineCommand, type CommandService } from '@nodebraid/plugin-command';
import { historyPlugin, redoCommand, undoCommand } from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionConfig, type SessionService } from '@nodebraid/plugin-session';
import type {
  CanvasRenderer,
  HitResult,
  InputDisposition,
  InputModifiers,
  RendererDocumentUpdate,
  RendererInput,
  RendererInputDispositionListener,
  RendererInputListener,
  RendererProjectionSnapshot,
  ScreenPoint,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  defineInteractionShortcut,
  interactionDiagnosticEvents,
  interactionModeService,
  interactionPlugin,
  interactionShortcutService,
  type InteractionConfig,
  type InteractionModeService,
  type InteractionShortcutService,
  type KeyboardActivationTarget,
} from '../src';

const noModifiers: InputModifiers = Object.freeze({ alt: false, control: false, meta: false, shift: false });
const shiftModifiers: InputModifiers = Object.freeze({ alt: false, control: false, meta: false, shift: true });
const ctrlModifiers: InputModifiers = Object.freeze({ alt: false, control: true, meta: false, shift: false });
const metaModifiers: InputModifiers = Object.freeze({ alt: false, control: false, meta: true, shift: false });
const ctrlShiftModifiers: InputModifiers = Object.freeze({ alt: false, control: true, meta: false, shift: true });

interface Harness {
  readonly renderer: KeyboardTestRenderer;
  readonly kernel: KernelService;
  readonly session: SessionService;
  readonly commands: CommandService;
  readonly mode: InteractionModeService;
  readonly shortcuts: InteractionShortcutService;
  readonly events: DiagnosticEvent[];
  readonly faults: DiagnosticFault[];
  dispose(): Promise<void>;
}

async function createHarness(
  interactionConfig?: InteractionConfig,
  sessionConfig?: SessionConfig,
  targetSize: Readonly<{ width: number; height: number }> = { width: 800, height: 600 },
): Promise<Harness> {
  const events: DiagnosticEvent[] = [];
  const faults: DiagnosticFault[] = [];
  const renderer = new KeyboardTestRenderer(targetSize);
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
  let kernel!: KernelService;
  let session!: SessionService;
  let commands!: CommandService;
  let mode!: InteractionModeService;
  let shortcuts!: InteractionShortcutService;

  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin, sessionConfig),
    host.install(historyPlugin),
    host.install(createRendererPlugin(() => renderer)),
    host.install(interactionPlugin, interactionConfig),
    host.install(
      definePlugin({
        name: 'test.keyboard-nav-probe',
        requires: {
          kernel: kernelService,
          session: sessionService,
          commands: commandService,
          mode: interactionModeService,
          shortcuts: interactionShortcutService,
        },
        setup(context) {
          kernel = context.services.kernel;
          session = context.services.session;
          commands = context.services.commands;
          mode = context.services.mode;
          shortcuts = context.services.shortcuts;
        },
      }),
    ),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  return {
    renderer,
    kernel,
    session,
    commands,
    mode,
    shortcuts,
    events,
    faults,
    dispose: () => host.dispose(),
  };
}

function seedGraph(kernel: KernelService) {
  const nB = nodeId('node-b');
  const nA = nodeId('node-a');
  const nC = nodeId('node-c');
  const e2 = edgeId('edge-2');
  const e1 = edgeId('edge-1');
  kernel.transact((tx) => {
    // Insert out of canonical order to prove traversal is strictly canonical.
    tx.nodes.add({ id: nB, type: 'step', position: { x: 300, y: 120 }, size: { width: 120, height: 60 }, data: null });
    tx.nodes.add({ id: nA, type: 'step', position: { x: 40, y: 80 }, size: { width: 120, height: 60 }, data: null });
    tx.nodes.add({ id: nC, type: 'step', position: { x: 520, y: 260 }, size: { width: 120, height: 60 }, data: null });
    tx.edges.add({ id: e2, type: 'flow', source: { nodeId: nB }, target: { nodeId: nC }, data: null });
    tx.edges.add({ id: e1, type: 'flow', source: { nodeId: nA }, target: { nodeId: nB }, data: null });
  });
  return { nA, nB, nC, e1, e2 };
}

describe('keyboard focus traversal (Tab / Shift+Tab) and Enter activation', () => {
  test('traverses nodes then edges in canonical ID order with wrap-around and does not trap Tab on empty graph', async () => {
    const h = await createHarness();
    try {
      // Empty graph must not prevent default Tab so keyboard focus can leave an empty canvas.
      expect(h.renderer.keyDown('Tab', 'Tab')).toBeUndefined();
      expect(h.renderer.keyDown('Tab', 'Tab', { modifiers: shiftModifiers })).toBeUndefined();
      expect(h.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });

      const { nA, nB, nC, e1, e2 } = seedGraph(h.kernel);

      // Forward traversal: empty -> nA -> nB -> nC -> e1 -> e2 -> wrap to nA.
      const expectedForward = [
        { nodeIds: [nA], edgeIds: [] },
        { nodeIds: [nB], edgeIds: [] },
        { nodeIds: [nC], edgeIds: [] },
        { nodeIds: [], edgeIds: [e1] },
        { nodeIds: [], edgeIds: [e2] },
        { nodeIds: [nA], edgeIds: [] },
      ];
      for (const expected of expectedForward) {
        expect(h.renderer.keyDown('Tab', 'Tab')).toEqual({ defaultAction: 'prevent' });
        expect(h.session.getSnapshot().selection).toEqual(expected);
      }

      // Backward traversal from nA wraps to e2 -> e1 -> nC.
      expect(h.renderer.keyDown('Tab', 'Tab', { modifiers: shiftModifiers })).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [e2] });
      expect(h.renderer.keyDown('Tab', 'Tab', { modifiers: shiftModifiers })).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [e1] });
      expect(h.renderer.keyDown('Tab', 'Tab', { modifiers: shiftModifiers })).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().selection).toEqual({ nodeIds: [nC], edgeIds: [] });

      // From empty selection, Shift+Tab selects the last canonical entity (e2).
      h.session.clearSelection();
      expect(h.renderer.keyDown('Tab', 'Tab', { modifiers: shiftModifiers })).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [e2] });

      // From multi-selection, Tab advances past the last selected canonical entity and Shift+Tab moves before the first.
      h.session.setSelection({ nodeIds: [nA, nC], edgeIds: [] });
      expect(h.renderer.keyDown('Tab', 'Tab')).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [e1] });

      h.session.setSelection({ nodeIds: [nB], edgeIds: [e2] });
      expect(h.renderer.keyDown('Tab', 'Tab', { modifiers: shiftModifiers })).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().selection).toEqual({ nodeIds: [nA], edgeIds: [] });
    } finally {
      await h.dispose();
    }
  });

  test('skips IME composition, ignores modified Tab, composes with Delete/Undo, and respects opt-out', async () => {
    const h = await createHarness();
    try {
      const { nA, nB } = seedGraph(h.kernel);

      // Composing Tab / Enter are completely ignored.
      expect(h.renderer.keyDown('Tab', 'Tab', { isComposing: true })).toBeUndefined();
      expect(h.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });

      // Ctrl+Tab / Alt+Tab / Meta+Tab are not hijacked.
      expect(h.renderer.keyDown('Tab', 'Tab', { modifiers: ctrlModifiers })).toBeUndefined();
      expect(h.renderer.keyDown('Tab', 'Tab', { modifiers: metaModifiers })).toBeUndefined();
      expect(h.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });

      // Tab selects nA, Delete removes nA + incident edge e1, Undo restores both.
      expect(h.renderer.keyDown('Tab', 'Tab')).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().selection).toEqual({ nodeIds: [nA], edgeIds: [] });
      h.renderer.keyDown('Delete', 'Delete');
      await Promise.resolve();
      await Promise.resolve();
      expect(h.kernel.read().query.getNode(nA)).toBeUndefined();
      expect(h.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });
      expect(h.renderer.keyDown('Tab', 'Tab')).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().selection).toEqual({ nodeIds: [nB], edgeIds: [] });

      await h.commands.execute(undoCommand, undefined);
      expect(h.kernel.read().query.getNode(nA)).toBeDefined();
      await h.commands.execute(redoCommand, undefined);
      expect(h.kernel.read().query.getNode(nA)).toBeUndefined();
    } finally {
      await h.dispose();
    }

    // Opt-out via keyboardNavigation: { enabled: false }.
    const disabled = await createHarness({ keyboardNavigation: { enabled: false } });
    try {
      const { nA } = seedGraph(disabled.kernel);
      expect(disabled.renderer.keyDown('Tab', 'Tab')).toBeUndefined();
      expect(disabled.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });
      disabled.session.setSelection({ nodeIds: [nA], edgeIds: [] });
      expect(disabled.renderer.keyDown('Enter', 'Enter')).toBeUndefined();
    } finally {
      await disabled.dispose();
    }
  });

  test('triggers Enter semantic activation on single node/edge in edit and read-only modes and isolates callback faults', async () => {
    const activated: KeyboardActivationTarget[] = [];
    let shouldThrow = false;
    const h = await createHarness({
      keyboardNavigation: {
        enabled: true,
        onActivate(target) {
          if (shouldThrow) throw new Error('activate callback boom');
          activated.push(target);
        },
      },
    });
    try {
      const { nA, nB, e1 } = seedGraph(h.kernel);

      // Empty selection -> Enter does nothing and does not prevent default.
      expect(h.renderer.keyDown('Enter', 'Enter')).toBeUndefined();
      expect(activated).toEqual([]);

      // Multi-selection -> Enter does nothing and does not prevent default.
      h.session.setSelection({ nodeIds: [nA, nB], edgeIds: [] });
      expect(h.renderer.keyDown('Enter', 'Enter')).toBeUndefined();
      expect(activated).toEqual([]);

      // Single node -> Enter activates + emits diagnostic event.
      h.session.setSelection({ nodeIds: [nA], edgeIds: [] });
      expect(h.renderer.keyDown('Enter', 'Enter')).toEqual({ defaultAction: 'prevent' });
      expect(activated).toEqual([{ kind: 'node', id: nA }]);
      expect(h.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.entityActivated,
        attributes: { entityKind: 'node', entityId: nA, mode: 'edit' },
      });

      // Repeat Enter is rejected while still preventing default.
      expect(h.renderer.keyDown('Enter', 'Enter', { repeat: true })).toEqual({ defaultAction: 'prevent' });
      expect(activated).toHaveLength(1);
      expect(h.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.inputRejected,
        attributes: { inputType: 'key.down', reason: 'repeat' },
      });

      // Single edge in read-only mode -> still traverses and activates without mutating Document.
      h.mode.set('read-only');
      const revisionBefore = h.kernel.read().snapshot.revision;
      h.session.setSelection({ nodeIds: [], edgeIds: [e1] });
      expect(h.renderer.keyDown('Enter', 'NumpadEnter')).toEqual({ defaultAction: 'prevent' });
      expect(activated).toEqual([
        { kind: 'node', id: nA },
        { kind: 'edge', id: e1 },
      ]);
      expect(h.events.at(-1)).toMatchObject({
        name: interactionDiagnosticEvents.entityActivated,
        attributes: { entityKind: 'edge', entityId: e1, mode: 'read-only' },
      });
      expect(h.kernel.read().snapshot.revision).toBe(revisionBefore);

      // Composing Enter is ignored.
      expect(h.renderer.keyDown('Enter', 'Enter', { isComposing: true })).toBeUndefined();
      expect(activated).toHaveLength(2);

      // Callback fault is isolated via diagnostics.reportFault without breaking subsequent navigation.
      shouldThrow = true;
      expect(h.renderer.keyDown('Enter', 'Enter')).toEqual({ defaultAction: 'prevent' });
      expect(h.faults).toHaveLength(1);
      expect(h.faults[0]).toMatchObject({
        event: {
          name: interactionDiagnosticEvents.keyboardNavigationFault,
          attributes: { entityKind: 'edge', entityId: e1 },
        },
      });
      shouldThrow = false;
      expect(h.renderer.keyDown('Tab', 'Tab')).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().selection.edgeIds).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  });
});

describe('viewport zoom shortcuts (Mod+=, Mod+-, Mod+0, Mod+1)', () => {
  test('zooms in, zooms out, resets to 100%, and fits view around target center in edit and read-only modes', async () => {
    const h = await createHarness({
      minZoom: 0.5,
      maxZoom: 2,
      zoomShortcuts: { enabled: true, zoomStep: 1.25, fitPadding: 40 },
    });
    try {
      seedGraph(h.kernel);

      // Start at { x: 0, y: 0, zoom: 1 } with targetSize 800x600 (center = 400, 300).
      expect(h.renderer.keyDown('=', 'Equal', { modifiers: ctrlModifiers })).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().viewport).toEqual({ x: -100, y: -75, zoom: 1.25 });

      // Shift + Equal (Ctrl++) and NumpadAdd also zoom in and clamp to maxZoom.
      expect(h.renderer.keyDown('+', 'Equal', { modifiers: ctrlShiftModifiers })).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().viewport.zoom).toBeCloseTo(1.5625, 10);
      expect(h.renderer.keyDown('+', 'NumpadAdd', { modifiers: metaModifiers })).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().viewport.zoom).toBeCloseTo(1.953125, 10);
      expect(h.renderer.keyDown('=', 'Equal', { modifiers: ctrlModifiers })).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().viewport.zoom).toBe(2);

      // Mod+0 resets zoom to 100% around viewport center, inverting the center-zoom cleanly back to (0, 0, 1).
      expect(h.renderer.keyDown('0', 'Digit0', { modifiers: metaModifiers })).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().viewport.zoom).toBe(1);
      expect(h.session.getSnapshot().viewport.x).toBeCloseTo(0, 10);
      expect(h.session.getSnapshot().viewport.y).toBeCloseTo(0, 10);

      // Works in read-only mode too (non-mutating viewport navigation).
      h.mode.set('read-only');
      expect(h.renderer.keyDown('-', 'Minus', { modifiers: ctrlModifiers })).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().viewport).toEqual({ x: 80, y: 60, zoom: 0.8 });
      expect(h.renderer.keyDown('-', 'NumpadSubtract', { modifiers: metaModifiers })).toEqual({
        defaultAction: 'prevent',
      });
      expect(h.session.getSnapshot().viewport.zoom).toBeCloseTo(0.64, 10);
      expect(h.renderer.keyDown('-', 'Minus', { modifiers: ctrlModifiers })).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().viewport.zoom).toBeCloseTo(0.512, 10);
      expect(h.renderer.keyDown('-', 'Minus', { modifiers: ctrlModifiers })).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().viewport.zoom).toBe(0.5);

      // Mod+1 fits all committed nodes into 800x600 with fitPadding=40.
      // Bounds: x in [40, 640] (w=600), y in [80, 320] (h=240).
      // Available: 720x520 -> rawZoom = min(720/600=1.2, 520/240=2.1667) = 1.2.
      expect(h.renderer.keyDown('1', 'Digit1', { modifiers: ctrlModifiers })).toEqual({ defaultAction: 'prevent' });
      const fitted = h.session.getSnapshot().viewport;
      expect(fitted.zoom).toBeCloseTo(1.2, 10);
      expect(fitted.x).toBeCloseTo((800 - 600 * 1.2) / 2 - 40 * 1.2, 10);
      expect(fitted.y).toBeCloseTo((600 - 240 * 1.2) / 2 - 80 * 1.2, 10);

      // Repeat on reset/fit is rejected while still preventing browser default zoom.
      expect(h.renderer.keyDown('0', 'Digit0', { modifiers: ctrlModifiers, repeat: true })).toEqual({
        defaultAction: 'prevent',
      });
      expect(h.session.getSnapshot().viewport).toEqual(fitted);
    } finally {
      await h.dispose();
    }
  });

  test('respects SessionConfig viewport constraints, custom shortcut overrides, IME guard, and opt-out', async () => {
    const h = await createHarness(
      { zoomShortcuts: { enabled: true, zoomStep: 2 } },
      { zoomLimits: { minZoom: 0.75, maxZoom: 1.5 }, translateExtent: { minX: -50, minY: -50, maxX: 50, maxY: 50 } },
    );
    try {
      expect(h.renderer.keyDown('=', 'Equal', { modifiers: ctrlModifiers })).toEqual({ defaultAction: 'prevent' });
      expect(h.session.getSnapshot().viewport).toEqual({ x: -50, y: -50, zoom: 1.5 });

      // Composing zoom keys are ignored.
      expect(h.renderer.keyDown('0', 'Digit0', { modifiers: ctrlModifiers, isComposing: true })).toBeUndefined();
      expect(h.session.getSnapshot().viewport.zoom).toBe(1.5);

      // Custom shortcut registration via interactionShortcutService takes precedence over built-in Mod+0 and Tab.
      let customZeroRuns = 0;
      let customTabRuns = 0;
      const customZeroCmd = defineCommand<void, void>('test.custom-zero');
      const customTabCmd = defineCommand<void, void>('test.custom-tab');
      h.commands.register(customZeroCmd, () => {
        customZeroRuns += 1;
      });
      h.commands.register(customTabCmd, () => {
        customTabRuns += 1;
      });
      h.shortcuts.register({
        shortcut: defineInteractionShortcut({ code: 'Digit0', modifierAlternatives: [ctrlModifiers] }),
        command: customZeroCmd,
        allowInReadOnly: true,
      });
      h.shortcuts.register({
        shortcut: defineInteractionShortcut({ code: 'Tab', modifierAlternatives: [noModifiers] }),
        command: customTabCmd,
        allowInReadOnly: true,
      });
      seedGraph(h.kernel);

      expect(h.renderer.keyDown('0', 'Digit0', { modifiers: ctrlModifiers })).toEqual({ defaultAction: 'prevent' });
      expect(h.renderer.keyDown('Tab', 'Tab')).toEqual({ defaultAction: 'prevent' });
      await Promise.resolve();
      expect(customZeroRuns).toBe(1);
      expect(customTabRuns).toBe(1);
      expect(h.session.getSnapshot().viewport.zoom).toBe(1.5);
      expect(h.session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });
    } finally {
      await h.dispose();
    }

    // Opt-out via zoomShortcuts: { enabled: false }.
    const disabled = await createHarness({ zoomShortcuts: { enabled: false } });
    try {
      expect(disabled.renderer.keyDown('=', 'Equal', { modifiers: ctrlModifiers })).toBeUndefined();
      expect(disabled.renderer.keyDown('-', 'Minus', { modifiers: ctrlModifiers })).toBeUndefined();
      expect(disabled.renderer.keyDown('0', 'Digit0', { modifiers: ctrlModifiers })).toBeUndefined();
      expect(disabled.renderer.keyDown('1', 'Digit1', { modifiers: ctrlModifiers })).toBeUndefined();
      expect(disabled.session.getSnapshot().viewport).toEqual({ x: 0, y: 0, zoom: 1 });
    } finally {
      await disabled.dispose();
    }
  });
});

class KeyboardTestRenderer implements CanvasRenderer {
  #session: SessionSnapshot = {
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  };
  #revision = 0;
  readonly #listeners = new Set<{
    listener: RendererInputListener;
    decideDisposition?: RendererInputDispositionListener;
  }>();

  constructor(readonly targetSize: Readonly<{ width: number; height: number }>) {}

  updateDocument(update: RendererDocumentUpdate): void {
    this.#revision = update.type === 'reset' ? update.view.snapshot.revision : update.commit.after.snapshot.revision;
  }

  updateSession(snapshot: SessionSnapshot): void {
    this.#session = snapshot;
  }

  updateInteraction(): void {}

  getProjectionSnapshot(): RendererProjectionSnapshot {
    const { viewport } = this.#session;
    return {
      viewport,
      targetSize: this.targetSize,
      visibleWorldRect: {
        x: -viewport.x / viewport.zoom,
        y: -viewport.y / viewport.zoom,
        width: this.targetSize.width / viewport.zoom,
        height: this.targetSize.height / viewport.zoom,
      },
      documentRevision: this.#revision,
      interactive: false,
    };
  }

  subscribeProjection(): () => void {
    return () => {};
  }

  resolveOverlayGeometry() {
    return null;
  }

  subscribeInput(listener: RendererInputListener, decideDisposition?: RendererInputDispositionListener): () => void {
    const entry = { listener, decideDisposition };
    this.#listeners.add(entry);
    return () => {
      this.#listeners.delete(entry);
    };
  }

  hitTest(point: ScreenPoint): HitResult {
    const { viewport } = this.#session;
    return {
      type: 'canvas',
      worldPoint: {
        x: (point.x - viewport.x) / viewport.zoom,
        y: (point.y - viewport.y) / viewport.zoom,
      },
    };
  }

  capturePointer(): void {}
  releasePointer(): void {}
  focus(): void {}
  dispose(): Promise<void> {
    this.#listeners.clear();
    return Promise.resolve();
  }

  keyDown(
    key: string,
    code: string,
    options: Readonly<{ modifiers?: InputModifiers; repeat?: boolean; isComposing?: boolean }> = {},
  ): InputDisposition | undefined {
    const input: RendererInput = {
      type: 'key.down',
      key,
      code,
      repeat: options.repeat ?? false,
      isComposing: options.isComposing ?? false,
      modifiers: options.modifiers ?? noModifiers,
    };
    let disposition: InputDisposition | undefined;
    for (const entry of Array.from(this.#listeners)) {
      const immediate = entry.decideDisposition?.(input);
      if (immediate) disposition = immediate;
    }
    for (const entry of Array.from(this.#listeners)) {
      const returned = entry.listener(input);
      if (returned) disposition = returned;
    }
    return disposition;
  }
}
