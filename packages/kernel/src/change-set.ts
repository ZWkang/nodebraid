import { describeNonFiniteNumber, type DiagnosticAttributes } from '@nodebraid/diagnostics';

import type { CanvasEdge, CanvasNode, ChangeDirection, ChangeSet, EntityWriter, GraphChange } from './contracts';
import {
  canvasEdgesEqual,
  canvasNodesEqual,
  captureCanvasEdgeValue,
  captureCanvasNodeValue,
  freezeCanvasEdge,
  freezeCanvasNode,
  isRecord,
} from './entity-values';
import type { EdgeId, NodeId } from './identifiers';
import { KernelError } from './kernel-error';
import type { EntityLookup } from './paged-entities';

type PreflightedChange =
  | {
      readonly entity: 'node';
      readonly change: Extract<GraphChange, { readonly entity: 'node' }>;
      readonly expectedActual: CanvasNode | null;
    }
  | {
      readonly entity: 'edge';
      readonly change: Extract<GraphChange, { readonly entity: 'edge' }>;
      readonly expectedActual: CanvasEdge | null;
    };

type PreparedWrite =
  | {
      readonly entity: 'node';
      readonly id: NodeId;
      readonly source: CanvasNode | null;
      readonly target: CanvasNode | null;
    }
  | {
      readonly entity: 'edge';
      readonly id: EdgeId;
      readonly source: CanvasEdge | null;
      readonly target: CanvasEdge | null;
    };

export function applyChangeSetToDraft(
  changeSet: ChangeSet,
  direction: ChangeDirection,
  getDraftNodes: () => EntityLookup<NodeId, CanvasNode>,
  getDraftEdges: () => EntityLookup<EdgeId, CanvasEdge>,
  nodeWriter: EntityWriter<NodeId, CanvasNode>,
  edgeWriter: EntityWriter<EdgeId, CanvasEdge>,
): void {
  const changes = validateChangeSet(changeSet, direction);

  // Preflight every affected entity before writing and retain the matched Draft baseline
  // (a Kernel-owned frozen entity or null) while reading source.data at most once.
  // Always read the live Draft Maps through getters because lazy Draft cloning can swap Map references mid-transaction.
  const preflighted: PreflightedChange[] = [];
  for (const change of changes) {
    if (change.entity === 'node') {
      const expected = direction === 'forward' ? change.before : change.after;
      const actual = getDraftNodes().get(change.id) ?? null;
      if (!canvasNodesEqual(actual, expected)) throwChangeSetConflict(change, direction, expected, actual);
      preflighted.push({ entity: 'node', change, expectedActual: actual });
    } else {
      const expected = direction === 'forward' ? change.before : change.after;
      const actual = getDraftEdges().get(change.id) ?? null;
      if (!canvasEdgesEqual(actual, expected)) throwChangeSetConflict(change, direction, expected, actual);
      preflighted.push({ entity: 'edge', change, expectedActual: actual });
    }
  }

  // Re-verify Draft consistency without invoking caller getters so reentrant source.data
  // mutations fail with CHANGE_SET_CONFLICT before any target.data getter runs.
  assertDraftMatchesPreflight(preflighted, direction, getDraftNodes(), getDraftEdges());

  // Reverse replay also reverses entity order; materialize all target entities (including
  // target.data) before mutating Draft so a throwing target.data leaves Draft untouched.
  const orderedChanges = direction === 'forward' ? changes : [...changes].reverse();
  const preparedWrites: PreparedWrite[] = orderedChanges.map((change): PreparedWrite => {
    if (change.entity === 'node') {
      const source = direction === 'forward' ? change.before : change.after;
      const target = direction === 'forward' ? change.after : change.before;
      return {
        entity: 'node',
        id: change.id,
        source,
        target: target === null ? null : freezeCanvasNode(target, change.id),
      };
    }
    const source = direction === 'forward' ? change.before : change.after;
    const target = direction === 'forward' ? change.after : change.before;
    return {
      entity: 'edge',
      id: change.id,
      source,
      target: target === null ? null : freezeCanvasEdge(target, change.id),
    };
  });

  // Re-verify Draft consistency after target.data reads without invoking any caller getters
  // so reentrant target.data mutations cannot bypass conflict checks or cause partial writes.
  assertDraftMatchesPreflight(preflighted, direction, getDraftNodes(), getDraftEdges());

  // Apply pre-frozen writes; final graph validation still happens once at commit.
  for (const write of preparedWrites) {
    if (write.entity === 'node') {
      if (write.source === null && write.target !== null) {
        nodeWriter.add(write.target);
      } else if (write.source !== null && write.target === null) {
        nodeWriter.remove(write.id);
      } else if (write.target !== null) {
        nodeWriter.replace(write.id, write.target);
      }
    } else if (write.source === null && write.target !== null) {
      edgeWriter.add(write.target);
    } else if (write.source !== null && write.target === null) {
      edgeWriter.remove(write.id);
    } else if (write.target !== null) {
      edgeWriter.replace(write.id, write.target);
    }
  }
}

function assertDraftMatchesPreflight(
  preflighted: readonly PreflightedChange[],
  direction: ChangeDirection,
  draftNodes: EntityLookup<NodeId, CanvasNode>,
  draftEdges: EntityLookup<EdgeId, CanvasEdge>,
): void {
  for (const entry of preflighted) {
    if (entry.entity === 'node') {
      const current = draftNodes.get(entry.change.id) ?? null;
      if (!canvasNodesEqual(current, entry.expectedActual)) {
        throwChangeSetConflict(entry.change, direction, entry.expectedActual, current);
      }
    } else {
      const current = draftEdges.get(entry.change.id) ?? null;
      if (!canvasEdgesEqual(current, entry.expectedActual)) {
        throwChangeSetConflict(entry.change, direction, entry.expectedActual, current);
      }
    }
  }
}

function validateChangeSet(changeSet: ChangeSet, direction: ChangeDirection): readonly GraphChange[] {
  // Runtime validation is required because JavaScript callers can forge values despite TypeScript declarations.
  if (direction !== 'forward' && direction !== 'reverse') {
    if (typeof direction !== 'string') {
      throwInvalidChangeSet('Change Set direction must be forward or reverse.', {
        issue: 'INVALID_DIRECTION',
        receivedType: direction === null ? 'null' : typeof direction,
      });
    }
    throwInvalidChangeSet('Change Set direction must be forward or reverse.', {
      issue: 'INVALID_DIRECTION',
      direction,
    });
  }
  if (!isRecord(changeSet)) {
    throwInvalidChangeSet('Change Set must be an object.', {});
  }
  const beforeRevision = changeSet.beforeRevision;
  const revision = changeSet.revision;
  if (
    !Number.isSafeInteger(beforeRevision) ||
    beforeRevision < 0 ||
    !Number.isSafeInteger(revision) ||
    revision !== beforeRevision + 1
  ) {
    throwInvalidChangeSet('Change Set revisions must be adjacent non-negative safe integers.', {
      issue: 'INVALID_REVISIONS',
      beforeRevision: describeInvalidRevision(beforeRevision),
      revision: describeInvalidRevision(revision),
    });
  }
  const changes = changeSet.changes;
  if (!Array.isArray(changes)) {
    throwInvalidChangeSet('Change Set must contain at least one change.', {});
  }
  const length = changes.length;
  if (length === 0) {
    throwInvalidChangeSet('Change Set must contain at least one change.', {});
  }
  const identities = new Set<string>();
  const accepted: GraphChange[] = [];
  // Keep native Array length coercion without invoking the input's traversal hooks.
  for (const index of Array.prototype.keys.call({ length })) {
    const change: GraphChange = changes[index];
    if (!isRecord(change)) {
      throwInvalidChangeSet('Change must identify a Node or Edge.', { index });
    }
    const entityKind = change.entity;
    if (entityKind !== 'node' && entityKind !== 'edge') {
      throwInvalidChangeSet('Change must identify a Node or Edge.', { index });
    }
    const id = change.id;
    if (typeof id !== 'string' || id.length === 0) {
      throwInvalidChangeSet('Change entity ID must be a non-empty string.', { index });
    }
    const identity = `${entityKind}\u0000${id}`;
    if (identities.has(identity)) {
      throwInvalidChangeSet('Change Set must not contain duplicate entity changes.', {
        index,
        entity: entityKind,
        id,
      });
    }
    identities.add(identity);
    const before = change.before;
    const after = change.after;
    if (before === null && after === null) {
      throwInvalidChangeSet('Change must contain a before or after entity.', { index });
    }
    const captureSide = (entity: unknown, side: 'before' | 'after') => {
      if (entity === null) return null;
      const captured = entityKind === 'node' ? captureCanvasNodeValue(entity) : captureCanvasEdgeValue(entity);
      if (!captured || captured.id !== id) {
        throwInvalidChangeSet('Change entity must match its kind and ID.', {
          index,
          side,
          entity: entityKind,
          id,
        });
      }
      return captured;
    };
    const ownedBefore = captureSide(before, 'before');
    const ownedAfter = captureSide(after, 'after');
    accepted.push(Object.freeze({ entity: entityKind, id, before: ownedBefore, after: ownedAfter }) as GraphChange);
  }
  return accepted;
}

function throwChangeSetConflict(
  change: GraphChange,
  direction: ChangeDirection,
  expected: CanvasNode | CanvasEdge | null,
  actual: CanvasNode | CanvasEdge | null,
): never {
  throw new KernelError(
    'CHANGE_SET_CONFLICT',
    `Change Set source does not match ${change.entity} "${change.id}".`,
    Object.freeze({
      entity: change.entity,
      id: change.id,
      direction,
      expectedState: expected === null ? 'missing' : 'present',
      actualState: actual === null ? 'missing' : 'present',
    }),
  );
}

function throwInvalidChangeSet(message: string, details: DiagnosticAttributes): never {
  throw new KernelError('INVALID_CHANGE_SET', message, Object.freeze({ ...details }));
}

function describeInvalidRevision(value: unknown): DiagnosticAttributes {
  if (typeof value !== 'number') {
    return Object.freeze({
      receivedType: value === null ? 'null' : typeof value,
    });
  }
  if (!Number.isFinite(value)) {
    return Object.freeze({ receivedNumber: describeNonFiniteNumber(value) });
  }
  return Object.freeze({ value });
}
