# NodeBraid

English | [简体中文](./README.zh-CN.md)

**A plugin-based, renderer-agnostic flow canvas engine for TypeScript.**

Build node editors with independent document state, interaction, layout, and
rendering. Compose the capabilities you need, choose a Renderer Provider, and
keep your application's node types, data, and UI under your control.

[Documentation](https://zwkang.github.io/nodebraid/en/) ·
[Quick Start](#quick-start) ·
[Capabilities](https://zwkang.github.io/nodebraid/en/capabilities/) ·
[Architecture](./ARCHITECTURE.md)

> **Pre-release:** the `@nodebraid/*` packages are not yet published to npm.
> Use a source checkout. NodeBraid provides a canvas engine and a developer
> reference application; a product-level editor shell, automatic/cloud
> persistence, and collaboration are not available yet.

## What you can build with it

| Capability         | Available today                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Graph state        | Nodes and Edges, atomic Transactions, revision-bound queries, reversible Change Sets, and pure geometry/Viewport helpers.                                                                                                                                                                                                                                                                                                      |
| Canvas interaction | Selection, Box Selection, multi-Node Drag with optional grid snapping, Pan, Wheel Zoom, Port-aware or node-level Edge Connection/Reconnection with feedback, and an extensible Tool Host.                                                                                                                                                                                                                                      |
| Editing            | Node creation and one-shot placement, source-guarded Node/Edge data editing, Delete Selection, Duplicate Selection, Clipboard Copy/Paste, 6-way alignment / 2-way equal-gap distribution & arrow-key nudging (`@nodebraid/plugin-arrange`), and bounded/coalescing Undo/Redo.                                                                                                                                                  |
| Rendering          | Official SVG (`@nodebraid/renderer-svg`, including `viewportCulling`-independent offscreen SVG/PNG snapshot export) and zero-dependency native HTML5 Canvas 2D (`@nodebraid/renderer-canvas2d`) Renderer Providers with custom node rendering, readable orthogonal/Bezier Edges (arrows, labels, reconnection handles), spatial-indexed culling/hit-testing, HiDPI/context recovery, transient overlays, and normalized input. |
| Layout             | Dagre full layout; ELK full and incremental layout with Fixed Node support.                                                                                                                                                                                                                                                                                                                                                    |
| Document files     | Versioned complete-graph serialization with application-owned data codecs and atomic History baseline restoration; local drafts and manual export/import in the example.                                                                                                                                                                                                                                                       |
| React integration  | React 18/19 Runtime mount/disposal, SSR-compatible Snapshot Hooks with fine-grained selectors, and generic `useServiceSnapshot`.                                                                                                                                                                                                                                                                                               |
| Extensibility      | Typed Commands and Runtime Services, Plugin lifecycle ownership, and structured diagnostics.                                                                                                                                                                                                                                                                                                                                   |

Layout arranges Nodes while preserving Port connections; Port geometry does not
participate in the layout algorithms. Custom SVG content retains rectangular
hit bounds. React Snapshot Hooks support SSR while `useRuntimeMount()` remains
pending until client mount; adapters for other UI frameworks are not available
yet. See [Current Status](https://zwkang.github.io/nodebraid/en/status) for the
full capability boundaries.

## Quick Start

Requires **Node.js ≥ 22.13.0** and **Bun ≥ 1.2.19**. Run commands from the repository root.

```bash
git clone https://github.com/ZWkang/nodebraid.git
cd nodebraid
bun install
bun run example:dev
```

Open the address printed by the dev server and navigate to `/basic-svg` (SVG backend) or `/canvas2d` (Canvas 2D backend). The
Examples Application builds its workspace dependencies automatically and lets you
try node/edge creation and editing (including double-click inline node titles),
selection, grid-snapped dragging, arrow-key nudging, multi-node align/distribute,
connections and reconnection, copy/paste, Undo/Redo, manual Dagre `LR`/`TB`
layout, Minimap and node search, local draft recovery, JSON document
export/import, and standalone SVG export.

The example runs locally; the [Interactive Example guide](https://zwkang.github.io/nodebraid/en/guide/interactive-example)
explains its controls. Its UI is application code,
not a product editor bundled with the engine.

### Run the headless example

To exercise the Plugin Host and a Kernel Transaction without opening a browser:

```bash
bun run docs:quick-start
```

This builds `@nodebraid/core` and its dependencies, then runs the
[same example used by the documentation](./website/examples/quick-start.ts).
Expected output:

```text
revision=1 nodes=1
```

## How the pieces fit

- **Kernel owns the Document.** Nodes and Edges change through atomic Transactions.
  Session owns Selection and Viewport separately; History records document changes.
- **Plugins compose a Canvas Runtime.** `createPluginHost()` starts empty.
  `createBasicCanvasPlugin(rendererFactory, options?)` explicitly combines Kernel,
  Port, Command, Node Editing, Session, Renderer, Interaction, and History.
- **Applications choose Providers and own product behavior.** Select the Renderer
  Factory, add Layout, Duplicate Selection, or Clipboard Plugins as needed, and
  supply node data, codecs, clipboard transport, and UI.

Use `@nodebraid/core` as the public entry point for backend-neutral APIs:

```ts
import { createPluginHost, createBasicCanvasPlugin } from '@nodebraid/core';
```

Concrete Providers such as `@nodebraid/renderer-svg`, `@nodebraid/renderer-canvas2d`, `@nodebraid/layout-dagre`, and
`@nodebraid/layout-elk`, plus `@nodebraid/adapter-react`, have their own imports.
Core does not select or re-export a default Renderer or Layout Provider.

| Start here                                                                                                                                                                                         | Purpose                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| [Core](./packages/core/README.md) · [Basic Composition](./packages/preset-basic/README.md)                                                                                                         | Public APIs and a ready-to-compose set of canvas capabilities.        |
| [Kernel](./packages/kernel/README.md) · [Document](./packages/document/README.md)                                                                                                                  | Graph invariants, Transactions, and complete document files.          |
| [Plugin Host](./packages/runtime-cordis/README.md) · [Diagnostics](./packages/diagnostics/README.md)                                                                                               | Service dependencies, lifecycle, and observable failures.             |
| [Command](./packages/plugin-command/README.md) · [Session API](./packages/session-api/README.md) · [Session](./packages/plugin-session/README.md) · [History](./packages/plugin-history/README.md) | Actions, Selection/Viewport geometry helpers, and Undo/Redo.          |
| [Interaction](./packages/plugin-interaction/README.md) · [Port](./packages/plugin-port/README.md)                                                                                                  | Gestures, grid snap, Tool Host, shortcuts, and Port definitions.      |
| [Validation API](./packages/validation-api/README.md) · [Validation Plugin](./packages/plugin-validation/README.md)                                                                                | Incremental renderer-independent graph validation rules.              |
| [Node Editing](./packages/plugin-node-editing/README.md) · [Duplicate Selection](./packages/plugin-duplicate-selection/README.md) · [Clipboard](./packages/plugin-clipboard/README.md)             | Node/Edge editing behaviors and application-owned inputs.             |
| [Renderer API](./packages/renderer-api/README.md) · [SVG Renderer](./packages/renderer-svg/README.md) · [Canvas 2D Renderer](./packages/renderer-canvas2d/README.md)                               | Backend-neutral rendering contracts, SVG, and Canvas 2D providers.    |
| [Layout API](./packages/layout-api/README.md) · [Layout Plugin](./packages/plugin-layout/README.md) · [Dagre](./packages/layout-dagre/README.md) · [ELK](./packages/layout-elk/README.md)          | Layout computation and atomic application of results.                 |
| [React Adapter](./packages/adapter-react/README.md) · [Example source](./examples/app/src/)                                                                                                        | React 18/19 lifecycle, selector/SSR hooks, and reference application. |

The [Module Index](https://zwkang.github.io/nodebraid/en/modules/) covers all
packages, including the standalone value contracts and Runtime adapters.

## Development

The monorepo uses Bun, TypeScript/tsgo, oxlint, and Prettier. Real-browser tests
use the pinned `agent-browser` with Chromium. The Examples Application uses
React, TanStack Router, shadcn with Base UI, Tailwind CSS, and Vite.

Install Chromium before running browser checks or the full repository check:

```bash
bunx agent-browser install
```

On Linux CI, use `bunx agent-browser install --with-deps`.

| Command                              | Purpose                                                                            |
| ------------------------------------ | ---------------------------------------------------------------------------------- |
| `bun run example:dev`                | Build dependencies and start the interactive example.                              |
| `bun run example:check`              | Build, type-check, and browser-test the example.                                   |
| `bun run dev`                        | Watch-build the root entry; this does not start the example.                       |
| `bun run build`                      | Build the root entry and public workspace packages.                                |
| `bun run check:affected --plan`      | Show checks selected for the current changes.                                      |
| `bun run check:affected`             | Run selected development checks, including working-tree changes.                   |
| `bun run check:affected --base main` | Select checks from the merge-base with `main` and working-tree changes.            |
| `bun run check`                      | Run the full lint, format, build, type, unit, browser, and documentation checks.   |
| `bun run perf:baseline`              | Build dependencies and run the Headless + Chromium/CDP performance baseline suite. |
| `bun run perf:compare`               | Compare two same-host baseline JSON reports (`base.json head.json`).               |
| `bun run perf:smoke`                 | Run tiny-graph smoke verification across all performance baseline scenarios.       |
| `bun run docs:dev`                   | Start the documentation site locally.                                              |
| `bun run docs:check`                 | Validate documentation, run the Quick Start, and build the site.                   |
| `bun run docs:preview`               | Preview the built documentation site.                                              |
| `bun run format`                     | Format supported files.                                                            |

Run an individual package's normal scripts from the root; they prepare required
workspace dependencies. The `:self` scripts are internal steps for already-built dependencies.

```bash
bun run --filter '@nodebraid/core' build
bun run --filter '@nodebraid/core' test
```

Affected checks support the development loop; they do not replace full delivery
verification. See [AGENTS.md](./AGENTS.md) for individual checks, package commands,
and contribution requirements.

### Repository map

```text
packages/       Public @nodebraid/* packages
examples/app/   Private React Examples Application
website/        Bilingual documentation and the shared Quick Start
src/            Root TypeScript entry
benchmarks/     Headless and Chromium/CDP performance baseline integration suite
tests/          Cross-package and tooling tests
scripts/        Build, verification, and local workflow tools
docs/           Architecture decisions and contributor workflows
```

### Contributing and agent workflows

Start with [AGENTS.md](./AGENTS.md), the [domain glossary](./CONTEXT.md), and
relevant [architecture decisions](./docs/adr/). Each new requirement uses one
GitHub spec Issue and one PR to `main`; implementation tickets stay in the local
run. Follow the [Issue tracker conventions](./docs/agents/issue-tracker.md).

Executor-agnostic local agent workflows (compatible with Antigravity and Codex,
with only one active scheduler at a time) handle investigation, implementation,
independent Standards/Spec review, and PR feedback repairs without hosted model
API keys. GitHub holds the canonical Issues, PRs, and CI. Setup, state directory
override (`NODEBRAID_AGENT_STATE_DIR`), and commands live in
[Agentic workflows](./docs/agents/agentic-workflows.md); verification follows the
[capability map](./.agents/skills/control-nodebraid/references/capabilities.md),
[PR evidence workflow](./docs/agents/pr-evidence.md), and
[PR risk policy](./.agents/skills/pr-risk/SKILL.md).

The [Checks workflow](./.github/workflows/test.yml) deploys the documentation
artifact after a successful full check on pushes to `main` or manual runs on
`main`. GitHub Pages must use **GitHub Actions** as its source.

## License

[MIT](./LICENSE)
