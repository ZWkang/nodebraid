import {
  edgeId,
  type CanvasEdge,
  type CanvasNode,
  type CanvasView,
  type EdgeEndpoint,
  type Point,
} from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { defineCommand, type CommandHandler } from '@nodebraid/plugin-command';
import type { KernelService } from '@nodebraid/plugin-kernel';

import { isRecord } from './canvas-value-validation';
import type { UpdateEdgeWaypointsInput, UpdateEdgeWaypointsResult } from './contracts';
import { snapCoordinate, type GridSnap } from './grid-snap';
import { InteractionError } from './interaction-error';

export const updateEdgeWaypointsCommand = defineCommand<UpdateEdgeWaypointsInput, UpdateEdgeWaypointsResult>(
  'interaction.edge.waypoints.update',
);

/** @internal */
export function createUpdateEdgeWaypointsHandler(
  kernel: KernelService,
): CommandHandler<UpdateEdgeWaypointsInput, UpdateEdgeWaypointsResult> {
  return (input, execution) => {
    execution.signal.throwIfAborted();
    const captured = captureUpdateEdgeWaypointsInput(input);
    return kernel.transact(
      (transaction) => {
        const edge = transaction.query.getEdge(captured.edgeId);
        if (!edge || !waypointsEqual(edge.waypoints, captured.baseWaypoints)) {
          throw new InteractionError(
            'STALE_GESTURE',
            'Update Edge Waypoints Command source edge or waypoints are stale.',
          );
        }
        if (waypointsEqual(captured.waypoints, captured.baseWaypoints)) {
          return;
        }
        const nextEdge: CanvasEdge =
          captured.waypoints === undefined
            ? {
                id: edge.id,
                type: edge.type,
                source: edge.source,
                target: edge.target,
                data: edge.data,
              }
            : {
                ...edge,
                waypoints: captured.waypoints,
              };
        transaction.edges.replace(captured.edgeId, nextEdge);
      },
      { origin: 'interaction', commandId: execution.commandId },
    );
  };
}

/** @internal */
export function waypointsEqual(left: readonly Point[] | undefined, right: readonly Point[] | undefined): boolean {
  const leftLen = left?.length ?? 0;
  const rightLen = right?.length ?? 0;
  if (leftLen !== rightLen) return false;
  for (let index = 0; index < leftLen; index += 1) {
    const a = left![index]!;
    const b = right![index]!;
    if (a.x !== b.x || a.y !== b.y) return false;
  }
  return true;
}

/** @internal */
export function computeSnappedWaypoint(point: Point, gridSnap: GridSnap): Point {
  const x = gridSnap.enabled ? snapCoordinate(point.x, gridSnap.step) : point.x;
  const y = gridSnap.enabled ? snapCoordinate(point.y, gridSnap.step) : point.y;
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return Object.freeze({ x: normalizeZero(point.x), y: normalizeZero(point.y) });
  }
  return Object.freeze({ x: normalizeZero(x), y: normalizeZero(y) });
}

/** @internal */
export function resolveWaypointInsertIndex(
  edge: CanvasEdge,
  view: CanvasView,
  ports: PortSnapshot,
  worldPoint: Point,
): number {
  const waypoints = edge.waypoints;
  if (!waypoints || waypoints.length === 0) return 0;
  const sourcePoint = resolveEndpointWorldPoint(view.query.getNode(edge.source.nodeId), edge.source, 'source', ports);
  const targetPoint = resolveEndpointWorldPoint(view.query.getNode(edge.target.nodeId), edge.target, 'target', ports);
  const vertices: Point[] = [sourcePoint, ...waypoints, targetPoint];
  let bestIndex = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < vertices.length - 1; index += 1) {
    const distance = distanceToSegment(worldPoint, vertices[index]!, vertices[index + 1]!);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  }
  return bestIndex;
}

function resolveEndpointWorldPoint(
  node: CanvasNode | undefined,
  endpoint: EdgeEndpoint,
  role: 'source' | 'target',
  ports: PortSnapshot,
): Point {
  if (!node) return { x: 0, y: 0 };
  if (!node.size) return node.position;
  if (endpoint.portId !== undefined) {
    const nodePorts = ports.nodes.find((entry) => entry.nodeId === node.id);
    const port = nodePorts?.ports.find((candidate) => candidate.id === endpoint.portId);
    if (port) {
      const side = port.side ?? (port.role === 'source' ? 'right' : 'left');
      const offset = port.offset ?? 0.5;
      switch (side) {
        case 'top':
          return { x: node.position.x + node.size.width * offset, y: node.position.y };
        case 'bottom':
          return { x: node.position.x + node.size.width * offset, y: node.position.y + node.size.height };
        case 'left':
          return { x: node.position.x, y: node.position.y + node.size.height * offset };
        case 'right':
          return { x: node.position.x + node.size.width, y: node.position.y + node.size.height * offset };
      }
    }
  }
  return {
    x: role === 'source' ? node.position.x + node.size.width : node.position.x,
    y: node.position.y + node.size.height / 2,
  };
}

function distanceToSegment(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq <= 0 || !Number.isFinite(lengthSq)) {
    return Math.hypot(point.x - start.x, point.y - start.y);
  }
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSq));
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

function captureUpdateEdgeWaypointsInput(value: unknown): UpdateEdgeWaypointsInput {
  if (!isRecord(value)) throwInvalidWaypointsInput();
  const id = value.edgeId;
  if (typeof id !== 'string' || id.length === 0) throwInvalidWaypointsInput();
  const baseWaypoints = captureOptionalWaypoints(value.baseWaypoints);
  const waypoints = captureOptionalWaypoints(value.waypoints);
  return {
    edgeId: edgeId(id),
    baseWaypoints,
    waypoints,
  };
}

function captureOptionalWaypoints(value: unknown): readonly Point[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throwInvalidWaypointsInput();
  const length = +value.length;
  if (!Number.isInteger(length) || length < 0) throwInvalidWaypointsInput();
  if (length === 0) return undefined;
  const captured: Point[] = [];
  for (const index of Array.prototype.keys.call({ length })) {
    const item = Object.hasOwn(value, index) ? value[index] : undefined;
    if (!isRecord(item)) throwInvalidWaypointsInput();
    const x = item.x;
    const y = item.y;
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
      throw new InteractionError('INVALID_WAYPOINTS', 'Update Edge Waypoints Command points must be finite.');
    }
    captured.push(Object.freeze({ x: normalizeZero(x), y: normalizeZero(y) }));
  }
  return Object.freeze(captured);
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function throwInvalidWaypointsInput(): never {
  throw new InteractionError('INVALID_WAYPOINTS', 'Update Edge Waypoints Command input is malformed.');
}
