import { describeNonFiniteNumber } from '@nodebraid/diagnostics';
import { createSpatialIndex, type SpatialEntry, type SpatialIndex, type WorldBounds } from '@nodebraid/spatial-index';

import type { CanvasEdge, CanvasNode, CanvasQuery, QueryNodesInRectOptions } from './contracts';
import type { EdgeId, NodeId } from './identifiers';
import { KernelError, throwEntityNotFound } from './kernel-error';
import { compareIds } from './ordering';
import type { EntityLookup } from './paged-entities';

const EMPTY_ARRAY: readonly never[] = Object.freeze([]);

/**
 * ID-only lazy spatial index slot shared across committed CanvasViews whose
 * node membership and geometry (position/size/measured state) are unchanged.
 * Holds only a SpatialIndex<NodeId> and never retains any CanvasView or entity table.
 */
export interface SpatialIndexSlot {
  index: SpatialIndex<NodeId> | undefined;
}

export interface NodeSpatialIndexSlots {
  readonly sized: SpatialIndexSlot;
  readonly unsized: SpatialIndexSlot;
}

export function createSpatialIndexSlot(): SpatialIndexSlot {
  return { index: undefined };
}

let spatialIndexBuildCount = 0;

/** @internal */
export function getSpatialIndexBuildCount(): number {
  return spatialIndexBuildCount;
}

/** Copy-on-write sorted relation map shared immutably across committed Views and forked on Transaction writes. */
class RelationBuckets<Key, Value extends string> {
  #map: Map<Key, Value[]>;
  #mapOwned = false;
  #ownedBuckets: Set<Key> | null = null;

  constructor(source?: Map<Key, Value[]>) {
    this.#map = source ?? new Map<Key, Value[]>();
  }

  get mutated(): boolean {
    return this.#mapOwned;
  }

  fork(): RelationBuckets<Key, Value> {
    this.seal();
    return new RelationBuckets(this.#map);
  }

  seal(): void {
    this.#mapOwned = false;
    this.#ownedBuckets = null;
  }

  peek(key: Key): readonly Value[] | undefined {
    return this.#map.get(key);
  }

  insert(key: Key, value: Value): void {
    const map = this.#ensureMap();
    const bucket = this.#ownBucket(key);
    if (bucket === undefined) {
      map.set(key, [value]);
      this.#ownedBuckets!.add(key);
      return;
    }
    insertSortedId(bucket, value);
  }

  remove(key: Key, id: Value): void {
    if (!this.#map.has(key)) return;
    const bucket = this.#ownBucket(key);
    if (bucket === undefined) return;
    const index = findIdIndex(bucket, id);
    if (index >= 0) bucket.splice(index, 1);
    if (bucket.length === 0) {
      this.#map.delete(key);
      this.#ownedBuckets!.delete(key);
    }
  }

  #ensureMap(): Map<Key, Value[]> {
    if (!this.#mapOwned) {
      this.#map = new Map(this.#map);
      this.#mapOwned = true;
      this.#ownedBuckets = new Set();
    }
    return this.#map;
  }

  #ownBucket(key: Key): Value[] | undefined {
    const map = this.#ensureMap();
    const bucket = map.get(key);
    if (bucket === undefined) return undefined;
    if (this.#ownedBuckets!.has(key)) return bucket;
    const copy = bucket.slice();
    map.set(key, copy);
    this.#ownedBuckets!.add(key);
    return copy;
  }
}

/** Copy-on-write relation indexes for one committed graph or one private Transaction Draft. */
export class GraphIndex {
  readonly #incoming: RelationBuckets<NodeId, EdgeId>;
  readonly #outgoing: RelationBuckets<NodeId, EdgeId>;
  readonly #children: RelationBuckets<NodeId, NodeId>;

  constructor(
    incoming = new RelationBuckets<NodeId, EdgeId>(),
    outgoing = new RelationBuckets<NodeId, EdgeId>(),
    children = new RelationBuckets<NodeId, NodeId>(),
  ) {
    this.#incoming = incoming;
    this.#outgoing = outgoing;
    this.#children = children;
  }

  get mutated(): boolean {
    return this.#incoming.mutated || this.#outgoing.mutated || this.#children.mutated;
  }

  fork(): GraphIndex {
    return new GraphIndex(this.#incoming.fork(), this.#outgoing.fork(), this.#children.fork());
  }

  seal(): void {
    this.#incoming.seal();
    this.#outgoing.seal();
    this.#children.seal();
  }

  addNode(node: CanvasNode): void {
    if (node.parentId !== undefined) this.#children.insert(node.parentId, node.id);
  }

  replaceNode(before: CanvasNode, after: CanvasNode): void {
    if (before.parentId === after.parentId) return;
    if (before.parentId !== undefined) this.#children.remove(before.parentId, before.id);
    if (after.parentId !== undefined) this.#children.insert(after.parentId, after.id);
  }

  removeNode(node: CanvasNode): void {
    if (node.parentId !== undefined) this.#children.remove(node.parentId, node.id);
  }

  addEdge(edge: CanvasEdge): void {
    this.#outgoing.insert(edge.source.nodeId, edge.id);
    this.#incoming.insert(edge.target.nodeId, edge.id);
  }

  replaceEdge(before: CanvasEdge, after: CanvasEdge): void {
    if (before.source.nodeId !== after.source.nodeId) {
      this.#outgoing.remove(before.source.nodeId, before.id);
      this.#outgoing.insert(after.source.nodeId, after.id);
    }
    if (before.target.nodeId !== after.target.nodeId) {
      this.#incoming.remove(before.target.nodeId, before.id);
      this.#incoming.insert(after.target.nodeId, after.id);
    }
  }

  removeEdge(edge: CanvasEdge): void {
    this.#outgoing.remove(edge.source.nodeId, edge.id);
    this.#incoming.remove(edge.target.nodeId, edge.id);
  }

  peekIncoming(nodeId: NodeId): readonly EdgeId[] | undefined {
    return this.#incoming.peek(nodeId);
  }

  peekOutgoing(nodeId: NodeId): readonly EdgeId[] | undefined {
    return this.#outgoing.peek(nodeId);
  }

  peekChildren(parentId: NodeId): readonly NodeId[] | undefined {
    return this.#children.peek(parentId);
  }

  getIncoming(nodeId: NodeId, edges: EntityLookup<EdgeId, CanvasEdge>): readonly CanvasEdge[] {
    return resolveFrozenEntities(this.#incoming.peek(nodeId), edges);
  }

  getOutgoing(nodeId: NodeId, edges: EntityLookup<EdgeId, CanvasEdge>): readonly CanvasEdge[] {
    return resolveFrozenEntities(this.#outgoing.peek(nodeId), edges);
  }

  getIncident(nodeId: NodeId, edges: EntityLookup<EdgeId, CanvasEdge>): readonly CanvasEdge[] {
    const incoming = this.#incoming.peek(nodeId);
    const outgoing = this.#outgoing.peek(nodeId);
    if (incoming === undefined || incoming.length === 0) return resolveFrozenEntities(outgoing, edges);
    if (outgoing === undefined || outgoing.length === 0) return resolveFrozenEntities(incoming, edges);
    return Object.freeze(mergeIdsToEntities(incoming, outgoing, edges));
  }

  getChildren(parentId: NodeId, nodes: EntityLookup<NodeId, CanvasNode>): readonly CanvasNode[] {
    return resolveFrozenEntities(this.#children.peek(parentId), nodes);
  }
}

export function createCanvasQuery(
  nodes: EntityLookup<NodeId, CanvasNode>,
  edges: EntityLookup<EdgeId, CanvasEdge>,
  index: GraphIndex,
  assertOpen: () => void = noop,
  useLazySpatialIndex = false,
  spatialSlots?: NodeSpatialIndexSlots,
): CanvasQuery {
  return createDraftCanvasQuery(
    () => nodes,
    () => edges,
    index,
    assertOpen,
    useLazySpatialIndex,
    spatialSlots,
  );
}

export function createDraftCanvasQuery(
  getNodes: () => EntityLookup<NodeId, CanvasNode>,
  getEdges: () => EntityLookup<EdgeId, CanvasEdge>,
  index: GraphIndex,
  assertOpen: () => void = noop,
  useLazySpatialIndex = false,
  spatialSlots?: NodeSpatialIndexSlots,
): CanvasQuery {
  const sizedSlot = spatialSlots?.sized ?? createSpatialIndexSlot();
  const unsizedSlot = spatialSlots?.unsized ?? createSpatialIndexSlot();

  const requireNode = (id: NodeId): void => {
    if (!getNodes().has(id)) {
      throwEntityNotFound('node', id);
    }
  };
  return Object.freeze({
    getNode(id: NodeId) {
      assertOpen();
      return getNodes().get(id);
    },
    getEdge(id: EdgeId) {
      assertOpen();
      return getEdges().get(id);
    },
    getIncomingEdges(id: NodeId) {
      assertOpen();
      requireNode(id);
      return index.getIncoming(id, getEdges());
    },
    getOutgoingEdges(id: NodeId) {
      assertOpen();
      requireNode(id);
      return index.getOutgoing(id, getEdges());
    },
    getIncidentEdges(id: NodeId) {
      assertOpen();
      requireNode(id);
      return index.getIncident(id, getEdges());
    },
    getChildren(id: NodeId) {
      assertOpen();
      requireNode(id);
      return index.getChildren(id, getNodes());
    },
    queryNodesInRect(rect: WorldBounds, options?: QueryNodesInRectOptions): readonly CanvasNode[] {
      assertOpen();
      const bounds = captureQueryRect(rect);
      const includeUnsized = captureIncludeUnsized(options);
      const nodes = getNodes();
      if (!useLazySpatialIndex) {
        return Object.freeze(scanNodesInRect(nodes, bounds, includeUnsized));
      }
      if (sizedSlot.index === undefined) {
        sizedSlot.index = buildNodeSpatialIndex(nodes, true);
      }
      const sizedIds = sizedSlot.index.queryRect(bounds);
      const sizedMatches = new Array<CanvasNode>(sizedIds.length);
      for (let i = 0; i < sizedIds.length; i += 1) {
        sizedMatches[i] = nodes.get(sizedIds[i]!)!;
      }
      if (!includeUnsized) return Object.freeze(sizedMatches);
      if (unsizedSlot.index === undefined) {
        unsizedSlot.index = buildNodeSpatialIndex(nodes, false);
      }
      const unsizedIds = unsizedSlot.index.queryRect(bounds);
      if (unsizedIds.length === 0) return Object.freeze(sizedMatches);
      const unsizedMatches = new Array<CanvasNode>(unsizedIds.length);
      for (let i = 0; i < unsizedIds.length; i += 1) {
        unsizedMatches[i] = nodes.get(unsizedIds[i]!)!;
      }
      if (sizedMatches.length === 0) return Object.freeze(unsizedMatches);
      return Object.freeze(mergeById(sizedMatches, unsizedMatches));
    },
  });
}

function noop(): void {}

function findIdIndex<Value extends string>(bucket: readonly Value[], id: Value): number {
  let low = 0;
  let high = bucket.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const comparison = compareIds(bucket[middle]!, id);
    if (comparison === 0) return middle;
    if (comparison < 0) low = middle + 1;
    else high = middle - 1;
  }
  return -1;
}

function insertSortedId<Value extends string>(bucket: Value[], value: Value): void {
  let low = 0;
  let high = bucket.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (compareIds(bucket[middle]!, value) < 0) low = middle + 1;
    else high = middle;
  }
  bucket.splice(low, 0, value);
}

function resolveFrozenEntities<Id extends string, Entity>(
  ids: readonly Id[] | undefined,
  entities: EntityLookup<Id, Entity>,
): readonly Entity[] {
  if (ids === undefined || ids.length === 0) return EMPTY_ARRAY;
  const resolved = new Array<Entity>(ids.length);
  for (let index = 0; index < ids.length; index += 1) {
    resolved[index] = entities.get(ids[index]!)!;
  }
  return Object.freeze(resolved);
}

function mergeIdsToEntities<Id extends string, Entity>(
  left: readonly Id[],
  right: readonly Id[],
  entities: EntityLookup<Id, Entity>,
): Entity[] {
  const merged: Entity[] = [];
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < left.length || rightIndex < right.length) {
    const leftId = left[leftIndex];
    const rightId = right[rightIndex];
    if (leftId === undefined) {
      merged.push(entities.get(rightId!)!);
      rightIndex += 1;
    } else if (rightId === undefined) {
      merged.push(entities.get(leftId)!);
      leftIndex += 1;
    } else {
      const comparison = compareIds(leftId, rightId);
      if (comparison <= 0) {
        merged.push(entities.get(leftId)!);
        leftIndex += 1;
      }
      if (comparison >= 0) {
        if (comparison > 0) merged.push(entities.get(rightId)!);
        rightIndex += 1;
      }
    }
  }
  return merged;
}

function mergeById<Value extends { readonly id: string }>(left: readonly Value[], right: readonly Value[]): Value[] {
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

function buildNodeSpatialIndex(nodes: EntityLookup<NodeId, CanvasNode>, sizedOnly: boolean): SpatialIndex<NodeId> {
  spatialIndexBuildCount += 1;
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
  nodes: EntityLookup<NodeId, CanvasNode>,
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
      Object.freeze({ issue: 'INVALID_RECT', receivedType: describeQueryValueType(value) }),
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
      Object.freeze({ issue: 'INVALID_COORDINATE', field, receivedType: describeQueryValueType(value) }),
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
      Object.freeze({ issue: 'INVALID_OPTIONS', receivedType: describeQueryValueType(options) }),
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
        receivedType: describeQueryValueType(includeUnsized),
      }),
    );
  }
  return includeUnsized;
}

function describeQueryValueType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}
