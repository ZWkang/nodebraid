# Repository Guidelines

## Agent skills

### Issue tracker

每个新需求/spec 在 `ZWkang/nodebraid` 使用一个 GitHub Issue 和一个面向 main 的 PR。Issue 保存规格、讨论和验收；实施 ticket 只保留在本地 run 的计划及完成记录中，多次提交和内部协作持续更新同一个 PR。开始需求整理、拆票、实现或审查前，先读取 [Issue tracker 约定](docs/agents/issue-tracker.md)。`.scratch/` 仅保留历史资料。

GitHub 继续作为事实源；完整读取需求/spec 及相关任务后，将只读副本与历史版本保存到本地状态目录的 `issues/`（解析规则见 [agentic-workflows.md](docs/agents/agentic-workflows.md#命令契约)），便于本地查看和归档。副本不回写 GitHub，不作为实时执行资格依据。

### Domain docs

本仓库使用单一领域上下文。探索代码前，按 [Domain docs 约定](docs/agents/domain.md) 读取根目录 `CONTEXT.md` 和相关 `docs/adr/`。

### Capability verification

选择验证命令、复现画布交互或收集验收证据时，使用 [control-nodebraid](.agents/skills/control-nodebraid/SKILL.md) 及其能力验证地图，复用现有公共 seam 测试、浏览器 suite 和 Examples Application。

### Engineering principles

设计、实现、调试与审查按[项目工程原则](docs/agents/principles.md)的触发条件读取对应 `principle-*` 正文。24 条原则均为项目维护版，按场景使用；既有需求、ADR、公共契约与授权边界约束取舍。委派时传递适用原则路径，继续使用现有流程和验证入口。

## AI 工作流

新任务先与用户确认 grill、spec、领域文档和公共测试 seam；确认后，Agent 自主拆分任务、审查计划、实现、验证和双轴 code review，无需逐票再次确认。需求、公开契约或架构决策变化时回到前期讨论。

Issue 调查、自主交付和 PR 反馈修复由执行器无关的本地代理工作流执行（兼容 Antigravity 与 Codex，任一时刻只运行一个主动调度器）；GitHub 保留任务记录和工程 CI。每条规则只在一处维护：

- [local-agent.md](.agents/workflows/local-agent.md)：执行协议，包括资格、实现、发布、反馈修复和按根因合并同类缺陷。
- [agentic-workflows.md](docs/agents/agentic-workflows.md)：运行环境、`agents:run` 等命令契约和 GitHub 合并门禁。
- [issue-tracker.md](docs/agents/issue-tracker.md)：Issue 约定、标签、`Refs #N`/`Fixes #N` 与关闭规则。
- [pr-risk](.agents/skills/pr-risk/SKILL.md)：风险分级与合并路由；分级规则及执行权限变更本身属于 high。
- [PR 证据](docs/agents/pr-evidence.md)：审查报告、界面证据、隐私红线与发布回执。
- 复盘：用户说 retro 或 reflect 时使用 `retro`（改进环境与工作流）或 `reflect`（把经验落到 skill），本仓库的落地规则见 local-agent.md 的 Workflow retrospective。
- [legacy-recovery.md](docs/agents/legacy-recovery.md)：旧父子 Issue、叠加 PR 和旧 run，仅在恢复历史工作时读取。

`CONTEXT.md` 是唯一领域词汇表，skill 提到 `GLOSSARY.md` 时读取它。实现阶段应用项目级 `ponytail` 的 full 模式，Standards review 同时使用 `ponytail-review`；不删必要的错误处理、验证或框架 seam。可见 Canvas 变更和浏览器验证维护使用项目级 [verify-nodebraid](.agents/skills/verify-nodebraid/SKILL.md)。

开发循环使用 `bun run check:affected`，定向通过不算完成交付；托管交付的全量 `bun run check` 只由 `agents:run verify` 执行，GitHub CI 另行全量检查。

- `bun run agents:check`：检查本地工作流协议、skills 和残留的托管 API 执行入口；CI 在完整工程检查前执行。
- `bun run agents:local-check [-- --executor local|antigravity|codex]`：执行本地执行器预检、校验仓库本地 Git 身份（避免回退全局 `~/.gitconfig`）并拒绝付费 API-key 环境变量；模式与校验规则见 agentic-workflows.md。
- `bun run agents:scan [base-sha]`：在已 fetch 的干净 main worktree 记录固定 SHA 调查范围。
- `bun run agents:run <mode> ...`：`archive-issue`、`normalize`、`reconcile`、`prepare`、`frontier`、`inspect`、`verify`、`publication`、`evaluate`；参数与输入契约见 agentic-workflows.md。
- `bun run agents:discovery init|sync|finish <queue.json> [report.json]`：维护按公共 seam 保存的调查待办。
- `bun run agents:typecheck`：检查本地工作流命令及其共享状态模块的 TypeScript 类型；包含在完整工程类型检查中。
- `bun run agents:preview --base <sha> (--out <empty-dir> | --plan) [--all]`：在干净提交上采集 Examples Application 场景、截图、录屏与 manifest，失败证据也保留；`--plan` 只输出选中场景。
- `bun run agents:report <run-dir> <output-dir>`：生成绑定发布 head 的完整审查/验证报告和声明日志；可追加到同一 preview 目录，只创建新文件。
- `bun run agents:publish-evidence prepare <dir> <repository> <pr> <head>`：生成发布计划（供已连接 GitHub 工具或已认证 `gh api` 执行）；已有 `GITHUB_TOKEN` 和 `GITHUB_REPOSITORY` 时，使用 `bun run agents:publish-evidence <dir> <pr> <head>` 实际发布、回读并写入发布回执。
- `bun run agents:publish-evidence preflight`：CI 下载 artifact 前只读检查源 PR 资格；已关闭或过期 head 明确记录 `not-applicable` 并禁用发布，读取或身份错误仍失败。
- `bun test tests/agent-workflow-check.test.ts`：验证本地工作流源码、执行器预检与状态目录解析。
- `bun test tests/pr-feedback.test.ts`：验证 PR 当前 head 的 CI／review 状态、反馈去重和交接校验。
- `bun test tests/defect-scan.test.ts`：验证主动调查的固定 SHA 和成功运行基线。

GitHub 写入使用已连接工具或已认证 `gh`／Git client，不复制订阅登录文件或连接器凭据。公开证据、PR 正文、评论与提交严格遵守 [隐私与本地信息红线](docs/agents/pr-evidence.md#隐私与本地信息红线)，严禁发布本机路径、用户名、主机信息、本地 Agent/IDE 目录、真实邮箱或凭据，且不得绕过 `agents:publish-evidence` 手工推送未校验的证据。修改本地工作流后格式化并执行 `agents:check` 及相关状态测试。GitHub 不保留 API Agent 或 gh-aw 编译入口。

## 项目结构与模块组织

仓库采用 Bun 驱动的 TypeScript monorepo 结构。根级产品代码放在 `src/`，测试放在 `tests/` 并镜像源码目录；独立工作区包放在 `packages/`。文档使用 `docs/`，静态资源使用 `assets/`。入口文件和共享工具配置保留在仓库根目录。不要提交 `dist/`、`node_modules/` 等生成目录、依赖缓存或本地 IDE 配置；新增工具时同步维护 `.gitignore`。

## 构建、测试与本地开发

使用 Bun 1.2.19 或更高版本。可复现命令如下：

- `bun install`：安装依赖并启用 Git hooks。
- `bunx agent-browser install`：安装 React Adapter 与 SVG Renderer 真实浏览器测试所需的 Chromium；Linux CI 使用 `bunx agent-browser install --with-deps`。
- `bun run dev`：监听根入口并持续构建到 `dist/`。
- `bun run example:dev`：构建公共依赖并单独启动 React/TanStack Router Examples Application。
- `bun run example:build`：生产构建私有 `@nodebraid/examples` Workspace Application。
- `bun run example:test`：构建并通过真实 Chromium 验收 Basic SVG Example 的页面与 Canvas 交互。
- `bun run example:check`：执行 Examples Application 类型检查、生产构建和浏览器验收。
- `bun run docs:dev`：启动中文默认、English 可切换的 Documentation Site 本地开发服务器。
- `bun run docs:quick-start`：构建公共 facade 依赖并执行站点展示的真实 Quick Start。
- `bun run docs:build`：生产构建 VitePress Documentation Site。
- `bun run docs:check`：校验公开内容、执行 Quick Start 并生产构建站点。
- `bun run docs:preview`：本地预览已经生产构建的 Documentation Site。
- `bun run build`：构建根入口，再按依赖拓扑构建公共 facade、Layout Providers、SVG Renderer、React Adapter 及其 workspace 依赖。
- `bun run typecheck`：先构建 workspace package-name 类型解析所需的依赖声明，再检查根 TypeScript project 和所有 `@nodebraid/*` workspace。
- `bun run --filter '@nodebraid/diagnostics' build`：构建零依赖 Diagnostics 契约、运行声明隔离检查并验证 package-name import。
- `bun run --filter '@nodebraid/spatial-index' build`：构建零依赖 Spatial Index 契约、运行声明隔离检查并验证 package-name import。
- `bun run --filter '@nodebraid/edge-routing' build`：构建零依赖渲染器无关 Edge Routing 算法包、运行声明隔离检查并验证 package-name import。
- `bun run --filter '@nodebraid/plugin-kernel' build:dependencies`：按 Kernel、Runtime 顺序生成 Kernel Runtime Plugin 构建与类型检查所需的 workspace 声明。
- `bun run --filter '@nodebraid/plugin-command' build:dependencies`：生成 Command Runtime Plugin 构建与类型检查所需的 Runtime workspace 声明。
- `bun run --filter '@nodebraid/layout-api' build:dependencies`：生成 Layout API 构建与类型检查所需的 Kernel workspace 声明。
- `bun run --filter '@nodebraid/plugin-layout' build:dependencies`：生成 Layout Runtime Plugin 构建与类型检查所需的 Layout API、Kernel Plugin 与 Command Plugin workspace 声明。
- `bun run --filter '@nodebraid/layout-dagre' build:dependencies`：生成 Dagre Layout Provider 构建与类型检查所需的 Layout API workspace 声明。
- `bun run --filter '@nodebraid/layout-elk' build:dependencies`：生成 ELK Layout Provider 构建与类型检查所需的 Layout API workspace 声明。
- `bun run --filter '@nodebraid/plugin-session' build:dependencies`：生成 Session Runtime Plugin 构建与类型检查所需的 Kernel、Runtime 与 Kernel Plugin workspace 声明。
- `bun run --filter '@nodebraid/session-api' build:dependencies`：生成 Session 值契约所需的 Kernel workspace 声明。
- `bun run --filter '@nodebraid/interaction-api' build:dependencies`：生成 Interaction Projection 值契约所需的 Kernel、Port 与 Session API workspace 声明。
- `bun run --filter '@nodebraid/port-api' build:dependencies`：生成 Port 值契约所需的 Kernel workspace 声明。
- `bun run --filter '@nodebraid/plugin-port' build:dependencies`：生成 Port Runtime Plugin 所需的 Port API 与 Runtime workspace 声明。
- `bun run --filter '@nodebraid/validation-api' build:dependencies`：生成 Validation 值契约所需的 Kernel workspace 声明。
- `bun run --filter '@nodebraid/plugin-validation' build:dependencies`：生成 Validation Runtime Plugin 所需的 Validation API、Port 与 Kernel Plugin workspace 声明。
- `bun run --filter '@nodebraid/renderer-api' build:dependencies`：生成 Renderer 协议所需的 Diagnostics、Kernel、Port 与 Session API workspace 声明。
- `bun run --filter '@nodebraid/plugin-renderer' build:dependencies`：生成 Renderer Runtime Plugin 所需的 Renderer API、Port、Kernel 与 Session Plugin workspace 声明。
- `bun run --filter '@nodebraid/plugin-interaction' build:dependencies`：生成 Interaction Runtime Plugin 所需的 Command、Kernel、Port、Session 与 Renderer Plugin workspace 声明。
- `bun run --filter '@nodebraid/plugin-interaction' build:test-dependencies`：在生产依赖之外生成 Interaction 公共 seam 测试所需的 History Plugin workspace 声明。
- `bun run --filter '@nodebraid/document' build:dependencies`：生成完整 Document 编解码模块所需的 Kernel workspace 声明。
- `bun run --filter '@nodebraid/canvas-fragment' build:dependencies`：生成纯 Canvas Fragment 值契约所需的 Kernel workspace 声明。
- `bun run --filter '@nodebraid/plugin-duplicate-selection' build:dependencies`：生成 Duplicate Selection Behavior 与 Shortcut Plugin 构建所需的 Command、Kernel、Session 与 Interaction workspace 声明。
- `bun run --filter '@nodebraid/plugin-duplicate-selection' build:test-dependencies`：在生产依赖之外生成 Duplicate Selection 公共 seam 测试所需的 History Plugin workspace 声明。
- `bun run --filter '@nodebraid/plugin-clipboard' build:dependencies`：生成 Clipboard Behavior 与 Shortcut Plugin 构建所需的 Fragment、Command、Kernel、Session 与 Interaction workspace 声明。
- `bun run --filter '@nodebraid/plugin-clipboard' build:test-dependencies`：在生产依赖之外生成 Clipboard 联合公共 seam 测试所需的 Duplicate Selection 与 History Plugin workspace 声明。
- `bun run --filter '@nodebraid/plugin-arrange' build:dependencies`：生成 Arrange 与 Arrow Nudge Plugin 构建所需的 Diagnostics、Kernel、Command、History、Interaction、Kernel Plugin、Session Plugin 与 Runtime workspace 声明。
- `bun run --filter '@nodebraid/plugin-arrange' build:test-dependencies`：在生产依赖之外生成 Arrange 与 Arrow Nudge 公共 seam 测试所需的 Port、Renderer Plugin 与 Preset Basic workspace 声明。
- `bun run --filter '@nodebraid/renderer-svg' build:dependencies`：生成 SVG Renderer Provider 生产构建所需的 Renderer API 及其传递 workspace 声明。
- `bun run --filter '@nodebraid/renderer-svg' build:test-dependencies`：生成 Renderer Plugin、Interaction、History 与 Renderer 公共 seam 浏览器场景所需的全部 workspace 声明。
- `bun run --filter '@nodebraid/renderer-canvas2d' build:dependencies`：生成 Canvas 2D Renderer Provider 生产构建所需的 Renderer API 及其传递 workspace 声明。
- `bun run --filter '@nodebraid/renderer-canvas2d' build:test-dependencies`：生成 Canvas 2D 契约、HiDPI、context loss/restore、大规模图基准与跨后端对等浏览器场景所需的全部 workspace 声明。
- `bun run --filter '@nodebraid/plugin-node-editing' build:dependencies`：生成 Node Editing 所需的 Kernel、Command 与 Plugin Host workspace 声明。
- `bun run --filter '@nodebraid/plugin-node-editing' build:test-dependencies`：另准备公共 Command/History 组合测试所需的 History workspace 声明。
- `bun run --filter '@nodebraid/plugin-grouping' build:dependencies`：生成 Node Grouping 所需的 Diagnostics、Kernel、Command 与 Plugin Host workspace 声明。
- `bun run --filter '@nodebraid/plugin-grouping' build:test-dependencies`：另准备公共 Command/History 组合测试所需的 History workspace 声明。
- `bun run --filter '@nodebraid/plugin-history' build:dependencies`：生成 History Runtime Plugin 构建与类型检查所需的 Command 与 Kernel Plugin workspace 声明。
- `bun run --filter '@nodebraid/preset-basic' build:dependencies`：生成 Basic Canvas Composition 所需的 Interaction、History 及其传递 workspace 声明。
- `bun run --filter '@nodebraid/adapter-react' build:dependencies`：生成 React Adapter 构建与类型检查所需的 Kernel、Session 与 History Plugin workspace 声明。
- `bun run --filter '@nodebraid/adapter-react' test:browser`：构建 React Adapter 并通过真实 Chromium 验证 Runtime mount/unmount/remount、Strict Mode、竞态取消、失败与 Snapshot projection。
- `bun run format`：使用 Prettier 格式化支持的文件。
- `bun run test`：运行 Bun 测试。
- `bun run test:browser`：通过仓库锁定的 `agent-browser` 在真实 Chromium 中运行 React Adapter、SVG Renderer、Canvas 2D Renderer 公共 seam 与跨后端对等测试以及性能基线浏览器 smoke。
- `bun run perf:baseline [-- --layer headless|browser|all --tier small|medium|large|xlarge|all --scenario <id,...> --out <path.json>]`：构建所需 workspace 并运行 Headless 与真实 Chromium/CDP 性能基线集成套件（默认跑 `small`/`medium`/`large`，`xlarge` 为按需压力档），输出结构化 JSON（默认 `.tmp/perf/`）与 Markdown 摘要。
- `bun run perf:compare <base.json> <head.json> [-- --threshold <pct> --fail-on-regression]`：比较同机同环境采集的两份基线报告并标注提升、回归与高方差噪声。
- `bun run perf:smoke`：构建所需 workspace 并以极小图（`12N/18E`）运行全部 Headless 与浏览器性能基线场景以校验正确性。
- `bun run check:affected`：默认比较 `HEAD`，包含暂存、未暂存和未跟踪文件，按影响范围运行开发检查。
- `bun run check:affected --base main`：从 `main` 与 `HEAD` 的 merge-base 比较分支及工作区变更。
- `bun run check:affected --plan`：只展示变更、受影响包、测试与检查范围，不执行检查；可与 `--base` 组合。
- `bun run check`：依次运行 lint、格式检查、一次 workspace 拓扑构建、根入口构建、类型检查、Bun 测试、React Adapter／SVG Renderer／Canvas 2D Renderer／Example 真实浏览器测试和 Documentation Site 检查。

`check:affected` 沿 workspace 的生产和开发依赖纳入消费者，并从根组合测试的静态 import（含本地 fixture）选择相关测试。`website/` 变更或影响到 `@nodebraid/core` 时检查文档；共享工具、workflow、无法映射到 workspace 的非 Markdown 文件，以及 Agent 工作流 Markdown、`AGENTS.md` 变更运行全量。workspace 和 website 之外的其他 Markdown 只检查格式。

`scripts/build-workspaces.ts` 按生产依赖拓扑调度，每次调用内每个 workspace 只构建一次，不做跨次缓存。完整检查先准备全部 workspace 产物，再复用 `:self` 步骤；这些内部步骤要求依赖产物已准备好。独立执行 package 时继续使用普通 `build`、`test`、`typecheck`、`test:browser` 入口，由它们准备所需依赖。

提交前至少运行：

- `git status --short`：确认变更范围和未跟踪文件。
- `git diff --check`：检查尾随空格及冲突标记。

若修改工具链或新增工作区脚本，请在本文件和 `README.md` 中同步记录准确命令。

## 编码风格与命名约定

优先采用所选语言的官方格式化工具，并将配置纳入版本控制。Markdown、YAML 和 JSON 使用两个空格缩进；源码遵循对应格式化器的默认规则。目录和普通文件使用 `kebab-case`，类型或组件使用 `PascalCase`，函数与变量使用该语言的惯用命名。避免无说明的缩写，并保持模块职责单一。

## 测试指南

常规测试使用 Bun 内置测试运行器，React Adapter 与 SVG Renderer 的生命周期、DOM、坐标及原生输入验收通过 `agent-browser` 驱动真实 Chromium；尚未设置覆盖率门槛。新增行为必须配套自动化测试；修复缺陷时先加入能复现问题的回归用例。Bun 测试文件使用 `tests/foo.test.ts` 命名，浏览器场景使用 `browser-tests/foo.browser.ts` 命名以避免被根 `bun test` 误发现。测试应可重复、无外部隐式依赖，并让失败直接暴露原因。

## 提交与拉取请求

历史目前只有 `Initial commit`，尚未形成稳定约定。提交信息使用简短祈使句，可采用 `feat: add flow parser`、`fix: reject invalid node` 等 Conventional Commit 前缀；每个提交只处理一个逻辑主题。

拉取请求需说明目的、主要改动和验证命令，关联相关 issue。涉及界面变化时附截图；涉及配置时列出新增环境变量，但不得提交密钥、令牌或个人配置。

## Issue 与 PR 讨论

涉及 Issue、PR 或其反馈的任务，先读取 [讨论工作流](docs/agents/discussion-workflow.md)；tracker 的存储与操作约定见 [issue-tracker.md](docs/agents/issue-tracker.md)。开始或恢复工作、提交审查结果和准备收尾时，读取相关讨论，将已确认的结论纳入需求与验证，并记录未决问题。处理反馈时关联原评论、改动和验证证据，区分已修改、已验证、已回复和等待复审。
