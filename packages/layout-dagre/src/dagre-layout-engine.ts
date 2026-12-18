import { graphlib, layout } from '@dagrejs/dagre';
import { defineLayoutEngine, type LayoutInput } from '@nodebraid/layout-api';

import type { DagreLayoutConfig } from './contracts';
import { resolveDagreLayoutConfig, type EffectiveDagreLayoutConfig } from './dagre-config';

export const dagreLayoutEngine = defineLayoutEngine<DagreLayoutConfig>({
  id: 'dagre',
  capabilities: { incremental: false, fixedNodes: false, selfLoops: true },
  compute(input, config, context) {
    context.signal.throwIfAborted();
    const effectiveConfig = resolveDagreLayoutConfig(config);
    // Graphlib joins endpoint IDs and edge names with control-character delimiters.
    const nodeKeys = new Map(input.nodes.map((node, index) => [node.id, `node-${index}`]));
    const rankSpacing = resolveDagreRankSpacing(input, effectiveConfig);
    const graph = new graphlib.Graph({ directed: true, multigraph: true })
      .setGraph({
        rankdir: effectiveConfig.direction,
        nodesep: effectiveConfig.nodeSpacing,
        edgesep: effectiveConfig.edgeSpacing,
        ranksep: rankSpacing,
        marginx: effectiveConfig.marginX,
        marginy: effectiveConfig.marginY,
      })
      .setDefaultEdgeLabel(() => ({}));
    for (const node of input.nodes) {
      graph.setNode(nodeKeys.get(node.id)!, { width: node.size.width, height: node.size.height });
    }
    for (const [index, edge] of input.edges.entries()) {
      graph.setEdge(nodeKeys.get(edge.sourceNodeId)!, nodeKeys.get(edge.targetNodeId)!, {}, `edge-${index}`);
    }
    layout(graph);
    context.signal.throwIfAborted();
    return {
      sourceRevision: input.revision,
      positions: input.nodes.map((node) => {
        const result = graph.node(nodeKeys.get(node.id)!) as { x: number; y: number };
        return {
          id: node.id,
          position: {
            x: result.x - node.size.width / 2,
            y: result.y - node.size.height / 2,
          },
        };
      }),
    };
  },
});

function resolveDagreRankSpacing(input: LayoutInput, config: EffectiveDagreLayoutConfig): number {
  const horizontal = config.direction === 'LR' || config.direction === 'RL';
  const rankMargin = horizontal ? config.marginX : config.marginY;
  let totalRankExtent = 0;
  let hasZeroRankNode = false;
  for (const node of input.nodes) {
    const rankExtent = horizontal ? node.size.width : node.size.height;
    totalRankExtent += rankExtent;
    if (rankExtent === 0) hasZeroRankNode = true;
  }
  const rankScale = totalRankExtent + rankMargin;
  if (!hasZeroRankNode || rankScale + config.rankSpacing / 4 > rankScale) {
    return config.rankSpacing;
  }
  const zeroRankNodes = new Set<string>();
  for (const node of input.nodes) {
    const rankExtent = horizontal ? node.size.width : node.size.height;
    if (rankExtent === 0) zeroRankNodes.add(node.id);
  }
  const hasConnectedZeroRankNode = input.edges.some(
    (edge) =>
      edge.sourceNodeId !== edge.targetNodeId &&
      (zeroRankNodes.has(edge.sourceNodeId) || zeroRankNodes.has(edge.targetNodeId)),
  );
  if (!hasConnectedZeroRankNode) return config.rankSpacing;
  // Dagre's assignNodeIntersects crashes when ranksep collapses below float64 ULP at a connected zero-rank-extent node.
  return Math.max(1e-9, rankScale * 1e-12);
}
