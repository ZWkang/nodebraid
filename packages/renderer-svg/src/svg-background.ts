import type { Size } from '@nodebraid/kernel';
import type { Viewport } from '@nodebraid/session-api';

import { screenToWorldAxis } from './hit-test';
import { clampFiniteCoordinate } from './projection-index';
import type { NormalizedBackgroundConfig } from './svg-config';
import { createSvgElement, setElementAttribute, type DomMutationJournal } from './svg-projection';

let nextBackgroundPatternInstanceId = 1;

/** @internal */
export interface SvgBackgroundLayerState {
  readonly config: NormalizedBackgroundConfig;
  readonly patternId: string;
  readonly layer: SVGGElement;
  readonly pattern: SVGPatternElement;
  readonly primitive: SVGCircleElement | SVGPathElement;
  readonly rect: SVGRectElement;
}

/** @internal Computes the smallest power-of-2 multiple of `gap` whose screen spacing is >= `minScreenGap`. */
export function computeAdaptiveBackgroundStep(gap: number, zoom: number, minScreenGap: number): number {
  if (
    !Number.isFinite(gap) ||
    gap <= 0 ||
    !Number.isFinite(zoom) ||
    zoom <= 0 ||
    !Number.isFinite(minScreenGap) ||
    minScreenGap <= 0
  ) {
    return gap;
  }
  if (gap * zoom >= minScreenGap) return gap;

  let step = gap;
  let remaining = Math.max(0, Math.floor(Math.log2(minScreenGap) - Math.log2(gap) - Math.log2(zoom)));
  while (remaining > 0) {
    const chunk = Math.min(remaining, 1023);
    const next = step * 2 ** chunk;
    if (Number.isFinite(next)) {
      step = next;
      remaining -= chunk;
    } else {
      const maxStepExp = Math.max(0, 1023 - Math.floor(Math.log2(step)));
      if (maxStepExp > 0) {
        const candidate = step * 2 ** maxStepExp;
        if (Number.isFinite(candidate)) step = candidate;
      }
      while (Number.isFinite(step * 2)) {
        step *= 2;
      }
      return step;
    }
  }

  while (step > gap && (step / 2) * zoom >= minScreenGap) {
    step /= 2;
  }
  while (step * zoom < minScreenGap && Number.isFinite(step * 2)) {
    step *= 2;
  }
  return step;
}

/** @internal Creates the non-interactive `.nodebraid-renderer-svg__background` layer with an instance-scoped `<pattern>`. */
export function createBackgroundLayer(document: Document, config: NormalizedBackgroundConfig): SvgBackgroundLayerState {
  const patternId = `nodebraid-renderer-svg-bg-${nextBackgroundPatternInstanceId}`;
  nextBackgroundPatternInstanceId += 1;

  const layer = createSvgElement(document, 'g');
  layer.setAttribute('class', 'nodebraid-renderer-svg__background');
  layer.setAttribute('data-nodebraid-background', config.variant);
  layer.setAttribute('data-nodebraid-background-gap', String(config.gap));
  layer.setAttribute('pointer-events', 'none');

  const defs = createSvgElement(document, 'defs');
  const pattern = createSvgElement(document, 'pattern');
  const half = config.gap / 2;
  pattern.setAttribute('id', patternId);
  pattern.setAttribute('patternUnits', 'userSpaceOnUse');
  pattern.setAttribute('x', String(-half));
  pattern.setAttribute('y', String(-half));
  pattern.setAttribute('width', String(config.gap));
  pattern.setAttribute('height', String(config.gap));

  let primitive: SVGCircleElement | SVGPathElement;
  const clampedSize = Math.min(config.size, half);
  if (config.variant === 'dots') {
    const circle = createSvgElement(document, 'circle');
    circle.setAttribute('class', 'nodebraid-renderer-svg__background-dot');
    circle.setAttribute('cx', String(half));
    circle.setAttribute('cy', String(half));
    circle.setAttribute('r', String(clampedSize));
    circle.setAttribute('fill', config.color);
    primitive = circle;
  } else {
    const path = createSvgElement(document, 'path');
    path.setAttribute('class', 'nodebraid-renderer-svg__background-line');
    path.setAttribute('d', `M 0 ${half} H ${config.gap} M ${half} 0 V ${config.gap}`);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', config.color);
    path.setAttribute('stroke-width', String(clampedSize));
    primitive = path;
  }

  pattern.append(primitive);
  defs.append(pattern);

  const rect = createSvgElement(document, 'rect');
  rect.setAttribute('class', 'nodebraid-renderer-svg__background-rect');
  rect.setAttribute('x', '0');
  rect.setAttribute('y', '0');
  rect.setAttribute('width', '0');
  rect.setAttribute('height', '0');
  rect.setAttribute('fill', `url(#${patternId})`);

  layer.append(defs, rect);
  return { config, patternId, layer, pattern, primitive, rect };
}

/** @internal Updates the world-aligned `<pattern>` step and visible world coverage `<rect>` atomically. */
export function updateBackgroundLayer(
  state: SvgBackgroundLayerState,
  viewport: Viewport,
  targetSize: Size,
  journal?: DomMutationJournal,
): void {
  const { config, layer, pattern, primitive, rect } = state;
  const zoom = viewport.zoom;
  const step = computeAdaptiveBackgroundStep(config.gap, zoom, config.minScreenGap);
  const half = step / 2;
  const worldSize = Math.min(config.size / zoom, half);

  setElementAttribute(layer, 'data-nodebraid-background-gap', String(step), journal);
  setElementAttribute(pattern, 'x', String(-half), journal);
  setElementAttribute(pattern, 'y', String(-half), journal);
  setElementAttribute(pattern, 'width', String(step), journal);
  setElementAttribute(pattern, 'height', String(step), journal);

  if (config.variant === 'dots') {
    setElementAttribute(primitive, 'cx', String(half), journal);
    setElementAttribute(primitive, 'cy', String(half), journal);
    setElementAttribute(primitive, 'r', String(worldSize), journal);
  } else {
    setElementAttribute(primitive, 'd', `M 0 ${half} H ${step} M ${half} 0 V ${step}`, journal);
    setElementAttribute(primitive, 'stroke-width', String(worldSize), journal);
  }

  const minX = clampFiniteCoordinate(-viewport.x / zoom - step);
  const minY = clampFiniteCoordinate(-viewport.y / zoom - step);
  const maxX = Math.max(minX, clampFiniteCoordinate(screenToWorldAxis(targetSize.width, viewport.x, zoom) + step));
  const maxY = Math.max(minY, clampFiniteCoordinate(screenToWorldAxis(targetSize.height, viewport.y, zoom) + step));
  const width = Math.max(0, clampFiniteCoordinate(maxX - minX));
  const height = Math.max(0, clampFiniteCoordinate(maxY - minY));

  setElementAttribute(rect, 'x', String(minX), journal);
  setElementAttribute(rect, 'y', String(minY), journal);
  setElementAttribute(rect, 'width', String(width), journal);
  setElementAttribute(rect, 'height', String(height), journal);
}
