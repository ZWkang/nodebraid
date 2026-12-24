import { nodeId, type CanvasEdge, type CanvasNode, type EdgeId, type NodeId, type Point } from '@nodebraid/kernel';
import { defineCommand, type CommandHandler } from '@nodebraid/plugin-command';
import type { KernelService } from '@nodebraid/plugin-kernel';

import type { MoveNodeInput, MoveNodesInput, MoveNodesResult } from './contracts';
import { isRecord } from './canvas-value-validation';
import { InteractionError } from './interaction-error';

export const moveNodesCommand = defineCommand<MoveNodesInput, MoveNodesResult>('interaction.nodes.move');

/** @internal */
export function createMoveNodesHandler(kernel: KernelService): CommandHandler<MoveNodesInput, MoveNodesResult> {
  return (input, execution) => {
    execution.signal.throwIfAborted();
    const moves = captureMoveNodesInput(input);
    if (moves.length === 0) {
      throw new InteractionError('INVALID_MOVE', 'Move Nodes Command requires at least one Node.');
    }
    const seenNodeIds = new Set<string>();
    let previousNodeId: string | undefined;
    for (const move of moves) {
      if (seenNodeIds.has(move.nodeId)) {
        throw new InteractionError('INVALID_MOVE', 'Move Nodes Command Node IDs must be unique.');
      }
      seenNodeIds.add(move.nodeId);
      if (previousNodeId !== undefined && previousNodeId > move.nodeId) {
        throw new InteractionError('INVALID_MOVE', 'Move Nodes Command Node IDs must use canonical order.');
      }
      previousNodeId = move.nodeId;
      if (
        !Number.isFinite(move.basePosition.x) ||
        !Number.isFinite(move.basePosition.y) ||
        !Number.isFinite(move.position.x) ||
        !Number.isFinite(move.position.y)
      ) {
        throw new InteractionError('INVALID_MOVE', 'Move Nodes Command positions must be finite.');
      }
    }
    const movesById = new Map(moves.map((move) => [move.nodeId, move]));
    return kernel.transact(
      (transaction) => {
        for (const move of moves) {
          const node = transaction.query.getNode(move.nodeId);
          if (!node || node.position.x !== move.basePosition.x || node.position.y !== move.basePosition.y) {
            throw new InteractionError('STALE_GESTURE', 'Move Nodes Command source position is stale.');
          }
          if (move.parentId !== undefined) {
            if (node.parentId !== move.baseParentId) {
              throw new InteractionError('STALE_GESTURE', 'Move Nodes Command source parent is stale.');
            }
            if (move.parentId !== null && !transaction.query.getNode(move.parentId)) {
              throw new InteractionError('STALE_GESTURE', 'Move Nodes Command target parent is unavailable.');
            }
          }
        }
        const nextParentIds = new Map<NodeId, NodeId | undefined>();
        for (const move of moves) {
          if (move.parentId !== undefined) {
            nextParentIds.set(move.nodeId, move.parentId === null ? undefined : move.parentId);
          }
        }
        if (nextParentIds.size > 0) {
          for (const [movedId] of nextParentIds) {
            const visited = new Set<NodeId>([movedId]);
            let cursor = nextParentIds.get(movedId);
            while (cursor !== undefined) {
              if (visited.has(cursor)) {
                throw new InteractionError('INVALID_MOVE', 'Move Nodes Command reparent would create a parent cycle.');
              }
              visited.add(cursor);
              cursor = nextParentIds.has(cursor)
                ? nextParentIds.get(cursor)
                : transaction.query.getNode(cursor)?.parentId;
            }
          }
        }
        const affectedEdges = new Map<EdgeId, CanvasEdge>();
        for (const move of moves) {
          for (const edge of transaction.query.getIncidentEdges(move.nodeId)) {
            if (
              edge.waypoints !== undefined &&
              edge.waypoints.length > 0 &&
              movesById.has(edge.source.nodeId) &&
              movesById.has(edge.target.nodeId)
            ) {
              affectedEdges.set(edge.id, edge);
            }
          }
        }
        for (const move of moves) {
          const node = transaction.query.getNode(move.nodeId);
          if (!node) throw new InteractionError('STALE_GESTURE', 'Move Nodes Command target disappeared.');
          let nextNode: CanvasNode;
          if (move.parentId === undefined) {
            nextNode = { ...node, position: move.position };
          } else if (move.parentId === null) {
            const { parentId: _removed, ...rest } = node;
            nextNode = { ...rest, position: move.position };
          } else {
            nextNode = { ...node, position: move.position, parentId: move.parentId };
          }
          transaction.nodes.replace(move.nodeId, nextNode);
        }
        for (const edge of [...affectedEdges.values()].sort((left, right) => (left.id < right.id ? -1 : 1))) {
          const sourceMove = movesById.get(edge.source.nodeId)!;
          const targetMove = movesById.get(edge.target.nodeId)!;
          const dx = computeWaypointAxisDelta(
            sourceMove.basePosition.x,
            sourceMove.position.x,
            targetMove.basePosition.x,
            targetMove.position.x,
          );
          const dy = computeWaypointAxisDelta(
            sourceMove.basePosition.y,
            sourceMove.position.y,
            targetMove.basePosition.y,
            targetMove.position.y,
          );
          if (dx.kind === 'single' && dx.delta === 0 && dy.kind === 'single' && dy.delta === 0) continue;
          const waypoints = edge.waypoints!.map((point) => {
            const x = applyWaypointAxisDelta(point.x, dx);
            const y = applyWaypointAxisDelta(point.y, dy);
            if (!Number.isFinite(x) || !Number.isFinite(y)) {
              throw new InteractionError('INVALID_MOVE', 'Move Nodes Command translated waypoints must be finite.');
            }
            return { x, y };
          });
          transaction.edges.replace(edge.id, { ...edge, waypoints });
        }
      },
      { origin: 'interaction', commandId: execution.commandId },
    );
  };
}

function captureMoveNodesInput(value: unknown): readonly MoveNodeInput[] {
  if (!isRecord(value)) throwInvalidMoveInput();
  const moves = value.moves;
  if (!Array.isArray(moves)) throwInvalidMoveInput();
  const length = +moves.length;
  const captured: MoveNodeInput[] = [];
  // Keep native length coercion and lazy indices without trusting caller traversal hooks.
  for (const index of Array.prototype.keys.call({ length })) {
    const move: unknown = moves[index];
    if (!isRecord(move)) throwInvalidMoveInput();
    const id = move.nodeId;
    if (typeof id !== 'string' || id.length === 0) throwInvalidMoveInput();
    const basePosition = captureMovePoint(move.basePosition);
    const position = captureMovePoint(move.position);
    const rawBaseParentId = move.baseParentId;
    const rawParentId = move.parentId;
    if (rawBaseParentId !== undefined && (typeof rawBaseParentId !== 'string' || rawBaseParentId.length === 0)) {
      throwInvalidMoveInput();
    }
    if (
      rawParentId !== undefined &&
      rawParentId !== null &&
      (typeof rawParentId !== 'string' || rawParentId.length === 0)
    ) {
      throwInvalidMoveInput();
    }
    captured.push({
      nodeId: nodeId(id),
      basePosition,
      position,
      ...(rawBaseParentId === undefined ? {} : { baseParentId: nodeId(rawBaseParentId) }),
      ...(rawParentId === undefined ? {} : { parentId: rawParentId === null ? null : nodeId(rawParentId) }),
    });
  }
  return captured;
}

function captureMovePoint(value: unknown): Point {
  if (!isRecord(value)) throwInvalidMoveInput();
  const x = value.x;
  if (typeof x !== 'number') throwInvalidMoveInput();
  const y = value.y;
  if (typeof y !== 'number') throwInvalidMoveInput();
  return { x, y };
}

type WaypointAxisDelta =
  | { readonly kind: 'single'; readonly delta: number }
  | { readonly kind: 'split'; readonly first: number; readonly second: number };

function computeWaypointAxisDelta(
  sourceBase: number,
  sourcePosition: number,
  targetBase: number,
  targetPosition: number,
): WaypointAxisDelta {
  const sourceDelta = sourcePosition - sourceBase;
  const targetDelta = targetPosition - targetBase;
  if (Number.isFinite(sourceDelta) && Number.isFinite(targetDelta)) {
    const delta = sourceDelta === targetDelta ? sourceDelta : sourceDelta / 2 + targetDelta / 2;
    return { kind: 'single', delta };
  }
  const halfSource = Number.isFinite(sourceDelta) ? sourceDelta / 2 : sourcePosition / 2 - sourceBase / 2;
  const halfTarget = Number.isFinite(targetDelta) ? targetDelta / 2 : targetPosition / 2 - targetBase / 2;
  const combined = halfSource + halfTarget;
  if (Number.isFinite(combined)) {
    return { kind: 'single', delta: combined };
  }
  return { kind: 'split', first: halfSource, second: halfTarget };
}

function applyWaypointAxisDelta(value: number, delta: WaypointAxisDelta): number {
  const translated = delta.kind === 'single' ? value + delta.delta : value + delta.first + delta.second;
  return translated === 0 ? 0 : translated;
}

function throwInvalidMoveInput(): never {
  throw new InteractionError('INVALID_MOVE', 'Move Nodes Command input is malformed.');
}
