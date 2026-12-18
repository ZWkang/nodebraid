import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin, portService, type PortService } from '@nodebraid/plugin-port';
import { createRendererPlugin, rendererService, type RendererService } from '@nodebraid/plugin-renderer';
import { sessionPlugin } from '@nodebraid/plugin-session';
import type { PortDefinition, PortSide, PortSnapshot } from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createSvgRenderer, type SvgEdgePath } from '../src';

const namespace = 'http://www.w3.org/2000/svg';

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

function createTarget(): SVGSVGElement {
  const target = document.createElementNS(namespace, 'svg');
  target.setAttribute('width', '600');
  target.setAttribute('height', '400');
  document.body.append(target);
  return target;
}

function sideNormal(side: PortSide): Readonly<{ x: number; y: number }> {
  switch (side) {
    case 'top':
      return { x: 0, y: -1 };
    case 'right':
      return { x: 1, y: 0 };
    case 'bottom':
      return { x: 0, y: 1 };
    case 'left':
      return { x: -1, y: 0 };
  }
}

function assertNormalDirection(
  actual: Readonly<{ x: number; y: number }>,
  expected: Readonly<{ x: number; y: number }>,
  label: string,
): void {
  const length = Math.hypot(actual.x, actual.y);
  check(length > 0, `${label}: expected non-zero tangent vector.`);
  const dot = (actual.x / length) * expected.x + (actual.y / length) * expected.y;
  check(
    dot > 0.99,
    `${label}: expected tangent (${expected.x}, ${expected.y}), got (${actual.x / length}, ${actual.y / length}).`,
  );
}

function assertArrowMatchesTargetSide(
  path: SVGPathElement,
  arrow: SVGPathElement,
  targetPoint: Readonly<{ x: number; y: number }>,
  targetSide: PortSide,
  label: string,
): void {
  const total = path.getTotalLength();
  check(Number.isFinite(total) && total > 0, `${label}: path must be finite and non-empty.`);
  const end = path.getPointAtLength(total);
  check(
    Math.abs(end.x - targetPoint.x) < 0.01 && Math.abs(end.y - targetPoint.y) < 0.01,
    `${label}: path end (${end.x}, ${end.y}) must match target port (${targetPoint.x}, ${targetPoint.y}).`,
  );
  const before = path.getPointAtLength(Math.max(0, total - 0.5));
  const tn = sideNormal(targetSide);
  const arrival = { x: -tn.x, y: -tn.y };
  assertNormalDirection({ x: end.x - before.x, y: end.y - before.y }, arrival, `${label} arrival tangent`);

  const arrowLength = arrow.getTotalLength();
  check(Number.isFinite(arrowLength) && arrowLength > 0, `${label}: arrow must be non-empty.`);
  const box = arrow.getBBox();
  check(
    end.x >= box.x - 0.01 &&
      end.x <= box.x + box.width + 0.01 &&
      end.y >= box.y - 0.01 &&
      end.y <= box.y + box.height + 0.01,
    `${label}: arrow bbox must attach at target port.`,
  );
  for (let index = 0; index <= 20; index += 1) {
    const sample = arrow.getPointAtLength((arrowLength * index) / 20);
    const trailing = (sample.x - end.x) * arrival.x + (sample.y - end.y) * arrival.y;
    check(trailing <= 0.01, `${label}: arrow body must trail target tip along target normal.`);
  }
}

async function fourSideGeometryAttributesAndHit(): Promise<void> {
  const target = createTarget();
  const renderer = createSvgRenderer({ target });
  const nodeA = nodeId('place-a');
  const nodeB = nodeId('place-b');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({
      id: nodeA,
      type: 'step',
      position: { x: 100, y: 100 },
      size: { width: 120, height: 80 },
      data: null,
    });
    tx.nodes.add({
      id: nodeB,
      type: 'step',
      position: { x: 320, y: 100 },
      size: { width: 120, height: 80 },
      data: null,
    });
  });
  try {
    const view = kernel.read();
    const reads = { side: 0, offset: 0, order: 0, label: 0 };
    const singleReadTopIn = Object.defineProperties(
      { id: 'top-in', role: 'target' as const },
      {
        side: {
          enumerable: true,
          get() {
            reads.side += 1;
            return reads.side === 1 ? ('top' as const) : ('invalid' as never);
          },
        },
        offset: {
          enumerable: true,
          get() {
            reads.offset += 1;
            return reads.offset === 1 ? undefined : 99;
          },
        },
        order: {
          enumerable: true,
          get() {
            reads.order += 1;
            return reads.order === 1 ? 1 : Number.NaN;
          },
        },
        label: {
          enumerable: true,
          get() {
            reads.label += 1;
            return reads.label === 1 ? 'Top In' : (42 as never);
          },
        },
      },
    ) as PortDefinition;
    const ports: PortSnapshot = {
      documentRevision: view.snapshot.revision,
      generation: 1,
      nodes: [
        {
          nodeId: nodeA,
          ports: [
            singleReadTopIn,
            {
              id: 'bot-a',
              role: 'source' as const,
              side: 'bottom' as const,
              offset: 0.25,
              order: 2,
              label: 'Branch A',
            },
            { id: 'bot-b', role: 'source' as const, side: 'bottom' as const, offset: 0.75, order: 3 },
            { id: 'left-out', role: 'source' as const, side: 'left' as const, order: 4 },
            { id: 'right-in', role: 'target' as const, side: 'right' as const, order: 5 },
          ],
        },
        {
          nodeId: nodeB,
          ports: [
            { id: 'branch-10', role: 'source' as const, side: 'bottom' as const, order: 1 },
            { id: 'branch-2', role: 'source' as const, side: 'bottom' as const, order: 2 },
            { id: 'legacy-in', role: 'target' as const },
            { id: 'legacy-out', role: 'source' as const },
          ],
        },
      ],
    };

    renderer.updateDocument({ type: 'reset', view, ports });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    check(
      reads.side === 1 && reads.offset === 1 && reads.order === 1 && reads.label === 1,
      `acceptPortSnapshot must read optional PortDefinition fields once: ${JSON.stringify(reads)}.`,
    );

    const expectedA: readonly {
      id: string;
      role: 'source' | 'target';
      side: PortSide;
      label: string | null;
      cx: number;
      cy: number;
    }[] = [
      { id: 'top-in', role: 'target', side: 'top', label: 'Top In', cx: 160, cy: 100 },
      { id: 'bot-a', role: 'source', side: 'bottom', label: 'Branch A', cx: 130, cy: 180 },
      { id: 'bot-b', role: 'source', side: 'bottom', label: null, cx: 190, cy: 180 },
      { id: 'left-out', role: 'source', side: 'left', label: null, cx: 100, cy: 140 },
      { id: 'right-in', role: 'target', side: 'right', label: null, cx: 220, cy: 140 },
    ];

    const renderedA = Array.from(target.querySelectorAll<SVGCircleElement>('[data-nodebraid-port-node-id="place-a"]'));
    check(
      renderedA.map((element) => element.getAttribute('data-nodebraid-port-id')).join(',') ===
        expectedA.map((item) => item.id).join(','),
      'Rendered SVG port order must match PortSnapshot order.',
    );

    for (const item of expectedA) {
      const element = target.querySelector<SVGCircleElement>(
        `[data-nodebraid-port-node-id="place-a"][data-nodebraid-port-id="${item.id}"]`,
      );
      check(element, `Expected port element ${item.id}.`);
      check(
        element.getAttribute('data-nodebraid-port-side') === item.side,
        `Expected side=${item.side} on ${item.id}.`,
      );
      check(
        element.getAttribute('data-nodebraid-port-label') === item.label,
        `Expected label=${String(item.label)} on ${item.id}.`,
      );
      check(Math.abs(Number(element.getAttribute('cx')) - item.cx) < 0.01, `Expected cx=${item.cx} on ${item.id}.`);
      check(Math.abs(Number(element.getAttribute('cy')) - item.cy) < 0.01, `Expected cy=${item.cy} on ${item.id}.`);
      const hit = renderer.hitTest({ x: item.cx, y: item.cy });
      check(
        hit?.type === 'port' && hit.nodeId === nodeA && hit.portId === item.id && hit.role === item.role,
        `Hit test must match 4-side port ${item.id}: got ${JSON.stringify(hit)}.`,
      );
    }

    // Evenly spaced bottom ports honor explicit order (branch-10 before branch-2), while omitted sides stay left/right.
    const branch10 = target.querySelector<SVGCircleElement>(
      '[data-nodebraid-port-node-id="place-b"][data-nodebraid-port-id="branch-10"]',
    );
    const branch2 = target.querySelector<SVGCircleElement>(
      '[data-nodebraid-port-node-id="place-b"][data-nodebraid-port-id="branch-2"]',
    );
    const legacyIn = target.querySelector<SVGCircleElement>(
      '[data-nodebraid-port-node-id="place-b"][data-nodebraid-port-id="legacy-in"]',
    );
    const legacyOut = target.querySelector<SVGCircleElement>(
      '[data-nodebraid-port-node-id="place-b"][data-nodebraid-port-id="legacy-out"]',
    );
    check(branch10 && branch2 && legacyIn && legacyOut, 'Expected node B port elements.');
    check(
      Math.abs(Number(branch10.getAttribute('cx')) - 360) < 0.01 &&
        Math.abs(Number(branch10.getAttribute('cy')) - 180) < 0.01,
      'branch-10 must be at 1/3 along bottom.',
    );
    check(
      Math.abs(Number(branch2.getAttribute('cx')) - 400) < 0.01 &&
        Math.abs(Number(branch2.getAttribute('cy')) - 180) < 0.01,
      'branch-2 must be at 2/3 along bottom.',
    );
    check(
      legacyIn.getAttribute('data-nodebraid-port-side') === 'left' &&
        Number(legacyIn.getAttribute('cx')) === 320 &&
        Number(legacyIn.getAttribute('cy')) === 140,
      'Legacy target port must stay left-centered.',
    );
    check(
      legacyOut.getAttribute('data-nodebraid-port-side') === 'right' &&
        Number(legacyOut.getAttribute('cx')) === 440 &&
        Number(legacyOut.getAttribute('cy')) === 140,
      'Legacy source port must stay right-centered.',
    );

    // Commit changing side and removing label updates reused port element attributes cleanly.
    const commit = kernel.transact((tx) => {
      const current = tx.query.getNode(nodeA)!;
      tx.nodes.replace(nodeA, { ...current, data: 'updated' });
    })!;
    const updatedPorts: PortSnapshot = Object.freeze({
      documentRevision: commit.after.snapshot.revision,
      generation: 2,
      nodes: Object.freeze([
        Object.freeze({
          nodeId: nodeA,
          ports: Object.freeze([
            Object.freeze({ id: 'top-in', role: 'target' as const, side: 'left' as const, order: 1 }),
            Object.freeze({
              id: 'bot-a',
              role: 'source' as const,
              side: 'right' as const,
              offset: 0.5,
              order: 2,
              label: 'Moved',
            }),
          ]),
        }),
      ]),
    });
    const topInBefore = target.querySelector(
      '[data-nodebraid-port-node-id="place-a"][data-nodebraid-port-id="top-in"]',
    );
    renderer.updateDocument({ type: 'commit', commit, ports: updatedPorts });
    const topInAfter = target.querySelector('[data-nodebraid-port-node-id="place-a"][data-nodebraid-port-id="top-in"]');
    check(topInAfter === topInBefore, 'Commit should reuse existing port element.');
    check(
      topInAfter?.getAttribute('data-nodebraid-port-side') === 'left',
      'Updated side attribute must sync on commit.',
    );
    check(
      topInAfter?.getAttribute('data-nodebraid-port-label') === null,
      'Removed label attribute must clear on commit.',
    );
    const botAAfter = target.querySelector('[data-nodebraid-port-node-id="place-a"][data-nodebraid-port-id="bot-a"]');
    check(
      botAAfter?.getAttribute('data-nodebraid-port-side') === 'right' &&
        botAAfter?.getAttribute('data-nodebraid-port-label') === 'Moved',
      'Updated port side and label must sync on commit.',
    );

    // Invalid PortSnapshot metadata rejects cleanly without corrupting accepted DOM.
    const acceptedHtml = target.innerHTML;
    const invalidPortCases: readonly unknown[] = [
      [{ id: 'p', role: 'source', side: 'middle' }],
      [{ id: 'p', role: 'source', offset: 1.2 }],
      [{ id: 'p', role: 'source', order: Number.NaN }],
      [{ id: 'p', role: 'source', label: 123 }],
      [
        { id: 'a', role: 'source', order: 2 },
        { id: 'b', role: 'source', order: 1 },
      ],
      [
        { id: 'dup', role: 'source', order: 1 },
        { id: 'dup', role: 'source', order: 2 },
      ],
    ];
    for (const badPorts of invalidPortCases) {
      let caught: unknown;
      try {
        renderer.updateDocument({
          type: 'reset',
          view: kernel.read(),
          ports: {
            documentRevision: kernel.read().snapshot.revision,
            generation: 3,
            nodes: [{ nodeId: nodeA, ports: badPorts as PortDefinition[] }],
          },
        });
      } catch (error) {
        caught = error;
      }
      check(
        caught instanceof RendererError &&
          caught.code === 'INVALID_DOCUMENT_UPDATE' &&
          caught.details?.issue === 'INVALID_PORT_DEFINITION',
        `Expected INVALID_PORT_DEFINITION for ${JSON.stringify(badPorts)}, got ${String(caught)}.`,
      );
      check(target.innerHTML === acceptedHtml, 'Rejected PortSnapshot must preserve accepted DOM.');
    }
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

async function fourSideRoutedEdgesAndPreviews(kind: SvgEdgePath): Promise<void> {
  const target = createTarget();
  const renderer = createSvgRenderer({
    target,
    edges: {
      previewPath: kind,
      resolve: (edge) => ({ path: kind, label: edge.type }),
    },
  });
  const nodeA = nodeId('route-a');
  const nodeB = nodeId('route-b');
  const eTB = edgeId('e-tb');
  const eTBParallel = edgeId('e-tb-parallel');
  const eTBReversed = edgeId('e-tb-reversed');
  const eBT = edgeId('e-bt');
  const eRL = edgeId('e-rl');
  const ePerp = edgeId('e-perp');
  const eSame = edgeId('e-same');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({
      id: nodeA,
      type: 'step',
      position: { x: 120, y: 40 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.nodes.add({
      id: nodeB,
      type: 'step',
      position: { x: 320, y: 220 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.edges.add({
      id: eTB,
      type: 'tb-1',
      source: { nodeId: nodeA, portId: 'a-bot' },
      target: { nodeId: nodeB, portId: 'b-top' },
      data: null,
    });
    tx.edges.add({
      id: eTBParallel,
      type: 'tb-2',
      source: { nodeId: nodeA, portId: 'a-bot' },
      target: { nodeId: nodeB, portId: 'b-top' },
      data: null,
    });
    tx.edges.add({
      id: eTBReversed,
      type: 'tb-rev',
      source: { nodeId: nodeB, portId: 'b-bot-out' },
      target: { nodeId: nodeA, portId: 'a-top-in' },
      data: null,
    });
    tx.edges.add({
      id: eBT,
      type: 'bt',
      source: { nodeId: nodeB, portId: 'b-top-out' },
      target: { nodeId: nodeA, portId: 'a-bot-in' },
      data: null,
    });
    tx.edges.add({
      id: eRL,
      type: 'rl',
      source: { nodeId: nodeB, portId: 'b-left-out' },
      target: { nodeId: nodeA, portId: 'a-right-in' },
      data: null,
    });
    tx.edges.add({
      id: ePerp,
      type: 'perp',
      source: { nodeId: nodeA, portId: 'a-bot-perp' },
      target: { nodeId: nodeB, portId: 'b-left-in' },
      data: null,
    });
    tx.edges.add({
      id: eSame,
      type: 'same',
      source: { nodeId: nodeA, portId: 'a-right-out' },
      target: { nodeId: nodeB, portId: 'b-right-in' },
      data: null,
    });
  });
  try {
    const view = kernel.read();
    const ports: PortSnapshot = Object.freeze({
      documentRevision: view.snapshot.revision,
      generation: 1,
      nodes: Object.freeze([
        Object.freeze({
          nodeId: nodeA,
          ports: Object.freeze([
            Object.freeze({ id: 'a-bot', role: 'source' as const, side: 'bottom' as const, offset: 0.3, order: 1 }),
            Object.freeze({ id: 'a-bot-in', role: 'target' as const, side: 'bottom' as const, offset: 0.6, order: 2 }),
            Object.freeze({
              id: 'a-bot-perp',
              role: 'source' as const,
              side: 'bottom' as const,
              offset: 0.8,
              order: 3,
            }),
            Object.freeze({ id: 'a-right-in', role: 'target' as const, side: 'right' as const, offset: 0.3, order: 4 }),
            Object.freeze({
              id: 'a-right-out',
              role: 'source' as const,
              side: 'right' as const,
              offset: 0.7,
              order: 5,
            }),
            Object.freeze({ id: 'a-top-in', role: 'target' as const, side: 'top' as const, offset: 0.5, order: 6 }),
          ]),
        }),
        Object.freeze({
          nodeId: nodeB,
          ports: Object.freeze([
            Object.freeze({ id: 'b-top', role: 'target' as const, side: 'top' as const, offset: 0.3, order: 1 }),
            Object.freeze({ id: 'b-top-out', role: 'source' as const, side: 'top' as const, offset: 0.7, order: 2 }),
            Object.freeze({ id: 'b-left-out', role: 'source' as const, side: 'left' as const, offset: 0.3, order: 3 }),
            Object.freeze({ id: 'b-left-in', role: 'target' as const, side: 'left' as const, offset: 0.7, order: 4 }),
            Object.freeze({ id: 'b-right-in', role: 'target' as const, side: 'right' as const, offset: 0.5, order: 5 }),
            Object.freeze({ id: 'b-bot-out', role: 'source' as const, side: 'bottom' as const, offset: 0.5, order: 6 }),
          ]),
        }),
      ]),
    });

    renderer.updateDocument({ type: 'reset', view, ports });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    const edgeChecks: readonly {
      id: string;
      sourcePort: [string, string, PortSide];
      targetPort: [string, string, PortSide];
    }[] = [
      { id: eTB, sourcePort: ['route-a', 'a-bot', 'bottom'], targetPort: ['route-b', 'b-top', 'top'] },
      { id: eTBParallel, sourcePort: ['route-a', 'a-bot', 'bottom'], targetPort: ['route-b', 'b-top', 'top'] },
      { id: eTBReversed, sourcePort: ['route-b', 'b-bot-out', 'bottom'], targetPort: ['route-a', 'a-top-in', 'top'] },
      { id: eBT, sourcePort: ['route-b', 'b-top-out', 'top'], targetPort: ['route-a', 'a-bot-in', 'bottom'] },
      { id: eRL, sourcePort: ['route-b', 'b-left-out', 'left'], targetPort: ['route-a', 'a-right-in', 'right'] },
      { id: ePerp, sourcePort: ['route-a', 'a-bot-perp', 'bottom'], targetPort: ['route-b', 'b-left-in', 'left'] },
      { id: eSame, sourcePort: ['route-a', 'a-right-out', 'right'], targetPort: ['route-b', 'b-right-in', 'right'] },
    ];

    for (const item of edgeChecks) {
      const edgeEl = target.querySelector<SVGGElement>(`[data-nodebraid-edge-id="${item.id}"]`);
      const path = edgeEl?.querySelector<SVGPathElement>(`[data-nodebraid-edge-path="${kind}"]`);
      const arrow = edgeEl?.querySelector<SVGPathElement>('[data-nodebraid-edge-arrow]');
      check(edgeEl && path && arrow, `${kind} ${item.id}: missing path or arrow.`);
      const sourceEl = target.querySelector<SVGCircleElement>(
        `[data-nodebraid-port-node-id="${item.sourcePort[0]}"][data-nodebraid-port-id="${item.sourcePort[1]}"]`,
      )!;
      const targetEl = target.querySelector<SVGCircleElement>(
        `[data-nodebraid-port-node-id="${item.targetPort[0]}"][data-nodebraid-port-id="${item.targetPort[1]}"]`,
      )!;
      const sourcePt = { x: Number(sourceEl.getAttribute('cx')), y: Number(sourceEl.getAttribute('cy')) };
      const targetPt = { x: Number(targetEl.getAttribute('cx')), y: Number(targetEl.getAttribute('cy')) };

      const start = path.getPointAtLength(0);
      const afterStart = path.getPointAtLength(0.5);
      check(
        Math.abs(start.x - sourcePt.x) < 0.01 && Math.abs(start.y - sourcePt.y) < 0.01,
        `${kind} ${item.id}: path must start at source port.`,
      );
      assertNormalDirection(
        { x: afterStart.x - start.x, y: afterStart.y - start.y },
        sideNormal(item.sourcePort[2]),
        `${kind} ${item.id} exit tangent`,
      );
      assertArrowMatchesTargetSide(path, arrow, targetPt, item.targetPort[2], `${kind} ${item.id}`);

      const midpoint = path.getPointAtLength(path.getTotalLength() / 2);
      const hit = renderer.hitTest({ x: midpoint.x, y: midpoint.y });
      check(
        hit?.type === 'edge' && hit.edgeId === item.id,
        `${kind} ${item.id}: midpoint hit test must match edge (got ${JSON.stringify(hit)}).`,
      );
    }

    // Parallel TB edges must have distinct paths.
    const tb1D = target
      .querySelector(`[data-nodebraid-edge-id="${eTB}"] [data-nodebraid-edge-path]`)
      ?.getAttribute('d');
    const tb2D = target
      .querySelector(`[data-nodebraid-edge-id="${eTBParallel}"] [data-nodebraid-edge-path]`)
      ?.getAttribute('d');
    check(tb1D && tb2D && tb1D !== tb2D, `${kind}: parallel TB edges must separate into distinct lanes.`);

    // Connection preview from bottom port: unattached (arrow points down) and snapped to left target (arrow points right).
    renderer.updateInteraction({
      type: 'connection-preview',
      source: { nodeId: nodeA, portId: 'a-bot', role: 'source' },
      pointerWorldPoint: { x: 180, y: 200 },
      target: { type: 'none' },
    });
    const freePreview = target.querySelector<SVGGElement>('[data-nodebraid-connection-preview]');
    const freePath = freePreview?.querySelector<SVGPathElement>('[data-nodebraid-edge-path]');
    const freeArrow = freePreview?.querySelector<SVGPathElement>('[data-nodebraid-edge-arrow]');
    check(freePath && freeArrow, `${kind}: expected free bottom preview path and arrow.`);
    assertNormalDirection(
      {
        x: freePath.getPointAtLength(0.5).x - freePath.getPointAtLength(0).x,
        y: freePath.getPointAtLength(0.5).y - freePath.getPointAtLength(0).y,
      },
      sideNormal('bottom'),
      `${kind} free bottom preview exit`,
    );
    assertArrowMatchesTargetSide(freePath, freeArrow, { x: 180, y: 200 }, 'top', `${kind} free bottom preview`);

    renderer.updateInteraction({
      type: 'connection-preview',
      source: { nodeId: nodeA, portId: 'a-bot', role: 'source' },
      pointerWorldPoint: { x: 320, y: 262 },
      target: { type: 'valid', anchor: { nodeId: nodeB, portId: 'b-left-in', role: 'target' } },
    });
    const snappedPath = target.querySelector<SVGPathElement>(
      '[data-nodebraid-connection-preview] [data-nodebraid-edge-path]',
    );
    const snappedArrow = target.querySelector<SVGPathElement>(
      '[data-nodebraid-connection-preview] [data-nodebraid-edge-arrow]',
    );
    check(snappedPath && snappedArrow, `${kind}: expected snapped preview path and arrow.`);
    assertArrowMatchesTargetSide(
      snappedPath,
      snappedArrow,
      { x: 320, y: 262 },
      'left',
      `${kind} snapped bottom->left preview`,
    );

    // Edge reconnection preview from fixed top target port with free source pointer arrives downward into top port.
    renderer.updateInteraction({
      type: 'edge-reconnection',
      edgeId: eTB,
      endpoint: 'source',
      fixedAnchor: { nodeId: nodeB, portId: 'b-top', role: 'target' },
      pointerWorldPoint: { x: 160, y: 120 },
      target: { type: 'none' },
    });
    const reconnectPath = target.querySelector<SVGPathElement>(
      '[data-nodebraid-connection-preview] [data-nodebraid-edge-path]',
    );
    const reconnectArrow = target.querySelector<SVGPathElement>(
      '[data-nodebraid-connection-preview] [data-nodebraid-edge-arrow]',
    );
    check(reconnectPath && reconnectArrow, `${kind}: expected reconnection preview path and arrow.`);
    assertArrowMatchesTargetSide(
      reconnectPath,
      reconnectArrow,
      { x: 350, y: 220 },
      'top',
      `${kind} reconnect fixed top target`,
    );
    renderer.updateInteraction(null);
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

async function portServiceInvalidateLiveSync(): Promise<void> {
  const target = createTarget();
  const host = createPluginHost();
  let kernel!: KernelService;
  let ports!: PortService;
  let renderer!: RendererService;
  let direction: 'LR' | 'TB' = 'LR';

  const nodeA = nodeId('sync-a');
  const nodeB = nodeId('sync-b');
  const link = edgeId('sync-edge');

  const installs = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(sessionPlugin),
    host.install(
      createRendererPlugin(() =>
        createSvgRenderer({
          target,
          edges: {
            previewPath: 'orthogonal',
            resolve: () => ({ path: 'orthogonal' }),
          },
        }),
      ),
    ),
    host.install(
      definePlugin({
        requires: { kernel: kernelService, ports: portService, renderer: rendererService },
        setup(context) {
          kernel = context.services.kernel;
          ports = context.services.ports;
          renderer = context.services.renderer;
        },
      }),
    ),
  ];

  try {
    await Promise.all(installs.map((installation) => installation.whenActive()));
    ports.register({
      id: 'direction-aware-ports',
      definePorts() {
        return direction === 'LR'
          ? [
              { id: 'in', role: 'target', side: 'left', label: 'LR In' },
              { id: 'out', role: 'source', side: 'right', label: 'LR Out' },
            ]
          : [
              { id: 'in', role: 'target', side: 'top', label: 'TB In' },
              { id: 'out', role: 'source', side: 'bottom', label: 'TB Out' },
            ];
      },
    });

    kernel.transact((tx) => {
      tx.nodes.add({
        id: nodeA,
        type: 'step',
        position: { x: 60, y: 40 },
        size: { width: 100, height: 60 },
        data: null,
      });
      tx.nodes.add({
        id: nodeB,
        type: 'step',
        position: { x: 240, y: 180 },
        size: { width: 100, height: 60 },
        data: null,
      });
      tx.edges.add({
        id: link,
        type: 'flow',
        source: { nodeId: nodeA, portId: 'out' },
        target: { nodeId: nodeB, portId: 'in' },
        data: null,
      });
    });

    const revisionBefore = kernel.read().snapshot.revision;
    const outLR = target.querySelector<SVGCircleElement>(
      '[data-nodebraid-port-node-id="sync-a"][data-nodebraid-port-id="out"]',
    );
    const inLR = target.querySelector<SVGCircleElement>(
      '[data-nodebraid-port-node-id="sync-b"][data-nodebraid-port-id="in"]',
    );
    check(
      outLR?.getAttribute('data-nodebraid-port-side') === 'right' &&
        Number(outLR.getAttribute('cx')) === 160 &&
        Number(outLR.getAttribute('cy')) === 70,
      'Initial LR source port must be on right.',
    );
    check(
      inLR?.getAttribute('data-nodebraid-port-side') === 'left' &&
        Number(inLR.getAttribute('cx')) === 240 &&
        Number(inLR.getAttribute('cy')) === 210,
      'Initial LR target port must be on left.',
    );

    // Flip external schema direction and trigger live refresh via ports.invalidate() with zero Document commits.
    direction = 'TB';
    ports.invalidate();

    check(
      kernel.read().snapshot.revision === revisionBefore,
      'ports.invalidate() must not commit a Document revision.',
    );
    const outTB = target.querySelector<SVGCircleElement>(
      '[data-nodebraid-port-node-id="sync-a"][data-nodebraid-port-id="out"]',
    );
    const inTB = target.querySelector<SVGCircleElement>(
      '[data-nodebraid-port-node-id="sync-b"][data-nodebraid-port-id="in"]',
    );
    check(
      outTB?.getAttribute('data-nodebraid-port-side') === 'bottom' &&
        outTB?.getAttribute('data-nodebraid-port-label') === 'TB Out' &&
        Number(outTB.getAttribute('cx')) === 110 &&
        Number(outTB.getAttribute('cy')) === 100,
      'After invalidate(), source port must move to bottom boundary with TB label.',
    );
    check(
      inTB?.getAttribute('data-nodebraid-port-side') === 'top' &&
        inTB?.getAttribute('data-nodebraid-port-label') === 'TB In' &&
        Number(inTB.getAttribute('cx')) === 290 &&
        Number(inTB.getAttribute('cy')) === 180,
      'After invalidate(), target port must move to top boundary with TB label.',
    );

    const path = target.querySelector<SVGPathElement>(
      '[data-nodebraid-edge-id="sync-edge"] [data-nodebraid-edge-path]',
    );
    const arrow = target.querySelector<SVGPathElement>(
      '[data-nodebraid-edge-id="sync-edge"] [data-nodebraid-edge-arrow]',
    );
    check(path && arrow, 'Expected synced TB edge path and arrow.');
    assertNormalDirection(
      {
        x: path.getPointAtLength(0.5).x - path.getPointAtLength(0).x,
        y: path.getPointAtLength(0.5).y - path.getPointAtLength(0).y,
      },
      sideNormal('bottom'),
      'synced TB edge exit',
    );
    assertArrowMatchesTargetSide(path, arrow, { x: 290, y: 180 }, 'top', 'synced TB edge');

    const newOutHit = renderer.hitTest({ x: 110, y: 100 });
    check(
      newOutHit?.type === 'port' && newOutHit.nodeId === nodeA && newOutHit.portId === 'out',
      'Hit test must hit moved bottom port after invalidate().',
    );
    const oldOutHit = renderer.hitTest({ x: 160, y: 70 });
    check(oldOutHit?.type !== 'port', 'Old right port location must no longer hit a port after invalidate().');
  } finally {
    await host.dispose();
    target.remove();
  }
}

async function alignedSameSideExactPerpendicularAndNarrowTB(): Promise<void> {
  // 1. Aligned same-side parallel edges (horizontal right->right and vertical bottom->bottom) for orthogonal and bezier.
  for (const kind of ['orthogonal', 'bezier'] as const) {
    // Horizontal aligned: source (100, 130) -> target (300, 130), both on 'right'.
    {
      const target = createTarget();
      const renderer = createSvgRenderer({
        target,
        edges: { previewPath: kind, resolve: () => ({ path: kind }) },
      });
      const nodeA = nodeId('align-h-a');
      const nodeB = nodeId('align-h-b');
      const e1 = edgeId('align-h-1');
      const e2 = edgeId('align-h-2');
      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        tx.nodes.add({
          id: nodeA,
          type: 'step',
          position: { x: 20, y: 100 },
          size: { width: 80, height: 60 },
          data: null,
        });
        tx.nodes.add({
          id: nodeB,
          type: 'step',
          position: { x: 220, y: 100 },
          size: { width: 80, height: 60 },
          data: null,
        });
        tx.edges.add({
          id: e1,
          type: 'same',
          source: { nodeId: nodeA, portId: 'out' },
          target: { nodeId: nodeB, portId: 'in' },
          data: null,
        });
        tx.edges.add({
          id: e2,
          type: 'same',
          source: { nodeId: nodeA, portId: 'out' },
          target: { nodeId: nodeB, portId: 'in' },
          data: null,
        });
      });
      try {
        const view = kernel.read();
        const ports: PortSnapshot = Object.freeze({
          documentRevision: view.snapshot.revision,
          generation: 1,
          nodes: Object.freeze([
            Object.freeze({
              nodeId: nodeA,
              ports: Object.freeze([Object.freeze({ id: 'out', role: 'source', side: 'right' })]),
            }),
            Object.freeze({
              nodeId: nodeB,
              ports: Object.freeze([Object.freeze({ id: 'in', role: 'target', side: 'right' })]),
            }),
          ]),
        });
        renderer.updateDocument({ type: 'reset', view, ports });
        renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
        for (const id of [e1, e2]) {
          const path = target.querySelector<SVGPathElement>(
            `[data-nodebraid-edge-id="${id}"] [data-nodebraid-edge-path]`,
          );
          const arrow = target.querySelector<SVGPathElement>(
            `[data-nodebraid-edge-id="${id}"] [data-nodebraid-edge-arrow]`,
          );
          check(path && arrow, `${kind} ${id}: expected path and arrow.`);
          check(path.getBBox().height > 20, `${kind} ${id}: aligned horizontal same-side edge must not collapse flat.`);
          const p0 = path.getPointAtLength(0);
          const p1 = path.getPointAtLength(0.5);
          assertNormalDirection({ x: p1.x - p0.x, y: p1.y - p0.y }, sideNormal('right'), `${kind} ${id} exit`);
          assertArrowMatchesTargetSide(path, arrow, { x: 300, y: 130 }, 'right', `${kind} ${id}`);
          const mid = path.getPointAtLength(path.getTotalLength() / 2);
          const hit = renderer.hitTest({ x: mid.x, y: mid.y });
          check(
            hit?.type === 'edge' && hit.edgeId === id,
            `${kind} ${id}: aligned parallel same-side lane must be independently hittable (got ${JSON.stringify(hit)}).`,
          );
        }
      } finally {
        await renderer.dispose();
        target.remove();
      }
    }

    // Vertical aligned: source (180, 80) -> target (180, 260), both on 'bottom'.
    {
      const target = createTarget();
      const renderer = createSvgRenderer({
        target,
        edges: { previewPath: kind, resolve: () => ({ path: kind }) },
      });
      const nodeA = nodeId('align-v-a');
      const nodeB = nodeId('align-v-b');
      const e1 = edgeId('align-v-1');
      const e2 = edgeId('align-v-2');
      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        tx.nodes.add({
          id: nodeA,
          type: 'step',
          position: { x: 140, y: 20 },
          size: { width: 80, height: 60 },
          data: null,
        });
        tx.nodes.add({
          id: nodeB,
          type: 'step',
          position: { x: 140, y: 200 },
          size: { width: 80, height: 60 },
          data: null,
        });
        tx.edges.add({
          id: e1,
          type: 'same',
          source: { nodeId: nodeA, portId: 'out' },
          target: { nodeId: nodeB, portId: 'in' },
          data: null,
        });
        tx.edges.add({
          id: e2,
          type: 'same',
          source: { nodeId: nodeA, portId: 'out' },
          target: { nodeId: nodeB, portId: 'in' },
          data: null,
        });
      });
      try {
        const view = kernel.read();
        const ports: PortSnapshot = Object.freeze({
          documentRevision: view.snapshot.revision,
          generation: 1,
          nodes: Object.freeze([
            Object.freeze({
              nodeId: nodeA,
              ports: Object.freeze([Object.freeze({ id: 'out', role: 'source', side: 'bottom' })]),
            }),
            Object.freeze({
              nodeId: nodeB,
              ports: Object.freeze([Object.freeze({ id: 'in', role: 'target', side: 'bottom' })]),
            }),
          ]),
        });
        renderer.updateDocument({ type: 'reset', view, ports });
        renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
        for (const id of [e1, e2]) {
          const path = target.querySelector<SVGPathElement>(
            `[data-nodebraid-edge-id="${id}"] [data-nodebraid-edge-path]`,
          );
          const arrow = target.querySelector<SVGPathElement>(
            `[data-nodebraid-edge-id="${id}"] [data-nodebraid-edge-arrow]`,
          );
          check(path && arrow, `${kind} ${id}: expected path and arrow.`);
          check(path.getBBox().width > 20, `${kind} ${id}: aligned vertical same-side edge must not collapse flat.`);
          const p0 = path.getPointAtLength(0);
          const p1 = path.getPointAtLength(0.5);
          assertNormalDirection({ x: p1.x - p0.x, y: p1.y - p0.y }, sideNormal('bottom'), `${kind} ${id} exit`);
          assertArrowMatchesTargetSide(path, arrow, { x: 180, y: 260 }, 'bottom', `${kind} ${id}`);
          const mid = path.getPointAtLength(path.getTotalLength() / 2);
          const hit = renderer.hitTest({ x: mid.x, y: mid.y });
          check(
            hit?.type === 'edge' && hit.edgeId === id,
            `${kind} ${id}: aligned vertical parallel same-side lane must be independently hittable (got ${JSON.stringify(hit)}).`,
          );
        }
      } finally {
        await renderer.dispose();
        target.remove();
      }
    }
  }

  // 2. Exact-turn perpendicular orthogonal routing: single sStub.x === target.x AND parallel dx=24, dy=24.
  {
    const target = createTarget();
    const renderer = createSvgRenderer({
      target,
      edges: { previewPath: 'orthogonal', resolve: () => ({ path: 'orthogonal' }) },
    });
    const singleA = nodeId('perp-s-a');
    const singleB = nodeId('perp-s-b');
    const parA = nodeId('perp-p-a');
    const parB = nodeId('perp-p-b');
    const eSingle = edgeId('perp-exact-single');
    const ePar1 = edgeId('perp-par-1');
    const ePar2 = edgeId('perp-par-2');
    const kernel = createCanvasKernel();
    kernel.transact((tx) => {
      // Single: source right (100, 200) -> target top (124, 100)
      tx.nodes.add({
        id: singleA,
        type: 'step',
        position: { x: 20, y: 170 },
        size: { width: 80, height: 60 },
        data: null,
      });
      tx.nodes.add({
        id: singleB,
        type: 'step',
        position: { x: 84, y: 100 },
        size: { width: 80, height: 60 },
        data: null,
      });
      // Parallel: source right (300, 100) -> target top (324, 124)
      tx.nodes.add({
        id: parA,
        type: 'step',
        position: { x: 220, y: 70 },
        size: { width: 80, height: 60 },
        data: null,
      });
      tx.nodes.add({
        id: parB,
        type: 'step',
        position: { x: 284, y: 124 },
        size: { width: 80, height: 60 },
        data: null,
      });
      tx.edges.add({
        id: eSingle,
        type: 'p',
        source: { nodeId: singleA, portId: 'out' },
        target: { nodeId: singleB, portId: 'in' },
        data: null,
      });
      tx.edges.add({
        id: ePar1,
        type: 'p',
        source: { nodeId: parA, portId: 'out' },
        target: { nodeId: parB, portId: 'in' },
        data: null,
      });
      tx.edges.add({
        id: ePar2,
        type: 'p',
        source: { nodeId: parA, portId: 'out' },
        target: { nodeId: parB, portId: 'in' },
        data: null,
      });
    });
    try {
      const view = kernel.read();
      const ports: PortSnapshot = Object.freeze({
        documentRevision: view.snapshot.revision,
        generation: 1,
        nodes: Object.freeze(
          [
            Object.freeze({
              nodeId: parA,
              ports: Object.freeze([Object.freeze({ id: 'out', role: 'source', side: 'right' })]),
            }),
            Object.freeze({
              nodeId: parB,
              ports: Object.freeze([Object.freeze({ id: 'in', role: 'target', side: 'top' })]),
            }),
            Object.freeze({
              nodeId: singleA,
              ports: Object.freeze([Object.freeze({ id: 'out', role: 'source', side: 'right' })]),
            }),
            Object.freeze({
              nodeId: singleB,
              ports: Object.freeze([Object.freeze({ id: 'in', role: 'target', side: 'top' })]),
            }),
          ].sort((a, b) => (a.nodeId < b.nodeId ? -1 : 1)),
        ),
      });
      renderer.updateDocument({ type: 'reset', view, ports });
      renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

      const singlePath = target.querySelector<SVGPathElement>(
        '[data-nodebraid-edge-id="perp-exact-single"] [data-nodebraid-edge-path]',
      );
      const singleArrow = target.querySelector<SVGPathElement>(
        '[data-nodebraid-edge-id="perp-exact-single"] [data-nodebraid-edge-arrow]',
      );
      check(singlePath && singleArrow, 'Expected exact-turn single perpendicular path and arrow.');
      assertNormalDirection(
        {
          x: singlePath.getPointAtLength(0.5).x - singlePath.getPointAtLength(0).x,
          y: singlePath.getPointAtLength(0.5).y - singlePath.getPointAtLength(0).y,
        },
        sideNormal('right'),
        'perp-exact-single exit',
      );
      assertArrowMatchesTargetSide(singlePath, singleArrow, { x: 124, y: 100 }, 'top', 'perp-exact-single');
      const total = singlePath.getTotalLength();
      for (let step = 1; step <= 9; step += 1) {
        const pt = singlePath.getPointAtLength((total * step) / 10);
        check(
          Math.hypot(pt.x - 124, pt.y - 100) > 1,
          `perp-exact-single must not fold through target (124, 100) at ${step * 10}% (got ${pt.x}, ${pt.y}).`,
        );
      }

      for (const id of [ePar1, ePar2]) {
        const path = target.querySelector<SVGPathElement>(
          `[data-nodebraid-edge-id="${id}"] [data-nodebraid-edge-path]`,
        );
        const arrow = target.querySelector<SVGPathElement>(
          `[data-nodebraid-edge-id="${id}"] [data-nodebraid-edge-arrow]`,
        );
        check(path && arrow, `Expected ${id} path and arrow.`);
        assertNormalDirection(
          {
            x: path.getPointAtLength(0.5).x - path.getPointAtLength(0).x,
            y: path.getPointAtLength(0.5).y - path.getPointAtLength(0).y,
          },
          sideNormal('right'),
          `${id} exit`,
        );
        assertArrowMatchesTargetSide(path, arrow, { x: 324, y: 124 }, 'top', id);
        const mid = path.getPointAtLength(path.getTotalLength() / 2);
        const hit = renderer.hitTest({ x: mid.x, y: mid.y });
        check(
          hit?.type === 'edge' && hit.edgeId === id,
          `${id}: parallel exact-turn perpendicular lane must be independently hittable (got ${JSON.stringify(hit)}).`,
        );
      }
    } finally {
      await renderer.dispose();
      target.remove();
    }
  }

  // 3. Narrow-gap (forwardSpan <= 48) parallel TB and BT orthogonal edges exercising separateTurns + bounds.left.
  {
    const target = createTarget();
    const renderer = createSvgRenderer({
      target,
      edges: { previewPath: 'orthogonal', resolve: () => ({ path: 'orthogonal' }) },
    });
    const nodeA = nodeId('narrow-a');
    const nodeB = nodeId('narrow-b');
    const nodeC = nodeId('narrow-c');
    const nodeD = nodeId('narrow-d');
    const tb1 = edgeId('tb-narrow-1');
    const tb2 = edgeId('tb-narrow-2');
    const bt1 = edgeId('bt-narrow-1');
    const bt2 = edgeId('bt-narrow-2');
    const kernel = createCanvasKernel();
    kernel.transact((tx) => {
      tx.nodes.add({
        id: nodeA,
        type: 'step',
        position: { x: 140, y: 40 },
        size: { width: 100, height: 60 },
        data: null,
      });
      tx.nodes.add({
        id: nodeB,
        type: 'step',
        position: { x: 140, y: 120 },
        size: { width: 100, height: 60 },
        data: null,
      });
      tx.nodes.add({
        id: nodeC,
        type: 'step',
        position: { x: 400, y: 40 },
        size: { width: 100, height: 60 },
        data: null,
      });
      tx.nodes.add({
        id: nodeD,
        type: 'step',
        position: { x: 400, y: 120 },
        size: { width: 100, height: 60 },
        data: null,
      });
      tx.edges.add({
        id: tb1,
        type: 'tb',
        source: { nodeId: nodeA, portId: 'bot-out' },
        target: { nodeId: nodeB, portId: 'top-in' },
        data: null,
      });
      tx.edges.add({
        id: tb2,
        type: 'tb',
        source: { nodeId: nodeA, portId: 'bot-out' },
        target: { nodeId: nodeB, portId: 'top-in' },
        data: null,
      });
      tx.edges.add({
        id: bt1,
        type: 'bt',
        source: { nodeId: nodeD, portId: 'top-out' },
        target: { nodeId: nodeC, portId: 'bot-in' },
        data: null,
      });
      tx.edges.add({
        id: bt2,
        type: 'bt',
        source: { nodeId: nodeD, portId: 'top-out' },
        target: { nodeId: nodeC, portId: 'bot-in' },
        data: null,
      });
    });
    try {
      const view = kernel.read();
      const ports: PortSnapshot = Object.freeze({
        documentRevision: view.snapshot.revision,
        generation: 1,
        nodes: Object.freeze([
          Object.freeze({
            nodeId: nodeA,
            ports: Object.freeze([Object.freeze({ id: 'bot-out', role: 'source', side: 'bottom' })]),
          }),
          Object.freeze({
            nodeId: nodeB,
            ports: Object.freeze([Object.freeze({ id: 'top-in', role: 'target', side: 'top' })]),
          }),
          Object.freeze({
            nodeId: nodeC,
            ports: Object.freeze([Object.freeze({ id: 'bot-in', role: 'target', side: 'bottom' })]),
          }),
          Object.freeze({
            nodeId: nodeD,
            ports: Object.freeze([Object.freeze({ id: 'top-out', role: 'source', side: 'top' })]),
          }),
        ]),
      });
      renderer.updateDocument({ type: 'reset', view, ports });
      renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
      for (const spec of [
        {
          id: tb1,
          exitSide: 'bottom' as const,
          targetSide: 'top' as const,
          targetPoint: { x: 190, y: 120 },
          leftBound: 140,
        },
        {
          id: tb2,
          exitSide: 'bottom' as const,
          targetSide: 'top' as const,
          targetPoint: { x: 190, y: 120 },
          leftBound: 140,
        },
        {
          id: bt1,
          exitSide: 'top' as const,
          targetSide: 'bottom' as const,
          targetPoint: { x: 450, y: 100 },
          leftBound: 400,
        },
        {
          id: bt2,
          exitSide: 'top' as const,
          targetSide: 'bottom' as const,
          targetPoint: { x: 450, y: 100 },
          leftBound: 400,
        },
      ]) {
        const path = target.querySelector<SVGPathElement>(
          `[data-nodebraid-edge-id="${spec.id}"] [data-nodebraid-edge-path]`,
        );
        const arrow = target.querySelector<SVGPathElement>(
          `[data-nodebraid-edge-id="${spec.id}"] [data-nodebraid-edge-arrow]`,
        );
        check(path && arrow, `Expected narrow-gap vertical edge ${spec.id}.`);
        assertNormalDirection(
          {
            x: path.getPointAtLength(0.5).x - path.getPointAtLength(0).x,
            y: path.getPointAtLength(0.5).y - path.getPointAtLength(0).y,
          },
          sideNormal(spec.exitSide),
          `${spec.id} exit`,
        );
        assertArrowMatchesTargetSide(path, arrow, spec.targetPoint, spec.targetSide, spec.id);
        const mid = path.getPointAtLength(path.getTotalLength() / 2);
        check(mid.x < spec.leftBound, `${spec.id} must detour left of bounds.left (got x=${mid.x}).`);
        const hit = renderer.hitTest({ x: mid.x, y: mid.y });
        check(
          hit?.type === 'edge' && hit.edgeId === spec.id,
          `${spec.id}: narrow-gap parallel vertical lane must be independently hittable (got ${JSON.stringify(hit)}).`,
        );
      }
    } finally {
      await renderer.dispose();
      target.remove();
    }
  }
}

async function portAttributeDomRollback(): Promise<void> {
  const target = createTarget();
  const renderer = createSvgRenderer({ target });
  const nodeA = nodeId('rb-node');
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({
      id: nodeA,
      type: 'step',
      position: { x: 100, y: 100 },
      size: { width: 120, height: 80 },
      data: null,
    });
  });
  try {
    const initialView = kernel.read();
    const initialPorts: PortSnapshot = Object.freeze({
      documentRevision: initialView.snapshot.revision,
      generation: 1,
      nodes: Object.freeze([
        Object.freeze({
          nodeId: nodeA,
          ports: Object.freeze([
            Object.freeze({ id: 'p-a', role: 'target', side: 'top', label: 'Top In', order: 1 }),
            Object.freeze({ id: 'p-b', role: 'source', side: 'bottom', order: 2 }),
          ]),
        }),
      ]),
    });
    renderer.updateDocument({ type: 'reset', view: initialView, ports: initialPorts });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    const beforeHtml = target.innerHTML;
    const commit = kernel.transact((tx) => {
      const current = tx.query.getNode(nodeA)!;
      tx.nodes.replace(nodeA, { ...current, position: { x: 130, y: 140 } });
    });
    check(commit, 'Expected commit for port attribute rollback test.');
    const nextPorts: PortSnapshot = Object.freeze({
      documentRevision: commit.after.snapshot.revision,
      generation: 2,
      nodes: Object.freeze([
        Object.freeze({
          nodeId: nodeA,
          ports: Object.freeze([
            Object.freeze({ id: 'p-a', role: 'target', side: 'left', order: 1 }),
            Object.freeze({ id: 'p-b', role: 'source', side: 'right', label: 'Added', order: 2 }),
          ]),
        }),
      ]),
    });

    const originalSet = Element.prototype.setAttribute;
    const failure = new Error('injected port attribute failure');
    let tripped = false;
    Element.prototype.setAttribute = function (name, value) {
      originalSet.call(this, name, value);
      if (!tripped && name === 'data-nodebraid-port-label' && value === 'Added' && target.contains(this)) {
        tripped = true;
        throw failure;
      }
    };
    let caught: unknown;
    try {
      renderer.updateDocument({ type: 'commit', commit, ports: nextPorts });
    } catch (error) {
      caught = error;
    } finally {
      Element.prototype.setAttribute = originalSet;
    }
    check(tripped && caught === failure, 'Injected port attribute failure must propagate original error.');
    check(
      target.innerHTML === beforeHtml,
      'DOM rollback must restore exact pre-commit port side and label attributes.',
    );

    const pABefore = target.querySelector('[data-nodebraid-port-node-id="rb-node"][data-nodebraid-port-id="p-a"]');
    const pBBefore = target.querySelector('[data-nodebraid-port-node-id="rb-node"][data-nodebraid-port-id="p-b"]');
    check(
      pABefore?.getAttribute('data-nodebraid-port-side') === 'top' &&
        pABefore?.getAttribute('data-nodebraid-port-label') === 'Top In',
      'Rollback must restore p-a side="top" and label="Top In".',
    );
    check(
      pBBefore?.getAttribute('data-nodebraid-port-side') === 'bottom' &&
        pBBefore?.getAttribute('data-nodebraid-port-label') === null,
      'Rollback must restore p-b side="bottom" and remove injected label.',
    );

    // The same commit must succeed cleanly after rollback.
    renderer.updateDocument({ type: 'commit', commit, ports: nextPorts });
    check(
      pABefore?.getAttribute('data-nodebraid-port-side') === 'left' &&
        pABefore?.getAttribute('data-nodebraid-port-label') === null &&
        pBBefore?.getAttribute('data-nodebraid-port-side') === 'right' &&
        pBBefore?.getAttribute('data-nodebraid-port-label') === 'Added',
      'Re-applying commit after rollback must sync port side and label attributes.',
    );
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

export async function runPortPlacementCases(): Promise<readonly string[]> {
  const passed: string[] = [];
  await fourSideGeometryAttributesAndHit();
  passed.push('four-side-geometry-attributes-and-hit');
  for (const kind of ['orthogonal', 'bezier'] as const) {
    await fourSideRoutedEdgesAndPreviews(kind);
    passed.push(`${kind}-four-side-routed-edges-and-previews`);
  }
  await alignedSameSideExactPerpendicularAndNarrowTB();
  passed.push('aligned-same-side-exact-perpendicular-and-narrow-tb');
  await portAttributeDomRollback();
  passed.push('port-attribute-dom-rollback');
  await portServiceInvalidateLiveSync();
  passed.push('port-service-invalidate-live-sync');
  return passed;
}
