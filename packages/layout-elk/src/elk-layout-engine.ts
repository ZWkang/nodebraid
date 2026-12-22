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
import { awaitWithAbort, createCachedElkLoader, getElk, runElkLayout, runElkWithWorker } from './elk-runtime';

const ROOT_ELK_ID = '__root__';
const STRESS_SAFE_COORDINATE_MAGNITUDE = 1e145;
const STRESS_OVERFLOW_ITERATION_LIMIT = 300;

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
      context.signal.throwIfAborted();
      const result =
        workerFactory !== undefined
          ? await runElkWithWorker(workerFactory, built.graph, context.signal)
          : await runElkLayout(await awaitWithAbort(loadElk(), context.signal), built.graph, context.signal);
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

  const effectiveHierarchyHandling =
    hasNesting || config.hierarchyHandling !== undefined ? (config.hierarchyHandling ?? 'INCLUDE_CHILDREN') : undefined;
  const hierarchicalBoundaryCrossedCompounds = new Set<NodeId>();
  if (config.algorithm === 'layered' && effectiveHierarchyHandling === 'INCLUDE_CHILDREN' && hasNesting) {
    const collectStrictAncestors = (nodeId: NodeId): NodeId[] => {
      const ancestors: NodeId[] = [];
      let parentId = nodesById.get(nodeId)?.parentId;
      while (parentId !== undefined) {
        ancestors.push(parentId);
        parentId = nodesById.get(parentId)?.parentId;
      }
      return ancestors;
    };
    for (const edge of input.edges) {
      const sourceAncestors = collectStrictAncestors(edge.sourceNodeId);
      const targetAncestors = collectStrictAncestors(edge.targetNodeId);
      if (sourceAncestors.length === 0 && targetAncestors.length === 0) continue;
      const sourceSet = new Set(sourceAncestors);
      const targetSet = new Set(targetAncestors);
      for (const ancestor of sourceAncestors) {
        if (!targetSet.has(ancestor)) hierarchicalBoundaryCrossedCompounds.add(ancestor);
      }
      for (const ancestor of targetAncestors) {
        if (!sourceSet.has(ancestor)) hierarchicalBoundaryCrossedCompounds.add(ancestor);
      }
    }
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
      const requestedPortConstraints = config.portConstraints ?? defaultPortConstraints;
      // elkjs CompoundGraphPreprocessor (LGraphUtil.createExternalPortDummy) dereferences
      // a null parent size under FIXED_RATIO whenever a layered hierarchical edge crosses a compound node boundary.
      layoutOptions['elk.portConstraints'] =
        requestedPortConstraints === 'FIXED_RATIO' && isCompound && hierarchicalBoundaryCrossedCompounds.has(node.id)
          ? 'FIXED_ORDER'
          : requestedPortConstraints;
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

  const isInteractive = input.mode === 'incremental' || input.nodes.some((node) => node.fixed);
  const rootLayoutOptions: Record<string, string> = {
    'elk.algorithm': config.algorithm,
    'elk.direction': config.direction,
    'org.eclipse.elk.interactive': String(isInteractive),
    'elk.spacing.nodeNode': String(config.nodeSpacing),
    'elk.layered.spacing.nodeNodeBetweenLayers': String(config.layerSpacing),
    'elk.padding': `[top=${config.padding},left=${config.padding},bottom=${config.padding},right=${config.padding}]`,
    'elk.randomSeed': String(config.randomSeed),
  };
  if (config.algorithm === 'stress' && exceedsStressEnergySafeRange(input, config, isInteractive)) {
    rootLayoutOptions['org.eclipse.elk.stress.iterationLimit'] = String(STRESS_OVERFLOW_ITERATION_LIMIT);
  }
  if (effectiveHierarchyHandling !== undefined) {
    rootLayoutOptions['elk.hierarchyHandling'] = effectiveHierarchyHandling;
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

function exceedsStressEnergySafeRange(
  input: LayoutInput,
  config: EffectiveElkLayoutConfig,
  isInteractive: boolean,
): boolean {
  if (config.nodeSpacing > STRESS_SAFE_COORDINATE_MAGNITUDE || config.padding > STRESS_SAFE_COORDINATE_MAGNITUDE) {
    return true;
  }
  return input.nodes.some(
    (node) =>
      node.size.width > STRESS_SAFE_COORDINATE_MAGNITUDE ||
      node.size.height > STRESS_SAFE_COORDINATE_MAGNITUDE ||
      (isInteractive &&
        (Math.abs(node.position.x) > STRESS_SAFE_COORDINATE_MAGNITUDE ||
          Math.abs(node.position.y) > STRESS_SAFE_COORDINATE_MAGNITUDE)),
  );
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
    const translation = translations.get(node.id) ?? ZERO_TRANSLATION;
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
          const edgeTranslation =
            (inputEdge ? translations.get(inputEdge.sourceNodeId) : undefined) ?? ZERO_TRANSLATION;
          const translateEdgePoint = (point: Point): Point => ({
            x: applyEdgeCoordTranslation(point.x, containerOrigin.x, edgeTranslation.origX, edgeTranslation.layoutX),
            y: applyEdgeCoordTranslation(point.y, containerOrigin.y, edgeTranslation.origY, edgeTranslation.layoutY),
          });
          const points: Point[] = [];
          const sections = elkEdge.sections ?? [];
          for (let si = 0; si < sections.length; si += 1) {
            const section = sections[si]!;
            if (si > 0) {
              const start = translateEdgePoint(section.startPoint);
              pushUniquePoint(points, start.x, start.y);
            }
            for (const bend of section.bendPoints ?? []) {
              const translatedBend = translateEdgePoint(bend);
              pushUniquePoint(points, translatedBend.x, translatedBend.y);
            }
            if (si < sections.length - 1) {
              const end = translateEdgePoint(section.endPoint);
              pushUniquePoint(points, end.x, end.y);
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

interface WorldTranslation {
  readonly origX: number;
  readonly origY: number;
  readonly layoutX: number;
  readonly layoutY: number;
}

const ZERO_TRANSLATION: WorldTranslation = Object.freeze({ origX: 0, origY: 0, layoutX: 0, layoutY: 0 });

function getWorldTranslations(
  input: LayoutInput,
  positions: ReadonlyMap<NodeId, { readonly x?: number; readonly y?: number }>,
  algorithm: ElkLayoutAlgorithm,
): ReadonlyMap<NodeId, WorldTranslation> {
  if (algorithm === 'layered') {
    const translation =
      input.isSubset === true && input.nodes.length > 0
        ? subsetBoundingBoxTranslation(input.nodes, positions)
        : ZERO_TRANSLATION;
    return new Map(input.nodes.map((node) => [node.id, translation]));
  }
  const nodes = new Map(input.nodes.map((node) => [node.id, node]));
  const adjacency = new Map(input.nodes.map((node) => [node.id, new Set<NodeId>()]));
  for (const edge of input.edges) {
    adjacency.get(edge.sourceNodeId)?.add(edge.targetNodeId);
    adjacency.get(edge.targetNodeId)?.add(edge.sourceNodeId);
  }
  const translations = new Map<NodeId, WorldTranslation>();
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
          : (subsetFallback ?? ZERO_TRANSLATION);
    for (const node of component) translations.set(node.id, translation);
  }
  return translations;
}

function subsetBoundingBoxTranslation(
  nodes: readonly LayoutInputNode[],
  positions: ReadonlyMap<NodeId, { readonly x?: number; readonly y?: number }>,
): WorldTranslation {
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
      return ZERO_TRANSLATION;
    }
    if (px < layoutMinX) layoutMinX = px;
    if (py < layoutMinY) layoutMinY = py;
  }
  return Object.freeze({
    origX: origMinX,
    origY: origMinY,
    layoutX: layoutMinX,
    layoutY: layoutMinY,
  });
}

function fixedComponentTranslation(
  fixedNodes: readonly LayoutInputNode[],
  positions: ReadonlyMap<NodeId, { readonly x?: number; readonly y?: number }>,
): WorldTranslation {
  const firstPosition = positions.get(fixedNodes[0]!.id);
  const translation: WorldTranslation = Object.freeze({
    origX: fixedNodes[0]!.position.x,
    origY: fixedNodes[0]!.position.y,
    layoutX: firstPosition?.x ?? Number.NaN,
    layoutY: firstPosition?.y ?? Number.NaN,
  });
  const anchorSize = fixedNodes[0]!.size;
  for (const node of fixedNodes) {
    const position = positions.get(node.id);
    const layoutX = position?.x ?? Number.NaN;
    const layoutY = position?.y ?? Number.NaN;
    const scaleX = Math.max(
      Math.abs(layoutX),
      Math.abs(translation.origX),
      Math.abs(translation.layoutX),
      Math.abs(anchorSize.width),
      Math.abs(node.size.width),
    );
    const scaleY = Math.max(
      Math.abs(layoutY),
      Math.abs(translation.origY),
      Math.abs(translation.layoutY),
      Math.abs(anchorSize.height),
      Math.abs(node.size.height),
    );
    if (
      !position ||
      !nearlyEqual(applyCoordTranslation(layoutX, translation.origX, translation.layoutX), node.position.x, scaleX) ||
      !nearlyEqual(applyCoordTranslation(layoutY, translation.origY, translation.layoutY), node.position.y, scaleY)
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

function incrementalAxisTranslation(
  origValues: readonly number[],
  layoutValues: readonly number[],
): { readonly orig: number; readonly layout: number } {
  return {
    orig: overflowSafeMean(origValues),
    layout: overflowSafeMean(layoutValues),
  };
}

function overflowSafeMean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let mean = values[0]!;
  for (let i = 1; i < values.length; i += 1) {
    const value = values[i]!;
    const diff = value - mean;
    const count = i + 1;
    mean += Number.isFinite(diff) ? diff / count : value / count - mean / count;
  }
  return mean;
}

function incrementalComponentTranslation(
  component: readonly LayoutInputNode[],
  positions: ReadonlyMap<NodeId, { readonly x?: number; readonly y?: number }>,
  mode: LayoutMode,
): WorldTranslation {
  if (mode !== 'incremental' || component.length === 0) return ZERO_TRANSLATION;
  const origX = component.map((node) => node.position.x);
  const origY = component.map((node) => node.position.y);
  const layoutX = component.map((node) => positions.get(node.id)?.x ?? Number.NaN);
  const layoutY = component.map((node) => positions.get(node.id)?.y ?? Number.NaN);
  const x = incrementalAxisTranslation(origX, layoutX);
  const y = incrementalAxisTranslation(origY, layoutY);
  return Object.freeze({ origX: x.orig, origY: y.orig, layoutX: x.layout, layoutY: y.layout });
}

function applyCoordTranslation(value: number, orig: number, layout: number): number {
  const shifted = value - layout;
  const delta = orig - layout;
  if (Number.isFinite(shifted) && (!Number.isFinite(delta) || Math.abs(shifted) <= Math.abs(delta))) {
    const anchored = orig + shifted;
    if (Number.isFinite(anchored)) return anchored;
  }
  if (Number.isFinite(delta)) {
    const direct = value + delta;
    if (Number.isFinite(direct)) return direct;
  }
  if (Number.isFinite(shifted)) {
    const anchored = orig + shifted;
    if (Number.isFinite(anchored)) return anchored;
  }
  return value + orig - layout;
}

function applyEdgeCoordTranslation(point: number, containerOrigin: number, orig: number, layout: number): number {
  const containerDelta = containerOrigin - layout;
  if (Number.isFinite(containerDelta)) {
    const result = applyCoordTranslation(point, orig, -containerDelta);
    if (Number.isFinite(result)) return result;
  }
  const world = point + containerOrigin;
  if (Number.isFinite(world)) {
    return applyCoordTranslation(world, orig, layout);
  }
  return (point / 2 + containerOrigin / 2 - layout / 2 + orig / 2) * 2;
}

function translate(
  position: { readonly x: number; readonly y: number },
  translation: WorldTranslation,
): { readonly x: number; readonly y: number } {
  return {
    x: applyCoordTranslation(position.x, translation.origX, translation.layoutX),
    y: applyCoordTranslation(position.y, translation.origY, translation.layoutY),
  };
}

function nearlyEqual(left: number, right: number, scale = 0): boolean {
  if (!Number.isFinite(left) || !Number.isFinite(right) || !Number.isFinite(scale)) return false;
  const magnitude = Math.max(Math.abs(left), Math.abs(right), Math.abs(scale));
  const tolerance = Math.max(1e-7, magnitude * (16 * Number.EPSILON));
  return Math.abs(left - right) <= tolerance;
}
