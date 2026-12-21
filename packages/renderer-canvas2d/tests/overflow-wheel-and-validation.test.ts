import { describe, expect, test } from 'bun:test';

import { createCanvasKernel, edgeId, nodeId, type CanvasEdge, type CanvasNode } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError, type RendererDocumentUpdate, type ScreenPoint } from '@nodebraid/renderer-api';
import type { SessionSnapshot, Viewport } from '@nodebraid/session-api';
import type { InteractionProjection } from '@nodebraid/interaction-api';

import { createCanvas2dRenderer } from '../src';
import { captureScreenPoint } from '../src/hit-test';
import { normalizeWheelInput } from '../src/input-normalization';
import { acceptInteractionProjection } from '../src/interaction-projection';
import { buildProjectionSnapshot, resolveOverlayGeometryValue } from '../src/overlay-geometry';
import { acceptPortSnapshot, acceptRendererDocumentUpdate, acceptSessionSnapshot } from '../src/renderer-state';

interface RecordedPaintCall {
  readonly kind: 'setTransform' | 'clearRect' | 'lineWidth' | 'setLineDash';
  readonly values: readonly number[];
}

function createWebIdlCanvasEnv(initialWidth = 400, initialHeight = 300) {
  const calls: RecordedPaintCall[] = [];
  let lineWidthValue = 1;

  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    get lineWidth() {
      return lineWidthValue;
    },
    set lineWidth(value: number) {
      lineWidthValue = value;
      calls.push({ kind: 'lineWidth', values: [value] });
    },
    setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
      calls.push({ kind: 'setTransform', values: [a, b, c, d, e, f] });
    },
    clearRect(x: number, y: number, w: number, h: number) {
      calls.push({ kind: 'clearRect', values: [x, y, w, h] });
    },
    setLineDash(segments: number[]) {
      calls.push({ kind: 'setLineDash', values: [...segments] });
    },
    save() {},
    restore() {},
    translate() {},
    scale() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    bezierCurveTo() {},
    quadraticCurveTo() {},
    closePath() {},
    rect() {},
    arc() {},
    fill() {},
    stroke() {},
    fillRect() {},
    strokeRect() {},
    fillText() {},
    measureText(text: string) {
      return { width: text.length * 7 };
    },
    isContextLost() {
      return false;
    },
  } as unknown as CanvasRenderingContext2D;

  class FakeHTMLElement {
    readonly tagName: string;
    readonly children: FakeHTMLElement[] = [];
    readonly style = {
      display: '',
      width: '',
      height: '',
      minWidth: '',
      minHeight: '',
      length: 0,
      getPropertyValue: () => '',
      getPropertyPriority: () => '',
      setProperty() {},
      removeProperty: () => '',
    };
    ownerDocument: unknown;
    private readonly attrs = new Map<string, string>();
    constructor(tagName = 'DIV') {
      this.tagName = tagName;
    }
    get isConnected() {
      return true;
    }
    hasAttribute(name: string) {
      return this.attrs.has(name);
    }
    getAttribute(name: string) {
      return this.attrs.get(name) ?? null;
    }
    setAttribute(name: string, value: string) {
      this.attrs.set(name, value);
    }
    removeAttribute(name: string) {
      this.attrs.delete(name);
    }
    querySelector(selector: string) {
      if (selector.includes('data-nodebraid-renderer-canvas2d-root')) {
        return this.children.find((child) => child.hasAttribute('data-nodebraid-renderer-canvas2d-root')) ?? null;
      }
      return null;
    }
    append(child: FakeHTMLElement) {
      this.children.push(child);
    }
    remove() {
      const idx = targetEl.children.indexOf(this);
      if (idx >= 0) targetEl.children.splice(idx, 1);
    }
    getBoundingClientRect(): DOMRect {
      return {
        left: 0,
        top: 0,
        width: initialWidth,
        height: initialHeight,
        right: initialWidth,
        bottom: initialHeight,
        x: 0,
        y: 0,
        toJSON() {
          return this;
        },
      };
    }
    addEventListener() {}
    removeEventListener() {}
    getRootNode() {
      return fakeDocument;
    }
    focus() {}
    setPointerCapture() {}
    releasePointerCapture() {}
    hasPointerCapture() {
      return false;
    }
  }

  let widthAssignments = 0;
  let heightAssignments = 0;
  let createdCanvas: FakeHTMLCanvasElement | undefined;

  class FakeHTMLCanvasElement extends FakeHTMLElement {
    private _width = 300;
    private _height = 150;
    constructor() {
      super('CANVAS');
    }
    // Emulate WebIDL unsigned long coercion (Infinity >>> 0 === 0, 2**32 >>> 0 === 0).
    get width() {
      return this._width;
    }
    set width(value: number) {
      widthAssignments += 1;
      this._width = value >>> 0;
    }
    get height() {
      return this._height;
    }
    set height(value: number) {
      heightAssignments += 1;
      this._height = value >>> 0;
    }
    getContext(kind: string) {
      return kind === '2d' ? ctx : null;
    }
  }

  class FakeResizeObserver {
    observe() {}
    disconnect() {}
  }

  const fakeWindow = {
    HTMLElement: FakeHTMLElement,
    HTMLCanvasElement: FakeHTMLCanvasElement,
    ResizeObserver: FakeResizeObserver,
    devicePixelRatio: 1,
    getComputedStyle: () => ({
      paddingLeft: '0px',
      paddingRight: '0px',
      paddingTop: '0px',
      paddingBottom: '0px',
      borderLeftWidth: '0px',
      borderRightWidth: '0px',
      borderTopWidth: '0px',
      borderBottomWidth: '0px',
    }),
    addEventListener() {},
    removeEventListener() {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
  };

  const fakeDocument = {
    defaultView: fakeWindow,
    createElement(tag: string) {
      if (tag === 'canvas') {
        createdCanvas = new FakeHTMLCanvasElement();
        createdCanvas.ownerDocument = fakeDocument;
        return createdCanvas;
      }
      const el = new FakeHTMLElement(tag.toUpperCase());
      el.ownerDocument = fakeDocument;
      return el;
    },
  };

  const targetEl = new FakeHTMLElement('DIV');
  targetEl.ownerDocument = fakeDocument;

  return {
    target: targetEl as unknown as HTMLElement,
    calls,
    get canvas() {
      return createdCanvas as unknown as HTMLCanvasElement;
    },
    get widthAssignments() {
      return widthAssignments;
    },
    get heightAssignments() {
      return heightAssignments;
    },
  };
}

describe('Canvas2D HiDPI backing overflow and extreme viewport paint safety', () => {
  test('clamps HiDPI backing dimensions to safe positive integers without WebIDL zero wrap or repaint loops', async () => {
    for (const extremeDpr of [1e308, 2 ** 32]) {
      const env = createWebIdlCanvasEnv(400, 300);
      let renderCount = 0;
      const renderer = createCanvas2dRenderer({
        target: env.target,
        devicePixelRatio: extremeDpr,
        frameBatching: false,
        renderNode() {
          renderCount += 1;
        },
      });
      try {
        expect(env.canvas.width).toBe(0x7fffffff);
        expect(env.canvas.height).toBe(0x7fffffff);
        expect(env.widthAssignments).toBe(1);
        expect(env.heightAssignments).toBe(1);

        const kernel = createCanvasKernel();
        kernel.transact((tx) => {
          tx.nodes.add({
            id: nodeId('n1'),
            type: 'step',
            position: { x: 10, y: 10 },
            size: { width: 80, height: 60 },
            data: null,
          });
        });
        renderer.updateDocument({ type: 'reset', view: kernel.read() });
        renderer.updateSession({ viewport: { x: 0, y: 0, zoom: 1 }, selection: { nodeIds: [], edgeIds: [] } });
        expect(renderCount).toBe(1);

        // Repeated hitTests must NOT reset canvas.width or re-run renderNode.
        renderer.hitTest({ x: 30, y: 30 });
        renderer.hitTest({ x: 30, y: 30 });
        expect(env.widthAssignments).toBe(1);
        expect(env.heightAssignments).toBe(1);
        expect(renderCount).toBe(1);
      } finally {
        await renderer.dispose();
      }
    }
  });

  test('guards extreme viewport CTM, tiny-zoom stroke widths, and setLineDash against Infinity/NaN', async () => {
    const env = createWebIdlCanvasEnv(400, 300);
    const renderer = createCanvas2dRenderer({
      target: env.target,
      devicePixelRatio: 2,
      frameBatching: false,
    });
    try {
      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        for (let i = 0; i < 505; i += 1) {
          tx.nodes.add({
            id: nodeId(`n${i}`),
            type: 'step',
            position: { x: i * 2, y: 10 },
            size: { width: 20, height: 20 },
            data: null,
          });
        }
        for (let i = 0; i < 504; i += 1) {
          tx.edges.add({
            id: edgeId(`e${i}`),
            type: 'flow',
            source: { nodeId: nodeId(`n${i}`) },
            target: { nodeId: nodeId(`n${i + 1}`) },
            data: null,
          });
        }
      });
      renderer.updateDocument({ type: 'reset', view: kernel.read() });

      // 1. Extreme pan + zoom overflow (dpr=2 * -1e308 / 1e308 would overflow Infinity).
      env.calls.length = 0;
      renderer.updateSession({
        viewport: { x: -1e308, y: 1e308, zoom: 1e308 },
        selection: { nodeIds: [], edgeIds: [] },
      });

      // 2. Tiny zoom with simplified edges (>500 edges) + box-selection + transient-overlay.
      renderer.updateSession({
        viewport: { x: 100, y: 100, zoom: 1e-309 },
        selection: { nodeIds: [], edgeIds: [] },
      });
      renderer.updateInteraction({
        type: 'box-selection',
        rect: { x: 0, y: 0, width: 100, height: 100 },
      });
      renderer.updateInteraction({
        type: 'transient-overlay',
        paths: [
          {
            kind: 'lasso',
            points: [
              { x: 0, y: 0 },
              { x: 50, y: 50 },
            ],
            closed: false,
          },
        ],
      });

      // Assert every recorded CTM, clearRect, lineWidth, and setLineDash value is finite.
      expect(env.calls.length).toBeGreaterThan(0);
      for (const call of env.calls) {
        for (const value of call.values) {
          expect(Number.isFinite(value)).toBeTrue();
        }
        if (call.kind === 'lineWidth') {
          expect(call.values[0]!).toBeGreaterThan(0);
        }
        if (call.kind === 'setTransform') {
          expect(call.values[0]!).toBeGreaterThan(0);
          expect(call.values[3]!).toBeGreaterThan(0);
        }
      }
    } finally {
      await renderer.dispose();
    }
  });

  test('initial paint failure rollback clears in backing pixel coordinates under extreme and tiny DPR', async () => {
    for (const [dpr, expectedBackingWidth, expectedBackingHeight] of [
      [1e308, 0x7fffffff, 0x7fffffff],
      [1e-10, 1, 1],
    ] as const) {
      const env = createWebIdlCanvasEnv(400, 300);
      const renderer = createCanvas2dRenderer({
        target: env.target,
        devicePixelRatio: dpr,
        frameBatching: false,
        renderNode() {
          throw new Error('initial render boom');
        },
      });
      try {
        const kernel = createCanvasKernel();
        kernel.transact((tx) => {
          tx.nodes.add({
            id: nodeId('n1'),
            type: 'step',
            position: { x: 10, y: 10 },
            size: { width: 80, height: 60 },
            data: null,
          });
        });
        renderer.updateDocument({ type: 'reset', view: kernel.read() });
        env.calls.length = 0;
        expect(() =>
          renderer.updateSession({
            viewport: { x: 0, y: 0, zoom: 1 },
            selection: { nodeIds: [], edgeIds: [] },
          }),
        ).toThrow('initial render boom');

        const clearIdx = env.calls.findLastIndex((call) => call.kind === 'clearRect');
        expect(clearIdx).toBeGreaterThan(0);
        expect(env.calls[clearIdx - 1]).toEqual({ kind: 'setTransform', values: [1, 0, 0, 1, 0, 0] });
        expect(env.calls[clearIdx]).toEqual({
          kind: 'clearRect',
          values: [0, 0, expectedBackingWidth, expectedBackingHeight],
        });
      } finally {
        await renderer.dispose();
      }
    }
  });
});

describe('Canvas2D overlay-geometry visibility, cross-realm WheelEvent, and array isRecord guards', () => {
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

    // On-screen at screenPoint (100, 100) inside 800x600.
    const onScreenVp: Viewport = { x: 100, y: 100, zoom: 1e-307 };
    expect(resolve(onScreenVp, { type: 'node', nodeId: posNode })!.visible).toBeTrue();
    expect(resolve(onScreenVp, { type: 'port', nodeId: posNode, portId: 'out' })!.visible).toBeTrue();
    expect(resolve(onScreenVp, { type: 'edge-label', edgeId: edge1 })!.visible).toBeTrue();

    // Off-screen at screenPoint (1000, 1000) outside 800x600.
    const offScreenVp: Viewport = { x: 1000, y: 1000, zoom: 1e-307 };
    expect(resolve(offScreenVp, { type: 'node', nodeId: negNode })!.visible).toBeFalse();
    expect(resolve(offScreenVp, { type: 'port', nodeId: posNode, portId: 'out' })!.visible).toBeFalse();
    expect(resolve(offScreenVp, { type: 'edge-label', edgeId: edge1 })!.visible).toBeFalse();

    // Off-screen to the left (-100, -100).
    expect(resolve({ x: -100, y: -100, zoom: 1e-307 }, { type: 'node', nodeId: posNode })!.visible).toBeFalse();

    // Overflowing worldEnd (1.5e308 + 1e308 = Infinity) at zoom = 1e-308:
    // screen span is [1.5 + offset, 2.5 + offset].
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
        }) as unknown as HTMLElement;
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
    expect(() => captureScreenPoint(arrayPoint)).toThrow(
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
