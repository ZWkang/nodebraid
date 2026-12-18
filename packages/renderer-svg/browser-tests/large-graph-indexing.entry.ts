import {
  createCanvasKernel,
  edgeId,
  nodeId,
  type CanvasEdge,
  type CanvasKernel,
  type EdgeId,
  type NodeId,
} from '@nodebraid/kernel';
import { RendererError, type CanvasRenderer } from '@nodebraid/renderer-api';

import { createSvgRenderer, type SvgRendererConfig } from '../src';

const namespace = 'http://www.w3.org/2000/svg';
const COLUMNS = 50;
const ROWS = 40;
const NODE_COUNT = COLUMNS * ROWS; // 2,000 nodes
const EDGE_COUNT = NODE_COUNT * 2; // 4,000 edges
const CELL_WIDTH = 220;
const CELL_HEIGHT = 140;
const NODE_WIDTH = 100;
const NODE_HEIGHT = 50;

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

function pad(value: number): string {
  return String(value).padStart(4, '0');
}

function gridNodeId(index: number): NodeId {
  return nodeId(`n-${pad(index)}`);
}

function gridNodePosition(index: number): Readonly<{ x: number; y: number }> {
  const col = index % COLUMNS;
  const row = Math.floor(index / COLUMNS);
  return { x: col * CELL_WIDTH, y: row * CELL_HEIGHT };
}

function createLargeGraphKernel(): CanvasKernel {
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    for (let index = 0; index < NODE_COUNT; index += 1) {
      transaction.nodes.add({
        id: gridNodeId(index),
        type: 'task',
        position: gridNodePosition(index),
        size: { width: NODE_WIDTH, height: NODE_HEIGHT },
        data: null,
      });
    }
    for (let index = 0; index < NODE_COUNT; index += 1) {
      const col = index % COLUMNS;
      const row = Math.floor(index / COLUMNS);
      const nextRight = col < COLUMNS - 1 ? index + 1 : index - (COLUMNS - 1);
      const nextDown = ((row + 1) % ROWS) * COLUMNS + col;

      if (index === NODE_COUNT - 1) {
        // Replace one wrap edge with a parallel sibling between n-0100 and n-0101 to test lane-group updates.
        transaction.edges.add({
          id: edgeId('e-p-0100'),
          type: 'parallel',
          source: { nodeId: gridNodeId(100) },
          target: { nodeId: gridNodeId(101) },
          data: null,
        });
      } else {
        transaction.edges.add({
          id: edgeId(`e-h-${pad(index)}`),
          type: 'horizontal',
          source: { nodeId: gridNodeId(index) },
          target: { nodeId: gridNodeId(nextRight) },
          data: null,
        });
      }

      transaction.edges.add({
        id: edgeId(`e-v-${pad(index)}`),
        type: 'vertical',
        source: { nodeId: gridNodeId(index) },
        target: { nodeId: gridNodeId(nextDown) },
        data: null,
      });
    }
  });
  return kernel;
}

function closestEntityId(node: Node | null, attribute: string): string | null {
  let current: Node | null = node;
  while (current) {
    if (current instanceof Element) {
      const value = current.getAttribute(attribute);
      if (value !== null) return value;
    }
    current = current.parentNode;
  }
  return null;
}

function collectTouchedEntityIds(records: readonly MutationRecord[], attribute: string): Set<string> {
  const touched = new Set<string>();
  for (const record of records) {
    const targetId = closestEntityId(record.target, attribute);
    if (targetId !== null) touched.add(targetId);
    for (const added of record.addedNodes) {
      const id = closestEntityId(added, attribute);
      if (id !== null) touched.add(id);
    }
    for (const removed of record.removedNodes) {
      const id = closestEntityId(removed, attribute);
      if (id !== null) touched.add(id);
    }
  }
  return touched;
}

function assertExactIdSet(actual: ReadonlySet<string>, expected: readonly string[], label: string): void {
  const actualSorted = [...actual].sort();
  const expectedSorted = [...expected].sort();
  check(
    actualSorted.length === expectedSorted.length && actualSorted.every((id, index) => id === expectedSorted[index]),
    `${label}: expected [${expectedSorted.join(', ')}], got [${actualSorted.join(', ')}]`,
  );
}

function createTarget(): SVGSVGElement {
  const target = document.createElementNS(namespace, 'svg');
  target.setAttribute('width', '800');
  target.setAttribute('height', '600');
  document.body.append(target);
  return target;
}

function getLayers(target: SVGSVGElement): Readonly<{
  nodesLayer: SVGGElement;
  edgesLayer: SVGGElement;
  interactionLayer: SVGGElement;
}> {
  const nodesLayer = target.querySelector<SVGGElement>('.nodebraid-renderer-svg__nodes');
  const edgesLayer = target.querySelector<SVGGElement>('.nodebraid-renderer-svg__edges');
  const interactionLayer = target.querySelector<SVGGElement>('.nodebraid-renderer-svg__interaction');
  check(nodesLayer && edgesLayer && interactionLayer, 'Expected SVG projection layers.');
  return { nodesLayer, edgesLayer, interactionLayer };
}

function assertCanonicalOrder(layer: SVGGElement, attribute: string, expectedCount: number): void {
  const children = layer.children;
  check(children.length === expectedCount, `Expected ${expectedCount} children in layer, got ${children.length}.`);
  let previous = '';
  for (let index = 0; index < children.length; index += 1) {
    const id = children[index]!.getAttribute(attribute);
    check(id !== null, `Missing ${attribute} at index ${index}.`);
    if (index > 0) {
      check(previous < id, `Layer ${attribute} is out of canonical order: ${previous} >= ${id}.`);
    }
    previous = id;
  }
}

function routedEdgeMidpointScreen(
  target: SVGSVGElement,
  id: EdgeId,
  viewport: Readonly<{ x: number; y: number; zoom: number }>,
): Readonly<{ x: number; y: number }> {
  const path = target.querySelector<SVGPathElement>(`[data-nodebraid-edge-id="${id}"] [data-nodebraid-edge-path]`);
  check(path, `Missing routed path for ${id}.`);
  const point = path.getPointAtLength(path.getTotalLength() / 2);
  return { x: point.x * viewport.zoom + viewport.x, y: point.y * viewport.zoom + viewport.y };
}

async function routedLargeGraphCommitDragAndHitTest(): Promise<void> {
  const target = createTarget();
  const kernel = createLargeGraphKernel();
  const config: SvgRendererConfig = {
    target,
    edges: {
      previewPath: 'orthogonal',
      resolve: (edge: Readonly<CanvasEdge>) => ({
        path: edge.type === 'parallel' ? 'bezier' : 'orthogonal',
      }),
    },
  };
  let renderer: CanvasRenderer | undefined;
  try {
    renderer = createSvgRenderer(config);
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    const initialViewport = { x: 0, y: 0, zoom: 1 };
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: initialViewport });

    const { nodesLayer, edgesLayer, interactionLayer } = getLayers(target);
    assertCanonicalOrder(nodesLayer, 'data-nodebraid-node-id', NODE_COUNT);
    assertCanonicalOrder(edgesLayer, 'data-nodebraid-edge-id', EDGE_COUNT);

    // 1. Hit-test across top-left, parallel routed edge, and far corner after panning.
    const node0Pos = gridNodePosition(0);
    const hitNode0 = renderer.hitTest({ x: node0Pos.x + NODE_WIDTH / 2, y: node0Pos.y + NODE_HEIGHT / 2 });
    check(hitNode0?.type === 'node' && hitNode0.nodeId === gridNodeId(0), 'Expected hit on n-0000.');

    const hitBackground = renderer.hitTest({ x: -120, y: -120 });
    check(hitBackground === null, 'Expected null hit on empty background.');

    const cornerPos = gridNodePosition(1999);
    const cornerViewport = { x: -cornerPos.x + 100, y: -cornerPos.y + 100, zoom: 1 };
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: cornerViewport });
    const hitCorner = renderer.hitTest({
      x: cornerPos.x + cornerViewport.x + NODE_WIDTH / 2,
      y: cornerPos.y + cornerViewport.y + NODE_HEIGHT / 2,
    });
    check(hitCorner?.type === 'node' && hitCorner.nodeId === gridNodeId(1999), 'Expected hit on far corner n-1999.');

    const dragNodePos = gridNodePosition(100);
    const dragViewport = { x: -dragNodePos.x + 120, y: -dragNodePos.y + 120, zoom: 1 };
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: dragViewport });

    const parallelHitPoint = routedEdgeMidpointScreen(target, edgeId('e-p-0100'), dragViewport);
    const parallelHit = renderer.hitTest(parallelHitPoint);
    check(
      parallelHit?.type === 'edge' && parallelHit.edgeId === edgeId('e-p-0100'),
      'Expected hit on routed parallel edge e-p-0100.',
    );

    const anchorHit = renderer.hitTest({
      x: dragNodePos.x + NODE_WIDTH + dragViewport.x,
      y: dragNodePos.y + NODE_HEIGHT / 2 + dragViewport.y,
    });
    check(
      anchorHit?.type === 'connection-anchor' && anchorHit.nodeId === gridNodeId(100) && anchorHit.role === 'source',
      'Expected source connection-anchor hit on n-0100.',
    );

    // 2. Incremental commit: move n-0500 and verify zero untouched DOM mutations and preserved identity.
    const untouchedNode0 = nodesLayer.querySelector<SVGElement>('[data-nodebraid-node-id="n-0000"]');
    const untouchedNode499 = nodesLayer.querySelector<SVGElement>('[data-nodebraid-node-id="n-0499"]');
    const untouchedNode501 = nodesLayer.querySelector<SVGElement>('[data-nodebraid-node-id="n-0501"]');
    const untouchedEdge0 = edgesLayer.querySelector<SVGElement>('[data-nodebraid-edge-id="e-h-0000"]');
    const movedNodeBefore = nodesLayer.querySelector<SVGElement>('[data-nodebraid-node-id="n-0500"]');
    check(
      untouchedNode0 && untouchedNode499 && untouchedNode501 && untouchedEdge0 && movedNodeBefore,
      'Expected baseline elements for identity verification.',
    );

    const nodeObserver = new MutationObserver(() => undefined);
    const edgeObserver = new MutationObserver(() => undefined);
    const interactionObserver = new MutationObserver(() => undefined);
    nodeObserver.observe(nodesLayer, { childList: true, attributes: true, subtree: true });
    edgeObserver.observe(edgesLayer, { childList: true, attributes: true, subtree: true });
    interactionObserver.observe(interactionLayer, { childList: true, attributes: true, subtree: true });

    try {
      const node500Pos = gridNodePosition(500);
      const moveCommit = kernel.transact((tx) => {
        tx.nodes.replace(gridNodeId(500), {
          id: gridNodeId(500),
          type: 'task',
          position: { x: node500Pos.x + 15, y: node500Pos.y + 20 },
          size: { width: NODE_WIDTH, height: NODE_HEIGHT },
          data: null,
        });
      });
      check(moveCommit, 'Expected move commit for n-0500.');
      renderer.updateDocument({ type: 'commit', commit: moveCommit });

      const moveNodeRecords = nodeObserver.takeRecords();
      const moveEdgeRecords = edgeObserver.takeRecords();
      interactionObserver.takeRecords();

      check(
        moveNodeRecords.every((record) => record.type !== 'childList'),
        'Single-node move commit must not reorder or re-append nodesLayer children.',
      );
      check(
        moveEdgeRecords.every((record) => record.target !== edgesLayer),
        'Single-node move commit must not reorder or re-append edgesLayer children.',
      );
      assertExactIdSet(
        collectTouchedEntityIds(moveNodeRecords, 'data-nodebraid-node-id'),
        ['n-0500'],
        'commit move nodes',
      );
      assertExactIdSet(
        collectTouchedEntityIds(moveEdgeRecords, 'data-nodebraid-edge-id'),
        ['e-h-0500', 'e-h-0549', 'e-v-0450', 'e-v-0500'],
        'commit move incident edges',
      );
      check(
        nodesLayer.querySelector('[data-nodebraid-node-id="n-0500"]') === movedNodeBefore,
        'Moved node must preserve DOM identity.',
      );
      check(
        nodesLayer.querySelector('[data-nodebraid-node-id="n-0000"]') === untouchedNode0 &&
          nodesLayer.querySelector('[data-nodebraid-node-id="n-0499"]') === untouchedNode499 &&
          nodesLayer.querySelector('[data-nodebraid-node-id="n-0501"]') === untouchedNode501 &&
          edgesLayer.querySelector('[data-nodebraid-edge-id="e-h-0000"]') === untouchedEdge0,
        'Untouched elements must preserve DOM identity.',
      );

      // 3. Incremental insert commit: add a mid-order node and a 3rd parallel edge in the (n-0100, n-0101) lane group.
      const existingParallelGroupEl = edgesLayer.querySelector<SVGElement>('[data-nodebraid-edge-id="e-p-0100"]');
      check(existingParallelGroupEl, 'Expected e-p-0100 element.');
      const insertCommit = kernel.transact((tx) => {
        tx.nodes.add({
          id: nodeId('n-0500-mid'),
          type: 'task',
          position: { x: -300, y: -200 },
          size: { width: NODE_WIDTH, height: NODE_HEIGHT },
          data: null,
        });
        tx.edges.add({
          id: edgeId('e-p-0100-extra'),
          type: 'parallel',
          source: { nodeId: gridNodeId(100) },
          target: { nodeId: gridNodeId(101) },
          data: null,
        });
      });
      check(insertCommit, 'Expected insert commit.');
      renderer.updateDocument({ type: 'commit', commit: insertCommit });

      const insertNodeRecords = nodeObserver.takeRecords();
      const insertEdgeRecords = edgeObserver.takeRecords();
      interactionObserver.takeRecords();

      const nodeLayerChildMutations = insertNodeRecords.filter((record) => record.target === nodesLayer);
      check(
        nodeLayerChildMutations.length === 1 &&
          nodeLayerChildMutations[0]!.addedNodes.length === 1 &&
          nodeLayerChildMutations[0]!.removedNodes.length === 0,
        'Inserting 1 node must insert only that node without re-appending existing nodes.',
      );
      const edgeLayerChildMutations = insertEdgeRecords.filter((record) => record.target === edgesLayer);
      check(
        edgeLayerChildMutations.length === 1 &&
          edgeLayerChildMutations[0]!.addedNodes.length === 1 &&
          edgeLayerChildMutations[0]!.removedNodes.length === 0,
        'Inserting 1 edge must insert only that edge without re-appending existing edges.',
      );
      assertExactIdSet(
        collectTouchedEntityIds(insertEdgeRecords, 'data-nodebraid-edge-id'),
        ['e-h-0100', 'e-p-0100', 'e-p-0100-extra'],
        'parallel lane group insert edges',
      );
      check(
        edgesLayer.querySelector('[data-nodebraid-edge-id="e-p-0100"]') === existingParallelGroupEl,
        'Sibling edge in updated lane group must retain outer DOM identity.',
      );
      assertCanonicalOrder(nodesLayer, 'data-nodebraid-node-id', NODE_COUNT + 1);
      assertCanonicalOrder(edgesLayer, 'data-nodebraid-edge-id', EDGE_COUNT + 1);

      // Verify newly inserted negative-coordinate node is immediately hit-testable via SpatialIndex.
      renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 400, y: 300, zoom: 1 } });
      const insertedHit = renderer.hitTest({ x: 400 - 300 + NODE_WIDTH / 2, y: 300 - 200 + NODE_HEIGHT / 2 });
      check(
        insertedHit?.type === 'node' && insertedHit.nodeId === nodeId('n-0500-mid'),
        'Expected hit on newly inserted node n-0500-mid.',
      );

      // 4. 20 incremental single-node drag frames on n-0100: only n-0100 and its 6 incident edges mutate.
      renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: dragViewport });
      nodeObserver.takeRecords();
      edgeObserver.takeRecords();
      interactionObserver.takeRecords();

      const expectedDragEdges = ['e-h-0100', 'e-h-0149', 'e-p-0100', 'e-p-0100-extra', 'e-v-0050', 'e-v-0100'];
      for (let step = 1; step <= 20; step += 1) {
        renderer.updateInteraction({
          type: 'node-drag',
          nodes: [
            {
              nodeId: gridNodeId(100),
              basePosition: dragNodePos,
              position: { x: dragNodePos.x + step * 4, y: dragNodePos.y + step * 3 },
            },
          ],
        });
        const dragNodeRecords = nodeObserver.takeRecords();
        const dragEdgeRecords = edgeObserver.takeRecords();
        const dragInteractionRecords = interactionObserver.takeRecords();

        assertExactIdSet(
          collectTouchedEntityIds(dragNodeRecords, 'data-nodebraid-node-id'),
          ['n-0100'],
          `drag frame ${step} nodes`,
        );
        assertExactIdSet(
          collectTouchedEntityIds(dragEdgeRecords, 'data-nodebraid-edge-id'),
          expectedDragEdges,
          `drag frame ${step} edges`,
        );
        assertExactIdSet(
          collectTouchedEntityIds(dragInteractionRecords, 'data-nodebraid-connection-anchor-node-id'),
          ['n-0100'],
          `drag frame ${step} anchors`,
        );
      }

      // Hit-test at dragged position (hit), vacated baseline position (miss), and shifted routed edge (hit).
      const finalDraggedPos = { x: dragNodePos.x + 80, y: dragNodePos.y + 60 };
      const hitDragged = renderer.hitTest({
        x: finalDraggedPos.x + dragViewport.x + NODE_WIDTH / 2,
        y: finalDraggedPos.y + dragViewport.y + NODE_HEIGHT / 2,
      });
      check(hitDragged?.type === 'node' && hitDragged.nodeId === gridNodeId(100), 'Expected hit at dragged n-0100.');

      const hitVacated = renderer.hitTest({
        x: dragNodePos.x + dragViewport.x + 10,
        y: dragNodePos.y + dragViewport.y + 10,
      });
      check(
        hitVacated?.type === 'canvas',
        `Expected canvas hit at vacated baseline corner of n-0100, got ${JSON.stringify(hitVacated)}.`,
      );

      const draggedEdgePoint = routedEdgeMidpointScreen(target, edgeId('e-p-0100-extra'), dragViewport);
      const hitDraggedEdge = renderer.hitTest(draggedEdgePoint);
      check(
        hitDraggedEdge?.type === 'edge' && hitDraggedEdge.edgeId === edgeId('e-p-0100-extra'),
        'Expected hit on shifted routed edge e-p-0100-extra during drag.',
      );

      // Cancel drag and verify only n-0100 and its 6 incident edges revert.
      renderer.updateInteraction(null);
      assertExactIdSet(
        collectTouchedEntityIds(nodeObserver.takeRecords(), 'data-nodebraid-node-id'),
        ['n-0100'],
        'drag cancel nodes',
      );
      assertExactIdSet(
        collectTouchedEntityIds(edgeObserver.takeRecords(), 'data-nodebraid-edge-id'),
        expectedDragEdges,
        'drag cancel edges',
      );
      const hitRestored = renderer.hitTest({
        x: dragNodePos.x + dragViewport.x + 10,
        y: dragNodePos.y + dragViewport.y + 10,
      });
      check(
        hitRestored?.type === 'node' && hitRestored.nodeId === gridNodeId(100),
        'Expected hit on restored baseline n-0100.',
      );
    } finally {
      nodeObserver.disconnect();
      edgeObserver.disconnect();
      interactionObserver.disconnect();
    }
  } finally {
    await renderer?.dispose();
    target.remove();
  }
}

async function straightEdgeLargeGraphDragAndHitTest(): Promise<void> {
  const target = createTarget();
  const kernel = createLargeGraphKernel();
  let renderer: CanvasRenderer | undefined;
  try {
    renderer = createSvgRenderer({ target });
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    const dragNodePos = gridNodePosition(100);
    const viewport = { x: -dragNodePos.x + 120, y: -dragNodePos.y + 120, zoom: 1 };
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport });

    const { nodesLayer, edgesLayer } = getLayers(target);
    const nodeObserver = new MutationObserver(() => undefined);
    const edgeObserver = new MutationObserver(() => undefined);
    nodeObserver.observe(nodesLayer, { childList: true, attributes: true, subtree: true });
    edgeObserver.observe(edgesLayer, { childList: true, attributes: true, subtree: true });

    try {
      const movedPos = { x: dragNodePos.x + 40, y: dragNodePos.y + 50 };
      renderer.updateInteraction({
        type: 'node-drag',
        nodes: [{ nodeId: gridNodeId(100), basePosition: dragNodePos, position: movedPos }],
      });

      assertExactIdSet(
        collectTouchedEntityIds(nodeObserver.takeRecords(), 'data-nodebraid-node-id'),
        ['n-0100'],
        'straight drag nodes',
      );
      assertExactIdSet(
        collectTouchedEntityIds(edgeObserver.takeRecords(), 'data-nodebraid-edge-id'),
        ['e-h-0100', 'e-h-0149', 'e-p-0100', 'e-v-0050', 'e-v-0100'],
        'straight drag edges',
      );

      // Verify hit-test on shifted straight edge e-v-0100 (from moved n-0100 center to n-0150 center).
      const targetPos = gridNodePosition(150);
      const midWorldX = (movedPos.x + NODE_WIDTH / 2 + targetPos.x + NODE_WIDTH / 2) / 2;
      const midWorldY = (movedPos.y + NODE_HEIGHT / 2 + targetPos.y + NODE_HEIGHT / 2) / 2;
      const hitEdge = renderer.hitTest({ x: midWorldX + viewport.x, y: midWorldY + viewport.y });
      check(
        hitEdge?.type === 'edge' && hitEdge.edgeId === edgeId('e-v-0100'),
        'Expected hit on shifted straight edge e-v-0100.',
      );
    } finally {
      nodeObserver.disconnect();
      edgeObserver.disconnect();
    }
  } finally {
    await renderer?.dispose();
    target.remove();
  }
}

async function routedOutOfSyncCommitValidation(): Promise<void> {
  const target = createTarget();
  const kernel = createCanvasKernel();
  let resolveCalls = 0;
  let renderer: CanvasRenderer | undefined;
  try {
    renderer = createSvgRenderer({
      target,
      edges: {
        previewPath: 'orthogonal',
        resolve: () => {
          resolveCalls += 1;
          return { path: 'orthogonal' };
        },
      },
    });
    const rev0 = kernel.read();
    renderer.updateDocument({ type: 'reset', view: rev0 });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    const a = nodeId('a');
    const b = nodeId('b');
    const e1 = edgeId('e1');
    const rev1Commit = kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
      tx.nodes.add({ id: b, type: 'task', position: { x: 200, y: 0 }, size: { width: 80, height: 40 }, data: null });
      tx.edges.add({ id: e1, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: 'v1' });
    });
    const rev2Commit = kernel.transact((tx) => {
      tx.edges.replace(e1, { id: e1, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: 'v2' });
    });
    check(rev1Commit && rev2Commit, 'Expected revision 1 and 2 commits.');

    // Submitting rev1->rev2 against rev0 baseline must fail with DOCUMENT_OUT_OF_SYNC without calling edges.resolve.
    let staleError: unknown;
    try {
      renderer.updateDocument({ type: 'commit', commit: rev2Commit });
    } catch (error) {
      staleError = error;
    }
    check(
      staleError instanceof RendererError && staleError.code === 'DOCUMENT_OUT_OF_SYNC',
      `Expected RendererError(DOCUMENT_OUT_OF_SYNC), got ${String(staleError)}.`,
    );
    check(resolveCalls === 0, `Expected edges.resolve not to run on out-of-sync commit, got ${resolveCalls}.`);

    // Submitting a mismatched ChangeSet for rev0->rev1 must fail with CHANGE_SET_MISMATCH without calling edges.resolve.
    const mismatchedCommit = {
      before: rev1Commit.before,
      after: rev1Commit.after,
      changeSet: {
        ...rev1Commit.changeSet,
        changes: rev2Commit.changeSet.changes,
      },
    };
    let mismatchError: unknown;
    try {
      renderer.updateDocument({ type: 'commit', commit: mismatchedCommit });
    } catch (error) {
      mismatchError = error;
    }
    check(
      mismatchError instanceof RendererError &&
        mismatchError.code === 'INVALID_DOCUMENT_UPDATE' &&
        mismatchError.details.issue === 'CHANGE_SET_MISMATCH',
      `Expected RendererError(INVALID_DOCUMENT_UPDATE/CHANGE_SET_MISMATCH), got ${String(mismatchError)}.`,
    );
    check(resolveCalls === 0, `Expected edges.resolve not to run on mismatched ChangeSet, got ${resolveCalls}.`);
  } finally {
    await renderer?.dispose();
    target.remove();
  }
}

async function extremeFiniteCoordinatesAndViewportHitTest(): Promise<void> {
  const target = createTarget();
  const kernel = createCanvasKernel();
  const a = nodeId('extreme-a');
  const b = nodeId('extreme-b');
  const e = edgeId('extreme-e');
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 50 }, data: null });
    tx.nodes.add({
      id: b,
      type: 'task',
      position: { x: 1.5e308, y: 1.5e308 },
      size: { width: 1e308, height: 1e308 },
      data: null,
    });
    tx.edges.add({ id: e, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
  });

  let renderer: CanvasRenderer | undefined;
  try {
    renderer = createSvgRenderer({ target });
    // Reset must succeed without throwing RangeError from SpatialIndex on overflowing sum (1.5e308 + 1e308).
    renderer.updateDocument({ type: 'reset', view: kernel.read() });

    // Extreme tiny zoom with finite worldPoint (0, 0) but infinite broadPhaseWorldTolerance must not throw RangeError.
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1e-308 } });
    const originTinyZoomHit = renderer.hitTest({ x: 0, y: 0 });
    check(
      originTinyZoomHit?.type === 'connection-anchor' && originTinyZoomHit.nodeId === a,
      `Expected anchor hit on extreme-a at tiny zoom origin, got ${JSON.stringify(originTinyZoomHit)}.`,
    );

    // Extreme tiny zoom with infinite worldPoint must not throw RangeError (matches linear-scan parity on extreme-b).
    const farTinyZoomHit = renderer.hitTest({ x: 200, y: 200 });
    check(
      farTinyZoomHit?.type === 'node' && farTinyZoomHit.nodeId === b,
      `Expected node hit on overflowing extreme-b at infinite worldPoint, got ${JSON.stringify(farTinyZoomHit)}.`,
    );

    // Remove overflowing node/edge and verify extreme viewport offset returns canvas without throwing RangeError.
    const trimCommit = kernel.transact((tx) => {
      tx.edges.remove(e);
      tx.nodes.remove(b);
    });
    check(trimCommit !== null, 'Expected trim commit.');
    renderer.updateDocument({ type: 'commit', commit: trimCommit });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: -1e308, y: -1e308, zoom: 0.5 } });
    const hugeOffsetHit = renderer.hitTest({ x: 100, y: 100 });
    check(
      hugeOffsetHit?.type === 'canvas',
      `Expected canvas hit at extreme viewport offset, got ${JSON.stringify(hugeOffsetHit)}.`,
    );

    // Normal viewport still hits node a cleanly after extreme viewport queries.
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    const normalHit = renderer.hitTest({ x: 50, y: 25 });
    check(
      normalHit?.type === 'node' && normalHit.nodeId === a,
      `Expected node hit on extreme-a, got ${JSON.stringify(normalHit)}.`,
    );
  } finally {
    await renderer?.dispose();
    target.remove();
  }
}

async function inPlaceDomUpdatesAndImmutableBaselineGuards(): Promise<void> {
  const target = createTarget();
  const kernel = createCanvasKernel();
  const parentNode = nodeId('g-parent');
  const childNode = nodeId('g-child');
  const peerNode = nodeId('g-peer');
  const routedEdge = edgeId('g-edge');
  kernel.transact((tx) => {
    tx.nodes.add({
      id: parentNode,
      type: 'group',
      position: { x: 20, y: 20 },
      size: { width: 220, height: 140 },
      data: null,
    });
    tx.nodes.add({
      id: childNode,
      type: 'task',
      parentId: parentNode,
      position: { x: 40, y: 50 },
      size: { width: 100, height: 50 },
      data: null,
    });
    tx.nodes.add({
      id: peerNode,
      type: 'task',
      position: { x: 320, y: 50 },
      size: { width: 100, height: 50 },
      data: null,
    });
    tx.edges.add({
      id: routedEdge,
      type: 'flow',
      source: { nodeId: childNode },
      target: { nodeId: peerNode },
      data: 'Label v1',
    });
  });

  let renderer: CanvasRenderer | undefined;
  try {
    renderer = createSvgRenderer({
      target,
      edges: {
        previewPath: 'orthogonal',
        resolve: (edge: Readonly<CanvasEdge>) => ({
          path: 'orthogonal',
          label: String(edge.data),
        }),
      },
    });
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    const { edgesLayer, interactionLayer } = getLayers(target);
    const edgeGroup = edgesLayer.querySelector<SVGGElement>(`[data-nodebraid-edge-id="${routedEdge}"]`);
    const edgePathBefore = edgeGroup?.querySelector<SVGPathElement>('[data-nodebraid-edge-path]');
    const edgeArrowBefore = edgeGroup?.querySelector<SVGPathElement>('[data-nodebraid-edge-arrow]');
    const edgeLabelBefore = edgeGroup?.querySelector<SVGTextElement>('[data-nodebraid-edge-label]');
    const childAnchorsBefore = Array.from(
      interactionLayer.querySelectorAll<SVGCircleElement>(`[data-nodebraid-connection-anchor-node-id="${childNode}"]`),
    );
    check(
      edgeGroup && edgePathBefore && edgeArrowBefore && edgeLabelBefore && childAnchorsBefore.length === 2,
      'Expected routed edge visuals and connection anchor circles before drag.',
    );

    // 1. Multi-frame drag must update routed edge visuals and connection targets in place with zero childList churn.
    const edgeObserver = new MutationObserver(() => undefined);
    const interactionObserver = new MutationObserver(() => undefined);
    edgeObserver.observe(edgesLayer, { childList: true, attributes: true, subtree: true });
    interactionObserver.observe(interactionLayer, { childList: true, attributes: true, subtree: true });

    for (const dx of [15, 30, 45]) {
      renderer.updateInteraction({
        type: 'node-drag',
        nodes: [{ nodeId: childNode, basePosition: { x: 40, y: 50 }, position: { x: 40 + dx, y: 50 + dx } }],
      });
    }
    const dragEdgeRecords = edgeObserver.takeRecords();
    const dragInteractionRecords = interactionObserver.takeRecords();
    check(
      dragEdgeRecords.length > 0 && dragEdgeRecords.every((record) => record.type === 'attributes'),
      'Routed edge drag frames must update attributes in place with zero childList mutations.',
    );
    check(
      dragInteractionRecords.length > 0 && dragInteractionRecords.every((record) => record.type === 'attributes'),
      'Connection target drag frames must update attributes in place with zero childList mutations.',
    );
    check(
      edgeGroup.querySelector('[data-nodebraid-edge-path]') === edgePathBefore &&
        edgeGroup.querySelector('[data-nodebraid-edge-arrow]') === edgeArrowBefore &&
        edgeGroup.querySelector('[data-nodebraid-edge-label]') === edgeLabelBefore,
      'Routed edge child path/arrow/label elements must preserve DOM identity across drag frames.',
    );

    // 2. Commit after drag must preserve routed edge children and anchor identity with zero childList churn.
    const moveCommit = kernel.transact((tx) => {
      const node = tx.query.getNode(childNode)!;
      tx.nodes.replace(childNode, { ...node, position: { x: 85, y: 95 } });
      const edge = tx.query.getEdge(routedEdge)!;
      tx.edges.replace(routedEdge, { ...edge, data: 'Label v2' });
    });
    check(moveCommit !== null, 'Expected move+label commit.');
    renderer.updateInteraction(null);
    edgeObserver.takeRecords();
    interactionObserver.takeRecords();

    renderer.updateDocument({ type: 'commit', commit: moveCommit });
    const commitEdgeRecords = edgeObserver.takeRecords();
    const commitInteractionRecords = interactionObserver.takeRecords();
    edgeObserver.disconnect();
    interactionObserver.disconnect();
    check(
      commitEdgeRecords.every((record) => record.type !== 'childList' || record.target === edgeLabelBefore),
      'In-place routed edge commit must not recreate path/arrow/label elements.',
    );
    check(
      commitInteractionRecords.every((record) => record.type === 'attributes'),
      'In-place connection target commit must not recreate anchor circles.',
    );
    check(
      edgeGroup.querySelector('[data-nodebraid-edge-path]') === edgePathBefore &&
        edgeGroup.querySelector('[data-nodebraid-edge-arrow]') === edgeArrowBefore &&
        edgeGroup.querySelector('[data-nodebraid-edge-label]') === edgeLabelBefore &&
        edgeLabelBefore.textContent === 'Label v2',
      'In-place routed edge commit must preserve child element identity and update label text.',
    );
    const childAnchorsAfter = Array.from(
      interactionLayer.querySelectorAll<SVGCircleElement>(`[data-nodebraid-connection-anchor-node-id="${childNode}"]`),
    );
    check(
      childAnchorsAfter.length === 2 &&
        childAnchorsAfter[0] === childAnchorsBefore[0] &&
        childAnchorsAfter[1] === childAnchorsBefore[1],
      'Connection target circles must retain DOM identity across position commits.',
    );

    // 3. Rollback of in-place label textContent update when a later DOM mutation fails.
    const labelFailCommit = kernel.transact((tx) => {
      const edge = tx.query.getEdge(routedEdge)!;
      tx.edges.replace(routedEdge, { ...edge, data: 'Label v3 (should rollback)' });
      const node = tx.query.getNode(peerNode)!;
      tx.nodes.replace(peerNode, { ...node, position: { x: 350, y: 80 } });
    });
    check(labelFailCommit !== null, 'Expected rollback test commit.');
    const beforeRollbackHtml = target.innerHTML;
    const textDescriptor = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent')!;
    const injectedError = new Error('injected-textContent-rollback');
    Object.defineProperty(edgeLabelBefore, 'textContent', {
      configurable: true,
      get() {
        return textDescriptor.get!.call(this);
      },
      set(value: string) {
        if (value === 'Label v3 (should rollback)') throw injectedError;
        textDescriptor.set!.call(this, value);
      },
    });
    let rollbackCaught: unknown;
    try {
      renderer.updateDocument({ type: 'commit', commit: labelFailCommit });
    } catch (error) {
      rollbackCaught = error;
    } finally {
      delete (edgeLabelBefore as unknown as Record<string, unknown>).textContent;
    }
    check(rollbackCaught === injectedError, 'Injected textContent failure must propagate original error.');
    check(
      target.innerHTML === beforeRollbackHtml && edgeLabelBefore.textContent === 'Label v2',
      'Failed in-place routed edge update must roll back DOM attributes and textContent cleanly.',
    );
    // Retrying the same commit after rollback succeeds cleanly.
    renderer.updateDocument({ type: 'commit', commit: labelFailCommit });
    check(
      edgeGroup.querySelector('[data-nodebraid-edge-label]') === edgeLabelBefore &&
        String(edgeLabelBefore.textContent) === 'Label v3 (should rollback)',
      'Retry after rollback must apply cleanly.',
    );

    // 4. Immutable baseline fast path must still reject tampered commits (missing parent, cycle, dangling edge).
    const currentView = kernel.read();
    const currentHtml = target.innerHTML;
    const baseSnapshot = currentView.snapshot;
    const orphanAfterNodes = Object.freeze(baseSnapshot.nodes.filter((node) => node.id !== parentNode));
    const orphanAfterSnapshot = Object.freeze({
      revision: baseSnapshot.revision + 1,
      nodes: orphanAfterNodes,
      edges: baseSnapshot.edges,
    });
    let missingParentErr: unknown;
    try {
      renderer.updateDocument({
        type: 'commit',
        commit: {
          before: currentView,
          after: { query: currentView.query, snapshot: orphanAfterSnapshot },
          changeSet: {
            beforeRevision: baseSnapshot.revision,
            revision: baseSnapshot.revision + 1,
            changes: [{ entity: 'node', id: parentNode, before: baseSnapshot.nodes[1]!, after: null }],
          },
        },
      });
    } catch (error) {
      missingParentErr = error;
    }
    check(
      missingParentErr instanceof RendererError &&
        missingParentErr.code === 'INVALID_DOCUMENT_UPDATE' &&
        missingParentErr.details.reason === 'MISSING_PARENT',
      `Expected MISSING_PARENT on tampered parent removal, got ${String(missingParentErr)}.`,
    );

    const cyclicParent = Object.freeze({ ...currentView.query.getNode(parentNode)!, parentId: childNode });
    const cyclicAfterNodes = Object.freeze(
      baseSnapshot.nodes.map((node) => (node.id === parentNode ? cyclicParent : node)),
    );
    let cycleErr: unknown;
    try {
      renderer.updateDocument({
        type: 'commit',
        commit: {
          before: currentView,
          after: {
            query: currentView.query,
            snapshot: Object.freeze({
              revision: baseSnapshot.revision + 1,
              nodes: cyclicAfterNodes,
              edges: baseSnapshot.edges,
            }),
          },
          changeSet: {
            beforeRevision: baseSnapshot.revision,
            revision: baseSnapshot.revision + 1,
            changes: [
              {
                entity: 'node',
                id: parentNode,
                before: currentView.query.getNode(parentNode)!,
                after: cyclicParent,
              },
            ],
          },
        },
      });
    } catch (error) {
      cycleErr = error;
    }
    check(
      cycleErr instanceof RendererError &&
        cycleErr.code === 'INVALID_DOCUMENT_UPDATE' &&
        cycleErr.details.reason === 'PARENT_CYCLE',
      `Expected PARENT_CYCLE on tampered cyclic parentId, got ${String(cycleErr)}.`,
    );

    const danglingAfterNodes = Object.freeze(baseSnapshot.nodes.filter((node) => node.id !== peerNode));
    let danglingErr: unknown;
    try {
      renderer.updateDocument({
        type: 'commit',
        commit: {
          before: currentView,
          after: {
            query: currentView.query,
            snapshot: Object.freeze({
              revision: baseSnapshot.revision + 1,
              nodes: danglingAfterNodes,
              edges: baseSnapshot.edges,
            }),
          },
          changeSet: {
            beforeRevision: baseSnapshot.revision,
            revision: baseSnapshot.revision + 1,
            changes: [{ entity: 'node', id: peerNode, before: currentView.query.getNode(peerNode)!, after: null }],
          },
        },
      });
    } catch (error) {
      danglingErr = error;
    }
    check(
      danglingErr instanceof RendererError &&
        danglingErr.code === 'INVALID_DOCUMENT_UPDATE' &&
        danglingErr.details.reason === 'MISSING_EDGE_ENDPOINT',
      `Expected MISSING_EDGE_ENDPOINT on tampered node removal, got ${String(danglingErr)}.`,
    );
    check(target.innerHTML === currentHtml, 'Rejected tampered commits must preserve accepted DOM.');
  } finally {
    await renderer?.dispose();
    target.remove();
  }
}

export async function runLargeGraphIndexingCases(): Promise<readonly string[]> {
  await routedLargeGraphCommitDragAndHitTest();
  await straightEdgeLargeGraphDragAndHitTest();
  await routedOutOfSyncCommitValidation();
  await extremeFiniteCoordinatesAndViewportHitTest();
  await inPlaceDomUpdatesAndImmutableBaselineGuards();
  return [
    'routed-large-graph-commit-drag-hit-test',
    'straight-large-graph-drag-hit-test',
    'routed-out-of-sync-commit-validation',
    'extreme-finite-coordinates-and-viewport-hit-test',
    'in-place-dom-and-immutable-baseline-guards',
  ];
}
