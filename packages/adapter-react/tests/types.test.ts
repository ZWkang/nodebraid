import { test } from 'bun:test';

import type { EdgeId, NodeId } from '@nodebraid/kernel';
import type { HistoryService } from '@nodebraid/plugin-history';
import type { KernelService } from '@nodebraid/plugin-kernel';
import type { RendererService } from '@nodebraid/plugin-renderer';
import type { SessionService } from '@nodebraid/plugin-session';

import {
  formatViewportCssTransform,
  useHistorySnapshot,
  useKernelView,
  useOverlayGeometry,
  useRendererProjection,
  useRuntimeMount,
  useServiceSnapshot,
  useSessionSnapshot,
  type RuntimeFactory,
  type RuntimeMountFailureReporter,
  type SubscribableSnapshotService,
} from '../src';

test('keeps the React Adapter interface narrow and type-safe', () => {
  interface Runtime {
    dispose(): Promise<void>;
    readonly marker: 'runtime';
  }

  const verifyRuntimeMount = (
    factory: RuntimeFactory<SVGSVGElement, Runtime>,
    reportFailure: RuntimeMountFailureReporter,
  ) => {
    const mount = useRuntimeMount(factory, reportFailure);
    const targetRef: typeof mount.ref = mount.ref;
    if (mount.snapshot.status === 'ready') {
      const target: SVGSVGElement = mount.snapshot.target;
      const runtime: Runtime = mount.snapshot.runtime;
      void target;
      void runtime;
    }
    if (mount.snapshot.status === 'failed') {
      const phase: 'create' | 'dispose' = mount.snapshot.failure.phase;
      void phase;
    }
    // @ts-expect-error Runtime lifecycle ownership stays inside the Adapter.
    mount.dispose();
    // @ts-expect-error A Runtime must provide deterministic async disposal.
    useRuntimeMount(async () => ({ marker: 'runtime' as const }), reportFailure);
    void targetRef;
  };

  const verifySnapshots = (
    kernel: KernelService,
    session: SessionService,
    history: HistoryService,
    renderer: RendererService,
    targetNodeId: NodeId,
    targetEdgeId: EdgeId,
    customService: SubscribableSnapshotService<Readonly<{ activeTool: string; snapped: boolean }>>,
  ) => {
    const view = useKernelView(kernel);
    const sessionSnapshot = useSessionSnapshot(session);
    const historySnapshot = useHistorySnapshot(history);
    const projection = useRendererProjection(renderer);
    const nodeGeometry = useOverlayGeometry(renderer, { type: 'node', nodeId: targetNodeId });
    const edgeGeometry = useOverlayGeometry(renderer, { type: 'edge-label', edgeId: targetEdgeId });
    const portGeometry = useOverlayGeometry(renderer, { type: 'port', nodeId: targetNodeId, portId: 'out' });
    const emptyGeometry = useOverlayGeometry(renderer, null);
    const transform: string = formatViewportCssTransform(projection.viewport);
    void edgeGeometry;
    void portGeometry;
    void emptyGeometry;
    void transform;
    const customSnapshot = useServiceSnapshot(customService);
    const revision: number = useKernelView(kernel, (currentView) => currentView.snapshot.revision);
    const kernelSummary: Readonly<{ revision: number }> = useKernelView(
      kernel,
      (currentView) => ({ revision: currentView.snapshot.revision }),
      (previous, next) => previous.revision === next.revision,
    );
    const zoom: number = useSessionSnapshot(session, (snapshot) => snapshot.viewport.zoom);
    const selectionSummary: Readonly<{ count: number }> = useSessionSnapshot(
      session,
      (snapshot) => ({ count: snapshot.selection.nodeIds.length }),
      (previous, next) => previous.count === next.count,
    );
    const canUndo: boolean = useHistorySnapshot(history, (snapshot) => snapshot.canUndo);
    const historySummary: Readonly<{ canUndo: boolean; canRedo: boolean }> = useHistorySnapshot(
      history,
      (snapshot) => ({ canUndo: snapshot.canUndo, canRedo: snapshot.canRedo }),
      (previous, next) => previous.canUndo === next.canUndo && previous.canRedo === next.canRedo,
    );
    const activeTool: string = useServiceSnapshot(customService, (snapshot) => snapshot.activeTool);
    const toolSummary: Readonly<{ tool: string }> = useServiceSnapshot(
      customService,
      (snapshot) => ({ tool: snapshot.activeTool }),
      (previous, next) => previous.tool === next.tool,
    );
    const sessionViaGeneric: SessionService extends SubscribableSnapshotService<infer Snapshot> ? Snapshot : never =
      useServiceSnapshot(session);
    const historyViaGeneric: HistoryService extends SubscribableSnapshotService<infer Snapshot> ? Snapshot : never =
      useServiceSnapshot(history);
    // @ts-expect-error Canvas Views remain immutable through the React projection.
    view.snapshot.revision = 2;
    // @ts-expect-error Session Snapshots remain immutable through the React projection.
    sessionSnapshot.viewport.zoom = 2;
    // @ts-expect-error History Snapshots remain immutable through the React projection.
    historySnapshot.canUndo = false;
    // @ts-expect-error Renderer Projection Snapshots remain immutable through the React projection.
    projection.interactive = true;
    // @ts-expect-error Overlay Geometry remains immutable through the React projection.
    if (nodeGeometry) nodeGeometry.visible = false;
    // @ts-expect-error Generic service snapshots remain immutable through the React projection.
    customSnapshot.activeTool = 'pan';
    // @ts-expect-error KernelService uses read()/observeCommits() rather than getSnapshot()/subscribe().
    useServiceSnapshot(kernel);
    useSessionSnapshot(
      session,
      (snapshot) => snapshot.viewport.zoom,
      // @ts-expect-error Equality comparator types must match the selected slice.
      (previous: string, next: string) => previous === next,
    );
    void revision;
    void kernelSummary;
    void zoom;
    void selectionSummary;
    void canUndo;
    void historySummary;
    void activeTool;
    void toolSummary;
    void sessionViaGeneric;
    void historyViaGeneric;
  };

  void verifyRuntimeMount;
  void verifySnapshots;
});
