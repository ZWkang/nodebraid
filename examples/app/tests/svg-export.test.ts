import { expect, test } from 'bun:test';
import {
  createPluginHost,
  createPortContributionPlugin,
  definePlugin,
  edgeId,
  kernelPlugin,
  kernelService,
  nodeId,
  portPlugin,
  portService,
  SvgRendererError,
  type CanvasNode,
  type KernelService,
  type PortService,
} from '@nodebraid/core';

import { defineExampleNodePorts } from '../src/example-runtime/example-compatibility';
import {
  canExportSvg,
  exportExamplePng,
  exportExampleSvg,
  serializeExampleSvg,
  svgExportPadding,
} from '../src/example-runtime/svg-export';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

async function setupExportRuntime() {
  const host = createPluginHost();
  let services: Readonly<{ kernel: KernelService; ports: PortService }> | undefined;

  const kernel = host.install(kernelPlugin);
  const ports = host.install(portPlugin);
  const contribution = host.install(
    createPortContributionPlugin({
      id: 'test.example-svg-export.ports',
      definePorts: defineExampleNodePorts,
    }),
  );
  const consumer = host.install(
    definePlugin({
      name: 'test.example-svg-export.consumer',
      requires: {
        kernel: kernelService,
        ports: portService,
      },
      setup(context) {
        services = context.services;
      },
    }),
  );

  await Promise.all([kernel.whenActive(), ports.whenActive(), contribution.whenActive(), consumer.whenActive()]);
  if (!services) throw new Error('Expected Kernel and Port services.');

  return {
    ...services,
    async cleanup() {
      await host.dispose();
    },
  };
}

test('empty graph disables SVG export and returns null for SVG and PNG exports', async () => {
  expect(svgExportPadding).toBe(24);
  expect(canExportSvg([])).toBe(false);

  const runtime = await setupExportRuntime();
  try {
    expect(exportExampleSvg(runtime, createFakeDocument())).toBeNull();
    expect(serializeExampleSvg(runtime, createFakeDocument())).toBeNull();
    expect(await exportExamplePng(runtime, 2, createFakeDocument())).toBeNull();
  } finally {
    await runtime.cleanup();
  }
});

test('exports standalone SVG via official offscreen exportSvgSnapshot with custom node content, edge routes, and XML sanitization', async () => {
  const runtime = await setupExportRuntime();
  try {
    const leftId = nodeId('discover');
    const offscreenId = nodeId('offscreen');
    const rightId = nodeId('prepare');
    const nodes: readonly CanvasNode[] = [
      {
        id: leftId,
        type: 'step',
        position: { x: 80, y: 100 },
        size: { width: 160, height: 88 },
        data: { label: 'Review & <sign-off>\u0007', tags: ['gate'] },
      },
      {
        id: offscreenId,
        type: 'note',
        position: { x: 1800, y: 900 },
        size: { width: 160, height: 88 },
        data: { label: 'Off-screen publish', tags: [] },
      },
      {
        id: rightId,
        type: 'step',
        position: { x: 620, y: 120 },
        size: { width: 160, height: 88 },
        data: { label: 'Prepare', tags: [] },
      },
    ];
    expect(canExportSvg(nodes)).toBe(true);

    runtime.kernel.transact((transaction) => {
      for (const node of nodes) transaction.nodes.add(node);
      transaction.edges.add({
        id: edgeId('edge-forward'),
        type: 'flow',
        source: { nodeId: leftId, portId: 'output' },
        target: { nodeId: offscreenId },
        data: { label: 'Approved', tags: [] },
      });
      transaction.edges.add({
        id: edgeId('edge-wrap'),
        type: 'sequence',
        source: { nodeId: rightId, portId: 'output' },
        target: { nodeId: leftId, portId: 'input' },
        data: { label: 'Retry route', tags: [] },
      });
    });

    const exported = exportExampleSvg(runtime, createFakeDocument());
    expect(exported).not.toBeNull();
    expect(exported!.svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(exported!.svg).toContain('data-nodebraid-export-background=""');
    expect(exported!.svg).toContain('fill="#ffffff"');
    expect(exported!.svg).toContain('.example-node-label');
    expect(exported!.svg).toContain('data-nodebraid-node-id="discover"');
    expect(exported!.svg).toContain('data-nodebraid-node-id="offscreen"');
    expect(exported!.svg).toContain('data-nodebraid-node-id="prepare"');
    expect(exported!.svg).toContain('data-example-node-content="step"');
    expect(exported!.svg).toContain('data-example-node-content="note"');
    expect(exported!.svg).toContain('Review &amp; &lt;sign-off&gt;');
    expect(exported!.svg).not.toContain('\u0007');
    expect(exported!.svg).toContain('data-nodebraid-edge-id="edge-forward"');
    expect(exported!.svg).toContain('data-nodebraid-edge-id="edge-wrap"');
    expect(exported!.svg).toContain('Approved');
    expect(exported!.svg).toContain('Retry route');
    expect(exported!.svg).not.toContain('data-nodebraid-selected');
    expect(exported!.svg).not.toContain('class="nodebraid-renderer-svg__interaction"');

    // ViewBox includes padding around both outer wrap edge and offscreen node (1960, 988).
    expect(exported!.viewBox.x).toBeLessThanOrEqual(80 - svgExportPadding);
    expect(exported!.viewBox.y).toBeLessThanOrEqual(100 - svgExportPadding);
    expect(exported!.viewBox.x + exported!.viewBox.width).toBeGreaterThanOrEqual(1960 + svgExportPadding);
    expect(exported!.viewBox.y + exported!.viewBox.height).toBeGreaterThanOrEqual(988 + svgExportPadding);
    expect(serializeExampleSvg(runtime, createFakeDocument())).toBe(exported!.svg);
  } finally {
    await runtime.cleanup();
  }
});

test('exportExamplePng rejects in headless Bun without browser canvas/image rasterization', async () => {
  const runtime = await setupExportRuntime();
  try {
    runtime.kernel.transact((transaction) => {
      transaction.nodes.add({
        id: nodeId('only'),
        type: 'step',
        position: { x: 40, y: 40 },
        size: { width: 160, height: 88 },
        data: { label: 'Only', tags: [] },
      });
    });

    await expect(exportExamplePng(runtime, 2, createFakeDocument())).rejects.toMatchObject({
      name: SvgRendererError.name,
      domain: 'renderer.svg',
      code: 'EXPORT_UNAVAILABLE',
    });
  } finally {
    await runtime.cleanup();
  }
});

class FakeElement {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly namespaceURI: string;
  readonly ownerDocument: FakeDocument;
  readonly #attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  #textContent = '';

  constructor(ownerDocument: FakeDocument, namespaceURI: string, tagName: string) {
    this.ownerDocument = ownerDocument;
    this.namespaceURI = namespaceURI;
    this.tagName = tagName;
  }

  get attributes(): readonly Readonly<{ name: string; value: string }>[] {
    return Array.from(this.#attributes.entries(), ([name, value]) => ({ name, value }));
  }

  get textContent(): string {
    return this.children.length > 0 ? this.children.map((child) => child.textContent).join('') : this.#textContent;
  }

  set textContent(value: string) {
    this.children.length = 0;
    this.#textContent = value;
  }

  get childNodes(): readonly FakeElement[] {
    return this.children;
  }

  setAttribute(name: string, value: string): void {
    this.#attributes.set(name, String(value));
  }

  setAttributeNS(_ns: string | null, name: string, value: string): void {
    this.#attributes.set(name, String(value));
  }

  getAttribute(name: string): string | null {
    return this.#attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.#attributes.delete(name);
  }

  append(...items: FakeElement[]): void {
    for (const item of items) {
      item.parentNode = this;
      this.children.push(item);
    }
  }
}

class FakeDocument {
  createElementNS(namespaceURI: string, tagName: string): FakeElement {
    return new FakeElement(this, namespaceURI, tagName);
  }

  createElement(tagName: string): FakeElement {
    return new FakeElement(this, SVG_NAMESPACE, tagName);
  }
}

function createFakeDocument(): Document {
  return new FakeDocument() as unknown as Document;
}
