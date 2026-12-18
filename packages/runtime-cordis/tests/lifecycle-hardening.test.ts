import { expect, test } from 'bun:test';

import {
  DiagnosticsError,
  DiagnosticValueError,
  type DiagnosticEvent,
  type PluginDiagnostics,
} from '@nodebraid/diagnostics';

import {
  createPluginHost,
  definePlugin,
  defineService,
  PluginHostError,
  runtimeDiagnosticEvents,
  type PluginInstallation,
} from '../src';

async function raceWithTimeout<T>(promise: Promise<T>, timeoutMs = 150): Promise<T | 'deadlocked'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<'deadlocked'>((resolve) => {
        timer = setTimeout(() => resolve('deadlocked'), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

test('immediate dispose() after host.install() skips setup() and resolves without deadlocking', async () => {
  let setupCalls = 0;
  let signalAbortedInSetup: boolean | undefined;
  const host = createPluginHost();
  try {
    const plugin = definePlugin({
      name: 'immediate-dispose',
      async setup(context) {
        setupCalls += 1;
        signalAbortedInSetup = context.signal.aborted;
        await new Promise<void>((resolve) => {
          if (context.signal.aborted) {
            resolve();
            return;
          }
          context.signal.addEventListener('abort', () => resolve(), { once: true });
        });
      },
    });

    const installation = host.install(plugin);
    const outcome = await raceWithTimeout(installation.dispose().then(() => 'disposed' as const));

    expect(outcome).toBe('disposed');
    expect(setupCalls).toBe(0);
    expect(signalAbortedInSetup).toBeUndefined();
    expect(installation.getSnapshot()).toEqual({ status: 'disposed' });
  } finally {
    await host.dispose();
  }
});

test('disposing installation or provider inside activation.started sink never deadlocks or passes undefined services', async () => {
  // 1a. Sink calls installation.dispose() on activation.started -> setup() skipped, dispose() does not deadlock.
  let setupCalls = 0;
  let selfInst!: PluginInstallation;
  let selfDisposal: Promise<void> | undefined;
  const hostA = createPluginHost({
    diagnostics: {
      sink(event) {
        if (
          event.name === runtimeDiagnosticEvents.activationStarted &&
          event.scope.pluginName === 'sink-self-dispose'
        ) {
          selfDisposal = selfInst.dispose();
        }
      },
    },
  });
  try {
    selfInst = hostA.install(
      definePlugin({
        name: 'sink-self-dispose',
        async setup(context) {
          setupCalls += 1;
          await new Promise<void>((resolve) => {
            if (context.signal.aborted) resolve();
            else context.signal.addEventListener('abort', () => resolve(), { once: true });
          });
        },
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(selfDisposal).toBeDefined();
    expect(await raceWithTimeout(selfDisposal!.then(() => 'disposed' as const))).toBe('disposed');
    expect(setupCalls).toBe(0);
    expect(selfInst.getSnapshot()).toEqual({ status: 'disposed' });
  } finally {
    await hostA.dispose();
  }

  // 1b. Sink calls provider.dispose() on consumer activation.started -> consumer skips setup, stays pending, recovers on replacement.
  const depToken = defineService<{ readonly id: string }>('sink.act-started.dep');
  const seenIds: Array<string | undefined> = [];
  let providerInst!: PluginInstallation;
  let providerDisposal: Promise<void> | undefined;
  const hostB = createPluginHost({
    diagnostics: {
      sink(event) {
        if (
          event.name === runtimeDiagnosticEvents.activationStarted &&
          event.scope.pluginName === 'sink-dep-consumer' &&
          !providerDisposal
        ) {
          providerDisposal = providerInst.dispose();
        }
      },
    },
  });
  try {
    const makeProvider = (id: string) =>
      definePlugin({
        name: `sink-dep-provider-${id}`,
        provides: { dep: depToken },
        setup() {
          return { dep: { id } };
        },
      });
    providerInst = hostB.install(makeProvider('p1'));
    await providerInst.whenActive();

    const consumer = hostB.install(
      definePlugin({
        name: 'sink-dep-consumer',
        requires: { dep: depToken },
        setup(context) {
          seenIds.push(context.services.dep?.id);
        },
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(providerDisposal).toBeDefined();
    await providerDisposal;
    await Promise.resolve();

    expect(seenIds).toEqual([]);
    expect(consumer.getSnapshot()).toEqual({ status: 'pending', missing: [depToken] });

    const replacement = hostB.install(makeProvider('p2'));
    await Promise.all([replacement.whenActive(), consumer.whenActive()]);
    expect(seenIds).toEqual(['p2']);
    expect(consumer.getSnapshot()).toEqual({ status: 'active' });
  } finally {
    await hostB.dispose();
  }
});

test('disposing provider during initial status.changed updates pending.missing and recovers cleanly', async () => {
  const depToken = defineService<string>('sink.init-status.dep');
  let providerInst!: PluginInstallation;
  let providerDisposal: Promise<void> | undefined;
  const host = createPluginHost({
    diagnostics: {
      sink(event) {
        if (
          event.name === runtimeDiagnosticEvents.installationStatusChanged &&
          event.scope.pluginName === 'init-status-consumer' &&
          event.attributes.from === 'none' &&
          !providerDisposal
        ) {
          providerDisposal = providerInst.dispose();
        }
      },
    },
  });
  try {
    const makeProvider = (value: string) =>
      definePlugin({
        name: `init-status-provider-${value}`,
        provides: { dep: depToken },
        setup() {
          return { dep: value };
        },
      });
    providerInst = host.install(makeProvider('p1'));
    await providerInst.whenActive();

    const seen: string[] = [];
    const consumer = host.install(
      definePlugin({
        name: 'init-status-consumer',
        requires: { dep: depToken },
        setup(context) {
          seen.push(context.services.dep);
        },
      }),
    );
    expect(providerDisposal).toBeDefined();
    await providerDisposal;
    await Promise.resolve();

    expect(seen).toEqual([]);
    expect(consumer.getSnapshot()).toEqual({ status: 'pending', missing: [depToken] });

    const replacement = host.install(makeProvider('p2'));
    await Promise.all([replacement.whenActive(), consumer.whenActive()]);
    expect(seen).toEqual(['p2']);
  } finally {
    await host.dispose();
  }
});

test('re-entrant provider.dispose() during multi-service publishProvidedServices stops publishing and prevents downstream setup', async () => {
  const tokA = defineService<string>('pub-race.a');
  const tokB = defineService<string>('pub-race.b');
  const tokC = defineService<string>('pub-race.c');
  let aSetupCalls = 0;
  let bSetupCalls = 0;
  let cSetupCalls = 0;
  let providerInst!: PluginInstallation;
  let providerDisposal: Promise<void> | undefined;

  const host = createPluginHost();
  try {
    const cA = host.install(
      definePlugin({
        name: 'pub-race-cA',
        requires: { a: tokA },
        setup() {
          aSetupCalls += 1;
        },
      }),
    );
    const cB = host.install(
      definePlugin({
        name: 'pub-race-cB',
        requires: { b: tokB },
        setup() {
          bSetupCalls += 1;
        },
      }),
    );
    const cC = host.install(
      definePlugin({
        name: 'pub-race-cC',
        requires: { c: tokC },
        setup() {
          cSetupCalls += 1;
        },
      }),
    );

    let markTriggered!: () => void;
    const triggered = new Promise<void>((resolve) => {
      markTriggered = resolve;
    });

    cB.subscribe(() => {
      const snap = cB.getSnapshot();
      if (snap.status === 'pending' && snap.missing.length === 0 && !providerDisposal) {
        providerDisposal = providerInst.dispose();
        markTriggered();
      }
    });

    providerInst = host.install(
      definePlugin({
        name: 'pub-race-provider',
        provides: { a: tokA, b: tokB, c: tokC },
        setup() {
          return { a: 'A', b: 'B', c: 'C' };
        },
      }),
    );

    await triggered;
    expect(providerDisposal).toBeDefined();
    await providerDisposal;
    await Promise.resolve();
    await Promise.resolve();

    expect(aSetupCalls).toBe(0);
    expect(bSetupCalls).toBe(0);
    expect(cSetupCalls).toBe(0);
    expect(cA.getSnapshot()).toEqual({ status: 'pending', missing: [tokA] });
    expect(cB.getSnapshot()).toEqual({ status: 'pending', missing: [tokB] });
    expect(cC.getSnapshot()).toEqual({ status: 'pending', missing: [tokC] });
    expect(providerInst.getSnapshot()).toEqual({ status: 'disposed' });
  } finally {
    await host.dispose();
  }
});

test('immediate provider.dispose() after installing consumer skips setup, stays pending, and activates on replacement', async () => {
  const serviceA = defineService<{ readonly id: string }>('race.serviceA');
  const serviceB = defineService<{ readonly from: string }>('race.serviceB');
  const seenInputs: Array<string | undefined> = [];
  let downstreamCalls = 0;

  const makeProvider = (id: string) =>
    definePlugin({
      name: `provider-${id}`,
      provides: { a: serviceA },
      setup() {
        return { a: { id } };
      },
    });

  const consumer = definePlugin({
    name: 'consumer',
    requires: { a: serviceA },
    provides: { b: serviceB },
    setup(context) {
      seenInputs.push(context.services.a?.id);
      return { b: { from: context.services.a.id } };
    },
  });

  const downstream = definePlugin({
    name: 'downstream',
    requires: { b: serviceB },
    setup() {
      downstreamCalls += 1;
    },
  });

  const host = createPluginHost();
  try {
    const p1 = host.install(makeProvider('p1'));
    await p1.whenActive();

    const consumerInstallation = host.install(consumer);
    const downstreamInstallation = host.install(downstream);
    await p1.dispose();
    await Promise.resolve();
    await Promise.resolve();

    expect(seenInputs).toEqual([]);
    expect(downstreamCalls).toBe(0);
    expect(consumerInstallation.getSnapshot()).toEqual({ status: 'pending', missing: [serviceA] });
    expect(downstreamInstallation.getSnapshot()).toEqual({ status: 'pending', missing: [serviceB] });

    const p2 = host.install(makeProvider('p2'));
    await Promise.all([p2.whenActive(), consumerInstallation.whenActive(), downstreamInstallation.whenActive()]);

    expect(seenInputs).toEqual(['p2']);
    expect(downstreamCalls).toBe(1);
    expect(consumerInstallation.getSnapshot()).toEqual({ status: 'active' });
  } finally {
    await host.dispose();
  }
});

test('PendingInstallationSnapshot.missing updates while pending and deduplicates repeated tokens', async () => {
  const tokenA = defineService<string>('missing.a');
  const tokenB = defineService<string>('missing.b');
  const makeProvider = (name: string, token: typeof tokenA, value: string) =>
    definePlugin({
      name,
      provides: { svc: token },
      setup() {
        return { svc: value };
      },
    });

  const host = createPluginHost();
  try {
    // Duplicate token across two required bindings must not duplicate entries in missing.
    const duplicateConsumer = host.install(
      definePlugin({
        name: 'duplicate-bindings',
        requires: { first: tokenA, second: tokenA },
        setup() {},
      }),
    );
    expect(duplicateConsumer.getSnapshot()).toEqual({ status: 'pending', missing: [tokenA] });

    let releaseCleanup: (() => void) | undefined;
    let cleanupStartedResolve: (() => void) | undefined;
    const cleanupStarted = new Promise<void>((resolve) => {
      cleanupStartedResolve = resolve;
    });
    let holdNextCleanup = false;

    const multiConsumer = host.install(
      definePlugin({
        name: 'multi-consumer',
        requires: { a: tokenA, b: tokenB },
        setup(context) {
          context.own(async () => {
            if (!holdNextCleanup) return;
            cleanupStartedResolve?.();
            await new Promise<void>((resolve) => {
              releaseCleanup = resolve;
            });
          });
        },
      }),
    );
    expect(multiConsumer.getSnapshot()).toEqual({ status: 'pending', missing: [tokenA, tokenB] });

    const pA1 = host.install(makeProvider('pA1', tokenA, 'a1'));
    await pA1.whenActive();
    expect(multiConsumer.getSnapshot()).toEqual({ status: 'pending', missing: [tokenB] });

    const pB1 = host.install(makeProvider('pB1', tokenB, 'b1'));
    await Promise.all([pB1.whenActive(), multiConsumer.whenActive()]);
    expect(multiConsumer.getSnapshot()).toEqual({ status: 'active' });

    // Dispose pA1, then dispose pB1 while pA1's deactivation cleanup is still in flight.
    holdNextCleanup = true;
    const disposeA1 = pA1.dispose();
    await cleanupStarted;
    expect(multiConsumer.getSnapshot()).toEqual({ status: 'pending', missing: [tokenA] });

    const disposeB1 = pB1.dispose();
    await Promise.resolve();
    releaseCleanup?.();
    await Promise.all([disposeA1, disposeB1]);
    expect(multiConsumer.getSnapshot()).toEqual({ status: 'pending', missing: [tokenA, tokenB] });

    // Re-installing pA2 updates pending.missing from [tokenA, tokenB] to [tokenB] and notifies subscribers.
    const pendingNotifications: Array<readonly string[]> = [];
    const unsubscribe = multiConsumer.subscribe(() => {
      const snap = multiConsumer.getSnapshot();
      if (snap.status === 'pending') {
        pendingNotifications.push(snap.missing.map((token) => token.name));
      }
    });
    const unrelatedToken = defineService<string>('missing.unrelated');
    const snapshotBeforeUnrelated = multiConsumer.getSnapshot();
    const unrelatedProvider = host.install(makeProvider('pUnrelated', unrelatedToken, 'u1'));
    await unrelatedProvider.whenActive();
    await unrelatedProvider.dispose();
    expect(multiConsumer.getSnapshot()).toBe(snapshotBeforeUnrelated);
    expect(pendingNotifications).toEqual([]);

    holdNextCleanup = false;
    const pA2 = host.install(makeProvider('pA2', tokenA, 'a2'));
    await pA2.whenActive();
    expect(multiConsumer.getSnapshot()).toEqual({ status: 'pending', missing: [tokenB] });

    // Disposing pA2 updates pending.missing back to [tokenA, tokenB].
    await pA2.dispose();
    expect(multiConsumer.getSnapshot()).toEqual({ status: 'pending', missing: [tokenA, tokenB] });
    expect(pendingNotifications).toEqual([[tokenB.name], [tokenA.name, tokenB.name]]);
    unsubscribe();
  } finally {
    await host.dispose();
  }
});

test('whenActive waiters settle before subscriber/sink disposal and listener dispatch uses a snapshot', async () => {
  const sinkTargets = new Map<string, () => void>();
  const host = createPluginHost({
    diagnostics: {
      sink(event: DiagnosticEvent) {
        if (event.name === runtimeDiagnosticEvents.installationStatusChanged && event.scope.pluginName) {
          const trigger = sinkTargets.get(`${event.scope.pluginName}:${String(event.attributes.to)}`);
          if (trigger) {
            sinkTargets.delete(`${event.scope.pluginName}:${String(event.attributes.to)}`);
            trigger();
          }
        }
      },
    },
  });
  try {
    // 1a. Subscriber calling dispose() on 'active' must let pending whenActive() resolve.
    const activeInst = host.install(definePlugin({ name: 'dispose-on-active', setup() {} }));
    const activeWaiter = activeInst.whenActive();
    let activeDisposed: Promise<void> | undefined;
    activeInst.subscribe(() => {
      if (activeInst.getSnapshot().status === 'active') {
        activeDisposed = activeInst.dispose();
      }
    });
    await expect(activeWaiter).resolves.toBeUndefined();
    expect(activeDisposed).toBeDefined();
    await activeDisposed;

    // 1b. Diagnostics sink calling dispose() on 'active' must also let pending whenActive() resolve.
    let sinkActiveDisposed: Promise<void> | undefined;
    const sinkActiveInst = host.install(definePlugin({ name: 'sink-dispose-on-active', setup() {} }));
    const sinkActiveWaiter = sinkActiveInst.whenActive();
    sinkTargets.set('sink-dispose-on-active:active', () => {
      sinkActiveDisposed = sinkActiveInst.dispose();
    });
    await expect(sinkActiveWaiter).resolves.toBeUndefined();
    expect(sinkActiveDisposed).toBeDefined();
    await sinkActiveDisposed;

    // 2a. Subscriber calling dispose() on 'failed' must preserve original setup error for pending whenActive().
    const setupErr = new Error('original setup failure');
    const failedInst = host.install(
      definePlugin({
        name: 'dispose-on-failed',
        setup() {
          throw setupErr;
        },
      }),
    );
    const failedWaiter = failedInst.whenActive();
    let failedDisposed: Promise<void> | undefined;
    failedInst.subscribe(() => {
      if (failedInst.getSnapshot().status === 'failed') {
        failedDisposed = failedInst.dispose();
      }
    });
    await expect(failedWaiter).rejects.toBe(setupErr);
    expect(failedDisposed).toBeDefined();
    await failedDisposed;

    // 2b. Diagnostics sink calling dispose() on 'failed' must also preserve original setup error.
    const sinkSetupErr = new Error('sink setup failure');
    let sinkFailedDisposed: Promise<void> | undefined;
    const sinkFailedInst = host.install(
      definePlugin({
        name: 'sink-dispose-on-failed',
        setup() {
          throw sinkSetupErr;
        },
      }),
    );
    const sinkFailedWaiter = sinkFailedInst.whenActive();
    sinkTargets.set('sink-dispose-on-failed:failed', () => {
      sinkFailedDisposed = sinkFailedInst.dispose();
    });
    await expect(sinkFailedWaiter).rejects.toBe(sinkSetupErr);
    expect(sinkFailedDisposed).toBeDefined();
    await sinkFailedDisposed;

    // 3. Listener mutations during notification: late listeners don't fire for past transition,
    // self-unsub+resub does not loop infinitely, and unsubscribed later listeners are skipped.
    const snapshotInst = host.install(definePlugin({ name: 'listener-snapshot', setup() {} }));
    let selfCalls = 0;
    let lateCalls = 0;
    let removedCalls = 0;
    let unsubscribeSelf!: () => void;
    let unsubscribeRemoved!: () => void;

    const selfListener = () => {
      selfCalls += 1;
      unsubscribeSelf();
      unsubscribeSelf = snapshotInst.subscribe(selfListener);
      snapshotInst.subscribe(() => {
        lateCalls += 1;
      });
      unsubscribeRemoved();
    };
    unsubscribeSelf = snapshotInst.subscribe(selfListener);
    unsubscribeRemoved = snapshotInst.subscribe(() => {
      removedCalls += 1;
    });

    await snapshotInst.whenActive();
    expect(selfCalls).toBe(1);
    expect(lateCalls).toBe(0);
    expect(removedCalls).toBe(0);

    await snapshotInst.dispose();
    expect(selfCalls).toBe(2);
    expect(lateCalls).toBe(1);
    expect(removedCalls).toBe(0);
  } finally {
    await host.dispose();
  }
});

test('defineService rejects non-string names with PluginHostError(INVALID_DEFINITION)', () => {
  for (const invalid of [Symbol('bad'), Object.create(null), 123, null, undefined, {}, true]) {
    let caught: unknown;
    try {
      defineService(invalid as never);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(PluginHostError);
    expect(caught).toMatchObject({ domain: 'runtime.plugin-host', code: 'INVALID_DEFINITION' });
  }
});

test('HostDiagnostics validates sink/faultReporter upfront, rejects null/array attributes, and safely wraps non-JSON-safe DiagnosticValueError.details', async () => {
  // 1. Validate sink and faultReporter upfront with single-read getters.
  for (const field of ['sink', 'faultReporter'] as const) {
    for (const [invalid, receivedType] of [
      [null, 'null'],
      [123, 'number'],
      ['not-a-fn', 'string'],
      [{}, 'object'],
    ] as const) {
      let reads = 0;
      let caught: unknown;
      try {
        createPluginHost({
          diagnostics: {
            get [field]() {
              reads += 1;
              return invalid as never;
            },
          },
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(DiagnosticsError);
      expect(caught).toMatchObject({
        code: 'INVALID_DIAGNOSTIC_VALUE',
        details: { field, receivedType },
      });
      expect(reads).toBe(1);
    }
  }

  // 2. Reject null, array, and non-record attributes cleanly, and wrap DiagnosticValueError with non-JSON-safe details.
  const faults: Array<{ readonly event: { readonly attributes: Record<string, unknown> }; readonly error: unknown }> =
    [];
  let diagnostics!: PluginDiagnostics;
  const host = createPluginHost({
    diagnostics: {
      sink: () => {},
      faultReporter: (fault) => {
        faults.push(fault);
      },
    },
  });
  try {
    await host
      .install(
        definePlugin({
          name: 'diag-tester',
          setup(context) {
            diagnostics = context.diagnostics;
          },
        }),
      )
      .whenActive();

    for (const invalidAttributes of [null, [], 'str', 42]) {
      let caught: unknown;
      try {
        diagnostics.emit({
          name: 'test.invalid.attributes',
          level: 'info',
          attributes: invalidAttributes as never,
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(DiagnosticsError);
      expect(caught).toMatchObject({ code: 'INVALID_DIAGNOSTIC_VALUE' });
    }

    // reportFault with null attributes reports faultReportingFault with INVALID_DIAGNOSTIC_VALUE.
    const originalFault = new Error('orig');
    diagnostics.reportFault(originalFault, {
      name: 'test.fault.null-attrs',
      attributes: null as never,
    });
    expect(faults).toHaveLength(1);
    expect(faults[0]?.event.attributes).toEqual({
      attemptedEventName: 'test.fault.null-attrs',
      contractCode: 'INVALID_DIAGNOSTIC_VALUE',
    });

    // Non-JSON-safe DiagnosticValueError thrown inside normalizeDiagnosticAttributes must wrap with fallback details,
    // while a DiagnosticValueError thrown directly by the input.attributes getter itself propagates verbatim.
    const poisonedCause = new DiagnosticValueError('poisoned', { receivedClass: Symbol('bad') } as never);
    const poisonedProxy = new Proxy(
      {},
      {
        getPrototypeOf() {
          throw poisonedCause;
        },
      },
    );
    let wrapped: unknown;
    try {
      diagnostics.emit({
        name: 'test.poisoned.details',
        level: 'info',
        attributes: poisonedProxy as never,
      });
    } catch (error) {
      wrapped = error;
    }
    expect(wrapped).toBeInstanceOf(DiagnosticsError);
    expect(wrapped).toMatchObject({
      code: 'INVALID_DIAGNOSTIC_VALUE',
      details: { path: 'attributes', issue: 'INVALID_DIAGNOSTIC_VALUE' },
      cause: poisonedCause,
    });

    let getterThrown: unknown;
    try {
      diagnostics.emit({
        name: 'test.getter.throws.dve',
        level: 'info',
        get attributes(): never {
          throw poisonedCause;
        },
      });
    } catch (error) {
      getterThrown = error;
    }
    expect(getterThrown).toBe(poisonedCause);
  } finally {
    await host.dispose();
  }
});

test('whenActive(signal) reads signal.reason at most once for pre-aborted and live-aborted signals', async () => {
  const missingToken = defineService<string>('abort.missing');
  const host = createPluginHost();
  try {
    const inst = host.install(
      definePlugin({
        name: 'waiting-for-missing',
        requires: { dep: missingToken },
        setup() {},
      }),
    );

    // Pre-aborted signal with stateful reason getter.
    const firstPreReason = new Error('pre-aborted reason');
    let preReads = 0;
    const preSignal = {
      aborted: true,
      get reason() {
        return ++preReads === 1 ? firstPreReason : undefined;
      },
      addEventListener() {},
      removeEventListener() {},
    } as unknown as AbortSignal;
    await expect(inst.whenActive(preSignal)).rejects.toBe(firstPreReason);
    expect(preReads).toBe(1);

    // Live-aborted signal with stateful reason getter.
    const firstLiveReason = new Error('live-aborted reason');
    let liveReads = 0;
    let abortListener: (() => void) | undefined;
    const liveSignal = {
      aborted: false,
      get reason() {
        return ++liveReads === 1 ? firstLiveReason : undefined;
      },
      addEventListener(_event: string, listener: () => void) {
        abortListener = listener;
      },
      removeEventListener() {},
    } as unknown as AbortSignal;
    const pending = inst.whenActive(liveSignal);
    abortListener?.();
    await expect(pending).rejects.toBe(firstLiveReason);
    expect(liveReads).toBe(1);
  } finally {
    await host.dispose();
  }
});
