import { createCanvasKernel, edgeId, nodeId, type CanvasEdge, type CanvasNode } from '@nodebraid/kernel';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError, type ScreenPoint } from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';

import { createSvgRenderer } from '../src';

const namespace = 'http://www.w3.org/2000/svg';
const nodeA = nodeId('capture-a');
const nodeB = nodeId('capture-b');
const edgeAB = edgeId('capture-edge');

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

function createTarget() {
  const element = document.createElementNS(namespace, 'svg');
  element.setAttribute('width', '400');
  element.setAttribute('height', '300');
  document.body.append(element);
  return element;
}

function createKernelGraph() {
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({
      id: nodeA,
      type: 'step',
      position: { x: 20, y: 30 },
      size: { width: 80, height: 40 },
      data: { tag: 'a' },
    });
    tx.nodes.add({
      id: nodeB,
      type: 'step',
      position: { x: 200, y: 30 },
      size: { width: 80, height: 40 },
      data: { tag: 'b' },
    });
    tx.edges.add({
      id: edgeAB,
      type: 'link',
      source: { nodeId: nodeA },
      target: { nodeId: nodeB },
      data: { tag: 'ab' },
    });
  });
  return kernel;
}

function expectRendererError(action: () => void, code: string, details: Record<string, unknown>, label: string): void {
  let caught: unknown;
  let threw = false;
  try {
    action();
  } catch (error) {
    threw = true;
    caught = error;
  }
  check(threw, `${label}: expected RendererError(${code}) to be thrown.`);
  check(
    caught instanceof RendererError && caught.code === code,
    `${label}: expected RendererError(${code}), got ${String(caught)}.`,
  );
  const actualDetails = (caught.details ?? {}) as Record<string, unknown>;
  for (const [key, expected] of Object.entries(details)) {
    check(
      actualDetails[key] === expected,
      `${label}: expected details.${key}=${String(expected)}, got ${String(actualDetails[key])}.`,
    );
  }
}

async function portSnapshotIndexedCapture(): Promise<void> {
  const target = createTarget();
  const renderer = createSvgRenderer({ target });
  const kernel = createKernelGraph();
  const view = kernel.read();
  try {
    renderer.updateDocument({ type: 'reset', view });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    const baselineHtml = target.innerHTML;

    // 1. Sparse ports.nodes array must reject with RendererError, never crash port queries with TypeError.
    const sparseNodes: Array<PortSnapshot['nodes'][number]> = [
      { nodeId: nodeA, ports: [{ id: 'out', role: 'source' }] },
    ];
    delete sparseNodes[0];
    expectRendererError(
      () =>
        renderer.updateDocument({
          type: 'reset',
          view,
          ports: { documentRevision: view.snapshot.revision, generation: 1, nodes: sparseNodes },
        }),
      'INVALID_DOCUMENT_UPDATE',
      { issue: 'INVALID_NODE_PORTS' },
      'sparse ports.nodes',
    );
    check(target.innerHTML === baselineHtml, 'sparse ports.nodes must preserve prior DOM.');

    // 2. Sparse candidate.ports array must reject with RendererError, never crash getPortDefinition.
    const sparsePorts: Array<{ readonly id: string; readonly role: 'source' | 'target' }> = [
      { id: 'out', role: 'source' },
    ];
    delete sparsePorts[0];
    expectRendererError(
      () =>
        renderer.updateDocument({
          type: 'reset',
          view,
          ports: {
            documentRevision: view.snapshot.revision,
            generation: 1,
            nodes: [{ nodeId: nodeA, ports: sparsePorts }],
          },
        }),
      'INVALID_DOCUMENT_UPDATE',
      { issue: 'INVALID_PORT_DEFINITION' },
      'sparse candidate.ports',
    );
    check(target.innerHTML === baselineHtml, 'sparse candidate.ports must preserve prior DOM.');

    // 3. Invalid numeric and non-number Proxy lengths on ports.nodes and candidate.ports must reject cleanly without coercion.
    let valueOfInvocations = 0;
    const badLengths: readonly unknown[] = [
      -1,
      0.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      0x1_0000_0000,
      1n,
      Symbol('len'),
      null,
      false,
      '',
      '0',
      {
        valueOf() {
          valueOfInvocations += 1;
          return 0;
        },
      },
    ];
    for (const badLength of badLengths) {
      const proxyNodes = new Proxy([], {
        get(source, prop, receiver) {
          if (prop === 'length') return badLength;
          return Reflect.get(source, prop, receiver);
        },
      });
      expectRendererError(
        () =>
          renderer.updateDocument({
            type: 'reset',
            view,
            ports: {
              documentRevision: view.snapshot.revision,
              generation: 1,
              nodes: proxyNodes as unknown as PortSnapshot['nodes'],
            },
          }),
        'INVALID_DOCUMENT_UPDATE',
        { issue: 'INVALID_NODE_PORTS' },
        `proxy ports.nodes length=${typeof badLength === 'symbol' ? 'symbol' : String(badLength)}`,
      );

      const proxyPorts = new Proxy([], {
        get(source, prop, receiver) {
          if (prop === 'length') return badLength;
          return Reflect.get(source, prop, receiver);
        },
      });
      expectRendererError(
        () =>
          renderer.updateDocument({
            type: 'reset',
            view,
            ports: {
              documentRevision: view.snapshot.revision,
              generation: 1,
              nodes: [{ nodeId: nodeA, ports: proxyPorts as unknown as PortSnapshot['nodes'][number]['ports'] }],
            },
          }),
        'INVALID_DOCUMENT_UPDATE',
        { issue: 'INVALID_PORT_DEFINITION' },
        `proxy candidate.ports length=${typeof badLength === 'symbol' ? 'symbol' : String(badLength)}`,
      );
    }
    check(valueOfInvocations === 0, 'Proxy length validation must never invoke valueOf coercion hooks.');

    // 4. Own .map / [Symbol.iterator] hooks must never be invoked, and each field is read once.
    const reads = {
      documentRevision: 0,
      generation: 0,
      nodes: 0,
      nodeId: 0,
      ports: 0,
      portId: 0,
      portRole: 0,
      mapHooks: 0,
      iterHooks: 0,
    };
    const portEntry = Object.defineProperties(
      {},
      {
        id: {
          enumerable: true,
          get() {
            reads.portId += 1;
            return reads.portId === 1 ? 'out' : '';
          },
        },
        role: {
          enumerable: true,
          get() {
            reads.portRole += 1;
            return reads.portRole === 1 ? 'source' : 'invalid';
          },
        },
      },
    );
    const portsList = [portEntry] as unknown as Array<{ readonly id: string; readonly role: 'source' | 'target' }>;
    Object.defineProperty(portsList, 'map', {
      value() {
        reads.mapHooks += 1;
        return [{ id: 'FORGED', role: 'target' }];
      },
    });
    Object.defineProperty(portsList, Symbol.iterator, {
      value() {
        reads.iterHooks += 1;
        return [][Symbol.iterator]();
      },
    });
    const nodePortsEntry = Object.defineProperties(
      {},
      {
        nodeId: {
          enumerable: true,
          get() {
            reads.nodeId += 1;
            return reads.nodeId === 1 ? nodeA : 'MISSING_NODE';
          },
        },
        ports: {
          enumerable: true,
          get() {
            reads.ports += 1;
            return reads.ports === 1 ? portsList : [];
          },
        },
      },
    );
    const nodesList = [nodePortsEntry] as unknown as PortSnapshot['nodes'];
    Object.defineProperty(nodesList, 'map', {
      value() {
        reads.mapHooks += 1;
        return [{ nodeId: 'FORGED_MISSING_NODE', ports: [] }];
      },
    });
    Object.defineProperty(nodesList, Symbol.iterator, {
      value() {
        reads.iterHooks += 1;
        return [][Symbol.iterator]();
      },
    });
    const portsSnapshot = Object.defineProperties(
      {},
      {
        documentRevision: {
          enumerable: true,
          get() {
            reads.documentRevision += 1;
            return reads.documentRevision === 1 ? view.snapshot.revision : -1;
          },
        },
        generation: {
          enumerable: true,
          get() {
            reads.generation += 1;
            return reads.generation === 1 ? 2 : -1;
          },
        },
        nodes: {
          enumerable: true,
          get() {
            reads.nodes += 1;
            return reads.nodes === 1 ? nodesList : [];
          },
        },
      },
    ) as unknown as PortSnapshot;

    let updatePortsReads = 0;
    const resetWithPortsGetter = Object.defineProperties(
      {},
      {
        type: { enumerable: true, value: 'reset' },
        view: { enumerable: true, value: view },
        ports: {
          enumerable: true,
          get() {
            updatePortsReads += 1;
            return updatePortsReads === 1 ? portsSnapshot : { documentRevision: -1, generation: -1, nodes: [] };
          },
        },
      },
    );
    renderer.updateDocument(resetWithPortsGetter as Parameters<typeof renderer.updateDocument>[0]);
    check(updatePortsReads === 1, `updateDocument must read update.ports once, got ${updatePortsReads}.`);
    check(
      reads.documentRevision === 1 &&
        reads.generation === 1 &&
        reads.nodes === 1 &&
        reads.nodeId === 1 &&
        reads.ports === 1 &&
        reads.portId === 1 &&
        reads.portRole === 1,
      `acceptPortSnapshot must read each field once, got ${JSON.stringify(reads)}.`,
    );
    check(
      reads.mapHooks === 0 && reads.iterHooks === 0,
      `acceptPortSnapshot must not invoke .map or iterator hooks, got ${JSON.stringify(reads)}.`,
    );
    const renderedPort = target.querySelector(
      '[data-nodebraid-port-node-id="capture-a"][data-nodebraid-port-id="out"]',
    );
    check(renderedPort !== null, 'Captured port must be projected into SVG DOM.');
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

async function sessionSnapshotSinglePass(): Promise<void> {
  const target = createTarget();
  const renderer = createSvgRenderer({ target });
  const kernel = createKernelGraph();
  const view = kernel.read();
  try {
    renderer.updateDocument({ type: 'reset', view });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    const baselineHtml = target.innerHTML;

    // 1. Sparse selection arrays must reject cleanly.
    const sparseNodeIds = [nodeA];
    delete sparseNodeIds[0];
    expectRendererError(
      () =>
        renderer.updateSession({
          selection: { nodeIds: sparseNodeIds, edgeIds: [] },
          viewport: { x: 0, y: 0, zoom: 1 },
        }),
      'INVALID_SESSION_SNAPSHOT',
      { issue: 'INVALID_SELECTION', field: 'nodeIds' },
      'sparse selection.nodeIds',
    );
    const sparseEdgeIds = [edgeAB];
    delete sparseEdgeIds[0];
    expectRendererError(
      () =>
        renderer.updateSession({
          selection: { nodeIds: [], edgeIds: sparseEdgeIds },
          viewport: { x: 0, y: 0, zoom: 1 },
        }),
      'INVALID_SESSION_SNAPSHOT',
      { issue: 'INVALID_SELECTION', field: 'edgeIds' },
      'sparse selection.edgeIds',
    );
    check(target.innerHTML === baselineHtml, 'Invalid sparse selection must preserve prior DOM.');

    // 2. Mutating getters & custom iterator/.map hooks must not bypass validation or corrupt SVG transform.
    const reads = {
      selection: 0,
      viewport: 0,
      nodeIds: 0,
      edgeIds: 0,
      x: 0,
      y: 0,
      zoom: 0,
      iterHooks: 0,
      mapHooks: 0,
    };
    const nodeIdsList = [nodeA];
    Object.defineProperty(nodeIdsList, Symbol.iterator, {
      value() {
        reads.iterHooks += 1;
        return ['MISSING_NODE'][Symbol.iterator]();
      },
    });
    Object.defineProperty(nodeIdsList, 'map', {
      value() {
        reads.mapHooks += 1;
        return ['MISSING_NODE'];
      },
    });
    const edgeIdsList = [edgeAB];
    Object.defineProperty(edgeIdsList, Symbol.iterator, {
      value() {
        reads.iterHooks += 1;
        return ['MISSING_EDGE'][Symbol.iterator]();
      },
    });
    const selectionObj = Object.defineProperties(
      {},
      {
        nodeIds: {
          enumerable: true,
          get() {
            reads.nodeIds += 1;
            return reads.nodeIds === 1 ? nodeIdsList : ['MISSING_NODE'];
          },
        },
        edgeIds: {
          enumerable: true,
          get() {
            reads.edgeIds += 1;
            return reads.edgeIds === 1 ? edgeIdsList : ['MISSING_EDGE'];
          },
        },
      },
    );
    const viewportObj = Object.defineProperties(
      {},
      {
        x: {
          enumerable: true,
          get() {
            reads.x += 1;
            return reads.x === 1 ? 15 : Number.NaN;
          },
        },
        y: {
          enumerable: true,
          get() {
            reads.y += 1;
            return reads.y === 1 ? 25 : Number.NaN;
          },
        },
        zoom: {
          enumerable: true,
          get() {
            reads.zoom += 1;
            return reads.zoom === 1 ? 2 : Number.NaN;
          },
        },
      },
    );
    const session = Object.defineProperties(
      {},
      {
        selection: {
          enumerable: true,
          get() {
            reads.selection += 1;
            return reads.selection === 1 ? selectionObj : null;
          },
        },
        viewport: {
          enumerable: true,
          get() {
            reads.viewport += 1;
            return reads.viewport === 1 ? viewportObj : null;
          },
        },
      },
    ) as unknown as SessionSnapshot;

    renderer.updateSession(session);
    check(
      reads.selection === 1 &&
        reads.viewport === 1 &&
        reads.nodeIds === 1 &&
        reads.edgeIds === 1 &&
        reads.x === 1 &&
        reads.y === 1 &&
        reads.zoom === 1,
      `updateSession must read each field once, got ${JSON.stringify(reads)}.`,
    );
    check(
      reads.iterHooks === 0 && reads.mapHooks === 0,
      `updateSession must not invoke iterator/.map hooks, got ${JSON.stringify(reads)}.`,
    );
    const rootTransform = target.querySelector('[data-nodebraid-renderer-svg-root]')?.getAttribute('transform');
    check(
      rootTransform === 'matrix(2 0 0 2 15 25)',
      `Expected captured viewport transform matrix(2 0 0 2 15 25), got ${String(rootTransform)}.`,
    );
    const selectedNode = target.querySelector('[data-nodebraid-node-id="capture-a"]');
    const selectedEdge = target.querySelector('[data-nodebraid-edge-id="capture-edge"]');
    check(
      selectedNode?.getAttribute('data-nodebraid-selected') === 'true' &&
        selectedEdge?.getAttribute('data-nodebraid-selected') === 'true',
      'Captured selection must be applied to node and edge.',
    );
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

async function hitTestScreenPointSingleRead(): Promise<void> {
  const target = createTarget();
  const renderer = createSvgRenderer({ target });
  const kernel = createKernelGraph();
  try {
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    let xReads = 0;
    let yReads = 0;
    const point = Object.defineProperties(
      {},
      {
        x: {
          enumerable: true,
          get() {
            xReads += 1;
            return xReads === 1 ? 50 : Number.NaN;
          },
        },
        y: {
          enumerable: true,
          get() {
            yReads += 1;
            return yReads === 1 ? 45 : Number.NaN;
          },
        },
      },
    ) as unknown as ScreenPoint;

    const hit = renderer.hitTest(point);
    check(xReads === 1 && yReads === 1, `hitTest must read point.x and point.y once, got x=${xReads}, y=${yReads}.`);
    check(
      hit !== null && hit.type === 'node' && hit.nodeId === nodeA && hit.worldPoint.x === 50 && hit.worldPoint.y === 45,
      `Expected node hit for capture-a at (50, 45), got ${JSON.stringify(hit)}.`,
    );

    // Invalid x must fail before reading y.
    let yAfterInvalidX = 0;
    const badX = Object.defineProperties(
      {},
      {
        x: { enumerable: true, value: Number.NaN },
        y: {
          enumerable: true,
          get() {
            yAfterInvalidX += 1;
            return 10;
          },
        },
      },
    ) as unknown as ScreenPoint;
    expectRendererError(() => renderer.hitTest(badX), 'INVALID_SCREEN_POINT', { field: 'x' }, 'invalid point.x');
    check(yAfterInvalidX === 0, 'Invalid point.x must not read point.y.');
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

async function documentUpdateSinglePass(): Promise<void> {
  const target = createTarget();
  const renderer = createSvgRenderer({ target });
  const kernel = createKernelGraph();
  const baseView = kernel.read();
  try {
    // 1. Sparse nodes/edges arrays on reset must reject cleanly.
    const sparseNodes = [...baseView.snapshot.nodes];
    delete sparseNodes[0];
    expectRendererError(
      () =>
        renderer.updateDocument({
          type: 'reset',
          view: {
            query: baseView.query,
            snapshot: { revision: baseView.snapshot.revision, nodes: sparseNodes, edges: [] },
          },
        }),
      'INVALID_DOCUMENT_UPDATE',
      { issue: 'INVALID_DOCUMENT_SNAPSHOT', field: 'nodes', reason: 'INVALID_ID' },
      'sparse reset snapshot.nodes',
    );

    // 1b. Sparse or exotic-length edge.waypoints arrays must reject cleanly.
    const sparseWaypoints: Array<{ readonly x: number; readonly y: number }> = [{ x: 140, y: 60 }];
    delete sparseWaypoints[0];
    const baseEdge = baseView.snapshot.edges[0]!;
    expectRendererError(
      () =>
        renderer.updateDocument({
          type: 'reset',
          view: {
            query: baseView.query,
            snapshot: {
              revision: baseView.snapshot.revision,
              nodes: baseView.snapshot.nodes,
              edges: [{ ...baseEdge, waypoints: sparseWaypoints }],
            },
          },
        }),
      'INVALID_DOCUMENT_UPDATE',
      { issue: 'INVALID_DOCUMENT_SNAPSHOT', field: 'edges', reason: 'INVALID_ENTITY' },
      'sparse reset edge.waypoints',
    );
    const negativeLengthWaypoints = new Proxy([] as Array<{ readonly x: number; readonly y: number }>, {
      get(proxyTarget, prop, receiver) {
        if (prop === 'length') return -1;
        return Reflect.get(proxyTarget, prop, receiver);
      },
    });
    expectRendererError(
      () =>
        renderer.updateDocument({
          type: 'reset',
          view: {
            query: baseView.query,
            snapshot: {
              revision: baseView.snapshot.revision,
              nodes: baseView.snapshot.nodes,
              edges: [{ ...baseEdge, waypoints: negativeLengthWaypoints }],
            },
          },
        }),
      'INVALID_DOCUMENT_UPDATE',
      { issue: 'INVALID_DOCUMENT_SNAPSHOT', field: 'edges', reason: 'INVALID_ENTITY' },
      'negative-length proxy reset edge.waypoints',
    );

    // 2. Single-read getters & anti-.map/iterator hooks on reset.
    const opaqueData = { marker: Symbol('opaque') };
    const reads = {
      type: 0,
      view: 0,
      snapshot: 0,
      nodeId: 0,
      nodeType: 0,
      px: 0,
      py: 0,
      width: 0,
      height: 0,
      nodeData: 0,
      edgeId: 0,
      sourceNodeId: 0,
      targetNodeId: 0,
      edgeData: 0,
      mapHooks: 0,
      iterHooks: 0,
    };
    const getterNodeA = Object.defineProperties(
      {},
      {
        id: {
          enumerable: true,
          get() {
            reads.nodeId += 1;
            return reads.nodeId === 1 ? nodeA : 'WRONG';
          },
        },
        type: {
          enumerable: true,
          get() {
            reads.nodeType += 1;
            return reads.nodeType === 1 ? 'step' : 123;
          },
        },
        position: {
          enumerable: true,
          value: Object.defineProperties(
            {},
            {
              x: {
                enumerable: true,
                get() {
                  reads.px += 1;
                  return reads.px === 1 ? 20 : Number.NaN;
                },
              },
              y: {
                enumerable: true,
                get() {
                  reads.py += 1;
                  return reads.py === 1 ? 30 : Number.NaN;
                },
              },
            },
          ),
        },
        size: {
          enumerable: true,
          value: Object.defineProperties(
            {},
            {
              width: {
                enumerable: true,
                get() {
                  reads.width += 1;
                  return reads.width === 1 ? 80 : -1;
                },
              },
              height: {
                enumerable: true,
                get() {
                  reads.height += 1;
                  return reads.height === 1 ? 40 : -1;
                },
              },
            },
          ),
        },
        data: {
          enumerable: true,
          get() {
            reads.nodeData += 1;
            return opaqueData;
          },
        },
      },
    ) as unknown as CanvasNode;
    const plainNodeB: CanvasNode = {
      id: nodeB,
      type: 'step',
      position: { x: 200, y: 30 },
      size: { width: 80, height: 40 },
      data: null,
    };
    const getterEdge = Object.defineProperties(
      {},
      {
        id: {
          enumerable: true,
          get() {
            reads.edgeId += 1;
            return reads.edgeId === 1 ? edgeAB : 'WRONG_EDGE';
          },
        },
        type: { enumerable: true, value: 'link' },
        source: {
          enumerable: true,
          value: Object.defineProperties(
            {},
            {
              nodeId: {
                enumerable: true,
                get() {
                  reads.sourceNodeId += 1;
                  return reads.sourceNodeId === 1 ? nodeA : 'MISSING';
                },
              },
            },
          ),
        },
        target: {
          enumerable: true,
          value: Object.defineProperties(
            {},
            {
              nodeId: {
                enumerable: true,
                get() {
                  reads.targetNodeId += 1;
                  return reads.targetNodeId === 1 ? nodeB : 'MISSING';
                },
              },
            },
          ),
        },
        data: {
          enumerable: true,
          get() {
            reads.edgeData += 1;
            return opaqueData;
          },
        },
      },
    ) as unknown as CanvasEdge;

    const resetNodes: CanvasNode[] = [getterNodeA, plainNodeB];
    Object.defineProperty(resetNodes, 'map', {
      value() {
        reads.mapHooks += 1;
        return [{ id: 'FORGED', type: 'x', position: { x: Number.NaN, y: 0 }, data: null }];
      },
    });
    Object.defineProperty(resetNodes, Symbol.iterator, {
      value() {
        reads.iterHooks += 1;
        return [][Symbol.iterator]();
      },
    });
    const resetEdges: CanvasEdge[] = [getterEdge];
    Object.defineProperty(resetEdges, 'map', {
      value() {
        reads.mapHooks += 1;
        return [];
      },
    });
    Object.defineProperty(resetEdges, Symbol.iterator, {
      value() {
        reads.iterHooks += 1;
        return [][Symbol.iterator]();
      },
    });
    const resetView = Object.defineProperties(
      {},
      {
        query: { enumerable: true, value: baseView.query },
        snapshot: {
          enumerable: true,
          get() {
            reads.snapshot += 1;
            return { revision: 1, nodes: resetNodes, edges: resetEdges };
          },
        },
      },
    );
    const resetUpdate = Object.defineProperties(
      {},
      {
        type: {
          enumerable: true,
          get() {
            reads.type += 1;
            return reads.type === 1 ? 'reset' : 'commit';
          },
        },
        view: {
          enumerable: true,
          get() {
            reads.view += 1;
            return resetView;
          },
        },
      },
    );

    renderer.updateDocument(resetUpdate as Parameters<typeof renderer.updateDocument>[0]);
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    check(
      reads.type === 1 &&
        reads.view === 1 &&
        reads.snapshot === 1 &&
        reads.nodeId === 1 &&
        reads.nodeType === 1 &&
        reads.px === 1 &&
        reads.py === 1 &&
        reads.width === 1 &&
        reads.height === 1 &&
        reads.nodeData === 1 &&
        reads.edgeId === 1 &&
        reads.sourceNodeId === 1 &&
        reads.targetNodeId === 1 &&
        reads.edgeData === 1,
      `reset updateDocument must read each field once, got ${JSON.stringify(reads)}.`,
    );
    check(
      reads.mapHooks === 0 && reads.iterHooks === 0,
      `reset updateDocument must not invoke .map/iterator hooks, got ${JSON.stringify(reads)}.`,
    );
    const renderedNodeA = target.querySelector('[data-nodebraid-node-id="capture-a"]');
    check(
      renderedNodeA?.getAttribute('x') === '20' && renderedNodeA?.getAttribute('y') === '30',
      `Expected captured node A at (20, 30), got (${renderedNodeA?.getAttribute('x')}, ${renderedNodeA?.getAttribute('y')}).`,
    );

    // 3. Commit with sparse changeSet.changes rejects cleanly.
    const movedNodeA: CanvasNode = {
      id: nodeA,
      type: 'step',
      position: { x: 60, y: 30 },
      size: { width: 80, height: 40 },
      data: opaqueData,
    };
    const beforeNodeA: CanvasNode = {
      id: nodeA,
      type: 'step',
      position: { x: 20, y: 30 },
      size: { width: 80, height: 40 },
      data: opaqueData,
    };
    const plainEdge: CanvasEdge = {
      id: edgeAB,
      type: 'link',
      source: { nodeId: nodeA },
      target: { nodeId: nodeB },
      data: opaqueData,
    };
    const sparseChanges = [{ entity: 'node' as const, id: nodeA, before: beforeNodeA, after: movedNodeA }];
    delete sparseChanges[0];
    expectRendererError(
      () =>
        renderer.updateDocument({
          type: 'commit',
          commit: {
            before: {
              query: baseView.query,
              snapshot: { revision: 1, nodes: [beforeNodeA, plainNodeB], edges: [plainEdge] },
            },
            after: {
              query: baseView.query,
              snapshot: { revision: 2, nodes: [movedNodeA, plainNodeB], edges: [plainEdge] },
            },
            changeSet: { beforeRevision: 1, revision: 2, changes: sparseChanges },
          },
        }),
      'INVALID_DOCUMENT_UPDATE',
      { issue: 'INVALID_DOCUMENT_COMMIT' },
      'sparse commit changeSet.changes',
    );

    // 4. Commit single-read getters and anti-.map/iterator hooks on after.snapshot and changeSet.changes.
    let commitAfterXReads = 0;
    let commitChangeXReads = 0;
    let commitHookCalls = 0;
    const commitAfterNodeA = {
      id: nodeA,
      type: 'step',
      position: {
        get x() {
          commitAfterXReads += 1;
          return commitAfterXReads === 1 ? 75 : Number.NaN;
        },
        y: 30,
      },
      size: { width: 80, height: 40 },
      data: opaqueData,
    } as unknown as CanvasNode;
    const commitChangeAfterNodeA = {
      id: nodeA,
      type: 'step',
      position: {
        get x() {
          commitChangeXReads += 1;
          return commitChangeXReads === 1 ? 75 : Number.NaN;
        },
        y: 30,
      },
      size: { width: 80, height: 40 },
      data: opaqueData,
    } as unknown as CanvasNode;
    const afterNodes: CanvasNode[] = [commitAfterNodeA, plainNodeB];
    Object.defineProperty(afterNodes, 'map', {
      value() {
        commitHookCalls += 1;
        return [];
      },
    });
    Object.defineProperty(afterNodes, Symbol.iterator, {
      value() {
        commitHookCalls += 1;
        return [][Symbol.iterator]();
      },
    });
    const changesList = [{ entity: 'node' as const, id: nodeA, before: beforeNodeA, after: commitChangeAfterNodeA }];
    Object.defineProperty(changesList, 'map', {
      value() {
        commitHookCalls += 1;
        return [];
      },
    });
    Object.defineProperty(changesList, Symbol.iterator, {
      value() {
        commitHookCalls += 1;
        return [][Symbol.iterator]();
      },
    });

    renderer.updateDocument({
      type: 'commit',
      commit: {
        before: {
          query: baseView.query,
          snapshot: { revision: 1, nodes: [beforeNodeA, plainNodeB], edges: [plainEdge] },
        },
        after: { query: baseView.query, snapshot: { revision: 2, nodes: afterNodes, edges: [plainEdge] } },
        changeSet: { beforeRevision: 1, revision: 2, changes: changesList },
      },
    });

    check(
      commitAfterXReads === 1 && commitChangeXReads === 1 && commitHookCalls === 0,
      `commit updateDocument must read each field once without hooks: afterX=${commitAfterXReads}, changeX=${commitChangeXReads}, hooks=${commitHookCalls}.`,
    );
    check(
      target.querySelector('[data-nodebraid-node-id="capture-a"]')?.getAttribute('x') === '75',
      `Expected committed node A at x=75, got ${target.querySelector('[data-nodebraid-node-id="capture-a"]')?.getAttribute('x')}.`,
    );
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

async function interactionProjectionSinglePass(): Promise<void> {
  const target = createTarget();
  const kernel = createKernelGraph();
  const renderer = createSvgRenderer({ target });
  try {
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    let nodesReads = 0;
    let nodeIdReads = 0;
    let basePositionReads = 0;
    let positionReads = 0;
    let hookCalls = 0;
    const candidate = {
      get nodeId() {
        nodeIdReads += 1;
        return nodeIdReads === 1 ? nodeA : nodeB;
      },
      get basePosition() {
        basePositionReads += 1;
        return basePositionReads === 1 ? { x: 20, y: 30 } : (null as never);
      },
      get position() {
        positionReads += 1;
        return positionReads === 1 ? { x: 90, y: 110 } : (null as never);
      },
    };
    const dragNodes = [candidate];
    Object.defineProperty(dragNodes, 'map', {
      value() {
        hookCalls += 1;
        return [];
      },
    });
    Object.defineProperty(dragNodes, Symbol.iterator, {
      value() {
        hookCalls += 1;
        return [][Symbol.iterator]();
      },
    });
    renderer.updateInteraction({
      type: 'node-drag',
      get nodes() {
        nodesReads += 1;
        return nodesReads === 1 ? dragNodes : ([] as never);
      },
    } as unknown as InteractionProjection);
    check(
      nodesReads === 1 && nodeIdReads === 1 && basePositionReads === 1 && positionReads === 1 && hookCalls === 0,
      `node-drag must read each field once without array hooks: nodes=${nodesReads}, nodeId=${nodeIdReads}, base=${basePositionReads}, pos=${positionReads}, hooks=${hookCalls}.`,
    );
    check(
      target.querySelector('[data-nodebraid-node-id="capture-a"]')?.getAttribute('x') === '90',
      'node-drag projection should apply single-pass captured coordinates.',
    );

    const beforeInvalidDragDom = target.innerHTML;
    let dragValueOfCalls = 0;
    const invalidDragLengths: readonly unknown[] = [
      -1,
      0.5,
      Number.NaN,
      '1',
      Symbol('drag-length'),
      1n,
      0x1_0000_0000,
      {
        valueOf() {
          dragValueOfCalls += 1;
          return 1;
        },
      },
    ];
    for (const invalidLength of invalidDragLengths) {
      const lengthProxy = new Proxy([{ nodeId: nodeA, basePosition: { x: 20, y: 30 }, position: { x: 50, y: 60 } }], {
        get(backing, key, receiver) {
          if (key === 'length') return invalidLength;
          return Reflect.get(backing, key, receiver);
        },
      });
      expectRendererError(
        () => renderer.updateInteraction({ type: 'node-drag', nodes: lengthProxy as never }),
        'INVALID_INTERACTION_PROJECTION',
        { issue: 'INVALID_PROJECTION_STRUCTURE', field: 'nodes' },
        `node-drag invalid length ${String(invalidLength)}`,
      );
    }
    check(dragValueOfCalls === 0, `node-drag invalid length must not invoke valueOf, got ${dragValueOfCalls}.`);

    const sparseDragNodes: unknown[] = [];
    sparseDragNodes.length = 1;
    Object.setPrototypeOf(sparseDragNodes, {
      0: { nodeId: nodeA, basePosition: { x: 20, y: 30 }, position: { x: 50, y: 60 } },
    });
    expectRendererError(
      () => renderer.updateInteraction({ type: 'node-drag', nodes: sparseDragNodes as never }),
      'INVALID_INTERACTION_PROJECTION',
      { issue: 'INVALID_PROJECTION_STRUCTURE', field: 'nodes[0]' },
      'node-drag sparse hole',
    );
    check(target.innerHTML === beforeInvalidDragDom, 'Invalid node-drag projections must preserve previous DOM.');

    let baseViewportReads = 0;
    let viewportReads = 0;
    renderer.updateInteraction({
      type: 'viewport-pan',
      get baseViewport() {
        baseViewportReads += 1;
        return baseViewportReads === 1 ? { x: 0, y: 0, zoom: 1 } : (null as never);
      },
      get viewport() {
        viewportReads += 1;
        return viewportReads === 1 ? { x: 15, y: 25, zoom: 1 } : (null as never);
      },
    } as unknown as InteractionProjection);
    check(
      baseViewportReads === 1 && viewportReads === 1,
      `viewport-pan must read baseViewport and viewport once: base=${baseViewportReads}, viewport=${viewportReads}.`,
    );

    let rectReads = 0;
    renderer.updateInteraction({
      type: 'box-selection',
      get rect() {
        rectReads += 1;
        return rectReads === 1 ? { x: 4, y: 6, width: 40, height: 30 } : (null as never);
      },
    } as unknown as InteractionProjection);
    check(rectReads === 1, `box-selection must read rect once, got ${rectReads}.`);

    const beforeInvalidOverlayDom = target.innerHTML;
    let overlayValueOfCalls = 0;
    const invalidOverlayLengths: readonly unknown[] = [
      -1,
      0.5,
      Number.NaN,
      '0',
      Symbol('overlay-length'),
      1n,
      0x1_0000_0000,
      {
        valueOf() {
          overlayValueOfCalls += 1;
          return 0;
        },
      },
    ];
    for (const invalidLength of invalidOverlayLengths) {
      const pathsProxy = new Proxy([{ kind: 'lasso', points: [] }], {
        get(backing, key, receiver) {
          if (key === 'length') return invalidLength;
          return Reflect.get(backing, key, receiver);
        },
      });
      expectRendererError(
        () => renderer.updateInteraction({ type: 'transient-overlay', paths: pathsProxy as never }),
        'INVALID_INTERACTION_PROJECTION',
        { issue: 'INVALID_PROJECTION_STRUCTURE', field: 'paths' },
        `transient-overlay paths invalid length ${String(invalidLength)}`,
      );

      const pointsProxy = new Proxy([{ x: 1, y: 2 }], {
        get(backing, key, receiver) {
          if (key === 'length') return invalidLength;
          return Reflect.get(backing, key, receiver);
        },
      });
      expectRendererError(
        () =>
          renderer.updateInteraction({
            type: 'transient-overlay',
            paths: [{ kind: 'lasso', points: pointsProxy as never }],
          }),
        'INVALID_INTERACTION_PROJECTION',
        { issue: 'INVALID_PROJECTION_STRUCTURE', field: 'paths[0].points' },
        `transient-overlay points invalid length ${String(invalidLength)}`,
      );
    }
    check(
      overlayValueOfCalls === 0,
      `transient-overlay invalid length must not invoke valueOf, got ${overlayValueOfCalls}.`,
    );

    const sparsePaths: unknown[] = [];
    sparsePaths.length = 1;
    Object.setPrototypeOf(sparsePaths, { 0: { kind: 'lasso', points: [] } });
    expectRendererError(
      () => renderer.updateInteraction({ type: 'transient-overlay', paths: sparsePaths as never }),
      'INVALID_INTERACTION_PROJECTION',
      { issue: 'INVALID_PROJECTION_STRUCTURE', field: 'paths[0]' },
      'transient-overlay sparse paths hole',
    );

    const sparsePoints: unknown[] = [];
    sparsePoints.length = 1;
    Object.setPrototypeOf(sparsePoints, { 0: { x: 10, y: 20 } });
    expectRendererError(
      () =>
        renderer.updateInteraction({
          type: 'transient-overlay',
          paths: [{ kind: 'lasso', points: sparsePoints as never }],
        }),
      'INVALID_INTERACTION_PROJECTION',
      { issue: 'INVALID_PROJECTION_STRUCTURE', field: 'paths[0].points[0]' },
      'transient-overlay sparse points hole',
    );
    check(target.innerHTML === beforeInvalidOverlayDom, 'Invalid transient-overlay must preserve previous DOM.');
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

async function pointerCaptureInvalidDetails(): Promise<void> {
  const target = createTarget();
  const kernel = createKernelGraph();
  const renderer = createSvgRenderer({ target });
  try {
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    const cases: readonly [unknown, Record<string, unknown>, string][] = [
      [999, { pointerId: 999 }, 'inactive finite integer'],
      [-1, { pointerId: -1 }, 'negative finite integer'],
      [1.5, { pointerId: 1.5 }, 'fractional finite number'],
      [Number.NaN, { receivedNumber: 'nan' }, 'NaN'],
      [Number.POSITIVE_INFINITY, { receivedNumber: 'positive-infinity' }, '+Infinity'],
      [Number.NEGATIVE_INFINITY, { receivedNumber: 'negative-infinity' }, '-Infinity'],
      [undefined, { receivedType: 'undefined' }, 'undefined'],
      [null, { receivedType: 'null' }, 'null'],
      ['1', { receivedType: 'string' }, 'string'],
      [Symbol('pointer'), { receivedType: 'symbol' }, 'symbol'],
      [1n, { receivedType: 'bigint' }, 'bigint'],
      [{}, { receivedType: 'object' }, 'object'],
      [() => undefined, { receivedType: 'function' }, 'function'],
    ];
    for (const [invalidPointerId, expectedDetails, label] of cases) {
      expectRendererError(
        () => renderer.capturePointer(invalidPointerId as never),
        'INVALID_POINTER',
        expectedDetails,
        `capturePointer(${label})`,
      );
      expectRendererError(
        () => renderer.releasePointer(invalidPointerId as never),
        'INVALID_POINTER',
        expectedDetails,
        `releasePointer(${label})`,
      );
    }
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

async function interactionEdgeGeometryOverflow(): Promise<void> {
  const target = createTarget();
  const kernel = createKernelGraph();
  const renderer = createSvgRenderer({
    target,
    edges: {
      resolve: () => ({ path: 'bezier' }),
      previewPath: 'bezier',
    },
  });
  try {
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    renderer.updateInteraction({ type: 'box-selection', rect: { x: 5, y: 5, width: 25, height: 25 } });
    const previousDom = target.innerHTML;

    expectRendererError(
      () =>
        renderer.updateInteraction({
          type: 'connection-preview',
          source: { nodeId: nodeA, role: 'source' },
          pointerWorldPoint: { x: -Number.MAX_VALUE, y: 0 },
          target: { type: 'none' },
        }),
      'INVALID_INTERACTION_PROJECTION',
      { issue: 'NON_FINITE_EDGE_GEOMETRY' },
      'connection-preview non-finite edge geometry',
    );
    check(target.innerHTML === previousDom, 'connection-preview overflow must roll back DOM cleanly.');

    expectRendererError(
      () =>
        renderer.updateInteraction({
          type: 'edge-reconnection',
          edgeId: edgeAB,
          endpoint: 'target',
          fixedAnchor: { nodeId: nodeA, role: 'source' },
          pointerWorldPoint: { x: -Number.MAX_VALUE, y: 0 },
          target: { type: 'none' },
        }),
      'INVALID_INTERACTION_PROJECTION',
      { issue: 'NON_FINITE_EDGE_GEOMETRY' },
      'edge-reconnection non-finite edge geometry',
    );
    check(target.innerHTML === previousDom, 'edge-reconnection overflow must roll back DOM cleanly.');

    expectRendererError(
      () =>
        renderer.updateInteraction({
          type: 'node-drag',
          nodes: [{ nodeId: nodeB, basePosition: { x: 200, y: 30 }, position: { x: -Number.MAX_VALUE, y: 0 } }],
        }),
      'INVALID_INTERACTION_PROJECTION',
      { issue: 'NON_FINITE_EDGE_GEOMETRY' },
      'node-drag non-finite edge geometry',
    );
    check(target.innerHTML === previousDom, 'node-drag overflow must roll back DOM cleanly.');

    renderer.updateInteraction({
      type: 'connection-preview',
      source: { nodeId: nodeA, role: 'source' },
      pointerWorldPoint: { x: -Number.MAX_VALUE / 2, y: 50 },
      target: { type: 'none' },
    });
    const beforeOverflowCommitDom = target.innerHTML;
    const baselineNodes = kernel.read().snapshot.nodes;
    const overflowCommit = kernel.transact((tx) => {
      for (const node of baselineNodes) {
        tx.nodes.replace(node.id, { ...node, position: { x: Number.MAX_VALUE, y: 30 } });
      }
    });
    check(overflowCommit !== null, 'Expected overflow commit to produce a CanvasCommit.');
    expectRendererError(
      () => renderer.updateDocument({ type: 'commit', commit: overflowCommit }),
      'INVALID_DOCUMENT_UPDATE',
      { issue: 'NON_FINITE_EDGE_GEOMETRY' },
      'commit with retained connection-preview non-finite edge geometry',
    );
    check(target.innerHTML === beforeOverflowCommitDom, 'commit preview overflow must roll back DOM cleanly.');

    const overflowKernel = createCanvasKernel();
    overflowKernel.transact((tx) => {
      tx.nodes.add({ id: nodeA, type: 'step', position: { x: 20, y: 30 }, size: { width: 80, height: 40 }, data: {} });
      tx.nodes.add({
        id: nodeB,
        type: 'step',
        position: { x: -Number.MAX_VALUE, y: 0 },
        size: { width: 80, height: 40 },
        data: {},
      });
      tx.edges.add({ id: edgeAB, type: 'link', source: { nodeId: nodeA }, target: { nodeId: nodeB }, data: {} });
    });
    expectRendererError(
      () => renderer.updateDocument({ type: 'reset', view: overflowKernel.read() }),
      'INVALID_DOCUMENT_UPDATE',
      { issue: 'NON_FINITE_EDGE_GEOMETRY' },
      'reset non-finite edge geometry',
    );
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

export async function runBoundaryCaptureCases(): Promise<readonly string[]> {
  const results: string[] = [];
  for (const [name, run] of [
    ['port-snapshot-indexed-capture', portSnapshotIndexedCapture],
    ['session-snapshot-single-pass', sessionSnapshotSinglePass],
    ['hit-test-screen-point-single-read', hitTestScreenPointSingleRead],
    ['document-update-single-pass', documentUpdateSinglePass],
    ['interaction-projection-single-pass', interactionProjectionSinglePass],
    ['pointer-capture-invalid-details', pointerCaptureInvalidDetails],
    ['interaction-edge-geometry-overflow', interactionEdgeGeometryOverflow],
  ] as const) {
    await run();
    results.push(name);
  }
  return results;
}
