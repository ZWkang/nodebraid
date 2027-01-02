import type { CanvasEdge, CanvasNode, CanvasSnapshot, CanvasView } from './contracts';
import { createCanvasQuery, type GraphIndex, type NodeSpatialIndexSlots } from './graph-index';
import type { EdgeId, NodeId } from './identifiers';
import type { PagedEntities } from './paged-entities';

export function createCanvasView(
  revision: number,
  nodes: PagedEntities<NodeId, CanvasNode>,
  edges: PagedEntities<EdgeId, CanvasEdge>,
  index: GraphIndex,
  spatialSlots?: NodeSpatialIndexSlots,
): CanvasView {
  const snapshot: CanvasSnapshot = Object.freeze({
    revision,
    get nodes() {
      return nodes.snapshot();
    },
    get edges() {
      return edges.snapshot();
    },
  });
  return Object.freeze({ snapshot, query: createCanvasQuery(nodes, edges, index, undefined, true, spatialSlots) });
}
