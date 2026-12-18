import { createCanvasKernel, nodeId } from '@nodebraid/kernel';
import { commandPlugin } from '@nodebraid/plugin-command';
import {
  interactionHoverService,
  interactionPlugin,
  type InteractionHoverService,
} from '@nodebraid/plugin-interaction';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin, rendererService, type RendererService } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import { RendererError, type CanvasRenderer, type RendererCursor, type RendererInput } from '@nodebraid/renderer-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createSvgRenderer } from '../src';

const svgNamespace = 'http://www.w3.org/2000/svg';
const htmlNamespace = 'http://www.w3.org/1999/xhtml';

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function expectEqual(actual: unknown, expected: unknown, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message} (expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)})`);
  }
}

function thrownBy(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('Expected operation to throw.');
}

function createPositionedSvg(width = 400, height = 300): SVGSVGElement {
  const target = document.createElementNS(svgNamespace, 'svg');
  target.setAttribute('width', String(width));
  target.setAttribute('height', String(height));
  target.style.position = 'fixed';
  target.style.left = '0';
  target.style.top = '0';
  document.body.append(target);
  return target;
}

async function doubleClickSemanticInput(): Promise<void> {
  const target = createPositionedSvg();
  const kernel = createCanvasKernel();
  const nodeA = nodeId('dbl-node');
  kernel.transact((tx) => {
    tx.nodes.add({
      id: nodeA,
      type: 'task',
      position: { x: 40, y: 30 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  let renderer: CanvasRenderer | undefined;
  try {
    renderer = createSvgRenderer({ target });
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 20, y: 30, zoom: 2 } });

    const seen: RendererInput[] = [];
    let preventNext = false;
    const stop = renderer.subscribeInput(
      (input) => {
        seen.push(input);
      },
      (input) => (preventNext && input.type === 'double-click' ? { defaultAction: 'prevent' } : undefined),
    );

    // Node covers world x:[40..120], y:[30..70] -> screen x:[100..260], y:[90..170]
    const firstResult = target.dispatchEvent(
      new MouseEvent('dblclick', {
        clientX: 160,
        clientY: 130,
        button: 0,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    check(firstResult === true, 'Default double-click should not be prevented without disposition.');
    check(seen.length === 1 && seen[0]?.type === 'double-click', 'Expected one double-click semantic input.');
    const first = seen[0];
    check(
      first.screenPoint.x === 160 &&
        first.screenPoint.y === 130 &&
        first.worldPoint.x === 70 &&
        first.worldPoint.y === 50 &&
        first.button === 'primary' &&
        first.modifiers.shift === true &&
        first.modifiers.alt === false,
      `Unexpected double-click payload: ${JSON.stringify(first)}`,
    );
    const hit = renderer.hitTest(first.screenPoint);
    check(hit?.type === 'node' && hit.nodeId === nodeA, 'hitTest(double-click.screenPoint) must resolve the Node.');

    preventNext = true;
    const preventedResult = target.dispatchEvent(
      new MouseEvent('dblclick', {
        clientX: 160,
        clientY: 130,
        button: 0,
        bubbles: true,
        cancelable: true,
      }),
    );
    check(preventedResult === false, 'decideDisposition must prevent native dblclick default action.');

    stop();
    await renderer.dispose();
    renderer = undefined;

    const afterDispose = target.dispatchEvent(
      new MouseEvent('dblclick', { clientX: 160, clientY: 130, button: 0, bubbles: true, cancelable: true }),
    );
    expectEqual(afterDispose, true, 'Disposed renderer must stop handling dblclick.');
    expectEqual(seen.length, 2, 'Disposed renderer must not emit additional double-click inputs.');
  } finally {
    await renderer?.dispose();
    target.remove();
  }
}

async function contextMenuSemanticInputAndDisposition(): Promise<void> {
  const target = createPositionedSvg();
  const kernel = createCanvasKernel();
  let renderer: CanvasRenderer | undefined;
  try {
    renderer = createSvgRenderer({ target });
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 10, y: 20, zoom: 2 } });

    const seen: RendererInput[] = [];
    let preventNext = false;
    const stop = renderer.subscribeInput(
      (input) => {
        seen.push(input);
      },
      (input) => (preventNext && input.type === 'context-menu' ? { defaultAction: 'prevent' } : undefined),
    );

    const allowed = target.dispatchEvent(
      new MouseEvent('contextmenu', {
        clientX: 50,
        clientY: 60,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    check(allowed === true, 'Default contextmenu should not call preventDefault without policy or disposition.');
    check(seen.length === 1 && seen[0]?.type === 'context-menu', 'Expected one context-menu semantic input.');
    const received = seen[0];
    check(
      received.screenPoint.x === 50 &&
        received.screenPoint.y === 60 &&
        received.worldPoint.x === 20 &&
        received.worldPoint.y === 20 &&
        received.modifiers.control === true,
      `Unexpected context-menu payload: ${JSON.stringify(received)}`,
    );

    preventNext = true;
    const prevented = target.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 50, clientY: 60, bubbles: true, cancelable: true }),
    );
    check(prevented === false, 'decideDisposition must prevent native contextmenu default action.');

    stop();
    await renderer.dispose();
    renderer = undefined;

    const afterDispose = target.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 50, clientY: 60, bubbles: true, cancelable: true }),
    );
    expectEqual(afterDispose, true, 'Disposed renderer must stop handling contextmenu.');
    expectEqual(seen.length, 2, 'Disposed renderer must not emit additional context-menu inputs.');
  } finally {
    await renderer?.dispose();
    target.remove();
  }
}

async function pointerLeaveAndHoverClearing(): Promise<void> {
  const target = createPositionedSvg();
  const host = createPluginHost();
  const hoverNode = nodeId('hover-svg-node');
  let kernel!: KernelService;
  let rendererServiceRef!: RendererService;
  let hover!: InteractionHoverService;

  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(createSvgRenderer), { target }),
    host.install(interactionPlugin),
    host.install(
      definePlugin({
        requires: { kernel: kernelService, renderer: rendererService, hover: interactionHoverService },
        setup({ services }) {
          kernel = services.kernel;
          rendererServiceRef = services.renderer;
          hover = services.hover;
        },
      }),
    ),
  ];

  try {
    await Promise.all(installations.map((installation) => installation.whenActive()));
    kernel.transact((tx) => {
      tx.nodes.add({
        id: hoverNode,
        type: 'task',
        position: { x: 50, y: 50 },
        size: { width: 100, height: 60 },
        data: null,
      });
    });

    const leaves: RendererInput[] = [];
    const stop = rendererServiceRef.subscribeInput((input) => {
      if (input.type === 'pointer.leave') leaves.push(input);
    });

    target.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerId: 3,
        pointerType: 'mouse',
        clientX: 100,
        clientY: 80,
        bubbles: true,
      }),
    );
    const overNode = hover.getSnapshot();
    check(
      overNode.target?.type === 'node' &&
        overNode.target.nodeId === hoverNode &&
        overNode.screenPoint?.x === 100 &&
        overNode.screenPoint.y === 80,
      `Expected hover over node, received ${JSON.stringify(overNode)}`,
    );

    target.dispatchEvent(
      new PointerEvent('pointerleave', {
        pointerId: 3,
        pointerType: 'mouse',
        bubbles: false,
      }),
    );
    check(
      leaves.length === 1 &&
        leaves[0]?.type === 'pointer.leave' &&
        leaves[0].pointerId === 3 &&
        leaves[0].pointerType === 'mouse',
      `Expected normalized pointer.leave input, received ${JSON.stringify(leaves)}`,
    );
    const afterLeave = hover.getSnapshot();
    check(
      afterLeave.target === null && afterLeave.screenPoint === null,
      `Expected hover cleared on pointerleave, received ${JSON.stringify(afterLeave)}`,
    );

    stop();
  } finally {
    await host.dispose();
    target.remove();
  }
}

async function keyboardFocusGuardOrderAndIsComposing(): Promise<void> {
  const target = createPositionedSvg();
  const foreignObject = document.createElementNS(svgNamespace, 'foreignObject');
  foreignObject.setAttribute('x', '10');
  foreignObject.setAttribute('y', '10');
  foreignObject.setAttribute('width', '120');
  foreignObject.setAttribute('height', '40');
  const nestedInput = document.createElementNS(htmlNamespace, 'input') as HTMLInputElement;
  foreignObject.append(nestedInput);
  target.append(foreignObject);

  const host = createPluginHost();
  const targetNode = nodeId('ime-svg-node');
  let kernel!: KernelService;
  let session!: SessionService;
  let rendererServiceRef!: RendererService;

  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(createSvgRenderer), {
      target,
      input: { keyboard: { preventDefault: true, stopPropagation: true } },
    }),
    host.install(interactionPlugin),
    host.install(
      definePlugin({
        requires: { kernel: kernelService, session: sessionService, renderer: rendererService },
        setup({ services }) {
          kernel = services.kernel;
          session = services.session;
          rendererServiceRef = services.renderer;
        },
      }),
    ),
  ];

  let bubbledToBody = 0;
  const onBodyKeydown = (): void => {
    bubbledToBody += 1;
  };
  document.body.addEventListener('keydown', onBodyKeydown);

  try {
    await Promise.all(installations.map((installation) => installation.whenActive()));
    kernel.transact((tx) => {
      tx.nodes.add({
        id: targetNode,
        type: 'task',
        position: { x: 100, y: 100 },
        size: { width: 80, height: 40 },
        data: null,
      });
    });
    session.setSelection({ nodeIds: [targetNode], edgeIds: [] });

    const keyboardInputs: RendererInput[] = [];
    const stop = rendererServiceRef.subscribeInput((input) => {
      if (input.type === 'key.down' || input.type === 'key.up') keyboardInputs.push(input);
    });

    // Focus the nested <input> inside <svg>: keyboard policy must NOT intercept or stop bubbling.
    nestedInput.focus();
    check(document.activeElement === nestedInput, 'Nested input inside SVG must hold focus.');
    const nestedKeyEvent = new KeyboardEvent('keydown', {
      key: 'Delete',
      code: 'Delete',
      bubbles: true,
      cancelable: true,
    });
    const nestedResult = nestedInput.dispatchEvent(nestedKeyEvent);
    check(nestedResult === true && !nestedKeyEvent.defaultPrevented, 'Nested input keydown must not be prevented.');
    check(bubbledToBody === 1, 'Nested input keydown must not have stopPropagation applied by SVG policy.');
    expectEqual(keyboardInputs.length, 0, 'Nested input keydown must not emit semantic KeyboardInput.');
    check(kernel.read().query.getNode(targetNode) !== undefined, 'Nested input Delete must not delete Node.');

    // Focus the SVG target itself: composing Delete emits isComposing: true and does NOT delete the selected Node.
    rendererServiceRef.focus();
    check(document.activeElement === target, 'SVG target must hold focus.');
    const composingEvent = new KeyboardEvent('keydown', {
      key: 'Delete',
      code: 'Delete',
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    const composingResult = target.dispatchEvent(composingEvent);
    expectEqual(composingResult, false, 'Configured keyboard policy applies when SVG target holds focus.');
    expectEqual(bubbledToBody, 1, 'Configured stopPropagation applies when SVG target holds focus.');
    expectEqual(keyboardInputs.length, 1, 'Expected one composing key.down input.');
    const composingInput = keyboardInputs[0];
    check(
      composingInput?.type === 'key.down' && composingInput.isComposing === true,
      `Expected composing key.down input, received ${JSON.stringify(keyboardInputs)}`,
    );
    await Promise.resolve();
    check(kernel.read().query.getNode(targetNode) !== undefined, 'Composing Delete must not delete selected Node.');

    // Non-composing Delete emits isComposing: false and deletes the selected Node.
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Delete',
        code: 'Delete',
        isComposing: false,
        bubbles: true,
        cancelable: true,
      }),
    );
    expectEqual(keyboardInputs.length, 2, 'Expected second non-composing key.down input.');
    const deleteInput = keyboardInputs[1];
    check(
      deleteInput?.type === 'key.down' && deleteInput.isComposing === false,
      `Expected non-composing key.down input, received ${JSON.stringify(keyboardInputs)}`,
    );
    await Promise.resolve();
    check(kernel.read().query.getNode(targetNode) === undefined, 'Non-composing Delete must delete selected Node.');

    stop();
  } finally {
    document.body.removeEventListener('keydown', onBodyKeydown);
    await host.dispose();
    target.remove();
  }
}

async function cursorSetDedupValidationAndDisposeRestore(): Promise<void> {
  // Case A: target starts without any style attribute -> clean restore removes style attribute completely.
  const bareTarget = document.createElementNS(svgNamespace, 'svg');
  bareTarget.setAttribute('width', '400');
  bareTarget.setAttribute('height', '300');
  document.body.append(bareTarget);
  let bareRenderer: CanvasRenderer | undefined;
  const observer = new MutationObserver(() => {});
  try {
    check(!bareTarget.hasAttribute('style'), 'Bare SVG target should start without style attribute.');
    bareRenderer = createSvgRenderer({ target: bareTarget });
    const setCursor = bareRenderer.setCursor;
    check(typeof setCursor === 'function', 'SVG Renderer must implement setCursor.');

    observer.observe(bareTarget, { attributes: true, attributeFilter: ['style'] });
    setCursor('grab');
    expectEqual(bareTarget.style.cursor, 'grab', 'setCursor must update target inline cursor.');
    expectEqual(observer.takeRecords().length, 1, 'First setCursor must write style once.');

    // Calling with the same cursor again must not write target.style.
    setCursor('grab');
    expectEqual(observer.takeRecords().length, 0, 'Unchanged setCursor must not mutate DOM style.');

    setCursor('pointer');
    expectEqual(bareTarget.style.cursor, 'pointer', 'Changed setCursor must update target inline cursor.');
    expectEqual(observer.takeRecords().length, 1, 'Changed setCursor must write style once.');

    const invalidCursorError = thrownBy(() => setCursor('wait' as RendererCursor));
    check(
      invalidCursorError instanceof RendererError && invalidCursorError.code === 'INVALID_CURSOR',
      'Invalid cursor must throw RendererError(INVALID_CURSOR).',
    );
    expectEqual(bareTarget.style.cursor, 'pointer', 'Invalid cursor must leave current cursor unchanged.');

    observer.disconnect();
    await bareRenderer.dispose();
    expectEqual(bareTarget.style.cursor, '', 'Dispose must clear modified inline cursor.');
    expectEqual(
      bareTarget.hasAttribute('style'),
      false,
      'Dispose must remove style attribute when target originally had none.',
    );

    const disposedError = thrownBy(() => setCursor('default'));
    check(
      disposedError instanceof RendererError && disposedError.code === 'RENDERER_DISPOSED',
      'setCursor after dispose must throw RendererError(RENDERER_DISPOSED).',
    );
    bareRenderer = undefined;
  } finally {
    observer.disconnect();
    await bareRenderer?.dispose();
    bareTarget.remove();
  }

  // Case B: target starts with existing inline cursor + priority and sibling style -> exact restore on dispose.
  const styledTarget = document.createElementNS(svgNamespace, 'svg');
  styledTarget.setAttribute('width', '400');
  styledTarget.setAttribute('height', '300');
  styledTarget.style.setProperty('cursor', 'crosshair', 'important');
  styledTarget.style.opacity = '0.9';
  document.body.append(styledTarget);
  let styledRenderer: CanvasRenderer | undefined;
  try {
    styledRenderer = createSvgRenderer({ target: styledTarget });
    styledRenderer.setCursor?.('move');
    check(styledTarget.style.getPropertyValue('cursor') === 'move', 'setCursor must override initial inline cursor.');
    check(styledTarget.style.opacity === '0.9', 'setCursor must preserve sibling inline styles.');

    await styledRenderer.dispose();
    styledRenderer = undefined;
    check(
      styledTarget.style.getPropertyValue('cursor') === 'crosshair' &&
        styledTarget.style.getPropertyPriority('cursor') === 'important' &&
        styledTarget.style.opacity === '0.9',
      'Dispose must restore initial inline cursor value, priority, and sibling inline styles.',
    );
  } finally {
    await styledRenderer?.dispose();
    styledTarget.remove();
  }
}

export async function runSemanticInputCursorCases(): Promise<readonly string[]> {
  const passed: string[] = [];
  const cases: readonly [string, () => Promise<void>][] = [
    ['double-click-semantic-input', doubleClickSemanticInput],
    ['context-menu-semantic-input-and-disposition', contextMenuSemanticInputAndDisposition],
    ['pointer-leave-and-hover-clearing', pointerLeaveAndHoverClearing],
    ['keyboard-focus-guard-order-and-is-composing', keyboardFocusGuardOrderAndIsComposing],
    ['cursor-set-dedup-validation-and-dispose-restore', cursorSetDedupValidationAndDisposeRestore],
  ];
  for (const [name, run] of cases) {
    await run();
    passed.push(name);
  }
  return passed;
}
