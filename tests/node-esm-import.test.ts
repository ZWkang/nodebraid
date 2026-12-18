import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

interface PackageManifest {
  name?: string;
  private?: boolean;
  exports?: {
    '.'?: string | { import?: string; default?: string };
  };
}

interface PackageTarget {
  name: string;
  entryPath: string;
}

interface ImportReport {
  loaded: { name: string; exportCount: number }[];
  failures: { name: string; code?: string; message: string }[];
}

const repoRoot = resolve(import.meta.dir, '..');

function listPublicPackageEntries(): PackageTarget[] {
  const manifestPaths = [...new Bun.Glob('packages/*/package.json').scanSync({ cwd: repoRoot })].sort();
  const targets: PackageTarget[] = [];
  for (const relativeManifest of manifestPaths) {
    const manifestPath = resolve(repoRoot, relativeManifest);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as PackageManifest;
    if (manifest.private || !manifest.name?.startsWith('@nodebraid/')) continue;
    const dotExport = manifest.exports?.['.'];
    const relativeEntry =
      typeof dotExport === 'string' ? dotExport : (dotExport?.import ?? dotExport?.default ?? './dist/index.js');
    targets.push({
      name: manifest.name,
      entryPath: resolve(dirname(manifestPath), relativeEntry),
    });
  }
  return targets;
}

const nodeImportRunner = `
import { pathToFileURL } from 'node:url';

const targets = JSON.parse(process.argv[1]);
const loaded = [];
const failures = [];

for (const target of targets) {
  try {
    const mod = await import(pathToFileURL(target.entryPath).href);
    const exportNames = Object.keys(mod);
    if (exportNames.length === 0) {
      failures.push({ name: target.name, message: 'Module imported with zero runtime exports.' });
    } else {
      loaded.push({ name: target.name, exportCount: exportNames.length });
    }
  } catch (error) {
    const err = error;
    failures.push({
      name: target.name,
      code: typeof err?.code === 'string' ? err.code : undefined,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

console.log(JSON.stringify({ loaded, failures }));
if (failures.length > 0) process.exit(1);
`;

test('native Node.js ESM imports every public @nodebraid/* package dist entry with non-empty exports', () => {
  const targets = listPublicPackageEntries();
  expect(targets.length).toBeGreaterThan(0);

  const missingEntries = targets.filter((target) => !existsSync(target.entryPath)).map((target) => target.entryPath);
  expect(missingEntries).toEqual([]);

  const result = spawnSync('node', ['--input-type=module', '-e', nodeImportRunner, JSON.stringify(targets)], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  if (!result.stdout.trim()) {
    throw new Error(`node exited with status ${result.status} without JSON output:\n${result.stderr}`);
  }

  const report = JSON.parse(result.stdout.trim()) as ImportReport;
  expect(report.failures).toEqual([]);
  expect(result.status).toBe(0);
  expect(report.loaded.length).toBe(targets.length);
  for (const item of report.loaded) {
    expect(item.exportCount).toBeGreaterThan(0);
  }
});
