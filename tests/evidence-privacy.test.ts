import { expect, test } from 'bun:test';
import {
  assertPublicEvidenceClean,
  findEvidencePrivacyViolations,
  sanitizeEvidenceText,
  type EvidencePrivacyOptions,
} from '../scripts/evidence-privacy';

const syntheticTempDir = ['/private', 'var', 'folders', 'ab', 'cdef0123456789', 'T'].join('/');
const syntheticDisallowedEmail = ['person', 'corp-internal.net'].join('@');
const syntheticGithubToken = ['ghp', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ123456'].join('_');
const syntheticApiKey = ['sk', 'proj', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ123456'].join('-');
const syntheticPrivateKeyHeader = ['-----BEGIN ', 'OPENSSH PRIVATE KEY-----'].join('');

const syntheticRuntime: EvidencePrivacyOptions = {
  workspaceRoot: '/Users/alice/Desktop/code/project-a',
  runDir: '/Users/alice/.codex/local-workflows/nodebraid/runs/run-123',
  evidenceOutDir: '/Users/alice/.codex/local-workflows/nodebraid/runs/run-123/evidence',
  homeDir: '/Users/alice',
  tempDir: syntheticTempDir,
  username: 'alice',
  hostname: 'Alice-Workstation.local',
  env: { HOME: '/Users/alice', USER: 'alice' },
};

test('sanitizeEvidenceText redacts local paths, agent state, temp dirs, tool paths, and host fingerprints deterministically', () => {
  const raw = [
    'Workspace trace: at /Users/alice/Desktop/code/project-a/packages/kernel/tests/tx.test.ts:42:5',
    'Sibling worktree: at /Users/alice/.gemini/antigravity/worktrees/11111111-2222-3333-4444-555555555555/subagent-self/packages/core/src/index.ts:10:1',
    'Agent state: /Users/alice/.codex/local-workflows/nodebraid/runs/run-123/check.log',
    'Agent brain: /Users/alice/.gemini/antigravity/brain/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/scratch/out.json',
    `Bridge: ${syntheticTempDir}/agy-bridge-XYZ/file.txt`,
    'Bun binary: /Users/alice/.bun/bin/bun test',
    'Homebrew: /opt/homebrew/Cellar/ffmpeg/8.1/bin/ffmpeg',
    'Linux dev: /home/bob/work/secret.txt',
    'Linux runner-prefixed dev: /home/runner-alice/work/file.ts',
    'Windows dev: C:\\\\Users\\\\Alice\\\\Desktop\\\\repo\\\\file.ts',
    'Windows forward-slash: C:/Users/Alice/file.ts',
    '- **Host**: `darwin/arm64`, 12x Apple M4 Pro, 24.0 GiB RAM',
    'Target: arm64-apple-darwin25.0.0 and macOS-26.4.1-arm64-arm-64bit',
    'Host: Alice-Workstation.local and Alice-Workstation',
  ].join('\n');

  const sanitized = sanitizeEvidenceText(raw, syntheticRuntime);
  expect(sanitized).toContain('<WORKSPACE>/packages/kernel/tests/tx.test.ts:42:5');
  expect(sanitized).toContain('<WORKSPACE>/packages/core/src/index.ts:10:1');
  expect(sanitized).toContain('<RUN>/check.log');
  expect(sanitized).toContain('Bun binary: bun test');
  expect(sanitized).toContain('- **Host**: <REDACTED_HOST>');
  expect(sanitized).not.toContain('alice');
  expect(sanitized).not.toContain('Alice-Workstation');
  expect(sanitized).not.toContain('Apple M4');
  expect(sanitized).not.toContain('/Users/');
  expect(sanitized).not.toContain('/home/bob');
  expect(sanitized).not.toContain('/home/runner-alice');
  expect(sanitized).not.toContain('C:\\\\Users');
  expect(sanitized).not.toContain('C:/Users');
  expect(sanitized).not.toContain('/var/folders');
  expect(sanitized).not.toContain('/opt/homebrew');
  expect(sanitized).not.toContain('agy-bridge');
  expect(sanitized).not.toContain('.gemini/antigravity');
  expect(sanitized).not.toContain('.codex/local-workflows');

  // Sanitization must be idempotent and satisfy the hard red-line gate.
  expect(sanitizeEvidenceText(sanitized, syntheticRuntime)).toBe(sanitized);
  expect(() => assertPublicEvidenceClean([['logs/full-check.log', sanitized]], syntheticRuntime)).not.toThrow();
});

test('allows safe public CI/repo content without false positives', () => {
  const safe = [
    '(pass) resolveAgentStateDir honors NODEBRAID_AGENT_STATE_DIR, then CODEX_HOME, then ~/.codex fallback',
    '(pass) control or verification path .claude/settings.json cannot be downgraded by low assessments',
    "env: { OPENAI_API_KEY: 'sk-ignored-in-ci-check' }",
    'CI checkout: /home/runner/work/nodebraid/nodebraid',
    'Commit author: github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>',
    `Fixture email: ${['report', 'example.invalid'].join('@')} and ${['preview', 'example.test'].join('@')}`,
    'Masked CI header: AUTHORIZATION: basic *** and GITHUB_TOKEN=***',
    'Local preview server: http://127.0.0.1:41234/basic-svg?lang=en',
    'Package import: @nodebraid/core@1.2.3',
    'Prose and code identifiers: user/home/worktree, docs/Users/guide, options.local, parsed.local, https://example.com/home/page',
    'Prose cookie note: Cookie: policies forbid publishing session headers and Set-Cookie: strip auth values (status=passed)',
    'Non-IPv4 version path: http://10.1.2/release-notes',
  ].join('\n');

  expect(findEvidencePrivacyViolations('logs/full-check.log', safe, syntheticRuntime)).toEqual([]);
  expect(sanitizeEvidenceText(safe, syntheticRuntime)).toBe(safe);
  expect(() => assertPublicEvidenceClean([['logs/full-check.log', safe]], syntheticRuntime)).not.toThrow();

  // Generic repo/evidence words as OS username or hostname must not trigger false positives.
  expect(
    findEvidencePrivacyViolations('report.json', '{"path":"review/logs/full-check.log","scene":"viewport"}', {
      homeDir: '/Users/review',
      username: 'review',
      hostname: 'preview.local',
      env: {},
    }),
  ).toEqual([]);
});

test('hard red-line gate rejects every local info, personal email, and credential class without echoing raw secrets', () => {
  const cases: { name: string; content: string; rule: string; secretText: string }[] = [
    {
      name: 'macos user path',
      content: 'path: /Users/alice/project',
      rule: 'local-macos-user-path',
      secretText: '/Users/alice/project',
    },
    {
      name: 'non-runner linux home',
      content: 'path: /home/bob/project',
      rule: 'local-linux-user-path',
      secretText: '/home/bob/project',
    },
    {
      name: 'runner-prefixed linux home',
      content: 'path: /home/runner-alice/project and /home/runner.dev/file',
      rule: 'local-linux-user-path',
      secretText: '/home/runner-alice/project',
    },
    {
      name: 'windows user path',
      content: 'path: C:\\Users\\Alice\\file.txt',
      rule: 'local-windows-user-path',
      secretText: 'C:\\Users\\Alice',
    },
    {
      name: 'windows forward-slash user path',
      content: 'path: C:/Users/Alice/file.txt',
      rule: 'local-windows-user-path',
      secretText: 'C:/Users/Alice',
    },
    {
      name: 'macos var folders',
      content: `tmp: ${syntheticTempDir}/x`,
      rule: 'local-macos-temp-path',
      secretText: 'cdef0123456789',
    },
    {
      name: 'homebrew path',
      content: 'bin: /opt/homebrew/bin/ffmpeg',
      rule: 'local-tool-path',
      secretText: '/opt/homebrew',
    },
    {
      name: 'agent state dir',
      content: 'wt: .gemini/antigravity/worktrees/1234/subagent',
      rule: 'local-agent-state-path',
      secretText: 'worktrees/1234',
    },
    {
      name: 'host hardware profile',
      content: '- **Host**: `darwin/arm64`, 12x Apple M4 Pro, 24.0 GiB RAM',
      rule: 'local-host-hardware',
      secretText: 'Apple M4 Pro',
    },
    {
      name: 'mdns hostname',
      content: 'host: dev-laptop.local',
      rule: 'local-mdns-hostname',
      secretText: 'dev-laptop.local',
    },
    {
      name: 'corporate or personal email',
      content: `Author: ${syntheticDisallowedEmail}`,
      rule: 'non-placeholder-email',
      secretText: syntheticDisallowedEmail,
    },
    {
      name: 'github token',
      content: `token: ${syntheticGithubToken}`,
      rule: 'secret-github-token',
      secretText: syntheticGithubToken,
    },
    {
      name: 'api key',
      content: `key: ${syntheticApiKey}`,
      rule: 'secret-api-key',
      secretText: syntheticApiKey,
    },
    {
      name: 'private key',
      content: `${syntheticPrivateKeyHeader}\nabc`,
      rule: 'secret-private-key',
      secretText: 'OPENSSH PRIVATE KEY',
    },
    {
      name: 'jwt',
      content: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
      rule: 'secret-jwt',
      secretText: 'eyJhbGciOiJIUzI1NiJ9',
    },
    {
      name: 'bearer auth header',
      content: 'Authorization: Bearer supersecretvalue1234567890',
      rule: 'secret-auth-header',
      secretText: 'supersecretvalue1234567890',
    },
    {
      name: 'json basic auth header',
      content: '{"Authorization": "Basic dXNlcjpwYXNzMTIzNA=="}',
      rule: 'secret-auth-header',
      secretText: 'dXNlcjpwYXNzMTIzNA==',
    },
    {
      name: 'cookie header',
      content: 'Set-Cookie: session=abc1234567890; HttpOnly',
      rule: 'secret-cookie-header',
      secretText: 'session=abc1234567890',
    },
    {
      name: 'json cookie header',
      content: '{"Cookie": "a=1; sid=xyz987654321"}',
      rule: 'secret-cookie-header',
      secretText: 'sid=xyz987654321',
    },
    {
      name: 'codex api key env assignment',
      content: `${['CODEX', 'API', 'KEY'].join('_')}=non_sk_secret_value_123456`,
      rule: 'secret-env-assignment',
      secretText: 'non_sk_secret_value_123456',
    },
    {
      name: 'proxy env',
      content: 'HTTPS_PROXY=http://127.0.0.1:7890',
      rule: 'local-proxy-env',
      secretText: '127.0.0.1:7890',
    },
    {
      name: 'private lan url',
      content: 'url: http://192.168.1.42:8080/internal and http://10.0.1.5:8080/api',
      rule: 'private-lan-url',
      secretText: '192.168.1.42',
    },
  ];

  for (const item of cases) {
    const violations = findEvidencePrivacyViolations('logs/test.log', item.content, syntheticRuntime);
    expect(violations.some((v) => v.rule === item.rule)).toBe(true);
    let thrown = '';
    try {
      assertPublicEvidenceClean([['logs/test.log', item.content]], syntheticRuntime);
    } catch (error) {
      thrown = error instanceof Error ? error.message : String(error);
    }
    expect(thrown).toContain(item.rule);
    expect(thrown).not.toContain(item.secretText);
  }

  // Binary artifacts are not parsed as UTF-8 text.
  expect(
    findEvidencePrivacyViolations('viewport/before.png', Buffer.from('/Users/alice/secret', 'utf8'), syntheticRuntime),
  ).toEqual([]);

  // Custom non-generic TMPDIR is both sanitized and caught by dynamic local-runtime-temp, and explicit
  // homeDir/username overrides do not inherit host process.env values.
  const customTempViolations = findEvidencePrivacyViolations('logs/test.log', 'tmp: /opt/custom-tmp/run1/out.log', {
    homeDir: '/Users/alice',
    tempDir: '/opt/custom-tmp/run1',
    username: 'alice',
    hostname: 'localhost',
  });
  expect(customTempViolations.some((v) => v.rule === 'local-runtime-temp')).toBe(true);
  expect(
    sanitizeEvidenceText('tmp: /opt/custom-tmp/run1/out.log', {
      homeDir: '/Users/alice',
      tempDir: '/opt/custom-tmp/run1',
      username: 'alice',
      hostname: 'localhost',
    }),
  ).toBe('tmp: <TMP>/out.log');
});
