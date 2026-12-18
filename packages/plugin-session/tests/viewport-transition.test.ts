import { describe, expect, test } from 'bun:test';

import { kernelPlugin } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  SessionError,
  sessionPlugin,
  sessionService,
  type SessionConfig,
  type SessionService,
  type Viewport,
  type ViewportTransitionOptions,
} from '../src';

function createManualClock(initialMs = 0) {
  let currentMs = initialMs;
  const scheduled: Array<{ readonly id: number; readonly callback: () => void; cancelled: boolean }> = [];
  let nextId = 0;
  return {
    now: () => currentMs,
    advance(deltaMs: number) {
      currentMs += deltaMs;
    },
    scheduleFrame(callback: () => void) {
      const entry = { id: ++nextId, callback, cancelled: false };
      scheduled.push(entry);
      return () => {
        entry.cancelled = true;
      };
    },
    pendingCount() {
      return scheduled.filter((entry) => !entry.cancelled).length;
    },
    totalScheduled() {
      return scheduled.length;
    },
    runNext(forceEvenIfCancelled = false) {
      const entry = scheduled.shift();
      if (!entry) throw new Error('No scheduled frame to run.');
      if (!entry.cancelled || forceEvenIfCancelled) entry.callback();
      return entry;
    },
  };
}

describe('@nodebraid/plugin-session smooth viewport transitions', () => {
  test('interpolates frame-by-frame within constraints and commits exact clamped target', async () => {
    const { host, session } = await activateSession({
      zoomLimits: { minZoom: 0.5, maxZoom: 2 },
      translateExtent: { minX: -100, minY: -50, maxX: 100, maxY: 50 },
    });
    const clock = createManualClock(1000);
    const observed: Viewport[] = [];
    session.subscribe(() => {
      observed.push(session.getSnapshot().viewport);
    });

    try {
      // Overshoot easing tests that every intermediate frame is clamped to constraints.
      const transition = session.transitionViewport(
        { x: 200, y: -100, zoom: 4 },
        {
          durationMs: 200,
          easing: (t) => (t < 0.75 ? t * 2 : 1),
          now: clock.now,
          scheduleFrame: clock.scheduleFrame,
        },
      );

      expect(clock.pendingCount()).toBe(1);
      expect(observed).toEqual([]);

      // t = 0.25 -> eased = 0.5 -> halfway from {0, 0, 1} to clamped {100, -50, 2} = {50, -25, 1.5}
      clock.advance(50);
      clock.runNext();
      expect(session.getSnapshot().viewport).toEqual({ x: 50, y: -25, zoom: 1.5 });

      // t = 0.6 -> eased = 1.2 -> overshoots target, must clamp to {100, -50, 2}
      clock.advance(70);
      clock.runNext();
      expect(session.getSnapshot().viewport).toEqual({ x: 100, y: -50, zoom: 2 });

      // t = 1.0 -> completes and resolves true with exact target.
      clock.advance(80);
      clock.runNext();
      await expect(transition).resolves.toBe(true);
      expect(session.getSnapshot().viewport).toEqual({ x: 100, y: -50, zoom: 2 });
      expect(clock.pendingCount()).toBe(0);
      expect(observed).toEqual([
        { x: 50, y: -25, zoom: 1.5 },
        { x: 100, y: -50, zoom: 2 },
      ]);
    } finally {
      await host.dispose();
    }
  });

  test('completes immediately when durationMs === 0 or target already matches current viewport', async () => {
    const { host, session } = await activateSession({
      zoomLimits: { minZoom: 0.5, maxZoom: 2 },
    });
    const clock = createManualClock(0);
    try {
      const immediate = session.transitionViewport(
        { x: 40, y: -20, zoom: 5 },
        {
          durationMs: 0,
          now: () => {
            throw new Error('durationMs === 0 should not read now().');
          },
          scheduleFrame: () => {
            throw new Error('durationMs === 0 should not schedule frames.');
          },
        },
      );
      expect(session.getSnapshot().viewport).toEqual({ x: 40, y: -20, zoom: 2 });
      await expect(immediate).resolves.toBe(true);

      // Already at clamped target with positive duration: resolves true without scheduling frames.
      const noop = session.transitionViewport(
        { x: 40, y: -20, zoom: 9 },
        { durationMs: 300, now: clock.now, scheduleFrame: clock.scheduleFrame },
      );
      await expect(noop).resolves.toBe(true);
      expect(clock.totalScheduled()).toBe(0);
    } finally {
      await host.dispose();
    }
  });

  test('cancels in-flight transition on setViewport (including mid-frame subscriber reentrancy) with zero rebound', async () => {
    const { host, session } = await activateSession();
    const clock = createManualClock(0);
    try {
      const first = session.transitionViewport(
        { x: 100, y: 0, zoom: 2 },
        { durationMs: 200, easing: (t) => t, now: clock.now, scheduleFrame: clock.scheduleFrame },
      );
      clock.advance(100);
      clock.runNext();
      expect(session.getSnapshot().viewport).toEqual({ x: 50, y: 0, zoom: 1.5 });

      // Calling setViewport even with the exact current mid-flight viewport cancels the transition.
      session.setViewport({ x: 50, y: 0, zoom: 1.5 });
      await expect(first).resolves.toBe(false);
      expect(clock.pendingCount()).toBe(0);

      // Even if a stale frame callback fires manually later, viewport does not rebound.
      clock.advance(100);
      clock.runNext(true);
      expect(session.getSnapshot().viewport).toEqual({ x: 50, y: 0, zoom: 1.5 });

      // Subscriber cancelling via setViewport during a frame callback stops scheduling further frames.
      let interrupted = false;
      session.subscribe(() => {
        if (!interrupted && session.getSnapshot().viewport.x === 75) {
          interrupted = true;
          session.setViewport({ x: 10, y: 10, zoom: 1 });
        }
      });
      const second = session.transitionViewport(
        { x: 100, y: 0, zoom: 1.5 },
        { durationMs: 200, easing: (t) => t, now: clock.now, scheduleFrame: clock.scheduleFrame },
      );
      clock.advance(100);
      clock.runNext();
      await expect(second).resolves.toBe(false);
      expect(session.getSnapshot().viewport).toEqual({ x: 10, y: 10, zoom: 1 });
      expect(clock.pendingCount()).toBe(0);
    } finally {
      await host.dispose();
    }
  });

  test('cancels old transition when a newer transitionViewport starts and interpolates from mid-flight state', async () => {
    const { host, session } = await activateSession();
    const clock = createManualClock(0);
    try {
      const first = session.transitionViewport(
        { x: 100, y: 0, zoom: 2 },
        { durationMs: 200, easing: (t) => t, now: clock.now, scheduleFrame: clock.scheduleFrame },
      );
      clock.advance(100);
      clock.runNext();
      expect(session.getSnapshot().viewport).toEqual({ x: 50, y: 0, zoom: 1.5 });

      const second = session.transitionViewport(
        { x: 50, y: 100, zoom: 1.5 },
        { durationMs: 200, easing: (t) => t, now: clock.now, scheduleFrame: clock.scheduleFrame },
      );
      await expect(first).resolves.toBe(false);
      // Old frame entry was cancelled; only the new transition's frame is active.
      expect(clock.pendingCount()).toBe(1);

      // Flush cancelled stale frame first, then run the new transition's frames.
      clock.runNext(true);
      clock.advance(100);
      clock.runNext();
      expect(session.getSnapshot().viewport).toEqual({ x: 50, y: 50, zoom: 1.5 });

      clock.advance(100);
      clock.runNext();
      await expect(second).resolves.toBe(true);
      expect(session.getSnapshot().viewport).toEqual({ x: 50, y: 100, zoom: 1.5 });
    } finally {
      await host.dispose();
    }
  });

  test('cancels cleanly on AbortSignal (pre-aborted and mid-flight) and detaches abort listeners', async () => {
    const { host, session } = await activateSession();
    const clock = createManualClock(0);
    try {
      // Pre-aborted signal takes precedence even over durationMs === 0.
      const preAborted = new AbortController();
      preAborted.abort();
      await expect(
        session.transitionViewport({ x: 99, y: 99, zoom: 2 }, { durationMs: 0, signal: preAborted.signal }),
      ).resolves.toBe(false);
      expect(session.getSnapshot().viewport).toEqual({ x: 0, y: 0, zoom: 1 });

      // Track listener attachment/removal on a signal-compatible object.
      let added = 0;
      let removed = 0;
      let activeListener: (() => void) | undefined;
      const customSignal = {
        aborted: false,
        addEventListener(_type: string, listener: () => void) {
          added += 1;
          activeListener = listener;
        },
        removeEventListener(_type: string, listener: () => void) {
          if (activeListener === listener) {
            removed += 1;
            activeListener = undefined;
          }
        },
      };

      const transition = session.transitionViewport(
        { x: 100, y: 0, zoom: 2 },
        {
          durationMs: 200,
          easing: (t) => t,
          signal: customSignal as unknown as AbortSignal,
          now: clock.now,
          scheduleFrame: clock.scheduleFrame,
        },
      );
      expect(added).toBe(1);
      clock.advance(50);
      clock.runNext();
      expect(session.getSnapshot().viewport).toEqual({ x: 25, y: 0, zoom: 1.25 });

      customSignal.aborted = true;
      activeListener?.();
      await expect(transition).resolves.toBe(false);
      expect(removed).toBe(1);
      expect(clock.pendingCount()).toBe(0);

      // Firing stale frame after abort causes no rebound.
      clock.advance(200);
      clock.runNext(true);
      expect(session.getSnapshot().viewport).toEqual({ x: 25, y: 0, zoom: 1.25 });
    } finally {
      await host.dispose();
    }
  });

  test('cancels in-flight transition on Activation disposal with zero rebound and rejects subsequent calls', async () => {
    const { host, session } = await activateSession();
    const clock = createManualClock(0);
    const transition = session.transitionViewport(
      { x: 100, y: 0, zoom: 2 },
      { durationMs: 200, easing: (t) => t, now: clock.now, scheduleFrame: clock.scheduleFrame },
    );
    clock.advance(50);
    clock.runNext();

    await host.dispose();
    await expect(transition).resolves.toBe(false);
    expect(clock.pendingCount()).toBe(0);

    // Stale frame callback after disposal is a safe no-op.
    clock.advance(200);
    expect(() => clock.runNext(true)).not.toThrow();

    await expect(session.transitionViewport({ x: 0, y: 0, zoom: 1 })).rejects.toMatchObject({
      domain: 'plugin.session',
      code: 'SERVICE_DISPOSED',
    });
  });

  test('validates target and options atomically without disturbing active transitions', async () => {
    const { host, session } = await activateSession();
    const clock = createManualClock(0);
    try {
      const running = session.transitionViewport(
        { x: 100, y: 0, zoom: 2 },
        { durationMs: 200, easing: (t) => t, now: clock.now, scheduleFrame: clock.scheduleFrame },
      );

      await expect(session.transitionViewport({ x: Number.NaN, y: 0, zoom: 1 })).rejects.toMatchObject({
        domain: 'plugin.session',
        code: 'INVALID_VIEWPORT',
      });

      const invalidOptions: unknown[] = [
        null,
        [],
        'fast',
        { durationMs: -1 },
        { durationMs: Number.NaN },
        { durationMs: Number.POSITIVE_INFINITY },
        { durationMs: '100' },
        { easing: 123 },
        { signal: {} },
        { scheduleFrame: true },
        { now: 'clock' },
        { unexpected: true },
        Object.defineProperty({}, 'hidden', { value: true, enumerable: false }),
        { [Symbol('unknown')]: true },
        {
          get durationMs(): never {
            throw new Error('Unknown options field must be rejected before reading durationMs.');
          },
          unexpected: true,
        },
      ];
      for (const options of invalidOptions) {
        const error = await session
          .transitionViewport({ x: 10, y: 10, zoom: 1 }, options as ViewportTransitionOptions)
          .catch((reason: unknown) => reason);
        expect(error).toBeInstanceOf(SessionError);
        expect(error).toMatchObject({ domain: 'plugin.session', code: 'INVALID_TRANSITION' });
      }

      // Active transition was untouched by invalid calls and still finishes cleanly.
      clock.advance(200);
      clock.runNext();
      await expect(running).resolves.toBe(true);
      expect(session.getSnapshot().viewport).toEqual({ x: 100, y: 0, zoom: 2 });
    } finally {
      await host.dispose();
    }
  });

  test('rejects runtime clock/easing/scheduler failures cleanly and releases transition state', async () => {
    const { host, session } = await activateSession();
    const clock = createManualClock(0);
    try {
      await expect(
        session.transitionViewport(
          { x: 100, y: 0, zoom: 2 },
          { durationMs: 200, now: () => Number.NaN, scheduleFrame: clock.scheduleFrame },
        ),
      ).rejects.toMatchObject({ domain: 'plugin.session', code: 'INVALID_TRANSITION' });

      const badEasing = session.transitionViewport(
        { x: 100, y: 0, zoom: 2 },
        {
          durationMs: 200,
          easing: () => Number.POSITIVE_INFINITY,
          now: clock.now,
          scheduleFrame: clock.scheduleFrame,
        },
      );
      clock.advance(50);
      clock.runNext();
      await expect(badEasing).rejects.toMatchObject({ domain: 'plugin.session', code: 'INVALID_TRANSITION' });

      // Negative zoom produced by extreme negative overshoot easing is rejected instead of publishing invalid zoom.
      const negativeZoom = session.transitionViewport(
        { x: 0, y: 0, zoom: 2 },
        {
          durationMs: 200,
          easing: () => -2,
          now: clock.now,
          scheduleFrame: clock.scheduleFrame,
        },
      );
      clock.advance(50);
      clock.runNext();
      await expect(negativeZoom).rejects.toMatchObject({ domain: 'plugin.session', code: 'INVALID_TRANSITION' });
      expect(session.getSnapshot().viewport).toEqual({ x: 0, y: 0, zoom: 1 });
    } finally {
      await host.dispose();
    }
  });

  test('handles reentrant setViewport followed by transitionViewport inside a subscriber cleanly', async () => {
    const { host, session } = await activateSession();
    const clock = createManualClock(0);
    let transitionPromise: Promise<boolean> | undefined;
    try {
      let triggered = false;
      session.subscribe(() => {
        if (!triggered && session.getSnapshot().viewport.x === 10) {
          triggered = true;
          session.setViewport({ x: 20, y: 0, zoom: 1 });
          transitionPromise = session.transitionViewport(
            { x: 100, y: 0, zoom: 1 },
            { durationMs: 200, easing: (t) => t, now: clock.now, scheduleFrame: clock.scheduleFrame },
          );
        }
      });

      session.setViewport({ x: 10, y: 0, zoom: 1 });
      expect(session.getSnapshot().viewport).toEqual({ x: 20, y: 0, zoom: 1 });
      expect(transitionPromise).toBeDefined();

      // Halfway between 20 and 100 is 60 (proving startViewport came from queued x: 20, not stale x: 10).
      clock.advance(100);
      clock.runNext();
      expect(session.getSnapshot().viewport).toEqual({ x: 60, y: 0, zoom: 1 });

      clock.advance(100);
      clock.runNext();
      await expect(transitionPromise!).resolves.toBe(true);
      expect(session.getSnapshot().viewport).toEqual({ x: 100, y: 0, zoom: 1 });
    } finally {
      await host.dispose();
    }
  });

  test('stops without publishing when now() or easing() cancels the transition reentrantly', async () => {
    const { host, session } = await activateSession();
    const clock = createManualClock(0);
    try {
      const controller = new AbortController();
      let nowCalls = 0;
      const abortedInNow = session.transitionViewport(
        { x: 100, y: 0, zoom: 2 },
        {
          durationMs: 200,
          signal: controller.signal,
          now: () => {
            nowCalls += 1;
            if (nowCalls === 2) controller.abort();
            return clock.now();
          },
          scheduleFrame: clock.scheduleFrame,
        },
      );
      clock.advance(200);
      clock.runNext();
      await expect(abortedInNow).resolves.toBe(false);
      expect(session.getSnapshot().viewport).toEqual({ x: 0, y: 0, zoom: 1 });
      expect(clock.pendingCount()).toBe(0);

      const supersededInEasing = session.transitionViewport(
        { x: 100, y: 0, zoom: 2 },
        {
          durationMs: 200,
          easing: (t) => {
            session.setViewport({ x: 7, y: 8, zoom: 1.5 });
            return t;
          },
          now: clock.now,
          scheduleFrame: clock.scheduleFrame,
        },
      );
      clock.advance(100);
      clock.runNext();
      await expect(supersededInEasing).resolves.toBe(false);
      expect(session.getSnapshot().viewport).toEqual({ x: 7, y: 8, zoom: 1.5 });
      expect(clock.pendingCount()).toBe(0);
    } finally {
      await host.dispose();
    }
  });

  test('completes using default duration, easing, clock, and scheduler when options are omitted', async () => {
    const { host, session } = await activateSession({
      zoomLimits: { minZoom: 0.5, maxZoom: 2 },
    });
    try {
      await expect(session.transitionViewport({ x: 30, y: -15, zoom: 4 })).resolves.toBe(true);
      expect(session.getSnapshot().viewport).toEqual({ x: 30, y: -15, zoom: 2 });
    } finally {
      await host.dispose();
    }
  });

  test('defers reentrant transition start until queued updates drain even with synchronous scheduleFrame', async () => {
    const { host, session } = await activateSession();
    try {
      let nowMs = 0;
      const observedXs: number[] = [];
      let syncTransition: Promise<boolean> | undefined;
      let noopTransition: Promise<boolean> | undefined;
      let noopSchedulerCalls = 0;
      let stage = 0;

      session.subscribe(() => {
        const x = session.getSnapshot().viewport.x;
        observedXs.push(x);
        if (stage === 0 && x === 10) {
          stage = 1;
          session.setViewport({ x: 20, y: 0, zoom: 1 });
          // Synchronous scheduler runs frames immediately on start().
          syncTransition = session.transitionViewport(
            { x: 100, y: 0, zoom: 1 },
            {
              durationMs: 200,
              easing: (t) => t,
              now: () => nowMs,
              scheduleFrame: (cb) => {
                nowMs += 100;
                cb();
              },
            },
          );
        } else if (stage === 1 && x === 100) {
          stage = 2;
          session.setViewport({ x: 50, y: 0, zoom: 1 });
          noopTransition = session.transitionViewport(
            { x: 50, y: 0, zoom: 1 },
            {
              durationMs: 200,
              now: () => {
                noopSchedulerCalls += 1;
                return 0;
              },
              scheduleFrame: () => {
                noopSchedulerCalls += 1;
              },
            },
          );
        }
      });

      session.setViewport({ x: 10, y: 0, zoom: 1 });
      await expect(syncTransition!).resolves.toBe(true);
      // Midpoint between queued x: 20 and target x: 100 is 60, not stale (10 + 100) / 2 = 55.
      expect(observedXs).toEqual([10, 20, 60, 100, 50]);
      await expect(noopTransition!).resolves.toBe(true);
      expect(noopSchedulerCalls).toBe(0);
      expect(session.getSnapshot().viewport).toEqual({ x: 50, y: 0, zoom: 1 });
    } finally {
      await host.dispose();
    }
  });

  test('settles completion, publishes updates, and cleans up even when scheduler, signal, or cancel throws', async () => {
    const { host, session } = await activateSession();
    try {
      // Throwing addEventListener rejects cleanly without leaving a stuck active transition.
      const brokenSignal = {
        aborted: false,
        addEventListener() {
          throw new Error('addEventListener failed');
        },
        removeEventListener() {},
      };
      await expect(
        session.transitionViewport(
          { x: 50, y: 0, zoom: 1 },
          { durationMs: 100, signal: brokenSignal as unknown as AbortSignal },
        ),
      ).rejects.toThrow('addEventListener failed');

      // Throwing scheduleFrame rejects cleanly.
      await expect(
        session.transitionViewport(
          { x: 50, y: 0, zoom: 1 },
          {
            durationMs: 100,
            scheduleFrame: () => {
              throw new Error('scheduleFrame failed');
            },
          },
        ),
      ).rejects.toThrow('scheduleFrame failed');

      // Cancel returned after reentrant cancellation inside scheduleFrame is invoked immediately.
      let reentrantCancelInvoked = 0;
      const reentrantCancelled = session.transitionViewport(
        { x: 80, y: 0, zoom: 1 },
        {
          durationMs: 100,
          now: () => 0,
          scheduleFrame: () => {
            session.setViewport({ x: 12, y: 0, zoom: 1 });
            return () => {
              reentrantCancelInvoked += 1;
            };
          },
        },
      );
      await expect(reentrantCancelled).resolves.toBe(false);
      expect(reentrantCancelInvoked).toBe(1);
      expect(session.getSnapshot().viewport).toEqual({ x: 12, y: 0, zoom: 1 });

      // Throwing frame cancel callback on setViewport still settles old transition and publishes new viewport.
      const cancelFailure = new Error('cancel handle failed');
      const throwingCancel = session.transitionViewport(
        { x: 100, y: 0, zoom: 1 },
        {
          durationMs: 100,
          now: () => 0,
          scheduleFrame: () => () => {
            throw cancelFailure;
          },
        },
      );
      expect(() => session.setViewport({ x: 33, y: 0, zoom: 1 })).toThrow(cancelFailure);
      await expect(throwingCancel).resolves.toBe(false);
      expect(session.getSnapshot().viewport).toEqual({ x: 33, y: 0, zoom: 1 });

      // Throwing frame cancel callback during Activation disposal still settles transition and clears subscribers.
      let notificationsAfterDispose = 0;
      session.subscribe(() => {
        notificationsAfterDispose += 1;
      });
      const disposedTransition = session.transitionViewport(
        { x: 200, y: 0, zoom: 1 },
        {
          durationMs: 100,
          now: () => 0,
          scheduleFrame: () => () => {
            throw cancelFailure;
          },
        },
      );
      const disposeError = await host.dispose().catch((reason: unknown) => reason);
      const flattenErrors = (error: unknown): unknown[] =>
        error instanceof AggregateError ? error.errors.flatMap(flattenErrors) : [error];
      expect(disposeError).toBeInstanceOf(AggregateError);
      expect(flattenErrors(disposeError)).toContain(cancelFailure);
      await expect(disposedTransition).resolves.toBe(false);
      expect(notificationsAfterDispose).toBe(0);
    } finally {
      await host.dispose().catch(() => {});
    }
  });
});

async function activateSession(config?: SessionConfig) {
  let session!: SessionService;
  const host = createPluginHost();
  const consumer = definePlugin({
    requires: { session: sessionService },
    setup(context) {
      session = context.services.session;
    },
  });
  const installations = [
    host.install(kernelPlugin),
    config === undefined ? host.install(sessionPlugin) : host.install(sessionPlugin, config),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  return { host, session };
}
