import type { NodeId } from '@nodebraid/kernel';
import type { MoveNodesResult } from '@nodebraid/plugin-interaction';

export type NodeArrangeOperation =
  | 'align-left'
  | 'align-center-x'
  | 'align-right'
  | 'align-top'
  | 'align-center-y'
  | 'align-bottom'
  | 'distribute-horizontal'
  | 'distribute-vertical';

export interface ArrangeNodesInput {
  readonly operation: NodeArrangeOperation;
  /** Optional explicit target Node IDs; defaults to current Session Selection when omitted. */
  readonly nodeIds?: readonly NodeId[];
}

export type ArrangeNodesResult = MoveNodesResult;

export interface ArrowNudgeConfig {
  /** Base nudge step in world units for plain Arrow keys (default: 8, finite > 0). */
  readonly step?: number;
  /** Nudge step in world units for Shift+Arrow keys (default: 16, finite > 0). */
  readonly shiftStep?: number;
  /** When true and gridSnapService is active and enabled, derive the base step from gridSnap.step. */
  readonly followGridSnap?: boolean;
  /** Optional time window in milliseconds (> 0) to collapse consecutive nudges into one History Entry via historyGroupService. */
  readonly mergeWindowMs?: number;
}
