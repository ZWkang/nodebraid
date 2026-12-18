import type { NodeId } from '@nodebraid/kernel';

import type { ConnectionTargetReference, NodePortSnapshot, PortDefinition, PortSnapshot } from './contracts';

export function getNodePortSnapshot(snapshot: PortSnapshot, nodeId: NodeId): NodePortSnapshot | undefined {
  return snapshot.nodes.find((candidate) => candidate.nodeId === nodeId);
}

export function getPortDefinition(snapshot: PortSnapshot, nodeId: NodeId, portId: string): PortDefinition | undefined {
  return getNodePortSnapshot(snapshot, nodeId)?.ports.find((candidate) => candidate.id === portId);
}

export function hasPortDefinitions(snapshot: PortSnapshot, nodeId: NodeId): boolean {
  return (getNodePortSnapshot(snapshot, nodeId)?.ports.length ?? 0) > 0;
}

export function isConnectionTargetDefined(snapshot: PortSnapshot, target: ConnectionTargetReference): boolean {
  const { nodeId, portId, role } = target;
  if (role !== 'source' && role !== 'target') return false;
  if (portId === undefined) return !hasPortDefinitions(snapshot, nodeId);
  const definition = getPortDefinition(snapshot, nodeId, portId);
  return definition !== undefined && definition.role === role;
}
