import type { EdgeId, NodeId } from '@nodebraid/kernel';
import type { SessionSnapshot, Viewport, ViewportConstraints } from '@nodebraid/session-api';

export type {
  SelectionSnapshot,
  SessionSnapshot,
  Viewport,
  ViewportConstraints,
  ViewportTranslateExtent,
  ZoomLimits,
} from '@nodebraid/session-api';

export interface SessionConfig extends ViewportConstraints {
  readonly initialViewport?: Viewport;
}

export interface SelectionInput {
  readonly nodeIds: readonly NodeId[];
  readonly edgeIds: readonly EdgeId[];
}

export type ViewportTransitionFrameScheduler = (callback: () => void) => (() => void) | void;

export interface ViewportTransitionOptions {
  readonly durationMs?: number;
  readonly easing?: (progress: number) => number;
  readonly signal?: AbortSignal;
  readonly scheduleFrame?: ViewportTransitionFrameScheduler;
  readonly now?: () => number;
}

export interface SessionService {
  getSnapshot(): SessionSnapshot;
  subscribe(listener: () => void): () => void;
  setSelection(selection: SelectionInput): void;
  addToSelection(selection: SelectionInput): void;
  removeFromSelection(selection: SelectionInput): void;
  toggleSelection(selection: SelectionInput): void;
  clearSelection(): void;
  setViewport(viewport: Viewport): void;
  transitionViewport(target: Viewport, options?: ViewportTransitionOptions): Promise<boolean>;
}
