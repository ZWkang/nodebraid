import assert from 'node:assert/strict';
import { resolve } from 'node:path';

import {
  CdpClient,
  createAgentBrowserRunner,
  createProductionAppServer,
  readAgentBrowserCdpUrl,
  type CdpSend,
} from './browser-test-harness';

interface AgentBrowserJson<Result> {
  readonly success: boolean;
  readonly data: Readonly<{ result: Result }> | null;
  readonly error: unknown;
}

const applicationRoot = resolve(import.meta.dir, '..');
const repositoryRoot = resolve(applicationRoot, '../..');
const agentBrowser = resolve(repositoryRoot, 'node_modules/.bin/agent-browser');
const session = `nodebraid-canvas2d-example-${process.pid}`;
const runAgentBrowser = createAgentBrowserRunner(agentBrowser, repositoryRoot, session);

const server = await createProductionAppServer(applicationRoot);

try {
  // 1. Landing page link -> /canvas2d & locale toggle
  await runAgentBrowser(['open', `${server.url.origin}/?lang=en`]);
  await runAgentBrowser(['set', 'viewport', '1280', '960']);
  await runAgentBrowser(['wait', '[data-canvas2d-link]']);
  await runAgentBrowser(['click', '[data-canvas2d-link]']);
  await runAgentBrowser(['wait', '[data-example-status="ready"][data-example-backend="canvas2d"]']);
  assert.equal(await evaluateBrowser<string>(`location.pathname`), '/canvas2d');
  assert.equal(await evaluateBrowser<string>(`document.querySelector('h1')?.textContent ?? ''`), 'Canvas 2D Canvas');

  await runAgentBrowser(['click', '[aria-label="切换到中文"]']);
  await runAgentBrowser(['wait', '[data-example-status="ready"][data-example-backend="canvas2d"]']);
  assert.equal(await evaluateBrowser<string>(`document.querySelector('h1')?.textContent ?? ''`), 'Canvas 2D 画布');

  // Verify backend navigation links between /canvas2d and /basic-svg preserve locale.
  await runAgentBrowser(['click', '[data-backend-switcher] [data-backend-link="svg"]']);
  await runAgentBrowser(['wait', '[data-example-status="ready"][data-example-backend="svg"]']);
  assert.equal(await evaluateBrowser<string>(`location.pathname + location.search`), '/basic-svg?lang=zh');
  await runAgentBrowser(['click', '[data-backend-switcher] [data-backend-link="canvas2d"]']);
  await runAgentBrowser(['wait', '[data-example-status="ready"][data-example-backend="canvas2d"]']);
  assert.equal(await evaluateBrowser<string>(`location.pathname + location.search`), '/canvas2d?lang=zh');

  await runAgentBrowser(['open', `${server.url.origin}/canvas2d?lang=en`]);
  await runAgentBrowser(['set', 'viewport', '1280', '960']);
  await runAgentBrowser(['wait', '[data-example-status="ready"][data-example-backend="canvas2d"]']);

  // Reset local draft so tests always start from the canonical initial graph.
  await runAgentBrowser(['click', '[aria-label="Reset example"]']);
  await runAgentBrowser(['wait', '[data-example-status="ready"][data-example-backend="canvas2d"]']);

  // 2. Verify Canvas 2D surface ownership & metrics
  const initialState = await evaluateBrowser<{
    readonly ownedCanvasCount: number;
    readonly svgRootCount: number;
    readonly backingWidth: number;
    readonly backingHeight: number;
    readonly expectedBackingWidth: number;
    readonly expectedBackingHeight: number;
    readonly canvasLeft: number;
    readonly canvasTop: number;
    readonly hasNonTransparentPixels: boolean;
    readonly metrics: Record<string, string>;
  }>(`(() => {
    const target = document.querySelector('.canvas-target');
    const canvas = target?.querySelector(':scope > canvas[data-nodebraid-renderer-canvas2d-root]');
    const targetRect = target.getBoundingClientRect();
    const canvasRect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const ctx = canvas.getContext('2d');
    const sample = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let hasNonTransparentPixels = false;
    for (let i = 3; i < sample.length; i += 64) {
      if (sample[i] > 0) {
        hasNonTransparentPixels = true;
        break;
      }
    }
    const metrics = Object.fromEntries(
      Array.from(document.querySelectorAll('[data-example-metric]'), (el) => [
        el.getAttribute('data-example-metric'),
        el.textContent?.trim() ?? '',
      ]),
    );
    return {
      ownedCanvasCount: target.querySelectorAll(':scope > canvas[data-nodebraid-renderer-canvas2d-root]').length,
      svgRootCount: document.querySelectorAll('[data-nodebraid-renderer-svg-root]').length,
      backingWidth: canvas.width,
      backingHeight: canvas.height,
      expectedBackingWidth: Math.round(canvasRect.width * dpr),
      expectedBackingHeight: Math.round(canvasRect.height * dpr),
      canvasLeft: targetRect.left,
      canvasTop: targetRect.top,
      hasNonTransparentPixels,
      metrics,
    };
  })()`);

  assert.equal(initialState.ownedCanvasCount, 1);
  assert.equal(initialState.svgRootCount, 0);
  assert.equal(initialState.backingWidth, initialState.expectedBackingWidth);
  assert.equal(initialState.backingHeight, initialState.expectedBackingHeight);
  assert.equal(initialState.hasNonTransparentPixels, true, 'Expected Canvas 2D to paint initial graph pixels.');
  assert.equal(initialState.metrics.nodes, '3');
  assert.equal(initialState.metrics.edges, '1');
  assert.equal(initialState.metrics.zoom, '1.00×');

  const toClient = (worldX: number, worldY: number) => ({
    x: initialState.canvasLeft + worldX,
    y: initialState.canvasTop + worldY,
  });

  // 3. Drive real pointer selection, drag, port connection, and double-click inline title via CDP
  await withPageCdp(async (send) => {
    // Select example-discover (position 80, 100; size 160x88 -> center 160, 144)
    const discover = toClient(160, 144);
    await clickAt(send, discover.x, discover.y);
    assert.equal(await readMetric('selection'), 'example-discover');

    // Drag example-discover by (+60, +40)
    const revBeforeDrag = Number(await readMetric('revision'));
    await dragFromTo(send, discover.x, discover.y, discover.x + 60, discover.y + 40);
    const revAfterDrag = Number(await readMetric('revision'));
    assert.ok(revAfterDrag > revBeforeDrag, 'Expected node drag commit to advance revision.');

    // Undo and Redo via toolbar buttons (initial graph commit remains on the undo stack)
    await runAgentBrowser(['click', '[aria-label="Undo"]']);
    assert.equal(await readMetric('history'), 'Undo / Redo');
    await runAgentBrowser(['click', '[aria-label="Redo"]']);
    assert.equal(await readMetric('history'), 'Undo / —');
    await runAgentBrowser(['click', '[aria-label="Undo"]']);

    // Connect example-compose output port (360+160=520, 260+44=304) -> example-ship input port (660, 120+44=164)
    const composeOut = toClient(520, 304);
    const shipIn = toClient(660, 164);
    await dragFromTo(send, composeOut.x, composeOut.y, shipIn.x, shipIn.y);
    assert.equal(await readMetric('edges'), '2', 'Expected port-to-port connection to add an edge.');

    // Double-click example-discover to open inline title overlay via resolveOverlayGeometry
    await clickAt(send, discover.x, discover.y, 1);
    await clickAt(send, discover.x, discover.y, 2);
    await runAgentBrowser(['wait', '[aria-label="Edit node title"]']);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  });

  // 4. Dagre Auto layout & Zoom controls
  const revBeforeLayout = Number(await readMetric('revision'));
  await runAgentBrowser(['click', '[aria-label="Auto layout"]']);
  const revAfterLayout = Number(await readMetric('revision'));
  assert.ok(revAfterLayout > revBeforeLayout, 'Expected Dagre Auto layout to commit new positions.');

  await runAgentBrowser(['click', '[aria-label="Zoom in"]']);
  assert.equal(await readMetric('zoom'), '1.20×');
  await runAgentBrowser(['click', '[aria-label="Reset view"]']);
  assert.equal(await readMetric('zoom'), '1.00×');

  // 5. Reset draft & verify clean unmount when navigating back to landing page
  await runAgentBrowser(['click', '[aria-label="Reset example"]']);
  await runAgentBrowser(['wait', '[data-example-status="ready"][data-example-backend="canvas2d"]']);
  await runAgentBrowser(['click', '.site-brand']);
  await runAgentBrowser(['wait', '.landing-page']);
  assert.equal(
    await evaluateBrowser<number>(`document.querySelectorAll('[data-nodebraid-renderer-canvas2d-root]').length`),
    0,
    'Expected owned canvas removed on unmount.',
  );

  console.info('Canvas 2D Example browser acceptance passed.');
} finally {
  server.stop(true);
  await runAgentBrowser(['close']).catch(() => undefined);
}

async function readMetric(name: string): Promise<string> {
  return evaluateBrowser<string>(
    `document.querySelector('[data-example-metric=${JSON.stringify(name)}]')?.textContent?.trim() ?? ''`,
  );
}

async function clickAt(send: CdpSend, x: number, y: number, clickCount = 1): Promise<void> {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x,
    y,
    button: 'left',
    buttons: 1,
    clickCount,
  });
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x,
    y,
    button: 'left',
    buttons: 0,
    clickCount,
  });
}

async function dragFromTo(send: CdpSend, fromX: number, fromY: number, toX: number, toY: number): Promise<void> {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: fromX, y: fromY, buttons: 0 });
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: fromX,
    y: fromY,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  });
  for (let step = 1; step <= 4; step += 1) {
    const ratio = step / 4;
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

async function evaluateBrowser<Result>(expression: string): Promise<Result> {
  const output = await runAgentBrowser(['eval', '--json', expression]);
  const response = JSON.parse(output) as AgentBrowserJson<Result>;
  assert.equal(response.success, true, JSON.stringify(response.error));
  assert.ok(response.data, 'Expected agent-browser eval result.');
  return response.data.result;
}

async function withPageCdp(run: (send: CdpSend) => Promise<void>): Promise<void> {
  const cdpUrl = await readAgentBrowserCdpUrl(runAgentBrowser);
  const client = await CdpClient.connect(cdpUrl);
  try {
    const targetResult = (await client.send('Target.getTargets')) as Readonly<{
      targetInfos: readonly Readonly<{ targetId: string; type: string; url: string }>[];
    }>;
    const page = targetResult.targetInfos.find(
      (targetInfo) => targetInfo.type === 'page' && targetInfo.url.startsWith(server.url.origin),
    );
    assert.ok(page, 'Expected Examples Application page CDP target.');
    const attachment = (await client.send('Target.attachToTarget', {
      targetId: page.targetId,
      flatten: true,
    })) as Readonly<{ sessionId: string }>;
    await run((method, params = {}) => client.send(method, params, attachment.sessionId));
  } finally {
    client.close();
  }
}
