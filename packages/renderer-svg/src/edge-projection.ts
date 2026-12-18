import type { EdgeId } from '@nodebraid/kernel';
import type { EdgeGeometry } from './edge-geometry';
import type { DomMutationJournal } from './svg-projection';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const DEFAULT_DASH_ARRAY = '6 4';
const LABEL_LINE_HEIGHT = 16;
const LABEL_CHAR_WIDTH = 7;
const LABEL_PILL_PADDING_X = 8;
const LABEL_PILL_PADDING_Y = 4;

/** @internal Splits an edge label into normalized lines with optional `maxLines` truncation. */
export function splitEdgeLabelLines(
  label: string,
  maxLines?: number,
): Readonly<{ readonly lines: readonly string[]; readonly truncated: boolean }> {
  const rawLines = label.split(/\r\n|\r|\n/);
  if (maxLines !== undefined && rawLines.length > maxLines) {
    return Object.freeze({
      lines: Object.freeze(rawLines.slice(0, maxLines)),
      truncated: true,
    });
  }
  return Object.freeze({
    lines: Object.freeze(rawLines),
    truncated: false,
  });
}

export function createRoutedEdgeElement(
  document: Document,
  id: EdgeId,
  edgeType: string,
  geometry: EdgeGeometry,
): SVGGElement {
  const element = document.createElementNS(SVG_NAMESPACE, 'g');
  element.setAttribute('class', 'nodebraid-renderer-svg__edge');
  element.setAttribute('data-nodebraid-edge-id', id);
  element.setAttribute('data-nodebraid-edge-type', edgeType);
  appendEdgeVisuals(element, geometry);
  return element;
}

export function appendEdgeVisuals(element: SVGGElement, geometry: EdgeGeometry): void {
  const document = element.ownerDocument;
  element.append(...createEdgeVisualNodes(document, geometry));
}

function createEdgeVisualNodes(document: Document, geometry: EdgeGeometry): SVGElement[] {
  const path = document.createElementNS(SVG_NAMESPACE, 'path');
  path.setAttribute('class', 'nodebraid-renderer-svg__edge-path');
  path.setAttribute('data-nodebraid-edge-path', geometry.path);
  path.setAttribute('d', geometry.pathData);
  path.setAttribute('fill', 'none');
  if (geometry.dashed === true) {
    path.setAttribute('stroke-dasharray', DEFAULT_DASH_ARRAY);
    path.setAttribute('data-nodebraid-edge-dashed', 'true');
  } else if (typeof geometry.dashed === 'string') {
    path.setAttribute('stroke-dasharray', geometry.dashed);
    path.setAttribute('data-nodebraid-edge-dashed', geometry.dashed);
  }
  if (geometry.animated === true) {
    path.setAttribute('data-nodebraid-edge-animated', 'true');
  }
  const visuals: SVGElement[] = [path];

  const arrowMode = geometry.arrow ?? 'end';
  if (arrowMode === 'end') {
    const arrow = document.createElementNS(SVG_NAMESPACE, 'path');
    arrow.setAttribute('class', 'nodebraid-renderer-svg__edge-arrow');
    arrow.setAttribute('data-nodebraid-edge-arrow', '');
    arrow.setAttribute('d', geometry.arrowData);
    visuals.push(arrow);
  } else if (arrowMode === 'start' && geometry.startArrowData !== undefined) {
    const startArrow = document.createElementNS(SVG_NAMESPACE, 'path');
    startArrow.setAttribute('class', 'nodebraid-renderer-svg__edge-arrow nodebraid-renderer-svg__edge-arrow--start');
    startArrow.setAttribute('data-nodebraid-edge-arrow', 'start');
    startArrow.setAttribute('d', geometry.startArrowData);
    visuals.push(startArrow);
  } else if (arrowMode === 'both') {
    if (geometry.startArrowData !== undefined) {
      const startArrow = document.createElementNS(SVG_NAMESPACE, 'path');
      startArrow.setAttribute('class', 'nodebraid-renderer-svg__edge-arrow nodebraid-renderer-svg__edge-arrow--start');
      startArrow.setAttribute('data-nodebraid-edge-arrow', 'start');
      startArrow.setAttribute('d', geometry.startArrowData);
      visuals.push(startArrow);
    }
    const endArrow = document.createElementNS(SVG_NAMESPACE, 'path');
    endArrow.setAttribute('class', 'nodebraid-renderer-svg__edge-arrow nodebraid-renderer-svg__edge-arrow--end');
    endArrow.setAttribute('data-nodebraid-edge-arrow', 'end');
    endArrow.setAttribute('d', geometry.arrowData);
    visuals.push(endArrow);
  }

  if (geometry.label !== undefined) {
    const labelStyle = geometry.labelStyle;
    const { lines, truncated } = splitEdgeLabelLines(geometry.label, labelStyle?.maxLines);
    const pill = labelStyle?.pill === true;

    if (pill) {
      let maxChars = 1;
      for (const line of lines) {
        if (line.length > maxChars) maxChars = line.length;
      }
      const pillWidth = maxChars * LABEL_CHAR_WIDTH + LABEL_PILL_PADDING_X * 2;
      const pillHeight = lines.length * LABEL_LINE_HEIGHT + LABEL_PILL_PADDING_Y * 2;
      const pillRect = document.createElementNS(SVG_NAMESPACE, 'rect');
      pillRect.setAttribute('class', 'nodebraid-renderer-svg__edge-label-pill');
      pillRect.setAttribute('data-nodebraid-edge-label-pill', '');
      pillRect.setAttribute('x', String(geometry.labelPoint.x - pillWidth / 2));
      pillRect.setAttribute('y', String(geometry.labelPoint.y - pillHeight / 2));
      pillRect.setAttribute('width', String(pillWidth));
      pillRect.setAttribute('height', String(pillHeight));
      pillRect.setAttribute('rx', '6');
      pillRect.setAttribute('ry', '6');
      visuals.push(pillRect);
    }

    const label = document.createElementNS(SVG_NAMESPACE, 'text');
    const customClass = labelStyle?.className?.trim();
    label.setAttribute(
      'class',
      customClass && customClass.length > 0
        ? `nodebraid-renderer-svg__edge-label ${customClass}`
        : 'nodebraid-renderer-svg__edge-label',
    );
    label.setAttribute('data-nodebraid-edge-label', '');
    if (truncated) label.setAttribute('data-nodebraid-edge-label-truncated', 'true');
    label.setAttribute('x', String(geometry.labelPoint.x));
    label.setAttribute('text-anchor', 'middle');
    if (pill) label.setAttribute('dominant-baseline', 'central');

    if (lines.length <= 1) {
      label.setAttribute('y', String(geometry.labelPoint.y));
      label.textContent = lines[0] ?? '';
    } else {
      const startY = geometry.labelPoint.y - ((lines.length - 1) * LABEL_LINE_HEIGHT) / 2;
      label.setAttribute('y', String(startY));
      for (let index = 0; index < lines.length; index += 1) {
        const tspan = document.createElementNS(SVG_NAMESPACE, 'tspan');
        tspan.setAttribute('x', String(geometry.labelPoint.x));
        tspan.setAttribute('dy', index === 0 ? '0' : String(LABEL_LINE_HEIGHT));
        tspan.textContent = lines[index]!;
        label.append(tspan);
      }
    }
    visuals.push(label);
  }
  return visuals;
}

function isSvgChildElement(
  node: ChildNode | undefined,
  localName: string,
  requiredAttribute: string,
): node is SVGElement {
  if (node === undefined || node.nodeType !== 1) return false;
  const element = node as Element;
  return (
    element.namespaceURI === SVG_NAMESPACE && element.localName === localName && element.hasAttribute(requiredAttribute)
  );
}

export function updateRoutedEdgeElement(
  existing: SVGElement,
  geometry: EdgeGeometry,
  document: Document,
  journal: DomMutationJournal,
  edgeType?: string,
): void {
  if (edgeType !== undefined) {
    journal.setAttribute(existing, 'data-nodebraid-edge-type', edgeType);
  }
  const hasLabel = geometry.label !== undefined;
  const isSimpleSingleLine =
    (geometry.arrow ?? 'end') === 'end' &&
    geometry.labelStyle === undefined &&
    (!hasLabel || !/[\r\n]/.test(geometry.label!));
  const expectedCount = hasLabel ? 3 : 2;
  if (isSimpleSingleLine && existing.localName === 'g' && existing.childNodes.length === expectedCount) {
    const path = existing.childNodes[0];
    const arrow = existing.childNodes[1];
    const label = hasLabel ? existing.childNodes[2] : undefined;
    if (
      isSvgChildElement(path, 'path', 'data-nodebraid-edge-path') &&
      isSvgChildElement(arrow, 'path', 'data-nodebraid-edge-arrow') &&
      arrow.getAttribute('data-nodebraid-edge-arrow') === '' &&
      (!hasLabel ||
        (isSvgChildElement(label, 'text', 'data-nodebraid-edge-label') &&
          label.childElementCount === 0 &&
          label.getAttribute('class') === 'nodebraid-renderer-svg__edge-label' &&
          !label.hasAttribute('data-nodebraid-edge-label-truncated')))
    ) {
      journal.setAttribute(path, 'data-nodebraid-edge-path', geometry.path);
      journal.setAttribute(path, 'd', geometry.pathData);
      if (geometry.dashed === true) {
        journal.setAttribute(path, 'stroke-dasharray', DEFAULT_DASH_ARRAY);
        journal.setAttribute(path, 'data-nodebraid-edge-dashed', 'true');
      } else if (typeof geometry.dashed === 'string') {
        journal.setAttribute(path, 'stroke-dasharray', geometry.dashed);
        journal.setAttribute(path, 'data-nodebraid-edge-dashed', geometry.dashed);
      } else {
        journal.removeAttribute(path, 'stroke-dasharray');
        journal.removeAttribute(path, 'data-nodebraid-edge-dashed');
      }
      if (geometry.animated === true) {
        journal.setAttribute(path, 'data-nodebraid-edge-animated', 'true');
      } else {
        journal.removeAttribute(path, 'data-nodebraid-edge-animated');
      }
      journal.setAttribute(arrow, 'd', geometry.arrowData);
      if (hasLabel && label !== undefined) {
        const labelElement = label as SVGElement;
        journal.setAttribute(labelElement, 'x', String(geometry.labelPoint.x));
        journal.setAttribute(labelElement, 'y', String(geometry.labelPoint.y));
        journal.setTextContent(labelElement, geometry.label!);
      }
      return;
    }
  }
  journal.replaceChildren(existing, createEdgeVisualNodes(document, geometry));
}

export function applyRoutedEdgeGeometries(
  geometries: ReadonlyMap<EdgeId, EdgeGeometry>,
  edgeElements: ReadonlyMap<EdgeId, SVGElement>,
  document: Document,
  journal: DomMutationJournal,
): void {
  for (const id of geometries.keys()) {
    if (!edgeElements.has(id)) throw new Error('Accepted Edge element is missing.');
  }
  for (const [id, geometry] of geometries) {
    updateRoutedEdgeElement(edgeElements.get(id)!, geometry, document, journal);
  }
}
