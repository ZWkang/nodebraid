import type { CanvasEdge, CanvasNode, CanvasQuery } from './contracts';
import type { EdgeId, NodeId } from './identifiers';
import { throwEntityNotFound } from './kernel-error';
import { compareIds, findIndexById } from './ordering';

interface Identified {
  readonly id: string;
}

/** Copy-on-write sorted relation map shared immutably across committed Views and forked on Transaction writes. */
class RelationBuckets<Key, Value extends Identified> {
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

  getFrozen(key: Key): readonly Value[] {
    return frozenCopy(this.#map.get(key));
  }

  insert(key: Key, value: Value): void {
    const map = this.#ensureMap();
    const bucket = this.#ownBucket(key);
    if (bucket === undefined) {
      map.set(key, [value]);
      this.#ownedBuckets!.add(key);
      return;
    }
    insertSorted(bucket, value);
  }

  replaceSameKey(key: Key, value: Value): void {
    const bucket = this.#ownBucket(key);
    if (bucket === undefined) {
      this.insert(key, value);
      return;
    }
    const index = findIndexById(bucket, value.id);
    if (index >= 0) bucket[index] = value;
    else insertSorted(bucket, value);
  }

  remove(key: Key, id: string): void {
    if (!this.#map.has(key)) return;
    const bucket = this.#ownBucket(key);
    if (bucket === undefined) return;
    const index = findIndexById(bucket, id);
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
  readonly #incoming: RelationBuckets<NodeId, CanvasEdge>;
  readonly #outgoing: RelationBuckets<NodeId, CanvasEdge>;
  readonly #children: RelationBuckets<NodeId, CanvasNode>;

  constructor(
    incoming = new RelationBuckets<NodeId, CanvasEdge>(),
    outgoing = new RelationBuckets<NodeId, CanvasEdge>(),
    children = new RelationBuckets<NodeId, CanvasNode>(),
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
    if (node.parentId !== undefined) this.#children.insert(node.parentId, node);
  }

  replaceNode(before: CanvasNode, after: CanvasNode): void {
    if (before.parentId === undefined && after.parentId === undefined) return;
    if (before.parentId === after.parentId) {
      this.#children.replaceSameKey(after.parentId!, after);
      return;
    }
    if (before.parentId !== undefined) this.#children.remove(before.parentId, before.id);
    if (after.parentId !== undefined) this.#children.insert(after.parentId, after);
  }

  removeNode(node: CanvasNode): void {
    if (node.parentId !== undefined) this.#children.remove(node.parentId, node.id);
  }

  addEdge(edge: CanvasEdge): void {
    this.#outgoing.insert(edge.source.nodeId, edge);
    this.#incoming.insert(edge.target.nodeId, edge);
  }

  replaceEdge(before: CanvasEdge, after: CanvasEdge): void {
    if (before.source.nodeId === after.source.nodeId) {
      this.#outgoing.replaceSameKey(after.source.nodeId, after);
    } else {
      this.#outgoing.remove(before.source.nodeId, before.id);
      this.#outgoing.insert(after.source.nodeId, after);
    }
    if (before.target.nodeId === after.target.nodeId) {
      this.#incoming.replaceSameKey(after.target.nodeId, after);
    } else {
      this.#incoming.remove(before.target.nodeId, before.id);
      this.#incoming.insert(after.target.nodeId, after);
    }
  }

  removeEdge(edge: CanvasEdge): void {
    this.#outgoing.remove(edge.source.nodeId, edge.id);
    this.#incoming.remove(edge.target.nodeId, edge.id);
  }

  peekIncoming(nodeId: NodeId): readonly CanvasEdge[] | undefined {
    return this.#incoming.peek(nodeId);
  }

  peekOutgoing(nodeId: NodeId): readonly CanvasEdge[] | undefined {
    return this.#outgoing.peek(nodeId);
  }

  peekChildren(parentId: NodeId): readonly CanvasNode[] | undefined {
    return this.#children.peek(parentId);
  }

  getIncoming(nodeId: NodeId): readonly CanvasEdge[] {
    return this.#incoming.getFrozen(nodeId);
  }

  getOutgoing(nodeId: NodeId): readonly CanvasEdge[] {
    return this.#outgoing.getFrozen(nodeId);
  }

  getIncident(nodeId: NodeId): readonly CanvasEdge[] {
    return Object.freeze(mergeById(this.#incoming.peek(nodeId) ?? [], this.#outgoing.peek(nodeId) ?? []));
  }

  getChildren(parentId: NodeId): readonly CanvasNode[] {
    return this.#children.getFrozen(parentId);
  }
}

export function createCanvasQuery(
  nodes: ReadonlyMap<NodeId, CanvasNode>,
  edges: ReadonlyMap<EdgeId, CanvasEdge>,
  index: GraphIndex,
): CanvasQuery {
  return createDraftCanvasQuery(
    () => nodes,
    () => edges,
    index,
    noop,
  );
}

export function createDraftCanvasQuery(
  getNodes: () => ReadonlyMap<NodeId, CanvasNode>,
  getEdges: () => ReadonlyMap<EdgeId, CanvasEdge>,
  index: GraphIndex,
  assertOpen: () => void,
): CanvasQuery {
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
  });
}

function noop(): void {}

function insertSorted<Value extends Identified>(bucket: Value[], value: Value): void {
  let low = 0;
  let high = bucket.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (compareIds(bucket[middle]!.id, value.id) < 0) low = middle + 1;
    else high = middle;
  }
  bucket.splice(low, 0, value);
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
