import {
  commandService,
  createBasicCanvasPlugin,
  createCanvasKernel,
  type CanvasRenderer,
  RendererError,
  createLayoutPlugin,
  createPluginHost,
  createPortContributionPlugin,
  defineCommand,
  definePlugin,
  edgeId,
  historyService,
  interactionHoverService,
  kernelService,
  nodeId,
  redoCommand,
  rendererService,
  sessionService,
  undoCommand,
  type CommandService,
  type HistoryService,
  type InteractionHoverService,
  type KernelService,
  type LayoutCommandInput,
  type LayoutCommandResult,
  type RendererFactory,
  type RendererService,
  type SessionService,
} from '@nodebraid/core';
import { dagreLayoutEngine, type DagreLayoutConfig } from '@nodebraid/layout-dagre';
import { createSvgRenderer } from '@nodebraid/renderer-svg';

import { createCanvas2dRenderer } from '../src';

export type BackendKind = 'svg' | 'canvas2d';

const layoutCommand = defineCommand<LayoutCommandInput<DagreLayoutConfig>, LayoutCommandResult>(
  'nodebraid.cross-backend.layout.dagre',
);

interface RecordedSemanticInput {
  readonly type: 'double-click' | 'context-menu';
  readonly worldX: number;
  readonly worldY: number;
}

interface MountedScenario {
  readonly backend: BackendKind;
  readonly target: Element;
  readonly kernel: KernelService;
  readonly session: SessionService;
  readonly history: HistoryService;
  readonly commands: CommandService;
  readonly renderer: RendererService;
  readonly hover: InteractionHoverService;
  readonly semanticInputs: RecordedSemanticInput[];
  readonly dispose: () => Promise<void>;
}

let activeScenario: MountedScenario | undefined;

/**
 * Backend-neutral runtime composer: swaps ONLY the RendererFactory passed to
 * createBasicCanvasPlugin(factory) with zero changes to plugins or preset-basic.
 */
async function createBackendNeutralScenario<Config>(
  backend: BackendKind,
  target: Element,
  factory: RendererFactory<Config>,
  rendererConfig: Config,
): Promise<MountedScenario> {
  const host = createPluginHost();
  let nextEdgeSequence = 1;
  let kernel: KernelService | undefined;
  let session: SessionService | undefined;
  let history: HistoryService | undefined;
  let commands: CommandService | undefined;
  let renderer: RendererService | undefined;
  let hover: InteractionHoverService | undefined;

  const portsPlugin = createPortContributionPlugin({
    id: 'nodebraid.cross-backend.ports',
    definePorts(node) {
      if (node.id === nodeId('node-a')) {
        return [
          { id: 'out-right', role: 'source', side: 'right', offset: 0.5, label: 'R' },
          { id: 'out-bottom', role: 'source', side: 'bottom', offset: 0.5, label: 'B' },
        ];
      }
      if (node.id === nodeId('node-b')) {
        return [
          { id: 'in-left', role: 'target', side: 'left', offset: 0.5, label: 'L' },
          { id: 'in-top', role: 'target', side: 'top', offset: 0.5, label: 'T' },
        ];
      }
      if (node.id === nodeId('node-c')) {
        return [
          { id: 'in-top', role: 'target', side: 'top', offset: 0.5, label: 'T' },
          { id: 'in-left', role: 'target', side: 'left', offset: 0.5, label: 'L' },
        ];
      }
      return [];
    },
  });

  const basicCanvasPlugin = createBasicCanvasPlugin(factory, {
    interaction: {
      minZoom: 0.25,
      maxZoom: 4,
      wheelZoomSensitivity: Math.log(2) / 100,
      connection: {
        materializeEdge({ source, target: edgeTarget }) {
          return {
            id: edgeId(`edge-created-${nextEdgeSequence++}`),
            type: 'flow',
            source,
            target: edgeTarget,
            data: null,
          };
        },
      },
    },
  });

  const observerPlugin = definePlugin({
    name: 'nodebraid.cross-backend.observer',
    requires: {
      kernel: kernelService,
      session: sessionService,
      history: historyService,
      commands: commandService,
      renderer: rendererService,
      hover: interactionHoverService,
    },
    setup(context) {
      kernel = context.services.kernel;
      session = context.services.session;
      history = context.services.history;
      commands = context.services.commands;
      renderer = context.services.renderer;
      hover = context.services.hover;
    },
  });

  const portsInst = host.install(portsPlugin);
  const canvasInst = host.install(basicCanvasPlugin, rendererConfig);
  const layoutInst = host.install(createLayoutPlugin({ engine: dagreLayoutEngine, command: layoutCommand }));
  const observerInst = host.install(observerPlugin);

  await Promise.all([
    portsInst.whenActive(),
    canvasInst.whenActive(),
    layoutInst.whenActive(),
    observerInst.whenActive(),
  ]);

  if (!kernel || !session || !history || !commands || !renderer || !hover) {
    await host.dispose();
    throw new Error('Expected all runtime services.');
  }

  kernel.transact((tx) => {
    tx.nodes.add({
      id: nodeId('node-a'),
      type: 'step',
      position: { x: 80, y: 60 },
      size: { width: 120, height: 80 },
      data: { label: 'A' },
    });
    tx.nodes.add({
      id: nodeId('node-b'),
      type: 'step',
      position: { x: 360, y: 60 },
      size: { width: 120, height: 80 },
      data: { label: 'B' },
    });
    tx.nodes.add({
      id: nodeId('node-c'),
      type: 'step',
      position: { x: 80, y: 260 },
      size: { width: 120, height: 80 },
      data: { label: 'C' },
    });
    tx.edges.add({
      id: edgeId('edge-initial'),
      type: 'flow',
      source: { nodeId: nodeId('node-a'), portId: 'out-right' },
      target: { nodeId: nodeId('node-b'), portId: 'in-left' },
      data: null,
    });
  });

  const semanticInputs: RecordedSemanticInput[] = [];
  const stopInputListener = renderer.subscribeInput((input) => {
    if (input.type === 'double-click' || input.type === 'context-menu') {
      semanticInputs.push({
        type: input.type,
        worldX: Math.round(input.worldPoint.x),
        worldY: Math.round(input.worldPoint.y),
      });
    }
  });

  return {
    backend,
    target,
    kernel,
    session,
    history,
    commands,
    renderer,
    hover,
    semanticInputs,
    async dispose() {
      stopInputListener();
      await canvasInst.dispose();
      await host.dispose();
      target.remove();
    },
  };
}

function verifyLazyCommit(renderer: CanvasRenderer): void {
  try {
    const kernel = createCanvasKernel();
    const id = nodeId('probe');
    kernel.transact((tx) =>
      tx.nodes.add({ id, type: 'step', position: { x: 0, y: 0 }, size: { width: 40, height: 40 }, data: null }),
    );
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    const move = () =>
      kernel.transact((tx) => {
        const current = tx.query.getNode(id)!;
        tx.nodes.replace(id, { ...current, position: { x: current.position.x + 10, y: 0 } });
      })!;
    const frozen = new WeakSet<object>();
    const freeze = Object.freeze;
    Object.freeze = ((value: unknown) => {
      if (Array.isArray(value)) frozen.add(value);
      return freeze(value);
    }) as typeof Object.freeze;
    const commit = (() => {
      try {
        const next = move();
        renderer.updateDocument({ type: 'commit', commit: next });
        return next;
      } finally {
        Object.freeze = freeze;
      }
    })();
    if (frozen.has(commit.after.snapshot.nodes)) throw new Error('Incremental move eagerly froze the node array.');
    const next = move();
    try {
      renderer.updateDocument({ type: 'commit', commit: { ...next, changeSet: { ...next.changeSet, changes: [] } } });
    } catch (error) {
      if (!(error instanceof RendererError) || error.code !== 'INVALID_DOCUMENT_UPDATE') throw error;
      renderer.updateDocument({ type: 'commit', commit: next });
      return;
    }
    throw new Error('Renderer accepted a forged change set around original Kernel views.');
  } finally {
    renderer.dispose();
  }
}

async function mountBackend(backend: BackendKind): Promise<{ readonly backend: BackendKind }> {
  if (activeScenario) {
    await activeScenario.dispose();
    activeScenario = undefined;
  }

  const stage = document.getElementById('stage')!;
  stage.replaceChildren();

  if (backend === 'svg') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '800');
    svg.setAttribute('height', '520');
    svg.style.display = 'block';
    svg.style.width = '800px';
    svg.style.height = '520px';
    stage.append(svg);
    verifyLazyCommit(createSvgRenderer({ target: svg }));
    activeScenario = await createBackendNeutralScenario('svg', svg, createSvgRenderer, {
      target: svg,
      edgeHitTolerance: 6,
      connectionAnchorHitTolerance: 10,
      input: {
        wheel: { preventDefault: true },
        contextMenu: { preventDefault: true },
      },
      edges: {
        previewPath: 'straight',
        resolve: () => ({ path: 'straight' }),
      },
    });
  } else {
    const container = document.createElement('div');
    container.style.width = '800px';
    container.style.height = '520px';
    container.style.display = 'block';
    stage.append(container);
    verifyLazyCommit(createCanvas2dRenderer({ target: container }));
    activeScenario = await createBackendNeutralScenario('canvas2d', container, createCanvas2dRenderer, {
      target: container,
      edgeHitTolerance: 6,
      connectionAnchorHitTolerance: 10,
      frameBatching: true,
      inputPolicies: {
        wheel: { preventDefault: true },
        contextMenu: { preventDefault: true },
      },
      edges: {
        previewPath: 'straight',
        resolve: () => ({ path: 'straight' }),
      },
    });
  }

  return { backend };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function readScenarioState() {
  if (!activeScenario) throw new Error('No active cross-backend scenario.');
  const view = activeScenario.kernel.read();
  const sessionSnap = activeScenario.session.getSnapshot();
  const historySnap = activeScenario.history.getSnapshot();
  const hoverSnap = activeScenario.hover.getSnapshot();
  const projectionSnap = activeScenario.renderer.getProjectionSnapshot();
  const nodeAOverlay = activeScenario.renderer.resolveOverlayGeometry({ type: 'node', nodeId: nodeId('node-a') });
  const cursor = (activeScenario.target as HTMLElement | SVGSVGElement).style.cursor || '';
  return {
    nodes: view.snapshot.nodes.map((node) => ({
      id: node.id,
      x: round(node.position.x),
      y: round(node.position.y),
    })),
    edges: view.snapshot.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
    })),
    selection: {
      nodeIds: [...sessionSnap.selection.nodeIds],
      edgeIds: [...sessionSnap.selection.edgeIds],
    },
    viewport: {
      x: round(sessionSnap.viewport.x),
      y: round(sessionSnap.viewport.y),
      zoom: round(sessionSnap.viewport.zoom),
    },
    projectionTargetSize: projectionSnap.targetSize,
    nodeAOverlayScreen: nodeAOverlay
      ? {
          x: round(nodeAOverlay.screenPoint.x),
          y: round(nodeAOverlay.screenPoint.y),
          visible: nodeAOverlay.visible,
        }
      : null,
    hoverHit: hoverSnap.target
      ? {
          type: hoverSnap.target.type,
          ...('nodeId' in hoverSnap.target ? { nodeId: hoverSnap.target.nodeId } : {}),
          ...('portId' in hoverSnap.target ? { portId: hoverSnap.target.portId } : {}),
          ...('edgeId' in hoverSnap.target ? { edgeId: hoverSnap.target.edgeId } : {}),
          ...('role' in hoverSnap.target ? { role: hoverSnap.target.role } : {}),
          ...('endpoint' in hoverSnap.target ? { endpoint: hoverSnap.target.endpoint } : {}),
        }
      : null,
    cursor,
    canUndo: historySnap.canUndo,
    canRedo: historySnap.canRedo,
    semanticInputs: [...activeScenario.semanticInputs],
  };
}

async function runUndo(): Promise<void> {
  if (!activeScenario) throw new Error('No active cross-backend scenario.');
  await activeScenario.commands.execute(undoCommand, undefined);
}

async function runRedo(): Promise<void> {
  if (!activeScenario) throw new Error('No active cross-backend scenario.');
  await activeScenario.commands.execute(redoCommand, undefined);
}

async function runAutoLayout(): Promise<void> {
  if (!activeScenario) throw new Error('No active cross-backend scenario.');
  await activeScenario.commands.execute(layoutCommand, {
    mode: 'full',
    fixedNodeIds: [],
    config: { direction: 'TB' },
  });
}

async function disposeScenario(): Promise<void> {
  if (!activeScenario) return;
  await activeScenario.dispose();
  activeScenario = undefined;
}

declare global {
  var __crossBackendMount: (backend: BackendKind) => Promise<{ readonly backend: BackendKind }>;
  var __crossBackendState: () => ReturnType<typeof readScenarioState>;
  var __crossBackendUndo: () => Promise<void>;
  var __crossBackendRedo: () => Promise<void>;
  var __crossBackendAutoLayout: () => Promise<void>;
  var __crossBackendDispose: () => Promise<void>;
}

globalThis.__crossBackendMount = mountBackend;
globalThis.__crossBackendState = readScenarioState;
globalThis.__crossBackendUndo = runUndo;
globalThis.__crossBackendRedo = runRedo;
globalThis.__crossBackendAutoLayout = runAutoLayout;
globalThis.__crossBackendDispose = disposeScenario;
