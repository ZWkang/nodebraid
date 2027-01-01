import type { PluginDiagnostics } from '@nodebraid/diagnostics';
import type { CanvasNode, CanvasSnapshot, NodeId } from '@nodebraid/kernel';
import { getTrustedKernelSnapshotStep, isTrustedKernelSnapshot } from '@nodebraid/kernel/internal';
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
  readonly immutableRawNodes: readonly CanvasNode[] | undefined;
  immutableDocument: CanvasSnapshot | undefined;
  readonly snapshot: PortSnapshot;
}

interface ImmutableNodesReuseCache {
  readonly generation: number;
  readonly rawNodes: readonly CanvasNode[];
  readonly snapshotNodes: readonly NodePortSnapshot[];
}

interface IncrementalPortProjection {
  readonly generation: number;
  document: CanvasSnapshot;
  revision: number;
  readonly portsByNodeId: Map<NodeId, NodePortSnapshot>;
  snapshot: PortSnapshot;
}

interface PortNodeDelta {
  readonly nodeId: NodeId;
  readonly next: NodePortSnapshot | null;
}

const EMPTY_PORT_NODES: readonly NodePortSnapshot[] = Object.freeze([]);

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
  let immutableNodesReuse: ImmutableNodesReuseCache | undefined;
  let incrementalProjection: IncrementalPortProjection | undefined;
  let sortedContributions: readonly PortContribution[] | undefined;
  let nodePortCache = new WeakMap<CanvasNode, NodePortSnapshot | null>();
  let disposed = false;

  const resetGenerationCache = (): void => {
    cachedSnapshot = undefined;
    immutableNodesReuse = undefined;
    incrementalProjection = undefined;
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

  const resolveTrustedKernelSnapshot = (document: CanvasSnapshot): PortSnapshot => {
    const snapshotGeneration = generation;
    const generationNodePortCache = nodePortCache;
    const revision = document.revision;
    const projection = incrementalProjection;

    const step =
      projection !== undefined && projection.generation === snapshotGeneration
        ? getTrustedKernelSnapshotStep(projection.document, document)
        : undefined;

    if (step !== undefined && projection !== undefined) {
      if (entries.size === 0 || step.nodeChangesEmpty) {
        const nextNodes = projection.snapshot.nodes;
        const resolved = Object.freeze({
          documentRevision: revision,
          generation: snapshotGeneration,
          nodes: nextNodes,
        });
        projection.document = document;
        projection.revision = revision;
        projection.snapshot = resolved;
        immutableNodesReuse = {
          generation: snapshotGeneration,
          rawNodes: document.nodes,
          snapshotNodes: nextNodes,
        };
        return resolved;
      }

      const beforeDocument = projection.document;
      const contributions = getSortedContributions();
      const changedEntries: PortNodeDelta[] = [];
      const pendingNodeCache: Array<readonly [CanvasNode, NodePortSnapshot | null]> = [];
      const nodeDeltas = step.nodeDeltas;

      for (let index = 0; index < nodeDeltas.length; index += 1) {
        const delta = nodeDeltas[index]!;
        const prevNodePorts = projection.portsByNodeId.get(delta.id) ?? null;
        if (delta.after === null) {
          if (prevNodePorts !== null) {
            changedEntries.push({ nodeId: delta.id, next: null });
          }
          continue;
        }
        const afterNode = delta.after;
        let nextNodePorts = generationNodePortCache.get(afterNode);
        if (nextNodePorts === undefined) {
          const ports = resolveNodePorts(afterNode, contributions);
          nextNodePorts = ports.length > 0 ? Object.freeze({ nodeId: delta.id, ports }) : null;
          pendingNodeCache.push([afterNode, nextNodePorts]);
        }
        if (!nodePortSnapshotsEqual(prevNodePorts, nextNodePorts)) {
          changedEntries.push({ nodeId: delta.id, next: nextNodePorts });
        }
      }

      const nextNodes =
        changedEntries.length === 0
          ? projection.snapshot.nodes
          : applyPortSnapshotNodeChanges(projection.snapshot.nodes, changedEntries);
      const resolved = Object.freeze({
        documentRevision: revision,
        generation: snapshotGeneration,
        nodes: nextNodes,
      });

      if (
        !disposed &&
        generation === snapshotGeneration &&
        incrementalProjection === projection &&
        projection.document === beforeDocument
      ) {
        for (const [node, nodeSnapshot] of pendingNodeCache) {
          generationNodePortCache.set(node, nodeSnapshot);
        }
        for (let index = 0; index < changedEntries.length; index += 1) {
          const entry = changedEntries[index]!;
          if (entry.next === null) {
            projection.portsByNodeId.delete(entry.nodeId);
          } else {
            projection.portsByNodeId.set(entry.nodeId, entry.next);
          }
        }
        projection.document = document;
        projection.revision = revision;
        projection.snapshot = resolved;
        immutableNodesReuse = {
          generation: snapshotGeneration,
          rawNodes: document.nodes,
          snapshotNodes: nextNodes,
        };
      }
      return resolved;
    }

    if (
      immutableNodesReuse !== undefined &&
      immutableNodesReuse.generation === snapshotGeneration &&
      immutableNodesReuse.rawNodes === document.nodes
    ) {
      const reusedNodes = immutableNodesReuse.snapshotNodes;
      const resolved = Object.freeze({
        documentRevision: revision,
        generation: snapshotGeneration,
        nodes: reusedNodes,
      });
      const portsByNodeId =
        projection !== undefined &&
        projection.generation === snapshotGeneration &&
        projection.snapshot.nodes === reusedNodes
          ? projection.portsByNodeId
          : buildPortsByNodeId(reusedNodes);
      incrementalProjection = {
        generation: snapshotGeneration,
        document,
        revision,
        portsByNodeId,
        snapshot: resolved,
      };
      return resolved;
    }

    const rawNodes = document.nodes;
    const nodes: NodePortSnapshot[] = [];
    const portsByNodeId = new Map<NodeId, NodePortSnapshot>();
    const pendingNodeCache: Array<readonly [CanvasNode, NodePortSnapshot | null]> = [];
    if (entries.size > 0) {
      const contributions = getSortedContributions();
      for (let index = 0; index < rawNodes.length; index += 1) {
        const node = rawNodes[index]!;
        let nodeSnapshot = generationNodePortCache.get(node);
        if (nodeSnapshot === undefined) {
          const ports = resolveNodePorts(node, contributions);
          nodeSnapshot = ports.length > 0 ? Object.freeze({ nodeId: node.id, ports }) : null;
          pendingNodeCache.push([node, nodeSnapshot]);
        }
        if (nodeSnapshot !== null) {
          nodes.push(nodeSnapshot);
          portsByNodeId.set(node.id, nodeSnapshot);
        }
      }
    }
    const frozenNodes = nodes.length === 0 ? EMPTY_PORT_NODES : Object.freeze(nodes);
    const resolved = Object.freeze({
      documentRevision: revision,
      generation: snapshotGeneration,
      nodes: frozenNodes,
    });
    if (!disposed && generation === snapshotGeneration) {
      for (const [node, nodeSnapshot] of pendingNodeCache) {
        generationNodePortCache.set(node, nodeSnapshot);
      }
      incrementalProjection = {
        generation: snapshotGeneration,
        document,
        revision,
        portsByNodeId,
        snapshot: resolved,
      };
      immutableNodesReuse = {
        generation: snapshotGeneration,
        rawNodes,
        snapshotNodes: frozenNodes,
      };
    }
    return resolved;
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
        incrementalProjection !== undefined &&
        incrementalProjection.generation === generation &&
        incrementalProjection.document === document
      ) {
        return incrementalProjection.snapshot;
      }
      if (
        cachedSnapshot !== undefined &&
        cachedSnapshot.generation === generation &&
        cachedSnapshot.immutableDocument === document
      ) {
        return cachedSnapshot.snapshot;
      }

      if (typeof document === 'object' && document !== null && isTrustedKernelSnapshot(document)) {
        return resolveTrustedKernelSnapshot(document);
      }

      const shell = captureCanvasSnapshotShell(document);
      if (!shell) {
        throw new PortError('INVALID_CONTRIBUTION', 'Port Snapshot requires a committed Canvas Snapshot.');
      }
      assertActive();
      const snapshotGeneration = generation;
      if (
        immutableNodesReuse !== undefined &&
        immutableNodesReuse.generation === snapshotGeneration &&
        immutableNodesReuse.rawNodes === shell.rawNodes
      ) {
        if (
          cachedSnapshot !== undefined &&
          cachedSnapshot.revision === shell.revision &&
          cachedSnapshot.generation === snapshotGeneration &&
          cachedSnapshot.immutableRawNodes === shell.rawNodes
        ) {
          if (cachedSnapshot.immutableDocument === undefined && shell.shellImmutableBeforeRead) {
            cachedSnapshot.immutableDocument = document;
          }
          return cachedSnapshot.snapshot;
        }
        const resolved = Object.freeze({
          documentRevision: shell.revision,
          generation: snapshotGeneration,
          nodes: immutableNodesReuse.snapshotNodes,
        });
        if (!disposed && generation === snapshotGeneration) {
          const sameRawNodes = cachedSnapshot?.immutableRawNodes === shell.rawNodes;
          cachedSnapshot = {
            revision: shell.revision,
            generation: snapshotGeneration,
            nodes: sameRawNodes ? cachedSnapshot!.nodes : shell.rawNodes,
            nodeIds: sameRawNodes ? cachedSnapshot!.nodeIds : shell.rawNodes.map((node) => node.id),
            resolvedByIndex: sameRawNodes ? cachedSnapshot!.resolvedByIndex : undefined,
            immutableRawNodes: shell.rawNodes,
            immutableDocument: shell.shellImmutableBeforeRead ? document : undefined,
            snapshot: resolved,
          };
        }
        return resolved;
      }

      const captured = captureCanvasSnapshotNodes(shell);
      if (!captured) {
        throw new PortError('INVALID_CONTRIBUTION', 'Port Snapshot requires a committed Canvas Snapshot.');
      }
      assertActive();
      const postCaptureGeneration = generation;
      const generationNodePortCache = nodePortCache;
      if (
        cachedSnapshot !== undefined &&
        cachedSnapshot.revision === captured.revision &&
        cachedSnapshot.generation === postCaptureGeneration &&
        sameCapturedNodes(cachedSnapshot.nodes, cachedSnapshot.nodeIds, captured.nodes, captured.nodeIds)
      ) {
        if (
          cachedSnapshot.immutableDocument === undefined &&
          captured.shellImmutableBeforeRead &&
          captured.rawNodesImmutableBeforeRead
        ) {
          cachedSnapshot.immutableDocument = document;
        }
        return cachedSnapshot.snapshot;
      }
      const allNodesImmutable = captured.allNodesImmutableBeforeRead;
      const nodes: NodePortSnapshot[] = [];
      const pendingNodeCache: Array<readonly [CanvasNode, NodePortSnapshot | null]> = [];
      let resolvedByIndex: (NodePortSnapshot | null)[] | undefined;
      if (entries.size > 0) {
        const contributions = getSortedContributions();
        const prev =
          cachedSnapshot !== undefined &&
          cachedSnapshot.generation === postCaptureGeneration &&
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
            const cachedNodePorts = generationNodePortCache.get(node);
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
      const frozenNodes = nodes.length === 0 ? EMPTY_PORT_NODES : Object.freeze(nodes);
      const resolved = Object.freeze({
        documentRevision: captured.revision,
        generation: postCaptureGeneration,
        nodes: frozenNodes,
      });
      if (!disposed && generation === postCaptureGeneration) {
        for (const [node, nodeSnapshot] of pendingNodeCache) {
          generationNodePortCache.set(node, nodeSnapshot);
        }
        if (allNodesImmutable) {
          const immutableRawNodes = captured.rawNodesImmutableBeforeRead ? captured.rawNodes : undefined;
          if (immutableRawNodes !== undefined) {
            immutableNodesReuse = {
              generation: postCaptureGeneration,
              rawNodes: immutableRawNodes,
              snapshotNodes: frozenNodes,
            };
          }
          cachedSnapshot = {
            revision: captured.revision,
            generation: postCaptureGeneration,
            nodes: captured.nodes,
            nodeIds: captured.nodeIds,
            resolvedByIndex,
            immutableRawNodes,
            immutableDocument:
              immutableRawNodes !== undefined && captured.shellImmutableBeforeRead ? document : undefined,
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

interface CapturedCanvasSnapshotShell {
  readonly revision: number;
  readonly rawNodes: readonly CanvasNode[];
  readonly shellImmutableBeforeRead: boolean;
}

interface CapturedCanvasSnapshot {
  readonly revision: number;
  readonly rawNodes: readonly CanvasNode[];
  readonly nodes: readonly CanvasNode[];
  readonly nodeIds: readonly NodeId[];
  readonly shellImmutableBeforeRead: boolean;
  readonly rawNodesImmutableBeforeRead: boolean;
  readonly allNodesImmutableBeforeRead: boolean;
}

function captureCanvasSnapshotShell(value: CanvasSnapshot): CapturedCanvasSnapshotShell | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const shellImmutableBeforeRead = isImmutableCanvasSnapshotShellOnly(value);
  const revision = value.revision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) return null;
  const rawNodes = value.nodes;
  if (!Array.isArray(rawNodes)) return null;
  const rawEdges = value.edges;
  if (!Array.isArray(rawEdges)) return null;
  return {
    revision: revision === 0 ? 0 : revision,
    rawNodes,
    shellImmutableBeforeRead,
  };
}

function captureCanvasSnapshotNodes(shell: CapturedCanvasSnapshotShell): CapturedCanvasSnapshot | null {
  const { revision, rawNodes, shellImmutableBeforeRead } = shell;
  const rawNodesFrozenBeforeRead = Object.isFrozen(rawNodes);
  let rawNodesAllDataBeforeRead = rawNodesFrozenBeforeRead;
  let allNodesImmutableBeforeRead = true;
  const nodeCount = rawNodes.length;
  if (typeof nodeCount !== 'number' || !Number.isInteger(nodeCount) || nodeCount < 0 || nodeCount > 0xffff_ffff) {
    return null;
  }
  const nodes: CanvasNode[] = [];
  const nodeIds: NodeId[] = [];
  let previousNodeId: NodeId | undefined;
  for (let index = 0; index < nodeCount; index += 1) {
    let node: unknown;
    if (rawNodesFrozenBeforeRead) {
      const descriptor = Object.getOwnPropertyDescriptor(rawNodes, index);
      if (descriptor === undefined) return null;
      if ('value' in descriptor) {
        node = descriptor.value;
      } else {
        rawNodesAllDataBeforeRead = false;
        node = rawNodes[index];
      }
    } else {
      if (!Object.hasOwn(rawNodes, index)) return null;
      node = rawNodes[index];
    }
    if (typeof node !== 'object' || node === null || Array.isArray(node)) return null;
    const knownId = verifiedImmutableNodes.get(node as CanvasNode);
    let id: NodeId;
    if (knownId !== undefined) {
      id = knownId;
    } else {
      const nodeImmutableBeforeRead = isImmutableCanvasNode(node as CanvasNode);
      const rawId = Reflect.get(node, 'id');
      if (typeof rawId !== 'string' || rawId.length === 0) return null;
      id = rawId as NodeId;
      if (nodeImmutableBeforeRead) {
        verifiedImmutableNodes.set(node as CanvasNode, id);
      } else {
        allNodesImmutableBeforeRead = false;
      }
    }
    if (previousNodeId !== undefined && compareIds(previousNodeId, id) >= 0) {
      return null;
    }
    previousNodeId = id;
    nodes.push(node as CanvasNode);
    nodeIds.push(id);
  }
  return {
    revision,
    rawNodes,
    nodes,
    nodeIds,
    shellImmutableBeforeRead,
    rawNodesImmutableBeforeRead: rawNodesAllDataBeforeRead,
    allNodesImmutableBeforeRead,
  };
}

function buildPortsByNodeId(nodes: readonly NodePortSnapshot[]): Map<NodeId, NodePortSnapshot> {
  const map = new Map<NodeId, NodePortSnapshot>();
  for (let index = 0; index < nodes.length; index += 1) {
    const entry = nodes[index]!;
    map.set(entry.nodeId, entry);
  }
  return map;
}

function nodePortSnapshotsEqual(left: NodePortSnapshot | null, right: NodePortSnapshot | null): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  if (left.nodeId !== right.nodeId) return false;
  const leftPorts = left.ports;
  const rightPorts = right.ports;
  if (leftPorts === rightPorts) return true;
  if (leftPorts.length !== rightPorts.length) return false;
  for (let index = 0; index < leftPorts.length; index += 1) {
    const leftPort = leftPorts[index]!;
    const rightPort = rightPorts[index]!;
    if (
      leftPort.id !== rightPort.id ||
      leftPort.role !== rightPort.role ||
      leftPort.side !== rightPort.side ||
      !Object.is(leftPort.offset, rightPort.offset) ||
      !Object.is(leftPort.order, rightPort.order) ||
      leftPort.label !== rightPort.label
    ) {
      return false;
    }
  }
  return true;
}

function findPortSnapshotIndex(nodes: readonly NodePortSnapshot[], nodeId: NodeId): number {
  let low = 0;
  let high = nodes.length - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const midId = nodes[mid]!.nodeId;
    if (midId === nodeId) return mid;
    if (midId < nodeId) low = mid + 1;
    else high = mid - 1;
  }
  return ~low;
}

function applyPortSnapshotNodeChanges(
  previousNodes: readonly NodePortSnapshot[],
  changes: readonly PortNodeDelta[],
): readonly NodePortSnapshot[] {
  if (changes.length === 1) {
    const change = changes[0]!;
    const found = findPortSnapshotIndex(previousNodes, change.nodeId);
    if (found >= 0) {
      if (change.next !== null) {
        const nextNodes = previousNodes.slice();
        nextNodes[found] = change.next;
        return Object.freeze(nextNodes);
      }
      if (previousNodes.length === 1) return EMPTY_PORT_NODES;
      const nextNodes = previousNodes.slice(0, found);
      for (let index = found + 1; index < previousNodes.length; index += 1) {
        nextNodes.push(previousNodes[index]!);
      }
      return Object.freeze(nextNodes);
    }
    if (change.next === null) return previousNodes;
    const insertAt = ~found;
    const nextNodes = previousNodes.slice(0, insertAt);
    nextNodes.push(change.next);
    for (let index = insertAt; index < previousNodes.length; index += 1) {
      nextNodes.push(previousNodes[index]!);
    }
    return Object.freeze(nextNodes);
  }

  const nextNodes: NodePortSnapshot[] = [];
  let prevIndex = 0;
  let changeIndex = 0;
  while (prevIndex < previousNodes.length && changeIndex < changes.length) {
    const prevEntry = previousNodes[prevIndex]!;
    const change = changes[changeIndex]!;
    const order = compareIds(prevEntry.nodeId, change.nodeId);
    if (order < 0) {
      nextNodes.push(prevEntry);
      prevIndex += 1;
    } else if (order === 0) {
      if (change.next !== null) nextNodes.push(change.next);
      prevIndex += 1;
      changeIndex += 1;
    } else {
      if (change.next !== null) nextNodes.push(change.next);
      changeIndex += 1;
    }
  }
  while (prevIndex < previousNodes.length) {
    nextNodes.push(previousNodes[prevIndex]!);
    prevIndex += 1;
  }
  while (changeIndex < changes.length) {
    const change = changes[changeIndex]!;
    if (change.next !== null) nextNodes.push(change.next);
    changeIndex += 1;
  }
  return nextNodes.length === 0 ? EMPTY_PORT_NODES : Object.freeze(nextNodes);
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

function isImmutableCanvasSnapshotShellOnly(document: CanvasSnapshot): boolean {
  return (
    Object.isFrozen(document) &&
    hasOwnDataProperty(document, 'revision') &&
    hasOwnDataProperty(document, 'nodes') &&
    hasOwnDataProperty(document, 'edges')
  );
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
