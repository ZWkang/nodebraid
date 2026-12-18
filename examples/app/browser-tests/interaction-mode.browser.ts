import assert from 'node:assert/strict';
import { resolve } from 'node:path';

import {
  CdpClient,
  createAgentBrowserRunner,
  createProductionAppServer,
  readAgentBrowserCdpUrl,
} from './browser-test-harness';

const applicationRoot = resolve(import.meta.dir, '..');
const repositoryRoot = resolve(applicationRoot, '../..');
const agentBrowser = resolve(repositoryRoot, 'node_modules/.bin/agent-browser');
const session = `nodebraid-interaction-mode-example-${process.pid}`;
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
  await setClipboardPermission(client, browserContextId, 'granted');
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

  // 1. Initial mode is edit.
  assert.equal(await readMode(client, page), 'edit');
  assert.equal(await readTogglePressed(client, page), 'false');
  await readMetrics(client, page, { revision: '1', nodes: '3', edges: '1', selection: 'None', zoom: '1.00×' });

  // 2. Toggle into read-only mode.
  await clickControl(client, page, 'Read-only mode');
  assert.equal(await readMode(client, page), 'read-only');
  assert.equal(await readTogglePressed(client, page), 'true');

  // 3. Allowed interactions in read-only mode: click, shift-select, Ctrl/Cmd+A, Ctrl/Cmd+C, box-select, pan, wheel zoom.
  const discoverCenter = await elementCenter(client, page, '[data-nodebraid-node-id="example-discover"]');
  const composeCenter = await elementCenter(client, page, '[data-nodebraid-node-id="example-compose"]');
  await dispatchClick(client, page, discoverCenter.x, discoverCenter.y);
  await readMetrics(client, page, { selection: 'example-discover', revision: '1' });

  await dispatchClick(client, page, composeCenter.x, composeCenter.y, 8);
  await readMetrics(client, page, { selection: 'example-compose, example-discover', revision: '1' });

  // Ctrl/Cmd+A selects all 3 nodes.
  await dispatchModKey(client, page, 'a', 'KeyA', 65);
  await readMetrics(client, page, {
    selection: 'example-compose, example-discover, example-ship',
    revision: '1',
  });

  // Ctrl/Cmd+C copies selection to clipboard in read-only mode.
  await installKeyObservation(client, page, 'copy', 'KeyC', true);
  await dispatchModKey(client, page, 'c', 'KeyC', 67);
  assert.deepEqual(await evaluate(client, page, 'globalThis.__nodebraidModeKeycopy'), {
    trusted: true,
    defaultPrevented: true,
  });
  const copiedText = String(await evaluate(client, page, 'navigator.clipboard.readText()'));
  const copiedEnvelope = JSON.parse(copiedText) as {
    type: string;
    fragment: { nodes: { id: string }[] };
  };
  assert.equal(copiedEnvelope.type, 'nodebraid.examples/canvas-fragment');
  assert.equal(copiedEnvelope.fragment.nodes.length, 3);

  // Box-selection across empty canvas selects example-discover.
  const canvasBox = await elementRect(client, page, '.canvas-target');
  await dispatchDrag(
    client,
    page,
    { x: canvasBox.left + 40, y: canvasBox.top + 60 },
    { x: canvasBox.left + 260, y: canvasBox.top + 220 },
  );
  await readMetrics(client, page, { selection: 'example-discover', revision: '1' });

  // Wheel zoom and auxiliary drag pan still update viewport.
  const beforeTransform = await readViewportTransform(client, page);
  await client.send(
    'Input.dispatchMouseEvent',
    { type: 'mouseWheel', x: canvasBox.left + 300, y: canvasBox.top + 200, deltaX: 0, deltaY: -80 },
    page,
  );
  await waitForIdleFrame(client, page);
  const zoomedTransform = await readViewportTransform(client, page);
  assert.notEqual(zoomedTransform, beforeTransform);

  await dispatchAuxDrag(
    client,
    page,
    { x: canvasBox.left + 500, y: canvasBox.top + 400 },
    { x: canvasBox.left + 560, y: canvasBox.top + 440 },
  );
  const pannedTransform = await readViewportTransform(client, page);
  assert.notEqual(pannedTransform, zoomedTransform);

  await clickControl(client, page, 'Reset view');
  await readMetrics(client, page, { zoom: '1.00×' });

  // 4. Blocked interactions in read-only mode: node drag, connection, edge reconnection, Delete, Duplicate, Paste, Arrow nudge, Place node.
  const beforePos = await readNodePosition(client, page, 'example-discover');
  const dragStart = await elementCenter(client, page, '[data-nodebraid-node-id="example-discover"]');
  await dispatchDrag(client, page, dragStart, { x: dragStart.x + 120, y: dragStart.y + 80 });
  await waitForIdleFrame(client, page);
  assert.deepEqual(await readNodePosition(client, page, 'example-discover'), beforePos);
  await readMetrics(client, page, { revision: '1', nodes: '3', edges: '1', selection: 'example-discover' });

  // Connection drag from source port to target port is blocked.
  const sourcePort = await elementCenter(
    client,
    page,
    '[data-nodebraid-port-node-id="example-compose"][data-nodebraid-port-id="output"]',
  );
  const targetPort = await elementCenter(
    client,
    page,
    '[data-nodebraid-port-node-id="example-ship"][data-nodebraid-port-id="input"]',
  );
  await dispatchDrag(client, page, sourcePort, targetPort);
  await waitForIdleFrame(client, page);
  await readMetrics(client, page, { revision: '1', edges: '1' });

  // Edge reconnection handle drag on selected edge is blocked.
  const edgePath = await elementCenter(
    client,
    page,
    '[data-nodebraid-edge-id="example-initial-edge"] [data-nodebraid-edge-path]',
  );
  await dispatchClick(client, page, edgePath.x, edgePath.y);
  await readMetrics(client, page, { selection: 'example-initial-edge', revision: '1' });
  const targetHandle = await elementCenter(
    client,
    page,
    '[data-nodebraid-edge-endpoint-edge-id="example-initial-edge"][data-nodebraid-edge-endpoint="target"]',
  );
  await dispatchDrag(client, page, targetHandle, targetPort);
  await waitForIdleFrame(client, page);
  await readMetrics(client, page, { revision: '1', edges: '1' });

  // Re-select discover node, verify Delete, Mod+D, Mod+V, and ArrowRight are all blocked.
  await dispatchClick(client, page, dragStart.x, dragStart.y);
  await readMetrics(client, page, { selection: 'example-discover', revision: '1' });

  await dispatchKey(client, page, 'Delete', 'Delete', 46);
  await waitForIdleFrame(client, page);
  await readMetrics(client, page, { revision: '1', nodes: '3', edges: '1', selection: 'example-discover' });

  await installKeyObservation(client, page, 'dup', 'KeyD', true);
  await dispatchModKey(client, page, 'd', 'KeyD', 68);
  assert.deepEqual(await evaluate(client, page, 'globalThis.__nodebraidModeKeydup'), {
    trusted: true,
    defaultPrevented: true,
  });
  await waitForIdleFrame(client, page);
  await readMetrics(client, page, { revision: '1', nodes: '3' });

  await installKeyObservation(client, page, 'paste', 'KeyV', true);
  await dispatchModKey(client, page, 'v', 'KeyV', 86);
  assert.deepEqual(await evaluate(client, page, 'globalThis.__nodebraidModeKeypaste'), {
    trusted: true,
    defaultPrevented: true,
  });
  await waitForIdleFrame(client, page);
  await readMetrics(client, page, { revision: '1', nodes: '3' });

  await installKeyObservation(client, page, 'arrow', 'ArrowRight', false);
  await dispatchKey(client, page, 'ArrowRight', 'ArrowRight', 39);
  assert.deepEqual(await evaluate(client, page, 'globalThis.__nodebraidModeKeyarrow'), {
    trusted: true,
    defaultPrevented: true,
  });
  await waitForIdleFrame(client, page);
  assert.deepEqual(await readNodePosition(client, page, 'example-discover'), beforePos);
  await readMetrics(client, page, { revision: '1' });

  // Double-click inline title editor is blocked in read-only mode.
  await dispatchDoubleClick(client, page, dragStart.x, dragStart.y);
  await waitForIdleFrame(client, page);
  assert.equal(await evaluate(client, page, `document.querySelector('[aria-label="Edit node title"]')`), null);

  // Place node in read-only mode fails with READ_ONLY alert and remains idle.
  await clickControl(client, page, 'Place node');
  await waitForIdleFrame(client, page);
  assert.equal(
    await evaluate(
      client,
      page,
      `document.querySelector('[data-example-placement]')?.getAttribute('data-example-placement')`,
    ),
    'idle',
  );
  const placementAlert = String(
    await evaluate(client, page, `document.querySelector('.node-creation [role="alert"]')?.textContent ?? ''`),
  );
  assert.match(placementAlert, /read-only/i);

  // 5. Armed placement in edit mode cancels immediately when toggling to read-only.
  await clickControl(client, page, 'Read-only mode');
  assert.equal(await readMode(client, page), 'edit');
  await clickControl(client, page, 'Place node');
  assert.equal(
    await evaluate(
      client,
      page,
      `document.querySelector('[data-example-placement]')?.getAttribute('data-example-placement')`,
    ),
    'waiting',
  );
  await clickControl(client, page, 'Read-only mode');
  assert.equal(await readMode(client, page), 'read-only');
  await waitForCondition(
    client,
    page,
    `document.querySelector('[data-example-placement]')?.getAttribute('data-example-placement') === 'idle'`,
  );
  await dispatchClick(client, page, canvasBox.left + 720, canvasBox.top + 480);
  await waitForIdleFrame(client, page);
  await readMetrics(client, page, { revision: '1', nodes: '3' });

  // 5b. Open inline node title editor in edit mode is dismissed immediately when toggling to read-only.
  await clickControl(client, page, 'Read-only mode');
  assert.equal(await readMode(client, page), 'edit');
  await dispatchDoubleClick(client, page, dragStart.x, dragStart.y);
  await waitForCondition(client, page, `document.querySelector('[aria-label="Edit node title"]') !== null`);
  await clickControl(client, page, 'Read-only mode');
  assert.equal(await readMode(client, page), 'read-only');
  await waitForCondition(client, page, `document.querySelector('[aria-label="Edit node title"]') === null`);
  await readMetrics(client, page, { revision: '1', nodes: '3' });

  // 6. Toggle back to edit mode and verify node editing resumes cleanly.
  await clickControl(client, page, 'Read-only mode');
  assert.equal(await readMode(client, page), 'edit');
  await dispatchClick(client, page, dragStart.x, dragStart.y);
  await readMetrics(client, page, { selection: 'example-discover' });
  await dispatchKey(client, page, 'ArrowRight', 'ArrowRight', 39);
  await readMetrics(client, page, { revision: '2', history: 'Undo / —' });
  assert.deepEqual(await readNodePosition(client, page, 'example-discover'), {
    x: beforePos.x + 8,
    y: beforePos.y,
  });
} catch (error) {
  scenarioFailure = error;
} finally {
  const failures: unknown[] = scenarioFailure === undefined ? [] : [scenarioFailure];
  try {
    if (client && browserContextId) {
      await client.send('Target.disposeBrowserContext', { browserContextId });
    }
  } catch (error) {
    failures.push(error);
  }
  try {
    client?.close();
  } catch (error) {
    failures.push(error);
  }
  try {
    await runAgentBrowser(['close']);
  } catch (error) {
    failures.push(error);
  }
  try {
    await server.stop(true);
  } catch (error) {
    failures.push(error);
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, 'Interaction mode browser scenario and cleanup failed.');
}

async function setClipboardPermission(
  client: CdpClient,
  contextId: string,
  setting: 'granted' | 'denied',
): Promise<void> {
  for (const name of ['clipboard-read', 'clipboard-write']) {
    await client.send('Browser.setPermission', {
      permission: { name },
      setting,
      origin: server.url.origin,
      embeddedOrigin: server.url.origin,
      browserContextId: contextId,
    });
  }
}

async function waitReady(client: CdpClient, page: string): Promise<void> {
  await waitForCondition(
    client,
    page,
    `document.querySelector('[data-example-status]')?.getAttribute('data-example-status') === 'ready'`,
  );
}

async function waitForCondition(client: CdpClient, page: string, expression: string): Promise<void> {
  await evaluate(
    client,
    page,
    `new Promise((resolve, reject) => {
      const deadline = Date.now() + 5000;
      const check = () => {
        if (${expression}) return resolve(true);
        if (Date.now() >= deadline) return reject(new Error('Condition timed out: ' + ${JSON.stringify(expression)}));
        setTimeout(check, 25);
      };
      check();
    })`,
  );
}

async function waitForIdleFrame(client: CdpClient, page: string): Promise<void> {
  await evaluate(
    client,
    page,
    `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`,
  );
}

async function readMode(client: CdpClient, page: string): Promise<string> {
  return String(
    await evaluate(client, page, `document.querySelector('main')?.getAttribute('data-interaction-mode') ?? ''`),
  );
}

async function readTogglePressed(client: CdpClient, page: string): Promise<string> {
  return String(
    await evaluate(
      client,
      page,
      `document.querySelector('[aria-label="Read-only mode"]')?.getAttribute('aria-pressed') ?? ''`,
    ),
  );
}

async function readViewportTransform(client: CdpClient, page: string): Promise<string> {
  return String(
    await evaluate(
      client,
      page,
      `document.querySelector('[data-nodebraid-renderer-svg-root]')?.getAttribute('transform') ?? ''`,
    ),
  );
}

async function readNodePosition(
  client: CdpClient,
  page: string,
  nodeId: string,
): Promise<{ readonly x: number; readonly y: number }> {
  return (await evaluate(
    client,
    page,
    `(() => {
      const node = document.querySelector('[data-nodebraid-node-id=${JSON.stringify(nodeId)}]');
      if (!node) throw new Error('Missing node ' + ${JSON.stringify(nodeId)});
      const matrix = node.transform.baseVal.getItem(0).matrix;
      return { x: matrix.e, y: matrix.f };
    })()`,
  )) as { readonly x: number; readonly y: number };
}

async function elementRect(
  client: CdpClient,
  page: string,
  selector: string,
): Promise<{ readonly left: number; readonly top: number; readonly width: number; readonly height: number }> {
  return (await evaluate(
    client,
    page,
    `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('Missing element ' + ${JSON.stringify(selector)});
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    })()`,
  )) as { readonly left: number; readonly top: number; readonly width: number; readonly height: number };
}

async function elementCenter(
  client: CdpClient,
  page: string,
  selector: string,
): Promise<{ readonly x: number; readonly y: number }> {
  const rect = await elementRect(client, page, selector);
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

async function clickControl(client: CdpClient, page: string, label: string): Promise<void> {
  await evaluate(
    client,
    page,
    `(() => {
      const control = document.querySelector('[aria-label=${JSON.stringify(label)}]');
      if (!(control instanceof HTMLButtonElement)) throw new Error('Missing control: ' + ${JSON.stringify(label)});
      control.click();
      return true;
    })()`,
  );
}

async function dispatchClick(client: CdpClient, page: string, x: number, y: number, modifiers = 0): Promise<void> {
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0, modifiers }, page);
  await client.send(
    'Input.dispatchMouseEvent',
    { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, modifiers },
    page,
  );
  await client.send(
    'Input.dispatchMouseEvent',
    { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, modifiers },
    page,
  );
}

async function dispatchDoubleClick(client: CdpClient, page: string, x: number, y: number): Promise<void> {
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 }, page);
  for (const clickCount of [1, 2]) {
    await client.send(
      'Input.dispatchMouseEvent',
      { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount },
      page,
    );
    await client.send(
      'Input.dispatchMouseEvent',
      { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount },
      page,
    );
  }
}

async function dispatchDrag(
  client: CdpClient,
  page: string,
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
): Promise<void> {
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y, buttons: 0 }, page);
  await client.send(
    'Input.dispatchMouseEvent',
    { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 },
    page,
  );
  const midX = (from.x + to.x) / 2;
  const midY = (from.y + to.y) / 2;
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: midX, y: midY, buttons: 1 }, page);
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to.x, y: to.y, buttons: 1 }, page);
  await client.send(
    'Input.dispatchMouseEvent',
    { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', buttons: 0, clickCount: 1 },
    page,
  );
}

async function dispatchAuxDrag(
  client: CdpClient,
  page: string,
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
): Promise<void> {
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y, buttons: 0 }, page);
  await client.send(
    'Input.dispatchMouseEvent',
    { type: 'mousePressed', x: from.x, y: from.y, button: 'middle', buttons: 4, clickCount: 1 },
    page,
  );
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to.x, y: to.y, buttons: 4 }, page);
  await client.send(
    'Input.dispatchMouseEvent',
    { type: 'mouseReleased', x: to.x, y: to.y, button: 'middle', buttons: 0, clickCount: 1 },
    page,
  );
}

async function dispatchModKey(
  client: CdpClient,
  page: string,
  key: string,
  code: string,
  windowsVirtualKeyCode: number,
): Promise<void> {
  await client.send(
    'Input.dispatchKeyEvent',
    { type: 'keyDown', key, code, modifiers: 4, windowsVirtualKeyCode },
    page,
  );
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers: 4, windowsVirtualKeyCode }, page);
}

async function dispatchKey(
  client: CdpClient,
  page: string,
  key: string,
  code: string,
  windowsVirtualKeyCode: number,
): Promise<void> {
  await client.send(
    'Input.dispatchKeyEvent',
    { type: 'keyDown', key, code, modifiers: 0, windowsVirtualKeyCode },
    page,
  );
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers: 0, windowsVirtualKeyCode }, page);
}

async function installKeyObservation(
  client: CdpClient,
  page: string,
  name: string,
  code: string,
  expectMeta: boolean,
): Promise<void> {
  await evaluate(
    client,
    page,
    `(() => {
      globalThis.__nodebraidModeKey${name} = { trusted: false, defaultPrevented: false };
      document.querySelector('.canvas-target')?.addEventListener('keydown', (event) => {
        if (event.code === ${JSON.stringify(code)} && Boolean(event.metaKey) === ${JSON.stringify(expectMeta)}) {
          globalThis.__nodebraidModeKey${name} = {
            trusted: event.isTrusted,
            defaultPrevented: event.defaultPrevented,
          };
        }
      }, { once: true });
      return true;
    })()`,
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
          'Interaction mode metrics did not reach ' + JSON.stringify(expected) + '; actual=' + JSON.stringify(actual)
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
