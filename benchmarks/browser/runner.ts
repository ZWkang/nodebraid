import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BROWSER_TIER_SPECS,
  type BrowserSampleOutput,
  type BrowserScenarioMetadata,
  type CdpMetricDelta,
  type DomMutationCounts,
  type PerfScenarioResult,
  type PerfTier,
  type PreparedBrowserScenario,
} from '../contracts';
import { medianCdpMetrics, roundNumber, summarizeTimings } from '../stats';

const browserDir = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(browserDir, '../..');
const bundleOutputDir = resolve(repositoryRoot, '.tmp/perf-browser');
const bundlePath = resolve(bundleOutputDir, 'perf-browser.js');
const entryPath = resolve(browserDir, 'entry.tsx');
const agentBrowserExecutable = resolve(repositoryRoot, 'node_modules/.bin/agent-browser');

export interface BrowserRunnerOptions {
  readonly tiers: readonly PerfTier[];
  readonly scenarioIds?: readonly string[] | null;
  readonly iterationsOverride?: number;
  readonly warmupOverride?: number;
  readonly onProgress?: (message: string) => void;
}

export interface BrowserBenchmarkRunOutput {
  readonly chromiumVersion: string;
  readonly results: readonly PerfScenarioResult[];
}

interface RawCdpMetrics {
  readonly LayoutCount: number;
  readonly RecalcStyleCount: number;
  readonly ScriptDuration: number;
  readonly LayoutDuration: number;
  readonly Nodes: number;
  readonly JSHeapUsedSize: number;
}

class PageCdpSession {
  readonly #socket: WebSocket;
  readonly #pending = new Map<
    number,
    Readonly<{ resolve: (result: unknown) => void; reject: (error: Error) => void }>
  >();
  #nextId = 1;
  #pageSessionId: string | undefined;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') return;
      const message = JSON.parse(event.data) as Readonly<{
        id?: number;
        result?: unknown;
        error?: Readonly<{ message?: string }>;
      }>;
      if (message.id === undefined) return;
      const waiter = this.#pending.get(message.id);
      if (!waiter) return;
      this.#pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message ?? 'CDP command failed.'));
      else waiter.resolve(message.result);
    });
  }

  static async connect(cdpUrl: string, origin: string): Promise<{ session: PageCdpSession; chromiumVersion: string }> {
    const socket = new WebSocket(cdpUrl);
    await new Promise<void>((resolveOpen, rejectOpen) => {
      socket.addEventListener('open', () => resolveOpen(), { once: true });
      socket.addEventListener('error', () => rejectOpen(new Error('Failed to connect to agent-browser CDP.')), {
        once: true,
      });
    });

    const session = new PageCdpSession(socket);
    try {
      const versionInfo = (await session.#sendRaw('Browser.getVersion')) as Readonly<{ product?: string }>;
      const chromiumVersion = versionInfo.product ?? 'unknown';

      const targets = (await session.#sendRaw('Target.getTargets')) as Readonly<{
        targetInfos: readonly Readonly<{ targetId: string; type: string; url: string }>[];
      }>;
      const page = targets.targetInfos.find((info) => info.type === 'page' && info.url.startsWith(origin));
      assert.ok(page, `Expected benchmark page CDP target at origin ${origin}.`);

      const attached = (await session.#sendRaw('Target.attachToTarget', {
        targetId: page.targetId,
        flatten: true,
      })) as Readonly<{ sessionId: string }>;
      session.#pageSessionId = attached.sessionId;

      await session.send('Runtime.enable');
      await session.send('Performance.enable');
      return { session, chromiumVersion };
    } catch (error) {
      socket.close();
      throw error;
    }
  }

  #sendRaw(method: string, params: Readonly<Record<string, unknown>> = {}, sessionId?: string): Promise<unknown> {
    const id = this.#nextId++;
    const promise = new Promise<unknown>((res, rej) => this.#pending.set(id, { resolve: res, reject: rej }));
    this.#socket.send(JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) }));
    return promise;
  }

  send(method: string, params: Readonly<Record<string, unknown>> = {}): Promise<unknown> {
    assert.ok(this.#pageSessionId, 'CDP page session is not attached.');
    return this.#sendRaw(method, params, this.#pageSessionId);
  }

  async evaluate<Result>(expression: string): Promise<Result> {
    const response = (await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })) as Readonly<{
      result?: Readonly<{ value?: Result }>;
      exceptionDetails?: Readonly<{
        text?: string;
        exception?: Readonly<{ description?: string }>;
      }>;
    }>;
    if (response.exceptionDetails) {
      const detail =
        response.exceptionDetails.exception?.description ??
        response.exceptionDetails.text ??
        'Browser evaluation threw an exception.';
      throw new Error(detail);
    }
    return response.result?.value as Result;
  }

  async readMetrics(): Promise<RawCdpMetrics> {
    const response = (await this.send('Performance.getMetrics')) as Readonly<{
      metrics: readonly Readonly<{ name: string; value: number }>[];
    }>;
    const lookup = new Map(response.metrics.map((metric) => [metric.name, metric.value]));
    return {
      LayoutCount: lookup.get('LayoutCount') ?? 0,
      RecalcStyleCount: lookup.get('RecalcStyleCount') ?? 0,
      ScriptDuration: lookup.get('ScriptDuration') ?? 0,
      LayoutDuration: lookup.get('LayoutDuration') ?? 0,
      Nodes: lookup.get('Nodes') ?? 0,
      JSHeapUsedSize: lookup.get('JSHeapUsedSize') ?? 0,
    };
  }

  close(): void {
    this.#socket.close();
  }
}

function diffCdpMetrics(before: RawCdpMetrics, after: RawCdpMetrics): CdpMetricDelta {
  return Object.freeze({
    layoutCount: Math.max(0, Math.round(after.LayoutCount - before.LayoutCount)),
    recalcStyleCount: Math.max(0, Math.round(after.RecalcStyleCount - before.RecalcStyleCount)),
    scriptDurationMs: roundNumber(Math.max(0, (after.ScriptDuration - before.ScriptDuration) * 1000), 3),
    layoutDurationMs: roundNumber(Math.max(0, (after.LayoutDuration - before.LayoutDuration) * 1000), 3),
    domNodesAfter: Math.round(after.Nodes),
    jsHeapUsedBytesAfter: Math.round(after.JSHeapUsedSize),
    jsHeapDeltaBytes: Math.round(after.JSHeapUsedSize - before.JSHeapUsedSize),
  });
}

function processEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

async function runAgentBrowser(session: string, args: readonly string[]): Promise<string> {
  const proc = Bun.spawn([agentBrowserExecutable, '--session', session, ...args], {
    cwd: repositoryRoot,
    env: processEnv(),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  assert.equal(exitCode, 0, stderr || stdout);
  return stdout.trim();
}

export async function buildBrowserBenchmarkBundle(): Promise<string> {
  await mkdir(bundleOutputDir, { recursive: true });
  const build = await Bun.build({
    entrypoints: [entryPath],
    target: 'browser',
    format: 'iife',
  });
  if (!build.success) {
    throw new AggregateError(build.logs, 'Browser performance benchmark bundle failed to build.');
  }
  const artifact = build.outputs[0];
  assert.ok(artifact, 'Browser performance benchmark build produced no bundle output.');
  await Bun.write(bundlePath, artifact);
  return bundlePath;
}

async function runCdpDragSample(cdp: PageCdpSession): Promise<{
  elapsedMs: number;
  counters: Readonly<Record<string, number | string | boolean>>;
}> {
  const plan = await cdp.evaluate<
    Readonly<{
      startX: number;
      startY: number;
      stepX: number;
      stepY: number;
      frames: number;
    }>
  >('globalThis.__nodebraidPerf.beginDragObservation()');

  const startedAt = performance.now();
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: plan.startX,
    y: plan.startY,
    buttons: 0,
  });
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: plan.startX,
    y: plan.startY,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  });
  for (let frame = 1; frame <= plan.frames; frame += 1) {
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: plan.startX + frame * plan.stepX,
      y: plan.startY + frame * plan.stepY,
      button: 'left',
      buttons: 1,
    });
    await cdp.evaluate('globalThis.__nodebraidPerf.flushLayout()');
  }
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: plan.startX + plan.frames * plan.stepX,
    y: plan.startY + plan.frames * plan.stepY,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  });
  const finish = await cdp.evaluate<Readonly<{ counters: Readonly<Record<string, number | string | boolean>> }>>(
    `globalThis.__nodebraidPerf.finishDragObservation(${plan.frames}, ${plan.stepX}, ${plan.stepY})`,
  );
  const elapsedMs = performance.now() - startedAt;
  return { elapsedMs, counters: finish.counters };
}

export async function runBrowserBenchmarks(options: BrowserRunnerOptions): Promise<BrowserBenchmarkRunOutput> {
  await buildBrowserBenchmarkBundle();

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const pathname = new URL(request.url).pathname;
      if (pathname === '/perf-browser.js') {
        return new Response(Bun.file(bundlePath), {
          headers: { 'content-type': 'text/javascript; charset=utf-8' },
        });
      }
      return new Response(
        `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      html, body { margin: 0; padding: 0; overflow: hidden; background: #fff; }
      #stage, #react-root { margin: 0; padding: 0; }
    </style>
  </head>
  <body>
    <div id="stage"></div>
    <div id="react-root"></div>
    <script src="/perf-browser.js"></script>
  </body>
</html>`,
        { headers: { 'content-type': 'text/html; charset=utf-8' } },
      );
    },
  });

  const browserSession = `nodebraid-perf-browser-${process.pid}-${Date.now()}`;
  let cdp: PageCdpSession | null = null;
  let browserOpened = false;

  try {
    await runAgentBrowser(browserSession, ['open', server.url.href]);
    browserOpened = true;
    await runAgentBrowser(browserSession, ['set', 'viewport', '1440', '960']);

    const cdpUrlJson = await runAgentBrowser(browserSession, ['get', 'cdp-url', '--json']);
    const cdpUrlResponse = JSON.parse(cdpUrlJson) as Readonly<{
      success: boolean;
      data: Readonly<{ cdpUrl: string }> | null;
      error: unknown;
    }>;
    assert.equal(cdpUrlResponse.success, true, JSON.stringify(cdpUrlResponse.error));
    assert.ok(cdpUrlResponse.data?.cdpUrl, 'Expected agent-browser CDP URL.');

    const connected = await PageCdpSession.connect(cdpUrlResponse.data.cdpUrl, server.url.origin);
    cdp = connected.session;

    const allMetadata = await cdp.evaluate<readonly BrowserScenarioMetadata[]>('globalThis.__nodebraidPerf.scenarios');
    const filter = options.scenarioIds ? new Set(options.scenarioIds) : null;
    const selectedMetadata = filter ? allMetadata.filter((scenario) => filter.has(scenario.id)) : allMetadata;

    const results: PerfScenarioResult[] = [];
    for (const tier of options.tiers) {
      const spec = BROWSER_TIER_SPECS[tier];
      const warmup = options.warmupOverride ?? spec.warmup;
      const iterations = options.iterationsOverride ?? spec.iterations;

      for (const scenario of selectedMetadata) {
        options.onProgress?.(
          `[browser/${tier}] ${scenario.id} (${spec.nodeCount}N/${spec.edgeCount}E, warmup=${warmup}, iters=${iterations})...`,
        );

        try {
          const prepared = await cdp.evaluate<PreparedBrowserScenario>(
            `globalThis.__nodebraidPerf.prepare(${JSON.stringify(scenario.id)}, ${JSON.stringify(tier)}, ${spec.nodeCount}, ${spec.edgeCount})`,
          );

          // Warmup runs (unmeasured).
          for (let i = 0; i < warmup; i += 1) {
            if (scenario.mode === 'cdp-drag') {
              await runCdpDragSample(cdp);
            } else {
              await cdp.evaluate(`globalThis.__nodebraidPerf.runSample(${-1 - i})`);
            }
            await cdp.evaluate(`globalThis.__nodebraidPerf.afterSample(${-1 - i})`);
          }

          // Dedicated DOM mutation instrumentation pass (kept separate so timed samples have zero MutationObserver overhead).
          let domMutations: DomMutationCounts;
          if (scenario.mode === 'cdp-drag') {
            await cdp.evaluate('globalThis.__nodebraidPerf.startMutationWatch()');
            await runCdpDragSample(cdp);
            domMutations = await cdp.evaluate<DomMutationCounts>('globalThis.__nodebraidPerf.stopMutationWatch()');
            await cdp.evaluate('globalThis.__nodebraidPerf.afterSample(-999)');
          } else {
            domMutations = await cdp.evaluate<DomMutationCounts>('globalThis.__nodebraidPerf.measureMutations()');
          }

          // Measured iterations with CDP Performance metrics deltas.
          const samplesMs: number[] = [];
          const cdpDeltas: CdpMetricDelta[] = [];
          let lastCounters: Readonly<Record<string, number | string | boolean>> = Object.freeze({});

          for (let i = 0; i < iterations; i += 1) {
            const metricsBefore = await cdp.readMetrics();
            if (scenario.mode === 'cdp-drag') {
              const output = await runCdpDragSample(cdp);
              const metricsAfter = await cdp.readMetrics();
              samplesMs.push(output.elapsedMs);
              cdpDeltas.push(diffCdpMetrics(metricsBefore, metricsAfter));
              lastCounters = output.counters;
            } else {
              const output = await cdp.evaluate<BrowserSampleOutput>(`globalThis.__nodebraidPerf.runSample(${i})`);
              const metricsAfter = await cdp.readMetrics();
              samplesMs.push(output.elapsedMs);
              cdpDeltas.push(diffCdpMetrics(metricsBefore, metricsAfter));
              lastCounters = output.counters;
            }
            await cdp.evaluate(`globalThis.__nodebraidPerf.afterSample(${i})`);
          }

          await cdp.evaluate('globalThis.__nodebraidPerf.dispose()');

          const timing = summarizeTimings(samplesMs, prepared.operationsPerSample);
          const cdpMedian = medianCdpMetrics(cdpDeltas);

          options.onProgress?.(
            `[browser/${tier}] ${scenario.id}: p50=${timing.p50Ms.toFixed(2)}ms (per-op=${timing.perOpP50Ms.toFixed(3)}ms, DOM mut=${domMutations.totalMutations}, layout=${cdpMedian.layoutCount})`,
          );

          results.push(
            Object.freeze({
              id: scenario.id,
              layer: 'browser',
              tier,
              description: scenario.description,
              nodeCount: spec.nodeCount,
              edgeCount: spec.edgeCount,
              warmup,
              status: 'completed',
              timing,
              evidence: Object.freeze({
                operationsPerSample: prepared.operationsPerSample,
                domMutations,
                cdpMetricsMedian: cdpMedian,
                counters: Object.freeze({ ...lastCounters }),
              }),
            }),
          );
        } catch (error) {
          const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
          options.onProgress?.(`[browser/${tier}] ${scenario.id}: FAILED (${message})`);
          try {
            await cdp.evaluate('globalThis.__nodebraidPerf.dispose()');
          } catch {
            // Best-effort cleanup after scenario failure.
          }
          results.push(
            Object.freeze({
              id: scenario.id,
              layer: 'browser',
              tier,
              description: scenario.description,
              nodeCount: spec.nodeCount,
              edgeCount: spec.edgeCount,
              warmup,
              status: 'failed',
              reason: message,
            }),
          );
        }
      }
    }

    return Object.freeze({
      chromiumVersion: connected.chromiumVersion,
      results: Object.freeze(results),
    });
  } finally {
    if (cdp) cdp.close();
    if (browserOpened) {
      try {
        await runAgentBrowser(browserSession, ['close']);
      } catch {
        // Ignore cleanup failure if Chromium already exited.
      }
    }
    server.stop(true);
  }
}
