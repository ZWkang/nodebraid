import { describe, expect, test } from 'bun:test';

import { createCanvasKernel, edgeId, nodeId, type CanvasEdge, type CanvasNode } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';

import {
  exportPngSnapshot,
  exportSvgSnapshot,
  SvgRendererError,
  type ExportPngSnapshotInput,
  type ExportSvgSnapshotInput,
  type SvgEdgeConfig,
} from '../src';

function createKernelView(nodes: readonly CanvasNode[], edges: readonly CanvasEdge[] = []) {
  const kernel = createCanvasKernel();
  if (nodes.length > 0 || edges.length > 0) {
    kernel.transact((transaction) => {
      for (const node of nodes) transaction.nodes.add(node);
      for (const edge of edges) transaction.edges.add(edge);
    });
  }
  return kernel.read();
}

describe('offscreen exportSvgSnapshot and exportPngSnapshot', () => {
  test('renders flat graph offscreen without DOM, strips transient chrome, and honors padding/backgroundColor/styles', () => {
    const view = createKernelView(
      [
        { id: nodeId('n-a'), type: 'step', position: { x: 80, y: 100 }, size: { width: 160, height: 88 }, data: null },
        {
          id: nodeId('n-far'),
          type: 'note',
          position: { x: 2400, y: 1200 },
          size: { width: 120, height: 60 },
          data: null,
        },
      ],
      [
        {
          id: edgeId('e-1'),
          type: 'flow',
          source: { nodeId: nodeId('n-a'), portId: 'out' },
          target: { nodeId: nodeId('n-far'), portId: 'in' },
          data: { label: 'Far & <escaped>' },
        },
      ],
    );
    const ports: PortSnapshot = {
      documentRevision: view.snapshot.revision,
      generation: 1,
      nodes: [
        { nodeId: nodeId('n-a'), ports: [{ id: 'out', role: 'source', side: 'right' }] },
        { nodeId: nodeId('n-far'), ports: [{ id: 'in', role: 'target', side: 'left' }] },
      ],
    };
    const edges: SvgEdgeConfig = {
      previewPath: 'bezier',
      resolve: (edge) => ({
        path: 'orthogonal',
        label: (edge.data as { label?: string } | null)?.label,
      }),
    };

    const result = exportSvgSnapshot({
      view,
      ports,
      edges,
      padding: 32,
      backgroundColor: '#f8fafc',
      styles: '.custom-rule { stroke-width: 3; }',
    });

    expect(result.viewBox.x).toBeLessThanOrEqual(80 - 32);
    expect(result.viewBox.y).toBeLessThanOrEqual(100 - 32);
    expect(result.viewBox.x + result.viewBox.width).toBeGreaterThanOrEqual(2520 + 32);
    expect(result.viewBox.y + result.viewBox.height).toBeGreaterThanOrEqual(1260 + 32);
    expect(result.width).toBe(result.viewBox.width);
    expect(result.height).toBe(result.viewBox.height);

    expect(result.svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(result.svg).toContain('data-nodebraid-export-background=""');
    expect(result.svg).toContain('fill="#f8fafc"');
    expect(result.svg).toContain('.custom-rule { stroke-width: 3; }');
    expect(result.svg).toContain('data-nodebraid-node-id="n-a"');
    expect(result.svg).toContain('data-nodebraid-node-id="n-far"');
    expect(result.svg).toContain('data-nodebraid-edge-id="e-1"');
    expect(result.svg).toContain('data-nodebraid-edge-path="orthogonal"');
    expect(result.svg).toContain('data-nodebraid-edge-arrow=""');
    expect(result.svg).toContain('Far &amp; &lt;escaped&gt;');

    // Flat graph keeps 2 entity layers (edges, nodes) with zero containers layer and zero transient chrome.
    expect(result.svg).not.toContain('class="nodebraid-renderer-svg__containers"');
    expect(result.svg).not.toContain('class="nodebraid-renderer-svg__interaction"');
    expect(result.svg).not.toContain('data-nodebraid-selected');
    expect(result.svg).not.toContain('data-nodebraid-reconnecting');
    expect(result.svg).not.toContain('transform="matrix(');
  });

  test('renders nested parentId graphs with containers -> edges -> nodes paint order and depth/parent attributes', () => {
    const view = createKernelView(
      [
        {
          id: nodeId('z-outer'),
          type: 'group',
          position: { x: 20, y: 20 },
          size: { width: 400, height: 300 },
          data: null,
        },
        {
          id: nodeId('a-inner'),
          type: 'group',
          position: { x: 40, y: 60 },
          size: { width: 220, height: 180 },
          parentId: nodeId('z-outer'),
          data: null,
        },
        {
          id: nodeId('b-leaf'),
          type: 'step',
          position: { x: 60, y: 100 },
          size: { width: 120, height: 60 },
          parentId: nodeId('a-inner'),
          data: null,
        },
        {
          id: nodeId('c-root-leaf'),
          type: 'step',
          position: { x: 500, y: 100 },
          size: { width: 120, height: 60 },
          data: null,
        },
      ],
      [
        {
          id: edgeId('e-nested'),
          type: 'flow',
          source: { nodeId: nodeId('b-leaf') },
          target: { nodeId: nodeId('c-root-leaf') },
          data: null,
        },
      ],
    );

    const result = exportSvgSnapshot({ view });
    const containersIndex = result.svg.indexOf('class="nodebraid-renderer-svg__containers"');
    const edgesIndex = result.svg.indexOf('class="nodebraid-renderer-svg__edges"');
    const nodesIndex = result.svg.indexOf('class="nodebraid-renderer-svg__nodes"');
    expect(containersIndex).toBeGreaterThan(-1);
    expect(edgesIndex).toBeGreaterThan(containersIndex);
    expect(nodesIndex).toBeGreaterThan(edgesIndex);

    // Within containers layer: depth 0 (z-outer) before depth 1 (a-inner), even though 'a-inner' < 'z-outer'.
    const outerIndex = result.svg.indexOf('data-nodebraid-node-id="z-outer"');
    const innerIndex = result.svg.indexOf('data-nodebraid-node-id="a-inner"');
    expect(outerIndex).toBeGreaterThan(containersIndex);
    expect(innerIndex).toBeGreaterThan(outerIndex);
    expect(innerIndex).toBeLessThan(edgesIndex);

    // Within nodes layer: depth 0 (c-root-leaf) before depth 2 (b-leaf).
    const rootLeafIndex = result.svg.indexOf('data-nodebraid-node-id="c-root-leaf"');
    const deepLeafIndex = result.svg.indexOf('data-nodebraid-node-id="b-leaf"');
    expect(rootLeafIndex).toBeGreaterThan(nodesIndex);
    expect(deepLeafIndex).toBeGreaterThan(rootLeafIndex);

    expect(result.svg).toContain(
      'data-nodebraid-node-id="a-inner" data-nodebraid-node-type="group" data-nodebraid-depth="1" data-nodebraid-parent-id="z-outer"',
    );
    expect(result.svg).toContain(
      'data-nodebraid-node-id="b-leaf" data-nodebraid-node-type="step" data-nodebraid-depth="2" data-nodebraid-parent-id="a-inner"',
    );
  });

  test('handles empty snapshots, default-routed waypoints/self-loops, and XML 1.0 control character sanitization', () => {
    const emptyResult = exportSvgSnapshot({ view: createKernelView([]), padding: 16 });
    expect(emptyResult.viewBox).toEqual({ x: 0, y: 0, width: 32, height: 32 });
    expect(emptyResult.svg).toContain('viewBox="0 0 32 32"');

    const loopView = createKernelView(
      [
        {
          id: nodeId('solo'),
          type: 'step',
          position: { x: 100, y: 100 },
          size: { width: 120, height: 60 },
          data: null,
        },
      ],
      [
        {
          id: edgeId('loop'),
          type: 'flow',
          source: { nodeId: nodeId('solo') },
          target: { nodeId: nodeId('solo') },
          data: { label: 'Bad\u0007Text\u000BHere' },
        },
      ],
    );
    const loopResult = exportSvgSnapshot({
      view: loopView,
      edges: {
        previewPath: 'orthogonal',
        resolve: (edge) => ({ path: 'orthogonal', label: (edge.data as { label: string }).label }),
      },
    });
    expect(loopResult.svg).toContain('BadTextHere');
    expect(loopResult.svg).not.toContain('\u0007');
    expect(loopResult.svg).not.toContain('\u000B');
  });

  test('rejects invalid options, unsized nodes, and headless PNG/createNodeContent environments with structured errors', async () => {
    const view = createKernelView([
      { id: nodeId('n1'), type: 'step', position: { x: 0, y: 0 }, size: { width: 100, height: 50 }, data: null },
    ]);

    expect(() => exportSvgSnapshot(null as unknown as ExportSvgSnapshotInput)).toThrow(SvgRendererError);
    expect(() => exportSvgSnapshot({ view, padding: -1 })).toThrow(SvgRendererError);
    expect(() => exportSvgSnapshot({ view, padding: Number.NaN })).toThrow(SvgRendererError);
    expect(() => exportSvgSnapshot({ view, backgroundColor: '   ' })).toThrow(SvgRendererError);
    expect(() => exportSvgSnapshot({ view, unknown: true } as unknown as ExportSvgSnapshotInput)).toThrow(
      SvgRendererError,
    );

    // Custom createNodeContent without a DOM Document throws EXPORT_UNAVAILABLE.
    expect(() =>
      exportSvgSnapshot({
        view,
        createNodeContent: ({ document }) => document.createElementNS('http://www.w3.org/2000/svg', 'g'),
      }),
    ).toThrow(expect.objectContaining({ name: 'SvgRendererError', code: 'EXPORT_UNAVAILABLE' }));

    // Unsized node throws RendererError('INVALID_DOCUMENT_UPDATE').
    const unsizedView = createKernelView([
      { id: nodeId('unsized'), type: 'step', position: { x: 0, y: 0 }, data: null },
    ]);
    expect(() => exportSvgSnapshot({ view: unsizedView })).toThrow(RendererError);

    // Zero-sized node (valid in Kernel) with ports rejects cleanly with RendererError('INVALID_DOCUMENT_UPDATE') rather than an untyped Error.
    const zeroSizeView = createKernelView(
      [
        { id: nodeId('zero'), type: 'step', position: { x: 0, y: 0 }, size: { width: 0, height: 0 }, data: null },
        { id: nodeId('peer'), type: 'step', position: { x: 100, y: 0 }, size: { width: 80, height: 40 }, data: null },
      ],
      [
        {
          id: edgeId('e-zero'),
          type: 'flow',
          source: { nodeId: nodeId('zero'), portId: 'out' },
          target: { nodeId: nodeId('peer'), portId: 'in' },
          data: null,
        },
      ],
    );
    expect(() =>
      exportSvgSnapshot({
        view: zeroSizeView,
        ports: {
          documentRevision: zeroSizeView.snapshot.revision,
          generation: 1,
          nodes: [
            { nodeId: nodeId('peer'), ports: [{ id: 'in', role: 'target' }] },
            { nodeId: nodeId('zero'), ports: [{ id: 'out', role: 'source' }] },
          ],
        },
      }),
    ).toThrow(expect.objectContaining({ name: RendererError.name, code: 'INVALID_DOCUMENT_UPDATE' }));

    // Dangling parentId and mismatched/malformed PortSnapshot reject with RendererError('INVALID_DOCUMENT_UPDATE').
    const danglingParentView = {
      snapshot: {
        revision: 1,
        nodes: [
          {
            id: nodeId('orphan'),
            type: 'step',
            position: { x: 0, y: 0 },
            size: { width: 80, height: 40 },
            parentId: nodeId('missing-parent'),
            data: null,
          },
        ],
        edges: [],
      },
      query: view.query,
    } as unknown as ExportSvgSnapshotInput['view'];
    expect(() => exportSvgSnapshot({ view: danglingParentView })).toThrow(
      expect.objectContaining({ name: RendererError.name, code: 'INVALID_DOCUMENT_UPDATE' }),
    );
    expect(() =>
      exportSvgSnapshot({
        view,
        ports: {
          documentRevision: view.snapshot.revision + 99,
          generation: 1,
          nodes: [],
        },
      }),
    ).toThrow(expect.objectContaining({ name: RendererError.name, code: 'INVALID_DOCUMENT_UPDATE' }));

    // PNG invalid scale rejects with INVALID_CONFIG even in headless environment.
    await expect(exportPngSnapshot({ view, scale: 0 })).rejects.toMatchObject({
      name: 'SvgRendererError',
      code: 'INVALID_CONFIG',
    });
    await expect(exportPngSnapshot({ view, scale: -2 })).rejects.toMatchObject({
      name: 'SvgRendererError',
      code: 'INVALID_CONFIG',
    });
    await expect(exportPngSnapshot({ view, scale: Number.POSITIVE_INFINITY })).rejects.toMatchObject({
      name: 'SvgRendererError',
      code: 'INVALID_CONFIG',
    });
    await expect(exportPngSnapshot({ view, extra: 1 } as unknown as ExportPngSnapshotInput)).rejects.toMatchObject({
      name: 'SvgRendererError',
      code: 'INVALID_CONFIG',
    });

    // PNG empty graph with padding 0 rejects with INVALID_CONFIG (0x0 dimensions).
    await expect(exportPngSnapshot({ view: createKernelView([]), padding: 0 })).rejects.toMatchObject({
      name: 'SvgRendererError',
      code: 'INVALID_CONFIG',
    });

    // PNG in headless Bun without browser canvas/Image rejects with EXPORT_UNAVAILABLE.
    await expect(exportPngSnapshot({ view, scale: 2 })).rejects.toMatchObject({
      name: 'SvgRendererError',
      code: 'EXPORT_UNAVAILABLE',
    });
  });

  test('preserves positive viewBox extents for sub-0.005 node sizes and padding', () => {
    const tinyView = createKernelView([
      {
        id: nodeId('tiny'),
        type: 'default',
        position: { x: 1, y: 2 },
        size: { width: 0.001, height: 0.002 },
        data: {},
      },
    ]);
    const tinyResult = exportSvgSnapshot({ view: tinyView, padding: 0 });
    expect(tinyResult.width).toBeGreaterThan(0);
    expect(tinyResult.height).toBeGreaterThan(0);
    expect(tinyResult.width).toBeCloseTo(0.001, 10);
    expect(tinyResult.height).toBeCloseTo(0.002, 10);
    expect(tinyResult.viewBox.x).toBe(1);
    expect(tinyResult.viewBox.y).toBe(2);
    expect(tinyResult.viewBox.width).toBe(tinyResult.width);
    expect(tinyResult.viewBox.height).toBe(tinyResult.height);

    const emptyTinyPadding = exportSvgSnapshot({ view: createKernelView([]), padding: 0.001 });
    expect(emptyTinyPadding.width).toBe(0.002);
    expect(emptyTinyPadding.height).toBe(0.002);
  });

  test('exports node/edge type attributes and extended edge styling (dashed, animated, arrows, pill multiline label)', () => {
    const view = createKernelView(
      [
        { id: nodeId('n1'), type: 'trigger', position: { x: 0, y: 0 }, size: { width: 120, height: 60 }, data: null },
        { id: nodeId('n2'), type: 'action', position: { x: 260, y: 0 }, size: { width: 120, height: 60 }, data: null },
      ],
      [
        {
          id: edgeId('e-styled'),
          type: 'async-link',
          source: { nodeId: nodeId('n1') },
          target: { nodeId: nodeId('n2') },
          data: null,
        },
        {
          id: edgeId('e-none'),
          type: 'plain-link',
          source: { nodeId: nodeId('n2') },
          target: { nodeId: nodeId('n1') },
          data: null,
        },
      ],
    );
    const result = exportSvgSnapshot({
      view,
      edges: {
        previewPath: 'bezier',
        resolve: (edge) =>
          edge.id === edgeId('e-styled')
            ? {
                path: 'orthogonal',
                dashed: '8 3',
                animated: true,
                arrow: 'both',
                label: 'Line 1\nLine 2\nLine 3',
                labelStyle: { pill: true, maxLines: 2, className: 'edge-emphasis' },
              }
            : { path: 'straight', dashed: true, arrow: 'none' },
      },
    });
    expect(result.svg).toContain('data-nodebraid-node-type="trigger"');
    expect(result.svg).toContain('data-nodebraid-node-type="action"');
    expect(result.svg).toContain('data-nodebraid-edge-type="async-link"');
    expect(result.svg).toContain('data-nodebraid-edge-type="plain-link"');
    expect(result.svg).toContain('stroke-dasharray="8 3"');
    expect(result.svg).toContain('data-nodebraid-edge-dashed="8 3"');
    expect(result.svg).toContain('data-nodebraid-edge-animated="true"');
    expect(result.svg).toContain('data-nodebraid-edge-arrow="start"');
    expect(result.svg).toContain('data-nodebraid-edge-arrow="end"');
    expect(result.svg).toContain('data-nodebraid-edge-label-pill=""');
    expect(result.svg).toContain('data-nodebraid-edge-label-truncated="true"');
    expect(result.svg).toContain('class="nodebraid-renderer-svg__edge-label edge-emphasis"');
    expect(result.svg).toContain('>Line 1</tspan>');
    expect(result.svg).toContain('>Line 2</tspan>');
    expect(result.svg).not.toContain('Line 3');
    expect(result.svg).toContain('stroke-dasharray="6 4"');
  });

  test('handles extreme large and tiny scales without overflow or sub-0.01 origin clipping, and rejects overflowing bounds or Array inputs', () => {
    // 1. Large coordinates >= 1e155 stay finite without roundSvgCoord * 100 overflow.
    const largeView = createKernelView(
      [
        { id: nodeId('l1'), type: 'step', position: { x: 0, y: 0 }, size: { width: 100, height: 60 }, data: null },
        {
          id: nodeId('l2'),
          type: 'step',
          position: { x: 1e155, y: 0 },
          size: { width: 100, height: 60 },
          data: null,
        },
      ],
      [
        {
          id: edgeId('e-large'),
          type: 'flow',
          source: { nodeId: nodeId('l1') },
          target: { nodeId: nodeId('l2') },
          data: null,
        },
      ],
    );
    const largeExport = exportSvgSnapshot({
      view: largeView,
      edges: { previewPath: 'bezier', resolve: () => ({ path: 'bezier' }) },
      padding: 0,
    });
    expect(Number.isFinite(largeExport.viewBox.x)).toBe(true);
    expect(Number.isFinite(largeExport.viewBox.y)).toBe(true);
    expect(Number.isFinite(largeExport.viewBox.width)).toBe(true);
    expect(Number.isFinite(largeExport.viewBox.height)).toBe(true);
    expect(largeExport.viewBox.width).toBeGreaterThanOrEqual(1e155);

    // 2. Tiny coordinates (1e-13) keep exact unclipped origin and positive extents.
    const tinyView = createKernelView([
      {
        id: nodeId('t1'),
        type: 'step',
        position: { x: 1e-13, y: 2e-13 },
        size: { width: 1e-13, height: 1e-13 },
        data: null,
      },
    ]);
    const tinyExport = exportSvgSnapshot({ view: tinyView, padding: 0 });
    expect(tinyExport.viewBox.x).toBe(1e-13);
    expect(tinyExport.viewBox.y).toBe(2e-13);
    expect(Math.abs(tinyExport.viewBox.width - 1e-13) / 1e-13).toBeLessThan(1e-12);
    expect(Math.abs(tinyExport.viewBox.height - 1e-13) / 1e-13).toBeLessThan(1e-12);

    // 3. Spanning opposite-sign 1e308 coordinates throw structured EXPORT_FAILED instead of emitting Infinity viewBox.
    const spanningView = createKernelView([
      {
        id: nodeId('s1'),
        type: 'step',
        position: { x: -1e308, y: 0 },
        size: { width: 100, height: 50 },
        data: null,
      },
      {
        id: nodeId('s2'),
        type: 'step',
        position: { x: 1e308, y: 0 },
        size: { width: 100, height: 50 },
        data: null,
      },
    ]);
    expect(() => exportSvgSnapshot({ view: spanningView, padding: 0 })).toThrow(SvgRendererError);

    // 4. Array input and Array edges config are rejected with INVALID_CONFIG.
    expect(() => exportSvgSnapshot([] as unknown as ExportSvgSnapshotInput)).toThrow(SvgRendererError);
    expect(() => exportSvgSnapshot({ view: tinyView, edges: [] as unknown as SvgEdgeConfig })).toThrow(
      SvgRendererError,
    );
  });
});
