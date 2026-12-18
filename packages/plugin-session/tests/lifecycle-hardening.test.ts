import { describe, expect, test } from 'bun:test';

import type { DiagnosticFault } from '@nodebraid/diagnostics';
import { kernelPlugin } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { SessionError, sessionPlugin, sessionService, type SessionService } from '../src';

async function activateSession() {
  const faults: DiagnosticFault[] = [];
  let session!: SessionService;
  const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
  const consumer = definePlugin({
    requires: { session: sessionService },
    setup(context) {
      session = context.services.session;
    },
  });
  const installations = [host.install(kernelPlugin), host.install(sessionPlugin), host.install(consumer)];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  return { host, session, faults };
}

describe('@nodebraid/plugin-session lifecycle hardening', () => {
  test('skips downstream subscribers unsubscribed or disposed during enqueueTransition', async () => {
    const { host, session, faults } = await activateSession();
    try {
      let unsubscribedCalls = 0;
      let stopSecond!: () => void;
      const stopFirst = session.subscribe(() => {
        stopSecond();
      });
      stopSecond = session.subscribe(() => {
        unsubscribedCalls += 1;
      });

      session.setViewport({ x: 10, y: 0, zoom: 1 });
      expect(unsubscribedCalls).toBe(0);
      stopFirst();

      let disposedDownstreamCalls = 0;
      let disposePromise: Promise<void> | undefined;
      session.subscribe(() => {
        disposePromise = host.dispose();
      });
      session.subscribe(() => {
        disposedDownstreamCalls += 1;
        session.getSnapshot();
      });

      session.setViewport({ x: 20, y: 0, zoom: 1 });
      await disposePromise;
      expect(disposedDownstreamCalls).toBe(0);
      expect(faults).toEqual([]);
    } finally {
      await host.dispose();
    }
  });

  test('guards setViewport and transitionViewport when cancelActiveTransition disposes the activation', async () => {
    // 1. transitionViewport with durationMs: 0 rejects with SERVICE_DISPOSED instead of publishing.
    {
      const { host, session } = await activateSession();
      let disposePromise: Promise<void> | undefined;
      try {
        const first = session.transitionViewport(
          { x: 100, y: 0, zoom: 1 },
          {
            durationMs: 100,
            now: () => 0,
            scheduleFrame: () => () => {
              disposePromise = host.dispose();
            },
          },
        );
        await expect(session.transitionViewport({ x: 200, y: 0, zoom: 1 }, { durationMs: 0 })).rejects.toMatchObject({
          domain: 'plugin.session',
          code: 'SERVICE_DISPOSED',
        });
        await expect(first).resolves.toBe(false);
        await disposePromise;
      } finally {
        await host.dispose();
      }
    }

    // 2. transitionViewport with durationMs > 0 rejects with SERVICE_DISPOSED and never hangs.
    {
      const { host, session } = await activateSession();
      let disposePromise: Promise<void> | undefined;
      try {
        const first = session.transitionViewport(
          { x: 100, y: 0, zoom: 1 },
          {
            durationMs: 100,
            now: () => 0,
            scheduleFrame: () => () => {
              disposePromise = host.dispose();
            },
          },
        );
        await expect(
          session.transitionViewport(
            { x: 200, y: 0, zoom: 1 },
            {
              durationMs: 100,
              now: () => 0,
              scheduleFrame: () => () => {},
            },
          ),
        ).rejects.toMatchObject({ domain: 'plugin.session', code: 'SERVICE_DISPOSED' });
        await expect(first).resolves.toBe(false);
        await disposePromise;
      } finally {
        await host.dispose();
      }
    }

    // 3. setViewport rejects with SERVICE_DISPOSED when cancelActiveTransition disposes the session.
    {
      const { host, session } = await activateSession();
      let disposePromise: Promise<void> | undefined;
      let notifications = 0;
      try {
        session.subscribe(() => {
          notifications += 1;
        });
        const first = session.transitionViewport(
          { x: 100, y: 0, zoom: 1 },
          {
            durationMs: 100,
            now: () => 0,
            scheduleFrame: () => () => {
              disposePromise = host.dispose();
            },
          },
        );
        expect(() => session.setViewport({ x: 200, y: 0, zoom: 1 })).toThrow(
          new SessionError('SERVICE_DISPOSED', 'Session Service Activation has been disposed.'),
        );
        await expect(first).resolves.toBe(false);
        await disposePromise;
        expect(notifications).toBe(0);
      } finally {
        await host.dispose();
      }
    }

    // 4. Reentrant durationMs: 0 transition inside a subscriber delivers in BFS order and resolves true.
    {
      const { host, session } = await activateSession();
      const sub1Xs: number[] = [];
      const sub2Xs: number[] = [];
      let queuedTransition: Promise<boolean> | undefined;
      let triggered = false;
      try {
        session.subscribe(() => {
          sub1Xs.push(session.getSnapshot().viewport.x);
          if (!triggered) {
            triggered = true;
            queuedTransition = session.transitionViewport({ x: 200, y: 0, zoom: 1 }, { durationMs: 0 });
          }
        });
        session.subscribe(() => {
          sub2Xs.push(session.getSnapshot().viewport.x);
        });
        session.setViewport({ x: 10, y: 0, zoom: 1 });
        expect(queuedTransition).toBeDefined();
        await expect(queuedTransition!).resolves.toBe(true);
        expect(sub1Xs).toEqual([10, 200]);
        expect(sub2Xs).toEqual([10, 200]);
        expect(session.getSnapshot().viewport).toEqual({ x: 200, y: 0, zoom: 1 });
      } finally {
        await host.dispose();
      }
    }

    // 5. Reentrant durationMs: 0 transition inside subscriber 1 resolves false when subscriber 2 disposes the activation.
    {
      const { host, session } = await activateSession();
      let disposePromise: Promise<void> | undefined;
      let queuedTransition: Promise<boolean> | undefined;
      let triggered = false;
      try {
        session.subscribe(() => {
          if (!triggered) {
            triggered = true;
            queuedTransition = session.transitionViewport({ x: 200, y: 0, zoom: 1 }, { durationMs: 0 });
          }
        });
        session.subscribe(() => {
          disposePromise = host.dispose();
        });
        session.setViewport({ x: 10, y: 0, zoom: 1 });
        expect(queuedTransition).toBeDefined();
        await expect(queuedTransition!).resolves.toBe(false);
        await disposePromise;
      } finally {
        await host.dispose();
      }
    }

    // 6. Disposal during post-validation signal.aborted read rejects with SERVICE_DISPOSED for durationMs: 0
    // (both non-reentrant and reentrant) and durationMs > 0 without publishing or hanging.
    for (const mode of ['immediate', 'reentrant-immediate', 'animated'] as const) {
      const { host, session } = await activateSession();
      let disposePromise: Promise<void> | undefined;
      let abortedReads = 0;
      let notifications = 0;
      let scheduleCalls = 0;
      const disposingSignal = {
        get aborted() {
          abortedReads += 1;
          if (abortedReads === 2 && !disposePromise) disposePromise = host.dispose();
          return false;
        },
        addEventListener() {},
        removeEventListener() {},
      } as unknown as AbortSignal;
      try {
        let completion: Promise<boolean> | undefined;
        if (mode === 'reentrant-immediate') {
          let triggered = false;
          session.subscribe(() => {
            if (!triggered) {
              triggered = true;
              completion = session.transitionViewport(
                { x: 200, y: 0, zoom: 1 },
                { durationMs: 0, signal: disposingSignal },
              );
            }
          });
          session.setViewport({ x: 10, y: 0, zoom: 1 });
        } else {
          session.subscribe(() => {
            notifications += 1;
          });
          completion = session.transitionViewport(
            { x: 200, y: 0, zoom: 1 },
            mode === 'immediate'
              ? { durationMs: 0, signal: disposingSignal }
              : {
                  durationMs: 100,
                  signal: disposingSignal,
                  now: () => 0,
                  scheduleFrame: () => {
                    scheduleCalls += 1;
                  },
                },
          );
        }
        expect(completion).toBeDefined();
        await expect(completion!).rejects.toMatchObject({ domain: 'plugin.session', code: 'SERVICE_DISPOSED' });
        await disposePromise;
        expect(notifications).toBe(0);
        expect(scheduleCalls).toBe(0);
      } finally {
        await host.dispose();
      }
    }
  });

  test('settles completion cleanly via cancelForDispose when disposal occurs before start or mid-frame', async () => {
    // Helper that holds a dependent plugin's async cleanup open so sessionPlugin's context.own cannot run until released.
    async function activateSessionWithDisposeGate() {
      let session!: SessionService;
      let releaseDispose!: () => void;
      const disposeGate = new Promise<void>((resolve) => {
        releaseDispose = resolve;
      });
      const host = createPluginHost();
      const consumer = definePlugin({
        requires: { session: sessionService },
        setup(context) {
          session = context.services.session;
          context.own(() => disposeGate);
        },
      });
      const installations = [host.install(kernelPlugin), host.install(sessionPlugin), host.install(consumer)];
      await Promise.all(installations.map((installation) => installation.whenActive()));
      return { host, session, releaseDispose };
    }

    const raceSettled = async <T>(promise: Promise<T>): Promise<T> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          promise,
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error('Expected viewport transition completion to settle before context.own')),
              50,
            );
          }),
        ]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    };

    // 1a. Reentrant durationMs > 0 queued in subscriber 1 and disposed by subscriber 2 before start() runs
    // settles immediately via start() -> cancelForDispose() even while sessionPlugin's context.own is gated.
    {
      const { host, session, releaseDispose } = await activateSessionWithDisposeGate();
      let disposePromise: Promise<void> | undefined;
      let completion: Promise<boolean> | undefined;
      let scheduleCalls = 0;
      let triggered = false;
      try {
        session.subscribe(() => {
          if (!triggered) {
            triggered = true;
            completion = session.transitionViewport(
              { x: 100, y: 0, zoom: 1 },
              {
                durationMs: 100,
                now: () => 0,
                scheduleFrame: () => {
                  scheduleCalls += 1;
                },
              },
            );
          }
        });
        session.subscribe(() => {
          disposePromise = host.dispose();
        });
        session.setViewport({ x: 10, y: 0, zoom: 1 });
        expect(completion).toBeDefined();
        await expect(raceSettled(completion!)).resolves.toBe(false);
        expect(scheduleCalls).toBe(0);
      } finally {
        releaseDispose();
        await disposePromise;
        await host.dispose();
      }
    }

    // 1b. Disposal inside now() during start() settles immediately via cancelForDispose before context.own runs.
    {
      const { host, session, releaseDispose } = await activateSessionWithDisposeGate();
      let disposePromise: Promise<void> | undefined;
      let scheduleCalls = 0;
      try {
        const completion = session.transitionViewport(
          { x: 100, y: 0, zoom: 1 },
          {
            durationMs: 100,
            now: () => {
              disposePromise = host.dispose();
              return 0;
            },
            scheduleFrame: () => {
              scheduleCalls += 1;
            },
          },
        );
        await expect(raceSettled(completion)).resolves.toBe(false);
        expect(scheduleCalls).toBe(0);
      } finally {
        releaseDispose();
        await disposePromise;
        await host.dispose();
      }
    }

    // 2. Disposal inside now() during runFrame settles completion via cancelForDispose without scheduling another frame,
    // and isolates removeEventListener failure into completion rejection.
    {
      const { host, session, releaseDispose } = await activateSessionWithDisposeGate();
      let disposePromise: Promise<void> | undefined;
      let frameCallback!: () => void;
      let scheduleCalls = 0;
      let nowCalls = 0;
      const detachError = new Error('detach failed during mid-frame disposal');
      const fakeSignal = {
        aborted: false,
        addEventListener() {},
        removeEventListener() {
          throw detachError;
        },
      } as unknown as AbortSignal;
      try {
        const completion = session.transitionViewport(
          { x: 100, y: 0, zoom: 1 },
          {
            durationMs: 100,
            signal: fakeSignal,
            now: () => {
              nowCalls += 1;
              if (nowCalls === 2) {
                disposePromise = host.dispose();
                return 50;
              }
              return 0;
            },
            scheduleFrame: (callback) => {
              scheduleCalls += 1;
              frameCallback = callback;
            },
          },
        );
        expect(scheduleCalls).toBe(1);
        expect(() => frameCallback()).not.toThrow();
        await expect(raceSettled(completion)).rejects.toBe(detachError);
        expect(scheduleCalls).toBe(1);
      } finally {
        releaseDispose();
        await disposePromise;
        await host.dispose();
      }
    }

    // 3. Disposal inside easing() during runFrame settles completion immediately via cancelForDispose
    // without publishing or rescheduling even before sessionPlugin's context.own runs.
    {
      const { host, session, releaseDispose } = await activateSessionWithDisposeGate();
      let disposePromise: Promise<void> | undefined;
      let frameCallback!: () => void;
      let scheduleCalls = 0;
      let nowMs = 0;
      try {
        const completion = session.transitionViewport(
          { x: 100, y: 0, zoom: 1 },
          {
            durationMs: 100,
            now: () => nowMs,
            easing: (progress) => {
              disposePromise = host.dispose();
              return progress;
            },
            scheduleFrame: (callback) => {
              scheduleCalls += 1;
              frameCallback = callback;
            },
          },
        );
        nowMs = 50;
        expect(() => frameCallback()).not.toThrow();
        await expect(raceSettled(completion)).resolves.toBe(false);
        expect(scheduleCalls).toBe(1);
      } finally {
        releaseDispose();
        await disposePromise;
        await host.dispose();
      }
    }
  });

  test('settles transition completion cleanly when final-frame cleanup throws or disposes', async () => {
    // 1. Throwing removeEventListener at rawProgress >= 1 rejects completion without leaking out of frame callback.
    {
      const { host, session } = await activateSession();
      try {
        let frameCallback!: () => void;
        let nowMs = 0;
        const detachError = new Error('signal removeEventListener failed');
        const fakeSignal = {
          aborted: false,
          addEventListener() {},
          removeEventListener() {
            throw detachError;
          },
        } as unknown as AbortSignal;

        const completion = session.transitionViewport(
          { x: 100, y: 0, zoom: 1 },
          {
            durationMs: 100,
            signal: fakeSignal,
            now: () => nowMs,
            scheduleFrame: (callback) => {
              frameCallback = callback;
            },
          },
        );

        nowMs = 100;
        expect(() => frameCallback()).not.toThrow();
        await expect(completion).rejects.toBe(detachError);
        expect(session.getSnapshot().viewport).toEqual({ x: 0, y: 0, zoom: 1 });
      } finally {
        await host.dispose();
      }
    }

    // 2. Final-frame cleanup that disposes the activation resolves false without publishing target.
    {
      const { host, session } = await activateSession();
      let disposePromise: Promise<void> | undefined;
      let notifications = 0;
      try {
        session.subscribe(() => {
          notifications += 1;
        });
        let frameCallback!: () => void;
        let nowMs = 0;
        const fakeSignal = {
          aborted: false,
          addEventListener() {},
          removeEventListener() {
            disposePromise = host.dispose();
          },
        } as unknown as AbortSignal;

        const completion = session.transitionViewport(
          { x: 100, y: 0, zoom: 1 },
          {
            durationMs: 100,
            signal: fakeSignal,
            now: () => nowMs,
            scheduleFrame: (callback) => {
              frameCallback = callback;
            },
          },
        );

        nowMs = 100;
        expect(() => frameCallback()).not.toThrow();
        await expect(completion).resolves.toBe(false);
        await disposePromise;
        expect(notifications).toBe(0);
      } finally {
        await host.dispose();
      }
    }
  });

  test('interpolates large finite opposite-sign viewport coordinates without intermediate overflow', async () => {
    const { host, session } = await activateSession();
    try {
      session.setViewport({ x: -1e308, y: 1e308, zoom: 1 });
      const frames: Array<() => void> = [];
      let nowMs = 0;
      const completion = session.transitionViewport(
        { x: 1e308, y: -1e308, zoom: 3 },
        {
          durationMs: 100,
          easing: (progress) => progress,
          now: () => nowMs,
          scheduleFrame: (callback) => {
            frames.push(callback);
          },
        },
      );

      nowMs = 50;
      frames.shift()!();
      expect(session.getSnapshot().viewport).toEqual({ x: 0, y: 0, zoom: 2 });

      nowMs = 100;
      frames.shift()!();
      await expect(completion).resolves.toBe(true);
      expect(session.getSnapshot().viewport).toEqual({ x: 1e308, y: -1e308, zoom: 3 });

      // Genuine out-of-range coordinate overshoot (keeping zoom positive and y finite) still rejects with INVALID_TRANSITION.
      const overflow = session.transitionViewport(
        { x: -1e308, y: 0, zoom: 3 },
        {
          durationMs: 100,
          easing: () => 2,
          now: () => nowMs,
          scheduleFrame: (callback) => {
            frames.push(callback);
          },
        },
      );
      nowMs = 150;
      frames.shift()!();
      await expect(overflow).rejects.toMatchObject({ domain: 'plugin.session', code: 'INVALID_TRANSITION' });
    } finally {
      await host.dispose();
    }
  });
});
