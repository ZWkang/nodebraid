import type { CanvasCommit, CanvasEdge, CanvasNode } from '@nodebraid/kernel';

export interface CreateNodeInput {
  readonly node: CanvasNode;
}

export interface UpdateNodeDataInput {
  /** The exact Node read when editing began; any committed replacement makes it stale. */
  readonly expectedNode: CanvasNode;
  readonly data: unknown;
}

export interface UpdateEdgeDataInput {
  /** The exact Edge read when editing began; any committed replacement makes it stale. */
  readonly expectedEdge: CanvasEdge;
  readonly data: unknown;
}

export type CreateNodeResult = CanvasCommit;
export type UpdateNodeDataResult = CanvasCommit | null;
export type UpdateEdgeDataResult = CanvasCommit | null;
