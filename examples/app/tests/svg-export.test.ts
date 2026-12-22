import { afterEach, expect, test } from 'bun:test';
import { nodeId, type CanvasNode } from '@nodebraid/core';

import {
  buildStandaloneSvg,
  canExportSvg,
  computeSvgExportViewBox,
  parseSvgPathBounds,
  serializeExampleSvg,
  svgExportPadding,
} from '../src/example-runtime/svg-export';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const XMLNS_NAMESPACE = 'http://www.w3.org/2000/xmlns/';
const originalXmlSerializer = globalThis.XMLSerializer;

afterEach(() => {
  globalThis.XMLSerializer = originalXmlSerializer;
});

test('empty graph disables SVG export and produces no viewBox or SVG document', () => {
  expect(svgExportPadding).toBe(24);
  expect(canExportSvg([])).toBe(false);
  expect(computeSvgExportViewBox([])).toBeNull();
  const { target } = createFakeSvgTarget();
  expect(serializeExampleSvg(target, [])).toBeNull();
});

test('computes world viewBox with 24-unit padding across negative, off-screen, and zero-size nodes', () => {
  const nodes: readonly CanvasNode[] = [
    { id: nodeId('neg'), type: 'step', position: { x: -120, y: -60 }, size: { width: 160, height: 88 }, data: null },
    { id: nodeId('off'), type: 'note', position: { x: 1800, y: 900 }, size: { width: 160, height: 88 }, data: null },
  ];

  expect(canExportSvg(nodes)).toBe(true);
  expect(computeSvgExportViewBox(nodes)).toEqual({
    x: -144,
    y: -84,
    width: 2128,
    height: 1096,
  });

  const pointNode: CanvasNode = { id: nodeId('point'), type: 'note', position: { x: 100, y: 200 }, data: null };
  expect(computeSvgExportViewBox([pointNode])).toEqual({
    x: 76,
    y: 176,
    width: 48,
    height: 48,
  });
});

test('parses orthogonal and cubic bezier edge path bounds tightly and expands viewBox around outer routes', () => {
  // Orthogonal back-edge looping above and beyond two nodes at (80,100) and (660,120).
  const orthogonal = parseSvgPathBounds('M 820 164 L 844 164 L 844 68 L 56 68 L 56 144 L 80 144');
  expect(orthogonal).toEqual({ minX: 56, minY: 68, maxX: 844, maxY: 164 });

  // Cubic Bezier arch: p0=0, p1=100, p2=100, p3=0 peaks at t=0.5 with exact value 75 (tighter than control 100).
  const bezier = parseSvgPathBounds('M 0 0 C 0 100 100 100 100 0');
  expect(bezier).not.toBeNull();
  expect(bezier!.minX).toBeCloseTo(0, 6);
  expect(bezier!.maxX).toBeCloseTo(100, 6);
  expect(bezier!.minY).toBeCloseTo(0, 6);
  expect(bezier!.maxY).toBeCloseTo(75, 6);

  // Back-edge cubic (p0=820, p1=1190, p2=265, p3=450) overshoots both endpoints while staying strictly inside its control hull [265, 1190].
  const backBezier = parseSvgPathBounds('M 820 164 C 1190 164 265 68 450 68');
  expect(backBezier).not.toBeNull();
  expect(backBezier!.maxX).toBeGreaterThan(880);
  expect(backBezier!.maxX).toBeLessThan(910);
  expect(backBezier!.minX).toBeGreaterThan(420);
  expect(backBezier!.minX).toBeLessThan(430);
  expect(backBezier!.minY).toBeCloseTo(68, 6);
  expect(backBezier!.maxY).toBeCloseTo(164, 6);

  const nodes: readonly CanvasNode[] = [
    { id: nodeId('a'), type: 'step', position: { x: 80, y: 100 }, size: { width: 160, height: 88 }, data: null },
    { id: nodeId('b'), type: 'step', position: { x: 660, y: 120 }, size: { width: 160, height: 88 }, data: null },
  ];
  expect(computeSvgExportViewBox(nodes, [orthogonal!])).toEqual({
    x: 32,
    y: 44,
    width: 836,
    height: 188,
  });
});

test('computes cubic bezier path bounds accurately across extreme large and tiny scales without overflow or 1e-12 drop-off', () => {
  // Asymmetric cubic y(t) = 3(1-t)^2 t * H peaks at t = 1/3 with exact value (4/9) * H.
  const largeAsymmetric = parseSvgPathBounds('M 0 0 C 0 1e155 100 0 100 0');
  expect(largeAsymmetric).not.toBeNull();
  expect(largeAsymmetric!.minY).toBe(0);
  expect(Math.abs(largeAsymmetric!.maxY - (4 / 9) * 1e155) / ((4 / 9) * 1e155)).toBeLessThan(1e-12);

  // Near-MAX_VALUE symmetric arch peaks at t = 0.5 with exact value 0.75 * 1e308.
  const hugeSymmetric = parseSvgPathBounds('M 0 0 C 0 1e308 100 1e308 100 0');
  expect(hugeSymmetric).not.toBeNull();
  expect(Math.abs(hugeSymmetric!.maxY - 0.75e308) / 0.75e308).toBeLessThan(1e-12);

  // Near-MAX_VALUE asymmetric cubic peaks at t = 1/3 with exact value (4/9) * 1e308.
  const hugeAsymmetric = parseSvgPathBounds('M 0 0 C 0 1e308 100 0 100 0');
  expect(hugeAsymmetric).not.toBeNull();
  expect(Math.abs(hugeAsymmetric!.maxY - (4 / 9) * 1e308) / ((4 / 9) * 1e308)).toBeLessThan(1e-12);

  // Tiny curves below 1e-12 and 1e-160 retain their interior extrema instead of collapsing to endpoints.
  const tinySymmetric = parseSvgPathBounds('M 0 0 C 0 1e-13 1e-13 1e-13 1e-13 0');
  expect(tinySymmetric).not.toBeNull();
  expect(Math.abs(tinySymmetric!.maxY - 7.5e-14) / 7.5e-14).toBeLessThan(1e-12);

  const tinyAsymmetric = parseSvgPathBounds('M 0 0 C 0 1e-160 1e-160 0 1e-160 0');
  expect(tinyAsymmetric).not.toBeNull();
  expect(Math.abs(tinyAsymmetric!.maxY - (4 / 9) * 1e-160) / ((4 / 9) * 1e-160)).toBeLessThan(1e-12);

  // Opposite-sign MAX_VALUE span stays finite and accurate.
  const spanning = parseSvgPathBounds(
    `M ${-Number.MAX_VALUE} ${-Number.MAX_VALUE} C ${-Number.MAX_VALUE} ${Number.MAX_VALUE} ${Number.MAX_VALUE} ${Number.MAX_VALUE} ${Number.MAX_VALUE} ${-Number.MAX_VALUE}`,
  );
  expect(spanning).not.toBeNull();
  expect(Number.isFinite(spanning!.minX)).toBe(true);
  expect(Number.isFinite(spanning!.maxX)).toBe(true);
  expect(Number.isFinite(spanning!.minY)).toBe(true);
  expect(Number.isFinite(spanning!.maxY)).toBe(true);
  expect(Math.abs(spanning!.maxY - Number.MAX_VALUE / 2) / (Number.MAX_VALUE / 2)).toBeLessThan(1e-12);
});

test('rejects unsupported path commands and truncated coordinate tuples instead of returning partial bounds', () => {
  for (const invalid of [
    '',
    '10 20',
    'M 10',
    'M 0 0 L 10',
    'M 0 0 C 10 10 20 20 30',
    'M 0 0 Z 10 20',
    'M 0 0 S 20 20 40 0',
    'M 0 0 T 40 0',
    'M 0 0 A 10 10 0 0 1 20 20',
    'M 0 0 Q 20 20 40 0',
    'M 0 0 H 40',
    'M 0 0 V 40',
    'm 0 0 l 10 10',
  ]) {
    expect(parseSvgPathBounds(invalid)).toBeNull();
  }
});

test('missing or empty line and text coordinates do not stretch an off-origin viewBox back to (0, 0)', () => {
  installFakeXmlSerializer();
  const doc = new FakeDocument();
  const el = (name: string, attrs: Record<string, string> = {}, text?: string) => {
    const node = doc.createElementNS(SVG_NAMESPACE, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const target = el('svg', { class: 'canvas-target' });
  const root = el('g', { class: 'nodebraid-renderer-svg', 'data-nodebraid-renderer-svg-root': '' });
  const edgesLayer = el('g', { class: 'nodebraid-renderer-svg__edges' });
  edgesLayer.append(
    el('text', { class: 'nodebraid-renderer-svg__edge-label' }, 'Unpositioned'),
    el('text', { class: 'nodebraid-renderer-svg__edge-label', x: '', y: ' ' }, 'Blank'),
    el('line', { class: 'nodebraid-renderer-svg__edge', x1: '1800', y1: '900', x2: '' }),
  );
  const nodesLayer = el('g', { class: 'nodebraid-renderer-svg__nodes' });
  nodesLayer.append(
    el('g', {
      class: 'nodebraid-renderer-svg__node',
      'data-nodebraid-node-id': 'offscreen',
      transform: 'translate(1800 900)',
    }),
  );
  root.append(edgesLayer, nodesLayer);
  target.append(root);

  const nodes: readonly CanvasNode[] = [
    {
      id: nodeId('offscreen'),
      type: 'step',
      position: { x: 1800, y: 900 },
      size: { width: 160, height: 88 },
      data: null,
    },
  ];
  const exported = serializeExampleSvg(target as unknown as SVGSVGElement, nodes);
  expect(exported).not.toBeNull();
  expect(exported).toContain('viewBox="1776 876 208 136"');
});

test('serializes a standalone SVG with inline styles, light background, arrows, labels, defs, and stripped chrome independent of pan/zoom', () => {
  installFakeXmlSerializer();
  const nodes: readonly CanvasNode[] = [
    { id: nodeId('discover'), type: 'step', position: { x: 80, y: 100 }, size: { width: 160, height: 88 }, data: null },
    {
      id: nodeId('offscreen'),
      type: 'note',
      position: { x: 1800, y: 900 },
      size: { width: 160, height: 88 },
      data: null,
    },
  ];
  const { target, root, interactionLayer, discoverNode, edgeGroup } = createFakeSvgTarget();

  const svg = buildStandaloneSvg(target, nodes);
  expect(svg).not.toBeNull();
  expect(svg!.getAttributeNS(XMLNS_NAMESPACE, 'xmlns')).toBe(SVG_NAMESPACE);

  const exported = serializeExampleSvg(target, nodes);
  expect(exported).not.toBeNull();

  // Root SVG namespace (declared once in the XMLNS namespace), dimensions, and padded world viewBox.
  expect(exported).toContain('xmlns="http://www.w3.org/2000/svg"');
  expect(exported!.match(/\bxmlns=/g)).toHaveLength(1);
  expect(exported).toContain('viewBox="32 44 1952 968"');
  expect(exported).toContain('width="1952"');
  expect(exported).toContain('height="968"');

  // Light background rect and inline standalone visual styles.
  expect(exported).toContain('<rect data-export-background="" x="32" y="44" width="1952" height="968" fill="#ffffff"');
  expect(exported).toContain('<style>');
  expect(exported).toContain('.nodebraid-renderer-svg__node');
  expect(exported).toContain('.example-node-label');
  expect(exported).toContain('[data-nodebraid-edge-arrow]');
  expect(exported).toContain('[data-nodebraid-edge-label]');

  // Preserves defs, nodes (including off-screen and XML-escaped text), directional arrow, and edge label.
  expect(exported).toContain('<defs><marker id="custom-arrow"');
  expect(exported).toContain('data-nodebraid-node-id="discover"');
  expect(exported).toContain('data-nodebraid-node-id="offscreen"');
  expect(exported).toContain('Review &amp; &lt;sign-off&gt;');
  expect(exported).toContain('data-nodebraid-edge-arrow=""');
  expect(exported).toContain('data-nodebraid-edge-label=""');
  expect(exported).toContain('>Approved<');

  // Strips viewport pan/zoom transform, selection highlights, reconnecting state, handles, previews, and interaction layer.
  expect(exported).not.toContain('matrix(');
  expect(exported).not.toContain('data-nodebraid-selected');
  expect(exported).not.toContain('data-nodebraid-reconnecting');
  expect(exported).not.toContain('nodebraid-renderer-svg__interaction');
  expect(exported).not.toContain('data-nodebraid-box-selection');
  expect(exported).not.toContain('data-nodebraid-connection-preview');
  expect(exported).not.toContain('data-nodebraid-edge-endpoint-edge-id');
  expect(exported).not.toContain('data-nodebraid-port-node-id');
  expect(exported).not.toContain('data-nodebraid-connection-anchor-node-id');

  // Live target SVG remains untouched.
  expect(root.getAttribute('transform')).toBe('matrix(1 0 0 1 0 0)');
  expect(discoverNode.getAttribute('data-nodebraid-selected')).toBe('true');
  expect(edgeGroup.getAttribute('data-nodebraid-selected')).toBe('true');
  expect(edgeGroup.getAttribute('data-nodebraid-reconnecting')).toBe('true');
  expect(interactionLayer.children.length).toBeGreaterThan(0);

  // Heavy pan, zoom, and selection changes on the live canvas produce the exact same standalone SVG.
  root.setAttribute('transform', 'matrix(2.5 0 0 2.5 -740 315)');
  discoverNode.removeAttribute('data-nodebraid-selected');
  edgeGroup.removeAttribute('data-nodebraid-reconnecting');
  expect(serializeExampleSvg(target, nodes)).toBe(exported);
});

test('rejects overflowing viewBox dimensions, formats huge finite coordinates without Infinity, and strips XML 1.0 control characters', () => {
  const overflowNodes: readonly CanvasNode[] = [
    { id: nodeId('a'), type: 'step', position: { x: -1e308, y: 0 }, size: { width: 10, height: 10 }, data: null },
    { id: nodeId('b'), type: 'step', position: { x: 1e308, y: 0 }, size: { width: 10, height: 10 }, data: null },
  ];
  expect(computeSvgExportViewBox(overflowNodes)).toBeNull();
  expect(
    computeSvgExportViewBox([
      { id: nodeId('ok'), type: 'step', position: { x: 0, y: 0 }, size: { width: 100, height: 60 }, data: null },
      {
        id: nodeId('bad'),
        type: 'step',
        position: { x: 1.7e308, y: 0 },
        size: { width: 1e308, height: 60 },
        data: null,
      },
    ]),
  ).toBeNull();

  installFakeXmlSerializer();
  const { target, discoverNode } = createFakeSvgTarget();
  const hugeNodes: readonly CanvasNode[] = [
    {
      id: nodeId('huge'),
      type: 'step',
      position: { x: 2e306, y: -2e306 },
      size: { width: 160, height: 88 },
      data: null,
    },
  ];
  const hugeSvg = buildStandaloneSvg(target, hugeNodes);
  expect(hugeSvg).not.toBeNull();
  expect(hugeSvg!.getAttribute('viewBox')).not.toContain('Infinity');
  expect(hugeSvg!.getAttribute('width')).not.toBe('Infinity');

  const labelEl = discoverNode.querySelectorAll('text')[0];
  expect(labelEl).toBeDefined();
  labelEl!.textContent = 'Hello\u0000\u0007\u000B\u001F\t\n\r世界🚀\uD800End';
  const sanitizedStandalone = buildStandaloneSvg(target, [
    { id: nodeId('discover'), type: 'step', position: { x: 80, y: 100 }, size: { width: 160, height: 88 }, data: null },
  ]);
  expect(sanitizedStandalone).not.toBeNull();
  const clonedLabel = Array.from(sanitizedStandalone!.querySelectorAll('text')).find((el) =>
    el.textContent?.startsWith('Hello'),
  );
  expect(clonedLabel?.textContent).toBe('Hello\t\n\r世界🚀End');

  const serialized = serializeExampleSvg(target, [
    { id: nodeId('discover'), type: 'step', position: { x: 80, y: 100 }, size: { width: 160, height: 88 }, data: null },
  ]);
  expect(serialized).not.toBeNull();
  expect(serialized!).toContain('Hello\t\n\r世界🚀End');
  expect(
    Array.from(serialized!).every((char) => {
      const code = char.charCodeAt(0);
      return code === 0x09 || code === 0x0a || code === 0x0d || code >= 0x20;
    }),
  ).toBe(true);
});

class FakeElement {
  readonly localName: string;
  readonly tagName: string;
  readonly namespaceURI: string;
  readonly ownerDocument: FakeDocument;
  readonly attributes = new Map<string, { namespaceURI: string | null; name: string; value: string }>();
  readonly childNodes: (FakeElement | FakeText)[] = [];
  parentNode: FakeElement | null = null;

  constructor(ownerDocument: FakeDocument, namespaceURI: string, localName: string) {
    this.ownerDocument = ownerDocument;
    this.namespaceURI = namespaceURI;
    this.localName = localName;
    this.tagName = localName;
  }

  get children(): FakeElement[] {
    return this.childNodes.filter((node): node is FakeElement => node instanceof FakeElement);
  }

  get textContent(): string {
    return this.childNodes.map((node) => node.textContent).join('');
  }

  set textContent(value: string) {
    this.childNodes.length = 0;
    if (value.length > 0) this.childNodes.push(new FakeText(value));
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(`\u0000${name}`, { namespaceURI: null, name, value: String(value) });
  }

  setAttributeNS(namespaceURI: string | null, name: string, value: string): void {
    this.attributes.set(`${namespaceURI ?? ''}\u0000${name}`, { namespaceURI, name, value: String(value) });
  }

  getAttribute(name: string): string | null {
    for (const entry of this.attributes.values()) {
      if (entry.name === name) return entry.value;
    }
    return null;
  }

  getAttributeNS(namespaceURI: string | null, name: string): string | null {
    return this.attributes.get(`${namespaceURI ?? ''}\u0000${name}`)?.value ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.getAttribute(name) !== null;
  }

  removeAttribute(name: string): void {
    for (const [key, entry] of this.attributes) {
      if (entry.name === name) this.attributes.delete(key);
    }
  }

  append(...nodes: (FakeElement | FakeText)[]): void {
    for (const node of nodes) {
      if (node instanceof FakeElement) {
        if (node.parentNode) node.remove();
        node.parentNode = this;
      }
      this.childNodes.push(node);
    }
  }

  remove(): void {
    if (!this.parentNode) return;
    const index = this.parentNode.childNodes.indexOf(this);
    if (index >= 0) this.parentNode.childNodes.splice(index, 1);
    this.parentNode = null;
  }

  cloneNode(deep = false): FakeElement {
    const copy = new FakeElement(this.ownerDocument, this.namespaceURI, this.localName);
    for (const [key, entry] of this.attributes) copy.attributes.set(key, { ...entry });
    if (deep) {
      for (const child of this.childNodes) {
        copy.append(child instanceof FakeElement ? child.cloneNode(true) : new FakeText(child.textContent));
      }
    }
    return copy;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const parts = selector.split(',').map((part) => part.trim());
    const matches: FakeElement[] = [];
    const visit = (element: FakeElement) => {
      for (const child of element.children) {
        if (parts.some((part) => matchesSimpleSelector(child, part))) matches.push(child);
        visit(child);
      }
    };
    visit(this);
    return matches;
  }
}

class FakeText {
  constructor(public textContent: string) {}
}

class FakeDocument {
  createElementNS(namespaceURI: string, qualifiedName: string): FakeElement {
    return new FakeElement(this, namespaceURI, qualifiedName);
  }
}

function matchesSimpleSelector(element: FakeElement, selector: string): boolean {
  if (selector.startsWith('.')) {
    const classes = (element.getAttribute('class') ?? '').split(/\s+/);
    return classes.includes(selector.slice(1));
  }
  const attrMatch = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(selector);
  if (attrMatch) {
    const [, name, value] = attrMatch;
    if (value === undefined) return element.hasAttribute(name!);
    return element.getAttribute(name!) === value;
  }
  return element.localName === selector;
}

function installFakeXmlSerializer(): void {
  globalThis.XMLSerializer = class {
    serializeToString(node: unknown): string {
      return serializeFakeNode(node as FakeElement | FakeText);
    }
  } as unknown as typeof XMLSerializer;
}

function serializeFakeNode(node: FakeElement | FakeText, isRoot = true): string {
  if (node instanceof FakeText) return escapeXml(node.textContent);
  // Mirror W3C XMLSerializer: synthesize default xmlns from element.namespaceURI unless declared in XMLNS_NAMESPACE.
  const hasXmlnsDeclaration = node.getAttributeNS(XMLNS_NAMESPACE, 'xmlns') !== null;
  const synthesizedXmlns = isRoot && !hasXmlnsDeclaration ? ` xmlns="${escapeXml(node.namespaceURI)}"` : '';
  const attrs =
    synthesizedXmlns +
    Array.from(node.attributes.values(), ({ name, value }) => ` ${name}="${escapeXml(value)}"`).join('');
  if (node.childNodes.length === 0) return `<${node.localName}${attrs}/>`;
  const inner = node.childNodes.map((child) => serializeFakeNode(child, false)).join('');
  return `<${node.localName}${attrs}>${inner}</${node.localName}>`;
}

function escapeXml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

test('preserves nested containersLayer below edgesLayer and strips transient attributes in exported SVG', () => {
  installFakeXmlSerializer();
  const doc = new FakeDocument();
  const el = (name: string, attrs: Record<string, string> = {}, text?: string) => {
    const node = doc.createElementNS(SVG_NAMESPACE, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const target = el('svg', { class: 'canvas-target' });
  const root = el('g', { class: 'nodebraid-renderer-svg', 'data-nodebraid-renderer-svg-root': '' });
  const containersLayer = el('g', { class: 'nodebraid-renderer-svg__containers' });
  const groupNode = el('g', {
    class: 'nodebraid-renderer-svg__node',
    'data-nodebraid-node-id': 'group-z',
    'data-nodebraid-depth': '0',
    'data-nodebraid-selected': 'true',
    transform: 'translate(10 20)',
  });
  groupNode.append(el('rect', { width: '300', height: '200' }), el('text', { x: '16', y: '24' }, 'Group\u0007 Title'));
  containersLayer.append(groupNode);
  const edgesLayer = el('g', { class: 'nodebraid-renderer-svg__edges' });
  const nodesLayer = el('g', { class: 'nodebraid-renderer-svg__nodes' });
  nodesLayer.append(
    el('rect', {
      class: 'nodebraid-renderer-svg__node',
      'data-nodebraid-node-id': 'child-a',
      'data-nodebraid-parent-id': 'group-z',
      'data-nodebraid-depth': '1',
      x: '40',
      y: '60',
      width: '80',
      height: '40',
    }),
  );
  root.append(containersLayer, edgesLayer, nodesLayer);
  target.append(root);

  const nodes: readonly CanvasNode[] = [
    {
      id: nodeId('group-z'),
      type: 'group',
      position: { x: 10, y: 20 },
      size: { width: 300, height: 200 },
      data: null,
    },
    {
      id: nodeId('child-a'),
      type: 'step',
      position: { x: 40, y: 60 },
      size: { width: 80, height: 40 },
      parentId: nodeId('group-z'),
      data: null,
    },
  ];
  const exported = buildStandaloneSvg(target as unknown as SVGSVGElement, nodes);
  expect(exported).not.toBeNull();
  const exportedRoot = exported!.querySelector('[data-nodebraid-renderer-svg-root]')!;
  expect(Array.from(exportedRoot.children, (child) => child.getAttribute('class'))).toEqual([
    'nodebraid-renderer-svg__containers',
    'nodebraid-renderer-svg__edges',
    'nodebraid-renderer-svg__nodes',
  ]);
  const exportedGroup = exportedRoot.querySelector('[data-nodebraid-node-id="group-z"]')!;
  expect(exportedGroup.getAttribute('data-nodebraid-selected')).toBeNull();
  expect(groupNode.getAttribute('data-nodebraid-selected')).toBe('true');
  const serialized = serializeExampleSvg(target as unknown as SVGSVGElement, nodes)!;
  expect(serialized).toContain('Group Title');
  expect(serialized).not.toContain('\u0007');
});

function createFakeSvgTarget() {
  const doc = new FakeDocument();
  const el = (name: string, attrs: Record<string, string> = {}, text?: string) => {
    const node = doc.createElementNS(SVG_NAMESPACE, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const target = el('svg', { class: 'canvas-target', width: '960', height: '640' });
  const defs = el('defs');
  defs.append(el('marker', { id: 'custom-arrow', viewBox: '0 0 10 10' }));
  target.append(defs);

  const root = el('g', {
    class: 'nodebraid-renderer-svg',
    'data-nodebraid-renderer-svg-root': '',
    transform: 'matrix(1 0 0 1 0 0)',
  });

  const edgesLayer = el('g', { class: 'nodebraid-renderer-svg__edges' });
  const edgeGroup = el('g', {
    class: 'nodebraid-renderer-svg__edge',
    'data-nodebraid-edge-id': 'edge-1',
    'data-nodebraid-selected': 'true',
    'data-nodebraid-reconnecting': 'true',
  });
  edgeGroup.append(
    el('path', {
      class: 'nodebraid-renderer-svg__edge-path',
      'data-nodebraid-edge-path': 'orthogonal',
      d: 'M 240 144 L 844 144 L 844 68 L 56 68 L 56 944 L 1800 944',
      fill: 'none',
    }),
    el('path', {
      class: 'nodebraid-renderer-svg__edge-arrow',
      'data-nodebraid-edge-arrow': '',
      d: 'M 1800 944 L 1790 939 L 1790 949 Z',
    }),
    el(
      'text',
      {
        class: 'nodebraid-renderer-svg__edge-label',
        'data-nodebraid-edge-label': '',
        x: '450',
        y: '68',
        'text-anchor': 'middle',
      },
      'Approved',
    ),
  );
  edgesLayer.append(edgeGroup);

  const nodesLayer = el('g', { class: 'nodebraid-renderer-svg__nodes' });
  const discoverNode = el('g', {
    class: 'nodebraid-renderer-svg__node',
    'data-nodebraid-node-id': 'discover',
    'data-nodebraid-selected': 'true',
    transform: 'translate(80 100)',
  });
  const discoverContent = el('g', { 'data-example-node-content': 'step' });
  discoverContent.append(
    el('rect', { width: '160', height: '88', rx: '12' }),
    el('text', { x: '80', y: '44', class: 'example-node-label' }, 'Review & <sign-off>'),
  );
  discoverNode.append(discoverContent);

  const offscreenNode = el('g', {
    class: 'nodebraid-renderer-svg__node',
    'data-nodebraid-node-id': 'offscreen',
    transform: 'translate(1800 900)',
  });
  const offscreenContent = el('g', { 'data-example-node-content': 'note' });
  offscreenContent.append(
    el('ellipse', { cx: '80', cy: '44', rx: '80', ry: '44' }),
    el('text', { x: '80', y: '44', class: 'example-node-label' }, 'Off-screen publish'),
  );
  offscreenNode.append(offscreenContent);
  nodesLayer.append(discoverNode, offscreenNode);

  const interactionLayer = el('g', { class: 'nodebraid-renderer-svg__interaction' });
  interactionLayer.append(
    el('circle', {
      class: 'nodebraid-renderer-svg__port',
      'data-nodebraid-port-node-id': 'discover',
      'data-nodebraid-port-id': 'output',
      cx: '240',
      cy: '144',
    }),
    el('circle', {
      class: 'nodebraid-renderer-svg__connection-anchor',
      'data-nodebraid-connection-anchor-node-id': 'offscreen',
      cx: '1800',
      cy: '944',
    }),
    el('circle', {
      class: 'nodebraid-renderer-svg__edge-endpoint',
      'data-nodebraid-edge-endpoint-edge-id': 'edge-1',
      'data-nodebraid-edge-endpoint': 'target',
      cx: '1784',
      cy: '944',
    }),
    el('line', {
      class: 'nodebraid-renderer-svg__connection-preview',
      'data-nodebraid-connection-preview': '',
      x1: '240',
      y1: '144',
      x2: '500',
      y2: '500',
    }),
    el('rect', {
      class: 'nodebraid-renderer-svg__box-selection',
      'data-nodebraid-box-selection': '',
      x: '0',
      y: '0',
      width: '300',
      height: '300',
    }),
  );

  root.append(edgesLayer, nodesLayer, interactionLayer);
  target.append(root);
  return {
    target: target as unknown as SVGSVGElement,
    root,
    interactionLayer,
    discoverNode,
    edgeGroup,
  };
}
