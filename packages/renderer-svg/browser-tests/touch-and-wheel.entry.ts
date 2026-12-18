import type { DiagnosticEvent } from '@nodebraid/diagnostics';
import { edgeId, nodeId, type CanvasEdge } from '@nodebraid/kernel';
import { commandPlugin } from '@nodebraid/plugin-command';
import { interactionPlugin, type InteractionConfig } from '@nodebraid/plugin-interaction';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import { createPluginHost, definePlugin, type PluginHost, type PluginInstallation } from '@nodebraid/runtime-cordis';

import { createSvgRenderer } from '../src';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

interface ActiveTouchWheelHarness {
  readonly target: SVGSVGElement;
  readonly host: PluginHost;
  readonly kernel: KernelService;
  readonly session: SessionService;
  readonly interactionInstallation: PluginInstallation;
  readonly seenPointerIds: Set<number>;
  readonly wheelEvents: { ctrlKey: boolean; defaultPrevented: boolean }[];
  readonly diagnostics: DiagnosticEvent[];
  viewportUpdateCount: number;
  readonly removeListeners: () => void;
}

let activeHarness: ActiveTouchWheelHarness | undefined;

export async function setupTouchAndWheelScenario(options?: {
  readonly wheelMode?: InteractionConfig['wheelMode'];
  readonly touchGestures?: boolean;
}): Promise<{
  readonly n1Center: { x: number; y: number };
  readonly n1SourceAnchor: { x: number; y: number };
  readonly n3TargetAnchor: { x: number; y: number };
  readonly e1TargetHandle: { x: number; y: number };
}> {
  await teardownTouchAndWheelScenario();
  const target = document.createElementNS(SVG_NAMESPACE, 'svg');
  target.id = 'touch-wheel-target';
  target.setAttribute('width', '600');
  target.setAttribute('height', '400');
  target.style.position = 'fixed';
  target.style.left = '0';
  target.style.top = '0';
  target.style.background = '#ffffff';
  target.style.touchAction = 'none';
  document.body.append(target);

  const seenPointerIds = new Set<number>();
  const wheelEvents: { ctrlKey: boolean; defaultPrevented: boolean }[] = [];
  const diagnostics: DiagnosticEvent[] = [];

  const onPointerDown = (event: PointerEvent): void => {
    seenPointerIds.add(event.pointerId);
  };
  const onWheel = (event: WheelEvent): void => {
    wheelEvents.push({ ctrlKey: event.ctrlKey, defaultPrevented: event.defaultPrevented });
  };
  // Bubble-phase listeners observe state after SVG Renderer's listeners have executed.
  target.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('wheel', onWheel);

  const host = createPluginHost({
    diagnostics: {
      sink(event) {
        diagnostics.push(event);
      },
    },
  });
  let kernel!: KernelService;
  let session!: SessionService;
  let createdEdges = 0;

  const interactionInstallation = host.install(interactionPlugin, {
    dragThreshold: 8,
    minZoom: 0.5,
    maxZoom: 3,
    wheelZoomSensitivity: 0.01,
    ...(options?.wheelMode === undefined ? {} : { wheelMode: options.wheelMode }),
    ...(options?.touchGestures === undefined ? {} : { touchGestures: options.touchGestures }),
    connection: {
      materializeEdge({ source, target: targetEndpoint }): CanvasEdge {
        createdEdges += 1;
        return {
          id: edgeId(`tw-edge-${createdEdges}`),
          type: 'flow',
          source,
          target: targetEndpoint,
          data: null,
        };
      },
    },
  });

  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(createSvgRenderer), { target }),
    interactionInstallation,
    host.install(
      definePlugin({
        requires: { kernel: kernelService, session: sessionService },
        setup(context) {
          kernel = context.services.kernel;
          session = context.services.session;
        },
      }),
    ),
  ];

  await Promise.all(installations.map((installation) => installation.whenActive()));
  kernel.transact((tx) => {
    tx.nodes.add({
      id: nodeId('n1'),
      type: 'task',
      position: { x: 60, y: 80 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.nodes.add({
      id: nodeId('n2'),
      type: 'task',
      position: { x: 260, y: 80 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.nodes.add({
      id: nodeId('n3'),
      type: 'task',
      position: { x: 260, y: 220 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.edges.add({
      id: edgeId('e1'),
      type: 'flow',
      source: { nodeId: nodeId('n1') },
      target: { nodeId: nodeId('n2') },
      data: null,
    });
  });

  let lastViewport = session.getSnapshot().viewport;
  const harness: ActiveTouchWheelHarness = {
    target,
    host,
    kernel,
    session,
    interactionInstallation,
    seenPointerIds,
    wheelEvents,
    diagnostics,
    viewportUpdateCount: 0,
    removeListeners() {
      target.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('wheel', onWheel);
    },
  };
  session.subscribe(() => {
    const next = session.getSnapshot().viewport;
    if (next.x !== lastViewport.x || next.y !== lastViewport.y || next.zoom !== lastViewport.zoom) {
      lastViewport = next;
      harness.viewportUpdateCount += 1;
    }
  });
  activeHarness = harness;

  return {
    n1Center: { x: 110, y: 110 },
    n1SourceAnchor: { x: 160, y: 110 },
    n3TargetAnchor: { x: 260, y: 250 },
    e1TargetHandle: { x: 260, y: 110 },
  };
}

export function readTouchAndWheelScenario() {
  if (!activeHarness) throw new Error('Touch and wheel scenario is not active.');
  const { target, kernel, session, seenPointerIds, wheelEvents, diagnostics, viewportUpdateCount } = activeHarness;
  const root = target.querySelector('[data-nodebraid-renderer-svg-root]');
  const seenIds = Array.from(seenPointerIds);
  const pointerCaptures = seenIds.map((id) => {
    try {
      return target.hasPointerCapture(id);
    } catch {
      return false;
    }
  });
  const capturedPointerIds = seenIds.filter((_, index) => pointerCaptures[index]);
  const snapshot = kernel.read().snapshot;
  const sessionSnapshot = session.getSnapshot();
  return {
    viewport: sessionSnapshot.viewport,
    selection: sessionSnapshot.selection,
    nodes: Object.fromEntries(snapshot.nodes.map((node) => [node.id, node.position])),
    edges: snapshot.edges.map((edge) => ({ id: edge.id, source: edge.source, target: edge.target })),
    rootTransform: root?.getAttribute('transform') ?? null,
    capturedCount: capturedPointerIds.length,
    pointerCaptures,
    seenCount: seenPointerIds.size,
    wheelEvents: [...wheelEvents],
    viewportUpdateCount,
    diagnostics: diagnostics.map((event) => ({ name: event.name, attributes: event.attributes })),
  };
}

export function selectTouchAndWheelEdge(id: string): { x: number; y: number } {
  if (!activeHarness) throw new Error('Touch and wheel scenario is not active.');
  activeHarness.session.setSelection({ nodeIds: [], edgeIds: [edgeId(id)] });
  const handle = activeHarness.target.querySelector(
    `[data-nodebraid-edge-endpoint-edge-id="${id}"][data-nodebraid-edge-endpoint="target"]`,
  );
  if (!handle) throw new Error(`Expected target endpoint handle for edge ${id}.`);
  return {
    x: Number(handle.getAttribute('cx')),
    y: Number(handle.getAttribute('cy')),
  };
}

export async function disposeTouchAndWheelInteraction(): Promise<void> {
  if (!activeHarness) throw new Error('Touch and wheel scenario is not active.');
  await activeHarness.interactionInstallation.dispose();
}

export async function teardownTouchAndWheelScenario(): Promise<void> {
  const current = activeHarness;
  activeHarness = undefined;
  if (!current) return;
  current.removeListeners();
  await current.host.dispose();
  current.target.remove();
}
