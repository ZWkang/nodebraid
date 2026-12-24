import type { EdgeId, NodeId, Point, Size } from '@nodebraid/kernel';
import type { ConnectionTargetReference } from '@nodebraid/port-api';
import type { Viewport, WorldRect } from '@nodebraid/session-api';

export type ConnectionAnchorRole = 'source' | 'target';

export interface ConnectionAnchorIdentity extends ConnectionTargetReference {
  readonly role: ConnectionAnchorRole;
}

export interface ConnectionFeedbackReason {
  readonly origin: 'structure' | 'rule';
  readonly code: string;
  readonly message: string;
}
export type ConnectionFeedbackTarget =
  | { readonly type: 'none' }
  | { readonly type: 'valid'; readonly anchor: ConnectionAnchorIdentity }
  | { readonly type: 'invalid'; readonly anchor: ConnectionAnchorIdentity; readonly reason: ConnectionFeedbackReason };

export type ConnectionPreviewTarget =
  | Exclude<ConnectionFeedbackTarget, { type: 'invalid' }>
  | { readonly type: 'invalid'; readonly anchor: ConnectionAnchorIdentity; readonly reason?: ConnectionFeedbackReason };

export type ConnectionFeedbackSnapshot =
  | { readonly type: 'idle' }
  | {
      readonly type: 'preview';
      readonly edgeId?: EdgeId;
      readonly endpoint?: ConnectionAnchorRole;
      readonly source: ConnectionAnchorIdentity;
      readonly target: ConnectionFeedbackTarget;
    }
  | {
      readonly type: 'rejected';
      readonly edgeId?: EdgeId;
      readonly endpoint?: ConnectionAnchorRole;
      readonly source: ConnectionAnchorIdentity;
      readonly target: ConnectionAnchorIdentity;
      readonly reason: ConnectionFeedbackReason;
    };

export interface ConnectionPreviewInteractionProjection {
  readonly type: 'connection-preview';
  readonly source: ConnectionAnchorIdentity;
  readonly pointerWorldPoint: Point;
  readonly target: ConnectionPreviewTarget;
}

export interface EdgeReconnectionInteractionProjection {
  readonly type: 'edge-reconnection';
  readonly edgeId: EdgeId;
  readonly endpoint: ConnectionAnchorRole;
  readonly fixedAnchor: ConnectionAnchorIdentity;
  readonly pointerWorldPoint: Point;
  readonly target: ConnectionPreviewTarget;
}

export interface EdgeWaypointDragInteractionProjection {
  readonly type: 'edge-waypoint-drag';
  readonly edgeId: EdgeId;
  readonly baseWaypoints: readonly Point[];
  readonly waypoints: readonly Point[];
}

export interface BoxSelectionInteractionProjection {
  readonly type: 'box-selection';
  readonly rect: WorldRect;
}

export type AlignmentGuideOrientation = 'vertical' | 'horizontal';

export interface AlignmentGuide {
  readonly orientation: AlignmentGuideOrientation;
  readonly position: number;
  readonly start: number;
  readonly end: number;
}

export interface NodeDragProjectionNode {
  readonly nodeId: NodeId;
  readonly basePosition: Point;
  readonly position: Point;
}

export type NodeDragDropTarget =
  { readonly type: 'group'; readonly nodeId: NodeId } | { readonly type: 'edge'; readonly edgeId: EdgeId };

export interface NodeDragInteractionProjection {
  readonly type: 'node-drag';
  readonly nodes: readonly NodeDragProjectionNode[];
  readonly guides?: readonly AlignmentGuide[];
  readonly dropTarget?: NodeDragDropTarget;
}

export interface NodeResizeInteractionProjection {
  readonly type: 'node-resize';
  readonly nodeId: NodeId;
  readonly basePosition: Point;
  readonly baseSize: Size;
  readonly position: Point;
  readonly size: Size;
}

export interface ViewportPanInteractionProjection {
  readonly type: 'viewport-pan';
  readonly baseViewport: Viewport;
  readonly viewport: Viewport;
}

export interface TransientOverlayPath {
  readonly points: readonly Point[];
  readonly closed?: boolean;
  readonly kind: string;
}

export interface TransientPathOverlayProjection {
  readonly type: 'transient-overlay';
  readonly paths: readonly TransientOverlayPath[];
}

export type InteractionProjection =
  | NodeDragInteractionProjection
  | NodeResizeInteractionProjection
  | ViewportPanInteractionProjection
  | ConnectionPreviewInteractionProjection
  | EdgeReconnectionInteractionProjection
  | EdgeWaypointDragInteractionProjection
  | BoxSelectionInteractionProjection
  | TransientPathOverlayProjection;
