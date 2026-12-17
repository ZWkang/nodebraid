import type { CanvasEdge, CanvasNode, EdgeEndpoint, PortDefinition } from '@nodebraid/core';

export function defineExampleNodePorts(node: Pick<CanvasNode, 'type'>): readonly PortDefinition[] {
  return node.type === 'step'
    ? [
        { id: 'input', role: 'target' },
        { id: 'output', role: 'source' },
      ]
    : [];
}

export function assertExampleGraphCompatible(
  graph: Readonly<{ nodes: readonly CanvasNode[]; edges: readonly CanvasEdge[] }>,
): void {
  const nodesById = new Map<CanvasNode['id'], CanvasNode>();
  for (const node of graph.nodes) {
    if (!node.size) {
      throw new Error(`Node "${node.id}" must declare an explicit size for the SVG Renderer.`);
    }
    if (
      !Number.isFinite(node.size.width) ||
      !Number.isFinite(node.size.height) ||
      node.size.width <= 0 ||
      node.size.height <= 0
    ) {
      throw new Error(`Node "${node.id}" must declare a positive finite size for the SVG Renderer.`);
    }
    if (!Number.isFinite(node.position.x + node.size.width) || !Number.isFinite(node.position.y + node.size.height)) {
      throw new Error(`Node "${node.id}" bounds must remain finite for the SVG Renderer.`);
    }
    nodesById.set(node.id, node);
  }

  const groups = new Map<string, CanvasEdge['id'][]>();
  for (const edge of graph.edges) {
    const key = endpointPairKey(edge.source, edge.target);
    const group = groups.get(key);
    if (group) group.push(edge.id);
    else groups.set(key, [edge.id]);
  }
  const lanes = new Map<CanvasEdge['id'], Readonly<{ index: number; count: number }>>();
  for (const group of groups.values()) {
    group.forEach((id, index) => lanes.set(id, { index, count: group.length }));
  }

  for (const edge of graph.edges) {
    if (edge.source.nodeId === edge.target.nodeId) {
      throw new Error(`Edge "${edge.id}" cannot connect node "${edge.source.nodeId}" to itself.`);
    }
    const sourceNode = nodesById.get(edge.source.nodeId);
    const targetNode = nodesById.get(edge.target.nodeId);
    if (!sourceNode || !targetNode) {
      throw new Error(`Edge "${edge.id}" references a missing endpoint node.`);
    }

    const sourcePoint = resolveCompatibleEndpoint(edge.id, sourceNode, edge.source.portId, 'source');
    const targetPoint = resolveCompatibleEndpoint(edge.id, targetNode, edge.target.portId, 'target');
    const lane = lanes.get(edge.id)!;
    assertFiniteEdgeGeometry(edge, sourceNode, targetNode, sourcePoint, targetPoint, lane.index, lane.count);
  }
}

function endpointPairKey(source: EdgeEndpoint, target: EdgeEndpoint): string {
  const identity = (endpoint: EdgeEndpoint) => JSON.stringify([endpoint.nodeId, endpoint.portId ?? null]);
  const a = identity(source);
  const b = identity(target);
  return JSON.stringify(a < b ? [a, b] : [b, a]);
}

function assertFiniteEdgeGeometry(
  edge: CanvasEdge,
  sourceNode: CanvasNode,
  targetNode: CanvasNode,
  source: Readonly<{ x: number; y: number }>,
  target: Readonly<{ x: number; y: number }>,
  laneIndex: number,
  laneCount: number,
): void {
  const stub = 24;
  const path = edge.type === 'sequence' ? 'orthogonal' : 'bezier';
  const deltaX = target.x - source.x;
  const midpointX = source.x / 2 + target.x / 2;
  const top = Math.min(sourceNode.position.y, targetNode.position.y);
  const separateTurns = path === 'orthogonal' && laneCount > 1 && deltaX <= stub * 2;
  const laneY =
    deltaX >= stub * 2 && !separateTurns
      ? source.y / 2 + target.y / 2 + (laneIndex - (laneCount - 1) / 2) * 24
      : top - 32 - laneIndex * 24;

  const coordinates: number[] = [midpointX, laneY, target.x - 10, target.y - 5, target.y + 5];
  if (path === 'orthogonal') {
    const turn = separateTurns ? stub * (laneIndex + 1) : stub;
    coordinates.push(source.x + turn, target.x - turn);
  } else {
    const bend = Math.max(stub, Math.abs(target.x / 2 - source.x / 2));
    coordinates.push(bend, source.x + bend, target.x - bend, midpointX - bend / 2, midpointX + bend / 2);
  }

  if (!coordinates.every((value) => Number.isFinite(value))) {
    throw new Error(`Edge "${edge.id}" endpoint geometry must remain finite for the SVG Renderer.`);
  }
}

function resolveCompatibleEndpoint(
  edgeId: string,
  node: CanvasNode,
  portId: string | undefined,
  role: 'source' | 'target',
): Readonly<{ x: number; y: number }> {
  const size = node.size!;
  if (portId === undefined) {
    return {
      x: node.position.x + (role === 'source' ? size.width : 0),
      y: node.position.y + size.height / 2,
    };
  }
  const ports = defineExampleNodePorts(node);
  const matchingPort = ports.find((port) => port.id === portId && port.role === role);
  if (!matchingPort) {
    throw new Error(
      `Edge "${edgeId}" references unsupported ${role} port "${portId}" on "${node.type}" node "${node.id}".`,
    );
  }
  const rolePorts = ports.filter((port) => port.role === role);
  const index = rolePorts.findIndex((port) => port.id === portId);
  return {
    x: role === 'source' ? node.position.x + size.width : node.position.x,
    y: node.position.y + (size.height * (index + 1)) / (rolePorts.length + 1),
  };
}
