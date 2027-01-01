import type { CanvasNode, CanvasSnapshot } from './contracts';
import type { NodeId } from './identifiers';

/** @internal */
export interface TrustedKernelNodeDelta {
  readonly id: NodeId;
  readonly after: CanvasNode | null;
}

/** @internal */
export interface TrustedKernelSnapshotLineage {
  readonly kernelIdentity: object;
  readonly previousSnapshotRef: WeakRef<CanvasSnapshot> | undefined;
  readonly nodeDeltas: readonly TrustedKernelNodeDelta[] | undefined;
  readonly nodeChangesEmpty: boolean;
}

export const EMPTY_TRUSTED_NODE_DELTAS: readonly TrustedKernelNodeDelta[] = Object.freeze([]);

// Module-private registry: only createCanvasKernel() can register real committed snapshots.
// Previous snapshots are held via WeakRef so lineage never retains historical snapshot chains.
const trustedKernelSnapshots = new WeakMap<CanvasSnapshot, TrustedKernelSnapshotLineage>();

export function registerTrustedKernelSnapshot(snapshot: CanvasSnapshot, lineage: TrustedKernelSnapshotLineage): void {
  trustedKernelSnapshots.set(snapshot, Object.freeze(lineage));
}

/** @internal */
export function getTrustedKernelSnapshotLineage(snapshot: CanvasSnapshot): TrustedKernelSnapshotLineage | undefined {
  return trustedKernelSnapshots.get(snapshot);
}
