import type { CanvasNode } from '@nodebraid/core';

import type { ExampleRuntime } from './create-example-runtime';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const XMLNS_NAMESPACE = 'http://www.w3.org/2000/xmlns/';
const STRIPPED_ATTRIBUTES = ['data-nodebraid-selected', 'data-nodebraid-reconnecting'] as const;

const svgExportStyles = [
  ".nodebraid-renderer-svg { font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }",
  '.nodebraid-renderer-svg__node { fill: #f8faff; stroke: #4263eb; stroke-width: 2; }',
  '.example-node-label { fill: #14213d; stroke: none; font-size: 14px; font-weight: 600; }',
  '.nodebraid-renderer-svg__edge { color: #7180a0; stroke: #7180a0; stroke-width: 2; }',
  '[data-nodebraid-edge-path] { fill: none; }',
  '[data-nodebraid-edge-arrow] { fill: #7180a0; stroke: none; }',
  '[data-nodebraid-edge-label] { fill: #7180a0; stroke: #ffffff; stroke-width: 4; paint-order: stroke; font-size: 12px; text-anchor: middle; }',
].join('\n');

export const svgExportPadding = 24;

export interface SvgBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface SvgViewBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function canExportSvg(nodes: readonly CanvasNode[]): boolean {
  return nodes.length > 0;
}

export function computeSvgExportViewBox(
  nodes: readonly CanvasNode[],
  extraBounds: readonly SvgBounds[] = [],
  padding = svgExportPadding,
): SvgViewBox | null {
  if (!canExportSvg(nodes)) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const include = (x0: number, y0: number, x1: number, y1: number) => {
    if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return;
    if (x0 < minX) minX = x0;
    if (y0 < minY) minY = y0;
    if (x1 > maxX) maxX = x1;
    if (y1 > maxY) maxY = y1;
  };

  for (const node of nodes) {
    const x = node.position.x;
    const y = node.position.y;
    const right = x + (node.size?.width ?? 0);
    const bottom = y + (node.size?.height ?? 0);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(right) || !Number.isFinite(bottom)) {
      return null;
    }
    include(x, y, right, bottom);
  }
  for (const bounds of extraBounds) {
    include(bounds.minX, bounds.minY, bounds.maxX, bounds.maxY);
  }
  if (!Number.isFinite(minX)) return null;
  const x = minX - padding;
  const y = minY - padding;
  const width = maxX - minX + padding * 2;
  const height = maxY - minY + padding * 2;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)) {
    return null;
  }
  return { x, y, width, height };
}

// Parses the absolute M/L/C/Z path grammar emitted by @nodebraid/renderer-svg; returns null on unsupported or truncated paths.
export function parseSvgPathBounds(pathData: string): SvgBounds | null {
  const tokens = pathData.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|[^\s,]+/g);
  if (!tokens) return null;

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const includeAxis = (axis: 'x' | 'y', value: number) => {
    if (!Number.isFinite(value)) return;
    if (axis === 'x') {
      if (value < minX) minX = value;
      if (value > maxX) maxX = value;
    } else {
      if (value < minY) minY = value;
      if (value > maxY) maxY = value;
    }
  };
  const includePoint = (x: number, y: number) => {
    includeAxis('x', x);
    includeAxis('y', y);
  };

  let index = 0;
  let command = '';
  let hasPosition = false;
  let currentX = 0;
  let currentY = 0;
  let startX = 0;
  let startY = 0;

  const isCommand = (token: string | undefined): token is string => token !== undefined && /^[a-zA-Z]$/.test(token);
  const nextNumber = (): number | null => {
    const token = tokens[index];
    if (token === undefined || isCommand(token)) return null;
    index += 1;
    const value = Number(token);
    return Number.isFinite(value) ? value : null;
  };

  while (index < tokens.length) {
    if (isCommand(tokens[index])) {
      command = tokens[index]!;
      index += 1;
    } else if (!command) {
      return null;
    }

    if (command === 'Z') {
      if (!hasPosition) return null;
      currentX = startX;
      currentY = startY;
      command = '';
      continue;
    }

    if (command === 'M' || command === 'L') {
      if (command === 'L' && !hasPosition) return null;
      const x = nextNumber();
      const y = nextNumber();
      if (x === null || y === null) return null;
      currentX = x;
      currentY = y;
      hasPosition = true;
      if (command === 'M') {
        startX = currentX;
        startY = currentY;
        command = 'L';
      }
      includePoint(currentX, currentY);
    } else if (command === 'C') {
      if (!hasPosition) return null;
      const x1 = nextNumber();
      const y1 = nextNumber();
      const x2 = nextNumber();
      const y2 = nextNumber();
      const x = nextNumber();
      const y = nextNumber();
      if (x1 === null || y1 === null || x2 === null || y2 === null || x === null || y === null) return null;
      for (const value of cubicAxisExtrema(currentX, x1, x2, x)) includeAxis('x', value);
      for (const value of cubicAxisExtrema(currentY, y1, y2, y)) includeAxis('y', value);
      currentX = x;
      currentY = y;
    } else {
      return null;
    }
  }

  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

export function buildStandaloneSvg(target: SVGSVGElement, nodes: readonly CanvasNode[]): SVGSVGElement | null {
  if (!canExportSvg(nodes)) return null;
  const projection = Array.from(target.children).find((child) =>
    child.hasAttribute('data-nodebraid-renderer-svg-root'),
  );
  const containersLayer = projection?.querySelector('.nodebraid-renderer-svg__containers');
  const edgesLayer = projection?.querySelector('.nodebraid-renderer-svg__edges');
  const nodesLayer = projection?.querySelector('.nodebraid-renderer-svg__nodes');
  if (!projection || !edgesLayer || !nodesLayer) {
    throw new Error('Expected a mounted SVG Renderer projection before exporting SVG.');
  }

  const doc = target.ownerDocument;
  const svg = doc.createElementNS(SVG_NAMESPACE, 'svg');
  svg.setAttributeNS(XMLNS_NAMESPACE, 'xmlns', SVG_NAMESPACE);

  const style = doc.createElementNS(SVG_NAMESPACE, 'style');
  style.textContent = svgExportStyles;
  svg.append(style);

  for (const child of Array.from(target.children)) {
    if (child.localName === 'defs') svg.append(child.cloneNode(true));
  }

  const background = doc.createElementNS(SVG_NAMESPACE, 'rect');
  background.setAttribute('data-export-background', '');
  svg.append(background);

  const clonedContainers = containersLayer ? (containersLayer.cloneNode(true) as Element) : null;
  const clonedEdges = edgesLayer.cloneNode(true) as Element;
  const clonedNodes = nodesLayer.cloneNode(true) as Element;
  if (clonedContainers) {
    stripTransientAttributes(clonedContainers);
    sanitizeElementTextNodes(clonedContainers);
  }
  stripTransientAttributes(clonedEdges);
  stripTransientAttributes(clonedNodes);
  sanitizeElementTextNodes(clonedEdges);
  sanitizeElementTextNodes(clonedNodes);

  const diagramRoot = doc.createElementNS(SVG_NAMESPACE, 'g');
  diagramRoot.setAttribute('class', 'nodebraid-renderer-svg');
  diagramRoot.setAttribute('data-nodebraid-renderer-svg-root', '');
  if (clonedContainers) diagramRoot.append(clonedContainers, clonedEdges, clonedNodes);
  else diagramRoot.append(clonedEdges, clonedNodes);
  svg.append(diagramRoot);

  const measured = measureWorldLayerBounds(svg, clonedEdges, clonedNodes, clonedContainers);
  const extraBounds: SvgBounds[] = [];
  if (measured.containers) extraBounds.push(measured.containers);
  if (measured.edges) extraBounds.push(measured.edges);
  else extraBounds.push(...extractSvgLayerBounds(clonedEdges));
  if (measured.nodes) extraBounds.push(measured.nodes);

  const viewBox = computeSvgExportViewBox(nodes, extraBounds);
  if (!viewBox) return null;

  const x = formatSvgNumber(viewBox.x);
  const y = formatSvgNumber(viewBox.y);
  const width = formatSvgNumber(viewBox.width);
  const height = formatSvgNumber(viewBox.height);

  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  svg.setAttribute('viewBox', `${x} ${y} ${width} ${height}`);

  background.setAttribute('x', x);
  background.setAttribute('y', y);
  background.setAttribute('width', width);
  background.setAttribute('height', height);
  background.setAttribute('fill', '#ffffff');

  return svg;
}

export function serializeExampleSvg(target: SVGSVGElement, nodes: readonly CanvasNode[]): string | null {
  const svg = buildStandaloneSvg(target, nodes);
  if (!svg) return null;
  return sanitizeXmlText(new XMLSerializer().serializeToString(svg));
}

export function downloadExampleSvg(runtime: Pick<ExampleRuntime, 'kernel'>, target: SVGSVGElement): void {
  const svg = serializeExampleSvg(target, runtime.kernel.read().snapshot.nodes);
  if (svg === null) return;
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'nodebraid-canvas.svg';
  try {
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

function stripTransientAttributes(layer: Element): void {
  for (const attribute of STRIPPED_ATTRIBUTES) layer.removeAttribute(attribute);
  for (const child of Array.from(layer.children)) stripTransientAttributes(child);
}

function extractSvgLayerBounds(layer: Element): SvgBounds[] {
  const bounds: SvgBounds[] = [];
  for (const path of Array.from(layer.querySelectorAll('path'))) {
    const d = path.getAttribute('d');
    if (!d) continue;
    const parsed = parseSvgPathBounds(d);
    if (parsed) bounds.push(parsed);
  }
  for (const line of Array.from(layer.querySelectorAll('line'))) {
    const x1 = readFiniteAttribute(line, 'x1');
    const y1 = readFiniteAttribute(line, 'y1');
    const x2 = readFiniteAttribute(line, 'x2');
    const y2 = readFiniteAttribute(line, 'y2');
    if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
      bounds.push({
        minX: Math.min(x1, x2),
        minY: Math.min(y1, y2),
        maxX: Math.max(x1, x2),
        maxY: Math.max(y1, y2),
      });
    }
  }
  for (const text of Array.from(layer.querySelectorAll('text'))) {
    const x = readFiniteAttribute(text, 'x');
    const y = readFiniteAttribute(text, 'y');
    if (x !== null && y !== null) {
      bounds.push({ minX: x, minY: y, maxX: x, maxY: y });
    }
  }
  return bounds;
}

function readFiniteAttribute(element: Element, name: string): number | null {
  const raw = element.getAttribute(name);
  if (raw === null || raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

// Measure in an identity offscreen container so glyph and curve bounds stay invariant to live canvas pan/zoom.
function measureWorldLayerBounds(
  svg: SVGSVGElement,
  edgesLayer: Element,
  nodesLayer: Element,
  containersLayer: Element | null = null,
): Readonly<{ containers: SvgBounds | null; edges: SvgBounds | null; nodes: SvgBounds | null }> {
  const doc = svg.ownerDocument;
  const body = doc?.body;
  if (!body || typeof doc.createElement !== 'function' || typeof body.append !== 'function') {
    return { containers: null, edges: null, nodes: null };
  }

  const host = doc.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-99999px';
  host.style.top = '-99999px';
  host.style.visibility = 'hidden';
  host.style.pointerEvents = 'none';
  try {
    host.append(svg);
    body.append(host);
    return {
      containers: containersLayer && containersLayer.children.length > 0 ? readGraphicsBBox(containersLayer) : null,
      edges: edgesLayer.children.length > 0 ? readGraphicsBBox(edgesLayer) : null,
      nodes: nodesLayer.children.length > 0 ? readGraphicsBBox(nodesLayer) : null,
    };
  } finally {
    svg.remove();
    host.remove();
  }
}

function readGraphicsBBox(element: Element): SvgBounds | null {
  const getBBox = Reflect.get(element, 'getBBox') as (() => DOMRect) | undefined;
  if (typeof getBBox !== 'function') return null;
  try {
    const box = getBBox.call(element);
    if (
      !Number.isFinite(box.x) ||
      !Number.isFinite(box.y) ||
      !Number.isFinite(box.width) ||
      !Number.isFinite(box.height) ||
      (box.width === 0 && box.height === 0)
    ) {
      return null;
    }
    return { minX: box.x, minY: box.y, maxX: box.x + box.width, maxY: box.y + box.height };
  } catch {
    return null;
  }
}

function cubicAxisExtrema(p0: number, p1: number, p2: number, p3: number): number[] {
  const values = [p0, p3];
  let d0 = p1 - p0;
  let d1 = p2 - p1;
  let d2 = p3 - p2;
  if (!Number.isFinite(d0) || !Number.isFinite(d1) || !Number.isFinite(d2)) {
    // Half-scaling stays finite for any finite IEEE-754 control coordinates.
    d0 = p1 / 2 - p0 / 2;
    d1 = p2 / 2 - p1 / 2;
    d2 = p3 / 2 - p2 / 2;
  }
  const scale = Math.max(Math.abs(d0), Math.abs(d1), Math.abs(d2));
  if (!Number.isFinite(scale) || scale === 0) return values;

  const u0 = d0 / scale;
  const u1 = d1 / scale;
  const u2 = d2 / scale;
  const a = u2 - 2 * u1 + u0;
  const b = 2 * (u1 - u0);
  const c = u0;
  const evaluate = (t: number) => evaluateCubicAxis(p0, p1, p2, p3, t);
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) > 1e-12) {
      const t = -c / b;
      if (t > 0 && t < 1) values.push(evaluate(t));
    }
    return values;
  }
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return values;
  const root = Math.sqrt(discriminant);
  const q = -0.5 * (b + (b >= 0 ? root : -root));
  if (q === 0) return values;
  const t1 = q / a;
  const t2 = c / q;
  if (t1 > 0 && t1 < 1) values.push(evaluate(t1));
  if (t2 > 0 && t2 < 1 && t2 !== t1) values.push(evaluate(t2));
  return values;
}

function evaluateCubicAxis(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;
  const lerp = (start: number, end: number) => {
    if (start === end) return start;
    const low = Math.min(start, end);
    const high = Math.max(start, end);
    return Math.min(high, Math.max(low, u * start + t * end));
  };
  const q0 = lerp(p0, p1);
  const q1 = lerp(p1, p2);
  const q2 = lerp(p2, p3);
  return lerp(lerp(q0, q1), lerp(q1, q2));
}

function formatSvgNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.abs(value) >= 1e15 ? value : Math.round(value * 100) / 100;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

function sanitizeElementTextNodes(root: Element): void {
  const childNodes = Reflect.get(root, 'childNodes') as ArrayLike<Node> | undefined;
  if (!childNodes) return;
  for (let index = 0; index < childNodes.length; index += 1) {
    const child = childNodes[index]!;
    if (child.nodeType === 3 && typeof child.nodeValue === 'string') {
      const sanitized = sanitizeXmlText(child.nodeValue);
      if (sanitized !== child.nodeValue) child.nodeValue = sanitized;
    } else if (child.nodeType === 1) {
      sanitizeElementTextNodes(child as Element);
    } else if (child.nodeType === undefined) {
      if (Reflect.get(child, 'childNodes') !== undefined) {
        sanitizeElementTextNodes(child as unknown as Element);
      } else if (typeof child.textContent === 'string') {
        const sanitized = sanitizeXmlText(child.textContent);
        if (sanitized !== child.textContent) child.textContent = sanitized;
      }
    }
  }
}

function sanitizeXmlText(xml: string): string {
  let result = '';
  for (let index = 0; index < xml.length; index += 1) {
    const code = xml.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = xml.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        result += xml[index]! + xml[index + 1]!;
        index += 1;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) continue;
    if (
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd)
    ) {
      result += xml[index]!;
    }
  }
  return result;
}
