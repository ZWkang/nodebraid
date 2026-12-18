import { expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';

test('the discovery command preserves unfinished work and failed investigations across processes', () => {
  const directory = mkdtempSync(join(tmpdir(), 'nodebraid-discovery-'));
  const cli = resolve('scripts/discovery.ts');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim();
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: directory, encoding: 'utf8' });
  try {
    git('init', '-q');
    mkdirSync(join(directory, 'packages/kernel'), { recursive: true });
    mkdirSync(join(directory, '.tmp'));
    writeFileSync(join(directory, '.gitignore'), '.tmp/\n');
    writeFileSync(join(directory, 'packages/kernel/index.ts'), 'export const kernel = 1;\n');
    git('add', '.');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'core.hooksPath=.git/hooks',
      'commit',
      '-qm',
      'baseline',
    );
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    expect(run('init', '.tmp/queue.json').status).toBe(0);
    const queue = JSON.parse(run('sync', '.tmp/queue.json').stdout);
    expect(queue.pending).toContain('packages/kernel');
    const report = {
      seam: 'packages/kernel',
      head: git('rev-parse', 'HEAD'),
      evidence: 'Public Kernel test failed',
      remaining: [],
      commands: [{ command: 'bun test', exitCode: 1 }],
    };
    writeFileSync(join(directory, '.tmp/report.json'), JSON.stringify(report));
    expect(run('finish', '.tmp/queue.json', '.tmp/report.json').status).not.toBe(0);
    expect(JSON.parse(run('sync', '.tmp/queue.json').stdout).pending).toContain('packages/kernel');
    writeFileSync(
      join(directory, '.tmp/report.json'),
      JSON.stringify({ ...report, evidence: '', commands: [{ command: 'bun test', exitCode: 0 }] }),
    );
    expect(run('finish', '.tmp/queue.json', '.tmp/report.json').status).not.toBe(0);
    expect(JSON.parse(run('sync', '.tmp/queue.json').stdout).pending).toContain('packages/kernel');
    writeFileSync(
      join(directory, '.tmp/report.json'),
      JSON.stringify({
        ...report,
        evidence: 'Public Kernel test passed',
        commands: [{ command: 'bun test', exitCode: 0 }],
      }),
    );
    expect(run('finish', '.tmp/queue.json', '.tmp/report.json').status).toBe(0);
    expect(JSON.parse(run('sync', '.tmp/queue.json').stdout).pending).not.toContain('packages/kernel');
    expect(
      JSON.parse(readFileSync(join(directory, '.tmp/queue.json'), 'utf8')).seams.find(
        (s: { name: string }) => s.name === 'packages/kernel',
      ).checkedHead,
    ).toBe(report.head);
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test('discovery sync tracks both sides of cross-seam renames and unquoted non-ASCII paths', () => {
  const directory = mkdtempSync(join(tmpdir(), 'nodebraid-discovery-paths-'));
  const cli = resolve('scripts/discovery.ts');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim();
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: directory, encoding: 'utf8' });
  const commit = (message: string) => {
    git('add', '-A');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'core.hooksPath=.git/hooks',
      'commit',
      '-qm',
      message,
    );
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  };
  try {
    git('init', '-q');
    git('config', 'core.quotepath', 'true');
    git('config', 'diff.renames', 'true');
    mkdirSync(join(directory, 'packages/a'), { recursive: true });
    mkdirSync(join(directory, 'packages/b'), { recursive: true });
    mkdirSync(join(directory, 'packages/c'), { recursive: true });
    mkdirSync(join(directory, '.tmp'));
    writeFileSync(join(directory, '.gitignore'), '.tmp/\n');
    writeFileSync(join(directory, 'packages/a/keep.ts'), 'export const keepA = 1;\n');
    writeFileSync(join(directory, 'packages/a/moved.ts'), 'export const a = 1;\n');
    writeFileSync(join(directory, 'packages/b/keep.ts'), 'export const b = 1;\n');
    writeFileSync(join(directory, 'packages/c/初始化.ts'), 'export const initC = 1;\n');
    commit('baseline');

    const head1 = git('rev-parse', 'HEAD');
    const init = run('init', '.tmp/queue.json');
    expect(init.status).toBe(0);
    expect(JSON.parse(init.stdout).pending).toEqual(['packages/a', 'packages/b', 'packages/c', 'workflow']);
    for (const seam of ['packages/a', 'packages/b', 'packages/c', 'workflow']) {
      writeFileSync(
        join(directory, '.tmp/report.json'),
        JSON.stringify({
          seam,
          head: head1,
          evidence: 'ok',
          remaining: [],
          commands: [{ command: 'bun test', exitCode: 0 }],
        }),
      );
      expect(run('finish', '.tmp/queue.json', '.tmp/report.json').status).toBe(0);
    }

    git('mv', 'packages/a/moved.ts', 'packages/b/moved.ts');
    commit('cross-seam rename');
    const afterRename = JSON.parse(run('sync', '.tmp/queue.json').stdout);
    expect(afterRename.pending).toEqual(['packages/a', 'packages/b']);

    const head2 = git('rev-parse', 'HEAD');
    for (const seam of afterRename.pending as string[]) {
      writeFileSync(
        join(directory, '.tmp/report.json'),
        JSON.stringify({
          seam,
          head: head2,
          evidence: 'ok',
          remaining: [],
          commands: [{ command: 'bun test', exitCode: 0 }],
        }),
      );
      expect(run('finish', '.tmp/queue.json', '.tmp/report.json').status).toBe(0);
    }

    writeFileSync(join(directory, 'packages/a/测试.ts'), 'export const c = 3;\n');
    commit('non-ascii path');
    const afterNonAscii = JSON.parse(run('sync', '.tmp/queue.json').stdout);
    expect(afterNonAscii.pending).toEqual(['packages/a']);
  } finally {
    rmSync(directory, { recursive: true });
  }
});
