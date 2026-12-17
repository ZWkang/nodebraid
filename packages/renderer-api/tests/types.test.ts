import { test } from 'bun:test';

import type { InteractionProjection } from '@nodebraid/interaction-api';
import type { EdgeId, NodeId } from '@nodebraid/kernel';
import type { ScreenPoint as SessionScreenPoint, SessionSnapshot } from '@nodebraid/session-api';

import type {
  CanvasRenderer,
  HitResult,
  InputDisposition,
  OverlayAnchorTarget,
  OverlayGeometry,
  RendererDocumentUpdate,
  RendererFactory,
  RendererInput,
  RendererProjectionSnapshot,
  ScreenPoint,
  ScreenRect,
} from '../src';

test('keeps Renderer construction and updates strongly typed', () => {
  const verifyTypes = (
    renderer: CanvasRenderer,
    update: RendererDocumentUpdate,
    snapshot: SessionSnapshot,
    factory: RendererFactory<{ target: string }>,
    input: RendererInput,
    targetNodeId: NodeId,
    targetEdgeId: EdgeId,
  ) => {
    renderer.updateDocument(update);
    renderer.updateSession(snapshot);
    const interaction: InteractionProjection = { type: 'node-drag', nodes: [] };
    renderer.updateInteraction(interaction);
    renderer.updateInteraction(null);
    const projection: RendererProjectionSnapshot = renderer.getProjectionSnapshot();
    const stopProjection: () => void = renderer.subscribeProjection(() => undefined);
    const nodeTarget: OverlayAnchorTarget = { type: 'node', nodeId: targetNodeId };
    const edgeTarget: OverlayAnchorTarget = { type: 'edge-label', edgeId: targetEdgeId };
    const portTarget: OverlayAnchorTarget = { type: 'port', nodeId: targetNodeId, portId: 'output' };
    const overlay: OverlayGeometry | null =
      renderer.resolveOverlayGeometry(nodeTarget) ??
      renderer.resolveOverlayGeometry(edgeTarget) ??
      renderer.resolveOverlayGeometry(portTarget);
    const rect: ScreenRect | undefined = overlay?.screenRect;
    void projection.visibleWorldRect;
    void projection.documentRevision;
    void projection.interactive;
    void stopProjection;
    void rect;
    const screenPoint: ScreenPoint = { x: 0, y: 0 };
    const sessionScreenPoint: SessionScreenPoint = screenPoint;
    const hit: HitResult | null = renderer.hitTest(sessionScreenPoint);
    if (hit?.type === 'edge-endpoint') {
      const endpoint: 'source' | 'target' = hit.endpoint;
      void endpoint;
    }
    const created: CanvasRenderer | PromiseLike<CanvasRenderer> = factory({ target: 'surface' });
    renderer.subscribeInput(
      (received): InputDisposition | void => {
        void received;
        return input === received ? { defaultAction: 'prevent' } : undefined;
      },
      (received): InputDisposition | void => (input === received ? { defaultAction: 'prevent' } : undefined),
    );
    // @ts-expect-error Renderer has no universal mount target.
    renderer.mount(document.body);
    // @ts-expect-error Session updates require the shared Session Snapshot contract.
    renderer.updateSession({ selection: { nodeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    // @ts-expect-error Renderer Projection Snapshots are read-only.
    projection.interactive = false;
    // @ts-expect-error Overlay Geometry results are read-only.
    if (overlay) overlay.visible = false;
    return created;
  };
  void verifyTypes;
});
