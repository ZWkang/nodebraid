import type { LayoutEngine, LayoutInputOptions, LayoutInputPort, LayoutMode } from '@nodebraid/layout-api';
import type { Command } from '@nodebraid/plugin-command';
import type { KernelService } from '@nodebraid/plugin-kernel';

type LayoutCanvasView = ReturnType<KernelService['read']>;
type LayoutCanvasSnapshot = LayoutCanvasView['snapshot'];
type LayoutNodeId = LayoutInputOptions['fixedNodeIds'][number];

export type LayoutCommandResult = ReturnType<KernelService['transact']>;

export type LayoutConcurrencyStrategy = 'first-commit-wins' | 'cancel-previous';

export interface LayoutPortSnapshotEntry {
  readonly nodeId: LayoutNodeId;
  readonly ports: readonly (LayoutInputPort & { readonly role?: 'source' | 'target' })[];
}

export interface LayoutPortSnapshotLike {
  readonly nodes: readonly LayoutPortSnapshotEntry[];
}

export interface LayoutPortServiceLike {
  snapshot(document: LayoutCanvasSnapshot): LayoutPortSnapshotLike;
}

export type LayoutPluginNodePortsResolver = (
  nodeId: LayoutNodeId,
  view: LayoutCanvasView,
) => readonly LayoutInputPort[] | undefined;

export interface LayoutCommandInput<Config> {
  readonly mode: LayoutMode;
  readonly fixedNodeIds: LayoutInputOptions['fixedNodeIds'];
  readonly config: Config;
  readonly nodeIds?: readonly LayoutNodeId[];
  readonly portAware?: boolean;
}

export interface CreateLayoutPluginOptions<Config> {
  readonly engine: LayoutEngine<Config>;
  readonly command: Command<LayoutCommandInput<Config>, LayoutCommandResult>;
  readonly concurrency?: LayoutConcurrencyStrategy;
  readonly getNodePorts?: LayoutPluginNodePortsResolver;
  readonly getPortService?: () => LayoutPortServiceLike | undefined;
}
