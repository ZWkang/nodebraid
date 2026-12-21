import { describe, expect, test } from 'bun:test';

import type { InteractionProjection } from '@nodebraid/interaction-api';
import { createCanvasKernel, edgeId, nodeId, type CanvasEdge, type CanvasNode } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError, type RendererDocumentUpdate, type ScreenPoint } from '@nodebraid/renderer-api';
import type { SessionSnapshot, Viewport } from '@nodebraid/session-api';

import { hitTestProjection, type HitTestScene } from '../src/hit-test';
import { normalizeWheelInput } from '../src/input-normalization';
import { acceptInteractionProjection } from '../src/interaction-projection';
import { buildProjectionSnapshot, resolveOverlayGeometryValue } from '../src/overlay-geometry';
import { acceptPortSnapshot, acceptRendererDocumentUpdate, acceptSessionSnapshot } from '../src/renderer-state';

describe('SVG overlay-geometry visibility, cross-realm WheelEvent, and array isRecord guards', () => {
  test('computes overlay visible accurately under positive-pan tiny-zoom and overflowing world extents', () => {
    const kernel = createCanvasKernel();
    const posNode = nodeId('pos');
    const negNode = nodeId('neg');
    const hugeNode = nodeId('huge');
    const edge1 = edgeId('e1');
    kernel.transact((tx) => {
      tx.nodes.add({
        id: posNode,
        type: 'step',
        position: { x: 10, y: 20 },
        size: { width: 100, height: 50 },
        data: null,
      });
      tx.nodes.add({
        id: negNode,
        type: 'step',
        position: { x: -50, y: -50 },
        size: { width: 0, height: 0 },
        data: null,
      });
      tx.nodes.add({
        id: hugeNode,
        type: 'step',
        position: { x: 1.5e308, y: 0 },
        size: { width: 1e308, height: 100 },
        data: null,
      });
      tx.edges.add({ id: edge1, type: 'flow', source: { nodeId: posNode }, target: { nodeId: negNode }, data: null });
    });
    const snapshot = kernel.read().snapshot;
    const nodesById = new Map(snapshot.nodes.map((node) => [node.id, node]));
    const edgesById = new Map(snapshot.edges.map((edge) => [edge.id, edge]));
    const lookup = {
      getNode: (id: ReturnType<typeof nodeId>) => nodesById.get(id),
      getEdge: (id: ReturnType<typeof edgeId>) => edgesById.get(id),
    };
    const ports: PortSnapshot = Object.freeze({
      documentRevision: snapshot.revision,
      generation: 1,
      nodes: Object.freeze([
        Object.freeze({
          nodeId: posNode,
          ports: Object.freeze([Object.freeze({ id: 'out', role: 'source', side: 'right' })]),
        }),
      ]),
    });

    const resolve = (viewport: Viewport, target: Parameters<typeof resolveOverlayGeometryValue>[0]) => {
      const projection = buildProjectionSnapshot(
        snapshot,
        { viewport, selection: { nodeIds: [], edgeIds: [] } },
        null,
        { width: 800, height: 600 },
      );
      return resolveOverlayGeometryValue(target, lookup, ports, projection, undefined);
    };

    const onScreenVp: Viewport = { x: 100, y: 100, zoom: 1e-307 };
    expect(resolve(onScreenVp, { type: 'node', nodeId: posNode })!.visible).toBeTrue();
    expect(resolve(onScreenVp, { type: 'port', nodeId: posNode, portId: 'out' })!.visible).toBeTrue();
    expect(resolve(onScreenVp, { type: 'edge-label', edgeId: edge1 })!.visible).toBeTrue();

    const offScreenVp: Viewport = { x: 1000, y: 1000, zoom: 1e-307 };
    expect(resolve(offScreenVp, { type: 'node', nodeId: negNode })!.visible).toBeFalse();
    expect(resolve(offScreenVp, { type: 'port', nodeId: posNode, portId: 'out' })!.visible).toBeFalse();
    expect(resolve(offScreenVp, { type: 'edge-label', edgeId: edge1 })!.visible).toBeFalse();

    expect(resolve({ x: -100, y: -100, zoom: 1e-307 }, { type: 'node', nodeId: posNode })!.visible).toBeFalse();

    expect(resolve({ x: -1.9, y: 0, zoom: 1e-308 }, { type: 'node', nodeId: hugeNode })!.visible).toBeTrue();
    expect(resolve({ x: -3.0, y: 0, zoom: 1e-308 }, { type: 'node', nodeId: hugeNode })!.visible).toBeFalse();

    // Float64 absorption & subnormal underflow boundary cases:
    const edgeCasesKernel = createCanvasKernel();
    const absorbNode = nodeId('absorb');
    const tinyOffsetNode = nodeId('tiny-offset');
    const farRightNode = nodeId('far-right');
    const nearEdgeNode = nodeId('near-edge');
    const leftSubnormalNode = nodeId('left-subnormal');
    edgeCasesKernel.transact((tx) => {
      tx.nodes.add({
        id: absorbNode,
        type: 'step',
        position: { x: 100, y: 0 },
        size: { width: 100, height: 50 },
        data: null,
      });
      tx.nodes.add({
        id: tinyOffsetNode,
        type: 'step',
        position: { x: 1e-14, y: 0 },
        size: { width: 10, height: 10 },
        data: null,
      });
      tx.nodes.add({
        id: farRightNode,
        type: 'step',
        position: { x: 1e290, y: 0 },
        size: { width: 10, height: 10 },
        data: null,
      });
      tx.nodes.add({
        id: nearEdgeNode,
        type: 'step',
        position: { x: 1200, y: 0 },
        size: { width: 10, height: 10 },
        data: null,
      });
      tx.nodes.add({
        id: leftSubnormalNode,
        type: 'step',
        position: { x: -0.2, y: 0 },
        size: { width: 0.1, height: 10 },
        data: null,
      });
    });
    const edgeSnap = edgeCasesKernel.read().snapshot;
    const edgeNodes = new Map(edgeSnap.nodes.map((node) => [node.id, node]));
    const edgeLookup = {
      getNode: (id: ReturnType<typeof nodeId>) => edgeNodes.get(id),
      getEdge: () => undefined,
    };
    const edgePorts: PortSnapshot = Object.freeze({
      documentRevision: edgeSnap.revision,
      generation: 0,
      nodes: Object.freeze([]),
    });
    const resolveEdge = (viewport: Viewport, id: ReturnType<typeof nodeId>) => {
      const projection = buildProjectionSnapshot(
        edgeSnap,
        { viewport, selection: { nodeIds: [], edgeIds: [] } },
        null,
        { width: 800, height: 600 },
      );
      return resolveOverlayGeometryValue({ type: 'node', nodeId: id }, edgeLookup, edgePorts, projection, undefined)!;
    };
    expect(resolveEdge({ x: 800, y: 0, zoom: 1e-16 }, absorbNode).visible).toBeFalse();
    expect(resolveEdge({ x: 800, y: 0, zoom: 1 }, tinyOffsetNode).visible).toBeFalse();
    expect(resolveEdge({ x: 800, y: 0, zoom: 1e-307 }, farRightNode).visible).toBeFalse();
    expect(resolveEdge({ x: 800 - 2 ** -43, y: 0, zoom: 1e-16 }, nearEdgeNode).visible).toBeFalse();
    expect(resolveEdge({ x: 0, y: 0, zoom: Number.MIN_VALUE }, leftSubnormalNode).visible).toBeFalse();
  });

  test('normalizeWheelInput works cross-realm when global WheelEvent is undefined', () => {
    const hadGlobalWheel = 'WheelEvent' in globalThis;
    const savedGlobalWheel = (globalThis as Record<string, unknown>).WheelEvent;
    try {
      delete (globalThis as Record<string, unknown>).WheelEvent;
      const session: SessionSnapshot = {
        viewport: { x: 0, y: 0, zoom: 1 },
        selection: { nodeIds: [], edgeIds: [] },
      };
      const makeTarget = (withRealmWheel: boolean) =>
        ({
          ownerDocument: withRealmWheel
            ? { defaultView: { WheelEvent: { DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 } } }
            : null,
          getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }),
        }) as unknown as SVGSVGElement;
      const makeEvent = (deltaMode: number) =>
        ({
          clientX: 10,
          clientY: 20,
          deltaX: 2,
          deltaY: 3,
          deltaMode,
          altKey: false,
          ctrlKey: false,
          metaKey: false,
          shiftKey: false,
        }) as unknown as WheelEvent;

      for (const withRealmWheel of [true, false]) {
        const target = makeTarget(withRealmWheel);
        expect(normalizeWheelInput(makeEvent(0), target, session)).toMatchObject({ deltaX: 2, deltaY: 3 });
        expect(normalizeWheelInput(makeEvent(1), target, session)).toMatchObject({ deltaX: 32, deltaY: 48 });
        expect(normalizeWheelInput(makeEvent(2), target, session)).toMatchObject({ deltaX: 600, deltaY: 900 });
      }
    } finally {
      if (hadGlobalWheel) {
        (globalThis as Record<string, unknown>).WheelEvent = savedGlobalWheel;
      }
    }
  });

  test('rejects arrays disguised as records in hit-test, renderer-state, and interaction-projection', () => {
    const kernel = createCanvasKernel();
    const n1 = nodeId('n1');
    kernel.transact((tx) => {
      tx.nodes.add({ id: n1, type: 'step', position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, data: null });
    });
    const view = kernel.read();
    const snapshot = view.snapshot;
    const nodesById = new Map<ReturnType<typeof nodeId>, CanvasNode>(snapshot.nodes.map((node) => [node.id, node]));
    const edgesById = new Map<ReturnType<typeof edgeId>, CanvasEdge>(snapshot.edges.map((edge) => [edge.id, edge]));
    const session: SessionSnapshot = {
      viewport: { x: 0, y: 0, zoom: 1 },
      selection: { nodeIds: [], edgeIds: [] },
    };
    const portsForRev: PortSnapshot = Object.freeze({
      documentRevision: snapshot.revision,
      generation: 0,
      nodes: Object.freeze([]),
    });

    // hit-test.ts
    const arrayPoint = Object.assign([], { x: 10, y: 20 }) as unknown as ScreenPoint;
    expect(() => hitTestProjection(arrayPoint, {} as SVGSVGElement, {} as HitTestScene)).toThrow(
      expect.objectContaining({ domain: 'renderer', code: 'INVALID_SCREEN_POINT' }),
    );

    // renderer-state.ts
    const arrayUpdate = Object.assign([], { type: 'reset', view }) as unknown as RendererDocumentUpdate;
    expect(() => acceptRendererDocumentUpdate(arrayUpdate)).toThrow(
      expect.objectContaining({ domain: 'renderer', code: 'INVALID_DOCUMENT_UPDATE' }),
    );
    const arrayPorts = Object.assign([], {
      documentRevision: snapshot.revision,
      generation: 0,
      nodes: [],
    }) as unknown as PortSnapshot;
    expect(() => acceptPortSnapshot(arrayPorts, snapshot, nodesById)).toThrow(
      expect.objectContaining({
        domain: 'renderer',
        code: 'INVALID_DOCUMENT_UPDATE',
        details: { issue: 'PORT_SNAPSHOT_MISMATCH' },
      }),
    );
    const arraySession = Object.assign([], session) as unknown as SessionSnapshot;
    expect(() => acceptSessionSnapshot(arraySession, snapshot, nodesById, edgesById)).toThrow(
      expect.objectContaining({ domain: 'renderer', code: 'INVALID_SESSION_SNAPSHOT' }),
    );
    const sessionWithArrayViewport = {
      viewport: Object.assign([], { x: 0, y: 0, zoom: 1 }),
      selection: { nodeIds: [], edgeIds: [] },
    } as unknown as SessionSnapshot;
    expect(() => acceptSessionSnapshot(sessionWithArrayViewport, snapshot, nodesById, edgesById)).toThrow(
      expect.objectContaining({ domain: 'renderer', code: 'INVALID_SESSION_SNAPSHOT' }),
    );

    // interaction-projection.ts
    const arrayProjection = Object.assign([], {
      type: 'box-selection',
      rect: { x: 0, y: 0, width: 10, height: 10 },
    }) as unknown as InteractionProjection;
    expect(() =>
      acceptInteractionProjection(arrayProjection, snapshot, portsForRev, session, {
        nodesById,
        edgesById,
        portsByNode: new Map(),
      }),
    ).toThrow(expect.objectContaining({ domain: 'renderer', code: 'INVALID_INTERACTION_PROJECTION' }));

    const projectionWithArrayRect = {
      type: 'box-selection',
      rect: Object.assign([], { x: 0, y: 0, width: 10, height: 10 }),
    } as unknown as InteractionProjection;
    expect(() =>
      acceptInteractionProjection(projectionWithArrayRect, snapshot, portsForRev, session, {
        nodesById,
        edgesById,
        portsByNode: new Map(),
      }),
    ).toThrow(RendererError);
  });
});
