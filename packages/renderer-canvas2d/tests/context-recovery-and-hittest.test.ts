import { describe, expect, test } from 'bun:test';

import { createCanvasKernel, nodeId } from '@nodebraid/kernel';
import { RendererError, type ScreenPoint } from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';

import {
  Canvas2dRendererError,
  createCanvas2dRenderer,
  type Canvas2dContextRecoveryEvent,
  type Canvas2dNodeRenderContext,
} from '../src';

interface MockCanvasEnv {
  readonly target: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly getContextCalls: number;
  setTargetRect(rect: { width: number; height: number; left?: number; top?: number }): void;
  setConnected(connected: boolean): void;
  setDpr(dpr: number): void;
  setNextContext(ctx: CanvasRenderingContext2D | null): void;
  createContext(options?: { lost?: boolean }): CanvasRenderingContext2D & { setLost(lost: boolean): void };
  triggerResize(): void;
  flushRaf(): number;
  pendingRafCount(): number;
  dispatchCanvasEvent(event: Event): void;
}

function createMockCanvasEnv(initialWidth = 400, initialHeight = 300): MockCanvasEnv {
  let targetRect = { left: 0, top: 0, width: initialWidth, height: initialHeight };
  let connected = true;
  let dpr = 1;
  let rafIdSeq = 1;
  const rafQueue = new Map<number, FrameRequestCallback>();
  const resizeCallbacks: Array<() => void> = [];
  let getContextCalls = 0;

  const createContext = (options?: { lost?: boolean }) => {
    let lost = options?.lost ?? false;
    const ctx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      font: '',
      textAlign: 'start',
      textBaseline: 'alphabetic',
      setTransform() {},
      clearRect() {},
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
      setLineDash() {},
      measureText(text: string) {
        return { width: text.length * 7 };
      },
      isContextLost() {
        return lost;
      },
      setLost(next: boolean) {
        lost = next;
      },
    };
    return ctx as unknown as CanvasRenderingContext2D & { setLost(lost: boolean): void };
  };

  let nextContext: CanvasRenderingContext2D | null = createContext();

  const createStyle = () => {
    const props = new Map<string, { value: string; priority: string }>();
    const style = {
      display: '',
      width: '',
      height: '',
      minWidth: '',
      minHeight: '',
      get length() {
        return props.size;
      },
      getPropertyValue(name: string) {
        return props.get(name)?.value ?? '';
      },
      getPropertyPriority(name: string) {
        return props.get(name)?.priority ?? '';
      },
      setProperty(name: string, value: string, priority = '') {
        props.set(name, { value, priority });
      },
      removeProperty(name: string) {
        props.delete(name);
        return '';
      },
    };
    return style;
  };

  class FakeHTMLElement {
    readonly tagName: string;
    readonly style = createStyle();
    readonly children: FakeHTMLElement[] = [];
    ownerDocument: unknown;
    private readonly attrs = new Map<string, string>();
    private readonly listeners = new Map<string, Set<(event: Event) => void>>();

    constructor(tagName = 'DIV') {
      this.tagName = tagName;
    }

    get isConnected(): boolean {
      return connected;
    }

    hasAttribute(name: string): boolean {
      return this.attrs.has(name);
    }

    getAttribute(name: string): string | null {
      return this.attrs.get(name) ?? null;
    }

    setAttribute(name: string, value: string): void {
      this.attrs.set(name, value);
    }

    removeAttribute(name: string): void {
      this.attrs.delete(name);
    }

    querySelector(selector: string): FakeHTMLElement | null {
      if (selector.includes('data-nodebraid-renderer-canvas2d-root')) {
        return this.children.find((child) => child.hasAttribute('data-nodebraid-renderer-canvas2d-root')) ?? null;
      }
      return null;
    }

    append(child: FakeHTMLElement): void {
      this.children.push(child);
    }

    remove(): void {
      const idx = targetEl.children.indexOf(this);
      if (idx >= 0) targetEl.children.splice(idx, 1);
    }

    getBoundingClientRect(): DOMRect {
      return {
        left: targetRect.left,
        top: targetRect.top,
        width: targetRect.width,
        height: targetRect.height,
        right: targetRect.left + targetRect.width,
        bottom: targetRect.top + targetRect.height,
        x: targetRect.left,
        y: targetRect.top,
        toJSON() {
          return this;
        },
      };
    }

    addEventListener(type: string, listener: (event: Event) => void): void {
      let set = this.listeners.get(type);
      if (!set) {
        set = new Set();
        this.listeners.set(type, set);
      }
      set.add(listener);
    }

    removeEventListener(type: string, listener: (event: Event) => void): void {
      this.listeners.get(type)?.delete(listener);
    }

    dispatchEvent(event: Event): boolean {
      const set = this.listeners.get(event.type);
      if (set) {
        for (const listener of Array.from(set)) {
          listener(event);
        }
      }
      return !event.defaultPrevented;
    }

    getRootNode(): unknown {
      return fakeDocument;
    }

    focus(): void {
      fakeDocument.activeElement = this;
    }

    setPointerCapture(): void {}
    releasePointerCapture(): void {}
    hasPointerCapture(): boolean {
      return false;
    }
  }

  class FakeHTMLCanvasElement extends FakeHTMLElement {
    width = 300;
    height = 150;

    constructor() {
      super('CANVAS');
    }

    getContext(kind: string): CanvasRenderingContext2D | null {
      if (kind !== '2d') return null;
      getContextCalls += 1;
      return nextContext;
    }
  }

  class FakeResizeObserver {
    private readonly callback: () => void;
    constructor(callback: () => void) {
      this.callback = callback;
    }
    observe(): void {
      resizeCallbacks.push(this.callback);
    }
    disconnect(): void {
      const idx = resizeCallbacks.indexOf(this.callback);
      if (idx >= 0) resizeCallbacks.splice(idx, 1);
    }
  }

  const windowListeners = new Map<string, Set<(event: Event) => void>>();
  const fakeWindow = {
    HTMLElement: FakeHTMLElement,
    HTMLCanvasElement: FakeHTMLCanvasElement,
    ResizeObserver: FakeResizeObserver,
    get devicePixelRatio() {
      return dpr;
    },
    getComputedStyle() {
      return {
        paddingLeft: '0px',
        paddingRight: '0px',
        paddingTop: '0px',
        paddingBottom: '0px',
        borderLeftWidth: '0px',
        borderRightWidth: '0px',
        borderTopWidth: '0px',
        borderBottomWidth: '0px',
      };
    },
    addEventListener(type: string, listener: (event: Event) => void) {
      let set = windowListeners.get(type);
      if (!set) {
        set = new Set();
        windowListeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type: string, listener: (event: Event) => void) {
      windowListeners.get(type)?.delete(listener);
    },
    requestAnimationFrame(cb: FrameRequestCallback) {
      const id = rafIdSeq++;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id: number) {
      rafQueue.delete(id);
    },
  };

  let createdCanvas: FakeHTMLCanvasElement | undefined;
  const fakeDocument = {
    defaultView: fakeWindow,
    activeElement: null as unknown,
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
    get canvas() {
      if (!createdCanvas) throw new Error('Canvas has not been created yet.');
      return createdCanvas as unknown as HTMLCanvasElement;
    },
    get getContextCalls() {
      return getContextCalls;
    },
    setTargetRect(rect) {
      targetRect = {
        left: rect.left ?? targetRect.left,
        top: rect.top ?? targetRect.top,
        width: rect.width,
        height: rect.height,
      };
    },
    setConnected(next) {
      connected = next;
    },
    setDpr(next) {
      dpr = next;
    },
    setNextContext(ctx) {
      nextContext = ctx;
    },
    createContext,
    triggerResize() {
      for (const cb of resizeCallbacks.slice()) cb();
    },
    flushRaf() {
      const batch = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, cb] of batch) cb(performance.now());
      return batch.length;
    },
    pendingRafCount() {
      return rafQueue.size;
    },
    dispatchCanvasEvent(event) {
      if (!createdCanvas) throw new Error('Canvas has not been created yet.');
      createdCanvas.dispatchEvent(event);
    },
  };
}

function makeSession(overrides?: Partial<SessionSnapshot>): SessionSnapshot {
  return {
    viewport: overrides?.viewport ?? { x: 0, y: 0, zoom: 1 },
    selection: overrides?.selection ?? { nodeIds: [], edgeIds: [] },
  };
}

function createTwoNodeKernel() {
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({
      id: nodeId('n1'),
      type: 'step',
      position: { x: 20, y: 20 },
      size: { width: 80, height: 60 },
      data: null,
    });
    tx.nodes.add({
      id: nodeId('n2'),
      type: 'step',
      position: { x: 160, y: 20 },
      size: { width: 80, height: 60 },
      data: null,
    });
  });
  return kernel;
}

describe('Canvas2D context recovery, dropped repaints, rollback, and hitTest hardening', () => {
  test('handleContextRestored rejects still-lost 2D contexts and stays lost until a healthy context is acquired', async () => {
    const env = createMockCanvasEnv();
    const lostEvents: Canvas2dContextRecoveryEvent[] = [];
    const restoredEvents: Canvas2dContextRecoveryEvent[] = [];
    const paintedNodes: string[] = [];

    const renderer = createCanvas2dRenderer({
      target: env.target,
      frameBatching: false,
      renderNode(context) {
        paintedNodes.push(context.nodeId);
      },
      onContextLost(event) {
        lostEvents.push(event);
      },
      onContextRestored(event) {
        restoredEvents.push(event);
      },
    });
    try {
      const kernel = createTwoNodeKernel();
      renderer.updateDocument({ type: 'reset', view: kernel.read() });
      renderer.updateSession(makeSession());
      expect(paintedNodes).toEqual([nodeId('n1'), nodeId('n2')]);

      env.dispatchCanvasEvent(new Event('contextlost', { cancelable: true }));
      expect(lostEvents).toEqual([{ lostCount: 1, restoredCount: 0, documentRevision: 1 }]);

      // getContext('2d') returns a context that is still lost.
      env.setNextContext(env.createContext({ lost: true }));
      paintedNodes.length = 0;
      env.dispatchCanvasEvent(new Event('contextrestored'));
      expect(paintedNodes).toEqual([]);
      expect(restoredEvents).toEqual([]);

      // Subsequent updates while still lost remain non-fatal and skip painting.
      const commitWhileLost = kernel.transact((tx) => {
        tx.nodes.add({
          id: nodeId('n3'),
          type: 'step',
          position: { x: 260, y: 20 },
          size: { width: 60, height: 40 },
          data: null,
        });
      });
      renderer.updateDocument({ type: 'commit', commit: commitWhileLost! });
      expect(paintedNodes).toEqual([]);
      expect(renderer.getProjectionSnapshot().documentRevision).toBe(2);

      // Once getContext('2d') returns a healthy context, restore paints all 3 nodes and notifies.
      env.setNextContext(env.createContext({ lost: false }));
      env.dispatchCanvasEvent(new Event('contextrestored'));
      expect(paintedNodes).toEqual([nodeId('n1'), nodeId('n2'), nodeId('n3')]);
      expect(restoredEvents).toEqual([{ lostCount: 1, restoredCount: 1, documentRevision: 2 }]);
    } finally {
      await renderer.dispose();
    }
  });

  test('handleContextRestored aborts remaining node painting and suppresses onContextRestored on mid-paint contextlost', async () => {
    const env = createMockCanvasEnv();
    const lostEvents: Canvas2dContextRecoveryEvent[] = [];
    const restoredEvents: Canvas2dContextRecoveryEvent[] = [];
    const paintedNodes: string[] = [];
    let loseOnFirstRestoreNode = false;
    let flipNativeLostCtx: { setLost(lost: boolean): void } | undefined;

    const renderer = createCanvas2dRenderer({
      target: env.target,
      frameBatching: false,
      renderNode(context) {
        paintedNodes.push(context.nodeId);
        if (loseOnFirstRestoreNode && context.nodeId === nodeId('n1')) {
          loseOnFirstRestoreNode = false;
          env.dispatchCanvasEvent(new Event('contextlost', { cancelable: true }));
        } else if (flipNativeLostCtx && context.nodeId === nodeId('n1')) {
          const ctxToLose = flipNativeLostCtx;
          flipNativeLostCtx = undefined;
          ctxToLose.setLost(true);
        }
      },
      onContextLost(event) {
        lostEvents.push(event);
      },
      onContextRestored(event) {
        restoredEvents.push(event);
      },
    });
    try {
      const kernel = createTwoNodeKernel();
      renderer.updateDocument({ type: 'reset', view: kernel.read() });
      renderer.updateSession(makeSession());

      env.dispatchCanvasEvent(new Event('contextlost', { cancelable: true }));
      paintedNodes.length = 0;
      loseOnFirstRestoreNode = true;
      env.dispatchCanvasEvent(new Event('contextrestored'));

      // Aborted after n1 without painting n2, and onContextRestored stayed suppressed.
      expect(paintedNodes).toEqual([nodeId('n1')]);
      expect(restoredEvents).toEqual([]);
      expect(lostEvents).toEqual([
        { lostCount: 1, restoredCount: 0, documentRevision: 1 },
        { lostCount: 2, restoredCount: 0, documentRevision: 1 },
      ]);

      // Subsequent clean restore paints both nodes and fires onContextRestored.
      paintedNodes.length = 0;
      env.dispatchCanvasEvent(new Event('contextrestored'));
      expect(paintedNodes).toEqual([nodeId('n1'), nodeId('n2')]);
      expect(restoredEvents).toEqual([{ lostCount: 2, restoredCount: 1, documentRevision: 1 }]);

      // Native ctx.isContextLost() flipping to true mid-paint (without dispatching contextlost) also aborts and suppresses.
      const flakyCtx = env.createContext({ lost: false });
      env.setNextContext(flakyCtx);
      env.dispatchCanvasEvent(new Event('contextlost', { cancelable: true }));
      paintedNodes.length = 0;
      flipNativeLostCtx = flakyCtx;
      env.dispatchCanvasEvent(new Event('contextrestored'));
      expect(paintedNodes).toEqual([nodeId('n1')]);
      expect(restoredEvents).toHaveLength(1);
    } finally {
      await renderer.dispose();
    }
  });

  test('handleContextRestored updates projectionSnapshot, notifies listeners, and clears recovered TARGET_UNAVAILABLE', async () => {
    const env = createMockCanvasEnv(400, 300);
    const restoredEvents: Canvas2dContextRecoveryEvent[] = [];
    const observedTargetSizes: Array<{ width: number; height: number }> = [];

    const renderer = createCanvas2dRenderer({
      target: env.target,
      frameBatching: false,
      onContextRestored(event) {
        restoredEvents.push(event);
      },
    });
    try {
      const kernel = createTwoNodeKernel();
      renderer.updateDocument({ type: 'reset', view: kernel.read() });
      renderer.updateSession(makeSession());
      renderer.subscribeProjection(() => {
        observedTargetSizes.push({ ...renderer.getProjectionSnapshot().targetSize });
      });

      // Trigger transient TARGET_UNAVAILABLE via ResizeObserver while collapsed to 0x0.
      env.setTargetRect({ width: 0, height: 0 });
      env.triggerResize();
      expect(() => renderer.getProjectionSnapshot()).toThrow(Canvas2dRendererError);

      env.dispatchCanvasEvent(new Event('contextlost', { cancelable: true }));

      // Resize target to a new visible size during context loss without another ResizeObserver tick.
      env.setTargetRect({ width: 640, height: 480 });
      env.dispatchCanvasEvent(new Event('contextrestored'));

      expect(renderer.getProjectionSnapshot().targetSize).toEqual({ width: 640, height: 480 });
      expect(env.canvas.width).toBe(640);
      expect(env.canvas.height).toBe(480);
      expect(observedTargetSizes).toEqual([{ width: 640, height: 480 }]);
      expect(restoredEvents).toEqual([{ lostCount: 1, restoredCount: 1, documentRevision: 1 }]);
    } finally {
      await renderer.dispose();
    }
  });

  test('does not drop pending repaints after transient TARGET_UNAVAILABLE in restore, rAF batching, or DPR-only resize', async () => {
    // 1. handleContextRestored fails transiently with TARGET_UNAVAILABLE, then target recovers at exact same size.
    {
      const env = createMockCanvasEnv(400, 300);
      let paintCalls = 0;
      const restoredEvents: Canvas2dContextRecoveryEvent[] = [];
      const renderer = createCanvas2dRenderer({
        target: env.target,
        frameBatching: false,
        renderNode() {
          paintCalls += 1;
        },
        onContextRestored(event) {
          restoredEvents.push(event);
        },
      });
      try {
        const kernel = createTwoNodeKernel();
        renderer.updateDocument({ type: 'reset', view: kernel.read() });
        renderer.updateSession(makeSession());
        expect(paintCalls).toBe(2);

        env.dispatchCanvasEvent(new Event('contextlost', { cancelable: true }));
        env.setTargetRect({ width: 0, height: 0 });
        paintCalls = 0;
        env.dispatchCanvasEvent(new Event('contextrestored'));
        expect(paintCalls).toBe(0);
        expect(restoredEvents).toEqual([]);
        expect(() => renderer.getProjectionSnapshot()).toThrow(
          expect.objectContaining({ domain: 'renderer.canvas2d', code: 'TARGET_UNAVAILABLE' }),
        );

        // Recover at the exact same 400x300 size: ResizeObserver must execute the pending repaint.
        env.setTargetRect({ width: 400, height: 300 });
        env.triggerResize();
        expect(paintCalls).toBe(2);
        expect(renderer.getProjectionSnapshot().targetSize).toEqual({ width: 400, height: 300 });
      } finally {
        await renderer.dispose();
      }
    }

    // 2. frameBatching rAF callback hits transient TARGET_UNAVAILABLE, then recovers at exact same size.
    {
      const env = createMockCanvasEnv(400, 300);
      const paintedNodes: string[] = [];
      const renderer = createCanvas2dRenderer({
        target: env.target,
        frameBatching: true,
        renderNode(context) {
          paintedNodes.push(context.nodeId);
        },
      });
      try {
        const kernel = createTwoNodeKernel();
        renderer.updateDocument({ type: 'reset', view: kernel.read() });
        renderer.updateSession(makeSession());
        expect(env.flushRaf()).toBe(1);
        expect(paintedNodes).toEqual([nodeId('n1'), nodeId('n2')]);

        const commit = kernel.transact((tx) => {
          tx.nodes.add({
            id: nodeId('n3'),
            type: 'step',
            position: { x: 260, y: 20 },
            size: { width: 60, height: 40 },
            data: null,
          });
        });
        paintedNodes.length = 0;
        renderer.updateDocument({ type: 'commit', commit: commit! });
        expect(env.pendingRafCount()).toBe(1);

        // Collapse to 0x0 before rAF runs.
        env.setTargetRect({ width: 0, height: 0 });
        expect(env.flushRaf()).toBe(1);
        expect(paintedNodes).toEqual([]);
        expect(env.pendingRafCount()).toBe(0);

        // Recover to the exact same 400x300 size; hitTest -> refreshTargetMetrics schedules the pending repaint.
        env.setTargetRect({ width: 400, height: 300 });
        const hit = renderer.hitTest({ x: 280, y: 35 });
        expect(hit?.type).toBe('node');
        expect(env.pendingRafCount()).toBe(1);
        expect(env.flushRaf()).toBe(1);
        expect(paintedNodes).toEqual([nodeId('n1'), nodeId('n2'), nodeId('n3')]);
      } finally {
        await renderer.dispose();
      }
    }

    // 3. Transient renderNode throw during DPR-only handleSurfaceResize keeps repaint dirty for recovery.
    {
      const env = createMockCanvasEnv(400, 300);
      const paintedDprs: number[] = [];
      let failOnce = false;
      const renderer = createCanvas2dRenderer({
        target: env.target,
        frameBatching: false,
        renderNode(context) {
          if (failOnce) {
            failOnce = false;
            throw new Error('transient dpr paint failure');
          }
          paintedDprs.push(context.devicePixelRatio);
        },
      });
      try {
        const kernel = createTwoNodeKernel();
        renderer.updateDocument({ type: 'reset', view: kernel.read() });
        renderer.updateSession(makeSession());
        expect(paintedDprs).toEqual([1, 1]);

        env.setDpr(2);
        failOnce = true;
        paintedDprs.length = 0;
        env.triggerResize();
        expect(paintedDprs).toEqual([]);
        expect(() => renderer.getProjectionSnapshot()).toThrow('transient dpr paint failure');

        // Subsequent resize at the same DPR=2 / 400x300 executes the dropped repaint.
        env.triggerResize();
        expect(paintedDprs).toEqual([2, 2]);
      } finally {
        await renderer.dispose();
      }
    }
  });

  test('paintCandidateWithRollback treats mid-paint context loss as non-fatal without wedging DOCUMENT_OUT_OF_SYNC', async () => {
    // Subcase A: contextlost + throw during candidate paint skips rollback paint and keeps renderer synchronized.
    {
      const env = createMockCanvasEnv(400, 300);
      const renderLog: string[] = [];
      let loseAndThrowOnN3 = false;

      const renderer = createCanvas2dRenderer({
        target: env.target,
        frameBatching: false,
        renderNode(context: Canvas2dNodeRenderContext) {
          renderLog.push(context.nodeId);
          if (loseAndThrowOnN3 && context.nodeId === nodeId('n3')) {
            loseAndThrowOnN3 = false;
            env.dispatchCanvasEvent(new Event('contextlost', { cancelable: true }));
            throw new Error('candidate failed during context loss');
          }
        },
      });
      try {
        const kernel = createTwoNodeKernel();
        renderer.updateDocument({ type: 'reset', view: kernel.read() });
        renderer.updateSession(makeSession());

        const commit = kernel.transact((tx) => {
          tx.nodes.add({
            id: nodeId('n3'),
            type: 'step',
            position: { x: 260, y: 20 },
            size: { width: 60, height: 40 },
            data: null,
          });
        });

        renderLog.length = 0;
        loseAndThrowOnN3 = true;
        let caught: unknown;
        try {
          renderer.updateDocument({ type: 'commit', commit: commit! });
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(Error);
        expect(caught).not.toBeInstanceOf(AggregateError);
        expect((caught as Error).message).toBe('candidate failed during context loss');
        // No rollback renderNode calls were executed on the lost context.
        expect(renderLog).toEqual([nodeId('n1'), nodeId('n2'), nodeId('n3')]);

        // Renderer remains synchronized (not wedged in DOCUMENT_OUT_OF_SYNC) and accepts commits while lost.
        expect(renderer.getProjectionSnapshot().documentRevision).toBe(1);
        renderer.updateDocument({ type: 'commit', commit: commit! });
        expect(renderer.getProjectionSnapshot().documentRevision).toBe(2);

        // Context restore repaints all 3 nodes cleanly.
        renderLog.length = 0;
        env.dispatchCanvasEvent(new Event('contextrestored'));
        expect(renderLog).toEqual([nodeId('n1'), nodeId('n2'), nodeId('n3')]);
      } finally {
        await renderer.dispose();
      }
    }

    // Subcase B: contextlost + throw during rollback paint itself also stays non-fatal.
    {
      const env = createMockCanvasEnv(400, 300);
      let failCandidateOnce = false;
      let loseOnRollbackOnce = false;

      const renderer = createCanvas2dRenderer({
        target: env.target,
        frameBatching: false,
        renderNode(context) {
          if (failCandidateOnce && context.nodeId === nodeId('n3')) {
            failCandidateOnce = false;
            loseOnRollbackOnce = true;
            throw new Error('candidate error');
          }
          if (loseOnRollbackOnce && context.nodeId === nodeId('n1')) {
            loseOnRollbackOnce = false;
            env.dispatchCanvasEvent(new Event('contextlost', { cancelable: true }));
            throw new Error('rollback failed because context lost');
          }
        },
      });
      try {
        const kernel = createTwoNodeKernel();
        renderer.updateDocument({ type: 'reset', view: kernel.read() });
        renderer.updateSession(makeSession());

        const commit = kernel.transact((tx) => {
          tx.nodes.add({
            id: nodeId('n3'),
            type: 'step',
            position: { x: 260, y: 20 },
            size: { width: 60, height: 40 },
            data: null,
          });
        });

        failCandidateOnce = true;
        let caught: unknown;
        try {
          renderer.updateDocument({ type: 'commit', commit: commit! });
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(Error);
        expect(caught).not.toBeInstanceOf(AggregateError);
        expect((caught as Error).message).toBe('candidate error');
        expect(renderer.getProjectionSnapshot().documentRevision).toBe(1);
      } finally {
        await renderer.dispose();
      }
    }
  });

  test('hitTest validates point before refreshTargetMetrics side effects and re-checks disposal afterward', async () => {
    // 1. Invalid ScreenPoint must throw INVALID_SCREEN_POINT without resizing, painting, or notifying subscribers.
    {
      const env = createMockCanvasEnv(400, 300);
      let paintCalls = 0;
      let projectionNotifications = 0;
      const renderer = createCanvas2dRenderer({
        target: env.target,
        frameBatching: false,
        renderNode() {
          paintCalls += 1;
        },
      });
      try {
        const kernel = createTwoNodeKernel();
        renderer.updateDocument({ type: 'reset', view: kernel.read() });
        renderer.updateSession(makeSession());
        renderer.subscribeProjection(() => {
          projectionNotifications += 1;
        });

        paintCalls = 0;
        env.setTargetRect({ width: 640, height: 480 });
        expect(() => renderer.hitTest({ x: Number.NaN, y: 0 })).toThrow(
          expect.objectContaining({ domain: 'renderer', code: 'INVALID_SCREEN_POINT' }),
        );
        expect(env.canvas.width).toBe(400);
        expect(paintCalls).toBe(0);
        expect(projectionNotifications).toBe(0);
        expect(renderer.getProjectionSnapshot().targetSize).toEqual({ width: 400, height: 300 });

        // Single-read getter discipline on valid point.
        let xReads = 0;
        let yReads = 0;
        const getterPoint: ScreenPoint = {
          get x() {
            xReads += 1;
            return 40;
          },
          get y() {
            yReads += 1;
            return 40;
          },
        };
        const hit = renderer.hitTest(getterPoint);
        expect(hit?.type).toBe('node');
        expect(xReads).toBe(1);
        expect(yReads).toBe(1);
      } finally {
        await renderer.dispose();
      }
    }

    // 2. Disposal inside subscribeProjection during hitTest -> refreshTargetMetrics must throw RENDERER_DISPOSED.
    {
      const env = createMockCanvasEnv(400, 300);
      const renderer = createCanvas2dRenderer({
        target: env.target,
        frameBatching: true,
      });
      try {
        const kernel = createTwoNodeKernel();
        renderer.updateDocument({ type: 'reset', view: kernel.read() });
        renderer.updateSession(makeSession());
        renderer.subscribeProjection(() => {
          void renderer.dispose();
        });

        env.setTargetRect({ width: 640, height: 480 });
        expect(() => renderer.hitTest({ x: 40, y: 40 })).toThrow(
          expect.objectContaining({ domain: 'renderer', code: 'RENDERER_DISPOSED' }),
        );
      } finally {
        await renderer.dispose();
      }
    }

    // 3. Disposal inside renderNode (frameBatching: false) during hitTest -> refreshTargetMetrics must throw RENDERER_DISPOSED.
    {
      const env = createMockCanvasEnv(400, 300);
      let disposeInRender = false;
      let rendererRef: ReturnType<typeof createCanvas2dRenderer> | undefined;
      const renderer = createCanvas2dRenderer({
        target: env.target,
        frameBatching: false,
        renderNode() {
          if (disposeInRender) {
            disposeInRender = false;
            void rendererRef?.dispose();
          }
        },
      });
      rendererRef = renderer;
      try {
        const kernel = createTwoNodeKernel();
        renderer.updateDocument({ type: 'reset', view: kernel.read() });
        renderer.updateSession(makeSession());

        env.setTargetRect({ width: 640, height: 480 });
        disposeInRender = true;
        let caught: unknown;
        try {
          renderer.hitTest({ x: 40, y: 40 });
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(RendererError);
        expect((caught as RendererError).code).toBe('RENDERER_DISPOSED');
      } finally {
        await renderer.dispose();
      }
    }
  });
});
