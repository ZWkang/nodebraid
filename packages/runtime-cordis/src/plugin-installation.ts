import { collectCleanupError } from './cleanup-errors';
import { runtimeDiagnosticEvents } from './diagnostic-events';
import type { InstallationDiagnostics, UndiagnosedError } from './host-diagnostics';
import type {
  ChildInstaller,
  DependencyCleanupReporter,
  RuntimeContext,
  RuntimeFiber,
  ServicePublisher,
} from './internal-contracts';
import { PluginActivation } from './plugin-activation';
import type {
  InstallationSnapshot,
  OwnedResourceDisposer,
  PendingInstallationSnapshot,
  PluginDefinition,
  PluginInstallation,
} from './plugin-contracts';
import { PluginHostError } from './plugin-host-error';
import { getServiceName, type BoundServices, type ServiceBindings, type ServiceTokenBase } from './service-token';

interface InstallationSubscriber {
  readonly listener: () => void;
  active: boolean;
  notifiedSnapshot: InstallationSnapshot | undefined;
}

interface ActivationWaiter {
  readonly settleResolve: () => void;
  readonly settleReject: (error: unknown) => void;
}

export class CordisPluginInstallation implements PluginInstallation {
  #snapshot: InstallationSnapshot;
  readonly #listeners = new Set<InstallationSubscriber>();
  #notifying = false;
  #notifyPending = false;
  readonly #waiters = new Set<ActivationWaiter>();
  #fiber?: RuntimeFiber;
  #currentActivation?: PluginActivation<unknown, ServiceBindings, ServiceBindings>;
  #currentDeactivation?: OwnedResourceDisposer;
  readonly #cleanupErrors: unknown[] = [];
  #disposal?: Promise<void>;
  #disposeRequested = false;
  #failed = false;
  #terminalError?: unknown;

  constructor(
    private readonly definition: PluginDefinition<unknown, ServiceBindings, ServiceBindings>,
    private readonly config: unknown,
    private readonly diagnostics: InstallationDiagnostics,
    missing: readonly ServiceTokenBase[],
    private readonly getMissing: () => readonly ServiceTokenBase[],
    private readonly installChild: ChildInstaller,
    private readonly isHostDisposing: () => boolean,
    private readonly publishService: ServicePublisher,
    private readonly reportDependencyCleanupError: DependencyCleanupReporter,
    private readonly onDisposed: () => void,
  ) {
    this.#snapshot = createPendingSnapshot(missing);
    this.#emitStatusChanged('none', this.#snapshot);
  }

  attachFiber(fiber: RuntimeFiber): void {
    this.#fiber = fiber;
  }

  syncPendingMissing(): void {
    if (this.#disposeRequested || this.#failed) return;
    if (this.#currentActivation !== undefined || this.#snapshot.status !== 'pending') return;
    this.#setPendingSnapshotIfChanged(this.getMissing());
  }

  getSnapshot(): InstallationSnapshot {
    return this.#snapshot;
  }

  subscribe(listener: () => void): () => void {
    const registration: InstallationSubscriber = {
      listener,
      active: true,
      notifiedSnapshot: this.#snapshot,
    };
    this.#listeners.add(registration);
    return () => {
      if (!registration.active) return;
      registration.active = false;
      this.#listeners.delete(registration);
    };
  }

  whenActive(signal?: AbortSignal): Promise<void> {
    let addEventListener:
      ((type: string, listener: () => void, options?: { readonly once?: boolean }) => void) | undefined;
    let removeEventListener: ((type: string, listener: () => void) => void) | undefined;
    if (signal !== undefined) {
      if (typeof signal !== 'object' || signal === null || Array.isArray(signal)) {
        return Promise.reject(new PluginHostError('CONTRACT_VIOLATION', 'whenActive signal must be an AbortSignal.'));
      }
      let rawAdd: unknown;
      try {
        rawAdd = Reflect.get(signal, 'addEventListener');
      } catch (error) {
        return Promise.reject(error);
      }
      if (typeof rawAdd !== 'function') {
        return Promise.reject(
          new PluginHostError(
            'CONTRACT_VIOLATION',
            'whenActive signal must provide addEventListener and removeEventListener functions.',
          ),
        );
      }
      let rawRemove: unknown;
      try {
        rawRemove = Reflect.get(signal, 'removeEventListener');
      } catch (error) {
        return Promise.reject(error);
      }
      if (typeof rawRemove !== 'function') {
        return Promise.reject(
          new PluginHostError(
            'CONTRACT_VIOLATION',
            'whenActive signal must provide addEventListener and removeEventListener functions.',
          ),
        );
      }
      addEventListener = rawAdd as (type: string, listener: () => void, options?: { readonly once?: boolean }) => void;
      removeEventListener = rawRemove as (type: string, listener: () => void) => void;
    }
    if (this.#disposeRequested) {
      return Promise.reject(this.#disposedError());
    }
    if (this.#snapshot.status === 'active') return Promise.resolve();
    if (this.#snapshot.status === 'failed') {
      return Promise.reject(this.#snapshot.error);
    }
    return new Promise<void>((resolve, reject) => {
      if (signal === undefined || addEventListener === undefined || removeEventListener === undefined) {
        let settled = false;
        this.#waiters.add({
          settleResolve: () => {
            if (settled) return;
            settled = true;
            resolve();
          },
          settleReject: (error: unknown) => {
            if (settled) return;
            settled = true;
            reject(error);
          },
        });
        return;
      }

      let settled = false;
      let listenerAdded = false;
      let detached = false;
      const detach = (): void => {
        if (!listenerAdded || detached) return;
        detached = true;
        try {
          Reflect.apply(removeEventListener, signal, ['abort', onAbort]);
        } catch {
          // Caller-owned signal cleanup must not corrupt activation or deadlock disposal.
        }
      };
      const waiter: ActivationWaiter = {
        settleResolve: () => {
          if (settled) return;
          settled = true;
          detach();
          resolve();
        },
        settleReject: (error: unknown) => {
          if (settled) return;
          settled = true;
          detach();
          reject(error);
        },
      };
      const onAbort = (): void => {
        if (settled) return;
        settled = true;
        detached = true;
        this.#waiters.delete(waiter);
        try {
          reject(getAbortReason(signal));
        } catch (error) {
          reject(error);
        }
      };

      this.#waiters.add(waiter);
      try {
        Reflect.apply(addEventListener, signal, ['abort', onAbort, { once: true }]);
      } catch (error) {
        this.#waiters.delete(waiter);
        if (!settled) {
          settled = true;
          reject(error);
        }
        return;
      }
      listenerAdded = true;
      if (settled) {
        detach();
        return;
      }
      // Single-read capture of signal.aborted after waiter registration eliminates TOCTOU hangs
      // if signal.aborted synchronously disposes or activates the installation.
      let aborted = false;
      try {
        aborted = Boolean(Reflect.get(signal, 'aborted'));
      } catch (error) {
        this.#waiters.delete(waiter);
        detach();
        if (!settled) {
          settled = true;
          reject(error);
        }
        return;
      }
      if (settled) {
        detach();
        return;
      }
      if (aborted) {
        this.#waiters.delete(waiter);
        settled = true;
        detach();
        try {
          reject(getAbortReason(signal));
        } catch (error) {
          reject(error);
        }
      }
    });
  }

  async activate(context: RuntimeContext): Promise<OwnedResourceDisposer> {
    if (this.#disposeRequested) return async () => {};
    if (this.#failed) throw this.#terminalError;
    const initialMissing = this.getMissing();
    if (initialMissing.length > 0) {
      this.#setPendingSnapshotIfChanged(initialMissing);
      return async () => {};
    }
    const activationDiagnostics = this.diagnostics.createActivation();
    const activation = new PluginActivation(
      this.definition,
      this.config,
      this.installChild,
      this.isHostDisposing,
      this.publishService,
      activationDiagnostics,
    );
    this.#currentActivation = activation;
    const requiredServiceNames = new Set(Object.values(this.definition.requires ?? {}).map(getServiceName));
    let disappearingServiceName: string | undefined;
    context.on('internal/service', (name) => {
      if (requiredServiceNames.has(name) && context.get(name) === undefined) {
        disappearingServiceName ??= name;
        // Only end already-active Activations; an in-progress setup() still needs context.own() for rollback.
        if (this.#currentActivation === activation && this.#currentDeactivation) activation.end();
        activation.controller.abort();
      }
    });

    const abortBeforePublish = async (withdrawals: OwnedResourceDisposer[] = []): Promise<OwnedResourceDisposer> => {
      const withdrawalErrors: unknown[] = [];
      if (withdrawals.length > 0) {
        // Initiate withdrawals synchronously in reverse order so just-published
        // services cannot activate downstream consumers on the microtask queue.
        const pendingWithdrawals = withdrawals.reverse().map((withdraw) => {
          try {
            return Promise.resolve(withdraw()).catch((error: unknown) => {
              collectCleanupError(withdrawalErrors, error);
            });
          } catch (error) {
            collectCleanupError(withdrawalErrors, error);
            return Promise.resolve();
          }
        });
        await Promise.all(pendingWithdrawals);
      }
      try {
        await activation.dispose(this.#disposeRequested ? 'installation-disposed' : 'dependency-lost');
      } catch (cleanupError) {
        if (!this.#disposeRequested) {
          collectCleanupError(withdrawalErrors, cleanupError);
        }
        // Terminal dispose() reads the Activation's cached cleanup rejection.
      }
      if (withdrawalErrors.length > 0) {
        if (!this.#disposeRequested) {
          const combined =
            withdrawalErrors.length === 1 && withdrawalErrors[0] instanceof AggregateError
              ? withdrawalErrors[0]
              : new AggregateError(withdrawalErrors, 'Plugin resource cleanup failed.');
          this.#failDependencyCleanup(activation, disappearingServiceName, combined);
          return async () => {};
        }
        this.#cleanupErrors.push(...withdrawalErrors);
      }
      if (!this.#disposeRequested) {
        if (this.#currentActivation === activation) this.#currentActivation = undefined;
        this.#setPendingSnapshotIfChanged(this.getMissing());
      }
      return async () => {};
    };

    activationDiagnostics.emit({
      name: runtimeDiagnosticEvents.activationStarted,
      level: 'debug',
    });
    if (activation.controller.signal.aborted || this.#disposeRequested || this.getMissing().length > 0) {
      return abortBeforePublish();
    }

    let providedServices: BoundServices<ServiceBindings>;
    try {
      providedServices = await activation.run(context);
    } catch (error) {
      // An aborted signal alone does not make an arbitrary business failure a
      // cancellation. Only an explicit abort error may return to pending.
      if (
        activation.controller.signal.aborted &&
        (this.#disposeRequested || this.getMissing().length > 0) &&
        isCancellationError(error, activation.controller.signal)
      ) {
        return abortBeforePublish();
      }
      try {
        await activation.dispose('setup-failed');
      } catch {
        // Preserve the setup error here; Installation.dispose() exposes the
        // cached cleanup AggregateError without asking Cordis to retain it.
      }
      this.#fail(error, 'setup');
      throw error;
    }

    if (activation.controller.signal.aborted || this.#disposeRequested) {
      return abortBeforePublish();
    }

    const withdrawals = activation.publishProvidedServices(
      providedServices,
      () => this.#disposeRequested || activation.controller.signal.aborted,
    );
    if (this.#disposeRequested || activation.controller.signal.aborted) {
      return abortBeforePublish(withdrawals);
    }
    void Promise.resolve()
      .then(() => Promise.resolve(this.#fiber!))
      .then(() => {
        if (
          this.#currentActivation === activation &&
          !activation.controller.signal.aborted &&
          !this.#disposeRequested &&
          !this.#failed
        ) {
          this.#setSnapshot(Object.freeze({ status: 'active' }), undefined, () => {
            this.#resolveWaiters();
          });
        }
      })
      .catch((error: unknown) => {
        if (this.#disposeRequested || this.#failed) return;
        this.#fail(error, 'activation');
      });

    let deactivation: Promise<void> | undefined;
    const deactivate = () => {
      deactivation ??= (async () => {
        activation.end();
        activation.controller.abort();
        const dependencyDriven =
          !this.#disposeRequested && (disappearingServiceName !== undefined || this.getMissing().length > 0);
        if (dependencyDriven && !this.#failed) {
          // Stop advertising stale Service references before asynchronous
          // cleanup begins; cleanup may later move this pending state to failed.
          this.#setPendingSnapshotIfChanged(this.getMissing());
        }
        const errors: unknown[] = [];
        for (const withdraw of withdrawals.reverse()) {
          try {
            await withdraw();
          } catch (error) {
            collectCleanupError(errors, error);
          }
        }
        try {
          await activation.dispose(
            this.#disposeRequested ? 'installation-disposed' : dependencyDriven ? 'dependency-lost' : 'setup-completed',
          );
        } catch (error) {
          collectCleanupError(errors, error);
        }
        if (this.#currentActivation === activation) {
          this.#currentActivation = undefined;
          this.#currentDeactivation = undefined;
        }
        if (!this.#disposeRequested && !this.#failed && errors.length === 0) {
          this.#setPendingSnapshotIfChanged(this.getMissing());
        }
        if (errors.length) {
          const error = new AggregateError(errors, 'Plugin resource cleanup failed.');
          if (!this.#disposeRequested && dependencyDriven) {
            this.#failDependencyCleanup(activation, disappearingServiceName, error);
            return;
          }
          this.#cleanupErrors.push(...errors);
          if (!this.#disposeRequested) {
            this.#fail(error, 'cleanup');
            throw error;
          }
          // Terminal dispose() exposes these cached errors after Cordis settles.
        }
      })();
      return deactivation;
    };
    this.#currentDeactivation = deactivate;
    return deactivate;
  }

  dispose(): Promise<void> {
    if (!this.#disposal) {
      let completeDisposal!: () => void;
      let failDisposal!: (error: unknown) => void;
      // Cache before abort listeners can synchronously re-enter dispose().
      this.#disposal = new Promise<void>((resolve, reject) => {
        completeDisposal = resolve;
        failDisposal = reject;
      });
      this.#disposeRequested = true;
      this.#rejectWaiters(this.#disposedError());
      // Only end already-active Activations; an in-progress setup() still needs context.own() for rollback.
      if (this.#currentDeactivation) this.#currentActivation?.end();
      this.#currentActivation?.controller.abort();
      const deactivation = this.#currentDeactivation?.();
      if (deactivation) {
        void Promise.resolve(deactivation).catch(() => {
          // The cached error is exposed after Cordis settles the Fiber below.
        });
      }
      void Promise.resolve()
        .then(() => this.#fiber!.dispose())
        .then(async () => {
          try {
            await this.#currentActivation?.dispose('installation-disposed');
          } catch (error) {
            collectCleanupError(this.#cleanupErrors, error);
          }
          if (this.#cleanupErrors.length) {
            throw new AggregateError(this.#cleanupErrors, 'Plugin resource cleanup failed.');
          }
        })
        .then(
          () => {
            this.onDisposed();
            this.#setSnapshot(Object.freeze({ status: 'disposed' }));
          },
          (error: unknown) => {
            this.onDisposed();
            this.#setSnapshot(Object.freeze({ status: 'disposed' }));
            let failure = error;
            let diagnosticError: UndiagnosedError;
            try {
              diagnosticError = this.diagnostics.findUndiagnosedError(error);
            } catch (inspectionFailure) {
              failure = new AggregateError([error, inspectionFailure], 'Plugin cleanup diagnostics failed.');
              diagnosticError = { found: true, error: failure };
            }
            if (diagnosticError.found) {
              this.diagnostics.diagnostics.emit({
                name: runtimeDiagnosticEvents.installationDisposeFailed,
                level: 'error',
                attributes: { phase: 'cleanup' },
                error: diagnosticError.error,
              });
            }
            throw failure;
          },
        )
        .then(completeDisposal, failDisposal);
    }
    return this.#disposal;
  }

  #setPendingSnapshotIfChanged(missing: readonly ServiceTokenBase[]): void {
    if (
      this.#snapshot.status === 'pending' &&
      this.#snapshot.missing.length === missing.length &&
      this.#snapshot.missing.every((token, index) => token === missing[index])
    ) {
      return;
    }
    this.#setSnapshot(createPendingSnapshot(missing));
  }

  #setSnapshot(snapshot: InstallationSnapshot, failurePhase?: FailurePhase, beforeNotify?: () => void): void {
    if (this.#snapshot === snapshot) return;
    const previousStatus = this.#snapshot.status;
    this.#snapshot = snapshot;
    const isOuter = !this.#notifying;
    if (isOuter) {
      this.#notifying = true;
    } else {
      this.#notifyPending = true;
    }
    try {
      beforeNotify?.();
      this.#emitStatusChanged(previousStatus, snapshot, failurePhase);
      if (!isOuter) return;
      do {
        this.#notifyPending = false;
        for (const registration of Array.from(this.#listeners)) {
          if (!registration.active) continue;
          const deliveredSnapshot = this.#snapshot;
          if (registration.notifiedSnapshot === deliveredSnapshot) continue;
          registration.notifiedSnapshot = deliveredSnapshot;
          try {
            registration.listener();
          } catch (error) {
            this.diagnostics.diagnostics.reportFault(error, {
              name: runtimeDiagnosticEvents.installationSubscriberFault,
              attributes: { status: deliveredSnapshot.status },
            });
          }
        }
      } while (this.#notifyPending);
    } finally {
      if (isOuter) {
        this.#notifyPending = false;
        this.#notifying = false;
      }
    }
  }

  #emitStatusChanged(
    from: InstallationSnapshot['status'] | 'none',
    snapshot: InstallationSnapshot,
    failurePhase?: FailurePhase,
  ): void {
    this.diagnostics.diagnostics.emit({
      name: runtimeDiagnosticEvents.installationStatusChanged,
      level: snapshot.status === 'failed' ? 'error' : 'debug',
      attributes: {
        from,
        to: snapshot.status,
        ...(snapshot.status === 'pending'
          ? { missingServiceNames: snapshot.missing.map((service) => service.name).sort() }
          : {}),
        ...(snapshot.status === 'failed' && failurePhase ? { phase: failurePhase } : {}),
      },
      ...(snapshot.status === 'failed' ? { error: snapshot.error } : {}),
    });
  }

  #resolveWaiters(): void {
    if (this.#waiters.size === 0) return;
    const waiters = Array.from(this.#waiters);
    this.#waiters.clear();
    for (const waiter of waiters) {
      waiter.settleResolve();
    }
  }

  #rejectWaiters(error: unknown): void {
    if (this.#waiters.size === 0) return;
    const waiters = Array.from(this.#waiters);
    this.#waiters.clear();
    for (const waiter of waiters) {
      waiter.settleReject(error);
    }
  }

  #failDependencyCleanup(
    activation: PluginActivation<unknown, ServiceBindings, ServiceBindings>,
    disappearingServiceName: string | undefined,
    error: unknown,
  ): void {
    const aggregate =
      error instanceof AggregateError ? error : new AggregateError([error], 'Plugin resource cleanup failed.');
    if (this.#currentActivation === activation) this.#currentActivation = undefined;
    this.#fail(aggregate, 'cleanup');
    const missingService = this.getMissing()[0];
    const serviceName = disappearingServiceName ?? (missingService ? getServiceName(missingService) : undefined);
    // Return dependency cleanup failures to the Service withdrawal that caused
    // them. Later Consumer/Host disposal must not report the same error again.
    if (serviceName) this.reportDependencyCleanupError(serviceName, aggregate);
  }

  #fail(error: unknown, phase: FailurePhase): void {
    this.#failed = true;
    this.#terminalError = error;
    this.#setSnapshot(Object.freeze({ status: 'failed', error }), phase, () => {
      this.#rejectWaiters(error);
    });
  }

  #disposedError(): PluginHostError {
    return new PluginHostError('INSTALLATION_DISPOSED', 'Plugin Installation has been disposed.');
  }
}

type FailurePhase = 'setup' | 'activation' | 'cleanup';

function createPendingSnapshot(missing: readonly ServiceTokenBase[]): PendingInstallationSnapshot {
  return Object.freeze({
    status: 'pending',
    missing: Object.freeze([...missing]),
  });
}

function getAbortReason(signal: AbortSignal): unknown {
  const reason = signal.reason;
  if (reason !== undefined) return reason;
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

function isCancellationError(error: unknown, signal: AbortSignal): boolean {
  if (error === signal.reason) return true;
  return error instanceof Error && error.name === 'AbortError';
}
