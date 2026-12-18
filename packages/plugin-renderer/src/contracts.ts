import type { InteractionProjection } from '@nodebraid/interaction-api';
import type {
  HitResult,
  OverlayAnchorTarget,
  OverlayGeometry,
  RendererCursor,
  RendererInputDispositionListener,
  RendererInputListener,
  RendererProjectionSnapshot,
  ScreenPoint,
} from '@nodebraid/renderer-api';

export type {
  OverlayAnchorTarget,
  OverlayGeometry,
  RendererProjectionSnapshot,
  ScreenRect,
} from '@nodebraid/renderer-api';

export interface InteractionProjectionBinding {
  update(projection: InteractionProjection | null): void;
  dispose(): void;
}

export interface RendererService {
  /** Interaction-facing seam; Document projection and Renderer disposal stay private to the Runtime Plugin. */
  bindInteractionProjection(): InteractionProjectionBinding;
  getProjectionSnapshot(): RendererProjectionSnapshot;
  subscribeProjection(listener: () => void): () => void;
  resolveOverlayGeometry(target: OverlayAnchorTarget): OverlayGeometry | null;
  subscribeInput(listener: RendererInputListener, decideDisposition?: RendererInputDispositionListener): () => void;
  hitTest(point: ScreenPoint): HitResult | null;
  capturePointer(pointerId: number): void;
  releasePointer(pointerId: number): void;
  focus(): void;
  setCursor(cursor: RendererCursor): void;
}
