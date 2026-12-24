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
const session = `nodebraid-accessibility-example-${process.pid}`;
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
    { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
    page,
  );
  await client.send('Page.bringToFront', {}, page);
  await waitReady(client, page);

  // 1. Verify root SVG ARIA attributes and focus entry via real keyboard Tab without mouse.
  const rootMeta = (await evaluate(
    client,
    page,
    `(() => {
      const svg = document.querySelector('svg.canvas-target');
      const live = svg?.querySelector('[data-nodebraid-status-announcer]');
      return {
        tabindex: svg?.getAttribute('tabindex') ?? null,
        role: svg?.getAttribute('role') ?? null,
        ariaLabel: svg?.getAttribute('aria-label') ?? null,
        liveRole: live?.getAttribute('role') ?? null,
        livePolite: live?.getAttribute('aria-live') ?? null,
      };
    })()`,
  )) as Record<string, string | null>;
  assert.deepEqual(rootMeta, {
    tabindex: '0',
    role: 'application',
    ariaLabel: 'Canvas',
    liveRole: 'status',
    livePolite: 'polite',
  });

  // Start focus on the first button in the document and press Tab until svg.canvas-target receives focus.
  await evaluate(
    client,
    page,
    `(() => {
      const btn = document.querySelector('button');
      if (!btn) throw new Error('Expected a focusable button before the canvas.');
      btn.focus();
      return true;
    })()`,
  );
  let reachedCanvas = false;
  for (let step = 0; step < 60; step += 1) {
    await dispatchKey(client, page, 'Tab', 'Tab', 9);
    const focused = (await evaluate(
      client,
      page,
      `document.activeElement === document.querySelector('svg.canvas-target')`,
    )) as boolean;
    if (focused) {
      reachedCanvas = true;
      break;
    }
  }
  assert.equal(reachedCanvas, true, 'Expected Tab from page controls to focus the SVG canvas.');

  // 2. Traverse nodes & edge in canonical order via Tab / Shift+Tab, checking aria-selected, aria-activedescendant, and aria-live.
  await dispatchKey(client, page, 'Tab', 'Tab', 9);
  const firstStep = await readAccessibilityState(client, page);
  assert.equal(firstStep.selectedNodeIds.join(','), 'example-compose');
  assert.equal(firstStep.activeDescendantValid, true);
  assert.equal(firstStep.activeDescendantEntityId, 'example-compose');
  assert.equal(firstStep.selectedCount, 1);
  assert.ok(firstStep.liveText.startsWith('Selected '));

  await dispatchKey(client, page, 'Tab', 'Tab', 9);
  const secondStep = await readAccessibilityState(client, page);
  assert.equal(secondStep.selectedNodeIds.join(','), 'example-discover');
  assert.equal(secondStep.activeDescendantValid, true);
  assert.equal(secondStep.activeDescendantEntityId, 'example-discover');

  await dispatchKey(client, page, 'Tab', 'Tab', 9);
  const thirdStep = await readAccessibilityState(client, page);
  assert.equal(thirdStep.selectedNodeIds.join(','), 'example-ship');
  assert.equal(thirdStep.activeDescendantValid, true);

  await dispatchKey(client, page, 'Tab', 'Tab', 9);
  const edgeStep = await readAccessibilityState(client, page);
  assert.equal(edgeStep.selectedEdgeIds.join(','), 'example-initial-edge');
  assert.equal(edgeStep.activeDescendantValid, true);
  assert.equal(edgeStep.activeDescendantEntityId, 'example-initial-edge');

  // Shift+Tab moves back to example-ship.
  await dispatchKey(client, page, 'Tab', 'Tab', 9, { modifiers: 8 });
  const backStep = await readAccessibilityState(client, page);
  assert.equal(backStep.selectedNodeIds.join(','), 'example-ship');
  assert.equal(backStep.activeDescendantEntityId, 'example-ship');

  // 3. Press Enter on the single-selected node to activate inline title editing, then Escape to cancel.
  await dispatchKey(client, page, 'Enter', 'Enter', 13);
  await waitFor(
    client,
    page,
    `Boolean(document.querySelector('input[aria-label="Edit node title"]'))`,
    'inline title editor on Enter',
  );
  await dispatchKey(client, page, 'Escape', 'Escape', 27);
  await waitFor(
    client,
    page,
    `!document.querySelector('input[aria-label="Edit node title"]')`,
    'inline title editor closed on Escape',
  );

  // Refocus canvas, Delete selected node, verify aria-activedescendant clears, then Undo (Ctrl+Z).
  await evaluate(client, page, `(document.querySelector('svg.canvas-target')).focus()`);
  await dispatchKey(client, page, 'Delete', 'Delete', 46);
  await waitFor(
    client,
    page,
    `document.querySelectorAll('svg.canvas-target [data-nodebraid-node-id]').length === 2`,
    'node deleted via Delete key',
  );
  const afterDelete = await readAccessibilityState(client, page);
  assert.equal(afterDelete.activeDescendant, null);
  assert.equal(afterDelete.selectedCount, 0);

  await dispatchKey(client, page, 'z', 'KeyZ', 90, { modifiers: 2 });
  await waitFor(
    client,
    page,
    `document.querySelectorAll('svg.canvas-target [data-nodebraid-node-id]').length === 3`,
    'node restored via Ctrl+Z',
  );

  // 4. Viewport zoom shortcuts: Ctrl+= (zoom in), Ctrl+- (zoom out), Ctrl+0 (reset 100%), Ctrl+1 (fit view).
  const initialZoom = await readViewportZoom(client, page);
  assert.equal(initialZoom, 1);

  await dispatchKey(client, page, '=', 'Equal', 187, { modifiers: 2 });
  const zoomedIn = await readViewportZoom(client, page);
  assert.ok(zoomedIn > 1.1, `Expected zoom > 1.1 after Ctrl+=, got ${zoomedIn}`);

  await dispatchKey(client, page, '-', 'Minus', 189, { modifiers: 2 });
  const zoomedBack = await readViewportZoom(client, page);
  assert.ok(Math.abs(zoomedBack - 1) < 1e-6, `Expected zoom ~1 after Ctrl+-, got ${zoomedBack}`);

  await dispatchKey(client, page, '=', 'Equal', 187, { modifiers: 2 });
  await dispatchKey(client, page, '0', 'Digit0', 48, { modifiers: 2 });
  const resetZoom = await readViewportZoom(client, page);
  assert.ok(Math.abs(resetZoom - 1) < 1e-6, `Expected zoom ~1 after Ctrl+0, got ${resetZoom}`);

  await dispatchKey(client, page, '1', 'Digit1', 49, { modifiers: 2 });
  const fitZoom = await readViewportZoom(client, page);
  assert.ok(
    Number.isFinite(fitZoom) && fitZoom > 0 && fitZoom !== 1,
    `Expected fit-view zoom after Ctrl+1, got ${fitZoom}`,
  );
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
  throw new AggregateError(
    [scenarioFailure, ...cleanupErrors],
    'Accessibility example browser test and cleanup failed.',
  );
}
if (scenarioFailure) throw scenarioFailure;
if (cleanupErrors.length > 0) {
  throw new AggregateError(cleanupErrors, 'Accessibility example browser test cleanup failed.');
}

async function waitReady(client: CdpClient, page: string): Promise<void> {
  await waitFor(
    client,
    page,
    `Boolean(document.querySelector('svg.canvas-target [data-nodebraid-node-id="example-discover"]'))`,
    'basic-svg example canvas ready',
  );
}

async function waitFor(client: CdpClient, page: string, expression: string, label: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (await evaluate(client, page, expression)) return;
    await Bun.sleep(40);
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

async function evaluate(client: CdpClient, page: string, expression: string): Promise<unknown> {
  const result = (await client.send(
    'Runtime.evaluate',
    { expression, returnByValue: true, awaitPromise: true },
    page,
  )) as Readonly<{
    result?: Readonly<{ value?: unknown }>;
    exceptionDetails?: Readonly<{ text?: string; exception?: Readonly<{ description?: string }> }>;
  }>;
  if (result.exceptionDetails) {
    throw new Error(
      result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'Evaluation failed.',
    );
  }
  return result.result?.value;
}

async function dispatchKey(
  client: CdpClient,
  page: string,
  key: string,
  code: string,
  windowsVirtualKeyCode: number,
  options: Readonly<{ modifiers?: number }> = {},
): Promise<void> {
  const modifiers = options.modifiers ?? 0;
  await client.send(
    'Input.dispatchKeyEvent',
    {
      type: 'rawKeyDown',
      key,
      code,
      windowsVirtualKeyCode,
      nativeVirtualKeyCode: windowsVirtualKeyCode,
      modifiers,
    },
    page,
  );
  await client.send(
    'Input.dispatchKeyEvent',
    {
      type: 'keyUp',
      key,
      code,
      windowsVirtualKeyCode,
      nativeVirtualKeyCode: windowsVirtualKeyCode,
      modifiers,
    },
    page,
  );
}

async function readAccessibilityState(
  client: CdpClient,
  page: string,
): Promise<{
  readonly activeDescendant: string | null;
  readonly activeDescendantValid: boolean;
  readonly activeDescendantEntityId: string | null;
  readonly selectedNodeIds: readonly string[];
  readonly selectedEdgeIds: readonly string[];
  readonly selectedCount: number;
  readonly liveText: string;
}> {
  return (await evaluate(
    client,
    page,
    `(() => {
      const svg = document.querySelector('svg.canvas-target');
      const activeDescendant = svg?.getAttribute('aria-activedescendant') ?? null;
      const targetEl = activeDescendant ? document.getElementById(activeDescendant) : null;
      const activeDescendantEntityId =
        targetEl?.getAttribute('data-nodebraid-node-id') ?? targetEl?.getAttribute('data-nodebraid-edge-id') ?? null;
      const selectedNodes = [...(svg?.querySelectorAll('[data-nodebraid-node-id][aria-selected="true"]') ?? [])].map(
        (el) => el.getAttribute('data-nodebraid-node-id'),
      );
      const selectedEdges = [...(svg?.querySelectorAll('[data-nodebraid-edge-id][aria-selected="true"]') ?? [])].map(
        (el) => el.getAttribute('data-nodebraid-edge-id'),
      );
      const liveText = svg?.querySelector('[data-nodebraid-status-announcer]')?.textContent ?? '';
      return {
        activeDescendant,
        activeDescendantValid: Boolean(activeDescendant && targetEl && svg?.contains(targetEl)),
        activeDescendantEntityId,
        selectedNodeIds: selectedNodes,
        selectedEdgeIds: selectedEdges,
        selectedCount: selectedNodes.length + selectedEdges.length,
        liveText,
      };
    })()`,
  )) as {
    readonly activeDescendant: string | null;
    readonly activeDescendantValid: boolean;
    readonly activeDescendantEntityId: string | null;
    readonly selectedNodeIds: readonly string[];
    readonly selectedEdgeIds: readonly string[];
    readonly selectedCount: number;
    readonly liveText: string;
  };
}

async function readViewportZoom(client: CdpClient, page: string): Promise<number> {
  return (await evaluate(
    client,
    page,
    `(() => {
      const root = document.querySelector('svg.canvas-target g[data-nodebraid-renderer-svg-root]');
      const transform = root?.getAttribute('transform') ?? '';
      const match = /matrix\\(([^,\\s]+)[,\\s]+/.exec(transform);
      return match ? Number(match[1]) : 1;
    })()`,
  )) as number;
}
