import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
  checkAgentWorkflows,
  checkRepoLocalGitIdentity,
  parseWorkflowCheckArgs,
  resolveAgentStateDir,
  resolveWorkflowExecutor,
  type CommandResult,
  type RunCommand,
} from '../scripts/check-agent-workflows';

const scriptPath = resolve('scripts/check-agent-workflows.ts');

function createWorkflowRepoFixture(options: { gitIdentity?: boolean } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'nodebraid-workflow-check-'));
  for (const entry of ['AGENTS.md', 'CONTEXT.md', '.agents', 'docs/agents', 'scripts', '.github/workflows']) {
    const target = join(dir, entry);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(resolve(entry), target, { recursive: true });
  }
  if (options.gitIdentity) {
    mkdirSync(join(dir, '.git'), { recursive: true });
    writeFileSync(
      join(dir, '.git/config'),
      '[core]\n\trepositoryformatversion = 0\n[user]\n\tname = Public Author\n\temail = public@example.com\n',
    );
  }
  return dir;
}

function createStubBin(stubs: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'nodebraid-workflow-bin-'));
  for (const [name, body] of Object.entries(stubs)) {
    const target = join(dir, name);
    writeFileSync(target, `#!/bin/sh\n${body}\n`);
    chmodSync(target, 0o755);
  }
  return dir;
}

test('resolveAgentStateDir honors NODEBRAID_AGENT_STATE_DIR, then CODEX_HOME, then ~/.codex fallback', () => {
  expect(
    resolveAgentStateDir({
      NODEBRAID_AGENT_STATE_DIR: '/tmp/custom-nodebraid-state',
      CODEX_HOME: '/tmp/ignored-codex',
      HOME: '/tmp/ignored-home',
    }),
  ).toBe(resolve('/tmp/custom-nodebraid-state'));

  expect(
    resolveAgentStateDir({
      NODEBRAID_AGENT_STATE_DIR: '   ',
      CODEX_HOME: '/tmp/custom-codex',
      HOME: '/tmp/ignored-home',
    }),
  ).toBe(join(resolve('/tmp/custom-codex'), 'local-workflows', 'nodebraid'));

  expect(resolveAgentStateDir({ HOME: '/tmp/sample-home' })).toBe(
    join(resolve('/tmp/sample-home'), '.codex', 'local-workflows', 'nodebraid'),
  );

  expect(resolveAgentStateDir({ CODEX_HOME: '   ', HOME: '/tmp/sample-home' })).toBe(
    join(resolve('/tmp/sample-home'), '.codex', 'local-workflows', 'nodebraid'),
  );

  expect(resolveAgentStateDir({ HOME: '', CODEX_HOME: '   ', USERPROFILE: '/tmp/win-home' })).toBe(
    join(resolve('/tmp/win-home'), '.codex', 'local-workflows', 'nodebraid'),
  );

  expect(resolveAgentStateDir({})).toBe(join(resolve(homedir()), '.codex', 'local-workflows', 'nodebraid'));
});

test('parseWorkflowCheckArgs parses valid flags and rejects invalid executor or flag combinations', () => {
  expect(parseWorkflowCheckArgs([])).toEqual({ local: false });
  expect(parseWorkflowCheckArgs(['--local'])).toEqual({ local: true });
  expect(parseWorkflowCheckArgs(['--local', '--executor', 'codex'])).toEqual({ local: true, executor: 'codex' });
  expect(parseWorkflowCheckArgs(['--local', '--executor=antigravity'])).toEqual({
    local: true,
    executor: 'antigravity',
  });
  expect(parseWorkflowCheckArgs(['--executor', 'local', '--local'])).toEqual({ local: true, executor: 'local' });

  expect(() => parseWorkflowCheckArgs(['--executor', 'codex'])).toThrow('--local');
  expect(() => parseWorkflowCheckArgs(['--local', '--executor'])).toThrow('Missing value');
  expect(() => parseWorkflowCheckArgs(['--local', '--executor='])).toThrow('Invalid --executor');
  expect(() => parseWorkflowCheckArgs(['--local', '--executor', 'hosted'])).toThrow('Invalid --executor');
  expect(() => parseWorkflowCheckArgs(['--local', '--executor', 'codex', '--executor', 'local'])).toThrow('Duplicate');
  expect(() => parseWorkflowCheckArgs(['--unknown'])).toThrow('Unknown argument');
});

test('resolveWorkflowExecutor prefers explicit value, else detects CODEX_THREAD_ID, else defaults to local', () => {
  expect(resolveWorkflowExecutor(undefined, {})).toBe('local');
  expect(resolveWorkflowExecutor(undefined, { CODEX_THREAD_ID: '   ' })).toBe('local');
  expect(resolveWorkflowExecutor(undefined, { CODEX_THREAD_ID: 'thread-123' })).toBe('codex');
  expect(resolveWorkflowExecutor('antigravity', { CODEX_THREAD_ID: 'thread-123' })).toBe('antigravity');
  expect(resolveWorkflowExecutor('local', { CODEX_THREAD_ID: 'thread-123' })).toBe('local');
  expect(resolveWorkflowExecutor('codex', {})).toBe('codex');
  expect(() => resolveWorkflowExecutor('invalid', {})).toThrow('Invalid --executor');
});

test('checkAgentWorkflows rejects executor override when local mode is disabled', async () => {
  await expect(checkAgentWorkflows({ rootDir: resolve('.'), local: false, executor: 'codex' })).rejects.toThrow(
    '--local',
  );
});

test('repo check passes on the repository without local auth and rejects missing files or hosted API workflows', async () => {
  const calls: string[] = [];
  const runCommand: RunCommand = (command, args) => {
    calls.push(`${command} ${args.join(' ')}`);
    return { status: 1, stdout: '', stderr: '' };
  };

  await expect(
    checkAgentWorkflows({
      rootDir: resolve('.'),
      local: false,
      env: { OPENAI_API_KEY: 'sk-ignored-in-ci-check' },
      runCommand,
    }),
  ).resolves.toEqual({ mode: 'repo' });
  await expect(
    checkAgentWorkflows({
      rootDir: resolve('.'),
      local: false,
      env: {},
      runCommand,
    }),
  ).resolves.toEqual({ mode: 'repo' });
  expect(calls).toEqual([]);

  const missingDir = createWorkflowRepoFixture();
  try {
    rmSync(join(missingDir, '.agents/workflows/local-agent.md'));
    await expect(checkAgentWorkflows({ rootDir: missingDir, runCommand })).rejects.toThrow(
      'Missing local workflow source: .agents/workflows/local-agent.md',
    );
  } finally {
    rmSync(missingDir, { recursive: true });
  }

  const benignSubdir = createWorkflowRepoFixture();
  try {
    mkdirSync(join(benignSubdir, '.github/workflows/nested.yml'), { recursive: true });
    await expect(checkAgentWorkflows({ rootDir: benignSubdir, runCommand })).resolves.toEqual({ mode: 'repo' });
  } finally {
    rmSync(benignSubdir, { recursive: true });
  }

  for (const [fileName, snippet] of [
    ['hosted-agent.yml', 'env:\n  CODEX_API_KEY: ${{ secrets.CODEX_API_KEY }}\n'],
    ['hosted-agent.yaml', 'env:\n  OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}\n'],
    ['hosted-agent.md', 'uses: github/gh-aw@v1\n'],
    ['.hosted-lock.yml', 'path: .github/workflows/pr-feedback.lock.yml\n'],
  ] as const) {
    const hostedDir = createWorkflowRepoFixture();
    try {
      writeFileSync(join(hostedDir, '.github/workflows', fileName), snippet);
      await expect(checkAgentWorkflows({ rootDir: hostedDir, runCommand })).rejects.toThrow(
        `Hosted API execution remains in .github/workflows/${fileName}`,
      );
    } finally {
      rmSync(hostedDir, { recursive: true });
    }
  }
});

test('local check rejects CODEX_API_KEY and OPENAI_API_KEY before invoking any CLI', async () => {
  const calls: string[] = [];
  const runCommand: RunCommand = (command, args) => {
    calls.push(`${command} ${args.join(' ')}`);
    return { status: 0, stdout: '', stderr: '' };
  };

  for (const env of [{ CODEX_API_KEY: 'sk-codex' }, { OPENAI_API_KEY: 'sk-openai' }]) {
    await expect(checkAgentWorkflows({ rootDir: resolve('.'), local: true, env, runCommand })).rejects.toThrow(
      'API-key',
    );
  }
  expect(calls).toEqual([]);
});

test('default local and antigravity modes verify gh auth status without requiring codex', async () => {
  const repoDir = createWorkflowRepoFixture({ gitIdentity: true });
  const calls: string[] = [];
  const runCommand: RunCommand = (command, args): CommandResult => {
    calls.push(`${command} ${args.join(' ')}`);
    if (command === 'gh') return { status: 0, stdout: 'Logged in to github.com', stderr: '' };
    return { status: null, stdout: '', stderr: '', error: new Error('spawnSync codex ENOENT') };
  };

  try {
    await expect(
      checkAgentWorkflows({ rootDir: repoDir, local: true, env: { HOME: '/tmp/home' }, runCommand }),
    ).resolves.toEqual({
      mode: 'local',
      executor: 'local',
      stateDir: join(resolve('/tmp/home'), '.codex', 'local-workflows', 'nodebraid'),
    });

    await expect(
      checkAgentWorkflows({
        rootDir: repoDir,
        local: true,
        executor: 'antigravity',
        env: { CODEX_THREAD_ID: 'thread-ignored', NODEBRAID_AGENT_STATE_DIR: '/tmp/ag-state' },
        runCommand,
      }),
    ).resolves.toEqual({
      mode: 'local',
      executor: 'antigravity',
      stateDir: resolve('/tmp/ag-state'),
    });

    expect(calls).toEqual(['gh auth status', 'gh auth status']);

    const unauthGh: RunCommand = () => ({ status: 1, stdout: '', stderr: 'not logged in' });
    await expect(checkAgentWorkflows({ rootDir: repoDir, local: true, env: {}, runCommand: unauthGh })).rejects.toThrow(
      'GitHub CLI is not authenticated',
    );

    const missingGh: RunCommand = () => ({
      status: null,
      stdout: '',
      stderr: '',
      error: new Error('spawnSync gh ENOENT'),
    });
    await expect(
      checkAgentWorkflows({ rootDir: repoDir, local: true, env: {}, runCommand: missingGh }),
    ).rejects.toThrow('ENOENT');
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test('codex mode (explicit or via CODEX_THREAD_ID) verifies codex login status', async () => {
  const repoDir = createWorkflowRepoFixture({ gitIdentity: true });
  const calls: string[] = [];
  const authenticatedCodex: RunCommand = (command, args) => {
    calls.push(`${command} ${args.join(' ')}`);
    if (command === 'codex') return { status: 0, stdout: 'Logged in using ChatGPT\n', stderr: '' };
    return { status: 1, stdout: '', stderr: 'gh not authenticated' };
  };

  try {
    await expect(
      checkAgentWorkflows({
        rootDir: repoDir,
        local: true,
        executor: 'codex',
        env: {},
        runCommand: authenticatedCodex,
      }),
    ).resolves.toMatchObject({ mode: 'local', executor: 'codex' });

    await expect(
      checkAgentWorkflows({
        rootDir: repoDir,
        local: true,
        env: { CODEX_THREAD_ID: 'thread-42' },
        runCommand: authenticatedCodex,
      }),
    ).resolves.toMatchObject({ mode: 'local', executor: 'codex' });

    expect(calls).toEqual(['codex login status', 'codex login status']);

    const apiKeyCodex: RunCommand = () => ({ status: 0, stdout: 'Logged in using API key\n', stderr: '' });
    await expect(
      checkAgentWorkflows({
        rootDir: repoDir,
        local: true,
        executor: 'codex',
        env: {},
        runCommand: apiKeyCodex,
      }),
    ).rejects.toThrow('Local Codex is not authenticated with ChatGPT');

    const failedCodex: RunCommand = () => ({ status: 1, stdout: '', stderr: 'not logged in' });
    await expect(
      checkAgentWorkflows({
        rootDir: repoDir,
        local: true,
        env: { CODEX_THREAD_ID: 'thread-42' },
        runCommand: failedCodex,
      }),
    ).rejects.toThrow('Local Codex is not authenticated with ChatGPT');
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test('CLI supports default local check without codex, explicit codex check, and never leaks auth tokens', () => {
  const repoDir = createWorkflowRepoFixture();
  const ghOnlyBin = createStubBin({
    gh: 'echo "Logged in to github.com"; echo "Token: gho_SUPER_SECRET_TOKEN_VALUE" >&2; exit 0',
  });
  const unauthGhBin = createStubBin({
    gh: 'echo "Token: gho_LEAKED_ON_FAILURE" >&2; exit 1',
  });
  const codexBin = createStubBin({
    codex: 'echo "Logged in using ChatGPT"; exit 0',
  });
  const codexUnauthBin = createStubBin({
    codex: 'echo "Not logged in" >&2; exit 1',
  });

  try {
    const repoCheck = spawnSync(process.execPath, [scriptPath], {
      cwd: repoDir,
      encoding: 'utf8',
      env: { PATH: '' },
    });
    expect(repoCheck.status).toBe(0);

    const localDefault = spawnSync(process.execPath, [scriptPath, '--local'], {
      cwd: repoDir,
      encoding: 'utf8',
      env: { PATH: ghOnlyBin, HOME: repoDir, NODEBRAID_AGENT_STATE_DIR: join(repoDir, 'state') },
    });
    expect(localDefault.status).toBe(0);
    expect(`${localDefault.stdout}${localDefault.stderr}`).not.toContain('gho_SUPER_SECRET_TOKEN_VALUE');

    const localUnauth = spawnSync(process.execPath, [scriptPath, '--local'], {
      cwd: repoDir,
      encoding: 'utf8',
      env: { PATH: unauthGhBin, HOME: repoDir },
    });
    expect(localUnauth.status).not.toBe(0);
    expect(`${localUnauth.stdout}${localUnauth.stderr}`).not.toContain('gho_LEAKED_ON_FAILURE');

    const localApiKey = spawnSync(process.execPath, [scriptPath, '--local'], {
      cwd: repoDir,
      encoding: 'utf8',
      env: { PATH: ghOnlyBin, HOME: repoDir, OPENAI_API_KEY: 'sk-test' },
    });
    expect(localApiKey.status).not.toBe(0);

    const explicitCodexPass = spawnSync(process.execPath, [scriptPath, '--local', '--executor', 'codex'], {
      cwd: repoDir,
      encoding: 'utf8',
      env: { PATH: codexBin, HOME: repoDir },
    });
    expect(explicitCodexPass.status).toBe(0);

    const detectedCodexFail = spawnSync(process.execPath, [scriptPath, '--local'], {
      cwd: repoDir,
      encoding: 'utf8',
      env: { PATH: codexUnauthBin, HOME: repoDir, CODEX_THREAD_ID: 'thread-99' },
    });
    expect(detectedCodexFail.status).not.toBe(0);

    const invalidExecutor = spawnSync(process.execPath, [scriptPath, '--local', '--executor=invalid'], {
      cwd: repoDir,
      encoding: 'utf8',
      env: { PATH: ghOnlyBin, HOME: repoDir },
    });
    expect(invalidExecutor.status).not.toBe(0);
  } finally {
    rmSync(repoDir, { recursive: true });
    rmSync(ghOnlyBin, { recursive: true });
    rmSync(unauthGhBin, { recursive: true });
    rmSync(codexBin, { recursive: true });
    rmSync(codexUnauthBin, { recursive: true });
  }
});

test('local check requires repo-local git user.name and user.email in git checkouts and worktrees', async () => {
  const repoDir = createWorkflowRepoFixture();
  try {
    mkdirSync(join(repoDir, '.git'), { recursive: true });
    writeFileSync(join(repoDir, '.git/config'), '[core]\n\trepositoryformatversion = 0\n');
    expect(checkRepoLocalGitIdentity(repoDir)).toEqual({ configured: false, checked: true });
    await expect(
      checkAgentWorkflows({
        rootDir: repoDir,
        local: true,
        env: {},
        runCommand: () => ({ status: 0, stdout: 'Logged in', stderr: '' }),
      }),
    ).rejects.toThrow(/Repository-local git user\.name and user\.email/);

    writeFileSync(
      join(repoDir, '.git/config'),
      '[core]\n\trepositoryformatversion = 0\n[user] # repo-local identity\n\tname = "Public #1 Author" # inline comment\n\temail = public@example.com ; inline comment\n',
    );
    expect(checkRepoLocalGitIdentity(repoDir)).toEqual({ configured: true, checked: true });
    await expect(
      checkAgentWorkflows({
        rootDir: repoDir,
        local: true,
        env: {},
        runCommand: () => ({ status: 0, stdout: 'Logged in', stderr: '' }),
      }),
    ).resolves.toMatchObject({ mode: 'local', executor: 'local' });

    // Linked worktree inherits repo-local identity from commondir/config.
    const worktreeDir = mkdtempSync(join(tmpdir(), 'nodebraid-worktree-git-identity-'));
    try {
      const worktreeGitDir = join(repoDir, '.git/worktrees/sample');
      mkdirSync(worktreeGitDir, { recursive: true });
      writeFileSync(join(worktreeGitDir, 'commondir'), '../..\n');
      writeFileSync(join(worktreeDir, '.git'), `gitdir: ${worktreeGitDir}\n`);
      expect(checkRepoLocalGitIdentity(worktreeDir)).toEqual({ configured: true, checked: true });
    } finally {
      rmSync(worktreeDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});
