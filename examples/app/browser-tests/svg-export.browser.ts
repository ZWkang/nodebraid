import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  CdpClient,
  createAgentBrowserRunner,
  createProductionAppServer,
  downloadBrowserFile,
  readAgentBrowserCdpUrl,
} from './browser-test-harness';

const applicationRoot = resolve(import.meta.dir, '..');
const repositoryRoot = resolve(applicationRoot, '../..');
await mkdir(resolve(repositoryRoot, '.tmp'), { recursive: true });
const evidence = await mkdtemp(resolve(repositoryRoot, '.tmp/svg-export-browser-'));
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
  `nodebraid-svg-export-${process.pid}`,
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
let browserContextId: string | undefined;

const exportFixture = {
  type: 'nodebraid/document',
  version: 1,
  dataFormat: 'nodebraid.examples/data-v1',
  nodes: [
    {
      id: 'node-left',
      type: 'step',
      position: { x: 80, y: 100 },
      size: { width: 160, height: 88 },
      data: JSON.stringify({ label: 'Review & sign-off', tags: ['gate'] }),
    },
    {
      id: 'node-offscreen',
      type: 'note',
      position: { x: 1800, y: 900 },
      size: { width: 160, height: 88 },
      data: JSON.stringify({ label: 'Off-screen publish', tags: [] }),
    },
    {
      id: 'node-right',
      type: 'step',
      position: { x: 620, y: 120 },
      size: { width: 160, height: 88 },
      data: JSON.stringify({ label: 'Prepare', tags: [] }),
    },
  ],
  edges: [
    {
      id: 'edge-forward',
      type: 'flow',
      source: { nodeId: 'node-left', portId: 'output' },
      target: { nodeId: 'node-offscreen' },
      data: JSON.stringify({ label: 'Approved', tags: [] }),
    },
    {
      id: 'edge-wrap',
      type: 'sequence',
      source: { nodeId: 'node-right', portId: 'output' },
      target: { nodeId: 'node-left', portId: 'input' },
      data: JSON.stringify({ label: 'Retry route', tags: [] }),
    },
  ],
};

const emptyFixture = {
  type: 'nodebraid/document',
  version: 1,
  dataFormat: 'nodebraid.examples/data-v1',
  nodes: [],
  edges: [],
};

try {
  await browser(['open', `${server.url.origin}/basic-svg?lang=en`]);
  await browser(['set', 'viewport', '1280', '960']);
  await waitForMetrics({ nodes: '3', edges: '1', history: 'Undo / —' });
  assert.equal(await evaluate(`document.querySelector('[aria-label="Export SVG"]')?.disabled`), false);
  await attachPage();

  const fixturePath = resolve(evidence, 'export-fixture.json');
  await Bun.write(fixturePath, JSON.stringify(exportFixture));
  await browser(['upload', '[aria-label="Document file"]', fixturePath]);
  await waitForMetrics({ nodes: '3', edges: '2', history: '— / —' });

  // Select the wrapping edge so selection highlight + reconnect endpoint handles + Edge label editor are all active.
  await scrollCanvas();
  const edgeMidpoint = await evaluate<{ x: number; y: number }>(`(() => {
    const path = document.querySelector('[data-nodebraid-edge-id="edge-wrap"] [data-nodebraid-edge-path]');
    const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
    return { x: point.x, y: point.y };
  })()`);
  await clickPoint(edgeMidpoint);
  await waitForMetrics({ selection: 'edge-wrap' });
  assert.equal(
    await evaluate(`document.querySelectorAll('[data-nodebraid-edge-endpoint-edge-id="edge-wrap"]').length`),
    2,
  );
  assert.equal(await evaluate(`document.querySelector('[aria-label="Edge label"]') !== null`), true);

  const beforePath = resolve(evidence, 'before-pan-zoom.svg');
  await downloadBrowserFile(client!, browser, '[aria-label="Export SVG"]', beforePath, browserContextId);
  const beforeText = await Bun.file(beforePath).text();

  // Open inline node title editor, then heavily zoom and pan the main canvas so the viewport transform changes completely.
  const beforeTransform = await evaluate<string | null>(
    `document.querySelector('[data-nodebraid-renderer-svg-root]')?.getAttribute('transform') ?? null`,
  );
  const leftNodeCenter = await center('[data-nodebraid-node-id="node-left"]');
  await doubleClickPoint(leftNodeCenter);
  assert.equal(await evaluate(`document.querySelector('[aria-label="Edit node title"]') !== null`), true);
  for (let step = 0; step < 3; step += 1) {
    await browser(['click', '[aria-label="Zoom in"]']);
  }
  await waitForMetrics({ zoom: '1.73×' });
  const afterZoomTransform = await evaluate<string | null>(
    `document.querySelector('[data-nodebraid-renderer-svg-root]')?.getAttribute('transform') ?? null`,
  );
  assert.ok(afterZoomTransform && afterZoomTransform !== beforeTransform);
  await scrollCanvas();
  const panStart = await canvasPoint(520, 420);
  await middleDrag(panStart, { x: panStart.x - 280, y: panStart.y - 190 });
  const afterPanTransform = await evaluate<string | null>(
    `document.querySelector('[data-nodebraid-renderer-svg-root]')?.getAttribute('transform') ?? null`,
  );
  assert.ok(afterPanTransform && afterPanTransform.includes('matrix('));
  assert.notEqual(afterPanTransform, afterZoomTransform, 'Middle-drag panning must update the viewport transform.');
  assert.notEqual(afterPanTransform, beforeTransform);

  const afterPath = resolve(evidence, 'after-pan-zoom.svg');
  await downloadBrowserFile(client!, browser, '[aria-label="Export SVG"]', afterPath, browserContextId);
  const afterText = await Bun.file(afterPath).text();

  assert.equal(
    afterText,
    beforeText,
    'Panning, zooming, changing selection, or opening editors must not change the exported SVG.',
  );

  // Open the downloaded .svg file directly in Chromium with zero app stylesheets and inspect rendered DOM & bounds.
  await browser(['open', pathToFileURL(afterPath).href]);
  await browser(['set', 'viewport', '1280', '960']);
  const standalone = await evaluate<{
    parserErrors: number;
    rootTag: string;
    namespaceURI: string | null;
    xmlns: string | null;
    viewBox: number[];
    width: number;
    height: number;
    stylesheetCount: number;
    inlineStylePresent: boolean;
    rootTransform: string | null;
    background: { x: number; y: number; width: number; height: number; computedFill: string } | null;
    nodeStyle: { fill: string; stroke: string } | null;
    edgePathStyle: { fill: string; stroke: string } | null;
    arrowStyle: { fill: string } | null;
    nodes: { id: string; label: string; renderedWidth: number; renderedHeight: number; withinSvg: boolean }[];
    arrows: { renderedWidth: number; renderedHeight: number; withinSvg: boolean }[];
    edgeLabels: { text: string; renderedWidth: number; renderedHeight: number; withinSvg: boolean }[];
    contentBox: { x: number; y: number; width: number; height: number };
    chromeCounts: Record<string, number>;
  }>(`(() => {
    const root = document.documentElement;
    const rootRect = root.getBoundingClientRect();
    const isWithinSvg = (rect) =>
      rect.width > 0 &&
      rect.height > 0 &&
      rect.left >= rootRect.left &&
      rect.top >= rootRect.top &&
      rect.right <= rootRect.right &&
      rect.bottom <= rootRect.bottom;
    const viewBox = (root.getAttribute('viewBox') ?? '').trim().split(/\\s+/).map(Number);
    const bg = document.querySelector('[data-nodebraid-export-background]');
    const firstNode = document.querySelector('[data-nodebraid-node-id]');
    const firstEdgePath = document.querySelector('[data-nodebraid-edge-path]');
    const firstArrow = document.querySelector('[data-nodebraid-edge-arrow]');
    const diagramRoot = document.querySelector('[data-nodebraid-renderer-svg-root]');
    const contentBox = diagramRoot.getBBox();
    return {
      parserErrors: document.querySelectorAll('parsererror').length,
      rootTag: root.tagName.toLowerCase(),
      namespaceURI: root.namespaceURI,
      xmlns: root.getAttribute('xmlns'),
      viewBox,
      width: Number(root.getAttribute('width')),
      height: Number(root.getAttribute('height')),
      stylesheetCount: document.styleSheets.length,
      inlineStylePresent: document.querySelector('style') !== null,
      rootTransform: diagramRoot.getAttribute('transform'),
      background: bg ? {
        x: Number(bg.getAttribute('x')),
        y: Number(bg.getAttribute('y')),
        width: Number(bg.getAttribute('width')),
        height: Number(bg.getAttribute('height')),
        computedFill: getComputedStyle(bg).fill,
      } : null,
      nodeStyle: firstNode ? {
        fill: getComputedStyle(firstNode).fill,
        stroke: getComputedStyle(firstNode).stroke,
      } : null,
      edgePathStyle: firstEdgePath ? {
        fill: getComputedStyle(firstEdgePath).fill,
        stroke: getComputedStyle(firstEdgePath).stroke,
      } : null,
      arrowStyle: firstArrow ? { fill: getComputedStyle(firstArrow).fill } : null,
      nodes: Array.from(document.querySelectorAll('[data-nodebraid-node-id]'), (node) => {
        const rect = node.getBoundingClientRect();
        return {
          id: node.getAttribute('data-nodebraid-node-id') ?? '',
          label: node.querySelector('[data-example-node-label]')?.textContent ?? '',
          renderedWidth: rect.width,
          renderedHeight: rect.height,
          withinSvg: isWithinSvg(rect),
        };
      }),
      arrows: Array.from(document.querySelectorAll('[data-nodebraid-edge-arrow]'), (arrow) => {
        const rect = arrow.getBoundingClientRect();
        return { renderedWidth: rect.width, renderedHeight: rect.height, withinSvg: isWithinSvg(rect) };
      }),
      edgeLabels: Array.from(document.querySelectorAll('[data-nodebraid-edge-label]'), (label) => {
        const rect = label.getBoundingClientRect();
        return {
          text: label.textContent ?? '',
          renderedWidth: rect.width,
          renderedHeight: rect.height,
          withinSvg: isWithinSvg(rect),
        };
      }),
      contentBox: { x: contentBox.x, y: contentBox.y, width: contentBox.width, height: contentBox.height },
      chromeCounts: {
        selected: document.querySelectorAll('[data-nodebraid-selected]').length,
        reconnecting: document.querySelectorAll('[data-nodebraid-reconnecting]').length,
        interactionLayer: document.querySelectorAll('.nodebraid-renderer-svg__interaction').length,
        boxSelection: document.querySelectorAll('[data-nodebraid-box-selection]').length,
        connectionPreview: document.querySelectorAll('[data-nodebraid-connection-preview]').length,
        edgeEndpoints: document.querySelectorAll('[data-nodebraid-edge-endpoint-edge-id]').length,
        ports: document.querySelectorAll('[data-nodebraid-port-node-id]').length,
        connectionAnchors: document.querySelectorAll('[data-nodebraid-connection-anchor-node-id]').length,
        editingControls: document.querySelectorAll('input, button, textarea, select, .inline-node-title').length,
      },
    };
  })()`);

  assert.equal(standalone.parserErrors, 0);
  assert.equal(standalone.rootTag, 'svg');
  assert.equal(standalone.namespaceURI, 'http://www.w3.org/2000/svg');
  assert.equal(standalone.xmlns, 'http://www.w3.org/2000/svg');
  assert.equal(standalone.rootTransform, null);
  assert.equal(standalone.inlineStylePresent, true);
  assert.equal(standalone.stylesheetCount, 1);

  const [vx, vy, vw, vh] = standalone.viewBox;
  assert.ok(vx !== undefined && vy !== undefined && vw !== undefined && vh !== undefined);
  assert.equal(standalone.width, vw);
  assert.equal(standalone.height, vh);
  assert.deepEqual(standalone.background, {
    x: vx,
    y: vy,
    width: vw,
    height: vh,
    computedFill: 'rgb(255, 255, 255)',
  });
  assert.deepEqual(standalone.nodeStyle, { fill: 'rgb(248, 250, 255)', stroke: 'rgb(66, 99, 235)' });
  assert.deepEqual(standalone.edgePathStyle, { fill: 'none', stroke: 'rgb(113, 128, 160)' });
  assert.deepEqual(standalone.arrowStyle, { fill: 'rgb(113, 128, 160)' });

  // Verify full world bounding box + 24 world-unit padding covers off-screen node (1960, 988) and top/left outer edge route (56, <68).
  assert.ok(vx <= 56 - 23.9, `Expected viewBox left (${vx}) to include outer edge stub (56) + 24 padding.`);
  assert.ok(vy <= 68 - 23.9, `Expected viewBox top (${vy}) to include outer edge label above 68 + 24 padding.`);
  assert.ok(
    vx + vw >= 1960 + 23.9,
    `Expected viewBox right (${vx + vw}) to include off-screen node (1960) + 24 padding.`,
  );
  assert.ok(
    vy + vh >= 988 + 23.9,
    `Expected viewBox bottom (${vy + vh}) to include off-screen node (988) + 24 padding.`,
  );
  assert.ok(Math.abs(standalone.contentBox.x - vx - 24) < 1, 'Expected ~24 world-unit left padding.');
  assert.ok(Math.abs(standalone.contentBox.y - vy - 24) < 1, 'Expected ~24 world-unit top padding.');
  assert.ok(
    Math.abs(vx + vw - (standalone.contentBox.x + standalone.contentBox.width) - 24) < 1,
    'Expected ~24 world-unit right padding.',
  );
  assert.ok(
    Math.abs(vy + vh - (standalone.contentBox.y + standalone.contentBox.height) - 24) < 1,
    'Expected ~24 world-unit bottom padding.',
  );

  // All nodes (including off-screen note), directional arrows, and edge labels render with visible geometry.
  assert.deepEqual(
    standalone.nodes.map((item) => ({ id: item.id, label: item.label })),
    [
      { id: 'node-left', label: 'Review & sign-off' },
      { id: 'node-offscreen', label: 'Off-screen publish' },
      { id: 'node-right', label: 'Prepare' },
    ],
  );
  assert.equal(
    standalone.nodes.every((item) => item.renderedWidth > 0 && item.renderedHeight > 0 && item.withinSvg),
    true,
  );
  assert.equal(standalone.arrows.length, 2);
  assert.equal(
    standalone.arrows.every((item) => item.renderedWidth > 0 && item.renderedHeight > 0 && item.withinSvg),
    true,
  );
  assert.deepEqual(
    standalone.edgeLabels.map((item) => item.text),
    ['Approved', 'Retry route'],
  );
  assert.equal(
    standalone.edgeLabels.every((item) => item.renderedWidth > 0 && item.renderedHeight > 0 && item.withinSvg),
    true,
  );
  assert.deepEqual(standalone.chromeCounts, {
    selected: 0,
    reconnecting: 0,
    interactionLayer: 0,
    boxSelection: 0,
    connectionPreview: 0,
    edgeEndpoints: 0,
    ports: 0,
    connectionAnchors: 0,
    editingControls: 0,
  });
  await browser(['screenshot', resolve(evidence, 'standalone-svg.png')]);

  // Empty graph disables Export SVG reactively (both via Undo to empty and via importing an empty document).
  await browser(['open', `${server.url.origin}/basic-svg?lang=en`]);
  await waitForMetrics({ nodes: '3', edges: '2' });
  const emptyPath = resolve(evidence, 'empty-fixture.json');
  await Bun.write(emptyPath, JSON.stringify(emptyFixture));
  await browser(['upload', '[aria-label="Document file"]', emptyPath]);
  await waitForMetrics({ nodes: '0', edges: '0' });
  assert.equal(await evaluate(`document.querySelector('[aria-label="Export SVG"]')?.disabled`), true);

  await browser(['click', '[aria-label="Reset example"]']);
  await waitForMetrics({ nodes: '3', edges: '1', history: 'Undo / —' });
  assert.equal(await evaluate(`document.querySelector('[aria-label="Export SVG"]')?.disabled`), false);
  await browser(['click', '[aria-label="Undo"]']);
  await waitForMetrics({ nodes: '0', edges: '0', history: '— / Redo' });
  assert.equal(await evaluate(`document.querySelector('[aria-label="Export SVG"]')?.disabled`), true);
  await browser(['click', '[aria-label="Redo"]']);
  await waitForMetrics({ nodes: '3', edges: '1', history: 'Undo / —' });
  assert.equal(await evaluate(`document.querySelector('[aria-label="Export SVG"]')?.disabled`), false);

  // XML 1.0 illegal control characters in node labels are stripped so exported SVG remains well-formed XML.
  const controlCharPath = resolve(evidence, 'control-char-fixture.json');
  await Bun.write(
    controlCharPath,
    JSON.stringify({
      type: 'nodebraid/document',
      version: 1,
      dataFormat: 'nodebraid.examples/data-v1',
      nodes: [
        {
          id: 'control-node',
          type: 'step',
          position: { x: 40, y: 40 },
          size: { width: 160, height: 88 },
          data: JSON.stringify({ label: 'Clean\u0007Label\u000BEnd', tags: [] }),
        },
      ],
      edges: [],
    }),
  );
  await browser(['upload', '[aria-label="Document file"]', controlCharPath]);
  await waitForMetrics({ nodes: '1', edges: '0' });
  const sanitizedSvgPath = resolve(evidence, 'sanitized-export.svg');
  await downloadBrowserFile(client!, browser, '[aria-label="Export SVG"]', sanitizedSvgPath, browserContextId);
  const sanitizedSvgText = await Bun.file(sanitizedSvgPath).text();
  assert.equal(
    Array.from(sanitizedSvgText).every((char) => {
      const code = char.charCodeAt(0);
      return code >= 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
    }),
    true,
  );
  const sanitizedParse = await evaluate<{ parserErrors: number; label: string }>(`(() => {
    const doc = new DOMParser().parseFromString(${JSON.stringify(sanitizedSvgText)}, 'image/svg+xml');
    return {
      parserErrors: doc.querySelectorAll('parsererror').length,
      label: doc.querySelector('[data-example-node-label]')?.textContent ?? '',
    };
  })()`);
  assert.deepEqual(sanitizedParse, { parserErrors: 0, label: 'CleanLabelEnd' });

  // Chinese locale exposes the confirmed label.
  await browser(['click', '[aria-label="切换到中文"]']);
  assert.equal(
    await evaluate(`new Promise((resolve, reject) => {
      const deadline = Date.now() + 5000;
      const read = () => {
        if (document.querySelector('[aria-label="导出 SVG 图片"]')) return resolve(true);
        if (Date.now() > deadline) return reject(new Error('Expected Chinese Export SVG label.'));
        setTimeout(read, 25);
      };
      read();
    })`),
    true,
  );
  console.log(`SVG export browser verification passed; evidence: ${evidence}`);
} catch (error) {
  await browser(['screenshot', resolve(evidence, 'failure.png')]);
  console.error(`SVG export browser verification failed; evidence: ${evidence}`);
  throw error;
} finally {
  client?.close();
  await browser(['close']);
  await server.stop(true);
}

async function evaluate<T = unknown>(expression: string): Promise<T> {
  const output = await browser(['eval', expression, '--json']);
  const result = JSON.parse(output) as { success: boolean; data: { result: T } | null; error: unknown };
  assert.equal(result.success, true, JSON.stringify(result.error));
  assert.ok(result.data);
  return result.data.result;
}

async function attachPage() {
  client = await CdpClient.connect(await readAgentBrowserCdpUrl(browser));
  const targets = (await client.send('Target.getTargets')) as {
    targetInfos: { targetId: string; type: string; url: string; browserContextId?: string }[];
  };
  const target = targets.targetInfos.find((item) => item.type === 'page' && item.url.startsWith(server.url.origin));
  assert.ok(target);
  browserContextId = target.browserContextId;
  const attachment = (await client.send('Target.attachToTarget', { targetId: target.targetId, flatten: true })) as {
    sessionId: string;
  };
  page = attachment.sessionId;
}

async function send(method: string, params: Record<string, unknown> = {}) {
  assert.ok(client);
  assert.ok(page);
  return client.send(method, params, page);
}

async function waitForMetrics(expected: Record<string, string>) {
  return evaluate(`new Promise((resolve, reject) => {
    const expected = ${JSON.stringify(expected)};
    const deadline = Date.now() + 5000;
    const read = () => {
      const actual = Object.fromEntries(Object.keys(expected).map(name => [name, document.querySelector('[data-example-metric="' + name + '"]')?.textContent]));
      if (Object.entries(expected).every(([key, value]) => actual[key] === value)) return resolve(actual);
      if (Date.now() > deadline) return reject(new Error('SVG export metrics expected ' + JSON.stringify(expected) + '; actual=' + JSON.stringify(actual)));
      setTimeout(read, 25);
    };
    read();
  })`);
}

async function scrollCanvas() {
  await browser(['scrollintoview', '.canvas-target']);
}

async function center(selector: string): Promise<{ x: number; y: number }> {
  return evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) throw new Error('Missing element ' + ${JSON.stringify(selector)});
    const bounds = element.getBoundingClientRect();
    return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
  })()`);
}

async function canvasPoint(x: number, y: number): Promise<{ x: number; y: number }> {
  return evaluate(`(() => {
    const bounds = document.querySelector('.canvas-target').getBoundingClientRect();
    return { x: bounds.left + ${x}, y: bounds.top + ${y} };
  })()`);
}

async function clickPoint(point: { x: number; y: number }) {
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

async function doubleClickPoint(point: { x: number; y: number }) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, buttons: 0 });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    ...point,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', buttons: 1, clickCount: 2 });
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    ...point,
    button: 'left',
    buttons: 0,
    clickCount: 2,
  });
}

async function middleDrag(start: { x: number; y: number }, end: { x: number; y: number }) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...start, buttons: 0 });
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    ...start,
    button: 'middle',
    buttons: 4,
    clickCount: 1,
  });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...end, button: 'middle', buttons: 4 });
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    ...end,
    button: 'middle',
    buttons: 0,
    clickCount: 1,
  });
}
