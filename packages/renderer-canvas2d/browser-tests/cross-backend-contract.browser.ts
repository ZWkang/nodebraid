// Runs the exact same user workflow against both @nodebraid/renderer-svg and @nodebraid/renderer-canvas2d
// by swapping ONLY the RendererFactory passed to createBasicCanvasPlugin(factory).
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createAgentBrowserRunner, evaluateBrowser, withPageCdp, type PageCdpSend } from './browser-harness';

type BackendKind = 'svg' | 'canvas2d';

interface ScenarioState {
  readonly nodes: readonly Readonly<{ id: string; x: number; y: number }>[];
  readonly edges: readonly Readonly<{
    id: string;
    source: { nodeId: string; portId?: string };
    target: { nodeId: string; portId?: string };
  }>[];
  readonly selection: Readonly<{ nodeIds: readonly string[]; edgeIds: readonly string[] }>;
  readonly viewport: Readonly<{ x: number; y: number; zoom: number }>;
  readonly projectionTargetSize: Readonly<{ width: number; height: number }>;
  readonly nodeAOverlayScreen: Readonly<{ x: number; y: number; visible: boolean }> | null;
  readonly hoverHit: Readonly<Record<string, unknown>> | null;
  readonly cursor: string;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly semanticInputs: readonly Readonly<{ type: string; worldX: number; worldY: number }>[];
}

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repositoryRoot = resolve(packageRoot, '../..');
const outputDirectory = resolve(repositoryRoot, '.tmp/renderer-canvas2d-browser');
const bundlePath = resolve(outputDirectory, 'cross-backend-contract.js');
const agentBrowser = resolve(repositoryRoot, 'node_modules/.bin/agent-browser');
const session = `nodebraid-cross-backend-contract-${process.pid}`;

await mkdir(outputDirectory, { recursive: true });
const build = await Bun.build({
  entrypoints: [resolve(packageRoot, 'browser-tests/cross-backend-contract.entry.ts')],
  target: 'browser',
  format: 'iife',
});
if (!build.success) {
  throw new AggregateError(build.logs, 'Cross-backend contract entry failed to build.');
}
const bundle = build.outputs[0];
if (!bundle) throw new Error('Cross-backend contract build produced no output.');
await Bun.write(bundlePath, bundle);

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const pathname = new URL(request.url).pathname;
    if (pathname === '/cross-backend-contract.js') {
      return new Response(Bun.file(bundlePath), {
        headers: { 'content-type': 'text/javascript; charset=utf-8' },
      });
    }
    return new Response(
      `<!doctype html>
      <html>
        <head><style>html, body, #stage { margin: 0; padding: 0; }</style></head>
        <body>
          <div id="stage"></div>
          <script src="/cross-backend-contract.js"></script>
        </body>
      </html>`,
      { headers: { 'content-type': 'text/html; charset=utf-8' } },
    );
  },
});

const runAgentBrowser = createAgentBrowserRunner(agentBrowser, repositoryRoot, session);

async function clickAt(send: PageCdpSend, x: number, y: number, modifiers = 0, clickCount = 1): Promise<void> {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers, buttons: 0 });
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x,
    y,
    button: 'left',
    buttons: 1,
    modifiers,
    clickCount,
  });
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x,
    y,
    button: 'left',
    buttons: 0,
    modifiers,
    clickCount,
  });
}

async function dragFromTo(
  send: PageCdpSend,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  steps = 4,
): Promise<void> {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: fromX, y: fromY, buttons: 0 });
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: fromX,
    y: fromY,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  });
  for (let step = 1; step <= steps; step += 1) {
    const ratio = step / steps;
    await send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: fromX + (toX - fromX) * ratio,
      y: fromY + (toY - fromY) * ratio,
      button: 'left',
      buttons: 1,
    });
  }
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: toX,
    y: toY,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  });
}

async function runWorkflow(backend: BackendKind): Promise<Record<string, ScenarioState>> {
  const snapshots: Record<string, ScenarioState> = {};
  await evaluateBrowser(runAgentBrowser, `globalThis.__crossBackendMount(${JSON.stringify(backend)})`);
  const readState = () => evaluateBrowser<ScenarioState>(runAgentBrowser, 'globalThis.__crossBackendState()');

  await withPageCdp(runAgentBrowser, server.url.origin, async (send) => {
    // 1. Hover node, port, and empty canvas + cursor checks
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 140, y: 100, buttons: 0 });
    snapshots.hoverNode = await readState();
    assert.deepEqual(snapshots.hoverNode.hoverHit, { type: 'node', nodeId: 'node-a' });

    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 200, y: 100, buttons: 0 });
    snapshots.hoverPort = await readState();
    assert.deepEqual(snapshots.hoverPort.hoverHit, {
      type: 'port',
      nodeId: 'node-a',
      portId: 'out-right',
      role: 'source',
    });

    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 450, buttons: 0 });
    snapshots.hoverCanvas = await readState();
    assert.deepEqual(snapshots.hoverCanvas.hoverHit, { type: 'canvas' });

    // 2. Single-click selection and Shift+click multi-select
    await clickAt(send, 140, 100);
    snapshots.singleSelect = await readState();
    assert.deepEqual(snapshots.singleSelect.selection.nodeIds, ['node-a']);

    await clickAt(send, 420, 100, 8);
    snapshots.multiSelect = await readState();
    assert.deepEqual(snapshots.multiSelect.selection.nodeIds, ['node-a', 'node-b']);

    // 3. Double-click and context-menu semantic inputs
    await clickAt(send, 140, 100, 0, 1);
    await clickAt(send, 140, 100, 0, 2);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 420, y: 100, buttons: 0 });
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: 420,
      y: 100,
      button: 'right',
      buttons: 2,
      clickCount: 1,
    });
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: 420,
      y: 100,
      button: 'right',
      buttons: 0,
      clickCount: 1,
    });
    snapshots.afterDoubleClickAndContextMenu = await readState();
    assert.ok(
      snapshots.afterDoubleClickAndContextMenu.semanticInputs.some((entry) => entry.type === 'double-click'),
      `[${backend}] Expected double-click semantic input.`,
    );
    assert.ok(
      snapshots.afterDoubleClickAndContextMenu.semanticInputs.some((entry) => entry.type === 'context-menu'),
      `[${backend}] Expected context-menu semantic input.`,
    );

    // 4. Box-selection across all three nodes
    await clickAt(send, 700, 450);
    await dragFromTo(send, 40, 30, 520, 380);
    snapshots.boxSelection = await readState();
    assert.deepEqual(snapshots.boxSelection.selection.nodeIds, ['node-a', 'node-b', 'node-c']);

    // 5. Node drag + Undo + Redo
    await clickAt(send, 700, 450);
    await dragFromTo(send, 140, 300, 240, 340);
    snapshots.afterNodeDrag = await readState();
    const draggedNodeC = snapshots.afterNodeDrag.nodes.find((node) => node.id === 'node-c');
    assert.deepEqual(draggedNodeC, { id: 'node-c', x: 180, y: 300 });

    await evaluateBrowser(runAgentBrowser, 'globalThis.__crossBackendUndo()');
    snapshots.afterDragUndo = await readState();
    assert.deepEqual(
      snapshots.afterDragUndo.nodes.find((node) => node.id === 'node-c'),
      { id: 'node-c', x: 80, y: 260 },
    );

    await evaluateBrowser(runAgentBrowser, 'globalThis.__crossBackendRedo()');
    snapshots.afterDragRedo = await readState();
    assert.deepEqual(
      snapshots.afterDragRedo.nodes.find((node) => node.id === 'node-c'),
      { id: 'node-c', x: 180, y: 300 },
    );
    await evaluateBrowser(runAgentBrowser, 'globalThis.__crossBackendUndo()');

    // 6. 4-side Port connection: bottom port on node-a (140, 140) -> top port on node-c (140, 260)
    await dragFromTo(send, 140, 140, 140, 260);
    snapshots.afterPortConnection = await readState();
    assert.equal(snapshots.afterPortConnection.edges.length, 2);
    assert.ok(
      snapshots.afterPortConnection.edges.some(
        (edge) =>
          edge.source.nodeId === 'node-a' &&
          edge.source.portId === 'out-bottom' &&
          edge.target.nodeId === 'node-c' &&
          edge.target.portId === 'in-top',
      ),
      `[${backend}] Expected bottom->top port connection edge.`,
    );

    // 7. Select initial edge (midpoint 280, 100) and reconnect target endpoint handle (344, 100) to node-b:in-top (420, 60)
    await clickAt(send, 280, 100);
    snapshots.afterEdgeSelect = await readState();
    assert.deepEqual(snapshots.afterEdgeSelect.selection.edgeIds, ['edge-initial']);

    await dragFromTo(send, 344, 100, 420, 60);
    snapshots.afterEdgeReconnect = await readState();
    const reconnectedEdge = snapshots.afterEdgeReconnect.edges.find((edge) => edge.id === 'edge-initial');
    assert.deepEqual(reconnectedEdge?.target, { nodeId: 'node-b', portId: 'in-top' });

    // 8. Space+drag viewport pan and wheel zoom
    await clickAt(send, 700, 450);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', text: ' ' });
    await dragFromTo(send, 600, 300, 660, 340);
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space' });
    snapshots.afterPan = await readState();
    assert.equal(snapshots.afterPan.viewport.x, 60);
    assert.equal(snapshots.afterPan.viewport.y, 40);

    await send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: 400,
      y: 260,
      deltaX: 0,
      deltaY: -100,
    });
    snapshots.afterWheelZoom = await readState();
    assert.ok(snapshots.afterWheelZoom.viewport.zoom > 1, `[${backend}] Expected zoom > 1 after wheel zoom-in.`);

    // 9. Dagre auto-layout + Undo preserving port connections
    await evaluateBrowser(runAgentBrowser, 'globalThis.__crossBackendAutoLayout()');
    snapshots.afterAutoLayout = await readState();
    assert.equal(snapshots.afterAutoLayout.edges.length, 2);

    await evaluateBrowser(runAgentBrowser, 'globalThis.__crossBackendUndo()');
    snapshots.afterLayoutUndo = await readState();
  });

  await evaluateBrowser(runAgentBrowser, 'globalThis.__crossBackendDispose()');
  return snapshots;
}

try {
  await runAgentBrowser(['open', server.url.href]);

  const svgResults = await runWorkflow('svg');
  const canvas2dResults = await runWorkflow('canvas2d');

  assert.deepEqual(
    canvas2dResults,
    svgResults,
    'Canvas 2D and SVG backends must produce identical semantic state across the entire workflow.',
  );
  console.info(
    'Cross-backend contract parity passed (SVG === Canvas 2D across selection, multi-select, box-selection, drag, 4-side port connection, edge reconnection, pan/zoom, hover/double-click/context-menu/cursor, undo/redo, and Dagre auto-layout).',
  );
} finally {
  server.stop(true);
  await runAgentBrowser(['close']).catch(() => undefined);
}
