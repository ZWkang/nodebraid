import assert from 'node:assert/strict';
import { resolve } from 'node:path';

import {
  CdpClient,
  createAgentBrowserRunner,
  createProductionAppServer,
  readAgentBrowserCdpUrl,
} from './browser-test-harness';

interface NodeGeometry {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface PreviewGeometry {
  readonly nodeId: string | null;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const applicationRoot = resolve(import.meta.dir, '..');
const repositoryRoot = resolve(applicationRoot, '../..');
const agentBrowser = resolve(repositoryRoot, 'node_modules/.bin/agent-browser');
const session = `nodebraid-node-resize-example-${process.pid}`;
const runAgentBrowser = createAgentBrowserRunner(agentBrowser, repositoryRoot, session);

const server = await createProductionAppServer(applicationRoot);

let client: CdpClient | undefined;
let browserContextId: string | undefined;
let scenarioFailure: unknown;

try {
  await runAgentBrowser(['open', 'about:blank']);
  const cdpUrl = await readAgentBrowserCdpUrl(runAgentBrowser);
  client = await CdpClient.connect(cdpUrl);
  const context = (await client.send('Target.createBrowserContext', {
    disposeOnDetach: true,
  })) as Readonly<{ browserContextId: string }>;
  browserContextId = context.browserContextId;
  const target = (await client.send('Target.createTarget', {
    url: `${server.url.origin}/basic-svg?lang=en`,
    browserContextId,
  })) as Readonly<{ targetId: string }>;
  const attachment = (await client.send('Target.attachToTarget', {
    targetId: target.targetId,
    flatten: true,
  })) as Readonly<{ sessionId: string }>;
  const page = attachment.sessionId;
  await client.send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1280, height: 960, deviceScaleFactor: 1, mobile: false },
    page,
  );
  await client.send('Page.bringToFront', {}, page);
  await waitReady(client, page);
  await evaluate(
    client,
    page,
    `new Promise((resolve) => {
      document.querySelector('.canvas-frame')?.scrollIntoView({ block: 'start' });
      requestAnimationFrame(() => resolve(true));
    })`,
  );

  // 1. Single selection shows 4 semantic corner handles; multi-selection hides them.
  const discoverCenter = await elementCenter(client, page, '[data-nodebraid-node-id="example-discover"]');
  await dispatchClick(client, page, discoverCenter.x, discoverCenter.y);
  await readMetrics(client, page, { selection: 'example-discover', revision: '1' });
  assert.deepEqual(await readResizeHandles(client, page), [
    { nodeId: 'example-discover', handle: 'nw' },
    { nodeId: 'example-discover', handle: 'ne' },
    { nodeId: 'example-discover', handle: 'se' },
    { nodeId: 'example-discover', handle: 'sw' },
  ]);

  const composeCenter = await elementCenter(client, page, '[data-nodebraid-node-id="example-compose"]');
  await dispatchClick(client, page, composeCenter.x, composeCenter.y, 8);
  await readMetrics(client, page, { selection: 'example-compose, example-discover', revision: '1' });
  assert.deepEqual(await readResizeHandles(client, page), []);

  await dispatchClick(client, page, discoverCenter.x, discoverCenter.y);
  await readMetrics(client, page, { selection: 'example-discover', revision: '1' });
  assert.equal((await readResizeHandles(client, page)).length, 4);

  // 2. Drag SE handle: lightweight preview outline + live port/edge/handle update (ADR-0086), atomic commit, 1-step Undo/Redo.
  const initialEdgePath = await readEdgePath(client, page, 'example-initial-edge');
  const seStart = await elementCenter(
    client,
    page,
    '[data-nodebraid-resize-handle-node-id="example-discover"][data-nodebraid-resize-handle="se"]',
  );
  await dispatchMouseMove(client, page, seStart.x, seStart.y, 0);
  await dispatchMouseDown(client, page, seStart.x, seStart.y);
  await dispatchMouseMove(client, page, seStart.x + 48, seStart.y + 32, 1);

  assert.deepEqual(await readResizePreview(client, page), {
    nodeId: 'example-discover',
    x: 80,
    y: 100,
    width: 208,
    height: 120,
  });
  // Custom createNodeContent node stays at baseline geometry until commit (ADR-0086).
  assert.deepEqual(await readNodeGeometry(client, page, 'example-discover'), {
    x: 80,
    y: 100,
    width: 160,
    height: 88,
  });
  assert.deepEqual(await readPortPosition(client, page, 'example-discover', 'output'), { cx: 288, cy: 160 });
  assert.notEqual(await readEdgePath(client, page, 'example-initial-edge'), initialEdgePath);
  await readMetrics(client, page, { revision: '1' });

  await dispatchMouseUp(client, page, seStart.x + 48, seStart.y + 32);
  await readMetrics(client, page, { revision: '2', history: 'Undo / —' });
  assert.equal(await readResizePreview(client, page), null);
  assert.deepEqual(await readNodeGeometry(client, page, 'example-discover'), {
    x: 80,
    y: 100,
    width: 208,
    height: 120,
  });
  assert.deepEqual(await readPortPosition(client, page, 'example-discover', 'output'), { cx: 288, cy: 160 });

  await clickControl(client, page, 'Undo');
  await readMetrics(client, page, { revision: '3', history: 'Undo / Redo' });
  assert.deepEqual(await readNodeGeometry(client, page, 'example-discover'), {
    x: 80,
    y: 100,
    width: 160,
    height: 88,
  });

  await clickControl(client, page, 'Redo');
  await readMetrics(client, page, { revision: '4', history: 'Undo / —' });
  assert.deepEqual(await readNodeGeometry(client, page, 'example-discover'), {
    x: 80,
    y: 100,
    width: 208,
    height: 120,
  });

  // 3. Drag NW handle past opposite SE corner (288, 220): clamps to DEFAULT_MIN_NODE_SIZE (24x24) without flipping; 1-step Undo restores position + size.
  const nwStart = await elementCenter(
    client,
    page,
    '[data-nodebraid-resize-handle-node-id="example-discover"][data-nodebraid-resize-handle="nw"]',
  );
  await dispatchMouseMove(client, page, nwStart.x, nwStart.y, 0);
  await dispatchMouseDown(client, page, nwStart.x, nwStart.y);
  await dispatchMouseMove(client, page, nwStart.x + 260, nwStart.y + 200, 1);
  assert.deepEqual(await readResizePreview(client, page), {
    nodeId: 'example-discover',
    x: 264,
    y: 196,
    width: 24,
    height: 24,
  });
  await dispatchMouseUp(client, page, nwStart.x + 260, nwStart.y + 200);
  await readMetrics(client, page, { revision: '5', history: 'Undo / —' });
  assert.deepEqual(await readNodeGeometry(client, page, 'example-discover'), {
    x: 264,
    y: 196,
    width: 24,
    height: 24,
  });

  await clickControl(client, page, 'Undo');
  await readMetrics(client, page, { revision: '6', history: 'Undo / Redo' });
  assert.deepEqual(await readNodeGeometry(client, page, 'example-discover'), {
    x: 80,
    y: 100,
    width: 208,
    height: 120,
  });

  // 4. Grid snap compatibility (step = 16): drag SW handle from (80, 220) by (-13, +21) -> raw (67, 241) snaps to (64, 240).
  await clickControl(client, page, 'Snap to grid');
  assert.equal(await readTogglePressed(client, page, 'Snap to grid'), 'true');
  const swStart = await elementCenter(
    client,
    page,
    '[data-nodebraid-resize-handle-node-id="example-discover"][data-nodebraid-resize-handle="sw"]',
  );
  await dispatchMouseMove(client, page, swStart.x, swStart.y, 0);
  await dispatchMouseDown(client, page, swStart.x, swStart.y);
  await dispatchMouseMove(client, page, swStart.x - 13, swStart.y + 21, 1);
  assert.deepEqual(await readResizePreview(client, page), {
    nodeId: 'example-discover',
    x: 64,
    y: 100,
    width: 224,
    height: 140,
  });
  await dispatchMouseUp(client, page, swStart.x - 13, swStart.y + 21);
  await readMetrics(client, page, { revision: '7', history: 'Undo / —' });
  assert.deepEqual(await readNodeGeometry(client, page, 'example-discover'), {
    x: 64,
    y: 100,
    width: 224,
    height: 140,
  });
  await clickControl(client, page, 'Snap to grid');
  assert.equal(await readTogglePressed(client, page, 'Snap to grid'), 'false');

  // 5. Escape cancels active resize and restores original geometry without committing.
  const neStart = await elementCenter(
    client,
    page,
    '[data-nodebraid-resize-handle-node-id="example-discover"][data-nodebraid-resize-handle="ne"]',
  );
  await dispatchMouseMove(client, page, neStart.x, neStart.y, 0);
  await dispatchMouseDown(client, page, neStart.x, neStart.y);
  await dispatchMouseMove(client, page, neStart.x + 40, neStart.y - 24, 1);
  assert.deepEqual(await readResizePreview(client, page), {
    nodeId: 'example-discover',
    x: 64,
    y: 76,
    width: 264,
    height: 164,
  });
  await dispatchEscapeKey(client, page);
  await dispatchMouseUp(client, page, neStart.x + 40, neStart.y - 24);
  assert.equal(await readResizePreview(client, page), null);
  await readMetrics(client, page, { revision: '7' });
  assert.deepEqual(await readNodeGeometry(client, page, 'example-discover'), {
    x: 64,
    y: 100,
    width: 224,
    height: 140,
  });

  // 6. Read-only mode blocks resize handle drag without preview or commit.
  await clickControl(client, page, 'Read-only mode');
  assert.equal(await readTogglePressed(client, page, 'Read-only mode'), 'true');
  const roSeStart = await elementCenter(
    client,
    page,
    '[data-nodebraid-resize-handle-node-id="example-discover"][data-nodebraid-resize-handle="se"]',
  );
  await dispatchMouseMove(client, page, roSeStart.x, roSeStart.y, 0);
  await dispatchMouseDown(client, page, roSeStart.x, roSeStart.y);
  await dispatchMouseMove(client, page, roSeStart.x + 40, roSeStart.y + 30, 1);
  assert.equal(await readResizePreview(client, page), null);
  await dispatchMouseUp(client, page, roSeStart.x + 40, roSeStart.y + 30);
  await readMetrics(client, page, { revision: '7' });
  assert.deepEqual(await readNodeGeometry(client, page, 'example-discover'), {
    x: 64,
    y: 100,
    width: 224,
    height: 140,
  });

  console.info('Examples Application interactive node resize acceptance passed.');
} catch (error) {
  scenarioFailure = error;
  throw error;
} finally {
  const cleanupErrors: unknown[] = [];
  if (client && browserContextId) {
    try {
      await client.send('Target.disposeBrowserContext', { browserContextId });
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  client?.close();
  try {
    await runAgentBrowser(['close']);
  } catch (error) {
    cleanupErrors.push(error);
  }
  try {
    await server.stop(true);
  } catch (error) {
    cleanupErrors.push(error);
  }
  if (cleanupErrors.length > 0 && !scenarioFailure) {
    throw cleanupErrors.length === 1
      ? cleanupErrors[0]
      : new AggregateError(cleanupErrors, 'Node resize browser test cleanup failed.');
  }
}

async function waitReady(client: CdpClient, page: string): Promise<void> {
  await evaluate(
    client,
    page,
    `new Promise((resolve, reject) => {
      const deadline = Date.now() + 5000;
      const read = () => {
        if (document.querySelector('[data-example-status="ready"]')) return resolve(true);
        if (Date.now() >= deadline) return reject(new Error('Examples Application did not become ready.'));
        setTimeout(read, 25);
      };
      read();
    })`,
  );
}

async function readResizeHandles(
  client: CdpClient,
  page: string,
): Promise<readonly Readonly<{ nodeId: string | null; handle: string | null }>[]> {
  return (await evaluate(
    client,
    page,
    `Array.from(document.querySelectorAll('[data-nodebraid-resize-handle]'), (element) => ({
      nodeId: element.getAttribute('data-nodebraid-resize-handle-node-id'),
      handle: element.getAttribute('data-nodebraid-resize-handle'),
    }))`,
  )) as readonly Readonly<{ nodeId: string | null; handle: string | null }>[];
}

async function readResizePreview(client: CdpClient, page: string): Promise<PreviewGeometry | null> {
  return (await evaluate(
    client,
    page,
    `(() => {
      const el = document.querySelector('[data-nodebraid-resize-preview]');
      if (!el) return null;
      return {
        nodeId: el.getAttribute('data-nodebraid-resize-preview-node-id'),
        x: Number(el.getAttribute('x')),
        y: Number(el.getAttribute('y')),
        width: Number(el.getAttribute('width')),
        height: Number(el.getAttribute('height')),
      };
    })()`,
  )) as PreviewGeometry | null;
}

async function readNodeGeometry(client: CdpClient, page: string, id: string): Promise<NodeGeometry> {
  return (await evaluate(
    client,
    page,
    `(() => {
      const node = document.querySelector(${JSON.stringify(`[data-nodebraid-node-id="${id}"]`)});
      if (!node) throw new Error('Missing node element: ' + ${JSON.stringify(id)});
      const transform = node.getAttribute('transform') ?? '';
      const match = /translate\\(([^\\s)]+)\\s+([^\\s)]+)\\)/.exec(transform);
      if (!match) throw new Error('Unexpected node transform: ' + transform);
      const rect = node.querySelector('rect');
      if (!rect) throw new Error('Missing inner custom node rect: ' + ${JSON.stringify(id)});
      return {
        x: Number(match[1]),
        y: Number(match[2]),
        width: Number(rect.getAttribute('width')),
        height: Number(rect.getAttribute('height')),
      };
    })()`,
  )) as NodeGeometry;
}

async function readPortPosition(
  client: CdpClient,
  page: string,
  nodeId: string,
  portId: string,
): Promise<Readonly<{ cx: number; cy: number }>> {
  return (await evaluate(
    client,
    page,
    `(() => {
      const port = document.querySelector(${JSON.stringify(`[data-nodebraid-port-node-id="${nodeId}"][data-nodebraid-port-id="${portId}"]`)});
      if (!port) throw new Error('Missing port element.');
      return { cx: Number(port.getAttribute('cx')), cy: Number(port.getAttribute('cy')) };
    })()`,
  )) as Readonly<{ cx: number; cy: number }>;
}

async function readEdgePath(client: CdpClient, page: string, edgeId: string): Promise<string> {
  return String(
    await evaluate(
      client,
      page,
      `(() => {
        const path = document.querySelector(${JSON.stringify(`[data-nodebraid-edge-id="${edgeId}"] [data-nodebraid-edge-path]`)});
        if (!path) throw new Error('Missing edge path element.');
        return path.getAttribute('d') ?? '';
      })()`,
    ),
  );
}

async function readTogglePressed(client: CdpClient, page: string, label: string): Promise<string | null> {
  return (await evaluate(
    client,
    page,
    `document.querySelector(${JSON.stringify(`[aria-label="${label}"]`)})?.getAttribute('aria-pressed') ?? null`,
  )) as string | null;
}

async function clickControl(client: CdpClient, page: string, label: string): Promise<void> {
  await evaluate(
    client,
    page,
    `(() => {
      const control = document.querySelector(${JSON.stringify(`[aria-label="${label}"]`)});
      if (!(control instanceof HTMLButtonElement)) throw new Error('Missing control: ' + ${JSON.stringify(label)});
      control.click();
      return true;
    })()`,
  );
}

async function elementCenter(
  client: CdpClient,
  page: string,
  selector: string,
): Promise<Readonly<{ x: number; y: number }>> {
  return (await evaluate(
    client,
    page,
    `(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) throw new Error('Missing element: ' + ${JSON.stringify(selector)});
      const rect = element.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`,
  )) as Readonly<{ x: number; y: number }>;
}

async function dispatchClick(client: CdpClient, page: string, x: number, y: number, modifiers = 0): Promise<void> {
  await dispatchMouseMove(client, page, x, y, 0, modifiers);
  await dispatchMouseDown(client, page, x, y, modifiers);
  await dispatchMouseUp(client, page, x, y, modifiers);
}

async function dispatchMouseMove(
  client: CdpClient,
  page: string,
  x: number,
  y: number,
  buttons: number,
  modifiers = 0,
): Promise<void> {
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons, modifiers }, page);
}

async function dispatchMouseDown(client: CdpClient, page: string, x: number, y: number, modifiers = 0): Promise<void> {
  await client.send(
    'Input.dispatchMouseEvent',
    { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, modifiers },
    page,
  );
}

async function dispatchMouseUp(client: CdpClient, page: string, x: number, y: number, modifiers = 0): Promise<void> {
  await client.send(
    'Input.dispatchMouseEvent',
    { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, modifiers },
    page,
  );
}

async function dispatchEscapeKey(client: CdpClient, page: string): Promise<void> {
  await client.send(
    'Input.dispatchKeyEvent',
    { type: 'keyDown', key: 'Escape', code: 'Escape', modifiers: 0, windowsVirtualKeyCode: 27 },
    page,
  );
  await client.send(
    'Input.dispatchKeyEvent',
    { type: 'keyUp', key: 'Escape', code: 'Escape', modifiers: 0, windowsVirtualKeyCode: 27 },
    page,
  );
}

async function readMetrics(
  client: CdpClient,
  page: string,
  expected: Readonly<Record<string, string>>,
): Promise<Readonly<Record<string, string>>> {
  return (await evaluate(
    client,
    page,
    `new Promise((resolve, reject) => {
      const expected = ${JSON.stringify(expected)};
      const deadline = Date.now() + 5000;
      const read = () => {
        const actual = Object.fromEntries(Object.keys(expected).map((name) => [
          name,
          document.querySelector('[data-example-metric="' + name + '"]')?.textContent,
        ]));
        if (Object.entries(expected).every(([name, value]) => actual[name] === value)) return resolve(actual);
        if (Date.now() >= deadline) return reject(new Error(
          'Node resize metrics did not reach ' + JSON.stringify(expected) + '; actual=' + JSON.stringify(actual)
        ));
        setTimeout(read, 25);
      };
      read();
    })`,
  )) as Readonly<Record<string, string>>;
}

async function evaluate(client: CdpClient, page: string, expression: string): Promise<unknown> {
  const response = (await client.send(
    'Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true },
    page,
  )) as Readonly<{
    result: Readonly<{ value?: unknown; description?: string }>;
    exceptionDetails?: Readonly<{ text?: string; exception?: Readonly<{ description?: string }> }>;
  }>;
  if (response.exceptionDetails) {
    throw new Error(
      response.exceptionDetails.exception?.description ??
        response.exceptionDetails.text ??
        'Browser evaluation failed.',
    );
  }
  return response.result.value;
}
