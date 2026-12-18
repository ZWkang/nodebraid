import { describe, expect, test } from 'bun:test';

import { kernelPlugin } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { SessionError, sessionPlugin, sessionService, type SessionConfig, type SessionService } from '../src';

describe('@nodebraid/plugin-session config and viewport constraints', () => {
  test('accepts empty config and explicit undefined optional fields with default viewport', async () => {
    for (const config of [
      undefined,
      {},
      { initialViewport: undefined, zoomLimits: undefined, translateExtent: undefined },
    ]) {
      const { host, session } = await activateSession(config);
      try {
        expect(session.getSnapshot().viewport).toEqual({ x: 0, y: 0, zoom: 1 });
        session.setViewport({ x: 5000, y: -5000, zoom: 25 });
        expect(session.getSnapshot().viewport).toEqual({ x: 5000, y: -5000, zoom: 25 });
      } finally {
        await host.dispose();
      }
    }
  });

  test('applies zoomLimits and translateExtent to initialViewport, default viewport, and setViewport', async () => {
    const clampedDefault = await activateSession({
      zoomLimits: { minZoom: 2, maxZoom: 4 },
      translateExtent: { minX: 50, minY: 25, maxX: 200, maxY: 150 },
    });
    try {
      expect(clampedDefault.session.getSnapshot().viewport).toEqual({ x: 50, y: 25, zoom: 2 });
    } finally {
      await clampedDefault.host.dispose();
    }

    const { host, session } = await activateSession({
      initialViewport: { x: 500, y: -500, zoom: 10 },
      zoomLimits: { minZoom: 0.5, maxZoom: 2 },
      translateExtent: { minX: -100, minY: -80, maxX: 100, maxY: 80 },
    });
    try {
      const initial = session.getSnapshot();
      expect(initial.viewport).toEqual({ x: 100, y: -80, zoom: 2 });
      expect(Object.isFrozen(initial.viewport)).toBeTrue();

      let notifications = 0;
      session.subscribe(() => {
        notifications += 1;
      });

      // Clamps to identical viewport -> preserves Snapshot identity and suppresses notification.
      session.setViewport({ x: 999, y: -999, zoom: 50 });
      expect(session.getSnapshot()).toBe(initial);
      expect(notifications).toBe(0);

      // Clamps lower bounds and normalizes -0.
      session.setViewport({ x: -300, y: -0, zoom: 0.1 });
      expect(session.getSnapshot().viewport).toEqual({ x: -100, y: 0, zoom: 0.5 });
      expect(Object.is(session.getSnapshot().viewport.y, 0)).toBeTrue();
      expect(notifications).toBe(1);

      // Raw invalid viewport is still rejected before clamping.
      expect(() => session.setViewport({ x: Number.NaN, y: 0, zoom: 1 })).toThrow(
        expect.objectContaining({ domain: 'plugin.session', code: 'INVALID_VIEWPORT' }),
      );
      expect(() => session.setViewport({ x: 0, y: 0, zoom: 0 })).toThrow(
        expect.objectContaining({ domain: 'plugin.session', code: 'INVALID_VIEWPORT' }),
      );
      expect(notifications).toBe(1);
    } finally {
      await host.dispose();
    }
  });

  test('rejects invalid config values and unknown keys with SessionError INVALID_CONFIG', async () => {
    const host = createPluginHost();
    const kernelInstallation = host.install(kernelPlugin);
    await kernelInstallation.whenActive();

    const invalidConfigs: unknown[] = [
      null,
      [],
      'bad',
      42,
      { unexpected: true },
      Object.defineProperty({}, 'hidden', { value: true, enumerable: false }),
      { [Symbol('unknown')]: true },
      {
        get initialViewport(): never {
          throw new Error('Unknown top-level field must be rejected before reading initialViewport.');
        },
        unexpected: true,
      },
      { initialViewport: null },
      { initialViewport: [] },
      { initialViewport: { x: 0, y: 0, zoom: 0 } },
      { initialViewport: { x: Number.NaN, y: 0, zoom: 1 } },
      { initialViewport: { x: 0, y: 0, zoom: 1, extra: true } },
      {
        initialViewport: {
          get x(): never {
            throw new Error('Unknown initialViewport field must be rejected before reading x.');
          },
          extra: true,
        },
      },
      { zoomLimits: null },
      { zoomLimits: [] },
      { zoomLimits: { minZoom: 0 } },
      { zoomLimits: { maxZoom: -1 } },
      { zoomLimits: { minZoom: 2, maxZoom: 1 } },
      { zoomLimits: { minZoom: 1, extra: true } },
      {
        zoomLimits: {
          get minZoom(): never {
            throw new Error('Unknown zoomLimits field must be rejected before reading minZoom.');
          },
          extra: true,
        },
      },
      { translateExtent: null },
      { translateExtent: [] },
      { translateExtent: { minX: 0, minY: 0, maxX: 10 } },
      { translateExtent: { minX: 10, minY: 0, maxX: 0, maxY: 10 } },
      { translateExtent: { minX: 0, minY: 10, maxX: 10, maxY: 0 } },
      { translateExtent: { minX: Number.POSITIVE_INFINITY, minY: 0, maxX: 10, maxY: 10 } },
      { translateExtent: { minX: 0, minY: 0, maxX: 10, maxY: 10, extra: true } },
      {
        translateExtent: {
          get minX(): never {
            throw new Error('Unknown translateExtent field must be rejected before reading minX.');
          },
          extra: true,
        },
      },
    ];

    try {
      for (const config of invalidConfigs) {
        const installation = host.install(sessionPlugin, config as never);
        const error = await installation.whenActive().catch((reason: unknown) => reason);
        expect(error).toBeInstanceOf(SessionError);
        expect(error).toMatchObject({ domain: 'plugin.session', code: 'INVALID_CONFIG' });
        expect(installation.getSnapshot()).toEqual({ status: 'failed', error });
        await installation.dispose();
      }
    } finally {
      await host.dispose();
    }
  });

  test.each(['enumerable', 'non-enumerable', 'inherited'] as const)(
    'captures %s config fields once at install and retains them across mutation and dependency recovery',
    async (kind) => {
      let maxZoomReads = 0;
      let currentMaxZoom = 2;
      const descriptor = {
        enumerable: kind === 'enumerable',
        get() {
          maxZoomReads += 1;
          return currentMaxZoom;
        },
      };
      const zoomLimits =
        kind === 'inherited'
          ? Object.create(Object.defineProperty({}, 'maxZoom', descriptor))
          : Object.defineProperty({}, 'maxZoom', descriptor);
      const config: SessionConfig = {
        initialViewport: { x: 10, y: 20, zoom: 5 },
        zoomLimits,
      };

      const host = createPluginHost();
      const firstKernel = host.install(kernelPlugin);
      const sessionInstallation = host.install(sessionPlugin, config);
      expect(maxZoomReads).toBe(1);
      currentMaxZoom = 0;

      let session!: SessionService;
      const consumer = host.install(
        definePlugin({
          requires: { session: sessionService },
          setup(context) {
            session = context.services.session;
          },
        }),
      );

      try {
        await Promise.all([firstKernel.whenActive(), sessionInstallation.whenActive(), consumer.whenActive()]);
        expect(session.getSnapshot().viewport).toEqual({ x: 10, y: 20, zoom: 2 });

        // Lose and restore Kernel Service: Session re-activates without re-reading caller config.
        await firstKernel.dispose();
        const secondKernel = host.install(kernelPlugin);
        await Promise.all([secondKernel.whenActive(), sessionInstallation.whenActive(), consumer.whenActive()]);
        expect(maxZoomReads).toBe(1);
        expect(session.getSnapshot().viewport).toEqual({ x: 10, y: 20, zoom: 2 });
        session.setViewport({ x: 0, y: 0, zoom: 10 });
        expect(session.getSnapshot().viewport).toEqual({ x: 0, y: 0, zoom: 2 });
      } finally {
        await host.dispose();
      }
    },
  );
});

async function activateSession(config?: SessionConfig): Promise<{
  readonly host: ReturnType<typeof createPluginHost>;
  readonly session: SessionService;
}> {
  let session!: SessionService;
  const host = createPluginHost();
  const consumer = definePlugin({
    requires: { session: sessionService },
    setup(context) {
      session = context.services.session;
    },
  });
  const installations = [
    host.install(kernelPlugin),
    config === undefined ? host.install(sessionPlugin) : host.install(sessionPlugin, config),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  return { host, session };
}
