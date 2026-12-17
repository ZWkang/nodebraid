import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';

import {
  CdpClient,
  createAgentBrowserRunner,
  createProductionAppServer,
  readAgentBrowserCdpUrl,
} from './browser-test-harness';

const applicationRoot = resolve(import.meta.dir, '..');
const repositoryRoot = resolve(applicationRoot, '../..');
await mkdir(resolve(repositoryRoot, '.tmp'), { recursive: true });
const evidence = await mkdtemp(resolve(repositoryRoot, '.tmp/node-search-browser-'));
const config = resolve(evidence, 'browser-config.json');
await Bun.write(config, '{}\n');
const environment = Object.fromEntries(
  Object.entries(process.env).filter(
    (entry): entry is [string, string] => entry[1] !== undefined && !entry[0].startsWith('AGENT_BROWSER_'),
  ),
);
const runBrowser = createAgentBrowserRunner(
  resolve(repositoryRoot, 'node_modules/.bin/agent-browser'),
  repositoryRoot,
  `nodebraid-node-search-${process.pid}`,
  environment,
);
const browser = async (args: readonly string[]) => {
  const output = await runBrowser(['--config', config, ...args]);
  await appendFile(resolve(evidence, 'actions.log'), `${JSON.stringify(args)}\n${output}\n`);
  return output;
};
const server = await createProductionAppServer(applicationRoot);
let client: CdpClient | undefined;
let page: string | undefined;

const fixture = {
  type: 'nodebraid/document',
  version: 1,
  dataFormat: 'nodebraid.examples/data-v1',
  nodes: [
    node('node-fallback', 'note', 80, 100, null),
    node('node-review-10', 'step', 2200, 1400, { label: 'Release Review', tags: [] }),
    node('node-review-2', 'step', 320, 220, { label: 'Release Review', tags: [] }),
    node('node-ship', 'step', 600, 120, { label: 'Deploy Pipeline', tags: [] }),
  ].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)),
  edges: [],
};

try {
  await browser(['open', `${server.url.origin}/basic-svg?lang=en`]);
  await browser(['set', 'viewport', '1280', '960']);
  await waitForReady('Basic SVG Canvas');
  await waitForMetrics({ revision: '1', nodes: '3', edges: '1', selection: 'None', zoom: '1.00×' });
  await attachPage();

  const fixturePath = resolve(evidence, 'search-fixture.json');
  await Bun.write(fixturePath, JSON.stringify(fixture));
  await browser(['upload', '[aria-label="Document file"]', fixturePath]);
  await waitForMetrics({ nodes: '4', edges: '0', history: '— / —' });

  // Change zoom to non-1.0 so we verify locating preserves current zoom.
  await browser(['click', '[aria-label="Zoom in"]']);
  await waitForMetrics({ zoom: '1.20×' });

  // Confirm the off-screen duplicate node starts outside the visible canvas viewport.
  const initialOffScreen = await readNodeVisibility('node-review-10');
  assert.equal(initialOffScreen.fullyVisible, false, 'Expected node-review-10 to start off-screen.');

  // Partial case-insensitive substring search returns both duplicate-title nodes sorted by canonical ID.
  const searchInput = '[aria-label="Search nodes by title"]';
  await browser(['fill', searchInput, 'rEvIeW']);
  await wait(`document.querySelectorAll('[data-search-result-node-id]').length === 2`);
  assert.deepEqual(await readSearchResults(), [
    { id: 'node-review-10', title: 'Release Review', displayedId: 'node-review-10' },
    { id: 'node-review-2', title: 'Release Review', displayedId: 'node-review-2' },
  ]);

  const beforeLocate = await readMetrics(['revision', 'history', 'zoom']);
  assert.deepEqual(await readHistoryDisabled(), { undo: true, redo: true });

  // Selecting the off-screen duplicate result updates Session Selection & centers Viewport without touching Document or History.
  await browser(['click', '[data-search-result-node-id="node-review-10"]']);
  await waitForMetrics({ selection: 'node-review-10', zoom: '1.20×' });
  assert.deepEqual(await readMetrics(['revision', 'history', 'zoom']), beforeLocate);
  assert.deepEqual(await readHistoryDisabled(), { undo: true, redo: true });

  const centeredOffScreen = await readNodeVisibility('node-review-10');
  assert.equal(centeredOffScreen.fullyVisible, true, 'Expected located off-screen node to become visible.');
  assert.ok(
    Math.abs(centeredOffScreen.centerDeltaX) <= 2 && Math.abs(centeredOffScreen.centerDeltaY) <= 2,
    `Expected located node to be centered inside canvas; delta=(${centeredOffScreen.centerDeltaX}, ${centeredOffScreen.centerDeltaY})`,
  );

  // Selecting the other duplicate-title result switches Selection & centers it while keeping zoom and Document/History unchanged.
  await browser(['click', '[data-search-result-node-id="node-review-2"]']);
  await waitForMetrics({ selection: 'node-review-2', zoom: '1.20×' });
  assert.deepEqual(await readMetrics(['revision', 'history', 'zoom']), beforeLocate);
  const centeredOnScreen = await readNodeVisibility('node-review-2');
  assert.equal(centeredOnScreen.fullyVisible, true);
  assert.ok(Math.abs(centeredOnScreen.centerDeltaX) <= 2 && Math.abs(centeredOnScreen.centerDeltaY) <= 2);

  // Renaming the selected node updates search results immediately without re-typing.
  await wait(
    `document.querySelector('[data-example-editor-node]')?.getAttribute('data-example-editor-node') === 'node-review-2'`,
  );
  await browser(['fill', '[aria-label="Node label"]', 'Final Verification']);
  await browser(['click', '[aria-label="Apply changes"]']);
  await wait(`document.querySelectorAll('[data-search-result-node-id]').length === 1`);
  assert.deepEqual(await readSearchResults(), [
    { id: 'node-review-10', title: 'Release Review', displayedId: 'node-review-10' },
  ]);
  await waitForMetrics({ history: 'Undo / —' });

  // Deleting the remaining matched node updates search results immediately to explicit zero-match empty state.
  await browser(['click', '[data-search-result-node-id="node-review-10"]']);
  await waitForMetrics({ selection: 'node-review-10' });
  assert.equal(
    await evaluate(`(() => {
      const target = document.querySelector('.canvas-target');
      target?.focus();
      return document.activeElement === target;
    })()`),
    true,
  );
  await dispatchDeleteKey();
  await waitForMetrics({ nodes: '3', selection: 'None' });
  await wait(`document.querySelector('[data-search-status="empty"]') !== null`);
  assert.deepEqual(await readEmptyState(), { role: 'status', text: 'No matching nodes.' });

  // Null-data node matches by its fallback type name (consistent with canvas rendering).
  await browser(['fill', searchInput, 'NO']);
  await wait(`document.querySelectorAll('[data-search-result-node-id]').length === 1`);
  assert.deepEqual(await readSearchResults(), [{ id: 'node-fallback', title: 'note', displayedId: 'node-fallback' }]);

  // Typing and pressing Backspace/Delete in search input stays native and does not delete the selected node.
  await browser(['click', '[data-search-result-node-id="node-fallback"]']);
  await waitForMetrics({ selection: 'node-fallback' });
  await browser(['fill', searchInput, 'nomatch']);
  await wait(`document.querySelector('[data-search-status="empty"]') !== null`);
  await browser(['press', 'Backspace']);
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(searchInput)}).value`), 'nomatc');
  await waitForMetrics({ nodes: '3', selection: 'node-fallback' });

  // Reset example clears the search input cleanly.
  await browser(['click', '[aria-label="Reset example"]']);
  await waitForMetrics({ revision: '1', nodes: '3', edges: '1', selection: 'None', zoom: '1.00×' });
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(searchInput)}).value`), '');
  assert.equal(await evaluate(`document.querySelector('[data-search-status]')`), null);

  // Narrow (<= 96px) and collapsed (0x0) canvas bounds must not throw uncaught RangeErrors on Fit/Zoom/Locate.
  await evaluate(`(() => {
    window.__viewportErrors = [];
    window.addEventListener('error', (event) => window.__viewportErrors.push(String(event.message || event.error)));
    window.addEventListener('unhandledrejection', (event) => window.__viewportErrors.push(String(event.reason)));
    const target = document.querySelector('.canvas-target');
    target.style.width = '80px';
    target.style.height = '80px';
  })()`);
  await browser(['click', '[aria-label="Fit view"]']);
  await browser(['click', '[aria-label="Zoom in"]']);
  await browser(['fill', searchInput, 'step']);
  await wait(`document.querySelector('[data-search-result-node-id="example-discover"]') !== null`);
  await browser(['click', '[data-search-result-node-id="example-discover"]']);
  await waitForMetrics({ selection: 'example-discover' });
  await evaluate(`(() => {
    const target = document.querySelector('.canvas-target');
    target.style.width = '0px';
    target.style.height = '0px';
  })()`);
  await browser(['click', '[aria-label="Fit view"]']);
  await browser(['click', '[aria-label="Zoom in"]']);
  await browser(['click', '[data-search-result-node-id="example-discover"]']);
  assert.deepEqual(await evaluate<string[]>(`window.__viewportErrors`), []);
  assert.equal(await evaluate(`document.querySelector('.error-card') === null`), true);
  await evaluate(`(() => {
    const target = document.querySelector('.canvas-target');
    target.style.width = '';
    target.style.height = '';
  })()`);

  // Extreme node coordinates ([-1e308, 1e308]) keep CanvasMinimap alive and surface RangeError without uncaught throws.
  const extremePath = resolve(evidence, 'extreme-coords.json');
  await Bun.write(
    extremePath,
    JSON.stringify({
      type: 'nodebraid/document',
      version: 1,
      dataFormat: 'nodebraid.examples/data-v1',
      nodes: [
        node('far-neg', 'step', -1.5e308, 0, { label: 'Far negative', tags: [] }),
        node('far-pos', 'step', 1.5e308, 0, { label: 'Far positive', tags: [] }),
      ],
      edges: [],
    }),
  );
  await browser(['upload', '[aria-label="Document file"]', extremePath]);
  await waitForMetrics({ nodes: '2', edges: '0' });
  await browser(['click', '[aria-label="Reset view"]']);
  await waitForMetrics({ zoom: '1.00×' });
  await browser(['click', '[aria-label="Zoom in"]']);
  await waitForMetrics({ zoom: '1.20×' });
  await browser(['click', '[aria-label="Fit view"]']);
  await browser(['fill', searchInput, 'Far positive']);
  await wait(`document.querySelector('[data-search-result-node-id="far-pos"]') !== null`);
  await browser(['click', '[data-search-result-node-id="far-pos"]']);
  await wait(`document.querySelector('.error-card') !== null`);
  assert.deepEqual(await evaluate<string[]>(`window.__viewportErrors`), []);
  await browser(['click', '[aria-label="Reset example"]']);
  await waitForMetrics({ revision: '1', nodes: '3', edges: '1', selection: 'None', zoom: '1.00×' });

  // Verify Chinese UI copy, canonical fallback matches, and empty state.
  await browser(['open', `${server.url.origin}/basic-svg?lang=zh`]);
  await waitForReady('基础 SVG 画布');
  const zhSearchInput = '[aria-label="按节点标题搜索"]';
  await browser(['fill', zhSearchInput, 'step']);
  await wait(`document.querySelectorAll('[data-search-result-node-id]').length === 3`);
  assert.deepEqual(await readSearchResults(), [
    { id: 'example-compose', title: 'step', displayedId: 'example-compose' },
    { id: 'example-discover', title: 'step', displayedId: 'example-discover' },
    { id: 'example-ship', title: 'step', displayedId: 'example-ship' },
  ]);
  await browser(['fill', zhSearchInput, '不存在的节点']);
  await wait(`document.querySelector('[data-search-status="empty"]') !== null`);
  assert.deepEqual(await readEmptyState(), { role: 'status', text: '没有匹配的节点。' });

  await browser(['screenshot', resolve(evidence, 'node-search.png')]);
  console.log(`Node search workflow passed; evidence: ${evidence}`);
} catch (error) {
  await browser(['screenshot', resolve(evidence, 'failure.png')]);
  console.error(`Node search workflow failed; evidence: ${evidence}`);
  throw error;
} finally {
  client?.close();
  await browser(['close']);
  await server.stop(true);
}

function node(id: string, type: string, x: number, y: number, data: unknown) {
  return { id, type, position: { x, y }, size: { width: 160, height: 88 }, data: JSON.stringify(data) };
}

async function evaluate<T = unknown>(expression: string): Promise<T> {
  const output = await browser(['eval', expression, '--json']);
  const result = JSON.parse(output) as { success: boolean; data: { result: T } | null; error: unknown };
  assert.equal(result.success, true, JSON.stringify(result.error));
  assert.ok(result.data);
  return result.data.result;
}

async function wait(expression: string): Promise<void> {
  await evaluate(`new Promise((resolve, reject) => {
    const deadline = Date.now() + 5000;
    const read = () => {
      if (${expression}) return resolve(true);
      if (Date.now() > deadline) return reject(new Error('Node search condition did not become true: ' + ${JSON.stringify(expression)}));
      setTimeout(read, 25);
    };
    read();
  })`);
}

async function waitForReady(expectedHeading: string): Promise<void> {
  await wait(
    `document.querySelector('[data-example-status]')?.getAttribute('data-example-status') === 'ready' && document.querySelector('h1')?.textContent === ${JSON.stringify(expectedHeading)}`,
  );
}

async function waitForMetrics(expected: Record<string, string>): Promise<void> {
  await wait(
    `Object.entries(${JSON.stringify(expected)}).every(([key, value]) => document.querySelector('[data-example-metric="' + key + '"]')?.textContent === value)`,
  );
}

async function readMetrics(names: readonly string[]): Promise<Record<string, string | null>> {
  return evaluate(
    `Object.fromEntries(${JSON.stringify(names)}.map((name) => [name, document.querySelector('[data-example-metric="' + name + '"]')?.textContent ?? null]))`,
  );
}

async function readHistoryDisabled(): Promise<{ undo: boolean; redo: boolean }> {
  return evaluate(`({
    undo: Boolean(document.querySelector('[aria-label="Undo"]')?.disabled),
    redo: Boolean(document.querySelector('[aria-label="Redo"]')?.disabled),
  })`);
}

async function readSearchResults(): Promise<readonly { id: string; title: string; displayedId: string }[]> {
  return evaluate(`Array.from(document.querySelectorAll('[data-search-result-node-id]'), (button) => ({
    id: button.getAttribute('data-search-result-node-id') ?? '',
    title: button.querySelector('[data-search-result-title]')?.textContent ?? '',
    displayedId: button.querySelector('[data-search-result-id]')?.textContent ?? '',
  }))`);
}

async function readEmptyState(): Promise<{ role: string | null; text: string | null }> {
  return evaluate(`(() => {
    const element = document.querySelector('[data-search-status="empty"]');
    return {
      role: element?.getAttribute('role') ?? null,
      text: element?.textContent ?? null,
    };
  })()`);
}

async function readNodeVisibility(
  id: string,
): Promise<{ fullyVisible: boolean; centerDeltaX: number; centerDeltaY: number }> {
  return evaluate(`(() => {
    const canvas = document.querySelector('.canvas-target');
    const element = document.querySelector(${JSON.stringify(`[data-nodebraid-node-id="${id}"]`)});
    if (!canvas || !element) throw new Error('Missing canvas or node element: ' + ${JSON.stringify(id)});
    const canvasRect = canvas.getBoundingClientRect();
    const nodeRect = element.getBoundingClientRect();
    const fullyVisible =
      nodeRect.left >= canvasRect.left &&
      nodeRect.right <= canvasRect.right &&
      nodeRect.top >= canvasRect.top &&
      nodeRect.bottom <= canvasRect.bottom;
    const canvasCenterX = canvasRect.left + canvasRect.width / 2;
    const canvasCenterY = canvasRect.top + canvasRect.height / 2;
    const nodeCenterX = nodeRect.left + nodeRect.width / 2;
    const nodeCenterY = nodeRect.top + nodeRect.height / 2;
    return {
      fullyVisible,
      centerDeltaX: nodeCenterX - canvasCenterX,
      centerDeltaY: nodeCenterY - canvasCenterY,
    };
  })()`);
}

async function attachPage(): Promise<void> {
  client = await CdpClient.connect(await readAgentBrowserCdpUrl(browser));
  const targets = (await client.send('Target.getTargets')) as {
    targetInfos: { targetId: string; type: string; url: string }[];
  };
  const target = targets.targetInfos.find((item) => item.type === 'page' && item.url.startsWith(server.url.origin));
  assert.ok(target);
  const attachment = (await client.send('Target.attachToTarget', { targetId: target.targetId, flatten: true })) as {
    sessionId: string;
  };
  page = attachment.sessionId;
}

async function dispatchDeleteKey(): Promise<void> {
  assert.ok(client);
  assert.ok(page);
  await client.send(
    'Input.dispatchKeyEvent',
    { type: 'keyDown', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 },
    page,
  );
  await client.send(
    'Input.dispatchKeyEvent',
    { type: 'keyUp', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 },
    page,
  );
}
