import { expect, test } from 'bun:test';

import type { DiagnosticEvent } from '@nodebraid/diagnostics';

import { createPluginHost, definePlugin, defineService, type PluginInstallation } from '../src';

test('rejects root installation when captureConfig disposes the Host during install', async () => {
  const token = defineService<string>('reentrant.root.capture-config');
  let setupCalls = 0;
  let hostDisposal: Promise<void> | undefined;
  const host = createPluginHost();

  const plugin = definePlugin<string, {}, { readonly svc: typeof token }>({
    name: 'root-capture-config-disposed',
    provides: { svc: token },
    captureConfig(config) {
      hostDisposal = host.dispose();
      return config;
    },
    setup() {
      setupCalls += 1;
      return { svc: 'leaked' };
    },
  });

  expect(() => host.install(plugin, 'cfg')).toThrow(
    expect.objectContaining({ domain: 'runtime.plugin-host', code: 'HOST_DISPOSED' }),
  );
  expect(hostDisposal).toBeDefined();
  await hostDisposal;
  await Promise.resolve();

  expect(setupCalls).toBe(0);
});

test('rejects root installation when diagnostics sink disposes the Host during install', async () => {
  const token = defineService<string>('reentrant.root.sink');
  const events: DiagnosticEvent[] = [];
  let setupCalls = 0;
  let resourceDisposed = false;
  let host!: ReturnType<typeof createPluginHost>;
  let hostDisposal: Promise<void> | undefined;

  host = createPluginHost({
    diagnostics: {
      sink(event) {
        events.push(event);
        if (event.name === 'nodebraid.runtime.installation.status.changed' && !hostDisposal) {
          hostDisposal = host.dispose();
        }
      },
    },
  });

  const plugin = definePlugin({
    name: 'root-sink-disposed',
    provides: { svc: token },
    setup(context) {
      setupCalls += 1;
      context.own(() => {
        resourceDisposed = true;
      });
      return { svc: 'leaked' };
    },
  });

  expect(() => host.install(plugin)).toThrow(
    expect.objectContaining({ domain: 'runtime.plugin-host', code: 'HOST_DISPOSED' }),
  );
  expect(hostDisposal).toBeDefined();
  await hostDisposal;
  await host.dispose();
  await Promise.resolve();

  expect(setupCalls).toBe(0);
  expect(resourceDisposed).toBe(false);
  expect(events.some((event) => event.name === 'nodebraid.runtime.activation.started')).toBeFalse();
});

test('rejects root installation when faultReporter disposes the Host during install', async () => {
  let setupCalls = 0;
  let host!: ReturnType<typeof createPluginHost>;
  let hostDisposal: Promise<void> | undefined;

  host = createPluginHost({
    diagnostics: {
      sink(event) {
        if (event.name === 'nodebraid.runtime.installation.status.changed' && !hostDisposal) {
          throw new Error('sink failed during initial status');
        }
      },
      faultReporter() {
        if (!hostDisposal) {
          hostDisposal = host.dispose();
        }
      },
    },
  });

  const plugin = definePlugin({
    name: 'root-fault-reporter-disposed',
    setup() {
      setupCalls += 1;
    },
  });

  expect(() => host.install(plugin)).toThrow(
    expect.objectContaining({ domain: 'runtime.plugin-host', code: 'HOST_DISPOSED' }),
  );
  expect(hostDisposal).toBeDefined();
  await hostDisposal;
  await host.dispose();
  await Promise.resolve();

  expect(setupCalls).toBe(0);
});

for (const parentProvidesService of [false, true] as const) {
  for (const trigger of ['captureConfig', 'sink', 'faultReporter'] as const) {
    test(`rejects Child installation when ${trigger} disposes an active parent (${parentProvidesService ? 'with' : 'without'} Provided Service)`, async () => {
      const parentToken = defineService<string>(`reentrant.parent.${parentProvidesService}.${trigger}`);
      const childToken = defineService<string>(`reentrant.child.${parentProvidesService}.${trigger}`);
      let childSetupCalls = 0;
      let parentInstallation!: PluginInstallation;
      let spawnChild!: () => PluginInstallation;
      let triggered = false;
      let parentDisposal: Promise<void> | undefined;

      const host = createPluginHost({
        diagnostics:
          trigger === 'sink'
            ? {
                sink(event) {
                  if (
                    !triggered &&
                    event.name === 'nodebraid.runtime.installation.status.changed' &&
                    event.scope.pluginName === 'reentrant-child'
                  ) {
                    triggered = true;
                    parentDisposal = parentInstallation.dispose();
                  }
                },
              }
            : trigger === 'faultReporter'
              ? {
                  sink(event) {
                    if (
                      !triggered &&
                      event.name === 'nodebraid.runtime.installation.status.changed' &&
                      event.scope.pluginName === 'reentrant-child'
                    ) {
                      throw new Error('child sink failed during initial status');
                    }
                  },
                  faultReporter() {
                    if (!triggered) {
                      triggered = true;
                      parentDisposal = parentInstallation.dispose();
                    }
                  },
                }
              : undefined,
      });

      const child = definePlugin<string, {}, { readonly svc: typeof childToken }>({
        name: 'reentrant-child',
        provides: { svc: childToken },
        captureConfig:
          trigger === 'captureConfig'
            ? (config) => {
                parentDisposal = parentInstallation.dispose();
                return config;
              }
            : undefined,
        setup() {
          childSetupCalls += 1;
          return { svc: 'leaked-child' };
        },
      });

      const parent = parentProvidesService
        ? definePlugin({
            name: 'reentrant-parent',
            provides: { parentSvc: parentToken },
            setup(context) {
              spawnChild = () => context.install(child, 'cfg');
              return { parentSvc: 'parent-service' };
            },
          })
        : definePlugin({
            name: 'reentrant-parent',
            setup(context) {
              spawnChild = () => context.install(child, 'cfg');
            },
          });

      try {
        parentInstallation = host.install(parent);
        await parentInstallation.whenActive();

        expect(() => spawnChild()).toThrow(
          expect.objectContaining({ domain: 'runtime.plugin-host', code: 'INSTALLATION_DISPOSED' }),
        );
        expect(parentDisposal).toBeDefined();
        await parentDisposal;
        await Promise.resolve();

        expect(parentInstallation.getSnapshot()).toEqual({ status: 'disposed' });
        expect(childSetupCalls).toBe(0);

        // The rejected Child must not leave its Provided Service Token reserved in PluginGraph.
        const replacement = host.install(
          definePlugin({
            name: 'replacement-provider',
            provides: { svc: childToken },
            setup() {
              return { svc: 'replacement' };
            },
          }),
        );
        await replacement.whenActive();
        expect(replacement.getSnapshot()).toEqual({ status: 'active' });
      } finally {
        await host.dispose();
      }
    });
  }
}

test('rejects Child installation when diagnostics sink disposes the Host during child install', async () => {
  const childToken = defineService<string>('reentrant.child.host-disposed');
  let childSetupCalls = 0;
  let spawnChild!: () => PluginInstallation;
  let host!: ReturnType<typeof createPluginHost>;
  let hostDisposal: Promise<void> | undefined;

  host = createPluginHost({
    diagnostics: {
      sink(event) {
        if (
          !hostDisposal &&
          event.name === 'nodebraid.runtime.installation.status.changed' &&
          event.scope.pluginName === 'child-host-disposed'
        ) {
          hostDisposal = host.dispose();
        }
      },
    },
  });

  const child = definePlugin({
    name: 'child-host-disposed',
    provides: { svc: childToken },
    setup() {
      childSetupCalls += 1;
      return { svc: 'leaked' };
    },
  });
  const parent = definePlugin({
    name: 'parent-host-disposed',
    setup(context) {
      spawnChild = () => context.install(child);
    },
  });

  const parentInstallation = host.install(parent);
  await parentInstallation.whenActive();

  expect(() => spawnChild()).toThrow(expect.objectContaining({ domain: 'runtime.plugin-host', code: 'HOST_DISPOSED' }));
  expect(hostDisposal).toBeDefined();
  await hostDisposal;
  await host.dispose();
  await Promise.resolve();

  expect(parentInstallation.getSnapshot()).toEqual({ status: 'disposed' });
  expect(childSetupCalls).toBe(0);
});

test('rejects Child installation when captureConfig triggers dependency loss on an active parent', async () => {
  const depToken = defineService<string>('reentrant.dep-loss.dep');
  const childToken = defineService<string>('reentrant.dep-loss.child');
  let childSetupCalls = 0;
  let spawnChild!: () => PluginInstallation;
  let depDisposal: Promise<void> | undefined;

  const host = createPluginHost();
  const depProvider = host.install(
    definePlugin({
      name: 'dep-provider',
      provides: { dep: depToken },
      setup() {
        return { dep: 'live' };
      },
    }),
  );
  const child = definePlugin({
    name: 'child-on-dep-loss',
    provides: { svc: childToken },
    captureConfig(config: unknown) {
      depDisposal = depProvider.dispose();
      return config;
    },
    setup() {
      childSetupCalls += 1;
      return { svc: 'leaked' };
    },
  });
  const parent = host.install(
    definePlugin({
      name: 'parent-consumer',
      requires: { dep: depToken },
      setup(context) {
        spawnChild = () => context.install(child);
      },
    }),
  );

  try {
    await Promise.all([depProvider.whenActive(), parent.whenActive()]);

    expect(() => spawnChild()).toThrow(
      expect.objectContaining({ domain: 'runtime.plugin-host', code: 'INSTALLATION_DISPOSED' }),
    );
    expect(depDisposal).toBeDefined();
    await depDisposal;
    await Promise.resolve();

    expect(parent.getSnapshot()).toEqual({ status: 'pending', missing: [depToken] });
    expect(childSetupCalls).toBe(0);

    const replacement = host.install(
      definePlugin({
        name: 'replacement-after-dep-loss',
        provides: { svc: childToken },
        setup() {
          return { svc: 'ok' };
        },
      }),
    );
    await replacement.whenActive();
    expect(replacement.getSnapshot()).toEqual({ status: 'active' });
  } finally {
    await host.dispose();
  }
});

test('keeps context.own() callable for rollback when dispose() aborts an in-progress setup()', async () => {
  let releaseAsyncResource!: () => void;
  let resourceRegistered = false;
  let resourceDisposed = false;
  const host = createPluginHost();

  const plugin = definePlugin({
    name: 'async-setup-rollback',
    async setup(context) {
      await new Promise<void>((resolve) => {
        releaseAsyncResource = resolve;
      });
      context.own(() => {
        resourceDisposed = true;
      });
      resourceRegistered = true;
    },
  });

  try {
    const installation = host.install(plugin);
    await Promise.resolve();
    const disposal = installation.dispose();
    releaseAsyncResource();
    await disposal;

    expect(resourceRegistered).toBe(true);
    expect(resourceDisposed).toBe(true);
    expect(installation.getSnapshot()).toEqual({ status: 'disposed' });
  } finally {
    await host.dispose();
  }
});

test('rejects context.install() when dispose() aborts an in-progress setup() while keeping context.own() callable', async () => {
  const childToken = defineService<string>('reentrant.aborted-setup.dispose.child');
  let releaseSetup!: () => void;
  let childSetupCalls = 0;
  let installError: unknown;
  let rollbackDisposed = false;
  const host = createPluginHost();

  const child = definePlugin({
    name: 'child-on-aborted-setup',
    provides: { svc: childToken },
    setup() {
      childSetupCalls += 1;
      return { svc: 'leaked' };
    },
  });
  const parent = definePlugin({
    name: 'parent-aborted-setup',
    async setup(context) {
      await new Promise<void>((resolve) => {
        releaseSetup = resolve;
      });
      try {
        context.install(child);
      } catch (error) {
        installError = error;
      }
      context.own(() => {
        rollbackDisposed = true;
      });
    },
  });

  try {
    const installation = host.install(parent);
    await Promise.resolve();
    const disposal = installation.dispose();
    releaseSetup();
    await disposal;

    expect(installError).toMatchObject({ domain: 'runtime.plugin-host', code: 'INSTALLATION_DISPOSED' });
    expect(childSetupCalls).toBe(0);
    expect(rollbackDisposed).toBe(true);

    const replacement = host.install(
      definePlugin({
        name: 'replacement-after-aborted-setup',
        provides: { svc: childToken },
        setup() {
          return { svc: 'ok' };
        },
      }),
    );
    await replacement.whenActive();
    expect(replacement.getSnapshot()).toEqual({ status: 'active' });
  } finally {
    await host.dispose();
  }
});

test('rejects context.install() when dependency loss aborts an in-progress setup()', async () => {
  const depToken = defineService<string>('reentrant.aborted-setup.dep');
  const childToken = defineService<string>('reentrant.aborted-setup.dep.child');
  let releaseSetup!: () => void;
  let childSetupCalls = 0;
  let installError: unknown;
  const host = createPluginHost();

  const depProvider = host.install(
    definePlugin({
      name: 'dep-provider-in-setup',
      provides: { dep: depToken },
      setup() {
        return { dep: 'live' };
      },
    }),
  );
  const child = definePlugin({
    name: 'child-on-dep-loss-in-setup',
    provides: { svc: childToken },
    setup() {
      childSetupCalls += 1;
      return { svc: 'leaked' };
    },
  });
  const parent = host.install(
    definePlugin({
      name: 'parent-dep-loss-in-setup',
      requires: { dep: depToken },
      async setup(context) {
        await new Promise<void>((resolve) => {
          releaseSetup = resolve;
        });
        try {
          context.install(child);
        } catch (error) {
          installError = error;
        }
      },
    }),
  );

  try {
    await depProvider.whenActive();
    await Promise.resolve();
    const depDisposal = depProvider.dispose();
    releaseSetup();
    await depDisposal;

    expect(installError).toMatchObject({ domain: 'runtime.plugin-host', code: 'INSTALLATION_DISPOSED' });
    expect(childSetupCalls).toBe(0);
    expect(parent.getSnapshot()).toEqual({ status: 'pending', missing: [depToken] });
  } finally {
    await host.dispose();
  }
});

for (const trigger of ['captureConfig', 'sink', 'faultReporter'] as const) {
  test(`rejects Child installation when ${trigger} disposes an in-setup parent`, async () => {
    const childToken = defineService<string>(`reentrant.in-setup.${trigger}`);
    let parentInstallation!: PluginInstallation;
    let parentDisposal: Promise<void> | undefined;
    let installError: unknown;
    let childSetupCalls = 0;
    let triggered = false;

    const host = createPluginHost({
      diagnostics:
        trigger === 'captureConfig'
          ? undefined
          : {
              sink(event) {
                if (
                  !triggered &&
                  event.name === 'nodebraid.runtime.installation.status.changed' &&
                  event.scope.pluginName === 'in-setup-child'
                ) {
                  triggered = true;
                  if (trigger === 'sink') {
                    parentDisposal = parentInstallation.dispose();
                  } else {
                    throw new Error('trigger faultReporter');
                  }
                }
              },
              faultReporter:
                trigger === 'faultReporter'
                  ? () => {
                      if (!parentDisposal) {
                        parentDisposal = parentInstallation.dispose();
                      }
                    }
                  : undefined,
            },
    });

    const child = definePlugin({
      name: 'in-setup-child',
      provides: { svc: childToken },
      captureConfig:
        trigger === 'captureConfig'
          ? (config: unknown) => {
              parentDisposal = parentInstallation.dispose();
              return config;
            }
          : undefined,
      setup() {
        childSetupCalls += 1;
        return { svc: 'leaked' };
      },
    });

    parentInstallation = host.install(
      definePlugin({
        name: 'in-setup-parent',
        async setup(context) {
          try {
            context.install(child);
          } catch (error) {
            installError = error;
          }
          await Promise.resolve();
        },
      }),
    );

    try {
      await Promise.resolve();
      await Promise.resolve();
      expect(parentDisposal).toBeDefined();
      await parentDisposal;

      expect(installError).toMatchObject({ domain: 'runtime.plugin-host', code: 'INSTALLATION_DISPOSED' });
      expect(childSetupCalls).toBe(0);
      expect(parentInstallation.getSnapshot()).toEqual({ status: 'disposed' });

      const replacement = host.install(
        definePlugin({
          name: `replacement-in-setup-${trigger}`,
          provides: { svc: childToken },
          setup() {
            return { svc: 'ok' };
          },
        }),
      );
      await replacement.whenActive();
      expect(replacement.getSnapshot()).toEqual({ status: 'active' });
    } finally {
      await host.dispose();
    }
  });
}
