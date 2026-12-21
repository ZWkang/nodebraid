---
title: Rendering Contract
description: Connect Document, Session, and Interaction through a backend-neutral Renderer protocol without leaking backend objects into NodeBraid core.
---

# Rendering Contract

The Rendering Contract capability family defines how NodeBraid Canvas semantics are handed to a rendering backend and how backend input is converted back into NodeBraid values. It deliberately does not select SVG, Canvas2D, Konva, Pixi, or any default implementation: the application owns the concrete Renderer Factory, while the Runtime adapter handles only state synchronization and lifecycle.

::: info SVG and Canvas 2D official Renderer Providers delivered
`@nodebraid/renderer-svg` and `@nodebraid/renderer-canvas2d` are the two official Renderer Providers. `@nodebraid/renderer-svg` projects generic rectangular Nodes (with optional custom SVG content), default straight or opt-in orthogonal/Bezier Edges, direction arrows, labels, Ports and Connection Anchors, Selection, Viewport, and standardized input into an existing application-owned SVG Target. `@nodebraid/renderer-canvas2d` uses zero-dependency native HTML5 Canvas 2D to own a single HiDPI `<canvas>` surface inside an `HTMLElement` container with viewport culling and spatial indexing for equivalent rendering and interaction parity. Neither is the default Renderer, and neither interprets product Node types or data.
:::

## Problems it solves

- Prevent Kernel, Session, and Interaction from depending on DOM APIs, native events, or a particular graphics library;
- Give a concrete Provider complete Canvas semantics rather than leaking generic drawing instructions;
- Keep Document reset/commit, Session Snapshot, and input events as clear, independent contracts;
- Make the Renderer Instance, subscriptions, and Target cleanup part of the Plugin Activation;
- Diagnose revision drift explicitly and recover the Baseline from authoritative Kernel state.

## When to use it

- You are implementing a NodeBraid Renderer Provider;
- You want to use an official SVG or Canvas 2D Provider for generic Canvas projection;
- You want to connect an existing Renderer Factory to the Canvas Runtime;
- Your Interaction Plugin needs standardized input, Hit Testing, Pointer Capture, or Focus;
- You are evaluating the responsibility boundary between NodeBraid and a concrete rendering backend.

If generic SVG Geometry and the stable DOM seam meet your needs, select `@nodebraid/renderer-svg` directly; for high-node-count graphs, select the zero-dependency native `@nodebraid/renderer-canvas2d`. NodeBraid now provides a separate Interaction Runtime and [`@nodebraid/adapter-react`](/en/modules/adapter-react) for lifecycle integration, while product-specific Node visuals remain an explicit application responsibility.

## What it provides

| Role                | Package                                                         | What it delivers                                                                                                                                                        |
| ------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider contract   | [`@nodebraid/renderer-api`](/en/modules/renderer-api)           | `CanvasRenderer`, Factory, Document/Session/Interaction updates, read-only Projection/Overlay geometry contracts, standardized input, Hit Result, and structured errors |
| Edge routing        | [`@nodebraid/edge-routing`](/en/modules/edge-routing)           | Renderer-agnostic deterministic edge routing (straight, orthogonal, Bezier, obstacle-avoiding, self-loops, waypoints)                                                   |
| Runtime integration | [`@nodebraid/plugin-renderer`](/en/modules/plugin-renderer)     | Binds a Factory as a Plugin, coordinates Kernel/Session, and exposes one exclusive Interaction Binding plus read-only Projection/Overlay queries                        |
| SVG Provider        | [`@nodebraid/renderer-svg`](/en/modules/renderer-svg)           | Projects generic Canvas Geometry, Session, live Projection/Overlay geometry, and browser input into an existing `SVGSVGElement`                                         |
| Canvas 2D Provider  | [`@nodebraid/renderer-canvas2d`](/en/modules/renderer-canvas2d) | Uses zero-dependency native HTML5 Canvas 2D inside an `HTMLElement` container for a single HiDPI `<canvas>` surface, spatial-indexed culling/hit-testing, and input     |

```text
Kernel Commit ───────────────┐
                             │ ordered + resolvable delivery
Session Snapshot ────────────┼────────▶ CanvasRenderer ─────▶ concrete Target
                             │                 │
Interaction ◀── RendererService ◀── normalized Input / Hit Result
Interaction ─── Interaction Projection Binding ───▶ Renderer
```

The Renderer has no write authority over the Document, Session, or Commands. It projects state and reports input facts only; interpreting behavior and changing state belong to Interaction or another Feature Plugin.

## Dependencies and composition

`@nodebraid/renderer-api` depends only on NodeBraid's Kernel, Session, Port, and Interaction Projection value contracts plus Diagnostics. It does not depend on the Plugin Host, a concrete backend, or a framework.

`@nodebraid/plugin-renderer` statically requires `KernelService`, `PortService`, and `SessionService`, delivering the target Document revision's Port Snapshot with each Document update. The application obtains a `RendererFactory<Config>` from a concrete Provider, calls `createRendererPlugin(factory)` to generate a normal Runtime Plugin, then installs it with Provider-specific config. NodeBraid provides neither a Factory Registry nor a default Provider.

Both `@nodebraid/renderer-svg` and `@nodebraid/renderer-canvas2d` depend only on the Renderer API, its value contracts, and zero-dependency geometry/spatial packages—not on the Plugin Host. Applications can use either Factory directly or connect it to the Runtime through the Renderer Plugin.

## Public entry points

- [`@nodebraid/renderer-api`](/en/modules/renderer-api): the backend-neutral contract shared by Provider authors and the Runtime adapter;
- [`@nodebraid/edge-routing`](/en/modules/edge-routing): zero-dependency deterministic edge routing, waypoint/parallel/obstacle-avoidance/self-loop geometry, and hit-distance helpers;
- [`@nodebraid/plugin-renderer`](/en/modules/plugin-renderer): connects an explicitly selected Factory to the Plugin Host;
- [`@nodebraid/renderer-svg`](/en/modules/renderer-svg): the official SVG Factory, Config, and Provider-specific errors;
- [`@nodebraid/renderer-canvas2d`](/en/modules/renderer-canvas2d): the official zero-dependency native Canvas 2D Factory, Config, and Provider-specific errors;
- `@nodebraid/core`: re-exports `@nodebraid/renderer-api`, `@nodebraid/edge-routing`, and `@nodebraid/plugin-renderer` without bringing in any concrete Provider.

The NodeBraid packages have not been publicly released. Verify them from source until the initial npm release is available.

## Lifecycle and error semantics

- A Renderer Factory creates one Renderer Instance for a fixed Target; the public interface has no mount, unmount, or remount operations;
- The Renderer Plugin remains pending until its Required Services exist, and Activation does not complete until the asynchronous Factory, initial Document reset, and Session delivery have finished;
- Subsequent Commits must be continuous with the Renderer Baseline. Drift is reported through Host diagnostics, and the Runtime adapter reads the current Kernel View to perform an explicit reset;
- Session and Document change through separate channels, but the Runtime adapter guarantees that every delivered Selection can be resolved against the Renderer Document at that point;
- When Activation ends, the Runtime first stops Kernel, Session, and Input subscriptions, then awaits Renderer `dispose()` asynchronously. The old `RendererService` fails explicitly;
- Original Factory, projection, and dispose failures are never rewritten as success. Host cleanup continues releasing other Owned Resources and aggregates cleanup failures explicitly.

## Limitations and non-goals

- The current official concrete Providers are SVG (`@nodebraid/renderer-svg`) and native HTML5 Canvas 2D (`@nodebraid/renderer-canvas2d`); there is no WebGL, Konva, or Pixi Provider. The React Adapter is a separate lifecycle module, not a Renderer Provider;
- No default Provider, dynamic Registry, or universal `HTMLElement` mount;
- The Renderer does not modify the Document or Session and does not execute Commands directly;
- The input contract includes `PointerInput`, `PointerLeaveInput`, `DoubleClickInput`, `ContextMenuInput`, `WheelInput`, `KeyboardInput`, and `FocusInput`, without native events or backend targets;
- Hit Result identifies only semantic Canvas, Node, Edge, Port, Connection Anchor, or Edge Endpoint targets and does not expose scene objects, z-order, or arbitrary details;
- No business-specific Node visuals, animation, text editing, or complete canvas product; Interaction behavior belongs to the separate Runtime Plugin.

## Verification evidence

Renderer API tests lock down backend-neutral types, Factory config, Document/Session/Interaction update authority, and structured errors. Renderer Plugin tests use a recording Provider to verify initial reset, resolvable Session ordering, the exclusive Binding, input and control delegation, listener fault isolation, one recovery attempt, terminal `SYNC_FAILED`, and disposal. Both the SVG and Canvas 2D Providers additionally use real Chromium to verify projection, coordinate mapping, native input, Hit Testing, Pointer Capture, lost capture, Focus, rollback, HiDPI/context recovery, large-graph benchmarks, and cross-backend interaction parity.
