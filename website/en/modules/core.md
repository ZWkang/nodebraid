---
title: '@nodebraid/core'
description: The unified facade for NodeBraid's currently delivered public capabilities.
---

# `@nodebraid/core`

`@nodebraid/core` is the preferred public entry point for ordinary NodeBraid applications. It brings the delivered value contracts, Plugin Host, Runtime Plugins, Basic Canvas Composition, and generic Layout contract together in one facade while preserving the original types and behavior of each narrow package.

::: warning Package is not publicly released
This name identifies the current source module boundary; it does not mean the package can be installed from npm. Follow the [Quick Start](/en/guide/quick-start) to verify it from source.
:::

## The problem it solves

An application should not need to memorize the entire package dependency graph before creating a Canvas Runtime. `@nodebraid/core` provides a stable entry point from which an application can access the Basic Canvas Composition, Kernel, Document, Port, Session, Command, Node Editing, History, Interaction, Duplicate Selection, Clipboard, Layout, Renderer contract, Diagnostics, and Plugin Host API in one module.

It is a facade, not another Runtime. The re-exported values, types, errors, and lifecycle implementations remain owned by their respective narrow packages.

## When to use it

- Build a NodeBraid application or product integration that composes several official capabilities.
- Run the minimal path from a Plugin Host to a Kernel Transaction.
- Start from one unified entry point, then switch to narrow package imports once dependency boundaries are clear.

If you are building an internal NodeBraid package or need only one narrow low-level contract, depend on the corresponding package directly. This prevents lower-level modules from depending back on the public facade.

## What it provides

`@nodebraid/core` currently re-exports:

- structured errors and Diagnostic Event contracts from `@nodebraid/diagnostics`;
- zero-dependency incremental AABB spatial indexing and `WorldBounds` contracts from `@nodebraid/spatial-index`;
- zero-dependency, renderer-agnostic automatic edge routing (`straight` / `orthogonal` / `orthogonal-avoid` / `bezier`) and hit-distance geometry from `@nodebraid/edge-routing`;
- the pure graph model, Transactions, Canvas View, Canvas Query, and Change Set from `@nodebraid/kernel`;
- complete Document text and application Data Codecs from `@nodebraid/document`;
- pure in-memory selected-Node subgraph values from `@nodebraid/canvas-fragment`;
- immutable Session values and pure geometry/Viewport helpers from `@nodebraid/session-api`;
- backend-neutral Renderer contracts from `@nodebraid/renderer-api`;
- backend-neutral Interaction Projection and connection-feedback values from `@nodebraid/interaction-api`;
- Port definition/Snapshot values from `@nodebraid/port-api` and the `@nodebraid/plugin-port` Runtime;
- Graph validation value contracts from `@nodebraid/validation-api` and the `@nodebraid/plugin-validation` Runtime;
- the NodeBraid-owned Plugin Host API from `@nodebraid/runtime-cordis`;
- the Kernel, Port, Validation, Command, Node Editing (Node/Edge data editing), Node Grouping, Session, Renderer, Interaction (reconnection, connection rules/feedback, one-shot placement, shortcuts, grid snap, and extensible Tool Host), Duplicate Selection, Clipboard, Arrange (6-way alignment, 2-way equal-gap distribution, and arrow-key nudge), and History (bounded stack, coalescing, and `historyGroupService`) Runtime Plugins;
- the offscreen snapshot export APIs from `@nodebraid/renderer-svg` (`exportSvgSnapshot`, `exportPngSnapshot`, `SvgRendererError`, and export/SVG config types);
- the backend-neutral Basic Canvas Composition from `@nodebraid/preset-basic`;
- the generic Layout API and Layout Runtime Plugin.

Concrete Layout Providers stay separate: `dagreLayoutEngine` and `elkLayoutEngine` are not part of the facade. Concrete Renderer Provider factories (`createSvgRenderer` and `createCanvas2dRenderer` from `@nodebraid/renderer-canvas2d`) are also neither selected nor re-exported by core.

## Dependencies and composition

```text
Application
    │
    ▼
@nodebraid/core (facade)
    ├── Diagnostics / Kernel / Document / Fragment / Port / Session / Interaction / Renderer contracts
    ├── Plugin Host
    ├── official Runtime Plugins
    ├── Basic Canvas Composition
    └── generic Layout contracts and integration
```

Importing from core does not create global state or install any default Plugin. The application still creates its own Plugin Host and may explicitly install the Basic Canvas Composition or each required capability individually. Provider selection always remains application-owned.

Advanced consumers can bypass the facade and depend directly on `@nodebraid/kernel`, `@nodebraid/runtime-cordis`, or another narrow package. Both entry paths share the same implementations; they do not create two runtimes.

## Public entry points

The package has one public subpath: `@nodebraid/core`. Representative public entry points include:

| Capability   | Representative entry points                                                                                                                                                                                                                                                                                                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Plugin Host  | `createPluginHost`, `definePlugin`, `defineService`                                                                                                                                                                                                                                                                                                                                              |
| Kernel       | `createCanvasKernel`, `kernelPlugin`, `kernelService`, `nodeId`, `edgeId`, `canvasNodesEqual`, `canvasEdgesEqual`, `getNodeParent`, `getNodeAncestors`, `getNodeDescendants`, `getRootNodes`, `getPredecessors`, `getSuccessors`, `getEdgesByPort`, `getEdgesBetween`, `topologicalSort`, `findDirectedCycles`, `getConnectedComponents`                                                         |
| Document     | `serializeCanvasDocument`, `deserializeCanvasDocument`, `CanvasDocumentError`                                                                                                                                                                                                                                                                                                                    |
| Port         | `portPlugin`, `portService`, `createPortContributionPlugin`, `getNodePortSnapshot`, `getPortDefinition`, `hasPortDefinitions`, `isConnectionTargetDefined`                                                                                                                                                                                                                                       |
| Command      | `defineCommand`, `commandPlugin`, `commandService`                                                                                                                                                                                                                                                                                                                                               |
| Node Editing | `nodeEditingPlugin`, `createNodeCommand`, `updateNodeDataCommand`, `updateEdgeDataCommand`, `NodeEditingError`                                                                                                                                                                                                                                                                                   |
| Session      | `sessionPlugin`, `sessionService`, `worldToScreen`, `screenToWorld`, `getVisibleWorldRect`, `getNodesBounds`, `zoomViewportAtPoint`, `zoomViewportAtCenter`, `centerViewportOnPoint`, `fitViewportToRect`, `fitViewport`, `createWorldRect`                                                                                                                                                      |
| History      | `historyPlugin`, `historyService`, `historyGroupService`, `undoCommand`, `redoCommand`, `establishHistoryBaselineCommand`, `HistoryConfig`                                                                                                                                                                                                                                                       |
| Layout       | `createLayoutInput`, `defineLayoutEngine`, `createLayoutPlugin`, `LayoutError`                                                                                                                                                                                                                                                                                                                   |
| Renderer     | `createRendererPlugin`, `rendererService`, `RendererError`, `RendererPluginError`, `DecorationSnapshot`, `DecorationLayerBinding`                                                                                                                                                                                                                                                                |
| Interaction  | `interactionPlugin`, `moveNodesCommand`, `resizeNodeCommand`, `DEFAULT_MIN_NODE_SIZE`, `createEdgeCommand`, `reconnectEdgeCommand`, `deleteSelectionCommand`, `selectAllCommand`, `connectionFeedbackService`, `gridSnapService`, `nodePlacementService`, `interactionShortcutService`, `defineInteractionShortcut`, `interactionToolService`, `InteractionError`, `interactionDiagnosticEvents` |
| Duplicate    | `createDuplicateSelectionPlugin`, `createDuplicateSelectionShortcutPlugin`, `duplicateSelectionCommand`, `DuplicateSelectionError`                                                                                                                                                                                                                                                               |
| Clipboard    | `captureCanvasFragment`, `materializeCanvasFragment`, `createClipboardPlugin`, `createClipboardShortcutPlugin`, `copySelectionToClipboardCommand`, `cutSelectionCommand`, `pasteClipboardCommand`                                                                                                                                                                                                |
| Arrange      | `planNodeArrangement`, `arrangeNodesCommand`, `arrangePlugin`, `createArrowNudgePlugin`, `ArrangeError`                                                                                                                                                                                                                                                                                          |
| Export       | `exportSvgSnapshot`, `exportPngSnapshot`, `SvgRendererError`                                                                                                                                                                                                                                                                                                                                     |
| Composition  | `createBasicCanvasPlugin`, `BasicCanvasPluginOptions`                                                                                                                                                                                                                                                                                                                                            |
| Diagnostics  | `NodeBraidError`, `diagnosticEvents`, `describeError`                                                                                                                                                                                                                                                                                                                                            |
| Spatial      | `createSpatialIndex`, `WorldBounds`, `SpatialEntry`, `SpatialIndex`                                                                                                                                                                                                                                                                                                                              |
| Edge Routing | `routeEdge`, `distanceToEdgeRoute`, `formatEdgeRouteSvgPath`, `formatEdgeRouteArrowSvgPath`, `EdgeRoutingStrategy`, `EdgeRoutingError`                                                                                                                                                                                                                                                           |

The complete export surface is the facade source's explicit `export *` declarations for public packages. There are no additional hidden subpaths.

## Lifecycle and error semantics

`@nodebraid/core` adds no lifecycle semantics. A Plugin Host, Plugin Installation, Kernel, or other capability created through it follows the public semantics of the package that owns it:

- Plugin Installation states remain `pending`, `active`, `failed`, and `disposed`;
- Kernel Transactions remain synchronous and atomic;
- NodeBraid structural errors retain their stable `domain + code` identity;
- external failures from Plugin Setup, Command Handlers, Providers, and Abort reasons retain their original values;
- multiple peer cleanup failures remain exposed as an `AggregateError`.

Facade tests exercise the types and behavior of these objects through `@nodebraid/core` as well, preventing re-exports from drifting away from their contracts.

## Limitations and non-goals

- Does not install the Kernel, Command, Session, History, Interaction, Layout, or Renderer Plugin automatically.
- Does not install the Basic Canvas Composition implicitly and does not select a default Renderer.
- Does not re-export concrete Layout Providers such as Dagre or ELK.
- Does not select or re-export concrete Renderer Provider factories (`createSvgRenderer`, `createCanvas2dRenderer`).
- Does not provide framework Adapters, UI components, automatic/cloud persistence, or collaboration.
- Does not expose Cordis types to applications.
- Cannot currently be installed from npm as a NodeBraid package.

## Verification evidence

- The facade source explicitly re-exports each current public package.
- `packages/core/tests/index.test.ts` verifies the Diagnostics, Plugin Host, Kernel, Session, Renderer, Interaction, Command, and History public seams through the facade.
- `packages/core/tests/layout.test.ts` verifies that the generic Layout API is visible while the Dagre and ELK Providers do not leak through.
- `packages/core/tests/preset-basic.test.ts` verifies that the Basic Canvas Composition is visible while the SVG Provider does not leak through.
- Declaration artifact checks verify the built public type boundary.
