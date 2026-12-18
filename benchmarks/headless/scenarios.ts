import assert from 'node:assert/strict';

import {
  commandService,
  copySelectionToClipboardCommand,
  createBasicCanvasPlugin,
  createClipboardPlugin,
  createDuplicateSelectionPlugin,
  createLayoutPlugin,
  createPluginHost,
  createPortContributionPlugin,
  defineCommand,
  definePlugin,
  deleteSelectionCommand,
  deserializeCanvasDocument,
  duplicateSelectionCommand,
  edgeId,
  historyGroupService,
  historyService,
  kernelService,
  moveNodesCommand,
  nodeId,
  pasteClipboardCommand,
  portService,
  redoCommand,
  serializeCanvasDocument,
  sessionService,
  undoCommand,
  updateNodeDataCommand,
  type CanvasRenderer,
  type ClipboardTextTransport,
  type CommandService,
  type HistoryGroupService,
  type HistoryService,
  type KernelService,
  type LayoutCommandInput,
  type LayoutCommandResult,
  type PortService,
  type RendererProjectionSnapshot,
  type SessionService,
} from '@nodebraid/core';
import { dagreLayoutEngine, type DagreLayoutConfig } from '@nodebraid/layout-dagre';
import { elkLayoutEngine, type ElkLayoutConfig } from '@nodebraid/layout-elk';

import type { PerfTier, TierGraphSpec } from '../contracts';
import {
  BENCHMARK_NODE_SIZE,
  benchmarkDocumentDataCodec,
  benchmarkFragmentTextCodec,
  createBenchmarkGraph,
  defineBenchmarkNodePorts,
  selectConnectedSlice,
  type BenchmarkGraphFixture,
  type BenchmarkNodeData,
} from '../graph-fixtures';

const dagreLayoutCommand = defineCommand<LayoutCommandInput<DagreLayoutConfig>, LayoutCommandResult>(
  'nodebraid.benchmarks.layout.dagre',
);
const elkLayoutCommand = defineCommand<LayoutCommandInput<ElkLayoutConfig>, LayoutCommandResult>(
  'nodebraid.benchmarks.layout.elk',
);

export interface HeadlessStubCounters {
  resetCalls: number;
  commitCalls: number;
  sessionCalls: number;
  interactionCalls: number;
}

export interface HeadlessRuntimeHandle {
  readonly commands: CommandService;
  readonly history: HistoryService;
  readonly historyGroup: HistoryGroupService;
  readonly kernel: KernelService;
  readonly ports: PortService;
  readonly session: SessionService;
  readonly rendererCounters: HeadlessStubCounters;
  readonly clipboardBuffer: { text: string };
  readonly faults: unknown[];
  dispose(): Promise<void>;
}

export async function createHeadlessRuntime(options?: {
  readonly withLayout?: 'dagre' | 'elk';
  readonly withClipboardAndDuplicate?: boolean;
}): Promise<HeadlessRuntimeHandle> {
  const faults: unknown[] = [];
  const rendererCounters: HeadlessStubCounters = {
    resetCalls: 0,
    commitCalls: 0,
    sessionCalls: 0,
    interactionCalls: 0,
  };
  const clipboardBuffer = { text: '' };

  const host = createPluginHost({
    diagnostics: {
      faultReporter(fault) {
        faults.push(fault.error);
      },
    },
  });

  const defaultProjectionSnapshot: RendererProjectionSnapshot = Object.freeze({
    viewport: Object.freeze({ x: 0, y: 0, zoom: 1 }),
    targetSize: Object.freeze({ width: 1280, height: 800 }),
    visibleWorldRect: Object.freeze({ x: 0, y: 0, width: 1280, height: 800 }),
    documentRevision: 0,
    interactive: false,
  });

  const createHeadlessStubRenderer = (): CanvasRenderer => ({
    updateDocument(update) {
      if (update.type === 'reset') rendererCounters.resetCalls += 1;
      else rendererCounters.commitCalls += 1;
    },
    updateSession() {
      rendererCounters.sessionCalls += 1;
    },
    updateInteraction() {
      rendererCounters.interactionCalls += 1;
    },
    getProjectionSnapshot() {
      return defaultProjectionSnapshot;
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

  let commands: CommandService | undefined;
  let history: HistoryService | undefined;
  let historyGroup: HistoryGroupService | undefined;
  let kernel: KernelService | undefined;
  let ports: PortService | undefined;
  let session: SessionService | undefined;

  const basicCanvasPlugin = createBasicCanvasPlugin(createHeadlessStubRenderer, {
    history: { maxEntries: 500 },
  });
  const portsPlugin = createPortContributionPlugin({
    id: 'nodebraid.benchmarks.step-ports',
    definePorts: defineBenchmarkNodePorts,
  });
  const consumerPlugin = definePlugin({
    name: 'nodebraid.benchmarks.consumer',
    requires: {
      commands: commandService,
      history: historyService,
      historyGroup: historyGroupService,
      kernel: kernelService,
      ports: portService,
      session: sessionService,
    },
    setup(context) {
      commands = context.services.commands;
      history = context.services.history;
      historyGroup = context.services.historyGroup;
      kernel = context.services.kernel;
      ports = context.services.ports;
      session = context.services.session;
    },
  });

  const composition = host.install(basicCanvasPlugin, undefined);
  const installations = [composition, host.install(portsPlugin), host.install(consumerPlugin)];

  if (options?.withClipboardAndDuplicate) {
    let dupNodeSeq = 1;
    let dupEdgeSeq = 1;
    let clipNodeSeq = 1;
    let clipEdgeSeq = 1;
    const transport: ClipboardTextTransport = {
      readText(signal) {
        signal.throwIfAborted();
        return Promise.resolve(clipboardBuffer.text);
      },
      writeText(text, signal) {
        signal.throwIfAborted();
        clipboardBuffer.text = text;
        return Promise.resolve();
      },
    };
    installations.push(
      host.install(
        createDuplicateSelectionPlugin({
          materializeIds({ nodeIds, edgeIds }) {
            return {
              nodes: nodeIds.map((sourceId) => ({
                sourceId,
                duplicateId: nodeId(`dup-n-${dupNodeSeq++}`),
              })),
              edges: edgeIds.map((sourceId) => ({
                sourceId,
                duplicateId: edgeId(`dup-e-${dupEdgeSeq++}`),
              })),
            };
          },
        }),
      ),
      host.install(
        createClipboardPlugin({
          transport,
          codec: benchmarkFragmentTextCodec,
          materializeIds({ nodeIds, edgeIds }) {
            return {
              nodes: nodeIds.map((sourceId) => ({
                sourceId,
                materializedId: nodeId(`clip-n-${clipNodeSeq++}`),
              })),
              edges: edgeIds.map((sourceId) => ({
                sourceId,
                materializedId: edgeId(`clip-e-${clipEdgeSeq++}`),
              })),
            };
          },
        }),
      ),
    );
  }

  if (options?.withLayout === 'dagre') {
    installations.push(host.install(createLayoutPlugin({ engine: dagreLayoutEngine, command: dagreLayoutCommand })));
  } else if (options?.withLayout === 'elk') {
    installations.push(host.install(createLayoutPlugin({ engine: elkLayoutEngine, command: elkLayoutCommand })));
  }

  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!commands || !history || !historyGroup || !kernel || !ports || !session) {
    await host.dispose();
    throw new Error('Failed to activate all required headless benchmark runtime services.');
  }

  return {
    commands,
    history,
    historyGroup,
    kernel,
    ports,
    session,
    rendererCounters,
    clipboardBuffer,
    faults,
    async dispose() {
      await composition.dispose();
      await host.dispose();
      assert.equal(faults.length, 0, `Unexpected runtime faults during benchmark: ${String(faults[0])}`);
    },
  };
}

function populateGraph(kernel: KernelService, fixture: BenchmarkGraphFixture): void {
  const commit = kernel.transact((transaction) => {
    for (const node of fixture.nodes) transaction.nodes.add(node);
    for (const edge of fixture.edges) transaction.edges.add(edge);
  });
  assert.ok(commit, 'Expected bulk graph population to produce a Canvas Commit.');
}

export interface HeadlessScenarioRunOutput {
  readonly operationsPerSample: number;
  readonly counters: Readonly<Record<string, number | string | boolean>>;
}

export interface HeadlessScenarioExecution {
  readonly operationsPerSample: number;
  runSample(iteration: number): Promise<Readonly<Record<string, number | string | boolean>>>;
  afterSample?(iteration: number): Promise<void>;
  dispose(): Promise<void>;
}

export interface HeadlessScenarioDefinition {
  readonly id: string;
  readonly description: string;
  /** Optional default upper tier when running `--tier all`; explicit `--scenario` + `--tier` overrides it. */
  readonly defaultMaxTier?: PerfTier;
  /** Optional per-tier warmup/iteration overrides for slower whole-graph engines like Dagre/ELK. */
  readonly samplePlan?: Partial<Record<PerfTier, Readonly<{ warmup: number; iterations: number }>>>;
  prepare(tier: PerfTier, spec: TierGraphSpec): Promise<HeadlessScenarioExecution>;
}

export const HEADLESS_SCENARIOS: readonly HeadlessScenarioDefinition[] = Object.freeze([
  {
    id: 'graph-build-bulk',
    description: 'Bulk graph creation in a single Kernel Transaction with Port contributions and History active',
    async prepare(_tier, spec) {
      const fixture = createBenchmarkGraph(spec.nodeCount, spec.edgeCount);
      let activeRuntime: HeadlessRuntimeHandle | null = null;
      return {
        operationsPerSample: 1,
        async runSample() {
          const runtime = await createHeadlessRuntime();
          activeRuntime = runtime;
          const commit = runtime.kernel.transact((transaction) => {
            for (const node of fixture.nodes) transaction.nodes.add(node);
            for (const edge of fixture.edges) transaction.edges.add(edge);
          });
          assert.ok(commit);
          const view = runtime.kernel.read();
          assert.equal(view.snapshot.nodes.length, fixture.nodeCount);
          assert.equal(view.snapshot.edges.length, fixture.edgeCount);
          const portSnapshot = runtime.ports.snapshot(view.snapshot);
          const totalPorts = portSnapshot.nodes.reduce((sum, entry) => sum + entry.ports.length, 0);
          assert.equal(portSnapshot.nodes.length, fixture.nodeCount);
          assert.equal(totalPorts, fixture.nodeCount * 2);
          assert.equal(runtime.history.getSnapshot().canUndo, true);
          return {
            nodes: view.snapshot.nodes.length,
            edges: view.snapshot.edges.length,
            ports: totalPorts,
            rendererCommits: runtime.rendererCounters.commitCalls,
          };
        },
        async afterSample() {
          if (activeRuntime) {
            const toDispose = activeRuntime;
            activeRuntime = null;
            await toDispose.dispose();
          }
        },
        async dispose() {
          if (activeRuntime) {
            const toDispose = activeRuntime;
            activeRuntime = null;
            await toDispose.dispose();
          }
        },
      };
    },
  },
  {
    id: 'single-node-move-commit',
    description: 'High-frequency single-node moveNodesCommand commits on a steady-state graph',
    async prepare(tier, spec) {
      const fixture = createBenchmarkGraph(spec.nodeCount, spec.edgeCount);
      const runtime = await createHeadlessRuntime();
      populateGraph(runtime.kernel, fixture);
      const batchSize = tier === 'smoke' ? 4 : 20;
      const targetId = fixture.focalNodeId;
      return {
        operationsPerSample: batchSize,
        async runSample() {
          const startRevision = runtime.kernel.read().snapshot.revision;
          const startCommits = runtime.rendererCounters.commitCalls;
          for (let step = 0; step < batchSize; step += 1) {
            const currentNode = runtime.kernel.read().query.getNode(targetId);
            assert.ok(currentNode);
            const direction = step % 2 === 0 ? 1 : -1;
            const nextPos = {
              x: currentNode.position.x + direction * 16,
              y: currentNode.position.y + direction * 8,
            };
            const commit = await runtime.commands.execute(moveNodesCommand, {
              moves: [{ nodeId: targetId, basePosition: currentNode.position, position: nextPos }],
            });
            assert.ok(commit);
            runtime.historyGroup.seal();
          }
          const endRevision = runtime.kernel.read().snapshot.revision;
          assert.equal(endRevision - startRevision, batchSize);
          return {
            commits: endRevision - startRevision,
            rendererCommits: runtime.rendererCounters.commitCalls - startCommits,
          };
        },
        async dispose() {
          await runtime.dispose();
        },
      };
    },
  },
  {
    id: 'single-node-data-update',
    description: 'High-frequency single-node updateNodeDataCommand commits on a steady-state graph',
    async prepare(tier, spec) {
      const fixture = createBenchmarkGraph(spec.nodeCount, spec.edgeCount);
      const runtime = await createHeadlessRuntime();
      populateGraph(runtime.kernel, fixture);
      const batchSize = tier === 'smoke' ? 4 : 20;
      const targetId = fixture.focalNodeId;
      let sequence = 1;
      return {
        operationsPerSample: batchSize,
        async runSample() {
          const startRevision = runtime.kernel.read().snapshot.revision;
          for (let step = 0; step < batchSize; step += 1) {
            const currentNode = runtime.kernel.read().query.getNode(targetId);
            assert.ok(currentNode);
            const currentData = currentNode.data as BenchmarkNodeData;
            const nextWeight = sequence++;
            const commit = await runtime.commands.execute(updateNodeDataCommand, {
              expectedNode: currentNode,
              data: Object.freeze({ ...currentData, weight: nextWeight }),
            });
            assert.ok(commit);
            runtime.historyGroup.seal();
          }
          const afterNode = runtime.kernel.read().query.getNode(targetId);
          assert.ok(afterNode);
          assert.equal((afterNode.data as BenchmarkNodeData).weight, sequence - 1);
          const revisionDelta = runtime.kernel.read().snapshot.revision - startRevision;
          assert.equal(revisionDelta, batchSize);
          return {
            commits: revisionDelta,
            finalWeight: (afterNode.data as BenchmarkNodeData).weight,
          };
        },
        async dispose() {
          await runtime.dispose();
        },
      };
    },
  },
  {
    id: 'history-undo-redo',
    description: 'Consecutive History undoCommand and redoCommand replay commits on a steady-state graph',
    async prepare(tier, spec) {
      const fixture = createBenchmarkGraph(spec.nodeCount, spec.edgeCount);
      const runtime = await createHeadlessRuntime();
      populateGraph(runtime.kernel, fixture);
      const pairs = tier === 'smoke' ? 2 : 10;
      const targetId = fixture.focalNodeId;
      const initialPos = runtime.kernel.read().query.getNode(targetId)!.position;

      // Seed `pairs` distinct sealed History Entries to replay repeatedly.
      for (let i = 1; i <= pairs; i += 1) {
        const currentNode = runtime.kernel.read().query.getNode(targetId)!;
        const commit = await runtime.commands.execute(moveNodesCommand, {
          moves: [
            {
              nodeId: targetId,
              basePosition: currentNode.position,
              position: { x: initialPos.x + i * 20, y: initialPos.y + i * 10 },
            },
          ],
        });
        assert.ok(commit);
        runtime.historyGroup.seal();
      }
      const movedPos = runtime.kernel.read().query.getNode(targetId)!.position;
      assert.equal(movedPos.x, initialPos.x + pairs * 20);

      return {
        operationsPerSample: pairs * 2,
        async runSample() {
          const startRevision = runtime.kernel.read().snapshot.revision;
          for (let i = 0; i < pairs; i += 1) {
            await runtime.commands.execute(undoCommand, undefined);
          }
          const undonePos = runtime.kernel.read().query.getNode(targetId)!.position;
          assert.deepEqual(undonePos, initialPos);

          for (let i = 0; i < pairs; i += 1) {
            await runtime.commands.execute(redoCommand, undefined);
          }
          const redonePos = runtime.kernel.read().query.getNode(targetId)!.position;
          assert.deepEqual(redonePos, movedPos);

          const revisionDelta = runtime.kernel.read().snapshot.revision - startRevision;
          assert.equal(revisionDelta, pairs * 2);
          return {
            undoCount: pairs,
            redoCount: pairs,
            replayCommits: revisionDelta,
          };
        },
        async dispose() {
          await runtime.dispose();
        },
      };
    },
  },
  {
    id: 'document-serialize-roundtrip',
    description: 'Full Canvas Document serializeCanvasDocument + deserializeCanvasDocument roundtrip',
    async prepare(_tier, spec) {
      const fixture = createBenchmarkGraph(spec.nodeCount, spec.edgeCount);
      const runtime = await createHeadlessRuntime();
      populateGraph(runtime.kernel, fixture);
      const view = runtime.kernel.read();
      return {
        operationsPerSample: 1,
        async runSample() {
          const text = serializeCanvasDocument(view.snapshot, benchmarkDocumentDataCodec);
          const decoded = deserializeCanvasDocument(text, benchmarkDocumentDataCodec);
          assert.equal(decoded.nodes.length, fixture.nodeCount);
          assert.equal(decoded.edges.length, fixture.edgeCount);
          assert.equal(decoded.nodes[0]?.id, fixture.nodes[0]?.id);
          assert.equal(decoded.edges[0]?.id, fixture.edges[0]?.id);
          return {
            serializedBytes: Buffer.byteLength(text, 'utf8'),
            decodedNodes: decoded.nodes.length,
            decodedEdges: decoded.edges.length,
          };
        },
        async dispose() {
          await runtime.dispose();
        },
      };
    },
  },
  {
    id: 'selection-duplicate-clipboard',
    description: 'Connected subset selection duplicateSelectionCommand + clipboard copy/paste roundtrip',
    async prepare(tier, spec) {
      const fixture = createBenchmarkGraph(spec.nodeCount, spec.edgeCount);
      const runtime = await createHeadlessRuntime({ withClipboardAndDuplicate: true });
      populateGraph(runtime.kernel, fixture);
      const sliceCount = tier === 'smoke' ? 4 : Math.max(4, Math.floor(spec.nodeCount * 0.1));
      const initialSlice = selectConnectedSlice(fixture, sliceCount);

      return {
        operationsPerSample: 3,
        async runSample() {
          runtime.session.setSelection(initialSlice);
          const dupCommit = await runtime.commands.execute(duplicateSelectionCommand, undefined);
          assert.ok(dupCommit);
          const afterDupNodes = runtime.kernel.read().snapshot.nodes.length;
          assert.equal(afterDupNodes, fixture.nodeCount + initialSlice.nodeIds.length);

          const copied = await runtime.commands.execute(copySelectionToClipboardCommand, undefined);
          assert.ok(copied);
          const clipboardBytes = Buffer.byteLength(runtime.clipboardBuffer.text, 'utf8');
          assert.ok(clipboardBytes > 0);

          const pasteCommit = await runtime.commands.execute(pasteClipboardCommand, undefined);
          assert.ok(pasteCommit);
          const afterPasteNodes = runtime.kernel.read().snapshot.nodes.length;
          assert.equal(afterPasteNodes, fixture.nodeCount + initialSlice.nodeIds.length * 2);

          return {
            selectedNodes: initialSlice.nodeIds.length,
            selectedEdges: initialSlice.edgeIds.length,
            clipboardBytes,
            totalNodesAfterPaste: afterPasteNodes,
          };
        },
        async afterSample() {
          // Restore exact baseline graph size before the next iteration.
          await runtime.commands.execute(undoCommand, undefined);
          await runtime.commands.execute(undoCommand, undefined);
          assert.equal(runtime.kernel.read().snapshot.nodes.length, fixture.nodeCount);
          assert.equal(runtime.kernel.read().snapshot.edges.length, fixture.edgeCount);
        },
        async dispose() {
          await runtime.dispose();
        },
      };
    },
  },
  {
    id: 'multi-node-mixed-ops',
    description:
      'Multi-node mixed workflow: atomic add/connect/data-update batch, multi-node moveNodesCommand, cascade deleteSelectionCommand, and multi-entity undo',
    async prepare(tier, spec) {
      const fixture = createBenchmarkGraph(spec.nodeCount, spec.edgeCount);
      const runtime = await createHeadlessRuntime();
      populateGraph(runtime.kernel, fixture);

      const moveCount = Math.min(
        fixture.nodeCount,
        tier === 'smoke' ? 4 : Math.max(4, Math.floor(spec.nodeCount * 0.2)),
      );
      const authorCount = Math.min(
        moveCount - 1,
        tier === 'smoke' ? 2 : Math.max(2, Math.floor(spec.nodeCount * 0.05)),
      );
      const existingMoveIds = fixture.nodes.slice(0, moveCount - authorCount).map((node) => node.id);
      const existingTargetIds = fixture.nodes.slice(0, authorCount).map((node) => node.id);
      let batchSequence = 1;
      let moveForward = true;

      return {
        operationsPerSample: 4,
        async runSample() {
          const batch = batchSequence++;
          const direction = moveForward ? 1 : -1;
          moveForward = !moveForward;

          const startRevision = runtime.kernel.read().snapshot.revision;
          const addedNodeIds = Array.from({ length: authorCount }, (_, idx) => nodeId(`mix-n-${batch}-${idx + 1}`));

          // 1. Atomic mixed Transaction: add M nodes + add M port-qualified edges + update M existing nodes' data.
          const mixedCommit = runtime.kernel.transact((transaction) => {
            for (let idx = 0; idx < authorCount; idx += 1) {
              const targetNodeId = existingTargetIds[idx]!;
              const existingNode = transaction.query.getNode(targetNodeId);
              assert.ok(existingNode);
              const existingData = existingNode.data as BenchmarkNodeData;
              transaction.nodes.replace(targetNodeId, {
                ...existingNode,
                data: Object.freeze({ ...existingData, weight: existingData.weight + 1 }),
              });

              const newNodeId = addedNodeIds[idx]!;
              const col = idx % 20;
              const row = Math.floor(idx / 20);
              transaction.nodes.add({
                id: newNodeId,
                type: 'step',
                position: { x: 80 + col * 220, y: 520 + row * 140 + (batch % 3) * 16 },
                size: BENCHMARK_NODE_SIZE,
                data: Object.freeze({
                  label: `Mix ${batch}-${idx + 1}`,
                  stage: 'stage-mix',
                  weight: batch,
                  tags: Object.freeze(['workflow', 'mixed']),
                }),
              });
              transaction.edges.add({
                id: edgeId(`mix-e-${batch}-${idx + 1}`),
                type: idx % 2 === 0 ? 'sequence' : 'branch',
                source: { nodeId: newNodeId, portId: 'out' },
                target: { nodeId: targetNodeId, portId: 'in' },
                data: idx % 2 === 0 ? Object.freeze({ label: `M${idx + 1}` }) : null,
              });
            }
          });
          assert.ok(mixedCommit);
          runtime.historyGroup.seal();

          const afterMixed = runtime.kernel.read();
          assert.equal(afterMixed.snapshot.nodes.length, fixture.nodeCount + authorCount);
          assert.equal(afterMixed.snapshot.edges.length, fixture.edgeCount + authorCount);

          // 2. Multi-node batch move across both existing and newly added nodes (canonical Node ID order required).
          const moveTargets = [...existingMoveIds, ...addedNodeIds].sort((left, right) =>
            left < right ? -1 : left > right ? 1 : 0,
          );
          const moves = moveTargets.map((id) => {
            const current = afterMixed.query.getNode(id);
            assert.ok(current);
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
          assert.ok(moveCommit);
          runtime.historyGroup.seal();

          // 3. Multi-node deleteSelectionCommand removing all M new nodes + their M incident edges.
          runtime.session.setSelection({ nodeIds: addedNodeIds, edgeIds: [] });
          const deleteEvidence = runtime.kernel.read().snapshot;
          const deleteCommit = await runtime.commands.execute(deleteSelectionCommand, {
            selection: runtime.session.getSnapshot().selection,
            evidence: deleteEvidence,
          });
          assert.ok(deleteCommit);
          runtime.historyGroup.seal();

          const afterDelete = runtime.kernel.read();
          assert.equal(afterDelete.snapshot.nodes.length, fixture.nodeCount);
          assert.equal(afterDelete.snapshot.edges.length, fixture.edgeCount);

          // 4. Multi-entity History undo restoring the deleted M nodes & M edges.
          const undoCommit = await runtime.commands.execute(undoCommand, undefined);
          assert.ok(undoCommit);
          const afterUndo = runtime.kernel.read();
          assert.equal(afterUndo.snapshot.nodes.length, fixture.nodeCount + authorCount);
          assert.equal(afterUndo.snapshot.edges.length, fixture.edgeCount + authorCount);
          assert.equal(afterUndo.snapshot.revision - startRevision, 4);

          return {
            movedNodes: moveTargets.length,
            authoredNodes: authorCount,
            authoredEdges: authorCount,
            commits: afterUndo.snapshot.revision - startRevision,
          };
        },
        async afterSample() {
          // Re-apply the multi-node delete so every iteration starts with exact baseline N/E counts.
          await runtime.commands.execute(redoCommand, undefined);
          runtime.session.clearSelection();
          const restored = runtime.kernel.read().snapshot;
          assert.equal(restored.nodes.length, fixture.nodeCount);
          assert.equal(restored.edges.length, fixture.edgeCount);
        },
        async dispose() {
          await runtime.dispose();
        },
      };
    },
  },
  {
    id: 'layout-dagre',
    description: 'Full-graph Dagre layout computation and single-Transaction commit via plugin-layout',
    // Dagre crossing minimization scales super-linearly (~70s/run at 5,000N/10,000E); skip large by default unless explicitly requested.
    defaultMaxTier: 'medium',
    samplePlan: { medium: { warmup: 1, iterations: 3 } },
    async prepare(_tier, spec) {
      const fixture = createBenchmarkGraph(spec.nodeCount, spec.edgeCount);
      const runtime = await createHeadlessRuntime({ withLayout: 'dagre' });
      populateGraph(runtime.kernel, fixture);
      return {
        operationsPerSample: 1,
        async runSample() {
          const commit = await runtime.commands.execute(dagreLayoutCommand, {
            mode: 'full',
            fixedNodeIds: [],
            config: { direction: 'LR' },
          });
          assert.ok(commit);
          const afterNodes = runtime.kernel.read().snapshot.nodes;
          assert.equal(afterNodes.length, fixture.nodeCount);
          const first = afterNodes[0]!;
          const last = afterNodes[afterNodes.length - 1]!;
          assert.ok(Number.isFinite(first.position.x) && Number.isFinite(first.position.y));
          assert.ok(Number.isFinite(last.position.x) && Number.isFinite(last.position.y));
          return {
            nodes: afterNodes.length,
            edges: fixture.edgeCount,
            movedNodes: commit.changeSet.changes.filter(
              (change) => change.entity === 'node' && change.before !== null && change.after !== null,
            ).length,
          };
        },
        async afterSample() {
          await runtime.commands.execute(undoCommand, undefined);
        },
        async dispose() {
          await runtime.dispose();
        },
      };
    },
  },
  {
    id: 'layout-elk',
    description: 'Full-graph ELK layered layout computation and single-Transaction commit via plugin-layout',
    // ELK pure-JS layered layout on 5,000N/10,000E can take several minutes; skip large by default unless explicitly requested.
    defaultMaxTier: 'medium',
    samplePlan: { medium: { warmup: 1, iterations: 3 } },
    async prepare(_tier, spec) {
      const fixture = createBenchmarkGraph(spec.nodeCount, spec.edgeCount);
      const runtime = await createHeadlessRuntime({ withLayout: 'elk' });
      populateGraph(runtime.kernel, fixture);
      return {
        operationsPerSample: 1,
        async runSample() {
          const commit = await runtime.commands.execute(elkLayoutCommand, {
            mode: 'full',
            fixedNodeIds: [],
            config: { algorithm: 'layered', direction: 'RIGHT', randomSeed: 1 },
          });
          assert.ok(commit);
          const afterNodes = runtime.kernel.read().snapshot.nodes;
          assert.equal(afterNodes.length, fixture.nodeCount);
          const first = afterNodes[0]!;
          const last = afterNodes[afterNodes.length - 1]!;
          assert.ok(Number.isFinite(first.position.x) && Number.isFinite(first.position.y));
          assert.ok(Number.isFinite(last.position.x) && Number.isFinite(last.position.y));
          return {
            nodes: afterNodes.length,
            edges: fixture.edgeCount,
            movedNodes: commit.changeSet.changes.filter(
              (change) => change.entity === 'node' && change.before !== null && change.after !== null,
            ).length,
          };
        },
        async afterSample() {
          await runtime.commands.execute(undoCommand, undefined);
        },
        async dispose() {
          await runtime.dispose();
        },
      };
    },
  },
]);
