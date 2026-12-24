import type { Size } from '@nodebraid/kernel';

import { captureAlignmentSnap, disabledAlignmentSnap } from './alignment-snap';
import type { AutoPanConfig, BoxSelectionConfig, EffectiveInteractionConfig, InteractionConfig } from './contracts';
import { captureGridSnap, disabledGridSnap } from './grid-snap';
import { InteractionError } from './interaction-error';
import { captureInteractionMode, defaultInteractionMode } from './interaction-mode';
import { DEFAULT_MIN_NODE_SIZE } from './resize-node-command';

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
  'alignmentSnap',
  'mode',
  'autoPan',
  'boxSelection',
  'minNodeSize',
]);

const defaultAutoPan: Required<AutoPanConfig> = Object.freeze({
  enabled: false,
  edgeMargin: 36,
  maxSpeed: 640,
});

const defaultBoxSelection: Required<BoxSelectionConfig> = Object.freeze({
  mode: 'intersect',
  includeEdges: false,
});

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
  const alignmentSnapInput = config?.alignmentSnap;
  const wheelModeInput = config?.wheelMode;
  const touchGesturesInput = config?.touchGestures;
  const modeInput = config?.mode;
  const dragThresholdInput = config?.dragThreshold;
  const wheelZoomSensitivityInput = config?.wheelZoomSensitivity;
  const minZoomInput = config?.minZoom;
  const maxZoomInput = config?.maxZoom;
  const autoPanInput = config?.autoPan;
  const boxSelectionInput = config?.boxSelection;
  const minNodeSizeInput = config?.minNodeSize;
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
    alignmentSnap: disabledAlignmentSnap,
    mode: modeInput === undefined ? defaultInteractionMode : modeInput,
    autoPan: defaultAutoPan,
    boxSelection: defaultBoxSelection,
    minNodeSize: DEFAULT_MIN_NODE_SIZE,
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
  if (alignmentSnapInput !== undefined) {
    resolved.alignmentSnap = captureAlignmentSnap(alignmentSnapInput, 'INVALID_CONFIG');
  }
  resolved.mode = captureInteractionMode(resolved.mode, 'INVALID_CONFIG');
  if (autoPanInput !== undefined) {
    resolved.autoPan = captureAutoPanConfig(autoPanInput);
  }
  if (boxSelectionInput !== undefined) {
    resolved.boxSelection = captureBoxSelectionConfig(boxSelectionInput);
  }
  if (minNodeSizeInput !== undefined) {
    resolved.minNodeSize = captureMinNodeSize(minNodeSizeInput);
  }
  return Object.freeze(resolved);
}

function captureMinNodeSize(value: unknown): Size {
  if (!isRecord(value)) {
    throw new InteractionError('INVALID_CONFIG', 'Interaction minNodeSize must be an object.');
  }
  for (const field of Reflect.ownKeys(value)) {
    if (field !== 'width' && field !== 'height') {
      throw new InteractionError('INVALID_CONFIG', 'Interaction minNodeSize contains an unknown field.');
    }
  }
  const width: unknown = Reflect.get(value, 'width');
  const height: unknown = Reflect.get(value, 'height');
  if (
    typeof width !== 'number' ||
    !Number.isFinite(width) ||
    width <= 0 ||
    typeof height !== 'number' ||
    !Number.isFinite(height) ||
    height <= 0
  ) {
    throw new InteractionError(
      'INVALID_CONFIG',
      'Interaction minNodeSize width and height must be finite positive numbers.',
    );
  }
  return Object.freeze({ width, height });
}

function captureAutoPanConfig(value: unknown): Required<AutoPanConfig> {
  if (!isRecord(value)) {
    throw new InteractionError('INVALID_CONFIG', 'Interaction autoPan config must be an object.');
  }
  for (const field of Reflect.ownKeys(value)) {
    if (field !== 'enabled' && field !== 'edgeMargin' && field !== 'maxSpeed') {
      throw new InteractionError('INVALID_CONFIG', 'Interaction autoPan config contains an unknown field.');
    }
  }
  const enabled: unknown = Reflect.get(value, 'enabled');
  if (typeof enabled !== 'boolean') {
    throw new InteractionError('INVALID_CONFIG', 'Interaction autoPan enabled must be a boolean.');
  }
  const edgeMargin: unknown = Reflect.get(value, 'edgeMargin');
  if (edgeMargin !== undefined && (typeof edgeMargin !== 'number' || !Number.isFinite(edgeMargin) || edgeMargin <= 0)) {
    throw new InteractionError('INVALID_CONFIG', 'Interaction autoPan edgeMargin must be a finite positive number.');
  }
  const maxSpeed: unknown = Reflect.get(value, 'maxSpeed');
  if (maxSpeed !== undefined && (typeof maxSpeed !== 'number' || !Number.isFinite(maxSpeed) || maxSpeed <= 0)) {
    throw new InteractionError('INVALID_CONFIG', 'Interaction autoPan maxSpeed must be a finite positive number.');
  }
  return Object.freeze({
    enabled,
    edgeMargin: edgeMargin ?? defaultAutoPan.edgeMargin,
    maxSpeed: maxSpeed ?? defaultAutoPan.maxSpeed,
  });
}

function captureBoxSelectionConfig(value: unknown): Required<BoxSelectionConfig> {
  if (!isRecord(value)) {
    throw new InteractionError('INVALID_CONFIG', 'Interaction boxSelection config must be an object.');
  }
  for (const field of Reflect.ownKeys(value)) {
    if (field !== 'mode' && field !== 'includeEdges') {
      throw new InteractionError('INVALID_CONFIG', 'Interaction boxSelection config contains an unknown field.');
    }
  }
  const mode: unknown = Reflect.get(value, 'mode');
  if (mode !== undefined && mode !== 'intersect' && mode !== 'contain' && mode !== 'directional') {
    throw new InteractionError(
      'INVALID_CONFIG',
      "Interaction boxSelection mode must be 'intersect', 'contain', or 'directional'.",
    );
  }
  const includeEdges: unknown = Reflect.get(value, 'includeEdges');
  if (includeEdges !== undefined && typeof includeEdges !== 'boolean') {
    throw new InteractionError('INVALID_CONFIG', 'Interaction boxSelection includeEdges must be a boolean.');
  }
  return Object.freeze({
    mode: mode ?? defaultBoxSelection.mode,
    includeEdges: includeEdges ?? defaultBoxSelection.includeEdges,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
