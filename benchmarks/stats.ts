import type {
  CdpMetricDelta,
  PerfBaselineReport,
  PerfComparisonEntry,
  PerfComparisonReport,
  PerfComparisonStatus,
  PerfScenarioResult,
  TimingStats,
} from './contracts';

export function roundNumber(value: number, decimals = 3): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** Linear-interpolated percentile (p in [0, 1]) over a non-empty sorted ascending array. */
export function percentileSorted(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) {
    throw new RangeError('Cannot compute percentile of an empty sample set.');
  }
  if (sorted.length === 1) return sorted[0]!;
  const position = Math.min(1, Math.max(0, p)) * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower]!;
  const weight = position - lower;
  return sorted[lower]! * (1 - weight) + sorted[upper]! * weight;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) {
    throw new RangeError('Cannot compute median of an empty value set.');
  }
  const sorted = [...values].sort((a, b) => a - b);
  return percentileSorted(sorted, 0.5);
}

export function summarizeTimings(samplesMs: readonly number[], operationsPerSample: number): TimingStats {
  if (samplesMs.length === 0) {
    throw new RangeError('At least one timing sample is required.');
  }
  if (!Number.isFinite(operationsPerSample) || operationsPerSample <= 0) {
    throw new RangeError(`operationsPerSample must be a positive finite number (received ${operationsPerSample}).`);
  }
  for (const sample of samplesMs) {
    if (!Number.isFinite(sample) || sample < 0) {
      throw new RangeError(`Timing sample must be a non-negative finite number (received ${sample}).`);
    }
  }

  const sorted = [...samplesMs].sort((a, b) => a - b);
  const count = sorted.length;
  const minMs = sorted[0]!;
  const maxMs = sorted[count - 1]!;
  const p50Ms = percentileSorted(sorted, 0.5);
  const p95Ms = percentileSorted(sorted, 0.95);
  const meanMs = sorted.reduce((sum, value) => sum + value, 0) / count;
  const variance = count > 1 ? sorted.reduce((sum, value) => sum + (value - meanMs) ** 2, 0) / (count - 1) : 0;
  const stdevMs = Math.sqrt(variance);
  const cv = meanMs > 0 ? stdevMs / meanMs : 0;

  return Object.freeze({
    samplesMs: Object.freeze(samplesMs.map((value) => roundNumber(value, 3))),
    count,
    minMs: roundNumber(minMs, 3),
    p50Ms: roundNumber(p50Ms, 3),
    p95Ms: roundNumber(p95Ms, 3),
    maxMs: roundNumber(maxMs, 3),
    meanMs: roundNumber(meanMs, 3),
    stdevMs: roundNumber(stdevMs, 3),
    cv: roundNumber(cv, 4),
    perOpP50Ms: roundNumber(p50Ms / operationsPerSample, 4),
    perOpMeanMs: roundNumber(meanMs / operationsPerSample, 4),
  });
}

export function medianCdpMetrics(deltas: readonly CdpMetricDelta[]): CdpMetricDelta {
  if (deltas.length === 0) {
    throw new RangeError('Cannot summarize empty CDP metric deltas.');
  }
  return Object.freeze({
    layoutCount: Math.round(median(deltas.map((d) => d.layoutCount))),
    recalcStyleCount: Math.round(median(deltas.map((d) => d.recalcStyleCount))),
    scriptDurationMs: roundNumber(median(deltas.map((d) => d.scriptDurationMs)), 3),
    layoutDurationMs: roundNumber(median(deltas.map((d) => d.layoutDurationMs)), 3),
    domNodesAfter: Math.round(median(deltas.map((d) => d.domNodesAfter))),
    jsHeapUsedBytesAfter: Math.round(median(deltas.map((d) => d.jsHeapUsedBytesAfter))),
    jsHeapDeltaBytes: Math.round(median(deltas.map((d) => d.jsHeapDeltaBytes))),
  });
}

export interface CompareBaselinesOptions {
  readonly thresholdPct?: number;
  readonly noiseCvThreshold?: number;
  readonly minAbsoluteDeltaMs?: number;
}

export function scenarioKey(result: Pick<PerfScenarioResult, 'layer' | 'tier' | 'id'>): string {
  return `${result.layer}:${result.tier}:${result.id}`;
}

export function compareBaselines(
  base: PerfBaselineReport,
  head: PerfBaselineReport,
  options: CompareBaselinesOptions = {},
): PerfComparisonReport {
  const thresholdPct = options.thresholdPct ?? 10;
  const noiseCvThreshold = options.noiseCvThreshold ?? 0.2;
  const minAbsoluteDeltaMs = options.minAbsoluteDeltaMs ?? 0.5;

  if (!Number.isFinite(thresholdPct) || thresholdPct < 0) {
    throw new RangeError(`thresholdPct must be a non-negative finite number (received ${thresholdPct}).`);
  }

  const environmentWarnings: string[] = [];
  if (base.environment.platform !== head.environment.platform || base.environment.arch !== head.environment.arch) {
    environmentWarnings.push(
      `Platform/arch differs: base=${base.environment.platform}/${base.environment.arch}, head=${head.environment.platform}/${head.environment.arch}.`,
    );
  }
  if (base.environment.cpuModel !== head.environment.cpuModel) {
    environmentWarnings.push(
      `CPU model differs: base="${base.environment.cpuModel}", head="${head.environment.cpuModel}".`,
    );
  }
  if (base.environment.bunVersion !== head.environment.bunVersion) {
    environmentWarnings.push(
      `Bun version differs: base=${base.environment.bunVersion}, head=${head.environment.bunVersion}.`,
    );
  }
  if (
    base.environment.chromiumVersion !== null &&
    head.environment.chromiumVersion !== null &&
    base.environment.chromiumVersion !== head.environment.chromiumVersion
  ) {
    environmentWarnings.push(
      `Chromium version differs: base=${base.environment.chromiumVersion}, head=${head.environment.chromiumVersion}.`,
    );
  }

  const baseMap = new Map(base.results.map((result) => [scenarioKey(result), result]));
  const headMap = new Map(head.results.map((result) => [scenarioKey(result), result]));
  const allKeys = [...new Set([...baseMap.keys(), ...headMap.keys()])];

  const entries: PerfComparisonEntry[] = [];
  let improved = 0;
  let regressed = 0;
  let unchanged = 0;
  let noisy = 0;
  let uncomparable = 0;

  for (const key of allKeys) {
    const baseResult = baseMap.get(key);
    const headResult = headMap.get(key);
    const sample = headResult ?? baseResult!;

    if (
      !baseResult ||
      !headResult ||
      baseResult.status !== 'completed' ||
      headResult.status !== 'completed' ||
      !baseResult.timing ||
      !headResult.timing
    ) {
      uncomparable += 1;
      const reasons: string[] = [];
      if (!baseResult) reasons.push('missing in base');
      else if (baseResult.status !== 'completed') reasons.push(`base=${baseResult.status}`);
      if (!headResult) reasons.push('missing in head');
      else if (headResult.status !== 'completed') reasons.push(`head=${headResult.status}`);
      entries.push(
        Object.freeze({
          key,
          id: sample.id,
          layer: sample.layer,
          tier: sample.tier,
          baseP50Ms: baseResult?.timing?.p50Ms ?? null,
          headP50Ms: headResult?.timing?.p50Ms ?? null,
          deltaMs: null,
          deltaPct: null,
          basePerOpP50Ms: baseResult?.timing?.perOpP50Ms ?? null,
          headPerOpP50Ms: headResult?.timing?.perOpP50Ms ?? null,
          baseCv: baseResult?.timing?.cv ?? null,
          headCv: headResult?.timing?.cv ?? null,
          status: 'uncomparable',
          note: reasons.join(', '),
        }),
      );
      continue;
    }

    if (
      baseResult.nodeCount !== headResult.nodeCount ||
      baseResult.edgeCount !== headResult.edgeCount ||
      baseResult.evidence?.operationsPerSample !== headResult.evidence?.operationsPerSample
    ) {
      uncomparable += 1;
      entries.push(
        Object.freeze({
          key,
          id: sample.id,
          layer: sample.layer,
          tier: sample.tier,
          baseP50Ms: baseResult.timing.p50Ms,
          headP50Ms: headResult.timing.p50Ms,
          deltaMs: null,
          deltaPct: null,
          basePerOpP50Ms: baseResult.timing.perOpP50Ms,
          headPerOpP50Ms: headResult.timing.perOpP50Ms,
          baseCv: baseResult.timing.cv,
          headCv: headResult.timing.cv,
          status: 'uncomparable',
          note: `workload mismatch (base=${baseResult.nodeCount}N/${baseResult.edgeCount}E/${baseResult.evidence?.operationsPerSample ?? '?'}ops vs head=${headResult.nodeCount}N/${headResult.edgeCount}E/${headResult.evidence?.operationsPerSample ?? '?'}ops)`,
        }),
      );
      continue;
    }

    const baseP50 = baseResult.timing.p50Ms;
    const headP50 = headResult.timing.p50Ms;
    const deltaMs = roundNumber(headP50 - baseP50, 3);
    const deltaPct = baseP50 > 0 ? roundNumber(((headP50 - baseP50) / baseP50) * 100, 2) : 0;
    const maxCv = Math.max(baseResult.timing.cv, headResult.timing.cv);
    const absDeltaMs = Math.abs(deltaMs);
    const absDeltaPct = Math.abs(deltaPct);

    let status: PerfComparisonStatus;
    let note: string | undefined;

    if (absDeltaPct < thresholdPct || absDeltaMs < minAbsoluteDeltaMs) {
      status = 'unchanged';
      unchanged += 1;
      if (maxCv > noiseCvThreshold) {
        note = `high variance (max CV ${(maxCv * 100).toFixed(1)}%)`;
      }
    } else if (maxCv > noiseCvThreshold && absDeltaPct < maxCv * 150) {
      status = 'noisy';
      noisy += 1;
      note = `delta ${deltaPct > 0 ? '+' : ''}${deltaPct}% is within noise envelope (max CV ${(maxCv * 100).toFixed(1)}%)`;
    } else if (deltaMs > 0) {
      status = 'regressed';
      regressed += 1;
      if (maxCv > noiseCvThreshold) {
        note = `elevated variance (max CV ${(maxCv * 100).toFixed(1)}%)`;
      }
    } else {
      status = 'improved';
      improved += 1;
    }

    entries.push(
      Object.freeze({
        key,
        id: sample.id,
        layer: sample.layer,
        tier: sample.tier,
        baseP50Ms: baseP50,
        headP50Ms: headP50,
        deltaMs,
        deltaPct,
        basePerOpP50Ms: baseResult.timing.perOpP50Ms,
        headPerOpP50Ms: headResult.timing.perOpP50Ms,
        baseCv: baseResult.timing.cv,
        headCv: headResult.timing.cv,
        status,
        ...(note === undefined ? {} : { note }),
      }),
    );
  }

  return Object.freeze({
    thresholdPct,
    noiseCvThreshold,
    minAbsoluteDeltaMs,
    baseCommit: base.environment.gitCommit,
    headCommit: head.environment.gitCommit,
    baseGeneratedAt: base.generatedAt,
    headGeneratedAt: head.generatedAt,
    environmentWarnings: Object.freeze(environmentWarnings),
    entries: Object.freeze(entries),
    summary: Object.freeze({ improved, regressed, unchanged, noisy, uncomparable }),
  });
}
