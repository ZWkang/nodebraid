import type { CanvasNode, CanvasSnapshot } from './contracts';
import type { NodeId } from './identifiers';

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

interface InternalKernelSnapshotLineage {
  readonly kernelIdentity: object;
  readonly previousSnapshotRef: WeakRef<CanvasSnapshot> | undefined;
  readonly nodeDeltas: readonly TrustedKernelNodeDelta[];
  readonly nodeChangesEmpty: boolean;
}

export const EMPTY_TRUSTED_NODE_DELTAS: readonly TrustedKernelNodeDelta[] = Object.freeze([]);

const weakRefDeref = WeakRef.prototype.deref;

// Module-private registry: only createCanvasKernel() can register real committed snapshots.
// Previous snapshots are held via private WeakRef instances that are never exposed outside this module.
const trustedKernelSnapshots = new WeakMap<CanvasSnapshot, InternalKernelSnapshotLineage>();

export function registerTrustedKernelSnapshot(
  snapshot: CanvasSnapshot,
  lineage: {
    readonly kernelIdentity: object;
    readonly previousSnapshot: CanvasSnapshot | undefined;
    readonly nodeDeltas: readonly TrustedKernelNodeDelta[];
    readonly nodeChangesEmpty: boolean;
  },
): void {
  trustedKernelSnapshots.set(
    snapshot,
    Object.freeze({
      kernelIdentity: lineage.kernelIdentity,
      previousSnapshotRef: lineage.previousSnapshot === undefined ? undefined : new WeakRef(lineage.previousSnapshot),
      nodeDeltas: lineage.nodeDeltas,
      nodeChangesEmpty: lineage.nodeChangesEmpty,
    }),
  );
}

/** @internal */
export function isTrustedKernelSnapshot(snapshot: CanvasSnapshot): boolean {
  return trustedKernelSnapshots.has(snapshot);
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
