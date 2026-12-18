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

const historyConfigFieldMap = {
  maxEntries: true,
  shouldCoalesce: true,
  shouldRecord: true,
  now: true,
} as const satisfies Record<keyof HistoryConfig, true>;

const historyConfigFields: ReadonlySet<PropertyKey> = new Set(Object.keys(historyConfigFieldMap));

function snapshotHistoryConfig(config: HistoryConfig | undefined): HistoryConfig | undefined {
  const input: unknown = config;
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) return config;
  for (const key of Reflect.ownKeys(input)) {
    if (!historyConfigFields.has(key)) {
      return Object.freeze({ [key]: undefined }) as unknown as HistoryConfig;
    }
  }
  const maxEntries: unknown = Reflect.get(input, 'maxEntries');
  const shouldCoalesce: unknown = Reflect.get(input, 'shouldCoalesce');
  const shouldRecord: unknown = Reflect.get(input, 'shouldRecord');
  const now: unknown = Reflect.get(input, 'now');
  return Object.freeze({
    maxEntries: maxEntries as HistoryConfig['maxEntries'],
    shouldCoalesce: shouldCoalesce as HistoryConfig['shouldCoalesce'],
    shouldRecord: shouldRecord as HistoryConfig['shouldRecord'],
    now: now as HistoryConfig['now'],
  });
}

const interactionConfigFieldMap = {
  dragThreshold: true,
  wheelZoomSensitivity: true,
  minZoom: true,
  maxZoom: true,
  connection: true,
  connectionRule: true,
  gridSnap: true,
} as const satisfies Record<keyof InteractionConfig, true>;

const interactionConfigFields = new Set<PropertyKey>(Object.keys(interactionConfigFieldMap));

function snapshotInteractionConfig(config: InteractionConfig | undefined): InteractionConfig | undefined {
  const input: unknown = config;
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) return config;
  for (const key of Reflect.ownKeys(input)) {
    if (!interactionConfigFields.has(key)) {
      return Object.freeze({ [key]: undefined }) as unknown as InteractionConfig;
    }
  }
  const connection = Reflect.get(input, 'connection') as InteractionConfig['connection'];
  const connectionRule = Reflect.get(input, 'connectionRule') as InteractionConfig['connectionRule'];
  const dragThreshold = Reflect.get(input, 'dragThreshold') as InteractionConfig['dragThreshold'];
  const gridSnap = Reflect.get(input, 'gridSnap') as InteractionConfig['gridSnap'];
  const wheelZoomSensitivity = Reflect.get(input, 'wheelZoomSensitivity') as InteractionConfig['wheelZoomSensitivity'];
  const minZoom = Reflect.get(input, 'minZoom') as InteractionConfig['minZoom'];
  const maxZoom = Reflect.get(input, 'maxZoom') as InteractionConfig['maxZoom'];
  return Object.freeze({
    connectionRule,
    dragThreshold,
    wheelZoomSensitivity,
    minZoom,
    maxZoom,
    connection: snapshotConnectionConfig(connection),
    gridSnap: snapshotGridSnap(gridSnap),
  });
}

function snapshotConnectionConfig(connection: InteractionConfig['connection']): InteractionConfig['connection'] {
  const input: unknown = connection;
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) return connection;
  for (const key of Reflect.ownKeys(input)) {
    if (key !== 'materializeEdge') {
      return Object.freeze({ [key]: undefined }) as unknown as InteractionConfig['connection'];
    }
  }
  const materializeEdge: unknown = Reflect.get(input, 'materializeEdge');
  return Object.freeze({
    materializeEdge: materializeEdge as NonNullable<InteractionConfig['connection']>['materializeEdge'],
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
