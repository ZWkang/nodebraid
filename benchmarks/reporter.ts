import type { PerfBaselineReport, PerfComparisonReport, PerfScenarioResult } from './contracts';

function formatMs(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined) return '—';
  return `${value.toFixed(decimals)} ms`;
}

function formatCv(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return `${(value * 100).toFixed(1)}%`;
}

function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined) return '—';
  const sign = bytes < 0 ? '-' : '';
  const abs = Math.abs(bytes);
  if (abs < 1024) return `${sign}${abs} B`;
  if (abs < 1024 * 1024) return `${sign}${(abs / 1024).toFixed(1)} KiB`;
  return `${sign}${(abs / (1024 * 1024)).toFixed(2)} MiB`;
}

function formatEvidenceSummary(result: PerfScenarioResult): string {
  if (result.status !== 'completed') return result.reason ?? result.status;
  const evidence = result.evidence;
  if (!evidence) return '—';
  const parts: string[] = [];
  if (evidence.operationsPerSample > 1) {
    parts.push(`${evidence.operationsPerSample} ops/sample`);
  }
  if (evidence.domMutations) {
    parts.push(`DOM mut=${evidence.domMutations.totalMutations} (nodes=${evidence.domMutations.domNodeCount})`);
  }
  if (evidence.cdpMetricsMedian) {
    const cdp = evidence.cdpMetricsMedian;
    parts.push(
      `layout=${cdp.layoutCount} (${cdp.layoutDurationMs.toFixed(2)}ms), style=${cdp.recalcStyleCount}, script=${cdp.scriptDurationMs.toFixed(2)}ms`,
    );
  }
  if (evidence.heapDeltaBytesMedian !== undefined && !evidence.cdpMetricsMedian) {
    parts.push(`heapΔ=${formatBytes(evidence.heapDeltaBytesMedian)}`);
  }
  const serializedBytes = evidence.counters.serializedBytes;
  if (typeof serializedBytes === 'number') {
    parts.push(`json=${formatBytes(serializedBytes)}`);
  }
  return parts.join('; ') || 'verified';
}

export function formatBaselineMarkdown(report: PerfBaselineReport): string {
  const lines: string[] = [];
  const env = report.environment;
  lines.push('# NodeBraid Performance Baseline Report');
  lines.push('');
  lines.push(`- **Generated**: \`${report.generatedAt}\``);
  lines.push(`- **Commit**: \`${env.gitCommit}\` (branch \`${env.gitBranch}\`, dirty=\`${env.gitDirty}\`)`);
  lines.push(`- **Command**: \`${report.command}\``);
  lines.push(
    `- **Runtime**: Bun \`${env.bunVersion}\`${env.chromiumVersion ? `, Chromium \`${env.chromiumVersion}\`` : ''}`,
  );
  lines.push(
    `- **Host**: \`${env.platform}/${env.arch}\`, ${env.cpuCount}x ${env.cpuModel}, ${(env.totalMemoryBytes / 1024 ** 3).toFixed(1)} GiB RAM`,
  );
  lines.push('');

  for (const layer of report.selection.layers) {
    const layerResults = report.results.filter((result) => result.layer === layer);
    if (layerResults.length === 0) continue;
    lines.push(`## Layer: \`${layer}\``);
    lines.push('');
    lines.push('| Scenario | Tier | Graph | Status | p50 | p95 | per-op p50 | CV | Evidence |');
    lines.push('| --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- |');
    for (const result of layerResults) {
      const timing = result.timing;
      lines.push(
        `| \`${result.id}\` | \`${result.tier}\` | ${result.nodeCount}N/${result.edgeCount}E | ${result.status} | ${formatMs(timing?.p50Ms)} | ${formatMs(timing?.p95Ms)} | ${formatMs(timing?.perOpP50Ms, 3)} | ${formatCv(timing?.cv)} | ${formatEvidenceSummary(result)} |`,
      );
    }
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

export function formatComparisonMarkdown(report: PerfComparisonReport): string {
  const lines: string[] = [];
  lines.push('# NodeBraid Performance Comparison');
  lines.push('');
  lines.push(`- **Base**: \`${report.baseCommit}\` (${report.baseGeneratedAt})`);
  lines.push(`- **Head**: \`${report.headCommit}\` (${report.headGeneratedAt})`);
  lines.push(
    `- **Thresholds**: relative >= ${report.thresholdPct}%, abs >= ${report.minAbsoluteDeltaMs} ms, noise CV > ${(report.noiseCvThreshold * 100).toFixed(0)}%`,
  );
  lines.push(
    `- **Summary**: improved=${report.summary.improved}, regressed=${report.summary.regressed}, unchanged=${report.summary.unchanged}, noisy=${report.summary.noisy}, uncomparable=${report.summary.uncomparable}`,
  );
  if (report.environmentWarnings.length > 0) {
    lines.push('');
    lines.push('> [!WARNING]');
    for (const warning of report.environmentWarnings) {
      lines.push(`> - ${warning}`);
    }
  }
  lines.push('');
  lines.push('| Layer | Tier | Scenario | Base p50 | Head p50 | Delta | Base CV | Head CV | Status | Note |');
  lines.push('| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |');
  for (const entry of report.entries) {
    const delta =
      entry.deltaMs === null || entry.deltaPct === null
        ? '—'
        : `${entry.deltaMs >= 0 ? '+' : ''}${entry.deltaMs.toFixed(2)} ms (${entry.deltaPct >= 0 ? '+' : ''}${entry.deltaPct.toFixed(1)}%)`;
    lines.push(
      `| \`${entry.layer}\` | \`${entry.tier}\` | \`${entry.id}\` | ${formatMs(entry.baseP50Ms)} | ${formatMs(entry.headP50Ms)} | ${delta} | ${formatCv(entry.baseCv)} | ${formatCv(entry.headCv)} | **${entry.status}** | ${entry.note ?? ''} |`,
    );
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}
