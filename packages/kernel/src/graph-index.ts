import { describeNonFiniteNumber } from '@nodebraid/diagnostics';
import { createSpatialIndex, type SpatialEntry, type SpatialIndex, type WorldBounds } from '@nodebraid/spatial-index';

import type { CanvasEdge, CanvasNode, CanvasQuery, QueryNodesInRectOptions } from './contracts';
import type { EdgeId, NodeId } from './identifiers';
import { KernelError } from './kernel-error';
import { compareIds } from './ordering';

/** Mutable relation indexes for one committed graph or one private Transaction Draft. */
export class GraphIndex {
  readonly #incoming = new Map<NodeId, CanvasEdge[]>();
  readonly #outgoing = new Map<NodeId, CanvasEdge[]>();
  readonly #children = new Map<NodeId, CanvasNode[]>();

  constructor(nodes: ReadonlyMap<NodeId, CanvasNode>, edges: ReadonlyMap<EdgeId, CanvasEdge>) {
    for (const node of nodes.values()) {
      if (node.parentId !== undefined) append(this.#children, node.parentId, node);
    }
    for (const edge of edges.values()) {
      append(this.#outgoing, edge.source.nodeId, edge);
      append(this.#incoming, edge.target.nodeId, edge);
    }
    sortBuckets(this.#children);
    sortBuckets(this.#incoming);
    sortBuckets(this.#outgoing);
  }

  addNode(node: CanvasNode): void {
    if (node.parentId !== undefined) insertSorted(this.#children, node.parentId, node);
  }

  replaceNode(before: CanvasNode, after: CanvasNode): void {
    if (before.parentId !== undefined) removeById(this.#children, before.parentId, before.id);
    if (after.parentId !== undefined) insertSorted(this.#children, after.parentId, after);
  }

  removeNode(node: CanvasNode): void {
    if (node.parentId !== undefined) removeById(this.#children, node.parentId, node.id);
  }

  addEdge(edge: CanvasEdge): void {
    insertSorted(this.#outgoing, edge.source.nodeId, edge);
    insertSorted(this.#incoming, edge.target.nodeId, edge);
  }

  replaceEdge(before: CanvasEdge, after: CanvasEdge): void {
    this.removeEdge(before);
    this.addEdge(after);
  }

  removeEdge(edge: CanvasEdge): void {
    removeById(this.#outgoing, edge.source.nodeId, edge.id);
    removeById(this.#incoming, edge.target.nodeId, edge.id);
  }

  getIncoming(nodeId: NodeId): readonly CanvasEdge[] {
    return frozenCopy(this.#incoming.get(nodeId));
  }

  getOutgoing(nodeId: NodeId): readonly CanvasEdge[] {
    return frozenCopy(this.#outgoing.get(nodeId));
  }

  getIncident(nodeId: NodeId): readonly CanvasEdge[] {
    return Object.freeze(mergeById(this.#incoming.get(nodeId) ?? [], this.#outgoing.get(nodeId) ?? []));
  }

  getChildren(parentId: NodeId): readonly CanvasNode[] {
    return frozenCopy(this.#children.get(parentId));
  }
}

export function createCanvasQuery(
  nodes: ReadonlyMap<NodeId, CanvasNode>,
  edges: ReadonlyMap<EdgeId, CanvasEdge>,
  index: GraphIndex,
  assertOpen: () => void = () => {},
  useLazySpatialIndex = false,
): CanvasQuery {
  let sizedSpatialIndex: SpatialIndex<NodeId> | undefined;
  let unsizedSpatialIndex: SpatialIndex<NodeId> | undefined;

  const requireNode = (id: NodeId): void => {
    if (!nodes.has(id)) {
      throw new KernelError('ENTITY_NOT_FOUND', `Node "${id}" does not exist.`, Object.freeze({ entity: 'node', id }));
    }
  };
  return Object.freeze({
    getNode(id: NodeId) {
      assertOpen();
      return nodes.get(id);
    },
    getEdge(id: EdgeId) {
      assertOpen();
      return edges.get(id);
    },
    getIncomingEdges(id: NodeId) {
      assertOpen();
      requireNode(id);
      return index.getIncoming(id);
    },
    getOutgoingEdges(id: NodeId) {
      assertOpen();
      requireNode(id);
      return index.getOutgoing(id);
    },
    getIncidentEdges(id: NodeId) {
      assertOpen();
      requireNode(id);
      return index.getIncident(id);
    },
    getChildren(id: NodeId) {
      assertOpen();
      requireNode(id);
      return index.getChildren(id);
    },
    queryNodesInRect(rect: WorldBounds, options?: QueryNodesInRectOptions): readonly CanvasNode[] {
      assertOpen();
      const bounds = captureQueryRect(rect);
      const includeUnsized = captureIncludeUnsized(options);
      if (!useLazySpatialIndex) {
        return Object.freeze(scanNodesInRect(nodes, bounds, includeUnsized));
      }
      if (sizedSpatialIndex === undefined) {
        sizedSpatialIndex = buildNodeSpatialIndex(nodes, true);
      }
      const sizedMatches = sizedSpatialIndex.queryRect(bounds).map((id) => nodes.get(id)!);
      if (!includeUnsized) return Object.freeze(sizedMatches);
      if (unsizedSpatialIndex === undefined) {
        unsizedSpatialIndex = buildNodeSpatialIndex(nodes, false);
      }
      const unsizedMatches = unsizedSpatialIndex.queryRect(bounds).map((id) => nodes.get(id)!);
      if (unsizedMatches.length === 0) return Object.freeze(sizedMatches);
      if (sizedMatches.length === 0) return Object.freeze(unsizedMatches);
      return Object.freeze(mergeById(sizedMatches, unsizedMatches));
    },
  });
}

interface Identified {
  readonly id: string;
}

function append<Key, Value>(buckets: Map<Key, Value[]>, key: Key, value: Value): void {
  const bucket = buckets.get(key);
  if (bucket === undefined) buckets.set(key, [value]);
  else bucket.push(value);
}

function sortBuckets<Key, Value extends Identified>(buckets: Map<Key, Value[]>): void {
  for (const bucket of buckets.values()) bucket.sort((left, right) => compareIds(left.id, right.id));
}

function insertSorted<Key, Value extends Identified>(buckets: Map<Key, Value[]>, key: Key, value: Value): void {
  const bucket = buckets.get(key);
  if (bucket === undefined) {
    buckets.set(key, [value]);
    return;
  }
  let low = 0;
  let high = bucket.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (compareIds(bucket[middle]!.id, value.id) < 0) low = middle + 1;
    else high = middle;
  }
  bucket.splice(low, 0, value);
}

function removeById<Key, Value extends Identified>(buckets: Map<Key, Value[]>, key: Key, id: string): void {
  const bucket = buckets.get(key);
  if (bucket === undefined) return;
  const index = bucket.findIndex((value) => value.id === id);
  if (index >= 0) bucket.splice(index, 1);
  if (bucket.length === 0) buckets.delete(key);
}

function frozenCopy<Value>(values: readonly Value[] | undefined): readonly Value[] {
  return Object.freeze(values === undefined ? [] : [...values]);
}

function mergeById<Value extends Identified>(left: readonly Value[], right: readonly Value[]): Value[] {
  const merged: Value[] = [];
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < left.length || rightIndex < right.length) {
    const leftValue = left[leftIndex];
    const rightValue = right[rightIndex];
    if (leftValue === undefined) {
      merged.push(rightValue!);
      rightIndex += 1;
    } else if (rightValue === undefined) {
      merged.push(leftValue);
      leftIndex += 1;
    } else {
      const comparison = compareIds(leftValue.id, rightValue.id);
      if (comparison <= 0) {
        merged.push(leftValue);
        leftIndex += 1;
      }
      if (comparison >= 0) {
        if (comparison > 0) merged.push(rightValue);
        rightIndex += 1;
      }
    }
  }
  return merged;
}

function buildNodeSpatialIndex(nodes: ReadonlyMap<NodeId, CanvasNode>, sizedOnly: boolean): SpatialIndex<NodeId> {
  const spatialIndex = createSpatialIndex<NodeId>();
  const entries: SpatialEntry<NodeId>[] = [];
  for (const node of nodes.values()) {
    if (sizedOnly) {
      if (node.size === undefined) continue;
      entries.push({
        id: node.id,
        bounds: {
          minX: node.position.x,
          minY: node.position.y,
          maxX: Math.min(Number.MAX_VALUE, node.position.x + node.size.width),
          maxY: Math.min(Number.MAX_VALUE, node.position.y + node.size.height),
        },
      });
    } else {
      if (node.size !== undefined) continue;
      entries.push({
        id: node.id,
        bounds: {
          minX: node.position.x,
          minY: node.position.y,
          maxX: node.position.x,
          maxY: node.position.y,
        },
      });
    }
  }
  spatialIndex.bulkLoad(entries);
  return spatialIndex;
}

function scanNodesInRect(
  nodes: ReadonlyMap<NodeId, CanvasNode>,
  rect: WorldBounds,
  includeUnsized: boolean,
): CanvasNode[] {
  const matches: CanvasNode[] = [];
  for (const node of nodes.values()) {
    const x = node.position.x;
    const y = node.position.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (node.size === undefined) {
      if (!includeUnsized) continue;
      if (x <= rect.maxX && x >= rect.minX && y <= rect.maxY && y >= rect.minY) matches.push(node);
      continue;
    }
    const { width, height } = node.size;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0) continue;
    const maxX = Math.min(Number.MAX_VALUE, x + width);
    const maxY = Math.min(Number.MAX_VALUE, y + height);
    if (x <= rect.maxX && maxX >= rect.minX && y <= rect.maxY && maxY >= rect.minY) matches.push(node);
  }
  return matches.sort((left, right) => compareIds(left.id, right.id));
}

function captureQueryRect(value: unknown): WorldBounds {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new KernelError(
      'INVALID_QUERY_RECT',
      'Query rect must be a plain bounds object.',
      Object.freeze({ issue: 'INVALID_RECT', receivedType: describeValueType(value) }),
    );
  }
  const record = value as Record<string, unknown>;
  const minX = captureFiniteCoordinate(record.minX, 'minX');
  const minY = captureFiniteCoordinate(record.minY, 'minY');
  const maxX = captureFiniteCoordinate(record.maxX, 'maxX');
  const maxY = captureFiniteCoordinate(record.maxY, 'maxY');
  if (minX > maxX) {
    throw new KernelError(
      'INVALID_QUERY_RECT',
      'Query rect minX must not exceed maxX.',
      Object.freeze({ issue: 'INVERTED_BOUNDS', axis: 'x', minX, maxX }),
    );
  }
  if (minY > maxY) {
    throw new KernelError(
      'INVALID_QUERY_RECT',
      'Query rect minY must not exceed maxY.',
      Object.freeze({ issue: 'INVERTED_BOUNDS', axis: 'y', minY, maxY }),
    );
  }
  return { minX, minY, maxX, maxY };
}

function captureFiniteCoordinate(value: unknown, field: 'minX' | 'minY' | 'maxX' | 'maxY'): number {
  if (typeof value !== 'number') {
    throw new KernelError(
      'INVALID_QUERY_RECT',
      `Query rect ${field} must be a finite number.`,
      Object.freeze({ issue: 'INVALID_COORDINATE', field, receivedType: describeValueType(value) }),
    );
  }
  if (!Number.isFinite(value)) {
    throw new KernelError(
      'INVALID_QUERY_RECT',
      `Query rect ${field} must be finite.`,
      Object.freeze({ issue: 'NON_FINITE_COORDINATE', field, receivedNumber: describeNonFiniteNumber(value) }),
    );
  }
  return value === 0 ? 0 : value;
}

function captureIncludeUnsized(options: unknown): boolean {
  if (options === undefined) return false;
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw new KernelError(
      'INVALID_QUERY_RECT',
      'Query options must be an object when provided.',
      Object.freeze({ issue: 'INVALID_OPTIONS', receivedType: describeValueType(options) }),
    );
  }
  const includeUnsized = (options as Record<string, unknown>).includeUnsized;
  if (includeUnsized === undefined) return false;
  if (typeof includeUnsized !== 'boolean') {
    throw new KernelError(
      'INVALID_QUERY_RECT',
      'Query option includeUnsized must be a boolean when provided.',
      Object.freeze({
        issue: 'INVALID_OPTION_VALUE',
        field: 'includeUnsized',
        receivedType: describeValueType(includeUnsized),
      }),
    );
  }
  return includeUnsized;
}

function describeValueType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}
