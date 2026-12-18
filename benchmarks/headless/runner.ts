import { HEADLESS_TIER_SPECS, type PerfScenarioResult, type PerfTier } from '../contracts';
import { median, summarizeTimings } from '../stats';
import { HEADLESS_SCENARIOS, type HeadlessScenarioDefinition } from './scenarios';

const TIER_RANK: Readonly<Record<PerfTier, number>> = Object.freeze({
  smoke: 0,
  small: 1,
  medium: 2,
  large: 3,
  xlarge: 4,
});

export interface HeadlessRunnerOptions {
  readonly tiers: readonly PerfTier[];
  readonly scenarioIds?: readonly string[] | null;
  readonly iterationsOverride?: number;
  readonly warmupOverride?: number;
  readonly explicitSelection?: boolean;
  readonly onProgress?: (message: string) => void;
}

export async function runHeadlessBenchmarks(options: HeadlessRunnerOptions): Promise<readonly PerfScenarioResult[]> {
  const filter = options.scenarioIds ? new Set(options.scenarioIds) : null;
  const scenarios = filter ? HEADLESS_SCENARIOS.filter((scenario) => filter.has(scenario.id)) : HEADLESS_SCENARIOS;

  const results: PerfScenarioResult[] = [];
  for (const tier of options.tiers) {
    const spec = HEADLESS_TIER_SPECS[tier];
    for (const scenario of scenarios) {
      results.push(await runSingleHeadlessScenario(scenario, tier, spec, options));
    }
  }
  return Object.freeze(results);
}

async function runSingleHeadlessScenario(
  scenario: HeadlessScenarioDefinition,
  tier: PerfTier,
  spec: (typeof HEADLESS_TIER_SPECS)[PerfTier],
  options: HeadlessRunnerOptions,
): Promise<PerfScenarioResult> {
  const scenarioPlan = scenario.samplePlan?.[tier];
  const warmup = options.warmupOverride ?? scenarioPlan?.warmup ?? spec.warmup;
  const iterations = options.iterationsOverride ?? scenarioPlan?.iterations ?? spec.iterations;

  if (
    !options.explicitSelection &&
    scenario.defaultMaxTier !== undefined &&
    TIER_RANK[tier] > TIER_RANK[scenario.defaultMaxTier]
  ) {
    const reason = `Skipped by default above "${scenario.defaultMaxTier}" tier (pass --scenario ${scenario.id} --tier ${tier} to force).`;
    options.onProgress?.(`[headless/${tier}] ${scenario.id}: skipped (${reason})`);
    return Object.freeze({
      id: scenario.id,
      layer: 'headless',
      tier,
      description: scenario.description,
      nodeCount: spec.nodeCount,
      edgeCount: spec.edgeCount,
      warmup,
      status: 'skipped',
      reason,
    });
  }

  options.onProgress?.(
    `[headless/${tier}] ${scenario.id} (${spec.nodeCount}N/${spec.edgeCount}E, warmup=${warmup}, iters=${iterations})...`,
  );

  let execution: Awaited<ReturnType<HeadlessScenarioDefinition['prepare']>> | undefined;
  try {
    execution = await scenario.prepare(tier, spec);

    for (let i = 0; i < warmup; i += 1) {
      await execution.runSample(-1 - i);
      if (execution.afterSample) await execution.afterSample(-1 - i);
    }

    const samplesMs: number[] = [];
    const heapDeltas: number[] = [];
    let lastCounters: Readonly<Record<string, number | string | boolean>> = Object.freeze({});

    for (let i = 0; i < iterations; i += 1) {
      if (typeof Bun.gc === 'function') Bun.gc(true);
      const heapBefore = process.memoryUsage().heapUsed;
      const startedAt = performance.now();
      lastCounters = await execution.runSample(i);
      const elapsedMs = performance.now() - startedAt;
      const heapAfter = process.memoryUsage().heapUsed;

      samplesMs.push(elapsedMs);
      heapDeltas.push(heapAfter - heapBefore);

      if (execution.afterSample) await execution.afterSample(i);
    }

    const timing = summarizeTimings(samplesMs, execution.operationsPerSample);
    options.onProgress?.(
      `[headless/${tier}] ${scenario.id}: p50=${timing.p50Ms.toFixed(2)}ms (per-op=${timing.perOpP50Ms.toFixed(3)}ms, cv=${(timing.cv * 100).toFixed(1)}%)`,
    );

    return Object.freeze({
      id: scenario.id,
      layer: 'headless',
      tier,
      description: scenario.description,
      nodeCount: spec.nodeCount,
      edgeCount: spec.edgeCount,
      warmup,
      status: 'completed',
      timing,
      evidence: Object.freeze({
        operationsPerSample: execution.operationsPerSample,
        heapDeltaBytesMedian: Math.round(median(heapDeltas)),
        counters: Object.freeze({ ...lastCounters }),
      }),
    });
  } catch (error) {
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    options.onProgress?.(`[headless/${tier}] ${scenario.id}: FAILED (${message})`);
    return Object.freeze({
      id: scenario.id,
      layer: 'headless',
      tier,
      description: scenario.description,
      nodeCount: spec.nodeCount,
      edgeCount: spec.edgeCount,
      warmup,
      status: 'failed',
      reason: message,
    });
  } finally {
    if (execution) {
      await execution.dispose();
    }
  }
}
