# `@nodebraid/plugin-port`

Activation-scoped Port capability for NodeBraid. Node type and domain Plugins
register named synchronous contributions; the Service resolves immutable,
canonical `PortSnapshot` values for committed Canvas Snapshots.

Definitions per Node sort by explicit finite `order` ascending first (ordered
before unordered), breaking ties by canonical `id` ascending. Repeated
`snapshot(document)` calls for the same `(document.revision, generation)` reuse
the cached frozen `PortSnapshot` after input validation. Call `invalidate()`
when external schema state changes to advance `generation`, clear the snapshot
cache, and notify subscribers via the BFS notification queue.

Port registrations disappear with their owning Activation. Duplicate
contribution IDs, malformed definitions (including invalid `side`, `offset`,
`order`, `label`, or unknown fields), and duplicate Port IDs fail explicitly.
The package does not create Document entities, persistence, product UI, or a
generic registry.
