import { describe, expect, test } from 'bun:test';

import type { DiagnosticFault } from '@nodebraid/diagnostics';
import { nodeId } from '@nodebraid/kernel';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { SessionError, sessionPlugin, sessionService, type SessionService } from '../src';

async function activateSession() {
  const faults: DiagnosticFault[] = [];
  let kernel!: KernelService;
  let session!: SessionService;
  const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
  const consumer = definePlugin({
    requires: { kernel: kernelService, session: sessionService },
    setup(context) {
      kernel = context.services.kernel;
      session = context.services.session;
    },
  });
  const installations = [host.install(kernelPlugin), host.install(sessionPlugin), host.install(consumer)];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  return { host, kernel, session, faults };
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

      // Finite overshoot (eased > 1) and anticipation (eased < 0) avoid spurious intermediate overflow.
      session.setViewport({ x: 1.75e308, y: 0, zoom: 1 });
      const overshootFrames: Array<() => void> = [];
      let overshootNow = 0;
      const overshoot = session.transitionViewport(
        { x: 0.88e308, y: 0, zoom: 1 },
        {
          durationMs: 100,
          easing: () => 2.1,
          now: () => overshootNow,
          scheduleFrame: (callback) => {
            overshootFrames.push(callback);
          },
        },
      );
      overshootNow = 50;
      overshootFrames.shift()!();
      expect(session.getSnapshot().viewport.x).toBeCloseTo(-7.7e306, -295);
      expect(Number.isFinite(session.getSnapshot().viewport.x)).toBeTrue();
      overshootNow = 100;
      overshootFrames.shift()!();
      await expect(overshoot).resolves.toBe(true);

      session.setViewport({ x: 1e308, y: 0, zoom: 1 });
      const anticipationFrames: Array<() => void> = [];
      let anticipationNow = 0;
      const anticipation = session.transitionViewport(
        { x: 1.7e308, y: 0, zoom: 1 },
        {
          durationMs: 100,
          easing: () => -3,
          now: () => anticipationNow,
          scheduleFrame: (callback) => {
            anticipationFrames.push(callback);
          },
        },
      );
      anticipationNow = 50;
      anticipationFrames.shift()!();
      expect(session.getSnapshot().viewport.x).toBeCloseTo(-1.1e308, -295);
      anticipationNow = 100;
      anticipationFrames.shift()!();
      await expect(anticipation).resolves.toBe(true);
    } finally {
      await host.dispose();
    }
  });

  test('isolates throwing scheduleNextFrame cancel() so queued Kernel reconciliations and transitions never drop or hang', async () => {
    // 1. Inside enqueueTransition: throwing cancel() rejects p1 without aborting Kernel reconciliation or hanging p2.
    {
      const { host, kernel, session } = await activateSession();
      try {
        const a = nodeId('a');
        kernel.transact((tx) => tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: null }));
        session.setSelection({ nodeIds: [a], edgeIds: [] });

        const cancelBoom = new Error('cancel boom');
        let fired = false;
        let p1: Promise<boolean> | undefined;
        let p2: Promise<boolean> | undefined;
        session.subscribe(() => {
          if (fired) return;
          fired = true;
          p1 = session.transitionViewport(
            { x: 100, y: 0, zoom: 1 },
            {
              durationMs: 100,
              now: () => 0,
              scheduleFrame: () => {
                p2 = session.transitionViewport({ x: 42, y: 0, zoom: 1 }, { durationMs: 0 });
                return () => {
                  throw cancelBoom;
                };
              },
            },
          );
          kernel.transact((tx) => tx.nodes.remove(a));
        });

        expect(() => session.setViewport({ x: 10, y: 0, zoom: 1 })).not.toThrow();
        await expect(p1!).rejects.toBe(cancelBoom);
        await expect(p2!).resolves.toBe(true);
        expect(session.getSnapshot()).toEqual({
          selection: { nodeIds: [], edgeIds: [] },
          viewport: { x: 42, y: 0, zoom: 1 },
        });
      } finally {
        await host.dispose();
      }
    }

    // 2. Frame 2+ in runFrame -> scheduleNextFrame: throwing cancel() rejects p1 without escaping the frame callback.
    {
      const { host, session } = await activateSession();
      try {
        const cancelBoom = new Error('frame-2 cancel boom');
        let frameCb: (() => void) | undefined;
        let nowMs = 0;
        let calls = 0;
        const p1 = session.transitionViewport(
          { x: 100, y: 0, zoom: 1 },
          {
            durationMs: 100,
            now: () => nowMs,
            scheduleFrame: (cb) => {
              calls += 1;
              if (calls === 1) {
                frameCb = cb;
                return undefined;
              }
              session.setViewport({ x: 77, y: 0, zoom: 1 });
              return () => {
                throw cancelBoom;
              };
            },
          },
        );
        nowMs = 50;
        expect(() => frameCb!()).not.toThrow();
        await expect(p1).rejects.toBe(cancelBoom);
        expect(session.getSnapshot().viewport).toEqual({ x: 77, y: 0, zoom: 1 });
      } finally {
        await host.dispose();
      }
    }

    // 3. Throwing signal.aborted in queued durationMs: 0 and durationMs > 0 transitions isolates into completion rejection.
    for (const durationMs of [0, 100]) {
      const { host, kernel, session } = await activateSession();
      try {
        const a = nodeId('a');
        kernel.transact((tx) => tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: null }));
        session.setSelection({ nodeIds: [a], edgeIds: [] });

        const abortReadBoom = new Error(`aborted getter boom (${durationMs})`);
        let reads = 0;
        const flakySignal = {
          get aborted() {
            reads += 1;
            if (reads >= 3) throw abortReadBoom;
            return false;
          },
          addEventListener() {},
          removeEventListener() {},
        } as unknown as AbortSignal;

        let fired = false;
        let queued: Promise<boolean> | undefined;
        session.subscribe(() => {
          if (fired) return;
          fired = true;
          queued = session.transitionViewport(
            { x: 88, y: 0, zoom: 1 },
            { durationMs, signal: flakySignal, now: () => 0, scheduleFrame: () => {} },
          );
          kernel.transact((tx) => tx.nodes.remove(a));
        });
        expect(() => session.setViewport({ x: 10, y: 0, zoom: 1 })).not.toThrow();
        await expect(queued!).rejects.toBe(abortReadBoom);
        expect(session.getSnapshot()).toEqual({
          selection: { nodeIds: [], edgeIds: [] },
          viewport: { x: 10, y: 0, zoom: 1 },
        });
      } finally {
        await host.dispose();
      }
    }

    // 4. Reentrant supersession inside signal.addEventListener detaches the abort listener without leaking.
    {
      const { host, session } = await activateSession();
      try {
        const listeners = new Set<unknown>();
        let removedCalls = 0;
        const reentrantSignal = {
          aborted: false,
          addEventListener(_type: string, listener: unknown) {
            listeners.add(listener);
            session.setViewport({ x: 55, y: 0, zoom: 1 });
          },
          removeEventListener(_type: string, listener: unknown) {
            removedCalls += 1;
            listeners.delete(listener);
          },
        } as unknown as AbortSignal;

        const p = session.transitionViewport(
          { x: 100, y: 0, zoom: 1 },
          { durationMs: 100, signal: reentrantSignal, now: () => 0, scheduleFrame: () => {} },
        );
        await expect(p).resolves.toBe(false);
        expect(removedCalls).toBe(1);
        expect(listeners.size).toBe(0);
        expect(session.getSnapshot().viewport).toEqual({ x: 55, y: 0, zoom: 1 });

        // If removeEventListener throws while detaching after reentrant supersession, completion rejects cleanly.
        const removeBoom = new Error('remove after reentrant add boom');
        const throwingDetachSignal = {
          aborted: false,
          addEventListener() {
            session.setViewport({ x: 66, y: 0, zoom: 1 });
          },
          removeEventListener() {
            throw removeBoom;
          },
        } as unknown as AbortSignal;

        const pReject = session.transitionViewport(
          { x: 100, y: 0, zoom: 1 },
          { durationMs: 100, signal: throwingDetachSignal, now: () => 0, scheduleFrame: () => {} },
        );
        await expect(pReject).rejects.toBe(removeBoom);
        expect(session.getSnapshot().viewport).toEqual({ x: 66, y: 0, zoom: 1 });
      } finally {
        await host.dispose();
      }
    }

    // 5. Reentrant setViewport/transitionViewport during cancelActiveTransition() or signal.aborted read never clobbers activeTransition.
    {
      const { host, session } = await activateSession();
      try {
        // 5a. Old transition cancelFrame starts T2 while outer transitionViewport T1 is cancelling T0.
        let t2Frames = 0;
        let t2Canceled = 0;
        let p2: Promise<boolean> | undefined;
        let t1Scheduled = 0;
        const p0 = session.transitionViewport(
          { x: 50, y: 0, zoom: 1 },
          {
            durationMs: 100,
            now: () => 0,
            scheduleFrame: () => () => {
              p2 = session.transitionViewport(
                { x: 200, y: 0, zoom: 1 },
                {
                  durationMs: 100,
                  now: () => 0,
                  scheduleFrame: () => {
                    t2Frames += 1;
                    return () => {
                      t2Canceled += 1;
                    };
                  },
                },
              );
            },
          },
        );
        const p1 = session.transitionViewport(
          { x: 100, y: 0, zoom: 1 },
          {
            durationMs: 100,
            now: () => 0,
            scheduleFrame: () => {
              t1Scheduled += 1;
            },
          },
        );
        await expect(p0).resolves.toBe(false);
        await expect(p1).resolves.toBe(false);
        expect(t1Scheduled).toBe(0);
        expect(t2Frames).toBe(1);
        // T2 remains the sole activeTransition and is cleanly cancelled by subsequent setViewport.
        session.setViewport({ x: 300, y: 0, zoom: 1 });
        await expect(p2!).resolves.toBe(false);
        expect(t2Canceled).toBe(1);
        expect(session.getSnapshot().viewport).toEqual({ x: 300, y: 0, zoom: 1 });

        // 5b. Old transition cancelFrame calls setViewport while outer setViewport is running (no snap-back).
        const p3 = session.transitionViewport(
          { x: 400, y: 0, zoom: 1 },
          {
            durationMs: 100,
            now: () => 0,
            scheduleFrame: () => () => {
              session.setViewport({ x: 450, y: 0, zoom: 1 });
            },
          },
        );
        session.setViewport({ x: 350, y: 0, zoom: 1 });
        await expect(p3).resolves.toBe(false);
        expect(session.getSnapshot().viewport).toEqual({ x: 450, y: 0, zoom: 1 });

        // 5c. Post-cancel signal.aborted read starts T2 and returns false -> outer T1 yields to T2.
        let t2FromAborted: Promise<boolean> | undefined;
        let t2FromAbortedCanceled = 0;
        let reads = 0;
        const reentrantAbortedSignal = {
          get aborted() {
            reads += 1;
            if (reads === 2) {
              t2FromAborted = session.transitionViewport(
                { x: 600, y: 0, zoom: 1 },
                {
                  durationMs: 100,
                  now: () => 0,
                  scheduleFrame: () => () => {
                    t2FromAbortedCanceled += 1;
                  },
                },
              );
            }
            return false;
          },
          addEventListener() {},
          removeEventListener() {},
        } as unknown as AbortSignal;
        let outerScheduled = 0;
        const pOuter = session.transitionViewport(
          { x: 500, y: 0, zoom: 1 },
          {
            durationMs: 100,
            signal: reentrantAbortedSignal,
            now: () => 0,
            scheduleFrame: () => {
              outerScheduled += 1;
            },
          },
        );
        await expect(pOuter).resolves.toBe(false);
        expect(outerScheduled).toBe(0);
        session.setViewport({ x: 650, y: 0, zoom: 1 });
        await expect(t2FromAborted!).resolves.toBe(false);
        expect(t2FromAbortedCanceled).toBe(1);
        expect(session.getSnapshot().viewport).toEqual({ x: 650, y: 0, zoom: 1 });
      } finally {
        await host.dispose();
      }
    }

    // 6. Post-addEventListener signal.aborted read triggering supersession or disposal skips options.now().
    {
      const { host, session } = await activateSession();
      try {
        let nowCalls = 0;
        let reads = 0;
        const supersedeOn4thRead = {
          get aborted() {
            reads += 1;
            if (reads === 4) session.setViewport({ x: 777, y: 0, zoom: 1 });
            return false;
          },
          addEventListener() {},
          removeEventListener() {},
        } as unknown as AbortSignal;
        const pSuperseded = session.transitionViewport(
          { x: 100, y: 0, zoom: 1 },
          {
            durationMs: 100,
            signal: supersedeOn4thRead,
            now: () => {
              nowCalls += 1;
              return 0;
            },
            scheduleFrame: () => {},
          },
        );
        await expect(pSuperseded).resolves.toBe(false);
        expect(nowCalls).toBe(0);
        expect(session.getSnapshot().viewport).toEqual({ x: 777, y: 0, zoom: 1 });
      } finally {
        await host.dispose();
      }
    }

    {
      let releaseGate!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });
      let session!: SessionService;
      const host = createPluginHost();
      const gatePlugin = definePlugin({
        requires: { session: sessionService },
        setup(ctx) {
          session = ctx.services.session;
          ctx.own(() => gate);
        },
      });
      await Promise.all(
        [host.install(kernelPlugin), host.install(sessionPlugin), host.install(gatePlugin)].map((i) => i.whenActive()),
      );
      let disposePromise: Promise<void> | undefined;
      try {
        let nowCalls = 0;
        let reads = 0;
        const disposeOn4thRead = {
          get aborted() {
            reads += 1;
            if (reads === 4) disposePromise = host.dispose();
            return false;
          },
          addEventListener() {},
          removeEventListener() {},
        } as unknown as AbortSignal;
        const pDisposed = session.transitionViewport(
          { x: 100, y: 0, zoom: 1 },
          {
            durationMs: 100,
            signal: disposeOn4thRead,
            now: () => {
              nowCalls += 1;
              throw new Error('now must not run after disposal');
            },
            scheduleFrame: () => {},
          },
        );
        await expect(pDisposed).resolves.toBe(false);
        expect(nowCalls).toBe(0);
      } finally {
        releaseGate();
        await disposePromise;
        await host.dispose();
      }
    }
  });

  test('cancels queued durationMs: 0 transitions aborted before drain and prevents final-frame cleanup snap-back', async () => {
    // 1. Reentrant durationMs: 0 aborted while queued resolves false without mutating viewport.
    {
      const { host, session } = await activateSession();
      try {
        const controller = new AbortController();
        let fired = false;
        let queued: Promise<boolean> | undefined;
        session.subscribe(() => {
          if (fired) return;
          fired = true;
          queued = session.transitionViewport({ x: 100, y: 0, zoom: 1 }, { durationMs: 0, signal: controller.signal });
          controller.abort();
        });
        session.setViewport({ x: 10, y: 0, zoom: 1 });
        await expect(queued!).resolves.toBe(false);
        expect(session.getSnapshot().viewport).toEqual({ x: 10, y: 0, zoom: 1 });
      } finally {
        await host.dispose();
      }
    }

    // 2. Final-frame cleanup calling setViewport or transitionViewport is never overwritten by publishViewport(target).
    {
      const { host, session } = await activateSession();
      try {
        let frameCb!: () => void;
        let nowMs = 0;
        const p1 = session.transitionViewport(
          { x: 100, y: 0, zoom: 1 },
          {
            durationMs: 100,
            signal: {
              aborted: false,
              addEventListener() {},
              removeEventListener() {
                session.setViewport({ x: 999, y: 0, zoom: 1 });
              },
            } as unknown as AbortSignal,
            now: () => nowMs,
            scheduleFrame: (cb) => {
              frameCb = cb;
            },
          },
        );
        nowMs = 100;
        frameCb();
        await expect(p1).resolves.toBe(false);
        expect(session.getSnapshot().viewport).toEqual({ x: 999, y: 0, zoom: 1 });

        // Starting a new transition inside removeEventListener also supersedes without snap-back.
        let frameCb2!: () => void;
        let replacementFrameCb: (() => void) | undefined;
        let replacementPromise: Promise<boolean> | undefined;
        nowMs = 0;
        const p2 = session.transitionViewport(
          { x: 200, y: 0, zoom: 1 },
          {
            durationMs: 100,
            signal: {
              aborted: false,
              addEventListener() {},
              removeEventListener() {
                replacementPromise = session.transitionViewport(
                  { x: 500, y: 0, zoom: 1 },
                  {
                    durationMs: 100,
                    now: () => 0,
                    scheduleFrame: (cb) => {
                      replacementFrameCb = cb;
                    },
                  },
                );
              },
            } as unknown as AbortSignal,
            now: () => nowMs,
            scheduleFrame: (cb) => {
              frameCb2 = cb;
            },
          },
        );
        nowMs = 100;
        frameCb2();
        await expect(p2).resolves.toBe(false);
        expect(session.getSnapshot().viewport).toEqual({ x: 999, y: 0, zoom: 1 });
        expect(replacementFrameCb).toBeDefined();
        expect(replacementPromise).toBeDefined();
      } finally {
        await host.dispose();
      }
    }

    // 3. Selection-only mutation inside final-frame removeEventListener does not cancel the completing transition.
    {
      const { host, kernel, session } = await activateSession();
      try {
        const a = nodeId('a');
        kernel.transact((tx) => tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: null }));
        let frameCb!: () => void;
        let nowMs = 0;
        const p = session.transitionViewport(
          { x: 100, y: 0, zoom: 1 },
          {
            durationMs: 100,
            signal: {
              aborted: false,
              addEventListener() {},
              removeEventListener() {
                session.setSelection({ nodeIds: [a], edgeIds: [] });
              },
            } as unknown as AbortSignal,
            now: () => nowMs,
            scheduleFrame: (cb) => {
              frameCb = cb;
            },
          },
        );
        nowMs = 100;
        frameCb();
        await expect(p).resolves.toBe(true);
        expect(session.getSnapshot()).toEqual({
          selection: { nodeIds: [a], edgeIds: [] },
          viewport: { x: 100, y: 0, zoom: 1 },
        });
      } finally {
        await host.dispose();
      }
    }
  });

  test('rejects Array inputs across Viewport/Selection/signal boundaries and captures signal listeners once', async () => {
    const { host, kernel, session } = await activateSession();
    try {
      const a = nodeId('a');
      kernel.transact((tx) => tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, data: null }));

      const arrayViewport = Object.assign([], { x: 11, y: 22, zoom: 3 });
      for (const badViewport of [[], arrayViewport]) {
        expect(() => session.setViewport(badViewport as never)).toThrow(
          expect.objectContaining({
            domain: 'plugin.session',
            code: 'INVALID_VIEWPORT',
            details: { issues: [{ field: 'viewport', code: 'EXPECTED_OBJECT', receivedType: 'array' }] },
          }),
        );
        await expect(session.transitionViewport(badViewport as never)).rejects.toMatchObject({
          domain: 'plugin.session',
          code: 'INVALID_VIEWPORT',
          details: { issues: [{ field: 'viewport', code: 'EXPECTED_OBJECT', receivedType: 'array' }] },
        });
      }

      const arraySelection = Object.assign([], { nodeIds: [a], edgeIds: [] });
      for (const badSelection of [[], arraySelection]) {
        for (const mutate of [
          () => session.setSelection(badSelection as never),
          () => session.addToSelection(badSelection as never),
          () => session.removeFromSelection(badSelection as never),
          () => session.toggleSelection(badSelection as never),
        ]) {
          expect(mutate).toThrow(
            expect.objectContaining({
              domain: 'plugin.session',
              code: 'INVALID_SELECTION',
              details: { issues: [{ field: 'selection', code: 'EXPECTED_OBJECT', receivedType: 'array' }] },
            }),
          );
        }
      }

      const arraySignal = Object.assign([], {
        aborted: false,
        addEventListener() {},
        removeEventListener() {},
      });
      await expect(
        session.transitionViewport({ x: 50, y: 0, zoom: 1 }, { durationMs: 100, signal: arraySignal as never }),
      ).rejects.toMatchObject({
        domain: 'plugin.session',
        code: 'INVALID_TRANSITION',
      });

      // Single-read capture of signal.addEventListener and signal.removeEventListener.
      let addReads = 0;
      let removeReads = 0;
      let attached = 0;
      let detached = 0;
      let frameCb!: () => void;
      let nowMs = 0;
      const singleReadSignal = {
        aborted: false,
        get addEventListener() {
          addReads += 1;
          return addReads === 1
            ? () => {
                attached += 1;
              }
            : undefined;
        },
        get removeEventListener() {
          removeReads += 1;
          return removeReads === 1
            ? () => {
                detached += 1;
              }
            : undefined;
        },
      } as unknown as AbortSignal;

      const completion = session.transitionViewport(
        { x: 50, y: 0, zoom: 1 },
        {
          durationMs: 100,
          signal: singleReadSignal,
          now: () => nowMs,
          scheduleFrame: (cb) => {
            frameCb = cb;
          },
        },
      );
      nowMs = 100;
      frameCb();
      await expect(completion).resolves.toBe(true);
      expect({ addReads, removeReads, attached, detached }).toEqual({
        addReads: 1,
        removeReads: 1,
        attached: 1,
        detached: 1,
      });
    } finally {
      await host.dispose();
    }
  });
});
