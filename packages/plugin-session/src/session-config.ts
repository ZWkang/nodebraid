import {
  clampViewport,
  type Viewport,
  type ViewportConstraints,
  type ViewportTranslateExtent,
  type ZoomLimits,
} from '@nodebraid/session-api';

import type { SessionConfig } from './contracts';
import { SessionError } from './session-error';

export interface EffectiveSessionConfig {
  readonly initialViewport: Viewport;
  readonly constraints: ViewportConstraints | undefined;
}

const defaultViewport: Viewport = Object.freeze({ x: 0, y: 0, zoom: 1 });
const configFields: ReadonlySet<PropertyKey> = new Set(['initialViewport', 'zoomLimits', 'translateExtent']);
const viewportFields: ReadonlySet<PropertyKey> = new Set(['x', 'y', 'zoom']);
const zoomLimitFields: ReadonlySet<PropertyKey> = new Set(['minZoom', 'maxZoom']);
const translateExtentFields: ReadonlySet<PropertyKey> = new Set(['minX', 'minY', 'maxX', 'maxY']);

class CapturedSessionConfig implements SessionConfig {
  readonly initialViewport: SessionConfig['initialViewport'];
  readonly zoomLimits: SessionConfig['zoomLimits'];
  readonly translateExtent: SessionConfig['translateExtent'];

  constructor(
    readonly invalidMessage: string | undefined,
    initialViewport: unknown,
    zoomLimits: unknown,
    translateExtent: unknown,
  ) {
    this.initialViewport = initialViewport as SessionConfig['initialViewport'];
    this.zoomLimits = zoomLimits as SessionConfig['zoomLimits'];
    this.translateExtent = translateExtent as SessionConfig['translateExtent'];
  }
}

export function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

export function viewportsEqual(left: Viewport, right: Viewport): boolean {
  return left.x === right.x && left.y === right.y && left.zoom === right.zoom;
}

function findUnknownFieldMessage(input: object, allowed: ReadonlySet<PropertyKey>, label: string): string | undefined {
  for (const key of Reflect.ownKeys(input)) {
    if (!allowed.has(key)) {
      return typeof key === 'string' ? `Unknown ${label} field: ${key}.` : `${label} contains an unknown field.`;
    }
  }
  return undefined;
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function captureSessionConfig(config: SessionConfig | undefined): SessionConfig | undefined {
  if (config === undefined) return undefined;
  const input: unknown = config;
  if (!isPlainRecord(input)) {
    return new CapturedSessionConfig('Session config must be an object.', undefined, undefined, undefined);
  }
  const unknownTop = findUnknownFieldMessage(input, configFields, 'Session config');
  if (unknownTop !== undefined) {
    return new CapturedSessionConfig(unknownTop, undefined, undefined, undefined);
  }

  const rawInitialViewport: unknown = Reflect.get(input, 'initialViewport');
  let initialViewport: Record<string, unknown> | undefined;
  if (rawInitialViewport !== undefined) {
    if (!isPlainRecord(rawInitialViewport)) {
      return new CapturedSessionConfig('Session initialViewport must be an object.', undefined, undefined, undefined);
    }
    const unknownInitial = findUnknownFieldMessage(rawInitialViewport, viewportFields, 'Session initialViewport');
    if (unknownInitial !== undefined) {
      return new CapturedSessionConfig(unknownInitial, undefined, undefined, undefined);
    }
    initialViewport = {
      x: Reflect.get(rawInitialViewport, 'x'),
      y: Reflect.get(rawInitialViewport, 'y'),
      zoom: Reflect.get(rawInitialViewport, 'zoom'),
    };
  }

  const rawZoomLimits: unknown = Reflect.get(input, 'zoomLimits');
  let zoomLimits: Record<string, unknown> | undefined;
  if (rawZoomLimits !== undefined) {
    if (!isPlainRecord(rawZoomLimits)) {
      return new CapturedSessionConfig('Session zoomLimits must be an object.', undefined, undefined, undefined);
    }
    const unknownZoom = findUnknownFieldMessage(rawZoomLimits, zoomLimitFields, 'Session zoomLimits');
    if (unknownZoom !== undefined) {
      return new CapturedSessionConfig(unknownZoom, undefined, undefined, undefined);
    }
    zoomLimits = {
      minZoom: Reflect.get(rawZoomLimits, 'minZoom'),
      maxZoom: Reflect.get(rawZoomLimits, 'maxZoom'),
    };
  }

  const rawTranslateExtent: unknown = Reflect.get(input, 'translateExtent');
  let translateExtent: Record<string, unknown> | undefined;
  if (rawTranslateExtent !== undefined) {
    if (!isPlainRecord(rawTranslateExtent)) {
      return new CapturedSessionConfig('Session translateExtent must be an object.', undefined, undefined, undefined);
    }
    const unknownExtent = findUnknownFieldMessage(rawTranslateExtent, translateExtentFields, 'Session translateExtent');
    if (unknownExtent !== undefined) {
      return new CapturedSessionConfig(unknownExtent, undefined, undefined, undefined);
    }
    translateExtent = {
      minX: Reflect.get(rawTranslateExtent, 'minX'),
      minY: Reflect.get(rawTranslateExtent, 'minY'),
      maxX: Reflect.get(rawTranslateExtent, 'maxX'),
      maxY: Reflect.get(rawTranslateExtent, 'maxY'),
    };
  }

  return new CapturedSessionConfig(undefined, initialViewport, zoomLimits, translateExtent);
}

function assertConfigFinite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new SessionError('INVALID_CONFIG', `${label} must be a finite number.`);
  }
  return normalizeZero(value);
}

function assertConfigPositive(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new SessionError('INVALID_CONFIG', `${label} must be a finite number greater than zero.`);
  }
  return value;
}

export function resolveSessionConfig(config: SessionConfig | undefined): EffectiveSessionConfig {
  if (config === undefined) {
    return Object.freeze({ initialViewport: defaultViewport, constraints: undefined });
  }
  const captured =
    config instanceof CapturedSessionConfig ? config : (captureSessionConfig(config) as CapturedSessionConfig);
  if (captured.invalidMessage !== undefined) {
    throw new SessionError('INVALID_CONFIG', captured.invalidMessage);
  }

  let zoomLimits: ZoomLimits | undefined;
  if (captured.zoomLimits !== undefined) {
    const rawMin: unknown = captured.zoomLimits.minZoom;
    const rawMax: unknown = captured.zoomLimits.maxZoom;
    const minZoom = rawMin === undefined ? undefined : assertConfigPositive(rawMin, 'Session zoomLimits.minZoom');
    const maxZoom = rawMax === undefined ? undefined : assertConfigPositive(rawMax, 'Session zoomLimits.maxZoom');
    if (minZoom !== undefined && maxZoom !== undefined && minZoom > maxZoom) {
      throw new SessionError(
        'INVALID_CONFIG',
        'Session zoomLimits.minZoom must be less than or equal to zoomLimits.maxZoom.',
      );
    }
    if (minZoom !== undefined || maxZoom !== undefined) {
      zoomLimits = Object.freeze({ minZoom, maxZoom });
    }
  }

  let translateExtent: ViewportTranslateExtent | undefined;
  if (captured.translateExtent !== undefined) {
    const minX = assertConfigFinite(captured.translateExtent.minX, 'Session translateExtent.minX');
    const minY = assertConfigFinite(captured.translateExtent.minY, 'Session translateExtent.minY');
    const maxX = assertConfigFinite(captured.translateExtent.maxX, 'Session translateExtent.maxX');
    const maxY = assertConfigFinite(captured.translateExtent.maxY, 'Session translateExtent.maxY');
    if (minX > maxX) {
      throw new SessionError(
        'INVALID_CONFIG',
        'Session translateExtent.minX must be less than or equal to translateExtent.maxX.',
      );
    }
    if (minY > maxY) {
      throw new SessionError(
        'INVALID_CONFIG',
        'Session translateExtent.minY must be less than or equal to translateExtent.maxY.',
      );
    }
    translateExtent = Object.freeze({ minX, minY, maxX, maxY });
  }

  let rawInitial: Viewport = defaultViewport;
  if (captured.initialViewport !== undefined) {
    rawInitial = Object.freeze({
      x: assertConfigFinite(captured.initialViewport.x, 'Session initialViewport.x'),
      y: assertConfigFinite(captured.initialViewport.y, 'Session initialViewport.y'),
      zoom: assertConfigPositive(captured.initialViewport.zoom, 'Session initialViewport.zoom'),
    });
  }

  const constraints: ViewportConstraints | undefined =
    zoomLimits !== undefined || translateExtent !== undefined
      ? Object.freeze({ zoomLimits, translateExtent })
      : undefined;
  const initialViewport = constraints ? clampViewport(rawInitial, constraints) : rawInitial;
  return Object.freeze({ initialViewport, constraints });
}
