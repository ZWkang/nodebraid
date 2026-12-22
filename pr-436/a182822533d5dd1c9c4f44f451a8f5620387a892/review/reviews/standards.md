**What this change does:** Hardens runtime validation in `@nodebraid/layout-api` and `@nodebraid/plugin-layout` by rejecting non-object `options`, `options.engine`, static/resolved `capabilities`, and malformed `getPortService` snapshots with bounded `LayoutError` details; skips proxy memoization for non-plain `config` instances while guarding throwing `getPrototypeOf` traps; and clears `cancel-previous` `inFlightController` and abort listeners before `kernel.transact` so synchronous commit observers cannot abort completed requests.

**Round 1 findings verified (`53e0c5f`):**
- `memoizeObjectForSingleCall` checks `signal?.throwIfAborted()` after top-level/nested `isPlainObject` and `Object.getOwnPropertyDescriptor`.
- `forEachDenseArrayElement` deduplicates dense-array validation for `nodes`/`ports` and checks `signal.throwIfAborted()` immediately after `Object.hasOwn`.
- Regression tests cover abort-in-`getPrototypeOf`, abort-in-`Object.hasOwn`, sparse `nodes`/`ports`, and empty `entry.nodeId`.

**Looks good. Ship.**