import { clampViewport, type Viewport, type ViewportConstraints } from '@nodebraid/session-api';

import type { ViewportTransitionFrameScheduler, ViewportTransitionOptions } from './contracts';
import { normalizeZero, viewportsEqual } from './session-config';
import { SessionError } from './session-error';

export interface ResolvedTransitionOptions {
  readonly durationMs: number;
  readonly easing: (progress: number) => number;
  readonly signal: AbortSignal | undefined;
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

function isAbortSignalLike(value: unknown): value is AbortSignal {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as AbortSignal).aborted === 'boolean' &&
    typeof (value as AbortSignal).addEventListener === 'function' &&
    typeof (value as AbortSignal).removeEventListener === 'function'
  );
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
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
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
  if (rawSignal !== undefined && !isAbortSignalLike(rawSignal)) {
    throw new SessionError('INVALID_TRANSITION', 'Viewport transition signal must be an AbortSignal.');
  }
  if (rawScheduleFrame !== undefined && typeof rawScheduleFrame !== 'function') {
    throw new SessionError('INVALID_TRANSITION', 'Viewport transition scheduleFrame must be a function.');
  }
  if (rawNow !== undefined && typeof rawNow !== 'function') {
    throw new SessionError('INVALID_TRANSITION', 'Viewport transition now must be a function.');
  }

  return Object.freeze({
    durationMs: rawDurationMs === undefined ? defaultDurationMs : normalizeZero(rawDurationMs),
    easing: (rawEasing as ((progress: number) => number) | undefined) ?? defaultEasing,
    signal: rawSignal,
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
  const { target, options, constraints, isDisposed, publishViewport, onClear } = params;
  let startViewport: Viewport = target;
  let startTime = 0;
  let active = true;
  let abortListenerAttached = false;
  let frameToken = 0;
  let cancelFrame: (() => void) | undefined;
  let resolveCompletion!: (completed: boolean) => void;
  let rejectCompletion!: (error: unknown) => void;
  const completion = new Promise<boolean>((resolve, reject) => {
    resolveCompletion = resolve;
    rejectCompletion = reject;
  });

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
      if (detachAbort) options.signal?.removeEventListener('abort', onAbort);
    } finally {
      stopFrame?.();
    }
  };

  const fail = (error: unknown): void => {
    if (!active) return;
    try {
      cleanup();
    } catch (cleanupError) {
      rejectCompletion(new AggregateError([error, cleanupError], 'Viewport transition failed and cleanup threw.'));
      return;
    }
    rejectCompletion(error);
  };

  const cancelForDispose = (): void => {
    if (!active) return;
    try {
      cleanup();
    } catch (cleanupError) {
      rejectCompletion(cleanupError);
      return;
    }
    resolveCompletion(false);
  };

  const runFrame = (): void => {
    if (!active) return;
    if (isDisposed()) {
      cancelForDispose();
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
      cancelForDispose();
      return;
    }
    const rawProgress = Math.min(1, Math.max(0, (currentTime - startTime) / options.durationMs));
    if (rawProgress >= 1) {
      try {
        cleanup();
      } catch (error) {
        rejectCompletion(error);
        return;
      }
      if (isDisposed()) {
        resolveCompletion(false);
        return;
      }
      try {
        publishViewport(target);
      } finally {
        resolveCompletion(true);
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
      cancelForDispose();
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
      cancelForDispose();
      return;
    }
    scheduleNextFrame();
  };

  const scheduleNextFrame = (): void => {
    const scheduledToken = ++frameToken;
    let fired = false;
    let cancel: (() => void) | void;
    try {
      cancel = options.scheduleFrame(() => {
        if (fired || !active || scheduledToken !== frameToken) return;
        fired = true;
        cancelFrame = undefined;
        runFrame();
      });
    } catch (error) {
      fail(error);
      return;
    }
    if (typeof cancel === 'function') {
      if (!fired && active && scheduledToken === frameToken) {
        cancelFrame = cancel;
      } else if (!fired) {
        cancel();
      }
    }
  };

  const transition: ActiveViewportTransition = {
    completion,
    start(initialStart: Viewport): void {
      if (!active) return;
      if (isDisposed()) {
        cancelForDispose();
        return;
      }
      startViewport = initialStart;
      if (options.signal?.aborted) {
        transition.cancel();
        return;
      }
      if (viewportsEqual(startViewport, target)) {
        try {
          cleanup();
        } catch (error) {
          rejectCompletion(error);
          return;
        }
        resolveCompletion(true);
        return;
      }
      try {
        if (options.signal) {
          options.signal.addEventListener('abort', onAbort, { once: true });
          abortListenerAttached = true;
        }
        if (options.signal?.aborted) {
          transition.cancel();
          return;
        }
        startTime = readClock(options.now);
      } catch (error) {
        fail(error);
        return;
      }
      if (!active) return;
      if (isDisposed()) {
        cancelForDispose();
        return;
      }
      scheduleNextFrame();
    },
    cancel(): void {
      if (!active) return;
      try {
        cleanup();
      } finally {
        resolveCompletion(false);
      }
    },
  };

  return transition;
}

function interpolateNumber(start: number, target: number, eased: number): number {
  const direct = start + (target - start) * eased;
  if (Number.isFinite(direct)) return direct;
  return start * (1 - eased) + target * eased;
}
