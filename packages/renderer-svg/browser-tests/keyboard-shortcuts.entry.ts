import { edgeId, nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, defineCommand, type CommandService } from '@nodebraid/plugin-command';
import { historyPlugin, historyService, type HistoryService } from '@nodebraid/plugin-history';
import {
  defineInteractionShortcut,
  interactionModeService,
  interactionPlugin,
  interactionShortcutService,
  type InteractionMode,
  type InteractionModeService,
  type InteractionShortcutRegistration,
  type InteractionShortcutService,
} from '@nodebraid/plugin-interaction';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createSvgRenderer } from '../src';

const svgNamespace = 'http://www.w3.org/2000/svg';

interface KeyboardShortcutsBrowserState {
  readonly host: ReturnType<typeof createPluginHost>;
  readonly target: SVGSVGElement;
  readonly nativeInput: HTMLInputElement;
  readonly spacer: HTMLDivElement;
  readonly kernel: KernelService;
  readonly session: SessionService;
  readonly history: HistoryService;
  readonly commands: CommandService;
  readonly mode: InteractionModeService;
  readonly shortcuts: InteractionShortcutService;
  readonly onWindowKeyDown: (event: KeyboardEvent) => void;
  lastKeyDown: Readonly<{
    key: string;
    code: string;
    repeat: boolean;
    defaultPrevented: boolean;
  }> | null;
  repeatRuns: number;
  nonRepeatRuns: number;
  customBackspaceRuns: number;
  customBackspaceReg?: InteractionShortcutRegistration;
  customBackspaceCmdReg?: { dispose(): Promise<void> };
  repeatShortcutReg?: InteractionShortcutRegistration;
  repeatCmdReg?: { dispose(): Promise<void> };
  nonRepeatShortcutReg?: InteractionShortcutRegistration;
  nonRepeatCmdReg?: { dispose(): Promise<void> };
}

let state: KeyboardShortcutsBrowserState | undefined;

export async function setupKeyboardShortcutsBrowserScenario(): Promise<
  Readonly<{ canvasX: number; canvasY: number; scrollable: boolean }>
> {
  await cleanupKeyboardShortcutsBrowserScenario();

  const nativeInput = document.createElement('input');
  nativeInput.id = 'kb-native-input';
  nativeInput.type = 'text';
  nativeInput.value = 'abc';
  document.body.append(nativeInput);

  const target = document.createElementNS(svgNamespace, 'svg');
  target.id = 'kb-shortcuts-target';
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);

  const spacer = document.createElement('div');
  spacer.id = 'kb-scroll-spacer';
  spacer.style.height = '2400px';
  spacer.style.width = '100px';
  document.body.append(spacer);
  window.scrollTo(0, 0);

  const host = createPluginHost();
  let kernel!: KernelService;
  let session!: SessionService;
  let history!: HistoryService;
  let commands!: CommandService;
  let mode!: InteractionModeService;
  let shortcuts!: InteractionShortcutService;

  const probe = definePlugin({
    name: 'browser-test.kb-shortcuts-probe',
    requires: {
      kernel: kernelService,
      session: sessionService,
      history: historyService,
      commands: commandService,
      mode: interactionModeService,
      shortcuts: interactionShortcutService,
    },
    setup(context) {
      kernel = context.services.kernel;
      session = context.services.session;
      history = context.services.history;
      commands = context.services.commands;
      mode = context.services.mode;
      shortcuts = context.services.shortcuts;
    },
  });

  await Promise.all(
    [
      host.install(kernelPlugin),
      host.install(portPlugin),
      host.install(commandPlugin),
      host.install(sessionPlugin),
      host.install(historyPlugin),
      host.install(createRendererPlugin(createSvgRenderer), { target }),
      host.install(interactionPlugin),
      host.install(probe),
    ].map((installation) => installation.whenActive()),
  );

  const nodeA = nodeId('kb-a');
  const nodeB = nodeId('kb-b');
  const nodeC = nodeId('kb-c');
  const edgeAB = edgeId('kb-edge-ab');
  kernel.transact((tx) => {
    tx.nodes.add({ id: nodeA, type: 'task', position: { x: 40, y: 40 }, size: { width: 80, height: 40 }, data: null });
    tx.nodes.add({ id: nodeB, type: 'task', position: { x: 180, y: 40 }, size: { width: 80, height: 40 }, data: null });
    tx.nodes.add({
      id: nodeC,
      type: 'task',
      position: { x: 180, y: 140 },
      size: { width: 80, height: 40 },
      data: null,
    });
    tx.edges.add({ id: edgeAB, type: 'flow', source: { nodeId: nodeA }, target: { nodeId: nodeB }, data: null });
  });

  const currentState: KeyboardShortcutsBrowserState = {
    host,
    target,
    nativeInput,
    spacer,
    kernel,
    session,
    history,
    commands,
    mode,
    shortcuts,
    lastKeyDown: null,
    repeatRuns: 0,
    nonRepeatRuns: 0,
    customBackspaceRuns: 0,
    onWindowKeyDown(event) {
      currentState.lastKeyDown = {
        key: event.key,
        code: event.code,
        repeat: event.repeat,
        defaultPrevented: event.defaultPrevented,
      };
    },
  };

  const repeatCommand = defineCommand<void, void>('browser-test.kb.allow-repeat');
  currentState.repeatCmdReg = commands.register(repeatCommand, () => {
    currentState.repeatRuns += 1;
  });
  currentState.repeatShortcutReg = shortcuts.register({
    shortcut: defineInteractionShortcut({
      code: 'ArrowRight',
      modifierAlternatives: [{ alt: false, control: false, meta: false, shift: false }],
    }),
    command: repeatCommand,
    allowRepeat: true,
  });

  const nonRepeatCommand = defineCommand<void, void>('browser-test.kb.no-repeat');
  currentState.nonRepeatCmdReg = commands.register(nonRepeatCommand, () => {
    currentState.nonRepeatRuns += 1;
  });
  currentState.nonRepeatShortcutReg = shortcuts.register({
    shortcut: defineInteractionShortcut({
      code: 'KeyR',
      modifierAlternatives: [{ alt: false, control: false, meta: false, shift: false }],
    }),
    command: nonRepeatCommand,
  });

  window.addEventListener('keydown', currentState.onWindowKeyDown);
  state = currentState;

  target.focus({ preventScroll: true });
  window.scrollTo(0, 0);
  const rect = target.getBoundingClientRect();
  return {
    canvasX: rect.left + 20,
    canvasY: rect.top + 20,
    scrollable: document.documentElement.scrollHeight > window.innerHeight,
  };
}

export function selectKeyboardShortcutsNode(id: string): void {
  if (!state) throw new Error('Expected active keyboard shortcuts browser scenario.');
  state.session.setSelection({ nodeIds: [nodeId(id)], edgeIds: [] });
  state.target.focus();
}

export function setKeyboardShortcutsMode(next: InteractionMode): void {
  if (!state) throw new Error('Expected active keyboard shortcuts browser scenario.');
  state.mode.set(next);
}

export function focusKeyboardShortcutsNativeInput(): void {
  if (!state) throw new Error('Expected active keyboard shortcuts browser scenario.');
  state.nativeInput.focus();
  state.nativeInput.setSelectionRange(state.nativeInput.value.length, state.nativeInput.value.length);
}

export function focusKeyboardShortcutsCanvas(): void {
  if (!state) throw new Error('Expected active keyboard shortcuts browser scenario.');
  state.target.focus();
}

export function registerCustomBackspaceOverride(): void {
  if (!state) throw new Error('Expected active keyboard shortcuts browser scenario.');
  const currentState = state;
  const cmd = defineCommand<void, void>('browser-test.kb.custom-backspace');
  currentState.customBackspaceCmdReg = currentState.commands.register(cmd, () => {
    currentState.customBackspaceRuns += 1;
  });
  currentState.customBackspaceReg = currentState.shortcuts.register({
    shortcut: defineInteractionShortcut({
      code: 'Backspace',
      modifierAlternatives: [{ alt: false, control: false, meta: false, shift: false }],
    }),
    command: cmd,
  });
}

export function readKeyboardShortcutsBrowserScenario(): Readonly<{
  nodeIds: readonly string[];
  edgeIds: readonly string[];
  selection: ReturnType<SessionService['getSnapshot']>['selection'];
  viewport: ReturnType<SessionService['getSnapshot']>['viewport'];
  revision: number;
  scrollY: number;
  nativeInputValue: string;
  lastKeyDown: KeyboardShortcutsBrowserState['lastKeyDown'];
  repeatRuns: number;
  nonRepeatRuns: number;
  customBackspaceRuns: number;
}> {
  if (!state) throw new Error('Expected active keyboard shortcuts browser scenario.');
  const snapshot = state.kernel.read().snapshot;
  const sessionSnapshot = state.session.getSnapshot();
  return {
    nodeIds: snapshot.nodes.map((node) => node.id),
    edgeIds: snapshot.edges.map((edge) => edge.id),
    selection: sessionSnapshot.selection,
    viewport: sessionSnapshot.viewport,
    revision: snapshot.revision,
    scrollY: window.scrollY,
    nativeInputValue: state.nativeInput.value,
    lastKeyDown: state.lastKeyDown,
    repeatRuns: state.repeatRuns,
    nonRepeatRuns: state.nonRepeatRuns,
    customBackspaceRuns: state.customBackspaceRuns,
  };
}

export async function cleanupKeyboardShortcutsBrowserScenario(): Promise<void> {
  if (!state) return;
  const current = state;
  state = undefined;
  window.removeEventListener('keydown', current.onWindowKeyDown);
  await current.customBackspaceReg?.dispose();
  await current.customBackspaceCmdReg?.dispose();
  await current.repeatShortcutReg?.dispose();
  await current.repeatCmdReg?.dispose();
  await current.nonRepeatShortcutReg?.dispose();
  await current.nonRepeatCmdReg?.dispose();
  await current.host.dispose();
  current.target.remove();
  current.nativeInput.remove();
  current.spacer.remove();
  window.scrollTo(0, 0);
}
