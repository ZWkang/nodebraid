import type { LayoutProposal } from './contracts';

export function freezeLayoutProposal(proposal: LayoutProposal): LayoutProposal {
  const positions = proposal.positions.map((position) =>
    Object.freeze({
      id: position.id,
      position: Object.freeze({ ...position.position }),
    }),
  );
  const sizes =
    proposal.sizes === undefined
      ? undefined
      : Object.freeze(
          proposal.sizes.map((entry) =>
            Object.freeze({
              id: entry.id,
              size: Object.freeze({ ...entry.size }),
            }),
          ),
        );
  const edgeWaypoints =
    proposal.edgeWaypoints === undefined
      ? undefined
      : Object.freeze(
          proposal.edgeWaypoints.map((entry) =>
            Object.freeze({
              id: entry.id,
              waypoints: Object.freeze(entry.waypoints.map((point) => Object.freeze({ ...point }))),
            }),
          ),
        );
  return Object.freeze({
    sourceRevision: proposal.sourceRevision,
    positions: Object.freeze(positions),
    ...(sizes === undefined ? {} : { sizes }),
    ...(edgeWaypoints === undefined ? {} : { edgeWaypoints }),
  });
}
