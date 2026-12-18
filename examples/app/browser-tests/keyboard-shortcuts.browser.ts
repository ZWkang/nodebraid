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
const session = `nodebraid-keyboard-shortcuts-example-${process.pid}`;
const runAgentBrowser = createAgentBrowserRunner(agentBrowser, repositoryRoot, session);

const server = await createProductionAppServer(applicationRoot);

let client: CdpClient | undefined;
let browserContextId: string | undefined;
let scenarioFailure: unknown;

const cleanupErrors: unknown[] = [];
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
  // Use 1280x640 viewport so the page has vertical scroll overflow for Space scroll-prevention verification.
  await client.send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1280, height: 640, deviceScaleFactor: 1, mobile: false },
    page,
  );
  await client.send('Page.bringToFront', {}, page);
  await waitReady(client, page);
  await evaluate(
    client,
    page,
    `(() => {
      globalThis.__nodebraidKbUncaughtErrors = [];
      window.addEventListener('error', (event) => {
        globalThis.__nodebraidKbUncaughtErrors.push({
          type: 'error',
          message: event.message || String(event.error ?? ''),
        });
      });
      window.addEventListener('unhandledrejection', (event) => {
        globalThis.__nodebraidKbUncaughtErrors.push({
          type: 'unhandledrejection',
          message: String(event.reason ?? ''),
        });
      });
      return true;
    })()`,
  );
  await readMetrics(client, page, { revision: '1', nodes: '3', edges: '1', selection: 'None', history: 'Undo / —' });

  // 1. Pressing Redo shortcuts on an empty redo stack does not surface an error card, uncaught error, or mutate state.
  await clickNode(client, page, 'example-discover');
  await readMetrics(client, page, { selection: 'example-discover', revision: '1' });
  await dispatchKey(client, page, 'Z', 'KeyZ', 90, { modifiers: 12 });
  await dispatchKey(client, page, 'y', 'KeyY', 89, { modifiers: 2 });
  await waitIdleFrame(client, page);
  assert.equal(await evaluate(client, page, `Boolean(document.querySelector('.error-card'))`), false);
  assert.deepEqual(await evaluate(client, page, 'globalThis.__nodebraidKbUncaughtErrors'), []);
  await readMetrics(client, page, { revision: '1', nodes: '3', edges: '1', history: 'Undo / —' });

  // 2. Ctrl/Cmd+X Cut writes fragment to clipboard, removes node + incident edge atomically, clears selection,
  //    and supports single-step Undo (Cmd+Z), Redo (Cmd+Shift+Z and Ctrl+Y), and Paste (Cmd+V).
  await installKeyObservation(client, page, 'cut', 'KeyX');
  await dispatchKey(client, page, 'x', 'KeyX', 88, { modifiers: 4 });
  await readMetrics(client, page, { revision: '2', nodes: '2', edges: '0', selection: 'None', history: 'Undo / —' });
  assert.deepEqual(await evaluate(client, page, 'globalThis.__nodebraidKbKeycut'), {
    trusted: true,
    defaultPrevented: true,
  });
  const cutEnvelope = JSON.parse(String(await evaluate(client, page, 'navigator.clipboard.readText()'))) as Readonly<{
    type: string;
    fragment: Readonly<{ nodes: readonly Readonly<{ id: string }>[] }>;
  }>;
  assert.equal(cutEnvelope.type, 'nodebraid.examples/canvas-fragment');
  assert.deepEqual(
    cutEnvelope.fragment.nodes.map((node) => node.id),
    ['example-discover'],
  );

  // Single Cmd+Z restores both example-discover and example-initial-edge.
  await installKeyObservation(client, page, 'undo', 'KeyZ');
  await dispatchKey(client, page, 'z', 'KeyZ', 90, { modifiers: 4 });
  await readMetrics(client, page, { revision: '3', nodes: '3', edges: '1', history: 'Undo / Redo' });
  assert.deepEqual(await evaluate(client, page, 'globalThis.__nodebraidKbKeyundo'), {
    trusted: true,
    defaultPrevented: true,
  });

  // Cmd+Shift+Z re-applies the Cut.
  await installKeyObservation(client, page, 'redoShift', 'KeyZ');
  await dispatchKey(client, page, 'Z', 'KeyZ', 90, { modifiers: 12 });
  await readMetrics(client, page, { revision: '4', nodes: '2', edges: '0', history: 'Undo / —' });
  assert.deepEqual(await evaluate(client, page, 'globalThis.__nodebraidKbKeyredoShift'), {
    trusted: true,
    defaultPrevented: true,
  });

  // Ctrl+Z undoes again, and Ctrl+Y redoes via secondaryRedoShortcut.
  await dispatchKey(client, page, 'z', 'KeyZ', 90, { modifiers: 2 });
  await readMetrics(client, page, { revision: '5', nodes: '3', edges: '1', history: 'Undo / Redo' });
  await installKeyObservation(client, page, 'redoY', 'KeyY');
  await dispatchKey(client, page, 'y', 'KeyY', 89, { modifiers: 2 });
  await readMetrics(client, page, { revision: '6', nodes: '2', edges: '0', history: 'Undo / —' });
  assert.deepEqual(await evaluate(client, page, 'globalThis.__nodebraidKbKeyredoY'), {
    trusted: true,
    defaultPrevented: true,
  });

  // Mod+V pastes the cut node back onto the canvas.
  await dispatchKey(client, page, 'v', 'KeyV', 86, { modifiers: 4 });
  await readMetrics(client, page, { revision: '7', nodes: '3', edges: '0' });

  // Undo back to clean 3-node, 1-edge state for subsequent assertions.
  await dispatchKey(client, page, 'z', 'KeyZ', 90, { modifiers: 4 });
  await dispatchKey(client, page, 'z', 'KeyZ', 90, { modifiers: 4 });
  await readMetrics(client, page, { revision: '9', nodes: '3', edges: '1', history: 'Undo / Redo' });

  // 3. Clipboard write permission failure during Cut must NOT mutate Kernel or Selection.
  await clickNode(client, page, 'example-ship');
  await readMetrics(client, page, { selection: 'example-ship', revision: '9' });
  await setClipboardPermission(client, browserContextId, 'denied');
  await dispatchKey(client, page, 'x', 'KeyX', 88, { modifiers: 4 });
  await readMetrics(client, page, {
    revision: '9',
    nodes: '3',
    edges: '1',
    selection: 'example-ship',
    'clipboard-failure': 'TRANSPORT_WRITE_FAILED:NotAllowedError',
  });
  await setClipboardPermission(client, browserContextId, 'granted');

  // 4. Backspace deletes Selection; modified Backspace/Delete do NOT; native <input> Backspace stays native.
  for (const modifiers of [1, 2, 4, 8]) {
    await dispatchKey(client, page, 'Backspace', 'Backspace', 8, { modifiers });
    await dispatchKey(client, page, 'Delete', 'Delete', 46, { modifiers });
  }
  await waitIdleFrame(client, page);
  await readMetrics(client, page, { revision: '9', nodes: '3', selection: 'example-ship' });

  // Typing and Backspace inside search <input> edits the input without deleting example-ship.
  await evaluate(
    client,
    page,
    `(() => {
      const input = document.querySelector('[aria-label="Search nodes by title"]');
      if (!(input instanceof HTMLInputElement)) throw new Error('Missing search input.');
      input.focus();
      input.value = 'ship';
      input.setSelectionRange(4, 4);
      return true;
    })()`,
  );
  await dispatchKey(client, page, 'Backspace', 'Backspace', 8);
  assert.equal(
    await evaluate(client, page, `document.querySelector('[aria-label="Search nodes by title"]')?.value`),
    'shi',
  );
  await readMetrics(client, page, { revision: '9', nodes: '3', selection: 'example-ship' });

  // Focus canvas and press unmodified Backspace -> removes example-ship; Cmd+Z restores it.
  await clickNode(client, page, 'example-ship');
  await dispatchKey(client, page, 'Backspace', 'Backspace', 8);
  await readMetrics(client, page, { revision: '10', nodes: '2', selection: 'None' });
  await dispatchKey(client, page, 'z', 'KeyZ', 90, { modifiers: 4 });
  await readMetrics(client, page, { revision: '11', nodes: '3', history: 'Undo / Redo' });

  // 5. Read-only mode blocks Cut (Mod+X), Undo (Mod+Z), Redo (Mod+Shift+Z / Mod+Y), and Backspace.
  await clickControl(client, page, 'Read-only mode');
  await clickNode(client, page, 'example-ship');
  await readMetrics(client, page, { selection: 'example-ship', revision: '11', nodes: '3' });
  await dispatchKey(client, page, 'x', 'KeyX', 88, { modifiers: 4 });
  await dispatchKey(client, page, 'z', 'KeyZ', 90, { modifiers: 4 });
  await dispatchKey(client, page, 'Z', 'KeyZ', 90, { modifiers: 12 });
  await dispatchKey(client, page, 'y', 'KeyY', 89, { modifiers: 2 });
  await dispatchKey(client, page, 'Backspace', 'Backspace', 8);
  await waitIdleFrame(client, page);
  await readMetrics(client, page, { revision: '11', nodes: '3', selection: 'example-ship' });
  await clickControl(client, page, 'Read-only mode');

  // 6. Non-repeating shortcut (Mod+D duplicate with autoRepeat: true) is still rejected while ArrowRight repeat runs.
  await clickNode(client, page, 'example-ship');
  await dispatchKey(client, page, 'd', 'KeyD', 68, { modifiers: 4, autoRepeat: true });
  await waitIdleFrame(client, page);
  await readMetrics(client, page, { revision: '11', nodes: '3' });
  await dispatchKey(client, page, 'ArrowRight', 'ArrowRight', 39, { autoRepeat: true });
  await readMetrics(client, page, { revision: '12', nodes: '3' });

  // 7. Holding Space on focused canvas prevents page scrolling in a scrollable viewport.
  const isScrollable = Boolean(
    await evaluate(client, page, `document.documentElement.scrollHeight > window.innerHeight`),
  );
  assert.equal(isScrollable, true, 'Expected scrollable page for Space scroll-prevention check.');
  await evaluate(
    client,
    page,
    `document.querySelector('.canvas-target')?.focus({ preventScroll: true }); window.scrollTo(0, 0); true`,
  );
  await installKeyObservation(client, page, 'space', 'Space');
  await dispatchKey(client, page, ' ', 'Space', 32, { holdOnly: true });
  await dispatchKey(client, page, ' ', 'Space', 32, { autoRepeat: true, holdOnly: true });
  await waitIdleFrame(client, page);
  assert.deepEqual(await evaluate(client, page, 'globalThis.__nodebraidKbKeyspace'), {
    trusted: true,
    defaultPrevented: true,
  });
  assert.equal(await evaluate(client, page, 'window.scrollY'), 0);
  await dispatchKey(client, page, ' ', 'Space', 32, { upOnly: true });

  // 8. Undoing all the way to an empty undo stack and pressing Cmd+Z again stays clean with no error card or uncaught error.
  await dispatchKey(client, page, 'z', 'KeyZ', 90, { modifiers: 4 });
  await dispatchKey(client, page, 'z', 'KeyZ', 90, { modifiers: 4 });
  await readMetrics(client, page, { revision: '14', nodes: '0', edges: '0', history: '— / Redo' });
  await dispatchKey(client, page, 'z', 'KeyZ', 90, { modifiers: 4 });
  await waitIdleFrame(client, page);
  assert.equal(await evaluate(client, page, `Boolean(document.querySelector('.error-card'))`), false);
  assert.deepEqual(await evaluate(client, page, 'globalThis.__nodebraidKbUncaughtErrors'), []);
  await readMetrics(client, page, { revision: '14', nodes: '0', edges: '0', history: '— / Redo' });

  console.info('Keyboard shortcuts browser workflow passed.');
} catch (error) {
  scenarioFailure = error;
} finally {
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
}
if (scenarioFailure && cleanupErrors.length > 0) {
  throw new AggregateError([scenarioFailure, ...cleanupErrors], 'Keyboard shortcuts browser test and cleanup failed.');
}
if (scenarioFailure) throw scenarioFailure;
if (cleanupErrors.length === 1) throw cleanupErrors[0];
if (cleanupErrors.length > 1) throw new AggregateError(cleanupErrors, 'Keyboard shortcuts browser cleanup failed.');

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
  await evaluate(
    client,
    page,
    `new Promise((resolve, reject) => {
      const deadline = Date.now() + 5000;
      const read = () => {
        const status = document.querySelector('[data-example-status]')?.getAttribute('data-example-status');
        if (status === 'ready') return resolve(true);
        if (Date.now() >= deadline) return reject(new Error('Example did not become ready.'));
        setTimeout(read, 25);
      };
      read();
    })`,
  );
}

async function waitIdleFrame(client: CdpClient, page: string): Promise<void> {
  await evaluate(
    client,
    page,
    `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`,
  );
}

async function clickNode(client: CdpClient, page: string, id: string): Promise<void> {
  const center = (await evaluate(
    client,
    page,
    `(() => {
      const el = document.querySelector(${JSON.stringify(`[data-nodebraid-node-id="${id}"]`)});
      if (!el) throw new Error('Missing node: ' + ${JSON.stringify(id)});
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const rect = el.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`,
  )) as Readonly<{ x: number; y: number }>;
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: center.x, y: center.y, buttons: 0 }, page);
  await client.send(
    'Input.dispatchMouseEvent',
    { type: 'mousePressed', x: center.x, y: center.y, button: 'left', buttons: 1, clickCount: 1 },
    page,
  );
  await client.send(
    'Input.dispatchMouseEvent',
    { type: 'mouseReleased', x: center.x, y: center.y, button: 'left', buttons: 0, clickCount: 1 },
    page,
  );
}

async function clickControl(client: CdpClient, page: string, label: string): Promise<void> {
  await evaluate(
    client,
    page,
    `(() => {
      const control = document.querySelector('[aria-label=' + ${JSON.stringify(JSON.stringify(label))} + ']');
      if (!(control instanceof HTMLButtonElement)) throw new Error('Missing control: ' + ${JSON.stringify(label)});
      control.click();
      return true;
    })()`,
  );
}

async function dispatchKey(
  client: CdpClient,
  page: string,
  key: string,
  code: string,
  windowsVirtualKeyCode: number,
  options: Readonly<{ modifiers?: number; autoRepeat?: boolean; holdOnly?: boolean; upOnly?: boolean }> = {},
): Promise<void> {
  const modifiers = options.modifiers ?? 0;
  if (!options.upOnly) {
    await client.send(
      'Input.dispatchKeyEvent',
      {
        type: 'keyDown',
        key,
        code,
        modifiers,
        windowsVirtualKeyCode,
        autoRepeat: options.autoRepeat ?? false,
      },
      page,
    );
  }
  if (!options.holdOnly) {
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers, windowsVirtualKeyCode }, page);
  }
}

async function installKeyObservation(client: CdpClient, page: string, name: string, code: string): Promise<void> {
  await evaluate(
    client,
    page,
    `(() => {
      globalThis.__nodebraidKbKey${name} = { trusted: false, defaultPrevented: false };
      document.querySelector('.canvas-target')?.addEventListener('keydown', (event) => {
        if (event.code === ${JSON.stringify(code)}) {
          globalThis.__nodebraidKbKey${name} = {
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
          'Keyboard shortcuts metrics did not reach ' + JSON.stringify(expected) + '; actual=' + JSON.stringify(actual)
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
