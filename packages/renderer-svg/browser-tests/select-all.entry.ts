import { edgeId, nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, defineCommand, type CommandService } from '@nodebraid/plugin-command';
import { historyPlugin, historyService, type HistoryService } from '@nodebraid/plugin-history';
import {
  defineInteractionShortcut,
  interactionPlugin,
  interactionShortcutService,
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

interface SelectAllBrowserState {
  readonly host: ReturnType<typeof createPluginHost>;
  readonly target: SVGSVGElement;
  readonly outsideParagraph: HTMLParagraphElement;
  readonly kernel: KernelService;
  readonly session: SessionService;
  readonly history: HistoryService;
  readonly commands: CommandService;
  readonly shortcuts: InteractionShortcutService;
  readonly onWindowKeyDown: (event: KeyboardEvent) => void;
  lastKeyDown: Readonly<{
    code: string;
    ctrlKey: boolean;
    metaKey: boolean;
    defaultPrevented: boolean;
  }> | null;
  customShortcutRuns: number;
  customShortcutReg?: InteractionShortcutRegistration;
  customCommandReg?: { dispose(): Promise<void> };
}

let state: SelectAllBrowserState | undefined;

export async function setupSelectAllBrowserScenario(): Promise<Readonly<{ x: number; y: number }>> {
  await cleanupSelectAllBrowserScenario();

  const outsideParagraph = document.createElement('p');
  outsideParagraph.id = 'select-all-outside-text';
  outsideParagraph.textContent = 'External page text that must stay unselected';
  document.body.append(outsideParagraph);

  const target = document.createElementNS(svgNamespace, 'svg');
  target.id = 'select-all-target';
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);

  const host = createPluginHost();
  let kernel!: KernelService;
  let session!: SessionService;
  let history!: HistoryService;
  let commands!: CommandService;
  let shortcuts!: InteractionShortcutService;

  const probe = definePlugin({
    name: 'browser-test.select-all-probe',
    requires: {
      kernel: kernelService,
      session: sessionService,
      history: historyService,
      commands: commandService,
      shortcuts: interactionShortcutService,
    },
    setup(context) {
      kernel = context.services.kernel;
      session = context.services.session;
      history = context.services.history;
      commands = context.services.commands;
      shortcuts = context.services.shortcuts;
    },
  });

  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(historyPlugin),
    host.install(createRendererPlugin(createSvgRenderer), { target }),
    host.install(interactionPlugin),
    host.install(probe),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));

  const nodeA = nodeId('select-all-a');
  const nodeB = nodeId('select-all-b');
  const edgeAB = edgeId('select-all-edge');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeB,
      type: 'task',
      position: { x: 220, y: 80 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeA,
      type: 'task',
      position: { x: 60, y: 80 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.edges.add({
      id: edgeAB,
      type: 'flow',
      source: { nodeId: nodeA },
      target: { nodeId: nodeB },
      data: null,
    });
  });

  const currentState: SelectAllBrowserState = {
    host,
    target,
    outsideParagraph,
    kernel,
    session,
    history,
    commands,
    shortcuts,
    lastKeyDown: null,
    customShortcutRuns: 0,
    onWindowKeyDown(event) {
      currentState.lastKeyDown = {
        code: event.code,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        defaultPrevented: event.defaultPrevented,
      };
    },
  };
  window.addEventListener('keydown', currentState.onWindowKeyDown);
  state = currentState;

  resetSelectAllBrowserScenario();
  const rect = target.getBoundingClientRect();
  return { x: rect.left + 20, y: rect.top + 20 };
}

export function resetSelectAllBrowserScenario(selectEdge = true): void {
  if (!state) throw new Error('Expected active select-all browser scenario.');
  state.lastKeyDown = null;
  state.session.setSelection(
    selectEdge ? { nodeIds: [], edgeIds: [edgeId('select-all-edge')] } : { nodeIds: [], edgeIds: [] },
  );
  window.getSelection()?.removeAllRanges();
  state.target.focus();
}

export function registerCustomSelectAllShortcut(): void {
  if (!state) throw new Error('Expected active select-all browser scenario.');
  const currentState = state;
  const customCommand = defineCommand<void, void>('browser-test.custom-select-all');
  currentState.customCommandReg = currentState.commands.register(customCommand, () => {
    currentState.customShortcutRuns += 1;
  });
  currentState.customShortcutReg = currentState.shortcuts.register({
    shortcut: defineInteractionShortcut({
      code: 'KeyA',
      modifierAlternatives: [
        { alt: false, control: true, meta: false, shift: false },
        { alt: false, control: false, meta: true, shift: false },
      ],
    }),
    command: customCommand,
  });
}

export function readSelectAllBrowserScenario(): Readonly<{
  selection: ReturnType<SessionService['getSnapshot']>['selection'];
  revision: number;
  history: ReturnType<HistoryService['getSnapshot']>;
  domSelectedText: string;
  lastKeyDown: SelectAllBrowserState['lastKeyDown'];
  customShortcutRuns: number;
  targetFocused: boolean;
}> {
  if (!state) throw new Error('Expected active select-all browser scenario.');
  return {
    selection: state.session.getSnapshot().selection,
    revision: state.kernel.read().snapshot.revision,
    history: state.history.getSnapshot(),
    domSelectedText: window.getSelection()?.toString() ?? '',
    lastKeyDown: state.lastKeyDown,
    customShortcutRuns: state.customShortcutRuns,
    targetFocused: document.activeElement === state.target,
  };
}

export async function cleanupSelectAllBrowserScenario(): Promise<void> {
  if (!state) return;
  const current = state;
  state = undefined;
  window.removeEventListener('keydown', current.onWindowKeyDown);
  await current.customShortcutReg?.dispose();
  await current.customCommandReg?.dispose();
  await current.host.dispose();
  current.target.remove();
  current.outsideParagraph.remove();
  window.getSelection()?.removeAllRanges();
}
