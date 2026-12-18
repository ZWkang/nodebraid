import type { EdgeId, NodeId, Point, Size } from '@nodebraid/kernel';

export type LayoutMode = 'full' | 'incremental';

export type LayoutPortSide = 'left' | 'right' | 'top' | 'bottom';

export interface LayoutInputPort {
  readonly id: string;
  readonly side?: LayoutPortSide;
  readonly order?: number;
  readonly offset?: number;
}

export interface LayoutInputNode {
  readonly id: NodeId;
  readonly position: Point;
  readonly size: Size;
  readonly fixed: boolean;
  readonly parentId?: NodeId;
  readonly ports?: readonly LayoutInputPort[];
}

export interface LayoutInputEdge {
  readonly id: EdgeId;
  readonly sourceNodeId: NodeId;
  readonly targetNodeId: NodeId;
  readonly sourcePortId?: string;
  readonly targetPortId?: string;
}

export interface LayoutInput {
  readonly revision: number;
  readonly mode: LayoutMode;
  readonly nodes: readonly LayoutInputNode[];
  readonly edges: readonly LayoutInputEdge[];
  readonly isSubset?: boolean;
}

export type LayoutNodePortsResolver = (nodeId: NodeId) => readonly LayoutInputPort[] | undefined;

export interface LayoutInputOptions {
  readonly mode: LayoutMode;
  readonly fixedNodeIds: readonly NodeId[];
  readonly nodeIds?: readonly NodeId[];
  readonly ports?: Readonly<Partial<Record<NodeId, readonly LayoutInputPort[]>>>;
  readonly getNodePorts?: LayoutNodePortsResolver;
}

export interface LayoutPosition {
  readonly id: NodeId;
  readonly position: Point;
}

export interface LayoutNodeSize {
  readonly id: NodeId;
  readonly size: Size;
}

export interface LayoutEdgeWaypoints {
  readonly id: EdgeId;
  readonly waypoints: readonly Point[];
}

export interface LayoutProposal {
  readonly sourceRevision: number;
  readonly positions: readonly LayoutPosition[];
  readonly sizes?: readonly LayoutNodeSize[];
  readonly edgeWaypoints?: readonly LayoutEdgeWaypoints[];
}

export interface LayoutCapabilities {
  readonly incremental: boolean;
  readonly fixedNodes: boolean;
  readonly selfLoops: boolean;
  readonly nested?: boolean;
  readonly subset?: boolean;
  readonly ports?: boolean;
  readonly edgeRouting?: boolean;
}

export interface LayoutComputeContext {
  readonly signal: AbortSignal;
}

export interface LayoutEngine<Config> {
  readonly id: string;
  readonly capabilities: LayoutCapabilities;
  readonly resolveCapabilities?: (config: Config) => LayoutCapabilities;
  compute(input: LayoutInput, config: Config, context: LayoutComputeContext): Promise<LayoutProposal>;
}

export interface LayoutEngineDefinition<Config> {
  readonly id: string;
  readonly capabilities: LayoutCapabilities;
  readonly resolveCapabilities?: (config: Config) => LayoutCapabilities;
  readonly compute: (
    input: LayoutInput,
    config: Config,
    context: LayoutComputeContext,
  ) => LayoutProposal | PromiseLike<LayoutProposal>;
}
