import { applyChangeSetToDraft } from './change-set';
import { createCanvasView } from './canvas-view';
import type {
  CanvasCommit,
  CanvasEdge,
  CanvasKernel,
  CanvasNode,
  ChangeDirection,
  ChangeSet,
  EntityWriter,
  GraphChange,
  TransactionContext,
  TransactionMetadata,
} from './contracts';
import { collectEntityChanges, createEntityWriter } from './entity-collection';
import { canvasEdgesEqual, canvasNodesEqual, freezeCanvasEdge, freezeCanvasNode } from './entity-values';
import { createDraftCanvasQuery, createSpatialIndexSlot, GraphIndex, type SpatialIndexSlot } from './graph-index';
import { describeGraphIssues, validateGraph } from './graph-validation';
import { edgeId, nodeId, type EdgeId, type NodeId } from './identifiers';
import {
  EMPTY_TRUSTED_NODE_DELTAS,
  registerTrustedKernelSnapshot,
  registerTrustedKernelView,
  type TrustedKernelNodeDelta,
} from './internal-lineage';
import { KernelError } from './kernel-error';
import { compareIds, findIndexById } from './ordering';
import { incrementRevision } from './revision';

/** Creates one empty revision-zero Document with no Runtime or Renderer lifecycle attached. */
export function createCanvasKernel(): CanvasKernel {
  let nodes = new Map<NodeId, CanvasNode>();
  let edges = new Map<EdgeId, CanvasEdge>();
  let index = new GraphIndex();
  let sizedSpatialSlot: SpatialIndexSlot = createSpatialIndexSlot();
  let unsizedSpatialSlot: SpatialIndexSlot = createSpatialIndexSlot();
  // Unfrozen canonical backing arrays avoid slow element-wise copying from frozen Snapshot arrays.
  let sortedNodesBacking: CanvasNode[] = [];
  let sortedEdgesBacking: CanvasEdge[] = [];
  const kernelIdentity = Object.freeze({});
  let view = createCanvasView(0, nodes, edges, index, Object.freeze([]), Object.freeze([]), {
    sized: sizedSpatialSlot,
    unsized: unsizedSpatialSlot,
  });
  registerTrustedKernelView(view);
  registerTrustedKernelSnapshot(view.snapshot, {
    kernelIdentity,
    previousSnapshot: undefined,
    nodeDeltas: EMPTY_TRUSTED_NODE_DELTAS,
    nodeChangesEmpty: false,
    nodes,
    edges,
    index,
  });
  let transactionActive = false;

  return Object.freeze({
    read: () => view,
    transact(callback: (transaction: TransactionContext) => void, metadata?: TransactionMetadata): CanvasCommit | null {
      if (transactionActive) {
        throw new KernelError(
          'TRANSACTION_REENTRANT',
          'A Transaction is already active for this Kernel.',
          Object.freeze({}),
        );
      }
      const before = view;
      // Committed Maps and GraphIndex are never mutated; Draft copies are forked lazily on first write.
      let draftNodes: Map<NodeId, CanvasNode> = nodes;
      let draftEdges: Map<EdgeId, CanvasEdge> = edges;
      let nodesCloned = false;
      let edgesCloned = false;
      const getDraftNodes = (): ReadonlyMap<NodeId, CanvasNode> => draftNodes;
      const getDraftEdges = (): ReadonlyMap<EdgeId, CanvasEdge> => draftEdges;
      const getMutableDraftNodes = (): Map<NodeId, CanvasNode> => {
        if (!nodesCloned) {
          draftNodes = new Map(nodes);
          nodesCloned = true;
        }
        return draftNodes;
      };
      const getMutableDraftEdges = (): Map<EdgeId, CanvasEdge> => {
        if (!edgesCloned) {
          draftEdges = new Map(edges);
          edgesCloned = true;
        }
        return draftEdges;
      };
      const draftIndex = index.fork();
      const touchedNodeIds = new Set<NodeId>();
      const touchedEdgeIds = new Set<EdgeId>();
      let transactionOpen = true;
      const assertTransactionOpen = (): void => {
        if (!transactionOpen) {
          throw new KernelError('TRANSACTION_CLOSED', 'Transaction Context is closed.', Object.freeze({}));
        }
      };
      const query = createDraftCanvasQuery(getDraftNodes, getDraftEdges, draftIndex, assertTransactionOpen);
      const nodeWriter: EntityWriter<NodeId, CanvasNode> = createEntityWriter({
        kind: 'node',
        getDraft: getDraftNodes,
        getMutableDraft: getMutableDraftNodes,
        touchedIds: touchedNodeIds,
        validateId: nodeId,
        freeze: freezeCanvasNode,
        assertOpen: assertTransactionOpen,
        onAdd: (node) => draftIndex.addNode(node),
        onReplace: (oldNode, newNode) => draftIndex.replaceNode(oldNode, newNode),
        onRemove: (node) => draftIndex.removeNode(node),
      });
      const edgeWriter: EntityWriter<EdgeId, CanvasEdge> = createEntityWriter({
        kind: 'edge',
        getDraft: getDraftEdges,
        getMutableDraft: getMutableDraftEdges,
        touchedIds: touchedEdgeIds,
        validateId: edgeId,
        freeze: freezeCanvasEdge,
        assertOpen: assertTransactionOpen,
        onAdd: (edge) => draftIndex.addEdge(edge),
        onReplace: (oldEdge, newEdge) => draftIndex.replaceEdge(oldEdge, newEdge),
        onRemove: (edge) => draftIndex.removeEdge(edge),
      });
      const transaction: TransactionContext = Object.freeze({
        query,
        nodes: nodeWriter,
        edges: edgeWriter,
        applyChangeSet(changeSet: ChangeSet, direction: ChangeDirection): void {
          assertTransactionOpen();
          applyChangeSetToDraft(changeSet, direction, getDraftNodes, getDraftEdges, nodeWriter, edgeWriter);
        },
      });

      transactionActive = true;
      try {
        let callbackResult: unknown;
        try {
          callbackResult = callback(transaction);
        } finally {
          // Close Draft capabilities before inspecting the callback result or metadata.
          transactionOpen = false;
        }
        if (isThenable(callbackResult)) {
          throw new KernelError(
            'ASYNC_TRANSACTION',
            'Transaction callback must complete synchronously.',
            Object.freeze({}),
          );
        }

        // Intermediate states may be incomplete; only the final Draft is subject to structural validation.
        const issues = validateGraph(nodes, draftNodes, draftEdges, draftIndex, touchedNodeIds, touchedEdgeIds);
        if (issues.length > 0) {
          throw new KernelError(
            'INVALID_GRAPH',
            'The final graph is invalid.',
            Object.freeze({ issues: describeGraphIssues(issues) }),
          );
        }
        // Coalesce repeated writes into the original before and final after values, dropping net-zero entries.
        const nodeChanges = collectEntityChanges('node', nodes, draftNodes, touchedNodeIds, canvasNodesEqual);
        const edgeChanges = collectEntityChanges('edge', edges, draftEdges, touchedEdgeIds, canvasEdgesEqual);
        const changes: readonly GraphChange[] = Object.freeze([...nodeChanges, ...edgeChanges]);
        if (changes.length === 0) return null;

        const revision = incrementRevision(before.snapshot.revision);
        if (revision === null) {
          throw new KernelError(
            'REVISION_OVERFLOW',
            'Kernel revision cannot exceed Number.MAX_SAFE_INTEGER.',
            Object.freeze({ revision: before.snapshot.revision }),
          );
        }

        const nextNodesBacking = updateSortedEntities(sortedNodesBacking, nodes, draftNodes, touchedNodeIds);
        const nextEdgesBacking = updateSortedEntities(sortedEdgesBacking, edges, draftEdges, touchedEdgeIds);
        const nextSnapshotNodes =
          nextNodesBacking === null ? before.snapshot.nodes : Object.freeze(nextNodesBacking.slice());
        const nextSnapshotEdges =
          nextEdgesBacking === null ? before.snapshot.edges : Object.freeze(nextEdgesBacking.slice());
        const committedIndex = draftIndex.mutated ? draftIndex : index;
        if (committedIndex === draftIndex) committedIndex.seal();

        const { sizedChanged, unsizedChanged } = detectSpatialGeometryChanges(nodeChanges);
        const nextSizedSpatialSlot = sizedChanged ? createSpatialIndexSlot() : sizedSpatialSlot;
        const nextUnsizedSpatialSlot = unsizedChanged ? createSpatialIndexSlot() : unsizedSpatialSlot;

        const after = createCanvasView(
          revision,
          draftNodes,
          draftEdges,
          committedIndex,
          nextSnapshotNodes,
          nextSnapshotEdges,
          { sized: nextSizedSpatialSlot, unsized: nextUnsizedSpatialSlot },
        );
        const nodeDeltas: readonly TrustedKernelNodeDelta[] =
          nodeChanges.length === 0
            ? EMPTY_TRUSTED_NODE_DELTAS
            : Object.freeze(
                nodeChanges.map((change) =>
                  Object.freeze({
                    id: change.id as NodeId,
                    after: change.after as CanvasNode | null,
                  }),
                ),
              );
        registerTrustedKernelView(after);
        registerTrustedKernelSnapshot(after.snapshot, {
          kernelIdentity,
          previousSnapshot: before.snapshot,
          nodeDeltas,
          nodeChangesEmpty: nodeChanges.length === 0,
          nodes: draftNodes,
          edges: draftEdges,
          index: committedIndex,
        });
        const origin = metadata?.origin;
        const commandId = metadata?.commandId;
        const changeSet: ChangeSet = Object.freeze({
          beforeRevision: before.snapshot.revision,
          revision,
          ...(origin === undefined ? {} : { origin }),
          ...(commandId === undefined ? {} : { commandId }),
          changes,
        });

        const commit = Object.freeze({ before, after, changeSet });
        // Publish only after every potentially throwing preparation step succeeds.
        nodes = draftNodes;
        edges = draftEdges;
        index = committedIndex;
        sizedSpatialSlot = nextSizedSpatialSlot;
        unsizedSpatialSlot = nextUnsizedSpatialSlot;
        if (nextNodesBacking !== null) sortedNodesBacking = nextNodesBacking;
        if (nextEdgesBacking !== null) sortedEdgesBacking = nextEdgesBacking;
        view = after;
        return commit;
      } finally {
        transactionActive = false;
      }
    },
  });
}

function updateSortedEntities<Id extends string, Entity extends { readonly id: Id }>(
  previousSorted: readonly Entity[],
  previousMap: ReadonlyMap<Id, Entity>,
  draftMap: ReadonlyMap<Id, Entity>,
  touchedIds: ReadonlySet<Id>,
): Entity[] | null {
  if (touchedIds.size === 0) return null;
  let hasEffectiveTouch = false;
  let structureChanged = false;
  for (const id of touchedIds) {
    const hadBefore = previousMap.has(id);
    const hasAfter = draftMap.has(id);
    if (!hadBefore && !hasAfter) continue;
    hasEffectiveTouch = true;
    if (hadBefore !== hasAfter) {
      structureChanged = true;
      break;
    }
  }
  if (!hasEffectiveTouch) return null;

  if (!structureChanged) {
    if (touchedIds.size * 8 > previousSorted.length && previousSorted.length > 0) {
      const next = new Array<Entity>(previousSorted.length);
      for (let position = 0; position < previousSorted.length; position += 1) {
        const entity = previousSorted[position]!;
        next[position] = touchedIds.has(entity.id) ? draftMap.get(entity.id)! : entity;
      }
      return next;
    }
    const next = previousSorted.slice();
    for (const id of touchedIds) {
      const entity = draftMap.get(id);
      if (entity === undefined) continue;
      const position = findIndexById(next, id);
      next[position] = entity;
    }
    return next;
  }

  if (previousSorted.length === 0 || touchedIds.size * 8 > previousSorted.length) {
    return [...draftMap.values()].sort((left, right) => compareIds(left.id, right.id));
  }

  const added: Entity[] = [];
  for (const id of touchedIds) {
    if (!previousMap.has(id)) {
      const entity = draftMap.get(id);
      if (entity !== undefined) added.push(entity);
    }
  }
  if (added.length > 1) added.sort((left, right) => compareIds(left.id, right.id));

  const next = new Array<Entity>(draftMap.size);
  let writeIndex = 0;
  let previousIndex = 0;
  let addedIndex = 0;
  while (previousIndex < previousSorted.length || addedIndex < added.length) {
    const previousEntity = previousSorted[previousIndex];
    if (previousEntity !== undefined && touchedIds.has(previousEntity.id) && !draftMap.has(previousEntity.id)) {
      previousIndex += 1;
      continue;
    }
    const addedEntity = added[addedIndex];
    if (previousEntity === undefined) {
      next[writeIndex] = addedEntity!;
      writeIndex += 1;
      addedIndex += 1;
    } else if (addedEntity === undefined || compareIds(previousEntity.id, addedEntity.id) < 0) {
      next[writeIndex] = touchedIds.has(previousEntity.id) ? draftMap.get(previousEntity.id)! : previousEntity;
      writeIndex += 1;
      previousIndex += 1;
    } else {
      next[writeIndex] = addedEntity;
      writeIndex += 1;
      addedIndex += 1;
    }
  }
  return next;
}

function detectSpatialGeometryChanges(nodeChanges: readonly GraphChange[]): {
  readonly sizedChanged: boolean;
  readonly unsizedChanged: boolean;
} {
  let sizedChanged = false;
  let unsizedChanged = false;
  for (const change of nodeChanges) {
    if (change.entity !== 'node') continue;
    const before = change.before;
    const after = change.after;
    if (before === null && after !== null) {
      if (after.size === undefined) unsizedChanged = true;
      else sizedChanged = true;
    } else if (before !== null && after === null) {
      if (before.size === undefined) unsizedChanged = true;
      else sizedChanged = true;
    } else if (before !== null && after !== null) {
      const beforeSized = before.size !== undefined;
      const afterSized = after.size !== undefined;
      if (beforeSized !== afterSized) {
        sizedChanged = true;
        unsizedChanged = true;
      } else if (beforeSized) {
        if (
          before.position.x !== after.position.x ||
          before.position.y !== after.position.y ||
          before.size!.width !== after.size!.width ||
          before.size!.height !== after.size!.height
        ) {
          sizedChanged = true;
        }
      } else if (before.position.x !== after.position.x || before.position.y !== after.position.y) {
        unsizedChanged = true;
      }
    }
    if (sizedChanged && unsizedChanged) break;
  }
  return { sizedChanged, unsizedChanged };
}

function isThenable(value: unknown): boolean {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return false;
  // Async functions are assignable to a void callback in TypeScript, so the runtime guard is intentional.
  return typeof Reflect.get(value, 'then') === 'function';
}
