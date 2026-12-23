import type { CanvasEdge, CanvasNode, EdgeId, NodeId, Point } from '@nodebraid/kernel';

import { acceptCanvasFragment } from './accept-canvas-fragment';
import { CanvasFragmentError } from './canvas-fragment-error';
import type {
  CanvasFragment,
  CanvasFragmentEdgeIdMapping,
  CanvasFragmentIdMaterialization,
  CanvasFragmentNodeIdMapping,
  MaterializedCanvasFragment,
} from './contracts';
import { mapArrayValues } from './map-array-values';

export function materializeCanvasFragment(
  fragmentValue: CanvasFragment,
  materializationValue: CanvasFragmentIdMaterialization,
  offset: Point,
): MaterializedCanvasFragment {
  const fragment = acceptCanvasFragment(fragmentValue);
  const acceptedOffset = acceptOffset(offset);
  const materialization = acceptMaterializationRecord(materializationValue);
  const nodeMappings = acceptMappings<NodeId, CanvasFragmentNodeIdMapping>(
    materialization.nodes,
    fragment.nodes.map((node) => node.id),
    'Node',
  );
  const edgeMappings = acceptMappings<EdgeId, CanvasFragmentEdgeIdMapping>(
    materialization.edges,
    fragment.edges.map((edge) => edge.id),
    'Edge',
  );
  const nodeIds = new Map(nodeMappings.map((mapping) => [mapping.sourceId, mapping.materializedId]));
  const edgeIds = new Map(edgeMappings.map((mapping) => [mapping.sourceId, mapping.materializedId]));
  const materializedNodeIds = new Set(nodeIds.values());
  const nodes = fragment.nodes
    .map((node): CanvasNode => {
      const id = requireMappedId(nodeIds, node.id, 'Node');
      const mappedParentId = node.parentId === undefined ? undefined : nodeIds.get(node.parentId);
      if (node.parentId !== undefined && mappedParentId === undefined && materializedNodeIds.has(node.parentId)) {
        throwInvalid('Canvas Fragment materialized Node ID cannot collide with an external parent ID.');
      }
      const parentId = mappedParentId ?? node.parentId;
      return Object.freeze({
        id,
        type: node.type,
        position: translatePoint(node.position, acceptedOffset, 'Node position'),
        ...(node.size === undefined ? {} : { size: Object.freeze({ ...node.size }) }),
        ...(parentId === undefined ? {} : { parentId }),
        data: node.data,
      });
    })
    .sort((left, right) => compareIds(left.id, right.id));
  const edges = fragment.edges
    .map((edge): CanvasEdge => {
      const waypoints =
        edge.waypoints === undefined || edge.waypoints.length === 0
          ? undefined
          : Object.freeze(edge.waypoints.map((point) => translatePoint(point, acceptedOffset, 'Edge waypoint')));
      return Object.freeze({
        id: requireMappedId(edgeIds, edge.id, 'Edge'),
        type: edge.type,
        source: Object.freeze({
          nodeId: requireMappedId(nodeIds, edge.source.nodeId, 'Node'),
          ...(edge.source.portId === undefined ? {} : { portId: edge.source.portId }),
        }),
        target: Object.freeze({
          nodeId: requireMappedId(nodeIds, edge.target.nodeId, 'Node'),
          ...(edge.target.portId === undefined ? {} : { portId: edge.target.portId }),
        }),
        ...(waypoints === undefined ? {} : { waypoints }),
        data: edge.data,
      });
    })
    .sort((left, right) => compareIds(left.id, right.id));
  return Object.freeze({
    nodes: Object.freeze(nodes),
    edges: Object.freeze(edges),
    selection: Object.freeze({
      nodeIds: Object.freeze(
        fragment.selection.nodeIds.map((id) => requireMappedId(nodeIds, id, 'Selection Node')).sort(compareIds),
      ),
      edgeIds: Object.freeze(
        fragment.selection.edgeIds.map((id) => requireMappedId(edgeIds, id, 'Selection Edge')).sort(compareIds),
      ),
    }),
  });
}

function translatePoint(point: Point, offset: Point, label: string): Point {
  const x = point.x + offset.x;
  const y = point.y + offset.y;
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throwInvalid(`Canvas Fragment materialized ${label} must be finite.`);
  }
  return Object.freeze({ x, y });
}

function acceptOffset(value: unknown): Point {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throwInvalid('Canvas Fragment materialization offset must be finite.');
  }
  const x = Object.getOwnPropertyDescriptor(value, 'x');
  const y = Object.getOwnPropertyDescriptor(value, 'y');
  if (!x || !('value' in x) || !y || !('value' in y) || !Number.isFinite(x.value) || !Number.isFinite(y.value)) {
    throwInvalid('Canvas Fragment materialization offset must be finite data properties.');
  }
  return Object.freeze({ x: x.value as number, y: y.value as number });
}

function acceptMaterializationRecord(value: unknown): Readonly<{ nodes: unknown; edges: unknown }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throwInvalid('Canvas Fragment ID materialization is malformed.');
  }
  const nodes = Object.getOwnPropertyDescriptor(value, 'nodes');
  const edges = Object.getOwnPropertyDescriptor(value, 'edges');
  if (!nodes || !('value' in nodes) || !edges || !('value' in edges)) {
    throwInvalid('Canvas Fragment ID materialization fields must be data properties.');
  }
  return { nodes: nodes.value, edges: edges.value };
}

function acceptMappings<Id extends string, Mapping extends { readonly sourceId: Id; readonly materializedId: Id }>(
  value: unknown,
  sourceIds: readonly Id[],
  entity: 'Node' | 'Edge',
): readonly Mapping[] {
  if (!Array.isArray(value)) throwInvalid(`Canvas Fragment ${entity} ID mapping must be an array.`);
  const expected = new Set(sourceIds);
  const sourceSeen = new Set<Id>();
  const materializedSeen = new Set<Id>();
  const mappings = mapArrayValues(
    value,
    (mappingValue): Mapping => {
      const mapping = acceptMappingRecord(mappingValue, entity);
      const sourceId = mapping.sourceId as Id;
      const materializedId = mapping.materializedId as Id;
      if (
        typeof sourceId !== 'string' ||
        typeof materializedId !== 'string' ||
        materializedId.length === 0 ||
        !expected.has(sourceId) ||
        sourceSeen.has(sourceId) ||
        materializedSeen.has(materializedId)
      ) {
        throwInvalid(`Canvas Fragment ${entity} ID mapping is invalid.`);
      }
      sourceSeen.add(sourceId);
      materializedSeen.add(materializedId);
      return Object.freeze({ sourceId, materializedId }) as Mapping;
    },
    () => throwInvalid(`Canvas Fragment ${entity} ID mapping length is invalid.`),
  );
  if (sourceSeen.size !== sourceIds.length) throwInvalid(`Canvas Fragment ${entity} ID mapping is incomplete.`);
  return Object.freeze(mappings.sort((left, right) => compareIds(left.sourceId, right.sourceId)));
}

function acceptMappingRecord(
  value: unknown,
  entity: 'Node' | 'Edge',
): Readonly<{ sourceId: unknown; materializedId: unknown }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throwInvalid(`Canvas Fragment ${entity} ID mapping is malformed.`);
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== 2 || !keys.includes('sourceId') || !keys.includes('materializedId')) {
    throwInvalid(`Canvas Fragment ${entity} ID mapping is malformed.`);
  }
  const source = Object.getOwnPropertyDescriptor(value, 'sourceId');
  const materialized = Object.getOwnPropertyDescriptor(value, 'materializedId');
  if (!source || !('value' in source) || !materialized || !('value' in materialized)) {
    throwInvalid(`Canvas Fragment ${entity} ID mapping fields must be data properties.`);
  }
  return { sourceId: source.value, materializedId: materialized.value };
}

function requireMappedId<Id extends string>(mapping: ReadonlyMap<Id, Id>, sourceId: Id, entity: string): Id {
  const id = mapping.get(sourceId);
  if (!id) throwInvalid(`Canvas Fragment ${entity} ID mapping is incomplete.`);
  return id;
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function throwInvalid(message: string): never {
  throw new CanvasFragmentError('INVALID_MATERIALIZATION', message);
}
