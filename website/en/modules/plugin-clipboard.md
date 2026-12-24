---
title: '@nodebraid/plugin-clipboard'
description: Explicit Clipboard Copy/Cut/Paste Behavior and Shortcut Plugins.
---

# `@nodebraid/plugin-clipboard`

::: warning Package is not publicly released
This name describes the current source module boundary; it is not an npm installation claim.
:::

## Public interface

- `copySelectionToClipboardCommand`, `cutSelectionCommand`, and `pasteClipboardCommand`;
- `createClipboardPlugin()` and `createClipboardShortcutPlugin()` (default `Mod+C`, `Mod+X`, and `Mod+V`, customizable via `copyShortcut`, `cutShortcut`, and `pasteShortcut`);
- an abort-aware `ClipboardTextTransport`;
- an application-owned `CanvasFragmentTextCodec` and fresh-ID materializer, plus optional `includeDescendants`, `missingParentPolicy: 'reject' | 'detach'`, `transformNodeData`, and `transformEdgeData` options for cross-document nested paste and reference rewriting;
- `ClipboardError` identities for transport, codec, Fragment, mapping, target, commit, and post-Commit Selection failures.

Copy captures one committed Canvas Fragment when the Command starts. Empty and edge-only Selection do not touch the Clipboard. Cut captures and writes the Canvas Fragment to the external Clipboard first (leaving the Document and Selection unchanged if encoding, writing, or abort fails), then validates snapshot target identity evidence and removes the selected Nodes and their full incident Edge closure in one synchronous Transaction before clearing Selection, supporting single-step Undo/Redo restoration. Paste reads and decodes asynchronously, validates the Fragment, fresh IDs, external parents, and current Selection immediately before one synchronous Transaction, then selects mapped original members. Undo removes the Paste; Redo restores only the Document.

The Plugin never accesses `navigator.clipboard`, has no silent in-memory fallback, and provides no generic JSON codec for arbitrary `unknown`. The Examples Application's real browser Adapter and NodeBraid-specific envelope that validates example data (`null` or `{ label, tags }`) are application code, not a framework serialization format.
