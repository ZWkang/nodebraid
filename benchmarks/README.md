# NodeBraid Performance Baseline Integration Suite

Reproducible, public-seam integration performance benchmarks covering both **Headless Runtime** (Bun) and **Real Chromium + CDP Browser Rendering** (`agent-browser`), built to establish comparable before/after baselines for large-graph optimization work (such as spatial indexing, incremental Kernel transactions, and future official Renderer Providers).

## Commands

Run from the repository root:

```bash
# Run full baseline matrix (headless + browser across small/medium/large tiers)
# Writes JSON to .tmp/perf/baseline-<timestamp>.json and prints a Markdown summary
bun run perf:baseline

# Run a single layer, tier, or comma-separated scenarios (xlarge is opt-in)
bun run perf:baseline --layer headless --tier medium
bun run perf:baseline --layer headless --tier xlarge
bun run perf:baseline --layer browser --tier small,medium --scenario svg-single-node-commit,svg-drag-frames
bun run perf:baseline --out .tmp/perf/base.json --markdown .tmp/perf/base.md

# Run fast smoke verification across all headless + browser scenarios (12N/18E)
bun run perf:smoke

# Compare two baseline JSON reports captured on the same machine/environment
bun run perf:compare .tmp/perf/base.json .tmp/perf/head.json
bun run perf:compare .tmp/perf/base.json .tmp/perf/head.json --threshold 10 --fail-on-regression
```

## Scale Tiers

| Tier     | Headless Graph      | Headless Warmup / Iters | Browser Graph      | Browser Warmup / Iters |
| -------- | ------------------- | ----------------------- | ------------------ | ---------------------- |
| `smoke`  | `12N / 18E`         | `1 / 2`                 | `12N / 18E`        | `1 / 2`                |
| `small`  | `100N / 150E`       | `2 / 9`                 | `100N / 150E`      | `2 / 7`                |
| `medium` | `1,000N / 2,000E`   | `2 / 7`                 | `500N / 1,000E`    | `1 / 5`                |
| `large`  | `5,000N / 10,000E`  | `1 / 5`                 | `2,000N / 4,000E`  | `1 / 3`                |
| `xlarge` | `10,000N / 20,000E` | `1 / 3` _(opt-in)_      | `5,000N / 10,000E` | `1 / 2` _(opt-in)_     |

## Scenarios

### Headless Layer (`@nodebraid/core`, `@nodebraid/layout-dagre`, `@nodebraid/layout-elk`)

| Scenario ID                     | Public Seams Exercised                                                                                                                                                             |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `graph-build-bulk`              | Single `kernel.transact()` creating all nodes & edges with `createBasicCanvasPlugin`, Port contributions, and History active                                                       |
| `single-node-move-commit`       | High-frequency `moveNodesCommand` commits + History sealing on a steady-state graph                                                                                                |
| `single-node-data-update`       | High-frequency `updateNodeDataCommand` commits + History sealing on a steady-state graph                                                                                           |
| `history-undo-redo`             | Consecutive `undoCommand` + `redoCommand` replay commits on a steady-state graph                                                                                                   |
| `document-serialize-roundtrip`  | `serializeCanvasDocument` + `deserializeCanvasDocument` roundtrip with JSON-safe codec                                                                                             |
| `selection-duplicate-clipboard` | Connected 10% slice (`10`/`100`/`500`/`1,000` nodes) `duplicateSelectionCommand` + `copySelectionToClipboardCommand` + `pasteClipboardCommand`                                     |
| `multi-node-mixed-ops`          | Atomic 5% add/connect/data-update batch (`5`/`50`/`250`/`500`) + 20% multi-node `moveNodesCommand` (`20`/`200`/`1,000`/`2,000`) + cascade `deleteSelectionCommand` + `undoCommand` |
| `layout-dagre`                  | Full-graph `dagreLayoutEngine` computation & commit via `createLayoutPlugin` (default max tier `medium`; pass `--scenario layout-dagre --tier large` to force)                     |
| `layout-elk`                    | Full-graph `elkLayoutEngine` layered layout & commit via `createLayoutPlugin` (default max tier `medium`; pass `--scenario layout-elk --tier large` to force)                      |

### Browser Layer (`@nodebraid/renderer-svg`, `@nodebraid/adapter-react`, Chromium + CDP)

| Scenario ID                   | Public Seams Exercised                                                                                                                                               |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `svg-initial-reset`           | Fresh `createSvgRenderer` + `updateDocument('reset')` + `updateSession` through synchronous SVG layout                                                               |
| `svg-single-node-commit`      | Steady-state `moveNodesCommand` commits projected into SVG DOM                                                                                                       |
| `svg-drag-frames`             | Real CDP `Input.dispatchMouseEvent` drag sequence across multi-frame `node-drag` previews and commit                                                                 |
| `svg-multi-node-drag`         | Real CDP `Input.dispatchMouseEvent` drag moving a 15% multi-node selection (`15`/`75`/`300`/`750` nodes) and their incident/internal routed edges together           |
| `svg-multi-node-mixed-commit` | Multi-node mixed SVG commits: 5% add/connect/data-update (`5`/`25`/`100`/`250`), 15% `moveNodesCommand` (`15`/`75`/`300`/`750`), cascade `deleteSelection`, and undo |
| `svg-viewport-pan-zoom`       | Consecutive `session.setViewport()` pan/zoom projections into SVG DOM                                                                                                |
| `svg-hit-test-sweep`          | Batched `renderer.hitTest()` probes across visible nodes, ports, routed edges, and empty canvas                                                                      |
| `react-mount-and-commit`      | `useRuntimeMount` + `useKernelView` / `useSessionSnapshot` / `useHistorySnapshot` mount, commits, and selector isolation                                             |

## Measurement & Interpretation Notes

- **Correctness first**: every timed sample asserts observable post-conditions (revision deltas, entity counts, coordinates, hit-test target coverage, and React selector isolation).
- **No VSync sleep inflation**: Browser scenarios flush Chromium style and SVG layout synchronously (`getBoundingClientRect()`) instead of sleeping for 60Hz `requestAnimationFrame` boundaries, exposing actual JS + style + layout work.
- **Unpolluted DOM mutation counts**: `MutationObserver` runs on a dedicated post-warmup instrumentation pass so timed iterations incur zero observer overhead, while CDP `Performance.getMetrics` (`LayoutCount`, `RecalcStyleCount`, `ScriptDuration`, `LayoutDuration`, `Nodes`, `JSHeapUsedSize`) captures browser C++ deltas on every timed sample.
- **Same-machine comparison**: Machine-local baseline JSON files stay under `.tmp/perf/` (gitignored). Compare commits by running `perf:baseline` for base and head on the same host and diffing with `perf:compare`.
