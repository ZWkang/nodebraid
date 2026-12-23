import type { InteractionProjection, TransientPathOverlayProjection } from '@nodebraid/interaction-api';
import { createCanvasKernel, edgeId, nodeId, type CanvasKernel } from '@nodebraid/kernel';
import { RendererError, type CanvasRenderer } from '@nodebraid/renderer-api';

import { createSvgRenderer } from '../src';

const namespace = 'http://www.w3.org/2000/svg';
const nodeA = nodeId('overlay-node-a');
const nodeB = nodeId('overlay-node-b');
const edgeAB = edgeId('overlay-edge-ab');

interface Fixture {
  readonly target: SVGSVGElement;
  readonly kernel: CanvasKernel;
  readonly renderer: CanvasRenderer;
}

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

async function withFixture(run: (fixture: Fixture) => void): Promise<void> {
  const target = document.createElementNS(namespace, 'svg');
  target.setAttribute('width', '600');
  target.setAttribute('height', '400');
  document.body.append(target);
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({
      id: nodeA,
      type: 'task',
      position: { x: 40, y: 50 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.nodes.add({
      id: nodeB,
      type: 'task',
      position: { x: 260, y: 50 },
      size: { width: 100, height: 60 },
      data: null,
    });
    tx.edges.add({
      id: edgeAB,
      type: 'flow',
      source: { nodeId: nodeA },
      target: { nodeId: nodeB },
      data: null,
    });
  });
  let renderer: CanvasRenderer | undefined;
  try {
    renderer = createSvgRenderer({ target });
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    run({ target, kernel, renderer });
  } finally {
    await renderer?.dispose();
    target.remove();
  }
}

async function renderUpdateAndClear(): Promise<void> {
  await withFixture(({ target, kernel, renderer }) => {
    const baselineDom = target.innerHTML;
    const nodeElement = target.querySelector('[data-nodebraid-node-id="overlay-node-a"]');
    const interactionLayer = target.querySelector('.nodebraid-renderer-svg__interaction');
    check(interactionLayer, 'Expected interactionLayer in SVG projection.');

    const initial: TransientPathOverlayProjection = {
      type: 'transient-overlay',
      paths: [
        {
          kind: 'lasso',
          closed: true,
          points: [
            { x: 10, y: 20 },
            { x: 180, y: 20 },
            { x: 180, y: 150 },
            { x: 10, y: 150 },
          ],
        },
        {
          kind: 'guide',
          points: [
            { x: 5, y: 5 },
            { x: 50, y: 75 },
          ],
        },
      ],
    };
    renderer.updateInteraction(initial);

    const container = interactionLayer.querySelector('[data-nodebraid-transient-overlay]');
    check(
      container && container.localName === 'g',
      'Transient overlay container must be rendered in interactionLayer.',
    );
    check(container.getAttribute('pointer-events') === 'none', 'Transient overlay must disable pointer events.');
    check(
      interactionLayer.lastElementChild === container,
      'Transient overlay must render on top of connection anchors in interactionLayer.',
    );

    const renderedPaths = Array.from(container.querySelectorAll('[data-nodebraid-transient-overlay-path]'));
    check(renderedPaths.length === 2, 'Expected two transient overlay path elements.');
    check(
      renderedPaths[0]?.getAttribute('data-nodebraid-transient-overlay-kind') === 'lasso' &&
        renderedPaths[0]?.getAttribute('data-nodebraid-transient-overlay-closed') === 'true' &&
        renderedPaths[0]?.getAttribute('d') === 'M 10 20 L 180 20 L 180 150 L 10 150 Z',
      'First closed lasso path attributes must match semantic overlay.',
    );
    check(
      renderedPaths[1]?.getAttribute('data-nodebraid-transient-overlay-kind') === 'guide' &&
        renderedPaths[1]?.getAttribute('data-nodebraid-transient-overlay-closed') === 'false' &&
        renderedPaths[1]?.getAttribute('d') === 'M 5 5 L 50 75',
      'Second open guide path attributes must match semantic overlay.',
    );

    // Updating the overlay reuses container and replaces child paths cleanly.
    renderer.updateInteraction({
      type: 'transient-overlay',
      paths: [
        {
          kind: 'lasso',
          closed: true,
          points: [
            { x: 20, y: 30 },
            { x: 90, y: 30 },
            { x: 90, y: 90 },
          ],
        },
      ],
    });
    check(
      interactionLayer.querySelector('[data-nodebraid-transient-overlay]') === container,
      'Updating transient overlay should reuse its semantic container.',
    );
    const updatedPaths = Array.from(container.querySelectorAll('[data-nodebraid-transient-overlay-path]'));
    check(
      updatedPaths.length === 1 && updatedPaths[0]?.getAttribute('d') === 'M 20 30 L 90 30 L 90 90 Z',
      'Updated transient overlay must replace previous paths.',
    );

    // Document commit keeps the overlay ordered after refreshed anchors.
    const commit = kernel.transact((tx) => {
      tx.nodes.add({
        id: nodeId('overlay-node-c'),
        type: 'task',
        position: { x: 420, y: 50 },
        size: { width: 80, height: 50 },
        data: null,
      });
    });
    check(commit, 'Expected commit adding node C.');
    renderer.updateDocument({ type: 'commit', commit });
    check(
      interactionLayer.lastElementChild === container,
      'Transient overlay must stay on top of connection anchors after commit.',
    );

    // Clearing via null removes the overlay completely without disturbing entity identity.
    renderer.updateInteraction(null);
    check(
      interactionLayer.querySelector('[data-nodebraid-transient-overlay]') === null,
      'Clearing transient overlay via null must remove the overlay container.',
    );
    check(
      target.querySelector('[data-nodebraid-node-id="overlay-node-a"]') === nodeElement,
      'Node DOM identity must survive transient overlay lifecycle.',
    );

    // Document reset clears an active transient overlay completely.
    renderer.updateInteraction(initial);
    check(
      interactionLayer.querySelector('[data-nodebraid-transient-overlay]') !== null,
      'Re-applied transient overlay must appear before reset.',
    );
    const resetView = kernel.read();
    renderer.updateDocument({ type: 'reset', view: resetView });
    check(
      interactionLayer.querySelector('[data-nodebraid-transient-overlay]') === null,
      'Document reset must clear transient overlay.',
    );

    // Switching from transient-overlay to box-selection and back to null leaves exact baseline DOM.
    const cleanDom = target.innerHTML;
    renderer.updateInteraction(initial);
    renderer.updateInteraction({ type: 'box-selection', rect: { x: 0, y: 0, width: 50, height: 50 } });
    check(
      interactionLayer.querySelector('[data-nodebraid-transient-overlay]') === null &&
        interactionLayer.querySelector('[data-nodebraid-box-selection]') !== null,
      'Switching to box-selection must clear transient-overlay.',
    );
    renderer.updateInteraction(null);
    check(target.innerHTML === cleanDom, 'Clearing after switch must restore clean DOM.');
    check(baselineDom.length > 0, 'Baseline DOM must be non-empty.');
  });
}

async function nonHittableOverlay(): Promise<void> {
  await withFixture(({ target, renderer }) => {
    renderer.updateSession({
      selection: { nodeIds: [], edgeIds: [edgeAB] },
      viewport: { x: 0, y: 0, zoom: 1 },
    });
    check(
      target.querySelectorAll('[data-nodebraid-edge-endpoint-edge-id]').length === 2,
      'Selected edge endpoints should render before transient overlay.',
    );

    // Draw a large closed polygon covering nodeA, edgeAB, anchors, and empty canvas.
    renderer.updateInteraction({
      type: 'transient-overlay',
      paths: [
        {
          kind: 'lasso',
          closed: true,
          points: [
            { x: 0, y: 0 },
            { x: 500, y: 0 },
            { x: 500, y: 300 },
            { x: 0, y: 300 },
          ],
        },
      ],
    });
    check(
      target.querySelectorAll('[data-nodebraid-edge-endpoint-edge-id]').length === 0,
      'Edge endpoint handles must hide while transient-overlay is active.',
    );

    const nodeHit = renderer.hitTest({ x: 90, y: 80 });
    check(nodeHit?.type === 'node' && nodeHit.nodeId === nodeA, 'Overlay must not intercept node hitTest.');

    const anchorHit = renderer.hitTest({ x: 140, y: 80 });
    check(
      anchorHit?.type === 'connection-anchor' && anchorHit.nodeId === nodeA && anchorHit.role === 'source',
      'Overlay must not intercept connection-anchor hitTest.',
    );

    const edgeHit = renderer.hitTest({ x: 200, y: 80 });
    check(edgeHit?.type === 'edge' && edgeHit.edgeId === edgeAB, 'Overlay must not intercept edge hitTest.');

    const canvasHit = renderer.hitTest({ x: 20, y: 250 });
    check(canvasHit?.type === 'canvas', 'Overlay must not intercept canvas hitTest.');

    renderer.updateInteraction(null);
    check(
      target.querySelectorAll('[data-nodebraid-edge-endpoint-edge-id]').length === 2,
      'Selected edge endpoints must reappear once transient-overlay is cleared.',
    );
  });
}

async function validationImmutabilityAndRollback(): Promise<void> {
  await withFixture(({ target, renderer }) => {
    const validOverlay: TransientPathOverlayProjection = {
      type: 'transient-overlay',
      paths: [
        {
          kind: 'lasso',
          closed: true,
          points: [
            { x: 10, y: 10 },
            { x: 110, y: 10 },
            { x: 110, y: 110 },
          ],
        },
      ],
    };
    const mutablePoints = [
      { x: 10, y: 10 },
      { x: 110, y: 10 },
      { x: 110, y: 110 },
    ];
    const mutableOverlay = {
      type: 'transient-overlay' as const,
      paths: [{ kind: 'lasso', closed: true, points: mutablePoints }],
    };
    renderer.updateInteraction(mutableOverlay);
    const acceptedDom = target.innerHTML;

    // Mutating caller input after acceptance cannot affect rendered DOM.
    mutablePoints[0]!.x = 9999;
    mutablePoints.push({ x: 500, y: 500 });
    mutableOverlay.paths.length = 0;
    check(target.innerHTML === acceptedDom, 'Post-acceptance mutation of caller paths must not alter SVG DOM.');

    // Invalid transient-overlay payloads throw INVALID_INTERACTION_PROJECTION without altering accepted DOM.
    const invalidPayloads: unknown[] = [
      { type: 'transient-overlay', paths: 'bad' },
      { type: 'transient-overlay', paths: [null] },
      { type: 'transient-overlay', paths: [{ kind: '', points: [] }] },
      { type: 'transient-overlay', paths: [{ kind: 123, points: [] }] },
      { type: 'transient-overlay', paths: [{ kind: 'lasso', closed: 'yes', points: [] }] },
      { type: 'transient-overlay', paths: [{ kind: 'lasso', points: 'not-array' }] },
      { type: 'transient-overlay', paths: [{ kind: 'lasso', points: [null] }] },
      { type: 'transient-overlay', paths: [{ kind: 'lasso', points: [{ x: Number.NaN, y: 10 }] }] },
      { type: 'transient-overlay', paths: [{ kind: 'lasso', points: [{ x: 10, y: Number.POSITIVE_INFINITY }] }] },
    ];
    for (const payload of invalidPayloads) {
      const error = thrownBy(() => renderer.updateInteraction(payload as InteractionProjection));
      check(
        error instanceof RendererError && error.code === 'INVALID_INTERACTION_PROJECTION',
        'Invalid transient-overlay must reject with INVALID_INTERACTION_PROJECTION.',
      );
      check(target.innerHTML === acceptedDom, 'Rejected transient-overlay must preserve accepted DOM.');
    }

    // Injected DOM mutation failure during overlay update rolls back cleanly to previous accepted DOM.
    const container = target.querySelector<SVGGElement>('[data-nodebraid-transient-overlay]');
    check(container, 'Expected active transient-overlay container for rollback check.');
    const domFailure = new Error('injected overlay replaceChildren failure');
    const originalReplaceChildren = container.replaceChildren.bind(container);
    let failOnce = true;
    container.replaceChildren = (...nodes: (Node | string)[]) => {
      if (failOnce) {
        failOnce = false;
        throw domFailure;
      }
      originalReplaceChildren(...nodes);
    };
    const caught = thrownBy(() =>
      renderer.updateInteraction({
        type: 'transient-overlay',
        paths: [{ kind: 'updated', points: [{ x: 1, y: 2 }] }],
      }),
    );
    check(caught === domFailure, 'DOM failure must surface original error identity.');
    check(target.innerHTML === acceptedDom, 'Failed transient-overlay update must roll back DOM to previous state.');

    // Subsequent valid update succeeds after clean rollback.
    renderer.updateInteraction(validOverlay);
    check(
      target.querySelector('[data-nodebraid-transient-overlay-path]')?.getAttribute('d') ===
        'M 10 10 L 110 10 L 110 110 Z',
      'Renderer must remain operational after rolled-back transient-overlay failure.',
    );

    // Single-read capture: each caller property on transient-overlay is read at most once.
    const counts = new Map<string, number>();
    const track = <T extends object>(obj: T, prefix: string): T =>
      new Proxy(obj, {
        get(targetObj, prop, receiver) {
          if (typeof prop === 'string' && Object.hasOwn(targetObj, prop)) {
            const key = `${prefix}.${prop}`;
            counts.set(key, (counts.get(key) ?? 0) + 1);
          }
          return Reflect.get(targetObj, prop, receiver);
        },
      });
    const trackedPoint = track({ x: 15, y: 25 }, 'point');
    const trackedPoints = track([trackedPoint], 'points');
    const trackedPath = track({ kind: 'lasso', closed: true, points: trackedPoints }, 'path');
    const trackedPaths = track([trackedPath], 'paths');
    const trackedProjection = track({ type: 'transient-overlay' as const, paths: trackedPaths }, 'projection');
    renderer.updateInteraction(trackedProjection);
    const repeated = Array.from(counts.entries()).filter(([, count]) => count > 1);
    check(
      repeated.length === 0,
      'Transient overlay must read each caller property at most once: ' + JSON.stringify(repeated),
    );
  });
}

async function disposalCleanup(): Promise<void> {
  const target = document.createElementNS(namespace, 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const kernel = createCanvasKernel();
  const renderer = createSvgRenderer({ target });
  try {
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    renderer.updateInteraction({
      type: 'transient-overlay',
      paths: [
        {
          kind: 'lasso',
          closed: true,
          points: [
            { x: 0, y: 0 },
            { x: 40, y: 40 },
          ],
        },
      ],
    });
    check(
      target.querySelector('[data-nodebraid-transient-overlay]') !== null,
      'Overlay must exist prior to renderer disposal.',
    );
    await renderer.dispose();
    check(
      target.childElementCount === 0 && !target.hasAttribute('tabindex'),
      'Disposing renderer must remove owned transient-overlay subtree completely.',
    );
  } finally {
    target.remove();
  }
}

async function alignmentGuidesLifecycle(): Promise<void> {
  await withFixture(({ target, kernel, renderer }) => {
    const interactionLayer = target.querySelector('.nodebraid-renderer-svg__interaction');
    check(interactionLayer, 'Expected interactionLayer in SVG projection.');

    // Render vertical and horizontal alignment guides during node-drag.
    renderer.updateInteraction({
      type: 'node-drag',
      nodes: [{ nodeId: nodeA, basePosition: { x: 40, y: 50 }, position: { x: 260, y: 50 } }],
      guides: [
        { orientation: 'vertical', position: 260, start: 50, end: 110 },
        { orientation: 'horizontal', position: 80, start: 40, end: 360 },
      ],
    });

    const container = interactionLayer.querySelector('[data-nodebraid-alignment-guides]');
    check(container && container.localName === 'g', 'Alignment guides container must be rendered in interactionLayer.');
    check(container.getAttribute('pointer-events') === 'none', 'Alignment guides must disable pointer events.');
    const lines = Array.from(interactionLayer.querySelectorAll('[data-nodebraid-alignment-guide]'));
    check(lines.length === 2, 'Expected two alignment guide lines.');
    check(
      lines[0]?.getAttribute('data-nodebraid-alignment-guide-orientation') === 'vertical' &&
        lines[0]?.getAttribute('x1') === '260' &&
        lines[0]?.getAttribute('x2') === '260' &&
        lines[0]?.getAttribute('y1') === '50' &&
        lines[0]?.getAttribute('y2') === '110',
      'Vertical alignment guide attributes must match world coordinates.',
    );
    check(
      lines[1]?.getAttribute('data-nodebraid-alignment-guide-orientation') === 'horizontal' &&
        lines[1]?.getAttribute('x1') === '40' &&
        lines[1]?.getAttribute('x2') === '360' &&
        lines[1]?.getAttribute('y1') === '80' &&
        lines[1]?.getAttribute('y2') === '80',
      'Horizontal alignment guide attributes must match world coordinates.',
    );

    // Alignment guides never participate in hitTest (hitting on guide line outside node reports canvas).
    const hitOnGuide = renderer.hitTest({ x: 150, y: 80 });
    check(hitOnGuide?.type === 'canvas', 'Alignment guide must not intercept hitTest.');

    // Invalid guides projection throws RendererError and rolls back cleanly without corrupting active guides.
    const invalidError = thrownBy(() =>
      renderer.updateInteraction({
        type: 'node-drag',
        nodes: [{ nodeId: nodeA, basePosition: { x: 40, y: 50 }, position: { x: 260, y: 50 } }],
        guides: [{ orientation: 'vertical', position: 260, start: 200, end: 100 }],
      } as unknown as InteractionProjection),
    );
    check(
      invalidError instanceof RendererError && invalidError.code === 'INVALID_INTERACTION_PROJECTION',
      'Reversed alignment guide span must reject with INVALID_INTERACTION_PROJECTION.',
    );
    check(
      interactionLayer.querySelectorAll('[data-nodebraid-alignment-guide]').length === 2,
      'Failed alignment guide update must preserve previous guides via rollback.',
    );

    // Clearing interaction removes guides completely.
    renderer.updateInteraction(null);
    check(
      interactionLayer.querySelector('[data-nodebraid-alignment-guide]') === null &&
        interactionLayer.querySelector('[data-nodebraid-alignment-guides]') === null,
      'Clearing node-drag must remove alignment guides.',
    );

    // Stale document commit while dragging clears guides completely.
    renderer.updateInteraction({
      type: 'node-drag',
      nodes: [{ nodeId: nodeA, basePosition: { x: 40, y: 50 }, position: { x: 260, y: 50 } }],
      guides: [{ orientation: 'vertical', position: 260, start: 50, end: 110 }],
    });
    check(interactionLayer.querySelectorAll('[data-nodebraid-alignment-guide]').length === 1, 'Expected 1 guide.');
    const staleCommit = kernel.transact((tx) => {
      const a = tx.query.getNode(nodeA)!;
      tx.nodes.replace(nodeA, { ...a, position: { x: 75, y: 50 } });
    })!;
    renderer.updateDocument({ type: 'commit', commit: staleCommit });
    check(
      interactionLayer.querySelector('[data-nodebraid-alignment-guide]') === null,
      'Stale commit must clear alignment guides.',
    );

    // Reset clears guides completely.
    renderer.updateInteraction({
      type: 'node-drag',
      nodes: [{ nodeId: nodeA, basePosition: { x: 75, y: 50 }, position: { x: 260, y: 50 } }],
      guides: [{ orientation: 'vertical', position: 260, start: 50, end: 110 }],
    });
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    check(
      interactionLayer.querySelector('[data-nodebraid-alignment-guide]') === null,
      'Document reset must clear alignment guides.',
    );
  });
}

export async function runTransientOverlayCases(): Promise<readonly string[]> {
  const passed: string[] = [];
  await renderUpdateAndClear();
  passed.push('render-update-and-clear');
  await nonHittableOverlay();
  passed.push('non-hittable');
  await validationImmutabilityAndRollback();
  passed.push('validation-immutability-and-rollback');
  await disposalCleanup();
  passed.push('disposal-cleanup');
  await alignmentGuidesLifecycle();
  passed.push('alignment-guides-lifecycle');
  return passed;
}
