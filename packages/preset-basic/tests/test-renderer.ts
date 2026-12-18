import type { InteractionProjection } from '@nodebraid/interaction-api';
import type { SessionSnapshot } from '@nodebraid/plugin-session';
import type {
  CanvasRenderer,
  HitResult,
  OverlayAnchorTarget,
  OverlayGeometry,
  RendererDocumentUpdate,
  RendererInputListener,
  RendererProjectionSnapshot,
  ScreenPoint,
} from '@nodebraid/renderer-api';

const defaultProjectionSnapshot: RendererProjectionSnapshot = Object.freeze({
  viewport: Object.freeze({ x: 0, y: 0, zoom: 1 }),
  targetSize: Object.freeze({ width: 800, height: 600 }),
  visibleWorldRect: Object.freeze({ x: 0, y: 0, width: 800, height: 600 }),
  documentRevision: 0,
  interactive: false,
});

export class TestCanvasRenderer implements CanvasRenderer {
  disposed = false;

  updateDocument(_update: RendererDocumentUpdate): void {}
  updateSession(_snapshot: SessionSnapshot): void {}
  updateInteraction(_projection: InteractionProjection | null): void {}

  getProjectionSnapshot(): RendererProjectionSnapshot {
    return defaultProjectionSnapshot;
  }

  subscribeProjection(_listener: () => void): () => void {
    return () => undefined;
  }

  resolveOverlayGeometry(_target: OverlayAnchorTarget): OverlayGeometry | null {
    return null;
  }

  subscribeInput(_listener: RendererInputListener): () => void {
    return () => undefined;
  }

  hitTest(point: ScreenPoint): HitResult | null {
    return { type: 'canvas', worldPoint: point };
  }

  capturePointer(_pointerId: number): void {}
  releasePointer(_pointerId: number): void {}
  focus(): void {}

  async dispose(): Promise<void> {
    this.disposed = true;
  }
}
