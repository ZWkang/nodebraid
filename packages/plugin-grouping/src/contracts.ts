import type { CanvasCommit, CanvasNode, CanvasSnapshot, NodeId, Point, Size } from '@nodebraid/kernel';

export interface GroupBounds {
  readonly position: Point;
  readonly size: Size;
}

export interface GroupBoundsPadding {
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
  readonly left?: number;
}

export type GroupPadding = number | GroupBoundsPadding;

export interface GroupNodesInput {
  readonly groupNode: CanvasNode;
  readonly nodeIds: readonly NodeId[];
  /** Exact source Snapshot; unchanged target entity roots retain identity across unrelated Commits. */
  readonly evidence: CanvasSnapshot;
}

export type GroupNodesResult = CanvasCommit;

export interface UngroupNodeInput {
  readonly groupNodeId: NodeId;
  /** Exact source Snapshot; unchanged target entity roots retain identity across unrelated Commits. */
  readonly evidence: CanvasSnapshot;
  /** Whether to remove incident Edges connected to the container Node; defaults to false. */
  readonly removeIncidentEdges?: boolean;
}

export type UngroupNodeResult = CanvasCommit;

export interface ReparentNodesInput {
  readonly nodeIds: readonly NodeId[];
  /** Target parent Node ID, or undefined to move the Nodes to the root level. */
  readonly parentId: NodeId | undefined;
  /** Exact source Snapshot; unchanged target entity roots retain identity across unrelated Commits. */
  readonly evidence: CanvasSnapshot;
}

export type ReparentNodesResult = CanvasCommit | null;
