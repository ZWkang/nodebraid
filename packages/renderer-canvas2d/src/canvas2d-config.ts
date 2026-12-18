import type {
  Canvas2dContextRecoveryEvent,
  Canvas2dDomEventPolicy,
  Canvas2dEdgeConfig,
  Canvas2dInputPolicies,
  Canvas2dNodeRenderer,
  Canvas2dRendererConfig,
} from './contracts';
import { Canvas2dRendererError } from './canvas2d-renderer-error';

const DEFAULT_EDGE_HIT_TOLERANCE = 4;
const DEFAULT_CONNECTION_ANCHOR_HIT_TOLERANCE = 8;
const DEFAULT_OVERSCAN = 120;

/** @internal */
export interface NormalizedInputPolicies {
  readonly pointer: Required<Canvas2dDomEventPolicy>;
  readonly wheel: Required<Canvas2dDomEventPolicy>;
  readonly keyboard: Required<Canvas2dDomEventPolicy>;
  readonly contextMenu: Required<Canvas2dDomEventPolicy>;
}

/** @internal */
export interface ValidatedCanvas2dConfig {
  readonly target: HTMLElement;
  readonly edgeHitTolerance: number;
  readonly connectionAnchorHitTolerance: number;
  readonly devicePixelRatio: number | undefined;
  readonly maxDevicePixelRatio: number | undefined;
  readonly frameBatching: boolean;
  readonly overscan: number;
  readonly inputPolicies: NormalizedInputPolicies;
  readonly renderNode: Canvas2dNodeRenderer | undefined;
  readonly edges: Canvas2dEdgeConfig | undefined;
  readonly onContextLost: ((event: Readonly<Canvas2dContextRecoveryEvent>) => void) | undefined;
  readonly onContextRestored: ((event: Readonly<Canvas2dContextRecoveryEvent>) => void) | undefined;
}

/** @internal */
export function validateConfig(config: Readonly<Canvas2dRendererConfig>): ValidatedCanvas2dConfig {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new Canvas2dRendererError('INVALID_CONFIG', 'Canvas 2D Renderer config must be an object.');
  }
  assertKnownConfigKeys(
    config,
    [
      'target',
      'edgeHitTolerance',
      'connectionAnchorHitTolerance',
      'devicePixelRatio',
      'maxDevicePixelRatio',
      'frameBatching',
      'overscan',
      'inputPolicies',
      'renderNode',
      'edges',
      'onContextLost',
      'onContextRestored',
    ],
    '',
  );

  const target = (config as Readonly<{ target?: unknown }>).target;
  const ownerDocument = isRecord(target) ? Reflect.get(target, 'ownerDocument') : undefined;
  const ownerWindow = isRecord(ownerDocument) ? Reflect.get(ownerDocument, 'defaultView') : undefined;
  if (
    !isRecord(ownerWindow) ||
    typeof ownerWindow.HTMLElement !== 'function' ||
    !(target instanceof ownerWindow.HTMLElement) ||
    (typeof ownerWindow.HTMLCanvasElement === 'function' && target instanceof ownerWindow.HTMLCanvasElement)
  ) {
    throw new Canvas2dRendererError(
      'INVALID_TARGET',
      'Canvas 2D Renderer Target must be a container HTMLElement (not HTMLCanvasElement).',
    );
  }

  const edgeHitTolerance = readNonNegativeFinite(config.edgeHitTolerance, 'edgeHitTolerance');
  const connectionAnchorHitTolerance = readNonNegativeFinite(
    config.connectionAnchorHitTolerance,
    'connectionAnchorHitTolerance',
  );
  const devicePixelRatio = readPositiveFinite(config.devicePixelRatio, 'devicePixelRatio');
  const maxDevicePixelRatio = readPositiveFinite(config.maxDevicePixelRatio, 'maxDevicePixelRatio');

  const frameBatching = config.frameBatching;
  if (frameBatching !== undefined && typeof frameBatching !== 'boolean') {
    throw new Canvas2dRendererError('INVALID_CONFIG', 'frameBatching must be a boolean.', {
      field: 'frameBatching',
    });
  }

  const overscan = readNonNegativeFinite(config.overscan, 'overscan');
  const inputPolicies = normalizeInputPolicies(config.inputPolicies);

  const renderNode = config.renderNode;
  if (renderNode !== undefined && typeof renderNode !== 'function') {
    throw new Canvas2dRendererError('INVALID_CONFIG', 'renderNode must be a synchronous function.', {
      field: 'renderNode',
    });
  }

  const edgeConfig = config.edges;
  let edges: Canvas2dEdgeConfig | undefined;
  if (edgeConfig !== undefined) {
    if (!isRecord(edgeConfig) || Array.isArray(edgeConfig)) {
      throw new Canvas2dRendererError('INVALID_CONFIG', 'edges must be an object.', { field: 'edges' });
    }
    assertKnownConfigKeys(edgeConfig, ['resolve', 'previewPath'], 'edges');
    const resolve = edgeConfig.resolve;
    const previewPath = edgeConfig.previewPath;
    if (typeof resolve !== 'function') {
      throw new Canvas2dRendererError('INVALID_CONFIG', 'edges.resolve must be synchronous.', {
        field: 'edges.resolve',
      });
    }
    if (
      previewPath !== 'straight' &&
      previewPath !== 'orthogonal' &&
      previewPath !== 'bezier' &&
      previewPath !== 'orthogonal-avoid'
    ) {
      throw new Canvas2dRendererError('INVALID_CONFIG', 'edges.previewPath must select a supported path.', {
        field: 'edges.previewPath',
      });
    }
    edges = Object.freeze({ resolve: resolve as Canvas2dEdgeConfig['resolve'], previewPath });
  }

  const onContextLost = config.onContextLost;
  if (onContextLost !== undefined && typeof onContextLost !== 'function') {
    throw new Canvas2dRendererError('INVALID_CONFIG', 'onContextLost must be a function.', {
      field: 'onContextLost',
    });
  }

  const onContextRestored = config.onContextRestored;
  if (onContextRestored !== undefined && typeof onContextRestored !== 'function') {
    throw new Canvas2dRendererError('INVALID_CONFIG', 'onContextRestored must be a function.', {
      field: 'onContextRestored',
    });
  }

  return {
    target: target as HTMLElement,
    edgeHitTolerance: edgeHitTolerance ?? DEFAULT_EDGE_HIT_TOLERANCE,
    connectionAnchorHitTolerance: connectionAnchorHitTolerance ?? DEFAULT_CONNECTION_ANCHOR_HIT_TOLERANCE,
    devicePixelRatio,
    maxDevicePixelRatio,
    frameBatching: frameBatching ?? true,
    overscan: overscan === undefined ? DEFAULT_OVERSCAN : overscan === 0 ? 0 : overscan,
    inputPolicies,
    renderNode,
    edges,
    onContextLost,
    onContextRestored,
  };
}

function readNonNegativeFinite(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Canvas2dRendererError('INVALID_CONFIG', `${field} must be a finite non-negative number.`, { field });
  }
  return value === 0 ? 0 : value;
}

function readPositiveFinite(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Canvas2dRendererError('INVALID_CONFIG', `${field} must be a finite positive number.`, { field });
  }
  return value;
}

function normalizeInputPolicies(input: unknown): NormalizedInputPolicies {
  if (input !== undefined && (!isRecord(input) || Array.isArray(input))) {
    throw new Canvas2dRendererError('INVALID_CONFIG', 'Canvas 2D Renderer inputPolicies must be an object.', {
      field: 'inputPolicies',
    });
  }
  if (input !== undefined) {
    assertKnownConfigKeys(input, ['pointer', 'wheel', 'keyboard', 'contextMenu'], 'inputPolicies');
  }
  const policies = input as Canvas2dInputPolicies | undefined;
  return {
    pointer: normalizeDomEventPolicy(policies?.pointer, 'pointer'),
    wheel: normalizeDomEventPolicy(policies?.wheel, 'wheel'),
    keyboard: normalizeDomEventPolicy(policies?.keyboard, 'keyboard'),
    contextMenu: normalizeDomEventPolicy(policies?.contextMenu, 'contextMenu'),
  };
}

function normalizeDomEventPolicy(policy: unknown, field: string): Required<Canvas2dDomEventPolicy> {
  if (policy !== undefined && (!isRecord(policy) || Array.isArray(policy))) {
    throw new Canvas2dRendererError('INVALID_CONFIG', 'Canvas 2D Renderer DOM event policy must be an object.', {
      field: `inputPolicies.${field}`,
    });
  }
  if (policy !== undefined) {
    assertKnownConfigKeys(policy, ['preventDefault', 'stopPropagation'], `inputPolicies.${field}`);
  }
  const normalized = policy as Canvas2dDomEventPolicy | undefined;
  const accepted = { preventDefault: false, stopPropagation: false };
  for (const key of ['preventDefault', 'stopPropagation'] as const) {
    const value = normalized?.[key];
    if (value !== undefined && typeof value !== 'boolean') {
      throw new Canvas2dRendererError('INVALID_CONFIG', 'Canvas 2D Renderer DOM event policy values must be boolean.', {
        field: `inputPolicies.${field}.${key}`,
      });
    }
    accepted[key] = value ?? false;
  }
  return accepted;
}

function assertKnownConfigKeys(value: object, allowedKeys: readonly string[], prefix: string): void {
  const allowed = new Set(allowedKeys);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key === 'string' && allowed.has(key)) continue;
    const field =
      typeof key === 'string' ? (prefix.length === 0 ? key : `${prefix}.${key}`) : `${prefix || 'config'}.[symbol]`;
    throw new Canvas2dRendererError('INVALID_CONFIG', 'Canvas 2D Renderer config contains an unknown field.', {
      field,
    });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
