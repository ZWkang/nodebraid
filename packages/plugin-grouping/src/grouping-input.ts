import {
  edgeId,
  nodeId,
  type CanvasEdge,
  type CanvasNode,
  type EdgeId,
  type NodeId,
  type Point,
  type Size,
} from '@nodebraid/kernel';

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
  readonly nodes: ReadonlyMap<NodeId, EvidenceNode>;
  readonly edges: readonly EvidenceEdge[];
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

export function captureNonEmptyNodeIds(value: unknown, commandName: string): readonly NodeId[] {
  if (!Array.isArray(value)) {
    throw new GroupingError('INVALID_INPUT', `${commandName} requires a non-empty array of Node IDs.`);
  }
  const length = +value.length;
  if (length === 0) {
    throw new GroupingError('INVALID_INPUT', `${commandName} requires at least one target Node ID.`);
  }
  const captured: NodeId[] = [];
  for (const index of Array.prototype.keys.call({ length })) {
    captured.push(captureRequiredNodeId(value[index], `${commandName} target Node ID`));
  }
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
  const revision = value.revision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
    throw new GroupingError('INVALID_INPUT', `${commandName} evidence revision must be a non-negative safe integer.`);
  }
  const rawNodes = value.nodes;
  if (!Array.isArray(rawNodes)) {
    throw new GroupingError('INVALID_INPUT', `${commandName} evidence must include a nodes array.`);
  }
  const nodes = new Map<NodeId, EvidenceNode>();
  const nodeLength = +rawNodes.length;
  for (const index of Array.prototype.keys.call({ length: nodeLength })) {
    const entry = captureEvidenceNode(rawNodes[index], commandName);
    if (nodes.has(entry.id)) {
      throw new GroupingError('INVALID_INPUT', `${commandName} evidence contains duplicate Node IDs.`, {
        nodeId: entry.id,
      });
    }
    nodes.set(entry.id, entry);
  }
  const rawEdges = value.edges;
  if (!Array.isArray(rawEdges)) {
    throw new GroupingError('INVALID_INPUT', `${commandName} evidence must include an edges array.`);
  }
  const seenEdges = new Set<EdgeId>();
  const edges: EvidenceEdge[] = [];
  const edgeLength = +rawEdges.length;
  for (const index of Array.prototype.keys.call({ length: edgeLength })) {
    const entry = captureEvidenceEdge(rawEdges[index], commandName);
    if (seenEdges.has(entry.id)) {
      throw new GroupingError('INVALID_INPUT', `${commandName} evidence contains duplicate Edge IDs.`, {
        edgeId: entry.id,
      });
    }
    seenEdges.add(entry.id);
    edges.push(entry);
  }
  return { nodes, edges };
}

function captureEvidenceNode(value: unknown, commandName: string): EvidenceNode {
  if (!isRecord(value)) {
    throw new GroupingError('INVALID_INPUT', `${commandName} evidence contains a malformed Node.`);
  }
  const id = captureRequiredNodeId(value.id, `${commandName} evidence Node ID`);
  if (typeof value.type !== 'string') {
    throw new GroupingError('INVALID_INPUT', `${commandName} evidence Node type must be a string.`);
  }
  capturePoint(value.position, `${commandName} evidence Node position`);
  const rawSize = value.size;
  if (rawSize !== undefined) captureSize(rawSize, `${commandName} evidence Node size`);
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

function capturePoint(value: unknown, label: string): Point {
  if (!isRecord(value)) {
    throw new GroupingError('INVALID_INPUT', `${label} must be a Point object.`);
  }
  const x = value.x;
  const y = value.y;
  if (typeof x !== 'number' || typeof y !== 'number') {
    throw new GroupingError('INVALID_INPUT', `${label} coordinates must be numbers.`);
  }
  return { x, y };
}

function captureSize(value: unknown, label: string): Size {
  if (!isRecord(value)) {
    throw new GroupingError('INVALID_INPUT', `${label} must be a Size object.`);
  }
  const width = value.width;
  const height = value.height;
  if (typeof width !== 'number' || typeof height !== 'number') {
    throw new GroupingError('INVALID_INPUT', `${label} dimensions must be numbers.`);
  }
  return { width, height };
}
