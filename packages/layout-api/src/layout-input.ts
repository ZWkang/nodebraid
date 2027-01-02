import { describeNonFiniteNumber } from '@nodebraid/diagnostics';
import type { CanvasEdge, CanvasNode, CanvasView, NodeId } from '@nodebraid/kernel';
import { isTrustedKernelView } from '@nodebraid/kernel/internal';

import type { LayoutInput, LayoutInputOptions, LayoutInputPort, LayoutPortSide } from './contracts';
import { describeValueType, LayoutError } from './layout-error';
import { describeInputType, iterateSafely } from './safe-iterable';

export function createLayoutInput(view: CanvasView, options: LayoutInputOptions): LayoutInput {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw new LayoutError(
      'INVALID_REQUEST',
      'Layout Request options must be an object.',
      Object.freeze({
        issue: 'INVALID_OPTIONS',
        receivedType: describeInputType(options),
      }),
    );
  }
  const mode = options.mode;
  if (typeof mode !== 'string') {
    throw new LayoutError(
      'INVALID_REQUEST',
      'Layout mode must be full or incremental.',
      Object.freeze({
        issue: 'INVALID_MODE',
        receivedType: describeValueType(mode),
      }),
    );
  }
  if (mode !== 'full' && mode !== 'incremental') {
    throw new LayoutError(
      'INVALID_REQUEST',
      'Layout mode must be full or incremental.',
      Object.freeze({ issue: 'INVALID_MODE', mode }),
    );
  }
  const fixedNodeIds = collectNodeIdSet(view, options.fixedNodeIds, {
    label: 'Fixed Node',
    invalidIssue: 'INVALID_FIXED_NODES',
    invalidMessage: 'Layout fixedNodeIds must be an iterable of Node IDs.',
    duplicateIssue: 'DUPLICATE_FIXED_NODE',
    unknownIssue: 'UNKNOWN_FIXED_NODE',
  });
  const rawNodeIds = options.nodeIds;
  let subsetNodeIds: ReadonlySet<NodeId> | undefined;
  if (rawNodeIds !== undefined) {
    subsetNodeIds = collectNodeIdSet(view, rawNodeIds, {
      label: 'Subset Node',
      invalidIssue: 'INVALID_SUBSET',
      invalidMessage: 'Layout subset nodeIds must be an iterable of Node IDs.',
      duplicateIssue: 'DUPLICATE_SUBSET_NODE',
      unknownIssue: 'UNKNOWN_SUBSET_NODE',
    });
    if (subsetNodeIds.size === 0) {
      throw new LayoutError(
        'INVALID_REQUEST',
        'Subset layout requires at least one Node.',
        Object.freeze({ issue: 'EMPTY_SUBSET' }),
      );
    }
    for (const fixedId of fixedNodeIds) {
      if (!subsetNodeIds.has(fixedId)) {
        throw new LayoutError(
          'INVALID_REQUEST',
          `Fixed Node "${fixedId}" is not in the Layout subset.`,
          Object.freeze({ issue: 'FIXED_NODE_OUTSIDE_SUBSET', nodeId: fixedId }),
        );
      }
    }
  }
  const portsOption = options.ports;
  if (
    portsOption !== undefined &&
    (typeof portsOption !== 'object' || portsOption === null || Array.isArray(portsOption))
  ) {
    throw new LayoutError(
      'INVALID_REQUEST',
      'Layout ports must be a record keyed by Node ID.',
      Object.freeze({ issue: 'INVALID_PORTS', receivedType: describeInputType(portsOption) }),
    );
  }
  const getNodePorts = options.getNodePorts;
  if (getNodePorts !== undefined && typeof getNodePorts !== 'function') {
    throw new LayoutError(
      'INVALID_REQUEST',
      'Layout getNodePorts must be a function.',
      Object.freeze({ issue: 'INVALID_PORT_RESOLVER', receivedType: describeInputType(getNodePorts) }),
    );
  }
  if (portsOption !== undefined && getNodePorts !== undefined) {
    throw new LayoutError(
      'INVALID_REQUEST',
      'Specify either ports or getNodePorts, not both.',
      Object.freeze({ issue: 'CONFLICTING_PORT_OPTIONS' }),
    );
  }
  const hasPortProjection = portsOption !== undefined || getNodePorts !== undefined;
  const isSubset = subsetNodeIds !== undefined && subsetNodeIds.size < view.snapshot.nodes.length;
  const useSparseExtraction =
    subsetNodeIds !== undefined && isTrustedKernelView(view) && subsetNodeIds.size * 4 < view.snapshot.nodes.length;
  const selectedNodes =
    subsetNodeIds === undefined
      ? view.snapshot.nodes
      : useSparseExtraction
        ? extractSparseNodes(view, subsetNodeIds)
        : view.snapshot.nodes.filter((node) => subsetNodeIds.has(node.id));
  const nodes = selectedNodes.map((node) => {
    if (node.size === undefined) {
      throw new LayoutError(
        'INVALID_INPUT',
        `Node "${node.id}" must have a Size before Layout.`,
        Object.freeze({ issue: 'MISSING_SIZE', nodeId: node.id }),
      );
    }
    const parentId =
      node.parentId !== undefined && (subsetNodeIds === undefined || subsetNodeIds.has(node.parentId))
        ? node.parentId
        : undefined;
    let ports: readonly LayoutInputPort[] | undefined;
    if (hasPortProjection) {
      const rawPorts =
        portsOption !== undefined
          ? Object.hasOwn(portsOption, node.id)
            ? portsOption[node.id]
            : undefined
          : getNodePorts!(node.id);
      if (rawPorts !== undefined) {
        ports = acceptNodePorts(node.id, rawPorts);
      }
    }
    return Object.freeze({
      id: node.id,
      position: Object.freeze({ ...node.position }),
      size: Object.freeze({ ...node.size }),
      fixed: fixedNodeIds.has(node.id),
      ...(parentId === undefined ? {} : { parentId }),
      ...(ports === undefined ? {} : { ports }),
    });
  });
  const selectedEdges =
    subsetNodeIds === undefined
      ? view.snapshot.edges
      : useSparseExtraction
        ? extractSparseInducedEdges(view, selectedNodes, subsetNodeIds)
        : view.snapshot.edges.filter(
            (edge) => subsetNodeIds.has(edge.source.nodeId) && subsetNodeIds.has(edge.target.nodeId),
          );
  const edges = selectedEdges.map((edge) =>
    Object.freeze({
      id: edge.id,
      sourceNodeId: edge.source.nodeId,
      targetNodeId: edge.target.nodeId,
      ...(hasPortProjection && edge.source.portId !== undefined ? { sourcePortId: edge.source.portId } : {}),
      ...(hasPortProjection && edge.target.portId !== undefined ? { targetPortId: edge.target.portId } : {}),
    }),
  );
  return Object.freeze({
    revision: view.snapshot.revision,
    mode,
    nodes: Object.freeze(nodes),
    edges: Object.freeze(edges),
    ...(isSubset ? { isSubset: true } : {}),
  });
}

function extractSparseNodes(view: CanvasView, subsetNodeIds: ReadonlySet<NodeId>): readonly CanvasNode[] {
  const nodes: CanvasNode[] = [];
  for (const id of subsetNodeIds) {
    const node = view.query.getNode(id);
    if (node !== undefined) nodes.push(node);
  }
  return nodes.sort((left, right) => compareIds(left.id, right.id));
}

function extractSparseInducedEdges(
  view: CanvasView,
  selectedNodes: readonly CanvasNode[],
  subsetNodeIds: ReadonlySet<NodeId>,
): readonly CanvasEdge[] {
  const induced: CanvasEdge[] = [];
  for (const node of selectedNodes) {
    for (const edge of view.query.getOutgoingEdges(node.id)) {
      if (subsetNodeIds.has(edge.target.nodeId)) {
        induced.push(edge);
      }
    }
  }
  return induced.sort((left, right) => compareIds(left.id, right.id));
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

interface NodeIdCollectionContract {
  readonly label: string;
  readonly invalidIssue: string;
  readonly invalidMessage: string;
  readonly duplicateIssue: string;
  readonly unknownIssue: string;
}

function collectNodeIdSet(view: CanvasView, value: unknown, contract: NodeIdCollectionContract): ReadonlySet<NodeId> {
  function throwInvalidCollection(): never {
    throw new LayoutError(
      'INVALID_REQUEST',
      contract.invalidMessage,
      Object.freeze({
        issue: contract.invalidIssue,
        receivedType: describeInputType(value),
      }),
    );
  }
  const collected = new Set<NodeId>();
  iterateSafely(value, throwInvalidCollection, (nodeId) => {
    if (typeof nodeId !== 'string') {
      throw new LayoutError(
        'INVALID_REQUEST',
        `${contract.label} does not exist in the Canvas View.`,
        Object.freeze({ issue: contract.unknownIssue, receivedType: describeValueType(nodeId) }),
      );
    }
    const typedNodeId = nodeId as NodeId;
    if (collected.has(typedNodeId)) {
      throw new LayoutError(
        'INVALID_REQUEST',
        `${contract.label} "${typedNodeId}" is listed more than once.`,
        Object.freeze({ issue: contract.duplicateIssue, nodeId: typedNodeId }),
      );
    }
    if (!view.query.getNode(typedNodeId)) {
      throw new LayoutError(
        'INVALID_REQUEST',
        `${contract.label} "${typedNodeId}" does not exist in the Canvas View.`,
        Object.freeze({ issue: contract.unknownIssue, nodeId: typedNodeId }),
      );
    }
    collected.add(typedNodeId);
  });
  return collected;
}

function acceptNodePorts(nodeId: NodeId, rawPorts: readonly LayoutInputPort[]): readonly LayoutInputPort[] | undefined {
  function throwInvalidPorts(): never {
    throw new LayoutError(
      'INVALID_INPUT',
      `Ports for Node "${nodeId}" must be iterable.`,
      Object.freeze({ issue: 'INVALID_PORTS', nodeId, receivedType: describeInputType(rawPorts) }),
    );
  }
  const seenPortIds = new Set<string>();
  const normalized: LayoutInputPort[] = [];
  iterateSafely(rawPorts, throwInvalidPorts, (rawEntry) => {
    const rawPort = rawEntry as LayoutInputPort;
    if (typeof rawPort !== 'object' || rawPort === null || Array.isArray(rawPort)) {
      throw new LayoutError(
        'INVALID_INPUT',
        `Port entry for Node "${nodeId}" must be an object.`,
        Object.freeze({ issue: 'INVALID_PORT', nodeId, receivedType: describeInputType(rawPort) }),
      );
    }
    const id = rawPort.id;
    if (typeof id !== 'string') {
      throw new LayoutError(
        'INVALID_INPUT',
        `Port ID for Node "${nodeId}" must be a non-empty string.`,
        Object.freeze({ issue: 'INVALID_PORT', nodeId, field: 'id', receivedType: describeValueType(id) }),
      );
    }
    if (id.length === 0) {
      throw new LayoutError(
        'INVALID_INPUT',
        `Port ID for Node "${nodeId}" must be a non-empty string.`,
        Object.freeze({ issue: 'INVALID_PORT', nodeId, field: 'id' }),
      );
    }
    if (seenPortIds.has(id)) {
      throw new LayoutError(
        'INVALID_INPUT',
        `Port "${id}" on Node "${nodeId}" is listed more than once.`,
        Object.freeze({ issue: 'DUPLICATE_PORT', nodeId, portId: id }),
      );
    }
    seenPortIds.add(id);
    const side = rawPort.side;
    if (side !== undefined && !isLayoutPortSide(side)) {
      throw new LayoutError(
        'INVALID_INPUT',
        `Port "${id}" on Node "${nodeId}" has an invalid side.`,
        Object.freeze({
          issue: 'INVALID_PORT',
          nodeId,
          portId: id,
          field: 'side',
          ...(typeof side === 'string' ? { side } : { receivedType: describeValueType(side) }),
        }),
      );
    }
    const order = rawPort.order;
    if (order !== undefined) {
      if (typeof order !== 'number') {
        throw new LayoutError(
          'INVALID_INPUT',
          `Port "${id}" on Node "${nodeId}" has an invalid order.`,
          Object.freeze({
            issue: 'INVALID_PORT',
            nodeId,
            portId: id,
            field: 'order',
            receivedType: describeValueType(order),
          }),
        );
      }
      if (!Number.isFinite(order)) {
        throw new LayoutError(
          'INVALID_INPUT',
          `Port "${id}" on Node "${nodeId}" has an invalid order.`,
          Object.freeze({
            issue: 'INVALID_PORT',
            nodeId,
            portId: id,
            field: 'order',
            receivedNumber: describeNonFiniteNumber(order),
          }),
        );
      }
    }
    const offset = rawPort.offset;
    if (offset !== undefined) {
      if (typeof offset !== 'number') {
        throw new LayoutError(
          'INVALID_INPUT',
          `Port "${id}" on Node "${nodeId}" has an invalid offset.`,
          Object.freeze({
            issue: 'INVALID_PORT',
            nodeId,
            portId: id,
            field: 'offset',
            receivedType: describeValueType(offset),
          }),
        );
      }
      if (!Number.isFinite(offset)) {
        throw new LayoutError(
          'INVALID_INPUT',
          `Port "${id}" on Node "${nodeId}" has an invalid offset.`,
          Object.freeze({
            issue: 'INVALID_PORT',
            nodeId,
            portId: id,
            field: 'offset',
            receivedNumber: describeNonFiniteNumber(offset),
          }),
        );
      }
      if (offset < 0 || offset > 1) {
        throw new LayoutError(
          'INVALID_INPUT',
          `Port "${id}" on Node "${nodeId}" offset must be in [0, 1].`,
          Object.freeze({ issue: 'INVALID_PORT', nodeId, portId: id, field: 'offset', offset }),
        );
      }
    }
    normalized.push(
      Object.freeze({
        id,
        ...(side === undefined ? {} : { side }),
        ...(order === undefined ? {} : { order: order === 0 ? 0 : order }),
        ...(offset === undefined ? {} : { offset: offset === 0 ? 0 : offset }),
      }),
    );
  });
  if (normalized.length === 0) return undefined;
  normalized.sort(comparePorts);
  return Object.freeze(normalized);
}

function isLayoutPortSide(value: unknown): value is LayoutPortSide {
  return value === 'left' || value === 'right' || value === 'top' || value === 'bottom';
}

function comparePorts(left: LayoutInputPort, right: LayoutInputPort): number {
  if (left.order !== undefined && right.order !== undefined) {
    if (left.order !== right.order) return left.order - right.order;
  } else if (left.order !== undefined) {
    return -1;
  } else if (right.order !== undefined) {
    return 1;
  }
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}
