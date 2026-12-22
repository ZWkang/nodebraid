---
title: Roadmap
description: Future NodeBraid directions kept strictly separate from currently delivered capabilities.
---

# Roadmap

This Roadmap records directions that have not shipped. It promises no dates, package names, or final APIs. A direction appears in [Current Status](/en/status) and [All modules](/en/modules/) only after it enters the current implementation, public exports, and verification gates.

## Publication identity

Before packages can be released for external applications, the project must migrate to an npm scope it owns and update manifests, dependencies, documentation, and the release workflow together. This is a prerequisite for a public installation experience, but it is outside the scope of the current documentation-site implementation.

## Renderer ecosystem

Both official Renderer Providers — SVG (`@nodebraid/renderer-svg`) and native HTML5 Canvas 2D (`@nodebraid/renderer-canvas2d`) — have proven real Target, Document/Session synchronization, input, Hit Testing, lifecycle, and cross-backend parity. Future WebGL, Konva, Pixi, or other Providers should ship independently through the same contract rather than adding a default Renderer or dynamic Registry to core.

## Interaction extensions and framework integration

Independent Behavior and Shortcut Plugins now deliver Duplicate Selection and explicit Clipboard Copy/Cut/Paste over a shared in-memory Canvas Fragment. Selection, Box Selection, Delete Selection, multi-Node dragging (with `gridSnapService` grid snapping), Pan, Wheel Zoom (with `wheelMode: 'pan-and-pinch'` and opt-in `touchGestures`), the Port Capability, Port-aware/node-level Edge Connection, Edge Reconnection (`reconnectEdgeCommand`), synchronous `connectionRule` and `connectionFeedbackService`, one-shot `nodePlacementService`, `interactionShortcutService`, and the Activation-scoped extensible Interaction Tool Host (`interactionToolService`, ADR-0097) with `TransientPathOverlayProjection` are also delivered. History bounded entries (`maxEntries`), commit coalescing, and `historyGroupService`, strict source-guarded Node/Edge data editing (`updateEdgeDataCommand`), and pure `@nodebraid/session-api` geometry/Viewport helpers have also landed.

The public React Adapter now delivers Runtime Mounting and stable Snapshot projection. Vue or other framework adapters still require independent designs that follow their own framework conventions while remaining between the Runtime and UI framework without acquiring a second source of Document authority. Automatic/cloud Persistence, a cross-version Clipboard format, Port box selection, built-in lasso or domain tool packages on top of the Tool Host, object/alignment-guide snapping, and built-in canvas text editing or component Nodes remain separate future designs.

## Composition and examples

The backend-neutral Basic Canvas Composition, React Adapter, and private Examples Application are now delivered, with Chromium verification of the real Router page, React mount/unmount/remount, Selection, Box Selection, trusted Ctrl/Cmd+C / Ctrl/Cmd+X / Ctrl/Cmd+V Clipboard, Ctrl/Cmd+D Duplicate, Delete, Move, grid snapping, multi-Node align/distribute, arrow-key nudging, Connection and Edge Reconnection, Dagre `LR`/`TB` manual layout, History, viewport controls, interactive Minimap, Node search and locate, inline Node title and Edge label editing, JSON/SVG export, `localStorage` draft restore, and Runtime Reset. Future framework adapters or product examples remain explicit application-layer capabilities. The Plugin Host will not install the preset implicitly, and the preset will not choose a default Renderer.

## Later exploration

Automatic/cloud Persistence, Collaboration, remote synchronization, and additional Layout or Renderer Providers each require their own use cases, contracts, and verification (while `@nodebraid/document` already provides explicit `migrations` for cross-version document files, online collaboration and cloud storage remain out of scope). They are exploration directions today, not shipped or committed modules.
