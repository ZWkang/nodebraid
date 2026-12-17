import type {
  ConnectionAnchorIdentity,
  ConnectionPreviewTarget,
  InteractionProjection,
  NodeDragProjectionNode,
  TransientOverlayPath,
} from '@nodebraid/interaction-api';
import type { Point } from '@nodebraid/kernel';
import type { Viewport } from '@nodebraid/plugin-session';

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function capturePoint(value: unknown): Point {
  if (!isObjectRecord(value)) return value as Point;
  return Object.freeze({
    x: Reflect.get(value, 'x') as number,
    y: Reflect.get(value, 'y') as number,
  });
}

function captureViewport(value: unknown): Viewport {
  if (!isObjectRecord(value)) return value as Viewport;
  return Object.freeze({
    x: Reflect.get(value, 'x') as number,
    y: Reflect.get(value, 'y') as number,
    zoom: Reflect.get(value, 'zoom') as number,
  });
}

function captureAnchor(value: unknown): ConnectionAnchorIdentity {
  if (!isObjectRecord(value)) return value as ConnectionAnchorIdentity;
  const nodeId = Reflect.get(value, 'nodeId');
  const portId = Reflect.get(value, 'portId');
  const role = Reflect.get(value, 'role');
  return Object.freeze({
    nodeId,
    ...(portId === undefined ? {} : { portId }),
    role,
  }) as ConnectionAnchorIdentity;
}

function capturePreviewTarget(value: unknown): ConnectionPreviewTarget {
  if (!isObjectRecord(value)) return value as ConnectionPreviewTarget;
  const type = Reflect.get(value, 'type');
  if (type === 'none') return Object.freeze({ type: 'none' });
  if (type !== 'valid' && type !== 'invalid') {
    return Object.freeze({ type }) as unknown as ConnectionPreviewTarget;
  }
  const anchor = captureAnchor(Reflect.get(value, 'anchor'));
  if (type === 'valid') return Object.freeze({ type: 'valid', anchor });
  const rawReason = Reflect.get(value, 'reason');
  const reason = isObjectRecord(rawReason)
    ? Object.freeze({
        origin: Reflect.get(rawReason, 'origin'),
        code: Reflect.get(rawReason, 'code'),
        message: Reflect.get(rawReason, 'message'),
      })
    : rawReason;
  return Object.freeze({
    type: 'invalid',
    anchor,
    ...(reason === undefined ? {} : { reason }),
  }) as ConnectionPreviewTarget;
}

/**
 * Captures each caller-owned projection property once into an immutable snapshot
 * so post-call mutations cannot alter stored projections on reapplication.
 *
 * @internal
 */
export function captureInteractionProjection(value: InteractionProjection | null): InteractionProjection | null {
  if (value === null || !isObjectRecord(value)) return value;
  const type = Reflect.get(value, 'type');
  switch (type) {
    case 'transient-overlay': {
      const rawPaths = Reflect.get(value, 'paths');
      if (!Array.isArray(rawPaths)) {
        return Object.freeze({ type, paths: rawPaths }) as unknown as InteractionProjection;
      }
      const pathCount = rawPaths.length;
      const paths: TransientOverlayPath[] = [];
      for (let index = 0; index < pathCount; index += 1) {
        const candidate = rawPaths[index];
        if (!isObjectRecord(candidate)) {
          paths.push(candidate as TransientOverlayPath);
          continue;
        }
        const kind = Reflect.get(candidate, 'kind');
        const closed = Reflect.get(candidate, 'closed');
        const rawPoints = Reflect.get(candidate, 'points');
        if (!Array.isArray(rawPoints)) {
          paths.push(
            Object.freeze({
              points: rawPoints,
              ...(closed === undefined ? {} : { closed }),
              kind,
            }) as unknown as TransientOverlayPath,
          );
          continue;
        }
        const pointCount = rawPoints.length;
        const points: Point[] = [];
        for (let pointIndex = 0; pointIndex < pointCount; pointIndex += 1) {
          points.push(capturePoint(rawPoints[pointIndex]));
        }
        paths.push(
          Object.freeze({
            points: Object.freeze(points),
            ...(closed === undefined ? {} : { closed }),
            kind,
          }) as TransientOverlayPath,
        );
      }
      return Object.freeze({ type: 'transient-overlay', paths: Object.freeze(paths) });
    }
    case 'box-selection': {
      const rawRect = Reflect.get(value, 'rect');
      const rect = isObjectRecord(rawRect)
        ? Object.freeze({
            x: Reflect.get(rawRect, 'x') as number,
            y: Reflect.get(rawRect, 'y') as number,
            width: Reflect.get(rawRect, 'width') as number,
            height: Reflect.get(rawRect, 'height') as number,
          })
        : rawRect;
      return Object.freeze({ type: 'box-selection', rect }) as InteractionProjection;
    }
    case 'viewport-pan':
      return Object.freeze({
        type: 'viewport-pan',
        baseViewport: captureViewport(Reflect.get(value, 'baseViewport')),
        viewport: captureViewport(Reflect.get(value, 'viewport')),
      });
    case 'node-drag': {
      const rawNodes = Reflect.get(value, 'nodes');
      if (!Array.isArray(rawNodes)) {
        return Object.freeze({ type, nodes: rawNodes }) as unknown as InteractionProjection;
      }
      const nodeCount = rawNodes.length;
      const nodes: NodeDragProjectionNode[] = [];
      for (let index = 0; index < nodeCount; index += 1) {
        const candidate = rawNodes[index];
        if (!isObjectRecord(candidate)) {
          nodes.push(candidate as NodeDragProjectionNode);
          continue;
        }
        nodes.push(
          Object.freeze({
            nodeId: Reflect.get(candidate, 'nodeId'),
            basePosition: capturePoint(Reflect.get(candidate, 'basePosition')),
            position: capturePoint(Reflect.get(candidate, 'position')),
          }) as NodeDragProjectionNode,
        );
      }
      return Object.freeze({ type: 'node-drag', nodes: Object.freeze(nodes) });
    }
    case 'connection-preview':
      return Object.freeze({
        type: 'connection-preview',
        source: captureAnchor(Reflect.get(value, 'source')),
        pointerWorldPoint: capturePoint(Reflect.get(value, 'pointerWorldPoint')),
        target: capturePreviewTarget(Reflect.get(value, 'target')),
      });
    case 'edge-reconnection':
      return Object.freeze({
        type: 'edge-reconnection',
        edgeId: Reflect.get(value, 'edgeId'),
        endpoint: Reflect.get(value, 'endpoint'),
        fixedAnchor: captureAnchor(Reflect.get(value, 'fixedAnchor')),
        pointerWorldPoint: capturePoint(Reflect.get(value, 'pointerWorldPoint')),
        target: capturePreviewTarget(Reflect.get(value, 'target')),
      }) as InteractionProjection;
    default:
      return Object.freeze({ type }) as unknown as InteractionProjection;
  }
}
