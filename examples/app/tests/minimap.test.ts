import { expect, test } from 'bun:test';
import {
  commandPlugin,
  createPluginHost,
  definePlugin,
  historyPlugin,
  historyService,
  kernelPlugin,
  kernelService,
  nodeId,
  sessionPlugin,
  sessionService,
  type CanvasNode,
  type HistoryService,
  type KernelService,
  type SessionService,
} from '@nodebraid/core';

import {
  centerViewportOnWorldPoint,
  computeMinimapLayout,
  computeVisibleWorldRect,
  defaultMinimapSize,
} from '../src/example-runtime/minimap';

test('computeVisibleWorldRect projects the Target bounds into world coordinates and normalizes negative zero', () => {
  const origin = computeVisibleWorldRect({ x: 0, y: 0, zoom: 1 }, { width: 960, height: 640 });
  expect(origin).toEqual({ x: 0, y: 0, width: 960, height: 640 });
  expect(Object.is(origin.x, 0)).toBe(true);
  expect(Object.is(origin.y, 0)).toBe(true);

  expect(computeVisibleWorldRect({ x: -240, y: 120, zoom: 2 }, { width: 800, height: 600 })).toEqual({
    x: 120,
    y: -60,
    width: 400,
    height: 300,
  });

  // Falls back to the default 960x640 target size when unmeasured (0x0).
  expect(computeVisibleWorldRect({ x: 100, y: 50, zoom: 0.5 }, { width: 0, height: 0 })).toEqual({
    x: -200,
    y: -100,
    width: 1920,
    height: 1280,
  });
});

test('computeMinimapLayout preserves uniform aspect scaling, selection flags, and exact inverse mapping', () => {
  const nodes: readonly CanvasNode[] = [
    {
      id: nodeId('alpha'),
      type: 'step',
      position: { x: 100, y: 50 },
      size: { width: 100, height: 50 },
      data: null,
    },
  ];
  const layout = computeMinimapLayout(
    nodes,
    { x: 0, y: 0, zoom: 1 },
    { width: 404, height: 204 },
    { width: 200, height: 150 },
    [nodeId('alpha')],
  );

  expect(layout.isEmpty).toBe(false);
  expect(layout.worldBounds).toEqual({ x: -48, y: -48, width: 500, height: 300 });
  expect(layout.viewportRect.x).toBeCloseTo(19.2, 6);
  expect(layout.viewportRect.y).toBeCloseTo(34.2, 6);
  expect(layout.viewportRect.width).toBeCloseTo(161.6, 6);
  expect(layout.viewportRect.height).toBeCloseTo(81.6, 6);

  expect(layout.nodes).toHaveLength(1);
  const alpha = layout.nodes[0]!;
  expect(alpha.id).toBe(nodeId('alpha'));
  expect(alpha.selected).toBe(true);
  expect(alpha.x).toBeCloseTo(59.2, 6);
  expect(alpha.y).toBeCloseTo(54.2, 6);
  expect(alpha.width).toBeCloseTo(40, 6);
  expect(alpha.height).toBeCloseTo(20, 6);

  const worldCenter = layout.worldPointFromMinimapPoint({
    x: alpha.x + alpha.width / 2,
    y: alpha.y + alpha.height / 2,
  });
  expect(worldCenter.x).toBeCloseTo(150, 6);
  expect(worldCenter.y).toBeCloseTo(75, 6);
});

test('computeMinimapLayout fits both distant nodes and a zoomed/panned viewport inside minimap bounds', () => {
  const farId = nodeId('far');
  const pointId = nodeId('point');
  const nodes: readonly CanvasNode[] = [
    {
      id: farId,
      type: 'step',
      position: { x: 2200, y: 1400 },
      size: { width: 160, height: 88 },
      data: null,
    },
    {
      id: pointId,
      type: 'note',
      position: { x: -200, y: 100 },
      data: null,
    },
  ];
  const viewport = { x: -100, y: 50, zoom: 2 };
  const targetSize = { width: 400, height: 300 };
  const minimapSize = { width: 192, height: 128 };
  const layout = computeMinimapLayout(nodes, viewport, targetSize, minimapSize);

  expect(layout.isEmpty).toBe(false);
  expect(layout.worldBounds.x).toBeLessThan(-200);
  expect(layout.worldBounds.x + layout.worldBounds.width).toBeGreaterThan(2360);
  expect(layout.worldBounds.y).toBeLessThan(-25);
  expect(layout.worldBounds.y + layout.worldBounds.height).toBeGreaterThan(1488);

  const rects = [layout.viewportRect, ...layout.nodes];
  for (const rect of rects) {
    expect(Number.isFinite(rect.x)).toBe(true);
    expect(Number.isFinite(rect.y)).toBe(true);
    expect(Number.isFinite(rect.width)).toBe(true);
    expect(Number.isFinite(rect.height)).toBe(true);
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.x + rect.width).toBeLessThanOrEqual(minimapSize.width + 1e-6);
    expect(rect.y + rect.height).toBeLessThanOrEqual(minimapSize.height + 1e-6);
  }

  expect(layout.viewportRect.width / layout.viewportRect.height).toBeCloseTo(400 / 300, 6);
  const far = layout.nodes.find((node) => node.id === farId)!;
  expect(far.width / far.height).toBeCloseTo(160 / 88, 6);
  expect(far.selected).toBe(false);

  const farCenter = layout.worldPointFromMinimapPoint({ x: far.x + far.width / 2, y: far.y + far.height / 2 });
  expect(farCenter.x).toBeCloseTo(2280, 6);
  expect(farCenter.y).toBeCloseTo(1444, 6);
});

test('computeMinimapLayout handles an empty graph cleanly without NaN or Infinity', () => {
  const viewport = { x: -120, y: 80, zoom: 1.5 };
  const targetSize = { width: 960, height: 640 };
  const layout = computeMinimapLayout([], viewport, targetSize, defaultMinimapSize);

  expect(layout.isEmpty).toBe(true);
  expect(layout.nodes).toEqual([]);
  expect(Number.isFinite(layout.viewportRect.x)).toBe(true);
  expect(Number.isFinite(layout.viewportRect.y)).toBe(true);
  expect(layout.viewportRect.width).toBeGreaterThan(0);
  expect(layout.viewportRect.height).toBeGreaterThan(0);
  expect(layout.viewportRect.x).toBeGreaterThan(0);
  expect(layout.viewportRect.y).toBeGreaterThan(0);
  expect(layout.viewportRect.x + layout.viewportRect.width).toBeLessThan(defaultMinimapSize.width);
  expect(layout.viewportRect.y + layout.viewportRect.height).toBeLessThan(defaultMinimapSize.height);

  const centerWorld = layout.worldPointFromMinimapPoint({
    x: layout.viewportRect.x + layout.viewportRect.width / 2,
    y: layout.viewportRect.y + layout.viewportRect.height / 2,
  });
  // Visible world rect: x = 120 / 1.5 = 80, width = 960 / 1.5 = 640 -> center x = 400
  // Visible world rect: y = -80 / 1.5 = -53.333..., height = 640 / 1.5 = 426.666... -> center y = 160
  expect(centerWorld.x).toBeCloseTo(400, 6);
  expect(centerWorld.y).toBeCloseTo(160, 6);
});

test('computeMinimapLayout handles overflowing node spans without throwing RangeError', () => {
  const nodes: readonly CanvasNode[] = [
    { id: nodeId('neg'), type: 'step', position: { x: -1e308, y: 0 }, size: { width: 160, height: 88 }, data: null },
    { id: nodeId('pos'), type: 'step', position: { x: 1e308, y: 0 }, size: { width: 160, height: 88 }, data: null },
    { id: nodeId('origin'), type: 'step', position: { x: 80, y: 100 }, size: { width: 160, height: 88 }, data: null },
  ];
  const layout = computeMinimapLayout(nodes, { x: 0, y: 0, zoom: 1 }, { width: 960, height: 640 }, defaultMinimapSize, [
    nodeId('origin'),
  ]);
  expect(layout.isEmpty).toBe(false);
  expect(Number.isFinite(layout.worldBounds.width)).toBe(true);
  expect(Number.isFinite(layout.worldBounds.height)).toBe(true);
  expect(Number.isFinite(layout.viewportRect.x)).toBe(true);
  expect(Number.isFinite(layout.viewportRect.width)).toBe(true);
  expect(layout.nodes.every((rect) => Number.isFinite(rect.x) && Number.isFinite(rect.y))).toBe(true);
  expect(layout.nodes.some((rect) => rect.id === nodeId('origin') && rect.selected)).toBe(true);
});

test('centerViewportOnWorldPoint centers the target on the requested world point while keeping zoom identical', () => {
  const next = centerViewportOnWorldPoint(
    { x: 2280, y: 1444 },
    { x: -50, y: 40, zoom: 1.5 },
    { width: 800, height: 600 },
  );
  expect(next).toEqual({ x: -3020, y: -1866, zoom: 1.5 });

  const centeredOrigin = centerViewportOnWorldPoint(
    { x: 400, y: 300 },
    { x: 10, y: 20, zoom: 1 },
    { width: 800, height: 600 },
  );
  expect(centeredOrigin).toEqual({ x: 0, y: 0, zoom: 1 });
  expect(Object.is(centeredOrigin.x, 0)).toBe(true);
  expect(Object.is(centeredOrigin.y, 0)).toBe(true);
});

test('jumping through minimap projection updates only Session Viewport and preserves zoom, Selection, Document, and History', async () => {
  const host = createPluginHost();
  try {
    const kernelInstall = host.install(kernelPlugin);
    const commandInstall = host.install(commandPlugin);
    const sessionInstall = host.install(sessionPlugin);
    let services: { kernel: KernelService; session: SessionService; history?: HistoryService } | undefined;
    const captureKernelSession = host.install(
      definePlugin({
        requires: { kernel: kernelService, session: sessionService },
        setup(context) {
          services = { kernel: context.services.kernel, session: context.services.session };
        },
      }),
    );
    await Promise.all([
      kernelInstall.whenActive(),
      commandInstall.whenActive(),
      sessionInstall.whenActive(),
      captureKernelSession.whenActive(),
    ]);
    if (!services) throw new Error('Expected Kernel and Session services.');

    const nearId = nodeId('near-node');
    const farId = nodeId('far-node');
    services.kernel.transact((transaction) => {
      transaction.nodes.add({
        id: nearId,
        type: 'step',
        position: { x: 80, y: 100 },
        size: { width: 160, height: 88 },
        data: null,
      });
      transaction.nodes.add({
        id: farId,
        type: 'step',
        position: { x: 2200, y: 1400 },
        size: { width: 160, height: 88 },
        data: null,
      });
    });

    // Activate History after initial seeding so baseline starts clean (canUndo: false, canRedo: false).
    const historyInstall = host.install(historyPlugin);
    const captureHistory = host.install(
      definePlugin({
        requires: { history: historyService },
        setup(context) {
          if (services) services.history = context.services.history;
        },
      }),
    );
    await Promise.all([historyInstall.whenActive(), captureHistory.whenActive()]);
    if (!services.history) throw new Error('Expected History service.');

    services.session.setSelection({ nodeIds: [nearId], edgeIds: [] });
    services.session.setViewport({ x: 24, y: -16, zoom: 1.25 });

    const beforeView = services.kernel.read();
    const beforeHistory = services.history.getSnapshot();
    const beforeSelection = services.session.getSnapshot().selection;
    expect(beforeHistory).toEqual({
      canUndo: false,
      canRedo: false,
      undoCount: 0,
      redoCount: 0,
      isDirty: false,
    });

    const targetSize = { width: 880, height: 640 };
    const beforeLayout = computeMinimapLayout(
      beforeView.snapshot.nodes,
      services.session.getSnapshot().viewport,
      targetSize,
      defaultMinimapSize,
      beforeSelection.nodeIds,
    );
    const nearProjection = beforeLayout.nodes.find((node) => node.id === nearId)!;
    const farProjection = beforeLayout.nodes.find((node) => node.id === farId)!;
    expect(nearProjection.selected).toBe(true);
    expect(farProjection.selected).toBe(false);

    // Click the center of the distant node on the minimap.
    const clickedWorld = beforeLayout.worldPointFromMinimapPoint({
      x: farProjection.x + farProjection.width / 2,
      y: farProjection.y + farProjection.height / 2,
    });
    const nextViewport = centerViewportOnWorldPoint(clickedWorld, services.session.getSnapshot().viewport, targetSize);
    services.session.setViewport(nextViewport);

    const afterSession = services.session.getSnapshot();
    expect(afterSession.viewport.zoom).toBe(1.25);
    expect(afterSession.selection).toEqual(beforeSelection);
    expect(services.kernel.read()).toBe(beforeView);
    expect(services.history.getSnapshot()).toEqual({
      canUndo: false,
      canRedo: false,
      undoCount: 0,
      redoCount: 0,
      isDirty: false,
    });

    const visibleAfter = computeVisibleWorldRect(afterSession.viewport, targetSize);
    expect(visibleAfter.x + visibleAfter.width / 2).toBeCloseTo(2280, 6);
    expect(visibleAfter.y + visibleAfter.height / 2).toBeCloseTo(1444, 6);

    const afterLayout = computeMinimapLayout(
      services.kernel.read().snapshot.nodes,
      afterSession.viewport,
      targetSize,
      defaultMinimapSize,
      afterSession.selection.nodeIds,
    );
    const afterFar = afterLayout.nodes.find((node) => node.id === farId)!;
    expect(afterLayout.viewportRect.x + afterLayout.viewportRect.width / 2).toBeCloseTo(
      afterFar.x + afterFar.width / 2,
      5,
    );
    expect(afterLayout.viewportRect.y + afterLayout.viewportRect.height / 2).toBeCloseTo(
      afterFar.y + afterFar.height / 2,
      5,
    );
  } finally {
    await host.dispose();
  }
});
