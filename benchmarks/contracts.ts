export const PERF_REPORT_SCHEMA_VERSION = 1;

export type PerfLayer = 'headless' | 'browser';
export type PerfTier = 'smoke' | 'small' | 'medium' | 'large' | 'xlarge';
export type PerfBaselineTier = Exclude<PerfTier, 'smoke' | 'xlarge'>;
export type PerfScenarioStatus = 'completed' | 'skipped' | 'failed';

export interface TierGraphSpec {
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly warmup: number;
  readonly iterations: number;
}

export const HEADLESS_TIER_SPECS: Readonly<Record<PerfTier, TierGraphSpec>> = Object.freeze({
  smoke: Object.freeze({ nodeCount: 12, edgeCount: 18, warmup: 1, iterations: 2 }),
  small: Object.freeze({ nodeCount: 100, edgeCount: 150, warmup: 2, iterations: 9 }),
  medium: Object.freeze({ nodeCount: 1000, edgeCount: 2000, warmup: 2, iterations: 7 }),
  large: Object.freeze({ nodeCount: 5000, edgeCount: 10000, warmup: 1, iterations: 5 }),
  xlarge: Object.freeze({ nodeCount: 10000, edgeCount: 20000, warmup: 1, iterations: 3 }),
});

export const BROWSER_TIER_SPECS: Readonly<Record<PerfTier, TierGraphSpec>> = Object.freeze({
  smoke: Object.freeze({ nodeCount: 12, edgeCount: 18, warmup: 1, iterations: 2 }),
  small: Object.freeze({ nodeCount: 100, edgeCount: 150, warmup: 2, iterations: 7 }),
  medium: Object.freeze({ nodeCount: 500, edgeCount: 1000, warmup: 1, iterations: 5 }),
  large: Object.freeze({ nodeCount: 2000, edgeCount: 4000, warmup: 1, iterations: 3 }),
  xlarge: Object.freeze({ nodeCount: 5000, edgeCount: 10000, warmup: 1, iterations: 2 }),
});

export const BASELINE_TIERS: readonly PerfBaselineTier[] = Object.freeze(['small', 'medium', 'large']);
export const ALL_TIERS: readonly PerfTier[] = Object.freeze(['smoke', 'small', 'medium', 'large', 'xlarge']);
export const ALL_LAYERS: readonly PerfLayer[] = Object.freeze(['headless', 'browser']);

export interface TimingStats {
  readonly samplesMs: readonly number[];
  readonly count: number;
  readonly minMs: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly maxMs: number;
  readonly meanMs: number;
  readonly stdevMs: number;
  readonly cv: number;
  readonly perOpP50Ms: number;
  readonly perOpMeanMs: number;
}

export interface DomMutationCounts {
  readonly addedNodes: number;
  readonly removedNodes: number;
  readonly attributeMutations: number;
  readonly characterDataMutations: number;
  readonly totalMutations: number;
  readonly domNodeCount: number;
}

export interface CdpMetricDelta {
  readonly layoutCount: number;
  readonly recalcStyleCount: number;
  readonly scriptDurationMs: number;
  readonly layoutDurationMs: number;
  readonly domNodesAfter: number;
  readonly jsHeapUsedBytesAfter: number;
  readonly jsHeapDeltaBytes: number;
}

export interface PerfScenarioEvidence {
  readonly operationsPerSample: number;
  readonly heapDeltaBytesMedian?: number;
  readonly domMutations?: DomMutationCounts;
  readonly cdpMetricsMedian?: CdpMetricDelta;
  readonly counters: Readonly<Record<string, number | string | boolean>>;
}

export interface PerfScenarioResult {
  readonly id: string;
  readonly layer: PerfLayer;
  readonly tier: PerfTier;
  readonly description: string;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly warmup: number;
  readonly status: PerfScenarioStatus;
  readonly reason?: string;
  readonly timing?: TimingStats;
  readonly evidence?: PerfScenarioEvidence;
}

export interface PerfEnvironment {
  readonly gitCommit: string;
  readonly gitBranch: string;
  readonly gitDirty: boolean;
  readonly bunVersion: string;
  readonly chromiumVersion: string | null;
  readonly platform: string;
  readonly arch: string;
  readonly cpuModel: string;
  readonly cpuCount: number;
  readonly totalMemoryBytes: number;
}

export interface PerfBaselineReport {
  readonly schemaVersion: typeof PERF_REPORT_SCHEMA_VERSION;
  readonly generatedAt: string;
  readonly command: string;
  readonly environment: PerfEnvironment;
  readonly selection: Readonly<{
    layers: readonly PerfLayer[];
    tiers: readonly PerfTier[];
    scenarios: readonly string[] | null;
  }>;
  readonly results: readonly PerfScenarioResult[];
}

export type PerfComparisonStatus = 'improved' | 'regressed' | 'unchanged' | 'noisy' | 'uncomparable';

export interface PerfComparisonEntry {
  readonly key: string;
  readonly id: string;
  readonly layer: PerfLayer;
  readonly tier: PerfTier;
  readonly baseP50Ms: number | null;
  readonly headP50Ms: number | null;
  readonly deltaMs: number | null;
  readonly deltaPct: number | null;
  readonly basePerOpP50Ms: number | null;
  readonly headPerOpP50Ms: number | null;
  readonly baseCv: number | null;
  readonly headCv: number | null;
  readonly status: PerfComparisonStatus;
  readonly note?: string;
}

export interface PerfComparisonReport {
  readonly thresholdPct: number;
  readonly noiseCvThreshold: number;
  readonly minAbsoluteDeltaMs: number;
  readonly baseCommit: string;
  readonly headCommit: string;
  readonly baseGeneratedAt: string;
  readonly headGeneratedAt: string;
  readonly environmentWarnings: readonly string[];
  readonly entries: readonly PerfComparisonEntry[];
  readonly summary: Readonly<{
    improved: number;
    regressed: number;
    unchanged: number;
    noisy: number;
    uncomparable: number;
  }>;
}

export interface BrowserScenarioMetadata {
  readonly id: string;
  readonly description: string;
  readonly mode: 'in-page' | 'cdp-drag';
}

export interface PreparedBrowserScenario {
  readonly operationsPerSample: number;
  readonly dragPlan?: Readonly<{
    startX: number;
    startY: number;
    stepX: number;
    stepY: number;
    frames: number;
  }>;
}

export interface BrowserSampleOutput {
  readonly elapsedMs: number;
  readonly counters: Readonly<Record<string, number | string | boolean>>;
}

export interface BrowserPerfBridge {
  readonly scenarios: readonly BrowserScenarioMetadata[];
  prepare(scenarioId: string, tier: PerfTier, nodeCount: number, edgeCount: number): Promise<PreparedBrowserScenario>;
  runSample(iteration: number): Promise<BrowserSampleOutput>;
  afterSample(iteration: number): Promise<void>;
  measureMutations(): Promise<DomMutationCounts>;
  beginDragObservation(): Readonly<{
    startX: number;
    startY: number;
    stepX: number;
    stepY: number;
    frames: number;
    beforeRevision: number;
    beforeX: number;
    beforeY: number;
  }>;
  flushLayout(): void;
  finishDragObservation(
    expectedFrames: number,
    stepX: number,
    stepY: number,
  ): Promise<
    Readonly<{
      counters: Readonly<Record<string, number | string | boolean>>;
    }>
  >;
  startMutationWatch(): void;
  stopMutationWatch(): DomMutationCounts;
  dispose(): Promise<void>;
}
