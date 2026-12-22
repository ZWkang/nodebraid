import type { InteractionProjection } from '@nodebraid/interaction-api';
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
import type { PortDefinition, PortSide, PortSnapshot } from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';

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
  | Readonly<{ readonly type: 'reset'; readonly snapshot: CanvasSnapshot }>
  | Readonly<{ readonly type: 'commit'; readonly commit: CapturedCanvasCommit }>;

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
export function acceptRendererDocumentUpdate(value: unknown): AcceptedRendererDocumentUpdate {
  if (!isRecord(value)) {
    throw new RendererError('INVALID_DOCUMENT_UPDATE', 'Canvas 2D Renderer Document Update is invalid.', {
      issue: 'INVALID_DOCUMENT_UPDATE',
    });
  }
  const type = value.type;
  if (type === 'reset') {
    return { type: 'reset', snapshot: captureCanvasView(value.view) };
  }
  if (type === 'commit') {
    return { type: 'commit', commit: captureCanvasCommit(value.commit) };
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
  const documentNodeIds: Readonly<{ has(id: NodeId): boolean }> =
    knownNodes ?? new Set(document.nodes.map((node) => node.id));
  let previousNodeId: string | undefined;
  const nodes = captureIndexedArray(
    rawNodes,
    (candidate) => {
      if (!isRecord(candidate)) throwInvalidPortSnapshot('INVALID_NODE_PORTS');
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
      return Object.freeze({ nodeId: nodeId as NodeId, ports: Object.freeze(ports) });
    },
    () => throwInvalidPortSnapshot('INVALID_NODE_PORTS'),
  );
  return Object.freeze({
    documentRevision,
    generation,
    nodes: Object.freeze(nodes),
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

function captureCanvasCommit(value: unknown): CapturedCanvasCommit {
  if (!isRecord(value)) throwInvalidCommit();
  const before = captureCanvasView(value.before);
  const after = captureCanvasView(value.after);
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
    before,
    after,
    changeSet: {
      beforeRevision,
      revision,
      changes,
    },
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
  if (!isRecord(value) || value.id !== expectedId) throwInvalidCommit();
  return captureCanvasNodeBody(value, expectedId as NodeId, throwInvalidCommit);
}

function captureChangeEdge(value: unknown, expectedId: string): CanvasEdge {
  if (!isRecord(value) || value.id !== expectedId) throwInvalidCommit();
  return captureCanvasEdgeBody(value, expectedId as EdgeId, throwInvalidCommit);
}

function throwInvalidCommit(): never {
  throw new RendererError('INVALID_DOCUMENT_UPDATE', 'Canvas 2D Renderer Canvas Commit is invalid.', {
    issue: 'INVALID_DOCUMENT_COMMIT',
  });
}

function captureCanvasView(value: unknown): CanvasSnapshot {
  if (!isRecord(value)) throwInvalidSnapshot('view', 'INVALID_VIEW');
  const snapshot = value.snapshot;
  if (!isRecord(snapshot)) throwInvalidSnapshot('view', 'INVALID_VIEW');
  const revision = snapshot.revision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
    throwInvalidSnapshot('revision', 'INVALID_REVISION');
  }
  const rawNodes = snapshot.nodes;
  if (!Array.isArray(rawNodes)) throwInvalidSnapshot('nodes', 'INVALID_ARRAY');
  const rawEdges = snapshot.edges;
  if (!Array.isArray(rawEdges)) throwInvalidSnapshot('edges', 'INVALID_ARRAY');
  if (!isCanvasQuerySurface(value.query)) throwInvalidSnapshot('query', 'INVALID_QUERY');
  const nodeEntries = captureCanonicalEntries(rawNodes, 'nodes');
  const edgeEntries = captureCanonicalEntries(rawEdges, 'edges');
  const nodeIds = new Set<string>();
  const nodes: CanvasNode[] = [];
  const invalidNode = (): never => throwInvalidSnapshot('nodes', 'INVALID_ENTITY');
  for (const entry of nodeEntries) {
    const node = captureCanvasNodeBody(entry.raw, entry.id as NodeId, invalidNode);
    nodeIds.add(node.id);
    nodes.push(node);
  }
  for (const node of nodes) {
    if (node.parentId !== undefined && !nodeIds.has(node.parentId)) {
      throwInvalidSnapshot('nodes', 'MISSING_PARENT');
    }
  }
  validateParentAcyclic(nodes);
  const edges: CanvasEdge[] = [];
  const invalidEdge = (): never => throwInvalidSnapshot('edges', 'INVALID_ENTITY');
  for (const entry of edgeEntries) {
    const edge = captureCanvasEdgeBody(entry.raw, entry.id as EdgeId, invalidEdge);
    if (!nodeIds.has(edge.source.nodeId) || !nodeIds.has(edge.target.nodeId)) {
      throwInvalidSnapshot('edges', 'MISSING_EDGE_ENDPOINT');
    }
    edges.push(edge);
  }
  return { revision, nodes, edges };
}

function captureCanonicalEntries(
  entities: readonly unknown[],
  field: 'nodes' | 'edges',
): ReadonlyArray<Readonly<{ raw: Record<string, unknown>; id: string }>> {
  let previous: string | undefined;
  return captureIndexedArray(
    entities,
    (entity) => {
      if (!isRecord(entity)) throwInvalidSnapshot(field, 'INVALID_ID');
      const id = entity.id;
      if (typeof id !== 'string' || id.length === 0) throwInvalidSnapshot(field, 'INVALID_ID');
      if (previous !== undefined && previous >= id) throwInvalidSnapshot(field, 'NON_CANONICAL_IDS');
      previous = id;
      return { raw: entity, id };
    },
    () => throwInvalidSnapshot(field, 'INVALID_ID'),
  );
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

function validateParentAcyclic(nodes: readonly CanvasNode[]): void {
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const states = new Map<NodeId, 'done' | 'visiting'>();
  const visit = (id: NodeId): void => {
    const state = states.get(id);
    if (state === 'done') return;
    if (state === 'visiting') throwInvalidSnapshot('nodes', 'PARENT_CYCLE');
    states.set(id, 'visiting');
    const parentId = nodesById.get(id)?.parentId;
    if (parentId !== undefined) visit(parentId);
    states.set(id, 'done');
  };
  for (const node of nodes) visit(node.id);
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
  afterNodesById: ReadonlyMap<NodeId, CanvasNode>,
  afterEdgesById: ReadonlyMap<EdgeId, CanvasEdge>,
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
  validateChangeSetConsistency(commit);
  if (acceptedSession) validateSessionSnapshot(acceptedSession, commit.after, afterNodesById, afterEdgesById);
}

function canvasSnapshotsEqual(left: CanvasSnapshot | undefined, right: CanvasSnapshot): boolean {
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
  const beforeNodes = new Map(before.nodes.map((node) => [node.id, node]));
  const afterNodes = new Map(after.nodes.map((node) => [node.id, node]));
  for (const id of [...new Set([...beforeNodes.keys(), ...afterNodes.keys()])].sort()) {
    const previous = beforeNodes.get(id) ?? null;
    const next = afterNodes.get(id) ?? null;
    if (previous === null && next !== null) changes.push({ entity: 'node', id, before: null, after: next });
    else if (previous !== null && next === null) changes.push({ entity: 'node', id, before: previous, after: null });
    else if (previous !== null && next !== null && !canvasNodesEqual(previous, next)) {
      changes.push({ entity: 'node', id, before: previous, after: next });
    }
  }
  const beforeEdges = new Map(before.edges.map((edge) => [edge.id, edge]));
  const afterEdges = new Map(after.edges.map((edge) => [edge.id, edge]));
  for (const id of [...new Set([...beforeEdges.keys(), ...afterEdges.keys()])].sort()) {
    const previous = beforeEdges.get(id) ?? null;
    const next = afterEdges.get(id) ?? null;
    if (previous === null && next !== null) changes.push({ entity: 'edge', id, before: null, after: next });
    else if (previous !== null && next === null) changes.push({ entity: 'edge', id, before: previous, after: null });
    else if (previous !== null && next !== null && !canvasEdgesEqual(previous, next)) {
      changes.push({ entity: 'edge', id, before: previous, after: next });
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
export function showsEdgeEndpoints(interaction: InteractionProjection | null): boolean {
  return interaction === null || interaction.type === 'viewport-pan' || interaction.type === 'node-drag';
}

/** @internal */
export function acceptSessionSnapshot(
  snapshot: unknown,
  documentSnapshot: CanvasSnapshot,
  knownNodes?: ReadonlyMap<NodeId, CanvasNode>,
  knownEdges?: ReadonlyMap<EdgeId, CanvasEdge>,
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
  const availableNodeIds: Readonly<{ has(id: string): boolean }> =
    knownNodes ?? new Set(documentSnapshot.nodes.map((node) => node.id));
  const availableEdgeIds: Readonly<{ has(id: string): boolean }> =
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
  knownNodes?: ReadonlyMap<NodeId, CanvasNode>,
  knownEdges?: ReadonlyMap<EdgeId, CanvasEdge>,
): void {
  acceptSessionSnapshot(snapshot, documentSnapshot, knownNodes, knownEdges);
}

function captureSelectionIds<Id extends NodeId | EdgeId>(
  ids: readonly unknown[],
  field: 'nodeIds' | 'edgeIds',
  entity: 'node' | 'edge',
  availableIds: Readonly<{ has(id: string): boolean }>,
): Id[] {
  let previous: string | undefined;
  return captureIndexedArray(
    ids,
    (id) => {
      if (typeof id !== 'string' || id.length === 0) throwInvalidSession('INVALID_SELECTION', { field });
      if (previous === id) throwInvalidSession('DUPLICATE_SELECTION_ID', { field, id });
      if (previous !== undefined && previous > id) throwInvalidSession('NON_CANONICAL_SELECTION', { field });
      if (!availableIds.has(id)) throwInvalidSession('SELECTION_ENTITY_MISSING', { entity, id });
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
