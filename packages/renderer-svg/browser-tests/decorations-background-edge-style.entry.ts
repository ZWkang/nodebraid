import { createCanvasKernel, edgeId, nodeId, type CanvasEdge } from '@nodebraid/kernel';
import { commandPlugin } from '@nodebraid/plugin-command';
import { historyPlugin, historyService, type HistoryService } from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin, rendererService, type RendererService } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createSvgRenderer, SvgRendererError, type SvgEdgePresentation, type SvgRendererConfig } from '../src';

const SVG_NS = 'http://www.w3.org/2000/svg';

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

function createTarget(width = 600, height = 400): SVGSVGElement {
  const target = document.createElementNS(SVG_NS, 'svg');
  target.setAttribute('width', String(width));
  target.setAttribute('height', String(height));
  document.body.append(target);
  return target;
}

function thrownBy(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('Expected operation to throw.');
}

function serializeSemanticDom(node: Node): unknown {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const el = node as Element;
  const attrs = Array.from(el.attributes)
    .map((attr) => [attr.name, attr.value] as const)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return {
    tag: el.localName,
    attrs,
    children: Array.from(el.childNodes).map(serializeSemanticDom),
  };
}

async function caseHighFrequencyDecorationsZeroRebuildZeroHistory(): Promise<void> {
  const target = createTarget();
  const n1 = nodeId('n1');
  const n2 = nodeId('n2');
  const e1 = edgeId('e1');
  let createNodeContentCalls = 0;

  let kernel!: KernelService;
  let session!: SessionService;
  let history!: HistoryService;
  let renderer!: RendererService;

  const consumer = definePlugin({
    requires: {
      kernel: kernelService,
      session: sessionService,
      history: historyService,
      renderer: rendererService,
    },
    setup(context) {
      kernel = context.services.kernel;
      session = context.services.session;
      history = context.services.history;
      renderer = context.services.renderer;
    },
  });

  const host = createPluginHost();
  try {
    const installations = [
      host.install(kernelPlugin),
      host.install(portPlugin),
      host.install(sessionPlugin),
      host.install(commandPlugin),
      host.install(historyPlugin),
      host.install(createRendererPlugin(createSvgRenderer), {
        target,
        createNodeContent: ({ nodeId: id, size, document: doc }) => {
          createNodeContentCalls += 1;
          const rect = doc.createElementNS(SVG_NS, 'rect');
          rect.setAttribute('data-custom-body', id);
          rect.setAttribute('width', String(size.width));
          rect.setAttribute('height', String(size.height));
          return rect;
        },
        edges: {
          previewPath: 'bezier',
          resolve: () => ({ path: 'bezier', label: 'Flow' }),
        },
      }),
      host.install(consumer),
    ];
    await Promise.all(installations.map((item) => item.whenActive()));

    kernel.transact((tx) => {
      tx.nodes.add({
        id: n1,
        type: 'trigger',
        position: { x: 40, y: 60 },
        size: { width: 100, height: 60 },
        data: null,
      });
      tx.nodes.add({ id: n2, type: 'llm', position: { x: 260, y: 120 }, size: { width: 120, height: 60 }, data: null });
      tx.edges.add({ id: e1, type: 'data-flow', source: { nodeId: n1 }, target: { nodeId: n2 }, data: null });
    });

    const node1El = target.querySelector<SVGElement>('[data-nodebraid-node-id="n1"]');
    const node1Child = node1El?.querySelector('[data-custom-body="n1"]');
    const edge1El = target.querySelector<SVGElement>('[data-nodebraid-edge-id="e1"]');
    check(node1El && node1Child && edge1El, 'Expected initial node, custom child, and edge elements.');
    check(node1El.getAttribute('data-nodebraid-node-type') === 'trigger', 'Expected data-nodebraid-node-type on node.');
    check(
      edge1El.getAttribute('data-nodebraid-edge-type') === 'data-flow',
      'Expected data-nodebraid-edge-type on edge.',
    );
    check(createNodeContentCalls === 2, `Expected 2 initial createNodeContent calls, got ${createNodeContentCalls}.`);

    const revisionBefore = kernel.read().snapshot.revision;
    const historyBefore = history.getSnapshot();
    const sessionBefore = session.getSnapshot();

    const execLayer = renderer.registerDecorationLayer('execution');
    for (let step = 0; step < 60; step += 1) {
      const running = step % 2 === 0;
      execLayer.update({
        nodes: [
          {
            nodeId: n1,
            status: running ? 'running' : 'succeeded',
            className: running ? 'exec-running' : 'exec-done',
            highlightColor: running ? '#3b82f6' : '#22c55e',
            badge: `s${step}`,
          },
        ],
        edges: [
          {
            edgeId: e1,
            status: running ? 'streaming' : 'idle',
            className: running ? 'edge-streaming' : 'edge-idle',
            highlightColor: running ? '#3b82f6' : '#22c55e',
            animated: running,
          },
        ],
      });
    }

    check(kernel.read().snapshot.revision === revisionBefore, 'Decoration updates must not change Document.revision.');
    check(
      history.getSnapshot().undoCount === historyBefore.undoCount &&
        history.getSnapshot().redoCount === historyBefore.redoCount &&
        history.getSnapshot().canUndo === historyBefore.canUndo &&
        history.getSnapshot().isDirty === historyBefore.isDirty,
      'Decoration updates must not mutate HistorySnapshot.',
    );
    check(session.getSnapshot() === sessionBefore, 'Decoration updates must not mutate SessionSnapshot.');
    check(createNodeContentCalls === 2, `Expected zero createNodeContent rebuilds, got ${createNodeContentCalls}.`);
    check(
      target.querySelector('[data-nodebraid-node-id="n1"]') === node1El &&
        node1El.querySelector('[data-custom-body="n1"]') === node1Child &&
        target.querySelector('[data-nodebraid-edge-id="e1"]') === edge1El,
      'Node, custom child subtree, and Edge DOM identity must stay unchanged across decoration updates.',
    );
    check(node1El.getAttribute('data-nodebraid-decoration-status') === 'succeeded', 'Expected latest node status.');
    check(node1El.getAttribute('data-nodebraid-decoration-badge') === 's59', 'Expected latest node badge attribute.');
    check(
      node1El.getAttribute('class') === 'nodebraid-renderer-svg__node exec-done',
      `Expected clean managed node classes, got "${node1El.getAttribute('class')}".`,
    );
    check(
      node1El.style.getPropertyValue('--nodebraid-decoration-highlight-color') === '#22c55e',
      'Expected node CSS highlight variable.',
    );
    check(edge1El.getAttribute('data-nodebraid-decoration-status') === 'idle', 'Expected latest edge status.');
    check(
      edge1El.getAttribute('data-nodebraid-decoration-animated') === null,
      'Expected animated attribute removed when false.',
    );
    check(
      edge1El.getAttribute('class') === 'nodebraid-renderer-svg__edge edge-idle',
      `Expected clean managed edge classes, got "${edge1El.getAttribute('class')}".`,
    );

    const badgeText = target.querySelector(
      '.nodebraid-renderer-svg__decorations [data-nodebraid-decoration-badge-text]',
    );
    check(badgeText?.textContent === 's59', 'Expected latest node badge rendered in decorations layer.');

    // Clearing the layer restores pristine classes, removes attributes/style, and unmounts decorations layer.
    execLayer.update(null);
    check(node1El.getAttribute('class') === 'nodebraid-renderer-svg__node', 'Expected base node class restored.');
    check(node1El.getAttribute('data-nodebraid-decoration-status') === null, 'Expected node status removed.');
    check(node1El.getAttribute('style') === null, 'Expected empty inline style attribute removed from node.');
    check(edge1El.getAttribute('class') === 'nodebraid-renderer-svg__edge', 'Expected base edge class restored.');
    check(edge1El.getAttribute('style') === null, 'Expected empty inline style attribute removed from edge.');
    check(
      target.querySelector('.nodebraid-renderer-svg__decorations') === null,
      'Expected decorations layer unmounted when empty.',
    );
    execLayer.dispose();
  } finally {
    await host.dispose();
    target.remove();
  }
}

async function caseMultiContributorCoexistenceHitTestAndCleanup(): Promise<void> {
  const target = createTarget();
  const n1 = nodeId('n1');
  const e1 = edgeId('e1');
  const n2 = nodeId('n2');

  let kernel!: KernelService;
  let renderer!: RendererService;
  const consumer = definePlugin({
    requires: { kernel: kernelService, renderer: rendererService },
    setup(context) {
      kernel = context.services.kernel;
      renderer = context.services.renderer;
    },
  });

  const host = createPluginHost();
  try {
    await Promise.all([
      host.install(kernelPlugin).whenActive(),
      host.install(portPlugin).whenActive(),
      host.install(sessionPlugin).whenActive(),
      host.install(createRendererPlugin(createSvgRenderer), { target }).whenActive(),
      host.install(consumer).whenActive(),
    ]);

    kernel.transact((tx) => {
      tx.nodes.add({ id: n1, type: 'step', position: { x: 40, y: 40 }, size: { width: 100, height: 60 }, data: null });
      tx.nodes.add({ id: n2, type: 'step', position: { x: 260, y: 40 }, size: { width: 100, height: 60 }, data: null });
      tx.edges.add({ id: e1, type: 'flow', source: { nodeId: n1 }, target: { nodeId: n2 }, data: null });
    });

    const validationLayer = renderer.registerDecorationLayer('validation');
    const executionLayer = renderer.registerDecorationLayer('execution');

    validationLayer.update({
      nodes: [{ nodeId: n1, status: 'error', className: 'val-err', highlightColor: '#ef4444', badge: '2!' }],
      edges: [{ edgeId: e1, status: 'warning', className: 'edge-warn', animated: true }],
      world: [{ id: 'warn-pin', position: { x: 200, y: 200 }, kind: 'badge', label: 'Check', color: '#f59e0b' }],
    });
    executionLayer.update({
      nodes: [{ nodeId: n1, status: 'running', className: 'exec-run', highlightColor: '#22c55e', badge: 'Run' }],
      world: [{ id: 'alice', position: { x: 80, y: 70 }, kind: 'cursor', label: 'Alice', color: '#3b82f6' }],
    });

    const node1El = target.querySelector<SVGElement>('[data-nodebraid-node-id="n1"]')!;
    const edge1El = target.querySelector<SVGElement>('[data-nodebraid-edge-id="e1"]')!;
    const decorationsLayer = target.querySelector<SVGGElement>('.nodebraid-renderer-svg__decorations');
    check(decorationsLayer !== null, 'Expected decorations layer mounted.');
    check(
      decorationsLayer.getAttribute('pointer-events') === 'none',
      'Decorations layer must set pointer-events="none".',
    );
    check(
      node1El.getAttribute('class') === 'nodebraid-renderer-svg__node val-err exec-run',
      `Expected coexisting classes, got "${node1El.getAttribute('class')}".`,
    );
    check(node1El.getAttribute('data-nodebraid-decoration-status') === 'running', 'Later layer wins scalar status.');
    check(edge1El.getAttribute('data-nodebraid-decoration-animated') === 'true', 'Edge animated attr must be set.');

    const nodeBadges = decorationsLayer.querySelectorAll('[data-nodebraid-decoration-node-badge]');
    const worldItems = decorationsLayer.querySelectorAll('[data-nodebraid-decoration-world-id]');
    check(nodeBadges.length === 2, `Expected 2 coexisting node badges, got ${nodeBadges.length}.`);
    check(worldItems.length === 2, `Expected 2 coexisting world items, got ${worldItems.length}.`);

    // Hit testing at world cursor placed right over node n1 (80, 70) must still hit node n1!
    const hitUnderCursor = renderer.hitTest({ x: 80, y: 70 });
    check(
      hitUnderCursor?.type === 'node' && hitUnderCursor.nodeId === n1,
      `Expected hitTest under remote cursor to hit node n1, got ${JSON.stringify(hitUnderCursor)}.`,
    );
    // Hit testing at world badge (200, 200) must hit canvas, NOT decoration!
    const hitUnderWorldBadge = renderer.hitTest({ x: 200, y: 200 });
    check(
      hitUnderWorldBadge?.type === 'canvas',
      `Expected hitTest under world badge to hit canvas, got ${JSON.stringify(hitUnderWorldBadge)}.`,
    );

    // InteractionProjection (node-drag) works seamlessly alongside active decorations and moves node badges in lockstep.
    const interaction = renderer.bindInteractionProjection();
    interaction.update({
      type: 'node-drag',
      nodes: [{ nodeId: n1, basePosition: { x: 40, y: 40 }, position: { x: 90, y: 80 } }],
    });
    const draggedBadge = target.querySelector<SVGGElement>(
      '[data-nodebraid-decoration-node-badge][data-nodebraid-decoration-layer-id="validation"]',
    );
    check(
      draggedBadge?.getAttribute('transform') === 'translate(190 80)',
      `Expected badge to track dragged node at (190, 80), got ${draggedBadge?.getAttribute('transform')}.`,
    );
    interaction.update(null);
    // Dragging an unbadged node must NOT rebuild `.nodebraid-renderer-svg__decorations` overlay elements.
    const cursorElBeforeUnbadgedDrag = target.querySelector('[data-nodebraid-decoration-world-id="alice"]');
    const badgeElBeforeUnbadgedDrag = target.querySelector(
      '[data-nodebraid-decoration-node-badge][data-nodebraid-decoration-layer-id="validation"]',
    );
    interaction.update({
      type: 'node-drag',
      nodes: [{ nodeId: n2, basePosition: { x: 260, y: 40 }, position: { x: 300, y: 70 } }],
    });
    check(
      target.querySelector('[data-nodebraid-decoration-world-id="alice"]') === cursorElBeforeUnbadgedDrag &&
        target.querySelector(
          '[data-nodebraid-decoration-node-badge][data-nodebraid-decoration-layer-id="validation"]',
        ) === badgeElBeforeUnbadgedDrag,
      'Dragging an unbadged node must preserve overlay decoration DOM identity without rebuilding.',
    );
    interaction.update(null);
    interaction.dispose();

    // Disposing execution layer leaves validation layer intact.
    executionLayer.dispose();
    check(
      node1El.getAttribute('class') === 'nodebraid-renderer-svg__node val-err',
      `Expected only validation class remaining, got "${node1El.getAttribute('class')}".`,
    );
    check(node1El.getAttribute('data-nodebraid-decoration-status') === 'error', 'Expected validation status restored.');
    check(
      node1El.style.getPropertyValue('--nodebraid-decoration-highlight-color') === '#ef4444',
      'Expected validation highlight color restored.',
    );
    check(
      target.querySelectorAll('[data-nodebraid-decoration-node-badge]').length === 1,
      'Expected only validation badge remaining.',
    );
  } finally {
    await host.dispose();
  }
  // Host/Activation disposal removes the entire projection including decorations layer cleanly.
  check(
    target.querySelector('.nodebraid-renderer-svg__decorations') === null,
    'Expected decorations cleaned on dispose.',
  );
  target.remove();
}

async function caseDecorationsCullingNestedResetAndRollback(): Promise<void> {
  const target = createTarget(400, 300);
  const groupId = nodeId('group-a');
  const childId = nodeId('child-a');
  const farId = nodeId('far-node');
  const edge1Id = edgeId('edge-1');

  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({
      id: groupId,
      type: 'container',
      position: { x: 20, y: 20 },
      size: { width: 200, height: 140 },
      data: null,
    });
    tx.nodes.add({
      id: childId,
      type: 'task',
      parentId: groupId,
      position: { x: 50, y: 60 },
      size: { width: 80, height: 50 },
      data: null,
    });
    tx.nodes.add({
      id: farId,
      type: 'task',
      position: { x: 1200, y: 800 },
      size: { width: 80, height: 50 },
      data: null,
    });
    tx.edges.add({ id: edge1Id, type: 'dep', source: { nodeId: childId }, target: { nodeId: farId }, data: null });
  });

  const renderer = createSvgRenderer({
    target,
    viewportCulling: { enabled: true, overscan: 20 },
  });
  try {
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateDecorations?.({
      revision: 1,
      layers: [
        {
          layerId: 'status',
          nodes: [
            { nodeId: groupId, status: 'active', className: 'grp-active', badge: 'G' },
            { nodeId: childId, status: 'ok', highlightColor: '#10b981', badge: 'C' },
            { nodeId: farId, status: 'queued', className: 'far-cls', badge: 'F' },
          ],
          edges: [{ edgeId: edge1Id, animated: true }],
          world: [
            { id: 'near-cursor', position: { x: 100, y: 100 }, kind: 'cursor', label: 'Near' },
            { id: 'far-cursor', position: { x: 1250, y: 820 }, kind: 'cursor', label: 'Far' },
          ],
        },
      ],
    });
    // Before first session under viewportCulling, nothing is mounted yet.
    check(
      target.querySelector('.nodebraid-renderer-svg__decorations') === null,
      'Culled decorations wait for session.',
    );

    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    const root = target.querySelector<SVGGElement>('[data-nodebraid-renderer-svg-root]')!;
    const layerClasses = Array.from(root.children).map((el) => el.getAttribute('class'));
    check(
      JSON.stringify(layerClasses) ===
        JSON.stringify([
          'nodebraid-renderer-svg__containers',
          'nodebraid-renderer-svg__edges',
          'nodebraid-renderer-svg__nodes',
          'nodebraid-renderer-svg__decorations',
          'nodebraid-renderer-svg__interaction',
        ]),
      `Unexpected nested+decorations layer order: ${JSON.stringify(layerClasses)}.`,
    );
    check(
      target.querySelector('[data-nodebraid-node-id="group-a"]')?.getAttribute('data-nodebraid-decoration-status') ===
        'active',
      'Container node must receive decorations.',
    );
    check(
      target.querySelector('[data-nodebraid-node-id="far-node"]') === null &&
        target.querySelector('[data-nodebraid-decoration-world-id="far-cursor"]') === null,
      'Off-screen node and world cursor must be culled.',
    );
    check(
      target.querySelector('[data-nodebraid-decoration-world-id="near-cursor"]') !== null,
      'On-screen world cursor must be mounted.',
    );

    // Pan to far node: far node, its badge, and far world cursor mount with decorations intact!
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: -1100, y: -700, zoom: 1 } });
    const farNodeEl = target.querySelector<SVGElement>('[data-nodebraid-node-id="far-node"]');
    check(
      farNodeEl?.getAttribute('data-nodebraid-decoration-status') === 'queued',
      'Entering culled node must get decoration.',
    );
    check(
      farNodeEl?.getAttribute('class') === 'nodebraid-renderer-svg__node far-cls',
      'Entering culled node must get class.',
    );
    check(
      target.querySelector('[data-nodebraid-decoration-node-badge][data-nodebraid-decoration-node-id="far-node"]') !==
        null,
      'Entering culled node badge must mount.',
    );
    check(
      target.querySelector('[data-nodebraid-decoration-world-id="far-cursor"]') !== null,
      'Entering culled world cursor must mount.',
    );

    // Pan back and commit node.type + edge.type updates -> data-nodebraid-*-type updates while keeping decorations!
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    const commit = kernel.transact((tx) => {
      const child = tx.query.getNode(childId)!;
      tx.nodes.replace(childId, { ...child, type: 'agent' });
      const edge = tx.query.getEdge(edge1Id)!;
      tx.edges.replace(edge1Id, { ...edge, type: 'control' });
    })!;
    renderer.updateDocument({ type: 'commit', commit });
    const updatedChild = target.querySelector<SVGElement>('[data-nodebraid-node-id="child-a"]')!;
    const updatedEdge = target.querySelector<SVGElement>('[data-nodebraid-edge-id="edge-1"]')!;
    check(
      updatedChild.getAttribute('data-nodebraid-node-type') === 'agent',
      'Commit must update data-nodebraid-node-type.',
    );
    check(
      updatedEdge.getAttribute('data-nodebraid-edge-type') === 'control',
      'Commit must update data-nodebraid-edge-type.',
    );
    check(
      updatedChild.getAttribute('data-nodebraid-decoration-status') === 'ok',
      'Commit must preserve node decoration.',
    );

    // Reset preserves active decorations on newly created elements!
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    check(
      target.querySelector('[data-nodebraid-node-id="child-a"]')?.getAttribute('data-nodebraid-decoration-status') ===
        'ok',
      'Reset must re-apply active decorations.',
    );

    // Invalid DecorationSnapshot throws INVALID_DECORATION_SNAPSHOT and leaves DOM untouched.
    const htmlBeforeInvalid = target.innerHTML;
    const badError = thrownBy(() => renderer.updateDecorations?.({ revision: -1, layers: [] }));
    check(
      badError instanceof Error && 'code' in badError && badError.code === 'INVALID_DECORATION_SNAPSHOT',
      'Expected INVALID_DECORATION_SNAPSHOT on bad snapshot.',
    );
    check(target.innerHTML === htmlBeforeInvalid, 'Rejected decoration snapshot must leave DOM untouched.');

    // Atomic DOM rollback when a DOM mutation throws mid-updateDecorations!
    const domBeforeFailure = JSON.stringify(serializeSemanticDom(target));
    const childElBeforeFail = target.querySelector<SVGElement>('[data-nodebraid-node-id="child-a"]')!;
    const originalSetAttr = childElBeforeFail.setAttribute;
    let setCalls = 0;
    childElBeforeFail.setAttribute = function patchedSetAttribute(name: string, val: string): void {
      setCalls += 1;
      if (setCalls === 2) throw new Error('injected decoration dom failure');
      originalSetAttr.call(this, name, val);
    };
    try {
      const failErr = thrownBy(() =>
        renderer.updateDecorations?.({
          revision: 2,
          layers: [
            {
              layerId: 'status',
              nodes: [
                { nodeId: childId, status: 'failed', className: 'broken', highlightColor: '#dc2626', badge: 'ERR' },
              ],
              edges: [],
              world: [],
            },
          ],
        }),
      );
      check(
        failErr instanceof Error && failErr.message === 'injected decoration dom failure',
        'Expected injected DOM failure to propagate.',
      );
    } finally {
      childElBeforeFail.setAttribute = originalSetAttr;
    }
    check(
      JSON.stringify(serializeSemanticDom(target)) === domBeforeFailure,
      'Failed updateDecorations must roll back all DOM attributes, classes, styles, and overlay children atomically.',
    );
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

async function caseBackgroundGridDotsLinesPanZoomAndHitTest(): Promise<void> {
  // Invalid config throws INVALID_CONFIG and does not mutate target DOM.
  const invalidTarget = createTarget(400, 300);
  try {
    const err = thrownBy(() => createSvgRenderer({ target: invalidTarget, background: { variant: 'dots', gap: -5 } }));
    check(
      err instanceof SvgRendererError && err.code === 'INVALID_CONFIG',
      'Invalid background config must throw SvgRendererError(INVALID_CONFIG).',
    );
    check(invalidTarget.children.length === 0, 'Invalid background config must leave target untouched.');
  } finally {
    invalidTarget.remove();
  }

  // Default renderer (no background config) has zero background layer.
  const plainTarget = createTarget(400, 300);
  const plainRenderer = createSvgRenderer({ target: plainTarget });
  try {
    check(plainTarget.querySelector('.nodebraid-renderer-svg__background') === null, 'Background must default to off.');
  } finally {
    await plainRenderer.dispose();
    plainTarget.remove();
  }

  // Two simultaneous canvases with 'dots' and 'lines' get unique pattern IDs, world alignment, adaptive step, and zero hit interference.
  const dotsTarget = createTarget(400, 300);
  const linesTarget = createTarget(400, 300);
  const kernel = createCanvasKernel();
  const n1 = nodeId('bg-node');
  kernel.transact((tx) => {
    tx.nodes.add({ id: n1, type: 'step', position: { x: 50, y: 50 }, size: { width: 80, height: 40 }, data: null });
  });

  const dotsRenderer = createSvgRenderer({
    target: dotsTarget,
    background: { variant: 'dots', gap: 20, size: 2, color: '#94a3b8', minScreenGap: 10 },
  });
  const linesRenderer = createSvgRenderer({
    target: linesTarget,
    background: { variant: 'lines', gap: 25, size: 1, color: '#cbd5e1', minScreenGap: 10 },
  });

  try {
    dotsRenderer.updateDocument({ type: 'reset', view: kernel.read() });
    dotsRenderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    linesRenderer.updateDocument({ type: 'reset', view: kernel.read() });
    linesRenderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    const dotsBg = dotsTarget.querySelector<SVGGElement>('.nodebraid-renderer-svg__background');
    const linesBg = linesTarget.querySelector<SVGGElement>('.nodebraid-renderer-svg__background');
    check(dotsBg !== null && linesBg !== null, 'Both background layers must be mounted.');
    check(dotsBg.getAttribute('pointer-events') === 'none', 'Background layer must have pointer-events="none".');
    check(
      dotsTarget.querySelector('[data-nodebraid-renderer-svg-root]')?.firstElementChild === dotsBg,
      'Background layer must be the first child of projection root.',
    );

    const dotsPattern = dotsBg.querySelector<SVGPatternElement>('pattern')!;
    const linesPattern = linesBg.querySelector<SVGPatternElement>('pattern')!;
    check(
      dotsPattern.id.length > 0 && linesPattern.id.length > 0 && dotsPattern.id !== linesPattern.id,
      `Expected unique pattern IDs across two renderers, got "${dotsPattern.id}" and "${linesPattern.id}".`,
    );
    check(
      dotsBg.querySelector('rect')?.getAttribute('fill') === `url(#${dotsPattern.id})`,
      'Background rect must reference its own scoped pattern ID.',
    );
    check(
      dotsPattern.getAttribute('x') === '-10' &&
        dotsPattern.getAttribute('y') === '-10' &&
        dotsPattern.getAttribute('width') === '20' &&
        dotsPattern.getAttribute('height') === '20',
      'Dots pattern must align grid dots at exact world multiples of gap.',
    );
    check(
      dotsPattern.querySelector('circle')?.getAttribute('cx') === '10' &&
        dotsPattern.querySelector('circle')?.getAttribute('cy') === '10',
      'Dots circle must be centered in pattern tile so (0, 0) is unclipped.',
    );
    check(linesPattern.querySelector('path') !== null, 'Lines variant must render SVG path primitive.');

    // Pan & zoom out below minScreenGap (gap=20, minScreenGap=10, zoom=0.2 -> 20*0.2=4 < 10 -> step=80, 80*0.2=16 >= 10).
    dotsRenderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 120, y: -60, zoom: 0.2 } });
    check(
      dotsBg.getAttribute('data-nodebraid-background-gap') === '80' && dotsPattern.getAttribute('width') === '80',
      `Expected adaptive step 80 at zoom=0.2, got ${dotsBg.getAttribute('data-nodebraid-background-gap')}.`,
    );
    const bgRect = dotsBg.querySelector<SVGRectElement>('.nodebraid-renderer-svg__background-rect')!;
    const rectX = Number(bgRect.getAttribute('x'));
    const rectY = Number(bgRect.getAttribute('y'));
    const rectW = Number(bgRect.getAttribute('width'));
    const rectH = Number(bgRect.getAttribute('height'));
    // Visible world rect at x=120, y=-60, zoom=0.2, 400x300 is [-600..1400] x [300..1800]
    check(
      rectX <= -600 && rectX + rectW >= 1400 && rectY <= 300 && rectY + rectH >= 1800,
      'Background rect must cover the full visible world viewport after pan and zoom.',
    );

    // Hit test never hits background; hits canvas on empty space and node on node.
    dotsRenderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    const canvasHit = dotsRenderer.hitTest({ x: 10, y: 10 });
    const nodeHit = dotsRenderer.hitTest({ x: 80, y: 70 });
    check(canvasHit?.type === 'canvas', 'Background must not interfere with canvas hit test.');
    check(nodeHit?.type === 'node' && nodeHit.nodeId === n1, 'Background must not interfere with node hit test.');

    // Preserved across Document reset.
    dotsRenderer.updateDocument({ type: 'reset', view: kernel.read() });
    check(
      dotsTarget.querySelector('.nodebraid-renderer-svg__background') === dotsBg,
      'Background layer must survive Document reset.',
    );
  } finally {
    await dotsRenderer.dispose();
    await linesRenderer.dispose();
  }
  check(
    dotsTarget.querySelector('.nodebraid-renderer-svg__background') === null,
    'Background must clean up on dispose.',
  );
  dotsTarget.remove();
  linesTarget.remove();
}

async function caseExtendedEdgeStylingArrowsLabelsAndRollback(): Promise<void> {
  const target = createTarget(600, 400);
  const srcId = nodeId('src');
  const dstId = nodeId('dst');
  const e1 = edgeId('styled-edge');

  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({ id: srcId, type: 'start', position: { x: 20, y: 80 }, size: { width: 80, height: 60 }, data: null });
    tx.nodes.add({ id: dstId, type: 'end', position: { x: 320, y: 80 }, size: { width: 80, height: 60 }, data: null });
    tx.edges.add({ id: e1, type: 'branch', source: { nodeId: srcId }, target: { nodeId: dstId }, data: 'default' });
  });

  let nextPresentation: unknown = {
    path: 'bezier',
    label: 'Line 1\nLine 2\nLine 3',
    dashed: true,
    animated: true,
    arrow: 'both',
    labelStyle: { pill: true, maxLines: 2, className: 'pill-label' },
  } satisfies SvgEdgePresentation;

  const config: SvgRendererConfig = {
    target,
    edges: {
      previewPath: 'bezier',
      resolve: (_edge: Readonly<CanvasEdge>) => nextPresentation as SvgEdgePresentation,
    },
  };
  const renderer = createSvgRenderer(config);
  try {
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    const edgeEl = target.querySelector<SVGGElement>('[data-nodebraid-edge-id="styled-edge"]')!;
    check(
      edgeEl.getAttribute('data-nodebraid-edge-type') === 'branch',
      'Expected data-nodebraid-edge-type on styled edge.',
    );
    const pathEl = edgeEl.querySelector<SVGPathElement>('[data-nodebraid-edge-path]')!;
    check(pathEl.getAttribute('stroke-dasharray') === '6 4', 'Expected default dashed stroke-dasharray.');
    check(pathEl.getAttribute('data-nodebraid-edge-dashed') === 'true', 'Expected data-nodebraid-edge-dashed.');
    check(pathEl.getAttribute('data-nodebraid-edge-animated') === 'true', 'Expected data-nodebraid-edge-animated.');

    const arrows = edgeEl.querySelectorAll<SVGPathElement>('[data-nodebraid-edge-arrow]');
    check(arrows.length === 2, `Expected 2 arrows for arrow="both", got ${arrows.length}.`);
    check(
      arrows[0]?.getAttribute('data-nodebraid-edge-arrow') === 'start' &&
        arrows[1]?.getAttribute('data-nodebraid-edge-arrow') === 'end',
      'Expected start and end arrow markers.',
    );
    // Start arrow tip sits at source anchor (100, 110); end arrow tip sits at target anchor (320, 110).
    check(
      arrows[0]!.getAttribute('d')!.startsWith('M 100 110 '),
      `Unexpected start arrow path: ${arrows[0]!.getAttribute('d')}`,
    );
    check(
      arrows[1]!.getAttribute('d')!.startsWith('M 320 110 '),
      `Unexpected end arrow path: ${arrows[1]!.getAttribute('d')}`,
    );
    // Both start and end arrows must participate in hitTest for arrow='both'.
    const bothStartArrowHit = renderer.hitTest({ x: 110, y: 117 });
    const bothEndArrowHit = renderer.hitTest({ x: 310, y: 117 });
    check(
      bothStartArrowHit?.type === 'edge' && bothStartArrowHit.edgeId === e1,
      `Expected arrow="both" start arrow hitTest to hit edge, got ${JSON.stringify(bothStartArrowHit)}.`,
    );
    check(
      bothEndArrowHit?.type === 'edge' && bothEndArrowHit.edgeId === e1,
      `Expected arrow="both" end arrow hitTest to hit edge, got ${JSON.stringify(bothEndArrowHit)}.`,
    );

    const pillEl = edgeEl.querySelector<SVGRectElement>('[data-nodebraid-edge-label-pill]');
    const labelEl = edgeEl.querySelector<SVGTextElement>('[data-nodebraid-edge-label]')!;
    check(pillEl !== null, 'Expected pill rect behind label.');
    check(pillEl.nextElementSibling === labelEl, 'Expected pill rect painted immediately before label text.');
    check(
      labelEl.getAttribute('class') === 'nodebraid-renderer-svg__edge-label pill-label',
      `Expected label custom className, got "${labelEl.getAttribute('class')}".`,
    );
    check(
      labelEl.getAttribute('data-nodebraid-edge-label-truncated') === 'true',
      'Expected truncated attr when maxLines exceeded.',
    );
    const tspans = Array.from(labelEl.querySelectorAll('tspan')).map((el) => el.textContent);
    check(
      JSON.stringify(tspans) === JSON.stringify(['Line 1', 'Line 2']),
      `Unexpected multiline tspans: ${JSON.stringify(tspans)}.`,
    );

    // Transition via commit to arrow='none', custom dasharray, single-line no pill -> preserves outer <g> identity!
    nextPresentation = {
      path: 'orthogonal',
      label: 'Single',
      dashed: '10 4 2 4',
      animated: false,
      arrow: 'none',
    } satisfies SvgEdgePresentation;
    const commit1 = kernel.transact((tx) => {
      const current = tx.query.getEdge(e1)!;
      tx.edges.replace(e1, { ...current, type: 'fallback', data: 'v2' });
    })!;
    renderer.updateDocument({ type: 'commit', commit: commit1 });
    check(
      target.querySelector('[data-nodebraid-edge-id="styled-edge"]') === edgeEl,
      'Commit must preserve outer edge <g> identity.',
    );
    check(edgeEl.getAttribute('data-nodebraid-edge-type') === 'fallback', 'Commit must update edge type.');
    check(edgeEl.querySelectorAll('[data-nodebraid-edge-arrow]').length === 0, 'arrow="none" must emit zero arrows.');
    check(
      edgeEl.querySelector('[data-nodebraid-edge-path]')?.getAttribute('stroke-dasharray') === '10 4 2 4',
      'Custom dasharray must apply.',
    );
    check(edgeEl.querySelector('[data-nodebraid-edge-label-pill]') === null, 'Pill must be removed when disabled.');
    check(
      edgeEl.querySelectorAll('[data-nodebraid-edge-label] tspan').length === 0,
      'Single-line label must omit <tspan>.',
    );
    // arrow='none' must not have phantom start or end arrow hit areas.
    const noneStartHit = renderer.hitTest({ x: 110, y: 117 });
    const noneEndHit = renderer.hitTest({ x: 310, y: 117 });
    check(
      noneStartHit?.type === 'canvas' && noneEndHit?.type === 'canvas',
      `Expected arrow="none" to omit phantom arrow hits, got start=${JSON.stringify(noneStartHit)} end=${JSON.stringify(noneEndHit)}.`,
    );

    // Transition to arrow='start'
    nextPresentation = { path: 'straight', arrow: 'start' } satisfies SvgEdgePresentation;
    const commit2 = kernel.transact((tx) => {
      const current = tx.query.getEdge(e1)!;
      tx.edges.replace(e1, { ...current, data: 'v3' });
    })!;
    renderer.updateDocument({ type: 'commit', commit: commit2 });
    const startOnlyArrows = edgeEl.querySelectorAll('[data-nodebraid-edge-arrow]');
    check(
      startOnlyArrows.length === 1 && startOnlyArrows[0]?.getAttribute('data-nodebraid-edge-arrow') === 'start',
      'arrow="start" must emit only the start arrow.',
    );
    // arrow='start' must hit the visible start arrow and must NOT hit a phantom end arrow.
    const startOnlyStartHit = renderer.hitTest({ x: 110, y: 117 });
    const startOnlyEndHit = renderer.hitTest({ x: 310, y: 117 });
    check(
      startOnlyStartHit?.type === 'edge' && startOnlyStartHit.edgeId === e1,
      `Expected arrow="start" start arrow hitTest to hit edge, got ${JSON.stringify(startOnlyStartHit)}.`,
    );
    check(
      startOnlyEndHit?.type === 'canvas',
      `Expected arrow="start" to omit phantom end arrow hit, got ${JSON.stringify(startOnlyEndHit)}.`,
    );

    // Invalid presentation values reject with INVALID_EDGE_PRESENTATION and preserve live DOM.
    const htmlBeforeBad = target.innerHTML;
    for (const bad of [
      { path: 'straight', arrow: 'middle' },
      { path: 'straight', dashed: '  ' },
      { path: 'straight', animated: 'yes' },
      { path: 'straight', labelStyle: { maxLines: 0 } },
      { path: 'straight', labelStyle: { unknown: true } },
    ]) {
      nextPresentation = bad;
      const badKernel = createCanvasKernel();
      badKernel.transact((tx) => {
        tx.nodes.add({ id: srcId, type: 's', position: { x: 0, y: 0 }, size: { width: 40, height: 40 }, data: null });
        tx.nodes.add({ id: dstId, type: 't', position: { x: 100, y: 0 }, size: { width: 40, height: 40 }, data: null });
        tx.edges.add({ id: e1, type: 'e', source: { nodeId: srcId }, target: { nodeId: dstId }, data: null });
      });
      const err = thrownBy(() => renderer.updateDocument({ type: 'reset', view: badKernel.read() }));
      check(
        err instanceof SvgRendererError && err.code === 'INVALID_EDGE_PRESENTATION',
        `Expected INVALID_EDGE_PRESENTATION for ${JSON.stringify(bad)}.`,
      );
    }
    check(target.innerHTML === htmlBeforeBad, 'Rejected edge presentation must preserve accepted DOM.');

    // Atomic DOM rollback when replaceChildren fails during styled edge commit!
    nextPresentation = {
      path: 'bezier',
      label: 'Rollback\nTest',
      dashed: true,
      arrow: 'both',
      labelStyle: { pill: true },
    } satisfies SvgEdgePresentation;
    const commit3 = kernel.transact((tx) => {
      const current = tx.query.getEdge(e1)!;
      tx.edges.replace(e1, { ...current, type: 'should-rollback', data: 'v4' });
    })!;
    const htmlBeforeRollback = target.innerHTML;
    const originalReplaceChildren = edgeEl.replaceChildren;
    let shouldFail = true;
    edgeEl.replaceChildren = function patchedReplaceChildren(...nodes: (Node | string)[]): void {
      if (shouldFail) {
        shouldFail = false;
        throw new Error('injected styled edge commit failure');
      }
      originalReplaceChildren.apply(this, nodes);
    };
    try {
      const err = thrownBy(() => renderer.updateDocument({ type: 'commit', commit: commit3 }));
      check(
        err instanceof Error && err.message === 'injected styled edge commit failure',
        'Expected injected edge commit failure to propagate.',
      );
    } finally {
      edgeEl.replaceChildren = originalReplaceChildren;
    }
    check(target.innerHTML === htmlBeforeRollback, 'Failed styled edge commit must roll back DOM atomically.');
    check(
      edgeEl.getAttribute('data-nodebraid-edge-type') === 'fallback',
      'Edge type attribute must roll back atomically.',
    );
  } finally {
    await renderer.dispose();
    target.remove();
  }
}

export async function runDecorationsBackgroundEdgeStyleCases(): Promise<readonly string[]> {
  const passed: string[] = [];
  await caseHighFrequencyDecorationsZeroRebuildZeroHistory();
  passed.push('high-frequency-decorations-zero-rebuild-zero-history');
  await caseMultiContributorCoexistenceHitTestAndCleanup();
  passed.push('multi-contributor-coexistence-hit-test-and-cleanup');
  await caseDecorationsCullingNestedResetAndRollback();
  passed.push('decorations-culling-nested-reset-and-rollback');
  await caseBackgroundGridDotsLinesPanZoomAndHitTest();
  passed.push('background-grid-dots-lines-pan-zoom-and-hit-test');
  await caseExtendedEdgeStylingArrowsLabelsAndRollback();
  passed.push('extended-edge-styling-arrows-labels-and-rollback');
  return passed;
}
