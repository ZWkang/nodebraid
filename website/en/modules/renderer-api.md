---
title: '@nodebraid/renderer-api'
description: A NodeBraid-owned, backend-neutral contract for Renderer Providers.
---

# `@nodebraid/renderer-api`

::: warning Package is not publicly released
This name describes the current source-module boundary; it does not mean the package can be installed from npm. Follow the source-based [Quick Start](/en/guide/quick-start) to verify it.
:::

## Problems it solves

Different rendering backends have different Targets, scene objects, and native events. `@nodebraid/renderer-api` defines a minimal NodeBraid seam: a Provider receives Canvas-semantic projections of the Document and Session, then emits standardized Renderer Input and Hit Results without spreading DOM, Canvas Context, Konva/Pixi objects, or a second state-write path to callers.

This package is a contract, not a rendering implementation.

## When to use it

- You want to implement an SVG, Canvas2D, WebGL, Headless, or other Renderer Provider;
- You need to declare Provider-specific, strongly typed Factory config and Target values;
- You need continuous revision updates, Session projection, standardized input, and Hit Testing;
- You want to compose with `@nodebraid/plugin-renderer` without making the Provider depend on the Plugin Host.

Ordinary applications interact with this seam directly only when selecting or implementing a Provider. Using this package alone will not create a visible canvas.

## What it provides

- `CanvasRenderer`: Document/Session/Interaction projection, optional `updateDecorations?(snapshot)` non-persistent runtime decoration channel, read-only `getProjectionSnapshot()` / `subscribeProjection()` / `resolveOverlayGeometry()`, Input subscription, Hit Testing, Pointer Capture, Focus, and terminal disposal;
- `NodeDecoration`, `EdgeDecoration`, `WorldDecoration` (`'cursor' | 'badge'`), `DecorationLayerInput`, `DecorationLayerSnapshot`, and `DecorationSnapshot`: immutable runtime decoration contracts completely decoupled from Document, History, Session, and `InteractionProjection`;
- `RendererProjectionSnapshot`, `ScreenRect`, `OverlayAnchorTarget`, and `OverlayGeometry`: referentially stable viewport/target-size projection snapshots and `node` / `edge-label` / `port` overlay geometry values derived from Effective Renderer State;
- `RendererFactory<Config>`: creates one Renderer Instance from immutable Provider-specific config;
- `RendererDocumentUpdate`: `reset` establishes a complete Baseline, while `commit` delivers one complete Canvas Commit;
- `RendererInput`: a discriminated union of `PointerInput`, `PointerLeaveInput`, `DoubleClickInput`, `ContextMenuInput`, `WheelInput`, `KeyboardInput`, and `FocusInput`;
- `InputDisposition`: lets a dedicated control listener synchronously prevent the current backend default action before behavior is queued, without receiving a native Event;
- `ScreenPoint` (re-exported in place from `@nodebraid/session-api`), `InputModifiers`, `PointerButton`, and `PointerType`;
- `HitResult`: a semantic Canvas, Node, Edge, Port, Node-level Connection Anchor, Edge Endpoint, Edge Waypoint (`type: 'edge-waypoint'`, `edgeId`, `index`), or four-corner Resize Handle (`type: 'resize-handle'`, `handle: ResizeHandle`) target plus a World Point;
- `RendererError`: stable error identity for Provider contract failures.

When a Document update call returns, the Renderer's logical state must have accepted the update so a subsequent Hit Test can observe the new state. The Provider may still batch the actual pixel drawing.

## Dependencies and composition

This package depends on Canvas View/Commit and entity identity from `@nodebraid/kernel`, the shared Session Snapshot from `@nodebraid/session-api`, Projection values from `@nodebraid/interaction-api`, Port Snapshots from `@nodebraid/port-api`, and structured errors from `@nodebraid/diagnostics`. It does not depend on Runtime, the Plugin Host, a concrete backend, a framework, or `@nodebraid/core`.

A Provider package should depend only on this contract and export a named Factory plus its concrete Config. Both [`@nodebraid/renderer-svg`](/en/modules/renderer-svg) and [`@nodebraid/renderer-canvas2d`](/en/modules/renderer-canvas2d) are official implementations of this boundary. An application can then connect either Factory to the Runtime through [`@nodebraid/plugin-renderer`](/en/modules/plugin-renderer).

## Public entry points

```ts
import {
  RendererError,
  type CanvasRenderer,
  type ContextMenuInput,
  type DecorationLayerInput,
  type DecorationLayerSnapshot,
  type DecorationSnapshot,
  type DoubleClickInput,
  type EdgeDecoration,
  type FocusInput,
  type HitResult,
  type InputDisposition,
  type InputModifiers,
  type KeyboardInput,
  type NodeDecoration,
  type OverlayAnchorTarget,
  type OverlayGeometry,
  type PointerButton,
  type PointerInput,
  type PointerLeaveInput,
  type PointerType,
  type RendererCursor,
  type RendererDocumentUpdate,
  type RendererErrorCode,
  type RendererFactory,
  type RendererInput,
  type RendererInputDispositionListener,
  type RendererInputListener,
  type RendererProjectionSnapshot,
  type ResizeHandle,
  type ScreenPoint,
  type ScreenRect,
  type WheelInput,
  type WorldDecoration,
  type WorldDecorationKind,
} from '@nodebraid/renderer-api';
```

These contracts are also re-exported by `@nodebraid/core`; core does not bring in a concrete Provider implicitly.

## Lifecycle and error semantics

A Renderer Instance is bound to one fixed Target when its Factory creates it. The Target belongs in Provider Config; the public interface has no universal mount operation. Switching Target or Provider requires disposing the old instance and creating a new one.

The Provider must treat `reset` as a complete Baseline. For every later `commit`, `commit.before` must be continuous with the accepted Baseline, and the Commit must be accepted atomically after complete validation. Duplicate, stale, skipped, or internally inconsistent Commits cannot be ignored or partially applied.

Renderer Input Subscription first runs synchronous Disposition control listeners, then queues behavior Input in FIFO breadth-first order. This two-phase seam controls reentrant native events before their own handler returns while preserving the rule that every behavior listener observes N before N+1. Any valid prevent Disposition becomes the final result; listener failures or malformed dispositions cannot erase it, and the Provider applies it before exposing errors. `dispose()` is terminal, asynchronous, and idempotent. Once disposal starts, updates, Hit Tests, and new subscriptions must fail explicitly with `RENDERER_DISPOSED`.

| Code                             | Applicable failure                                                       |
| -------------------------------- | ------------------------------------------------------------------------ |
| `INVALID_DOCUMENT_UPDATE`        | Invalid reset/commit structure or revision evidence                      |
| `DOCUMENT_OUT_OF_SYNC`           | A Commit is not continuous with the current Renderer Baseline            |
| `INVALID_SESSION_SNAPSHOT`       | Session values are invalid or cannot be resolved by the current Document |
| `INVALID_SCREEN_POINT`           | Invalid Hit Test input coordinates                                       |
| `INVALID_OVERLAY_TARGET`         | Invalid Overlay Anchor Target structure or identifier                    |
| `INVALID_PROJECTION_SUBSCRIBER`  | Invalid Projection listener                                              |
| `INVALID_INPUT_SUBSCRIBER`       | Invalid Input listener                                                   |
| `INVALID_INPUT_DISPOSITION`      | Invalid Input Disposition returned by a listener                         |
| `INVALID_POINTER`                | Invalid Pointer capture/release request                                  |
| `INVALID_INTERACTION_PROJECTION` | Invalid Interaction Projection structure                                 |
| `INTERACTION_OUT_OF_SYNC`        | Stale Document or Viewport evidence for a Projection                     |
| `INVALID_DECORATION_SNAPSHOT`    | Invalid Decoration Snapshot structure, layer ID, or decoration entry     |
| `INVALID_CURSOR`                 | Invalid `RendererCursor` value passed to `setCursor()`                   |
| `RENDERER_DISPOSED`              | Terminal disposal of the Renderer Instance has begun                     |

Concrete Providers implement these constraints. Structural validation must happen before the Baseline or logical state is changed. Original Provider Factory, backend projection, and disposal failures preserve their identity.

## Limitations and non-goals

- The current release ships two official Providers — SVG (`@nodebraid/renderer-svg`) and native HTML5 Canvas 2D (`@nodebraid/renderer-canvas2d`) — with no default-selection policy;
- No default Provider, Factory Registry, universal Config schema, or config merging;
- No DOM, SVG, Canvas, WebGL, or framework types;
- Does not expose Document/Session write authority, Command execution, or native events; Interaction updates accept only transient semantic Projections;
- No text input, IME, clipboard, pressure, tilt, coalesced events, or timestamps;
- Does not define renderer scenes, z-order, Handles, animation, or business-specific Node appearance.

## Verification evidence

Package type tests lock down Factory config, Document/Session update types, the absence of a universal mount operation, and the absence of backend-type leakage. Runtime tests lock down standardized Input values and the domain/code/details of `RendererError`. The accepted Renderer ADR further defines continuous Commits, Target ownership, input ordering, and the disposal contract. Real-Chromium tests for both the SVG and Canvas 2D Providers, together with the parameterized cross-backend parity suite, prove that multiple browser backends consume this complete contract identically.
