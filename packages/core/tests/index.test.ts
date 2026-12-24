import { describe, expect, test } from 'bun:test';

import {
  ArrangeError,
  GroupingError,
  NodeBraidError,
  NodeEditingError,
  KernelError,
  RendererError,
  RendererPluginError,
  rendererDiagnosticEvents,
  arrangeNodesCommand,
  arrangePlugin,
  centerViewportOnPoint,
  clampViewport,
  commandPlugin,
  commandService,
  computeGroupBounds,
  copySelectionToClipboardCommand,
  createClipboardPlugin,
  createClipboardShortcutPlugin,
  createHistoryShortcutPlugin,
  createArrowNudgePlugin,
  createCanvasKernel,
  createDuplicateSelectionPlugin,
  createDuplicateSelectionShortcutPlugin,
  createNodeCommand,
  createRendererPlugin,
  createPluginHost,
  createPortContributionPlugin,
  createSpatialIndex,
  createValidationRulePlugin,
  createWorldRect,
  cutSelectionCommand,
  defineCommand,
  definePlugin,
  defineService,
  describeError,
  diagnosticEvents,
  distanceToEdgeRoute,
  duplicateSelectionCommand,
  edgeId,
  EdgeRoutingError,
  exportPngSnapshot,
  exportSvgSnapshot,
  findDirectedCycles,
  fitViewport,
  fitViewportToRect,
  formatEdgeRouteArrowSvgPath,
  formatEdgeRouteSvgPath,
  getConnectedComponents,
  getEdgesBetween,
  getEdgesByPort,
  getEdgeValidationIssues,
  getNodeAncestors,
  getNodeDescendants,
  getNodeParent,
  getNodeValidationIssues,
  getNodesBounds,
  getPredecessors,
  getRootNodes,
  getSuccessors,
  getVisibleWorldRect,
  groupingPlugin,
  groupNodesCommand,
  hasValidationErrors,
  historyPlugin,
  historyService,
  interactionDiagnosticEvents,
  InteractionError,
  interactionHoverService,
  interactionModeService,
  interactionPlugin,
  interactionToolService,
  kernelPlugin,
  kernelService,
  nodeEditingPlugin,
  nodeId,
  DEFAULT_MIN_NODE_SIZE,
  moveNodesCommand,
  resizeNodeCommand,
  updateEdgeWaypointsCommand,
  portPlugin,
  portService,
  pasteClipboardCommand,
  planNodeArrangement,
  reparentNodesCommand,
  screenToWorld,
  selectAllCommand,
  sessionPlugin,
  sessionService,
  rendererService,
  routeEdge,
  SvgRendererError,
  topologicalSort,
  ValidationError,
  validationDiagnosticEvents,
  validationPlugin,
  validationService,
  worldToScreen,
  zoomViewportAtCenter,
  zoomViewportAtPoint,
  type ArrangeNodesInput,
  type ArrowNudgeConfig,
  type AutoPanConfig,
  type BoxSelectionConfig,
  type BoxSelectionMode,
  type ClipboardCutResult,
  type CommandService,
  type CreateHistoryShortcutPluginOptions,
  type EdgeRouteResult,
  type EdgeRoutingStrategy,
  type ExportPngSnapshotInput,
  type ExportSvgSnapshotInput,
  type NodeArrangeOperation,
  redoCommand,
  undoCommand,
  ungroupNodeCommand,
  updateEdgeDataCommand,
  updateNodeDataCommand,
  type ContextMenuInput,
  type DecorationLayerBinding,
  type DecorationLayerInput,
  type DecorationLayerSnapshot,
  type DecorationSnapshot,
  type DoubleClickInput,
  type EdgeDecoration,
  type NodeDecoration,
  type WorldDecoration,
  type WorldDecorationKind,
  type FitViewportOptions,
  type HoverSnapshot,
  type InteractionConfig,
  type InteractionErrorCode,
  type InteractionHoverService,
  type InteractionMode,
  type InteractionModeService,
  type InteractionShortcutBinding,
  type KernelService,
  type KeyboardActivationTarget,
  type KeyboardNavigationConfig,
  type PluginInstallation,
  type PointerLeaveInput,
  type RendererCursor,
  type InteractionProjection,
  type InteractionTool,
  type InteractionToolContext,
  type InteractionToolRegistration,
  type InteractionToolSnapshot,
  type EdgeWaypointDragInteractionProjection,
  type NodeResizeInteractionProjection,
  type ResizeHandle,
  type ResizeNodeInput,
  type ResizeNodeResult,
  type UpdateEdgeWaypointsInput,
  type UpdateEdgeWaypointsResult,
  type ScreenPoint,
  type SessionConfig,
  type SessionService,
  type TopologicalSortResult,
  type TransientPathOverlayProjection,
  type PortDefinition,
  type SpatialEntry,
  type SpatialIndex,
  type UpdateEdgeDataInput,
  type UpdateEdgeDataResult,
  type ValidationSnapshot,
  type ViewportConstraints,
  type ViewportTransitionOptions,
  type ViewportTranslateExtent,
  type WorldBounds,
  type WorldRect,
  type ZoomLimits,
  type ZoomShortcutsConfig,
} from '../src';

describe('@nodebraid/core', () => {
  test('publishes Validation values, query helpers, and Runtime rule seams', () => {
    const emptySnapshot: ValidationSnapshot = {
      documentRevision: 0,
      portGeneration: 0,
      ruleGeneration: 0,
      valid: true,
      errorCount: 0,
      warningCount: 0,
      infoCount: 0,
      failedRuleIds: [],
      issues: [],
      graphIssues: [],
      nodes: [],
      edges: [],
    };
    expect(hasValidationErrors(emptySnapshot)).toBeFalse();
    expect(getNodeValidationIssues(emptySnapshot, nodeId('n'))).toEqual([]);
    expect(getEdgeValidationIssues(emptySnapshot, edgeId('e'))).toEqual([]);
    expect(validationPlugin).toBeDefined();
    expect(validationService).toBeDefined();
    expect(typeof createValidationRulePlugin).toBe('function');
    expect(new ValidationError('RULE_ALREADY_REGISTERED', 'Duplicate rule.')).toBeInstanceOf(NodeBraidError);
    expect(validationDiagnosticEvents.ruleFault).toBe('nodebraid.plugin.validation.rule.fault');
  });

  test('publishes Port values and Runtime contribution seams', () => {
    const definition: PortDefinition = { id: 'output', role: 'source' };
    void definition; // The exported value type is checked by typecheck.
    expect(portPlugin).toBeDefined();
    expect(portService).toBeDefined();
    expect(typeof createPortContributionPlugin).toBe('function');
  });
  test('publishes Canvas Fragment and Clipboard through the public facade', () => {
    expect(copySelectionToClipboardCommand.id).toBe('clipboard.copy');
    expect(pasteClipboardCommand.id).toBe('clipboard.paste');
    expect(typeof createClipboardPlugin).toBe('function');
    expect(typeof createClipboardShortcutPlugin).toBe('function');
  });

  test('publishes Duplicate Selection through the public facade', () => {
    expect(duplicateSelectionCommand.id).toBe('selection.duplicate');
    expect(typeof createDuplicateSelectionPlugin).toBe('function');
    expect(typeof createDuplicateSelectionShortcutPlugin).toBe('function');
  });

  test('publishes Node Grouping through the public facade', () => {
    const error = new GroupingError('CYCLE_DETECTED', 'Parent cycle detected.', { nodeId: 'a' });
    expect(error).toBeInstanceOf(NodeBraidError);
    expect(describeError(error)).toMatchObject({
      kind: 'nodebraid',
      domain: 'plugin.grouping',
      code: 'CYCLE_DETECTED',
      details: { nodeId: 'a' },
    });
    expect(groupingPlugin).toBeDefined();
    expect(typeof computeGroupBounds).toBe('function');
    expect(groupNodesCommand.id).toBe('grouping.group');
    expect(ungroupNodeCommand.id).toBe('grouping.ungroup');
    expect(reparentNodesCommand.id).toBe('grouping.reparent');
  });

  test('publishes the shared Diagnostics seam', () => {
    const error = new KernelError('INVALID_ID', 'Node ID is invalid.', {
      entity: 'node',
      value: '',
    });

    expect(error).toBeInstanceOf(NodeBraidError);
    expect(diagnosticEvents).toEqual({
      sinkFault: 'nodebraid.diagnostics.sink.fault',
      faultReportingFault: 'nodebraid.diagnostics.fault-reporting.fault',
    });
    expect(describeError(error)).toMatchObject({
      kind: 'nodebraid',
      domain: 'kernel',
      code: 'INVALID_ID',
      details: { entity: 'node', value: '' },
    });
  });

  test('publishes the typed Plugin Host seam', async () => {
    const input = defineService<{ read(): number }>('input');
    const output = defineService<{ value: number }>('output');
    const typedPlugin = definePlugin({
      requires: { input },
      provides: { output },
      setup(context, config: { multiplier: number }) {
        const value: number = context.services.input.read();
        // @ts-expect-error Undeclared Required Services stay unavailable through core.
        void context.services.undeclared;
        return { output: { value: value * config.multiplier } };
      },
    });
    const verifyTypes = () => {
      const host = createPluginHost();
      // @ts-expect-error Plugin configuration stays required through core.
      host.install(typedPlugin);
      const installation: PluginInstallation = host.install(typedPlugin, {
        multiplier: 2,
      });
      definePlugin({
        provides: { output },
        // @ts-expect-error Every Provided Service stays required through core.
        setup() {
          return {};
        },
      });
      void installation;
    };
    void verifyTypes;

    let disposed = false;
    const plugin = definePlugin({
      setup(context) {
        context.own(() => {
          disposed = true;
        });
      },
    });
    const host = createPluginHost();

    const installation = host.install(plugin);
    await installation.whenActive();

    expect(installation.getSnapshot()).toEqual({ status: 'active' });

    await host.dispose();
    expect(disposed).toBe(true);
    expect(installation.getSnapshot()).toEqual({ status: 'disposed' });
  });

  test('publishes the reversible Kernel seam', () => {
    const kernel = createCanvasKernel();
    const sourceId = nodeId('source');
    const targetId = nodeId('target');
    const connectionId = edgeId('connection');
    const source = { id: sourceId, type: 'task', position: { x: 0, y: 0 }, data: null };
    const target = { id: targetId, type: 'task', position: { x: 100, y: 0 }, data: null };

    kernel.transact((transaction) => {
      transaction.nodes.add(source);
      transaction.nodes.add(target);
      transaction.edges.add({
        id: connectionId,
        type: 'flow',
        source: { nodeId: sourceId },
        target: { nodeId: targetId },
        data: null,
      });
    });
    const moved = kernel.transact((transaction) => {
      transaction.nodes.replace(sourceId, { ...source, position: { x: 40, y: 20 } });
    });
    if (!moved) throw new Error('Expected the move Transaction to commit.');

    kernel.transact((transaction) => transaction.applyChangeSet(moved.changeSet, 'reverse'));
    expect(kernel.read().query.getNode(sourceId)?.position).toEqual({ x: 0, y: 0 });

    kernel.transact((transaction) => transaction.applyChangeSet(moved.changeSet, 'forward'));
    expect(kernel.read().query.getNode(sourceId)?.position).toEqual({ x: 40, y: 20 });
    expect(kernel.read().query.getEdge(connectionId)?.target.nodeId).toBe(targetId);
  });

  test('publishes the Kernel Runtime Plugin seam', async () => {
    let service: KernelService | undefined;
    const consumer = definePlugin({
      requires: { kernel: kernelService },
      setup(context) {
        service = context.services.kernel;
      },
    });
    const host = createPluginHost();
    host.install(kernelPlugin);
    const consumerInstallation = host.install(consumer);

    await consumerInstallation.whenActive();

    expect(service?.read().snapshot.revision).toBe(0);
    await host.dispose();
  });

  test('publishes the Session Runtime Plugin seam', async () => {
    let service: SessionService | undefined;
    const consumer = definePlugin({
      requires: { session: sessionService },
      setup(context) {
        service = context.services.session;
      },
    });
    const host = createPluginHost();
    host.install(kernelPlugin);
    host.install(sessionPlugin);
    const consumerInstallation = host.install(consumer);

    await consumerInstallation.whenActive();

    expect(service?.getSnapshot()).toEqual({
      selection: { nodeIds: [], edgeIds: [] },
      viewport: { x: 0, y: 0, zoom: 1 },
    });
    await host.dispose();
  });

  test('publishes the backend-neutral Renderer and Runtime integration seams', () => {
    const error = new RendererError('DOCUMENT_OUT_OF_SYNC', 'Renderer is out of sync.', {
      expectedRevision: 1,
      receivedRevision: 3,
    });

    expect(error).toBeInstanceOf(NodeBraidError);
    expect(error.domain).toBe('renderer');
    expect(typeof createRendererPlugin).toBe('function');
    expect(rendererService).toBeDefined();
  });

  test('publishes backend-neutral Interaction values and Runtime behavior', () => {
    const projection: InteractionProjection = {
      type: 'viewport-pan',
      baseViewport: { x: 0, y: 0, zoom: 1 },
      viewport: { x: 20, y: 30, zoom: 1 },
    };
    const overlay: TransientPathOverlayProjection = {
      type: 'transient-overlay',
      paths: [{ kind: 'lasso', closed: true, points: [{ x: 0, y: 0 }] }],
    };
    const verifyTool = (
      tool: InteractionTool,
      ctx: InteractionToolContext,
      reg: InteractionToolRegistration,
      snap: InteractionToolSnapshot,
    ) => {
      void tool;
      void ctx;
      void reg;
      void snap;
    };

    void projection; // The exported value type is checked by typecheck.
    void overlay;
    void verifyTool;
    expect(interactionPlugin).toBeDefined();
    expect(interactionToolService).toBeDefined();
    expect(moveNodesCommand.id).toBe('interaction.nodes.move');
    expect(interactionDiagnosticEvents.inputRejected).toBe('nodebraid.plugin.interaction.input.rejected');
  });

  test('composes asynchronous Command preparation with a synchronous Kernel Transaction', async () => {
    const addNode = defineCommand<string, number>('node.add-prepared');
    let commands: CommandService | undefined;
    let kernel: KernelService | undefined;
    let committedCommandId: string | undefined;
    const feature = definePlugin({
      requires: { commands: commandService, kernel: kernelService },
      setup(context) {
        commands = context.services.commands;
        kernel = context.services.kernel;
        const registration = commands.register(addNode, async (value, execution) => {
          await Promise.resolve();
          const commit = context.services.kernel.transact(
            (transaction) => {
              transaction.nodes.add({
                id: nodeId(value),
                type: 'task',
                position: { x: 0, y: 0 },
                data: null,
              });
            },
            { origin: 'command', commandId: execution.commandId },
          );
          if (!commit) throw new Error('Expected Command Transaction to commit.');
          committedCommandId = commit.changeSet.commandId;
          return commit.changeSet.revision;
        });
        context.own(() => registration.dispose());
      },
    });
    const host = createPluginHost();
    host.install(commandPlugin);
    host.install(kernelPlugin);
    const installation = host.install(feature);
    await installation.whenActive();
    if (!commands || !kernel) throw new Error('Expected Command and Kernel Services to activate.');

    await expect(commands.execute(addNode, 'prepared')).resolves.toBe(1);
    expect(committedCommandId).toBe('node.add-prepared');
    expect(kernel.read().query.getNode(nodeId('prepared'))?.id).toBe(nodeId('prepared'));

    await host.dispose();
  });

  test('publishes the History Runtime Plugin seam', () => {
    expect(historyPlugin).toBeDefined();
    expect(historyService).toBeDefined();
    expect(undoCommand.id).toBe('history.undo');
    expect(redoCommand.id).toBe('history.redo');
  });

  test('publishes the pure Spatial Index seam', () => {
    const index: SpatialIndex<string> = createSpatialIndex<string>();
    const bounds: WorldBounds = { minX: 0, minY: 0, maxX: 40, maxY: 20 };
    const entry: SpatialEntry<string> = { id: 'a', bounds };
    index.bulkLoad([entry, { id: 'b', bounds: { minX: 30, minY: 10, maxX: 80, maxY: 50 } }]);
    expect(index.queryRect({ minX: 25, minY: 5, maxX: 35, maxY: 15 })).toEqual(['a', 'b']);
    expect(index.queryPoint({ x: 5, y: 5 })).toEqual(['a']);
  });

  test('publishes Interaction select-all Command through the public facade', () => {
    expect(selectAllCommand.id).toBe('interaction.selection.select-all');
  });

  test('publishes extended Renderer Input, Cursor, and Hover Service seams through the public facade', () => {
    const leave: PointerLeaveInput = { type: 'pointer.leave', pointerId: 1, pointerType: 'mouse' };
    const dbl: DoubleClickInput = {
      type: 'double-click',
      screenPoint: { x: 1, y: 2 },
      worldPoint: { x: 1, y: 2 },
      button: 'primary',
      modifiers: { alt: false, control: false, meta: false, shift: false },
    };
    const menu: ContextMenuInput = {
      type: 'context-menu',
      screenPoint: { x: 1, y: 2 },
      worldPoint: { x: 1, y: 2 },
      modifiers: { alt: false, control: false, meta: false, shift: false },
    };
    const cursor: RendererCursor = 'grab';
    const hover: HoverSnapshot = { target: null, screenPoint: null };
    const verifyHover = (service: InteractionHoverService) => service.getSnapshot();
    void leave;
    void dbl;
    void menu;
    void cursor;
    void hover;
    void verifyHover;
    expect(interactionHoverService).toBeDefined();
  });

  test('publishes Interaction Mode service, config, shortcut flag, and error codes through the public facade', () => {
    const mode: InteractionMode = 'read-only';
    const config: InteractionConfig = { mode };
    const verifyMode = (service: InteractionModeService): InteractionMode => {
      service.set('edit');
      return service.getSnapshot();
    };
    const verifyBinding = (binding: InteractionShortcutBinding): boolean | undefined => binding.allowInReadOnly;
    const errorCodes: readonly InteractionErrorCode[] = [
      'INVALID_INTERACTION_MODE',
      'INTERACTION_MODE_DISPOSED',
      'READ_ONLY',
    ];
    void config;
    void verifyMode;
    void verifyBinding;
    void errorCodes;
    expect(interactionModeService).toBeDefined();
    expect(interactionDiagnosticEvents.modeFault).toBe('nodebraid.plugin.interaction.mode.fault');
    const error = new InteractionError('READ_ONLY', 'Canvas is read-only.');
    expect(error).toBeInstanceOf(NodeBraidError);
    expect(error.code).toBe('READ_ONLY');
  });

  test('publishes Node and Edge data editing seams through the public facade', () => {
    const input: UpdateEdgeDataInput = {
      expectedEdge: {
        id: edgeId('edge-1'),
        type: 'flow',
        source: { nodeId: nodeId('a') },
        target: { nodeId: nodeId('b') },
        data: null,
      },
      data: { label: 'next' },
    };
    const result: UpdateEdgeDataResult = null;
    void input;
    void result; // The exported value types are checked by typecheck.
    const error = new NodeEditingError('STALE_EDGE', 'Edge is stale.', { edgeId: 'edge-1' });
    expect(error).toBeInstanceOf(NodeBraidError);
    expect(error.code).toBe('STALE_EDGE');
    expect(nodeEditingPlugin).toBeDefined();
    expect(createNodeCommand.id).toBe('node.create');
    expect(updateNodeDataCommand.id).toBe('node.data.update');
    expect(updateEdgeDataCommand.id).toBe('edge.data.update');
  });

  test('publishes pure geometry and Viewport helpers without re-export collisions', () => {
    const rect: WorldRect = createWorldRect({ x: 0, y: 0 }, { x: 100, y: 50 });
    const screen: ScreenPoint = worldToScreen({ x: 10, y: 20 }, { x: 5, y: -5, zoom: 2 });
    const limits: ZoomLimits = { minZoom: 0.25, maxZoom: 4 };
    const translateExtent: ViewportTranslateExtent = { minX: -200, minY: -200, maxX: 200, maxY: 200 };
    const constraints: ViewportConstraints = { zoomLimits: limits, translateExtent };
    const sessionConfig: SessionConfig = { initialViewport: { x: 0, y: 0, zoom: 1 }, ...constraints };
    const transitionOptions: ViewportTransitionOptions = { durationMs: 0 };
    void sessionConfig;
    void transitionOptions;
    const options: FitViewportOptions = { ...limits, padding: 10 };

    expect(clampViewport({ x: 400, y: -400, zoom: 8 }, constraints)).toEqual({ x: 200, y: -200, zoom: 4 });

    expect(screenToWorld(screen, { x: 5, y: -5, zoom: 2 })).toEqual({ x: 10, y: 20 });
    expect(getVisibleWorldRect({ x: 0, y: 0, zoom: 2 }, { width: 200, height: 100 })).toEqual({
      x: 0,
      y: 0,
      width: 100,
      height: 50,
    });
    expect(getNodesBounds([{ position: { x: 0, y: 0 }, size: { width: 100, height: 50 } }])).toEqual(rect);
    expect(zoomViewportAtPoint({ x: 0, y: 0, zoom: 1 }, { x: 50, y: 25 }, 2, limits)).toEqual({
      x: -50,
      y: -25,
      zoom: 2,
    });
    expect(zoomViewportAtCenter({ x: 0, y: 0, zoom: 1 }, { width: 100, height: 50 }, 2, limits)).toEqual({
      x: -50,
      y: -25,
      zoom: 2,
    });
    expect(centerViewportOnPoint({ x: 0, y: 0, zoom: 2 }, { x: 50, y: 25 }, { width: 200, height: 100 })).toEqual({
      x: 0,
      y: 0,
      zoom: 2,
    });
    expect(fitViewportToRect(rect, { width: 220, height: 120 }, options)).toEqual({ x: 10, y: 10, zoom: 2 });
    expect(fitViewport([], { width: 220, height: 120 }, options)).toBeNull();
  });

  test('publishes renderer-agnostic edge-routing helpers without re-export collisions', () => {
    const strategy: EdgeRoutingStrategy = 'orthogonal-avoid';
    const route: EdgeRouteResult = routeEdge({
      strategy,
      source: { x: 0, y: 50 },
      target: { x: 200, y: 50 },
      waypoints: [{ x: 100, y: 10 }],
    });
    expect(distanceToEdgeRoute({ x: 100, y: 10 }, route)).toBeLessThan(1e-6);
    expect(formatEdgeRouteSvgPath(route.segments)).toContain('M 0 50');
    expect(formatEdgeRouteArrowSvgPath(route.arrow)).toContain('Z');
    expect(new EdgeRoutingError('INVALID_ROUTE_INPUT', 'bad').code).toBe('INVALID_ROUTE_INPUT');
  });

  test('publishes Kernel graph topology query helpers without re-export collisions', () => {
    const kernel = createCanvasKernel();
    const root = nodeId('root');
    const child = nodeId('child');
    const link = edgeId('link');
    kernel.transact((tx) => {
      tx.nodes.add({ id: root, type: 'group', position: { x: 0, y: 0 }, data: null });
      tx.nodes.add({ id: child, type: 'task', position: { x: 10, y: 20 }, parentId: root, data: null });
      tx.edges.add({
        id: link,
        type: 'flow',
        source: { nodeId: root, portId: 'out' },
        target: { nodeId: child, portId: 'in' },
        data: null,
      });
    });
    const view = kernel.read();
    const topo: TopologicalSortResult = topologicalSort(view);
    expect(getNodeParent(view, child)?.id).toBe(root);
    expect(getNodeAncestors(view, child).map((item) => item.id)).toEqual([root]);
    expect(getNodeDescendants(view, root).map((item) => item.id)).toEqual([child]);
    expect(getRootNodes(view).map((item) => item.id)).toEqual([root]);
    expect(getPredecessors(view, child).map((item) => item.id)).toEqual([root]);
    expect(getSuccessors(view, root).map((item) => item.id)).toEqual([child]);
    expect(getEdgesByPort(view, root, 'out').map((item) => item.id)).toEqual([link]);
    expect(getEdgesBetween(view, root, child).map((item) => item.id)).toEqual([link]);
    expect(topo).toEqual({ order: [root, child], hasCycle: false, remaining: [] });
    expect(findDirectedCycles(view)).toEqual([]);
    expect(getConnectedComponents(view)).toEqual([[child, root]]);
  });

  test('publishes Cut command, History Shortcut plugin, and Interaction allowRepeat without re-export collisions', () => {
    expect(cutSelectionCommand.id).toBe('clipboard.cut');
    expect(typeof createHistoryShortcutPlugin).toBe('function');
    const options: CreateHistoryShortcutPluginOptions = { secondaryRedoShortcut: null };
    const plugin = createHistoryShortcutPlugin(options);
    expect(plugin.name).toBe('@nodebraid/preset-basic:history-shortcuts');
    const binding: InteractionShortcutBinding<ClipboardCutResult> = {
      shortcut: { code: 'KeyX', modifierAlternatives: [{ alt: false, control: true, meta: false, shift: false }] },
      command: cutSelectionCommand,
      allowInReadOnly: false,
      allowRepeat: false,
    };
    expect(binding.allowRepeat).toBe(false);
  });

  test('publishes AutoPanConfig, BoxSelectionMode, and BoxSelectionConfig without re-export collisions', () => {
    const autoPan: AutoPanConfig = { enabled: true, edgeMargin: 40, maxSpeed: 640 };
    const mode: BoxSelectionMode = 'directional';
    const boxSelection: BoxSelectionConfig = { mode, includeEdges: true };
    const config: InteractionConfig = { autoPan, boxSelection, minNodeSize: { width: 32, height: 24 } };
    expect(config.autoPan?.edgeMargin).toBe(40);
    expect(config.boxSelection?.mode).toBe('directional');
    expect(config.boxSelection?.includeEdges).toBe(true);
    expect(config.minNodeSize).toEqual({ width: 32, height: 24 });
  });

  test('publishes Node Resize command, projection, handle, and config seams without re-export collisions', () => {
    const handle: ResizeHandle = 'se';
    const targetId = nodeId('resized');
    const projection: NodeResizeInteractionProjection = {
      type: 'node-resize',
      nodeId: targetId,
      basePosition: { x: 10, y: 20 },
      baseSize: { width: 100, height: 60 },
      position: { x: 10, y: 20 },
      size: { width: 140, height: 80 },
    };
    const input: ResizeNodeInput = {
      nodeId: targetId,
      basePosition: projection.basePosition,
      baseSize: projection.baseSize,
      position: projection.position,
      size: projection.size,
    };
    const result: ResizeNodeResult = null;
    const unionProjection: InteractionProjection = projection;
    expect(handle).toBe('se');
    expect(unionProjection.type).toBe('node-resize');
    expect(input.size).toEqual({ width: 140, height: 80 });
    expect(result).toBeNull();
    expect(resizeNodeCommand.id).toBe('interaction.node.resize');
    expect(DEFAULT_MIN_NODE_SIZE).toEqual({ width: 24, height: 24 });
    expect(new InteractionError('INVALID_RESIZE', 'bad resize').code).toBe('INVALID_RESIZE');
  });

  test('publishes Edge Waypoint command, projection, and hit seams without re-export collisions', () => {
    const targetEdgeId = edgeId('routed');
    const projection: EdgeWaypointDragInteractionProjection = {
      type: 'edge-waypoint-drag',
      edgeId: targetEdgeId,
      baseWaypoints: [{ x: 100, y: 120 }],
      waypoints: [{ x: 140, y: 160 }],
    };
    const input: UpdateEdgeWaypointsInput = {
      edgeId: targetEdgeId,
      baseWaypoints: projection.baseWaypoints,
      waypoints: projection.waypoints,
    };
    const result: UpdateEdgeWaypointsResult = null;
    const unionProjection: InteractionProjection = projection;
    expect(unionProjection.type).toBe('edge-waypoint-drag');
    expect(input.waypoints).toEqual([{ x: 140, y: 160 }]);
    expect(result).toBeNull();
    expect(updateEdgeWaypointsCommand.id).toBe('interaction.edge.waypoints.update');
    expect(new InteractionError('INVALID_WAYPOINTS', 'bad waypoints').code).toBe('INVALID_WAYPOINTS');
  });

  test('publishes runtime Decoration contracts and Renderer Plugin error/diagnostic seams without re-export collisions', () => {
    const kind: WorldDecorationKind = 'cursor';
    const nodeDecoration: NodeDecoration = {
      nodeId: nodeId('n1'),
      status: 'running',
      className: 'is-running',
      highlightColor: '#2563eb',
      badge: '1/3',
    };
    const edgeDecoration: EdgeDecoration = {
      edgeId: edgeId('e1'),
      status: 'active',
      className: 'is-flowing',
      highlightColor: '#2563eb',
      animated: true,
    };
    const worldDecoration: WorldDecoration = {
      id: 'cursor-1',
      position: { x: 40, y: 60 },
      kind,
      label: 'Alice',
      color: '#10b981',
    };
    const layerInput: DecorationLayerInput = {
      nodes: [nodeDecoration],
      edges: [edgeDecoration],
      world: [worldDecoration],
    };
    const layerSnapshot: DecorationLayerSnapshot = {
      layerId: 'execution',
      nodes: [nodeDecoration],
      edges: [edgeDecoration],
      world: [worldDecoration],
    };
    const snapshot: DecorationSnapshot = {
      revision: 1,
      layers: [layerSnapshot],
    };
    const bindingStub: DecorationLayerBinding = {
      layerId: 'execution',
      update() {},
      dispose() {},
    };
    expect(layerInput.nodes?.[0]?.status).toBe('running');
    expect(snapshot.layers[0]?.world[0]?.kind).toBe('cursor');
    expect(bindingStub.layerId).toBe('execution');
    expect(rendererDiagnosticEvents.decorationListenerFault).toBe(
      'nodebraid.plugin.renderer.decoration-listener.fault',
    );
    expect(new RendererPluginError('INVALID_DECORATION', 'bad decoration').code).toBe('INVALID_DECORATION');
    expect(new RendererError('INVALID_DECORATION_SNAPSHOT', 'bad snapshot').code).toBe('INVALID_DECORATION_SNAPSHOT');
  });

  test('publishes plugin-arrange and offscreen SVG/PNG export seams without re-export collisions', async () => {
    const kernel = createCanvasKernel();
    const a = nodeId('a');
    const b = nodeId('b');
    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'step', position: { x: 20, y: 40 }, size: { width: 100, height: 60 }, data: null });
      tx.nodes.add({ id: b, type: 'step', position: { x: 200, y: 120 }, size: { width: 100, height: 60 }, data: null });
    });
    const view = kernel.read();
    const operation: NodeArrangeOperation = 'align-left';
    const arrangeInput: ArrangeNodesInput = { operation, nodeIds: [a, b] };
    expect(arrangeInput.operation).toBe('align-left');
    expect(arrangeNodesCommand.id).toBe('arrange.nodes');
    expect(arrangePlugin.name).toBe('@nodebraid/plugin-arrange');
    const nudgeConfig: ArrowNudgeConfig = { step: 8, shiftStep: 16, followGridSnap: true, mergeWindowMs: 250 };
    expect(createArrowNudgePlugin(nudgeConfig).name).toBe('@nodebraid/plugin-arrange:arrow-nudge');
    expect(new ArrangeError('READ_ONLY', 'locked').code).toBe('READ_ONLY');
    expect(planNodeArrangement(view, [a, b], 'align-left')).toEqual([
      { nodeId: b, basePosition: { x: 200, y: 120 }, position: { x: 20, y: 120 } },
    ]);

    const svgInput: ExportSvgSnapshotInput = { view, padding: 16, backgroundColor: '#ffffff' };
    const exported = exportSvgSnapshot(svgInput);
    expect(exported.svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(exported.svg).toContain('data-nodebraid-node-id="a"');
    expect(exported.svg).toContain('data-nodebraid-node-id="b"');
    const pngInput: ExportPngSnapshotInput = { view, scale: -1 };
    await expect(exportPngSnapshot(pngInput)).rejects.toBeInstanceOf(SvgRendererError);
  });

  test('publishes KeyboardNavigationConfig, KeyboardActivationTarget, ZoomShortcutsConfig, and diagnostic events', () => {
    const activated: KeyboardActivationTarget[] = [];
    const keyboardNavigation: KeyboardNavigationConfig = {
      enabled: true,
      onActivate: (target) => {
        activated.push(target);
      },
    };
    const zoomShortcuts: ZoomShortcutsConfig = { enabled: true, zoomStep: 1.25, fitPadding: 48 };
    const config: InteractionConfig = { keyboardNavigation, zoomShortcuts };
    config.keyboardNavigation?.onActivate?.({ kind: 'node', id: nodeId('n1') });
    expect(activated).toEqual([{ kind: 'node', id: nodeId('n1') }]);
    expect(config.zoomShortcuts?.zoomStep).toBe(1.25);
    expect(interactionDiagnosticEvents.entityActivated).toBe('nodebraid.plugin.interaction.entity.activated');
    expect(interactionDiagnosticEvents.keyboardNavigationFault).toBe(
      'nodebraid.plugin.interaction.keyboard-navigation.fault',
    );
  });
});
