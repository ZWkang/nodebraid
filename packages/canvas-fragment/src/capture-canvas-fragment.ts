import {
  getNodeDescendants,
  type CanvasEdge,
  type CanvasNode,
  type CanvasQuery,
  type CanvasView,
  type EdgeId,
  type NodeId,
} from '@nodebraid/kernel';

import { CanvasFragmentError } from './canvas-fragment-error';
import type { CanvasFragment, CanvasFragmentSelection, CaptureCanvasFragmentOptions } from './contracts';
import { mapArrayValues } from './map-array-values';

export function captureCanvasFragment(
  view: CanvasView,
  selection: CanvasFragmentSelection,
  options?: CaptureCanvasFragmentOptions,
): CanvasFragment | null {
  if (typeof selection !== 'object' || selection === null || Array.isArray(selection)) {
    throwInvalidSelection('Canvas Fragment Selection is malformed.');
  }
  const includeDescendants = acceptCaptureOptions(options);
  const capturedNodeIds = captureSelectionIds<NodeId>(selection.nodeIds, 'Node');
  const capturedEdgeIds = captureSelectionIds<EdgeId>(selection.edgeIds, 'Edge');
  const nodeIdSet = new Set(capturedNodeIds);
  if (nodeIdSet.size === 0) return null;
  const query = view.query;
  if (includeDescendants) {
    for (const id of capturedNodeIds) {
      requireNode(query, id);
      for (const descendant of getNodeDescendants(view, id)) {
        nodeIdSet.add(descendant.id);
      }
    }
  }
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

function acceptCaptureOptions(options: CaptureCanvasFragmentOptions | undefined): boolean {
  if (options === undefined) return false;
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throwInvalidSelection('Canvas Fragment capture options must be an object.');
  }
  for (const key of Reflect.ownKeys(options)) {
    if (key !== 'includeDescendants') {
      throwInvalidSelection('Canvas Fragment capture options contain an unknown field.');
    }
  }
  const includeDescendants = options.includeDescendants;
  if (includeDescendants !== undefined && typeof includeDescendants !== 'boolean') {
    throwInvalidSelection('Canvas Fragment capture includeDescendants must be a boolean.');
  }
  return includeDescendants ?? false;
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
