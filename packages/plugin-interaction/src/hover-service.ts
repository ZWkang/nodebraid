import type { HitResult, ScreenPoint } from '@nodebraid/renderer-api';
import { defineService } from '@nodebraid/runtime-cordis';

import { InteractionError } from './interaction-error';

export interface HoverSnapshot {
  readonly target: HitResult | null;
  readonly screenPoint: ScreenPoint | null;
}

export interface InteractionHoverService {
  getSnapshot(): HoverSnapshot;
  subscribe(listener: () => void): () => void;
}

export const interactionHoverService = defineService<InteractionHoverService>('interaction.hover');

const EMPTY_HOVER_SNAPSHOT: HoverSnapshot = Object.freeze({
  target: null,
  screenPoint: null,
});

/** @internal */
export function createHoverTracker(signal: AbortSignal, report: (error: unknown) => void) {
  let snapshot: HoverSnapshot = EMPTY_HOVER_SNAPSHOT;
  const listeners = new Set<() => void>();
  const pending: HoverSnapshot[] = [];
  let publishing = false;
  let disposed = false;

  const check = (): void => {
    if (disposed || signal.aborted) {
      throw new InteractionError('HOVER_DISPOSED', 'Interaction Hover Service Activation has ended.');
    }
  };

  const resetInternal = (): void => {
    snapshot = EMPTY_HOVER_SNAPSHOT;
    listeners.clear();
    pending.length = 0;
  };

  signal.addEventListener('abort', resetInternal);

  const service: InteractionHoverService = Object.freeze({
    getSnapshot(): HoverSnapshot {
      check();
      return snapshot;
    },
    subscribe(listener: () => void): () => void {
      check();
      if (typeof listener !== 'function') {
        throw new TypeError('Interaction Hover subscriber must be a function.');
      }
      const notify = () => listener();
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
  });

  const publish = (next: HoverSnapshot): void => {
    if (disposed || signal.aborted || hoverSnapshotsEqual(pending.at(-1) ?? snapshot, next)) return;
    pending.push(next);
    if (publishing) return;
    publishing = true;
    try {
      while (pending.length > 0 && !disposed && !signal.aborted) {
        snapshot = pending.shift()!;
        for (const listener of Array.from(listeners)) {
          if (!listeners.has(listener) || disposed || signal.aborted) continue;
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
  };

  return {
    service,
    getTarget(): HitResult | null {
      return disposed || signal.aborted ? null : snapshot.target;
    },
    update(target: HitResult | null, screenPoint: ScreenPoint): void {
      if (disposed || signal.aborted) return;
      if (target === null) {
        publish(EMPTY_HOVER_SNAPSHOT);
        return;
      }
      publish(
        Object.freeze({
          target: captureHitResult(target),
          screenPoint: Object.isFrozen(screenPoint)
            ? screenPoint
            : Object.freeze({ x: screenPoint.x, y: screenPoint.y }),
        }),
      );
    },
    clear(): void {
      if (disposed || signal.aborted) return;
      publish(EMPTY_HOVER_SNAPSHOT);
    },
    dispose(): void {
      disposed = true;
      resetInternal();
    },
  };
}

function captureHitResult(hit: HitResult): HitResult {
  const sourcePoint = hit.worldPoint;
  const worldPoint = Object.freeze({ x: sourcePoint.x, y: sourcePoint.y });
  switch (hit.type) {
    case 'canvas':
      return Object.freeze({ type: 'canvas', worldPoint });
    case 'node':
      return Object.freeze({ type: 'node', nodeId: hit.nodeId, worldPoint });
    case 'edge':
      return Object.freeze({ type: 'edge', edgeId: hit.edgeId, worldPoint });
    case 'edge-endpoint':
      return Object.freeze({
        type: 'edge-endpoint',
        edgeId: hit.edgeId,
        endpoint: hit.endpoint,
        worldPoint,
      });
    case 'edge-waypoint':
      return Object.freeze({
        type: 'edge-waypoint',
        edgeId: hit.edgeId,
        index: hit.index,
        worldPoint,
      });
    case 'resize-handle':
      return Object.freeze({
        type: 'resize-handle',
        nodeId: hit.nodeId,
        handle: hit.handle,
        worldPoint,
      });
    case 'port':
      return Object.freeze({
        type: 'port',
        nodeId: hit.nodeId,
        portId: hit.portId,
        role: hit.role,
        worldPoint,
      });
    case 'connection-anchor':
      return Object.freeze({
        type: 'connection-anchor',
        nodeId: hit.nodeId,
        role: hit.role,
        worldPoint,
      });
  }
}

function hoverSnapshotsEqual(left: HoverSnapshot, right: HoverSnapshot): boolean {
  if (left === right) return true;
  return screenPointsEqual(left.screenPoint, right.screenPoint) && hitResultsEqual(left.target, right.target);
}

function screenPointsEqual(left: ScreenPoint | null, right: ScreenPoint | null): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return left.x === right.x && left.y === right.y;
}

function hitResultsEqual(left: HitResult | null, right: HitResult | null): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  if (left.type !== right.type) return false;
  if (left.worldPoint.x !== right.worldPoint.x || left.worldPoint.y !== right.worldPoint.y) return false;
  switch (left.type) {
    case 'canvas':
      return true;
    case 'node':
      return left.nodeId === (right as Extract<HitResult, { type: 'node' }>).nodeId;
    case 'edge':
      return left.edgeId === (right as Extract<HitResult, { type: 'edge' }>).edgeId;
    case 'edge-endpoint': {
      const other = right as Extract<HitResult, { type: 'edge-endpoint' }>;
      return left.edgeId === other.edgeId && left.endpoint === other.endpoint;
    }
    case 'edge-waypoint': {
      const other = right as Extract<HitResult, { type: 'edge-waypoint' }>;
      return left.edgeId === other.edgeId && left.index === other.index;
    }
    case 'resize-handle': {
      const other = right as Extract<HitResult, { type: 'resize-handle' }>;
      return left.nodeId === other.nodeId && left.handle === other.handle;
    }
    case 'port': {
      const other = right as Extract<HitResult, { type: 'port' }>;
      return left.nodeId === other.nodeId && left.portId === other.portId && left.role === other.role;
    }
    case 'connection-anchor': {
      const other = right as Extract<HitResult, { type: 'connection-anchor' }>;
      return left.nodeId === other.nodeId && left.role === other.role;
    }
  }
}
