import {
  edgeId,
  nodeId,
  type CanvasEdge,
  type CanvasNode,
  type CanvasSnapshot,
  type EdgeId,
  type NodeId,
  type Point,
  type Size,
} from '@nodebraid/kernel';
import { getTrustedKernelSnapshotIndex } from '@nodebraid/kernel/internal';

import { GroupingError } from './grouping-error';

export interface EvidenceNode {
  readonly ref: CanvasNode;
  readonly id: NodeId;
  readonly parentId: NodeId | undefined;
}

export interface EvidenceEdge {
  readonly ref: CanvasEdge;
  readonly id: EdgeId;
  readonly sourceNodeId: NodeId;
  readonly targetNodeId: NodeId;
}

export interface CapturedEvidence {
  getNode(id: NodeId): EvidenceNode | undefined;
  getChildren(parentId: NodeId): readonly EvidenceNode[];
  getIncidentEdges(nodeId: NodeId): readonly EvidenceEdge[];
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function canonicalIds<Id extends string>(ids: readonly Id[]): readonly Id[] {
  return [...new Set(ids)].sort(compareIds);
}

export function captureInputRecord(value: unknown, commandName: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new GroupingError('INVALID_INPUT', `${commandName} requires an input object.`);
  }
  return value;
}

export function captureRequiredNodeId(value: unknown, label: string): NodeId {
  if (typeof value !== 'string' || value.length === 0) {
    throw new GroupingError('INVALID_INPUT', `${label} must be a non-empty Node ID.`);
  }
  return nodeId(value);
}

export function captureOptionalNodeId(value: unknown, label: string): NodeId | undefined {
  if (value === undefined) return undefined;
  return captureRequiredNodeId(value, label);
}

export function captureIndexedArray<T>(
  value: unknown,
  label: string,
  captureItem: (item: unknown) => T,
  options?: Readonly<{ nonEmptyMessage?: string }>,
): readonly T[] {
  if (!Array.isArray(value)) {
    throw new GroupingError('INVALID_INPUT', `${label} must be an array.`);
  }
  const length: unknown = value.length;
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0 || length > 0xffff_ffff) {
    throw new GroupingError('INVALID_INPUT', `${label} must have a valid array length.`);
  }
  if (options?.nonEmptyMessage !== undefined && length === 0) {
    throw new GroupingError('INVALID_INPUT', options.nonEmptyMessage);
  }
  const captured: T[] = [];
  for (const index of Array.prototype.keys.call({ length })) {
    if (!Object.hasOwn(value, index)) {
      throw new GroupingError('INVALID_INPUT', `${label} must not contain sparse holes.`);
    }
    captured.push(captureItem(value[index]));
  }
  return captured;
}

export function captureNonEmptyNodeIds(value: unknown, commandName: string): readonly NodeId[] {
  const captured = captureIndexedArray(
    value,
    `${commandName} target Node IDs`,
    (item) => captureRequiredNodeId(item, `${commandName} target Node ID`),
    { nonEmptyMessage: `${commandName} requires at least one target Node ID.` },
  );
  return canonicalIds(captured);
}

export function captureGroupNode(value: unknown): CanvasNode {
  if (!isRecord(value)) {
    throw new GroupingError('INVALID_INPUT', 'Group Nodes Command requires a container Node object.');
  }
  const id = captureRequiredNodeId(value.id, 'groupNode.id');
  const type = value.type;
  if (typeof type !== 'string') {
    throw new GroupingError('INVALID_INPUT', 'groupNode.type must be a string.');
  }
  const position = capturePoint(value.position, 'groupNode.position');
  const rawSize = value.size;
  const size = rawSize === undefined ? undefined : captureSize(rawSize, 'groupNode.size');
  const parentId = captureOptionalNodeId(value.parentId, 'groupNode.parentId');
  if (!('data' in value)) {
    throw new GroupingError('INVALID_INPUT', 'groupNode must include a data property.');
  }
  const data = value.data;
  return {
    id,
    type,
    position,
    ...(size === undefined ? {} : { size }),
    ...(parentId === undefined ? {} : { parentId }),
    data,
  };
}

export function captureEvidence(value: unknown, commandName: string): CapturedEvidence {
  if (!isRecord(value)) {
    throw new GroupingError('INVALID_INPUT', `${commandName} requires an evidence Canvas Snapshot.`);
  }
  const trusted = getTrustedKernelSnapshotIndex(value as unknown as CanvasSnapshot);
  if (trusted !== undefined) {
    return {
      getNode(id: NodeId): EvidenceNode | undefined {
        const node = trusted.getNode(id);
        return node === undefined ? undefined : { ref: node, id: node.id, parentId: node.parentId };
      },
      getChildren(parentId: NodeId): readonly EvidenceNode[] {
        return trusted.getChildren(parentId).map((node) => ({
          ref: node,
          id: node.id,
          parentId: node.parentId,
        }));
      },
      getIncidentEdges(targetNodeId: NodeId): readonly EvidenceEdge[] {
        return trusted.getIncidentEdges(targetNodeId).map((edge) => ({
          ref: edge,
          id: edge.id,
          sourceNodeId: edge.source.nodeId,
          targetNodeId: edge.target.nodeId,
        }));
      },
    };
  }
  const revision = value.revision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
    throw new GroupingError('INVALID_INPUT', `${commandName} evidence revision must be a non-negative safe integer.`);
  }
  const nodes = new Map<NodeId, EvidenceNode>();
  for (const entry of captureIndexedArray(value.nodes, `${commandName} evidence nodes`, (item) =>
    captureEvidenceNode(item, commandName),
  )) {
    if (nodes.has(entry.id)) {
      throw new GroupingError('INVALID_INPUT', `${commandName} evidence contains duplicate Node IDs.`, {
        nodeId: entry.id,
      });
    }
    nodes.set(entry.id, entry);
  }
  const seenEdges = new Set<EdgeId>();
  const edges = captureIndexedArray(value.edges, `${commandName} evidence edges`, (item) => {
    const entry = captureEvidenceEdge(item, commandName);
    if (seenEdges.has(entry.id)) {
      throw new GroupingError('INVALID_INPUT', `${commandName} evidence contains duplicate Edge IDs.`, {
        edgeId: entry.id,
      });
    }
    seenEdges.add(entry.id);
    return entry;
  });
  return {
    getNode(id: NodeId): EvidenceNode | undefined {
      return nodes.get(id);
    },
    getChildren(parentId: NodeId): readonly EvidenceNode[] {
      const children: EvidenceNode[] = [];
      for (const node of nodes.values()) {
        if (node.parentId === parentId) children.push(node);
      }
      return children.sort((left, right) => compareIds(left.id, right.id));
    },
    getIncidentEdges(targetNodeId: NodeId): readonly EvidenceEdge[] {
      return edges
        .filter((edge) => edge.sourceNodeId === targetNodeId || edge.targetNodeId === targetNodeId)
        .sort((left, right) => compareIds(left.id, right.id));
    },
  };
}

function captureEvidenceNode(value: unknown, commandName: string): EvidenceNode {
  if (!isRecord(value)) {
    throw new GroupingError('INVALID_INPUT', `${commandName} evidence contains a malformed Node.`);
  }
  const id = captureRequiredNodeId(value.id, `${commandName} evidence Node ID`);
  if (typeof value.type !== 'string') {
    throw new GroupingError('INVALID_INPUT', `${commandName} evidence Node type must be a string.`);
  }
  capturePoint(value.position, `${commandName} evidence Node position`, true);
  const rawSize = value.size;
  if (rawSize !== undefined) captureSize(rawSize, `${commandName} evidence Node size`, true);
  const parentId = captureOptionalNodeId(value.parentId, `${commandName} evidence Node parentId`);
  if (!('data' in value)) {
    throw new GroupingError('INVALID_INPUT', `${commandName} evidence Node must include a data property.`);
  }
  return { ref: value as unknown as CanvasNode, id, parentId };
}

function captureEvidenceEdge(value: unknown, commandName: string): EvidenceEdge {
  if (!isRecord(value)) {
    throw new GroupingError('INVALID_INPUT', `${commandName} evidence contains a malformed Edge.`);
  }
  const rawId = value.id;
  if (typeof rawId !== 'string' || rawId.length === 0) {
    throw new GroupingError('INVALID_INPUT', `${commandName} evidence Edge ID must be a non-empty string.`);
  }
  if (typeof value.type !== 'string') {
    throw new GroupingError('INVALID_INPUT', `${commandName} evidence Edge type must be a string.`);
  }
  const sourceNodeId = captureEndpointNodeId(value.source, `${commandName} evidence Edge source`);
  const targetNodeId = captureEndpointNodeId(value.target, `${commandName} evidence Edge target`);
  if (!('data' in value)) {
    throw new GroupingError('INVALID_INPUT', `${commandName} evidence Edge must include a data property.`);
  }
  return { ref: value as unknown as CanvasEdge, id: edgeId(rawId), sourceNodeId, targetNodeId };
}

function captureEndpointNodeId(value: unknown, label: string): NodeId {
  if (!isRecord(value)) {
    throw new GroupingError('INVALID_INPUT', `${label} must be an Endpoint object.`);
  }
  const id = captureRequiredNodeId(value.nodeId, `${label}.nodeId`);
  const portId = value.portId;
  if (portId !== undefined && typeof portId !== 'string') {
    throw new GroupingError('INVALID_INPUT', `${label}.portId must be a string when present.`);
  }
  return id;
}

function capturePoint(value: unknown, label: string, requireFinite = false): Point {
  if (!isRecord(value)) {
    throw new GroupingError('INVALID_INPUT', `${label} must be a Point object.`);
  }
  const x = value.x;
  const y = value.y;
  if (typeof x !== 'number' || typeof y !== 'number') {
    throw new GroupingError('INVALID_INPUT', `${label} coordinates must be numbers.`);
  }
  if (requireFinite && (!Number.isFinite(x) || !Number.isFinite(y))) {
    throw new GroupingError('INVALID_INPUT', `${label} coordinates must be finite numbers.`);
  }
  return { x, y };
}

function captureSize(value: unknown, label: string, requireFinite = false): Size {
  if (!isRecord(value)) {
    throw new GroupingError('INVALID_INPUT', `${label} must be a Size object.`);
  }
  const width = value.width;
  const height = value.height;
  if (typeof width !== 'number' || typeof height !== 'number') {
    throw new GroupingError('INVALID_INPUT', `${label} dimensions must be numbers.`);
  }
  if (requireFinite && (!Number.isFinite(width) || width < 0 || !Number.isFinite(height) || height < 0)) {
    throw new GroupingError('INVALID_INPUT', `${label} dimensions must be finite non-negative numbers.`);
  }
  return { width, height };
}
