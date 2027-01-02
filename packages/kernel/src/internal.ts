export { getSpatialIndexBuildCount } from './graph-index';
export {
  getTrustedKernelSnapshotIndex,
  getTrustedKernelSnapshotStep,
  iterateSnapshotNodes,
  iterateSnapshotEdges,
  snapshotCounts,
  isTrustedKernelCommit,
  isTrustedKernelSnapshot,
  isTrustedKernelView,
  type TrustedKernelNodeDelta,
  type TrustedKernelSnapshotIndex,
  type TrustedKernelSnapshotStep,
} from './internal-lineage';
