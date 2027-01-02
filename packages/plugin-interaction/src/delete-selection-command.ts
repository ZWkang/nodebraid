import { edgeId, nodeId, type CanvasEdge, type CanvasNode, type EdgeId, type NodeId } from '@nodebraid/kernel';
import { getTrustedKernelSnapshotIndex } from '@nodebraid/kernel/internal';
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

    for (const id of nodeIds) {
      requireEvidenceNode(evidence, id);
    }
    const deletionNodeIds = new Set(nodeIds);
    const queue = [...nodeIds];
    const evidenceChildrenByParent = new Map<NodeId, NodeId[]>();
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const parentId = queue[cursor]!;
      const children = evidence.getChildren(parentId).map((child) => child.id);
      evidenceChildrenByParent.set(parentId, children);
      for (const childId of children) {
        if (deletionNodeIds.has(childId)) continue;
        deletionNodeIds.add(childId);
        queue.push(childId);
      }
    }
    const nodesToDelete = [...deletionNodeIds].sort(compareIds).map((id) => requireEvidenceNode(evidence, id));

    const deletionEdges = new Map<EdgeId, CanvasEdge>();
    for (const selectedEdgeId of selectedEdgeIds) {
      const edge = evidence.getEdge(selectedEdgeId);
      if (!edge) throwInvalidDelete('Delete Selection evidence does not contain a selected Edge.');
      deletionEdges.set(edge.id, edge);
    }
    const evidenceIncidentByNode = new Map<NodeId, EdgeId[]>();
    for (const id of deletionNodeIds) {
      const incident = evidence.getIncidentEdges(id);
      evidenceIncidentByNode.set(
        id,
        incident.map((edge) => edge.id),
      );
      for (const edge of incident) deletionEdges.set(edge.id, edge);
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

function captureDeleteSelectionInput(value: unknown) {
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

function captureSnapshot(value: unknown) {
  if (!isRecord(value)) throwInvalidDeleteInput();
  const trusted = getTrustedKernelSnapshotIndex(value as unknown as DeleteSelectionInput['evidence']);
  if (trusted) return trusted;
  const revision = value.revision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) throwInvalidDeleteInput();
  const nodes = captureArray(value.nodes, isCanvasNode);
  const edges = captureArray(value.edges, isCanvasEdge);
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const edgesById = new Map(edges.map((edge) => [edge.id, edge]));
  const children = new Map<NodeId, CanvasNode[]>();
  const incident = new Map<NodeId, CanvasEdge[]>();
  for (const node of nodes) {
    const parentId = node.parentId;
    if (parentId !== undefined) pushToBucket(children, parentId, node);
  }
  for (const edge of edges) {
    const source = edge.source.nodeId;
    const target = edge.target.nodeId;
    pushToBucket(incident, source, edge);
    if (source !== target) pushToBucket(incident, target, edge);
  }
  for (const bucket of children.values()) bucket.sort(compareEntities);
  for (const bucket of incident.values()) bucket.sort(compareEntities);
  return {
    getNode: (id: NodeId) => nodesById.get(id),
    getEdge: (id: EdgeId) => edgesById.get(id),
    getChildren: (id: NodeId) => children.get(id) ?? [],
    getIncidentEdges: (id: NodeId) => incident.get(id) ?? [],
  };
}

function requireEvidenceNode(evidence: ReturnType<typeof captureSnapshot>, id: NodeId): CanvasNode {
  const node = evidence.getNode(id);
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
