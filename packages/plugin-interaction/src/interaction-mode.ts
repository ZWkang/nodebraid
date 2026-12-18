import { defineService } from '@nodebraid/runtime-cordis';

import { InteractionError } from './interaction-error';

export type InteractionMode = 'edit' | 'read-only';

export interface InteractionModeService {
  getSnapshot(): InteractionMode;
  subscribe(listener: () => void): () => void;
  set(next: InteractionMode): void;
}

export const interactionModeService = defineService<InteractionModeService>('interaction.mode');

/** @internal */
export const defaultInteractionMode: InteractionMode = 'edit';

/** @internal */
export function captureInteractionMode(
  value: unknown,
  code: 'INVALID_CONFIG' | 'INVALID_INTERACTION_MODE',
): InteractionMode {
  if (value === 'edit' || value === 'read-only') {
    return value;
  }
  throw new InteractionError(code, "Interaction mode must be 'edit' or 'read-only'.");
}

/** @internal */
export function createInteractionMode(
  initial: InteractionMode,
  signal: AbortSignal,
  report: (error: unknown) => void,
  onEnterReadOnly: () => void,
) {
  let snapshot: InteractionMode = initial;
  const listeners = new Set<() => void>();
  const pending: InteractionMode[] = [];
  let publishing = false;
  let disposed = false;

  const check = (): void => {
    if (disposed || signal.aborted) {
      throw new InteractionError('INTERACTION_MODE_DISPOSED', 'Interaction Mode Service Activation has ended.');
    }
  };

  const resetInternal = (): void => {
    listeners.clear();
    pending.length = 0;
  };

  signal.addEventListener('abort', resetInternal);

  const service: InteractionModeService = Object.freeze({
    getSnapshot(): InteractionMode {
      check();
      return snapshot;
    },
    subscribe(listener: () => void): () => void {
      check();
      if (typeof listener !== 'function') {
        throw new TypeError('Interaction Mode subscriber must be a function.');
      }
      const notify = () => listener();
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    set(next: InteractionMode): void {
      check();
      const captured = captureInteractionMode(next, 'INVALID_INTERACTION_MODE');
      if ((pending.at(-1) ?? snapshot) === captured) return;
      pending.push(captured);
      if (publishing) return;
      publishing = true;
      const transitionErrors: unknown[] = [];
      try {
        while (pending.length > 0 && !disposed && !signal.aborted) {
          const nextMode = pending.shift()!;
          if (snapshot === nextMode) continue;
          snapshot = nextMode;
          if (nextMode === 'read-only') {
            try {
              onEnterReadOnly();
            } catch (error) {
              transitionErrors.push(error);
            }
          }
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
      if (transitionErrors.length === 1) throw transitionErrors[0];
      if (transitionErrors.length > 1) {
        throw new AggregateError(transitionErrors, 'Interaction mode transition cleanup failed.');
      }
    },
  });

  return {
    service,
    current: (): InteractionMode => snapshot,
    dispose(): void {
      disposed = true;
      resetInternal();
    },
  };
}
