import type { InteractionProjection } from '@nodebraid/interaction-api';
import type {
  HitResult,
  RendererCursor,
  RendererInputDispositionListener,
  RendererInputListener,
  ScreenPoint,
} from '@nodebraid/renderer-api';

export interface InteractionProjectionBinding {
  update(projection: InteractionProjection | null): void;
  dispose(): void;
}

export interface RendererService {
  /** Interaction-facing seam; Document projection and Renderer disposal stay private to the Runtime Plugin. */
  bindInteractionProjection(): InteractionProjectionBinding;
  subscribeInput(listener: RendererInputListener, decideDisposition?: RendererInputDispositionListener): () => void;
  hitTest(point: ScreenPoint): HitResult | null;
  capturePointer(pointerId: number): void;
  releasePointer(pointerId: number): void;
  focus(): void;
  setCursor(cursor: RendererCursor): void;
}
