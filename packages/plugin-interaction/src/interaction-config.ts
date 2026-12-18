import type { EffectiveInteractionConfig, InteractionConfig } from './contracts';
import { captureGridSnap, disabledGridSnap } from './grid-snap';
import { InteractionError } from './interaction-error';
import { captureInteractionMode, defaultInteractionMode } from './interaction-mode';

const configFields = new Set([
  'dragThreshold',
  'wheelZoomSensitivity',
  'minZoom',
  'maxZoom',
  'wheelMode',
  'touchGestures',
  'connection',
  'connectionRule',
  'gridSnap',
  'mode',
]);

export function isValidInteractionConfigObject(config: unknown): config is InteractionConfig {
  if (!isRecord(config)) return false;
  for (const field of Reflect.ownKeys(config)) {
    if (typeof field !== 'string' || !configFields.has(field)) return false;
  }
  return true;
}

export function resolveInteractionConfig(
  config: InteractionConfig | undefined,
  connectionRule?: InteractionConfig['connectionRule'],
): EffectiveInteractionConfig {
  if (config !== undefined) {
    if (config === null || typeof config !== 'object' || Array.isArray(config)) {
      throw new InteractionError('INVALID_CONFIG', 'Interaction config must be an object.');
    }
    for (const field of Reflect.ownKeys(config)) {
      if (typeof field !== 'string' || !configFields.has(field)) {
        throw new InteractionError(
          'INVALID_CONFIG',
          typeof field === 'string'
            ? `Unknown Interaction config field: ${field}.`
            : 'Interaction config contains an unknown field.',
        );
      }
    }
  }

  const gridSnapInput = config?.gridSnap;
  const wheelModeInput = config?.wheelMode;
  const touchGesturesInput = config?.touchGestures;
  const modeInput = config?.mode;
  const dragThresholdInput = config?.dragThreshold;
  const wheelZoomSensitivityInput = config?.wheelZoomSensitivity;
  const minZoomInput = config?.minZoom;
  const maxZoomInput = config?.maxZoom;
  const resolved = {
    dragThreshold: dragThresholdInput === undefined ? 4 : dragThresholdInput,
    wheelZoomSensitivity: wheelZoomSensitivityInput === undefined ? 0.002 : wheelZoomSensitivityInput,
    minZoom: minZoomInput === undefined ? 0.1 : minZoomInput,
    maxZoom: maxZoomInput === undefined ? 8 : maxZoomInput,
    wheelMode: wheelModeInput === undefined ? 'zoom' : wheelModeInput,
    touchGestures: touchGesturesInput === undefined ? false : touchGesturesInput,
    connectionRule,
    connection: config?.connection,
    gridSnap: disabledGridSnap,
    mode: modeInput === undefined ? defaultInteractionMode : modeInput,
  };
  if (!Number.isFinite(resolved.dragThreshold) || resolved.dragThreshold < 0) {
    throw new InteractionError('INVALID_CONFIG', 'Interaction dragThreshold must be a finite non-negative number.');
  }
  if (!Number.isFinite(resolved.wheelZoomSensitivity) || resolved.wheelZoomSensitivity <= 0) {
    throw new InteractionError('INVALID_CONFIG', 'Interaction wheelZoomSensitivity must be a finite positive number.');
  }
  if (!Number.isFinite(resolved.minZoom) || resolved.minZoom <= 0) {
    throw new InteractionError('INVALID_CONFIG', 'Interaction minZoom must be a finite positive number.');
  }
  if (!Number.isFinite(resolved.maxZoom) || resolved.maxZoom <= 0) {
    throw new InteractionError('INVALID_CONFIG', 'Interaction maxZoom must be a finite positive number.');
  }
  if (resolved.minZoom > resolved.maxZoom) {
    throw new InteractionError('INVALID_CONFIG', 'Interaction minZoom must not exceed maxZoom.');
  }
  if (resolved.wheelMode !== 'zoom' && resolved.wheelMode !== 'pan-and-pinch') {
    throw new InteractionError('INVALID_CONFIG', "Interaction wheelMode must be 'zoom' or 'pan-and-pinch'.");
  }
  if (typeof resolved.touchGestures !== 'boolean') {
    throw new InteractionError('INVALID_CONFIG', 'Interaction touchGestures must be a boolean.');
  }
  if (resolved.connectionRule !== undefined && typeof resolved.connectionRule !== 'function')
    throw new InteractionError('INVALID_CONFIG', 'Expected a synchronous connection rule function.');
  if (resolved.connection !== undefined) {
    if (!isRecord(resolved.connection)) {
      throw new InteractionError('INVALID_CONFIG', 'Interaction connection config must be an object.');
    }
    for (const field of Reflect.ownKeys(resolved.connection)) {
      if (field !== 'materializeEdge') {
        throw new InteractionError('INVALID_CONFIG', 'Interaction connection config contains an unknown field.');
      }
    }
    const materializeEdge = resolved.connection.materializeEdge;
    if (typeof materializeEdge !== 'function') {
      throw new InteractionError('INVALID_CONFIG', 'Interaction connection materializeEdge must be a function.');
    }
    resolved.connection = Object.freeze({ materializeEdge });
  }
  if (gridSnapInput !== undefined) {
    resolved.gridSnap = captureGridSnap(gridSnapInput, 'INVALID_CONFIG');
  }
  resolved.mode = captureInteractionMode(resolved.mode, 'INVALID_CONFIG');
  return Object.freeze(resolved);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
