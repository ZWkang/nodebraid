import { expect, test } from 'bun:test';
import { edgeId, nodeId } from '@nodebraid/kernel';

import {
  getEdgeValidationIssues,
  getNodeValidationIssues,
  hasValidationErrors,
  type ValidationIssue,
  type ValidationSnapshot,
} from '../src';

function createSnapshot(overrides: Partial<ValidationSnapshot> = {}): ValidationSnapshot {
  const issues = overrides.issues ?? Object.freeze([]);
  const errorCount = overrides.errorCount ?? issues.filter((issue) => issue.severity === 'error').length;
  const warningCount = overrides.warningCount ?? issues.filter((issue) => issue.severity === 'warning').length;
  const infoCount = overrides.infoCount ?? issues.filter((issue) => issue.severity === 'info').length;
  const failedRuleIds = overrides.failedRuleIds ?? Object.freeze([]);
  return Object.freeze({
    documentRevision: overrides.documentRevision ?? 1,
    portGeneration: overrides.portGeneration ?? 0,
    ruleGeneration: overrides.ruleGeneration ?? 1,
    valid: overrides.valid ?? (errorCount === 0 && failedRuleIds.length === 0),
    errorCount,
    warningCount,
    infoCount,
    failedRuleIds,
    issues,
    graphIssues: overrides.graphIssues ?? Object.freeze([]),
    nodes: overrides.nodes ?? Object.freeze([]),
    edges: overrides.edges ?? Object.freeze([]),
  });
}

test('Validation Snapshot lookup returns node and edge issues and stable frozen empty lists for clean entities', () => {
  const source = nodeId('source');
  const cleanNode = nodeId('clean');
  const flow = edgeId('flow');
  const cleanEdge = edgeId('clean-edge');

  const nodeError: ValidationIssue = Object.freeze({
    ruleId: 'task.required-label',
    code: 'MISSING_LABEL',
    severity: 'error',
    message: 'Task node requires a label.',
    target: Object.freeze({ kind: 'node', nodeId: source }),
  });
  const portWarning: ValidationIssue = Object.freeze({
    ruleId: 'port.cardinality',
    code: 'TOO_MANY_CONNECTIONS',
    severity: 'warning',
    message: 'Port exceeds recommended fan-out.',
    target: Object.freeze({ kind: 'node', nodeId: source, portId: 'out' }),
  });
  const edgeInfo: ValidationIssue = Object.freeze({
    ruleId: 'edge.hint',
    code: 'LEGACY_EDGE',
    severity: 'info',
    message: 'Legacy edge type.',
    target: Object.freeze({ kind: 'edge', edgeId: flow }),
  });
  const graphWarning: ValidationIssue = Object.freeze({
    ruleId: 'graph.size',
    code: 'LARGE_GRAPH',
    severity: 'warning',
    message: 'Graph exceeds recommended node count.',
    target: Object.freeze({ kind: 'graph' }),
  });

  const nodeIssues = Object.freeze([nodeError, portWarning]);
  const edgeIssues = Object.freeze([edgeInfo]);
  const snapshot = createSnapshot({
    documentRevision: 4,
    portGeneration: 2,
    ruleGeneration: 3,
    issues: Object.freeze([nodeError, graphWarning, portWarning, edgeInfo]),
    graphIssues: Object.freeze([graphWarning]),
    nodes: Object.freeze([Object.freeze({ nodeId: source, issues: nodeIssues })]),
    edges: Object.freeze([Object.freeze({ edgeId: flow, issues: edgeIssues })]),
  });

  expect(getNodeValidationIssues(snapshot, source)).toBe(nodeIssues);
  expect(getNodeValidationIssues(snapshot, cleanNode)).toEqual([]);
  expect(Object.isFrozen(getNodeValidationIssues(snapshot, cleanNode))).toBeTrue();
  expect(getNodeValidationIssues(snapshot, cleanNode)).toBe(getNodeValidationIssues(snapshot, nodeId('other')));

  expect(getEdgeValidationIssues(snapshot, flow)).toBe(edgeIssues);
  expect(getEdgeValidationIssues(snapshot, cleanEdge)).toEqual([]);
  expect(Object.isFrozen(getEdgeValidationIssues(snapshot, cleanEdge))).toBeTrue();
  expect(getEdgeValidationIssues(snapshot, cleanEdge)).toBe(getEdgeValidationIssues(snapshot, edgeId('other')));

  expect(hasValidationErrors(snapshot)).toBeTrue();
});

test('hasValidationErrors distinguishes error issues from warnings, info, and empty snapshots', () => {
  const warningOnly = createSnapshot({
    issues: Object.freeze([
      Object.freeze({
        ruleId: 'graph.isolated',
        code: 'ISOLATED_NODE',
        severity: 'warning',
        message: 'Node has no edges.',
        target: Object.freeze({ kind: 'node', nodeId: nodeId('orphan') }),
      }),
    ]),
  });
  const infoOnly = createSnapshot({
    issues: Object.freeze([
      Object.freeze({
        ruleId: 'graph.note',
        code: 'INFO_NOTE',
        severity: 'info',
        message: 'Informational note.',
        target: Object.freeze({ kind: 'graph' }),
      }),
    ]),
  });
  const failedRuleOnly = createSnapshot({
    failedRuleIds: Object.freeze(['broken.rule']),
  });

  expect(hasValidationErrors(createSnapshot())).toBeFalse();
  expect(hasValidationErrors(warningOnly)).toBeFalse();
  expect(hasValidationErrors(infoOnly)).toBeFalse();
  expect(hasValidationErrors(failedRuleOnly)).toBeFalse();
  expect(failedRuleOnly.valid).toBeFalse();
});
