import type { ConnectionAnchorIdentity } from '@nodebraid/interaction-api';
import type { CanvasNode, CanvasSnapshot, EdgeEndpoint, NodeId, Point } from '@nodebraid/kernel';
import {
  getNodePortSnapshot,
  getPortDefinition,
  hasPortDefinitions,
  type PortDefinition,
  type PortRole,
  type PortSide,
  type PortSnapshot,
} from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';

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

export function getNodePortGeometries(node: CanvasNode, ports: PortSnapshot): readonly SvgPortGeometry[] {
  const snapshot = getNodePortSnapshot(ports, node.id);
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
    const along = (extent: number): number =>
      definition.offset !== undefined ? extent * definition.offset : (extent * (index + 1)) / (count + 1);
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
): ResolvedEndpointGeometry {
  const node = document.nodes.find((candidate) => candidate.id === anchor.nodeId);
  if (!node?.size || node.size.width <= 0 || node.size.height <= 0) {
    throw new RendererError('INTERACTION_OUT_OF_SYNC', 'Connection Anchor Node is unavailable.', {
      issue: 'CONNECTION_ANCHOR_UNAVAILABLE',
    });
  }
  if (anchor.portId === undefined) {
    if (hasPortDefinitions(ports, anchor.nodeId)) {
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
  const definition = getPortDefinition(ports, anchor.nodeId, anchor.portId);
  if (!definition || definition.role !== anchor.role) {
    throw new RendererError('INTERACTION_OUT_OF_SYNC', 'Connection Port is unavailable.', {
      issue: 'CONNECTION_PORT_UNAVAILABLE',
    });
  }
  const geometry = getNodePortGeometries(node, ports).find((candidate) => candidate.portId === anchor.portId);
  if (!geometry) throw new Error('Accepted Port Definition must have SVG Geometry.');
  return Object.freeze({ point: geometry.worldPoint, side: geometry.side });
}

export function resolveEdgeEndpointGeometry(
  nodesById: ReadonlyMap<NodeId, CanvasNode>,
  ports: PortSnapshot,
  endpoint: EdgeEndpoint,
  role: PortRole,
  edgeId: string,
  boundary = false,
): ResolvedEndpointGeometry {
  const node = nodesById.get(endpoint.nodeId);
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
  const definition = getPortDefinition(ports, endpoint.nodeId, endpoint.portId);
  if (!definition || definition.role !== role) {
    throw new RendererError('INVALID_DOCUMENT_UPDATE', 'SVG Edge Port Geometry is unavailable.', {
      issue: 'UNAVAILABLE_PORT_GEOMETRY',
      edgeId,
      endpoint: role,
      portId: endpoint.portId,
    });
  }
  const geometry = getNodePortGeometries(node, ports).find((candidate) => candidate.portId === endpoint.portId);
  if (!geometry) throw new Error('Accepted Port Definition must have SVG Geometry.');
  return Object.freeze({ point: geometry.worldPoint, side: geometry.side });
}

export function resolveEdgeEndpointPoint(
  nodesById: ReadonlyMap<NodeId, CanvasNode>,
  ports: PortSnapshot,
  endpoint: EdgeEndpoint,
  role: PortRole,
  edgeId: string,
  boundary = false,
): Point {
  return resolveEdgeEndpointGeometry(nodesById, ports, endpoint, role, edgeId, boundary).point;
}
