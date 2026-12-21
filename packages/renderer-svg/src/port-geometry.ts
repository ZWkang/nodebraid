import type { ConnectionAnchorIdentity } from '@nodebraid/interaction-api';
import type { CanvasNode, CanvasSnapshot, EdgeEndpoint, NodeId, Point } from '@nodebraid/kernel';
import {
  getNodePortSnapshot,
  type NodePortSnapshot,
  type PortDefinition,
  type PortRole,
  type PortSide,
  type PortSnapshot,
} from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';
import type { ReadonlyEntityLookup } from './renderer-state';

export interface SvgPortGeometry {
  readonly nodeId: NodeId;
  readonly portId: string;
  readonly role: PortRole;
  readonly side: PortSide;
  readonly label?: string;
  readonly worldPoint: Point;
}

export interface ResolvedEndpointGeometry {
  readonly point: Point;
  readonly side: PortSide;
}

export type PortsByNode = Readonly<{ get(id: NodeId): NodePortSnapshot | undefined }>;

export function buildPortsByNode(ports: PortSnapshot): Map<NodeId, NodePortSnapshot> {
  const map = new Map<NodeId, NodePortSnapshot>();
  for (const entry of ports.nodes) map.set(entry.nodeId, entry);
  return map;
}

export function lookupNodePortSnapshot(
  ports: PortSnapshot,
  nodeId: NodeId,
  portsByNode?: PortsByNode,
): NodePortSnapshot | undefined {
  return portsByNode ? portsByNode.get(nodeId) : getNodePortSnapshot(ports, nodeId);
}

function lookupPortDefinition(
  ports: PortSnapshot,
  nodeId: NodeId,
  portId: string,
  portsByNode?: PortsByNode,
): PortDefinition | undefined {
  return lookupNodePortSnapshot(ports, nodeId, portsByNode)?.ports.find((candidate) => candidate.id === portId);
}

function resolvePortSide(definition: Pick<PortDefinition, 'role' | 'side'>): PortSide {
  return definition.side ?? (definition.role === 'target' ? 'left' : 'right');
}

export function oppositePortSide(side: PortSide): PortSide {
  switch (side) {
    case 'top':
      return 'bottom';
    case 'right':
      return 'left';
    case 'bottom':
      return 'top';
    case 'left':
      return 'right';
  }
}

export function getNodePortGeometries(
  node: CanvasNode,
  ports: PortSnapshot,
  portsByNode?: PortsByNode,
): readonly SvgPortGeometry[] {
  const snapshot = lookupNodePortSnapshot(ports, node.id, portsByNode);
  if (!snapshot || !node.size || node.size.width <= 0 || node.size.height <= 0) return [];
  const sideCounts: Record<PortSide, number> = { top: 0, right: 0, bottom: 0, left: 0 };
  for (const definition of snapshot.ports) {
    sideCounts[resolvePortSide(definition)] += 1;
  }
  const sideCursor: Record<PortSide, number> = { top: 0, right: 0, bottom: 0, left: 0 };
  const { x, y } = node.position;
  const { width, height } = node.size;
  return snapshot.ports.map((definition) => {
    const side = resolvePortSide(definition);
    const index = sideCursor[side];
    sideCursor[side] = index + 1;
    const count = sideCounts[side];
    const along = (extent: number): number => {
      if (definition.offset !== undefined) return extent * definition.offset;
      const scaled = extent * (index + 1);
      return Number.isFinite(scaled) ? scaled / (count + 1) : extent * ((index + 1) / (count + 1));
    };
    let worldPoint: Point;
    switch (side) {
      case 'top':
        worldPoint = Object.freeze({ x: x + along(width), y });
        break;
      case 'right':
        worldPoint = Object.freeze({ x: x + width, y: y + along(height) });
        break;
      case 'bottom':
        worldPoint = Object.freeze({ x: x + along(width), y: y + height });
        break;
      case 'left':
        worldPoint = Object.freeze({ x, y: y + along(height) });
        break;
    }
    return Object.freeze({
      nodeId: node.id,
      portId: definition.id,
      role: definition.role,
      side,
      ...(definition.label === undefined ? {} : { label: definition.label }),
      worldPoint,
    });
  });
}

export function resolveConnectionAnchorGeometry(
  document: CanvasSnapshot,
  ports: PortSnapshot,
  anchor: ConnectionAnchorIdentity,
  nodesById?: ReadonlyEntityLookup<NodeId, CanvasNode>,
  portsByNode?: PortsByNode,
): ResolvedEndpointGeometry {
  const node = nodesById
    ? nodesById.get(anchor.nodeId)
    : document.nodes.find((candidate) => candidate.id === anchor.nodeId);
  if (!node?.size || node.size.width <= 0 || node.size.height <= 0) {
    throw new RendererError('INTERACTION_OUT_OF_SYNC', 'Connection Anchor Node is unavailable.', {
      issue: 'CONNECTION_ANCHOR_UNAVAILABLE',
    });
  }
  if (anchor.portId === undefined) {
    const nodePorts = lookupNodePortSnapshot(ports, anchor.nodeId, portsByNode);
    if ((nodePorts?.ports.length ?? 0) > 0) {
      throw new RendererError('INTERACTION_OUT_OF_SYNC', 'Node-level Connection Anchor is unavailable.', {
        issue: 'NODE_ANCHOR_REPLACED_BY_PORTS',
      });
    }
    const side: PortSide = anchor.role === 'source' ? 'right' : 'left';
    return Object.freeze({
      side,
      point: Object.freeze({
        x: anchor.role === 'source' ? node.position.x + node.size.width : node.position.x,
        y: node.position.y + node.size.height / 2,
      }),
    });
  }
  const definition = lookupPortDefinition(ports, anchor.nodeId, anchor.portId, portsByNode);
  if (!definition || definition.role !== anchor.role) {
    throw new RendererError('INTERACTION_OUT_OF_SYNC', 'Connection Port is unavailable.', {
      issue: 'CONNECTION_PORT_UNAVAILABLE',
    });
  }
  const geometry = getNodePortGeometries(node, ports, portsByNode).find(
    (candidate) => candidate.portId === anchor.portId,
  );
  if (!geometry) throw new Error('Accepted Port Definition must have SVG Geometry.');
  return Object.freeze({ point: geometry.worldPoint, side: geometry.side });
}

export function resolveConnectionAnchorPoint(
  document: CanvasSnapshot,
  ports: PortSnapshot,
  anchor: ConnectionAnchorIdentity,
  nodesById?: ReadonlyEntityLookup<NodeId, CanvasNode>,
  portsByNode?: PortsByNode,
): Point {
  return resolveConnectionAnchorGeometry(document, ports, anchor, nodesById, portsByNode).point;
}

export function resolveEdgeEndpointGeometry(
  nodesById: ReadonlyEntityLookup<NodeId, CanvasNode> | ((id: NodeId) => CanvasNode | undefined),
  ports: PortSnapshot,
  endpoint: EdgeEndpoint,
  role: PortRole,
  edgeId: string,
  boundary = false,
  portsByNode?: PortsByNode,
): ResolvedEndpointGeometry {
  const node = typeof nodesById === 'function' ? nodesById(endpoint.nodeId) : nodesById.get(endpoint.nodeId);
  if (!node?.size) {
    throw new RendererError('INVALID_DOCUMENT_UPDATE', 'SVG Edge endpoints require sized Nodes.', {
      issue: 'MISSING_NODE_SIZE',
      edgeId,
    });
  }
  if (endpoint.portId === undefined) {
    const side: PortSide = role === 'source' ? 'right' : 'left';
    return Object.freeze({
      side,
      point: Object.freeze({
        x: node.position.x + (boundary ? (role === 'source' ? node.size.width : 0) : node.size.width / 2),
        y: node.position.y + node.size.height / 2,
      }),
    });
  }
  const definition = lookupPortDefinition(ports, endpoint.nodeId, endpoint.portId, portsByNode);
  if (!definition || definition.role !== role) {
    throw new RendererError('INVALID_DOCUMENT_UPDATE', 'SVG Edge Port Geometry is unavailable.', {
      issue: 'UNAVAILABLE_PORT_GEOMETRY',
      edgeId,
      endpoint: role,
      portId: endpoint.portId,
    });
  }
  const geometry = getNodePortGeometries(node, ports, portsByNode).find(
    (candidate) => candidate.portId === endpoint.portId,
  );
  if (!geometry) throw new Error('Accepted Port Definition must have SVG Geometry.');
  return Object.freeze({ point: geometry.worldPoint, side: geometry.side });
}

export function resolveEdgeEndpointPoint(
  nodesById: ReadonlyEntityLookup<NodeId, CanvasNode> | ((id: NodeId) => CanvasNode | undefined),
  ports: PortSnapshot,
  endpoint: EdgeEndpoint,
  role: PortRole,
  edgeId: string,
  boundary = false,
  portsByNode?: PortsByNode,
): Point {
  return resolveEdgeEndpointGeometry(nodesById, ports, endpoint, role, edgeId, boundary, portsByNode).point;
}
