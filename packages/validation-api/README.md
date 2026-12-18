# `@nodebraid/validation-api`

Backend-neutral graph validation value contracts for NodeBraid. A
`ValidationSnapshot` is derived from a committed Canvas Snapshot, its aligned
`PortSnapshot` generation, and current validation rule contributions; it is not
a Document entity or serialized store.

The package depends only on `@nodebraid/kernel` and exports immutable value
types plus narrow lookup helpers. Runtime rule registration and incremental
evaluation belong to `@nodebraid/plugin-validation`.
