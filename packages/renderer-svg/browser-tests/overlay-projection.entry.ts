import { createCanvasKernel, edgeId, nodeId, type CanvasEdge, type CanvasNode } from '@nodebraid/kernel';
import { commandPlugin } from '@nodebraid/plugin-command';
import { interactionPlugin } from '@nodebraid/plugin-interaction';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPortContributionPlugin, portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin, rendererService, type RendererService } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import {
  RendererError,
  type CanvasRenderer,
  type OverlayAnchorTarget,
  type RendererProjectionSnapshot,
} from '@nodebraid/renderer-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createSvgRenderer, type SvgRendererConfig } from '../src';

const SVG_NS = 'http://www.w3.org/2000/svg';
const nodeA = nodeId('overlay-node-a');
const nodeB = nodeId('overlay-node-b');
const portlessNode = nodeId('overlay-portless');
const edgeAB = edgeId('overlay-edge-ab');

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function checkEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, received ${String(actual)}`);
  }
}

function checkClose(actual: number, expected: number, message: string, epsilon = 1e-6): void {
  if (Math.abs(actual - expected) > epsilon) {
    throw new Error(`${message}: expected ${expected}, received ${actual}`);
  }
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const deadline = performance.now() + 3_000;
  while (!predicate()) {
    if (performance.now() >= deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

function createTarget(width = 400, height = 300): SVGSVGElement {
  const target = document.createElementNS(SVG_NS, 'svg');
  target.setAttribute('width', String(width));
  target.setAttribute('height', String(height));
  target.style.display = 'block';
  target.style.width = `${width}px`;
  target.style.height = `${height}px`;
  document.body.append(target);
  return target;
}

function createPortSnapshot(revision: number) {
  return Object.freeze({
    documentRevision: revision,
    generation: 1,
    nodes: Object.freeze([
      Object.freeze({
        nodeId: nodeA,
        ports: Object.freeze([
          Object.freeze({ id: 'in', role: 'target' as const }),
          Object.freeze({ id: 'out', role: 'source' as const }),
        ]),
      }),
      Object.freeze({
        nodeId: nodeB,
        ports: Object.freeze([
          Object.freeze({ id: 'in', role: 'target' as const }),
          Object.freeze({ id: 'out', role: 'source' as const }),
        ]),
      }),
    ]),
  });
}

function createSeededKernel() {
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({
      id: nodeA,
      type: 'step',
      position: { x: 40, y: 60 },
      size: { width: 100, height: 80 },
      data: 'A',
    });
    tx.nodes.add({
      id: nodeB,
      type: 'step',
      position: { x: 240, y: 120 },
      size: { width: 100, height: 80 },
      data: 'B',
    });
    tx.nodes.add({
      id: portlessNode,
      type: 'note',
      position: { x: 150, y: 40 },
      size: { width: 80, height: 40 },
      data: 'U',
    });
    tx.edges.add({
      id: edgeAB,
      type: 'sequence',
      source: { nodeId: nodeA, portId: 'out' },
      target: { nodeId: nodeB, portId: 'in' },
      data: 'flow',
    });
  });
  return kernel;
}

async function withRenderer(
  configFactory: (target: SVGSVGElement) => SvgRendererConfig,
  run: (
    renderer: CanvasRenderer,
    target: SVGSVGElement,
    kernel: ReturnType<typeof createSeededKernel>,
  ) => Promise<void> | void,
): Promise<void> {
  const target = createTarget(400, 300);
  const kernel = createSeededKernel();
  const renderer = createSvgRenderer(configFactory(target));
  try {
    await run(renderer, target, kernel);
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

export async function runOverlayProjectionCases(): Promise<readonly string[]> {
  const passed: string[] = [];

  // 1. Projection snapshot values, referential stability, Commit/Reset/Session/ResizeObserver updates.
  await withRenderer(
    (target) => ({ target }),
    async (renderer, target, kernel) => {
      const state = { notifications: 0 };
      const stop = renderer.subscribeProjection(() => {
        state.notifications += 1;
      });
      const view = kernel.read();
      renderer.updateDocument({ type: 'reset', view, ports: createPortSnapshot(view.snapshot.revision) });
      renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 20, y: -10, zoom: 2 } });
      checkEqual(state.notifications, 1, 'Expected initial session establishment to notify once');

      const first = renderer.getProjectionSnapshot();
      check(renderer.getProjectionSnapshot() === first, 'Repeated getProjectionSnapshot must be referentially stable.');
      checkEqual(first.documentRevision, 1, 'Expected documentRevision 1.');
      checkEqual(first.interactive, false, 'Expected interactive false initially.');
      checkClose(first.viewport.x, 20, 'viewport.x');
      checkClose(first.viewport.y, -10, 'viewport.y');
      checkClose(first.viewport.zoom, 2, 'viewport.zoom');
      checkClose(first.targetSize.width, 400, 'targetSize.width');
      checkClose(first.targetSize.height, 300, 'targetSize.height');
      checkClose(first.visibleWorldRect.x, -10, 'visibleWorldRect.x');
      checkClose(first.visibleWorldRect.y, 5, 'visibleWorldRect.y');
      checkClose(first.visibleWorldRect.width, 200, 'visibleWorldRect.width');
      checkClose(first.visibleWorldRect.height, 150, 'visibleWorldRect.height');

      // Selection-only Session update notifies subscribers while preserving projection snapshot reference stability.
      renderer.updateSession({ selection: { nodeIds: [nodeA], edgeIds: [] }, viewport: { x: 20, y: -10, zoom: 2 } });
      checkEqual(state.notifications, 2, 'Selection-only Session change must notify projection subscribers.');
      check(
        renderer.getProjectionSnapshot() === first,
        'Selection-only Session change must preserve RendererProjectionSnapshot reference.',
      );

      // Document commit updates documentRevision and notifies subscribers.
      const commit = kernel.transact((tx) => {
        tx.nodes.replace(nodeA, {
          id: nodeA,
          type: 'step',
          position: { x: 50, y: 70 },
          size: { width: 100, height: 80 },
          data: 'A',
        });
      });
      check(commit !== null, 'Expected commit.');
      renderer.updateDocument({ type: 'commit', commit, ports: createPortSnapshot(commit.after.snapshot.revision) });
      checkEqual(state.notifications, 3, 'Document commit must notify projection subscribers.');
      const afterCommit = renderer.getProjectionSnapshot();
      check(afterCommit !== first, 'Document revision change must produce a new projection snapshot.');
      checkEqual(afterCommit.documentRevision, 2, 'Expected documentRevision 2.');

      // Container resize updates targetSize + visibleWorldRect via ResizeObserver and notifies subscribers.
      const beforeResizeCount = state.notifications;
      target.setAttribute('width', '500');
      target.setAttribute('height', '250');
      target.style.width = '500px';
      target.style.height = '250px';
      await waitFor(() => state.notifications > beforeResizeCount, 'ResizeObserver projection notification');
      const afterResize = renderer.getProjectionSnapshot();
      check(afterResize !== afterCommit, 'Target resize must update projection snapshot.');
      checkClose(afterResize.targetSize.width, 500, 'resized targetSize.width');
      checkClose(afterResize.targetSize.height, 250, 'resized targetSize.height');
      checkClose(afterResize.visibleWorldRect.width, 250, 'resized visibleWorldRect.width');
      checkClose(afterResize.visibleWorldRect.height, 125, 'resized visibleWorldRect.height');

      stop();
      const countAfterStop = state.notifications;
      renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
      checkEqual(state.notifications, countAfterStop, 'Unsubscribed listener must not receive notifications.');
    },
  );
  passed.push('projection-snapshot-and-stability');

  // 2. Live node-drag and viewport-pan tracking for node, routed edge-label, and port anchors.
  await withRenderer(
    (target) => ({
      target,
      edges: {
        previewPath: 'orthogonal',
        resolve: (edge: Readonly<CanvasEdge>) => ({ path: 'orthogonal', label: String(edge.data) }),
      },
    }),
    (renderer, _target, kernel) => {
      const view = kernel.read();
      renderer.updateDocument({ type: 'reset', view, ports: createPortSnapshot(view.snapshot.revision) });
      renderer.updateSession({ selection: { nodeIds: [nodeA], edgeIds: [] }, viewport: { x: 10, y: 20, zoom: 1.5 } });

      const state = { notifications: 0 };
      const snapshots: RendererProjectionSnapshot[] = [];
      renderer.subscribeProjection(() => {
        state.notifications += 1;
        snapshots.push(renderer.getProjectionSnapshot());
      });

      const initialNode = renderer.resolveOverlayGeometry({ type: 'node', nodeId: nodeA });
      const initialPort = renderer.resolveOverlayGeometry({ type: 'port', nodeId: nodeA, portId: 'out' });
      const initialLabel = renderer.resolveOverlayGeometry({ type: 'edge-label', edgeId: edgeAB });
      check(initialNode && initialPort && initialLabel, 'Expected initial node, port, and edge-label geometries.');
      // nodeA: pos (40,60), size (100,80), viewport (10,20,1.5) -> center world (90,100), screen (145,170).
      checkClose(initialNode.worldRect.x, 40, 'initial node worldRect.x');
      checkClose(initialNode.worldRect.width, 100, 'initial node worldRect.width');
      checkClose(initialNode.worldPoint.x, 90, 'initial node worldPoint.x');
      checkClose(initialNode.worldPoint.y, 100, 'initial node worldPoint.y');
      checkClose(initialNode.screenRect.x, 70, 'initial node screenRect.x');
      checkClose(initialNode.screenRect.y, 110, 'initial node screenRect.y');
      checkClose(initialNode.screenRect.width, 150, 'initial node screenRect.width');
      checkClose(initialNode.screenRect.height, 120, 'initial node screenRect.height');
      checkClose(initialNode.screenPoint.x, 145, 'initial node screenPoint.x');
      checkClose(initialNode.screenPoint.y, 170, 'initial node screenPoint.y');
      check(initialNode.visible === true, 'initial node must be visible.');
      // port 'out' (sole source port on nodeA): world (140, 100), screen (220, 170).
      checkClose(initialPort.worldPoint.x, 140, 'initial port worldPoint.x');
      checkClose(initialPort.worldPoint.y, 100, 'initial port worldPoint.y');
      checkClose(initialPort.screenPoint.x, 220, 'initial port screenPoint.x');
      checkClose(initialPort.screenPoint.y, 170, 'initial port screenPoint.y');
      checkClose(initialPort.screenRect.width, 0, 'point anchor screenRect.width');
      // routed edgeAB from (140,100) to nodeB 'in' (240,160): middle is (190,130).
      checkClose(initialLabel.worldPoint.x, 190, 'initial edge-label worldPoint.x');
      checkClose(initialLabel.worldPoint.y, 130, 'initial edge-label worldPoint.y');
      checkClose(initialLabel.screenPoint.x, 295, 'initial edge-label screenPoint.x');
      checkClose(initialLabel.screenPoint.y, 215, 'initial edge-label screenPoint.y');

      // Multi-frame live node-drag: frame 1 and frame 2 must BOTH fire subscribeProjection and move all 3 anchors!
      renderer.updateInteraction({
        type: 'node-drag',
        nodes: [{ nodeId: nodeA, basePosition: { x: 40, y: 60 }, position: { x: 60, y: 80 } }],
      });
      checkEqual(state.notifications, 1, 'Node-drag frame 1 must notify projection subscribers.');
      const dragFrame1Snapshot = renderer.getProjectionSnapshot();
      checkEqual(dragFrame1Snapshot.interactive, true, 'Expected interactive true during node-drag.');

      renderer.updateInteraction({
        type: 'node-drag',
        nodes: [{ nodeId: nodeA, basePosition: { x: 40, y: 60 }, position: { x: 100, y: 120 } }],
      });
      checkEqual(state.notifications, 2, 'Node-drag frame 2 must ALSO notify projection subscribers (no freeze).');
      check(
        renderer.getProjectionSnapshot() === dragFrame1Snapshot,
        'Second node-drag frame with unchanged viewport/size/revision/interactive preserves snapshot reference.',
      );

      const draggedNode = renderer.resolveOverlayGeometry({ type: 'node', nodeId: nodeA });
      const draggedPort = renderer.resolveOverlayGeometry({ type: 'port', nodeId: nodeA, portId: 'out' });
      const draggedLabel = renderer.resolveOverlayGeometry({ type: 'edge-label', edgeId: edgeAB });
      check(draggedNode && draggedPort && draggedLabel, 'Expected geometries during node-drag.');
      // nodeA dragged to (100, 120) -> center (150, 160), screen (235, 260).
      checkClose(draggedNode.worldRect.x, 100, 'dragged node worldRect.x');
      checkClose(draggedNode.worldRect.y, 120, 'dragged node worldRect.y');
      checkClose(draggedNode.screenPoint.x, 235, 'dragged node screenPoint.x');
      checkClose(draggedNode.screenPoint.y, 260, 'dragged node screenPoint.y');
      // port 'out' moved to (200, 160), screen (310, 260).
      checkClose(draggedPort.worldPoint.x, 200, 'dragged port worldPoint.x');
      checkClose(draggedPort.worldPoint.y, 160, 'dragged port worldPoint.y');
      checkClose(draggedPort.screenPoint.x, 310, 'dragged port screenPoint.x');
      checkClose(draggedPort.screenPoint.y, 260, 'dragged port screenPoint.y');
      // routed edgeAB from (200,160) to (240,160): gap 40 < 48 stub*2 -> routes above minY=120 -> laneY=120-32=88, midX=220.
      checkClose(draggedLabel.worldPoint.x, 220, 'dragged edge-label worldPoint.x');
      checkClose(draggedLabel.worldPoint.y, 88, 'dragged edge-label worldPoint.y');
      checkClose(draggedLabel.screenPoint.x, 340, 'dragged edge-label screenPoint.x');
      checkClose(draggedLabel.screenPoint.y, 152, 'dragged edge-label screenPoint.y');

      // Clear interaction returns to baseline and interactive: false.
      renderer.updateInteraction(null);
      checkEqual(state.notifications, 3, 'Clearing node-drag must notify projection subscribers.');
      checkEqual(renderer.getProjectionSnapshot().interactive, false, 'Expected interactive false after clear.');
      checkClose(renderer.resolveOverlayGeometry({ type: 'node', nodeId: nodeA })!.worldRect.x, 40, 'restored x');

      // Live viewport-pan updates effective viewport, visibleWorldRect, and screen coordinates immediately.
      renderer.updateInteraction({
        type: 'viewport-pan',
        baseViewport: { x: 10, y: 20, zoom: 1.5 },
        viewport: { x: -50, y: -40, zoom: 1.5 },
      });
      checkEqual(state.notifications, 4, 'Viewport-pan must notify projection subscribers.');
      const pannedSnapshot = renderer.getProjectionSnapshot();
      check(pannedSnapshot.interactive === true, 'Expected interactive true during viewport-pan.');
      checkClose(pannedSnapshot.viewport.x, -50, 'panned viewport.x');
      checkClose(pannedSnapshot.viewport.y, -40, 'panned viewport.y');
      const pannedNode = renderer.resolveOverlayGeometry({ type: 'node', nodeId: nodeA });
      check(pannedNode !== null, 'Expected node geometry during viewport-pan.');
      checkClose(pannedNode.screenPoint.x, -50 + 90 * 1.5, 'panned screenPoint.x');
      checkClose(pannedNode.screenPoint.y, -40 + 100 * 1.5, 'panned screenPoint.y');
      check(snapshots.length === 4, 'Expected 4 recorded snapshots.');
    },
  );
  passed.push('live-interaction-tracking');

  // 3. Default straight-line edge-label midpoint, off-screen visibility, unsized node, and null missing targets.
  await withRenderer(
    (target) => ({ target }),
    (renderer, _target, kernel) => {
      const view = kernel.read();
      renderer.updateDocument({ type: 'reset', view, ports: createPortSnapshot(view.snapshot.revision) });
      renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

      // Default straight-line edge-label uses midpoint of effective source/target endpoints.
      const straightLabel = renderer.resolveOverlayGeometry({ type: 'edge-label', edgeId: edgeAB });
      check(straightLabel !== null, 'Expected straight edge-label geometry.');
      checkClose(straightLabel.worldPoint.x, 190, 'straight edge-label worldPoint.x');
      checkClose(straightLabel.worldPoint.y, 130, 'straight edge-label worldPoint.y');
      check(straightLabel.visible === true, 'straight edge-label should be visible.');

      // Portless node resolves its own bounds, while a port anchor on it resolves to null.
      const portlessGeometry = renderer.resolveOverlayGeometry({ type: 'node', nodeId: portlessNode });
      check(portlessGeometry !== null, 'Expected portless node geometry.');
      checkClose(portlessGeometry.worldRect.width, 80, 'portless width');
      checkClose(portlessGeometry.worldRect.height, 40, 'portless height');
      checkClose(portlessGeometry.worldPoint.x, 190, 'portless center x');
      checkClose(portlessGeometry.worldPoint.y, 60, 'portless center y');
      check(
        renderer.resolveOverlayGeometry({ type: 'port', nodeId: portlessNode, portId: 'out' }) === null,
        'Portless node port must resolve to null.',
      );

      // Missing targets resolve to null.
      check(renderer.resolveOverlayGeometry({ type: 'node', nodeId: nodeId('missing') }) === null, 'missing node');
      check(
        renderer.resolveOverlayGeometry({ type: 'edge-label', edgeId: edgeId('missing') }) === null,
        'missing edge-label',
      );
      check(
        renderer.resolveOverlayGeometry({ type: 'port', nodeId: nodeA, portId: 'missing-port' }) === null,
        'missing portId',
      );

      // Pan completely off-screen -> visible must become false while coordinates remain exact.
      renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: -2000, y: -2000, zoom: 1 } });
      const offscreenNode = renderer.resolveOverlayGeometry({ type: 'node', nodeId: nodeA });
      const offscreenPort = renderer.resolveOverlayGeometry({ type: 'port', nodeId: nodeA, portId: 'out' });
      const offscreenLabel = renderer.resolveOverlayGeometry({ type: 'edge-label', edgeId: edgeAB });
      check(offscreenNode?.visible === false, 'Off-screen node must have visible === false.');
      check(offscreenPort?.visible === false, 'Off-screen port must have visible === false.');
      check(offscreenLabel?.visible === false, 'Off-screen edge-label must have visible === false.');
      checkClose(offscreenNode!.screenRect.x, -1960, 'Off-screen node screenRect.x must still project accurately.');
    },
  );
  passed.push('visibility-and-missing-targets');

  // 4. Validation, boundary read-once, incomplete state, unsubscribe-during-notify, and disposed guards.
  {
    const target = createTarget(400, 300);
    const kernel = createSeededKernel();
    const renderer = createSvgRenderer({ target });
    try {
      const expectRendererError = (fn: () => unknown, code: string, label: string) => {
        try {
          fn();
        } catch (error) {
          check(
            error instanceof RendererError && error.code === code,
            `${label}: expected RendererError(${code}), got ${String(error)}`,
          );
          return;
        }
        throw new Error(`${label}: expected RendererError(${code}) to be thrown.`);
      };

      expectRendererError(() => renderer.getProjectionSnapshot(), 'INVALID_SESSION_SNAPSHOT', 'before baseline');
      expectRendererError(
        () => renderer.resolveOverlayGeometry({ type: 'node', nodeId: nodeA }),
        'INVALID_SESSION_SNAPSHOT',
        'overlay before baseline',
      );
      expectRendererError(
        () => renderer.subscribeProjection('not-a-function' as never),
        'INVALID_PROJECTION_SUBSCRIBER',
        'invalid subscriber',
      );

      const view = kernel.read();
      renderer.updateDocument({ type: 'reset', view, ports: createPortSnapshot(view.snapshot.revision) });
      renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

      for (const bad of [
        null,
        undefined,
        [],
        { type: 'unknown' },
        { type: 'node', nodeId: '' },
        { type: 'edge-label', edgeId: '' },
        { type: 'port', nodeId: nodeA, portId: '' },
        { type: 'port', nodeId: '', portId: 'out' },
      ]) {
        expectRendererError(
          () => renderer.resolveOverlayGeometry(bad as unknown as OverlayAnchorTarget),
          'INVALID_OVERLAY_TARGET',
          `invalid target ${JSON.stringify(bad)}`,
        );
      }

      // Property read-once verification on all three public overlay target kinds.
      let nodeTypeReads = 0;
      let nodeOnlyIdReads = 0;
      const trackedNodeResult = renderer.resolveOverlayGeometry({
        get type() {
          nodeTypeReads += 1;
          return 'node' as const;
        },
        get nodeId() {
          nodeOnlyIdReads += 1;
          return nodeA;
        },
      });
      check(trackedNodeResult !== null, 'Tracked node target must resolve.');
      check(
        nodeTypeReads === 1 && nodeOnlyIdReads === 1,
        `Expected single reads on node target, got type=${nodeTypeReads}, nodeId=${nodeOnlyIdReads}`,
      );

      let edgeTypeReads = 0;
      let edgeIdReads = 0;
      const trackedEdgeResult = renderer.resolveOverlayGeometry({
        get type() {
          edgeTypeReads += 1;
          return 'edge-label' as const;
        },
        get edgeId() {
          edgeIdReads += 1;
          return edgeAB;
        },
      });
      check(trackedEdgeResult !== null, 'Tracked edge-label target must resolve.');
      check(
        edgeTypeReads === 1 && edgeIdReads === 1,
        `Expected single reads on edge-label target, got type=${edgeTypeReads}, edgeId=${edgeIdReads}`,
      );

      let portTypeReads = 0;
      let portNodeIdReads = 0;
      let portIdReads = 0;
      const trackedPortResult = renderer.resolveOverlayGeometry({
        get type() {
          portTypeReads += 1;
          return 'port' as const;
        },
        get nodeId() {
          portNodeIdReads += 1;
          return nodeA;
        },
        get portId() {
          portIdReads += 1;
          return 'out';
        },
      });
      check(trackedPortResult !== null, 'Tracked port target must resolve.');
      check(
        portTypeReads === 1 && portNodeIdReads === 1 && portIdReads === 1,
        `Expected single reads on port target, got type=${portTypeReads}, nodeId=${portNodeIdReads}, portId=${portIdReads}`,
      );

      // Unsubscribing a sibling listener during notification must prevent that sibling from running.
      let secondCalls = 0;
      let stopSecond = () => {};
      const stopFirst = renderer.subscribeProjection(() => {
        stopSecond();
      });
      stopSecond = renderer.subscribeProjection(() => {
        secondCalls += 1;
      });
      renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 5, y: 0, zoom: 1 } });
      check(secondCalls === 0, 'Unsubscribing sibling during notification must skip sibling.');
      stopFirst();

      await renderer.dispose();
      expectRendererError(
        () => renderer.getProjectionSnapshot(),
        'RENDERER_DISPOSED',
        'getProjectionSnapshot after dispose',
      );
      expectRendererError(
        () => renderer.subscribeProjection(() => undefined),
        'RENDERER_DISPOSED',
        'subscribeProjection after dispose',
      );
      expectRendererError(
        () => renderer.resolveOverlayGeometry({ type: 'node', nodeId: nodeA }),
        'RENDERER_DISPOSED',
        'resolveOverlayGeometry after dispose',
      );
    } finally {
      await renderer.dispose();
      target.remove();
    }
  }
  passed.push('validation-and-lifecycle');

  // 5. Runtime integration through @nodebraid/plugin-renderer, Port Contribution reset, and Activation dispose.
  {
    const target = createTarget(400, 300);
    const host = createPluginHost();
    let kernel!: KernelService;
    let session!: SessionService;
    let renderer!: RendererService;
    try {
      const portContribution = createPortContributionPlugin({
        id: 'overlay-ports',
        definePorts: (node: CanvasNode) => (node.type === 'step' ? [{ id: 'out', role: 'source' }] : []),
      });
      const installations = [
        host.install(kernelPlugin),
        host.install(portPlugin),
        host.install(commandPlugin),
        host.install(sessionPlugin),
        host.install(createRendererPlugin(createSvgRenderer), { target }),
        host.install(interactionPlugin),
        host.install(
          definePlugin({
            requires: { kernel: kernelService, session: sessionService, renderer: rendererService },
            setup(context) {
              kernel = context.services.kernel;
              session = context.services.session;
              renderer = context.services.renderer;
            },
          }),
        ),
      ];
      await Promise.all(installations.map((installation) => installation.whenActive()));

      let notifications = 0;
      renderer.subscribeProjection(() => {
        notifications += 1;
      });
      kernel.transact((tx) => {
        tx.nodes.add({
          id: nodeA,
          type: 'step',
          position: { x: 20, y: 40 },
          size: { width: 120, height: 60 },
          data: null,
        });
      });
      check(notifications >= 1, 'Kernel commit through Runtime must notify projection subscribers.');
      check(renderer.resolveOverlayGeometry({ type: 'port', nodeId: nodeA, portId: 'out' }) === null, 'No ports yet.');

      const beforePortInstall = notifications;
      const portInstall = host.install(portContribution);
      await portInstall.whenActive();
      check(notifications > beforePortInstall, 'Port contribution reset must notify projection subscribers.');
      const portGeometry = renderer.resolveOverlayGeometry({ type: 'port', nodeId: nodeA, portId: 'out' });
      check(portGeometry !== null, 'Port geometry must resolve after port contribution activates.');
      checkClose(portGeometry.worldPoint.x, 140, 'runtime port worldPoint.x');
      checkClose(portGeometry.worldPoint.y, 70, 'runtime port worldPoint.y');

      session.setViewport({ x: 30, y: 40, zoom: 2 });
      const zoomedPort = renderer.resolveOverlayGeometry({ type: 'port', nodeId: nodeA, portId: 'out' });
      checkClose(zoomedPort!.screenPoint.x, 310, 'runtime zoomed port screenPoint.x');
      checkClose(zoomedPort!.screenPoint.y, 180, 'runtime zoomed port screenPoint.y');

      await host.dispose();
      let disposedCode: string | undefined;
      try {
        renderer.getProjectionSnapshot();
      } catch (error) {
        disposedCode = (error as { code?: string })?.code;
      }
      check(disposedCode === 'SERVICE_DISPOSED', `Expected SERVICE_DISPOSED after host dispose, got ${disposedCode}`);
    } finally {
      await host.dispose();
      target.remove();
    }
  }
  passed.push('runtime-plugin-integration');

  return passed;
}
