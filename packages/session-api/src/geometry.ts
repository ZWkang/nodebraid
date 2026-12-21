import type { CanvasNode, Point, Size } from '@nodebraid/kernel';

import type {
  FitViewportOptions,
  ScreenPoint,
  Viewport,
  ViewportConstraints,
  ViewportTranslateExtent,
  WorldRect,
  ZoomLimits,
} from './contracts';

interface CapturedZoomLimits {
  readonly minZoom: number | undefined;
  readonly maxZoom: number | undefined;
}

interface CapturedViewportConstraints {
  readonly zoomLimits: CapturedZoomLimits;
  readonly translateExtent: ViewportTranslateExtent | undefined;
}

interface CapturedFitOptions extends CapturedZoomLimits {
  readonly availableWidth: number;
  readonly availableHeight: number;
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function assertObject(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object.`);
  }
}

function assertFinite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${label} must be a finite number.`);
  }
  return normalizeZero(value);
}

function assertPositive(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a finite number greater than 0.`);
  }
  return value;
}

function assertNonNegative(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a finite number greater than or equal to 0.`);
  }
  return normalizeZero(value);
}

function capturePoint(point: unknown, label: string): Point {
  assertObject(point, label);
  const { x, y } = point;
  return {
    x: assertFinite(x, `${label}.x`),
    y: assertFinite(y, `${label}.y`),
  };
}

function captureViewport(viewport: Viewport): Viewport {
  assertObject(viewport, 'viewport');
  const { x, y, zoom } = viewport;
  return {
    x: assertFinite(x, 'viewport.x'),
    y: assertFinite(y, 'viewport.y'),
    zoom: assertPositive(zoom, 'viewport.zoom'),
  };
}

function captureTargetSize(targetSize: Size): Size {
  assertObject(targetSize, 'targetSize');
  const { width, height } = targetSize;
  return {
    width: assertPositive(width, 'targetSize.width'),
    height: assertPositive(height, 'targetSize.height'),
  };
}

function captureWorldRect(rect: WorldRect): WorldRect {
  assertObject(rect, 'rect');
  const { x: rawX, y: rawY, width: rawWidth, height: rawHeight } = rect;
  const x = assertFinite(rawX, 'rect.x');
  const y = assertFinite(rawY, 'rect.y');
  const width = assertNonNegative(rawWidth, 'rect.width');
  const height = assertNonNegative(rawHeight, 'rect.height');
  assertFinite(x + width, 'rect right bound');
  assertFinite(y + height, 'rect bottom bound');
  return { x, y, width, height };
}

function validateZoomBounds(rawMinZoom: unknown, rawMaxZoom: unknown, label: string): CapturedZoomLimits {
  const minZoom = rawMinZoom === undefined ? undefined : assertPositive(rawMinZoom, `${label}.minZoom`);
  const maxZoom = rawMaxZoom === undefined ? undefined : assertPositive(rawMaxZoom, `${label}.maxZoom`);
  if (minZoom !== undefined && maxZoom !== undefined && minZoom > maxZoom) {
    throw new RangeError(`${label}.minZoom must be less than or equal to ${label}.maxZoom.`);
  }
  return { minZoom, maxZoom };
}

function captureZoomLimits(limits: unknown, label = 'limits'): CapturedZoomLimits {
  if (limits === undefined) {
    return { minZoom: undefined, maxZoom: undefined };
  }
  assertObject(limits, label);
  const { minZoom, maxZoom } = limits;
  return validateZoomBounds(minZoom, maxZoom, label);
}

function captureTranslateExtent(extent: unknown, label = 'translateExtent'): ViewportTranslateExtent | undefined {
  if (extent === undefined) return undefined;
  assertObject(extent, label);
  const { minX: rawMinX, minY: rawMinY, maxX: rawMaxX, maxY: rawMaxY } = extent;
  const minX = assertFinite(rawMinX, `${label}.minX`);
  const minY = assertFinite(rawMinY, `${label}.minY`);
  const maxX = assertFinite(rawMaxX, `${label}.maxX`);
  const maxY = assertFinite(rawMaxY, `${label}.maxY`);
  if (minX > maxX) {
    throw new RangeError(`${label}.minX must be less than or equal to ${label}.maxX.`);
  }
  if (minY > maxY) {
    throw new RangeError(`${label}.minY must be less than or equal to ${label}.maxY.`);
  }
  return { minX, minY, maxX, maxY };
}

function captureViewportConstraints(constraints: ViewportConstraints | undefined): CapturedViewportConstraints {
  if (constraints === undefined) {
    return {
      zoomLimits: { minZoom: undefined, maxZoom: undefined },
      translateExtent: undefined,
    };
  }
  assertObject(constraints, 'constraints');
  const { zoomLimits, translateExtent } = constraints;
  return {
    zoomLimits: captureZoomLimits(zoomLimits, 'constraints.zoomLimits'),
    translateExtent: captureTranslateExtent(translateExtent, 'constraints.translateExtent'),
  };
}

function captureFitOptions(options: FitViewportOptions | undefined, target: Size): CapturedFitOptions {
  if (options === undefined) {
    return {
      minZoom: undefined,
      maxZoom: undefined,
      availableWidth: target.width,
      availableHeight: target.height,
    };
  }
  assertObject(options, 'options');
  const { minZoom, maxZoom, padding: rawPadding } = options;
  const limits = validateZoomBounds(minZoom, maxZoom, 'options');
  const padding = rawPadding === undefined ? 0 : assertNonNegative(rawPadding, 'options.padding');
  const availableWidth = target.width - padding * 2;
  const availableHeight = target.height - padding * 2;
  if (
    !Number.isFinite(availableWidth) ||
    !Number.isFinite(availableHeight) ||
    availableWidth <= 0 ||
    availableHeight <= 0
  ) {
    throw new RangeError('Fit viewport padding must leave positive width and height within targetSize.');
  }
  return { ...limits, availableWidth, availableHeight };
}

function clampZoom(zoom: number, limits: CapturedZoomLimits): number {
  let clamped = zoom;
  if (limits.minZoom !== undefined && clamped < limits.minZoom) clamped = limits.minZoom;
  if (limits.maxZoom !== undefined && clamped > limits.maxZoom) clamped = limits.maxZoom;
  return assertPositive(clamped, 'Viewport.zoom');
}

function clampFinite(value: number, min: number, max: number): number {
  if (value < min) return normalizeZero(min);
  if (value > max) return normalizeZero(max);
  return normalizeZero(value);
}

const MIN_NORMAL_NUMBER = 2.2250738585072014e-308;

function zoomAxisOffset(anchor: number, current: number, currentZoom: number, nextZoom: number): number {
  if (anchor === current) return anchor;
  const ratio = nextZoom / currentZoom;
  const diff = anchor - current;
  if (Number.isFinite(ratio) && ratio >= MIN_NORMAL_NUMBER) {
    if (Number.isFinite(diff)) {
      const scaled = diff * ratio;
      if (Number.isFinite(scaled)) return anchor - scaled;
      const halfScaled = (diff / 2) * ratio;
      return Number.isFinite(halfScaled) ? (anchor / 2 - halfScaled) * 2 : Number.POSITIVE_INFINITY;
    }
    return anchor * (1 - ratio) + current * ratio;
  }
  if (!Number.isFinite(diff)) {
    return ratio < MIN_NORMAL_NUMBER ? anchor : Number.POSITIVE_INFINITY;
  }
  const world = diff / currentZoom;
  const scaled =
    Number.isFinite(world) && Math.abs(world) >= MIN_NORMAL_NUMBER ? world * nextZoom : (diff * nextZoom) / currentZoom;
  return Number.isFinite(scaled) ? anchor - scaled : Number.POSITIVE_INFINITY;
}

function computeZoomViewportAtPoint(
  current: Viewport,
  anchor: Point,
  factor: number,
  limits: CapturedZoomLimits,
): Viewport {
  const nextZoom = clampZoom(current.zoom * factor, limits);
  if (nextZoom === current.zoom) {
    return Object.freeze({ x: current.x, y: current.y, zoom: current.zoom });
  }
  const x = assertFinite(zoomAxisOffset(anchor.x, current.x, current.zoom, nextZoom), 'Viewport.x');
  const y = assertFinite(zoomAxisOffset(anchor.y, current.y, current.zoom, nextZoom), 'Viewport.y');
  return Object.freeze({ x, y, zoom: nextZoom });
}

function screenToWorldAxis(screen: number, offset: number, zoom: number): number {
  const diff = screen - offset;
  if (Number.isFinite(diff)) {
    return diff / zoom;
  }
  return screen / zoom - offset / zoom;
}

function scaledOffsetSum(factor: number, scale: number, offset: number): number {
  const product = factor * scale;
  if (Number.isFinite(product)) {
    return product + offset;
  }
  const halfProduct = Math.abs(factor) >= scale ? (factor / 2) * scale : factor * (scale / 2);
  return (halfProduct + offset / 2) * 2;
}

function computeFitViewport(rect: WorldRect, target: Size, options: CapturedFitOptions): Viewport {
  const rawZoom =
    rect.width === 0 && rect.height === 0
      ? (options.maxZoom ?? 1)
      : rect.width === 0
        ? options.availableHeight / rect.height
        : rect.height === 0
          ? options.availableWidth / rect.width
          : Math.min(options.availableWidth / rect.width, options.availableHeight / rect.height);
  const zoom = clampZoom(rawZoom, options);
  const centerX = assertFinite(rect.x + rect.width / 2, 'WorldRect center.x');
  const centerY = assertFinite(rect.y + rect.height / 2, 'WorldRect center.y');
  const x = assertFinite(scaledOffsetSum(-centerX, zoom, target.width / 2), 'Viewport.x');
  const y = assertFinite(scaledOffsetSum(-centerY, zoom, target.height / 2), 'Viewport.y');
  return Object.freeze({ x, y, zoom });
}

export function createWorldRect(start: Point, end: Point): WorldRect {
  const startPoint = capturePoint(start, 'start');
  const endPoint = capturePoint(end, 'end');
  const width = assertFinite(Math.abs(endPoint.x - startPoint.x), 'WorldRect width');
  const height = assertFinite(Math.abs(endPoint.y - startPoint.y), 'WorldRect height');
  return Object.freeze({
    x: normalizeZero(Math.min(startPoint.x, endPoint.x)),
    y: normalizeZero(Math.min(startPoint.y, endPoint.y)),
    width,
    height,
  });
}

export function worldToScreen(point: Point, viewport: Viewport): ScreenPoint {
  const worldPoint = capturePoint(point, 'point');
  const current = captureViewport(viewport);
  const x = assertFinite(scaledOffsetSum(worldPoint.x, current.zoom, current.x), 'ScreenPoint.x');
  const y = assertFinite(scaledOffsetSum(worldPoint.y, current.zoom, current.y), 'ScreenPoint.y');
  return Object.freeze({ x, y });
}

export function screenToWorld(point: ScreenPoint, viewport: Viewport): Point {
  const screenPoint = capturePoint(point, 'point');
  const current = captureViewport(viewport);
  const x = assertFinite(screenToWorldAxis(screenPoint.x, current.x, current.zoom), 'Point.x');
  const y = assertFinite(screenToWorldAxis(screenPoint.y, current.y, current.zoom), 'Point.y');
  return Object.freeze({ x, y });
}

export function getVisibleWorldRect(viewport: Viewport, targetSize: Size): WorldRect {
  const current = captureViewport(viewport);
  const target = captureTargetSize(targetSize);
  const x = assertFinite(-current.x / current.zoom, 'Visible WorldRect.x');
  const y = assertFinite(-current.y / current.zoom, 'Visible WorldRect.y');
  const width = assertPositive(target.width / current.zoom, 'Visible WorldRect.width');
  const height = assertPositive(target.height / current.zoom, 'Visible WorldRect.height');
  assertFinite(x + width, 'Visible WorldRect right bound');
  assertFinite(y + height, 'Visible WorldRect bottom bound');
  return Object.freeze({ x, y, width, height });
}

export function getNodesBounds(nodes: readonly Pick<CanvasNode, 'position' | 'size'>[]): WorldRect | null {
  if (!Array.isArray(nodes)) {
    throw new TypeError('nodes must be an array.');
  }
  const length: unknown = nodes.length;
  if (typeof length !== 'number') {
    throw new TypeError('nodes length must be a number.');
  }
  if (!Number.isSafeInteger(length) || length < 0 || length > 0xffff_ffff) {
    throw new RangeError('nodes length must be a valid array length.');
  }
  if (length === 0) return null;

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(nodes, index)) {
      throw new TypeError(`nodes[${index}] must be an own entry.`);
    }
    const node = nodes[index];
    assertObject(node, `nodes[${index}]`);
    const { position, size } = node;
    const { x, y } = capturePoint(position, `nodes[${index}].position`);
    let width = 0;
    let height = 0;
    if (size !== undefined) {
      assertObject(size, `nodes[${index}].size`);
      const { width: rawWidth, height: rawHeight } = size;
      width = assertNonNegative(rawWidth, `nodes[${index}].size.width`);
      height = assertNonNegative(rawHeight, `nodes[${index}].size.height`);
    }
    const right = assertFinite(x + width, `nodes[${index}] right bound`);
    const bottom = assertFinite(y + height, `nodes[${index}] bottom bound`);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (right > maxX) maxX = right;
    if (bottom > maxY) maxY = bottom;
  }

  const width = assertFinite(maxX - minX, 'Nodes bounds width');
  const height = assertFinite(maxY - minY, 'Nodes bounds height');
  return Object.freeze({
    x: normalizeZero(minX),
    y: normalizeZero(minY),
    width,
    height,
  });
}

export function zoomViewportAtPoint(
  viewport: Viewport,
  anchor: ScreenPoint,
  factor: number,
  limits?: ZoomLimits,
): Viewport {
  const current = captureViewport(viewport);
  const capturedAnchor = capturePoint(anchor, 'anchor');
  const capturedFactor = assertPositive(factor, 'factor');
  const capturedLimits = captureZoomLimits(limits);
  return computeZoomViewportAtPoint(current, capturedAnchor, capturedFactor, capturedLimits);
}

export function zoomViewportAtCenter(
  viewport: Viewport,
  targetSize: Size,
  factor: number,
  limits?: ZoomLimits,
): Viewport {
  const current = captureViewport(viewport);
  const target = captureTargetSize(targetSize);
  const capturedFactor = assertPositive(factor, 'factor');
  const capturedLimits = captureZoomLimits(limits);
  return computeZoomViewportAtPoint(
    current,
    { x: target.width / 2, y: target.height / 2 },
    capturedFactor,
    capturedLimits,
  );
}

export function centerViewportOnPoint(viewport: Viewport, point: Point, targetSize: Size): Viewport {
  const current = captureViewport(viewport);
  const worldPoint = capturePoint(point, 'point');
  const target = captureTargetSize(targetSize);
  const x = assertFinite(scaledOffsetSum(-worldPoint.x, current.zoom, target.width / 2), 'Viewport.x');
  const y = assertFinite(scaledOffsetSum(-worldPoint.y, current.zoom, target.height / 2), 'Viewport.y');
  return Object.freeze({ x, y, zoom: current.zoom });
}

export function clampViewport(viewport: Viewport, constraints?: ViewportConstraints): Viewport {
  const current = captureViewport(viewport);
  const captured = captureViewportConstraints(constraints);
  const zoom = clampZoom(current.zoom, captured.zoomLimits);
  const extent = captured.translateExtent;
  const x = extent === undefined ? current.x : clampFinite(current.x, extent.minX, extent.maxX);
  const y = extent === undefined ? current.y : clampFinite(current.y, extent.minY, extent.maxY);
  return Object.freeze({ x, y, zoom });
}

export function fitViewportToRect(rect: WorldRect, targetSize: Size, options?: FitViewportOptions): Viewport {
  const capturedRect = captureWorldRect(rect);
  const target = captureTargetSize(targetSize);
  const capturedOptions = captureFitOptions(options, target);
  return computeFitViewport(capturedRect, target, capturedOptions);
}

export function fitViewport(
  nodes: readonly Pick<CanvasNode, 'position' | 'size'>[],
  targetSize: Size,
  options?: FitViewportOptions,
): Viewport | null {
  const target = captureTargetSize(targetSize);
  const capturedOptions = captureFitOptions(options, target);
  const bounds = getNodesBounds(nodes);
  if (!bounds) return null;
  return computeFitViewport(bounds, target, capturedOptions);
}
