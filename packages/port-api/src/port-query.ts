import type { NodeId } from '@nodebraid/kernel';

import type { ConnectionTargetReference, NodePortSnapshot, PortDefinition, PortSnapshot } from './contracts';

const nodeIndexCache = new WeakMap<readonly NodePortSnapshot[], ReadonlyMap<NodeId, NodePortSnapshot>>();
const portIndexCache = new WeakMap<readonly PortDefinition[], ReadonlyMap<string, PortDefinition>>();

function getFrozenIndex<Entry extends object, Key extends string>(
  cache: WeakMap<readonly Entry[], ReadonlyMap<Key, Entry>>,
  items: readonly Entry[],
  keyName: keyof Entry,
): ReadonlyMap<Key, Entry> | undefined {
  const cached = cache.get(items);
  if (cached) return cached;
  if (!Array.isArray(items) || !Object.isFrozen(items)) return undefined;
  const index = new Map<Key, Entry>();
  for (let i = 0; i < items.length; i += 1) {
    const entryDescriptor = Object.getOwnPropertyDescriptor(items, i);
    if (!entryDescriptor || !('value' in entryDescriptor)) return undefined;
    const candidate = entryDescriptor.value as Entry | undefined;
    if (typeof candidate !== 'object' || candidate === null || !Object.isFrozen(candidate)) return undefined;
    const keyDescriptor = Object.getOwnPropertyDescriptor(candidate, keyName);
    if (!keyDescriptor || !('value' in keyDescriptor) || typeof keyDescriptor.value !== 'string') return undefined;
    const key = keyDescriptor.value as Key;
    if (!index.has(key)) index.set(key, candidate);
  }
  cache.set(items, index);
  return index;
}

export function getNodePortSnapshot(snapshot: PortSnapshot, nodeId: NodeId): NodePortSnapshot | undefined {
  const nodes = snapshot.nodes;
  const index = getFrozenIndex(nodeIndexCache, nodes, 'nodeId');
  if (index) return index.get(nodeId);
  return nodes.find((candidate) => candidate.nodeId === nodeId);
}

export function getPortDefinition(snapshot: PortSnapshot, nodeId: NodeId, portId: string): PortDefinition | undefined {
  const ports = getNodePortSnapshot(snapshot, nodeId)?.ports;
  if (!ports) return undefined;
  const index = getFrozenIndex(portIndexCache, ports, 'id');
  if (index) return index.get(portId);
  return ports.find((candidate) => candidate.id === portId);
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
