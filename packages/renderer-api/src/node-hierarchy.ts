import type { CanvasNode, GraphChange, NodeId } from '@nodebraid/kernel';

/** @internal Readonly entity lookup compatible with Map and overlay lookups. */
export interface ReadonlyNodeLookup {
  get(id: NodeId): CanvasNode | undefined;
  has(id: NodeId): boolean;
}

/** @internal Derived parent-child depth and container topology for one accepted Document snapshot. */
export interface NodeHierarchy {
  readonly depths: ReadonlyMap<NodeId, number>;
  readonly containerIds: ReadonlySet<NodeId>;
  readonly hasNesting: boolean;
}

/** @internal Shared singleton for flat graphs with zero parentId links. */
export const FLAT_NODE_HIERARCHY: NodeHierarchy = Object.freeze({
  depths: new Map<NodeId, number>(),
  containerIds: new Set<NodeId>(),
  hasNesting: false,
});

/** @internal Canonical string ordering for entity IDs. */
export function compareCanonicalIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** @internal Computes sparse ancestry depths (depth > 0) and container node IDs in O(V) time. */
export function computeNodeHierarchy(nodes: readonly CanvasNode[], nodesById: ReadonlyNodeLookup): NodeHierarchy {
  let hasParent = false;
  for (const node of nodes) {
    if (node.parentId !== undefined) {
      hasParent = true;
      break;
    }
  }
  if (!hasParent) return FLAT_NODE_HIERARCHY;

  const containerIds = new Set<NodeId>();
  const depths = new Map<NodeId, number>();
  for (const node of nodes) {
    if (node.parentId !== undefined) containerIds.add(node.parentId);
  }
  for (const node of nodes) {
    if (node.parentId === undefined || depths.has(node.id)) continue;
    const chain: NodeId[] = [node.id];
    const seen = new Set<NodeId>([node.id]);
    let cursor: NodeId | undefined = node.parentId;
    let baseDepth = 0;
    while (cursor !== undefined) {
      const cached = depths.get(cursor);
      if (cached !== undefined) {
        baseDepth = cached;
        break;
      }
      if (seen.has(cursor)) break;
      seen.add(cursor);
      const parent = nodesById.get(cursor);
      if (!parent || parent.parentId === undefined) {
        baseDepth = 0;
        break;
      }
      chain.push(parent.id);
      cursor = parent.parentId;
    }
    for (let index = chain.length - 1; index >= 0; index -= 1) {
      baseDepth += 1;
      depths.set(chain[index]!, baseDepth);
    }
  }
  return Object.freeze({ depths, containerIds, hasNesting: containerIds.size > 0 });
}

/** @internal Returns true only when a Commit adds, removes, or changes any parentId relationship. */
export function commitChangesHierarchy(changes: readonly GraphChange[]): boolean {
  for (const change of changes) {
    if (change.entity !== 'node') continue;
    if (change.before === null) {
      if (change.after?.parentId !== undefined) return true;
    } else if (change.after === null) {
      if (change.before.parentId !== undefined) return true;
    } else if (change.before.parentId !== change.after.parentId) {
      return true;
    }
  }
  return false;
}

/** @internal */
export function getNodeDepth(hierarchy: NodeHierarchy, id: NodeId): number {
  return hierarchy.depths.get(id) ?? 0;
}

/** @internal */
export function isContainerNode(hierarchy: NodeHierarchy, id: NodeId): boolean {
  return hierarchy.containerIds.has(id);
}

/** @internal Compares two Nodes within a layer by (ancestryDepth asc, canonical id asc). */
export function compareNodeRenderOrder(leftId: NodeId, rightId: NodeId, hierarchy: NodeHierarchy): number {
  const leftDepth = hierarchy.depths.get(leftId) ?? 0;
  const rightDepth = hierarchy.depths.get(rightId) ?? 0;
  if (leftDepth !== rightDepth) return leftDepth - rightDepth;
  return compareCanonicalIds(leftId, rightId);
}

/** @internal Compares two Nodes in overall paint order: containers below leaves, then (depth asc, id asc). */
export function compareNodePaintOrder(leftId: NodeId, rightId: NodeId, hierarchy: NodeHierarchy): number {
  const leftLayer = hierarchy.containerIds.has(leftId) ? 0 : 1;
  const rightLayer = hierarchy.containerIds.has(rightId) ? 0 : 1;
  if (leftLayer !== rightLayer) return leftLayer - rightLayer;
  return compareNodeRenderOrder(leftId, rightId, hierarchy);
}
