import { expect, test } from 'bun:test';

import type { CanvasRenderer } from '@nodebraid/renderer-api';
import { createPluginHost, type Plugin } from '@nodebraid/runtime-cordis';

import {
  createBasicCanvasPlugin,
  createHistoryShortcutPlugin,
  type BasicCanvasPluginOptions,
  type CreateHistoryShortcutPluginOptions,
} from '../src';

test('Basic Canvas Composition preserves required Renderer config and provides no Service', () => {
  interface RequiredRendererConfig {
    readonly targetId: string;
  }

  const renderer = {} as CanvasRenderer;
  const historyShortcutOptions: CreateHistoryShortcutPluginOptions = {
    secondaryRedoShortcut: null,
  };
  const standaloneHistoryShortcuts: Plugin = createHistoryShortcutPlugin(historyShortcutOptions);
  void standaloneHistoryShortcuts;
  const options: BasicCanvasPluginOptions = {
    interaction: {
      mode: 'read-only',
      autoPan: { enabled: true, edgeMargin: 40, maxSpeed: 720 },
      boxSelection: { mode: 'directional', includeEdges: true },
    },
    history: {
      maxEntries: 100,
      now: () => 0,
      shouldCoalesce: ({ elapsedMs }) => elapsedMs <= 500,
    },
    session: {
      initialViewport: { x: 0, y: 0, zoom: 1 },
      zoomLimits: { minZoom: 0.25, maxZoom: 4 },
      translateExtent: { minX: -1000, minY: -1000, maxX: 1000, maxY: 1000 },
    },
    historyShortcuts: true,
  };
  const plugin = createBasicCanvasPlugin((_config: Readonly<RequiredRendererConfig>) => renderer, options);
  const host = createPluginHost();

  const typedPlugin: Plugin<RequiredRendererConfig> = plugin;
  void typedPlugin;
  expect(Object.keys(plugin.provides)).toEqual([]);
  host.install(plugin, { targetId: 'typed-target' });

  const verifyInvalidInstallations = () => {
    // @ts-expect-error Renderer configuration remains required.
    host.install(plugin);
    // @ts-expect-error Provider-specific configuration retains its exact type.
    host.install(plugin, { target: 'wrong-field' });
    // @ts-expect-error Invalid history option type is rejected.
    createBasicCanvasPlugin((_config: Readonly<RequiredRendererConfig>) => renderer, { history: { maxEntries: '10' } });
    createBasicCanvasPlugin((_config: Readonly<RequiredRendererConfig>) => renderer, {
      // @ts-expect-error Invalid session option type is rejected.
      session: { zoomLimits: { minZoom: '0.5' } },
    });
    createBasicCanvasPlugin((_config: Readonly<RequiredRendererConfig>) => renderer, {
      // @ts-expect-error Invalid interaction mode option type is rejected.
      interaction: { mode: 'readonly' },
    });
    createBasicCanvasPlugin((_config: Readonly<RequiredRendererConfig>) => renderer, {
      // @ts-expect-error Invalid interaction autoPan option type is rejected.
      interaction: { autoPan: { enabled: 'yes' } },
    });
    createBasicCanvasPlugin((_config: Readonly<RequiredRendererConfig>) => renderer, {
      // @ts-expect-error Invalid interaction boxSelection option type is rejected.
      interaction: { boxSelection: { mode: 'overlap' } },
    });
    createBasicCanvasPlugin((_config: Readonly<RequiredRendererConfig>) => renderer, {
      // @ts-expect-error Invalid historyShortcuts option type is rejected.
      historyShortcuts: 'yes',
    });
  };
  void verifyInvalidInstallations;
});
