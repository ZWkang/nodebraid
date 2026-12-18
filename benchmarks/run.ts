import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildWorkspaces } from '../scripts/build-workspaces';
import { runBrowserBenchmarks } from './browser/runner';
import {
  ALL_LAYERS,
  ALL_TIERS,
  BASELINE_TIERS,
  PERF_REPORT_SCHEMA_VERSION,
  type PerfBaselineReport,
  type PerfEnvironment,
  type PerfLayer,
  type PerfScenarioResult,
  type PerfTier,
} from './contracts';
import { runHeadlessBenchmarks } from './headless/runner';
import { formatBaselineMarkdown } from './reporter';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export interface ParsedRunArgs {
  readonly layers: readonly PerfLayer[];
  readonly tiers: readonly PerfTier[];
  readonly scenarios: readonly string[] | null;
  readonly outPath: string | null;
  readonly markdownPath: string | null;
  readonly iterations?: number;
  readonly warmup?: number;
  readonly skipBuild: boolean;
  readonly explicitSelection: boolean;
}

function parsePositiveInt(flag: string, raw: string | undefined, allowZero = false): number {
  if (raw === undefined) throw new Error(`Missing value for ${flag}.`);
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || (allowZero ? parsed < 0 : parsed <= 0)) {
    throw new Error(`Invalid value "${raw}" for ${flag}. Expected an integer ${allowZero ? '>= 0' : '> 0'}.`);
  }
  return parsed;
}

function parseLayerList(raw: string): readonly PerfLayer[] {
  if (raw === 'all') return ALL_LAYERS;
  const values = raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (values.length === 0) throw new Error('Empty --layer value.');
  const layers: PerfLayer[] = [];
  for (const value of values) {
    if (value !== 'headless' && value !== 'browser') {
      throw new Error(`Invalid --layer "${value}". Expected headless, browser, or all.`);
    }
    if (!layers.includes(value)) layers.push(value);
  }
  return Object.freeze(layers);
}

function parseTierList(raw: string): readonly PerfTier[] {
  if (raw === 'all') return BASELINE_TIERS;
  const values = raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (values.length === 0) throw new Error('Empty --tier value.');
  const tiers: PerfTier[] = [];
  for (const value of values) {
    if (!ALL_TIERS.includes(value as PerfTier)) {
      throw new Error(`Invalid --tier "${value}". Expected smoke, small, medium, large, xlarge, or all.`);
    }
    const tier = value as PerfTier;
    if (!tiers.includes(tier)) tiers.push(tier);
  }
  return Object.freeze(tiers);
}

export function parseRunArgs(argv: readonly string[]): ParsedRunArgs {
  let layers: readonly PerfLayer[] = ALL_LAYERS;
  let tiers: readonly PerfTier[] = BASELINE_TIERS;
  let scenarios: readonly string[] | null = null;
  let outPath: string | null = null;
  let markdownPath: string | null = null;
  let iterations: number | undefined;
  let warmup: number | undefined;
  let skipBuild = false;
  let explicitTier = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--layer') {
      const next = argv[++i];
      if (!next) throw new Error('Missing value for --layer.');
      layers = parseLayerList(next);
    } else if (arg.startsWith('--layer=')) {
      layers = parseLayerList(arg.slice('--layer='.length));
    } else if (arg === '--tier') {
      const next = argv[++i];
      if (!next) throw new Error('Missing value for --tier.');
      tiers = parseTierList(next);
      explicitTier = next !== 'all';
    } else if (arg.startsWith('--tier=')) {
      const raw = arg.slice('--tier='.length);
      tiers = parseTierList(raw);
      explicitTier = raw !== 'all';
    } else if (arg === '--scenario') {
      const next = argv[++i];
      if (!next) throw new Error('Missing value for --scenario.');
      const parsed = next
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      if (parsed.length === 0) throw new Error('Empty --scenario value.');
      scenarios = Object.freeze(parsed);
    } else if (arg.startsWith('--scenario=')) {
      const parsed = arg
        .slice('--scenario='.length)
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      if (parsed.length === 0) throw new Error('Empty --scenario value.');
      scenarios = Object.freeze(parsed);
    } else if (arg === '--out') {
      const next = argv[++i];
      if (!next) throw new Error('Missing value for --out.');
      outPath = next;
    } else if (arg.startsWith('--out=')) {
      outPath = arg.slice('--out='.length);
    } else if (arg === '--markdown') {
      const next = argv[++i];
      if (!next) throw new Error('Missing value for --markdown.');
      markdownPath = next;
    } else if (arg.startsWith('--markdown=')) {
      markdownPath = arg.slice('--markdown='.length);
    } else if (arg === '--iterations') {
      iterations = parsePositiveInt('--iterations', argv[++i]);
    } else if (arg.startsWith('--iterations=')) {
      iterations = parsePositiveInt('--iterations', arg.slice('--iterations='.length));
    } else if (arg === '--warmup') {
      warmup = parsePositiveInt('--warmup', argv[++i], true);
    } else if (arg.startsWith('--warmup=')) {
      warmup = parsePositiveInt('--warmup', arg.slice('--warmup='.length), true);
    } else if (arg === '--skip-build') {
      skipBuild = true;
    } else {
      throw new Error(
        `Unknown argument "${arg}". Usage: bun run perf:baseline [--layer headless|browser|all] [--tier smoke|small|medium|large|xlarge|all] [--scenario <id,...>] [--out <path.json>] [--markdown <path.md>] [--iterations <n>] [--warmup <n>] [--skip-build]`,
      );
    }
  }

  return Object.freeze({
    layers,
    tiers,
    scenarios,
    outPath,
    markdownPath,
    ...(iterations === undefined ? {} : { iterations }),
    ...(warmup === undefined ? {} : { warmup }),
    skipBuild,
    explicitSelection: scenarios !== null && explicitTier,
  });
}

function readGitMetadata(): Readonly<{ commit: string; branch: string; dirty: boolean }> {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repositoryRoot, encoding: 'utf8' }).trim();
  return Object.freeze({
    commit: git('rev-parse', 'HEAD'),
    branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
    dirty: git('status', '--porcelain').length > 0,
  });
}

function collectEnvironment(chromiumVersion: string | null): PerfEnvironment {
  const git = readGitMetadata();
  const cpuList = cpus();
  return Object.freeze({
    gitCommit: git.commit,
    gitBranch: git.branch,
    gitDirty: git.dirty,
    bunVersion: Bun.version,
    chromiumVersion,
    platform: process.platform,
    arch: process.arch,
    cpuModel: cpuList[0]?.model?.trim() || 'unknown',
    cpuCount: cpuList.length,
    totalMemoryBytes: totalmem(),
  });
}

async function main(): Promise<void> {
  const args = parseRunArgs(process.argv.slice(2));
  const isSmokeOnly = args.tiers.length === 1 && args.tiers[0] === 'smoke';

  if (!args.skipBuild) {
    const buildTargets: string[] = ['@nodebraid/core'];
    if (args.layers.includes('headless')) {
      buildTargets.push('@nodebraid/layout-dagre', '@nodebraid/layout-elk');
    }
    if (args.layers.includes('browser')) {
      buildTargets.push('@nodebraid/renderer-svg', '@nodebraid/adapter-react');
    }
    buildWorkspaces(repositoryRoot, buildTargets);
  }

  const results: PerfScenarioResult[] = [];
  let chromiumVersion: string | null = null;
  const logProgress = (message: string) => console.error(message);

  if (args.layers.includes('headless')) {
    const headlessResults = await runHeadlessBenchmarks({
      tiers: args.tiers,
      scenarioIds: args.scenarios,
      ...(args.iterations === undefined ? {} : { iterationsOverride: args.iterations }),
      ...(args.warmup === undefined ? {} : { warmupOverride: args.warmup }),
      explicitSelection: args.explicitSelection,
      onProgress: logProgress,
    });
    results.push(...headlessResults);
  }

  if (args.layers.includes('browser')) {
    const browserOutput = await runBrowserBenchmarks({
      tiers: args.tiers,
      scenarioIds: args.scenarios,
      ...(args.iterations === undefined ? {} : { iterationsOverride: args.iterations }),
      ...(args.warmup === undefined ? {} : { warmupOverride: args.warmup }),
      onProgress: logProgress,
    });
    chromiumVersion = browserOutput.chromiumVersion;
    results.push(...browserOutput.results);
  }

  if (args.scenarios !== null && results.length === 0) {
    throw new Error(`No benchmark scenarios matched --scenario=${args.scenarios.join(',')}.`);
  }

  const generatedAt = new Date().toISOString();
  const report: PerfBaselineReport = Object.freeze({
    schemaVersion: PERF_REPORT_SCHEMA_VERSION,
    generatedAt,
    command: `bun run benchmarks/run.ts ${process.argv.slice(2).join(' ')}`.trim(),
    environment: collectEnvironment(chromiumVersion),
    selection: Object.freeze({
      layers: args.layers,
      tiers: args.tiers,
      scenarios: args.scenarios,
    }),
    results: Object.freeze(results),
  });

  const markdown = formatBaselineMarkdown(report);
  const stamp = generatedAt.replaceAll(':', '-').replaceAll('.', '-');
  const resolvedOutPath =
    args.outPath !== null
      ? resolve(repositoryRoot, args.outPath)
      : isSmokeOnly
        ? null
        : resolve(repositoryRoot, `.tmp/perf/baseline-${stamp}.json`);

  if (resolvedOutPath !== null) {
    mkdirSync(dirname(resolvedOutPath), { recursive: true });
    writeFileSync(resolvedOutPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.error(`[perf] wrote JSON report: ${resolvedOutPath}`);
  }

  if (args.markdownPath !== null) {
    const resolvedMdPath = resolve(repositoryRoot, args.markdownPath);
    mkdirSync(dirname(resolvedMdPath), { recursive: true });
    writeFileSync(resolvedMdPath, markdown, 'utf8');
    console.error(`[perf] wrote Markdown report: ${resolvedMdPath}`);
  }

  process.stdout.write(markdown);

  const failed = results.filter((result) => result.status === 'failed');
  if (failed.length > 0) {
    console.error(
      `[perf] ${failed.length} scenario(s) failed: ${failed.map((r) => `${r.layer}:${r.tier}:${r.id}`).join(', ')}`,
    );
    process.exit(1);
  }
}

if (import.meta.main) {
  await main();
}
