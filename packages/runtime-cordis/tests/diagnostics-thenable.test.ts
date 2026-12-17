import { expect, test } from 'bun:test';

import { DiagnosticsError, type DiagnosticFault } from '@nodebraid/diagnostics';

import { createPluginHost, definePlugin } from '../src';

// oxlint-disable-next-line unicorn/no-thenable -- intentionally constructing custom thenables for single-read assimilation tests
const thenProperty = 'then';

function createSingleReadThenable(
  firstThen: (this: unknown, onFulfilled: (value: unknown) => void, onRejected: (reason: unknown) => void) => unknown,
  secondRead: () => unknown = () => undefined,
  target: object = {},
): { readonly thenable: object; getReads(): number } {
  let reads = 0;
  Object.defineProperty(target, thenProperty, {
    configurable: true,
    get() {
      reads += 1;
      return reads === 1 ? firstThen : secondRead();
    },
  });
  return {
    thenable: target,
    getReads: () => reads,
  };
}

test('Diagnostic Sink stateful rejecting thenable reads .then once, invokes then asynchronously, and reports ASYNC_SINK and rejection', async () => {
  const rejection = new Error('async-sink-rejection');
  const faults: DiagnosticFault[] = [];
  let receiverMatched = false;
  let thenInvokedDuringEmit = false;
  let emitting = false;
  let tracker: ReturnType<typeof createSingleReadThenable> | undefined;

  const host = createPluginHost({
    diagnostics: {
      sink(event) {
        if (event.name !== 'custom.sink.reject') return;
        const target = {};
        tracker = createSingleReadThenable(
          function (this: unknown, _onFulfilled, onRejected) {
            receiverMatched = this === target;
            thenInvokedDuringEmit = emitting;
            onRejected(rejection);
          },
          () => undefined,
          target,
        );
        return tracker.thenable as unknown as void;
      },
      faultReporter(fault) {
        faults.push(fault);
      },
    },
  });

  try {
    const installation = host.install(
      definePlugin({
        setup(context) {
          emitting = true;
          context.diagnostics.emit({ name: 'custom.sink.reject', level: 'info' });
          emitting = false;
        },
      }),
    );
    await installation.whenActive();
    await flushMicrotasks();

    expect(tracker?.getReads()).toBe(1);
    expect(receiverMatched).toBeTrue();
    expect(thenInvokedDuringEmit).toBeFalse();
    expect(faults).toHaveLength(2);
    expect(faults[0]?.error).toBeInstanceOf(DiagnosticsError);
    expect(faults[0]?.error).toMatchObject({
      code: 'ASYNC_SINK',
      details: { eventName: 'custom.sink.reject' },
    });
    expect(faults[1]?.error).toBe(rejection);
  } finally {
    await host.dispose();
  }
});

test('Diagnostic Sink stateful fulfilling thenable reads .then once and reports only ASYNC_SINK', async () => {
  const faults: DiagnosticFault[] = [];
  let tracker: ReturnType<typeof createSingleReadThenable> | undefined;

  const host = createPluginHost({
    diagnostics: {
      sink(event) {
        if (event.name !== 'custom.sink.resolve') return;
        tracker = createSingleReadThenable(
          (onFulfilled) => onFulfilled('ok'),
          () => {
            throw new Error('must not read .then a second time');
          },
        );
        return tracker.thenable as unknown as void;
      },
      faultReporter(fault) {
        faults.push(fault);
      },
    },
  });

  try {
    const installation = host.install(
      definePlugin({
        setup(context) {
          context.diagnostics.emit({ name: 'custom.sink.resolve', level: 'info' });
        },
      }),
    );
    await installation.whenActive();
    await flushMicrotasks();

    expect(tracker?.getReads()).toBe(1);
    expect(faults).toHaveLength(1);
    expect(faults[0]?.error).toMatchObject({
      code: 'ASYNC_SINK',
      details: { eventName: 'custom.sink.resolve' },
    });
  } finally {
    await host.dispose();
  }
});

test('Diagnostic Sink thenable whose captured then() throws synchronously reports ASYNC_SINK and the thrown error', async () => {
  const syncThrow = new Error('sync-then-throw');
  const faults: DiagnosticFault[] = [];
  let tracker: ReturnType<typeof createSingleReadThenable> | undefined;

  const host = createPluginHost({
    diagnostics: {
      sink(event) {
        if (event.name !== 'custom.sink.throw') return;
        tracker = createSingleReadThenable(() => {
          throw syncThrow;
        });
        return tracker.thenable as unknown as void;
      },
      faultReporter(fault) {
        faults.push(fault);
      },
    },
  });

  try {
    const installation = host.install(
      definePlugin({
        setup(context) {
          context.diagnostics.emit({ name: 'custom.sink.throw', level: 'info' });
        },
      }),
    );
    await installation.whenActive();
    await flushMicrotasks();

    expect(tracker?.getReads()).toBe(1);
    expect(faults).toHaveLength(2);
    expect(faults[0]?.error).toMatchObject({ code: 'ASYNC_SINK' });
    expect(faults[1]?.error).toBe(syncThrow);
  } finally {
    await host.dispose();
  }
});

test('Diagnostic Sink native Promise with own single-read .then getter reads .then once and preserves single-microtask rejection', async () => {
  const rejection = new Error('native-promise-rejection');
  const faults: DiagnosticFault[] = [];
  let rejectSink!: (reason: unknown) => void;
  const pending = new Promise<void>((_resolve, reject) => {
    rejectSink = reject;
  });
  const tracker = createSingleReadThenable(
    Promise.prototype.then as unknown as Parameters<typeof createSingleReadThenable>[0],
    () => undefined,
    pending,
  );

  const host = createPluginHost({
    diagnostics: {
      sink(event) {
        if (event.name === 'custom.sink.native') return tracker.thenable as unknown as void;
      },
      faultReporter(fault) {
        faults.push(fault);
      },
    },
  });

  try {
    const installation = host.install(
      definePlugin({
        setup(context) {
          context.diagnostics.emit({ name: 'custom.sink.native', level: 'info' });
        },
      }),
    );
    await installation.whenActive();
    rejectSink(rejection);
    await Promise.resolve();

    expect(tracker.getReads()).toBe(1);
    expect(faults).toHaveLength(2);
    expect(faults[0]?.error).toMatchObject({ code: 'ASYNC_SINK', details: { eventName: 'custom.sink.native' } });
    expect(faults[1]?.error).toBe(rejection);
  } finally {
    await host.dispose();
  }
});

test('Fault Reporter stateful rejecting thenable reads .then once, invokes then asynchronously, and schedules AggregateError', async () => {
  const originalFault = new Error('original-fault');
  const reporterRejection = new Error('async-reporter-rejection');
  let receiverMatched = false;
  let thenInvokedDuringReport = false;
  let reporting = false;
  let tracker: ReturnType<typeof createSingleReadThenable> | undefined;

  const scheduled = await captureScheduledFinalErrors(async () => {
    const host = createPluginHost({
      diagnostics: {
        faultReporter() {
          const target = {};
          tracker = createSingleReadThenable(
            function (this: unknown, _onFulfilled, onRejected) {
              receiverMatched = this === target;
              thenInvokedDuringReport = reporting;
              onRejected(reporterRejection);
            },
            () => undefined,
            target,
          );
          return tracker.thenable as unknown as void;
        },
      },
    });
    try {
      const installation = host.install(
        definePlugin({
          setup(context) {
            reporting = true;
            context.diagnostics.reportFault(originalFault, { name: 'custom.reporter.reject' });
            reporting = false;
          },
        }),
      );
      await installation.whenActive();
      await flushMicrotasks();
    } finally {
      await host.dispose();
    }
  });

  expect(tracker?.getReads()).toBe(1);
  expect(receiverMatched).toBeTrue();
  expect(thenInvokedDuringReport).toBeFalse();
  expect(scheduled).toHaveLength(1);
  expect(scheduled[0]).toBeInstanceOf(AggregateError);
  const aggregate = scheduled[0] as AggregateError;
  expect(aggregate.errors).toHaveLength(3);
  expect(aggregate.errors[0]).toBe(originalFault);
  expect(aggregate.errors[1]).toBeInstanceOf(DiagnosticsError);
  expect(aggregate.errors[1]).toMatchObject({
    code: 'ASYNC_FAULT_REPORTER',
    details: { eventName: 'custom.reporter.reject' },
    cause: originalFault,
  });
  expect(aggregate.errors[2]).toBe(reporterRejection);
});

test('Fault Reporter stateful fulfilling thenable reads .then once and schedules ASYNC_FAULT_REPORTER', async () => {
  const originalFault = new Error('original-fault-fulfill');
  let tracker: ReturnType<typeof createSingleReadThenable> | undefined;

  const scheduled = await captureScheduledFinalErrors(async () => {
    const host = createPluginHost({
      diagnostics: {
        faultReporter() {
          tracker = createSingleReadThenable(
            (onFulfilled) => onFulfilled(undefined),
            () => {
              throw new Error('must not read .then a second time');
            },
          );
          return tracker.thenable as unknown as void;
        },
      },
    });
    try {
      const installation = host.install(
        definePlugin({
          setup(context) {
            context.diagnostics.reportFault(originalFault, { name: 'custom.reporter.resolve' });
          },
        }),
      );
      await installation.whenActive();
      await flushMicrotasks();
    } finally {
      await host.dispose();
    }
  });

  expect(tracker?.getReads()).toBe(1);
  expect(scheduled).toHaveLength(1);
  expect(scheduled[0]).toBeInstanceOf(DiagnosticsError);
  expect(scheduled[0]).toMatchObject({
    code: 'ASYNC_FAULT_REPORTER',
    details: { eventName: 'custom.reporter.resolve' },
    cause: originalFault,
  });
});

test('Fault Reporter thenable whose captured then() throws synchronously schedules AggregateError', async () => {
  const originalFault = new Error('original-fault-throw');
  const syncThrow = new Error('sync-reporter-then-throw');
  let tracker: ReturnType<typeof createSingleReadThenable> | undefined;

  const scheduled = await captureScheduledFinalErrors(async () => {
    const host = createPluginHost({
      diagnostics: {
        faultReporter() {
          tracker = createSingleReadThenable(() => {
            throw syncThrow;
          });
          return tracker.thenable as unknown as void;
        },
      },
    });
    try {
      const installation = host.install(
        definePlugin({
          setup(context) {
            context.diagnostics.reportFault(originalFault, { name: 'custom.reporter.throw' });
          },
        }),
      );
      await installation.whenActive();
      await flushMicrotasks();
    } finally {
      await host.dispose();
    }
  });

  expect(tracker?.getReads()).toBe(1);
  expect(scheduled).toHaveLength(1);
  expect(scheduled[0]).toBeInstanceOf(AggregateError);
  const aggregate = scheduled[0] as AggregateError;
  expect(aggregate.errors).toHaveLength(3);
  expect(aggregate.errors[0]).toBe(originalFault);
  expect(aggregate.errors[1]).toMatchObject({ code: 'ASYNC_FAULT_REPORTER' });
  expect(aggregate.errors[2]).toBe(syncThrow);
});

test('Object.create(Promise.prototype) returned by Sink or Fault Reporter fails asynchronously without crashing', async () => {
  const faults: DiagnosticFault[] = [];
  const fakePromise = Object.create(Promise.prototype) as object;

  const host = createPluginHost({
    diagnostics: {
      sink(event) {
        if (event.name === 'custom.sink.fake-promise') return fakePromise as unknown as void;
      },
      faultReporter(fault) {
        faults.push(fault);
      },
    },
  });

  try {
    const installation = host.install(
      definePlugin({
        setup(context) {
          context.diagnostics.emit({ name: 'custom.sink.fake-promise', level: 'info' });
        },
      }),
    );
    await installation.whenActive();
    await flushMicrotasks();

    expect(faults).toHaveLength(2);
    expect(faults[0]?.error).toMatchObject({ code: 'ASYNC_SINK' });
    expect(faults[1]?.error).toBeInstanceOf(TypeError);
  } finally {
    await host.dispose();
  }

  const originalFault = new Error('orig-fake-promise');
  const scheduled = await captureScheduledFinalErrors(async () => {
    const reporterHost = createPluginHost({
      diagnostics: {
        faultReporter() {
          return Object.create(Promise.prototype) as unknown as void;
        },
      },
    });
    try {
      const installation = reporterHost.install(
        definePlugin({
          setup(context) {
            context.diagnostics.reportFault(originalFault, { name: 'custom.reporter.fake-promise' });
          },
        }),
      );
      await installation.whenActive();
      await flushMicrotasks();
    } finally {
      await reporterHost.dispose();
    }
  });

  expect(scheduled).toHaveLength(1);
  expect(scheduled[0]).toBeInstanceOf(AggregateError);
  const aggregate = scheduled[0] as AggregateError;
  expect(aggregate.errors).toHaveLength(3);
  expect(aggregate.errors[0]).toBe(originalFault);
  expect(aggregate.errors[1]).toMatchObject({ code: 'ASYNC_FAULT_REPORTER' });
  expect(aggregate.errors[2]).toBeInstanceOf(TypeError);
});

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
}

async function captureScheduledFinalErrors(run: () => Promise<void>): Promise<unknown[]> {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'queueMicrotask');
  const originalQueueMicrotask = globalThis.queueMicrotask;
  const scheduled: unknown[] = [];
  Object.defineProperty(globalThis, 'queueMicrotask', {
    configurable: true,
    writable: true,
    value(callback: () => void) {
      originalQueueMicrotask(() => {
        try {
          callback();
        } catch (error) {
          scheduled.push(error);
        }
      });
    },
  });
  try {
    await run();
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, 'queueMicrotask', originalDescriptor);
    }
  }
  return scheduled;
}
