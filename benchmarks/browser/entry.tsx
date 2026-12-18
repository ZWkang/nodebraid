import { useCallback, useEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import {
  useHistorySnapshot,
  useKernelView,
  useRuntimeMount,
  useSessionSnapshot,
  type DisposableRuntime,
  type RuntimeMountFailure,
} from '@nodebraid/adapter-react';
import {
  commandService,
  createBasicCanvasPlugin,
  createPluginHost,
  createPortContributionPlugin,
  definePlugin,
  deleteSelectionCommand,
  edgeId,
  historyGroupService,
  historyService,
  kernelService,
  moveNodesCommand,
  nodeId,
  portService,
  redoCommand,
  rendererService,
  sessionService,
  undoCommand,
  type CanvasEdge,
  type CanvasRenderer,
  type CommandService,
  type HistoryGroupService,
  type HistoryService,
  type KernelService,
  type NodeId,
  type PortService,
  type RendererProjectionSnapshot,
  type RendererService,
  type ScreenPoint,
  type SessionService,
} from '@nodebraid/core';
import { createSvgRenderer, type SvgEdgeConfig, type SvgEdgePath } from '@nodebraid/renderer-svg';

import type {
  BrowserPerfBridge,
  BrowserSampleOutput,
  BrowserScenarioMetadata,
  DomMutationCounts,
  PerfTier,
  PreparedBrowserScenario,
} from '../contracts';
import {
  BENCHMARK_NODE_SIZE,
  createBenchmarkGraph,
  defineBenchmarkNodePorts,
  selectConnectedSlice,
  type BenchmarkEdgeData,
  type BenchmarkGraphFixture,
  type BenchmarkNodeData,
} from '../graph-fixtures';

const SVG_NS = 'http://www.w3.org/2000/svg';
const STAGE_WIDTH = 1280;
const STAGE_HEIGHT = 800;

interface BrowserCanvasRuntime extends DisposableRuntime {
  readonly commands: CommandService;
  readonly history: HistoryService;
  readonly historyGroup: HistoryGroupService;
  readonly kernel: KernelService;
  readonly ports: PortService;
  readonly renderer: RendererService;
  readonly session: SessionService;
  readonly faults: unknown[];
}

declare global {
  var __nodebraidPerf: BrowserPerfBridge | undefined;
}

const benchmarkSvgEdgesConfig: SvgEdgeConfig = Object.freeze({
  previewPath: 'orthogonal',
  resolve(edge: Readonly<CanvasEdge>) {
    const data = edge.data as BenchmarkEdgeData | null;
    const path: SvgEdgePath = edge.type === 'branch' ? 'bezier' : 'orthogonal';
    return {
      path,
      ...(data && typeof data.label === 'string' ? { label: data.label } : {}),
    };
  },
});

function assertCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function getStageElement(): HTMLDivElement {
  const stage = document.getElementById('stage');
  assertCondition(stage instanceof HTMLDivElement, 'Missing #stage container element.');
  return stage;
}

function getReactRootElement(): HTMLDivElement {
  const root = document.getElementById('react-root');
  assertCondition(root instanceof HTMLDivElement, 'Missing #react-root container element.');
  return root;
}

function createStageSvg(): SVGSVGElement {
  const stage = getStageElement();
  stage.replaceChildren();
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(STAGE_WIDTH));
  svg.setAttribute('height', String(STAGE_HEIGHT));
  svg.style.display = 'block';
  stage.appendChild(svg);
  return svg;
}

function flushSvgLayout(svg: Element): void {
  // Forces synchronous Chromium style recalculation & SVG layout without 16.67ms VSync sleep quantization.
  void svg.getBoundingClientRect();
}

function createMutationTracker(target: Node): { stop(): DomMutationCounts } {
  let addedNodes = 0;
  let removedNodes = 0;
  let attributeMutations = 0;
  let characterDataMutations = 0;

  const consumeRecords = (records: MutationRecord[]) => {
    for (const record of records) {
      if (record.type === 'childList') {
        addedNodes += record.addedNodes.length;
        removedNodes += record.removedNodes.length;
      } else if (record.type === 'attributes') {
        attributeMutations += 1;
      } else if (record.type === 'characterData') {
        characterDataMutations += 1;
      }
    }
  };

  const observer = new MutationObserver(consumeRecords);
  observer.observe(target, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });

  return {
    stop(): DomMutationCounts {
      consumeRecords(observer.takeRecords());
      observer.disconnect();
      const domNodeCount =
        target instanceof Element ? target.querySelectorAll('*').length + 1 : document.querySelectorAll('*').length;
      return {
        addedNodes,
        removedNodes,
        attributeMutations,
        characterDataMutations,
        totalMutations: addedNodes + removedNodes + attributeMutations + characterDataMutations,
        domNodeCount,
      };
    },
  };
}

async function createBrowserCanvasRuntime(
  target: SVGSVGElement,
  fixture?: BenchmarkGraphFixture,
): Promise<BrowserCanvasRuntime> {
  const faults: unknown[] = [];
  const host = createPluginHost({
    diagnostics: {
      faultReporter(fault) {
        faults.push(fault.error);
      },
    },
  });

  let commands: CommandService | undefined;
  let history: HistoryService | undefined;
  let historyGroup: HistoryGroupService | undefined;
  let kernel: KernelService | undefined;
  let ports: PortService | undefined;
  let renderer: RendererService | undefined;
  let session: SessionService | undefined;

  const basicCanvasPlugin = createBasicCanvasPlugin(createSvgRenderer, {
    history: { maxEntries: 200 },
  });
  const portsPlugin = createPortContributionPlugin({
    id: 'nodebraid.benchmarks.browser.step-ports',
    definePorts: defineBenchmarkNodePorts,
  });
  const consumerPlugin = definePlugin({
    name: 'nodebraid.benchmarks.browser.consumer',
    requires: {
      commands: commandService,
      history: historyService,
      historyGroup: historyGroupService,
      kernel: kernelService,
      ports: portService,
      renderer: rendererService,
      session: sessionService,
    },
    setup(context) {
      commands = context.services.commands;
      history = context.services.history;
      historyGroup = context.services.historyGroup;
      kernel = context.services.kernel;
      ports = context.services.ports;
      renderer = context.services.renderer;
      session = context.services.session;
    },
  });

  const composition = host.install(basicCanvasPlugin, {
    target,
    connectionAnchorHitTolerance: 12,
    edges: benchmarkSvgEdgesConfig,
  });
  const installations = [composition, host.install(portsPlugin), host.install(consumerPlugin)];

  await Promise.all(installations.map((installation) => installation.whenActive()));
  assertCondition(
    commands && history && historyGroup && kernel && ports && renderer && session,
    'Expected all Browser Canvas Runtime services to activate.',
  );

  if (fixture) {
    const commit = kernel.transact((transaction) => {
      for (const node of fixture.nodes) transaction.nodes.add(node);
      for (const edge of fixture.edges) transaction.edges.add(edge);
    });
    assertCondition(commit !== null, 'Expected initial graph population commit.');
    flushSvgLayout(target);
  }

  return {
    commands,
    history,
    historyGroup,
    kernel,
    ports,
    renderer,
    session,
    faults,
    async dispose() {
      // Dispose the Canvas Composition (and its Renderer) before sibling port contributions unwind during host.dispose().
      await composition.dispose();
      await host.dispose();
      assertCondition(faults.length === 0, `Unexpected browser runtime fault: ${String(faults[0])}`);
    },
  };
}

interface ActiveScenarioController {
  readonly operationsPerSample: number;
  readonly dragPlan?: PreparedBrowserScenario['dragPlan'];
  readonly mutationTarget: () => Node;
  runSample(iteration: number): Promise<BrowserSampleOutput>;
  afterSample?(iteration: number): Promise<void>;
  beginDragObservation?(): ReturnType<BrowserPerfBridge['beginDragObservation']>;
  finishDragObservation?(
    expectedFrames: number,
    stepX: number,
    stepY: number,
  ): ReturnType<BrowserPerfBridge['finishDragObservation']>;
  dispose(): Promise<void>;
}

const BROWSER_SCENARIO_METADATA: readonly BrowserScenarioMetadata[] = Object.freeze([
  {
    id: 'svg-initial-reset',
    description: 'Initial SVG Renderer mount + updateDocument(reset) + updateSession through synchronous layout',
    mode: 'in-page',
  },
  {
    id: 'svg-single-node-commit',
    description: 'Steady-state single-node moveNodesCommand commits projected into SVG DOM',
    mode: 'in-page',
  },
  {
    id: 'svg-drag-frames',
    description: 'Real CDP pointer drag across multi-frame node-drag previews and final commit on SVG Renderer',
    mode: 'cdp-drag',
  },
  {
    id: 'svg-multi-node-drag',
    description: 'Real CDP pointer drag moving a multi-node selection and incident/internal edges on SVG Renderer',
    mode: 'cdp-drag',
  },
  {
    id: 'svg-multi-node-mixed-commit',
    description:
      'Multi-node mixed SVG commits: batch add/connect/data-update, multi-node move, cascade deleteSelection, and undo',
    mode: 'in-page',
  },
  {
    id: 'svg-viewport-pan-zoom',
    description: 'Consecutive Session viewport pan and zoom projections onto SVG DOM',
    mode: 'in-page',
  },
  {
    id: 'svg-hit-test-sweep',
    description: 'Batched hitTest sampling across visible nodes, ports, routed edges, and canvas background',
    mode: 'in-page',
  },
  {
    id: 'react-mount-and-commit',
    description: 'React Adapter useRuntimeMount + useKernelView/Session/History selectors across mount and commits',
    mode: 'in-page',
  },
]);

async function prepareSvgInitialReset(
  _tier: PerfTier,
  nodeCount: number,
  edgeCount: number,
): Promise<ActiveScenarioController> {
  const fixture = createBenchmarkGraph(nodeCount, edgeCount);
  const noopProjectionSnapshot: RendererProjectionSnapshot = Object.freeze({
    viewport: Object.freeze({ x: 0, y: 0, zoom: 1 }),
    targetSize: Object.freeze({ width: STAGE_WIDTH, height: STAGE_HEIGHT }),
    visibleWorldRect: Object.freeze({ x: 0, y: 0, width: STAGE_WIDTH, height: STAGE_HEIGHT }),
    documentRevision: 0,
    interactive: false,
  });
  const noopFactory = (): CanvasRenderer => ({
    updateDocument() {},
    updateSession() {},
    updateInteraction() {},
    getProjectionSnapshot() {
      return noopProjectionSnapshot;
    },
    subscribeProjection() {
      return () => {};
    },
    resolveOverlayGeometry() {
      return null;
    },
    subscribeInput() {
      return () => {};
    },
    hitTest() {
      return null;
    },
    capturePointer() {},
    releasePointer() {},
    focus() {},
    dispose() {
      return Promise.resolve();
    },
  });

  const sourceHost = createPluginHost();
  let kernel: KernelService | undefined;
  let ports: PortService | undefined;
  let session: SessionService | undefined;
  const setupInstallations = [
    sourceHost.install(createBasicCanvasPlugin(noopFactory), undefined),
    sourceHost.install(
      createPortContributionPlugin({
        id: 'nodebraid.benchmarks.browser.reset-source-ports',
        definePorts: defineBenchmarkNodePorts,
      }),
    ),
    sourceHost.install(
      definePlugin({
        name: 'nodebraid.benchmarks.browser.reset-source-consumer',
        requires: { kernel: kernelService, ports: portService, session: sessionService },
        setup(ctx) {
          kernel = ctx.services.kernel;
          ports = ctx.services.ports;
          session = ctx.services.session;
        },
      }),
    ),
  ];
  await Promise.all(setupInstallations.map((item) => item.whenActive()));
  assertCondition(kernel && ports && session, 'Expected source services for svg-initial-reset.');

  kernel.transact((transaction) => {
    for (const node of fixture.nodes) transaction.nodes.add(node);
    for (const edge of fixture.edges) transaction.edges.add(edge);
  });
  const initialView = kernel.read();
  const initialPorts = ports.snapshot(initialView.snapshot);
  const initialSession = session.getSnapshot();

  let activeRenderer: CanvasRenderer | null = null;
  let activeSvg: SVGSVGElement | null = null;

  return {
    operationsPerSample: 1,
    mutationTarget: () => getStageElement(),
    async runSample() {
      const svg = createStageSvg();
      activeSvg = svg;
      const startedAt = performance.now();
      const renderer = createSvgRenderer({
        target: svg,
        connectionAnchorHitTolerance: 12,
        edges: benchmarkSvgEdgesConfig,
      });
      activeRenderer = renderer;
      renderer.updateDocument({ type: 'reset', view: initialView, ports: initialPorts });
      renderer.updateSession(initialSession);
      flushSvgLayout(svg);
      const elapsedMs = performance.now() - startedAt;

      const renderedNodes = svg.querySelectorAll('[data-nodebraid-node-id]').length;
      const renderedEdges = svg.querySelectorAll('[data-nodebraid-edge-id]').length;
      assertCondition(
        renderedNodes === fixture.nodeCount,
        `Expected ${fixture.nodeCount} SVG nodes, got ${renderedNodes}.`,
      );
      assertCondition(
        renderedEdges === fixture.edgeCount,
        `Expected ${fixture.edgeCount} SVG edges, got ${renderedEdges}.`,
      );
      return {
        elapsedMs,
        counters: {
          renderedNodes,
          renderedEdges,
          domElements: svg.querySelectorAll('*').length,
        },
      };
    },
    async afterSample() {
      if (activeRenderer) {
        const toDispose = activeRenderer;
        activeRenderer = null;
        await toDispose.dispose();
      }
      if (activeSvg) {
        activeSvg.remove();
        activeSvg = null;
      }
    },
    async dispose() {
      if (activeRenderer) {
        const toDispose = activeRenderer;
        activeRenderer = null;
        await toDispose.dispose();
      }
      getStageElement().replaceChildren();
      await sourceHost.dispose();
    },
  };
}

async function prepareSvgSingleNodeCommit(
  tier: PerfTier,
  nodeCount: number,
  edgeCount: number,
): Promise<ActiveScenarioController> {
  const fixture = createBenchmarkGraph(nodeCount, edgeCount);
  const svg = createStageSvg();
  const runtime = await createBrowserCanvasRuntime(svg, fixture);
  const commitsPerSample = tier === 'smoke' || tier === 'large' || tier === 'xlarge' ? 2 : tier === 'medium' ? 4 : 6;
  const targetId = fixture.focalNodeId;

  return {
    operationsPerSample: commitsPerSample,
    mutationTarget: () => svg,
    async runSample() {
      const startRevision = runtime.kernel.read().snapshot.revision;
      const startedAt = performance.now();
      for (let step = 0; step < commitsPerSample; step += 1) {
        const node = runtime.kernel.read().query.getNode(targetId);
        assertCondition(node !== undefined, 'Expected focal node to exist.');
        const direction = step % 2 === 0 ? 1 : -1;
        const commit = await runtime.commands.execute(moveNodesCommand, {
          moves: [
            {
              nodeId: targetId,
              basePosition: node.position,
              position: { x: node.position.x + direction * 24, y: node.position.y + direction * 12 },
            },
          ],
        });
        assertCondition(commit !== null, 'Expected single-node move commit.');
        runtime.historyGroup.seal();
        flushSvgLayout(svg);
      }
      const elapsedMs = performance.now() - startedAt;

      const revisionDelta = runtime.kernel.read().snapshot.revision - startRevision;
      assertCondition(
        revisionDelta === commitsPerSample,
        `Expected ${commitsPerSample} commits, got ${revisionDelta}.`,
      );
      const nodeElement = svg.querySelector(`[data-nodebraid-node-id="${targetId}"]`);
      assertCondition(nodeElement !== null, 'Expected focal SVG node element to remain mounted.');
      return {
        elapsedMs,
        counters: {
          commits: revisionDelta,
          domElements: svg.querySelectorAll('*').length,
        },
      };
    },
    async dispose() {
      await runtime.dispose();
      getStageElement().replaceChildren();
    },
  };
}

async function prepareSvgDragFrames(
  tier: PerfTier,
  nodeCount: number,
  edgeCount: number,
  multiNode = false,
): Promise<ActiveScenarioController> {
  const fixture = createBenchmarkGraph(nodeCount, edgeCount);
  const svg = createStageSvg();
  const runtime = await createBrowserCanvasRuntime(svg, fixture);
  const frames = tier === 'smoke' ? 3 : tier === 'large' || tier === 'xlarge' ? 4 : tier === 'medium' ? 8 : 12;
  const stepX = 8;
  const stepY = 4;
  const targetId = fixture.focalNodeId;
  const selectionCount = tier === 'smoke' ? 4 : Math.max(4, Math.floor(nodeCount * 0.15));
  const draggedNodeIds: readonly NodeId[] = multiNode
    ? selectConnectedSlice(fixture, selectionCount).nodeIds
    : [targetId];
  assertCondition(
    draggedNodeIds.includes(targetId),
    'Expected focal node to be included in multi-node drag selection.',
  );

  if (multiNode) {
    runtime.session.setSelection({ nodeIds: draggedNodeIds, edgeIds: [] });
    flushSvgLayout(svg);
  }

  let dragStartRevision = 0;
  let dragStartPositions = new Map<NodeId, Readonly<{ x: number; y: number }>>();

  const getStartScreenCenter = () => {
    const node = runtime.kernel.read().query.getNode(targetId);
    assertCondition(node !== undefined && node.size !== undefined, 'Expected sized focal node for drag.');
    const rect = svg.getBoundingClientRect();
    const startX = rect.left + node.position.x + node.size.width / 2;
    const startY = rect.top + node.position.y + node.size.height / 2;
    assertCondition(
      startX > rect.left &&
        startX < rect.right - frames * stepX &&
        startY > rect.top &&
        startY < rect.bottom - frames * stepY,
      `Focal node drag path (${startX},${startY}) must stay within SVG viewport.`,
    );
    return { startX, startY, node };
  };

  const initialCenter = getStartScreenCenter();

  return {
    operationsPerSample: frames,
    dragPlan: {
      startX: initialCenter.startX,
      startY: initialCenter.startY,
      stepX,
      stepY,
      frames,
    },
    mutationTarget: () => svg,
    async runSample() {
      throw new Error('SVG drag benchmarks are driven via CDP Input.dispatchMouseEvent from browser/runner.ts.');
    },
    beginDragObservation() {
      const { startX, startY, node } = getStartScreenCenter();
      const view = runtime.kernel.read();
      dragStartRevision = view.snapshot.revision;
      dragStartPositions = new Map();
      for (const id of draggedNodeIds) {
        const current = view.query.getNode(id);
        assertCondition(current !== undefined, `Expected dragged node "${id}" to exist.`);
        dragStartPositions.set(id, { x: current.position.x, y: current.position.y });
      }
      return {
        startX,
        startY,
        stepX,
        stepY,
        frames,
        beforeRevision: dragStartRevision,
        beforeX: node.position.x,
        beforeY: node.position.y,
      };
    },
    async finishDragObservation(expectedFrames, dx, dy) {
      // Command execution on pointerup resolves asynchronously on microtasks; wait via observeCommits instead of timer polling.
      if (runtime.kernel.read().snapshot.revision === dragStartRevision) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            stop();
            reject(new Error('Timed out waiting for node-drag pointerup commit.'));
          }, 60_000);
          const stop = runtime.kernel.observeCommits(() => {
            if (runtime.kernel.read().snapshot.revision !== dragStartRevision) {
              clearTimeout(timer);
              stop();
              resolve();
            }
          });
          if (runtime.kernel.read().snapshot.revision !== dragStartRevision) {
            clearTimeout(timer);
            stop();
            resolve();
          }
        });
      }
      flushSvgLayout(svg);
      const afterView = runtime.kernel.read();
      const revisionDelta = afterView.snapshot.revision - dragStartRevision;
      assertCondition(
        revisionDelta === 1,
        `Expected drag release to commit once, got revision delta ${revisionDelta}.`,
      );
      const expectedDx = expectedFrames * dx;
      const expectedDy = expectedFrames * dy;
      for (const id of draggedNodeIds) {
        const afterNode = afterView.query.getNode(id);
        const startPos = dragStartPositions.get(id);
        assertCondition(afterNode !== undefined && startPos !== undefined, `Expected dragged node "${id}" after drag.`);
        const movedX = Math.round(afterNode.position.x - startPos.x);
        const movedY = Math.round(afterNode.position.y - startPos.y);
        assertCondition(
          Math.abs(movedX - expectedDx) <= 1 && Math.abs(movedY - expectedDy) <= 1,
          `Expected dragged delta (${expectedDx}, ${expectedDy}) for "${id}", observed (${movedX}, ${movedY}).`,
        );
      }
      return {
        counters: {
          draggedNodes: draggedNodeIds.length,
          frames: expectedFrames,
          commitRevisionDelta: revisionDelta,
          movedX: expectedDx,
          movedY: expectedDy,
          domElements: svg.querySelectorAll('*').length,
        },
      };
    },
    async afterSample() {
      await runtime.commands.execute(undoCommand, undefined);
      if (multiNode) {
        runtime.session.setSelection({ nodeIds: draggedNodeIds, edgeIds: [] });
      } else {
        runtime.session.clearSelection();
      }
      flushSvgLayout(svg);
    },
    async dispose() {
      await runtime.dispose();
      getStageElement().replaceChildren();
    },
  };
}

async function prepareSvgMultiNodeMixedCommit(
  tier: PerfTier,
  nodeCount: number,
  edgeCount: number,
): Promise<ActiveScenarioController> {
  const fixture = createBenchmarkGraph(nodeCount, edgeCount);
  const svg = createStageSvg();
  const runtime = await createBrowserCanvasRuntime(svg, fixture);

  const moveCount = Math.min(fixture.nodeCount, tier === 'smoke' ? 4 : Math.max(4, Math.floor(nodeCount * 0.15)));
  const authorCount = Math.min(moveCount - 1, tier === 'smoke' ? 2 : Math.max(2, Math.floor(nodeCount * 0.05)));
  const existingMoveIds = fixture.nodes.slice(0, moveCount - authorCount).map((node) => node.id);
  const existingTargetIds = fixture.nodes.slice(0, authorCount).map((node) => node.id);
  let batchSequence = 1;
  let moveForward = true;

  return {
    operationsPerSample: 4,
    mutationTarget: () => svg,
    async runSample() {
      const batch = batchSequence++;
      const direction = moveForward ? 1 : -1;
      moveForward = !moveForward;

      const startRevision = runtime.kernel.read().snapshot.revision;
      const addedNodeIds = Array.from({ length: authorCount }, (_, idx) => nodeId(`svg-mix-n-${batch}-${idx + 1}`));

      const startedAt = performance.now();

      // 1. Atomic mixed batch: add M nodes + add M routed port edges + update M existing nodes' data.
      const mixedCommit = runtime.kernel.transact((transaction) => {
        for (let idx = 0; idx < authorCount; idx += 1) {
          const targetNodeId = existingTargetIds[idx]!;
          const existingNode = transaction.query.getNode(targetNodeId);
          assertCondition(existingNode !== undefined, 'Expected target node for mixed SVG batch.');
          const existingData = existingNode.data as BenchmarkNodeData;
          transaction.nodes.replace(targetNodeId, {
            ...existingNode,
            data: Object.freeze({ ...existingData, weight: existingData.weight + 1 }),
          });

          const newNodeId = addedNodeIds[idx]!;
          const col = idx % 10;
          const row = Math.floor(idx / 10);
          transaction.nodes.add({
            id: newNodeId,
            type: 'step',
            position: { x: 80 + col * 180, y: 520 + row * 120 + (batch % 3) * 16 },
            size: BENCHMARK_NODE_SIZE,
            data: Object.freeze({
              label: `Mix ${batch}-${idx + 1}`,
              stage: 'stage-mix',
              weight: batch,
              tags: Object.freeze(['workflow', 'mixed']),
            }),
          });
          transaction.edges.add({
            id: edgeId(`svg-mix-e-${batch}-${idx + 1}`),
            type: idx % 2 === 0 ? 'sequence' : 'branch',
            source: { nodeId: newNodeId, portId: 'out' },
            target: { nodeId: targetNodeId, portId: 'in' },
            data: idx % 2 === 0 ? Object.freeze({ label: `M${idx + 1}` }) : null,
          });
        }
      });
      assertCondition(mixedCommit !== null, 'Expected mixed SVG batch commit.');
      runtime.historyGroup.seal();
      flushSvgLayout(svg);

      // 2. Multi-node batch move across existing and newly added nodes (canonical Node ID order required).
      const afterMixed = runtime.kernel.read();
      const moveTargets = [...existingMoveIds, ...addedNodeIds].sort((left, right) =>
        left < right ? -1 : left > right ? 1 : 0,
      );
      const moves = moveTargets.map((id) => {
        const current = afterMixed.query.getNode(id);
        assertCondition(current !== undefined, `Expected node "${id}" before multi-node SVG move.`);
        return {
          nodeId: id,
          basePosition: current.position,
          position: {
            x: current.position.x + direction * 24,
            y: current.position.y + direction * 12,
          },
        };
      });
      const moveCommit = await runtime.commands.execute(moveNodesCommand, { moves });
      assertCondition(moveCommit !== null, 'Expected multi-node SVG move commit.');
      runtime.historyGroup.seal();
      flushSvgLayout(svg);

      // 3. Multi-node cascade deleteSelectionCommand removing all M new nodes + their M incident edges.
      runtime.session.setSelection({ nodeIds: addedNodeIds, edgeIds: [] });
      const deleteEvidence = runtime.kernel.read().snapshot;
      const deleteCommit = await runtime.commands.execute(deleteSelectionCommand, {
        selection: runtime.session.getSnapshot().selection,
        evidence: deleteEvidence,
      });
      assertCondition(deleteCommit !== null, 'Expected multi-node SVG deleteSelection commit.');
      runtime.historyGroup.seal();
      flushSvgLayout(svg);

      // 4. Multi-node undo restoring the M deleted nodes & M routed edges into SVG DOM.
      const undoCommit = await runtime.commands.execute(undoCommand, undefined);
      assertCondition(undoCommit !== null, 'Expected multi-node SVG undo commit.');
      flushSvgLayout(svg);

      const elapsedMs = performance.now() - startedAt;

      const afterUndo = runtime.kernel.read().snapshot;
      const revisionDelta = afterUndo.revision - startRevision;
      assertCondition(revisionDelta === 4, `Expected 4 mixed SVG commits, got ${revisionDelta}.`);
      const renderedNodes = svg.querySelectorAll('[data-nodebraid-node-id]').length;
      const renderedEdges = svg.querySelectorAll('[data-nodebraid-edge-id]').length;
      assertCondition(
        renderedNodes === fixture.nodeCount + authorCount,
        `Expected ${fixture.nodeCount + authorCount} rendered SVG nodes after undo, got ${renderedNodes}.`,
      );
      assertCondition(
        renderedEdges === fixture.edgeCount + authorCount,
        `Expected ${fixture.edgeCount + authorCount} rendered SVG edges after undo, got ${renderedEdges}.`,
      );

      return {
        elapsedMs,
        counters: {
          movedNodes: moveTargets.length,
          authoredNodes: authorCount,
          authoredEdges: authorCount,
          commits: revisionDelta,
          domElements: svg.querySelectorAll('*').length,
        },
      };
    },
    async afterSample() {
      await runtime.commands.execute(redoCommand, undefined);
      runtime.session.clearSelection();
      flushSvgLayout(svg);
      const renderedNodes = svg.querySelectorAll('[data-nodebraid-node-id]').length;
      const renderedEdges = svg.querySelectorAll('[data-nodebraid-edge-id]').length;
      assertCondition(
        renderedNodes === fixture.nodeCount && renderedEdges === fixture.edgeCount,
        `Expected SVG DOM restored to ${fixture.nodeCount}N/${fixture.edgeCount}E, got ${renderedNodes}N/${renderedEdges}E.`,
      );
    },
    async dispose() {
      await runtime.dispose();
      getStageElement().replaceChildren();
    },
  };
}

async function prepareSvgViewportPanZoom(
  tier: PerfTier,
  nodeCount: number,
  edgeCount: number,
): Promise<ActiveScenarioController> {
  const fixture = createBenchmarkGraph(nodeCount, edgeCount);
  const svg = createStageSvg();
  const runtime = await createBrowserCanvasRuntime(svg, fixture);
  const steps = tier === 'smoke' ? 3 : 12;

  return {
    operationsPerSample: steps,
    mutationTarget: () => svg,
    async runSample() {
      const startedAt = performance.now();
      let lastViewport = { x: 0, y: 0, zoom: 1 };
      for (let i = 1; i <= steps; i += 1) {
        const zoom = i % 2 === 0 ? 1 + (i % 4) * 0.15 : 0.75 + (i % 3) * 0.1;
        lastViewport = { x: -i * 18, y: -i * 10, zoom };
        runtime.session.setViewport(lastViewport);
        flushSvgLayout(svg);
      }
      const elapsedMs = performance.now() - startedAt;

      const currentViewport = runtime.session.getSnapshot().viewport;
      assertCondition(
        currentViewport.x === lastViewport.x &&
          currentViewport.y === lastViewport.y &&
          currentViewport.zoom === lastViewport.zoom,
        'Expected Session viewport snapshot to match final pan/zoom transition.',
      );
      return {
        elapsedMs,
        counters: {
          viewportSteps: steps,
          finalZoom: currentViewport.zoom,
          domElements: svg.querySelectorAll('*').length,
        },
      };
    },
    async afterSample() {
      runtime.session.setViewport({ x: 0, y: 0, zoom: 1 });
      flushSvgLayout(svg);
    },
    async dispose() {
      await runtime.dispose();
      getStageElement().replaceChildren();
    },
  };
}

async function prepareSvgHitTestSweep(
  tier: PerfTier,
  nodeCount: number,
  edgeCount: number,
): Promise<ActiveScenarioController> {
  const fixture = createBenchmarkGraph(nodeCount, edgeCount);
  const svg = createStageSvg();
  const runtime = await createBrowserCanvasRuntime(svg, fixture);
  runtime.session.setViewport({ x: 0, y: 0, zoom: 1 });
  flushSvgLayout(svg);

  const probeCount = tier === 'smoke' ? 16 : 64;

  // Build deterministic probes strictly inside the visible 1280x800 SVG viewport across all 4 target kinds.
  const nodeProbes: ScreenPoint[] = [];
  const portProbes: ScreenPoint[] = [];
  for (const node of fixture.nodes) {
    const size = node.size!;
    const cx = node.position.x + size.width / 2;
    const cy = node.position.y + size.height / 2;
    if (cx > 20 && cx < STAGE_WIDTH - 20 && cy > 20 && cy < STAGE_HEIGHT - 20) {
      nodeProbes.push({ x: cx, y: cy });
      portProbes.push({ x: node.position.x + size.width, y: cy });
      if (nodeProbes.length >= 16) break;
    }
  }

  const edgeProbes: ScreenPoint[] = [];
  for (const pathElement of Array.from(svg.querySelectorAll<SVGPathElement>('[data-nodebraid-edge-path]'))) {
    const totalLength = pathElement.getTotalLength();
    if (!Number.isFinite(totalLength) || totalLength <= 4) continue;
    const mid = pathElement.getPointAtLength(totalLength / 2);
    if (mid.x > 10 && mid.x < STAGE_WIDTH - 10 && mid.y > 10 && mid.y < STAGE_HEIGHT - 10) {
      const hit = runtime.renderer.hitTest({ x: mid.x, y: mid.y });
      if (hit?.type === 'edge') {
        edgeProbes.push({ x: mid.x, y: mid.y });
        if (edgeProbes.length >= 16) break;
      }
    }
  }

  const canvasProbes: ScreenPoint[] = [
    { x: 10, y: 10 },
    { x: 24, y: 24 },
    { x: 12, y: 40 },
    { x: 40, y: 12 },
  ];

  assertCondition(nodeProbes.length > 0, 'Expected visible node hit-test probes.');
  assertCondition(portProbes.length > 0, 'Expected visible port hit-test probes.');
  assertCondition(edgeProbes.length > 0, 'Expected visible routed edge hit-test probes.');

  const probes: ScreenPoint[] = [];
  for (let i = 0; i < probeCount; i += 1) {
    const bucket = i % 4;
    if (bucket === 0) probes.push(nodeProbes[Math.floor(i / 4) % nodeProbes.length]!);
    else if (bucket === 1) probes.push(portProbes[Math.floor(i / 4) % portProbes.length]!);
    else if (bucket === 2) probes.push(edgeProbes[Math.floor(i / 4) % edgeProbes.length]!);
    else probes.push(canvasProbes[Math.floor(i / 4) % canvasProbes.length]!);
  }

  return {
    operationsPerSample: probes.length,
    mutationTarget: () => svg,
    async runSample() {
      let nodeHits = 0;
      let portHits = 0;
      let edgeHits = 0;
      let canvasHits = 0;
      let otherHits = 0;

      const startedAt = performance.now();
      for (const probe of probes) {
        const result = runtime.renderer.hitTest(probe);
        if (result?.type === 'node') nodeHits += 1;
        else if (result?.type === 'port') portHits += 1;
        else if (result?.type === 'edge') edgeHits += 1;
        else if (result?.type === 'canvas') canvasHits += 1;
        else otherHits += 1;
      }
      const elapsedMs = performance.now() - startedAt;

      assertCondition(nodeHits > 0, 'Expected hitTest sweep to hit at least one node.');
      assertCondition(portHits > 0, 'Expected hitTest sweep to hit at least one port.');
      assertCondition(edgeHits > 0, 'Expected hitTest sweep to hit at least one edge.');
      assertCondition(canvasHits > 0, 'Expected hitTest sweep to hit empty canvas.');
      assertCondition(
        nodeHits + portHits + edgeHits + canvasHits + otherHits === probes.length,
        'Expected every hitTest probe to be accounted for.',
      );

      return {
        elapsedMs,
        counters: {
          probes: probes.length,
          nodeHits,
          portHits,
          edgeHits,
          canvasHits,
        },
      };
    },
    async dispose() {
      await runtime.dispose();
      getStageElement().replaceChildren();
    },
  };
}

interface ReactHarnessMetrics {
  focalRenders: number;
  unrelatedRenders: number;
  lastRevision: number;
  readyRuntime: BrowserCanvasRuntime | null;
  failures: RuntimeMountFailure[];
  notifyRevision?: (revision: number) => void;
  notifyReady?: (runtime: BrowserCanvasRuntime) => void;
  notifyFailure?: (error: unknown) => void;
  notifyDisposed?: () => void;
}

function FocalNodeBadge(props: {
  readonly kernel: KernelService;
  readonly nodeId: NodeId;
  readonly metrics: ReactHarnessMetrics;
}) {
  const position = useKernelView(
    props.kernel,
    useCallback((view) => view.query.getNode(props.nodeId)?.position ?? null, [props.nodeId]),
  );
  const revision = useKernelView(
    props.kernel,
    useCallback((view) => view.snapshot.revision, []),
  );
  props.metrics.focalRenders += 1;
  useEffect(() => {
    props.metrics.lastRevision = revision;
    props.metrics.notifyRevision?.(revision);
  }, [props.metrics, revision]);

  return <span data-testid="focal-pos">{position ? `${position.x},${position.y}@r${revision}` : 'missing'}</span>;
}

function UnrelatedNodeBadge(props: {
  readonly kernel: KernelService;
  readonly nodeId: NodeId;
  readonly metrics: ReactHarnessMetrics;
}) {
  const position = useKernelView(
    props.kernel,
    useCallback((view) => view.query.getNode(props.nodeId)?.position ?? null, [props.nodeId]),
  );
  props.metrics.unrelatedRenders += 1;
  return <span data-testid="unrelated-pos">{position ? `${position.x},${position.y}` : 'missing'}</span>;
}

function SessionAndHistoryStatus(props: { readonly session: SessionService; readonly history: HistoryService }) {
  const selectedCount = useSessionSnapshot(
    props.session,
    useCallback((snapshot) => snapshot.selection.nodeIds.length, []),
  );
  const canUndo = useHistorySnapshot(
    props.history,
    useCallback((snapshot) => snapshot.canUndo, []),
  );
  return <span data-testid="status">{`${selectedCount}:${canUndo ? 'undo' : 'none'}`}</span>;
}

function ReactPerfHarness(props: { readonly fixture: BenchmarkGraphFixture; readonly metrics: ReactHarnessMetrics }) {
  const factory = useCallback(
    async (target: SVGSVGElement) => {
      const runtime = await createBrowserCanvasRuntime(target, props.fixture);
      const originalDispose = runtime.dispose;
      return {
        ...runtime,
        async dispose() {
          try {
            await originalDispose();
          } finally {
            props.metrics.notifyDisposed?.();
          }
        },
      };
    },
    [props.fixture, props.metrics],
  );
  const reportFailure = useCallback(
    (failure: RuntimeMountFailure) => {
      props.metrics.failures.push(failure);
      props.metrics.notifyFailure?.(failure.error);
    },
    [props.metrics],
  );
  const mount = useRuntimeMount(factory, reportFailure);
  const reportedRef = useRef(false);

  useEffect(() => {
    if (mount.snapshot.status === 'ready' && !reportedRef.current) {
      reportedRef.current = true;
      props.metrics.readyRuntime = mount.snapshot.runtime;
      props.metrics.notifyReady?.(mount.snapshot.runtime);
    }
  }, [mount.snapshot, props.metrics]);

  return (
    <div>
      <svg ref={mount.ref} width={STAGE_WIDTH} height={STAGE_HEIGHT} style={{ display: 'block' }} />
      {mount.snapshot.status === 'ready' ? (
        <div data-testid="hud">
          <FocalNodeBadge
            kernel={mount.snapshot.runtime.kernel}
            nodeId={props.fixture.focalNodeId}
            metrics={props.metrics}
          />
          <UnrelatedNodeBadge
            kernel={mount.snapshot.runtime.kernel}
            nodeId={props.fixture.secondaryNodeId}
            metrics={props.metrics}
          />
          <SessionAndHistoryStatus session={mount.snapshot.runtime.session} history={mount.snapshot.runtime.history} />
        </div>
      ) : null}
    </div>
  );
}

async function prepareReactMountAndCommit(
  tier: PerfTier,
  nodeCount: number,
  edgeCount: number,
): Promise<ActiveScenarioController> {
  const fixture = createBenchmarkGraph(nodeCount, edgeCount);
  const commitsPerSample = tier === 'smoke' || tier === 'large' || tier === 'xlarge' ? 2 : tier === 'medium' ? 4 : 6;
  const reactContainer = getReactRootElement();
  let activeRoot: Root | null = null;
  let activeRuntime: BrowserCanvasRuntime | null = null;
  let activeDisposed: Promise<void> | null = null;

  return {
    operationsPerSample: 1 + commitsPerSample,
    mutationTarget: () => reactContainer,
    async runSample() {
      getStageElement().replaceChildren();
      reactContainer.replaceChildren();
      const metrics: ReactHarnessMetrics = {
        focalRenders: 0,
        unrelatedRenders: 0,
        lastRevision: 0,
        readyRuntime: null,
        failures: [],
      };
      activeDisposed = new Promise<void>((resolve) => {
        metrics.notifyDisposed = resolve;
      });

      const readyPromise = new Promise<BrowserCanvasRuntime>((resolve, reject) => {
        metrics.notifyReady = resolve;
        metrics.notifyFailure = reject;
      });

      const waitForRevision = (expected: number): Promise<void> => {
        if (metrics.lastRevision >= expected) return Promise.resolve();
        return new Promise<void>((resolve) => {
          metrics.notifyRevision = (revision) => {
            if (revision >= expected) {
              metrics.notifyRevision = undefined;
              resolve();
            }
          };
        });
      };

      const startedAt = performance.now();
      const root = createRoot(reactContainer);
      activeRoot = root;
      root.render(<ReactPerfHarness fixture={fixture} metrics={metrics} />);

      const runtime = await readyPromise;
      activeRuntime = runtime;
      const svg = reactContainer.querySelector('svg');
      assertCondition(svg !== null, 'Expected mounted React SVG target.');
      flushSvgLayout(svg);

      const initialRevision = runtime.kernel.read().snapshot.revision;
      await waitForRevision(initialRevision);

      for (let step = 0; step < commitsPerSample; step += 1) {
        const node = runtime.kernel.read().query.getNode(fixture.focalNodeId);
        assertCondition(node !== undefined, 'Expected focal node in React runtime.');
        const direction = step % 2 === 0 ? 1 : -1;
        const commit = await runtime.commands.execute(moveNodesCommand, {
          moves: [
            {
              nodeId: fixture.focalNodeId,
              basePosition: node.position,
              position: { x: node.position.x + direction * 20, y: node.position.y + direction * 10 },
            },
          ],
        });
        assertCondition(commit !== null, 'Expected React single-node move commit.');
        runtime.historyGroup.seal();
        await waitForRevision(initialRevision + step + 1);
        flushSvgLayout(svg);
      }
      const elapsedMs = performance.now() - startedAt;

      const finalNode = runtime.kernel.read().query.getNode(fixture.focalNodeId)!;
      const focalText = reactContainer.querySelector('[data-testid="focal-pos"]')?.textContent ?? '';
      assertCondition(
        focalText === `${finalNode.position.x},${finalNode.position.y}@r${initialRevision + commitsPerSample}`,
        `Expected focal selector text to match final state, got "${focalText}".`,
      );
      assertCondition(
        metrics.failures.length === 0,
        `Unexpected React mount failure: ${String(metrics.failures[0]?.error)}`,
      );
      assertCondition(
        metrics.unrelatedRenders === 1,
        `Expected unrelated useKernelView selector to render once without spurious re-renders, got ${metrics.unrelatedRenders}.`,
      );
      assertCondition(
        metrics.focalRenders >= 1 + commitsPerSample,
        `Expected focal selector to re-render across commits, got ${metrics.focalRenders}.`,
      );

      return {
        elapsedMs,
        counters: {
          commits: commitsPerSample,
          focalRenders: metrics.focalRenders,
          unrelatedRenders: metrics.unrelatedRenders,
          domElements: reactContainer.querySelectorAll('*').length,
        },
      };
    },
    async afterSample() {
      if (activeRoot) {
        const rootToUnmount = activeRoot;
        const disposed = activeRuntime ? activeDisposed : null;
        activeRoot = null;
        activeDisposed = null;
        rootToUnmount.unmount();
        if (disposed) await disposed;
      }
      if (activeRuntime) {
        assertCondition(
          activeRuntime.faults.length === 0,
          `Unexpected React benchmark runtime fault: ${String(activeRuntime.faults[0])}`,
        );
        activeRuntime = null;
      }
      reactContainer.replaceChildren();
    },
    async dispose() {
      if (activeRoot) {
        const rootToUnmount = activeRoot;
        const disposed = activeRuntime ? activeDisposed : null;
        activeRoot = null;
        activeDisposed = null;
        rootToUnmount.unmount();
        if (disposed) await disposed;
      }
      activeRuntime = null;
      reactContainer.replaceChildren();
      getStageElement().replaceChildren();
    },
  };
}

let activeController: ActiveScenarioController | null = null;
let activeMutationTracker: { stop(): DomMutationCounts } | null = null;

async function disposeActiveController(): Promise<void> {
  if (activeMutationTracker) {
    activeMutationTracker.stop();
    activeMutationTracker = null;
  }
  if (activeController) {
    const controller = activeController;
    activeController = null;
    await controller.dispose();
  }
}

const perfBridge: BrowserPerfBridge = Object.freeze<BrowserPerfBridge>({
  scenarios: BROWSER_SCENARIO_METADATA,
  async prepare(scenarioId, tier, nodeCount, edgeCount) {
    await disposeActiveController();
    switch (scenarioId) {
      case 'svg-initial-reset':
        activeController = await prepareSvgInitialReset(tier, nodeCount, edgeCount);
        break;
      case 'svg-single-node-commit':
        activeController = await prepareSvgSingleNodeCommit(tier, nodeCount, edgeCount);
        break;
      case 'svg-drag-frames':
        activeController = await prepareSvgDragFrames(tier, nodeCount, edgeCount, false);
        break;
      case 'svg-multi-node-drag':
        activeController = await prepareSvgDragFrames(tier, nodeCount, edgeCount, true);
        break;
      case 'svg-multi-node-mixed-commit':
        activeController = await prepareSvgMultiNodeMixedCommit(tier, nodeCount, edgeCount);
        break;
      case 'svg-viewport-pan-zoom':
        activeController = await prepareSvgViewportPanZoom(tier, nodeCount, edgeCount);
        break;
      case 'svg-hit-test-sweep':
        activeController = await prepareSvgHitTestSweep(tier, nodeCount, edgeCount);
        break;
      case 'react-mount-and-commit':
        activeController = await prepareReactMountAndCommit(tier, nodeCount, edgeCount);
        break;
      default:
        throw new Error(`Unknown browser benchmark scenario: "${scenarioId}".`);
    }
    return {
      operationsPerSample: activeController.operationsPerSample,
      ...(activeController.dragPlan === undefined ? {} : { dragPlan: activeController.dragPlan }),
    };
  },
  async runSample(iteration) {
    assertCondition(activeController !== null, 'No active browser benchmark scenario.');
    return activeController.runSample(iteration);
  },
  async afterSample(iteration) {
    assertCondition(activeController !== null, 'No active browser benchmark scenario.');
    if (activeController.afterSample) {
      await activeController.afterSample(iteration);
    }
  },
  async measureMutations() {
    assertCondition(activeController !== null, 'No active browser benchmark scenario.');
    const tracker = createMutationTracker(activeController.mutationTarget());
    try {
      await activeController.runSample(-999);
      const counts = tracker.stop();
      if (activeController.afterSample) {
        await activeController.afterSample(-999);
      }
      return counts;
    } catch (error) {
      tracker.stop();
      throw error;
    }
  },
  beginDragObservation() {
    assertCondition(activeController?.beginDragObservation !== undefined, 'Active scenario does not support drag.');
    return activeController.beginDragObservation();
  },
  flushLayout() {
    const svg = getStageElement().querySelector('svg') ?? getReactRootElement().querySelector('svg');
    if (svg) flushSvgLayout(svg);
  },
  finishDragObservation(expectedFrames, stepX, stepY) {
    assertCondition(activeController?.finishDragObservation !== undefined, 'Active scenario does not support drag.');
    return activeController.finishDragObservation(expectedFrames, stepX, stepY);
  },
  startMutationWatch() {
    assertCondition(activeController !== null, 'No active browser benchmark scenario.');
    if (activeMutationTracker) activeMutationTracker.stop();
    activeMutationTracker = createMutationTracker(activeController.mutationTarget());
  },
  stopMutationWatch() {
    assertCondition(activeMutationTracker !== null, 'No active mutation watcher.');
    const tracker = activeMutationTracker;
    activeMutationTracker = null;
    return tracker.stop();
  },
  dispose: disposeActiveController,
});

globalThis.__nodebraidPerf = perfBridge;
