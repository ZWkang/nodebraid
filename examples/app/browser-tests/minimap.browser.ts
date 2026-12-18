import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';

import {
  CdpClient,
  createAgentBrowserRunner,
  createProductionAppServer,
  readAgentBrowserCdpUrl,
} from './browser-test-harness';

interface RectBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const applicationRoot = resolve(import.meta.dir, '..');
const repositoryRoot = resolve(applicationRoot, '../..');
await mkdir(resolve(repositoryRoot, '.tmp'), { recursive: true });
const evidence = await mkdtemp(resolve(repositoryRoot, '.tmp/minimap-browser-'));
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
  `nodebraid-minimap-example-${process.pid}`,
  environment,
);
const browser = async (args: readonly string[]) => {
  const output = await runBrowser(['--config', config, ...args]);
  await appendFile(resolve(evidence, 'actions.log'), `${JSON.stringify(args)}\n${output}\n`);
  return output;
};
const server = await createProductionAppServer(applicationRoot);
let devServer: ViteDevServer | undefined;
let client: CdpClient | undefined;
let page: string | undefined;

try {
  await browser(['open', `${server.url.origin}/basic-svg?lang=en`]);
  await browser(['set', 'viewport', '1280', '960']);
  await wait(`document.querySelector('[data-example-status]')?.getAttribute('data-example-status') === 'ready'`);
  await waitForMetrics({ revision: '1', nodes: '3', edges: '1', selection: 'None', zoom: '1.00×' });
  await attachPage(server.url.origin);
  await installErrorTrap();

  // 1. Minimap renders bottom-right inside .canvas-frame with 3 nodes, viewport rect, and bilingual labels.
  const initialMinimap = await evaluate<{
    frame: RectBox;
    panel: RectBox;
    ariaLabel: string | null;
    title: string | null;
    nodeIds: readonly string[];
    hasEmpty: boolean;
    viewport: RectBox;
    nodes: Readonly<Record<string, RectBox>>;
  }>(`(() => {
    const frame = document.querySelector('.canvas-frame')?.getBoundingClientRect();
    const panel = document.querySelector('.canvas-minimap')?.getBoundingClientRect();
    const svg = document.querySelector('[data-example-minimap]');
    const viewport = svg?.querySelector('[data-minimap-viewport]');
    if (!frame || !panel || !svg || !viewport) {
      throw new Error('Missing minimap elements inside .canvas-frame.');
    }
    const readBox = (el) => ({
      x: Number(el.getAttribute('x')),
      y: Number(el.getAttribute('y')),
      width: Number(el.getAttribute('width')),
      height: Number(el.getAttribute('height')),
    });
    const nodeEls = Array.from(svg.querySelectorAll('[data-minimap-node-id]'));
    return {
      frame: { x: frame.left, y: frame.top, width: frame.width, height: frame.height },
      panel: { x: panel.left, y: panel.top, width: panel.width, height: panel.height },
      ariaLabel: svg.getAttribute('aria-label'),
      title: document.querySelector('.canvas-minimap-header')?.textContent?.trim() ?? null,
      nodeIds: nodeEls.map((el) => el.getAttribute('data-minimap-node-id')).sort(),
      hasEmpty: svg.querySelector('[data-minimap-empty]') !== null,
      viewport: readBox(viewport),
      nodes: Object.fromEntries(nodeEls.map((el) => [el.getAttribute('data-minimap-node-id'), readBox(el)])),
    };
  })()`);

  assert.deepEqual(initialMinimap.nodeIds, ['example-compose', 'example-discover', 'example-ship']);
  assert.equal(initialMinimap.hasEmpty, false);
  assert.equal(initialMinimap.title, 'Minimap');
  assert.equal(initialMinimap.ariaLabel, 'Canvas minimap');
  // Positioned bottom-right inside .canvas-frame.
  assert.ok(initialMinimap.panel.x >= initialMinimap.frame.x + initialMinimap.frame.width / 2);
  assert.ok(initialMinimap.panel.y >= initialMinimap.frame.y + initialMinimap.frame.height / 2);
  assert.ok(initialMinimap.panel.x + initialMinimap.panel.width <= initialMinimap.frame.x + initialMinimap.frame.width);
  assert.ok(
    initialMinimap.panel.y + initialMinimap.panel.height <= initialMinimap.frame.y + initialMinimap.frame.height,
  );
  // Relative node layout matches the main canvas: discover (80,100), compose (360,260), ship (660,120).
  assert.ok(initialMinimap.nodes['example-discover']!.x < initialMinimap.nodes['example-compose']!.x);
  assert.ok(initialMinimap.nodes['example-compose']!.x < initialMinimap.nodes['example-ship']!.x);
  assert.ok(initialMinimap.nodes['example-compose']!.y > initialMinimap.nodes['example-discover']!.y);
  assert.ok(initialMinimap.nodes['example-compose']!.y > initialMinimap.nodes['example-ship']!.y);

  // Bilingual switch ZH -> EN.
  assert.deepEqual(await evaluate(`globalThis.__minimapPageErrors`), []);
  await browser(['click', '[aria-label="切换到中文"]']);
  await wait(`document.querySelector('[data-example-status]')?.getAttribute('data-example-status') === 'ready'`);
  await wait(`document.querySelector('[data-example-minimap]')?.getAttribute('aria-label') === '画布缩略图'`);
  assert.equal(await evaluate(`document.querySelector('.canvas-minimap-header')?.textContent?.trim()`), '缩略图');
  await browser(['click', '[aria-label="Switch to English"]']);
  await wait(`document.querySelector('[data-example-status]')?.getAttribute('data-example-status') === 'ready'`);
  await wait(`document.querySelector('[data-example-minimap]')?.getAttribute('aria-label') === 'Canvas minimap'`);
  await installErrorTrap();

  // 2. Zoom & live mid-pan main canvas -> minimap viewport rect and InlineNodeTitle track live without lag.
  await scrollCanvas();
  await browser(['dblclick', '[data-nodebraid-node-id="example-discover"]']);
  await wait(`document.querySelector('[aria-label="Edit node title"]') !== null`);
  const assertInlineAligned = async (label: string) => {
    const aligned = await evaluate<{ dx: number; dy: number }>(`(() => {
      const node = document.querySelector('[data-nodebraid-node-id="example-discover"]')?.getBoundingClientRect();
      const overlay = document.querySelector('.inline-node-title')?.getBoundingClientRect();
      if (!node || !overlay) throw new Error('Missing node or inline overlay for alignment check.');
      return {
        dx: Math.abs(overlay.left + overlay.width / 2 - (node.left + node.width / 2)),
        dy: Math.abs(overlay.top + overlay.height / 2 - (node.top + node.height / 2)),
      };
    })()`);
    assert.ok(aligned.dx <= 2 && aligned.dy <= 2, `${label}: inline overlay drifted (${aligned.dx}, ${aligned.dy}).`);
  };
  await assertInlineAligned('Initial inline overlay');

  await browser(['click', '[aria-label="Zoom in"]']);
  await waitForMetrics({ zoom: '1.20×' });
  const zoomedViewport = await readMinimapViewport();
  assert.ok(zoomedViewport.width < initialMinimap.viewport.width, 'Zooming in must shrink visible world width.');
  assert.ok(zoomedViewport.height < initialMinimap.viewport.height, 'Zooming in must shrink visible world height.');
  await assertInlineAligned('Zoomed inline overlay');

  await scrollCanvas();
  const panStart = await canvasPoint(420, 420);
  const panMid = { x: panStart.x - 160, y: panStart.y - 140 };
  // Hold middle button and move BEFORE mouseReleased to prove live pan tracking in both minimap and InlineNodeTitle.
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...panStart, buttons: 0 });
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    ...panStart,
    button: 'middle',
    buttons: 4,
    clickCount: 1,
  });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...panMid, button: 'middle', buttons: 4 });
  await wait(`Number(document.querySelector('[data-minimap-viewport]')?.getAttribute('x')) > ${zoomedViewport.x + 5}`);
  const livePanViewport = await readMinimapViewport();
  assert.ok(livePanViewport.x > zoomedViewport.x + 5, 'Live mid-pan must shift minimap viewport right before mouseup.');
  assert.ok(livePanViewport.y > zoomedViewport.y + 5, 'Live mid-pan must shift minimap viewport down before mouseup.');
  await assertInlineAligned('Live mid-pan inline overlay');
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    ...panMid,
    button: 'middle',
    buttons: 0,
    clickCount: 1,
  });
  const pannedViewport = await readMinimapViewport();
  const discoverDuringPan = await readMinimapNode('example-discover');
  assert.ok(pannedViewport.x > zoomedViewport.x + 5, 'Panning left must shift visible world rect right in minimap.');
  assert.ok(pannedViewport.y > zoomedViewport.y + 5, 'Panning up must shift visible world rect down in minimap.');
  assert.ok(
    pannedViewport.x > discoverDuringPan.x && pannedViewport.y > discoverDuringPan.y,
    'Minimap viewport rect must reflect that example-discover moved past the top-left visible edge.',
  );

  await browser(['click', '[aria-label="Reset view"]']);
  await waitForMetrics({ zoom: '1.00×' });
  await assertInlineAligned('Reset view inline overlay');
  const resetViewport = await readMinimapViewport();
  assert.ok(Math.abs(resetViewport.x - initialMinimap.viewport.x) < 0.5);
  assert.ok(Math.abs(resetViewport.y - initialMinimap.viewport.y) < 0.5);
  assert.ok(Math.abs(resetViewport.width - initialMinimap.viewport.width) < 0.5);
  assert.ok(Math.abs(resetViewport.height - initialMinimap.viewport.height) < 0.5);

  // 3. Multi-frame live node drag -> both minimap node rect and InlineNodeTitle track every frame before mouseup and after commit.
  const discoverBefore = await readMinimapNode('example-discover');
  await scrollCanvas();
  // Grab the top-left corner of example-discover (outside the centered InlineNodeTitle input) to drag while editing.
  const discoverGrab = await evaluate<{ x: number; y: number }>(`(() => {
    const r = document.querySelector('[data-nodebraid-node-id="example-discover"]')?.getBoundingClientRect();
    if (!r) throw new Error('Missing example-discover node.');
    return { x: r.left + 12, y: r.top + 12 };
  })()`);
  const discoverMid1 = { x: discoverGrab.x + 70, y: discoverGrab.y + 50 };
  const discoverDrop = { x: discoverGrab.x + 160, y: discoverGrab.y + 120 };
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...discoverGrab, buttons: 0 });
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    ...discoverGrab,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...discoverMid1, button: 'left', buttons: 1 });
  await wait(
    `Number(document.querySelector('[data-minimap-node-id="example-discover"]')?.getAttribute('x')) > ${discoverBefore.x + 5}`,
  );
  // Revision is still 1 mid-drag, yet both minimap node rect and InlineNodeTitle must already track frame 1!
  await waitForMetrics({ revision: '1' });
  const discoverFrame1 = await readMinimapNode('example-discover');
  assert.ok(discoverFrame1.x > discoverBefore.x + 5, 'Frame 1 mid-drag must shift minimap node right before mouseup.');
  assert.ok(discoverFrame1.y > discoverBefore.y + 5, 'Frame 1 mid-drag must shift minimap node down before mouseup.');
  await assertInlineAligned('Live mid-drag frame 1 inline overlay');
  // Frame 2 must advance both minimap and InlineNodeTitle further while revision stays 1 (no dropped frames / freeze).
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...discoverDrop, button: 'left', buttons: 1 });
  await wait(
    `Number(document.querySelector('[data-minimap-node-id="example-discover"]')?.getAttribute('x')) > ${discoverFrame1.x + 5}`,
  );
  await waitForMetrics({ revision: '1' });
  const discoverFrame2 = await readMinimapNode('example-discover');
  assert.ok(
    discoverFrame2.x > discoverFrame1.x + 5,
    'Frame 2 mid-drag must advance minimap node right further before mouseup.',
  );
  assert.ok(
    discoverFrame2.y > discoverFrame1.y + 5,
    'Frame 2 mid-drag must advance minimap node down further before mouseup.',
  );
  await assertInlineAligned('Live mid-drag frame 2 inline overlay');
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    ...discoverDrop,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  });
  await waitForMetrics({ revision: '2' });
  await assertInlineAligned('Committed drag inline overlay');
  const discoverAfter = await readMinimapNode('example-discover');
  assert.ok(discoverAfter.x > discoverFrame1.x + 5, 'Moving node right must shift its minimap rect right.');
  assert.ok(discoverAfter.y > discoverFrame1.y + 5, 'Moving node down must shift its minimap rect down.');
  await browser(['click', '[aria-label="Edit node title"]']);
  await browser(['press', 'Escape']);
  await wait(`document.querySelector('[aria-label="Edit node title"]') === null`);

  // 4. Distant node jump via minimap click preserves zoom, Selection, Document, and History.
  const distantFixture = {
    type: 'nodebraid/document',
    version: 1,
    dataFormat: 'nodebraid.examples/data-v1',
    nodes: [
      {
        id: 'example-far',
        type: 'step',
        position: { x: 2200, y: 1400 },
        size: { width: 160, height: 88 },
        data: JSON.stringify({ label: 'Distant', tags: [] }),
      },
      {
        id: 'example-near',
        type: 'step',
        position: { x: 80, y: 100 },
        size: { width: 160, height: 88 },
        data: JSON.stringify({ label: 'Near', tags: [] }),
      },
    ],
    edges: [],
  };
  const fixturePath = resolve(evidence, 'distant-nodes.json');
  await Bun.write(fixturePath, JSON.stringify(distantFixture));
  await browser(['upload', '[aria-label="Document file"]', fixturePath]);
  await waitForMetrics({ nodes: '2', edges: '0', history: '— / —' });
  await browser(['click', '[aria-label="Reset view"]']);
  await waitForMetrics({ zoom: '1.00×' });

  // Select near node and zoom to 1.20x before jumping to the distant node.
  await scrollCanvas();
  await browser(['click', '[data-nodebraid-node-id="example-near"]']);
  await waitForMetrics({ selection: 'example-near' });
  await browser(['click', '[aria-label="Zoom in"]']);
  await waitForMetrics({ zoom: '1.20×' });

  const beforeJump = await evaluate<{
    revision: string | null;
    selection: string | null;
    zoom: string | null;
    history: string | null;
    undoDisabled: boolean;
    redoDisabled: boolean;
    farInsideCanvas: boolean;
    nearMinimapSelected: string | null;
    scale: number;
    nodePositions: Readonly<Record<string, Readonly<{ x: number; y: number }>>>;
  }>(`(() => {
    const target = document.querySelector('.canvas-target').getBoundingClientRect();
    const far = document.querySelector('[data-nodebraid-node-id="example-far"]').getBoundingClientRect();
    const matrix = document.querySelector('[data-nodebraid-renderer-svg-root]').transform.baseVal.consolidate().matrix;
    const metric = (name) => document.querySelector('[data-example-metric="' + name + '"]')?.textContent ?? null;
    return {
      revision: metric('revision'),
      selection: metric('selection'),
      zoom: metric('zoom'),
      history: metric('history'),
      undoDisabled: document.querySelector('[aria-label="Undo"]').disabled,
      redoDisabled: document.querySelector('[aria-label="Redo"]').disabled,
      farInsideCanvas: far.left >= target.left && far.right <= target.right && far.top >= target.top && far.bottom <= target.bottom,
      nearMinimapSelected: document.querySelector('[data-minimap-node-id="example-near"]')?.getAttribute('data-minimap-selected') ?? null,
      scale: matrix.a,
      nodePositions: Object.fromEntries(Array.from(document.querySelectorAll('[data-nodebraid-node-id]'), (el) => [
        el.getAttribute('data-nodebraid-node-id'),
        { x: el.transform.baseVal.getItem(0).matrix.e, y: el.transform.baseVal.getItem(0).matrix.f },
      ])),
    };
  })()`);

  assert.equal(beforeJump.farInsideCanvas, false, 'Distant node should start off-screen before minimap click.');
  assert.equal(beforeJump.nearMinimapSelected, 'true');
  assert.equal(beforeJump.undoDisabled, true);
  assert.equal(beforeJump.redoDisabled, true);

  // Click the distant node on the minimap (round to integer CSS pixel to match MouseEvent clientX/Y).
  await scrollCanvas();
  const farMinimapClick = await center('[data-minimap-node-id="example-far"]');
  await clickPoint({ x: Math.round(farMinimapClick.x), y: Math.round(farMinimapClick.y) });

  // Wait until main canvas centers on the distant node (1 minimap CSS px ≈ 15.5 canvas px at 1.2× zoom).
  await wait(`(() => {
    const target = document.querySelector('.canvas-target').getBoundingClientRect();
    const far = document.querySelector('[data-nodebraid-node-id="example-far"]').getBoundingClientRect();
    const dx = Math.abs((far.left + far.width / 2) - (target.left + target.width / 2));
    const dy = Math.abs((far.top + far.height / 2) - (target.top + target.height / 2));
    return dx < 16 && dy < 16;
  })()`);

  const afterJump = await evaluate<{
    revision: string | null;
    selection: string | null;
    zoom: string | null;
    history: string | null;
    undoDisabled: boolean;
    redoDisabled: boolean;
    scale: number;
    farCenterDelta: Readonly<{ dx: number; dy: number }>;
    minimapCenterDelta: Readonly<{ dx: number; dy: number }>;
    nodePositions: Readonly<Record<string, Readonly<{ x: number; y: number }>>>;
  }>(`(() => {
    const target = document.querySelector('.canvas-target').getBoundingClientRect();
    const far = document.querySelector('[data-nodebraid-node-id="example-far"]').getBoundingClientRect();
    const mmFar = document.querySelector('[data-minimap-node-id="example-far"]');
    const mmViewport = document.querySelector('[data-minimap-viewport]');
    const matrix = document.querySelector('[data-nodebraid-renderer-svg-root]').transform.baseVal.consolidate().matrix;
    const metric = (name) => document.querySelector('[data-example-metric="' + name + '"]')?.textContent ?? null;
    const boxCenter = (el) => ({
      x: Number(el.getAttribute('x')) + Number(el.getAttribute('width')) / 2,
      y: Number(el.getAttribute('y')) + Number(el.getAttribute('height')) / 2,
    });
    const mmFarCenter = boxCenter(mmFar);
    const mmViewportCenter = boxCenter(mmViewport);
    return {
      revision: metric('revision'),
      selection: metric('selection'),
      zoom: metric('zoom'),
      history: metric('history'),
      undoDisabled: document.querySelector('[aria-label="Undo"]').disabled,
      redoDisabled: document.querySelector('[aria-label="Redo"]').disabled,
      scale: matrix.a,
      farCenterDelta: {
        dx: Math.abs((far.left + far.width / 2) - (target.left + target.width / 2)),
        dy: Math.abs((far.top + far.height / 2) - (target.top + target.height / 2)),
      },
      minimapCenterDelta: {
        dx: Math.abs(mmFarCenter.x - mmViewportCenter.x),
        dy: Math.abs(mmFarCenter.y - mmViewportCenter.y),
      },
      nodePositions: Object.fromEntries(Array.from(document.querySelectorAll('[data-nodebraid-node-id]'), (el) => [
        el.getAttribute('data-nodebraid-node-id'),
        { x: el.transform.baseVal.getItem(0).matrix.e, y: el.transform.baseVal.getItem(0).matrix.f },
      ])),
    };
  })()`);

  assert.ok(
    afterJump.farCenterDelta.dx < 16,
    `Expected distant node centered horizontally within 1 minimap px, dx=${afterJump.farCenterDelta.dx}`,
  );
  assert.ok(
    afterJump.farCenterDelta.dy < 16,
    `Expected distant node centered vertically within 1 minimap px, dy=${afterJump.farCenterDelta.dy}`,
  );
  assert.ok(
    afterJump.minimapCenterDelta.dx < 2,
    `Expected minimap viewport centered on distant node, dx=${afterJump.minimapCenterDelta.dx}`,
  );
  assert.ok(
    afterJump.minimapCenterDelta.dy < 2,
    `Expected minimap viewport centered on distant node, dy=${afterJump.minimapCenterDelta.dy}`,
  );
  assert.ok(Math.abs(afterJump.scale - beforeJump.scale) < 0.0001, 'Minimap jump must preserve zoom.');
  assert.equal(afterJump.zoom, beforeJump.zoom);
  assert.equal(afterJump.selection, 'example-near', 'Minimap jump must preserve prior Selection.');
  assert.equal(afterJump.revision, beforeJump.revision, 'Minimap jump must preserve Document revision.');
  assert.equal(afterJump.history, '— / —', 'Minimap jump must not record History.');
  assert.equal(afterJump.undoDisabled, true);
  assert.equal(afterJump.redoDisabled, true);
  assert.deepEqual(afterJump.nodePositions, beforeJump.nodePositions);

  // 5. Delete all nodes -> empty graph renders cleanly with explicit [data-minimap-empty] placeholder.
  await evaluate(`document.querySelector('.canvas-target')?.focus()`);
  await pressDelete();
  await waitForMetrics({ nodes: '1', selection: 'None' });
  await browser(['click', '[data-nodebraid-node-id="example-far"]']);
  await waitForMetrics({ selection: 'example-far' });
  await evaluate(`document.querySelector('.canvas-target')?.focus()`);
  await pressDelete();
  await waitForMetrics({ nodes: '0', edges: '0', selection: 'None' });

  const emptyState = await evaluate<{
    nodeCount: number;
    emptyText: string | null;
    viewport: RectBox;
  }>(`(() => {
    const svg = document.querySelector('[data-example-minimap]');
    const vp = svg?.querySelector('[data-minimap-viewport]');
    return {
      nodeCount: svg?.querySelectorAll('[data-minimap-node-id]').length ?? -1,
      emptyText: svg?.querySelector('[data-minimap-empty]')?.textContent?.trim() ?? null,
      viewport: {
        x: Number(vp?.getAttribute('x')),
        y: Number(vp?.getAttribute('y')),
        width: Number(vp?.getAttribute('width')),
        height: Number(vp?.getAttribute('height')),
      },
    };
  })()`);
  assert.equal(emptyState.nodeCount, 0);
  assert.equal(emptyState.emptyText, 'Empty canvas');
  assert.ok(Number.isFinite(emptyState.viewport.x) && Number.isFinite(emptyState.viewport.y));
  assert.ok(emptyState.viewport.width > 0 && emptyState.viewport.height > 0);

  // Verify zero page errors before switching language, then verify ZH empty placeholder too.
  assert.deepEqual(await evaluate(`globalThis.__minimapPageErrors`), []);
  await browser(['scrollintoview', '[aria-label="切换到中文"]']);
  await browser(['click', '[aria-label="切换到中文"]']);
  await wait(`document.querySelector('[data-example-status]')?.getAttribute('data-example-status') === 'ready'`);
  await wait(`document.querySelector('[data-minimap-empty]')?.textContent?.trim() === '画布为空'`);
  await installErrorTrap();

  // Clicking empty minimap must pan cleanly without errors.
  await scrollCanvas();
  const transformBeforeEmptyClick = await evaluate<string | null>(
    `document.querySelector('[data-nodebraid-renderer-svg-root]')?.getAttribute('transform') ?? null`,
  );
  const minimapBounds = await evaluate<{ left: number; top: number; width: number; height: number }>(`(() => {
    const r = document.querySelector('[data-example-minimap]').getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  })()`);
  await clickPoint({
    x: minimapBounds.left + minimapBounds.width * 0.25,
    y: minimapBounds.top + minimapBounds.height * 0.25,
  });
  await wait(
    `document.querySelector('[data-nodebraid-renderer-svg-root]')?.getAttribute('transform') !== ${JSON.stringify(transformBeforeEmptyClick)}`,
  );
  assert.equal(await evaluate(`document.querySelector('[role="alert"]')`), null);
  assert.deepEqual(await evaluate(`globalThis.__minimapPageErrors`), []);

  // 6. Reset example remounts minimap cleanly and deleting a node with a dirty InlineNodeTitle draft does not deadlock editing.
  await browser(['click', '[aria-label="重置示例"]']);
  await wait(`document.querySelector('[data-example-status]')?.getAttribute('data-example-status') === 'ready'`);
  await waitForMetrics({ revision: '1', nodes: '3', edges: '1' });
  await wait(
    `document.querySelectorAll('[data-example-minimap] [data-minimap-node-id]').length === 3 && document.querySelector('[data-minimap-empty]') === null`,
  );
  await scrollCanvas();
  await browser(['dblclick', '[data-nodebraid-node-id="example-discover"]']);
  await wait(`document.querySelector('[aria-label="编辑节点标题"]') !== null`);
  await browser(['fill', '[aria-label="编辑节点标题"]', 'Unsaved dirty title']);
  const discoverCorner = await evaluate<{ x: number; y: number }>(`(() => {
    const r = document.querySelector('[data-nodebraid-node-id="example-discover"]')?.getBoundingClientRect();
    if (!r) throw new Error('Missing example-discover node.');
    return { x: r.left + 12, y: r.top + 12 };
  })()`);
  await clickPoint(discoverCorner);
  await waitForMetrics({ selection: 'example-discover' });
  await evaluate(`document.querySelector('.canvas-target')?.focus()`);
  await pressDelete();
  await waitForMetrics({ nodes: '2', selection: '无' });
  await wait(`document.querySelector('[aria-label="编辑节点标题"]') === null`);
  await browser(['dblclick', '[data-nodebraid-node-id="example-compose"]']);
  await wait(`document.querySelector('[aria-label="编辑节点标题"]')?.value === 'step'`);
  await browser(['press', 'Escape']);
  await wait(`document.querySelector('[aria-label="编辑节点标题"]') === null`);
  assert.deepEqual(await evaluate(`globalThis.__minimapPageErrors`), []);

  // 7. Development-mode React 19 <StrictMode> double-mount & Reset remount verification for InlineNodeTitle and CanvasMinimap.
  devServer = await createServer({
    root: applicationRoot,
    mode: 'development',
    server: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
  });
  await devServer.listen();
  const devOrigin = devServer.resolvedUrls?.local[0]?.replace(/\/$/, '');
  assert.ok(devOrigin, 'Expected Vite development server URL for StrictMode verification.');
  client?.close();
  client = undefined;
  page = undefined;
  await browser(['open', `${devOrigin}/basic-svg?lang=en`]);
  await browser(['set', 'viewport', '1280', '960']);
  await wait(`document.querySelector('[data-example-status]')?.getAttribute('data-example-status') === 'ready'`);
  await waitForMetrics({ revision: '1', nodes: '3', edges: '1', selection: 'None', zoom: '1.00×' });
  await attachPage(devOrigin);
  await installErrorTrap();
  const isDevStrictEntry = await evaluate<boolean>(`document.querySelector('script[src*="/src/main.tsx"]') !== null`);
  assert.equal(isDevStrictEntry, true, 'Expected Vite dev-mode /src/main.tsx (<StrictMode>) entrypoint.');
  await wait(`document.querySelectorAll('[data-example-minimap] [data-minimap-node-id]').length === 3`);
  await browser(['click', '[aria-label="Reset example"]']);
  await wait(`document.querySelector('[data-example-status]')?.getAttribute('data-example-status') === 'ready'`);
  await waitForMetrics({ revision: '1', nodes: '3', edges: '1', selection: 'None', zoom: '1.00×' });
  await scrollCanvas();
  await browser(['dblclick', '[data-nodebraid-node-id="example-discover"]']);
  await wait(`document.querySelector('[aria-label="Edit node title"]') !== null`);
  await assertInlineAligned('StrictMode remount inline overlay');
  const strictBefore = await readMinimapNode('example-discover');
  const strictGrab = await evaluate<{ x: number; y: number }>(`(() => {
    const r = document.querySelector('[data-nodebraid-node-id="example-discover"]')?.getBoundingClientRect();
    if (!r) throw new Error('Missing example-discover node in StrictMode.');
    return { x: r.left + 12, y: r.top + 12 };
  })()`);
  const strictMid1 = { x: strictGrab.x + 60, y: strictGrab.y + 40 };
  const strictMid2 = { x: strictGrab.x + 130, y: strictGrab.y + 90 };
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...strictGrab, buttons: 0 });
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    ...strictGrab,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...strictMid1, button: 'left', buttons: 1 });
  await wait(
    `Number(document.querySelector('[data-minimap-node-id="example-discover"]')?.getAttribute('x')) > ${strictBefore.x + 5}`,
  );
  const strictFrame1 = await readMinimapNode('example-discover');
  await assertInlineAligned('StrictMode live drag frame 1');
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...strictMid2, button: 'left', buttons: 1 });
  await wait(
    `Number(document.querySelector('[data-minimap-node-id="example-discover"]')?.getAttribute('x')) > ${strictFrame1.x + 5}`,
  );
  await waitForMetrics({ revision: '1' });
  await assertInlineAligned('StrictMode live drag frame 2');
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    ...strictMid2,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  });
  await waitForMetrics({ revision: '2' });
  await assertInlineAligned('StrictMode committed drag');
  assert.deepEqual(await evaluate(`globalThis.__minimapPageErrors`), []);
  console.log(`Minimap workflow passed; evidence: ${evidence}`);
} catch (error) {
  await browser(['screenshot', resolve(evidence, 'failure.png')]);
  console.error(`Minimap workflow failed; evidence: ${evidence}`);
  throw error;
} finally {
  client?.close();
  await browser(['close']);
  await devServer?.close();
  await server.stop(true);
}

async function evaluate<T = unknown>(expression: string): Promise<T> {
  const output = await browser(['eval', expression, '--json']);
  const result = JSON.parse(output) as { success: boolean; data: { result: T } | null; error: unknown };
  assert.equal(result.success, true, JSON.stringify(result.error));
  assert.ok(result.data);
  return result.data.result;
}

async function installErrorTrap(): Promise<void> {
  await evaluate(`(() => {
    globalThis.__minimapPageErrors = [];
    addEventListener('error', (event) => globalThis.__minimapPageErrors.push(String(event.message || event.error)));
    addEventListener('unhandledrejection', (event) => globalThis.__minimapPageErrors.push(String(event.reason)));
    return true;
  })()`);
}

async function wait(expression: string): Promise<void> {
  await evaluate(`new Promise((resolve, reject) => {
    const deadline = Date.now() + 5000;
    const read = () => {
      if (${expression}) return resolve(true);
      if (Date.now() > deadline) return reject(new Error('Minimap condition did not become true: ' + ${JSON.stringify(expression)}));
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

async function readMinimapViewport(): Promise<RectBox> {
  return evaluate(`(() => {
    const vp = document.querySelector('[data-minimap-viewport]');
    if (!vp) throw new Error('Missing minimap viewport rect.');
    return {
      x: Number(vp.getAttribute('x')),
      y: Number(vp.getAttribute('y')),
      width: Number(vp.getAttribute('width')),
      height: Number(vp.getAttribute('height')),
    };
  })()`);
}

async function readMinimapNode(id: string): Promise<RectBox> {
  return evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(`[data-minimap-node-id="${id}"]`)});
    if (!el) throw new Error('Missing minimap node rect: ' + ${JSON.stringify(id)});
    return {
      x: Number(el.getAttribute('x')),
      y: Number(el.getAttribute('y')),
      width: Number(el.getAttribute('width')),
      height: Number(el.getAttribute('height')),
    };
  })()`);
}

async function attachPage(expectedOrigin: string): Promise<void> {
  client = await CdpClient.connect(await readAgentBrowserCdpUrl(browser));
  const targets = (await client.send('Target.getTargets')) as {
    targetInfos: { targetId: string; type: string; url: string }[];
  };
  const target = targets.targetInfos.find((item) => item.type === 'page' && item.url.startsWith(expectedOrigin));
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

async function canvasPoint(x: number, y: number): Promise<{ x: number; y: number }> {
  return evaluate(`(() => {
    const bounds = document.querySelector('.canvas-target').getBoundingClientRect();
    return { x: bounds.left + ${x}, y: bounds.top + ${y} };
  })()`);
}

async function center(selector: string): Promise<{ x: number; y: number }> {
  return evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) throw new Error('Missing element ' + ${JSON.stringify(selector)});
    const bounds = element.getBoundingClientRect();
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

async function pressDelete(): Promise<void> {
  await send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'Delete',
    code: 'Delete',
    windowsVirtualKeyCode: 46,
  });
  await send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'Delete',
    code: 'Delete',
    windowsVirtualKeyCode: 46,
  });
}
