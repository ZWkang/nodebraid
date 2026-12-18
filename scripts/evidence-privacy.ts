import { realpathSync } from 'node:fs';
import { homedir, hostname as osHostname, tmpdir, userInfo } from 'node:os';
import { extname, resolve } from 'node:path';

export interface EvidencePrivacyOptions {
  workspaceRoot?: string;
  runDir?: string;
  evidenceOutDir?: string;
  homeDir?: string;
  tempDir?: string;
  username?: string;
  hostname?: string;
  env?: Readonly<Record<string, string | undefined>>;
}

export interface EvidencePrivacyViolation {
  readonly path: string;
  readonly rule: string;
  readonly count: number;
}

const TEXT_EXTENSIONS = new Set(['.md', '.json', '.log', '.txt']);

const SAFE_EMAIL_DOMAINS = new Set([
  'example.invalid',
  'example.com',
  'example.org',
  'example.test',
  'users.noreply.github.com',
  'noreply.github.com',
]);

const REPO_AND_EVIDENCE_WORDS = [
  'nodebraid',
  'canvas',
  'kernel',
  'layout',
  'plugin',
  'runtime',
  'session',
  'history',
  'document',
  'viewport',
  'clipboard',
  'port',
  'edge',
  'renderer',
  'adapter',
  'preset',
  'diagnostics',
  'validation',
  'grouping',
  'interaction',
  'command',
  'spatial',
  'routing',
  'review',
  'reviews',
  'preview',
  'report',
  'evidence',
  'logs',
  'build',
  'checks',
  'fixtures',
  'artifacts',
  'assets',
  'public',
  'guide',
  'modules',
] as const;

const GENERIC_USERNAMES = new Set([
  'runner',
  'root',
  'ubuntu',
  'admin',
  'user',
  'users',
  'home',
  'node',
  'bun',
  'test',
  'tests',
  'ci',
  'dev',
  'src',
  'dist',
  'docs',
  'scripts',
  'packages',
  'examples',
  'website',
  'benchmarks',
  'core',
  'app',
  'tmp',
  'var',
  'usr',
  'bin',
  'opt',
  'etc',
  'work',
  'repo',
  ...REPO_AND_EVIDENCE_WORDS,
]);

const GENERIC_HOMES = new Set(['/', '/root', '/home/runner', '/tmp', '/var/tmp']);

const GENERIC_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'runner',
  'macos',
  'linux',
  'ubuntu',
  'darwin',
  'apple',
  'server',
  'client',
  'worker',
  'local',
  'index',
  'graph',
  ...REPO_AND_EVIDENCE_WORDS,
]);
const CI_RUNNER_HOST_PATTERN = /^(?:fv-az|runnervm|github-runner|pkrvm)/i;

const REPO_TOP_DIRS = '(?:packages|scripts|tests|examples|docs|website|benchmarks|src|\\.agents|\\.github)';
const PATH_BOUNDARY = '(?=$|[\\\\/:"\'\\s,;)}\\]`])';
const PATH_TAIL = '[^\\s"\'<>`,;)}\\]]*';
const NO_PATH_WORD_BEFORE = '(?<![A-Za-z0-9._-])';
const NON_RUNNER_SEGMENT = '(?!runner(?![A-Za-z0-9._-]))[A-Za-z0-9._-]+';

const MACOS_USER_PREFIX = `${NO_PATH_WORD_BEFORE}\\/Users\\/[A-Za-z0-9._-]+`;
const LINUX_USER_PREFIX = `${NO_PATH_WORD_BEFORE}\\/home\\/${NON_RUNNER_SEGMENT}`;
const WINDOWS_USER_PREFIX = `${NO_PATH_WORD_BEFORE}[A-Za-z]:(?:\\\\{1,2}|\\/)Users(?:\\\\{1,2}|\\/)[A-Za-z0-9._-]+`;
const ANY_USER_HOME_PREFIX = `(?:${MACOS_USER_PREFIX}|${LINUX_USER_PREFIX}|${WINDOWS_USER_PREFIX})`;
const MACOS_TEMP_PREFIX = `${NO_PATH_WORD_BEFORE}(?:\\/private)?\\/var\\/folders\\/[A-Za-z0-9._-]+\\/[A-Za-z0-9._-]+`;
const LOCAL_TOOL_PREFIX = `${NO_PATH_WORD_BEFORE}(?:\\/opt\\/homebrew|\\/usr\\/local\\/Cellar)\\/`;
const PERSONAL_FOLDER_PREFIX = '\\/(?:Desktop|Documents|Downloads|Library\\/Application Support)\\/';
const AGENT_STATE_CORE =
  '(?:\\.codex\\/(?:worktrees|local-workflows|sessions|skills)|\\.gemini\\/antigravity\\/(?:worktrees|brain|conversations)|\\.cursor\\/(?:worktrees|agent-transcripts|projects)|\\.claude\\/(?:projects|sessions)|\\.local\\/state)';

const HOST_SUMMARY_PATTERN = /-\s+\*\*Host\*\*:\s+[^\r\n]*(?:GiB|GB)\s+RAM/g;
const APPLE_HARDWARE_PATTERN =
  /\b(?:MacBook(?:\s+(?:Air|Pro))?|Mac\s+(?:Studio|mini|Pro)|iMac|Apple\s+M[1-9](?:\s+(?:Pro|Max|Ultra))?)\b/g;
const DARWIN_TARGET_PATTERN = /\b(?:arm64|x86_64)-apple-darwin\S*/g;
const MACOS_PLATFORM_PATTERN = /\bmacOS-\d+\.\d+(?:\.\d+)?-(?:arm64|x86_64)\S*/g;
const HOST_HARDWARE_RULE_PATTERN = new RegExp(
  `(?:${HOST_SUMMARY_PATTERN.source}|${APPLE_HARDWARE_PATTERN.source}|${DARWIN_TARGET_PATTERN.source}|${MACOS_PLATFORM_PATTERN.source})`,
  'g',
);

const MDNS_HOSTNAME_PATTERN =
  /(?:(?<=:\/\/|@|\b(?:[Hh]ost(?:[Nn]ame)?|HOST(?:NAME)?)\s*[:=]\s*)[A-Za-z0-9]{1,32}(?:-[A-Za-z0-9]{1,32}){0,4}\.local\b|\b[A-Za-z0-9]{1,32}(?:-[A-Za-z0-9]{1,32}){1,4}\.local\b|\b(?:MacBook|MacMini|MacStudio|MacPro|iMac|Mac)(?:[A-Za-z0-9]{0,20}(?:-[A-Za-z0-9]{1,20}){0,3})\.local\b|\b(?:macbook|macmini|macstudio|macpro|imac)(?:[a-z0-9]{0,20}(?:-[a-z0-9]{1,20}){0,3})\.local\b)/g;

const WORKTREE_COLLAPSE_PATTERN = new RegExp(
  `${ANY_USER_HOME_PREFIX}(?:\\/|\\\\{1,2})(?:\\.(?:codex|gemini|cursor|claude)|Desktop|Documents|Downloads)${PATH_TAIL}?(?:\\/|\\\\{1,2})(?=${REPO_TOP_DIRS}(?:\\/|\\\\{1,2}))`,
  'g',
);
const AGENT_STATE_SANITIZE_PATTERN = new RegExp(
  `(?:${ANY_USER_HOME_PREFIX})?\\/?${AGENT_STATE_CORE}(?:\\/${PATH_TAIL})?`,
  'g',
);
const BRIDGE_SANITIZE_PATTERN = new RegExp(`${PATH_TAIL}agy-bridge${PATH_TAIL}`, 'g');
const MACOS_TEMP_SANITIZE_PATTERN = new RegExp(`${MACOS_TEMP_PREFIX}(?:\\/${PATH_TAIL})?`, 'g');
const BUN_BIN_SANITIZE_PATTERN = new RegExp(
  `${NO_PATH_WORD_BEFORE}(?:\\/Users\\/[A-Za-z0-9._-]+|\\/home\\/${NON_RUNNER_SEGMENT})\\/\\.bun\\/bin\\/bun\\b`,
  'g',
);
const LOCAL_TOOL_SANITIZE_PATTERN = new RegExp(`${LOCAL_TOOL_PREFIX}${PATH_TAIL}`, 'g');
const MACOS_USER_SANITIZE_PATTERN = new RegExp(`${MACOS_USER_PREFIX}(?:\\/${PATH_TAIL})?`, 'g');
const LINUX_USER_SANITIZE_PATTERN = new RegExp(`${LINUX_USER_PREFIX}(?:\\/${PATH_TAIL})?`, 'g');
const WINDOWS_USER_SANITIZE_PATTERN = new RegExp(`${WINDOWS_USER_PREFIX}(?:(?:\\\\{1,2}|\\/)${PATH_TAIL})?`, 'g');
const PERSONAL_FOLDER_SANITIZE_PATTERN = new RegExp(`${PERSONAL_FOLDER_PREFIX}${PATH_TAIL}`, 'g');

const STATIC_VIOLATION_RULES: readonly { readonly rule: string; readonly pattern: RegExp }[] = [
  { rule: 'local-macos-user-path', pattern: new RegExp(MACOS_USER_PREFIX, 'g') },
  { rule: 'local-linux-user-path', pattern: new RegExp(LINUX_USER_PREFIX, 'g') },
  { rule: 'local-windows-user-path', pattern: new RegExp(WINDOWS_USER_PREFIX, 'g') },
  { rule: 'local-macos-temp-path', pattern: new RegExp(MACOS_TEMP_PREFIX, 'g') },
  { rule: 'local-tool-path', pattern: new RegExp(LOCAL_TOOL_PREFIX, 'g') },
  { rule: 'local-personal-folder-path', pattern: new RegExp(PERSONAL_FOLDER_PREFIX, 'g') },
  { rule: 'local-agent-state-path', pattern: new RegExp(`(?:${AGENT_STATE_CORE}\\/|\\bagy-bridge\\b)`, 'g') },
  { rule: 'local-host-hardware', pattern: HOST_HARDWARE_RULE_PATTERN },
  { rule: 'local-mdns-hostname', pattern: MDNS_HOSTNAME_PATTERN },
  { rule: 'secret-github-token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g },
  {
    rule: 'secret-api-key',
    pattern:
      /\b(?:sk-(?:proj-|svcacct-|ant-)[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35}|(?:AKIA|ASIA)[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{20,})\b/g,
  },
  { rule: 'secret-private-key', pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g },
  { rule: 'secret-jwt', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  {
    rule: 'secret-auth-header',
    pattern:
      /(?:\bBearer\s+[A-Za-z0-9._~+/=-]{20,}|\bAuthorization["']?\s*:\s*["']?(?!basic\s+\*\*\*|bearer\s+\*\*\*)(?:Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{12,})/gi,
  },
  {
    rule: 'secret-basic-auth-url',
    pattern: /https?:\/\/[A-Za-z0-9._%+-]{1,64}:[A-Za-z0-9._%+-]{4,128}@[A-Za-z0-9.-]+/g,
  },
  {
    rule: 'secret-cookie-header',
    pattern: /\b(?:Set-Cookie|Cookie)\s*:\s*(?=[^\r\n]*[A-Za-z0-9!#$%&'*+.^_`|~-]+=[^\s;,\r\n]{3,})[^\r\n]{8,}/gi,
  },
  {
    rule: 'secret-env-assignment',
    pattern:
      /(?<![\w])(?:GITHUB_TOKEN|GH_TOKEN|CODEX_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|GOOGLE_API_KEY|AWS_SECRET_ACCESS_KEY|NPM_TOKEN|SECRET_KEY|ACCESS_TOKEN|AUTH_TOKEN|PRIVATE_KEY)\s*=\s*(?!\*\*\*|["']?\s*$)["']?[A-Za-z0-9._~+/=-]{16,}/g,
  },
  { rule: 'local-proxy-env', pattern: /\b(?:https?_proxy|all_proxy)\s*=\s*\S+/gi },
  {
    rule: 'private-lan-url',
    pattern: /https?:\/\/(?:10\.\d+\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)\d+\.\d+(?::\d+)?/g,
  },
];

const EMAIL_PATTERN = /(?<![/@\w])[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,15})\b/g;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripTrailingSeparators(path: string): string {
  return path.replace(/[\\/]+$/, '');
}

function expandPathVariants(raw: string | undefined): string[] {
  const trimmed = raw?.trim();
  if (!trimmed) return [];
  const variants = new Set<string>();
  const add = (candidate: string) => {
    const cleaned = stripTrailingSeparators(candidate);
    if (cleaned.length <= 1) return;
    variants.add(cleaned);
    if (cleaned.startsWith('/private/var/') || cleaned.startsWith('/private/tmp/')) {
      variants.add(cleaned.slice('/private'.length));
    }
  };
  add(trimmed);
  const resolved = resolve(trimmed);
  add(resolved);
  try {
    add(realpathSync(resolved));
  } catch {
    // Non-existent synthetic or already-removed path: keep raw and resolved variants only.
  }
  return [...variants];
}

function resolveRuntimeIdentity(options: EvidencePrivacyOptions) {
  const env = options.env ?? process.env;
  const includeEnvHome = options.homeDir === undefined || options.env !== undefined;
  const homeCandidates = new Set<string>();
  for (const candidate of [
    options.homeDir,
    ...(includeEnvHome ? [env.HOME, env.USERPROFILE] : []),
    options.homeDir === undefined && options.env === undefined ? homedir() : undefined,
  ]) {
    for (const variant of expandPathVariants(candidate)) {
      if (!GENERIC_HOMES.has(variant)) homeCandidates.add(variant);
    }
  }

  const includeEnvTemp = options.tempDir === undefined || options.env !== undefined;
  const tempCandidates = new Set<string>();
  for (const candidate of [
    options.tempDir,
    ...(includeEnvTemp ? [env.TMPDIR, env.TEMP, env.TMP] : []),
    options.tempDir === undefined && options.env === undefined ? tmpdir() : undefined,
  ]) {
    for (const variant of expandPathVariants(candidate)) {
      if (variant !== '/tmp' && variant !== '/var/tmp') tempCandidates.add(variant);
    }
  }

  const usernames = new Set<string>();
  let detectedUser: string | undefined;
  if (options.username !== undefined) {
    detectedUser = options.username;
  } else if (options.env === undefined) {
    try {
      detectedUser = userInfo().username;
    } catch {
      detectedUser = env.USER ?? env.USERNAME;
    }
  }
  const includeEnvUser = options.username === undefined || options.env !== undefined;
  for (const candidate of [detectedUser, ...(includeEnvUser ? [env.USER, env.USERNAME] : [])]) {
    const cleaned = candidate?.trim();
    if (cleaned && cleaned.length >= 3 && !GENERIC_USERNAMES.has(cleaned.toLowerCase())) {
      usernames.add(cleaned);
    }
  }

  const hostnames = new Set<string>();
  const rawHost = (options.hostname ?? osHostname())?.trim();
  if (
    rawHost &&
    rawHost.length >= 4 &&
    !GENERIC_HOSTNAMES.has(rawHost.toLowerCase()) &&
    !CI_RUNNER_HOST_PATTERN.test(rawHost)
  ) {
    hostnames.add(rawHost);
    if (rawHost.toLowerCase().endsWith('.local')) {
      const shortHost = rawHost.slice(0, -'.local'.length);
      if (
        shortHost.length >= 5 &&
        !GENERIC_HOSTNAMES.has(shortHost.toLowerCase()) &&
        !CI_RUNNER_HOST_PATTERN.test(shortHost)
      ) {
        hostnames.add(shortHost);
      }
    }
  }

  return {
    homes: [...homeCandidates].sort((a, b) => b.length - a.length),
    temps: [...tempCandidates].sort((a, b) => b.length - a.length),
    usernames: [...usernames].sort((a, b) => b.length - a.length),
    hostnames: [...hostnames].sort((a, b) => b.length - a.length),
  };
}

function replacePathLiteral(text: string, literal: string, token: string): string {
  let next = text.replace(new RegExp(`${escapeRegExp(literal)}${PATH_BOUNDARY}`, 'g'), token);
  if (literal.includes('\\')) {
    const jsonEscaped = literal.replace(/\\/g, '\\\\');
    next = next.replace(new RegExp(`${escapeRegExp(jsonEscaped)}${PATH_BOUNDARY}`, 'g'), token);
  }
  return next;
}

function countPathRootMatches(text: string, roots: readonly string[]): number {
  let count = 0;
  for (const root of roots) {
    count += text.match(new RegExp(`${escapeRegExp(root)}${PATH_BOUNDARY}`, 'g'))?.length ?? 0;
    if (root.includes('\\')) {
      const escaped = root.replace(/\\/g, '\\\\');
      count += text.match(new RegExp(`${escapeRegExp(escaped)}${PATH_BOUNDARY}`, 'g'))?.length ?? 0;
    }
  }
  return count;
}

export function sanitizeEvidenceText(input: string, options: EvidencePrivacyOptions = {}): string {
  let output = input;
  const identity = resolveRuntimeIdentity(options);

  const exactRoots: { path: string; token: string }[] = [];
  const pushRoots = (raw: string | undefined, token: string) => {
    for (const variant of expandPathVariants(raw)) exactRoots.push({ path: variant, token });
  };
  pushRoots(options.evidenceOutDir, '<EVIDENCE_OUT>');
  pushRoots(options.runDir, '<RUN>');
  pushRoots(options.workspaceRoot, '<WORKSPACE>');
  exactRoots.sort((a, b) => b.path.length - a.path.length);

  for (const { path, token } of exactRoots) {
    output = replacePathLiteral(output, path, token);
  }

  // Collapse local worktree/personal-folder prefixes that embed repo paths into <WORKSPACE>/...
  output = output.replace(WORKTREE_COLLAPSE_PATTERN, '<WORKSPACE>/');

  // Strip local agent/editor/state directories and their nested paths/UUIDs.
  output = output.replace(AGENT_STATE_SANITIZE_PATTERN, '<LOCAL_STATE>');
  if (output.includes('agy-bridge')) output = output.replace(BRIDGE_SANITIZE_PATTERN, '<LOCAL_STATE>');

  // Strip macOS per-user temporary directories and dynamic non-generic temp roots.
  for (const tempRoot of identity.temps) {
    output = replacePathLiteral(output, tempRoot, '<TMP>');
  }
  output = output.replace(MACOS_TEMP_SANITIZE_PATTERN, '<TMP>');

  // Strip local toolchain/runtime installation paths.
  output = output.replace(BUN_BIN_SANITIZE_PATTERN, 'bun');
  output = output.replace(LOCAL_TOOL_SANITIZE_PATTERN, '<LOCAL_TOOL>');

  // Strip any remaining local user home or personal folder paths.
  output = output.replace(MACOS_USER_SANITIZE_PATTERN, '<LOCAL_PATH>');
  output = output.replace(LINUX_USER_SANITIZE_PATTERN, '<LOCAL_PATH>');
  output = output.replace(WINDOWS_USER_SANITIZE_PATTERN, '<LOCAL_PATH>');
  for (const homeRoot of identity.homes) {
    output = replacePathLiteral(output, homeRoot, '<HOME>');
  }
  output = output.replace(PERSONAL_FOLDER_SANITIZE_PATTERN, '<LOCAL_PATH>');

  // Strip local hardware/OS fingerprint lines (e.g. perf:smoke host summary or macOS build target).
  output = output.replace(HOST_SUMMARY_PATTERN, '- **Host**: <REDACTED_HOST>');
  output = output.replace(APPLE_HARDWARE_PATTERN, '<REDACTED_HOST>');
  output = output.replace(DARWIN_TARGET_PATTERN, '<REDACTED_HOST>');
  output = output.replace(MACOS_PLATFORM_PATTERN, '<REDACTED_HOST>');

  // Strip local hostnames and runtime username path segments.
  for (const host of identity.hostnames) {
    output = output.replace(new RegExp(`\\b${escapeRegExp(host)}\\b`, 'gi'), '<LOCAL_HOST>');
  }
  output = output.replace(MDNS_HOSTNAME_PATTERN, '<LOCAL_HOST>');
  for (const user of identity.usernames) {
    output = output.replace(new RegExp(`([/\\\\])${escapeRegExp(user)}${PATH_BOUNDARY}`, 'g'), '$1<LOCAL_USER>');
  }

  return output;
}

export function isTextEvidencePath(path: string): boolean {
  return TEXT_EXTENSIONS.has(extname(path).toLowerCase());
}

export function findEvidencePrivacyViolations(
  path: string,
  content: string | Buffer,
  options: EvidencePrivacyOptions = {},
): EvidencePrivacyViolation[] {
  if (Buffer.isBuffer(content) && !isTextEvidencePath(path)) return [];
  const text = typeof content === 'string' ? content : content.toString('utf8');
  const violations: EvidencePrivacyViolation[] = [];

  for (const { rule, pattern } of STATIC_VIOLATION_RULES) {
    const matches = text.match(pattern);
    if (matches?.length) violations.push({ path, rule, count: matches.length });
  }

  let disallowedEmails = 0;
  for (const match of text.matchAll(EMAIL_PATTERN)) {
    const domain = match[1]?.toLowerCase();
    if (domain && !SAFE_EMAIL_DOMAINS.has(domain)) disallowedEmails++;
  }
  if (disallowedEmails > 0) violations.push({ path, rule: 'non-placeholder-email', count: disallowedEmails });

  const identity = resolveRuntimeIdentity(options);

  const runtimeHomeCount = countPathRootMatches(text, identity.homes);
  if (runtimeHomeCount > 0) violations.push({ path, rule: 'local-runtime-home', count: runtimeHomeCount });

  const runtimeTempCount = countPathRootMatches(text, identity.temps);
  if (runtimeTempCount > 0) violations.push({ path, rule: 'local-runtime-temp', count: runtimeTempCount });

  let runtimeUserCount = 0;
  for (const user of identity.usernames) {
    const regex = new RegExp(`[/\\\\]${escapeRegExp(user)}${PATH_BOUNDARY}`, 'g');
    runtimeUserCount += text.match(regex)?.length ?? 0;
  }
  if (runtimeUserCount > 0) violations.push({ path, rule: 'local-runtime-username', count: runtimeUserCount });

  let runtimeHostCount = 0;
  for (const host of identity.hostnames) {
    const regex = new RegExp(`\\b${escapeRegExp(host)}\\b`, 'gi');
    runtimeHostCount += text.match(regex)?.length ?? 0;
  }
  if (runtimeHostCount > 0) violations.push({ path, rule: 'local-runtime-hostname', count: runtimeHostCount });

  return violations;
}

export function assertPublicEvidenceClean(
  entries: Iterable<readonly [string, string | Buffer]>,
  options: EvidencePrivacyOptions = {},
): void {
  const all: EvidencePrivacyViolation[] = [];
  for (const [path, content] of entries) {
    all.push(...findEvidencePrivacyViolations(path, content, options));
  }
  if (!all.length) return;
  const summary = all.map((item) => `${item.path}: ${item.rule} (${item.count}x)`).join('; ');
  throw new Error(
    `Public evidence privacy red line violated (${summary}). Local paths, machine/user metadata, non-placeholder emails, and credentials must never be published.`,
  );
}
