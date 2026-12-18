import type { CanvasView, EdgeId, NodeId } from '@nodebraid/kernel';
import type { ValidationIssue, ValidationSeverity, ValidationTarget } from '@nodebraid/validation-api';

import type { ValidationRuleContribution } from './contracts';
import { ValidationError } from './validation-error';

const SEVERITY_ORDER: Readonly<Record<ValidationSeverity, number>> = Object.freeze({
  error: 0,
  warning: 1,
  info: 2,
});

const TARGET_KIND_ORDER: Readonly<Record<ValidationTarget['kind'], number>> = Object.freeze({
  graph: 0,
  node: 1,
  edge: 2,
});

const GRAPH_TARGET: ValidationTarget = Object.freeze({ kind: 'graph' });

export type FindingTargetScope =
  | { readonly scope: 'node'; readonly nodeId: NodeId }
  | { readonly scope: 'edge'; readonly edgeId: EdgeId }
  | { readonly scope: 'graph'; readonly view: CanvasView };

export function acceptRuleContribution(value: ValidationRuleContribution): ValidationRuleContribution {
  if (!isRecord(value)) {
    throw new ValidationError('INVALID_RULE', 'Validation Rule Contribution is malformed.');
  }
  const id = Reflect.get(value, 'id');
  if (typeof id !== 'string' || id.length === 0) {
    throw new ValidationError('INVALID_RULE', 'Validation Rule Contribution requires a non-empty string id.');
  }
  const scope = Reflect.get(value, 'scope');
  if (scope !== 'node' && scope !== 'edge' && scope !== 'graph') {
    throw new ValidationError('INVALID_RULE', 'Validation Rule Contribution requires a valid scope.');
  }
  const validate = Reflect.get(value, 'validate');
  if (typeof validate !== 'function') {
    throw new ValidationError('INVALID_RULE', 'Validation Rule Contribution requires a validate function.');
  }
  for (const key of Reflect.ownKeys(value)) {
    if (key === 'id' || key === 'scope' || key === 'validate') continue;
    throw new ValidationError('INVALID_RULE', 'Validation Rule Contribution contains an unknown field.');
  }
  return Object.freeze({ id, scope, validate }) as ValidationRuleContribution;
}

export function acceptRuleFindings(
  received: unknown,
  ruleId: string,
  targetScope: FindingTargetScope,
): readonly ValidationIssue[] {
  if (isThenable(received)) {
    if (received instanceof Promise) {
      try {
        void Promise.prototype.then.call(received, undefined, () => undefined);
      } catch {
        // Non-native Promise.prototype objects cannot be assimilated via Promise.prototype.then.
      }
    }
    throw new ValidationError('ASYNC_RULE_UNSUPPORTED', 'Validation rules must execute synchronously.', {
      ruleId,
      scope: targetScope.scope,
    });
  }
  if (!Array.isArray(received)) {
    throw new ValidationError('INVALID_FINDING', 'Validation rule must return an array of findings.', {
      ruleId,
      scope: targetScope.scope,
    });
  }
  const length: unknown = received.length;
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0 || length > 0xffff_ffff) {
    throw new ValidationError('INVALID_FINDING', 'Validation rule must return a valid array of findings.', {
      ruleId,
      scope: targetScope.scope,
    });
  }
  const issues: ValidationIssue[] = [];
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(received, index)) {
      throw new ValidationError('INVALID_FINDING', 'Validation rule findings array must not contain sparse holes.', {
        ruleId,
        scope: targetScope.scope,
      });
    }
    issues.push(acceptFinding(received[index], ruleId, targetScope));
  }
  return Object.freeze(issues);
}

export function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function compareValidationIssues(left: ValidationIssue, right: ValidationIssue): number {
  return (
    SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity] ||
    compareTargets(left.target, right.target) ||
    compareStrings(left.ruleId, right.ruleId) ||
    compareStrings(left.code, right.code) ||
    compareStrings(left.message, right.message)
  );
}

function acceptFinding(value: unknown, ruleId: string, targetScope: FindingTargetScope): ValidationIssue {
  if (!isRecord(value)) {
    throw new ValidationError('INVALID_FINDING', 'Validation finding is malformed.', { ruleId });
  }
  const code = Reflect.get(value, 'code');
  if (typeof code !== 'string' || code.length === 0) {
    throw new ValidationError('INVALID_FINDING', 'Validation finding requires a non-empty code.', { ruleId });
  }
  const severity = Reflect.get(value, 'severity');
  if (severity !== 'error' && severity !== 'warning' && severity !== 'info') {
    throw new ValidationError('INVALID_FINDING', 'Validation finding requires a valid severity.', { ruleId });
  }
  const message = Reflect.get(value, 'message');
  if (typeof message !== 'string' || message.length === 0) {
    throw new ValidationError('INVALID_FINDING', 'Validation finding requires a non-empty message.', { ruleId });
  }
  const rawTarget = Reflect.get(value, 'target');
  for (const key of Reflect.ownKeys(value)) {
    if (key === 'code' || key === 'severity' || key === 'message' || key === 'target') continue;
    throw new ValidationError('INVALID_FINDING', 'Validation finding contains an unknown field.', { ruleId });
  }
  const target = acceptTarget(rawTarget, ruleId, targetScope);
  return Object.freeze({ ruleId, code, severity, message, target });
}

function acceptTarget(value: unknown, ruleId: string, targetScope: FindingTargetScope): ValidationTarget {
  if (value === undefined) {
    if (targetScope.scope === 'node') return Object.freeze({ kind: 'node', nodeId: targetScope.nodeId });
    if (targetScope.scope === 'edge') return Object.freeze({ kind: 'edge', edgeId: targetScope.edgeId });
    return GRAPH_TARGET;
  }
  if (!isRecord(value)) {
    throw new ValidationError('INVALID_FINDING', 'Validation target is malformed.', { ruleId });
  }
  const kind = Reflect.get(value, 'kind');
  if (kind === 'graph') {
    for (const key of Reflect.ownKeys(value)) {
      if (key === 'kind') continue;
      throw new ValidationError('INVALID_FINDING', 'Graph validation target contains an unknown field.', { ruleId });
    }
    if (targetScope.scope !== 'graph') {
      throw new ValidationError('INVALID_FINDING', 'Only graph-scoped rules may emit graph targets.', {
        ruleId,
        scope: targetScope.scope,
      });
    }
    return GRAPH_TARGET;
  }
  if (kind === 'node') {
    const rawNodeId = Reflect.get(value, 'nodeId');
    if (typeof rawNodeId !== 'string' || rawNodeId.length === 0) {
      throw new ValidationError('INVALID_FINDING', 'Node validation target requires a non-empty nodeId.', { ruleId });
    }
    const rawPortId = Reflect.get(value, 'portId');
    if (rawPortId !== undefined && (typeof rawPortId !== 'string' || rawPortId.length === 0)) {
      throw new ValidationError('INVALID_FINDING', 'Node validation target portId must be a non-empty string.', {
        ruleId,
      });
    }
    for (const key of Reflect.ownKeys(value)) {
      if (key === 'kind' || key === 'nodeId' || key === 'portId') continue;
      throw new ValidationError('INVALID_FINDING', 'Node validation target contains an unknown field.', { ruleId });
    }
    if (targetScope.scope === 'node') {
      if (rawNodeId !== targetScope.nodeId) {
        throw new ValidationError('INVALID_FINDING', 'Node-scoped rule target must match the evaluated node.', {
          ruleId,
        });
      }
      return freezeNodeTarget(targetScope.nodeId, rawPortId);
    }
    if (targetScope.scope === 'graph') {
      const existing = targetScope.view.query.getNode(rawNodeId as NodeId);
      if (!existing) {
        throw new ValidationError('INVALID_FINDING', 'Validation target references a missing node.', {
          ruleId,
          nodeId: rawNodeId,
        });
      }
      return freezeNodeTarget(existing.id, rawPortId);
    }
    throw new ValidationError('INVALID_FINDING', 'Edge-scoped rules cannot emit node targets.', { ruleId });
  }
  if (kind === 'edge') {
    const rawEdgeId = Reflect.get(value, 'edgeId');
    if (typeof rawEdgeId !== 'string' || rawEdgeId.length === 0) {
      throw new ValidationError('INVALID_FINDING', 'Edge validation target requires a non-empty edgeId.', { ruleId });
    }
    for (const key of Reflect.ownKeys(value)) {
      if (key === 'kind' || key === 'edgeId') continue;
      throw new ValidationError('INVALID_FINDING', 'Edge validation target contains an unknown field.', { ruleId });
    }
    if (targetScope.scope === 'edge') {
      if (rawEdgeId !== targetScope.edgeId) {
        throw new ValidationError('INVALID_FINDING', 'Edge-scoped rule target must match the evaluated edge.', {
          ruleId,
        });
      }
      return Object.freeze({ kind: 'edge', edgeId: targetScope.edgeId });
    }
    if (targetScope.scope === 'graph') {
      const existing = targetScope.view.query.getEdge(rawEdgeId as EdgeId);
      if (!existing) {
        throw new ValidationError('INVALID_FINDING', 'Validation target references a missing edge.', {
          ruleId,
          edgeId: rawEdgeId,
        });
      }
      return Object.freeze({ kind: 'edge', edgeId: existing.id });
    }
    throw new ValidationError('INVALID_FINDING', 'Node-scoped rules cannot emit edge targets.', { ruleId });
  }
  throw new ValidationError('INVALID_FINDING', 'Validation target requires a valid kind.', { ruleId });
}

function freezeNodeTarget(nodeId: NodeId, portId: string | undefined): ValidationTarget {
  return Object.freeze(portId === undefined ? { kind: 'node', nodeId } : { kind: 'node', nodeId, portId });
}

function compareTargets(left: ValidationTarget, right: ValidationTarget): number {
  const kindDelta = TARGET_KIND_ORDER[left.kind] - TARGET_KIND_ORDER[right.kind];
  if (kindDelta !== 0) return kindDelta;
  if (left.kind === 'node' && right.kind === 'node') {
    const nodeDelta = compareStrings(left.nodeId, right.nodeId);
    if (nodeDelta !== 0) return nodeDelta;
    return compareStrings(left.portId ?? '', right.portId ?? '');
  }
  if (left.kind === 'edge' && right.kind === 'edge') {
    return compareStrings(left.edgeId, right.edgeId);
  }
  return 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isThenable(value: unknown): boolean {
  if ((typeof value !== 'object' || value === null) && typeof value !== 'function') return false;
  return typeof Reflect.get(value, 'then') === 'function';
}
