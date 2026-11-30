What this change does: Replaces Bun.Glob('.github/workflows/*') in scripts/check-agent-workflows.ts with deterministic node:fs directory scanning (existsSync, readdirSync with withFileTypes, code-unit sort, statSync, readFileSync) so dot-directories like .github/workflows are always scanned on Bun 1.2.19 CI as well as newer runtimes, and expands tests/agent-workflow-check.test.ts to cover .yml/.yaml/.md/dotfile workflows and benign subdirectories.

Re-review verification at 78367fd8:
- Dot-directory & filename coverage: readdirSync enumerates all entries including dotfiles (.hosted-lock.yml) and .yml/.yaml/.md across Bun versions with deterministic code-unit sort.
- Filesystem edge cases: benign directories (nested.yml/) and non-regular files are skipped without EISDIR; file symlinks are followed and scanned; broken symlinks fail closed.
- All earlier Standards fixes remain intact (WorkflowCheckResult discriminated union, repo-only mode skipping os.homedir(), single-source doc ownership in docs/agents/agentic-workflows.md, skills-lock.json untouched, tsconfig.agents.json clean, token non-leakage preserved).

Verdict: passed.