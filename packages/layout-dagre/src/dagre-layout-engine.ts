import { graphlib, layout } from '@dagrejs/dagre';
import { defineLayoutEngine, type LayoutEdgeWaypoints, type LayoutInput } from '@nodebraid/layout-api';

import type { DagreLayoutConfig } from './contracts';
import { resolveDagreLayoutConfig, type EffectiveDagreLayoutConfig } from './dagre-config';

export const dagreLayoutEngine = defineLayoutEngine<DagreLayoutConfig>({
  id: 'dagre',
  capabilities: {
    incremental: false,
    fixedNodes: false,
    selfLoops: true,
    nested: false,
    subset: true,
    ports: false,
    edgeRouting: true,
  },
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
        // Apply margins after Dagre finishes assignNodeIntersects so large margins do not absorb node/edge coordinates below float64 ULP.
        marginx: 0,
        marginy: 0,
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
    const rawPositions = input.nodes.map((node) => {
      const result = graph.node(nodeKeys.get(node.id)!) as { x: number; y: number };
      return {
        id: node.id,
        position: {
          x: result.x - node.size.width / 2,
          y: result.y - node.size.height / 2,
        },
      };
    });
    let hasSubsetOffset = false;
    let origMinX = 0;
    let origMinY = 0;
    let layoutMinX = 0;
    let layoutMinY = 0;
    if (input.isSubset === true && rawPositions.length > 0) {
      origMinX = Number.POSITIVE_INFINITY;
      origMinY = Number.POSITIVE_INFINITY;
      for (const node of input.nodes) {
        if (node.position.x < origMinX) origMinX = node.position.x;
        if (node.position.y < origMinY) origMinY = node.position.y;
      }
      layoutMinX = Number.POSITIVE_INFINITY;
      layoutMinY = Number.POSITIVE_INFINITY;
      for (const entry of rawPositions) {
        if (entry.position.x < layoutMinX) layoutMinX = entry.position.x;
        if (entry.position.y < layoutMinY) layoutMinY = entry.position.y;
      }
      hasSubsetOffset = origMinX !== layoutMinX || origMinY !== layoutMinY;
    }
    const applyMargin = input.isSubset !== true && (effectiveConfig.marginX !== 0 || effectiveConfig.marginY !== 0);
    const translateX = (value: number): number =>
      hasSubsetOffset ? shiftCoord(value, origMinX, layoutMinX) : applyMargin ? value + effectiveConfig.marginX : value;
    const translateY = (value: number): number =>
      hasSubsetOffset ? shiftCoord(value, origMinY, layoutMinY) : applyMargin ? value + effectiveConfig.marginY : value;
    const positions =
      hasSubsetOffset || applyMargin
        ? rawPositions.map((entry) => ({
            id: entry.id,
            position: {
              x: translateX(entry.position.x),
              y: translateY(entry.position.y),
            },
          }))
        : rawPositions;
    let edgeWaypoints: LayoutEdgeWaypoints[] | undefined;
    if (effectiveConfig.emitWaypoints) {
      edgeWaypoints = input.edges.map((edge, index) => {
        const edgeData = graph.edge(
          nodeKeys.get(edge.sourceNodeId)!,
          nodeKeys.get(edge.targetNodeId)!,
          `edge-${index}`,
        ) as { readonly points?: ReadonlyArray<{ readonly x: number; readonly y: number }> } | undefined;
        const points = edgeData?.points;
        const interior: { x: number; y: number }[] = [];
        if (points && points.length > 2) {
          for (let i = 1; i < points.length - 1; i += 1) {
            const point = points[i]!;
            const x = translateX(point.x);
            const y = translateY(point.y);
            const prev = interior[interior.length - 1];
            if (prev && prev.x === x && prev.y === y) continue;
            interior.push({ x, y });
          }
        }
        return { id: edge.id, waypoints: interior };
      });
    }
    return {
      sourceRevision: input.revision,
      positions,
      ...(edgeWaypoints === undefined ? {} : { edgeWaypoints }),
    };
  },
});

function resolveDagreRankSpacing(input: LayoutInput, config: EffectiveDagreLayoutConfig): number {
  const horizontal = config.direction === 'LR' || config.direction === 'RL';
  let totalRankExtent = 0;
  const connectedNodeIds = new Set<string>();
  for (const edge of input.edges) {
    if (edge.sourceNodeId === edge.targetNodeId) continue;
    connectedNodeIds.add(edge.sourceNodeId);
    connectedNodeIds.add(edge.targetNodeId);
  }
  if (connectedNodeIds.size === 0) return config.rankSpacing;

  let minConnectedRankExtent = Number.POSITIVE_INFINITY;
  for (const node of input.nodes) {
    const rankExtent = horizontal ? node.size.width : node.size.height;
    totalRankExtent += rankExtent;
    if (connectedNodeIds.has(node.id) && rankExtent < minConnectedRankExtent) {
      minConnectedRankExtent = rankExtent;
    }
  }
  const rankScale = Math.min(Number.MAX_VALUE, totalRankExtent + config.rankSpacing * input.nodes.length);
  const effectiveStep = Math.max(minConnectedRankExtent / 2, config.rankSpacing / 2);
  if (Number.isFinite(effectiveStep) && effectiveStep > rankScale * Number.EPSILON) {
    return config.rankSpacing;
  }
  // Dagre's assignNodeIntersects crashes when a connected node's rank center coincides with its adjacent edge point below float64 ULP.
  return Math.max(config.rankSpacing, 1e-9, rankScale * 1e-12);
}

function shiftCoord(value: number, origOrigin: number, layoutOrigin: number): number {
  const shifted = value - layoutOrigin;
  const delta = origOrigin - layoutOrigin;
  if (Number.isFinite(shifted) && (!Number.isFinite(delta) || Math.abs(shifted) <= Math.abs(delta))) {
    const anchored = origOrigin + shifted;
    if (Number.isFinite(anchored)) return anchored;
  }
  if (Number.isFinite(delta)) {
    const direct = value + delta;
    if (Number.isFinite(direct)) return direct;
  }
  if (Number.isFinite(shifted)) {
    const anchored = origOrigin + shifted;
    if (Number.isFinite(anchored)) return anchored;
  }
  return value + origOrigin - layoutOrigin;
}
