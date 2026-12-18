import type { EdgeRoutingStrategy } from '@nodebraid/edge-routing';
import type { CanvasEdge, NodeId, Size } from '@nodebraid/kernel';

export interface Canvas2dDomEventPolicy {
  readonly preventDefault?: boolean;
  readonly stopPropagation?: boolean;
}

export interface Canvas2dInputPolicies {
  readonly pointer?: Canvas2dDomEventPolicy;
  readonly wheel?: Canvas2dDomEventPolicy;
  readonly keyboard?: Canvas2dDomEventPolicy;
  readonly contextMenu?: Canvas2dDomEventPolicy;
}

export type Canvas2dEdgePath = EdgeRoutingStrategy;

export interface Canvas2dEdgePresentation {
  readonly path: Canvas2dEdgePath;
  readonly label?: string;
}

export interface Canvas2dEdgeConfig {
  readonly resolve: (edge: Readonly<CanvasEdge>) => Readonly<Canvas2dEdgePresentation>;
  readonly previewPath: Canvas2dEdgePath;
}

export interface Canvas2dNodeRenderContext {
  readonly ctx: CanvasRenderingContext2D;
  readonly nodeId: NodeId;
  readonly type: string;
  readonly size: Size;
  readonly data: unknown;
  readonly selected: boolean;
  readonly zoom: number;
  readonly devicePixelRatio: number;
}

/** Paints a Node in Node-local coordinates with origin at the Node's top-left corner. */
export type Canvas2dNodeRenderer = (context: Readonly<Canvas2dNodeRenderContext>) => void;

export interface Canvas2dContextRecoveryEvent {
  readonly lostCount: number;
  readonly restoredCount: number;
  readonly documentRevision: number | null;
}

export interface Canvas2dRendererConfig {
  readonly target: HTMLElement;
  readonly edgeHitTolerance?: number;
  readonly connectionAnchorHitTolerance?: number;
  readonly devicePixelRatio?: number;
  readonly maxDevicePixelRatio?: number;
  readonly frameBatching?: boolean;
  readonly overscan?: number;
  readonly inputPolicies?: Canvas2dInputPolicies;
  readonly renderNode?: Canvas2dNodeRenderer;
  readonly edges?: Canvas2dEdgeConfig;
  readonly onContextLost?: (event: Readonly<Canvas2dContextRecoveryEvent>) => void;
  readonly onContextRestored?: (event: Readonly<Canvas2dContextRecoveryEvent>) => void;
}
