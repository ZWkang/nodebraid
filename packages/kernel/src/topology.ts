import type { CanvasEdge, CanvasNode, CanvasView, TopologicalSortResult } from './contracts';
import type { NodeId } from './identifiers';
import { throwEntityNotFound } from './kernel-error';
import { compareIds } from './ordering';

/** Returns the direct parent of an existing Node, or undefined if it is a root Node. */
export function getNodeParent(view: CanvasView, id: NodeId): CanvasNode | undefined {
  const query = view.query;
  const node = query.getNode(id);
  if (node === undefined) throwEntityNotFound('node', id);
  const parentId = node.parentId;
  return parentId === undefined ? undefined : query.getNode(parentId);
}

/** Returns all ancestors of an existing Node ordered from immediate parent up to its root. */
export function getNodeAncestors(view: CanvasView, id: NodeId): readonly CanvasNode[] {
  const query = view.query;
  const start = query.getNode(id);
  if (start === undefined) throwEntityNotFound('node', id);
  const ancestors: CanvasNode[] = [];
  const visited = new Set<NodeId>([start.id]);
  let parentId = start.parentId;
  while (parentId !== undefined && !visited.has(parentId)) {
    visited.add(parentId);
    const parent = query.getNode(parentId);
    if (parent === undefined) break;
    ancestors.push(parent);
    parentId = parent.parentId;
  }
  return Object.freeze(ancestors);
}

/** Returns all transitive descendants of an existing Node in canonical NodeId order. */
export function getNodeDescendants(view: CanvasView, id: NodeId): readonly CanvasNode[] {
  const query = view.query;
  const root = query.getNode(id);
  if (root === undefined) throwEntityNotFound('node', id);
  const descendants: CanvasNode[] = [];
  const visited = new Set<NodeId>([root.id]);
  const queue: NodeId[] = [root.id];
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const currentId = queue[cursor]!;
    for (const child of query.getChildren(currentId)) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      descendants.push(child);
      queue.push(child.id);
    }
  }
  return freezeSortedEntities(descendants);
}

/** Returns all Nodes without a parentId in canonical NodeId order. */
export function getRootNodes(view: CanvasView): readonly CanvasNode[] {
  const roots: CanvasNode[] = [];
  for (const node of view.snapshot.nodes) {
    if (node.parentId === undefined) roots.push(node);
  }
  return freezeSortedEntities(roots);
}

/** Returns unique direct predecessor Nodes with an incoming Edge to id, in canonical NodeId order. */
export function getPredecessors(view: CanvasView, id: NodeId): readonly CanvasNode[] {
  const query = view.query;
  const incoming = query.getIncomingEdges(id);
  const seen = new Set<NodeId>();
  const predecessors: CanvasNode[] = [];
  for (const edge of incoming) {
    const sourceId = edge.source.nodeId;
    if (seen.has(sourceId)) continue;
    seen.add(sourceId);
    const sourceNode = query.getNode(sourceId);
    if (sourceNode !== undefined) predecessors.push(sourceNode);
  }
  return freezeSortedEntities(predecessors);
}

/** Returns unique direct successor Nodes with an outgoing Edge from id, in canonical NodeId order. */
export function getSuccessors(view: CanvasView, id: NodeId): readonly CanvasNode[] {
  const query = view.query;
  const outgoing = query.getOutgoingEdges(id);
  const seen = new Set<NodeId>();
  const successors: CanvasNode[] = [];
  for (const edge of outgoing) {
    const targetId = edge.target.nodeId;
    if (seen.has(targetId)) continue;
    seen.add(targetId);
    const targetNode = query.getNode(targetId);
    if (targetNode !== undefined) successors.push(targetNode);
  }
  return freezeSortedEntities(successors);
}

/** Returns all incident Edges attached to the specified Node and Port in canonical EdgeId order. */
export function getEdgesByPort(view: CanvasView, nodeId: NodeId, portId: string): readonly CanvasEdge[] {
  const incident = view.query.getIncidentEdges(nodeId);
  if (typeof portId !== 'string') return Object.freeze([]);
  const matched: CanvasEdge[] = [];
  for (const edge of incident) {
    const source = edge.source;
    const target = edge.target;
    if (
      (source.nodeId === nodeId && source.portId === portId) ||
      (target.nodeId === nodeId && target.portId === portId)
    ) {
      matched.push(edge);
    }
  }
  return freezeSortedEntities(matched);
}

/** Returns all directed Edges from sourceNodeId to targetNodeId in canonical EdgeId order. */
export function getEdgesBetween(view: CanvasView, sourceNodeId: NodeId, targetNodeId: NodeId): readonly CanvasEdge[] {
  const query = view.query;
  const outgoing = query.getOutgoingEdges(sourceNodeId);
  if (query.getNode(targetNodeId) === undefined) throwEntityNotFound('node', targetNodeId);
  const matched: CanvasEdge[] = [];
  for (const edge of outgoing) {
    if (edge.target.nodeId === targetNodeId) matched.push(edge);
  }
  return freezeSortedEntities(matched);
}

/** Computes a deterministic Kahn topological ordering using canonical NodeId min-order tie-breaking. */
export function topologicalSort(view: CanvasView): TopologicalSortResult {
  const { nodes, edges } = view.snapshot;
  const sortedIds = collectSortedNodeIds(nodes);
  const count = sortedIds.length;
  if (count === 0) {
    return Object.freeze({ order: Object.freeze([]), hasCycle: false, remaining: Object.freeze([]) });
  }

  const indexById = indexNodeIds(sortedIds);
  const adjacencySets: Set<number>[] = Array.from({ length: count }, () => new Set<number>());
  const inDegree = new Int32Array(count);

  for (const edge of edges) {
    const source = indexById.get(edge.source.nodeId);
    const target = indexById.get(edge.target.nodeId);
    if (source === undefined || target === undefined) continue;
    const neighbors = adjacencySets[source]!;
    if (!neighbors.has(target)) {
      neighbors.add(target);
      inDegree[target] = inDegree[target]! + 1;
    }
  }

  const readyHeap: number[] = [];
  for (let index = 0; index < count; index += 1) {
    if (inDegree[index] === 0) heapPush(readyHeap, index);
  }

  const order: NodeId[] = [];
  while (readyHeap.length > 0) {
    const current = heapPop(readyHeap);
    order.push(sortedIds[current]!);
    for (const neighbor of adjacencySets[current]!) {
      const nextDegree = inDegree[neighbor]! - 1;
      inDegree[neighbor] = nextDegree;
      if (nextDegree === 0) heapPush(readyHeap, neighbor);
    }
  }

  const remaining: NodeId[] = [];
  if (order.length < count) {
    for (let index = 0; index < count; index += 1) {
      if (inDegree[index]! > 0) remaining.push(sortedIds[index]!);
    }
  }

  return Object.freeze({
    order: Object.freeze(order),
    hasCycle: remaining.length > 0,
    remaining: Object.freeze(remaining),
  });
}

/** Finds all elementary directed cycles in deterministic canonical order (Johnson's algorithm). */
export function findDirectedCycles(view: CanvasView): readonly (readonly NodeId[])[] {
  const { nodes, edges } = view.snapshot;
  const sortedIds = collectSortedNodeIds(nodes);
  const count = sortedIds.length;
  if (count === 0) return Object.freeze([]);

  const indexById = indexNodeIds(sortedIds);
  const selfLoops = new Uint8Array(count);
  const adjacencySets: Set<number>[] = Array.from({ length: count }, () => new Set<number>());

  for (const edge of edges) {
    const source = indexById.get(edge.source.nodeId);
    const target = indexById.get(edge.target.nodeId);
    if (source === undefined || target === undefined) continue;
    if (source === target) {
      selfLoops[source] = 1;
    } else {
      adjacencySets[source]!.add(target);
    }
  }

  const cycles: (readonly NodeId[])[] = [];
  for (let index = 0; index < count; index += 1) {
    if (selfLoops[index] === 1) cycles.push(Object.freeze([sortedIds[index]!]));
  }

  const adjacency: number[][] = adjacencySets.map((set) => [...set].sort((left, right) => left - right));
  const components = findStronglyConnectedComponents(count, adjacency);

  for (const component of components) {
    if (component.length < 2) continue;
    component.sort((left, right) => left - right);
    enumerateComponentCycles(component, adjacency, sortedIds, cycles);
  }

  cycles.sort(compareNodeIdTuples);
  return Object.freeze(cycles);
}

/** Computes weakly connected components with each component and the outer list sorted by canonical NodeId. */
export function getConnectedComponents(view: CanvasView): readonly (readonly NodeId[])[] {
  const { nodes, edges } = view.snapshot;
  const sortedIds = collectSortedNodeIds(nodes);
  const count = sortedIds.length;
  if (count === 0) return Object.freeze([]);

  const indexById = indexNodeIds(sortedIds);
  const undirected: number[][] = Array.from({ length: count }, () => []);
  for (const edge of edges) {
    const source = indexById.get(edge.source.nodeId);
    const target = indexById.get(edge.target.nodeId);
    if (source === undefined || target === undefined || source === target) continue;
    undirected[source]!.push(target);
    undirected[target]!.push(source);
  }

  const visited = new Uint8Array(count);
  const components: (readonly NodeId[])[] = [];
  for (let start = 0; start < count; start += 1) {
    if (visited[start] === 1) continue;
    visited[start] = 1;
    const members: number[] = [start];
    for (let cursor = 0; cursor < members.length; cursor += 1) {
      const current = members[cursor]!;
      for (const neighbor of undirected[current]!) {
        if (visited[neighbor] === 1) continue;
        visited[neighbor] = 1;
        members.push(neighbor);
      }
    }
    members.sort((left, right) => left - right);
    components.push(Object.freeze(members.map((index) => sortedIds[index]!)));
  }

  // Because we start from the lowest unvisited index (canonical NodeId order), components are already sorted.
  return Object.freeze(components);
}

function freezeSortedEntities<Entity extends { readonly id: string }>(entities: Entity[]): readonly Entity[] {
  for (let index = 1; index < entities.length; index += 1) {
    if (compareIds(entities[index - 1]!.id, entities[index]!.id) > 0) {
      entities.sort((left, right) => compareIds(left.id, right.id));
      break;
    }
  }
  return Object.freeze(entities);
}

function collectSortedNodeIds(nodes: readonly CanvasNode[]): NodeId[] {
  const ids = new Array<NodeId>(nodes.length);
  let sorted = true;
  for (let index = 0; index < nodes.length; index += 1) {
    const id = nodes[index]!.id;
    ids[index] = id;
    if (index > 0 && compareIds(ids[index - 1]!, id) > 0) sorted = false;
  }
  if (!sorted) ids.sort(compareIds);
  return ids;
}

function indexNodeIds(sortedIds: readonly NodeId[]): Map<NodeId, number> {
  const map = new Map<NodeId, number>();
  for (let index = 0; index < sortedIds.length; index += 1) {
    map.set(sortedIds[index]!, index);
  }
  return map;
}

function heapPush(heap: number[], value: number): void {
  heap.push(value);
  let child = heap.length - 1;
  while (child > 0) {
    const parent = (child - 1) >>> 1;
    if (heap[parent]! <= heap[child]!) break;
    const temp = heap[parent]!;
    heap[parent] = heap[child]!;
    heap[child] = temp;
    child = parent;
  }
}

function heapPop(heap: number[]): number {
  const top = heap[0]!;
  const last = heap.pop()!;
  if (heap.length > 0) {
    heap[0] = last;
    let parent = 0;
    const length = heap.length;
    while (true) {
      const left = parent * 2 + 1;
      const right = left + 1;
      let smallest = parent;
      if (left < length && heap[left]! < heap[smallest]!) smallest = left;
      if (right < length && heap[right]! < heap[smallest]!) smallest = right;
      if (smallest === parent) break;
      const temp = heap[parent]!;
      heap[parent] = heap[smallest]!;
      heap[smallest] = temp;
      parent = smallest;
    }
  }
  return top;
}

/** Iterative Tarjan strongly connected components algorithm (no recursion limit). */
function findStronglyConnectedComponents(count: number, adjacency: readonly (readonly number[])[]): number[][] {
  const discovery = new Int32Array(count).fill(-1);
  const lowlink = new Int32Array(count);
  const onStack = new Uint8Array(count);
  const tarjanStack: number[] = [];
  const callVertex: number[] = [];
  const callEdge: number[] = [];
  const components: number[][] = [];
  let nextIndex = 0;

  for (let start = 0; start < count; start += 1) {
    if (discovery[start] !== -1) continue;
    discovery[start] = nextIndex;
    lowlink[start] = nextIndex;
    nextIndex += 1;
    tarjanStack.push(start);
    onStack[start] = 1;
    callVertex.push(start);
    callEdge.push(0);

    while (callVertex.length > 0) {
      const top = callVertex.length - 1;
      const vertex = callVertex[top]!;
      const edgeIndex = callEdge[top]!;
      const neighbors = adjacency[vertex]!;

      if (edgeIndex < neighbors.length) {
        callEdge[top] = edgeIndex + 1;
        const neighbor = neighbors[edgeIndex]!;
        if (discovery[neighbor] === -1) {
          discovery[neighbor] = nextIndex;
          lowlink[neighbor] = nextIndex;
          nextIndex += 1;
          tarjanStack.push(neighbor);
          onStack[neighbor] = 1;
          callVertex.push(neighbor);
          callEdge.push(0);
        } else if (onStack[neighbor] === 1 && discovery[neighbor]! < lowlink[vertex]!) {
          lowlink[vertex] = discovery[neighbor]!;
        }
      } else {
        callVertex.pop();
        callEdge.pop();
        if (lowlink[vertex] === discovery[vertex]) {
          const component: number[] = [];
          while (true) {
            const member = tarjanStack.pop()!;
            onStack[member] = 0;
            component.push(member);
            if (member === vertex) break;
          }
          components.push(component);
        }
        if (callVertex.length > 0) {
          const parent = callVertex[callVertex.length - 1]!;
          if (lowlink[vertex]! < lowlink[parent]!) lowlink[parent] = lowlink[vertex]!;
        }
      }
    }
  }
  return components;
}

/** Iterative Johnson circuit enumeration inside one sorted strongly connected component. */
function enumerateComponentCycles(
  component: readonly number[],
  fullAdjacency: readonly (readonly number[])[],
  sortedIds: readonly NodeId[],
  output: (readonly NodeId[])[],
): void {
  const size = component.length;
  const localByGlobal = new Map<number, number>();
  for (let local = 0; local < size; local += 1) {
    localByGlobal.set(component[local]!, local);
  }

  const subAdjacency: number[][] = Array.from({ length: size }, (_, local) => {
    const global = component[local]!;
    const neighbors: number[] = [];
    for (const target of fullAdjacency[global]!) {
      const localTarget = localByGlobal.get(target);
      if (localTarget !== undefined) neighbors.push(localTarget);
    }
    return neighbors;
  });

  const blocked = new Uint8Array(size);
  const blockedMap: Set<number>[] = Array.from({ length: size }, () => new Set<number>());

  const unblock = (start: number): void => {
    const queue: number[] = [start];
    while (queue.length > 0) {
      const current = queue.pop()!;
      if (blocked[current] === 0) continue;
      blocked[current] = 0;
      const dependents = blockedMap[current]!;
      for (const dependent of dependents) {
        if (blocked[dependent] === 1) queue.push(dependent);
      }
      dependents.clear();
    }
  };

  for (let start = 0; start < size - 1; start += 1) {
    // Authentic Johnson (1975): select the non-trivial SCC containing the smallest vertex >= start.
    const inducedSize = size - start;
    const inducedAdj: number[][] = Array.from({ length: inducedSize }, (_, offset) => {
      const filtered: number[] = [];
      for (const target of subAdjacency[start + offset]!) {
        if (target >= start) filtered.push(target - start);
      }
      return filtered;
    });
    const inducedComponents = findStronglyConnectedComponents(inducedSize, inducedAdj);
    let scc: number[] | undefined;
    let minOffset = inducedSize;
    for (const entry of inducedComponents) {
      if (entry.length < 2) continue;
      let entryMin = entry[0]!;
      for (let index = 1; index < entry.length; index += 1) {
        if (entry[index]! < entryMin) entryMin = entry[index]!;
      }
      if (entryMin < minOffset) {
        minOffset = entryMin;
        scc = entry;
      }
    }
    if (scc === undefined) break;

    const cycleStart = start + minOffset;
    const inScc = new Uint8Array(size);
    for (const offset of scc) {
      const vertex = start + offset;
      inScc[vertex] = 1;
      blocked[vertex] = 0;
      blockedMap[vertex]!.clear();
    }

    const sccAdj = new Map<number, number[]>();
    for (const offset of scc) {
      const vertex = start + offset;
      sccAdj.set(
        vertex,
        subAdjacency[vertex]!.filter((target) => inScc[target] === 1),
      );
    }

    const path: number[] = [cycleStart];
    blocked[cycleStart] = 1;
    const frameVertex: number[] = [cycleStart];
    const frameEdge: number[] = [0];
    const frameFound: number[] = [0];

    while (frameVertex.length > 0) {
      const top = frameVertex.length - 1;
      const vertex = frameVertex[top]!;
      const edgeIndex = frameEdge[top]!;
      const neighbors = sccAdj.get(vertex)!;

      if (edgeIndex < neighbors.length) {
        frameEdge[top] = edgeIndex + 1;
        const neighbor = neighbors[edgeIndex]!;
        if (neighbor === cycleStart) {
          output.push(Object.freeze(path.map((local) => sortedIds[component[local]!]!)));
          frameFound[top] = 1;
        } else if (blocked[neighbor] === 0) {
          path.push(neighbor);
          blocked[neighbor] = 1;
          frameVertex.push(neighbor);
          frameEdge.push(0);
          frameFound.push(0);
        }
      } else {
        const found = frameFound[top] === 1;
        frameVertex.pop();
        frameEdge.pop();
        frameFound.pop();
        if (found) {
          unblock(vertex);
        } else {
          for (const neighbor of neighbors) blockedMap[neighbor]!.add(vertex);
        }
        path.pop();
        if (frameVertex.length > 0 && found) {
          frameFound[frameVertex.length - 1] = 1;
        }
      }
    }
    start = cycleStart;
  }
}

function compareNodeIdTuples(left: readonly NodeId[], right: readonly NodeId[]): number {
  const limit = Math.min(left.length, right.length);
  for (let index = 0; index < limit; index += 1) {
    const comparison = compareIds(left[index]!, right[index]!);
    if (comparison !== 0) return comparison;
  }
  return left.length - right.length;
}
