import type { CanvasNode, GraphChange, NodeId } from '@nodebraid/kernel';

import { compareIds } from './projection-index';
import type { ReadonlyEntityLookup } from './renderer-state';
import type { DomMutationJournal } from './svg-projection';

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

/** @internal Computes sparse ancestry depths (depth > 0) and container node IDs in O(V) time. */
export function computeNodeHierarchy(
  nodes: readonly CanvasNode[],
  nodesById: ReadonlyEntityLookup<NodeId, CanvasNode>,
): NodeHierarchy {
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
    let cursor = node.parentId;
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

/** @internal */
export function getNodeLayer(
  hierarchy: NodeHierarchy,
  id: NodeId,
  containersLayer: SVGGElement,
  nodesLayer: SVGGElement,
): SVGGElement {
  return hierarchy.containerIds.has(id) ? containersLayer : nodesLayer;
}

/** @internal Compares two Nodes within a layer by (ancestryDepth asc, canonical id asc). */
export function compareNodeRenderOrder(leftId: NodeId, rightId: NodeId, hierarchy: NodeHierarchy): number {
  const leftDepth = hierarchy.depths.get(leftId) ?? 0;
  const rightDepth = hierarchy.depths.get(rightId) ?? 0;
  if (leftDepth !== rightDepth) return leftDepth - rightDepth;
  return compareIds(leftId, rightId);
}

/** @internal Compares two Nodes in overall SVG paint order: containers below leaves, then (depth asc, id asc). */
export function compareNodePaintOrder(leftId: NodeId, rightId: NodeId, hierarchy: NodeHierarchy): number {
  const leftLayer = hierarchy.containerIds.has(leftId) ? 0 : 1;
  const rightLayer = hierarchy.containerIds.has(rightId) ? 0 : 1;
  if (leftLayer !== rightLayer) return leftLayer - rightLayer;
  return compareNodeRenderOrder(leftId, rightId, hierarchy);
}

/** @internal Mounts containersLayer before edgesLayer iff the graph has nesting; keeps flat graphs 3-layer. */
export function syncContainersLayerMount(
  projection: SVGGElement,
  containersLayer: SVGGElement,
  edgesLayer: SVGGElement,
  hasNesting: boolean,
  journal: DomMutationJournal,
): void {
  if (hasNesting) {
    if (containersLayer.parentNode !== projection || containersLayer.nextElementSibling !== edgesLayer) {
      journal.captureLayer(projection);
      projection.insertBefore(containersLayer, edgesLayer);
    }
  } else if (containersLayer.parentNode === projection) {
    journal.captureLayer(projection);
    containersLayer.remove();
  }
}

/** @internal Partitions keyed Node elements into container and leaf arrays in (ancestryDepth asc, id asc) order. */
export function partitionNodeElementsByHierarchy(
  nodeElements: ReadonlyMap<NodeId, SVGElement>,
  hierarchy: NodeHierarchy,
): Readonly<{ readonly containers: readonly SVGElement[]; readonly leaves: readonly SVGElement[] }> {
  if (!hierarchy.hasNesting) {
    return { containers: [], leaves: Array.from(nodeElements.values()) };
  }
  const containerIds: NodeId[] = [];
  const leafIds: NodeId[] = [];
  for (const id of nodeElements.keys()) {
    if (hierarchy.containerIds.has(id)) containerIds.push(id);
    else leafIds.push(id);
  }
  containerIds.sort((left, right) => compareNodeRenderOrder(left, right, hierarchy));
  leafIds.sort((left, right) => compareNodeRenderOrder(left, right, hierarchy));
  return {
    containers: containerIds.map((id) => nodeElements.get(id)!),
    leaves: leafIds.map((id) => nodeElements.get(id)!),
  };
}

/** @internal Merge-inserts Node elements into one layer ordered by (ancestryDepth asc, canonical id asc). */
export function insertNodeElementsInRenderOrder(
  layer: SVGGElement,
  enteringElements: ReadonlyMap<NodeId, SVGElement>,
  hierarchy: NodeHierarchy,
): void {
  if (enteringElements.size === 0) return;
  const sorted = Array.from(enteringElements.entries()).sort(([left], [right]) =>
    compareNodeRenderOrder(left, right, hierarchy),
  );
  let cursor: Element | null = layer.firstElementChild;
  for (const [id, element] of sorted) {
    while (cursor !== null) {
      const cursorId = cursor.getAttribute('data-nodebraid-node-id');
      if (cursorId !== null && compareNodeRenderOrder(cursorId as NodeId, id, hierarchy) < 0) {
        cursor = cursor.nextElementSibling;
      } else {
        break;
      }
    }
    layer.insertBefore(element, cursor);
  }
}
