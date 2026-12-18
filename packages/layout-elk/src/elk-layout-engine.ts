import type { EdgeId, NodeId, Point, Size } from '@nodebraid/kernel';
import {
  defineLayoutEngine,
  LayoutError,
  type LayoutCapabilities,
  type LayoutEdgeWaypoints,
  type LayoutEngine,
  type LayoutInput,
  type LayoutInputNode,
  type LayoutMode,
  type LayoutNodeSize,
  type LayoutPortSide,
} from '@nodebraid/layout-api';

import type {
  ElkEdgeLike,
  ElkGraphLike,
  ElkLayoutAlgorithm,
  ElkLayoutConfig,
  ElkLayoutEngineOptions,
  ElkPortLike,
} from './contracts';
import { resolveElkLayoutAlgorithm, resolveElkLayoutConfig, type EffectiveElkLayoutConfig } from './elk-config';
import { createCachedElkLoader, getElk, runElkLayout, runElkWithWorker } from './elk-runtime';

const ROOT_ELK_ID = '__root__';

const LAYERED_CAPABILITIES: LayoutCapabilities = Object.freeze({
  incremental: false,
  fixedNodes: false,
  selfLoops: true,
  nested: true,
  subset: true,
  ports: true,
  edgeRouting: true,
});

const STRESS_CAPABILITIES: LayoutCapabilities = Object.freeze({
  incremental: true,
  fixedNodes: true,
  selfLoops: true,
  nested: false,
  subset: true,
  ports: false,
  edgeRouting: false,
});

function capabilitiesForAlgorithm(algorithm: ElkLayoutAlgorithm): LayoutCapabilities {
  return algorithm === 'stress' ? STRESS_CAPABILITIES : LAYERED_CAPABILITIES;
}

export function createElkLayoutEngine(options?: ElkLayoutEngineOptions): LayoutEngine<ElkLayoutConfig> {
  if (options !== undefined && (typeof options !== 'object' || options === null || Array.isArray(options))) {
    throw new TypeError('ELK engine options must be an object.');
  }
  const rawId = options?.id;
  const id = rawId === undefined ? 'elk' : rawId;
  if (typeof id !== 'string' || id.length === 0) {
    throw new TypeError('ELK engine id must be a non-empty string.');
  }
  const workerFactory = options?.workerFactory;
  if (workerFactory !== undefined && typeof workerFactory !== 'function') {
    throw new TypeError('ELK workerFactory must be a function.');
  }
  const elkFactory = options?.elkFactory;
  if (elkFactory !== undefined && typeof elkFactory !== 'function') {
    throw new TypeError('ELK elkFactory must be a function.');
  }
  if (workerFactory !== undefined && elkFactory !== undefined) {
    throw new TypeError('Specify either workerFactory or elkFactory, not both.');
  }

  const loadElk = elkFactory !== undefined ? createCachedElkLoader(elkFactory) : getElk;

  return defineLayoutEngine<ElkLayoutConfig>({
    id,
    capabilities: LAYERED_CAPABILITIES,
    resolveCapabilities: (config) => capabilitiesForAlgorithm(resolveElkLayoutAlgorithm(config)),
    async compute(input, config, context) {
      context.signal.throwIfAborted();
      const effectiveConfig = resolveElkLayoutConfig(config);
      if (effectiveConfig.emitWaypoints && effectiveConfig.algorithm !== 'layered') {
        throw new LayoutError(
          'UNSUPPORTED_FEATURE',
          'ELK edge waypoints require the layered algorithm.',
          Object.freeze({ feature: 'edgeRouting', providerId: id }),
        );
      }
      const built = buildElkGraph(input, effectiveConfig);
      const result =
        workerFactory !== undefined
          ? await runElkWithWorker(workerFactory, built.graph, context.signal)
          : await runElkLayout(await loadElk(), built.graph, context.signal);
      context.signal.throwIfAborted();
      return extractProposal(input, effectiveConfig, built, result);
    },
  });
}

export const elkLayoutEngine: LayoutEngine<ElkLayoutConfig> = createElkLayoutEngine();

interface BuiltElkGraph {
  readonly graph: ElkGraphLike;
  readonly elkKeyToNodeId: ReadonlyMap<string, NodeId>;
  readonly elkKeyToEdgeId: ReadonlyMap<string, EdgeId>;
  readonly compoundNodeIds: ReadonlySet<NodeId>;
}

function buildElkGraph(input: LayoutInput, config: EffectiveElkLayoutConfig): BuiltElkGraph {
  const nodesById = new Map<NodeId, LayoutInputNode>();
  const nodeKeyById = new Map<NodeId, string>();
  const elkKeyToNodeId = new Map<string, NodeId>();
  const childrenByParent = new Map<NodeId | null, LayoutInputNode[]>();
  childrenByParent.set(null, []);

  for (const [index, node] of input.nodes.entries()) {
    nodesById.set(node.id, node);
    const key = `n${index}`;
    nodeKeyById.set(node.id, key);
    elkKeyToNodeId.set(key, node.id);
    childrenByParent.set(node.id, []);
  }

  let hasNesting = false;
  for (const node of input.nodes) {
    if (node.parentId !== undefined) {
      if (!nodesById.has(node.parentId)) {
        throw new LayoutError(
          'INVALID_INPUT',
          `Node "${node.id}" references missing parent "${node.parentId}".`,
          Object.freeze({ issue: 'MISSING_PARENT', nodeId: node.id, parentId: node.parentId }),
        );
      }
      hasNesting = true;
      childrenByParent.get(node.parentId)!.push(node);
    } else {
      childrenByParent.get(null)!.push(node);
    }
  }

  if (hasNesting) {
    // Validate parentId acyclicity across all nodes even when the graph has no edges.
    const state = new Map<NodeId, 'visiting' | 'visited'>();
    for (const node of input.nodes) {
      if (node.parentId === undefined || state.get(node.id) === 'visited') continue;
      const chain: NodeId[] = [];
      let current: NodeId | undefined = node.id;
      while (current !== undefined) {
        const mark = state.get(current);
        if (mark === 'visited') break;
        if (mark === 'visiting') {
          throw new LayoutError(
            'INVALID_INPUT',
            `Node "${current}" participates in a parentId cycle.`,
            Object.freeze({ issue: 'PARENT_CYCLE', nodeId: current }),
          );
        }
        state.set(current, 'visiting');
        chain.push(current);
        current = nodesById.get(current)?.parentId;
      }
      for (const visitedId of chain) {
        state.set(visitedId, 'visited');
      }
    }
  }

  const compoundNodeIds = new Set<NodeId>();
  for (const node of input.nodes) {
    if (childrenByParent.get(node.id)!.length > 0) {
      compoundNodeIds.add(node.id);
    }
  }

  const portKeys = new Map<NodeId, Map<string, string>>();
  let nextPortIndex = 0;
  for (const node of input.nodes) {
    if (!node.ports || node.ports.length === 0) continue;
    const nodePortMap = new Map<string, string>();
    for (const port of node.ports) {
      nodePortMap.set(port.id, `p${nextPortIndex++}`);
    }
    portKeys.set(node.id, nodePortMap);
  }

  const edgesByContainer = new Map<NodeId | null, ElkEdgeLike[]>();
  edgesByContainer.set(null, []);
  for (const nodeId of compoundNodeIds) {
    edgesByContainer.set(nodeId, []);
  }

  const elkKeyToEdgeId = new Map<string, EdgeId>();
  for (const [index, edge] of input.edges.entries()) {
    const edgeKey = `e${index}`;
    elkKeyToEdgeId.set(edgeKey, edge.id);
    const sourcePortKey =
      edge.sourcePortId !== undefined ? portKeys.get(edge.sourceNodeId)?.get(edge.sourcePortId) : undefined;
    const targetPortKey =
      edge.targetPortId !== undefined ? portKeys.get(edge.targetNodeId)?.get(edge.targetPortId) : undefined;
    const sourceKey = sourcePortKey ?? nodeKeyById.get(edge.sourceNodeId)!;
    const targetKey = targetPortKey ?? nodeKeyById.get(edge.targetNodeId)!;
    const containerId = resolveEdgeContainer(edge.sourceNodeId, edge.targetNodeId, nodesById, compoundNodeIds);
    edgesByContainer.get(containerId)!.push({
      id: edgeKey,
      sources: [sourceKey],
      targets: [targetKey],
    });
  }

  const cp = config.containerPadding;
  const containerPaddingValue = `[top=${cp.top},left=${cp.left},bottom=${cp.bottom},right=${cp.right}]`;

  const buildNode = (node: LayoutInputNode, parentOrigin: Point): ElkGraphLike => {
    const key = nodeKeyById.get(node.id)!;
    const children = childrenByParent.get(node.id)!;
    const isCompound = children.length > 0;
    const layoutOptions: Record<string, string> = {};
    if (node.fixed) {
      layoutOptions['org.eclipse.elk.stress.fixed'] = 'true';
    }
    if (isCompound) {
      layoutOptions['elk.padding'] = containerPaddingValue;
    }
    let elkPorts: ElkPortLike[] | undefined;
    if (node.ports && node.ports.length > 0) {
      const nodePortMap = portKeys.get(node.id)!;
      const sideCounts: Record<LayoutPortSide, number> = { top: 0, right: 0, bottom: 0, left: 0 };
      let hasAnySide = false;
      let allHaveSideAndOffset = true;
      for (const port of node.ports) {
        if (port.side !== undefined) {
          hasAnySide = true;
          sideCounts[port.side] += 1;
        } else {
          allHaveSideAndOffset = false;
        }
        if (port.offset === undefined) {
          allHaveSideAndOffset = false;
        }
      }
      const defaultPortConstraints = allHaveSideAndOffset
        ? isCompound
          ? node.size.width > 0 && node.size.height > 0
            ? 'FIXED_RATIO'
            : 'FIXED_ORDER'
          : 'FIXED_POS'
        : hasAnySide
          ? 'FIXED_ORDER'
          : 'FREE';
      layoutOptions['elk.portConstraints'] = config.portConstraints ?? defaultPortConstraints;
      const sideCursor: Record<LayoutPortSide, number> = { top: 0, right: 0, bottom: 0, left: 0 };
      elkPorts = node.ports.map((port) => {
        const portLayoutOptions: Record<string, string> = {};
        let portCoords: { x: number; y: number; width: number; height: number } | undefined;
        if (port.side !== undefined) {
          const elkSide = mapPortSideToElk(port.side);
          portLayoutOptions['elk.port.side'] = elkSide;
          const indexWithinSide = sideCursor[port.side];
          sideCursor[port.side] = indexWithinSide + 1;
          const sideCount = sideCounts[port.side];
          // ELK orders ports clockwise around a node, so WEST and SOUTH indices run opposite to NodeBraid axes.
          const elkIndex =
            port.side === 'left' || port.side === 'bottom' ? sideCount - 1 - indexWithinSide : indexWithinSide;
          portLayoutOptions['elk.port.index'] = String(elkIndex);
          if (port.offset !== undefined) {
            portCoords = computePortLocalCoords(port.side, port.offset, node.size);
          }
        }
        return {
          id: nodePortMap.get(port.id)!,
          ...portCoords,
          ...(Object.keys(portLayoutOptions).length > 0 ? { layoutOptions: portLayoutOptions } : {}),
        };
      });
    }
    const containerEdges = isCompound ? edgesByContainer.get(node.id) : undefined;
    return {
      id: key,
      x: node.position.x - parentOrigin.x,
      y: node.position.y - parentOrigin.y,
      width: node.size.width,
      height: node.size.height,
      ...(Object.keys(layoutOptions).length > 0 ? { layoutOptions } : {}),
      ...(elkPorts !== undefined ? { ports: elkPorts } : {}),
      ...(isCompound ? { children: children.map((child) => buildNode(child, node.position)) } : {}),
      ...(containerEdges && containerEdges.length > 0 ? { edges: containerEdges } : {}),
    };
  };

  const rootLayoutOptions: Record<string, string> = {
    'elk.algorithm': config.algorithm,
    'elk.direction': config.direction,
    'org.eclipse.elk.interactive': String(input.mode === 'incremental' || input.nodes.some((node) => node.fixed)),
    'elk.spacing.nodeNode': String(config.nodeSpacing),
    'elk.layered.spacing.nodeNodeBetweenLayers': String(config.layerSpacing),
    'elk.padding': `[top=${config.padding},left=${config.padding},bottom=${config.padding},right=${config.padding}]`,
    'elk.randomSeed': String(config.randomSeed),
  };
  if (hasNesting || config.hierarchyHandling !== undefined) {
    rootLayoutOptions['elk.hierarchyHandling'] = config.hierarchyHandling ?? 'INCLUDE_CHILDREN';
  }
  if (config.edgeRouting !== undefined) {
    rootLayoutOptions['elk.edgeRouting'] = config.edgeRouting;
  }

  const rootOrigin: Point = { x: 0, y: 0 };
  const graph: ElkGraphLike = {
    id: ROOT_ELK_ID,
    layoutOptions: rootLayoutOptions,
    children: childrenByParent.get(null)!.map((node) => buildNode(node, rootOrigin)),
    edges: edgesByContainer.get(null)!,
  };

  return { graph, elkKeyToNodeId, elkKeyToEdgeId, compoundNodeIds };
}

function resolveEdgeContainer(
  sourceId: NodeId,
  targetId: NodeId,
  nodesById: ReadonlyMap<NodeId, LayoutInputNode>,
  compoundNodeIds: ReadonlySet<NodeId>,
): NodeId | null {
  if (sourceId === targetId) {
    const parentId = nodesById.get(sourceId)?.parentId ?? null;
    return parentId !== null && compoundNodeIds.has(parentId) ? parentId : null;
  }
  const sourceChain = getAncestorChain(sourceId, nodesById);
  const targetChain = getAncestorChain(targetId, nodesById);
  let lca: NodeId | null = null;
  const maxDepth = Math.min(sourceChain.length, targetChain.length);
  for (let i = 0; i < maxDepth; i += 1) {
    if (sourceChain[i] === targetChain[i]) {
      lca = sourceChain[i]!;
    } else {
      break;
    }
  }
  return lca !== null && compoundNodeIds.has(lca) ? lca : null;
}

function getAncestorChain(nodeId: NodeId, nodesById: ReadonlyMap<NodeId, LayoutInputNode>): (NodeId | null)[] {
  const reversed: (NodeId | null)[] = [];
  let current: NodeId | undefined = nodeId;
  while (current !== undefined) {
    reversed.push(current);
    current = nodesById.get(current)?.parentId;
  }
  reversed.push(null);
  reversed.reverse();
  return reversed;
}

function mapPortSideToElk(side: LayoutPortSide): 'NORTH' | 'EAST' | 'SOUTH' | 'WEST' {
  switch (side) {
    case 'top':
      return 'NORTH';
    case 'right':
      return 'EAST';
    case 'bottom':
      return 'SOUTH';
    case 'left':
      return 'WEST';
  }
}

function computePortLocalCoords(
  side: LayoutPortSide,
  offset: number,
  size: Size,
): { x: number; y: number; width: number; height: number } {
  switch (side) {
    case 'top':
      return { x: size.width * offset, y: 0, width: 0, height: 0 };
    case 'right':
      return { x: size.width, y: size.height * offset, width: 0, height: 0 };
    case 'bottom':
      return { x: size.width * offset, y: size.height, width: 0, height: 0 };
    case 'left':
      return { x: 0, y: size.height * offset, width: 0, height: 0 };
  }
}

function extractProposal(
  input: LayoutInput,
  config: EffectiveElkLayoutConfig,
  built: BuiltElkGraph,
  result: ElkGraphLike,
) {
  const rawPositions = new Map<NodeId, { readonly x?: number; readonly y?: number }>();
  const rawSizes = new Map<NodeId, Size>();
  const worldOriginByElkId = new Map<string, Point>();
  worldOriginByElkId.set(result.id, { x: 0, y: 0 });

  const visitNodes = (container: ElkGraphLike, originX: number, originY: number): void => {
    for (const child of container.children ?? []) {
      const worldX = originX + (child.x ?? Number.NaN);
      const worldY = originY + (child.y ?? Number.NaN);
      worldOriginByElkId.set(child.id, { x: worldX, y: worldY });
      const nodeId = built.elkKeyToNodeId.get(child.id);
      if (nodeId !== undefined) {
        rawPositions.set(nodeId, { x: worldX, y: worldY });
        if (built.compoundNodeIds.has(nodeId)) {
          rawSizes.set(nodeId, {
            width: child.width ?? Number.NaN,
            height: child.height ?? Number.NaN,
          });
        }
      }
      if (child.children && child.children.length > 0) {
        visitNodes(child, worldX, worldY);
      }
    }
  };
  visitNodes(result, 0, 0);

  const translations = getWorldTranslations(input, rawPositions, config.algorithm);
  const positions: Array<{ readonly id: NodeId; readonly position: Point }> = [];
  for (const node of input.nodes) {
    if (node.fixed) {
      positions.push({ id: node.id, position: node.position });
      continue;
    }
    const rawPosition = rawPositions.get(node.id);
    if (rawPosition === undefined) {
      // Omit missing nodes so validateLayoutProposal reports INVALID_PROPOSAL / MISSING_NODE.
      continue;
    }
    const translation = translations.get(node.id) ?? { x: 0, y: 0 };
    positions.push({
      id: node.id,
      position: translate({ x: rawPosition.x ?? Number.NaN, y: rawPosition.y ?? Number.NaN }, translation),
    });
  }

  const sizes: LayoutNodeSize[] | undefined =
    rawSizes.size > 0
      ? Array.from(rawSizes.entries()).map(([id, size]) => ({
          id,
          size,
        }))
      : undefined;

  let edgeWaypoints: LayoutEdgeWaypoints[] | undefined;
  if (config.emitWaypoints) {
    const inputEdgesById = new Map(input.edges.map((edge) => [edge.id, edge]));
    const waypointsByEdge = new Map<EdgeId, Point[]>();
    const visitEdges = (container: ElkGraphLike): void => {
      for (const elkEdge of container.edges ?? []) {
        const edgeId = built.elkKeyToEdgeId.get(elkEdge.id);
        if (edgeId !== undefined) {
          const containerKey =
            typeof elkEdge.container === 'string' && worldOriginByElkId.has(elkEdge.container)
              ? elkEdge.container
              : container.id;
          const containerOrigin = worldOriginByElkId.get(containerKey) ?? { x: 0, y: 0 };
          const inputEdge = inputEdgesById.get(edgeId);
          const edgeTranslation = (inputEdge ? translations.get(inputEdge.sourceNodeId) : undefined) ?? { x: 0, y: 0 };
          const offsetX = containerOrigin.x + edgeTranslation.x;
          const offsetY = containerOrigin.y + edgeTranslation.y;
          const points: Point[] = [];
          const sections = elkEdge.sections ?? [];
          for (let si = 0; si < sections.length; si += 1) {
            const section = sections[si]!;
            if (si > 0) {
              pushUniquePoint(points, section.startPoint.x + offsetX, section.startPoint.y + offsetY);
            }
            for (const bend of section.bendPoints ?? []) {
              pushUniquePoint(points, bend.x + offsetX, bend.y + offsetY);
            }
            if (si < sections.length - 1) {
              pushUniquePoint(points, section.endPoint.x + offsetX, section.endPoint.y + offsetY);
            }
          }
          waypointsByEdge.set(edgeId, points);
        }
      }
      for (const child of container.children ?? []) {
        visitEdges(child);
      }
    };
    visitEdges(result);
    edgeWaypoints = input.edges.map((edge) => ({
      id: edge.id,
      waypoints: waypointsByEdge.get(edge.id) ?? [],
    }));
  }

  return {
    sourceRevision: input.revision,
    positions,
    ...(sizes === undefined ? {} : { sizes }),
    ...(edgeWaypoints === undefined ? {} : { edgeWaypoints }),
  };
}

function pushUniquePoint(target: Point[], x: number, y: number): void {
  const prev = target[target.length - 1];
  if (prev && prev.x === x && prev.y === y) return;
  target.push({ x, y });
}

function getWorldTranslations(
  input: LayoutInput,
  positions: ReadonlyMap<NodeId, { readonly x?: number; readonly y?: number }>,
  algorithm: ElkLayoutAlgorithm,
): ReadonlyMap<NodeId, { readonly x: number; readonly y: number }> {
  if (algorithm === 'layered') {
    const translation =
      input.isSubset === true && input.nodes.length > 0
        ? subsetBoundingBoxTranslation(input.nodes, positions)
        : Object.freeze({ x: 0, y: 0 });
    return new Map(input.nodes.map((node) => [node.id, translation]));
  }
  const nodes = new Map(input.nodes.map((node) => [node.id, node]));
  const adjacency = new Map(input.nodes.map((node) => [node.id, new Set<NodeId>()]));
  for (const edge of input.edges) {
    adjacency.get(edge.sourceNodeId)?.add(edge.targetNodeId);
    adjacency.get(edge.targetNodeId)?.add(edge.sourceNodeId);
  }
  const translations = new Map<NodeId, { readonly x: number; readonly y: number }>();
  const visited = new Set<NodeId>();
  const subsetFallback =
    input.isSubset === true && input.mode === 'full' && input.nodes.length > 0
      ? subsetBoundingBoxTranslation(input.nodes, positions)
      : undefined;
  for (const startNode of input.nodes) {
    if (visited.has(startNode.id)) continue;
    const component = [];
    const pending = [startNode.id];
    visited.add(startNode.id);
    while (pending.length > 0) {
      const nodeId = pending.pop()!;
      const node = nodes.get(nodeId);
      if (node) component.push(node);
      for (const adjacentId of adjacency.get(nodeId) ?? []) {
        if (visited.has(adjacentId)) continue;
        visited.add(adjacentId);
        pending.push(adjacentId);
      }
    }
    const fixedNodes = component.filter((node) => node.fixed);
    const translation =
      fixedNodes.length > 0
        ? fixedComponentTranslation(fixedNodes, positions)
        : input.mode === 'incremental'
          ? incrementalComponentTranslation(component, positions, input.mode)
          : (subsetFallback ?? Object.freeze({ x: 0, y: 0 }));
    for (const node of component) translations.set(node.id, translation);
  }
  return translations;
}

function subsetBoundingBoxTranslation(
  nodes: readonly LayoutInputNode[],
  positions: ReadonlyMap<NodeId, { readonly x?: number; readonly y?: number }>,
): { readonly x: number; readonly y: number } {
  let origMinX = Number.POSITIVE_INFINITY;
  let origMinY = Number.POSITIVE_INFINITY;
  let layoutMinX = Number.POSITIVE_INFINITY;
  let layoutMinY = Number.POSITIVE_INFINITY;
  for (const node of nodes) {
    if (node.position.x < origMinX) origMinX = node.position.x;
    if (node.position.y < origMinY) origMinY = node.position.y;
    const pos = positions.get(node.id);
    const px = pos?.x ?? Number.NaN;
    const py = pos?.y ?? Number.NaN;
    if (!Number.isFinite(px) || !Number.isFinite(py)) {
      return Object.freeze({ x: 0, y: 0 });
    }
    if (px < layoutMinX) layoutMinX = px;
    if (py < layoutMinY) layoutMinY = py;
  }
  return Object.freeze({
    x: origMinX - layoutMinX,
    y: origMinY - layoutMinY,
  });
}

function fixedComponentTranslation(
  fixedNodes: readonly LayoutInputNode[],
  positions: ReadonlyMap<NodeId, { readonly x?: number; readonly y?: number }>,
): { readonly x: number; readonly y: number } {
  const firstPosition = positions.get(fixedNodes[0]!.id);
  const translation = Object.freeze({
    x: fixedNodes[0]!.position.x - (firstPosition?.x ?? Number.NaN),
    y: fixedNodes[0]!.position.y - (firstPosition?.y ?? Number.NaN),
  });
  for (const node of fixedNodes) {
    const position = positions.get(node.id);
    if (
      !position ||
      !nearlyEqual((position.x ?? Number.NaN) + translation.x, node.position.x) ||
      !nearlyEqual((position.y ?? Number.NaN) + translation.y, node.position.y)
    ) {
      throw new LayoutError(
        'INVALID_PROPOSAL',
        'ELK did not preserve the relative positions of Fixed Nodes.',
        Object.freeze({ issue: 'INCONSISTENT_FIXED_TRANSLATION', nodeId: node.id }),
      );
    }
  }
  return translation;
}

function incrementalComponentTranslation(
  component: readonly LayoutInputNode[],
  positions: ReadonlyMap<NodeId, { readonly x?: number; readonly y?: number }>,
  mode: LayoutMode,
): { readonly x: number; readonly y: number } {
  if (mode !== 'incremental' || component.length === 0) return Object.freeze({ x: 0, y: 0 });
  const total = component.reduce(
    (sum, node) => {
      const position = positions.get(node.id);
      return {
        x: sum.x + node.position.x - (position?.x ?? Number.NaN),
        y: sum.y + node.position.y - (position?.y ?? Number.NaN),
      };
    },
    { x: 0, y: 0 },
  );
  return Object.freeze({ x: total.x / component.length, y: total.y / component.length });
}

function translate(
  position: { readonly x: number; readonly y: number },
  translation: { readonly x: number; readonly y: number },
): { readonly x: number; readonly y: number } {
  return { x: position.x + translation.x, y: position.y + translation.y };
}

function nearlyEqual(left: number, right: number): boolean {
  return Number.isFinite(left) && Math.abs(left - right) <= 1e-7;
}
