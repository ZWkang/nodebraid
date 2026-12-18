---
title: Interactive Example
description: Run the complete NodeBraid Basic SVG developer reference application locally.
---

# Interactive Example

NodeBraid's private Examples Application uses React, TanStack Router, shadcn, and Base UI to demonstrate the real public interfaces of the Basic Canvas Composition. It is not a product editor and is never published as an npm package.

## Run locally

```bash
bun install
bun run example:dev
```

Open `/basic-svg` (SVG backend) or `/canvas2d` (zero-dependency native HTML5 Canvas 2D backend) from the URL printed by the development server to exercise Selection, Box Selection, real Clipboard Ctrl/Cmd+C / Ctrl/Cmd+V, Ctrl/Cmd+D Duplicate, Node Drag (with a Grid Snap toggle), arrow-key nudging (Arrow / Shift+Arrow), multi-Node align and distribute, Pan, Zoom, Port-aware Edge Connection and Edge Reconnection, manual Dagre `LR`/`TB` Auto layout, Undo, Redo, Fit View, an interactive Minimap, Node title search and locate, double-click inline Node title editing, Node and Edge property editors, JSON document export/import with `localStorage` draft persistence/restore, standalone SVG export (on `/basic-svg`), and a complete Runtime Reset. `/canvas2d` reuses the exact same Runtime, Plugins, and UI controls as `/basic-svg`, swapping only the `RendererFactory` passed to `createBasicCanvasPlugin`.

The Example explicitly enables readable SVG connections: the initial Discover→Compose Edge has an orthogonal path, direction arrow and text label; dragging Compose output to Ship input creates a Bezier path. Repeating the connection creates separate lanes that can each be selected and reconnected through endpoint handles. Undo/Redo and Layout preserve endpoints and application labels. Labels use the existing application data and survive Document file round trips; application Edge types determine paths, while Renderer configuration stays outside the file. Selecting a single Edge opens the Edge properties panel, which updates the label through `updateEdgeDataCommand` with strict source-Edge conflict protection.

The example depends only on the public entry points of `@nodebraid/adapter-react`, `@nodebraid/core`, and the explicitly selected `@nodebraid/renderer-svg`, `@nodebraid/renderer-canvas2d`, and `@nodebraid/layout-dagre`. The React Adapter owns Runtime mount/remount and stable Snapshot projection; the application continues to own the Runtime Factory, toolbar, and Clipboard state. The application is not deployed separately yet; this page remains the stable description and local entry point.

## Manual Auto layout

The toolbar provides an `LR` (left-to-right, default) / `TB` (top-to-bottom) layout direction selector alongside the Auto layout button (自动布局). The application explicitly chooses Dagre with `full` mode, the selected direction, and an empty Fixed Node set to arrange the whole Canvas; other parameters use the Provider's public defaults. The framework supports Node-topology layout for graphs with Ports through both Dagre and ELK. This example selects only Dagre and has no layout-algorithm selector.

Try selecting a Node and adjusting the view with Pan and Zoom before clicking the button. Layout changes only Node positions, preserving Selection, Viewport, the original Edges, and Endpoint `portId` values. Ports follow their Nodes, existing Edges still connect to the original Ports, and the moved Ports remain usable for new connections. Layout does not automatically Fit View; use the separate Fit View button when needed.

![Basic SVG Nodes, Ports, and original connections after manual layout](/examples/basic-svg-layout.png)

The screenshot uses the separate Fit view control after manual layout to show the complete graph; layout itself preserves the Viewport. Edges remain connected to their original Ports. The algorithm processes only Node topology; the SVG Renderer continues to project Port Geometry. This is not Port-aware layout that uses Port sides, order, or geometry in the algorithm.

A layout with net changes creates one History Entry: one Undo restores the pre-layout positions, and one Redo restores the laid-out positions. Repeating the same deterministic layout with no net changes adds no revision or history. A connection created afterward has its own History Entry.

Page initialization and ordinary edits such as dragging, connecting, copying, and pasting never trigger automatic rearrangement. The button uses the existing Command execution and error card. Failures remain visible, without automatic queueing or retries; the user decides whether to trigger layout again.

## Grid snap, arrangement, navigation, and SVG export

- **Grid snap**: the toolbar toggles a 16-unit world grid snap via `gridSnapService`, snapping the dragged anchor Node during drags while preserving relative spacing across multi-Node selections;
- **Align and distribute**: align left/top for 2+ selected Nodes and distribute horizontally/vertically for 3+ selected Nodes, each committed atomically via `moveNodesCommand`;
- **Arrow-key nudge**: an application plugin registers `Arrow` (8 world units) and `Shift+Arrow` (16 world units) shortcuts via `interactionShortcutService`, moving selected Nodes through `moveNodesCommand`;
- **Minimap and Node search**: the bottom-right Minimap and sidebar Node search use `@nodebraid/session-api` pure geometry/Viewport helpers to project the viewport, click-to-center, and filter/select/center Nodes by title;
- **Standalone SVG export**: **Export SVG** serializes the current non-empty Canvas into a standalone `.svg` file with inlined styles and a computed `viewBox`.

## Save, local draft, and restore files

Click **Export document** to download a complete graph JSON file, or use **Import document** to restore from a file. In the application layer, the Example also observes Kernel Commits and saves the serialized Document via `@nodebraid/document` to a browser `localStorage` draft (`nodebraid.basic-svg.document-v1`), restoring it on reload through `establishHistoryBaselineCommand`. Unreadable drafts are preserved with a visible error rather than overwritten, and **Reset example** clears the local draft before remounting the Runtime.

A successful import replaces the graph and clears previous Undo/Redo; later edits start new History. A failed import displays its error and retains the old graph and History. The current Viewport remains; Selection follows existing ID reconciliation instead of being restored from the file.

The Example application Data Codec accepts only `null` or `{ label: string, tags: string[] }`; Clipboard uses the same business-data constraint. The framework [Document](/en/modules/document) contract accepts other application codecs. Files omit Runtime revision and Session/History. Cancelling file selection leaves the Canvas unchanged, and the same file can be imported again.

## Create and edit generic Nodes and Edges

Select a Node type, then click blank Canvas once to place and select it. Escape cancels placement. Double-clicking a Node opens an application-owned inline title editor that commits through `updateNodeDataCommand`. The Node properties panel keeps an application draft bound to the exact source Node: Apply submits one `updateNodeDataCommand` undoable change and Cancel leaves the Document alone; switching editing targets prompts to apply or discard a dirty draft; moving or modifying that same Node makes the draft stale, preserving input and offering explicit reload while changes to other Nodes remain compatible.

Selecting a single Edge opens the Edge properties panel, which keeps a label draft bound to the exact source Edge and commits through `updateEdgeDataCommand`: changing selection while dirty displays a notice that the previously selected Edge is still being edited alongside Apply/Cancel controls; if that Edge is concurrently updated, reconnected, or removed, Apply surfaces a `STALE_EDGE` alert without overwriting. Node/Edge types, data schemas, the inline title overlay, and property forms belong to this application, not Kernel. Existing file export/import and local drafts preserve the new Nodes, Edges, and application data.
