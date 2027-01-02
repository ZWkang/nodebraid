import type { EdgeRouteArrow, EdgeRouteSegment } from '@nodebraid/edge-routing';
import type {
  ConnectionPreviewInteractionProjection,
  EdgeReconnectionInteractionProjection,
  InteractionProjection,
} from '@nodebraid/interaction-api';
import type { CanvasEdge, CanvasNode, CanvasSnapshot, EdgeId, NodeId, Point, Size } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { compareNodeRenderOrder, FLAT_NODE_HIERARCHY, type NodeHierarchy } from '@nodebraid/renderer-api/internal';
import type { SessionSnapshot } from '@nodebraid/session-api';
import type { WorldBounds } from '@nodebraid/spatial-index';

import type { Canvas2dEdgeConfig, Canvas2dEdgePath, Canvas2dNodeRenderer } from './contracts';
import {
  createDefaultEdgeRoute,
  isDefaultRoutedEdge,
  resolveEdgeEndpointHandles,
  resolveInteractionPreview,
  type EdgeGeometries,
  type EdgeGeometry,
  type EdgePresentations,
} from './edge-geometry';
import { computeCullingWorldBounds } from './overlay-geometry';
import { getNodePortGeometries, resolveEdgeEndpointPoint, type PortsByNode } from './port-geometry';
import { showsEdgeEndpoints, showsEdgeWaypoints, showsResizeHandles } from './renderer-state';

const COLOR_NODE_FILL = '#f8faff';
const COLOR_NODE_STROKE = '#4263eb';
const COLOR_NODE_SELECTED_FILL = '#dfe7ff';
const COLOR_NODE_SELECTED_STROKE = '#2448c6';
const COLOR_EDGE_STROKE = '#7180a0';
const COLOR_EDGE_SELECTED = '#2448c6';
const COLOR_EDGE_LABEL_BG = 'rgba(255, 255, 255, 0.92)';
const COLOR_EDGE_LABEL_TEXT = '#344054';
const COLOR_PORT_FILL = '#ffffff';
const COLOR_PORT_STROKE = '#4263eb';
const COLOR_PORT_LABEL = '#475467';
const COLOR_ANCHOR_STROKE = '#7180a0';
const COLOR_PREVIEW_DEFAULT = '#4263eb';
const COLOR_PREVIEW_VALID = '#178350';
const COLOR_PREVIEW_INVALID = '#c44939';
const COLOR_BOX_FILL = 'rgba(66, 99, 235, 0.12)';
const COLOR_BOX_STROKE = '#4263eb';
const COLOR_TRANSIENT_STROKE = '#4263eb';
const COLOR_GUIDE_STROKE = '#4263eb';

/** @internal */
export const PORT_RADIUS = 4;
const HANDLE_RADIUS = 5;
/** @internal */
export const LABEL_FONT =
  "500 12px Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
/** @internal */
export const PORT_LABEL_FONT =
  "500 10px Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

/** @internal */
export interface Canvas2dPaintScene {
  readonly baseline: CanvasSnapshot;
  readonly ports: PortSnapshot;
  readonly portsByNode: PortsByNode;
  readonly session: SessionSnapshot;
  readonly interaction: InteractionProjection | null;
  readonly getEffectiveNode: (id: NodeId) => CanvasNode | undefined;
  readonly getEffectiveEdge: (id: EdgeId) => CanvasEdge | undefined;
  readonly getAllEffectiveNodes: () => Iterable<CanvasNode>;
  readonly queryVisibleNodes: (bounds: WorldBounds) => readonly NodeId[];
  readonly queryVisibleEdges: (bounds: WorldBounds) => readonly EdgeId[];
  readonly selectedNodeIds: ReadonlySet<NodeId>;
  readonly selectedEdgeIds: ReadonlySet<EdgeId>;
  readonly reconnectingEdgeId: EdgeId | null;
  readonly edgeGeometries: EdgeGeometries | undefined;
  readonly edgePresentations: EdgePresentations | undefined;
  readonly edgeConfig: Canvas2dEdgeConfig | undefined;
  readonly renderNode: Canvas2dNodeRenderer | undefined;
  readonly hierarchy?: NodeHierarchy;
  readonly isDisposed?: () => boolean;
  readonly isContextLost?: () => boolean;
}

/** @internal */
export interface Canvas2dSurfaceMetrics {
  readonly targetSize: Size;
  readonly backingSize: Size;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly dpr: number;
}

/** @internal */
export interface StaticLayerPaintResult {
  readonly nodesPainted: number;
  readonly edgesPainted: number;
  readonly simplifiedEdges: boolean;
  readonly simplifiedNodes: boolean;
  readonly maxEdgeLabelHalfWidth: number;
  readonly maxPortLabelHalfWidth: number;
}

const EMPTY_NODE_IDS: readonly NodeId[] = Object.freeze([]);
const EMPTY_EDGE_IDS: readonly EdgeId[] = Object.freeze([]);

/** @internal */
export interface StaticLayerPaintOptions {
  readonly nodeQueryBounds: WorldBounds | null;
  readonly edgeQueryBounds: WorldBounds | null;
  readonly simplifiedEdgesOverride?: boolean;
  readonly simplifiedNodesOverride?: boolean;
}

/** @internal */
export function resolveEffectiveViewport(
  scene: Pick<Canvas2dPaintScene, 'interaction' | 'session'>,
): Readonly<{ x: number; y: number; zoom: number }> {
  return scene.interaction?.type === 'viewport-pan' ? scene.interaction.viewport : scene.session.viewport;
}

/** @internal */
export function computeWorldTransform(
  surface: Canvas2dSurfaceMetrics,
  viewport: Readonly<{ x: number; y: number; zoom: number }>,
): Readonly<{ scale: number; translateX: number; translateY: number }> {
  return {
    scale: composeFinitePositiveProduct(surface.dpr, viewport.zoom),
    translateX: composeFiniteScaledSum(surface.offsetX, viewport.x, surface.dpr),
    translateY: composeFiniteScaledSum(surface.offsetY, viewport.y, surface.dpr),
  };
}

/** @internal Direct single-pass full paint (used as conservative fallback and reference oracle). */
export function paintCanvas2dScene(
  ctx: CanvasRenderingContext2D,
  scene: Canvas2dPaintScene,
  surface: Canvas2dSurfaceMetrics,
  overscan: number,
): StaticLayerPaintResult {
  const effectiveViewport = resolveEffectiveViewport(scene);
  const { scale, translateX, translateY } = computeWorldTransform(surface, effectiveViewport);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, surface.backingSize.width, surface.backingSize.height);

  ctx.save();
  try {
    ctx.setTransform(scale, 0, 0, scale, translateX, translateY);
    const cullingBounds = computeCullingWorldBounds(effectiveViewport, surface.targetSize, overscan);
    const staticResult = paintCanvas2dStaticLayerContent(ctx, scene, effectiveViewport.zoom, surface.dpr, {
      nodeQueryBounds: cullingBounds,
      edgeQueryBounds: cullingBounds,
    });
    if (shouldAbortPaint(ctx, scene)) return staticResult;
    paintCanvas2dTransientLayerContent(ctx, scene, cullingBounds, effectiveViewport.zoom);
    return staticResult;
  } finally {
    ctx.restore();
  }
}

/**
 * Paints ONLY static entities (containers, edges, leaf nodes, ports/anchors) in the active world transform.
 * Caller is responsible for setting transform, clip, and clearing the target region.
 * @internal
 */
export function paintCanvas2dStaticLayerContent(
  ctx: CanvasRenderingContext2D,
  scene: Canvas2dPaintScene,
  zoom: number,
  dpr: number,
  options: StaticLayerPaintOptions,
): StaticLayerPaintResult {
  const visibleEdgeIds = options.edgeQueryBounds ? scene.queryVisibleEdges(options.edgeQueryBounds) : EMPTY_EDGE_IDS;
  const visibleNodeIds = options.nodeQueryBounds ? scene.queryVisibleNodes(options.nodeQueryBounds) : EMPTY_NODE_IDS;
  const hierarchy = scene.hierarchy ?? FLAT_NODE_HIERARCHY;

  const simplifiedEdges = options.simplifiedEdgesOverride ?? (zoom < 0.35 && visibleEdgeIds.length > 500);
  const simplifiedNodes = options.simplifiedNodesOverride ?? (zoom < 0.35 && visibleNodeIds.length > 250);

  let maxEdgeLabelHalfWidth = 0;
  let maxPortLabelHalfWidth = 0;
  let nodesPainted = 0;

  if (hierarchy.hasNesting && visibleNodeIds.length > 0) {
    const containerIds: NodeId[] = [];
    const leafIds: NodeId[] = [];
    for (const nodeId of visibleNodeIds) {
      if (hierarchy.containerIds.has(nodeId)) containerIds.push(nodeId);
      else leafIds.push(nodeId);
    }
    if (containerIds.length > 1) {
      containerIds.sort((left, right) => compareNodeRenderOrder(left, right, hierarchy));
    }
    if (leafIds.length > 1) {
      leafIds.sort((left, right) => compareNodeRenderOrder(left, right, hierarchy));
    }

    if (containerIds.length > 0) {
      nodesPainted += paintNodesSubset(ctx, scene, containerIds, zoom, dpr, simplifiedNodes);
      if (shouldAbortPaint(ctx, scene)) {
        return {
          nodesPainted,
          edgesPainted: 0,
          simplifiedEdges,
          simplifiedNodes,
          maxEdgeLabelHalfWidth,
          maxPortLabelHalfWidth,
        };
      }
    }

    const edgeResult = paintEdgesLayer(ctx, scene, visibleEdgeIds, zoom, simplifiedEdges);
    maxEdgeLabelHalfWidth = edgeResult.maxLabelHalfWidth;
    if (shouldAbortPaint(ctx, scene)) {
      return {
        nodesPainted,
        edgesPainted: edgeResult.edgesPainted,
        simplifiedEdges,
        simplifiedNodes,
        maxEdgeLabelHalfWidth,
        maxPortLabelHalfWidth,
      };
    }

    if (leafIds.length > 0) {
      nodesPainted += paintNodesSubset(ctx, scene, leafIds, zoom, dpr, simplifiedNodes);
      if (shouldAbortPaint(ctx, scene)) {
        return {
          nodesPainted,
          edgesPainted: edgeResult.edgesPainted,
          simplifiedEdges,
          simplifiedNodes,
          maxEdgeLabelHalfWidth,
          maxPortLabelHalfWidth,
        };
      }
    }

    const orderedNodes =
      containerIds.length === 0 ? leafIds : leafIds.length === 0 ? containerIds : [...containerIds, ...leafIds];
    maxPortLabelHalfWidth = paintPortsAndAnchors(ctx, scene, orderedNodes, zoom);
    return {
      nodesPainted,
      edgesPainted: edgeResult.edgesPainted,
      simplifiedEdges,
      simplifiedNodes,
      maxEdgeLabelHalfWidth,
      maxPortLabelHalfWidth,
    };
  }

  const edgeResult = paintEdgesLayer(ctx, scene, visibleEdgeIds, zoom, simplifiedEdges);
  maxEdgeLabelHalfWidth = edgeResult.maxLabelHalfWidth;
  if (shouldAbortPaint(ctx, scene)) {
    return {
      nodesPainted: 0,
      edgesPainted: edgeResult.edgesPainted,
      simplifiedEdges,
      simplifiedNodes,
      maxEdgeLabelHalfWidth,
      maxPortLabelHalfWidth,
    };
  }

  nodesPainted = paintNodesSubset(ctx, scene, visibleNodeIds, zoom, dpr, simplifiedNodes);
  if (shouldAbortPaint(ctx, scene)) {
    return {
      nodesPainted,
      edgesPainted: edgeResult.edgesPainted,
      simplifiedEdges,
      simplifiedNodes,
      maxEdgeLabelHalfWidth,
      maxPortLabelHalfWidth,
    };
  }

  maxPortLabelHalfWidth = paintPortsAndAnchors(ctx, scene, visibleNodeIds, zoom);
  return {
    nodesPainted,
    edgesPainted: edgeResult.edgesPainted,
    simplifiedEdges,
    simplifiedNodes,
    maxEdgeLabelHalfWidth,
    maxPortLabelHalfWidth,
  };
}

/**
 * Paints ONLY transient interaction overlays (selected edge endpoint handles, connection/reconnection previews,
 * box selection, transient paths, alignment guides) in the active world transform.
 * @internal
 */
export function paintCanvas2dTransientLayerContent(
  ctx: CanvasRenderingContext2D,
  scene: Canvas2dPaintScene,
  cullingBounds: WorldBounds,
  zoom: number,
): void {
  const {
    baseline,
    ports,
    portsByNode,
    session,
    interaction,
    getEffectiveNode,
    getEffectiveEdge,
    getAllEffectiveNodes,
    edgeGeometries,
    edgePresentations,
    edgeConfig,
  } = scene;

  // 1. Selected Edge Endpoint Reconnection Handles.
  if (showsEdgeEndpoints(interaction) && session.selection.edgeIds.length > 0) {
    ctx.save();
    ctx.fillStyle = COLOR_PORT_FILL;
    ctx.strokeStyle = COLOR_NODE_SELECTED_STROKE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    let hasHandles = false;
    for (const edgeId of session.selection.edgeIds) {
      const edge = getEffectiveEdge(edgeId);
      if (!edge) continue;
      const handles = resolveEdgeEndpointHandles(edge, getEffectiveNode, ports, edgeGeometries, portsByNode);
      for (const handle of [handles.source, handles.target]) {
        if (
          handle.x < cullingBounds.minX ||
          handle.x > cullingBounds.maxX ||
          handle.y < cullingBounds.minY ||
          handle.y > cullingBounds.maxY
        ) {
          continue;
        }
        hasHandles = true;
        ctx.moveTo(handle.x + HANDLE_RADIUS, handle.y);
        ctx.arc(handle.x, handle.y, HANDLE_RADIUS, 0, Math.PI * 2);
      }
    }
    if (hasHandles) {
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // 1b. Selected Edge Waypoint Handles.
  if (showsEdgeWaypoints(interaction) && session.selection.edgeIds.length > 0) {
    ctx.save();
    ctx.fillStyle = COLOR_PORT_FILL;
    ctx.strokeStyle = COLOR_NODE_SELECTED_STROKE;
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    let hasWaypoints = false;
    for (const edgeId of session.selection.edgeIds) {
      const edge = getEffectiveEdge(edgeId);
      if (!edge?.waypoints || edge.waypoints.length === 0) continue;
      for (const wp of edge.waypoints) {
        if (
          wp.x < cullingBounds.minX ||
          wp.x > cullingBounds.maxX ||
          wp.y < cullingBounds.minY ||
          wp.y > cullingBounds.maxY
        ) {
          continue;
        }
        hasWaypoints = true;
        ctx.moveTo(wp.x + PORT_RADIUS, wp.y);
        ctx.arc(wp.x, wp.y, PORT_RADIUS, 0, Math.PI * 2);
      }
    }
    if (hasWaypoints) {
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // 1c. Single-selected Node Resize Handles.
  if (
    showsResizeHandles(interaction) &&
    session.selection.nodeIds.length === 1 &&
    session.selection.edgeIds.length === 0
  ) {
    const node = getEffectiveNode(session.selection.nodeIds[0]!);
    if (node?.size && node.size.width > 0 && node.size.height > 0) {
      const half = 4;
      const size = half * 2;
      const corners: readonly (readonly [number, number])[] = [
        [node.position.x, node.position.y],
        [node.position.x + node.size.width, node.position.y],
        [node.position.x + node.size.width, node.position.y + node.size.height],
        [node.position.x, node.position.y + node.size.height],
      ];
      ctx.save();
      ctx.fillStyle = COLOR_PORT_FILL;
      ctx.strokeStyle = COLOR_NODE_SELECTED_STROKE;
      ctx.lineWidth = 1.5;
      for (const [cx, cy] of corners) {
        ctx.fillRect(cx - half, cy - half, size, size);
        ctx.strokeRect(cx - half, cy - half, size, size);
      }
      ctx.restore();
    }
  }

  // 2. Active InteractionProjection overlays.
  if (!interaction) return;
  switch (interaction.type) {
    case 'connection-preview':
      paintInteractionPreview(
        ctx,
        interaction,
        baseline,
        ports,
        portsByNode,
        getEffectiveNode,
        getAllEffectiveNodes,
        edgeConfig?.previewPath,
      );
      break;
    case 'edge-reconnection':
      paintInteractionPreview(
        ctx,
        interaction,
        baseline,
        ports,
        portsByNode,
        getEffectiveNode,
        getAllEffectiveNodes,
        edgePresentations?.get(interaction.edgeId)?.path ?? edgeConfig?.previewPath,
      );
      break;
    case 'box-selection': {
      ctx.save();
      ctx.fillStyle = COLOR_BOX_FILL;
      ctx.strokeStyle = COLOR_BOX_STROKE;
      ctx.lineWidth = finiteInverseScale(1.5, zoom);
      ctx.fillRect(interaction.rect.x, interaction.rect.y, interaction.rect.width, interaction.rect.height);
      ctx.strokeRect(interaction.rect.x, interaction.rect.y, interaction.rect.width, interaction.rect.height);
      ctx.restore();
      break;
    }
    case 'transient-overlay': {
      ctx.save();
      ctx.strokeStyle = COLOR_TRANSIENT_STROKE;
      ctx.lineWidth = finiteInverseScale(2, zoom);
      ctx.setLineDash([finiteInverseScale(6, zoom), finiteInverseScale(4, zoom)]);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const path of interaction.paths) {
        if (path.points.length === 0) continue;
        ctx.beginPath();
        const first = path.points[0]!;
        ctx.moveTo(first.x, first.y);
        for (let index = 1; index < path.points.length; index += 1) {
          const pt = path.points[index]!;
          ctx.lineTo(pt.x, pt.y);
        }
        if (path.closed) ctx.closePath();
        ctx.stroke();
      }
      ctx.restore();
      break;
    }
    case 'node-drag': {
      if (interaction.guides && interaction.guides.length > 0) {
        ctx.save();
        ctx.strokeStyle = COLOR_GUIDE_STROKE;
        ctx.lineWidth = finiteInverseScale(1, zoom);
        ctx.setLineDash([finiteInverseScale(4, zoom), finiteInverseScale(4, zoom)]);
        ctx.beginPath();
        for (const guide of interaction.guides) {
          if (guide.orientation === 'vertical') {
            ctx.moveTo(guide.position, guide.start);
            ctx.lineTo(guide.position, guide.end);
          } else {
            ctx.moveTo(guide.start, guide.position);
            ctx.lineTo(guide.end, guide.position);
          }
        }
        ctx.stroke();
        ctx.restore();
      }
      break;
    }
    case 'node-resize':
    case 'edge-waypoint-drag':
    case 'viewport-pan':
      break;
  }
}

function paintEdgesLayer(
  ctx: CanvasRenderingContext2D,
  scene: Canvas2dPaintScene,
  visibleEdgeIds: readonly EdgeId[],
  zoom: number,
  simplifiedEdges: boolean,
): Readonly<{ edgesPainted: number; maxLabelHalfWidth: number }> {
  if (visibleEdgeIds.length === 0) return { edgesPainted: 0, maxLabelHalfWidth: 0 };
  const {
    getEffectiveEdge,
    getEffectiveNode,
    ports,
    portsByNode,
    selectedEdgeIds,
    reconnectingEdgeId,
    edgeGeometries,
  } = scene;

  const specialEdgeIds: EdgeId[] = [];
  const labelGeometries: EdgeGeometry[] = [];
  const arrows: EdgeRouteArrow[] = [];
  let edgesPainted = 0;

  // Batch unselected, non-reconnecting edges into one stroke path for high-throughput large graphs.
  ctx.save();
  ctx.lineCap = simplifiedEdges ? 'butt' : 'round';
  ctx.lineJoin = simplifiedEdges ? 'miter' : 'round';
  ctx.strokeStyle = COLOR_EDGE_STROKE;
  ctx.lineWidth = simplifiedEdges ? Math.max(2, finiteInverseScale(0.75, zoom)) : 2;
  ctx.beginPath();
  let hasBatchedStroke = false;

  for (const edgeId of visibleEdgeIds) {
    if (selectedEdgeIds.has(edgeId) || edgeId === reconnectingEdgeId) {
      specialEdgeIds.push(edgeId);
      continue;
    }
    const edge = getEffectiveEdge(edgeId);
    if (!edge) continue;
    edgesPainted += 1;
    if (edgeGeometries) {
      const geometry = edgeGeometries.get(edgeId);
      if (!geometry) continue;
      traceSegments(ctx, geometry.route.segments);
      hasBatchedStroke = true;
      if (!simplifiedEdges) arrows.push(geometry.route.arrow);
      if (geometry.label !== undefined && geometry.label.length > 0) labelGeometries.push(geometry);
    } else if (isDefaultRoutedEdge(edge)) {
      const route = createDefaultEdgeRoute(edge, getEffectiveNode, ports, portsByNode);
      traceSegments(ctx, route.segments);
      hasBatchedStroke = true;
    } else if (edge.source.portId === undefined && edge.target.portId === undefined) {
      const sourceNode = getEffectiveNode(edge.source.nodeId);
      const targetNode = getEffectiveNode(edge.target.nodeId);
      if (sourceNode?.size && targetNode?.size) {
        ctx.moveTo(
          sourceNode.position.x + sourceNode.size.width / 2,
          sourceNode.position.y + sourceNode.size.height / 2,
        );
        ctx.lineTo(
          targetNode.position.x + targetNode.size.width / 2,
          targetNode.position.y + targetNode.size.height / 2,
        );
        hasBatchedStroke = true;
      }
    } else {
      const source = resolveEdgeEndpointPoint(
        getEffectiveNode,
        ports,
        edge.source,
        'source',
        edge.id,
        false,
        portsByNode,
      );
      const target = resolveEdgeEndpointPoint(
        getEffectiveNode,
        ports,
        edge.target,
        'target',
        edge.id,
        false,
        portsByNode,
      );
      ctx.moveTo(source.x, source.y);
      ctx.lineTo(target.x, target.y);
      hasBatchedStroke = true;
    }
  }

  if (hasBatchedStroke) ctx.stroke();

  if (arrows.length > 0) {
    ctx.fillStyle = COLOR_EDGE_STROKE;
    ctx.beginPath();
    for (const arrow of arrows) traceArrow(ctx, arrow);
    ctx.fill();
  }

  // Paint selected or reconnecting edges individually on top of ordinary edges.
  for (const edgeId of specialEdgeIds) {
    const edge = getEffectiveEdge(edgeId);
    if (!edge) continue;
    edgesPainted += 1;
    const selected = selectedEdgeIds.has(edgeId);
    const reconnecting = edgeId === reconnectingEdgeId;
    ctx.save();
    ctx.strokeStyle = selected ? COLOR_EDGE_SELECTED : COLOR_EDGE_STROKE;
    ctx.fillStyle = selected ? COLOR_EDGE_SELECTED : COLOR_EDGE_STROKE;
    ctx.lineWidth = selected ? 2.75 : 2;
    if (reconnecting) {
      ctx.globalAlpha = 0.45;
      ctx.setLineDash([6, 4]);
    }
    ctx.beginPath();
    if (edgeGeometries) {
      const geometry = edgeGeometries.get(edgeId);
      if (geometry) {
        traceSegments(ctx, geometry.route.segments);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        traceArrow(ctx, geometry.route.arrow);
        ctx.fill();
        if (geometry.label !== undefined && geometry.label.length > 0) labelGeometries.push(geometry);
      }
    } else if (isDefaultRoutedEdge(edge)) {
      const route = createDefaultEdgeRoute(edge, getEffectiveNode, ports, portsByNode);
      traceSegments(ctx, route.segments);
      ctx.stroke();
    } else {
      const source = resolveEdgeEndpointPoint(
        getEffectiveNode,
        ports,
        edge.source,
        'source',
        edge.id,
        false,
        portsByNode,
      );
      const target = resolveEdgeEndpointPoint(
        getEffectiveNode,
        ports,
        edge.target,
        'target',
        edge.id,
        false,
        portsByNode,
      );
      ctx.moveTo(source.x, source.y);
      ctx.lineTo(target.x, target.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  let maxLabelHalfWidth = 0;
  if (labelGeometries.length > 0 && zoom >= 0.35) {
    ctx.font = LABEL_FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const geometry of labelGeometries) {
      const label = geometry.label!;
      const metrics = ctx.measureText(label);
      const padX = 6;
      const boxWidth = metrics.width + padX * 2;
      const boxHeight = 18;
      const halfWidth = boxWidth / 2;
      if (halfWidth > maxLabelHalfWidth) maxLabelHalfWidth = halfWidth;
      ctx.fillStyle = COLOR_EDGE_LABEL_BG;
      ctx.fillRect(geometry.labelPoint.x - halfWidth, geometry.labelPoint.y - boxHeight / 2, boxWidth, boxHeight);
      ctx.fillStyle = COLOR_EDGE_LABEL_TEXT;
      ctx.fillText(label, geometry.labelPoint.x, geometry.labelPoint.y);
    }
  }
  ctx.restore();
  return { edgesPainted, maxLabelHalfWidth };
}

function paintNodesSubset(
  ctx: CanvasRenderingContext2D,
  scene: Canvas2dPaintScene,
  nodeIds: readonly NodeId[],
  zoom: number,
  dpr: number,
  simplified: boolean,
): number {
  if (nodeIds.length === 0) return 0;
  const { getEffectiveNode, selectedNodeIds, renderNode } = scene;
  let nodesPainted = 0;

  if (renderNode) {
    for (const nodeId of nodeIds) {
      if (shouldAbortPaint(ctx, scene)) return nodesPainted;
      const node = getEffectiveNode(nodeId);
      if (!node?.size) continue;
      nodesPainted += 1;
      const selected = selectedNodeIds.has(nodeId);
      ctx.save();
      try {
        ctx.translate(node.position.x, node.position.y);
        renderNode(
          Object.freeze({
            ctx,
            nodeId: node.id,
            type: node.type,
            size: Object.freeze({ width: node.size.width, height: node.size.height }),
            data: node.data,
            selected,
            zoom,
            devicePixelRatio: dpr,
          }),
        );
      } finally {
        ctx.restore();
      }
    }
    return nodesPainted;
  }

  // Fast overlap-safe run-length batched built-in rectangular node rendering.
  // Disjoint nodes of the same selection state share one fill()+stroke() path for throughput;
  // any node whose stroke-padded bounds intersect an already-batched node flushes first so
  // overlapping nodes ALWAYS paint fill+stroke strictly in order regardless of unrelated nodes.
  ctx.save();
  const skipSubpixelStroke = simplified && zoom < 0.25;
  const overlapPad = 2 + Math.min(8, 2 / Math.max(zoom, 0.05));
  const overlapTracker = new BatchOverlapTracker();
  let batchSelected: boolean | null = null;
  let batchCount = 0;

  const flushBatch = (): void => {
    if (batchCount === 0 || batchSelected === null) return;
    if (!skipSubpixelStroke || batchSelected) {
      ctx.fill();
      ctx.stroke();
    }
    batchCount = 0;
    overlapTracker.clear();
  };

  const beginBatch = (selected: boolean): void => {
    batchSelected = selected;
    if (selected) {
      ctx.fillStyle = COLOR_NODE_SELECTED_FILL;
      ctx.strokeStyle = COLOR_NODE_SELECTED_STROKE;
      ctx.lineWidth = 3;
      ctx.beginPath();
    } else {
      ctx.fillStyle = skipSubpixelStroke ? '#d0dcff' : COLOR_NODE_FILL;
      ctx.strokeStyle = COLOR_NODE_STROKE;
      ctx.lineWidth = 2;
      if (!skipSubpixelStroke) ctx.beginPath();
    }
  };

  for (const nodeId of nodeIds) {
    const node = getEffectiveNode(nodeId);
    if (!node?.size) continue;
    nodesPainted += 1;
    const selected = selectedNodeIds.has(nodeId);
    const needsStrokeBatch = selected || !skipSubpixelStroke;
    if (selected !== batchSelected) {
      flushBatch();
      beginBatch(selected);
    }
    if (needsStrokeBatch) {
      const minX = node.position.x - overlapPad;
      const minY = node.position.y - overlapPad;
      const maxX = node.position.x + node.size.width + overlapPad;
      const maxY = node.position.y + node.size.height + overlapPad;
      if (batchCount > 0 && overlapTracker.overlaps(minX, minY, maxX, maxY)) {
        flushBatch();
        ctx.beginPath();
      }
      overlapTracker.add(minX, minY, maxX, maxY);
    }
    batchCount += 1;
    if (!selected && skipSubpixelStroke) {
      ctx.fillRect(node.position.x, node.position.y, node.size.width, node.size.height);
    } else if (simplified) {
      ctx.rect(node.position.x, node.position.y, node.size.width, node.size.height);
    } else {
      traceRoundedRect(ctx, node.position.x, node.position.y, node.size.width, node.size.height, 8);
    }
  }
  flushBatch();
  ctx.restore();
  return nodesPainted;
}

const OVERLAP_CELL_SIZE = 128;
const OVERLAP_CELL_RANGE = 10_000_000;
const OVERLAP_CELL_STRIDE = 33_554_432; // 2^25
const OVERLAP_CELL_OFFSET = 16_777_216; // 2^24
const OVERLAP_LINEAR_THRESHOLD = 16;
const OVERLAP_MAX_CELLS_PER_BOX = 16;

class BatchOverlapTracker {
  private readonly minsX: number[] = [];
  private readonly minsY: number[] = [];
  private readonly maxsX: number[] = [];
  private readonly maxsY: number[] = [];
  private cells: Map<number, number[]> | null = null;
  private largeIndices: number[] = [];

  clear(): void {
    this.minsX.length = 0;
    this.minsY.length = 0;
    this.maxsX.length = 0;
    this.maxsY.length = 0;
    this.cells = null;
    this.largeIndices.length = 0;
  }

  overlaps(minX: number, minY: number, maxX: number, maxY: number): boolean {
    const count = this.minsX.length;
    if (count === 0) return false;
    if (this.cells === null) {
      return this.overlapsLinear(minX, minY, maxX, maxY);
    }
    for (let i = 0; i < this.largeIndices.length; i += 1) {
      const idx = this.largeIndices[i]!;
      if (
        minX <= this.maxsX[idx]! &&
        maxX >= this.minsX[idx]! &&
        minY <= this.maxsY[idx]! &&
        maxY >= this.minsY[idx]!
      ) {
        return true;
      }
    }
    const minCx = Math.floor(minX / OVERLAP_CELL_SIZE);
    const maxCx = Math.floor(maxX / OVERLAP_CELL_SIZE);
    const minCy = Math.floor(minY / OVERLAP_CELL_SIZE);
    const maxCy = Math.floor(maxY / OVERLAP_CELL_SIZE);
    if (!this.isIndexableCellSpan(minCx, maxCx, minCy, maxCy)) {
      return this.overlapsLinear(minX, minY, maxX, maxY);
    }
    for (let cx = minCx; cx <= maxCx; cx += 1) {
      const rowKey = (cx + OVERLAP_CELL_OFFSET) * OVERLAP_CELL_STRIDE;
      for (let cy = minCy; cy <= maxCy; cy += 1) {
        const bucket = this.cells.get(rowKey + (cy + OVERLAP_CELL_OFFSET));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i += 1) {
          const idx = bucket[i]!;
          if (
            minX <= this.maxsX[idx]! &&
            maxX >= this.minsX[idx]! &&
            minY <= this.maxsY[idx]! &&
            maxY >= this.minsY[idx]!
          ) {
            return true;
          }
        }
      }
    }
    return false;
  }

  add(minX: number, minY: number, maxX: number, maxY: number): void {
    const idx = this.minsX.length;
    this.minsX.push(minX);
    this.minsY.push(minY);
    this.maxsX.push(maxX);
    this.maxsY.push(maxY);
    if (this.cells === null) {
      if (this.minsX.length > OVERLAP_LINEAR_THRESHOLD) {
        this.cells = new Map<number, number[]>();
        for (let i = 0; i < this.minsX.length; i += 1) {
          this.indexBox(i, this.minsX[i]!, this.minsY[i]!, this.maxsX[i]!, this.maxsY[i]!);
        }
      }
      return;
    }
    this.indexBox(idx, minX, minY, maxX, maxY);
  }

  private overlapsLinear(minX: number, minY: number, maxX: number, maxY: number): boolean {
    for (let i = 0; i < this.minsX.length; i += 1) {
      if (minX <= this.maxsX[i]! && maxX >= this.minsX[i]! && minY <= this.maxsY[i]! && maxY >= this.minsY[i]!) {
        return true;
      }
    }
    return false;
  }

  private isIndexableCellSpan(minCx: number, maxCx: number, minCy: number, maxCy: number): boolean {
    if (
      !Number.isFinite(minCx) ||
      !Number.isFinite(maxCx) ||
      !Number.isFinite(minCy) ||
      !Number.isFinite(maxCy) ||
      minCx < -OVERLAP_CELL_RANGE ||
      maxCx > OVERLAP_CELL_RANGE ||
      minCy < -OVERLAP_CELL_RANGE ||
      maxCy > OVERLAP_CELL_RANGE
    ) {
      return false;
    }
    return (maxCx - minCx + 1) * (maxCy - minCy + 1) <= OVERLAP_MAX_CELLS_PER_BOX;
  }

  private indexBox(idx: number, minX: number, minY: number, maxX: number, maxY: number): void {
    const minCx = Math.floor(minX / OVERLAP_CELL_SIZE);
    const maxCx = Math.floor(maxX / OVERLAP_CELL_SIZE);
    const minCy = Math.floor(minY / OVERLAP_CELL_SIZE);
    const maxCy = Math.floor(maxY / OVERLAP_CELL_SIZE);
    if (!this.isIndexableCellSpan(minCx, maxCx, minCy, maxCy) || !this.cells) {
      this.largeIndices.push(idx);
      return;
    }
    for (let cx = minCx; cx <= maxCx; cx += 1) {
      const rowKey = (cx + OVERLAP_CELL_OFFSET) * OVERLAP_CELL_STRIDE;
      for (let cy = minCy; cy <= maxCy; cy += 1) {
        const key = rowKey + (cy + OVERLAP_CELL_OFFSET);
        let bucket = this.cells.get(key);
        if (!bucket) {
          bucket = [];
          this.cells.set(key, bucket);
        }
        bucket.push(idx);
      }
    }
  }
}

function paintPortsAndAnchors(
  ctx: CanvasRenderingContext2D,
  scene: Canvas2dPaintScene,
  visibleNodeIds: readonly NodeId[],
  zoom: number,
): number {
  if (visibleNodeIds.length === 0 || zoom < 0.2) return 0;
  const { ports, portsByNode, getEffectiveNode } = scene;
  const portLabels: Array<{ readonly x: number; readonly y: number; readonly text: string }> = [];
  ctx.save();
  ctx.fillStyle = COLOR_PORT_FILL;
  ctx.strokeStyle = COLOR_PORT_STROKE;
  ctx.lineWidth = 1.75;
  ctx.beginPath();
  let hasPorts = false;

  const anchorPoints: Point[] = [];
  for (const nodeId of visibleNodeIds) {
    const node = getEffectiveNode(nodeId);
    if (!node?.size) continue;
    const nodePorts = getNodePortGeometries(node, ports, portsByNode);
    if (nodePorts.length > 0) {
      for (const port of nodePorts) {
        hasPorts = true;
        ctx.moveTo(port.worldPoint.x + PORT_RADIUS, port.worldPoint.y);
        ctx.arc(port.worldPoint.x, port.worldPoint.y, PORT_RADIUS, 0, Math.PI * 2);
        if (port.label !== undefined && port.label.length > 0 && zoom >= 0.65) {
          const labelOffsetX = port.side === 'left' ? 10 : port.side === 'right' ? -10 : 0;
          const labelOffsetY = port.side === 'top' ? 12 : port.side === 'bottom' ? -12 : 0;
          portLabels.push({
            x: port.worldPoint.x + labelOffsetX,
            y: port.worldPoint.y + labelOffsetY,
            text: port.label,
          });
        }
      }
    } else {
      anchorPoints.push(
        { x: node.position.x + node.size.width, y: node.position.y + node.size.height / 2 },
        { x: node.position.x, y: node.position.y + node.size.height / 2 },
      );
    }
  }
  if (hasPorts) {
    ctx.fill();
    ctx.stroke();
  }
  if (anchorPoints.length > 0) {
    ctx.strokeStyle = COLOR_ANCHOR_STROKE;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const anchor of anchorPoints) {
      ctx.moveTo(anchor.x + PORT_RADIUS, anchor.y);
      ctx.arc(anchor.x, anchor.y, PORT_RADIUS, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.stroke();
  }
  let maxPortLabelHalfWidth = 0;
  if (portLabels.length > 0) {
    ctx.font = PORT_LABEL_FONT;
    ctx.fillStyle = COLOR_PORT_LABEL;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const item of portLabels) {
      const halfWidth =
        (typeof ctx.measureText === 'function' ? ctx.measureText(item.text).width : item.text.length * 7) / 2;
      if (halfWidth > maxPortLabelHalfWidth) maxPortLabelHalfWidth = halfWidth;
      ctx.fillText(item.text, item.x, item.y);
    }
  }
  ctx.restore();
  return maxPortLabelHalfWidth;
}

function paintInteractionPreview(
  ctx: CanvasRenderingContext2D,
  projection: ConnectionPreviewInteractionProjection | EdgeReconnectionInteractionProjection,
  baseline: CanvasSnapshot,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  getEffectiveNode: (id: NodeId) => CanvasNode | undefined,
  getAllEffectiveNodes: () => Iterable<CanvasNode>,
  path: Canvas2dEdgePath | undefined,
): void {
  const { source, target, geometry } = resolveInteractionPreview(
    projection,
    baseline,
    ports,
    portsByNode,
    getEffectiveNode,
    getAllEffectiveNodes,
    path,
    'INVALID_INTERACTION_PROJECTION',
  );
  const color =
    projection.target.type === 'valid'
      ? COLOR_PREVIEW_VALID
      : projection.target.type === 'invalid'
        ? COLOR_PREVIEW_INVALID
        : COLOR_PREVIEW_DEFAULT;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([6, 4]);

  if (geometry) {
    ctx.beginPath();
    traceSegments(ctx, geometry.route.segments);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    traceArrow(ctx, geometry.route.arrow);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(source.point.x, source.point.y);
    ctx.lineTo(target.point.x, target.point.y);
    ctx.stroke();
  }
  ctx.restore();
}

function traceSegments(ctx: CanvasRenderingContext2D, segments: readonly EdgeRouteSegment[]): void {
  if (segments.length === 0) return;
  let lastX = Number.NaN;
  let lastY = Number.NaN;
  for (const segment of segments) {
    if (segment.start.x !== lastX || segment.start.y !== lastY) {
      ctx.moveTo(segment.start.x, segment.start.y);
    }
    if (segment.kind === 'line') {
      ctx.lineTo(segment.end.x, segment.end.y);
    } else {
      ctx.bezierCurveTo(
        segment.control1.x,
        segment.control1.y,
        segment.control2.x,
        segment.control2.y,
        segment.end.x,
        segment.end.y,
      );
    }
    lastX = segment.end.x;
    lastY = segment.end.y;
  }
}

function traceArrow(ctx: CanvasRenderingContext2D, arrow: EdgeRouteArrow): void {
  ctx.moveTo(arrow.tip.x, arrow.tip.y);
  ctx.lineTo(arrow.left.x, arrow.left.y);
  ctx.lineTo(arrow.right.x, arrow.right.y);
  ctx.closePath();
}

function composeFinitePositiveProduct(left: number, right: number): number {
  const product = left * right;
  if (Number.isFinite(product)) return product > 0 ? product : Number.MIN_VALUE;
  return Number.MAX_VALUE;
}

function composeFiniteScaledSum(left: number, right: number, scale: number): number {
  const sum = left + right;
  if (Number.isFinite(sum)) {
    const product = sum * scale;
    if (Number.isFinite(product)) return product === 0 ? 0 : product;
    return product < 0 ? -Number.MAX_VALUE : Number.MAX_VALUE;
  }
  const scaled = (left / 2 + right / 2) * scale;
  if (Number.isFinite(scaled)) {
    const doubled = scaled * 2;
    if (Number.isFinite(doubled)) return doubled === 0 ? 0 : doubled;
    return doubled < 0 ? -Number.MAX_VALUE : Number.MAX_VALUE;
  }
  return sum < 0 ? -Number.MAX_VALUE : Number.MAX_VALUE;
}

function finiteInverseScale(cssPixels: number, zoom: number): number {
  const scaled = cssPixels / zoom;
  return Number.isFinite(scaled) ? scaled : Number.MAX_VALUE;
}

/** @internal */
export function shouldAbortPaint(ctx: CanvasRenderingContext2D, scene: Canvas2dPaintScene): boolean {
  return Boolean(scene.isDisposed?.() || scene.isContextLost?.() || ctx.isContextLost?.());
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}
