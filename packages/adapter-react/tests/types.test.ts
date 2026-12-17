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
  useSessionSnapshot,
  type RuntimeFactory,
  type RuntimeMountFailureReporter,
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
  };

  void verifyRuntimeMount;
  void verifySnapshots;
});
