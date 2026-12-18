import { expect, test } from 'bun:test';

import { SessionError, sessionService, type SessionConfig, type SessionService } from '@nodebraid/plugin-session';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createBasicCanvasPlugin } from '../src';
import { TestCanvasRenderer } from './test-renderer';

test('Composition forwards optional session config to sessionPlugin', async () => {
  const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), {
    session: {
      initialViewport: { x: 400, y: -400, zoom: 5 },
      zoomLimits: { minZoom: 0.5, maxZoom: 2 },
      translateExtent: { minX: -120, minY: -80, maxX: 120, maxY: 80 },
    },
  });
  const host = createPluginHost();
  let session!: SessionService;
  const consumer = host.install(
    definePlugin({
      requires: { session: sessionService },
      setup(context) {
        session = context.services.session;
      },
    }),
  );
  const composition = host.install(plugin);

  try {
    await Promise.all([composition.whenActive(), consumer.whenActive()]);
    expect(session.getSnapshot().viewport).toEqual({ x: 120, y: -80, zoom: 2 });

    session.setViewport({ x: -300, y: 200, zoom: 0.1 });
    expect(session.getSnapshot().viewport).toEqual({ x: -120, y: 80, zoom: 0.5 });
  } finally {
    await host.dispose();
  }
});

test('invalid Session options fail the Composition with the original SessionError', async () => {
  const invalidCases: unknown[] = [
    null,
    [],
    { zoomLimits: { minZoom: 2, maxZoom: 1 } },
    { translateExtent: { minX: 10, minY: 0, maxX: 0, maxY: 10 } },
    { initialViewport: { x: 0, y: 0, zoom: 0 } },
    { zoomLimits: { minZoom: 0.5 }, unexpected: true },
    Object.defineProperty({ zoomLimits: { minZoom: 0.5 } }, 'hidden', { value: true, enumerable: false }),
    {
      get zoomLimits(): never {
        throw new Error('Unknown Session field must be rejected before reading zoomLimits.');
      },
      unexpected: true,
    },
    {
      zoomLimits: {
        get minZoom(): never {
          throw new Error('Unknown zoomLimits field must be rejected before reading minZoom.');
        },
        unexpected: true,
      },
    },
  ];
  for (const session of invalidCases) {
    const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), { session: session as SessionConfig });
    const host = createPluginHost();
    const composition = host.install(plugin);
    try {
      const error = await composition.whenActive().catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(SessionError);
      expect(error).toMatchObject({ domain: 'plugin.session', code: 'INVALID_CONFIG' });
      expect(composition.getSnapshot()).toEqual({ status: 'failed', error });
    } finally {
      await host.dispose();
    }
  }
});

test.each(['enumerable', 'non-enumerable', 'inherited'] as const)(
  'Composition captures %s Session options once at creation across mutation and fresh Hosts',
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
    const session: SessionConfig = { zoomLimits };

    const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), { session });
    expect(maxZoomReads).toBe(1);
    currentMaxZoom = 0;

    for (let generation = 0; generation < 2; generation += 1) {
      const host = createPluginHost();
      let sessionSvc!: SessionService;
      const composition = host.install(plugin);
      const consumer = host.install(
        definePlugin({
          requires: { session: sessionService },
          setup(context) {
            sessionSvc = context.services.session;
          },
        }),
      );
      try {
        await Promise.all([composition.whenActive(), consumer.whenActive()]);
        sessionSvc.setViewport({ x: 0, y: 0, zoom: 10 });
        expect(sessionSvc.getSnapshot().viewport).toEqual({ x: 0, y: 0, zoom: 2 });
      } finally {
        await host.dispose();
      }
    }
    expect(maxZoomReads).toBe(1);
  },
);

test('Composition preserves original getter failure when reading Session options', () => {
  const original = new Error('session getter failed');
  let caught: unknown;
  try {
    createBasicCanvasPlugin(() => new TestCanvasRenderer(), {
      session: {
        get zoomLimits(): never {
          throw original;
        },
      },
    });
  } catch (error) {
    caught = error;
  }
  expect(caught).toBe(original);
});
