import type { NodePortSnapshot, PortSnapshot } from '@nodebraid/port-api';

// Module-private registry: only PortRuntime can register deeply frozen PortSnapshots.
const trustedPortSnapshots = new WeakSet<PortSnapshot>();

export function createTrustedPortSnapshot(
  documentRevision: number,
  generation: number,
  nodes: readonly NodePortSnapshot[],
): PortSnapshot {
  const snapshot: PortSnapshot = Object.freeze({
    documentRevision,
    generation,
    nodes,
  });
  trustedPortSnapshots.add(snapshot);
  return snapshot;
}

/** @internal */
export function isTrustedPortSnapshot(snapshot: PortSnapshot): boolean {
  return trustedPortSnapshots.has(snapshot);
}
