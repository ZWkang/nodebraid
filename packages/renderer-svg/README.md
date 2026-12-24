# @nodebraid/renderer-svg

> Documentation: [English](https://zwkang.github.io/nodebraid/en/modules/renderer-svg) · [简体中文](https://zwkang.github.io/nodebraid/modules/renderer-svg)

Reference-quality SVG Renderer Provider for NodeBraid.

The package binds one existing `SVGSVGElement` to a synchronous
`createSvgRenderer` Factory. It projects generic Canvas semantics and does not
interpret product Node types or data. NodeBraid does not select it as a default
Renderer.

The Provider applies Node Drag, Node Resize, Edge Waypoint Drag, Viewport Pan, Box Selection, Connection Preview, Edge Reconnection, and Transient Path Overlay (`transient-overlay`) projections over the same keyed
geometry used by Hit Test, Input coordinate conversion, `getProjectionSnapshot()`, `subscribeProjection()`, and
`resolveOverlayGeometry()` (`node`, `edge-label`, and `port` anchors in world and Target-local CSS screen coordinates). Selected Edges project waypoint handles (`circle.nodebraid-renderer-svg__edge-waypoint[data-nodebraid-edge-waypoint-edge-id][data-nodebraid-edge-waypoint-index]`) and idle segment midpoint insert handles (`circle.nodebraid-renderer-svg__edge-waypoint-midpoint`) in `interactionLayer` following ADR-0091 hit-test priority where Ports and Connection Anchors win on hit-distance ties. Single-selected sized Nodes project four semantic corner resize handles (`rect.nodebraid-renderer-svg__resize-handle[data-nodebraid-resize-handle-node-id][data-nodebraid-resize-handle="nw|ne|se|sw"]`) in `interactionLayer` where Ports and Connection Anchors win on hit-distance ties; custom `createNodeContent` Nodes render a lightweight `rect.nodebraid-renderer-svg__resize-preview[data-nodebraid-resize-preview]` outline during resize and only rebuild custom content once on Commit (ADR-0086). Transient path overlays render inside `interactionLayer` as non-hittable `g[data-nodebraid-transient-overlay]` / `path[data-nodebraid-transient-overlay-path]` elements with `pointer-events="none"`, and `NodeDragInteractionProjection.dropTarget` renders non-interactive `[data-nodebraid-drop-target="group" | "edge"][data-nodebraid-drop-target-id]` highlights in `interactionLayer`, participating in the same atomic DOM rollback journal and clearing on `null`, stale updates, or Document `reset`. It
derives source/target Port Geometry for Nodes with Port definitions—honoring optional `side`
(`top` / `right` / `bottom` / `left`, defaulting `target -> left` and
`source -> right`) and normalized `offset` (`[0, 1]` or even distribution per
resolved side in snapshot order), emitting `data-nodebraid-port-side` and
optional `data-nodebraid-port-label` on SVG port elements—and Node-level Connection Anchors for Nodes without
them, using a CSS-pixel hit tolerance. Reset or incompatible Document/Session updates clear stale projections; compatible
commits reapply Preview atomically; `ResizeObserver` updates Target dimensions and notifies projection subscribers.
Native `lostpointercapture` is normalized to semantic Pointer cancellation,
`dblclick` / `contextmenu` / `pointerleave` are normalized to `double-click` /
`context-menu` / `pointer.leave` (retaining `input.contextMenu` policy and
`decideDisposition` support), `KeyboardInput` records `isComposing` and checks
target focus before applying `input.keyboard` policy, and `setCursor` updates
inline cursor only on change and restores the target's initial inline cursor on
`dispose()`, without exposing browser event objects.

The Provider writes geometry plus stable classes and data attributes (including `data-nodebraid-node-type`, `data-nodebraid-edge-type`, `data-nodebraid-depth`, and optional `data-nodebraid-parent-id` for nested graphs, mounting container Nodes in `.nodebraid-renderer-svg__containers` below `.nodebraid-renderer-svg__edges` and leaf Nodes in `.nodebraid-renderer-svg__nodes` above it sorted by `(ancestryDepth asc, canonical id asc)` with matching depth-aware Hit Testing, while keeping flat graphs 100% unchanged in 3-layer DOM order and behavior), but no runtime theme. A minimal application stylesheet can start with:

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

.nodebraid-renderer-svg__box-selection {
  fill: color-mix(in srgb, currentColor 12%, transparent);
  stroke: currentColor;
}

[data-nodebraid-selected='true'] {
  stroke-width: 2;
}
```

## Readable Edge paths

Opt in with `edges` to render `straight`, `orthogonal`, `bezier`, or
`orthogonal-avoid` paths with source-to-target arrows, backed by
`@nodebraid/edge-routing`. Applications synchronously map a complete Edge to a
`SvgEdgePresentation`; the framework does not interpret the Edge's opaque
business data.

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

`SvgEdgePath`, `SvgEdgeArrow`, `SvgEdgeLabelStyle`, `SvgEdgePresentation` and `SvgEdgeConfig` are exported types.
`SvgEdgePresentation` also accepts optional `dashed?: boolean | string` (emitting `stroke-dasharray` and `data-nodebraid-edge-dashed`), `animated?: boolean` (`data-nodebraid-edge-animated="true"`), `arrow?: 'none' | 'end' | 'start' | 'both'` (default `'end'`), and `labelStyle?: { pill?: boolean; maxLines?: number; className?: string }` (supporting multi-line `\n`/`\r\n` `<tspan>` rows, `data-nodebraid-edge-label-truncated="true"` when clipped, and an optional `.nodebraid-renderer-svg__edge-label-pill` `<rect>` behind the text).
`previewPath` is required because a Connection Preview has no Edge yet. It does
not call `resolve` or materialize an Edge; applications align the preview choice
with the eventual Edge. Committed lane ordering is determined once its ID exists.

The Provider captures and validates resolver results at Document updates, retaining
plain text exactly, including empty labels. Session, Viewport, drag previews and
Hit Test reuse accepted values. Invalid results fail with `INVALID_EDGE_PRESENTATION`;
callback failures retain their original identity. Failed projection updates keep
the prior accepted DOM and geometry, subject to the existing explicit rollback
failure contract. No callback failure substitutes a straight line.

New paths connect ordinary Endpoints at source/right and target/left Node boundaries;
qualified Endpoints retain actual Port Geometry and honor all four side normals
(`top`, `right`, `bottom`, `left`) for orthogonal/Bezier stubs, control points,
connection/reconnection previews, and arrowhead orientation. Parallel Edges sharing an unordered
Endpoint pair (including Port IDs) are placed in deterministic lanes by Edge ID.
Adding or removing a sibling may rearrange that group's derived paths. Short,
reverse, overlapping, waypoint-constrained, and self-loop connections are routed
deterministically; `'orthogonal-avoid'` routes around other bounded Nodes.

Each Edge owns one stable `<g data-nodebraid-edge-id>` with descendant
`path[data-nodebraid-edge-path="straight|orthogonal|bezier|orthogonal-avoid"]`,
`path[data-nodebraid-edge-arrow]` and optional `text[data-nodebraid-edge-label]`.
The outer identity survives commits and path-kind changes. Selected Edges also project
`circle.nodebraid-renderer-svg__edge-endpoint[data-nodebraid-edge-endpoint-edge-id][data-nodebraid-edge-endpoint="source|target"]`
handles inset along the Edge geometry; exact Port/Anchor centers keep hit priority over handles.
New Connection and Edge Reconnection Previews use one `g[data-nodebraid-connection-preview]`
containing a path and arrow, without a label, and mark the reconnecting Edge with
`data-nodebraid-reconnecting="true"`. Selection stays on the entity group. Applications provide the stylesheet.

Hit Test uses the closest path or arrow within the CSS-pixel tolerance; exact ties
follow the existing reverse-ID order. Node and Port priority is unchanged. Labels
are decorative plain text and have no independent hit area. Drawing, dragging,
arrow direction, label placement and hits use the same accepted geometry.

Without `edges`, ordinary non-self-loop Edges without `waypoints` retain the
existing straight `<line>` DOM, center-based ordinary Endpoints and hit order;
self-loops and Edges with `waypoints` render as `<path>` through `@nodebraid/edge-routing`
with shared hit-testing. Presentation is Provider state, not a new Kernel
schema, editing Command or editor panel. Applications retain data editing and codec
ownership; Provider configuration is not automatically serialized.

## Application-owned Node content

The optional static `createNodeContent` callback constructs SVG content from the
application's Node type and opaque data. It receives a frozen
`SvgNodeContentContext` containing `nodeId`, `type`, frozen `size`, the original
`data` reference and the Target's `document`. The application owns type dispatch
and data validation; the Provider does not define a Node schema or registry.
The callback is captured when the Renderer is created. Changing its configuration
object or closed-over application state does not itself trigger reconstruction.

```ts
const renderer = createSvgRenderer({
  target,
  createNodeContent({ document, data, size }) {
    if (typeof data !== 'string') throw new TypeError('This application expects string Node data.');
    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    text.setAttribute('x', String(size.width / 2));
    text.setAttribute('y', String(size.height / 2));
    text.setAttribute('text-anchor', 'middle');
    text.textContent = data;
    return text;
  },
});
```

Each invocation returns a fresh, detached `SVGElement` root in Node-local
coordinates. After return, the Provider owns that subtree. Content construction
is synchronous and must not mutate other DOM or retain resources requiring
cleanup; this interface does not manage event subscriptions, asynchronous
components, HTML/React components or per-Node lifecycle hooks. Application data
continues to follow the Kernel's immutable-value contract.

Configured Nodes use a stable outer `<g>` with the existing Node class, identity
and Selection attributes, plus `transform="translate(x y)"`. The Provider owns
that outer element, positioning, Port/Anchor geometry and Viewport transformations.
An ordinary Commit reconstructs content only for added Nodes or changed type,
size values or data identity. Position, Selection, Viewport, incremental Port geometry
and drag previews retain content identity. Every `reset` reconstructs all content,
including Runtime resets at the same Document revision after independent Port
Contribution registration or disposal. Internal
content elements may be replaced when content changes. Without the callback,
the existing `<rect>` DOM and geometry attributes remain unchanged.

Visual content does not change the declared rectangular Node bounds used for
Hit Test, Box Selection and Port placement. A circle's rectangle corners remain
selectable. The Provider does not add clipping or correct overflowing content.

All candidate content is prepared before changing live DOM. Constructor errors
retain their original identity; invalid, attached or reused roots fail with
`SvgRendererError` code `INVALID_NODE_CONTENT`. Content replacement participates
in the existing DOM rollback journal, including restoration of the original
subtree objects. No construction failure silently switches to a plain rectangle.
This atomicity protects accepted Renderer state, not a Kernel Commit that has
already happened; Runtime synchronization failures retain their existing explicit
fault and recovery behavior.

## Opt-in viewport culling

Large graphs can enable `viewportCulling` on `SvgRendererConfig` (`SvgViewportCullingConfig`):

```ts
const renderer = createSvgRenderer({
  target,
  viewportCulling: {
    enabled: true,
    overscan: 120, // optional Target-local CSS pixels (default 120, finite >= 0)
  },
});
```

When omitted or `enabled: false`, the Provider retains full DOM mounting, keyed identity, and full-graph SVG export semantics unchanged.

When `viewportCulling.enabled === true`:

- Only Nodes, routed/straight Edges (including Edges whose endpoints are both offscreen while their routed/straight bounds cross the viewport), Ports/Connection Anchors of visible Nodes, and selected-Edge endpoint handles intersecting the effective culling world rect (the visible world rect expanded by `overscan / zoom` on every side) are mounted in the SVG DOM, preserving canonical ascending ID order per layer.
- Custom `createNodeContent` construction is deferred for offscreen Nodes until they enter the culling rect and discarded when they leave, while missing Node sizes, unavailable Port references, invalid `edges.resolve` presentations, and non-finite Edge geometry still fail deterministically during Document/Interaction preflight.
- Visibility mount/unmount updates during `reset`, `commit`, `updateSession`, live `viewport-pan` and `node-drag` previews, and `ResizeObserver` target resizes are applied and rolled back atomically via the internal DOM mutation journal.
- `hitTest()`, `getProjectionSnapshot()`, and `resolveOverlayGeometry()` continue to query the complete accepted graph and spatial indexes with identical semantics.

## Runtime decorations and opt-in background grid

- **Runtime decorations (`updateDecorations`)**: consumes immutable `DecorationSnapshot` updates decoupled from Document, History, Session, and `InteractionProjection`. Node and Edge elements are updated in place via `data-nodebraid-decoration-*` attributes, managed classes, and `--nodebraid-decoration-highlight-color` without rebuilding `createNodeContent` subtrees or committing to Kernel. Node badges and world decorations (`cursor` / `badge`) render in a non-interactive `.nodebraid-renderer-svg__decorations` layer (`pointer-events="none"`, excluded from `hitTest` and unmounted when empty), compatible with `viewportCulling`, nested containers, `reset`, and atomic DOM rollback.
- **Opt-in background grid (`SvgRendererConfig.background`)**: configure `SvgBackgroundConfig` (`variant: 'dots' | 'lines'`, optional `gap`, `size`, `color`, `minScreenGap`) to mount a non-interactive `.nodebraid-renderer-svg__background` layer (`pointer-events="none"`) backed by an instance-scoped world-aligned `<pattern>` whose world step automatically doubles when zoomed out below `minScreenGap`. Default off; never participates in `hitTest`.

## Offscreen SVG / PNG snapshot export

`exportSvgSnapshot(input)` renders a complete standalone SVG string and `viewBox` (`{ svg, viewBox, width, height }`) offscreen directly from `CanvasView` plus optional `PortSnapshot`, `SvgEdgeConfig`, `createNodeContent`, `padding`, `backgroundColor`, `styles`, and `document`:

- Supports `parentId` nested container layering, strips transient selection/interaction state (including `aria-selected`), and sanitizes XML 1.0 illegal control characters.
- Never scrapes live Renderer DOM, so **all in-viewport and off-screen Nodes and Edges export identically even when the live SVG Renderer has `viewportCulling: { enabled: true }`**.
- Runs headlessly without a DOM when `createNodeContent` is omitted.

`exportPngSnapshot(input)` builds on `exportSvgSnapshot` with optional `scale` (default `2`, finite positive) and rasterizes via browser `Image` + `<canvas>` into `{ blob, bytes, width, height, viewBox }`. Invalid options fail with `SvgRendererError('INVALID_CONFIG')`, non-rasterizable/headless environments fail with `SvgRendererError('EXPORT_UNAVAILABLE')`, and decode/encode failures fail with `SvgRendererError('EXPORT_FAILED')`.

## Accessibility (`SvgAccessibilityConfig`, ADR-0125)

Configure optional `accessibility` on `SvgRendererConfig`:

- `rootTabIndex?: number` (default `0` when omitted and target has no `tabindex`, allowing keyboard `Tab` entry directly into the canvas; pass `-1` to restore legacy non-tabbable behavior).
- `canvasLabel?: string` (default `'Canvas'`, mapped to root `<svg role="application" aria-label="...">` without clobbering caller-owned attributes).
- `describeNode?: (node: Readonly<CanvasNode>) => string` and `describeEdge?: (edge: Readonly<CanvasEdge>) => string` (synchronous label resolvers with safe fallback to `Node <id>` / `Edge <id>`, updated in place on Commit).
- `announceStatus?: boolean` (default `false`; mounts a visually hidden `aria-live="polite"` status announcer for selection and structural Commit changes, cleared on `reset` and removed on `dispose()`).
- Nodes (`role="group"`), Edges (`role="img"`), and Ports (`aria-label`) maintain instance-scoped collision-free DOM `id`s and `aria-selected`, and root `aria-activedescendant` tracks the single mounted selected entity with zero dangling references across deselection, multi-selection, `viewportCulling`, `reset`, and `dispose()`.

## Development

Run package scripts from the monorepo root:

```bash
bun run --filter '@nodebraid/renderer-svg' typecheck
bun run --filter '@nodebraid/renderer-svg' test
bun run --filter '@nodebraid/renderer-svg' test:browser
bun run --filter '@nodebraid/renderer-svg' build
```

## License

[MIT](./LICENSE)
