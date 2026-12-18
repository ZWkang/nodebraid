import { expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { patchDigest, prepareRun, type RunInput } from '../scripts/local-agent-run';

const cli = resolve('scripts/local-agent.ts');

test('one issue resumes its local ticket frontier without creating child issues', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nodebraid-local-plan-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  const invoke = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
  const json = (name: string, value: unknown) => writeFileSync(join(dir, name), JSON.stringify(value));
  try {
    git('init', '-q', '-b', 'main');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'core.hooksPath=.git/hooks',
      'commit',
      '--allow-empty',
      '-qm',
      'fixture',
    );
    const base = git('rev-parse', 'HEAD');
    json('input.json', {
      run: 'single-spec',
      repository: 'ZWkang/nodebraid',
      source: { kind: 'issue', number: 71 },
      branch: 'feat/issue-71',
      baseRefName: 'main',
      base,
      expectedParent: base,
      request: 'Deliver the approved spec in one PR with local implementation tickets.',
      pending: [],
      plan: [
        { id: 'implement', blockedBy: [], acceptance: 'The approved behavior passes its public seam test.' },
        { id: 'deliver', blockedBy: ['implement'], acceptance: 'The same PR passes delivery acceptance.' },
      ],
    });
    expect(invoke('prepare', 'input.json', 'run').status).toBe(0);
    const prepared = readFileSync(join(dir, 'run/prepared-task.json'), 'utf8');
    json('completed.json', []);
    expect(JSON.parse(invoke('frontier', 'run', 'completed.json').stdout)).toEqual(['implement']);
    json('completed.json', ['implement']);
    expect(JSON.parse(invoke('frontier', 'run', 'completed.json').stdout)).toEqual(['deliver']);
    expect(invoke('prepare', 'input.json', 'run').status).toBe(0);
    expect(JSON.parse(invoke('frontier', 'run', 'completed.json').stdout)).toEqual(['deliver']);
    json('completed.json', ['implement', 'deliver']);
    expect(JSON.parse(invoke('frontier', 'run', 'completed.json').stdout)).toEqual([]);
    json('completed.json', ['deliver']);
    const skippedBlocker = invoke('frontier', 'run', 'completed.json');
    expect(skippedBlocker.status).not.toBe(0);
    expect(skippedBlocker.stdout).toBe('');
    expect(skippedBlocker.stderr).toContain('Completed task has an unfinished blocker.');
    expect(readFileSync(join(dir, 'run/prepared-task.json'), 'utf8')).toBe(prepared);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('a persisted task resumes after a failed real check and never blesses an unrelated head', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nodebraid-local-run-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  const invoke = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
  const json = (name: string, value: unknown) => writeFileSync(join(dir, name), JSON.stringify(value));
  try {
    git('init', '-q');
    git('switch', '-c', 'feat/issue-10');
    writeFileSync(join(dir, '.gitignore'), '.tmp/\n');
    json('package.json', { scripts: { check: 'bun check.ts' } });
    writeFileSync(
      join(dir, 'check.ts'),
      "await Bun.write('.tmp/check-started', 'real check');\nif (await Bun.file('.tmp/fail').exists()) process.exit(1);\n",
    );
    mkdirSync(join(dir, '.agents'));
    writeFileSync(join(dir, '.agents/review.md'), 'Review policy must retain human review.\n');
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
      'fixture',
    );
    const base = git('rev-parse', 'HEAD');
    mkdirSync(join(dir, '.tmp'));
    const input: RunInput = {
      run: 'run-1',
      repository: 'ZWkang/nodebraid',
      source: { kind: 'issue', number: 10 },
      branch: 'feat/issue-10',
      baseRefName: 'main',
      base,
      expectedParent: base,
      request: 'approved-scope',
      pending: [],
      plan: [{ id: 'fix', blockedBy: [], acceptance: 'Public regression red then green' }],
    };
    json('.tmp/input.json', input);
    json('.tmp/unbound.json', { ...input, baseRefName: undefined });
    expect(invoke('prepare', '.tmp/unbound.json', '.tmp/unbound-run').stderr).toContain('baseRefName');
    json('.tmp/no-parent.json', { ...input, expectedParent: undefined });
    expect(invoke('prepare', '.tmp/no-parent.json', '.tmp/no-parent-run').stderr).toContain('expectedParent');
    expect(invoke('prepare', '.tmp/input.json', '.tmp/run').status).toBe(0);
    expect(invoke('prepare', '.tmp/input.json', '.tmp/run').status).toBe(0);
    json('.tmp/input.json', { ...input, request: 'different' });
    expect(invoke('prepare', '.tmp/input.json', '.tmp/run').status).not.toBe(0);
    mkdirSync(join(dir, 'docs'));
    git('mv', '.agents/review.md', 'docs/renamed policy.md');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'core.hooksPath=.git/hooks',
      'commit',
      '-qm',
      'move policy',
    );
    const head = git('rev-parse', 'HEAD'),
      tree = git('rev-parse', 'HEAD^{tree}');
    const patch = patchDigest(base, head, { cwd: dir });
    const reviews = {
      standards: { head, tree, patch, verdict: 'passed', report: 'Standards fixture review' },
      spec: { head, tree, patch, verdict: 'passed', report: 'Spec fixture review' },
    };
    json('.tmp/reviews.json', reviews);
    json('.tmp/decisions.json', []);
    const { expectedParent: _parent, ...legacyInput } = input;
    mkdirSync(join(dir, '.tmp/legacy-run'));
    json('.tmp/legacy-run/prepared-task.json', prepareRun(legacyInput));
    const legacyText = readFileSync(join(dir, '.tmp/legacy-run/prepared-task.json'), 'utf8');
    expect(invoke('verify', '.tmp/legacy-run', '.tmp/reviews.json', '.tmp/decisions.json').stderr).toContain(
      'expectedParent',
    );
    expect(invoke('publication', '.tmp/legacy-run', '.tmp/not-a-commit.json').stderr).toContain('expectedParent');
    expect(existsSync(join(dir, '.tmp/legacy-run/verification.json'))).toBe(false);
    expect(readFileSync(join(dir, '.tmp/legacy-run/prepared-task.json'), 'utf8')).toBe(legacyText);
    expect(invoke('verify', '.tmp/run', '.tmp/reviews.json', '.tmp/decisions.json').stderr).toContain(
      'Risk assessment',
    );
    expect(existsSync(join(dir, '.tmp/check-started'))).toBe(false);
    const risk = {
      level: 'low',
      rationale: 'The fixture declares a localized documentation change.',
      evidence: 'Both paths in the rename were reviewed.',
      rollback: 'Revert the rename commit.',
    };
    const classified = { standards: { ...reviews.standards, risk }, spec: { ...reviews.spec, risk } };
    json('.tmp/reviews.json', { ...classified, spec: { ...classified.spec, risk: { ...risk, rollback: '' } } });
    expect(invoke('verify', '.tmp/run', '.tmp/reviews.json', '.tmp/decisions.json').stderr).toContain(
      'Risk assessment',
    );
    expect(existsSync(join(dir, '.tmp/check-started'))).toBe(false);
    json('.tmp/reviews.json', classified);
    writeFileSync(join(dir, '.tmp/fail'), 'real child process exits nonzero');
    expect(invoke('verify', '.tmp/run', '.tmp/reviews.json', '.tmp/decisions.json').status).not.toBe(0);
    expect(JSON.parse(readFileSync(join(dir, '.tmp/run/verification.json'), 'utf8')).checks.exitCode).toBe(1);
    rmSync(join(dir, '.tmp/fail'));
    expect(invoke('verify', '.tmp/run', '.tmp/reviews.json', '.tmp/decisions.json').status).toBe(0);
    const verification = JSON.parse(readFileSync(join(dir, '.tmp/run/verification.json'), 'utf8'));
    expect(verification.changedFiles).toEqual(['.agents/review.md', 'docs/renamed policy.md']);
    expect(existsSync(join(dir, '.tmp/check-started'))).toBe(true);
    json('.tmp/remote.json', {
      sha: 'b'.repeat(40),
      tree: { sha: tree },
      parents: [{ sha: 'c'.repeat(40) }, { sha: base }],
    });
    expect(invoke('publication', '.tmp/run', '.tmp/remote.json').status).not.toBe(0);
    json('.tmp/remote.json', { sha: 'b'.repeat(40), tree: { sha: tree }, parents: [{ sha: base }] });
    json('.tmp/run/verification.json', { ...verification, changedFiles: ['docs/renamed policy.md'] });
    expect(invoke('publication', '.tmp/run', '.tmp/remote.json').stderr).toContain('source changed');
    json('.tmp/run/verification.json', verification);
    expect(invoke('publication', '.tmp/run', '.tmp/remote.json').status).toBe(0);
    json('.tmp/snapshot.json', {
      number: 11,
      title: '[local-agent] fixture',
      state: 'OPEN',
      isDraft: false,
      headRefName: 'feat/issue-10',
      headRefOid: 'b'.repeat(40),
      headRepository: { nameWithOwner: 'ZWkang/nodebraid' },
      baseRefName: 'main',
      baseRefOid: base,
      mergeable: 'MERGEABLE',
      mergeStateStatus: 'CLEAN',
      reviewDecision: '',
      feedback: [],
      threads: [],
      statusCheckRollup: [
        { name: 'checks', workflowName: 'Checks', headSha: 'b'.repeat(40), status: 'COMPLETED', conclusion: 'SUCCESS' },
      ],
    });
    expect(JSON.parse(invoke('evaluate', '.tmp/run', '.tmp/snapshot.json').stdout).status).toBe('waiting-evidence');
    json('.tmp/receipt.json', {
      head: 'b'.repeat(40),
      evidenceCommit: 'e'.repeat(40),
      url: 'https://github.com/ZWkang/nodebraid/pull/11',
      body: `pr-11/${'b'.repeat(40)}/review/report.md`,
    });
    expect(JSON.parse(invoke('evaluate', '.tmp/run', '.tmp/snapshot.json', '.tmp/receipt.json').stdout)).toMatchObject({
      status: 'ready',
      risk: { level: 'high', route: 'full-human' },
      autoMergeCandidate: false,
    });
    const newer = JSON.parse(readFileSync(join(dir, '.tmp/snapshot.json'), 'utf8'));
    json('.tmp/snapshot.json', { ...newer, baseRefName: 'feat/issue-9' });
    expect(JSON.parse(invoke('evaluate', '.tmp/run', '.tmp/snapshot.json').stdout).status).toBe('waiting-verification');
    newer.headRefOid = 'c'.repeat(40);
    newer.statusCheckRollup[0].headSha = newer.headRefOid;
    json('.tmp/snapshot.json', newer);
    expect(JSON.parse(invoke('evaluate', '.tmp/run', '.tmp/snapshot.json').stdout).status).toBe('waiting-verification');
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('inspect and preview produce identical patch digests regardless of git diff config and env', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nodebraid-patch-digest-'));
  const previewScript = resolve('scripts/collect-preview.ts');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  const commit = (message: string) => {
    git('add', '.');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'core.hooksPath=/dev/null',
      'commit',
      '-qm',
      message,
    );
    return git('rev-parse', 'HEAD');
  };
  try {
    git('init', '-q');
    writeFileSync(join(dir, '.gitignore'), '.tmp/\n');
    mkdirSync(join(dir, 'sub'));
    // Multi-hunk file with blank lines and repeated braces to exercise context,
    // interHunkContext, suppressBlankEmpty, indentHeuristic, and algorithm=histogram.
    writeFileSync(
      join(dir, 'notes.md'),
      [
        'header',
        '',
        'function a() {',
        '  return 1;',
        '}',
        '',
        'keep 1',
        'keep 2',
        'keep 3',
        'keep 4',
        'keep 5',
        'keep 6',
        'keep 7',
        'keep 8',
        '',
        'tail line',
        '',
      ].join('\n'),
    );
    writeFileSync(join(dir, 'sub/moved.md'), 'shared content line 1\nshared content line 2\nshared content line 3\n');
    const base = commit('initial');

    writeFileSync(
      join(dir, 'notes.md'),
      [
        'header',
        '',
        'function a() {',
        '  return 1;',
        '}',
        '',
        'function b() {',
        '  return 2;',
        '}',
        '',
        'keep 1',
        'keep 2',
        'keep 3',
        'keep 4',
        'keep 5',
        'keep 6',
        'keep 7',
        'keep 8',
        '',
        'tail line changed',
        '',
      ].join('\n'),
    );
    git('mv', 'sub/moved.md', 'sub/renamed.md');
    writeFileSync(join(dir, '中文.md'), 'non-ascii filename\n');
    // Binary payload exercises core.compression / core.looseCompression isolation.
    writeFileSync(
      join(dir, 'asset.bin'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, ...new Array(256).fill(0x41), 0xff]),
    );
    const head = commit('update notes, rename, and add binary asset');

    mkdirSync(join(dir, '.tmp'));
    writeFileSync(
      join(dir, '.tmp/input.json'),
      JSON.stringify({
        run: 'patch-digest-fixture',
        repository: 'ZWkang/nodebraid',
        source: { kind: 'issue', number: 237 },
        branch: 'feat/issue-237',
        baseRefName: 'main',
        base,
        expectedParent: base,
        request: 'deterministic patch digest fixture',
        pending: [],
        plan: [{ id: 'fix', blockedBy: [], acceptance: 'deterministic patch digest' }],
      }),
    );
    expect(spawnSync(process.execPath, [cli, 'prepare', '.tmp/input.json', '.tmp/run'], { cwd: dir }).status).toBe(0);

    // Isolate host Git config/env for the baseline so developer ~/.gitconfig cannot mask a regression.
    const cleanEnv: NodeJS.ProcessEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_ATTR_NOSYSTEM: '1',
    };
    delete cleanEnv.GIT_DIFF_OPTS;
    delete cleanEnv.GIT_ATTR_SOURCE;
    delete cleanEnv.GIT_EXTERNAL_DIFF;

    const inspectDefault = spawnSync(process.execPath, [cli, 'inspect', '.tmp/run'], {
      cwd: dir,
      env: cleanEnv,
      encoding: 'utf8',
    });
    expect(inspectDefault.status).toBe(0);
    const defaultPatch = JSON.parse(inspectDefault.stdout).patch;

    const previewDefault = spawnSync(
      process.execPath,
      [previewScript, '--base', base, '--out', join(dir, '.tmp/preview-default')],
      { cwd: dir, env: cleanEnv, encoding: 'utf8' },
    );
    expect(previewDefault.status).toBe(0);
    const defaultPreviewPatch = JSON.parse(readFileSync(join(dir, '.tmp/preview-default/preview.json'), 'utf8')).source
      .patch;
    expect(defaultPreviewPatch).toBe(defaultPatch);

    // Override host/repo Git diff configuration & env vars that vary across clones and users.
    const orderFile = join(dir, '.tmp/orderfile');
    writeFileSync(orderFile, '中文.md\nsub/*\nnotes.md\n');
    const attributesFile = join(dir, '.tmp/attributes');
    writeFileSync(attributesFile, '*.md diff=custom\n');

    git('config', 'core.abbrev', '12');
    git('config', 'core.attributesFile', attributesFile);
    git('config', 'core.compression', '9');
    git('config', 'core.looseCompression', '9');
    git('config', 'core.quotepath', 'false');
    git('config', 'diff.algorithm', 'histogram');
    git('config', 'diff.context', '1');
    git('config', 'diff.external', 'false');
    git('config', 'diff.indentHeuristic', 'false');
    git('config', 'diff.interHunkContext', '5');
    git('config', 'diff.mnemonicPrefix', 'true');
    git('config', 'diff.noprefix', 'true');
    git('config', 'diff.orderFile', orderFile);
    git('config', 'diff.relative', 'true');
    git('config', 'diff.renames', 'copies');
    git('config', 'diff.suppressBlankEmpty', 'true');
    git('config', 'diff.custom.textconv', 'tr a-z A-Z');
    git('config', 'color.diff', 'always');
    git('config', 'color.ui', 'always');

    const hostileEnv = {
      ...process.env,
      GIT_DIFF_OPTS: '-u1',
      GIT_EXTERNAL_DIFF: 'false',
      GIT_ATTR_SOURCE: base,
    };

    // Confirm bare `git diff --binary` breaks/diverges under the hostile config & env.
    const rawDiff = spawnSync('git', ['diff', '--binary', base, head], { cwd: dir, env: hostileEnv });
    expect(rawDiff.status).not.toBe(0);

    // Confirm canonical patchDigest works identically from both repo root and a subdirectory,
    // and ignores even an invalid GIT_ATTR_SOURCE that would otherwise abort git diff.
    expect(patchDigest(base, head, { cwd: dir, env: hostileEnv })).toBe(defaultPatch);
    expect(patchDigest(base, head, { cwd: join(dir, 'sub'), env: hostileEnv })).toBe(defaultPatch);
    expect(
      patchDigest(base, head, {
        cwd: dir,
        env: { ...hostileEnv, GIT_ATTR_SOURCE: 'refs/heads/nonexistent-attr-source' },
      }),
    ).toBe(defaultPatch);

    const inspectCustom = spawnSync(process.execPath, [cli, 'inspect', '.tmp/run'], {
      cwd: dir,
      env: hostileEnv,
      encoding: 'utf8',
    });
    expect(inspectCustom.status).toBe(0);
    expect(JSON.parse(inspectCustom.stdout).patch).toBe(defaultPatch);

    const previewCustom = spawnSync(
      process.execPath,
      [previewScript, '--base', base, '--out', join(dir, '.tmp/preview-custom')],
      { cwd: dir, env: hostileEnv, encoding: 'utf8' },
    );
    expect(previewCustom.status).toBe(0);
    const customPreviewPatch = JSON.parse(readFileSync(join(dir, '.tmp/preview-custom/preview.json'), 'utf8')).source
      .patch;
    expect(customPreviewPatch).toBe(defaultPatch);
    expect(JSON.parse(inspectCustom.stdout).head).toBe(head);

    // Confirm diffs exceeding execFileSync's default 1 MiB maxBuffer hash cleanly without ENOBUFS.
    writeFileSync(join(dir, 'large.txt'), `${'x'.repeat(120)}\n`.repeat(10_000));
    const largeHead = commit('add large diff over 1 MiB');
    expect(patchDigest(head, largeHead, { cwd: dir, env: hostileEnv })).toMatch(/^[a-f0-9]{64}$/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
