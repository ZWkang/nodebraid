---
title: Layout
description: Separate asynchronous layout computation from synchronous Document commits, with an explicit choice of Dagre or ELK Provider.
---

# Layout

The Layout capability family separates "computing candidate positions" from "modifying the authoritative Document" into two steps. `LayoutEngine` only receives an immutable `LayoutInput` and asynchronously returns a `LayoutProposal`; a Runtime Command validates that the Proposal still comes from the current revision before committing all Node positions in one synchronous Transaction.

```text
Canvas View
    │ createLayoutInput
    ▼
Layout Input ──▶ Layout Engine ──▶ Layout Proposal
                                      │ validate + stale check
                                      ▼
                              one Kernel Transaction
```

This boundary makes cancellation, concurrent results, Provider failures, and History behavior visible: Layout never holds the Kernel directly, nor does it create a separate commit for every Node.

## Packages you need

| Role                      | Package                                                 | When you need it                                                                                                                                      |
| ------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider-neutral contract | [`@nodebraid/layout-api`](/en/modules/layout-api)       | Define Engines, Input, Proposal, and capabilities, or compute a Proposal outside the Runtime                                                          |
| Runtime integration       | [`@nodebraid/plugin-layout`](/en/modules/plugin-layout) | Statically bind an Engine to a typed Command and commit its Proposal to the Kernel                                                                    |
| Dagre Provider            | [`@nodebraid/layout-dagre`](/en/modules/layout-dagre)   | You need deterministic full or subset layered layout and optional waypoints without nesting, port-aware constraints, incremental mode, or Fixed Nodes |
| ELK Provider              | [`@nodebraid/layout-elk`](/en/modules/layout-elk)       | You need ELK `layered` (nested compound graphs, port-aware layout, subsets, edge waypoints, Worker offloading) or `stress` (incremental, Fixed Nodes) |

`@nodebraid/core` re-exports the provider-neutral API and Runtime integration, but it neither depends on nor re-exports Dagre or ELK. Applications must explicitly select a concrete Provider.

## Choosing a Provider

| Capability         | Dagre                                              | ELK                                                                                             |
| ------------------ | -------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Full layout        | Supported                                          | Supported                                                                                       |
| Subset layout      | Supported (anchored to original subset bounds)     | Supported (anchored to original subset bounds)                                                  |
| Incremental layout | Not supported                                      | Supported; requires the `stress` algorithm                                                      |
| Fixed Nodes        | Not supported                                      | Supported; requires the `stress` algorithm                                                      |
| Nested compound    | Not supported                                      | Supported; requires `layered` (adaptive container `sizes` + world coordinates)                  |
| Port-aware layout  | Not supported                                      | Supported; requires `layered` (4-side placement & ordering)                                     |
| Edge waypoints     | Supported (`emitWaypoints: true`, default `false`) | Supported; requires `layered` (`emitWaypoints: true`, default `false`)                          |
| Web Worker offload | Not supported                                      | Supported (`createElkLayoutEngine({ workerFactory })`, terminates immediately on `AbortSignal`) |
| Self-loop input    | Supported                                          | Supported                                                                                       |
| Main configuration | Direction, spacing, margins, and `emitWaypoints`   | Algorithm, direction, spacing, padding, seed, hierarchy/port/routing, and `emitWaypoints`       |

NodeBraid specifies neither a default Provider nor a dynamic Layout Registry. A Provider ID is diagnostic information; the real Runtime identity is the Command token that the application creates and owns for that Engine.

## Input boundaries

Layout supports whole-canvas or local subset (`nodeIds`) graphs and requires:

- every participating Node to have an explicit Size;
- nested compound Nodes (`parentId`) validated via `assertLayoutCapabilities` against the Engine's static or config-resolved `resolveCapabilities(config)`;
- Fixed Node IDs that exist, are unique, and belong to the active subset;
- `incremental` mode provides soft position-stability constraints across the input graph;
- Fixed Nodes are a hard constraint that must preserve their absolute World Positions.

Inputs that violate these conditions fail before reaching the Provider. NodeBraid does not guess sizes.

By default, ordinary Edges and Port-qualified Edges lay out by Node topology without requiring a Port Plugin. When port-aware layout is desired, applications can supply `ports` / `getNodePorts` to `createLayoutInput` or configure `getNodePorts` / `getPortService` on `createLayoutPlugin` and pass `portAware: true`, letting engines declaring `ports: true` (such as ELK `layered`) use 4-side port placement and order constraints; the Renderer remains the authority for final Port Geometry.

## Commits and concurrency

A valid Proposal must carry the captured source revision and provide exactly one finite coordinate for every input Node, and may optionally include adaptive container `sizes` and candidate `edgeWaypoints`. `@nodebraid/plugin-layout` supports `'first-commit-wins'` (default) and `'cancel-previous'` (automatically aborting the prior in-flight run), and checks the live Kernel revision before committing, rejecting stale revisions with `STALE_PROPOSAL`.

A Layout Command replaces only changed Node positions, adaptive container `sizes`, and `edgeWaypoints` in one synchronous Transaction (when `edgeWaypoints` is omitted, `full` mode continues clearing stale manual waypoints, and subset layouts touch only subset entities), preserving all other Node fields, Edges, Endpoints, `portId`, and domain data. It does not write Session state: Selection and Viewport remain unchanged, with no automatic Fit View. Net changes produce one Canvas Commit, one Change Set, and one History Entry for one-step Undo/Redo; net-zero runs return `null` without advancing revision or history.

## Not included today

- preview, animation, or interactive dragging policies;
- caching or persistence;
- a dynamic Provider Registry or default Provider.

## Verification evidence

The current implementation is verified by provider-neutral contract tests, Proposal and Request validation tests, Runtime stale/cancellation/commit tests, and real end-to-end composition tests for Dagre and ELK. Both Providers enter a real Plugin Host, Kernel, Command, History, and Session through the same `LayoutEngine` seam, verifying Port preservation, one-step Undo/Redo, net-zero behavior, and unchanged Session state without a Port Plugin.
