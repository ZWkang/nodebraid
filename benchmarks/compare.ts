import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { PERF_REPORT_SCHEMA_VERSION, type PerfBaselineReport } from './contracts';
import { formatComparisonMarkdown } from './reporter';
import { compareBaselines } from './stats';

export interface ParsedCompareArgs {
  readonly basePath: string;
  readonly headPath: string;
  readonly thresholdPct: number;
  readonly noiseCvThreshold: number;
  readonly minAbsoluteDeltaMs: number;
  readonly failOnRegression: boolean;
  readonly jsonOutPath: string | null;
  readonly markdownOutPath: string | null;
}

function parseNonNegativeNumber(flag: string, raw: string | undefined): number {
  if (raw === undefined) throw new Error(`Missing value for ${flag}.`);
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid value "${raw}" for ${flag}. Expected a non-negative finite number.`);
  }
  return parsed;
}

export function parseCompareArgs(argv: readonly string[]): ParsedCompareArgs {
  const positionals: string[] = [];
  let thresholdPct = 10;
  let noiseCvThreshold = 0.2;
  let minAbsoluteDeltaMs = 0.5;
  let failOnRegression = false;
  let jsonOutPath: string | null = null;
  let markdownOutPath: string | null = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--threshold') {
      thresholdPct = parseNonNegativeNumber('--threshold', argv[++i]);
    } else if (arg.startsWith('--threshold=')) {
      thresholdPct = parseNonNegativeNumber('--threshold', arg.slice('--threshold='.length));
    } else if (arg === '--noise-cv') {
      noiseCvThreshold = parseNonNegativeNumber('--noise-cv', argv[++i]);
    } else if (arg.startsWith('--noise-cv=')) {
      noiseCvThreshold = parseNonNegativeNumber('--noise-cv', arg.slice('--noise-cv='.length));
    } else if (arg === '--min-abs-ms') {
      minAbsoluteDeltaMs = parseNonNegativeNumber('--min-abs-ms', argv[++i]);
    } else if (arg.startsWith('--min-abs-ms=')) {
      minAbsoluteDeltaMs = parseNonNegativeNumber('--min-abs-ms', arg.slice('--min-abs-ms='.length));
    } else if (arg === '--fail-on-regression') {
      failOnRegression = true;
    } else if (arg === '--json') {
      const next = argv[++i];
      if (!next) throw new Error('Missing value for --json.');
      jsonOutPath = next;
    } else if (arg.startsWith('--json=')) {
      jsonOutPath = arg.slice('--json='.length);
    } else if (arg === '--markdown') {
      const next = argv[++i];
      if (!next) throw new Error('Missing value for --markdown.');
      markdownOutPath = next;
    } else if (arg.startsWith('--markdown=')) {
      markdownOutPath = arg.slice('--markdown='.length);
    } else if (arg.startsWith('--')) {
      throw new Error(
        `Unknown argument "${arg}". Usage: bun run perf:compare <base.json> <head.json> [--threshold <pct>] [--noise-cv <ratio>] [--min-abs-ms <ms>] [--fail-on-regression] [--json <path>] [--markdown <path>]`,
      );
    } else {
      positionals.push(arg);
    }
  }

  if (positionals.length !== 2) {
    throw new Error('Expected exactly two report paths: bun run perf:compare <base.json> <head.json> [options]');
  }

  return Object.freeze({
    basePath: positionals[0]!,
    headPath: positionals[1]!,
    thresholdPct,
    noiseCvThreshold,
    minAbsoluteDeltaMs,
    failOnRegression,
    jsonOutPath,
    markdownOutPath,
  });
}

function readBaselineReport(path: string): PerfBaselineReport {
  const raw = JSON.parse(readFileSync(resolve(path), 'utf8')) as unknown;
  if (
    typeof raw !== 'object' ||
    raw === null ||
    Reflect.get(raw, 'schemaVersion') !== PERF_REPORT_SCHEMA_VERSION ||
    !Array.isArray(Reflect.get(raw, 'results'))
  ) {
    throw new Error(
      `File "${path}" is not a valid NodeBraid performance baseline report (schemaVersion=${PERF_REPORT_SCHEMA_VERSION}).`,
    );
  }
  return raw as PerfBaselineReport;
}

function main(): void {
  const args = parseCompareArgs(process.argv.slice(2));
  const base = readBaselineReport(args.basePath);
  const head = readBaselineReport(args.headPath);
  const comparison = compareBaselines(base, head, {
    thresholdPct: args.thresholdPct,
    noiseCvThreshold: args.noiseCvThreshold,
    minAbsoluteDeltaMs: args.minAbsoluteDeltaMs,
  });
  const markdown = formatComparisonMarkdown(comparison);

  if (args.jsonOutPath !== null) {
    const out = resolve(args.jsonOutPath);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(comparison, null, 2)}\n`, 'utf8');
  }
  if (args.markdownOutPath !== null) {
    const out = resolve(args.markdownOutPath);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, markdown, 'utf8');
  }

  process.stdout.write(markdown);

  if (args.failOnRegression && comparison.summary.regressed > 0) {
    console.error(`[perf:compare] failed due to ${comparison.summary.regressed} regressed scenario(s).`);
    process.exit(1);
  }
}

if (import.meta.main) {
  main();
}
