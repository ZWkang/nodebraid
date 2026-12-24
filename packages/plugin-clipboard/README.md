# @nodebraid/plugin-clipboard

Explicit Clipboard Copy/Cut/Paste Behavior and Shortcut Plugins for NodeBraid.

`createClipboardPlugin()` registers public Copy, Cut, and Paste Commands. The
application injects an abort-aware text transport, a Canvas Fragment text codec,
and complete fresh-ID materialization, plus optional `includeDescendants`,
`missingParentPolicy` (`'reject' | 'detach'`), `transformNodeData`, and
`transformEdgeData` options for cross-document nested paste and reference
rewriting. NodeBraid owns selected-node subgraph capture, write-before-delete
Cut with snapshot target-identity guards, decoded Fragment validation,
single-Transaction commits, current-target checks, History integration, and the
resulting Session Selection.

`createClipboardShortcutPlugin()` contributes exact focused Ctrl/Cmd+C (allowed
in `'read-only'` mode), Ctrl/Cmd+X, and Ctrl/Cmd+V (blocked in `'read-only'`
mode) through the single Interaction Shortcut authority. Generic packages never
access `navigator.clipboard`, provide an in-memory fallback, or claim opaque
`data` is JSON-safe.

## Development

```bash
bun run --filter '@nodebraid/plugin-clipboard' build:dependencies
bun run --filter '@nodebraid/plugin-clipboard' build:test-dependencies
bun run --filter '@nodebraid/plugin-clipboard' typecheck
bun run --filter '@nodebraid/plugin-clipboard' test
bun run --filter '@nodebraid/plugin-clipboard' build
```

## License

[MIT](./LICENSE)
