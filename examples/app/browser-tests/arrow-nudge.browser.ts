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
const evidence = await mkdtemp(resolve(repositoryRoot, '.tmp/arrow-nudge-browser-'));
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
  `nodebraid-arrow-nudge-${process.pid}`,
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

try {
  await browser(['open', `${server.url.origin}/basic-svg?lang=en`]);
  await browser(['set', 'viewport', '1280', '960']);
  await waitForMetrics({ revision: '1', nodes: '3', edges: '1', selection: 'None', zoom: '1.00×' });
  await attachPage();
  await browser(['screenshot', resolve(evidence, 'before.png')]);

  assert.deepEqual(await position('example-discover'), { x: 80, y: 100 });
  assert.deepEqual(await position('example-compose'), { x: 360, y: 260 });
  assert.deepEqual(await position('example-ship'), { x: 660, y: 120 });

  // Unfocused canvas (focus moved to a toolbar button) must not nudge selected nodes.
  await browser(['click', nodeSelector('example-discover')]);
  await waitForMetrics({ selection: 'example-discover', revision: '1' });
  await browser(['click', '[aria-label="Zoom in"]']);
  await waitForMetrics({ selection: 'example-discover', zoom: '1.20×', revision: '1' });
  assert.equal(await isCanvasFocused(), false, 'Expected toolbar button click to move focus off the canvas.');
  await dispatchArrow('ArrowRight');
  await dispatchArrow('ArrowDown', { shift: true });
  await waitForIdleFrame();
  assert.deepEqual(await position('example-discover'), { x: 80, y: 100 });
  await waitForMetrics({ revision: '1' });

  // Multi-select on focused, zoomed & panned canvas: ArrowRight moves by exact world delta +8.
  await scrollCanvas();
  await clickPoint(await center(nodeSelector('example-discover')));
  await shiftClickPoint(await center(nodeSelector('example-compose')));
  await waitForMetrics({ selection: 'example-compose, example-discover', revision: '1' });
  assert.equal(await isCanvasFocused(), true, 'Expected canvas focus after selecting nodes.');

  const beforePanTransform = await readViewportTransform();
  await wheelAtCanvas(240, 180, -80);
  const zoomedInTransform = await readViewportTransform();
  assert.notEqual(zoomedInTransform, beforePanTransform);
  assert.equal(await isCanvasFocused(), true);

  await installArrowObservation('ArrowRight');
  await dispatchArrow('ArrowRight');
  await waitForMetrics({ revision: '2', history: 'Undo / —' });
  assert.deepEqual(await evaluate('globalThis.__nodebraidArrowKeyObservation'), {
    trusted: true,
    defaultPrevented: true,
  });
  assert.deepEqual(await position('example-discover'), { x: 88, y: 100 });
  assert.deepEqual(await position('example-compose'), { x: 368, y: 260 });
  assert.deepEqual(await position('example-ship'), { x: 660, y: 120 });

  // Repeated keydown events execute via allowRepeat: true while still preventing default scroll.
  await installArrowObservation('ArrowRight');
  await dispatchArrow('ArrowRight', { repeat: true });
  await waitForMetrics({ revision: '3', history: 'Undo / —' });
  assert.deepEqual(await evaluate('globalThis.__nodebraidArrowKeyObservation'), {
    trusted: true,
    defaultPrevented: true,
  });
  assert.deepEqual(await position('example-discover'), { x: 96, y: 100 });
  assert.deepEqual(await position('example-compose'), { x: 376, y: 260 });

  // Zoom out and pan differently: Shift+ArrowDown still moves by exact world delta +16.
  await wheelAtCanvas(520, 320, 220);
  const zoomedOutTransform = await readViewportTransform();
  assert.notEqual(zoomedOutTransform, zoomedInTransform);
  assert.equal(await isCanvasFocused(), true);

  await installArrowObservation('ArrowDown');
  await dispatchArrow('ArrowDown', { shift: true });
  await waitForMetrics({ revision: '4', history: 'Undo / —' });
  assert.deepEqual(await evaluate('globalThis.__nodebraidArrowKeyObservation'), {
    trusted: true,
    defaultPrevented: true,
  });
  assert.deepEqual(await position('example-discover'), { x: 96, y: 116 });
  assert.deepEqual(await position('example-compose'), { x: 376, y: 276 });
  assert.deepEqual(await position('example-ship'), { x: 660, y: 120 });
  await browser(['screenshot', resolve(evidence, 'nudged-multi.png')]);

  // One Undo reverses each multi-node nudge transaction; Redo reapplies it.
  await browser(['scrollintoview', '[aria-label="Undo"]']);
  await browser(['click', '[aria-label="Undo"]']);
  await waitForMetrics({ revision: '5' });
  assert.deepEqual(await position('example-discover'), { x: 96, y: 100 });
  assert.deepEqual(await position('example-compose'), { x: 376, y: 260 });

  await browser(['click', '[aria-label="Undo"]']);
  await waitForMetrics({ revision: '6' });
  assert.deepEqual(await position('example-discover'), { x: 88, y: 100 });
  assert.deepEqual(await position('example-compose'), { x: 368, y: 260 });

  await browser(['click', '[aria-label="Undo"]']);
  await waitForMetrics({ revision: '7' });
  assert.deepEqual(await position('example-discover'), { x: 80, y: 100 });
  assert.deepEqual(await position('example-compose'), { x: 360, y: 260 });

  await browser(['click', '[aria-label="Redo"]']);
  await waitForMetrics({ revision: '8' });
  assert.deepEqual(await position('example-discover'), { x: 88, y: 100 });
  assert.deepEqual(await position('example-compose'), { x: 368, y: 260 });

  // Text input in Node properties keeps native cursor movement on Arrow keys without nudging the node.
  await browser(['click', '[aria-label="Reset view"]']);
  await scrollCanvas();
  await clickPoint(await center(nodeSelector('example-discover')));
  await waitForMetrics({ selection: 'example-discover', revision: '8' });
  await wait(
    `document.querySelector('[data-example-editor-node]')?.getAttribute('data-example-editor-node') === 'example-discover'`,
  );

  const labelInput = '[aria-label="Node label"]';
  await browser(['fill', labelInput, 'AB']);
  assert.equal(await evaluate(`document.activeElement?.matches(${JSON.stringify(labelInput)})`), true);
  await dispatchArrow('ArrowLeft');
  assert.equal(await evaluate(`document.activeElement?.selectionStart`), 1);
  await send('Input.insertText', { text: 'X' });
  assert.equal(await evaluate(`document.activeElement?.value`), 'AXB');
  assert.equal(await evaluate(`document.activeElement?.selectionStart`), 2);
  await dispatchArrow('ArrowLeft', { shift: true });
  assert.deepEqual(
    await evaluate(`({ start: document.activeElement?.selectionStart, end: document.activeElement?.selectionEnd })`),
    { start: 1, end: 2 },
  );
  await waitForIdleFrame();
  assert.deepEqual(await position('example-discover'), { x: 88, y: 100 });
  await waitForMetrics({ revision: '8' });
  await browser(['click', '[aria-label="Cancel changes"]']);

  // Inline title editor input also keeps native cursor movement and returns focus to canvas on Escape.
  const inlineInput = '[aria-label="Edit node title"]';
  await browser(['dblclick', nodeSelector('example-discover')]);
  assert.equal(await evaluate(`document.activeElement?.matches(${JSON.stringify(inlineInput)})`), true);
  await browser(['fill', inlineInput, 'CD']);
  await dispatchArrow('ArrowLeft');
  assert.equal(await evaluate(`document.activeElement?.selectionStart`), 1);
  await send('Input.insertText', { text: 'Y' });
  assert.equal(await evaluate(`document.activeElement?.value`), 'CYD');
  assert.equal(await evaluate(`document.activeElement?.selectionStart`), 2);
  await waitForIdleFrame();
  assert.deepEqual(await position('example-discover'), { x: 88, y: 100 });
  await waitForMetrics({ revision: '8' });

  await browser(['press', 'Escape']);
  assert.equal(await isCanvasFocused(), true, 'Expected Escape from inline editor to restore canvas focus.');
  await dispatchArrow('ArrowUp');
  await waitForMetrics({ revision: '9' });
  assert.deepEqual(await position('example-discover'), { x: 88, y: 92 });
  await browser(['screenshot', resolve(evidence, 'after.png')]);

  console.log(`Arrow nudge browser workflow passed; evidence: ${evidence}`);
} catch (error) {
  await browser(['screenshot', resolve(evidence, 'failure.png')]);
  console.error(`Arrow nudge browser workflow failed; evidence: ${evidence}`);
  throw error;
} finally {
  client?.close();
  await browser(['close']);
  await server.stop(true);
}

function nodeSelector(id: string): string {
  return `[data-nodebraid-node-id="${id}"]`;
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
      if (Date.now() > deadline) return reject(new Error('Arrow nudge condition did not become true: ' + ${JSON.stringify(expression)}));
      setTimeout(read, 25);
    };
    read();
  })`);
}

async function waitForMetrics(expected: Record<string, string>): Promise<void> {
  await wait(
    `Object.entries(${JSON.stringify(expected)}).every(([key, value]) => document.querySelector('[data-example-metric="' + key + '"]')?.textContent === value)`,
  );
}

async function waitForIdleFrame(): Promise<void> {
  await evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
}

async function position(id: string): Promise<{ x: number; y: number }> {
  return evaluate(`(() => {
    const matrix = document.querySelector(${JSON.stringify(nodeSelector(id))}).transform.baseVal.getItem(0).matrix;
    return { x: matrix.e, y: matrix.f };
  })()`);
}

async function isCanvasFocused(): Promise<boolean> {
  return evaluate(`document.activeElement === document.querySelector('.canvas-target')`);
}

async function readViewportTransform(): Promise<string> {
  return evaluate(`document.querySelector('[data-nodebraid-renderer-svg-root]')?.getAttribute('transform') ?? ''`);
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

async function send(method: string, params: Record<string, unknown>): Promise<unknown> {
  assert.ok(client);
  assert.ok(page);
  return client.send(method, params, page);
}

async function scrollCanvas(): Promise<void> {
  await browser(['scrollintoview', '.canvas-target']);
}

async function center(selector: string): Promise<{ x: number; y: number }> {
  return evaluate(`(() => {
    const bounds = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
  })()`);
}

async function clickPoint(point: { x: number; y: number }): Promise<void> {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, buttons: 0 });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    ...point,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  });
}

async function shiftClickPoint(point: { x: number; y: number }): Promise<void> {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, buttons: 0, modifiers: 8 });
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    ...point,
    button: 'left',
    buttons: 1,
    clickCount: 1,
    modifiers: 8,
  });
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    ...point,
    button: 'left',
    buttons: 0,
    clickCount: 1,
    modifiers: 8,
  });
}

async function wheelAtCanvas(offsetX: number, offsetY: number, deltaY: number): Promise<void> {
  const point = await evaluate<{ x: number; y: number }>(`(() => {
    const bounds = document.querySelector('.canvas-target').getBoundingClientRect();
    return { x: bounds.left + ${offsetX}, y: bounds.top + ${offsetY} };
  })()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...point, deltaX: 0, deltaY });
  await waitForIdleFrame();
}

async function installArrowObservation(code: string): Promise<void> {
  await evaluate(`(() => {
    globalThis.__nodebraidArrowKeyObservation = { trusted: false, defaultPrevented: false };
    document.querySelector('.canvas-target')?.addEventListener('keydown', (event) => {
      if (event.code === ${JSON.stringify(code)}) {
        globalThis.__nodebraidArrowKeyObservation = {
          trusted: event.isTrusted,
          defaultPrevented: event.defaultPrevented,
        };
      }
    }, { once: true });
    return true;
  })()`);
}

async function dispatchArrow(
  code: 'ArrowLeft' | 'ArrowUp' | 'ArrowRight' | 'ArrowDown',
  options?: { readonly shift?: boolean; readonly repeat?: boolean },
): Promise<void> {
  const modifiers = options?.shift ? 8 : 0;
  const windowsVirtualKeyCode = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[code];
  await send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: code,
    code,
    modifiers,
    windowsVirtualKeyCode,
    autoRepeat: options?.repeat ?? false,
  });
  await send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: code,
    code,
    modifiers,
    windowsVirtualKeyCode,
  });
}
