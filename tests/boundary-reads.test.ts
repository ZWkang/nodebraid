import { expect, test } from 'bun:test';
import { formatViewportCssTransform } from '@nodebraid/adapter-react';
import { acceptCanvasFragment, captureCanvasFragment, materializeCanvasFragment } from '@nodebraid/canvas-fragment';
import { deserializeCanvasDocument, serializeCanvasDocument } from '@nodebraid/document';
import {
  distanceToEdgeRoute,
  formatEdgeRouteArrowSvgPath,
  formatEdgeRouteSvgPath,
  routeEdge,
} from '@nodebraid/edge-routing';
import { createWorldRect } from '@nodebraid/interaction-api';
import {
  canvasEdgesEqual,
  canvasNodesEqual,
  createCanvasKernel,
  edgeId,
  findDirectedCycles,
  getConnectedComponents,
  getEdgesBetween,
  getEdgesByPort,
  getNodeAncestors,
  getNodeDescendants,
  getNodeParent,
  getPredecessors,
  getRootNodes,
  getSuccessors,
  nodeId,
  topologicalSort,
} from '@nodebraid/kernel';
import { createLayoutInput, defineLayoutEngine, validateLayoutProposal } from '@nodebraid/layout-api';
import { dagreLayoutEngine } from '@nodebraid/layout-dagre';
import { createElkLayoutEngine, elkLayoutEngine } from '@nodebraid/layout-elk';
import {
  arrangeNodesCommand,
  arrangePlugin,
  createArrowNudgePlugin,
  planNodeArrangement,
} from '@nodebraid/plugin-arrange';
import { createClipboardPlugin, createClipboardShortcutPlugin } from '@nodebraid/plugin-clipboard';
import { commandPlugin, commandService, defineCommand, type CommandService } from '@nodebraid/plugin-command';
import { createDuplicateSelectionPlugin } from '@nodebraid/plugin-duplicate-selection';
import {
  computeGroupBounds,
  groupingPlugin,
  groupNodesCommand,
  reparentNodesCommand,
  ungroupNodeCommand,
} from '@nodebraid/plugin-grouping';
import { historyGroupService, historyPlugin, type HistoryGroupService } from '@nodebraid/plugin-history';
import {
  defineInteractionShortcut,
  alignmentSnapService,
  gridSnapService,
  interactionHoverService,
  interactionModeService,
  interactionPlugin,
  interactionShortcutService,
  interactionToolService,
  reconnectEdgeCommand,
  resizeNodeCommand,
  type AlignmentSnapService,
  type GridSnapService,
  type InteractionHoverService,
  type InteractionModeService,
  type InteractionShortcutService,
  type InteractionToolService,
} from '@nodebraid/plugin-interaction';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createLayoutPlugin, type LayoutCommandInput, type LayoutCommandResult } from '@nodebraid/plugin-layout';
import { nodeEditingPlugin, updateEdgeDataCommand } from '@nodebraid/plugin-node-editing';
import { portPlugin, portService, type PortService } from '@nodebraid/plugin-port';
import { createRendererPlugin, rendererService, type RendererService } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import {
  createValidationRulePlugin,
  validationPlugin,
  validationService,
  type NodeValidationContext,
  type ValidationService,
} from '@nodebraid/plugin-validation';
import { createBasicCanvasPlugin, createHistoryShortcutPlugin } from '@nodebraid/preset-basic';
import type {
  CanvasRenderer,
  HitResult,
  RendererInput,
  RendererInputDispositionListener,
  RendererInputListener,
} from '@nodebraid/renderer-api';
import { exportPngSnapshot, exportSvgSnapshot, SvgRendererError } from '@nodebraid/renderer-svg';
import { createPluginHost, definePlugin, type Plugin } from '@nodebraid/runtime-cordis';
import {
  centerViewportOnPoint,
  clampViewport,
  fitViewport,
  fitViewportToRect,
  getNodesBounds,
  getVisibleWorldRect,
  screenToWorld,
  worldToScreen,
  zoomViewportAtCenter,
  zoomViewportAtPoint,
} from '@nodebraid/session-api';
import { createSpatialIndex } from '@nodebraid/spatial-index';
import { trackReads } from './fixtures/read-tracker';

const a = nodeId('a');
const b = nodeId('b');
const ab = edgeId('ab');
const node = (id = a) => ({
  id,
  type: 'task',
  position: { x: 10, y: 20 },
  size: { width: 80, height: 40 },
  data: null,
});
const edge = () => ({ id: ab, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });

function view() {
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add(node(a));
    tx.nodes.add(node(b));
    tx.edges.add(edge());
  });
  return kernel.read();
}
const fragment = () => ({
  type: 'nodebraid.canvas-fragment' as const,
  nodes: [{ id: a, type: 'task', position: { x: 0, y: 0 }, data: null }],
  edges: [],
  selection: { nodeIds: [a], edgeIds: [] },
});
const engine = () => ({
  id: 'scan',
  capabilities: { incremental: false, fixedNodes: false, selfLoops: false },
  compute: () => ({ sourceRevision: 0, positions: [] }),
});

async function activate(plugin: Plugin) {
  const host = createPluginHost();
  const installations = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(plugin),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  await Promise.all(installations.map((installation) => installation.dispose()));
}

function scanRenderer(): CanvasRenderer & {
  readonly emit: (input: RendererInput) => void;
  setHit: (hit: HitResult | null) => void;
} {
  const projectionSnapshot = Object.freeze({
    viewport: Object.freeze({ x: 0, y: 0, zoom: 1 }),
    targetSize: Object.freeze({ width: 800, height: 600 }),
    visibleWorldRect: Object.freeze({ x: 0, y: 0, width: 800, height: 600 }),
    documentRevision: 0,
    interactive: false,
  });
  let currentListener: RendererInputListener | undefined;
  let currentDecideDisposition: RendererInputDispositionListener | undefined;
  let nextHit: HitResult | null = null;
  return {
    updateDocument() {},
    updateSession() {},
    updateInteraction() {},
    getProjectionSnapshot() {
      return projectionSnapshot;
    },
    subscribeProjection() {
      return () => undefined;
    },
    resolveOverlayGeometry(target) {
      const type = target.type;
      if (type === 'node') void target.nodeId;
      else if (type === 'edge-label') void target.edgeId;
      else if (type === 'port') {
        void target.nodeId;
        void target.portId;
      }
      return null;
    },
    subscribeInput(listener, decideDisposition) {
      currentListener = listener;
      currentDecideDisposition = decideDisposition;
      return () => {
        if (currentListener === listener) currentListener = undefined;
        if (currentDecideDisposition === decideDisposition) currentDecideDisposition = undefined;
      };
    },
    hitTest() {
      return nextHit;
    },
    capturePointer() {},
    releasePointer() {},
    focus() {},
    async dispose() {},
    emit(input) {
      currentDecideDisposition?.(input);
      currentListener?.(input);
    },
    setHit(hit) {
      nextHit = hit;
    },
  };
}

async function activateInteraction(
  config: Parameters<ReturnType<typeof createPluginHost>['install']>[1],
  use?: (services: {
    readonly gridSnap: GridSnapService;
    readonly alignmentSnap: AlignmentSnapService;
    readonly hover: InteractionHoverService;
    readonly mode: InteractionModeService;
    readonly shortcuts: InteractionShortcutService;
    readonly tools: InteractionToolService;
    readonly emit: (input: RendererInput) => void;
    readonly setHit: (hit: HitResult | null) => void;
  }) => void,
) {
  const host = createPluginHost({
    diagnostics: {
      sink: () => undefined,
      faultReporter: () => undefined,
    },
  });
  const renderer = scanRenderer();
  let gridSnap: GridSnapService | undefined;
  let alignmentSnap: AlignmentSnapService | undefined;
  let hover: InteractionHoverService | undefined;
  let mode: InteractionModeService | undefined;
  let shortcuts: InteractionShortcutService | undefined;
  let tools: InteractionToolService | undefined;
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => renderer)),
    host.install(interactionPlugin, config as never),
    host.install(
      definePlugin({
        requires: {
          gridSnap: gridSnapService,
          alignmentSnap: alignmentSnapService,
          hover: interactionHoverService,
          mode: interactionModeService,
          shortcuts: interactionShortcutService,
          tools: interactionToolService,
        },
        setup(context) {
          gridSnap = context.services.gridSnap;
          alignmentSnap = context.services.alignmentSnap;
          hover = context.services.hover;
          mode = context.services.mode;
          shortcuts = context.services.shortcuts;
          tools = context.services.tools;
        },
      }),
    ),
  ];
  try {
    await Promise.all(installations.map((installation) => installation.whenActive()));
    if (!gridSnap || !alignmentSnap || !hover || !mode || !shortcuts || !tools) {
      throw new Error('Expected gridSnap, alignmentSnap, hover, mode, shortcuts, and tools services.');
    }
    use?.({ gridSnap, alignmentSnap, hover, mode, shortcuts, tools, emit: renderer.emit, setHit: renderer.setHit });
  } finally {
    await host.dispose();
  }
}

async function activateGrouping(use: (kernel: KernelService, commands: CommandService) => Promise<void>) {
  const host = createPluginHost();
  let kernel!: KernelService;
  let commands!: CommandService;
  const installs = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    host.install(groupingPlugin),
    host.install(
      definePlugin({
        requires: { kernel: kernelService, commands: commandService },
        setup({ services }) {
          kernel = services.kernel;
          commands = services.commands;
        },
      }),
    ),
  ];
  try {
    await Promise.all(installs.map((installation) => installation.whenActive()));
    await use(kernel, commands);
  } finally {
    await host.dispose();
  }
}

// Each boundary receives tracked caller input; the tracker reports any own property path read twice.
const boundaries: [string, (track: <T extends object>(value: T, root: string) => T) => unknown][] = [
  ['createWorldRect', (t) => createWorldRect(t({ x: 1, y: 2 }, 'start'), t({ x: 5, y: 9 }, 'end'))],
  [
    'SpatialIndex insert/update/bulkLoad/queryRect',
    (t) => {
      const index = createSpatialIndex<string>();
      index.insert(t({ id: 'a', bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 } }, 'insertEntry'));
      index.update(t({ id: 'a', bounds: { minX: 5, minY: 5, maxX: 15, maxY: 15 } }, 'updateEntry'));
      index.bulkLoad(
        t(
          [
            { id: 'b', bounds: { minX: 20, minY: 20, maxX: 30, maxY: 30 } },
            { id: 'c', bounds: { minX: -10, minY: -10, maxX: 0, maxY: 0 } },
          ],
          'bulkBatch',
        ),
      );
      index.queryRect(t({ minX: -5, minY: -5, maxX: 25, maxY: 25 }, 'queryRect'));
      index.queryPoint(t({ x: 5, y: 5 }, 'queryPoint'), 2);
    },
  ],
  [
    'CanvasQuery.queryNodesInRect',
    (t) =>
      view().query.queryNodesInRect(
        t({ minX: 0, minY: 0, maxX: 100, maxY: 100 }, 'rect'),
        t({ includeUnsized: true }, 'options'),
      ),
  ],
  ['worldToScreen', (t) => worldToScreen(t({ x: 10, y: 20 }, 'point'), t({ x: 5, y: -5, zoom: 2 }, 'viewport'))],
  ['screenToWorld', (t) => screenToWorld(t({ x: 25, y: 35 }, 'point'), t({ x: 5, y: -5, zoom: 2 }, 'viewport'))],
  [
    'getVisibleWorldRect',
    (t) => getVisibleWorldRect(t({ x: 10, y: -20, zoom: 2 }, 'viewport'), t({ width: 400, height: 300 }, 'targetSize')),
  ],
  [
    'getNodesBounds',
    (t) =>
      getNodesBounds(
        t([{ position: { x: 10, y: 20 }, size: { width: 80, height: 40 } }, { position: { x: 120, y: 60 } }], 'nodes'),
      ),
  ],
  [
    'zoomViewportAtPoint',
    (t) =>
      zoomViewportAtPoint(
        t({ x: 10, y: 20, zoom: 1 }, 'viewport'),
        t({ x: 100, y: 50 }, 'anchor'),
        1.5,
        t({ minZoom: 0.25, maxZoom: 4 }, 'limits'),
      ),
  ],
  [
    'zoomViewportAtCenter',
    (t) =>
      zoomViewportAtCenter(
        t({ x: 10, y: 20, zoom: 1 }, 'viewport'),
        t({ width: 400, height: 300 }, 'targetSize'),
        1.5,
        t({ minZoom: 0.25, maxZoom: 4 }, 'limits'),
      ),
  ],
  [
    'centerViewportOnPoint',
    (t) =>
      centerViewportOnPoint(
        t({ x: 10, y: 20, zoom: 1.5 }, 'viewport'),
        t({ x: 50, y: 80 }, 'point'),
        t({ width: 400, height: 300 }, 'targetSize'),
      ),
  ],
  [
    'clampViewport',
    (t) =>
      clampViewport(
        t({ x: 200, y: -150, zoom: 3 }, 'viewport'),
        t(
          {
            zoomLimits: { minZoom: 0.5, maxZoom: 2 },
            translateExtent: { minX: -100, minY: -100, maxX: 100, maxY: 100 },
          },
          'constraints',
        ),
      ),
  ],
  [
    'fitViewportToRect',
    (t) =>
      fitViewportToRect(
        t({ x: 10, y: 20, width: 200, height: 100 }, 'rect'),
        t({ width: 400, height: 300 }, 'targetSize'),
        t({ minZoom: 0.25, maxZoom: 4, padding: 24 }, 'options'),
      ),
  ],
  [
    'fitViewport',
    (t) =>
      fitViewport(
        t([{ position: { x: 10, y: 20 }, size: { width: 80, height: 40 } }, { position: { x: 120, y: 60 } }], 'nodes'),
        t({ width: 400, height: 300 }, 'targetSize'),
        t({ minZoom: 0.25, maxZoom: 4, padding: 24 }, 'options'),
      ),
  ],
  ['Transaction nodes.add', (t) => createCanvasKernel().transact((tx) => tx.nodes.add(t(node(), 'node')))],
  [
    'Transaction edges.add',
    (t) =>
      createCanvasKernel().transact((tx) => {
        tx.nodes.add(node(a));
        tx.nodes.add(node(b));
        tx.edges.add(t(edge(), 'edge'));
      }),
  ],
  [
    'createLayoutInput',
    (t) =>
      createLayoutInput(
        view(),
        t(
          {
            mode: 'full',
            fixedNodeIds: [a],
            nodeIds: [a, b],
            ports: {
              [a]: [{ id: 'out', side: 'right', order: 0, offset: 0.5 }],
              [b]: [{ id: 'in', side: 'left', order: 0 }],
            },
          },
          'options',
        ),
      ),
  ],
  [
    'validateLayoutProposal',
    (t) => {
      const input = createLayoutInput(view(), { mode: 'full', fixedNodeIds: [] });
      return validateLayoutProposal(
        input,
        t(
          {
            sourceRevision: input.revision,
            positions: [
              { id: a, position: { x: 1, y: 2 } },
              { id: b, position: { x: 3, y: 4 } },
            ],
            sizes: [{ id: a, size: { width: 120, height: 60 } }],
            edgeWaypoints: [{ id: ab, waypoints: [{ x: 50, y: 30 }] }],
          },
          'proposal',
        ),
      );
    },
  ],
  [
    'defineLayoutEngine',
    async (t) => {
      const defined = defineLayoutEngine(
        t(
          {
            ...engine(),
            capabilities: {
              incremental: false,
              fixedNodes: false,
              selfLoops: false,
              nested: false,
              subset: true,
              ports: false,
              edgeRouting: false,
            },
            resolveCapabilities: () => ({ incremental: false, fixedNodes: false, selfLoops: false }),
          },
          'engine',
        ),
      );
      const input = createLayoutInput(createCanvasKernel().read(), { mode: 'full', fixedNodeIds: [] });
      await defined.compute(input, {}, { signal: new AbortController().signal });
      await defined.compute(input, {}, { signal: new AbortController().signal });
    },
  ],
  [
    'dagreLayoutEngine.compute',
    async (t) => {
      const input = createLayoutInput(view(), { mode: 'full', fixedNodeIds: [] });
      await dagreLayoutEngine.compute(
        input,
        t(
          {
            direction: 'LR',
            nodeSpacing: 20,
            edgeSpacing: 10,
            rankSpacing: 50,
            marginX: 0,
            marginY: 0,
            emitWaypoints: true,
          },
          'config',
        ),
        { signal: new AbortController().signal },
      );
    },
  ],
  [
    'elkLayoutEngine.compute',
    async (t) => {
      const input = createLayoutInput(view(), { mode: 'full', fixedNodeIds: [] });
      await elkLayoutEngine.compute(
        input,
        t(
          {
            algorithm: 'layered',
            direction: 'RIGHT',
            nodeSpacing: 20,
            layerSpacing: 50,
            padding: 0,
            randomSeed: 1,
            hierarchyHandling: 'INCLUDE_CHILDREN',
            portConstraints: 'FIXED_ORDER',
            edgeRouting: 'ORTHOGONAL',
            containerPadding: { top: 24, right: 24, bottom: 24, left: 24 },
            emitWaypoints: true,
          },
          'config',
        ),
        { signal: new AbortController().signal },
      );
    },
  ],
  [
    'createElkLayoutEngine',
    async (t) => {
      const customEngine = createElkLayoutEngine(
        t(
          {
            id: 'scan-elk',
            elkFactory: () => ({
              layout: async (graph) => ({
                ...graph,
                children: (graph.children ?? []).map((child) => ({ ...child, x: 0, y: 0 })),
              }),
            }),
          },
          'options',
        ),
      );
      const input = createLayoutInput(view(), { mode: 'full', fixedNodeIds: [] });
      await customEngine.compute(input, {}, { signal: new AbortController().signal });
    },
  ],
  ['acceptCanvasFragment', (t) => acceptCanvasFragment(t(fragment(), 'fragment'))],
  ['captureCanvasFragment', (t) => captureCanvasFragment(view(), t({ nodeIds: [a, b], edgeIds: [ab] }, 'selection'))],
  [
    'materializeCanvasFragment',
    (t) =>
      materializeCanvasFragment(
        acceptCanvasFragment(fragment()),
        t({ nodes: [{ sourceId: a, materializedId: nodeId('copy') }], edges: [] }, 'mapping'),
        t({ x: 3, y: 4 }, 'offset'),
      ),
  ],
  [
    'serializeCanvasDocument',
    (t) =>
      serializeCanvasDocument(
        view().snapshot,
        t(
          {
            format: 'scan/v1',
            encode: (value: unknown) => JSON.stringify(value),
            decode: (text: string) => JSON.parse(text),
          },
          'codec',
        ),
      ),
  ],
  [
    'deserializeCanvasDocument options and migrations',
    (t) => {
      const legacy = JSON.stringify({
        type: 'nodebraid/document',
        version: 0,
        dataFormat: 'scan/v1',
        nodes: [{ id: 'a', type: 'task', position: { x: 10, y: 20 }, data: 'null' }],
        edges: [],
      });
      return deserializeCanvasDocument(
        legacy,
        t(
          {
            format: 'scan/v1',
            encode: (value: unknown) => JSON.stringify(value),
            decode: (text: string) => JSON.parse(text),
          },
          'codec',
        ),
        t(
          {
            migrations: {
              0: (envelope: Readonly<Record<string, unknown>>) => t({ ...envelope, version: 1 }, 'migrated'),
            },
          },
          'options',
        ),
      );
    },
  ],
  [
    'kernel topology helpers',
    (t) => {
      const current = view();
      const tracked = () => t({ snapshot: current.snapshot, query: current.query }, 'view');
      getNodeParent(tracked(), a);
      getNodeAncestors(tracked(), a);
      getNodeDescendants(tracked(), a);
      getRootNodes(tracked());
      getPredecessors(tracked(), b);
      getSuccessors(tracked(), a);
      getEdgesByPort(tracked(), a, 'out');
      getEdgesBetween(tracked(), a, b);
      topologicalSort(tracked());
      findDirectedCycles(tracked());
      getConnectedComponents(tracked());
    },
  ],
  [
    'defineInteractionShortcut',
    (t) =>
      defineInteractionShortcut(
        t(
          { code: 'KeyD', modifierAlternatives: [{ alt: false, control: true, meta: false, shift: false }] },
          'shortcut',
        ),
      ),
  ],
  [
    'definePlugin',
    (t) =>
      definePlugin(
        t({ name: 'scan', captureConfig: (value: unknown) => value, setup: () => undefined } as never, 'plugin'),
      ),
  ],
  [
    'createLayoutPlugin',
    async (t) => {
      const command = defineCommand<LayoutCommandInput<Record<string, never>>, LayoutCommandResult>('scan.layout');
      const plugin = createLayoutPlugin(
        t(
          {
            engine: defineLayoutEngine<Record<string, never>>({
              ...engine(),
              capabilities: { incremental: false, fixedNodes: false, selfLoops: false, subset: true, ports: true },
            }),
            command,
            concurrency: 'cancel-previous',
            getNodePorts: () => [],
          },
          'config',
        ),
      );
      const host = createPluginHost();
      let commands!: CommandService;
      const kernelInstallation = host.install(kernelPlugin);
      const commandInstallation = host.install(commandPlugin);
      const layoutInstallation = host.install(plugin);
      const consumerInstallation = host.install(
        definePlugin({
          requires: { commands: commandService },
          setup({ services }) {
            commands = services.commands;
          },
        }),
      );
      try {
        await Promise.all(
          [kernelInstallation, commandInstallation, layoutInstallation, consumerInstallation].map((installation) =>
            installation.whenActive(),
          ),
        );
        await commands.execute(command, t({ mode: 'full', fixedNodeIds: [], portAware: true, config: {} }, 'input'));
        await kernelInstallation.dispose();
        const nextConsumerActivation = consumerInstallation.whenActive();
        const replacement = host.install(kernelPlugin);
        await Promise.all([replacement.whenActive(), layoutInstallation.whenActive(), nextConsumerActivation]);
        await commands.execute(command, { mode: 'full', fixedNodeIds: [], config: {} });
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'createLayoutPlugin (resolveCapabilities + getPortService + nodeIds)',
    async (t) => {
      const command = defineCommand<
        LayoutCommandInput<{ algorithm?: 'layered' | 'stress'; direction?: 'RIGHT' }>,
        LayoutCommandResult
      >('scan.layout.elk-ports');
      const plugin = createLayoutPlugin(
        t(
          {
            engine: elkLayoutEngine,
            command,
            concurrency: 'cancel-previous',
            getPortService: () => ({
              snapshot: () => ({
                nodes: [
                  {
                    nodeId: a,
                    ports: [t({ id: 'out', role: 'source' as const, order: 0, offset: 0.5 }, 'port-a')],
                  },
                  {
                    nodeId: b,
                    ports: [t({ id: 'in', side: 'left' as const, role: 'target' as const, order: 0 }, 'port-b')],
                  },
                ],
              }),
            }),
          },
          'options',
        ),
      );
      const host = createPluginHost();
      let kernel!: KernelService;
      let commands!: CommandService;
      const kernelInstallation = host.install(kernelPlugin);
      const commandInstallation = host.install(commandPlugin);
      const layoutInstallation = host.install(plugin);
      const consumerInstallation = host.install(
        definePlugin({
          requires: { kernel: kernelService, commands: commandService },
          setup({ services }) {
            kernel = services.kernel;
            commands = services.commands;
          },
        }),
      );
      try {
        await Promise.all(
          [kernelInstallation, commandInstallation, layoutInstallation, consumerInstallation].map((installation) =>
            installation.whenActive(),
          ),
        );
        kernel.transact((tx) => {
          tx.nodes.add(node(a));
          tx.nodes.add(node(b));
          tx.edges.add(edge());
        });
        await commands.execute(
          command,
          t(
            {
              mode: 'full' as const,
              fixedNodeIds: [],
              nodeIds: [a, b],
              portAware: true,
              config: {
                algorithm: 'layered' as const,
                direction: 'RIGHT' as const,
                containerPadding: { top: 16, right: 16, bottom: 16, left: 16 },
                emitWaypoints: true,
              },
            },
            'input',
          ),
        );
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'createDuplicateSelectionPlugin',
    (t) =>
      activate(
        createDuplicateSelectionPlugin(t({ materializeIds: () => ({ nodes: [], edges: [] }) }, 'options') as never),
      ),
  ],
  [
    'createClipboardPlugin',
    (t) =>
      activate(
        createClipboardPlugin(
          t(
            {
              transport: { readText: async () => '', writeText: async () => undefined },
              codec: { encode: (value: unknown) => value, decode: (value: unknown) => value },
              materializeIds: () => ({ nodes: [], edges: [] }),
            },
            'options',
          ) as never,
        ),
      ),
  ],
  [
    'reconnectEdgeCommand',
    async (t) => {
      const c = nodeId('c');
      const host = createPluginHost();
      let kernel!: KernelService;
      let commands!: CommandService;
      const installs = [
        host.install(kernelPlugin),
        host.install(portPlugin),
        host.install(commandPlugin),
        host.install(sessionPlugin),
        host.install(createRendererPlugin(() => scanRenderer())),
        host.install(interactionPlugin),
        host.install(
          definePlugin({
            requires: { kernel: kernelService, commands: commandService },
            setup({ services }) {
              kernel = services.kernel;
              commands = services.commands;
            },
          }),
        ),
      ];
      try {
        await Promise.all(installs.map((installation) => installation.whenActive()));
        kernel.transact((tx) => {
          tx.nodes.add(node(a));
          tx.nodes.add(node(b));
          tx.nodes.add(node(c));
          tx.edges.add(edge());
        });
        await commands.execute(
          reconnectEdgeCommand,
          t(
            {
              edgeId: ab,
              baseSource: { nodeId: a },
              baseTarget: { nodeId: b },
              source: { nodeId: a, role: 'source' as const },
              target: { nodeId: c, role: 'target' as const },
            },
            'reconnect',
          ),
        );
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'resizeNodeCommand',
    async (t) => {
      const host = createPluginHost();
      let kernel!: KernelService;
      let commands!: CommandService;
      const installs = [
        host.install(kernelPlugin),
        host.install(portPlugin),
        host.install(commandPlugin),
        host.install(sessionPlugin),
        host.install(createRendererPlugin(() => scanRenderer())),
        host.install(interactionPlugin, {}),
        host.install(
          definePlugin({
            requires: { kernel: kernelService, commands: commandService },
            setup({ services }) {
              kernel = services.kernel;
              commands = services.commands;
            },
          }),
        ),
      ];
      try {
        await Promise.all(installs.map((installation) => installation.whenActive()));
        kernel.transact((tx) => {
          tx.nodes.add(node(a));
        });
        await commands.execute(
          resizeNodeCommand,
          t(
            {
              nodeId: a,
              basePosition: { x: 10, y: 20 },
              baseSize: { width: 80, height: 40 },
              position: { x: 10, y: 20 },
              size: { width: 120, height: 60 },
            },
            'resize',
          ),
        );
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'updateEdgeDataCommand',
    async (t) => {
      const host = createPluginHost();
      let kernel!: KernelService;
      let commands!: CommandService;
      const installs = [
        host.install(kernelPlugin),
        host.install(commandPlugin),
        host.install(nodeEditingPlugin),
        host.install(
          definePlugin({
            requires: { kernel: kernelService, commands: commandService },
            setup({ services }) {
              kernel = services.kernel;
              commands = services.commands;
            },
          }),
        ),
      ];
      try {
        await Promise.all(installs.map((installation) => installation.whenActive()));
        kernel.transact((tx) => {
          tx.nodes.add(node(a));
          tx.nodes.add(node(b));
          tx.edges.add(edge());
        });
        const expectedEdge = kernel.read().query.getEdge(ab)!;
        await commands.execute(updateEdgeDataCommand, t({ expectedEdge, data: { label: 'updated' } }, 'edgeData'));
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'gridSnapService.set',
    (t) =>
      activateInteraction(undefined, ({ gridSnap }) => {
        gridSnap.set(t({ enabled: true as const, step: 16 }, 'enabled'));
        gridSnap.set(t({ enabled: false as const }, 'disabled'));
      }),
  ],
  [
    'alignmentSnapService.set',
    (t) =>
      activateInteraction(undefined, ({ alignmentSnap }) => {
        alignmentSnap.set(t({ enabled: true as const, threshold: 8 }, 'enabled'));
        alignmentSnap.set(t({ enabled: false as const }, 'disabled'));
      }),
  ],
  [
    'interactionHoverService idle pointer.move',
    (t) =>
      activateInteraction(undefined, ({ hover, emit, setHit }) => {
        const hits: readonly HitResult[] = [
          { type: 'canvas', worldPoint: { x: 1, y: 2 } },
          { type: 'node', nodeId: a, worldPoint: { x: 10, y: 20 } },
          { type: 'edge', edgeId: ab, worldPoint: { x: 15, y: 25 } },
          { type: 'edge-endpoint', edgeId: ab, endpoint: 'target', worldPoint: { x: 20, y: 30 } },
          { type: 'resize-handle', nodeId: a, handle: 'se', worldPoint: { x: 22, y: 32 } },
          { type: 'port', nodeId: a, portId: 'out', role: 'source', worldPoint: { x: 25, y: 35 } },
          { type: 'connection-anchor', nodeId: b, role: 'target', worldPoint: { x: 30, y: 40 } },
        ];
        hits.forEach((hit, index) => {
          setHit(t(hit, `hit.${hit.type}`));
          emit({
            type: 'pointer.move',
            pointerId: 1,
            pointerType: 'mouse',
            screenPoint: t({ x: index + 1, y: index + 2 }, `screenPoint.${index}`),
            worldPoint: { x: index + 1, y: index + 2 },
            button: null,
            pressedButtons: [],
            modifiers: { alt: false, control: false, meta: false, shift: false },
          });
        });
        hover.getSnapshot();
        emit({ type: 'pointer.leave', pointerId: 1, pointerType: 'mouse' });
      }),
  ],
  [
    'interactionToolService.register',
    (t) =>
      activateInteraction(undefined, ({ tools, emit }) => {
        const registration = tools.register(
          t(
            {
              id: 'scan-tool',
              onActivate(context) {
                context.setProjection(
                  t(
                    {
                      type: 'transient-overlay' as const,
                      paths: [
                        {
                          kind: 'lasso',
                          closed: true,
                          points: [{ x: 10, y: 20 }],
                        },
                      ],
                    },
                    'projection.transientOverlay',
                  ),
                );
                context.setProjection(
                  t(
                    {
                      type: 'box-selection' as const,
                      rect: { x: 1, y: 2, width: 30, height: 40 },
                    },
                    'projection.boxSelection',
                  ),
                );
                context.setProjection(
                  t(
                    {
                      type: 'viewport-pan' as const,
                      baseViewport: { x: 0, y: 0, zoom: 1 },
                      viewport: { x: 10, y: 15, zoom: 1 },
                    },
                    'projection.viewportPan',
                  ),
                );
                context.setProjection(
                  t(
                    {
                      type: 'node-drag' as const,
                      nodes: [
                        {
                          nodeId: a,
                          basePosition: { x: 10, y: 20 },
                          position: { x: 30, y: 40 },
                        },
                      ],
                      guides: [{ orientation: 'vertical' as const, position: 30, start: 20, end: 80 }],
                    },
                    'projection.nodeDrag',
                  ),
                );
                context.setProjection(
                  t(
                    {
                      type: 'node-resize' as const,
                      nodeId: a,
                      basePosition: { x: 10, y: 20 },
                      baseSize: { width: 80, height: 40 },
                      position: { x: 10, y: 20 },
                      size: { width: 120, height: 60 },
                    },
                    'projection.nodeResize',
                  ),
                );
                context.setProjection(
                  t(
                    {
                      type: 'connection-preview' as const,
                      source: { nodeId: a, role: 'source' as const },
                      pointerWorldPoint: { x: 50, y: 60 },
                      target: {
                        type: 'invalid' as const,
                        anchor: { nodeId: b, role: 'target' as const },
                        reason: { origin: 'rule' as const, code: 'NOPE', message: 'blocked' },
                      },
                    },
                    'projection.connectionPreview',
                  ),
                );
                context.setProjection(
                  t(
                    {
                      type: 'edge-reconnection' as const,
                      edgeId: ab,
                      endpoint: 'target' as const,
                      fixedAnchor: { nodeId: a, role: 'source' as const },
                      pointerWorldPoint: { x: 70, y: 80 },
                      target: {
                        type: 'valid' as const,
                        anchor: { nodeId: b, role: 'target' as const },
                      },
                    },
                    'projection.edgeReconnection',
                  ),
                );
                context.diagnostics.emit(
                  t(
                    {
                      name: 'test.tool.scan',
                      level: 'info' as const,
                      attributes: { step: 1 },
                    },
                    'diagnostic',
                  ),
                );
                context.diagnostics.reportFault(
                  new Error('scan fault'),
                  t(
                    {
                      name: 'test.tool.scan-fault',
                      attributes: { step: 2 },
                    },
                    'fault',
                  ),
                );
                context.setProjection(null);
              },
              onDeactivate() {},
              onInput() {
                return t({ defaultAction: 'prevent' as const }, 'onInputDisposition');
              },
              decideDisposition() {
                return t({ defaultAction: 'prevent' as const }, 'decideDisposition');
              },
              onCancel() {},
            },
            'tool',
          ),
        );
        tools.setActiveTool('scan-tool');
        emit({
          type: 'wheel',
          screenPoint: { x: 10, y: 10 },
          worldPoint: { x: 10, y: 10 },
          deltaX: 0,
          deltaY: 5,
          modifiers: { alt: false, control: false, meta: false, shift: false },
        });
        tools.setActiveTool('select');
        registration.dispose();
      }),
  ],
  [
    'interactionPlugin gridSnap config',
    (t) => activateInteraction(t({ gridSnap: { enabled: true as const, step: 16 } }, 'config')),
  ],
  [
    'interactionPlugin alignmentSnap config',
    (t) => activateInteraction(t({ alignmentSnap: { enabled: true as const, threshold: 8 } }, 'config')),
  ],
  [
    'interactionPlugin minNodeSize config',
    (t) => activateInteraction(t({ minNodeSize: { width: 40, height: 30 } }, 'config')),
  ],
  [
    'interactionPlugin mode config',
    (t) =>
      activateInteraction(t({ mode: 'read-only' as const }, 'config'), ({ mode }) => {
        mode.set('edit');
        mode.set('read-only');
      }),
  ],
  [
    'interactionPlugin autoPan and boxSelection config',
    (t) =>
      activateInteraction(
        t(
          {
            autoPan: { enabled: true, edgeMargin: 40, maxSpeed: 720 },
            boxSelection: { mode: 'directional' as const, includeEdges: true },
          },
          'config',
        ),
      ),
  ],
  [
    'interactionPlugin keyboardNavigation and zoomShortcuts config',
    (t) =>
      activateInteraction(
        t(
          {
            keyboardNavigation: { enabled: true, onActivate: () => undefined },
            zoomShortcuts: { enabled: true, zoomStep: 1.5, fitPadding: 32 },
          },
          'config',
        ),
      ),
  ],
  [
    'interactionShortcutService.register allowInReadOnly and allowRepeat',
    (t) =>
      activateInteraction(undefined, ({ shortcuts }) => {
        const reg = shortcuts.register(
          t(
            {
              shortcut: {
                code: 'KeyR',
                modifierAlternatives: [{ alt: false, control: false, meta: false, shift: false }],
              },
              command: defineCommand<void, void>('scan.readonly-safe'),
              allowInReadOnly: true,
              allowRepeat: true,
            },
            'binding',
          ),
        );
        void reg.dispose();
      }),
  ],
  [
    'createClipboardShortcutPlugin cutShortcut',
    (t) => {
      createClipboardShortcutPlugin(
        t(
          {
            copyShortcut: {
              code: 'KeyC',
              modifierAlternatives: [{ alt: false, control: true, meta: false, shift: false }],
            },
            pasteShortcut: {
              code: 'KeyV',
              modifierAlternatives: [{ alt: false, control: true, meta: false, shift: false }],
            },
            cutShortcut: {
              code: 'KeyX',
              modifierAlternatives: [{ alt: false, control: true, meta: false, shift: false }],
            },
          },
          'clipboardShortcuts',
        ),
      );
    },
  ],
  [
    'createHistoryShortcutPlugin options',
    (t) => {
      createHistoryShortcutPlugin(
        t(
          {
            undoShortcut: {
              code: 'KeyZ',
              modifierAlternatives: [{ alt: false, control: true, meta: false, shift: false }],
            },
            redoShortcut: {
              code: 'KeyZ',
              modifierAlternatives: [{ alt: false, control: true, meta: false, shift: true }],
            },
            secondaryRedoShortcut: {
              code: 'KeyY',
              modifierAlternatives: [{ alt: false, control: true, meta: false, shift: false }],
            },
          },
          'historyShortcuts',
        ),
      );
    },
  ],
  [
    'createBasicCanvasPlugin historyShortcuts config',
    async (t) => {
      const host = createPluginHost();
      try {
        const plugin = createBasicCanvasPlugin(
          () => scanRenderer(),
          t(
            {
              historyShortcuts: {
                undoShortcut: {
                  code: 'KeyZ',
                  modifierAlternatives: [{ alt: false, control: true, meta: false, shift: false }],
                },
                redoShortcut: {
                  code: 'KeyZ',
                  modifierAlternatives: [{ alt: false, control: true, meta: false, shift: true }],
                },
                secondaryRedoShortcut: null,
              },
            },
            'options',
          ),
        );
        await host.install(plugin).whenActive();
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'createBasicCanvasPlugin gridSnap config',
    async (t) => {
      const host = createPluginHost();
      try {
        const plugin = createBasicCanvasPlugin(
          () => scanRenderer(),
          t({ interaction: { gridSnap: { enabled: true as const, step: 16 } } }, 'options'),
        );
        await host.install(plugin).whenActive();
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'createBasicCanvasPlugin alignmentSnap config',
    async (t) => {
      const host = createPluginHost();
      try {
        const plugin = createBasicCanvasPlugin(
          () => scanRenderer(),
          t({ interaction: { alignmentSnap: { enabled: true as const, threshold: 8 } } }, 'options'),
        );
        await host.install(plugin).whenActive();
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'createBasicCanvasPlugin minNodeSize config',
    async (t) => {
      const host = createPluginHost();
      try {
        const plugin = createBasicCanvasPlugin(
          () => scanRenderer(),
          t({ interaction: { minNodeSize: { width: 40, height: 30 } } }, 'options'),
        );
        await host.install(plugin).whenActive();
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'createBasicCanvasPlugin mode config',
    async (t) => {
      const host = createPluginHost();
      try {
        const plugin = createBasicCanvasPlugin(
          () => scanRenderer(),
          t({ interaction: { mode: 'read-only' as const } }, 'options'),
        );
        await host.install(plugin).whenActive();
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'createBasicCanvasPlugin autoPan and boxSelection config',
    async (t) => {
      const host = createPluginHost();
      try {
        const plugin = createBasicCanvasPlugin(
          () => scanRenderer(),
          t(
            {
              interaction: {
                autoPan: { enabled: true, edgeMargin: 40, maxSpeed: 720 },
                boxSelection: { mode: 'directional' as const, includeEdges: true },
              },
            },
            'options',
          ),
        );
        await host.install(plugin).whenActive();
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'createBasicCanvasPlugin keyboardNavigation and zoomShortcuts config',
    async (t) => {
      const host = createPluginHost();
      try {
        const plugin = createBasicCanvasPlugin(
          () => scanRenderer(),
          t(
            {
              interaction: {
                keyboardNavigation: { enabled: true, onActivate: () => undefined },
                zoomShortcuts: { enabled: true, zoomStep: 1.5, fitPadding: 32 },
              },
            },
            'options',
          ),
        );
        await host.install(plugin).whenActive();
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'historyPlugin config',
    async (t) => {
      const host = createPluginHost();
      try {
        const installations = [
          host.install(kernelPlugin),
          host.install(commandPlugin),
          host.install(
            historyPlugin,
            t({ maxEntries: 10, shouldCoalesce: () => false, shouldRecord: () => true, now: () => 0 }, 'config'),
          ),
        ];
        await Promise.all(installations.map((installation) => installation.whenActive()));
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'PortService register, snapshot, and isConnectionTargetDefined with full PortDefinition',
    async (t) => {
      const host = createPluginHost();
      let ports!: PortService;
      const installations = [
        host.install(portPlugin),
        host.install(
          definePlugin({
            requires: { ports: portService },
            setup({ services }) {
              ports = services.ports;
            },
          }),
        ),
      ];
      try {
        await Promise.all(installations.map((installation) => installation.whenActive()));
        const registration = ports.register(
          t(
            {
              id: 'boundary-ports',
              definePorts: () => [
                t(
                  {
                    id: 'branch-1',
                    role: 'source' as const,
                    side: 'bottom' as const,
                    offset: 0.25,
                    order: 1,
                    label: 'Branch 1',
                  },
                  'portDefinition',
                ),
              ],
            },
            'portContribution',
          ),
        );
        const currentView = view();
        ports.snapshot(currentView.snapshot);
        ports.isConnectionTargetDefined(
          currentView.query.getNode(a)!,
          t({ nodeId: a, portId: 'branch-1', role: 'source' as const }, 'connectionTarget'),
        );
        registration.dispose();
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'createBasicCanvasPlugin history config',
    async (t) => {
      const host = createPluginHost();
      try {
        const plugin = createBasicCanvasPlugin(
          () => scanRenderer(),
          t(
            { history: { maxEntries: 10, shouldCoalesce: () => false, shouldRecord: () => true, now: () => 0 } },
            'options',
          ),
        );
        await host.install(plugin).whenActive();
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'routeEdge',
    (t) => {
      routeEdge(
        t(
          {
            strategy: 'orthogonal-avoid' as const,
            source: { x: 100, y: 100 },
            target: { x: 300, y: 150 },
            sourceNormal: { x: 1, y: 0 },
            targetNormal: { x: -1, y: 0 },
            sourceBounds: { x: 0, y: 70, width: 100, height: 60 },
            targetBounds: { x: 300, y: 120, width: 100, height: 60 },
            waypoints: [{ x: 200, y: 120 }],
            obstacles: [{ x: 180, y: 150, width: 40, height: 40 }],
            parallel: { index: 0, count: 2, spacing: 24 },
            isSelfLoop: false,
            stubLength: 24,
            obstaclePadding: 16,
            handleInset: 16,
            arrowLength: 10,
            arrowHalfWidth: 5,
          },
          'input',
        ),
      );
    },
  ],
  [
    'distanceToEdgeRoute and SVG path formatters',
    (t) => {
      distanceToEdgeRoute(
        t({ x: 50, y: 10 }, 'point'),
        t(
          {
            segments: [
              { kind: 'line' as const, start: { x: 0, y: 0 }, end: { x: 50, y: 0 } },
              {
                kind: 'cubic' as const,
                start: { x: 50, y: 0 },
                control1: { x: 70, y: 0 },
                control2: { x: 80, y: 20 },
                end: { x: 100, y: 20 },
              },
            ],
            arrow: { tip: { x: 100, y: 20 }, left: { x: 90, y: 15 }, right: { x: 90, y: 25 } },
          },
          'route',
        ),
      );
      formatEdgeRouteSvgPath(t([{ kind: 'line' as const, start: { x: 0, y: 0 }, end: { x: 100, y: 0 } }], 'segments'));
      formatEdgeRouteArrowSvgPath(
        t({ tip: { x: 100, y: 0 }, left: { x: 90, y: -5 }, right: { x: 90, y: 5 } }, 'arrow'),
      );
    },
  ],
  [
    'formatViewportCssTransform',
    (t) => {
      formatViewportCssTransform(t({ x: 10, y: -20, zoom: 1.5 }, 'viewport'));
    },
  ],
  [
    'RendererService.resolveOverlayGeometry',
    async (t) => {
      const host = createPluginHost();
      let renderer!: RendererService;
      const installs = [
        host.install(kernelPlugin),
        host.install(portPlugin),
        host.install(sessionPlugin),
        host.install(createRendererPlugin(() => scanRenderer())),
        host.install(
          definePlugin({
            requires: { renderer: rendererService },
            setup({ services }) {
              renderer = services.renderer;
            },
          }),
        ),
      ];
      try {
        await Promise.all(installs.map((installation) => installation.whenActive()));
        renderer.resolveOverlayGeometry(t({ type: 'node' as const, nodeId: a }, 'nodeTarget'));
        renderer.resolveOverlayGeometry(t({ type: 'edge-label' as const, edgeId: ab }, 'edgeLabelTarget'));
        renderer.resolveOverlayGeometry(t({ type: 'port' as const, nodeId: a, portId: 'out' }, 'portTarget'));
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'canvasNodesEqual',
    (t) => {
      expect(canvasNodesEqual(t(node(a), 'left'), t(node(a), 'right'))).toBe(true);
    },
  ],
  [
    'canvasEdgesEqual',
    (t) => {
      expect(canvasEdgesEqual(t(edge(), 'left'), t(edge(), 'right'))).toBe(true);
    },
  ],
  [
    'createValidationRulePlugin',
    async (t) => {
      const host = createPluginHost();
      try {
        const installs = [
          host.install(kernelPlugin),
          host.install(portPlugin),
          host.install(validationPlugin),
          host.install(
            createValidationRulePlugin(
              t(
                {
                  id: 'scan.rule',
                  scope: 'graph' as const,
                  validate: () =>
                    t(
                      [
                        t(
                          {
                            code: 'SCAN',
                            severity: 'warning' as const,
                            message: 'Scanned finding.',
                            target: { kind: 'graph' as const },
                          },
                          'finding',
                        ),
                      ],
                      'findings',
                    ),
                },
                'rule',
              ),
            ),
          ),
        ];
        await Promise.all(installs.map((installation) => installation.whenActive()));
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'validationService.register',
    async (t) => {
      const host = createPluginHost();
      let kernel!: KernelService;
      let validation!: ValidationService;
      const installs = [
        host.install(kernelPlugin),
        host.install(portPlugin),
        host.install(validationPlugin),
        host.install(
          definePlugin({
            requires: { kernel: kernelService, validation: validationService },
            setup({ services }) {
              kernel = services.kernel;
              validation = services.validation;
            },
          }),
        ),
      ];
      try {
        await Promise.all(installs.map((installation) => installation.whenActive()));
        kernel.transact((tx) => {
          tx.nodes.add(node(a));
          tx.nodes.add(node(b));
          tx.edges.add(edge());
        });
        const nodeReg = validation.register(
          t(
            {
              id: 'scan.node',
              scope: 'node' as const,
              validate: ({ node: currentNode }: NodeValidationContext) =>
                currentNode.id === a
                  ? t(
                      [
                        t(
                          {
                            code: 'NODE_SCAN',
                            severity: 'error' as const,
                            message: 'Node finding.',
                            target: { kind: 'node' as const, nodeId: a, portId: 'out' },
                          },
                          'nodeFinding',
                        ),
                      ],
                      'nodeFindings',
                    )
                  : [],
            },
            'nodeRule',
          ),
        );
        const edgeReg = validation.register(
          t(
            {
              id: 'scan.edge',
              scope: 'edge' as const,
              validate: () =>
                t(
                  [
                    t(
                      {
                        code: 'EDGE_SCAN',
                        severity: 'info' as const,
                        message: 'Edge finding.',
                        target: { kind: 'edge' as const, edgeId: ab },
                      },
                      'edgeFinding',
                    ),
                  ],
                  'edgeFindings',
                ),
            },
            'edgeRule',
          ),
        );
        nodeReg.dispose();
        edgeReg.dispose();
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'sessionPlugin config',
    async (t) => {
      const host = createPluginHost();
      try {
        const installations = [
          host.install(kernelPlugin),
          host.install(
            sessionPlugin,
            t(
              {
                initialViewport: { x: 10, y: 20, zoom: 1.5 },
                zoomLimits: { minZoom: 0.5, maxZoom: 2 },
                translateExtent: { minX: -100, minY: -100, maxX: 100, maxY: 100 },
              },
              'config',
            ),
          ),
        ];
        await Promise.all(installations.map((installation) => installation.whenActive()));
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'SessionService incremental selection mutators and transitionViewport',
    async (t) => {
      const host = createPluginHost();
      let kernel!: KernelService;
      let session!: SessionService;
      const installations = [
        host.install(kernelPlugin),
        host.install(sessionPlugin),
        host.install(
          definePlugin({
            requires: { kernel: kernelService, session: sessionService },
            setup(context) {
              kernel = context.services.kernel;
              session = context.services.session;
            },
          }),
        ),
      ];
      try {
        await Promise.all(installations.map((installation) => installation.whenActive()));
        kernel.transact((tx) => {
          tx.nodes.add(node(a));
          tx.nodes.add(node(b));
          tx.edges.add(edge());
        });
        session.addToSelection(t({ nodeIds: [a], edgeIds: [ab] }, 'addSelection'));
        session.toggleSelection(t({ nodeIds: [a, b], edgeIds: [ab] }, 'toggleSelection'));
        session.removeFromSelection(t({ nodeIds: [b], edgeIds: [] }, 'removeSelection'));

        let nowMs = 0;
        let scheduled: (() => void) | undefined;
        const transitionOptions = {
          durationMs: 100,
          easing: (progress: number) => progress,
          now: () => nowMs,
          scheduleFrame: (callback: () => void) => {
            scheduled = callback;
            return () => {
              scheduled = undefined;
            };
          },
        };
        Object.defineProperty(transitionOptions, 'signal', {
          value: new AbortController().signal,
          enumerable: true,
          writable: false,
          configurable: false,
        });
        const pending = session.transitionViewport(
          t({ x: 20, y: 40, zoom: 2 }, 'target'),
          t(transitionOptions, 'options'),
        );
        nowMs = 100;
        scheduled?.();
        await pending;

        let trackedScheduled: (() => void) | undefined;
        let trackedNowMs = 0;
        // Track own addEventListener/removeEventListener reads while keeping live aborted state on prototype.
        const signalProto = {
          get aborted() {
            return false;
          },
        };
        const trackedSignal = Object.assign(Object.create(signalProto) as object, {
          addEventListener() {},
          removeEventListener() {},
        }) as unknown as AbortSignal;
        const trackedPending = session.transitionViewport(
          t({ x: 30, y: 50, zoom: 1.5 }, 'trackedTarget'),
          t(
            {
              durationMs: 100,
              easing: (progress: number) => progress,
              signal: trackedSignal,
              now: () => trackedNowMs,
              scheduleFrame: (callback: () => void) => {
                trackedScheduled = callback;
                return () => {
                  trackedScheduled = undefined;
                };
              },
            },
            'trackedOptions',
          ),
        );
        trackedNowMs = 100;
        trackedScheduled?.();
        await trackedPending;
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'createBasicCanvasPlugin session config',
    async (t) => {
      const host = createPluginHost();
      try {
        const plugin = createBasicCanvasPlugin(
          () => scanRenderer(),
          t(
            {
              session: {
                initialViewport: { x: 10, y: 20, zoom: 1.5 },
                zoomLimits: { minZoom: 0.5, maxZoom: 2 },
                translateExtent: { minX: -100, minY: -100, maxX: 100, maxY: 100 },
              },
            },
            'options',
          ),
        );
        await host.install(plugin).whenActive();
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'computeGroupBounds',
    (t) =>
      computeGroupBounds(t([node(a), node(b)], 'nodes'), t({ top: 32, right: 16, bottom: 16, left: 16 }, 'padding')),
  ],
  [
    'groupNodesCommand',
    (t) =>
      activateGrouping(async (kernel, commands) => {
        kernel.transact((tx) => {
          tx.nodes.add(node(a));
          tx.nodes.add(node(b));
        });
        const snapshot = kernel.read().snapshot;
        await commands.execute(
          groupNodesCommand,
          t(
            {
              groupNode: {
                id: nodeId('group'),
                type: 'group',
                position: { x: 0, y: 0 },
                size: { width: 200, height: 120 },
                data: { label: 'g' },
              },
              nodeIds: [a, b],
              evidence: {
                revision: snapshot.revision,
                nodes: [...snapshot.nodes],
                edges: [...snapshot.edges],
              },
            },
            'group',
          ),
        );
      }),
  ],
  [
    'ungroupNodeCommand',
    (t) =>
      activateGrouping(async (kernel, commands) => {
        const groupId = nodeId('group');
        kernel.transact((tx) => {
          tx.nodes.add({ ...node(groupId), type: 'group' });
          tx.nodes.add({ ...node(a), parentId: groupId });
          tx.nodes.add(node(b));
          tx.edges.add({ id: ab, type: 'flow', source: { nodeId: groupId }, target: { nodeId: b }, data: null });
        });
        const snapshot = kernel.read().snapshot;
        await commands.execute(
          ungroupNodeCommand,
          t(
            {
              groupNodeId: groupId,
              removeIncidentEdges: true,
              evidence: {
                revision: snapshot.revision,
                nodes: [...snapshot.nodes],
                edges: [...snapshot.edges],
              },
            },
            'ungroup',
          ),
        );
      }),
  ],
  [
    'reparentNodesCommand',
    (t) =>
      activateGrouping(async (kernel, commands) => {
        const groupId = nodeId('group');
        kernel.transact((tx) => {
          tx.nodes.add({ ...node(groupId), type: 'group' });
          tx.nodes.add(node(a));
        });
        const snapshot = kernel.read().snapshot;
        await commands.execute(
          reparentNodesCommand,
          t(
            {
              nodeIds: [a],
              parentId: groupId,
              evidence: {
                revision: snapshot.revision,
                nodes: [...snapshot.nodes],
                edges: [...snapshot.edges],
              },
            },
            'reparent',
          ),
        );
      }),
  ],
  [
    'rendererService.registerDecorationLayer.update',
    async (t) => {
      const host = createPluginHost();
      let renderer!: RendererService;
      const installs = [
        host.install(kernelPlugin),
        host.install(portPlugin),
        host.install(sessionPlugin),
        host.install(createRendererPlugin(() => scanRenderer())),
        host.install(
          definePlugin({
            requires: { renderer: rendererService },
            setup({ services }) {
              renderer = services.renderer;
            },
          }),
        ),
      ];
      try {
        await Promise.all(installs.map((installation) => installation.whenActive()));
        const layer = renderer.registerDecorationLayer('scan-layer');
        layer.update(
          t(
            {
              nodes: [
                {
                  nodeId: a,
                  status: 'running',
                  className: 'is-running',
                  highlightColor: '#2563eb',
                  badge: '1/3',
                },
              ],
              edges: [
                {
                  edgeId: ab,
                  status: 'active',
                  className: 'is-flowing',
                  highlightColor: '#2563eb',
                  animated: true,
                },
              ],
              world: [
                {
                  id: 'cursor-a',
                  position: { x: 10, y: 20 },
                  kind: 'cursor' as const,
                  label: 'User',
                  color: '#10b981',
                },
              ],
            },
            'decorationLayerInput',
          ),
        );
        layer.dispose();
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'CommandService.execute options and signal',
    async (t) => {
      const host = createPluginHost();
      let commands!: CommandService;
      const command = defineCommand<void, string>('scan.command.execute');
      const installs = [
        host.install(commandPlugin),
        host.install(
          definePlugin({
            requires: { commands: commandService },
            setup({ services }) {
              commands = services.commands;
            },
          }),
        ),
      ];
      try {
        await Promise.all(installs.map((installation) => installation.whenActive()));
        const registration = commands.register(command, () => 'ok');
        const controller = new AbortController();
        const signal = t(
          {
            aborted: false,
            reason: undefined,
            addEventListener: controller.signal.addEventListener.bind(controller.signal),
            removeEventListener: controller.signal.removeEventListener.bind(controller.signal),
          },
          'signal',
        ) as unknown as AbortSignal;
        await commands.execute(command, undefined, t({ signal }, 'options'));
        await registration.dispose();
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'planNodeArrangement',
    (t) => {
      const currentView = view();
      planNodeArrangement(currentView, t([a, b], 'nodeIds'), 'align-left');
    },
  ],
  [
    'arrangeNodesCommand',
    async (t) => {
      const host = createPluginHost();
      let kernel!: KernelService;
      let commands!: CommandService;
      const installations = [
        host.install(kernelPlugin),
        host.install(portPlugin),
        host.install(commandPlugin),
        host.install(sessionPlugin),
        host.install(createRendererPlugin(() => scanRenderer())),
        host.install(interactionPlugin),
        host.install(arrangePlugin),
        host.install(
          definePlugin({
            requires: { kernel: kernelService, commands: commandService },
            setup(context) {
              kernel = context.services.kernel;
              commands = context.services.commands;
            },
          }),
        ),
      ];
      try {
        await Promise.all(installations.map((installation) => installation.whenActive()));
        kernel.transact((tx) => {
          tx.nodes.add(node(a));
          tx.nodes.add({ ...node(b), position: { x: 140, y: 80 } });
        });
        await commands.execute(
          arrangeNodesCommand,
          t({ operation: 'align-left' as const, nodeIds: [a, b] }, 'arrange'),
        );
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'createArrowNudgePlugin',
    async (t) => {
      const host = createPluginHost();
      const installations = [
        host.install(createBasicCanvasPlugin(() => scanRenderer())),
        host.install(
          createArrowNudgePlugin(
            t({ step: 8, shiftStep: 16, followGridSnap: true, mergeWindowMs: 250 }, 'arrowNudgeConfig'),
          ),
        ),
      ];
      try {
        await Promise.all(installations.map((installation) => installation.whenActive()));
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'historyGroupService.begin(options)',
    async (t) => {
      const host = createPluginHost();
      let historyGroup!: HistoryGroupService;
      const installations = [
        host.install(kernelPlugin),
        host.install(commandPlugin),
        host.install(historyPlugin),
        host.install(
          definePlugin({
            requires: { historyGroup: historyGroupService },
            setup(context) {
              historyGroup = context.services.historyGroup;
            },
          }),
        ),
      ];
      try {
        await Promise.all(installations.map((installation) => installation.whenActive()));
        const group = historyGroup.begin(t({ mergeRevision: 0 }, 'historyGroupOptions'));
        group.close();
      } finally {
        await host.dispose();
      }
    },
  ],
  [
    'exportSvgSnapshot',
    (t) => {
      const currentView = view();
      exportSvgSnapshot(
        t(
          {
            view: {
              snapshot: {
                revision: currentView.snapshot.revision,
                nodes: currentView.snapshot.nodes.map((item) => ({
                  id: item.id,
                  type: item.type,
                  position: { x: item.position.x, y: item.position.y },
                  size: { width: item.size!.width, height: item.size!.height },
                  data: item.data,
                })),
                edges: currentView.snapshot.edges.map((item) => ({
                  id: item.id,
                  type: item.type,
                  source: { nodeId: item.source.nodeId },
                  target: { nodeId: item.target.nodeId },
                  data: item.data,
                })),
              },
              query: currentView.query,
            },
            ports: {
              documentRevision: currentView.snapshot.revision,
              generation: 1,
              nodes: [
                { nodeId: a, ports: [{ id: 'out', role: 'source' as const, side: 'right' as const }] },
                { nodeId: b, ports: [{ id: 'in', role: 'target' as const, side: 'left' as const }] },
              ],
            },
            edges: {
              previewPath: 'bezier' as const,
              resolve: () => ({ path: 'orthogonal' as const, label: 'Flow' }),
            },
            padding: 24,
            backgroundColor: '#ffffff',
            styles: '.custom { opacity: 1; }',
          },
          'svgExport',
        ),
      );
    },
  ],
  [
    'exportPngSnapshot',
    async (t) => {
      const currentView = view();
      try {
        await exportPngSnapshot(
          t(
            {
              view: currentView,
              ports: {
                documentRevision: currentView.snapshot.revision,
                generation: 1,
                nodes: [{ nodeId: a, ports: [{ id: 'out', role: 'source' as const }] }],
              },
              padding: 24,
              backgroundColor: '#ffffff',
              styles: '.custom { opacity: 1; }',
              scale: 2,
            },
            'pngExport',
          ),
        );
      } catch (error) {
        if (!(error instanceof SvgRendererError) || error.code !== 'EXPORT_UNAVAILABLE') throw error;
      }
    },
  ],
];

test.each(boundaries)('%s reads each caller input property once', async (_, call) => {
  const trackers: ReturnType<typeof trackReads>[] = [];
  let error: unknown;
  try {
    await call((value, root) => {
      const tracker = trackReads(value, root);
      trackers.push(tracker);
      return tracker.input;
    });
  } catch (caught) {
    error = caught;
  }
  expect({ error, repeated: trackers.flatMap((tracker) => tracker.repeated()) }).toEqual({
    error: undefined,
    repeated: [],
  });
});
