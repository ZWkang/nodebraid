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
  // Tie-break by trailing edge before ID so zero-extent nodes stay ordered across repeats.
  const ordered = [...nodes].sort(
    (left, right) =>
      left.position[axis] - right.position[axis] ||
      left.position[axis] + extentOf(left) - (right.position[axis] + extentOf(right)) ||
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
  let nonLastExtent = 0;
  let minExtent = Number.POSITIVE_INFINITY;
  for (let index = 0; index < count; index += 1) {
    const node = ordered[index]!;
    const size = extentOf(node);
    const end = node.position[axis] + size;
    if (end > maxEnd) maxEnd = end;
    if (index < count - 1) nonLastExtent += size;
    if (size < minExtent) minExtent = size;
  }

  const lastExtent = extentOf(last);
  const lastTarget =
    last.position[axis] + lastExtent === maxEnd
      ? normalizeZero(last.position[axis])
      : fitWithinMaxEnd(maxEnd, lastExtent);
  const gap = (lastTarget - minStart - nonLastExtent) / (count - 1);

  if (gap >= 0 || minExtent + gap > 0) {
    const equalGapTargets = Array.from<number>({ length: count });
    equalGapTargets[0] = normalizeZero(minStart);
    equalGapTargets[count - 1] = lastTarget;
    let precedingExtent = extentOf(first);
    for (let index = 1; index < count - 1; index += 1) {
      const node = ordered[index]!;
      equalGapTargets[index] = normalizeZero(minStart + precedingExtent + index * gap);
      precedingExtent += extentOf(node);
    }
    if (gap >= 0) {
      for (let index = count - 2; index >= 1; index -= 1) {
        const size = extentOf(ordered[index]!);
        if (equalGapTargets[index]! + size > maxEnd) equalGapTargets[index] = fitWithinMaxEnd(maxEnd, size);
        if (equalGapTargets[index]! > equalGapTargets[index + 1]!) equalGapTargets[index] = equalGapTargets[index + 1]!;
      }
      for (let index = 1; index < count - 1; index += 1) {
        if (equalGapTargets[index]! < equalGapTargets[index - 1]!) equalGapTargets[index] = equalGapTargets[index - 1]!;
      }
      return equalGapTargets;
    }
    let strictlyOrdered = true;
    for (let index = 0; index < count - 1; index += 1) {
      if (
        !(equalGapTargets[index]! < equalGapTargets[index + 1]!) ||
        !(
          equalGapTargets[index]! + extentOf(ordered[index]!) <
          equalGapTargets[index + 1]! + extentOf(ordered[index + 1]!)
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
  const targets = Array.from<number>({ length: count });
  targets[0] = normalizeZero(minStart);
  targets[count - 1] = normalizeZero(lastStart);
  let upper = lastStart;
  for (let index = count - 2; index >= 1; index -= 1) {
    const node = ordered[index]!;
    const size = extentOf(node);
    const ideal = minStart + ((lastStart - minStart) * index) / (count - 1);
    let limit = upper;
    if (node.position[axis] + size === maxEnd) {
      limit = Math.min(limit, node.position[axis]);
    } else if (limit + size > maxEnd) {
      limit = Math.min(limit, fitWithinMaxEnd(maxEnd, size));
    }
    const next = normalizeZero(Math.min(ideal, limit));
    targets[index] = next;
    upper = next;
  }
  return targets;
}

function fitWithinMaxEnd(maxEnd: number, size: number): number {
  let start = maxEnd - size;
  let step = start + size - maxEnd;
  while (start + size > maxEnd && step > 0) {
    const next = start - step;
    if (next === start) step *= 2;
    else start = next;
  }
  return normalizeZero(start);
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
