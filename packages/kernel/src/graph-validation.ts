import { describeNonFiniteNumber, type DiagnosticAttributes } from '@nodebraid/diagnostics';

import type { CanvasEdge, CanvasNode, GraphIssue, ParentCycleIssue } from './contracts';
import type { GraphIndex } from './graph-index';
import type { EdgeId, NodeId } from './identifiers';
import { describeValueType } from './kernel-error';
import { compareIds, compareIdTuples } from './ordering';
import type { EntityLookup } from './paged-entities';

/**
 * Validates only entities affected by this Transaction against the invariant that the
 * previous committed graph had zero structural issues.
 */
export function validateGraph(
  previousNodes: EntityLookup<NodeId, CanvasNode>,
  draftNodes: EntityLookup<NodeId, CanvasNode>,
  draftEdges: EntityLookup<EdgeId, CanvasEdge>,
  draftIndex: GraphIndex,
  touchedNodeIds: ReadonlySet<NodeId>,
  touchedEdgeIds: ReadonlySet<EdgeId>,
): GraphIssue[] {
  if (touchedNodeIds.size === 0 && touchedEdgeIds.size === 0) return [];
  const issues: GraphIssue[] = [];
  const removedNodeIds: NodeId[] = [];
  const parentChangedNodeIds: NodeId[] = [];

  for (const id of touchedNodeIds) {
    const node = draftNodes.get(id);
    if (node === undefined) {
      if (previousNodes.has(id)) removedNodeIds.push(id);
      continue;
    }
    validateNode(node, draftNodes, issues);
    if (node.parentId !== undefined && draftNodes.has(node.parentId)) {
      const previous = previousNodes.get(id);
      if (previous === undefined || previous.parentId !== node.parentId) {
        parentChangedNodeIds.push(id);
      }
    }
  }

  let affectedUntouchedEdgeIds: Set<EdgeId> | null = null;
  for (const removedId of removedNodeIds) {
    const orphanedChildIds = draftIndex.peekChildren(removedId);
    if (orphanedChildIds !== undefined) {
      for (const childId of orphanedChildIds) {
        if (!touchedNodeIds.has(childId)) {
          issues.push(Object.freeze({ code: 'MISSING_PARENT', nodeId: childId, parentId: removedId }));
        }
      }
    }
    const outgoing = draftIndex.peekOutgoing(removedId);
    if (outgoing !== undefined) {
      for (const edgeId of outgoing) {
        if (!touchedEdgeIds.has(edgeId)) {
          (affectedUntouchedEdgeIds ??= new Set()).add(edgeId);
        }
      }
    }
    const incoming = draftIndex.peekIncoming(removedId);
    if (incoming !== undefined) {
      for (const edgeId of incoming) {
        if (!touchedEdgeIds.has(edgeId)) {
          (affectedUntouchedEdgeIds ??= new Set()).add(edgeId);
        }
      }
    }
  }

  for (const id of touchedEdgeIds) {
    const edge = draftEdges.get(id);
    if (edge !== undefined) validateEdge(edge, draftNodes, issues);
  }
  if (affectedUntouchedEdgeIds !== null) {
    for (const edgeId of affectedUntouchedEdgeIds) {
      const edge = draftEdges.get(edgeId);
      if (edge !== undefined) validateEdgeEndpoints(edge, draftNodes, issues);
    }
  }

  if (parentChangedNodeIds.length > 0) {
    issues.push(...findParentCyclesFromCandidates(draftNodes, parentChangedNodeIds));
  }
  if (issues.length > 1) issues.sort(compareGraphIssues);
  return issues;
}

export function describeGraphIssues(issues: readonly GraphIssue[]): readonly DiagnosticAttributes[] {
  return issues.map((issue): DiagnosticAttributes => {
    switch (issue.code) {
      case 'MISSING_EDGE_ENDPOINT':
        return {
          code: issue.code,
          edgeId: issue.edgeId,
          endpoint: issue.endpoint,
          ...(typeof issue.nodeId === 'string'
            ? { nodeId: issue.nodeId }
            : { receivedType: describeValueType(issue.nodeId) }),
        };
      case 'MISSING_PARENT':
        return {
          code: issue.code,
          nodeId: issue.nodeId,
          ...(typeof issue.parentId === 'string'
            ? { parentId: issue.parentId }
            : { receivedType: describeValueType(issue.parentId) }),
        };
      case 'PARENT_CYCLE':
        return { code: issue.code, nodeIds: issue.nodeIds };
      case 'INVALID_POSITION':
        return {
          code: issue.code,
          nodeId: issue.nodeId,
          coordinate: issue.coordinate,
          ...(typeof issue.value === 'number'
            ? { receivedNumber: describeNonFiniteNumber(issue.value) }
            : { receivedType: describeValueType(issue.value) }),
        };
      case 'INVALID_SIZE':
        return {
          code: issue.code,
          nodeId: issue.nodeId,
          dimension: issue.dimension,
          ...(typeof issue.value !== 'number'
            ? { receivedType: describeValueType(issue.value) }
            : Number.isFinite(issue.value)
              ? { value: issue.value }
              : { receivedNumber: describeNonFiniteNumber(issue.value) }),
        };
      case 'INVALID_WAYPOINT':
        return {
          code: issue.code,
          edgeId: issue.edgeId,
          index: issue.index,
          coordinate: issue.coordinate,
          ...(typeof issue.value === 'number'
            ? { receivedNumber: describeNonFiniteNumber(issue.value) }
            : { receivedType: describeValueType(issue.value) }),
        };
      case 'INVALID_TYPE':
        return {
          code: issue.code,
          entity: issue.entity,
          id: issue.id,
          receivedType: describeValueType(issue.value),
        };
      case 'INVALID_PORT_ID':
        return {
          code: issue.code,
          edgeId: issue.edgeId,
          endpoint: issue.endpoint,
          receivedType: describeValueType(issue.value),
        };
    }
  });
}

function validateNode(node: CanvasNode, nodes: EntityLookup<NodeId, CanvasNode>, issues: GraphIssue[]): void {
  if (typeof node.type !== 'string') {
    issues.push(Object.freeze({ code: 'INVALID_TYPE', entity: 'node', id: node.id, value: node.type }));
  }
  for (const coordinate of ['x', 'y'] as const) {
    const value = node.position[coordinate];
    if (!Number.isFinite(value)) {
      issues.push(Object.freeze({ code: 'INVALID_POSITION', nodeId: node.id, coordinate, value }));
    }
  }
  if (node.size !== undefined) {
    for (const dimension of ['width', 'height'] as const) {
      const value = node.size[dimension];
      if (!Number.isFinite(value) || value < 0) {
        issues.push(Object.freeze({ code: 'INVALID_SIZE', nodeId: node.id, dimension, value }));
      }
    }
  }
  if (node.parentId !== undefined && !nodes.has(node.parentId)) {
    issues.push(Object.freeze({ code: 'MISSING_PARENT', nodeId: node.id, parentId: node.parentId }));
  }
}

function validateEdge(edge: CanvasEdge, nodes: EntityLookup<NodeId, CanvasNode>, issues: GraphIssue[]): void {
  if (typeof edge.type !== 'string') {
    issues.push(Object.freeze({ code: 'INVALID_TYPE', entity: 'edge', id: edge.id, value: edge.type }));
  }
  validateEdgeEndpoints(edge, nodes, issues);
  for (const endpoint of ['source', 'target'] as const) {
    const portId = edge[endpoint].portId;
    if (portId !== undefined && typeof portId !== 'string') {
      issues.push(Object.freeze({ code: 'INVALID_PORT_ID', edgeId: edge.id, endpoint, value: portId }));
    }
  }
  if (edge.waypoints !== undefined) {
    for (let index = 0; index < edge.waypoints.length; index += 1) {
      const waypoint = edge.waypoints[index]!;
      for (const coordinate of ['x', 'y'] as const) {
        const value = waypoint[coordinate];
        if (!Number.isFinite(value)) {
          issues.push(Object.freeze({ code: 'INVALID_WAYPOINT', edgeId: edge.id, index, coordinate, value }));
        }
      }
    }
  }
}

function validateEdgeEndpoints(edge: CanvasEdge, nodes: EntityLookup<NodeId, CanvasNode>, issues: GraphIssue[]): void {
  for (const endpoint of ['source', 'target'] as const) {
    const nodeId = edge[endpoint].nodeId;
    if (!nodes.has(nodeId)) {
      issues.push(Object.freeze({ code: 'MISSING_EDGE_ENDPOINT', edgeId: edge.id, endpoint, nodeId }));
    }
  }
}

function findParentCyclesFromCandidates(
  nodes: EntityLookup<NodeId, CanvasNode>,
  candidateIds: NodeId[],
): ParentCycleIssue[] {
  const completed = new Set<NodeId>();
  const cycles: ParentCycleIssue[] = [];
  if (candidateIds.length > 1) candidateIds.sort(compareIds);
  for (const startId of candidateIds) {
    if (completed.has(startId)) continue;
    const path: NodeId[] = [];
    const pathIndexes = new Map<NodeId, number>();
    let currentId: NodeId | undefined = startId;
    while (currentId !== undefined && nodes.has(currentId) && !completed.has(currentId)) {
      const cycleStart = pathIndexes.get(currentId);
      if (cycleStart !== undefined) {
        const nodeIds = Object.freeze(path.slice(cycleStart).sort(compareIds));
        cycles.push(Object.freeze({ code: 'PARENT_CYCLE', nodeIds }));
        break;
      }
      pathIndexes.set(currentId, path.length);
      path.push(currentId);
      currentId = nodes.get(currentId)?.parentId;
    }
    for (const nodeId of path) completed.add(nodeId);
  }
  return cycles;
}

function compareGraphIssues(left: GraphIssue, right: GraphIssue): number {
  const codeOrder = graphIssueOrder[left.code] - graphIssueOrder[right.code];
  if (codeOrder !== 0) return codeOrder;
  switch (left.code) {
    case 'MISSING_EDGE_ENDPOINT':
      if (right.code !== left.code) return 0;
      return compareIds(left.edgeId, right.edgeId) || compareIds(left.endpoint, right.endpoint);
    case 'MISSING_PARENT':
      if (right.code !== left.code) return 0;
      return compareIds(left.nodeId, right.nodeId);
    case 'PARENT_CYCLE':
      if (right.code !== left.code) return 0;
      return compareIdTuples(left.nodeIds, right.nodeIds);
    case 'INVALID_POSITION':
      if (right.code !== left.code) return 0;
      return compareIds(left.nodeId, right.nodeId) || compareIds(left.coordinate, right.coordinate);
    case 'INVALID_SIZE':
      if (right.code !== left.code) return 0;
      return (
        compareIds(left.nodeId, right.nodeId) ||
        sizeDimensionOrder[left.dimension] - sizeDimensionOrder[right.dimension]
      );
    case 'INVALID_WAYPOINT':
      if (right.code !== left.code) return 0;
      return (
        compareIds(left.edgeId, right.edgeId) ||
        left.index - right.index ||
        compareIds(left.coordinate, right.coordinate)
      );
    case 'INVALID_TYPE':
      if (right.code !== left.code) return 0;
      return entityKindOrder[left.entity] - entityKindOrder[right.entity] || compareIds(left.id, right.id);
    case 'INVALID_PORT_ID':
      if (right.code !== left.code) return 0;
      return compareIds(left.edgeId, right.edgeId) || compareIds(left.endpoint, right.endpoint);
  }
}

const graphIssueOrder: Readonly<Record<GraphIssue['code'], number>> = Object.freeze({
  MISSING_EDGE_ENDPOINT: 0,
  MISSING_PARENT: 1,
  PARENT_CYCLE: 2,
  INVALID_POSITION: 3,
  INVALID_SIZE: 4,
  INVALID_WAYPOINT: 5,
  INVALID_TYPE: 6,
  INVALID_PORT_ID: 7,
});

const entityKindOrder = Object.freeze({ node: 0, edge: 1 });
const sizeDimensionOrder = Object.freeze({ width: 0, height: 1 });
