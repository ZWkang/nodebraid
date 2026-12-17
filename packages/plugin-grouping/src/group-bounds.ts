import type { CanvasNode } from '@nodebraid/kernel';

import type { GroupBounds, GroupPadding } from './contracts';
import { GroupingError } from './grouping-error';
import { isRecord } from './grouping-input';

interface ResolvedPadding {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** Computes a frozen world bounding box with optional padding from sized member Nodes. */
export function computeGroupBounds(nodes: readonly CanvasNode[], padding?: GroupPadding): GroupBounds {
  if (!Array.isArray(nodes)) {
    throw new GroupingError('INVALID_INPUT', 'computeGroupBounds requires a non-empty array of sized Nodes.');
  }
  const length = +nodes.length;
  if (length === 0) {
    throw new GroupingError('INVALID_INPUT', 'computeGroupBounds requires at least one member Node.');
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const index of Array.prototype.keys.call({ length })) {
    const entry: unknown = nodes[index];
    if (!isRecord(entry)) {
      throw new GroupingError('INVALID_INPUT', 'Each member Node must be an object with position and size.');
    }
    const position = entry.position;
    if (!isRecord(position)) {
      throw new GroupingError('INVALID_INPUT', 'Each member Node requires a finite position.');
    }
    const x = position.x;
    const y = position.y;
    if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) {
      throw new GroupingError('INVALID_INPUT', 'Each member Node position must have finite x and y coordinates.');
    }
    const size = entry.size;
    if (!isRecord(size)) {
      throw new GroupingError('INVALID_INPUT', 'computeGroupBounds requires every member Node to have a size.');
    }
    const width = size.width;
    const height = size.height;
    if (
      typeof width !== 'number' ||
      !Number.isFinite(width) ||
      width < 0 ||
      typeof height !== 'number' ||
      !Number.isFinite(height) ||
      height < 0
    ) {
      throw new GroupingError('INVALID_INPUT', 'Each member Node size must have finite non-negative width and height.');
    }
    const right = x + width;
    const bottom = y + height;
    if (!Number.isFinite(right) || !Number.isFinite(bottom)) {
      throw new GroupingError('INVALID_INPUT', 'Member Node bounds exceed finite coordinate range.');
    }
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (right > maxX) maxX = right;
    if (bottom > maxY) maxY = bottom;
  }

  const resolvedPadding = capturePadding(padding);
  const x = minX - resolvedPadding.left;
  const y = minY - resolvedPadding.top;
  const width = maxX - minX + resolvedPadding.left + resolvedPadding.right;
  const height = maxY - minY + resolvedPadding.top + resolvedPadding.bottom;

  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    width < 0 ||
    !Number.isFinite(height) ||
    height < 0
  ) {
    throw new GroupingError('INVALID_INPUT', 'Computed group bounds exceed finite coordinate range.');
  }

  return Object.freeze({
    position: Object.freeze({ x, y }),
    size: Object.freeze({ width, height }),
  });
}

function capturePadding(padding: unknown): ResolvedPadding {
  if (padding === undefined) return { top: 0, right: 0, bottom: 0, left: 0 };
  if (typeof padding === 'number') {
    if (!Number.isFinite(padding) || padding < 0) {
      throw new GroupingError('INVALID_INPUT', 'Group bounds padding must be a finite non-negative number.');
    }
    return { top: padding, right: padding, bottom: padding, left: padding };
  }
  if (!isRecord(padding)) {
    throw new GroupingError('INVALID_INPUT', 'Group bounds padding must be a non-negative number or side object.');
  }
  return {
    top: readPaddingSide(padding.top, 'top'),
    right: readPaddingSide(padding.right, 'right'),
    bottom: readPaddingSide(padding.bottom, 'bottom'),
    left: readPaddingSide(padding.left, 'left'),
  };
}

function readPaddingSide(value: unknown, side: string): number {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new GroupingError('INVALID_INPUT', `Group bounds padding.${side} must be a finite non-negative number.`);
  }
  return value;
}
