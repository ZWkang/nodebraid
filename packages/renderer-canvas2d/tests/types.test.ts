import { expect, test } from 'bun:test';

import { NodeBraidError } from '@nodebraid/diagnostics';
import type { CanvasRenderer, RendererFactory } from '@nodebraid/renderer-api';

import {
  Canvas2dRendererError,
  createCanvas2dRenderer,
  type Canvas2dContextRecoveryEvent,
  type Canvas2dDomEventPolicy,
  type Canvas2dEdgeConfig,
  type Canvas2dEdgePath,
  type Canvas2dEdgePresentation,
  type Canvas2dInputPolicies,
  type Canvas2dNodeRenderContext,
  type Canvas2dNodeRenderer,
  type Canvas2dRendererConfig,
  type Canvas2dRendererErrorCode,
} from '../src';
import * as rendererCanvas2dExports from '../src';
import { validateConfig } from '../src/canvas2d-config';

test('publishes a synchronous typed Canvas 2D Renderer Factory satisfying RendererFactory', () => {
  const verifyTypes = (target: HTMLElement, svg: SVGSVGElement, config: Canvas2dRendererConfig) => {
    const factory: RendererFactory<Canvas2dRendererConfig> = createCanvas2dRenderer;
    const renderer: CanvasRenderer = createCanvas2dRenderer({ target });
    const synchronous: CanvasRenderer = createCanvas2dRenderer(config);
    // @ts-expect-error Canvas 2D Renderer requires an HTMLElement container Target, not SVGSVGElement.
    createCanvas2dRenderer({ target: svg });
    // @ts-expect-error Canvas 2D Renderer config is readonly.
    config.edgeHitTolerance = 8;
    // @ts-expect-error Canvas 2D Renderer config is readonly.
    config.frameBatching = false;
    // @ts-expect-error Canvas 2D Renderer config is readonly.
    config.overscan = 64;
    return [factory, renderer, synchronous];
  };
  void verifyTypes;

  expect('default' in rendererCanvas2dExports).toBeFalse();
  expect('createRendererPlugin' in rendererCanvas2dExports).toBeFalse();
  expect('rendererService' in rendererCanvas2dExports).toBeFalse();
});

test('identifies Canvas 2D Provider failures structurally', () => {
  const codes: readonly Canvas2dRendererErrorCode[] = [
    'INVALID_CONFIG',
    'INVALID_TARGET',
    'TARGET_OCCUPIED',
    'TARGET_UNAVAILABLE',
    'CONTEXT_UNAVAILABLE',
    'INVALID_EDGE_PRESENTATION',
  ];
  // @ts-expect-error Canvas2dRendererErrorCode is a closed union.
  const unsupportedCode: Canvas2dRendererErrorCode = 'OTHER';
  void unsupportedCode;

  const error = new Canvas2dRendererError('INVALID_TARGET', 'Target is invalid.', { field: 'target' });
  expect(codes).toHaveLength(6);
  expect(error).toBeInstanceOf(NodeBraidError);
  expect(error).toMatchObject({
    domain: 'renderer.canvas2d',
    code: 'INVALID_TARGET',
    details: { field: 'target' },
  });
});

test('publishes synchronous custom node render hook, edge presentation, input policies, and context recovery types', () => {
  const verifyTypes = (
    target: HTMLElement,
    context: Canvas2dNodeRenderContext,
    edgeConfig: Canvas2dEdgeConfig,
    inputPolicies: Canvas2dInputPolicies,
    policy: Canvas2dDomEventPolicy,
    recoveryEvent: Canvas2dContextRecoveryEvent,
  ) => {
    const renderNode: Canvas2dNodeRenderer = ({ ctx, size, selected, zoom, devicePixelRatio }) => {
      ctx.fillStyle = selected ? '#dfe7ff' : '#ffffff';
      ctx.fillRect(0, 0, size.width, size.height);
      void zoom;
      void devicePixelRatio;
    };
    const paths: readonly Canvas2dEdgePath[] = ['straight', 'orthogonal', 'bezier', 'orthogonal-avoid'];
    const presentation: Canvas2dEdgePresentation = { path: paths[1]!, label: '' };
    createCanvas2dRenderer({
      target,
      devicePixelRatio: 2,
      maxDevicePixelRatio: 3,
      frameBatching: true,
      overscan: 120,
      inputPolicies,
      renderNode,
      edges: { previewPath: 'orthogonal-avoid', resolve: () => presentation },
      onContextLost: (event) => {
        void event.lostCount;
        void event.documentRevision;
      },
      onContextRestored: (event) => {
        void event.restoredCount;
      },
    });
    // @ts-expect-error Node positions belong to the Provider, not renderNode.
    void context.position;
    // @ts-expect-error Context geometry is immutable.
    context.size.width = 10;
    // @ts-expect-error Application data remains opaque.
    void context.data.label;
    // @ts-expect-error Recovery event fields are readonly.
    recoveryEvent.lostCount = 2;
    // @ts-expect-error Edge config is readonly.
    edgeConfig.previewPath = 'bezier';
    // @ts-expect-error DOM event policy is readonly.
    policy.preventDefault = true;
    return [renderNode, presentation];
  };
  void verifyTypes;
});

function createFakeHostTarget(kind: 'div' | 'canvas' = 'div'): HTMLElement {
  class FakeHTMLElement {
    ownerDocument: unknown;
  }
  class FakeHTMLCanvasElement extends FakeHTMLElement {}
  const fakeWindow = {
    HTMLElement: FakeHTMLElement,
    HTMLCanvasElement: FakeHTMLCanvasElement,
  };
  const target = kind === 'canvas' ? new FakeHTMLCanvasElement() : new FakeHTMLElement();
  target.ownerDocument = { defaultView: fakeWindow };
  return target as unknown as HTMLElement;
}

test('validates Canvas2dRendererConfig with single-read semantics and rejects unknown fields or invalid values', () => {
  expect(() => validateConfig(null as unknown as Canvas2dRendererConfig)).toThrow(Canvas2dRendererError);
  expect(() => validateConfig([] as unknown as Canvas2dRendererConfig)).toThrow(Canvas2dRendererError);

  const canvasTarget = createFakeHostTarget('canvas');
  expect(() => validateConfig({ target: canvasTarget })).toThrow(
    expect.objectContaining({ domain: 'renderer.canvas2d', code: 'INVALID_TARGET' }),
  );

  const divTarget = createFakeHostTarget('div');
  expect(() => validateConfig({ target: divTarget, unknownField: true } as unknown as Canvas2dRendererConfig)).toThrow(
    expect.objectContaining({ code: 'INVALID_CONFIG', details: { field: 'unknownField' } }),
  );

  const unknownSymbol = Symbol('extra');
  expect(() => validateConfig({ target: divTarget, [unknownSymbol]: 1 } as unknown as Canvas2dRendererConfig)).toThrow(
    expect.objectContaining({ code: 'INVALID_CONFIG', details: { field: 'config.[symbol]' } }),
  );

  expect(() => validateConfig({ target: divTarget, devicePixelRatio: 0 })).toThrow(
    expect.objectContaining({ code: 'INVALID_CONFIG', details: { field: 'devicePixelRatio' } }),
  );
  expect(() => validateConfig({ target: divTarget, maxDevicePixelRatio: Number.NaN })).toThrow(
    expect.objectContaining({ code: 'INVALID_CONFIG', details: { field: 'maxDevicePixelRatio' } }),
  );
  expect(() => validateConfig({ target: divTarget, overscan: -1 })).toThrow(
    expect.objectContaining({ code: 'INVALID_CONFIG', details: { field: 'overscan' } }),
  );
  expect(() => validateConfig({ target: divTarget, frameBatching: 'yes' as unknown as boolean })).toThrow(
    expect.objectContaining({ code: 'INVALID_CONFIG', details: { field: 'frameBatching' } }),
  );
  expect(() =>
    validateConfig({
      target: divTarget,
      inputPolicies: { wheel: { preventDefault: true, extra: false } } as unknown as Canvas2dInputPolicies,
    }),
  ).toThrow(expect.objectContaining({ code: 'INVALID_CONFIG', details: { field: 'inputPolicies.wheel.extra' } }));
  expect(() =>
    validateConfig({
      target: divTarget,
      edges: { resolve: () => ({ path: 'straight' }), previewPath: 'curved' as Canvas2dEdgePath },
    }),
  ).toThrow(expect.objectContaining({ code: 'INVALID_CONFIG', details: { field: 'edges.previewPath' } }));

  // Single-read check: each config getter is read at most once.
  const reads: Record<string, number> = {};
  const trackedConfig: Record<string, unknown> = {};
  const entries: Record<string, unknown> = {
    target: divTarget,
    edgeHitTolerance: 6,
    connectionAnchorHitTolerance: 10,
    devicePixelRatio: 2,
    maxDevicePixelRatio: 2,
    frameBatching: false,
    overscan: 0,
    inputPolicies: { wheel: { preventDefault: true } },
    renderNode: () => undefined,
    edges: { resolve: () => ({ path: 'orthogonal' as const }), previewPath: 'bezier' as const },
    onContextLost: () => undefined,
    onContextRestored: () => undefined,
  };
  for (const [key, value] of Object.entries(entries)) {
    reads[key] = 0;
    Object.defineProperty(trackedConfig, key, {
      enumerable: true,
      get() {
        reads[key] = (reads[key] ?? 0) + 1;
        return value;
      },
    });
  }
  const validated = validateConfig(trackedConfig as unknown as Canvas2dRendererConfig);
  expect(validated.edgeHitTolerance).toBe(6);
  expect(validated.connectionAnchorHitTolerance).toBe(10);
  expect(validated.devicePixelRatio).toBe(2);
  expect(validated.maxDevicePixelRatio).toBe(2);
  expect(validated.frameBatching).toBe(false);
  expect(validated.overscan).toBe(0);
  expect(validated.inputPolicies.wheel.preventDefault).toBe(true);
  for (const [key, count] of Object.entries(reads)) {
    expect(count).toBe(1);
    void key;
  }
});
