import { Context } from 'cordis';

import { collectCleanupError } from './cleanup-errors';
import { runtimeDiagnosticEvents } from './diagnostic-events';
import { HostDiagnostics } from './host-diagnostics';
import type { DependencyCleanupReporter, RuntimeContext, ServicePublisher } from './internal-contracts';
import { getInternalPlugin, type InternalPlugin } from './plugin-definition';
import { PluginGraph } from './plugin-graph';
import { CordisPluginInstallation } from './plugin-installation';
import type {
  InstallArguments,
  OwnedResourceDisposer,
  Plugin,
  PluginDefinition,
  PluginHost,
  PluginHostOptions,
  PluginInstallation,
} from './plugin-contracts';
import { PluginHostError } from './plugin-host-error';
import { getServiceName, type ServiceBindings } from './service-token';

interface CordisPluginCallback {
  (context: Context, installation: CordisPluginInstallation): Promise<OwnedResourceDisposer>;
  inject?: string[];
}

const cordisPlugins = new WeakMap<object, CordisPluginCallback>();

class CordisPluginHost implements PluginHost {
  readonly #context = new Context();
  readonly #diagnostics: HostDiagnostics;
  readonly #dependencyCleanupErrors = new Map<string, unknown[]>();
  // Register values on the Host context so a Provider Fiber owns one composite
  // deactivation. That composite can withdraw Services strictly in reverse
  // order instead of letting Cordis dispose independent provide effects in parallel.
  readonly #publishService: ServicePublisher = (name, value) => {
    const withdraw = this.#context.provide(name, value);
    let disposal: Promise<void> | undefined;
    return () => {
      disposal ??= (async () => {
        const errors: unknown[] = [];
        try {
          await withdraw();
        } catch (error) {
          collectCleanupError(errors, error);
        }
        const dependencyErrors = this.#dependencyCleanupErrors.get(name);
        this.#dependencyCleanupErrors.delete(name);
        if (dependencyErrors) errors.push(...dependencyErrors);
        if (errors.length) {
          throw new AggregateError(errors, 'Required Service cleanup failed.');
        }
      })();
      return disposal;
    };
  };
  readonly #reportDependencyCleanupError: DependencyCleanupReporter = (serviceName, error) => {
    const errors = this.#dependencyCleanupErrors.get(serviceName) ?? [];
    collectCleanupError(errors, error);
    this.#dependencyCleanupErrors.set(serviceName, errors);
  };
  readonly #rootInstallations = new Set<PluginInstallation>();
  readonly #graph = new PluginGraph();
  #closed = false;
  #disposal?: Promise<void>;

  constructor(options: PluginHostOptions = {}) {
    if (typeof options !== 'object' || options === null || Array.isArray(options)) {
      throw new PluginHostError('INVALID_DEFINITION', 'Plugin Host options must be an object.');
    }
    this.#diagnostics = new HostDiagnostics(options.diagnostics);
    this.#diagnostics.emit({
      name: runtimeDiagnosticEvents.hostCreated,
      level: 'info',
    });
  }

  install<Config, Requires extends ServiceBindings, Provides extends ServiceBindings>(
    plugin: Plugin<Config, Requires, Provides>,
    ...args: InstallArguments<Config>
  ): PluginInstallation {
    return this.#install(plugin, args, true);
  }

  #install<Config, Requires extends ServiceBindings, Provides extends ServiceBindings>(
    plugin: Plugin<Config, Requires, Provides>,
    args: InstallArguments<Config>,
    isRoot: boolean,
    assertParentActive?: () => void,
  ): PluginInstallation {
    if (this.#closed) {
      throw new PluginHostError('HOST_DISPOSED', 'Plugin Host is disposing or has been disposed.');
    }
    const internal = getInternalPlugin(plugin);
    if (!internal) {
      throw new PluginHostError('INVALID_DEFINITION', 'Plugin must be created with definePlugin().');
    }

    const definition = internal.definition as unknown as PluginDefinition<unknown, ServiceBindings, ServiceBindings>;
    const requires = definition.requires ?? {};
    const provides = definition.provides ?? {};
    const node = this.#graph.register(plugin.name, requires, provides);

    const requiredTokens = [...new Set(Object.values(requires))];
    const requiredServiceNames = new Set(requiredTokens.map(getServiceName));
    let disposeServiceListener: (() => void) | undefined;
    try {
      const getMissing = () => requiredTokens.filter((token) => this.#context.get(getServiceName(token)) === undefined);
      const config = definition.captureConfig ? definition.captureConfig(args[0]) : args[0];
      if (this.#closed) throw new PluginHostError('HOST_DISPOSED', 'Host disposed while capturing configuration.');
      assertParentActive?.();
      let installation: CordisPluginInstallation;
      installation = new CordisPluginInstallation(
        definition,
        config,
        this.#diagnostics.createInstallation(plugin.name),
        getMissing(),
        getMissing,
        (childPlugin, childArgs, assertChildParentActive) =>
          this.#install(childPlugin, childArgs, false, assertChildParentActive),
        () => this.#closed,
        this.#publishService,
        this.#reportDependencyCleanupError,
        () => {
          disposeServiceListener?.();
          disposeServiceListener = undefined;
          this.#rootInstallations.delete(installation);
          this.#graph.remove(node);
        },
      );
      if (this.#closed) throw new PluginHostError('HOST_DISPOSED', 'Host disposed while installing Plugin.');
      assertParentActive?.();
      if (requiredServiceNames.size > 0) {
        disposeServiceListener = this.#context.on('internal/service', (name) => {
          if (requiredServiceNames.has(name)) {
            installation.syncPendingMissing();
          }
        });
        installation.syncPendingMissing();
        if (this.#closed) throw new PluginHostError('HOST_DISPOSED', 'Host disposed while installing Plugin.');
        assertParentActive?.();
      }
      const fiber = this.#context.plugin(getCordisPlugin(internal), installation);
      installation.attachFiber(fiber);
      if (isRoot) this.#rootInstallations.add(installation);
      return installation;
    } catch (error) {
      disposeServiceListener?.();
      this.#graph.remove(node);
      throw error;
    }
  }

  dispose(): Promise<void> {
    if (!this.#disposal) {
      let completeDisposal!: () => void;
      let failDisposal!: (error: unknown) => void;
      // Cache before diagnostics or child abort listeners can re-enter dispose().
      this.#disposal = new Promise<void>((resolve, reject) => {
        completeDisposal = resolve;
        failDisposal = reject;
      });
      this.#closed = true;
      this.#diagnostics.emit({
        name: runtimeDiagnosticEvents.hostDisposing,
        level: 'debug',
      });
      void (async () => {
        const results = await Promise.allSettled(
          [...this.#rootInstallations].map((installation) => installation.dispose()),
        );
        const errors: unknown[] = [];
        for (const result of results) {
          if (result.status === 'fulfilled') continue;
          collectCleanupError(errors, result.reason);
        }
        if (errors.length) {
          throw new AggregateError(errors, 'Plugin Host cleanup failed.');
        }
        this.#diagnostics.emit({
          name: runtimeDiagnosticEvents.hostDisposed,
          level: 'info',
        });
      })().then(completeDisposal, failDisposal);
    }
    return this.#disposal;
  }
}

export function createPluginHost(options?: PluginHostOptions): PluginHost {
  return new CordisPluginHost(options);
}

function getCordisPlugin<Config, Requires extends ServiceBindings, Provides extends ServiceBindings>(
  internal: InternalPlugin<Config, Requires, Provides>,
): CordisPluginCallback {
  let plugin = cordisPlugins.get(internal);
  if (!plugin) {
    plugin = async (context, installation) => installation.activate(context as RuntimeContext);
    plugin.inject = [...new Set(Object.values(internal.definition.requires ?? {}).map(getServiceName))];
    cordisPlugins.set(internal, plugin);
  }
  return plugin;
}
