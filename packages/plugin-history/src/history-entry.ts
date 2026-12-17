import type { CanvasEdge, CanvasNode, ChangeSet, EdgeId, GraphChange, NodeId } from '@nodebraid/kernel';

type NodeGraphChange = Extract<GraphChange, { readonly entity: 'node' }>;
type EdgeGraphChange = Extract<GraphChange, { readonly entity: 'edge' }>;

type EntryState =
  | { readonly kind: 'materialized'; readonly changes: readonly GraphChange[] }
  | {
      readonly kind: 'folding';
      readonly nodes: Map<NodeId, NodeGraphChange>;
      readonly edges: Map<EdgeId, EdgeGraphChange>;
    };

export interface CoalesceCursor {
  readonly lastChangeSet: ChangeSet;
  readonly lastTimestamp: number;
}

export interface HistoryEntry {
  state: EntryState;
  /** Present only while this entry remains eligible for automatic shouldCoalesce merging. */
  coalesce: CoalesceCursor | undefined;
}

export function createHistoryEntry(changeSet: ChangeSet, coalesce: CoalesceCursor | undefined): HistoryEntry {
  return {
    state: { kind: 'materialized', changes: changeSet.changes },
    coalesce,
  };
}

export function sealHistoryEntry(entry: HistoryEntry): void {
  entry.coalesce = undefined;
}

/**
 * Folds a sequential ChangeSet into an open HistoryEntry using Kernel entity equality.
 * Returns false when the combined net change is empty so the caller can drop the entry.
 */
export function foldIntoHistoryEntry(
  entry: HistoryEntry,
  changeSet: ChangeSet,
  coalesce: CoalesceCursor | undefined,
): boolean {
  let nodes: Map<NodeId, NodeGraphChange>;
  let edges: Map<EdgeId, EdgeGraphChange>;
  if (entry.state.kind === 'folding') {
    nodes = entry.state.nodes;
    edges = entry.state.edges;
  } else {
    nodes = new Map();
    edges = new Map();
    for (const change of entry.state.changes) {
      if (change.entity === 'node') nodes.set(change.id, change);
      else edges.set(change.id, change);
    }
    entry.state = { kind: 'folding', nodes, edges };
  }

  for (const change of changeSet.changes) {
    if (change.entity === 'node') {
      const existing = nodes.get(change.id);
      if (!existing) {
        nodes.set(change.id, change);
      } else if (canvasNodesEqual(existing.before, change.after)) {
        nodes.delete(change.id);
      } else {
        nodes.set(
          change.id,
          Object.freeze({ entity: 'node', id: change.id, before: existing.before, after: change.after }),
        );
      }
    } else {
      const existing = edges.get(change.id);
      if (!existing) {
        edges.set(change.id, change);
      } else if (canvasEdgesEqual(existing.before, change.after)) {
        edges.delete(change.id);
      } else {
        edges.set(
          change.id,
          Object.freeze({ entity: 'edge', id: change.id, before: existing.before, after: change.after }),
        );
      }
    }
  }

  entry.coalesce = coalesce;
  return nodes.size > 0 || edges.size > 0;
}

export function getReplayChangeSet(entry: HistoryEntry): ChangeSet {
  if (entry.state.kind === 'folding') {
    const foldedNodes = [...entry.state.nodes.values()].sort((left, right) => compareIds(left.id, right.id));
    const foldedEdges = [...entry.state.edges.values()].sort((left, right) => compareIds(left.id, right.id));
    entry.state = {
      kind: 'materialized',
      changes: Object.freeze([...foldedNodes, ...foldedEdges]),
    };
  }
  return Object.freeze({
    beforeRevision: 0,
    revision: 1,
    changes: entry.state.changes,
  });
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

// Keep exact field-level parity with packages/kernel/src/entity-values.ts without modifying Kernel exports.
function canvasNodesEqual(left: CanvasNode | null, right: CanvasNode | null): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return (
    left.id === right.id &&
    left.type === right.type &&
    left.position.x === right.position.x &&
    left.position.y === right.position.y &&
    left.size?.width === right.size?.width &&
    left.size?.height === right.size?.height &&
    left.parentId === right.parentId &&
    Object.is(left.data, right.data)
  );
}

function canvasEdgesEqual(left: CanvasEdge | null, right: CanvasEdge | null): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return (
    left.id === right.id &&
    left.type === right.type &&
    left.source.nodeId === right.source.nodeId &&
    left.source.portId === right.source.portId &&
    left.target.nodeId === right.target.nodeId &&
    left.target.portId === right.target.portId &&
    edgeWaypointsEqual(left.waypoints, right.waypoints) &&
    Object.is(left.data, right.data)
  );
}

function edgeWaypointsEqual(left: CanvasEdge['waypoints'], right: CanvasEdge['waypoints']): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index]!.x !== right[index]!.x || left[index]!.y !== right[index]!.y) return false;
  }
  return true;
}
