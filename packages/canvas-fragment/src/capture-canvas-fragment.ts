import type { CanvasEdge, CanvasNode, CanvasQuery, CanvasView, EdgeId, NodeId } from '@nodebraid/kernel';

import { CanvasFragmentError } from './canvas-fragment-error';
import type { CanvasFragment, CanvasFragmentSelection } from './contracts';
import { mapArrayValues } from './map-array-values';

export function captureCanvasFragment(view: CanvasView, selection: CanvasFragmentSelection): CanvasFragment | null {
  if (typeof selection !== 'object' || selection === null || Array.isArray(selection)) {
    throwInvalidSelection('Canvas Fragment Selection is malformed.');
  }
  const capturedNodeIds = captureSelectionIds<NodeId>(selection.nodeIds, 'Node');
  const capturedEdgeIds = captureSelectionIds<EdgeId>(selection.edgeIds, 'Edge');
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

function captureSelectionIds<Id extends string>(value: unknown, entity: 'Node' | 'Edge'): Id[] {
  if (!Array.isArray(value)) {
    throwInvalidSelection(`Canvas Fragment Selection ${entity} IDs must be an array.`);
  }
  return mapArrayValues(
    value,
    (id) => {
      if (typeof id !== 'string' || id.length === 0) {
        throwInvalidSelection(`Canvas Fragment Selection ${entity} ID is invalid.`);
      }
      return id as Id;
    },
    () => throwInvalidSelection(`Canvas Fragment Selection ${entity} IDs length is invalid.`),
  );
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
