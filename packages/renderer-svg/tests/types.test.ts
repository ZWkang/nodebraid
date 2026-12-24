import { expect, test } from 'bun:test';

import { NodeBraidError } from '@nodebraid/diagnostics';
import type { CanvasRenderer } from '@nodebraid/renderer-api';

import {
  createSvgRenderer,
  SvgRendererError,
  type SvgAccessibilityConfig,
  type SvgBackgroundConfig,
  type SvgBackgroundVariant,
  type SvgEdgeArrow,
  type SvgEdgeConfig,
  type SvgEdgeLabelStyle,
  type SvgEdgePath,
  type SvgEdgePresentation,
  type SvgNodeContentContext,
  type SvgNodeContentFactory,
  type SvgRendererConfig,
  type SvgRendererErrorCode,
  type SvgViewportCullingConfig,
} from '../src';
import * as rendererSvgExports from '../src';

test('publishes a synchronous typed SVG Renderer Factory', () => {
  const verifyTypes = (target: SVGSVGElement, html: HTMLElement, config: SvgRendererConfig) => {
    const renderer: CanvasRenderer = createSvgRenderer({ target });
    const synchronous: CanvasRenderer = createSvgRenderer(config);
    // @ts-expect-error SVG Renderer requires an existing SVGSVGElement Target.
    createSvgRenderer({ target: html });
    // @ts-expect-error SVG Renderer config is readonly.
    config.edgeHitTolerance = 8;
    // @ts-expect-error SVG Renderer config is readonly.
    config.connectionAnchorHitTolerance = 12;
    return [renderer, synchronous];
  };
  void verifyTypes;

  expect('default' in rendererSvgExports).toBeFalse();
  expect('createRendererPlugin' in rendererSvgExports).toBeFalse();
  expect('rendererService' in rendererSvgExports).toBeFalse();
});

test('identifies SVG Provider failures structurally', () => {
  const codes: readonly SvgRendererErrorCode[] = [
    'INVALID_CONFIG',
    'INVALID_TARGET',
    'TARGET_OCCUPIED',
    'TARGET_UNAVAILABLE',
    'INVALID_NODE_CONTENT',
    'INVALID_EDGE_PRESENTATION',
  ];
  // @ts-expect-error SvgRendererErrorCode is a closed union.
  const unsupportedCode: SvgRendererErrorCode = 'OTHER';
  void unsupportedCode;

  const error = new SvgRendererError('INVALID_TARGET', 'Target is invalid.', { field: 'target' });
  expect(codes).toHaveLength(6);
  expect(error).toBeInstanceOf(NodeBraidError);
  expect(error).toMatchObject({
    domain: 'renderer.svg',
    code: 'INVALID_TARGET',
    details: { field: 'target' },
  });
});

test('publishes synchronous application-owned SVG Node content without exposing geometry writes', () => {
  const verifyTypes = (target: SVGSVGElement, context: SvgNodeContentContext) => {
    const content: SvgNodeContentFactory = ({ document, data, size }) => {
      const root = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      root.textContent = String(data);
      root.setAttribute('x', String(size.width / 2));
      return root;
    };
    createSvgRenderer({ target, createNodeContent: content });
    // @ts-expect-error Content construction must finish synchronously.
    const asynchronous: SvgNodeContentFactory = async () => content(context);
    // @ts-expect-error HTML is not SVG Node content.
    const html: SvgNodeContentFactory = () => target.ownerDocument.createElement('div');
    // @ts-expect-error Node positions belong to the Provider, not content construction.
    void context.position;
    // @ts-expect-error Context geometry is immutable.
    context.size.width = 10;
    // @ts-expect-error Application data remains opaque.
    void context.data.label;
    return [asynchronous, html];
  };
  void verifyTypes;
  expect('SvgNodeContentContext' in rendererSvgExports).toBeFalse();
});

test('publishes synchronous Edge presentation with an explicit independent preview path', () => {
  const verifyTypes = (target: SVGSVGElement, config: SvgEdgeConfig) => {
    const supportedPaths: readonly SvgEdgePath[] = ['straight', 'orthogonal', 'bezier', 'orthogonal-avoid'];
    const path: SvgEdgePath = supportedPaths[1]!;
    const presentation: SvgEdgePresentation = { path, label: '' };
    createSvgRenderer({ target, edges: { previewPath: 'orthogonal-avoid', resolve: () => presentation } });
    // @ts-expect-error A preview has no Edge, so its path must be configured explicitly.
    const missingPreview: SvgEdgeConfig = { resolve: () => presentation };
    // @ts-expect-error Presentation resolution must finish synchronously.
    const asynchronous: SvgEdgeConfig['resolve'] = async () => presentation;
    // @ts-expect-error Only the supported path forms belong to the new presentation contract.
    const unsupportedPath: SvgEdgePath = 'curved';
    // @ts-expect-error Labels are plain text, not elements or application components.
    const elementLabel: SvgEdgePresentation = { path, label: target };
    // @ts-expect-error Provider configuration is immutable.
    config.previewPath = 'orthogonal';
    const resolve: SvgEdgeConfig['resolve'] = (edge) => {
      // @ts-expect-error Application data is opaque to the framework.
      void edge.data.label;
      // @ts-expect-error The projection callback cannot change the Document Edge.
      edge.type = 'changed';
      return presentation;
    };
    return [missingPreview, asynchronous, unsupportedPath, elementLabel, resolve];
  };
  void verifyTypes;
  expect('SvgEdgePresentation' in rendererSvgExports).toBeFalse();
});

test('publishes optional readonly viewportCulling configuration on SvgRendererConfig', () => {
  const verifyTypes = (target: SVGSVGElement, culling: SvgViewportCullingConfig) => {
    createSvgRenderer({ target, viewportCulling: { enabled: false } });
    createSvgRenderer({ target, viewportCulling: { enabled: true } });
    createSvgRenderer({ target, viewportCulling: { enabled: true, overscan: 160 } });
    createSvgRenderer({ target, viewportCulling: culling });
    // @ts-expect-error viewportCulling.enabled is required.
    const missingEnabled: SvgViewportCullingConfig = { overscan: 120 };
    // @ts-expect-error viewportCulling.enabled must be boolean.
    const invalidEnabled: SvgViewportCullingConfig = { enabled: 'true' };
    // @ts-expect-error viewportCulling.overscan must be numeric.
    const invalidOverscan: SvgViewportCullingConfig = { enabled: true, overscan: '120px' };
    // @ts-expect-error viewportCulling fields are readonly.
    culling.enabled = false;
    // @ts-expect-error viewportCulling fields are readonly.
    culling.overscan = 0;
    return [missingEnabled, invalidEnabled, invalidOverscan];
  };
  void verifyTypes;
  expect('SvgViewportCullingConfig' in rendererSvgExports).toBeFalse();
});

test('publishes optional background and extended edge presentation contracts on SvgRendererConfig', () => {
  const verifyTypes = (target: SVGSVGElement, background: SvgBackgroundConfig, labelStyle: SvgEdgeLabelStyle) => {
    const variants: readonly SvgBackgroundVariant[] = ['dots', 'lines'];
    const arrows: readonly SvgEdgeArrow[] = ['none', 'end', 'start', 'both'];
    const bg: SvgBackgroundConfig = {
      variant: variants[0]!,
      gap: 24,
      size: 2,
      color: '#94a3b8',
      minScreenGap: 8,
    };
    const presentation: SvgEdgePresentation = {
      path: 'bezier',
      label: 'Line 1\nLine 2',
      dashed: '6 4',
      animated: true,
      arrow: arrows[3]!,
      labelStyle: { pill: true, maxLines: 2, className: 'edge-pill' },
    };
    createSvgRenderer({
      target,
      background: bg,
      edges: { previewPath: 'bezier', resolve: () => presentation },
    });
    createSvgRenderer({ target, background });
    // @ts-expect-error background.variant is restricted to 'dots' | 'lines'.
    const badVariant: SvgBackgroundConfig = { variant: 'cross' };
    // @ts-expect-error background fields are readonly.
    background.gap = 10;
    // @ts-expect-error arrow is restricted to 'none' | 'end' | 'start' | 'both'.
    const badArrow: SvgEdgePresentation = { path: 'straight', arrow: 'middle' };
    // @ts-expect-error labelStyle fields are readonly.
    labelStyle.pill = false;
    return [badVariant, badArrow];
  };
  void verifyTypes;
  expect('SvgBackgroundConfig' in rendererSvgExports).toBeFalse();
  expect('SvgEdgeLabelStyle' in rendererSvgExports).toBeFalse();
});

test('publishes optional readonly accessibility configuration on SvgRendererConfig', () => {
  const verifyTypes = (target: SVGSVGElement, accessibility: SvgAccessibilityConfig) => {
    createSvgRenderer({
      target,
      accessibility: {
        rootTabIndex: 0,
        canvasLabel: 'Workflow canvas',
        describeNode: (node) => `Step ${node.id}`,
        describeEdge: (edge) => `Connection ${edge.id}`,
        announceStatus: true,
      },
    });
    createSvgRenderer({ target, accessibility });
    // @ts-expect-error accessibility.rootTabIndex must be numeric.
    const badTabIndex: SvgAccessibilityConfig = { rootTabIndex: '0' };
    // @ts-expect-error accessibility.canvasLabel must be string.
    const badLabel: SvgAccessibilityConfig = { canvasLabel: 123 };
    // @ts-expect-error accessibility.announceStatus must be boolean.
    const badAnnounce: SvgAccessibilityConfig = { announceStatus: 'polite' };
    // @ts-expect-error accessibility fields are readonly.
    accessibility.rootTabIndex = -1;
    // @ts-expect-error accessibility fields are readonly.
    accessibility.announceStatus = false;
    return [badTabIndex, badLabel, badAnnounce];
  };
  void verifyTypes;
  expect('SvgAccessibilityConfig' in rendererSvgExports).toBeFalse();
});
