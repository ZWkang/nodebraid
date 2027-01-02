import { describe, expect, test } from 'bun:test';

import {
  createCanvasKernel,
  edgeId,
  KernelError,
  nodeId,
  type CanvasEdge,
  type CanvasKernel,
  type CanvasNode,
  type CanvasView,
  type ChangeSet,
  type EdgeId,
  type NodeId,
  type TransactionContext,
} from '../src';

function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function buildReferenceView(nodes: readonly CanvasNode[], edges: readonly CanvasEdge[]): CanvasView {
  const oracle = createCanvasKernel();
  if (nodes.length > 0 || edges.length > 0) {
    oracle.transact((transaction) => {
      for (const node of nodes) transaction.nodes.add(node);
      for (const edge of edges) transaction.edges.add(edge);
    });
  }
  return oracle.read();
}

function assertViewMatchesOracle(actual: CanvasView, expectedRevision: number): void {
  expect(actual.snapshot.revision).toBe(expectedRevision);
  expect(Object.isFrozen(actual)).toBe(true);
  expect(Object.isFrozen(actual.snapshot)).toBe(true);
  expect(Object.isFrozen(actual.snapshot.nodes)).toBe(true);
  expect(Object.isFrozen(actual.snapshot.edges)).toBe(true);

  const oracle = buildReferenceView(actual.snapshot.nodes, actual.snapshot.edges);
  expect(actual.snapshot.nodes).toEqual(oracle.snapshot.nodes);
  expect(actual.snapshot.edges).toEqual(oracle.snapshot.edges);

  for (const node of actual.snapshot.nodes) {
    expect(actual.query.getNode(node.id)).toBe(node);
    expect(actual.query.getIncomingEdges(node.id)).toEqual(oracle.query.getIncomingEdges(node.id));
    expect(actual.query.getOutgoingEdges(node.id)).toEqual(oracle.query.getOutgoingEdges(node.id));
    expect(actual.query.getIncidentEdges(node.id)).toEqual(oracle.query.getIncidentEdges(node.id));
    expect(actual.query.getChildren(node.id)).toEqual(oracle.query.getChildren(node.id));
  }
  for (const edge of actual.snapshot.edges) {
    expect(actual.query.getEdge(edge.id)).toBe(edge);
  }
}

function runAgainstReference(
  kernel: CanvasKernel,
  mutate: (transaction: TransactionContext) => void,
): { readonly actualError?: unknown; readonly expectedError?: unknown } {
  const before = kernel.read();
  const reference = createCanvasKernel();
  if (before.snapshot.nodes.length > 0 || before.snapshot.edges.length > 0) {
    reference.transact((transaction) => {
      for (const node of before.snapshot.nodes) transaction.nodes.add(node);
      for (const edge of before.snapshot.edges) transaction.edges.add(edge);
    });
  }

  let actualCommit: ReturnType<CanvasKernel['transact']> | undefined;
  let actualError: unknown;
  try {
    actualCommit = kernel.transact(mutate);
  } catch (error) {
    actualError = error;
  }

  let expectedCommit: ReturnType<CanvasKernel['transact']> | undefined;
  let expectedError: unknown;
  try {
    expectedCommit = reference.transact(mutate);
  } catch (error) {
    expectedError = error;
  }

  if (expectedError !== undefined || actualError !== undefined) {
    expect(actualError).toBeInstanceOf(KernelError);
    expect(expectedError).toBeInstanceOf(KernelError);
    expect((actualError as KernelError).code).toBe((expectedError as KernelError).code);
    expect((actualError as KernelError).details).toEqual((expectedError as KernelError).details);
    expect(kernel.read()).toBe(before);
    return { actualError, expectedError };
  }

  if (expectedCommit === null) {
    expect(actualCommit).toBeNull();
    expect(kernel.read()).toBe(before);
    return {};
  }

  expect(actualCommit).not.toBeNull();
  expect(actualCommit!.changeSet.changes).toEqual(expectedCommit!.changeSet.changes);
  expect(actualCommit!.before).toBe(before);
  expect(actualCommit!.after).toBe(kernel.read());
  expect(actualCommit!.after.snapshot.nodes).toEqual(expectedCommit!.after.snapshot.nodes);
  expect(actualCommit!.after.snapshot.edges).toEqual(expectedCommit!.after.snapshot.edges);
  return {};
}

describe('@nodebraid/kernel incremental transactions', () => {
  test('matches a full-rebuild oracle across deterministic randomized valid, invalid, and replay transactions', () => {
    const nextRandom = createPrng(0x261c0de);
    const kernel = createCanvasKernel();
    const historyViews: { readonly view: CanvasView; readonly revision: number }[] = [
      { view: kernel.read(), revision: 0 },
    ];
    const changeSets: ChangeSet[] = [];
    const nodePool: NodeId[] = Array.from({ length: 18 }, (_, index) => nodeId(`n-${String(index).padStart(2, '0')}`));
    const edgePool: EdgeId[] = Array.from({ length: 24 }, (_, index) => edgeId(`e-${String(index).padStart(2, '0')}`));
    const pick = <Value>(items: readonly Value[]): Value => items[Math.floor(nextRandom() * items.length)]!;

    for (let step = 0; step < 260; step += 1) {
      const before = kernel.read();
      const existingNodes = before.snapshot.nodes;
      const existingEdges = before.snapshot.edges;
      const roll = nextRandom();

      if (roll < 0.16) {
        // Add a new node (possibly with parentId or invalid geometry to exercise incremental validation)
        const candidates = nodePool.filter((id) => before.query.getNode(id) === undefined);
        if (candidates.length === 0) continue;
        const id = pick(candidates);
        const parentChoice = nextRandom();
        const parentId =
          parentChoice < 0.45 && existingNodes.length > 0
            ? pick(existingNodes).id
            : parentChoice < 0.52
              ? nodeId('missing-parent')
              : undefined;
        const badGeom = nextRandom() < 0.08;
        const node: CanvasNode = {
          id,
          type: nextRandom() < 0.5 ? 'task' : 'group',
          position: { x: badGeom ? Number.NaN : Math.floor(nextRandom() * 200), y: Math.floor(nextRandom() * 200) },
          ...(nextRandom() < 0.5 ? { size: { width: badGeom ? -5 : 100, height: 60 } } : {}),
          ...(parentId === undefined ? {} : { parentId }),
          data: { step },
        };
        runAgainstReference(kernel, (tx) => tx.nodes.add(node));
      } else if (roll < 0.36 && existingNodes.length > 0) {
        // Localized node move or data update (no parentId change)
        const target = pick(existingNodes);
        const sameValue = nextRandom() < 0.15;
        const replacement: CanvasNode = sameValue
          ? { ...target, position: { ...target.position } }
          : {
              ...target,
              position: { x: target.position.x + 5, y: target.position.y - 3 },
              data: nextRandom() < 0.5 ? target.data : { step },
            };
        runAgainstReference(kernel, (tx) => tx.nodes.replace(target.id, replacement));
      } else if (roll < 0.52 && existingNodes.length >= 2) {
        // Reparent a node (may intentionally create a 2-cycle, deeper cycle, or self-parent cycle)
        const target = pick(existingNodes);
        const candidateParent = nextRandom() < 0.25 ? undefined : pick(existingNodes).id;
        const replacement: CanvasNode = {
          id: target.id,
          type: target.type,
          position: target.position,
          ...(target.size === undefined ? {} : { size: target.size }),
          ...(candidateParent === undefined ? {} : { parentId: candidateParent }),
          data: target.data,
        };
        runAgainstReference(kernel, (tx) => tx.nodes.replace(target.id, replacement));
      } else if (roll < 0.66 && existingNodes.length > 0) {
        // Add an edge (including self-loops, parallel edges, and occasional missing endpoints)
        const candidates = edgePool.filter((id) => before.query.getEdge(id) === undefined);
        if (candidates.length === 0) continue;
        const id = pick(candidates);
        const missingTarget = nextRandom() < 0.1;
        const edge: CanvasEdge = {
          id,
          type: 'flow',
          source: { nodeId: pick(existingNodes).id, ...(nextRandom() < 0.5 ? { portId: 'out' } : {}) },
          target: { nodeId: missingTarget ? nodeId('missing-target') : pick(existingNodes).id },
          data: { step },
        };
        runAgainstReference(kernel, (tx) => tx.edges.add(edge));
      } else if (roll < 0.78 && existingEdges.length > 0 && existingNodes.length > 0) {
        // Replace an edge (data-only or endpoint reconnect)
        const targetEdge = pick(existingEdges);
        const reconnect = nextRandom() < 0.5;
        const replacement: CanvasEdge = {
          ...targetEdge,
          source: reconnect ? { nodeId: pick(existingNodes).id, portId: 'p1' } : targetEdge.source,
          target: reconnect ? { nodeId: pick(existingNodes).id, portId: 'p2' } : targetEdge.target,
          data: { step },
        };
        runAgainstReference(kernel, (tx) => tx.edges.replace(targetEdge.id, replacement));
      } else if (roll < 0.9 && existingNodes.length > 0) {
        // Remove a node (sometimes cleaning dependents, sometimes leaving orphaned children/edges)
        const victim = pick(existingNodes);
        const cleanDependents = nextRandom() < 0.6;
        runAgainstReference(kernel, (tx) => {
          if (cleanDependents) {
            for (const edge of tx.query.getIncidentEdges(victim.id)) {
              tx.edges.remove(edge.id);
            }
            for (const child of tx.query.getChildren(victim.id)) {
              tx.nodes.replace(child.id, {
                id: child.id,
                type: child.type,
                position: child.position,
                ...(child.size === undefined ? {} : { size: child.size }),
                data: child.data,
              });
            }
          }
          tx.nodes.remove(victim.id);
        });
      } else if (existingEdges.length > 0) {
        // Remove an edge and optionally perform an ephemeral node add+remove
        const victimEdge = pick(existingEdges);
        const withEphemeral = nextRandom() < 0.4;
        runAgainstReference(kernel, (tx) => {
          if (withEphemeral) {
            const tempId = nodeId('temp-ephemeral');
            tx.nodes.add({ id: tempId, type: 'temp', position: { x: 0, y: 0 }, data: null });
            tx.nodes.remove(tempId);
          }
          tx.edges.remove(victimEdge.id);
        });
      }

      const after = kernel.read();
      if (after !== before) {
        historyViews.push({ view: after, revision: after.snapshot.revision });
        // Capture real ChangeSet for periodic reverse/forward replay checks
        if (historyViews.length % 20 === 0 && existingNodes.length > 0) {
          const target = after.snapshot.nodes[0];
          if (target) {
            const commit = kernel.transact((tx) => {
              tx.nodes.replace(target.id, { ...target, position: { x: target.position.x + 1, y: target.position.y } });
            });
            if (commit) {
              changeSets.push(commit.changeSet);
              const reversed = kernel.transact((tx) => tx.applyChangeSet(commit.changeSet, 'reverse'));
              expect(reversed).not.toBeNull();
              expect(reversed!.after.snapshot.nodes).toEqual(after.snapshot.nodes);
              const reapplied = kernel.transact((tx) => tx.applyChangeSet(commit.changeSet, 'forward'));
              expect(reapplied).not.toBeNull();
              expect(reapplied!.after.snapshot.nodes).toEqual(commit.after.snapshot.nodes);
            }
          }
        }
      }
    }

    expect(changeSets.length).toBeGreaterThan(0);
    // Verify current view and a spread of historical views all stay immutable and exact.
    assertViewMatchesOracle(kernel.read(), kernel.read().snapshot.revision);
    for (let index = 0; index < historyViews.length; index += Math.max(1, Math.floor(historyViews.length / 12))) {
      const entry = historyViews[index]!;
      assertViewMatchesOracle(entry.view, entry.revision);
    }
  });

  test('validates combined removed-parent orphans, self-loop missing endpoints, and untouched parent chains', () => {
    const kernel = createCanvasKernel();
    const a = nodeId('a');
    const b = nodeId('b');
    const c = nodeId('c');
    const d = nodeId('d');
    const loop = edgeId('loop');
    const ab = edgeId('ab');

    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'group', position: { x: 0, y: 0 }, data: null });
      tx.nodes.add({ id: b, type: 'group', position: { x: 1, y: 0 }, parentId: a, data: null });
      tx.nodes.add({ id: c, type: 'task', position: { x: 2, y: 0 }, parentId: b, data: null });
      tx.nodes.add({ id: d, type: 'task', position: { x: 3, y: 0 }, parentId: b, data: null });
      tx.edges.add({ id: loop, type: 'flow', source: { nodeId: b }, target: { nodeId: b }, data: null });
      tx.edges.add({ id: ab, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
    });

    // Removing b while touching c (still pointing to b) and leaving d & loop & ab untouched
    // must report exact deduplicated issues matching full validation.
    const { actualError } = runAgainstReference(kernel, (tx) => {
      const currentC = tx.query.getNode(c)!;
      tx.nodes.replace(c, { ...currentC, position: { x: 99, y: 0 } });
      tx.nodes.remove(b);
    });
    expect(actualError).toMatchObject({
      code: 'INVALID_GRAPH',
      details: {
        issues: [
          { code: 'MISSING_EDGE_ENDPOINT', edgeId: ab, endpoint: 'target', nodeId: b },
          { code: 'MISSING_EDGE_ENDPOINT', edgeId: loop, endpoint: 'source', nodeId: b },
          { code: 'MISSING_EDGE_ENDPOINT', edgeId: loop, endpoint: 'target', nodeId: b },
          { code: 'MISSING_PARENT', nodeId: c, parentId: b },
          { code: 'MISSING_PARENT', nodeId: d, parentId: b },
        ],
      },
    });

    // Closing a cycle by changing only the root node's parentId (a -> c, while c -> b -> a are untouched)
    const cycleResult = runAgainstReference(kernel, (tx) => {
      const currentA = tx.query.getNode(a)!;
      tx.nodes.replace(a, { ...currentA, parentId: c });
    });
    expect(cycleResult.actualError).toMatchObject({
      code: 'INVALID_GRAPH',
      details: {
        issues: [{ code: 'PARENT_CYCLE', nodeIds: [a, b, c] }],
      },
    });
  });

  test('applyChangeSet preflight observes live lazily-cloned Draft Maps during re-entrant getter writes', () => {
    const a = nodeId('a');
    const b = nodeId('b');
    const ab = edgeId('ab');
    const ba = edgeId('ba');
    const nodeA: CanvasNode = { id: a, type: 'task', position: { x: 0, y: 0 }, data: 'a0' };
    const nodeB: CanvasNode = { id: b, type: 'task', position: { x: 10, y: 0 }, data: 'b0' };
    const edgeAB: CanvasEdge = { id: ab, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: 'ab0' };
    const edgeBA: CanvasEdge = { id: ba, type: 'flow', source: { nodeId: b }, target: { nodeId: a }, data: 'ba0' };

    for (const action of ['replace', 'remove'] as const) {
      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        tx.nodes.add(nodeA);
        tx.nodes.add(nodeB);
        if (action === 'replace') tx.edges.add(edgeAB);
      });
      const before = kernel.read();
      const changeSetWithNodeReentry = (tx: TransactionContext): ChangeSet => ({
        beforeRevision: before.snapshot.revision,
        revision: before.snapshot.revision + 1,
        changes: [
          {
            entity: 'node',
            id: a,
            before: {
              ...nodeA,
              get data() {
                // Triggers lazy Draft Map cloning during preflight before any prior write in this Transaction.
                if (action === 'replace') {
                  tx.nodes.replace(b, { ...nodeB, position: { x: 999, y: 999 } });
                } else {
                  tx.nodes.remove(b);
                }
                return 'a0';
              },
            },
            after: { ...nodeA, position: { x: 1, y: 1 } },
          },
          {
            entity: 'node',
            id: b,
            before: nodeB,
            after: { ...nodeB, position: { x: 2, y: 2 } },
          },
        ],
      });

      expect(() =>
        kernel.transact((tx) => {
          tx.applyChangeSet(changeSetWithNodeReentry(tx), 'forward');
        }),
      ).toThrow(
        expect.objectContaining({
          code: 'CHANGE_SET_CONFLICT',
          details: expect.objectContaining({
            entity: 'node',
            id: b,
            expectedState: 'present',
            actualState: action === 'replace' ? 'present' : 'missing',
          }),
        }),
      );
      expect(kernel.read()).toBe(before);

      // Even when caught inside the Transaction, preflight failure must not have partially mutated node a.
      const caughtCommit = kernel.transact((tx) => {
        expect(() => tx.applyChangeSet(changeSetWithNodeReentry(tx), 'forward')).toThrow(
          expect.objectContaining({ code: 'CHANGE_SET_CONFLICT' }),
        );
        expect(tx.query.getNode(a)?.position).toEqual({ x: 0, y: 0 });
      });
      if (action === 'replace') {
        expect(caughtCommit?.after.query.getNode(a)?.position).toEqual({ x: 0, y: 0 });
        expect(caughtCommit?.after.query.getNode(b)?.position).toEqual({ x: 999, y: 999 });
      } else {
        expect(caughtCommit?.after.query.getNode(a)?.position).toEqual({ x: 0, y: 0 });
        expect(caughtCommit?.after.query.getNode(b)).toBeUndefined();
      }
    }

    for (const action of ['replace', 'remove'] as const) {
      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        tx.nodes.add(nodeA);
        tx.nodes.add(nodeB);
        tx.edges.add(edgeAB);
        tx.edges.add(edgeBA);
      });
      const before = kernel.read();
      const changeSetWithEdgeReentry = (tx: TransactionContext): ChangeSet => ({
        beforeRevision: before.snapshot.revision,
        revision: before.snapshot.revision + 1,
        changes: [
          {
            entity: 'edge',
            id: ab,
            before: {
              ...edgeAB,
              get data() {
                if (action === 'replace') {
                  tx.edges.replace(ba, { ...edgeBA, data: 'mutated-during-preflight' });
                } else {
                  tx.edges.remove(ba);
                }
                return 'ab0';
              },
            },
            after: { ...edgeAB, data: 'ab1' },
          },
          {
            entity: 'edge',
            id: ba,
            before: edgeBA,
            after: { ...edgeBA, data: 'ba1' },
          },
        ],
      });

      expect(() =>
        kernel.transact((tx) => {
          tx.applyChangeSet(changeSetWithEdgeReentry(tx), 'forward');
        }),
      ).toThrow(
        expect.objectContaining({
          code: 'CHANGE_SET_CONFLICT',
          details: expect.objectContaining({
            entity: 'edge',
            id: ba,
            expectedState: 'present',
            actualState: action === 'replace' ? 'present' : 'missing',
          }),
        }),
      );
      expect(kernel.read()).toBe(before);
    }
  });

  test('executes localized edits incrementally on a 5,000-node graph without full index/DFS rebuilds', () => {
    const nodeCount = 5000;
    const edgeCount = 10000;
    // Pseudo-shuffled IDs ensure canonical sorting is genuinely non-trivial.
    const ids = Array.from({ length: nodeCount }, (_, index) =>
      nodeId(`node-${String((index * 7919) % nodeCount).padStart(5, '0')}`),
    );
    const edgeIds = Array.from({ length: edgeCount }, (_, index) =>
      edgeId(`edge-${String((index * 104729) % edgeCount).padStart(5, '0')}`),
    );

    const buildLargeKernel = (): CanvasKernel => {
      const built = createCanvasKernel();
      const initCommit = built.transact((tx) => {
        for (let index = 0; index < nodeCount; index += 1) {
          const parentId = index > 0 && index % 5 !== 0 ? ids[index - (index % 5)] : undefined;
          tx.nodes.add({
            id: ids[index]!,
            type: index % 5 === 0 ? 'group' : 'task',
            position: { x: index * 10, y: (index % 100) * 10 },
            ...(parentId === undefined ? {} : { parentId }),
            data: { index },
          });
        }
        for (let index = 0; index < edgeCount; index += 1) {
          tx.edges.add({
            id: edgeIds[index]!,
            type: 'flow',
            source: { nodeId: ids[index % nodeCount]! },
            target: { nodeId: ids[(index * 7 + 1) % nodeCount]! },
            data: null,
          });
        }
      });
      expect(initCommit).not.toBeNull();
      return built;
    };

    const measureMedianMs = (fn: () => void, samples: number): number => {
      const timings: number[] = [];
      for (let sample = 0; sample < samples; sample += 1) {
        const start = performance.now();
        fn();
        timings.push(performance.now() - start);
      }
      timings.sort((left, right) => left - right);
      return timings[Math.floor(timings.length / 2)]!;
    };

    // Warm up once, then capture median full 5k-node / 10k-edge build duration to damp GC/JIT jitter.
    let kernel = buildLargeKernel();
    const fullBuildMedianMs = Math.max(
      measureMedianMs(() => {
        kernel = buildLargeKernel();
      }, 3),
      1,
    );
    const baseView = kernel.read();
    expect(baseView.snapshot.nodes).toHaveLength(nodeCount);
    expect(baseView.snapshot.edges).toHaveLength(edgeCount);

    // 1. Net-zero / read-only transactions should not rebuild GraphIndex or copy Maps.
    const runNoopBatch = () => {
      for (let iteration = 0; iteration < 100; iteration += 1) {
        const targetId = ids[iteration]!;
        expect(
          kernel.transact((tx) => {
            expect(tx.query.getNode(targetId)?.id).toBe(targetId);
          }),
        ).toBeNull();
      }
    };
    runNoopBatch(); // warmup
    const noopBatchMedianMs = measureMedianMs(runNoopBatch, 3);
    // 100 read-only no-op transactions must cost far less than a single full 5k-node / 10k-edge build.
    expect(noopBatchMedianMs).toBeLessThan(fullBuildMedianMs);

    // 2. Single-node position and data edits reuse untouched edges, preserve canonical order, keep historical views immutable,
    // and avoid full O(V+E) index rebuild / parentId cycle DFS / full collection re-sort.
    const movedRootId = ids[0]!;
    const movedChildId = ids[1]!;
    const parentOfChildId = ids[0]!;
    const beforeMoves = kernel.read();
    const originalChild = beforeMoves.query.getNode(movedChildId)!;
    let editStep = 0;

    const runLocalizedEditBatch = () => {
      for (let iteration = 0; iteration < 5; iteration += 1) {
        editStep += 1;
        const currentRoot = kernel.read().query.getNode(movedRootId)!;
        const rootCommit = kernel.transact((tx) => {
          tx.nodes.replace(movedRootId, {
            ...currentRoot,
            position: { x: currentRoot.position.x + 1, y: currentRoot.position.y + 2 },
          });
        })!;
        expect(rootCommit.after.snapshot.edges).toBe(beforeMoves.snapshot.edges);
        expect(rootCommit.after.query.getNode(movedRootId)?.position).toEqual({
          x: currentRoot.position.x + 1,
          y: currentRoot.position.y + 2,
        });

        const currentChild = kernel.read().query.getNode(movedChildId)!;
        const childCommit = kernel.transact((tx) => {
          tx.nodes.replace(movedChildId, {
            ...currentChild,
            data: { updated: editStep },
          });
        })!;
        expect(childCommit.after.snapshot.edges).toBe(beforeMoves.snapshot.edges);
        expect(childCommit.after.query.getChildren(parentOfChildId)).toContain(
          childCommit.after.query.getNode(movedChildId)!,
        );
      }
    };

    runLocalizedEditBatch(); // warmup (10 commits)
    const tenLocalizedEditsMedianMs = measureMedianMs(runLocalizedEditBatch, 5);
    const perLocalizedEditMedianMs = tenLocalizedEditsMedianMs / 10;
    // Each localized single-node edit must be dramatically faster than rebuilding the full 5k/10k graph.
    expect(perLocalizedEditMedianMs * 10).toBeLessThan(fullBuildMedianMs);

    // Historical view from before the localized commits remains completely unchanged.
    expect(beforeMoves.query.getNode(movedChildId)).toBe(originalChild);
    expect(beforeMoves.query.getChildren(parentOfChildId)).toContain(originalChild);
    expect(kernel.read().query.getNode(movedChildId)?.data).toEqual({ updated: editStep });

    // 3. Single-edge edit reuses snapshot.nodes untouched.
    const viewBeforeEdgeEdit = kernel.read();
    const edgeToEdit = viewBeforeEdgeEdit.query.getEdge(edgeIds[0]!)!;
    const edgeCommit = kernel.transact((tx) => {
      tx.edges.replace(edgeToEdit.id, {
        ...edgeToEdit,
        target: { nodeId: ids[123]! },
        data: { reconnected: true },
      });
    })!;
    expect(edgeCommit.after.snapshot.nodes).toBe(viewBeforeEdgeEdit.snapshot.nodes);
    expect(edgeCommit.after.query.getIncomingEdges(ids[123]!).some((edge) => edge.id === edgeToEdit.id)).toBe(true);
    expect(viewBeforeEdgeEdit.query.getIncomingEdges(ids[123]!).some((edge) => edge.id === edgeToEdit.id)).toBe(
      edgeToEdit.target.nodeId === ids[123]!,
    );

    // 4. Parent cycle introduced on a 5,000-node graph is still caught accurately.
    expect(() =>
      kernel.transact((tx) => {
        const root = tx.query.getNode(parentOfChildId)!;
        tx.nodes.replace(parentOfChildId, { ...root, parentId: movedChildId });
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'INVALID_GRAPH',
        details: {
          issues: [{ code: 'PARENT_CYCLE', nodeIds: [movedChildId, parentOfChildId].sort() }],
        },
      }),
    );

    // 5. Incremental dirty-entity validation still rejects invalid waypoints on added and replaced edges.
    const viewBeforeInvalidWaypoint = kernel.read();
    const edgeWithWaypoints = edgeIds[1]!;
    const existingWaypointEdge = viewBeforeInvalidWaypoint.query.getEdge(edgeWithWaypoints)!;
    expect(() =>
      kernel.transact((tx) => {
        tx.edges.replace(edgeWithWaypoints, {
          ...existingWaypointEdge,
          waypoints: [{ x: 10, y: Number.NaN }],
        });
      }),
    ).toThrow(
      expect.objectContaining({
        domain: 'kernel',
        code: 'INVALID_GRAPH',
        details: {
          issues: [
            { code: 'INVALID_WAYPOINT', edgeId: edgeWithWaypoints, index: 0, coordinate: 'y', receivedNumber: 'nan' },
          ],
        },
      }),
    );
    expect(() =>
      kernel.transact((tx) => {
        tx.edges.add({
          id: edgeId('invalid-wp-add'),
          type: 'flow',
          source: { nodeId: ids[0]! },
          target: { nodeId: ids[1]! },
          waypoints: [{ x: Number.POSITIVE_INFINITY, y: 0 }],
          data: null,
        });
      }),
    ).toThrow(
      expect.objectContaining({
        domain: 'kernel',
        code: 'INVALID_GRAPH',
        details: {
          issues: [
            {
              code: 'INVALID_WAYPOINT',
              edgeId: edgeId('invalid-wp-add'),
              index: 0,
              coordinate: 'x',
              receivedNumber: 'positive-infinity',
            },
          ],
        },
      }),
    );
    expect(kernel.read()).toBe(viewBeforeInvalidWaypoint);

    // 6. Canonical ordering invariant still holds across all 5,000 nodes and 10,000 edges.
    const finalSnapshot = kernel.read().snapshot;
    for (let index = 1; index < finalSnapshot.nodes.length; index += 1) {
      expect(finalSnapshot.nodes[index - 1]!.id < finalSnapshot.nodes[index]!.id).toBe(true);
    }
    for (let index = 1; index < finalSnapshot.edges.length; index += 1) {
      expect(finalSnapshot.edges[index - 1]!.id < finalSnapshot.edges[index]!.id).toBe(true);
    }
  });

  test('isolates historical Views and Queries across non-topology edits, deep reparenting, parallel edges, and reverse replay', () => {
    const kernel = createCanvasKernel();
    const rootA = nodeId('root-a');
    const rootB = nodeId('root-b');
    const mid = nodeId('mid');
    const leaf = nodeId('leaf');
    const e1 = edgeId('e-1');
    const e2 = edgeId('e-2');
    const selfEdge = edgeId('e-self');

    kernel.transact((tx) => {
      tx.nodes.add({ id: rootA, type: 'group', position: { x: 0, y: 0 }, data: 'a0' });
      tx.nodes.add({ id: rootB, type: 'group', position: { x: 50, y: 0 }, data: 'b0' });
      tx.nodes.add({ id: mid, type: 'group', parentId: rootA, position: { x: 10, y: 10 }, data: 'm0' });
      tx.nodes.add({ id: leaf, type: 'task', parentId: mid, position: { x: 20, y: 20 }, data: 'l0' });
      tx.edges.add({ id: e1, type: 'flow', source: { nodeId: rootA }, target: { nodeId: leaf }, data: 'e1-0' });
      tx.edges.add({ id: e2, type: 'flow', source: { nodeId: rootA }, target: { nodeId: leaf }, data: 'e2-0' });
      tx.edges.add({ id: selfEdge, type: 'flow', source: { nodeId: leaf }, target: { nodeId: leaf }, data: 's0' });
    });
    const v1 = kernel.read();

    // Non-topology child move + parallel edge data/waypoint update (shares GraphIndex buckets).
    const c2 = kernel.transact((tx) => {
      tx.nodes.replace(leaf, { ...tx.query.getNode(leaf)!, position: { x: 99, y: 88 }, data: 'l1' });
      tx.edges.replace(e1, { ...tx.query.getEdge(e1)!, waypoints: [{ x: 12, y: 34 }], data: 'e1-1' });
    })!;
    const v2 = c2.after;

    // Historical View v1 Query must still return v1 entities, while v2 returns updated entities.
    expect(v1.query.getChildren(mid).map((n) => n.data)).toEqual(['l0']);
    expect(v2.query.getChildren(mid).map((n) => n.data)).toEqual(['l1']);
    expect(v1.query.getOutgoingEdges(rootA).map((e) => e.data)).toEqual(['e1-0', 'e2-0']);
    expect(v2.query.getOutgoingEdges(rootA).map((e) => e.data)).toEqual(['e1-1', 'e2-0']);
    expect(v1.query.getIncidentEdges(leaf).map((e) => e.id)).toEqual([e1, e2, selfEdge]);
    expect(v2.query.getIncidentEdges(leaf).map((e) => e.data)).toEqual(['e1-1', 'e2-0', 's0']);

    // Deep reparenting: move mid (with child leaf) under rootB, and rewire only e2.
    const c3 = kernel.transact((tx) => {
      tx.nodes.replace(mid, { ...tx.query.getNode(mid)!, parentId: rootB });
      tx.edges.replace(e2, { ...tx.query.getEdge(e2)!, source: { nodeId: rootB } });
    })!;
    const v3 = c3.after;

    expect(v2.query.getChildren(rootA).map((n) => n.id)).toEqual([mid]);
    expect(v2.query.getChildren(rootB)).toEqual([]);
    expect(v3.query.getChildren(rootA)).toEqual([]);
    expect(v3.query.getChildren(rootB).map((n) => n.id)).toEqual([mid]);
    expect(v3.query.getOutgoingEdges(rootA).map((e) => e.id)).toEqual([e1]);
    expect(v3.query.getOutgoingEdges(rootB).map((e) => e.id)).toEqual([e2]);
    expect(v3.query.getIncomingEdges(leaf).map((e) => e.id)).toEqual([e1, e2, selfEdge]);

    // Failed transaction and net-zero transaction leave v3 intact.
    expect(() =>
      kernel.transact((tx) => {
        tx.nodes.replace(rootB, { ...tx.query.getNode(rootB)!, parentId: leaf });
      }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_GRAPH' }));
    expect(kernel.read()).toBe(v3);

    expect(
      kernel.transact((tx) => {
        const cur = tx.query.getNode(leaf)!;
        tx.nodes.replace(leaf, { ...cur, position: { x: 1, y: 1 } });
        tx.nodes.replace(leaf, cur);
      }),
    ).toBeNull();
    expect(kernel.read()).toBe(v3);

    // Reverse and forward applyChangeSet replay restores exact topology and data.
    const c4 = kernel.transact((tx) => tx.applyChangeSet(c3.changeSet, 'reverse'))!;
    expect(c4.after.query.getChildren(rootA).map((n) => n.id)).toEqual([mid]);
    expect(c4.after.query.getChildren(rootB)).toEqual([]);
    expect(c4.after.query.getOutgoingEdges(rootA).map((e) => e.id)).toEqual([e1, e2]);
    expect(c4.after.query.getOutgoingEdges(rootB)).toEqual([]);

    const c5 = kernel.transact((tx) => tx.applyChangeSet(c3.changeSet, 'forward'))!;
    expect(c5.after.query.getChildren(rootB).map((n) => n.id)).toEqual([mid]);
    expect(c5.after.query.getOutgoingEdges(rootB).map((e) => e.id)).toEqual([e2]);

    // Public Snapshot arrays and Query relation arrays remain real frozen Arrays.
    for (const collection of [
      v3.snapshot.nodes,
      v3.snapshot.edges,
      v3.query.getChildren(rootB),
      v3.query.getChildren(rootA),
      v3.query.getOutgoingEdges(rootA),
      v3.query.getIncidentEdges(leaf),
    ]) {
      expect(Array.isArray(collection)).toBe(true);
      expect(Object.getPrototypeOf(collection)).toBe(Array.prototype);
      expect(Object.isFrozen(collection)).toBe(true);
      if (collection.length > 0) {
        expect(Object.getOwnPropertyDescriptor(collection, 0)).toMatchObject({
          writable: false,
          configurable: false,
          enumerable: true,
        });
      }
    }
  });
});
