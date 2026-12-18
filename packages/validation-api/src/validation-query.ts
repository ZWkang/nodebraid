import type { EdgeId, NodeId } from '@nodebraid/kernel';

import type { ValidationIssue, ValidationSnapshot } from './contracts';

const EMPTY_ISSUES: readonly ValidationIssue[] = Object.freeze([]);

export function getNodeValidationIssues(snapshot: ValidationSnapshot, nodeId: NodeId): readonly ValidationIssue[] {
  return snapshot.nodes.find((candidate) => candidate.nodeId === nodeId)?.issues ?? EMPTY_ISSUES;
}

export function getEdgeValidationIssues(snapshot: ValidationSnapshot, edgeId: EdgeId): readonly ValidationIssue[] {
  return snapshot.edges.find((candidate) => candidate.edgeId === edgeId)?.issues ?? EMPTY_ISSUES;
}

export function hasValidationErrors(snapshot: ValidationSnapshot): boolean {
  return snapshot.errorCount > 0;
}
