import { snapshotCounts } from '@nodebraid/kernel/internal';
import type { CanvasEdge, CanvasNode, NodeId } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import type { WorldBounds } from '@nodebraid/spatial-index';

import {
  computeWorldTransform,
  LABEL_FONT,
  paintCanvas2dScene,
  paintCanvas2dStaticLayerContent,
  paintCanvas2dTransientLayerContent,
  PORT_LABEL_FONT,
  PORT_RADIUS,
  resolveEffectiveViewport,
  shouldAbortPaint,
  type Canvas2dPaintScene,
  type Canvas2dSurfaceMetrics,
} from './canvas2d-paint';
import { createDefaultEdgeRoute, isDefaultRoutedEdge, type EdgeGeometry } from './edge-geometry';
import { computeCullingWorldBounds } from './overlay-geometry';
import { getNodePortGeometries, resolveEdgeEndpointPoint, type PortsByNode } from './port-geometry';

/** Maximum offscreen static-layer backing pixel count (~64 MiB RGBA at 4 bytes/px). */
export const MAX_STATIC_CACHE_PIXELS = 4096 * 4096;

/** Dirty backing-pixel ratio above which a full static layer refresh is preferred over clipped partial passes. */
const DIRTY_RECT_FALLBACK_RATIO = 0.45;

/** Maximum disjoint pixel rects kept before coalescing to a single bounding rect. */
const MAX_DIRTY_PIXEL_RECTS = 8;

/** Built-in node visual extent beyond node.size (selected stroke 3px + port radius 4px + stroke). */
const NODE_PAINT_PADDING = PORT_RADIUS + 4;

/** Built-in edge visual extent beyond route bounds (selected stroke 2.75px + arrowheads + round caps/joins). */
const EDGE_PAINT_PADDING = 14;

/** @internal */
export type Canvas2dPaintMode = 'direct-full' | 'full' | 'dirty-rect' | 'overlay-only';

/** @internal */
export interface Canvas2dFrameMetrics {
  readonly mode: Canvas2dPaintMode;
  readonly staticNodesPainted: number;
  readonly staticEdgesPainted: number;
  readonly dirtyPixelArea: number;
  readonly totalPixelArea: number;
  readonly dirtyPixelRatio: number;
  readonly dirtyRectCount: number;
  readonly extraVramBytes: number;
}

interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CachedSurfaceKey {
  readonly backingWidth: number;
  readonly backingHeight: number;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly dpr: number;
}

interface CachedViewportKey {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/**
 * Manages an offscreen static-entity bitmap layer and dirty-rect partial repaint scheduler
 * for Canvas2D, compositing static entities + transient interaction overlays onto the visible canvas.
 * @internal
 */
export class Canvas2dLayerCompositor {
  private readonly createOffscreenCanvas: () => HTMLCanvasElement | null;
  private staticCanvas: HTMLCanvasElement | null = null;
  private staticCtx: CanvasRenderingContext2D | null = null;
  private staticContextLost = false;
  private removeStaticListeners: Array<() => void> = [];
  private forceDirectFull = false;

  private valid = false;
  private fullDirty = true;
  private dirtyWorldRects: WorldBounds[] = [];
  private lastSurface: CachedSurfaceKey | null = null;
  private lastViewport: CachedViewportKey | null = null;
  private lastHasNesting = false;
  private lastSimplifiedEdges = false;
  private lastSimplifiedNodes = false;
  private lastUsedCustomRenderNode = false;
  private maxEdgeLabelHalfWidth = 0;
  private maxPortLabelHalfWidth = 0;

  constructor(createOffscreenCanvas: () => HTMLCanvasElement | null) {
    this.createOffscreenCanvas = createOffscreenCanvas;
  }

  /** Returns the estimated extra RGBA backing store bytes currently held by the static cache. */
  get extraVramBytes(): number {
    if (!this.staticCanvas) return 0;
    return this.staticCanvas.width * this.staticCanvas.height * 4;
  }

  /** Marks the entire static layer dirty (next paint performs a full static rebuild). */
  markFullDirty(): void {
    this.fullDirty = true;
    this.dirtyWorldRects.length = 0;
  }

  /** Records a world-space bounding box that changed in the static layer. */
  markDirtyWorldBounds(bounds: WorldBounds | null | undefined): void {
    if (!bounds || this.fullDirty) return;
    if (
      !Number.isFinite(bounds.minX) ||
      !Number.isFinite(bounds.minY) ||
      !Number.isFinite(bounds.maxX) ||
      !Number.isFinite(bounds.maxY)
    ) {
      this.markFullDirty();
      return;
    }
    this.dirtyWorldRects.push(bounds);
  }

  /** Drops static layer validity (called on context loss/restore, resize, reset, or rollback). */
  invalidateSurface(): void {
    this.valid = false;
    this.fullDirty = true;
    this.dirtyWorldRects.length = 0;
    this.lastSurface = null;
    this.lastViewport = null;
  }

  /** Forces direct-full repaint on the display canvas (used by equivalence oracles). */
  setForceDirectFull(force: boolean): void {
    this.forceDirectFull = force;
    if (force) {
      this.invalidateSurface();
    }
  }

  /** Releases the offscreen static canvas backing store to reclaim VRAM immediately. */
  dispose(): void {
    this.invalidateSurface();
    this.detachStaticListeners();
    this.staticContextLost = false;
    if (this.staticCanvas) {
      this.staticCanvas.width = 0;
      this.staticCanvas.height = 0;
    }
    this.staticCanvas = null;
    this.staticCtx = null;
  }

  /** Measures text width on the offscreen 2D context when available, with a conservative fallback. */
  measureTextHalfWidth(text: string, font: string): number {
    const ctx = this.staticCtx;
    if (ctx && typeof ctx.measureText === 'function') {
      ctx.save();
      try {
        ctx.font = font;
        const measured = ctx.measureText(text).width;
        if (Number.isFinite(measured) && measured >= 0) return measured / 2;
      } finally {
        ctx.restore();
      }
    }
    return text.length * 8 + 8;
  }

  /**
   * Paints one frame to `displayCtx`, reusing or partially updating the offscreen static layer
   * whenever safe and falling back conservatively to full repaint otherwise.
   */
  paint(
    displayCtx: CanvasRenderingContext2D,
    scene: Canvas2dPaintScene,
    surface: Canvas2dSurfaceMetrics,
    overscan: number,
  ): Canvas2dFrameMetrics {
    const totalPixelArea = surface.backingSize.width * surface.backingSize.height;
    const effectiveViewport = resolveEffectiveViewport(scene);
    const canUseStaticLayer =
      !this.forceDirectFull &&
      !this.staticContextLost &&
      totalPixelArea > 0 &&
      totalPixelArea <= MAX_STATIC_CACHE_PIXELS &&
      typeof displayCtx.drawImage === 'function' &&
      this.ensureStaticContext(surface.backingSize.width, surface.backingSize.height) &&
      !this.isStaticContextLost();

    if (!canUseStaticLayer || !this.staticCanvas || !this.staticCtx) {
      this.releaseStaticBufferIfOversized(totalPixelArea);
      return this.paintDirectFull(displayCtx, scene, surface, overscan, totalPixelArea);
    }

    const staticCanvas = this.staticCanvas;
    const staticCtx = this.staticCtx;
    const surfaceMatches = surfaceEquals(this.lastSurface, surface);
    const viewportMatches = viewportEquals(this.lastViewport, effectiveViewport);
    const hasNesting = scene.hierarchy?.hasNesting ?? false;
    const hierarchyMatches = hasNesting === this.lastHasNesting;
    const hasCustomRenderNode = scene.renderNode !== undefined;
    const customRendererMatches = hasCustomRenderNode === this.lastUsedCustomRenderNode;
    const hasDirtyWorldChanges = this.dirtyWorldRects.length > 0;

    // Conservative LOD check: below zoom 0.35, simplified mode depends on total visible counts;
    // fall back to full static repaint if large-graph LOD thresholds could apply during a static mutation.
    const zoomedOutLodRisk =
      hasDirtyWorldChanges &&
      effectiveViewport.zoom < 0.35 &&
      (this.lastSimplifiedEdges || this.lastSimplifiedNodes || hasLargeGraph(scene.baseline));

    // Pure overlay change: static layer is 100% valid & clean — repaint 0 static entities!
    const isOverlayOnly =
      this.valid &&
      !this.fullDirty &&
      !hasDirtyWorldChanges &&
      surfaceMatches &&
      viewportMatches &&
      hierarchyMatches &&
      customRendererMatches;

    if (isOverlayOnly) {
      if (this.isStaticContextLost()) {
        this.invalidateSurface();
        return this.paintDirectFull(displayCtx, scene, surface, overscan, totalPixelArea);
      }
      this.compositeAndPaintTransient(displayCtx, staticCanvas, scene, surface, effectiveViewport, overscan);
      if (this.isStaticContextLost() && !this.isDisplayAborted(displayCtx, scene)) {
        this.invalidateSurface();
        return this.paintDirectFull(displayCtx, scene, surface, overscan, totalPixelArea);
      }
      return {
        mode: 'overlay-only',
        staticNodesPainted: 0,
        staticEdgesPainted: 0,
        dirtyPixelArea: 0,
        totalPixelArea,
        dirtyPixelRatio: 0,
        dirtyRectCount: 0,
        extraVramBytes: this.extraVramBytes,
      };
    }

    // Can we do a dirty-rect partial repaint on the static layer?
    // Custom `renderNode` has unbounded drawing, so any static entity mutation MUST fall back to full refresh.
    const canPartialRepaint =
      this.valid &&
      !this.fullDirty &&
      hasDirtyWorldChanges &&
      surfaceMatches &&
      viewportMatches &&
      hierarchyMatches &&
      !hasCustomRenderNode &&
      !this.lastUsedCustomRenderNode &&
      !zoomedOutLodRisk;

    if (canPartialRepaint) {
      const { scale, translateX, translateY } = computeWorldTransform(surface, effectiveViewport);
      const pixelRects = buildMergedDirtyPixelRects(
        this.dirtyWorldRects,
        scale,
        translateX,
        translateY,
        surface.backingSize.width,
        surface.backingSize.height,
        surface.dpr,
      );

      if (pixelRects !== null) {
        let dirtyPixelArea = 0;
        for (const rect of pixelRects) dirtyPixelArea += rect.width * rect.height;
        const dirtyPixelRatio = totalPixelArea > 0 ? dirtyPixelArea / totalPixelArea : 1;

        if (dirtyPixelRatio <= DIRTY_RECT_FALLBACK_RATIO) {
          let staticNodesPainted = 0;
          let staticEdgesPainted = 0;

          if (pixelRects.length > 0) {
            const cullingBounds = computeCullingWorldBounds(effectiveViewport, surface.targetSize, overscan);
            const nodeQueryMargin =
              NODE_PAINT_PADDING + (this.maxPortLabelHalfWidth > 0 ? this.maxPortLabelHalfWidth + 16 : 4);
            const edgeQueryMargin =
              EDGE_PAINT_PADDING + (this.maxEdgeLabelHalfWidth > 0 ? this.maxEdgeLabelHalfWidth + 12 : 4);

            for (const rect of pixelRects) {
              const worldRect = pixelRectToWorldBounds(rect, scale, translateX, translateY);
              if (!worldRect) {
                // Non-finite inverse projection -> fall back to full refresh.
                return this.paintFullStaticAndComposite(
                  displayCtx,
                  staticCanvas,
                  staticCtx,
                  scene,
                  surface,
                  effectiveViewport,
                  overscan,
                  totalPixelArea,
                );
              }

              const nodeQueryBounds = intersectWorldBounds(
                expandWorldBounds(worldRect, nodeQueryMargin),
                cullingBounds,
              );
              const edgeQueryBounds = intersectWorldBounds(
                expandWorldBounds(worldRect, edgeQueryMargin),
                cullingBounds,
              );

              staticCtx.save();
              try {
                staticCtx.setTransform(1, 0, 0, 1, 0, 0);
                staticCtx.beginPath();
                staticCtx.rect(rect.x, rect.y, rect.width, rect.height);
                staticCtx.clip();
                staticCtx.clearRect(rect.x, rect.y, rect.width, rect.height);
                staticCtx.setTransform(scale, 0, 0, scale, translateX, translateY);

                if (nodeQueryBounds !== null || edgeQueryBounds !== null) {
                  const result = paintCanvas2dStaticLayerContent(
                    staticCtx,
                    scene,
                    effectiveViewport.zoom,
                    surface.dpr,
                    {
                      nodeQueryBounds,
                      edgeQueryBounds,
                      simplifiedEdgesOverride: this.lastSimplifiedEdges,
                      simplifiedNodesOverride: this.lastSimplifiedNodes,
                    },
                  );
                  staticNodesPainted += result.nodesPainted;
                  staticEdgesPainted += result.edgesPainted;
                  if (result.maxEdgeLabelHalfWidth > this.maxEdgeLabelHalfWidth) {
                    this.maxEdgeLabelHalfWidth = result.maxEdgeLabelHalfWidth;
                  }
                  if (result.maxPortLabelHalfWidth > this.maxPortLabelHalfWidth) {
                    this.maxPortLabelHalfWidth = result.maxPortLabelHalfWidth;
                  }
                }
              } finally {
                staticCtx.restore();
              }

              if (this.isStaticContextLost()) {
                this.invalidateSurface();
                if (!this.isDisplayAborted(displayCtx, scene)) {
                  return this.paintDirectFull(displayCtx, scene, surface, overscan, totalPixelArea);
                }
                return {
                  mode: 'dirty-rect',
                  staticNodesPainted,
                  staticEdgesPainted,
                  dirtyPixelArea,
                  totalPixelArea,
                  dirtyPixelRatio,
                  dirtyRectCount: pixelRects.length,
                  extraVramBytes: this.extraVramBytes,
                };
              }

              if (shouldAbortPaint(staticCtx, scene)) {
                this.invalidateSurface();
                return {
                  mode: 'dirty-rect',
                  staticNodesPainted,
                  staticEdgesPainted,
                  dirtyPixelArea,
                  totalPixelArea,
                  dirtyPixelRatio,
                  dirtyRectCount: pixelRects.length,
                  extraVramBytes: this.extraVramBytes,
                };
              }
            }
          }

          this.dirtyWorldRects.length = 0;
          this.compositeAndPaintTransient(displayCtx, staticCanvas, scene, surface, effectiveViewport, overscan);
          return {
            mode: 'dirty-rect',
            staticNodesPainted,
            staticEdgesPainted,
            dirtyPixelArea,
            totalPixelArea,
            dirtyPixelRatio,
            dirtyRectCount: pixelRects.length,
            extraVramBytes: this.extraVramBytes,
          };
        }
      }
    }

    // Conservative full static layer refresh.
    return this.paintFullStaticAndComposite(
      displayCtx,
      staticCanvas,
      staticCtx,
      scene,
      surface,
      effectiveViewport,
      overscan,
      totalPixelArea,
    );
  }

  private paintFullStaticAndComposite(
    displayCtx: CanvasRenderingContext2D,
    staticCanvas: HTMLCanvasElement,
    staticCtx: CanvasRenderingContext2D,
    scene: Canvas2dPaintScene,
    surface: Canvas2dSurfaceMetrics,
    effectiveViewport: Readonly<{ x: number; y: number; zoom: number }>,
    overscan: number,
    totalPixelArea: number,
  ): Canvas2dFrameMetrics {
    const { scale, translateX, translateY } = computeWorldTransform(surface, effectiveViewport);
    const cullingBounds = computeCullingWorldBounds(effectiveViewport, surface.targetSize, overscan);

    staticCtx.setTransform(1, 0, 0, 1, 0, 0);
    staticCtx.clearRect(0, 0, surface.backingSize.width, surface.backingSize.height);

    staticCtx.save();
    let staticResult: ReturnType<typeof paintCanvas2dStaticLayerContent>;
    try {
      staticCtx.setTransform(scale, 0, 0, scale, translateX, translateY);
      staticResult = paintCanvas2dStaticLayerContent(staticCtx, scene, effectiveViewport.zoom, surface.dpr, {
        nodeQueryBounds: cullingBounds,
        edgeQueryBounds: cullingBounds,
      });
    } finally {
      staticCtx.restore();
    }

    if (this.isStaticContextLost()) {
      this.invalidateSurface();
      if (!this.isDisplayAborted(displayCtx, scene)) {
        return this.paintDirectFull(displayCtx, scene, surface, overscan, totalPixelArea);
      }
      return {
        mode: 'full',
        staticNodesPainted: staticResult.nodesPainted,
        staticEdgesPainted: staticResult.edgesPainted,
        dirtyPixelArea: totalPixelArea,
        totalPixelArea,
        dirtyPixelRatio: totalPixelArea > 0 ? 1 : 0,
        dirtyRectCount: 1,
        extraVramBytes: this.extraVramBytes,
      };
    }

    if (shouldAbortPaint(staticCtx, scene)) {
      this.invalidateSurface();
      return {
        mode: 'full',
        staticNodesPainted: staticResult.nodesPainted,
        staticEdgesPainted: staticResult.edgesPainted,
        dirtyPixelArea: totalPixelArea,
        totalPixelArea,
        dirtyPixelRatio: totalPixelArea > 0 ? 1 : 0,
        dirtyRectCount: 1,
        extraVramBytes: this.extraVramBytes,
      };
    }

    this.valid = true;
    this.fullDirty = false;
    this.dirtyWorldRects.length = 0;
    this.lastSurface = {
      backingWidth: surface.backingSize.width,
      backingHeight: surface.backingSize.height,
      targetWidth: surface.targetSize.width,
      targetHeight: surface.targetSize.height,
      offsetX: surface.offsetX,
      offsetY: surface.offsetY,
      dpr: surface.dpr,
    };
    this.lastViewport = { x: effectiveViewport.x, y: effectiveViewport.y, zoom: effectiveViewport.zoom };
    this.lastHasNesting = scene.hierarchy?.hasNesting ?? false;
    this.lastSimplifiedEdges = staticResult.simplifiedEdges;
    this.lastSimplifiedNodes = staticResult.simplifiedNodes;
    this.lastUsedCustomRenderNode = scene.renderNode !== undefined;
    this.maxEdgeLabelHalfWidth = staticResult.maxEdgeLabelHalfWidth;
    this.maxPortLabelHalfWidth = staticResult.maxPortLabelHalfWidth;

    this.compositeAndPaintTransient(displayCtx, staticCanvas, scene, surface, effectiveViewport, overscan);
    return {
      mode: 'full',
      staticNodesPainted: staticResult.nodesPainted,
      staticEdgesPainted: staticResult.edgesPainted,
      dirtyPixelArea: totalPixelArea,
      totalPixelArea,
      dirtyPixelRatio: totalPixelArea > 0 ? 1 : 0,
      dirtyRectCount: 1,
      extraVramBytes: this.extraVramBytes,
    };
  }

  private compositeAndPaintTransient(
    displayCtx: CanvasRenderingContext2D,
    staticCanvas: HTMLCanvasElement,
    scene: Canvas2dPaintScene,
    surface: Canvas2dSurfaceMetrics,
    effectiveViewport: Readonly<{ x: number; y: number; zoom: number }>,
    overscan: number,
  ): void {
    displayCtx.setTransform(1, 0, 0, 1, 0, 0);
    displayCtx.clearRect(0, 0, surface.backingSize.width, surface.backingSize.height);
    displayCtx.drawImage(staticCanvas, 0, 0);

    if (shouldAbortPaint(displayCtx, scene)) return;

    const { scale, translateX, translateY } = computeWorldTransform(surface, effectiveViewport);
    const cullingBounds = computeCullingWorldBounds(effectiveViewport, surface.targetSize, overscan);
    displayCtx.save();
    try {
      displayCtx.setTransform(scale, 0, 0, scale, translateX, translateY);
      paintCanvas2dTransientLayerContent(displayCtx, scene, cullingBounds, effectiveViewport.zoom);
    } finally {
      displayCtx.restore();
    }
  }

  private paintDirectFull(
    displayCtx: CanvasRenderingContext2D,
    scene: Canvas2dPaintScene,
    surface: Canvas2dSurfaceMetrics,
    overscan: number,
    totalPixelArea: number,
  ): Canvas2dFrameMetrics {
    const result = paintCanvas2dScene(displayCtx, scene, surface, overscan);
    return {
      mode: 'direct-full',
      staticNodesPainted: result.nodesPainted,
      staticEdgesPainted: result.edgesPainted,
      dirtyPixelArea: totalPixelArea,
      totalPixelArea,
      dirtyPixelRatio: totalPixelArea > 0 ? 1 : 0,
      dirtyRectCount: 1,
      extraVramBytes: this.extraVramBytes,
    };
  }

  private isStaticContextLost(): boolean {
    return this.staticContextLost || Boolean(this.staticCtx?.isContextLost?.());
  }

  private isDisplayAborted(displayCtx: CanvasRenderingContext2D, scene: Canvas2dPaintScene): boolean {
    return Boolean(scene.isDisposed?.() || scene.isContextLost?.() || displayCtx.isContextLost?.());
  }

  private detachStaticListeners(): void {
    for (const remove of this.removeStaticListeners) {
      try {
        remove();
      } catch {
        // Ignore cleanup errors on detached offscreen canvas.
      }
    }
    this.removeStaticListeners.length = 0;
  }

  private ensureStaticContext(backingWidth: number, backingHeight: number): boolean {
    if (this.staticContextLost) return false;
    if (!this.staticCanvas) {
      const created = this.createOffscreenCanvas();
      if (!created) return false;
      const ctx = created.getContext('2d');
      if (!ctx || ctx.isContextLost?.() === true) return false;
      this.staticCanvas = created;
      this.staticCtx = ctx;
      if (typeof created.addEventListener === 'function') {
        const handleStaticContextLost = (event: Event): void => {
          event.preventDefault?.();
          this.staticContextLost = true;
          this.invalidateSurface();
        };
        const handleStaticContextRestored = (): void => {
          if (this.staticCanvas !== created) return;
          const refreshed = created.getContext('2d');
          if (!refreshed || refreshed.isContextLost?.() === true) {
            this.staticContextLost = true;
            this.invalidateSurface();
            return;
          }
          this.staticCtx = refreshed;
          this.staticContextLost = false;
          this.invalidateSurface();
        };
        created.addEventListener('contextlost', handleStaticContextLost);
        created.addEventListener('contextrestored', handleStaticContextRestored);
        this.removeStaticListeners.push(
          () => created.removeEventListener('contextlost', handleStaticContextLost),
          () => created.removeEventListener('contextrestored', handleStaticContextRestored),
        );
      }
    }
    if (this.staticCtx?.isContextLost?.() === true) {
      this.invalidateSurface();
      return false;
    }
    if (this.staticCanvas.width !== backingWidth || this.staticCanvas.height !== backingHeight) {
      this.staticCanvas.width = backingWidth;
      this.staticCanvas.height = backingHeight;
      this.valid = false;
      this.fullDirty = true;
      this.dirtyWorldRects.length = 0;
    }
    return this.staticCtx !== null;
  }

  private releaseStaticBufferIfOversized(totalPixelArea: number): void {
    if (totalPixelArea > MAX_STATIC_CACHE_PIXELS && this.staticCanvas) {
      this.staticCanvas.width = 0;
      this.staticCanvas.height = 0;
      this.valid = false;
      this.fullDirty = true;
      this.dirtyWorldRects.length = 0;
    }
  }
}

/**
 * Computes conservative world-space paint bounds for one built-in Node (including stroke, ports/anchors, and port labels).
 * @internal
 */
export function computeNodePaintBounds(
  node: CanvasNode | undefined,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  compositor?: Canvas2dLayerCompositor,
): WorldBounds | null {
  if (!node?.size) return null;
  let minX = node.position.x - NODE_PAINT_PADDING;
  let minY = node.position.y - NODE_PAINT_PADDING;
  let maxX = node.position.x + node.size.width + NODE_PAINT_PADDING;
  let maxY = node.position.y + node.size.height + NODE_PAINT_PADDING;

  const nodePorts = getNodePortGeometries(node, ports, portsByNode);
  for (const port of nodePorts) {
    const px = port.worldPoint.x;
    const py = port.worldPoint.y;
    if (px - NODE_PAINT_PADDING < minX) minX = px - NODE_PAINT_PADDING;
    if (py - NODE_PAINT_PADDING < minY) minY = py - NODE_PAINT_PADDING;
    if (px + NODE_PAINT_PADDING > maxX) maxX = px + NODE_PAINT_PADDING;
    if (py + NODE_PAINT_PADDING > maxY) maxY = py + NODE_PAINT_PADDING;

    if (port.label !== undefined && port.label.length > 0) {
      const labelOffsetX = port.side === 'left' ? 10 : port.side === 'right' ? -10 : 0;
      const labelOffsetY = port.side === 'top' ? 12 : port.side === 'bottom' ? -12 : 0;
      const halfW =
        (compositor ? compositor.measureTextHalfWidth(port.label, PORT_LABEL_FONT) : port.label.length * 8 + 8) + 4;
      const halfH = 10;
      const lx = px + labelOffsetX;
      const ly = py + labelOffsetY;
      if (lx - halfW < minX) minX = lx - halfW;
      if (ly - halfH < minY) minY = ly - halfH;
      if (lx + halfW > maxX) maxX = lx + halfW;
      if (ly + halfH > maxY) maxY = ly + halfH;
    }
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Computes conservative world-space paint bounds for one Edge (including stroke, arrowhead, and pill label).
 * @internal
 */
export function computeEdgePaintBounds(
  edge: CanvasEdge | undefined,
  geometry: EdgeGeometry | undefined,
  getNode: (id: NodeId) => CanvasNode | undefined,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  compositor?: Canvas2dLayerCompositor,
): WorldBounds | null {
  if (geometry) {
    let minX = geometry.route.bounds.x;
    let minY = geometry.route.bounds.y;
    let maxX = geometry.route.bounds.x + geometry.route.bounds.width;
    let maxY = geometry.route.bounds.y + geometry.route.bounds.height;

    const arrow = geometry.route.arrow;
    for (const pt of [arrow.tip, arrow.left, arrow.right]) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }

    minX -= EDGE_PAINT_PADDING;
    minY -= EDGE_PAINT_PADDING;
    maxX += EDGE_PAINT_PADDING;
    maxY += EDGE_PAINT_PADDING;

    if (geometry.label !== undefined && geometry.label.length > 0) {
      const halfW =
        (compositor ? compositor.measureTextHalfWidth(geometry.label, LABEL_FONT) : geometry.label.length * 8 + 8) + 8;
      const halfH = 12;
      const lx = geometry.labelPoint.x;
      const ly = geometry.labelPoint.y;
      if (lx - halfW < minX) minX = lx - halfW;
      if (ly - halfH < minY) minY = ly - halfH;
      if (lx + halfW > maxX) maxX = lx + halfW;
      if (ly + halfH > maxY) maxY = ly + halfH;
    }
    return { minX, minY, maxX, maxY };
  }

  if (!edge) return null;
  if (isDefaultRoutedEdge(edge)) {
    const route = createDefaultEdgeRoute(edge, getNode, ports, portsByNode);
    return {
      minX: route.bounds.x - EDGE_PAINT_PADDING,
      minY: route.bounds.y - EDGE_PAINT_PADDING,
      maxX: route.bounds.x + route.bounds.width + EDGE_PAINT_PADDING,
      maxY: route.bounds.y + route.bounds.height + EDGE_PAINT_PADDING,
    };
  }

  if (edge.source.portId === undefined && edge.target.portId === undefined) {
    const sourceNode = getNode(edge.source.nodeId);
    const targetNode = getNode(edge.target.nodeId);
    if (!sourceNode?.size || !targetNode?.size) return null;
    const sx = sourceNode.position.x + sourceNode.size.width / 2;
    const sy = sourceNode.position.y + sourceNode.size.height / 2;
    const tx = targetNode.position.x + targetNode.size.width / 2;
    const ty = targetNode.position.y + targetNode.size.height / 2;
    return {
      minX: Math.min(sx, tx) - EDGE_PAINT_PADDING,
      minY: Math.min(sy, ty) - EDGE_PAINT_PADDING,
      maxX: Math.max(sx, tx) + EDGE_PAINT_PADDING,
      maxY: Math.max(sy, ty) + EDGE_PAINT_PADDING,
    };
  }

  const source = resolveEdgeEndpointPoint(getNode, ports, edge.source, 'source', edge.id, false, portsByNode);
  const target = resolveEdgeEndpointPoint(getNode, ports, edge.target, 'target', edge.id, false, portsByNode);
  return {
    minX: Math.min(source.x, target.x) - EDGE_PAINT_PADDING,
    minY: Math.min(source.y, target.y) - EDGE_PAINT_PADDING,
    maxX: Math.max(source.x, target.x) + EDGE_PAINT_PADDING,
    maxY: Math.max(source.y, target.y) + EDGE_PAINT_PADDING,
  };
}

function surfaceEquals(cached: CachedSurfaceKey | null, next: Canvas2dSurfaceMetrics): boolean {
  if (!cached) return false;
  return (
    cached.backingWidth === next.backingSize.width &&
    cached.backingHeight === next.backingSize.height &&
    cached.targetWidth === next.targetSize.width &&
    cached.targetHeight === next.targetSize.height &&
    cached.offsetX === next.offsetX &&
    cached.offsetY === next.offsetY &&
    cached.dpr === next.dpr
  );
}

function viewportEquals(
  cached: CachedViewportKey | null,
  next: Readonly<{ x: number; y: number; zoom: number }>,
): boolean {
  if (!cached) return false;
  return cached.x === next.x && cached.y === next.y && cached.zoom === next.zoom;
}

function buildMergedDirtyPixelRects(
  worldRects: readonly WorldBounds[],
  scale: number,
  translateX: number,
  translateY: number,
  backingWidth: number,
  backingHeight: number,
  dpr: number,
): PixelRect[] | null {
  if (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(translateX) || !Number.isFinite(translateY)) {
    return null;
  }
  const aaMargin = Math.ceil(2 * dpr) + 3;
  const rects: PixelRect[] = [];

  for (const world of worldRects) {
    const rawMinX = world.minX * scale + translateX;
    const rawMinY = world.minY * scale + translateY;
    const rawMaxX = world.maxX * scale + translateX;
    const rawMaxY = world.maxY * scale + translateY;
    if (
      !Number.isFinite(rawMinX) ||
      !Number.isFinite(rawMinY) ||
      !Number.isFinite(rawMaxX) ||
      !Number.isFinite(rawMaxY)
    ) {
      return null;
    }

    const x0 = Math.max(0, Math.floor(rawMinX) - aaMargin);
    const y0 = Math.max(0, Math.floor(rawMinY) - aaMargin);
    const x1 = Math.min(backingWidth, Math.ceil(rawMaxX) + aaMargin);
    const y1 = Math.min(backingHeight, Math.ceil(rawMaxY) + aaMargin);
    if (x1 <= x0 || y1 <= y0) continue;

    rects.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  }

  if (rects.length <= 1) return rects;

  // Merge overlapping or touching rects iteratively.
  let merged = rects;
  let changed = true;
  while (changed && merged.length > 1) {
    changed = false;
    const next: PixelRect[] = [];
    for (const candidate of merged) {
      let absorbed = false;
      for (let index = 0; index < next.length; index += 1) {
        const existing = next[index]!;
        if (pixelRectsOverlapOrTouch(existing, candidate)) {
          next[index] = unionPixelRects(existing, candidate);
          absorbed = true;
          changed = true;
          break;
        }
      }
      if (!absorbed) next.push(candidate);
    }
    merged = next;
  }

  if (merged.length > MAX_DIRTY_PIXEL_RECTS) {
    let union = merged[0]!;
    for (let index = 1; index < merged.length; index += 1) {
      union = unionPixelRects(union, merged[index]!);
    }
    return [union];
  }
  return merged;
}

function pixelRectsOverlapOrTouch(a: PixelRect, b: PixelRect): boolean {
  return a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y;
}

function unionPixelRects(a: PixelRect, b: PixelRect): PixelRect {
  const minX = Math.min(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxX = Math.max(a.x + a.width, b.x + b.width);
  const maxY = Math.max(a.y + a.height, b.y + b.height);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function pixelRectToWorldBounds(
  rect: PixelRect,
  scale: number,
  translateX: number,
  translateY: number,
): WorldBounds | null {
  const minX = (rect.x - translateX) / scale;
  const minY = (rect.y - translateY) / scale;
  const maxX = (rect.x + rect.width - translateX) / scale;
  const maxY = (rect.y + rect.height - translateY) / scale;
  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
    return null;
  }
  return { minX, minY, maxX, maxY };
}

function expandWorldBounds(bounds: WorldBounds, margin: number): WorldBounds {
  return {
    minX: bounds.minX - margin,
    minY: bounds.minY - margin,
    maxX: bounds.maxX + margin,
    maxY: bounds.maxY + margin,
  };
}

function intersectWorldBounds(left: WorldBounds, right: WorldBounds): WorldBounds | null {
  const minX = Math.max(left.minX, right.minX);
  const minY = Math.max(left.minY, right.minY);
  const maxX = Math.min(left.maxX, right.maxX);
  const maxY = Math.min(left.maxY, right.maxY);
  if (minX > maxX || minY > maxY) return null;
  return { minX, minY, maxX, maxY };
}

function hasLargeGraph(snapshot: Canvas2dPaintScene['baseline']): boolean {
  const counts = snapshotCounts(snapshot);
  return counts.nodes > 250 || counts.edges > 500;
}
