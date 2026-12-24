// Drives the complete public SVG Renderer contract through agent-browser and CDP.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

interface AgentBrowserJson<Result> {
  readonly success: boolean;
  readonly data: Readonly<{ result: Result }> | null;
  readonly error: unknown;
}

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repositoryRoot = resolve(packageRoot, '../..');
const outputDirectory = resolve(repositoryRoot, '.tmp/renderer-svg-browser');
const bundlePath = resolve(outputDirectory, 'renderer-contract.js');
const agentBrowser = resolve(repositoryRoot, 'node_modules/.bin/agent-browser');
const session = `nodebraid-renderer-svg-contract-${process.pid}`;

await mkdir(outputDirectory, { recursive: true });
const build = await Bun.build({
  entrypoints: [resolve(packageRoot, 'browser-tests/renderer-contract.entry.ts')],
  target: 'browser',
  format: 'iife',
});
if (!build.success) {
  throw new AggregateError(build.logs, 'SVG Renderer browser contract entry failed to build.');
}
const bundle = build.outputs[0];
if (!bundle) throw new Error('SVG Renderer browser contract build produced no output.');
await Bun.write(bundlePath, bundle);

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const pathname = new URL(request.url).pathname;
    if (pathname === '/renderer-contract.js') {
      return new Response(Bun.file(bundlePath), {
        headers: { 'content-type': 'text/javascript; charset=utf-8' },
      });
    }
    return new Response(
      `<!doctype html>
      <html>
        <head><style>html, body { margin: 0; } #target { display: block; }</style></head>
        <body>
          <svg id="target" width="400" height="300">
            <defs data-caller-owned="true"></defs>
          </svg>
          <script src="/renderer-contract.js"></script>
        </body>
      </html>`,
      { headers: { 'content-type': 'text/html; charset=utf-8' } },
    );
  },
});

try {
  await runAgentBrowser(['open', server.url.href]);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgNodeResizeCases()', [
    'handles-and-hit-test-priority',
    'live-preview-and-rollback',
    'custom-node-content-adr-0086',
  ]);
  console.info('SVG node resize handles, hit-test priority, live preview, and ADR-0086 cases passed.');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgEdgeWaypointsCases()', [
    'handles-and-hit-test-priority',
    'live-preview-and-end-to-end-commit',
  ]);
  console.info('SVG edge waypoint handles, hit-test priority, live preview, and commit cases passed.');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgDecorationsBackgroundEdgeStyleCases()', [
    'high-frequency-decorations-zero-rebuild-zero-history',
    'multi-contributor-coexistence-hit-test-and-cleanup',
    'decorations-culling-nested-reset-and-rollback',
    'background-grid-dots-lines-pan-zoom-and-hit-test',
    'extended-edge-styling-arrows-labels-and-rollback',
  ]);
  console.info('SVG runtime decorations, background grid, and extended edge styling cases passed.');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgOverlayProjectionCases()', [
    'projection-snapshot-and-stability',
    'live-interaction-tracking',
    'visibility-and-missing-targets',
    'validation-and-lifecycle',
    'runtime-plugin-integration',
  ]);
  console.info('SVG projection snapshot and overlay geometry cases passed.');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgBoundaryCaptureCases()', [
    'port-snapshot-indexed-capture',
    'session-snapshot-single-pass',
    'hit-test-screen-point-single-read',
    'document-update-single-pass',
    'interaction-projection-single-pass',
    'pointer-capture-invalid-details',
    'interaction-edge-geometry-overflow',
  ]);
  console.info(
    'SVG boundary capture: PortSnapshot, SessionSnapshot, ScreenPoint, DocumentUpdate, InteractionProjection, pointer details and geometry overflow passed.',
  );
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgLifecycleHardeningCases()', [
    'emit-input-disposition-errors-and-dispose',
    'constructor-atomic-rollback',
    'shadow-dom-focus-and-unfocused-keyboard-policy',
    'commit-preflight-and-reentrancy',
    'straight-line-edge-port-only-commit',
    'collision-free-nul-handle-keys',
    'signed-zero-geometry-commit-parity',
  ]);
  console.info(
    'SVG lifecycle hardening: input dispatch, constructor rollback, Shadow DOM focus, commit preflight/reentrancy, and port/handle sync passed.',
  );
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgEdgePresentationCases()', [
    'orthogonal-display-and-hit',
    'bezier-display-and-hit',
    'orthogonal-parallel-narrow-gap',
    'accepted-presentation-and-failures',
    'dom-failure-rolls-back',
    'orthogonal-parallel-and-reflow',
    'orthogonal-preview-without-edge',
    'orthogonal-endpoint-geometry-and-tolerance',
    'orthogonal-port-endpoints',
    'orthogonal-remote-degenerate-arrow',
    'bezier-parallel-and-reflow',
    'bezier-preview-without-edge',
    'bezier-endpoint-geometry-and-tolerance',
    'bezier-port-endpoints',
    'bezier-remote-degenerate-arrow',
    'edge-reconnection-handles-and-preview',
    'edge-routing-avoid-and-waypoints',
    'self-loop-routing-and-hit',
  ]);
  console.info('SVG readable Edges: public paths, labels, direction and semantic Hit Test passed.');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgPortPlacementCases()', [
    'four-side-geometry-attributes-and-hit',
    'orthogonal-four-side-routed-edges-and-previews',
    'bezier-four-side-routed-edges-and-previews',
    'aligned-same-side-exact-perpendicular-and-narrow-tb',
    'port-attribute-dom-rollback',
    'port-service-invalidate-live-sync',
  ]);
  console.info('SVG 4-side Ports: placement, offset, attributes, routing normals and invalidate sync passed.');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgNodeContentCases()', [
    'projection-lifecycle',
    'construction-deep-rollback',
    'ownership',
    'owner-realms',
    'rollback-failure',
    'config-and-legacy',
    'runtime-port-reset',
  ]);
  console.info('SVG custom Node content: public projection, update, rollback, ownership and legacy cases passed.');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgLargeGraphIndexingCases()', [
    'routed-large-graph-commit-drag-hit-test',
    'straight-large-graph-drag-hit-test',
    'routed-out-of-sync-commit-validation',
    'extreme-finite-coordinates-and-viewport-hit-test',
    'in-place-dom-and-immutable-baseline-guards',
  ]);
  console.info('SVG large graph indexing: 2,000-node / 4,000-edge commit, drag and Hit Test passed.');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgViewportCullingCases()', [
    'config-validation-and-default-parity',
    'pan-zoom-resize-convergence-and-identity',
    'cross-viewport-edges-and-endpoint-handles',
    'lazy-custom-node-content-and-offscreen-preflight',
    'live-interactions-drag-pan-connection-reconnection-and-runtime',
    'atomic-dom-mutation-journal-rollback',
  ]);
  console.info(
    'SVG viewport culling: config validation, pan/zoom/resize convergence, cross-viewport edges, lazy content, live interactions and atomic rollback passed.',
  );
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgAccessibilityCases()', {
    rootAttributes: {
      defaultAttrs: {
        tabindex: '0',
        role: 'application',
        ariaLabel: 'Canvas',
        hasLiveRegion: false,
      },
      restoredDefaultAttrs: {
        tabindex: null,
        role: null,
        ariaLabel: null,
      },
      customAttrs: {
        tabindex: '-1',
        role: 'region',
        ariaLabel: 'Workflow canvas',
        liveAttr: 'polite',
      },
      restoredCustomAttrs: {
        tabindex: '3',
        role: 'region',
        ariaLabel: 'Caller label',
        hasLiveRegion: false,
      },
    },
    ariaLifecycle: {
      initialState: {
        distinctInstanceIds: true,
        nodeRole: 'group',
        nodeLabel: 'Start',
        nodeSelected: 'true',
        edgeRole: 'img',
        edgeLabel: 'Primary path',
        edgeSelected: 'false',
        portLabel: 'Output (source, right)',
        activeDescendantMatchesNode: true,
        liveSelectionText: 'Selected Start.',
      },
      culledState: {
        nodeMounted: false,
        activeDescendant: null,
      },
      restoredAfterPan: {
        nodeMounted: true,
        activeDescendantMatchesNode: true,
      },
      updatedLabel: 'Renamed Start',
      multiSelectActiveDescendant: null,
      multiSelectLiveText: 'Selected 2 nodes.',
      clearedState: {
        nodeSelected: 'false',
        activeDescendant: null,
        liveText: 'Selection cleared.',
      },
      addAnnouncement: 'Added 1 node.',
      afterReset: {
        activeDescendant: null,
        liveText: '',
      },
    },
    keyboardAndZoom: {
      tab1Prevented: true,
      sel1: { nodeIds: ['n-a'], edgeIds: [] },
      ad1Matches: true,
      enter1Prevented: true,
      activated: [{ kind: 'node', id: 'n-a' }],
      emittedActivatedEvent: true,
      selEdge: { nodeIds: [], edgeIds: ['e-1'] },
      adEdgeMatches: true,
      selBack: { nodeIds: ['n-b'], edgeIds: [] },
      zoomInPrevented: true,
      zoomAfterIn: 1.25,
      zoomResetPrevented: true,
      zoomAfterReset: 1,
    },
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgOffscreenExportCases()', [
    'svg-export-parity-with-viewport-culling',
    'png-export-high-dpi-and-pixel-verification',
    'png-export-invalid-options-in-browser',
  ]);
  console.info(
    'SVG offscreen export: viewportCulling-independent SVG export, high-DPI PNG pixel rasterization, and error validation passed.',
  );
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgWorkflowDragConnectCases()', [
    'magnetic-connection-and-canvas-drop',
    'group-reparent-and-edge-drop-highlight',
  ]);
  console.info(
    'SVG workflow drag/connect: magnetic connection snap, blank canvas drop, group reparent highlight, and edge drop passed.',
  );
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTransientOverlayCases()', [
    'render-update-and-clear',
    'non-hittable',
    'validation-immutability-and-rollback',
    'disposal-cleanup',
    'alignment-guides-lifecycle',
  ]);
  console.info('SVG transient overlay: public projection, update, non-hittable, rollback and cleanup cases passed.');

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgSemanticInputCursorCases()', [
    'double-click-semantic-input',
    'context-menu-semantic-input-and-disposition',
    'pointer-leave-and-hover-clearing',
    'keyboard-focus-guard-order-and-is-composing',
    'cursor-set-dedup-validation-and-dispose-restore',
  ]);
  console.info(
    'SVG semantic input and cursor: double-click, context-menu, pointer.leave, hover, focus guard, isComposing and setCursor passed.',
  );

  await withRendererPageCdp(async (send) => {
    const focusPoint = await evaluateBrowserScenario<{ x: number; y: number }>(
      'globalThis.__nodebraidSelectAllSetup()',
    );
    try {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: focusPoint.x, y: focusPoint.y, buttons: 0 });
      await send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: focusPoint.x,
        y: focusPoint.y,
        button: 'left',
        buttons: 1,
        clickCount: 1,
      });
      await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: focusPoint.x,
        y: focusPoint.y,
        button: 'left',
        buttons: 0,
        clickCount: 1,
      });
      const dispatchSelectAll = async (modifiers: number): Promise<void> => {
        await send('Input.dispatchKeyEvent', {
          type: 'keyDown',
          key: 'a',
          code: 'KeyA',
          windowsVirtualKeyCode: 65,
          nativeVirtualKeyCode: 65,
          modifiers,
          commands: ['selectAll'],
        });
        await send('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: 'a',
          code: 'KeyA',
          windowsVirtualKeyCode: 65,
          nativeVirtualKeyCode: 65,
          modifiers,
        });
      };

      for (const { modifiers, ctrlKey, metaKey } of [
        { modifiers: 2, ctrlKey: true, metaKey: false },
        { modifiers: 4, ctrlKey: false, metaKey: true },
      ]) {
        await evaluateBrowserScenario('globalThis.__nodebraidSelectAllReset(true)');
        await dispatchSelectAll(modifiers);
        await assertBrowserScenario('globalThis.__nodebraidSelectAllRead()', {
          selection: { nodeIds: ['select-all-a', 'select-all-b'], edgeIds: [] },
          revision: 1,
          history: { canUndo: true, canRedo: false, undoCount: 1, redoCount: 0, isDirty: true },
          domSelectedText: '',
          lastKeyDown: { code: 'KeyA', ctrlKey, metaKey, defaultPrevented: true },
          customShortcutRuns: 0,
          targetFocused: true,
        });
      }

      await evaluateBrowserScenario('globalThis.__nodebraidSelectAllRegisterCustom()');
      await evaluateBrowserScenario('globalThis.__nodebraidSelectAllReset(false)');
      await dispatchSelectAll(2);
      await assertBrowserScenario('globalThis.__nodebraidSelectAllRead()', {
        selection: { nodeIds: [], edgeIds: [] },
        revision: 1,
        history: { canUndo: true, canRedo: false, undoCount: 1, redoCount: 0, isDirty: true },
        domSelectedText: '',
        lastKeyDown: { code: 'KeyA', ctrlKey: true, metaKey: false, defaultPrevented: true },
        customShortcutRuns: 1,
        targetFocused: true,
      });
    } finally {
      await evaluateBrowserScenario('globalThis.__nodebraidSelectAllCleanup()');
    }
  });
  console.info('SVG Ctrl/Cmd+A select-all: built-in selection, preventDefault, and custom shortcut override passed.');

  await withRendererPageCdp(async (send) => {
    const setup = (await evaluateBrowserScenario('globalThis.__nodebraidKbShortcutsSetup()')) as Readonly<{
      canvasX: number;
      canvasY: number;
      scrollable: boolean;
    }>;
    assert.equal(setup.scrollable, true, 'Expected scrollable page container for Space scroll-prevention check.');
    try {
      const dispatchKey = async (
        key: string,
        code: string,
        windowsVirtualKeyCode: number,
        options: Readonly<{ modifiers?: number; autoRepeat?: boolean; holdOnly?: boolean; upOnly?: boolean }> = {},
      ) => {
        const modifiers = options.modifiers ?? 0;
        if (!options.upOnly) {
          await send('Input.dispatchKeyEvent', {
            type: 'keyDown',
            key,
            code,
            modifiers,
            windowsVirtualKeyCode,
            autoRepeat: options.autoRepeat ?? false,
          });
        }
        if (!options.holdOnly) {
          await send('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key,
            code,
            modifiers,
            windowsVirtualKeyCode,
          });
        }
      };

      // 1. Space temporary hand-pan prevents page scrolling in a scrollable container and pans on drag.
      await dispatchKey(' ', 'Space', 32, { holdOnly: true });
      await dispatchKey(' ', 'Space', 32, { autoRepeat: true, holdOnly: true });
      const afterSpaceHold = (await evaluateBrowserScenario('globalThis.__nodebraidKbShortcutsRead()')) as Readonly<{
        scrollY: number;
        lastKeyDown: Readonly<{ code: string; repeat: boolean; defaultPrevented: boolean }> | null;
      }>;
      assert.equal(afterSpaceHold.scrollY, 0, 'Holding Space on focused canvas must not scroll the page.');
      assert.deepEqual(afterSpaceHold.lastKeyDown, {
        key: ' ',
        code: 'Space',
        repeat: true,
        defaultPrevented: true,
      });

      // Space + primary pointer drag pans the viewport.
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: setup.canvasX + 50,
        y: setup.canvasY + 50,
        buttons: 0,
      });
      await send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: setup.canvasX + 50,
        y: setup.canvasY + 50,
        button: 'left',
        buttons: 1,
        clickCount: 1,
      });
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: setup.canvasX + 90,
        y: setup.canvasY + 75,
        button: 'left',
        buttons: 1,
      });
      await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: setup.canvasX + 90,
        y: setup.canvasY + 75,
        button: 'left',
        buttons: 0,
        clickCount: 1,
      });
      await dispatchKey(' ', 'Space', 32, { upOnly: true });
      const afterSpacePan = (await evaluateBrowserScenario('globalThis.__nodebraidKbShortcutsRead()')) as Readonly<{
        viewport: Readonly<{ x: number; y: number; zoom: number }>;
        scrollY: number;
      }>;
      assert.deepEqual(afterSpacePan.viewport, { x: 40, y: 25, zoom: 1 });
      assert.equal(afterSpacePan.scrollY, 0);

      // Modified Shift+Space is not prevented by Space pan.
      await dispatchKey(' ', 'Space', 32, { modifiers: 8 });
      const afterShiftSpace = (await evaluateBrowserScenario('globalThis.__nodebraidKbShortcutsRead()')) as Readonly<{
        lastKeyDown: Readonly<{ code: string; defaultPrevented: boolean }> | null;
      }>;
      assert.equal(afterShiftSpace.lastKeyDown?.defaultPrevented, false);
      await evaluateBrowserScenario('window.scrollTo(0, 0)');

      // 2. Backspace / Delete modifier guards, repeat guard, read-only guard, and native <input> safety.
      await evaluateBrowserScenario('globalThis.__nodebraidKbShortcutsSelectNode("kb-a")');
      for (const modifiers of [1, 2, 4, 8]) {
        await dispatchKey('Backspace', 'Backspace', 8, { modifiers });
        await dispatchKey('Delete', 'Delete', 46, { modifiers });
      }
      await dispatchKey('Backspace', 'Backspace', 8, { autoRepeat: true });
      await dispatchKey('Delete', 'Delete', 46, { autoRepeat: true });

      await evaluateBrowserScenario('globalThis.__nodebraidKbShortcutsSetMode("read-only")');
      await dispatchKey('Backspace', 'Backspace', 8);
      await evaluateBrowserScenario('globalThis.__nodebraidKbShortcutsSetMode("edit")');

      // Native <input> Backspace edits input without deleting selected canvas node.
      await evaluateBrowserScenario('globalThis.__nodebraidKbShortcutsFocusInput()');
      await dispatchKey('Backspace', 'Backspace', 8);
      const afterNativeInput = (await evaluateBrowserScenario('globalThis.__nodebraidKbShortcutsRead()')) as Readonly<{
        nodeIds: readonly string[];
        edgeIds: readonly string[];
        nativeInputValue: string;
        revision: number;
      }>;
      assert.equal(afterNativeInput.nativeInputValue, 'ab');
      assert.deepEqual(afterNativeInput.nodeIds, ['kb-a', 'kb-b', 'kb-c']);
      assert.deepEqual(afterNativeInput.edgeIds, ['kb-edge-ab']);
      assert.equal(afterNativeInput.revision, 1);

      // Re-focus canvas: unmodified Backspace deletes kb-a and its incident edge.
      await evaluateBrowserScenario('globalThis.__nodebraidKbShortcutsFocusCanvas()');
      await dispatchKey('Backspace', 'Backspace', 8);
      const afterBackspaceDelete = (await evaluateBrowserScenario(
        'globalThis.__nodebraidKbShortcutsRead()',
      )) as Readonly<{
        nodeIds: readonly string[];
        edgeIds: readonly string[];
        selection: Readonly<{ nodeIds: readonly string[]; edgeIds: readonly string[] }>;
      }>;
      assert.deepEqual(afterBackspaceDelete.nodeIds, ['kb-b', 'kb-c']);
      assert.deepEqual(afterBackspaceDelete.edgeIds, []);
      assert.deepEqual(afterBackspaceDelete.selection, { nodeIds: [], edgeIds: [] });

      // Unmodified Delete removes kb-b.
      await evaluateBrowserScenario('globalThis.__nodebraidKbShortcutsSelectNode("kb-b")');
      await dispatchKey('Delete', 'Delete', 46);
      const afterDeleteKey = (await evaluateBrowserScenario('globalThis.__nodebraidKbShortcutsRead()')) as Readonly<{
        nodeIds: readonly string[];
      }>;
      assert.deepEqual(afterDeleteKey.nodeIds, ['kb-c']);

      // Custom shortcut override on Backspace intercepts deletion of kb-c.
      await evaluateBrowserScenario('globalThis.__nodebraidKbShortcutsRegisterCustomBackspace()');
      await evaluateBrowserScenario('globalThis.__nodebraidKbShortcutsSelectNode("kb-c")');
      await dispatchKey('Backspace', 'Backspace', 8);
      const afterCustomOverride = (await evaluateBrowserScenario(
        'globalThis.__nodebraidKbShortcutsRead()',
      )) as Readonly<{
        nodeIds: readonly string[];
        customBackspaceRuns: number;
        lastKeyDown: Readonly<{ code: string; defaultPrevented: boolean }> | null;
      }>;
      assert.deepEqual(afterCustomOverride.nodeIds, ['kb-c']);
      assert.equal(afterCustomOverride.customBackspaceRuns, 1);
      assert.equal(afterCustomOverride.lastKeyDown?.defaultPrevented, true);

      // 3. allowRepeat: true vs default allowRepeat: false with real CDP autoRepeat events.
      await dispatchKey('ArrowRight', 'ArrowRight', 39);
      await dispatchKey('ArrowRight', 'ArrowRight', 39, { autoRepeat: true });
      await dispatchKey('ArrowRight', 'ArrowRight', 39, { autoRepeat: true });
      await dispatchKey('r', 'KeyR', 82);
      await dispatchKey('r', 'KeyR', 82, { autoRepeat: true });
      const afterRepeat = (await evaluateBrowserScenario('globalThis.__nodebraidKbShortcutsRead()')) as Readonly<{
        repeatRuns: number;
        nonRepeatRuns: number;
      }>;
      assert.equal(afterRepeat.repeatRuns, 3);
      assert.equal(afterRepeat.nonRepeatRuns, 1);
    } finally {
      await evaluateBrowserScenario('globalThis.__nodebraidKbShortcutsCleanup()');
    }
  });
  console.info(
    'SVG keyboard shortcuts: Space scroll prevention, Backspace/Delete + modifiers + native input + override, and allowRepeat passed.',
  );

  await withRendererPageCdp(async (send) => {
    type TouchWheelState = {
      viewport: { x: number; y: number; zoom: number };
      selection: { nodeIds: string[]; edgeIds: string[] };
      nodes: Record<string, { x: number; y: number }>;
      edges: { id: string; source: { nodeId: string }; target: { nodeId: string } }[];
      rootTransform: string | null;
      capturedCount: number;
      pointerCaptures: boolean[];
      seenCount: number;
      wheelEvents: { ctrlKey: boolean; defaultPrevented: boolean }[];
      viewportUpdateCount: number;
      diagnostics: { name: string; attributes: Record<string, unknown> }[];
    };
    const readTw = () => evaluateBrowserScenario<TouchWheelState>('globalThis.__nodebraidTouchWheelRead()');

    // 1. Two-finger touch pinch-zoom + pan, below-threshold upgrade on unselected node without click selection,
    //    third-finger ignore, single viewport commit on lift, and full pointer capture release.
    const pts = await evaluateBrowserScenario<{
      n1Center: { x: number; y: number };
      n1SourceAnchor: { x: number; y: number };
      n3TargetAnchor: { x: number; y: number };
      e1TargetHandle: { x: number; y: number };
    }>('globalThis.__nodebraidTouchWheelSetup({ touchGestures: true, wheelMode: "pan-and-pinch" })');

    // Finger 1 lands on unselected n1 (110,110) and moves 3px (< dragThreshold 8): no selection, no drag.
    await send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: pts.n1Center.x, y: pts.n1Center.y, id: 1 }],
    });
    await send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: pts.n1Center.x + 3, y: pts.n1Center.y, id: 1 }],
    });
    let state = await readTw();
    assert.deepEqual(state.selection, { nodeIds: [], edgeIds: [] });
    assert.equal(state.capturedCount, 1);

    // Finger 2 lands at (213, 110) -> upgrades seamlessly to pinch (startDistance 100, startMidpoint (163, 110)).
    await send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: 113, y: 110, id: 1 },
        { x: 213, y: 110, id: 2 },
      ],
    });
    state = await readTw();
    assert.equal(state.capturedCount, 2);

    // Spread to distance 200 and translate midpoint by (+20, +10) -> preview zoom 2, viewport (-143, -100, 2).
    await send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        { x: 83, y: 120, id: 1 },
        { x: 283, y: 120, id: 2 },
      ],
    });
    state = await readTw();
    assert.deepEqual(state.viewport, { x: 0, y: 0, zoom: 1 });
    assert.equal(state.viewportUpdateCount, 0);
    assert.ok(state.rootTransform?.includes('2'), `Expected zoomed preview transform, got ${state.rootTransform}`);

    // Third touch pointer arrives -> rejected by Interaction without disturbing active pinch captures
    // (Chromium grants implicit W3C touch capture on pointerdown, so verify pinch captures [0, 1] and rejection diagnostic).
    await send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: 83, y: 120, id: 1 },
        { x: 283, y: 120, id: 2 },
        { x: 40, y: 40, id: 3 },
      ],
    });
    state = await readTw();
    assert.deepEqual(state.pointerCaptures.slice(0, 2), [true, true]);
    assert.ok(
      state.diagnostics.some(
        (event) =>
          event.name === 'nodebraid.plugin.interaction.pointer.rejected' &&
          event.attributes.gestureType === 'viewport-pinch' &&
          event.attributes.reason === 'additional-pointer',
      ),
      'Expected additional-pointer rejection diagnostic for third touch finger.',
    );
    // Lift third finger only -> pinch captures [0, 1] remain active and viewport is still uncommitted.
    await send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [{ x: 40, y: 40, id: 3 }],
    });
    state = await readTw();
    assert.equal(state.capturedCount, 2);
    assert.deepEqual(state.pointerCaptures, [true, true, false]);
    assert.equal(state.viewportUpdateCount, 0);

    // Lift finger 1 only (leaving finger 2 still down) -> single viewport commit, all captures released, no click selection.
    await send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [{ x: 83, y: 120, id: 1 }],
    });
    state = await readTw();
    assert.equal(state.capturedCount, 0);
    assert.equal(state.viewportUpdateCount, 1);
    assert.equal(Math.round(state.viewport.zoom * 100) / 100, 2);
    assert.equal(Math.round(state.viewport.x), -143);
    assert.equal(Math.round(state.viewport.y), -100);
    assert.deepEqual(state.selection, { nodeIds: [], edgeIds: [] });

    // Lift remaining finger 2.
    await send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [{ x: 283, y: 120, id: 2 }],
    });
    state = await readTw();
    assert.equal(state.viewportUpdateCount, 1);

    // 2. touchCancel mid-pinch releases all captured pointers and restores committed viewport & SVG transform.
    await evaluateBrowserScenario('globalThis.__nodebraidTouchWheelSetup({ touchGestures: true })');
    const baselineTransform = (await readTw()).rootTransform;
    await send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: 100, y: 300, id: 1 }],
    });
    await send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: 100, y: 300, id: 1 },
        { x: 200, y: 300, id: 2 },
      ],
    });
    await send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        { x: 50, y: 300, id: 1 },
        { x: 250, y: 300, id: 2 },
      ],
    });
    assert.equal((await readTw()).capturedCount, 2);
    await send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    state = await readTw();
    assert.equal(state.capturedCount, 0);
    assert.deepEqual(state.viewport, { x: 0, y: 0, zoom: 1 });
    assert.equal(state.rootTransform, baselineTransform);

    // 3. Plugin disposal mid-pinch releases all captured pointers and restores SVG transform & viewport.
    await evaluateBrowserScenario('globalThis.__nodebraidTouchWheelSetup({ touchGestures: true })');
    await send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: 100, y: 300, id: 1 }],
    });
    await send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: 100, y: 300, id: 1 },
        { x: 200, y: 300, id: 2 },
      ],
    });
    await send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        { x: 50, y: 300, id: 1 },
        { x: 250, y: 300, id: 2 },
      ],
    });
    assert.equal((await readTw()).capturedCount, 2);
    await evaluateBrowserScenario('globalThis.__nodebraidTouchWheelDisposeInteraction()');
    state = await readTw();
    assert.equal(state.capturedCount, 0);
    assert.deepEqual(state.viewport, { x: 0, y: 0, zoom: 1 });
    assert.equal(state.rootTransform, baselineTransform);
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    // 4. Single-finger touch drag, connection, and edge reconnection.
    const touchPts = await evaluateBrowserScenario<typeof pts>(
      'globalThis.__nodebraidTouchWheelSetup({ touchGestures: true })',
    );
    await send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: touchPts.n1Center.x, y: touchPts.n1Center.y, id: 1 }],
    });
    await send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: touchPts.n1Center.x + 20, y: touchPts.n1Center.y + 15, id: 1 }],
    });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    state = await readTw();
    assert.deepEqual(state.nodes.n1, { x: 80, y: 95 });

    // Connect n1 source anchor (now at 180, 125) to n3 target anchor (260, 250) with touch.
    await send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: 180, y: 125, id: 2 }],
    });
    await send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: touchPts.n3TargetAnchor.x, y: touchPts.n3TargetAnchor.y, id: 2 }],
    });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    state = await readTw();
    assert.equal(state.edges.length, 2);

    // Reconnect selected e1 target handle to n3 target anchor (260, 250) with pen.
    const handlePt = await evaluateBrowserScenario<{ x: number; y: number }>(
      'globalThis.__nodebraidTouchWheelSelectEdge("e1")',
    );
    await send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: handlePt.x,
      y: handlePt.y,
      pointerType: 'pen',
      buttons: 0,
    });
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: handlePt.x,
      y: handlePt.y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
      pointerType: 'pen',
    });
    await send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: touchPts.n3TargetAnchor.x,
      y: touchPts.n3TargetAnchor.y,
      button: 'left',
      buttons: 1,
      pointerType: 'pen',
    });
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: touchPts.n3TargetAnchor.x,
      y: touchPts.n3TargetAnchor.y,
      button: 'left',
      buttons: 0,
      clickCount: 1,
      pointerType: 'pen',
    });
    state = await readTw();
    assert.equal(state.edges.find((edge) => edge.id === 'e1')?.target.nodeId, 'n3');

    // 5. wheelMode: 'pan-and-pinch' pans on plain wheel (not defaultPrevented) and zooms with preventDefault on ctrlKey+wheel.
    await evaluateBrowserScenario('globalThis.__nodebraidTouchWheelSetup({ wheelMode: "pan-and-pinch" })');
    await send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: 200,
      y: 150,
      deltaX: 30,
      deltaY: 40,
      modifiers: 0,
    });
    state = await readTw();
    assert.deepEqual(state.viewport, { x: -30, y: -40, zoom: 1 });
    assert.equal(state.wheelEvents[0]?.ctrlKey, false);
    assert.equal(state.wheelEvents[0]?.defaultPrevented, false);

    // modifiers: 2 is Control in CDP Input.dispatchMouseEvent.
    await send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: 200,
      y: 150,
      deltaX: 0,
      deltaY: -50,
      modifiers: 2,
    });
    state = await readTw();
    assert.equal(state.wheelEvents[1]?.ctrlKey, true);
    assert.equal(state.wheelEvents[1]?.defaultPrevented, true);
    assert.ok(state.viewport.zoom > 1.5, `Expected ctrl+wheel zoom > 1.5, got ${state.viewport.zoom}`);

    await evaluateBrowserScenario('globalThis.__nodebraidTouchWheelTeardown()');
  });
  console.info('SVG touch pinch-zoom, single touch/pen interaction, and wheelMode pan-and-pinch passed.');

  await withRendererPageCdp(async (send) => {
    interface AutoPanBrowserState {
      readonly viewport: { x: number; y: number; zoom: number };
      readonly selection: { nodeIds: string[]; edgeIds: string[] };
      readonly mode: 'edit' | 'read-only';
      readonly nodes: Record<string, { x: number; y: number }>;
      readonly edges: { id: string; source: { nodeId: string }; target: { nodeId: string } }[];
      readonly n1DomPosition: { x: number | null; y: number | null };
      readonly marqueePresent: boolean;
      readonly connectionPreviewTarget: string | null;
      readonly connectionPreviewX2: number | null;
      readonly capturedCount: number;
      readonly diagnostics: { name: string; attributes?: Record<string, unknown> }[];
    }
    const readAutoPan = () => evaluateBrowserScenario<AutoPanBrowserState>('globalThis.__nodebraidAutoPanRead()');
    const dragMouse = async (
      start: { x: number; y: number },
      end: { x: number; y: number },
      modifiers = 0,
      release = true,
    ) => {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: start.x, y: start.y, buttons: 0, modifiers });
      await send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: start.x,
        y: start.y,
        button: 'left',
        buttons: 1,
        clickCount: 1,
        modifiers,
      });
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: end.x,
        y: end.y,
        button: 'left',
        buttons: 1,
        modifiers,
      });
      if (release) {
        await send('Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x: end.x,
          y: end.y,
          button: 'left',
          buttons: 0,
          clickCount: 1,
          modifiers,
        });
      }
    };

    let scenarioError: unknown;
    let teardownError: unknown;
    try {
      // 1. Auto-pan during node-drag: pans smoothly, preview matches commit coordinates, stops immediately on release.
      const dragPts = await evaluateBrowserScenario<{
        n1Center: { x: number; y: number };
        n1SourceAnchor: { x: number; y: number };
      }>('globalThis.__nodebraidAutoPanSetup({ autoPan: { enabled: true, edgeMargin: 40, maxSpeed: 900 } })');
      await dragMouse(dragPts.n1Center, { x: 590, y: 130 }, 0, false);
      const pannedDrag = await evaluateBrowserScenario<boolean>('globalThis.__nodebraidAutoPanWait(-60, 3000)');
      assert.equal(pannedDrag, true, 'Expected autoPan to pan viewport during node-drag.');
      const previewBeforeRelease = await readAutoPan();
      assert.ok(previewBeforeRelease.viewport.x <= -60);
      assert.ok(
        previewBeforeRelease.n1DomPosition.x !== null &&
          Math.abs(previewBeforeRelease.n1DomPosition.x - (60 + (590 - previewBeforeRelease.viewport.x - 110))) < 1e-6,
        `Expected live drag preview x to match panned world coordinate, got ${JSON.stringify(previewBeforeRelease.n1DomPosition)} at viewport ${JSON.stringify(previewBeforeRelease.viewport)}`,
      );
      await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: 590,
        y: 130,
        button: 'left',
        buttons: 0,
        clickCount: 1,
      });
      const afterDragRelease = await readAutoPan();
      const expectedCommittedX = 60 + (590 - afterDragRelease.viewport.x - 110);
      assert.ok(
        Math.abs(afterDragRelease.nodes.n1!.x - expectedCommittedX) < 1e-6,
        `Expected committed n1.x (${afterDragRelease.nodes.n1!.x}) to match panned preview (${expectedCommittedX}).`,
      );
      assert.equal(afterDragRelease.nodes.n1!.y, 100);
      assert.equal(afterDragRelease.capturedCount, 0);
      await evaluateBrowserScenario('globalThis.__nodebraidAutoPanWaitFrames(5)');
      const afterDragIdle = await readAutoPan();
      assert.deepEqual(afterDragIdle.viewport, afterDragRelease.viewport);

      // 2. Auto-pan during box-selection: expands across panned viewport without stale cancellation and selects offscreen nFar.
      await evaluateBrowserScenario(
        'globalThis.__nodebraidAutoPanSetup({ autoPan: { enabled: true, edgeMargin: 40, maxSpeed: 1000 } })',
      );
      await dragMouse({ x: 500, y: 80 }, { x: 595, y: 190 }, 0, false);
      const pannedBox = await evaluateBrowserScenario<boolean>('globalThis.__nodebraidAutoPanWait(-150, 3000)');
      assert.equal(pannedBox, true, 'Expected autoPan to pan viewport during box-selection.');
      const midBox = await readAutoPan();
      assert.equal(midBox.marqueePresent, true);
      assert.deepEqual(
        midBox.diagnostics.filter((d) => d.name === 'nodebraid.plugin.interaction.gesture.cancelled'),
        [],
      );
      await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: 595,
        y: 190,
        button: 'left',
        buttons: 0,
        clickCount: 1,
      });
      const afterBox = await readAutoPan();
      assert.deepEqual(afterBox.selection, { nodeIds: ['nFar'], edgeIds: [] });
      assert.equal(afterBox.marqueePresent, false);
      await evaluateBrowserScenario('globalThis.__nodebraidAutoPanWaitFrames(5)');
      assert.deepEqual((await readAutoPan()).viewport, afterBox.viewport);

      // 3. Auto-pan during connection pans viewport to reveal offscreen nFar, updates preview world point, and commits.
      const connPts = await evaluateBrowserScenario<typeof dragPts>(
        'globalThis.__nodebraidAutoPanSetup({ autoPan: { enabled: true, edgeMargin: 40, maxSpeed: 600 } })',
      );
      await dragMouse(connPts.n1SourceAnchor, { x: 595, y: 130 }, 0, false);
      const pannedConn = await evaluateBrowserScenario<boolean>('globalThis.__nodebraidAutoPanWait(-180, 3000)');
      assert.equal(pannedConn, true, 'Expected autoPan during connection to pan viewport.');
      const midConn = await readAutoPan();
      assert.ok(
        midConn.connectionPreviewX2 !== null &&
          Math.abs(midConn.connectionPreviewX2 - (595 - midConn.viewport.x)) < 1e-6,
        `Expected connection preview x2 (${midConn.connectionPreviewX2}) to track panned world point (${595 - midConn.viewport.x}).`,
      );
      // Move pointer out of edge margin to stop auto-pan before aiming at nFar's exact screen anchor.
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: 300,
        y: 130,
        button: 'left',
        buttons: 1,
      });
      const settledConn = await readAutoPan();
      const farTargetScreenX = 700 + settledConn.viewport.x;
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: farTargetScreenX,
        y: 130,
        button: 'left',
        buttons: 1,
      });
      const aimedConn = await readAutoPan();
      assert.equal(aimedConn.connectionPreviewTarget, 'valid');
      await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: farTargetScreenX,
        y: 130,
        button: 'left',
        buttons: 0,
        clickCount: 1,
      });
      const afterConn = await readAutoPan();
      assert.equal(
        afterConn.edges.some((edge) => edge.source.nodeId === 'n1' && edge.target.nodeId === 'nFar'),
        true,
      );
      await evaluateBrowserScenario('globalThis.__nodebraidAutoPanWaitFrames(5)');
      assert.deepEqual((await readAutoPan()).viewport, afterConn.viewport);

      // Escape stops auto-pan immediately.
      const escPts = await evaluateBrowserScenario<typeof dragPts>(
        'globalThis.__nodebraidAutoPanSetup({ autoPan: { enabled: true, edgeMargin: 40, maxSpeed: 900 } })',
      );
      await dragMouse(escPts.n1Center, { x: 595, y: 130 }, 0, false);
      assert.equal(await evaluateBrowserScenario<boolean>('globalThis.__nodebraidAutoPanWait(-30, 3000)'), true);
      await send('Input.dispatchKeyEvent', {
        type: 'rawKeyDown',
        key: 'Escape',
        code: 'Escape',
        windowsVirtualKeyCode: 27,
      });
      await send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'Escape',
        code: 'Escape',
        windowsVirtualKeyCode: 27,
      });
      await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: 595,
        y: 130,
        button: 'left',
        buttons: 0,
        clickCount: 1,
      });
      const afterEsc = await readAutoPan();
      assert.equal(afterEsc.capturedCount, 0);
      assert.deepEqual(afterEsc.nodes.n1, { x: 60, y: 100 });
      await evaluateBrowserScenario('globalThis.__nodebraidAutoPanWaitFrames(5)');
      assert.deepEqual((await readAutoPan()).viewport, afterEsc.viewport);

      // Read-only mode switch stops auto-pan immediately.
      const roPts = await evaluateBrowserScenario<typeof dragPts>(
        'globalThis.__nodebraidAutoPanSetup({ autoPan: { enabled: true, edgeMargin: 40, maxSpeed: 900 } })',
      );
      await dragMouse(roPts.n1Center, { x: 595, y: 130 }, 0, false);
      assert.equal(await evaluateBrowserScenario<boolean>('globalThis.__nodebraidAutoPanWait(-30, 3000)'), true);
      await evaluateBrowserScenario('globalThis.__nodebraidAutoPanSetMode("read-only")');
      await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: 595,
        y: 130,
        button: 'left',
        buttons: 0,
        clickCount: 1,
      });
      const afterRo = await readAutoPan();
      assert.equal(afterRo.mode, 'read-only');
      assert.equal(afterRo.capturedCount, 0);
      assert.deepEqual(afterRo.nodes.n1, { x: 60, y: 100 });
      await evaluateBrowserScenario('globalThis.__nodebraidAutoPanWaitFrames(5)');
      assert.deepEqual((await readAutoPan()).viewport, afterRo.viewport);

      // 4. Node drag Shift axis lock & mid-drag live toggle with off-grid gridSnap (zero drift on locked axis).
      const lockPts = await evaluateBrowserScenario<typeof dragPts>(
        'globalThis.__nodebraidAutoPanSetup({ gridSnap: { enabled: true, step: 16 }, offGridN1: true })',
      );
      // n1 starts at (63, 103), center at (113, 133). Drag (+80, +30) -> raw (143, 133) -> snapped free (144, 128).
      await dragMouse(lockPts.n1Center, { x: 193, y: 163 }, 0, false);
      assert.deepEqual((await readAutoPan()).n1DomPosition, { x: 144, y: 128 });
      // Press ShiftLeft mid-drag without moving pointer -> locks Y to exact 103, X stays snapped 144!
      await send('Input.dispatchKeyEvent', {
        type: 'rawKeyDown',
        key: 'Shift',
        code: 'ShiftLeft',
        modifiers: 8,
        windowsVirtualKeyCode: 16,
      });
      assert.deepEqual((await readAutoPan()).n1DomPosition, { x: 144, y: 103 });
      // Release ShiftLeft mid-drag without moving pointer -> immediately restores free 2D (144, 128)!
      await send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'Shift',
        code: 'ShiftLeft',
        modifiers: 0,
        windowsVirtualKeyCode: 16,
      });
      assert.deepEqual((await readAutoPan()).n1DomPosition, { x: 144, y: 128 });
      // Press ShiftRight mid-drag -> re-locks Y to exact 103, then release mouse -> commits (144, 103).
      await send('Input.dispatchKeyEvent', {
        type: 'rawKeyDown',
        key: 'Shift',
        code: 'ShiftRight',
        modifiers: 8,
        windowsVirtualKeyCode: 16,
      });
      await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: 193,
        y: 163,
        button: 'left',
        buttons: 0,
        clickCount: 1,
        modifiers: 8,
      });
      await send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'Shift',
        code: 'ShiftRight',
        modifiers: 0,
        windowsVirtualKeyCode: 16,
      });
      assert.deepEqual((await readAutoPan()).nodes.n1, { x: 144, y: 103 });

      // 5. Box selection modes (default ADR-0071 parity, contain, directional, and includeEdges + additive Shift).
      await evaluateBrowserScenario('globalThis.__nodebraidAutoPanSetup({})');
      await dragMouse({ x: 120, y: 80 }, { x: 260, y: 170 });
      assert.deepEqual((await readAutoPan()).selection, { nodeIds: ['n1', 'n2'], edgeIds: [] });

      await evaluateBrowserScenario('globalThis.__nodebraidAutoPanSetup({ boxSelection: { mode: "contain" } })');
      await dragMouse({ x: 50, y: 90 }, { x: 260, y: 170 });
      assert.deepEqual((await readAutoPan()).selection, { nodeIds: ['n1'], edgeIds: [] });

      await evaluateBrowserScenario(
        'globalThis.__nodebraidAutoPanSetup({ boxSelection: { mode: "directional", includeEdges: true } })',
      );
      // Left-to-right (contain): encloses n1 only (n2 partially overlapped, e12 extends to n2 center at x=290).
      await dragMouse({ x: 50, y: 90 }, { x: 260, y: 170 });
      assert.deepEqual((await readAutoPan()).selection, { nodeIds: ['n1'], edgeIds: [] });
      // Right-to-left (intersect): crosses e23 waypoint (400, 200) only.
      await dragMouse({ x: 420, y: 185 }, { x: 380, y: 215 });
      assert.deepEqual((await readAutoPan()).selection, { nodeIds: [], edgeIds: ['e23'] });
      // Additive Shift right-to-left (intersect): crosses e12 midpoint (200, 130) -> merges canonically ['e12', 'e23'].
      await dragMouse({ x: 220, y: 120 }, { x: 180, y: 145 }, 8);
      assert.deepEqual((await readAutoPan()).selection, { nodeIds: [], edgeIds: ['e12', 'e23'] });
    } catch (error) {
      scenarioError = error;
    } finally {
      try {
        await evaluateBrowserScenario('globalThis.__nodebraidAutoPanTeardown()');
      } catch (error) {
        teardownError = error;
      }
    }
    if (scenarioError !== undefined) throw scenarioError;
    if (teardownError !== undefined) throw teardownError;
  });
  console.info('SVG auto-pan, Shift axis lock, and advanced box-selection modes passed.');
  const declaredGeometry = await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgDeclaredGeometryTracer()');
  assert.deepEqual(declaredGeometry, { x: '80', y: '90', baselineUnchanged: true });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgNodeDragConnectionTargets()', {
    anchorsDuringDrag: {
      sourceCx: '150',
      sourceCy: '100',
      targetCx: '70',
      targetCy: '100',
      hitDraggedSourceType: 'connection-anchor',
    },
    anchorsAfterCompatibleCommit: {
      nodeAX: '70',
      sourceCx: '150',
      sourceCy: '100',
    },
    anchorsAfterClear: {
      sourceCx: '100',
      sourceCy: '50',
      targetCx: '20',
      targetCy: '50',
    },
    portsDuringDrag: {
      edgeX1: '150',
      edgeY1: '100',
      portCx: '150',
      portCy: '100',
      hitDraggedPortId: 'out',
    },
    portsAfterClear: {
      portCx: '100',
      portCy: '50',
    },
    rollbackRestoredAnchor: {
      threwInjectedError: true,
      anchorCxBeforeThrow: '170',
      sourceCx: '100',
      sourceCy: '50',
      nodeAX: '20',
    },
  });
  console.info('SVG node-drag connection targets without edges config: anchors, ports, commit and rollback passed.');

  const geometryValues = await evaluateBrowserScenario<{
    controls: number;
    passed: number;
    results: { id: string; passed: boolean; error?: string }[];
  }>('globalThis.__nodebraidRendererSvgGeometryValueCases()');
  assert.equal(geometryValues.controls, 214);
  assert.equal(
    geometryValues.passed,
    geometryValues.controls,
    JSON.stringify(geometryValues.results.filter((result) => !result.passed)),
  );
  console.info('SVG Interaction Geometry capture: 214 public browser cases passed.');
  let nativePolicyCases = 0;
  await withRendererPageCdp(async (send) => {
    for (const family of ['pointer', 'wheel', 'keyboard', 'contextMenu'] as const) {
      for (const flag of ['preventDefault', 'stopPropagation'] as const) {
        for (const mode of ['first-true', 'first-false', 'first-absent'] as const) {
          for (const kind of ['own', 'inherited', 'non-enumerable'] as const) {
            const point = await evaluateBrowserScenario<{ x: number; y: number }>(
              'globalThis.__nodebraidPolicySetup(' +
                JSON.stringify(family) +
                ',' +
                JSON.stringify(flag) +
                ',' +
                JSON.stringify(mode) +
                ',' +
                JSON.stringify(kind) +
                ')',
            );
            if (family === 'wheel') {
              await send('Input.dispatchMouseEvent', {
                type: 'mouseWheel',
                x: point.x,
                y: point.y,
                deltaX: 0,
                deltaY: 40,
              });
            } else if (family === 'keyboard') {
              await send('Input.dispatchKeyEvent', {
                type: 'keyDown',
                key: 'a',
                code: 'KeyA',
                windowsVirtualKeyCode: 65,
                nativeVirtualKeyCode: 65,
                text: 'a',
              });
              await send('Input.dispatchKeyEvent', {
                type: 'keyUp',
                key: 'a',
                code: 'KeyA',
                windowsVirtualKeyCode: 65,
                nativeVirtualKeyCode: 65,
              });
            } else {
              const button = family === 'contextMenu' ? 'right' : 'left';
              await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, buttons: 0 });
              await send('Input.dispatchMouseEvent', {
                type: 'mousePressed',
                x: point.x,
                y: point.y,
                button,
                buttons: family === 'contextMenu' ? 2 : 1,
                clickCount: 1,
              });
              await send('Input.dispatchMouseEvent', {
                type: 'mouseReleased',
                x: point.x,
                y: point.y,
                button,
                buttons: 0,
                clickCount: 1,
              });
            }
            const result = await evaluateBrowserScenario('globalThis.__nodebraidPolicyRead()');
            if (family === 'contextMenu') {
              await send('Input.dispatchKeyEvent', {
                type: 'keyDown',
                key: 'Escape',
                code: 'Escape',
                windowsVirtualKeyCode: 27,
              });
              await send('Input.dispatchKeyEvent', {
                type: 'keyUp',
                key: 'Escape',
                code: 'Escape',
                windowsVirtualKeyCode: 27,
              });
            }
            await evaluateBrowserScenario('globalThis.__nodebraidPolicyCleanup()');
            const value = mode === 'first-true';
            assert.deepEqual(result, {
              case: [family, flag, mode, kind].join(':'),
              reads: 1,
              receiverCorrect: true,
              targetEvent: {
                isTrusted: true,
                defaultPrevented: flag === 'preventDefault' && value,
                cancelBubble: flag === 'stopPropagation' && value,
              },
              bubbled: flag === 'stopPropagation' && value ? 0 : 1,
              semanticInputs: 1,
            });
            nativePolicyCases += 1;
          }
        }
      }
    }
  });
  let policyFailureCases = 0;
  for (const family of ['pointer', 'wheel', 'keyboard', 'contextMenu'] as const) {
    for (const flag of ['preventDefault', 'stopPropagation'] as const) {
      for (const scenario of [
        'invalid-null',
        'invalid-number',
        'invalid-string',
        ...Array.from({ length: 6 }, (_, index) => 'throw-' + index),
      ]) {
        const throws = scenario.startsWith('throw-');
        const result = await evaluateBrowserScenario(
          'globalThis.__nodebraidPolicyFailure(' +
            JSON.stringify(family) +
            ',' +
            JSON.stringify(flag) +
            ',' +
            JSON.stringify(scenario) +
            ')',
        );
        assert.deepEqual(result, {
          case: [family, flag, scenario].join(':'),
          reads: 1,
          receiverCorrect: true,
          laterFlagReads: 0,
          code: throws ? null : 'INVALID_CONFIG',
          field: throws ? null : family + '.' + flag,
          originalError: throws,
          targetUnchanged: true,
          reusable: true,
        });
        policyFailureCases += 1;
      }
    }
  }
  assert.equal(nativePolicyCases, 72);
  assert.equal(policyFailureCases, 72);
  console.log('SVG DOM policy capture: 72 trusted native and 72 constructor failure cases passed.');
  let toleranceCases = 0;
  for (const field of ['edgeHitTolerance', 'connectionAnchorHitTolerance'] as const) {
    for (const kind of ['own', 'inherited', 'non-enumerable'] as const) {
      for (const scenario of ['infinite', 'nan', 'negative', 'absent', 'zero', 'six'] as const) {
        const invalid = ['infinite', 'nan', 'negative'].includes(scenario);
        const hitTypes = invalid
          ? []
          : scenario === 'zero'
            ? ['canvas', 'canvas']
            : field === 'edgeHitTolerance'
              ? scenario === 'six'
                ? ['edge', 'edge']
                : ['edge', 'canvas']
              : scenario === 'six'
                ? ['connection-anchor', 'canvas']
                : ['connection-anchor', 'connection-anchor'];
        await assertBrowserScenario(
          `globalThis.__nodebraidRendererSvgToleranceCapture(${JSON.stringify(field)}, ${JSON.stringify(kind)}, ${JSON.stringify(scenario)})`,
          {
            case: [field, kind, scenario].join(':'),
            code: invalid ? 'INVALID_CONFIG' : null,
            reads: 1,
            receiverCorrect: true,
            targetUnchanged: invalid,
            originalError: false,
            reusable: true,
            hitTypes,
          },
        );
        toleranceCases += 1;
      }
    }
    for (let index = 0; index < 6; index += 1) {
      const scenario = `throw-${index}`;
      await assertBrowserScenario(
        `globalThis.__nodebraidRendererSvgToleranceCapture(${JSON.stringify(field)}, 'own', ${JSON.stringify(scenario)})`,
        {
          case: [field, 'own', scenario].join(':'),
          code: null,
          reads: 1,
          receiverCorrect: true,
          targetUnchanged: true,
          originalError: true,
          reusable: true,
          hitTypes: [],
        },
      );
      toleranceCases += 1;
    }
  }
  assert.equal(toleranceCases, 48);
  console.log('SVG tolerance capture: 48 public browser cases passed.');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket01()', {
    callerContentPreserved: true,
    targetChildOrder: ['defs', 'g'],
    projectionClass: 'nodebraid-renderer-svg',
    layerClasses: [
      'nodebraid-renderer-svg__edges',
      'nodebraid-renderer-svg__nodes',
      'nodebraid-renderer-svg__interaction',
    ],
    node: {
      tagName: 'rect',
      id: 'node-a',
      x: '10',
      y: '20',
      width: '80',
      height: '40',
    },
  });
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgConnectionAnchors()', {
    layerClasses: [
      'nodebraid-renderer-svg__edges',
      'nodebraid-renderer-svg__nodes',
      'nodebraid-renderer-svg__interaction',
    ],
    anchors: [
      { nodeId: 'anchor-node', role: 'target', cx: '20', cy: '50' },
      { nodeId: 'anchor-node', role: 'source', cx: '100', cy: '50' },
    ],
    sourceHit: {
      type: 'connection-anchor',
      nodeId: 'anchor-node',
      role: 'source',
      worldPoint: { x: 100, y: 50 },
    },
  });
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgConnectionProjectionRollback()', {
    sameErrorIdentity: true,
    receivedName: 'Error',
    receivedMessage: 'injected Connection Preview update failure',
    aggregateErrorCount: 0,
    x2: '150',
    y2: '140',
  });
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgConnectionProjectionEvidence()', {
    copiedX2: '150',
    baselineError: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INTERACTION_OUT_OF_SYNC',
      details: { issue: 'CONNECTION_ANCHOR_UNAVAILABLE' },
    },
  });
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgConnectionAnchorLinearCommit()', {
    boundedIdentityReads: true,
    anchorCount: 200,
    edgeCount: 1,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionProjectionFirstNode()', {
    previewPosition: { x: '80', y: '90' },
    documentPosition: { x: 10, y: 20 },
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionProjectionClear()', {
    previewX: '80',
    restoredX: '10',
    preservedNodeIdentity: true,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionProjectionReplacement()', {
    afterNodeReplacement: {
      nodeAX: '10',
      nodeBX: '260',
      formerNodeAHit: { type: 'canvas', worldPoint: { x: 100, y: 100 } },
    },
    afterViewportReplacement: {
      nodeAX: '10',
      nodeBX: '200',
      transform: 'matrix(2 0 0 2 40 50)',
    },
    afterNodeFromViewport: {
      nodeAX: '90',
      nodeBX: '200',
      transform: 'matrix(2 0 0 2 10 20)',
    },
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionProjectionReset()', {
    nodeX: '30',
    stableHit: {
      type: 'node',
      nodeId: 'reset-interaction-node',
      worldPoint: { x: 40, y: 30 },
    },
    formerPreviewHit: { type: 'canvas', worldPoint: { x: 100, y: 100 } },
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionProjectionEdge()', {
    sourceX: '120',
    sourceY: '110',
    targetX: '240',
    targetY: '120',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgViewportInteractionProjection()', {
    previewTransform: 'matrix(2 0 0 2 40 50)',
    sessionViewport: { x: 10, y: 20, zoom: 2 },
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgViewportInteractionInvalidation()', {
    transform: 'matrix(2 0 0 2 200 100)',
    hit: { type: 'canvas', worldPoint: { x: 0, y: 0 } },
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionProjectionHit()', {
    hit: { type: 'node', nodeId: 'interaction-hit-node', worldPoint: { x: 100, y: 100 } },
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionProjectionIsolation()', {
    nodeX: '80',
    hit: { type: 'node', nodeId: 'interaction-isolation-node', worldPoint: { x: 100, y: 100 } },
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionProjectionBaselineMismatch()', {
    error: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INTERACTION_OUT_OF_SYNC',
      details: { issue: 'NODE_POSITION_MISMATCH' },
    },
    projectionUnchanged: true,
    nodeX: '10',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionProjectionDuplicateNode()', {
    error: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_INTERACTION_PROJECTION',
      details: { issue: 'DUPLICATE_NODE' },
    },
    projectionUnchanged: true,
    nodeX: '10',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionProjectionInvalidPosition()', {
    error: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_INTERACTION_PROJECTION',
      details: { issue: 'INVALID_NODE_POSITION', field: 'position.x' },
    },
    projectionUnchanged: true,
    nodeX: '10',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionProjectionOrder()', {
    error: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_INTERACTION_PROJECTION',
      details: { issue: 'NON_CANONICAL_NODE_ORDER' },
    },
    projectionUnchanged: true,
    nodeX: '10',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionProjectionEmpty()', {
    error: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_INTERACTION_PROJECTION',
      details: { issue: 'EMPTY_NODE_DRAG' },
    },
    projectionUnchanged: true,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionProjectionUnknownType()', {
    error: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_INTERACTION_PROJECTION',
      details: { issue: 'INVALID_PROJECTION_TYPE' },
    },
    projectionUnchanged: true,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionProjectionInvalidViewport()', {
    error: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_INTERACTION_PROJECTION',
      details: { issue: 'INVALID_VIEWPORT', field: 'viewport.x' },
    },
    projectionUnchanged: true,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionProjectionInvalidBoxSelection()', {
    error: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_INTERACTION_PROJECTION',
      details: { issue: 'INVALID_BOX_SELECTION_RECT', field: 'rect.width' },
    },
    projectionUnchanged: true,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionProjectionMalformedShape()', {
    errors: [
      {
        name: 'RendererError',
        domain: 'renderer',
        code: 'INVALID_INTERACTION_PROJECTION',
        details: { issue: 'INVALID_PROJECTION_STRUCTURE', field: 'nodes' },
      },
      {
        name: 'RendererError',
        domain: 'renderer',
        code: 'INVALID_INTERACTION_PROJECTION',
        details: { issue: 'INVALID_PROJECTION_STRUCTURE', field: 'nodes[0].nodeId' },
      },
      {
        name: 'RendererError',
        domain: 'renderer',
        code: 'INVALID_INTERACTION_PROJECTION',
        details: { issue: 'INVALID_PROJECTION_STRUCTURE', field: 'nodes[0].nodeId' },
      },
      {
        name: 'RendererError',
        domain: 'renderer',
        code: 'INVALID_INTERACTION_PROJECTION',
        details: { issue: 'INVALID_PROJECTION_STRUCTURE', field: 'baseViewport' },
      },
    ],
    nodeX: '30',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionProjectionRollback()', {
    sameErrorIdentity: true,
    rollbackX: '80',
    rollbackTransform: 'matrix(2 0 0 2 10 20)',
    hit: {
      type: 'node',
      nodeId: 'interaction-rollback-node',
      worldPoint: { x: 80, y: 90 },
    },
    clearedX: '10',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgRuntimeInteractionProjection()', {
    previewX: '80',
    restoredX: '10',
  });

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetupSelectionInteraction()');
  await runAgentBrowser(['click', '[data-nodebraid-node-id="selection-node"]']);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadSelectionInteraction()', {
    nodeIds: ['selection-node'],
    edgeIds: [],
  });
  await runAgentBrowser(['click', '[data-nodebraid-edge-id="selection-edge"]']);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadSelectionInteraction()', {
    nodeIds: [],
    edgeIds: ['selection-edge'],
  });
  await runAgentBrowser(['click', '#selection-interaction-target']);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadSelectionInteraction()', {
    nodeIds: [],
    edgeIds: [],
  });
  await runAgentBrowser(['click', '[data-nodebraid-node-id="selection-node"]']);
  await dispatchShiftClick(340, 120);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadSelectionInteraction()', {
    nodeIds: ['selection-node', 'selection-target-node'],
    edgeIds: [],
  });
  await dispatchMouseDown(160, 120);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadSelectionInteraction()', {
    nodeIds: ['selection-node', 'selection-target-node'],
    edgeIds: [],
  });
  await dispatchMouseUp(160, 120);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadSelectionInteraction()', {
    nodeIds: ['selection-node'],
    edgeIds: [],
  });
  await dispatchShiftClick(250, 120);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadSelectionInteraction()', {
    nodeIds: ['selection-node'],
    edgeIds: ['selection-edge'],
  });
  await dispatchShiftClick(200, 150);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadSelectionInteraction()', {
    nodeIds: ['selection-node'],
    edgeIds: ['selection-edge'],
  });
  await dispatchMouseDown(40, 40);
  await dispatchMouseMove(390, 160);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction()', {
    revision: 1,
    selection: { nodeIds: ['selection-node'], edgeIds: ['selection-edge'] },
    marquee: { x: '40', y: '40', width: '350', height: '120' },
  });
  await dispatchMouseUp(390, 160);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction()', {
    revision: 1,
    selection: { nodeIds: ['selection-node', 'selection-target-node'], edgeIds: [] },
    marquee: null,
  });
  const controlModifier = 2;
  const metaModifier = 4;
  for (const modifiers of [controlModifier, metaModifier]) {
    await dispatchMouseDown(20, 280);
    await dispatchMouseUp(20, 280);
    await dispatchMouseDown(160, 120);
    await dispatchMouseUp(160, 120);
    await dispatchModifiedMouseDrag(390, 160, 280, 80, modifiers);
    await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction()', {
      revision: 1,
      selection: { nodeIds: ['selection-node', 'selection-target-node'], edgeIds: [] },
      marquee: null,
    });
  }
  await dispatchMouseDown(20, 280);
  await dispatchMouseUp(20, 280);
  await dispatchMouseDown(40, 40);
  await dispatchMouseMove(200, 80);
  await dispatchMouseUp(390, 160);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction()', {
    revision: 1,
    selection: { nodeIds: ['selection-node', 'selection-target-node'], edgeIds: [] },
    marquee: null,
  });
  await dispatchMouseDown(20, 280);
  await dispatchMouseMove(22, 282);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction()', {
    revision: 1,
    selection: { nodeIds: ['selection-node', 'selection-target-node'], edgeIds: [] },
    marquee: null,
  });
  await dispatchSelectionPointerCancel(22, 282);
  await dispatchMouseDown(20, 120);
  await dispatchMouseMove(200, 120);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction()', {
    revision: 1,
    selection: { nodeIds: ['selection-node', 'selection-target-node'], edgeIds: [] },
    marquee: { x: '20', y: '120', width: '180', height: '0' },
  });
  await dispatchMouseUp(200, 120);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction()', {
    revision: 1,
    selection: { nodeIds: ['selection-node'], edgeIds: [] },
    marquee: null,
  });
  await dispatchMouseDown(160, 120);
  await dispatchMouseUp(160, 120);
  await dispatchShiftClick(340, 120);
  await dispatchMouseDown(40, 40);
  await dispatchMouseMove(250, 160);
  await dispatchSelectionEscape();
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction()', {
    revision: 1,
    selection: { nodeIds: ['selection-node', 'selection-target-node'], edgeIds: [] },
    marquee: null,
  });
  await dispatchMouseUp(250, 160);
  await dispatchMouseDown(40, 40);
  await dispatchMouseMove(250, 160);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetSelectionViewport(50, 20, 2)');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction()', {
    revision: 1,
    selection: { nodeIds: ['selection-node', 'selection-target-node'], edgeIds: [] },
    marquee: null,
  });
  await dispatchMouseUp(250, 160);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetSelectionViewport(0, 0, 1)');
  await dispatchMouseDown(20, 280);
  await dispatchMouseUp(20, 280);
  await dispatchMouseDown(160, 120);
  await dispatchMouseUp(160, 120);
  const shiftModifier = 8;
  await dispatchModifiedMouseDown(390, 160, shiftModifier);
  await dispatchModifiedMouseMove(280, 80, shiftModifier);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction()', {
    revision: 1,
    selection: { nodeIds: ['selection-node'], edgeIds: [] },
    marquee: { x: '280', y: '80', width: '110', height: '80' },
  });
  await dispatchModifiedMouseUp(280, 80, shiftModifier);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction()', {
    revision: 1,
    selection: { nodeIds: ['selection-node', 'selection-target-node'], edgeIds: [] },
    marquee: null,
  });
  await dispatchMouseDown(20, 280);
  await dispatchMouseUp(20, 280);
  await dispatchMouseDown(40, 40);
  await dispatchMouseMove(250, 160);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgMoveSelectionTarget(220, 100)');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction()', {
    revision: 2,
    selection: { nodeIds: [], edgeIds: [] },
    marquee: { x: '40', y: '40', width: '210', height: '120' },
  });
  await dispatchMouseUp(250, 160);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction()', {
    revision: 2,
    selection: { nodeIds: ['selection-node', 'selection-target-node'], edgeIds: [] },
    marquee: null,
  });
  await dispatchMouseDown(40, 40);
  await dispatchMouseMove(400, 160);
  await evaluateBrowserScenario(`globalThis.__nodebraidRendererSvgDeleteSelectionNode('selection-node')`);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction()', {
    revision: 3,
    selection: { nodeIds: ['selection-target-node'], edgeIds: [] },
    marquee: { x: '40', y: '40', width: '360', height: '120' },
  });
  await dispatchMouseUp(400, 160);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction()', {
    revision: 3,
    selection: { nodeIds: ['selection-target-node'], edgeIds: [] },
    marquee: null,
  });
  await dispatchMouseDown(40, 40);
  await dispatchMouseMove(400, 200);
  await dispatchSelectionPointerCancel(400, 200);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction()', {
    revision: 3,
    selection: { nodeIds: ['selection-target-node'], edgeIds: [] },
    marquee: null,
  });
  await dispatchMouseUp(400, 200);
  await dispatchMouseDown(40, 40);
  await dispatchMouseMove(400, 200);
  await releaseSelectionPointerCapture();
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction()', {
    revision: 3,
    selection: { nodeIds: ['selection-target-node'], edgeIds: [] },
    marquee: null,
  });
  await dispatchMouseUp(400, 200);
  await dispatchMouseDown(40, 40);
  await dispatchMouseMove(400, 200);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgDisposeSelectionInteraction()', {
    installationStatus: 'disposed',
    rootPresent: true,
    marqueePresent: false,
    pointerCaptured: false,
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTeardownSelectionInteraction()');

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetupSelectionInteraction()');
  await dispatchMouseDown(40, 40);
  await dispatchMouseMove(390, 160);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgLoseSelectionRenderer()', {
    installationStatus: 'pending',
    rootPresent: false,
    marqueePresent: false,
    pointerCaptured: false,
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTeardownSelectionInteraction()');

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetupNodeDragInteraction()');
  await dispatchMouseDown(160, 120);
  await dispatchMouseMove(200, 160);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadNodeDragInteraction()', {
    previewPosition: { x: '160', y: '140' },
    documentPosition: { x: 120, y: 100 },
  });
  await dispatchMouseUp(200, 160);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadNodeDragInteraction()', {
    previewPosition: { x: '160', y: '140' },
    documentPosition: { x: 160, y: 140 },
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgUndoNodeDragInteraction()');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadNodeDragInteraction()', {
    previewPosition: { x: '120', y: '100' },
    documentPosition: { x: 120, y: 100 },
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgRedoNodeDragInteraction()');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadNodeDragInteraction()', {
    previewPosition: { x: '160', y: '140' },
    documentPosition: { x: 160, y: 140 },
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgPrepareMultiNodeDragInteraction()');
  await dispatchMouseDown(200, 160);
  await dispatchMouseMove(240, 200);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadMultiNodeDragInteraction()', {
    previewPositions: [
      { id: 'drag-node', x: '200', y: '180' },
      { id: 'drag-node-b', x: '340', y: '140' },
    ],
    documentPositions: [
      { id: 'drag-node', x: 160, y: 140 },
      { id: 'drag-node-b', x: 300, y: 100 },
    ],
  });
  await dispatchMouseUp(240, 200);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadMultiNodeDragInteraction()', {
    previewPositions: [
      { id: 'drag-node', x: '200', y: '180' },
      { id: 'drag-node-b', x: '340', y: '140' },
    ],
    documentPositions: [
      { id: 'drag-node', x: 200, y: 180 },
      { id: 'drag-node-b', x: 340, y: 140 },
    ],
  });
  await dispatchMouseDown(240, 200);
  await dispatchMouseMove(280, 240);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgUpdateNodeDragDataExternally()');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadCompatibleNodeDragInteraction()', {
    previewNode: { x: '240', y: '220', width: '100', height: '60' },
    documentNode: {
      position: { x: 200, y: 180 },
      size: { width: 100, height: 60 },
      data: { label: 'updated' },
    },
  });
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadNodeDragInteractionEvents()', []);
  await dispatchMouseUp(280, 240);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadCompatibleNodeDragInteraction()', {
    previewNode: { x: '240', y: '220', width: '100', height: '60' },
    documentNode: {
      position: { x: 240, y: 220 },
      size: { width: 100, height: 60 },
      data: { label: 'updated' },
    },
  });
  await dispatchMouseDown(280, 240);
  await dispatchMouseMove(320, 280);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgMoveNodeDragExternally()');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadNodeDragInteractionEvents()', [
    {
      name: 'nodebraid.plugin.interaction.gesture.cancelled',
      level: 'info',
      attributes: { gestureType: 'node-drag', reason: 'stale' },
    },
  ]);
  await dispatchMouseUp(280, 240);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadMultiNodeDragInteraction()', {
    previewPositions: [
      { id: 'drag-node', x: '260', y: '180' },
      { id: 'drag-node-b', x: '380', y: '180' },
    ],
    documentPositions: [
      { id: 'drag-node', x: 260, y: 180 },
      { id: 'drag-node-b', x: 380, y: 180 },
    ],
  });
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadNodeDragInteractionEvents()', [
    {
      name: 'nodebraid.plugin.interaction.gesture.cancelled',
      level: 'info',
      attributes: { gestureType: 'node-drag', reason: 'stale' },
    },
  ]);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTeardownNodeDragInteraction()');

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetupConnectionInteraction()');
  await dispatchMouseDown(120, 120);
  await dispatchMouseMove(180, 160);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 1,
    edgeIds: [],
    preview: { x1: '120', y1: '120', x2: '180', y2: '160', target: 'none' },
  });
  await dispatchMouseMove(240, 120);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 1,
    edgeIds: [],
    preview: { x1: '120', y1: '120', x2: '240', y2: '120', target: 'valid' },
  });
  await dispatchMouseUp(240, 120);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 2,
    edgeIds: ['connected-edge'],
    preview: null,
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgUndoConnectionInteraction()');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 3,
    edgeIds: [],
    preview: null,
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgRedoConnectionInteraction()');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 4,
    edgeIds: ['connected-edge'],
    preview: null,
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTeardownConnectionInteraction()');

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetupConnectionInteraction(true, true)');
  await dispatchMouseDown(120, 120);
  await dispatchMouseMove(240, 120);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 1,
    edgeIds: [],
    preview: { x1: '120', y1: '120', x2: '240', y2: '120', target: 'valid' },
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgRemoveConnectionTargetPort()');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 1,
    edgeIds: [],
    preview: { x1: '120', y1: '120', x2: '240', y2: '120', target: 'none' },
  });
  await dispatchMouseUp(180, 160);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 1,
    edgeIds: [],
    preview: null,
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTeardownConnectionInteraction()');

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetupConnectionInteraction()');
  await dispatchMouseDown(120, 120);
  await dispatchMouseMove(40, 120);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 1,
    edgeIds: [],
    preview: { x1: '120', y1: '120', x2: '40', y2: '120', target: 'invalid' },
  });
  await dispatchConnectionEscape();
  await dispatchMouseUp(40, 120);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTeardownConnectionInteraction()');

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetupConnectionInteraction()');
  await dispatchMouseDown(120, 120);
  await dispatchMouseMove(180, 160);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgUpdateConnectionGeometry()');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 2,
    edgeIds: [],
    preview: { x1: '160', y1: '150', x2: '180', y2: '160', target: 'none' },
  });
  await dispatchConnectionEscape();
  await dispatchMouseUp(180, 160);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTeardownConnectionInteraction()');

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetupConnectionInteraction(false)');
  await dispatchMouseDown(120, 120);
  await dispatchMouseUp(120, 120);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionSelection()', ['connection-source']);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTeardownConnectionInteraction()');

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetupConnectionInteraction()');
  await dispatchShiftClick(120, 120);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionSelection()', ['connection-source']);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 1,
    edgeIds: [],
    preview: null,
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTeardownConnectionInteraction()');

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetupConnectionInteraction()');
  await dispatchConnectionKey('keydown', ' ', 'Space');
  await dispatchMouseDown(120, 120);
  await dispatchMouseMove(180, 160);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 1,
    edgeIds: [],
    preview: null,
  });
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionViewport()', { x: 0, y: 0, zoom: 1 });
  await dispatchMouseUp(180, 160);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionViewport()', { x: 60, y: 40, zoom: 1 });
  await dispatchConnectionKey('keyup', ' ', 'Space');
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTeardownConnectionInteraction()');

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetupConnectionInteraction()');
  await dispatchMiddleDown(120, 120);
  await dispatchMiddleMove(180, 160);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 1,
    edgeIds: [],
    preview: null,
  });
  await dispatchMiddleUp(180, 160);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionViewport()', { x: 60, y: 40, zoom: 1 });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTeardownConnectionInteraction()');

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetupConnectionInteraction()');
  await dispatchConnectionPointer('pointerdown', 77, 'pen', 120, 120);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 1,
    edgeIds: [],
    preview: null,
  });
  await dispatchConnectionPointer('pointerup', 77, 'pen', 120, 120);
  await dispatchConnectionPointer('pointerdown', 78, 'touch', 120, 120);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 1,
    edgeIds: [],
    preview: null,
  });
  await dispatchConnectionPointer('pointerup', 78, 'touch', 120, 120);
  await dispatchMouseDown(120, 120);
  await dispatchMouseMove(180, 160);
  await dispatchConnectionPointer('pointercancel', 1, 'mouse', 180, 160);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 1,
    edgeIds: [],
    preview: null,
  });
  await dispatchMouseDown(120, 120);
  await dispatchMouseMove(180, 160);
  await dispatchConnectionLostCapture(1, 180, 160);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 1,
    edgeIds: [],
    preview: null,
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTeardownConnectionInteraction()');

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetupConnectionInteraction()');
  await dispatchMouseDown(120, 120);
  await dispatchMouseMove(240, 120);
  await dispatchConnectionEscape();
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 1,
    edgeIds: [],
    preview: null,
  });
  await dispatchMouseUp(240, 120);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTeardownConnectionInteraction()');

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetupConnectionInteraction()');
  await dispatchMouseDown(120, 120);
  await dispatchMouseMove(240, 120);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgDeleteConnectionTarget()');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 2,
    edgeIds: [],
    preview: { x1: '120', y1: '120', x2: '240', y2: '120', target: 'none' },
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgDeleteConnectionSource()');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadConnectionInteraction()', {
    revision: 3,
    edgeIds: [],
    preview: null,
  });
  await dispatchMouseUp(240, 120);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTeardownConnectionInteraction()');

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetupViewportPanInteraction()');
  await dispatchMiddleDown(50, 200);
  await dispatchMiddleMove(100, 250);
  await dispatchWheel(100, 250, 100);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(1 0 0 1 50 50)',
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteractionEvents()', [
    {
      name: 'nodebraid.plugin.interaction.input.rejected',
      level: 'info',
      attributes: { inputType: 'wheel', gestureType: 'viewport-pan', reason: 'active-gesture' },
    },
  ]);
  await dispatchMiddleUp(100, 250);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(1 0 0 1 50 50)',
    viewport: { x: 50, y: 50, zoom: 1 },
  });
  await dispatchWheel(200, 150, 100);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(0.818730753078 0 0 0.818730753078 77.190387038303 68.126924692202)',
    viewport: {
      x: 77.190387,
      y: 68.126925,
      zoom: 0.818731,
    },
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgResetViewportPanInteraction()');
  await dispatchSpaceKey('keyDown');
  await dispatchMouseDown(160, 120);
  await dispatchMouseMove(190, 140);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(1 0 0 1 30 20)',
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  await dispatchSpaceKey('keyUp');
  await dispatchMouseUp(190, 140);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(1 0 0 1 30 20)',
    viewport: { x: 30, y: 20, zoom: 1 },
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgResetViewportPanInteraction()');
  await dispatchMiddleDown(160, 120);
  await dispatchMiddleMove(190, 140);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(1 0 0 1 30 20)',
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  await dispatchMiddleUp(190, 140);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(1 0 0 1 30 20)',
    viewport: { x: 30, y: 20, zoom: 1 },
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgResetViewportPanInteraction()');
  await dispatchMiddleDown(50, 200);
  await dispatchMiddleMove(100, 250);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(1 0 0 1 50 50)',
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  await dispatchPointerCancel(100, 250);
  await dispatchMiddleUp(100, 250);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(1 0 0 1 0 0)',
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteractionEvents()', [
    {
      name: 'nodebraid.plugin.interaction.gesture.cancelled',
      level: 'info',
      attributes: { gestureType: 'viewport-pan', reason: 'pointer-cancel' },
    },
  ]);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgResetViewportPanInteraction()');
  await dispatchMiddleDown(50, 200);
  await dispatchMiddleMove(100, 250);
  await releaseViewportPanPointerCapture();
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(1 0 0 1 0 0)',
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  await dispatchMiddleUp(100, 250);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteractionEvents()', [
    {
      name: 'nodebraid.plugin.interaction.gesture.cancelled',
      level: 'info',
      attributes: { gestureType: 'viewport-pan', reason: 'pointer-cancel' },
    },
  ]);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgResetViewportPanInteraction()');
  await dispatchMiddleDown(50, 200);
  await dispatchMiddleMove(100, 250);
  assert.equal(await dispatchAdditionalPointerDown(), false);
  await dispatchAdditionalPointerMoveAndUp();
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(1 0 0 1 50 50)',
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteractionEvents()', [
    {
      name: 'nodebraid.plugin.interaction.pointer.rejected',
      level: 'info',
      attributes: { inputType: 'pointer.down', gestureType: 'viewport-pan', reason: 'additional-pointer' },
    },
  ]);
  await dispatchMiddleMove(130, 280);
  await dispatchMiddleUp(130, 280);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(1 0 0 1 80 80)',
    viewport: { x: 80, y: 80, zoom: 1 },
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgResetViewportPanInteraction()');
  await dispatchMiddleDown(50, 200);
  await dispatchMiddleMove(450, 350);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(1 0 0 1 400 150)',
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  await dispatchMiddleUp(450, 350);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(1 0 0 1 400 150)',
    viewport: { x: 400, y: 150, zoom: 1 },
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgResetViewportPanInteraction()');
  await evaluateBrowserScenario(`document.querySelector('#viewport-pan-interaction-target').focus()`);
  await dispatchSpaceKey('keyDown');
  await evaluateBrowserScenario(`document.querySelector('#viewport-pan-interaction-target').blur()`);
  await dispatchMouseDown(160, 120);
  await dispatchMouseMove(190, 140);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(1 0 0 1 0 0)',
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  await dispatchPointerCancel(190, 140);
  await dispatchMouseUp(190, 140);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgResetViewportPanInteraction()');
  await dispatchMiddleDown(50, 200);
  await dispatchMiddleMove(100, 250);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetViewportPanExternally()');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(2 0 0 2 200 100)',
    viewport: { x: 200, y: 100, zoom: 2 },
  });
  await dispatchMiddleUp(100, 250);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(2 0 0 2 200 100)',
    viewport: { x: 200, y: 100, zoom: 2 },
  });
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteractionEvents()', [
    {
      name: 'nodebraid.plugin.interaction.gesture.cancelled',
      level: 'info',
      attributes: { gestureType: 'viewport-pan', reason: 'stale' },
    },
  ]);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgResetViewportPanInteraction()');
  await dispatchMiddleDown(50, 200);
  await dispatchMiddleMove(100, 250);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgHasViewportPanPointerCapture()', true);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgDisposeViewportPanInteraction()');
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(1 0 0 1 0 0)',
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgHasViewportPanPointerCapture()', false);
  await dispatchMiddleUp(100, 250);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteractionEvents()', [
    {
      name: 'nodebraid.plugin.interaction.gesture.cancelled',
      level: 'info',
      attributes: { gestureType: 'viewport-pan', reason: 'lifecycle' },
    },
  ]);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTeardownViewportPanInteraction()');

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetupViewportPanInteraction(true)');
  await dispatchMiddleDown(50, 200);
  await dispatchMiddleMove(60, 200);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(1 0 0 1 0 0)',
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  await dispatchMiddleMove(80, 200);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(1 0 0 1 30 0)',
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  await dispatchMiddleUp(80, 200);
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgResetViewportPanInteraction()');
  await dispatchWheel(200, 150, 100);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(0.5 0 0 0.5 100 75)',
    viewport: { x: 100, y: 75, zoom: 0.5 },
  });
  await dispatchWheel(200, 150, -1000);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadViewportPanInteraction()', {
    transform: 'matrix(2 0 0 2 -200 -150)',
    viewport: { x: -200, y: -150, zoom: 2 },
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTeardownViewportPanInteraction()');

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgSetupInteractionProjectionInput()');
  await runAgentBrowser(['click', '#interaction-projection-input-target']);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReadInteractionProjectionInput()', {
    type: 'pointer.down',
    pointerId: 1,
    pointerType: 'mouse',
    screenPoint: { x: 200, y: 150 },
    worldPoint: { x: 80, y: 50 },
    button: 'primary',
    pressedButtons: ['primary'],
    modifiers: { alt: false, control: false, meta: false, shift: false },
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTeardownInteractionProjectionInput()');

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket02FirstEdge()', {
    layerClasses: [
      'nodebraid-renderer-svg__edges',
      'nodebraid-renderer-svg__nodes',
      'nodebraid-renderer-svg__interaction',
    ],
    edgeIds: ['edge-a', 'edge-b'],
    nodeIds: ['node-a', 'node-b', 'node-c'],
    edge: {
      tagName: 'line',
      id: 'edge-a',
      x1: '50',
      y1: '40',
      x2: '250',
      y2: '130',
    },
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgPortProjection()', {
    ports: [
      { nodeId: 'port-a-source', portId: 'out-a', role: 'source', cx: '80', cy: '30' },
      { nodeId: 'port-a-source', portId: 'out-b', role: 'source', cx: '80', cy: '60' },
      { nodeId: 'port-b-target', portId: 'in-a', role: 'target', cx: '200', cy: '30' },
      { nodeId: 'port-b-target', portId: 'in-b', role: 'target', cx: '200', cy: '60' },
    ],
    nodeAnchorCount: 0,
    edge: { x1: '80', y1: '60', x2: '200', y2: '30' },
    sourceHit: {
      type: 'port',
      nodeId: 'port-a-source',
      portId: 'out-b',
      role: 'source',
      worldPoint: { x: 80, y: 60 },
    },
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket02PortError()', {
    error: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_DOCUMENT_UPDATE',
      details: {
        issue: 'UNAVAILABLE_PORT_GEOMETRY',
        edgeId: 'port-edge',
        endpoint: 'source',
        portId: 'out',
      },
    },
    projectionUnchanged: true,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket02SelfLoopRouting()', {
    tagName: 'path',
    hasPath: true,
    hitEdgeId: 'loop-edge',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket02MissingSizeError()', {
    error: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_DOCUMENT_UPDATE',
      details: {
        issue: 'MISSING_NODE_SIZE',
        nodeId: 'unsized-node',
      },
    },
    projectionUnchanged: true,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket03FirstCommit()', {
    preservedNodeIdentity: true,
    node: {
      x: '30',
      y: '50',
      width: '120',
      height: '70',
    },
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket03AddRemove()', {
    nodeIds: ['node-a', 'node-c', 'node-d'],
    edgeIds: ['edge-a', 'edge-d'],
    preservedNodeIdentity: true,
    preservedEdgeIdentity: true,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket03EdgeReplace()', {
    preservedEdgeIdentity: true,
    x2: '320',
    y2: '215',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket03Continuity()', {
    withoutBaseline: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'DOCUMENT_OUT_OF_SYNC',
      details: { expectedRevision: null, receivedRevision: 0 },
    },
    duplicate: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'DOCUMENT_OUT_OF_SYNC',
      details: { expectedRevision: 2, receivedRevision: 1 },
    },
    gap: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'DOCUMENT_OUT_OF_SYNC',
      details: { expectedRevision: 2, receivedRevision: 3 },
    },
    resetReplacedNodeIdentity: true,
    resetX: '40',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket04DerivedEdge()', {
    preservedEdgeIdentity: true,
    x1: '150',
    y1: '80',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket04BeforeMismatch()', {
    error: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'DOCUMENT_OUT_OF_SYNC',
      details: {
        issue: 'BASELINE_CONTENT_MISMATCH',
        expectedRevision: 1,
        receivedRevision: 1,
      },
    },
    projectionUnchanged: true,
    nodeX: '10',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket04ChangeSetMismatch()', {
    error: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_DOCUMENT_UPDATE',
      details: {
        issue: 'CHANGE_SET_MISMATCH',
        beforeRevision: 1,
        revision: 2,
      },
    },
    projectionUnchanged: true,
    nodeX: '10',
    recoveredX: '30',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket04SnapshotOrder()', {
    error: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_DOCUMENT_UPDATE',
      details: {
        issue: 'INVALID_DOCUMENT_SNAPSHOT',
        field: 'nodes',
        reason: 'NON_CANONICAL_IDS',
      },
    },
    projectionUnchanged: true,
    nodeX: null,
    recoveredNodeIds: ['node-a', 'node-b'],
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket04BaselineIsolation()', {
    mutableShellWasIsolated: true,
    dataOnlyPreservedIdentity: true,
    dataOnlyPreservedDom: true,
    nextCommitX: '50',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket04SnapshotGraph()', {
    duplicate: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_DOCUMENT_UPDATE',
      details: {
        issue: 'INVALID_DOCUMENT_SNAPSHOT',
        field: 'nodes',
        reason: 'NON_CANONICAL_IDS',
      },
    },
    missingEndpoint: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_DOCUMENT_UPDATE',
      details: {
        issue: 'INVALID_DOCUMENT_SNAPSHOT',
        field: 'edges',
        reason: 'MISSING_EDGE_ENDPOINT',
      },
    },
    parentCycle: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_DOCUMENT_UPDATE',
      details: {
        issue: 'INVALID_DOCUMENT_SNAPSHOT',
        field: 'nodes',
        reason: 'PARENT_CYCLE',
      },
    },
    projectionUnchanged: true,
    recoveredNodeIds: ['graph-a', 'graph-b'],
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket05RollbackSuccess()', {
    sameErrorIdentity: true,
    errorName: 'Error',
    errorMessage: 'injected attribute failure',
    rollbackX: '10',
    recoveredX: '30',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket05RollbackFailure()', {
    aggregateName: 'AggregateError',
    aggregateMessage: 'SVG Renderer Projection update and DOM rollback both failed.',
    aggregateErrorCount: 3,
    includesPrimaryError: true,
    includesRollbackYError: true,
    includesRollbackXError: true,
    blockedCommit: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'DOCUMENT_OUT_OF_SYNC',
      details: {
        issue: 'PROJECTION_ROLLBACK_FAILED',
        expectedRevision: 1,
        receivedRevision: 1,
      },
    },
    blockedSession: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'DOCUMENT_OUT_OF_SYNC',
      details: { issue: 'PROJECTION_ROLLBACK_FAILED', expectedRevision: 1 },
    },
    blockedInput: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'DOCUMENT_OUT_OF_SYNC',
      details: { issue: 'PROJECTION_ROLLBACK_FAILED', expectedRevision: 1 },
    },
    inputCount: 0,
    resetX: '30',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket05LayerRollback()', {
    sameErrorIdentity: true,
    rollbackNodeIds: ['layer-b', 'layer-c'],
    restoredBIdentity: true,
    restoredCIdentity: true,
    recoveredNodeIds: ['layer-a', 'layer-c'],
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket06SessionProjection()', {
    transform: 'matrix(1 0 0 1 10 5)',
    selected: 'true',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket06BeforeBaseline()', {
    error: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_SESSION_SNAPSHOT',
      details: { issue: 'DOCUMENT_BASELINE_MISSING' },
    },
    transform: null,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket06SessionValidation()', {
    dangling: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_SESSION_SNAPSHOT',
      details: { issue: 'SELECTION_ENTITY_MISSING', entity: 'node', id: 'missing-node' },
    },
    nonCanonical: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_SESSION_SNAPSHOT',
      details: { issue: 'NON_CANONICAL_SELECTION', field: 'nodeIds' },
    },
    duplicate: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_SESSION_SNAPSHOT',
      details: { issue: 'DUPLICATE_SELECTION_ID', field: 'nodeIds', id: 'session-a' },
    },
    invalidZoom: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_SESSION_SNAPSHOT',
      details: { issue: 'INVALID_VIEWPORT', field: 'zoom' },
    },
    transform: 'matrix(2 0 0 2 10 20)',
    selectedA: 'true',
    selectedB: null,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket06ResizeProjection()', {
    before: 'matrix(0.5 0 0 0.5 0 0)',
    after: 'matrix(1 0 0 0.5 0 0)',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket06SessionCoherence()', {
    error: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_SESSION_SNAPSHOT',
      details: { issue: 'SELECTION_ENTITY_MISSING', entity: 'node', id: 'selected-delete-node' },
    },
    nodeRemainedAfterRejection: true,
    nodeRemovedAfterSessionUpdate: true,
  });

  const targetUnavailableError = {
    name: 'SvgRendererError',
    domain: 'renderer.svg',
    code: 'TARGET_UNAVAILABLE',
    details: {},
  };
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket06TargetUnavailable()', {
    detached: targetUnavailableError,
    zeroSize: targetUnavailableError,
    singular: targetUnavailableError,
    selectedAfterFailures: 'true',
    recoveredTransform: 'matrix(2 0 0 2 5 6)',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket07FirstHits()', {
    node: { type: 'node', nodeId: 'node-c', worldPoint: { x: 10, y: 10 } },
    edge: { type: 'edge', edgeId: 'edge-a', worldPoint: { x: 100, y: 20 } },
    canvas: { type: 'canvas', worldPoint: { x: 100, y: 100 } },
    outside: null,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket07Tolerance()', {
    defaultNear: { type: 'canvas', worldPoint: { x: 100, y: 25 } },
    configuredNear: { type: 'edge', edgeId: 'edge-b', worldPoint: { x: 100, y: 25 } },
    reverseOrder: { type: 'edge', edgeId: 'edge-b', worldPoint: { x: 100, y: 20 } },
    invalidPoint: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_SCREEN_POINT',
      details: { field: 'x' },
    },
  });

  await evaluateBrowserScenario<Readonly<{ x: number; y: number }>>(
    'globalThis.__nodebraidRendererSvgTicket08SetupPointer()',
  );
  await runAgentBrowser(['click', '#ticket-08-pointer-target']);
  const noModifiers = { alt: false, control: false, meta: false, shift: false };
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket08ReadPointer()', [
    {
      type: 'pointer.move',
      pointerId: 1,
      pointerType: 'mouse',
      screenPoint: { x: 200, y: 150 },
      worldPoint: { x: 95, y: 65 },
      button: null,
      pressedButtons: [],
      modifiers: noModifiers,
    },
    {
      type: 'pointer.down',
      pointerId: 1,
      pointerType: 'mouse',
      screenPoint: { x: 200, y: 150 },
      worldPoint: { x: 95, y: 65 },
      button: 'primary',
      pressedButtons: ['primary'],
      modifiers: noModifiers,
    },
    { type: 'focus.gained' },
    {
      type: 'pointer.up',
      pointerId: 1,
      pointerType: 'mouse',
      screenPoint: { x: 200, y: 150 },
      worldPoint: { x: 95, y: 65 },
      button: 'primary',
      pressedButtons: [],
      modifiers: noModifiers,
    },
  ]);
  await runAgentBrowser(['eval', 'globalThis.__nodebraidRendererSvgTicket08TeardownPointer()', '--json']);

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket08WheelKeyboardPolicy()', {
    inputs: [
      {
        type: 'wheel',
        screenPoint: { x: 50, y: 60 },
        worldPoint: { x: 20, y: 20 },
        deltaX: 2,
        deltaY: 3,
        modifiers: { alt: false, control: false, meta: false, shift: true },
      },
      {
        type: 'wheel',
        screenPoint: { x: 50, y: 60 },
        worldPoint: { x: 20, y: 20 },
        deltaX: 16,
        deltaY: 32,
        modifiers: { alt: false, control: false, meta: false, shift: false },
      },
      {
        type: 'wheel',
        screenPoint: { x: 50, y: 60 },
        worldPoint: { x: 20, y: 20 },
        deltaX: 0,
        deltaY: 300,
        modifiers: { alt: false, control: false, meta: false, shift: false },
      },
      { type: 'focus.gained' },
      {
        type: 'key.down',
        key: 'a',
        code: 'KeyA',
        repeat: true,
        isComposing: false,
        modifiers: { alt: true, control: false, meta: false, shift: false },
      },
      {
        type: 'key.up',
        key: 'a',
        code: 'KeyA',
        repeat: false,
        isComposing: false,
        modifiers: { alt: false, control: false, meta: false, shift: false },
      },
      {
        type: 'context-menu',
        screenPoint: { x: 0, y: 0 },
        worldPoint: { x: -5, y: -10 },
        modifiers: { alt: false, control: false, meta: false, shift: false },
      },
    ],
    wheelDispatchResults: [false, false, false],
    keyboardDispatchResults: [false, true],
    contextMenuDispatchResult: false,
    bubbled: { wheel: 0, keyboard: 0, contextMenu: 0 },
    touchAction: 'pan-x',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket09InputOrder()', {
    order: ['first:pointer.down', 'second:pointer.down', 'first:pointer.move', 'third:pointer.move'],
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket09Focus()', {
    addedTabIndex: '0',
    active: true,
    scrollY: 0,
    restoredTabIndex: null,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgInteractionFocusInput()', {
    inputTypes: ['focus.gained', 'focus.lost'],
  });

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTicket09SetupCapture()');
  await dispatchCapturedPointerSequence();
  const invalidPointer = (pointerId: number) => ({
    name: 'RendererError',
    domain: 'renderer',
    code: 'INVALID_POINTER',
    details: { pointerId },
  });
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket09ReadCapture()', {
    unknownBefore: invalidPointer(999),
    sawDown: true,
    sawOutsideMove: true,
    sawUp: true,
    capturedDuringDown: true,
    capturedDuringUp: true,
    capturedAfterUp: false,
    afterUpError: invalidPointer(1),
  });
  await runAgentBrowser(['eval', 'globalThis.__nodebraidRendererSvgTicket09TeardownCapture()', '--json']);

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgReviewSetupPointerCleanup()');
  await dispatchFaultedPointerCleanupSequence();
  const targetUnavailable = {
    name: 'SvgRendererError',
    domain: 'renderer.svg',
    code: 'TARGET_UNAVAILABLE',
    details: {},
  };
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReviewReadPointerCleanup()', {
    nativeError: targetUnavailable,
    capturedAfterFailedUp: false,
    captureAfterFailedUp: invalidPointer(1),
    releaseAfterFailedUp: invalidPointer(1),
    recapturedOnNextDown: true,
    capturedAfterNextUp: false,
    captureAfterNextUp: invalidPointer(1),
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgReviewTeardownPointerCleanup()');

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgReviewSetupPointerCleanup(true)');
  await dispatchFaultedPointerCleanupSequence(false);
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReviewFinishPointerDoubleFailure()', {
    aggregateName: 'AggregateError',
    aggregateMessage: 'SVG Renderer Pointer handling and cleanup both failed.',
    aggregateErrorCount: 2,
    handlingError: targetUnavailable,
    includesCleanupError: true,
    captureAfterFailedUp: invalidPointer(1),
    releaseAfterFailedUp: invalidPointer(1),
    reservationReusable: true,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket09InputFaults()', {
    order: [
      'first:pointer.down',
      'second:pointer.down',
      'third:pointer.down',
      'fourth:pointer.down',
      'first:pointer.move',
      'second:pointer.move',
      'third:pointer.move',
      'fourth:pointer.move',
    ],
    dispatchResult: false,
    reentrantDispatchResult: false,
    errorEventCount: 1,
    aggregateName: 'AggregateError',
    aggregateErrorCount: 3,
    includesFirstError: true,
    includesSecondError: true,
    includesDispositionError: true,
  });

  const rendererDisposed = {
    name: 'RendererError',
    domain: 'renderer',
    code: 'RENDERER_DISPOSED',
    details: {},
  };
  const targetOccupied = {
    name: 'SvgRendererError',
    domain: 'renderer.svg',
    code: 'TARGET_OCCUPIED',
    details: {},
  };
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket10DisposeLifecycle()', {
    activeDuplicate: targetOccupied,
    cleanupWindowDuplicate: targetOccupied,
    sameDisposePromise: true,
    staleUpdate: rendererDisposed,
    staleFocus: rendererDisposed,
    staleSubscribe: rendererDisposed,
    inputsAfterDisposeCall: 0,
    callerContentPreserved: true,
    projectionRemoved: true,
    tabIndexPreserved: '7',
    targetReusable: true,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket10DisposeFailure()', {
    aggregateName: 'AggregateError',
    aggregateMessage: 'SVG Renderer cleanup failed.',
    aggregateErrorCount: 2,
    includesListenerError: true,
    includesProjectionError: true,
    tabIndexRestored: true,
    projectionRetained: true,
    reservationError: targetOccupied,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket11RuntimeIntegration()', {
    initialNodeCount: 0,
    node: { x: '0', selected: 'true' },
    transform: 'matrix(2 0 0 2 10 20)',
    hit: { type: 'node', nodeId: 'runtime-node', worldPoint: { x: 5, y: 5 } },
    activeAfterFocus: true,
    forwardedInput: {
      type: 'wheel',
      screenPoint: { x: 20, y: 30 },
      worldPoint: { x: 5, y: 5 },
      deltaX: 16,
      deltaY: 32,
      modifiers: { alt: false, control: false, meta: false, shift: false },
    },
    resyncedNodeIds: ['runtime-node', 'runtime-second-node'],
    syncFaultCodes: ['DOCUMENT_OUT_OF_SYNC'],
    projectionRemoved: true,
    staleService: {
      name: 'RendererPluginError',
      domain: 'plugin.renderer',
      code: 'SERVICE_DISPOSED',
      details: {},
    },
  });

  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTicket11SetupRuntimeCapture()');
  await dispatchCapturedPointerSequence();
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgTicket11ReadRuntimeCapture()', {
    capturedThroughService: true,
    sawOutsideMove: true,
    capturedDuringUp: true,
    releasedThroughService: true,
    capturedAfterUp: false,
  });
  await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgTicket11TeardownRuntimeCapture()');

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReviewTargetAtomicCommit()', {
    error: {
      name: 'SvgRendererError',
      domain: 'renderer.svg',
      code: 'TARGET_UNAVAILABLE',
      details: {},
    },
    xAfterRejection: '10',
    recoveredX: '30',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReviewOperationRefresh()', {
    before: 'matrix(1 0 0 1 0 0)',
    afterHitTest: 'matrix(0.5 0 0 0.5 0 0)',
    afterInput: 'matrix(0.25 0 0 0.25 0 0)',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReviewOwnerRealm()', {
    nodeId: 'iframe-node',
    projectionClass: 'nodebraid-renderer-svg',
  });

  const invalidConfig = (field: string) => ({
    name: 'SvgRendererError',
    domain: 'renderer.svg',
    code: 'INVALID_CONFIG',
    details: { field },
  });
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReviewUnknownConfig()', {
    root: invalidConfig('surprise'),
    input: invalidConfig('input.surprise'),
    policy: invalidConfig('input.pointer.surprise'),
    targetUnchanged: true,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReviewMalformedUpdates()', {
    nullUpdate: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_DOCUMENT_UPDATE',
      details: { issue: 'INVALID_DOCUMENT_UPDATE' },
    },
    invalidQuery: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_DOCUMENT_UPDATE',
      details: { issue: 'INVALID_DOCUMENT_SNAPSHOT', field: 'query', reason: 'INVALID_QUERY' },
    },
    nullCommit: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'INVALID_DOCUMENT_UPDATE',
      details: { issue: 'INVALID_DOCUMENT_COMMIT' },
    },
    projectionUnchanged: true,
  });

  const invalidCommitEvidence = {
    name: 'RendererError',
    domain: 'renderer',
    code: 'INVALID_DOCUMENT_UPDATE',
    details: { issue: 'INVALID_DOCUMENT_COMMIT' },
  };
  const rejectedCommitEvidence = {
    error: invalidCommitEvidence,
    projectionUnchanged: true,
    recoveredX: '30',
  };
  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReviewMalformedChangeEvidence()', {
    nodePosition: rejectedCommitEvidence,
    edgeSource: rejectedCommitEvidence,
    missingNodeData: rejectedCommitEvidence,
    missingEdgeData: rejectedCommitEvidence,
    emptyChanges: rejectedCommitEvidence,
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReviewCommitSessionRollback()', {
    sameErrorIdentity: true,
    rollbackX: '10',
    rollbackTransform: 'matrix(2 0 0 2 10 20)',
    recoveredX: '30',
    recoveredTransform: 'matrix(1 0 0 1 5 10)',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReviewResetAtomicity()', {
    layerSameErrorIdentity: true,
    layerNodeIdentityRestored: true,
    layerEdgeIdentityRestored: true,
    layerRollbackX: '10',
    layerRecoveredX: '30',
    sessionSameErrorIdentity: true,
    sessionNodeIdentityRestored: true,
    sessionRollbackX: '10',
    sessionRollbackTransform: 'matrix(2 0 0 2 10 20)',
    sessionRecoveredX: '30',
    sessionRecoveredTransform: 'matrix(1 0 0 1 5 10)',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReviewResizeObserverError()', {
    sameErrorIdentity: true,
    rollbackTransform: 'matrix(0.5 0 0 0.5 0 0)',
    successfulResizeTransform: 'matrix(0.666666666667 0 0 0.5 0 0)',
    recoveredTransform: 'matrix(0.666666666667 0 0 0.5 0 0)',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReviewResizeObserverRollbackFailure()', {
    aggregateName: 'AggregateError',
    aggregateMessage: 'SVG Renderer Projection update and DOM rollback both failed.',
    aggregateErrorCount: 2,
    includesPrimaryError: true,
    includesRollbackError: true,
    blockedSession: {
      name: 'RendererError',
      domain: 'renderer',
      code: 'DOCUMENT_OUT_OF_SYNC',
      details: { issue: 'PROJECTION_ROLLBACK_FAILED', expectedRevision: 0 },
    },
    recoveredTransform: 'matrix(1 0 0 0.5 0 0)',
  });

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgNestedHierarchyCases()', [
    'layered-order-and-attributes',
    'depth-aware-hit-testing',
    'commit-transitions-identity-and-rollback',
    'viewport-culling-nested-layers',
  ]);
  console.info('SVG nested hierarchy layering, hit testing, transitions, rollback, and viewport culling passed.');

  await assertBrowserScenario('globalThis.__nodebraidNestedLiveSetup()', {
    layerClasses: [
      'nodebraid-renderer-svg__containers',
      'nodebraid-renderer-svg__edges',
      'nodebraid-renderer-svg__nodes',
      'nodebraid-renderer-svg__interaction',
    ],
    containers: ['group-z'],
    leaves: ['child-a', 'child-b'],
  });
  // Real Chromium clicks inside group-z: child-a, internal edge-ab, and group-z margin
  await dispatchMouseDown(110, 110);
  await dispatchMouseUp(110, 110);
  assert.deepEqual(
    (await evaluateBrowserScenario<{ readonly selection: unknown }>('globalThis.__nodebraidNestedLiveRead()'))
      .selection,
    { nodeIds: ['child-a'], edgeIds: [] },
  );
  await dispatchMouseDown(210, 110);
  await dispatchMouseUp(210, 110);
  assert.deepEqual(
    (await evaluateBrowserScenario<{ readonly selection: unknown }>('globalThis.__nodebraidNestedLiveRead()'))
      .selection,
    { nodeIds: [], edgeIds: ['edge-ab'] },
  );
  // Real Chromium drag on group-z margin moves container + both children in lockstep
  await dispatchMouseDown(35, 35);
  await dispatchMouseMove(75, 65);
  assert.deepEqual(
    (await evaluateBrowserScenario<{ readonly domPositions: unknown }>('globalThis.__nodebraidNestedLiveRead()'))
      .domPositions,
    {
      'child-a': { x: '100', y: '110' },
      'child-b': { x: '300', y: '110' },
      'group-z': { x: '60', y: '50' },
    },
  );
  await dispatchMouseUp(75, 65);
  await assertBrowserScenario('globalThis.__nodebraidNestedLiveRead()', {
    selection: { nodeIds: ['group-z'], edgeIds: [] },
    nodePositions: {
      'child-a': { x: 100, y: 110 },
      'child-b': { x: 300, y: 110 },
      'group-z': { x: 60, y: 50 },
    },
    domPositions: {
      'child-a': { x: '100', y: '110' },
      'child-b': { x: '300', y: '110' },
      'group-z': { x: '60', y: '50' },
    },
    edgeIds: ['edge-ab'],
    layerClasses: [
      'nodebraid-renderer-svg__containers',
      'nodebraid-renderer-svg__edges',
      'nodebraid-renderer-svg__nodes',
      'nodebraid-renderer-svg__interaction',
    ],
  });
  await evaluateBrowserScenario('globalThis.__nodebraidNestedLiveUndo()');
  assert.deepEqual(
    (await evaluateBrowserScenario<{ readonly nodePositions: unknown }>('globalThis.__nodebraidNestedLiveRead()'))
      .nodePositions,
    {
      'child-a': { x: 60, y: 80 },
      'child-b': { x: 260, y: 80 },
      'group-z': { x: 20, y: 20 },
    },
  );
  // Real Chromium Delete key cascade-deletes group-z, child-a, child-b, and edge-ab; Undo restores all
  await withRendererPageCdp(async (send) => {
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Delete',
      code: 'Delete',
      windowsVirtualKeyCode: 46,
    });
    await send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Delete',
      code: 'Delete',
      windowsVirtualKeyCode: 46,
    });
  });
  await assertBrowserScenario('globalThis.__nodebraidNestedLiveRead()', {
    selection: { nodeIds: [], edgeIds: [] },
    nodePositions: {},
    domPositions: {},
    edgeIds: [],
    layerClasses: [
      'nodebraid-renderer-svg__edges',
      'nodebraid-renderer-svg__nodes',
      'nodebraid-renderer-svg__interaction',
    ],
  });
  await evaluateBrowserScenario('globalThis.__nodebraidNestedLiveUndo()');
  await assertBrowserScenario('globalThis.__nodebraidNestedLiveRead()', {
    selection: { nodeIds: [], edgeIds: [] },
    nodePositions: {
      'child-a': { x: 60, y: 80 },
      'child-b': { x: 260, y: 80 },
      'group-z': { x: 20, y: 20 },
    },
    domPositions: {
      'child-a': { x: '60', y: '80' },
      'child-b': { x: '260', y: '80' },
      'group-z': { x: '20', y: '20' },
    },
    edgeIds: ['edge-ab'],
    layerClasses: [
      'nodebraid-renderer-svg__containers',
      'nodebraid-renderer-svg__edges',
      'nodebraid-renderer-svg__nodes',
      'nodebraid-renderer-svg__interaction',
    ],
  });
  await evaluateBrowserScenario('globalThis.__nodebraidNestedLiveTeardown()');
  console.info('SVG live Chromium nested click, internal-edge hit, linked drag, cascade delete, and undo passed.');

  await assertBrowserScenario('globalThis.__nodebraidRendererSvgReviewResizeObserverMultipleErrors()', {
    aggregateName: 'AggregateError',
    aggregateMessage: 'Multiple SVG Renderer ResizeObserver updates failed.',
    aggregateErrorCount: 2,
    includesFirstError: true,
    includesSecondError: true,
    recoveredTransform: 'matrix(0.666666666667 0 0 0.5 0 0)',
  });
} finally {
  await runAgentBrowser(['close']);
  await server.stop(true);
}

async function runAgentBrowser(arguments_: readonly string[]): Promise<string> {
  const process = Bun.spawn([agentBrowser, '--session', session, ...arguments_], {
    cwd: repositoryRoot,
    env: processEnv(),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
    process.exited,
  ]);
  assert.equal(exitCode, 0, stderr || stdout);
  return stdout.trim();
}

async function evaluateBrowserScenario<Result = unknown>(expression: string): Promise<Result> {
  const output = await runAgentBrowser(['eval', expression, '--json']);
  const response = JSON.parse(output) as AgentBrowserJson<Result>;
  assert.equal(response.success, true, JSON.stringify(response.error));
  assert.ok(response.data, `Browser scenario returned no data: ${expression}`);
  return response.data.result;
}

async function assertBrowserScenario<Result>(expression: string, expected: Result): Promise<void> {
  assert.deepEqual(await evaluateBrowserScenario<Result>(expression), expected);
}

async function dispatchCapturedPointerSequence(): Promise<void> {
  await withRendererPageCdp(async (send) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 100, y: 100, buttons: 0 });
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: 100,
      y: 100,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
    await send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: 350,
      y: 50,
      button: 'left',
      buttons: 1,
    });
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: 350,
      y: 50,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    });
  });
}

async function dispatchShiftClick(x: number, y: number): Promise<void> {
  await withRendererPageCdp(async (send) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0, modifiers: 8 });
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
      modifiers: 8,
    });
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      buttons: 0,
      clickCount: 1,
      modifiers: 8,
    });
  });
}

async function dispatchModifiedMouseDrag(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  modifiers: number,
): Promise<void> {
  await dispatchModifiedMouseDown(startX, startY, modifiers);
  await dispatchModifiedMouseMove(endX, endY, modifiers);
  await dispatchModifiedMouseUp(endX, endY, modifiers);
}

async function dispatchModifiedMouseDown(x: number, y: number, modifiers: number): Promise<void> {
  await withRendererPageCdp(async (send) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0, modifiers });
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
      modifiers,
    });
  });
}

async function dispatchModifiedMouseMove(x: number, y: number, modifiers: number): Promise<void> {
  await withRendererPageCdp(async (send) => {
    await send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      button: 'left',
      buttons: 1,
      modifiers,
    });
  });
}

async function dispatchModifiedMouseUp(x: number, y: number, modifiers: number): Promise<void> {
  await withRendererPageCdp(async (send) => {
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      buttons: 0,
      clickCount: 1,
      modifiers,
    });
  });
}

async function dispatchSelectionEscape(): Promise<void> {
  await evaluateBrowserScenario(
    `document.querySelector('#selection-interaction-target').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))`,
  );
}

async function dispatchSelectionPointerCancel(x: number, y: number): Promise<void> {
  await evaluateBrowserScenario(
    `document.querySelector('#selection-interaction-target').dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, pointerType: 'mouse', clientX: ${x}, clientY: ${y}, bubbles: true }))`,
  );
}

async function releaseSelectionPointerCapture(): Promise<void> {
  await evaluateBrowserScenario(
    `new Promise((resolve) => {
      const target = document.querySelector('#selection-interaction-target');
      target.releasePointerCapture(1);
      target.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 1, pointerType: 'mouse' }));
      requestAnimationFrame(() => resolve(true));
    })`,
  );
}

async function dispatchMouseDown(x: number, y: number): Promise<void> {
  await withRendererPageCdp(async (send) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
  });
}

async function dispatchMouseUp(x: number, y: number): Promise<void> {
  await withRendererPageCdp(async (send) => {
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    });
  });
}

async function dispatchMouseMove(x: number, y: number): Promise<void> {
  await withRendererPageCdp(async (send) => {
    await send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      button: 'left',
      buttons: 1,
    });
  });
}

async function dispatchWheel(x: number, y: number, deltaY: number): Promise<void> {
  await withRendererPageCdp(async (send) => {
    await send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x,
      y,
      deltaX: 0,
      deltaY,
    });
  });
}

async function dispatchSpaceKey(type: 'keyDown' | 'keyUp'): Promise<void> {
  const domType = type === 'keyDown' ? 'keydown' : 'keyup';
  await evaluateBrowserScenario(
    `document.querySelector('#viewport-pan-interaction-target').dispatchEvent(new KeyboardEvent('${domType}', { key: ' ', code: 'Space', bubbles: true }))`,
  );
}

async function dispatchConnectionEscape(): Promise<void> {
  await evaluateBrowserScenario(
    `document.querySelector('#connection-interaction-target').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))`,
  );
}

async function dispatchConnectionKey(type: 'keydown' | 'keyup', key: string, code: string): Promise<void> {
  await evaluateBrowserScenario(
    `(() => { const target = document.querySelector('#connection-interaction-target'); target.focus(); return target.dispatchEvent(new KeyboardEvent('${type}', { key: '${key}', code: '${code}', bubbles: true })); })()`,
  );
}

async function dispatchConnectionPointer(
  type: 'pointerdown' | 'pointerup' | 'pointercancel',
  pointerId: number,
  pointerType: 'mouse' | 'pen' | 'touch',
  x: number,
  y: number,
): Promise<void> {
  await evaluateBrowserScenario(`document.querySelector('#connection-interaction-target').dispatchEvent(new PointerEvent('${type}', {
    pointerId: ${pointerId}, pointerType: '${pointerType}', clientX: ${x}, clientY: ${y}, button: 0, buttons: ${type === 'pointerup' ? 0 : 1}, bubbles: true
  }))`);
}

async function dispatchConnectionLostCapture(pointerId: number, x: number, y: number): Promise<void> {
  await evaluateBrowserScenario(`document.querySelector('#connection-interaction-target').dispatchEvent(new PointerEvent('lostpointercapture', {
    pointerId: ${pointerId}, pointerType: 'mouse', clientX: ${x}, clientY: ${y}, bubbles: true
  }))`);
}

async function dispatchMiddleDown(x: number, y: number): Promise<void> {
  await withRendererPageCdp(async (send) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'middle',
      buttons: 4,
      clickCount: 1,
    });
  });
}

async function dispatchMiddleMove(x: number, y: number): Promise<void> {
  await withRendererPageCdp(async (send) => {
    await send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      button: 'middle',
      buttons: 4,
    });
  });
}

async function dispatchMiddleUp(x: number, y: number): Promise<void> {
  await withRendererPageCdp(async (send) => {
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'middle',
      buttons: 0,
      clickCount: 1,
    });
  });
}

async function dispatchPointerCancel(x: number, y: number): Promise<void> {
  await evaluateBrowserScenario(
    `document.querySelector('#viewport-pan-interaction-target').dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, pointerType: 'mouse', clientX: ${x}, clientY: ${y}, bubbles: true }))`,
  );
}

async function releaseViewportPanPointerCapture(): Promise<void> {
  await evaluateBrowserScenario(
    `new Promise((resolve) => {
      const target = document.querySelector('#viewport-pan-interaction-target');
      target.releasePointerCapture(1);
      target.dispatchEvent(new PointerEvent('lostpointercapture', {
        pointerId: 1,
        pointerType: 'mouse',
      }));
      requestAnimationFrame(() => resolve(true));
    })`,
  );
}

async function dispatchAdditionalPointerDown(): Promise<boolean> {
  return evaluateBrowserScenario<boolean>(
    `(() => {
      const target = document.querySelector('#viewport-pan-interaction-target');
      target.dispatchEvent(new PointerEvent('pointerdown', {
        pointerId: 2,
        pointerType: 'touch',
        clientX: 250,
        clientY: 200,
        button: 0,
        buttons: 1,
        bubbles: true,
      }));
      return target.hasPointerCapture(2);
    })()`,
  );
}

async function dispatchAdditionalPointerMoveAndUp(): Promise<void> {
  await evaluateBrowserScenario(
    `(() => {
      const target = document.querySelector('#viewport-pan-interaction-target');
      target.dispatchEvent(new PointerEvent('pointermove', {
        pointerId: 2,
        pointerType: 'touch',
        clientX: 280,
        clientY: 230,
        buttons: 1,
        bubbles: true,
      }));
      target.dispatchEvent(new PointerEvent('pointerup', {
        pointerId: 2,
        pointerType: 'touch',
        clientX: 280,
        clientY: 230,
        button: 0,
        bubbles: true,
      }));
      return true;
    })()`,
  );
}

async function dispatchFaultedPointerCleanupSequence(retryPointer = true): Promise<void> {
  await withRendererPageCdp(async (send) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 100, y: 100, buttons: 0 });
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: 100,
      y: 100,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
    await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgReviewMakePointerTargetSingular()');
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: 350,
      y: 50,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    });
    await evaluateBrowserScenario('globalThis.__nodebraidRendererSvgReviewFinishFaultedPointerUp()');
    if (!retryPointer) return;
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 100, y: 100, buttons: 0 });
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: 100,
      y: 100,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: 100,
      y: 100,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    });
  });
}

type PageCdpSend = (method: string, params?: Readonly<Record<string, unknown>>) => Promise<unknown>;

async function withRendererPageCdp(run: (send: PageCdpSend) => Promise<void>): Promise<void> {
  const cdpOutput = await runAgentBrowser(['get', 'cdp-url', '--json']);
  const cdpResponse = JSON.parse(cdpOutput) as Readonly<{
    success: boolean;
    data: Readonly<{ cdpUrl: string }> | null;
    error: unknown;
  }>;
  assert.equal(cdpResponse.success, true, JSON.stringify(cdpResponse.error));
  const cdpUrl = cdpResponse.data?.cdpUrl;
  assert.ok(cdpUrl);
  const socket = new WebSocket(cdpUrl);
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve(), { once: true });
    socket.addEventListener('error', () => reject(new Error('Failed to connect to agent-browser CDP.')), {
      once: true,
    });
  });
  let nextId = 1;
  const pending = new Map<
    number,
    Readonly<{
      resolve: (result: unknown) => void;
      reject: (error: Error) => void;
    }>
  >();
  socket.addEventListener('message', (event) => {
    if (typeof event.data !== 'string') return;
    const message = JSON.parse(event.data) as Readonly<{
      id?: number;
      result?: unknown;
      error?: Readonly<{ message?: string }>;
    }>;
    if (message.id === undefined) return;
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(message.error.message ?? 'CDP command failed.'));
    else waiter.resolve(message.result);
  });
  const send = (
    method: string,
    params: Readonly<Record<string, unknown>> = {},
    sessionId?: string,
  ): Promise<unknown> => {
    const id = nextId;
    nextId += 1;
    const result = new Promise<unknown>((resolve, reject) => pending.set(id, { resolve, reject }));
    socket.send(JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) }));
    return result;
  };
  try {
    const targetResult = (await send('Target.getTargets')) as Readonly<{
      targetInfos: readonly Readonly<{ targetId: string; type: string; url: string }>[];
    }>;
    const page = targetResult.targetInfos.find(
      (targetInfo) => targetInfo.type === 'page' && targetInfo.url.startsWith(server.url.origin),
    );
    assert.ok(page, 'Expected the renderer browser-test page CDP target.');
    const attachment = (await send('Target.attachToTarget', {
      targetId: page.targetId,
      flatten: true,
    })) as Readonly<{ sessionId: string }>;
    const pageSession = attachment.sessionId;
    await run((method, params = {}) => send(method, params, pageSession));
  } finally {
    socket.close();
  }
}

function processEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}
