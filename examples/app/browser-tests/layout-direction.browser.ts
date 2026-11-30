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

interface LayoutState {
  readonly positions: Readonly<Record<string, Readonly<{ x: number; y: number }>>>;
  readonly transform: string | null;
  readonly edgeIds: readonly string[];
  readonly ports: readonly string[];
}

const applicationRoot = resolve(import.meta.dir, '..');
const repositoryRoot = resolve(applicationRoot, '../..');
const agentBrowser = resolve(repositoryRoot, 'node_modules/.bin/agent-browser');
const session = `nodebraid-layout-direction-example-${process.pid}`;
const runAgentBrowser = createAgentBrowserRunner(agentBrowser, repositoryRoot, session);

const server = await createProductionAppServer(applicationRoot);

try {
  await runAgentBrowser(['open', `${server.url.origin}/basic-svg?lang=en`]);
  await runAgentBrowser(['set', 'viewport', '1280', '960']);
  await waitForReady();
  await waitForMetrics({ revision: '1', nodes: '3', edges: '1', selection: 'None', zoom: '1.00×' });

  // 1. Verify default direction is LR and bilingual labels switch cleanly.
  assert.deepEqual(await readDirectionControl('en'), {
    groupExists: true,
    direction: 'LR',
    lrPressed: 'true',
    tbPressed: 'false',
  });
  await runAgentBrowser(['click', '[aria-label="切换到中文"]']);
  await waitForHeading('基础 SVG 画布');
  assert.deepEqual(await readDirectionControl('zh'), {
    groupExists: true,
    direction: 'LR',
    lrPressed: 'true',
    tbPressed: 'false',
  });
  await runAgentBrowser(['click', '[aria-label="Switch to English"]']);
  await waitForHeading('Basic SVG Canvas');

  // 2. Build a 3-node connected path: example-discover -> example-compose -> example-ship.
  await scrollCanvasIntoView();
  const sourcePort = await readElementCenter(
    '[data-nodebraid-port-node-id="example-compose"][data-nodebraid-port-id="output"][data-nodebraid-port-role="source"]',
  );
  const targetPort = await readElementCenter(
    '[data-nodebraid-port-node-id="example-ship"][data-nodebraid-port-id="input"][data-nodebraid-port-role="target"]',
  );
  await dispatchMouseDown(sourcePort.x, sourcePort.y);
  await dispatchMouseMove(targetPort.x, targetPort.y);
  await dispatchMouseUp(targetPort.x, targetPort.y);
  await waitForMetrics({ revision: '2', nodes: '3', edges: '2' });
  await assertEdgeAtPorts('example-initial-edge', 'example-discover', 'example-compose');
  await assertEdgeAtPorts('example-edge-1', 'example-compose', 'example-ship');
  await scrollToTop();

  // 3. Select a node and change viewport zoom so we verify both are preserved by layout.
  await runAgentBrowser(['click', '[data-nodebraid-node-id="example-compose"]']);
  await runAgentBrowser(['click', '[aria-label="Zoom out"]']);
  await waitForMetrics({ revision: '2', nodes: '3', edges: '2', selection: 'example-compose', zoom: '0.83×' });
  const beforeLayout = await readLayoutState();
  assert.ok(beforeLayout.transform, 'Expected public SVG Viewport transform.');
  assert.deepEqual(beforeLayout.positions, {
    'example-compose': { x: 360, y: 260 },
    'example-discover': { x: 80, y: 100 },
    'example-ship': { x: 660, y: 120 },
  });

  // 4. Switch direction to TB: configuration updates only, no automatic layout runs.
  await runAgentBrowser(['click', '[aria-label="Top to bottom"]']);
  await settleFrames();
  assert.deepEqual(await readDirectionControl('en'), {
    groupExists: true,
    direction: 'TB',
    lrPressed: 'false',
    tbPressed: 'true',
  });
  await waitForMetrics({ revision: '2', nodes: '3', edges: '2', selection: 'example-compose', zoom: '0.83×' });
  assert.deepEqual(await readLayoutState(), beforeLayout);

  // 5. Manually run Auto layout in TB direction: vertical main axis, preserved ports/edges/selection/viewport, 1-step undo.
  await runAgentBrowser(['click', '[aria-label="Auto layout"]']);
  await waitForMetrics({
    revision: '3',
    nodes: '3',
    edges: '2',
    selection: 'example-compose',
    zoom: '0.83×',
    history: 'Undo / —',
  });
  const afterTbLayout = await readLayoutState();
  assert.ok(
    afterTbLayout.positions['example-discover']!.y < afterTbLayout.positions['example-compose']!.y,
    'Expected discover above compose in TB layout.',
  );
  assert.ok(
    afterTbLayout.positions['example-compose']!.y < afterTbLayout.positions['example-ship']!.y,
    'Expected compose above ship in TB layout.',
  );
  assert.equal(afterTbLayout.positions['example-discover']!.x, afterTbLayout.positions['example-compose']!.x);
  assert.equal(afterTbLayout.positions['example-compose']!.x, afterTbLayout.positions['example-ship']!.x);
  assert.equal(afterTbLayout.transform, beforeLayout.transform);
  assert.deepEqual(afterTbLayout.edgeIds, beforeLayout.edgeIds);
  assert.deepEqual(afterTbLayout.ports, beforeLayout.ports);
  await assertEdgeAtPorts('example-initial-edge', 'example-discover', 'example-compose');
  await assertEdgeAtPorts('example-edge-1', 'example-compose', 'example-ship');

  // Re-running Auto layout in TB when already laid out is a no-op (no extra revision or History entry).
  await runAgentBrowser(['click', '[aria-label="Auto layout"]']);
  await settleFrames();
  await waitForMetrics({ revision: '3', history: 'Undo / —' });
  assert.deepEqual(await readLayoutState(), afterTbLayout);

  // One-step Undo restores exact pre-layout positions.
  await runAgentBrowser(['click', '[aria-label="Undo"]']);
  await waitForMetrics({ revision: '4', nodes: '3', edges: '2', selection: 'example-compose', zoom: '0.83×' });
  assert.deepEqual(await readLayoutState(), beforeLayout);
  await assertEdgeAtPorts('example-initial-edge', 'example-discover', 'example-compose');
  await assertEdgeAtPorts('example-edge-1', 'example-compose', 'example-ship');

  // 6. Switch direction back to LR: no layout runs on switch alone.
  await runAgentBrowser(['click', '[aria-label="Left to right"]']);
  await settleFrames();
  assert.deepEqual(await readDirectionControl('en'), {
    groupExists: true,
    direction: 'LR',
    lrPressed: 'true',
    tbPressed: 'false',
  });
  await waitForMetrics({ revision: '4', nodes: '3', edges: '2', selection: 'example-compose', zoom: '0.83×' });
  assert.deepEqual(await readLayoutState(), beforeLayout);

  // 7. Manually run Auto layout in LR direction on the same 3-node path.
  await runAgentBrowser(['click', '[aria-label="Auto layout"]']);
  await waitForMetrics({
    revision: '5',
    nodes: '3',
    edges: '2',
    selection: 'example-compose',
    zoom: '0.83×',
    history: 'Undo / —',
  });
  const afterLrLayout = await readLayoutState();
  assert.ok(
    afterLrLayout.positions['example-discover']!.x < afterLrLayout.positions['example-compose']!.x,
    'Expected discover left of compose in LR layout.',
  );
  assert.ok(
    afterLrLayout.positions['example-compose']!.x < afterLrLayout.positions['example-ship']!.x,
    'Expected compose left of ship in LR layout.',
  );
  assert.equal(afterLrLayout.positions['example-discover']!.y, afterLrLayout.positions['example-compose']!.y);
  assert.equal(afterLrLayout.positions['example-compose']!.y, afterLrLayout.positions['example-ship']!.y);
  assert.notDeepEqual(afterLrLayout.positions, afterTbLayout.positions);
  assert.equal(afterLrLayout.transform, beforeLayout.transform);
  assert.deepEqual(afterLrLayout.edgeIds, beforeLayout.edgeIds);
  assert.deepEqual(afterLrLayout.ports, beforeLayout.ports);
  await assertEdgeAtPorts('example-initial-edge', 'example-discover', 'example-compose');
  await assertEdgeAtPorts('example-edge-1', 'example-compose', 'example-ship');

  // One-step Undo restores exact pre-layout positions.
  await runAgentBrowser(['click', '[aria-label="Undo"]']);
  await waitForMetrics({ revision: '6', nodes: '3', edges: '2', selection: 'example-compose', zoom: '0.83×' });
  assert.deepEqual(await readLayoutState(), beforeLayout);
  await assertEdgeAtPorts('example-initial-edge', 'example-discover', 'example-compose');
  await assertEdgeAtPorts('example-edge-1', 'example-compose', 'example-ship');

  // 8. Reset example resets direction selection back to default LR.
  await runAgentBrowser(['click', '[aria-label="Top to bottom"]']);
  assert.equal((await readDirectionControl('en')).direction, 'TB');
  await runAgentBrowser(['click', '[aria-label="Reset example"]']);
  await waitForReady();
  await waitForMetrics({ revision: '1', nodes: '3', edges: '1', selection: 'None', zoom: '1.00×' });
  assert.deepEqual(await readDirectionControl('en'), {
    groupExists: true,
    direction: 'LR',
    lrPressed: 'true',
    tbPressed: 'false',
  });
} finally {
  await runAgentBrowser(['close']);
  await server.stop(true);
}

async function readDirectionControl(lang: 'en' | 'zh') {
  const labels =
    lang === 'zh'
      ? { group: '布局方向', lr: '从左到右', tb: '从上到下' }
      : { group: 'Layout direction', lr: 'Left to right', tb: 'Top to bottom' };
  return evaluateBrowserScenario<
    Readonly<{
      groupExists: boolean;
      direction: string | null;
      lrPressed: string | null;
      tbPressed: string | null;
    }>
  >(`(() => {
    const group = document.querySelector(${JSON.stringify(`[role="group"][aria-label="${labels.group}"]`)});
    const lr = document.querySelector(${JSON.stringify(`[aria-label="${labels.lr}"]`)});
    const tb = document.querySelector(${JSON.stringify(`[aria-label="${labels.tb}"]`)});
    return {
      groupExists: group !== null,
      direction: group?.getAttribute('data-layout-direction') ?? null,
      lrPressed: lr?.getAttribute('aria-pressed') ?? null,
      tbPressed: tb?.getAttribute('aria-pressed') ?? null,
    };
  })()`);
}

async function readLayoutState(): Promise<LayoutState> {
  return evaluateBrowserScenario(`({
    positions: Object.fromEntries(Array.from(document.querySelectorAll('[data-nodebraid-node-id]'), (node) => [
      node.getAttribute('data-nodebraid-node-id'),
      { x: node.transform.baseVal.getItem(0).matrix.e, y: node.transform.baseVal.getItem(0).matrix.f },
    ])),
    transform: document.querySelector('[data-nodebraid-renderer-svg-root]')?.getAttribute('transform') ?? null,
    edgeIds: Array.from(document.querySelectorAll('[data-nodebraid-edge-id]'), (edge) =>
      edge.getAttribute('data-nodebraid-edge-id')),
    ports: Array.from(document.querySelectorAll('[data-nodebraid-port-node-id]'), (port) =>
      port.getAttribute('data-nodebraid-port-node-id') + ':' +
      port.getAttribute('data-nodebraid-port-id') + ':' +
      port.getAttribute('data-nodebraid-port-role')),
  })`);
}

async function assertEdgeAtPorts(edgeId: string, sourceNodeId: string, targetNodeId: string): Promise<void> {
  const points = await evaluateBrowserScenario<{ edge: readonly number[]; ports: readonly number[] }>(`(() => {
    const read = (selector, attributes) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error('Missing connection projection: ' + selector);
      return attributes.map((attribute) => {
        const value = element.getAttribute(attribute);
        if (value === null) throw new Error('Missing connection attribute: ' + attribute);
        return Number(value);
      });
    };
    const path = document.querySelector(${JSON.stringify(`[data-nodebraid-edge-id="${edgeId}"] [data-nodebraid-edge-path]`)});
    if (!(path instanceof SVGPathElement)) throw new Error('Missing readable Edge path.');
    const start = path.getPointAtLength(0);
    const end = path.getPointAtLength(path.getTotalLength());
    return {
      edge: [start.x, start.y, end.x, end.y],
      ports: [
        ...read(${JSON.stringify(`[data-nodebraid-port-node-id="${sourceNodeId}"][data-nodebraid-port-id="output"]`)}, ['cx', 'cy']),
        ...read(${JSON.stringify(`[data-nodebraid-port-node-id="${targetNodeId}"][data-nodebraid-port-id="input"]`)}, ['cx', 'cy']),
      ],
    };
  })()`);
  assert.ok([...points.edge, ...points.ports].every(Number.isFinite));
  points.edge.forEach((coordinate, index) => {
    assert.ok(
      Math.abs(coordinate - points.ports[index]!) < 0.01,
      'Rendered path endpoint must coincide with its Port.',
    );
  });
}

async function waitForReady(): Promise<void> {
  await evaluateBrowserScenario(`
    new Promise((resolve, reject) => {
      const deadline = Date.now() + 5000;
      const read = () => {
        if (document.querySelector('[data-example-status]')?.getAttribute('data-example-status') === 'ready') {
          resolve(true);
          return;
        }
        if (Date.now() >= deadline) {
          reject(new Error('Examples Application did not become ready.'));
          return;
        }
        setTimeout(read, 25);
      };
      read();
    })
  `);
}

async function waitForHeading(heading: string): Promise<void> {
  await evaluateBrowserScenario(`
    new Promise((resolve, reject) => {
      const expected = ${JSON.stringify(heading)};
      const deadline = Date.now() + 5000;
      const read = () => {
        const currentHeading = document.querySelector('h1')?.textContent ?? null;
        const status = document.querySelector('[data-example-status]')?.getAttribute('data-example-status') ?? null;
        if (currentHeading === expected && status === 'ready') {
          resolve(true);
          return;
        }
        if (Date.now() >= deadline) {
          reject(new Error('Page did not reach ready heading ' + expected + '; actual=' + JSON.stringify({ heading: currentHeading, status })));
          return;
        }
        setTimeout(read, 25);
      };
      read();
    })
  `);
}

async function settleFrames(): Promise<void> {
  await evaluateBrowserScenario(`new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
  })`);
}

async function scrollCanvasIntoView(): Promise<void> {
  await evaluateBrowserScenario(`new Promise((resolve) => {
    document.querySelector('.canvas-frame')?.scrollIntoView({ block: 'start' });
    requestAnimationFrame(() => resolve(true));
  })`);
}

async function scrollToTop(): Promise<void> {
  await evaluateBrowserScenario(`new Promise((resolve) => {
    window.scrollTo(0, 0);
    requestAnimationFrame(() => resolve(true));
  })`);
}

async function readElementCenter(selector: string): Promise<Readonly<{ x: number; y: number }>> {
  return evaluateBrowserScenario(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) throw new Error('Missing browser-test element: ' + ${JSON.stringify(selector)});
    const bounds = element.getBoundingClientRect();
    return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
  })()`);
}

async function dispatchMouseDown(x: number, y: number): Promise<void> {
  await withExamplePageCdp(async (send) => {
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

async function dispatchMouseMove(x: number, y: number): Promise<void> {
  await withExamplePageCdp(async (send) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
  });
}

async function dispatchMouseUp(x: number, y: number): Promise<void> {
  await withExamplePageCdp(async (send) => {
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

async function withExamplePageCdp(run: (sendPage: CdpSend) => Promise<void>): Promise<void> {
  const client = await CdpClient.connect(await readAgentBrowserCdpUrl(runAgentBrowser));
  try {
    const targetResult = (await client.send('Target.getTargets')) as Readonly<{
      targetInfos: readonly Readonly<{ targetId: string; type: string; url: string }>[];
    }>;
    const page = targetResult.targetInfos.find(
      (targetInfo) => targetInfo.type === 'page' && targetInfo.url.startsWith(server.url.origin),
    );
    assert.ok(page, 'Expected the Examples Application CDP page target.');
    const attachment = (await client.send('Target.attachToTarget', {
      targetId: page.targetId,
      flatten: true,
    })) as Readonly<{ sessionId: string }>;
    await run((method, params = {}) => client.send(method, params, attachment.sessionId));
  } finally {
    client.close();
  }
}

async function waitForMetrics(expected: Readonly<Record<string, string>>): Promise<Readonly<Record<string, string>>> {
  return evaluateBrowserScenario(`
    new Promise((resolve, reject) => {
      const expected = ${JSON.stringify(expected)};
      const deadline = Date.now() + 5000;
      const read = () => {
        const actual = Object.fromEntries(Object.keys(expected).map((name) => [
          name,
          document.querySelector('[data-example-metric="' + name + '"]')?.textContent,
        ]));
        if (Object.entries(expected).every(([name, value]) => actual[name] === value)) {
          resolve(actual);
          return;
        }
        if (Date.now() >= deadline) {
          reject(new Error(
            'Metrics did not reach ' + JSON.stringify(expected) +
            '; actual=' + JSON.stringify(actual) +
            '; url=' + location.href
          ));
          return;
        }
        setTimeout(read, 25);
      };
      read();
    })
  `);
}

async function evaluateBrowserScenario<Result = unknown>(expression: string): Promise<Result> {
  const output = await runAgentBrowser(['eval', expression, '--json']);
  const response = JSON.parse(output) as AgentBrowserJson<Result>;
  assert.equal(response.success, true, JSON.stringify(response.error));
  assert.ok(response.data, `Browser scenario returned no data: ${expression}`);
  return response.data.result;
}
