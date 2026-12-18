import type { ConnectionAnchorIdentity } from '@nodebraid/interaction-api';
import type { CanvasNode, CanvasSnapshot, EdgeEndpoint, NodeId, Point } from '@nodebraid/kernel';
import {
  getNodePortSnapshot,
  type NodePortSnapshot,
  type PortDefinition,
  type PortRole,
  type PortSnapshot,
} from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';

export interface SvgPortGeometry {
  readonly nodeId: NodeId;
  readonly portId: string;
  readonly role: PortRole;
  readonly worldPoint: Point;
}

export type PortsByNode = ReadonlyMap<NodeId, NodePortSnapshot>;

export function buildPortsByNode(ports: PortSnapshot): Map<NodeId, NodePortSnapshot> {
  return new Map(ports.nodes.map((entry) => [entry.nodeId, entry]));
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

export function getNodePortGeometries(
  node: CanvasNode,
  ports: PortSnapshot,
  portsByNode?: PortsByNode,
): readonly SvgPortGeometry[] {
  const snapshot = lookupNodePortSnapshot(ports, node.id, portsByNode);
  if (!snapshot || !node.size || node.size.width <= 0 || node.size.height <= 0) return [];
  let sourceCount = 0;
  let targetCount = 0;
  for (const definition of snapshot.ports) {
    if (definition.role === 'source') sourceCount += 1;
    else targetCount += 1;
  }
  let sourceIndex = 0;
  let targetIndex = 0;
  return snapshot.ports.map((definition) => {
    const isSource = definition.role === 'source';
    const index = isSource ? sourceIndex++ : targetIndex++;
    const count = isSource ? sourceCount : targetCount;
    return Object.freeze({
      nodeId: node.id,
      portId: definition.id,
      role: definition.role,
      worldPoint: Object.freeze({
        x: isSource ? node.position.x + node.size!.width : node.position.x,
        y: node.position.y + (node.size!.height * (index + 1)) / (count + 1),
      }),
    });
  });
}

export function resolveConnectionAnchorPoint(
  document: CanvasSnapshot,
  ports: PortSnapshot,
  anchor: ConnectionAnchorIdentity,
  nodesById?: ReadonlyMap<NodeId, CanvasNode>,
  portsByNode?: PortsByNode,
): Point {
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
    return Object.freeze({
      x: anchor.role === 'source' ? node.position.x + node.size.width : node.position.x,
      y: node.position.y + node.size.height / 2,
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
  return geometry.worldPoint;
}

export function resolveEdgeEndpointPoint(
  nodesById: ReadonlyMap<NodeId, CanvasNode> | ((id: NodeId) => CanvasNode | undefined),
  ports: PortSnapshot,
  endpoint: EdgeEndpoint,
  role: PortRole,
  edgeId: string,
  boundary = false,
  portsByNode?: PortsByNode,
): Point {
  const node = typeof nodesById === 'function' ? nodesById(endpoint.nodeId) : nodesById.get(endpoint.nodeId);
  if (!node?.size) {
    throw new RendererError('INVALID_DOCUMENT_UPDATE', 'SVG Edge endpoints require sized Nodes.', {
      issue: 'MISSING_NODE_SIZE',
      edgeId,
    });
  }
  if (endpoint.portId === undefined) {
    return Object.freeze({
      x: node.position.x + (boundary ? (role === 'source' ? node.size.width : 0) : node.size.width / 2),
      y: node.position.y + node.size.height / 2,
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
  return geometry.worldPoint;
}
