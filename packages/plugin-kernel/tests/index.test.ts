import { describe, expect, test } from 'bun:test';

import { NodeBraidError, type DiagnosticEvent, type DiagnosticFault } from '@nodebraid/diagnostics';
import { edgeId, nodeId, type CanvasCommit } from '@nodebraid/kernel';
import { createPluginHost, definePlugin, type PluginHost } from '@nodebraid/runtime-cordis';

import {
  KernelPluginError,
  kernelPlugin,
  kernelPluginDiagnosticEvents,
  kernelService,
  type KernelService,
} from '../src';

describe('@nodebraid/plugin-kernel', () => {
  test('publishes the stable Kernel Plugin diagnostic event catalog', () => {
    expect(kernelPluginDiagnosticEvents).toEqual({
      observerFault: 'nodebraid.plugin.kernel.observer.fault',
    });
  });

  test('provides one revision-zero Kernel Service for an Activation', async () => {
    const { host, service } = await activateKernelService();

    expect(service.read().snapshot).toEqual({ revision: 0, nodes: [], edges: [] });
    const commit = service.transact((transaction) => {
      transaction.nodes.add({
        id: nodeId('task'),
        type: 'task',
        position: { x: 0, y: 0 },
        data: null,
      });
    });

    if (!commit) throw new Error('Expected Transaction to commit.');
    expect(commit.changeSet.revision).toBe(1);
    expect(service.read()).toBe(commit.after);

    await host.dispose();
  });

  test('synchronously observes only successful net-changing Transactions', async () => {
    const { host, service } = await activateKernelService();

    const observed: CanvasCommit[] = [];
    const unsubscribe = service.observeCommits((commit) => observed.push(commit));
    const committed = service.transact((transaction) => {
      transaction.nodes.add({
        id: nodeId('observed'),
        type: 'task',
        position: { x: 0, y: 0 },
        data: null,
      });
    });

    if (!committed) throw new Error('Expected Transaction to commit.');
    expect(observed).toEqual([committed]);
    expect(service.transact(() => {})).toBeNull();
    const callbackError = new Error('Transaction failed');
    expect(() =>
      service.transact(() => {
        throw callbackError;
      }),
    ).toThrow(callbackError);
    expect(() =>
      service.transact((transaction) => {
        transaction.edges.add({
          id: edgeId('invalid'),
          type: 'flow',
          source: { nodeId: nodeId('missing-source') },
          target: { nodeId: nodeId('missing-target') },
          data: null,
        });
      }),
    ).toThrow();
    expect(observed).toEqual([committed]);

    unsubscribe();
    unsubscribe();
    service.transact((transaction) => {
      transaction.nodes.remove(nodeId('observed'));
    });
    expect(observed).toEqual([committed]);

    await host.dispose();
  });

  test('tracks each observeCommits subscription independently with idempotent unsubscribe', async () => {
    const { host, service } = await activateKernelService();

    try {
      const seenRevisions: number[] = [];
      const observer = (commit: CanvasCommit) => {
        seenRevisions.push(commit.changeSet.revision);
      };

      // Stale unsubscribe handle must never cancel a later re-subscription of the same callback.
      const unsubscribeFirst = service.observeCommits(observer);
      unsubscribeFirst();
      const unsubscribeResubscribed = service.observeCommits(observer);
      unsubscribeFirst();
      service.transact((transaction) => {
        transaction.nodes.add({
          id: nodeId('resubscribed'),
          type: 'task',
          position: { x: 0, y: 0 },
          data: null,
        });
      });
      expect(seenRevisions).toEqual([1]);

      // Concurrent subscriptions of the same callback stay independent.
      const unsubscribeDuplicate = service.observeCommits(observer);
      service.transact((transaction) => {
        transaction.nodes.add({
          id: nodeId('concurrent-2'),
          type: 'task',
          position: { x: 10, y: 0 },
          data: null,
        });
      });
      expect(seenRevisions).toEqual([1, 2, 2]);

      unsubscribeResubscribed();
      unsubscribeResubscribed();
      service.transact((transaction) => {
        transaction.nodes.add({
          id: nodeId('concurrent-3'),
          type: 'task',
          position: { x: 20, y: 0 },
          data: null,
        });
      });
      expect(seenRevisions).toEqual([1, 2, 2, 3]);

      unsubscribeDuplicate();
      unsubscribeDuplicate();
      service.transact((transaction) => {
        transaction.nodes.add({
          id: nodeId('concurrent-4'),
          type: 'task',
          position: { x: 30, y: 0 },
          data: null,
        });
      });
      expect(seenRevisions).toEqual([1, 2, 2, 3]);
    } finally {
      await host.dispose();
    }
  });

  test('handles unsubscribing inside an observer callback without skipping sibling observers', async () => {
    const { host, service } = await activateKernelService();

    try {
      const deliveries: string[] = [];
      let unsubscribeFirst!: () => void;
      let unsubscribeSecond!: () => void;

      unsubscribeFirst = service.observeCommits((commit) => {
        deliveries.push(`first:${commit.changeSet.revision}`);
        unsubscribeFirst();
        unsubscribeSecond();
      });
      unsubscribeSecond = service.observeCommits((commit) => {
        deliveries.push(`second:${commit.changeSet.revision}`);
      });
      service.observeCommits((commit) => {
        deliveries.push(`third:${commit.changeSet.revision}`);
      });

      service.transact((transaction) => {
        transaction.nodes.add({
          id: nodeId('mid-dispatch-unsub'),
          type: 'task',
          position: { x: 0, y: 0 },
          data: null,
        });
      });
      service.transact((transaction) => {
        transaction.nodes.add({
          id: nodeId('mid-dispatch-unsub-2'),
          type: 'task',
          position: { x: 5, y: 5 },
          data: null,
        });
      });

      expect(deliveries).toEqual(['first:1', 'third:1', 'third:2']);
    } finally {
      await host.dispose();
    }
  });

  test('reports Observer errors without rolling back or blocking later Observers', async () => {
    const observerError = new Error('Observer failed');
    const events: DiagnosticEvent[] = [];
    const faults: DiagnosticFault[] = [];
    const host = createPluginHost({
      diagnostics: {
        hostId: 'kernel-host',
        sink: (event) => events.push(event),
        faultReporter: (fault) => faults.push(fault),
      },
    });

    try {
      const { service } = await activateKernelService(host);

      const laterRevisions: number[] = [];
      service.observeCommits(() => {
        throw observerError;
      });
      service.observeCommits((commit) => laterRevisions.push(commit.changeSet.revision));
      const commit = service.transact((transaction) => {
        transaction.nodes.add({
          id: nodeId('survives-observer-error'),
          type: 'task',
          position: { x: 0, y: 0 },
          data: null,
        });
      });

      expect(commit?.changeSet.revision).toBe(1);
      expect(service.read().snapshot.revision).toBe(1);
      expect(laterRevisions).toEqual([1]);
      expect(faults.map((fault) => fault.error)).toEqual([observerError]);
      expect(events.find((event) => event.name === 'nodebraid.plugin.kernel.observer.fault')).toMatchObject({
        level: 'error',
        scope: {
          hostId: 'kernel-host',
          installationId: 'kernel-host.installation.1',
          activationId: 'kernel-host.activation.1',
          pluginName: '@nodebraid/plugin-kernel',
        },
        attributes: { revision: 1 },
        error: observerError,
      });
    } finally {
      await host.dispose();
    }
  });

  test('schedules an explicit Observer error when platform reporting is unavailable', async () => {
    const observerError = new Error('Observer failed without reportError');
    const queuedReports: Array<() => void> = [];
    const originalReportError = Object.getOwnPropertyDescriptor(globalThis, 'reportError');
    const originalQueueMicrotask = Object.getOwnPropertyDescriptor(globalThis, 'queueMicrotask');
    Reflect.deleteProperty(globalThis, 'reportError');
    Object.defineProperty(globalThis, 'queueMicrotask', {
      configurable: true,
      value: (callback: () => void) => queuedReports.push(callback),
    });
    const host = createPluginHost();

    try {
      const { service } = await activateKernelService(host);

      service.observeCommits(() => {
        throw observerError;
      });
      const commit = service.transact((transaction) => {
        transaction.nodes.add({
          id: nodeId('reported-asynchronously'),
          type: 'task',
          position: { x: 0, y: 0 },
          data: null,
        });
      });
      const scheduledErrors = queuedReports.map((report) => {
        try {
          report();
        } catch (error) {
          return error;
        }
      });

      expect(commit?.changeSet.revision).toBe(1);
      expect(scheduledErrors).toEqual([observerError]);
    } finally {
      await host.dispose();
      if (originalReportError) {
        Object.defineProperty(globalThis, 'reportError', originalReportError);
      }
      if (originalQueueMicrotask) {
        Object.defineProperty(globalThis, 'queueMicrotask', originalQueueMicrotask);
      }
    }
  });

  test('queues reentrant Commits until every Observer sees the current revision', async () => {
    const { host, service } = await activateKernelService();

    const deliveries: string[] = [];
    service.observeCommits((commit) => {
      const revision = commit.changeSet.revision;
      deliveries.push(`first:${revision}`);
      if (revision < 3) {
        service.transact((transaction) => {
          transaction.nodes.add({
            id: nodeId(`reentrant-${revision}`),
            type: 'task',
            position: { x: 10, y: 10 },
            data: null,
          });
        });
      }
    });
    service.observeCommits((commit) => {
      deliveries.push(`second:${commit.changeSet.revision}`);
    });

    service.transact((transaction) => {
      transaction.nodes.add({
        id: nodeId('initial'),
        type: 'task',
        position: { x: 0, y: 0 },
        data: null,
      });
    });

    expect(deliveries).toEqual(['first:1', 'second:1', 'first:2', 'second:2', 'first:3', 'second:3']);
    expect(service.read().snapshot.revision).toBe(3);

    await host.dispose();
  });

  test('stops Consumers before closing the Service and reinstalls a fresh Kernel', async () => {
    const services: KernelService[] = [];
    const cleanupRevisions: number[] = [];
    const deliveries: string[] = [];
    let activation = 0;
    const consumer = definePlugin({
      requires: { kernel: kernelService },
      setup(context) {
        activation += 1;
        const currentActivation = activation;
        const service = context.services.kernel;
        services.push(service);
        const unsubscribe = service.observeCommits((commit) => {
          deliveries.push(`${currentActivation}:${commit.changeSet.revision}`);
        });
        context.own(() => {
          cleanupRevisions.push(service.read().snapshot.revision);
          unsubscribe();
        });
      },
    });
    const host = createPluginHost();
    const firstProvider = host.install(kernelPlugin);
    const consumerInstallation = host.install(consumer);
    await Promise.all([firstProvider.whenActive(), consumerInstallation.whenActive()]);
    const firstService = services[0];
    if (!firstService) throw new Error('Expected first Kernel Service Activation.');

    firstService.transact((transaction) => {
      transaction.nodes.add({
        id: nodeId('first-activation'),
        type: 'task',
        position: { x: 0, y: 0 },
        data: null,
      });
    });
    await firstProvider.dispose();

    expect(cleanupRevisions).toEqual([1]);
    expect(consumerInstallation.getSnapshot().status).toBe('pending');
    expect(() => firstService.read()).toThrow(KernelPluginError);
    try {
      firstService.read();
    } catch (error) {
      expect(error).toBeInstanceOf(NodeBraidError);
      expect(error).toMatchObject({
        domain: 'plugin.kernel',
        code: 'SERVICE_DISPOSED',
        details: {},
      });
    }
    expect(() => firstService.transact(() => {})).toThrow(KernelPluginError);
    expect(() => firstService.observeCommits(() => {})).toThrow(KernelPluginError);

    const nextConsumerActivation = consumerInstallation.whenActive();
    const secondProvider = host.install(kernelPlugin);
    await Promise.all([secondProvider.whenActive(), nextConsumerActivation]);
    const secondService = services[1];
    if (!secondService) throw new Error('Expected second Kernel Service Activation.');

    expect(secondService).not.toBe(firstService);
    expect(secondService.read().snapshot.revision).toBe(0);
    secondService.transact((transaction) => {
      transaction.nodes.add({
        id: nodeId('second-activation'),
        type: 'task',
        position: { x: 0, y: 0 },
        data: null,
      });
    });
    expect(deliveries).toEqual(['1:1', '2:1']);

    await host.dispose();
  });

  test('does not replay historical queued commits to observers registered after a reentrant transact, while delivering subsequent commits in the same wave', async () => {
    const { host, service } = await activateKernelService();

    const lateRevisions: number[] = [];
    const earlyRevisions: number[] = [];
    try {
      service.observeCommits((commit) => {
        if (commit.changeSet.revision !== 1) return;
        // Subscribe BEFORE reentrant rev 2: should receive rev 2 and rev 3, not rev 1.
        service.observeCommits((next) => {
          earlyRevisions.push(next.changeSet.revision);
        });
        // Commit rev 2 synchronously (queued behind outer dispatch).
        service.transact((transaction) => {
          transaction.nodes.add({
            id: nodeId('reentrant-rev-2'),
            type: 'task',
            position: { x: 10, y: 0 },
            data: null,
          });
        });
        expect(service.read().snapshot.revision).toBe(2);
        // Subscribe AFTER reentrant rev 2: must NOT receive rev 2, must receive rev 3.
        service.observeCommits((next) => {
          lateRevisions.push(next.changeSet.revision);
        });
        // Commit rev 3 in the same dispatch wave after registering lateObserver.
        service.transact((transaction) => {
          transaction.nodes.add({
            id: nodeId('reentrant-rev-3'),
            type: 'task',
            position: { x: 20, y: 0 },
            data: null,
          });
        });
      });

      service.transact((transaction) => {
        transaction.nodes.add({
          id: nodeId('initial-rev-1'),
          type: 'task',
          position: { x: 0, y: 0 },
          data: null,
        });
      });

      expect(earlyRevisions).toEqual([2, 3]);
      expect(lateRevisions).toEqual([3]);

      // Subsequent top-level commits are still delivered to both.
      service.transact((transaction) => {
        transaction.nodes.add({
          id: nodeId('later-rev-4'),
          type: 'task',
          position: { x: 30, y: 0 },
          data: null,
        });
      });
      expect(earlyRevisions).toEqual([2, 3, 4]);
      expect(lateRevisions).toEqual([3, 4]);
    } finally {
      await host.dispose();
    }
  });

  test('rejects non-function observers with TypeError after SERVICE_DISPOSED check without emitting observer faults', async () => {
    const faults: unknown[] = [];
    const host = createPluginHost({
      diagnostics: {
        faultReporter: (fault) => faults.push(fault),
      },
    });

    try {
      const { service } = await activateKernelService(host);
      for (const invalidObserver of [null, undefined, 42, 'observer', {}, []]) {
        expect(() => service.observeCommits(invalidObserver as never)).toThrow(TypeError);
      }

      service.transact((transaction) => {
        transaction.nodes.add({
          id: nodeId('after-invalid-observer'),
          type: 'task',
          position: { x: 0, y: 0 },
          data: null,
        });
      });
      expect(faults).toEqual([]);

      await host.dispose();
      // SERVICE_DISPOSED retains precedence over observer validation.
      expect(() => service.observeCommits(null as never)).toThrow(KernelPluginError);
    } finally {
      await host.dispose();
    }
  });
});

async function activateKernelService(host: PluginHost = createPluginHost()): Promise<{
  readonly host: PluginHost;
  readonly service: KernelService;
}> {
  let service: KernelService | undefined;
  const consumer = definePlugin({
    requires: { kernel: kernelService },
    setup(context) {
      service = context.services.kernel;
    },
  });
  const providerInstallation = host.install(kernelPlugin);
  const consumerInstallation = host.install(consumer);
  await Promise.all([providerInstallation.whenActive(), consumerInstallation.whenActive()]);
  if (!service) throw new Error('Expected Kernel Service to activate.');
  return { host, service };
}
