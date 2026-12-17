import type { CanvasEdge, CanvasNode, PortDefinition } from '@nodebraid/core';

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
    if (!Number.isFinite(node.position.x + node.size.width) || !Number.isFinite(node.position.y + node.size.height)) {
      throw new Error(`Node "${node.id}" bounds must remain finite for the SVG Renderer.`);
    }
    nodesById.set(node.id, node);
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
    if (
      !Number.isFinite(targetPoint.x - sourcePoint.x) ||
      !Number.isFinite(targetPoint.y - sourcePoint.y) ||
      !Number.isFinite((sourcePoint.x + targetPoint.x) / 2) ||
      !Number.isFinite((sourcePoint.y + targetPoint.y) / 2)
    ) {
      throw new Error(`Edge "${edge.id}" endpoint geometry must remain finite for the SVG Renderer.`);
    }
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
  if (size.width <= 0 || size.height <= 0) {
    throw new Error(
      `Edge "${edgeId}" references ${role} port "${portId}" on node "${node.id}", which requires a positive size.`,
    );
  }
  const rolePorts = ports.filter((port) => port.role === role);
  const index = rolePorts.findIndex((port) => port.id === portId);
  return {
    x: role === 'source' ? node.position.x + size.width : node.position.x,
    y: node.position.y + (size.height * (index + 1)) / (rolePorts.length + 1),
  };
}
