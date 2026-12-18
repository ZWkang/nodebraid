# `@nodebraid/port-api`

Backend-neutral Port value contracts for NodeBraid. A `PortSnapshot` is derived
from a committed Canvas Snapshot and current domain contributions; it is not a
Document entity or serialized Port store.

`PortDefinition` declares `id`, `role`, and optional `side` (`PortSide`:
`'top' | 'right' | 'bottom' | 'left'`), normalized `offset` (`[0, 1]`), numeric
`order`, and plain-text `label`. The package exports immutable value types plus
narrow lookup helpers that lazily index frozen snapshots for constant-time
lookups. Runtime registration and invalidation belong to `@nodebraid/plugin-port`,
while geometry and hit testing belong to concrete Renderer Providers.
