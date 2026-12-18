import type { PluginDiagnostics } from '@nodebraid/diagnostics';
import type { CanvasNode, CanvasSnapshot, NodeId } from '@nodebraid/kernel';
import type { ConnectionTargetReference, NodePortSnapshot, PortDefinition, PortSnapshot } from '@nodebraid/port-api';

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

export function createPortRuntime(diagnostics: PluginDiagnostics): {
  readonly service: PortService;
  readonly dispose: () => void;
} {
  const entries = new Map<string, ContributionEntry>();
  const subscribers = new Set<SubscriberEntry>();
  let pendingNotification = false;
  let notifying = false;
  let generation = 0;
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
      notify();
      return Object.freeze({
        dispose(): void {
          if (entry.disposed) return;
          entry.disposed = true;
          if (entries.get(contribution.id) !== entry) return;
          entries.delete(contribution.id);
          generation += 1;
          if (!disposed) notify();
        },
      });
    },
    snapshot(document: CanvasSnapshot): PortSnapshot {
      assertActive();
      const captured = captureCanvasSnapshot(document);
      if (!captured) {
        throw new PortError('INVALID_CONTRIBUTION', 'Port Snapshot requires a committed Canvas Snapshot.');
      }
      assertActive();
      const snapshotGeneration = generation;
      const contributions = Array.from(entries.values(), (entry) => entry.contribution).sort((left, right) =>
        compareIds(left.id, right.id),
      );
      const nodes: NodePortSnapshot[] = [];
      for (const { nodeId, node } of captured.nodes) {
        const ports = resolveNodePorts(node, contributions);
        if (ports.length > 0) nodes.push(Object.freeze({ nodeId, ports }));
      }
      return Object.freeze({
        documentRevision: captured.revision,
        generation: snapshotGeneration,
        nodes: Object.freeze(nodes),
      });
    },
    isConnectionTargetDefined(node: CanvasNode, target: ConnectionTargetReference): boolean {
      assertActive();
      const targetNodeId = target.nodeId;
      const actualNodeId = node.id;
      assertActive();
      if (actualNodeId !== targetNodeId) return false;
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
    for (const value of received) {
      const definition = acceptPortDefinition(value, contribution.id);
      if (definitions.has(definition.id)) {
        throw new PortError('PORT_ALREADY_DEFINED', 'Port ID is already defined for this Node.', {
          contributionId: contribution.id,
          portId: definition.id,
        });
      }
      definitions.set(definition.id, definition);
    }
  }
  return Object.freeze(Array.from(definitions.values()).sort((left, right) => compareIds(left.id, right.id)));
}

function acceptPortDefinition(value: unknown, contributionId: string): PortDefinition {
  if (typeof value !== 'object' || value === null) {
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
  for (const key of Reflect.ownKeys(value)) {
    if (key === 'id' || key === 'role') continue;
    throw new PortError('INVALID_PORT_DEFINITION', 'Port Definition contains an unknown field.', {
      contributionId,
    });
  }
  return Object.freeze({ id, role });
}

interface CapturedCanvasNode {
  readonly nodeId: NodeId;
  readonly node: CanvasNode;
}

interface CapturedCanvasSnapshot {
  readonly revision: number;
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
    nodes,
  };
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
