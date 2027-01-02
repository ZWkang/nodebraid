// Drives the Canvas 2D Renderer contract, HiDPI, context recovery, and 5k-node/10k-edge benchmark through agent-browser and CDP.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createAgentBrowserRunner, evaluateBrowser, withPageCdp } from './browser-harness';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repositoryRoot = resolve(packageRoot, '../..');
const outputDirectory = resolve(repositoryRoot, '.tmp/renderer-canvas2d-browser');
const bundlePath = resolve(outputDirectory, 'renderer-contract.js');
const agentBrowser = resolve(repositoryRoot, 'node_modules/.bin/agent-browser');
const session = `nodebraid-renderer-canvas2d-contract-${process.pid}`;

await mkdir(outputDirectory, { recursive: true });
const build = await Bun.build({
  entrypoints: [resolve(packageRoot, 'browser-tests/renderer-contract.entry.ts')],
  target: 'browser',
  format: 'iife',
});
if (!build.success) {
  throw new AggregateError(build.logs, 'Canvas 2D Renderer browser contract entry failed to build.');
}
const bundle = build.outputs[0];
if (!bundle) throw new Error('Canvas 2D Renderer browser contract build produced no output.');
await Bun.write(bundlePath, bundle);

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const pathname = new URL(request.url).pathname;
    if (pathname === '/renderer-contract.js') {
      return new Response(Bun.file(bundlePath), {
        headers: { 'content-type': 'text/javascript; charset=utf-8' },
      });
    }
    return new Response(
      `<!doctype html>
      <html>
        <head><style>html, body { margin: 0; padding: 0; }</style></head>
        <body>
          <script src="/renderer-contract.js"></script>
        </body>
      </html>`,
      { headers: { 'content-type': 'text/html; charset=utf-8' } },
    );
  },
});

const runAgentBrowser = createAgentBrowserRunner(agentBrowser, repositoryRoot, session);

try {
  await runAgentBrowser(['open', server.url.href]);

  const ownership = await evaluateBrowser<string[]>(
    runAgentBrowser,
    'globalThis.__nodebraidCanvas2dOwnershipAndLifecycle()',
  );
  assert.deepEqual(ownership, ['target-validation', 'ownership-and-idempotent-dispose']);
  console.info('Canvas 2D ownership and idempotent disposal cases passed.');

  // Emulate HiDPI (deviceScaleFactor: 2 -> 3) via CDP and keep the CDP session open while running HiDPI checks.
  await withPageCdp(runAgentBrowser, server.url.origin, async (send) => {
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1024,
      height: 768,
      deviceScaleFactor: 2,
      mobile: false,
    });
    try {
      const hidpi = await evaluateBrowser<string[]>(runAgentBrowser, 'globalThis.__nodebraidCanvas2dHidpiAndResize()');
      assert.deepEqual(hidpi, ['hidpi-backing-store-and-resize']);

      // Verify live DPR transition (2 -> 3) updates backing store while preserving logical CSS hitTest & pixel alignment.
      await evaluateBrowser<void>(runAgentBrowser, 'globalThis.__nodebraidCanvas2dDynamicDprStart()');
      try {
        await send('Emulation.setDeviceMetricsOverride', {
          width: 1024,
          height: 768,
          deviceScaleFactor: 3,
          mobile: false,
        });
        await evaluateBrowser<void>(runAgentBrowser, 'globalThis.__nodebraidCanvas2dDynamicDprVerify(3)');
      } finally {
        await evaluateBrowser<void>(runAgentBrowser, 'globalThis.__nodebraidCanvas2dDynamicDprFinish()');
      }
      console.info(
        'Canvas 2D HiDPI (dpr=2 -> 3) backing store, pixel alignment, min-height, and ResizeObserver cases passed.',
      );
    } finally {
      await send('Emulation.clearDeviceMetricsOverride');
    }
  });

  const batching = await evaluateBrowser<string[]>(
    runAgentBrowser,
    'globalThis.__nodebraidCanvas2dBatchingAndCustomRender()',
  );
  assert.deepEqual(batching, ['frame-batching-coalescing-and-sync-reads', 'custom-render-node-isolation-and-rollback']);
  console.info('Canvas 2D rAF frame batching, renderNode isolation, and atomic rollback cases passed.');

  const recovery = await evaluateBrowser<string[]>(
    runAgentBrowser,
    'globalThis.__nodebraidCanvas2dContextLossRecovery()',
  );
  assert.deepEqual(recovery, ['context-lost-and-restored-recovery']);
  console.info('Canvas 2D contextlost/contextrestored non-fatal recovery cases passed.');

  const parity = await evaluateBrowser<string[]>(runAgentBrowser, 'globalThis.__nodebraidCanvas2dFullParity()');
  assert.deepEqual(parity, ['full-renderer-api-parity']);
  console.info('Canvas 2D full renderer-api parity cases passed.');

  const layered = await evaluateBrowser<string[]>(
    runAgentBrowser,
    'globalThis.__nodebraidCanvas2dLayeredEquivalence()',
  );
  assert.deepEqual(layered, [
    'dpr-1-2-3-pixel-equivalence',
    'custom-unbounded-fallback-and-zero-overlay-static-repaints',
    'overscan-zero-culling-parity',
    'overlapping-abc-selection-and-move-equivalence',
  ]);
  console.info('Canvas 2D layered repaint, DPR 1/2/3 pixel equivalence, and custom fallback cases passed.');

  // Measure 5,000-node / 10,000-edge true overview zoom (all nodes & edges visible) via CDP Performance.getMetrics
  // across real rAF-painted frames so timings capture true browser main-thread work (JS + style + layout + paint)
  // without VSync sleep or screenshot-readback quantization.
  const warmupFrames = 2;
  const sampleFrames = 15;

  interface BackendOverviewMetrics {
    readonly domNodeCount: number;
    readonly resetJsMs: number;
    readonly resetTaskMs: number;
    readonly overviewPanZoomTaskMs: number;
    readonly overviewPanZoomScriptMs: number;
    readonly overviewPanZoomLayoutMs: number;
    readonly overviewDragTaskMs: number;
    readonly overviewDragScriptMs: number;
    readonly overviewDragLayoutMs: number;
    readonly hitTestMs: number;
  }

  let overviewZoom = 0;
  let canvas2dMetrics!: BackendOverviewMetrics;
  let svgMetrics!: BackendOverviewMetrics;

  await withPageCdp(runAgentBrowser, server.url.origin, async (send) => {
    await send('Runtime.enable');
    await send('Performance.enable');

    const evalCdp = async <Result>(expression: string, awaitPromise = false): Promise<Result> => {
      const response = (await send('Runtime.evaluate', {
        expression,
        awaitPromise,
        returnByValue: true,
      })) as {
        readonly result?: { readonly value?: Result };
        readonly exceptionDetails?: { readonly text?: string };
      };
      assert.equal(response.exceptionDetails, undefined, response.exceptionDetails?.text ?? 'CDP evaluation failed.');
      return response.result?.value as Result;
    };

    const readPerf = async (): Promise<Readonly<Record<string, number>>> => {
      const response = (await send('Performance.getMetrics')) as {
        readonly metrics: readonly Readonly<{ name: string; value: number }>[];
      };
      return Object.fromEntries(response.metrics.map((metric) => [metric.name, metric.value]));
    };

    const deltaMs = (
      before: Readonly<Record<string, number>>,
      after: Readonly<Record<string, number>>,
      name: string,
      divisor = 1,
    ): number => Number(((((after[name] ?? 0) - (before[name] ?? 0)) * 1000) / divisor).toFixed(2));

    try {
      for (const backend of ['canvas2d', 'svg'] as const) {
        const resetBefore = await readPerf();
        const setup = await evalCdp<{
          readonly domNodeCount: number;
          readonly resetJsMs: number;
          readonly overviewZoom: number;
        }>(`globalThis.__nodebraidCanvas2dOverviewBenchSetup(${JSON.stringify(backend)})`, true);
        await evalCdp<void>('globalThis.__nodebraidCanvas2dOverviewBenchFlushFrame()', true);
        const resetAfter = await readPerf();
        overviewZoom = setup.overviewZoom;

        await evalCdp<void>(`globalThis.__nodebraidCanvas2dOverviewBenchPanZoomBurst(1, ${warmupFrames})`, true);
        const panZoomBefore = await readPerf();
        await evalCdp<void>(
          `globalThis.__nodebraidCanvas2dOverviewBenchPanZoomBurst(${warmupFrames + 1}, ${sampleFrames})`,
          true,
        );
        const panZoomAfter = await readPerf();

        await evalCdp<void>('globalThis.__nodebraidCanvas2dOverviewBenchResetViewport()');
        await evalCdp<void>('globalThis.__nodebraidCanvas2dOverviewBenchFlushFrame()', true);
        await evalCdp<void>(`globalThis.__nodebraidCanvas2dOverviewBenchDragBurst(1, ${warmupFrames})`, true);
        const dragBefore = await readPerf();
        await evalCdp<void>(
          `globalThis.__nodebraidCanvas2dOverviewBenchDragBurst(${warmupFrames + 1}, ${sampleFrames})`,
          true,
        );
        const dragAfter = await readPerf();

        const hitTestMs = await evalCdp<number>('globalThis.__nodebraidCanvas2dOverviewBenchVerifyHitTest()');
        const metrics: BackendOverviewMetrics = {
          domNodeCount: setup.domNodeCount,
          resetJsMs: setup.resetJsMs,
          resetTaskMs: deltaMs(resetBefore, resetAfter, 'TaskDuration'),
          overviewPanZoomTaskMs: deltaMs(panZoomBefore, panZoomAfter, 'TaskDuration', sampleFrames),
          overviewPanZoomScriptMs: deltaMs(panZoomBefore, panZoomAfter, 'ScriptDuration', sampleFrames),
          overviewPanZoomLayoutMs: deltaMs(panZoomBefore, panZoomAfter, 'LayoutDuration', sampleFrames),
          overviewDragTaskMs: deltaMs(dragBefore, dragAfter, 'TaskDuration', sampleFrames),
          overviewDragScriptMs: deltaMs(dragBefore, dragAfter, 'ScriptDuration', sampleFrames),
          overviewDragLayoutMs: deltaMs(dragBefore, dragAfter, 'LayoutDuration', sampleFrames),
          hitTestMs,
        };
        if (backend === 'canvas2d') canvas2dMetrics = metrics;
        else svgMetrics = metrics;
      }
    } finally {
      await evalCdp<void>('globalThis.__nodebraidCanvas2dOverviewBenchTeardown()', true);
    }
  });

  assert.ok(overviewZoom < 0.1, `Expected true overview zoom (< 0.1), got ${overviewZoom}.`);
  assert.equal(canvas2dMetrics.domNodeCount, 1, 'Expected 1 owned canvas DOM element for Canvas 2D.');
  assert.ok(
    svgMetrics.domNodeCount >= 15000,
    `Expected full-DOM SVG >= 15,000 elements, got ${svgMetrics.domNodeCount}.`,
  );
  assert.ok(
    canvas2dMetrics.overviewPanZoomScriptMs > 0 && canvas2dMetrics.overviewDragScriptMs > 0,
    'Expected Canvas 2D overview frames to execute real paint work.',
  );
  assert.ok(
    canvas2dMetrics.resetTaskMs < svgMetrics.resetTaskMs,
    `Expected Canvas 2D 5kN/10kE reset (${canvas2dMetrics.resetTaskMs}ms) faster than SVG (${svgMetrics.resetTaskMs}ms).`,
  );
  assert.ok(
    canvas2dMetrics.overviewPanZoomTaskMs < svgMetrics.overviewPanZoomTaskMs,
    `Expected Canvas 2D 5kN/10kE overview pan/zoom (${canvas2dMetrics.overviewPanZoomTaskMs}ms/frame) faster than SVG (${svgMetrics.overviewPanZoomTaskMs}ms/frame).`,
  );
  assert.ok(
    canvas2dMetrics.overviewDragTaskMs < svgMetrics.overviewDragTaskMs,
    `Expected Canvas 2D 5kN/10kE overview single-node drag (${canvas2dMetrics.overviewDragTaskMs}ms/frame) faster than SVG (${svgMetrics.overviewDragTaskMs}ms/frame).`,
  );

  const benchmark = {
    nodeCount: 5000,
    edgeCount: 10000,
    overviewZoom,
    sampleFrames,
    canvas2d: canvas2dMetrics,
    svgFullDom: svgMetrics,
    speedupReset: Number((svgMetrics.resetTaskMs / Math.max(0.01, canvas2dMetrics.resetTaskMs)).toFixed(2)),
    speedupOverviewPanZoom: Number(
      (svgMetrics.overviewPanZoomTaskMs / Math.max(0.01, canvas2dMetrics.overviewPanZoomTaskMs)).toFixed(2),
    ),
    speedupOverviewDrag: Number(
      (svgMetrics.overviewDragTaskMs / Math.max(0.01, canvas2dMetrics.overviewDragTaskMs)).toFixed(2),
    ),
  };
  console.info('Canvas 2D 5,000-node / 10,000-edge overview benchmark passed:', JSON.stringify(benchmark));
} finally {
  server.stop(true);
  await runAgentBrowser(['close']).catch(() => undefined);
}
