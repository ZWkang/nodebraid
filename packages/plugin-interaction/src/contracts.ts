import type { ConnectionAnchorIdentity } from '@nodebraid/interaction-api';
import type {
  CanvasCommit,
  CanvasEdge,
  CanvasNode,
  CanvasSnapshot,
  CanvasView,
  EdgeEndpoint,
  EdgeId,
  NodeId,
  Point,
  Size,
} from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import type { SelectionSnapshot } from '@nodebraid/plugin-session';
import type { InputModifiers } from '@nodebraid/renderer-api';
import type { ScreenPoint } from '@nodebraid/session-api';

import type { AlignmentSnap, AlignmentSnapConfig } from './alignment-snap';
import type { GridSnap } from './grid-snap';
import type { InteractionMode } from './interaction-mode';

export interface ConnectionRuleContext {
  readonly source: EdgeEndpoint;
  readonly target: EdgeEndpoint;
  readonly view: CanvasView;
  readonly ports: PortSnapshot;
  readonly reconnectingEdgeId?: EdgeId;
}
export interface ConnectionRuleReason {
  readonly code: string;
  readonly message: string;
}
export type ConnectionDecision =
  { readonly type: 'allow' } | { readonly type: 'deny'; readonly reason: ConnectionRuleReason };
export type ConnectionRule = (context: ConnectionRuleContext) => ConnectionDecision;

export interface ConnectionMaterializationInput {
  readonly source: EdgeEndpoint;
  readonly target: EdgeEndpoint;
}

export type ConnectionMaterializer = (input: ConnectionMaterializationInput) => CanvasEdge;

export interface ConnectionCanvasDropContext {
  readonly source: ConnectionAnchorIdentity;
  readonly worldPoint: Point;
  readonly screenPoint: ScreenPoint;
  readonly modifiers: InputModifiers;
}

export interface ConnectionConfig {
  readonly materializeEdge: ConnectionMaterializer;
  readonly magneticRadius?: number;
  readonly onDropOnCanvas?: (context: ConnectionCanvasDropContext) => void;
}

export interface NodeReparentToGroupConfig {
  readonly enabled: boolean;
  readonly isGroupNode?: (node: Readonly<CanvasNode>) => boolean;
}

export interface NodeEdgeDropContext {
  readonly nodeId: NodeId;
  readonly edgeId: EdgeId;
  readonly worldPoint: Point;
  readonly screenPoint: ScreenPoint;
  readonly modifiers: InputModifiers;
}

export interface NodeDropConfig {
  readonly reparentToGroup?: NodeReparentToGroupConfig;
  readonly onDropOnEdge?: (context: NodeEdgeDropContext) => void;
}

export type InteractionWheelMode = 'zoom' | 'pan-and-pinch';

export interface AutoPanConfig {
  readonly enabled: boolean;
  readonly edgeMargin?: number;
  readonly maxSpeed?: number;
}

export type BoxSelectionMode = 'intersect' | 'contain' | 'directional';

export interface BoxSelectionConfig {
  readonly mode?: BoxSelectionMode;
  readonly includeEdges?: boolean;
}

export type KeyboardActivationTarget =
  Readonly<{ readonly kind: 'node'; readonly id: NodeId }> | Readonly<{ readonly kind: 'edge'; readonly id: EdgeId }>;

export interface KeyboardNavigationConfig {
  readonly enabled?: boolean;
  readonly onActivate?: (target: KeyboardActivationTarget) => void;
}

export interface ZoomShortcutsConfig {
  readonly enabled?: boolean;
  readonly zoomStep?: number;
  readonly fitPadding?: number;
}

export interface InteractionConfig {
  readonly dragThreshold?: number;
  readonly wheelZoomSensitivity?: number;
  readonly minZoom?: number;
  readonly maxZoom?: number;
  readonly wheelMode?: InteractionWheelMode;
  readonly touchGestures?: boolean;
  readonly connectionRule?: ConnectionRule;
  readonly connection?: ConnectionConfig;
  readonly gridSnap?: GridSnap;
  readonly alignmentSnap?: AlignmentSnapConfig;
  readonly mode?: InteractionMode;
  readonly autoPan?: AutoPanConfig;
  readonly boxSelection?: BoxSelectionConfig;
  readonly keyboardNavigation?: KeyboardNavigationConfig;
  readonly zoomShortcuts?: ZoomShortcutsConfig;
  readonly minNodeSize?: Size;
  readonly nodeDrop?: NodeDropConfig;
}

export interface EffectiveInteractionConfig {
  readonly dragThreshold: number;
  readonly wheelZoomSensitivity: number;
  readonly minZoom: number;
  readonly maxZoom: number;
  readonly wheelMode: InteractionWheelMode;
  readonly touchGestures: boolean;
  readonly connectionRule?: ConnectionRule;
  readonly connection?: Readonly<{
    readonly materializeEdge: ConnectionMaterializer;
    readonly magneticRadius: number;
    readonly onDropOnCanvas?: (context: ConnectionCanvasDropContext) => void;
  }>;
  readonly gridSnap: GridSnap;
  readonly alignmentSnap: AlignmentSnap;
  readonly mode: InteractionMode;
  readonly autoPan: Required<AutoPanConfig>;
  readonly boxSelection: Required<BoxSelectionConfig>;
  readonly keyboardNavigation: Readonly<{
    readonly enabled: boolean;
    readonly onActivate?: (target: KeyboardActivationTarget) => void;
  }>;
  readonly zoomShortcuts: Required<ZoomShortcutsConfig>;
  readonly minNodeSize: Size;
  readonly nodeDrop: Readonly<{
    readonly reparentToGroup: Readonly<{
      readonly enabled: boolean;
      readonly isGroupNode?: (node: Readonly<CanvasNode>) => boolean;
    }>;
    readonly onDropOnEdge?: (context: NodeEdgeDropContext) => void;
  }>;
}

export interface MoveNodeInput {
  readonly nodeId: NodeId;
  readonly basePosition: Point;
  readonly position: Point;
  readonly baseParentId?: NodeId;
  readonly parentId?: NodeId | null;
}

export interface MoveNodesInput {
  readonly moves: readonly MoveNodeInput[];
}

export type MoveNodesResult = CanvasCommit | null;

export interface ResizeNodeInput {
  readonly nodeId: NodeId;
  readonly basePosition: Point;
  readonly baseSize: Size;
  readonly position: Point;
  readonly size: Size;
}

export type ResizeNodeResult = CanvasCommit | null;

export interface CreateEdgeInput {
  readonly edge: CanvasEdge;
  readonly source: ConnectionAnchorIdentity;
  readonly target: ConnectionAnchorIdentity;
}

export type CreateEdgeResult = CanvasCommit;

export interface ReconnectEdgeInput {
  readonly edgeId: EdgeId;
  readonly baseSource: EdgeEndpoint;
  readonly baseTarget: EdgeEndpoint;
  readonly source: ConnectionAnchorIdentity;
  readonly target: ConnectionAnchorIdentity;
}

export type ReconnectEdgeResult = CanvasCommit | null;

export interface UpdateEdgeWaypointsInput {
  readonly edgeId: EdgeId;
  readonly baseWaypoints: readonly Point[] | undefined;
  readonly waypoints: readonly Point[] | undefined;
}

export type UpdateEdgeWaypointsResult = CanvasCommit | null;

export interface DeleteSelectionInput {
  readonly selection: SelectionSnapshot;
  /** Exact source Snapshot; unchanged target entity roots retain identity across unrelated Commits. */
  readonly evidence: CanvasSnapshot;
}

export type DeleteSelectionResult = CanvasCommit | null;
