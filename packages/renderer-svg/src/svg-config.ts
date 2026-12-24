import type { CanvasEdge, CanvasNode } from '@nodebraid/kernel';

import type {
  SvgAccessibilityConfig,
  SvgBackgroundVariant,
  SvgDomEventPolicy,
  SvgEdgeConfig,
  SvgInputPolicies,
  SvgNodeContentFactory,
  SvgRendererConfig,
} from './contracts';
import { SvgRendererError } from './svg-renderer-error';

const DEFAULT_VIEWPORT_CULLING_OVERSCAN = 120;
const DEFAULT_BACKGROUND_GAP = 20;
const DEFAULT_BACKGROUND_DOT_SIZE = 1.5;
const DEFAULT_BACKGROUND_LINE_SIZE = 1;
const DEFAULT_BACKGROUND_COLOR = '#cbd5e1';
const DEFAULT_BACKGROUND_MIN_SCREEN_GAP = 8;

/** @internal */
export type NormalizedViewportCullingConfig =
  Readonly<{ readonly enabled: false }> | Readonly<{ readonly enabled: true; readonly overscan: number }>;

/** @internal */
export interface NormalizedBackgroundConfig {
  readonly variant: SvgBackgroundVariant;
  readonly gap: number;
  readonly size: number;
  readonly color: string;
  readonly minScreenGap: number;
}

/** @internal */
export interface NormalizedInputPolicies {
  readonly pointer: Required<SvgDomEventPolicy>;
  readonly wheel: Required<SvgDomEventPolicy>;
  readonly keyboard: Required<SvgDomEventPolicy>;
  readonly contextMenu: Required<SvgDomEventPolicy>;
}

/** @internal */
export interface NormalizedAccessibilityConfig {
  readonly rootTabIndex: number | undefined;
  readonly canvasLabel: string | undefined;
  readonly describeNode: ((node: Readonly<CanvasNode>) => string) | undefined;
  readonly describeEdge: ((edge: Readonly<CanvasEdge>) => string) | undefined;
  readonly announceStatus: boolean;
}

const DEFAULT_ACCESSIBILITY_CONFIG: NormalizedAccessibilityConfig = Object.freeze({
  rootTabIndex: undefined,
  canvasLabel: undefined,
  describeNode: undefined,
  describeEdge: undefined,
  announceStatus: false,
});

interface ValidatedSvgConfig {
  readonly target: SVGSVGElement;
  readonly edgeHitTolerance: number;
  readonly connectionAnchorHitTolerance: number;
  readonly createNodeContent: SvgNodeContentFactory | undefined;
  readonly edges: SvgEdgeConfig | undefined;
  readonly viewportCulling: NormalizedViewportCullingConfig;
  readonly background: NormalizedBackgroundConfig | undefined;
  readonly accessibility: NormalizedAccessibilityConfig;
}

/** @internal */
export function validateConfig(config: Readonly<SvgRendererConfig>): ValidatedSvgConfig {
  if (!isRecord(config)) {
    throw new SvgRendererError('INVALID_CONFIG', 'SVG Renderer config must be an object.');
  }
  assertKnownConfigKeys(
    config,
    [
      'target',
      'edgeHitTolerance',
      'connectionAnchorHitTolerance',
      'input',
      'createNodeContent',
      'edges',
      'viewportCulling',
      'background',
      'accessibility',
    ],
    '',
  );
  const target = (config as Readonly<{ target?: unknown }>).target;
  const ownerDocument = isRecord(target) ? Reflect.get(target, 'ownerDocument') : undefined;
  const ownerWindow = isRecord(ownerDocument) ? Reflect.get(ownerDocument, 'defaultView') : undefined;
  if (
    !isRecord(ownerWindow) ||
    typeof ownerWindow.SVGSVGElement !== 'function' ||
    !(target instanceof ownerWindow.SVGSVGElement)
  ) {
    throw new SvgRendererError('INVALID_TARGET', 'SVG Renderer Target must be an SVGSVGElement.');
  }
  const edgeHitTolerance = config.edgeHitTolerance;
  if (edgeHitTolerance !== undefined && (!Number.isFinite(edgeHitTolerance) || edgeHitTolerance < 0)) {
    throw new SvgRendererError('INVALID_CONFIG', 'edgeHitTolerance must be a finite non-negative number.', {
      field: 'edgeHitTolerance',
    });
  }
  const connectionAnchorHitTolerance = config.connectionAnchorHitTolerance;
  if (
    connectionAnchorHitTolerance !== undefined &&
    (!Number.isFinite(connectionAnchorHitTolerance) || connectionAnchorHitTolerance < 0)
  ) {
    throw new SvgRendererError('INVALID_CONFIG', 'connectionAnchorHitTolerance must be a finite non-negative number.', {
      field: 'connectionAnchorHitTolerance',
    });
  }
  const createNodeContent = config.createNodeContent;
  if (createNodeContent !== undefined && typeof createNodeContent !== 'function') {
    throw new SvgRendererError('INVALID_CONFIG', 'createNodeContent must be a synchronous function.', {
      field: 'createNodeContent',
    });
  }
  const edges = normalizeEdgeConfig(config.edges);
  const viewportCulling = normalizeViewportCulling(config.viewportCulling);
  const background = normalizeBackgroundConfig(config.background);
  const accessibility = normalizeAccessibilityConfig(config.accessibility);
  return {
    target: target as SVGSVGElement,
    edgeHitTolerance: edgeHitTolerance ?? 4,
    connectionAnchorHitTolerance: connectionAnchorHitTolerance ?? 8,
    createNodeContent,
    edges,
    viewportCulling,
    background,
    accessibility,
  };
}

/** @internal */
export function normalizeAccessibilityConfig(value: unknown): NormalizedAccessibilityConfig {
  if (value === undefined) return DEFAULT_ACCESSIBILITY_CONFIG;
  if (!isRecord(value) || Array.isArray(value)) {
    throw new SvgRendererError('INVALID_CONFIG', 'accessibility must be an object.', { field: 'accessibility' });
  }
  assertKnownConfigKeys(
    value,
    ['rootTabIndex', 'canvasLabel', 'describeNode', 'describeEdge', 'announceStatus'],
    'accessibility',
  );
  const rootTabIndex = value.rootTabIndex;
  if (
    rootTabIndex !== undefined &&
    (typeof rootTabIndex !== 'number' || !Number.isSafeInteger(rootTabIndex) || rootTabIndex < -1)
  ) {
    throw new SvgRendererError(
      'INVALID_CONFIG',
      'accessibility.rootTabIndex must be a safe integer greater than or equal to -1.',
      { field: 'accessibility.rootTabIndex' },
    );
  }
  const canvasLabel = value.canvasLabel;
  if (canvasLabel !== undefined && (typeof canvasLabel !== 'string' || canvasLabel.trim().length === 0)) {
    throw new SvgRendererError('INVALID_CONFIG', 'accessibility.canvasLabel must be a non-empty string.', {
      field: 'accessibility.canvasLabel',
    });
  }
  const describeNode = value.describeNode;
  if (describeNode !== undefined && typeof describeNode !== 'function') {
    throw new SvgRendererError('INVALID_CONFIG', 'accessibility.describeNode must be a synchronous function.', {
      field: 'accessibility.describeNode',
    });
  }
  const describeEdge = value.describeEdge;
  if (describeEdge !== undefined && typeof describeEdge !== 'function') {
    throw new SvgRendererError('INVALID_CONFIG', 'accessibility.describeEdge must be a synchronous function.', {
      field: 'accessibility.describeEdge',
    });
  }
  const announceStatus = value.announceStatus;
  if (announceStatus !== undefined && typeof announceStatus !== 'boolean') {
    throw new SvgRendererError('INVALID_CONFIG', 'accessibility.announceStatus must be a boolean.', {
      field: 'accessibility.announceStatus',
    });
  }
  return Object.freeze({
    rootTabIndex: rootTabIndex === undefined ? undefined : rootTabIndex === 0 ? 0 : rootTabIndex,
    canvasLabel,
    describeNode: describeNode as SvgAccessibilityConfig['describeNode'],
    describeEdge: describeEdge as SvgAccessibilityConfig['describeEdge'],
    announceStatus: announceStatus ?? false,
  });
}

/** @internal */
export function normalizeBackgroundConfig(value: unknown): NormalizedBackgroundConfig | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    throw new SvgRendererError('INVALID_CONFIG', 'background must be an object.', { field: 'background' });
  }
  assertKnownConfigKeys(value, ['variant', 'gap', 'size', 'color', 'minScreenGap'], 'background');
  const variant = value.variant;
  if (variant !== 'dots' && variant !== 'lines') {
    throw new SvgRendererError('INVALID_CONFIG', 'background.variant must be "dots" or "lines".', {
      field: 'background.variant',
    });
  }
  const gap = value.gap;
  if (gap !== undefined && (typeof gap !== 'number' || !Number.isFinite(gap) || gap <= 0)) {
    throw new SvgRendererError('INVALID_CONFIG', 'background.gap must be a finite positive number.', {
      field: 'background.gap',
    });
  }
  const size = value.size;
  if (size !== undefined && (typeof size !== 'number' || !Number.isFinite(size) || size <= 0)) {
    throw new SvgRendererError('INVALID_CONFIG', 'background.size must be a finite positive number.', {
      field: 'background.size',
    });
  }
  const color = value.color;
  if (color !== undefined && (typeof color !== 'string' || color.trim().length === 0)) {
    throw new SvgRendererError('INVALID_CONFIG', 'background.color must be a non-empty string.', {
      field: 'background.color',
    });
  }
  const minScreenGap = value.minScreenGap;
  if (
    minScreenGap !== undefined &&
    (typeof minScreenGap !== 'number' || !Number.isFinite(minScreenGap) || minScreenGap <= 0)
  ) {
    throw new SvgRendererError('INVALID_CONFIG', 'background.minScreenGap must be a finite positive number.', {
      field: 'background.minScreenGap',
    });
  }
  return Object.freeze({
    variant,
    gap: gap ?? DEFAULT_BACKGROUND_GAP,
    size: size ?? (variant === 'dots' ? DEFAULT_BACKGROUND_DOT_SIZE : DEFAULT_BACKGROUND_LINE_SIZE),
    color: color ?? DEFAULT_BACKGROUND_COLOR,
    minScreenGap: minScreenGap ?? DEFAULT_BACKGROUND_MIN_SCREEN_GAP,
  });
}

/** @internal */
export function normalizeEdgeConfig(value: unknown): SvgEdgeConfig | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    throw new SvgRendererError('INVALID_CONFIG', 'edges must be an object.', { field: 'edges' });
  }
  assertKnownConfigKeys(value, ['resolve', 'previewPath'], 'edges');
  const resolve = value.resolve;
  const previewPath = value.previewPath;
  if (typeof resolve !== 'function') {
    throw new SvgRendererError('INVALID_CONFIG', 'edges.resolve must be synchronous.', { field: 'edges.resolve' });
  }
  if (
    previewPath !== 'straight' &&
    previewPath !== 'orthogonal' &&
    previewPath !== 'bezier' &&
    previewPath !== 'orthogonal-avoid'
  ) {
    throw new SvgRendererError('INVALID_CONFIG', 'edges.previewPath must select a supported path.', {
      field: 'edges.previewPath',
    });
  }
  return Object.freeze({ resolve: resolve as SvgEdgeConfig['resolve'], previewPath });
}

function normalizeViewportCulling(value: unknown): NormalizedViewportCullingConfig {
  if (value === undefined) return Object.freeze({ enabled: false });
  if (!isRecord(value)) {
    throw new SvgRendererError('INVALID_CONFIG', 'viewportCulling must be an object.', {
      field: 'viewportCulling',
    });
  }
  assertKnownConfigKeys(value, ['enabled', 'overscan'], 'viewportCulling');
  const enabled = value.enabled;
  if (typeof enabled !== 'boolean') {
    throw new SvgRendererError('INVALID_CONFIG', 'viewportCulling.enabled must be a boolean.', {
      field: 'viewportCulling.enabled',
    });
  }
  const overscan = value.overscan;
  if (overscan !== undefined && (typeof overscan !== 'number' || !Number.isFinite(overscan) || overscan < 0)) {
    throw new SvgRendererError('INVALID_CONFIG', 'viewportCulling.overscan must be a finite non-negative number.', {
      field: 'viewportCulling.overscan',
    });
  }
  if (!enabled) return Object.freeze({ enabled: false });
  const normalizedOverscan = overscan === undefined ? DEFAULT_VIEWPORT_CULLING_OVERSCAN : overscan === 0 ? 0 : overscan;
  return Object.freeze({ enabled: true, overscan: normalizedOverscan });
}

/** @internal */
export function normalizeInputPolicies(input: unknown): NormalizedInputPolicies {
  if (input !== undefined && !isRecord(input)) {
    throw new SvgRendererError('INVALID_CONFIG', 'SVG Renderer input policy must be an object.', { field: 'input' });
  }
  if (input !== undefined) {
    assertKnownConfigKeys(input, ['pointer', 'wheel', 'keyboard', 'contextMenu'], 'input');
  }
  const policies = input as SvgInputPolicies | undefined;
  return {
    pointer: normalizeDomEventPolicy(policies?.pointer, 'pointer'),
    wheel: normalizeDomEventPolicy(policies?.wheel, 'wheel'),
    keyboard: normalizeDomEventPolicy(policies?.keyboard, 'keyboard'),
    contextMenu: normalizeDomEventPolicy(policies?.contextMenu, 'contextMenu'),
  };
}

function normalizeDomEventPolicy(policy: unknown, field: string): Required<SvgDomEventPolicy> {
  if (policy !== undefined && !isRecord(policy)) {
    throw new SvgRendererError('INVALID_CONFIG', 'SVG Renderer DOM event policy must be an object.', { field });
  }
  if (policy !== undefined) assertKnownConfigKeys(policy, ['preventDefault', 'stopPropagation'], `input.${field}`);
  const normalized = policy as SvgDomEventPolicy | undefined;
  const accepted = { preventDefault: false, stopPropagation: false };
  for (const key of ['preventDefault', 'stopPropagation'] as const) {
    const value = normalized?.[key];
    if (value !== undefined && typeof value !== 'boolean') {
      throw new SvgRendererError('INVALID_CONFIG', 'SVG Renderer DOM event policy values must be boolean.', {
        field: `${field}.${key}`,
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
    throw new SvgRendererError('INVALID_CONFIG', 'SVG Renderer config contains an unknown field.', { field });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
