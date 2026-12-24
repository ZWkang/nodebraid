import { test } from 'bun:test';

import type { InteractionProjection } from '@nodebraid/interaction-api';
import type { EdgeId, NodeId } from '@nodebraid/kernel';
import type { ScreenPoint as SessionScreenPoint, SessionSnapshot } from '@nodebraid/session-api';

import type {
  CanvasRenderer,
  ContextMenuInput,
  DecorationLayerInput,
  DecorationLayerSnapshot,
  DecorationSnapshot,
  DoubleClickInput,
  EdgeDecoration,
  HitResult,
  InputDisposition,
  KeyboardInput,
  NodeDecoration,
  OverlayAnchorTarget,
  OverlayGeometry,
  PointerLeaveInput,
  RendererCursor,
  RendererDocumentUpdate,
  RendererFactory,
  RendererInput,
  RendererProjectionSnapshot,
  ResizeHandle,
  ScreenPoint,
  ScreenRect,
  WorldDecoration,
  WorldDecorationKind,
} from '../src';

test('keeps Renderer construction and updates strongly typed', () => {
  const verifyTypes = (
    renderer: CanvasRenderer,
    update: RendererDocumentUpdate,
    snapshot: SessionSnapshot,
    factory: RendererFactory<{ target: string }>,
    input: RendererInput,
    cursor: RendererCursor,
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
    } else if (hit?.type === 'edge-waypoint') {
      const waypointEdgeId: EdgeId = hit.edgeId;
      const waypointIndex: number = hit.index;
      void waypointEdgeId;
      void waypointIndex;
    } else if (hit?.type === 'resize-handle') {
      const handle: ResizeHandle = hit.handle;
      const resizedNodeId: NodeId = hit.nodeId;
      void handle;
      void resizedNodeId;
    }
    renderer.setCursor?.(cursor);
    const nodeDec: NodeDecoration = {
      nodeId: targetNodeId,
      status: 'running',
      className: 'active',
      highlightColor: '#22c55e',
      badge: '1',
    };
    const edgeDec: EdgeDecoration = {
      edgeId: targetEdgeId,
      status: 'flowing',
      className: 'flowing',
      highlightColor: '#3b82f6',
      animated: true,
    };
    const kind: WorldDecorationKind = 'cursor';
    const worldDec: WorldDecoration = {
      id: 'c1',
      position: { x: 10, y: 20 },
      kind,
      label: 'Remote',
      color: '#f97316',
    };
    const layerInput: DecorationLayerInput = { nodes: [nodeDec], edges: [edgeDec], world: [worldDec] };
    const layerSnapshot: DecorationLayerSnapshot = {
      layerId: 'exec',
      nodes: [nodeDec],
      edges: [edgeDec],
      world: [worldDec],
    };
    const decorationSnapshot: DecorationSnapshot = { revision: 1, layers: [layerSnapshot] };
    renderer.updateDecorations?.(decorationSnapshot);
    void layerInput;
    const minimalRenderer: CanvasRenderer = {
      updateDocument() {},
      updateSession() {},
      updateInteraction() {},
      getProjectionSnapshot: () => projection,
      subscribeProjection: () => () => {},
      resolveOverlayGeometry: () => null,
      subscribeInput: () => () => {},
      hitTest: () => null,
      capturePointer() {},
      releasePointer() {},
      focus() {},
      dispose: async () => {},
    };
    void minimalRenderer;
    // @ts-expect-error DecorationSnapshot is readonly.
    decorationSnapshot.revision = 2;
    // @ts-expect-error WorldDecorationKind is restricted to 'cursor' | 'badge'.
    const invalidWorldKind: WorldDecorationKind = 'tooltip';
    void invalidWorldKind;
    if (input.type === 'pointer.leave') {
      const leave: PointerLeaveInput = input;
      void leave.pointerId;
    } else if (input.type === 'double-click') {
      const dbl: DoubleClickInput = input;
      void dbl.button;
    } else if (input.type === 'context-menu') {
      const menu: ContextMenuInput = input;
      void menu.screenPoint;
    } else if (input.type === 'key.down' || input.type === 'key.up') {
      const keyboard: KeyboardInput = input;
      const composing: boolean | undefined = keyboard.isComposing;
      void composing;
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
    // @ts-expect-error Cursor values are restricted to the narrow RendererCursor union.
    renderer.setCursor?.('wait');
    // @ts-expect-error Renderer Projection Snapshots are read-only.
    projection.interactive = false;
    // @ts-expect-error Overlay Geometry results are read-only.
    if (overlay) overlay.visible = false;
    return created;
  };
  void verifyTypes;
});
