---
title: Current Status
description: What NodeBraid has delivered, what is explicitly missing, and which capability boundaries are verifiable today.
---

# Current Status

NodeBraid is at an early implementation stage, but it already has a working headless Canvas Runtime backbone. This page describes only capabilities committed on the current branch; it does not infer completion from the target architecture.

## Delivered

- NodeBraid-owned Plugin Host, Runtime Services, Activations, and resource disposal;
- Structured errors, Diagnostic Events, Sinks, and the Fault Reporter contract;
- Renderer-independent Kernel, synchronous Transactions, Canvas Views, Queries, and Change Sets;
- Kernel, Port, Command, Node Editing, Session, History, and Renderer Runtime Plugins;
- Selection, Viewport, and backend-neutral Renderer value contracts, plus pure geometry and Viewport helpers in `@nodebraid/session-api` (`worldToScreen`, `screenToWorld`, `getVisibleWorldRect`, `getNodesBounds`, `zoomViewportAtPoint`, `zoomViewportAtCenter`, `centerViewportOnPoint`, `fitViewportToRect`, `fitViewport`, `createWorldRect`);
- Backend-neutral Interaction Projections (Node Drag, Viewport Pan, Box Selection, Connection Preview, Edge Reconnection, and `TransientPathOverlayProjection`) plus connection-feedback value contracts;
- Selection, Box Selection, Delete Selection, independent Duplicate Selection, multi-Node Drag (with `gridSnapService` grid snapping), Pan, Wheel Zoom, Port-aware/node-level Edge Connection, Edge Reconnection (`reconnectEdgeCommand`), synchronous `connectionRule` and reactive `connectionFeedbackService`, one-shot `nodePlacementService`, `interactionShortcutService`, and the Activation-scoped extensible Interaction Tool Host (`interactionToolService`, ADR-0097);
- Generic Node creation and strict source-guarded Node/Edge data editing (`createNodeCommand`, `updateNodeDataCommand`, `updateEdgeDataCommand`);
- Activation-scoped History (`undoCommand`, `redoCommand`, atomic `establishHistoryBaselineCommand`) plus optional `HistoryConfig` (`maxEntries`, `shouldCoalesce`, `now`) and explicit grouping/sealing through `historyGroupService`;
- Pure in-memory `@nodebraid/canvas-fragment` values and explicit Clipboard Copy/Cut/Paste (`copySelectionToClipboardCommand`, `cutSelectionCommand`, `pasteClipboardCommand`) with application-owned codec and transport;
- Independent `@nodebraid/plugin-arrange` for 6-way alignment and 2-way equal-gap distribution (`planNodeArrangement`, `arrangeNodesCommand`, `arrangePlugin`) plus configurable arrow-key nudging (`createArrowNudgePlugin` with `followGridSnap`, `mergeWindowMs` Undo coalescing, and nested descendant propagation);
- Two official Renderer Providers — the reference-quality `@nodebraid/renderer-svg` (including `viewportCulling`-independent offscreen `exportSvgSnapshot` and `exportPngSnapshot`) and the zero-dependency native HTML5 `@nodebraid/renderer-canvas2d` — with real-Chromium verification of SVG and Canvas 2D projection, readable Edges (orthogonal/Bezier paths, directional arrows, labels, reconnection handles), custom Node content, HiDPI, context loss/restore, input, Hit Testing, lifecycle, and cross-backend interaction parity;
- Layout Input/Engine/Proposal contracts and Runtime Command integration; Dagre and ELK both accept Node topologies mixing ordinary and Port-qualified Edges, preserve Port connections, and support one-step History without a Port Plugin;
- Dagre full and subset (`subset`, `edgeRouting`) Layout Provider;
- ELK full, incremental, subset, nested, Port-aware (`layered` algorithm `ports: true`), and Fixed Node Layout Provider;
- The backend-neutral `@nodebraid/preset-basic` Basic Canvas Composition and a real SVG canonical example;
- The public `@nodebraid/adapter-react` Runtime Mount and stable Snapshot Hooks with real-Chromium lifecycle verification;
- A private `@nodebraid/examples` React/TanStack Router Examples Application with `/basic-svg` (SVG Renderer) and `/canvas2d` (Canvas 2D Renderer, reusing the exact same Runtime, Plugins, and UI controls by swapping only the `RendererFactory`); features manual whole-canvas Dagre `LR`/`TB` layout (preserving Selection, Viewport, and original Port connections), a grid snap toggle, multi-Node align/distribute, an interactive Minimap, Node title search and locate, standalone SVG export (on `/basic-svg`), double-click inline Node title editing, an Edge label editor panel, arrow-key nudging (Arrow / Shift+Arrow), `localStorage` draft persistence/restore, and manual JSON document export/import, with real UI + Canvas Chromium acceptance;
- The pure [`@nodebraid/document`](/en/modules/document) complete graph text format, explicit application Data Codecs, and atomic History Baseline;
- A public facade aggregated through `@nodebraid/core`.

See [All modules](/en/modules/) for the complete inventory.

## Current gaps

::: warning No product-level editor shell yet
The current branch delivers the Basic Canvas Composition, Duplicate/Delete Selection, explicit Clipboard Copy/Cut/Paste, the Port Capability, Port-aware/node-level Edge Connection and Edge Reconnection, grid snapping (`gridSnapService`), the extensible Interaction Tool Host (`interactionToolService`), both the SVG and Canvas 2D official Renderer Provider loops, the React Adapter, and a developer-reference Examples Application. It still has no Vue or other framework adapter and no product-level editor shell. It does not include automatic/cloud Persistence, a cross-version Clipboard format, Port box selection, a built-in lasso tool (custom tools can be composed via `interactionToolService` and `TransientPathOverlayProjection`), object/alignment-guide snapping, or built-in core/renderer support for arbitrary HTML/React component Nodes and native canvas text editing (the Basic SVG and Canvas 2D Examples only demonstrate an application-owned inline title overlay).
:::

Versioned complete Document serialization, manual Example file export/import, and an example-level `localStorage` draft are available. There is no built-in automatic/cloud Persistence, Collaboration, or remote synchronization. A name appearing in the target architecture does not mean it has become a public package.

For graphs with Ports, ELK's `layered` algorithm already supports Port-aware layout using Port sides and order (`ports: true`), while Dagre arranges Nodes while preserving existing Port connections; the Renderer continues to own Port Geometry.

## Package publication status

This repository's source declares `@nodebraid/*` names, but those packages have not been publicly released. This project does not currently provide an npm installation command. Use a source checkout through the [Quick Start](/en/guide/quick-start).

The initial npm release must verify and update package identities, site notices, and examples together. This rename does not publish packages.

## Verification level

Each capability is evidenced by current public exports, package tests, declaration isolation, and real Runtime composition. The repository's aggregate checks cover linting, type checking, formatting, Bun tests, real-browser tests, builds, the Quick Start, and the production documentation build.

The site does not treat README counts, link existence, or design documents as proof of runtime behavior. When evidence conflicts, the current implementation and tests take precedence, while design intent remains documented separately.

Generic Node creation, strict source-guarded Node/Edge data editing (`createNodeCommand`, `updateNodeDataCommand`, `updateEdgeDataCommand`), and one-shot placement are available. SVG custom content retains rectangular interaction bounds; the Example owns its Apply/Cancel Node and Edge property forms plus inline title editing. See [Node Editing](/en/modules/plugin-node-editing).
