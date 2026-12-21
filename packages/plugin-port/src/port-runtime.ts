import type { PluginDiagnostics } from '@nodebraid/diagnostics';
import type { CanvasNode, CanvasSnapshot, NodeId } from '@nodebraid/kernel';
import type {
  ConnectionTargetReference,
  NodePortSnapshot,
  PortDefinition,
  PortSide,
  PortSnapshot,
} from '@nodebraid/port-api';

import type { PortContribution, PortRegistration, PortService } from './contracts';
import { portDiagnosticEvents } from './diagnostic-events';
import { PortError } from './port-error';

interface ContributionEntry {
  readonly contribution: PortContribution;
  disposed: boolean;
}

interface SubscriberEntry {
  readonly listener: () => void;
  active: boolean;
  notifiedGeneration: number;
}

interface CachedPortSnapshot {
  readonly revision: number;
  readonly generation: number;
  readonly nodes: readonly CanvasNode[];
  readonly nodeIds: readonly NodeId[];
  readonly resolvedByIndex: readonly (NodePortSnapshot | null)[] | undefined;
  immutableDocument: CanvasSnapshot | undefined;
  readonly snapshot: PortSnapshot;
}

// Once a CanvasNode passes isImmutableCanvasNode (frozen plain-data object with frozen position/size
// and a valid non-empty string id), its own properties cannot mutate or become accessors.
const verifiedImmutableNodes = new WeakMap<CanvasNode, NodeId>();

export function createPortRuntime(diagnostics: PluginDiagnostics): {
  readonly service: PortService;
  readonly dispose: () => void;
} {
  const entries = new Map<string, ContributionEntry>();
  const subscribers = new Set<SubscriberEntry>();
  let pendingNotification = false;
  let notifying = false;
  let generation = 0;
  let cachedSnapshot: CachedPortSnapshot | undefined;
  let sortedContributions: readonly PortContribution[] | undefined;
  let nodePortCache = new WeakMap<CanvasNode, NodePortSnapshot | null>();
  let disposed = false;

  const resetGenerationCache = (): void => {
    cachedSnapshot = undefined;
    nodePortCache = new WeakMap<CanvasNode, NodePortSnapshot | null>();
  };

  const getSortedContributions = (): readonly PortContribution[] => {
    if (sortedContributions === undefined) {
      sortedContributions = Array.from(entries.values(), (entry) => entry.contribution).sort((left, right) =>
        compareIds(left.id, right.id),
      );
    }
    return sortedContributions;
  };

  const assertActive = (): void => {
    if (disposed) throw new PortError('SERVICE_DISPOSED', 'Port Service has been disposed.');
  };

  const notify = (): void => {
    pendingNotification = true;
    if (notifying) return;
    notifying = true;
    try {
      while (pendingNotification && !disposed) {
        pendingNotification = false;
        for (const subscriber of Array.from(subscribers)) {
          if (!subscriber.active || disposed) continue;
          if (subscriber.notifiedGeneration >= generation) continue;
          subscriber.notifiedGeneration = generation;
          try {
            subscriber.listener();
          } catch (error) {
            diagnostics.reportFault(error, { name: portDiagnosticEvents.subscriberFault });
          }
        }
      }
    } finally {
      pendingNotification = false;
      notifying = false;
    }
  };

  const service: PortService = Object.freeze({
    register(value: PortContribution): PortRegistration {
      assertActive();
      const contribution = acceptContribution(value);
      assertActive();
      if (entries.has(contribution.id)) {
        throw new PortError('CONTRIBUTION_ALREADY_REGISTERED', 'Port Contribution ID is already registered.', {
          contributionId: contribution.id,
        });
      }
      const entry: ContributionEntry = { contribution, disposed: false };
      entries.set(contribution.id, entry);
      sortedContributions = undefined;
      generation += 1;
      resetGenerationCache();
      notify();
      return Object.freeze({
        dispose(): void {
          if (entry.disposed) return;
          entry.disposed = true;
          if (entries.get(contribution.id) !== entry) return;
          entries.delete(contribution.id);
          sortedContributions = undefined;
          generation += 1;
          resetGenerationCache();
          if (!disposed) notify();
        },
      });
    },
    invalidate(): void {
      assertActive();
      generation += 1;
      resetGenerationCache();
      notify();
    },
    snapshot(document: CanvasSnapshot): PortSnapshot {
      assertActive();
      if (
        cachedSnapshot !== undefined &&
        cachedSnapshot.generation === generation &&
        cachedSnapshot.immutableDocument === document
      ) {
        return cachedSnapshot.snapshot;
      }
      const captured = captureCanvasSnapshot(document);
      if (!captured) {
        throw new PortError('INVALID_CONTRIBUTION', 'Port Snapshot requires a committed Canvas Snapshot.');
      }
      assertActive();
      const snapshotGeneration = generation;
      if (
        cachedSnapshot !== undefined &&
        cachedSnapshot.revision === captured.revision &&
        cachedSnapshot.generation === snapshotGeneration &&
        sameCapturedNodes(cachedSnapshot.nodes, cachedSnapshot.nodeIds, captured.nodes, captured.nodeIds)
      ) {
        if (cachedSnapshot.immutableDocument === undefined && isImmutableCanvasSnapshotShell(document, captured)) {
          cachedSnapshot.immutableDocument = document;
        }
        return cachedSnapshot.snapshot;
      }
      let allNodesImmutable = true;
      for (let i = 0; i < captured.unknownImmutableIndices.length; i += 1) {
        const index = captured.unknownImmutableIndices[i]!;
        const node = captured.nodes[index]!;
        if (isImmutableCanvasNode(node)) {
          verifiedImmutableNodes.set(node, captured.nodeIds[index]!);
        } else {
          allNodesImmutable = false;
        }
      }
      const nodes: NodePortSnapshot[] = [];
      const pendingNodeCache: Array<readonly [CanvasNode, NodePortSnapshot | null]> = [];
      let resolvedByIndex: (NodePortSnapshot | null)[] | undefined;
      if (entries.size > 0) {
        const contributions = getSortedContributions();
        const prev =
          cachedSnapshot !== undefined &&
          cachedSnapshot.generation === snapshotGeneration &&
          cachedSnapshot.resolvedByIndex !== undefined
            ? cachedSnapshot
            : undefined;
        const prevNodes = prev?.nodes;
        const prevResolved = prev?.resolvedByIndex;
        const prevLen = prevNodes?.length ?? 0;
        if (allNodesImmutable) resolvedByIndex = [];
        for (let index = 0; index < captured.nodes.length; index += 1) {
          const node = captured.nodes[index]!;
          if (index < prevLen && node === prevNodes![index]) {
            const reused = prevResolved![index]!;
            if (reused !== null) nodes.push(reused);
            if (resolvedByIndex !== undefined) resolvedByIndex.push(reused);
            continue;
          }
          const immutable = allNodesImmutable || verifiedImmutableNodes.has(node);
          if (immutable) {
            const cachedNodePorts = nodePortCache.get(node);
            if (cachedNodePorts !== undefined) {
              if (cachedNodePorts !== null) nodes.push(cachedNodePorts);
              if (resolvedByIndex !== undefined) resolvedByIndex.push(cachedNodePorts);
              continue;
            }
          }
          const nodeId = captured.nodeIds[index]!;
          const ports = resolveNodePorts(node, contributions);
          const nodeSnapshot = ports.length > 0 ? Object.freeze({ nodeId, ports }) : null;
          if (nodeSnapshot !== null) nodes.push(nodeSnapshot);
          if (resolvedByIndex !== undefined) resolvedByIndex.push(nodeSnapshot);
          if (immutable) {
            pendingNodeCache.push([node, nodeSnapshot]);
          }
        }
      }
      const resolved = Object.freeze({
        documentRevision: captured.revision,
        generation: snapshotGeneration,
        nodes: Object.freeze(nodes),
      });
      if (!disposed && generation === snapshotGeneration) {
        for (const [node, nodeSnapshot] of pendingNodeCache) {
          nodePortCache.set(node, nodeSnapshot);
        }
        if (allNodesImmutable) {
          cachedSnapshot = {
            revision: captured.revision,
            generation: snapshotGeneration,
            nodes: captured.nodes,
            nodeIds: captured.nodeIds,
            resolvedByIndex,
            immutableDocument: undefined,
            snapshot: resolved,
          };
        }
      }
      return resolved;
    },
    isConnectionTargetDefined(node: CanvasNode, target: ConnectionTargetReference): boolean {
      assertActive();
      if (
        typeof node !== 'object' ||
        node === null ||
        Array.isArray(node) ||
        typeof target !== 'object' ||
        target === null ||
        Array.isArray(target)
      ) {
        return false;
      }
      const targetNodeId = target.nodeId;
      const actualNodeId = node.id;
      assertActive();
      if (typeof targetNodeId !== 'string' || targetNodeId.length === 0 || actualNodeId !== targetNodeId) {
        return false;
      }
      const portId = target.portId;
      const role = target.role;
      assertActive();
      if (role !== 'source' && role !== 'target') return false;
      if (portId !== undefined && (typeof portId !== 'string' || portId.length === 0)) return false;
      const definitions = entries.size > 0 ? resolveNodePorts(node, getSortedContributions()) : [];
      if (portId === undefined) return definitions.length === 0;
      const definition = definitions.find((candidate) => candidate.id === portId);
      return definition !== undefined && definition.role === role;
    },
    subscribe(listener: () => void): () => void {
      assertActive();
      if (typeof listener !== 'function') {
        throw new PortError('INVALID_CONTRIBUTION', 'Port subscriber must be a function.');
      }
      const subscriber: SubscriberEntry = {
        listener,
        active: true,
        notifiedGeneration: generation,
      };
      subscribers.add(subscriber);
      return (): void => {
        if (!subscriber.active) return;
        subscriber.active = false;
        subscribers.delete(subscriber);
      };
    },
  });

  return {
    service,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const subscriber of subscribers) {
        subscriber.active = false;
      }
      subscribers.clear();
      entries.clear();
      sortedContributions = undefined;
      resetGenerationCache();
      generation += 1;
    },
  };
}

function acceptContribution(value: PortContribution): PortContribution {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new PortError('INVALID_CONTRIBUTION', 'Port Contribution is malformed.');
  }
  const id = value.id;
  if (typeof id !== 'string' || id.length === 0) {
    throw new PortError('INVALID_CONTRIBUTION', 'Port Contribution is malformed.');
  }
  const definePorts = value.definePorts;
  if (typeof definePorts !== 'function') {
    throw new PortError('INVALID_CONTRIBUTION', 'Port Contribution is malformed.');
  }
  for (const key of Reflect.ownKeys(value)) {
    if (key === 'id' || key === 'definePorts') continue;
    throw new PortError('INVALID_CONTRIBUTION', 'Port Contribution contains an unknown field.');
  }
  return Object.freeze({ id, definePorts });
}

function resolveNodePorts(node: CanvasNode, contributions: readonly PortContribution[]): readonly PortDefinition[] {
  const definitions = new Map<string, PortDefinition>();
  for (const contribution of contributions) {
    const received = contribution.definePorts(node);
    if (!Array.isArray(received)) {
      throw new PortError('INVALID_PORT_DEFINITION', 'Port Contribution must return an array.', {
        contributionId: contribution.id,
      });
    }
    const length = received.length;
    if (typeof length !== 'number' || !Number.isInteger(length) || length < 0 || length > 0xffff_ffff) {
      throw new PortError('INVALID_PORT_DEFINITION', 'Port Contribution must return a valid array.', {
        contributionId: contribution.id,
      });
    }
    for (let index = 0; index < length; index += 1) {
      if (!Object.hasOwn(received, index)) {
        throw new PortError('INVALID_PORT_DEFINITION', 'Port Definition is malformed.', {
          contributionId: contribution.id,
        });
      }
      const definition = acceptPortDefinition(received[index], contribution.id);
      if (definitions.has(definition.id)) {
        throw new PortError('PORT_ALREADY_DEFINED', 'Port ID is already defined for this Node.', {
          contributionId: contribution.id,
          portId: definition.id,
        });
      }
      definitions.set(definition.id, definition);
    }
  }
  return Object.freeze(Array.from(definitions.values()).sort(comparePortDefinitions));
}

function acceptPortDefinition(value: unknown, contributionId: string): PortDefinition {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new PortError('INVALID_PORT_DEFINITION', 'Port Definition is malformed.', { contributionId });
  }
  const id = Reflect.get(value, 'id');
  if (typeof id !== 'string' || id.length === 0) {
    throw new PortError('INVALID_PORT_DEFINITION', 'Port Definition is malformed.', { contributionId });
  }
  const role = Reflect.get(value, 'role');
  if (role !== 'source' && role !== 'target') {
    throw new PortError('INVALID_PORT_DEFINITION', 'Port Definition is malformed.', { contributionId });
  }
  const side = Reflect.get(value, 'side');
  if (side !== undefined && !isPortSide(side)) {
    throw new PortError('INVALID_PORT_DEFINITION', 'Port Definition side is invalid.', { contributionId });
  }
  const offset = Reflect.get(value, 'offset');
  if (offset !== undefined && (typeof offset !== 'number' || !Number.isFinite(offset) || offset < 0 || offset > 1)) {
    throw new PortError('INVALID_PORT_DEFINITION', 'Port Definition offset must be a finite number in [0, 1].', {
      contributionId,
    });
  }
  const order = Reflect.get(value, 'order');
  if (order !== undefined && (typeof order !== 'number' || !Number.isFinite(order))) {
    throw new PortError('INVALID_PORT_DEFINITION', 'Port Definition order must be a finite number.', {
      contributionId,
    });
  }
  const label = Reflect.get(value, 'label');
  if (label !== undefined && typeof label !== 'string') {
    throw new PortError('INVALID_PORT_DEFINITION', 'Port Definition label must be a string.', { contributionId });
  }
  for (const key of Reflect.ownKeys(value)) {
    if (key === 'id' || key === 'role' || key === 'side' || key === 'offset' || key === 'order' || key === 'label') {
      continue;
    }
    throw new PortError('INVALID_PORT_DEFINITION', 'Port Definition contains an unknown field.', {
      contributionId,
    });
  }
  return Object.freeze({
    id,
    role,
    ...(side === undefined ? {} : { side }),
    ...(offset === undefined ? {} : { offset: offset === 0 ? 0 : offset }),
    ...(order === undefined ? {} : { order: order === 0 ? 0 : order }),
    ...(label === undefined ? {} : { label }),
  });
}

interface CapturedCanvasSnapshot {
  readonly revision: number;
  readonly rawNodes: readonly CanvasNode[];
  readonly nodes: readonly CanvasNode[];
  readonly nodeIds: readonly NodeId[];
  readonly unknownImmutableIndices: readonly number[];
}

function captureCanvasSnapshot(value: CanvasSnapshot): CapturedCanvasSnapshot | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const revision = value.revision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) return null;
  const rawNodes = value.nodes;
  if (!Array.isArray(rawNodes)) return null;
  const rawEdges = value.edges;
  if (!Array.isArray(rawEdges)) return null;
  const nodeCount = rawNodes.length;
  if (typeof nodeCount !== 'number' || !Number.isInteger(nodeCount) || nodeCount < 0 || nodeCount > 0xffff_ffff) {
    return null;
  }
  const nodes: CanvasNode[] = [];
  const nodeIds: NodeId[] = [];
  const unknownImmutableIndices: number[] = [];
  let previousNodeId: NodeId | undefined;
  for (let index = 0; index < nodeCount; index += 1) {
    if (!Object.hasOwn(rawNodes, index)) return null;
    const node = rawNodes[index] as unknown;
    if (typeof node !== 'object' || node === null || Array.isArray(node)) return null;
    const knownId = verifiedImmutableNodes.get(node as CanvasNode);
    let id: NodeId;
    if (knownId !== undefined) {
      id = knownId;
    } else {
      const rawId = Reflect.get(node, 'id');
      if (typeof rawId !== 'string' || rawId.length === 0) return null;
      id = rawId as NodeId;
      unknownImmutableIndices.push(index);
    }
    if (previousNodeId !== undefined && compareIds(previousNodeId, id) >= 0) {
      return null;
    }
    previousNodeId = id;
    nodes.push(node as CanvasNode);
    nodeIds.push(id);
  }
  return {
    revision: revision === 0 ? 0 : revision,
    rawNodes,
    nodes,
    nodeIds,
    unknownImmutableIndices,
  };
}

function sameCapturedNodes(
  leftNodes: readonly CanvasNode[],
  leftIds: readonly NodeId[],
  rightNodes: readonly CanvasNode[],
  rightIds: readonly NodeId[],
): boolean {
  if (leftNodes.length !== rightNodes.length) return false;
  for (let index = 0; index < leftNodes.length; index += 1) {
    if (leftNodes[index] !== rightNodes[index] || leftIds[index] !== rightIds[index]) return false;
  }
  return true;
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && 'value' in descriptor;
}

function isFrozenPlainDataObject(value: unknown): value is object {
  if (typeof value !== 'object' || value === null || !Object.isFrozen(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  for (const key of Reflect.ownKeys(value)) {
    if (!hasOwnDataProperty(value, key)) return false;
  }
  return true;
}

function isImmutableCanvasNode(node: CanvasNode): boolean {
  if (!isFrozenPlainDataObject(node) || !hasOwnDataProperty(node, 'id')) return false;
  const position = Object.getOwnPropertyDescriptor(node, 'position')?.value;
  if (position !== undefined && !isFrozenPlainDataObject(position)) return false;
  const size = Object.getOwnPropertyDescriptor(node, 'size')?.value;
  if (size !== undefined && !isFrozenPlainDataObject(size)) return false;
  return true;
}

function isImmutableCanvasSnapshotShell(document: CanvasSnapshot, captured: CapturedCanvasSnapshot): boolean {
  if (
    !Object.isFrozen(document) ||
    !hasOwnDataProperty(document, 'revision') ||
    !hasOwnDataProperty(document, 'nodes') ||
    !hasOwnDataProperty(document, 'edges') ||
    !Object.isFrozen(captured.rawNodes)
  ) {
    return false;
  }
  for (let index = 0; index < captured.nodes.length; index += 1) {
    if (!hasOwnDataProperty(captured.rawNodes, index)) return false;
  }
  return true;
}

function isPortSide(value: unknown): value is PortSide {
  return value === 'top' || value === 'right' || value === 'bottom' || value === 'left';
}

function comparePortDefinitions(left: PortDefinition, right: PortDefinition): number {
  const leftHasOrder = left.order !== undefined;
  const rightHasOrder = right.order !== undefined;
  if (leftHasOrder !== rightHasOrder) return leftHasOrder ? -1 : 1;
  if (leftHasOrder && rightHasOrder && left.order! !== right.order!) {
    return left.order! < right.order! ? -1 : 1;
  }
  return compareIds(left.id, right.id);
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
