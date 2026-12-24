import { exampleConnectionRule } from './connection-rule';
import {
  arrangePlugin,
  commandService,
  connectionFeedbackService,
  type ConnectionFeedbackService,
  createBasicCanvasPlugin,
  createClipboardPlugin,
  createClipboardShortcutPlugin,
  createDuplicateSelectionPlugin,
  createDuplicateSelectionShortcutPlugin,
  createLayoutPlugin,
  createPluginHost,
  createPortContributionPlugin,
  defineCommand,
  definePlugin,
  edgeId,
  gridSnapService,
  HistoryError,
  historyService,
  interactionModeService,
  kernelService,
  nodeId,
  nodePlacementService,
  portService,
  rendererService,
  type PortService,
  type RendererFactory,
  type RendererService,
  sessionService,
  type ClipboardErrorCode,
  type CommandService,
  type CanvasNode,
  type GridSnapService,
  type InteractionModeService,
  type NodePlacementService,
  type Point,
  type HistoryService,
  type KernelService,
  type KeyboardActivationTarget,
  type LayoutCommandInput,
  type LayoutCommandResult,
  type SessionService,
  type SvgEdgeConfig,
} from '@nodebraid/core';
import { dagreLayoutEngine, type DagreDirection, type DagreLayoutConfig } from '@nodebraid/layout-dagre';
import { createCanvas2dRenderer } from '@nodebraid/renderer-canvas2d';
import { createSvgRenderer } from '@nodebraid/renderer-svg';

import { arrowNudgePlugin } from './arrow-nudge-plugin';
import { renderExampleCanvas2dNode } from './canvas2d-node-renderer';
import { createNavigatorClipboardTransport, exampleCanvasFragmentTextCodec } from './clipboard-adapters';
import { openExampleDraft, type DraftFailure } from './document-adapters';
import { defineExampleNodePorts } from './example-compatibility';
import { createExampleNodeContent } from './node-content';
import { acceptExampleData } from './example-data-codec';
import { exampleZoomRange } from './viewport';

export type ExampleNodeType = 'step' | 'note';

export const exampleGridSnapStep = 16;

export type ExampleLayoutDirection = Extract<DagreDirection, 'LR' | 'TB'>;

export const defaultExampleLayoutDirection: ExampleLayoutDirection = 'LR';

export const exampleLayoutCommand = defineCommand<LayoutCommandInput<DagreLayoutConfig>, LayoutCommandResult>(
  'nodebraid.examples.layout.dagre',
);

export interface ClipboardFailureSnapshot {
  readonly code: ClipboardErrorCode;
  readonly causeName: string;
}

export interface ExampleRuntime {
  readonly renderer: RendererService;
  readonly feedback: ConnectionFeedbackService;
  readonly gridSnap: GridSnapService;
  readonly interactionMode: InteractionModeService;
  readonly commands: CommandService;
  readonly history: HistoryService;
  readonly kernel: KernelService;
  readonly ports: PortService;
  readonly session: SessionService;
  readonly placement: NodePlacementService;
  materializeNode(type: ExampleNodeType, position: Point, label: string): CanvasNode;
  getClipboardFailure(): ClipboardFailureSnapshot | undefined;
  subscribeClipboardFailure(listener: () => void): () => void;
  subscribeEntityActivation(listener: (target: KeyboardActivationTarget) => void): () => void;
  clearLocalDraft(): void;
  disposeClipboardShortcuts(): Promise<void>;
  disposeDuplicateShortcut(): Promise<void>;
  dispose(): Promise<void>;
}

export const exampleEdgeConfig: SvgEdgeConfig = Object.freeze<SvgEdgeConfig>({
  previewPath: 'bezier',
  resolve(edge) {
    const data = acceptExampleData(edge.data);
    return {
      path: edge.type === 'sequence' ? 'orthogonal' : 'bezier',
      ...(data === null ? {} : { label: data.label }),
    };
  },
});

export function createExampleRuntime(
  target: SVGSVGElement,
  onDraftFailure: (failure?: DraftFailure) => void,
): Promise<ExampleRuntime> {
  return createSharedExampleRuntime(
    createSvgRenderer,
    {
      target,
      connectionAnchorHitTolerance: 12,
      createNodeContent: createExampleNodeContent,
      edges: exampleEdgeConfig,
      accessibility: {
        describeNode(node) {
          const data = acceptExampleData(node.data);
          return data && data.label.trim().length > 0 ? data.label : `Node ${node.id}`;
        },
        describeEdge(edge) {
          const data = acceptExampleData(edge.data);
          return data && data.label.trim().length > 0 ? data.label : `Edge ${edge.id}`;
        },
        announceStatus: true,
      },
    },
    onDraftFailure,
  );
}

export function createCanvas2dExampleRuntime(
  target: HTMLElement,
  onDraftFailure: (failure?: DraftFailure) => void,
): Promise<ExampleRuntime> {
  return createSharedExampleRuntime(
    createCanvas2dRenderer,
    {
      target,
      connectionAnchorHitTolerance: 12,
      frameBatching: true,
      renderNode: renderExampleCanvas2dNode,
      edges: exampleEdgeConfig,
    },
    onDraftFailure,
  );
}

async function createSharedExampleRuntime<Config>(
  rendererFactory: RendererFactory<Config>,
  rendererConfig: Config,
  onDraftFailure: (failure?: DraftFailure) => void,
): Promise<ExampleRuntime> {
  let clipboardFailure: ClipboardFailureSnapshot | undefined;
  const clipboardFailureListeners = new Set<() => void>();
  const entityActivationListeners = new Set<(target: KeyboardActivationTarget) => void>();
  const host = createPluginHost({
    diagnostics: {
      faultReporter(fault) {
        if (isEmptyHistoryFault(fault.error)) return;
        const clipboardError = findClipboardError(fault.error);
        if (!clipboardError) {
          queueMicrotask(() => {
            throw fault.error;
          });
          return;
        }
        clipboardFailure = Object.freeze({
          code: clipboardError.code,
          causeName: describeCauseName(clipboardError.cause),
        });
        const listeners = Array.from(clipboardFailureListeners);
        for (const listener of listeners) listener();
      },
    },
  });
  let nextEdgeSequence = 1;
  let nextNodeSequence = 1;
  let nextDuplicateNodeSequence = 1;
  let nextDuplicateEdgeSequence = 1;
  let nextClipboardNodeSequence = 1;
  let nextClipboardEdgeSequence = 1;
  let renderer: RendererService | undefined;
  let feedback: ConnectionFeedbackService | undefined;
  let gridSnap: GridSnapService | undefined;
  let interactionMode: InteractionModeService | undefined;
  let commands: CommandService | undefined;
  let history: HistoryService | undefined;
  let kernel: KernelService | undefined;
  let ports: PortService | undefined;
  let session: SessionService | undefined;
  let placement: NodePlacementService | undefined;
  const basicCanvasPlugin = createBasicCanvasPlugin(rendererFactory, {
    historyShortcuts: true,
    interaction: {
      ...exampleZoomRange,
      wheelZoomSensitivity: Math.log(2) / 100,
      connectionRule: exampleConnectionRule,
      connection: {
        materializeEdge({ source, target: edgeTarget }) {
          const id = freshEdgeId('example-edge', () => nextEdgeSequence++);
          return { id, type: 'flow', source, target: edgeTarget, data: { label: 'Continue', tags: [] } };
        },
      },
      keyboardNavigation: {
        enabled: true,
        onActivate(target) {
          for (const listener of Array.from(entityActivationListeners)) listener(target);
        },
      },
      zoomShortcuts: {
        enabled: true,
      },
    },
  });
  const duplicateSelectionPlugin = createDuplicateSelectionPlugin({
    materializeIds({ nodeIds, edgeIds }) {
      return {
        nodes: nodeIds.map((sourceId) => {
          const duplicateId = freshNodeId('example-duplicate-node', () => nextDuplicateNodeSequence++);
          return { sourceId, duplicateId };
        }),
        edges: edgeIds.map((sourceId) => {
          const duplicateId = freshEdgeId('example-duplicate-edge', () => nextDuplicateEdgeSequence++);
          return { sourceId, duplicateId };
        }),
      };
    },
  });
  const stepPortsPlugin = createPortContributionPlugin({
    id: 'nodebraid.examples.step-ports',
    definePorts: defineExampleNodePorts,
  });
  const duplicateSelectionShortcutPlugin = createDuplicateSelectionShortcutPlugin();
  const clipboardPlugin = createClipboardPlugin({
    transport: createNavigatorClipboardTransport(),
    codec: exampleCanvasFragmentTextCodec,
    materializeIds({ nodeIds, edgeIds }) {
      return {
        nodes: nodeIds.map((sourceId) => {
          const materializedId = freshNodeId('example-clipboard-node', () => nextClipboardNodeSequence++);
          return { sourceId, materializedId };
        }),
        edges: edgeIds.map((sourceId) => {
          const materializedId = freshEdgeId('example-clipboard-edge', () => nextClipboardEdgeSequence++);
          return { sourceId, materializedId };
        }),
      };
    },
  });
  const clipboardShortcutPlugin = createClipboardShortcutPlugin();
  const applicationPlugin = definePlugin({
    name: 'nodebraid.examples.basic-svg',
    requires: {
      commands: commandService,
      history: historyService,
      kernel: kernelService,
      ports: portService,
      renderer: rendererService,
      session: sessionService,
      placement: nodePlacementService,
      feedback: connectionFeedbackService,
      gridSnap: gridSnapService,
      interactionMode: interactionModeService,
    },
    setup(context) {
      commands = context.services.commands;
      history = context.services.history;
      kernel = context.services.kernel;
      ports = context.services.ports;
      session = context.services.session;
      placement = context.services.placement;
      feedback = context.services.feedback;
      gridSnap = context.services.gridSnap;
      interactionMode = context.services.interactionMode;
      renderer = context.services.renderer;
    },
  });
  const stepPorts = host.install(stepPortsPlugin);
  const composition = host.install(basicCanvasPlugin, rendererConfig);
  const layout = host.install(createLayoutPlugin({ engine: dagreLayoutEngine, command: exampleLayoutCommand }));
  const duplicateSelection = host.install(duplicateSelectionPlugin);
  const duplicateSelectionShortcut = host.install(duplicateSelectionShortcutPlugin);
  const clipboard = host.install(clipboardPlugin);
  const clipboardShortcuts = host.install(clipboardShortcutPlugin);
  const arrange = host.install(arrangePlugin);
  const arrowNudge = host.install(arrowNudgePlugin);
  const application = host.install(applicationPlugin);

  try {
    await Promise.all([
      composition.whenActive(),
      layout.whenActive(),
      stepPorts.whenActive(),
      duplicateSelection.whenActive(),
      duplicateSelectionShortcut.whenActive(),
      clipboard.whenActive(),
      clipboardShortcuts.whenActive(),
      arrange.whenActive(),
      arrowNudge.whenActive(),
      application.whenActive(),
    ]);
    if (
      !commands ||
      !history ||
      !kernel ||
      !ports ||
      !session ||
      !placement ||
      !feedback ||
      !gridSnap ||
      !interactionMode ||
      !renderer
    ) {
      throw new Error('Expected all Basic SVG Example Runtime Services.');
    }

    const first = nodeId('example-discover');
    const second = nodeId('example-compose');
    const third = nodeId('example-ship');
    const initialEdge = edgeId('example-initial-edge');
    const commit = kernel.transact((transaction) => {
      transaction.nodes.add({
        id: first,
        type: 'step',
        position: { x: 80, y: 100 },
        size: { width: 160, height: 88 },
        data: null,
      });
      transaction.nodes.add({
        id: second,
        type: 'step',
        position: { x: 360, y: 260 },
        size: { width: 160, height: 88 },
        data: null,
      });
      transaction.nodes.add({
        id: third,
        type: 'step',
        position: { x: 660, y: 120 },
        size: { width: 160, height: 88 },
        data: null,
      });
      transaction.edges.add({
        id: initialEdge,
        type: 'sequence',
        source: { nodeId: first, portId: 'output' },
        target: { nodeId: second, portId: 'input' },
        data: { label: 'Discover → compose', tags: [] },
      });
    });
    if (!commit) throw new Error('Expected the Basic SVG Example initial graph Commit.');
    const draft = await openExampleDraft({ commands, kernel }, onDraftFailure);

    return Object.freeze({
      commands,
      history,
      kernel,
      ports,
      session,
      placement,
      feedback,
      gridSnap,
      interactionMode,
      renderer,
      materializeNode(type: ExampleNodeType, position: Point, label: string): CanvasNode {
        return {
          id: freshNodeId('example-node', () => nextNodeSequence++),
          type,
          position,
          size: { width: 160, height: 88 },
          data: Object.freeze({ label, tags: Object.freeze([]) }),
        };
      },
      getClipboardFailure: () => clipboardFailure,
      subscribeClipboardFailure(listener: () => void) {
        clipboardFailureListeners.add(listener);
        return () => clipboardFailureListeners.delete(listener);
      },
      subscribeEntityActivation(listener: (target: KeyboardActivationTarget) => void) {
        entityActivationListeners.add(listener);
        return () => entityActivationListeners.delete(listener);
      },
      clearLocalDraft: () => draft.clear(),
      disposeClipboardShortcuts: () => clipboardShortcuts.dispose(),
      disposeDuplicateShortcut: () => duplicateSelectionShortcut.dispose(),
      async dispose() {
        draft.dispose();
        const errors: unknown[] = [];
        try {
          // Tear down the canvas composition (including Renderer) before host.dispose() removes Port Contributions concurrently.
          await composition.dispose();
        } catch (error) {
          errors.push(error);
        }
        try {
          await host.dispose();
        } catch (error) {
          errors.push(error);
        } finally {
          clipboardFailureListeners.clear();
          entityActivationListeners.clear();
        }
        if (errors.length === 1) throw errors[0];
        if (errors.length > 1) throw new AggregateError(errors, 'Example Runtime cleanup failed.');
      },
    });
  } catch (error) {
    await host.dispose();
    throw error;
  }

  function freshNodeId(prefix: string, next: () => number) {
    if (!kernel) throw new Error('Example ID allocation requires an active Kernel Service.');
    const query = kernel.read().query;
    let id = nodeId(`${prefix}-${next()}`);
    while (query.getNode(id)) id = nodeId(`${prefix}-${next()}`);
    return id;
  }

  function freshEdgeId(prefix: string, next: () => number) {
    if (!kernel) throw new Error('Example ID allocation requires an active Kernel Service.');
    const query = kernel.read().query;
    let id = edgeId(`${prefix}-${next()}`);
    while (query.getEdge(id)) id = edgeId(`${prefix}-${next()}`);
    return id;
  }
}

function describeCauseName(cause: unknown): string {
  if (cause instanceof Error) return cause.name;
  return cause === undefined ? 'None' : typeof cause;
}

function isEmptyHistoryFault(error: unknown): boolean {
  return error instanceof HistoryError && (error.code === 'UNDO_EMPTY' || error.code === 'REDO_EMPTY');
}

function findClipboardError(
  error: unknown,
  seen = new Set<object>(),
): (Error & Readonly<{ domain: 'plugin.clipboard'; code: ClipboardErrorCode; cause?: unknown }>) | undefined {
  if (typeof error !== 'object' || error === null || seen.has(error)) return undefined;
  seen.add(error);
  if (error instanceof Error && Reflect.get(error, 'domain') === 'plugin.clipboard') {
    return error as Error &
      Readonly<{
        domain: 'plugin.clipboard';
        code: ClipboardErrorCode;
        cause?: unknown;
      }>;
  }
  if (error instanceof AggregateError) {
    for (const nested of error.errors) {
      const found = findClipboardError(nested, seen);
      if (found) return found;
    }
  }
  return error instanceof Error ? findClipboardError(error.cause, seen) : undefined;
}
