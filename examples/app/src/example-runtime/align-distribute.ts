import {
  moveNodesCommand,
  type CanvasNode,
  type CommandService,
  type KernelService,
  type MoveNodeInput,
  type MoveNodesResult,
  type SessionService,
} from '@nodebraid/core';

export type SelectionArrangeOperation = 'align-left' | 'align-top' | 'distribute-horizontal' | 'distribute-vertical';

export interface SelectionArrangeServices {
  readonly commands: CommandService;
  readonly kernel: KernelService;
  readonly session: SessionService;
}

const minNodesByOperation: Readonly<Record<SelectionArrangeOperation, number>> = {
  'align-left': 2,
  'align-top': 2,
  'distribute-horizontal': 3,
  'distribute-vertical': 3,
};

export function canArrangeSelection(selectedNodeCount: number, operation: SelectionArrangeOperation): boolean {
  return selectedNodeCount >= minNodesByOperation[operation];
}

export function planSelectionArrange(
  nodes: readonly CanvasNode[],
  operation: SelectionArrangeOperation,
): readonly MoveNodeInput[] {
  if (!canArrangeSelection(nodes.length, operation)) return [];

  if (operation === 'align-left' || operation === 'align-top') {
    const axis = operation === 'align-left' ? 'x' : 'y';
    const target = normalizeZero(Math.min(...nodes.map((node) => node.position[axis])));
    const moves: MoveNodeInput[] = [];
    for (const node of nodes) {
      if (node.position[axis] !== target) {
        moves.push(createAxisMove(node, axis, target));
      }
    }
    return moves.sort(compareMoveByNodeId);
  }

  const axis = operation === 'distribute-horizontal' ? 'x' : 'y';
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

  const moves: MoveNodeInput[] = [];
  for (let index = 0; index < ordered.length; index += 1) {
    const node = ordered[index]!;
    const target = targets[index]!;
    if (target !== node.position[axis]) {
      moves.push(createAxisMove(node, axis, target));
    }
  }
  return moves.sort(compareMoveByNodeId);
}

export async function arrangeSelectedNodes(
  runtime: SelectionArrangeServices,
  operation: SelectionArrangeOperation,
): Promise<MoveNodesResult> {
  const { nodeIds } = runtime.session.getSnapshot().selection;
  const { query } = runtime.kernel.read();
  const selectedNodes: CanvasNode[] = [];
  for (const id of nodeIds) {
    const node = query.getNode(id);
    if (node) selectedNodes.push(node);
  }
  const moves = planSelectionArrange(selectedNodes, operation);
  if (moves.length === 0) return null;
  return runtime.commands.execute(moveNodesCommand, { moves });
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

const f64Scratch = new Float64Array(1);
const u64Scratch = new BigUint64Array(f64Scratch.buffer);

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

interface ExactDistribution {
  readonly minExp: number;
  readonly minStart: bigint;
  readonly extents: readonly bigint[];
  readonly freeSpace: bigint;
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

function createAxisMove(node: CanvasNode, axis: 'x' | 'y', target: number): MoveNodeInput {
  return {
    nodeId: node.id,
    basePosition: node.position,
    position: axis === 'x' ? { x: target, y: node.position.y } : { x: node.position.x, y: target },
  };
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
