import { describeNonFiniteNumber, type DiagnosticAttributes } from '@nodebraid/diagnostics';
import type { EdgeId, NodeId, Point } from '@nodebraid/kernel';

import type { LayoutEdgeWaypoints, LayoutInput, LayoutNodeSize, LayoutPosition, LayoutProposal } from './contracts';
import { describeValueType, LayoutError } from './layout-error';
import { freezeLayoutProposal } from './owned-values';
import { describeInputType, iterateSafely } from './safe-iterable';

export function validateLayoutProposal(input: LayoutInput, proposal: LayoutProposal): LayoutProposal {
  if (typeof proposal !== 'object' || proposal === null || Array.isArray(proposal)) {
    throwInvalidProposal('INVALID_PROPOSAL', 'Layout Proposal must be an object.', {
      receivedType: describeInputType(proposal),
    });
  }
  const expectedRevision = input.revision;
  const sourceRevision = proposal.sourceRevision;
  if (sourceRevision !== expectedRevision) {
    throwInvalidProposal('SOURCE_REVISION_MISMATCH', 'Layout Proposal does not match its Layout Input revision.', {
      expectedRevision,
      ...(typeof sourceRevision !== 'number'
        ? { receivedType: describeValueType(sourceRevision) }
        : Number.isFinite(sourceRevision)
          ? { sourceRevision }
          : { receivedNumber: describeNonFiniteNumber(sourceRevision) }),
    });
  }
  const rawPositions = proposal.positions;
  const inputNodes = new Map(input.nodes.map((node) => [node.id, node]));
  const seenNodeIds = new Set<NodeId>();
  const positions: LayoutPosition[] = [];
  iterateSafely(
    rawPositions,
    () =>
      throwInvalidProposal('INVALID_POSITIONS', 'Layout Proposal positions must be iterable.', {
        receivedType: describeInputType(rawPositions),
      }),
    (rawResult) => {
      if (typeof rawResult !== 'object' || rawResult === null || Array.isArray(rawResult)) {
        throwInvalidProposal('INVALID_POSITION', 'Layout Proposal contains an invalid Node position entry.', {
          receivedType: describeInputType(rawResult),
        });
      }
      const result = rawResult as LayoutPosition;
      const id = result.id;
      if (typeof id !== 'string') {
        throwInvalidProposal('UNKNOWN_NODE', 'Layout Proposal contains an unknown Node.', {
          receivedType: describeValueType(id),
        });
      }
      if (seenNodeIds.has(id)) {
        throwInvalidProposal('DUPLICATE_NODE', `Layout Proposal contains Node "${id}" more than once.`, {
          nodeId: id,
        });
      }
      const inputNode = inputNodes.get(id);
      if (!inputNode) {
        throwInvalidProposal('UNKNOWN_NODE', `Layout Proposal contains unknown Node "${id}".`, {
          nodeId: id,
        });
      }
      seenNodeIds.add(id);
      const receivedPosition = result.position;
      if (typeof receivedPosition !== 'object' || receivedPosition === null || Array.isArray(receivedPosition)) {
        throwInvalidProposal('INVALID_POSITION', `Layout Proposal contains an invalid position for Node "${id}".`, {
          nodeId: id,
          receivedType: describeInputType(receivedPosition),
        });
      }
      const position = {
        x: acceptCoordinate(receivedPosition.x, 'x', id),
        y: acceptCoordinate(receivedPosition.y, 'y', id),
      };
      if (inputNode.fixed && (position.x !== inputNode.position.x || position.y !== inputNode.position.y)) {
        throwInvalidProposal('FIXED_NODE_MOVED', `Layout Proposal moves Fixed Node "${id}".`, {
          nodeId: id,
          expected: Object.freeze({ ...inputNode.position }),
          actual: Object.freeze({ ...position }),
        });
      }
      positions.push({ id, position });
    },
  );
  for (const inputNode of input.nodes) {
    if (!seenNodeIds.has(inputNode.id)) {
      throwInvalidProposal('MISSING_NODE', `Layout Proposal is missing Node "${inputNode.id}".`, {
        nodeId: inputNode.id,
      });
    }
  }
  const rawSizes = proposal.sizes;
  let sizes: LayoutNodeSize[] | undefined;
  if (rawSizes !== undefined) {
    const seenSizeNodeIds = new Set<NodeId>();
    sizes = [];
    iterateSafely(
      rawSizes,
      () =>
        throwInvalidProposal('INVALID_SIZES', 'Layout Proposal sizes must be iterable.', {
          receivedType: describeInputType(rawSizes),
        }),
      (rawEntry) => {
        if (typeof rawEntry !== 'object' || rawEntry === null || Array.isArray(rawEntry)) {
          throwInvalidProposal('INVALID_SIZE', 'Layout Proposal contains an invalid Node size entry.', {
            receivedType: describeInputType(rawEntry),
          });
        }
        const entry = rawEntry as LayoutNodeSize;
        const id = entry.id;
        if (typeof id !== 'string') {
          throwInvalidProposal('UNKNOWN_NODE', 'Layout Proposal size contains an unknown Node.', {
            receivedType: describeValueType(id),
          });
        }
        if (seenSizeNodeIds.has(id)) {
          throwInvalidProposal(
            'DUPLICATE_NODE_SIZE',
            `Layout Proposal contains size for Node "${id}" more than once.`,
            {
              nodeId: id,
            },
          );
        }
        if (!inputNodes.has(id)) {
          throwInvalidProposal('UNKNOWN_NODE', `Layout Proposal size contains unknown Node "${id}".`, {
            nodeId: id,
          });
        }
        seenSizeNodeIds.add(id);
        const receivedSize = entry.size;
        if (typeof receivedSize !== 'object' || receivedSize === null || Array.isArray(receivedSize)) {
          throwInvalidProposal('INVALID_SIZE', `Layout Proposal contains an invalid size for Node "${id}".`, {
            nodeId: id,
            receivedType: describeInputType(receivedSize),
          });
        }
        const size = {
          width: acceptDimension(receivedSize.width, 'width', id),
          height: acceptDimension(receivedSize.height, 'height', id),
        };
        sizes!.push({ id, size });
      },
    );
    sizes.sort((left, right) => compareIds(left.id, right.id));
  }
  const rawEdgeWaypoints = proposal.edgeWaypoints;
  let edgeWaypoints: LayoutEdgeWaypoints[] | undefined;
  if (rawEdgeWaypoints !== undefined) {
    const inputEdges = new Map(input.edges.map((edge) => [edge.id, edge]));
    const seenEdgeIds = new Set<EdgeId>();
    edgeWaypoints = [];
    iterateSafely(
      rawEdgeWaypoints,
      () =>
        throwInvalidProposal('INVALID_EDGE_WAYPOINTS', 'Layout Proposal edgeWaypoints must be iterable.', {
          receivedType: describeInputType(rawEdgeWaypoints),
        }),
      (rawEntry) => {
        if (typeof rawEntry !== 'object' || rawEntry === null || Array.isArray(rawEntry)) {
          throwInvalidProposal('INVALID_EDGE_WAYPOINTS', 'Layout Proposal contains an invalid Edge waypoints entry.', {
            receivedType: describeInputType(rawEntry),
          });
        }
        const entry = rawEntry as LayoutEdgeWaypoints;
        const id = entry.id;
        if (typeof id !== 'string') {
          throwInvalidProposal('UNKNOWN_EDGE', 'Layout Proposal contains an unknown Edge.', {
            receivedType: describeValueType(id),
          });
        }
        if (seenEdgeIds.has(id)) {
          throwInvalidProposal(
            'DUPLICATE_EDGE',
            `Layout Proposal contains waypoints for Edge "${id}" more than once.`,
            {
              edgeId: id,
            },
          );
        }
        if (!inputEdges.has(id)) {
          throwInvalidProposal('UNKNOWN_EDGE', `Layout Proposal contains unknown Edge "${id}".`, {
            edgeId: id,
          });
        }
        seenEdgeIds.add(id);
        const rawPoints = entry.waypoints;
        const waypoints: Point[] = [];
        let index = 0;
        iterateSafely(
          rawPoints,
          () =>
            throwInvalidProposal('INVALID_WAYPOINT', `Layout Proposal waypoints for Edge "${id}" must be iterable.`, {
              edgeId: id,
              receivedType: describeInputType(rawPoints),
            }),
          (rawPoint) => {
            if (typeof rawPoint !== 'object' || rawPoint === null || Array.isArray(rawPoint)) {
              throwInvalidProposal(
                'INVALID_WAYPOINT',
                `Layout Proposal contains an invalid waypoint for Edge "${id}".`,
                {
                  edgeId: id,
                  index,
                  receivedType: describeInputType(rawPoint),
                },
              );
            }
            const point = rawPoint as Point;
            waypoints.push({
              x: acceptWaypointCoordinate(point.x, 'x', id, index),
              y: acceptWaypointCoordinate(point.y, 'y', id, index),
            });
            index += 1;
          },
        );
        edgeWaypoints!.push({ id, waypoints });
      },
    );
    edgeWaypoints.sort((left, right) => compareIds(left.id, right.id));
  }
  const sortedProposal: LayoutProposal = {
    sourceRevision,
    positions: positions.sort((left, right) => compareIds(left.id, right.id)),
    ...(sizes === undefined ? {} : { sizes }),
    ...(edgeWaypoints === undefined ? {} : { edgeWaypoints }),
  };
  return freezeLayoutProposal(sortedProposal);
}

function acceptCoordinate(value: number, coordinate: 'x' | 'y', nodeId: NodeId): number {
  if (typeof value !== 'number') {
    throwInvalidProposal('INVALID_POSITION', `Layout Proposal contains an invalid ${coordinate} coordinate.`, {
      nodeId,
      coordinate,
      receivedType: describeValueType(value),
    });
  }
  if (!Number.isFinite(value)) {
    throwInvalidProposal('INVALID_POSITION', `Layout Proposal contains an invalid ${coordinate} coordinate.`, {
      nodeId,
      coordinate,
      receivedNumber: describeNonFiniteNumber(value),
    });
  }
  return value;
}

function acceptDimension(value: number, dimension: 'width' | 'height', nodeId: NodeId): number {
  if (typeof value !== 'number') {
    throwInvalidProposal('INVALID_SIZE', `Layout Proposal contains an invalid ${dimension} dimension.`, {
      nodeId,
      dimension,
      receivedType: describeValueType(value),
    });
  }
  if (!Number.isFinite(value)) {
    throwInvalidProposal('INVALID_SIZE', `Layout Proposal contains an invalid ${dimension} dimension.`, {
      nodeId,
      dimension,
      receivedNumber: describeNonFiniteNumber(value),
    });
  }
  if (value < 0) {
    throwInvalidProposal('INVALID_SIZE', `Layout Proposal contains a negative ${dimension} dimension.`, {
      nodeId,
      dimension,
      value,
    });
  }
  return value === 0 ? 0 : value;
}

function acceptWaypointCoordinate(value: number, coordinate: 'x' | 'y', edgeId: EdgeId, index: number): number {
  if (typeof value !== 'number') {
    throwInvalidProposal('INVALID_WAYPOINT', `Layout Proposal contains an invalid waypoint ${coordinate} coordinate.`, {
      edgeId,
      index,
      coordinate,
      receivedType: describeValueType(value),
    });
  }
  if (!Number.isFinite(value)) {
    throwInvalidProposal('INVALID_WAYPOINT', `Layout Proposal contains an invalid waypoint ${coordinate} coordinate.`, {
      edgeId,
      index,
      coordinate,
      receivedNumber: describeNonFiniteNumber(value),
    });
  }
  return value;
}

function throwInvalidProposal(issue: string, message: string, details: DiagnosticAttributes): never {
  throw new LayoutError('INVALID_PROPOSAL', message, Object.freeze({ issue, ...details }));
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
