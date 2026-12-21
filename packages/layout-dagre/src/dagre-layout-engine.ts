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
    const positions = !hasSubsetOffset
      ? rawPositions
      : rawPositions.map((entry) => ({
          id: entry.id,
          position: {
            x: shiftCoord(entry.position.x, origMinX, layoutMinX),
            y: shiftCoord(entry.position.y, origMinY, layoutMinY),
          },
        }));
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
            const x = hasSubsetOffset ? shiftCoord(point.x, origMinX, layoutMinX) : point.x;
            const y = hasSubsetOffset ? shiftCoord(point.y, origMinY, layoutMinY) : point.y;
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
  const rankMargin = horizontal ? config.marginX : config.marginY;
  let totalRankExtent = 0;
  let hasZeroRankNode = false;
  for (const node of input.nodes) {
    const rankExtent = horizontal ? node.size.width : node.size.height;
    totalRankExtent += rankExtent;
    if (rankExtent === 0) hasZeroRankNode = true;
  }
  const rankScale = Math.min(Number.MAX_VALUE, totalRankExtent + rankMargin);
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
