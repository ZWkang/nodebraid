import {
  canvasEdgesEqual,
  canvasNodesEqual,
  type ChangeSet,
  type EdgeId,
  type GraphChange,
  type NodeId,
} from '@nodebraid/kernel';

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
  weight: number;
  state: EntryState;
  /** Present only while this entry remains eligible for automatic shouldCoalesce merging. */
  coalesce: CoalesceCursor | undefined;
  /** Last Commit revision folded into this entry while unsealed for explicit continuation; undefined once sealed. */
  mergeableRevision: number | undefined;
}

export function createHistoryEntry(changeSet: ChangeSet, coalesce: CoalesceCursor | undefined): HistoryEntry {
  return {
    weight: 0,
    state: { kind: 'materialized', changes: changeSet.changes },
    coalesce,
    mergeableRevision: changeSet.revision,
  };
}

export function sealHistoryEntry(entry: HistoryEntry): void {
  entry.coalesce = undefined;
  entry.mergeableRevision = undefined;
}

export type FoldHistoryEntryResult = 'folded' | 'net-zero' | 'non-adjacent';

/**
 * Folds a sequential ChangeSet into an open HistoryEntry using Kernel entity equality.
 * Returns 'non-adjacent' without mutating the entry if an entity changed between commits
 * (for example due to a commit excluded by shouldRecord), or 'net-zero' when the combined
 * net change is empty so the caller can drop the entry.
 */
export function foldIntoHistoryEntry(
  entry: HistoryEntry,
  changeSet: ChangeSet,
  coalesce: CoalesceCursor | undefined,
): FoldHistoryEntryResult {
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
  }

  for (const change of changeSet.changes) {
    if (change.entity === 'node') {
      const existing = nodes.get(change.id);
      if (existing && !canvasNodesEqual(existing.after, change.before)) return 'non-adjacent';
    } else {
      const existing = edges.get(change.id);
      if (existing && !canvasEdgesEqual(existing.after, change.before)) return 'non-adjacent';
    }
  }

  if (entry.state.kind !== 'folding') {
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
  entry.mergeableRevision = changeSet.revision;
  return nodes.size > 0 || edges.size > 0 ? 'folded' : 'net-zero';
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

export function measureHistoryEntry(
  { state }: HistoryEntry,
  limit: number,
  weigh: ((change: GraphChange) => number) | undefined,
): number {
  if (!weigh) return state.kind === 'materialized' ? state.changes.length : state.nodes.size + state.edges.size;
  let total = 0;
  const batches = state.kind === 'materialized' ? [state.changes] : [state.nodes.values(), state.edges.values()];
  for (const changes of batches) {
    for (const change of changes) {
      const weight = weigh(change);
      // All oversized entries are equivalent. Never accumulate imprecise sums.
      if (weight > limit - total) return limit + 1;
      total += weight;
    }
  }
  return total;
}
