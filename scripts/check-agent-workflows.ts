import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export type WorkflowExecutor = 'local' | 'antigravity' | 'codex';

export interface CommandResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

export type RunCommand = (command: string, args: string[], env: NodeJS.ProcessEnv) => CommandResult;

export interface WorkflowCheckOptions {
  rootDir?: string;
  local?: boolean;
  executor?: WorkflowExecutor;
  env?: NodeJS.ProcessEnv;
  runCommand?: RunCommand;
}

export interface ParsedCheckArgs {
  local: boolean;
  executor?: WorkflowExecutor;
}

export type WorkflowCheckResult =
  | { readonly mode: 'repo' }
  | { readonly mode: 'local'; readonly executor: WorkflowExecutor; readonly stateDir: string };

const validExecutors = new Set<WorkflowExecutor>(['local', 'antigravity', 'codex']);

const requiredFiles = [
  'AGENTS.md',
  'CONTEXT.md',
  '.agents/workflows/local-agent.md',
  'docs/agents/agentic-workflows.md',
  'docs/agents/issue-tracker.md',
  'docs/agents/principles.md',
  '.agents/skills/PSTACK-LICENSE',
  'scripts/local-agent.ts',
  'scripts/local-agent-run.ts',
  'scripts/pr-risk.ts',
  'scripts/local-agent-reconcile.ts',
  'scripts/github-feedback.ts',
  'scripts/discovery.ts',
  'scripts/discovery-queue.ts',
  'scripts/collect-preview.ts',
  'scripts/evidence-privacy.ts',
  'scripts/pr-evidence.ts',
  'scripts/verification-report.ts',
  'docs/agents/legacy-recovery.md',
  '.agents/skills/verify-nodebraid/SKILL.md',
  ...['tdd', 'code-review', 'ponytail', 'ponytail-review', 'pr', 'pr-risk', 'show-me', 'retro', 'reflect'].map(
    (name) => `.agents/skills/${name}/SKILL.md`,
  ),
  ...[
    'attack-the-premise',
    'boundary-discipline',
    'build-the-lever',
    'encode-lessons-in-structure',
    'exhaust-the-design-space',
    'experience-first',
    'explain-the-number',
    'fix-root-causes',
    'foundational-thinking',
    'guard-the-context-window',
    'laziness-protocol',
    'make-operations-idempotent',
    'migrate-callers-then-delete-legacy-apis',
    'minimize-reader-load',
    'model-the-domain',
    'never-block-on-the-human',
    'outcome-oriented-execution',
    'prove-it-works',
    'redesign-from-first-principles',
    'separate-before-serializing-shared-state',
    'sequence-verifiable-units',
    'subtract-before-you-add',
    'test-behavior-not-implementation',
    'type-system-discipline',
  ].map((name) => `.agents/skills/principle-${name}/SKILL.md`),
];

function assertWorkflowExecutor(value: string): WorkflowExecutor {
  if (validExecutors.has(value as WorkflowExecutor)) return value as WorkflowExecutor;
  throw new Error(`Invalid --executor value "${value}". Expected one of: local, antigravity, codex.`);
}

export function resolveAgentStateDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.NODEBRAID_AGENT_STATE_DIR?.trim();
  if (override) return resolve(override);
  const codexHome = env.CODEX_HOME?.trim();
  if (codexHome) return join(resolve(codexHome), 'local-workflows', 'nodebraid');
  const home = env.HOME?.trim() || env.USERPROFILE?.trim() || homedir();
  return join(resolve(home), '.codex', 'local-workflows', 'nodebraid');
}

export function resolveWorkflowExecutor(explicit?: string, env: NodeJS.ProcessEnv = process.env): WorkflowExecutor {
  if (explicit !== undefined) return assertWorkflowExecutor(explicit);
  return env.CODEX_THREAD_ID?.trim() ? 'codex' : 'local';
}

export function parseWorkflowCheckArgs(argv: readonly string[]): ParsedCheckArgs {
  let local = false;
  let executor: WorkflowExecutor | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--local') {
      local = true;
    } else if (arg === '--executor') {
      if (executor !== undefined) throw new Error('Duplicate --executor option.');
      const next = argv[++i];
      if (next === undefined) {
        throw new Error('Missing value for --executor. Expected one of: local, antigravity, codex.');
      }
      executor = assertWorkflowExecutor(next);
    } else if (arg.startsWith('--executor=')) {
      if (executor !== undefined) throw new Error('Duplicate --executor option.');
      executor = assertWorkflowExecutor(arg.slice('--executor='.length));
    } else {
      throw new Error(
        `Unknown argument "${arg}". Usage: check-agent-workflows [--local] [--executor <local|antigravity|codex>]`,
      );
    }
  }
  if (executor !== undefined && !local) {
    throw new Error('--executor requires --local.');
  }
  return executor === undefined ? { local } : { local, executor };
}

function defaultRunCommand(command: string, args: string[], env: NodeJS.ProcessEnv): CommandResult {
  const result = spawnSync(command, args, { encoding: 'utf8', env });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error,
  };
}

function parseGitUserSection(configContent: string): { name?: string; email?: string } {
  let inUser = false;
  let name: string | undefined;
  let email: string | undefined;
  for (const rawLine of configContent.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const sectionMatch = /^\[([^\]]+)\](?:\s*[#;].*)?$/.exec(line);
    if (sectionMatch) {
      inUser = sectionMatch[1]!.trim().toLowerCase() === 'user';
      continue;
    }
    if (!inUser) continue;
    const kv = /^([a-zA-Z0-9-]+)\s*=\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1]!.toLowerCase();
    const rawValue = kv[2]!.trim();
    let value: string;
    if (rawValue.startsWith('"')) {
      const quoted = /^"((?:\\.|[^"\\])*)"(?:\s*[#;].*)?$/.exec(rawValue);
      value = (quoted ? quoted[1]!.replace(/\\(.)/g, '$1') : rawValue.replace(/^"|"$/g, '')).trim();
    } else {
      value = rawValue.replace(/\s*[#;].*$/, '').trim();
    }
    if (key === 'name' && value) name = value;
    if (key === 'email' && value) email = value;
  }
  return { name, email };
}

export function checkRepoLocalGitIdentity(rootDir: string): { configured: boolean; checked: boolean } {
  const dotGit = join(rootDir, '.git');
  if (!existsSync(dotGit)) return { configured: true, checked: false };
  let gitDir = dotGit;
  if (statSync(dotGit).isFile()) {
    const match = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'));
    if (!match) return { configured: false, checked: true };
    gitDir = resolve(rootDir, match[1]!.trim());
  }
  const configFiles: string[] = [];
  const commonDirFile = join(gitDir, 'commondir');
  if (existsSync(commonDirFile) && statSync(commonDirFile).isFile()) {
    const commonDir = resolve(gitDir, readFileSync(commonDirFile, 'utf8').trim());
    configFiles.push(join(commonDir, 'config'));
  }
  configFiles.push(join(gitDir, 'config'));
  configFiles.push(join(gitDir, 'config.worktree'));

  let name: string | undefined;
  let email: string | undefined;
  const seen = new Set<string>();
  for (const file of configFiles) {
    if (seen.has(file) || !existsSync(file) || !statSync(file).isFile()) continue;
    seen.add(file);
    const parsed = parseGitUserSection(readFileSync(file, 'utf8'));
    if (parsed.name) name = parsed.name;
    if (parsed.email) email = parsed.email;
  }
  return { configured: Boolean(name && email), checked: true };
}

export async function checkAgentWorkflows(options: WorkflowCheckOptions = {}): Promise<WorkflowCheckResult> {
  if (!options.local && options.executor !== undefined) {
    throw new Error('--executor requires --local.');
  }
  const rootDir = resolve(options.rootDir ?? '.');
  const env = options.env ?? process.env;
  const runCommand = options.runCommand ?? defaultRunCommand;

  for (const relativePath of requiredFiles) {
    if (!(await Bun.file(join(rootDir, relativePath)).exists())) {
      throw new Error(`Missing local workflow source: ${relativePath}`);
    }
  }

  // Hosted API execution must remain absent regardless of which local executor is active.
  // Use node:fs instead of Bun.Glob so dot-directories like .github/ are always scanned across Bun versions.
  const workflowsDir = join(rootDir, '.github', 'workflows');
  if (existsSync(workflowsDir) && statSync(workflowsDir).isDirectory()) {
    const entries = readdirSync(workflowsDir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const entry of entries) {
      if (!/\.(?:ya?ml|md)$/.test(entry.name) || entry.isDirectory()) continue;
      const fullPath = join(workflowsDir, entry.name);
      if (!entry.isFile() && !statSync(fullPath).isFile()) continue;
      const relativePath = `.github/workflows/${entry.name}`;
      const source = readFileSync(fullPath, 'utf8');
      if (/CODEX_API_KEY|OPENAI_API_KEY|github\/gh-aw|pr-feedback\.lock\.yml/.test(source)) {
        throw new Error(`Hosted API execution remains in ${relativePath}; local agent workflow must not dispatch it.`);
      }
    }
  }

  if (!options.local) {
    return { mode: 'repo' };
  }

  if (env.CODEX_API_KEY || env.OPENAI_API_KEY) {
    throw new Error(
      'API-key environment variables (CODEX_API_KEY/OPENAI_API_KEY) are set; local workflow forbids paid API keys.',
    );
  }

  const gitIdentity = checkRepoLocalGitIdentity(rootDir);
  if (gitIdentity.checked && !gitIdentity.configured) {
    throw new Error(
      'Repository-local git user.name and user.email must be configured (`git config --local user.name ... && git config --local user.email ...`) so public commits never fall back to global ~/.gitconfig.',
    );
  }

  const executor = resolveWorkflowExecutor(options.executor, env);
  if (executor === 'codex') {
    const result = runCommand('codex', ['login', 'status'], env);
    if (result.error) {
      throw new Error(`Unable to run codex CLI for local Codex check: ${result.error.message}`);
    }
    if (result.status !== 0 || !`${result.stdout}${result.stderr}`.includes('Logged in using ChatGPT')) {
      throw new Error(
        'Local Codex is not authenticated with ChatGPT. Complete `codex login` before running with --executor codex.',
      );
    }
  } else {
    const result = runCommand('gh', ['auth', 'status'], env);
    if (result.error) {
      throw new Error(`Unable to run GitHub CLI (gh) for local check: ${result.error.message}`);
    }
    if (result.status !== 0) {
      throw new Error('GitHub CLI is not authenticated. Complete `gh auth login` before running the local workflow.');
    }
  }

  return { mode: 'local', executor, stateDir: resolveAgentStateDir(env) };
}

if (import.meta.main) {
  const parsed = parseWorkflowCheckArgs(process.argv.slice(2));
  const result = await checkAgentWorkflows(parsed);
  if (result.mode === 'local') {
    console.log(
      `Local agent workflow verified (executor: ${result.executor}; state dir: ${result.stateDir}); no hosted API workflow is active in this checkout.`,
    );
  } else {
    console.log('Local agent workflow sources verified; no hosted API workflow is active in this checkout.');
  }
}
