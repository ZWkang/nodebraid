import { edgeId, nodeId, type CanvasEdge, type CanvasNode, type EdgeId, type NodeId } from '@nodebraid/kernel';
import { defineCommand, type CommandHandler } from '@nodebraid/plugin-command';
import type { KernelService } from '@nodebraid/plugin-kernel';

import type { DeleteSelectionInput, DeleteSelectionResult } from './contracts';
import { isCanvasEdge, isCanvasNode, isRecord } from './canvas-value-validation';
import { InteractionError } from './interaction-error';

export const deleteSelectionCommand = defineCommand<DeleteSelectionInput, DeleteSelectionResult>(
  'interaction.selection.delete',
);

/** @internal */
export function createDeleteSelectionHandler(
  kernel: KernelService,
): CommandHandler<DeleteSelectionInput, DeleteSelectionResult> {
  return (input, execution) => {
    execution.signal.throwIfAborted();
    const { selection, evidence } = captureDeleteSelectionInput(input);
    const nodeIds = canonicalIds(selection.nodeIds);
    const selectedEdgeIds = canonicalIds(selection.edgeIds);
    if (nodeIds.length === 0 && selectedEdgeIds.length === 0) return null;

    const evidenceNodes = new Map<NodeId, CanvasNode>();
    const evidenceChildrenByParent = new Map<NodeId, NodeId[]>();
    for (const node of evidence.nodes) {
      const id = node.id;
      const parentId = node.parentId;
      evidenceNodes.set(id, node);
      if (parentId !== undefined) pushToBucket(evidenceChildrenByParent, parentId, id);
    }
    for (const childIds of evidenceChildrenByParent.values()) {
      childIds.sort(compareIds);
    }
    const evidenceEdges = new Map(evidence.edges.map((edge) => [edge.id, edge]));

    for (const id of nodeIds) {
      requireEvidenceNode(evidenceNodes, id);
    }
    const deletionNodeIds = new Set<NodeId>();
    const queue: NodeId[] = [];
    for (const id of nodeIds) {
      if (deletionNodeIds.has(id)) continue;
      deletionNodeIds.add(id);
      queue.push(id);
    }
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const children = evidenceChildrenByParent.get(queue[cursor]!);
      if (!children) continue;
      for (const childId of children) {
        if (deletionNodeIds.has(childId)) continue;
        deletionNodeIds.add(childId);
        queue.push(childId);
      }
    }
    const nodesToDelete = [...deletionNodeIds].sort(compareIds).map((id) => requireEvidenceNode(evidenceNodes, id));

    const deletionEdges = new Map<EdgeId, CanvasEdge>();
    for (const selectedEdgeId of selectedEdgeIds) {
      const edge = evidenceEdges.get(selectedEdgeId);
      if (!edge) throwInvalidDelete('Delete Selection evidence does not contain a selected Edge.');
      deletionEdges.set(edge.id, edge);
    }
    const evidenceIncidentByNode = new Map<NodeId, EdgeId[]>();
    for (const edge of evidence.edges) {
      const sourceNodeId = edge.source.nodeId;
      const targetNodeId = edge.target.nodeId;
      const sourceDeleted = deletionNodeIds.has(sourceNodeId);
      const targetDeleted = deletionNodeIds.has(targetNodeId);
      if (sourceDeleted || targetDeleted) {
        const id = edge.id;
        deletionEdges.set(id, edge);
        if (sourceDeleted) pushToBucket(evidenceIncidentByNode, sourceNodeId, id);
        if (targetDeleted && targetNodeId !== sourceNodeId) {
          pushToBucket(evidenceIncidentByNode, targetNodeId, id);
        }
      }
    }
    for (const incidentIds of evidenceIncidentByNode.values()) {
      incidentIds.sort(compareIds);
    }
    const edges = [...deletionEdges.values()].sort(compareEntities);

    return kernel.transact(
      (transaction) => {
        for (const node of nodesToDelete) {
          if (transaction.query.getNode(node.id) !== node) throwStaleSelection();
          const currentChildIds = transaction.query.getChildren(node.id).map((child) => child.id);
          const evidenceChildIds = evidenceChildrenByParent.get(node.id) ?? [];
          if (!arraysEqual(currentChildIds, evidenceChildIds)) throwStaleSelection();
          const currentIncidentIds = transaction.query.getIncidentEdges(node.id).map((edge) => edge.id);
          const evidenceIncidentIds = evidenceIncidentByNode.get(node.id) ?? [];
          if (!arraysEqual(currentIncidentIds, evidenceIncidentIds)) throwStaleSelection();
        }
        for (const edge of edges) {
          if (transaction.query.getEdge(edge.id) !== edge) throwStaleSelection();
        }
        for (const edge of edges) transaction.edges.remove(edge.id);
        for (const node of nodesToDelete) transaction.nodes.remove(node.id);
      },
      { origin: 'interaction', commandId: execution.commandId },
    );
  };
}

function captureDeleteSelectionInput(value: unknown): DeleteSelectionInput {
  if (!isRecord(value)) throwInvalidDeleteInput();
  const selection = value.selection;
  if (!isRecord(selection)) throwInvalidDeleteInput();
  const nodeIds = captureSelectionIds(selection.nodeIds, nodeId);
  const edgeIds = captureSelectionIds(selection.edgeIds, edgeId);
  const evidence = captureSnapshot(value.evidence);
  return { selection: { nodeIds, edgeIds }, evidence };
}

function captureSelectionIds<Id extends string>(value: unknown, createId: (id: string) => Id): readonly Id[] {
  return captureArray(value, (id): id is string => typeof id === 'string' && id.length > 0).map(createId);
}

function captureArray<Value>(value: unknown, isValue: (value: unknown) => value is Value): readonly Value[] {
  if (!Array.isArray(value)) throwInvalidDeleteInput();
  const length = +value.length;
  const captured: Value[] = [];
  for (const index of Array.prototype.keys.call({ length })) {
    const entry: unknown = value[index];
    if (!isValue(entry)) throwInvalidDeleteInput();
    captured.push(entry);
  }
  return captured;
}

function throwInvalidDeleteInput(): never {
  throwInvalidDelete('Delete Selection Command input is malformed.');
}

function captureSnapshot(value: unknown): DeleteSelectionInput['evidence'] {
  if (!isRecord(value)) throwInvalidDeleteInput();
  const revision = value.revision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) throwInvalidDeleteInput();
  const nodes = captureArray(value.nodes, isCanvasNode);
  const edges = captureArray(value.edges, isCanvasEdge);
  return { revision, nodes, edges };
}

function requireEvidenceNode(nodes: ReadonlyMap<NodeId, CanvasNode>, id: NodeId): CanvasNode {
  const node = nodes.get(id);
  if (!node) throwInvalidDelete('Delete Selection evidence does not contain a selected Node.');
  return node;
}

function canonicalIds<Id extends string>(ids: readonly Id[]): readonly Id[] {
  return [...new Set(ids)].sort(compareIds);
}

function compareEntities(left: Readonly<{ id: string }>, right: Readonly<{ id: string }>): number {
  return compareIds(left.id, right.id);
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function arraysEqual<Id extends string>(left: readonly Id[], right: readonly Id[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function pushToBucket<Key, Value>(buckets: Map<Key, Value[]>, key: Key, value: Value): void {
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = [];
    buckets.set(key, bucket);
  }
  bucket.push(value);
}

function throwInvalidDelete(message: string): never {
  throw new InteractionError('INVALID_DELETE', message);
}

function throwStaleSelection(): never {
  throw new InteractionError('STALE_SELECTION', 'Delete Selection target evidence is stale.');
}
