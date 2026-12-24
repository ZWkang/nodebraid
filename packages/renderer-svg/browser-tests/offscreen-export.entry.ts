import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';

import {
  createSvgRenderer,
  exportPngSnapshot,
  exportSvgSnapshot,
  SvgRendererError,
  type ExportPngSnapshotInput,
  type SvgEdgeConfig,
  type SvgNodeContentFactory,
} from '../src/index';

const SVG_NS = 'http://www.w3.org/2000/svg';
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function createTargetSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '400');
  svg.setAttribute('height', '300');
  svg.style.display = 'block';
  document.body.append(svg);
  return svg;
}

const testNodeContent: SvgNodeContentFactory = ({ type, size, data, document: doc }) => {
  const group = doc.createElementNS(SVG_NS, 'g');
  group.setAttribute('data-export-test-content', type);
  const rect = doc.createElementNS(SVG_NS, 'rect');
  rect.setAttribute('width', String(size.width));
  rect.setAttribute('height', String(size.height));
  rect.setAttribute('rx', '8');
  rect.setAttribute('fill', type === 'group' ? '#dbeafe' : '#1d4ed8');
  rect.setAttribute('stroke', '#1e3a8a');
  rect.setAttribute('stroke-width', '2');
  const label = doc.createElementNS(SVG_NS, 'text');
  label.setAttribute('x', String(size.width / 2));
  label.setAttribute('y', String(size.height / 2));
  label.setAttribute('text-anchor', 'middle');
  label.setAttribute('fill', '#ffffff');
  label.textContent = typeof data === 'string' ? data : type;
  group.append(rect, label);
  return group;
};

const testEdgeConfig: SvgEdgeConfig = Object.freeze<SvgEdgeConfig>({
  previewPath: 'orthogonal',
  resolve: (edge) => ({
    path: edge.type === 'curved' ? 'bezier' : 'orthogonal',
    ...(typeof edge.data === 'string' ? { label: edge.data } : {}),
  }),
});

async function decodePngPixels(blob: Blob): Promise<{
  readonly width: number;
  readonly height: number;
  readonly sample: (x: number, y: number) => readonly [number, number, number, number];
}> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const candidate = new Image();
      candidate.onload = () => resolve(candidate);
      candidate.onerror = () => reject(new Error('Failed to decode exported PNG blob in Chromium.'));
      candidate.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    assert(ctx !== null, 'Expected 2D context for PNG pixel verification.');
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    return {
      width: canvas.width,
      height: canvas.height,
      sample(x: number, y: number) {
        const px = Math.max(0, Math.min(canvas.width - 1, Math.floor(x)));
        const py = Math.max(0, Math.min(canvas.height - 1, Math.floor(y)));
        const offset = (py * canvas.width + px) * 4;
        return [data[offset]!, data[offset + 1]!, data[offset + 2]!, data[offset + 3]!] as const;
      },
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function runOffscreenExportCases(): Promise<readonly string[]> {
  const passed: string[] = [];

  // Case 1: Offscreen SVG export works identically with viewportCulling disabled & enabled (off-screen nodes & edges preserved).
  {
    const kernel = createCanvasKernel();
    const gVis = nodeId('group-visible');
    const cVis = nodeId('child-visible');
    const gOff = nodeId('group-offscreen');
    const cOff = nodeId('child-offscreen');
    const farLeaf = nodeId('leaf-offscreen');
    const eCross = edgeId('edge-cross');
    const eOff = edgeId('edge-offscreen');

    kernel.transact((tx) => {
      tx.nodes.add({
        id: gVis,
        type: 'group',
        position: { x: 20, y: 20 },
        size: { width: 220, height: 140 },
        data: 'Visible Group',
      });
      tx.nodes.add({
        id: cVis,
        type: 'step',
        position: { x: 40, y: 60 },
        size: { width: 120, height: 60 },
        parentId: gVis,
        data: 'Visible Child',
      });
      tx.nodes.add({
        id: gOff,
        type: 'group',
        position: { x: 1400, y: 900 },
        size: { width: 260, height: 180 },
        data: 'Offscreen Group',
      });
      tx.nodes.add({
        id: cOff,
        type: 'step',
        position: { x: 1440, y: 950 },
        size: { width: 140, height: 80 },
        parentId: gOff,
        data: 'Offscreen Child',
      });
      tx.nodes.add({
        id: farLeaf,
        type: 'step',
        position: { x: 1760, y: 960 },
        size: { width: 120, height: 60 },
        data: 'Far Leaf',
      });
      tx.edges.add({
        id: eCross,
        type: 'curved',
        source: { nodeId: cVis, portId: 'out' },
        target: { nodeId: cOff, portId: 'in' },
        data: 'Cross link',
      });
      tx.edges.add({
        id: eOff,
        type: 'straight',
        source: { nodeId: cOff, portId: 'out' },
        target: { nodeId: farLeaf, portId: 'in' },
        data: 'Offscreen link',
      });
    });

    const view = kernel.read();
    const ports: PortSnapshot = {
      documentRevision: view.snapshot.revision,
      generation: 1,
      nodes: [
        {
          nodeId: cOff,
          ports: [
            { id: 'in', role: 'target', side: 'left' },
            { id: 'out', role: 'source', side: 'right' },
          ],
        },
        { nodeId: cVis, ports: [{ id: 'out', role: 'source', side: 'right' }] },
        { nodeId: farLeaf, ports: [{ id: 'in', role: 'target', side: 'left' }] },
      ],
    };

    const targetUnculled = createTargetSvg();
    const targetCulled = createTargetSvg();
    const unculledRenderer = createSvgRenderer({
      target: targetUnculled,
      createNodeContent: testNodeContent,
      edges: testEdgeConfig,
      viewportCulling: { enabled: false },
    });
    const culledRenderer = createSvgRenderer({
      target: targetCulled,
      createNodeContent: testNodeContent,
      edges: testEdgeConfig,
      viewportCulling: { enabled: true, overscan: 0 },
    });

    try {
      unculledRenderer.updateDocument({ type: 'reset', view, ports });
      unculledRenderer.updateSession({
        selection: { nodeIds: [cVis], edgeIds: [eCross] },
        viewport: { x: 0, y: 0, zoom: 1.5 },
      });

      culledRenderer.updateDocument({ type: 'reset', view, ports });
      culledRenderer.updateSession({
        selection: { nodeIds: [cVis], edgeIds: [eCross] },
        viewport: { x: 0, y: 0, zoom: 1.5 },
      });

      // Confirm live culled DOM physically omits off-screen nodes & off-screen edge!
      assert(
        targetUnculled.querySelectorAll('[data-nodebraid-node-id]').length === 5,
        'Expected unculled live SVG renderer to mount all 5 nodes.',
      );
      assert(
        targetCulled.querySelectorAll('[data-nodebraid-node-id]').length === 2,
        `Expected culled live SVG renderer to mount only 2 visible nodes, got ${targetCulled.querySelectorAll('[data-nodebraid-node-id]').length}.`,
      );
      assert(
        targetCulled.querySelector('[data-nodebraid-node-id="child-offscreen"]') === null,
        'Expected off-screen node to be culled from live DOM.',
      );
      assert(
        targetCulled.querySelector('[data-nodebraid-edge-id="edge-offscreen"]') === null,
        'Expected off-screen edge to be culled from live DOM.',
      );

      // Export offscreen from authoritative CanvasView + PortSnapshot (identical regardless of live renderer culling!).
      const exportedFromUnculled = exportSvgSnapshot({
        view,
        ports,
        edges: testEdgeConfig,
        createNodeContent: testNodeContent,
        padding: 24,
        backgroundColor: '#ffffff',
      });
      const exportedFromCulled = exportSvgSnapshot({
        view,
        ports,
        edges: testEdgeConfig,
        createNodeContent: testNodeContent,
        padding: 24,
        backgroundColor: '#ffffff',
      });
      assert(
        exportedFromCulled.svg === exportedFromUnculled.svg,
        'Expected offscreen SVG export to be identical under viewportCulling disabled vs enabled.',
      );

      const parsed = new DOMParser().parseFromString(exportedFromCulled.svg, 'image/svg+xml');
      assert(parsed.querySelectorAll('parsererror').length === 0, 'Expected zero XML parser errors in exported SVG.');
      assert(
        parsed.querySelectorAll('[data-nodebraid-node-id]').length === 5,
        'Expected exported SVG to include all 5 nodes including culled off-screen nodes.',
      );
      assert(
        parsed.querySelectorAll('[data-nodebraid-edge-id]').length === 2,
        'Expected exported SVG to include all 2 edges including culled off-screen edge.',
      );
      assert(
        parsed.querySelector('[data-nodebraid-node-id="child-offscreen"]') !== null &&
          parsed.querySelector('[data-nodebraid-edge-id="edge-offscreen"]') !== null,
        'Expected culled off-screen entities to be present in exported SVG.',
      );
      // Verify nested paint layer order: containers -> edges -> nodes, and zero interaction/selection chrome.
      const rootGroup = parsed.querySelector('[data-nodebraid-renderer-svg-root]');
      assert(rootGroup !== null, 'Expected diagram root group.');
      assert(
        rootGroup.getAttribute('transform') === null,
        'Expected exported diagram root to omit viewport transform.',
      );
      const layerClasses = Array.from(rootGroup.children, (child) => child.getAttribute('class'));
      assert(
        JSON.stringify(layerClasses) ===
          JSON.stringify([
            'nodebraid-renderer-svg__containers',
            'nodebraid-renderer-svg__edges',
            'nodebraid-renderer-svg__nodes',
          ]),
        `Expected containers -> edges -> nodes layer order, got ${JSON.stringify(layerClasses)}.`,
      );
      assert(parsed.querySelectorAll('[data-nodebraid-selected]').length === 0, 'Expected zero selection attributes.');
      assert(
        parsed.querySelectorAll('.nodebraid-renderer-svg__interaction').length === 0,
        'Expected zero interaction chrome layer.',
      );
      passed.push('svg-export-parity-with-viewport-culling');

      // Case 2: High-resolution PNG export at 1x and 2x scale + decoded pixel verification of off-screen node!
      const png1x = await exportPngSnapshot({
        view,
        ports,
        edges: testEdgeConfig,
        createNodeContent: testNodeContent,
        padding: 24,
        backgroundColor: '#ffffff',
        scale: 1,
      });
      const png2x = await exportPngSnapshot({
        view,
        ports,
        edges: testEdgeConfig,
        createNodeContent: testNodeContent,
        padding: 24,
        backgroundColor: '#ffffff',
        scale: 2,
      });

      assert(png1x.blob.type === 'image/png', `Expected image/png blob type, got ${png1x.blob.type}.`);
      assert(png2x.blob.type === 'image/png', `Expected image/png blob type, got ${png2x.blob.type}.`);
      assert(png2x.bytes.byteLength === png2x.blob.size, 'Expected PNG bytes length to equal Blob size.');
      for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
        assert(png2x.bytes[index] === PNG_SIGNATURE[index], `Expected valid PNG magic header byte at index ${index}.`);
      }
      assert(
        png1x.width === Math.ceil(exportedFromCulled.width) && png1x.height === Math.ceil(exportedFromCulled.height),
        'Expected 1x PNG dimensions to match SVG viewBox.',
      );
      assert(
        png2x.width === Math.ceil(exportedFromCulled.width * 2) &&
          png2x.height === Math.ceil(exportedFromCulled.height * 2),
        'Expected 2x PNG dimensions to match 2x scaled SVG viewBox.',
      );

      const decoded = await decodePngPixels(png2x.blob);
      assert(
        decoded.width === png2x.width && decoded.height === png2x.height,
        'Expected decoded PNG pixel dimensions.',
      );

      // Background corner pixel is opaque white.
      const bgPixel = decoded.sample(2, 2);
      assert(
        bgPixel[0] === 255 && bgPixel[1] === 255 && bgPixel[2] === 255 && bgPixel[3] === 255,
        `Expected white background pixel at (2, 2), got ${JSON.stringify(bgPixel)}.`,
      );

      // Sample center of visible node (cVis: x=40..160, y=60..120 -> sample top-left interior avoiding white text).
      const visSampleX = (40 + 16 - png2x.viewBox.x) * 2;
      const visSampleY = (60 + 16 - png2x.viewBox.y) * 2;
      const visPixel = decoded.sample(visSampleX, visSampleY);
      assert(
        visPixel[2] > 150 && visPixel[0] < 100 && visPixel[3] === 255,
        `Expected rendered blue ink inside visible node, got ${JSON.stringify(visPixel)}.`,
      );

      // Sample interior of culled off-screen node (cOff: x=1440..1580, y=950..1030).
      const offSampleX = (1440 + 16 - png2x.viewBox.x) * 2;
      const offSampleY = (950 + 16 - png2x.viewBox.y) * 2;
      const offPixel = decoded.sample(offSampleX, offSampleY);
      assert(
        offPixel[2] > 150 && offPixel[0] < 100 && offPixel[3] === 255,
        `Expected rendered blue ink inside off-screen culled node, got ${JSON.stringify(offPixel)}.`,
      );
      passed.push('png-export-high-dpi-and-pixel-verification');

      // Case 3: Invalid PNG export options throw structured SvgRendererError('INVALID_CONFIG') in browser.
      const invalidCases: readonly ExportPngSnapshotInput[] = [
        { view, scale: 0 },
        { view, scale: -1 },
        { view, scale: Number.NaN },
        { view: createCanvasKernel().read(), padding: 0, scale: 2 },
      ];
      for (const badInput of invalidCases) {
        let caught: unknown;
        try {
          await exportPngSnapshot(badInput);
        } catch (error) {
          caught = error;
        }
        assert(
          caught instanceof SvgRendererError && caught.code === 'INVALID_CONFIG',
          `Expected SvgRendererError('INVALID_CONFIG'), got ${String(caught)}.`,
        );
      }
      passed.push('png-export-invalid-options-in-browser');
    } finally {
      await unculledRenderer.dispose();
      await culledRenderer.dispose();
      targetUnculled.remove();
      targetCulled.remove();
    }
  }

  return passed;
}
