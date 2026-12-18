import type { DiagnosticEvent } from '@nodebraid/diagnostics';
import { edgeId, nodeId, type CanvasEdge } from '@nodebraid/kernel';
import { commandPlugin } from '@nodebraid/plugin-command';
import {
  connectionFeedbackService,
  interactionModeService,
  interactionPlugin,
  type AutoPanConfig,
  type BoxSelectionConfig,
  type ConnectionFeedbackService,
  type GridSnap,
  type InteractionMode,
  type InteractionModeService,
} from '@nodebraid/plugin-interaction';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import { createPluginHost, definePlugin, type PluginHost } from '@nodebraid/runtime-cordis';

import { createSvgRenderer } from '../src';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

interface ActiveScenarioHarness {
  readonly target: SVGSVGElement;
  readonly host: PluginHost;
  readonly kernel: KernelService;
  readonly session: SessionService;
  readonly mode: InteractionModeService;
  readonly feedback: ConnectionFeedbackService;
  readonly seenPointerIds: Set<number>;
  readonly diagnostics: DiagnosticEvent[];
  readonly removeListeners: () => void;
}

let activeHarness: ActiveScenarioHarness | undefined;

export async function setupAutoPanAxisLockBoxSelectionScenario(options?: {
  readonly autoPan?: AutoPanConfig;
  readonly boxSelection?: BoxSelectionConfig;
  readonly gridSnap?: GridSnap;
  readonly offGridN1?: boolean;
}): Promise<{
  readonly n1Center: { x: number; y: number };
  readonly n1SourceAnchor: { x: number; y: number };
}> {
  await teardownAutoPanAxisLockBoxSelectionScenario();
  const target = document.createElementNS(SVG_NAMESPACE, 'svg');
  target.id = 'auto-pan-axis-box-target';
  target.setAttribute('width', '600');
  target.setAttribute('height', '400');
  target.style.position = 'fixed';
  target.style.left = '0';
  target.style.top = '0';
  target.style.background = '#ffffff';
  target.style.touchAction = 'none';
  document.body.append(target);

  const seenPointerIds = new Set<number>();
  const diagnostics: DiagnosticEvent[] = [];
  const onPointerDown = (event: PointerEvent): void => {
    seenPointerIds.add(event.pointerId);
  };
  target.addEventListener('pointerdown', onPointerDown, true);

  const host = createPluginHost({
    diagnostics: {
      sink(event) {
        diagnostics.push(event);
      },
    },
  });
  let kernel!: KernelService;
  let session!: SessionService;
  let mode!: InteractionModeService;
  let feedback!: ConnectionFeedbackService;
  let createdEdges = 0;

  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(createSvgRenderer), { target }),
    host.install(interactionPlugin, {
      dragThreshold: 4,
      ...(options?.autoPan === undefined ? {} : { autoPan: options.autoPan }),
      ...(options?.boxSelection === undefined ? {} : { boxSelection: options.boxSelection }),
      ...(options?.gridSnap === undefined ? {} : { gridSnap: options.gridSnap }),
      connection: {
        materializeEdge({ source, target: targetEndpoint }): CanvasEdge {
          createdEdges += 1;
          return {
            id: edgeId(`auto-edge-${createdEdges}`),
            type: 'flow',
            source,
            target: targetEndpoint,
            data: null,
          };
        },
      },
    }),
    host.install(
      definePlugin({
        requires: {
          kernel: kernelService,
          session: sessionService,
          mode: interactionModeService,
          feedback: connectionFeedbackService,
        },
        setup(context) {
          kernel = context.services.kernel;
          session = context.services.session;
          mode = context.services.mode;
          feedback = context.services.feedback;
        },
      }),
    ),
  ];

  await Promise.all(installations.map((installation) => installation.whenActive()));
  const n1Pos = options?.offGridN1 ? { x: 63, y: 103 } : { x: 60, y: 100 };
  kernel.transact((tx) => {
    tx.nodes.add({
      id: nodeId('n1'),
      type: 'task',
      position: n1Pos,
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.nodes.add({
      id: nodeId('n2'),
      type: 'task',
      position: { x: 240, y: 100 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.nodes.add({
      id: nodeId('n3'),
      type: 'task',
      position: { x: 240, y: 240 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.nodes.add({
      id: nodeId('nFar'),
      type: 'task',
      position: { x: 700, y: 100 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.edges.add({
      id: edgeId('e12'),
      type: 'flow',
      source: { nodeId: nodeId('n1') },
      target: { nodeId: nodeId('n2') },
      data: null,
    });
    tx.edges.add({
      id: edgeId('e23'),
      type: 'flow',
      source: { nodeId: nodeId('n2') },
      target: { nodeId: nodeId('n3') },
      waypoints: [{ x: 400, y: 200 }],
      data: null,
    });
  });

  activeHarness = {
    target,
    host,
    kernel,
    session,
    mode,
    feedback,
    seenPointerIds,
    diagnostics,
    removeListeners() {
      target.removeEventListener('pointerdown', onPointerDown, true);
    },
  };

  return {
    n1Center: { x: n1Pos.x + 50, y: n1Pos.y + 30 },
    n1SourceAnchor: { x: n1Pos.x + 100, y: n1Pos.y + 30 },
  };
}

export function readAutoPanAxisLockBoxSelectionScenario() {
  if (!activeHarness) throw new Error('Auto-pan / axis-lock / box-selection scenario is not active.');
  const { target, kernel, session, mode, feedback, seenPointerIds, diagnostics } = activeHarness;
  const n1El = target.querySelector('[data-nodebraid-node-id="n1"]');
  const marqueeEl = target.querySelector('[data-nodebraid-box-selection]');
  const connectionPreviewEl = target.querySelector('[data-nodebraid-connection-preview]');
  const capturedCount = Array.from(seenPointerIds).filter((id) => {
    try {
      return target.hasPointerCapture(id);
    } catch {
      return false;
    }
  }).length;
  const snapshot = kernel.read().snapshot;
  const sessionSnapshot = session.getSnapshot();
  return {
    viewport: sessionSnapshot.viewport,
    selection: sessionSnapshot.selection,
    mode: mode.getSnapshot(),
    feedback: feedback.getSnapshot(),
    nodes: Object.fromEntries(snapshot.nodes.map((node) => [node.id, node.position])),
    edges: snapshot.edges.map((edge) => ({ id: edge.id, source: edge.source, target: edge.target })),
    n1DomPosition: {
      x: n1El ? Number(n1El.getAttribute('x')) : null,
      y: n1El ? Number(n1El.getAttribute('y')) : null,
    },
    marqueePresent: marqueeEl !== null,
    connectionPreviewTarget: connectionPreviewEl?.getAttribute('data-nodebraid-connection-target') ?? null,
    connectionPreviewX2: connectionPreviewEl ? Number(connectionPreviewEl.getAttribute('x2')) : null,
    capturedCount,
    diagnostics: diagnostics.map((event) => ({ name: event.name, attributes: event.attributes })),
  };
}

export function setAutoPanScenarioMode(nextMode: InteractionMode): void {
  if (!activeHarness) throw new Error('Auto-pan / axis-lock / box-selection scenario is not active.');
  activeHarness.mode.set(nextMode);
}

export async function waitForAutoPanViewportX(threshold: number, timeoutMs = 3000): Promise<boolean> {
  if (!activeHarness) throw new Error('Auto-pan / axis-lock / box-selection scenario is not active.');
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    if (activeHarness.session.getSnapshot().viewport.x <= threshold) {
      return true;
    }
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
  return false;
}

export async function waitAnimationFrames(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

export async function teardownAutoPanAxisLockBoxSelectionScenario(): Promise<void> {
  const current = activeHarness;
  activeHarness = undefined;
  if (!current) return;
  current.removeListeners();
  await current.host.dispose();
  current.target.remove();
}
