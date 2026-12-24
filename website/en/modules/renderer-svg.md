---
title: '@nodebraid/renderer-svg'
description: A reference Renderer Provider that projects NodeBraid Canvas semantics into an existing SVG Target.
---

# `@nodebraid/renderer-svg`

::: warning Package is not publicly released
This name describes the current source-module boundary; it does not mean the package can be installed from npm. Follow the source-based [Quick Start](/en/guide/quick-start) to verify it.
:::

## Problems it solves

`@nodebraid/renderer-svg` is the first official concrete Provider for `@nodebraid/renderer-api`. It projects Document, Session, Hit Testing, and standardized browser input into an application-owned `SVGSVGElement`, validating the Renderer contract against a real DOM without leaking SVG types into Kernel, Session, or the public Renderer API.

It provides generic rectangular Nodes, default straight Edges, and opt-in orthogonal/Bezier paths, direction arrows and application text labels through a stable DOM seam. Application mapping functions own business-data interpretation.

## When to use it

- You need an official Renderer Provider that integrates with an existing SVG element;
- You want to verify the complete Renderer path across Document Commits, Selection, Viewport, Hit Testing, and browser input;
- Your application will define product visuals and editing behavior through CSS and higher-level Interaction;
- You want to use a named Factory directly or connect it to the Runtime through [`@nodebraid/plugin-renderer`](/en/modules/plugin-renderer).

If the product needs HTML/React component Nodes, arbitrary Port shapes/positions, interactive labels, component mounting, or complete editor interaction, this package is not a substitute for those capabilities (orthogonal obstacle-avoiding routing is available via `'orthogonal-avoid'` in `edges.resolve` / `previewPath`).

## What it provides

- A synchronous `createSvgRenderer(config)` Factory bound to one existing `SVGSVGElement`;
- Generic rectangular Nodes, default straight or opt-in orthogonal/Bezier Edges, direction arrows, application text labels, Selection markers, and Viewport projection;
- A real-DOM bridge for Pointer, Wheel, Keyboard, Focus, and Pointer Capture;
- Node Drag, Node Resize (semantic four-corner handles `data-nodebraid-resize-handle-node-id` / `data-nodebraid-resize-handle` and lightweight `data-nodebraid-resize-preview` outline for `createNodeContent`), Edge Waypoint Drag (selected-Edge waypoint handles `data-nodebraid-edge-waypoint-edge-id` / `data-nodebraid-edge-waypoint-index` and idle midpoint insert handles), Viewport Pan, Box Selection marquee, Connection/Edge Reconnection Preview, and `TransientPathOverlayProjection` plus Port, Node-level source/target Anchor, selected-Edge endpoint, selected-Edge waypoint, and single-selected Node corner Resize Handle Hit Results (Ports and Anchors win on hit-distance ties);
- canonical boundary Geometry, stable DOM seams, and port-qualified Edge endpoints for source/target Ports;
- CSS-screen-pixel to SVG-user-space conversion, semantic Hit Testing, and Effective Renderer State queries via `getProjectionSnapshot()`, `subscribeProjection()`, and `resolveOverlayGeometry()` (`node`, `edge-label`, `port`, and `ResizeObserver` size updates);
- Stable classes, `data-nodebraid-*` attributes (including `data-nodebraid-node-type` / `data-nodebraid-edge-type`), canonical layer order, and keyed DOM identity;
- Non-persistent runtime decoration projection (`updateDecorations(snapshot)`): updates entity decoration attributes, managed classes, and CSS custom properties in place with zero `createNodeContent` subtree rebuilds, while rendering node badges and world decorations in a non-interactive `.nodebraid-renderer-svg__decorations` layer;
- Opt-in world-aligned background grid/dots (`SvgRendererConfig.background`) and extended edge styling (`dashed`, `animated`, `arrow`, and `labelStyle` multi-line / pill labels);
- Atomic Document/Session updates, continuous revision validation, rollback on failure, and reset recovery;
- Provider-specific `SvgRendererError` values plus the complete structured Renderer contract errors;
- Pure offscreen snapshot export APIs: `exportSvgSnapshot(input)` and `exportPngSnapshot(input)`, rendering standalone SVG strings or high-DPI PNG images directly from `CanvasView` plus optional `PortSnapshot`, `SvgEdgeConfig`, and `createNodeContent`, independent of whether the live renderer enables `viewportCulling`.

The Provider manages only the projection subtree it creates under the Target. The caller retains ownership of existing SVG content; disposal removes only Provider-owned content.

## Dependencies and composition

This package depends on the backend-neutral contract from [`@nodebraid/renderer-api`](/en/modules/renderer-api), [`@nodebraid/spatial-index`](/en/modules/spatial-index) for internal Node/Edge spatial hit-test broad-phase filtering, and the Kernel, Session, Port, Interaction Projection, and Diagnostics value contracts used by it. It does not depend on the Plugin Host, a framework adapter, the Interaction state machine, or `@nodebraid/core`.

Applications can create the Renderer directly. To get Runtime lifecycle and Kernel/Session synchronization, pass `createSvgRenderer` to [`@nodebraid/plugin-renderer`](/en/modules/plugin-renderer). NodeBraid does not select this Provider by default, and `@nodebraid/core` does not re-export `createSvgRenderer` (it re-exports only the offscreen snapshot export APIs `exportSvgSnapshot`, `exportPngSnapshot`, and their error/types).

## Public entry points

```ts
import {
  createSvgRenderer,
  exportPngSnapshot,
  exportSvgSnapshot,
  SvgRendererError,
  type ExportPngSnapshotInput,
  type ExportPngSnapshotResult,
  type ExportSvgSnapshotInput,
  type ExportSvgSnapshotResult,
  type SvgBackgroundConfig,
  type SvgBackgroundVariant,
  type SvgDomEventPolicy,
  type SvgEdgeArrow,
  type SvgEdgeConfig,
  type SvgEdgeLabelStyle,
  type SvgEdgePath,
  type SvgEdgePresentation,
  type SvgExportViewBox,
  type SvgInputPolicies,
  type SvgNodeContentContext,
  type SvgNodeContentFactory,
  type SvgRendererConfig,
  type SvgRendererErrorCode,
  type SvgViewportCullingConfig,
} from '@nodebraid/renderer-svg';

const target = document.querySelector<SVGSVGElement>('#canvas');
if (!target) throw new Error('Missing SVG target.');

const renderer = createSvgRenderer({
  target,
  edgeHitTolerance: 4,
  connectionAnchorHitTolerance: 8,
  input: {
    wheel: { preventDefault: true },
  },
});

try {
  // Deliver Document and Session projections through the Renderer contract.
} finally {
  await renderer.dispose();
}
```

Factory config is an immutable Provider-specific value. `target` is required; `edgeHitTolerance` and `connectionAnchorHitTolerance` are non-negative CSS-pixel values; `input` controls `preventDefault` / `stopPropagation` policies separately for Pointer, Wheel, Keyboard, and Context Menu events; optional `viewportCulling` enables viewport culling with a CSS-pixel overscan margin (default `120`); optional `background` mounts a world-aligned dot or line grid background layer; and optional `accessibility` (`SvgAccessibilityConfig`, ADR-0125) configures `rootTabIndex` (default `0` for direct `Tab` focus entry, or `-1` for legacy non-tabbable behavior), `canvasLabel` (default `'Canvas'`, mapped to root `<svg role="application" aria-label="...">`), synchronous `describeNode`/`describeEdge` resolvers, and opt-in `announceStatus` (`aria-live="polite"`), while maintaining collision-free instance-scoped DOM `id`s, node `role="group"` / edge `role="img"` / port `aria-label`, `aria-selected`, and dangling-free `aria-activedescendant` across `viewportCulling`, `reset`, and `dispose()`.

## DOM and styling seam

The Provider writes geometry, stable classes, and `data-nodebraid-*` attributes, but it does not inject a runtime theme. Applications can start with minimal styles:

```css
.nodebraid-renderer-svg__node {
  fill: white;
  stroke: currentColor;
}

.nodebraid-renderer-svg__edge {
  stroke: currentColor;
}

[data-nodebraid-edge-path] {
  fill: none;
}

[data-nodebraid-edge-arrow],
[data-nodebraid-edge-label] {
  fill: currentColor;
  stroke: none;
}

.nodebraid-renderer-svg__connection-anchor,
.nodebraid-renderer-svg__port {
  r: 4px;
  fill: currentColor;
}

.nodebraid-renderer-svg__connection-preview {
  stroke: currentColor;
}

[data-nodebraid-selected='true'] {
  stroke-width: 2;
}
```

These attributes are stable seams for CSS, tests, and light DOM integration, not a business-component API. Mounted Nodes and Edges emit `data-nodebraid-node-type` and `data-nodebraid-edge-type`, and Nodes also emit `data-nodebraid-depth` and optional `data-nodebraid-parent-id`. Flat graphs without `parentId`, background config, or overlay decorations retain the existing 3-layer DOM (`edges -> nodes -> interaction`) and canonical ascending ID order unchanged. When nesting is present, container Nodes mount in `.nodebraid-renderer-svg__containers` below `edgesLayer` and leaf Nodes mount in `.nodebraid-renderer-svg__nodes` above it, ordered by `(ancestryDepth asc, canonical id asc)` per layer and paired with depth-aware semantic Hit Testing (Ports/Anchors/Handles → leaf Nodes → Edges → container Nodes → Canvas). Semantic Node and Edge Hit Testing follows the Provider's Geometry model rather than the browser paint target.

## Lifecycle and error semantics

An available Target can host only one SVG Renderer Instance at a time. The Factory synchronously validates config, Target type, connection state, dimensions, coordinate transforms, and occupancy. The Target remains reserved from creation until asynchronous cleanup finishes so two instances cannot interleave ownership of one projection.

| Code                        | Applicable failure                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------------- |
| `INVALID_CONFIG`            | Unknown config keys, an invalid tolerance, input policies, `viewportCulling`, or `background` config |
| `INVALID_NODE_CONTENT`      | Invalid, mounted or already-owned SVG content                                                        |
| `INVALID_EDGE_PRESENTATION` | An application returns an invalid path, arrow, dashed, animated, non-text label, or `labelStyle`     |
| `INVALID_TARGET`            | `target` is not a valid `SVGSVGElement`                                                              |
| `TARGET_OCCUPIED`           | Another active or still-cleaning-up Instance owns the Target                                         |
| `TARGET_UNAVAILABLE`        | The Target is disconnected, has no usable size, or has no invertible CTM                             |

Document revision, Session, Input subscriber, Pointer, and disposed-state failures continue to use `RendererError` from `@nodebraid/renderer-api`. The Provider does not swallow failures. Structural validation occurs before projection changes, and a failure that cannot be rolled back safely explicitly requires the next `reset` to rebuild the Baseline.

## Limitations and non-goals

- Requires explicit Node Size and rectangular interaction bounds; without configuration it still renders straight Edges between valid endpoints;
- Nodes without Ports use node-level Connection Anchors and Ports use canonical boundary Geometry; HTML/React labels, component lifecycles and animation remain outside the current scope;
- No default theme, theme Registry, component slots, or framework adapter;
- Does not interpret Interaction behavior and provides no Commands, drag state machine, Selection writes, or persistence; it only displays an accepted semantic Projection;
- Does not create the SVG Target or take ownership of the caller's existing Target children;
- Not a default Renderer and provides no Registry, default export, or Plugin wrapper.

## Verification evidence

Type tests lock down the named synchronous Factory, Config, and error entry points. Bun tests cover config, viewport-culling bounds math, and value semantics. Real-Chromium tests cover SVG and Interaction projection, live Projection Snapshots and Overlay Geometry, DOM identity, continuous Commits, indexed incremental updates and 2,000-node / 4,000-edge hit-testing and drag scaling, opt-in `viewportCulling` (pan/zoom/resize convergence, cross-viewport edges with offscreen endpoints, lazy `createNodeContent`, offscreen preflight validation, and atomic rollback), Session, Hit Testing, screen-to-SVG coordinate conversion, ResizeObserver, native input policies, Pointer Capture, lost capture, Focus, Runtime Plugin composition, Target reservation, rollback, and disposal. Declaration-artifact checks also ensure that public entry points do not leak implementation details.

## Readable connections

Use `edges` to opt in. Applications synchronously provide a path and optional plain-text label for each Edge, without introducing business fields into Kernel:

```ts
const renderer = createSvgRenderer({
  target,
  edges: {
    previewPath: 'bezier',
    resolve: (edge) => ({
      path: edge.type === 'sequence' ? 'orthogonal' : 'bezier',
      label: edge.type,
    }),
  },
});
```

`previewPath` is required: a drag preview has no Edge yet and does not call `resolve` or materialize an entity. Applications align the preview choice with the eventual Edge mapping; final lane placement is determined after its ID is known.

Document updates capture and validate application results. Session, Viewport, drag previews and hits reuse accepted values. Labels retain literal text, including empty strings, without trimming or HTML interpretation. Callback exceptions preserve their identity; invalid values fail explicitly, and accepted DOM/geometry retain the existing atomic-update and rollback semantics.

New paths delegate to [`@nodebraid/edge-routing`](/en/modules/edge-routing) and support `'straight' | 'orthogonal' | 'bezier' | 'orthogonal-avoid'`, Edge `waypoints`, and self-loop routes. Ordinary Endpoints attach to the source's right and target's left boundary, while Port Endpoints derive world coordinates from resolved `side` (`top` / `right` / `bottom` / `left`, defaulting `target -> left` and `source -> right`) and `offset` (`[0, 1]` or evenly distributed per side in snapshot order). SVG port elements emit `data-nodebraid-port-side` (plus `data-nodebraid-port-label` when `label` is set), and routed paths, parallel lanes, connection/reconnection previews, and arrowheads honor all four side normals. Parallel Edges sharing an unordered Endpoint pair (including Port IDs and self-loops) use deterministic Edge-ID lanes. Adding or removing a sibling may rearrange those paths.

Each Edge has one stable `g[data-nodebraid-edge-id]` (with `data-nodebraid-edge-type`), containing `path[data-nodebraid-edge-path]`, `path[data-nodebraid-edge-arrow]` elements according to `arrow` (`'none' | 'end' | 'start' | 'both'`, default `'end'`), and optional `text[data-nodebraid-edge-label]` (plus a pill background `rect.nodebraid-renderer-svg__edge-label-pill` when `labelStyle.pill` is enabled). `dashed?: boolean | string` emits `stroke-dasharray` and `data-nodebraid-edge-dashed`; `animated?: boolean` emits `data-nodebraid-edge-animated="true"`; multi-line labels split into `<tspan>` rows and support `labelStyle.maxLines` (emitting `data-nodebraid-edge-label-truncated="true"` when truncated) and `labelStyle.className`. Path attribute values are `straight`, `orthogonal`, `bezier`, or `orthogonal-avoid`; commits and path-kind changes retain the outer identity. Selected Edges project inset `circle.nodebraid-renderer-svg__edge-endpoint[data-nodebraid-edge-endpoint-edge-id][data-nodebraid-edge-endpoint="source|target"]` handles along the Edge geometry while exact Port/Anchor centers retain hit priority. Creation and reconnection previews share `g[data-nodebraid-connection-preview]` with a path and arrow (no label), and the reconnecting Edge carries `data-nodebraid-reconnecting="true"`.

Hit Test chooses the closest path/arrow within the CSS-pixel tolerance, with reverse-ID priority for exact ties. Port, Anchor and Node priority remains unchanged. Labels are decorative, with no additional text hit area. Drawing, arrows, label placement and hits share accepted geometry.

Omitting `edges` preserves the original `<line>`, center-based ordinary Endpoints and hit order. Applications still own data editing and codecs; Renderer configuration is not automatically serialized and requires no property panel or new editing Command.

## Custom Node content

`SvgRendererConfig.createNodeContent` synchronously constructs fresh, unattached SVG content from `nodeId`, `type`, `size`, opaque `data` and the target's `document`. The application interprets its own data and uses Node-local coordinates. The Provider owns the returned subtree and stable outer Node, positioning, Selection, rectangular hit bounds and Ports. There is no component or event-resource lifecycle.

Without the callback the original rectangle DOM is retained. A reset reconstructs content; ordinary commits rebuild it only for new Nodes or type/size/data changes. Dragging, position, Selection and Viewport changes preserve content; during an active `node-resize` preview, only a lightweight outline (`rect.nodebraid-renderer-svg__resize-preview[data-nodebraid-resize-preview]`) renders in the interaction layer alongside live Ports, Anchors, incident Edges, and corner handles without rebuilding custom content until the final Commit (ADR-0086). Circle visuals still have rectangular hits. No automatic clipping is introduced.

All candidate content is prepared before live DOM mutation, and child replacement participates in rollback. Invalid output and original callback failures are exposed. This Renderer atomicity cannot undo a Kernel Commit already consumed by Runtime; application validation belongs before data submission.

Every reset also reconstructs content when Runtime independently registers or disposes a Port Contribution, or refreshes via `portService.invalidate()`, at the same Document revision. This keeps the existing Renderer protocol: an incremental Port geometry change is distinct from a Port-only Runtime reset.

## Opt-in viewport culling

Large graphs can opt into viewport culling through `SvgRendererConfig.viewportCulling` (`SvgViewportCullingConfig`):

```ts
const renderer = createSvgRenderer({
  target,
  viewportCulling: {
    enabled: true,
    overscan: 120, // optional Target-local CSS pixels, default 120 (finite >= 0)
  },
});
```

When omitted or `enabled: false`, the Provider preserves full SVG DOM mounting, DOM identity stability, and full-graph SVG export unchanged. When `enabled: true`:

- Only Nodes, routed/straight Edges (including Edges whose endpoints are both offscreen while their path bounds cross the viewport), Ports/Connection Anchors of visible Nodes, and selected-Edge endpoint handles intersecting the effective culling world rect (the visible world rect expanded by `overscan / zoom` on each side) are mounted, retaining canonical ascending ID order per layer;
- Custom `createNodeContent` is deferred for offscreen Nodes until they enter the culling rect and discarded on exit, while missing Node sizes, unavailable Port references, invalid `edges.resolve` presentations, and non-finite Edge geometry still fail deterministically during Document/Interaction preflight;
- Visibility mount/unmount transitions during pan/zoom, live `viewport-pan` / `node-drag` previews, Commits, and `ResizeObserver` target resizes are applied and rolled back atomically via the internal DOM mutation journal;
- `hitTest()`, `getProjectionSnapshot()` (with unexpanded `visibleWorldRect`), and `resolveOverlayGeometry()` continue to operate on the complete accepted graph and spatial indexes with identical semantics.

## Runtime decorations and opt-in background grid

- **Runtime decorations (`updateDecorations`)**: consumes immutable `DecorationSnapshot` updates completely decoupled from `Document`, `History`, `Session`, and `InteractionProjection`. Mounted Node and Edge elements are updated in place via `data-nodebraid-decoration-*` attributes, managed classes, and `--nodebraid-decoration-highlight-color` without rebuilding `createNodeContent` subtrees or committing to Kernel. Node badges and world decorations (`cursor` / `badge`) mount in a dedicated non-interactive `.nodebraid-renderer-svg__decorations` layer (`pointer-events="none"`, unmounted when empty, excluded from `hitTest`), with full support for `viewportCulling`, nested containers, live `node-drag` badge tracking, `reset`, and atomic rollback.
- **Opt-in background grid (`SvgRendererConfig.background`)**: disabled by default; configuring `SvgBackgroundConfig` (`variant: 'dots' | 'lines'`, optional positive finite `gap`, `size`, `minScreenGap`, and non-empty `color`) mounts a non-interactive `.nodebraid-renderer-svg__background` layer (`pointer-events="none"`) backed by an instance-scoped world-aligned `<pattern>` that updates atomically across pan, zoom, live `viewport-pan`, and `ResizeObserver`, automatically doubles its world step when zoomed out below `minScreenGap`, and never participates in `hitTest`.

## Offscreen SVG / PNG snapshot export

`exportSvgSnapshot(input)` renders a complete standalone SVG string and `viewBox` (plus `width`/`height`) offscreen directly from `CanvasView` and optional `PortSnapshot`, `SvgEdgeConfig`, `createNodeContent`, `padding`, `backgroundColor`, `styles`, and `document`:

- Preserves `parentId` nested container layering and default export styling while stripping transient selection and interaction layers and sanitizing illegal XML 1.0 control characters;
- Never reads live renderer DOM, so **all in-viewport and off-screen Nodes, nested containers, and Edges export identically even when the live renderer has `viewportCulling: { enabled: true }`**; runs headlessly without a DOM when `createNodeContent` is omitted.

`exportPngSnapshot(input)` builds on `exportSvgSnapshot` with optional `scale` (default `2`, finite positive) and rasterizes in browser environments via offscreen `Image` + `<canvas>` into `{ blob, bytes, width, height, viewBox }`. Invalid options throw `SvgRendererError('INVALID_CONFIG')`, headless/non-rasterizable environments throw `SvgRendererError('EXPORT_UNAVAILABLE')`, and decode/encode failures throw `SvgRendererError('EXPORT_FAILED')`.
