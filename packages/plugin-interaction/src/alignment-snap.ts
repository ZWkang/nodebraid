import type { AlignmentGuide } from '@nodebraid/interaction-api';
import type { CanvasNode, NodeId, Point } from '@nodebraid/kernel';
import { defineService } from '@nodebraid/runtime-cordis';

import { InteractionError } from './interaction-error';

export const DEFAULT_ALIGNMENT_SNAP_THRESHOLD = 6;

export type AlignmentSnap = { readonly enabled: false } | { readonly enabled: true; readonly threshold: number };

export type AlignmentSnapConfig = { readonly enabled: false } | { readonly enabled: true; readonly threshold?: number };

export interface AlignmentSnapService {
  getSnapshot(): AlignmentSnap;
  subscribe(listener: () => void): () => void;
  set(next: AlignmentSnapConfig): void;
}

export const alignmentSnapService = defineService<AlignmentSnapService>('interaction.alignment-snap');

/** @internal */
export const disabledAlignmentSnap: AlignmentSnap = Object.freeze({ enabled: false });

/** @internal */
export function captureAlignmentSnap(value: unknown, code: 'INVALID_CONFIG' | 'INVALID_ALIGNMENT_SNAP'): AlignmentSnap {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InteractionError(code, 'Alignment snap must be an object.');
  }
  let hasThreshold = false;
  for (const key of Reflect.ownKeys(value)) {
    if (key === 'threshold') hasThreshold = true;
    else if (key !== 'enabled') {
      throw new InteractionError(code, 'Alignment snap contains an unknown field.');
    }
  }
  const enabled: unknown = Reflect.get(value, 'enabled');
  if (typeof enabled !== 'boolean') {
    throw new InteractionError(code, 'Alignment snap enabled must be a boolean.');
  }
  if (!enabled) {
    if (hasThreshold) {
      throw new InteractionError(code, 'Disabled alignment snap must not specify a threshold.');
    }
    return disabledAlignmentSnap;
  }
  const rawThreshold: unknown = Reflect.get(value, 'threshold');
  const threshold = rawThreshold === undefined ? DEFAULT_ALIGNMENT_SNAP_THRESHOLD : rawThreshold;
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold <= 0) {
    throw new InteractionError(code, 'Alignment snap threshold must be a finite positive number.');
  }
  return Object.freeze({ enabled: true, threshold });
}

/** @internal */
export function createAlignmentSnap(initial: AlignmentSnap, signal: AbortSignal, report: (error: unknown) => void) {
  let snapshot: AlignmentSnap = initial;
  const listeners = new Set<() => void>();
  const pending: AlignmentSnap[] = [];
  let publishing = false;

  const check = (): void => {
    if (signal.aborted) {
      throw new InteractionError('ALIGNMENT_SNAP_DISPOSED', 'Alignment snap Activation has ended.');
    }
  };

  signal.addEventListener('abort', () => {
    listeners.clear();
    pending.length = 0;
  });

  const service: AlignmentSnapService = Object.freeze({
    getSnapshot(): AlignmentSnap {
      check();
      return snapshot;
    },
    subscribe(listener: () => void): () => void {
      check();
      if (typeof listener !== 'function') {
        throw new TypeError('Alignment snap subscriber must be a function.');
      }
      const notify = () => listener();
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    set(next: AlignmentSnapConfig): void {
      check();
      const captured = captureAlignmentSnap(next, 'INVALID_ALIGNMENT_SNAP');
      if (sameAlignmentSnap(pending.at(-1) ?? snapshot, captured)) return;
      pending.push(captured);
      if (publishing) return;
      publishing = true;
      try {
        while (pending.length > 0) {
          snapshot = pending.shift()!;
          for (const listener of Array.from(listeners)) {
            if (!listeners.has(listener)) continue;
            try {
              listener();
            } catch (error) {
              report(error);
            }
          }
        }
      } finally {
        publishing = false;
      }
    },
  });

  return {
    service,
    current: (): AlignmentSnap => snapshot,
  };
}

interface AxisBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

interface AxisSnapMatch {
  readonly matched: boolean;
  readonly delta: number;
}

export interface AlignmentSnapResolution {
  readonly matchedX: boolean;
  readonly deltaX: number;
  readonly matchedY: boolean;
  readonly deltaY: number;
}

/** @internal */
export function computeDraggedUnionBounds(
  nodes: readonly Readonly<{ nodeId: NodeId; basePosition: Point }>[],
  positionsByNodeId: (nodeId: NodeId) => Point,
  sizesByNodeId: (nodeId: NodeId) => Readonly<{ width: number; height: number }> | undefined,
): AxisBounds | undefined {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const node of nodes) {
    const pos = positionsByNodeId(node.nodeId);
    const size = sizesByNodeId(node.nodeId);
    const width = size?.width ?? 0;
    const height = size?.height ?? 0;
    const right = pos.x + width;
    const bottom = pos.y + height;
    if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(right) || !Number.isFinite(bottom)) {
      return undefined;
    }
    if (pos.x < minX) minX = pos.x;
    if (right > maxX) maxX = right;
    if (pos.y < minY) minY = pos.y;
    if (bottom > maxY) maxY = bottom;
  }
  if (!Number.isFinite(minX) || !Number.isFinite(maxX) || !Number.isFinite(minY) || !Number.isFinite(maxY)) {
    return undefined;
  }
  return { minX, maxX, minY, maxY };
}

/** @internal */
export function collectReferenceNodeBounds(
  allNodes: readonly CanvasNode[],
  excludedNodeIds: ReadonlySet<NodeId>,
): readonly AxisBounds[] {
  const result: AxisBounds[] = [];
  for (const node of allNodes) {
    if (excludedNodeIds.has(node.id)) continue;
    const width = node.size?.width ?? 0;
    const height = node.size?.height ?? 0;
    const minX = node.position.x;
    const minY = node.position.y;
    const maxX = minX + width;
    const maxY = minY + height;
    if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
      continue;
    }
    result.push({ minX, maxX, minY, maxY });
  }
  return result;
}

/** @internal */
export function resolveAlignmentSnapDeltas(
  draggedBounds: AxisBounds,
  referenceBounds: readonly AxisBounds[],
  worldThreshold: number,
  lockX: boolean,
  lockY: boolean,
): AlignmentSnapResolution {
  if (!Number.isFinite(worldThreshold) || worldThreshold <= 0 || referenceBounds.length === 0) {
    return { matchedX: false, deltaX: 0, matchedY: false, deltaY: 0 };
  }
  const xMatch = lockX
    ? { matched: false, delta: 0 }
    : findBestAxisSnap(draggedBounds, referenceBounds, 'x', worldThreshold);
  const yMatch = lockY
    ? { matched: false, delta: 0 }
    : findBestAxisSnap(draggedBounds, referenceBounds, 'y', worldThreshold);
  return {
    matchedX: xMatch.matched,
    deltaX: xMatch.delta,
    matchedY: yMatch.matched,
    deltaY: yMatch.delta,
  };
}

/** @internal */
export function buildAlignmentGuides(
  finalDraggedBounds: AxisBounds,
  referenceBounds: readonly AxisBounds[],
  includeVertical: boolean,
  includeHorizontal: boolean,
): readonly AlignmentGuide[] | undefined {
  const guides: AlignmentGuide[] = [];
  if (includeVertical) {
    const dragAnchors = axisAnchors(finalDraggedBounds.minX, finalDraggedBounds.maxX);
    const merged = new Map<number, { start: number; end: number }>();
    for (const ref of referenceBounds) {
      const refAnchors = axisAnchors(ref.minX, ref.maxX);
      for (const dragVal of dragAnchors) {
        for (const refVal of refAnchors) {
          if (!coordinatesAlign(dragVal, refVal)) continue;
          const pos = normalizeZero(refVal);
          const spanStart = Math.min(finalDraggedBounds.minY, ref.minY);
          const spanEnd = Math.max(finalDraggedBounds.maxY, ref.maxY);
          if (!Number.isFinite(pos) || !Number.isFinite(spanStart) || !Number.isFinite(spanEnd)) continue;
          const existing = merged.get(pos);
          if (existing) {
            if (spanStart < existing.start) existing.start = spanStart;
            if (spanEnd > existing.end) existing.end = spanEnd;
          } else {
            merged.set(pos, { start: spanStart, end: spanEnd });
          }
        }
      }
    }
    for (const [position, span] of merged) {
      guides.push(Object.freeze({ orientation: 'vertical', position, start: span.start, end: span.end }));
    }
  }
  if (includeHorizontal) {
    const dragAnchors = axisAnchors(finalDraggedBounds.minY, finalDraggedBounds.maxY);
    const merged = new Map<number, { start: number; end: number }>();
    for (const ref of referenceBounds) {
      const refAnchors = axisAnchors(ref.minY, ref.maxY);
      for (const dragVal of dragAnchors) {
        for (const refVal of refAnchors) {
          if (!coordinatesAlign(dragVal, refVal)) continue;
          const pos = normalizeZero(refVal);
          const spanStart = Math.min(finalDraggedBounds.minX, ref.minX);
          const spanEnd = Math.max(finalDraggedBounds.maxX, ref.maxX);
          if (!Number.isFinite(pos) || !Number.isFinite(spanStart) || !Number.isFinite(spanEnd)) continue;
          const existing = merged.get(pos);
          if (existing) {
            if (spanStart < existing.start) existing.start = spanStart;
            if (spanEnd > existing.end) existing.end = spanEnd;
          } else {
            merged.set(pos, { start: spanStart, end: spanEnd });
          }
        }
      }
    }
    for (const [position, span] of merged) {
      guides.push(Object.freeze({ orientation: 'horizontal', position, start: span.start, end: span.end }));
    }
  }
  if (guides.length === 0) return undefined;
  guides.sort(compareGuides);
  return Object.freeze(guides);
}

function findBestAxisSnap(
  dragged: AxisBounds,
  references: readonly AxisBounds[],
  axis: 'x' | 'y',
  worldThreshold: number,
): AxisSnapMatch {
  const dragAnchors = axis === 'x' ? axisAnchors(dragged.minX, dragged.maxX) : axisAnchors(dragged.minY, dragged.maxY);
  let bestAbs = Number.POSITIVE_INFINITY;
  let bestDelta = 0;
  let matched = false;
  for (const ref of references) {
    const refAnchors = axis === 'x' ? axisAnchors(ref.minX, ref.maxX) : axisAnchors(ref.minY, ref.maxY);
    for (const dragVal of dragAnchors) {
      for (const refVal of refAnchors) {
        const delta = refVal - dragVal;
        if (!Number.isFinite(delta)) continue;
        const absDelta = Math.abs(delta);
        if (absDelta <= worldThreshold && absDelta < bestAbs) {
          bestAbs = absDelta;
          bestDelta = delta;
          matched = true;
        }
      }
    }
  }
  return matched ? { matched: true, delta: normalizeZero(bestDelta) } : { matched: false, delta: 0 };
}

function axisAnchors(min: number, max: number): readonly number[] {
  const center = min + (max - min) / 2;
  if (min === max) return [min];
  return [min, center, max];
}

function coordinatesAlign(left: number, right: number): boolean {
  const diff = Math.abs(left - right);
  const scale = Math.max(1, Math.abs(left), Math.abs(right));
  return diff <= 1e-6 * scale;
}

function compareGuides(left: AlignmentGuide, right: AlignmentGuide): number {
  if (left.orientation !== right.orientation) return left.orientation === 'vertical' ? -1 : 1;
  return left.position - right.position || left.start - right.start || left.end - right.end;
}

function sameAlignmentSnap(left: AlignmentSnap, right: AlignmentSnap): boolean {
  if (left.enabled !== right.enabled) return false;
  return !left.enabled || !right.enabled || left.threshold === right.threshold;
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}
