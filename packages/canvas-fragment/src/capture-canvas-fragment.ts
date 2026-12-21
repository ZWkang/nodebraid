import type { CanvasEdge, CanvasNode, CanvasQuery, CanvasView, EdgeId, NodeId } from '@nodebraid/kernel';

import { CanvasFragmentError } from './canvas-fragment-error';
import type { CanvasFragment, CanvasFragmentSelection } from './contracts';
import { mapArrayValues } from './map-array-values';

export function captureCanvasFragment(view: CanvasView, selection: CanvasFragmentSelection): CanvasFragment | null {
  if (typeof selection !== 'object' || selection === null || Array.isArray(selection)) {
    throwInvalidSelection('Canvas Fragment Selection is malformed.');
  }
  const rawNodeIds = selection.nodeIds;
  if (!Array.isArray(rawNodeIds)) {
    throwInvalidSelection('Canvas Fragment Selection Node IDs must be an array.');
  }
  const capturedNodeIds = mapArrayValues(
    rawNodeIds,
    (id) => {
      if (typeof id !== 'string' || id.length === 0) {
        throwInvalidSelection('Canvas Fragment Selection Node ID is invalid.');
      }
      return id as NodeId;
    },
    () => throwInvalidSelection('Canvas Fragment Selection Node IDs length is invalid.'),
  );
  const rawEdgeIds = selection.edgeIds;
  if (!Array.isArray(rawEdgeIds)) {
    throwInvalidSelection('Canvas Fragment Selection Edge IDs must be an array.');
  }
  const capturedEdgeIds = mapArrayValues(
    rawEdgeIds,
    (id) => {
      if (typeof id !== 'string' || id.length === 0) {
        throwInvalidSelection('Canvas Fragment Selection Edge ID is invalid.');
      }
      return id as EdgeId;
    },
    () => throwInvalidSelection('Canvas Fragment Selection Edge IDs length is invalid.'),
  );
  const nodeIdSet = new Set(capturedNodeIds);
  if (nodeIdSet.size === 0) return null;
  const query = view.query;
  const nodeIds = [...nodeIdSet].sort(compareIds);
  const nodes = nodeIds.map((id) => requireNode(query, id));
  const edgesById = new Map<EdgeId, CanvasEdge>();
  for (const nodeId of nodeIds) {
    for (const edge of query.getIncidentEdges(nodeId)) {
      if (nodeIdSet.has(edge.source.nodeId) && nodeIdSet.has(edge.target.nodeId)) edgesById.set(edge.id, edge);
    }
  }
  const edges = [...edgesById.values()].sort((left, right) => compareIds(left.id, right.id));
  const internalEdgeIds = new Set(edges.map((edge) => edge.id));
  const selectedEdgeIds = [...new Set(capturedEdgeIds)].filter((id) => internalEdgeIds.has(id)).sort(compareIds);
  return Object.freeze({
    type: 'nodebraid.canvas-fragment',
    nodes: Object.freeze(nodes),
    edges: Object.freeze(edges),
    selection: Object.freeze({ nodeIds: Object.freeze(nodeIds), edgeIds: Object.freeze(selectedEdgeIds) }),
  });
}

function requireNode(query: CanvasQuery, id: NodeId): CanvasNode {
  const node = query.getNode(id);
  if (!node) throw new Error('Canvas Fragment source Node is unavailable.');
  return node;
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function throwInvalidSelection(message: string): never {
  throw new CanvasFragmentError('INVALID_FRAGMENT', message);
}
