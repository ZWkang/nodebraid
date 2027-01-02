import { commandPlugin } from '@nodebraid/plugin-command';
import { historyPlugin, type HistoryConfig } from '@nodebraid/plugin-history';
import {
  interactionPlugin,
  type AutoPanConfig,
  type BoxSelectionConfig,
  type InteractionConfig,
  type KeyboardNavigationConfig,
  type ZoomShortcutsConfig,
} from '@nodebraid/plugin-interaction';
import { kernelPlugin } from '@nodebraid/plugin-kernel';
import { nodeEditingPlugin } from '@nodebraid/plugin-node-editing';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import {
  sessionPlugin,
  type SessionConfig,
  type Viewport,
  type ViewportTranslateExtent,
  type ZoomLimits,
} from '@nodebraid/plugin-session';
import type { RendererFactory } from '@nodebraid/renderer-api';
import { definePlugin } from '@nodebraid/runtime-cordis';

import { createHistoryShortcutPlugin, type CreateHistoryShortcutPluginOptions } from './history-shortcut-plugin';

export interface BasicCanvasPluginOptions {
  readonly interaction?: InteractionConfig;
  readonly history?: HistoryConfig;
  readonly session?: SessionConfig;
  readonly historyShortcuts?: boolean | CreateHistoryShortcutPluginOptions;
}

export function createBasicCanvasPlugin<RendererConfig>(
  factory: RendererFactory<RendererConfig>,
  options?: BasicCanvasPluginOptions,
) {
  const rendererPlugin = createRendererPlugin(factory);
  const {
    interaction: interactionConfig,
    history: historyConfig,
    session: sessionConfig,
    historyShortcutPlugin,
  } = resolveBasicCanvasOptions(options);
  return definePlugin<RendererConfig>({
    name: '@nodebraid/preset-basic',
    async setup(context, config) {
      const installations = [
        context.install(kernelPlugin),
        context.install(portPlugin),
        context.install(commandPlugin),
        context.install(nodeEditingPlugin),
        context.install(sessionPlugin, sessionConfig),
        context.install(rendererPlugin, config),
        context.install(interactionPlugin, interactionConfig),
        context.install(historyPlugin, historyConfig),
        ...(historyShortcutPlugin ? [context.install(historyShortcutPlugin)] : []),
      ];
      await Promise.all(installations.map((installation) => installation.whenActive(context.signal)));
    },
  });
}

function resolveBasicCanvasOptions(options: BasicCanvasPluginOptions | undefined): {
  readonly interaction: InteractionConfig | undefined;
  readonly history: HistoryConfig | undefined;
  readonly session: SessionConfig | undefined;
  readonly historyShortcutPlugin: ReturnType<typeof createHistoryShortcutPlugin> | undefined;
} {
  if (options === undefined) {
    return { interaction: undefined, history: undefined, session: undefined, historyShortcutPlugin: undefined };
  }
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Basic Canvas Plugin options must be an object.');
  }
  for (const key of Reflect.ownKeys(options)) {
    if (key !== 'interaction' && key !== 'history' && key !== 'session' && key !== 'historyShortcuts') {
      throw new TypeError('Basic Canvas Plugin options contain an unknown field.');
    }
  }
  return {
    interaction: snapshotInteractionConfig(options.interaction),
    history: snapshotHistoryConfig(options.history),
    session: snapshotSessionConfig(options.session),
    historyShortcutPlugin: resolveHistoryShortcutPlugin(options.historyShortcuts),
  };
}

function resolveHistoryShortcutPlugin(
  option: BasicCanvasPluginOptions['historyShortcuts'],
): ReturnType<typeof createHistoryShortcutPlugin> | undefined {
  const input: unknown = option;
  if (input === undefined || input === false) return undefined;
  if (input === true) return createHistoryShortcutPlugin();
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Basic Canvas Plugin historyShortcuts option must be a boolean or an options object.');
  }
  return createHistoryShortcutPlugin(input as CreateHistoryShortcutPluginOptions);
}

const historyConfigFieldMap = {
  maxEntries: true,
  maxChanges: true,
  changeWeight: true,
  shouldCoalesce: true,
  shouldRecord: true,
  now: true,
} as const satisfies Record<keyof HistoryConfig, true>;

const historyConfigFields: ReadonlySet<PropertyKey> = new Set(Object.keys(historyConfigFieldMap));

const sessionConfigFieldMap = {
  initialViewport: true,
  zoomLimits: true,
  translateExtent: true,
} as const satisfies Record<keyof SessionConfig, true>;

const sessionViewportFieldMap = {
  x: true,
  y: true,
  zoom: true,
} as const satisfies Record<keyof Viewport, true>;

const sessionZoomLimitFieldMap = {
  minZoom: true,
  maxZoom: true,
} as const satisfies Record<keyof ZoomLimits, true>;

const sessionTranslateExtentFieldMap = {
  minX: true,
  minY: true,
  maxX: true,
  maxY: true,
} as const satisfies Record<keyof ViewportTranslateExtent, true>;

const sessionConfigFields = new Set<PropertyKey>(Object.keys(sessionConfigFieldMap));
const sessionViewportKeys = Object.keys(sessionViewportFieldMap);
const sessionZoomLimitKeys = Object.keys(sessionZoomLimitFieldMap);
const sessionTranslateExtentKeys = Object.keys(sessionTranslateExtentFieldMap);

function snapshotSessionConfig(config: SessionConfig | undefined): SessionConfig | undefined {
  const input: unknown = config;
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) return config;
  for (const key of Reflect.ownKeys(input)) {
    if (!sessionConfigFields.has(key)) {
      return Object.freeze({ [key]: undefined }) as unknown as SessionConfig;
    }
  }
  const initialViewport = Reflect.get(input, 'initialViewport') as SessionConfig['initialViewport'];
  const zoomLimits = Reflect.get(input, 'zoomLimits') as SessionConfig['zoomLimits'];
  const translateExtent = Reflect.get(input, 'translateExtent') as SessionConfig['translateExtent'];
  return Object.freeze({
    initialViewport: snapshotSessionObject(initialViewport, sessionViewportKeys),
    zoomLimits: snapshotSessionObject(zoomLimits, sessionZoomLimitKeys),
    translateExtent: snapshotSessionObject(translateExtent, sessionTranslateExtentKeys),
  });
}

function snapshotSessionObject<T>(value: T, allowedKeys: readonly string[]): T {
  const input: unknown = value;
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) return value;
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== 'string' || !allowedKeys.includes(key)) {
      return Object.freeze({ [key]: undefined }) as unknown as T;
    }
  }
  const copy: Record<string, unknown> = {};
  for (const key of allowedKeys) {
    copy[key] = Reflect.get(input, key);
  }
  return Object.freeze(copy) as T;
}

function snapshotHistoryConfig(config: HistoryConfig | undefined): HistoryConfig | undefined {
  const input: unknown = config;
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) return config;
  for (const key of Reflect.ownKeys(input)) {
    if (!historyConfigFields.has(key)) {
      return Object.freeze({ [key]: undefined }) as unknown as HistoryConfig;
    }
  }
  const maxChanges: unknown = Reflect.get(input, 'maxChanges');
  const changeWeight: unknown = Reflect.get(input, 'changeWeight');
  const maxEntries: unknown = Reflect.get(input, 'maxEntries');
  const shouldCoalesce: unknown = Reflect.get(input, 'shouldCoalesce');
  const shouldRecord: unknown = Reflect.get(input, 'shouldRecord');
  const now: unknown = Reflect.get(input, 'now');
  return Object.freeze({
    maxChanges: maxChanges as HistoryConfig['maxChanges'],
    changeWeight: changeWeight as HistoryConfig['changeWeight'],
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
  wheelMode: true,
  touchGestures: true,
  connection: true,
  connectionRule: true,
  gridSnap: true,
  alignmentSnap: true,
  mode: true,
  autoPan: true,
  boxSelection: true,
  keyboardNavigation: true,
  zoomShortcuts: true,
  minNodeSize: true,
  nodeDrop: true,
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
  const alignmentSnap = Reflect.get(input, 'alignmentSnap') as InteractionConfig['alignmentSnap'];
  const mode = Reflect.get(input, 'mode') as InteractionConfig['mode'];
  const autoPan = Reflect.get(input, 'autoPan') as InteractionConfig['autoPan'];
  const boxSelection = Reflect.get(input, 'boxSelection') as InteractionConfig['boxSelection'];
  const keyboardNavigation = Reflect.get(input, 'keyboardNavigation') as InteractionConfig['keyboardNavigation'];
  const zoomShortcuts = Reflect.get(input, 'zoomShortcuts') as InteractionConfig['zoomShortcuts'];
  const minNodeSize = Reflect.get(input, 'minNodeSize') as InteractionConfig['minNodeSize'];
  const nodeDrop = Reflect.get(input, 'nodeDrop') as InteractionConfig['nodeDrop'];
  const wheelZoomSensitivity = Reflect.get(input, 'wheelZoomSensitivity') as InteractionConfig['wheelZoomSensitivity'];
  const minZoom = Reflect.get(input, 'minZoom') as InteractionConfig['minZoom'];
  const maxZoom = Reflect.get(input, 'maxZoom') as InteractionConfig['maxZoom'];
  const wheelMode = Reflect.get(input, 'wheelMode') as InteractionConfig['wheelMode'];
  const touchGestures = Reflect.get(input, 'touchGestures') as InteractionConfig['touchGestures'];
  return Object.freeze({
    connectionRule,
    dragThreshold,
    wheelZoomSensitivity,
    minZoom,
    maxZoom,
    wheelMode,
    touchGestures,
    mode,
    connection: snapshotConnectionConfig(connection),
    gridSnap: snapshotGridSnap(gridSnap),
    alignmentSnap: snapshotAlignmentSnap(alignmentSnap),
    autoPan: snapshotAutoPanConfig(autoPan),
    boxSelection: snapshotBoxSelectionConfig(boxSelection),
    keyboardNavigation: snapshotKeyboardNavigationConfig(keyboardNavigation),
    zoomShortcuts: snapshotZoomShortcutsConfig(zoomShortcuts),
    minNodeSize: snapshotMinNodeSize(minNodeSize),
    nodeDrop: snapshotNodeDropConfig(nodeDrop),
  });
}

function snapshotConnectionConfig(connection: InteractionConfig['connection']): InteractionConfig['connection'] {
  const input: unknown = connection;
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) return connection;
  for (const key of Reflect.ownKeys(input)) {
    if (key !== 'materializeEdge' && key !== 'magneticRadius' && key !== 'onDropOnCanvas') {
      return Object.freeze({ [key]: undefined }) as unknown as InteractionConfig['connection'];
    }
  }
  const materializeEdge: unknown = Reflect.get(input, 'materializeEdge');
  const magneticRadius: unknown = Reflect.get(input, 'magneticRadius');
  const onDropOnCanvas: unknown = Reflect.get(input, 'onDropOnCanvas');
  return Object.freeze({
    materializeEdge: materializeEdge as NonNullable<InteractionConfig['connection']>['materializeEdge'],
    ...(magneticRadius === undefined
      ? {}
      : { magneticRadius: magneticRadius as NonNullable<InteractionConfig['connection']>['magneticRadius'] }),
    ...(onDropOnCanvas === undefined
      ? {}
      : { onDropOnCanvas: onDropOnCanvas as NonNullable<InteractionConfig['connection']>['onDropOnCanvas'] }),
  });
}

function snapshotNodeDropConfig(nodeDrop: InteractionConfig['nodeDrop']): InteractionConfig['nodeDrop'] {
  const input: unknown = nodeDrop;
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) return nodeDrop;
  for (const key of Reflect.ownKeys(input)) {
    if (key !== 'reparentToGroup' && key !== 'onDropOnEdge') {
      return Object.freeze({ [key]: undefined }) as unknown as InteractionConfig['nodeDrop'];
    }
  }
  const reparentRaw: unknown = Reflect.get(input, 'reparentToGroup');
  const onDropOnEdge: unknown = Reflect.get(input, 'onDropOnEdge');
  let reparentToGroup: NonNullable<InteractionConfig['nodeDrop']>['reparentToGroup'];
  if (
    reparentRaw !== undefined &&
    reparentRaw !== null &&
    typeof reparentRaw === 'object' &&
    !Array.isArray(reparentRaw)
  ) {
    let invalidKey: PropertyKey | undefined;
    for (const key of Reflect.ownKeys(reparentRaw)) {
      if (key !== 'enabled' && key !== 'isGroupNode') {
        invalidKey = key;
        break;
      }
    }
    if (invalidKey !== undefined) {
      reparentToGroup = Object.freeze({
        [invalidKey]: undefined,
      }) as unknown as NonNullable<InteractionConfig['nodeDrop']>['reparentToGroup'];
    } else {
      const enabled: unknown = Reflect.get(reparentRaw, 'enabled');
      const isGroupNode: unknown = Reflect.get(reparentRaw, 'isGroupNode');
      reparentToGroup = Object.freeze({
        enabled: enabled as boolean,
        ...(isGroupNode === undefined
          ? {}
          : {
              isGroupNode: isGroupNode as NonNullable<
                NonNullable<InteractionConfig['nodeDrop']>['reparentToGroup']
              >['isGroupNode'],
            }),
      });
    }
  } else {
    reparentToGroup = reparentRaw as NonNullable<InteractionConfig['nodeDrop']>['reparentToGroup'];
  }
  return Object.freeze({
    ...(reparentToGroup === undefined ? {} : { reparentToGroup }),
    ...(onDropOnEdge === undefined
      ? {}
      : { onDropOnEdge: onDropOnEdge as NonNullable<InteractionConfig['nodeDrop']>['onDropOnEdge'] }),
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

function snapshotAlignmentSnap(alignmentSnap: InteractionConfig['alignmentSnap']): InteractionConfig['alignmentSnap'] {
  const input: unknown = alignmentSnap;
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) return alignmentSnap;
  let hasThreshold = false;
  for (const key of Reflect.ownKeys(input)) {
    if (key === 'threshold') hasThreshold = true;
    else if (key !== 'enabled') {
      return Object.freeze({ [key]: undefined }) as unknown as InteractionConfig['alignmentSnap'];
    }
  }
  const enabled: unknown = Reflect.get(input, 'enabled');
  if (enabled !== true) {
    const disabledSnapshot: Record<PropertyKey, unknown> = { enabled };
    if (hasThreshold) disabledSnapshot.threshold = undefined;
    return Object.freeze(disabledSnapshot) as unknown as InteractionConfig['alignmentSnap'];
  }
  const threshold: unknown = Reflect.get(input, 'threshold');
  return Object.freeze(
    threshold === undefined ? { enabled: true } : { enabled: true, threshold },
  ) as unknown as InteractionConfig['alignmentSnap'];
}

function snapshotAutoPanConfig(autoPan: InteractionConfig['autoPan']): InteractionConfig['autoPan'] {
  const input: unknown = autoPan;
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) return autoPan;
  for (const key of Reflect.ownKeys(input)) {
    if (key !== 'enabled' && key !== 'edgeMargin' && key !== 'maxSpeed') {
      return Object.freeze({ [key]: undefined }) as unknown as InteractionConfig['autoPan'];
    }
  }
  const enabled: unknown = Reflect.get(input, 'enabled');
  const edgeMargin: unknown = Reflect.get(input, 'edgeMargin');
  const maxSpeed: unknown = Reflect.get(input, 'maxSpeed');
  return Object.freeze({
    enabled: enabled as AutoPanConfig['enabled'],
    edgeMargin: edgeMargin as AutoPanConfig['edgeMargin'],
    maxSpeed: maxSpeed as AutoPanConfig['maxSpeed'],
  });
}

function snapshotBoxSelectionConfig(
  boxSelection: InteractionConfig['boxSelection'],
): InteractionConfig['boxSelection'] {
  const input: unknown = boxSelection;
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) return boxSelection;
  for (const key of Reflect.ownKeys(input)) {
    if (key !== 'mode' && key !== 'includeEdges') {
      return Object.freeze({ [key]: undefined }) as unknown as InteractionConfig['boxSelection'];
    }
  }
  const mode: unknown = Reflect.get(input, 'mode');
  const includeEdges: unknown = Reflect.get(input, 'includeEdges');
  return Object.freeze({
    mode: mode as BoxSelectionConfig['mode'],
    includeEdges: includeEdges as BoxSelectionConfig['includeEdges'],
  });
}

function snapshotMinNodeSize(minNodeSize: InteractionConfig['minNodeSize']): InteractionConfig['minNodeSize'] {
  const input: unknown = minNodeSize;
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) return minNodeSize;
  for (const key of Reflect.ownKeys(input)) {
    if (key !== 'width' && key !== 'height') {
      return Object.freeze({ [key]: undefined }) as unknown as InteractionConfig['minNodeSize'];
    }
  }
  const width: unknown = Reflect.get(input, 'width');
  const height: unknown = Reflect.get(input, 'height');
  return Object.freeze({
    width: width as NonNullable<InteractionConfig['minNodeSize']>['width'],
    height: height as NonNullable<InteractionConfig['minNodeSize']>['height'],
  });
}

function snapshotKeyboardNavigationConfig(
  keyboardNavigation: InteractionConfig['keyboardNavigation'],
): InteractionConfig['keyboardNavigation'] {
  const input: unknown = keyboardNavigation;
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) {
    return keyboardNavigation;
  }
  for (const key of Reflect.ownKeys(input)) {
    if (key !== 'enabled' && key !== 'onActivate') {
      return Object.freeze({ [key]: undefined }) as unknown as InteractionConfig['keyboardNavigation'];
    }
  }
  const enabled: unknown = Reflect.get(input, 'enabled');
  const onActivate: unknown = Reflect.get(input, 'onActivate');
  return Object.freeze({
    enabled: enabled as KeyboardNavigationConfig['enabled'],
    onActivate: onActivate as KeyboardNavigationConfig['onActivate'],
  });
}

function snapshotZoomShortcutsConfig(
  zoomShortcuts: InteractionConfig['zoomShortcuts'],
): InteractionConfig['zoomShortcuts'] {
  const input: unknown = zoomShortcuts;
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) {
    return zoomShortcuts;
  }
  for (const key of Reflect.ownKeys(input)) {
    if (key !== 'enabled' && key !== 'zoomStep' && key !== 'fitPadding') {
      return Object.freeze({ [key]: undefined }) as unknown as InteractionConfig['zoomShortcuts'];
    }
  }
  const enabled: unknown = Reflect.get(input, 'enabled');
  const zoomStep: unknown = Reflect.get(input, 'zoomStep');
  const fitPadding: unknown = Reflect.get(input, 'fitPadding');
  return Object.freeze({
    enabled: enabled as ZoomShortcutsConfig['enabled'],
    zoomStep: zoomStep as ZoomShortcutsConfig['zoomStep'],
    fitPadding: fitPadding as ZoomShortcutsConfig['fitPadding'],
  });
}
