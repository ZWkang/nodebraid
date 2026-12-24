import type { EdgeRouteArrow, EdgeRouteSegment } from '@nodebraid/edge-routing';
import type {
  ConnectionPreviewInteractionProjection,
  EdgeReconnectionInteractionProjection,
  InteractionProjection,
} from '@nodebraid/interaction-api';
import type { CanvasEdge, CanvasNode, CanvasSnapshot, EdgeId, NodeId, Point, Size } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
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
import { showsEdgeEndpoints } from './renderer-state';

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

const PORT_RADIUS = 4;
const HANDLE_RADIUS = 5;
const LABEL_FONT =
  "500 12px Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
const PORT_LABEL_FONT =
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
export function paintCanvas2dScene(
  ctx: CanvasRenderingContext2D,
  scene: Canvas2dPaintScene,
  surface: Canvas2dSurfaceMetrics,
  overscan: number,
): void {
  const { dpr, offsetX, offsetY, targetSize, backingSize } = surface;
  const effectiveViewport =
    scene.interaction?.type === 'viewport-pan' ? scene.interaction.viewport : scene.session.viewport;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, backingSize.width, backingSize.height);

  ctx.save();
  try {
    const scale = composeFinitePositiveProduct(dpr, effectiveViewport.zoom);
    const translateX = composeFiniteScaledSum(offsetX, effectiveViewport.x, dpr);
    const translateY = composeFiniteScaledSum(offsetY, effectiveViewport.y, dpr);
    ctx.setTransform(scale, 0, 0, scale, translateX, translateY);

    const cullingBounds = computeCullingWorldBounds(effectiveViewport, targetSize, overscan);
    const visibleEdgeIds = scene.queryVisibleEdges(cullingBounds);
    const visibleNodeIds = scene.queryVisibleNodes(cullingBounds);

    paintEdgesLayer(ctx, scene, visibleEdgeIds, effectiveViewport.zoom);
    paintNodesLayer(ctx, scene, visibleNodeIds, effectiveViewport.zoom, dpr);
    if (shouldAbortPaint(ctx, scene)) return;
    paintInteractionLayer(ctx, scene, visibleNodeIds, cullingBounds, effectiveViewport.zoom);
  } finally {
    ctx.restore();
  }
}

function paintEdgesLayer(
  ctx: CanvasRenderingContext2D,
  scene: Canvas2dPaintScene,
  visibleEdgeIds: readonly EdgeId[],
  zoom: number,
): void {
  if (visibleEdgeIds.length === 0) return;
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

  const simplifiedEdges = zoom < 0.35 && visibleEdgeIds.length > 500;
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
      ctx.fillStyle = COLOR_EDGE_LABEL_BG;
      ctx.fillRect(geometry.labelPoint.x - boxWidth / 2, geometry.labelPoint.y - boxHeight / 2, boxWidth, boxHeight);
      ctx.fillStyle = COLOR_EDGE_LABEL_TEXT;
      ctx.fillText(label, geometry.labelPoint.x, geometry.labelPoint.y);
    }
  }
  ctx.restore();
}

function paintNodesLayer(
  ctx: CanvasRenderingContext2D,
  scene: Canvas2dPaintScene,
  visibleNodeIds: readonly NodeId[],
  zoom: number,
  dpr: number,
): void {
  if (visibleNodeIds.length === 0) return;
  const { getEffectiveNode, selectedNodeIds, renderNode } = scene;

  if (renderNode) {
    for (const nodeId of visibleNodeIds) {
      if (shouldAbortPaint(ctx, scene)) return;
      const node = getEffectiveNode(nodeId);
      if (!node?.size) continue;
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
    return;
  }

  // Fast batched built-in rectangular node rendering.
  const selectedNodes: CanvasNode[] = [];
  const simplified = zoom < 0.35 && visibleNodeIds.length > 250;

  ctx.save();
  const skipSubpixelStroke = simplified && zoom < 0.25;
  ctx.fillStyle = skipSubpixelStroke ? '#d0dcff' : COLOR_NODE_FILL;
  ctx.strokeStyle = COLOR_NODE_STROKE;
  ctx.lineWidth = 2;

  if (skipSubpixelStroke) {
    for (const nodeId of visibleNodeIds) {
      const node = getEffectiveNode(nodeId);
      if (!node?.size) continue;
      if (selectedNodeIds.has(nodeId)) {
        selectedNodes.push(node);
        continue;
      }
      ctx.fillRect(node.position.x, node.position.y, node.size.width, node.size.height);
    }
  } else {
    ctx.beginPath();
    let hasUnselected = false;
    for (const nodeId of visibleNodeIds) {
      const node = getEffectiveNode(nodeId);
      if (!node?.size) continue;
      if (selectedNodeIds.has(nodeId)) {
        selectedNodes.push(node);
        continue;
      }
      hasUnselected = true;
      if (simplified) {
        ctx.rect(node.position.x, node.position.y, node.size.width, node.size.height);
      } else {
        traceRoundedRect(ctx, node.position.x, node.position.y, node.size.width, node.size.height, 8);
      }
    }
    if (hasUnselected) {
      ctx.fill();
      ctx.stroke();
    }
  }

  if (selectedNodes.length > 0) {
    ctx.fillStyle = COLOR_NODE_SELECTED_FILL;
    ctx.strokeStyle = COLOR_NODE_SELECTED_STROKE;
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (const node of selectedNodes) {
      if (simplified) {
        ctx.rect(node.position.x, node.position.y, node.size!.width, node.size!.height);
      } else {
        traceRoundedRect(ctx, node.position.x, node.position.y, node.size!.width, node.size!.height, 8);
      }
    }
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function paintInteractionLayer(
  ctx: CanvasRenderingContext2D,
  scene: Canvas2dPaintScene,
  visibleNodeIds: readonly NodeId[],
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

  // 1. Ports and node-level Connection Anchors for visible nodes.
  if (visibleNodeIds.length > 0 && zoom >= 0.2) {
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
    if (portLabels.length > 0) {
      ctx.font = PORT_LABEL_FONT;
      ctx.fillStyle = COLOR_PORT_LABEL;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const item of portLabels) {
        ctx.fillText(item.text, item.x, item.y);
      }
    }
    ctx.restore();
  }

  // 2. Selected Edge Endpoint Reconnection Handles.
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

  // 3. Active InteractionProjection overlays.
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
    case 'node-drag':
    case 'node-resize':
    case 'edge-waypoint-drag':
    case 'viewport-pan':
      break;
  }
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

function shouldAbortPaint(ctx: CanvasRenderingContext2D, scene: Canvas2dPaintScene): boolean {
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
