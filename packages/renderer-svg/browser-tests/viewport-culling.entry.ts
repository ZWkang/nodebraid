import {
  createCanvasKernel,
  edgeId,
  nodeId,
  type CanvasCommit,
  type CanvasEdge,
  type CanvasKernel,
  type CanvasNode,
  type EdgeId,
  type NodeId,
} from '@nodebraid/kernel';
import { commandPlugin } from '@nodebraid/plugin-command';
import { historyPlugin } from '@nodebraid/plugin-history';
import { interactionPlugin } from '@nodebraid/plugin-interaction';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPortContributionPlugin, portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin, rendererService, type RendererService } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';
import type { SessionSnapshot, Viewport } from '@nodebraid/session-api';

import { createSvgRenderer, SvgRendererError, type SvgNodeContentContext, type SvgRendererConfig } from '../src';

const SVG_NS = 'http://www.w3.org/2000/svg';

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function createTarget(width = 400, height = 300): SVGSVGElement {
  const target = document.createElementNS(SVG_NS, 'svg');
  target.setAttribute('width', String(width));
  target.setAttribute('height', String(height));
  target.style.display = 'block';
  document.body.append(target);
  return target;
}

function sessionOf(
  viewport: Viewport,
  nodeIds: readonly NodeId[] = [],
  edgeIds: readonly EdgeId[] = [],
): SessionSnapshot {
  return {
    selection: {
      nodeIds: [...nodeIds].sort(),
      edgeIds: [...edgeIds].sort(),
    },
    viewport,
  };
}

function mountedNodeIds(target: SVGSVGElement): string[] {
  return Array.from(target.querySelectorAll('.nodebraid-renderer-svg__nodes > [data-nodebraid-node-id]')).map(
    (element) => element.getAttribute('data-nodebraid-node-id') ?? '',
  );
}

function mountedEdgeIds(target: SVGSVGElement): string[] {
  return Array.from(target.querySelectorAll('.nodebraid-renderer-svg__edges > [data-nodebraid-edge-id]')).map(
    (element) => element.getAttribute('data-nodebraid-edge-id') ?? '',
  );
}

function mountedConnectionTargetNodeIds(target: SVGSVGElement): string[] {
  const result: string[] = [];
  const interactionLayer = target.querySelector('.nodebraid-renderer-svg__interaction');
  if (!interactionLayer) return result;
  for (const child of Array.from(interactionLayer.children)) {
    const id =
      child.getAttribute('data-nodebraid-port-node-id') ??
      child.getAttribute('data-nodebraid-connection-anchor-node-id');
    if (id !== null) result.push(id);
  }
  return result;
}

function mountedEndpointHandles(target: SVGSVGElement): string[] {
  return Array.from(target.querySelectorAll('.nodebraid-renderer-svg__edge-endpoint')).map(
    (element) =>
      `${element.getAttribute('data-nodebraid-edge-endpoint-edge-id')}:${element.getAttribute('data-nodebraid-edge-endpoint')}`,
  );
}

function assertSortedUnique(ids: readonly string[], label: string): void {
  for (let index = 1; index < ids.length; index += 1) {
    check(ids[index - 1]! < ids[index]!, `${label} must be strictly ascending: [${ids.join(', ')}]`);
  }
}

function assertNonDecreasing(ids: readonly string[], label: string): void {
  for (let index = 1; index < ids.length; index += 1) {
    check(ids[index - 1]! <= ids[index]!, `${label} must be canonically non-decreasing: [${ids.join(', ')}]`);
  }
}

function assertSameList(actual: readonly string[], expected: readonly string[], label: string): void {
  check(
    actual.length === expected.length && actual.every((item, index) => item === expected[index]),
    `${label}: expected [${expected.join(', ')}], got [${actual.join(', ')}]`,
  );
}

function waitForAnimationFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

function simpleContent(context: SvgNodeContentContext): SVGElement {
  const text = context.document.createElementNS(SVG_NS, 'text');
  text.setAttribute('data-node-label', String(context.data));
  text.setAttribute('data-node-type', context.type);
  text.textContent = `${context.type}:${String(context.data)}`;
  return text;
}

function replaceNode(kernel: CanvasKernel, id: NodeId, patch: Partial<CanvasNode>): CanvasCommit {
  const commit = kernel.transact((tx) => {
    const existing = tx.query.getNode(id);
    check(existing, `Expected node ${id}.`);
    tx.nodes.replace(id, { ...existing, ...patch });
  });
  check(commit, `Expected commit replacing ${id}.`);
  return commit;
}

async function configValidationAndDefaultParity(): Promise<void> {
  const target = createTarget();
  try {
    const invalidCases: readonly Readonly<{ readonly value: unknown; readonly field: string }>[] = [
      { value: null, field: 'viewportCulling' },
      { value: true, field: 'viewportCulling' },
      { value: [], field: 'viewportCulling' },
      { value: {}, field: 'viewportCulling.enabled' },
      { value: { enabled: 'yes' }, field: 'viewportCulling.enabled' },
      { value: { enabled: true, overscan: -1 }, field: 'viewportCulling.overscan' },
      { value: { enabled: false, overscan: -1 }, field: 'viewportCulling.overscan' },
      { value: { enabled: true, overscan: Number.NaN }, field: 'viewportCulling.overscan' },
      { value: { enabled: true, overscan: Number.POSITIVE_INFINITY }, field: 'viewportCulling.overscan' },
      { value: { enabled: true, extra: 1 }, field: 'viewportCulling.extra' },
    ];
    for (const testCase of invalidCases) {
      let caught: unknown;
      try {
        createSvgRenderer({ target, viewportCulling: testCase.value as never });
      } catch (error) {
        caught = error;
      }
      check(
        caught instanceof SvgRendererError &&
          caught.code === 'INVALID_CONFIG' &&
          caught.details.field === testCase.field,
        `Expected INVALID_CONFIG on ${testCase.field}, got ${String(caught)}`,
      );
      check(target.children.length === 0, 'Invalid config must leave Target DOM untouched.');
    }

    // Single-read getter capture and original error propagation.
    const boom = new Error('viewportCulling getter failed');
    let caughtBoom: unknown;
    try {
      const throwingConfig = { target } as Record<string, unknown>;
      Object.defineProperty(throwingConfig, 'viewportCulling', {
        enumerable: true,
        get() {
          throw boom;
        },
      });
      createSvgRenderer(throwingConfig as unknown as SvgRendererConfig);
    } catch (error) {
      caughtBoom = error;
    }
    check(caughtBoom === boom, 'Throwing viewportCulling getter must preserve original error identity.');

    const reads = { root: 0, enabled: 0, overscan: 0 };
    let receiverOk = false;
    const cullingProto = Object.defineProperties(
      {},
      {
        enabled: {
          enumerable: true,
          get() {
            reads.enabled += 1;
            receiverOk = this === cullingConfig;
            return reads.enabled === 1 ? true : false;
          },
        },
        overscan: {
          enumerable: true,
          get() {
            reads.overscan += 1;
            return reads.overscan === 1 ? 40 : -10;
          },
        },
      },
    );
    const cullingConfig = Object.create(cullingProto);
    const wrappedConfig = Object.defineProperties(
      { target },
      {
        viewportCulling: {
          enumerable: true,
          get() {
            reads.root += 1;
            return reads.root === 1 ? cullingConfig : null;
          },
        },
      },
    );
    const validatedRenderer = createSvgRenderer(wrappedConfig as unknown as SvgRendererConfig);
    check(
      reads.root === 1 && reads.enabled === 1 && reads.overscan === 1 && receiverOk,
      `Expected single boundary reads, got ${JSON.stringify(reads)} receiverOk=${receiverOk}`,
    );
    await validatedRenderer.dispose();

    // Default omitted and explicit enabled: false retain 100% full-graph mounting and eager createNodeContent.
    const kernel = createCanvasKernel();
    const nearId = nodeId('n-near');
    const farId = nodeId('n-far');
    const farEdgeId = edgeId('e-far');
    kernel.transact((tx) => {
      tx.nodes.add({
        id: nearId,
        type: 'task',
        position: { x: 20, y: 20 },
        size: { width: 80, height: 40 },
        data: 'a',
      });
      tx.nodes.add({
        id: farId,
        type: 'task',
        position: { x: 5000, y: 5000 },
        size: { width: 80, height: 40 },
        data: 'b',
      });
      tx.edges.add({ id: farEdgeId, type: 'flow', source: { nodeId: nearId }, target: { nodeId: farId }, data: null });
    });

    for (const cullingOption of [undefined, { enabled: false, overscan: 0 }] as const) {
      const built: string[] = [];
      const renderer = createSvgRenderer({
        target,
        ...(cullingOption === undefined ? {} : { viewportCulling: cullingOption }),
        createNodeContent(context) {
          built.push(context.nodeId);
          return simpleContent(context);
        },
      });
      try {
        renderer.updateDocument({ type: 'reset', view: kernel.read() });
        assertSameList(built, [farId, nearId], 'Default/disabled mode must eagerly build all custom content on reset');
        assertSameList(mountedNodeIds(target), [farId, nearId], 'Default/disabled mode must mount all nodes');
        assertSameList(mountedEdgeIds(target), [farEdgeId], 'Default/disabled mode must mount all edges');
        renderer.updateSession(sessionOf({ x: 0, y: 0, zoom: 1 }, [farId], [farEdgeId]));
        assertSameList(
          mountedEndpointHandles(target),
          [`${farEdgeId}:source`, `${farEdgeId}:target`],
          'Default/disabled mode must mount all selected edge endpoint handles',
        );
      } finally {
        await renderer.dispose();
      }
    }
  } finally {
    target.remove();
  }
}

async function panZoomResizeConvergenceAndIdentity(): Promise<void> {
  const target = createTarget(400, 300);
  const kernel = createCanvasKernel();
  const cols = 30;
  const rows = 20;
  const cellW = 200;
  const cellH = 140;
  const nodeW = 80;
  const nodeH = 40;
  const allNodes: CanvasNode[] = [];
  kernel.transact((tx) => {
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const index = row * cols + col;
        const id = nodeId(`g-${String(index).padStart(4, '0')}`);
        const node: CanvasNode = {
          id,
          type: 'task',
          position: { x: col * cellW, y: row * cellH },
          size: { width: nodeW, height: nodeH },
          data: index,
        };
        allNodes.push(node);
        tx.nodes.add(node);
      }
    }
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols - 1; col += 1) {
        const index = row * cols + col;
        tx.edges.add({
          id: edgeId(`e-${String(index).padStart(4, '0')}`),
          type: 'flow',
          source: { nodeId: nodeId(`g-${String(index).padStart(4, '0')}`) },
          target: { nodeId: nodeId(`g-${String(index + 1).padStart(4, '0')}`) },
          data: null,
        });
      }
    }
  });

  const expectedNodesFor = (viewport: Viewport, width: number, height: number, overscan: number): string[] => {
    const minX = (-viewport.x - overscan) / viewport.zoom;
    const minY = (-viewport.y - overscan) / viewport.zoom;
    const maxX = (width - viewport.x + overscan) / viewport.zoom;
    const maxY = (height - viewport.y + overscan) / viewport.zoom;
    return allNodes
      .filter(
        (node) =>
          node.position.x + node.size!.width >= minX &&
          node.position.x <= maxX &&
          node.position.y + node.size!.height >= minY &&
          node.position.y <= maxY,
      )
      .map((node) => node.id)
      .sort();
  };

  const renderer = createSvgRenderer({
    target,
    viewportCulling: { enabled: true }, // default overscan = 120
  });

  try {
    // Before first updateSession, reset validates and indexes without eagerly mounting DOM.
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    check(mountedNodeIds(target).length === 0, 'Culled reset before session must mount 0 nodes.');
    check(mountedEdgeIds(target).length === 0, 'Culled reset before session must mount 0 edges.');
    check(mountedConnectionTargetNodeIds(target).length === 0, 'Culled reset before session must mount 0 targets.');

    // Initial viewport: (0, 0, zoom=1), 400x300 + 120 overscan => [-120..520] x [-120..420].
    const vp0: Viewport = { x: 0, y: 0, zoom: 1 };
    renderer.updateSession(sessionOf(vp0));
    const expected0 = expectedNodesFor(vp0, 400, 300, 120);
    const mounted0 = mountedNodeIds(target);
    assertSameList(mounted0, expected0, 'Initial culled nodes');
    assertSortedUnique(mounted0, 'Initial nodes canonical order');
    assertSortedUnique(mountedEdgeIds(target), 'Initial edges canonical order');
    assertNonDecreasing(mountedConnectionTargetNodeIds(target), 'Initial targets canonical order');
    check(mounted0.length < 25 && mounted0.length > 0, `Expected small mounted subset, got ${mounted0.length}.`);
    // Projection snapshot visibleWorldRect must remain un-overscanned (ADR-0098).
    check(
      renderer.getProjectionSnapshot().visibleWorldRect.x === 0 &&
        renderer.getProjectionSnapshot().visibleWorldRect.width === 400 &&
        renderer.getProjectionSnapshot().visibleWorldRect.height === 300,
      'getProjectionSnapshot().visibleWorldRect must not include culling overscan.',
    );

    // Small pan preserves exact DOM identity for nodes staying inside culling bounds.
    const survivingId = nodeId('g-0001');
    const survivingBefore = target.querySelector(`[data-nodebraid-node-id="${survivingId}"]`);
    check(survivingBefore !== null, 'Expected g-0001 to be mounted before small pan.');
    const vp1: Viewport = { x: -180, y: -100, zoom: 1 };
    renderer.updateSession(sessionOf(vp1));
    assertSameList(mountedNodeIds(target), expectedNodesFor(vp1, 400, 300, 120), 'Small pan culled nodes');
    check(
      target.querySelector(`[data-nodebraid-node-id="${survivingId}"]`) === survivingBefore,
      'Surviving visible node must keep exact DOM element identity across pan.',
    );

    // Zoom in (zoom = 2 -> world overscan = 120 / 2 = 60) shrinks mounted node count.
    const vpZoomIn: Viewport = { x: 0, y: 0, zoom: 2 };
    renderer.updateSession(sessionOf(vpZoomIn));
    const expectedZoomIn = expectedNodesFor(vpZoomIn, 400, 300, 120);
    assertSameList(mountedNodeIds(target), expectedZoomIn, 'Zoomed-in culled nodes (overscan / zoom)');
    check(expectedZoomIn.length < expected0.length, 'Zooming in must reduce mounted node count.');

    // Pan deep into the middle of the 600-node grid.
    const vpMid: Viewport = { x: -2400, y: -1200, zoom: 1 };
    renderer.updateSession(sessionOf(vpMid));
    assertSameList(mountedNodeIds(target), expectedNodesFor(vpMid, 400, 300, 120), 'Mid-grid pan culled nodes');
    assertSortedUnique(mountedNodeIds(target), 'Mid-grid nodes canonical order');
    assertSortedUnique(mountedEdgeIds(target), 'Mid-grid edges canonical order');
    assertNonDecreasing(mountedConnectionTargetNodeIds(target), 'Mid-grid targets canonical order');

    // Overlay geometry for BOTH onscreen and far-offscreen nodes remains accurate.
    const offscreenOverlay = renderer.resolveOverlayGeometry({ type: 'node', nodeId: nodeId('g-0000') });
    check(
      offscreenOverlay !== null && offscreenOverlay.visible === false,
      'Offscreen node overlay must still resolve.',
    );
    const onscreenMidId = mountedNodeIds(target)[0] as NodeId;
    const onscreenOverlay = renderer.resolveOverlayGeometry({ type: 'node', nodeId: onscreenMidId });
    check(onscreenOverlay !== null, 'Onscreen node overlay must resolve.');

    // ResizeObserver: grow target from 400x300 to 900x600 -> newly visible nodes mount automatically.
    const keptMidEl = target.querySelector(`[data-nodebraid-node-id="${onscreenMidId}"]`);
    target.setAttribute('width', '900');
    target.setAttribute('height', '600');
    await waitForAnimationFrame();
    const expectedExpanded = expectedNodesFor(vpMid, 900, 600, 120);
    assertSameList(mountedNodeIds(target), expectedExpanded, 'ResizeObserver expanded target culled nodes');
    check(
      target.querySelector(`[data-nodebraid-node-id="${onscreenMidId}"]`) === keptMidEl,
      'ResizeObserver must retain DOM identity of surviving nodes.',
    );

    // Synchronous resize shrink + hitTest (refreshProjectionMapping before ResizeObserver) immediately unmounts exiting nodes.
    target.setAttribute('width', '200');
    target.setAttribute('height', '150');
    renderer.hitTest({ x: 50, y: 50 });
    assertSameList(
      mountedNodeIds(target),
      expectedNodesFor(vpMid, 200, 150, 120),
      'Synchronous shrink via hitTest must update culling immediately',
    );
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

async function crossViewportEdgesAndEndpointHandles(): Promise<void> {
  const target = createTarget(400, 300);
  const kernel = createCanvasKernel();
  const leftId = nodeId('n-left');
  const rightId = nodeId('n-right');
  const topLeftId = nodeId('n-top-left');
  const topRightId = nodeId('n-top-right');
  const straightCrossId = edgeId('e-cross-straight');
  const waypointDipId = edgeId('e-waypoint-dip');

  kernel.transact((tx) => {
    tx.nodes.add({
      id: leftId,
      type: 'step',
      position: { x: -2000, y: 120 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.nodes.add({
      id: rightId,
      type: 'step',
      position: { x: 2400, y: 120 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.nodes.add({
      id: topLeftId,
      type: 'step',
      position: { x: -1200, y: -1200 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.nodes.add({
      id: topRightId,
      type: 'step',
      position: { x: 1600, y: -1200 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.edges.add({
      id: straightCrossId,
      type: 'flow',
      source: { nodeId: leftId },
      target: { nodeId: rightId },
      data: null,
    });
    tx.edges.add({
      id: waypointDipId,
      type: 'flow',
      source: { nodeId: topLeftId },
      target: { nodeId: topRightId },
      waypoints: [{ x: 200, y: 150 }],
      data: null,
    });
  });

  // Test both default (no edges config) and routed (bezier/orthogonal) configurations.
  for (const mode of ['default', 'routed'] as const) {
    const renderer = createSvgRenderer({
      target,
      viewportCulling: { enabled: true, overscan: 60 },
      ...(mode === 'routed'
        ? {
            edges: {
              previewPath: 'bezier',
              resolve: (edge: Readonly<CanvasEdge>) => ({
                path: edge.id === straightCrossId ? 'bezier' : 'orthogonal',
                label: edge.id,
              }),
            },
          }
        : {}),
    });
    try {
      renderer.updateDocument({ type: 'reset', view: kernel.read() });
      renderer.updateSession(sessionOf({ x: 0, y: 0, zoom: 1 }, [], [straightCrossId, waypointDipId]));

      // Both endpoint pairs are far offscreen, yet both crossing edges MUST be mounted!
      assertSameList(mountedNodeIds(target), [], `${mode}: offscreen endpoint nodes must not mount`);
      assertSameList(mountedConnectionTargetNodeIds(target), [], `${mode}: offscreen node anchors must not mount`);
      assertSameList(
        mountedEdgeIds(target),
        [straightCrossId, waypointDipId],
        `${mode}: cross-viewport edges must remain mounted even when both endpoints are offscreen`,
      );
      check(
        target
          .querySelector(`[data-nodebraid-edge-id="${straightCrossId}"]`)
          ?.getAttribute('data-nodebraid-selected') === 'true',
        `${mode}: mounted cross-viewport selected edge must have selected attribute`,
      );
      // Both endpoints of both selected edges are offscreen -> 0 endpoint handles mounted.
      assertSameList(
        mountedEndpointHandles(target),
        [],
        `${mode}: offscreen selected edge endpoint handles must not mount`,
      );

      // Hit testing the selected waypoint at viewport center hits the waypoint handle, while the straight/bezier edge hits away from it.
      const hitCenter = renderer.hitTest({ x: 200, y: 150 });
      check(
        hitCenter?.type === 'edge-waypoint' && hitCenter.edgeId === waypointDipId && hitCenter.index === 0,
        `${mode}: expected edge-waypoint hit at viewport center, got ${JSON.stringify(hitCenter)}`,
      );
      const hitStraight = renderer.hitTest({ x: 100, y: 150 });
      check(
        hitStraight?.type === 'edge' && hitStraight.edgeId === straightCrossId,
        `${mode}: expected cross-viewport edge hit at (100, 150), got ${JSON.stringify(hitStraight)}`,
      );

      // Pan to leftId -> leftId, its anchors, and ONLY the source handle of straightCrossId mount!
      renderer.updateSession(sessionOf({ x: 2050, y: 0, zoom: 1 }, [], [straightCrossId]));
      assertSameList(mountedNodeIds(target), [leftId], `${mode}: panning to source node mounts leftId`);
      assertSameList(
        mountedEndpointHandles(target),
        [`${straightCrossId}:source`],
        `${mode}: panning to source endpoint mounts only source handle`,
      );

      // Pan far away -> both cross-viewport edges unmount.
      renderer.updateSession(sessionOf({ x: 0, y: -5000, zoom: 1 }, [], [straightCrossId, waypointDipId]));
      assertSameList(mountedEdgeIds(target), [], `${mode}: panning far away unmounts cross-viewport edges`);
      assertSameList(mountedEndpointHandles(target), [], `${mode}: panning far away unmounts all handles`);
    } finally {
      await renderer.dispose();
    }
  }
  target.remove();
}

async function lazyCustomNodeContentAndOffscreenPreflight(): Promise<void> {
  const target = createTarget(400, 300);
  const kernel = createCanvasKernel();
  const nearId = nodeId('c-near');
  const farId = nodeId('c-far');
  const badId = nodeId('c-bad');

  kernel.transact((tx) => {
    tx.nodes.add({ id: nearId, type: 'card', position: { x: 40, y: 40 }, size: { width: 80, height: 50 }, data: 'v1' });
    tx.nodes.add({
      id: farId,
      type: 'card',
      position: { x: 2000, y: 2000 },
      size: { width: 80, height: 50 },
      data: 'far-v1',
    });
    tx.nodes.add({
      id: badId,
      type: 'card',
      position: { x: 4000, y: 4000 },
      size: { width: 80, height: 50 },
      data: 'THROW',
    });
  });

  const calls = new Map<string, number>();
  const contentError = new Error('offscreen bad custom content');
  const renderer = createSvgRenderer({
    target,
    viewportCulling: { enabled: true, overscan: 50 },
    createNodeContent(context) {
      calls.set(context.nodeId, (calls.get(context.nodeId) ?? 0) + 1);
      if (context.data === 'THROW') throw contentError;
      return simpleContent(context);
    },
  });

  try {
    // 1. Reset before session: 0 createNodeContent invocations (badId does NOT throw yet).
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    check(calls.size === 0, `Expected 0 createNodeContent calls on reset before session, got ${calls.size}.`);

    // 2. Session at origin: only nearId is built.
    renderer.updateSession(sessionOf({ x: 0, y: 0, zoom: 1 }));
    check(calls.get(nearId) === 1, 'nearId should be constructed once.');
    check((calls.get(farId) ?? 0) === 0, 'farId must not be constructed while offscreen.');
    check((calls.get(badId) ?? 0) === 0, 'badId must not be constructed while offscreen.');

    // 3. Commit updating offscreen farId data & type must NOT invoke createNodeContent.
    const nearElBefore = target.querySelector(`[data-nodebraid-node-id="${nearId}"]`);
    const nearContentBefore = nearElBefore?.firstElementChild;
    const farDataCommit = replaceNode(kernel, farId, { type: 'pill', data: 'far-v2' });
    renderer.updateDocument({ type: 'commit', commit: farDataCommit });
    check((calls.get(farId) ?? 0) === 0, 'Updating offscreen node data must not invoke createNodeContent.');
    check(
      calls.get(nearId) === 1 &&
        target.querySelector(`[data-nodebraid-node-id="${nearId}"]`) === nearElBefore &&
        nearElBefore?.firstElementChild === nearContentBefore,
      'Visible node and its custom content must keep identity on offscreen commit.',
    );

    // 4. Preflight validation: adding an offscreen unsized node MUST fail deterministically during commit.
    const unsizedId = nodeId('c-unsized');
    let unsizedCommitErr: unknown;
    const badCommitKernel = createCanvasKernel();
    badCommitKernel.transact((tx) => {
      tx.nodes.add({
        id: nearId,
        type: 'card',
        position: { x: 40, y: 40 },
        size: { width: 80, height: 50 },
        data: 'v1',
      });
    });
    const probeTarget = createTarget(400, 300);
    const probeRenderer = createSvgRenderer({
      target: probeTarget,
      viewportCulling: { enabled: true, overscan: 50 },
      createNodeContent: simpleContent,
    });
    try {
      // 4.0 Commit before first updateSession validates and updates index without mounting or constructing content.
      const preSessionAddId = nodeId('c-pre-session');
      probeRenderer.updateDocument({ type: 'reset', view: badCommitKernel.read() });
      const preSessionCommit = badCommitKernel.transact((tx) => {
        tx.nodes.add({
          id: preSessionAddId,
          type: 'card',
          position: { x: 180, y: 40 },
          size: { width: 80, height: 50 },
          data: 'pre-session',
        });
      });
      check(preSessionCommit, 'Expected pre-session commit.');
      probeRenderer.updateDocument({ type: 'commit', commit: preSessionCommit });
      check(mountedNodeIds(probeTarget).length === 0, 'Pre-session commit must not mount DOM before updateSession.');

      probeRenderer.updateSession(sessionOf({ x: 0, y: 0, zoom: 1 }));
      assertSameList(
        mountedNodeIds(probeTarget),
        [nearId, preSessionAddId],
        'Initial session after pre-session commit must mount both visible nodes',
      );
      const domBeforeBadCommit = probeTarget.innerHTML;

      // 4a. Offscreen unsized node commit fails with MISSING_NODE_SIZE.
      const unsizedCommit = badCommitKernel.transact((tx) => {
        tx.nodes.add({ id: unsizedId, type: 'card', position: { x: 5000, y: 5000 }, data: null });
      });
      check(unsizedCommit, 'Expected unsized commit.');
      try {
        probeRenderer.updateDocument({ type: 'commit', commit: unsizedCommit });
      } catch (error) {
        unsizedCommitErr = error;
      }
      check(
        unsizedCommitErr instanceof RendererError &&
          unsizedCommitErr.code === 'INVALID_DOCUMENT_UPDATE' &&
          unsizedCommitErr.details.issue === 'MISSING_NODE_SIZE' &&
          unsizedCommitErr.details.nodeId === unsizedId,
        `Expected MISSING_NODE_SIZE for offscreen unsized node, got ${String(unsizedCommitErr)}`,
      );
      check(probeTarget.innerHTML === domBeforeBadCommit, 'Rejected offscreen unsized commit must preserve DOM.');

      // 4b. Offscreen edge with unavailable port fails deterministically on reset & commit.
      const portKernel = createCanvasKernel();
      const offA = nodeId('off-a');
      const offB = nodeId('off-b');
      const badPortEdge = edgeId('e-bad-port');
      portKernel.transact((tx) => {
        tx.nodes.add({
          id: nearId,
          type: 'card',
          position: { x: 40, y: 40 },
          size: { width: 80, height: 50 },
          data: 'ok',
        });
        tx.nodes.add({
          id: offA,
          type: 'card',
          position: { x: 3000, y: 3000 },
          size: { width: 80, height: 50 },
          data: 'a',
        });
        tx.nodes.add({
          id: offB,
          type: 'card',
          position: { x: 3300, y: 3000 },
          size: { width: 80, height: 50 },
          data: 'b',
        });
      });
      probeRenderer.updateDocument({ type: 'reset', view: portKernel.read() });
      probeRenderer.updateSession(sessionOf({ x: 0, y: 0, zoom: 1 }));
      const domBeforeBadPort = probeTarget.innerHTML;
      const badPortCommit = portKernel.transact((tx) => {
        tx.edges.add({
          id: badPortEdge,
          type: 'flow',
          source: { nodeId: offA, portId: 'missing-port' },
          target: { nodeId: offB },
          data: null,
        });
      });
      check(badPortCommit, 'Expected bad port commit.');
      let badPortErr: unknown;
      try {
        probeRenderer.updateDocument({ type: 'commit', commit: badPortCommit });
      } catch (error) {
        badPortErr = error;
      }
      check(
        badPortErr instanceof RendererError &&
          badPortErr.code === 'INVALID_DOCUMENT_UPDATE' &&
          badPortErr.details.issue === 'UNAVAILABLE_PORT_GEOMETRY' &&
          badPortErr.details.edgeId === badPortEdge,
        `Expected UNAVAILABLE_PORT_GEOMETRY for offscreen edge commit, got ${String(badPortErr)}`,
      );
      check(probeTarget.innerHTML === domBeforeBadPort, 'Rejected offscreen port error must preserve DOM.');

      // 4c. Offscreen edge with invalid edges.resolve fails deterministically on reset preflight.
      const badEdgeTarget = createTarget(400, 300);
      const badEdgeRenderer = createSvgRenderer({
        target: badEdgeTarget,
        viewportCulling: { enabled: true },
        edges: {
          previewPath: 'straight',
          resolve: () => ({ path: 'invalid-path' as never }),
        },
      });
      try {
        let badPresErr: unknown;
        try {
          badEdgeRenderer.updateDocument({ type: 'reset', view: portKernel.read() });
        } catch (error) {
          badPresErr = error;
        }
        check(
          badPresErr instanceof SvgRendererError && badPresErr.code === 'INVALID_EDGE_PRESENTATION',
          `Expected INVALID_EDGE_PRESENTATION for offscreen edge reset, got ${String(badPresErr)}`,
        );
      } finally {
        await badEdgeRenderer.dispose();
        badEdgeTarget.remove();
      }
    } finally {
      await probeRenderer.dispose();
      probeTarget.remove();
    }

    // 5. Pan to farId -> lazily constructs farId with its latest type/data ('pill:far-v2') and unmounts nearId.
    renderer.updateSession(sessionOf({ x: -1900, y: -1900, zoom: 1 }));
    check(calls.get(farId) === 1, 'farId must be lazily constructed on entering viewport.');
    assertSameList(mountedNodeIds(target), [farId], 'Only farId should be mounted after panning to it');
    const farEl = target.querySelector(`[data-nodebraid-node-id="${farId}"]`);
    check(farEl?.textContent === 'pill:far-v2', `Expected latest data on lazy mount, got ${farEl?.textContent}`);

    // Small pan keeping farId visible retains DOM & custom content identity.
    const farContentEl = farEl?.firstElementChild;
    renderer.updateSession(sessionOf({ x: -1920, y: -1910, zoom: 1 }));
    check(
      calls.get(farId) === 1 &&
        target.querySelector(`[data-nodebraid-node-id="${farId}"]`) === farEl &&
        farEl?.firstElementChild === farContentEl,
      'Surviving custom node must preserve element and content identity across pans.',
    );

    // 6. Pan to badId (via updateSession and via viewport-pan) throws original contentError with zero DOM mutation!
    const htmlBeforeBadPan = target.innerHTML;
    const snapBeforeBadPan = renderer.getProjectionSnapshot();
    let caughtSessionErr: unknown;
    try {
      renderer.updateSession(sessionOf({ x: -3900, y: -3900, zoom: 1 }));
    } catch (error) {
      caughtSessionErr = error;
    }
    check(
      caughtSessionErr === contentError,
      'Panning badId into view via updateSession must propagate original error.',
    );
    check(
      target.innerHTML === htmlBeforeBadPan,
      'Failed lazy createNodeContent in updateSession must leave DOM unchanged.',
    );
    check(
      renderer.getProjectionSnapshot() === snapBeforeBadPan,
      'Failed lazy createNodeContent must keep ProjectionSnapshot unchanged.',
    );

    let caughtPreviewErr: unknown;
    try {
      renderer.updateInteraction({
        type: 'viewport-pan',
        baseViewport: snapBeforeBadPan.viewport,
        viewport: { x: -3900, y: -3900, zoom: 1 },
      });
    } catch (error) {
      caughtPreviewErr = error;
    }
    check(caughtPreviewErr === contentError, 'Panning badId into view via viewport-pan must propagate original error.');
    check(
      target.innerHTML === htmlBeforeBadPan,
      'Failed lazy createNodeContent in viewport-pan must leave DOM unchanged.',
    );

    // 7. Pan back to nearId -> fresh construction (count = 2), farId unmounts.
    renderer.updateSession(sessionOf({ x: 0, y: 0, zoom: 1 }));
    check(calls.get(nearId) === 2, 'Re-entering nearId must construct fresh custom content.');
    assertSameList(mountedNodeIds(target), [nearId], 'Only nearId mounted after returning to origin');

    // 8. Commit moving farId into viewport lazily constructs it; commit moving nearId out + changing data unmounts WITHOUT constructing!
    const moveInCommit = replaceNode(kernel, farId, { position: { x: 180, y: 60 }, data: 'far-v3' });
    renderer.updateDocument({ type: 'commit', commit: moveInCommit });
    check(calls.get(farId) === 2, 'Commit moving offscreen node into view must construct its content.');
    assertSameList(
      mountedNodeIds(target),
      [farId, nearId],
      'Both farId and nearId should now be mounted in canonical order',
    );

    const moveOutCommit = replaceNode(kernel, nearId, { position: { x: 2500, y: 2500 }, data: 'near-offscreen' });
    renderer.updateDocument({ type: 'commit', commit: moveOutCommit });
    check(calls.get(nearId) === 2, 'Commit moving node out of view must NOT invoke createNodeContent.');
    assertSameList(mountedNodeIds(target), [farId], 'nearId must unmount when moved offscreen by commit');

    // 9. Second reset while session is active reconstructs ONLY visible farId (not offscreen nearId or badId).
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    check(calls.get(farId) === 3, 'Reset with active session must reconstruct visible farId.');
    check(calls.get(nearId) === 2, 'Reset with active session must NOT construct offscreen nearId.');
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

async function liveInteractionsDragPanConnectionReconnectionAndRuntime(): Promise<void> {
  const target = createTarget(400, 300);
  const kernel = createCanvasKernel();
  const aId = nodeId('i-a');
  const bId = nodeId('i-b');
  const farId = nodeId('i-far');
  const edgeAB = edgeId('i-ab');
  const edgeAFar = edgeId('i-afar');

  kernel.transact((tx) => {
    tx.nodes.add({ id: aId, type: 'task', position: { x: 40, y: 60 }, size: { width: 80, height: 40 }, data: 'A' });
    tx.nodes.add({ id: bId, type: 'task', position: { x: 220, y: 60 }, size: { width: 80, height: 40 }, data: 'B' });
    tx.nodes.add({
      id: farId,
      type: 'task',
      position: { x: 1500, y: 60 },
      size: { width: 80, height: 40 },
      data: 'FAR',
    });
    tx.edges.add({
      id: edgeAB,
      type: 'flow',
      source: { nodeId: aId, portId: 'out' },
      target: { nodeId: bId, portId: 'in' },
      data: null,
    });
    tx.edges.add({
      id: edgeAFar,
      type: 'flow',
      source: { nodeId: aId, portId: 'out' },
      target: { nodeId: farId, portId: 'in' },
      data: null,
    });
  });

  const portsFor = (revision: number): PortSnapshot => ({
    documentRevision: revision,
    generation: 1,
    nodes: [
      { nodeId: aId, ports: [{ id: 'out', role: 'source', side: 'right' }] },
      { nodeId: bId, ports: [{ id: 'in', role: 'target', side: 'left' }] },
      { nodeId: farId, ports: [{ id: 'in', role: 'target', side: 'left' }] },
    ],
  });

  const calls = new Map<string, number>();
  const renderer = createSvgRenderer({
    target,
    viewportCulling: { enabled: true, overscan: 60 },
    createNodeContent(context) {
      calls.set(context.nodeId, (calls.get(context.nodeId) ?? 0) + 1);
      return simpleContent(context);
    },
    edges: {
      previewPath: 'orthogonal',
      resolve: () => ({ path: 'orthogonal' }),
    },
  });

  try {
    renderer.updateDocument({ type: 'reset', view: kernel.read(), ports: portsFor(1) });
    renderer.updateSession(sessionOf({ x: 0, y: 0, zoom: 1 }, [aId, farId], [edgeAB, edgeAFar]));
    assertSameList(mountedNodeIds(target), [aId, bId], 'Only aId and bId mounted initially');
    assertSameList(mountedEdgeIds(target), [edgeAB, edgeAFar], 'Both visible and cross-viewport edges mounted');
    // farId is selected while offscreen; only aId's source handle and edgeAB's handles are inside culling bounds.
    assertSameList(
      mountedEndpointHandles(target),
      [`${edgeAB}:source`, `${edgeAB}:target`, `${edgeAFar}:source`],
      'Only onscreen endpoint handles mounted',
    );

    // 1. Live viewport-pan (simulating pan + pinch zoom) brings farId into view and commits without remounting!
    const panVp: Viewport = { x: -1350, y: 0, zoom: 1 };
    renderer.updateInteraction({
      type: 'viewport-pan',
      baseViewport: { x: 0, y: 0, zoom: 1 },
      viewport: panVp,
    });
    assertSameList(mountedNodeIds(target), [farId], 'Live viewport-pan mounts entering farId and unmounts aId/bId');
    check(
      target.querySelector(`[data-nodebraid-node-id="${farId}"]`)?.getAttribute('data-nodebraid-selected') === 'true',
      'Entering selected farId must receive data-nodebraid-selected="true"',
    );
    assertSameList(
      mountedEndpointHandles(target),
      [`${edgeAFar}:target`],
      'Live viewport-pan updates selected edge endpoint handles',
    );
    const farElDuringPan = target.querySelector(`[data-nodebraid-node-id="${farId}"]`);
    const farCallsDuringPan = calls.get(farId) ?? 0;
    // Commit matching session viewport -> zero remounts and zero extra createNodeContent calls!
    renderer.updateSession(sessionOf(panVp, [aId, farId], [edgeAB, edgeAFar]));
    check(
      target.querySelector(`[data-nodebraid-node-id="${farId}"]`) === farElDuringPan &&
        calls.get(farId) === farCallsDuringPan,
      'Committing viewport-pan with matching viewport must retain DOM identity without remounting.',
    );

    // Return to origin via viewport-pan, then cancel via updateInteraction(null).
    renderer.updateSession(sessionOf({ x: 0, y: 0, zoom: 1 }, [aId, farId], [edgeAB, edgeAFar]));
    renderer.updateInteraction({
      type: 'viewport-pan',
      baseViewport: { x: 0, y: 0, zoom: 1 },
      viewport: { x: -1350, y: 0, zoom: 0.8 },
    });
    renderer.updateInteraction(null);
    assertSameList(mountedNodeIds(target), [aId, bId], 'Cancelling viewport-pan restores original visible nodes');

    // 2. Live node-drag: drag aId OUT of viewport and drag farId INTO viewport simultaneously!
    renderer.updateInteraction({
      type: 'node-drag',
      nodes: [
        { nodeId: aId, basePosition: { x: 40, y: 60 }, position: { x: -1200, y: 60 } },
        { nodeId: farId, basePosition: { x: 1500, y: 60 }, position: { x: 60, y: 160 } },
      ],
    });
    assertSameList(
      mountedNodeIds(target),
      [bId, farId],
      'Live node-drag unmounts exiting aId and mounts entering farId',
    );
    check(
      target.querySelector(`[data-nodebraid-node-id="${farId}"]`)?.getAttribute('data-nodebraid-selected') === 'true',
      'Dragged-in selected node must have selected attribute.',
    );
    check(
      mountedConnectionTargetNodeIds(target).includes(farId) && !mountedConnectionTargetNodeIds(target).includes(aId),
      'Live node-drag must mount entering node ports and unmount exiting node ports.',
    );
    // Hit test at farId's dragged position succeeds identically to unculled mode!
    const dragHit = renderer.hitTest({ x: 100, y: 180 });
    check(
      dragHit?.type === 'node' && dragHit.nodeId === farId,
      `Expected dragged farId hit, got ${JSON.stringify(dragHit)}`,
    );
    // Cancel drag -> aId remounts, farId unmounts.
    renderer.updateInteraction(null);
    assertSameList(mountedNodeIds(target), [aId, bId], 'Cancelling node-drag remounts aId and unmounts farId');

    // 3. Connection preview and edge-reconnection (with fixed anchor on offscreen farId!).
    renderer.updateInteraction({
      type: 'connection-preview',
      source: { nodeId: aId, portId: 'out', role: 'source' },
      pointerWorldPoint: { x: 220, y: 80 },
      target: { type: 'valid', anchor: { nodeId: bId, portId: 'in', role: 'target' } },
    });
    check(
      target.querySelector('[data-nodebraid-connection-preview]') !== null,
      'Connection preview must mount under viewportCulling.',
    );
    renderer.updateInteraction({
      type: 'edge-reconnection',
      edgeId: edgeAFar,
      endpoint: 'source',
      fixedAnchor: { nodeId: farId, portId: 'in', role: 'target' },
      pointerWorldPoint: { x: 180, y: 120 },
      target: { type: 'none' },
    });
    check(
      target.querySelector(`[data-nodebraid-edge-id="${edgeAFar}"]`)?.getAttribute('data-nodebraid-reconnecting') ===
        'true',
      'Reconnecting cross-viewport edge must receive data-nodebraid-reconnecting="true".',
    );
    check(
      target.querySelector('[data-nodebraid-connection-preview]') !== null,
      'Reconnection preview anchored on offscreen node must still mount.',
    );
    // Pan out and back while reconnecting: edgeAFar unmounts and restores data-nodebraid-reconnecting="true" on re-entry.
    renderer.updateSession(sessionOf({ x: 0, y: -2000, zoom: 1 }));
    check(
      target.querySelector(`[data-nodebraid-edge-id="${edgeAFar}"]`) === null,
      'Reconnecting edge must unmount when panned outside culling bounds.',
    );
    renderer.updateSession(sessionOf({ x: 0, y: 0, zoom: 1 }));
    check(
      target.querySelector(`[data-nodebraid-edge-id="${edgeAFar}"]`)?.getAttribute('data-nodebraid-reconnecting') ===
        'true',
      'Reconnecting edge must restore data-nodebraid-reconnecting="true" when re-entering culling bounds.',
    );
    renderer.updateInteraction(null);
    check(
      target.querySelector(`[data-nodebraid-edge-id="${edgeAFar}"]`)?.getAttribute('data-nodebraid-reconnecting') ===
        null,
      'Clearing edge-reconnection must remove data-nodebraid-reconnecting.',
    );

    // 3b. Structural port mutations on a surviving visible node during a culled commit reuse circles and keep canonical order.
    const survivingPortBefore = target.querySelector<SVGCircleElement>(
      `[data-nodebraid-port-node-id="${aId}"][data-nodebraid-port-id="out"]`,
    );
    check(survivingPortBefore !== null, 'Expected initial out port circle on surviving visible node aId.');
    const portMutationCommit = replaceNode(kernel, aId, { data: 'ports-updated' });
    const mutatedPorts: PortSnapshot = {
      documentRevision: portMutationCommit.after.snapshot.revision,
      generation: 2,
      nodes: [
        {
          nodeId: aId,
          ports: [
            { id: 'aux', role: 'source', side: 'top', offset: 0.25, order: 0, label: 'Aux' },
            { id: 'out', role: 'source', side: 'bottom', offset: 0.75, order: 1, label: 'OutBottom' },
          ],
        },
        {
          nodeId: bId,
          ports: [
            { id: 'in', role: 'target', side: 'left' },
            { id: 'out', role: 'source', side: 'right' },
          ],
        },
        {
          nodeId: farId,
          ports: [
            { id: 'in', role: 'target', side: 'left' },
            { id: 'out', role: 'source', side: 'right' },
          ],
        },
      ],
    };
    renderer.updateDocument({ type: 'commit', commit: portMutationCommit, ports: mutatedPorts });
    const survivingPortAfter = target.querySelector<SVGCircleElement>(
      `[data-nodebraid-port-node-id="${aId}"][data-nodebraid-port-id="out"]`,
    );
    const addedPortAfter = target.querySelector<SVGCircleElement>(
      `[data-nodebraid-port-node-id="${aId}"][data-nodebraid-port-id="aux"]`,
    );
    const removedPortAfter = target.querySelector<SVGCircleElement>(
      `[data-nodebraid-port-node-id="${aId}"][data-nodebraid-port-id="in"]`,
    );
    check(
      survivingPortAfter === survivingPortBefore,
      'Surviving port circle on a visible node must preserve DOM identity across structural port commit.',
    );
    check(
      survivingPortAfter.getAttribute('data-nodebraid-port-side') === 'bottom' &&
        survivingPortAfter.getAttribute('data-nodebraid-port-label') === 'OutBottom' &&
        survivingPortAfter.getAttribute('cx') === String(40 + 80 * 0.75) &&
        survivingPortAfter.getAttribute('cy') === String(60 + 40),
      'Reused port circle must update coordinates, side, and label attributes.',
    );
    check(
      addedPortAfter !== null &&
        addedPortAfter.getAttribute('data-nodebraid-port-side') === 'top' &&
        addedPortAfter.getAttribute('data-nodebraid-port-label') === 'Aux' &&
        removedPortAfter === null,
      'Added port must mount and removed port must unmount on surviving visible node.',
    );
    const aPortIdsInOrder = Array.from(target.querySelectorAll(`[data-nodebraid-port-node-id="${aId}"]`)).map((el) =>
      el.getAttribute('data-nodebraid-port-id'),
    );
    assertSameList(aPortIdsInOrder as string[], ['aux', 'out'], 'Surviving node ports must follow new order');
    assertNonDecreasing(
      mountedConnectionTargetNodeIds(target),
      'Interaction layer connection targets must stay in canonical node order after structural port commit',
    );
    check(
      target.querySelectorAll(`[data-nodebraid-port-node-id="${farId}"]`).length === 0,
      'Offscreen node ports must remain unmounted after surviving-node port commit.',
    );

    // 4. Full Runtime integration with plugin-renderer, plugin-port, plugin-session, plugin-interaction.
    const runtimeTarget = createTarget(400, 300);
    const host = createPluginHost();
    let runtimeKernel!: KernelService;
    let runtimeSession!: SessionService;
    let runtimeRenderer!: RendererService;
    const capture = definePlugin({
      name: 'test.culling-capture',
      requires: { kernel: kernelService, session: sessionService, renderer: rendererService },
      setup(ctx) {
        runtimeKernel = ctx.services.kernel;
        runtimeSession = ctx.services.session;
        runtimeRenderer = ctx.services.renderer;
      },
    });
    const portContrib = createPortContributionPlugin({
      id: 'test.culling-ports',
      definePorts: () => [
        { id: 'in', role: 'target', side: 'left' },
        { id: 'out', role: 'source', side: 'right' },
      ],
    });
    const rtContentCalls = new Map<string, number>();
    const installs = [
      host.install(kernelPlugin),
      host.install(portPlugin),
      host.install(portContrib),
      host.install(sessionPlugin),
      host.install(commandPlugin),
      host.install(historyPlugin),
      host.install(createRendererPlugin(createSvgRenderer), {
        target: runtimeTarget,
        viewportCulling: { enabled: true, overscan: 80 },
        createNodeContent(context) {
          rtContentCalls.set(context.nodeId, (rtContentCalls.get(context.nodeId) ?? 0) + 1);
          return simpleContent(context);
        },
      }),
      host.install(interactionPlugin),
      host.install(capture),
    ];
    try {
      await Promise.all(installs.map((item) => item.whenActive()));
      runtimeKernel.transact((tx) => {
        tx.nodes.add({
          id: aId,
          type: 'task',
          position: { x: 40, y: 60 },
          size: { width: 80, height: 40 },
          data: 'rt-a',
        });
        tx.nodes.add({
          id: farId,
          type: 'task',
          position: { x: 1800, y: 60 },
          size: { width: 80, height: 40 },
          data: 'rt-far',
        });
        tx.edges.add({
          id: edgeAFar,
          type: 'flow',
          source: { nodeId: aId, portId: 'out' },
          target: { nodeId: farId, portId: 'in' },
          data: null,
        });
      });
      assertSameList(mountedNodeIds(runtimeTarget), [aId], 'Runtime mounts only onscreen aId');
      assertSameList(mountedEdgeIds(runtimeTarget), [edgeAFar], 'Runtime mounts cross-viewport edge');
      check(
        rtContentCalls.get(aId) === 1 && (rtContentCalls.get(farId) ?? 0) === 0,
        'Runtime defers offscreen custom content',
      );
      // Select all via session -> pan to farId -> verify hitTest and selection.
      runtimeSession.setSelection({ nodeIds: [aId, farId], edgeIds: [edgeAFar] });
      runtimeSession.setViewport({ x: -1650, y: 0, zoom: 1 });
      assertSameList(mountedNodeIds(runtimeTarget), [farId], 'Runtime pan converges DOM to farId');
      check(rtContentCalls.get(farId) === 1, 'Runtime lazily builds farId on pan');
      const rtHit = runtimeRenderer.hitTest({ x: 190, y: 80 });
      check(rtHit?.type === 'node' && rtHit.nodeId === farId, `Runtime hitTest failed: ${JSON.stringify(rtHit)}`);
    } finally {
      await host.dispose();
      runtimeTarget.remove();
    }

    // 5. Large selectAll (120 nodes / 119 edges) under viewportCulling mounts only visible endpoint handles in canonical order.
    const bulkTarget = createTarget(400, 300);
    const bulkKernel = createCanvasKernel();
    const bulkNodeIds: NodeId[] = [];
    const bulkEdgeIds: EdgeId[] = [];
    bulkKernel.transact((tx) => {
      for (let i = 0; i < 120; i += 1) {
        const id = nodeId(`s-${String(i).padStart(3, '0')}`);
        bulkNodeIds.push(id);
        tx.nodes.add({ id, type: 'task', position: { x: i * 160, y: 80 }, size: { width: 80, height: 40 }, data: i });
      }
      for (let i = 0; i < 119; i += 1) {
        const id = edgeId(`se-${String(i).padStart(3, '0')}`);
        bulkEdgeIds.push(id);
        tx.edges.add({
          id,
          type: 'flow',
          source: { nodeId: bulkNodeIds[i]! },
          target: { nodeId: bulkNodeIds[i + 1]! },
          data: null,
        });
      }
    });
    const bulkRenderer = createSvgRenderer({
      target: bulkTarget,
      viewportCulling: { enabled: true, overscan: 40 },
    });
    try {
      bulkRenderer.updateDocument({ type: 'reset', view: bulkKernel.read() });
      bulkRenderer.updateSession(sessionOf({ x: 0, y: 0, zoom: 1 }, bulkNodeIds, bulkEdgeIds));
      const handles0 = mountedEndpointHandles(bulkTarget);
      check(
        handles0.length > 0 && handles0.length < 16,
        `Expected small visible handle set on selectAll, got ${handles0.length}`,
      );
      assertSortedUnique(handles0, 'selectAll mounted endpoint handles canonical order');
      for (const el of Array.from(
        bulkTarget.querySelectorAll('.nodebraid-renderer-svg__nodes > [data-nodebraid-node-id]'),
      )) {
        check(
          el.getAttribute('data-nodebraid-selected') === 'true',
          'Every visible node after selectAll must be selected.',
        );
      }
      bulkRenderer.updateSession(sessionOf({ x: -8000, y: 0, zoom: 1 }, bulkNodeIds, bulkEdgeIds));
      const handles1 = mountedEndpointHandles(bulkTarget);
      check(
        handles1.length > 0 && handles1.length < 16,
        `Expected small visible handle set after pan, got ${handles1.length}`,
      );
      assertSortedUnique(handles1, 'selectAll panned endpoint handles canonical order');
      for (const el of Array.from(
        bulkTarget.querySelectorAll('.nodebraid-renderer-svg__nodes > [data-nodebraid-node-id]'),
      )) {
        check(
          el.getAttribute('data-nodebraid-selected') === 'true',
          'Newly mounted nodes after selectAll pan must be selected.',
        );
      }
    } finally {
      await bulkRenderer.dispose();
      bulkTarget.remove();
    }
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

async function atomicDomMutationJournalRollback(): Promise<void> {
  const target = createTarget(400, 300);
  const kernel = createCanvasKernel();
  const aId = nodeId('r-a');
  const bId = nodeId('r-b');
  const farId = nodeId('r-far');
  const edgeAB = edgeId('r-ab');
  const edgeBFar = edgeId('r-bfar');

  kernel.transact((tx) => {
    tx.nodes.add({ id: aId, type: 'task', position: { x: 40, y: 60 }, size: { width: 80, height: 40 }, data: 'A' });
    tx.nodes.add({ id: bId, type: 'task', position: { x: 200, y: 60 }, size: { width: 80, height: 40 }, data: 'B' });
    tx.nodes.add({
      id: farId,
      type: 'task',
      position: { x: 1600, y: 60 },
      size: { width: 80, height: 40 },
      data: 'FAR',
    });
    tx.edges.add({ id: edgeAB, type: 'flow', source: { nodeId: aId }, target: { nodeId: bId }, data: null });
    tx.edges.add({ id: edgeBFar, type: 'flow', source: { nodeId: bId }, target: { nodeId: farId }, data: null });
  });

  const renderer = createSvgRenderer({
    target,
    viewportCulling: { enabled: true, overscan: 60 },
  });

  try {
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession(sessionOf({ x: 0, y: 0, zoom: 1 }, [aId], [edgeAB]));
    const nodesLayer = target.querySelector<SVGGElement>('.nodebraid-renderer-svg__nodes')!;
    const edgesLayer = target.querySelector<SVGGElement>('.nodebraid-renderer-svg__edges')!;
    const interactionLayer = target.querySelector<SVGGElement>('.nodebraid-renderer-svg__interaction')!;

    // 1. Injected DOM failure during updateSession pan rolls back all layers + transform + state atomically.
    const htmlBefore1 = target.innerHTML;
    const snapBefore1 = renderer.getProjectionSnapshot();
    const origNodesInsertBefore = nodesLayer.insertBefore.bind(nodesLayer);
    const domErr1 = new Error('injected nodesLayer insertBefore failure');
    nodesLayer.insertBefore = () => {
      throw domErr1;
    };
    let caught1: unknown;
    try {
      renderer.updateSession(sessionOf({ x: -1500, y: 0, zoom: 1 }, [aId], [edgeAB]));
    } catch (error) {
      caught1 = error;
    } finally {
      nodesLayer.insertBefore = origNodesInsertBefore;
    }
    check(caught1 === domErr1, 'updateSession DOM failure must propagate original error.');
    check(target.innerHTML === htmlBefore1, 'updateSession DOM failure must roll back all layers and transform.');
    check(renderer.getProjectionSnapshot() === snapBefore1, 'updateSession rollback must keep projection snapshot.');

    // 2. Injected DOM failure during live viewport-pan preview rolls back atomically.
    const origEdgesInsertBefore = edgesLayer.insertBefore.bind(edgesLayer);
    const origInteractionInsertBefore = interactionLayer.insertBefore.bind(interactionLayer);
    const domErr2 = new Error('injected interactionLayer insertBefore failure during viewport-pan');
    interactionLayer.insertBefore = () => {
      throw domErr2;
    };
    let caught2: unknown;
    try {
      renderer.updateInteraction({
        type: 'viewport-pan',
        baseViewport: { x: 0, y: 0, zoom: 1 },
        viewport: { x: -1500, y: 0, zoom: 1 },
      });
    } catch (error) {
      caught2 = error;
    } finally {
      interactionLayer.insertBefore = origInteractionInsertBefore;
    }
    check(caught2 === domErr2, 'viewport-pan DOM failure must propagate original error.');
    check(target.innerHTML === htmlBefore1, 'viewport-pan DOM failure must roll back all layers and transform.');

    // 3. Injected DOM failure during culled node-drag (moving aId out and farId in) rolls back atomically.
    const domErr3 = new Error('injected interactionLayer insertBefore failure during node-drag');
    interactionLayer.insertBefore = () => {
      throw domErr3;
    };
    let caught3: unknown;
    try {
      renderer.updateInteraction({
        type: 'node-drag',
        nodes: [
          { nodeId: aId, basePosition: { x: 40, y: 60 }, position: { x: -1500, y: 60 } },
          { nodeId: farId, basePosition: { x: 1600, y: 60 }, position: { x: 50, y: 150 } },
        ],
      });
    } catch (error) {
      caught3 = error;
    } finally {
      interactionLayer.insertBefore = origInteractionInsertBefore;
    }
    check(caught3 === domErr3, 'node-drag DOM failure must propagate original error.');
    check(target.innerHTML === htmlBefore1, 'node-drag DOM failure must roll back all layers and positions.');

    // 4. Injected DOM failure during culled commit moving offscreen node into view rolls back atomically.
    const moveCommit = replaceNode(kernel, farId, { position: { x: 120, y: 160 } });
    const domErr4 = new Error('injected nodesLayer insertBefore failure during commit');
    nodesLayer.insertBefore = () => {
      throw domErr4;
    };
    let caught4: unknown;
    try {
      renderer.updateDocument({ type: 'commit', commit: moveCommit });
    } catch (error) {
      caught4 = error;
    } finally {
      nodesLayer.insertBefore = origNodesInsertBefore;
    }
    check(caught4 === domErr4, 'commit DOM failure must propagate original error.');
    check(target.innerHTML === htmlBefore1, 'commit DOM failure must roll back all layers.');
    // Retrying the exact same commit after fault clears MUST succeed (proving baseline & index stayed rolled back!).
    renderer.updateDocument({ type: 'commit', commit: moveCommit });
    assertSameList(mountedNodeIds(target), [aId, bId, farId], 'Retrying rolled-back commit must succeed cleanly');

    // 5. Rollback failure itself throws AggregateError and marks renderer projectionOutOfSync until reset.
    const domErr5 = new Error('injected primary failure');
    const rollbackErr = new Error('injected rollback replaceChildren failure');
    const origReplaceChildren = nodesLayer.replaceChildren.bind(nodesLayer);
    nodesLayer.insertBefore = () => {
      throw domErr5;
    };
    nodesLayer.replaceChildren = () => {
      throw rollbackErr;
    };
    let caught5: unknown;
    try {
      // Pan away and back? Currently aId, bId, farId are visible; add a new far node to force insertBefore on pan.
      const far2Id = nodeId('r-far-2');
      const addFar2 = kernel.transact((tx) => {
        tx.nodes.add({
          id: far2Id,
          type: 'task',
          position: { x: 3000, y: 60 },
          size: { width: 80, height: 40 },
          data: null,
        });
      });
      check(addFar2, 'Expected far2 commit.');
      renderer.updateDocument({ type: 'commit', commit: addFar2 });
      renderer.updateSession(sessionOf({ x: -2900, y: 0, zoom: 1 }, [aId], [edgeAB]));
    } catch (error) {
      caught5 = error;
    } finally {
      nodesLayer.insertBefore = origNodesInsertBefore;
      nodesLayer.replaceChildren = origReplaceChildren;
      edgesLayer.insertBefore = origEdgesInsertBefore;
    }
    check(
      caught5 instanceof AggregateError && caught5.errors.includes(domErr5) && caught5.errors.includes(rollbackErr),
      `Expected AggregateError containing primary and rollback failures, got ${String(caught5)}`,
    );
    let outOfSyncErr: unknown;
    try {
      renderer.updateSession(sessionOf({ x: 0, y: 0, zoom: 1 }, [aId], [edgeAB]));
    } catch (error) {
      outOfSyncErr = error;
    }
    check(
      outOfSyncErr instanceof RendererError &&
        outOfSyncErr.code === 'DOCUMENT_OUT_OF_SYNC' &&
        outOfSyncErr.details.issue === 'PROJECTION_ROLLBACK_FAILED',
      `Expected PROJECTION_ROLLBACK_FAILED after rollback error, got ${String(outOfSyncErr)}`,
    );
    // Reset recovers cleanly.
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    assertSameList(mountedNodeIds(target), [aId, bId, farId], 'Reset after rollback failure must recover cleanly');
  } finally {
    await renderer.dispose();
    target.remove();
  }

  // 6. Reentrant hitTest() inside a failing lazy createNodeContent during resize must keep transform & snapshot atomic.
  const reentrantTarget = createTarget(400, 300);
  const reentrantKernel = createCanvasKernel();
  const rNear = nodeId('rh-near');
  const rEnter = nodeId('rh-enter');
  reentrantKernel.transact((tx) => {
    tx.nodes.add({ id: rNear, type: 'card', position: { x: 40, y: 40 }, size: { width: 80, height: 40 }, data: 'ok' });
    tx.nodes.add({
      id: rEnter,
      type: 'card',
      position: { x: 650, y: 40 },
      size: { width: 80, height: 40 },
      data: 'enter',
    });
  });
  let reentrantFail = true;
  const reentrantBoom = new Error('lazy content failed after reentrant hitTest');
  let reentrantHitResult: ReturnType<ReturnType<typeof createSvgRenderer>['hitTest']> | undefined;
  let reentrantRenderer!: ReturnType<typeof createSvgRenderer>;
  reentrantRenderer = createSvgRenderer({
    target: reentrantTarget,
    viewportCulling: { enabled: true, overscan: 50 },
    createNodeContent(context) {
      if (context.nodeId === rEnter && reentrantFail) {
        reentrantHitResult = reentrantRenderer.hitTest({ x: 60, y: 60 });
        throw reentrantBoom;
      }
      return simpleContent(context);
    },
  });
  try {
    reentrantRenderer.updateDocument({ type: 'reset', view: reentrantKernel.read() });
    reentrantRenderer.updateSession(sessionOf({ x: 0, y: 0, zoom: 1 }));
    await waitForAnimationFrame();
    const snapshotBefore = reentrantRenderer.getProjectionSnapshot();
    const htmlBefore = reentrantTarget.innerHTML;
    // Grow SVG width synchronously so next updateSession sees 800x300 and tries to mount rEnter.
    reentrantTarget.setAttribute('width', '800');
    let caughtReentrant: unknown;
    try {
      reentrantRenderer.updateSession(sessionOf({ x: 0, y: 0, zoom: 1 }, [rNear]));
    } catch (error) {
      caughtReentrant = error;
    }
    check(caughtReentrant === reentrantBoom, `Expected reentrantBoom, got ${String(caughtReentrant)}`);
    check(
      reentrantHitResult?.type === 'node' && reentrantHitResult.nodeId === rNear,
      `Expected reentrant hitTest to still resolve rNear, got ${JSON.stringify(reentrantHitResult)}`,
    );
    check(
      reentrantTarget.innerHTML === htmlBefore,
      'Reentrant hitTest during failing lazy content must leave SVG DOM (including transform) rolled back.',
    );
    check(
      reentrantRenderer.getProjectionSnapshot() === snapshotBefore &&
        reentrantRenderer.getProjectionSnapshot().targetSize.width === 400,
      'Reentrant hitTest during failing lazy content must not commit updated projectionSnapshot.',
    );

    // 7. Async ResizeObserver lazy-content failure rolls back DOM and surfaces observedResizeError on next call.
    reentrantTarget.setAttribute('width', '400');
    await waitForAnimationFrame();
    const resizeTarget = createTarget(400, 300);
    let resizeFail = true;
    const resizeBoom = new Error('async ResizeObserver lazy content failure');
    const resizeRenderer = createSvgRenderer({
      target: resizeTarget,
      viewportCulling: { enabled: true, overscan: 50 },
      createNodeContent(context) {
        if (context.nodeId === rEnter && resizeFail) throw resizeBoom;
        return simpleContent(context);
      },
    });
    try {
      resizeRenderer.updateDocument({ type: 'reset', view: reentrantKernel.read() });
      resizeRenderer.updateSession(sessionOf({ x: 0, y: 0, zoom: 1 }));
      await waitForAnimationFrame();
      const resizeHtmlBefore = resizeTarget.innerHTML;
      assertSameList(mountedNodeIds(resizeTarget), [rNear], 'Before resize only rNear is mounted');

      // Grow target so ResizeObserver fires asynchronously and tries to lazily mount rEnter.
      resizeTarget.setAttribute('width', '800');
      await waitForAnimationFrame();
      check(
        resizeTarget.innerHTML === resizeHtmlBefore,
        'ResizeObserver lazy-content failure must roll back live DOM completely.',
      );
      let observedErr: unknown;
      try {
        resizeRenderer.getProjectionSnapshot();
      } catch (error) {
        observedErr = error;
      }
      check(
        observedErr === resizeBoom,
        `Expected next public call to surface observedResizeError (resizeBoom), got ${String(observedErr)}`,
      );
      // Clearing the fault and refreshing recovers cleanly.
      resizeFail = false;
      resizeRenderer.updateSession(sessionOf({ x: 0, y: 0, zoom: 1 }));
      assertSameList(
        mountedNodeIds(resizeTarget),
        [rEnter, rNear],
        'After ResizeObserver fault clears, next updateSession mounts entering node cleanly',
      );
      check(
        resizeRenderer.getProjectionSnapshot().targetSize.width === 800,
        'Projection snapshot must reflect grown 800px width after recovery.',
      );
    } finally {
      await resizeRenderer.dispose();
      resizeTarget.remove();
    }
  } finally {
    await reentrantRenderer.dispose();
    reentrantTarget.remove();
  }
}

export async function runViewportCullingCases(): Promise<readonly string[]> {
  await configValidationAndDefaultParity();
  await panZoomResizeConvergenceAndIdentity();
  await crossViewportEdgesAndEndpointHandles();
  await lazyCustomNodeContentAndOffscreenPreflight();
  await liveInteractionsDragPanConnectionReconnectionAndRuntime();
  await atomicDomMutationJournalRollback();
  return [
    'config-validation-and-default-parity',
    'pan-zoom-resize-convergence-and-identity',
    'cross-viewport-edges-and-endpoint-handles',
    'lazy-custom-node-content-and-offscreen-preflight',
    'live-interactions-drag-pan-connection-reconnection-and-runtime',
    'atomic-dom-mutation-journal-rollback',
  ];
}
