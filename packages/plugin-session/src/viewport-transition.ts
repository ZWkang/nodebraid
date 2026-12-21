import { clampViewport, type Viewport, type ViewportConstraints } from '@nodebraid/session-api';

import type { ViewportTransitionFrameScheduler, ViewportTransitionOptions } from './contracts';
import { isPlainRecord, normalizeZero, viewportsEqual } from './session-config';
import { SessionError } from './session-error';

export interface CapturedAbortSignal {
  readonly target: AbortSignal;
  readonly addEventListener: AbortSignal['addEventListener'];
  readonly removeEventListener: AbortSignal['removeEventListener'];
}

export interface ResolvedTransitionOptions {
  readonly durationMs: number;
  readonly easing: (progress: number) => number;
  readonly signal: CapturedAbortSignal | undefined;
  readonly scheduleFrame: ViewportTransitionFrameScheduler;
  readonly now: () => number;
}

export interface ActiveViewportTransition {
  readonly completion: Promise<boolean>;
  start(startViewport: Viewport): void;
  cancel(): void;
}

interface CreateViewportTransitionParams {
  readonly target: Viewport;
  readonly options: ResolvedTransitionOptions;
  readonly constraints: ViewportConstraints | undefined;
  readonly isDisposed: () => boolean;
  readonly getViewportMutationSeq: () => number;
  readonly publishViewport: (viewport: Viewport) => void;
  readonly onClear: (transition: ActiveViewportTransition) => void;
}

interface FrameGlobal {
  readonly requestAnimationFrame?: (callback: () => void) => number;
  readonly cancelAnimationFrame?: (handle: number) => void;
}

const defaultDurationMs = 250;
const defaultEasing = (progress: number): number => 1 - (1 - progress) ** 3;
const defaultNow = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
const defaultScheduleFrame: ViewportTransitionFrameScheduler = (callback) => {
  const frameGlobal = globalThis as FrameGlobal;
  if (
    typeof frameGlobal.requestAnimationFrame === 'function' &&
    typeof frameGlobal.cancelAnimationFrame === 'function'
  ) {
    const requestFrame = frameGlobal.requestAnimationFrame.bind(globalThis);
    const cancelFrame = frameGlobal.cancelAnimationFrame.bind(globalThis);
    const frameId = requestFrame(() => callback());
    return () => cancelFrame(frameId);
  }
  const timerId = setTimeout(callback, 16);
  return () => clearTimeout(timerId);
};
const optionFields: ReadonlySet<PropertyKey> = new Set(['durationMs', 'easing', 'signal', 'scheduleFrame', 'now']);

function captureAbortSignal(value: unknown): CapturedAbortSignal | undefined {
  if (value === undefined) return undefined;
  if (!isPlainRecord(value)) {
    throw new SessionError('INVALID_TRANSITION', 'Viewport transition signal must be an AbortSignal.');
  }
  const aborted: unknown = Reflect.get(value, 'aborted');
  if (typeof aborted !== 'boolean') {
    throw new SessionError('INVALID_TRANSITION', 'Viewport transition signal must be an AbortSignal.');
  }
  const addEventListener: unknown = Reflect.get(value, 'addEventListener');
  if (typeof addEventListener !== 'function') {
    throw new SessionError('INVALID_TRANSITION', 'Viewport transition signal must be an AbortSignal.');
  }
  const removeEventListener: unknown = Reflect.get(value, 'removeEventListener');
  if (typeof removeEventListener !== 'function') {
    throw new SessionError('INVALID_TRANSITION', 'Viewport transition signal must be an AbortSignal.');
  }
  return Object.freeze({
    target: value as unknown as AbortSignal,
    addEventListener: addEventListener as AbortSignal['addEventListener'],
    removeEventListener: removeEventListener as AbortSignal['removeEventListener'],
  });
}

export function captureTransitionOptions(options: ViewportTransitionOptions | undefined): ResolvedTransitionOptions {
  if (options === undefined) {
    return Object.freeze({
      durationMs: defaultDurationMs,
      easing: defaultEasing,
      signal: undefined,
      scheduleFrame: defaultScheduleFrame,
      now: defaultNow,
    });
  }
  const input: unknown = options;
  if (!isPlainRecord(input)) {
    throw new SessionError('INVALID_TRANSITION', 'Viewport transition options must be an object.');
  }
  for (const key of Reflect.ownKeys(input)) {
    if (!optionFields.has(key)) {
      const message =
        typeof key === 'string'
          ? `Unknown Viewport transition option: ${key}.`
          : 'Viewport transition options contain an unknown field.';
      throw new SessionError('INVALID_TRANSITION', message);
    }
  }
  const rawDurationMs: unknown = Reflect.get(input, 'durationMs');
  const rawEasing: unknown = Reflect.get(input, 'easing');
  const rawSignal: unknown = Reflect.get(input, 'signal');
  const rawScheduleFrame: unknown = Reflect.get(input, 'scheduleFrame');
  const rawNow: unknown = Reflect.get(input, 'now');

  if (
    rawDurationMs !== undefined &&
    (typeof rawDurationMs !== 'number' || !Number.isFinite(rawDurationMs) || rawDurationMs < 0)
  ) {
    throw new SessionError(
      'INVALID_TRANSITION',
      'Viewport transition durationMs must be a non-negative finite number.',
    );
  }
  if (rawEasing !== undefined && typeof rawEasing !== 'function') {
    throw new SessionError('INVALID_TRANSITION', 'Viewport transition easing must be a function.');
  }
  const capturedSignal = captureAbortSignal(rawSignal);
  if (rawScheduleFrame !== undefined && typeof rawScheduleFrame !== 'function') {
    throw new SessionError('INVALID_TRANSITION', 'Viewport transition scheduleFrame must be a function.');
  }
  if (rawNow !== undefined && typeof rawNow !== 'function') {
    throw new SessionError('INVALID_TRANSITION', 'Viewport transition now must be a function.');
  }

  return Object.freeze({
    durationMs: rawDurationMs === undefined ? defaultDurationMs : normalizeZero(rawDurationMs),
    easing: (rawEasing as ((progress: number) => number) | undefined) ?? defaultEasing,
    signal: capturedSignal,
    scheduleFrame: (rawScheduleFrame as ViewportTransitionFrameScheduler | undefined) ?? defaultScheduleFrame,
    now: (rawNow as (() => number) | undefined) ?? defaultNow,
  });
}

function readClock(now: () => number): number {
  const value = now();
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new SessionError('INVALID_TRANSITION', 'Viewport transition clock must return a finite number.');
  }
  return value;
}

export function createViewportTransition(params: CreateViewportTransitionParams): ActiveViewportTransition {
  const { target, options, constraints, isDisposed, getViewportMutationSeq, publishViewport, onClear } = params;
  let startViewport: Viewport = target;
  let startTime = 0;
  let active = true;
  let settled = false;
  let deferredCancelDepth = 0;
  let deferredCancel = false;
  let abortListenerAttached = false;
  let frameToken = 0;
  let cancelFrame: (() => void) | undefined;
  let resolveCompletion!: (completed: boolean) => void;
  let rejectCompletion!: (error: unknown) => void;
  const completion = new Promise<boolean>((resolve, reject) => {
    resolveCompletion = resolve;
    rejectCompletion = reject;
  });

  const settleResolve = (completed: boolean): void => {
    if (settled) return;
    settled = true;
    deferredCancel = false;
    resolveCompletion(completed);
  };

  const settleReject = (error: unknown): void => {
    if (settled) return;
    settled = true;
    deferredCancel = false;
    rejectCompletion(error);
  };

  const onAbort = (): void => {
    transition.cancel();
  };

  const cleanup = (): void => {
    if (!active) return;
    active = false;
    frameToken += 1;
    onClear(transition);
    const stopFrame = cancelFrame;
    cancelFrame = undefined;
    const detachAbort = abortListenerAttached;
    abortListenerAttached = false;
    try {
      if (detachAbort && options.signal) {
        Reflect.apply(options.signal.removeEventListener, options.signal.target, ['abort', onAbort]);
      }
    } finally {
      stopFrame?.();
    }
  };

  const fail = (error: unknown): void => {
    if (!active) return;
    try {
      cleanup();
    } catch (cleanupError) {
      settleReject(new AggregateError([error, cleanupError], 'Viewport transition failed and cleanup threw.'));
      return;
    }
    settleReject(error);
  };

  const cancelAndSettle = (): void => {
    if (!active) return;
    try {
      cleanup();
    } catch (cleanupError) {
      settleReject(cleanupError);
      return;
    }
    settleResolve(false);
  };

  const runFrame = (): void => {
    if (!active) return;
    if (isDisposed()) {
      cancelAndSettle();
      return;
    }
    let currentTime: number;
    try {
      currentTime = readClock(options.now);
    } catch (error) {
      fail(error);
      return;
    }
    if (!active) return;
    if (isDisposed()) {
      cancelAndSettle();
      return;
    }
    const rawProgress = Math.min(1, Math.max(0, (currentTime - startTime) / options.durationMs));
    if (rawProgress >= 1) {
      const seqBeforeCleanup = getViewportMutationSeq();
      try {
        cleanup();
      } catch (error) {
        settleReject(error);
        return;
      }
      if (isDisposed() || getViewportMutationSeq() !== seqBeforeCleanup) {
        settleResolve(false);
        return;
      }
      try {
        publishViewport(target);
      } finally {
        settleResolve(true);
      }
      return;
    }

    let eased: number;
    try {
      eased = options.easing(rawProgress);
    } catch (error) {
      fail(error);
      return;
    }
    if (!active) return;
    if (isDisposed()) {
      cancelAndSettle();
      return;
    }
    if (typeof eased !== 'number' || !Number.isFinite(eased)) {
      fail(new SessionError('INVALID_TRANSITION', 'Viewport transition easing must return a finite number.'));
      return;
    }

    const x = interpolateNumber(startViewport.x, target.x, eased);
    const y = interpolateNumber(startViewport.y, target.y, eased);
    const zoom = interpolateNumber(startViewport.zoom, target.zoom, eased);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom) || zoom <= 0) {
      fail(new SessionError('INVALID_TRANSITION', 'Viewport transition interpolation produced an invalid Viewport.'));
      return;
    }
    const normalized: Viewport = Object.freeze({ x: normalizeZero(x), y: normalizeZero(y), zoom });
    const nextViewport = constraints ? clampViewport(normalized, constraints) : normalized;
    publishViewport(nextViewport);
    if (!active) return;
    if (isDisposed()) {
      cancelAndSettle();
      return;
    }
    scheduleNextFrame();
  };

  const scheduleNextFrame = (): void => {
    const scheduledToken = ++frameToken;
    let fired = false;
    let cancel: (() => void) | void;
    deferredCancelDepth += 1;
    try {
      try {
        cancel = options.scheduleFrame(() => {
          if (fired || !active || scheduledToken !== frameToken) return;
          fired = true;
          cancelFrame = undefined;
          runFrame();
        });
      } catch (error) {
        if (active) {
          fail(error);
        } else if (deferredCancel && !settled) {
          settleReject(error);
        }
        return;
      }
      if (typeof cancel === 'function') {
        if (!fired && active && scheduledToken === frameToken && !isDisposed()) {
          cancelFrame = cancel;
        } else if (!fired) {
          try {
            cancel();
          } catch (cancelError) {
            if (active) {
              fail(cancelError);
            } else {
              settleReject(cancelError);
            }
            return;
          }
        }
      }
      if (active && isDisposed()) {
        cancelAndSettle();
      }
    } finally {
      deferredCancelDepth -= 1;
      if (deferredCancelDepth === 0 && deferredCancel && !settled) {
        settleResolve(false);
      }
    }
  };

  const transition: ActiveViewportTransition = {
    completion,
    start(initialStart: Viewport): void {
      if (!active) return;
      if (isDisposed()) {
        cancelAndSettle();
        return;
      }
      startViewport = initialStart;
      try {
        if (options.signal?.target.aborted) {
          cancelAndSettle();
          return;
        }
        if (!active) return;
        if (isDisposed()) {
          cancelAndSettle();
          return;
        }
        if (viewportsEqual(startViewport, target)) {
          try {
            cleanup();
          } catch (error) {
            settleReject(error);
            return;
          }
          settleResolve(true);
          return;
        }
        if (options.signal) {
          deferredCancelDepth += 1;
          try {
            try {
              Reflect.apply(options.signal.addEventListener, options.signal.target, ['abort', onAbort, { once: true }]);
            } catch (error) {
              if (active) {
                fail(error);
              } else if (deferredCancel && !settled) {
                settleReject(error);
              }
              return;
            }
            if (!active) {
              try {
                Reflect.apply(options.signal.removeEventListener, options.signal.target, ['abort', onAbort]);
              } catch (cleanupError) {
                settleReject(cleanupError);
              }
              return;
            }
            abortListenerAttached = true;
          } finally {
            deferredCancelDepth -= 1;
            if (deferredCancelDepth === 0 && deferredCancel && !settled) {
              settleResolve(false);
            }
          }
        }
        if (isDisposed()) {
          cancelAndSettle();
          return;
        }
        if (options.signal?.target.aborted) {
          cancelAndSettle();
          return;
        }
        if (!active) return;
        if (isDisposed()) {
          cancelAndSettle();
          return;
        }
        startTime = readClock(options.now);
      } catch (error) {
        fail(error);
        return;
      }
      if (!active) return;
      if (isDisposed()) {
        cancelAndSettle();
        return;
      }
      scheduleNextFrame();
    },
    cancel(): void {
      if (!active) return;
      try {
        cleanup();
      } finally {
        if (deferredCancelDepth > 0) {
          deferredCancel = true;
        } else {
          settleResolve(false);
        }
      }
    },
  };

  return transition;
}

function interpolateNumber(start: number, target: number, eased: number): number {
  const direct = start + (target - start) * eased;
  if (Number.isFinite(direct)) return direct;
  const quarterStart = start * 0.25;
  const quarterDelta = target * 0.25 - quarterStart;
  return (quarterStart + quarterDelta * eased) * 4;
}
