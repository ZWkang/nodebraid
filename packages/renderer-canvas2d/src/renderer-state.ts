import type {
  CanvasEdge,
  CanvasNode,
  CanvasSnapshot,
  EdgeEndpoint,
  EdgeId,
  GraphChange,
  NodeId,
  Point,
  Size,
} from '@nodebraid/kernel';
import { isTrustedKernelCommit, isTrustedKernelSnapshot } from '@nodebraid/kernel/internal';
import type { NodePortSnapshot, PortDefinition, PortSide, PortSnapshot } from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';
import { showsEdgeEndpoints, showsEdgeWaypoints, showsResizeHandles } from '@nodebraid/renderer-api/internal';
import type { SessionSnapshot } from '@nodebraid/session-api';

export { showsEdgeEndpoints, showsEdgeWaypoints, showsResizeHandles };

/** @internal */
export interface ReadonlyEntityLookup<Key, Value> {
  get(key: Key): Value | undefined;
  has(key: Key): boolean;
}

/** @internal */
export interface AcceptedImmutableBaseline {
  readonly rawSnapshot: CanvasSnapshot;
  readonly snapshot: CanvasSnapshot;
  readonly nodesById: ReadonlyMap<NodeId, CanvasNode>;
  readonly edgesById: ReadonlyMap<EdgeId, CanvasEdge>;
  readonly hasAnyParent: boolean;
}

/** @internal */
export interface CapturedCanvasCommit {
  readonly before: CanvasSnapshot;
  readonly after: CanvasSnapshot;
  readonly changeSet: Readonly<{
    readonly beforeRevision: number;
    readonly revision: number;
    readonly changes: readonly GraphChange[];
  }>;
}

/** @internal */
export type AcceptedRendererDocumentUpdate =
  | Readonly<{
      readonly type: 'reset';
      readonly snapshot: CanvasSnapshot;
      readonly immutableRawSnapshot: CanvasSnapshot | undefined;
      readonly hasAnyParent: boolean;
    }>
  | Readonly<{
      readonly type: 'commit';
      readonly commit: CapturedCanvasCommit;
      readonly immutableRawAfterSnapshot: CanvasSnapshot | undefined;
      readonly hasAnyParent: boolean;
    }>;

// Verified frozen plain-data entities cannot mutate or acquire accessors after validation.
const verifiedImmutableNodes = new WeakMap<CanvasNode, CanvasNode>();
const verifiedImmutableEdges = new WeakMap<CanvasEdge, CanvasEdge>();
const verifiedImmutableNodePorts = new WeakMap<NodePortSnapshot, NodePortSnapshot>();
const verifiedImmutablePortNodeArrays = new WeakMap<readonly NodePortSnapshot[], readonly NodePortSnapshot[]>();

/** @internal */
export function captureIndexedArray<Output>(
  value: readonly unknown[],
  captureItem: (item: unknown, index: number) => Output,
  onInvalidLength: () => never,
  onMissingItem: (index: number) => never = onInvalidLength,
): Output[] {
  const length: unknown = value.length;
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0 || length > 0xffff_ffff) {
    onInvalidLength();
  }
  const captured: Output[] = [];
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(value, index)) onMissingItem(index);
    captured.push(captureItem(value[index], index));
  }
  return captured;
}

/** @internal */
export function acceptRendererDocumentUpdate(
  value: unknown,
  acceptedBaseline?: AcceptedImmutableBaseline,
): AcceptedRendererDocumentUpdate {
  if (!isRecord(value)) {
    throw new RendererError('INVALID_DOCUMENT_UPDATE', 'Canvas 2D Renderer Document Update is invalid.', {
      issue: 'INVALID_DOCUMENT_UPDATE',
    });
  }
  const type = value.type;
  if (type === 'reset') {
    const captured = captureCanvasView(value.view);
    return {
      type: 'reset',
      snapshot: captured.snapshot,
      immutableRawSnapshot: captured.immutableRawSnapshot,
      hasAnyParent: captured.hasAnyParent,
    };
  }
  if (type === 'commit') {
    const captured = captureCanvasCommit(value.commit, acceptedBaseline);
    return {
      type: 'commit',
      commit: captured.commit,
      immutableRawAfterSnapshot: captured.immutableRawAfterSnapshot,
      hasAnyParent: captured.hasAnyParent,
    };
  }
  throw new RendererError('INVALID_DOCUMENT_UPDATE', 'Canvas 2D Renderer Document Update is invalid.', {
    issue: 'INVALID_DOCUMENT_UPDATE',
  });
}

/** @internal */
export function acceptPortSnapshot(
  value: unknown,
  document: CanvasSnapshot,
  knownNodes?: Readonly<{ has(id: NodeId): boolean }>,
  previousPorts?: PortSnapshot,
  previousPortsByNode?: Readonly<{ has(id: NodeId): boolean }>,
  removedNodeIds?: ReadonlySet<NodeId>,
): PortSnapshot {
  if (value === undefined) {
    return Object.freeze({
      documentRevision: document.revision,
      generation: 0,
      nodes: Object.freeze([]),
    });
  }
  if (!isRecord(value)) throwInvalidPortSnapshot('PORT_SNAPSHOT_MISMATCH');
  const documentRevision = value.documentRevision;
  if (documentRevision !== document.revision) throwInvalidPortSnapshot('PORT_SNAPSHOT_MISMATCH');
  const generation = value.generation;
  if (typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0) {
    throwInvalidPortSnapshot('PORT_SNAPSHOT_MISMATCH');
  }
  const rawNodes = value.nodes;
  if (!Array.isArray(rawNodes)) throwInvalidPortSnapshot('PORT_SNAPSHOT_MISMATCH');
  if (previousPorts !== undefined && previousPortsByNode !== undefined && removedNodeIds !== undefined) {
    const verifiedNodes = verifiedImmutablePortNodeArrays.get(rawNodes as readonly NodePortSnapshot[]);
    if (verifiedNodes !== undefined && verifiedNodes === previousPorts.nodes) {
      for (const removedId of removedNodeIds) {
        if (previousPortsByNode.has(removedId)) {
          throwInvalidPortSnapshot('INVALID_NODE_PORTS');
        }
      }
      return Object.freeze({
        documentRevision,
        generation,
        nodes: verifiedNodes,
      });
    }
  }
  const nodeLength: unknown = rawNodes.length;
  if (
    typeof nodeLength !== 'number' ||
    !Number.isSafeInteger(nodeLength) ||
    nodeLength < 0 ||
    nodeLength > 0xffff_ffff
  ) {
    throwInvalidPortSnapshot('INVALID_NODE_PORTS');
  }
  if (nodeLength === 0) {
    return Object.freeze({
      documentRevision,
      generation,
      nodes: Object.freeze([]),
    });
  }
  const documentNodeIds: Readonly<{ has(id: NodeId): boolean }> =
    knownNodes ?? new Set(document.nodes.map((node) => node.id));
  const rawNodesFrozen = Object.isFrozen(rawNodes);
  let rawNodesAllData = rawNodesFrozen;
  let allNodePortsImmutable = true;
  let previousNodeId: string | undefined;
  const nodes: NodePortSnapshot[] = [];
  for (let index = 0; index < nodeLength; index += 1) {
    let candidate: unknown;
    if (rawNodesFrozen) {
      const descriptor = Object.getOwnPropertyDescriptor(rawNodes, index);
      if (descriptor === undefined) throwInvalidPortSnapshot('INVALID_NODE_PORTS');
      if ('value' in descriptor) {
        candidate = descriptor.value;
      } else {
        rawNodesAllData = false;
        candidate = rawNodes[index];
      }
    } else {
      if (!Object.hasOwn(rawNodes, index)) throwInvalidPortSnapshot('INVALID_NODE_PORTS');
      candidate = rawNodes[index];
    }
    const known = isRecord(candidate)
      ? verifiedImmutableNodePorts.get(candidate as unknown as NodePortSnapshot)
      : undefined;
    if (known !== undefined) {
      if (!documentNodeIds.has(known.nodeId) || (previousNodeId !== undefined && previousNodeId >= known.nodeId)) {
        throwInvalidPortSnapshot('INVALID_NODE_PORTS');
      }
      previousNodeId = known.nodeId;
      nodes.push(known);
      continue;
    }
    if (!isRecord(candidate)) throwInvalidPortSnapshot('INVALID_NODE_PORTS');
    const candidateImmutableBeforeRead = isImmutableNodePortSnapshotBeforeRead(candidate);
    const nodeId = candidate.nodeId;
    if (
      typeof nodeId !== 'string' ||
      nodeId.length === 0 ||
      !documentNodeIds.has(nodeId as NodeId) ||
      (previousNodeId !== undefined && previousNodeId >= nodeId)
    ) {
      throwInvalidPortSnapshot('INVALID_NODE_PORTS');
    }
    const rawPorts = candidate.ports;
    if (!Array.isArray(rawPorts)) throwInvalidPortSnapshot('INVALID_NODE_PORTS');
    let previousPort: PortDefinition | undefined;
    const seenPortIds = new Set<string>();
    const ports = captureIndexedArray(
      rawPorts,
      (port) => {
        if (!isRecord(port)) throwInvalidPortSnapshot('INVALID_PORT_DEFINITION');
        const id = port.id;
        if (typeof id !== 'string' || id.length === 0 || seenPortIds.has(id)) {
          throwInvalidPortSnapshot('INVALID_PORT_DEFINITION');
        }
        const role = port.role;
        if (role !== 'source' && role !== 'target') {
          throwInvalidPortSnapshot('INVALID_PORT_DEFINITION');
        }
        const side = port.side;
        if (side !== undefined && !isPortSide(side)) {
          throwInvalidPortSnapshot('INVALID_PORT_DEFINITION');
        }
        const offset = port.offset;
        if (
          offset !== undefined &&
          (typeof offset !== 'number' || !Number.isFinite(offset) || offset < 0 || offset > 1)
        ) {
          throwInvalidPortSnapshot('INVALID_PORT_DEFINITION');
        }
        const order = port.order;
        if (order !== undefined && (typeof order !== 'number' || !Number.isFinite(order))) {
          throwInvalidPortSnapshot('INVALID_PORT_DEFINITION');
        }
        const label = port.label;
        if (label !== undefined && typeof label !== 'string') {
          throwInvalidPortSnapshot('INVALID_PORT_DEFINITION');
        }
        const captured: PortDefinition = Object.freeze({
          id,
          role,
          ...(side === undefined ? {} : { side }),
          ...(offset === undefined ? {} : { offset: offset === 0 ? 0 : offset }),
          ...(order === undefined ? {} : { order: order === 0 ? 0 : order }),
          ...(label === undefined ? {} : { label }),
        });
        if (previousPort !== undefined && comparePortDefinitions(previousPort, captured) >= 0) {
          throwInvalidPortSnapshot('INVALID_PORT_DEFINITION');
        }
        seenPortIds.add(id);
        previousPort = captured;
        return captured;
      },
      () => throwInvalidPortSnapshot('INVALID_PORT_DEFINITION'),
    );
    if (ports.length === 0) throwInvalidPortSnapshot('INVALID_NODE_PORTS');
    previousNodeId = nodeId;
    const capturedNodePorts = Object.freeze({ nodeId: nodeId as NodeId, ports: Object.freeze(ports) });
    if (candidateImmutableBeforeRead) {
      verifiedImmutableNodePorts.set(candidate as unknown as NodePortSnapshot, capturedNodePorts);
    } else {
      allNodePortsImmutable = false;
    }
    nodes.push(capturedNodePorts);
  }
  const frozenNodes = Object.freeze(nodes);
  if (rawNodesAllData && allNodePortsImmutable) {
    verifiedImmutablePortNodeArrays.set(rawNodes as readonly NodePortSnapshot[], frozenNodes);
  }
  return Object.freeze({
    documentRevision,
    generation,
    nodes: frozenNodes,
  });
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
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function throwInvalidPortSnapshot(issue: string): never {
  throw new RendererError('INVALID_DOCUMENT_UPDATE', 'Canvas 2D Renderer Port Snapshot is invalid.', { issue });
}

interface CapturedCanvasView {
  readonly snapshot: CanvasSnapshot;
  readonly immutableRawSnapshot: CanvasSnapshot | undefined;
  readonly hasAnyParent: boolean;
}

const trustedCaptures = new WeakSet<CapturedCanvasCommit>();

/** @internal */
export function isTrustedCapture(commit: CapturedCanvasCommit): boolean {
  return trustedCaptures.has(commit);
}

function captureCanvasCommit(
  value: unknown,
  acceptedBaseline?: AcceptedImmutableBaseline,
): {
  readonly commit: CapturedCanvasCommit;
  readonly immutableRawAfterSnapshot: CanvasSnapshot | undefined;
  readonly hasAnyParent: boolean;
} {
  // Only the original atomic commit can attest to the complete change set.
  // A wrapper around genuine views still takes the full validation path.
  if (acceptedBaseline && isTrustedKernelCommit(value) && value.before.snapshot === acceptedBaseline.rawSnapshot) {
    // Kernel permits zero dimensions, but Renderer requires positive sizes.
    let hasAnyParent = acceptedBaseline.hasAnyParent;
    for (const change of value.changeSet.changes) {
      if (change.entity !== 'node' || change.after === null) continue;
      const { size, parentId } = change.after;
      if (size !== undefined) captureSizeValue(size, () => throwInvalidSnapshot('nodes', 'INVALID_ENTITY'));
      if (parentId !== undefined) hasAnyParent = true;
    }
    const commit = Object.freeze({
      before: acceptedBaseline.snapshot,
      after: value.after.snapshot,
      changeSet: value.changeSet,
    });
    trustedCaptures.add(commit);
    return {
      commit,
      immutableRawAfterSnapshot: value.after.snapshot,
      hasAnyParent,
    };
  }
  if (!isRecord(value)) throwInvalidCommit();
  const beforeView = captureCanvasView(value.before, acceptedBaseline, true);
  const beforeMatchesBaseline = acceptedBaseline !== undefined && beforeView.snapshot === acceptedBaseline.snapshot;
  const afterView = captureCanvasView(value.after, beforeMatchesBaseline ? acceptedBaseline : undefined, false);
  const changeSet = value.changeSet;
  if (!isRecord(changeSet)) throwInvalidCommit();
  const beforeRevision = changeSet.beforeRevision;
  if (typeof beforeRevision !== 'number' || !Number.isSafeInteger(beforeRevision)) throwInvalidCommit();
  const revision = changeSet.revision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision)) throwInvalidCommit();
  const rawChanges = changeSet.changes;
  if (!Array.isArray(rawChanges)) throwInvalidCommit();
  const changes = captureIndexedArray(rawChanges, captureGraphChange, throwInvalidCommit);
  return {
    commit: {
      before: beforeView.snapshot,
      after: afterView.snapshot,
      changeSet: {
        beforeRevision,
        revision,
        changes,
      },
    },
    immutableRawAfterSnapshot: afterView.immutableRawSnapshot,
    hasAnyParent: afterView.hasAnyParent,
  };
}

function captureGraphChange(change: unknown): GraphChange {
  if (!isRecord(change)) throwInvalidCommit();
  const entity = change.entity;
  if (entity !== 'node' && entity !== 'edge') throwInvalidCommit();
  const id = change.id;
  if (typeof id !== 'string' || id.length === 0 || !('before' in change) || !('after' in change)) {
    throwInvalidCommit();
  }
  const rawBefore = change.before;
  if (entity === 'node') {
    const before = rawBefore === null ? null : captureChangeNode(rawBefore, id);
    const rawAfter = change.after;
    if (before === null && rawAfter === null) throwInvalidCommit();
    const after = rawAfter === null ? null : captureChangeNode(rawAfter, id);
    return { entity, id: id as NodeId, before, after };
  }
  const before = rawBefore === null ? null : captureChangeEdge(rawBefore, id);
  const rawAfter = change.after;
  if (before === null && rawAfter === null) throwInvalidCommit();
  const after = rawAfter === null ? null : captureChangeEdge(rawAfter, id);
  return { entity, id: id as EdgeId, before, after };
}

function captureChangeNode(value: unknown, expectedId: string): CanvasNode {
  if (!isRecord(value)) throwInvalidCommit();
  const known = verifiedImmutableNodes.get(value as unknown as CanvasNode);
  if (known !== undefined) {
    if (known.id !== expectedId) throwInvalidCommit();
    return known;
  }
  if (value.id !== expectedId) throwInvalidCommit();
  return captureCanvasNodeBody(value, expectedId as NodeId, throwInvalidCommit);
}

function captureChangeEdge(value: unknown, expectedId: string): CanvasEdge {
  if (!isRecord(value)) throwInvalidCommit();
  const known = verifiedImmutableEdges.get(value as unknown as CanvasEdge);
  if (known !== undefined) {
    if (known.id !== expectedId) throwInvalidCommit();
    return known;
  }
  if (value.id !== expectedId) throwInvalidCommit();
  return captureCanvasEdgeBody(value, expectedId as EdgeId, throwInvalidCommit);
}

function throwInvalidCommit(): never {
  throw new RendererError('INVALID_DOCUMENT_UPDATE', 'Canvas 2D Renderer Canvas Commit is invalid.', {
    issue: 'INVALID_DOCUMENT_COMMIT',
  });
}

function readValidArrayLength(array: readonly unknown[], field: 'nodes' | 'edges'): number {
  const length: unknown = array.length;
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0 || length > 0xffff_ffff) {
    throwInvalidSnapshot(field, 'INVALID_ID');
  }
  return length;
}

function captureCanvasView(
  value: unknown,
  acceptedBaseline?: AcceptedImmutableBaseline,
  allowBaselineReuse = false,
): CapturedCanvasView {
  if (!isRecord(value)) throwInvalidSnapshot('view', 'INVALID_VIEW');
  const snapshot = value.snapshot;
  if (allowBaselineReuse && acceptedBaseline !== undefined && snapshot === acceptedBaseline.rawSnapshot) {
    if (!isCanvasQuerySurface(value.query)) throwInvalidSnapshot('query', 'INVALID_QUERY');
    return {
      snapshot: acceptedBaseline.snapshot,
      immutableRawSnapshot: acceptedBaseline.rawSnapshot,
      hasAnyParent: acceptedBaseline.hasAnyParent,
    };
  }
  if (!isRecord(snapshot)) throwInvalidSnapshot('view', 'INVALID_VIEW');
  const snapshotShellImmutableBeforeRead =
    isFrozenPlainObject(snapshot) &&
    hasOwnDataProperty(snapshot, 'revision') &&
    hasOwnDataProperty(snapshot, 'nodes') &&
    hasOwnDataProperty(snapshot, 'edges');
  const revision = snapshot.revision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
    throwInvalidSnapshot('revision', 'INVALID_REVISION');
  }
  const rawNodes = snapshot.nodes;
  if (!Array.isArray(rawNodes)) throwInvalidSnapshot('nodes', 'INVALID_ARRAY');
  const rawEdges = snapshot.edges;
  if (!Array.isArray(rawEdges)) throwInvalidSnapshot('edges', 'INVALID_ARRAY');
  if (!isCanvasQuerySurface(value.query)) throwInvalidSnapshot('query', 'INVALID_QUERY');

  let nodesArrayAllData: boolean;
  let allNodesImmutable = true;
  let nodes: CanvasNode[];
  const pendingNodes: Array<{
    readonly index: number;
    readonly raw: Record<string, unknown>;
    readonly id: NodeId;
    readonly immutableBeforeRead: boolean;
  }> = [];
  const changedOrAddedNodes: CanvasNode[] = [];
  let keptBaselineNodeIds = 0;

  if (acceptedBaseline !== undefined && rawNodes === acceptedBaseline.rawSnapshot.nodes) {
    nodes = acceptedBaseline.snapshot.nodes as CanvasNode[];
    nodesArrayAllData = true;
    keptBaselineNodeIds = nodes.length;
  } else {
    const nodeLength = readValidArrayLength(rawNodes, 'nodes');
    const nodesFrozen = Object.isFrozen(rawNodes);
    nodesArrayAllData = nodesFrozen;
    nodes = [];
    let previousNodeId: string | undefined;

    for (let index = 0; index < nodeLength; index += 1) {
      let raw: unknown;
      if (nodesFrozen) {
        const descriptor = Object.getOwnPropertyDescriptor(rawNodes, index);
        if (descriptor === undefined) throwInvalidSnapshot('nodes', 'INVALID_ID');
        if ('value' in descriptor) {
          raw = descriptor.value;
        } else {
          nodesArrayAllData = false;
          raw = rawNodes[index];
        }
      } else {
        if (!Object.hasOwn(rawNodes, index)) throwInvalidSnapshot('nodes', 'INVALID_ID');
        raw = rawNodes[index];
      }
      const known = isRecord(raw) ? verifiedImmutableNodes.get(raw as unknown as CanvasNode) : undefined;
      if (known !== undefined) {
        if (previousNodeId !== undefined && previousNodeId >= known.id) {
          throwInvalidSnapshot('nodes', 'NON_CANONICAL_IDS');
        }
        previousNodeId = known.id;
        nodes.push(known);
        if (acceptedBaseline) {
          const baseNode = acceptedBaseline.nodesById.get(known.id);
          if (baseNode === known) {
            keptBaselineNodeIds += 1;
          } else {
            if (baseNode !== undefined) keptBaselineNodeIds += 1;
            changedOrAddedNodes.push(known);
          }
        }
        continue;
      }
      if (!isRecord(raw)) throwInvalidSnapshot('nodes', 'INVALID_ID');
      const immutableBeforeRead = isImmutableCanvasNode(raw);
      const id = raw.id;
      if (typeof id !== 'string' || id.length === 0) throwInvalidSnapshot('nodes', 'INVALID_ID');
      if (previousNodeId !== undefined && previousNodeId >= id) throwInvalidSnapshot('nodes', 'NON_CANONICAL_IDS');
      previousNodeId = id;
      nodes.push(undefined as unknown as CanvasNode);
      pendingNodes.push({ index, raw, id: id as NodeId, immutableBeforeRead });
    }
  }

  let edgesArrayAllData: boolean;
  let allEdgesImmutable = true;
  let edges: CanvasEdge[];
  const pendingEdges: Array<{
    readonly index: number;
    readonly raw: Record<string, unknown>;
    readonly id: EdgeId;
    readonly immutableBeforeRead: boolean;
  }> = [];
  const changedOrAddedEdges: CanvasEdge[] = [];

  if (acceptedBaseline !== undefined && rawEdges === acceptedBaseline.rawSnapshot.edges) {
    edges = acceptedBaseline.snapshot.edges as CanvasEdge[];
    edgesArrayAllData = true;
  } else {
    const edgeLength = readValidArrayLength(rawEdges, 'edges');
    const edgesFrozen = Object.isFrozen(rawEdges);
    edgesArrayAllData = edgesFrozen;
    edges = [];
    let previousEdgeId: string | undefined;

    for (let index = 0; index < edgeLength; index += 1) {
      let raw: unknown;
      if (edgesFrozen) {
        const descriptor = Object.getOwnPropertyDescriptor(rawEdges, index);
        if (descriptor === undefined) throwInvalidSnapshot('edges', 'INVALID_ID');
        if ('value' in descriptor) {
          raw = descriptor.value;
        } else {
          edgesArrayAllData = false;
          raw = rawEdges[index];
        }
      } else {
        if (!Object.hasOwn(rawEdges, index)) throwInvalidSnapshot('edges', 'INVALID_ID');
        raw = rawEdges[index];
      }
      const known = isRecord(raw) ? verifiedImmutableEdges.get(raw as unknown as CanvasEdge) : undefined;
      if (known !== undefined) {
        if (previousEdgeId !== undefined && previousEdgeId >= known.id) {
          throwInvalidSnapshot('edges', 'NON_CANONICAL_IDS');
        }
        previousEdgeId = known.id;
        edges.push(known);
        if (acceptedBaseline && acceptedBaseline.edgesById.get(known.id) !== known) {
          changedOrAddedEdges.push(known);
        }
        continue;
      }
      if (!isRecord(raw)) throwInvalidSnapshot('edges', 'INVALID_ID');
      const immutableBeforeRead = isImmutableCanvasEdge(raw);
      const id = raw.id;
      if (typeof id !== 'string' || id.length === 0) throwInvalidSnapshot('edges', 'INVALID_ID');
      if (previousEdgeId !== undefined && previousEdgeId >= id) throwInvalidSnapshot('edges', 'NON_CANONICAL_IDS');
      previousEdgeId = id;
      edges.push(undefined as unknown as CanvasEdge);
      pendingEdges.push({ index, raw, id: id as EdgeId, immutableBeforeRead });
    }
  }

  const invalidNode = (): never => throwInvalidSnapshot('nodes', 'INVALID_ENTITY');
  for (const entry of pendingNodes) {
    const node = captureCanvasNodeBody(entry.raw, entry.id, invalidNode);
    nodes[entry.index] = node;
    if (entry.immutableBeforeRead) {
      verifiedImmutableNodes.set(entry.raw as unknown as CanvasNode, node);
    } else {
      allNodesImmutable = false;
    }
    if (acceptedBaseline) {
      if (acceptedBaseline.nodesById.has(entry.id)) keptBaselineNodeIds += 1;
      changedOrAddedNodes.push(node);
    }
  }

  let hasAnyParent = false;
  let hasAfterNode: (id: NodeId) => boolean;
  let removedNodeIds: Set<NodeId> | undefined;

  if (acceptedBaseline !== undefined) {
    const anyNodeRemoved = keptBaselineNodeIds < acceptedBaseline.snapshot.nodes.length;
    if (anyNodeRemoved) {
      removedNodeIds = collectRemovedNodeIds(acceptedBaseline.snapshot.nodes, nodes);
    }
    const changedNodesById =
      changedOrAddedNodes.length > 0 ? new Map(changedOrAddedNodes.map((node) => [node.id, node])) : undefined;
    const getAfterNode = (id: NodeId): CanvasNode | undefined => {
      if (removedNodeIds?.has(id)) return undefined;
      return changedNodesById?.get(id) ?? acceptedBaseline.nodesById.get(id);
    };
    hasAfterNode = (id: NodeId): boolean => getAfterNode(id) !== undefined;

    let anyChangedHasParent = false;
    for (const node of changedOrAddedNodes) {
      if (node.parentId === undefined) continue;
      anyChangedHasParent = true;
      if (getAfterNode(node.parentId) === undefined) {
        throwInvalidSnapshot('nodes', 'MISSING_PARENT');
      }
    }
    if (anyNodeRemoved && acceptedBaseline.hasAnyParent) {
      for (const node of nodes) {
        if (node.parentId !== undefined && removedNodeIds!.has(node.parentId)) {
          throwInvalidSnapshot('nodes', 'MISSING_PARENT');
        }
      }
    }
    if (anyChangedHasParent) {
      validateParentAcyclicFrom(changedOrAddedNodes, getAfterNode);
    }
    hasAnyParent = acceptedBaseline.hasAnyParent || anyChangedHasParent;
  } else {
    const nodesById = new Map<NodeId, CanvasNode>();
    for (const node of nodes) {
      nodesById.set(node.id, node);
      if (node.parentId !== undefined) hasAnyParent = true;
    }
    if (hasAnyParent) {
      for (const node of nodes) {
        if (node.parentId !== undefined && !nodesById.has(node.parentId)) {
          throwInvalidSnapshot('nodes', 'MISSING_PARENT');
        }
      }
      validateParentAcyclicFrom(nodes, (id) => nodesById.get(id));
    }
    hasAfterNode = (id: NodeId): boolean => nodesById.has(id);
  }

  const invalidEdge = (): never => throwInvalidSnapshot('edges', 'INVALID_ENTITY');
  for (const entry of pendingEdges) {
    const edge = captureCanvasEdgeBody(entry.raw, entry.id, invalidEdge);
    if (!hasAfterNode(edge.source.nodeId) || !hasAfterNode(edge.target.nodeId)) {
      throwInvalidSnapshot('edges', 'MISSING_EDGE_ENDPOINT');
    }
    edges[entry.index] = edge;
    if (entry.immutableBeforeRead) {
      verifiedImmutableEdges.set(entry.raw as unknown as CanvasEdge, edge);
    } else {
      allEdgesImmutable = false;
    }
  }
  if (acceptedBaseline !== undefined) {
    for (const edge of changedOrAddedEdges) {
      if (!hasAfterNode(edge.source.nodeId) || !hasAfterNode(edge.target.nodeId)) {
        throwInvalidSnapshot('edges', 'MISSING_EDGE_ENDPOINT');
      }
    }
    if (removedNodeIds !== undefined && removedNodeIds.size > 0) {
      for (const edge of edges) {
        if (removedNodeIds.has(edge.source.nodeId) || removedNodeIds.has(edge.target.nodeId)) {
          throwInvalidSnapshot('edges', 'MISSING_EDGE_ENDPOINT');
        }
      }
    }
  } else {
    for (const edge of edges) {
      if (!hasAfterNode(edge.source.nodeId) || !hasAfterNode(edge.target.nodeId)) {
        throwInvalidSnapshot('edges', 'MISSING_EDGE_ENDPOINT');
      }
    }
  }

  const raw = snapshot as unknown as CanvasSnapshot;
  if (isTrustedKernelSnapshot(raw)) return { snapshot: raw, immutableRawSnapshot: raw, hasAnyParent };

  const immutableRawSnapshot =
    snapshotShellImmutableBeforeRead && allNodesImmutable && allEdgesImmutable && nodesArrayAllData && edgesArrayAllData
      ? raw
      : undefined;

  return {
    snapshot: { revision, nodes, edges },
    immutableRawSnapshot,
    hasAnyParent,
  };
}

function collectRemovedNodeIds(baselineNodes: readonly CanvasNode[], afterNodes: readonly CanvasNode[]): Set<NodeId> {
  const removed = new Set<NodeId>();
  let bi = 0;
  let ai = 0;
  while (bi < baselineNodes.length && ai < afterNodes.length) {
    const baseId = baselineNodes[bi]!.id;
    const afterId = afterNodes[ai]!.id;
    if (baseId === afterId) {
      bi += 1;
      ai += 1;
    } else if (baseId < afterId) {
      removed.add(baseId);
      bi += 1;
    } else {
      ai += 1;
    }
  }
  while (bi < baselineNodes.length) {
    removed.add(baselineNodes[bi]!.id);
    bi += 1;
  }
  return removed;
}

function isCanvasQuerySurface(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return [
    'getNode',
    'getEdge',
    'getIncomingEdges',
    'getOutgoingEdges',
    'getIncidentEdges',
    'getChildren',
    'queryNodesInRect',
  ].every((method) => typeof value[method] === 'function');
}

function validateParentAcyclicFrom(
  startNodes: readonly CanvasNode[],
  getNode: (id: NodeId) => CanvasNode | undefined,
): void {
  const states = new Map<NodeId, 'done' | 'visiting'>();
  const visit = (id: NodeId): void => {
    const state = states.get(id);
    if (state === 'done') return;
    if (state === 'visiting') throwInvalidSnapshot('nodes', 'PARENT_CYCLE');
    states.set(id, 'visiting');
    const parentId = getNode(id)?.parentId;
    if (parentId !== undefined) visit(parentId);
    states.set(id, 'done');
  };
  for (const node of startNodes) visit(node.id);
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && 'value' in descriptor;
}

function isFrozenPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || !Object.isFrozen(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isFrozenPlainDataObject(value: unknown): value is Record<string, unknown> {
  if (!isFrozenPlainObject(value)) return false;
  for (const key of Reflect.ownKeys(value)) {
    if (!hasOwnDataProperty(value, key)) return false;
  }
  return true;
}

function isImmutableCanvasNode(raw: Record<string, unknown>): boolean {
  if (
    !isFrozenPlainDataObject(raw) ||
    !hasOwnDataProperty(raw, 'id') ||
    !hasOwnDataProperty(raw, 'type') ||
    !hasOwnDataProperty(raw, 'position') ||
    !hasOwnDataProperty(raw, 'data')
  ) {
    return false;
  }
  const position = Object.getOwnPropertyDescriptor(raw, 'position')?.value;
  if (!isFrozenPlainDataObject(position) || !hasOwnDataProperty(position, 'x') || !hasOwnDataProperty(position, 'y')) {
    return false;
  }
  const size = Object.getOwnPropertyDescriptor(raw, 'size')?.value;
  if (
    size !== undefined &&
    (!isFrozenPlainDataObject(size) || !hasOwnDataProperty(size, 'width') || !hasOwnDataProperty(size, 'height'))
  ) {
    return false;
  }
  return true;
}

function isImmutableCanvasEdge(raw: Record<string, unknown>): boolean {
  if (
    !isFrozenPlainDataObject(raw) ||
    !hasOwnDataProperty(raw, 'id') ||
    !hasOwnDataProperty(raw, 'type') ||
    !hasOwnDataProperty(raw, 'source') ||
    !hasOwnDataProperty(raw, 'target') ||
    !hasOwnDataProperty(raw, 'data')
  ) {
    return false;
  }
  const source = Object.getOwnPropertyDescriptor(raw, 'source')?.value;
  if (!isFrozenPlainDataObject(source) || !hasOwnDataProperty(source, 'nodeId')) return false;
  const target = Object.getOwnPropertyDescriptor(raw, 'target')?.value;
  if (!isFrozenPlainDataObject(target) || !hasOwnDataProperty(target, 'nodeId')) return false;
  const waypoints = Object.getOwnPropertyDescriptor(raw, 'waypoints')?.value;
  if (waypoints !== undefined) {
    if (!Array.isArray(waypoints) || !Object.isFrozen(waypoints)) return false;
    for (let index = 0; index < waypoints.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(waypoints, index);
      if (
        descriptor === undefined ||
        !('value' in descriptor) ||
        !isFrozenPlainDataObject(descriptor.value) ||
        !hasOwnDataProperty(descriptor.value, 'x') ||
        !hasOwnDataProperty(descriptor.value, 'y')
      ) {
        return false;
      }
    }
  }
  return true;
}

function isImmutableNodePortSnapshotBeforeRead(raw: Record<string, unknown>): boolean {
  if (!isFrozenPlainDataObject(raw) || !hasOwnDataProperty(raw, 'nodeId') || !hasOwnDataProperty(raw, 'ports')) {
    return false;
  }
  const rawPorts = Object.getOwnPropertyDescriptor(raw, 'ports')?.value;
  if (!Array.isArray(rawPorts) || !Object.isFrozen(rawPorts)) {
    return false;
  }
  for (let index = 0; index < rawPorts.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(rawPorts, index);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      !isFrozenPlainDataObject(descriptor.value) ||
      !hasOwnDataProperty(descriptor.value, 'id') ||
      !hasOwnDataProperty(descriptor.value, 'role')
    ) {
      return false;
    }
  }
  return true;
}

function captureCanvasNodeBody(value: Record<string, unknown>, id: NodeId, onInvalid: () => never): CanvasNode {
  const type = value.type;
  if (typeof type !== 'string' || !Object.hasOwn(value, 'data')) onInvalid();
  const position = capturePointValue(value.position, onInvalid);
  const rawSize = value.size;
  const size = rawSize === undefined ? undefined : captureSizeValue(rawSize, onInvalid);
  const parentId = value.parentId;
  if (parentId !== undefined && (typeof parentId !== 'string' || parentId.length === 0)) onInvalid();
  const data = value.data;
  return {
    id,
    type,
    position,
    ...(size === undefined ? {} : { size }),
    ...(parentId === undefined ? {} : { parentId: parentId as NodeId }),
    data,
  };
}

function captureCanvasEdgeBody(value: Record<string, unknown>, id: EdgeId, onInvalid: () => never): CanvasEdge {
  const type = value.type;
  if (typeof type !== 'string' || !Object.hasOwn(value, 'data')) onInvalid();
  const source = captureEndpointValue(value.source, onInvalid);
  const target = captureEndpointValue(value.target, onInvalid);
  const rawWaypoints = value.waypoints;
  let waypoints: readonly Point[] | undefined;
  if (rawWaypoints !== undefined) {
    if (!Array.isArray(rawWaypoints)) onInvalid();
    const captured = captureIndexedArray(rawWaypoints, (point) => capturePointValue(point, onInvalid), onInvalid);
    if (captured.length > 0) {
      waypoints = Object.freeze(captured);
    }
  }
  const data = value.data;
  return { id, type, source, target, ...(waypoints === undefined ? {} : { waypoints }), data };
}

function capturePointValue(value: unknown, onInvalid: () => never): Point {
  if (!isRecord(value)) onInvalid();
  const x = value.x;
  if (typeof x !== 'number' || !Number.isFinite(x)) onInvalid();
  const y = value.y;
  if (typeof y !== 'number' || !Number.isFinite(y)) onInvalid();
  return { x, y };
}

function captureSizeValue(value: unknown, onInvalid: () => never): Size {
  if (!isRecord(value)) onInvalid();
  const width = value.width;
  if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) onInvalid();
  const height = value.height;
  if (typeof height !== 'number' || !Number.isFinite(height) || height <= 0) onInvalid();
  return { width, height };
}

function captureEndpointValue(value: unknown, onInvalid: () => never): EdgeEndpoint {
  if (!isRecord(value)) onInvalid();
  const nodeId = value.nodeId;
  if (typeof nodeId !== 'string' || nodeId.length === 0) onInvalid();
  const portId = value.portId;
  if (portId !== undefined && typeof portId !== 'string') onInvalid();
  return { nodeId: nodeId as NodeId, ...(portId === undefined ? {} : { portId }) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function throwInvalidSnapshot(field: string, reason: string): never {
  throw new RendererError('INVALID_DOCUMENT_UPDATE', 'Canvas 2D Renderer Document Snapshot is invalid.', {
    issue: 'INVALID_DOCUMENT_SNAPSHOT',
    field,
    reason,
  });
}

/** @internal */
export function validateNodeGeometry(node: CanvasNode): void {
  if (!node.size) {
    throw new RendererError('INVALID_DOCUMENT_UPDATE', 'Canvas 2D Node projection requires an explicit Size.', {
      issue: 'MISSING_NODE_SIZE',
      nodeId: node.id,
    });
  }
}

/** @internal */
export function validateCommitAgainstBaseline(
  commit: CapturedCanvasCommit,
  baselineSnapshot: CanvasSnapshot | undefined,
  acceptedSession: SessionSnapshot | undefined,
  afterNodesById: ReadonlyEntityLookup<NodeId, CanvasNode>,
  afterEdgesById: ReadonlyEntityLookup<EdgeId, CanvasEdge>,
): void {
  const baselineRevision = baselineSnapshot?.revision;
  const beforeRevision = commit.before.revision;
  const afterRevision = commit.after.revision;
  if (
    baselineRevision === undefined ||
    beforeRevision !== baselineRevision ||
    afterRevision !== beforeRevision + 1 ||
    commit.changeSet.beforeRevision !== beforeRevision ||
    commit.changeSet.revision !== afterRevision
  ) {
    throw new RendererError('DOCUMENT_OUT_OF_SYNC', 'Canvas 2D Renderer Commit is not contiguous with its Baseline.', {
      expectedRevision: baselineRevision ?? null,
      receivedRevision: beforeRevision,
    });
  }
  if (!canvasSnapshotsEqual(baselineSnapshot, commit.before)) {
    throw new RendererError(
      'DOCUMENT_OUT_OF_SYNC',
      'Canvas 2D Renderer Commit before View differs from its Baseline.',
      {
        issue: 'BASELINE_CONTENT_MISMATCH',
        expectedRevision: baselineRevision,
        receivedRevision: beforeRevision,
      },
    );
  }
  if (!isTrustedCapture(commit)) validateChangeSetConsistency(commit);
  if (acceptedSession) validateSessionSnapshot(acceptedSession, commit.after, afterNodesById, afterEdgesById);
}

function canvasSnapshotsEqual(left: CanvasSnapshot | undefined, right: CanvasSnapshot): boolean {
  if (left === right) return true;
  if (!left || left.revision !== right.revision) return false;
  if (left.nodes.length !== right.nodes.length || left.edges.length !== right.edges.length) return false;
  return (
    left.nodes.every((node, index) => canvasNodesEqual(node, right.nodes[index])) &&
    left.edges.every((edge, index) => canvasEdgesEqual(edge, right.edges[index]))
  );
}

function canvasNodesEqual(left: CanvasNode, right: CanvasNode | undefined): boolean {
  return (
    right !== undefined &&
    left.id === right.id &&
    left.type === right.type &&
    Object.is(left.position.x, right.position.x) &&
    Object.is(left.position.y, right.position.y) &&
    (left.size === undefined) === (right.size === undefined) &&
    (left.size === undefined ||
      (Object.is(left.size.width, right.size!.width) && Object.is(left.size.height, right.size!.height))) &&
    left.parentId === right.parentId &&
    Object.is(left.data, right.data)
  );
}

function canvasEdgesEqual(left: CanvasEdge, right: CanvasEdge | undefined): boolean {
  return (
    right !== undefined &&
    left.id === right.id &&
    left.type === right.type &&
    left.source.nodeId === right.source.nodeId &&
    left.source.portId === right.source.portId &&
    left.target.nodeId === right.target.nodeId &&
    left.target.portId === right.target.portId &&
    edgeWaypointsEqual(left.waypoints, right.waypoints) &&
    Object.is(left.data, right.data)
  );
}

function edgeWaypointsEqual(left: CanvasEdge['waypoints'], right: CanvasEdge['waypoints']): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (!Object.is(left[index]!.x, right[index]!.x) || !Object.is(left[index]!.y, right[index]!.y)) return false;
  }
  return true;
}

function validateChangeSetConsistency(commit: CapturedCanvasCommit): void {
  const expected = collectGraphChanges(commit.before, commit.after);
  const actual = commit.changeSet.changes;
  if (expected.length === 0 && actual.length === 0) {
    throw new RendererError('INVALID_DOCUMENT_UPDATE', 'Canvas 2D Renderer Canvas Commit must contain a Change.', {
      issue: 'INVALID_DOCUMENT_COMMIT',
    });
  }
  if (
    expected.length === actual.length &&
    expected.every((change, index) => graphChangesEqual(change, actual[index]))
  ) {
    return;
  }
  throw new RendererError(
    'INVALID_DOCUMENT_UPDATE',
    'Canvas 2D Renderer Change Set does not match its before and after Views.',
    {
      issue: 'CHANGE_SET_MISMATCH',
      beforeRevision: commit.changeSet.beforeRevision,
      revision: commit.changeSet.revision,
    },
  );
}

function collectGraphChanges(before: CanvasSnapshot, after: CanvasSnapshot): GraphChange[] {
  const changes: GraphChange[] = [];
  const beforeNodes = before.nodes;
  const afterNodes = after.nodes;
  if (beforeNodes !== afterNodes) {
    let bi = 0;
    let ai = 0;
    while (bi < beforeNodes.length && ai < afterNodes.length) {
      const previous = beforeNodes[bi]!;
      const next = afterNodes[ai]!;
      if (previous.id === next.id) {
        if (previous !== next && !canvasNodesEqual(previous, next)) {
          changes.push({ entity: 'node', id: previous.id, before: previous, after: next });
        }
        bi += 1;
        ai += 1;
      } else if (previous.id < next.id) {
        changes.push({ entity: 'node', id: previous.id, before: previous, after: null });
        bi += 1;
      } else {
        changes.push({ entity: 'node', id: next.id, before: null, after: next });
        ai += 1;
      }
    }
    while (bi < beforeNodes.length) {
      const previous = beforeNodes[bi]!;
      changes.push({ entity: 'node', id: previous.id, before: previous, after: null });
      bi += 1;
    }
    while (ai < afterNodes.length) {
      const next = afterNodes[ai]!;
      changes.push({ entity: 'node', id: next.id, before: null, after: next });
      ai += 1;
    }
  }

  const beforeEdges = before.edges;
  const afterEdges = after.edges;
  if (beforeEdges !== afterEdges) {
    let bi = 0;
    let ai = 0;
    while (bi < beforeEdges.length && ai < afterEdges.length) {
      const previous = beforeEdges[bi]!;
      const next = afterEdges[ai]!;
      if (previous.id === next.id) {
        if (previous !== next && !canvasEdgesEqual(previous, next)) {
          changes.push({ entity: 'edge', id: previous.id, before: previous, after: next });
        }
        bi += 1;
        ai += 1;
      } else if (previous.id < next.id) {
        changes.push({ entity: 'edge', id: previous.id, before: previous, after: null });
        bi += 1;
      } else {
        changes.push({ entity: 'edge', id: next.id, before: null, after: next });
        ai += 1;
      }
    }
    while (bi < beforeEdges.length) {
      const previous = beforeEdges[bi]!;
      changes.push({ entity: 'edge', id: previous.id, before: previous, after: null });
      bi += 1;
    }
    while (ai < afterEdges.length) {
      const next = afterEdges[ai]!;
      changes.push({ entity: 'edge', id: next.id, before: null, after: next });
      ai += 1;
    }
  }
  return changes;
}

function graphChangesEqual(left: GraphChange, right: GraphChange | undefined): boolean {
  if (!right || left.entity !== right.entity || left.id !== right.id) return false;
  if (left.entity === 'node' && right.entity === 'node') {
    return optionalNodeEqual(left.before, right.before) && optionalNodeEqual(left.after, right.after);
  }
  if (left.entity === 'edge' && right.entity === 'edge') {
    return optionalEdgeEqual(left.before, right.before) && optionalEdgeEqual(left.after, right.after);
  }
  return false;
}

function optionalNodeEqual(left: CanvasNode | null, right: CanvasNode | null): boolean {
  return (left === null && right === null) || (left !== null && right !== null && canvasNodesEqual(left, right));
}

function optionalEdgeEqual(left: CanvasEdge | null, right: CanvasEdge | null): boolean {
  return (left === null && right === null) || (left !== null && right !== null && canvasEdgesEqual(left, right));
}

interface AxisDragDelta {
  readonly delta: number;
  readonly halfDelta: number;
}

function clampFiniteWaypointCoordinate(value: number): number {
  if (Number.isFinite(value)) return value === 0 ? 0 : value;
  if (value === Number.POSITIVE_INFINITY) return Number.MAX_VALUE;
  if (value === Number.NEGATIVE_INFINITY) return -Number.MAX_VALUE;
  return 0;
}

function computeAxisDragDelta(
  sourceBase: number,
  sourcePos: number,
  targetBase: number,
  targetPos: number,
): AxisDragDelta {
  const sourceDelta = sourcePos - sourceBase;
  const targetDelta = targetPos - targetBase;
  if (Number.isFinite(sourceDelta) && Number.isFinite(targetDelta)) {
    const delta = sourceDelta === targetDelta ? sourceDelta : sourceDelta / 2 + targetDelta / 2;
    return { delta, halfDelta: delta / 2 };
  }
  const halfSourceDelta = sourcePos / 2 - sourceBase / 2;
  const halfTargetDelta = targetPos / 2 - targetBase / 2;
  const halfDelta = halfSourceDelta === halfTargetDelta ? halfSourceDelta : halfSourceDelta / 2 + halfTargetDelta / 2;
  return { delta: halfDelta * 2, halfDelta };
}

function translateWaypointAxis(coord: number, axisDelta: AxisDragDelta): number {
  if (axisDelta.delta === 0) return coord === 0 ? 0 : coord;
  if (Number.isFinite(axisDelta.delta)) {
    return clampFiniteWaypointCoordinate(coord + axisDelta.delta);
  }
  return clampFiniteWaypointCoordinate((coord / 2 + axisDelta.halfDelta) * 2);
}

/** @internal */
export function translateEdgeForDrag(
  edge: CanvasEdge,
  candidates: ReadonlyMap<NodeId, Readonly<{ basePosition: Point; position: Point }>>,
): CanvasEdge {
  if (edge.waypoints === undefined || edge.waypoints.length === 0) return edge;
  const sourceMove = candidates.get(edge.source.nodeId);
  const targetMove = candidates.get(edge.target.nodeId);
  if (!sourceMove || !targetMove) return edge;
  const dx = computeAxisDragDelta(
    sourceMove.basePosition.x,
    sourceMove.position.x,
    targetMove.basePosition.x,
    targetMove.position.x,
  );
  const dy = computeAxisDragDelta(
    sourceMove.basePosition.y,
    sourceMove.position.y,
    targetMove.basePosition.y,
    targetMove.position.y,
  );
  if (dx.delta === 0 && dy.delta === 0) return edge;
  return {
    ...edge,
    waypoints: edge.waypoints.map((point) => ({
      x: translateWaypointAxis(point.x, dx),
      y: translateWaypointAxis(point.y, dy),
    })),
  };
}

/** @internal */
export function acceptSessionSnapshot(
  snapshot: unknown,
  documentSnapshot: CanvasSnapshot,
  knownNodes?: Readonly<{ has(id: NodeId): boolean }>,
  knownEdges?: Readonly<{ has(id: EdgeId): boolean }>,
): SessionSnapshot {
  if (!isRecord(snapshot)) throwInvalidSession('INVALID_SESSION_STRUCTURE');
  const selection = snapshot.selection;
  if (!isRecord(selection)) throwInvalidSession('INVALID_SESSION_STRUCTURE');
  const viewport = snapshot.viewport;
  if (!isRecord(viewport)) throwInvalidSession('INVALID_SESSION_STRUCTURE');
  const rawNodeIds = selection.nodeIds;
  if (!Array.isArray(rawNodeIds)) throwInvalidSession('INVALID_SELECTION', { field: 'nodeIds' });
  const rawEdgeIds = selection.edgeIds;
  if (!Array.isArray(rawEdgeIds)) throwInvalidSession('INVALID_SELECTION', { field: 'edgeIds' });
  const availableNodeIds: Readonly<{ has(id: NodeId): boolean }> =
    knownNodes ?? new Set(documentSnapshot.nodes.map((node) => node.id));
  const availableEdgeIds: Readonly<{ has(id: EdgeId): boolean }> =
    knownEdges ?? new Set(documentSnapshot.edges.map((edge) => edge.id));
  const nodeIds = captureSelectionIds<NodeId>(rawNodeIds, 'nodeIds', 'node', availableNodeIds);
  const edgeIds = captureSelectionIds<EdgeId>(rawEdgeIds, 'edgeIds', 'edge', availableEdgeIds);
  const capturedViewport = { x: 0, y: 0, zoom: 1 };
  for (const field of ['x', 'y', 'zoom'] as const) {
    const value = viewport[field];
    if (typeof value !== 'number' || !Number.isFinite(value) || (field === 'zoom' && value <= 0)) {
      throwInvalidSession('INVALID_VIEWPORT', { field });
    }
    capturedViewport[field] = value;
  }
  return {
    selection: { nodeIds, edgeIds },
    viewport: capturedViewport,
  };
}

/** @internal */
export function validateSessionSnapshot(
  snapshot: SessionSnapshot,
  documentSnapshot: CanvasSnapshot,
  knownNodes?: Readonly<{ has(id: NodeId): boolean }>,
  knownEdges?: Readonly<{ has(id: EdgeId): boolean }>,
): void {
  acceptSessionSnapshot(snapshot, documentSnapshot, knownNodes, knownEdges);
}

function captureSelectionIds<Id extends NodeId | EdgeId>(
  ids: readonly unknown[],
  field: 'nodeIds' | 'edgeIds',
  entity: 'node' | 'edge',
  availableIds: Readonly<{ has(id: Id): boolean }>,
): Id[] {
  let previous: string | undefined;
  return captureIndexedArray(
    ids,
    (id) => {
      if (typeof id !== 'string' || id.length === 0) throwInvalidSession('INVALID_SELECTION', { field });
      if (previous === id) throwInvalidSession('DUPLICATE_SELECTION_ID', { field, id });
      if (previous !== undefined && previous > id) throwInvalidSession('NON_CANONICAL_SELECTION', { field });
      if (!availableIds.has(id as Id)) throwInvalidSession('SELECTION_ENTITY_MISSING', { entity, id });
      previous = id;
      return id as Id;
    },
    () => throwInvalidSession('INVALID_SELECTION', { field }),
  );
}

function throwInvalidSession(issue: string, details: Readonly<Record<string, string>> = {}): never {
  throw new RendererError('INVALID_SESSION_SNAPSHOT', 'Canvas 2D Renderer Session Snapshot is invalid.', {
    issue,
    ...details,
  });
}
