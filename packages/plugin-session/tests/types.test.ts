import { test } from 'bun:test';

import { nodeId } from '@nodebraid/kernel';
import { createPluginHost } from '@nodebraid/runtime-cordis';

import { sessionPlugin, type SessionConfig, type SessionService, type ViewportTransitionOptions } from '../src';

test('keeps the public Session Service contract narrow and immutable', () => {
  const verifyServiceTypes = (service: SessionService) => {
    const snapshot = service.getSnapshot();
    service.setSelection({ nodeIds: [nodeId('task')], edgeIds: [] });
    service.addToSelection({ nodeIds: [nodeId('task')], edgeIds: [] });
    service.removeFromSelection({ nodeIds: [nodeId('task')], edgeIds: [] });
    service.toggleSelection({ nodeIds: [nodeId('task')], edgeIds: [] });
    service.clearSelection();
    service.setViewport({ x: 0, y: 0, zoom: 1 });
    const transitionOptions: ViewportTransitionOptions = {
      durationMs: 200,
      easing: (t) => t,
      now: () => 0,
      scheduleFrame: (cb) => {
        cb();
        return () => {};
      },
    };
    const transitioned: Promise<boolean> = service.transitionViewport({ x: 10, y: 20, zoom: 1.5 }, transitionOptions);
    void transitioned;
    // @ts-expect-error Session Snapshots stay immutable.
    snapshot.viewport.zoom = 2;
    // @ts-expect-error Selection collections stay immutable.
    snapshot.selection.nodeIds.push(nodeId('other'));
    // @ts-expect-error Session has no generic patch or batch update seam.
    service.update({ viewport: { x: 0, y: 0, zoom: 1 } });
    // @ts-expect-error Lifecycle disposal belongs to the Plugin Activation.
    service.dispose();
  };
  const verifyPluginTypes = () => {
    const host = createPluginHost();
    const config: SessionConfig = {
      initialViewport: { x: 0, y: 0, zoom: 1 },
      zoomLimits: { minZoom: 0.25, maxZoom: 4 },
      translateExtent: { minX: -1000, minY: -1000, maxX: 1000, maxY: 1000 },
    };
    host.install(sessionPlugin);
    host.install(sessionPlugin, undefined);
    host.install(sessionPlugin, {});
    host.install(sessionPlugin, config);
    // @ts-expect-error Unknown SessionConfig fields are rejected.
    host.install(sessionPlugin, { unexpected: true });
    // @ts-expect-error zoomLimits.minZoom must be a number.
    host.install(sessionPlugin, { zoomLimits: { minZoom: '0.5' } });
  };
  void verifyServiceTypes;
  void verifyPluginTypes;
});
