import { defineService } from '@nodebraid/runtime-cordis';

import { InteractionError } from './interaction-error';

export type GridSnap = { readonly enabled: false } | { readonly enabled: true; readonly step: number };

export interface GridSnapService {
  getSnapshot(): GridSnap;
  subscribe(listener: () => void): () => void;
  set(next: GridSnap): void;
}

export const gridSnapService = defineService<GridSnapService>('interaction.grid-snap');

/** @internal */
export const disabledGridSnap: GridSnap = Object.freeze({ enabled: false });

/** @internal */
export function captureGridSnap(value: unknown, code: 'INVALID_CONFIG' | 'INVALID_GRID_SNAP'): GridSnap {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InteractionError(code, 'Grid snap must be an object.');
  }
  let hasStep = false;
  for (const key of Reflect.ownKeys(value)) {
    if (key === 'step') hasStep = true;
    else if (key !== 'enabled') {
      throw new InteractionError(code, 'Grid snap contains an unknown field.');
    }
  }
  const enabled: unknown = Reflect.get(value, 'enabled');
  if (typeof enabled !== 'boolean') {
    throw new InteractionError(code, 'Grid snap enabled must be a boolean.');
  }
  if (!enabled) {
    if (hasStep) {
      throw new InteractionError(code, 'Disabled grid snap must not specify a step.');
    }
    return disabledGridSnap;
  }
  const step: unknown = Reflect.get(value, 'step');
  if (typeof step !== 'number' || !Number.isFinite(step) || step <= 0) {
    throw new InteractionError(code, 'Grid snap step must be a finite positive number.');
  }
  return Object.freeze({ enabled: true, step });
}

/** @internal */
export function snapCoordinate(value: number, step: number): number {
  if (!Number.isFinite(value)) return value;
  const quotient = value / step;
  if (!Number.isFinite(quotient) || Math.abs(quotient) >= 2 ** 53) {
    return value === 0 ? 0 : value;
  }
  const snapped = Math.round(quotient) * step;
  if (Number.isFinite(snapped)) {
    return snapped === 0 ? 0 : snapped;
  }
  const truncated = Math.trunc(quotient);
  const fallback = truncated * step;
  if (Number.isFinite(fallback)) {
    return fallback === 0 ? 0 : fallback;
  }
  const adjusted = (truncated - Math.sign(truncated)) * step;
  return adjusted === 0 ? 0 : adjusted;
}

/** @internal */
export function createGridSnap(initial: GridSnap, signal: AbortSignal, report: (error: unknown) => void) {
  let snapshot: GridSnap = initial;
  const listeners = new Set<() => void>();
  const pending: GridSnap[] = [];
  let publishing = false;

  const check = (): void => {
    if (signal.aborted) {
      throw new InteractionError('GRID_SNAP_DISPOSED', 'Grid snap Activation has ended.');
    }
  };

  signal.addEventListener('abort', () => {
    listeners.clear();
    pending.length = 0;
  });

  const service: GridSnapService = Object.freeze({
    getSnapshot(): GridSnap {
      check();
      return snapshot;
    },
    subscribe(listener: () => void): () => void {
      check();
      if (typeof listener !== 'function') {
        throw new TypeError('Grid snap subscriber must be a function.');
      }
      const notify = () => listener();
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    set(next: GridSnap): void {
      check();
      const captured = captureGridSnap(next, 'INVALID_GRID_SNAP');
      if (sameGridSnap(pending.at(-1) ?? snapshot, captured)) return;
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
    current: (): GridSnap => snapshot,
  };
}

function sameGridSnap(left: GridSnap, right: GridSnap): boolean {
  if (left.enabled !== right.enabled) return false;
  return !left.enabled || !right.enabled || left.step === right.step;
}
