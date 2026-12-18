---
title: '@nodebraid/layout-api'
description: Provider-neutral Layout Input, Engine, Proposal, capability, and validation contracts.
---

# `@nodebraid/layout-api`

::: warning Package is not publicly released
This name describes the current source module boundary; it does not mean the package can be installed from npm. Follow the [Quick Start](/en/guide/quick-start) to verify it from source.
:::

## Problem it solves

Layout libraries usually have different configuration, coordinate, and output models. `@nodebraid/layout-api` defines NodeBraid's own minimal semantic seam, allowing Dagre, ELK, or third-party Engines to compute candidate Node positions from the same immutable Canvas projection without gaining write access to the Document.

## When to use it

- You want to implement a new Layout Provider;
- you want to compute an uncommitted Layout Proposal outside the Runtime;
- you want to validate Provider capabilities or an untrusted Proposal;
- you need shared semantics for full, incremental, and Fixed Node requests.

Applications that only need to execute layout inside a Canvas Runtime will typically use `@nodebraid/plugin-layout` together with a concrete Provider.

## What it provides

- `LayoutInput`: a revision, mode, Node/Edge projection, Fixed Node markers, and optional `parentId`, `ports`, edge port IDs, and `isSubset`;
- `LayoutEngine<Config>`: a stable ID, immutable capabilities, optional algorithm-level `resolveCapabilities(config)`, and cancellable asynchronous `compute()`;
- `LayoutProposal`: a source revision, complete Node `positions`, and optional adaptive container `sizes` and `edgeWaypoints`;
- `defineLayoutEngine()`: capability normalization, cancellation checks, and Proposal validation;
- `createLayoutInput()`: creates a NodeBraid-owned immutable input from a committed Canvas View;
- `assertLayoutCapabilities()`: rejects requests that the Provider has not declared support for;
- `validateLayoutProposal()`: validates the revision, complete Node coverage, finite coordinates, and Fixed Nodes;
- `LayoutError`: stable `layout + code` error identity.

`createLayoutInput()` accepts ordinary Edges and Port-qualified Edges, keeping a flat Node-topology projection when neither `ports` nor `getNodePorts` is provided. Passing `nodeIds` projects a local subset, while passing `ports` or `getNodePorts` projects 4-side port placement/ordering and edge port IDs; `assertLayoutCapabilities()` validates `nested`, `subset`, and `ports` against Engine capabilities.

## Dependencies and composition

This package depends on the identity, geometry, and Canvas View contracts from `@nodebraid/kernel`, and the structured error contract from `@nodebraid/diagnostics`. It does not depend on the Plugin Host, Command Service, PortService, a concrete Provider, or `@nodebraid/core`. It reads no Port Snapshot or generation and does not validate edge-to-port existence or role against a Port Snapshot (it only validates the structure of caller-supplied `LayoutInputPort` inputs when port projection is enabled).

Runtime commits are typically handled by [`@nodebraid/plugin-layout`](/en/modules/plugin-layout). Both [`@nodebraid/layout-dagre`](/en/modules/layout-dagre) and [`@nodebraid/layout-elk`](/en/modules/layout-elk) implement this Engine seam.

## Public entry point

```ts
import {
  assertLayoutCapabilities,
  createLayoutInput,
  defineLayoutEngine,
  LayoutError,
  validateLayoutProposal,
  type LayoutEngine,
  type LayoutInput,
  type LayoutProposal,
} from '@nodebraid/layout-api';
```

These entry points are also re-exported by `@nodebraid/core`.

## Validation and error semantics

Shared structural errors use only five codes:

| Code                  | Meaning                                                                                   |
| --------------------- | ----------------------------------------------------------------------------------------- |
| `INVALID_REQUEST`     | The mode, Fixed Node, subset `nodeIds`, or port projection options are invalid            |
| `INVALID_INPUT`       | The Canvas projection lacks a Size or has malformed port definitions                      |
| `UNSUPPORTED_FEATURE` | The Provider's declared capabilities do not cover the request (`nested`/`subset`/`ports`) |
| `INVALID_PROPOSAL`    | The Proposal has an invalid revision, Node coverage, sizes, waypoints, or Fixed Node      |
| `STALE_PROPOSAL`      | The Runtime finds that the Kernel revision has changed before committing                  |

`STALE_PROPOSAL` is used by Runtime integration, but its error identity belongs to the Layout contract. Provider-specific configuration errors and underlying failures retain their own values instead of being forcibly wrapped as shared errors.

## Limitations and non-goals

- An Engine does not write to the Kernel;
- a Proposal does not carry a Provider ID, mode, configuration, or arbitrary entity patches;
- Nodes without a Size are still rejected;
- it provides no Registry, default Provider, cache, or persistence.

## Verification evidence

Package tests cover request projection, capabilities, Proposal validation, error identity, cancellation, immutable ownership, and declaration boundaries. The Runtime and both official Providers further verify composability through the same seam.
