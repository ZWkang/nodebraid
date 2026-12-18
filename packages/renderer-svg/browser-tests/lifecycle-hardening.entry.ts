import type { InteractionProjection } from '@nodebraid/interaction-api';
import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError, type CanvasRenderer, type RendererDocumentUpdate } from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';

import { createSvgRenderer, SvgRendererError, type SvgEdgeConfig } from '../src';

const SVG_NS = 'http://www.w3.org/2000/svg';

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

function thrownBy(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('Expected operation to throw.');
}

function createTarget(parent: ParentNode = document.body): SVGSVGElement {
  const target = document.createElementNS(SVG_NS, 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  parent.append(target);
  return target;
}

function isErrorCode(error: unknown, ctor: typeof RendererError | typeof SvgRendererError, code: string): boolean {
  return error instanceof ctor && error.code === code;
}

function makePointerEvent(type: 'pointerdown' | 'pointermove', pointerId: number): PointerEvent {
  return new PointerEvent(type, {
    pointerId,
    pointerType: 'mouse',
    clientX: 40,
    clientY: 50,
    button: 0,
    buttons: 1,
    bubbles: true,
    cancelable: true,
  });
}

async function emitInputDispositionErrorsAndDispose(): Promise<void> {
  // 1a. Disposition errors do not drop behavior listeners and aggregate all errors.
  {
    const target = createTarget();
    const renderer = createSvgRenderer({ target });
    const kernel = createCanvasKernel();
    const errors: unknown[] = [];
    const onWindowError = (event: ErrorEvent): void => {
      errors.push(event.error);
      event.preventDefault();
    };
    window.addEventListener('error', onWindowError);
    try {
      renderer.updateDocument({ type: 'reset', view: kernel.read() });
      renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

      const dispError = new Error('disposition-boom');
      const behaviorError = new Error('behavior-boom');
      const seen: string[] = [];
      const stops = [
        renderer.subscribeInput(
          () => {
            seen.push('b1');
          },
          () => {
            throw dispError;
          },
        ),
        renderer.subscribeInput(
          () => {
            seen.push('b2');
            throw behaviorError;
          },
          () => ({ defaultAction: 'prevent' }),
        ),
        renderer.subscribeInput(
          () => {
            seen.push('b3');
          },
          () => 42 as never,
        ),
      ];
      const dispatchResult = target.dispatchEvent(makePointerEvent('pointerdown', 1));
      for (const stop of stops) stop();

      check(dispatchResult === false, 'Valid disposition must still prevent default when another disposition fails.');
      check(seen.join(',') === 'b1,b2,b3', `Behavior listeners must still receive input; got ${seen.join(',')}.`);
      check(errors.length === 1, `Expected 1 surfaced error event, got ${errors.length}.`);
      check(errors[0] instanceof AggregateError, 'Multiple disposition + behavior errors must aggregate.');
      const aggregate = errors[0].errors;
      check(aggregate.length === 3, `Expected 3 aggregated errors, got ${aggregate.length}.`);
      check(aggregate.includes(dispError), 'AggregateError must include thrown disposition error.');
      check(aggregate.includes(behaviorError), 'AggregateError must include thrown behavior error.');
      check(
        aggregate.some((error) => isErrorCode(error, RendererError, 'INVALID_INPUT_DISPOSITION')),
        'AggregateError must include malformed disposition RendererError.',
      );

      // Single disposition error with clean behavior listeners surfaces original error identity.
      errors.length = 0;
      seen.length = 0;
      const singleError = new Error('single-disposition-error');
      const stopSingle = renderer.subscribeInput(
        () => {
          seen.push('clean-behavior');
        },
        () => {
          throw singleError;
        },
      );
      target.dispatchEvent(makePointerEvent('pointerdown', 2));
      stopSingle();
      check(seen.join(',') === 'clean-behavior', 'Single disposition error must still deliver behavior listener.');
      check(errors.length === 1 && errors[0] === singleError, 'Single disposition error must surface unchanged.');
    } finally {
      window.removeEventListener('error', onWindowError);
      await renderer.dispose();
      target.remove();
    }
  }

  // 1b. Synchronous dispose() inside decideDisposition stops later listeners and post-dispose disposition.
  {
    const target = createTarget();
    const renderer = createSvgRenderer({ target });
    const kernel = createCanvasKernel();
    try {
      renderer.updateDocument({ type: 'reset', view: kernel.read() });
      renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

      const calls: string[] = [];
      renderer.subscribeInput(
        () => {
          calls.push('b1');
        },
        () => {
          calls.push('d1');
          return { defaultAction: 'prevent' };
        },
      );
      renderer.subscribeInput(
        () => {
          calls.push('b2');
        },
        () => {
          calls.push('d2-disposes');
          void renderer.dispose();
          return undefined;
        },
      );
      renderer.subscribeInput(
        () => {
          calls.push('b3');
        },
        () => {
          calls.push('d3-after-dispose');
          return { defaultAction: 'prevent' };
        },
      );

      const dispatchResult = target.dispatchEvent(makePointerEvent('pointerdown', 3));
      check(
        calls.join(',') === 'd1,d2-disposes',
        `dispose() in decideDisposition must stop later listeners; got ${calls.join(',')}.`,
      );
      check(dispatchResult === true, 'Default action must not be prevented after synchronous dispose().');
    } finally {
      await renderer.dispose();
      target.remove();
    }
  }

  // 1c. Synchronous dispose() inside behavior listener stops remaining listeners, queued inputs, and disposition.
  {
    const target = createTarget();
    const renderer = createSvgRenderer({ target });
    const kernel = createCanvasKernel();
    try {
      renderer.updateDocument({ type: 'reset', view: kernel.read() });
      renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

      const calls: string[] = [];
      renderer.subscribeInput((input) => {
        calls.push(`b1:${input.type}`);
        target.dispatchEvent(makePointerEvent('pointermove', 4));
        void renderer.dispose();
        return { defaultAction: 'prevent' };
      });
      renderer.subscribeInput((input) => {
        calls.push(`b2:${input.type}`);
      });

      const dispatchResult = target.dispatchEvent(makePointerEvent('pointerdown', 4));
      check(
        calls.join(',') === 'b1:pointer.down',
        `dispose() in behavior listener must stop remaining listeners and queued inputs; got ${calls.join(',')}.`,
      );
      check(dispatchResult === true, 'Behavior disposition must not apply after synchronous dispose().');
    } finally {
      await renderer.dispose();
      target.remove();
    }
  }

  // 1d. Normal unsubscribe (without dispose()) still delivers current event to snapshotted listeners.
  {
    const target = createTarget();
    const renderer = createSvgRenderer({ target });
    const kernel = createCanvasKernel();
    try {
      renderer.updateDocument({ type: 'reset', view: kernel.read() });
      renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

      const calls: string[] = [];
      let stopSecond!: () => void;
      const stopFirst = renderer.subscribeInput(() => {
        calls.push('first');
        stopSecond();
      });
      stopSecond = renderer.subscribeInput(() => {
        calls.push('second');
      });

      target.dispatchEvent(makePointerEvent('pointerdown', 5));
      target.dispatchEvent(makePointerEvent('pointerdown', 6));
      stopFirst();
      check(
        calls.join(',') === 'first,second,first',
        `Normal unsubscribe must preserve current snapshot delivery and skip subsequent events; got ${calls.join(',')}.`,
      );
    } finally {
      await renderer.dispose();
      target.remove();
    }
  }
}

async function constructorAtomicRollback(): Promise<void> {
  // 2a. new window.ResizeObserver(...) throws.
  {
    const target = createTarget();
    const originalResizeObserver = window.ResizeObserver;
    const ctorError = new Error('resize-observer-ctor-boom');
    try {
      window.ResizeObserver = class FailingResizeObserver {
        constructor() {
          throw ctorError;
        }
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      };
      const caught = thrownBy(() => createSvgRenderer({ target }));
      check(caught === ctorError, 'Constructor must propagate ResizeObserver constructor error.');
      check(
        target.querySelector('[data-nodebraid-renderer-svg-root]') === null,
        'Failed ResizeObserver constructor must remove projection root.',
      );
      check(!target.hasAttribute('tabindex'), 'Failed ResizeObserver constructor must remove temporary tabindex.');
    } finally {
      window.ResizeObserver = originalResizeObserver;
    }
    const retry = createSvgRenderer({ target });
    await retry.dispose();
    target.remove();
  }

  // 2b. resizeObserver.observe(target) throws.
  {
    const target = createTarget();
    const originalResizeObserver = window.ResizeObserver;
    const observeError = new Error('resize-observer-observe-boom');
    let disconnected = false;
    try {
      window.ResizeObserver = class FailingObserveResizeObserver {
        observe(): void {
          throw observeError;
        }
        unobserve(): void {}
        disconnect(): void {
          disconnected = true;
        }
      };
      const caught = thrownBy(() => createSvgRenderer({ target }));
      check(caught === observeError, 'Constructor must propagate ResizeObserver.observe error.');
      check(disconnected, 'Failed ResizeObserver.observe must disconnect observer.');
      check(
        target.querySelector('[data-nodebraid-renderer-svg-root]') === null,
        'Failed ResizeObserver.observe must remove projection root.',
      );
      check(!target.hasAttribute('tabindex'), 'Failed ResizeObserver.observe must remove temporary tabindex.');
    } finally {
      window.ResizeObserver = originalResizeObserver;
    }
    const retry = createSvgRenderer({ target });
    await retry.dispose();
    target.remove();
  }

  // 2c. target.addEventListener throws midway -> cleans up earlier listeners, observer, root, tabindex, reservation.
  {
    const target = createTarget();
    target.setAttribute('tabindex', '5');
    const originalResizeObserver = window.ResizeObserver;
    const originalAdd = target.addEventListener;
    const originalRemove = target.removeEventListener;
    const listenerError = new Error('wheel-listener-boom');
    const added: Array<readonly [string, EventListenerOrEventListenerObject | null]> = [];
    const removed: Array<readonly [string, EventListenerOrEventListenerObject | null]> = [];
    let disconnected = false;
    try {
      window.ResizeObserver = class TrackingResizeObserver {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {
          disconnected = true;
        }
      };
      target.addEventListener = function addEventListener(...args: Parameters<EventTarget['addEventListener']>): void {
        if (args[0] === 'wheel') throw listenerError;
        added.push([args[0], args[1]]);
        originalAdd.apply(this, args);
      };
      target.removeEventListener = function removeEventListener(
        ...args: Parameters<EventTarget['removeEventListener']>
      ): void {
        removed.push([args[0], args[1]]);
        originalRemove.apply(this, args);
      };
      const caught = thrownBy(() => createSvgRenderer({ target }));
      check(caught === listenerError, 'Constructor must propagate addEventListener error.');
      check(added.length === 5, `Expected 5 listeners registered before wheel, got ${added.length}.`);
      check(removed.length === added.length, `Expected all ${added.length} listeners removed, got ${removed.length}.`);
      for (const [type, listener] of added) {
        check(
          removed.some(([removedType, removedListener]) => removedType === type && removedListener === listener),
          `Expected listener ${type} to be removed on constructor rollback.`,
        );
      }
      check(disconnected, 'Constructor listener failure must disconnect ResizeObserver.');
      check(
        target.querySelector('[data-nodebraid-renderer-svg-root]') === null,
        'Constructor listener failure must remove projection root.',
      );
      check(target.getAttribute('tabindex') === '5', 'Existing caller tabindex must be preserved on rollback.');
    } finally {
      window.ResizeObserver = originalResizeObserver;
      target.addEventListener = originalAdd;
      target.removeEventListener = originalRemove;
    }
    const retry = createSvgRenderer({ target });
    await retry.dispose();
    target.remove();
  }

  // 2d. Double failure during constructor rollback retains target reservation and throws AggregateError.
  {
    const target = createTarget();
    const originalResizeObserver = window.ResizeObserver;
    const originalAdd = target.addEventListener;
    const originalRemove = target.removeEventListener;
    const primaryError = new Error('wheel-primary-boom');
    const rollbackError = new Error('remove-listener-rollback-boom');
    let disconnected = false;
    let failedRemoval = false;
    try {
      window.ResizeObserver = class TrackingResizeObserver {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {
          disconnected = true;
        }
      };
      target.addEventListener = function addEventListener(...args: Parameters<EventTarget['addEventListener']>): void {
        if (args[0] === 'wheel') throw primaryError;
        originalAdd.apply(this, args);
      };
      target.removeEventListener = function removeEventListener(
        ...args: Parameters<EventTarget['removeEventListener']>
      ): void {
        if (!failedRemoval) {
          failedRemoval = true;
          throw rollbackError;
        }
        originalRemove.apply(this, args);
      };
      const caught = thrownBy(() => createSvgRenderer({ target }));
      check(caught instanceof AggregateError, 'Double failure in constructor rollback must throw AggregateError.');
      check(
        caught.errors.length === 2 && caught.errors[0] === primaryError && caught.errors[1] === rollbackError,
        'AggregateError must contain [primaryError, rollbackError].',
      );
      check(disconnected, 'Rollback must continue disconnecting ResizeObserver after listener removal error.');
      check(
        target.querySelector('[data-nodebraid-renderer-svg-root]') === null,
        'Rollback must continue removing projection root after listener removal error.',
      );
      check(!target.hasAttribute('tabindex'), 'Rollback must continue removing temporary tabindex.');
    } finally {
      window.ResizeObserver = originalResizeObserver;
      target.addEventListener = originalAdd;
      target.removeEventListener = originalRemove;
    }
    const occupied = thrownBy(() => createSvgRenderer({ target }));
    check(
      isErrorCode(occupied, SvgRendererError, 'TARGET_OCCUPIED'),
      'Failed constructor rollback must retain target reservation.',
    );
    target.remove();
  }
}

async function shadowDomFocusAndUnfocusedKeyboardPolicy(): Promise<void> {
  // 3a. Shadow DOM focus() and focused keyboard handling + unfocused <foreignObject><input> typing.
  const host = document.createElement('div');
  document.body.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const target = createTarget(shadow);
  const foreignObject = document.createElementNS(SVG_NS, 'foreignObject');
  foreignObject.setAttribute('width', '200');
  foreignObject.setAttribute('height', '40');
  const input = document.createElement('input');
  foreignObject.append(input);
  target.append(foreignObject);

  const renderer = createSvgRenderer({
    target,
    input: { keyboard: { preventDefault: true, stopPropagation: true } },
  });
  const kernel = createCanvasKernel();
  try {
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    const seenKeys: string[] = [];
    renderer.subscribeInput((event) => {
      if (event.type === 'key.down' || event.type === 'key.up') {
        seenKeys.push(`${event.type}:${event.key}`);
      }
    });

    renderer.focus();
    check(shadow.activeElement === target, 'Shadow DOM renderer.focus() must focus the target SVG.');

    let shadowHostKeydowns = 0;
    const countShadowKeydown = (): void => {
      shadowHostKeydowns += 1;
    };
    shadow.addEventListener('keydown', countShadowKeydown);

    const focusedDown = new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', bubbles: true, cancelable: true });
    const focusedUp = new KeyboardEvent('keyup', { key: 'a', code: 'KeyA', bubbles: true, cancelable: true });
    target.dispatchEvent(focusedDown);
    target.dispatchEvent(focusedUp);
    check(focusedDown.defaultPrevented, 'Focused Shadow DOM target must apply keyboard preventDefault policy.');
    check(Number(shadowHostKeydowns) === 0, 'Focused Shadow DOM target must apply keyboard stopPropagation policy.');
    check(
      seenKeys.join(',') === 'key.down:a,key.up:a',
      `Focused Shadow DOM target must emit key.down and key.up; got ${seenKeys.join(',')}.`,
    );

    // Focus descendant <input> inside <foreignObject>: keyboard policy must NOT intercept it.
    input.focus();
    check(shadow.activeElement === input, 'Expected descendant input to hold shadow focus.');
    const descendantDown = new KeyboardEvent('keydown', { key: 'x', code: 'KeyX', bubbles: true, cancelable: true });
    input.dispatchEvent(descendantDown);
    check(!descendantDown.defaultPrevented, 'Unfocused SVG target must not preventDefault on descendant input.');
    check(Number(shadowHostKeydowns) === 1, 'Unfocused SVG target must not stopPropagation on descendant input.');
    check(
      seenKeys.join(',') === 'key.down:a,key.up:a',
      'Unfocused SVG target must not emit keyboard inputs for descendant input.',
    );
  } finally {
    await renderer.dispose();
    host.remove();
  }

  // 3b. Light DOM unfocused <foreignObject><input> typing is also unblocked.
  const lightTarget = createTarget();
  const lightForeign = document.createElementNS(SVG_NS, 'foreignObject');
  lightForeign.setAttribute('width', '200');
  lightForeign.setAttribute('height', '40');
  const lightInput = document.createElement('input');
  lightForeign.append(lightInput);
  lightTarget.append(lightForeign);
  const lightRenderer = createSvgRenderer({
    target: lightTarget,
    input: { keyboard: { preventDefault: true, stopPropagation: true } },
  });
  try {
    const lightKernel = createCanvasKernel();
    lightRenderer.updateDocument({ type: 'reset', view: lightKernel.read() });
    lightRenderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    lightInput.focus();
    let bodyKeydowns = 0;
    const onBodyKeydown = (): void => {
      bodyKeydowns += 1;
    };
    document.body.addEventListener('keydown', onBodyKeydown);
    try {
      const event = new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', bubbles: true, cancelable: true });
      lightInput.dispatchEvent(event);
      check(!event.defaultPrevented, 'Unfocused light DOM SVG must not preventDefault on descendant input.');
      check(bodyKeydowns === 1, 'Unfocused light DOM SVG must not stopPropagation on descendant input.');
    } finally {
      document.body.removeEventListener('keydown', onBodyKeydown);
    }
  } finally {
    await lightRenderer.dispose();
    lightTarget.remove();
  }
}

async function commitPreflightAndReentrancy(): Promise<void> {
  const n1 = nodeId('preflight-n1');
  const n2 = nodeId('preflight-n2');
  const e1 = edgeId('preflight-e1');

  // 4a. Out-of-sync commit fails with DOCUMENT_OUT_OF_SYNC before ports / edges.resolve / createEdgeGeometries.
  {
    const target = createTarget();
    let resolveCalls = 0;
    let failResolve = false;
    const edges: SvgEdgeConfig = {
      previewPath: 'bezier',
      resolve: () => {
        resolveCalls += 1;
        if (failResolve) return null as never;
        return { path: 'bezier' };
      },
    };
    const renderer = createSvgRenderer({ target, edges });
    const kernel = createCanvasKernel();
    const firstCommit = kernel.transact((tx) => {
      tx.nodes.add({ id: n1, type: 'task', position: { x: 10, y: 10 }, size: { width: 80, height: 40 }, data: null });
      tx.nodes.add({ id: n2, type: 'task', position: { x: 160, y: 10 }, size: { width: 80, height: 40 }, data: null });
      tx.edges.add({ id: e1, type: 'flow', source: { nodeId: n1 }, target: { nodeId: n2 }, data: null });
    });
    check(firstCommit, 'Expected initial commit.');
    try {
      renderer.updateDocument({ type: 'reset', view: kernel.read() });
      resolveCalls = 0;
      failResolve = true;
      let portsReads = 0;
      const outOfSyncUpdate: RendererDocumentUpdate = {
        type: 'commit',
        commit: firstCommit,
        get ports(): PortSnapshot {
          portsReads += 1;
          throw new Error('ports must not be read for out-of-sync commit');
        },
      };
      const caught = thrownBy(() => renderer.updateDocument(outOfSyncUpdate));
      check(
        isErrorCode(caught, RendererError, 'DOCUMENT_OUT_OF_SYNC'),
        `Expected DOCUMENT_OUT_OF_SYNC, got ${String(caught)}.`,
      );
      check(resolveCalls === 0, `edges.resolve must not run on out-of-sync commit; ran ${resolveCalls} times.`);
      check(portsReads === 0, `update.ports must not be read on out-of-sync commit; read ${portsReads} times.`);

      // Same-revision BASELINE_CONTENT_MISMATCH also rejects before ports / edges.resolve / createEdgeGeometries.
      const divergingKernel = createCanvasKernel();
      divergingKernel.transact((tx) => {
        tx.nodes.add({
          id: n1,
          type: 'task',
          position: { x: 999, y: 10 },
          size: { width: 80, height: 40 },
          data: null,
        });
        tx.nodes.add({
          id: n2,
          type: 'task',
          position: { x: 160, y: 10 },
          size: { width: 80, height: 40 },
          data: null,
        });
        tx.edges.add({ id: e1, type: 'flow', source: { nodeId: n1 }, target: { nodeId: n2 }, data: null });
      });
      const contentMismatchCommit = divergingKernel.transact((tx) => {
        tx.nodes.replace(n1, {
          id: n1,
          type: 'task',
          position: { x: 1000, y: 10 },
          size: { width: 80, height: 40 },
          data: null,
        });
      });
      check(contentMismatchCommit, 'Expected content-mismatch commit.');
      const mismatchUpdate: RendererDocumentUpdate = {
        type: 'commit',
        commit: contentMismatchCommit,
        get ports(): PortSnapshot {
          portsReads += 1;
          throw new Error('ports must not be read on BASELINE_CONTENT_MISMATCH');
        },
      };
      const mismatchCaught = thrownBy(() => renderer.updateDocument(mismatchUpdate));
      check(
        isErrorCode(mismatchCaught, RendererError, 'DOCUMENT_OUT_OF_SYNC') &&
          (mismatchCaught as RendererError).details.issue === 'BASELINE_CONTENT_MISMATCH',
        `Expected BASELINE_CONTENT_MISMATCH, got ${String(mismatchCaught)}.`,
      );
      check(resolveCalls === 0, `edges.resolve must not run on BASELINE_CONTENT_MISMATCH; ran ${resolveCalls} times.`);
      check(portsReads === 0, `update.ports must not be read on BASELINE_CONTENT_MISMATCH; read ${portsReads} times.`);
    } finally {
      await renderer.dispose();
      target.remove();
    }
  }

  // 4b. Synchronous dispose() inside createNodeContent, edges.resolve, and update getters throws RENDERER_DISPOSED without DOM mutation.
  {
    // createNodeContent disposes during reset on node 1 of 2 -> stops before node 2, zero DOM mutation.
    const targetReset = createTarget();
    let resetContentCalls = 0;
    let rendererReset!: CanvasRenderer;
    rendererReset = createSvgRenderer({
      target: targetReset,
      createNodeContent: ({ document: ownerDocument }) => {
        resetContentCalls += 1;
        void rendererReset.dispose();
        return ownerDocument.createElementNS(SVG_NS, 'g');
      },
    });
    const resetKernel = createCanvasKernel();
    resetKernel.transact((tx) => {
      tx.nodes.add({ id: n1, type: 'task', position: { x: 10, y: 10 }, size: { width: 80, height: 40 }, data: 'v1' });
      tx.nodes.add({ id: n2, type: 'task', position: { x: 160, y: 10 }, size: { width: 80, height: 40 }, data: 'v1' });
    });
    try {
      const domBefore = targetReset.innerHTML;
      const caught = thrownBy(() => rendererReset.updateDocument({ type: 'reset', view: resetKernel.read() }));
      check(
        isErrorCode(caught, RendererError, 'RENDERER_DISPOSED'),
        'dispose() in createNodeContent during reset must throw.',
      );
      check(
        resetContentCalls === 1,
        `createNodeContent during reset must stop after dispose(); got ${resetContentCalls} calls.`,
      );
      check(targetReset.innerHTML === domBefore, 'DOM must not mutate after dispose() inside reset createNodeContent.');
    } finally {
      await rendererReset.dispose();
      targetReset.remove();
    }

    // createNodeContent disposes during commit on node 1 of 2 -> stops before node 2, zero DOM mutation.
    const target = createTarget();
    let contentCalls = 0;
    let disposeOnNext = false;
    let renderer!: CanvasRenderer;
    renderer = createSvgRenderer({
      target,
      createNodeContent: ({ document: ownerDocument }) => {
        contentCalls += 1;
        if (disposeOnNext) void renderer.dispose();
        return ownerDocument.createElementNS(SVG_NS, 'g');
      },
    });
    const kernel = createCanvasKernel();
    kernel.transact((tx) => {
      tx.nodes.add({ id: n1, type: 'task', position: { x: 10, y: 10 }, size: { width: 80, height: 40 }, data: 'v1' });
      tx.nodes.add({ id: n2, type: 'task', position: { x: 160, y: 10 }, size: { width: 80, height: 40 }, data: 'v1' });
    });
    try {
      renderer.updateDocument({ type: 'reset', view: kernel.read() });
      const domBefore = target.innerHTML;
      contentCalls = 0;
      disposeOnNext = true;
      const commit = kernel.transact((tx) => {
        tx.nodes.replace(n1, {
          id: n1,
          type: 'task',
          position: { x: 50, y: 60 },
          size: { width: 80, height: 40 },
          data: 'v2',
        });
        tx.nodes.replace(n2, {
          id: n2,
          type: 'task',
          position: { x: 200, y: 60 },
          size: { width: 80, height: 40 },
          data: 'v2',
        });
      });
      check(commit, 'Expected commit.');
      const caught = thrownBy(() => renderer.updateDocument({ type: 'commit', commit }));
      check(isErrorCode(caught, RendererError, 'RENDERER_DISPOSED'), 'dispose() in createNodeContent must throw.');
      check(contentCalls === 1, `createNodeContent must stop after dispose(); got ${contentCalls} calls.`);
      check(target.innerHTML === domBefore, 'DOM must not mutate after dispose() inside createNodeContent.');
    } finally {
      await renderer.dispose();
      target.remove();
    }
  }

  {
    // edges.resolve disposes on edge 1 of 2 during reset -> stops before edge 2, zero DOM mutation.
    const e2 = edgeId('preflight-e2');
    const target = createTarget();
    let renderer!: CanvasRenderer;
    let resolveCalls = 0;
    renderer = createSvgRenderer({
      target,
      edges: {
        previewPath: 'bezier',
        resolve: () => {
          resolveCalls += 1;
          void renderer.dispose();
          return { path: 'bezier' };
        },
      },
    });
    const kernel = createCanvasKernel();
    kernel.transact((tx) => {
      tx.nodes.add({ id: n1, type: 'task', position: { x: 10, y: 10 }, size: { width: 80, height: 40 }, data: null });
      tx.nodes.add({ id: n2, type: 'task', position: { x: 160, y: 10 }, size: { width: 80, height: 40 }, data: null });
      tx.edges.add({ id: e1, type: 'flow', source: { nodeId: n1 }, target: { nodeId: n2 }, data: null });
      tx.edges.add({ id: e2, type: 'flow', source: { nodeId: n2 }, target: { nodeId: n1 }, data: null });
    });
    try {
      const domBefore = target.innerHTML;
      const caught = thrownBy(() => renderer.updateDocument({ type: 'reset', view: kernel.read() }));
      check(isErrorCode(caught, RendererError, 'RENDERER_DISPOSED'), 'dispose() in edges.resolve must throw.');
      check(resolveCalls === 1, `edges.resolve must stop before edge 2 after dispose(); got ${resolveCalls} calls.`);
      check(target.innerHTML === domBefore, 'DOM must not mutate after dispose() inside edges.resolve.');
    } finally {
      await renderer.dispose();
      target.remove();
    }

    // Returned presentation getter disposing during commit stops before edge 2 and does not mask RENDERER_DISPOSED.
    const targetGetter = createTarget();
    let rendererGetter!: CanvasRenderer;
    let getterResolveCalls = 0;
    let disposeInGetter = false;
    rendererGetter = createSvgRenderer({
      target: targetGetter,
      edges: {
        previewPath: 'bezier',
        resolve: () => {
          getterResolveCalls += 1;
          if (!disposeInGetter) return { path: 'bezier' };
          return {
            get path(): 'bezier' {
              void rendererGetter.dispose();
              return 'invalid-after-dispose' as never;
            },
          };
        },
      },
    });
    try {
      rendererGetter.updateDocument({ type: 'reset', view: kernel.read() });
      const domBefore = targetGetter.innerHTML;
      getterResolveCalls = 0;
      disposeInGetter = true;
      const commit = kernel.transact((tx) => {
        tx.edges.replace(e1, { id: e1, type: 'flow', source: { nodeId: n1 }, target: { nodeId: n2 }, data: 'v2' });
        tx.edges.replace(e2, { id: e2, type: 'flow', source: { nodeId: n2 }, target: { nodeId: n1 }, data: 'v2' });
      });
      check(commit, 'Expected commit.');
      const caught = thrownBy(() => rendererGetter.updateDocument({ type: 'commit', commit }));
      check(
        isErrorCode(caught, RendererError, 'RENDERER_DISPOSED'),
        `Presentation getter dispose() must throw RENDERER_DISPOSED, got ${String(caught)}.`,
      );
      check(
        getterResolveCalls === 1,
        `Presentation getter dispose() must stop before edge 2; got ${getterResolveCalls} calls.`,
      );
      check(
        targetGetter.innerHTML === domBefore,
        'DOM must not mutate after dispose() inside edge presentation getter.',
      );
    } finally {
      await rendererGetter.dispose();
      targetGetter.remove();
    }
  }

  {
    // updateDocument getters (view/ports on reset, commit/ports on commit) disposing throw RENDERER_DISPOSED without DOM mutation.
    const kernel = createCanvasKernel();
    kernel.transact((tx) => {
      tx.nodes.add({ id: n1, type: 'task', position: { x: 10, y: 10 }, size: { width: 80, height: 40 }, data: 'v1' });
    });
    const baseView = kernel.read();
    const nextCommit = kernel.transact((tx) => {
      tx.nodes.replace(n1, {
        id: n1,
        type: 'task',
        position: { x: 50, y: 20 },
        size: { width: 80, height: 40 },
        data: 'v2',
      });
    });
    check(nextCommit, 'Expected commit for getter disposal test.');

    const runUpdateGetterDispose = async (
      name: string,
      setupBaseline: boolean,
      makeUpdate: (renderer: CanvasRenderer) => RendererDocumentUpdate,
    ): Promise<void> => {
      const target = createTarget();
      const renderer = createSvgRenderer({ target });
      try {
        if (setupBaseline) renderer.updateDocument({ type: 'reset', view: baseView });
        const domBefore = target.innerHTML;
        const caught = thrownBy(() => renderer.updateDocument(makeUpdate(renderer)));
        check(
          isErrorCode(caught, RendererError, 'RENDERER_DISPOSED'),
          `dispose() in ${name} must throw RENDERER_DISPOSED.`,
        );
        check(target.innerHTML === domBefore, `DOM must not mutate after dispose() in ${name}.`);
      } finally {
        await renderer.dispose();
        target.remove();
      }
    };

    await runUpdateGetterDispose('reset view getter', false, (renderer) => ({
      type: 'reset',
      get view() {
        void renderer.dispose();
        return baseView;
      },
    }));
    await runUpdateGetterDispose('reset ports getter', false, (renderer) => ({
      type: 'reset',
      view: baseView,
      get ports() {
        void renderer.dispose();
        return undefined;
      },
    }));
    await runUpdateGetterDispose('commit getter', true, (renderer) => ({
      type: 'commit',
      get commit() {
        void renderer.dispose();
        return nextCommit;
      },
    }));
    await runUpdateGetterDispose('commit ports getter', true, (renderer) => ({
      type: 'commit',
      commit: nextCommit,
      get ports() {
        void renderer.dispose();
        return undefined;
      },
    }));
  }

  {
    // updateSession and updateInteraction getters disposing throw RENDERER_DISPOSED without DOM mutation.
    const targetSession = createTarget();
    const rendererSession = createSvgRenderer({ target: targetSession });
    const kernel = createCanvasKernel();
    kernel.transact((tx) => {
      tx.nodes.add({ id: n1, type: 'task', position: { x: 10, y: 10 }, size: { width: 80, height: 40 }, data: null });
    });
    try {
      rendererSession.updateDocument({ type: 'reset', view: kernel.read() });
      const domBefore = targetSession.innerHTML;
      const sessionSnapshot: SessionSnapshot = {
        selection: { nodeIds: [n1], edgeIds: [] },
        get viewport() {
          void rendererSession.dispose();
          return { x: 10, y: 20, zoom: 2 };
        },
      };
      const caught = thrownBy(() => rendererSession.updateSession(sessionSnapshot));
      check(isErrorCode(caught, RendererError, 'RENDERER_DISPOSED'), 'dispose() in session getter must throw.');
      check(targetSession.innerHTML === domBefore, 'DOM must not mutate after dispose() inside session getter.');
    } finally {
      await rendererSession.dispose();
      targetSession.remove();
    }

    const targetInteraction = createTarget();
    const rendererInteraction = createSvgRenderer({ target: targetInteraction });
    try {
      rendererInteraction.updateDocument({ type: 'reset', view: kernel.read() });
      rendererInteraction.updateSession({
        selection: { nodeIds: [], edgeIds: [] },
        viewport: { x: 0, y: 0, zoom: 1 },
      });
      const domBefore = targetInteraction.innerHTML;
      const projection: InteractionProjection = {
        type: 'box-selection',
        get rect() {
          void rendererInteraction.dispose();
          return { x: 0, y: 0, width: 50, height: 50 };
        },
      };
      const caught = thrownBy(() => rendererInteraction.updateInteraction(projection));
      check(isErrorCode(caught, RendererError, 'RENDERER_DISPOSED'), 'dispose() in interaction getter must throw.');
      check(
        targetInteraction.innerHTML === domBefore,
        'DOM must not mutate after dispose() inside interaction getter.',
      );
    } finally {
      await rendererInteraction.dispose();
      targetInteraction.remove();
    }
  }

  // 4c. Reentrant updateDocument / updateSession / updateInteraction throws REENTRANT_PROJECTION_UPDATE without corruption.
  {
    const target = createTarget();
    const kernel = createCanvasKernel();
    kernel.transact((tx) => {
      tx.nodes.add({ id: n1, type: 'task', position: { x: 10, y: 20 }, size: { width: 80, height: 40 }, data: 'a' });
    });
    const reentrantIssues: string[] = [];
    let attemptReentrant = false;
    let renderer!: CanvasRenderer;
    renderer = createSvgRenderer({
      target,
      createNodeContent: ({ document: ownerDocument }) => {
        if (attemptReentrant) {
          for (const op of [
            () => renderer.updateDocument({ type: 'reset', view: kernel.read() }),
            () =>
              renderer.updateSession({
                selection: { nodeIds: [n1], edgeIds: [] },
                viewport: { x: 5, y: 5, zoom: 1 },
              }),
            () => renderer.updateInteraction(null),
          ]) {
            const err = thrownBy(op);
            check(isErrorCode(err, RendererError, 'DOCUMENT_OUT_OF_SYNC'), 'Reentrant update must throw.');
            reentrantIssues.push(String((err as RendererError).details.issue));
          }
        }
        return ownerDocument.createElementNS(SVG_NS, 'g');
      },
    });
    try {
      renderer.updateDocument({ type: 'reset', view: kernel.read() });
      renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

      attemptReentrant = true;
      const commit = kernel.transact((tx) => {
        tx.nodes.replace(n1, {
          id: n1,
          type: 'task',
          position: { x: 30, y: 40 },
          size: { width: 80, height: 40 },
          data: 'b',
        });
      });
      check(commit, 'Expected commit.');
      renderer.updateDocument({ type: 'commit', commit });
      check(
        reentrantIssues.join(',') ===
          'REENTRANT_PROJECTION_UPDATE,REENTRANT_PROJECTION_UPDATE,REENTRANT_PROJECTION_UPDATE',
        `Expected 3 REENTRANT_PROJECTION_UPDATE errors, got ${reentrantIssues.join(',')}.`,
      );
      check(
        target.querySelector(`[data-nodebraid-node-id="${n1}"]`)?.getAttribute('transform') === 'translate(30 40)',
        'Outer commit must complete cleanly when callback catches reentrant errors.',
      );

      // Reentrant call from updateSession getter throws and leaves session intact.
      attemptReentrant = false;
      const sessionErr = thrownBy(() =>
        renderer.updateSession({
          selection: { nodeIds: [n1], edgeIds: [] },
          get viewport() {
            renderer.updateInteraction(null);
            return { x: 99, y: 99, zoom: 2 };
          },
        }),
      );
      check(
        isErrorCode(sessionErr, RendererError, 'DOCUMENT_OUT_OF_SYNC') &&
          (sessionErr as RendererError).details.issue === 'REENTRANT_PROJECTION_UPDATE',
        'Reentrant updateInteraction inside updateSession getter must throw REENTRANT_PROJECTION_UPDATE.',
      );
      check(
        target.querySelector('[data-nodebraid-renderer-svg-root]')?.getAttribute('transform') === 'matrix(1 0 0 1 0 0)',
        'Failed reentrant updateSession must not mutate projection transform.',
      );

      // Follow-up valid updateSession and updateInteraction must succeed (reentrancy guard reset in finally).
      renderer.updateSession({ selection: { nodeIds: [n1], edgeIds: [] }, viewport: { x: 12, y: 14, zoom: 1 } });
      renderer.updateInteraction({ type: 'box-selection', rect: { x: 0, y: 0, width: 20, height: 20 } });
      check(
        target.querySelector('[data-nodebraid-renderer-svg-root]')?.getAttribute('transform') ===
          'matrix(1 0 0 1 12 14)',
        'Follow-up updateSession must succeed after failed reentrant call.',
      );
      check(
        target.querySelector('[data-nodebraid-box-selection]') !== null,
        'Follow-up updateInteraction must succeed after failed reentrant call.',
      );
    } finally {
      await renderer.dispose();
      target.remove();
    }
  }
}

async function straightLineEdgePortOnlyCommit(): Promise<void> {
  const a = nodeId('port-sync-a');
  const b = nodeId('port-sync-b');
  const unrelated = nodeId('port-sync-c');
  const ab = edgeId('port-sync-ab');

  const target = createTarget();
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 10, y: 10 }, size: { width: 80, height: 60 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 200, y: 10 }, size: { width: 80, height: 60 }, data: null });
    tx.nodes.add({
      id: unrelated,
      type: 'task',
      position: { x: 10, y: 150 },
      size: { width: 80, height: 40 },
      data: 'v1',
    });
    tx.edges.add({
      id: ab,
      type: 'flow',
      source: { nodeId: a, portId: 'out-1' },
      target: { nodeId: b, portId: 'in-1' },
      data: null,
    });
  });

  try {
    const view = kernel.read();
    renderer.updateDocument({
      type: 'reset',
      view,
      ports: {
        documentRevision: view.snapshot.revision,
        generation: 1,
        nodes: [
          { nodeId: a, ports: [{ id: 'out-1', role: 'source' }] },
          { nodeId: b, ports: [{ id: 'in-1', role: 'target' }] },
        ],
      },
    });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    const edgeElBefore = target.querySelector<SVGLineElement>(`[data-nodebraid-edge-id="${ab}"]`);
    check(edgeElBefore, 'Expected straight-line edge element.');
    check(edgeElBefore.getAttribute('y1') === '40', `Expected initial y1=40, got ${edgeElBefore.getAttribute('y1')}.`);

    // Commit touches only unrelated node while ports on untouched nodes `a` and `b` shift endpoints from y=40 to y=30.
    const commit1 = kernel.transact((tx) => {
      tx.nodes.replace(unrelated, {
        id: unrelated,
        type: 'task',
        position: { x: 20, y: 150 },
        size: { width: 80, height: 40 },
        data: 'v2',
      });
    });
    check(commit1, 'Expected commit1.');
    renderer.updateDocument({
      type: 'commit',
      commit: commit1,
      ports: {
        documentRevision: commit1.after.snapshot.revision,
        generation: 2,
        nodes: [
          {
            nodeId: a,
            ports: [
              { id: 'out-1', role: 'source' },
              { id: 'out-2', role: 'source' },
            ],
          },
          {
            nodeId: b,
            ports: [
              { id: 'in-1', role: 'target' },
              { id: 'in-2', role: 'target' },
            ],
          },
        ],
      },
    });

    const edgeElAfter = target.querySelector<SVGLineElement>(`[data-nodebraid-edge-id="${ab}"]`);
    const portElAfter = target.querySelector<SVGCircleElement>(
      `[data-nodebraid-port-node-id="${a}"][data-nodebraid-port-id="out-1"]`,
    );
    const targetPortElAfter = target.querySelector<SVGCircleElement>(
      `[data-nodebraid-port-node-id="${b}"][data-nodebraid-port-id="in-1"]`,
    );
    check(edgeElAfter === edgeElBefore, 'Port-only commit must preserve existing straight-line edge element identity.');
    check(
      portElAfter?.getAttribute('cy') === '30',
      `Expected moved source port cy=30, got ${portElAfter?.getAttribute('cy')}.`,
    );
    check(
      targetPortElAfter?.getAttribute('cy') === '30',
      `Expected moved target port cy=30, got ${targetPortElAfter?.getAttribute('cy')}.`,
    );
    check(
      edgeElAfter.getAttribute('y1') === '30',
      `Expected straight-line edge y1=30 after port move, got ${edgeElAfter.getAttribute('y1')}.`,
    );
    check(
      edgeElAfter.getAttribute('y2') === '30',
      `Expected straight-line edge y2=30 after port move, got ${edgeElAfter.getAttribute('y2')}.`,
    );
    const hitNewEdge = renderer.hitTest({ x: 145, y: 30 });
    const hitOldEdge = renderer.hitTest({ x: 145, y: 40 });
    check(
      hitNewEdge?.type === 'edge' && hitNewEdge.edgeId === ab,
      `hitTest at moved edge midpoint (145, 30) must hit edge ${ab}; got ${JSON.stringify(hitNewEdge)}.`,
    );
    check(
      hitOldEdge?.type === 'canvas',
      `hitTest at stale edge midpoint (145, 40) must miss moved edge; got ${JSON.stringify(hitOldEdge)}.`,
    );

    // Next commit removes `out-2` and `in-2` so `out-1` and `in-1` return to y=40.
    const commit2 = kernel.transact((tx) => {
      tx.nodes.replace(unrelated, {
        id: unrelated,
        type: 'task',
        position: { x: 30, y: 150 },
        size: { width: 80, height: 40 },
        data: 'v3',
      });
    });
    check(commit2, 'Expected commit2.');
    renderer.updateDocument({
      type: 'commit',
      commit: commit2,
      ports: {
        documentRevision: commit2.after.snapshot.revision,
        generation: 3,
        nodes: [
          { nodeId: a, ports: [{ id: 'out-1', role: 'source' }] },
          { nodeId: b, ports: [{ id: 'in-1', role: 'target' }] },
        ],
      },
    });
    check(
      edgeElAfter.getAttribute('y1') === '40',
      `Expected straight-line edge y1=40 after port restored, got ${edgeElAfter.getAttribute('y1')}.`,
    );
    check(
      edgeElAfter.getAttribute('y2') === '40',
      `Expected straight-line edge y2=40 after port restored, got ${edgeElAfter.getAttribute('y2')}.`,
    );
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

async function collisionFreeNulHandleKeys(): Promise<void> {
  const nodeLeft = nodeId('a');
  const nodeRight = nodeId('a\u0000b');
  const edgeNormal = edgeId('e');
  const edgeWithNul = edgeId('e\u0000source');

  const target = createTarget();
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({
      id: nodeLeft,
      type: 'task',
      position: { x: 10, y: 10 },
      size: { width: 80, height: 40 },
      data: null,
    });
    tx.nodes.add({
      id: nodeRight,
      type: 'task',
      position: { x: 200, y: 10 },
      size: { width: 80, height: 40 },
      data: null,
    });
    tx.edges.add({
      id: edgeNormal,
      type: 'flow',
      source: { nodeId: nodeLeft, portId: 'b\u0000c' },
      target: { nodeId: nodeRight },
      data: null,
    });
    tx.edges.add({
      id: edgeWithNul,
      type: 'flow',
      source: { nodeId: nodeRight, portId: 'c' },
      target: { nodeId: nodeLeft },
      data: null,
    });
  });

  try {
    const view = kernel.read();
    const makePorts = (documentRevision: number, generation: number): PortSnapshot => ({
      documentRevision,
      generation,
      nodes: [
        { nodeId: nodeLeft, ports: [{ id: 'b\u0000c', role: 'source' }] },
        { nodeId: nodeRight, ports: [{ id: 'c', role: 'source' }] },
      ],
    });
    renderer.updateDocument({ type: 'reset', view, ports: makePorts(view.snapshot.revision, 1) });
    renderer.updateSession({
      selection: { nodeIds: [], edgeIds: [edgeNormal, edgeWithNul] },
      viewport: { x: 0, y: 0, zoom: 1 },
    });

    const countPortCircles = (): number => target.querySelectorAll('[data-nodebraid-port-node-id]').length;
    const countEndpointCircles = (): number => target.querySelectorAll('[data-nodebraid-edge-endpoint-edge-id]').length;
    check(countPortCircles() === 2, `Expected 2 port handles after reset, got ${countPortCircles()}.`);
    check(countEndpointCircles() === 4, `Expected 4 edge endpoint handles after reset, got ${countEndpointCircles()}.`);

    // Repeated commits and node drags must reuse existing handles without leaking duplicates.
    for (let step = 1; step <= 2; step += 1) {
      const commit = kernel.transact((tx) => {
        tx.nodes.replace(nodeLeft, {
          id: nodeLeft,
          type: 'task',
          position: { x: 10 + step * 15, y: 10 },
          size: { width: 80, height: 40 },
          data: null,
        });
      });
      check(commit, 'Expected commit.');
      renderer.updateDocument({ type: 'commit', commit, ports: makePorts(commit.after.snapshot.revision, step + 1) });
      check(
        countPortCircles() === 2,
        `Expected 2 port handles after commit ${step} (no NUL collision leak), got ${countPortCircles()}.`,
      );
      check(
        countEndpointCircles() === 4,
        `Expected 4 edge endpoint handles after commit ${step}, got ${countEndpointCircles()}.`,
      );
    }

    renderer.updateInteraction({
      type: 'node-drag',
      nodes: [{ nodeId: nodeLeft, basePosition: { x: 40, y: 10 }, position: { x: 70, y: 50 } }],
    });
    check(countPortCircles() === 2, `Expected 2 port handles during drag, got ${countPortCircles()}.`);
    check(countEndpointCircles() === 4, `Expected 4 edge endpoint handles during drag, got ${countEndpointCircles()}.`);
    renderer.updateInteraction(null);
    check(countPortCircles() === 2, `Expected 2 port handles after drag clear, got ${countPortCircles()}.`);
    check(
      countEndpointCircles() === 4,
      `Expected 4 edge endpoint handles after drag clear, got ${countEndpointCircles()}.`,
    );
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

async function signedZeroGeometryCommitParity(): Promise<void> {
  const target = createTarget();
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const id = nodeId('signed-zero');
  const targetId = nodeId('signed-zero-target');
  const eId = edgeId('signed-zero-edge');
  try {
    kernel.transact((tx) => {
      tx.nodes.add({
        id,
        type: 'task',
        position: { x: -0, y: 0 },
        size: { width: 80, height: 40 },
        data: null,
      });
      tx.nodes.add({
        id: targetId,
        type: 'task',
        position: { x: 160, y: 0 },
        size: { width: 80, height: 40 },
        data: null,
      });
      tx.edges.add({
        id: eId,
        type: 'flow',
        source: { nodeId: id },
        target: { nodeId: targetId },
        waypoints: [{ x: -0, y: 20 }],
        data: null,
      });
    });
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    const toPosZero = kernel.transact((tx) => {
      const current = tx.query.getNode(id)!;
      tx.nodes.replace(id, { ...current, position: { x: 0, y: 0 } });
      const currentEdge = tx.query.getEdge(eId)!;
      tx.edges.replace(eId, { ...currentEdge, waypoints: [{ x: 0, y: 20 }] });
    });
    check(toPosZero, 'Expected Kernel commit for -0 -> +0 node position and edge waypoint change.');
    renderer.updateDocument({ type: 'commit', commit: toPosZero });

    const backToNegZero = kernel.transact((tx) => tx.applyChangeSet(toPosZero.changeSet, 'reverse'));
    check(backToNegZero, 'Expected Kernel reverse commit for +0 -> -0 node position and edge waypoint change.');
    renderer.updateDocument({ type: 'commit', commit: backToNegZero });

    const nodeEl = target.querySelector(`[data-nodebraid-node-id="${id}"]`);
    const edgeEl = target.querySelector(`[data-nodebraid-edge-id="${eId}"]`);
    check(nodeEl !== null, 'Expected SVG node element to remain rendered after signed-zero commits.');
    check(edgeEl !== null, 'Expected SVG edge element to remain rendered after signed-zero commits.');
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

export async function runLifecycleHardeningCases(): Promise<readonly string[]> {
  await emitInputDispositionErrorsAndDispose();
  await constructorAtomicRollback();
  await shadowDomFocusAndUnfocusedKeyboardPolicy();
  await commitPreflightAndReentrancy();
  await straightLineEdgePortOnlyCommit();
  await collisionFreeNulHandleKeys();
  await signedZeroGeometryCommitParity();
  return [
    'emit-input-disposition-errors-and-dispose',
    'constructor-atomic-rollback',
    'shadow-dom-focus-and-unfocused-keyboard-policy',
    'commit-preflight-and-reentrancy',
    'straight-line-edge-port-only-commit',
    'collision-free-nul-handle-keys',
    'signed-zero-geometry-commit-parity',
  ];
}
