---
title: Capability Map
description: Understand NodeBraid's eight current capability families and package composition from a developer's perspective.
---

# Capability Map

Package boundaries keep dependencies clear, but evaluating a system starts with a different question: “What can it help me build?” NodeBraid's current workspace packages form eight capability families. Each family connects contracts, Runtime integration, and optional Providers instead of selling infrastructure packages in isolation.

| Capability family                                               | Question it answers                                                             | Current delivery                                                                                                     |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| [Foundations](/en/capabilities/foundations)                     | How are capabilities composed, activated, disposed, and diagnosed?              | Core facade, Plugin Host, Diagnostics, and Spatial Index                                                             |
| [Composition](/en/capabilities/composition)                     | How is a Renderer selected explicitly for a complete basic Runtime?             | Basic Canvas Composition                                                                                             |
| [Framework Integration](/en/capabilities/framework-integration) | How do Canvas Runtime lifecycle and snapshots integrate into React?             | React Adapter                                                                                                        |
| [Graph State](/en/capabilities/graph-state)                     | Who owns the Document, and where do Selection and Viewport live?                | Document, Kernel, Canvas Fragment, Kernel Plugin, Session API, Session Plugin, Validation API, and Validation Plugin |
| [Execution & History](/en/capabilities/execution-history)       | How are behaviors executed and Document Commits undone or redone?               | Node Editing Plugin, Node Grouping Plugin, Command Plugin, and History Plugin                                        |
| [Layout](/en/capabilities/layout)                               | How is layout computed asynchronously and committed to the current revision?    | Layout API, Runtime integration, Dagre, ELK                                                                          |
| [Interaction](/en/capabilities/interaction)                     | How does normalized input become selection, drag, connection, and editing work? | Interaction API, Port API, Port Plugin, Interaction Plugin, Duplicate Selection Plugin, and Clipboard Plugin         |
| [Rendering Contract](/en/capabilities/rendering-contract)       | How can a rendering backend integrate without polluting core state?             | Edge Routing, Renderer API, Renderer Plugin, SVG Renderer Provider, and Canvas 2D Renderer Provider                  |

## A typical composition

```text
Application
    │ installs
    ▼
Plugin Host
    ├── Kernel Plugin ──▶ authoritative Document
    ├── Session Plugin ─▶ Selection + Viewport
    ├── Command Plugin ─▶ typed behaviors
    ├── History Plugin ─▶ Undo / Redo
    ├── Layout Plugin ──▶ explicit Layout Engine
    ├── Interaction Plugin ▶ Selection / Drag / Pan / Zoom
    └── Renderer Plugin ▶ application-provided Renderer Factory
```

The Plugin Host installs none of these capabilities implicitly, and `@nodebraid/core` remains a public facade. An application can install each member explicitly or explicitly install the Basic Canvas Composition; Renderer and other Provider choices remain application-owned.

## Next

- Run the smallest Kernel Runtime in the [Quick Start](/en/guide/quick-start).
- Browse every package in [All Modules](/en/modules/).
- Read [Current Status](/en/status) for publication constraints and known gaps.
