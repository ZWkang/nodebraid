import { test } from 'bun:test';

import type { InteractionProjection } from '@nodebraid/interaction-api';
import type { NodeId } from '@nodebraid/kernel';
import type { CanvasRenderer, RendererFactory } from '@nodebraid/renderer-api';
import type { Plugin } from '@nodebraid/runtime-cordis';

import {
  createRendererPlugin,
  type OverlayAnchorTarget,
  type OverlayGeometry,
  type RendererProjectionSnapshot,
  type RendererService,
  type ScreenRect,
} from '../src';

test('binds Provider config without exposing CanvasRenderer update authority', () => {
  type Config = { readonly target: string };
  const verifyFactory = (factory: RendererFactory<Config>) => {
    const plugin: Plugin<Config> = createRendererPlugin(factory);
    return plugin;
  };
  const verifyService = (service: RendererService, renderer: CanvasRenderer, targetNodeId: NodeId) => {
    const projection: InteractionProjection = { type: 'node-drag', nodes: [] };
    const binding = service.bindInteractionProjection();
    binding.update(projection);
    binding.update(null);
    binding.dispose();
    const snapshot: RendererProjectionSnapshot = service.getProjectionSnapshot();
    const stopProjection: () => void = service.subscribeProjection(() => undefined);
    const target: OverlayAnchorTarget = { type: 'node', nodeId: targetNodeId };
    const geometry: OverlayGeometry | null = service.resolveOverlayGeometry(target);
    const rect: ScreenRect | undefined = geometry?.screenRect;
    void snapshot.visibleWorldRect;
    void stopProjection;
    void rect;
    service.focus();
    service.setCursor('grab');
    // @ts-expect-error Cursor values are restricted to RendererCursor.
    service.setCursor('wait');
    // @ts-expect-error State projection belongs only to the CanvasRenderer Provider seam.
    service.updateDocument(renderer);
    // @ts-expect-error Renderer disposal belongs to Plugin Activation ownership.
    service.dispose();
  };
  void verifyFactory;
  void verifyService;
});
