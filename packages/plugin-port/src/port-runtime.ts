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
  readonly nodes: readonly CapturedCanvasNode[];
  readonly immutableDocument?: CanvasSnapshot;
  readonly snapshot: PortSnapshot;
}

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
  let disposed = false;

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
      generation += 1;
      cachedSnapshot = undefined;
      notify();
      return Object.freeze({
        dispose(): void {
          if (entry.disposed) return;
          entry.disposed = true;
          if (entries.get(contribution.id) !== entry) return;
          entries.delete(contribution.id);
          generation += 1;
          cachedSnapshot = undefined;
          if (!disposed) notify();
        },
      });
    },
    invalidate(): void {
      assertActive();
      generation += 1;
      cachedSnapshot = undefined;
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
        sameCapturedNodes(cachedSnapshot.nodes, captured.nodes)
      ) {
        return cachedSnapshot.snapshot;
      }
      const allNodesImmutable = captured.nodes.every(({ node }) => isImmutableCanvasNode(node));
      const contributions = Array.from(entries.values(), (entry) => entry.contribution).sort((left, right) =>
        compareIds(left.id, right.id),
      );
      const nodes: NodePortSnapshot[] = [];
      for (const { nodeId, node } of captured.nodes) {
        const ports = resolveNodePorts(node, contributions);
        if (ports.length > 0) nodes.push(Object.freeze({ nodeId, ports }));
      }
      const resolved = Object.freeze({
        documentRevision: captured.revision,
        generation: snapshotGeneration,
        nodes: Object.freeze(nodes),
      });
      if (!disposed && generation === snapshotGeneration && allNodesImmutable) {
        cachedSnapshot = {
          revision: captured.revision,
          generation: snapshotGeneration,
          nodes: captured.nodes,
          immutableDocument: isImmutableCanvasSnapshotShell(document, captured) ? document : undefined,
          snapshot: resolved,
        };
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
      const contributions = Array.from(entries.values(), (entry) => entry.contribution).sort((left, right) =>
        compareIds(left.id, right.id),
      );
      const definitions = resolveNodePorts(node, contributions);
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
      cachedSnapshot = undefined;
      generation += 1;
    },
  };
}

function acceptContribution(value: PortContribution): PortContribution {
  if (typeof value !== 'object' || value === null) {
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

interface CapturedCanvasNode {
  readonly nodeId: NodeId;
  readonly node: CanvasNode;
}

interface CapturedCanvasSnapshot {
  readonly revision: number;
  readonly rawNodes: readonly CanvasNode[];
  readonly nodes: readonly CapturedCanvasNode[];
}

function captureCanvasSnapshot(value: CanvasSnapshot): CapturedCanvasSnapshot | null {
  if (typeof value !== 'object' || value === null) return null;
  const revision = value.revision;
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) return null;
  const rawNodes = value.nodes;
  if (!Array.isArray(rawNodes)) return null;
  const rawEdges = value.edges;
  if (!Array.isArray(rawEdges)) return null;
  const nodeCount = rawNodes.length;
  if (typeof nodeCount !== 'number' || !Number.isInteger(nodeCount) || nodeCount < 0 || nodeCount > 0xffff_ffff) {
    return null;
  }
  const nodes: CapturedCanvasNode[] = [];
  for (let index = 0; index < nodeCount; index += 1) {
    if (!Object.hasOwn(rawNodes, index)) return null;
    const node = rawNodes[index] as unknown;
    if (typeof node !== 'object' || node === null) return null;
    const id = Reflect.get(node, 'id');
    if (typeof id !== 'string' || id.length === 0) return null;
    nodes.push({ nodeId: id as NodeId, node: node as CanvasNode });
  }
  return {
    revision: revision === 0 ? 0 : revision,
    rawNodes,
    nodes,
  };
}

function sameCapturedNodes(left: readonly CapturedCanvasNode[], right: readonly CapturedCanvasNode[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (a.nodeId !== b.nodeId || a.node !== b.node) return false;
  }
  return true;
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && 'value' in descriptor;
}

function isFrozenPlainDataObject(value: unknown): value is object {
  if (typeof value !== 'object' || value === null || !Object.isFrozen(value)) return false;
  for (const key of Reflect.ownKeys(value)) {
    if (!hasOwnDataProperty(value, key)) return false;
  }
  return true;
}

function isImmutableCanvasNode(node: CanvasNode): boolean {
  if (!isFrozenPlainDataObject(node)) return false;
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
