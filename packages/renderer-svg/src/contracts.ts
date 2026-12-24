import type { EdgeRoutingStrategy } from '@nodebraid/edge-routing';
import type { CanvasEdge, CanvasNode, NodeId, Size } from '@nodebraid/kernel';

export interface SvgDomEventPolicy {
  readonly preventDefault?: boolean;
  readonly stopPropagation?: boolean;
}

export interface SvgInputPolicies {
  readonly pointer?: SvgDomEventPolicy;
  readonly wheel?: SvgDomEventPolicy;
  readonly keyboard?: SvgDomEventPolicy;
  readonly contextMenu?: SvgDomEventPolicy;
}

export interface SvgViewportCullingConfig {
  readonly enabled: boolean;
  readonly overscan?: number;
}

export type SvgBackgroundVariant = 'dots' | 'lines';

export interface SvgBackgroundConfig {
  readonly variant: SvgBackgroundVariant;
  readonly gap?: number;
  readonly size?: number;
  readonly color?: string;
  readonly minScreenGap?: number;
}

export interface SvgAccessibilityConfig {
  readonly rootTabIndex?: number;
  readonly canvasLabel?: string;
  readonly describeNode?: (node: Readonly<CanvasNode>) => string;
  readonly describeEdge?: (edge: Readonly<CanvasEdge>) => string;
  readonly announceStatus?: boolean;
}

export interface SvgRendererConfig {
  readonly target: SVGSVGElement;
  readonly edgeHitTolerance?: number;
  readonly connectionAnchorHitTolerance?: number;
  readonly input?: SvgInputPolicies;
  readonly createNodeContent?: SvgNodeContentFactory;
  readonly edges?: SvgEdgeConfig;
  readonly viewportCulling?: SvgViewportCullingConfig;
  readonly background?: SvgBackgroundConfig;
  readonly accessibility?: SvgAccessibilityConfig;
}

export type SvgEdgePath = EdgeRoutingStrategy;

export type SvgEdgeArrow = 'none' | 'end' | 'start' | 'both';

export interface SvgEdgeLabelStyle {
  readonly pill?: boolean;
  readonly maxLines?: number;
  readonly className?: string;
}

export interface SvgEdgePresentation {
  readonly path: SvgEdgePath;
  readonly label?: string;
  readonly dashed?: boolean | string;
  readonly animated?: boolean;
  readonly arrow?: SvgEdgeArrow;
  readonly labelStyle?: SvgEdgeLabelStyle;
}

export interface SvgEdgeConfig {
  readonly resolve: (edge: Readonly<CanvasEdge>) => Readonly<SvgEdgePresentation>;
  readonly previewPath: SvgEdgePath;
}
export interface SvgNodeContentContext {
  readonly nodeId: NodeId;
  readonly type: string;
  readonly size: Size;
  readonly data: unknown;
  readonly document: Document;
}

/** Constructs a fresh, detached SVG subtree in Node-local coordinates. */
export type SvgNodeContentFactory = (context: Readonly<SvgNodeContentContext>) => SVGElement;
