import type { PluginDiagnostics } from '@nodebraid/diagnostics';

import { runtimeDiagnosticEvents } from './diagnostic-events';
import type { ChildInstaller, RuntimeContext, ServicePublisher } from './internal-contracts';
import type { OwnedResourceDisposer, PluginDefinition } from './plugin-contracts';
import { PluginHostError } from './plugin-host-error';
import { validateProvidedServices } from './provided-services';
import { getServiceName, type BoundServices, type ServiceBindings } from './service-token';

export class PluginActivation<Config, Requires extends ServiceBindings, Provides extends ServiceBindings> {
  readonly controller = new AbortController();
  readonly resources: OwnedResourceDisposer[] = [];
  #disposal?: Promise<void>;
  #ended = false;

  constructor(
    private readonly definition: PluginDefinition<Config, Requires, Provides>,
    private readonly config: Config,
    private readonly installChild: ChildInstaller,
    private readonly isHostDisposing: () => boolean,
    private readonly publishService: ServicePublisher,
    private readonly diagnostics: PluginDiagnostics,
  ) {}

  async run(context: RuntimeContext): Promise<BoundServices<Provides>> {
    const services = Object.fromEntries(
      Object.entries(this.definition.requires ?? {}).map(([binding, token]) => [
        binding,
        context.get(getServiceName(token)),
      ]),
    ) as BoundServices<Requires>;
    const result = await this.definition.setup(
      {
        diagnostics: this.diagnostics,
        signal: this.controller.signal,
        isHostDisposing: this.isHostDisposing,
        services: Object.freeze(services),
        own: (dispose) => {
          this.#assertActive();
          this.resources.push(dispose);
        },
        install: (plugin, ...args) => {
          this.#assertInstallable();
          // A Child uses the Host installer, so it joins the same Plugin
          // Graph, while this resource entry binds it to the parent lifetime.
          const child = this.installChild(plugin, args, () => this.#assertInstallable());
          this.resources.push(() => child.dispose());
          return child;
        },
      },
      this.config,
    );
    // definePlugin() captures a Provided Binding record even when none was declared.
    return validateProvidedServices<Provides>(this.definition.name, this.definition.provides!, result);
  }

  end(): void {
    this.#ended = true;
  }

  dispose(reason: ActivationEndReason = 'installation-disposed'): Promise<void> {
    if (!this.#disposal) {
      this.#ended = true;
      this.controller.abort();
      this.#disposal = (async () => {
        try {
          const errors: unknown[] = [];
          for (const dispose of this.resources.splice(0).reverse()) {
            try {
              await dispose();
            } catch (error) {
              errors.push(error);
            }
          }
          if (errors.length) {
            throw new AggregateError(errors, 'Plugin resource cleanup failed.');
          }
        } finally {
          this.diagnostics.emit({
            name: runtimeDiagnosticEvents.activationEnded,
            level: 'debug',
            attributes: { reason },
          });
        }
      })();
    }
    return this.#disposal;
  }

  publishProvidedServices(services: BoundServices<Provides>, shouldStop?: () => boolean): OwnedResourceDisposer[] {
    const withdrawals: OwnedResourceDisposer[] = [];
    for (const [binding, token] of Object.entries(this.definition.provides ?? {})) {
      if (shouldStop?.()) break;
      withdrawals.push(this.publishService(getServiceName(token), services[binding]));
    }
    return withdrawals;
  }

  #assertActive(): void {
    if (this.#ended) {
      throw new PluginHostError('INSTALLATION_DISPOSED', 'Plugin Activation has ended.');
    }
  }

  #assertInstallable(): void {
    if (this.#ended || this.controller.signal.aborted) {
      throw new PluginHostError('INSTALLATION_DISPOSED', 'Plugin Activation has ended.');
    }
  }
}

export type ActivationEndReason = 'dependency-lost' | 'installation-disposed' | 'setup-failed' | 'setup-completed';
