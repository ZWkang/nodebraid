import {
  createCanvasKernel,
  type CanvasCommit,
  type TransactionContext,
  type TransactionMetadata,
} from '@nodebraid/kernel';
import { definePlugin, defineService } from '@nodebraid/runtime-cordis';

import type { CommitObserver, KernelService } from './contracts';
import { kernelPluginDiagnosticEvents } from './diagnostic-events';
import { KernelPluginError } from './kernel-plugin-error';

interface ObserverSubscription {
  readonly observer: CommitObserver;
  readonly sinceRevision: number;
  active: boolean;
}

export const kernelService = defineService<KernelService>('kernel');

export const kernelPlugin = definePlugin({
  name: '@nodebraid/plugin-kernel',
  provides: { kernel: kernelService },
  setup(context) {
    const kernel = createCanvasKernel();
    const subscriptions = new Set<ObserverSubscription>();
    const commitQueue: CanvasCommit[] = [];
    let dispatching = false;
    let disposed = false;

    const assertActive = (): void => {
      if (disposed) {
        throw new KernelPluginError('SERVICE_DISPOSED', 'Kernel Service Activation has been disposed.');
      }
    };

    const dispatch = (commit: CanvasCommit): void => {
      commitQueue.push(commit);
      if (dispatching) return;
      dispatching = true;
      try {
        for (const queuedCommit of commitQueue) {
          const currentSubscriptions = Array.from(subscriptions);
          for (const subscription of currentSubscriptions) {
            if (!subscription.active || queuedCommit.changeSet.revision <= subscription.sinceRevision) continue;
            try {
              subscription.observer(queuedCommit);
            } catch (error) {
              context.diagnostics.reportFault(error, {
                name: kernelPluginDiagnosticEvents.observerFault,
                attributes: { revision: queuedCommit.changeSet.revision },
              });
            }
          }
        }
      } finally {
        commitQueue.length = 0;
        dispatching = false;
      }
    };

    const service: KernelService = Object.freeze({
      read() {
        assertActive();
        return kernel.read();
      },
      transact(
        callback: (transaction: TransactionContext) => void,
        metadata?: TransactionMetadata,
      ): CanvasCommit | null {
        assertActive();
        const commit = kernel.transact(callback, metadata);
        if (commit) dispatch(commit);
        return commit;
      },
      observeCommits(observer: CommitObserver): () => void {
        assertActive();
        if (typeof observer !== 'function') {
          throw new TypeError('Commit observer must be a function.');
        }
        const subscription: ObserverSubscription = {
          observer,
          sinceRevision: kernel.read().snapshot.revision,
          active: true,
        };
        subscriptions.add(subscription);
        return () => {
          if (!subscription.active) return;
          subscription.active = false;
          subscriptions.delete(subscription);
        };
      },
    });
    context.own(() => {
      disposed = true;
      for (const subscription of subscriptions) {
        subscription.active = false;
      }
      subscriptions.clear();
      commitQueue.length = 0;
    });
    return { kernel: service };
  },
});
