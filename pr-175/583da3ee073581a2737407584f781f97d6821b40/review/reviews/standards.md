What this change does: Makes local agent workflow preflight (scripts/check-agent-workflows.ts) executor-agnostic (default/Antigravity verifies gh auth status; --executor codex or CODEX_THREAD_ID verifies codex login status), adds resolveAgentStateDir (NODEBRAID_AGENT_STATE_DIR -> CODEX_HOME -> HOME/USERPROFILE/homedir()), covers scripts/check-agent-workflows.ts in tsconfig.agents.json with unit/CLI tests, and updates workflow docs with single-source rule ownership in docs/agents/agentic-workflows.md.

Re-review verification at 583da3ee:
- Finding 1 resolved: WorkflowCheckResult is now a discriminated union ({ mode: 'repo' } | { mode: 'local'; executor; stateDir }) and checkAgentWorkflows returns { mode: 'repo' } before calling resolveAgentStateDir(env) (repo-only mode never invokes os.homedir()).
- Finding 2 resolved: AGENTS.md, .agents/workflows/local-agent.md, and docs/agents/issue-tracker.md delegate state-dir fallback and agents:local-check rules via concise pointers to docs/agents/agentic-workflows.md.
- Finding 3 resolved: tests/agent-workflow-check.test.ts directly asserts blank CODEX_HOME, USERPROFILE fallback, and { mode: 'repo' } with empty env.
- Also verified: CLI arg edge cases, token non-leakage on pass/fail, hosted API workflow scan, skills-lock.json untouched, tsconfig.agents.json scoped to scripts/check-agent-workflows.ts, and connected callers.

Verdict: passed.