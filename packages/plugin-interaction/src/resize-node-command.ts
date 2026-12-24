import { nodeId, type Point, type Size } from '@nodebraid/kernel';
import { defineCommand, type CommandHandler } from '@nodebraid/plugin-command';
import type { KernelService } from '@nodebraid/plugin-kernel';
import type { ResizeHandle } from '@nodebraid/renderer-api';

import { isRecord } from './canvas-value-validation';
import type { ResizeNodeInput, ResizeNodeResult } from './contracts';
import { snapCoordinate, type GridSnap } from './grid-snap';
import { InteractionError } from './interaction-error';

export const DEFAULT_MIN_NODE_SIZE: Size = Object.freeze({ width: 24, height: 24 });

export const resizeNodeCommand = defineCommand<ResizeNodeInput, ResizeNodeResult>('interaction.node.resize');

/** @internal */
export function createResizeNodeHandler(
  kernel: KernelService,
  minNodeSize: Size = DEFAULT_MIN_NODE_SIZE,
): CommandHandler<ResizeNodeInput, ResizeNodeResult> {
  return (input, execution) => {
    execution.signal.throwIfAborted();
    const captured = captureResizeNodeInput(input);
    if (
      !Number.isFinite(captured.basePosition.x) ||
      !Number.isFinite(captured.basePosition.y) ||
      !Number.isFinite(captured.position.x) ||
      !Number.isFinite(captured.position.y)
    ) {
      throw new InteractionError('INVALID_RESIZE', 'Resize Node Command positions must be finite.');
    }
    if (
      !Number.isFinite(captured.baseSize.width) ||
      captured.baseSize.width < 0 ||
      !Number.isFinite(captured.baseSize.height) ||
      captured.baseSize.height < 0 ||
      !Number.isFinite(captured.size.width) ||
      captured.size.width < 0 ||
      !Number.isFinite(captured.size.height) ||
      captured.size.height < 0
    ) {
      throw new InteractionError('INVALID_RESIZE', 'Resize Node Command sizes must be finite non-negative numbers.');
    }
    if (captured.size.width < minNodeSize.width || captured.size.height < minNodeSize.height) {
      throw new InteractionError('INVALID_RESIZE', 'Resize Node Command size is smaller than minNodeSize.');
    }
    if (
      !Number.isFinite(captured.position.x + captured.size.width) ||
      !Number.isFinite(captured.position.y + captured.size.height)
    ) {
      throw new InteractionError('INVALID_RESIZE', 'Resize Node Command resulting bounds exceed finite range.');
    }
    return kernel.transact(
      (transaction) => {
        const node = transaction.query.getNode(captured.nodeId);
        if (
          !node ||
          !node.size ||
          node.position.x !== captured.basePosition.x ||
          node.position.y !== captured.basePosition.y ||
          node.size.width !== captured.baseSize.width ||
          node.size.height !== captured.baseSize.height
        ) {
          throw new InteractionError('STALE_GESTURE', 'Resize Node Command source geometry is stale.');
        }
        if (
          captured.position.x === captured.basePosition.x &&
          captured.position.y === captured.basePosition.y &&
          captured.size.width === captured.baseSize.width &&
          captured.size.height === captured.baseSize.height
        ) {
          return;
        }
        transaction.nodes.replace(captured.nodeId, {
          ...node,
          position: Object.freeze({
            x: normalizeZero(captured.position.x),
            y: normalizeZero(captured.position.y),
          }),
          size: Object.freeze({
            width: normalizeZero(captured.size.width),
            height: normalizeZero(captured.size.height),
          }),
        });
      },
      { origin: 'interaction', commandId: execution.commandId },
    );
  };
}

/** @internal */
export function computeNodeResizeGeometry(params: {
  readonly handle: ResizeHandle;
  readonly basePosition: Point;
  readonly baseSize: Size;
  readonly startWorldPoint: Point;
  readonly worldPoint: Point;
  readonly gridSnap: GridSnap;
  readonly minNodeSize: Size;
}): { readonly position: Point; readonly size: Size } {
  const { handle, basePosition, baseSize, startWorldPoint, worldPoint, gridSnap, minNodeSize } = params;
  const dx = worldPoint.x - startWorldPoint.x;
  const dy = worldPoint.y - startWorldPoint.y;
  const baseLeft = basePosition.x;
  const baseTop = basePosition.y;
  const baseRight = baseLeft + baseSize.width;
  const baseBottom = baseTop + baseSize.height;
  const targetMinW = minNodeSize.width;
  const targetMinH = minNodeSize.height;

  let nextLeft = baseLeft;
  let width = baseSize.width;
  if (handle === 'nw' || handle === 'sw') {
    if (!gridSnap.enabled && dx === 0 && baseSize.width >= targetMinW) {
      nextLeft = baseLeft;
      width = baseSize.width;
    } else {
      const rawLeft = Number.isFinite(dx) ? baseLeft + dx : baseLeft;
      const candidateLeft = gridSnap.enabled ? snapCoordinate(rawLeft, gridSnap.step) : rawLeft;
      const maxLeft = baseRight - targetMinW;
      if (Number.isFinite(candidateLeft) && Number.isFinite(maxLeft)) {
        if (candidateLeft >= maxLeft) {
          nextLeft = maxLeft;
          width = targetMinW;
        } else {
          nextLeft = candidateLeft;
          width = Math.max(targetMinW, baseRight - nextLeft);
        }
      }
    }
  } else if (!gridSnap.enabled && dx === 0 && baseSize.width >= targetMinW) {
    width = baseSize.width;
  } else {
    const rawRight = Number.isFinite(dx) ? baseRight + dx : baseRight;
    const candidateRight = gridSnap.enabled ? snapCoordinate(rawRight, gridSnap.step) : rawRight;
    const minRight = baseLeft + targetMinW;
    if (Number.isFinite(candidateRight) && Number.isFinite(minRight)) {
      if (candidateRight <= minRight) {
        width = targetMinW;
      } else {
        width = Math.max(targetMinW, candidateRight - baseLeft);
      }
    }
  }

  let nextTop = baseTop;
  let height = baseSize.height;
  if (handle === 'nw' || handle === 'ne') {
    if (!gridSnap.enabled && dy === 0 && baseSize.height >= targetMinH) {
      nextTop = baseTop;
      height = baseSize.height;
    } else {
      const rawTop = Number.isFinite(dy) ? baseTop + dy : baseTop;
      const candidateTop = gridSnap.enabled ? snapCoordinate(rawTop, gridSnap.step) : rawTop;
      const maxTop = baseBottom - targetMinH;
      if (Number.isFinite(candidateTop) && Number.isFinite(maxTop)) {
        if (candidateTop >= maxTop) {
          nextTop = maxTop;
          height = targetMinH;
        } else {
          nextTop = candidateTop;
          height = Math.max(targetMinH, baseBottom - nextTop);
        }
      }
    }
  } else if (!gridSnap.enabled && dy === 0 && baseSize.height >= targetMinH) {
    height = baseSize.height;
  } else {
    const rawBottom = Number.isFinite(dy) ? baseBottom + dy : baseBottom;
    const candidateBottom = gridSnap.enabled ? snapCoordinate(rawBottom, gridSnap.step) : rawBottom;
    const minBottom = baseTop + targetMinH;
    if (Number.isFinite(candidateBottom) && Number.isFinite(minBottom)) {
      if (candidateBottom <= minBottom) {
        height = targetMinH;
      } else {
        height = Math.max(targetMinH, candidateBottom - baseTop);
      }
    }
  }

  if (
    !Number.isFinite(nextLeft) ||
    !Number.isFinite(nextTop) ||
    !Number.isFinite(width) ||
    width < 0 ||
    !Number.isFinite(height) ||
    height < 0 ||
    !Number.isFinite(nextLeft + width) ||
    !Number.isFinite(nextTop + height)
  ) {
    return {
      position: Object.freeze({ x: normalizeZero(baseLeft), y: normalizeZero(baseTop) }),
      size: Object.freeze({ width: normalizeZero(baseSize.width), height: normalizeZero(baseSize.height) }),
    };
  }
  return {
    position: Object.freeze({ x: normalizeZero(nextLeft), y: normalizeZero(nextTop) }),
    size: Object.freeze({ width: normalizeZero(width), height: normalizeZero(height) }),
  };
}

function captureResizeNodeInput(value: unknown): ResizeNodeInput {
  if (!isRecord(value)) throwInvalidResizeInput();
  const id = value.nodeId;
  if (typeof id !== 'string' || id.length === 0) throwInvalidResizeInput();
  const basePosition = capturePoint(value.basePosition);
  const baseSize = captureSize(value.baseSize);
  const position = capturePoint(value.position);
  const size = captureSize(value.size);
  return {
    nodeId: nodeId(id),
    basePosition,
    baseSize,
    position,
    size,
  };
}

function capturePoint(value: unknown): Point {
  if (!isRecord(value)) throwInvalidResizeInput();
  const x = value.x;
  const y = value.y;
  if (typeof x !== 'number' || typeof y !== 'number') throwInvalidResizeInput();
  return { x, y };
}

function captureSize(value: unknown): Size {
  if (!isRecord(value)) throwInvalidResizeInput();
  const width = value.width;
  const height = value.height;
  if (typeof width !== 'number' || typeof height !== 'number') throwInvalidResizeInput();
  return { width, height };
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function throwInvalidResizeInput(): never {
  throw new InteractionError('INVALID_RESIZE', 'Resize Node Command input is malformed.');
}
