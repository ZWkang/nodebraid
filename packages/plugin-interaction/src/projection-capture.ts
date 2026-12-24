import type {
  AlignmentGuide,
  ConnectionAnchorIdentity,
  ConnectionPreviewTarget,
  InteractionProjection,
  NodeDragDropTarget,
  NodeDragProjectionNode,
  TransientOverlayPath,
} from '@nodebraid/interaction-api';
import type { Point, Size } from '@nodebraid/kernel';
import type { Viewport } from '@nodebraid/plugin-session';

const EMPTY_FROZEN_ARRAY: readonly never[] = Object.freeze([]);
const EMPTY_FROZEN_RECORD: Readonly<Record<string, never>> = Object.freeze({});

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function captureNonRecordValue(value: unknown): unknown {
  return Array.isArray(value) || typeof value === 'function' ? EMPTY_FROZEN_ARRAY : value;
}

function captureNonArrayCollection(value: unknown): unknown {
  return (typeof value === 'object' && value !== null) || typeof value === 'function' ? EMPTY_FROZEN_RECORD : value;
}

function captureIndexedItems<Output>(
  raw: readonly unknown[],
  captureItem: (item: unknown) => Output,
): readonly Output[] {
  const length = +raw.length;
  const captured: Output[] = [];
  for (const index of Array.prototype.keys.call({ length })) {
    captured.push(captureItem(Object.hasOwn(raw, index) ? raw[index] : undefined));
  }
  return Object.freeze(captured);
}

function capturePoint(value: unknown): Point {
  if (!isObjectRecord(value)) return captureNonRecordValue(value) as Point;
  return Object.freeze({
    x: Reflect.get(value, 'x') as number,
    y: Reflect.get(value, 'y') as number,
  });
}

function captureSize(value: unknown): Size {
  if (!isObjectRecord(value)) return captureNonRecordValue(value) as Size;
  return Object.freeze({
    width: Reflect.get(value, 'width') as number,
    height: Reflect.get(value, 'height') as number,
  });
}

function captureViewport(value: unknown): Viewport {
  if (!isObjectRecord(value)) return captureNonRecordValue(value) as Viewport;
  return Object.freeze({
    x: Reflect.get(value, 'x') as number,
    y: Reflect.get(value, 'y') as number,
    zoom: Reflect.get(value, 'zoom') as number,
  });
}

function captureAnchor(value: unknown): ConnectionAnchorIdentity {
  if (!isObjectRecord(value)) return captureNonRecordValue(value) as ConnectionAnchorIdentity;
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
  if (!isObjectRecord(value)) return captureNonRecordValue(value) as ConnectionPreviewTarget;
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
    : captureNonRecordValue(rawReason);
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
  if (value === null) return null;
  if (!isObjectRecord(value)) return captureNonRecordValue(value) as InteractionProjection;
  const type = Reflect.get(value, 'type');
  switch (type) {
    case 'transient-overlay': {
      const rawPaths = Reflect.get(value, 'paths');
      if (!Array.isArray(rawPaths)) {
        return Object.freeze({
          type,
          paths: captureNonArrayCollection(rawPaths),
        }) as unknown as InteractionProjection;
      }
      const paths = captureIndexedItems(rawPaths, (candidate) => {
        if (!isObjectRecord(candidate)) return captureNonRecordValue(candidate) as TransientOverlayPath;
        const kind = Reflect.get(candidate, 'kind');
        const closed = Reflect.get(candidate, 'closed');
        const rawPoints = Reflect.get(candidate, 'points');
        const points = Array.isArray(rawPoints)
          ? captureIndexedItems(rawPoints, capturePoint)
          : captureNonArrayCollection(rawPoints);
        return Object.freeze({
          points,
          ...(closed === undefined ? {} : { closed }),
          kind,
        }) as TransientOverlayPath;
      });
      return Object.freeze({ type: 'transient-overlay', paths });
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
        : captureNonRecordValue(rawRect);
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
        return Object.freeze({
          type,
          nodes: captureNonArrayCollection(rawNodes),
        }) as unknown as InteractionProjection;
      }
      const nodes = captureIndexedItems(rawNodes, (candidate) => {
        if (!isObjectRecord(candidate)) return captureNonRecordValue(candidate) as NodeDragProjectionNode;
        return Object.freeze({
          nodeId: Reflect.get(candidate, 'nodeId'),
          basePosition: capturePoint(Reflect.get(candidate, 'basePosition')),
          position: capturePoint(Reflect.get(candidate, 'position')),
        }) as NodeDragProjectionNode;
      });
      const rawGuides = Reflect.get(value, 'guides');
      const guides =
        rawGuides === undefined
          ? undefined
          : Array.isArray(rawGuides)
            ? captureIndexedItems(rawGuides, (candidate) => {
                if (!isObjectRecord(candidate)) return captureNonRecordValue(candidate) as AlignmentGuide;
                return Object.freeze({
                  orientation: Reflect.get(candidate, 'orientation'),
                  position: Reflect.get(candidate, 'position'),
                  start: Reflect.get(candidate, 'start'),
                  end: Reflect.get(candidate, 'end'),
                }) as AlignmentGuide;
              })
            : (captureNonArrayCollection(rawGuides) as readonly AlignmentGuide[]);
      const rawDropTarget = Reflect.get(value, 'dropTarget');
      const dropTarget =
        rawDropTarget === undefined
          ? undefined
          : isObjectRecord(rawDropTarget)
            ? Reflect.get(rawDropTarget, 'type') === 'group'
              ? (Object.freeze({
                  type: 'group',
                  nodeId: Reflect.get(rawDropTarget, 'nodeId'),
                }) as NodeDragDropTarget)
              : Reflect.get(rawDropTarget, 'type') === 'edge'
                ? (Object.freeze({
                    type: 'edge',
                    edgeId: Reflect.get(rawDropTarget, 'edgeId'),
                  }) as NodeDragDropTarget)
                : (Object.freeze({
                    type: Reflect.get(rawDropTarget, 'type'),
                  }) as unknown as NodeDragDropTarget)
            : (captureNonRecordValue(rawDropTarget) as NodeDragDropTarget);
      return Object.freeze({
        type: 'node-drag',
        nodes,
        ...(guides === undefined ? {} : { guides }),
        ...(dropTarget === undefined ? {} : { dropTarget }),
      });
    }
    case 'node-resize':
      return Object.freeze({
        type: 'node-resize',
        nodeId: Reflect.get(value, 'nodeId'),
        basePosition: capturePoint(Reflect.get(value, 'basePosition')),
        baseSize: captureSize(Reflect.get(value, 'baseSize')),
        position: capturePoint(Reflect.get(value, 'position')),
        size: captureSize(Reflect.get(value, 'size')),
      }) as InteractionProjection;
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
    case 'edge-waypoint-drag': {
      const rawBaseWaypoints = Reflect.get(value, 'baseWaypoints');
      const rawWaypoints = Reflect.get(value, 'waypoints');
      return Object.freeze({
        type: 'edge-waypoint-drag',
        edgeId: Reflect.get(value, 'edgeId'),
        baseWaypoints: Array.isArray(rawBaseWaypoints)
          ? captureIndexedItems(rawBaseWaypoints, capturePoint)
          : captureNonArrayCollection(rawBaseWaypoints),
        waypoints: Array.isArray(rawWaypoints)
          ? captureIndexedItems(rawWaypoints, capturePoint)
          : captureNonArrayCollection(rawWaypoints),
      }) as InteractionProjection;
    }
    default:
      return Object.freeze({ type }) as unknown as InteractionProjection;
  }
}
