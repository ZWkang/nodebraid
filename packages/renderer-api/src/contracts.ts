import type { InteractionProjection } from '@nodebraid/interaction-api';
import type { CanvasCommit, CanvasView, EdgeId, NodeId, Point, Size } from '@nodebraid/kernel';
import type { PortRole, PortSnapshot } from '@nodebraid/port-api';
import type { ScreenPoint, SessionSnapshot, Viewport, WorldRect } from '@nodebraid/session-api';

export interface ScreenRect {
  /** Logical Target-local screen coordinates; browser Providers interpret values as CSS pixels. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Immutable effective projection state for overlay synchronization; referentially stable when unchanged. */
export interface RendererProjectionSnapshot {
  readonly viewport: Viewport;
  readonly targetSize: Size;
  readonly visibleWorldRect: WorldRect;
  readonly documentRevision: number;
  readonly interactive: boolean;
}

export type OverlayAnchorTarget =
  | { readonly type: 'node'; readonly nodeId: NodeId }
  | { readonly type: 'edge-label'; readonly edgeId: EdgeId }
  | { readonly type: 'port'; readonly nodeId: NodeId; readonly portId: string };

export interface OverlayGeometry {
  readonly worldRect: WorldRect;
  readonly screenRect: ScreenRect;
  readonly worldPoint: Point;
  readonly screenPoint: ScreenPoint;
  readonly visible: boolean;
}

export interface InputModifiers {
  readonly alt: boolean;
  readonly control: boolean;
  readonly meta: boolean;
  readonly shift: boolean;
}

export type PointerButton = 'primary' | 'auxiliary' | 'secondary' | 'back' | 'forward';

export type PointerType = 'mouse' | 'pen' | 'touch' | 'unknown';

export interface PointerInput {
  readonly type: 'pointer.down' | 'pointer.move' | 'pointer.up' | 'pointer.cancel';
  readonly pointerId: number;
  readonly pointerType: PointerType;
  /** Both points describe the same input under the Renderer’s accepted Viewport. */
  readonly screenPoint: ScreenPoint;
  readonly worldPoint: Point;
  readonly button: PointerButton | null;
  readonly pressedButtons: readonly PointerButton[];
  readonly modifiers: InputModifiers;
}

export interface PointerLeaveInput {
  readonly type: 'pointer.leave';
  readonly pointerId: number;
  readonly pointerType: PointerType;
}

export interface DoubleClickInput {
  readonly type: 'double-click';
  readonly screenPoint: ScreenPoint;
  readonly worldPoint: Point;
  readonly button: PointerButton;
  readonly modifiers: InputModifiers;
}

export interface ContextMenuInput {
  readonly type: 'context-menu';
  readonly screenPoint: ScreenPoint;
  readonly worldPoint: Point;
  readonly modifiers: InputModifiers;
}

export interface WheelInput {
  readonly type: 'wheel';
  readonly screenPoint: ScreenPoint;
  readonly worldPoint: Point;
  /** Provider-normalized logical-screen-pixel deltas. */
  readonly deltaX: number;
  readonly deltaY: number;
  readonly modifiers: InputModifiers;
}

export interface KeyboardInput {
  readonly type: 'key.down' | 'key.up';
  readonly key: string;
  readonly code: string;
  readonly repeat: boolean;
  /** Defaults to false when omitted by older tests or Providers. */
  readonly isComposing?: boolean;
  readonly modifiers: InputModifiers;
}

export interface FocusInput {
  readonly type: 'focus.gained' | 'focus.lost';
}

export type RendererInput =
  PointerInput | PointerLeaveInput | DoubleClickInput | ContextMenuInput | WheelInput | KeyboardInput | FocusInput;

export type RendererCursor = 'default' | 'pointer' | 'grab' | 'grabbing' | 'crosshair' | 'move' | 'not-allowed';

export interface InputDisposition {
  readonly defaultAction: 'prevent';
}

export type RendererInputListener = (input: RendererInput) => void | InputDisposition;
export type RendererInputDispositionListener = (input: RendererInput) => void | InputDisposition;

export type ResizeHandle = 'nw' | 'ne' | 'se' | 'sw';

export type HitResult =
  | { readonly type: 'canvas'; readonly worldPoint: Point }
  | { readonly type: 'node'; readonly nodeId: NodeId; readonly worldPoint: Point }
  | { readonly type: 'edge'; readonly edgeId: EdgeId; readonly worldPoint: Point }
  | {
      readonly type: 'edge-endpoint';
      readonly edgeId: EdgeId;
      readonly endpoint: 'source' | 'target';
      readonly worldPoint: Point;
    }
  | {
      readonly type: 'edge-waypoint';
      readonly edgeId: EdgeId;
      readonly index: number;
      readonly worldPoint: Point;
    }
  | {
      readonly type: 'resize-handle';
      readonly nodeId: NodeId;
      readonly handle: ResizeHandle;
      readonly worldPoint: Point;
    }
  | {
      readonly type: 'port';
      readonly nodeId: NodeId;
      readonly portId: string;
      readonly role: PortRole;
      readonly worldPoint: Point;
    }
  | {
      readonly type: 'connection-anchor';
      readonly nodeId: NodeId;
      readonly role: 'source' | 'target';
      readonly worldPoint: Point;
    };

export interface NodeDecoration {
  readonly nodeId: NodeId;
  readonly status?: string;
  readonly className?: string;
  readonly highlightColor?: string;
  readonly badge?: string;
}

export interface EdgeDecoration {
  readonly edgeId: EdgeId;
  readonly status?: string;
  readonly className?: string;
  readonly highlightColor?: string;
  readonly animated?: boolean;
}

export type WorldDecorationKind = 'cursor' | 'badge';

export interface WorldDecoration {
  readonly id: string;
  readonly position: Point;
  readonly kind: WorldDecorationKind;
  readonly label?: string;
  readonly color?: string;
}

export interface DecorationLayerInput {
  readonly nodes?: readonly NodeDecoration[];
  readonly edges?: readonly EdgeDecoration[];
  readonly world?: readonly WorldDecoration[];
}

export interface DecorationLayerSnapshot {
  readonly layerId: string;
  readonly nodes: readonly NodeDecoration[];
  readonly edges: readonly EdgeDecoration[];
  readonly world: readonly WorldDecoration[];
}

/** Immutable runtime visual decoration projection decoupled from Document, History, Session, and InteractionProjection. */
export interface DecorationSnapshot {
  readonly revision: number;
  readonly layers: readonly DecorationLayerSnapshot[];
}

export type RendererDocumentUpdate =
  | { readonly type: 'reset'; readonly view: CanvasView; readonly ports?: PortSnapshot }
  | { readonly type: 'commit'; readonly commit: CanvasCommit; readonly ports?: PortSnapshot };

/** Provider seam: semantic projection and input facts without Document or Session write authority. */
export interface CanvasRenderer {
  /** Reset establishes a Baseline; Commit must be contiguous with the accepted Baseline. */
  updateDocument(update: RendererDocumentUpdate): void;
  updateSession(snapshot: SessionSnapshot): void;
  updateInteraction(projection: InteractionProjection | null): void;
  updateDecorations?(snapshot: DecorationSnapshot): void;
  getProjectionSnapshot(): RendererProjectionSnapshot;
  subscribeProjection(listener: () => void): () => void;
  resolveOverlayGeometry(target: OverlayAnchorTarget): OverlayGeometry | null;
  subscribeInput(listener: RendererInputListener, decideDisposition?: RendererInputDispositionListener): () => void;
  hitTest(point: ScreenPoint): HitResult | null;
  capturePointer(pointerId: number): void;
  releasePointer(pointerId: number): void;
  focus(): void;
  setCursor?(cursor: RendererCursor): void;
  /** Terminal, asynchronous, and idempotent for one target-bound Renderer Instance. */
  dispose(): Promise<void>;
}

/** Provider-owned construction seam; Config may contain the concrete backend Target. */
export type RendererFactory<Config> = (config: Readonly<Config>) => CanvasRenderer | PromiseLike<CanvasRenderer>;
