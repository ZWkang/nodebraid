import { commandPlugin } from '@nodebraid/plugin-command';
import { historyPlugin, type HistoryConfig } from '@nodebraid/plugin-history';
import { interactionPlugin, type InteractionConfig } from '@nodebraid/plugin-interaction';
import { kernelPlugin } from '@nodebraid/plugin-kernel';
import { nodeEditingPlugin } from '@nodebraid/plugin-node-editing';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin } from '@nodebraid/plugin-session';
import type { RendererFactory } from '@nodebraid/renderer-api';
import { definePlugin } from '@nodebraid/runtime-cordis';

export interface BasicCanvasPluginOptions {
  readonly interaction?: InteractionConfig;
  readonly history?: HistoryConfig;
}

export function createBasicCanvasPlugin<RendererConfig>(
  factory: RendererFactory<RendererConfig>,
  options?: BasicCanvasPluginOptions,
) {
  const rendererPlugin = createRendererPlugin(factory);
  const { interaction: interactionConfig, history: historyConfig } = resolveBasicCanvasOptions(options);
  return definePlugin<RendererConfig>({
    name: '@nodebraid/preset-basic',
    async setup(context, config) {
      const installations = [
        context.install(kernelPlugin),
        context.install(portPlugin),
        context.install(commandPlugin),
        context.install(nodeEditingPlugin),
        context.install(sessionPlugin),
        context.install(rendererPlugin, config),
        context.install(interactionPlugin, interactionConfig),
        context.install(historyPlugin, historyConfig),
      ];
      await Promise.all(installations.map((installation) => installation.whenActive()));
    },
  });
}

function resolveBasicCanvasOptions(options: BasicCanvasPluginOptions | undefined): {
  readonly interaction: InteractionConfig | undefined;
  readonly history: HistoryConfig | undefined;
} {
  if (options === undefined) return { interaction: undefined, history: undefined };
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Basic Canvas Plugin options must be an object.');
  }
  for (const key of Reflect.ownKeys(options)) {
    if (key !== 'interaction' && key !== 'history') {
      throw new TypeError('Basic Canvas Plugin options contain an unknown field.');
    }
  }
  return {
    interaction: snapshotInteractionConfig(options.interaction),
    history: snapshotHistoryConfig(options.history),
  };
}

function snapshotHistoryConfig(config: HistoryConfig | undefined): HistoryConfig | undefined {
  const input: unknown = config;
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) return config;
  for (const key of Reflect.ownKeys(input)) {
    if (key !== 'maxEntries' && key !== 'shouldCoalesce' && key !== 'now') {
      return Object.freeze({ [key]: undefined }) as unknown as HistoryConfig;
    }
  }
  const maxEntries: unknown = Reflect.get(input, 'maxEntries');
  const shouldCoalesce: unknown = Reflect.get(input, 'shouldCoalesce');
  const now: unknown = Reflect.get(input, 'now');
  return Object.freeze({
    maxEntries: maxEntries as HistoryConfig['maxEntries'],
    shouldCoalesce: shouldCoalesce as HistoryConfig['shouldCoalesce'],
    now: now as HistoryConfig['now'],
  });
}

function snapshotInteractionConfig(config: InteractionConfig | undefined): InteractionConfig | undefined {
  const input: unknown = config;
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) return config;
  const { connection, connectionRule, dragThreshold, gridSnap, wheelZoomSensitivity, minZoom, maxZoom, ...snapshot } =
    config as InteractionConfig;
  let ownedConnection = connection;
  if (connection !== undefined && connection !== null && typeof connection === 'object' && !Array.isArray(connection)) {
    const connectionValues = { ...connection };
    if (!Object.hasOwn(connectionValues, 'materializeEdge')) {
      connectionValues.materializeEdge = connection.materializeEdge;
    }
    ownedConnection = Object.freeze(connectionValues);
  }
  return Object.freeze({
    ...snapshot,
    connectionRule,
    dragThreshold,
    wheelZoomSensitivity,
    minZoom,
    maxZoom,
    connection: ownedConnection,
    gridSnap: snapshotGridSnap(gridSnap),
  });
}

function snapshotGridSnap(gridSnap: InteractionConfig['gridSnap']): InteractionConfig['gridSnap'] {
  const input: unknown = gridSnap;
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) return gridSnap;
  let hasStep = false;
  for (const key of Reflect.ownKeys(input)) {
    if (key === 'step') hasStep = true;
    else if (key !== 'enabled') {
      return Object.freeze({ [key]: undefined }) as unknown as InteractionConfig['gridSnap'];
    }
  }
  const enabled: unknown = Reflect.get(input, 'enabled');
  if (enabled !== true) {
    const disabledSnapshot: Record<PropertyKey, unknown> = { enabled };
    if (hasStep) disabledSnapshot.step = undefined;
    return Object.freeze(disabledSnapshot) as unknown as InteractionConfig['gridSnap'];
  }
  const step: unknown = Reflect.get(input, 'step');
  return Object.freeze({ enabled: true, step }) as unknown as InteractionConfig['gridSnap'];
}
