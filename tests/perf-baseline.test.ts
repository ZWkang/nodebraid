import { describe, expect, test } from 'bun:test';

import { buildBrowserBenchmarkBundle } from '../benchmarks/browser/runner';
import { parseCompareArgs } from '../benchmarks/compare';
import { PERF_REPORT_SCHEMA_VERSION, type PerfBaselineReport } from '../benchmarks/contracts';
import { createBenchmarkGraph, selectConnectedSlice } from '../benchmarks/graph-fixtures';
import { runHeadlessBenchmarks } from '../benchmarks/headless/runner';
import { HEADLESS_SCENARIOS } from '../benchmarks/headless/scenarios';
import { formatBaselineMarkdown, formatComparisonMarkdown } from '../benchmarks/reporter';
import { parseRunArgs } from '../benchmarks/run';
import { compareBaselines, summarizeTimings } from '../benchmarks/stats';

function createStubReport(overrides: Partial<PerfBaselineReport> = {}): PerfBaselineReport {
  return {
    schemaVersion: PERF_REPORT_SCHEMA_VERSION,
    generatedAt: '2026-12-18T00:00:00.000Z',
    command: 'bun run perf:baseline',
    environment: {
      gitCommit: 'aaaaaaa',
      gitBranch: 'main',
      gitDirty: false,
      bunVersion: '1.2.19',
      chromiumVersion: 'Chrome/130.0.0.0',
      platform: 'darwin',
      arch: 'arm64',
      cpuModel: 'Apple M3',
      cpuCount: 8,
      totalMemoryBytes: 16 * 1024 ** 3,
    },
    selection: {
      layers: ['headless'],
      tiers: ['small'],
      scenarios: null,
    },
    results: [
      {
        id: 'single-node-move-commit',
        layer: 'headless',
        tier: 'small',
        description: 'test scenario',
        nodeCount: 100,
        edgeCount: 150,
        warmup: 1,
        status: 'completed',
        timing: summarizeTimings([10, 10, 10, 10], 20),
        evidence: {
          operationsPerSample: 20,
          counters: { commits: 20 },
        },
      },
    ],
    ...overrides,
  };
}

describe('performance baseline suite', () => {
  test('generates deterministic, acyclic benchmark graphs with valid port endpoints', () => {
    const first = createBenchmarkGraph(24, 48);
    const second = createBenchmarkGraph(24, 48);
    expect(first).toEqual(second);
    expect(first.nodes.length).toBe(24);
    expect(first.edges.length).toBe(48);

    const nodeIndices = new Map(first.nodes.map((node, index) => [node.id, index]));
    for (const edge of first.edges) {
      const sourceIndex = nodeIndices.get(edge.source.nodeId);
      const targetIndex = nodeIndices.get(edge.target.nodeId);
      expect(sourceIndex).toBeDefined();
      expect(targetIndex).toBeDefined();
      expect(sourceIndex!).toBeLessThan(targetIndex!);
      expect(edge.source.portId).toBe('out');
      expect(edge.target.portId).toBe('in');
    }

    const slice = selectConnectedSlice(first, 6);
    expect(slice.nodeIds.length).toBe(6);
    expect(slice.edgeIds.length).toBeGreaterThanOrEqual(5);
  });

  test('computes timing percentiles, variance, and regression/improvement/noise classifications', () => {
    const stats = summarizeTimings([10, 20, 30, 40, 50], 10);
    expect(stats.minMs).toBe(10);
    expect(stats.p50Ms).toBe(30);
    expect(stats.p95Ms).toBe(48);
    expect(stats.maxMs).toBe(50);
    expect(stats.meanMs).toBe(30);
    expect(stats.perOpP50Ms).toBe(3);
    expect(stats.cv).toBeGreaterThan(0.5);

    const base = createStubReport();
    const regressedHead = createStubReport({
      environment: { ...base.environment, gitCommit: 'bbbbbbb' },
      results: [
        {
          ...base.results[0]!,
          timing: summarizeTimings([15, 15, 15, 15], 20),
        },
      ],
    });
    const regressionDiff = compareBaselines(base, regressedHead, { thresholdPct: 10 });
    expect(regressionDiff.summary.regressed).toBe(1);
    expect(regressionDiff.entries[0]?.status).toBe('regressed');
    expect(regressionDiff.entries[0]?.deltaPct).toBe(50);
    expect(formatComparisonMarkdown(regressionDiff)).toContain('**regressed**');

    const noisyHead = createStubReport({
      results: [
        {
          ...base.results[0]!,
          timing: summarizeTimings([5, 11.5, 12, 22], 20),
        },
      ],
    });
    const noisyDiff = compareBaselines(base, noisyHead, { thresholdPct: 10, noiseCvThreshold: 0.2 });
    expect(noisyDiff.summary.noisy).toBe(1);
    expect(noisyDiff.entries[0]?.status).toBe('noisy');

    const mismatchedWorkloadHead = createStubReport({
      results: [{ ...base.results[0]!, nodeCount: 200 }],
    });
    const uncomparableDiff = compareBaselines(base, mismatchedWorkloadHead);
    expect(uncomparableDiff.summary.uncomparable).toBe(1);
    expect(uncomparableDiff.entries[0]?.note).toContain('workload mismatch');
  });

  test('parses CLI flags for perf:baseline and perf:compare cleanly', () => {
    const parsedRun = parseRunArgs([
      '--layer',
      'headless',
      '--tier=small,medium',
      '--scenario',
      'graph-build-bulk,layout-dagre',
      '--iterations',
      '3',
      '--warmup=1',
      '--skip-build',
    ]);
    expect(parsedRun.layers).toEqual(['headless']);
    expect(parsedRun.tiers).toEqual(['small', 'medium']);
    expect(parsedRun.scenarios).toEqual(['graph-build-bulk', 'layout-dagre']);
    expect(parsedRun.iterations).toBe(3);
    expect(parsedRun.warmup).toBe(1);
    expect(parsedRun.skipBuild).toBe(true);
    expect(parsedRun.explicitSelection).toBe(true);

    const parsedCompare = parseCompareArgs(['base.json', 'head.json', '--threshold', '15', '--fail-on-regression']);
    expect(parsedCompare.basePath).toBe('base.json');
    expect(parsedCompare.headPath).toBe('head.json');
    expect(parsedCompare.thresholdPct).toBe(15);
    expect(parsedCompare.failOnRegression).toBe(true);

    const parsedDefault = parseRunArgs([]);
    expect(parsedDefault.tiers).toEqual(['small', 'medium', 'large']);
    const parsedXlarge = parseRunArgs(['--tier', 'xlarge']);
    expect(parsedXlarge.tiers).toEqual(['xlarge']);

    expect(() => parseRunArgs(['--tier', 'giant'])).toThrow();
    expect(() => parseCompareArgs(['only-one.json'])).toThrow();
  });

  test('runs all headless performance baseline scenarios at smoke tier with full verification counters', async () => {
    const results = await runHeadlessBenchmarks({
      tiers: ['smoke'],
      iterationsOverride: 2,
      warmupOverride: 1,
    });
    expect(results.length).toBe(HEADLESS_SCENARIOS.length);
    for (const result of results) {
      expect({ id: result.id, status: result.status, reason: result.reason }).toEqual({
        id: result.id,
        status: 'completed',
        reason: undefined,
      });
      expect(result.timing).toBeDefined();
      expect(result.timing!.count).toBe(2);
      expect(result.timing!.p50Ms).toBeGreaterThanOrEqual(0);
      expect(result.evidence).toBeDefined();
      expect(result.evidence!.operationsPerSample).toBeGreaterThan(0);
    }

    const report = createStubReport({ results });
    const markdown = formatBaselineMarkdown(report);
    expect(markdown).toContain('graph-build-bulk');
    expect(markdown).toContain('multi-node-mixed-ops');
    expect(markdown).toContain('layout-elk');
  });

  test('bundles the browser performance benchmark entry cleanly', async () => {
    const bundlePath = await buildBrowserBenchmarkBundle();
    expect(await Bun.file(bundlePath).exists()).toBe(true);
  });
});
