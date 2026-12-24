import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { historyPlugin, redoCommand, undoCommand } from '@nodebraid/plugin-history';
import { interactionPlugin } from '@nodebraid/plugin-interaction';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';
import type { SessionSnapshot } from '@nodebraid/session-api';

import { createSvgRenderer } from '../src';

const SVG_NS = 'http://www.w3.org/2000/svg';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function createTargetSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '640');
  svg.setAttribute('height', '400');
  svg.style.width = '640px';
  svg.style.height = '400px';
  svg.style.display = 'block';
  document.body.appendChild(svg);
  return svg;
}

function emptySession(edgeIds: readonly ReturnType<typeof edgeId>[] = []): SessionSnapshot {
  return {
    selection: { nodeIds: [], edgeIds },
    viewport: { x: 0, y: 0, zoom: 1 },
  };
}

async function testHandlesAndHitTestPriority(): Promise<void> {
  const svg = createTargetSvg();
  const kernel = createCanvasKernel();
  const a = nodeId('a');
  const b = nodeId('b');
  const c = nodeId('c');
  const e1 = edgeId('e1');
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'box', position: { x: 40, y: 100 }, size: { width: 80, height: 40 }, data: null });
    tx.nodes.add({ id: b, type: 'box', position: { x: 300, y: 100 }, size: { width: 80, height: 40 }, data: null });
    // Place node c so its target connection anchor is at (200, 120), colliding with waypoint 0.
    tx.nodes.add({ id: c, type: 'box', position: { x: 200, y: 100 }, size: { width: 80, height: 40 }, data: null });
    tx.edges.add({
      id: e1,
      type: 'flow',
      source: { nodeId: a },
      target: { nodeId: b },
      waypoints: [
        { x: 200, y: 120 },
        { x: 240, y: 200 },
      ],
      data: null,
    });
  });

  const renderer = createSvgRenderer({ target: svg, connectionAnchorHitTolerance: 10 });
  try {
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession(emptySession([]));

    // Unselected edge: no waypoint handles rendered and hitTest does not return edge-waypoint.
    assert(svg.querySelectorAll('.nodebraid-renderer-svg__edge-waypoint').length === 0, 'unselected has no waypoints');
    assert(
      svg.querySelectorAll('.nodebraid-renderer-svg__edge-waypoint-midpoint').length === 0,
      'unselected has no midpoints',
    );
    const unselectedHit = renderer.hitTest({ x: 240, y: 200 });
    assert(unselectedHit?.type !== 'edge-waypoint', 'unselected waypoint should not hit as edge-waypoint');

    // Select edge: renders 2 waypoint handles and 3 midpoint insert handles in interactionLayer.
    renderer.updateSession(emptySession([e1]));
    const wpEls = svg.querySelectorAll('.nodebraid-renderer-svg__edge-waypoint');
    const midEls = svg.querySelectorAll('.nodebraid-renderer-svg__edge-waypoint-midpoint');
    assert(wpEls.length === 2, `expected 2 waypoint handles, got ${wpEls.length}`);
    assert(midEls.length === 3, `expected 3 midpoint handles, got ${midEls.length}`);

    // Unobstructed waypoint 1 hits as edge-waypoint.
    const wp1Hit = renderer.hitTest({ x: 240, y: 200 });
    assert(wp1Hit?.type === 'edge-waypoint', `expected edge-waypoint hit, got ${wp1Hit?.type}`);
    assert(wp1Hit.edgeId === e1 && wp1Hit.index === 1, 'expected edgeId e1 and index 1');

    // Colliding waypoint 0 at (200, 120) ties with node c's target connection-anchor -> connection-anchor wins!
    const tieHit = renderer.hitTest({ x: 200, y: 120 });
    assert(
      tieHit?.type === 'connection-anchor' && tieHit.nodeId === c,
      `expected connection-anchor priority on tie, got ${JSON.stringify(tieHit)}`,
    );
  } finally {
    await renderer.dispose();
    svg.remove();
  }
}

async function testLivePreviewAndEndToEndCommit(): Promise<void> {
  const svg = createTargetSvg();
  const a = nodeId('a');
  const b = nodeId('b');
  const e1 = edgeId('e1');

  const host = createPluginHost();
  let kernel!: KernelService;
  let session!: SessionService;
  let commands!: CommandService;
  const probe = definePlugin({
    name: 'test.probe',
    requires: { kernel: kernelService, session: sessionService, commands: commandService },
    setup(ctx) {
      kernel = ctx.services.kernel;
      session = ctx.services.session;
      commands = ctx.services.commands;
    },
  });

  const installations = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    host.install(historyPlugin),
    host.install(portPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(createSvgRenderer), {
      target: svg,
      edges: { previewPath: 'straight', resolve: () => ({ path: 'straight' as const }) },
    }),
    host.install(interactionPlugin, { dragThreshold: 4, gridSnap: { enabled: true, step: 10 } }),
    host.install(probe),
  ];

  try {
    await Promise.all(installations.map((inst) => inst.whenActive()));
    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'box', position: { x: 40, y: 100 }, size: { width: 80, height: 40 }, data: null });
      tx.nodes.add({ id: b, type: 'box', position: { x: 300, y: 100 }, size: { width: 80, height: 40 }, data: null });
      tx.edges.add({
        id: e1,
        type: 'flow',
        source: { nodeId: a },
        target: { nodeId: b },
        waypoints: [{ x: 200, y: 160 }],
        data: null,
      });
    });
    session.setSelection({ nodeIds: [], edgeIds: [e1] });

    const rect = svg.getBoundingClientRect();
    const clientAt = (x: number, y: number) => ({ clientX: rect.left + x, clientY: rect.top + y });

    // Drag existing waypoint (200, 160) -> (218, 224) which snaps to (220, 220).
    svg.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 1,
        pointerType: 'mouse',
        button: 0,
        buttons: 1,
        ...clientAt(200, 160),
      }),
    );
    svg.dispatchEvent(
      new PointerEvent('pointermove', {
        bubbles: true,
        pointerId: 1,
        pointerType: 'mouse',
        button: -1,
        buttons: 1,
        ...clientAt(218, 224),
      }),
    );

    // Live preview updates DOM waypoint handle before pointerup without committing to Kernel.
    const liveHandle = svg.querySelector('.nodebraid-renderer-svg__edge-waypoint');
    assert(liveHandle?.getAttribute('cx') === '220', `expected live cx=220, got ${liveHandle?.getAttribute('cx')}`);
    assert(liveHandle?.getAttribute('cy') === '220', `expected live cy=220, got ${liveHandle?.getAttribute('cy')}`);
    assert(kernel.read().query.getEdge(e1)?.waypoints?.[0]?.x === 200, 'kernel should not commit during drag');

    svg.dispatchEvent(
      new PointerEvent('pointerup', {
        bubbles: true,
        pointerId: 1,
        pointerType: 'mouse',
        button: 0,
        buttons: 0,
        ...clientAt(218, 224),
      }),
    );
    await Promise.resolve();
    await Promise.resolve();

    assert(kernel.read().query.getEdge(e1)?.waypoints?.[0]?.x === 220, 'committed waypoint x should be 220');
    assert(kernel.read().query.getEdge(e1)?.waypoints?.[0]?.y === 220, 'committed waypoint y should be 220');

    // Double-click waypoint to delete and restore auto-routing (undefined).
    svg.dispatchEvent(
      new MouseEvent('dblclick', {
        bubbles: true,
        button: 0,
        ...clientAt(220, 220),
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
    assert(kernel.read().query.getEdge(e1)?.waypoints === undefined, 'double-click should clear last waypoint');
    assert(svg.querySelectorAll('.nodebraid-renderer-svg__edge-waypoint').length === 0, 'waypoint handle removed');

    // 1-step Undo restores (220, 220); second Undo restores (200, 160); Redo restores (220, 220).
    await commands.execute(undoCommand, undefined);
    assert(kernel.read().query.getEdge(e1)?.waypoints?.[0]?.x === 220, 'first undo restores 220');
    await commands.execute(undoCommand, undefined);
    assert(kernel.read().query.getEdge(e1)?.waypoints?.[0]?.x === 200, 'second undo restores 200');
    await commands.execute(redoCommand, undefined);
    assert(kernel.read().query.getEdge(e1)?.waypoints?.[0]?.x === 220, 'redo restores 220');
  } finally {
    await host.dispose();
    svg.remove();
  }
}

export async function runEdgeWaypointsCases(): Promise<readonly string[]> {
  await testHandlesAndHitTestPriority();
  await testLivePreviewAndEndToEndCommit();
  return ['handles-and-hit-test-priority', 'live-preview-and-end-to-end-commit'];
}
