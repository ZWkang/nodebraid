import type { CanvasCommit, CanvasEdge, CanvasNode, CanvasSnapshot, CanvasView } from './contracts';
import type { GraphIndex } from './graph-index';
import type { EdgeId, NodeId } from './identifiers';
import { successors, type EntityLookup } from './paged-entities';

/** @internal */
export interface TrustedKernelNodeDelta {
  readonly id: NodeId;
  readonly after: CanvasNode | null;
}

/** @internal */
export interface TrustedKernelSnapshotStep {
  readonly nodeChangesEmpty: boolean;
  readonly nodeDeltas: readonly TrustedKernelNodeDelta[];
}

/** @internal */
export interface TrustedKernelSnapshotIndex {
  getNode(id: NodeId): CanvasNode | undefined;
  getEdge(id: EdgeId): CanvasEdge | undefined;
  getChildren(parentId: NodeId): readonly CanvasNode[];
  getIncidentEdges(nodeId: NodeId): readonly CanvasEdge[];
}

interface InternalKernelSnapshotLineage {
  readonly kernelIdentity: object;
  readonly previousSnapshotRef: WeakRef<CanvasSnapshot> | undefined;
  readonly nodeDeltas: readonly TrustedKernelNodeDelta[];
  readonly nodeChangesEmpty: boolean;
  readonly nodes: EntityLookup<NodeId, CanvasNode>;
  readonly edges: EntityLookup<EdgeId, CanvasEdge>;
  readonly index: GraphIndex;
}

export const EMPTY_TRUSTED_NODE_DELTAS: readonly TrustedKernelNodeDelta[] = Object.freeze([]);

const weakRefDeref = WeakRef.prototype.deref;

// Module-private registry: only createCanvasKernel() can register real committed snapshots and views.
// Previous snapshots are held via private WeakRef instances that are never exposed outside this module.
// Entity tables and GraphIndex never reference CanvasSnapshot or CanvasView, preserving WeakMap GC.
const trustedKernelSnapshots = new WeakMap<CanvasSnapshot, InternalKernelSnapshotLineage>();
const trustedKernelViews = new WeakSet<CanvasView>();

export function registerTrustedKernelView(view: CanvasView): void {
  trustedKernelViews.add(view);
}

/** @internal */
export function isTrustedKernelView(view: CanvasView): boolean {
  return trustedKernelViews.has(view);
}

export function registerTrustedKernelSnapshot(
  snapshot: CanvasSnapshot,
  lineage: {
    readonly kernelIdentity: object;
    readonly previousSnapshot: CanvasSnapshot | undefined;
    readonly nodeDeltas: readonly TrustedKernelNodeDelta[];
    readonly nodeChangesEmpty: boolean;
    readonly nodes: EntityLookup<NodeId, CanvasNode>;
    readonly edges: EntityLookup<EdgeId, CanvasEdge>;
    readonly index: GraphIndex;
  },
): void {
  trustedKernelSnapshots.set(
    snapshot,
    Object.freeze({
      kernelIdentity: lineage.kernelIdentity,
      previousSnapshotRef: lineage.previousSnapshot === undefined ? undefined : new WeakRef(lineage.previousSnapshot),
      nodeDeltas: lineage.nodeDeltas,
      nodeChangesEmpty: lineage.nodeChangesEmpty,
      nodes: lineage.nodes,
      edges: lineage.edges,
      index: lineage.index,
    }),
  );
}

/** @internal */
export function isTrustedKernelSnapshot(snapshot: CanvasSnapshot): boolean {
  return trustedKernelSnapshots.has(snapshot);
}

/** @internal */
export function getTrustedKernelSnapshotIndex(snapshot: CanvasSnapshot): TrustedKernelSnapshotIndex | undefined {
  const lineage = trustedKernelSnapshots.get(snapshot);
  if (lineage === undefined) return undefined;
  const { nodes, edges, index } = lineage;
  return Object.freeze({
    getNode(id: NodeId): CanvasNode | undefined {
      return nodes.get(id);
    },
    getEdge(id: EdgeId): CanvasEdge | undefined {
      return edges.get(id);
    },
    getChildren(parentId: NodeId): readonly CanvasNode[] {
      return index.getChildren(parentId, nodes);
    },
    getIncidentEdges(nodeId: NodeId): readonly CanvasEdge[] {
      return index.getIncident(nodeId, edges);
    },
  });
}

/** @internal */
export function getTrustedKernelSnapshotStep(
  previous: CanvasSnapshot,
  next: CanvasSnapshot,
): TrustedKernelSnapshotStep | undefined {
  const prevLineage = trustedKernelSnapshots.get(previous);
  if (prevLineage === undefined) return undefined;
  const nextLineage = trustedKernelSnapshots.get(next);
  if (nextLineage === undefined) return undefined;
  if (prevLineage.kernelIdentity !== nextLineage.kernelIdentity) return undefined;
  const prevRef = nextLineage.previousSnapshotRef;
  if (prevRef === undefined || weakRefDeref.call(prevRef) !== previous) return undefined;
  return Object.freeze({
    nodeChangesEmpty: nextLineage.nodeChangesEmpty,
    nodeDeltas: nextLineage.nodeDeltas,
  });
}

const trustedCommits = new WeakSet<CanvasCommit>();

export function registerTrustedKernelCommit(commit: CanvasCommit): void {
  trustedCommits.add(commit);
}

/** @internal */
export function isTrustedKernelCommit(value: unknown): value is CanvasCommit {
  return trustedCommits.has(value as CanvasCommit);
}

/** @internal Canonical traversal without exposing pages or mutable table handles. */
export function iterateSnapshotNodes(snapshot: CanvasSnapshot, after?: NodeId): Iterable<CanvasNode> {
  const source = trustedKernelSnapshots.get(snapshot);
  if (source) return source.nodes.values(after);
  return after === undefined ? snapshot.nodes : successors(snapshot.nodes, after);
}

/** @internal */
export function iterateSnapshotEdges(snapshot: CanvasSnapshot, after?: EdgeId): Iterable<CanvasEdge> {
  const source = trustedKernelSnapshots.get(snapshot);
  if (source) return source.edges.values(after);
  return after === undefined ? snapshot.edges : successors(snapshot.edges, after);
}

/** @internal */
export function snapshotCounts(snapshot: CanvasSnapshot): { nodes: number; edges: number } {
  const source = trustedKernelSnapshots.get(snapshot);
  return source
    ? { nodes: source.nodes.size, edges: source.edges.size }
    : { nodes: snapshot.nodes.length, edges: snapshot.edges.length };
}
