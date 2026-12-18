import type { EdgeId } from '@nodebraid/kernel';
import type { EdgeGeometry } from './edge-geometry';
import type { DomMutationJournal } from './svg-projection';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

export function createRoutedEdgeElement(document: Document, id: EdgeId, geometry: EdgeGeometry): SVGGElement {
  const element = document.createElementNS(SVG_NAMESPACE, 'g');
  element.setAttribute('class', 'nodebraid-renderer-svg__edge');
  element.setAttribute('data-nodebraid-edge-id', id);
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
  const arrow = document.createElementNS(SVG_NAMESPACE, 'path');
  arrow.setAttribute('class', 'nodebraid-renderer-svg__edge-arrow');
  arrow.setAttribute('data-nodebraid-edge-arrow', '');
  arrow.setAttribute('d', geometry.arrowData);
  const visuals: SVGElement[] = [path, arrow];
  if (geometry.label !== undefined) {
    const label = document.createElementNS(SVG_NAMESPACE, 'text');
    label.setAttribute('class', 'nodebraid-renderer-svg__edge-label');
    label.setAttribute('data-nodebraid-edge-label', '');
    label.setAttribute('x', String(geometry.labelPoint.x));
    label.setAttribute('y', String(geometry.labelPoint.y));
    label.setAttribute('text-anchor', 'middle');
    label.textContent = geometry.label;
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
): void {
  const hasLabel = geometry.label !== undefined;
  const expectedCount = hasLabel ? 3 : 2;
  if (existing.localName === 'g' && existing.childNodes.length === expectedCount) {
    const path = existing.childNodes[0];
    const arrow = existing.childNodes[1];
    const label = hasLabel ? existing.childNodes[2] : undefined;
    if (
      isSvgChildElement(path, 'path', 'data-nodebraid-edge-path') &&
      isSvgChildElement(arrow, 'path', 'data-nodebraid-edge-arrow') &&
      (!hasLabel || isSvgChildElement(label, 'text', 'data-nodebraid-edge-label'))
    ) {
      journal.setAttribute(path, 'data-nodebraid-edge-path', geometry.path);
      journal.setAttribute(path, 'd', geometry.pathData);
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
