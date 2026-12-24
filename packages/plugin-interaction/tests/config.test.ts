import { expect, test } from 'bun:test';

import { commandPlugin } from '@nodebraid/plugin-command';
import { kernelPlugin } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin } from '@nodebraid/plugin-session';
import type {
  CanvasRenderer,
  HitResult,
  RendererDocumentUpdate,
  RendererInputListener,
  ScreenPoint,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createPluginHost } from '@nodebraid/runtime-cordis';

import { interactionPlugin } from '../src';

test('Interaction accepts an explicit synchronous Connection materializer', async () => {
  const host = createPluginHost();
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => new ConfigRenderer())),
  ];
  const interaction = host.install(interactionPlugin, {
    connection: {
      materializeEdge({ source, target }) {
        return { id: 'connection' as never, type: 'flow', source, target, data: null };
      },
    },
  });

  await Promise.all([...installations, interaction].map((installation) => installation.whenActive()));
  expect(interaction.getSnapshot()).toEqual({ status: 'active' });
  await host.dispose();
});

test('Interaction accepts explicit disabled or positive-step gridSnap config', async () => {
  for (const gridSnap of [{ enabled: false }, { enabled: true, step: 16 }] as const) {
    const host = createPluginHost();
    const installations = [
      host.install(kernelPlugin),
      host.install(portPlugin),
      host.install(commandPlugin),
      host.install(sessionPlugin),
      host.install(createRendererPlugin(() => new ConfigRenderer())),
    ];
    const interaction = host.install(interactionPlugin, { gridSnap });
    await Promise.all([...installations, interaction].map((installation) => installation.whenActive()));
    expect(interaction.getSnapshot()).toEqual({ status: 'active' });
    await host.dispose();
  }
});

test('Interaction accepts explicit wheelMode, touchGestures, and mode config', async () => {
  for (const config of [
    { wheelMode: 'zoom' as const },
    { wheelMode: 'pan-and-pinch' as const },
    { touchGestures: false },
    { touchGestures: true },
    { wheelMode: 'pan-and-pinch' as const, touchGestures: true },
    { mode: 'edit' as const },
    { mode: 'read-only' as const },
    { autoPan: { enabled: false } },
    { autoPan: { enabled: false, edgeMargin: 24, maxSpeed: 500 } },
    { autoPan: { enabled: true } },
    { autoPan: { enabled: true, edgeMargin: 48, maxSpeed: 800 } },
    { boxSelection: {} },
    { boxSelection: { mode: 'intersect' as const } },
    { boxSelection: { mode: 'contain' as const } },
    { boxSelection: { mode: 'directional' as const, includeEdges: true } },
    { boxSelection: { includeEdges: false } },
    { keyboardNavigation: {} },
    { keyboardNavigation: { enabled: false } },
    { keyboardNavigation: { enabled: true, onActivate: () => undefined } },
    { zoomShortcuts: {} },
    { zoomShortcuts: { enabled: false } },
    { zoomShortcuts: { enabled: true, zoomStep: 1.5, fitPadding: 0 } },
    { zoomShortcuts: { enabled: true, zoomStep: 2, fitPadding: 64 } },
  ]) {
    const host = createPluginHost();
    const installations = [
      host.install(kernelPlugin),
      host.install(portPlugin),
      host.install(commandPlugin),
      host.install(sessionPlugin),
      host.install(createRendererPlugin(() => new ConfigRenderer())),
    ];
    const interaction = host.install(interactionPlugin, config);
    await Promise.all([...installations, interaction].map((installation) => installation.whenActive()));
    expect(interaction.getSnapshot()).toEqual({ status: 'active' });
    await host.dispose();
  }
});

test('Interaction rejects unknown config fields through Plugin installation', async () => {
  const host = createPluginHost();
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => new ConfigRenderer())),
  ];
  const interaction = host.install(interactionPlugin, { dragThreshold: 4, unexpected: true } as never);

  await Promise.all(installations.map((installation) => installation.whenActive()));
  await expect(interaction.whenActive()).rejects.toMatchObject({
    domain: 'interaction',
    code: 'INVALID_CONFIG',
  });
  await host.dispose();
});

test('Interaction rejects malformed numeric config without coercion', async () => {
  const host = createPluginHost();
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => new ConfigRenderer())),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));

  const invalidConfigs = [
    null,
    { dragThreshold: -1 },
    { dragThreshold: Number.NaN },
    { wheelZoomSensitivity: 0 },
    { wheelZoomSensitivity: Number.POSITIVE_INFINITY },
    { minZoom: 0 },
    { maxZoom: Number.POSITIVE_INFINITY },
    { minZoom: 2, maxZoom: 1 },
    { dragThreshold: '4' },
    { wheelMode: null },
    { wheelMode: 'pan' },
    { wheelMode: 1 },
    { touchGestures: null },
    { touchGestures: 'true' },
    { touchGestures: 1 },
    { connection: null },
    { connection: {} },
    { connection: { materializeEdge: 'not-a-function' } },
    { connection: { materializeEdge: () => undefined, unexpected: true } },
    {
      connection: {
        get materializeEdge() {
          return null;
        },
      },
    },
    {
      connection: {
        get materializeEdge(): never {
          throw new Error('Unknown Connection fields must be rejected before reading the materializer.');
        },
        unexpected: true,
      },
    },
    { gridSnap: null },
    { gridSnap: [] },
    { gridSnap: {} },
    { gridSnap: { enabled: 'true', step: 16 } },
    { gridSnap: { enabled: false, step: 16 } },
    { gridSnap: { enabled: false, unexpected: true } },
    { gridSnap: { enabled: true } },
    { gridSnap: { enabled: true, step: 0 } },
    { gridSnap: { enabled: true, step: -8 } },
    { gridSnap: { enabled: true, step: Number.NaN } },
    { gridSnap: { enabled: true, step: Number.POSITIVE_INFINITY } },
    { gridSnap: { enabled: true, step: '16' } },
    { gridSnap: { enabled: true, step: 16, unexpected: true } },
    {
      gridSnap: {
        get enabled(): never {
          throw new Error('Unknown Grid Snap fields must be rejected before reading enabled.');
        },
        unexpected: true,
      },
    },
    { mode: 'readonly' },
    { mode: '' },
    { mode: null },
    { mode: true },
    { autoPan: null },
    { autoPan: [] },
    { autoPan: {} },
    { autoPan: { enabled: 'true' } },
    { autoPan: { enabled: true, edgeMargin: 0 } },
    { autoPan: { enabled: true, edgeMargin: -10 } },
    { autoPan: { enabled: true, edgeMargin: Number.NaN } },
    { autoPan: { enabled: true, edgeMargin: Number.POSITIVE_INFINITY } },
    { autoPan: { enabled: true, edgeMargin: '36' } },
    { autoPan: { enabled: false, edgeMargin: -1 } },
    { autoPan: { enabled: true, maxSpeed: 0 } },
    { autoPan: { enabled: true, maxSpeed: -100 } },
    { autoPan: { enabled: true, maxSpeed: Number.NaN } },
    { autoPan: { enabled: true, maxSpeed: Number.POSITIVE_INFINITY } },
    { autoPan: { enabled: true, maxSpeed: '640' } },
    { autoPan: { enabled: false, maxSpeed: 0 } },
    { autoPan: { enabled: true, unexpected: true } },
    { autoPan: { enabled: true, [Symbol('extra')]: true } },
    {
      autoPan: {
        get enabled(): never {
          throw new Error('Unknown autoPan fields must be rejected before reading enabled.');
        },
        unexpected: true,
      },
    },
    { boxSelection: null },
    { boxSelection: [] },
    { boxSelection: { mode: 'overlap' } },
    { boxSelection: { mode: null } },
    { boxSelection: { mode: 1 } },
    { boxSelection: { includeEdges: 'true' } },
    { boxSelection: { includeEdges: null } },
    { boxSelection: { includeEdges: 1 } },
    { boxSelection: { mode: 'contain', unexpected: true } },
    { boxSelection: { mode: 'contain', [Symbol('extra')]: true } },
    {
      boxSelection: {
        get mode(): never {
          throw new Error('Unknown boxSelection fields must be rejected before reading mode.');
        },
        unexpected: true,
      },
    },
    { keyboardNavigation: null },
    { keyboardNavigation: [] },
    { keyboardNavigation: { enabled: 'true' } },
    { keyboardNavigation: { onActivate: 'nope' } },
    { keyboardNavigation: { enabled: true, unexpected: true } },
    { keyboardNavigation: { enabled: true, [Symbol('extra')]: true } },
    {
      keyboardNavigation: {
        get enabled(): never {
          throw new Error('Unknown keyboardNavigation fields must be rejected before reading enabled.');
        },
        unexpected: true,
      },
    },
    { zoomShortcuts: null },
    { zoomShortcuts: [] },
    { zoomShortcuts: { enabled: 'true' } },
    { zoomShortcuts: { zoomStep: 1 } },
    { zoomShortcuts: { zoomStep: 0.5 } },
    { zoomShortcuts: { zoomStep: Number.NaN } },
    { zoomShortcuts: { zoomStep: Number.POSITIVE_INFINITY } },
    { zoomShortcuts: { zoomStep: '1.25' } },
    { zoomShortcuts: { fitPadding: -1 } },
    { zoomShortcuts: { fitPadding: Number.NaN } },
    { zoomShortcuts: { fitPadding: Number.POSITIVE_INFINITY } },
    { zoomShortcuts: { fitPadding: '48' } },
    { zoomShortcuts: { enabled: true, unexpected: true } },
    { zoomShortcuts: { enabled: true, [Symbol('extra')]: true } },
    {
      zoomShortcuts: {
        get enabled(): never {
          throw new Error('Unknown zoomShortcuts fields must be rejected before reading enabled.');
        },
        unexpected: true,
      },
    },
  ];
  for (const config of invalidConfigs) {
    const interaction = host.install(interactionPlugin, config as never);
    await expect(interaction.whenActive()).rejects.toMatchObject({
      domain: 'interaction',
      code: 'INVALID_CONFIG',
    });
    await interaction.dispose();
  }

  await host.dispose();
});

test('Interaction revalidates the materializer on recovery and preserves its read failure', async () => {
  const host = createPluginHost();
  const originalError = new Error('recovered Connection materializer read failed');
  let reads = 0;
  const renderer = host.install(createRendererPlugin(() => new ConfigRenderer()));
  const interaction = host.install(interactionPlugin, {
    connection: {
      get materializeEdge() {
        reads += 1;
        if (reads === 1) {
          return () => {
            throw new Error('Connection materialization is not requested by this recovery test.');
          };
        }
        throw originalError;
      },
    },
  });
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    renderer,
    interaction,
  ];

  try {
    await Promise.all(installations.map((installation) => installation.whenActive()));
    expect(reads).toBe(1);
    await renderer.dispose();
    expect(interaction.getSnapshot().status).toBe('pending');
    const replacement = host.install(createRendererPlugin(() => new ConfigRenderer()));
    await replacement.whenActive();
    const error = await interaction.whenActive().catch((reason: unknown) => reason);
    expect(error).toBe(originalError);
    expect(reads).toBe(2);
    expect(interaction.getSnapshot()).toEqual({ status: 'failed', error: originalError });
  } finally {
    await host.dispose();
  }
});

test('independent installations capture the rule once and retain it through dependency recovery', async () => {
  let reads = 0;
  const config = {
    get connectionRule() {
      reads++;
      return () => ({ type: 'allow' as const });
    },
  };
  for (const expected of [1, 2]) {
    const host = createPluginHost();
    try {
      const interaction = host.install(interactionPlugin, config);
      expect(reads).toBe(expected);
      const renderer = host.install(createRendererPlugin(() => new ConfigRenderer()));
      await Promise.all(
        [
          host.install(kernelPlugin),
          host.install(commandPlugin),
          host.install(sessionPlugin),
          host.install(portPlugin),
          renderer,
          interaction,
        ].map((i) => i.whenActive()),
      );
      await renderer.dispose();
      expect(interaction.getSnapshot().status).toBe('pending');
      await host.install(createRendererPlugin(() => new ConfigRenderer())).whenActive();
      await interaction.whenActive();
      expect(reads).toBe(expected);
    } finally {
      await host.dispose();
    }
  }
});

class ConfigRenderer implements CanvasRenderer {
  updateDocument(_update: RendererDocumentUpdate): void {}
  updateSession(_snapshot: SessionSnapshot): void {}
  updateInteraction(): void {}
  getProjectionSnapshot() {
    return {
      viewport: { x: 0, y: 0, zoom: 1 },
      targetSize: { width: 800, height: 600 },
      visibleWorldRect: { x: 0, y: 0, width: 800, height: 600 },
      documentRevision: 0,
      interactive: false,
    };
  }
  subscribeProjection(): () => void {
    return () => {};
  }
  resolveOverlayGeometry() {
    return null;
  }
  subscribeInput(_listener: RendererInputListener): () => void {
    return () => {};
  }
  hitTest(_point: ScreenPoint): HitResult | null {
    return null;
  }
  capturePointer(_pointerId: number): void {}
  releasePointer(_pointerId: number): void {}
  focus(): void {}
  dispose(): Promise<void> {
    return Promise.resolve();
  }
}
