import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';

import {
  CdpClient,
  createAgentBrowserRunner,
  createProductionAppServer,
  readAgentBrowserCdpUrl,
} from './browser-test-harness';

interface AgentBrowserJson<Result> {
  readonly success: boolean;
  readonly data: Readonly<{ result: Result }> | null;
  readonly error: unknown;
}

const applicationRoot = resolve(import.meta.dir, '..');
const repositoryRoot = resolve(applicationRoot, '../..');
await mkdir(resolve(repositoryRoot, '.tmp'), { recursive: true });
const workspace = await mkdtemp(resolve(repositoryRoot, '.tmp/align-distribute-browser-'));
const session = `nodebraid-align-distribute-${process.pid}`;
const runAgentBrowser = createAgentBrowserRunner(
  resolve(repositoryRoot, 'node_modules/.bin/agent-browser'),
  repositoryRoot,
  session,
);
const server = await createProductionAppServer(applicationRoot);
let client: CdpClient | undefined;
let pageSessionId: string | undefined;

const arrangeLabelsEn = ['Align left', 'Align top', 'Distribute horizontally', 'Distribute vertically'] as const;
const arrangeLabelsZh = ['左对齐', '顶对齐', '水平等距分布', '垂直等距分布'] as const;

const fixtureDocument = {
  type: 'nodebraid/document',
  version: 1,
  dataFormat: 'nodebraid.examples/data-v1',
  nodes: [
    fixtureNode('arrange-a', 60, 80, 100, 60, 'Alpha'),
    fixtureNode('arrange-b', 220, 210, 180, 100, 'Beta'),
    fixtureNode('arrange-c', 560, 410, 120, 70, 'Gamma'),
    fixtureNode('arrange-fixed', 760, 40, 140, 80, 'Unselected'),
  ],
  edges: [],
};

try {
  await runAgentBrowser(['open', `${server.url.origin}/basic-svg?lang=en`]);
  await runAgentBrowser(['set', 'viewport', '1280', '960']);
  await waitForReady();
  await attachCdp();

  // 0 selected: all 4 arrange controls are present and disabled in EN and ZH.
  assert.deepEqual(await readControlStates(arrangeLabelsEn), {
    'Align left': true,
    'Align top': true,
    'Distribute horizontally': true,
    'Distribute vertically': true,
  });
  await runAgentBrowser(['click', '[aria-label="切换到中文"]']);
  await waitForControlPresent('左对齐');
  assert.deepEqual(await readControlStates(arrangeLabelsZh), {
    左对齐: true,
    顶对齐: true,
    水平等距分布: true,
    垂直等距分布: true,
  });
  await runAgentBrowser(['click', '[aria-label="Switch to English"]']);
  await waitForControlPresent('Align left');

  // Import a document with 4 different-sized nodes and a fresh History baseline.
  const fixturePath = resolve(workspace, 'different-sized-nodes.json');
  await Bun.write(fixturePath, JSON.stringify(fixtureDocument));
  await runAgentBrowser(['upload', '[aria-label="Document file"]', fixturePath]);
  await waitForMetrics({ nodes: '4', edges: '0', selection: 'None', history: '— / —' });
  const baselineRevision = Number(await readMetric('revision'));
  assert.deepEqual(await readNodePositions(), {
    'arrange-a': { x: 60, y: 80 },
    'arrange-b': { x: 220, y: 210 },
    'arrange-c': { x: 560, y: 410 },
    'arrange-fixed': { x: 760, y: 40 },
  });

  // Select 1 node: all 4 arrange controls remain disabled.
  await scrollCanvas();
  await clickNode('arrange-a');
  await waitForMetrics({ selection: 'arrange-a' });
  assert.deepEqual(await readControlStates(arrangeLabelsEn), {
    'Align left': true,
    'Align top': true,
    'Distribute horizontally': true,
    'Distribute vertically': true,
  });

  // Shift+click 2nd node: align enabled, distribute disabled.
  await shiftClickNode('arrange-b');
  await waitForMetrics({ selection: 'arrange-a, arrange-b' });
  assert.deepEqual(await readControlStates(arrangeLabelsEn), {
    'Align left': false,
    'Align top': false,
    'Distribute horizontally': true,
    'Distribute vertically': true,
  });

  // Align top on 2 different-sized nodes, verify no-op repeat and 1-step Undo.
  await clickControl('Align top');
  await waitForMetrics({ revision: String(baselineRevision + 1), history: 'Undo / —' });
  assert.deepEqual(await readNodePositions(), {
    'arrange-a': { x: 60, y: 80 },
    'arrange-b': { x: 220, y: 80 },
    'arrange-c': { x: 560, y: 410 },
    'arrange-fixed': { x: 760, y: 40 },
  });
  await clickControl('Align top');
  await waitForMetrics({ revision: String(baselineRevision + 1), history: 'Undo / —' });
  await clickControl('Undo');
  await waitForMetrics({ revision: String(baselineRevision + 2), history: '— / Redo' });
  assert.deepEqual(await readNodePositions(), {
    'arrange-a': { x: 60, y: 80 },
    'arrange-b': { x: 220, y: 210 },
    'arrange-c': { x: 560, y: 410 },
    'arrange-fixed': { x: 760, y: 40 },
  });

  // Shift+click 3rd different-sized node: all 4 arrange controls enabled.
  await scrollCanvas();
  await shiftClickNode('arrange-c');
  await waitForMetrics({ selection: 'arrange-a, arrange-b, arrange-c' });
  assert.deepEqual(await readControlStates(arrangeLabelsEn), {
    'Align left': false,
    'Align top': false,
    'Distribute horizontally': false,
    'Distribute vertically': false,
  });

  // Distribute horizontally: a=[60,160], b width=180, c=[560,680] -> gaps=(560-160-180)/2 = 110 -> b.x=270.
  await clickControl('Distribute horizontally');
  await waitForMetrics({ revision: String(baselineRevision + 3), history: 'Undo / —' });
  assert.deepEqual(await readNodePositions(), {
    'arrange-a': { x: 60, y: 80 },
    'arrange-b': { x: 270, y: 210 },
    'arrange-c': { x: 560, y: 410 },
    'arrange-fixed': { x: 760, y: 40 },
  });
  // Repeating already-distributed horizontal selection produces no Commit or History entry.
  await clickControl('Distribute horizontally');
  await waitForMetrics({ revision: String(baselineRevision + 3), history: 'Undo / —' });
  // 1-step Undo restores previous positions.
  await clickControl('Undo');
  await waitForMetrics({ revision: String(baselineRevision + 4), history: '— / Redo' });
  assert.deepEqual(await readNodePositions(), {
    'arrange-a': { x: 60, y: 80 },
    'arrange-b': { x: 220, y: 210 },
    'arrange-c': { x: 560, y: 410 },
    'arrange-fixed': { x: 760, y: 40 },
  });

  // Distribute vertically: a=[80,140], b height=100, c=[410,480] -> gaps=(410-140-100)/2 = 85 -> b.y=225.
  await clickControl('Distribute vertically');
  await waitForMetrics({ revision: String(baselineRevision + 5), history: 'Undo / —' });
  assert.deepEqual(await readNodePositions(), {
    'arrange-a': { x: 60, y: 80 },
    'arrange-b': { x: 220, y: 225 },
    'arrange-c': { x: 560, y: 410 },
    'arrange-fixed': { x: 760, y: 40 },
  });
  // Repeating already-distributed vertical selection produces no Commit.
  await clickControl('Distribute vertically');
  await waitForMetrics({ revision: String(baselineRevision + 5), history: 'Undo / —' });
  await clickControl('Undo');
  await waitForMetrics({ revision: String(baselineRevision + 6), history: '— / Redo' });
  assert.deepEqual(await readNodePositions(), {
    'arrange-a': { x: 60, y: 80 },
    'arrange-b': { x: 220, y: 210 },
    'arrange-c': { x: 560, y: 410 },
    'arrange-fixed': { x: 760, y: 40 },
  });

  // Align left across all 3 different-sized selected nodes, then 1-step Undo restores both moved nodes at once.
  await clickControl('Align left');
  await waitForMetrics({ revision: String(baselineRevision + 7), history: 'Undo / —' });
  assert.deepEqual(await readNodePositions(), {
    'arrange-a': { x: 60, y: 80 },
    'arrange-b': { x: 60, y: 210 },
    'arrange-c': { x: 60, y: 410 },
    'arrange-fixed': { x: 760, y: 40 },
  });
  await clickControl('Align left');
  await waitForMetrics({ revision: String(baselineRevision + 7), history: 'Undo / —' });
  // Distributing already left-aligned unequal-width nodes is also a no-op without oscillation.
  await clickControl('Distribute horizontally');
  await waitForMetrics({ revision: String(baselineRevision + 7), history: 'Undo / —' });
  assert.deepEqual(await readNodePositions(), {
    'arrange-a': { x: 60, y: 80 },
    'arrange-b': { x: 60, y: 210 },
    'arrange-c': { x: 60, y: 410 },
    'arrange-fixed': { x: 760, y: 40 },
  });
  await clickControl('Undo');
  await waitForMetrics({ revision: String(baselineRevision + 8), history: '— / Redo' });
  assert.deepEqual(await readNodePositions(), {
    'arrange-a': { x: 60, y: 80 },
    'arrange-b': { x: 220, y: 210 },
    'arrange-c': { x: 560, y: 410 },
    'arrange-fixed': { x: 760, y: 40 },
  });

  await clickControl('Reset example');
  await waitForMetrics({ revision: '1', nodes: '3', edges: '1', selection: 'None' });
} finally {
  client?.close();
  await runAgentBrowser(['close']);
  await server.stop(true);
}

function fixtureNode(id: string, x: number, y: number, width: number, height: number, label: string) {
  return {
    id,
    type: 'step',
    position: { x, y },
    size: { width, height },
    data: JSON.stringify({ label, tags: [] }),
  };
}

async function attachCdp(): Promise<void> {
  const cdpUrl = await readAgentBrowserCdpUrl(runAgentBrowser);
  client = await CdpClient.connect(cdpUrl);
  const targets = (await client.send('Target.getTargets')) as Readonly<{
    targetInfos: readonly Readonly<{ targetId: string; type: string; url: string }>[];
  }>;
  const pageTarget = targets.targetInfos.find(
    (target) => target.type === 'page' && target.url.startsWith(server.url.origin),
  );
  assert.ok(pageTarget, 'Expected an open Examples Application Chromium page target.');
  const attached = (await client.send('Target.attachToTarget', {
    targetId: pageTarget.targetId,
    flatten: true,
  })) as Readonly<{ sessionId: string }>;
  pageSessionId = attached.sessionId;
}

async function evaluate<Result>(expression: string): Promise<Result> {
  const output = await runAgentBrowser(['eval', '--json', expression]);
  const response = JSON.parse(output) as AgentBrowserJson<Result>;
  assert.equal(response.success, true, JSON.stringify(response.error));
  return response.data!.result;
}

async function waitForReady(): Promise<void> {
  await evaluate(`
    new Promise((resolve, reject) => {
      const deadline = Date.now() + 5000;
      const poll = () => {
        if (document.querySelector('[data-example-status]')?.getAttribute('data-example-status') === 'ready') {
          resolve(true);
          return;
        }
        if (Date.now() >= deadline) {
          reject(new Error('Examples Application did not become ready.'));
          return;
        }
        setTimeout(poll, 25);
      };
      poll();
    })
  `);
}

async function waitForControlPresent(label: string): Promise<void> {
  await evaluate(`
    new Promise((resolve, reject) => {
      const deadline = Date.now() + 5000;
      const selector = ${JSON.stringify(`[aria-label=${JSON.stringify(label)}]`)};
      const poll = () => {
        if (document.querySelector(selector)) {
          resolve(true);
          return;
        }
        if (Date.now() >= deadline) {
          reject(new Error('Timed out waiting for control: ' + ${JSON.stringify(label)}));
          return;
        }
        setTimeout(poll, 25);
      };
      poll();
    })
  `);
}

async function readControlStates(labels: readonly string[]): Promise<Record<string, boolean>> {
  return evaluate(`(() => {
    const labels = ${JSON.stringify(labels)};
    return Object.fromEntries(labels.map((label) => {
      const element = document.querySelector('[aria-label="' + label + '"]');
      if (!(element instanceof HTMLButtonElement)) {
        throw new Error('Missing toolbar button: ' + label);
      }
      return [label, element.disabled];
    }));
  })()`);
}

async function clickControl(label: string): Promise<void> {
  const selector = `[aria-label="${label}"]`;
  await runAgentBrowser(['scrollintoview', selector]);
  await runAgentBrowser(['click', selector]);
}

async function scrollCanvas(): Promise<void> {
  await evaluate(`new Promise((resolve) => {
    document.querySelector('.canvas-frame')?.scrollIntoView({ block: 'start' });
    requestAnimationFrame(() => resolve(true));
  })`);
}

async function readNodeCenter(id: string): Promise<Readonly<{ x: number; y: number }>> {
  return evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(`[data-nodebraid-node-id="${id}"]`)});
    if (!element) throw new Error('Missing node element: ' + ${JSON.stringify(id)});
    const bounds = element.getBoundingClientRect();
    return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
  })()`);
}

async function clickNode(id: string): Promise<void> {
  const point = await readNodeCenter(id);
  await dispatchClick(point.x, point.y, 0);
}

async function shiftClickNode(id: string): Promise<void> {
  const point = await readNodeCenter(id);
  await dispatchClick(point.x, point.y, 8);
}

async function dispatchClick(x: number, y: number, modifiers: number): Promise<void> {
  assert.ok(client && pageSessionId, 'Expected attached Chromium CDP page session.');
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0, modifiers }, pageSessionId);
  await client.send(
    'Input.dispatchMouseEvent',
    { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, modifiers },
    pageSessionId,
  );
  await client.send(
    'Input.dispatchMouseEvent',
    { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, modifiers },
    pageSessionId,
  );
}

async function readNodePositions(): Promise<Record<string, Readonly<{ x: number; y: number }>>> {
  return evaluate(`Object.fromEntries(Array.from(document.querySelectorAll('[data-nodebraid-node-id]'), (node) => [
    node.getAttribute('data-nodebraid-node-id'),
    { x: node.transform.baseVal.getItem(0).matrix.e, y: node.transform.baseVal.getItem(0).matrix.f },
  ]))`);
}

async function readMetric(name: string): Promise<string> {
  return evaluate(`document.querySelector(${JSON.stringify(`[data-example-metric="${name}"]`)})?.textContent ?? ''`);
}

async function waitForMetrics(expected: Readonly<Record<string, string>>): Promise<void> {
  await evaluate(`
    new Promise((resolve, reject) => {
      const target = ${JSON.stringify(expected)};
      const deadline = Date.now() + 5000;
      const poll = () => {
        const current = Object.fromEntries(
          Object.keys(target).map((key) => [
            key,
            document.querySelector('[data-example-metric="' + key + '"]')?.textContent ?? null,
          ]),
        );
        if (Object.entries(target).every(([key, value]) => current[key] === value)) {
          resolve(current);
          return;
        }
        if (Date.now() >= deadline) {
          reject(new Error('Expected metrics ' + JSON.stringify(target) + ', received ' + JSON.stringify(current)));
          return;
        }
        setTimeout(poll, 25);
      };
      poll();
    })
  `);
}
