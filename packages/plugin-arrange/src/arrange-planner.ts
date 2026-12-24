import {
  getNodeDescendants,
  nodeId,
  type CanvasNode,
  type CanvasQuery,
  type CanvasView,
  type NodeId,
} from '@nodebraid/kernel';
import type { MoveNodeInput } from '@nodebraid/plugin-interaction';

import { ArrangeError } from './arrange-error';
import type { NodeArrangeOperation } from './contracts';

interface PlannedTargetMove {
  readonly node: CanvasNode;
  readonly targetX: number;
  readonly targetY: number;
  readonly dx: number;
  readonly dy: number;
  readonly exactDescendantShift?: boolean;
}

interface ExactDistribution {
  readonly minExp: number;
  readonly minStart: bigint;
  readonly extents: readonly bigint[];
  readonly freeSpace: bigint;
}

const f64Scratch = new Float64Array(1);
const u64Scratch = new BigUint64Array(f64Scratch.buffer);

const MIN_NODES_BY_OPERATION: Readonly<Record<NodeArrangeOperation, number>> = Object.freeze({
  'align-left': 2,
  'align-center-x': 2,
  'align-right': 2,
  'align-top': 2,
  'align-center-y': 2,
  'align-bottom': 2,
  'distribute-horizontal': 3,
  'distribute-vertical': 3,
});

export function isNodeArrangeOperation(value: unknown): value is NodeArrangeOperation {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MIN_NODES_BY_OPERATION, value);
}

/**
 * Pure planner computing atomic `MoveNodeInput[]` for 6-way alignment and 2-way equal-gap distribution.
 * Descendants of any already-selected ancestor are excluded as independent targets and translated by
 * their top-most selected ancestor's delta with zero double-offsetting.
 */
export function planNodeArrangement(
  view: CanvasView,
  nodeIds: readonly NodeId[],
  operation: NodeArrangeOperation,
): readonly MoveNodeInput[] {
  const query = captureCanvasQuery(view, 'planNodeArrangement');
  const capturedIds = captureNodeIds(nodeIds, 'planNodeArrangement');
  if (!isNodeArrangeOperation(operation)) {
    throw new ArrangeError('INVALID_INPUT', 'Arrange operation is not supported.', {
      operation: typeof operation === 'string' ? operation : typeof operation,
    });
  }

  const topMostTargets = collectTopMostTargets(query, capturedIds);
  if (topMostTargets.length < MIN_NODES_BY_OPERATION[operation]) {
    return Object.freeze([]);
  }

  for (const node of topMostTargets) {
    assertFiniteNodeGeometry(node);
  }

  const targetDeltas = computeArrangementDeltas(topMostTargets, operation);
  return expandMovesWithDescendants(query, targetDeltas);
}

/** @internal Pure planner computing atomic `MoveNodeInput[]` for arrow-key nudging with nested descendant propagation. */
export function planNodeNudge(
  view: CanvasView,
  nodeIds: readonly NodeId[],
  deltaX: number,
  deltaY: number,
): readonly MoveNodeInput[] {
  const query = captureCanvasQuery(view, 'planNodeNudge');
  const capturedIds = captureNodeIds(nodeIds, 'planNodeNudge');
  if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) {
    throw new ArrangeError('INVALID_INPUT', 'Nudge delta must be finite.');
  }
  if (deltaX === 0 && deltaY === 0) return Object.freeze([]);

  const topMostTargets = collectTopMostTargets(query, capturedIds);
  if (topMostTargets.length === 0) return Object.freeze([]);

  const targetMoves: PlannedTargetMove[] = [];
  for (const node of topMostTargets) {
    assertFinitePoint(node.position, node.id);
    const targetX = normalizeZero(node.position.x + deltaX);
    const targetY = normalizeZero(node.position.y + deltaY);
    if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) {
      throw new ArrangeError('INVALID_INPUT', 'Computed target Node position must be finite.', {
        nodeId: node.id,
      });
    }
    targetMoves.push({ node, targetX, targetY, dx: deltaX, dy: deltaY });
  }
  return expandMovesWithDescendants(query, targetMoves);
}

/** @internal Captures and validates a NodeId array with single-read semantics. */
export function captureNodeIds(value: unknown, label: string): readonly NodeId[] {
  if (!Array.isArray(value)) {
    throw new ArrangeError('INVALID_INPUT', `${label} requires a nodeIds array.`);
  }
  const length: unknown = value.length;
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0 || length > 0xffff_ffff) {
    throw new ArrangeError('INVALID_INPUT', `${label} nodeIds length must be a valid array length.`);
  }
  const captured: NodeId[] = [];
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(value, index)) {
      throw new ArrangeError('INVALID_INPUT', `${label} nodeIds must not contain sparse holes.`);
    }
    const raw: unknown = value[index];
    if (typeof raw !== 'string' || raw.length === 0) {
      throw new ArrangeError('INVALID_INPUT', `${label} nodeIds must contain non-empty Node ID strings.`);
    }
    captured.push(nodeId(raw));
  }
  return captured;
}

function captureCanvasQuery(view: unknown, label: string): CanvasQuery {
  if (typeof view !== 'object' || view === null || Array.isArray(view)) {
    throw new ArrangeError('INVALID_INPUT', `${label} requires a CanvasView.`);
  }
  const query: unknown = Reflect.get(view, 'query');
  if (
    typeof query !== 'object' ||
    query === null ||
    typeof Reflect.get(query, 'getNode') !== 'function' ||
    typeof Reflect.get(query, 'getChildren') !== 'function'
  ) {
    throw new ArrangeError('INVALID_INPUT', `${label} requires a valid CanvasView.query.`);
  }
  return query as CanvasQuery;
}

function collectTopMostTargets(query: CanvasQuery, ids: readonly NodeId[]): readonly CanvasNode[] {
  const selectedById = new Map<NodeId, CanvasNode>();
  for (const id of ids) {
    if (selectedById.has(id)) continue;
    const node = query.getNode(id);
    if (node !== undefined) selectedById.set(node.id, node);
  }
  if (selectedById.size === 0) return [];

  const topMost: CanvasNode[] = [];
  for (const node of selectedById.values()) {
    if (!hasSelectedAncestor(query, node, selectedById)) {
      topMost.push(node);
    }
  }
  return topMost;
}

function hasSelectedAncestor(
  query: CanvasQuery,
  node: CanvasNode,
  selectedById: ReadonlyMap<NodeId, CanvasNode>,
): boolean {
  const visited = new Set<NodeId>([node.id]);
  let cursor = node.parentId;
  while (cursor !== undefined && !visited.has(cursor)) {
    if (selectedById.has(cursor)) return true;
    visited.add(cursor);
    cursor = query.getNode(cursor)?.parentId;
  }
  return false;
}

function expandMovesWithDescendants(
  query: CanvasQuery,
  targetMoves: readonly PlannedTargetMove[],
): readonly MoveNodeInput[] {
  if (targetMoves.length === 0) return Object.freeze([]);
  const stableView = { query } as CanvasView;
  const moves: MoveNodeInput[] = [];
  const seen = new Set<NodeId>();

  const pushPosition = (node: CanvasNode, nextX: number, nextY: number): void => {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    assertFinitePoint(node.position, node.id);
    const normalizedX = normalizeZero(nextX);
    const normalizedY = normalizeZero(nextY);
    if (!Number.isFinite(normalizedX) || !Number.isFinite(normalizedY)) {
      throw new ArrangeError('INVALID_INPUT', 'Computed target Node position must be finite.', {
        nodeId: node.id,
      });
    }
    if (normalizedX === node.position.x && normalizedY === node.position.y) return;
    moves.push(
      Object.freeze({
        nodeId: node.id,
        basePosition: Object.freeze({ x: node.position.x, y: node.position.y }),
        position: Object.freeze({ x: normalizedX, y: normalizedY }),
      }),
    );
  };

  for (const { node, targetX, targetY, dx, dy, exactDescendantShift } of targetMoves) {
    if (targetX === node.position.x && targetY === node.position.y && dx === 0 && dy === 0) continue;
    pushPosition(node, targetX, targetY);
    if (dx === 0 && dy === 0) continue;
    for (const descendant of getNodeDescendants(stableView, node.id)) {
      const nextX = exactDescendantShift
        ? shiftDescendantCoordinate(descendant.position.x, targetX, node.position.x, dx)
        : descendant.position.x + dx;
      const nextY = exactDescendantShift
        ? shiftDescendantCoordinate(descendant.position.y, targetY, node.position.y, dy)
        : descendant.position.y + dy;
      pushPosition(descendant, nextX, nextY);
    }
  }

  moves.sort(compareMoveByNodeId);
  return Object.freeze(moves);
}

function shiftDescendantCoordinate(base: number, target: number, anchor: number, directDelta: number): number {
  if (target === anchor && directDelta === 0) return base;
  if (Number.isFinite(directDelta)) {
    const direct = base + directDelta;
    if (Number.isFinite(direct)) return direct;
  }
  const exact = sumDyadicValues([base, target, -anchor]);
  return dyadicRatioToNumber(exact.mantissa, exact.exp);
}

function computeArrangementDeltas(
  nodes: readonly CanvasNode[],
  operation: NodeArrangeOperation,
): readonly PlannedTargetMove[] {
  switch (operation) {
    case 'align-left':
      return computeAlignStartDeltas(nodes, 'x');
    case 'align-top':
      return computeAlignStartDeltas(nodes, 'y');
    case 'align-right':
      return computeAlignEndDeltas(nodes, 'x');
    case 'align-bottom':
      return computeAlignEndDeltas(nodes, 'y');
    case 'align-center-x':
      return computeAlignCenterDeltas(nodes, 'x');
    case 'align-center-y':
      return computeAlignCenterDeltas(nodes, 'y');
    case 'distribute-horizontal':
      return computeDistributionDeltas(nodes, 'x');
    case 'distribute-vertical':
      return computeDistributionDeltas(nodes, 'y');
  }
}

function computeAlignStartDeltas(nodes: readonly CanvasNode[], axis: 'x' | 'y'): readonly PlannedTargetMove[] {
  let target = Number.POSITIVE_INFINITY;
  for (const node of nodes) {
    const start = node.position[axis];
    if (start < target) target = start;
  }
  target = normalizeZero(target);
  return buildAxisDeltas(nodes, axis, () => target);
}

function computeAlignEndDeltas(nodes: readonly CanvasNode[], axis: 'x' | 'y'): readonly PlannedTargetMove[] {
  const extentKey = axis === 'x' ? 'width' : 'height';
  let maxEnd = Number.NEGATIVE_INFINITY;
  let halfMaxEnd = Number.NEGATIVE_INFINITY;
  for (const node of nodes) {
    const start = node.position[axis];
    const size = node.size?.[extentKey] ?? 0;
    const end = start + size;
    if (end > maxEnd) maxEnd = end;
    const halfEnd = start / 2 + size / 2;
    if (halfEnd > halfMaxEnd) halfMaxEnd = halfEnd;
  }
  return buildAxisDeltas(nodes, axis, (node) => {
    const start = node.position[axis];
    const size = node.size?.[extentKey] ?? 0;
    if (matchesMaxEnd(start, size, maxEnd, halfMaxEnd)) return normalizeZero(start);
    return fitWithinBound(maxEnd, halfMaxEnd, size);
  });
}

function computeAlignCenterDeltas(nodes: readonly CanvasNode[], axis: 'x' | 'y'): readonly PlannedTargetMove[] {
  const extentKey = axis === 'x' ? 'width' : 'height';
  let minStart = Number.POSITIVE_INFINITY;
  let maxEnd = Number.NEGATIVE_INFINITY;
  let maxEndStart = 0;
  let maxEndSize = 0;
  let hasMaxEnd = false;
  for (const node of nodes) {
    const start = node.position[axis];
    const size = node.size?.[extentKey] ?? 0;
    const end = start + size;
    if (start < minStart) minStart = start;
    if (end > maxEnd) maxEnd = end;
    if (!hasMaxEnd || compareAxisEnd(start, size, maxEndStart, maxEndSize) > 0) {
      maxEndStart = start;
      maxEndSize = size;
      hasMaxEnd = true;
    }
  }
  const sum = Number.isFinite(maxEnd) ? minStart + maxEnd : Number.NaN;
  const center = Number.isFinite(sum) ? sum / 2 : Number.NaN;
  return buildAxisDeltas(nodes, axis, (node) => {
    const size = node.size?.[extentKey] ?? 0;
    if (Number.isFinite(center)) {
      const direct = center - size / 2;
      if (Number.isFinite(direct)) return normalizeZero(direct);
    }
    const exact = sumDyadicValues([minStart, maxEndStart, maxEndSize, -size]);
    return normalizeZero(clampFiniteCoordinate(dyadicRatioToNumber(exact.mantissa, exact.exp, 2)));
  });
}

function computeDistributionDeltas(nodes: readonly CanvasNode[], axis: 'x' | 'y'): readonly PlannedTargetMove[] {
  const extentKey = axis === 'x' ? 'width' : 'height';
  const extentOf = (node: CanvasNode) => node.size?.[extentKey] ?? 0;
  // Tie-break by trailing edge (equivalent to extent when start positions match) before ID so zero-extent nodes stay ordered across repeats.
  const ordered = [...nodes].sort(
    (left, right) =>
      compareFiniteNumber(left.position[axis], right.position[axis]) ||
      compareFiniteNumber(extentOf(left), extentOf(right)) ||
      compareCanonicalId(left.id, right.id),
  );
  const targets = computeDistributionTargets(ordered, axis, extentOf);
  const planned: PlannedTargetMove[] = [];
  for (let index = 0; index < ordered.length; index += 1) {
    const node = ordered[index]!;
    const target = targets[index]!;
    if (!Number.isFinite(target)) {
      throw new ArrangeError('INVALID_INPUT', 'Computed arrange target must be finite.', { nodeId: node.id });
    }
    if (target !== node.position[axis]) {
      const delta = normalizeZero(target - node.position[axis]);
      planned.push(
        axis === 'x'
          ? { node, targetX: target, targetY: node.position.y, dx: delta, dy: 0, exactDescendantShift: true }
          : { node, targetX: node.position.x, targetY: target, dx: 0, dy: delta, exactDescendantShift: true },
      );
    }
  }
  return planned;
}

function buildAxisDeltas(
  nodes: readonly CanvasNode[],
  axis: 'x' | 'y',
  computeTarget: (node: CanvasNode) => number,
): readonly PlannedTargetMove[] {
  const planned: PlannedTargetMove[] = [];
  for (const node of nodes) {
    const target = computeTarget(node);
    if (!Number.isFinite(target)) {
      throw new ArrangeError('INVALID_INPUT', 'Computed arrange target must be finite.', { nodeId: node.id });
    }
    if (target !== node.position[axis]) {
      const delta = normalizeZero(target - node.position[axis]);
      planned.push(
        axis === 'x'
          ? { node, targetX: target, targetY: node.position.y, dx: delta, dy: 0, exactDescendantShift: true }
          : { node, targetX: node.position.x, targetY: target, dx: 0, dy: delta, exactDescendantShift: true },
      );
    }
  }
  return planned;
}

function computeDistributionTargets(
  ordered: readonly CanvasNode[],
  axis: 'x' | 'y',
  extentOf: (node: CanvasNode) => number,
): readonly number[] {
  const count = ordered.length;
  const first = ordered[0]!;
  const last = ordered[count - 1]!;
  const minStart = first.position[axis];
  let maxEnd = Number.NEGATIVE_INFINITY;
  let halfMaxEnd = Number.NEGATIVE_INFINITY;
  let nonLastExtent = 0;
  let minExtent = Number.POSITIVE_INFINITY;
  for (let index = 0; index < count; index += 1) {
    const node = ordered[index]!;
    const size = extentOf(node);
    const end = node.position[axis] + size;
    if (end > maxEnd) maxEnd = end;
    const halfEnd = node.position[axis] / 2 + size / 2;
    if (halfEnd > halfMaxEnd) halfMaxEnd = halfEnd;
    if (index < count - 1) nonLastExtent += size;
    if (size < minExtent) minExtent = size;
  }

  const lastExtent = extentOf(last);
  const lastTarget = resolveLastTarget(last.position[axis], lastExtent, maxEnd, halfMaxEnd);
  const intervals = count - 1;
  const rawSpan = lastTarget - minStart;
  const rawFreeSpace = rawSpan - nonLastExtent;
  const hasFiniteGapFastPath =
    Number.isFinite(nonLastExtent) && Number.isFinite(rawSpan) && Number.isFinite(rawFreeSpace);
  let exactDistribution: ExactDistribution | undefined;
  const getExactDistribution = (): ExactDistribution =>
    (exactDistribution ??= buildExactDistribution(ordered, minStart, lastTarget, intervals, extentOf));
  const gap = hasFiniteGapFastPath
    ? rawFreeSpace / intervals
    : (() => {
        const exact = getExactDistribution();
        return dyadicRatioToNumber(exact.freeSpace, exact.minExp, intervals);
      })();

  if (gap >= 0 || minExtent + gap > 0) {
    const equalGapTargets = Array.from<number>({ length: count });
    equalGapTargets[0] = normalizeZero(minStart);
    equalGapTargets[count - 1] = lastTarget;
    let precedingExtent = extentOf(first);
    let prefixMantissa: bigint | undefined;
    let prefixIndex = 0;
    const intervalsBig = BigInt(intervals);
    const computeExactTarget = (index: number): number => {
      const exact = getExactDistribution();
      if (prefixMantissa === undefined) prefixMantissa = exact.minStart;
      while (prefixIndex < index) {
        prefixMantissa += exact.extents[prefixIndex]!;
        prefixIndex += 1;
      }
      const numerator = prefixMantissa * intervalsBig + BigInt(index) * exact.freeSpace;
      return clampFiniteCoordinate(dyadicRatioToNumber(numerator, exact.minExp, intervals));
    };
    for (let index = 1; index < count - 1; index += 1) {
      const node = ordered[index]!;
      const directTarget = hasFiniteGapFastPath ? minStart + precedingExtent + index * gap : Number.NaN;
      equalGapTargets[index] = normalizeZero(Number.isFinite(directTarget) ? directTarget : computeExactTarget(index));
      precedingExtent += extentOf(node);
    }
    if (gap >= 0) {
      for (let index = count - 2; index >= 1; index -= 1) {
        const node = ordered[index]!;
        const size = extentOf(node);
        if (exceedsMaxEnd(equalGapTargets[index]!, size, maxEnd, halfMaxEnd)) {
          equalGapTargets[index] = fitWithinBound(maxEnd, halfMaxEnd, size);
        }
        const upperLimit = maxTargetBeforeNext(node, ordered[index + 1]!, equalGapTargets[index + 1]!, extentOf);
        if (equalGapTargets[index]! > upperLimit) equalGapTargets[index] = upperLimit;
      }
      for (let index = 1; index < count - 1; index += 1) {
        const lowerLimit = minTargetAfterPrev(
          ordered[index - 1]!,
          ordered[index]!,
          equalGapTargets[index - 1]!,
          extentOf,
        );
        if (equalGapTargets[index]! < lowerLimit) equalGapTargets[index] = lowerLimit;
      }
      return equalGapTargets;
    }
    let strictlyOrdered = true;
    for (let index = 0; index < count - 1; index += 1) {
      if (
        !(equalGapTargets[index]! < equalGapTargets[index + 1]!) ||
        !(
          compareAxisEnd(
            equalGapTargets[index]!,
            extentOf(ordered[index]!),
            equalGapTargets[index + 1]!,
            extentOf(ordered[index + 1]!),
          ) < 0
        )
      ) {
        strictlyOrdered = false;
        break;
      }
    }
    if (strictlyOrdered) return equalGapTargets;
  }

  // Overflow fallback: keep outer span and monotonic leading edges so repeating is idempotent.
  const lastStart = last.position[axis];
  const fallbackSpan = lastStart - minStart;
  const fallbackHalfStep = (lastStart / 2 - minStart / 2) / intervals;
  const targets = Array.from<number>({ length: count });
  targets[0] = normalizeZero(minStart);
  targets[count - 1] = normalizeZero(lastStart);
  let upper = lastStart;
  for (let index = count - 2; index >= 1; index -= 1) {
    const node = ordered[index]!;
    const size = extentOf(node);
    const directIdeal = Number.isFinite(fallbackSpan) ? minStart + (fallbackSpan * index) / intervals : Number.NaN;
    const ideal = Number.isFinite(directIdeal)
      ? directIdeal
      : clampFiniteCoordinate((minStart / 2 + fallbackHalfStep * index) * 2);
    let limit = maxTargetBeforeNext(node, ordered[index + 1]!, upper, extentOf);
    if (matchesMaxEnd(node.position[axis], size, maxEnd, halfMaxEnd)) {
      limit = Math.min(limit, node.position[axis]);
    } else if (exceedsMaxEnd(limit, size, maxEnd, halfMaxEnd)) {
      limit = Math.min(limit, fitWithinBound(maxEnd, halfMaxEnd, size));
    }
    const next = normalizeZero(Math.min(ideal, limit));
    targets[index] = next;
    upper = next;
  }
  for (let index = 1; index < count - 1; index += 1) {
    const lowerLimit = minTargetAfterPrev(ordered[index - 1]!, ordered[index]!, targets[index - 1]!, extentOf);
    if (targets[index]! < lowerLimit) targets[index] = normalizeZero(lowerLimit);
  }
  return targets;
}

function resolveLastTarget(lastStart: number, lastExtent: number, maxEnd: number, halfMaxEnd: number): number {
  if (matchesMaxEnd(lastStart, lastExtent, maxEnd, halfMaxEnd)) {
    return normalizeZero(lastStart);
  }
  return fitWithinBound(maxEnd, halfMaxEnd, lastExtent);
}

function numberToDyadic(value: number): Readonly<{ mantissa: bigint; exp: number }> {
  if (value === 0) return { mantissa: 0n, exp: 0 };
  f64Scratch[0] = value;
  const bits = u64Scratch[0]!;
  const negative = bits >> 63n !== 0n;
  const rawExp = Number((bits >> 52n) & 0x7ffn);
  const rawFrac = bits & 0xfffffffffffffn;
  const magnitude = rawExp === 0 ? rawFrac : rawFrac | (1n << 52n);
  const exp = rawExp === 0 ? -1074 : rawExp - 1075;
  return { mantissa: negative ? -magnitude : magnitude, exp };
}

function dyadicRatioToNumber(mantissa: bigint, exp: number, divisor = 1): number {
  if (mantissa === 0n) return 0;
  const sign = mantissa < 0n ? -1 : 1;
  const abs = mantissa < 0n ? -mantissa : mantissa;
  const den = BigInt(divisor);
  const bitDiff = abs.toString(2).length - den.toString(2).length;
  const k = Math.min(53 - bitDiff, exp + 1074);
  const num = k >= 0 ? abs << BigInt(k) : abs;
  let denom = k >= 0 ? den : den << BigInt(-k);
  let quotient = num / denom;
  let remainder = num % denom;
  let targetExp = exp - k;
  if (quotient >= 1n << 53n) {
    remainder += (quotient & 1n) * denom;
    denom <<= 1n;
    quotient >>= 1n;
    targetExp += 1;
  }
  const twiceRemainder = remainder << 1n;
  const roundUp = twiceRemainder > denom || (twiceRemainder === denom && (quotient & 1n) === 1n);
  let result = sign * Number(roundUp ? quotient + 1n : quotient);
  let remaining = targetExp;
  while (remaining > 512) {
    result *= 2 ** 512;
    if (!Number.isFinite(result)) return result;
    remaining -= 512;
  }
  while (remaining < -512) {
    result *= 2 ** -512;
    if (result === 0) return 0;
    remaining += 512;
  }
  return result * 2 ** remaining;
}

function sumDyadicValues(values: readonly number[]): Readonly<{ mantissa: bigint; exp: number }> {
  const terms: Array<Readonly<{ mantissa: bigint; exp: number }>> = [];
  let minExp = 0;
  let hasNonZero = false;
  for (const value of values) {
    if (value === 0) continue;
    const term = numberToDyadic(value);
    terms.push(term);
    if (!hasNonZero || term.exp < minExp) {
      minExp = term.exp;
      hasNonZero = true;
    }
  }
  if (!hasNonZero) return { mantissa: 0n, exp: 0 };
  let mantissa = 0n;
  for (const term of terms) {
    mantissa += term.mantissa << BigInt(term.exp - minExp);
  }
  return { mantissa, exp: minExp };
}

function buildExactDistribution(
  ordered: readonly CanvasNode[],
  minStart: number,
  lastTarget: number,
  intervals: number,
  extentOf: (node: CanvasNode) => number,
): ExactDistribution {
  const minStartTerm = numberToDyadic(minStart);
  const lastTargetTerm = numberToDyadic(lastTarget);
  const extentTerms: Array<Readonly<{ mantissa: bigint; exp: number }>> = [];
  let minExp = 0;
  let hasNonZero = false;
  const trackExp = (term: Readonly<{ mantissa: bigint; exp: number }>): void => {
    if (term.mantissa === 0n) return;
    if (!hasNonZero || term.exp < minExp) {
      minExp = term.exp;
      hasNonZero = true;
    }
  };
  trackExp(minStartTerm);
  trackExp(lastTargetTerm);
  for (let index = 0; index < intervals; index += 1) {
    const term = numberToDyadic(extentOf(ordered[index]!));
    extentTerms.push(term);
    trackExp(term);
  }
  const align = (term: Readonly<{ mantissa: bigint; exp: number }>): bigint =>
    term.mantissa === 0n ? 0n : term.mantissa << BigInt(term.exp - minExp);
  const alignedMinStart = align(minStartTerm);
  let freeSpace = align(lastTargetTerm) - alignedMinStart;
  const extents: bigint[] = [];
  for (const term of extentTerms) {
    const aligned = align(term);
    extents.push(aligned);
    freeSpace -= aligned;
  }
  return { minExp, minStart: alignedMinStart, extents, freeSpace };
}

function maxTargetBeforeNext(
  current: CanvasNode,
  next: CanvasNode,
  nextTarget: number,
  extentOf: (node: CanvasNode) => number,
): number {
  return extentOf(current) > extentOf(next) ? prevFiniteFloat(nextTarget) : nextTarget;
}

function minTargetAfterPrev(
  previous: CanvasNode,
  current: CanvasNode,
  previousTarget: number,
  extentOf: (node: CanvasNode) => number,
): number {
  return extentOf(previous) > extentOf(current) ? nextFiniteFloat(previousTarget) : previousTarget;
}

function prevFiniteFloat(value: number): number {
  if (value === -Number.MAX_VALUE) return -Number.MAX_VALUE;
  if (value === 0) return -Number.MIN_VALUE;
  f64Scratch[0] = value;
  const bits = u64Scratch[0]!;
  u64Scratch[0] = value > 0 ? bits - 1n : bits + 1n;
  return normalizeZero(f64Scratch[0]!);
}

function nextFiniteFloat(value: number): number {
  if (value === Number.MAX_VALUE) return Number.MAX_VALUE;
  if (value === 0) return Number.MIN_VALUE;
  f64Scratch[0] = value;
  const bits = u64Scratch[0]!;
  u64Scratch[0] = value > 0 ? bits + 1n : bits - 1n;
  return normalizeZero(f64Scratch[0]!);
}

function matchesMaxEnd(start: number, size: number, maxEnd: number, halfMaxEnd: number): boolean {
  if (Number.isFinite(maxEnd)) return start + size === maxEnd;
  return start / 2 + size / 2 >= halfMaxEnd;
}

function exceedsMaxEnd(start: number, size: number, maxEnd: number, halfMaxEnd: number): boolean {
  if (Number.isFinite(maxEnd)) return start + size > maxEnd;
  return start / 2 + size / 2 > halfMaxEnd;
}

function compareAxisEnd(leftStart: number, leftSize: number, rightStart: number, rightSize: number): number {
  const leftEnd = leftStart + leftSize;
  const rightEnd = rightStart + rightSize;
  if (Number.isFinite(leftEnd) && Number.isFinite(rightEnd) && leftEnd !== rightEnd) {
    return compareFiniteNumber(leftEnd, rightEnd);
  }
  const diff = sumDyadicValues([leftStart, leftSize, -rightStart, -rightSize]).mantissa;
  return diff < 0n ? -1 : diff > 0n ? 1 : 0;
}

function fitWithinBound(maxEnd: number, halfMaxEnd: number, size: number): number {
  const finite = Number.isFinite(maxEnd);
  let start: number;
  let step: number;
  if (finite) {
    start = maxEnd - size;
    step = start + size - maxEnd;
  } else {
    const halfStart = halfMaxEnd - size / 2;
    if (halfStart >= Number.MAX_VALUE / 2) return Number.MAX_VALUE;
    start = halfStart * 2;
    step = (start / 2 + size / 2 - halfMaxEnd) * 2;
  }
  const boundScale = finite ? Math.abs(maxEnd) : Math.abs(halfMaxEnd);
  if (!Number.isFinite(step) || step <= 0) {
    step = Math.max(Math.abs(start), boundScale) * (Number.EPSILON / 2) || Number.MIN_VALUE;
  }
  while (exceedsMaxEnd(start, size, maxEnd, halfMaxEnd) && step > 0 && Number.isFinite(step)) {
    const next = start - step;
    if (!Number.isFinite(next)) break;
    if (next === start) step *= 2;
    else start = next;
  }
  return normalizeZero(start);
}

function clampFiniteCoordinate(value: number): number {
  if (value === Number.POSITIVE_INFINITY) return Number.MAX_VALUE;
  if (value === Number.NEGATIVE_INFINITY) return -Number.MAX_VALUE;
  return value;
}

function compareFiniteNumber(left: number, right: number): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function assertFinitePoint(point: Readonly<{ x: number; y: number }>, id: NodeId): void {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new ArrangeError('INVALID_INPUT', 'Node position must be finite.', { nodeId: id });
  }
}

function assertFiniteNodeGeometry(node: CanvasNode): void {
  assertFinitePoint(node.position, node.id);
  if (node.size !== undefined) {
    if (
      !Number.isFinite(node.size.width) ||
      node.size.width < 0 ||
      !Number.isFinite(node.size.height) ||
      node.size.height < 0
    ) {
      throw new ArrangeError('INVALID_INPUT', 'Node size must be finite and non-negative.', { nodeId: node.id });
    }
  }
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function compareCanonicalId(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareMoveByNodeId(left: MoveNodeInput, right: MoveNodeInput): number {
  return compareCanonicalId(left.nodeId, right.nodeId);
}
