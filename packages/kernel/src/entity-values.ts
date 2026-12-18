import type { CanvasEdge, CanvasNode, EdgeEndpoint, Point, Size } from './contracts';
import { edgeId, nodeId, type EdgeId, type NodeId } from './identifiers';

export function freezeCanvasNode(node: CanvasNode, id: NodeId): CanvasNode {
  const type = node.type;
  const position = node.position;
  const ownedPosition = Object.freeze({ x: position.x, y: position.y });
  const size = node.size;
  const ownedSize = size === undefined ? undefined : Object.freeze({ width: size.width, height: size.height });
  const parentId = node.parentId;
  // Copy and freeze only NodeBraid-owned shells. Arbitrary data intentionally keeps its original reference.
  return Object.freeze({
    id,
    type,
    position: ownedPosition,
    ...(ownedSize === undefined ? {} : { size: ownedSize }),
    ...(parentId === undefined ? {} : { parentId }),
    data: node.data,
  });
}

export function freezeCanvasEdge(edge: CanvasEdge, id: EdgeId): CanvasEdge {
  // Endpoints and waypoints are Kernel-owned values; edge.data remains opaque just like node.data.
  const type = edge.type;
  const source = freezeEdgeEndpoint(edge.source);
  const target = freezeEdgeEndpoint(edge.target);
  const waypoints = freezeEdgeWaypoints(edge.waypoints);
  return Object.freeze({
    id,
    type,
    source,
    target,
    ...(waypoints === undefined ? {} : { waypoints }),
    data: edge.data,
  });
}

export function canvasNodesEqual(left: CanvasNode | null, right: CanvasNode | null): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  if (left.id !== right.id || left.type !== right.type) return false;
  const leftPosition = left.position;
  const rightPosition = right.position;
  if (!Object.is(leftPosition.x, rightPosition.x) || !Object.is(leftPosition.y, rightPosition.y)) return false;
  const leftSize = left.size;
  const rightSize = right.size;
  if (leftSize !== rightSize) {
    if (leftSize === undefined || rightSize === undefined) return false;
    if (!Object.is(leftSize.width, rightSize.width) || !Object.is(leftSize.height, rightSize.height)) return false;
  }
  // The Kernel cannot safely deep-compare arbitrary domain values.
  return left.parentId === right.parentId && Object.is(left.data, right.data);
}

export function canvasEdgesEqual(left: CanvasEdge | null, right: CanvasEdge | null): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  if (left.id !== right.id || left.type !== right.type) return false;
  const leftSource = left.source;
  const rightSource = right.source;
  if (leftSource.nodeId !== rightSource.nodeId || leftSource.portId !== rightSource.portId) return false;
  const leftTarget = left.target;
  const rightTarget = right.target;
  if (leftTarget.nodeId !== rightTarget.nodeId || leftTarget.portId !== rightTarget.portId) return false;
  if (!edgeWaypointsEqual(left.waypoints, right.waypoints)) return false;
  return Object.is(left.data, right.data);
}

export function captureCanvasNodeValue(value: unknown): CanvasNode | undefined {
  if (!isRecord(value)) return undefined;
  const id = value.id;
  if (typeof id !== 'string') return undefined;
  const type = value.type;
  if (typeof type !== 'string' || !('data' in value)) return undefined;
  const position = capturePointValue(value.position);
  if (!position) return undefined;
  const receivedSize = value.size;
  const size = receivedSize === undefined ? undefined : captureSizeValue(receivedSize);
  if (receivedSize !== undefined && size === undefined) return undefined;
  const parentId = value.parentId;
  if (parentId !== undefined && (typeof parentId !== 'string' || parentId.length === 0)) return undefined;
  if (id.length === 0) return undefined;
  return Object.freeze({
    id: nodeId(id),
    type,
    position,
    ...(size === undefined ? {} : { size }),
    ...(parentId === undefined ? {} : { parentId: nodeId(parentId) }),
    // Opaque data keeps its existing preflight or materialization read phase.
    get data() {
      return value.data;
    },
  });
}

export function captureCanvasEdgeValue(value: unknown): CanvasEdge | undefined {
  if (!isRecord(value)) return undefined;
  const id = value.id;
  if (typeof id !== 'string') return undefined;
  const type = value.type;
  if (typeof type !== 'string' || !('data' in value)) return undefined;
  const source = captureEndpointValue(value.source);
  if (!source) return undefined;
  const target = captureEndpointValue(value.target);
  if (!target || id.length === 0) return undefined;
  const receivedWaypoints = value.waypoints;
  let waypoints: readonly Point[] | undefined;
  if (receivedWaypoints !== undefined) {
    waypoints = captureWaypointsValue(receivedWaypoints);
    if (waypoints === undefined) return undefined;
    if (waypoints.length === 0) waypoints = undefined;
  }
  return Object.freeze({
    id: edgeId(id),
    type,
    source,
    target,
    ...(waypoints === undefined ? {} : { waypoints }),
    get data() {
      return value.data;
    },
  });
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function freezeEdgeEndpoint(endpoint: EdgeEndpoint): EdgeEndpoint {
  const nodeId = endpoint.nodeId;
  const portId = endpoint.portId;
  return Object.freeze({
    nodeId,
    ...(portId === undefined ? {} : { portId }),
  });
}

function freezeEdgeWaypoints(waypoints: readonly Point[] | undefined): readonly Point[] | undefined {
  if (waypoints === undefined) return undefined;
  if (!Array.isArray(waypoints)) {
    const invalid = typeof waypoints === 'number' ? undefined : waypoints;
    return Object.freeze([Object.freeze({ x: invalid as unknown as number, y: invalid as unknown as number })]);
  }
  const length = waypoints.length;
  const copied: Point[] = [];
  for (const index of Array.prototype.keys.call({ length })) {
    const point: unknown = waypoints[index];
    if (isRecord(point)) {
      copied.push(Object.freeze({ x: point.x as number, y: point.y as number }));
    } else {
      const invalid = typeof point === 'number' ? undefined : point;
      copied.push(Object.freeze({ x: invalid as unknown as number, y: invalid as unknown as number }));
    }
  }
  return copied.length === 0 ? undefined : Object.freeze(copied);
}

function edgeWaypointsEqual(left: readonly Point[] | undefined, right: readonly Point[] | undefined): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined) return false;
  const length = left.length;
  if (length !== right.length) return false;
  for (let index = 0; index < length; index += 1) {
    const leftPoint = left[index]!;
    const rightPoint = right[index]!;
    if (!Object.is(leftPoint.x, rightPoint.x) || !Object.is(leftPoint.y, rightPoint.y)) return false;
  }
  return true;
}

function captureWaypointsValue(value: unknown): readonly Point[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const length = value.length;
  const captured: Point[] = [];
  for (const index of Array.prototype.keys.call({ length })) {
    const point = capturePointValue(value[index]);
    if (!point) return undefined;
    captured.push(point);
  }
  return Object.freeze(captured);
}

function capturePointValue(value: unknown): Point | undefined {
  if (!isRecord(value)) return undefined;
  const x = value.x;
  if (typeof x !== 'number') return undefined;
  const y = value.y;
  if (typeof y !== 'number') return undefined;
  return Object.freeze({ x, y });
}

function captureSizeValue(value: unknown): Size | undefined {
  if (!isRecord(value)) return undefined;
  const width = value.width;
  if (typeof width !== 'number') return undefined;
  const height = value.height;
  if (typeof height !== 'number') return undefined;
  return Object.freeze({ width, height });
}

function captureEndpointValue(value: unknown): EdgeEndpoint | undefined {
  if (!isRecord(value)) return undefined;
  const id = value.nodeId;
  if (typeof id !== 'string' || id.length === 0) return undefined;
  const portId = value.portId;
  if (portId !== undefined && typeof portId !== 'string') return undefined;
  return Object.freeze({ nodeId: nodeId(id), ...(portId === undefined ? {} : { portId }) });
}
