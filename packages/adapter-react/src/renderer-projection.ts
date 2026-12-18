import { useCallback, useMemo, useSyncExternalStore } from 'react';

import type { EdgeId, NodeId } from '@nodebraid/kernel';
import type {
  OverlayAnchorTarget,
  OverlayGeometry,
  RendererProjectionSnapshot,
  RendererService,
} from '@nodebraid/plugin-renderer';
import type { Viewport } from '@nodebraid/plugin-session';

const noopSubscribe = () => () => {};

type ExtractedTarget =
  | { readonly kind: 'null' }
  | { readonly kind: 'node'; readonly nodeId: NodeId }
  | { readonly kind: 'edge-label'; readonly edgeId: EdgeId }
  | { readonly kind: 'port'; readonly nodeId: NodeId; readonly portId: string }
  | { readonly kind: 'raw'; readonly value: OverlayAnchorTarget };

export function useRendererProjection(renderer: RendererService): RendererProjectionSnapshot {
  const subscribe = useCallback((listener: () => void) => renderer.subscribeProjection(listener), [renderer]);
  const getSnapshot = useCallback(() => renderer.getProjectionSnapshot(), [renderer]);
  return useSyncExternalStore(subscribe, getSnapshot);
}

export function useOverlayGeometry(
  renderer: RendererService,
  target: OverlayAnchorTarget | null,
): OverlayGeometry | null {
  const extracted = extractTarget(target);
  const kind = extracted.kind;
  const primaryId =
    extracted.kind === 'node' || extracted.kind === 'port'
      ? extracted.nodeId
      : extracted.kind === 'edge-label'
        ? extracted.edgeId
        : undefined;
  const secondaryId = extracted.kind === 'port' ? extracted.portId : undefined;
  const rawTarget = extracted.kind === 'raw' ? extracted.value : undefined;

  const stableTarget = useMemo<OverlayAnchorTarget | null>(() => {
    if (kind === 'null') return null;
    if (kind === 'node') return Object.freeze({ type: 'node', nodeId: primaryId as NodeId });
    if (kind === 'edge-label') return Object.freeze({ type: 'edge-label', edgeId: primaryId as EdgeId });
    if (kind === 'port') {
      return Object.freeze({ type: 'port', nodeId: primaryId as NodeId, portId: secondaryId as string });
    }
    return rawTarget as OverlayAnchorTarget;
  }, [kind, primaryId, secondaryId, rawTarget]);

  const subscribe = useCallback(
    (listener: () => void) => (stableTarget === null ? noopSubscribe() : renderer.subscribeProjection(listener)),
    [renderer, stableTarget],
  );

  const getSnapshot = useMemo(() => {
    if (stableTarget === null) return () => null;
    let hasCached = false;
    let cached: OverlayGeometry | null = null;
    return (): OverlayGeometry | null => {
      const next = renderer.resolveOverlayGeometry(stableTarget);
      if (hasCached && overlayGeometriesEqual(cached, next)) return cached;
      hasCached = true;
      cached = next;
      return next;
    };
  }, [renderer, stableTarget]);

  return useSyncExternalStore(subscribe, getSnapshot);
}

export function formatViewportCssTransform(viewport: Viewport): string {
  if (typeof viewport !== 'object' || viewport === null || Array.isArray(viewport)) {
    throw new TypeError('viewport must be an object.');
  }
  const { x: rawX, y: rawY, zoom: rawZoom } = viewport;
  if (typeof rawX !== 'number' || !Number.isFinite(rawX)) {
    throw new RangeError('viewport.x must be a finite number.');
  }
  if (typeof rawY !== 'number' || !Number.isFinite(rawY)) {
    throw new RangeError('viewport.y must be a finite number.');
  }
  if (typeof rawZoom !== 'number' || !Number.isFinite(rawZoom) || rawZoom <= 0) {
    throw new RangeError('viewport.zoom must be a finite number greater than 0.');
  }
  const x = rawX === 0 ? 0 : rawX;
  const y = rawY === 0 ? 0 : rawY;
  return `translate(${x}px, ${y}px) scale(${rawZoom})`;
}

function extractTarget(target: OverlayAnchorTarget | null): ExtractedTarget {
  if (target === null) return { kind: 'null' };
  if (typeof target !== 'object' || Array.isArray(target)) return { kind: 'raw', value: target };
  const record = target as unknown as Record<string, unknown>;
  const type = record.type;
  if (type === 'node') {
    const nodeId = record.nodeId;
    if (typeof nodeId === 'string' && nodeId.length > 0) return { kind: 'node', nodeId: nodeId as NodeId };
    return { kind: 'raw', value: { type, nodeId } as unknown as OverlayAnchorTarget };
  }
  if (type === 'edge-label') {
    const edgeId = record.edgeId;
    if (typeof edgeId === 'string' && edgeId.length > 0) return { kind: 'edge-label', edgeId: edgeId as EdgeId };
    return { kind: 'raw', value: { type, edgeId } as unknown as OverlayAnchorTarget };
  }
  if (type === 'port') {
    const nodeId = record.nodeId;
    const portId = record.portId;
    if (typeof nodeId === 'string' && nodeId.length > 0 && typeof portId === 'string' && portId.length > 0) {
      return { kind: 'port', nodeId: nodeId as NodeId, portId };
    }
    return { kind: 'raw', value: { type, nodeId, portId } as unknown as OverlayAnchorTarget };
  }
  return { kind: 'raw', value: { type } as unknown as OverlayAnchorTarget };
}

function overlayGeometriesEqual(left: OverlayGeometry | null, right: OverlayGeometry | null): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return (
    left.visible === right.visible &&
    Object.is(left.worldRect.x, right.worldRect.x) &&
    Object.is(left.worldRect.y, right.worldRect.y) &&
    Object.is(left.worldRect.width, right.worldRect.width) &&
    Object.is(left.worldRect.height, right.worldRect.height) &&
    Object.is(left.screenRect.x, right.screenRect.x) &&
    Object.is(left.screenRect.y, right.screenRect.y) &&
    Object.is(left.screenRect.width, right.screenRect.width) &&
    Object.is(left.screenRect.height, right.screenRect.height) &&
    Object.is(left.worldPoint.x, right.worldPoint.x) &&
    Object.is(left.worldPoint.y, right.worldPoint.y) &&
    Object.is(left.screenPoint.x, right.screenPoint.x) &&
    Object.is(left.screenPoint.y, right.screenPoint.y)
  );
}
