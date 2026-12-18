# `@nodebraid/adapter-react`

React lifecycle and stable Snapshot projection for NodeBraid Canvas Runtimes.

The package owns one deep lifecycle seam: `useRuntimeMount()` binds an
application-provided, target-specific async Runtime Factory to a stable React
callback ref. It serializes Strict Mode remounts, prevents stale Runtime
publication, disposes every returned Runtime at most once, and reports create or
dispose failures without changing their identity.

```tsx
const reportFailure: RuntimeMountFailureReporter = ({ error }) => {
  queueMicrotask(() => {
    throw error;
  });
};

function Canvas() {
  const mount = useRuntimeMount(createApplicationRuntime, reportFailure);

  return (
    <>
      <svg ref={mount.ref} />
      {mount.snapshot.status === 'ready' ? <RuntimeView runtime={mount.snapshot.runtime} /> : null}
    </>
  );
}
```

Changing the Target or Factory identity creates a new mount generation. Keep the
Factory identity stable unless a remount or retry is intended. A stale Factory
result is never published and is disposed before the next Factory starts. React
cannot await effect cleanup, so deterministic disposal means exactly-once
ownership and strict create/dispose ordering; lifecycle failures are also sent to
the required Reporter when no mounted React caller remains.

Attach `mount.ref` to exactly one live React Target. A second simultaneous Target
fails explicitly because a callback-ref `null` notification cannot identify which
of two Targets detached.

## Snapshot Hooks & Fine-Grained Selectors

`useKernelView()`, `useSessionSnapshot()`, `useHistorySnapshot()`, and the
generic `useServiceSnapshot()` project existing stable Runtime Service Snapshots
with `useSyncExternalStore`. `useRendererProjection()` and `useOverlayGeometry()`
project effective Renderer projection snapshots and overlay anchor geometry, and
`formatViewportCssTransform()` formats a validated NodeBraid `Viewport` into a
CSS `translate(...px, ...px) scale(...)` transform string for HTML overlay
layers. They do not copy authoritative state, expose writes, or fabricate
optional values. Render Runtime consumers inside the ready branch so Hooks
remain unconditional in that child module.

Each Snapshot Hook preserves its full-snapshot signature and provides an optional
selector overload `(service, selector, isEqual = Object.is)` that caches the
selected slice per Hook instance so unrelated commits or 60fps viewport pan/zoom
do not re-render consumers whose selected slice remains equal:

```tsx
function SelectionPanel({ session }: { session: SessionService }) {
  const selection = useSessionSnapshot(session, (snapshot) => snapshot.selection);
  return <output>{selection.nodeIds.length}</output>;
}

function GridBadge({ gridSnap }: { gridSnap: SubscribableSnapshotService<GridSnap> }) {
  const summary = useServiceSnapshot(
    gridSnap,
    (snapshot) => ({ enabled: snapshot.enabled, step: snapshot.enabled ? snapshot.step : null }),
    (previous, next) => previous.enabled === next.enabled && previous.step === next.step,
  );
  return <output>{summary.enabled ? summary.step : 'off'}</output>;
}
```

`SubscribableSnapshotService<Snapshot>` (`{ getSnapshot(): Snapshot; subscribe(listener: () => void): () => void }`)
lets applications subscribe directly to `gridSnapService`, `interactionToolService`,
`connectionFeedbackService`, or any other read-only snapshot service without
adding package dependencies to `@nodebraid/adapter-react`.

## SSR & React 18/19 Compatibility

`@nodebraid/adapter-react` supports React 18 and React 19 (`peerDependencies.react`: `>=18.0.0 <20.0.0`).

- All Snapshot Hooks bind `useSyncExternalStore`'s `getServerSnapshot` to the
  same stable snapshot / cached selector reader, allowing `renderToString` and
  `hydrateRoot` to succeed cleanly whenever read-only Services are available
  during server rendering (the application remains responsible for matching
  initial snapshots across server render and client hydration).
- `useRuntimeMount()` uses an SSR-safe isomorphic layout effect (`useLayoutEffect`
  in browser environments to preserve commit-phase cancellation and reporter
  semantics; `useEffect` on the server to avoid React 18 SSR warnings). During
  SSR it renders `status: 'pending'` without invoking the Runtime Factory, then
  mounts on the client once the callback ref attaches.

## Non-Goals

The Adapter does not provide React Context, Providers, Renderer JSX, Node
components, product UI, controlled Documents, write proxies, registries,
serialization, persistence, or a cross-framework abstraction.
