import type { EdgeId, NodeId } from '@nodebraid/kernel';

export type ValidationSeverity = 'error' | 'warning' | 'info';

export type ValidationTarget =
  | { readonly kind: 'graph' }
  | { readonly kind: 'node'; readonly nodeId: NodeId; readonly portId?: string }
  | { readonly kind: 'edge'; readonly edgeId: EdgeId };

export interface ValidationIssue {
  readonly ruleId: string;
  readonly code: string;
  readonly severity: ValidationSeverity;
  readonly message: string;
  readonly target: ValidationTarget;
}

export interface NodeValidationIssues {
  readonly nodeId: NodeId;
  readonly issues: readonly ValidationIssue[];
}

export interface EdgeValidationIssues {
  readonly edgeId: EdgeId;
  readonly issues: readonly ValidationIssue[];
}

export interface ValidationSnapshot {
  readonly documentRevision: number;
  readonly portGeneration: number;
  readonly ruleGeneration: number;
  readonly valid: boolean;
  readonly errorCount: number;
  readonly warningCount: number;
  readonly infoCount: number;
  readonly failedRuleIds: readonly string[];
  readonly issues: readonly ValidationIssue[];
  readonly graphIssues: readonly ValidationIssue[];
  readonly nodes: readonly NodeValidationIssues[];
  readonly edges: readonly EdgeValidationIssues[];
}
