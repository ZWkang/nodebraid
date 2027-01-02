import type { NodeId } from '@nodebraid/kernel';
import {
  commitChangesHierarchy,
  compareNodePaintOrder,
  compareNodeRenderOrder,
  computeNodeHierarchy,
  FLAT_NODE_HIERARCHY,
  getNodeDepth,
  isContainerNode,
  type NodeHierarchy,
} from '@nodebraid/renderer-api/internal';

import type { DomMutationJournal } from './svg-projection';

export {
  commitChangesHierarchy,
  compareNodePaintOrder,
  compareNodeRenderOrder,
  computeNodeHierarchy,
  FLAT_NODE_HIERARCHY,
  getNodeDepth,
  isContainerNode,
  type NodeHierarchy,
};

/** @internal */
export function getNodeLayer(
  hierarchy: NodeHierarchy,
  id: NodeId,
  containersLayer: SVGGElement,
  nodesLayer: SVGGElement,
): SVGGElement {
  return hierarchy.containerIds.has(id) ? containersLayer : nodesLayer;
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
